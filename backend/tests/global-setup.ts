import { execSync } from 'node:child_process';
import path from 'node:path';
import { Client } from 'pg';
import { resolveDb } from '../src/db/connection';

/** Recreates the test schema and seeds demo tenants before the suite runs. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://structura:structura@localhost:5432/structura_test';
  const c = new Client(resolveDb(url).config);
  await c.connect();
  await c.query('drop schema if exists app cascade; drop table if exists public.structura_migrations;');
  await c.end();
  execSync('npx tsx src/db/seed.ts', {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: url, NODE_ENV: 'test', SEED_DEMO_DATA: 'true' },
    stdio: 'ignore',
  });
}
