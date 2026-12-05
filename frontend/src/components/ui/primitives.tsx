import { forwardRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Loader2, Inbox, Lock, TrendingDown, TrendingUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import { humanize, initials } from '@/lib/format';
import { useReveal } from '@/hooks/useUi';

// ───────────── Button ─────────────
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'outline';
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' | 'icon'; loading?: boolean; icon?: ReactNode }>(
  ({ className, variant = 'secondary', size = 'md', loading, icon, children, disabled, ...p }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl font-medium transition-all duration-200 active:scale-[.97] disabled:pointer-events-none disabled:opacity-50',
        size === 'sm' && 'h-8 px-3 text-[12.5px]', size === 'md' && 'h-9 px-4 text-[13px]', size === 'lg' && 'h-11 px-5 text-sm', size === 'icon' && 'h-9 w-9',
        variant === 'primary' && 'gradient-accent text-white shadow-[0_6px_20px_-6px_rgb(var(--accent)/0.65)] hover:brightness-110 hover:shadow-[0_8px_26px_-6px_rgb(var(--accent)/0.8)]',
        variant === 'secondary' && 'border border-line bg-elevated text-fg hover:border-subtle/50 hover:bg-card',
        variant === 'outline' && 'border border-line text-fg hover:bg-elevated',
        variant === 'ghost' && 'text-muted hover:bg-elevated hover:text-fg',
        variant === 'danger' && 'bg-bad/90 text-white hover:bg-bad',
        variant === 'success' && 'bg-good/90 text-black hover:bg-good',
        className,
      )}
      {...p}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  ),
);
Button.displayName = 'Button';

// ───────────── Form controls ─────────────
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} className={cn('input', className)} {...p} />);
Input.displayName = 'Input';
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn('input h-auto min-h-[84px] py-2 leading-relaxed', className)} {...p} />
));
Textarea.displayName = 'Textarea';
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { placeholder?: string; options: Array<{ value: string; label: string } | string> }>(
  ({ className, options, placeholder, ...p }, ref) => (
    <select ref={ref} className={cn('input cursor-pointer appearance-none bg-[length:16px] bg-[right_10px_center] bg-no-repeat pr-8', className)}
      style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")` }} {...p}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{humanize(o)}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  ),
);
Select.displayName = 'Select';

export function Field({ label, error, hint, required, children, className }: { label?: string; error?: string; hint?: string; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      {label && <span className="text-[12px] font-medium text-muted">{label}{required && <span className="ml-0.5 text-bad">*</span>}</span>}
      {children}
      {error ? <span className="text-[11.5px] text-bad">{error}</span> : hint ? <span className="text-[11.5px] text-subtle">{hint}</span> : null}
    </label>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="inline-flex items-center gap-2.5 text-[13px] text-fg">
      <span className={cn('relative h-5 w-9 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line')}>
        <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
      </span>
      {label}
    </button>
  );
}

// ───────────── Surfaces ─────────────
export function Card({ className, children, hover, reveal = true, delay = 0, ...p }: { className?: string; children: ReactNode; hover?: boolean; reveal?: boolean; delay?: number } & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useReveal<HTMLDivElement>(delay);
  return <div ref={reveal ? ref : undefined} className={cn('card', reveal && 'reveal', hover && 'card-hover', className)} {...p}>{children}</div>;
}
export function CardHeader({ title, subtitle, action, icon }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-4">
      <div className="flex items-center gap-2.5">
        {icon && <span className="text-muted">{icon}</span>}
        <div>
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-fg/90">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[12px] text-subtle">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

// ───────────── Status & badges ─────────────
const TONES = {
  good: 'bg-good/12 text-good ring-good/25', warn: 'bg-warn/12 text-warn ring-warn/25', bad: 'bg-bad/12 text-bad ring-bad/25',
  info: 'bg-info/12 text-info ring-info/25', accent: 'bg-accent/12 text-accent-2 ring-accent/30', neutral: 'bg-elevated text-muted ring-line',
} as const;
export type Tone = keyof typeof TONES;
export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset', TONES[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}
const STATUS_TONE: Record<string, Tone> = {
  ACTIVE: 'good', APPROVED: 'good', PAID: 'good', COMPLETED: 'good', RECEIVED: 'good', SUCCESS: 'good', RESOLVED: 'good', FINALIZED: 'good', POSTED: 'good', PRESENT: 'good', PUBLISHED: 'good', SELECTED: 'good', CLOSED: 'neutral', ISSUED: 'info',
  TRIAL: 'accent', PLANNING: 'accent', SUBMITTED: 'info', PENDING_REVIEW: 'warn', PENDING: 'warn', UNDER_REVIEW: 'info', IN_PROGRESS: 'info', PROCESSING: 'info', DISPATCHED: 'info', CALCULATED: 'info', OPEN: 'warn',
  PARTIALLY_APPROVED: 'warn', PARTIALLY_PAID: 'warn', PARTIALLY_RECEIVED: 'warn', PAST_DUE: 'warn', ON_HOLD: 'warn', HALF_DAY: 'warn', UNPAID: 'warn', DRAFT: 'neutral', NOT_STARTED: 'neutral', WAITING_FOR_RESPONSE: 'warn',
  ACTION_REQUIRED: 'warn', CORRECTION_REQUESTED: 'warn', MODIFICATION_REQUESTED: 'warn', REVIEWED: 'info', LEAVE: 'neutral',
  REJECTED: 'bad', CANCELLED: 'bad', EXPIRED: 'bad', SUSPENDED: 'bad', FAILED: 'bad', BLOCKED: 'bad', DELAYED: 'bad', OVERDUE: 'bad', REVERSED: 'bad', ABSENT: 'bad', INACTIVE: 'neutral', ARCHIVED: 'neutral', REFUNDED: 'neutral',
  CRITICAL: 'bad', HIGH: 'warn', MEDIUM: 'info', LOW: 'neutral', SUPERSEDED: 'neutral',
};
export function StatusBadge({ status, label }: { status?: string | null; label?: string }) {
  if (!status) return <span className="text-subtle">—</span>;
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'} dot>{label ?? humanize(status)}</Badge>;
}

// ───────────── Feedback ─────────────
export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cn('h-5 w-5 animate-spin text-muted', className)} />;
export const Skeleton = ({ className }: { className?: string }) => <div className={cn('skeleton h-4', className)} />;
export function EmptyState({ title = 'Nothing here yet', description, action, icon }: { title?: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center animate-fade-in">
      <div className="grid h-12 w-12 place-items-center rounded-2xl border border-line bg-elevated text-muted">{icon ?? <Inbox className="h-5 w-5" />}</div>
      <div>
        <p className="font-medium text-fg">{title}</p>
        {description && <p className="mx-auto mt-1 max-w-sm text-[12.5px] text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}
export function LockedFeature({ feature }: { feature: string }) {
  return (
    <Card className="mx-auto mt-10 max-w-lg p-8 text-center">
      <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl gradient-accent text-white"><Lock className="h-5 w-5" /></div>
      <h3 className="text-lg font-semibold">Upgrade to unlock {feature}</h3>
      <p className="mt-1 text-muted">This module is not included in your current subscription plan.</p>
      <a href="/app/subscription" className="mt-5 inline-block"><Button variant="primary">View plans</Button></a>
    </Card>
  );
}

// ───────────── Data display ─────────────
export function Avatar({ name, src, size = 32, className }: { name?: string | null; src?: string | null; size?: number; className?: string }) {
  const [err, setErr] = useState(false);
  return (
    <span className={cn('inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-accent/80 to-info/70 font-semibold text-white', className)} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {src && !err ? <img src={src} alt="" className="h-full w-full object-cover" onError={() => setErr(true)} /> : initials(name)}
    </span>
  );
}

export function Progress({ value, tone = 'accent', className }: { value: number; tone?: 'accent' | 'good' | 'warn' | 'bad'; className?: string }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-elevated', className)}>
      <div className={cn('h-full rounded-full transition-[width] duration-700', tone === 'accent' && 'gradient-accent', tone === 'good' && 'bg-good', tone === 'warn' && 'bg-warn', tone === 'bad' && 'bg-bad')} style={{ width: `${v}%` }} />
    </div>
  );
}

/** Segmented "equalizer" progress bar (as in the reference dashboard). */
export function SegmentBar({ value, color = 'var(--series-1)', segments = 36, className }: { value: number; color?: string; segments?: number; className?: string }) {
  const filled = Math.round((Math.max(0, Math.min(100, value || 0)) / 100) * segments);
  return (
    <div className={cn('flex h-6 items-stretch gap-[3px]', className)} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: segments }).map((_, i) => (
        <span key={i} className="flex-1 rounded-[3px] transition-all duration-500" style={{ background: i < filled ? color : 'var(--chart-bar-muted)', opacity: i < filled ? 0.55 + (i / segments) * 0.45 : 1, transitionDelay: `${i * 12}ms` }} />
      ))}
    </div>
  );
}

export function KeyVal({ items, cols = 2 }: { items: Array<[string, ReactNode]>; cols?: 1 | 2 | 3 | 4 }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-3', cols === 2 && 'sm:grid-cols-2', cols === 3 && 'sm:grid-cols-3', cols === 4 && 'sm:grid-cols-2 lg:grid-cols-4')}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[11.5px] text-subtle">{k}</dt>
          <dd className="mt-0.5 truncate text-[13px] text-fg">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Delta({ value, inverse }: { value: number | null | undefined; inverse?: boolean }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const up = value >= 0;
  const good = inverse ? !up : up;
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-[11.5px] font-semibold', good ? 'text-good' : 'text-bad')}>
      {up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}{up ? '+' : ''}{value.toFixed(1)}%
    </span>
  );
}

// ───────────── Tabs ─────────────
export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: Array<{ value: T; label: ReactNode; count?: number }>; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn('inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-panel p-1', className)}>
      {tabs.map((t) => (
        <button key={t.value} onClick={() => onChange(t.value)}
          className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-all', value === t.value ? 'bg-elevated text-fg shadow-[inset_0_0_0_1px_rgb(var(--line))]' : 'text-muted hover:text-fg')}>
          {t.label}{t.count !== undefined && <span className="rounded-md bg-card px-1.5 text-[10.5px] text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
