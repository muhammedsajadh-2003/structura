/* eslint-disable no-console */
/**
 * Fast demo setup: loads the pre-built demo snapshot (database/demo/demo-data.sql) in a few large batches
 * instead of running the seed's ~3,700 individual queries. Ideal for remote databases (Supabase, Neon)
 * where every round trip costs 50–200 ms.
 *
 *   npm run db:demo
 *
 * Runs migrations first, then REPLACES all data in the app schema with the demo snapshot, all inside
 * one transaction (if anything fails, nothing changes). The regular `npm run db:seed` is unchanged.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { env } from '../config/env';
import { resolveDb } from './connection';
import { runMigrations } from './migrate';
import { demoLogoPng } from '../core/png';
import { storage } from '../core/storage';

const SNAPSHOT = path.resolve(__dirname, '../../database/demo/demo-data.sql');
const BATCH_BYTES = 1_500_000;

/** Splits the snapshot into statement batches (each INSERT/SELECT ends with ";" at end of line). */
function batches(sql: string): string[] {
  const statements = sql
    .split(/;\s*\n/)
    .map((s) => s.split('\n').filter((l) => !l.startsWith('--')).join('\n').trim())
    .filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const st of statements) {
    if (cur && cur.length + st.length > BATCH_BYTES) { out.push(cur); cur = ''; }
    cur += st + ';\n';
  }
  if (cur) out.push(cur);
  return out;
}

async function main() {
  const t0 = Date.now();
  if (!fs.existsSync(SNAPSHOT)) throw new Error(`Demo snapshot not found at ${SNAPSHOT}`);
  await runMigrations(undefined, true);

  const url = env.MIGRATION_DATABASE_URL || env.DATABASE_URL;
  const client = new Client({ ...resolveDb(url, { ssl: env.DATABASE_SSL }).config, connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`select set_config('app.bypass_rls', 'on', true), set_config('app.inventory_posting', 'on', true),
                               set_config('app.audit_purge', 'on', true), set_config('search_path', 'app,public', true)`);

    // Start from a clean slate so the snapshot's ids never collide with earlier data.
    const { rows: tables } = await client.query<{ t: string }>(
      `select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname = 'app'`);
    if (tables.length) await client.query(`truncate ${tables.map((r) => r.t).join(', ')} restart identity cascade`);

    // Foreign keys are checked at COMMIT while loading (the snapshot contains self-referencing rows),
    // then switched back to their normal immediate behaviour.
    const { rows: fks } = await client.query<{ tbl: string; con: string }>(
      `select format('%I.%I', n.nspname, c.relname) as tbl, format('%I', k.conname) as con
         from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
        where k.contype = 'f' and n.nspname = 'app' and not k.condeferrable`);
    if (fks.length) await client.query(fks.map((f) => `alter table ${f.tbl} alter constraint ${f.con} deferrable initially deferred;`).join('\n'));

    const parts = batches(fs.readFileSync(SNAPSHOT, 'utf8'));
    for (let i = 0; i < parts.length; i++) {
      await client.query(parts[i]);
      process.stdout.write(`\r  loading demo data… ${Math.round(((i + 1) / parts.length) * 100)}%`);
    }
    process.stdout.write('\n');

    await client.query('set constraints all immediate'); // verify every foreign key now
    if (fks.length) await client.query(fks.map((f) => `alter table ${f.tbl} alter constraint ${f.con} not deferrable;`).join('\n'));

    const { rows: logos } = await client.query<{ logo_path: string }>(`select logo_path from app.companies where logo_path like '%logo-demo.png'`);
    const { rows: [c] } = await client.query(`select (select count(*) from app.companies) as companies, (select count(*) from app.users) as users`);
    await client.query('COMMIT');

    for (const l of logos) await storage.put(l.logo_path, demoLogoPng(), 'image/png');
    console.log(`  ✔ demo data loaded: ${c.companies} companies, ${c.users} users`);
    console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s. Log in as owner@skyline.demo / Demo@1234`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
