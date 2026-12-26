# Capacidades de Kubernetes (más allá de escalar) — Lista de pruebas prácticas

Cuaderno de práctica sobre tu clúster **`lab-eks`** (`kubeatlas-prod` / `kubeatlas-dev`).
Cada punto incluye qué hace Kubernetes, por qué importa en producción y la prueba concreta para comprobarlo en vivo.

---

## 1. Autorreparación (*Self-healing*)
- **Estado:** `[x] Probado en vivo (pod qm4zt → cxb2f en ~12s con 0s de caída)`
- **Qué hace:** si un contenedor se cae, muere su proceso o alguien borra un Pod, el controlador (`ReplicaSet` / `StatefulSet`) detecta la diferencia entre el estado deseado y el real y crea un Pod nuevo automáticamente.
- **Cómo probarlo en vivo:**
  ```powershell
  $pod = kubectl get pods -n kubeatlas-prod -l app.kubernetes.io/name=kubeatlas-api -o jsonpath='{.items[0].metadata.name}'
  kubectl delete pod $pod -n kubeatlas-prod
  kubectl get pods -n kubeatlas-prod -l app.kubernetes.io/name=kubeatlas-api -w
  ```

## 2. Despliegues sin caída y Reversión instantánea (*Rolling Updates & Rollbacks*)
- **Estado:** `[x] Probado en vivo (Rolling Update sano + bloqueo de imagen rota broken-9.9.9 manteniendo 2/2 sanas + rollback a rev 1)`
- **Qué hace:** actualiza la aplicación reemplazando Pods progresivamente (`maxUnavailable: 0, maxSurge: 1`). Si la nueva versión falla su `readinessProbe`, Kubernetes detiene el despliegue para no tumbar el servicio, y puedes revertir en un comando con `kubectl rollout undo`.
- **Cómo probarlo en vivo:**
  ```powershell
  # Simular un cambio de versión (o una imagen rota para ver que no tumba las réplicas viejas)
  kubectl set env deployment/kubeatlas-api RELEASE_TAG=v1.0.1 -n kubeatlas-prod
  kubectl rollout status deployment/kubeatlas-api -n kubeatlas-prod
  kubectl rollout history deployment/kubeatlas-api -n kubeatlas-prod
  # Revertir a la revisión anterior
  kubectl rollout undo deployment/kubeatlas-api -n kubeatlas-prod
  ```

## 3. Descubrimiento de servicios y balanceo interno (*Service Discovery + CoreDNS*)
- **Estado:** `[x] Probado en vivo (6 peticiones vía CoreDNS balanceadas entre pods kwmzg y f8vqr)`
- **Qué hace:** como cada Pod tiene una IP efímera que cambia al recrearse, un `Service` asigna un nombre DNS estable (`kubeatlas-api.kubeatlas-prod.svc.cluster.local`) y reparte automáticamente las peticiones entre todos los Pods `Ready`.
- **Cómo probarlo en vivo:**
  ```powershell
  1..6 | ForEach-Object {
    kubectl exec -n kubeatlas-prod deploy/kubeatlas-web -- wget -qO- http://kubeatlas-web.kubeatlas-prod.svc.cluster.local/api/v1/system/info
    Write-Output ""
  }
  ```
  *(Verás rotar el campo `podName` entre las réplicas activas).*

## 4. Chequeos de salud inteligentes (*Readiness & Liveness Probes*)
- **Estado:** `[x] Probado en vivo (readinessProbe rota devolvió 404 → pod nuevo retenido en 0/1 Running sin matar al sano c6pqf → restaurado con kubectl apply -k)`
- **Qué hace:**
  - **`readinessProbe` (`/readyz`):** decide si un Pod entra o sale del balanceador de tráfico del `Service`.
  - **`livenessProbe` (`/healthz`):** reinicia el contenedor automáticamente si el proceso sigue vivo pero bloqueado/colgado.
- **Cómo probarlo en vivo:**
  ```powershell
  kubectl describe pod -l app.kubernetes.io/name=kubeatlas-api -n kubeatlas-prod | Select-String -Pattern "Liveness:|Readiness:"
  ```
  *(Y podemos romper temporalmente la ruta de `/readyz` en `kubeatlas-dev` para ver cómo Kubernetes lo saca del tráfico sin reiniciar el clúster).*

## 5. Configuración y secretos desacoplados (*ConfigMaps & Secrets*)
- **Estado:** `[x] Probado en vivo (misma imagen kubeatlas-api:1.0.0 en dev [development, rate=60] y prod [production, rate=20] sin recompilar)`
- **Qué hace:** separa variables de configuración (`ConfigMap`) y credenciales (`Secret`) de la imagen Docker, permitiendo reutilizar la misma imagen en `dev`, `staging` y `prod` sin recompilar.
- **Cómo probarlo en vivo:**
  ```powershell
  kubectl get configmap kubeatlas-config -n kubeatlas-dev -o yaml
  kubectl get configmap kubeatlas-config -n kubeatlas-prod -o yaml
  ```

## 6. Almacenamiento persistente e identidad fija (*StatefulSets + PV/PVC*)
- **Estado:** `[x] Probado en Lab 04 (repetible en kubeatlas-prod)`
- **Qué hace:** garantiza que bases de datos como MongoDB mantengan nombre estable (`kubeatlas-mongodb-0`), DNS fijo y un volumen en disco (`PVC`) que sobrevive al borrado del Pod.
- **Cómo probarlo en vivo:**
  ```powershell
  kubectl get statefulset,pvc,pv -n kubeatlas-prod
  kubectl delete pod kubeatlas-mongodb-0 -n kubeatlas-prod
  kubectl rollout status statefulset/kubeatlas-mongodb -n kubeatlas-prod
  ```

## 7. Firewall interno entre microservicios (*NetworkPolicies*)
- **Estado:** `[x] Probado en Lab 04 (repetible en kubeatlas-prod)`
- **Qué hace:** aplica microsegmentación Zero-Trust por etiquetas y puertos (ej. `kubeatlas-web → kubeatlas-api:3000` permitido, pero `kubeatlas-web → kubeatlas-mongodb:27017` bloqueado).
- **Cómo probarlo en vivo:**
  ```powershell
  kubectl get netpol -n kubeatlas-prod
  kubectl exec -n kubeatlas-prod deploy/kubeatlas-web -- sh -c "timeout 2 nc -z kubeatlas-mongodb-0.kubeatlas-mongodb.kubeatlas-prod.svc.cluster.local 27017 && echo PERMITIDO || echo BLOQUEADO"
  ```

## 8. Aislamiento de entornos y cuotas de recursos (*Namespaces, Limits & ResourceQuotas*)
- **Estado:** `[x] Probado en vivo (ResourceQuota dev-budget-test rechazó hog-pod con Forbidden: exceeded quota)`
- **Qué hace:** separa `kubeatlas-dev` y `kubeatlas-prod` dentro del mismo clúster y limita cuánta CPU/RAM puede consumir cada contenedor (y cada namespace con `ResourceQuota`) para que una fuga de memoria no tumbe al resto.
- **Cómo probarlo en vivo:**
  ```powershell
  kubectl get ns
  kubectl top pods -n kubeatlas-dev
  kubectl top pods -n kubeatlas-prod
  ```
  *(Podemos aplicar una `ResourceQuota` en `kubeatlas-dev` y comprobar cómo Kubernetes rechaza crear un Pod que exceda el presupuesto).*

## 9. Tareas puntuales, programadas y de arranque (*InitContainers, Jobs & CronJobs*)
- **Estado:** `[x] Probado en vivo (InitContainer wait-for-mongodb + CronJob dev-health-heartbeat + Job dev-smoke-job 1/1 Complete en 4s)`
- **Qué hace:**
  - **`InitContainer`:** corre antes de la app (como tu `wait-for-mongodb`).
  - **`Job`:** ejecuta una tarea una sola vez hasta completarse (migraciones de BD, verificación de índices, ETL).
  - **`CronJob`:** ejecuta tareas periódicas con horario cron (backups nocturnos, limpiezas, reportes).
- **Cómo probarlo en vivo:** crear un `Job` que verifique los índices TTL de MongoDB y un `CronJob` cada minuto en `kubeatlas-dev`.

## 10. Control de acceso por roles (*RBAC y ServiceAccounts*)
- **Estado:** `[x] Probado en vivo (SA viewer + Role pod-reader: list pods dev=yes; delete deploy=no; get secrets=no; list pods prod=no)`
- **Qué hace:** define permisos granulares sobre la API de Kubernetes (*quién puede leer Pods, quién puede borrar Deployments, qué puede consultar un Pod*) siguiendo mínimo privilegio.
- **Cómo probarlo en vivo:**
  ```powershell
  # Crear un ServiceAccount de solo lectura (ver Pods) y probar con 'kubectl auth can-i'
  kubectl auth can-i list pods --as=system:serviceaccount:kubeatlas-dev:viewer -n kubeatlas-dev
  kubectl auth can-i delete deployments --as=system:serviceaccount:kubeatlas-dev:viewer -n kubeatlas-dev
  ```
