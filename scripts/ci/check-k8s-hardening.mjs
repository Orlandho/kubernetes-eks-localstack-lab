#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const repoRoot = process.cwd();
const errors = [];
let checkedWorkloads = 0;
let checkedHpas = 0;

function walkYaml(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkYaml(full, out);
    } else if (/\.ya?ml$/i.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function splitDocs(yamlText) {
  return yamlText
    .split(/^---\s*$/m)
    .map((doc) => doc.trim())
    .filter((doc) => doc.length > 0 && !doc.split('\n').every((l) => l.trim() === '' || l.trim().startsWith('#')));
}

function getField(doc, key) {
  const m = doc.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : null;
}

function getMetadataName(doc) {
  const m = doc.match(/^metadata:\s*\r?\n(?:\s+.*\r?\n)*?\s+name:\s*([^\r\n#]+)/m);
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '<unnamed>';
}

function validateWorkloadDoc(doc, sourceLabel) {
  const kind = getField(doc, 'kind');
  const name = getMetadataName(doc);
  const label = `${sourceLabel} (${kind}/${name})`;

  if (kind === 'Secret') {
    errors.push(`${label}: kind: Secret must never be rendered or committed outside templates/`);
    return;
  }

  if (kind === 'HorizontalPodAutoscaler') {
    checkedHpas += 1;
    if (/scaleTargetRef:[\s\S]*?kind:\s*StatefulSet\b/.test(doc)) {
      errors.push(`${label}: HPA must not target StatefulSet (ADR-002)`);
    }
    return;
  }

  if (kind !== 'Deployment' && kind !== 'StatefulSet') {
    return;
  }

  checkedWorkloads += 1;
  const checks = [
    [/runAsNonRoot:\s*true\b/, 'missing securityContext.runAsNonRoot: true'],
    [/allowPrivilegeEscalation:\s*false\b/, 'missing allowPrivilegeEscalation: false'],
    [/drop:\s*\r?\n\s*-\s*ALL\b/, 'missing capabilities.drop: [ALL]'],
    [/seccompProfile:\s*\r?\n\s*type:\s*RuntimeDefault\b/, 'missing seccompProfile.type: RuntimeDefault'],
    [/\brequests:\s*\r?\n/, 'missing resources.requests'],
    [/\blimits:\s*\r?\n/, 'missing resources.limits'],
    [/\breadinessProbe:\s*\r?\n/, 'missing readinessProbe'],
    [/\blivenessProbe:\s*\r?\n/, 'missing livenessProbe'],
  ];

  for (const [pattern, message] of checks) {
    if (!pattern.test(doc)) {
      errors.push(`${label}: ${message}`);
    }
  }

  if (/privileged:\s*true\b/.test(doc)) {
    errors.push(`${label}: privileged: true is forbidden`);
  }

  if (/runAsUser:\s*0\b/.test(doc)) {
    errors.push(`${label}: runAsUser: 0 (root) is forbidden`);
  }
}

// 1. Check no real Secrets exist in labs/ outside templates/
const allLabYaml = walkYaml(join(repoRoot, 'labs'));
for (const file of allLabYaml) {
  const rel = relative(repoRoot, file).split(sep).join('/');
  const text = readFileSync(file, 'utf8');
  const isTemplate = rel.includes('/templates/') || rel.endsWith('.example.yaml') || rel.endsWith('.example.yml');
  const isKustomizePiece = rel.startsWith('labs/05-kustomize-ci/');

  for (const doc of splitDocs(text)) {
    const kind = getField(doc, 'kind');
    if (kind === 'Secret' && !isTemplate) {
      errors.push(`${rel}: real Kubernetes Secret found outside templates/`);
    }
    if (!isTemplate && !isKustomizePiece) {
      validateWorkloadDoc(doc, rel);
    }
  }
}

// 2. Render and validate Lab 05 Kustomize overlays (dev & prod)
const overlays = [
  'labs/05-kustomize-ci/overlays/dev',
  'labs/05-kustomize-ci/overlays/prod',
];

for (const overlay of overlays) {
  let rendered = '';
  try {
    rendered = execFileSync('kubectl', ['kustomize', overlay], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
  } catch (err) {
    errors.push(`${overlay}: kubectl kustomize failed — ${err.message}`);
    continue;
  }

  const docs = splitDocs(rendered);
  if (docs.length === 0) {
    errors.push(`${overlay}: kubectl kustomize produced 0 documents`);
    continue;
  }

  for (const doc of docs) {
    validateWorkloadDoc(doc, overlay);
  }
}

if (errors.length > 0) {
  console.error('Kubernetes hardening & policy check FAILED:\n');
  for (const e of errors) {
    console.error(`  - ${e}`);
  }
  process.exit(1);
}

console.log(
  `OK: Verified ${checkedWorkloads} workloads, ${checkedHpas} HPAs, and 0 committed Secrets across labs/ and Kustomize overlays (dev, prod).`,
);
