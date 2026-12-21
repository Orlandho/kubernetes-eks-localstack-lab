export interface OperatorPrincipal {
  readonly sub: string;
  readonly role: 'admin' | 'operator';
}

export interface VolatileAuthSession {
  readonly accessToken: string;
  readonly principal: OperatorPrincipal;
  readonly expiresAtMs: number;
}

export type AuthChangeListener = (principal: OperatorPrincipal | null) => void;

export interface VolatileAuthStore {
  setSession(token: string, principal: OperatorPrincipal, expiresInSec: number): void;
  getToken(): string | null;
  getPrincipal(): OperatorPrincipal | null;
  isAuthenticated(): boolean;
  clear(): void;
  subscribe(listener: AuthChangeListener): () => void;
}

/**
 * OWASP A07 compliant volatile in-memory JWT store.
 * Keeps Bearer tokens exclusively inside a private closure — never touches
 * localStorage, sessionStorage, or document.cookie.
 */
export function createVolatileAuthStore(now: () => number = () => Date.now()): VolatileAuthStore {
  let session: VolatileAuthSession | null = null;
  const listeners = new Set<AuthChangeListener>();

  const notify = (): void => {
    const principal = session && session.expiresAtMs > now() ? session.principal : null;
    for (const listener of listeners) {
      listener(principal);
    }
  };

  const pruneIfExpired = (): void => {
    if (session && session.expiresAtMs <= now()) {
      session = null;
      notify();
    }
  };

  return {
    setSession(token: string, principal: OperatorPrincipal, expiresInSec: number): void {
      if (!token.trim() || expiresInSec <= 0) {
        return;
      }
      session = {
        accessToken: token.trim(),
        principal,
        expiresAtMs: now() + expiresInSec * 1000,
      };
      notify();
    },

    getToken(): string | null {
      pruneIfExpired();
      return session ? session.accessToken : null;
    },

    getPrincipal(): OperatorPrincipal | null {
      pruneIfExpired();
      return session ? session.principal : null;
    },

    isAuthenticated(): boolean {
      pruneIfExpired();
      return session !== null;
    },

    clear(): void {
      session = null;
      notify();
    },

    subscribe(listener: AuthChangeListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
