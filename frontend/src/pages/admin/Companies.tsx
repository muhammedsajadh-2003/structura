import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Ban, CalendarPlus, CheckCircle2, Eye, Plus, Power, Repeat, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { bytes, date, dateTime, humanize, money } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, KeyVal, Select, Skeleton, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { FormModal } from '@/components/forms/Form';
import { useConfirm } from '@/components/ui/overlay';

export function CompaniesPage() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [subStatus, setSubStatus] = useState('');
  const [planId, setPlanId] = useState('');
  const [create, setCreate] = useState(false);
  const plans = useGet<any[]>('/admin/plans');
  const qc = useQueryClient();
  return (
    <>
      <PageHeader title="Companies" subtitle="All registered construction companies" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>Register company</Button>} />
      <DataTable id="admin-companies" endpoint="/admin/companies" params={{ status, subscriptionStatus: subStatus, planId }} onRowClick={(r) => nav(`/admin/companies/${r.id}`)} searchPlaceholder="Search name, owner, email…"
        toolbar={<>
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['ACTIVE', 'INACTIVE', 'SUSPENDED']} />
          <Select className="w-auto" value={subStatus} onChange={(e) => setSubStatus(e.target.value)} placeholder="Any subscription" options={['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'CANCELLED']} />
          <Select className="w-auto" value={planId} onChange={(e) => setPlanId(e.target.value)} placeholder="All plans" options={(plans.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </>}
        columns={[
          { key: 'name', label: 'Company', sort: 'name', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.code}</div></div> },
          { key: 'ownerName', label: 'Owner', render: (r) => <div><div>{r.ownerName}</div><div className="text-[11.5px] text-subtle">{r.ownerEmail}</div></div> },
          { key: 'phone', label: 'Phone', defaultHidden: true },
          { key: 'createdAt', label: 'Registered', sort: 'createdAt', render: (r) => date(r.createdAt) },
          { key: 'planName', label: 'Plan', sort: 'plan' },
          { key: 'subscriptionStatus', label: 'Subscription', render: (r) => <StatusBadge status={r.subscriptionStatus} /> },
          { key: 'activeProjects', label: 'Active projects', align: 'right', sort: 'projects' },
          { key: 'supervisors', label: 'Supervisors', align: 'right' },
          { key: 'storageUsedBytes', label: 'Storage', align: 'right', sort: 'storage', render: (r) => bytes(r.storageUsedBytes) },
          { key: 'status', label: 'Account', render: (r) => <span className="flex items-center gap-1.5"><StatusBadge status={r.status} />{r.supportAccessAvailable && <span title="Support access granted"><ShieldCheck className="h-3.5 w-3.5 text-warn" /></span>}</span> },
        ]} />
      <FormModal open={create} onClose={() => setCreate(false)} title="Register a construction company" description="Creates an isolated workspace with a trial subscription."
        fields={[
          { name: 'companyName', label: 'Company name', required: true, span: 2 }, { name: 'ownerName', label: 'Owner name', required: true }, { name: 'phone', label: 'Phone', required: true },
          { name: 'email', label: 'Owner email', type: 'email', required: true }, { name: 'password', label: 'Initial password', type: 'password', required: true, hint: '8+ chars, uppercase & number' },
          { name: 'planId', label: 'Plan', type: 'select', options: (plans.data ?? []).filter((p) => p.status === 'PUBLISHED').map((p) => ({ value: p.id, label: p.name })) },
        ]}
        onSubmit={async (v) => { const c = await api.post('/admin/companies', v); toast.success('Company registered'); qc.invalidateQueries(); nav(`/admin/companies/${c.id}`); }} />
    </>
  );
}

export function CompanyDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const q = useGet<any>(`/admin/companies/${id}`);
  const plans = useGet<any[]>('/admin/plans');
  const [tab, setTab] = useState<'overview' | 'billing' | 'history' | 'audit'>('overview');
  const [modal, setModal] = useState<'trial' | 'expiry' | 'plan' | null>(null);
  const d = q.data;
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/admin') });
  if (!d) return <Skeleton className="h-96" />;
  const c = d.company;
  const setStatus = async (status: string, label: string) => {
    const r = await confirm({ title: `${label} ${c.name}?`, description: status === 'INACTIVE' ? 'All users will be signed out and blocked from logging in. Data is retained.' : 'Company records are never deleted.', tone: status === 'ACTIVE' ? 'primary' : 'danger', requireReason: true, confirmLabel: label });
    if (!r.ok) return;
    await api.patch(`/admin/companies/${id}/status`, { status, reason: r.reason }); toast.success('Status updated'); reload();
  };
  const enterSupport = async () => {
    const r = await confirm({ title: 'Enter support mode', description: 'You will see this workspace read-only. Your session is audited and ends when the grant expires.', requireReason: true, reasonLabel: 'Reason for access' });
    if (!r.ok) return;
    try { await api.post(`/admin/companies/${id}/support-session`, { reason: r.reason }); await refresh(); nav('/app'); } catch (e: any) { toast.error(e.message); }
  };
  const activeGrant = d.grants.find((g: any) => !g.revokedAt && new Date(g.expiresAt) > new Date());
  const lim = d.subscription?.limits ?? {};
  const limitText = (k: string, used: number) => `${used} / ${Number(lim[k] ?? -1) < 0 ? '∞' : lim[k]}`;
  return (
    <>
      <PageHeader crumbs={[{ label: 'Companies', to: '/admin/companies' }, { label: c.name }]} title={c.name} subtitle={<span className="flex items-center gap-2">{c.code} · registered {date(c.createdAt)} <StatusBadge status={c.status} /></span>}
        actions={<>
          {c.status !== 'ACTIVE' ? <Button icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => setStatus('ACTIVE', c.status === 'SUSPENDED' ? 'Reactivate' : 'Activate')}>{c.status === 'SUSPENDED' ? 'Reactivate' : 'Activate'}</Button>
            : <Button icon={<Ban className="h-4 w-4" />} onClick={() => setStatus('SUSPENDED', 'Suspend')}>Suspend</Button>}
          {c.status !== 'INACTIVE' && <Button variant="ghost" icon={<Power className="h-4 w-4" />} onClick={() => setStatus('INACTIVE', 'Deactivate')}>Deactivate</Button>}
          <Button variant="primary" disabled={!activeGrant} title={activeGrant ? undefined : 'The company must grant support access first'} icon={<Eye className="h-4 w-4" />} onClick={enterSupport}>Support access</Button>
        </>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Plan" value={d.subscription?.planName ?? '—'} hint={<StatusBadge status={d.subscription?.status} />} />
        <StatCard label="Projects (active / total)" value={`${d.usage.activeProjects} / ${d.usage.totalProjects}`} hint={`Limit ${limitText('maxProjects', d.usage.maxProjects)}`} />
        <StatCard label="Sites" value={d.usage.totalSites} hint={`Limit ${limitText('maxSites', d.usage.maxSites)}`} />
        <StatCard label="Supervisors" value={d.usage.totalSupervisors} hint={`Limit ${limitText('maxSupervisors', d.usage.maxSupervisors)}`} />
        <StatCard label="Storage" value={bytes(d.usage.storageBytes)} hint={`${d.usage.documents} documents`} />
      </div>
      <Tabs className="mt-5" value={tab} onChange={setTab} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'billing', label: 'Payments', count: d.payments.length }, { value: 'history', label: 'Subscription history' }, { value: 'audit', label: 'Admin & support log' }]} />
      {tab === 'overview' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h3 className="label mb-4">Company information</h3>
            <KeyVal items={[['Registered name', c.legalName], ['GSTIN', c.gstin], ['Email', c.email], ['Phone', c.phone], ['Address', c.address], ['Website', c.website], ['Owner', d.owner?.name], ['Owner email', d.owner?.email], ['Owner last login', dateTime(d.owner?.lastLoginAt)], ['Owner MFA', d.owner?.mfaEnabled ? 'Enabled' : 'Off'], ['Status reason', c.statusReason]]} />
          </Card>
          <Card className="p-5" delay={60}>
            <div className="mb-4 flex items-center justify-between"><h3 className="label">Subscription</h3>
              <div className="flex gap-1.5">
                <Button size="sm" icon={<CalendarPlus className="h-3.5 w-3.5" />} onClick={() => setModal(d.subscription?.status === 'TRIAL' || d.subscription?.status === 'EXPIRED' ? 'trial' : 'expiry')}>Extend</Button>
                <Button size="sm" icon={<Repeat className="h-3.5 w-3.5" />} onClick={() => setModal('plan')}>Change plan</Button>
              </div>
            </div>
            <KeyVal items={[['Plan', d.subscription?.planName], ['Status', <StatusBadge key="s" status={d.subscription?.status} />], ['Billing cycle', humanize(d.subscription?.billingCycle)], ['Period start', date(d.subscription?.currentPeriodStart)], ['Expires', date(d.subscription?.currentPeriodEnd)], ['Trial ends', date(d.subscription?.trialEndsAt)], ['Scheduled change', d.subscription?.scheduledPlanName ?? '—'], ['Cancel at period end', d.subscription?.cancelAtPeriodEnd ? 'Yes' : 'No']]} />
            <div className="mt-5 border-t border-line pt-4">
              <h4 className="label mb-2">Support access grants</h4>
              {d.grants.length ? d.grants.map((g: any) => (
                <div key={g.id} className="flex items-center justify-between py-1 text-[12.5px]"><span>{g.reason} <span className="text-subtle">· by {g.grantedByName}</span></span>
                  {g.revokedAt ? <Badge>Revoked</Badge> : new Date(g.expiresAt) > new Date() ? <Badge tone="warn">Active until {dateTime(g.expiresAt)}</Badge> : <Badge>Expired</Badge>}</div>
              )) : <p className="text-[12.5px] text-muted">No grants. Support access requires explicit authorisation from the company owner.</p>}
            </div>
          </Card>
        </div>
      )}
      {tab === 'billing' && <DataTable className="mt-4" id="admin-company-payments" rows={d.payments} columns={[
        { key: 'paymentRef', label: 'Reference' }, { key: 'planName', label: 'Plan' }, { key: 'billingCycle', label: 'Cycle', render: (r) => humanize(r.billingCycle) }, { key: 'purpose', label: 'Type', render: (r) => humanize(r.purpose) },
        { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'createdAt', label: 'Date', render: (r) => dateTime(r.paidAt ?? r.createdAt) },
        { key: 'failureReason', label: 'Failure reason', defaultHidden: true },
      ]} />}
      {tab === 'history' && (
        <Card className="mt-4 p-5"><ol className="relative space-y-4 border-l border-line pl-5">
          {d.events.map((e: any) => (
            <li key={e.id} className="relative"><span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full bg-accent ring-4 ring-card" />
              <div className="flex flex-wrap items-center gap-2 text-[13px]"><b>{humanize(e.type)}</b>{e.fromPlan && e.toPlan && e.fromPlan !== e.toPlan && <span className="text-muted">{e.fromPlan} → {e.toPlan}</span>}<span className="text-[11.5px] text-subtle">{dateTime(e.createdAt)}{e.actorName ? ` · ${e.actorName}` : ''}</span></div>
              {e.details?.reason && <p className="text-[12px] text-muted">{e.details.reason}</p>}
            </li>
          ))}
        </ol></Card>
      )}
      {tab === 'audit' && <DataTable className="mt-4" id="admin-company-audit" rows={d.adminLog} columns={[
        { key: 'createdAt', label: 'When', render: (r) => dateTime(r.createdAt) }, { key: 'actorName', label: 'Actor' }, { key: 'action', label: 'Action', render: (r) => humanize(r.action) },
        { key: 'supportAccess', label: 'Via support', render: (r) => (r.supportAccess ? <Badge tone="warn">Support</Badge> : '—') }, { key: 'details', label: 'Details', render: (r) => <span className="text-[12px] text-muted">{JSON.stringify(r.details)}</span> },
      ]} />}

      <FormModal open={modal === 'trial' || modal === 'expiry'} onClose={() => setModal(null)} title={modal === 'trial' ? 'Extend trial' : 'Extend subscription expiry'} size="md"
        fields={[{ name: 'days', label: 'Days to add', type: 'number', required: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]} initial={{ days: 7 }}
        onSubmit={async (v) => { await api.post(`/admin/companies/${id}/${modal === 'trial' ? 'extend-trial' : 'extend-expiry'}`, v); toast.success('Subscription extended'); reload(); }} />
      <FormModal open={modal === 'plan'} onClose={() => setModal(null)} title="Change plan (administrative)" description="Applies immediately without payment. Existing data is never removed." size="md"
        fields={[{ name: 'planId', label: 'Plan', type: 'select', required: true, options: (plans.data ?? []).filter((p) => p.status !== 'ARCHIVED').map((p) => ({ value: p.id, label: p.name })) }, { name: 'billingCycle', label: 'Billing cycle', type: 'select', required: true, options: ['MONTHLY', 'QUARTERLY', 'ANNUAL'] }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        initial={{ planId: d.subscription?.planId, billingCycle: d.subscription?.billingCycle ?? 'MONTHLY' }}
        onSubmit={async (v) => { await api.post(`/admin/companies/${id}/change-plan`, v); toast.success('Plan changed'); reload(); }} />
    </>
  );
}
