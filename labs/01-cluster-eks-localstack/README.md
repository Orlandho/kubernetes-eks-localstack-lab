# Lab 01 · Clúster Amazon EKS local con LocalStack

## Objetivo

Levantar un clúster real de Kubernetes emulado mediante **Amazon EKS en LocalStack** (plan Student / Ultimate) sobre Windows 11 + Docker Desktop, sin cuenta paga de AWS, y verificar la conexión con `kubectl`.

## Prerrequisitos verificados

- Docker Desktop activo (`Server 29.10.2`, WSL2)
- `kubectl` v1.36.1 (Kustomize v5.8.1 integrado)
- LocalStack CLI (`@localstack/lstk` v1.5.0) autenticado con licencia `Student` (`localstack/localstack-pro:latest`, `v2026.12.0`)
- AWS CLI v2.44.5 (`Amazon.AWSCLI`) apuntando solo al emulador local

## Pasos ejecutados

### 1. Diagnóstico y arranque de LocalStack

```powershell
lstk doctor
lstk login
lstk start --type aws --non-interactive
lstk setup aws --non-interactive
```

Verificación del servicio EKS en el endpoint local de salud:

```powershell
Invoke-RestMethod -Uri "http://localhost:4566/_localstack/health"
# Edition: pro | Version: 2026.12.0 | EKS: available
```

### 2. Creación del clúster EKS y configuración de `kubectl`

```powershell
lstk aws eks create-cluster `
  --name lab-eks `
  --role-arn "arn:aws:iam::000000000000:role/eks-lab-role" `
  --resources-vpc-config "{}" `
  --region us-east-1

lstk aws eks wait cluster-active --name lab-eks --region us-east-1
lstk aws eks update-kubeconfig --name lab-eks --region us-east-1
```

### 3. Verificación del clúster

```powershell
lstk aws eks describe-cluster --name lab-eks --region us-east-1 `
  --query "cluster.{Name:name,Status:status,Version:version,Endpoint:endpoint}" --output table

kubectl config get-contexts
kubectl get nodes -o wide
kubectl get ns
```

## Resultado verificado

- **Estado EKS:** `ACTIVE` (versión `1.37`, endpoint `https://localhost.localstack.cloud:4510`)
- **Contexto `kubectl`:** `arn:aws:eks:us-east-1:000000000000:cluster/lab-eks`
- **Nodo:** `k3d-lab-eks-8f2cd714-server-0` en estado `Ready` (`v1.37.2+k3s1`, `containerd://2.3.7-k3s1`)
- **Namespaces base:** `default`, `kube-node-lease`, `kube-public`, `kube-system`

## Incidencia real resuelta (Troubleshooting)

- **Síntoma:** el primer intento de `create-cluster` pasó a estado `FAILED`.
- **Causa raíz (en logs del contenedor `localstack-aws`):** `GitHubReleaseInstaller` intentó descargar `k3d v5.9.0` vía `https://api.github.com/repos/rancher/k3d/releases/tags/v5.9.0` sin autenticación y recibió `403 API rate limit exceeded` para la IP pública compartida (CGNAT).
- **Solución sin exponer tokens al contenedor:** se descargó el binario oficial `k3d-linux-amd64` v5.9.0 directamente desde `github.com/k3d-io/k3d/releases/download/v5.9.0/k3d-linux-amd64`, se verificó su digest oficial SHA-256 (`06d8f25bc3a971c4eb29e0ff08429b180402db0f4dec838c9eac427e296800a0`) y se colocó en `/var/lib/localstack/lib/k3d/v5.9.0/k3d-linux-amd64` con permisos de ejecución (`0755`). Al recrear `lab-eks`, el clúster pasó a `ACTIVE`.

## Apagado limpio para no consumir recursos

```powershell
# Opcional: borrar el clúster EKS cuando termines la sesión
lstk aws eks delete-cluster --name lab-eks --region us-east-1
# Detener LocalStack
lstk stop
```
