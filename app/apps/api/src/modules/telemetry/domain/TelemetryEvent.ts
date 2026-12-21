export type TelemetryCategory =
  | 'http_request'
  | 'pageview'
  | 'cli_command'
  | 'simulator_action'
  | 'chat_session'
  | 'ui_interaction';

export type ForensicStatusCode = 401 | 403 | 429;

export interface TelemetryRecord {
  readonly id: string;
  readonly timestamp: string;
  readonly category: TelemetryCategory;
  readonly method: string;
  readonly route: string;
  readonly statusCode: number;
  readonly latencyMs: number;
  readonly clientHash: string;
}

export interface ForensicEvent {
  readonly id: string;
  readonly timestamp: string;
  readonly method: string;
  readonly route: string;
  readonly statusCode: ForensicStatusCode;
  readonly reason: string;
  readonly clientHash: string;
  readonly retentionDays: 90;
}

export interface TelemetrySummary {
  readonly storage: 'memory' | 'mongodb';
  readonly totalTelemetryEvents: number;
  readonly bufferedTelemetryEvents: number;
  readonly forensicSecurityEvents: number;
  readonly p95LatencyMs: number;
  readonly avgLatencyMs: number;
  readonly statusBuckets: {
    readonly ok2xx: number;
    readonly client4xx: number;
    readonly server5xx: number;
  };
  readonly topRoutes: ReadonlyArray<{ readonly route: string; readonly count: number }>;
}

export function isForensicStatusCode(code: number): code is ForensicStatusCode {
  return code === 401 || code === 403 || code === 429;
}
