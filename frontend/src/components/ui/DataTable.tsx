import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Download, MoreHorizontal, Search } from 'lucide-react';
import { useGet } from '@/hooks/useApi';
import { useDebounced } from '@/hooks/useUi';
import { cn, downloadBlob, safeStorage, toCsv } from '@/lib/utils';
import { Button, Card, EmptyState, Input, Skeleton } from './primitives';
import { Menu } from './overlay';

export interface Column<T = any> {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  /** Server sort key (when sortable). */
  sort?: string;
  align?: 'left' | 'right' | 'center';
  className?: string;
  /** Hidden by default (user can enable via column picker). */
  defaultHidden?: boolean;
  exportValue?: (row: T) => unknown;
}

export interface DataTableProps<T> {
  id: string;
  columns: Column<T>[];
  endpoint?: string;
  params?: Record<string, unknown>;
  rows?: T[];
  loading?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  toolbar?: ReactNode;
  onRowClick?: (row: T) => void;
  rowActions?: (row: T) => Array<{ label: ReactNode; onClick: () => void; icon?: ReactNode; danger?: boolean; hidden?: boolean } | 'divider'>;
  bulkActions?: Array<{ label: string; onClick: (rows: T[]) => void; icon?: ReactNode }>;
  empty?: ReactNode;
  pageSize?: number;
  exportName?: string;
  className?: string;
  dense?: boolean;
  bare?: boolean;
}

/** Search · sort · filter · pagination · column visibility · CSV export · row & bulk actions. */
export function DataTable<T extends Record<string, any>>(p: DataTableProps<T>) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(p.pageSize ?? 15);
  const [sort, setSort] = useState<{ key: string; order: 'asc' | 'desc' } | null>(null);
  const [hidden, setHidden] = useState<string[]>(() => safeStorage.get(`dt-cols:${p.id}`, p.columns.filter((c) => c.defaultHidden).map((c) => c.key)));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const q = useDebounced(search, 300);
  const paramsKey = JSON.stringify(p.params ?? {});
  useEffect(() => { setPage(1); setSelected(new Set()); }, [q, paramsKey]);
  useEffect(() => safeStorage.set(`dt-cols:${p.id}`, hidden), [hidden, p.id]);

  const remote = useGet<{ items: T[]; total: number; pages: number; page: number }>(p.endpoint ?? null, {
    ...p.params, search: q || undefined, page, pageSize, sort: sort?.key, order: sort?.order,
  }, { placeholderData: (prev) => prev });

  const local = useMemo(() => {
    if (!p.rows) return null;
    let rows = p.rows;
    if (q) { const s = q.toLowerCase(); rows = rows.filter((r) => Object.values(r).some((v) => v !== null && typeof v !== 'object' && String(v).toLowerCase().includes(s))); }
    if (sort) rows = [...rows].sort((a, b) => { const x = a[sort.key], y = b[sort.key]; const c = typeof x === 'number' || typeof y === 'number' ? Number(x ?? 0) - Number(y ?? 0) : String(x ?? '').localeCompare(String(y ?? '')); return sort.order === 'asc' ? c : -c; });
    const total = rows.length;
    return { items: rows.slice((page - 1) * pageSize, page * pageSize), total, pages: Math.max(1, Math.ceil(total / pageSize)) };
  }, [p.rows, q, sort, page, pageSize]);

  const data = local ?? remote.data;
  const loading = p.loading || (!local && remote.isLoading);
  const cols = p.columns.filter((c) => !hidden.includes(c.key));
  const items = data?.items ?? [];
  const rowId = (r: T, i: number) => String(r.id ?? i);

  const toggleSort = (c: Column<T>) => {
    const key = p.rows ? c.key : c.sort;
    if (!key) return;
    setSort((s) => (s?.key === key ? (s.order === 'desc' ? { key, order: 'asc' } : null) : { key, order: 'desc' }));
  };
  const exportCsv = () => {
    const rows = items.map((r) => Object.fromEntries(cols.map((c) => [c.key, c.exportValue ? c.exportValue(r) : typeof r[c.key] === 'object' ? '' : r[c.key]])));
    downloadBlob(new Blob([toCsv(rows, cols)], { type: 'text/csv' }), `${p.exportName ?? p.id}.csv`);
  };
  const selRows = items.filter((r, i) => selected.has(rowId(r, i)));

  const body = (
    <>
      {(p.searchable !== false || p.toolbar) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          {p.searchable !== false && (
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={p.searchPlaceholder ?? 'Search…'} className="pl-9" />
            </div>
          )}
          {p.toolbar}
          <div className="ml-auto flex items-center gap-1.5">
            {p.bulkActions && selRows.length > 0 && p.bulkActions.map((b) => <Button key={b.label} size="sm" variant="primary" icon={b.icon} onClick={() => b.onClick(selRows)}>{b.label} ({selRows.length})</Button>)}
            <Menu trigger={<Button size="icon" variant="ghost" aria-label="Columns"><Columns3 className="h-4 w-4" /></Button>}
              items={p.columns.map((c) => ({ label: <span className="flex items-center gap-2"><input type="checkbox" readOnly checked={!hidden.includes(c.key)} className="accent-[rgb(var(--accent))]" />{c.label}</span>, onClick: () => setHidden((h) => (h.includes(c.key) ? h.filter((x) => x !== c.key) : [...h, c.key])) }))} />
            <Button size="icon" variant="ghost" aria-label="Export CSV" onClick={exportCsv}><Download className="h-4 w-4" /></Button>
          </div>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line">
              {p.bulkActions && <th className="w-10 px-4"><input type="checkbox" className="accent-[rgb(var(--accent))]" checked={items.length > 0 && selRows.length === items.length} onChange={(e) => setSelected(e.target.checked ? new Set(items.map(rowId)) : new Set())} /></th>}
              {cols.map((c) => {
                const sk = p.rows ? c.key : c.sort;
                const active = sort && sort.key === sk;
                return (
                  <th key={c.key} onClick={() => toggleSort(c)} className={cn('whitespace-nowrap px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-subtle', sk && 'cursor-pointer select-none hover:text-fg', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center')}>
                    <span className="inline-flex items-center gap-1">{c.label}{active && (sort!.order === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}</span>
                  </th>
                );
              })}
              {p.rowActions && <th className="w-10" />}
            </tr>
          </thead>
          <tbody>
            {loading && Array.from({ length: 6 }).map((_, i) => (
              <tr key={i} className="border-b border-line/50">{cols.map((c) => <td key={c.key} className="px-4 py-3"><Skeleton className="h-3.5 w-3/4" /></td>)}{p.rowActions && <td />}</tr>
            ))}
            {!loading && items.map((r, i) => (
              <tr key={rowId(r, i)} onClick={() => p.onRowClick?.(r)} className={cn('table-row animate-fade-in', p.onRowClick && 'cursor-pointer')} style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}>
                {p.bulkActions && <td className="px-4" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="accent-[rgb(var(--accent))]" checked={selected.has(rowId(r, i))} onChange={() => setSelected((s) => { const n = new Set(s); n.has(rowId(r, i)) ? n.delete(rowId(r, i)) : n.add(rowId(r, i)); return n; })} /></td>}
                {cols.map((c) => (
                  <td key={c.key} className={cn('px-4 text-[13px]', p.dense ? 'py-2' : 'py-3', c.align === 'right' && 'text-right tabular-nums', c.align === 'center' && 'text-center', c.className)}>
                    {c.render ? c.render(r) : (r[c.key] ?? <span className="text-subtle">—</span>)}
                  </td>
                ))}
                {p.rowActions && (
                  <td className="pr-3" onClick={(e) => e.stopPropagation()}>
                    <Menu trigger={<Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Actions"><MoreHorizontal className="h-4 w-4" /></Button>} items={p.rowActions(r)} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && (p.empty ?? <EmptyState title={q ? 'No matches' : 'No records yet'} description={q ? 'Try a different search term.' : undefined} />)}
      </div>
      {data && data.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[12px] text-muted">
          <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, data.total)} of {data.total}</span>
          <div className="flex items-center gap-1.5">
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="input h-8 w-auto py-0 text-[12px]">
              {[10, 15, 25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
            </select>
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={page <= 1} onClick={() => setPage((x) => x - 1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></Button>
            <span className="tabular-nums">{page} / {data.pages}</span>
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={page >= data.pages} onClick={() => setPage((x) => x + 1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </div>
      )}
    </>
  );
  return p.bare ? <div className={p.className}>{body}</div> : <Card reveal={false} className={cn('overflow-hidden animate-fade-up', p.className)}>{body}</Card>;
}
