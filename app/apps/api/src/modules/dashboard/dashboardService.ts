import type { ForensicEvent, TelemetrySummary } from '../telemetry/domain/TelemetryEvent.js';
import type { TelemetryRepository } from '../telemetry/ports/TelemetryRepository.js';

export interface DashboardSummary {
  readonly service: string;
  readonly generatedAt: string;
  readonly uptimeSec: number;
  readonly pod: {
    readonly name: string;
    readonly namespace: string;
    readonly node: string;
  };
  readonly telemetry: TelemetrySummary;
}

export class DashboardService {
  private readonly repo: TelemetryRepository;
  private readonly startedAtMs: number;
  private readonly podMeta: { readonly name: string; readonly namespace: string; readonly node: string };

  public constructor(options: {
    readonly repo: TelemetryRepository;
    readonly podName: string;
    readonly podNamespace: string;
    readonly nodeName: string;
  }) {
    this.repo = options.repo;
    this.startedAtMs = Date.now();
    this.podMeta = {
      name: options.podName,
      namespace: options.podNamespace,
      node: options.nodeName,
    };
  }

  public async getPublicSummary(): Promise<DashboardSummary> {
    const telemetry = await this.repo.getSummary();
    return {
      service: 'kubeatlas-api',
      generatedAt: new Date().toISOString(),
      uptimeSec: Math.max(0, Math.floor((Date.now() - this.startedAtMs) / 1000)),
      pod: this.podMeta,
      telemetry,
    };
  }

  public async getForensicEvents(limit: number): Promise<readonly ForensicEvent[]> {
    return this.repo.listForensic(limit);
  }
}
