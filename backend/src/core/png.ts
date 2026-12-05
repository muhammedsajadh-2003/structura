import zlib from 'node:zlib';

type Pixel = [number, number, number, number];

/** Minimal RGBA PNG encoder (no dependencies) — used for demo branding assets and tests. */
export function encodePng(w: number, h: number, pixel: (x: number, y: number) => Pixel): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * (w * 4 + 1) + 1 + x * 4);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Demo company mark on a transparent background: three ascending tower blocks
 * in a purple gradient with anti-aliased rounded corners.
 */
export function demoLogoPng(size = 256, from: [number, number, number] = [152, 135, 239], to: [number, number, number] = [106, 76, 226]): Buffer {
  const towers = [
    { x0: 0.16, x1: 0.38, top: 0.48 },
    { x0: 0.40, x1: 0.62, top: 0.18 },
    { x0: 0.64, x1: 0.86, top: 0.34 },
  ];
  const bottom = 0.86, r = 0.05;
  const inside = (u: number, v: number) => towers.some((t) => {
    if (u < t.x0 || u > t.x1 || v < t.top || v > bottom) return false;
    const cx = u < t.x0 + r ? t.x0 + r : u > t.x1 - r ? t.x1 - r : u;
    const cy = v < t.top + r ? t.top + r : v > bottom - r ? bottom - r : v;
    const inCorner = (cx !== u || cy !== v) && Math.hypot(u - cx, v - cy) > r;
    if (inCorner) return false;
    // windows: small transparent cut-outs
    const wx = ((u - t.x0) / (t.x1 - t.x0)) * 3, wy = (v - t.top) / 0.07;
    const inWin = v > t.top + 0.07 && v < bottom - 0.1 && wx % 1 > 0.3 && wx % 1 < 0.7 && Math.floor(wx) === 1 && wy % 1 > 0.35 && wy % 1 < 0.75;
    return !inWin;
  });
  const ss = 3;
  return encodePng(size, size, (x, y) => {
    let hit = 0;
    for (let i = 0; i < ss; i++) for (let j = 0; j < ss; j++) if (inside((x + (i + 0.5) / ss) / size, (y + (j + 0.5) / ss) / size)) hit++;
    const a = Math.round((hit / (ss * ss)) * 255);
    const k = y / size;
    return [Math.round(from[0] + (to[0] - from[0]) * k), Math.round(from[1] + (to[1] - from[1]) * k), Math.round(from[2] + (to[2] - from[2]) * k), a];
  });
}
