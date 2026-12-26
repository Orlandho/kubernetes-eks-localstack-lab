# Lab 05 · Kustomize (`dev`/`prod`), Autoescalado (`HPA`) y CI en GitHub Actions

Decisiones de arquitectura documentadas en [`docs/adr/ADR-002-lab05-kustomize-hpa-ci.md`](../../docs/adr/ADR-002-lab05-kustomize-hpa-ci.md).

## Estructura Kustomize sin duplicación

```text
labs/05-kustomize-ci/
├── base/                    # Recursos comunes (web, api, chat-api-go, ConfigMap, 4 NetworkPolicies)
└── overlays/
    ├── dev/                 # Namespace kubeatlas-dev · 1 réplica · almacenamiento en memoria · liviano
    └── prod/                # Namespace kubeatlas-prod · >=2 réplicas · MongoDB StatefulSet + 1Gi PVC · 3 HPAs
```

## Comparativa de entornos generados

| Aspecto | Overlay `dev` (`kubeatlas-dev`) | Overlay `prod` (`kubeatlas-prod`) |
| :--- | :--- | :--- |
| Réplicas base | `1` por servicio (3 Pods totales) | `2` por servicio *stateless* + `1` MongoDB (7 Pods iniciales) |
| Persistencia | Memoria determinista (arranque rápido) | MongoDB 7 `StatefulSet` + `PVC 1Gi` + `InitContainer` + `allow-mongodb-from-api` |
| Autoescalado (`HPA`) | Desactivado | Activo en `kubeatlas-api` (`2..5` @ `60%` CPU), `kubeatlas-web` (`2..4` @ `70%`), `kubeatlas-chat-api-go` (`2..4` @ `70%`) |
| `NODE_ENV` | `development` | `production` |

## Despliegue reproducible de ambos entornos en `lab-eks`

### 1. Previsualizar lo que Kustomize genera antes de aplicar

```powershell
kubectl kustomize labs/05-kustomize-ci/overlays/dev
kubectl kustomize labs/05-kustomize-ci/overlays/prod
```

### 2. Desplegar entorno `dev` (`kubeatlas-dev`)

```powershell
kubectl apply -f labs/05-kustomize-ci/overlays/dev/namespace.yaml

$jwtDev  = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
$saltDev = node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))"
$chatDev = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"

kubectl create secret generic kubeatlas-secrets -n kubeatlas-dev `
  --from-literal="JWT_SECRET=$jwtDev" `
  --from-literal="IP_HMAC_SALT=$saltDev" `
  --from-literal="CHAT_SIGNING_SECRET=$chatDev" `
  --from-literal="GEMINI_API_KEY=" `
  --dry-run=client -o yaml | kubectl apply -f -

kubectl apply -k labs/05-kustomize-ci/overlays/dev
kubectl get deploy,pods,svc -n kubeatlas-dev
```

### 3. Desplegar entorno `prod` (`kubeatlas-prod`) con MongoDB y HPA

```powershell
kubectl apply -f labs/05-kustomize-ci/overlays/prod/namespace.yaml

$jwtProd   = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
$saltProd  = node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))"
$chatProd  = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
$mongoPass = node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))"
$mongoUri  = "mongodb://kubeatlas_admin:$mongoPass@kubeatlas-mongodb-0.kubeatlas-mongodb.kubeatlas-prod.svc.cluster.local:27017/kubeatlas_ops?authSource=admin"

kubectl create secret generic kubeatlas-secrets -n kubeatlas-prod `
  --from-literal="JWT_SECRET=$jwtProd" `
  --from-literal="IP_HMAC_SALT=$saltProd" `
  --from-literal="CHAT_SIGNING_SECRET=$chatProd" `
  --from-literal="GEMINI_API_KEY=" `
  --dry-run=client -o yaml | kubectl apply -f -

kubectl create secret generic kubeatlas-mongodb-secrets -n kubeatlas-prod `
  --from-literal="MONGO_INITDB_ROOT_USERNAME=kubeatlas_admin" `
  --from-literal="MONGO_INITDB_ROOT_PASSWORD=$mongoPass" `
  --from-literal="MONGODB_URI=$mongoUri" `
  --dry-run=client -o yaml | kubectl apply -f -

kubectl apply -k labs/05-kustomize-ci/overlays/prod
kubectl get deploy,statefulset,pvc,hpa,pods -n kubeatlas-prod
```

## Validación local de seguridad (mismo gate que GitHub Actions CI)

```powershell
node scripts/ci/check-k8s-hardening.mjs
```

## Resultado verificado en `lab-eks`

- **Entorno `dev` (`kubeatlas-dev`):** `3/3` Pods `Running` (`0` reinicios), `storage: "memory"`, `env: "development"`, 4 `NetworkPolicies` activas.
- **Entorno `prod` (`kubeatlas-prod`):** `7/7` Pods `Running` (`0` reinicios), `statefulset/kubeatlas-mongodb` (`1/1`), `pvc/mongodb-data-kubeatlas-mongodb-0` (`Bound`, `1Gi`), `storage: "mongodb"`, `env: "production"`, 5 `NetworkPolicies` activas.
- **Autoescalado `HPA` leyendo métricas reales de `metrics-server` (`kubectl get hpa -n kubeatlas-prod`):**
  - `kubeatlas-api-hpa`: `cpu: 16%/60%` (`min: 2`, `max: 5`)
  - `kubeatlas-chat-api-go-hpa`: `cpu: 4%/70%` (`min: 2`, `max: 4`) — `2Mi` RAM por Pod Go
  - `kubeatlas-web-hpa`: `cpu: 4%/70%` (`min: 2`, `max: 4`)
- **Gate de hardening local:** `OK: Verified 13 workloads, 3 HPAs, and 0 committed Secrets across labs/ and Kustomize overlays (dev, prod).`
