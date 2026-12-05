import { useState } from 'react';
import { Activity, Database, Megaphone, Plus, Send, Server } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { bytes, dateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, Field, Input, KeyVal, Select, Skeleton, StatusBadge, Switch, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader, StatCard } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { Drawer } from '@/components/ui/overlay';
import { FormModal } from '@/components/forms/Form';

// ───────────── Support tickets ─────────────
export function AdminSupportPage() {
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const stats = useGet<any>('/admin/support/stats');
  const d = stats.data;
  return (
    <>
      <PageHeader title="Support tickets" subtitle="Requests from construction companies" />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Open" value={d?.open ?? '—'} tone="warn" loading={!d} /><StatCard label="In progress" value={d?.inProgress ?? '—'} tone="info" loading={!d} />
        <StatCard label="Waiting for response" value={d?.waiting ?? '—'} tone="accent" loading={!d} /><StatCard label="Resolved / closed" value={d?.resolved ?? '—'} tone="good" loading={!d} />
        <StatCard label="Avg. resolution" value={d ? `${Number(d.avgResolutionHours).toFixed(1)} h` : '—'} hint={d && `First response ${Number(d.avgFirstResponseHours).toFixed(1)} h`} tone="neutral" loading={!d} />
      </div>
      <DataTable id="admin-tickets" endpoint="/admin/support" params={{ status }} onRowClick={(r) => setOpen(r.id)} searchPlaceholder="Search ticket #, subject, company…"
        toolbar={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['OPEN', 'IN_PROGRESS', 'WAITING_FOR_RESPONSE', 'RESOLVED', 'CLOSED']} />}
        columns={[
          { key: 'ticketNumber', label: 'Ticket' }, { key: 'subject', label: 'Subject', className: 'max-w-xs truncate' }, { key: 'companyName', label: 'Company' },
          { key: 'priority', label: 'Priority', sort: 'priority', render: (r) => <StatusBadge status={r.priority} /> }, { key: 'status', label: 'Status', sort: 'status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'messages', label: 'Replies', align: 'right' }, { key: 'hoursOpen', label: 'Age', align: 'right', render: (r) => `${Number(r.hoursOpen).toFixed(0)} h` },
          { key: 'createdAt', label: 'Created', sort: 'createdAt', render: (r) => dateTime(r.createdAt) },
        ]} />
      <TicketDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function TicketDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/admin/support/${id}` : null);
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const [status, setStatus] = useState('');
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/admin/support') });
  const t = q.data?.ticket;
  return (
    <Drawer open={!!id} onClose={onClose} title={t ? `${t.ticketNumber} · ${t.subject}` : 'Ticket'} subtitle={t && <span className="flex items-center gap-2">{t.companyName} · {t.createdByName} <StatusBadge status={t.status} /></span>}
      footer={t && <div className="flex w-full flex-col gap-2">
        <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Write a reply…" />
        <div className="flex items-center justify-between gap-2">
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Keep status" options={['OPEN', 'IN_PROGRESS', 'WAITING_FOR_RESPONSE', 'RESOLVED', 'CLOSED']} />
          <Button variant="primary" icon={<Send className="h-4 w-4" />} disabled={!msg.trim()} onClick={async () => { await api.post(`/admin/support/${id}/reply`, { message: msg, status: status || undefined }); setMsg(''); setStatus(''); toast.success('Reply sent'); reload(); }}>Reply</Button>
        </div>
      </div>}>
      {!t ? <Skeleton className="h-40" /> : (
        <div className="space-y-4">
          <div className="rounded-2xl bg-elevated p-4 text-[13px]"><div className="mb-1 text-[11.5px] text-subtle">{t.createdByName} · {dateTime(t.createdAt)}</div>{t.description}</div>
          {q.data.messages.map((m: any) => (
            <div key={m.id} className={cn('max-w-[85%] rounded-2xl p-3.5 text-[13px] animate-fade-up', m.authorRole === 'SAAS_OWNER' ? 'ml-auto bg-accent/15' : 'bg-elevated')}>
              <div className="mb-1 text-[11px] text-subtle">{m.authorName} · {dateTime(m.createdAt)}</div>{m.message}
            </div>
          ))}
        </div>
      )}
    </Drawer>
  );
}

// ───────────── Announcements ─────────────
export function AnnouncementsPage() {
  const q = useGet<any[]>('/admin/announcements');
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Platform announcements" subtitle="Shown as banners to companies and supervisors" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>New announcement</Button>} />
      <div className="grid gap-3">
        {(q.data ?? []).map((a, i) => (
          <Card key={a.id} delay={i * 40} hover className="flex items-start gap-4 p-5" onClick={() => setEdit(a)}>
            <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl', a.level === 'CRITICAL' ? 'bg-bad/12 text-bad' : a.level === 'WARNING' ? 'bg-warn/12 text-warn' : 'bg-info/12 text-info')}><Megaphone className="h-4 w-4" /></span>
            <div className="flex-1"><div className="flex items-center gap-2 font-medium">{a.title}<Badge tone={a.active ? 'good' : 'neutral'}>{a.active ? 'Live' : 'Hidden'}</Badge></div><p className="mt-1 text-muted">{a.body}</p><p className="mt-2 text-[11.5px] text-subtle">{a.createdByName ?? 'System'} · {dateTime(a.createdAt)}</p></div>
          </Card>
        ))}
      </div>
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit announcement' : 'New announcement'} size="md" initial={edit?.id ? edit : { level: 'INFO', active: true }}
        fields={[{ name: 'title', label: 'Title', required: true, span: 2 }, { name: 'body', label: 'Message', type: 'textarea', required: true }, { name: 'level', label: 'Level', type: 'select', options: ['INFO', 'WARNING', 'CRITICAL'], required: true }, { name: 'active', label: 'Visible', type: 'switch', placeholder: 'Show to users' }]}
        onSubmit={async (v) => { if (edit?.id) await api.put(`/admin/announcements/${edit.id}`, v); else await api.post('/admin/announcements', v); toast.success('Saved'); qc.invalidateQueries({ queryKey: ['/admin/announcements'] }); }} />
    </>
  );
}

// ───────────── Audit logs ─────────────
export function AuditLogsPage() {
  const [scope, setScope] = useState<'platform' | 'all'>('platform');
  return (
    <>
      <PageHeader title="Audit logs" subtitle="Append-only record of administrative, security and support-access events" />
      <DataTable id="admin-audit" endpoint="/admin/audit-logs" params={{ scope }} pageSize={25} searchPlaceholder="Search action, actor, company…"
        toolbar={<Tabs value={scope} onChange={setScope} tabs={[{ value: 'platform', label: 'Platform & security' }, { value: 'all', label: 'All events' }]} />}
        columns={[
          { key: 'createdAt', label: 'When', sort: 'createdAt', render: (r) => dateTime(r.createdAt) },
          { key: 'actorName', label: 'Actor', render: (r) => <div><div>{r.actorName ?? 'System'}</div><div className="text-[11px] text-subtle">{humanize(r.actorRole)}</div></div> },
          { key: 'action', label: 'Action', sort: 'action', render: (r) => <span className="flex items-center gap-1.5">{humanize(r.action)}{r.supportAccess && <Badge tone="warn">Support</Badge>}</span> },
          { key: 'entity', label: 'Entity', render: (r) => humanize(r.entity) }, { key: 'companyName', label: 'Company' }, { key: 'ip', label: 'IP', defaultHidden: true },
          { key: 'details', label: 'Details', render: (r) => <code className="block max-w-[320px] truncate text-[11px] text-muted">{JSON.stringify(r.details)}</code> },
        ]} />
    </>
  );
}

// ───────────── Platform settings ─────────────
type Section = 'general' | 'business' | 'communication' | 'security' | 'maintenance' | 'health';
export function PlatformSettingsPage() {
  const q = useGet<any>('/admin/settings');
  const health = useGet<any>('/admin/settings/health', undefined, { refetchInterval: 30_000 });
  const qc = useQueryClient();
  const [tab, setTab] = useState<Section>('general');
  const [draft, setDraft] = useState<Record<string, any> | null>(null);
  const s = q.data;
  const cur = draft ?? s?.[tab] ?? {};
  const set = (k: string, v: any) => setDraft({ ...cur, [k]: v });
  const save = async () => {
    try { await api.put(`/admin/settings/${tab}`, cur); toast.success('Settings saved'); setDraft(null); qc.invalidateQueries({ queryKey: ['/admin/settings'] }); } catch (e: any) { toast.error(e.message); }
  };
  const text = (k: string, label: string, type = 'text') => <Field key={k} label={label}><Input type={type} value={cur[k] ?? ''} onChange={(e) => set(k, type === 'number' ? Number(e.target.value) : e.target.value)} /></Field>;
  return (
    <>
      <PageHeader title="Platform settings" subtitle="Global configuration for the SaaS platform" actions={tab !== 'health' && <Button variant="primary" onClick={save} disabled={!draft}>Save changes</Button>} />
      <Tabs value={tab} onChange={(t) => { setTab(t); setDraft(null); }} className="mb-4" tabs={[{ value: 'general', label: 'General' }, { value: 'business', label: 'Business' }, { value: 'communication', label: 'Communication' }, { value: 'security', label: 'Security' }, { value: 'maintenance', label: 'Maintenance' }, { value: 'health', label: 'System health' }]} />
      {!s ? <Skeleton className="h-64" /> : (
        <Card className="p-6" reveal={false}>
          {tab === 'general' && <div className="grid gap-4 sm:grid-cols-2">{text('platformName', 'Platform name')}{text('contactEmail', 'Contact email', 'email')}{text('supportPhone', 'Support phone')}{text('websiteUrl', 'Website URL')}{text('address', 'Company address')}</div>}
          {tab === 'business' && <div className="grid gap-4 sm:grid-cols-3">{text('defaultCurrency', 'Default currency')}{text('timeZone', 'Time zone')}{text('dateFormat', 'Date format')}{text('financialYearStartMonth', 'Financial year start month (1–12)', 'number')}{text('gracePeriodDays', 'Subscription grace period (days)', 'number')}{text('defaultTrialDays', 'Default trial days', 'number')}{text('platformGstPct', 'GST on subscriptions (%)', 'number')}</div>}
          {tab === 'communication' && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">{text('emailFromName', 'From name')}{text('emailFromAddress', 'From address')}{text('smtpHost', 'SMTP host')}{text('smtpPort', 'SMTP port', 'number')}</div>
              <h4 className="label pt-2">Templates · placeholders like {'{{companyName}}'}</h4>
              <div className="grid gap-4 sm:grid-cols-2">
                {Object.entries(cur.templates ?? {}).map(([k, v]) => <Field key={k} label={humanize(k.replace(/([A-Z])/g, '_$1'))}><Textarea value={String(v)} onChange={(e) => set('templates', { ...cur.templates, [k]: e.target.value })} /></Field>)}
              </div>
            </div>
          )}
          {tab === 'security' && (
            <div className="grid gap-4 sm:grid-cols-3">
              {text('passwordMinLength', 'Minimum password length', 'number')}{text('sessionHours', 'Session expiration (hours)', 'number')}{text('maxFailedLogins', 'Failed logins before lockout', 'number')}
              {text('lockMinutes', 'Lockout duration (minutes)', 'number')}{text('loginRateLimitPerMinute', 'Login rate limit / minute', 'number')}{text('auditRetentionDays', 'Audit log retention (days)', 'number')}
              <Switch checked={!!cur.mfaRequiredForSaasOwner} onChange={(v) => set('mfaRequiredForSaasOwner', v)} label="Require MFA for SaaS owner" />
              <Switch checked={!!cur.securityAlerts} onChange={(v) => set('securityAlerts', v)} label="Security alerts" />
            </div>
          )}
          {tab === 'maintenance' && (
            <div className="space-y-4">
              <Switch checked={!!cur.enabled} onChange={(v) => set('enabled', v)} label={<span>Maintenance mode {cur.enabled && <Badge tone="warn">Companies & supervisors are blocked</Badge>}</span>} />
              <Field label="Message shown to users"><Textarea value={cur.message ?? ''} onChange={(e) => set('message', e.target.value)} /></Field>
            </div>
          )}
          {tab === 'health' && (health.data ? (
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="rounded-2xl border border-line p-4"><h4 className="mb-3 flex items-center gap-2 font-medium"><Server className="h-4 w-4 text-good" />API <Badge tone="good" dot>{health.data.status}</Badge></h4>
                <KeyVal cols={1} items={[['Uptime', `${Math.round(health.data.uptimeSeconds / 60)} min`], ['Memory', `${health.data.memoryMb} MB`], ['Node.js', health.data.node]]} /></div>
              <div className="rounded-2xl border border-line p-4"><h4 className="mb-3 flex items-center gap-2 font-medium"><Database className="h-4 w-4 text-info" />Database</h4>
                <KeyVal cols={1} items={[['Latency', `${health.data.database.latencyMs} ms`], ['Size', bytes(health.data.database.sizeBytes)], ['Connections', health.data.database.connections], ['Pool (total / idle / waiting)', `${health.data.database.pool.total} / ${health.data.database.pool.idle} / ${health.data.database.pool.waiting}`]]} /></div>
              <div className="rounded-2xl border border-line p-4"><h4 className="mb-3 flex items-center gap-2 font-medium"><Activity className="h-4 w-4 text-warn" />Security & jobs</h4>
                <KeyVal cols={1} items={[['Failed logins (24h)', health.data.security.failedLogins], ['Webhook events', `${health.data.webhooks.total} (${health.data.webhooks.unprocessed} unprocessed)`], ['Backups', health.data.backups.provider]]} /></div>
            </div>
          ) : <Skeleton className="h-40" />)}
        </Card>
      )}
    </>
  );
}

