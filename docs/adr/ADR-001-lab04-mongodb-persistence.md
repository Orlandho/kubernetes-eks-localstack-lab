# ADR-001 · Estrategia de persistencia para MongoDB en KubeAtlas (Lab 04)

- **Estado:** Aceptado
- **Fecha:** 2026-12-21
- **Contexto:** `kubernetes-eks-localstack-lab` — Namespace `kubeatlas` en clúster Amazon EKS local (`lab-eks`, LocalStack Student)

## Contexto

En el Lab 03, `kubeatlas-api` operó sin `MONGODB_URI`, usando su adaptador determinista en memoria (`InMemoryTelemetryRepository`). Al reiniciar o recrear Pods de `kubeatlas-api`, toda la telemetría Zero-PII y los eventos forenses (`401`/`403`/`429`) se pierden. Además, en `NODE_ENV=production`, `kubeatlas-api` falla de forma segura (*fail-closed*) si `MONGODB_URI` está definido y MongoDB no está accesible al arrancar.

Al inspeccionar el clúster `lab-eks`, la `StorageClass` por defecto disponible es `local-path` (`rancher.io/local-path`) con `ReclaimPolicy: Delete`, `VolumeBindingMode: WaitForFirstConsumer` y `AllowVolumeExpansion: false`.

## Decisiones tomadas

1. **Controlador: `StatefulSet` + Headless Service (`clusterIP: None`)**
   - **Por qué:** MongoDB es una carga con estado (*stateful*). A diferencia de un `Deployment` convencional (donde las réplicas son intercambiables y un `RollingUpdate` levanta Pods nuevos en paralelo con riesgo de corrupción sobre un mismo disco), un `StatefulSet` asigna identidad fija (`kubeatlas-mongodb-0`), nombre DNS estable (`kubeatlas-mongodb-0.kubeatlas-mongodb.kubeatlas.svc.cluster.local`) y un `PersistentVolumeClaim` exclusivo por réplica.
   - **Regla general del repositorio:** usar `Deployment` para cargas *stateless* (`kubeatlas-web`, `kubeatlas-api`, `kubeatlas-chat-api-go`) y `StatefulSet` únicamente para bases de datos o sistemas con estado/identidad propia.

2. **Seguridad y acceso: recursos nativos de Kubernetes (`Secret` + `NetworkPolicy`)**
   - **Por qué:** mantiene la superficie operativa mínima en esta fase sin introducir operadores externos prematuramente.
   - **Implementación:** MongoDB corre autenticado (`MONGO_INITDB_ROOT_USERNAME` / `MONGO_INITDB_ROOT_PASSWORD` y `MONGODB_URI` generados solo en runtime dentro del `Secret` `kubeatlas-mongodb-secrets`, nunca versionados en Git) y aislado mediante `NetworkPolicy` (`allow-mongodb-from-api`) que permite tráfico TCP `27017` únicamente desde Pods etiquetados `app.kubernetes.io/name: kubeatlas-api` (bloqueando `kubeatlas-web` y `kubeatlas-chat-api-go`).
   - **Evolución planificada:** evaluar **External Secrets Operator (ESO)** sincronizado con **AWS Secrets Manager** (en LocalStack) en un laboratorio posterior para eliminar la gestión manual de secretos.

3. **Almacenamiento: `PVC` de `1Gi` en `/data/db` (`local-path` en lab; `Retain` obligatorio en producción)**
   - **Por qué:** el sistema de archivos interno del contenedor es efímero; montar un `PVC` en `/data/db` preserva colecciones (`telemetry_events`, `security_forensic_events`), índices TTL (30d/90d) y *journal* de WiredTiger ante reinicios o borrados del Pod. `1Gi` otorga margen seguro para WiredTiger siendo *thin-provisioned* en disco local.
   - **Requisito para producción real (AWS EKS):** usar `StorageClass` sobre Amazon EBS `gp3` cifrado con KMS, `ReclaimPolicy: Retain`, `AllowVolumeExpansion: true` y respaldos automáticos (o servicio administrado cuando el equipo prefiera delegar la operación de BD).

4. **Dependencia de arranque: `InitContainer` (`wait-for-mongodb`) en `kubeatlas-api`**
   - **Por qué:** en producción `kubeatlas-api` es *fail-closed* al conectar a MongoDB. Un `InitContainer` ligero y no-root (`busybox:1.36`) espera hasta que `kubeatlas-mongodb-0.kubeatlas-mongodb.kubeatlas.svc.cluster.local:27017` acepte conexiones TCP antes de arrancar Node.js, evitando reinicios innecesarios (`CrashLoopBackOff`) durante arranques en frío.

## Consecuencias

- **Positivas:** persistencia real verificable al borrar `pod/kubeatlas-mongodb-0`, aislamiento estricto en red (solo `api` → `mongodb:27017`), arranque ordenado sin condiciones de carrera y cero credenciales en Git.
- **Compromisos asumidos:** en el entorno local `local-path` usa `ReclaimPolicy: Delete` (si se borra explícitamente el `PVC`, se eliminan los datos del lab) y corre con 1 réplica (sin ReplicaSet de 3 nodos para cuidar recursos del portátil).
