# Lab 03 · Despliegue multi-servicio de KubeAtlas en Amazon EKS (LocalStack)

## Arquitectura desplegada en el namespace `kubeatlas`

Este laboratorio migra los 3 servicios centrales de **KubeAtlas Ops Card Platform** (`app/`) a un despliegue declarativo real en Kubernetes dentro de tu clúster **`lab-eks`**:

```text
Usuario (kubectl port-forward 8080:80)
          │
          ▼
  Service: kubeatlas-web (ClusterIP :80 → :8080)
          │   [NetworkPolicy: allow-web-ingress]
          ▼
  Deployment: kubeatlas-web (2 réplicas · Astro + NGINX unprivileged)
     ├── /api/         ──► Service: kubeatlas-api (:3000) ──► 2 Pods Express + TS (Downward API + Zero-PII)
     └── /api/v1/chat/ ──► Service: kubeatlas-chat-api-go (:8081) ──► 2 Pods Go stdlib SSE (Gemini / Demo Mode)
                           [NetworkPolicies: allow-api-from-web, allow-chat-from-web]
```

## Manifiestos declarativos

| Archivo | Recurso(s) | Propósito |
| :--- | :--- | :--- |
| `00-namespace.yaml` | `Namespace` (`kubeatlas`) | Aislamiento lógico de la aplicación |
| `01-configmap.yaml` | `ConfigMap` (`kubeatlas-config`) | Configuración no sensible (`API_UPSTREAM`, `CHAT_UPSTREAM`, CORS, modelo Gemini) |
| `templates/secret.example.yaml` | Plantilla de `Secret` | Referencia sanitizada (los secretos reales se generan solo en el clúster, nunca en Git) |
| `02-api.yaml` | `Deployment` + `Service` | Backend Express hexagonal (2 réplicas, no-root, `readOnlyRootFilesystem`, Downward API, `/healthz` y `/readyz`) |
| `03-chat-api-go.yaml` | `Deployment` + `Service` | Chat IA en Go stdlib (`distroless:nonroot`, 2 réplicas, SSE sin buffering, modo Demo si falta `GEMINI_API_KEY`) |
| `04-web.yaml` | `Deployment` + `Service` | Frontend Astro + NGINX unprivileged (2 réplicas, reverse-proxy hacia CoreDNS) |
| `05-network-policies.yaml` | 4 `NetworkPolicy` | Microsegmentación Zero-Trust: `default-deny-ingress` + tráfico permitido solo desde `web` hacia `api` y `chat-api-go` |

## Pasos reproducibles

### 1. Construir e importar las 3 imágenes al clúster `lab-eks`

```powershell
Set-Location app
docker build -t kubeatlas-api:1.0.0 -f apps/api/Dockerfile .
docker build -t kubeatlas-chat-api-go:1.0.0 -f apps/chat-api-go/Dockerfile ./apps/chat-api-go
docker build -t kubeatlas-web:1.0.0 --build-arg PUBLIC_API_BASE_URL= --build-arg PUBLIC_CHAT_BASE_URL= -f apps/web/Dockerfile .

# Importar las imágenes al clúster k3d gestionado por LocalStack EKS
$cluster = (docker exec localstack-aws /var/lib/localstack/lib/k3d/v5.9.0/k3d-linux-amd64 cluster list --no-headers | ForEach-Object { ($_ -split '\s+')[0] } | Select-Object -First 1)
docker exec localstack-aws /var/lib/localstack/lib/k3d/v5.9.0/k3d-linux-amd64 image import kubeatlas-api:1.0.0 kubeatlas-chat-api-go:1.0.0 kubeatlas-web:1.0.0 -c $cluster
```

### 2. Crear el `Secret` en tiempo de despliegue (sin secretos en Git)

```powershell
kubectl apply -f labs/03-kubeatlas-eks-deploy/00-namespace.yaml

$jwt     = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
$salt    = node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))"
$chatSec = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"

kubectl create secret generic kubeatlas-secrets -n kubeatlas `
  --from-literal="JWT_SECRET=$jwt" `
  --from-literal="IP_HMAC_SALT=$salt" `
  --from-literal="CHAT_SIGNING_SECRET=$chatSec" `
  --from-literal="GEMINI_API_KEY=" `
  --dry-run=client -o yaml | kubectl apply -f -
```

### 3. Aplicar manifiestos y abrir KubeAtlas en tu navegador

```powershell
kubectl apply -f labs/03-kubeatlas-eks-deploy/
kubectl get deploy,pods,svc,netpol -n kubeatlas -o wide

# Exponer KubeAtlas en http://localhost:8080
kubectl port-forward svc/kubeatlas-web 8080:80 -n kubeatlas
```

## Incidencia real resuelta (Troubleshooting)

- **Síntoma:** los Pods de `kubeatlas-api` y `kubeatlas-chat-api-go` quedaron en `CreateContainerConfigError` al desplegarse con `runAsNonRoot: true`.
- **Causa raíz (`kubectl get events -n kubeatlas`):** las imágenes usan nombres de usuario en el `Dockerfile` (`USER node` y `USER nonroot`), y `kubelet` rechaza `runAsNonRoot: true` si no puede verificar un UID numérico sin leer `/etc/passwd` del contenedor.
- **Solución:** se definieron explícitamente `runAsUser: 1000` / `runAsGroup: 1000` en `02-api.yaml` (`node:22-alpine`) y `runAsUser: 65532` / `runAsGroup: 65532` en `03-chat-api-go.yaml` (`distroless:nonroot`). Al reaplicar los manifiestos, las 6 réplicas alcanzaron estado `Running` (`Ready`).

## Resultado verificado en `lab-eks`

- **6/6 Pods `Running` (`0` reinicios):** `kubeatlas-web` (2/2), `kubeatlas-api` (2/2) y `kubeatlas-chat-api-go` (2/2) en el nodo worker `k3d-lab-eks-8f2cd714-agent-lab-workers-0-0`.
- **Balanceo real + Downward API comprobados:** dos peticiones consecutivas a través de `http://kubeatlas-web.kubeatlas.svc.cluster.local/api/v1/...` fueron atendidas por dos Pods distintos (`kubeatlas-api-9979776b-sp2w4` y `kubeatlas-api-9979776b-gflw6`).
- **Chat IA en Go verificado:** `POST /api/v1/chat/session` respondió con sesión anónima firmada vía `kubeatlas-web` → CoreDNS → `kubeatlas-chat-api-go:8081`.
- **Zero-Trust activo:** 4 `NetworkPolicies` aplicadas (`default-deny-ingress`, `allow-web-ingress`, `allow-api-from-web`, `allow-chat-from-web`) y `Secret` generado en runtime sin credenciales en Git.
