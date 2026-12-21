import { buildOfflineFallbackReply, createSseParser } from '../lib/sseParser';
import { emitTelemetryEvent, readRuntimeEndpoints } from './runtimeConfig';

interface ChatTurn {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export function initChatClient(): void {
  const logEl = document.getElementById('chat-log');
  const formEl = document.getElementById('chat-form') as HTMLFormElement | null;
  const inputEl = document.getElementById('chat-input') as HTMLInputElement | null;
  const sendBtn = document.getElementById('chat-send-btn') as HTMLButtonElement | null;
  const stopBtn = document.getElementById('chat-stop-btn') as HTMLButtonElement | null;
  const statusBadge = document.getElementById('chat-status-badge');

  if (!logEl || !formEl || !inputEl || !sendBtn || !stopBtn) return;

  let sessionToken: string | null = null;
  let activeController: AbortController | null = null;
  const history: ChatTurn[] = [];

  const appendMessage = (role: 'user' | 'assistant', initialText = ''): HTMLDivElement => {
    const bubble = document.createElement('div');
    bubble.className = `chat-msg chat-msg-${role}`;
    bubble.textContent = initialText;
    logEl.appendChild(bubble);
    logEl.scrollTop = logEl.scrollHeight;
    return bubble;
  };

  const setBadge = (text: string, variant: 'ok' | 'warn' | 'info'): void => {
    if (!statusBadge) return;
    statusBadge.textContent = text;
    statusBadge.className = `badge badge-${variant}`;
  };

  const ensureSession = async (chatBaseUrl: string): Promise<string> => {
    if (sessionToken) return sessionToken;
    const resp = await fetch(`${chatBaseUrl}/api/v1/chat/session`, {
      method: 'POST',
      credentials: 'include',
    });
    if (!resp.ok) {
      throw new Error(`Session HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { sessionToken?: string };
    if (!data.sessionToken) {
      throw new Error('Missing sessionToken');
    }
    sessionToken = data.sessionToken;
    return sessionToken;
  };

  stopBtn.addEventListener('click', () => {
    activeController?.abort();
  });

  appendMessage(
    'assistant',
    'Welcome to KubeAtlas AI Ops Copilot. Ask about the monorepo stack, OWASP security controls, or LocalStack EKS deployment.',
  );

  formEl.addEventListener('submit', async (evt) => {
    evt.preventDefault();
    const prompt = inputEl.value.trim();
    if (!prompt || activeController) return;
    inputEl.value = '';

    appendMessage('user', prompt);
    const assistantBubble = appendMessage('assistant', '');

    activeController = new AbortController();
    sendBtn.disabled = true;
    stopBtn.disabled = false;
    setBadge('Streaming SSE…', 'info');

    const { chatBaseUrl } = readRuntimeEndpoints();
    const startedAt = performance.now();
    let accumulated = '';

    try {
      const token = await ensureSession(chatBaseUrl);
      const resp = await fetch(`${chatBaseUrl}/api/v1/chat/stream`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-KubeAtlas-Session': token,
        },
        body: JSON.stringify({
          message: prompt,
          history: history.slice(-6),
        }),
        signal: activeController.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Stream HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser((event) => {
        if (event.event === 'accepted') {
          setBadge(event.data.mode === 'gemini' ? 'Gemini SSE Live' : 'Go SSE Demo Mode', 'ok');
        } else if (event.event === 'delta') {
          accumulated += event.data.text;
          assistantBubble.textContent = accumulated;
          logEl.scrollTop = logEl.scrollHeight;
        } else if (event.event === 'error') {
          accumulated += `\n[Stream Error: ${event.data.code ?? 'UNAVAILABLE'}]`;
          assistantBubble.textContent = accumulated;
          setBadge('Stream Error', 'warn');
        }
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.feed(decoder.decode(value, { stream: true }));
      }
      parser.flush();

      if (!accumulated.trim()) {
        accumulated = buildOfflineFallbackReply(prompt);
        assistantBubble.textContent = accumulated;
      }

      history.push({ role: 'user', text: prompt }, { role: 'assistant', text: accumulated });
      void emitTelemetryEvent('chat_session', '/chat', performance.now() - startedAt);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        assistantBubble.textContent = accumulated
          ? `${accumulated}\n[Stopped by operator]`
          : '[Stream aborted by operator]';
        setBadge('Aborted', 'warn');
      } else {
        sessionToken = null;
        const fallback = buildOfflineFallbackReply(prompt);
        assistantBubble.textContent = fallback;
        setBadge('Offline Fallback', 'warn');
      }
    } finally {
      activeController = null;
      sendBtn.disabled = false;
      stopBtn.disabled = true;
    }
  });
}
