import { Link } from 'react-router-dom';
import { AlertTriangle, Camera, CalendarCheck, ClipboardList, ListChecks, MapPin, PackageCheck, PackageOpen, Truck, UserCheck, UserX, Wallet } from 'lucide-react';
import { ago, date, humanize, number } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Card, CardHeader, Progress, StatusBadge } from '@/components/ui/primitives';
import { StatCard } from '@/components/ui/layout-bits';
import { useOnline } from '@/hooks/useUi';

const QUICK = [
  { to: '/site/attendance', label: 'Attendance', icon: CalendarCheck },
  { to: '/site/reports', label: 'Daily report', icon: ClipboardList },
  { to: '/site/progress', label: 'Log progress', icon: ListChecks },
  { to: '/site/material-requests', label: 'Request material', icon: PackageOpen },
  { to: '/site/receipts', label: 'Receive delivery', icon: PackageCheck },
  { to: '/site/expenses', label: 'Add expense', icon: Wallet },
  { to: '/site/issues', label: 'Report issue', icon: AlertTriangle },
  { to: '/site/photos', label: 'Site photos', icon: Camera },
];

export function SupervisorDashboard() {
  const online = useOnline();
  const q = useGet<any>('/supervisor/dashboard');
  const d = q.data;
  const c = d?.cards;
  return (
    <div className="mx-auto min-w-0 max-w-6xl">
      <div className="mb-5">
        <h1 className="text-[22px] font-semibold tracking-tight">Today on site</h1>
        <p className="text-[12.5px] text-subtle">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}{!online && ' · offline — entries will sync later'}</p>
      </div>

      <div className="mb-5 grid grid-cols-4 gap-2 sm:grid-cols-8">
        {QUICK.map(({ to, label, icon: Icon }) => (
          <Link key={to} to={to} className="group flex flex-col items-center gap-1.5 rounded-2xl border border-line bg-panel px-1 py-3 text-center transition hover:-translate-y-0.5 hover:border-accent/40 active:scale-95">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent/12 text-accent-2 transition group-hover:bg-accent group-hover:text-white"><Icon className="h-[18px] w-[18px]" /></span>
            <span className="text-[11px] font-medium leading-tight">{label}</span>
          </Link>
        ))}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Today's tasks" value={c?.todaysTasks} hint={c && `${c.pendingTasks} pending · ${c.completedTasks} done`} icon={<ListChecks className="h-4 w-4" />} to="/site/tasks" loading={!c} />
        <StatCard label="Present today" value={c?.presentToday} hint={c && `of ${c.workers} workers`} icon={<UserCheck className="h-4 w-4" />} tone="good" to="/site/attendance" loading={!c} />
        <StatCard label="Absent today" value={c?.absentToday} icon={<UserX className="h-4 w-4" />} tone="warn" to="/site/attendance" loading={!c} />
        <StatCard label="Open issues" value={c?.openIssues} icon={<AlertTriangle className="h-4 w-4" />} tone="bad" to="/site/issues" loading={!c} />
        <StatCard label="Requests pending" value={c?.requestsPending} hint={c && `${c.requestsApproved} approved`} icon={<PackageOpen className="h-4 w-4" />} tone="info" to="/site/material-requests" loading={!c} />
        <StatCard label="Deliveries due" value={c?.deliveriesPending} icon={<Truck className="h-4 w-4" />} tone="accent" to="/site/receipts" loading={!c} />
        <StatCard label="Expenses submitted" value={c?.expensesSubmitted} icon={<Wallet className="h-4 w-4" />} to="/site/expenses" loading={!c} />
        <StatCard label="Reports submitted" value={c?.reportsSubmitted} icon={<ClipboardList className="h-4 w-4" />} to="/site/reports" loading={!c} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="My sites today" />
            <div className="divide-y divide-line">
              {(d?.sites ?? []).map((s: any) => (
                <div key={s.id} className="px-5 py-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-elevated"><MapPin className="h-4 w-4 text-accent-2" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{s.name}</div>
                      <div className="text-[12px] text-subtle">{s.projectName}{s.currentStage ? ` · ${s.currentStage}` : ''}</div>
                      <div className="mt-2 flex items-center gap-2"><Progress value={s.completionPct} className="max-w-[180px]" /><span className="text-[11px] text-muted">{Math.round(s.completionPct)}%</span></div>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 pl-12">
                    <Link to="/site/attendance"><Badge tone={s.attendanceStatus ? 'good' : 'warn'} dot>{s.attendanceStatus ? `Attendance ${humanize(s.attendanceStatus).toLowerCase()}` : 'Attendance not marked'}</Badge></Link>
                    <Link to="/site/reports"><Badge tone={s.reportStatus && s.reportStatus !== 'DRAFT' ? 'good' : 'warn'} dot>{s.reportStatus ? `Report ${humanize(s.reportStatus).toLowerCase()}` : 'Daily report pending'}</Badge></Link>
                  </div>
                  {s.instructions && <p className="ml-12 mt-2 rounded-lg bg-info/10 px-3 py-2 text-[12px] text-info">{s.instructions}</p>}
                </div>
              ))}
              {d && !d.sites.length && <p className="p-6 text-center text-[13px] text-muted">You have no site assignments yet. Your company owner will assign you to a site.</p>}
            </div>
          </Card>
          <Card delay={60}>
            <CardHeader title="Pending tasks" action={<Link to="/site/tasks" className="text-[12px] text-accent-2 hover:underline">View all</Link>} />
            <div className="divide-y divide-line">
              {(d?.tasks ?? []).map((t: any) => (
                <Link key={t.id} to="/site/tasks" className="flex items-center gap-3 px-5 py-3 transition hover:bg-elevated/60">
                  <div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-medium">{t.title}</div><div className="text-[11.5px] text-subtle">{t.siteName} · due {date(t.dueDate)}</div></div>
                  <div className="w-16"><Progress value={t.completionPct} /></div><StatusBadge status={t.status} />
                </Link>
              ))}
              {d && !d.tasks.length && <p className="p-6 text-center text-[13px] text-muted">All caught up 🎉</p>}
            </div>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card delay={40}><CardHeader title="Deliveries on the way" />
            <div className="space-y-2 px-5 pb-5">{(d?.deliveries ?? []).map((x: any) => <Link key={x.id} to="/site/receipts" className="flex items-center justify-between rounded-xl bg-elevated px-3 py-2.5 text-[12.5px] transition hover:bg-card"><span><b>{x.dispatchNumber}</b><span className="block text-subtle">{x.siteName} · {ago(x.dispatchedAt)}</span></span><StatusBadge status={x.status} /></Link>)}
              {d && !d.deliveries.length && <p className="text-[12.5px] text-muted">No pending deliveries.</p>}</div>
          </Card>
          <Card delay={80}><CardHeader title="Low stock at my sites" />
            <div className="space-y-2 px-5 pb-5">{(d?.lowStock ?? []).map((m: any, i: number) => <div key={i} className="flex items-center justify-between text-[12.5px]"><span>{m.name}</span><span className="font-medium text-warn">{number(m.quantity)} / {number(m.minStock)} {m.unit}</span></div>)}
              {d && !d.lowStock.length && <p className="text-[12.5px] text-muted">Stock levels look healthy.</p>}</div>
          </Card>
          <Card delay={120}><CardHeader title="Recent requests" />
            <div className="space-y-2 px-5 pb-5">{(d?.recentRequests ?? []).map((r: any) => <Link key={r.id} to="/site/material-requests" className="flex items-center justify-between text-[12.5px] hover:text-accent-2"><span>{r.requestNumber}<span className="block text-subtle">{r.siteName} · {ago(r.createdAt)}</span></span><StatusBadge status={r.status} /></Link>)}</div>
          </Card>
          <Card delay={160}><CardHeader title="Open issues" />
            <div className="space-y-2 px-5 pb-5">{(d?.issues ?? []).map((i: any) => <Link key={i.id} to="/site/issues" className={cn('block rounded-xl border-l-2 bg-elevated px-3 py-2 text-[12.5px]', i.priority === 'CRITICAL' || i.priority === 'HIGH' ? 'border-l-bad' : 'border-l-warn')}><b>{i.title}</b><span className="block text-subtle">{i.issueNumber} · {humanize(i.status)} · {ago(i.createdAt)}</span></Link>)}
              {d && !d.issues.length && <p className="text-[12.5px] text-muted">No open issues.</p>}</div>
          </Card>
        </div>
      </div>
    </div>
  );
}
