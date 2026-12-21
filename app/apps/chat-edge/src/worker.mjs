import { createEdgeGuard } from './guard.mjs';

let cachedHandler = null;
let cachedSignature = '';

function getHandler(env) {
  const upstreamOrigin = env?.EDGE_UPSTREAM_CHAT_URL || 'http://chat-api-go:8081';
  const rawOrigins = env?.CHAT_ALLOWED_ORIGINS || 'http://localhost:8080,http://127.0.0.1:8080';
  const edgeShieldSecret = env?.EDGE_SHIELD_SECRET || '';
  const rateLimitPerMin = Number(env?.CHAT_RATE_LIMIT_PER_MIN || 30);

  const signature = `${upstreamOrigin}|${rawOrigins}|${edgeShieldSecret.length}|${rateLimitPerMin}`;
  if (!cachedHandler || cachedSignature !== signature) {
    cachedHandler = createEdgeGuard({
      upstreamOrigin,
      allowedOrigins: rawOrigins.split(','),
      edgeShieldSecret,
      rateLimitPerMin,
    });
    cachedSignature = signature;
  }
  return cachedHandler;
}

export default {
  async fetch(request, env) {
    const handler = getHandler(env);
    return handler(request);
  },
};
