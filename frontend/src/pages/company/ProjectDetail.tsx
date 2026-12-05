import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Archive, CheckCircle2, Circle, Edit3, FileText, Flag, Lock, Plus, UserPlus, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ago, date, dateTime, humanize, money, moneyShort, number, pct } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, CardHeader, EmptyState, Input, KeyVal, Progress, Skeleton, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { FormModal, type FieldDef } from '@/components/forms/Form';
import { FileDrop } from '@/components/forms/Uploads';
import { Modal, useConfirm } from '@/components/ui/overlay';
import { ColumnChart } from '@/components/charts/Charts';
import { AssignModal, PROJECT_FIELDS } from './Projects';

type Tab = 'overview' | 'tasks' | 'timeline' | 'budget' | 'milestones' | 'documents' | 'activity' | 'closure';

export function ProjectDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useGet<any>(`/company/projects/${id}`);
  const [tab, setTab] = useState<Tab>('overview');
  const [edit, setEdit] = useState(false);
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company') });
  if (!q.data) return <Skeleton className="h-[480px]" />;
  const { project: p, financials: f } = q.data;
  return (
    <>
      <PageHeader crumbs={[{ label: 'Projects', to: '/app/projects' }, { label: p.name }]} title={p.name}
        subtitle={<span className="flex flex-wrap items-center gap-2">{p.code} · {humanize(p.type)} · {p.location ?? 'No location'} <StatusBadge status={p.status} /></span>}
        actions={<Button icon={<Edit3 className="h-4 w-4" />} onClick={() => setEdit(true)} disabled={['COMPLETED', 'ARCHIVED'].includes(p.status)}>Edit project</Button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {[['Contract (revised)', moneyShort(f.revisedContractValue)], ['Recognised revenue', moneyShort(f.recognizedRevenue)], ['Received', moneyShort(f.paymentsReceived)], ['Outstanding', moneyShort(f.outstandingReceivables)],
          ['Approved budget', moneyShort(f.approvedBudget)], ['Actual cost', moneyShort(f.actualCost)], ['Forecast final cost', moneyShort(f.forecastFinalCost)], ['Profit / margin', `${moneyShort(f.profit)} · ${pct(f.profitMargin, 0)}`]].map(([l, v], i) => (
          <StatCard key={l} label={l} value={v} delay={i * 20} />
        ))}
      </div>
      <Tabs className="mt-5" value={tab} onChange={setTab} tabs={[
        { value: 'overview', label: 'Overview' }, { value: 'tasks', label: 'Tasks', count: q.data.taskStats.total }, { value: 'timeline', label: 'Timeline' }, { value: 'budget', label: 'Budget & cost' },
        { value: 'milestones', label: 'Milestones', count: q.data.milestones.length }, { value: 'documents', label: 'Documents' }, { value: 'activity', label: 'Activity' }, { value: 'closure', label: 'Closure' },
      ]} />
      <div className="mt-4">
        {tab === 'overview' && <Overview data={q.data} reload={reload} />}
        {tab === 'tasks' && <TasksTab project={p} sites={q.data.sites} stages={q.data.stages} />}
        {tab === 'timeline' && <TimelineTab projectId={p.id} />}
        {tab === 'budget' && <BudgetTab project={p} f={f} reload={reload} />}
        {tab === 'milestones' && <MilestonesTab project={p} reload={reload} />}
        {tab === 'documents' && <DocumentsTab projectId={p.id} />}
        {tab === 'activity' && <ActivityTab data={q.data} />}
        {tab === 'closure' && <ClosureTab project={p} reload={reload} />}
      </div>
      <FormModal open={edit} onClose={() => setEdit(false)} title="Edit project" fields={PROJECT_FIELDS} initial={p} onSubmit={async (v) => { await api.put(`/company/projects/${p.id}`, v); toast.success('Project updated'); reload(); }} />
    </>
  );
}

function Overview({ data, reload }: { data: any; reload: () => void }) {
  const { project: p, client, sites, stages, financials: f, taskStats, labour, materials, purchases, expenses, variations } = data;
  const [assign, setAssign] = useState<any | null>(null);
  const [vo, setVo] = useState(false);
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between"><h3 className="label">Progress</h3><span className="text-[13px] font-semibold">{Math.round(p.completionPct)}%</span></div>
          <Progress value={p.completionPct} />
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 text-center">
            {[['Tasks', taskStats.total], ['Completed', taskStats.completed], ['Blocked', taskStats.blocked], ['Overdue', taskStats.overdue]].map(([l, v]) => <div key={l} className="rounded-xl bg-elevated py-2.5"><div className="font-semibold">{v}</div><div className="text-[11px] text-subtle">{l}</div></div>)}
          </div>
          <KeyVal cols={4} items={[['Start', date(p.startDate)], ['Expected completion', date(p.expectedEndDate)], ['Area', p.areaSqft ? `${number(p.areaSqft)} sq ft` : '—'], ['Cost / sq ft', f.costPerSqft ? money(f.costPerSqft) : '—']]} />
        </Card>
        <Card>
          <CardHeader title="Construction stages" />
          <div className="grid gap-2 p-5 sm:grid-cols-3 lg:grid-cols-5">
            {stages.map((s: any) => (
              <div key={s.id} className={cn('rounded-xl border p-2.5', s.status === 'COMPLETED' ? 'border-good/30 bg-good/5' : s.status === 'IN_PROGRESS' ? 'border-accent/40 bg-accent/5' : 'border-line')}>
                <div className="flex items-center gap-1.5 text-[12px] font-medium">{s.status === 'COMPLETED' ? <CheckCircle2 className="h-3.5 w-3.5 text-good" /> : <Circle className={cn('h-3.5 w-3.5', s.status === 'IN_PROGRESS' ? 'text-accent' : 'text-subtle')} />}<span className="truncate">{s.name}</span></div>
                <div className="mt-1 text-[11px] text-subtle">{s.tasks} tasks · {Number(s.completion)}%</div>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Sites & supervisors" />
          <div className="divide-y divide-line px-5 pb-2">
            {sites.map((s: any) => (
              <div key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1"><div className="font-medium">{s.name}</div><div className="text-[11.5px] text-subtle">{s.code} · {s.address ?? '—'} · {s.workers} workers</div></div>
                <StatusBadge status={s.status} />
                <div className="flex flex-wrap gap-1">{s.supervisors.map((u: any) => <Badge key={u.id} tone="accent">{u.name}</Badge>)}</div>
                <Button size="sm" variant="ghost" icon={<UserPlus className="h-3.5 w-3.5" />} onClick={() => setAssign(s)}>Assign</Button>
              </div>
            ))}
            {!sites.length && <EmptyState title="No sites yet" action={<Link to="/app/sites"><Button size="sm">Add a site</Button></Link>} />}
          </div>
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card><CardHeader title="Recent purchases" /><ul className="p-4 text-[12.5px]">{purchases.map((x: any) => <li key={x.id} className="flex justify-between py-1.5"><span>{x.poNumber} · {x.supplierName}</span><span className="flex items-center gap-2">{moneyShort(x.total)}<StatusBadge status={x.status} /></span></li>)}{!purchases.length && <li className="text-muted">None</li>}</ul></Card>
          <Card><CardHeader title="Recent expenses" /><ul className="p-4 text-[12.5px]">{expenses.map((x: any) => <li key={x.id} className="flex justify-between py-1.5"><span className="truncate pr-2">{x.description}</span><span className="flex shrink-0 items-center gap-2">{moneyShort(x.total)}<StatusBadge status={x.status} /></span></li>)}{!expenses.length && <li className="text-muted">None</li>}</ul></Card>
        </div>
      </div>
      <div className="space-y-4">
        <Card className="p-5"><h3 className="label mb-3">Client</h3>{client ? <KeyVal cols={1} items={[['Name', <Link key="c" to={`/app/clients/${client.id}`} className="text-accent-2 hover:underline">{client.name}</Link>], ['Contact', client.contactPerson], ['Phone', client.phone], ['Address', client.address]]} /> : <p className="text-muted">No client linked</p>}</Card>
        <Card className="p-5">
          <h3 className="label mb-3">Cost breakdown</h3>
          {Object.entries(f.costByCategory).map(([k, v]: any) => <div key={k} className="flex justify-between py-1 text-[12.5px]"><span className="text-muted">{humanize(k)}</span><span className="tabular-nums">{money(v)}</span></div>)}
          <div className="mt-2 flex justify-between border-t border-line pt-2 text-[13px] font-semibold"><span>Total recognised cost</span><span>{money(f.actualCost)}</span></div>
          <div className="mt-1 flex justify-between text-[12px] text-muted"><span>Committed (open POs)</span><span>{money(f.committedCost)}</span></div>
          <div className="flex justify-between text-[12px] text-muted"><span>Outstanding payables</span><span>{money(f.outstandingPayables)}</span></div>
        </Card>
        <Card className="p-5"><h3 className="label mb-3">Labour</h3><KeyVal items={[['Workers deployed', labour.workers], ['Man-days', labour.manDays]]} /></Card>
        <Card className="p-5"><h3 className="label mb-3">Top materials consumed</h3>{materials.map((m: any) => <div key={m.name} className="flex justify-between py-1 text-[12.5px]"><span className="truncate">{m.name}</span><span className="text-muted">{number(m.consumed)} {m.unit}</span></div>)}{!materials.length && <p className="text-muted">No consumption yet</p>}</Card>
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between"><h3 className="label">Variation orders</h3><Button size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setVo(true)}>Add</Button></div>
          {variations.map((v: any) => <div key={v.id} className="flex items-center justify-between py-1 text-[12.5px]"><span className="truncate">{v.voNumber} · {v.description}</span><span className={cn(v.status === 'CANCELLED' && 'line-through text-subtle')}>{money(v.amount)}</span></div>)}
          {!variations.length && <p className="text-[12.5px] text-muted">Variations adjust the revised contract value.</p>}
        </Card>
      </div>
      <AssignModal site={assign} onClose={() => setAssign(null)} onDone={reload} />
      <FormModal open={vo} onClose={() => setVo(false)} size="md" title="Approve variation order" fields={[{ name: 'description', label: 'Description', required: true, span: 2 }, { name: 'amount', label: 'Amount (negative for deductions)', type: 'number', required: true }, { name: 'voDate', label: 'Date', type: 'date' }]}
        onSubmit={async (v) => { await api.post(`/company/projects/${p.id}/variations`, v); toast.success('Variation approved'); reload(); }} />
    </div>
  );
}

function TasksTab({ project, sites, stages }: { project: any; sites: any[]; stages: any[] }) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const [siteId, setSiteId] = useState<string>('');
  const fields: FieldDef[] = [
    { name: 'title', label: 'Task title', required: true, span: 2 }, { name: 'siteId', label: 'Site', type: 'select', options: sites.map((s) => ({ value: s.id, label: s.name })) },
    { name: 'stageId', label: 'Construction stage', type: 'select', options: stages.map((s) => ({ value: s.id, label: s.name })) },
    { name: 'supervisorId', label: 'Assigned supervisor', type: 'select', options: (sites.find((s) => s.id === (edit?.siteId ?? siteId))?.supervisors ?? sites.flatMap((s) => s.supervisors)).map((u: any) => ({ value: u.id, label: u.name })), hint: 'Must be assigned to the selected site' },
    { name: 'priority', label: 'Priority', type: 'select', options: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], required: true },
    { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'dueDate', label: 'Due date', type: 'date' },
    { name: 'expectedQuantity', label: 'Expected quantity', type: 'number' }, { name: 'unit', label: 'Unit' },
    { name: 'status', label: 'Status', type: 'select', options: ['NOT_STARTED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED'], required: true }, { name: 'completionPct', label: 'Completion %', type: 'number' },
    { name: 'dependsOnId', label: 'Depends on', type: 'entity', endpoint: '/company/tasks', params: { projectId: project.id, pageSize: 200 }, optionLabel: (r) => r.title },
    { name: 'isMilestone', label: 'Milestone', type: 'switch', placeholder: 'Mark as milestone' }, { name: 'description', label: 'Description', type: 'textarea' },
  ];
  return (
    <>
      <DataTable id="project-tasks" endpoint="/company/tasks" params={{ projectId: project.id }} onRowClick={(r) => { setSiteId(r.siteId); setEdit(r); }}
        toolbar={<Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setEdit({ projectId: project.id, priority: 'MEDIUM', status: 'NOT_STARTED', completionPct: 0 })}>New task</Button>}
        columns={[
          { key: 'title', label: 'Task', sort: 'title', render: (r) => <div><div className="flex items-center gap-1.5 font-medium">{r.isMilestone && <Flag className="h-3.5 w-3.5 text-warn" />}{r.title}</div><div className="text-[11.5px] text-subtle">{r.stageName ?? '—'}</div></div> },
          { key: 'siteName', label: 'Site' }, { key: 'supervisorName', label: 'Supervisor' }, { key: 'priority', label: 'Priority', sort: 'priority', render: (r) => <StatusBadge status={r.priority} /> },
          { key: 'dueDate', label: 'Due', sort: 'dueDate', render: (r) => <span className={cn(r.dueDate && r.dueDate < new Date().toISOString().slice(0, 10) && r.status !== 'COMPLETED' && 'text-bad')}>{date(r.dueDate)}</span> },
          { key: 'completionPct', label: 'Progress', sort: 'completion', render: (r) => <div className="w-28"><Progress value={r.completionPct} /><div className="mt-1 text-[11px] text-subtle">{Math.round(r.completionPct)}%{r.expectedQuantity ? ` · ${number(r.completedQuantity)}/${number(r.expectedQuantity)} ${r.unit ?? ''}` : ''}</div></div> },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit task' : 'New task'} fields={fields} initial={edit ?? {}}
        onSubmit={async (v) => { const body = { ...v, projectId: project.id }; if (edit?.id) await api.put(`/company/tasks/${edit.id}`, body); else await api.post('/company/tasks', body); toast.success('Task saved'); qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company') }); }} />
    </>
  );
}

function TimelineTab({ projectId }: { projectId: string }) {
  const q = useGet<any>(`/company/projects/${projectId}/timeline`);
  const d = q.data;
  const range = useMemo(() => {
    if (!d) return null;
    const dates = [...d.tasks.flatMap((t: any) => [t.startDate, t.dueDate]), d.project.startDate, d.project.expectedEndDate].filter(Boolean).map((x: string) => new Date(x).getTime());
    if (!dates.length) return null;
    const min = Math.min(...dates), max = Math.max(...dates, Date.now());
    return { min, max, span: Math.max(max - min, 86400000) };
  }, [d]);
  if (!d) return <Skeleton className="h-64" />;
  if (!range || !d.tasks.length) return <Card className="p-2"><EmptyState title="No scheduled tasks" description="Add tasks with start and due dates to build the Gantt chart." /></Card>;
  const x = (t: string | number) => ((new Date(t).getTime() - range.min) / range.span) * 100;
  const months: Date[] = [];
  for (let dt = new Date(new Date(range.min).getFullYear(), new Date(range.min).getMonth(), 1); dt.getTime() <= range.max; dt = new Date(dt.getFullYear(), dt.getMonth() + 1, 1)) months.push(dt);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card className="overflow-hidden xl:col-span-2">
        <CardHeader title="Gantt chart" subtitle="Planned bars, progress fill, today marker · red = overdue" />
        <div className="overflow-x-auto p-4">
          <div className="min-w-[760px]">
            <div className="relative ml-[220px] h-6 border-b border-line text-[10.5px] text-subtle">
              {months.map((m) => <span key={m.toISOString()} className="absolute top-0 border-l border-line/70 pl-1" style={{ left: `${Math.max(0, x(m.getTime()))}%` }}>{m.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })}</span>)}
            </div>
            <div className="relative">
              <div className="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-accent" style={{ left: `calc(220px + (100% - 220px) * ${x(Date.now()) / 100})` }} />
              {d.tasks.map((t: any, i: number) => {
                const start = t.startDate ?? t.dueDate, end = t.dueDate ?? t.startDate;
                const overdue = t.dueDate && t.dueDate < today && t.status !== 'COMPLETED';
                return (
                  <div key={t.id} className="flex h-10 items-center border-b border-line/40 animate-fade-in" style={{ animationDelay: `${i * 25}ms` }}>
                    <div className="w-[220px] shrink-0 truncate pr-3 text-[12px]" title={t.title}>{t.isMilestone && '◆ '}{t.title}<div className="truncate text-[10.5px] text-subtle">{t.siteName ?? ''}{t.dependsOnTitle ? ` · after ${t.dependsOnTitle}` : ''}</div></div>
                    <div className="relative h-full flex-1">
                      {start && <div className={cn('absolute top-1/2 h-4 -translate-y-1/2 overflow-hidden rounded-md', overdue ? 'bg-bad/25' : 'bg-accent/20')} style={{ left: `${x(start)}%`, width: `${Math.max(x(end) - x(start), 0.8)}%` }}>
                        <div className={cn('h-full rounded-md', overdue ? 'bg-bad/70' : t.status === 'COMPLETED' ? 'bg-good/70' : 'gradient-accent')} style={{ width: `${t.completionPct}%` }} />
                      </div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Card>
      <div className="space-y-4">
        <Card><CardHeader title="Milestones" /><ul className="space-y-2 p-4">{d.milestones.map((m: any) => <li key={m.id} className="flex items-center justify-between text-[12.5px]"><span className="flex items-center gap-2"><Flag className="h-3.5 w-3.5 text-warn" />{m.name}</span><span className="flex items-center gap-2 text-subtle">{date(m.dueDate)} <StatusBadge status={m.status} /></span></li>)}{!d.milestones.length && <li className="text-muted">No milestones</li>}</ul></Card>
        <Card><CardHeader title="Delays reported" /><ul className="space-y-3 p-4">{d.delays.map((x: any) => <li key={x.id} className="rounded-xl border border-bad/25 bg-bad/5 p-3 text-[12.5px]"><div className="font-medium">{humanize(x.delayReason)} · {x.delayDays} day(s)</div><div className="text-muted">{x.description}</div><div className="mt-1 text-[11px] text-subtle">{x.taskTitle ?? 'General'} · {x.reportedBy} · {date(x.workDate)}</div></li>)}{!d.delays.length && <li className="text-muted">No delays reported 🎉</li>}</ul></Card>
      </div>
    </div>
  );
}

function BudgetTab({ project, f, reload }: { project: any; f: any; reload: () => void }) {
  const q = useGet<any>(`/company/projects/${project.id}/budget-vs-actual`);
  const [etc, setEtc] = useState<string>(project.estimatedCostToComplete ?? '');
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card className="xl:col-span-2"><CardHeader title="Budget vs actual by category" subtitle={`Budget source: ${humanize(f.budgetSource)}`} action={<Link to="/app/budgets" className="text-[12px] text-accent-2 hover:underline">Manage budgets</Link>} />
        <div className="p-4">{q.data ? <ColumnChart data={q.data.byCategory.map((r: any) => ({ ...r, category: humanize(r.category) }))} x="category" series={[{ key: 'budget', label: 'Budget' }, { key: 'actual', label: 'Actual' }]} /> : <Skeleton className="h-64" />}</div>
        {q.data && <DataTable bare id="bva" searchable={false} rows={q.data.byCategory} columns={[{ key: 'category', label: 'Category', render: (r) => humanize(r.category) }, { key: 'budget', label: 'Budget', align: 'right', render: (r) => money(r.budget) }, { key: 'actual', label: 'Actual', align: 'right', render: (r) => money(r.actual) }, { key: 'variance', label: 'Variance', align: 'right', render: (r) => <span className={r.variance > 0 ? 'text-bad' : 'text-good'}>{money(r.variance)}</span> }, { key: 'utilization', label: 'Used', align: 'right', render: (r) => pct(r.utilization, 0) }]} />}
      </Card>
      <div className="space-y-4">
        <Card className="p-5">
          <h3 className="label mb-3">Forecast</h3>
          <KeyVal cols={1} items={[['Approved budget', money(f.approvedBudget)], ['Original budget', money(f.originalBudget)], ['Actual cost to date', money(f.actualCost)], ['Committed (open POs)', money(f.committedCost)], ['Estimated cost to complete', money(f.estimatedCostToComplete)], ['Forecast final cost', <b key="f">{money(f.forecastFinalCost)}</b>], ['Budget variance', money(f.budgetVariance)], ['Forecast variance', <span key="v" className={f.forecastVariance > 0 ? 'text-bad' : 'text-good'}>{money(f.forecastVariance)}</span>]]} />
          {f.alertLevel && <Badge tone={f.overBudget ? 'bad' : 'warn'} className="mt-3">Budget alert: {f.alertLevel}% utilised</Badge>}
        </Card>
        <Card className="p-5">
          <h3 className="label mb-2">Estimated cost to complete</h3>
          <p className="mb-3 text-[12px] text-muted">Override the automatic estimate (max of remaining budget and committed cost).</p>
          <div className="flex gap-2"><Input type="number" value={etc} onChange={(e) => setEtc(e.target.value)} placeholder="Automatic" /><Button onClick={async () => { await api.patch(`/company/projects/${project.id}/forecast`, { estimatedCostToComplete: etc === '' ? null : Number(etc) }); toast.success('Forecast updated'); reload(); }}>Save</Button></div>
        </Card>
      </div>
    </div>
  );
}

function MilestonesTab({ project, reload }: { project: any; reload: () => void }) {
  const q = useGet<any>('/company/milestones', { projectId: project.id });
  const qc = useQueryClient();
  const [plan, setPlan] = useState<any[] | null>(null);
  const [reason, setReason] = useState('');
  const total = (plan ?? []).reduce((s, m) => s + Number(m.percentage || 0), 0);
  const invoice = async (m: any) => {
    if (!project.clientId) return toast.error('Link a client to the project first');
    try { await api.post('/company/invoices', { clientId: project.clientId, projectId: project.id, milestoneId: m.id, invoiceDate: new Date().toISOString().slice(0, 10), discountAmount: 0, issue: true, items: [{ description: `Milestone: ${m.name} (${Number(m.percentage)}%)`, quantity: 1, unitPrice: Number(m.amount), taxPct: 18 }] }); toast.success('Milestone invoiced'); qc.invalidateQueries(); }
    catch (e: any) { toast.error(e.message); }
  };
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <CardHeader title="Payment milestones" subtitle="Values calculated from the revised contract amount" action={<Button size="sm" onClick={() => setPlan((q.data?.milestones ?? []).map((m: any) => ({ id: m.status !== 'PENDING' ? m.id : null, locked: m.status !== 'PENDING', name: m.name, percentage: Number(m.percentage), dueDate: m.dueDate })))}>{q.data?.milestones.length ? 'Revise plan' : 'Configure milestones'}</Button>} />
        <DataTable bare id="milestones" searchable={false} rows={q.data?.milestones ?? []} loading={q.isLoading} columns={[
          { key: 'sequence', label: '#' }, { key: 'name', label: 'Milestone' }, { key: 'percentage', label: 'Share', align: 'right', render: (r) => `${Number(r.percentage)}%` }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) },
          { key: 'dueDate', label: 'Due', render: (r) => date(r.dueDate) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'act', label: '', render: (r) => r.status === 'PENDING' ? <Button size="sm" variant="ghost" icon={<FileText className="h-3.5 w-3.5" />} onClick={() => invoice(r)}>Invoice</Button> : r.invoiceId ? <Link to={`/app/invoices/${r.invoiceId}`} className="text-[12px] text-accent-2">View invoice</Link> : null },
        ]} />
      </Card>
      <Card className="p-5"><h3 className="label mb-3">Revision history</h3>{(q.data?.revisions ?? []).map((r: any) => <div key={r.revision} className="py-1.5 text-[12.5px]"><b>Revision {r.revision}</b> · {r.reason ?? '—'}<div className="text-[11px] text-subtle">{r.createdByName} · {dateTime(r.createdAt)}</div></div>)}</Card>
      <Modal open={!!plan} onClose={() => setPlan(null)} size="lg" title="Milestone plan" description="Invoiced or paid milestones are locked. Percentages must total 100%."
        footer={<><span className={cn('mr-auto text-[13px]', Math.abs(total - 100) < 0.001 ? 'text-good' : 'text-bad')}>Total {total}%</span><Button variant="ghost" onClick={() => setPlan(null)}>Cancel</Button>
          <Button variant="primary" disabled={Math.abs(total - 100) > 0.001} onClick={async () => { try { await api.put('/company/milestones', { projectId: project.id, reason, milestones: plan!.map((m) => ({ id: m.id, name: m.name, percentage: Number(m.percentage), dueDate: m.dueDate || null })) }); toast.success('Milestones saved'); setPlan(null); qc.invalidateQueries(); reload(); } catch (e: any) { toast.error(e.message); } }}>Save plan</Button></>}>
        <div className="space-y-2">
          {(plan ?? []).map((m, i) => (
            <div key={i} className="grid grid-cols-[1fr_90px_150px_36px] items-center gap-2">
              <Input value={m.name} disabled={m.locked} onChange={(e) => setPlan(plan!.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Milestone name" />
              <Input type="number" value={m.percentage} disabled={m.locked} onChange={(e) => setPlan(plan!.map((x, j) => (j === i ? { ...x, percentage: e.target.value } : x)))} />
              <Input type="date" value={m.dueDate ?? ''} disabled={m.locked} onChange={(e) => setPlan(plan!.map((x, j) => (j === i ? { ...x, dueDate: e.target.value } : x)))} />
              {m.locked ? <Lock className="mx-auto h-4 w-4 text-subtle" /> : <Button size="icon" variant="ghost" onClick={() => setPlan(plan!.filter((_, j) => j !== i))}><XCircle className="h-4 w-4" /></Button>}
            </div>
          ))}
          <div className="flex gap-2 pt-2">
            <Button size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setPlan([...(plan ?? []), { name: '', percentage: 0 }])}>Add milestone</Button>
            {!plan?.length && <Button size="sm" onClick={() => setPlan([['Booking', 10], ['Foundation', 20], ['Structure', 30], ['Roofing', 20], ['Handover', 20]].map(([name, percentage]) => ({ name, percentage })))}>Use standard 10/20/30/20/20</Button>}
          </div>
          <Input className="mt-3" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for revision (recorded)" />
        </div>
      </Modal>
    </div>
  );
}

export function DocumentsTab({ projectId, siteId }: { projectId?: string; siteId?: string }) {
  const qc = useQueryClient();
  const q = useGet<any>('/company/documents', { projectId, siteId, pageSize: 60 });
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="p-5"><h3 className="label mb-3">Upload</h3><FileDrop endpoint="/company/documents" accept="image/*,application/pdf,.xlsx,.xls,.docx,.doc,.dwg,.dxf,.csv" meta={{ entityType: siteId ? 'SITE' : 'PROJECT', entityId: siteId ?? projectId, projectId, siteId, kind: 'DOCUMENT' }} onUploaded={() => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/documents') })} /></Card>
      <Card className="lg:col-span-2"><CardHeader title="Documents & photos" />
        <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {(q.data?.items ?? []).map((d: any) => (
            <a key={d.id} href={d.url} target="_blank" rel="noreferrer" className="card card-hover overflow-hidden">
              {d.mimeType.startsWith('image/') ? <img src={d.url} alt={d.title} loading="lazy" className="h-32 w-full object-cover" /> : <div className="grid h-32 place-items-center bg-elevated"><FileText className="h-8 w-8 text-muted" /></div>}
              <div className="p-3"><div className="truncate text-[12.5px] font-medium">{d.title}</div><div className="text-[11px] text-subtle">{humanize(d.kind)} · {d.uploadedByName} · {ago(d.createdAt)}{d.version > 1 ? ` · v${d.version}` : ''}</div></div>
            </a>
          ))}
          {q.data && !q.data.items.length && <div className="col-span-full"><EmptyState title="No documents yet" /></div>}
        </div>
      </Card>
    </div>
  );
}

function ActivityTab({ data }: { data: any }) {
  return (
    <Card className="p-5"><ol className="relative space-y-4 border-l border-line pl-5">
      {data.activity.map((a: any, i: number) => <li key={i} className="relative animate-fade-up" style={{ animationDelay: `${i * 20}ms` }}><span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full bg-accent ring-4 ring-card" /><div className="text-[13px] font-medium">{humanize(a.action)}</div><div className="text-[11.5px] text-subtle">{a.actorName ?? 'System'} · {dateTime(a.createdAt)}</div></li>)}
      {!data.activity.length && <li className="text-muted">No activity yet</li>}
    </ol></Card>
  );
}

function ClosureTab({ project, reload }: { project: any; reload: () => void }) {
  const q = useGet<any>(`/company/projects/${project.id}/closure-check`);
  const confirm = useConfirm();
  const closed = ['COMPLETED', 'ARCHIVED'].includes(project.status);
  const close = async () => {
    const failing = (q.data?.checks ?? []).filter((c: any) => !c.ok);
    const r = await confirm({ title: 'Close this project?', description: failing.length ? `${failing.length} check(s) are not satisfied. Closing will acknowledge them and snapshot the final financials.` : 'All checks passed. Final financials will be snapshotted and the project marked completed.', tone: failing.length ? 'danger' : 'primary', confirmLabel: 'Close project', requireReason: true, reasonLabel: 'Closure notes' });
    if (!r.ok) return;
    try { await api.post(`/company/projects/${project.id}/close`, { confirm: true, notes: r.reason, acknowledgeWarnings: failing.length > 0 }); toast.success('Project closed'); reload(); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2"><CardHeader title="Closure checklist" subtitle="Verify before closing — historical records are preserved" />
        <ul className="divide-y divide-line px-5 pb-2">
          {(q.data?.checks ?? []).map((c: any) => <li key={c.key} className="flex items-center gap-3 py-3">{c.ok ? <CheckCircle2 className="h-5 w-5 text-good" /> : <XCircle className="h-5 w-5 text-warn" />}<div className="flex-1"><div className="text-[13px] font-medium">{c.label}</div><div className="text-[12px] text-muted">{c.detail}</div></div></li>)}
          {!q.data && <Skeleton className="my-4 h-40" />}
        </ul>
      </Card>
      <Card className="p-5">
        <h3 className="label mb-3">Final position</h3>
        {q.data && <KeyVal cols={1} items={[['Final project cost', money(q.data.financials.actualCost)], ['Recognised revenue', money(q.data.financials.recognizedRevenue)], ['Profit', money(q.data.financials.profit)], ['Margin', pct(q.data.financials.profitMargin)]]} />}
        <div className="mt-5 flex flex-col gap-2">
          {!closed && <Button variant="primary" onClick={close} icon={<CheckCircle2 className="h-4 w-4" />}>Close project</Button>}
          {project.status === 'COMPLETED' && <Button icon={<Archive className="h-4 w-4" />} onClick={async () => { await api.post(`/company/projects/${project.id}/archive`); toast.success('Archived'); reload(); }}>Archive project</Button>}
          {closed && <p className="text-[12px] text-muted">Closed {dateTime(project.closedAt)}{project.closureNotes ? ` — ${project.closureNotes}` : ''}</p>}
        </div>
      </Card>
    </div>
  );
}
