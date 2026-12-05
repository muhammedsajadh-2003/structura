import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  // Number of reverse proxies in front of the API (Render = 1; Vercel rewrite → Render = 2). Used for client IPs in rate limits and audit logs.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(1),
  APP_URL: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: z.string().optional().transform((v) => v === 'true'),
  MIGRATION_DATABASE_URL: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().int().positive().optional(),
  DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  JOBS_INTERVAL_MINUTES: z.coerce.number().positive().default(5),
  COOKIE_SECURE: z.string().optional().transform((v) => v === 'true'),
  FILE_SIGNING_SECRET: z.string().min(16).default('dev-file-signing-secret-please-change'),
  DUMMY_GATEWAY_SECRET: z.string().min(16).default('dev-dummy-gateway-secret-please-change'),
  MFA_ENCRYPTION_KEY: z.string().min(16).default('dev-mfa-encryption-key-please-change'),
  STORAGE_DRIVER: z.enum(['local', 'supabase', 's3']).default('local'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.string().optional().transform((v) => v === 'true'),
  STORAGE_DIR: z.string().default('./storage'),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_BUCKET: z.string().default('structura-private'),
  SAAS_OWNER_EMAIL: z.string().email().default('owner@structura.app'),
  SAAS_OWNER_PASSWORD: z.string().min(8).default('Structura@2026'),
  SEED_DEMO_DATA: z.string().optional().transform((v) => v !== 'false'),
});

/**
 * Supabase convenience (additive — other setups are unaffected):
 *  - `DIRECT_URL` (Supabase/Prisma naming) is accepted as the migration URL when MIGRATION_DATABASE_URL is not set.
 *  - `DB_PASSWORD` replaces the literal `[YOUR-PASSWORD]` placeholder in the database URLs, URL-encoded,
 *    so passwords containing @ : / # ? % etc. work without manual encoding.
 */
function prepareDatabaseEnv(raw: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const e = { ...raw };
  if (!e.MIGRATION_DATABASE_URL && e.DIRECT_URL) e.MIGRATION_DATABASE_URL = e.DIRECT_URL;
  const pw = e.DB_PASSWORD;
  if (pw) {
    for (const k of ['DATABASE_URL', 'MIGRATION_DATABASE_URL'] as const) {
      if (e[k]?.includes('[YOUR-PASSWORD]')) e[k] = e[k]!.split('[YOUR-PASSWORD]').join(encodeURIComponent(pw));
    }
  }
  for (const k of ['DATABASE_URL', 'MIGRATION_DATABASE_URL'] as const) {
    if (e[k]?.includes('[YOUR-PASSWORD]')) {
      // eslint-disable-next-line no-console
      console.error(`${k} still contains [YOUR-PASSWORD] — set DB_PASSWORD in apps/api/.env (or put the password in the URL).`);
      process.exit(1);
    }
  }
  return e;
}

const parsed = schema.safeParse(prepareDatabaseEnv(process.env));
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

if (parsed.data.STORAGE_DRIVER === 's3' && !(parsed.data.S3_BUCKET && parsed.data.S3_ACCESS_KEY_ID && parsed.data.S3_SECRET_ACCESS_KEY)) {
  // eslint-disable-next-line no-console
  console.error('STORAGE_DRIVER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY');
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
