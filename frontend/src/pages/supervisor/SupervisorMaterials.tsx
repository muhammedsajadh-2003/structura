import { useMemo, useState } from 'react';
import { AlertTriangle, PackageCheck, Plus, Search, Trash2, Truck } from 'lucide-react';
import { ago, date, humanize, number, todayIso } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Field, Input, Select, StatusBadge, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { Modal } from '@/components/ui/overlay';
import { EntitySelect } from '@/components/forms/Form';
import { GrnModal } from '../company/Procurement';
import { List, Row, SiteSelect, n, useDraft, useSubmit } from './ui';

const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

/** Mobile-friendly material lines: one stacked card per material. */
function MaterialLines({ lines, onChange, wastage }: { lines: any[]; onChange: (l: any[]) => void; wastage?: boolean }) {
  const catalogue = useGet<any[]>('/supervisor/materials/catalogue', undefined, { staleTime: 300_000 });
  const unit = (id: string) => catalogue.data?.find((m) => m.id === id)?.unit ?? '';
  const set = (i: number, patch: any) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-2">
      {lines.map((l, i) => (
        <div key={i} className="rounded-xl border border-line bg-panel/60 p-3">
          <div className="flex gap-2">
            <Select className="h-11 flex-1" value={l.materialId} onChange={(e) => set(i, { materialId: e.target.value })} placeholder="Choose material" options={(catalogue.data ?? []).map((m) => ({ value: m.id, label: `${m.name} (${m.unit})` }))} />
            <Button type="button" size="icon" variant="ghost" className="h-11 w-11" disabled={lines.length <= 1} onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 className="h-4 w-4" /></Button>
          </div>
          <div className={cn('mt-2 grid gap-2', wastage ? 'grid-cols-2' : 'grid-cols-1')}>
            <div className="relative"><Input type="number" inputMode="decimal" min={0} step="any" className="h-11 pr-14" placeholder="Quantity" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /><span className="absolute right-3 top-3 text-[12px] text-subtle">{unit(l.materialId)}</span></div>
            {wastage && <div className="relative"><Input type="number" inputMode="decimal" min={0} step="any" className="h-11 pr-20" placeholder="Wastage" value={l.wastage} onChange={(e) => set(i, { wastage: e.target.value })} /><span className="absolute right-3 top-3 text-[12px] text-subtle">wastage</span></div>}
          </div>
        </div>
      ))}
      <Button type="button" variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => onChange([...lines, { materialId: '', quantity: '', wastage: '' }])}>Add material</Button>
    </div>
  );
}
const validLines = (lines: any[]) => lines.filter((l) => l.materialId && n(l.quantity) > 0);

// ───────────── Site stock ─────────────
export function SupMaterialsPage() {
  const [siteId, setSiteId] = useState('');
  const [find, setFind] = useState('');
  const q = useGet<any[]>('/supervisor/materials', { siteId });
  const rows = (q.data ?? []).filter((m) => !find || `${m.name} ${m.code} ${m.category}`.toLowerCase().includes(find.toLowerCase()));
  return (
    <>
      <PageHeader title="Site materials" subtitle="What's on site, in transit and still to be delivered" />
      <div className="mb-3 grid gap-2 sm:grid-cols-2"><SiteSelect allowAll value={siteId} onChange={setSiteId} /><div className="relative"><Search className="absolute left-3 top-3.5 h-4 w-4 text-subtle" /><Input className="h-11 pl-9" placeholder="Search materials" value={find} onChange={(e) => setFind(e.target.value)} /></div></div>
      <List loading={q.isLoading} empty={rows.length === 0}>
        <div className="grid gap-2 md:grid-cols-2">
          {rows.map((m) => {
            const low = n(m.minStock) > 0 && n(m.available) < n(m.minStock);
            return (
              <Row key={`${m.siteId}-${m.id}`} accent={low ? 'warn' : undefined} title={m.name} meta={<>{m.siteName} · {m.category ?? 'General'}{m.lastReceivedAt ? ` · last received ${ago(m.lastReceivedAt)}` : ''}</>}
                right={<div><div className={cn('text-[16px] font-semibold', low && 'text-warn')}>{number(m.available)}</div><div className="text-[11px] text-subtle">{m.unit} on site</div></div>}>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {n(m.inTransit) > 0 && <Badge tone="info"><Truck className="mr-1 inline h-3 w-3" />{number(m.inTransit)} in transit</Badge>}
                  {n(m.pendingDelivery) > 0 && <Badge tone="accent">{number(m.pendingDelivery)} approved, pending</Badge>}
                  {low && <Badge tone="warn"><AlertTriangle className="mr-1 inline h-3 w-3" />Below minimum ({number(m.minStock)})</Badge>}
                </div>
              </Row>
            );
          })}
        </div>
      </List>
    </>
  );
}

// ───────────── Material requests ─────────────
const REQ_INIT = { siteId: '', requiredDate: '', priority: 'MEDIUM', workCategory: '', reason: '', notes: '', lines: [{ materialId: '', quantity: '', wastage: '' }] as any[] };

export function SupRequestsPage() {
  const q = useGet<any[]>('/supervisor/material-requests');
  const [tab, setTab] = useState<'active' | 'all'>('active');
  const [edit, setEdit] = useState<any | null>(null);
  const rows = (q.data ?? []).filter((r) => tab === 'all' || !['RECEIVED', 'CLOSED', 'REJECTED'].includes(r.status));
  return (
    <>
      <PageHeader title="Material requests" subtitle="Request materials for your sites and track approval & delivery" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>New request</Button>} />
      <Tabs className="mb-3" value={tab} onChange={setTab} tabs={[{ value: 'active', label: 'Active' }, { value: 'all', label: 'All' }]} />
      <List loading={q.isLoading} empty={rows.length === 0}>
        {rows.map((r) => (
          <Row key={r.id} accent={r.status === 'MODIFICATION_REQUESTED' ? 'warn' : r.status === 'REJECTED' ? 'bad' : undefined} title={`${r.requestNumber} · ${r.siteName}`}
            meta={<>{humanize(r.priority)} priority · needed {date(r.requiredDate)} · {ago(r.createdAt)}</>} right={<StatusBadge status={r.status} />}
            onClick={['DRAFT', 'MODIFICATION_REQUESTED'].includes(r.status) ? () => setEdit(r) : undefined}>
            <div className="mt-2.5 space-y-1">
              {r.items.map((i: any) => (
                <div key={i.id} className="flex justify-between text-[12.5px]"><span>{i.material}</span>
                  <span className="text-muted">{number(i.requested)}{n(i.approved) > 0 && ` → ${number(i.approved)} approved`}{n(i.received) > 0 && ` · ${number(i.received)} received`} {i.unit}</span></div>
              ))}
            </div>
            {r.reviewNotes && <p className="mt-2 rounded-lg bg-warn/10 px-3 py-2 text-[12px] text-warn">Owner: {r.reviewNotes}</p>}
            {['DRAFT', 'MODIFICATION_REQUESTED'].includes(r.status) && <p className="mt-2 text-[12px] font-medium text-accent-2">Tap to edit & resubmit</p>}
          </Row>
        ))}
      </List>
      {edit && <RequestForm existing={edit.id ? edit : null} onClose={() => setEdit(null)} />}
    </>
  );
}

function RequestForm({ existing, onClose }: { existing: any | null; onClose: () => void }) {
  const d = useDraft(existing ? `request-${existing.id}` : 'request-new', existing
    ? { siteId: existing.siteId, requiredDate: existing.requiredDate ?? '', priority: existing.priority, workCategory: existing.workCategory ?? '', reason: existing.reason ?? '', notes: existing.notes ?? '', lines: existing.items.map((i: any) => ({ materialId: i.materialId, quantity: String(i.requested), wastage: '' })) }
    : REQ_INIT);
  const v = d.value;
  const [busy, setBusy] = useState(false);
  const submit = useSubmit();
  const lines = validLines(v.lines);
  const send = async (asDraft: boolean) => {
    setBusy(true);
    const body = { siteId: v.siteId, requiredDate: v.requiredDate || null, priority: v.priority, workCategory: v.workCategory || null, reason: v.reason || null, notes: v.notes || null, items: lines.map((l) => ({ materialId: l.materialId, quantity: Number(l.quantity) })), submit: !asDraft };
    const ok = await submit(existing ? 'PUT' : 'POST', existing ? `/supervisor/material-requests/${existing.id}` : '/supervisor/material-requests', body, 'Material request', asDraft ? 'Draft saved' : 'Request submitted for approval');
    setBusy(false); if (ok) { d.clear(); onClose(); }
  };
  return (
    <Modal open onClose={onClose} size="lg" title={existing ? `Edit ${existing.requestNumber}` : 'New material request'}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button loading={busy} disabled={!v.siteId || !lines.length} onClick={() => send(true)}>Save draft</Button><Button variant="primary" loading={busy} disabled={!v.siteId || !lines.length} onClick={() => send(false)}>Submit request</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site" required><SiteSelect value={v.siteId} onChange={(id) => d.set('siteId', id)} /></Field>
        <Field label="Required by"><Input type="date" className="h-11" min={todayIso()} value={v.requiredDate} onChange={(e) => d.set('requiredDate', e.target.value)} /></Field>
        <Field label="Priority"><Select className="h-11" value={v.priority} onChange={(e) => d.set('priority', e.target.value)} options={PRIORITIES} /></Field>
        <Field label="Work / activity"><Input className="h-11" value={v.workCategory} onChange={(e) => d.set('workCategory', e.target.value)} placeholder="e.g. 3rd floor slab" /></Field>
        <div className="sm:col-span-2"><div className="label mb-1.5">Materials</div><MaterialLines lines={v.lines} onChange={(l) => d.set('lines', l)} /></div>
        <Field label="Reason" className="sm:col-span-2"><Textarea value={v.reason} onChange={(e) => d.set('reason', e.target.value)} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={v.notes} onChange={(e) => d.set('notes', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

// ───────────── Consumption ─────────────
const CONS_INIT = { siteId: '', date: todayIso(), taskId: '', workCategory: '', remarks: '', lines: [{ materialId: '', quantity: '', wastage: '' }] as any[] };

export function SupConsumptionPage() {
  const q = useGet<any[]>('/supervisor/material-consumption');
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Material consumption" subtitle="Record materials used on site — stock is reduced and the cost is charged to the project" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>Record usage</Button>} />
      <List loading={q.isLoading} empty={q.data?.length === 0}>
        {(q.data ?? []).map((c) => (
          <Row key={c.id} title={`${c.consumptionNumber} · ${c.siteName}`} meta={<>{date(c.consumptionDate)}{c.taskTitle ? ` · ${c.taskTitle}` : ''}{c.workCategory ? ` · ${c.workCategory}` : ''}</>}>
            <div className="mt-2 space-y-1">{c.items.map((i: any, k: number) => <div key={k} className="flex justify-between text-[12.5px]"><span>{i.material}</span><span className="text-muted">{number(i.quantity)} {i.unit}{n(i.wastage) > 0 && <span className="text-warn"> +{number(i.wastage)} wastage</span>}</span></div>)}</div>
          </Row>
        ))}
      </List>
      {open && <ConsumptionForm onClose={() => setOpen(false)} />}
    </>
  );
}

function ConsumptionForm({ onClose }: { onClose: () => void }) {
  const d = useDraft('consumption', CONS_INIT);
  const v = d.value;
  const stock = useGet<any[]>(v.siteId ? '/supervisor/materials' : null, { siteId: v.siteId });
  const avail = useMemo(() => Object.fromEntries((stock.data ?? []).map((m) => [m.id, n(m.available)])), [stock.data]);
  const lines = validLines(v.lines);
  const over = lines.find((l) => n(l.quantity) + n(l.wastage) > (avail[l.materialId] ?? 0));
  const [busy, setBusy] = useState(false);
  const submit = useSubmit();
  const send = async () => {
    setBusy(true);
    const ok = await submit('POST', '/supervisor/material-consumption', { siteId: v.siteId, date: v.date, taskId: v.taskId || null, workCategory: v.workCategory || null, remarks: v.remarks || null, items: lines.map((l) => ({ materialId: l.materialId, quantity: Number(l.quantity), wastage: Number(l.wastage || 0) })) }, 'Material consumption', 'Consumption recorded');
    setBusy(false); if (ok) { d.clear({ ...CONS_INIT, siteId: v.siteId }); onClose(); }
  };
  return (
    <Modal open onClose={onClose} size="lg" title="Record material consumption"
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={busy} disabled={!v.siteId || !lines.length} onClick={send}>Record</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site" required><SiteSelect value={v.siteId} onChange={(id) => d.setValue((s) => ({ ...s, siteId: id, taskId: '' }))} /></Field>
        <Field label="Date"><Input type="date" className="h-11" max={todayIso()} value={v.date} onChange={(e) => d.set('date', e.target.value)} /></Field>
        <Field label="Task"><EntitySelect className="h-11" endpoint="/supervisor/tasks" params={{ siteId: v.siteId, status: 'OPEN' }} disabled={!v.siteId} optionLabel={(t) => t.title} value={v.taskId} onChange={(id) => d.set('taskId', id)} placeholder="—" /></Field>
        <Field label="Work / activity"><Input className="h-11" value={v.workCategory} onChange={(e) => d.set('workCategory', e.target.value)} /></Field>
        <div className="sm:col-span-2"><div className="label mb-1.5">Materials used</div><MaterialLines wastage lines={v.lines} onChange={(l) => d.set('lines', l)} />
          {v.siteId && lines.length > 0 && <div className="mt-2 space-y-0.5 text-[12px] text-muted">{lines.map((l, i) => <div key={i}>Available: {number(avail[l.materialId] ?? 0)}</div>)}</div>}
          {over && <p className="mt-2 rounded-lg bg-warn/10 px-3 py-2 text-[12px] text-warn">Quantity exceeds stock on site. The server will reject it unless your company allows negative stock.</p>}
        </div>
        <Field label="Remarks" className="sm:col-span-2"><Textarea value={v.remarks} onChange={(e) => d.set('remarks', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

// ───────────── Receipts ─────────────
export function SupReceiptsPage() {
  const q = useGet<any>('/supervisor/material-receipts');
  const [tab, setTab] = useState<'dispatches' | 'po'>('dispatches');
  const [confirmD, setConfirmD] = useState<any | null>(null);
  const [grn, setGrn] = useState<any | null>(null);
  const pending = (q.data?.dispatches ?? []).filter((d: any) => d.status !== 'RECEIVED');
  return (
    <>
      <PageHeader title="Material receipts" subtitle="Confirm what actually arrived — damaged or short quantities are recorded, not hidden" />
      <Tabs className="mb-3" value={tab} onChange={setTab} tabs={[{ value: 'dispatches', label: 'From warehouse', count: pending.length }, { value: 'po', label: 'Supplier deliveries', count: q.data?.purchaseOrders.length }]} />
      {tab === 'dispatches' ? (
        <List loading={q.isLoading} empty={q.data?.dispatches.length === 0}>
          {(q.data?.dispatches ?? []).map((d: any) => (
            <Row key={d.id} accent={d.status !== 'RECEIVED' ? 'warn' : undefined} title={`${d.dispatchNumber} · ${d.siteName}`} meta={<>{d.requestNumber ? `For ${d.requestNumber} · ` : ''}dispatched {ago(d.dispatchedAt)}{d.vehicle ? ` · ${d.vehicle}` : ''}</>} right={<StatusBadge status={d.status} />}
              onClick={d.status !== 'RECEIVED' ? () => setConfirmD(d) : undefined}>
              <div className="mt-2 space-y-1">{d.items.map((i: any) => <div key={i.id} className="flex justify-between text-[12.5px]"><span>{i.material}</span><span className="text-muted">{number(i.quantity)} {i.unit}{i.confirmed && ` · ${number(i.received)} received`}{n(i.damaged) > 0 && <span className="text-bad"> · {number(i.damaged)} damaged</span>}{n(i.short) > 0 && <span className="text-warn"> · {number(i.short)} short</span>}</span></div>)}</div>
              {d.status !== 'RECEIVED' && <p className="mt-2 text-[12px] font-medium text-accent-2">Tap to confirm receipt</p>}
            </Row>
          ))}
        </List>
      ) : (
        <List loading={q.isLoading} empty={q.data?.purchaseOrders.length === 0}>
          {(q.data?.purchaseOrders ?? []).map((po: any) => (
            <Row key={po.id} title={`${po.poNumber} · ${po.supplierName}`} meta={<>{po.siteName} · expected {date(po.expectedDelivery)}</>} right={<StatusBadge status={po.status} />} onClick={() => setGrn({ ...po, items: po.items.map((i: any) => ({ ...i, materialName: i.material, acceptedQty: i.accepted })) })}>
              <div className="mt-2 space-y-1">{po.items.map((i: any) => <div key={i.id} className="flex justify-between text-[12.5px]"><span>{i.material}</span><span className="text-muted">{number(i.accepted)} / {number(i.quantity)} {i.unit}</span></div>)}</div>
              <p className="mt-2 flex items-center gap-1 text-[12px] font-medium text-accent-2"><PackageCheck className="h-3.5 w-3.5" />Tap to record goods received</p>
            </Row>
          ))}
        </List>
      )}
      {confirmD && <DispatchReceipt dispatch={confirmD} onClose={() => setConfirmD(null)} />}
      {grn && <GrnModal open po={grn} endpoint="/supervisor/material-receipts/grn" onClose={() => setGrn(null)} onDone={() => { setGrn(null); q.refetch(); }} />}
    </>
  );
}

function DispatchReceipt({ dispatch, onClose }: { dispatch: any; onClose: () => void }) {
  const items = dispatch.items.filter((i: any) => !i.confirmed);
  const [rows, setRows] = useState<Record<string, { received: string; damaged: string }>>(() => Object.fromEntries(items.map((i: any) => [i.id, { received: String(n(i.quantity)), damaged: '0' }])));
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = useSubmit();
  const invalid = items.some((i: any) => n(rows[i.id].received) + n(rows[i.id].damaged) > n(i.quantity) + 1e-9 || n(rows[i.id].received) < 0);
  const send = async () => {
    setBusy(true);
    const ok = await submit('POST', `/supervisor/material-receipts/dispatch/${dispatch.id}`, { items: items.map((i: any) => ({ dispatchItemId: i.id, receivedQty: n(rows[i.id].received), damagedQty: n(rows[i.id].damaged) })), remarks: remarks || null }, `Receipt ${dispatch.dispatchNumber}`, 'Receipt confirmed — site stock updated');
    setBusy(false); if (ok) onClose();
  };
  return (
    <Modal open onClose={onClose} size="md" title={`Confirm ${dispatch.dispatchNumber}`} description="Enter the good quantity received and anything damaged. The rest is recorded as short."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={invalid} onClick={send}>Confirm receipt</Button></>}>
      <div className="space-y-2">
        {items.map((i: any) => {
          const r = rows[i.id]; const short = Math.max(0, n(i.quantity) - n(r.received) - n(r.damaged));
          return (
            <div key={i.id} className="rounded-xl border border-line p-3">
              <div className="flex justify-between text-[13px]"><b className="font-medium">{i.material}</b><span className="text-muted">dispatched {number(i.quantity)} {i.unit}</span></div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Field label="Received (good)"><Input type="number" inputMode="decimal" className="h-11" value={r.received} onChange={(e) => setRows({ ...rows, [i.id]: { ...r, received: e.target.value } })} /></Field>
                <Field label="Damaged"><Input type="number" inputMode="decimal" className="h-11" value={r.damaged} onChange={(e) => setRows({ ...rows, [i.id]: { ...r, damaged: e.target.value } })} /></Field>
              </div>
              {short > 0 && <p className="mt-1.5 text-[12px] text-warn">{number(short)} {i.unit} will be recorded as short</p>}
            </div>
          );
        })}
        {invalid && <p className="text-[12px] text-bad">Received + damaged cannot exceed the dispatched quantity.</p>}
        <Field label="Remarks"><Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Vehicle, condition, who received…" /></Field>
      </div>
    </Modal>
  );
}
