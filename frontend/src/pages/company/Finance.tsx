import { useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, Ban, CheckCircle2, CheckSquare, FileText, Landmark, Plus, Printer, RotateCcw, Send, Undo2, Wallet, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, dateTime, humanize, money, moneyShort, todayIso } from '@/lib/format';
import { printElement } from '@/lib/print';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, Field, Input, KeyVal, Select, Skeleton, StatusBadge, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { Drawer, Modal, useConfirm } from '@/components/ui/overlay';
import { EntitySelect, FormModal, LineItems } from '@/components/forms/Form';
import { PAY_FIELDS } from './Labour';

const n = (v: unknown) => Number(v || 0);
const METHODS = ['CASH', 'BANK_TRANSFER', 'UPI', 'CHEQUE', 'CARD', 'OTHER'];
const COST_CATEGORIES = ['MATERIAL', 'LABOUR', 'EQUIPMENT', 'TRANSPORT', 'SITE_OPERATIONS', 'OTHER', 'INDIRECT'];
const invalidate = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company') });
async function askReason(confirm: ReturnType<typeof useConfirm>, title: string) {
  const r = await confirm({ title, tone: 'danger', requireReason: true, confirmLabel: 'Confirm', description: 'Posted entries are never edited — a reversal entry is recorded in the ledger.' });
  return r.ok ? r.reason! : null;
}

// ───────────── Expenses ─────────────
export function ExpensesPage() {
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [source, setSource] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  return (
    <>
      <PageHeader title="Expenses" subtitle="Site and company expenses — supervisor submissions require your approval" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>Record expense</Button>} />
      <DataTable id="expenses" endpoint="/company/expenses" params={{ status, source }} onRowClick={(r) => setOpen(r.id)}
        toolbar={<>
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={[{ value: 'PENDING_REVIEW', label: 'Pending review' }, { value: 'UNPAID', label: 'Approved · unpaid' }, ...['CORRECTION_REQUESTED', 'APPROVED', 'PARTIALLY_PAID', 'PAID', 'REJECTED'].map((s) => ({ value: s, label: humanize(s) }))]} />
          <Select className="w-auto" value={source} onChange={(e) => setSource(e.target.value)} placeholder="All sources" options={[{ value: 'supervisor', label: 'Supervisor submissions' }, { value: 'owner', label: 'Recorded by owner' }]} />
        </>}
        columns={[
          { key: 'expenseNumber', label: 'No.' }, { key: 'expenseDate', label: 'Date', sort: 'date', render: (r) => date(r.expenseDate) },
          { key: 'description', label: 'Description', render: (r) => <div className="max-w-xs"><div className="truncate">{r.description}</div><div className="text-[11px] text-subtle">{r.categoryName} · {r.paidTo ?? '—'}</div></div> },
          { key: 'siteName', label: 'Project / site', render: (r) => <div>{r.projectName ?? 'Company'}<div className="text-[11px] text-subtle">{r.siteName ?? ''}</div></div> },
          { key: 'submittedByName', label: 'Submitted by', render: (r) => r.submittedByName ?? <span className="text-subtle">Owner</span> },
          { key: 'total', label: 'Amount', align: 'right', sort: 'amount', render: (r) => money(r.total) }, { key: 'outstanding', label: 'Unpaid', align: 'right', render: (r) => (['APPROVED', 'PARTIALLY_PAID'].includes(r.status) ? money(r.outstanding) : '—') },
          { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      <FormModal open={create} onClose={() => setCreate(false)} title="Record expense" description="Expenses you record are approved immediately and post to project cost."
        fields={[
          { name: 'categoryId', label: 'Category', type: 'entity', endpoint: '/company/expense-categories', required: true, optionLabel: (c) => `${c.name} · ${humanize(c.group)}` },
          { name: 'date', label: 'Date', type: 'date', required: true }, { name: 'projectId', label: 'Project', type: 'entity', endpoint: '/company/projects', placeholder: 'Company overhead' },
          { name: 'siteId', label: 'Site', type: 'entity', endpoint: '/company/sites', optionLabel: (s) => `${s.name} · ${s.projectName}` },
          { name: 'description', label: 'Description', required: true, span: 2 }, { name: 'amount', label: 'Amount (excl. GST)', type: 'money', required: true }, { name: 'taxAmount', label: 'GST', type: 'money' },
          { name: 'paidTo', label: 'Paid to' }, { name: 'paymentMethod', label: 'Payment method', type: 'select', options: METHODS, required: true },
          { name: 'payNow', label: 'Paid already?', type: 'switch', placeholder: 'Record payment now' },
          { name: 'financialAccountId', label: 'Paid from', type: 'entity', endpoint: '/company/accounts', showIf: (v) => !!v.payNow, optionLabel: (a) => `${a.name} · ${money(a.balance)}` },
          { name: 'remarks', label: 'Remarks', type: 'textarea' },
        ]} initial={{ date: todayIso(), paymentMethod: 'BANK_TRANSFER', taxAmount: 0, payNow: true }}
        onSubmit={async (v) => { await api.post('/company/expenses', v); toast.success('Expense recorded'); invalidate(qc); }} />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function ExpenseDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/expenses/${id}` : null);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [notes, setNotes] = useState('');
  const [pay, setPay] = useState(false);
  const [docUrl, setDocUrl] = useState<string | null>(null);
  const e = q.data?.expense;
  const review = async (action: string) => { try { await api.post(`/company/expenses/${id}/review`, { action, notes: notes || undefined }); toast.success('Expense updated'); setNotes(''); invalidate(qc); } catch (err: any) { toast.error(err.message); } };
  return (
    <Drawer open={!!id} onClose={onClose} title={e ? `${e.expenseNumber} · ${money(e.total)}` : 'Expense'} subtitle={e && <span className="flex items-center gap-2">{e.categoryName} · {date(e.expenseDate)} <StatusBadge status={e.status} /></span>}
      footer={e && <div className="flex w-full flex-wrap justify-end gap-2">
        {e.status === 'PENDING_REVIEW' && <>
          <Textarea className="min-h-[40px] w-full" value={notes} onChange={(x) => setNotes(x.target.value)} placeholder="Approval / correction notes" />
          <Button icon={<XCircle className="h-4 w-4" />} onClick={() => review('REJECT')}>Reject</Button>
          <Button icon={<Undo2 className="h-4 w-4" />} onClick={() => review('REQUEST_CORRECTION')}>Request correction</Button>
          <Button variant="primary" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => review('APPROVE')}>Approve</Button>
        </>}
        {['APPROVED', 'PARTIALLY_PAID'].includes(e.status) && <Button variant="primary" icon={<Wallet className="h-4 w-4" />} onClick={() => setPay(true)}>{e.submittedBy ? 'Reimburse' : 'Record payment'}</Button>}
        {e.status === 'APPROVED' && n(e.paidAmount) === 0 && <Button icon={<Ban className="h-4 w-4" />} onClick={async () => { const r = await askReason(confirm, 'Void this approved expense?'); if (r) { await api.post(`/company/expenses/${id}/void`, { reason: r }); invalidate(qc); } }}>Void</Button>}
      </div>}>
      {!e ? <Skeleton className="h-40" /> : (
        <div className="space-y-5">
          <p className="text-[14px]">{e.description}</p>
          <KeyVal items={[['Project', e.projectName ?? 'Company'], ['Site', e.siteName], ['Amount', money(e.amount)], ['GST', money(e.taxAmount)], ['Paid to', e.paidTo], ['Method', humanize(e.paymentMethod)], ['Submitted by', e.submittedByName ?? 'Owner'], ['Paid', money(e.paidAmount)], ['Remarks', e.remarks], ['Review notes', e.reviewNotes]]} />
          <div><h4 className="label mb-2">Receipts</h4>
            {q.data.documents.length ? <div className="flex flex-wrap gap-2">{q.data.documents.map((d: any) => <Button key={d.id} size="sm" icon={<FileText className="h-3.5 w-3.5" />} onClick={async () => setDocUrl((await api.get(`/company/documents/${d.id}/url`)).url)}>{d.fileName}</Button>)}</div> : <p className="text-[12.5px] text-muted">No receipt attached.</p>}
            {docUrl && <a href={docUrl} target="_blank" rel="noreferrer" className="mt-2 block"><img src={docUrl} alt="Receipt" className="max-h-72 rounded-xl border border-line object-contain" onError={() => undefined} /></a>}
          </div>
          <div><h4 className="label mb-2">Approval trail</h4>{q.data.approvals.map((a: any) => <div key={a.id} className="text-[12.5px]"><b>{humanize(a.action)}</b> · {a.actorName} · {dateTime(a.createdAt)}{a.notes ? ` — ${a.notes}` : ''}</div>)}</div>
          {q.data.payments.length > 0 && <div><h4 className="label mb-2">Payments</h4>{q.data.payments.map((p: any) => <div key={p.id} className="flex items-center justify-between text-[12.5px]"><span>{p.number} · {date(p.paymentDate)} · {p.accountName}</span><span className="flex items-center gap-2">{money(p.amount)} <StatusBadge status={p.status} />{p.status === 'POSTED' && <Button size="sm" variant="ghost" onClick={async () => { const r = await askReason(confirm, 'Reverse this payment?'); if (r) { await api.post(`/company/expenses/payments/${p.id}/reverse`, { reason: r }); invalidate(qc); } }}>Reverse</Button>}</span></div>)}</div>}
        </div>
      )}
      {e && <FormModal open={pay} onClose={() => setPay(false)} size="md" title="Pay expense" fields={PAY_FIELDS} initial={{ amount: n(e.total) - n(e.paidAmount), date: todayIso(), method: e.paymentMethod }}
        onSubmit={async (v) => { await api.post(`/company/expenses/${id}/pay`, v); toast.success('Payment recorded'); invalidate(qc); }} />}
    </Drawer>
  );
}

// ───────────── Income & receipts ─────────────
export function IncomePage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [type, setType] = useState('');
  const [create, setCreate] = useState(false);
  const [alloc, setAlloc] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Income & receipts" subtitle="Cash received from customers — kept separate from invoiced (recognised) revenue" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>Record receipt</Button>} />
      <DataTable id="income" endpoint="/company/income" params={{ type }}
        toolbar={<Select className="w-auto" value={type} onChange={(e) => setType(e.target.value)} placeholder="All types" options={['ADVANCE', 'MILESTONE', 'STAGE', 'ADDITIONAL_WORK', 'FINAL_SETTLEMENT', 'OTHER']} />}
        rowActions={(r) => [
          { label: 'Apply advance to invoice', hidden: !(r.status === 'POSTED' && !r.customerInvoiceId && r.incomeType !== 'OTHER' && n(r.unallocated) > 0), onClick: () => setAlloc(r) },
          { label: 'Reverse receipt', icon: <RotateCcw className="h-4 w-4" />, danger: true, hidden: r.status !== 'POSTED', onClick: async () => { const reason = await askReason(confirm, `Reverse ${r.receiptNumber}?`); if (reason) { try { await api.post(`/company/income/${r.id}/reverse`, { reason }); toast.success('Reversed'); invalidate(qc); } catch (e: any) { toast.error(e.message); } } } },
        ]}
        columns={[
          { key: 'receiptNumber', label: 'Receipt' }, { key: 'paymentDate', label: 'Date', sort: 'date', render: (r) => date(r.paymentDate) }, { key: 'clientName', label: 'Client' }, { key: 'projectName', label: 'Project' },
          { key: 'incomeType', label: 'Type', render: (r) => <Badge tone={r.customerInvoiceId ? 'info' : r.incomeType === 'OTHER' ? 'good' : 'accent'}>{r.customerInvoiceId ? `Invoice ${r.invoiceNumber}` : humanize(r.incomeType)}</Badge> },
          { key: 'amount', label: 'Amount', align: 'right', sort: 'amount', render: (r) => money(r.amount) }, { key: 'unallocated', label: 'Unapplied', align: 'right', render: (r) => (!r.customerInvoiceId && r.incomeType !== 'OTHER' && n(r.unallocated) > 0 ? money(r.unallocated) : '—') },
          { key: 'method', label: 'Method', render: (r) => humanize(r.method) }, { key: 'accountName', label: 'Account' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      <FormModal open={create} onClose={() => setCreate(false)} title="Record customer receipt" description="Against an invoice it clears the receivable; advances are held as a liability until applied; 'Other' is recognised income."
        fields={[
          { name: 'projectId', label: 'Project', type: 'entity', endpoint: '/company/projects', required: true }, { name: 'type', label: 'Income type', type: 'select', options: ['MILESTONE', 'ADVANCE', 'STAGE', 'ADDITIONAL_WORK', 'FINAL_SETTLEMENT', 'OTHER'], required: true },
          { name: 'customerInvoiceId', label: 'Against invoice (optional)', type: 'entity', endpoint: '/company/invoices', params: { status: 'OUTSTANDING', pageSize: 200 }, optionLabel: (i) => `${i.invoiceNumber} · ${i.projectName} · due ${money(i.outstanding)}`, span: 2 },
          ...PAY_FIELDS.map((f) => (f.name === 'financialAccountId' ? { ...f, label: 'Received into' } : f)), { name: 'description', label: 'Description', span: 2 },
        ]} initial={{ type: 'MILESTONE', date: todayIso(), method: 'BANK_TRANSFER' }}
        onSubmit={async (v) => { await api.post('/company/income', v); toast.success('Receipt recorded'); invalidate(qc); }} />
      <FormModal open={!!alloc} onClose={() => setAlloc(null)} size="md" title={`Apply advance ${alloc?.receiptNumber ?? ''}`} description={alloc && `Available ${money(alloc.unallocated)}`}
        fields={[{ name: 'customerInvoiceId', label: 'Invoice', type: 'entity', endpoint: '/company/invoices', params: { status: 'OUTSTANDING', projectId: alloc?.projectId, pageSize: 200 }, required: true, optionLabel: (i) => `${i.invoiceNumber} · due ${money(i.outstanding)}` }, { name: 'amount', label: 'Amount', type: 'money', required: true }]}
        initial={{ amount: alloc ? n(alloc.unallocated) : 0 }} onSubmit={async (v) => { await api.post(`/company/income/${alloc.id}/allocate`, v); toast.success('Advance applied'); invalidate(qc); }} />
    </>
  );
}

// ───────────── Customer invoices ─────────────
export function InvoicesPage() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [create, setCreate] = useState(false);
  const [head, setHead] = useState<any>({ clientId: '', projectId: '', invoiceDate: todayIso(), dueDate: '', discountAmount: 0, notes: '' });
  const [lines, setLines] = useState<any[]>([{ description: '', quantity: 1, unitPrice: 0, taxPct: 18 }]);
  const sub = lines.reduce((s, l) => s + n(l.quantity) * n(l.unitPrice), 0);
  const factor = sub ? (sub - n(head.discountAmount)) / sub : 0;
  const tax = lines.reduce((s, l) => s + n(l.quantity) * n(l.unitPrice) * factor * (n(l.taxPct) / 100), 0);
  const submit = async (issue: boolean) => {
    try {
      const inv = await api.post('/company/invoices', { ...head, dueDate: head.dueDate || null, discountAmount: n(head.discountAmount), issue, items: lines.filter((l) => l.description).map((l) => ({ description: l.description, quantity: n(l.quantity), unitPrice: n(l.unitPrice), taxPct: n(l.taxPct) })) });
      toast.success(issue ? 'Invoice issued' : 'Draft saved'); setCreate(false); invalidate(qc); nav(`/app/invoices/${inv.id}`);
    } catch (e: any) { toast.error(e.message); }
  };
  return (
    <>
      <PageHeader title="Customer invoices" subtitle="Milestone and running bills — issuing posts revenue and the receivable" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>New invoice</Button>} />
      <DataTable id="invoices" endpoint="/company/invoices" params={{ status }} onRowClick={(r) => nav(`/app/invoices/${r.id}`)}
        toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={[{ value: 'OUTSTANDING', label: 'Outstanding' }, ...['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'].map((s) => ({ value: s, label: humanize(s) }))]} />}
        columns={[
          { key: 'invoiceNumber', label: 'Invoice' }, { key: 'clientName', label: 'Client' }, { key: 'projectName', label: 'Project', render: (r) => <div>{r.projectName}{r.milestoneName && <div className="text-[11px] text-subtle">Milestone: {r.milestoneName}</div>}</div> },
          { key: 'invoiceDate', label: 'Date', sort: 'date', render: (r) => date(r.invoiceDate) }, { key: 'dueDate', label: 'Due', sort: 'due', render: (r) => date(r.dueDate) },
          { key: 'total', label: 'Total', align: 'right', sort: 'total', render: (r) => money(r.total) }, { key: 'paidAmount', label: 'Paid', align: 'right', render: (r) => money(r.paidAmount) },
          { key: 'outstanding', label: 'Outstanding', align: 'right', sort: 'outstanding', render: (r) => money(r.outstanding) }, { key: 'displayStatus', label: 'Status', render: (r) => <StatusBadge status={r.displayStatus} /> },
        ]} />
      <Modal open={create} onClose={() => setCreate(false)} size="xl" title="New customer invoice"
        footer={<><span className="mr-auto text-[13px] text-muted">Subtotal {money(sub)} · GST {money(tax)} · <b className="text-fg">Total {money(sub - n(head.discountAmount) + tax)}</b></span>
          <Button variant="ghost" onClick={() => setCreate(false)}>Cancel</Button><Button onClick={() => submit(false)}>Save draft</Button><Button variant="primary" icon={<Send className="h-4 w-4" />} onClick={() => submit(true)}>Issue invoice</Button></>}>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Field label="Project" required><EntitySelect endpoint="/company/projects" value={head.projectId} onChange={(v, p) => setHead({ ...head, projectId: v, clientId: p?.clientId ?? head.clientId })} /></Field>
          <Field label="Client" required><EntitySelect endpoint="/company/clients" value={head.clientId} onChange={(v) => setHead({ ...head, clientId: v })} /></Field>
          <Field label="Discount ₹"><Input type="number" value={head.discountAmount} onChange={(e) => setHead({ ...head, discountAmount: e.target.value })} /></Field>
          <Field label="Invoice date"><Input type="date" value={head.invoiceDate} onChange={(e) => setHead({ ...head, invoiceDate: e.target.value })} /></Field>
          <Field label="Due date"><Input type="date" value={head.dueDate} onChange={(e) => setHead({ ...head, dueDate: e.target.value })} /></Field>
        </div>
        <LineItems lines={lines} onChange={setLines} newLine={() => ({ description: '', quantity: 1, unitPrice: 0, taxPct: 18 })} total={(l) => n(l.quantity) * n(l.unitPrice) * (1 + n(l.taxPct) / 100)}
          cols={[{ key: 'description', label: 'Description', width: '50%' }, { key: 'quantity', label: 'Qty', type: 'number' }, { key: 'unitPrice', label: 'Unit price ₹', type: 'money' }, { key: 'taxPct', label: 'GST %', type: 'number' }]} />
        <Textarea className="mt-3" value={head.notes} onChange={(e) => setHead({ ...head, notes: e.target.value })} placeholder="Notes printed on the invoice" />
      </Modal>
    </>
  );
}

export function InvoiceViewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { me } = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const q = useGet<any>(`/company/invoices/${id}`);
  const [pay, setPay] = useState(false);
  if (!q.data) return <Skeleton className="h-96" />;
  const { invoice: i, items, payments, company } = q.data;
  return (
    <>
      <PageHeader crumbs={[{ label: 'Customer invoices', to: '/app/invoices' }, { label: i.invoiceNumber }]} title={i.invoiceNumber} subtitle={<span className="flex items-center gap-2">{i.clientName} · {i.projectName} <StatusBadge status={i.displayStatus} /></span>}
        actions={<>
          <Button icon={<Printer className="h-4 w-4" />} onClick={() => printElement(ref.current, i.invoiceNumber)}>Print / PDF</Button>
          {i.status === 'DRAFT' && <Button variant="primary" icon={<Send className="h-4 w-4" />} onClick={async () => { await api.post(`/company/invoices/${id}/issue`); toast.success('Issued'); invalidate(qc); }}>Issue</Button>}
          {['ISSUED', 'PARTIALLY_PAID'].includes(i.status) && <Button variant="primary" icon={<Wallet className="h-4 w-4" />} onClick={() => setPay(true)}>Record payment</Button>}
          {i.status !== 'CANCELLED' && n(i.paidAmount) === 0 && <Button variant="ghost" icon={<Ban className="h-4 w-4" />} onClick={async () => { const r = await askReason(confirm, 'Cancel this invoice?'); if (r) { await api.post(`/company/invoices/${id}/cancel`, { reason: r }); invalidate(qc); } }}>Cancel</Button>}
        </>} />
      <Card className="print-area mx-auto max-w-4xl p-8 sm:p-10" reveal={false}>
        <div ref={ref} className="text-[13px]">
          <div className="flex flex-wrap items-start justify-between gap-6 border-b border-line pb-6">
            <div className="flex items-center gap-3">
              {me?.company?.logoUrl && <img src={me.company.logoUrl} alt="" className="h-14 w-14 object-contain" />}
              <div><div className="text-lg font-semibold">{company.legalName ?? company.name}</div><div className="max-w-xs text-muted">{company.address}</div><div className="text-muted">GSTIN {company.gstin ?? '—'} · {company.phone}</div></div>
            </div>
            <div className="text-right"><div className="text-2xl font-semibold tracking-tight">TAX INVOICE</div><div className="mt-1 text-muted">{i.invoiceNumber}</div><div className="text-muted">Date {date(i.invoiceDate)} · Due {date(i.dueDate)}</div></div>
          </div>
          <div className="grid gap-6 py-6 sm:grid-cols-2">
            <div><div className="label mb-1">Bill to</div><div className="font-medium">{i.clientName}</div><div className="text-muted">{i.clientAddress}</div><div className="text-muted">GSTIN {i.clientGstin ?? '—'}</div></div>
            <div className="sm:text-right"><div className="label mb-1">Project</div><div className="font-medium">{i.projectName}</div><div className="text-muted">{i.projectCode}{i.milestoneName ? ` · Milestone: ${i.milestoneName}` : ''}</div></div>
          </div>
          <table className="w-full text-left">
            <thead><tr className="border-y border-line text-[11px] uppercase tracking-wide text-subtle"><th className="py-2">#</th><th>Description</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">GST</th><th className="text-right">Amount</th></tr></thead>
            <tbody>{items.map((it: any, k: number) => <tr key={it.id} className="border-b border-line/60"><td className="py-2.5">{k + 1}</td><td>{it.description}</td><td className="text-right">{Number(it.quantity)}</td><td className="text-right">{money(it.unitPrice)}</td><td className="text-right">{Number(it.taxPct)}%</td><td className="text-right">{money(it.amount)}</td></tr>)}</tbody>
          </table>
          <div className="ml-auto mt-4 w-72 space-y-1">
            {[['Subtotal', i.subtotal], ['Discount', -n(i.discountAmount)], ['GST', i.taxTotal]].map(([l, v]) => <div key={l} className="flex justify-between text-muted"><span>{l}</span><span>{money(v)}</span></div>)}
            <div className="flex justify-between border-t border-line pt-1.5 text-[15px] font-semibold"><span>Total</span><span>{money(i.total)}</span></div>
            <div className="flex justify-between text-muted"><span>Paid</span><span>{money(i.paidAmount)}</span></div>
            <div className="flex justify-between font-medium"><span>Balance due</span><span>{money(i.outstanding)}</span></div>
          </div>
          <div className="mt-8 grid gap-6 border-t border-line pt-5 sm:grid-cols-2">
            <div><div className="label mb-1">Bank details</div><div className="text-muted">{company.bankName} · A/c {company.bankAccountNumber} · IFSC {company.bankIfsc}</div>{i.notes && <p className="mt-2 text-muted">{i.notes}</p>}</div>
            {payments.length > 0 && <div><div className="label mb-1">Payments</div>{payments.map((p: any, k: number) => <div key={k} className="flex justify-between text-muted"><span>{p.receiptNumber} · {date(p.paymentDate)} {p.kind === 'ADVANCE_APPLIED' ? '(advance)' : ''}</span><span>{money(p.amount)}</span></div>)}</div>}
          </div>
        </div>
      </Card>
      <FormModal open={pay} onClose={() => setPay(false)} size="md" title={`Receive payment · ${i.invoiceNumber}`} fields={PAY_FIELDS.map((f) => (f.name === 'financialAccountId' ? { ...f, label: 'Received into' } : f))} initial={{ amount: n(i.outstanding), date: todayIso(), method: 'BANK_TRANSFER' }}
        onSubmit={async (v) => { await api.post('/company/income', { ...v, projectId: i.projectId, customerInvoiceId: i.id, type: i.milestoneId ? 'MILESTONE' : 'STAGE' }); toast.success('Payment recorded'); invalidate(qc); }} />
    </>
  );
}

// ───────────── Supplier invoices & payments ─────────────
export function SupplierPaymentsPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [tab, setTab] = useState<'invoices' | 'payments'>('invoices');
  const [status, setStatus] = useState('OPEN');
  const [pay, setPay] = useState<any | null>(null);
  const [create, setCreate] = useState(false);
  return (
    <>
      <PageHeader title="Supplier payments" subtitle="Supplier invoices, due dates, partial payments and outstanding balances" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>Record supplier invoice</Button>} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'invoices', label: 'Supplier invoices' }, { value: 'payments', label: 'Payments made' }]} />
      {tab === 'invoices' ? (
        <DataTable id="sinv" endpoint="/company/supplier-invoices" params={{ status }}
          toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All" options={[{ value: 'OPEN', label: 'Unpaid & partially paid' }, ...['UNPAID', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'].map((s) => ({ value: s, label: humanize(s) }))]} />}
          rowActions={(r) => [
            { label: 'Pay', icon: <Wallet className="h-4 w-4" />, hidden: !['UNPAID', 'PARTIALLY_PAID'].includes(r.status), onClick: () => setPay(r) },
            { label: 'Cancel invoice', danger: true, hidden: r.status === 'CANCELLED' || n(r.paidAmount) > 0, onClick: async () => { const reason = await askReason(confirm, `Cancel ${r.invoiceNumber}?`); if (reason) { await api.post(`/company/supplier-invoices/${r.id}/cancel`, { reason }); invalidate(qc); } } },
          ]}
          columns={[
            { key: 'invoiceNumber', label: 'Invoice', render: (r) => <div>{r.invoiceNumber}<div className="text-[11px] text-subtle">{r.internalNumber}{r.poNumber ? ` · ${r.poNumber}` : ''}</div></div> }, { key: 'supplierName', label: 'Supplier' }, { key: 'projectName', label: 'Project' },
            { key: 'invoiceDate', label: 'Date', sort: 'date', render: (r) => date(r.invoiceDate) }, { key: 'dueDate', label: 'Due', sort: 'due', render: (r) => <span className={cn(r.isOverdue && 'font-medium text-bad')}>{date(r.dueDate)}</span> },
            { key: 'total', label: 'Total', align: 'right', sort: 'total', render: (r) => money(r.total) }, { key: 'paidAmount', label: 'Paid', align: 'right', render: (r) => money(r.paidAmount) },
            { key: 'outstanding', label: 'Outstanding', align: 'right', sort: 'outstanding', render: (r) => money(r.outstanding) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.isOverdue ? 'OVERDUE' : r.status} /> },
          ]} />
      ) : (
        <DataTable id="spay" endpoint="/company/supplier-payments" rowActions={(r) => [{ label: 'Reverse payment', icon: <RotateCcw className="h-4 w-4" />, danger: true, hidden: r.status !== 'POSTED', onClick: async () => { const reason = await askReason(confirm, `Reverse ${r.paymentNumber}?`); if (reason) { await api.post(`/company/supplier-payments/${r.id}/reverse`, { reason }); toast.success('Reversed'); invalidate(qc); } } }]} columns={[
          { key: 'paymentNumber', label: 'Payment' }, { key: 'supplierName', label: 'Supplier' }, { key: 'invoiceNumber', label: 'Invoice' }, { key: 'paymentDate', label: 'Date', sort: 'date', render: (r) => date(r.paymentDate) },
          { key: 'amount', label: 'Amount', align: 'right', sort: 'amount', render: (r) => money(r.amount) }, { key: 'method', label: 'Method', render: (r) => humanize(r.method) }, { key: 'reference', label: 'Reference' }, { key: 'accountName', label: 'From' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      )}
      <FormModal open={!!pay} onClose={() => setPay(null)} size="md" title={`Pay ${pay?.supplierName ?? ''} · ${pay?.invoiceNumber ?? ''}`} fields={PAY_FIELDS} initial={{ amount: pay ? n(pay.outstanding) : 0, date: todayIso(), method: 'BANK_TRANSFER' }}
        onSubmit={async (v) => { await api.post('/company/supplier-payments', { ...v, supplierInvoiceId: pay.id }); toast.success('Payment recorded'); invalidate(qc); }} />
      <FormModal open={create} onClose={() => setCreate(false)} title="Record supplier invoice" description="For invoices without a purchase order (rentals, services, direct site purchases). PO invoices are recorded from the PO."
        fields={[{ name: 'supplierId', label: 'Supplier', type: 'entity', endpoint: '/company/suppliers', required: true }, { name: 'invoiceNumber', label: 'Supplier invoice no.', required: true },
          { name: 'invoiceDate', label: 'Invoice date', type: 'date', required: true }, { name: 'dueDate', label: 'Due date', type: 'date' }, { name: 'projectId', label: 'Project', type: 'entity', endpoint: '/company/projects' },
          { name: 'siteId', label: 'Site', type: 'entity', endpoint: '/company/sites' }, { name: 'costCategory', label: 'Cost category', type: 'select', options: COST_CATEGORIES, required: true },
          { name: 'subtotal', label: 'Taxable value', type: 'money', required: true }, { name: 'taxAmount', label: 'GST', type: 'money' }, { name: 'notes', label: 'Notes', type: 'textarea' }]}
        initial={{ invoiceDate: todayIso(), costCategory: 'EQUIPMENT', taxAmount: 0 }} onSubmit={async (v) => { await api.post('/company/supplier-invoices', v); toast.success('Invoice recorded'); invalidate(qc); }} />
    </>
  );
}

// ───────────── Financial accounts & ledger ─────────────
export function AccountsPage() {
  const qc = useQueryClient();
  const accounts = useGet<any[]>('/company/accounts');
  const [tab, setTab] = useState<'accounts' | 'journal' | 'coa' | 'periods'>('accounts');
  const [create, setCreate] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [statement, setStatement] = useState<any | null>(null);
  const coa = useGet<any[]>(tab === 'coa' ? '/company/ledger/accounts' : null);
  const periods = useGet<any[]>(tab === 'periods' ? '/company/accounting-periods' : null);
  const [entry, setEntry] = useState<string | null>(null);
  const [newPeriod, setNewPeriod] = useState(false);
  const total = (t: string[]) => (accounts.data ?? []).filter((a) => t.includes(a.type)).reduce((s, a) => s + n(a.balance), 0);
  return (
    <>
      <PageHeader title="Financial accounts" subtitle="Cash, bank and UPI accounts, transfers, reconciliation and the double-entry ledger"
        actions={<><Button icon={<ArrowLeftRight className="h-4 w-4" />} onClick={() => setTransfer(true)}>Transfer funds</Button><Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>New account</Button></>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total cash" value={moneyShort(total(['CASH']))} tone="good" loading={!accounts.data} /><StatCard label="Total bank" value={moneyShort(total(['BANK']))} tone="info" loading={!accounts.data} />
        <StatCard label="UPI & others" value={moneyShort(total(['UPI', 'OTHER']))} tone="accent" loading={!accounts.data} /><StatCard label="Unreconciled lines" value={(accounts.data ?? []).reduce((s, a) => s + a.unreconciled, 0)} tone="warn" loading={!accounts.data} />
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'accounts', label: 'Accounts' }, { value: 'journal', label: 'Journal entries' }, { value: 'coa', label: 'Chart of accounts' }, { value: 'periods', label: 'Accounting periods' }]} />
      {tab === 'accounts' && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(accounts.data ?? []).map((a, i) => (
          <Card key={a.id} hover delay={i * 40} className={cn('cursor-pointer p-5', !a.active && 'opacity-60')} onClick={() => setStatement(a)}>
            <div className="flex items-start justify-between"><span className="grid h-10 w-10 place-items-center rounded-xl bg-accent/12 text-accent-2"><Landmark className="h-4 w-4" /></span><Badge>{a.type === 'UPI' ? 'UPI' : humanize(a.type)}</Badge></div>
            <div className="mt-4 text-2xl font-semibold tracking-tight">{money(a.balance)}</div>
            <div className="mt-1 font-medium">{a.name}</div>
            <div className="text-[12px] text-subtle">{a.bankName ? `${a.bankName} · ${a.accountNumber ?? ''}` : a.upiId ?? 'Cash in hand'}</div>
            {a.unreconciled > 0 && <div className="mt-3 text-[11.5px] text-warn">{a.unreconciled} unreconciled transaction(s)</div>}
          </Card>
        ))}
      </div>}
      {tab === 'journal' && <DataTable id="journal" endpoint="/company/ledger/entries" pageSize={25} onRowClick={(r) => setEntry(r.id)} columns={[
        { key: 'entryNumber', label: 'Entry' }, { key: 'entryDate', label: 'Date', sort: 'date', render: (r) => date(r.entryDate) }, { key: 'description', label: 'Description', className: 'max-w-md truncate' },
        { key: 'sourceType', label: 'Source', render: (r) => humanize(r.sourceType) }, { key: 'total', label: 'Amount', align: 'right', sort: 'total', render: (r) => money(r.total) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'createdByName', label: 'By' },
      ]} />}
      {tab === 'coa' && <DataTable id="coa" rows={coa.data ?? []} loading={coa.isLoading} pageSize={50} columns={[
        { key: 'code', label: 'Code' }, { key: 'name', label: 'Account' }, { key: 'type', label: 'Type', render: (r) => <Badge>{humanize(r.type)}</Badge> }, { key: 'debit', label: 'Debits', align: 'right', render: (r) => money(r.debit) },
        { key: 'credit', label: 'Credits', align: 'right', render: (r) => money(r.credit) }, { key: 'balance', label: 'Balance', align: 'right', render: (r) => <b>{money(r.balance)}</b> },
      ]} />}
      {tab === 'periods' && <DataTable id="periods-acc" rows={periods.data ?? []} toolbar={<Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setNewPeriod(true)}>New period</Button>} columns={[
        { key: 'name', label: 'Period' }, { key: 'startDate', label: 'From', render: (r) => date(r.startDate) }, { key: 'endDate', label: 'To', render: (r) => date(r.endDate) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status === 'OPEN' ? 'ACTIVE' : 'CLOSED'} label={humanize(r.status)} /> },
        { key: 'a', label: '', render: (r) => <Button size="sm" variant="ghost" onClick={async () => { await api.post(`/company/accounting-periods/${r.id}/${r.status === 'OPEN' ? 'close' : 'reopen'}`); invalidate(qc); }}>{r.status === 'OPEN' ? 'Close period' : 'Reopen'}</Button> },
      ]} />}
      <FormModal open={create} onClose={() => setCreate(false)} title="New financial account" fields={[{ name: 'name', label: 'Account name', required: true }, { name: 'type', label: 'Type', type: 'select', options: ['CASH', 'BANK', 'UPI', 'OTHER'], required: true }, { name: 'bankName', label: 'Bank name', showIf: (v) => v.type === 'BANK' }, { name: 'accountNumber', label: 'Account number', showIf: (v) => v.type === 'BANK' }, { name: 'ifsc', label: 'IFSC', showIf: (v) => v.type === 'BANK' }, { name: 'upiId', label: 'UPI ID', showIf: (v) => v.type === 'UPI' }, { name: 'openingBalance', label: 'Opening balance', type: 'money' }, { name: 'openingDate', label: 'Opening date', type: 'date' }]}
        initial={{ type: 'BANK', openingBalance: 0, openingDate: todayIso() }} onSubmit={async (v) => { await api.post('/company/accounts', v); toast.success('Account created'); invalidate(qc); }} />
      <FormModal open={transfer} onClose={() => setTransfer(false)} size="md" title="Transfer funds" fields={[{ name: 'fromAccountId', label: 'From', type: 'entity', endpoint: '/company/accounts', required: true, optionLabel: (a) => `${a.name} · ${money(a.balance)}` }, { name: 'toAccountId', label: 'To', type: 'entity', endpoint: '/company/accounts', required: true, optionLabel: (a) => a.name }, { name: 'amount', label: 'Amount', type: 'money', required: true }, { name: 'date', label: 'Date', type: 'date' }, { name: 'reference', label: 'Reference' }, { name: 'notes', label: 'Notes' }]}
        initial={{ date: todayIso() }} onSubmit={async (v) => { await api.post('/company/accounts/transfers', v); toast.success('Transfer posted'); invalidate(qc); }} />
      <FormModal open={newPeriod} onClose={() => setNewPeriod(false)} size="md" title="New accounting period" description="Closed periods block any posting dated inside them." fields={[{ name: 'name', label: 'Name', required: true, span: 2 }, { name: 'startDate', label: 'From', type: 'date', required: true }, { name: 'endDate', label: 'To', type: 'date', required: true }]}
        onSubmit={async (v) => { await api.post('/company/accounting-periods', v); invalidate(qc); }} />
      <StatementDrawer account={statement} onClose={() => setStatement(null)} />
      <EntryDrawer id={entry} onClose={() => setEntry(null)} />
    </>
  );
}

function StatementDrawer({ account, onClose }: { account: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [from, setFrom] = useState(new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const [to, setTo] = useState(todayIso());
  const q = useGet<any>(account ? `/company/accounts/${account.id}/statement` : null, { from, to });
  const [sel, setSel] = useState<Set<string>>(new Set());
  return (
    <Drawer open={!!account} onClose={onClose} width="max-w-4xl" title={account ? `${account.name} · statement` : ''} subtitle={q.data && `Opening ${money(q.data.opening)} · Closing ${money(q.data.closing)}`}
      footer={sel.size > 0 && <Button variant="primary" icon={<CheckSquare className="h-4 w-4" />} onClick={async () => { await api.post('/company/accounts/reconcile', { lineIds: [...sel], statementDate: to }); toast.success(`${sel.size} reconciled`); setSel(new Set()); invalidate(qc); }}>Mark {sel.size} as reconciled</Button>}>
      <div className="mb-3 flex gap-2"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" /><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" /></div>
      <DataTable bare id="statement" searchable rows={q.data?.lines ?? []} loading={q.isLoading} pageSize={50} columns={[
        { key: 'sel', label: '', render: (r) => (r.reconciled ? <CheckCircle2 className="h-4 w-4 text-good" /> : <input type="checkbox" className="accent-[rgb(var(--accent))]" checked={sel.has(r.id)} onChange={() => setSel((s) => { const x = new Set(s); x.has(r.id) ? x.delete(r.id) : x.add(r.id); return x; })} />) },
        { key: 'date', label: 'Date', render: (r) => date(r.date) }, { key: 'description', label: 'Description', className: 'max-w-xs truncate' }, { key: 'reference', label: 'Ref' },
        { key: 'inflow', label: 'In', align: 'right', render: (r) => (n(r.inflow) ? money(r.inflow) : '') }, { key: 'outflow', label: 'Out', align: 'right', render: (r) => (n(r.outflow) ? money(r.outflow) : '') }, { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) },
      ]} />
    </Drawer>
  );
}

function EntryDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/ledger/entries/${id}` : null);
  const e = q.data?.entry;
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-3xl" title={e ? `${e.entryNumber}` : 'Journal entry'} subtitle={e && <span className="flex items-center gap-2">{date(e.entryDate)} · {humanize(e.sourceType)} <StatusBadge status={e.status} /></span>}>
      {e && <><p className="mb-4">{e.description}</p>{e.reversalReason && <p className="mb-3 text-[12.5px] text-bad">Reversed: {e.reversalReason}</p>}
        <DataTable bare id="je-lines" searchable={false} rows={q.data.lines} columns={[{ key: 'accountName', label: 'Account', render: (r) => <div>{r.accountName}<div className="text-[11px] text-subtle">{r.accountCode}</div></div> }, { key: 'projectName', label: 'Project' }, { key: 'siteName', label: 'Site' }, { key: 'debit', label: 'Debit', align: 'right', render: (r) => (n(r.debit) ? money(r.debit) : '') }, { key: 'credit', label: 'Credit', align: 'right', render: (r) => (n(r.credit) ? money(r.credit) : '') }]} />
      </>}
    </Drawer>
  );
}

