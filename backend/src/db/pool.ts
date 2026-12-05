import { Pool, PoolClient, types } from 'pg';
import { env } from '../config/env';
import { isTransientConnectionError, resolveDb } from './connection';

// numeric → JS number (amounts are ≤ 1e12 with 2–4 decimals; ledger math stays in SQL numeric)
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
// int8 (counts) → number
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));
// date → 'YYYY-MM-DD' string (avoid timezone shifts)
types.setTypeParser(1082, (v) => v);

const target = resolveDb(env.DATABASE_URL, { ssl: env.DATABASE_SSL, searchPath: 'app,public' });
export const dbProvider = target.provider;

export const pool = new Pool({
  ...target.config,
  // Neon: keep the pool modest on the direct endpoint; the pooled endpoint (PgBouncer) multiplexes for us.
  // Supabase: stay well inside the free-tier pooler client limit.
  max: env.DB_POOL_MAX ?? ((target.provider === 'neon' && !target.pooled) || target.provider === 'supabase' ? 10 : 20),
  // Neon suspends idle computes; release idle clients before the server closes them.
  idleTimeoutMillis: target.provider === 'neon' ? 10_000 : 30_000,
  // Allow time for a Neon compute to cold-start (typically < 1s, occasionally a few seconds).
  connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS,
  keepAlive: true,
});

// An idle client can be closed by the server at any time (Neon autosuspend, network blips).
// Without this handler node-postgres re-emits the error on the pool and crashes the process.
pool.on('error', (err) => {
  // eslint-disable-next-line no-console
  console.warn(`[db] idle connection closed: ${err.message}`);
});

/** Checks out a client and opens a transaction, retrying once if the connection was dead (nothing has run yet, so it is safe). */
async function begin(): Promise<PoolClient> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      return client;
    } catch (err) {
      client.release(err as Error); // discard the broken client
      if (attempt >= 3 || !isTransientConnectionError(err)) throw err;
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
}

export type Db = PoolClient;

export interface TxScope {
  companyId?: string | null;
  bypassRls?: boolean;
}

/**
 * Runs fn inside a transaction with tenant context applied for Row-Level Security.
 * The company id always comes from the authenticated session — never from the client.
 */
export async function withTx<T>(scope: TxScope, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await begin();
  let broken: Error | undefined;
  try {
    await client.query(
      `select set_config('app.company_id', $1, true), set_config('app.bypass_rls', $2, true), set_config('search_path', 'app,public', true)`,
      [scope.companyId ?? '', scope.bypassRls ? 'on' : 'off'],
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch((e: Error) => { broken = e; });
    throw err;
  } finally {
    client.release(broken);
  }
}

/** System-level work (migrations, schedulers, public registration). */
export const withSystemTx = <T>(fn: (db: Db) => Promise<T>) => withTx({ bypassRls: true }, fn);
