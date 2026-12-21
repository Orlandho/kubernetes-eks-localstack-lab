import {
  autocompleteCommand,
  executeTerminalCommand,
  type TerminalLine,
} from '../lib/terminalEngine';
import {
  authStore,
  emitTelemetryEvent,
  readRuntimeEndpoints,
  toggleUiTheme,
} from './runtimeConfig';

export function initTerminalClient(): void {
  const outputEl = document.getElementById('terminal-output');
  const formEl = document.getElementById('terminal-form') as HTMLFormElement | null;
  const inputEl = document.getElementById('terminal-input') as HTMLInputElement | null;
  const modalEl = document.getElementById('operator-login-modal');
  const loginFormEl = document.getElementById('operator-login-form') as HTMLFormElement | null;
  const loginErrorEl = document.getElementById('operator-login-error');
  const loginCancelEl = document.getElementById('operator-login-cancel');
  const usernameEl = document.getElementById('login-username') as HTMLInputElement | null;
  const passwordEl = document.getElementById('login-password') as HTMLInputElement | null;

  if (!outputEl || !formEl || !inputEl) return;

  const history: string[] = [];
  let historyIdx = -1;

  const appendLines = (lines: readonly TerminalLine[]): void => {
    for (const line of lines) {
      const row = document.createElement('div');
      row.className = `term-line term-tone-${line.tone}`;
      row.textContent = line.text;
      outputEl.appendChild(row);
    }
    outputEl.scrollTop = outputEl.scrollHeight;
  };

  const openLoginModal = (): void => {
    if (!modalEl) return;
    modalEl.setAttribute('data-open', 'true');
    if (loginErrorEl) loginErrorEl.textContent = '';
    usernameEl?.focus();
  };

  const closeLoginModal = (): void => {
    if (!modalEl) return;
    modalEl.setAttribute('data-open', 'false');
    if (passwordEl) passwordEl.value = '';
    inputEl.focus();
  };

  loginCancelEl?.addEventListener('click', closeLoginModal);
  document.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape' && modalEl?.getAttribute('data-open') === 'true') {
      closeLoginModal();
    }
  });

  loginFormEl?.addEventListener('submit', async (evt) => {
    evt.preventDefault();
    const username = usernameEl?.value.trim() ?? '';
    const password = passwordEl?.value ?? '';
    const { apiBaseUrl } = readRuntimeEndpoints();

    try {
      const resp = await fetch(`${apiBaseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });

      if (!resp.ok) {
        if (loginErrorEl) {
          loginErrorEl.textContent =
            resp.status === 429
              ? 'Rate limit exceeded (HTTP 429). Retry later.'
              : 'Authentication failed (HTTP 401). Check operator credentials.';
        }
        return;
      }

      const data = (await resp.json()) as {
        accessToken: string;
        expiresInSec: number;
        principal: { sub: string; role: 'admin' | 'operator' };
      };

      authStore.setSession(data.accessToken, data.principal, data.expiresInSec);
      closeLoginModal();
      appendLines([
        {
          tone: 'ok',
          text: `Authenticated as ${data.principal.sub} (${data.principal.role}). Bearer JWT stored in volatile memory only.`,
        },
      ]);
    } catch {
      if (loginErrorEl) {
        loginErrorEl.textContent = 'API unreachable. Ensure kubeatlas-api is running.';
      }
    }
  });

  const runLiveStatus = async (): Promise<void> => {
    const { apiBaseUrl } = readRuntimeEndpoints();
    const start = performance.now();
    try {
      const resp = await fetch(`${apiBaseUrl}/api/v1/dashboard/summary`);
      if (!resp.ok) {
        appendLines([{ tone: 'warn', text: `API summary returned HTTP ${resp.status}.` }]);
        return;
      }
      const data = (await resp.json()) as {
        uptimeSec: number;
        pod: { name: string; namespace: string };
        telemetry: {
          storage: string;
          totalTelemetryEvents: number;
          forensicSecurityEvents: number;
          p95LatencyMs: number;
        };
      };
      const rtt = Math.round(performance.now() - start);
      appendLines([
        { tone: 'accent', text: `Live API Status (${rtt}ms RTT):` },
        { tone: 'ok', text: `  Pod: ${data.pod.name} (ns: ${data.pod.namespace}) | uptime ${data.uptimeSec}s` },
        { tone: 'info', text: `  Storage: ${data.telemetry.storage} | events=${data.telemetry.totalTelemetryEvents} | p95=${data.telemetry.p95LatencyMs}ms` },
        { tone: 'info', text: `  Forensic buffer (401/403/429): ${data.telemetry.forensicSecurityEvents} isolated event(s)` },
      ]);
    } catch {
      appendLines([
        { tone: 'warn', text: 'API unreachable from current origin (static preview mode). Run docker-compose or EKS port-forward.' },
      ]);
    }
  };

  const runLiveProbes = async (): Promise<void> => {
    const { apiBaseUrl, chatBaseUrl } = readRuntimeEndpoints();
    const targets = [
      { label: 'api /healthz', url: `${apiBaseUrl}/healthz` },
      { label: 'api /readyz', url: `${apiBaseUrl}/readyz` },
      { label: 'chat-go /readyz', url: `${chatBaseUrl}/readyz` },
    ];
    for (const target of targets) {
      try {
        const resp = await fetch(target.url);
        appendLines([
          {
            tone: resp.ok ? 'ok' : 'warn',
            text: `  [${resp.status}] ${target.label}`,
          },
        ]);
      } catch {
        appendLines([{ tone: 'warn', text: `  [OFFLINE] ${target.label}` }]);
      }
    }
  };

  const runForensicAudit = async (): Promise<void> => {
    const token = authStore.getToken();
    if (!token) {
      appendLines([
        { tone: 'warn', text: 'Admin Bearer JWT required. Run "login admin" first.' },
      ]);
      return;
    }
    const { apiBaseUrl } = readRuntimeEndpoints();
    try {
      const resp = await fetch(`${apiBaseUrl}/api/v1/dashboard/forensic?limit=5`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        appendLines([{ tone: 'error', text: `Forensic audit rejected with HTTP ${resp.status}.` }]);
        return;
      }
      const data = (await resp.json()) as {
        count: number;
        events: Array<{ statusCode: number; method: string; route: string; reason: string }>;
      };
      appendLines([
        { tone: 'accent', text: `Forensic Security Buffer (latest ${data.events.length} of ${data.count}):` },
        ...(data.events.length === 0
          ? [{ tone: 'ok' as const, text: '  No 401/403/429 anomalies recorded yet.' }]
          : data.events.map((e) => ({
              tone: 'warn' as const,
              text: `  [${e.statusCode}] ${e.method} ${e.route} -> ${e.reason}`,
            }))),
      ]);
    } catch {
      appendLines([{ tone: 'error', text: 'Failed to reach forensic endpoint.' }]);
    }
  };

  appendLines([
    { tone: 'accent', text: 'KubeAtlas Interactive Operations Shell — Ready' },
    { tone: 'info', text: 'Type "help" to inspect commands, "k8s" for EKS topology, or "login admin".' },
  ]);

  inputEl.addEventListener('keydown', (evt) => {
    if (evt.key === 'ArrowUp' && history.length > 0) {
      evt.preventDefault();
      historyIdx = Math.min(history.length - 1, historyIdx + 1);
      inputEl.value = history[history.length - 1 - historyIdx] ?? '';
    } else if (evt.key === 'ArrowDown') {
      evt.preventDefault();
      historyIdx = Math.max(-1, historyIdx - 1);
      inputEl.value = historyIdx === -1 ? '' : (history[history.length - 1 - historyIdx] ?? '');
    } else if (evt.key === 'Tab') {
      const completed = autocompleteCommand(inputEl.value);
      if (completed) {
        evt.preventDefault();
        inputEl.value = completed;
      }
    }
  });

  formEl.addEventListener('submit', async (evt) => {
    evt.preventDefault();
    const raw = inputEl.value.trim();
    inputEl.value = '';
    if (!raw) return;

    history.push(raw);
    historyIdx = -1;

    const principal = authStore.getPrincipal();
    appendLines([{ tone: 'accent', text: `atlas@eks-lab:~$ ${raw}` }]);

    const endpoints = readRuntimeEndpoints();
    const outcome = executeTerminalCommand(raw, {
      operatorName: principal?.sub ?? null,
      apiBaseUrl: endpoints.apiBaseUrl,
      chatBaseUrl: endpoints.chatBaseUrl,
    });

    void emitTelemetryEvent('cli_command', '/terminal');

    switch (outcome.kind) {
      case 'clear':
        outputEl.textContent = '';
        break;
      case 'output':
        appendLines(outcome.lines);
        break;
      case 'open_login':
        openLoginModal();
        break;
      case 'logout':
        authStore.clear();
        appendLines(outcome.lines);
        break;
      case 'toggle_theme':
        toggleUiTheme();
        appendLines(outcome.lines);
        break;
      case 'fetch_status':
        await runLiveStatus();
        break;
      case 'fetch_probes':
        await runLiveProbes();
        break;
      case 'fetch_forensic':
        await runForensicAudit();
        break;
      default: {
        const _exhaustive: never = outcome;
        return _exhaustive;
      }
    }
  });
}
