# KubeAtlas Ops Card Platform (`app/`)

Cloud-native monorepo web application designed from scratch as a realistic multi-service workload for **Kubernetes & Amazon EKS on LocalStack** (`kubernetes-eks-localstack-lab`).

> **Fictional Identity Notice:** KubeAtlas Cloud Labs, `kubeatlas.example`, and *Sora Navarro* are 100% fictional demo entities created exclusively for this Kubernetes lab. No personal data, real domains, or real credentials exist in this codebase.

---

## Monorepo Architecture

```text
app/
├── packages/
│   └── shared-security/    # OWASP headers, exact-origin CORS, RFC 9116 security.txt, constant-time shield
├── apps/
│   ├── web/                # Astro + TypeScript Ops Card, CLI Terminal, Telemetry Dashboard, Cluster Mesh Lab, SSE Chat
│   ├── api/                # Express + TypeScript Modular Hexagonal API (auth, telemetry, dashboard, system)
│   ├── chat-api-go/        # Go stdlib AI chat microservice (anonymous sessions, rate limit, SSE, Gemini/Demo mode)
│   └── chat-edge/          # Portable Edge Worker & NGINX reverse-proxy guard (rate limit, headers, origin shield)
├── scripts/
│   └── sync-security.mjs   # Syncs RFC 9116 security.txt from @kubeatlas/shared-security into apps/web/public
├── docker-compose.yml      # Local multi-container contrast stack vs Kubernetes manifests
└── .env.example            # Sanitized environment template (zero real secrets)
```

---

## Services & Kubernetes Readiness

| Service | Stack | Port | Non-Root User | Liveness / Readiness Probes | Persistence / External Calls |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/web` | Astro + TS + `nginxinc/nginx-unprivileged` | `8080` | `UID 101` | `GET /healthz`, `GET /readyz` | Static assets + reverse proxy to `api` & `chat-api-go` |
| `apps/api` | Node.js + Express + TS (Hexagonal) + Zod | `3000` | `node` | `GET /healthz`, `GET /readyz` | MongoDB (`MONGODB_URI`) with deterministic in-memory fallback |
| `apps/chat-api-go` | Go stdlib + `distroless/static:nonroot` | `8081` | `nonroot` | `GET /healthz`, `GET /readyz` | Google Gemini REST SSE (`GEMINI_API_KEY`) or deterministic Demo Mode |
| `apps/chat-edge` | WinterCG Worker / NGINX proxy template | Edge / `8082` | Managed / Non-root | Proxies `/healthz`, `/readyz` | Origin shielding (`X-KubeAtlas-Edge-Shield`) & edge rate limiting |

### Security Controls (OWASP Top 10 & Zero-PII)

- **OWASP A01 / A07 (Auth & Session Storage):** `apps/api/src/modules/auth` uses native Node `crypto.scrypt` (`N=16384, r=8, p=1, keylen=64`) + `crypto.timingSafeEqual` (including dummy hash verification to prevent username timing enumeration). The frontend stores Bearer JWTs strictly inside a private closure in volatile RAM (`src/lib/authStore.ts`) — zero `localStorage` or `sessionStorage`.
- **OWASP A03 (Validation & XSS):** Strict Zod `.strict()` payload parsing on `apps/api`; DOM updates in `apps/web` use `textContent` instead of unsafe `innerHTML`.
- **OWASP A09 (Forensic Audit Segregation):** `apps/api/src/modules/telemetry` anonymizes client IPs via irreversible HMAC-SHA256 (`Zero-PII`) and physically separates the 500-event public telemetry ring buffer (30-day MongoDB TTL) from the 90-day forensic security buffer (`401`, `403`, `429`), preventing normal traffic bursts from evicting security incidents.
- **RFC 9116 & Origin Shielding:** `@kubeatlas/shared-security` acts as the single source of truth for OWASP headers, exact-origin CORS allowlists, RFC 9116 `security.txt`, and constant-time shield validation shared between `chat-edge` and `chat-api-go`.

---

## Local Build & Verification

From `app/`:

```bash
# Install monorepo dependencies
npm install

# Full typecheck & production build (shared-security, api, web)
npm run typecheck
npm run build

# Run all Node.js workspace unit & integration tests
npm test
```

From `app/apps/chat-api-go/`:

```bash
go vet ./...
go test -v -count=1 ./...
```

### Docker Compose vs Kubernetes Contrast

`app/docker-compose.yml` mirrors the exact service topology, container ports, and probe contracts that map into Kubernetes `Deployments`, `Services`, `ConfigMaps`, `Secrets`, `StatefulSets`, and `Ingress` across `labs/02-*` through `labs/05-*`:

- **`docker-compose.yml` environment variables** map to Kubernetes `ConfigMap` (non-sensitive config like `CORS_ALLOWED_ORIGINS`, `GEMINI_MODEL`, `API_UPSTREAM`) and `Secret` (`JWT_SECRET`, `IP_HMAC_SALT`, `ADMIN_PASSWORD_HASH`, `CHAT_SIGNING_SECRET`, `GEMINI_API_KEY`).
- **`healthcheck` blocks** map directly to Kubernetes `livenessProbe` (`GET /healthz`) and `readinessProbe` (`GET /readyz`).
- **Stateless vs Stateful boundary:** `web`, `api`, and `chat-api-go` scale horizontally as `Deployments`, while `mongodb` maps to an optional `StatefulSet` + PVC (`apps/api` automatically falls back to its deterministic in-memory ring buffer when `MONGODB_URI` is unset).
