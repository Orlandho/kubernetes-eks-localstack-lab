import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createVolatileAuthStore } from '../dist-lib/authStore.js';
import { autocompleteCommand, executeTerminalCommand } from '../dist-lib/terminalEngine.js';
import { ClusterSimulator } from '../dist-lib/meshSimulator.js';
import { buildOfflineFallbackReply, createSseParser } from '../dist-lib/sseParser.js';

const here = dirname(fileURLToPath(import.meta.url));

test('createVolatileAuthStore stores JWT only in closure and honors expiry', () => {
  let clock = 1_000_000;
  const store = createVolatileAuthStore(() => clock);
  assert.equal(store.isAuthenticated(), false);

  store.setSession('jwt.header.sig', { sub: 'atlas-ops', role: 'admin' }, 60);
  assert.equal(store.isAuthenticated(), true);
  assert.equal(store.getToken(), 'jwt.header.sig');
  assert.equal(store.getPrincipal()?.sub, 'atlas-ops');

  clock += 61_000;
  assert.equal(store.isAuthenticated(), false);
  assert.equal(store.getToken(), null);
});

test('terminalEngine handles core ops commands, auth prompts, and autocomplete', () => {
  const ctx = { operatorName: null, apiBaseUrl: '', chatBaseUrl: '' };

  const help = executeTerminalCommand('help', ctx);
  assert.equal(help.kind, 'output');
  assert.ok(help.lines.some((l) => l.text.includes('login admin')));

  assert.equal(executeTerminalCommand('status', ctx).kind, 'fetch_status');
  assert.equal(executeTerminalCommand('probes', ctx).kind, 'fetch_probes');
  assert.equal(executeTerminalCommand('login admin', ctx).kind, 'open_login');
  assert.equal(executeTerminalCommand('clear', ctx).kind, 'clear');

  const k8s = executeTerminalCommand('k8s', ctx);
  assert.equal(k8s.kind, 'output');
  assert.ok(k8s.lines.some((l) => l.text.includes('kubeatlas-chat-api-go')));

  const authedWhoami = executeTerminalCommand('whoami', { ...ctx, operatorName: 'atlas-ops' });
  assert.equal(authedWhoami.kind, 'output');
  assert.ok(authedWhoami.lines[0]?.text.includes('atlas-ops'));

  assert.equal(autocompleteCommand('lo'), 'login admin');
  assert.equal(autocompleteCommand('st'), 'status');
});

test('ClusterSimulator models rolling updates, pod crashes, node drains, and HPA scale-out', () => {
  const sim = new ClusterSimulator();
  const initial = sim.snapshot();
  assert.equal(initial.metrics.readyReplicas, 3);
  assert.equal(initial.metrics.releaseVersion, 'v1.4.0');

  // Inject crash removes pod from ready count
  const crashed = sim.injectPodCrash();
  assert.equal(crashed.metrics.readyReplicas, 2);
  assert.ok(crashed.pods.some((p) => p.phase === 'CrashLoopBackOff'));

  // Traffic surge + tick triggers HPA scale-out
  sim.setIncomingRps(880);
  const afterTick = sim.tick();
  assert.ok(afterTick.metrics.desiredReplicas > 3);

  // Rolling update bumps image version and migrates pods across ticks
  sim.triggerRollingUpdate();
  for (let i = 0; i < 8; i += 1) {
    sim.tick();
  }
  const rolled = sim.snapshot();
  assert.equal(rolled.metrics.releaseVersion, 'v1.5.0');
  assert.ok(rolled.pods.some((p) => p.version === 'v1.5.0' && p.ready));

  // Node drain evicts pods from eks-node-az1
  const drained = sim.drainNode('eks-node-az1');
  assert.ok(drained.events[0]?.includes('eks-node-az1'));
});

test('createSseParser decodes fragmented SSE frames and offline fallback responds cleanly', () => {
  const received = [];
  const parser = createSseParser((evt) => received.push(evt));

  parser.feed('event: accepted\ndata: {"mode":"de');
  parser.feed('mo","operationId":"op_1"}\n\nevent: delta\n');
  parser.feed('data: {"text":"Hello EKS"}\n\nevent: done\ndata: {"finishReason":"STOP"}\n\n');
  parser.flush();

  assert.equal(received.length, 3);
  assert.equal(received[0].event, 'accepted');
  assert.equal(received[0].data.mode, 'demo');
  assert.equal(received[1].event, 'delta');
  assert.equal(received[1].data.text, 'Hello EKS');
  assert.equal(received[2].event, 'done');

  const fallback = buildOfflineFallbackReply('Tell me about OWASP JWT security');
  assert.match(fallback, /scrypt/);
});

test('synced public/.well-known/security.txt matches RFC 9116 contract', async () => {
  const txtPath = resolve(here, '../public/.well-known/security.txt');
  const content = await readFile(txtPath, 'utf8');
  assert.match(content, /^Contact: mailto:security@kubeatlas\.example$/m);
  assert.match(content, /^Canonical: https:\/\/kubeatlas\.example\/\.well-known\/security\.txt$/m);
  assert.match(content, /^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/m);
});
