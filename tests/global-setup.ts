import { execFileSync } from 'node:child_process';
import pg from 'pg';

/** Runs once before all tests: make sure pulse_test exists and has the latest migrations. */
export default async function setup() {
  const testUrl = new URL(process.env.TEST_DATABASE_URL!);
  const dbName = testUrl.pathname.slice(1);

  // Connect to the maintenance DB ("postgres") to create the test DB if it's missing.
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  adminUrl.search = '';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      dbName,
    ]);
    if (!rowCount) await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
  } finally {
    await admin.end();
  }

  // Apply committed migrations (same path production will use).
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: testUrl.toString() },
    stdio: 'pipe',
  });
}
