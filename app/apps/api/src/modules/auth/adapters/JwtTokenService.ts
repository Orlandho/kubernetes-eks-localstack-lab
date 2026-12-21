import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type {
  AuthClaims,
  SignedToken,
  TokenService,
  TokenVerificationResult,
} from '../ports/TokenService.js';

const ISSUER = 'kubeatlas-api';
const AUDIENCE = 'kubeatlas-ops';

const claimsPayloadSchema = z.object({
  sub: z.string().min(1),
  role: z.enum(['admin', 'operator']),
  exp: z.number().int(),
});

function parseExpiresInSeconds(spec: string): number {
  const match = /^(\d+)([smhd])$/.exec(spec.trim());
  if (!match) {
    return 900;
  }
  const amount = Number.parseInt(match[1] ?? '15', 10);
  const unit = match[2];
  switch (unit) {
    case 's':
      return amount;
    case 'm':
      return amount * 60;
    case 'h':
      return amount * 3600;
    case 'd':
      return amount * 86400;
    default:
      return 900;
  }
}

export class JwtTokenService implements TokenService {
  private readonly secret: string;
  private readonly expiresInSec: number;

  public constructor(secret: string, expiresInSpec = '15m') {
    if (secret.length < 32) {
      throw new Error('JwtTokenService requires a secret of at least 32 characters');
    }
    this.secret = secret;
    this.expiresInSec = parseExpiresInSeconds(expiresInSpec);
  }

  public sign(claims: AuthClaims): SignedToken {
    const token = jwt.sign(
      { sub: claims.sub, role: claims.role },
      this.secret,
      {
        algorithm: 'HS256',
        expiresIn: this.expiresInSec,
        issuer: ISSUER,
        audience: AUDIENCE,
      },
    );

    return {
      token,
      expiresInSec: this.expiresInSec,
    };
  }

  public verify(token: string): TokenVerificationResult {
    try {
      const decoded = jwt.verify(token, this.secret, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      const parsed = claimsPayloadSchema.safeParse(decoded);
      if (!parsed.success) {
        return { kind: 'invalid', reason: 'malformed' };
      }
      return {
        kind: 'valid',
        claims: { sub: parsed.data.sub, role: parsed.data.role },
        exp: parsed.data.exp,
      };
    } catch (err: unknown) {
      if (err instanceof jwt.TokenExpiredError) {
        return { kind: 'invalid', reason: 'expired' };
      }
      if (err instanceof jwt.JsonWebTokenError) {
        return { kind: 'invalid', reason: 'signature' };
      }
      return { kind: 'invalid', reason: 'malformed' };
    }
  }
}
