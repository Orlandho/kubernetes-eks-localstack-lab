import type { NextFunction, Request, Response } from 'express';
import { anonymizeIpAddress } from '../../shared/ipAnonymizer.js';
import type { Logger } from '../../shared/logger.js';
import { isForensicStatusCode } from './domain/TelemetryEvent.js';
import type { TelemetryRepository } from './ports/TelemetryRepository.js';

function sanitizeRoute(rawPath: string): string {
  const withoutQuery = rawPath.split('?')[0] ?? '/';
  return withoutQuery.slice(0, 120) || '/';
}

function classifyForensicReason(statusCode: 401 | 403 | 429): string {
  switch (statusCode) {
    case 401:
      return 'UNAUTHORIZED_ACCESS_ATTEMPT';
    case 403:
      return 'FORBIDDEN_ORIGIN_OR_POLICY';
    case 429:
      return 'RATE_LIMIT_THRESHOLD_EXCEEDED';
    default: {
      const _exhaustive: never = statusCode;
      return _exhaustive;
    }
  }
}

export function createTelemetryMiddleware(options: {
  readonly repo: TelemetryRepository;
  readonly ipHmacSalt: string;
  readonly logger: Logger;
}) {
  return function telemetryMiddleware(req: Request, res: Response, next: NextFunction): void {
    const startNs = process.hrtime.bigint();

    res.on('finish', () => {
      const route = sanitizeRoute(req.originalUrl || req.path);
      if (route === '/healthz' || route === '/readyz') {
        return;
      }

      const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const latencyMs = Math.round(elapsedMs * 10) / 10;
      const clientHash = anonymizeIpAddress(req.ip, options.ipHmacSalt);
      const timestamp = new Date().toISOString();
      const statusCode = res.statusCode;

      void options.repo
        .recordTelemetry({
          timestamp,
          category: 'http_request',
          method: req.method,
          route,
          statusCode,
          latencyMs,
          clientHash,
        })
        .catch((err: unknown) => {
          options.logger.error('telemetry_record_failed', {
            reason: err instanceof Error ? err.message : 'unknown',
          });
        });

      if (isForensicStatusCode(statusCode)) {
        void options.repo
          .recordForensic({
            timestamp,
            method: req.method,
            route,
            statusCode,
            reason: classifyForensicReason(statusCode),
            clientHash,
          })
          .catch((err: unknown) => {
            options.logger.error('forensic_record_failed', {
              reason: err instanceof Error ? err.message : 'unknown',
            });
          });
      }
    });

    next();
  };
}
