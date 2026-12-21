export type PodPhase = 'Pending' | 'Running' | 'Terminating' | 'CrashLoopBackOff';

export interface SimulatedPod {
  readonly id: string;
  readonly name: string;
  readonly node: string;
  readonly version: string;
  readonly phase: PodPhase;
  readonly ready: boolean;
  readonly cpuPct: number;
  readonly restarts: number;
  readonly ageTicks: number;
}

export interface ClusterMetrics {
  readonly desiredReplicas: number;
  readonly readyReplicas: number;
  readonly incomingRps: number;
  readonly avgCpuPct: number;
  readonly p95LatencyMs: number;
  readonly errorRatePct: number;
  readonly releaseVersion: string;
  readonly hpaEnabled: boolean;
  readonly hpaTargetCpu: number;
  readonly tickCount: number;
}

export interface ClusterSnapshot {
  readonly pods: readonly SimulatedPod[];
  readonly metrics: ClusterMetrics;
  readonly events: readonly string[];
}

const CLUSTER_NODES = ['eks-node-az1', 'eks-node-az2', 'eks-node-az3'] as const;
const MAX_REPLICAS = 12;
const MIN_REPLICAS = 1;
const SINGLE_POD_CAPACITY_RPS = 110;

export class ClusterSimulator {
  private pods: SimulatedPod[] = [];
  private desiredReplicas = 3;
  private incomingRps = 180;
  private hpaEnabled = true;
  private hpaTargetCpu = 70;
  private releaseMinor = 4;
  private tickCount = 0;
  private nextPodSeq = 1;
  private events: string[] = [];

  public constructor() {
    this.reset();
  }

  public get releaseVersion(): string {
    return `v1.${this.releaseMinor}.0`;
  }

  public reset(): ClusterSnapshot {
    this.pods = [];
    this.desiredReplicas = 3;
    this.incomingRps = 180;
    this.hpaEnabled = true;
    this.hpaTargetCpu = 70;
    this.releaseMinor = 4;
    this.tickCount = 0;
    this.nextPodSeq = 1;
    this.events = ['Cluster initialized with 3 ready replicas on eks-node-az1..3.'];

    for (let i = 0; i < this.desiredReplicas; i += 1) {
      this.pods.push(this.createPod(this.releaseVersion, true));
    }
    this.recalculateLoads();
    return this.snapshot();
  }

  public setDesiredReplicas(count: number): ClusterSnapshot {
    const clamped = Math.max(MIN_REPLICAS, Math.min(MAX_REPLICAS, Math.round(count)));
    if (clamped !== this.desiredReplicas) {
      this.desiredReplicas = clamped;
      this.pushEvent(`Deployment desired replicas set to ${clamped}.`);
      this.reconcileReplicaCount();
      this.recalculateLoads();
    }
    return this.snapshot();
  }

  public setIncomingRps(rps: number): ClusterSnapshot {
    const clamped = Math.max(20, Math.min(1200, Math.round(rps)));
    this.incomingRps = clamped;
    this.recalculateLoads();
    return this.snapshot();
  }

  public setHpa(enabled: boolean, targetCpu?: number): ClusterSnapshot {
    this.hpaEnabled = enabled;
    if (typeof targetCpu === 'number') {
      this.hpaTargetCpu = Math.max(40, Math.min(90, Math.round(targetCpu)));
    }
    this.pushEvent(
      this.hpaEnabled
        ? `HPA enabled (target CPU ${this.hpaTargetCpu}%).`
        : 'HPA paused (manual replica control).',
    );
    return this.snapshot();
  }

  public triggerRollingUpdate(): ClusterSnapshot {
    this.releaseMinor += 1;
    const targetVersion = this.releaseVersion;
    this.pushEvent(`RollingUpdate started -> kubeatlas-api:${targetVersion} (maxSurge=1).`);
    // Surge one new pod immediately
    this.pods.push(this.createPod(targetVersion, false));
    this.recalculateLoads();
    return this.snapshot();
  }

  public injectPodCrash(): ClusterSnapshot {
    const candidateIdx = this.pods.findIndex((p) => p.phase === 'Running' && p.ready);
    if (candidateIdx === -1) {
      this.pushEvent('No ready pod available for fault injection.');
      return this.snapshot();
    }
    const target = this.pods[candidateIdx]!;
    this.pods[candidateIdx] = {
      ...target,
      phase: 'CrashLoopBackOff',
      ready: false,
      cpuPct: 0,
      restarts: target.restarts + 1,
    };
    this.pushEvent(`Fault injected: ${target.name} entered CrashLoopBackOff (removed from Service endpoints).`);
    this.recalculateLoads();
    return this.snapshot();
  }

  public triggerTrafficSurge(): ClusterSnapshot {
    this.incomingRps = Math.min(1200, Math.max(450, Math.round(this.incomingRps * 2.2)));
    this.pushEvent(`Traffic surge active: incoming load jumped to ${this.incomingRps} req/s.`);
    this.recalculateLoads();
    return this.snapshot();
  }

  public drainNode(nodeName: string): ClusterSnapshot {
    let evicted = 0;
    this.pods = this.pods.map((pod) => {
      if (pod.node === nodeName && pod.phase !== 'Terminating') {
        evicted += 1;
        return { ...pod, phase: 'Terminating', ready: false, cpuPct: 0 };
      }
      return pod;
    });
    if (evicted > 0) {
      this.pushEvent(`Node drain on ${nodeName}: evicted ${evicted} pod(s), rescheduling on healthy AZs.`);
      for (let i = 0; i < evicted; i += 1) {
        const replacement = this.createPod(this.releaseVersion, false, nodeName);
        this.pods.push(replacement);
      }
    } else {
      this.pushEvent(`Node ${nodeName} already drained.`);
    }
    this.recalculateLoads();
    return this.snapshot();
  }

  public tick(): ClusterSnapshot {
    this.tickCount += 1;

    // 1. Advance lifecycle transitions
    const nextPods: SimulatedPod[] = [];
    for (const pod of this.pods) {
      if (pod.phase === 'Terminating') {
        // Terminating pods disappear after 1 graceful tick
        continue;
      }
      if (pod.phase === 'Pending') {
        nextPods.push({
          ...pod,
          phase: 'Running',
          ready: true,
          ageTicks: pod.ageTicks + 1,
        });
        continue;
      }
      if (pod.phase === 'CrashLoopBackOff') {
        // Self-heals after 2 ticks via kubelet restart probe recovery
        if (pod.ageTicks % 2 === 1) {
          this.pushEvent(`Kubelet recovered ${pod.name} -> /readyz passing.`);
          nextPods.push({
            ...pod,
            phase: 'Running',
            ready: true,
            ageTicks: pod.ageTicks + 1,
          });
        } else {
          nextPods.push({ ...pod, ageTicks: pod.ageTicks + 1 });
        }
        continue;
      }
      nextPods.push({ ...pod, ageTicks: pod.ageTicks + 1 });
    }
    this.pods = nextPods;

    // 2. Progress RollingUpdate (replace one old-version pod per tick when new pod is ready)
    const oldPodIdx = this.pods.findIndex(
      (p) => p.version !== this.releaseVersion && p.phase === 'Running',
    );
    if (oldPodIdx !== -1) {
      const oldPod = this.pods[oldPodIdx]!;
      this.pods[oldPodIdx] = { ...oldPod, phase: 'Terminating', ready: false, cpuPct: 0 };
      const activeNewCount = this.pods.filter(
        (p) => p.version === this.releaseVersion && p.phase !== 'Terminating',
      ).length;
      if (activeNewCount < this.desiredReplicas) {
        this.pods.push(this.createPod(this.releaseVersion, false));
      }
      this.pushEvent(`RollingUpdate: draining ${oldPod.name} (${oldPod.version}).`);
    }

    // 3. Reconcile replica count against desiredReplicas
    this.reconcileReplicaCount();
    this.recalculateLoads();

    // 4. Evaluate HPA autoscaler
    if (this.hpaEnabled) {
      const metrics = this.computeMetrics();
      if (metrics.avgCpuPct > this.hpaTargetCpu + 8 && this.desiredReplicas < MAX_REPLICAS) {
        const needed = Math.min(
          MAX_REPLICAS,
          Math.max(
            this.desiredReplicas + 1,
            Math.ceil((this.incomingRps / SINGLE_POD_CAPACITY_RPS) * (100 / this.hpaTargetCpu)),
          ),
        );
        this.desiredReplicas = needed;
        this.pushEvent(
          `HPA scale-out: avg CPU ${metrics.avgCpuPct}% > ${this.hpaTargetCpu}% -> replicas=${needed}.`,
        );
        this.reconcileReplicaCount();
        this.recalculateLoads();
      } else if (
        metrics.avgCpuPct < Math.max(25, this.hpaTargetCpu - 28) &&
        this.desiredReplicas > 2 &&
        this.tickCount % 2 === 0
      ) {
        this.desiredReplicas -= 1;
        this.pushEvent(
          `HPA scale-in: avg CPU ${metrics.avgCpuPct}% well below target -> replicas=${this.desiredReplicas}.`,
        );
        this.reconcileReplicaCount();
        this.recalculateLoads();
      }
    }

    return this.snapshot();
  }

  public snapshot(): ClusterSnapshot {
    return {
      pods: this.pods.map((p) => ({ ...p })),
      metrics: this.computeMetrics(),
      events: [...this.events],
    };
  }

  private createPod(version: string, ready: boolean, avoidNode?: string): SimulatedPod {
    const seq = this.nextPodSeq;
    this.nextPodSeq += 1;
    const candidates = avoidNode
      ? CLUSTER_NODES.filter((n) => n !== avoidNode)
      : [...CLUSTER_NODES];
    const node = candidates[(seq - 1) % candidates.length] ?? CLUSTER_NODES[0];
    const suffix = seq.toString(36).padStart(4, '0');
    return {
      id: `pod-${seq}`,
      name: `kubeatlas-api-${suffix}`,
      node,
      version,
      phase: ready ? 'Running' : 'Pending',
      ready,
      cpuPct: 0,
      restarts: 0,
      ageTicks: 0,
    };
  }

  private reconcileReplicaCount(): void {
    const active = this.pods.filter((p) => p.phase !== 'Terminating');
    if (active.length < this.desiredReplicas) {
      const toCreate = this.desiredReplicas - active.length;
      for (let i = 0; i < toCreate; i += 1) {
        this.pods.push(this.createPod(this.releaseVersion, false));
      }
    } else if (active.length > this.desiredReplicas) {
      let excess = active.length - this.desiredReplicas;
      for (let i = this.pods.length - 1; i >= 0 && excess > 0; i -= 1) {
        const pod = this.pods[i]!;
        if (pod.phase !== 'Terminating') {
          this.pods[i] = { ...pod, phase: 'Terminating', ready: false, cpuPct: 0 };
          excess -= 1;
        }
      }
    }
  }

  private recalculateLoads(): void {
    const readyPods = this.pods.filter((p) => p.ready && p.phase === 'Running');
    const readyCount = readyPods.length;
    const perPodRps = readyCount > 0 ? this.incomingRps / readyCount : this.incomingRps;
    const baseCpu = Math.min(100, Math.round((perPodRps / SINGLE_POD_CAPACITY_RPS) * 100));

    this.pods = this.pods.map((pod, idx) => {
      if (!pod.ready || pod.phase !== 'Running') {
        return { ...pod, cpuPct: pod.phase === 'Pending' ? 12 : 0 };
      }
      const skew = ((idx % 3) - 1) * 3;
      const cpuPct = Math.max(6, Math.min(100, baseCpu + skew));
      return { ...pod, cpuPct };
    });
  }

  private computeMetrics(): ClusterMetrics {
    const readyPods = this.pods.filter((p) => p.ready && p.phase === 'Running');
    const readyReplicas = readyPods.length;
    const avgCpuPct =
      readyReplicas > 0
        ? Math.round(readyPods.reduce((acc, p) => acc + p.cpuPct, 0) / readyReplicas)
        : 100;

    const capacity = readyReplicas * SINGLE_POD_CAPACITY_RPS;
    const saturation = capacity > 0 ? this.incomingRps / capacity : 3;

    const p95LatencyMs =
      readyReplicas === 0
        ? 5000
        : Math.round(14 + Math.pow(Math.max(0.2, saturation), 2.3) * 42);

    const errorRatePct =
      readyReplicas === 0
        ? 100
        : saturation <= 1
          ? 0
          : Math.min(95, Math.round((saturation - 1) * 48 * 10) / 10);

    return {
      desiredReplicas: this.desiredReplicas,
      readyReplicas,
      incomingRps: this.incomingRps,
      avgCpuPct,
      p95LatencyMs,
      errorRatePct,
      releaseVersion: this.releaseVersion,
      hpaEnabled: this.hpaEnabled,
      hpaTargetCpu: this.hpaTargetCpu,
      tickCount: this.tickCount,
    };
  }

  private pushEvent(message: string): void {
    this.events.unshift(`[t+${this.tickCount}] ${message}`);
    if (this.events.length > 10) {
      this.events.length = 10;
    }
  }
}
