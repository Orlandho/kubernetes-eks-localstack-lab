import type { Logger } from '../../../shared/logger.js';
import type { TelemetryRepository } from '../ports/TelemetryRepository.js';
import { InMemoryTelemetryRepository } from './InMemoryTelemetryRepository.js';
import { MongoTelemetryRepository } from './MongoTelemetryRepository.js';

export async function createTelemetryRepository(options: {
  readonly mongodbUri: string | null;
  readonly logger: Logger;
  readonly allowMemoryFallbackOnError?: boolean;
}): Promise<TelemetryRepository> {
  if (!options.mongodbUri) {
    options.logger.info('telemetry_storage_selected', {
      storage: 'memory',
      reason: 'mongodb_uri_unset',
    });
    return new InMemoryTelemetryRepository();
  }

  const mongoRepo = new MongoTelemetryRepository(options.mongodbUri);
  try {
    await mongoRepo.connect();
    options.logger.info('telemetry_storage_selected', { storage: 'mongodb' });
    return mongoRepo;
  } catch (err: unknown) {
    if (options.allowMemoryFallbackOnError) {
      options.logger.warn('mongodb_fallback_to_memory', {
        reason: err instanceof Error ? err.message : 'connection_failed',
      });
      await mongoRepo.close().catch(() => undefined);
      return new InMemoryTelemetryRepository();
    }
    throw err;
  }
}
