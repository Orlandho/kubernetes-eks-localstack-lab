export type SseEvent =
  | {
      readonly event: 'accepted';
      readonly data: {
        readonly operationId?: string;
        readonly mode?: string;
        readonly model?: string;
      };
    }
  | { readonly event: 'delta'; readonly data: { readonly text: string } }
  | {
      readonly event: 'done';
      readonly data: {
        readonly provider?: string;
        readonly model?: string;
        readonly finishReason?: string;
      };
    }
  | { readonly event: 'error'; readonly data: { readonly code?: string } };

export function createSseParser(onEvent: (event: SseEvent) => void): {
  feed(chunk: string): void;
  flush(): void;
} {
  let buffer = '';

  const dispatchFrame = (rawFrame: string): void => {
    const lines = rawFrame.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawJson = dataLines.join('\n');

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }
    if (typeof parsed !== 'object' || parsed === null) return;
    const obj = parsed as Record<string, unknown>;

    switch (eventName) {
      case 'accepted':
        onEvent({
          event: 'accepted',
          data: {
            operationId: typeof obj.operationId === 'string' ? obj.operationId : undefined,
            mode: typeof obj.mode === 'string' ? obj.mode : undefined,
            model: typeof obj.model === 'string' ? obj.model : undefined,
          },
        });
        break;
      case 'delta':
        if (typeof obj.text === 'string') {
          onEvent({ event: 'delta', data: { text: obj.text } });
        }
        break;
      case 'done':
        onEvent({
          event: 'done',
          data: {
            provider: typeof obj.provider === 'string' ? obj.provider : undefined,
            model: typeof obj.model === 'string' ? obj.model : undefined,
            finishReason: typeof obj.finishReason === 'string' ? obj.finishReason : undefined,
          },
        });
        break;
      case 'error':
        onEvent({
          event: 'error',
          data: { code: typeof obj.code === 'string' ? obj.code : 'STREAM_ERROR' },
        });
        break;
      default:
        break;
    }
  };

  return {
    feed(chunk: string): void {
      buffer += chunk.replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        dispatchFrame(frame);
        boundary = buffer.indexOf('\n\n');
      }
    },
    flush(): void {
      if (buffer.trim().length > 0) {
        dispatchFrame(buffer);
        buffer = '';
      }
    },
  };
}

export function buildOfflineFallbackReply(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (lower.includes('k8s') || lower.includes('eks') || lower.includes('kubernetes') || lower.includes('probe')) {
    return '[Offline Client Fallback] KubeAtlas runs three non-root services ready for LocalStack EKS: kubeatlas-web (nginx-unprivileged :8080), kubeatlas-api (Express hexagonal :3000 with /healthz & /readyz), and kubeatlas-chat-api-go (Go stdlib distroless :8081 with SSE streaming).';
  }
  if (lower.includes('sec') || lower.includes('owasp') || lower.includes('jwt') || lower.includes('auth')) {
    return '[Offline Client Fallback] Security controls include native crypto.scrypt + timingSafeEqual, volatile in-memory Bearer JWT storage (zero localStorage), HMAC-SHA256 Zero-PII IP anonymization, forensic isolation for 401/403/429 events, origin shielding, and RFC 9116 security.txt.';
  }
  return '[Offline Client Fallback] The Go SSE AI chat service (apps/chat-api-go) is currently unreachable from this static preview. Start chat-api-go on port 8081 (or via docker-compose / EKS Service) to stream live Gemini or deterministic Demo Mode responses.';
}
