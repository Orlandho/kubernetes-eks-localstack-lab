import { createVolatileAuthStore } from '../lib/authStore';

export interface RuntimeEndpoints {
  readonly apiBaseUrl: string;
  readonly chatBaseUrl: string;
}

export const authStore = createVolatileAuthStore();

export function readRuntimeEndpoints(): RuntimeEndpoints {
  const apiMeta = document.querySelector<HTMLMetaElement>('meta[name="kubeatlas-api-base"]')?.content?.trim() ?? '';
  const chatMeta = document.querySelector<HTMLMetaElement>('meta[name="kubeatlas-chat-base"]')?.content?.trim() ?? '';
  return {
    apiBaseUrl: apiMeta.replace(/\/+$/, ''),
    chatBaseUrl: chatMeta.replace(/\/+$/, ''),
  };
}

export function toggleUiTheme(): 'light' | 'dark' {
  const root = document.documentElement;
  const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  if (next === 'dark') {
    root.setAttribute('data-theme', 'dark');
  } else {
    root.removeAttribute('data-theme');
  }
  return next;
}

export function initThemeControl(): void {
  const button = document.getElementById('theme-toggle-btn');
  if (!button) return;
  button.addEventListener('click', () => {
    const next = toggleUiTheme();
    button.textContent = next === 'dark' ? 'Light' : 'Dark';
  });
}

export async function emitTelemetryEvent(
  category: 'pageview' | 'cli_command' | 'simulator_action' | 'chat_session' | 'ui_interaction',
  route: string,
  latencyMs = 0,
): Promise<void> {
  const { apiBaseUrl } = readRuntimeEndpoints();
  try {
    await fetch(`${apiBaseUrl}/api/v1/telemetry/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category,
        route,
        latencyMs: Math.max(0, Math.round(latencyMs)),
        statusCode: 200,
      }),
    });
  } catch {
    // Non-blocking Zero-PII telemetry beacon
  }
}
