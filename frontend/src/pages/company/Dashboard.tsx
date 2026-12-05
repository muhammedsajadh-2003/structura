import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowUpRight, Boxes, Briefcase, CalendarCheck, ClipboardList, Coins, CreditCard, FileWarning, Gauge, HandCoins, HardHat, IndianRupee,
  Landmark, MapPin, PackageOpen, PiggyBank, Receipt, ShoppingCart, TrendingUp, UserCheck, UserX, Users, Wallet, Wrench,
} from 'lucide-react';
import { useGet } from '@/hooks/useApi';
import { ago, humanize, moneyShort, pct } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge, Card, CardHeader, SegmentBar, Skeleton } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { BarList, ColumnChart, SERIES, TrendChart } from '@/components/charts/Charts';

function health(p: any): { label: string; tone: 'good' | 'warn' | 'bad' } {
  const util = Number(p.budgetUtilization ?? 0);
  const done = Number(p.completionPct ?? 0);
  if (p.overBudget || p.status === 'DELAYED') return { label: 'Critical', tone: 'bad' };
  if (p.forecastOverBudget || util > done + 15) return { label: 'At Risk', tone: 'warn' };
  return { label: 'On Track', tone: 'good' };
}

const ACTIVITY_TINT = ['border-l-[color:var(--series-1)]', 'border-l-[color:var(--series-3)]', 'border-l-[color:var(--series-4)]', 'border-l-[color:var(--series-2)]', 'border-l-[color:var(--series-5)]'];

export function CompanyDashboard() {
  const q = useGet<any>('/company/dashboard');
  const charts = useGet<any>('/company/dashboard/charts');
  const d = q.data;
  const f = d?.financial;
  const L = q.isLoading;
  const primary: Array<[string, any, any, any, string?, any?]> = [
    ['Total contract value', f && moneyShort(f.totalContractValue), Briefcase, 'accent', '/app/projects'],
    ['Recognised revenue', f && moneyShort(f.recognizedRevenue), TrendingUp, 'good', '/app/reports?r=income-statement', 'Invoiced, from the ledger'],
    ['Customer payments received', f && moneyShort(f.paymentsReceived), IndianRupee, 'info', '/app/income', 'Cash actually received'],
    ['Outstanding receivables', f && moneyShort(f.outstandingReceivables), FileWarning, 'warn', '/app/invoices?status=OUTSTANDING'],
    ['Project expenses', f && moneyShort(f.projectExpenses), Wallet, 'bad', '/app/reports?r=expense-statement', 'Recognised cost'],
    ['Project profit', f && moneyShort(f.projectProfit), PiggyBank, f && f.projectProfit < 0 ? 'bad' : 'good', '/app/costing'],
  ];
  const secondary: Array<[string, any, any, string?]> = [
    ['Material costs', f && moneyShort(f.materialCost), Boxes, '/app/reports?r=project-cost'],
    ['Labour costs', f && moneyShort(f.labourCost), HardHat, '/app/reports?r=labour-cost-by-project'],
    ['Operational costs', f && moneyShort(f.operationalCost), Wrench, '/app/reports?r=project-cost'],
    ['Supplier payables', f && moneyShort(f.supplierPayables), Receipt, '/app/supplier-payments'],
    ['Outstanding wages', f && moneyShort(f.outstandingWages), HandCoins, '/app/payroll'],
    ['Cash balance', f && moneyShort(f.cashBalance), Coins, '/app/accounts'],
    ['Bank balance', f && moneyShort(f.bankBalance), Landmark, '/app/accounts'],
    ['Budget utilisation', f && pct(f.budgetUtilization), Gauge, '/app/costing'],
  ];
  const ops = d?.operations;
  const projectCards: Array<[string, any, string, any?]> = [
    ['Total', d?.projects.total, '/app/projects'], ['Active', d?.projects.active, '/app/projects?status=ACTIVE'], ['Planning', d?.projects.planning, '/app/projects?status=PLANNING'],
    ['Completed', d?.projects.completed, '/app/projects?status=COMPLETED'], ['On hold', d?.projects.onHold, '/app/projects?status=ON_HOLD'], ['Delayed', d?.projects.delayed, '/app/projects?status=DELAYED', 'bad'],
    ['Cancelled', d?.projects.cancelled, '/app/projects?status=CANCELLED'], ['Over budget', d?.projects.overBudget, '/app/projects?budget=over', 'bad'], [`Near budget (≥${d?.projects.nearBudgetThreshold ?? 80}%)`, d?.projects.nearBudget, '/app/projects?budget=near', 'warn'],
  ];
  const opsCards: Array<[string, any, any, string, any]> = [
    ['Construction sites', ops?.sites, MapPin, '/app/sites', 'accent'], ['Site supervisors', ops?.supervisors, HardHat, '/app/supervisors', 'info'], ['Workers', ops?.workers, Users, '/app/workers', 'neutral'],
    ['Present today', ops?.presentToday, UserCheck, '/app/attendance', 'good'], ['Absent today', ops?.absentToday, UserX, '/app/attendance', 'bad'],
    ['Pending material requests', ops?.pendingMaterialRequests, PackageOpen, '/app/material-requests?status=PENDING', 'warn'],
    ['Pending purchase approvals', ops?.pendingPurchaseApprovals, ShoppingCart, '/app/purchase-orders?status=DRAFT', 'warn'],
    ['Pending expense approvals', ops?.pendingExpenses, CreditCard, '/app/expenses?status=PENDING_REVIEW', 'warn'],
    ['Low stock materials', ops?.lowStock, AlertTriangle, '/app/materials?lowStock=1', 'bad'], ["Today's site reports", ops?.reportsToday, ClipboardList, '/app/operations', 'info'],
    ['Attendance to finalise', ops?.attendanceToFinalize, CalendarCheck, '/app/attendance?status=SUBMITTED', 'accent'], ['Open site issues', ops?.openIssues, AlertTriangle, '/app/operations?tab=issues', 'warn'],
  ];
  const projects = (d?.projectRows ?? []).filter((p: any) => ['ACTIVE', 'PLANNING', 'ON_HOLD', 'DELAYED'].includes(p.status));
  const bva = (d?.projectRows ?? []).filter((p: any) => p.approvedBudget > 0).map((p: any) => ({ name: p.name, budget: p.approvedBudget, actual: p.actualCost }));
  const profit = (d?.projectRows ?? []).map((p: any) => ({ name: p.name, profit: p.profit, expenses: p.actualCost }));

  return (
    <>
      <PageHeader title="Company dashboard" subtitle="Financial and operational status of every project" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {primary.map(([l, v, I, t, to, h], i) => <StatCard key={l} label={l} value={v ?? '—'} icon={<I className="h-4 w-4" />} tone={t} to={to} hint={h} loading={L} delay={i * 30} />)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {secondary.map(([l, v, I, to], i) => (
          <Link key={l} to={to!}><Card hover delay={150 + i * 25} className="group flex items-center gap-3 p-3">
            <I className="h-4 w-4 shrink-0 text-muted transition group-hover:text-accent-2" />
            <div className="min-w-0">{L ? <Skeleton className="h-4 w-14" /> : <div className="truncate text-[14px] font-semibold">{v ?? '—'}</div>}<div className="truncate text-[11px] text-subtle">{l}</div></div>
          </Card></Link>
        ))}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" delay={60}>
          <CardHeader title="Revenue vs expenses" subtitle="Recognised from the ledger · last 12 months" action={<Link to="/app/reports?r=profit-and-loss" className="flex items-center gap-1 text-[12px] text-accent-2 hover:underline">P&L <ArrowUpRight className="h-3 w-3" /></Link>} />
          <div className="p-4">{charts.data ? <TrendChart data={charts.data.monthly} x="month" series={[{ key: 'revenue', label: 'Revenue' }, { key: 'expenses', label: 'Expenses' }]} /> : <Skeleton className="h-64" />}</div>
        </Card>
        <Card delay={100}>
          <CardHeader title="Monthly profit" subtitle="Revenue − recognised cost" />
          <div className="p-4">{charts.data ? <ColumnChart highlightMax data={charts.data.monthly} x="month" series={[{ key: 'profit', label: 'Profit' }]} height={260} /> : <Skeleton className="h-64" />}</div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" delay={60}>
          <CardHeader title="Project health" subtitle="Completion vs budget burn" action={<Link to="/app/projects" className="text-[12px] text-accent-2 hover:underline">All projects</Link>} />
          <div className="divide-y divide-line/60 px-5 py-2">
            {L && Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="my-4 h-8" />)}
            {projects.map((p: any, i: number) => {
              const h = health(p);
              return (
                <Link key={p.id} to={`/app/projects/${p.id}`} className="group grid grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)_auto] items-center gap-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_60px_90px]">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-white" style={{ background: SERIES[i % SERIES.length] }}>{p.name[0]}</span>
                    <div className="min-w-0"><div className="truncate text-[13px] font-medium transition group-hover:text-accent-2">{p.name}</div><div className="truncate text-[11.5px] text-subtle">{p.code} · {humanize(p.status)}</div></div>
                  </div>
                  <div><SegmentBar value={p.completionPct} color={SERIES[i % SERIES.length]} /><div className="mt-1 text-[11px] text-subtle">Budget used {pct(p.budgetUtilization, 0)} · Profit {moneyShort(p.profit)}</div></div>
                  <span className="hidden text-right text-[13px] tabular-nums text-muted sm:block">{Math.round(p.completionPct)}%</span>
                  <Badge tone={h.tone} className="justify-self-end">{h.label}</Badge>
                </Link>
              );
            })}
            {!L && !projects.length && <p className="py-8 text-center text-muted">No active projects yet.</p>}
          </div>
        </Card>
        <Card delay={100}>
          <CardHeader title="Recent activity" />
          <ul className="max-h-[420px] space-y-2 overflow-y-auto p-4" data-lenis-prevent>
            {(d?.activity ?? []).map((a: any, i: number) => (
              <li key={a.id} className={cn('rounded-xl border border-line border-l-[3px] bg-elevated/50 px-3 py-2.5 transition hover:bg-elevated', ACTIVITY_TINT[i % ACTIVITY_TINT.length])}>
                <div className="text-[12.5px] font-medium">{humanize(a.action)}</div>
                <div className="text-[11.5px] text-subtle">{a.actorName ?? 'System'}{a.siteName ? ` · ${a.siteName}` : ''} · {ago(a.createdAt)}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <h3 className="label mb-3 mt-7">Projects</h3>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 xl:grid-cols-9">
        {projectCards.map(([l, v, to, tone], i) => (
          <Link key={l} to={to}><Card hover delay={i * 20} className="p-3 text-center">
            <div className={cn('text-xl font-semibold', tone === 'bad' && Number(v) > 0 && 'text-bad', tone === 'warn' && Number(v) > 0 && 'text-warn')}>{v ?? '—'}</div>
            <div className="truncate text-[11px] text-subtle">{l}</div>
          </Card></Link>
        ))}
      </div>
      <h3 className="label mb-3 mt-7">Operations</h3>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {opsCards.map(([l, v, I, to, t], i) => <StatCard key={l} label={l} value={v ?? '—'} icon={<I className="h-4 w-4" />} to={to} tone={t} loading={L} delay={i * 20} />)}
      </div>

      <h3 className="label mb-3 mt-7">Financial analytics</h3>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader title="Project-wise profitability" /><div className="p-4">{d ? <ColumnChart data={profit} x="name" series={[{ key: 'profit', label: 'Profit' }, { key: 'expenses', label: 'Expenses' }]} /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={50}><CardHeader title="Budget vs actual" /><div className="p-4">{d ? <ColumnChart data={bva} x="name" series={[{ key: 'budget', label: 'Approved budget' }, { key: 'actual', label: 'Actual cost' }]} /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={80}><CardHeader title="Cash flow" subtitle="Inflows vs outflows across cash, bank & UPI" /><div className="p-4">{charts.data ? <ColumnChart data={charts.data.monthly} x="month" series={[{ key: 'cashIn', label: 'Cash in' }, { key: 'cashOut', label: 'Cash out' }]} /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={110}><CardHeader title="Receivables & payables trend" subtitle="Month-end balances" /><div className="p-4">{charts.data ? <TrendChart data={charts.data.monthly} x="month" series={[{ key: 'receivables', label: 'Customer receivables' }, { key: 'payables', label: 'Supplier payables' }]} /> : <Skeleton className="h-64" />}</div></Card>
        <Card delay={140}><CardHeader title="Material cost distribution" subtitle="Consumed value by category" /><div className="p-5">{charts.data ? <BarList data={charts.data.materialByCategory} label="category" value="value" /> : <Skeleton className="h-40" />}</div></Card>
        <Card delay={170}><CardHeader title="Labour cost distribution" subtitle="Approved payroll by project" /><div className="p-5">{charts.data ? <BarList data={charts.data.labourByProject} label="project" value="value" color="var(--series-3)" /> : <Skeleton className="h-40" />}</div></Card>
        <Card delay={200}><CardHeader title="Project expenses" subtitle="Recognised cost by project" /><div className="p-5">{d ? <BarList data={(d.projectRows ?? []).map((p: any) => ({ name: p.name, value: p.actualCost }))} label="name" value="value" color="var(--series-4)" /> : <Skeleton className="h-40" />}</div></Card>
        <Card delay={230}><CardHeader title="Labour cost by trade" /><div className="p-5">{charts.data ? <BarList data={charts.data.labourByCategory} label="category" value="value" color="var(--series-2)" /> : <Skeleton className="h-40" />}</div></Card>
      </div>
    </>
  );
}
