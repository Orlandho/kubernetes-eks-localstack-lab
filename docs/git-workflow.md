# Flujo de trabajo con Git

Este repositorio sigue un flujo de ramas limpio pensado para aprender sin romper avances previos y dejar un historial legible de portafolio.

## Convención de ramas

| Prefijo | Uso | Ejemplo |
| :--- | :--- | :--- |
| `main` | Estado estable y verificado de los laboratorios completados | `main` |
| `lab/<nn>-<tema>` | Desarrollo ordenado de cada fase del laboratorio | `lab/01-eks-bootstrap` |
| `exp/<tema>` | Experimentos exploratorios o pruebas con riesgo de conflicto | `exp/network-policy-deny-all` |
| `fix/<tema>` | Correcciones puntuales de manifiestos o scripts | `fix/readiness-probe-path` |

## Conventional Commits

Usa mensajes cortos y descriptivos en imperativo:

- `feat(lab01): add eks local cluster bootstrap guide`
- `fix(lab02): adjust readinessProbe port for api deployment`
- `docs(readme): document verified cluster setup`
- `chore(git): configure ignore rules for kubeconfig and secrets`

## Reglas de seguridad antes de cada commit

1. Revisa `git status` y `git diff --staged` antes de confirmar.
2. Verifica que nunca entren tokens, archivos `.env`, `kubeconfig` ni claves privadas.
3. Prueba los manifiestos localmente antes de fusionar una rama `lab/*` o `exp/*` hacia `main`.
