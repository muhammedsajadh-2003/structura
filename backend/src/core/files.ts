import zlib from 'node:zlib';
import { badRequest } from './errors';

// ───────────── Magic-byte validation (never trust the declared MIME type) ─────────────
const startsWith = (b: Buffer, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);

export function sniffMime(buf: Buffer, declared: string, filename: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46])) return 'application/pdf';
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
    if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    return 'application/zip';
  }
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0])) return ext === 'doc' ? 'application/msword' : 'application/vnd.ms-excel';
  if (startsWith(buf, [0x41, 0x43, 0x31, 0x30])) return 'image/vnd.dwg';
  // text formats: no NUL bytes in the first KB
  const head = buf.subarray(0, 1024);
  if (!head.includes(0)) {
    if (ext === 'csv') return 'text/csv';
    if (ext === 'dxf') return 'application/dxf';
  }
  return declared === 'application/octet-stream' ? 'unknown' : `unverified:${declared}`;
}

export const ALLOWED_MIME = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/vnd.dwg', 'application/dxf', 'text/csv',
]);

export function validateUpload(buf: Buffer, declared: string, filename: string, allowed: Set<string> = ALLOWED_MIME) {
  const mime = sniffMime(buf, declared, filename);
  if (!allowed.has(mime)) throw badRequest(`File type not allowed (${filename}). Allowed: PDF, JPG, PNG, WEBP, Excel, Word, CSV, DWG/DXF drawings.`);
  return mime;
}

export const safeFileName = (name: string) =>
  name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-120) || 'file';

// ───────────── Transparent PNG check for company logos ─────────────
interface PngInfo { width: number; height: number; bitDepth: number; colorType: number; interlace: number; hasTrns: boolean; idat: Buffer[] }

function readPng(buf: Buffer): PngInfo {
  if (!startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) throw badRequest('Logo must be a PNG image');
  let off = 8;
  const info: Partial<PngInfo> = { hasTrns: false, idat: [] };
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      info.width = data.readUInt32BE(0);
      info.height = data.readUInt32BE(4);
      info.bitDepth = data[8];
      info.colorType = data[9];
      info.interlace = data[12];
    } else if (type === 'tRNS') info.hasTrns = true;
    else if (type === 'IDAT') info.idat!.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!info.width || !info.height) throw badRequest('Invalid PNG file');
  return info as PngInfo;
}

/** Decodes 8-bit RGBA/GA non-interlaced PNGs and returns the share of (near) transparent pixels + corner transparency. */
function alphaStats(p: PngInfo) {
  const channels = p.colorType === 6 ? 4 : p.colorType === 4 ? 2 : 0;
  if (!channels || p.bitDepth !== 8 || p.interlace !== 0) return null;
  const raw = zlib.inflateSync(Buffer.concat(p.idat));
  const stride = p.width * channels;
  const out = Buffer.alloc(stride * p.height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < p.height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    prev = cur;
  }
  let transparent = 0;
  const total = p.width * p.height;
  for (let i = channels - 1; i < out.length; i += channels) if (out[i] < 16) transparent++;
  const alphaAt = (x: number, y: number) => out[y * stride + x * channels + channels - 1];
  const corners = [alphaAt(0, 0), alphaAt(p.width - 1, 0), alphaAt(0, p.height - 1), alphaAt(p.width - 1, p.height - 1)].filter((a) => a < 16).length;
  return { transparentShare: transparent / total, corners };
}

/**
 * Company logos must be PNG files with a removed (transparent) background.
 */
export function assertTransparentPng(buf: Buffer) {
  const p = readPng(buf);
  const hasAlpha = p.colorType === 4 || p.colorType === 6 || p.hasTrns;
  if (!hasAlpha) throw badRequest('Logo must have a transparent background. Upload a PNG with the background removed.');
  if (p.width < 32 || p.height < 32) throw badRequest('Logo is too small (minimum 32×32 px)');
  if (p.width > 4096 || p.height > 4096) throw badRequest('Logo is too large (maximum 4096×4096 px)');
  const stats = alphaStats(p);
  if (stats && stats.transparentShare < 0.02 && stats.corners < 3) {
    throw badRequest('This PNG has an alpha channel but no transparent background. Remove the background and upload again.');
  }
  return { width: p.width, height: p.height };
}
