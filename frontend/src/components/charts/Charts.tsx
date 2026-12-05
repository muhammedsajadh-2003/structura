import { useState, type ReactNode } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { moneyShort, number as fmtNumber } from '@/lib/format';
import { EmptyState } from '@/components/ui/primitives';

export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)'];
export interface Series { key: string; label: string; color?: string }
type Fmt = 'money' | 'number' | 'pct';
const fmt = (v: unknown, f: Fmt) => (f === 'money' ? moneyShort(v) : f === 'pct' ? `${Number(v ?? 0).toFixed(0)}%` : fmtNumber(v));

function TooltipCard({ active, payload, label, format, series }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-[150px] rounded-xl border border-line bg-card/95 px-3 py-2 shadow-2xl backdrop-blur">
      <div className="mb-1 text-[11px] font-medium text-muted">{label}</div>
      {payload.map((p: any) => {
        const s = series?.find((x: Series) => x.key === p.dataKey);
        return (
          <div key={p.dataKey} className="flex items-center justify-between gap-4 text-[12.5px]">
            <span className="flex items-center gap-1.5 text-muted"><span className="h-2 w-2 rounded-full" style={{ background: p.color ?? p.fill }} />{s?.label ?? p.name}</span>
            <span className="font-semibold tabular-nums text-fg">{fmt(p.value, format)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {series.map((s, i) => (
        <span key={s.key} className="inline-flex items-center gap-1.5 text-[11.5px] text-muted"><span className="h-2 w-2 rounded-full" style={{ background: s.color ?? SERIES[i] }} />{s.label}</span>
      ))}
    </div>
  );
}

const axis = { tickLine: false, axisLine: false, tick: { fontSize: 11 } } as const;

/** Change over time — smooth lines with a crosshair tooltip. */
export function TrendChart({ data, x, series, format = 'money', height = 260, area = false, empty }: { data: any[]; x: string; series: Series[]; format?: Fmt; height?: number; area?: boolean; empty?: ReactNode }) {
  if (!data?.length || data.every((d) => series.every((s) => !Number(d[s.key])))) return <>{empty ?? <EmptyState title="No data for this period" />}</>;
  const C = area ? AreaChart : LineChart;
  return (
    <div className="space-y-3">
      <Legend series={series} />
      <ResponsiveContainer width="100%" height={height}>
        <C data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
          <defs>
            {series.map((s, i) => (
              <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color ?? SERIES[i]} stopOpacity={0.28} /><stop offset="100%" stopColor={s.color ?? SERIES[i]} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} />
          <XAxis dataKey={x} {...axis} dy={6} />
          <YAxis {...axis} width={62} tickFormatter={(v) => fmt(v, format)} />
          <Tooltip content={<TooltipCard format={format} series={series} />} cursor={{ stroke: 'rgb(var(--subtle))', strokeDasharray: '4 4' }} />
          {series.map((s, i) => area
            ? <Area key={s.key} type="monotone" dataKey={s.key} stroke={s.color ?? SERIES[i]} strokeWidth={2} fill={`url(#g-${s.key})`} dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: 'rgb(var(--card))' }} animationDuration={900} />
            : <Line key={s.key} type="monotone" dataKey={s.key} stroke={s.color ?? SERIES[i]} strokeWidth={2} dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: 'rgb(var(--card))' }} animationDuration={900} />)}
        </C>
      </ResponsiveContainer>
    </div>
  );
}

/** Magnitude by category — vertical bars; the hovered/highlighted bar takes the accent (as in the reference). */
export function ColumnChart({ data, x, series, format = 'money', height = 260, highlightMax = false }: { data: any[]; x: string; series: Series[]; format?: Fmt; height?: number; highlightMax?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!data?.length) return <EmptyState title="No data for this period" />;
  const single = series.length === 1;
  const maxIdx = single && highlightMax ? data.reduce((m, d, i) => (Number(d[series[0].key]) > Number(data[m][series[0].key]) ? i : m), 0) : -1;
  return (
    <div className="space-y-3">
      <Legend series={series} />
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }} barGap={2} barCategoryGap={single ? '28%' : '20%'} onMouseLeave={() => setHover(null)}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey={x} {...axis} dy={6} interval={data.length > 8 ? "preserveStartEnd" : 0} minTickGap={8} tickFormatter={(v) => (String(v).length > 12 ? `${String(v).slice(0, 11)}…` : v)} />
          <YAxis {...axis} width={62} tickFormatter={(v) => fmt(v, format)} />
          <Tooltip content={<TooltipCard format={format} series={series} />} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} radius={[4, 4, 0, 0]} maxBarSize={44} animationDuration={800} onMouseEnter={(_, idx) => setHover(idx)} fill={s.color ?? SERIES[i]}>
              {single && data.map((_, idx) => (
                <Cell key={idx} fill={idx === hover || (hover === null && idx === maxIdx) || maxIdx === -1 ? s.color ?? SERIES[0] : 'var(--chart-bar-muted)'} style={{ transition: 'fill .2s' }} />
              ))}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Share of a total — ranked horizontal bars (clearer than a pie). */
export function BarList({ data, label, value, format = 'money', color = SERIES[0], max: maxRows = 8 }: { data: any[]; label: string; value: string; format?: Fmt; color?: string; max?: number }) {
  if (!data?.length) return <EmptyState title="No data yet" />;
  const rows = [...data].sort((a, b) => Number(b[value]) - Number(a[value]));
  const shown = rows.slice(0, maxRows);
  const rest = rows.slice(maxRows).reduce((s, r) => s + Number(r[value]), 0);
  if (rest > 0) shown.push({ [label]: 'Other', [value]: rest });
  const max = Math.max(...shown.map((r) => Number(r[value])), 1);
  const total = rows.reduce((s, r) => s + Number(r[value]), 0) || 1;
  return (
    <ul className="space-y-2.5">
      {shown.map((r, i) => (
        <li key={i} className="group" title={`${r[label]}: ${fmt(r[value], format)}`}>
          <div className="mb-1 flex items-center justify-between gap-3 text-[12.5px]">
            <span className="truncate text-fg/90">{r[label] || '—'}</span>
            <span className="shrink-0 tabular-nums text-muted">{fmt(r[value], format)} <span className="text-subtle">· {((Number(r[value]) / total) * 100).toFixed(0)}%</span></span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-elevated">
            <div className="h-full rounded-full transition-all duration-700 group-hover:brightness-125" style={{ width: `${(Number(r[value]) / max) * 100}%`, background: color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
