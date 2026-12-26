# Kubernetes & Amazon EKS Lab (LocalStack)

[![Kubernetes](https://img.shields.io/badge/Kubernetes-v1.37%20(k3s)-326CE5?logo=kubernetes&logoColor=white)](https://kubernetes.io/docs/concepts/)
[![Amazon EKS](https://img.shields.io/badge/Amazon%20EKS-LocalStack%20Pro%20(Student)-FF9900?logo=amazonaws&logoColor=white)](https://docs.localstack.cloud/)
[![Security](https://img.shields.io/badge/Security-Zero--Trust%20%26%20OWASP-0F766E)](docs/architecture.md)
[![Workflow](https://img.shields.io/badge/Git-PRs%20%2B%20Conventional%20Commits-111827)](docs/git-workflow.md)

Repositorio público de práctica, arquitectura e ingeniería **Cloud-Native** para diseñar, desplegar, asegurar y operar cargas reales sobre **Kubernetes** y **Amazon EKS emulado localmente con LocalStack**, sin costo de infraestructura en producción.

Incluye una aplicación monorepo construida desde cero (**[KubeAtlas Ops Card Platform](app/README.md)**), manifiestos declarativos progresivos, microsegmentación con **`NetworkPolicies`**, persistencia real con **`StatefulSet` + `PVC`**, **`InitContainers`**, decisiones de arquitectura documentadas (**ADRs**) y evidencia de *troubleshooting* real.

---

## Arquitectura desplegada (`lab-eks`)

```mermaid
flowchart TD
  Dev["Terminal Windows 11<br/>kubectl v1.36.1 + AWS CLI v2.44.5"] -->|aws eks get-token| LS["LocalStack Pro (Student)<br/>Emulador APIs AWS: EKS · EC2 · IAM"]
  LS -->|Orquesta k3d/k3s en Docker| CP["Nodo Control Plane (server-0)<br/>API Server · etcd · Scheduler<br/>taint: control-plane:NoSchedule"]
  LS --> WK["Managed Node Group (lab-workers)<br/>Worker Node Ready · containerd"]

  subgraph NS["Namespace: kubeatlas (default-deny-ingress)"]
    WEB["Deployment: kubeatlas-web (2/2)<br/>Astro + NGINX unprivileged :8080"]
    API["Deployment: kubeatlas-api (2/2)<br/>Express Hexagonal :3000 · UID 1000<br/>InitContainer: wait-for-mongodb"]
    CHAT["Deployment: kubeatlas-chat-api-go (2/2)<br/>Go stdlib SSE :8081 · distroless 65532"]
    DB["StatefulSet: kubeatlas-mongodb (1/1)<br/>mongo:7-jammy :27017 · UID 999"]
    PVC[("PVC: 1Gi<br/>/data/db")]
  end

  WK --> NS
  Dev -.->|kubectl port-forward 8080:80| WEB
  WEB -->|NetPol allow-api-from-web :3000| API
  WEB -->|NetPol allow-chat-from-web :8081| CHAT
  API -->|NetPol allow-mongodb-from-api :27017| DB
  DB --> PVC
```

Consulta la explicación detallada de capas, diferencias entre Docker Compose y Kubernetes, y matriz de red en [`docs/architecture.md`](docs/architecture.md).

---

## Ruta de laboratorios y progreso

| Fase | Carpeta | Enfoque técnico | Estado | PR |
| :--- | :--- | :--- | :--- | :--- |
| **01** | [`labs/01-cluster-eks-localstack/`](labs/01-cluster-eks-localstack/README.md) | Arranque de LocalStack Pro (Student), creación del clúster EKS `lab-eks` y conexión de `kubectl` | Completado | [#1](https://github.com/Orlandho/kubernetes-eks-localstack-lab/pull/1) |
| **02** | [`labs/02-workloads-deployments/`](labs/02-workloads-deployments/README.md) | Managed Node Group EKS (`lab-workers`), Deployment no-root, probes (`/healthz`) y Service `ClusterIP` | Completado | [#2](https://github.com/Orlandho/kubernetes-eks-localstack-lab/pull/2) |
| **App** | [`app/`](app/README.md) | **KubeAtlas Ops Card Platform** (Astro + TS, Express hexagonal, Go stdlib SSE + Gemini/Demo, 26 pruebas PASS) | Completado | [#3](https://github.com/Orlandho/kubernetes-eks-localstack-lab/pull/3) |
| **03** | [`labs/03-kubeatlas-eks-deploy/`](labs/03-kubeatlas-eks-deploy/README.md) | Despliegue multi-servicio de KubeAtlas (6 Pods), `ConfigMap`, `Secret` en runtime, Downward API y 4 `NetworkPolicies` | Completado | [#4](https://github.com/Orlandho/kubernetes-eks-localstack-lab/pull/4) |
| **04** | [`labs/04-stateful-storage-migrations/`](labs/04-stateful-storage-migrations/README.md) | MongoDB 7 en `StatefulSet` + Headless Service + `PVC` (`1Gi`), `InitContainer`, `NetworkPolicy` y prueba de caos ([ADR-001](docs/adr/ADR-001-lab04-mongodb-persistence.md)) | Completado | [#5](https://github.com/Orlandho/kubernetes-eks-localstack-lab/pull/5) |
| **05** | [`labs/05-kustomize-ci/`](labs/05-kustomize-ci/README.md) | Overlays `dev`/`prod` con Kustomize, autoscaling `HPA` (`metrics-server`) y CI en GitHub Actions ([ADR-002](docs/adr/ADR-002-lab05-kustomize-hpa-ci.md)) | Completado | [#7](https://github.com/Orlandho/kubernetes-eks-localstack-lab/pull/7) |

---

## Aplicación desplegada: KubeAtlas Ops Card Platform (`app/`)

Monorepo original con identidad 100% ficticia (`kubeatlas.example`), diseñado para practicar Kubernetes con una arquitectura realista multi-lenguaje:

| Servicio | Stack | Puerto | Usuario no-root | Probes | Pruebas verificadas |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `app/apps/web` | Astro + TypeScript + `nginxinc/nginx-unprivileged` | `8080` | `UID 101` | `/healthz`, `/readyz` | 5/5 PASS |
| `app/apps/api` | Node.js + Express + TS (Hexagonal) + Zod + MongoDB | `3000` | `UID 1000` (`ro` FS) | `/healthz`, `/readyz` | 5/5 PASS |
| `app/apps/chat-api-go` | Go stdlib + SSE + Gemini API / Demo Mode (`distroless`) | `8081` | `UID 65532` (`ro` FS) | `/healthz`, `/readyz` | 6/6 PASS (`go test`) |
| `app/apps/chat-edge` | Edge Worker / NGINX guard (origin shielding + rate limit) | Edge | — | Passthrough | 5/5 PASS |
| `app/packages/shared-security` | Cabeceras OWASP, CORS estricto, RFC 9116 `security.txt` | Lib | — | — | 5/5 PASS |

---

## Documentación técnica y ADRs

- **Arquitectura del clúster y conceptos clave:** [`docs/architecture.md`](docs/architecture.md)
- **Cuaderno de 10/10 capacidades probadas en vivo (Self-healing, Rollback, Probes, ResourceQuota, Job/CronJob, RBAC, HPA):** [`docs/kubernetes-capabilities-checklist.md`](docs/kubernetes-capabilities-checklist.md)
- **Índice de Architecture Decision Records (ADRs):** [`docs/adr/README.md`](docs/adr/README.md)
  - [`ADR-001`](docs/adr/ADR-001-lab04-mongodb-persistence.md) — Estrategia de persistencia para MongoDB en KubeAtlas (`StatefulSet`, recursos nativos, `PVC 1Gi` y `InitContainer`)
  - [`ADR-002`](docs/adr/ADR-002-lab05-kustomize-hpa-ci.md) — Entornos con Kustomize (`dev`/`prod`), autoescalado `HPA` solo en servicios *stateless* y CI en GitHub Actions
- **Pipeline de Integración Continua:** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) + [`scripts/ci/check-k8s-hardening.mjs`](scripts/ci/check-k8s-hardening.mjs)
- **Flujo de ramas, commits y seguridad en Git:** [`docs/git-workflow.md`](docs/git-workflow.md)
- **Guía de la aplicación y contraste con Docker Compose:** [`app/README.md`](app/README.md) y [`app/docker-compose.yml`](app/docker-compose.yml)

---

## Controles de seguridad y Zero-Trust aplicados

- **Cero secretos en Git:** `.env`, `kubeconfig`, llaves y manifiestos con credenciales reales están bloqueados en [`.gitignore`](.gitignore). Solo se versionan plantillas sanitizadas (`templates/*.example.yaml`); los `Secret` reales se generan dinámicamente en runtime dentro del clúster.
- **Hardening de Pods y contenedores:** `runAsNonRoot: true` con UIDs numéricos explícitos (`101`, `999`, `1000`, `65532`), `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]`, `seccompProfile: RuntimeDefault`, `automountServiceAccountToken: false` y `readOnlyRootFilesystem: true` en `api` y `chat-api-go`.
- **Microsegmentación de red (5 `NetworkPolicies`):** política `default-deny-ingress` en `kubeatlas`, permitiendo únicamente `web → api:3000`, `web → chat-api-go:8081` y `api → mongodb:27017` (bloqueo de `web → mongodb:27017` verificado en vivo).
- **Seguridad de aplicación (OWASP):** `crypto.scrypt` + `timingSafeEqual`, JWT almacenado solo en memoria volátil (sin `localStorage`), anonimización HMAC-SHA256 Zero-PII de IPs y buffer forense segregado para eventos `401`/`403`/`429`.

---

## Registro de incidencias reales resueltas (Troubleshooting)

1. **GitHub API Rate Limit al descargar `k3d` en LocalStack (Lab 01):** `create-cluster` falló con `403 API rate limit exceeded` en `api.github.com` desde IP CGNAT. Se resolvió descargando el release oficial `k3d-linux-amd64` v5.9.0 con validación de digest **SHA-256** al caché interno del contenedor sin exponer tokens personales.
2. **Pods en `Pending` por taint del plano de control (Lab 02):** en EKS (real y LocalStack), `create-cluster` solo crea el nodo `control-plane` con `node-role.kubernetes.io/control-plane=true:NoSchedule`. Se aprovisionó el Managed Node Group `lab-workers` con `lstk aws eks create-nodegroup`.
3. **`CreateContainerConfigError` con `runAsNonRoot: true` (Lab 03):** `kubelet` bloqueó `kubeatlas-api` y `kubeatlas-chat-api-go` porque sus imágenes declaraban usuarios por nombre (`node` y `nonroot`). Se resolvieron fijando explícitamente `runAsUser: 1000` y `runAsUser: 65532` en el `securityContext`.

---

## Inicio rápido (Windows 11 + PowerShell)

### Prerrequisitos
- Docker Desktop activo (WSL2)
- `kubectl` (`v1.36+`), AWS CLI v2 (`Amazon.AWSCLI`), Node.js (`v22+`) y Go (`1.23+`)
- LocalStack CLI (`@localstack/lstk`) con licencia activa que incluya EKS (por ejemplo, **LocalStack for Students** vía GitHub Student Developer Pack)

### Secuencia completa
1. **Clúster EKS + Worker Node:** sigue [`labs/01-cluster-eks-localstack/README.md`](labs/01-cluster-eks-localstack/README.md) y la sección de `Managed Node Group` en [`labs/02-workloads-deployments/README.md`](labs/02-workloads-deployments/README.md).
2. **Construir e importar KubeAtlas (Lab 03):** sigue [`labs/03-kubeatlas-eks-deploy/README.md`](labs/03-kubeatlas-eks-deploy/README.md).
3. **Activar persistencia con MongoDB (Lab 04):** sigue [`labs/04-stateful-storage-migrations/README.md`](labs/04-stateful-storage-migrations/README.md).
4. **Abrir KubeAtlas localmente:**
   ```powershell
   kubectl port-forward svc/kubeatlas-web 8080:80 -n kubeatlas
   # Abre http://localhost:8080 , /dashboard/ y /simulator/
   ```
5. **Apagar el laboratorio para liberar RAM/CPU:**
   ```powershell
   lstk stop
   ```
