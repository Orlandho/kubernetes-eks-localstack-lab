import { randomBytes } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import {
  CORRELATION_HEADER,
  SECURITY_HEADERS,
  isOriginAllowed,
  isValidCorrelationRef,
} from '@kubeatlas/shared-security';
import type { ApiConfig } from './config/env.js';
import type { Logger } from './shared/logger.js';
import { AuthService } from './modules/auth/authService.js';
import { createAuthRouter } from './modules/auth/authRouter.js';
import type { PasswordHasher } from './modules/auth/ports/PasswordHasher.js';
import type { TokenService } from './modules/auth/ports/TokenService.js';
import { createDashboardRouter } from './modules/dashboard/dashboardRouter.js';
import { DashboardService } from './modules/dashboard/dashboardService.js';
import { createSystemRouter } from './modules/system/systemRouter.js';
import type { TelemetryRepository } from './modules/telemetry/ports/TelemetryRepository.js';
import { createTelemetryMiddleware } from './modules/telemetry/telemetryMiddleware.js';
import { createTelemetryRouter } from './modules/telemetry/telemetryRouter.js';

export interface AppDependencies {
  readonly config: ApiConfig;
  readonly logger: Logger;
  readonly telemetryRepo: TelemetryRepository;
  readonly passwordHasher: PasswordHasher;
  readonly tokenService: TokenService;
  readonly adminPasswordHash: string;
  readonly dummyPasswordHash: string;
  readonly loginRateLimitMax?: number;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  const startedAtMs = Date.now();

  app.disable('x-powered-by');
  app.set('trust proxy', deps.config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );

  // Baseline OWASP headers & correlation reference from @kubeatlas/shared-security
  app.use((req, res, next) => {
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
      res.setHeader(header, value);
    }
    const incomingRef = req.header(CORRELATION_HEADER);
    const ref = isValidCorrelationRef(incomingRef)
      ? incomingRef!
      : randomBytes(6).toString('hex');
    res.setHeader(CORRELATION_HEADER, ref);
    next();
  });

  // Zero-PII request telemetry & forensic 401/403/429 segregation
  app.use(
    createTelemetryMiddleware({
      repo: deps.telemetryRepo,
      ipHmacSalt: deps.config.ipHmacSalt,
      logger: deps.logger,
    }),
  );

  // Strict exact-origin CORS enforcement
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin, deps.config.allowedOrigins)) {
      res.status(403).json({ error: 'ORIGIN_FORBIDDEN' });
      return;
    }
    next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        callback(null, isOriginAllowed(origin, deps.config.allowedOrigins));
      },
      credentials: true,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-KubeAtlas-Ref'],
      exposedHeaders: ['X-KubeAtlas-Ref', 'Retry-After'],
    }),
  );

  app.use(express.json({ limit: '16kb' }));

  const authService = new AuthService({
    adminUsername: deps.config.adminUsername,
    adminPasswordHash: deps.adminPasswordHash,
    dummyPasswordHash: deps.dummyPasswordHash,
    hasher: deps.passwordHasher,
    tokens: deps.tokenService,
  });

  const dashboardService = new DashboardService({
    repo: deps.telemetryRepo,
    podName: deps.config.podName,
    podNamespace: deps.config.podNamespace,
    nodeName: deps.config.nodeName,
  });

  app.use(
    '/',
    createSystemRouter({
      config: deps.config,
      telemetryRepo: deps.telemetryRepo,
      startedAtMs,
    }),
  );
  app.use(
    '/api/v1/auth',
    createAuthRouter({
      authService,
      tokenService: deps.tokenService,
      loginRateLimitMax: deps.loginRateLimitMax,
    }),
  );
  app.use(
    '/api/v1/telemetry',
    createTelemetryRouter({
      repo: deps.telemetryRepo,
      tokenService: deps.tokenService,
      ipHmacSalt: deps.config.ipHmacSalt,
    }),
  );
  app.use(
    '/api/v1/dashboard',
    createDashboardRouter({
      dashboardService,
      tokenService: deps.tokenService,
    }),
  );

  app.use((_req, res) => {
    res.status(404).json({ error: 'ROUTE_NOT_FOUND' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    deps.logger.error('unhandled_api_error', {
      message: err instanceof Error ? err.message : 'unexpected_error',
    });
    res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
  });

  return app;
}
