export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-site',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
} as const satisfies Record<string, string>;

export interface CspOptions {
  readonly connectSrc?: readonly string[];
  readonly allowInlineStyles?: boolean;
}

export function buildContentSecurityPolicy(options: CspOptions = {}): string {
  const connectSources = ["'self'", ...(options.connectSrc ?? [])];
  const styleSources = options.allowInlineStyles ? ["'self'", "'unsafe-inline'"] : ["'self'"];

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data:",
    "font-src 'self'",
    "script-src 'self'",
    `style-src ${styleSources.join(' ')}`,
    `connect-src ${connectSources.join(' ')}`,
  ].join('; ');
}
