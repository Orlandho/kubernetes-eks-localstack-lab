import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { PasswordHasher } from '../ports/PasswordHasher.js';

const DEFAULT_COST = 16_384;
const DEFAULT_BLOCK_SIZE = 8;
const DEFAULT_PARALLELISM = 1;
const DEFAULT_KEYLEN = 64;
const SALT_BYTES = 16;

function deriveScryptKey(
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export class ScryptPasswordHasher implements PasswordHasher {
  public async hash(plainPassword: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    const derived = await deriveScryptKey(plainPassword, salt, DEFAULT_KEYLEN, {
      N: DEFAULT_COST,
      r: DEFAULT_BLOCK_SIZE,
      p: DEFAULT_PARALLELISM,
    });
    return [
      'scrypt',
      String(DEFAULT_COST),
      String(DEFAULT_BLOCK_SIZE),
      String(DEFAULT_PARALLELISM),
      salt.toString('hex'),
      derived.toString('hex'),
    ].join('$');
  }

  public async verify(plainPassword: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') {
      return false;
    }

    const cost = Number.parseInt(parts[1] ?? '', 10);
    const blockSize = Number.parseInt(parts[2] ?? '', 10);
    const parallelism = Number.parseInt(parts[3] ?? '', 10);
    const saltHex = parts[4] ?? '';
    const keyHex = parts[5] ?? '';

    if (
      !Number.isInteger(cost) ||
      !Number.isInteger(blockSize) ||
      !Number.isInteger(parallelism) ||
      cost < 1024 ||
      saltHex.length < 16 ||
      keyHex.length < 64
    ) {
      return false;
    }

    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(keyHex, 'hex');
    if (salt.length === 0 || expected.length === 0) {
      return false;
    }

    const actual = await deriveScryptKey(plainPassword, salt, expected.length, {
      N: cost,
      r: blockSize,
      p: parallelism,
    });

    if (actual.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(actual, expected);
  }
}
