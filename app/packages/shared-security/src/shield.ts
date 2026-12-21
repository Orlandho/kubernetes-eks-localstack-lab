export const EDGE_SHIELD_HEADER = 'x-kubeatlas-edge-shield';
export const CORRELATION_HEADER = 'x-kubeatlas-ref';

const textEncoder = new TextEncoder();

export function constantTimeEqual(expected: string, provided: string): boolean {
  const expectedBytes = textEncoder.encode(expected);
  const providedBytes = textEncoder.encode(provided);

  const maxLength = Math.max(expectedBytes.length, providedBytes.length);
  let diff = expectedBytes.length ^ providedBytes.length;

  for (let i = 0; i < maxLength; i += 1) {
    const a = expectedBytes[i] ?? 0;
    const b = providedBytes[i] ?? 0;
    diff |= a ^ b;
  }

  return diff === 0 && expectedBytes.length > 0;
}

export function isValidCorrelationRef(candidate: string | undefined): boolean {
  if (!candidate) {
    return false;
  }
  return /^[0-9a-f]{12}$/.test(candidate);
}
