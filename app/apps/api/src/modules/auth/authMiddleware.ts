import type { NextFunction, Request, Response } from 'express';
import type { AuthClaims, TokenService } from './ports/TokenService.js';

export interface AuthenticatedRequest extends Request {
  authPrincipal?: AuthClaims;
}

function parseCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) {
    return null;
  }
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === 'access_token') {
      const value = pair.slice(idx + 1).trim();
      return value.length > 0 ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export function extractAccessToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token.length > 0) {
      return token;
    }
  }
  return parseCookieToken(req.headers.cookie);
}

export function createAuthMiddleware(tokenService: TokenService) {
  return function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const token = extractAccessToken(req);
    if (!token) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="kubeatlas-ops"');
      res.status(401).json({ error: 'AUTH_REQUIRED' });
      return;
    }

    const verification = tokenService.verify(token);
    if (verification.kind === 'invalid') {
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      res.status(401).json({ error: 'INVALID_TOKEN', reason: verification.reason });
      return;
    }

    req.authPrincipal = verification.claims;
    next();
  };
}
