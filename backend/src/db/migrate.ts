/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { env } from '../config/env';
import { resolveDb } from './connection';

const MIGRATIONS_DIR = path.resolve(__dirname, '../../database/migrations');

export async function runMigrations(connectionString = env.MIGRATION_DATABASE_URL || env.DATABASE_URL, log = true) {
  // Tip for Neon: point MIGRATION_DATABASE_URL at the direct (non -pooler) endpoint.
  const client = new Client({ ...resolveDb(connectionString, { ssl: env.DATABASE_SSL }).config, connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS });
  await client.connect();
  try {
    await client.query(`create table if not exists public.structura_migrations (name text primary key, applied_at timestamptz not null default now())`);
    const applied = new Set((await client.query('select name from public.structura_migrations')).rows.map((r) => r.name));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('insert into public.structura_migrations(name) values ($1)', [file]);
        await client.query('COMMIT');
        if (log) console.log(`✔ applied ${file}`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
      }
    }
    if (log) console.log('Migrations up to date.');
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  runMigrations().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
