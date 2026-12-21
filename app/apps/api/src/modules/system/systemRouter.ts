import { Router } from 'express';
import { buildSecurityTxt } from '@kubeatlas/shared-security';
import type { ApiConfig } from '../../config/env.js';
import type { TelemetryRepository } from '../telemetry/ports/TelemetryRepository.js';

export interface SystemRouterDeps {
  readonly config: ApiConfig;
  readonly telemetryRepo: TelemetryRepository;
  readonly startedAtMs: number;
}

export function createSystemRouter(deps: SystemRouterDeps): Router {
  const router = Router();

  // Kubernetes livenessProbe: zero external I/O, fast process health signal.
  router.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'alive',
      service: 'kubeatlas-api',
      uptimeSec: Math.max(0, Math.floor((Date.now() - deps.startedAtMs) / 1000)),
    });
  });

  // Kubernetes readinessProbe: verifies backing store readiness before receiving traffic.
  router.get('/readyz', async (_req, res) => {
    const repoHealth = await deps.telemetryRepo.checkReady();
    res.setHeader('Cache-Control', 'no-store');
    if (!repoHealth.ready) {
      res.status(503).json({
        status: 'not_ready',
        service: 'kubeatlas-api',
        storage: repoHealth.storage,
        detail: repoHealth.detail,
      });
      return;
    }

    res.status(200).json({
      status: 'ready',
      service: 'kubeatlas-api',
      storage: repoHealth.storage,
      detail: repoHealth.detail,
    });
  });

  // RFC 9116 security disclosure contract
  router.get('/.well-known/security.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(buildSecurityTxt());
  });

  router.get('/api/v1/system/info', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      platform: 'KubeAtlas Ops Card Platform',
      service: 'kubeatlas-api',
      version: '1.0.0',
      storage: deps.telemetryRepo.storageKind,
      runtime: {
        node: process.version,
        env: deps.config.nodeEnv,
      },
      kubernetes: {
        podName: deps.config.podName,
        podNamespace: deps.config.podNamespace,
        nodeName: deps.config.nodeName,
      },
    });
  });

  return router;
}
