export interface AuthClaims {
  readonly sub: string;
  readonly role: 'admin' | 'operator';
}

export type TokenVerificationResult =
  | { readonly kind: 'valid'; readonly claims: AuthClaims; readonly exp: number }
  | { readonly kind: 'invalid'; readonly reason: 'malformed' | 'expired' | 'signature' };

export interface SignedToken {
  readonly token: string;
  readonly expiresInSec: number;
}

export interface TokenService {
  sign(claims: AuthClaims): SignedToken;
  verify(token: string): TokenVerificationResult;
}
