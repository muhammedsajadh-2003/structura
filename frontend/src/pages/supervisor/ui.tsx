/** Shared building blocks for the mobile-first supervisor app. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { drafts, submitOrQueue } from '@/lib/offline';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Select } from '@/components/ui/primitives';

export const n = (v: unknown) => Number(v || 0);

/** Site picker scoped to the supervisor's assignments; auto-selects when only one site is assigned. */
export function SiteSelect({ value, onChange, allowAll, className }: { value: string; onChange: (id: string, site?: any) => void; allowAll?: boolean; className?: string }) {
  const q = useGet<any[]>('/supervisor/sites', undefined, { staleTime: 60_000 });
  const sites = q.data ?? [];
  useEffect(() => { if (!value && !allowAll && sites.length === 1) onChange(sites[0].id, sites[0]); }, [sites, value, allowAll, onChange]);
  return (
    <Select className={cn('h-11 text-[14px]', className)} value={value} onChange={(e) => onChange(e.target.value, sites.find((s) => s.id === e.target.value))}
      placeholder={allowAll ? 'All my sites' : 'Select site'} options={sites.map((s) => ({ value: s.id, label: `${s.name} · ${s.projectName}` }))} />
  );
}

/** Submits online, or queues offline with an idempotency key. Returns true when accepted (sent or queued). */
export function useSubmit() {
  const qc = useQueryClient();
  return async (method: 'POST' | 'PUT', url: string, body: unknown, label: string, success: string) => {
    try {
      const r = await submitOrQueue(method, url, body, label);
      if (r === 'queued') toast.info(`You're offline — "${label}" will sync automatically when you're back online.`);
      else toast.success(success);
      qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/supervisor') });
      return true;
    } catch (e: any) { toast.error(e.message); return false; }
  };
}

/** State that autosaves to the device so long forms survive closing the app or losing signal. */
export function useDraft<T extends Record<string, any>>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => ({ ...initial, ...(drafts.get<T>(key) ?? {}) }));
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } drafts.set(key, value); }, [key, value]);
  return { value, setValue, set: (k: keyof T, v: unknown) => setValue((s) => ({ ...s, [k]: v })), clear: (next?: T) => { drafts.clear(key); setValue(next ?? initial); }, hasDraft: !!drafts.get(key) };
}

/** Large tappable list row used across supervisor screens. */
export function Row({ title, meta, right, onClick, children, accent }: { title: ReactNode; meta?: ReactNode; right?: ReactNode; onClick?: () => void; children?: ReactNode; accent?: 'warn' | 'bad' | 'good' }) {
  return (
    <div role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onClick={onClick} onKeyDown={(e) => { if (onClick && (e.key === 'Enter' || e.key === ' ')) onClick(); }}
      className={cn('card px-4 py-3.5 transition', onClick && 'card-hover cursor-pointer active:scale-[0.99]', accent === 'warn' && 'border-l-2 border-l-warn', accent === 'bad' && 'border-l-2 border-l-bad', accent === 'good' && 'border-l-2 border-l-good')}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1"><div className="truncate text-[14px] font-medium">{title}</div>{meta && <div className="mt-0.5 text-[12px] text-subtle">{meta}</div>}</div>
        {right && <div className="shrink-0 text-right">{right}</div>}
      </div>
      {children}
    </div>
  );
}

export function List({ children, empty, loading }: { children: ReactNode; empty?: boolean; loading?: boolean }) {
  if (loading) return <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 rounded-2xl" />)}</div>;
  if (empty) return <div className="card p-8 text-center text-[13px] text-muted">Nothing here yet.</div>;
  return <div className="space-y-2">{children}</div>;
}

/** Sticky bottom action bar on phones, inline on larger screens. */
export function ActionBar({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-0 z-10 -mx-4 mt-4 flex gap-2 border-t border-line bg-bg/90 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 [&>*]:flex-1 sm:[&>*]:flex-none">{children}</div>;
}
