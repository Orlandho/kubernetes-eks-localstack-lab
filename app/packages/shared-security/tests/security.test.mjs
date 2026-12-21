import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SECURITY_HEADERS,
  SECURITY_TXT_META,
  buildContentSecurityPolicy,
  buildSecurityTxt,
  constantTimeEqual,
  isOriginAllowed,
  isValidCorrelationRef,
  parseAllowedOrigins,
} from '../dist/index.js';

test('SECURITY_HEADERS exposes OWASP baseline headers', () => {
  assert.equal(SECURITY_HEADERS['X-Content-Type-Options'], 'nosniff');
  assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'DENY');
  assert.equal(SECURITY_HEADERS['Referrer-Policy'], 'strict-origin-when-cross-origin');
});

test('buildContentSecurityPolicy locks down framing and objects', () => {
  const csp = buildContentSecurityPolicy({
    connectSrc: ['http://localhost:3000', 'http://localhost:8081'],
  });
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /connect-src 'self' http:\/\/localhost:3000 http:\/\/localhost:8081/);
});

test('parseAllowedOrigins rejects wildcards and malformed URLs', () => {
  const parsed = parseAllowedOrigins('https://kubeatlas.example, *, javascript:alert(1), http://localhost:8080/path');
  assert.deepEqual(parsed, ['https://kubeatlas.example']);
  assert.equal(isOriginAllowed('https://kubeatlas.example', parsed), true);
  assert.equal(isOriginAllowed('https://evil.example', parsed), false);
});

test('buildSecurityTxt produces RFC 9116 document expiring within 365 days', () => {
  const fixedNow = new Date('2026-06-01T12:00:00.000Z');
  const txt = buildSecurityTxt(fixedNow);
  assert.match(txt, new RegExp(`^Contact: ${SECURITY_TXT_META.contact}`, 'm'));
  assert.match(txt, /^Expires: 2027-05-31T12:00:00Z$/m);
  assert.match(txt, /^Canonical: https:\/\/kubeatlas\.example\/\.well-known\/security\.txt$/m);
  assert.match(txt, /^Preferred-Languages: en, es$/m);
});

test('constantTimeEqual and isValidCorrelationRef validate secrets and refs strictly', () => {
  assert.equal(constantTimeEqual('shield-secret-value', 'shield-secret-value'), true);
  assert.equal(constantTimeEqual('shield-secret-value', 'shield-secret-valuf'), false);
  assert.equal(constantTimeEqual('', ''), false);
  assert.equal(isValidCorrelationRef('a1b2c3d4e5f6'), true);
  assert.equal(isValidCorrelationRef('INVALID-REF!'), false);
});
