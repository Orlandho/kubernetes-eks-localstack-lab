import 'dotenv/config';
import { createServer } from 'node:http';
import { loadApiConfig } from './config/env.js';
import { createStructuredLogger } from './shared/logger.js';
import { JwtTokenService } from './modules/auth/adapters/JwtTokenService.js';
import { ScryptPasswordHasher } from './modules/auth/adapters/ScryptPasswordHasher.js';
import { createTelemetryRepository } from './modules/telemetry/adapters/createTelemetryRepository.js';
import { createApp } from './app.js';

async function main(): Promise<void> {
  const config = loadApiConfig();
  const logger = createStructuredLogger('kubeatlas-api');

  const passwordHasher = new ScryptPasswordHasher();
  const tokenService = new JwtTokenService(config.jwtSecret, config.jwtExpiresIn);

  const dummyPasswordHash = await passwordHasher.hash('kubeatlas-dummy-timing-shield-secret');
  const adminPasswordHash =
    config.adminPasswordHash ?? (await passwordHasher.hash(config.adminDemoPassword));

  if (!config.adminPasswordHash) {
    logger.warn('using_ephemeral_dev_admin_hash', {
      username: config.adminUsername,
      env: config.nodeEnv,
    });
  }

  const telemetryRepo = await createTelemetryRepository({
    mongodbUri: config.mongodbUri,
    logger,
    allowMemoryFallbackOnError: config.nodeEnv !== 'production',
  });

  const app = createApp({
    config,
    logger,
    telemetryRepo,
    passwordHasher,
    tokenService,
    adminPasswordHash,
    dummyPasswordHash,
  });

  const server = createServer(app);

  server.listen(config.port, () => {
    logger.info('api_started', {
      port: config.port,
      env: config.nodeEnv,
      storage: telemetryRepo.storageKind,
      pod: config.podName,
    });
  });

  const shutdown = (signal: string): void => {
    logger.info('api_shutdown_signal', { signal });
    server.close(() => {
      void telemetryRepo.close().finally(() => {
        process.exit(0);
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void main();
