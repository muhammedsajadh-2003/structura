import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Card, Skeleton } from './primitives';

export function PageHeader({ title, subtitle, actions, crumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: Array<{ label: string; to?: string }> }) {
  return (
    <div className="mb-6 flex flex-col gap-3 animate-fade-up sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {crumbs && (
          <nav className="mb-1.5 flex items-center gap-1 text-[12px] text-subtle">
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-1">
                {c.to ? <Link to={c.to} className="hover:text-fg">{c.label}</Link> : <span>{c.label}</span>}
                {i < crumbs.length - 1 && <ChevronRight className="h-3 w-3" />}
              </span>
            ))}
          </nav>
        )}
        <h1 className="truncate text-[22px] font-semibold tracking-tight sm:text-[26px]">{title}</h1>
        {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Summary card in the style of the reference dashboard — clickable for drill-down. */
export function StatCard({ label, value, icon, hint, tone = 'accent', to, delta, delay = 0, loading }: {
  label: string; value: ReactNode; icon?: ReactNode; hint?: ReactNode; tone?: 'accent' | 'good' | 'warn' | 'bad' | 'info' | 'neutral'; to?: string; delta?: ReactNode; delay?: number; loading?: boolean;
}) {
  const body = (
    <Card hover={!!to} delay={delay} className={cn('group relative h-full overflow-hidden p-4', to && 'cursor-pointer')}>
      <div className="flex items-start justify-between">
        {icon && (
          <span className={cn('grid h-9 w-9 place-items-center rounded-xl border transition-transform duration-300 group-hover:scale-110',
            tone === 'accent' && 'border-accent/25 bg-accent/12 text-accent-2', tone === 'good' && 'border-good/25 bg-good/12 text-good',
            tone === 'warn' && 'border-warn/25 bg-warn/12 text-warn', tone === 'bad' && 'border-bad/25 bg-bad/12 text-bad',
            tone === 'info' && 'border-info/25 bg-info/12 text-info', tone === 'neutral' && 'border-line bg-elevated text-muted')}>{icon}</span>
        )}
        {delta}
      </div>
      <div className="mt-4">
        {loading ? <Skeleton className="h-7 w-24" /> : <div className="truncate text-[22px] font-semibold tracking-tight">{value}</div>}
        <div className="mt-0.5 truncate text-[12.5px] text-muted">{label}</div>
        {hint && <div className="mt-1 truncate text-[11.5px] text-subtle">{hint}</div>}
      </div>
      {to && <ChevronRight className="absolute bottom-4 right-4 h-4 w-4 text-subtle opacity-0 transition-all duration-300 group-hover:translate-x-0.5 group-hover:opacity-100" />}
    </Card>
  );
  return to ? <Link to={to} className="block h-full">{body}</Link> : body;
}

export const Grid = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('grid gap-4', className)}>{children}</div>;

export function Section({ title, children, action, className }: { title: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <section className={cn('space-y-3', className)}>
      <div className="flex items-center justify-between"><h3 className="label">{title}</h3>{action}</div>
      {children}
    </section>
  );
}
