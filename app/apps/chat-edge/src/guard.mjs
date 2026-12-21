const EDGE_SHIELD_HEADER = 'x-kubeatlas-edge-shield';
const CORRELATION_HEADER = 'x-kubeatlas-ref';
const SESSION_HEADER = 'x-kubeatlas-session';

const BASE_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
});

const ALLOWED_ROUTES = Object.freeze({
  '/healthz': ['GET'],
  '/readyz': ['GET'],
  '/api/v1/chat/session': ['POST', 'OPTIONS'],
  '/api/v1/chat/stream': ['POST', 'OPTIONS'],
});

function generateCorrelationRef() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function resolveCorrelationRef(candidate) {
  if (typeof candidate === 'string' && /^[0-9a-f]{12}$/.test(candidate.trim())) {
    return candidate.trim();
  }
  return generateCorrelationRef();
}

function normalizeOrigins(origins) {
  const result = new Set();
  for (const item of origins ?? []) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed === '*') continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        result.add(parsed.origin);
      }
    } catch {
      // Ignore invalid origins
    }
  }
  return result;
}

export function createEdgeRateLimiter({ limit = 30, windowMs = 60_000, now = () => Date.now() } = {}) {
  const buckets = new Map();

  return function allow(clientKey) {
    const current = now();
    if (buckets.size > 4096) {
      for (const [k, entry] of buckets) {
        if (current - entry.windowStart >= windowMs) {
          buckets.delete(k);
        }
      }
    }

    const entry = buckets.get(clientKey);
    if (!entry || current - entry.windowStart >= windowMs) {
      buckets.set(clientKey, { windowStart: current, count: 1 });
      return { allowed: true, retryAfterSec: 0 };
    }

    if (entry.count >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (current - entry.windowStart)) / 1000));
      return { allowed: false, retryAfterSec };
    }

    entry.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}

function buildJsonResponse(status, payload, { ref, origin, extraHeaders = {} } = {}) {
  const headers = new Headers({
    ...BASE_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    [CORRELATION_HEADER]: ref,
    ...extraHeaders,
  });

  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Access-Control-Expose-Headers', 'X-KubeAtlas-Ref, Retry-After');
    headers.set('Vary', 'Origin');
  }

  return new Response(JSON.stringify(payload), { status, headers });
}

export function createEdgeGuard(options) {
  const upstreamOrigin = typeof options?.upstreamOrigin === 'string'
    ? options.upstreamOrigin.replace(/\/+$/, '')
    : '';
  const allowedOrigins = normalizeOrigins(options?.allowedOrigins);
  const edgeShieldSecret = typeof options?.edgeShieldSecret === 'string'
    ? options.edgeShieldSecret.trim()
    : '';
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const allowClient = createEdgeRateLimiter({
    limit: options?.rateLimitPerMin ?? 30,
    windowMs: options?.windowMs ?? 60_000,
    now: options?.now,
  });

  if (!upstreamOrigin) {
    throw new Error('upstreamOrigin is required for createEdgeGuard');
  }

  return async function handleEdgeRequest(request) {
    const url = new URL(request.url);
    const ref = resolveCorrelationRef(request.headers.get(CORRELATION_HEADER));
    const path = url.pathname;
    const allowedMethods = ALLOWED_ROUTES[path];

    if (!allowedMethods || url.search.length > 0) {
      return buildJsonResponse(404, { error: 'NOT_FOUND', ref }, { ref });
    }

    const isProbe = path === '/healthz' || path === '/readyz';
    const rawOrigin = request.headers.get('origin')?.trim() ?? '';

    if (!isProbe && rawOrigin.length > 0 && !allowedOrigins.has(rawOrigin)) {
      return buildJsonResponse(403, { error: 'ORIGIN_FORBIDDEN', ref }, { ref });
    }

    const corsOrigin = !isProbe && rawOrigin.length > 0 && allowedOrigins.has(rawOrigin)
      ? rawOrigin
      : undefined;

    if (!allowedMethods.includes(request.method)) {
      return buildJsonResponse(
        405,
        { error: 'METHOD_NOT_ALLOWED', ref },
        { ref, origin: corsOrigin, extraHeaders: { Allow: allowedMethods.join(', ') } },
      );
    }

    if (request.method === 'OPTIONS') {
      const preflightHeaders = new Headers({
        ...BASE_SECURITY_HEADERS,
        [CORRELATION_HEADER]: ref,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-KubeAtlas-Session, X-KubeAtlas-Ref',
        'Access-Control-Max-Age': '600',
      });
      if (corsOrigin) {
        preflightHeaders.set('Access-Control-Allow-Origin', corsOrigin);
        preflightHeaders.set('Access-Control-Allow-Credentials', 'true');
        preflightHeaders.set('Vary', 'Origin');
      }
      return new Response(null, { status: 204, headers: preflightHeaders });
    }

    if (!isProbe) {
      const clientKey =
        request.headers.get('cf-connecting-ip')?.trim() ||
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        'anonymous-edge';
      const rate = allowClient(clientKey);
      if (!rate.allowed) {
        return buildJsonResponse(
          429,
          { error: 'EDGE_RATE_LIMITED', ref },
          {
            ref,
            origin: corsOrigin,
            extraHeaders: { 'Retry-After': String(rate.retryAfterSec) },
          },
        );
      }
    }

    // Closed header allowlist forwarded upstream (never forward client-injected shield headers).
    const upstreamHeaders = new Headers();
    upstreamHeaders.set(CORRELATION_HEADER, ref);
    if (corsOrigin) {
      upstreamHeaders.set('Origin', corsOrigin);
    }
    const contentType = request.headers.get('content-type');
    if (contentType) {
      upstreamHeaders.set('Content-Type', contentType);
    }
    const sessionHeader = request.headers.get(SESSION_HEADER);
    if (sessionHeader) {
      upstreamHeaders.set(SESSION_HEADER, sessionHeader);
    }
    const cookieHeader = request.headers.get('cookie');
    if (cookieHeader && !isProbe) {
      upstreamHeaders.set('Cookie', cookieHeader);
    }
    if (edgeShieldSecret.length > 0) {
      upstreamHeaders.set(EDGE_SHIELD_HEADER, edgeShieldSecret);
    }

    const upstreamUrl = `${upstreamOrigin}${path}`;
    let upstreamResp;
    try {
      upstreamResp = await fetchImpl(upstreamUrl, {
        method: request.method,
        headers: upstreamHeaders,
        body: request.method === 'POST' ? request.body : undefined,
        redirect: 'manual',
        duplex: request.method === 'POST' ? 'half' : undefined,
      });
    } catch {
      return buildJsonResponse(502, { error: 'UPSTREAM_UNAVAILABLE', ref }, { ref, origin: corsOrigin });
    }

    if (upstreamResp.status >= 300 && upstreamResp.status < 400) {
      return buildJsonResponse(502, { error: 'UPSTREAM_REDIRECT', ref }, { ref, origin: corsOrigin });
    }

    const outHeaders = new Headers(BASE_SECURITY_HEADERS);
    outHeaders.set(CORRELATION_HEADER, ref);

    const upstreamCT = upstreamResp.headers.get('content-type');
    if (upstreamCT) {
      outHeaders.set('Content-Type', upstreamCT);
    }
    if (upstreamCT && upstreamCT.startsWith('text/event-stream')) {
      outHeaders.set('Cache-Control', 'no-cache, no-store, no-transform');
      outHeaders.set('X-Accel-Buffering', 'no');
    }

    const retryAfter = upstreamResp.headers.get('retry-after');
    if (retryAfter && /^[0-9]{1,5}$/.test(retryAfter.trim())) {
      outHeaders.set('Retry-After', retryAfter.trim());
    }

    const setCookie = upstreamResp.headers.get('set-cookie');
    if (setCookie && path === '/api/v1/chat/session') {
      outHeaders.set('Set-Cookie', setCookie);
    }

    if (corsOrigin) {
      outHeaders.set('Access-Control-Allow-Origin', corsOrigin);
      outHeaders.set('Access-Control-Allow-Credentials', 'true');
      outHeaders.set('Access-Control-Expose-Headers', 'X-KubeAtlas-Ref, Retry-After');
      outHeaders.set('Vary', 'Origin');
    }

    return new Response(upstreamResp.body, {
      status: upstreamResp.status,
      headers: outHeaders,
    });
  };
}
