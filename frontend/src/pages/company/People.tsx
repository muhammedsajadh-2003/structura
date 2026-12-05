import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Copy, KeyRound, MessageSquarePlus, Plus, Power, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ago, date, dateTime, humanize, money, moneyShort } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Avatar, Badge, Button, Card, CardHeader, KeyVal, Skeleton, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { FormModal, type FieldDef } from '@/components/forms/Form';
import { Modal, useConfirm } from '@/components/ui/overlay';

const SUP_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Full name', required: true }, { name: 'email', label: 'Email (login)', type: 'email', required: true }, { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'employeeRef', label: 'Employee / reference ID' }, { name: 'joiningDate', label: 'Joining date', type: 'date' }, { name: 'emergencyContact', label: 'Emergency contact' }, { name: 'address', label: 'Address', type: 'textarea' },
];

function useSecret() {
  const [secret, setSecret] = useState<{ title: string; label: string; value: string } | null>(null);
  const node = (
    <Modal open={!!secret} onClose={() => setSecret(null)} size="sm" title={secret?.title ?? ''} footer={<Button variant="primary" onClick={() => setSecret(null)}>Done</Button>}>
      <p className="mb-2 text-[12.5px] text-muted">{secret?.label}</p>
      <div className="flex items-center gap-2 rounded-xl border border-line bg-elevated p-2"><code className="flex-1 break-all text-[12.5px]">{secret?.value}</code><Button size="icon" variant="ghost" onClick={() => { navigator.clipboard?.writeText(secret!.value); toast.success('Copied'); }}><Copy className="h-4 w-4" /></Button></div>
      <p className="mt-3 text-[11.5px] text-subtle">Share it securely. It is shown only once.</p>
    </Modal>
  );
  return { show: setSecret, node };
}

export function SupervisorsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const secret = useSecret();
  const [edit, setEdit] = useState<any | null>(null);
  const [assignFor, setAssignFor] = useState<any | null>(null);
  const reload = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/company') });
  const resetCreds = async (r: any) => {
    if (!(await confirm({ title: `Reset login for ${r.name}?`, description: 'Their current sessions end immediately and a one-time link (valid 24h) is generated.' })).ok) return;
    const res = await api.post(`/company/supervisors/${r.id}/reset-credentials`);
    secret.show({ title: 'Password reset link', label: `Send this link to ${r.name}:`, value: res.resetUrl });
  };
  const toggle = async (r: any) => {
    const next = r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if (!(await confirm({ title: `${next === 'ACTIVE' ? 'Reactivate' : 'Deactivate'} ${r.name}?`, tone: next === 'ACTIVE' ? 'primary' : 'danger', description: next === 'INACTIVE' ? 'Access is suspended immediately. History is kept.' : undefined })).ok) return;
    try { await api.patch(`/company/supervisors/${r.id}/status`, { status: next }); toast.success('Updated'); reload(); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <>
      <PageHeader title="Site supervisors" subtitle="Accounts, site assignments and reporting activity" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>New supervisor</Button>} />
      <DataTable id="supervisors" endpoint="/company/supervisors" onRowClick={(r) => nav(`/app/supervisors/${r.id}`)}
        rowActions={(r) => [
          { label: 'Edit profile', onClick: () => setEdit(r) }, { label: 'Assign site', icon: <UserPlus className="h-4 w-4" />, onClick: () => setAssignFor(r) },
          { label: 'Reset login credentials', icon: <KeyRound className="h-4 w-4" />, onClick: () => resetCreds(r) },
          { label: r.status === 'ACTIVE' ? 'Deactivate access' : 'Reactivate access', icon: <Power className="h-4 w-4" />, danger: r.status === 'ACTIVE', onClick: () => toggle(r) },
        ]}
        columns={[
          { key: 'name', label: 'Supervisor', sort: 'name', render: (r) => <div className="flex items-center gap-2.5"><Avatar name={r.name} size={30} /><div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.email} · {r.phone ?? '—'}</div></div></div> },
          { key: 'assignments', label: 'Assigned sites', render: (r) => r.assignments.length ? <div className="flex max-w-xs flex-wrap gap-1">{r.assignments.map((a: any) => <Badge key={a.assignmentId} tone="accent">{a.siteName}</Badge>)}</div> : <Badge tone="warn">None</Badge> },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'lastLoginAt', label: 'Last login', sort: 'lastLogin', render: (r) => ago(r.lastLoginAt) },
          { key: 'lastReportAt', label: 'Last report', render: (r) => ago(r.lastReportAt) }, { key: 'reportsSubmitted', label: 'Reports', align: 'right' }, { key: 'reportsPending', label: 'Pending', align: 'right' },
          { key: 'materialRequests', label: 'Material req.', align: 'right' }, { key: 'expenseSubmissions', label: 'Expenses', align: 'right' }, { key: 'attendanceSheets', label: 'Attendance sheets', align: 'right', defaultHidden: true },
        ]} />
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.name}` : 'New site supervisor'} description={edit?.id ? undefined : 'A secure temporary password is generated if you leave it blank.'}
        fields={edit?.id ? SUP_FIELDS : [...SUP_FIELDS, { name: 'password', label: 'Initial password (optional)', type: 'password', hint: '8+ chars, uppercase & number' }]} initial={edit ?? {}}
        onSubmit={async (v) => {
          if (edit?.id) { await api.put(`/company/supervisors/${edit.id}`, v); toast.success('Saved'); }
          else { const r = await api.post('/company/supervisors', v); toast.success('Supervisor created'); if (r.temporaryPassword) secret.show({ title: 'Temporary password', label: `Login: ${r.email}`, value: r.temporaryPassword }); }
          reload();
        }} />
      <FormModal open={!!assignFor} onClose={() => setAssignFor(null)} size="md" title={`Assign ${assignFor?.name ?? ''} to a site`}
        fields={[{ name: 'siteId', label: 'Site', type: 'entity', endpoint: '/company/sites', required: true, span: 2, optionLabel: (s) => `${s.name} · ${s.projectName}` }, { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'endDate', label: 'End date (temporary)', type: 'date' }]}
        onSubmit={async (v) => { await api.post('/company/assignments', { ...v, supervisorId: assignFor.id }); toast.success('Assigned'); reload(); }} />
      {secret.node}
    </>
  );
}

export function SupervisorDetailPage() {
  const { id } = useParams();
  const q = useGet<any>(`/company/supervisors/${id}`);
  const qc = useQueryClient();
  const confirm = useConfirm();
  if (!q.data) return <Skeleton className="h-96" />;
  const { supervisor: s, assignments, activity, stats } = q.data;
  return (
    <>
      <PageHeader crumbs={[{ label: 'Site supervisors', to: '/app/supervisors' }, { label: s.name }]} title={<span className="flex items-center gap-3"><Avatar name={s.name} size={40} />{s.name}</span>} subtitle={`${s.email} · ${s.phone ?? '—'}`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label="Reports submitted" value={stats.reportsSubmitted} /><StatCard label="Material requests" value={stats.materialRequests} /><StatCard label="Expenses submitted" value={stats.expenses} />
        <StatCard label="Approved expense value" value={moneyShort(stats.expensesApprovedValue)} /><StatCard label="Attendance sheets" value={stats.attendanceSheets} /><StatCard label="Issues reported" value={stats.issues} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="p-5"><h3 className="label mb-3">Profile</h3><KeyVal cols={1} items={[['Status', <StatusBadge key="s" status={s.status} />], ['Employee ID', s.employeeRef], ['Joining date', date(s.joiningDate)], ['Emergency contact', s.emergencyContact], ['Address', s.address], ['Last login', dateTime(s.lastLoginAt)]]} /></Card>
        <Card className="lg:col-span-2"><CardHeader title="Assignment history" subtitle="Historical records are retained" />
          <DataTable bare id="sup-assign" searchable={false} rows={assignments} columns={[
            { key: 'siteName', label: 'Site', render: (r) => <div><div>{r.siteName}</div><div className="text-[11px] text-subtle">{r.projectName}</div></div> }, { key: 'startDate', label: 'From', render: (r) => date(r.startDate ?? r.createdAt) }, { key: 'endDate', label: 'Until', render: (r) => date(r.endDate) },
            { key: 'state', label: 'State', render: (r) => (r.revokedAt ? <Badge>Revoked {date(r.revokedAt)}</Badge> : <Badge tone="good" dot>Active</Badge>) }, { key: 'revokeReason', label: 'Reason' },
            { key: 'a', label: '', render: (r) => !r.revokedAt && <Button size="sm" variant="ghost" onClick={async () => { const c = await confirm({ title: 'Unassign from site?', tone: 'danger', requireReason: true }); if (c.ok) { await api.post(`/company/assignments/${r.id}/revoke`, { reason: c.reason }); qc.invalidateQueries(); } }}>Unassign</Button> },
          ]} />
        </Card>
      </div>
      <Card className="mt-4"><CardHeader title="Activity history" />
        <DataTable bare id="sup-activity" rows={activity} columns={[{ key: 'createdAt', label: 'When', render: (r) => dateTime(r.createdAt) }, { key: 'action', label: 'Action', render: (r) => humanize(r.action) }, { key: 'siteName', label: 'Site' }, { key: 'entity', label: 'Record', render: (r) => humanize(r.entity) }]} />
      </Card>
    </>
  );
}

const CLIENT_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Client name', required: true }, { name: 'businessName', label: 'Business name' }, { name: 'contactPerson', label: 'Contact person' }, { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'email', label: 'Email', type: 'email' }, { name: 'gstin', label: 'GSTIN' }, { name: 'paymentTerms', label: 'Payment terms', span: 2 }, { name: 'address', label: 'Address', type: 'textarea' }, { name: 'notes', label: 'Notes', type: 'textarea' },
];

export function ClientsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Clients" subtitle="Customers, contracts, invoices and receivables" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>New client</Button>} />
      <DataTable id="clients" endpoint="/company/clients" onRowClick={(r) => nav(`/app/clients/${r.id}`)} rowActions={(r) => [{ label: 'Edit', onClick: () => setEdit(r) }]}
        columns={[
          { key: 'name', label: 'Client', sort: 'name', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.code}{r.businessName ? ` · ${r.businessName}` : ''}</div></div> },
          { key: 'contactPerson', label: 'Contact' }, { key: 'phone', label: 'Phone' }, { key: 'projects', label: 'Projects', align: 'right' },
          { key: 'contractValue', label: 'Contract value', align: 'right', render: (r) => moneyShort(r.contractValue) }, { key: 'received', label: 'Received', align: 'right', render: (r) => moneyShort(r.received) },
          { key: 'outstanding', label: 'Outstanding', align: 'right', sort: 'outstanding', render: (r) => <span className={Number(r.outstanding) > 0 ? 'text-warn' : ''}>{moneyShort(r.outstanding)}</span> }, { key: 'gstin', label: 'GSTIN', defaultHidden: true },
        ]} />
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit client' : 'New client'} fields={CLIENT_FIELDS} initial={edit ?? {}}
        onSubmit={async (v) => { if (edit?.id) await api.put(`/company/clients/${edit.id}`, v); else await api.post('/company/clients', v); toast.success('Client saved'); qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/company/clients') }); }} />
    </>
  );
}

export function ClientDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useGet<any>(`/company/clients/${id}`);
  const ledger = useGet<any>(`/company/clients/${id}/ledger`);
  const [tab, setTab] = useState<'projects' | 'invoices' | 'payments' | 'ledger' | 'comms'>('projects');
  const [comm, setComm] = useState(false);
  const c = q.data;
  if (!c) return <Skeleton className="h-96" />;
  const outstanding = c.invoices.filter((i: any) => ['ISSUED', 'PARTIALLY_PAID'].includes(i.status)).reduce((s: number, i: any) => s + Number(i.total) - Number(i.paidAmount), 0);
  return (
    <>
      <PageHeader crumbs={[{ label: 'Clients', to: '/app/clients' }, { label: c.name }]} title={c.name} subtitle={`${c.code} · ${c.contactPerson ?? ''} · ${c.phone ?? ''}`} actions={<Button icon={<MessageSquarePlus className="h-4 w-4" />} onClick={() => setComm(true)}>Log communication</Button>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Projects" value={c.projects.length} /><StatCard label="Contract value" value={moneyShort(c.projects.reduce((s: number, p: any) => s + Number(p.contractValue), 0))} />
        <StatCard label="Received" value={moneyShort(c.payments.filter((p: any) => p.status === 'POSTED').reduce((s: number, p: any) => s + Number(p.amount), 0))} tone="good" /><StatCard label="Outstanding" value={moneyShort(outstanding)} tone="warn" />
      </div>
      <Tabs className="mt-5" value={tab} onChange={setTab} tabs={[{ value: 'projects', label: 'Projects' }, { value: 'invoices', label: 'Invoices' }, { value: 'payments', label: 'Payments' }, { value: 'ledger', label: 'Ledger' }, { value: 'comms', label: 'Communication', count: c.communications.length }]} />
      <div className="mt-4">
        {tab === 'projects' && <DataTable id="cl-proj" rows={c.projects} onRowClick={(r) => nav(`/app/projects/${r.id}`)} columns={[{ key: 'name', label: 'Project' }, { key: 'code', label: 'Code' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'contractValue', label: 'Contract', align: 'right', render: (r) => money(r.contractValue) }, { key: 'startDate', label: 'Start', render: (r) => date(r.startDate) }]} />}
        {tab === 'invoices' && <DataTable id="cl-inv" rows={c.invoices} onRowClick={(r) => nav(`/app/invoices/${r.id}`)} columns={[{ key: 'invoiceNumber', label: 'Invoice' }, { key: 'projectName', label: 'Project' }, { key: 'invoiceDate', label: 'Date', render: (r) => date(r.invoiceDate) }, { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total) }, { key: 'paidAmount', label: 'Paid', align: 'right', render: (r) => money(r.paidAmount) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />}
        {tab === 'payments' && <DataTable id="cl-pay" rows={c.payments} columns={[{ key: 'receiptNumber', label: 'Receipt' }, { key: 'projectName', label: 'Project' }, { key: 'paymentDate', label: 'Date', render: (r) => date(r.paymentDate) }, { key: 'incomeType', label: 'Type', render: (r) => humanize(r.incomeType) }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />}
        {tab === 'ledger' && <DataTable id="cl-ledger" rows={ledger.data?.lines ?? []} loading={ledger.isLoading} columns={[{ key: 'entryDate', label: 'Date', render: (r) => date(r.entryDate) }, { key: 'entryNumber', label: 'Entry' }, { key: 'description', label: 'Description' }, { key: 'systemKey', label: 'Account', render: (r) => (r.systemKey === 'AR' ? 'Receivable' : 'Advance') }, { key: 'debit', label: 'Debit', align: 'right', render: (r) => (Number(r.debit) ? money(r.debit) : '') }, { key: 'credit', label: 'Credit', align: 'right', render: (r) => (Number(r.credit) ? money(r.credit) : '') }, { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) }]} />}
        {tab === 'comms' && <Card className="p-5"><ul className="space-y-3">{c.communications.map((m: any) => <li key={m.id} className="rounded-xl bg-elevated p-3 text-[13px]"><div className="mb-1 flex items-center gap-2 text-[11.5px] text-subtle"><Badge>{humanize(m.channel)}</Badge>{date(m.commDate)} · {m.createdByName}</div>{m.summary}</li>)}{!c.communications.length && <li className="text-muted">No communication logged.</li>}</ul></Card>}
      </div>
      <FormModal open={comm} onClose={() => setComm(false)} size="md" title="Log communication" fields={[{ name: 'channel', label: 'Channel', type: 'select', options: ['CALL', 'EMAIL', 'MEETING', 'WHATSAPP', 'LETTER', 'OTHER'], required: true }, { name: 'commDate', label: 'Date', type: 'date' }, { name: 'summary', label: 'Summary', type: 'textarea', required: true }]} initial={{ channel: 'CALL' }}
        onSubmit={async (v) => { await api.post(`/company/clients/${id}/communications`, v); toast.success('Logged'); qc.invalidateQueries({ queryKey: [`/company/clients/${id}`] }); }} />
    </>
  );
}
