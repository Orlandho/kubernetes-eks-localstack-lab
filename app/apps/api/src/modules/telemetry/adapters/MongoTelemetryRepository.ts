import { randomUUID } from 'node:crypto';
import { MongoClient, type Collection, type Db } from 'mongodb';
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

interface StoredTelemetryDoc extends TelemetryRecord {
  readonly createdAt: Date;
}

interface StoredForensicDoc extends ForensicEvent {
  readonly createdAt: Date;
}

const TELEMETRY_TTL_SECONDS = 30 * 24 * 60 * 60;
const FORENSIC_TTL_SECONDS = 90 * 24 * 60 * 60;

export class MongoTelemetryRepository implements TelemetryRepository {
  public readonly storageKind = 'mongodb' as const;

  private readonly client: MongoClient;
  private db: Db | null = null;
  private telemetryCol: Collection<StoredTelemetryDoc> | null = null;
  private forensicCol: Collection<StoredForensicDoc> | null = null;

  public constructor(uri: string) {
    this.client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 4000,
      connectTimeoutMS: 4000,
    });
  }

  public async connect(): Promise<void> {
    await this.client.connect();
    this.db = this.client.db();
    this.telemetryCol = this.db.collection<StoredTelemetryDoc>('telemetry_events');
    this.forensicCol = this.db.collection<StoredForensicDoc>('security_forensic_events');

    await Promise.all([
      this.telemetryCol.createIndex({ createdAt: 1 }, { expireAfterSeconds: TELEMETRY_TTL_SECONDS }),
      this.forensicCol.createIndex({ createdAt: 1 }, { expireAfterSeconds: FORENSIC_TTL_SECONDS }),
    ]);
  }

  public async recordTelemetry(record: NewTelemetryRecord): Promise<TelemetryRecord> {
    if (!this.telemetryCol) {
      throw new Error('MongoTelemetryRepository is not connected');
    }
    const stored: TelemetryRecord = { id: randomUUID(), ...record };
    await this.telemetryCol.insertOne({ ...stored, createdAt: new Date(stored.timestamp) });
    return stored;
  }

  public async recordForensic(event: NewForensicEvent): Promise<ForensicEvent> {
    if (!this.forensicCol) {
      throw new Error('MongoTelemetryRepository is not connected');
    }
    const stored: ForensicEvent = { id: randomUUID(), ...event, retentionDays: 90 };
    await this.forensicCol.insertOne({ ...stored, createdAt: new Date(stored.timestamp) });
    return stored;
  }

  public async listTelemetry(limit: number): Promise<readonly TelemetryRecord[]> {
    if (!this.telemetryCol) {
      return [];
    }
    const docs = await this.telemetryCol
      .find({}, { projection: { _id: 0, createdAt: 0 } })
      .sort({ createdAt: -1 })
      .limit(Math.max(1, Math.min(limit, 500)))
      .toArray();
    return docs;
  }

  public async listForensic(limit: number): Promise<readonly ForensicEvent[]> {
    if (!this.forensicCol) {
      return [];
    }
    const docs = await this.forensicCol
      .find({}, { projection: { _id: 0, createdAt: 0 } })
      .sort({ createdAt: -1 })
      .limit(Math.max(1, Math.min(limit, 500)))
      .toArray();
    return docs;
  }

  public async getSummary(): Promise<TelemetrySummary> {
    if (!this.telemetryCol || !this.forensicCol) {
      return {
        storage: 'mongodb',
        totalTelemetryEvents: 0,
        bufferedTelemetryEvents: 0,
        forensicSecurityEvents: 0,
        p95LatencyMs: 0,
        avgLatencyMs: 0,
        statusBuckets: { ok2xx: 0, client4xx: 0, server5xx: 0 },
        topRoutes: [],
      };
    }

    const [totalTelemetry, totalForensic, recent] = await Promise.all([
      this.telemetryCol.countDocuments(),
      this.forensicCol.countDocuments(),
      this.listTelemetry(500),
    ]);

    let ok2xx = 0;
    let client4xx = 0;
    let server5xx = 0;
    let latencySum = 0;
    const latencies: number[] = [];
    const routeCounts = new Map<string, number>();

    for (const item of recent) {
      if (item.statusCode >= 200 && item.statusCode < 300) ok2xx += 1;
      else if (item.statusCode >= 400 && item.statusCode < 500) client4xx += 1;
      else if (item.statusCode >= 500) server5xx += 1;
      latencySum += item.latencyMs;
      latencies.push(item.latencyMs);
      routeCounts.set(item.route, (routeCounts.get(item.route) ?? 0) + 1);
    }

    latencies.sort((a, b) => a - b);
    const p95Idx = latencies.length > 0 ? Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95)) : 0;

    return {
      storage: 'mongodb',
      totalTelemetryEvents: totalTelemetry,
      bufferedTelemetryEvents: recent.length,
      forensicSecurityEvents: totalForensic,
      p95LatencyMs: latencies[p95Idx] ?? 0,
      avgLatencyMs: recent.length > 0 ? Math.round((latencySum / recent.length) * 10) / 10 : 0,
      statusBuckets: { ok2xx, client4xx, server5xx },
      topRoutes: Array.from(routeCounts.entries())
        .map(([route, count]) => ({ route, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6),
    };
  }

  public async checkReady(): Promise<RepositoryHealth> {
    if (!this.db) {
      return { ready: false, storage: 'mongodb', detail: 'mongodb client not initialized' };
    }
    try {
      await this.db.command({ ping: 1 });
      return { ready: true, storage: 'mongodb', detail: 'mongodb ping succeeded' };
    } catch {
      return { ready: false, storage: 'mongodb', detail: 'mongodb ping failed' };
    }
  }

  public async close(): Promise<void> {
    await this.client.close();
  }
}
