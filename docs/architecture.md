# Arquitectura del laboratorio (`lab-eks` + KubeAtlas)

Esta guía resume los modelos mentales y decisiones de diseño detrás del repositorio para entender cómo interactúan **Docker**, **LocalStack EKS** y **Kubernetes**.

---

## 1. Las 4 capas de este clúster Amazon EKS local

| Capa | Componente real | Responsabilidad |
| :--- | :--- | :--- |
| **1. Cliente** | `kubectl` + `aws` CLI | Envía manifiestos YAML declarativos al API Server autenticándose mediante `aws eks get-token` (plugin `exec` en `~/.kube/config`, idéntico a AWS EKS real). |
| **2. Emulación Cloud** | `LocalStack Pro` (`localstack-aws:4566`) | Emula las APIs de AWS (`eks`, `ec2`, `iam`) sin costo de nube real y orquesta un clúster Kubernetes real (`k3d`/`k3s`) sobre Docker Desktop. |
| **3. Control Plane** | `k3d-lab-eks-*-server-0` | Ejecuta API Server, `etcd`, Scheduler y Controller Manager. Lleva el taint `control-plane:NoSchedule` para que las aplicaciones de usuario no saturen el cerebro del clúster. |
| **4. Worker Node** | `k3d-lab-eks-*-agent-lab-workers-*` | Aprovisionado vía `aws eks create-nodegroup`. Ejecuta `kubelet`, `containerd`, `CoreDNS` y todos los Pods de `kubeatlas`. |

---

## 2. Docker / Docker Compose vs. Kubernetes

- **Docker** construye y ejecuta contenedores individuales (empaqueta el runtime, código y comando de arranque en una imagen reproducible).
- **Docker Compose** levanta múltiples contenedores coordinados en **una sola máquina** (ideal para desarrollo rápido; incluido en [`app/docker-compose.yml`](../app/docker-compose.yml) como referencia de contraste).
- **Kubernetes** es un **orquestador declarativo** pensado para operación continua:
  - **Auto-recuperación real:** combina `readinessProbe` (`/readyz`) y `livenessProbe` (`/healthz`) para sacar del balanceador Pods no saludables y recrear Pods caídos automáticamente.
  - **Actualizaciones sin caída:** `RollingUpdate` (`maxUnavailable: 0`, `maxSurge: 1`) reemplaza réplicas progresivamente sin cortar tráfico.
  - **Service Discovery y balanceo:** los `Pods` son efímeros y cambian de IP; un `Service` `ClusterIP` mantiene una IP y nombre DNS estable (`kubeatlas-api.kubeatlas.svc.cluster.local`) repartiendo tráfico entre réplicas sanas.
  - **Seguridad por diseño:** separación de entornos por `Namespace`, configuración (`ConfigMap`) vs. credenciales (`Secret`), perfiles `securityContext` no-root y microsegmentación con `NetworkPolicies`.

---

## 3. Cuándo usar `Deployment` vs. `StatefulSet`

| Criterio | `Deployment` (Stateless) | `StatefulSet` (Stateful) |
| :--- | :--- | :--- |
| **Identidad de Pods** | Intercambiables con sufijo aleatorio (`kubeatlas-api-7d4bd8f8ff-kjs4l`) | Fija y ordenada (`kubeatlas-mongodb-0`) |
| **Red / DNS** | IP estable en `Service` balanceando entre cualquier réplica | Headless Service (`clusterIP: None`) con DNS por réplica |
| **Almacenamiento** | Efímero (o compartido solo lectura) | `PersistentVolumeClaim` exclusivo por réplica (`volumeClaimTemplates`) |
| **Casos en este repo** | `kubeatlas-web`, `kubeatlas-api`, `kubeatlas-chat-api-go` | `kubeatlas-mongodb` (`1Gi` montado en `/data/db`) |

---

## 4. Matriz Zero-Trust de tráfico (`NetworkPolicies` en `kubeatlas`)

Al existir `default-deny-ingress`, cualquier conexión entrante no autorizada explícitamente queda bloqueada:

| Origen | Destino | Puerto TCP | Política | Estado |
| :--- | :--- | :--- | :--- | :--- |
| Externo / `port-forward` | `kubeatlas-web` | `8080` | `allow-web-ingress` | Permitido |
| `kubeatlas-web` | `kubeatlas-api` | `3000` | `allow-api-from-web` | Permitido |
| `kubeatlas-web` | `kubeatlas-chat-api-go` | `8081` | `allow-chat-from-web` | Permitido |
| `kubeatlas-api` (`InitContainer` + `api`) | `kubeatlas-mongodb` | `27017` | `allow-mongodb-from-api` | Permitido |
| `kubeatlas-web` / `kubeatlas-chat-api-go` | `kubeatlas-mongodb` | `27017` | `default-deny-ingress` | **Bloqueado (verificado)** |
