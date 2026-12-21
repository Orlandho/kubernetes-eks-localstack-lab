export type TerminalLineTone = 'info' | 'accent' | 'ok' | 'warn' | 'error';

export interface TerminalLine {
  readonly tone: TerminalLineTone;
  readonly text: string;
}

export interface TerminalContext {
  readonly operatorName: string | null;
  readonly apiBaseUrl: string;
  readonly chatBaseUrl: string;
}

export type TerminalCommandResult =
  | { readonly kind: 'output'; readonly lines: readonly TerminalLine[] }
  | { readonly kind: 'clear' }
  | { readonly kind: 'open_login' }
  | { readonly kind: 'logout'; readonly lines: readonly TerminalLine[] }
  | { readonly kind: 'fetch_status' }
  | { readonly kind: 'fetch_probes' }
  | { readonly kind: 'fetch_forensic' }
  | { readonly kind: 'toggle_theme'; readonly lines: readonly TerminalLine[] };

export const TERMINAL_COMMANDS: readonly string[] = Object.freeze([
  'help',
  'status',
  'probes',
  'stack',
  'k8s',
  'whoami',
  'login admin',
  'logout',
  'forensic',
  'theme',
  'clear',
]);

export function executeTerminalCommand(
  rawInput: string,
  ctx: TerminalContext,
): TerminalCommandResult {
  const normalized = rawInput.trim().replace(/\s+/g, ' ').toLowerCase();

  if (!normalized) {
    return { kind: 'output', lines: [] };
  }

  switch (normalized) {
    case 'help':
      return {
        kind: 'output',
        lines: [
          { tone: 'accent', text: 'KubeAtlas Ops CLI v1.0 — Available Commands:' },
          { tone: 'info', text: '  help          Show this command catalog' },
          { tone: 'info', text: '  status        Query live API telemetry & cluster summary' },
          { tone: 'info', text: '  probes        Verify Kubernetes /healthz & /readyz across services' },
          { tone: 'info', text: '  stack         Display platform architecture & security posture' },
          { tone: 'info', text: '  k8s           Print Amazon EKS (LocalStack) workload topology' },
          { tone: 'info', text: '  whoami        Inspect active identity & volatile JWT state' },
          { tone: 'info', text: '  login admin   Open operator auth dialog (Bearer JWT in memory)' },
          { tone: 'info', text: '  forensic      Fetch 401/403/429 forensic audit log (admin only)' },
          { tone: 'info', text: '  logout        Wipe volatile JWT session from memory' },
          { tone: 'info', text: '  theme         Toggle Blueprint Light / Control-Room Dark' },
          { tone: 'info', text: '  clear         Clear terminal scrollback' },
        ],
      };

    case 'clear':
      return { kind: 'clear' };

    case 'status':
      return { kind: 'fetch_status' };

    case 'probes':
      return { kind: 'fetch_probes' };

    case 'stack':
      return {
        kind: 'output',
        lines: [
          { tone: 'accent', text: 'KubeAtlas Platform Stack:' },
          { tone: 'ok', text: '  apps/web         Astro + strict TypeScript + nginx-unprivileged' },
          { tone: 'ok', text: '  apps/api         Express + TS Hexagonal + Zod + scrypt + MongoDB/RingBuffer' },
          { tone: 'ok', text: '  apps/chat-api-go Go stdlib SSE streaming + Gemini REST / Demo mode' },
          { tone: 'ok', text: '  apps/chat-edge   Edge Worker / NGINX guard (rate-limit + origin shield)' },
          { tone: 'ok', text: '  shared-security  OWASP headers, strict CORS, RFC 9116 security.txt' },
        ],
      };

    case 'k8s':
      return {
        kind: 'output',
        lines: [
          { tone: 'accent', text: 'Kubernetes / Amazon EKS (LocalStack) Topology:' },
          { tone: 'info', text: '  Deployment/kubeatlas-web          port 8080  (non-root UID 101)' },
          { tone: 'info', text: '  Deployment/kubeatlas-api          port 3000  (non-root node, /healthz & /readyz)' },
          { tone: 'info', text: '  Deployment/kubeatlas-chat-api-go  port 8081  (distroless nonroot, SSE stream)' },
          { tone: 'info', text: '  StatefulSet/kubeatlas-mongodb     port 27017 (optional; API falls back to memory)' },
          { tone: 'ok', text: '  Zero hardcoded secrets — configure via K8s ConfigMap & Secret manifests.' },
        ],
      };

    case 'whoami':
      if (ctx.operatorName) {
        return {
          kind: 'output',
          lines: [
            { tone: 'ok', text: `Authenticated operator: ${ctx.operatorName} (role=admin)` },
            { tone: 'info', text: 'Token storage: volatile JS closure only (zero localStorage/sessionStorage).' },
          ],
        };
      }
      return {
        kind: 'output',
        lines: [
          { tone: 'info', text: 'Identity: anonymous-observer (read-only public telemetry & AI chat)' },
          { tone: 'info', text: 'Tip: run "login admin" to unlock the forensic security audit buffer.' },
        ],
      };

    case 'login':
    case 'login admin':
    case 'sudo login':
      return { kind: 'open_login' };

    case 'logout':
      return {
        kind: 'logout',
        lines: [
          { tone: 'ok', text: 'Volatile Bearer JWT cleared from memory.' },
        ],
      };

    case 'forensic':
      return { kind: 'fetch_forensic' };

    case 'theme':
      return {
        kind: 'toggle_theme',
        lines: [{ tone: 'ok', text: 'Toggled UI color theme.' }],
      };

    default:
      return {
        kind: 'output',
        lines: [
          { tone: 'error', text: `Unknown command: "${rawInput.trim()}". Type "help" to list supported commands.` },
        ],
      };
  }
}

export function autocompleteCommand(prefix: string): string | null {
  const cleaned = prefix.trim().toLowerCase();
  if (!cleaned) return null;
  const match = TERMINAL_COMMANDS.find((cmd) => cmd.startsWith(cleaned));
  return match ?? null;
}
