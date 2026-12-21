# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /workspace

COPY package.json ./
COPY packages/shared-security/package.json ./packages/shared-security/
COPY apps/api/package.json ./apps/api/

RUN npm install --workspace=@kubeatlas/shared-security --workspace=@kubeatlas/api --include-workspace-root=false

COPY packages/shared-security ./packages/shared-security
COPY apps/api ./apps/api

RUN npm run --workspace=@kubeatlas/shared-security build \
 && npm run --workspace=@kubeatlas/api build

FROM node:22-alpine AS runner
WORKDIR /workspace

ENV NODE_ENV=production
ENV PORT=3000

COPY package.json ./
COPY packages/shared-security/package.json ./packages/shared-security/
COPY apps/api/package.json ./apps/api/

RUN npm install --omit=dev --workspace=@kubeatlas/shared-security --workspace=@kubeatlas/api --include-workspace-root=false \
 && npm cache clean --force

COPY --from=builder /workspace/packages/shared-security/dist ./packages/shared-security/dist
COPY --from=builder /workspace/apps/api/dist ./apps/api/dist

RUN chown -R node:node /workspace

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "apps/api/dist/server.js"]
