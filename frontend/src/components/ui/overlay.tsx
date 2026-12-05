import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, Field, Textarea } from './primitives';

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = ''; };
  }, [open, onClose]);
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6" data-lenis-prevent>
      <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <div className={cn('relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-card shadow-2xl animate-scale-in sm:rounded-2xl',
        size === 'sm' && 'sm:max-w-md', size === 'md' && 'sm:max-w-xl', size === 'lg' && 'sm:max-w-3xl', size === 'xl' && 'sm:max-w-5xl', size === 'full' && 'sm:max-w-[min(1280px,96vw)]')}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-[12.5px] text-muted">{description}</p>}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-panel/60 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'max-w-2xl' }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  useEscape(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50" data-lenis-prevent>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <aside className={cn('absolute inset-y-0 right-0 flex w-full flex-col border-l border-line bg-card shadow-2xl animate-slide-in', width)}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0"><h2 className="truncate text-[15px] font-semibold">{title}</h2>{subtitle && <div className="mt-0.5 text-[12.5px] text-muted">{subtitle}</div>}</div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-panel/60 px-5 py-3">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

// ───────────── Confirm (promise-based) ─────────────
interface ConfirmOpts { title: string; description?: ReactNode; confirmLabel?: string; tone?: 'danger' | 'primary'; requireReason?: boolean; reasonLabel?: string }
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<{ ok: boolean; reason?: string }>>(async () => ({ ok: false }));

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (r: { ok: boolean; reason?: string }) => void }) | null>(null);
  const [reason, setReason] = useState('');
  const confirm = useCallback((o: ConfirmOpts) => new Promise<{ ok: boolean; reason?: string }>((resolve) => { setReason(''); setState({ ...o, resolve }); }), []);
  const close = (ok: boolean) => { state?.resolve({ ok, reason: reason.trim() || undefined }); setState(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal open={!!state} onClose={() => close(false)} size="sm" title={
        <span className="flex items-center gap-2">{state?.tone === 'danger' && <AlertTriangle className="h-4 w-4 text-bad" />}{state?.title}</span>
      } footer={<>
        <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
        <Button variant={state?.tone === 'danger' ? 'danger' : 'primary'} disabled={state?.requireReason && reason.trim().length < 3} onClick={() => close(true)}>{state?.confirmLabel ?? 'Confirm'}</Button>
      </>}>
        {state?.description && <div className="text-[13px] text-muted">{state.description}</div>}
        {state?.requireReason && (
          <Field label={state.reasonLabel ?? 'Reason'} required className="mt-3"><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Recorded in the audit trail" /></Field>
        )}
      </Modal>
    </ConfirmCtx.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmCtx);

// ───────────── Dropdown menu ─────────────
export function Menu({ trigger, items, align = 'right' }: { trigger: ReactNode; items: Array<{ label: ReactNode; onClick: () => void; icon?: ReactNode; danger?: boolean; hidden?: boolean } | 'divider'>; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <div onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>{trigger}</div>
      {open && (
        <div className={cn('absolute z-40 mt-1.5 min-w-[190px] overflow-hidden rounded-xl border border-line bg-card p-1 shadow-2xl animate-scale-in', align === 'right' ? 'right-0' : 'left-0')}>
          {items.map((it, i) => it === 'divider' ? <div key={i} className="my-1 h-px bg-line" /> : it.hidden ? null : (
            <button key={i} onClick={(e) => { e.stopPropagation(); setOpen(false); it.onClick(); }}
              className={cn('flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] transition-colors hover:bg-elevated', it.danger ? 'text-bad' : 'text-fg')}>
              {it.icon && <span className="text-muted">{it.icon}</span>}{it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
