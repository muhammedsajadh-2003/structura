/* eslint-disable no-console */
import { env } from './config/env';
import { withSystemTx } from './db/pool';
import { runSubscriptionLifecycle } from './services/subscription.service';
import { getPlatformSettings } from './services/settings.service';

/**
 * Lightweight in-process scheduler (single instance). For horizontal scaling,
 * move these to a queue worker (e.g. BullMQ) or Supabase pg_cron.
 */
export function startJobs() {
  const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
    const run = () => fn().catch((e) => console.error(`[job:${name}]`, e.message));
    setTimeout(run, 5_000);
    return setInterval(run, ms);
  };
  every(env.JOBS_INTERVAL_MINUTES * 60_000, 'subscription-lifecycle', () => withSystemTx(runSubscriptionLifecycle));
  every(24 * 60 * 60_000, 'audit-retention', () => withSystemTx(async (db) => {
    const s = await getPlatformSettings(db, true);
    // audit_logs is append-only; only this retention job may purge rows older than the configured retention.
    await db.query(`select set_config('app.audit_purge', 'on', true)`);
    await db.query(`delete from app.audit_logs where created_at < now() - make_interval(days => $1)`, [s.security.auditRetentionDays]);
    await db.query(`delete from app.sessions where expires_at < now() - interval '7 days'`);
    await db.query(`delete from app.idempotency_keys where created_at < now() - interval '30 days'`);
  }));
}
