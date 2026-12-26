# ADR-002 · Entornos declarativos con Kustomize, Autoescalado (HPA) y CI en GitHub Actions (Lab 05)

- **Estado:** Aceptado
- **Fecha:** 2026-12-25
- **Contexto:** `kubernetes-eks-localstack-lab` — Separación multi-entorno (`dev` / `prod`), escalado automático con `metrics-server` y validación continua en Pull Requests.

## Contexto

En los Labs 03 y 04 desplegamos KubeAtlas y MongoDB en un único namespace (`kubeatlas`) mediante manifiestos fijos. En un entorno profesional, duplicar carpetas YAML completas para `dev`, `staging` y `prod` genera deriva de configuración (*configuration drift*), errores al propagar parches de seguridad y costos innecesarios en desarrollo. Además, necesitamos comprobar automáticamente en cada Pull Request que tanto la aplicación (`Node` + `Go`) como los manifiestos Kubernetes cumplen el esquema oficial y las reglas de endurecimiento (*hardening*).

## Decisiones tomadas

1. **Gestión multi-entorno: Kustomize nativo (`base/` + `overlays/dev` + `overlays/prod`)**
   - **Por qué:** `Kustomize` (v5.8.1) viene integrado directamente en `kubectl apply -k`, sin plantillas frágiles ni dependencias extra.
   - **Diseño:**
     - `labs/05-kustomize-ci/base/` contiene la definición común de los 3 servicios *stateless* (`kubeatlas-web`, `kubeatlas-api`, `kubeatlas-chat-api-go`), el `ConfigMap` base y las 4 `NetworkPolicies` base (`default-deny-ingress` + permisos explícitos).
     - `overlays/dev/` despliega en el namespace aislado **`kubeatlas-dev`** con `1` réplica por servicio, recursos más ligeros y almacenamiento en memoria (`NODE_ENV=development`), ideal para iteración rápida sin levantar MongoDB.
     - `overlays/prod/` despliega en el namespace aislado **`kubeatlas-prod`** con mínimo `2` réplicas, **MongoDB 7 en `StatefulSet` + `PVC 1Gi`** (siguiendo [ADR-001](ADR-001-lab04-mongodb-persistence.md)), `InitContainer` `wait-for-mongodb`, `NetworkPolicy` `allow-mongodb-from-api` y **3 `HorizontalPodAutoscaler` (`autoscaling/v2`)**.
   - Se utiliza la sintaxis moderna `labels:` (`includeSelectors: false`) en vez del campo deprecado `commonLabels`, evitando mutar selectores inmutables.

2. **Autoescalado horizontal (`HPA` `autoscaling/v2`): solo en servicios *stateless***
   - **Servicios con `HPA` en `prod`:**
     - `kubeatlas-api`: `minReplicas: 2`, `maxReplicas: 5`, objetivo CPU `60%`.
     - `kubeatlas-web`: `minReplicas: 2`, `maxReplicas: 4`, objetivo CPU `70%`.
     - `kubeatlas-chat-api-go`: `minReplicas: 2`, `maxReplicas: 4`, objetivo CPU `70%`.
   - **Por qué NO se aplica `HPA` a MongoDB (`StatefulSet`):** escalar una base de datos no consiste en clonar Pods por CPU; requiere topología de réplica (Primary/Secondary, *oplog*, elección de quórum o *sharding*). Escalar ciegamente con `HPA` degrada o rompe la consistencia.
   - **Consideración real en `chat-api-go` (API externa y rate limit):** aunque multiplicar Pods de `chat-api-go` con la misma `GEMINI_API_KEY` no "satura" la infraestructura global de Google (que escala detrás de sus balanceadores), sí converge contra las **cuotas por proyecto/llave (RPM/TPM)** pudiendo recibir `HTTP 429`, y cada réplica lleva su propio rate limiter en memoria. En producción real con múltiples réplicas se debe acompañar con un almacén compartido (Redis/Valkey) y *backoff* ante `429`.

3. **Pipeline de Integración Continua (`.github/workflows/ci.yml`)**
   - Ejecuta en cada `push` a `main` y cada `pull_request` tres trabajos independientes con permisos mínimos (`contents: read`):
     1. **`app-node-tests`:** instala dependencias (`npm ci` en `app/`), corre `npm run typecheck`, `npm run build` y `npm test` (20/20 pruebas).
     2. **`app-go-tests`:** ejecuta `go vet ./...` y `go test -race -count=1 ./...` en `app/apps/chat-api-go`.
     3. **`k8s-validate-and-security`:** renderiza `kubectl kustomize` para `overlays/dev` y `overlays/prod`, valida todos los manifiestos (`labs/02`..`labs/05`) contra los esquemas oficiales de Kubernetes con **`kubeconform -strict`** y ejecuta auditoría de seguridad estática (**`trivy config`** + verificación explícita de hardening no-root y ausencia de secretos).

## Consecuencias

- **Positivas:** `dev` y `prod` coexisten aislados en el mismo clúster sin duplicar manifiestos; las regresiones en TypeScript, Go, YAML o seguridad se bloquean automáticamente antes de fusionar a `main`.
- **Compromisos asumidos:** los `Secret` reales siguen generándose fuera de Git en tiempo de despliegue (evolución natural futura: External Secrets Operator + AWS Secrets Manager en LocalStack).
