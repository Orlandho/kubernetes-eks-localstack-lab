import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { loadApiConfig } from '../dist/config/env.js';
import { createStructuredLogger } from '../dist/shared/logger.js';
import { ScryptPasswordHasher } from '../dist/modules/auth/adapters/ScryptPasswordHasher.js';
import { JwtTokenService } from '../dist/modules/auth/adapters/JwtTokenService.js';
import { InMemoryTelemetryRepository } from '../dist/modules/telemetry/adapters/InMemoryTelemetryRepository.js';
import { createApp } from '../dist/app.js';

async function startTestApi(overrides = {}) {
  const config = loadApiConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    CORS_ALLOWED_ORIGINS: 'http://localhost:8080',
    JWT_SECRET: 'test-jwt-secret-with-at-least-32-characters-001',
    IP_HMAC_SALT: 'test-ip-hmac-salt-zero-pii-001',
    ADMIN_USERNAME: 'atlas-ops',
  });
  const passwordHasher = new ScryptPasswordHasher();
  const tokenService = new JwtTokenService(config.jwtSecret, '15m');
  const adminPasswordHash = await passwordHasher.hash('KubeAtlas!2026');
  const dummyPasswordHash = await passwordHasher.hash('dummy-timing-shield');
  const telemetryRepo = new InMemoryTelemetryRepository({
    telemetryCapacity: overrides.telemetryCapacity ?? 50,
    forensicCapacity: 50,
  });

  const app = createApp({
    config,
    logger: createStructuredLogger('kubeatlas-api-test', true),
    telemetryRepo,
    passwordHasher,
    tokenService,
    adminPasswordHash,
    dummyPasswordHash,
    loginRateLimitMax: overrides.loginRateLimitMax ?? 5,
  });

  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    telemetryRepo,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('ScryptPasswordHasher hashes and verifies with timing-safe equality', async () => {
  const hasher = new ScryptPasswordHasher();
  const hash = await hasher.hash('StrongPass!99');
  assert.match(hash, /^scrypt\$16384\$8\$1\$[a-f0-9]+\$[a-f0-9]+$/);
  assert.equal(await hasher.verify('StrongPass!99', hash), true);
  assert.equal(await hasher.verify('WrongPass!99', hash), false);
  assert.equal(await hasher.verify('StrongPass!99', 'invalid-format'), false);
});

test('Kubernetes probes /healthz, /readyz, and RFC 9116 security.txt respond cleanly', async () => {
  const api = await startTestApi();
  try {
    const health = await fetch(`${api.baseUrl}/healthz`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await health.json()).status, 'alive');

    const ready = await fetch(`${api.baseUrl}/readyz`);
    assert.equal(ready.status, 200);
    const readyBody = await ready.json();
    assert.equal(readyBody.status, 'ready');
    assert.equal(readyBody.storage, 'memory');

    const secTxt = await fetch(`${api.baseUrl}/.well-known/security.txt`);
    assert.equal(secTxt.status, 200);
    assert.match(await secTxt.text(), /Contact: mailto:security@kubeatlas\.example/);
  } finally {
    await api.close();
  }
});

test('Auth login issues Bearer JWT, protects forensic routes, and isolates 401/403 events', async () => {
  const api = await startTestApi();
  try {
    // 1. Unauthenticated forensic access -> 401 (recorded in forensic buffer)
    const unauth = await fetch(`${api.baseUrl}/api/v1/dashboard/forensic`);
    assert.equal(unauth.status, 401);

    // 2. Disallowed CORS origin -> 403 (recorded in forensic buffer)
    const badOrigin = await fetch(`${api.baseUrl}/api/v1/dashboard/summary`, {
      headers: { Origin: 'https://intruder.example' },
    });
    assert.equal(badOrigin.status, 403);

    // 3. Invalid credentials -> 401
    const badLogin = await fetch(`${api.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'atlas-ops', password: 'WrongPassword123' }),
    });
    assert.equal(badLogin.status, 401);

    // 4. Valid login -> 200 + Bearer token
    const login = await fetch(`${api.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'atlas-ops', password: 'KubeAtlas!2026' }),
    });
    assert.equal(login.status, 200);
    const loginData = await login.json();
    assert.equal(loginData.tokenType, 'Bearer');
    assert.equal(loginData.principal.username ?? loginData.principal.sub, 'atlas-ops');

    // 5. Access /me and /dashboard/forensic with Bearer token
    const me = await fetch(`${api.baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${loginData.accessToken}` },
    });
    assert.equal(me.status, 200);

    const forensic = await fetch(`${api.baseUrl}/api/v1/dashboard/forensic`, {
      headers: { Authorization: `Bearer ${loginData.accessToken}` },
    });
    assert.equal(forensic.status, 200);
    const forensicData = await forensic.json();
    assert.equal(forensicData.retentionDays, 90);
    assert.ok(forensicData.count >= 3);
    assert.ok(forensicData.events.every((e) => [401, 403, 429].includes(e.statusCode)));
    // Zero-PII verification: clientHash must be anonymized hex, never raw loopback IP
    assert.ok(forensicData.events.every((e) => !String(e.clientHash).includes('127.0.0.1')));
  } finally {
    await api.close();
  }
});

test('Telemetry ingestion validates Zod schema and ring buffer does not evict forensic events', async () => {
  const api = await startTestApi({ telemetryCapacity: 10 });
  try {
    // Seed a forensic 401 event
    await fetch(`${api.baseUrl}/api/v1/auth/me`);

    // Invalid payload rejected with 400
    const bad = await fetch(`${api.baseUrl}/api/v1/telemetry/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'pageview', route: '/ok', email: 'pii@leak.example' }),
    });
    assert.equal(bad.status, 400);

    // Flood 15 valid telemetry events past ring buffer capacity (10)
    for (let i = 0; i < 15; i += 1) {
      const ok = await fetch(`${api.baseUrl}/api/v1/telemetry/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'cli_command',
          route: '/terminal',
          latencyMs: 12 + i,
          statusCode: 200,
        }),
      });
      assert.equal(ok.status, 202);
    }

    const summaryResp = await fetch(`${api.baseUrl}/api/v1/dashboard/summary`);
    assert.equal(summaryResp.status, 200);
    const summary = await summaryResp.json();
    assert.equal(summary.telemetry.bufferedTelemetryEvents, 10);
    assert.ok(summary.telemetry.totalTelemetryEvents >= 15);
    assert.ok(summary.telemetry.forensicSecurityEvents >= 1);
  } finally {
    await api.close();
  }
});

test('Auth login endpoint enforces 429 rate limit with Retry-After', async () => {
  const api = await startTestApi({ loginRateLimitMax: 2 });
  try {
    for (let i = 0; i < 2; i += 1) {
      const resp = await fetch(`${api.baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'atlas-ops', password: 'WrongPassword123' }),
      });
      assert.equal(resp.status, 401);
    }

    const limited = await fetch(`${api.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'atlas-ops', password: 'WrongPassword123' }),
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '900');
  } finally {
    await api.close();
  }
});
