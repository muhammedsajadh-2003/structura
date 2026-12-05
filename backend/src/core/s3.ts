import crypto from 'node:crypto';

/**
 * Minimal S3-compatible client (AWS Signature V4) with no external dependencies.
 * Works with AWS S3, Cloudflare R2, Backblaze B2, Wasabi, DigitalOcean Spaces and MinIO.
 */
export interface S3Config {
  endpoint?: string;          // e.g. https://<account>.r2.cloudflarestorage.com ; omit for AWS
  region: string;             // 'auto' for R2, e.g. 'ap-south-1' for AWS
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;   // true for MinIO / R2 custom endpoints
}

const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key: crypto.BinaryLike, data: string) => crypto.createHmac('sha256', key).update(data).digest();
// RFC 3986 encoding as required by SigV4
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encPath = (key: string) => key.split('/').map(enc).join('/');
const amzDate = (d: Date) => d.toISOString().replace(/[:-]|\.\d{3}/g, '');

export class S3Client {
  constructor(private cfg: S3Config) {}

  private target(key: string) {
    const region = this.cfg.region === 'auto' ? 'us-east-1' : this.cfg.region;
    const base = this.cfg.endpoint ? new URL(this.cfg.endpoint) : new URL(`https://s3.${region}.amazonaws.com`);
    const pathStyle = this.cfg.forcePathStyle || !!this.cfg.endpoint && /^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(base.hostname);
    const host = pathStyle ? base.host : `${this.cfg.bucket}.${base.host}`;
    const prefix = base.pathname.replace(/\/$/, '');
    const path = `${prefix}${pathStyle ? `/${this.cfg.bucket}` : ''}/${encPath(key)}`;
    return { protocol: base.protocol, host, path, signingRegion: this.cfg.region };
  }

  private signingKey(date: string, region: string) {
    const kDate = hmac(`AWS4${this.cfg.secretAccessKey}`, date);
    return hmac(hmac(hmac(kDate, region), 's3'), 'aws4_request');
  }

  /** Pre-signed GET URL (query-string auth). */
  presignGet(key: string, expiresIn: number, extraQuery: Record<string, string> = {}, now = new Date()) {
    const t = this.target(key);
    const datetime = amzDate(now), date = datetime.slice(0, 8);
    const scope = `${date}/${t.signingRegion}/s3/aws4_request`;
    const q: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${this.cfg.accessKeyId}/${scope}`,
      'X-Amz-Date': datetime, 'X-Amz-Expires': String(expiresIn), 'X-Amz-SignedHeaders': 'host', ...extraQuery,
    };
    const canonicalQuery = Object.keys(q).sort().map((k) => `${enc(k)}=${enc(q[k])}`).join('&');
    const canonical = ['GET', t.path, canonicalQuery, `host:${t.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', datetime, scope, sha256(canonical)].join('\n');
    const signature = crypto.createHmac('sha256', this.signingKey(date, t.signingRegion)).update(toSign).digest('hex');
    return `${t.protocol}//${t.host}${t.path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }

  /** Signed request (header auth). */
  async request(method: 'GET' | 'PUT' | 'DELETE', key: string, body?: Buffer, contentType?: string) {
    const t = this.target(key);
    const now = new Date();
    const datetime = amzDate(now), date = datetime.slice(0, 8);
    const payloadHash = sha256(body ?? '');
    const headers: Record<string, string> = { host: t.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': datetime };
    if (contentType) headers['content-type'] = contentType;
    const names = Object.keys(headers).sort();
    const canonical = [method, t.path, '', names.map((h) => `${h}:${headers[h]}\n`).join(''), names.join(';'), payloadHash].join('\n');
    const scope = `${date}/${t.signingRegion}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', datetime, scope, sha256(canonical)].join('\n');
    const signature = crypto.createHmac('sha256', this.signingKey(date, t.signingRegion)).update(toSign).digest('hex');
    const { host: _host, ...sendHeaders } = headers;
    const res = await fetch(`${t.protocol}//${t.host}${t.path}`, {
      method,
      headers: { ...sendHeaders, authorization: `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` },
      body: body ? new Uint8Array(body) : undefined,
    });
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw new Error(`S3 ${method} ${key} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return res;
  }
}
