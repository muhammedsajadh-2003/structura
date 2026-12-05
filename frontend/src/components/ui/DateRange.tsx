import { useState } from 'react';
import { CalendarRange } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from './primitives';

export interface Range { from: string; to: string; preset: string }
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export function presetRange(preset: string): Range {
  const now = new Date();
  const to = iso(now);
  const start = (d: Date) => ({ from: iso(d), to, preset });
  switch (preset) {
    case 'today': return start(now);
    case '7d': return start(new Date(Date.now() - 6 * 86400000));
    case '30d': return start(new Date(Date.now() - 29 * 86400000));
    case 'month': return start(new Date(now.getFullYear(), now.getMonth(), 1));
    case 'last-month': return { from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: iso(new Date(now.getFullYear(), now.getMonth(), 0)), preset };
    case 'year': return start(new Date(now.getFullYear(), 0, 1));
    case '12m': return start(new Date(now.getFullYear(), now.getMonth() - 11, 1));
    default: return start(new Date(Date.now() - 365 * 86400000));
  }
}

const PRESETS = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['month', 'This month'], ['last-month', 'Last month'], ['year', 'This year'], ['12m', '12 months'], ['custom', 'Custom']] as const;

export function DateRangeFilter({ value, onChange, presets = PRESETS.map((p) => p[0]) }: { value: Range; onChange: (r: Range) => void; presets?: string[] }) {
  const [custom, setCustom] = useState(value.preset === 'custom');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl border border-line bg-panel p-1">
        <CalendarRange className="mx-1.5 h-3.5 w-3.5 shrink-0 text-subtle" />
        {PRESETS.filter((p) => presets.includes(p[0])).map(([k, label]) => (
          <button key={k} onClick={() => { if (k === 'custom') { setCustom(true); onChange({ ...value, preset: 'custom' }); } else { setCustom(false); onChange(presetRange(k)); } }}
            className={cn('whitespace-nowrap rounded-lg px-2.5 py-1 text-[12px] font-medium transition', value.preset === k ? 'bg-elevated text-fg shadow-[inset_0_0_0_1px_rgb(var(--line))]' : 'text-muted hover:text-fg')}>{label}</button>
        ))}
      </div>
      {custom && (
        <div className="flex items-center gap-1.5 animate-fade-in">
          <Input type="date" className="h-8 w-auto" value={value.from} max={value.to} onChange={(e) => onChange({ ...value, from: e.target.value, preset: 'custom' })} />
          <span className="text-subtle">→</span>
          <Input type="date" className="h-8 w-auto" value={value.to} min={value.from} onChange={(e) => onChange({ ...value, to: e.target.value, preset: 'custom' })} />
        </div>
      )}
    </div>
  );
}
