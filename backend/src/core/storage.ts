import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';
import { hmac, safeEqual } from './crypto';
import { S3Client } from './s3';
import { demoLogoPng } from './png';

/** Private object storage. Files are never public; access is through short-lived signed URLs. */
export interface StorageDriver {
  put(key: string, data: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  signedUrl(key: string, opts: { ttlSeconds?: number; fileName?: string; inline?: boolean }): Promise<string>;
}

const root = path.resolve(process.cwd(), env.STORAGE_DIR);
const safeKey = (key: string) => {
  const p = path.resolve(root, key);
  if (!p.startsWith(root + path.sep)) throw new Error('Invalid storage key');
  return p;
};

export function signFileToken(key: string, exp: number, name: string, inline: boolean) {
  return hmac(env.FILE_SIGNING_SECRET, `${key}|${exp}|${name}|${inline ? 1 : 0}`);
}
export function verifyFileToken(key: string, exp: number, name: string, inline: boolean, sig: string) {
  if (!exp || exp < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(signFileToken(key, exp, name, inline), sig);
}

const local: StorageDriver = {
  async put(key, data) {
    const p = safeKey(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, data);
  },
  get: (key) => fs.readFile(safeKey(key)),
  async remove(key) {
    await fs.rm(safeKey(key), { force: true });
  },
  async signedUrl(key, { ttlSeconds = 300, fileName = path.basename(key), inline = true }) {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const sig = signFileToken(key, exp, fileName, inline);
    const q = new URLSearchParams({ k: key, exp: String(exp), n: fileName, i: inline ? '1' : '0', sig });
    return `/api/files?${q.toString()}`;
  },
};

const supabase: StorageDriver = {
  async put(key, data, mime) {
    const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_BUCKET}/${key}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': mime, 'x-upsert': 'true' },
      body: data,
    });
    if (!r.ok) throw new Error(`Supabase storage upload failed: ${r.status} ${await r.text()}`);
  },
  async get(key) {
    const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_BUCKET}/${key}`, {
      headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
    });
    if (!r.ok) throw new Error(`Supabase storage download failed: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  },
  async remove(key) {
    await fetch(`${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_BUCKET}/${key}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
    });
  },
  async signedUrl(key, { ttlSeconds = 300, fileName, inline = true }) {
    const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/sign/${env.SUPABASE_BUCKET}/${key}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: ttlSeconds }),
    });
    if (!r.ok) throw new Error(`Supabase storage signing failed: ${r.status}`);
    const { signedURL } = (await r.json()) as { signedURL: string };
    const url = `${env.SUPABASE_URL}/storage/v1${signedURL}`;
    return !inline && fileName ? `${url}&download=${encodeURIComponent(fileName)}` : url;
  },
};

/** S3-compatible object storage (AWS S3, Cloudflare R2, Backblaze B2, MinIO…) — pairs with Neon, which has no file storage. */
function s3Driver(): StorageDriver {
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT, region: env.S3_REGION, bucket: env.S3_BUCKET!,
    accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY!, forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
  return {
    async put(key, data, mime) { await client.request('PUT', key, data, mime); },
    async get(key) { return Buffer.from(await (await client.request('GET', key)).arrayBuffer()); },
    async remove(key) { await client.request('DELETE', key); },
    async signedUrl(key, { ttlSeconds = 300, fileName = path.basename(key), inline = true }) {
      const disposition = `${inline ? 'inline' : 'attachment'}; filename="${fileName.replace(/["\\\r\n]/g, '_')}"`;
      return client.presignGet(key, ttlSeconds, { 'response-content-disposition': disposition });
    },
  };
}

const baseStorage: StorageDriver = env.STORAGE_DRIVER === 's3' ? s3Driver() : env.STORAGE_DRIVER === 'supabase' ? supabase : local;

/**
 * The seeded demo logo is generated, not uploaded, so it is recreated on demand if missing — e.g. on hosts with an
 * ephemeral disk (Render) or a storage bucket that was configured after the demo data was loaded.
 */
const DEMO_LOGO = /\/branding\/logo-demo\.png$/;
const verifiedDemoAssets = new Set<string>();
async function ensureDemoAsset(key: string) {
  if (!DEMO_LOGO.test(key) || verifiedDemoAssets.has(key)) return;
  try { await baseStorage.get(key); } catch { await baseStorage.put(key, demoLogoPng(), 'image/png'); }
  verifiedDemoAssets.add(key);
}

export const storage: StorageDriver = {
  put: (key, data, mime) => baseStorage.put(key, data, mime),
  remove: (key) => baseStorage.remove(key),
  async get(key) { await ensureDemoAsset(key); return baseStorage.get(key); },
  async signedUrl(key, opts) { await ensureDemoAsset(key); return baseStorage.signedUrl(key, opts); },
};
