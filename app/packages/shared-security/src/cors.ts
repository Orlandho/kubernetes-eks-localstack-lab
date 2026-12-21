export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = Object.freeze([
  'http://localhost:8080',
  'http://127.0.0.1:8080',
  'http://localhost:4321',
  'http://127.0.0.1:4321',
]);

export function normalizeOrigin(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (trimmed.length === 0 || trimmed === '*') {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    return null;
  }

  return parsed.origin;
}

export function parseAllowedOrigins(
  raw: string | undefined,
  fallback: readonly string[] = DEFAULT_ALLOWED_ORIGINS,
): readonly string[] {
  if (!raw || raw.trim().length === 0) {
    return [...fallback];
  }

  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const part of raw.split(',')) {
    const origin = normalizeOrigin(part);
    if (origin !== null && !seen.has(origin)) {
      seen.add(origin);
      normalized.push(origin);
    }
  }

  return normalized.length > 0 ? normalized : [...fallback];
}

export function isOriginAllowed(
  origin: string | undefined,
  allowlist: readonly string[],
): boolean {
  if (!origin) {
    return false;
  }
  const normalized = normalizeOrigin(origin);
  if (normalized === null) {
    return false;
  }
  return allowlist.includes(normalized);
}
