# Kubernetes & Amazon EKS Lab (LocalStack)

Repositorio de práctica, arquitectura y portafolio técnico para aprender y demostrar despliegue, redes, seguridad, persistencia y automatización en **Kubernetes** utilizando **Amazon EKS emulado localmente con LocalStack** (sin infraestructura paga en producción).

## Entorno base

- **Sistema operativo:** Windows 11 + Docker Desktop
- **Cliente Kubernetes:** `kubectl` v1.36.1 (con Kustomize v5.8.1 integrado)
- **Emulador AWS local:** LocalStack (`lstk` v1.5.0)
- **Cliente AWS local:** AWS CLI v2.44.5 (apuntando únicamente al emulador local)

## Ruta de laboratorios

| Fase | Carpeta | Enfoque técnico | Estado |
| :--- | :--- | :--- | :--- |
| 01 | `labs/01-cluster-eks-localstack/` | Arranque de LocalStack, creación de clúster EKS local y conexión de `kubectl` | Completado (PR #1) |
| 02 | `labs/02-workloads-deployments/` | Managed Node Group EKS, Deployment no-root, probes y Service ClusterIP | Completado (PR #2) |
| App | `app/` | **KubeAtlas Ops Card Platform** (Astro + TS, Express hexagonal, Go SSE + Gemini/Demo) | Completado (PR #3) |
| 03 | `labs/03-kubeatlas-eks-deploy/` | Despliegue multi-servicio de KubeAtlas (`web`, `api`, `chat-api-go`), ConfigMap, Secrets, Downward API y NetworkPolicies | Completado (PR #4) |
| 04 | `labs/04-stateful-storage-migrations/` | MongoDB en `StatefulSet` + Headless Service + `PVC` (`1Gi`), `InitContainer` y `NetworkPolicy` ([ADR-001](docs/adr/ADR-001-lab04-mongodb-persistence.md)) | Completado (`lab/04-stateful-mongodb`) |
| 05 | `labs/05-kustomize-ci/` | Overlays por entorno (`dev`/`prod`) con Kustomize y validación automática en CI | Planificado |

## Buenas prácticas de Git y Seguridad

- **Rama `main` estable:** solo contiene documentación y manifiestos verificados.
- **Ramas por laboratorio y experimentos:** cada laboratorio se trabaja en ramas dedicadas (`lab/01-...`, `feat/...`, `exp/...`) para aislar experimentos y resolver conflictos de forma controlada. Consulta [`docs/git-workflow.md`](docs/git-workflow.md).
- **Conventional Commits:** `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`.
- **Higiene de secretos:** ningún archivo `.env`, `kubeconfig`, token ni credencial real se sube al repositorio (protegido por `.gitignore`).
