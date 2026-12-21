import { Router } from 'express';
import { createAuthMiddleware } from '../auth/authMiddleware.js';
import type { TokenService } from '../auth/ports/TokenService.js';
import type { DashboardService } from './dashboardService.js';

export interface DashboardRouterDeps {
  readonly dashboardService: DashboardService;
  readonly tokenService: TokenService;
}

export function createDashboardRouter(deps: DashboardRouterDeps): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(deps.tokenService);

  router.get('/summary', async (_req, res, next) => {
    try {
      const summary = await deps.dashboardService.getPublicSummary();
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(summary);
    } catch (err: unknown) {
      next(err);
    }
  });

  router.get('/forensic', requireAuth, async (req, res, next) => {
    try {
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
      const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(rawLimit, 200)) : 50;
      const events = await deps.dashboardService.getForensicEvents(limit);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        retentionDays: 90,
        count: events.length,
        events,
      });
    } catch (err: unknown) {
      next(err);
    }
  });

  return router;
}
