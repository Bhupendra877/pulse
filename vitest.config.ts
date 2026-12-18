import 'dotenv/config';
import { defineConfig } from 'vitest/config';

// Tests run against a SEPARATE database (pulse_test) so they never touch dev data.
function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('Set DATABASE_URL (or TEST_DATABASE_URL) to run the tests');
  const url = new URL(base);
  url.pathname = '/pulse_test';
  return url.toString();
}

const databaseUrl = testDatabaseUrl();
process.env.TEST_DATABASE_URL = databaseUrl;

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    // All files share one test DB and truncate tables, so run files one at a time.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-test-secret',
      JWT_ISSUER: 'pulse',
      JWT_AUDIENCE: 'pulse-clients',
      BCRYPT_ROUNDS: '4', // fast hashing in tests
      AUTH_RATE_LIMIT_MAX: '1000',
    },
  },
});
