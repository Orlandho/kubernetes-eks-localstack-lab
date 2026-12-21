import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { anonymizeIpAddress } from '../../shared/ipAnonymizer.js';
import { createAuthMiddleware } from '../auth/authMiddleware.js';
import type { TokenService } from '../auth/ports/TokenService.js';
import type { TelemetryRepository } from './ports/TelemetryRepository.js';
import { clientTelemetrySchema } from './telemetrySchemas.js';

export interface TelemetryRouterDeps {
  readonly repo: TelemetryRepository;
  readonly tokenService: TokenService;
  readonly ipHmacSalt: string;
}

export function createTelemetryRouter(deps: TelemetryRouterDeps): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(deps.tokenService);

  const ingestLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.setHeader('Retry-After', '60');
      res.status(429).json({ error: 'TELEMETRY_RATE_LIMITED' });
    },
  });

  router.post('/events', ingestLimiter, async (req, res, next) => {
    try {
      const parsed = clientTelemetrySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'INVALID_TELEMETRY_PAYLOAD' });
        return;
      }

      const stored = await deps.repo.recordTelemetry({
        timestamp: new Date().toISOString(),
        category: parsed.data.category,
        method: 'CLIENT',
        route: parsed.data.route,
        statusCode: parsed.data.statusCode,
        latencyMs: parsed.data.latencyMs,
        clientHash: anonymizeIpAddress(req.ip, deps.ipHmacSalt),
      });

      res.status(202).json({
        accepted: true,
        id: stored.id,
      });
    } catch (err: unknown) {
      next(err);
    }
  });

  router.get('/recent', requireAuth, async (req, res, next) => {
    try {
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
      const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(rawLimit, 200)) : 50;
      const events = await deps.repo.listTelemetry(limit);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ events });
    } catch (err: unknown) {
      next(err);
    }
  });

  return router;
}
