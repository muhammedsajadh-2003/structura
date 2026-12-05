import { useEffect, useState } from 'react';
import { Camera, FileText, Plus, Receipt, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { ago, date, humanize, money, todayIso } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Field, Input, Select, StatusBadge, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { Drawer, Modal } from '@/components/ui/overlay';
import { FileDrop } from '@/components/forms/Uploads';
import { List, Row, SiteSelect, n, useDraft, useSubmit } from './ui';

const METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'OTHER'];
const ISSUE_CATEGORIES = ['MATERIAL_SHORTAGE', 'LABOUR_SHORTAGE', 'EQUIPMENT', 'QUALITY', 'SAFETY', 'WEATHER', 'SITE_ACCESS', 'DESIGN', 'OTHER'];

// ───────────── Expenses ─────────────
const EXP_INIT = { siteId: '', categoryId: '', date: todayIso(), description: '', amount: '', taxAmount: '', paymentMethod: 'CASH', paidTo: '', remarks: '' };

export function SupExpensesPage() {
  const q = useGet<any[]>('/supervisor/expenses');
  const [edit, setEdit] = useState<any | null>(null);
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const rows = (q.data ?? []).filter((e) => tab === 'all' || ['DRAFT', 'PENDING_REVIEW', 'CORRECTION_REQUESTED', 'APPROVED', 'PARTIALLY_PAID'].includes(e.status));
  const pendingTotal = (q.data ?? []).filter((e) => e.status === 'PENDING_REVIEW').reduce((s, e) => s + n(e.total), 0);
  const toReimburse = (q.data ?? []).filter((e) => ['APPROVED', 'PARTIALLY_PAID'].includes(e.status)).reduce((s, e) => s + n(e.total) - n(e.paidAmount), 0);
  return (
    <>
      <PageHeader title="Site expenses" subtitle="Submit site expenses with receipts — the owner approves before anything is paid" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>Add expense</Button>} />
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div className="card p-3"><div className="text-[11px] text-subtle">Awaiting approval</div><div className="text-[17px] font-semibold">{money(pendingTotal)}</div></div>
        <div className="card p-3"><div className="text-[11px] text-subtle">Approved, to be reimbursed</div><div className="text-[17px] font-semibold">{money(toReimburse)}</div></div>
      </div>
      <Tabs className="mb-3" value={tab} onChange={setTab} tabs={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
      <List loading={q.isLoading} empty={rows.length === 0}>
        {rows.map((e) => {
          const editable = ['DRAFT', 'CORRECTION_REQUESTED'].includes(e.status);
          return (
            <Row key={e.id} accent={e.status === 'CORRECTION_REQUESTED' ? 'warn' : e.status === 'REJECTED' ? 'bad' : e.status === 'PAID' ? 'good' : undefined}
              title={e.description} meta={<>{e.expenseNumber} · {e.categoryName} · {e.siteName ?? '—'} · {date(e.expenseDate)}{e.receiptDocumentId ? ' · receipt attached' : ''}</>}
              right={<div><div className="text-[15px] font-semibold">{money(e.total)}</div><StatusBadge status={e.status} /></div>} onClick={editable ? () => setEdit(e) : undefined}>
              {e.reviewNotes && <p className="mt-2 rounded-lg bg-warn/10 px-3 py-2 text-[12px] text-warn">Owner: {e.reviewNotes}</p>}
              {editable && <p className="mt-2 text-[12px] font-medium text-accent-2">Tap to {e.status === 'DRAFT' ? 'finish & submit' : 'correct & resubmit'}</p>}
            </Row>
          );
        })}
      </List>
      {edit && <ExpenseForm existing={edit.id ? edit : null} onClose={() => setEdit(null)} />}
    </>
  );
}

function ExpenseForm({ existing, onClose }: { existing: any | null; onClose: () => void }) {
  const d = useDraft(existing ? `expense-${existing.id}` : 'expense-new', existing
    ? { siteId: existing.siteId ?? '', categoryId: existing.categoryId, date: existing.expenseDate, description: existing.description, amount: String(existing.amount), taxAmount: String(n(existing.taxAmount) || ''), paymentMethod: existing.paymentMethod, paidTo: existing.paidTo ?? '', remarks: existing.remarks ?? '' }
    : EXP_INIT);
  const v = d.value;
  const cats = useGet<any[]>('/supervisor/expense-categories', undefined, { staleTime: 300_000 });
  const [receipt, setReceipt] = useState<string | null>(existing?.receiptDocumentId ?? null);
  const [busy, setBusy] = useState(false);
  const submit = useSubmit();
  const valid = v.siteId && v.categoryId && v.description.trim().length >= 2 && n(v.amount) > 0;
  const send = async (asDraft: boolean) => {
    setBusy(true);
    const body = { siteId: v.siteId, categoryId: v.categoryId, date: v.date, description: v.description.trim(), amount: Number(v.amount), taxAmount: Number(v.taxAmount || 0), paymentMethod: v.paymentMethod, paidTo: v.paidTo || null, remarks: v.remarks || null, receiptDocumentId: receipt, submit: !asDraft };
    const ok = await submit(existing ? 'PUT' : 'POST', existing ? `/supervisor/expenses/${existing.id}` : '/supervisor/expenses', body, `Expense · ${v.description}`, asDraft ? 'Draft saved' : 'Expense submitted for approval');
    setBusy(false); if (ok) { d.clear(); onClose(); }
  };
  return (
    <Modal open onClose={onClose} size="lg" title={existing ? `Edit ${existing.expenseNumber}` : 'Add site expense'}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button loading={busy} disabled={!valid} onClick={() => send(true)}>Save draft</Button><Button variant="primary" loading={busy} disabled={!valid} onClick={() => send(false)}>Submit</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site" required><SiteSelect value={v.siteId} onChange={(id) => d.set('siteId', id)} /></Field>
        <Field label="Category" required><Select className="h-11" value={v.categoryId} onChange={(e) => d.set('categoryId', e.target.value)} placeholder="Choose category" options={(cats.data ?? []).map((c) => ({ value: c.id, label: c.name }))} /></Field>
        <Field label="What was it for?" required className="sm:col-span-2"><Input className="h-11" value={v.description} onChange={(e) => d.set('description', e.target.value)} placeholder="e.g. Diesel for generator" /></Field>
        <Field label="Amount ₹" required><Input type="number" inputMode="decimal" className="h-11 text-[16px] font-semibold" value={v.amount} onChange={(e) => d.set('amount', e.target.value)} /></Field>
        <Field label="GST ₹ (if on bill)"><Input type="number" inputMode="decimal" className="h-11" value={v.taxAmount} onChange={(e) => d.set('taxAmount', e.target.value)} /></Field>
        <Field label="Date"><Input type="date" className="h-11" max={todayIso()} value={v.date} onChange={(e) => d.set('date', e.target.value)} /></Field>
        <Field label="Paid via"><Select className="h-11" value={v.paymentMethod} onChange={(e) => d.set('paymentMethod', e.target.value)} options={METHODS} /></Field>
        <Field label="Paid to"><Input className="h-11" value={v.paidTo} onChange={(e) => d.set('paidTo', e.target.value)} placeholder="Shop / vendor / person" /></Field>
        <Field label="Remarks"><Input className="h-11" value={v.remarks} onChange={(e) => d.set('remarks', e.target.value)} /></Field>
        <div className="sm:col-span-2">
          <div className="label mb-1.5 flex items-center gap-1.5"><Receipt className="h-3.5 w-3.5" />Receipt / bill photo {receipt && <Badge tone="good">Attached</Badge>}</div>
          {v.siteId ? <FileDrop photos compact endpoint="/supervisor/documents" accept="image/*,application/pdf" label="Snap or upload the bill" meta={{ entityType: 'RECEIPT', siteId: v.siteId, kind: 'RECEIPT' }} onUploaded={(docs) => setReceipt(docs[docs.length - 1]?.id ?? null)} />
            : <p className="text-[12px] text-muted">Select a site first.</p>}
        </div>
      </div>
    </Modal>
  );
}

// ───────────── Daily site reports ─────────────
const REPORT_INIT = { siteId: '', reportDate: todayIso(), weather: '', workingHours: '9:00 – 18:00', stages: '', workPerformed: '', workCompleted: '', quantityCompleted: '', workersPresent: '0', workersAbsent: '0', materialsConsumed: '', materialsReceived: '', equipmentUsed: '', issues: '', delays: '', safetyObservations: '', nextDayPlan: '', remarks: '' };
const WEATHER = ['Sunny', 'Cloudy', 'Light rain', 'Heavy rain', 'Windy', 'Hot', 'Cold'];

export function SupReportsPage() {
  const q = useGet<any[]>('/supervisor/daily-reports');
  const [open, setOpen] = useState<any | null>(null);
  const [view, setView] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Daily site reports" subtitle="One report per site per day — submitted reports are versioned and locked" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen({})}>Today's report</Button>} />
      <List loading={q.isLoading} empty={q.data?.length === 0}>
        {(q.data ?? []).map((r) => {
          const editable = ['DRAFT', 'CORRECTION_REQUESTED'].includes(r.status);
          return (
            <Row key={r.id} accent={r.status === 'CORRECTION_REQUESTED' ? 'warn' : r.status === 'DRAFT' ? undefined : 'good'} title={`${r.siteName} · ${date(r.reportDate)}`}
              meta={<>{r.workersPresent} present · {r.workersAbsent} absent{r.weather ? ` · ${r.weather}` : ''}{r.photos ? ` · ${r.photos} photo(s)` : ''} · v{r.version}</>} right={<StatusBadge status={r.status} />}
              onClick={() => (editable ? setOpen(r) : setView(r))}>
              <p className="mt-1.5 line-clamp-2 text-[12.5px] text-muted">{r.workPerformed}</p>
              {r.reviewNotes && <p className="mt-2 rounded-lg bg-warn/10 px-3 py-2 text-[12px] text-warn">Owner: {r.reviewNotes}</p>}
            </Row>
          );
        })}
      </List>
      {open && <ReportForm existing={open.id ? open : null} onClose={() => setOpen(null)} />}
      <Drawer open={!!view} onClose={() => setView(null)} title={view ? `${view.siteName} · ${date(view.reportDate)}` : ''} subtitle={view && <StatusBadge status={view.status} />}>
        {view && <div className="space-y-4 text-[13px]">
          {([['Weather', view.weather], ['Working hours', view.workingHours], ['Stages', view.stages], ['Work performed', view.workPerformed], ['Work completed', view.workCompleted], ['Quantity completed', view.quantityCompleted], ['Materials consumed', view.materialsConsumed], ['Materials received', view.materialsReceived], ['Equipment', view.equipmentUsed], ['Issues', view.issues], ['Delays', view.delays], ['Safety', view.safetyObservations], ['Plan for tomorrow', view.nextDayPlan], ['Remarks', view.remarks]] as Array<[string, string]>)
            .filter(([, v]) => v).map(([l, v]) => <div key={l}><div className="label mb-1">{l}</div><p className="whitespace-pre-wrap">{v}</p></div>)}
        </div>}
      </Drawer>
    </>
  );
}

function ReportForm({ existing, onClose }: { existing: any | null; onClose: () => void }) {
  const init = existing ? Object.fromEntries(Object.keys(REPORT_INIT).map((k) => [k, existing[k] === null || existing[k] === undefined ? '' : String(existing[k])])) as typeof REPORT_INIT : REPORT_INIT;
  const d = useDraft(existing ? `report-${existing.id}` : 'report-new', init);
  const v = d.value;
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const submit = useSubmit();
  const prefill = async () => {
    if (!v.siteId) return toast.error('Select a site first');
    try {
      const p = await api.get(`/supervisor/daily-reports/prefill?siteId=${v.siteId}&date=${v.reportDate}`);
      d.setValue((s) => ({ ...s, workersPresent: String(p.workersPresent), workersAbsent: String(p.workersAbsent), workPerformed: s.workPerformed || p.workPerformed, materialsConsumed: s.materialsConsumed || p.materialsConsumed, materialsReceived: s.materialsReceived || p.materialsReceived, issues: s.issues || p.issues, delays: s.delays || p.delays }));
      toast.success("Filled from today's attendance, progress, materials and issues");
    } catch (e: any) { toast.error(e.message); }
  };
  useEffect(() => { if (!existing && v.siteId && !v.workPerformed) prefill(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [v.siteId, v.reportDate]);
  const send = async (asDraft: boolean) => {
    setBusy(true);
    const body = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : x])), siteId: v.siteId, reportDate: v.reportDate, workPerformed: v.workPerformed, workersPresent: Number(v.workersPresent || 0), workersAbsent: Number(v.workersAbsent || 0), photoIds, submit: !asDraft };
    const ok = await submit('POST', '/supervisor/daily-reports', body, `Daily report · ${v.reportDate}`, asDraft ? 'Draft saved' : 'Daily report submitted');
    setBusy(false); if (ok) { d.clear(); onClose(); }
  };
  const area = (k: keyof typeof REPORT_INIT, label: string, placeholder?: string) => <Field label={label} className="sm:col-span-2"><Textarea value={v[k]} onChange={(e) => d.set(k, e.target.value)} placeholder={placeholder} /></Field>;
  const valid = v.siteId && v.workPerformed.trim().length >= 3;
  return (
    <Modal open onClose={onClose} size="xl" title={existing ? `Daily report · ${date(existing.reportDate)}` : 'Daily site report'} description={d.hasDraft ? 'Draft restored from this device — it autosaves as you type.' : 'Autosaves on this device as you type.'}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button loading={busy} disabled={!valid} onClick={() => send(true)}>Save draft</Button><Button variant="primary" loading={busy} disabled={!valid} onClick={() => send(false)}>Submit report</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site" required><SiteSelect value={v.siteId} onChange={(id) => d.set('siteId', id)} /></Field>
        <Field label="Date" required><Input type="date" className="h-11" max={todayIso()} value={v.reportDate} disabled={!!existing} onChange={(e) => d.set('reportDate', e.target.value)} /></Field>
        <Field label="Weather"><Select className="h-11" value={v.weather} onChange={(e) => d.set('weather', e.target.value)} placeholder="—" options={WEATHER} /></Field>
        <Field label="Working hours"><Input className="h-11" value={v.workingHours} onChange={(e) => d.set('workingHours', e.target.value)} /></Field>
        <Field label="Workers present"><Input type="number" inputMode="numeric" className="h-11" value={v.workersPresent} onChange={(e) => d.set('workersPresent', e.target.value)} /></Field>
        <Field label="Workers absent"><Input type="number" inputMode="numeric" className="h-11" value={v.workersAbsent} onChange={(e) => d.set('workersAbsent', e.target.value)} /></Field>
        <div className="sm:col-span-2"><Button size="sm" variant="ghost" icon={<Sparkles className="h-3.5 w-3.5" />} onClick={prefill}>Auto-fill from today's records</Button></div>
        <Field label="Construction stages worked on" className="sm:col-span-2"><Input className="h-11" value={v.stages} onChange={(e) => d.set('stages', e.target.value)} /></Field>
        {area('workPerformed', 'Work performed *', 'Activities carried out today')}
        {area('workCompleted', 'Work completed')}
        {area('quantityCompleted', 'Quantities completed')}
        {area('materialsConsumed', 'Materials consumed')}
        {area('materialsReceived', 'Materials received')}
        {area('equipmentUsed', 'Equipment used')}
        {area('issues', 'Issues')}
        {area('delays', 'Delays')}
        {area('safetyObservations', 'Safety observations')}
        {area('nextDayPlan', 'Plan for tomorrow')}
        {area('remarks', 'Remarks')}
        <div className="sm:col-span-2">
          <div className="label mb-1.5 flex items-center gap-1.5"><Camera className="h-3.5 w-3.5" />Site photos</div>
          {v.siteId ? <FileDrop photos compact endpoint="/supervisor/documents" accept="image/*" meta={{ entityType: 'DAILY_REPORT', siteId: v.siteId, kind: 'PHOTO' }} onUploaded={(docs) => setPhotoIds((p) => [...p, ...docs.map((x) => x.id)])} /> : <p className="text-[12px] text-muted">Select a site first.</p>}
        </div>
      </div>
    </Modal>
  );
}

// ───────────── Issues ─────────────
const ISSUE_INIT = { siteId: '', title: '', category: 'MATERIAL_SHORTAGE', priority: 'MEDIUM', description: '', requiredAction: '' };

export function SupIssuesPage() {
  const q = useGet<any[]>('/supervisor/issues');
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const [create, setCreate] = useState(false);
  const rows = (q.data ?? []).filter((i) => tab === 'all' || !['RESOLVED', 'CLOSED'].includes(i.status));
  return (
    <>
      <PageHeader title="Site issues" subtitle="Report problems on site — the owner tracks them through to resolution" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>Report issue</Button>} />
      <Tabs className="mb-3" value={tab} onChange={setTab} tabs={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
      <List loading={q.isLoading} empty={rows.length === 0}>
        {rows.map((i) => (
          <Row key={i.id} accent={['HIGH', 'CRITICAL'].includes(i.priority) ? 'bad' : ['RESOLVED', 'CLOSED'].includes(i.status) ? 'good' : 'warn'} title={i.title}
            meta={<>{i.issueNumber} · {i.siteName} · {humanize(i.category)} · {ago(i.createdAt)}{i.photos ? ` · ${i.photos} photo(s)` : ''}</>} right={<div className="space-y-1"><StatusBadge status={i.status} /><div><StatusBadge status={i.priority} /></div></div>}>
            <p className="mt-1.5 text-[12.5px] text-muted">{i.description}</p>
            {i.events.length > 1 && <div className="mt-2 space-y-1 border-l-2 border-line pl-3">{i.events.slice(1).map((e: any, k: number) => <div key={k} className="text-[11.5px]"><b>{humanize(e.status)}</b> · {ago(e.at)}{e.notes ? ` — ${e.notes}` : ''}</div>)}</div>}
            {i.resolutionNotes && <p className="mt-2 rounded-lg bg-good/10 px-3 py-2 text-[12px] text-good">{i.resolutionNotes}</p>}
          </Row>
        ))}
      </List>
      {create && <IssueForm onClose={() => setCreate(false)} />}
    </>
  );
}

function IssueForm({ onClose }: { onClose: () => void }) {
  const d = useDraft('issue', ISSUE_INIT);
  const v = d.value;
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const submit = useSubmit();
  const valid = v.siteId && v.title.trim().length >= 3 && v.description.trim().length >= 3;
  const send = async () => {
    setBusy(true);
    const ok = await submit('POST', '/supervisor/issues', { ...v, requiredAction: v.requiredAction || null, photoIds }, `Issue · ${v.title}`, 'Issue reported');
    setBusy(false); if (ok) { d.clear({ ...ISSUE_INIT, siteId: v.siteId }); onClose(); }
  };
  return (
    <Modal open onClose={onClose} size="lg" title="Report a site issue" footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={busy} disabled={!valid} onClick={send}>Report issue</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site" required><SiteSelect value={v.siteId} onChange={(id) => d.set('siteId', id)} /></Field>
        <Field label="Category"><Select className="h-11" value={v.category} onChange={(e) => d.set('category', e.target.value)} options={ISSUE_CATEGORIES} /></Field>
        <Field label="Title" required className="sm:col-span-2"><Input className="h-11" value={v.title} onChange={(e) => d.set('title', e.target.value)} placeholder="Short summary" /></Field>
        <div className="sm:col-span-2"><div className="label mb-1.5">Priority</div>
          <div className="grid grid-cols-4 gap-2">{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((p) => <button key={p} type="button" onClick={() => d.set('priority', p)} className={`rounded-xl border py-2.5 text-[12.5px] font-medium transition ${v.priority === p ? (p === 'CRITICAL' || p === 'HIGH' ? 'border-bad bg-bad/12' : 'border-accent bg-accent/12') : 'border-line text-muted hover:bg-elevated'}`}>{humanize(p)}</button>)}</div>
        </div>
        <Field label="Description" required className="sm:col-span-2"><Textarea value={v.description} onChange={(e) => d.set('description', e.target.value)} /></Field>
        <Field label="Action required" className="sm:col-span-2"><Textarea value={v.requiredAction} onChange={(e) => d.set('requiredAction', e.target.value)} /></Field>
        <div className="sm:col-span-2">
          <div className="label mb-1.5 flex items-center gap-1.5"><Camera className="h-3.5 w-3.5" />Photos</div>
          {v.siteId ? <FileDrop photos compact endpoint="/supervisor/documents" accept="image/*" meta={{ entityType: 'ISSUE', siteId: v.siteId, kind: 'PHOTO' }} onUploaded={(docs) => setPhotoIds((p) => [...p, ...docs.map((x) => x.id)])} /> : <p className="text-[12px] text-muted">Select a site first.</p>}
        </div>
      </div>
    </Modal>
  );
}

// ───────────── Photos & documents ─────────────
export function SupPhotosPage() {
  const [siteId, setSiteId] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const [uploadSite, setUploadSite] = useState('');
  const [title, setTitle] = useState('');
  const [activity, setActivity] = useState('');
  const q = useGet<any>('/supervisor/documents', { siteId, kind, page, pageSize: 24 });
  const items = q.data?.items ?? [];
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const [preview, setPreview] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Site photos & documents" subtitle="Upload progress photos and view drawings shared for your sites" />
      <div className="card mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Site" required><SiteSelect value={uploadSite} onChange={setUploadSite} /></Field>
          <Field label="Title (optional)"><Input className="h-11" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Column casting, Block B" /></Field>
          <Field label="Activity"><Input className="h-11" value={activity} onChange={(e) => setActivity(e.target.value)} placeholder="e.g. Plastering" /></Field>
        </div>
        <div className="mt-3">
          {uploadSite ? <FileDrop photos endpoint="/supervisor/documents" accept="image/*,application/pdf" meta={{ entityType: 'SITE', entityId: uploadSite, siteId: uploadSite, kind: 'PHOTO', title: title || undefined, relatedActivity: activity || undefined }} onUploaded={() => { setTitle(''); q.refetch(); }} />
            : <p className="text-[12.5px] text-muted">Choose a site to upload photos.</p>}
        </div>
      </div>
      <div className="mb-3 flex flex-wrap gap-2"><SiteSelect allowAll value={siteId} onChange={(id) => { setSiteId(id); setPage(1); }} className="h-9 w-auto min-w-[200px] text-[13px]" />
        <Tabs value={kind} onChange={(k) => { setKind(k); setPage(1); }} tabs={[{ value: '', label: 'All' }, { value: 'PHOTO', label: 'Photos' }, { value: 'DRAWING', label: 'Drawings' }, { value: 'DOCUMENT', label: 'Documents' }, { value: 'RECEIPT', label: 'Receipts' }]} /></div>
      <List loading={q.isLoading} empty={items.length === 0}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((doc: any) => (
            <button key={doc.id} type="button" onClick={() => setPreview(doc)} className="card card-hover overflow-hidden text-left">
              {doc.mimeType.startsWith('image/') ? <img src={doc.url} alt={doc.title} loading="lazy" className="aspect-[4/3] w-full object-cover" /> : <div className="grid aspect-[4/3] place-items-center bg-elevated"><FileText className="h-8 w-8 text-muted" /></div>}
              <div className="p-2.5"><div className="truncate text-[12.5px] font-medium">{doc.title}</div><div className="truncate text-[11px] text-subtle">{doc.siteName ?? doc.projectName} · {ago(doc.createdAt)}</div></div>
            </button>
          ))}
        </div>
      </List>
      {pages > 1 && <div className="mt-3 flex items-center justify-center gap-2 text-[12.5px] text-muted"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>{page} / {pages}<Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
      <Modal open={!!preview} onClose={() => setPreview(null)} size="lg" title={preview?.title ?? ''} description={preview && `${humanize(preview.kind)} · ${preview.uploadedByName} · ${date(preview.createdAt)}${preview.relatedActivity ? ` · ${preview.relatedActivity}` : ''}`}
        footer={preview && <a href={preview.url} target="_blank" rel="noreferrer"><Button variant="primary">Open full size</Button></a>}>
        {preview && (preview.mimeType.startsWith('image/') ? <img src={preview.url} alt={preview.title} className="max-h-[65vh] w-full rounded-xl object-contain" /> : <iframe title={preview.title} src={preview.url} className="h-[65vh] w-full rounded-xl border border-line" />)}
      </Modal>
    </>
  );
}
