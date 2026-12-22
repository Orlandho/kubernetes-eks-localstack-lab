# Lab 04 · Persistencia real con MongoDB (`StatefulSet`, `PVC`, `InitContainer` y `NetworkPolicy`)

Decisiones de arquitectura documentadas en [`docs/adr/ADR-001-lab04-mongodb-persistence.md`](../../docs/adr/ADR-001-lab04-mongodb-persistence.md).

## Arquitectura del cambio

```text
kubeatlas-web (:8080)
     │  (permitido: allow-api-from-web)
     ▼
kubeatlas-api (:3000) ──[InitContainer: wait-for-mongodb]──► Service Headless: kubeatlas-mongodb (:27017)
                                                                     │  (permitido SOLO desde api: allow-mongodb-from-api)
                                                                     ▼
                                                             StatefulSet: kubeatlas-mongodb-0 (mongo:7-jammy, UID 999)
                                                                     │
                                                                     ▼
                                                             PVC: mongodb-data-kubeatlas-mongodb-0 (1Gi → /data/db)
```

## Despliegue reproducible

### 1. Crear el `Secret` de MongoDB en runtime (cero contraseñas en Git)

```powershell
$mongoPass = node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))"
$mongoUri  = "mongodb://kubeatlas_admin:$mongoPass@kubeatlas-mongodb-0.kubeatlas-mongodb.kubeatlas.svc.cluster.local:27017/kubeatlas_ops?authSource=admin"

kubectl create secret generic kubeatlas-mongodb-secrets -n kubeatlas `
  --from-literal="MONGO_INITDB_ROOT_USERNAME=kubeatlas_admin" `
  --from-literal="MONGO_INITDB_ROOT_PASSWORD=$mongoPass" `
  --from-literal="MONGODB_URI=$mongoUri" `
  --dry-run=client -o yaml | kubectl apply -f -
```

### 2. Aplicar `StatefulSet`, `NetworkPolicy` y `kubeatlas-api` con `InitContainer`

```powershell
kubectl apply -f labs/04-stateful-storage-migrations/
kubectl rollout status statefulset/kubeatlas-mongodb -n kubeatlas --timeout=180s
kubectl rollout status deployment/kubeatlas-api -n kubeatlas --timeout=120s
kubectl get statefulset,pvc,pv,pods,netpol -n kubeatlas -o wide
```

### 3. Prueba real de persistencia (caos controlado)

```powershell
# 1. Verifica que storage cambió de "memory" a "mongodb" y genera eventos en el dashboard
kubectl exec -n kubeatlas deploy/kubeatlas-web -- wget -qO- http://kubeatlas-web.kubeatlas.svc.cluster.local/api/v1/dashboard/summary

# 2. Borra el Pod de MongoDB a propósito
kubectl delete pod kubeatlas-mongodb-0 -n kubeatlas
kubectl rollout status statefulset/kubeatlas-mongodb -n kubeatlas --timeout=120s

# 3. Comprueba que los eventos de telemetría sobrevivieron al borrado del Pod
kubectl exec -n kubeatlas deploy/kubeatlas-web -- wget -qO- http://kubeatlas-web.kubeatlas.svc.cluster.local/api/v1/dashboard/summary
```

## Resultado verificado en `lab-eks`

- **`StatefulSet` + `PVC`:** `kubeatlas-mongodb-0` (`1/1 Running`, `UID 999`, `fsGroup: 999`, `0` reinicios) montando `mongodb-data-kubeatlas-mongodb-0` (`Bound`, `1Gi`, `local-path`).
- **`InitContainer` + `kubeatlas-api`:** las 2 réplicas de `kubeatlas-api` ejecutaron `wait-for-mongodb`, conectaron autenticadas a MongoDB y pasaron a `storage: "mongodb"` compartiendo el mismo estado entre ambas réplicas.
- **Prueba de caos (persistencia real):** tras registrar `2` eventos y borrar `pod/kubeatlas-mongodb-0`, el `StatefulSet` recreó `kubeatlas-mongodb-0` sobre el mismo `PVC` y el contador continuó en `3` sin pérdida de datos.
- **Prueba Zero-Trust (`NetworkPolicy`):** intento de conexión TCP a `kubeatlas-mongodb-0:27017` desde `kubeatlas-web` bloqueado por `allow-mongodb-from-api` (`BLOCKED_BY_NETPOL_AS_EXPECTED`).
