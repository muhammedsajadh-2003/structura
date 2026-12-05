import { useState } from 'react';
import { CalendarDays, FolderKanban, MapPin, Navigation, Phone, Users } from 'lucide-react';
import { date, humanize, money } from '@/lib/format';
import { useGet } from '@/hooks/useApi';
import { Badge, Card, KeyVal, Progress, Skeleton, StatusBadge } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { Drawer } from '@/components/ui/overlay';
import { List } from './ui';

export function SupProjectsPage() {
  const q = useGet<any[]>('/supervisor/projects');
  return (
    <>
      <PageHeader title="My projects" subtitle="Projects you supervise sites for" />
      <List loading={q.isLoading} empty={q.data?.length === 0}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(q.data ?? []).map((p, i) => (
            <Card key={p.id} delay={i * 40} className="p-5">
              <div className="flex items-start justify-between gap-2">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent/12 text-accent-2"><FolderKanban className="h-4 w-4" /></span>
                <StatusBadge status={p.status} />
              </div>
              <h3 className="mt-3 font-semibold">{p.name}</h3>
              <p className="text-[12px] text-subtle">{p.code} · {humanize(p.type)}{p.clientName ? ` · ${p.clientName}` : ''}</p>
              <div className="mt-3 flex items-center gap-2"><Progress value={p.completionPct} /><span className="text-[12px] font-medium">{Math.round(p.completionPct)}%</span></div>
              <KeyVal cols={2} items={[['Current stage', p.currentStage ?? '—'], ['Open tasks', p.openTasks], ['Start', date(p.startDate)], ['Expected end', date(p.expectedEndDate)]]} />
              {p.location && <p className="mt-3 flex items-center gap-1.5 text-[12px] text-muted"><MapPin className="h-3.5 w-3.5" />{p.location}</p>}
              <div className="mt-3 flex flex-wrap gap-1.5">{p.mySites.map((s: any) => <Badge key={s.id} tone="accent">{s.name}</Badge>)}</div>
              {p.instructions && <p className="mt-3 rounded-lg bg-info/10 px-3 py-2 text-[12px] text-info">{p.instructions}</p>}
            </Card>
          ))}
        </div>
      </List>
    </>
  );
}

export function SupSitesPage() {
  const q = useGet<any[]>('/supervisor/sites');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="My assigned sites" subtitle="Location, instructions, workers and stages for each site" />
      <List loading={q.isLoading} empty={q.data?.length === 0}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(q.data ?? []).map((s, i) => (
            <Card key={s.id} hover delay={i * 40} className="cursor-pointer p-5" onClick={() => setOpen(s.id)}>
              <div className="flex items-start justify-between"><div><h3 className="font-semibold">{s.name}</h3><p className="text-[12px] text-subtle">{s.code} · {s.projectName}</p></div><StatusBadge status={s.status} /></div>
              {s.address && <p className="mt-3 flex items-start gap-1.5 text-[12.5px] text-muted"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />{s.address}</p>}
              <div className="mt-3 flex flex-wrap gap-3 text-[12px] text-muted"><span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" />{s.workers} workers</span><span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{date(s.startDate)} – {date(s.expectedEndDate)}</span></div>
              {s.instructions && <p className="mt-3 line-clamp-2 rounded-lg bg-info/10 px-3 py-2 text-[12px] text-info">{s.instructions}</p>}
            </Card>
          ))}
        </div>
      </List>
      <SiteDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function SiteDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useGet<any>(id ? `/supervisor/sites/${id}` : null);
  const s = q.data?.site;
  const maps = s && (s.latitude && s.longitude ? `https://www.google.com/maps/search/?api=1&query=${s.latitude},${s.longitude}` : s.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address)}` : null);
  return (
    <Drawer open={!!id} onClose={onClose} title={s?.name ?? 'Site'} subtitle={s && `${s.code} · ${s.projectName}`}>
      {!s ? <Skeleton className="h-80" /> : (
        <div className="space-y-5">
          <KeyVal items={[['Project', `${s.projectName} (${s.projectCode})`], ['Client', s.clientName ?? '—'], ['Site type', humanize(s.siteType)], ['Status', humanize(s.status)], ['Start', date(s.startDate)], ['Expected end', date(s.expectedEndDate)]]} />
          {s.address && <div className="flex items-start justify-between gap-3 rounded-xl bg-elevated p-3 text-[13px]"><span className="flex gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-accent-2" />{s.address}</span>{maps && <a href={maps} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-accent-2"><Navigation className="h-3.5 w-3.5" />Directions</a>}</div>}
          {s.contactInfo && <p className="flex items-center gap-2 text-[13px]"><Phone className="h-4 w-4 text-muted" />{s.contactInfo}</p>}
          {s.instructions && <div><h4 className="label mb-1.5">Instructions</h4><p className="rounded-xl bg-info/10 p-3 text-[13px] text-info whitespace-pre-wrap">{s.instructions}</p></div>}
          <div><h4 className="label mb-2">Construction stages</h4>
            <ol className="space-y-1.5">{q.data.stages.map((st: any) => <li key={st.id} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[13px] odd:bg-elevated/50"><span>{st.sequence}. {st.name}</span><StatusBadge status={st.status} /></li>)}</ol>
          </div>
          <div><h4 className="label mb-2">Workers ({q.data.workers.length})</h4>
            <div className="grid gap-1.5 sm:grid-cols-2">{q.data.workers.map((w: any) => <div key={w.id} className="flex items-center justify-between rounded-lg bg-elevated px-3 py-2 text-[12.5px]"><span><b className="font-medium">{w.name}</b><span className="block text-subtle">{w.code} · {w.category}</span></span>{w.dailyWage !== undefined && <span className="text-muted">{money(w.dailyWage)}/day</span>}</div>)}</div>
          </div>
        </div>
      )}
    </Drawer>
  );
}
