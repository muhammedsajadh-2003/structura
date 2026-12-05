import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Calculator, CheckCircle2, CheckCheck, HandCoins, Lock, Plus, RotateCcw, Unlock, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, humanize, money, number, todayIso } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Button, Card, Field, Input, KeyVal, LockedFeature, Select, Skeleton, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { Drawer, useConfirm } from '@/components/ui/overlay';
import { EntitySelect, FormModal, type FieldDef } from '@/components/forms/Form';

const n = (v: unknown) => Number(v || 0);
const CATEGORIES = ['Mason', 'Carpenter', 'Electrician', 'Plumber', 'Painter', 'Welder', 'Helper', 'General labourer'];
const METHODS = ['CASH', 'BANK_TRANSFER', 'UPI', 'CHEQUE', 'CARD', 'OTHER'];
const WORKER_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Worker name', required: true }, { name: 'code', label: 'Worker ID', placeholder: 'Auto-generated if empty' }, { name: 'category', label: 'Category', type: 'select', options: CATEGORIES.map((c) => ({ value: c, label: c })), required: true },
  { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'dailyWage', label: 'Daily wage', type: 'money', required: true }, { name: 'overtimeRatePerHour', label: 'Overtime rate / hour', type: 'money' },
  { name: 'siteId', label: 'Assigned site', type: 'entity', endpoint: '/company/sites' }, { name: 'joiningDate', label: 'Joining date', type: 'date' }, { name: 'status', label: 'Employment status', type: 'select', options: ['ACTIVE', 'INACTIVE', 'LEFT'], required: true },
  { name: 'idProofNumber', label: 'ID proof number' }, { name: 'emergencyContact', label: 'Emergency contact' }, { name: 'address', label: 'Address', type: 'textarea' },
];
export const PAY_FIELDS: FieldDef[] = [
  { name: 'financialAccountId', label: 'Paid from account', type: 'entity', endpoint: '/company/accounts', required: true, optionLabel: (a) => `${a.name} · ${money(a.balance)}` },
  { name: 'amount', label: 'Amount', type: 'money', required: true }, { name: 'date', label: 'Payment date', type: 'date', required: true },
  { name: 'method', label: 'Method', type: 'select', options: METHODS, required: true }, { name: 'reference', label: 'Reference / UTR' }, { name: 'notes', label: 'Notes', type: 'textarea' },
];

export function WorkersPage() {
  const qc = useQueryClient();
  const [siteId, setSiteId] = useState('');
  const [category, setCategory] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const [view, setView] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Workers" subtitle="Labour register with wage rates, site deployment, dues and advances" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ status: 'ACTIVE', category: 'Helper', overtimeRatePerHour: 0 })}>Register worker</Button>} />
      <DataTable id="workers" endpoint="/company/workers" params={{ siteId, category }} onRowClick={(r) => setView(r.id)} rowActions={(r) => [{ label: 'Edit', onClick: () => setEdit(r) }]}
        toolbar={<>
          <EntitySelect className="w-auto" endpoint="/company/sites" value={siteId} onChange={setSiteId} placeholder="All sites" />
          <Select className="w-auto" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="All trades" options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
        </>}
        columns={[
          { key: 'name', label: 'Worker', sort: 'name', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.code} · {r.phone ?? '—'}</div></div> },
          { key: 'category', label: 'Trade', sort: 'category' }, { key: 'siteName', label: 'Site', sort: 'site' }, { key: 'dailyWage', label: 'Daily wage', align: 'right', sort: 'wage', render: (r) => money(r.dailyWage) },
          { key: 'todayStatus', label: 'Today', render: (r) => <StatusBadge status={r.todayStatus} /> }, { key: 'wagesDue', label: 'Wages due', align: 'right', render: (r) => (n(r.wagesDue) ? money(r.wagesDue) : '—') },
          { key: 'advanceBalance', label: 'Advance', align: 'right', render: (r) => (n(r.advanceBalance) ? money(r.advanceBalance) : '—') }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit worker' : 'Register worker'} description={edit?.id ? 'Wage changes apply to future payroll only — approved wages keep their snapshot.' : undefined} fields={WORKER_FIELDS} initial={edit ?? {}}
        onSubmit={async (v) => { if (edit?.id) await api.put(`/company/workers/${edit.id}`, v); else await api.post('/company/workers', v); toast.success('Worker saved'); qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/company/workers') }); }} />
      <WorkerDrawer id={view} onClose={() => setView(null)} />
    </>
  );
}

function WorkerDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/workers/${id}` : null);
  const [tab, setTab] = useState<'att' | 'wages' | 'pay'>('att');
  const w = q.data;
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-3xl" title={w?.name ?? 'Worker'} subtitle={w && `${w.code} · ${w.category} · ${money(w.dailyWage)}/day · ${w.siteName ?? 'Unassigned'}`}>
      {!w ? <Skeleton className="h-40" /> : (
        <>
          <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'att', label: 'Attendance' }, { value: 'wages', label: 'Wages' }, { value: 'pay', label: 'Payments & advances' }]} />
          {tab === 'att' && <div className="grid grid-cols-7 gap-1.5">{w.attendance.slice().reverse().map((a: any) => <div key={a.workDate} title={`${date(a.workDate)} · ${humanize(a.status)} · ${a.siteName}`} className={cn('rounded-lg p-1.5 text-center text-[10.5px]', a.status === 'PRESENT' ? 'bg-good/15 text-good' : a.status === 'HALF_DAY' ? 'bg-warn/15 text-warn' : a.status === 'ABSENT' ? 'bg-bad/15 text-bad' : 'bg-elevated text-muted')}>{new Date(a.workDate).getDate()}<div className="font-semibold">{a.status === 'PRESENT' ? 'P' : a.status === 'HALF_DAY' ? '½' : a.status === 'ABSENT' ? 'A' : 'L'}{n(a.overtimeHours) ? `+${n(a.overtimeHours)}` : ''}</div></div>)}</div>}
          {tab === 'wages' && <DataTable bare id="w-wages" rows={w.wages} columns={[{ key: 'periodName', label: 'Period' }, { key: 'dayUnits', label: 'Days', align: 'right' }, { key: 'dailyWageSnapshot', label: 'Rate (snapshot)', align: 'right', render: (r) => money(r.dailyWageSnapshot) }, { key: 'gross', label: 'Gross', align: 'right', render: (r) => money(r.gross) }, { key: 'netPayable', label: 'Net', align: 'right', render: (r) => money(r.netPayable) }, { key: 'paidAmount', label: 'Paid', align: 'right', render: (r) => money(r.paidAmount) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />}
          {tab === 'pay' && <div className="space-y-4">
            <DataTable bare id="w-pay" rows={w.payments} columns={[{ key: 'number', label: 'No.' }, { key: 'paymentDate', label: 'Date', render: (r) => date(r.paymentDate) }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'method', label: 'Method', render: (r) => humanize(r.method) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />
            <h4 className="label">Advances</h4>
            <DataTable bare id="w-adv" searchable={false} rows={w.advances} columns={[{ key: 'number', label: 'No.' }, { key: 'advanceDate', label: 'Date', render: (r) => date(r.advanceDate) }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'recoveredAmount', label: 'Recovered', align: 'right', render: (r) => money(r.recoveredAmount) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />
          </div>}
        </>
      )}
    </Drawer>
  );
}

type AttTab = 'sheets' | 'mark' | 'corrections';
export function AttendancePage() {
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [tab, setTab] = useState<AttTab>('sheets');
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const corrections = useGet<any[]>(tab === 'corrections' ? '/company/attendance/corrections' : null);
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/attendance') });
  return (
    <>
      <PageHeader title="Attendance" subtitle="Review and finalise supervisor attendance before payroll calculation" />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'sheets', label: 'Daily sheets' }, { value: 'mark', label: 'Mark attendance' }, { value: 'corrections', label: 'Corrections' }]} />
      {tab === 'sheets' && <DataTable id="att-sheets" endpoint="/company/attendance/sheets" params={{ status }}
        toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['DRAFT', 'SUBMITTED', 'FINALIZED']} />}
        bulkActions={[{ label: 'Finalise', icon: <Lock className="h-3.5 w-3.5" />, onClick: async (rows) => { const ids = rows.filter((r: any) => r.status === 'SUBMITTED').map((r: any) => r.id); if (!ids.length) return toast.error('Select submitted sheets'); await api.post('/company/attendance/sheets/finalize-bulk', { ids }); toast.success(`${ids.length} sheets finalised`); reload(); } }]}
        rowActions={(r) => [
          { label: 'Finalise', icon: <Lock className="h-4 w-4" />, hidden: r.status !== 'SUBMITTED', onClick: async () => { await api.post(`/company/attendance/sheets/${r.id}/finalize`); toast.success('Finalised'); reload(); } },
          { label: 'Reopen', icon: <Unlock className="h-4 w-4" />, hidden: r.status === 'DRAFT', onClick: async () => { if ((await confirm({ title: 'Reopen this sheet?', description: 'Not allowed once payroll for this date is approved.' })).ok) { try { await api.post(`/company/attendance/sheets/${r.id}/reopen`); reload(); } catch (e: any) { toast.error(e.message); } } } },
        ]}
        columns={[
          { key: 'workDate', label: 'Date', sort: 'date', render: (r) => date(r.workDate) }, { key: 'siteName', label: 'Site', render: (r) => <div>{r.siteName}<div className="text-[11px] text-subtle">{r.projectName}</div></div> },
          { key: 'present', label: 'Present', align: 'right' }, { key: 'halfDay', label: 'Half-day', align: 'right' }, { key: 'absent', label: 'Absent / leave', align: 'right' }, { key: 'overtime', label: 'OT hrs', align: 'right', render: (r) => number(r.overtime) },
          { key: 'recordedByName', label: 'Recorded by' }, { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />}
      {tab === 'mark' && <AttendanceGrid endpointBase="/company/attendance/sheet" saveEndpoint="/company/attendance/sheet" siteEndpoint="/company/sites" onSaved={reload} />}
      {tab === 'corrections' && <DataTable id="att-corr" rows={corrections.data ?? []} loading={corrections.isLoading} columns={[
        { key: 'workDate', label: 'Date', render: (r) => date(r.workDate) }, { key: 'workerName', label: 'Worker' }, { key: 'siteName', label: 'Site' },
        { key: 'change', label: 'Change', render: (r) => `${humanize(r.oldStatus)} (${n(r.oldOvertime)}h) → ${humanize(r.newStatus)} (${n(r.newOvertime)}h)` }, { key: 'reason', label: 'Reason' }, { key: 'requestedByName', label: 'Requested by' },
        { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        { key: 'act', label: '', render: (r) => r.status === 'PENDING' && <div className="flex gap-1"><Button size="sm" variant="success" onClick={async () => { try { await api.post(`/company/attendance/corrections/${r.id}/approve`); reload(); } catch (e: any) { toast.error(e.message); } }}>Approve</Button><Button size="sm" variant="ghost" onClick={async () => { await api.post(`/company/attendance/corrections/${r.id}/reject`); reload(); }}>Reject</Button></div> },
      ]} />}
    </>
  );
}

/** Quick attendance grid (used by owners here and reused by supervisors). */
export function AttendanceGrid({ endpointBase, saveEndpoint, siteEndpoint, onSaved, supervisor }: { endpointBase: string; saveEndpoint: string; siteEndpoint: string; onSaved?: () => void; supervisor?: boolean }) {
  const [siteId, setSiteId] = useState('');
  const [day, setDay] = useState(todayIso());
  const q = useGet<any>(siteId ? endpointBase : null, { siteId, date: day });
  const [rows, setRows] = useState<Record<string, { status: string; overtimeHours: string; remarks: string }>>({});
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  useEffect(() => {
    const m: typeof rows = {};
    for (const w of q.data?.workers ?? []) m[w.id] = { status: w.status ?? 'PRESENT', overtimeHours: String(n(w.overtimeHours)), remarks: w.remarks ?? '' };
    setRows(m);
  }, [q.data]);
  const sheet = q.data?.sheet;
  const locked = sheet?.status === 'FINALIZED' || (supervisor && sheet?.status === 'SUBMITTED');
  const workers = (q.data?.workers ?? []).filter((w: any) => !w.markedElsewhere);
  const setAll = (status: string) => setRows(Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, { ...v, status }])));
  const save = async (submit: boolean) => {
    setBusy(true);
    try {
      await api.post(saveEndpoint, { siteId, date: day, submit, entries: workers.map((w: any) => ({ workerId: w.id, status: rows[w.id]?.status ?? 'PRESENT', overtimeHours: n(rows[w.id]?.overtimeHours), remarks: rows[w.id]?.remarks || null })) });
      toast.success(submit ? 'Attendance submitted' : 'Attendance saved'); qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).includes('attendance') }); onSaved?.();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const counts = Object.values(rows).reduce((a: Record<string, number>, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {});
  return (
    <Card reveal={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
        <Field label="Site" className="min-w-[220px]"><EntitySelect endpoint={siteEndpoint} value={siteId} onChange={setSiteId} placeholder="Select site" /></Field>
        <Field label="Work date"><Input type="date" value={day} max={todayIso()} onChange={(e) => setDay(e.target.value)} /></Field>
        {sheet && <StatusBadge status={sheet.status} />}
        {siteId && !locked && <div className="ml-auto flex flex-wrap gap-1.5">{['PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE'].map((s) => <Button key={s} size="sm" variant="ghost" onClick={() => setAll(s)}>All {humanize(s).toLowerCase()}</Button>)}</div>}
      </div>
      {!siteId ? <p className="p-10 text-center text-muted">Select a site to mark attendance.</p> : !q.data ? <Skeleton className="m-4 h-40" /> : (
        <>
          <div className="flex flex-wrap gap-3 px-4 py-3 text-[12px] text-muted">{['PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE'].map((s) => <span key={s}><StatusBadge status={s} /> {counts[s] ?? 0}</span>)}</div>
          <div className="divide-y divide-line/60">
            {(q.data.workers ?? []).map((w: any) => (
              <div key={w.id} className={cn('grid items-center gap-3 px-4 py-2.5 sm:grid-cols-[1fr_auto_100px_1fr]', w.markedElsewhere && 'opacity-50')}>
                <div><div className="text-[13px] font-medium">{w.name}</div><div className="text-[11px] text-subtle">{w.code} · {w.category}{w.markedElsewhere ? ` · already marked at ${w.markedElsewhere}` : ''}{w.correctionStatus === 'PENDING' ? ' · correction pending' : ''}</div></div>
                <div className="flex gap-1">
                  {[['PRESENT', 'P'], ['HALF_DAY', '½'], ['ABSENT', 'A'], ['LEAVE', 'L']].map(([s, l]) => (
                    <button key={s} disabled={locked || !!w.markedElsewhere} onClick={() => setRows({ ...rows, [w.id]: { ...rows[w.id], status: s } })}
                      className={cn('h-10 w-10 rounded-xl border text-[13px] font-semibold transition active:scale-95', rows[w.id]?.status === s ? (s === 'PRESENT' ? 'border-good bg-good/15 text-good' : s === 'HALF_DAY' ? 'border-warn bg-warn/15 text-warn' : s === 'ABSENT' ? 'border-bad bg-bad/15 text-bad' : 'border-subtle bg-elevated text-fg') : 'border-line text-muted hover:border-subtle/60')}>{l}</button>
                  ))}
                </div>
                <Input type="number" min="0" placeholder="OT hrs" disabled={locked || !['PRESENT', 'HALF_DAY'].includes(rows[w.id]?.status)} value={rows[w.id]?.overtimeHours ?? '0'} onChange={(e) => setRows({ ...rows, [w.id]: { ...rows[w.id], overtimeHours: e.target.value } })} />
                <Input placeholder="Remarks" disabled={locked} value={rows[w.id]?.remarks ?? ''} onChange={(e) => setRows({ ...rows, [w.id]: { ...rows[w.id], remarks: e.target.value } })} />
              </div>
            ))}
            {!q.data.workers.length && <p className="p-8 text-center text-muted">No workers assigned to this site.</p>}
          </div>
          {!locked && workers.length > 0 && <div className="flex justify-end gap-2 border-t border-line p-4"><Button loading={busy} onClick={() => save(false)}>Save draft</Button><Button variant="primary" loading={busy} icon={<CheckCheck className="h-4 w-4" />} onClick={() => save(true)}>Submit attendance</Button></div>}
          {locked && <p className="border-t border-line p-4 text-[12.5px] text-muted">{sheet.status === 'FINALIZED' ? 'Finalised — changes require a correction request.' : 'Submitted — use a correction request to change entries.'}</p>}
        </>
      )}
    </Card>
  );
}

type PayTab = 'periods' | 'advances' | 'payments';
export function PayrollPage() {
  const { hasFeature } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<PayTab>('periods');
  const [period, setPeriod] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const [adv, setAdv] = useState(false);
  const periods = useGet<any[]>('/company/payroll/periods');
  const out = useGet<any>('/company/payroll/outstanding');
  const advances = useGet<any[]>(tab === 'advances' ? '/company/payroll/advances' : null);
  if (!hasFeature('payroll')) return <LockedFeature feature="payroll" />;
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company') });
  return (
    <>
      <PageHeader title="Payroll" subtitle="Wages from finalised attendance with rate snapshots, advances, deductions and payments"
        actions={<><Button icon={<HandCoins className="h-4 w-4" />} onClick={() => setAdv(true)}>Give advance</Button><Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>New wage period</Button></>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Outstanding wages" value={out.data ? money(out.data.wagesDue) : '—'} tone="warn" loading={!out.data} hint={out.data && `${out.data.workers} workers`} />
        <StatCard label="Wage periods" value={periods.data?.length ?? '—'} tone="neutral" loading={!periods.data} />
        <StatCard label="Awaiting approval" value={(periods.data ?? []).filter((p) => p.status === 'CALCULATED').length} tone="accent" loading={!periods.data} />
        <StatCard label="Paid to date" value={money((periods.data ?? []).reduce((s, p) => s + n(p.totalPaid), 0))} tone="good" loading={!periods.data} />
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'periods', label: 'Wage periods' }, { value: 'advances', label: 'Advances' }, { value: 'payments', label: 'Payments' }]} />
      {tab === 'periods' && <DataTable id="periods" rows={periods.data ?? []} loading={periods.isLoading} onRowClick={(r) => setPeriod(r.id)} columns={[
        { key: 'name', label: 'Period' }, { key: 'startDate', label: 'From', render: (r) => date(r.startDate) }, { key: 'endDate', label: 'To', render: (r) => date(r.endDate) }, { key: 'workers', label: 'Workers', align: 'right' },
        { key: 'totalGross', label: 'Gross', align: 'right', render: (r) => money(r.totalGross) }, { key: 'totalNet', label: 'Net', align: 'right', render: (r) => money(r.totalNet) }, { key: 'totalPaid', label: 'Paid', align: 'right', render: (r) => money(r.totalPaid) },
        { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
      ]} />}
      {tab === 'advances' && <DataTable id="advances" rows={advances.data ?? []} loading={advances.isLoading} columns={[
        { key: 'number', label: 'No.' }, { key: 'workerName', label: 'Worker' }, { key: 'projectName', label: 'Project' }, { key: 'advanceDate', label: 'Date', render: (r) => date(r.advanceDate) },
        { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'recoveredAmount', label: 'Recovered', align: 'right', render: (r) => money(r.recoveredAmount) }, { key: 'accountName', label: 'From' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
      ]} />}
      {tab === 'payments' && <DataTable id="wage-payments" endpoint="/company/payroll/payments" rowActions={(r) => [{ label: 'Reverse payment', icon: <RotateCcw className="h-4 w-4" />, danger: true, hidden: r.status !== 'POSTED', onClick: async () => { const reason = window.prompt('Reason for reversal'); if (reason) { try { await api.post(`/company/payroll/payments/${r.id}/reverse`, { reason }); reload(); toast.success('Reversed'); } catch (e: any) { toast.error(e.message); } } } }]} columns={[
        { key: 'number', label: 'No.' }, { key: 'workerName', label: 'Worker' }, { key: 'periodName', label: 'Period' }, { key: 'paymentDate', label: 'Date', sort: 'date', render: (r) => date(r.paymentDate) },
        { key: 'amount', label: 'Amount', align: 'right', sort: 'amount', render: (r) => money(r.amount) }, { key: 'method', label: 'Method', render: (r) => humanize(r.method) }, { key: 'accountName', label: 'From' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
      ]} />}
      <FormModal open={create} onClose={() => setCreate(false)} size="md" title="New wage period" fields={[{ name: 'name', label: 'Name', required: true, span: 2, placeholder: 'e.g. Wages 1–15 Nov' }, { name: 'startDate', label: 'From', type: 'date', required: true }, { name: 'endDate', label: 'To', type: 'date', required: true }]}
        onSubmit={async (v) => { const p = await api.post('/company/payroll/periods', v); toast.success('Period created'); reload(); setPeriod(p.id); }} />
      <FormModal open={adv} onClose={() => setAdv(false)} title="Give wage advance" description="Recovered automatically from the next approved payroll."
        fields={[{ name: 'workerId', label: 'Worker', type: 'entity', endpoint: '/company/workers', required: true }, { name: 'projectId', label: 'Project', type: 'entity', endpoint: '/company/projects' }, ...PAY_FIELDS]} initial={{ date: todayIso(), method: 'CASH' }}
        onSubmit={async (v) => { await api.post('/company/payroll/advances', v); toast.success('Advance recorded'); reload(); }} />
      <PeriodDrawer id={period} onClose={() => setPeriod(null)} reload={reload} />
    </>
  );
}

function PeriodDrawer({ id, onClose, reload }: { id: string | null; onClose: () => void; reload: () => void }) {
  const q = useGet<any>(id ? `/company/payroll/periods/${id}` : null);
  const confirm = useConfirm();
  const [adj, setAdj] = useState<any | null>(null);
  const [pay, setPay] = useState<any | null>(null);
  const [payAll, setPayAll] = useState(false);
  const p = q.data?.period;
  const run = async (fn: () => Promise<any>, msg: string) => { try { const r = await fn(); toast.success(typeof r?.unfinalizedSheets === 'number' && r.unfinalizedSheets ? `${msg} · ${r.unfinalizedSheets} unfinalised sheet(s) excluded` : msg); reload(); } catch (e: any) { toast.error(e.message); } };
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-5xl" title={p?.name ?? 'Wage period'} subtitle={p && <span className="flex items-center gap-2">{date(p.startDate)} – {date(p.endDate)} <StatusBadge status={p.status} /></span>}
      footer={p && <div className="flex flex-wrap justify-end gap-2">
        {['DRAFT', 'CALCULATED'].includes(p.status) && <Button icon={<Calculator className="h-4 w-4" />} onClick={() => run(() => api.post(`/company/payroll/periods/${id}/calculate`), 'Wages calculated')}>{p.status === 'DRAFT' ? 'Calculate wages' : 'Recalculate'}</Button>}
        {p.status === 'CALCULATED' && <Button variant="primary" icon={<CheckCircle2 className="h-4 w-4" />} onClick={async () => { if ((await confirm({ title: 'Approve payroll?', description: 'Posts labour cost to projects, recovers advances and creates wages payable. Attendance in this period becomes locked.' })).ok) run(() => api.post(`/company/payroll/periods/${id}/approve`), 'Payroll approved'); }}>Approve payroll</Button>}
        {['APPROVED', 'PARTIALLY_PAID'].includes(p.status) && <Button variant="primary" icon={<Wallet className="h-4 w-4" />} onClick={() => setPayAll(true)}>Pay all outstanding</Button>}
      </div>}>
      {!q.data ? <Skeleton className="h-64" /> : (
        <>
          {q.data.unfinalizedSheets > 0 && <div className="mb-3 rounded-xl border border-warn/30 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">{q.data.unfinalizedSheets} attendance sheet(s) in this period are not finalised and are excluded from the calculation.</div>}
          <KeyVal cols={4} items={[['Workers', q.data.records.length], ['Gross', money(p.totalGross)], ['Net payable', money(p.totalNet)], ['Paid', money(q.data.records.reduce((s: number, r: any) => s + n(r.paidAmount), 0))]]} />
          <DataTable bare className="mt-4" id="wage-records" rows={q.data.records} columns={[
            { key: 'workerName', label: 'Worker', render: (r) => <div>{r.workerName}<div className="text-[11px] text-subtle">{r.workerCode} · {r.category}</div></div> },
            { key: 'dayUnits', label: 'Days', align: 'right', render: (r) => `${n(r.dayUnits)}${r.halfDays ? ` (${r.halfDays}½)` : ''}` }, { key: 'dailyWageSnapshot', label: 'Rate', align: 'right', render: (r) => <span title={`Current rate ${money(r.currentDailyWage)}`}>{money(r.dailyWageSnapshot)}</span> },
            { key: 'overtimeHours', label: 'OT', align: 'right', render: (r) => `${n(r.overtimeHours)}h · ${money(r.overtimeAmount)}` }, { key: 'gross', label: 'Gross', align: 'right', render: (r) => money(r.gross) },
            { key: 'advanceRecovery', label: 'Advance', align: 'right', render: (r) => (n(r.advanceRecovery) ? `−${money(r.advanceRecovery)}` : '—') }, { key: 'deductions', label: 'Deductions', align: 'right', render: (r) => (n(r.deductions) ? `−${money(r.deductions)}` : '—') },
            { key: 'netPayable', label: 'Net', align: 'right', render: (r) => <b>{money(r.netPayable)}</b> }, { key: 'paidAmount', label: 'Paid', align: 'right', render: (r) => money(r.paidAmount) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'act', label: '', render: (r) => p.status === 'CALCULATED' ? <Button size="sm" variant="ghost" onClick={() => setAdj(r)}>Adjust</Button> : ['APPROVED', 'PARTIALLY_PAID'].includes(r.status) ? <Button size="sm" variant="ghost" onClick={() => setPay(r)}>Pay</Button> : null },
          ]} />
        </>
      )}
      <FormModal open={!!adj} onClose={() => setAdj(null)} size="md" title={`Adjust ${adj?.workerName ?? ''}`} description={adj && `Gross ${money(adj.gross)} · outstanding advances ${money(adj.advanceOutstanding)}`}
        fields={[{ name: 'advanceRecovery', label: 'Advance recovery', type: 'money' }, { name: 'deductions', label: 'Deductions', type: 'money' }, { name: 'notes', label: 'Notes', type: 'textarea' }]} initial={{ advanceRecovery: adj?.advanceRecovery, deductions: adj?.deductions, notes: adj?.notes }}
        onSubmit={async (v) => { await api.patch(`/company/payroll/records/${adj.id}`, v); toast.success('Adjusted'); reload(); }} />
      <FormModal open={!!pay} onClose={() => setPay(null)} size="md" title={`Pay ${pay?.workerName ?? ''}`} fields={PAY_FIELDS} initial={{ amount: pay ? n(pay.netPayable) - n(pay.paidAmount) : 0, date: todayIso(), method: 'CASH' }}
        onSubmit={async (v) => { await api.post('/company/payroll/payments', { ...v, wageRecordId: pay.id }); toast.success('Wages paid'); reload(); }} />
      <FormModal open={payAll} onClose={() => setPayAll(false)} size="md" title="Pay all outstanding wages" fields={PAY_FIELDS.filter((f) => !['amount', 'notes'].includes(f.name))} initial={{ date: todayIso(), method: 'BANK_TRANSFER' }}
        onSubmit={async (v) => { const r = await api.post(`/company/payroll/periods/${id}/pay-all`, v); toast.success(`Paid ${money(r.total)}`); reload(); }} />
    </Drawer>
  );
}

