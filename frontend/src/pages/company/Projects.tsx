import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LayoutGrid, List, MapPin, Plus, UserPlus, UserX } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { date, humanize, moneyShort, money, pct } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, Progress, Select, StatusBadge, Tabs } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { FormModal, type FieldDef } from '@/components/forms/Form';
import { useConfirm } from '@/components/ui/overlay';

export const PROJECT_TYPES = ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'INSTITUTIONAL', 'INFRASTRUCTURE', 'RENOVATION', 'INTERIOR', 'OTHER'];
export const PROJECT_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Project name', required: true, span: 2 }, { name: 'code', label: 'Project code', placeholder: 'Auto-generated if empty' },
  { name: 'type', label: 'Project type', type: 'select', options: PROJECT_TYPES, required: true }, { name: 'clientId', label: 'Client', type: 'entity', endpoint: '/company/clients' },
  { name: 'status', label: 'Status', type: 'select', options: ['PLANNING', 'ACTIVE', 'ON_HOLD', 'DELAYED', 'CANCELLED'], required: true },
  { name: 'location', label: 'Location', span: 2 }, { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'expectedEndDate', label: 'Expected completion', type: 'date' },
  { name: 'contractValue', label: 'Contract amount', type: 'money' }, { name: 'estimatedBudget', label: 'Initial estimated budget', type: 'money' },
  { name: 'areaSqft', label: 'Built-up area (sq ft)', type: 'number' }, { name: 'description', label: 'Description', type: 'textarea' }, { name: 'notes', label: 'Notes', type: 'textarea' },
];
export const SITE_FIELDS: FieldDef[] = [
  { name: 'projectId', label: 'Project', type: 'entity', endpoint: '/company/projects', required: true, span: 2 }, { name: 'name', label: 'Site name', required: true },
  { name: 'code', label: 'Site code', placeholder: 'Auto-generated if empty' }, { name: 'address', label: 'Site address', span: 2 }, { name: 'siteType', label: 'Site type', placeholder: 'Building, road, plot…' },
  { name: 'status', label: 'Status', type: 'select', options: ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED'], required: true },
  { name: 'latitude', label: 'Latitude', type: 'number' }, { name: 'longitude', label: 'Longitude', type: 'number' },
  { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'expectedEndDate', label: 'Expected completion', type: 'date' },
  { name: 'contactInfo', label: 'Site contact', span: 2 }, { name: 'instructions', label: 'Site instructions', type: 'textarea' },
];

export function ProjectsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [type, setType] = useState('');
  const [budget, setBudget] = useState(sp.get('budget') ?? '');
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [create, setCreate] = useState(false);
  const cards = useGet<any>(view === 'cards' ? '/company/projects' : null, { all: 1, status, type, budget });
  return (
    <>
      <PageHeader title="Projects" subtitle="Every project with live cost, revenue and progress" actions={<>
        <Tabs value={view} onChange={setView} tabs={[{ value: 'table', label: <List className="h-4 w-4" /> }, { value: 'cards', label: <LayoutGrid className="h-4 w-4" /> }]} />
        <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>New project</Button>
      </>} />
      {view === 'table' ? (
        <DataTable id="projects" endpoint="/company/projects" params={{ status, type, budget }} onRowClick={(r) => nav(`/app/projects/${r.id}`)}
          toolbar={<>
            <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['PLANNING', 'ACTIVE', 'ON_HOLD', 'DELAYED', 'COMPLETED', 'CANCELLED', 'ARCHIVED']} />
            <Select className="w-auto" value={type} onChange={(e) => setType(e.target.value)} placeholder="All types" options={PROJECT_TYPES} />
            <Select className="w-auto" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Any budget" options={[{ value: 'over', label: 'Over budget' }, { value: 'near', label: 'Near budget limit' }]} />
          </>}
          columns={[
            { key: 'name', label: 'Project', sort: 'name', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.code} · {humanize(r.type)}</div></div> },
            { key: 'clientName', label: 'Client' }, { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'contractValue', label: 'Contract', align: 'right', sort: 'contractValue', render: (r) => moneyShort(r.financials?.revisedContractValue ?? r.contractValue) },
            { key: 'revenue', label: 'Revenue', align: 'right', render: (r) => moneyShort(r.financials?.recognizedRevenue) },
            { key: 'cost', label: 'Actual cost', align: 'right', render: (r) => moneyShort(r.financials?.actualCost) },
            { key: 'profit', label: 'Profit', align: 'right', render: (r) => <span className={Number(r.financials?.profit) < 0 ? 'text-bad' : ''}>{moneyShort(r.financials?.profit)}</span> },
            { key: 'budget', label: 'Budget used', render: (r) => { const u = Number(r.financials?.budgetUtilization ?? 0); return <div className="w-28"><Progress value={u} tone={r.financials?.overBudget ? 'bad' : u > 80 ? 'warn' : 'good'} /><div className="mt-1 text-[11px] text-subtle">{pct(r.financials?.budgetUtilization, 0)}</div></div>; } },
            { key: 'completionPct', label: 'Complete', align: 'right', sort: 'completion', render: (r) => `${Math.round(r.completionPct)}%` },
            { key: 'sites', label: 'Sites', align: 'right', defaultHidden: true }, { key: 'expectedEndDate', label: 'Expected end', render: (r) => date(r.expectedEndDate), defaultHidden: true },
          ]} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(cards.data?.items ?? []).map((p: any, i: number) => (
            <Card key={p.id} hover delay={i * 40} className="cursor-pointer p-5" onClick={() => nav(`/app/projects/${p.id}`)}>
              <div className="flex items-start justify-between gap-2"><div><div className="font-semibold">{p.name}</div><div className="text-[12px] text-subtle">{p.code} · {p.clientName ?? 'No client'}</div></div><StatusBadge status={p.status} /></div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                {[['Contract', p.financials?.revisedContractValue], ['Cost', p.financials?.actualCost], ['Profit', p.financials?.profit]].map(([l, v]) => <div key={l as string} className="rounded-xl bg-elevated py-2"><div className="text-[13px] font-semibold">{moneyShort(v)}</div><div className="text-[11px] text-subtle">{l}</div></div>)}
              </div>
              <div className="mt-4 flex items-center justify-between text-[12px] text-muted"><span>Progress</span><span>{Math.round(p.completionPct)}%</span></div><Progress value={p.completionPct} className="mt-1" />
              <div className="mt-3 flex items-center gap-3 text-[11.5px] text-subtle"><MapPin className="h-3.5 w-3.5" />{p.sites} sites · {p.supervisors} supervisors</div>
            </Card>
          ))}
        </div>
      )}
      <FormModal open={create} onClose={() => setCreate(false)} title="New project" fields={PROJECT_FIELDS} initial={{ type: 'RESIDENTIAL', status: 'PLANNING', contractValue: 0, estimatedBudget: 0 }}
        onSubmit={async (v) => { const p = await api.post('/company/projects', v); toast.success('Project created with default construction stages'); qc.invalidateQueries(); nav(`/app/projects/${p.id}`); }} />
    </>
  );
}

export function SitesPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [projectId, setProjectId] = useState('');
  const [status, setStatus] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const [assign, setAssign] = useState<any | null>(null);
  const reload = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/company') });
  const projects = useGet<any>('/company/projects', { all: 1 });
  return (
    <>
      <PageHeader title="Construction sites" subtitle="Physical sites across all projects, with supervisors and today's attendance" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ status: 'ACTIVE' })}>New site</Button>} />
      <DataTable id="sites" endpoint="/company/sites" params={{ projectId, status }}
        toolbar={<>
          <Select className="w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="All projects" options={(projects.data?.items ?? []).map((p: any) => ({ value: p.id, label: p.name }))} />
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED']} />
        </>}
        rowActions={(r) => [
          { label: 'Edit site', onClick: () => setEdit(r) },
          { label: 'Assign supervisor', icon: <UserPlus className="h-4 w-4" />, onClick: () => setAssign(r) },
          ...r.supervisors.map((s: any) => ({ label: `Unassign ${s.name}`, icon: <UserX className="h-4 w-4" />, danger: true, onClick: async () => {
            const c = await confirm({ title: `Remove ${s.name} from ${r.name}?`, description: 'Access is revoked immediately, including on their active sessions. Their past submissions remain available.', tone: 'danger', requireReason: true, confirmLabel: 'Unassign' });
            if (c.ok) { await api.post(`/company/assignments/${s.assignmentId}/revoke`, { reason: c.reason }); toast.success('Supervisor unassigned'); reload(); }
          } })),
          'divider',
          { label: 'Delete site', danger: true, onClick: async () => { if ((await confirm({ title: `Delete ${r.name}?`, tone: 'danger', description: 'Only sites without operational history can be deleted.' })).ok) { try { await api.del(`/company/sites/${r.id}`); toast.success('Site deleted'); reload(); } catch (e: any) { toast.error(e.message); } } } },
        ]}
        columns={[
          { key: 'name', label: 'Site', sort: 'name', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-subtle">{r.code} · {r.address ?? '—'}</div></div> },
          { key: 'projectName', label: 'Project', sort: 'project' }, { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'supervisors', label: 'Supervisors', render: (r) => r.supervisors.length ? <div className="flex flex-wrap gap-1">{r.supervisors.map((s: any) => <Badge key={s.id} tone="accent">{s.name}{s.endDate ? ` · till ${date(s.endDate)}` : ''}</Badge>)}</div> : <Badge tone="warn">Unassigned</Badge> },
          { key: 'workers', label: 'Workers', align: 'right' }, { key: 'presentToday', label: 'Present today', align: 'right' },
          { key: 'stockValue', label: 'Stock value', align: 'right', render: (r) => money(r.stockValue) }, { key: 'lastReportDate', label: 'Last report', render: (r) => date(r.lastReportDate) },
        ]} />
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.name}` : 'New construction site'} description={edit?.id ? undefined : 'A site storage location is created automatically.'} fields={edit?.id ? SITE_FIELDS.map((f) => (f.name === 'projectId' ? { ...f, disabled: true } : f)) : SITE_FIELDS} initial={edit ?? {}}
        onSubmit={async (v) => { if (edit?.id) await api.put(`/company/sites/${edit.id}`, v); else await api.post('/company/sites', v); toast.success('Site saved'); reload(); }} />
      <AssignModal site={assign} onClose={() => setAssign(null)} onDone={reload} />
    </>
  );
}

export function AssignModal({ site, onClose, onDone }: { site: any | null; onClose: () => void; onDone: () => void }) {
  return (
    <FormModal open={!!site} onClose={onClose} size="md" title={`Assign supervisor · ${site?.name ?? ''}`} description="Leave dates empty for a permanent assignment. A supervisor can manage several sites."
      fields={[
        { name: 'supervisorId', label: 'Supervisor', type: 'entity', endpoint: '/company/supervisors', required: true, span: 2 },
        { name: 'mode', label: 'Mode', type: 'select', options: [{ value: 'add', label: 'Add to site' }, { value: 'replace', label: 'Replace current supervisor(s)' }], required: true, span: 2 },
        { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'endDate', label: 'End date (temporary)', type: 'date' },
      ]} initial={{ mode: 'add' }}
      onSubmit={async (v) => { await api.post(v.mode === 'replace' ? '/company/assignments/replace' : '/company/assignments', { supervisorId: v.supervisorId, siteId: site.id, startDate: v.startDate, endDate: v.endDate }); toast.success('Supervisor assigned'); onDone(); }} />
  );
}
