export const SECURITY_TXT_PATH = '.well-known/security.txt';

export const SECURITY_TXT_META = {
  contact: 'mailto:security@kubeatlas.example',
  canonical: 'https://kubeatlas.example/.well-known/security.txt',
  policy: 'https://kubeatlas.example/security-policy',
  preferredLanguages: 'en, es',
  validityDays: 364,
} as const;

const MS_PER_DAY = 86_400_000;

export function formatSecurityTxtExpires(now: Date = new Date()): string {
  const expiresAt = new Date(now.getTime() + SECURITY_TXT_META.validityDays * MS_PER_DAY);
  return expiresAt.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function buildSecurityTxt(now: Date = new Date()): string {
  return [
    `Contact: ${SECURITY_TXT_META.contact}`,
    `Expires: ${formatSecurityTxtExpires(now)}`,
    `Preferred-Languages: ${SECURITY_TXT_META.preferredLanguages}`,
    `Canonical: ${SECURITY_TXT_META.canonical}`,
    `Policy: ${SECURITY_TXT_META.policy}`,
    '',
    '# KubeAtlas Ops Card Platform — Responsible Disclosure (RFC 9116)',
    '# Scope: kubeatlas.example web frontend, api.kubeatlas.example REST API,',
    '#        chat.kubeatlas.example Go SSE chat microservice, and edge guard.',
    '# Safe Harbor: Good-faith vulnerability research staying within scope is',
    '# welcome. Do not run DoS, brute-force, or third-party quota exhaustion tests.',
    '',
  ].join('\n');
}
