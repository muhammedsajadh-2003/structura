import { useRef, useState } from 'react';
import { Camera, FileText, ImagePlus, Loader2, UploadCloud, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { bytes } from '@/lib/format';
import { Button } from '@/components/ui/primitives';

/** Downscale photos on the device before upload (saves mobile data on site). */
export async function compressImage(file: File, maxSide = 1600, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/png' || file.size < 350_000) return file;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
  return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
}

export interface Uploaded { id: string; title: string; fileName: string; mimeType: string; sizeBytes: number; kind: string }

/** Multi-file uploader with camera capture, progress and validation (stores via /documents). */
export function FileDrop({ endpoint, meta, onUploaded, accept = 'image/*,application/pdf', photos, label, compact }: {
  endpoint: string; meta: Record<string, string | undefined | null>; onUploaded?: (docs: Uploaded[]) => void; accept?: string; photos?: boolean; label?: string; compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [done, setDone] = useState<Uploaded[]>([]);
  const handle = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = Array.from(list).slice(0, 10);
    const tooBig = files.find((f) => f.size > 15 * 1024 * 1024);
    if (tooBig) return toast.error(`${tooBig.name} exceeds 15 MB`);
    setBusy(true);
    try {
      const fd = new FormData();
      for (const [k, v] of Object.entries(meta)) if (v) fd.append(k, v);
      for (const f of files) fd.append('files', await compressImage(f));
      const r = await api.upload<Uploaded[]>(endpoint, fd);
      setDone((d) => [...d, ...r]);
      onUploaded?.(r);
      toast.success(`${r.length} file${r.length > 1 ? 's' : ''} uploaded`);
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  return (
    <div className="space-y-2">
      <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); handle(e.dataTransfer.files); }}
        className={cn('flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-panel/50 text-center transition-colors', compact ? 'p-4' : 'p-6', drag && 'border-accent bg-accent/5')}>
        {busy ? <Loader2 className="h-6 w-6 animate-spin text-accent" /> : <UploadCloud className="h-6 w-6 text-muted" />}
        <p className="text-[12.5px] text-muted">{label ?? (photos ? 'Drop photos here or' : 'Drop files here or')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" size="sm" icon={<ImagePlus className="h-3.5 w-3.5" />} onClick={() => input.current?.click()}>{photos ? 'Gallery' : 'Browse'}</Button>
          {photos && <Button type="button" size="sm" icon={<Camera className="h-3.5 w-3.5" />} onClick={() => camera.current?.click()}>Camera</Button>}
        </div>
        <input ref={input} type="file" multiple accept={accept} className="hidden" onChange={(e) => handle(e.target.files)} />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => handle(e.target.files)} />
      </div>
      {done.length > 0 && (
        <ul className="space-y-1">
          {done.map((d) => (
            <li key={d.id} className="flex items-center gap-2 rounded-lg bg-elevated px-3 py-1.5 text-[12px]"><FileText className="h-3.5 w-3.5 text-muted" /><span className="truncate">{d.fileName}</span><span className="ml-auto text-subtle">{bytes(d.sizeBytes)}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Client-side transparency check mirrors the server rule (server re-validates). */
async function pngHasTransparency(file: File) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  const w = Math.min(256, bmp.width), h = Math.min(256, bmp.height);
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let t = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 16) t++;
  const corners = [d[3], d[(w - 1) * 4 + 3], d[(h - 1) * w * 4 + 3], d[((h - 1) * w + w - 1) * 4 + 3]].filter((a) => a < 16).length;
  return t / (w * h) >= 0.02 || corners >= 3;
}

export function LogoUploader({ current, onDone }: { current: string | null; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(current);
  const [busy, setBusy] = useState(false);
  const pick = async (f?: File) => {
    if (!f) return;
    if (f.type !== 'image/png' || !/\.png$/i.test(f.name)) return toast.error('Only PNG files are allowed for the logo.');
    if (f.size > 2 * 1024 * 1024) return toast.error('Logo must be 2 MB or smaller.');
    if (!(await pngHasTransparency(f))) return toast.error('This PNG has no transparent background. Remove the background and try again.');
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('logo', f);
      const r = await api.upload<{ logoUrl: string }>('/company/profile/logo', fd);
      setPreview(r.logoUrl); toast.success('Logo updated'); onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  const remove = async () => { await api.del('/company/profile/logo'); setPreview(null); onDone(); toast.success('Logo removed'); };
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="checker grid h-24 w-24 place-items-center overflow-hidden rounded-2xl border border-line">
        {busy ? <Loader2 className="h-5 w-5 animate-spin text-accent" /> : preview ? <img src={preview} alt="Company logo" className="max-h-20 max-w-20 object-contain" /> : <ImagePlus className="h-6 w-6 text-subtle" />}
      </div>
      <div className="space-y-2">
        <p className="text-[12.5px] text-muted">PNG with a transparent (removed) background · max 2 MB.</p>
        <div className="flex gap-2">
          <Button size="sm" variant="primary" onClick={() => input.current?.click()} loading={busy}>Upload PNG</Button>
          {preview && <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={remove}>Remove</Button>}
        </div>
        <input ref={input} type="file" accept="image/png" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      </div>
    </div>
  );
}
