import { constantTimeEqual } from '@kubeatlas/shared-security';
import type { PasswordHasher } from './ports/PasswordHasher.js';
import type { AuthClaims, TokenService } from './ports/TokenService.js';

export type AuthLoginResult =
  | {
      readonly kind: 'authenticated';
      readonly accessToken: string;
      readonly tokenType: 'Bearer';
      readonly expiresInSec: number;
      readonly principal: AuthClaims;
    }
  | { readonly kind: 'rejected'; readonly reason: 'INVALID_CREDENTIALS' };

export interface AuthServiceOptions {
  readonly adminUsername: string;
  readonly adminPasswordHash: string;
  readonly dummyPasswordHash: string;
  readonly hasher: PasswordHasher;
  readonly tokens: TokenService;
}

export class AuthService {
  private readonly adminUsername: string;
  private readonly adminPasswordHash: string;
  private readonly dummyPasswordHash: string;
  private readonly hasher: PasswordHasher;
  private readonly tokens: TokenService;

  public constructor(options: AuthServiceOptions) {
    this.adminUsername = options.adminUsername;
    this.adminPasswordHash = options.adminPasswordHash;
    this.dummyPasswordHash = options.dummyPasswordHash;
    this.hasher = options.hasher;
    this.tokens = options.tokens;
  }

  public async authenticate(username: string, password: string): Promise<AuthLoginResult> {
    const userMatches = constantTimeEqual(this.adminUsername, username);
    // Always execute scrypt verification to prevent username timing enumeration.
    const targetHash = userMatches ? this.adminPasswordHash : this.dummyPasswordHash;
    const passwordValid = await this.hasher.verify(password, targetHash);

    if (!userMatches || !passwordValid) {
      return { kind: 'rejected', reason: 'INVALID_CREDENTIALS' };
    }

    const principal: AuthClaims = { sub: this.adminUsername, role: 'admin' };
    const signed = this.tokens.sign(principal);

    return {
      kind: 'authenticated',
      accessToken: signed.token,
      tokenType: 'Bearer',
      expiresInSec: signed.expiresInSec,
      principal,
    };
  }
}
