import { z } from 'zod';
import { parseAllowedOrigins } from '@kubeatlas/shared-security';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  TRUST_PROXY: z.string().optional(),
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  MONGODB_URI: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default('15m'),
  IP_HMAC_SALT: z.string().optional(),
  ADMIN_USERNAME: z.string().min(2).max(64).default('atlas-ops'),
  ADMIN_PASSWORD_HASH: z.string().optional(),
  ADMIN_DEMO_PASSWORD: z.string().optional(),
  POD_NAME: z.string().default('kubeatlas-api-local'),
  POD_NAMESPACE: z.string().default('kubeatlas-local'),
  NODE_NAME: z.string().default('local-node'),
});

export interface ApiConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly port: number;
  readonly trustProxy: boolean | number;
  readonly allowedOrigins: readonly string[];
  readonly mongodbUri: string | null;
  readonly jwtSecret: string;
  readonly jwtExpiresIn: string;
  readonly ipHmacSalt: string;
  readonly adminUsername: string;
  readonly adminPasswordHash: string | null;
  readonly adminDemoPassword: string;
  readonly podName: string;
  readonly podNamespace: string;
  readonly nodeName: string;
}

function parseTrustProxy(raw: string | undefined): boolean | number {
  if (!raw || raw.trim() === '' || raw.trim().toLowerCase() === 'false') {
    return false;
  }
  if (raw.trim().toLowerCase() === 'true') {
    return true;
  }
  const hops = Number.parseInt(raw.trim(), 10);
  return Number.isInteger(hops) && hops >= 0 ? hops : false;
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = envSchema.parse(env);

  const rawJwtSecret = parsed.JWT_SECRET?.trim() ?? '';
  if (parsed.NODE_ENV === 'production' && rawJwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }

  const jwtSecret =
    rawJwtSecret.length >= 32
      ? rawJwtSecret
      : 'kubeatlas-dev-only-jwt-secret-change-in-production-32bytes';

  const rawSalt = parsed.IP_HMAC_SALT?.trim() ?? '';
  if (parsed.NODE_ENV === 'production' && rawSalt.length < 16) {
    throw new Error('IP_HMAC_SALT must be at least 16 characters in production');
  }
  const ipHmacSalt =
    rawSalt.length >= 16 ? rawSalt : 'kubeatlas-dev-ip-anonymization-salt';

  const mongodbUri =
    parsed.MONGODB_URI && parsed.MONGODB_URI.trim().length > 0
      ? parsed.MONGODB_URI.trim()
      : null;

  const adminPasswordHash =
    parsed.ADMIN_PASSWORD_HASH && parsed.ADMIN_PASSWORD_HASH.trim().length > 0
      ? parsed.ADMIN_PASSWORD_HASH.trim()
      : null;

  const adminDemoPassword =
    parsed.ADMIN_DEMO_PASSWORD && parsed.ADMIN_DEMO_PASSWORD.trim().length >= 8
      ? parsed.ADMIN_DEMO_PASSWORD.trim()
      : 'KubeAtlas!2026';

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    trustProxy: parseTrustProxy(parsed.TRUST_PROXY),
    allowedOrigins: parseAllowedOrigins(parsed.CORS_ALLOWED_ORIGINS),
    mongodbUri,
    jwtSecret,
    jwtExpiresIn: parsed.JWT_EXPIRES_IN,
    ipHmacSalt,
    adminUsername: parsed.ADMIN_USERNAME,
    adminPasswordHash,
    adminDemoPassword,
    podName: parsed.POD_NAME,
    podNamespace: parsed.POD_NAMESPACE,
    nodeName: parsed.NODE_NAME,
  };
}
