import type {
  ForensicEvent,
  TelemetryRecord,
  TelemetrySummary,
} from '../domain/TelemetryEvent.js';

export type NewTelemetryRecord = Omit<TelemetryRecord, 'id'>;
export type NewForensicEvent = Omit<ForensicEvent, 'id' | 'retentionDays'>;

export interface RepositoryHealth {
  readonly ready: boolean;
  readonly storage: 'memory' | 'mongodb';
  readonly detail: string;
}

export interface TelemetryRepository {
  readonly storageKind: 'memory' | 'mongodb';
  recordTelemetry(record: NewTelemetryRecord): Promise<TelemetryRecord>;
  recordForensic(event: NewForensicEvent): Promise<ForensicEvent>;
  listTelemetry(limit: number): Promise<readonly TelemetryRecord[]>;
  listForensic(limit: number): Promise<readonly ForensicEvent[]>;
  getSummary(): Promise<TelemetrySummary>;
  checkReady(): Promise<RepositoryHealth>;
  close(): Promise<void>;
}
