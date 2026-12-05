import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, BarChart3, Download, FileSpreadsheet, FileText, Lock, Play, Printer, Search } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, date, humanize, money, moneyShort, number, pct } from '@/lib/format';
import { printElement } from '@/lib/print';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { useDebounced } from '@/hooks/useUi';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, KeyVal, LockedFeature, Progress, Select, Skeleton, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Drawer } from '@/components/ui/overlay';
import { DateRangeFilter, presetRange, type Range } from '@/components/ui/DateRange';
import { EntitySelect } from '@/components/forms/Form';
import { FileDrop } from '@/components/forms/Uploads';
import { ColumnChart, SERIES, TrendChart } from '@/components/charts/Charts';
import { useQueryClient } from '@tanstack/react-query';

const n = (v: unknown) => Number(v || 0);
const varianceTone = (v: number) => (v > 0 ? 'text-bad' : v < 0 ? 'text-good' : '');

// ───────────── Project costing ─────────────
export function CostingPage() {
  const { hasFeature } = useAuth();
  const q = useGet<any>(hasFeature('costing') ? '/company/costing' : null);
  const [open, setOpen] = useState<any | null>(null);
  if (!hasFeature('costing')) return <LockedFeature feature="project costing" />;
  const t = q.data?.totals;
  return (
    <>
      <PageHeader title="Project costing" subtitle="Budget vs committed vs actual vs forecast — every figure comes straight from the ledger, so nothing is counted twice" />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Revenue recognised" value={moneyShort(t?.revenue)} tone="good" loading={!t} />
        <StatCard label="Actual cost" value={moneyShort(t?.actual)} tone="warn" loading={!t} />
        <StatCard label="Committed (open POs)" value={moneyShort(t?.committed)} tone="info" loading={!t} />
        <StatCard label="Forecast final cost" value={moneyShort(t?.forecast)} tone="accent" loading={!t} />
        <StatCard label="Gross profit" value={moneyShort(t?.profit)} hint={t ? `Margin ${pct(t.margin)}` : undefined} tone={n(t?.profit) >= 0 ? 'good' : 'bad'} loading={!t} />
      </div>
      {q.data?.alerts?.length > 0 && (
        <Card className="mb-4 border-warn/30 p-4" reveal={false}>
          <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-warn"><AlertTriangle className="h-4 w-4" /> Budget alerts</div>
          <div className="flex flex-wrap gap-2">
            {q.data.alerts.map((a: any) => (
              <button key={a.projectId} onClick={() => setOpen(q.data.rows.find((r: any) => r.id === a.projectId))} className="rounded-xl border border-line bg-elevated px-3 py-1.5 text-left text-[12.5px] transition hover:border-warn/50">
                <b>{a.name}</b> · {a.overBudget ? <span className="text-bad">over budget</span> : a.level ? `${a.level}% of budget used` : ''}{a.forecastOverBudget && !a.overBudget ? <span className="text-warn">forecast exceeds budget</span> : ''}
                {a.utilization !== null && <span className="text-subtle"> · {pct(a.utilization)}</span>}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] text-subtle">Thresholds: {(q.data.thresholds ?? []).join('%, ')}% — change them in Settings.</p>
        </Card>
      )}
      <DataTable id="costing" rows={q.data?.rows ?? []} loading={q.isLoading} onRowClick={setOpen} pageSize={25}
        columns={[
          { key: 'name', label: 'Project', className: 'min-w-[200px]', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11px] text-subtle">{r.code} · {humanize(r.status)}</div></div> },
          { key: 'approvedBudget', label: 'Budget', align: 'right', render: (r) => <div>{money(r.approvedBudget)}<div className="text-[10.5px] text-subtle">{r.budgetSource === 'BUDGET' ? 'Approved budget' : r.budgetSource === 'BOQ' ? 'From BOQ' : 'Estimate'}</div></div> },
          { key: 'committedCost', label: 'Committed', align: 'right', render: (r) => money(r.committedCost) },
          { key: 'actualCost', label: 'Actual', align: 'right', render: (r) => money(r.actualCost) },
          { key: 'budgetUtilization', label: 'Used', render: (r) => <div className="w-28"><Progress value={Math.min(100, n(r.budgetUtilization))} tone={r.overBudget ? 'bad' : n(r.budgetUtilization) >= 80 ? 'warn' : 'accent'} /><div className="mt-1 text-[10.5px] text-subtle">{pct(r.budgetUtilization)}</div></div> },
          { key: 'forecastFinalCost', label: 'Forecast', align: 'right', render: (r) => <span className={cn(r.forecastOverBudget && 'text-warn')}>{money(r.forecastFinalCost)}</span> },
          { key: 'forecastVariance', label: 'Variance', align: 'right', render: (r) => <span className={varianceTone(n(r.forecastVariance))}>{money(r.forecastVariance)}</span> },
          { key: 'recognizedRevenue', label: 'Revenue', align: 'right', render: (r) => money(r.recognizedRevenue) },
          { key: 'profit', label: 'Profit', align: 'right', render: (r) => <span className={n(r.profit) < 0 ? 'text-bad' : ''}>{money(r.profit)}</span> },
          { key: 'profitMargin', label: 'Margin', align: 'right', render: (r) => pct(r.profitMargin) },
          { key: 'costPerSqft', label: '₹ / sq ft', align: 'right', defaultHidden: true, render: (r) => (r.costPerSqft ? money(r.costPerSqft) : '—') },
        ]} />
      <CostingDrawer project={open} onClose={() => setOpen(null)} />
    </>
  );
}

function CostingDrawer({ project, onClose }: { project: any | null; onClose: () => void }) {
  const q = useGet<any>(project ? `/company/costing/${project.id}` : null);
  const f = q.data?.financials;
  return (
    <Drawer open={!!project} onClose={onClose} width="max-w-4xl" title={project?.name ?? ''} subtitle={project && `${project.code} · cost breakdown & forecast`}>
      {!f ? <Skeleton className="h-96" /> : (
        <div className="space-y-5">
          <KeyVal cols={4} items={[
            ['Contract value', money(f.revisedContractValue)], ['Revenue recognised', money(f.recognizedRevenue)], ['Received', money(f.paymentsReceived)], ['Receivable', money(f.outstandingReceivables)],
            ['Budget', money(f.approvedBudget)], ['Committed', money(f.committedCost)], ['Actual cost', money(f.actualCost)], ['Payables', money(f.outstandingPayables)],
            ['Est. cost to complete', money(f.estimatedCostToComplete)], ['Forecast final cost', money(f.forecastFinalCost)], ['Profit', money(f.profit)], ['Margin', pct(f.profitMargin)],
          ]} />
          <Card reveal={false}><CardHeader title="Budget vs actual by cost category" />
            <div className="p-4"><ColumnChart data={q.data.budgetVsActual.byCategory.map((c: any) => ({ ...c, label: humanize(c.category) }))} x="label" series={[{ key: 'budget', label: 'Budget' }, { key: 'actual', label: 'Actual' }]} height={240} /></div>
          </Card>
          <DataTable bare id="cost-cat" searchable={false} rows={q.data.budgetVsActual.byCategory} columns={[
            { key: 'category', label: 'Category', render: (r) => humanize(r.category) }, { key: 'budget', label: 'Budget', align: 'right', render: (r) => money(r.budget) },
            { key: 'actual', label: 'Actual', align: 'right', render: (r) => money(r.actual) }, { key: 'variance', label: 'Variance', align: 'right', render: (r) => <span className={varianceTone(n(r.variance))}>{money(r.variance)}</span> },
            { key: 'utilization', label: 'Used', align: 'right', render: (r) => pct(r.utilization) },
          ]} />
          {q.data.monthly.length > 0 && <Card reveal={false}><CardHeader title="Monthly cost & revenue" />
            <div className="p-4"><TrendChart data={q.data.monthly} x="month" series={[{ key: 'revenue', label: 'Revenue', color: SERIES[2] }, { key: 'cost', label: 'Cost', color: SERIES[1] }, { key: 'cumulativeCost', label: 'Cumulative cost', color: SERIES[0] }]} height={240} /></div>
          </Card>}
          {q.data.budgetVsActual.bySite.length > 0 && <DataTable bare id="cost-site" searchable={false} rows={q.data.budgetVsActual.bySite} columns={[
            { key: 'siteName', label: 'Site' }, { key: 'budget', label: 'Budget', align: 'right', render: (r) => money(r.budget) }, { key: 'actual', label: 'Actual', align: 'right', render: (r) => money(r.actual) },
            { key: 'variance', label: 'Variance', align: 'right', render: (r) => <span className={varianceTone(n(r.variance))}>{money(r.variance)}</span> },
          ]} />}
        </div>
      )}
    </Drawer>
  );
}

// ───────────── Reports ─────────────
const GROUP_ORDER = ['Project', 'Material', 'Labour', 'Financial'];
const FILTER_ENDPOINTS: Record<string, { label: string; endpoint: string; optionLabel?: (r: any) => string }> = {
  projectId: { label: 'Project', endpoint: '/company/projects' },
  siteId: { label: 'Site', endpoint: '/company/sites', optionLabel: (s) => `${s.name} · ${s.projectName}` },
  supplierId: { label: 'Supplier', endpoint: '/company/suppliers' },
  workerId: { label: 'Worker', endpoint: '/company/workers', optionLabel: (w) => `${w.name} · ${w.code ?? ''}` },
  clientId: { label: 'Client', endpoint: '/company/clients' },
  categoryId: { label: 'Expense category', endpoint: '/company/expense-categories' },
};

function formatCell(type: string | undefined, v: unknown) {
  if (v === null || v === undefined || v === '') return '—';
  switch (type) {
    case 'money': return money(v);
    case 'number': return number(v);
    case 'pct': return pct(v);
    case 'date': return date(v);
    case 'status': return <StatusBadge status={String(v)} />;
    default: return String(v);
  }
}

export function ReportsPage() {
  const { hasFeature } = useAuth();
  const [sp, setSp] = useSearchParams();
  const catalogue = useGet<any[]>('/company/reports');
  const [key, setKey] = useState<string | null>(sp.get('r'));
  const [find, setFind] = useState('');
  const [range, setRange] = useState<Range>(presetRange('12m'));
  const [filters, setFilters] = useState<Record<string, string>>({});
  const printRef = useRef<HTMLDivElement>(null);
  const def = catalogue.data?.find((r) => r.key === key);
  const params = useMemo(() => ({ ...(def?.filters.includes('date') ? { from: range.from, to: range.to } : {}), ...Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && def?.filters.includes(k))) }), [def, range, filters]);
  const report = useGet<any>(def && !def.locked ? `/company/reports/${def.key}` : null, params);

  const select = (k: string) => { setKey(k); setFilters({}); setSp({ r: k }, { replace: true }); };
  const groups = GROUP_ORDER.map((g) => ({ g, items: (catalogue.data ?? []).filter((r) => r.group === g && (!find || `${r.title} ${r.description}`.toLowerCase().includes(find.toLowerCase()))) })).filter((x) => x.items.length);
  const exportAs = async (format: 'csv' | 'xlsx') => {
    if (!hasFeature('exports')) return toast.error('Exports are not included in your plan');
    const p = new URLSearchParams({ ...(params as Record<string, string>), format });
    try { await api.download(`/company/reports/${def.key}/export?${p}`, `${def.key}-${range.from}-to-${range.to}.${format}`); } catch (e: any) { toast.error(e.message); }
  };
  const cols: Column[] = (report.data?.columns ?? []).map((c: any) => ({ key: c.key, label: c.label, align: ['money', 'number', 'pct'].includes(c.type) ? 'right' : 'left', render: (r: any) => formatCell(c.type, r[c.key]), exportValue: (r: any) => r[c.key] }));

  return (
    <>
      <PageHeader title="Reports" subtitle="Project, material, labour and financial reports with filters, totals and export" />
      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <Card className="h-fit p-3 lg:sticky lg:top-20" reveal={false}>
          <div className="relative mb-2"><Search className="absolute left-3 top-2.5 h-4 w-4 text-subtle" /><Input className="pl-9" placeholder="Find a report" value={find} onChange={(e) => setFind(e.target.value)} /></div>
          {!catalogue.data ? <Skeleton className="h-80" /> : groups.map(({ g, items }) => (
            <div key={g} className="mb-2">
              <div className="label px-2 py-1.5">{g}</div>
              {items.map((r) => (
                <button key={r.key} onClick={() => select(r.key)} className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition', key === r.key ? 'bg-accent/12 text-fg' : 'text-muted hover:bg-elevated hover:text-fg')}>
                  <BarChart3 className={cn('h-3.5 w-3.5 shrink-0', key === r.key ? 'text-accent-2' : 'text-subtle')} />
                  <span className="flex-1 truncate">{r.title}</span>{r.locked && <Lock className="h-3 w-3 text-subtle" />}
                </button>
              ))}
            </div>
          ))}
        </Card>
        <div className="min-w-0 space-y-4">
          {!def ? (
            <Card className="p-10" reveal={false}><EmptyState icon={<BarChart3 className="h-6 w-6" />} title="Pick a report" description="Choose a report on the left. Filters, totals and export options appear here." /></Card>
          ) : def.locked ? <LockedFeature feature={`advanced reports (${def.title})`} /> : (
            <>
              <Card className="p-4" reveal={false}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h2 className="text-[16px] font-semibold">{def.title}</h2><p className="text-[12.5px] text-muted">{def.description}</p></div>
                  <div className="flex gap-2">
                    <Button size="sm" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => printElement(printRef.current, def.title)} disabled={!report.data}>Print</Button>
                    <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={() => exportAs('csv')} disabled={!report.data}>CSV</Button>
                    <Button size="sm" variant="primary" icon={<FileSpreadsheet className="h-3.5 w-3.5" />} onClick={() => exportAs('xlsx')} disabled={!report.data}>Excel</Button>
                  </div>
                </div>
                {(def.filters.length > 0) && <div className="mt-4 flex flex-wrap items-end gap-3">
                  {def.filters.includes('date') && <DateRangeFilter value={range} onChange={setRange} />}
                  {def.filters.filter((f: string) => FILTER_ENDPOINTS[f]).map((f: string) => (
                    <div key={f} className="w-56"><EntitySelect endpoint={FILTER_ENDPOINTS[f].endpoint} optionLabel={FILTER_ENDPOINTS[f].optionLabel} placeholder={`All ${FILTER_ENDPOINTS[f].label.toLowerCase()}s`} value={filters[f] ?? ''} onChange={(v) => setFilters((x) => ({ ...x, [f]: v }))} /></div>
                  ))}
                  {def.filters.includes('status') && <Select className="w-44" value={filters.status ?? ''} onChange={(e) => setFilters((x) => ({ ...x, status: e.target.value }))} placeholder="All statuses" options={['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']} />}
                </div>}
              </Card>
              {report.error ? <Card className="p-6 text-bad" reveal={false}>{(report.error as Error).message}</Card> : (
                <div ref={printRef}>
                  <DataTable id={`report-${def.key}`} rows={report.data?.rows ?? []} loading={report.isLoading} columns={cols} pageSize={50} exportName={def.key}
                    empty={<EmptyState title="No data for these filters" description="Try widening the date range." />} />
                  {report.data && Object.keys(report.data.totals).length > 0 && (
                    <Card className="mt-3 flex flex-wrap gap-x-8 gap-y-2 p-4" reveal={false}>
                      <span className="label self-center">Totals · {report.data.rows.length} rows</span>
                      {report.data.columns.filter((c: any) => c.key in report.data.totals).map((c: any) => (
                        <div key={c.key}><div className="text-[11px] text-subtle">{c.label}</div><div className="font-semibold">{formatCell(c.type, report.data.totals[c.key])}</div></div>
                      ))}
                    </Card>
                  )}
                  {report.data && <p className="mt-2 text-[11px] text-subtle">Generated {ago(report.data.generatedAt)}{def.filters.includes('date') ? ` · ${date(report.data.filters.from)} – ${date(report.data.filters.to)}` : ''}</p>}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ───────────── Documents ─────────────
const KINDS = ['DOCUMENT', 'DRAWING', 'PHOTO', 'RECEIPT'];
export function DocumentsPage() {
  const { hasFeature } = useAuth();
  const qc = useQueryClient();
  const [kind, setKind] = useState('');
  const [projectId, setProjectId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const debounced = useDebounced(search, 300);
  const q = useGet<any>('/company/documents', { kind, projectId, siteId, search: debounced, page, pageSize: 24 });
  const [preview, setPreview] = useState<any | null>(null);
  const items = q.data?.items ?? [];
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const uploadKind = hasFeature('documents') ? 'DOCUMENT' : 'PHOTO';
  return (
    <>
      <PageHeader title="Documents" subtitle="Drawings, contracts, site photos and receipts across all projects — versioned and access-controlled" />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-3">
          <Card className="flex flex-wrap items-center gap-2 p-3" reveal={false}>
            <div className="relative min-w-[200px] flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-subtle" /><Input className="pl-9" placeholder="Search title or file name" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} /></div>
            <Select className="w-auto" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} placeholder="All types" options={KINDS} />
            <div className="w-48"><EntitySelect endpoint="/company/projects" placeholder="All projects" value={projectId} onChange={(v) => { setProjectId(v); setSiteId(''); setPage(1); }} /></div>
            <div className="w-48"><EntitySelect endpoint="/company/sites" params={projectId ? { projectId } : undefined} placeholder="All sites" value={siteId} onChange={(v) => { setSiteId(v); setPage(1); }} /></div>
            <Tabs value={view} onChange={setView} tabs={[{ value: 'grid', label: 'Grid' }, { value: 'list', label: 'List' }]} />
          </Card>
          {!q.data ? <Skeleton className="h-80" /> : !items.length ? <Card className="p-10" reveal={false}><EmptyState icon={<FileText className="h-6 w-6" />} title="No documents found" /></Card> : view === 'grid' ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {items.map((d: any, i: number) => (
                <Card key={d.id} hover delay={i * 20} className="cursor-pointer overflow-hidden" onClick={() => setPreview(d)}>
                  {d.mimeType.startsWith('image/') ? <img src={d.url} alt={d.title} loading="lazy" className="h-36 w-full object-cover" /> : <div className="grid h-36 place-items-center bg-elevated"><FileText className="h-9 w-9 text-muted" /></div>}
                  <div className="p-3"><div className="truncate text-[12.5px] font-medium">{d.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-subtle"><Badge>{humanize(d.kind)}</Badge><span className="truncate">{d.projectName ?? 'Company'}{d.siteName ? ` · ${d.siteName}` : ''}</span></div></div>
                </Card>
              ))}
            </div>
          ) : (
            <DataTable bare id="docs-list" searchable={false} rows={items} onRowClick={setPreview} pageSize={24} columns={[
              { key: 'title', label: 'Title' }, { key: 'kind', label: 'Type', render: (r) => <Badge>{humanize(r.kind)}</Badge> }, { key: 'projectName', label: 'Project' }, { key: 'siteName', label: 'Site' },
              { key: 'uploadedByName', label: 'Uploaded by' }, { key: 'version', label: 'Ver.', align: 'right' }, { key: 'createdAt', label: 'Uploaded', render: (r) => ago(r.createdAt) },
            ]} />
          )}
          {pages > 1 && <div className="flex items-center justify-end gap-2 text-[12.5px] text-muted"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>Page {page} of {pages}<Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
        </div>
        <Card className="h-fit p-5 lg:sticky lg:top-20" reveal={false}>
          <h3 className="label mb-3">Upload</h3>
          {!hasFeature('documents') && <p className="mb-3 text-[12px] text-muted">Your plan allows site photos only. Upgrade for document & drawing management.</p>}
          <Field label="Project (optional)"><EntitySelect endpoint="/company/projects" placeholder="Company-wide" value={projectId} onChange={(v) => { setProjectId(v); setSiteId(''); }} /></Field>
          <div className="mt-3"><FileDrop endpoint="/company/documents" accept={uploadKind === 'PHOTO' ? 'image/*' : 'image/*,application/pdf,.xlsx,.xls,.docx,.doc,.dwg,.dxf,.csv'}
            meta={{ entityType: siteId ? 'SITE' : projectId ? 'PROJECT' : 'COMPANY', entityId: siteId || projectId || undefined, projectId: projectId || undefined, siteId: siteId || undefined, kind: uploadKind }}
            onUploaded={() => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/documents') })} /></div>
        </Card>
      </div>
      <DocumentPreview doc={preview} onClose={() => setPreview(null)} />
    </>
  );
}

function DocumentPreview({ doc, onClose }: { doc: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const versions = useGet<any[]>(doc ? `/company/documents/${doc.id}/versions` : null);
  const [file, setFile] = useState<File | null>(null);
  const uploadVersion = async () => {
    if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    try { await api.upload(`/company/documents/${doc.id}/version`, fd); toast.success('New version uploaded'); setFile(null); qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/documents') }); onClose(); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <Drawer open={!!doc} onClose={onClose} width="max-w-2xl" title={doc?.title ?? ''} subtitle={doc && `${humanize(doc.kind)} · v${doc.version} · ${doc.uploadedByName}`}
      footer={doc && <a href={doc.url} target="_blank" rel="noreferrer"><Button variant="primary" icon={<Download className="h-4 w-4" />}>Open / download</Button></a>}>
      {doc && <div className="space-y-5">
        {doc.mimeType.startsWith('image/') ? <img src={doc.url} alt={doc.title} className="max-h-[420px] w-full rounded-xl border border-line object-contain" /> : doc.mimeType === 'application/pdf' ? <iframe title={doc.title} src={doc.url} className="h-[420px] w-full rounded-xl border border-line" /> : <div className="grid h-40 place-items-center rounded-xl bg-elevated"><FileText className="h-10 w-10 text-muted" /></div>}
        <KeyVal items={[['File', doc.fileName], ['Project', doc.projectName ?? 'Company'], ['Site', doc.siteName], ['Uploaded', date(doc.createdAt)], ['Description', doc.description], ['Activity', doc.relatedActivity]]} />
        {versions.data && versions.data.length > 1 && <div><h4 className="label mb-2">Version history</h4>{versions.data.map((v: any) => <button key={v.id} onClick={async () => window.open((await api.get(`/company/documents/${v.id}/url`)).url, '_blank', 'noopener')} className="flex w-full justify-between rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-elevated"><span>v{v.version} · {v.fileName}</span><span className="text-subtle">{v.uploadedByName} · {date(v.createdAt)}</span></button>)}</div>}
        {doc.kind !== 'PHOTO' && <div><h4 className="label mb-2">Upload a new version</h4><div className="flex gap-2"><Input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /><Button icon={<Play className="h-4 w-4" />} disabled={!file} onClick={uploadVersion}>Upload</Button></div></div>}
      </div>}
    </Drawer>
  );
}
