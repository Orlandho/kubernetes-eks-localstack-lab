import assert from 'node:assert/strict';
import test from 'node:test';
import { createEdgeGuard } from '../src/guard.mjs';

test('rejects unknown routes with 404 and unsupported methods with 405', async () => {
  let upstreamCalled = false;
  const guard = createEdgeGuard({
    upstreamOrigin: 'http://chat-api-go:8081',
    allowedOrigins: ['http://localhost:8080'],
    fetchImpl: async () => {
      upstreamCalled = true;
      return new Response('ok');
    },
  });

  const notFound = await guard(new Request('https://edge.kubeatlas.example/unknown'));
  assert.equal(notFound.status, 404);
  assert.equal(upstreamCalled, false);

  const methodNotAllowed = await guard(
    new Request('https://edge.kubeatlas.example/api/v1/chat/stream', {
      method: 'GET',
      headers: { Origin: 'http://localhost:8080' },
    }),
  );
  assert.equal(methodNotAllowed.status, 405);
  assert.equal(methodNotAllowed.headers.get('allow'), 'POST, OPTIONS');
  assert.equal(upstreamCalled, false);
});

test('enforces strict origin allowlist and handles CORS preflight locally', async () => {
  let upstreamCalled = false;
  const guard = createEdgeGuard({
    upstreamOrigin: 'http://chat-api-go:8081',
    allowedOrigins: ['https://kubeatlas.example'],
    fetchImpl: async () => {
      upstreamCalled = true;
      return new Response('ok');
    },
  });

  const forbidden = await guard(
    new Request('https://edge.kubeatlas.example/api/v1/chat/session', {
      method: 'POST',
      headers: { Origin: 'https://malicious.example' },
    }),
  );
  assert.equal(forbidden.status, 403);
  assert.equal(upstreamCalled, false);

  const preflight = await guard(
    new Request('https://edge.kubeatlas.example/api/v1/chat/stream', {
      method: 'OPTIONS',
      headers: { Origin: 'https://kubeatlas.example' },
    }),
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://kubeatlas.example');
  assert.equal(upstreamCalled, false);
});

test('strips spoofed shield header, injects real edge shield, and passes through SSE stream', async () => {
  let seenHeaders = null;
  const guard = createEdgeGuard({
    upstreamOrigin: 'http://chat-api-go:8081',
    allowedOrigins: ['https://kubeatlas.example'],
    edgeShieldSecret: 'super-secret-edge-shield-value',
    fetchImpl: async (_url, init) => {
      seenHeaders = new Headers(init.headers);
      const sseBody = 'event: accepted\ndata: {"mode":"demo"}\n\nevent: delta\ndata: {"text":"hello"}\n\n';
      return new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    },
  });

  const resp = await guard(
    new Request('https://edge.kubeatlas.example/api/v1/chat/stream', {
      method: 'POST',
      headers: {
        Origin: 'https://kubeatlas.example',
        'Content-Type': 'application/json',
        'X-KubeAtlas-Edge-Shield': 'spoofed-by-attacker',
        'X-KubeAtlas-Ref': 'abcdef012345',
      },
      body: JSON.stringify({ message: 'ping' }),
    }),
  );

  assert.equal(resp.status, 200);
  assert.equal(seenHeaders.get('x-kubeatlas-edge-shield'), 'super-secret-edge-shield-value');
  assert.equal(seenHeaders.get('x-kubeatlas-ref'), 'abcdef012345');
  assert.equal(resp.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(resp.headers.get('x-frame-options'), 'DENY');
  assert.equal(resp.headers.get('x-accel-buffering'), 'no');
  assert.match(await resp.text(), /event: delta/);
});

test('enforces per-client in-memory rate limiting with Retry-After', async () => {
  let clock = 1_000_000;
  const guard = createEdgeGuard({
    upstreamOrigin: 'http://chat-api-go:8081',
    allowedOrigins: ['https://kubeatlas.example'],
    rateLimitPerMin: 2,
    windowMs: 60_000,
    now: () => clock,
    fetchImpl: async () => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  });

  const makeReq = () =>
    new Request('https://edge.kubeatlas.example/api/v1/chat/session', {
      method: 'POST',
      headers: {
        Origin: 'https://kubeatlas.example',
        'CF-Connecting-IP': '203.0.113.10',
      },
    });

  assert.equal((await guard(makeReq())).status, 200);
  assert.equal((await guard(makeReq())).status, 200);

  const limited = await guard(makeReq());
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');

  clock += 61_000;
  assert.equal((await guard(makeReq())).status, 200);
});

test('maps upstream redirect and transport errors to 502', async () => {
  const redirectGuard = createEdgeGuard({
    upstreamOrigin: 'http://chat-api-go:8081',
    allowedOrigins: ['https://kubeatlas.example'],
    fetchImpl: async () => new Response(null, { status: 302, headers: { Location: 'https://other.example' } }),
  });
  const r1 = await redirectGuard(
    new Request('https://edge.kubeatlas.example/api/v1/chat/session', {
      method: 'POST',
      headers: { Origin: 'https://kubeatlas.example' },
    }),
  );
  assert.equal(r1.status, 502);

  const downGuard = createEdgeGuard({
    upstreamOrigin: 'http://chat-api-go:8081',
    allowedOrigins: ['https://kubeatlas.example'],
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  const r2 = await downGuard(
    new Request('https://edge.kubeatlas.example/api/v1/chat/session', {
      method: 'POST',
      headers: { Origin: 'https://kubeatlas.example' },
    }),
  );
  assert.equal(r2.status, 502);
});
