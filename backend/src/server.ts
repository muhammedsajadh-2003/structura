/* eslint-disable no-console */
import { createApp } from './app';
import { env } from './config/env';
import { dbProvider, pool } from './db/pool';
import { startJobs } from './jobs';
import { storage } from './core/storage';
import { demoLogoPng } from './core/png';
import { withSystemTx } from './db/pool';

/** Verifies the database is reachable and warns if the connected role would bypass Row-Level Security. */
async function checkDatabase() {
  try {
    const { rows } = await pool.query<{ role: string; super: boolean; bypass: boolean; version: string }>(
      `select current_user as role, rolsuper as super, rolbypassrls as bypass, current_setting('server_version') as version
         from pg_roles where rolname = current_user`,
    );
    const r = rows[0];
    console.log(`Database: ${dbProvider} · PostgreSQL ${r.version} · role "${r.role}"`);
    if (r.super || r.bypass) {
      console.warn(
        `⚠  Role "${r.role}" has ${r.super ? 'SUPERUSER' : 'BYPASSRLS'} — Row-Level Security (tenant isolation) is NOT enforced at the database level.\n` +
        '   Use a dedicated role created with NOBYPASSRLS for DATABASE_URL (see README → "Database role").',
      );
    }
  } catch (e) {
    console.error(`Database check failed: ${(e as Error).message}`);
  }
}

/**
 * Hosts like Render's free tier wipe local files on every restart. The demo companies' generated logos are
 * recreated here if they are missing, so the demo always shows its branding. (Uploaded files need a
 * persistent store: set STORAGE_DRIVER=supabase — see DEPLOYMENT.md.)
 */
async function ensureDemoLogos() {
  try {
    const rows = await withSystemTx((db) => db.query<{ logo_path: string }>(`select logo_path from app.companies where logo_path like '%/logo-demo.png'`));
    for (const { logo_path } of rows.rows) {
      const exists = await storage.get(logo_path).then(() => true, () => false);
      if (!exists) await storage.put(logo_path, demoLogoPng(), 'image/png');
    }
  } catch (e) {
    console.warn(`Demo logo check skipped: ${(e as Error).message}`);
  }
}

const app = createApp();
app.listen(env.PORT, () => {
  console.log(`Structura API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  void checkDatabase().then(ensureDemoLogos);
  startJobs();
});
