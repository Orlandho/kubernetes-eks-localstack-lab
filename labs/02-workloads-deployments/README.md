# Lab 02 · Workloads, Managed Node Group, Deployments, Probes y Service

## De Docker Compose a Kubernetes

Si vienes de `docker-compose.yml`, así se mapean las piezas de este laboratorio:

| En Docker Compose | En Kubernetes (Lab 02) | Archivo |
| :--- | :--- | :--- |
| Proyecto aislado | `Namespace` (`lab02-web`) | `00-namespace.yaml` |
| Volúmenes de configuración / archivos estáticos | `ConfigMap` (`web-app-config`) | `01-configmap.yaml` |
| Servicio con imagen + `restart: unless-stopped` | `Deployment` (`web-app`, 2 réplicas, `RollingUpdate`, no-root, probes) | `02-deployment.yaml` |
| Nombre DNS interno entre contenedores | `Service` (`ClusterIP` en puerto `80` → `8080`) | `03-service.yaml` |

## Prerrequisito real de Amazon EKS: Managed Node Group

Al aplicar el `Deployment` solo con el clúster recién creado, los Pods quedan en `Pending` (`FailedScheduling`) porque el nodo `control-plane` trae el *taint* `node-role.kubernetes.io/control-plane=true:NoSchedule` (igual que en Amazon EKS real). Para agendar aplicaciones se crea un **Managed Node Group** con nodos *worker*:

```powershell
# 1. Consultar subredes de la VPC por defecto en LocalStack
lstk aws ec2 describe-subnets --region us-east-1 --query "Subnets[0:2].SubnetId" --output text

# 2. Crear Managed Node Group (reemplaza las subredes con las devueltas arriba)
lstk aws eks create-nodegroup `
  --cluster-name lab-eks `
  --nodegroup-name lab-workers `
  --node-role "arn:aws:iam::000000000000:role/eks-node-role" `
  --subnets <SUBNET_1> <SUBNET_2> `
  --scaling-config 'minSize=1,maxSize=2,desiredSize=1' `
  --region us-east-1

lstk aws eks wait nodegroup-active --cluster-name lab-eks --nodegroup-name lab-workers --region us-east-1
kubectl get nodes -o wide
```

## Buenas prácticas aplicadas desde el inicio

- **Aislamiento:** todo corre en el namespace `lab02-web`, nunca en `default`.
- **Mínimo privilegio en contenedores:** imagen oficial sin root (`nginxinc/nginx-unprivileged:stable-alpine`), `runAsNonRoot: true`, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]` y perfil `seccomp` `RuntimeDefault`.
- **Límites de recursos:** `requests` y `limits` explícitos de CPU y memoria.
- **Salud automática:** `readinessProbe` (decide si el Pod recibe tráfico del Service) y `livenessProbe` (reinicia el contenedor si se cuelga) consultando `/healthz`.
- **Actualización sin caída:** `RollingUpdate` con `maxUnavailable: 0` y `maxSurge: 1`.

## Despliegue y verificación

```powershell
# 1. Aplicar todos los manifiestos del laboratorio
kubectl apply -f labs/02-workloads-deployments/

# 2. Esperar a que el Deployment esté sano
kubectl rollout status deployment/web-app -n lab02-web

# 3. Inspeccionar recursos y EndpointSlices del Service (API moderna K8s v1.33+)
kubectl get deploy,rs,pods,svc,endpointslices,cm -n lab02-web -o wide

# 4. Probar tráfico interno pasando por CoreDNS + Service ClusterIP
$pod = kubectl get pods -n lab02-web -l app.kubernetes.io/name=web-app -o jsonpath='{.items[0].metadata.name}'
kubectl exec -n lab02-web $pod -- wget -qO- http://web-app.lab02-web.svc.cluster.local/healthz
kubectl exec -n lab02-web $pod -- wget -qO- http://web-app.lab02-web.svc.cluster.local/
```

## Resultado verificado

- **Nodos activos (2):** `k3d-lab-eks-8f2cd714-server-0` (`control-plane`, `Ready`) + `k3d-lab-eks-8f2cd714-agent-lab-workers-0-0` (worker del nodegroup `lab-workers`, `Ready`).
- **Deployment `web-app`:** `2/2` réplicas `Running` en el nodo worker (`10.44.3.2:8080` y `10.44.3.3:8080`), 0 reinicios.
- **Service `web-app` (`ClusterIP` `10.45.202.126:80`):** enrutamiento HTTP verificado en `/healthz` (`ok`) y `/` (`Lab 02 activo en Amazon EKS local`).

## Experimentos guiados para practicar ahora

```powershell
# Abrir la web en tu navegador local (http://localhost:8080)
kubectl port-forward svc/web-app 8080:80 -n lab02-web

# Probar auto-recuperación (borra 1 Pod y observa cómo Kubernetes crea otro)
kubectl delete pod -l app.kubernetes.io/name=web-app -n lab02-web --wait=false
kubectl get pods -n lab02-web -w

# Escalar a 3 réplicas y volver a 2
kubectl scale deployment/web-app --replicas=3 -n lab02-web
kubectl scale deployment/web-app --replicas=2 -n lab02-web
```
