# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /workspace

ARG PUBLIC_API_BASE_URL=""
ARG PUBLIC_CHAT_BASE_URL=""
ENV PUBLIC_API_BASE_URL=${PUBLIC_API_BASE_URL}
ENV PUBLIC_CHAT_BASE_URL=${PUBLIC_CHAT_BASE_URL}

COPY package.json ./
COPY packages/shared-security/package.json ./packages/shared-security/
COPY apps/web/package.json ./apps/web/

RUN npm install --workspace=@kubeatlas/shared-security --workspace=@kubeatlas/web --include-workspace-root=false

COPY packages/shared-security ./packages/shared-security
COPY scripts ./scripts
COPY apps/web ./apps/web

RUN npm run --workspace=@kubeatlas/shared-security build \
 && node scripts/sync-security.mjs \
 && npm run --workspace=@kubeatlas/web build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runner

ENV API_UPSTREAM=http://api:3000
ENV CHAT_UPSTREAM=http://chat-api-go:8081

COPY --from=builder /workspace/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template

EXPOSE 8080
USER 101

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-qO-", "http://127.0.0.1:8080/healthz"]
