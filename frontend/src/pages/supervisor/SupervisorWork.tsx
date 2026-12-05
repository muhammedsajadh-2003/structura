import { useState } from 'react';
import { Camera, Clock, History, Plus } from 'lucide-react';
import { ago, date, humanize, todayIso } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, Field, Input, Progress, Select, Skeleton, StatusBadge, Switch, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { Drawer, Modal } from '@/components/ui/overlay';
import { EntitySelect } from '@/components/forms/Form';
import { FileDrop } from '@/components/forms/Uploads';
import { AttendanceGrid } from '../company/Labour';
import { List, Row, SiteSelect, n, useDraft, useSubmit } from './ui';

const TASK_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED'];
const DELAY_REASONS = ['MATERIAL_SHORTAGE', 'LABOUR_SHORTAGE', 'WEATHER', 'EQUIPMENT_FAILURE', 'DESIGN_CHANGES', 'SITE_ACCESS', 'OTHER'];

// ───────────── Tasks ─────────────
export function SupTasksPage() {
  const [status, setStatus] = useState<'OPEN' | 'COMPLETED' | 'BLOCKED'>('OPEN');
  const [siteId, setSiteId] = useState('');
  const q = useGet<any[]>('/supervisor/tasks', { status, siteId });
  const [open, setOpen] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="My tasks" subtitle="Tasks assigned to you or your sites" />
      <div className="mb-3 flex flex-wrap gap-2"><Tabs value={status} onChange={setStatus} tabs={[{ value: 'OPEN', label: 'Open' }, { value: 'BLOCKED', label: 'Blocked' }, { value: 'COMPLETED', label: 'Completed' }]} /><SiteSelect allowAll value={siteId} onChange={setSiteId} className="h-9 w-auto min-w-[200px] text-[13px]" /></div>
      <List loading={q.isLoading} empty={q.data?.length === 0}>
        {(q.data ?? []).map((t) => {
          const overdue = t.status !== 'COMPLETED' && t.dueDate && t.dueDate < todayIso();
          return (
            <Row key={t.id} onClick={() => setOpen(t)} accent={t.status === 'BLOCKED' ? 'bad' : overdue ? 'warn' : undefined} title={t.title}
              meta={<>{t.siteName}{t.stageName ? ` · ${t.stageName}` : ''} · due <span className={overdue ? 'font-medium text-warn' : ''}>{date(t.dueDate)}</span></>}
              right={<StatusBadge status={t.status} />}>
              <div className="mt-2.5 flex items-center gap-2"><Progress value={t.completionPct} tone={t.status === 'COMPLETED' ? 'good' : 'accent'} /><span className="w-10 text-right text-[11.5px] text-muted">{Math.round(t.completionPct)}%</span></div>
            </Row>
          );
        })}
      </List>
      <TaskDrawer task={open} onClose={() => setOpen(null)} />
    </>
  );
}

function TaskDrawer({ task, onClose }: { task: any | null; onClose: () => void }) {
  const q = useGet<any>(task ? `/supervisor/tasks/${task.id}` : null);
  const submit = useSubmit();
  const [form, setForm] = useState<{ status: string; pct: number; note: string } | null>(null);
  const f = form ?? (task ? { status: task.status, pct: Number(task.completionPct), note: '' } : null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!f) return;
    setBusy(true);
    const ok = await submit('POST', `/supervisor/tasks/${task.id}/progress`, { status: f.status, completionPct: f.status === 'COMPLETED' ? 100 : f.pct, note: f.note || undefined }, `Task update · ${task.title}`, 'Task updated');
    setBusy(false); if (ok) { setForm(null); onClose(); }
  };
  return (
    <Drawer open={!!task} onClose={() => { setForm(null); onClose(); }} title={task?.title ?? ''} subtitle={task && `${task.siteName} · ${task.projectName}`}
      footer={task && task.status !== 'COMPLETED' && <Button variant="primary" className="w-full sm:w-auto" loading={busy} onClick={save}>Save update</Button>}>
      {task && f && (
        <div className="space-y-5">
          {task.description && <p className="text-[13.5px] text-muted whitespace-pre-wrap">{task.description}</p>}
          <div className="grid grid-cols-3 gap-2 text-center">
            {[['Start', date(task.startDate)], ['Due', date(task.dueDate)], ['Priority', humanize(task.priority)]].map(([l, v]) => <div key={l} className="rounded-xl bg-elevated py-2.5"><div className="text-[13px] font-medium">{v}</div><div className="text-[11px] text-subtle">{l}</div></div>)}
          </div>
          {task.expectedQuantity && <p className="text-[12.5px] text-muted">Quantity: {n(task.completedQuantity)} / {n(task.expectedQuantity)} {task.unit}</p>}
          {task.status !== 'COMPLETED' && (
            <Card className="space-y-4 p-4" reveal={false}>
              <div className="grid grid-cols-2 gap-2">
                {TASK_STATUSES.map((s) => <button key={s} type="button" onClick={() => setForm({ ...f, status: s, pct: s === 'COMPLETED' ? 100 : f.pct })} className={`rounded-xl border px-3 py-3 text-[13px] font-medium transition ${f.status === s ? 'border-accent bg-accent/12 text-fg' : 'border-line text-muted hover:bg-elevated'}`}>{humanize(s)}</button>)}
              </div>
              <Field label={`Completion · ${f.status === 'COMPLETED' ? 100 : f.pct}%`}><input type="range" min={0} max={100} step={5} value={f.status === 'COMPLETED' ? 100 : f.pct} disabled={f.status === 'COMPLETED'} onChange={(e) => setForm({ ...f, pct: Number(e.target.value) })} className="w-full accent-[rgb(var(--accent))]" /></Field>
              <Field label="Note"><Textarea value={f.note} onChange={(e) => setForm({ ...f, note: e.target.value })} placeholder={f.status === 'BLOCKED' ? 'What is blocking this task?' : 'What was done?'} /></Field>
            </Card>
          )}
          <div><h4 className="label mb-2 flex items-center gap-1.5"><History className="h-3.5 w-3.5" />History</h4>
            {!q.data ? <Skeleton className="h-20" /> : q.data.history.length ? q.data.history.map((h: any) => <div key={h.id} className="border-l-2 border-line py-1.5 pl-3 text-[12.5px]"><div>{h.description}</div><div className="text-subtle">{h.recordedBy} · {ago(h.createdAt)}{h.completionPct !== null ? ` · ${Math.round(h.completionPct)}%` : ''}</div></div>) : <p className="text-[12.5px] text-muted">No updates yet.</p>}
          </div>
        </div>
      )}
    </Drawer>
  );
}

// ───────────── Work progress ─────────────
const PROGRESS_INIT = { siteId: '', taskId: '', stageId: '', workDate: todayIso(), description: '', quantityCompleted: '', unit: '', completionPct: '', startTime: '', endTime: '', workersInvolved: '', remarks: '', hasDelay: false, delayReason: 'MATERIAL_SHORTAGE', expectedDays: '1', requiredAction: '' };

export function SupProgressPage() {
  const q = useGet<any[]>('/supervisor/progress');
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Work progress" subtitle="Daily progress updates with photos — records are permanent once submitted" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>Log progress</Button>} />
      <List loading={q.isLoading} empty={q.data?.length === 0}>
        {(q.data ?? []).map((u) => (
          <Row key={u.id} accent={u.delayReason ? 'warn' : undefined} title={u.taskTitle ?? u.description} meta={<>{u.siteName} · {date(u.workDate)}{u.workersInvolved ? ` · ${u.workersInvolved} workers` : ''}{u.photos ? ` · ${u.photos} photo(s)` : ''}</>}
            right={u.completionPct !== null && <span className="text-[13px] font-semibold">{Math.round(u.completionPct)}%</span>}>
            {u.taskTitle && <p className="mt-1.5 text-[12.5px] text-muted">{u.description}</p>}
            {u.delayReason && <Badge tone="warn" className="mt-2">Delay: {humanize(u.delayReason)} · {u.delayDays} day(s)</Badge>}
          </Row>
        ))}
      </List>
      <ProgressForm open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function ProgressForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const d = useDraft('progress', PROGRESS_INIT);
  const v = d.value;
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [k, setK] = useState(0);
  const submit = useSubmit();
  const save = async () => {
    if (!v.siteId || v.description.trim().length < 2) return;
    setBusy(true);
    const ok = await submit('POST', '/supervisor/progress', {
      siteId: v.siteId, taskId: v.taskId || null, stageId: v.stageId || null, workDate: v.workDate, description: v.description.trim(), quantityCompleted: v.quantityCompleted === '' ? null : Number(v.quantityCompleted),
      unit: v.unit || null, completionPct: v.completionPct === '' ? null : Number(v.completionPct), startTime: v.startTime || null, endTime: v.endTime || null,
      workersInvolved: v.workersInvolved === '' ? null : Number(v.workersInvolved), remarks: v.remarks || null, photoIds,
      delay: v.hasDelay ? { reason: v.delayReason, expectedDays: Number(v.expectedDays || 0), requiredAction: v.requiredAction || null } : null,
    }, 'Progress update', 'Progress recorded');
    setBusy(false);
    if (ok) { d.clear({ ...PROGRESS_INIT, siteId: v.siteId }); setPhotoIds([]); setK((x) => x + 1); onClose(); }
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Log work progress" description={d.hasDraft ? 'Draft restored from this device.' : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={busy} disabled={!v.siteId || v.description.trim().length < 2} onClick={save}>Submit update</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site" required><SiteSelect value={v.siteId} onChange={(id) => d.setValue((s) => ({ ...s, siteId: id, taskId: '', stageId: '' }))} /></Field>
        <Field label="Date" required><Input type="date" className="h-11" max={todayIso()} value={v.workDate} onChange={(e) => d.set('workDate', e.target.value)} /></Field>
        <Field label="Task (optional)"><EntitySelect className="h-11" endpoint="/supervisor/tasks" params={{ siteId: v.siteId, status: 'OPEN' }} disabled={!v.siteId} optionLabel={(t) => t.title} value={v.taskId} onChange={(id) => d.set('taskId', id)} placeholder="General site work" /></Field>
        <Field label="Construction stage"><EntitySelect className="h-11" endpoint={v.siteId ? `/supervisor/sites/${v.siteId}/stages` : '/supervisor/sites'} disabled={!v.siteId} value={v.stageId} onChange={(id) => d.set('stageId', id)} placeholder="—" /></Field>
        <Field label="Work completed" required className="sm:col-span-2"><Textarea value={v.description} onChange={(e) => d.set('description', e.target.value)} placeholder="e.g. Slab shuttering completed for 2nd floor, east wing" /></Field>
        <div className="grid grid-cols-2 gap-2"><Field label="Quantity"><Input type="number" inputMode="decimal" className="h-11" value={v.quantityCompleted} onChange={(e) => d.set('quantityCompleted', e.target.value)} /></Field><Field label="Unit"><Input className="h-11" value={v.unit} onChange={(e) => d.set('unit', e.target.value)} placeholder="sqm, m³…" /></Field></div>
        <Field label="Task completion %"><Input type="number" inputMode="numeric" min={0} max={100} className="h-11" value={v.completionPct} onChange={(e) => d.set('completionPct', e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-2"><Field label="Start"><Input type="time" className="h-11" value={v.startTime} onChange={(e) => d.set('startTime', e.target.value)} /></Field><Field label="End"><Input type="time" className="h-11" value={v.endTime} onChange={(e) => d.set('endTime', e.target.value)} /></Field></div>
        <Field label="Workers involved"><Input type="number" inputMode="numeric" className="h-11" value={v.workersInvolved} onChange={(e) => d.set('workersInvolved', e.target.value)} /></Field>
        <Field label="Remarks" className="sm:col-span-2"><Textarea value={v.remarks} onChange={(e) => d.set('remarks', e.target.value)} /></Field>
        <div className="sm:col-span-2"><Switch checked={v.hasDelay} onChange={(x) => d.set('hasDelay', x)} label="Report a delay" /></div>
        {v.hasDelay && <>
          <Field label="Delay reason"><Select className="h-11" value={v.delayReason} onChange={(e) => d.set('delayReason', e.target.value)} options={DELAY_REASONS} /></Field>
          <Field label="Expected delay (days)"><Input type="number" className="h-11" value={v.expectedDays} onChange={(e) => d.set('expectedDays', e.target.value)} /></Field>
          <Field label="Action required" className="sm:col-span-2"><Textarea value={v.requiredAction} onChange={(e) => d.set('requiredAction', e.target.value)} /></Field>
        </>}
        <div className="sm:col-span-2">
          <div className="label mb-1.5 flex items-center gap-1.5"><Camera className="h-3.5 w-3.5" />Photos</div>
          {v.siteId ? <FileDrop key={k} photos compact endpoint="/supervisor/documents" accept="image/*" meta={{ entityType: 'PROGRESS', siteId: v.siteId, kind: 'PHOTO' }} onUploaded={(docs) => setPhotoIds((p) => [...p, ...docs.map((x) => x.id)])} />
            : <p className="text-[12px] text-muted">Select a site to attach photos. (Photos need a connection; the update itself can be saved offline.)</p>}
        </div>
      </div>
    </Modal>
  );
}

// ───────────── Attendance ─────────────
export function SupAttendancePage() {
  const [tab, setTab] = useState<'mark' | 'history' | 'correction'>('mark');
  const history = useGet<any[]>(tab === 'history' ? '/supervisor/attendance/history' : null);
  return (
    <>
      <PageHeader title="Worker attendance" subtitle="Mark daily attendance for your sites. Submitted sheets are locked — use a correction request to change them." />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'mark', label: 'Mark attendance' }, { value: 'history', label: 'History' }, { value: 'correction', label: 'Request correction' }]} />
      {tab === 'mark' && <AttendanceGrid supervisor endpointBase="/supervisor/attendance" saveEndpoint="/supervisor/attendance" siteEndpoint="/supervisor/sites" />}
      {tab === 'history' && (
        <List loading={history.isLoading} empty={history.data?.length === 0}>
          {(history.data ?? []).map((h) => <Row key={h.id} title={`${h.siteName} · ${date(h.workDate)}`} meta={<><span className="text-good">{h.present} present</span> · <span className="text-warn">{h.absent} absent</span></>} right={<StatusBadge status={h.status} />} />)}
        </List>
      )}
      {tab === 'correction' && <CorrectionForm />}
    </>
  );
}

function CorrectionForm() {
  const [siteId, setSiteId] = useState('');
  const [day, setDay] = useState(todayIso());
  const q = useGet<any>(siteId ? '/supervisor/attendance' : null, { siteId, date: day });
  const [sel, setSel] = useState<any | null>(null);
  const [form, setForm] = useState({ newStatus: 'PRESENT', newOvertimeHours: '0', reason: '' });
  const [busy, setBusy] = useState(false);
  const submit = useSubmit();
  const marked = (q.data?.workers ?? []).filter((w: any) => w.attendanceId);
  const send = async () => {
    setBusy(true);
    const ok = await submit('POST', '/supervisor/attendance/corrections', { attendanceId: sel.attendanceId, newStatus: form.newStatus, newOvertimeHours: Number(form.newOvertimeHours || 0), reason: form.reason }, `Attendance correction · ${sel.name}`, 'Correction sent to the owner for approval');
    setBusy(false); if (ok) { setSel(null); setForm({ newStatus: 'PRESENT', newOvertimeHours: '0', reason: '' }); }
  };
  return (
    <Card className="p-4" reveal={false}>
      <div className="grid gap-3 sm:grid-cols-2"><SiteSelect value={siteId} onChange={setSiteId} /><Input type="date" className="h-11" max={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} /></div>
      <div className="mt-4 space-y-2">
        {siteId && q.data && !marked.length && <p className="text-[13px] text-muted">No attendance recorded for this day.</p>}
        {marked.map((w: any) => (
          <button key={w.id} type="button" disabled={w.correctionStatus === 'PENDING'} onClick={() => { setSel(w); setForm({ newStatus: w.status, newOvertimeHours: String(n(w.overtimeHours)), reason: '' }); }}
            className="flex w-full items-center justify-between rounded-xl border border-line px-4 py-3 text-left transition hover:bg-elevated disabled:opacity-60">
            <span><span className="block text-[13.5px] font-medium">{w.name}</span><span className="text-[11.5px] text-subtle">{w.code} · OT {n(w.overtimeHours)}h{w.correctionStatus === 'PENDING' ? ' · correction pending' : ''}</span></span><StatusBadge status={w.status} />
          </button>
        ))}
      </div>
      <Modal open={!!sel} onClose={() => setSel(null)} size="sm" title={`Correct · ${sel?.name ?? ''}`} footer={<><Button variant="ghost" onClick={() => setSel(null)}>Cancel</Button><Button variant="primary" loading={busy} disabled={form.reason.trim().length < 3} onClick={send}>Send request</Button></>}>
        <div className="space-y-3">
          <Field label="Correct status"><Select className="h-11" value={form.newStatus} onChange={(e) => setForm({ ...form, newStatus: e.target.value })} options={['PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE']} /></Field>
          <Field label="Overtime hours"><Input type="number" className="h-11" value={form.newOvertimeHours} onChange={(e) => setForm({ ...form, newOvertimeHours: e.target.value })} /></Field>
          <Field label="Reason" required><Textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <p className="flex items-center gap-1.5 text-[12px] text-muted"><Clock className="h-3.5 w-3.5" />The original record stays in the audit trail; the owner approves the change.</p>
        </div>
      </Modal>
    </Card>
  );
}

