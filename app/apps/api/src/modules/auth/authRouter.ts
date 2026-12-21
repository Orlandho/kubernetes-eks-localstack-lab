import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { loginPayloadSchema } from './authSchemas.js';
import type { AuthService } from './authService.js';
import { createAuthMiddleware, type AuthenticatedRequest } from './authMiddleware.js';
import type { TokenService } from './ports/TokenService.js';

export interface AuthRouterDeps {
  readonly authService: AuthService;
  readonly tokenService: TokenService;
  readonly loginRateLimitMax?: number;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(deps.tokenService);

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: deps.loginRateLimitMax ?? 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.setHeader('Retry-After', '900');
      res.status(429).json({ error: 'AUTH_RATE_LIMITED', retryAfterSec: 900 });
    },
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const parsed = loginPayloadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'INVALID_LOGIN_PAYLOAD' });
        return;
      }

      const result = await deps.authService.authenticate(
        parsed.data.username,
        parsed.data.password,
      );

      if (result.kind === 'rejected') {
        res.status(401).json({ error: result.reason });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        accessToken: result.accessToken,
        tokenType: result.tokenType,
        expiresInSec: result.expiresInSec,
        principal: result.principal,
      });
    } catch (err: unknown) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      principal: req.authPrincipal,
    });
  });

  router.post('/logout', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(204).end();
  });

  return router;
}
