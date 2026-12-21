import { randomUUID } from 'node:crypto';
import type {
  ForensicEvent,
  TelemetryRecord,
  TelemetrySummary,
} from '../domain/TelemetryEvent.js';
import type {
  NewForensicEvent,
  NewTelemetryRecord,
  RepositoryHealth,
  TelemetryRepository,
} from '../ports/TelemetryRepository.js';

export interface RingBufferOptions {
  readonly telemetryCapacity?: number;
  readonly forensicCapacity?: number;
}

export class InMemoryTelemetryRepository implements TelemetryRepository {
  public readonly storageKind = 'memory' as const;

  private readonly telemetryCapacity: number;
  private readonly forensicCapacity: number;
  private readonly telemetryRing: TelemetryRecord[] = [];
  private readonly forensicRing: ForensicEvent[] = [];
  private totalTelemetryCount = 0;

  public constructor(options: RingBufferOptions = {}) {
    this.telemetryCapacity = Math.max(10, options.telemetryCapacity ?? 500);
    this.forensicCapacity = Math.max(10, options.forensicCapacity ?? 1000);
  }

  public async recordTelemetry(record: NewTelemetryRecord): Promise<TelemetryRecord> {
    const stored: TelemetryRecord = {
      id: randomUUID(),
      ...record,
    };
    this.totalTelemetryCount += 1;
    if (this.telemetryRing.length >= this.telemetryCapacity) {
      this.telemetryRing.shift();
    }
    this.telemetryRing.push(stored);
    return stored;
  }

  public async recordForensic(event: NewForensicEvent): Promise<ForensicEvent> {
    const stored: ForensicEvent = {
      id: randomUUID(),
      ...event,
      retentionDays: 90,
    };
    if (this.forensicRing.length >= this.forensicCapacity) {
      this.forensicRing.shift();
    }
    this.forensicRing.push(stored);
    return stored;
  }

  public async listTelemetry(limit: number): Promise<readonly TelemetryRecord[]> {
    const bounded = Math.max(1, Math.min(limit, this.telemetryCapacity));
    return this.telemetryRing.slice(-bounded).reverse();
  }

  public async listForensic(limit: number): Promise<readonly ForensicEvent[]> {
    const bounded = Math.max(1, Math.min(limit, this.forensicCapacity));
    return this.forensicRing.slice(-bounded).reverse();
  }

  public async getSummary(): Promise<TelemetrySummary> {
    const items = this.telemetryRing;
    let ok2xx = 0;
    let client4xx = 0;
    let server5xx = 0;
    let latencySum = 0;
    const latencies: number[] = [];
    const routeCounts = new Map<string, number>();

    for (const item of items) {
      if (item.statusCode >= 200 && item.statusCode < 300) ok2xx += 1;
      else if (item.statusCode >= 400 && item.statusCode < 500) client4xx += 1;
      else if (item.statusCode >= 500) server5xx += 1;

      latencySum += item.latencyMs;
      latencies.push(item.latencyMs);
      routeCounts.set(item.route, (routeCounts.get(item.route) ?? 0) + 1);
    }

    latencies.sort((a, b) => a - b);
    const p95Index = latencies.length > 0 ? Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95)) : 0;
    const p95LatencyMs = latencies[p95Index] ?? 0;
    const avgLatencyMs = items.length > 0 ? Math.round((latencySum / items.length) * 10) / 10 : 0;

    const topRoutes = Array.from(routeCounts.entries())
      .map(([route, count]) => ({ route, count }))
      .sort((a, b) => b.count - a.count || a.route.localeCompare(b.route))
      .slice(0, 6);

    return {
      storage: this.storageKind,
      totalTelemetryEvents: this.totalTelemetryCount,
      bufferedTelemetryEvents: items.length,
      forensicSecurityEvents: this.forensicRing.length,
      p95LatencyMs,
      avgLatencyMs,
      statusBuckets: {
        ok2xx,
        client4xx,
        server5xx,
      },
      topRoutes,
    };
  }

  public async checkReady(): Promise<RepositoryHealth> {
    return {
      ready: true,
      storage: 'memory',
      detail: 'deterministic in-memory ring buffer active',
    };
  }

  public async close(): Promise<void> {
    // Nothing to release in memory mode.
  }
}
