import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileText, PackageCheck, Plus, Printer, Send, Trophy, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, dateTime, humanize, money, moneyShort, number, todayIso } from '@/lib/format';
import { printElement } from '@/lib/print';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, CardHeader, Field, Input, KeyVal, LockedFeature, Select, Skeleton, StatusBadge, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { Drawer, Modal, useConfirm } from '@/components/ui/overlay';
import { EntitySelect, FormModal, LineItems, type FieldDef } from '@/components/forms/Form';

const n = (v: unknown) => Number(v || 0);
const lineTotal = (l: any) => { const amt = n(l.quantity) * n(l.unitRate) * (1 - n(l.discountPct) / 100); return amt + (amt * n(l.gstPct)) / 100; };
const SUPPLIER_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Supplier name', required: true }, { name: 'code', label: 'Code', placeholder: 'Auto-generated if empty' }, { name: 'category', label: 'Category' }, { name: 'contactPerson', label: 'Contact person' },
  { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'gstin', label: 'GSTIN' }, { name: 'paymentTermsDays', label: 'Payment terms (days)', type: 'number' },
  { name: 'bankName', label: 'Bank name' }, { name: 'bankAccountNumber', label: 'Account number' }, { name: 'bankIfsc', label: 'IFSC' }, { name: 'address', label: 'Address', type: 'textarea' },
];
const ITEM_COLS = [
  { key: 'materialId', label: 'Material', type: 'entity' as const, endpoint: '/company/materials', width: '240px', onPick: (m: any, l: any) => ({ unitRate: l.unitRate || m.standardRate, gstPct: m.gstRate }) },
  { key: 'quantity', label: 'Qty', type: 'number' as const }, { key: 'unitRate', label: 'Rate ₹', type: 'money' as const }, { key: 'discountPct', label: 'Disc %', type: 'number' as const }, { key: 'gstPct', label: 'GST %', type: 'number' as const },
];
const newLine = () => ({ materialId: '', quantity: 1, unitRate: 0, discountPct: 0, gstPct: 18 });

export function SuppliersPage() {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const [view, setView] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Suppliers" subtitle="Vendors, payment terms and outstanding balances" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ paymentTermsDays: 30 })}>New supplier</Button>} />
      <DataTable id="suppliers" endpoint="/company/suppliers" onRowClick={(r) => setView(r.id)} rowActions={(r) => [{ label: 'Edit', onClick: () => setEdit(r) }]} columns={[
        { key: 'name', label: 'Supplier', sort: 'name', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.code} · {r.category ?? '—'}</div></div> },
        { key: 'contactPerson', label: 'Contact', render: (r) => <div>{r.contactPerson}<div className="text-[11px] text-subtle">{r.phone}</div></div> }, { key: 'gstin', label: 'GSTIN' },
        { key: 'paymentTermsDays', label: 'Terms', align: 'right', render: (r) => `${r.paymentTermsDays} d` }, { key: 'purchaseOrders', label: 'POs', align: 'right' },
        { key: 'totalBilled', label: 'Billed', align: 'right', sort: 'billed', render: (r) => moneyShort(r.totalBilled) },
        { key: 'outstanding', label: 'Outstanding', align: 'right', sort: 'outstanding', render: (r) => <span className={n(r.outstanding) > 0 ? 'text-warn' : ''}>{money(r.outstanding)}</span> },
        { key: 'overdueInvoices', label: 'Overdue', align: 'right', render: (r) => (r.overdueInvoices ? <Badge tone="bad">{r.overdueInvoices}</Badge> : '—') },
      ]} />
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit supplier' : 'New supplier'} fields={SUPPLIER_FIELDS} initial={edit ?? {}}
        onSubmit={async (v) => { if (edit?.id) await api.put(`/company/suppliers/${edit.id}`, v); else await api.post('/company/suppliers', v); toast.success('Supplier saved'); qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/company/suppliers') }); }} />
      <SupplierDrawer id={view} onClose={() => setView(null)} />
    </>
  );
}

function SupplierDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/suppliers/${id}` : null);
  const led = useGet<any>(id ? `/company/suppliers/${id}/ledger` : null);
  const [tab, setTab] = useState<'info' | 'pos' | 'invoices' | 'ledger'>('info');
  const s = q.data;
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-3xl" title={s?.name ?? 'Supplier'} subtitle={s && `${s.code} · ${s.category ?? ''}`}>
      {!s ? <Skeleton className="h-40" /> : (
        <>
          <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'info', label: 'Details' }, { value: 'pos', label: 'Purchase orders', count: s.purchaseOrders.length }, { value: 'invoices', label: 'Invoices', count: s.invoices.length }, { value: 'ledger', label: 'Ledger' }]} />
          {tab === 'info' && <KeyVal items={[['Contact', s.contactPerson], ['Phone', s.phone], ['Email', s.email], ['GSTIN', s.gstin], ['Payment terms', `${s.paymentTermsDays} days`], ['Bank', `${s.bankName ?? ''} ${s.bankAccountNumber ?? ''}`], ['IFSC', s.bankIfsc], ['Address', s.address]]} />}
          {tab === 'pos' && <DataTable bare id="sup-pos" rows={s.purchaseOrders} columns={[{ key: 'poNumber', label: 'PO' }, { key: 'projectName', label: 'Project' }, { key: 'orderDate', label: 'Date', render: (r) => date(r.orderDate) }, { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />}
          {tab === 'invoices' && <DataTable bare id="sup-inv" rows={s.invoices} columns={[{ key: 'invoiceNumber', label: 'Invoice' }, { key: 'invoiceDate', label: 'Date', render: (r) => date(r.invoiceDate) }, { key: 'dueDate', label: 'Due', render: (r) => date(r.dueDate) }, { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) }, { key: 'paidAmount', label: 'Paid', align: 'right', render: (r) => money(r.paidAmount) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />}
          {tab === 'ledger' && <DataTable bare id="sup-led" rows={led.data?.lines ?? []} columns={[{ key: 'entryDate', label: 'Date', render: (r) => date(r.entryDate) }, { key: 'description', label: 'Description' }, { key: 'debit', label: 'Paid', align: 'right', render: (r) => (n(r.debit) ? money(r.debit) : '') }, { key: 'credit', label: 'Billed', align: 'right', render: (r) => (n(r.credit) ? money(r.credit) : '') }, { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) }]} />}
        </>
      )}
    </Drawer>
  );
}

export function QuotationsPage() {
  const { hasFeature } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'list' | 'compare'>('list');
  const [create, setCreate] = useState(false);
  const [head, setHead] = useState<any>({ supplierId: '', projectId: '', reference: '', quoteDate: todayIso(), validUntil: '', transportCost: 0, deliveryDays: '' });
  const [lines, setLines] = useState<any[]>([newLine()]);
  const [mat, setMat] = useState('');
  const cmp = useGet<any[]>(tab === 'compare' ? '/company/quotations/compare' : null, { materialIds: mat || undefined });
  if (!hasFeature('purchases')) return <LockedFeature feature="purchase management" />;
  const grouped = (cmp.data ?? []).reduce<Record<string, any[]>>((acc, r) => { (acc[r.material] ??= []).push(r); return acc; }, {});
  return (
    <>
      <PageHeader title="Supplier quotations" subtitle="Collect multiple quotations and compare landed rates before ordering" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>Record quotation</Button>} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'list', label: 'All quotations' }, { value: 'compare', label: 'Compare by material' }]} />
      {tab === 'list' ? (
        <DataTable id="quotes" endpoint="/company/quotations" rowActions={(r) => [
          { label: 'Mark selected', icon: <Trophy className="h-4 w-4" />, onClick: async () => { await api.patch(`/company/quotations/${r.id}/status`, { status: 'SELECTED' }); qc.invalidateQueries(); } },
          { label: 'Reject', icon: <XCircle className="h-4 w-4" />, danger: true, onClick: async () => { await api.patch(`/company/quotations/${r.id}/status`, { status: 'REJECTED' }); qc.invalidateQueries(); } },
        ]} columns={[
          { key: 'quotationNumber', label: 'Quotation' }, { key: 'supplierName', label: 'Supplier' }, { key: 'projectName', label: 'Project' }, { key: 'reference', label: 'Supplier ref.' },
          { key: 'items', label: 'Items', render: (r) => <span className="text-[12px]">{r.items.map((i: any) => `${i.material} ${number(i.quantity)} @ ${money(i.unitRate)}`).join(' · ')}</span> },
          { key: 'deliveryDays', label: 'Delivery', align: 'right', render: (r) => (r.deliveryDays ? `${r.deliveryDays} d` : '—') }, { key: 'total', label: 'Total', align: 'right', sort: 'total', render: (r) => money(r.total) },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'quoteDate', label: 'Date', sort: 'date', render: (r) => date(r.quoteDate) },
        ]} />
      ) : (
        <div className="space-y-4">
          <Card className="flex items-center gap-3 p-4" reveal={false}><span className="text-[12.5px] text-muted">Material</span><EntitySelect className="max-w-sm" endpoint="/company/materials" value={mat} onChange={setMat} placeholder="All materials" /></Card>
          {Object.entries(grouped).map(([m, rows]) => (
            <Card key={m}><CardHeader title={m} subtitle="Ranked by landed unit rate (after discount, incl. GST)" />
              <DataTable bare id={`cmp-${m}`} searchable={false} rows={rows} columns={[
                { key: 'priceRank', label: 'Rank', render: (r) => (r.priceRank === 1 ? <Badge tone="good"><Trophy className="h-3 w-3" />Best</Badge> : `#${r.priceRank}`) }, { key: 'supplier', label: 'Supplier' }, { key: 'quotationNumber', label: 'Quotation' },
                { key: 'quantity', label: 'Qty', align: 'right', render: (r) => `${number(r.quantity)} ${r.unit}` }, { key: 'unitRate', label: 'Rate', align: 'right', render: (r) => money(r.unitRate) }, { key: 'discountPct', label: 'Disc', align: 'right', render: (r) => `${Number(r.discountPct)}%` },
                { key: 'gstPct', label: 'GST', align: 'right', render: (r) => `${Number(r.gstPct)}%` }, { key: 'netRate', label: 'Net rate', align: 'right', render: (r) => money(r.netRate) }, { key: 'transportCost', label: 'Transport', align: 'right', render: (r) => money(r.transportCost) },
                { key: 'deliveryDays', label: 'Delivery', align: 'right', render: (r) => (r.deliveryDays ? `${r.deliveryDays} d` : '—') }, { key: 'total', label: 'Line total', align: 'right', render: (r) => money(r.total) },
              ]} />
            </Card>
          ))}
          {cmp.data && !cmp.data.length && <Card className="p-10 text-center text-muted">No quotations to compare yet.</Card>}
        </div>
      )}
      <Modal open={create} onClose={() => setCreate(false)} size="xl" title="Record supplier quotation"
        footer={<><span className="mr-auto text-[13px]">Total <b>{money(lines.reduce((s, l) => s + lineTotal(l), 0) + n(head.transportCost))}</b></span><Button variant="ghost" onClick={() => setCreate(false)}>Cancel</Button>
          <Button variant="primary" disabled={!head.supplierId} onClick={async () => { try { await api.post('/company/quotations', { ...head, projectId: head.projectId || null, validUntil: head.validUntil || null, deliveryDays: head.deliveryDays === '' ? null : n(head.deliveryDays), transportCost: n(head.transportCost), items: lines.filter((l) => l.materialId).map((l) => ({ materialId: l.materialId, quantity: n(l.quantity), unitRate: n(l.unitRate), discountPct: n(l.discountPct), gstPct: n(l.gstPct) })) }); toast.success('Quotation recorded'); setCreate(false); setLines([newLine()]); qc.invalidateQueries(); } catch (e: any) { toast.error(e.message); } }}>Save quotation</Button></>}>
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <Field label="Supplier" required><EntitySelect endpoint="/company/suppliers" value={head.supplierId} onChange={(v) => setHead({ ...head, supplierId: v })} /></Field>
          <Field label="Project"><EntitySelect endpoint="/company/projects" value={head.projectId} onChange={(v) => setHead({ ...head, projectId: v })} placeholder="General" /></Field>
          <Field label="Supplier reference"><Input value={head.reference} onChange={(e) => setHead({ ...head, reference: e.target.value })} /></Field>
          <Field label="Quote date"><Input type="date" value={head.quoteDate} onChange={(e) => setHead({ ...head, quoteDate: e.target.value })} /></Field>
          <Field label="Valid until"><Input type="date" value={head.validUntil} onChange={(e) => setHead({ ...head, validUntil: e.target.value })} /></Field>
          <Field label="Transport ₹"><Input type="number" value={head.transportCost} onChange={(e) => setHead({ ...head, transportCost: e.target.value })} /></Field>
          <Field label="Delivery (days)"><Input type="number" value={head.deliveryDays} onChange={(e) => setHead({ ...head, deliveryDays: e.target.value })} /></Field>
        </div>
        <LineItems cols={ITEM_COLS} lines={lines} onChange={setLines} newLine={newLine} total={lineTotal} />
      </Modal>
    </>
  );
}

export function PurchaseOrdersPage() {
  const { hasFeature } = useAuth();
  const [sp, setSp] = useSearchParams();
  const qc = useQueryClient();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const fromRequest = sp.get('fromRequest');
  const req = useGet<any>(fromRequest ? `/company/material-requests/${fromRequest}` : null);
  const [head, setHead] = useState<any>({ supplierId: '', projectId: '', siteId: '', deliveryWarehouseId: '', expectedDelivery: '', transportCost: 0, terms: '', notes: '', materialRequestId: null });
  const [lines, setLines] = useState<any[]>([newLine()]);
  useEffect(() => {
    if (!req.data) return;
    const r = req.data.request;
    setHead((h: any) => ({ ...h, projectId: r.projectId, siteId: r.siteId, materialRequestId: r.id, notes: `Against ${r.requestNumber}` }));
    setLines(req.data.items.filter((i: any) => n(i.approvedQty) > n(i.dispatchedQty) + n(i.orderedQty)).map((i: any) => ({ materialId: i.materialId, quantity: n(i.approvedQty) - n(i.dispatchedQty) - n(i.orderedQty), unitRate: n(i.standardRate), discountPct: 0, gstPct: 18 })));
    setCreate(true);
  }, [req.data]);
  if (!hasFeature('purchases')) return <LockedFeature feature="purchase management" />;
  const total = lines.reduce((s, l) => s + lineTotal(l), 0) + n(head.transportCost);
  return (
    <>
      <PageHeader title="Purchase orders" subtitle="Create → approve → issue → receive goods → invoice → pay" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>New purchase order</Button>} />
      <DataTable id="pos" endpoint="/company/purchase-orders" params={{ status }} onRowClick={(r) => setOpen(r.id)}
        toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={[{ value: 'OPEN', label: 'Open (approved/issued)' }, ...['DRAFT', 'APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'].map((s) => ({ value: s, label: humanize(s) }))]} />}
        columns={[
          { key: 'poNumber', label: 'PO' }, { key: 'supplierName', label: 'Supplier' }, { key: 'projectName', label: 'Project', render: (r) => <div>{r.projectName ?? 'General stock'}<div className="text-[11px] text-subtle">→ {r.warehouseName}</div></div> },
          { key: 'orderDate', label: 'Date', sort: 'date', render: (r) => date(r.orderDate) }, { key: 'expectedDelivery', label: 'Expected', render: (r) => date(r.expectedDelivery) },
          { key: 'total', label: 'Total', align: 'right', sort: 'total', render: (r) => money(r.total) }, { key: 'receivedValue', label: 'Received', align: 'right', render: (r) => money(r.receivedValue) }, { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      <Modal open={create} onClose={() => { setCreate(false); if (fromRequest) setSp({}); }} size="xl" title={head.materialRequestId ? `Purchase order for ${req.data?.request.requestNumber ?? ''}` : 'New purchase order'}
        footer={<><span className="mr-auto text-[13px]">PO total <b>{money(total)}</b></span><Button variant="ghost" onClick={() => setCreate(false)}>Cancel</Button>
          <Button variant="primary" disabled={!head.supplierId || !head.deliveryWarehouseId} onClick={async () => {
            try { const po = await api.post('/company/purchase-orders', { ...head, projectId: head.projectId || null, siteId: head.siteId || null, expectedDelivery: head.expectedDelivery || null, transportCost: n(head.transportCost), items: lines.filter((l) => l.materialId).map((l) => ({ materialId: l.materialId, quantity: n(l.quantity), unitRate: n(l.unitRate), discountPct: n(l.discountPct), gstPct: n(l.gstPct) })) }); toast.success(`${po.poNumber} created as draft`); setCreate(false); setSp({}); qc.invalidateQueries(); setOpen(po.id); } catch (e: any) { toast.error(e.message); }
          }}>Create draft PO</Button></>}>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Field label="Supplier" required><EntitySelect endpoint="/company/suppliers" value={head.supplierId} onChange={(v) => setHead({ ...head, supplierId: v })} /></Field>
          <Field label="Project"><EntitySelect endpoint="/company/projects" value={head.projectId} onChange={(v) => setHead({ ...head, projectId: v, siteId: '' })} placeholder="General stock" /></Field>
          <Field label="Delivery location" required><EntitySelect endpoint="/company/warehouses" value={head.deliveryWarehouseId} onChange={(v, w) => setHead({ ...head, deliveryWarehouseId: v, siteId: w?.siteId ?? head.siteId })} filter={(w) => w.type !== 'TRANSIT' && (!head.projectId || !w.projectId || w.projectId === head.projectId)} optionLabel={(w) => `${w.name} (${humanize(w.type)})`} /></Field>
          <Field label="Expected delivery"><Input type="date" value={head.expectedDelivery} onChange={(e) => setHead({ ...head, expectedDelivery: e.target.value })} /></Field>
          <Field label="Transportation ₹"><Input type="number" value={head.transportCost} onChange={(e) => setHead({ ...head, transportCost: e.target.value })} /></Field>
          <Field label="Terms"><Input value={head.terms} onChange={(e) => setHead({ ...head, terms: e.target.value })} placeholder="30 days credit" /></Field>
        </div>
        <LineItems cols={ITEM_COLS} lines={lines} onChange={setLines} newLine={newLine} total={lineTotal} />
        <Textarea className="mt-3" value={head.notes} onChange={(e) => setHead({ ...head, notes: e.target.value })} placeholder="Notes" />
      </Modal>
      <PoDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function PoDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/purchase-orders/${id}` : null);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ref = useRef<HTMLDivElement>(null);
  const [grn, setGrn] = useState(false);
  const [inv, setInv] = useState(false);
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company') });
  const po = q.data;
  const act = async (a: string, label: string, danger = false) => {
    const r = await confirm({ title: `${label} ${po.poNumber}?`, tone: danger ? 'danger' : 'primary', requireReason: danger });
    if (!r.ok) return;
    try { await api.post(`/company/purchase-orders/${id}/${a}`, { reason: r.reason }); toast.success(`PO ${label.toLowerCase()}d`); reload(); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-4xl" title={po ? `${po.poNumber} · ${po.supplierName}` : 'Purchase order'} subtitle={po && <span className="flex items-center gap-2">{po.projectName ?? 'General stock'} → {po.warehouseName} <StatusBadge status={po.status} /></span>}
      footer={po && <div className="flex flex-wrap justify-end gap-2">
        <Button icon={<Printer className="h-4 w-4" />} onClick={() => printElement(ref.current, po.poNumber)}>Print / PDF</Button>
        {po.status === 'DRAFT' && <Button variant="primary" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => act('approve', 'Approve')}>Approve</Button>}
        {po.status === 'APPROVED' && <Button variant="primary" icon={<Send className="h-4 w-4" />} onClick={() => act('issue', 'Issue')}>Issue to supplier</Button>}
        {['APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status) && <Button variant="primary" icon={<PackageCheck className="h-4 w-4" />} onClick={() => setGrn(true)}>Receive goods (GRN)</Button>}
        {!['DRAFT', 'CANCELLED'].includes(po.status) && <Button icon={<FileText className="h-4 w-4" />} onClick={() => setInv(true)}>Record supplier invoice</Button>}
        {['PARTIALLY_RECEIVED', 'RECEIVED'].includes(po.status) && <Button variant="ghost" onClick={() => act('close', 'Close')}>Close PO</Button>}
        {['DRAFT', 'APPROVED', 'ISSUED'].includes(po.status) && <Button variant="ghost" onClick={() => act('cancel', 'Cancel', true)}>Cancel PO</Button>}
      </div>}>
      {!po ? <Skeleton className="h-64" /> : (
        <div ref={ref} className="space-y-5">
          <div className="flex justify-between border-b border-line pb-3"><div><div className="text-lg font-semibold">Purchase Order</div><div className="text-[12px] text-muted">{po.poNumber} · {date(po.orderDate)}</div></div><div className="text-right text-[12px]"><b>{po.supplierName}</b><div className="text-muted">{po.supplierGstin}</div><div className="max-w-[220px] text-muted">{po.supplierAddress}</div></div></div>
          <KeyVal cols={4} items={[['Project', po.projectName ?? 'General stock'], ['Site', po.siteName], ['Deliver to', po.warehouseName], ['Expected delivery', date(po.expectedDelivery)], ['Terms', po.terms], ['Approved', po.approvedAt ? dateTime(po.approvedAt) : '—'], ['Issued', po.issuedAt ? dateTime(po.issuedAt) : '—'], ['Notes', po.notes]]} />
          <DataTable bare id="po-items" searchable={false} rows={po.items} columns={[
            { key: 'materialName', label: 'Material' }, { key: 'quantity', label: 'Ordered', align: 'right', render: (r) => `${number(r.quantity)} ${r.unit}` }, { key: 'unitRate', label: 'Rate', align: 'right', render: (r) => money(r.unitRate) },
            { key: 'discountPct', label: 'Disc', align: 'right', render: (r) => `${Number(r.discountPct)}%` }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'taxAmount', label: 'GST', align: 'right', render: (r) => money(r.taxAmount) },
            { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) }, { key: 'acceptedQty', label: 'Accepted', align: 'right', render: (r) => number(r.acceptedQty) },
          ]} />
          <div className="ml-auto w-64 space-y-1 text-[13px]">
            {[['Subtotal', po.subtotal], ['Discount', -n(po.discountTotal)], ['GST', po.taxTotal], ['Transport', po.transportCost]].map(([l, v]) => <div key={l as string} className="flex justify-between text-muted"><span>{l}</span><span>{money(v)}</span></div>)}
            <div className="flex justify-between border-t border-line pt-1 font-semibold"><span>Total</span><span>{money(po.total)}</span></div>
          </div>
          {po.grns.length > 0 && <div className="no-print"><h4 className="label mb-1">Goods received</h4>{po.grns.map((g: any) => <div key={g.id} className="text-[12.5px]">{g.grnNumber} · {date(g.receivedDate)} · {money(g.acceptedValue)} · {g.receivedByName}</div>)}</div>}
          {po.invoices.length > 0 && <div className="no-print"><h4 className="label mb-1">Supplier invoices</h4>{po.invoices.map((i: any) => <div key={i.id} className="text-[12.5px]">{i.invoiceNumber} · {money(i.total)} <StatusBadge status={i.status} /></div>)}</div>}
        </div>
      )}
      {po && <GrnModal open={grn} onClose={() => setGrn(false)} po={po} onDone={reload} />}
      {po && <FormModal open={inv} onClose={() => setInv(false)} size="md" title="Record supplier invoice" description="Matched against goods received; any freight/price difference is posted as transport cost to the project."
        fields={[{ name: 'invoiceNumber', label: 'Supplier invoice no.', required: true }, { name: 'invoiceDate', label: 'Invoice date', type: 'date', required: true }, { name: 'dueDate', label: 'Due date', type: 'date', hint: 'Defaults to supplier terms' }, { name: 'subtotal', label: 'Taxable value', type: 'money', required: true }, { name: 'taxAmount', label: 'GST amount', type: 'money' }, { name: 'notes', label: 'Notes', type: 'textarea' }]}
        initial={{ invoiceDate: todayIso(), subtotal: n(po.subtotal) - n(po.discountTotal) + n(po.transportCost), taxAmount: po.taxTotal }}
        onSubmit={async (v) => { await api.post('/company/supplier-invoices', { ...v, supplierId: po.supplierId, purchaseOrderId: po.id, costCategory: 'MATERIAL' }); toast.success('Invoice recorded — payable created'); reload(); }} />}
    </Drawer>
  );
}

export function GrnModal({ open, onClose, po, onDone, endpoint = '/company/goods-received' }: { open: boolean; onClose: () => void; po: any; onDone: () => void; endpoint?: string }) {
  const [rows, setRows] = useState<Record<string, { received: string; accepted: string; damaged: string; remarks: string }>>({});
  const [remarks, setRemarks] = useState('');
  const [dateStr, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const items = useMemo(() => (po.items ?? []).filter((i: any) => n(i.quantity) > n(i.acceptedQty)), [po]);
  const get = (i: any) => rows[i.id] ?? { received: String(n(i.quantity) - n(i.acceptedQty)), accepted: String(n(i.quantity) - n(i.acceptedQty)), damaged: '0', remarks: '' };
  const set = (i: any, k: string, v: string) => setRows({ ...rows, [i.id]: { ...get(i), [k]: v } });
  return (
    <Modal open={open} onClose={onClose} size="lg" title={`Goods received note · ${po.poNumber}`} description="Only accepted quantities enter usable stock."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={async () => {
        setBusy(true);
        try { await api.post(endpoint, { purchaseOrderId: po.id, receivedDate: dateStr, remarks, items: items.map((i: any) => ({ poItemId: i.id, receivedQty: n(get(i).received), acceptedQty: n(get(i).accepted), damagedQty: n(get(i).damaged), qualityRemarks: get(i).remarks || null })) }); toast.success('Goods received'); onDone(); onClose(); }
        catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
      }}>Post GRN</Button></>}>
      <div className="mb-3 grid gap-3 sm:grid-cols-2"><Field label="Received date"><Input type="date" value={dateStr} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Remarks"><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field></div>
      <div className="space-y-2">
        {items.map((i: any) => (
          <div key={i.id} className="rounded-xl border border-line p-3">
            <div className="mb-2 flex justify-between text-[13px]"><b>{i.materialName ?? i.material}</b><span className="text-muted">Pending {number(n(i.quantity) - n(i.acceptedQty))} {i.unit}</span></div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Field label="Received"><Input type="number" value={get(i).received} onChange={(e) => set(i, 'received', e.target.value)} /></Field>
              <Field label="Accepted"><Input type="number" value={get(i).accepted} onChange={(e) => set(i, 'accepted', e.target.value)} /></Field>
              <Field label="Damaged"><Input type="number" value={get(i).damaged} onChange={(e) => set(i, 'damaged', e.target.value)} /></Field>
              <Field label="Quality remarks"><Input value={get(i).remarks} onChange={(e) => set(i, 'remarks', e.target.value)} /></Field>
            </div>
          </div>
        ))}
        {!items.length && <p className="text-muted">All items have been received.</p>}
      </div>
    </Modal>
  );
}

export function GoodsReceivedPage() {
  const { hasFeature } = useAuth();
  const qc = useQueryClient();
  const [poId, setPoId] = useState('');
  const po = useGet<any>(poId ? `/company/purchase-orders/${poId}` : null);
  if (!hasFeature('purchases')) return <LockedFeature feature="purchase management" />;
  return (
    <>
      <PageHeader title="Goods received" subtitle="GRNs with received, accepted, damaged and short quantities"
        actions={<div className="flex items-center gap-2"><EntitySelect className="w-72" endpoint="/company/purchase-orders" params={{ status: 'OPEN', pageSize: 200 }} value={poId} onChange={setPoId} placeholder="Receive against PO…" optionLabel={(p) => `${p.poNumber} · ${p.supplierName}`} /></div>} />
      <DataTable id="grns" endpoint="/company/goods-received" columns={[
        { key: 'grnNumber', label: 'GRN' }, { key: 'poNumber', label: 'PO' }, { key: 'supplierName', label: 'Supplier' }, { key: 'warehouseName', label: 'Received at' }, { key: 'receivedDate', label: 'Date', sort: 'date', render: (r) => date(r.receivedDate) },
        { key: 'items', label: 'Items', render: (r) => <div className="text-[12px]">{r.items.map((i: any) => `${i.material}: ${number(i.accepted)}/${number(i.received)} ${i.unit}${n(i.damaged) ? ` · ${number(i.damaged)} damaged` : ''}${n(i.short) ? ` · ${number(i.short)} short` : ''}`).join(' | ')}</div> },
        { key: 'acceptedValue', label: 'Accepted value', align: 'right', sort: 'value', render: (r) => money(r.acceptedValue) }, { key: 'receivedByName', label: 'Received by' },
      ]} />
      {po.data && <GrnModal open={!!poId} onClose={() => setPoId('')} po={po.data} onDone={() => qc.invalidateQueries()} />}
    </>
  );
}
