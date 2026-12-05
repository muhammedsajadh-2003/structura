import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ClipboardList, Eye, Printer, TrendingUp, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ago, date, dateTime, humanize } from '@/lib/format';
import { printElement } from '@/lib/print';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, KeyVal, Select, Skeleton, StatusBadge, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { Drawer } from '@/components/ui/overlay';
import { EntitySelect } from '@/components/forms/Form';

type Tab = 'reports' | 'issues' | 'progress';
export function OperationsPage() {
  const [sp] = useSearchParams();
  const [tab, setTab] = useState<Tab>((sp.get('tab') as Tab) ?? 'reports');
  return (
    <>
      <PageHeader title="Site operations" subtitle="Daily site reports, issues, progress and delays from your supervisors" />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'reports', label: <span className="flex items-center gap-1.5"><ClipboardList className="h-3.5 w-3.5" />Daily reports</span> }, { value: 'issues', label: <span className="flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />Site issues</span> }, { value: 'progress', label: <span className="flex items-center gap-1.5"><TrendingUp className="h-3.5 w-3.5" />Progress & delays</span> }]} />
      {tab === 'reports' && <ReportsTab />}
      {tab === 'issues' && <IssuesTab />}
      {tab === 'progress' && <ProgressTab />}
    </>
  );
}

function ReportsTab() {
  const [status, setStatus] = useState('');
  const [siteId, setSiteId] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <DataTable id="dsr" endpoint="/company/daily-reports" params={{ status, siteId }} onRowClick={(r) => setOpen(r.id)}
        toolbar={<>
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['SUBMITTED', 'REVIEWED', 'APPROVED', 'CORRECTION_REQUESTED']} />
          <EntitySelect className="w-auto" endpoint="/company/sites" value={siteId} onChange={setSiteId} placeholder="All sites" />
        </>}
        columns={[
          { key: 'reportNumber', label: 'Report' }, { key: 'reportDate', label: 'Date', sort: 'date', render: (r) => date(r.reportDate) },
          { key: 'siteName', label: 'Site', render: (r) => <div><div>{r.siteName}</div><div className="text-[11px] text-subtle">{r.projectName}</div></div> },
          { key: 'supervisorName', label: 'Supervisor' }, { key: 'workersPresent', label: 'Workers', align: 'right', render: (r) => `${r.workersPresent} / ${r.workersPresent + r.workersAbsent}` },
          { key: 'photos', label: 'Photos', align: 'right' }, { key: 'version', label: 'Ver.', align: 'right' }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'submittedAt', label: 'Submitted', sort: 'submitted', render: (r) => ago(r.submittedAt) },
        ]} />
      <ReportDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function ReportDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/daily-reports/${id}` : null);
  const photos = useGet<any>(id ? '/company/documents' : null, { entityType: 'DAILY_REPORT', entityId: id });
  const qc = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState('');
  const r = q.data?.report;
  const review = async (action: string) => {
    await api.post(`/company/daily-reports/${id}/review`, { action, notes: notes || undefined });
    toast.success('Report updated'); setNotes('');
    qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/daily-reports') });
  };
  const block = (label: string, v?: string) => v ? <div><h4 className="label mb-1">{label}</h4><p className="whitespace-pre-line text-[13px]">{v}</p></div> : null;
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-3xl" title={r ? `${r.reportNumber} · ${r.siteName}` : 'Daily site report'} subtitle={r && <span className="flex items-center gap-2">{date(r.reportDate)} · {r.supervisorName} · v{r.version} <StatusBadge status={r.status} /></span>}
      footer={r && <div className="flex w-full flex-col gap-2">
        {['SUBMITTED', 'REVIEWED'].includes(r.status) && <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Review notes (sent back with correction requests)" className="min-h-[60px]" />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button icon={<Printer className="h-4 w-4" />} onClick={() => printElement(ref.current, `${r.reportNumber}`)}>Print / PDF</Button>
          {['SUBMITTED', 'REVIEWED'].includes(r.status) && <>
            {r.status === 'SUBMITTED' && <Button icon={<Eye className="h-4 w-4" />} onClick={() => review('MARK_REVIEWED')}>Mark reviewed</Button>}
            <Button icon={<Undo2 className="h-4 w-4" />} onClick={() => review('REQUEST_CORRECTION')}>Request correction</Button>
            <Button variant="primary" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => review('APPROVE')}>Approve</Button>
          </>}
        </div>
      </div>}>
      {!r ? <Skeleton className="h-64" /> : (
        <div ref={ref} className="space-y-5">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div><div className="text-lg font-semibold">{q.data.company?.name}</div><div className="text-[12px] text-muted">Daily Site Progress Report</div></div>
            <div className="text-right text-[12px] text-muted"><div>{r.reportNumber}</div><div>{date(r.reportDate)}</div></div>
          </div>
          <KeyVal cols={4} items={[['Project', r.projectName], ['Site', r.siteName], ['Supervisor', r.supervisorName], ['Weather', r.weather], ['Working hours', r.workingHours], ['Workers present', r.workersPresent], ['Workers absent', r.workersAbsent], ['Stages', r.stages]]} />
          {block('Work performed', r.workPerformed)}{block('Work completed', r.workCompleted)}{block('Quantity completed', r.quantityCompleted)}
          <div className="grid gap-4 sm:grid-cols-2">{block('Materials consumed', r.materialsConsumed)}{block('Materials received', r.materialsReceived)}{block('Equipment used', r.equipmentUsed)}{block('Safety observations', r.safetyObservations)}</div>
          {block('Site issues', r.issues)}{block('Delays', r.delays)}{block("Next day's plan", r.nextDayPlan)}{block('General remarks', r.remarks)}
          {r.reviewNotes && <div className="rounded-xl border border-warn/30 bg-warn/5 p-3 text-[12.5px]"><b>Review notes:</b> {r.reviewNotes} <span className="text-subtle">· {r.reviewedByName} {dateTime(r.reviewedAt)}</span></div>}
          {(photos.data?.items ?? []).length > 0 && <div><h4 className="label mb-2">Photographs</h4><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{photos.data.items.map((p: any) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt={p.title} className="h-32 w-full rounded-xl object-cover" /></a>)}</div></div>}
          {q.data.versions.length > 1 && <div className="no-print"><h4 className="label mb-1">Submission history</h4>{q.data.versions.map((v: any) => <div key={v.version} className="text-[12px] text-muted">v{v.version} · {v.submittedBy} · {dateTime(v.createdAt)}</div>)}</div>}
        </div>
      )}
    </Drawer>
  );
}

function IssuesTab() {
  const [status, setStatus] = useState('OPEN_ALL');
  const [priority, setPriority] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <DataTable id="issues" endpoint="/company/issues" params={{ status, priority }} onRowClick={(r) => setOpen(r.id)}
        toolbar={<>
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All" options={[{ value: 'OPEN_ALL', label: 'All unresolved' }, ...['OPEN', 'UNDER_REVIEW', 'ACTION_REQUIRED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].map((s) => ({ value: s, label: humanize(s) }))]} />
          <Select className="w-auto" value={priority} onChange={(e) => setPriority(e.target.value)} placeholder="Any priority" options={['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']} />
        </>}
        columns={[
          { key: 'issueNumber', label: 'Issue' }, { key: 'title', label: 'Title', render: (r) => <div><div className="font-medium">{r.title}</div><div className="text-[11px] text-subtle">{humanize(r.category)}</div></div> },
          { key: 'siteName', label: 'Site' }, { key: 'priority', label: 'Priority', sort: 'priority', render: (r) => <StatusBadge status={r.priority} /> }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'reportedByName', label: 'Reported by' }, { key: 'createdAt', label: 'Reported', sort: 'createdAt', render: (r) => ago(r.createdAt) },
        ]} />
      <IssueDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function IssueDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/company/issues/${id}` : null);
  const photos = useGet<any>(id ? '/company/documents' : null, { entityType: 'ISSUE', entityId: id });
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [notes, setNotes] = useState('');
  const i = q.data?.issue;
  return (
    <Drawer open={!!id} onClose={onClose} title={i ? `${i.issueNumber} · ${i.title}` : 'Issue'} subtitle={i && <span className="flex items-center gap-2">{i.siteName} · {humanize(i.category)} <StatusBadge status={i.priority} /> <StatusBadge status={i.status} /></span>}
      footer={i && <div className="flex w-full flex-col gap-2">
        <div className="grid gap-2 sm:grid-cols-[200px_1fr]"><Select value={status} onChange={(e) => setStatus(e.target.value)} placeholder="New status" options={['OPEN', 'UNDER_REVIEW', 'ACTION_REQUIRED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']} /><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Resolution notes / action taken" className="min-h-[40px]" /></div>
        <Button variant="primary" className="self-end" disabled={!status} onClick={async () => { await api.patch(`/company/issues/${id}`, { status, resolutionNotes: notes || undefined }); toast.success('Issue updated'); setStatus(''); setNotes(''); qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/issues') }); }}>Update issue</Button>
      </div>}>
      {!i ? <Skeleton className="h-40" /> : (
        <div className="space-y-4">
          <p className="whitespace-pre-line">{i.description}</p>
          {i.requiredAction && <div className="rounded-xl bg-elevated p-3 text-[12.5px]"><b>Required action:</b> {i.requiredAction}</div>}
          {(photos.data?.items ?? []).length > 0 && <div className="grid grid-cols-3 gap-2">{photos.data.items.map((p: any) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="" className="h-24 w-full rounded-xl object-cover" /></a>)}</div>}
          <ol className="relative space-y-3 border-l border-line pl-5">{q.data.events.map((e: any) => <li key={e.id} className="relative"><span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full bg-accent ring-4 ring-card" /><div className="text-[12.5px]"><StatusBadge status={e.status} /> <span className="text-subtle">{e.actorName} · {dateTime(e.createdAt)}</span></div>{e.notes && <p className="text-[12.5px] text-muted">{e.notes}</p>}</li>)}</ol>
        </div>
      )}
    </Drawer>
  );
}

function ProgressTab() {
  const [delays, setDelays] = useState(false);
  return (
    <DataTable id="progress" endpoint="/company/progress" params={{ delays: delays ? 1 : undefined }}
      toolbar={<Tabs value={delays ? 'd' : 'a'} onChange={(v) => setDelays(v === 'd')} tabs={[{ value: 'a', label: 'All updates' }, { value: 'd', label: 'Delays only' }]} />}
      columns={[
        { key: 'workDate', label: 'Date', sort: 'date', render: (r) => date(r.workDate) }, { key: 'siteName', label: 'Site' }, { key: 'taskTitle', label: 'Task' },
        { key: 'description', label: 'Work', className: 'max-w-sm', render: (r) => <div className="line-clamp-2">{r.isDelay && <Badge tone="bad" className="mr-1.5">Delay · {humanize(r.delayReason)} · {r.delayDays}d</Badge>}{r.description}</div> },
        { key: 'quantityCompleted', label: 'Qty', align: 'right', render: (r) => (r.quantityCompleted ? `${Number(r.quantityCompleted)} ${r.unit ?? ''}` : '—') },
        { key: 'completionPct', label: 'Progress', align: 'right', render: (r) => (r.completionPct !== null ? `${r.previousPct !== null ? `${Number(r.previousPct)}% → ` : ''}${Number(r.completionPct)}%` : '—') },
        { key: 'photos', label: 'Photos', align: 'right' }, { key: 'recordedBy', label: 'By' },
      ]} />
  );
}

