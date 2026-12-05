import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCheck, IndianRupee, Percent, RotateCcw, TrendingUp, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { date, dateTime, humanize, money, moneyShort } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Badge, Card, CardHeader, Select, Skeleton, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { FormModal } from '@/components/forms/Form';
import { BarList } from '@/components/charts/Charts';

export function SubscriptionsPage() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  return (
    <>
      <PageHeader title="Subscriptions" subtitle="Every company's live subscription" />
      <DataTable id="admin-subs" endpoint="/admin/billing/subscriptions" params={{ status }} onRowClick={(r) => nav(`/admin/companies/${r.companyId}`)}
        toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'CANCELLED']} />}
        columns={[
          { key: 'companyName', label: 'Company', sort: 'company', render: (r) => <div><div className="font-medium">{r.companyName}</div><div className="text-[11.5px] text-subtle">{r.companyCode}</div></div> },
          { key: 'planName', label: 'Plan', sort: 'plan' }, { key: 'billingCycle', label: 'Cycle', render: (r) => humanize(r.billingCycle) },
          { key: 'cyclePrice', label: 'Price / cycle', align: 'right', render: (r) => money(r.cyclePrice) }, { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'currentPeriodEnd', label: 'Renews / expires', sort: 'periodEnd', render: (r) => date(r.status === 'TRIAL' ? r.trialEndsAt : r.currentPeriodEnd) },
          { key: 'scheduledPlanName', label: 'Scheduled change', render: (r) => r.scheduledPlanName ? <Badge tone="warn">→ {r.scheduledPlanName}</Badge> : '—' },
          { key: 'cancelAtPeriodEnd', label: 'Auto-cancel', render: (r) => (r.cancelAtPeriodEnd ? <Badge tone="bad">At period end</Badge> : '—') },
        ]} />
    </>
  );
}

export function BillingPage() {
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'payments' | 'invoices'>('payments');
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [refund, setRefund] = useState<any | null>(null);
  const reload = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/admin/billing') });
  return (
    <>
      <PageHeader title="Billing & payments" subtitle="Subscription payments, verification, refunds and platform invoices (gateway: dummy)" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'payments', label: 'Payments' }, { value: 'invoices', label: 'Invoices & credit notes' }]} className="mb-4" />
      {tab === 'payments' ? (
        <DataTable id="admin-payments" endpoint="/admin/billing/payments" params={{ status }}
          toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED']} />}
          rowActions={(r) => [
            { label: 'Refund', icon: <Undo2 className="h-4 w-4" />, hidden: !['SUCCESS', 'PARTIALLY_REFUNDED'].includes(r.status), onClick: () => setRefund(r) },
            { label: 'Mark reconciled', icon: <CheckCheck className="h-4 w-4" />, hidden: !!r.reconciledAt || !['SUCCESS', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(r.status), onClick: async () => { await api.post(`/admin/billing/payments/${r.id}/reconcile`); toast.success('Reconciled'); reload(); } },
          ]}
          columns={[
            { key: 'paymentRef', label: 'Reference', render: (r) => <div><div className="font-medium">{r.paymentRef}</div><div className="text-[11px] text-subtle">{r.gatewayTxnId ?? 'awaiting gateway'}</div></div> },
            { key: 'companyName', label: 'Company', sort: 'company' }, { key: 'planName', label: 'Plan' }, { key: 'purpose', label: 'Type', render: (r) => humanize(r.purpose) },
            { key: 'amount', label: 'Amount', align: 'right', sort: 'amount', render: (r) => <div>{money(r.amount)}{Number(r.prorationCredit) > 0 && <div className="text-[11px] text-subtle">−{money(r.prorationCredit)} proration</div>}</div> },
            { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'refundedAmount', label: 'Refunded', align: 'right', render: (r) => (Number(r.refundedAmount) ? money(r.refundedAmount) : '—') },
            { key: 'reconciledAt', label: 'Reconciled', render: (r) => (r.reconciledAt ? <Badge tone="good">Yes</Badge> : '—') },
            { key: 'failureReason', label: 'Failure reason', defaultHidden: true },
            { key: 'invoiceNumber', label: 'Invoice' }, { key: 'createdAt', label: 'Date', sort: 'createdAt', render: (r) => dateTime(r.paidAt ?? r.createdAt) },
          ]} />
      ) : (
        <DataTable id="admin-invoices" endpoint="/admin/billing/invoices" columns={[
          { key: 'invoiceNumber', label: 'Number' }, { key: 'type', label: 'Type', render: (r) => <Badge tone={r.type === 'INVOICE' ? 'info' : 'warn'}>{humanize(r.type)}</Badge> },
          { key: 'companyName', label: 'Company' }, { key: 'planName', label: 'Plan' }, { key: 'paymentRef', label: 'Payment' },
          { key: 'amount', label: 'Taxable', align: 'right', render: (r) => money(r.amount) }, { key: 'taxAmount', label: 'GST', align: 'right', render: (r) => money(r.taxAmount) },
          { key: 'total', label: 'Total', align: 'right', sort: 'total', render: (r) => money(r.total) }, { key: 'issuedAt', label: 'Issued', sort: 'issuedAt', render: (r) => date(r.issuedAt) },
        ]} />
      )}
      <FormModal open={!!refund} onClose={() => setRefund(null)} title={`Refund ${refund?.paymentRef ?? ''}`} description={refund && `Refundable: ${money(Number(refund.amount) - Number(refund.refundedAmount))}. A credit note is issued automatically.`} size="md"
        initial={{ amount: refund ? Number(refund.amount) - Number(refund.refundedAmount) : 0 }}
        fields={[{ name: 'amount', label: 'Refund amount', type: 'money', required: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        onSubmit={async (v) => { await api.post(`/admin/billing/payments/${refund.id}/refund`, v); toast.success('Refund recorded'); reload(); }} />
    </>
  );
}

export function RevenuePage() {
  const r = useGet<any>('/admin/billing/revenue');
  const s = useGet<any>('/admin/dashboard/summary');
  const d = r.data;
  return (
    <>
      <PageHeader title="Platform revenue" subtitle="SaaS subscription revenue — kept completely separate from tenants' construction finances" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Gross collected" value={d ? moneyShort(d.totals.gross) : '—'} icon={<IndianRupee className="h-4 w-4" />} loading={!d} />
        <StatCard label="Refunds" value={d ? moneyShort(d.totals.refunds) : '—'} icon={<RotateCcw className="h-4 w-4" />} tone="warn" loading={!d} />
        <StatCard label="Net revenue" value={d ? moneyShort(d.totals.net) : '—'} icon={<TrendingUp className="h-4 w-4" />} tone="good" loading={!d} />
        <StatCard label="MRR / ARR" value={s.data ? `${moneyShort(s.data.subscriptions.mrr)} / ${moneyShort(s.data.subscriptions.arr)}` : '—'} icon={<Percent className="h-4 w-4" />} tone="info" loading={!s.data} />
        <StatCard label="Unreconciled payments" value={d?.totals.unreconciled ?? '—'} icon={<CheckCheck className="h-4 w-4" />} tone="neutral" to="/admin/billing" loading={!d} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card><CardHeader title="Revenue by plan" /><div className="p-5">{d ? <BarList data={d.byPlan} label="plan" value="revenue" /> : <Skeleton className="h-40" />}</div></Card>
        <Card delay={60}><CardHeader title="Revenue by billing cycle" /><div className="p-5">{d ? <BarList data={d.byCycle.map((x: any) => ({ ...x, cycle: humanize(x.billingCycle) }))} label="cycle" value="revenue" color="var(--series-4)" /> : <Skeleton className="h-40" />}</div></Card>
        <Card delay={120}><CardHeader title="Top companies by revenue" /><div className="p-5">{d ? <BarList data={d.topCompanies} label="name" value="revenue" color="var(--series-3)" /> : <Skeleton className="h-40" />}</div></Card>
      </div>
    </>
  );
}
