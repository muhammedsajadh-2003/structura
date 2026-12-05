import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, CheckCircle2, ClipboardCheck, PackagePlus, Plus, ShoppingCart, SlidersHorizontal, Truck, Undo2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, date, dateTime, humanize, money, moneyShort, number, todayIso } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, CardHeader, Field, Input, Select, Skeleton, StatusBadge, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { Drawer, Modal, useConfirm } from '@/components/ui/overlay';
import { EntitySelect, FormModal, LineItems, type FieldDef } from '@/components/forms/Form';

const MATERIAL_CATEGORIES = ['Cement', 'Steel', 'Sand', 'Aggregate', 'Bricks', 'Blocks', 'Tiles', 'Paint', 'Electrical materials', 'Plumbing materials', 'Roofing materials', 'Wood', 'Hardware', 'Other materials'];
const MATERIAL_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Material name', required: true }, { name: 'code', label: 'Code', placeholder: 'Auto-generated if empty' }, { name: 'category', label: 'Category', type: 'select', options: MATERIAL_CATEGORIES.map((c) => ({ value: c, label: c })), required: true },
  { name: 'unit', label: 'Unit', required: true, placeholder: 'bag, kg, cft, nos…' }, { name: 'standardRate', label: 'Standard rate', type: 'money' }, { name: 'gstRate', label: 'GST %', type: 'number' },
  { name: 'minStock', label: 'Minimum stock', type: 'number' }, { name: 'reorderQty', label: 'Reorder quantity', type: 'number' }, { name: 'preferredSupplierId', label: 'Preferred supplier', type: 'entity', endpoint: '/company/suppliers' },
  { name: 'hsnCode', label: 'HSN code' }, { name: 'active', label: 'Status', type: 'switch', placeholder: 'Active' }, { name: 'description', label: 'Description', type: 'textarea' }, { name: 'specifications', label: 'Specifications', type: 'textarea' },
];
const n = (v: unknown) => Number(v || 0);

export function MaterialsPage() {
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const [category, setCategory] = useState('');
  const [low, setLow] = useState(sp.get('lowStock') === '1');
  const [edit, setEdit] = useState<any | null>(null);
  const [view, setView] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Material catalogue" subtitle="Materials, units, standard rates and reorder levels" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ active: true, gstRate: 18, minStock: 0, reorderQty: 0, standardRate: 0 })}>New material</Button>} />
      <DataTable id="materials" endpoint="/company/materials" params={{ category, lowStock: low ? 1 : undefined }} onRowClick={(r) => setView(r.id)} rowActions={(r) => [{ label: 'Edit', onClick: () => setEdit(r) }, { label: 'Stock & ledger', onClick: () => setView(r.id) }]}
        toolbar={<>
          <Select className="w-auto" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="All categories" options={MATERIAL_CATEGORIES.map((c) => ({ value: c, label: c }))} />
          <Button size="sm" variant={low ? 'primary' : 'secondary'} onClick={() => setLow((x) => !x)}>Low stock only</Button>
        </>}
        columns={[
          { key: 'name', label: 'Material', sort: 'name', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.code} · {r.category}</div></div> },
          { key: 'unit', label: 'Unit' }, { key: 'standardRate', label: 'Std. rate', align: 'right', render: (r) => money(r.standardRate) },
          { key: 'stockQty', label: 'Stock', align: 'right', sort: 'stock', render: (r) => <span className={cn(n(r.minStock) > 0 && n(r.stockQty) < n(r.minStock) && 'font-medium text-bad')}>{number(r.stockQty)}</span> },
          { key: 'minStock', label: 'Min.', align: 'right', render: (r) => number(r.minStock) }, { key: 'stockValue', label: 'Value', align: 'right', sort: 'value', render: (r) => money(r.stockValue) },
          { key: 'preferredSupplierName', label: 'Preferred supplier' }, { key: 'active', label: 'Status', render: (r) => <StatusBadge status={r.active ? 'ACTIVE' : 'INACTIVE'} /> },
        ]} />
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit material' : 'New material'} fields={MATERIAL_FIELDS} initial={edit ?? {}}
        onSubmit={async (v) => { if (edit?.id) await api.put(`/company/materials/${edit.id}`, v); else await api.post('/company/materials', v); toast.success('Material saved'); qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/company/materials') }); }} />
      <MaterialDrawer id={view} onClose={() => setView(null)} />
    </>
  );
}

function MaterialDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/materials/${id}/stock` : null);
  const m = q.data?.material;
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-3xl" title={m ? `${m.name} · ${m.code}` : 'Material'} subtitle={m && `${m.category} · ${m.unit} · standard ${money(m.standardRate)}`}>
      {!q.data ? <Skeleton className="h-40" /> : (
        <div className="space-y-5">
          <div><h4 className="label mb-2">Stock by location</h4>
            <DataTable bare id="mat-bal" searchable={false} rows={q.data.balances} columns={[{ key: 'warehouse', label: 'Location', render: (r) => <div>{r.warehouse}<div className="text-[11px] text-subtle">{humanize(r.type)}</div></div> }, { key: 'quantity', label: 'Qty', align: 'right', render: (r) => number(r.quantity) }, { key: 'value', label: 'Value', align: 'right', render: (r) => money(r.value) }, { key: 'lastReceivedAt', label: 'Last received', render: (r) => date(r.lastReceivedAt) }]} />
          </div>
          <div><h4 className="label mb-2">Inventory ledger</h4>
            <DataTable bare id="mat-ledger" rows={q.data.ledger} columns={[{ key: 'txnDate', label: 'Date', render: (r) => date(r.txnDate) }, { key: 'txnType', label: 'Type', render: (r) => humanize(r.txnType) }, { key: 'warehouse', label: 'Location' }, { key: 'qtyIn', label: 'In', align: 'right', render: (r) => (n(r.qtyIn) ? number(r.qtyIn) : '') }, { key: 'qtyOut', label: 'Out', align: 'right', render: (r) => (n(r.qtyOut) ? number(r.qtyOut) : '') }, { key: 'balanceQty', label: 'Balance', align: 'right', render: (r) => number(r.balanceQty) }, { key: 'unitCost', label: 'Unit cost', align: 'right', render: (r) => money(r.unitCost) }]} />
          </div>
        </div>
      )}
    </Drawer>
  );
}

type InvTab = 'balances' | 'ledger' | 'warehouses' | 'dispatches' | 'consumption' | 'adjustments' | 'verifications';
export function InventoryPage() {
  const { hasFeature } = useAuth();
  const qc = useQueryClient();
  const summary = useGet<any>('/company/inventory/summary');
  const whs = useGet<any[]>('/company/warehouses');
  const [tab, setTab] = useState<InvTab>('balances');
  const [wh, setWh] = useState('');
  const [op, setOp] = useState<'opening' | 'transfer' | 'adjust' | 'verify' | 'warehouse' | null>(null);
  const reload = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/company') });
  const balances = useGet<any[]>(tab === 'balances' ? '/company/inventory/balances' : null, { warehouseId: wh || undefined });
  const adv = hasFeature('inventory');
  const s = summary.data;
  return (
    <>
      <PageHeader title="Inventory" subtitle="Stock across company warehouses, project stores and site storage — every movement is a ledger transaction"
        actions={<>
          <Button icon={<PackagePlus className="h-4 w-4" />} onClick={() => setOp('opening')}>Opening stock</Button>
          <Button icon={<ArrowLeftRight className="h-4 w-4" />} disabled={!adv} title={adv ? undefined : 'Advanced inventory is not in your plan'} onClick={() => setOp('transfer')}>Transfer</Button>
          <Button icon={<SlidersHorizontal className="h-4 w-4" />} disabled={!adv} onClick={() => setOp('adjust')}>Adjust</Button>
          <Button icon={<ClipboardCheck className="h-4 w-4" />} disabled={!adv} onClick={() => setOp('verify')}>Physical verification</Button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label="Stock value" value={s ? moneyShort(s.stockValue) : '—'} loading={!s} /><StatCard label="In transit" value={s ? moneyShort(s.inTransitValue) : '—'} loading={!s} tone="info" />
        <StatCard label="Active materials" value={s?.materials ?? '—'} loading={!s} tone="neutral" /><StatCard label="Low stock" value={s?.lowStock ?? '—'} loading={!s} tone="bad" to="/app/materials?lowStock=1" />
        <StatCard label="Consumed this month" value={s ? moneyShort(s.consumedThisMonth) : '—'} loading={!s} tone="good" /><StatCard label="Wastage this month" value={s ? moneyShort(s.wastageThisMonth) : '—'} loading={!s} tone="warn" />
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'balances', label: 'Stock balances' }, { value: 'ledger', label: 'Ledger' }, { value: 'warehouses', label: 'Locations' }, { value: 'dispatches', label: 'Dispatches' }, { value: 'consumption', label: 'Consumption' }, { value: 'adjustments', label: 'Adjustments' }, { value: 'verifications', label: 'Verifications' }]} />
      {tab === 'balances' && <DataTable id="inv-bal" rows={balances.data ?? []} loading={balances.isLoading}
        toolbar={<Select className="w-auto" value={wh} onChange={(e) => setWh(e.target.value)} placeholder="All locations" options={(whs.data ?? []).map((w) => ({ value: w.id, label: `${w.name} (${humanize(w.type)})` }))} />}
        columns={[{ key: 'warehouseName', label: 'Location', render: (r) => <div>{r.warehouseName}<div className="text-[11px] text-subtle">{humanize(r.warehouseType)}</div></div> }, { key: 'materialName', label: 'Material', render: (r) => <div>{r.materialName}<div className="text-[11px] text-subtle">{r.materialCode}</div></div> },
          { key: 'quantity', label: 'Qty', align: 'right', render: (r) => <span className={cn(n(r.minStock) > 0 && r.warehouseType !== 'TRANSIT' && n(r.quantity) < n(r.minStock) && 'text-warn')}>{number(r.quantity)} {r.unit}</span> }, { key: 'avgCost', label: 'Avg cost (WAC)', align: 'right', render: (r) => money(r.avgCost) },
          { key: 'value', label: 'Value', align: 'right', render: (r) => money(r.value) }, { key: 'lastTxnAt', label: 'Last movement', render: (r) => ago(r.lastTxnAt) }]} />}
      {tab === 'ledger' && <DataTable id="inv-ledger" endpoint="/company/inventory/ledger" pageSize={25} columns={[
        { key: 'txnDate', label: 'Date', sort: 'date', render: (r) => date(r.txnDate) }, { key: 'txnNumber', label: 'Txn' }, { key: 'txnType', label: 'Type', render: (r) => <Badge tone={n(r.qtyIn) ? 'good' : 'warn'}>{humanize(r.txnType)}</Badge> },
        { key: 'materialName', label: 'Material' }, { key: 'warehouseName', label: 'Location' }, { key: 'qtyIn', label: 'In', align: 'right', render: (r) => (n(r.qtyIn) ? number(r.qtyIn) : '') }, { key: 'qtyOut', label: 'Out', align: 'right', render: (r) => (n(r.qtyOut) ? number(r.qtyOut) : '') },
        { key: 'balanceQty', label: 'Balance', align: 'right', render: (r) => number(r.balanceQty) }, { key: 'value', label: 'Value', align: 'right', sort: 'value', render: (r) => money(r.value) }, { key: 'projectName', label: 'Project', defaultHidden: true }, { key: 'notes', label: 'Notes', defaultHidden: true }, { key: 'createdByName', label: 'By' },
      ]} />}
      {tab === 'warehouses' && <DataTable id="inv-wh" rows={whs.data ?? []} toolbar={<Button size="sm" disabled={!adv} icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOp('warehouse')}>New warehouse</Button>} columns={[
        { key: 'name', label: 'Location' }, { key: 'type', label: 'Type', render: (r) => <Badge tone={r.type === 'SITE' ? 'accent' : r.type === 'TRANSIT' ? 'info' : 'neutral'}>{humanize(r.type)}</Badge> }, { key: 'projectName', label: 'Project' }, { key: 'siteName', label: 'Site' },
        { key: 'materials', label: 'Materials', align: 'right' }, { key: 'stockValue', label: 'Value', align: 'right', render: (r) => money(r.stockValue) }, { key: 'active', label: 'Status', render: (r) => <StatusBadge status={r.active ? 'ACTIVE' : 'INACTIVE'} /> },
      ]} />}
      {tab === 'dispatches' && <DataTable id="inv-dsp" endpoint="/company/dispatches" columns={[
        { key: 'dispatchNumber', label: 'Dispatch' }, { key: 'requestNumber', label: 'Request' }, { key: 'fromWarehouse', label: 'From' }, { key: 'siteName', label: 'To site' }, { key: 'vehicle', label: 'Vehicle' },
        { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'dispatchedAt', label: 'Dispatched', sort: 'dispatchedAt', render: (r) => dateTime(r.dispatchedAt) }, { key: 'receivedAt', label: 'Received', render: (r) => dateTime(r.receivedAt) },
      ]} />}
      {tab === 'consumption' && <DataTable id="inv-con" endpoint="/company/consumption" columns={[
        { key: 'consumptionDate', label: 'Date', sort: 'date', render: (r) => date(r.consumptionDate) }, { key: 'consumptionNumber', label: 'No.' }, { key: 'siteName', label: 'Site' }, { key: 'workCategory', label: 'Work' },
        { key: 'items', label: 'Materials', render: (r) => <div className="text-[12px]">{r.items.map((i: any) => `${i.material}: ${number(i.quantity)}${n(i.wastage) ? ` (+${number(i.wastage)} waste)` : ''} ${i.unit}`).join(' · ')}</div> },
        { key: 'totalValue', label: 'Value', align: 'right', sort: 'value', render: (r) => money(r.totalValue) }, { key: 'recordedByName', label: 'By' },
      ]} />}
      {tab === 'adjustments' && <AdjustmentsList />}
      {tab === 'verifications' && <VerificationsList />}
      <OpModals op={op} onClose={() => setOp(null)} warehouses={whs.data ?? []} reload={reload} />
    </>
  );
}

function AdjustmentsList() {
  const q = useGet<any[]>('/company/inventory/adjustments');
  return <DataTable id="inv-adj" rows={q.data ?? []} loading={q.isLoading} columns={[{ key: 'adjDate', label: 'Date', render: (r) => date(r.adjDate) }, { key: 'number', label: 'No.' }, { key: 'type', label: 'Type', render: (r) => humanize(r.type) }, { key: 'materialName', label: 'Material' }, { key: 'warehouseName', label: 'Location' }, { key: 'quantity', label: 'Qty', align: 'right', render: (r) => `${number(r.quantity)} ${r.unit}` }, { key: 'reason', label: 'Reason' }, { key: 'createdByName', label: 'By' }]} />;
}
function VerificationsList() {
  const q = useGet<any[]>('/company/inventory/verifications');
  return <DataTable id="inv-ver" rows={q.data ?? []} loading={q.isLoading} columns={[{ key: 'verifiedOn', label: 'Date', render: (r) => date(r.verifiedOn) }, { key: 'number', label: 'No.' }, { key: 'warehouseName', label: 'Location' }, { key: 'differences', label: 'Differences', align: 'right' }, { key: 'lines', label: 'Lines', render: (r) => <div className="text-[12px]">{r.lines.filter((l: any) => n(l.difference)).map((l: any) => `${l.material}: ${number(l.systemQty)}→${number(l.physicalQty)}`).join(' · ') || 'All matched'}</div> }, { key: 'createdByName', label: 'By' }]} />;
}

function OpModals({ op, onClose, warehouses, reload }: { op: string | null; onClose: () => void; warehouses: any[]; reload: () => void }) {
  const [wh, setWh] = useState('');
  const [to, setTo] = useState('');
  const [lines, setLines] = useState<any[]>([{ materialId: '', quantity: '', unitCost: '' }]);
  const [counts, setCounts] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const balances = useGet<any[]>(op === 'verify' && wh ? '/company/inventory/balances' : null, { warehouseId: wh, nonZero: false });
  const usable = warehouses.filter((w) => w.type !== 'TRANSIT');
  const opts = usable.map((w) => ({ value: w.id, label: `${w.name} (${humanize(w.type)})` }));
  const close = () => { setWh(''); setTo(''); setLines([{ materialId: '', quantity: '', unitCost: '' }]); setCounts([]); onClose(); };
  const run = async (fn: () => Promise<unknown>, msg: string) => { setBusy(true); try { await fn(); toast.success(msg); reload(); close(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } };
  const matCol = { key: 'materialId', label: 'Material', type: 'entity' as const, endpoint: '/company/materials', width: '260px' };
  return (
    <>
      <Modal open={op === 'opening' || op === 'transfer'} onClose={close} size="lg" title={op === 'opening' ? 'Record opening stock' : 'Transfer stock between locations'} description={op === 'transfer' ? 'Moves stock at weighted-average cost (no P&L impact).' : 'Posts Inventory against Opening Balance Equity.'}
        footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="primary" loading={busy} disabled={!wh || (op === 'transfer' && !to)} onClick={() => run(() => op === 'opening'
          ? api.post('/company/inventory/opening', { warehouseId: wh, items: lines.filter((l) => l.materialId).map((l) => ({ materialId: l.materialId, quantity: n(l.quantity), unitCost: n(l.unitCost) })) })
          : api.post('/company/inventory/transfers', { fromWarehouseId: wh, toWarehouseId: to, date: todayIso(), items: lines.filter((l) => l.materialId).map((l) => ({ materialId: l.materialId, quantity: n(l.quantity) })) }), op === 'opening' ? 'Opening stock recorded' : 'Stock transferred')}>Post</Button></>}>
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <Field label={op === 'transfer' ? 'From' : 'Location'}><Select value={wh} onChange={(e) => setWh(e.target.value)} placeholder="Select…" options={opts} /></Field>
          {op === 'transfer' && <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)} placeholder="Select…" options={opts.filter((o) => o.value !== wh)} /></Field>}
        </div>
        <LineItems lines={lines} onChange={setLines} newLine={() => ({ materialId: '', quantity: '', unitCost: '' })} cols={op === 'opening' ? [matCol, { key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'unitCost', label: 'Unit cost ₹', type: 'money' }] : [matCol, { key: 'quantity', label: 'Quantity', type: 'number' }]} />
      </Modal>
      <FormModal open={op === 'adjust'} onClose={close} size="md" title="Stock adjustment" description="Damage/wastage at site storage is charged to the project; other adjustments go to inventory adjustments."
        fields={[{ name: 'warehouseId', label: 'Location', type: 'select', options: opts, required: true, span: 2 }, { name: 'materialId', label: 'Material', type: 'entity', endpoint: '/company/materials', required: true, span: 2 },
          { name: 'type', label: 'Type', type: 'select', options: ['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE', 'WASTAGE', 'RETURN'], required: true }, { name: 'quantity', label: 'Quantity', type: 'number', required: true },
          { name: 'unitCost', label: 'Unit cost (inbound, optional)', type: 'money', showIf: (v) => v.type === 'ADJUSTMENT_IN' }, { name: 'date', label: 'Date', type: 'date' }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        initial={{ type: 'ADJUSTMENT_OUT', date: todayIso() }} onSubmit={async (v) => { await api.post('/company/inventory/adjustments', { ...v, unitCost: v.unitCost ?? undefined }); toast.success('Adjustment posted'); reload(); }} />
      <Modal open={op === 'verify'} onClose={close} size="lg" title="Physical stock verification" description="Enter counted quantities. Differences are posted automatically as adjustments."
        footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="primary" loading={busy} disabled={!wh || !counts.length} onClick={() => run(() => api.post('/company/inventory/verifications', { warehouseId: wh, counts: counts.filter((c) => c.physicalQty !== '').map((c) => ({ materialId: c.materialId, physicalQty: n(c.physicalQty) })) }), 'Verification recorded')}>Post verification</Button></>}>
        <Field label="Location" className="mb-4"><Select value={wh} onChange={(e) => { setWh(e.target.value); setCounts([]); }} placeholder="Select…" options={opts} /></Field>
        {wh && (balances.data ?? []).map((b, i) => {
          const c = counts.find((x) => x.materialId === b.materialId);
          return (
            <div key={b.materialId} className="grid grid-cols-[1fr_110px_130px] items-center gap-3 border-b border-line py-2 text-[12.5px]">
              <span>{b.materialName}</span><span className="text-right text-muted">System {number(b.quantity)} {b.unit}</span>
              <Input type="number" placeholder="Counted" value={c?.physicalQty ?? ''} onChange={(e) => setCounts([...counts.filter((x) => x.materialId !== b.materialId), { materialId: b.materialId, physicalQty: e.target.value, i }])} />
            </div>
          );
        })}
      </Modal>
      <FormModal open={op === 'warehouse'} onClose={close} size="md" title="New warehouse" fields={[{ name: 'name', label: 'Name', required: true, span: 2 }, { name: 'type', label: 'Type', type: 'select', options: ['COMPANY', 'PROJECT'], required: true }, { name: 'projectId', label: 'Project', type: 'entity', endpoint: '/company/projects', showIf: (v) => v.type === 'PROJECT' }, { name: 'address', label: 'Address', type: 'textarea' }]}
        initial={{ type: 'COMPANY' }} onSubmit={async (v) => { await api.post('/company/warehouses', v); toast.success('Warehouse created'); reload(); }} />
    </>
  );
}

export function MaterialRequestsPage() {
  const [sp] = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Material requests" subtitle="Requests from site supervisors — review, allocate stock, purchase and dispatch" />
      <DataTable id="mr" endpoint="/company/material-requests" params={{ status }} onRowClick={(r) => setOpen(r.id)}
        toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={[{ value: 'PENDING', label: 'Pending review' }, ...['SUBMITTED', 'UNDER_REVIEW', 'MODIFICATION_REQUESTED', 'PARTIALLY_APPROVED', 'APPROVED', 'REJECTED', 'PROCESSING', 'DISPATCHED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'].map((s) => ({ value: s, label: humanize(s) }))]} />}
        columns={[
          { key: 'requestNumber', label: 'Request' }, { key: 'siteName', label: 'Site', render: (r) => <div>{r.siteName}<div className="text-[11px] text-subtle">{r.projectName}</div></div> }, { key: 'requestedByName', label: 'Requested by' },
          { key: 'items', label: 'Items', align: 'right' }, { key: 'priority', label: 'Priority', sort: 'priority', render: (r) => <StatusBadge status={r.priority} /> }, { key: 'requiredDate', label: 'Required by', sort: 'requiredDate', render: (r) => date(r.requiredDate) },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'createdAt', label: 'Raised', sort: 'createdAt', render: (r) => ago(r.createdAt) },
        ]} />
      <RequestDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function RequestDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/material-requests/${id}` : null);
  const qc = useQueryClient();
  const nav = useNavigate();
  const confirm = useConfirm();
  const [approved, setApproved] = useState<Record<string, string>>({});
  const [dispatch, setDispatch] = useState(false);
  const [fromWh, setFromWh] = useState('');
  const [dq, setDq] = useState<Record<string, string>>({});
  const [vehicle, setVehicle] = useState('');
  const [notes, setNotes] = useState('');
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company') });
  const d = q.data;
  const r = d?.request;
  const reviewable = r && ['SUBMITTED', 'UNDER_REVIEW'].includes(r.status);
  const dispatchable = r && ['APPROVED', 'PARTIALLY_APPROVED', 'PROCESSING', 'DISPATCHED', 'PARTIALLY_RECEIVED'].includes(r.status);
  const review = async (action: string) => {
    try {
      await api.post(`/company/material-requests/${id}/review`, { action, notes: notes || undefined, items: action === 'APPROVE' ? d.items.map((i: any) => ({ itemId: i.id, approvedQty: n(approved[i.id] ?? i.requestedQty) })) : undefined });
      toast.success('Request updated'); setNotes(''); reload();
    } catch (e: any) { toast.error(e.message); }
  };
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-3xl" title={r ? `${r.requestNumber} · ${r.siteName}` : 'Material request'} subtitle={r && <span className="flex items-center gap-2">{r.requestedByName} · {r.workCategory ?? '—'} · required {date(r.requiredDate)} <StatusBadge status={r.priority} /> <StatusBadge status={r.status} /></span>}
      footer={r && <div className="flex w-full flex-wrap justify-end gap-2">
        {reviewable && <>
          <Textarea className="min-h-[40px] w-full" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes to the supervisor" />
          <Button icon={<XCircle className="h-4 w-4" />} onClick={async () => { if ((await confirm({ title: 'Reject this request?', tone: 'danger' })).ok) review('REJECT'); }}>Reject</Button>
          <Button icon={<Undo2 className="h-4 w-4" />} onClick={() => review('REQUEST_MODIFICATION')}>Request changes</Button>
          <Button variant="primary" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => review('APPROVE')}>Approve</Button>
        </>}
        {dispatchable && <>
          <Button icon={<ShoppingCart className="h-4 w-4" />} onClick={() => nav(`/app/purchase-orders?fromRequest=${r.id}`)}>Initiate purchase</Button>
          <Button variant="primary" icon={<Truck className="h-4 w-4" />} onClick={() => setDispatch(true)}>Dispatch from stock</Button>
          <Button variant="ghost" onClick={async () => { await api.post(`/company/material-requests/${id}/close`); toast.success('Closed'); reload(); }}>Close</Button>
        </>}
      </div>}>
      {!d ? <Skeleton className="h-64" /> : (
        <div className="space-y-5">
          {r.reason && <p className="rounded-xl bg-elevated p-3 text-[13px]"><b>Reason:</b> {r.reason}{r.notes ? ` · ${r.notes}` : ''}</p>}
          <DataTable bare id="mr-items" searchable={false} rows={d.items} columns={[
            { key: 'materialName', label: 'Material', render: (i) => <div>{i.materialName}<div className="text-[11px] text-subtle">{i.materialCode}</div></div> },
            { key: 'requestedQty', label: 'Requested', align: 'right', render: (i) => `${number(i.requestedQty)} ${i.unit}` },
            { key: 'availableCentral', label: 'In stock (central)', align: 'right', render: (i) => <span className={n(i.availableCentral) < n(i.requestedQty) ? 'text-warn' : 'text-good'}>{number(i.availableCentral)}</span> },
            { key: 'availableAtSite', label: 'At site', align: 'right', render: (i) => number(i.availableAtSite) },
            { key: 'approvedQty', label: 'Approve', align: 'right', render: (i) => reviewable ? <Input type="number" className="ml-auto h-8 w-24" value={approved[i.id] ?? i.requestedQty} onChange={(e) => setApproved({ ...approved, [i.id]: e.target.value })} /> : number(i.approvedQty) },
            { key: 'dispatchedQty', label: 'Dispatched', align: 'right', render: (i) => number(i.dispatchedQty) }, { key: 'orderedQty', label: 'Ordered', align: 'right', render: (i) => number(i.orderedQty) }, { key: 'receivedQty', label: 'Received', align: 'right', render: (i) => number(i.receivedQty) },
          ]} />
          {d.dispatches.length > 0 && <Card reveal={false}><CardHeader title="Dispatches" />{d.dispatches.map((x: any) => <div key={x.id} className="border-t border-line px-5 py-3 text-[12.5px]"><div className="flex items-center justify-between"><b>{x.dispatchNumber}</b><StatusBadge status={x.status} /></div><div className="text-muted">From {x.fromWarehouse} · {x.vehicle ?? 'no vehicle'} · {dateTime(x.dispatchedAt)}</div><div className="mt-1">{x.items.map((i: any) => `${i.material}: ${number(i.quantity)} sent, ${number(i.received)} received${n(i.damaged) + n(i.short) ? `, ${number(n(i.damaged) + n(i.short))} lost` : ''}`).join(' · ')}</div></div>)}</Card>}
          {d.purchaseOrders.length > 0 && <div className="text-[12.5px]"><h4 className="label mb-1">Purchase orders</h4>{d.purchaseOrders.map((p: any) => <div key={p.id}>{p.poNumber} · {p.supplierName} · {money(p.total)} <StatusBadge status={p.status} /></div>)}</div>}
          <div><h4 className="label mb-1">History</h4>{d.history.map((h: any, i: number) => <div key={i} className="text-[12px] text-muted">{humanize(h.action)} · {h.actorName} · {dateTime(h.createdAt)}{h.details?.notes ? ` — ${h.details.notes}` : ''}</div>)}</div>
        </div>
      )}
      <Modal open={dispatch} onClose={() => setDispatch(false)} size="lg" title="Dispatch materials to site" description="Stock moves to In-Transit and enters site storage only when the supervisor confirms receipt."
        footer={<><Button variant="ghost" onClick={() => setDispatch(false)}>Cancel</Button><Button variant="primary" disabled={!fromWh} onClick={async () => {
          try { await api.post(`/company/material-requests/${id}/dispatch`, { fromWarehouseId: fromWh, vehicle, items: d.items.map((i: any) => ({ itemId: i.id, quantity: n(dq[i.id] ?? Math.max(0, n(i.approvedQty) - n(i.dispatchedQty))) })).filter((x: any) => x.quantity > 0) }); toast.success('Dispatched'); setDispatch(false); reload(); } catch (e: any) { toast.error(e.message); }
        }}>Dispatch</Button></>}>
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <Field label="From warehouse"><EntitySelect endpoint="/company/warehouses" value={fromWh} onChange={setFromWh} filter={(w) => ['COMPANY', 'PROJECT'].includes(w.type)} optionLabel={(w) => w.name} /></Field>
          <Field label="Vehicle"><Input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="KA-01-AB-1234" /></Field>
        </div>
        {d?.items.map((i: any) => (
          <div key={i.id} className="grid grid-cols-[1fr_140px_120px] items-center gap-3 border-b border-line py-2 text-[12.5px]">
            <span>{i.materialName}</span><span className="text-right text-muted">Remaining {number(n(i.approvedQty) - n(i.dispatchedQty))} {i.unit}</span>
            <Input type="number" value={dq[i.id] ?? Math.max(0, n(i.approvedQty) - n(i.dispatchedQty))} onChange={(e) => setDq({ ...dq, [i.id]: e.target.value })} />
          </div>
        ))}
      </Modal>
    </Drawer>
  );
}
