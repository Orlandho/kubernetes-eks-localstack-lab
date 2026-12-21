import { authStore, emitTelemetryEvent, readRuntimeEndpoints } from './runtimeConfig';

interface SummaryResponse {
  readonly uptimeSec: number;
  readonly pod: { readonly name: string; readonly namespace: string; readonly node: string };
  readonly telemetry: {
    readonly storage: string;
    readonly totalTelemetryEvents: number;
    readonly bufferedTelemetryEvents: number;
    readonly forensicSecurityEvents: number;
    readonly p95LatencyMs: number;
    readonly avgLatencyMs: number;
    readonly statusBuckets: { readonly ok2xx: number; readonly client4xx: number; readonly server5xx: number };
    readonly topRoutes: ReadonlyArray<{ readonly route: string; readonly count: number }>;
  };
}

interface ForensicResponse {
  readonly retentionDays: number;
  readonly count: number;
  readonly events: ReadonlyArray<{
    readonly timestamp: string;
    readonly statusCode: number;
    readonly method: string;
    readonly route: string;
    readonly reason: string;
    readonly clientHash: string;
  }>;
}

export function initDashboardClient(): void {
  const refreshBtn = document.getElementById('dash-refresh-btn');
  const loginOpenBtn = document.getElementById('dash-login-btn');
  const logoutBtn = document.getElementById('dash-logout-btn') as HTMLButtonElement | null;
  const modalEl = document.getElementById('dash-login-modal');
  const loginForm = document.getElementById('dash-login-form') as HTMLFormElement | null;
  const loginCancel = document.getElementById('dash-login-cancel');
  const loginErr = document.getElementById('dash-login-error');
  const userInput = document.getElementById('dash-username') as HTMLInputElement | null;
  const passInput = document.getElementById('dash-password') as HTMLInputElement | null;

  const setText = (id: string, value: string): void => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  const renderRoutes = (routes: ReadonlyArray<{ readonly route: string; readonly count: number }>): void => {
    const tbody = document.getElementById('dash-routes-body');
    if (!tbody) return;
    tbody.textContent = '';
    if (routes.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 2;
      td.textContent = 'No traffic recorded yet.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    for (const item of routes) {
      const tr = document.createElement('tr');
      const tdRoute = document.createElement('td');
      tdRoute.className = 'mono';
      tdRoute.textContent = item.route;
      const tdCount = document.createElement('td');
      tdCount.className = 'mono';
      tdCount.textContent = String(item.count);
      tr.append(tdRoute, tdCount);
      tbody.appendChild(tr);
    }
  };

  const loadForensic = async (): Promise<void> => {
    const token = authStore.getToken();
    const tbody = document.getElementById('dash-forensic-body');
    const stateBadge = document.getElementById('dash-auth-badge');

    if (logoutBtn) logoutBtn.hidden = !token;
    if (stateBadge) {
      stateBadge.textContent = token ? `Admin: ${authStore.getPrincipal()?.sub ?? 'active'}` : 'Locked (Admin JWT)';
      stateBadge.className = token ? 'badge badge-ok' : 'badge badge-warn';
    }

    if (!tbody) return;
    tbody.textContent = '';

    if (!token) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.textContent = 'Authenticate as operator (volatile in-memory JWT) to inspect isolated 401/403/429 events.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    const { apiBaseUrl } = readRuntimeEndpoints();
    try {
      const resp = await fetch(`${apiBaseUrl}/api/v1/dashboard/forensic?limit=25`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as ForensicResponse;
      if (data.events.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.textContent = 'Forensic buffer clean — zero 401/403/429 events recorded.';
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
      }

      for (const evt of data.events) {
        const tr = document.createElement('tr');
        for (const val of [
          evt.timestamp.slice(11, 19),
          String(evt.statusCode),
          `${evt.method} ${evt.route}`,
          evt.reason,
          evt.clientHash,
        ]) {
          const td = document.createElement('td');
          td.className = 'mono';
          td.textContent = val;
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    } catch {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.textContent = 'Unable to load forensic events (session expired or API unavailable).';
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
  };

  const refresh = async (): Promise<void> => {
    const { apiBaseUrl, chatBaseUrl } = readRuntimeEndpoints();

    try {
      const [healthResp, readyResp, summaryResp] = await Promise.all([
        fetch(`${apiBaseUrl}/healthz`),
        fetch(`${apiBaseUrl}/readyz`),
        fetch(`${apiBaseUrl}/api/v1/dashboard/summary`),
      ]);

      setText('probe-api-healthz', healthResp.ok ? '200 ALIVE' : `HTTP ${healthResp.status}`);
      setText('probe-api-readyz', readyResp.ok ? '200 READY' : `HTTP ${readyResp.status}`);

      if (summaryResp.ok) {
        const data = (await summaryResp.json()) as SummaryResponse;
        setText('kpi-total-events', String(data.telemetry.totalTelemetryEvents));
        setText('kpi-p95-latency', `${data.telemetry.p95LatencyMs} ms`);
        setText('kpi-forensic-count', String(data.telemetry.forensicSecurityEvents));
        setText('kpi-storage-mode', data.telemetry.storage.toUpperCase());
        setText(
          'dash-pod-meta',
          `Pod: ${data.pod.name} · Namespace: ${data.pod.namespace} · Node: ${data.pod.node} · Uptime: ${data.uptimeSec}s`,
        );
        setText(
          'dash-buckets',
          `2xx: ${data.telemetry.statusBuckets.ok2xx} · 4xx: ${data.telemetry.statusBuckets.client4xx} · 5xx: ${data.telemetry.statusBuckets.server5xx}`,
        );
        renderRoutes(data.telemetry.topRoutes);
      }
    } catch {
      setText('probe-api-healthz', 'OFFLINE');
      setText('probe-api-readyz', 'OFFLINE');
      setText('dash-pod-meta', 'API offline — start apps/api or deploy manifests to LocalStack EKS.');
    }

    try {
      const chatReady = await fetch(`${chatBaseUrl}/readyz`);
      if (chatReady.ok) {
        const cData = (await chatReady.json()) as { mode?: string };
        setText('probe-chat-readyz', `200 ${(cData.mode ?? 'ready').toUpperCase()}`);
      } else {
        setText('probe-chat-readyz', `HTTP ${chatReady.status}`);
      }
    } catch {
      setText('probe-chat-readyz', 'OFFLINE');
    }

    await loadForensic();
  };

  const closeModal = (): void => {
    modalEl?.setAttribute('data-open', 'false');
    if (passInput) passInput.value = '';
  };

  loginOpenBtn?.addEventListener('click', () => {
    modalEl?.setAttribute('data-open', 'true');
    if (loginErr) loginErr.textContent = '';
    userInput?.focus();
  });
  loginCancel?.addEventListener('click', closeModal);
  logoutBtn?.addEventListener('click', () => {
    authStore.clear();
    void loadForensic();
  });

  loginForm?.addEventListener('submit', async (evt) => {
    evt.preventDefault();
    const { apiBaseUrl } = readRuntimeEndpoints();
    try {
      const resp = await fetch(`${apiBaseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: userInput?.value.trim() ?? '',
          password: passInput?.value ?? '',
        }),
      });
      if (!resp.ok) {
        if (loginErr) loginErr.textContent = `Login rejected (HTTP ${resp.status}).`;
        return;
      }
      const data = (await resp.json()) as {
        accessToken: string;
        expiresInSec: number;
        principal: { sub: string; role: 'admin' | 'operator' };
      };
      authStore.setSession(data.accessToken, data.principal, data.expiresInSec);
      closeModal();
      await loadForensic();
    } catch {
      if (loginErr) loginErr.textContent = 'API unreachable.';
    }
  });

  refreshBtn?.addEventListener('click', () => {
    void refresh();
  });

  void emitTelemetryEvent('pageview', '/dashboard');
  void refresh();
}
