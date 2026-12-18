import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z
    .string()
    .min(1)
    .transform((v) => v.split(',').map((o) => o.trim())),
  DATABASE_URL: z.string().url().startsWith('postgres'),
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('pulse'),
  JWT_AUDIENCE: z.string().min(1).default('pulse-clients'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  SOCKET_PING_INTERVAL_MS: z.coerce.number().int().positive().default(25_000),
  SOCKET_PING_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  SOCKET_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  SOCKET_MAX_PAYLOAD_BYTES: z.coerce.number().int().positive().default(100_000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

const parsed = envSchema.safeParse({
  ...process.env,
  CORS_ORIGIN:
    process.env.CORS_ORIGIN ??
    (process.env.NODE_ENV === 'test' ? 'http://localhost:3000' : undefined),
});

if (!parsed.success) {
  // Fail fast: invalid config must never let the server start.
  console.error('Invalid environment configuration:', z.flattenError(parsed.error).fieldErrors);
  process.exit(1);
}

export const config = {
  env: parsed.data.NODE_ENV,
  port: parsed.data.PORT,
  corsOrigins: parsed.data.CORS_ORIGIN,
  databaseUrl: parsed.data.DATABASE_URL,
  socket: {
    pingIntervalMs: parsed.data.SOCKET_PING_INTERVAL_MS,
    pingTimeoutMs: parsed.data.SOCKET_PING_TIMEOUT_MS,
    connectTimeoutMs: parsed.data.SOCKET_CONNECT_TIMEOUT_MS,
    maxPayloadBytes: parsed.data.SOCKET_MAX_PAYLOAD_BYTES,
  },
  auth: {
    jwtSecret: parsed.data.JWT_ACCESS_SECRET,
    issuer: parsed.data.JWT_ISSUER,
    audience: parsed.data.JWT_AUDIENCE,
    accessTtlSeconds: parsed.data.ACCESS_TOKEN_TTL_SECONDS,
    refreshTtlDays: parsed.data.REFRESH_TOKEN_TTL_DAYS,
    bcryptRounds: parsed.data.BCRYPT_ROUNDS,
    rateLimitMax: parsed.data.AUTH_RATE_LIMIT_MAX,
  },
  logLevel: parsed.data.LOG_LEVEL,
  isProduction: parsed.data.NODE_ENV === 'production',
} as const;
