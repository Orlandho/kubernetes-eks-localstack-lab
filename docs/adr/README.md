# Architecture Decision Records (ADRs)

Este directorio registra las decisiones arquitectónicas relevantes tomadas a lo largo de los laboratorios, documentando el contexto real del clúster, las alternativas evaluadas, los compromisos asumidos y los requisitos para llevar el diseño a producción en AWS EKS.

## Índice

| ID | Título | Estado | Laboratorio |
| :--- | :--- | :--- | :--- |
| [ADR-001](ADR-001-lab04-mongodb-persistence.md) | Estrategia de persistencia para MongoDB en KubeAtlas (`StatefulSet`, recursos nativos, `PVC 1Gi` e `InitContainer`) | Aceptado | Lab 04 |
| [ADR-002](ADR-002-lab05-kustomize-hpa-ci.md) | Entornos con Kustomize (`dev`/`prod`), autoescalado `HPA` solo en servicios *stateless* y CI en GitHub Actions | Aceptado | Lab 05 |

## Estructura mínima para nuevos ADRs

1. **Contexto:** evidencia observada en el clúster y problema técnico a resolver.
2. **Decisiones tomadas:** elección concreta, justificación técnica y reglas generales.
3. **Consecuencias:** beneficios, compromisos asumidos en el laboratorio local y ajustes exigidos para producción real.
