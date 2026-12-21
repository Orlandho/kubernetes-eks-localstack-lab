import { createHmac } from 'node:crypto';

export function anonymizeIpAddress(rawIp: string | undefined, salt: string): string {
  const normalized = (rawIp ?? 'unknown').trim().replace(/^::ffff:/, '') || 'unknown';
  return createHmac('sha256', salt).update(normalized).digest('hex').slice(0, 24);
}
