import type { ClientConfig } from 'pg';

/**
 * Builds a node-postgres config from a connection URL, with first-class support for Neon
 * (https://neon.tech) and the Supabase poolers, while keeping local PostgreSQL behaviour unchanged.
 *
 * Neon specifics handled here:
 *  - TLS is mandatory → enabled automatically with full certificate verification
 *    (Neon uses publicly trusted certificates).
 *  - `sslmode` / `channel_binding` URL parameters are translated explicitly instead of relying on
 *    driver-version-dependent parsing (`channel_binding=require` → SCRAM-SHA-256-PLUS).
 *  - The pooled endpoint (`-pooler` host) runs PgBouncer in transaction mode, which rejects the
 *    `options` startup parameter. We therefore never send it to Neon; the API sets `search_path`
 *    with `set_config(..., true)` inside every transaction (see withTx), which is pooler-safe.
 */
export interface DbTarget {
  config: ClientConfig;
  provider: 'neon' | 'supabase' | 'postgres';
  pooled: boolean;
}

export function isNeonUrl(url: string) {
  try { return /\.neon\.tech$/i.test(new URL(url).hostname); } catch { return false; }
}

export function resolveDb(url: string, opts: { ssl?: boolean; searchPath?: string } = {}): DbTarget {
  let parsed: URL | null = null;
  try { parsed = new URL(url); } catch { /* non-URL (e.g. key=value) strings are passed through untouched */ }
  if (!parsed) return { config: { connectionString: url, ssl: opts.ssl ? { rejectUnauthorized: false } : undefined }, provider: 'postgres', pooled: false };

  const host = parsed.hostname.toLowerCase();
  const provider: DbTarget['provider'] = host.endsWith('.neon.tech') ? 'neon' : host.includes('supabase.') ? 'supabase' : 'postgres';
  const pooled = provider === 'neon' ? host.includes('-pooler.') : host.includes('pooler.');

  const sslmode = parsed.searchParams.get('sslmode');
  const channelBinding = parsed.searchParams.get('channel_binding');
  for (const p of ['sslmode', 'channel_binding', 'sslrootcert', 'options']) parsed.searchParams.delete(p);

  if (provider === 'neon') {
    return {
      provider, pooled,
      config: {
        connectionString: parsed.toString(),
        ssl: { rejectUnauthorized: true, servername: parsed.hostname },
        enableChannelBinding: channelBinding === 'require' || channelBinding === 'prefer',
      } as ClientConfig,
    };
  }

  if (provider === 'supabase') {
    // Supabase pooler (Supavisor): TLS is required; its certificate is signed by Supabase's own CA, so we
    // encrypt without CA verification unless sslmode=verify-full is requested. Prisma-only URL parameters are
    // removed. The transaction pooler (port 6543) does not keep session state, so no startup `options` are sent —
    // withTx sets search_path and the tenant context with set_config(..., true) inside every transaction.
    for (const p of ['pgbouncer', 'connection_limit', 'pool_timeout', 'schema', 'statement_cache_size']) parsed.searchParams.delete(p);
    const transactionPooler = pooled && parsed.port === '6543';
    return {
      provider, pooled,
      config: {
        connectionString: parsed.toString(),
        ssl: sslmode === 'disable' ? undefined : { rejectUnauthorized: sslmode === 'verify-full' },
        ...(opts.searchPath && !transactionPooler ? { options: `-c search_path=${opts.searchPath}` } : {}),
      },
    };
  }

  // Existing behaviour for local PostgreSQL.
  const wantSsl = opts.ssl || (!!sslmode && sslmode !== 'disable');
  const ssl = wantSsl ? (sslmode === 'verify-full' ? { rejectUnauthorized: true } : { rejectUnauthorized: false }) : undefined;
  return {
    provider, pooled,
    config: { connectionString: parsed.toString(), ssl, ...(opts.searchPath ? { options: `-c search_path=${opts.searchPath}` } : {}) },
  };
}

/** Errors that mean "this connection is gone" (e.g. Neon suspended the compute) and are safe to retry before any work ran. */
export function isTransientConnectionError(e: unknown) {
  const err = e as { code?: string; message?: string };
  return ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', '57P01', '57P02', '57P03', '08000', '08003', '08006'].includes(err?.code ?? '')
    || /Connection terminated|terminating connection|Client has encountered a connection error|timeout exceeded when trying to connect/i.test(err?.message ?? '');
}
