import { ClusterSimulator, type ClusterSnapshot } from '../lib/meshSimulator';
import { emitTelemetryEvent } from './runtimeConfig';

export function initSimulatorClient(): void {
  const podGrid = document.getElementById('sim-pod-grid');
  const eventsList = document.getElementById('sim-events');
  const replicasRange = document.getElementById('sim-replicas-range') as HTMLInputElement | null;
  const rpsRange = document.getElementById('sim-rps-range') as HTMLInputElement | null;
  const hpaCheck = document.getElementById('sim-hpa-toggle') as HTMLInputElement | null;
  const hpaCpuRange = document.getElementById('sim-hpa-cpu') as HTMLInputElement | null;

  if (!podGrid || !eventsList || !replicasRange || !rpsRange || !hpaCheck || !hpaCpuRange) return;

  const sim = new ClusterSimulator();

  const setText = (id: string, val: string): void => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  const render = (snap: ClusterSnapshot): void => {
    const m = snap.metrics;
    setText('sim-kpi-replicas', `${m.readyReplicas} / ${m.desiredReplicas}`);
    setText('sim-kpi-cpu', `${m.avgCpuPct}%`);
    setText('sim-kpi-latency', `${m.p95LatencyMs} ms`);
    setText('sim-kpi-errors', `${m.errorRatePct}%`);
    setText('sim-release-badge', `Image ${m.releaseVersion}`);
    setText('sim-replicas-val', String(m.desiredReplicas));
    setText('sim-rps-val', `${m.incomingRps} req/s`);
    setText('sim-hpa-cpu-val', `${m.hpaTargetCpu}%`);
    replicasRange.value = String(m.desiredReplicas);
    rpsRange.value = String(m.incomingRps);

    podGrid.textContent = '';
    for (const pod of snap.pods) {
      const card = document.createElement('article');
      const phaseClass =
        pod.phase === 'Running'
          ? 'pod-card-running'
          : pod.phase === 'Pending'
            ? 'pod-card-pending'
            : pod.phase === 'Terminating'
              ? 'pod-card-terminating'
              : 'pod-card-crash';
      card.className = `pod-card ${phaseClass}`;

      const top = document.createElement('div');
      top.className = 'row-between';

      const name = document.createElement('strong');
      name.className = 'mono';
      name.textContent = pod.name;

      const phase = document.createElement('span');
      phase.className =
        pod.phase === 'Running'
          ? 'badge badge-ok'
          : pod.phase === 'CrashLoopBackOff'
            ? 'badge badge-danger'
            : 'badge badge-warn';
      phase.textContent = pod.phase;
      top.append(name, phase);

      const meta = document.createElement('div');
      meta.className = 'mono';
      meta.style.fontSize = '0.76rem';
      meta.style.marginTop = '0.4rem';
      meta.textContent = `${pod.node} · ${pod.version} · restarts=${pod.restarts}`;

      const cpuLabel = document.createElement('div');
      cpuLabel.className = 'row-between mono';
      cpuLabel.style.fontSize = '0.76rem';
      cpuLabel.style.marginTop = '0.45rem';
      const l1 = document.createElement('span');
      l1.textContent = `CPU ${pod.cpuPct}%`;
      const l2 = document.createElement('span');
      l2.textContent = pod.ready ? '/readyz OK' : '/readyz WAIT';
      cpuLabel.append(l1, l2);

      const meter = document.createElement('div');
      meter.className = 'meter';
      const fill = document.createElement('div');
      fill.className =
        pod.cpuPct >= 85
          ? 'meter-fill meter-fill-danger'
          : pod.cpuPct >= 65
            ? 'meter-fill meter-fill-warn'
            : 'meter-fill';
      fill.style.width = `${pod.cpuPct}%`;
      meter.appendChild(fill);

      card.append(top, meta, cpuLabel, meter);
      podGrid.appendChild(card);
    }

    eventsList.textContent = '';
    for (const line of snap.events) {
      const li = document.createElement('li');
      li.textContent = line;
      eventsList.appendChild(li);
    }
  };

  replicasRange.addEventListener('input', () => {
    render(sim.setDesiredReplicas(Number(replicasRange.value)));
  });

  rpsRange.addEventListener('input', () => {
    render(sim.setIncomingRps(Number(rpsRange.value)));
  });

  hpaCheck.addEventListener('change', () => {
    render(sim.setHpa(hpaCheck.checked, Number(hpaCpuRange.value)));
  });

  hpaCpuRange.addEventListener('input', () => {
    render(sim.setHpa(hpaCheck.checked, Number(hpaCpuRange.value)));
  });

  document.getElementById('sim-btn-rollout')?.addEventListener('click', () => {
    render(sim.triggerRollingUpdate());
    void emitTelemetryEvent('simulator_action', '/simulator/rollout');
  });
  document.getElementById('sim-btn-crash')?.addEventListener('click', () => {
    render(sim.injectPodCrash());
    void emitTelemetryEvent('simulator_action', '/simulator/crash');
  });
  document.getElementById('sim-btn-surge')?.addEventListener('click', () => {
    render(sim.triggerTrafficSurge());
    void emitTelemetryEvent('simulator_action', '/simulator/surge');
  });
  document.getElementById('sim-btn-drain')?.addEventListener('click', () => {
    render(sim.drainNode('eks-node-az1'));
    void emitTelemetryEvent('simulator_action', '/simulator/drain');
  });
  document.getElementById('sim-btn-tick')?.addEventListener('click', () => {
    render(sim.tick());
  });
  document.getElementById('sim-btn-reset')?.addEventListener('click', () => {
    render(sim.reset());
  });

  render(sim.snapshot());
  void emitTelemetryEvent('pageview', '/simulator');

  window.setInterval(() => {
    render(sim.tick());
  }, 2400);
}
