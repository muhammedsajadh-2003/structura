import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, AlertOctagon, ArrowUpRight, Ban, Building2, CalendarClock, CheckCircle2, Clock, CreditCard, IndianRupee, Repeat, Sparkles, TrendingUp, UserPlus, XCircle } from 'lucide-react';
import { useGet } from '@/hooks/useApi';
import { ago, humanize, money, moneyShort, number } from '@/lib/format';
import { Badge, Card, CardHeader, Skeleton, StatusBadge } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { BarList, ColumnChart, TrendChart } from '@/components/charts/Charts';
import { DateRangeFilter, presetRange, type Range } from '@/components/ui/DateRange';

const EVENT_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'accent'> = { ACTIVATED: 'good', RENEWED: 'good', UPGRADED: 'accent', REACTIVATED: 'good', CREATED: 'info', DOWNGRADE_SCHEDULED: 'warn', DOWNGRADED: 'warn', CANCELLED: 'bad', EXPIRED: 'bad', PAYMENT_FAILED: 'bad', REFUNDED: 'warn' };

export function AdminDashboard() {
  const s = useGet<any>('/admin/dashboard/summary');
  const a = useGet<any>('/admin/dashboard/analytics', { from: presetRange('12m').from, to: presetRange('12m').to });
  const act = useGet<any>('/admin/dashboard/activity');
  const d = s.data;
  const L = s.isLoading;
  const cards: Array<[string, any, any, any, string, any?]> = [
    ['Registered companies', d?.companies.total, Building2, 'accent', '/admin/companies'],
    ['Active companies', d?.companies.active, CheckCircle2, 'good', '/admin/companies?status=ACTIVE'],
    ['Inactive companies', d?.companies.inactive, Clock, 'neutral', '/admin/companies?status=INACTIVE'],
    ['Suspended companies', d?.companies.suspended, Ban, 'bad', '/admin/companies?status=SUSPENDED'],
    ['Active subscriptions', d?.subscriptions.active, CreditCard, 'good', '/admin/subscriptions?status=ACTIVE'],
    ['Trial subscriptions', d?.subscriptions.trial, Sparkles, 'accent', '/admin/subscriptions?status=TRIAL'],
    ['Expired subscriptions', d?.subscriptions.expired, CalendarClock, 'warn', '/admin/subscriptions?status=EXPIRED'],
    ['Cancelled subscriptions', d?.subscriptions.cancelled, XCircle, 'bad', '/admin/subscriptions?status=CANCELLED'],
    ['Monthly recurring revenue', d && moneyShort(d.subscriptions.mrr), TrendingUp, 'accent', '/admin/revenue'],
    ['Annual recurring revenue', d && moneyShort(d.subscriptions.arr), TrendingUp, 'info', '/admin/revenue'],
    ['Total subscription revenue', d && moneyShort(d.payments.revenue), IndianRupee, 'good', '/admin/billing?status=SUCCESS'],
    ['Pending payments', d && `${d.payments.pendingCount} · ${moneyShort(d.payments.pendingAmount)}`, Clock, 'warn', '/admin/billing?status=PENDING'],
    ['Failed payments', d?.payments.failedCount, AlertOctagon, 'bad', '/admin/billing?status=FAILED', d && `${d.payments.failedThisMonth} this month`],
    ['New registrations this month', d?.companies.newThisMonth, UserPlus, 'info', '/admin/companies'],
    ['Renewals this month', d?.renewalsThisMonth, Repeat, 'good', '/admin/subscriptions'],
  ];
  return (
    <>
      <PageHeader title="Platform overview" subtitle="Commercial performance, companies and subscriptions" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {cards.map(([label, value, Icon, tone, to, hint], i) => <StatCard key={label} label={label} value={value ?? '—'} icon={<Icon className="h-4 w-4" />} tone={tone} to={to} hint={hint} loading={L} delay={i * 25} />)}
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" delay={80}>
          <CardHeader title="Subscription revenue & MRR" subtitle="Last 12 months" action={<Link to="/admin/analytics" className="flex items-center gap-1 text-[12px] text-accent-2 hover:underline">Analytics <ArrowUpRight className="h-3 w-3" /></Link>} />
          <div className="p-4">{a.data ? <TrendChart area data={a.data.revenue} x="month" series={[{ key: 'revenue', label: 'Collected revenue' }, { key: 'mrr', label: 'Recognised MRR' }]} /> : <Skeleton className="h-64" />}</div>
        </Card>
        <Card delay={120}>
          <CardHeader title="Plan distribution" subtitle="Companies per plan" />
          <div className="p-5">{a.data ? <BarList data={a.data.planDistribution} label="plan" value="companies" format="number" /> : <Skeleton className="h-40" />}</div>
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card delay={60}>
          <CardHeader title="Subscription events" icon={<Activity className="h-4 w-4" />} />
          <ul className="max-h-[380px] space-y-1 overflow-y-auto p-3" data-lenis-prevent>
            {(act.data?.events ?? []).map((e: any) => (
              <li key={e.id}><Link to={`/admin/companies/${e.companyId}`} className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-elevated">
                <Badge tone={EVENT_TONE[e.type] ?? 'info'}>{humanize(e.type)}</Badge>
                <div className="min-w-0 flex-1"><div className="truncate text-[12.5px]">{e.companyName}</div><div className="truncate text-[11px] text-subtle">{e.toPlan ?? e.fromPlan ?? ''}</div></div>
                <span className="text-[11px] text-subtle">{ago(e.createdAt)}</span>
              </Link></li>
            ))}
          </ul>
        </Card>
        <Card delay={100}>
          <CardHeader title="Recently registered" icon={<UserPlus className="h-4 w-4" />} />
          <ul className="space-y-1 p-3">
            {(act.data?.companies ?? []).map((c: any) => (
              <li key={c.id}><Link to={`/admin/companies/${c.id}`} className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-elevated">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-elevated text-[12px] font-semibold">{c.name[0]}</span>
                <div className="min-w-0 flex-1"><div className="truncate text-[12.5px]">{c.name}</div><div className="text-[11px] text-subtle">{c.plan} · {ago(c.createdAt)}</div></div>
                <StatusBadge status={c.subscriptionStatus} />
              </Link></li>
            ))}
          </ul>
        </Card>
        <Card delay={140}>
          <CardHeader title="Recent payments" icon={<CreditCard className="h-4 w-4" />} />
          <ul className="space-y-1 p-3">
            {(act.data?.payments ?? []).map((p: any) => (
              <li key={p.id}><Link to={`/admin/companies/${p.companyId}`} className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-elevated">
                <div className="min-w-0 flex-1"><div className="truncate text-[12.5px]">{p.companyName}</div><div className="truncate text-[11px] text-subtle">{p.paymentRef} · {ago(p.createdAt)}{p.failureReason ? ` · ${p.failureReason}` : ''}</div></div>
                <div className="text-right"><div className="text-[12.5px] font-medium tabular-nums">{money(p.amount)}</div><StatusBadge status={p.status} /></div>
              </Link></li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

export function AdminAnalytics() {
  const [range, setRange] = useState<Range>(presetRange('12m'));
  const a = useGet<any>('/admin/dashboard/analytics', { from: range.from, to: range.to });
  const d = a.data;
  return (
    <>
      <PageHeader title="SaaS analytics" subtitle="Growth, revenue, conversion and churn" actions={<DateRangeFilter value={range} onChange={setRange} />} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Trial conversion rate" value={d ? `${d.trialConversionRate}%` : '—'} icon={<Sparkles className="h-4 w-4" />} loading={a.isLoading} hint={d && `${d.conversion.converted} of ${d.conversion.trials} trials`} />
        <StatCard label="Cancellation rate" value={d ? `${d.cancellationRate}%` : '—'} icon={<XCircle className="h-4 w-4" />} tone="bad" loading={a.isLoading} />
        <StatCard label="Revenue in range" value={d ? moneyShort(d.revenue.reduce((s: number, r: any) => s + Number(r.revenue), 0)) : '—'} icon={<IndianRupee className="h-4 w-4" />} tone="good" loading={a.isLoading} />
        <StatCard label="New companies in range" value={d ? number(d.registrations.reduce((s: number, r: any) => s + r.registrations, 0)) : '—'} icon={<UserPlus className="h-4 w-4" />} tone="info" loading={a.isLoading} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card><CardHeader title="Monthly company registrations" /><div className="p-4">{d ? <ColumnChart highlightMax data={d.registrations} x="month" series={[{ key: 'registrations', label: 'Registrations' }]} format="number" /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={50}><CardHeader title="Company growth over time" /><div className="p-4">{d ? <TrendChart area data={d.registrations} x="month" series={[{ key: 'cumulative', label: 'Total companies' }]} format="number" /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={80}><CardHeader title="Monthly subscription revenue" /><div className="p-4">{d ? <ColumnChart highlightMax data={d.revenue} x="month" series={[{ key: 'revenue', label: 'Revenue' }]} /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={110}><CardHeader title="MRR growth" subtitle="ARR = MRR × 12" /><div className="p-4">{d ? <TrendChart data={d.revenue} x="month" series={[{ key: 'mrr', label: 'MRR' }]} /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={140}><CardHeader title="Payment success vs failure" /><div className="p-4">{d ? <ColumnChart data={d.revenue} x="month" series={[{ key: 'success', label: 'Successful', color: 'var(--series-3)' }, { key: 'failed', label: 'Failed', color: 'var(--series-2)' }]} format="number" /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={170}><CardHeader title="Annual subscription revenue" /><div className="p-4">{d ? <ColumnChart highlightMax data={d.annual} x="year" series={[{ key: 'revenue', label: 'Revenue' }]} /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={200}><CardHeader title="Active vs expired subscriptions" /><div className="p-5">{d ? <BarList data={d.statusDistribution.map((s: any) => ({ ...s, status: humanize(s.status) }))} label="status" value="count" format="number" /> : <Skeleton className="h-40" />}</div></Card>
        <Card delay={230}><CardHeader title="Plan distribution" /><div className="p-5">{d ? <BarList data={d.planDistribution} label="plan" value="companies" format="number" color="var(--series-4)" /> : <Skeleton className="h-40" />}</div></Card>
      </div>
    </>
  );
}
