import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, GitBranch, Plus, Save, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, humanize, money, number, pct } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, CardHeader, Field, Input, LockedFeature, Skeleton, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { EntitySelect, LineItems } from '@/components/forms/Form';
import { useConfirm } from '@/components/ui/overlay';

const BOQ_CATEGORIES = ['Earthwork', 'Excavation', 'Foundation', 'Concrete', 'Reinforcement', 'Masonry', 'Plastering', 'Roofing', 'Flooring', 'Electrical', 'Plumbing', 'Painting', 'Finishing'];
const COST_CATEGORIES = ['MATERIAL', 'LABOUR', 'EQUIPMENT', 'TRANSPORT', 'SITE_OPERATIONS', 'OTHER', 'INDIRECT'];
const n = (v: unknown) => Number(v || 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Same formula as the server engine (server recalculates and is authoritative). */
function calc(items: any[], discountPct: number, contingencyPct: number) {
  const line = (i: any) => { const rate = n(i.materialRate) + n(i.labourRate) + n(i.equipmentRate) + n(i.otherRate); const base = r2(n(i.quantity) * rate); return { base, tax: r2((base * n(i.taxPct)) / 100) }; };
  const subtotal = r2(items.reduce((s, i) => s + line(i).base, 0));
  const tax = r2(items.reduce((s, i) => s + line(i).tax, 0));
  const discount = r2((subtotal * discountPct) / 100);
  const contingency = r2(((subtotal - discount) * contingencyPct) / 100);
  const comp = (k: string) => r2(items.reduce((s, i) => s + n(i.quantity) * n(i[k]), 0));
  return { subtotal, tax, discount, contingency, grand: r2(subtotal - discount + contingency + tax), material: comp('materialRate'), labour: comp('labourRate'), equipment: comp('equipmentRate'), other: comp('otherRate'), line };
}

export function BoqPage() {
  const { hasFeature } = useAuth();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const projectId = sp.get('projectId') ?? '';
  const list = useGet<any[]>('/company/boq', { projectId: projectId || undefined });
  const variance = useGet<any[]>(projectId ? '/company/boq/consumption-variance' : null, { projectId });
  if (!hasFeature('boq')) return <LockedFeature feature="BOQ & estimation" />;
  const hasEditable = (list.data ?? []).some((v) => v.projectId === projectId && v.status !== 'SUPERSEDED');
  return (
    <>
      <PageHeader title="BOQ & estimation" subtitle="Bills of quantities with material, labour and equipment components, revisions and variance"
        actions={<>
          <EntitySelect className="w-64" endpoint="/company/projects" value={projectId} onChange={(v) => setSp(v ? { projectId: v } : {})} placeholder="All projects" />
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} disabled={!projectId || hasEditable} title={!projectId ? 'Select a project' : hasEditable ? 'Edit or revise the existing BOQ' : undefined} onClick={() => nav(`/app/boq/new?projectId=${projectId}`)}>New BOQ</Button>
        </>} />
      <DataTable id="boq" rows={list.data ?? []} loading={list.isLoading} onRowClick={(r) => nav(`/app/boq/${r.id}`)} columns={[
        { key: 'projectName', label: 'Project' }, { key: 'title', label: 'BOQ' }, { key: 'version', label: 'Version', render: (r) => `v${r.version}` }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        { key: 'items', label: 'Items', align: 'right' }, { key: 'subtotal', label: 'Subtotal', align: 'right', render: (r) => money(r.subtotal) }, { key: 'grandTotal', label: 'Final estimate', align: 'right', render: (r) => <b>{money(r.grandTotal)}</b> },
        { key: 'revisionReason', label: 'Revision reason' }, { key: 'approvedAt', label: 'Approved', render: (r) => (r.approvedAt ? `${date(r.approvedAt)} · ${r.approvedByName}` : '—') },
      ]} />
      {projectId && (
        <Card className="mt-4"><CardHeader title="Material consumption vs BOQ" subtitle="Approved BOQ quantities for linked materials compared with actual consumption + wastage" />
          <DataTable bare id="boq-var" rows={variance.data ?? []} loading={variance.isLoading} columns={[
            { key: 'name', label: 'Material' }, { key: 'plannedQty', label: 'BOQ qty', align: 'right', render: (r) => `${number(r.plannedQty)} ${r.unit}` }, { key: 'consumed', label: 'Consumed', align: 'right', render: (r) => number(r.consumed) },
            { key: 'wastage', label: 'Wastage', align: 'right', render: (r) => number(r.wastage) }, { key: 'varianceQty', label: 'Variance', align: 'right', render: (r) => <span className={n(r.varianceQty) > 0 ? 'text-bad' : 'text-good'}>{number(r.varianceQty)}</span> },
            { key: 'utilizationPct', label: 'Used', align: 'right', render: (r) => pct(r.utilizationPct, 0) }, { key: 'actualValue', label: 'Actual value', align: 'right', render: (r) => money(r.actualValue) },
          ]} />
        </Card>
      )}
    </>
  );
}

export function BoqEditorPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const isNew = id === 'new';
  const q = useGet<any>(isNew ? null : `/company/boq/${id}`);
  const cmp = useGet<any>(!isNew && q.data?.version.parentId ? `/company/boq/${id}/compare` : null);
  const projectId = isNew ? sp.get('projectId') : q.data?.version.projectId;
  const stages = useGet<any[]>(projectId ? '/company/stages' : null, { projectId });
  const [title, setTitle] = useState('Main BOQ');
  const [disc, setDisc] = useState(0);
  const [cont, setCont] = useState(3);
  const [items, setItems] = useState<any[]>([{ category: 'Concrete', description: '', quantity: 1, unit: 'cum', materialRate: 0, labourRate: 0, equipmentRate: 0, otherRate: 0, taxPct: 18 }]);
  const [reason, setReason] = useState('');
  const [tab, setTab] = useState<'items' | 'compare'>('items');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    const v = q.data.version;
    setTitle(v.title); setDisc(n(v.discountPct)); setCont(n(v.contingencyPct)); setReason(v.revisionReason ?? '');
    setItems(q.data.items.map((i: any) => ({ ...i, stageId: i.stageId ?? '', materialId: i.materialId ?? '' })));
  }, [q.data]);
  const totals = useMemo(() => calc(items, disc, cont), [items, disc, cont]);
  const v = q.data?.version;
  const readOnly = !!v && v.status !== 'DRAFT';
  const payload = () => ({ title, discountPct: disc, contingencyPct: cont, revisionReason: reason || undefined, items: items.map((i) => ({ category: i.category, itemCode: i.itemCode || null, description: i.description, quantity: n(i.quantity), unit: i.unit, materialRate: n(i.materialRate), labourRate: n(i.labourRate), equipmentRate: n(i.equipmentRate), otherRate: n(i.otherRate), taxPct: n(i.taxPct), stageId: i.stageId || null, materialId: i.materialId || null })) });
  const refresh = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/boq') });
  const save = async () => {
    setBusy(true);
    try {
      if (isNew) { const r = await api.post('/company/boq', { ...payload(), projectId }); toast.success('BOQ created'); nav(`/app/boq/${r.id}`, { replace: true }); }
      else { await api.put(`/company/boq/${id}`, payload()); toast.success('BOQ saved'); refresh(); }
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!isNew && !q.data) return <Skeleton className="h-96" />;
  return (
    <>
      <PageHeader crumbs={[{ label: 'BOQ & estimation', to: '/app/boq' }, { label: isNew ? 'New BOQ' : `${v.projectName} · v${v.version}` }]} title={isNew ? 'New bill of quantities' : v.title}
        subtitle={v && <span className="flex items-center gap-2">{v.projectName} · version {v.version} <StatusBadge status={v.status} /></span>}
        actions={<>
          {!readOnly && <Button variant="primary" icon={<Save className="h-4 w-4" />} loading={busy} onClick={save}>Save draft</Button>}
          {v?.status === 'DRAFT' && <Button icon={<CheckCircle2 className="h-4 w-4" />} onClick={async () => { if ((await confirm({ title: 'Approve this BOQ?', description: 'Approved BOQs cannot be edited — changes require a revision. The previously approved version becomes superseded.' })).ok) { await save(); await api.post(`/company/boq/${id}/approve`); toast.success('BOQ approved'); refresh(); } }}>Approve</Button>}
          {v?.status === 'APPROVED' && <>
            <Button icon={<GitBranch className="h-4 w-4" />} onClick={async () => { const r = await confirm({ title: 'Create a revision', description: 'A new draft version is created from this BOQ.', requireReason: true, reasonLabel: 'Revision reason' }); if (r.ok) { try { const nv = await api.post(`/company/boq/${id}/revise`, { ...payload(), reason: r.reason }); toast.success('Revision created'); nav(`/app/boq/${nv.id}`); } catch (e: any) { toast.error(e.message); } } }}>Revise</Button>
            <Button icon={<Wallet className="h-4 w-4" />} onClick={async () => { if ((await confirm({ title: 'Create project budget from this BOQ?', description: 'Creates a new active budget version from material, labour, equipment and other components (excluding recoverable GST).' })).ok) { await api.post(`/company/boq/${id}/to-budget`); toast.success('Budget created'); nav(`/app/budgets?projectId=${v.projectId}`); } }}>Convert to budget</Button>
          </>}
        </>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {[['Material', totals.material], ['Labour', totals.labour], ['Equipment', totals.equipment], ['Other', totals.other], ['Subtotal', totals.subtotal], ['Discount', -totals.discount], ['Contingency', totals.contingency], ['Final estimate', totals.grand]].map(([l, val], i) => <StatCard key={l as string} label={l as string} value={money(val)} delay={i * 15} tone={l === 'Final estimate' ? 'accent' : 'neutral'} />)}
      </div>
      <Card className="mt-4 p-5" reveal={false}>
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <Field label="Title"><Input value={title} disabled={readOnly} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Discount %"><Input type="number" value={disc} disabled={readOnly} onChange={(e) => setDisc(n(e.target.value))} /></Field>
          <Field label="Contingency %"><Input type="number" value={cont} disabled={readOnly} onChange={(e) => setCont(n(e.target.value))} /></Field>
          <Field label="Revision reason"><Input value={reason} disabled={readOnly} onChange={(e) => setReason(e.target.value)} placeholder={v?.parentId ? 'Why this revision' : 'Original BOQ'} /></Field>
        </div>
        {v?.parentId && <Tabs className="mb-3" value={tab} onChange={setTab} tabs={[{ value: 'items', label: 'Items' }, { value: 'compare', label: `Compare with v${cmp.data?.parent?.version ?? ''}` }]} />}
        {tab === 'compare' && cmp.data ? (
          <DataTable bare id="boq-cmp" rows={cmp.data.rows} columns={[
            { key: 'description', label: 'Item', render: (r) => <div>{r.description}<div className="text-[11px] text-subtle">{r.itemCode}</div></div> }, { key: 'change', label: 'Change', render: (r) => <Badge tone={r.change === 'ADDED' ? 'good' : r.change === 'REMOVED' ? 'bad' : r.change === 'CHANGED' ? 'warn' : 'neutral'}>{humanize(r.change)}</Badge> },
            { key: 'previousQuantity', label: 'Prev qty', align: 'right', render: (r) => number(r.previousQuantity) }, { key: 'newQuantity', label: 'New qty', align: 'right', render: (r) => number(r.newQuantity) },
            { key: 'previousRate', label: 'Prev rate', align: 'right', render: (r) => money(r.previousRate) }, { key: 'newRate', label: 'New rate', align: 'right', render: (r) => money(r.newRate) },
            { key: 'costDifference', label: 'Cost difference', align: 'right', render: (r) => <span className={n(r.costDifference) > 0 ? 'text-bad' : n(r.costDifference) < 0 ? 'text-good' : ''}>{money(r.costDifference)}</span> },
          ]} />
        ) : readOnly ? (
          <DataTable bare id="boq-items" rows={items} columns={[
            { key: 'category', label: 'Category' }, { key: 'itemCode', label: 'Code' }, { key: 'description', label: 'Description', className: 'max-w-xs' }, { key: 'quantity', label: 'Qty', align: 'right', render: (r) => `${number(r.quantity)} ${r.unit}` },
            { key: 'materialRate', label: 'Material', align: 'right', render: (r) => money(r.materialRate) }, { key: 'labourRate', label: 'Labour', align: 'right', render: (r) => money(r.labourRate) }, { key: 'equipmentRate', label: 'Equip.', align: 'right', render: (r) => money(r.equipmentRate) },
            { key: 'unitRate', label: 'Unit rate', align: 'right', render: (r) => money(r.unitRate) }, { key: 'baseAmount', label: 'Base', align: 'right', render: (r) => money(r.baseAmount) }, { key: 'total', label: 'Total', align: 'right', render: (r) => <b>{money(r.total)}</b> },
          ]} />
        ) : (
          <LineItems lines={items} onChange={setItems} total={(l) => totals.line(l).base + totals.line(l).tax}
            newLine={() => ({ category: items[items.length - 1]?.category ?? 'Concrete', description: '', quantity: 1, unit: 'cum', materialRate: 0, labourRate: 0, equipmentRate: 0, otherRate: 0, taxPct: 18 })}
            cols={[
              { key: 'category', label: 'Category', type: 'select', options: BOQ_CATEGORIES.map((c) => ({ value: c, label: c })), width: '130px' }, { key: 'itemCode', label: 'Code', width: '80px' }, { key: 'description', label: 'Description', width: '220px' },
              { key: 'quantity', label: 'Qty', type: 'number', width: '80px' }, { key: 'unit', label: 'Unit', width: '64px' }, { key: 'materialRate', label: 'Material ₹', type: 'money', width: '92px' }, { key: 'labourRate', label: 'Labour ₹', type: 'money', width: '88px' },
              { key: 'equipmentRate', label: 'Equip. ₹', type: 'money', width: '84px' }, { key: 'otherRate', label: 'Other ₹', type: 'money', width: '80px' }, { key: 'taxPct', label: 'GST %', type: 'number', width: '64px' },
              { key: 'stageId', label: 'Stage', type: 'select', options: [{ value: '', label: '—' }, ...(stages.data ?? []).map((s) => ({ value: s.id, label: s.name }))], width: '120px' },
              { key: 'materialId', label: 'Material link', type: 'entity', endpoint: '/company/materials', width: '150px' },
            ]}
            footer={<span className="text-[12.5px] text-muted">GST {money(totals.tax)} · <b className="text-fg">Final {money(totals.grand)}</b></span>} />
        )}
      </Card>
    </>
  );
}

export function BudgetsPage() {
  const [sp, setSp] = useSearchParams();
  const qc = useQueryClient();
  const projectId = sp.get('projectId') ?? '';
  const q = useGet<any>(projectId ? '/company/budgets' : null, { projectId });
  const bva = useGet<any>(projectId ? `/company/projects/${projectId}/budget-vs-actual` : null);
  const proj = useGet<any>(projectId ? `/company/projects/${projectId}` : null);
  const [lines, setLines] = useState<any[] | null>(null);
  const [reason, setReason] = useState('');
  const total = (lines ?? []).reduce((s, l) => s + n(l.amount), 0);
  return (
    <>
      <PageHeader title="Project budgets" subtitle="Budgets at project, site, stage and cost-category level — every revision is versioned"
        actions={<>
          <EntitySelect className="w-64" endpoint="/company/projects" value={projectId} onChange={(v) => { setSp(v ? { projectId: v } : {}); setLines(null); }} placeholder="Select a project" />
          {projectId && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setLines(q.data?.lines?.length ? q.data.lines.map((l: any) => ({ siteId: l.siteId ?? '', stageId: l.stageId ?? '', category: l.category, amount: l.amount })) : [{ category: 'MATERIAL', amount: 0, siteId: '', stageId: '' }])}>{q.data?.active ? 'Revise budget' : 'Create budget'}</Button>}
        </>} />
      {!projectId ? <Card className="p-10 text-center text-muted">Select a project to view and manage its budget.</Card> : (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-4 xl:col-span-2">
            {lines ? (
              <Card className="p-5" reveal={false}>
                <h3 className="label mb-3">New budget version</h3>
                <LineItems lines={lines} onChange={setLines} newLine={() => ({ category: 'LABOUR', amount: 0, siteId: '', stageId: '' })} cols={[
                  { key: 'category', label: 'Cost category', type: 'select', options: COST_CATEGORIES.map((c) => ({ value: c, label: humanize(c) })) },
                  { key: 'siteId', label: 'Site (optional)', type: 'select', options: [{ value: '', label: 'All sites' }, ...(proj.data?.sites ?? []).map((s: any) => ({ value: s.id, label: s.name }))] },
                  { key: 'stageId', label: 'Stage (optional)', type: 'select', options: [{ value: '', label: 'All stages' }, ...(proj.data?.stages ?? []).map((s: any) => ({ value: s.id, label: s.name }))] },
                  { key: 'amount', label: 'Amount ₹', type: 'money' },
                ]} footer={<b>{money(total)}</b>} />
                <div className="mt-3 flex gap-2"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for this version" /><Button variant="ghost" onClick={() => setLines(null)}>Cancel</Button>
                  <Button variant="primary" onClick={async () => { try { await api.post('/company/budgets', { projectId, reason, lines: lines.map((l) => ({ category: l.category, amount: n(l.amount), siteId: l.siteId || null, stageId: l.stageId || null })) }); toast.success('Budget version approved'); setLines(null); qc.invalidateQueries(); } catch (e: any) { toast.error(e.message); } }}>Approve budget</Button></div>
              </Card>
            ) : (
              <Card><CardHeader title="Active budget" subtitle={q.data?.active ? `Version ${q.data.active.version} · ${money(q.data.active.total)}` : 'No budget yet'} />
                <DataTable bare id="budget-lines" searchable={false} rows={q.data?.lines ?? []} loading={q.isLoading} columns={[{ key: 'category', label: 'Category', render: (r) => humanize(r.category) }, { key: 'siteName', label: 'Site', render: (r) => r.siteName ?? 'All' }, { key: 'stageName', label: 'Stage', render: (r) => r.stageName ?? 'All' }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }]} />
              </Card>
            )}
            <Card><CardHeader title="Budget vs actual" />
              <DataTable bare id="budget-bva" searchable={false} rows={bva.data?.byCategory ?? []} columns={[{ key: 'category', label: 'Category', render: (r) => humanize(r.category) }, { key: 'budget', label: 'Budget', align: 'right', render: (r) => money(r.budget) }, { key: 'actual', label: 'Actual', align: 'right', render: (r) => money(r.actual) }, { key: 'variance', label: 'Remaining', align: 'right', render: (r) => <span className={r.variance > 0 ? 'text-bad' : 'text-good'}>{money(-r.variance)}</span> }, { key: 'utilization', label: 'Used', align: 'right', render: (r) => pct(r.utilization, 0) }]} />
            </Card>
          </div>
          <Card className="p-5"><h3 className="label mb-3">Version history</h3>
            {(q.data?.versions ?? []).map((v: any) => <div key={v.id} className="flex items-center justify-between border-b border-line py-2 text-[12.5px] last:border-0"><div><b>v{v.version}</b> · {v.reason}<div className="text-[11px] text-subtle">{v.createdByName} · {date(v.createdAt)}</div></div><div className="text-right">{money(v.total)}<div><StatusBadge status={v.status} /></div></div></div>)}
            {!q.data?.versions?.length && <p className="text-muted">No versions yet.</p>}
          </Card>
        </div>
      )}
    </>
  );
}

