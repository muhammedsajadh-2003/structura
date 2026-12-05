import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import Lenis from 'lenis';
import { AlertTriangle, ChevronsLeft, CloudOff, Command, Info, Lock, LogOut, Menu as MenuIcon, Moon, RefreshCw, Search, ShieldAlert, Sun, UserCircle, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { cn, safeStorage } from '@/lib/utils';
import { date } from '@/lib/format';
import { offlineQueue } from '@/lib/offline';
import { useHotkey, useOnline } from '@/hooks/useUi';
import { Avatar, Badge, Button } from '@/components/ui/primitives';
import { Menu } from '@/components/ui/overlay';
import { ADMIN_NAV, COMPANY_NAV, SUPERVISOR_NAV, type NavGroup } from './nav';

function useSmoothScroll() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lenis = new Lenis({ duration: 0.9, easing: (t) => 1 - Math.pow(1 - t, 3), smoothWheel: true, wheelMultiplier: 1.05 });
    let raf = 0;
    const loop = (t: number) => { lenis.raf(t); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); lenis.destroy(); };
  }, []);
}

function Brand({ collapsed }: { collapsed: boolean }) {
  const { me, role } = useAuth();
  const company = role !== 'SAAS_OWNER' ? me?.company : null;
  const name = company?.name ?? me?.platform.name ?? 'Structura';
  const sub = company ? (me?.entitlements?.subscription?.planName ? `${me.entitlements.subscription.planName} plan` : company.code) : 'SaaS Administration';
  return (
    <div className={cn('flex items-center gap-3 rounded-xl border border-line bg-elevated/60 p-2', collapsed && 'justify-center border-transparent bg-transparent p-0')}>
      {company?.logoUrl ? (
        <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg">
          <img src={company.logoUrl} alt={name} className="max-h-8 max-w-8 object-contain" />
        </span>
      ) : (
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg gradient-accent text-[13px] font-bold text-white shadow-glow">{name.slice(0, 1)}</span>
      )}
      {!collapsed && (
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold leading-tight">{name}</div>
          <div className="truncate text-[11px] text-subtle">{sub}</div>
        </div>
      )}
    </div>
  );
}

function Sidebar({ groups, collapsed, onNavigate }: { groups: NavGroup[]; collapsed: boolean; onNavigate?: () => void }) {
  const { hasFeature, role } = useAuth();
  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-6" data-lenis-prevent>
      {groups.map((g) => (
        <div key={g.label}>
          {!collapsed && <div className="mb-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle">{g.label}</div>}
          <div className="space-y-0.5">
            {g.items.map((it) => {
              const locked = role === 'COMPANY_OWNER' && it.feature && !hasFeature(it.feature);
              return (
                <NavLink key={it.to} to={it.to} end={it.end} onClick={onNavigate} title={collapsed ? it.label : undefined}
                  className={({ isActive }) => cn('nav-item group', isActive && 'active', collapsed && 'justify-center px-0')}>
                  <it.icon className="h-[17px] w-[17px] shrink-0 transition-transform duration-200 group-hover:scale-110" />
                  {!collapsed && <span className="truncate">{it.label}</span>}
                  {!collapsed && locked && <Lock className="ml-auto h-3 w-3 text-subtle" />}
                </NavLink>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

function CommandPalette({ groups, open, onClose }: { groups: NavGroup[]; open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const nav = useNavigate();
  const items = useMemo(() => groups.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label }))).filter((i) => i.label.toLowerCase().includes(q.toLowerCase())), [groups, q]);
  useEffect(() => { if (open) { setQ(''); setIdx(0); } }, [open]);
  if (!open) return null;
  const go = (to: string) => { nav(to); onClose(); };
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 p-4 pt-[12vh] backdrop-blur-sm animate-fade-in" onClick={onClose} data-lenis-prevent>
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-card shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 text-subtle" />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} placeholder="Jump to a module…" className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-subtle"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, items.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
              if (e.key === 'Enter' && items[idx]) go(items[idx].to);
              if (e.key === 'Escape') onClose();
            }} />
          <span className="kbd">ESC</span>
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {items.map((it, i) => (
            <li key={it.to}>
              <button onMouseEnter={() => setIdx(i)} onClick={() => go(it.to)} className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px]', i === idx ? 'bg-elevated text-fg' : 'text-muted')}>
                <it.icon className="h-4 w-4" /><span>{it.label}</span><span className="ml-auto text-[11px] text-subtle">{it.group}</span>
              </button>
            </li>
          ))}
          {!items.length && <li className="px-3 py-6 text-center text-muted">No matches</li>}
        </ul>
      </div>
    </div>
  );
}

function SyncIndicator() {
  const online = useOnline();
  const [count, setCount] = useState(offlineQueue.list().length);
  const [syncing, setSyncing] = useState(false);
  useEffect(() => offlineQueue.subscribe(() => setCount(offlineQueue.list().length)) as unknown as () => void, []);
  const sync = useCallback(async () => {
    setSyncing(true);
    const r = await offlineQueue.flush();
    setSyncing(false);
    if (r.synced) toast.success(`${r.synced} offline submission${r.synced > 1 ? 's' : ''} synced`);
    if (r.failed) toast.error(`${r.failed} submission(s) need attention`);
  }, []);
  useEffect(() => { if (online && count) sync(); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps
  if (online && !count) return null;
  return (
    <button onClick={sync} className={cn('flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[12px]', online ? 'border-warn/30 bg-warn/10 text-warn' : 'border-bad/30 bg-bad/10 text-bad')}>
      {online ? <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} /> : <CloudOff className="h-3.5 w-3.5" />}
      {online ? `${count} pending sync` : `Offline${count ? ` · ${count} queued` : ''}`}
    </button>
  );
}

function Banners() {
  const { me, role, refresh } = useAuth();
  const [dismissed, setDismissed] = useState<string[]>(() => safeStorage.get('dismissed-announcements', []));
  const nav = useNavigate();
  const out: React.ReactNode[] = [];
  if (me?.support) {
    out.push(
      <div key="support" className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn/10 px-4 py-2.5 text-[12.5px] text-warn">
        <ShieldAlert className="h-4 w-4" /> Support access · read-only view of <b>{me.company?.name}</b> · expires {date(me.support.expiresAt)} · all actions are audited
        <Button size="sm" variant="secondary" className="ml-auto" onClick={async () => { await api.post('/auth/support/exit'); await refresh(); nav('/admin/companies'); }}>Exit support mode</Button>
      </div>,
    );
  }
  const e = me?.entitlements;
  if (role === 'COMPANY_OWNER' && e && !me?.support) {
    const sub = e.subscription;
    if (!e.writable) out.push(<div key="lapsed" className="flex flex-wrap items-center gap-3 rounded-xl border border-bad/30 bg-bad/10 px-4 py-2.5 text-[12.5px] text-bad"><AlertTriangle className="h-4 w-4" />{e.reason}. Your workspace is read-only.<Link to="/app/subscription" className="ml-auto"><Button size="sm" variant="primary">Renew subscription</Button></Link></div>);
    else if (sub?.effectiveStatus === 'PAST_DUE') out.push(<div key="pd" className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn/10 px-4 py-2.5 text-[12.5px] text-warn"><AlertTriangle className="h-4 w-4" />Payment overdue — grace period ends {date(sub.graceEndsAt)}.<Link to="/app/subscription" className="ml-auto"><Button size="sm">Pay now</Button></Link></div>);
    else if (sub?.status === 'TRIAL' && sub.trialEndsAt) out.push(<div key="trial" className="flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent/10 px-4 py-2.5 text-[12.5px] text-accent-2"><Info className="h-4 w-4" />Free trial of {sub.planName} ends {date(sub.trialEndsAt)}.<Link to="/app/subscription" className="ml-auto"><Button size="sm" variant="primary">Choose a plan</Button></Link></div>);
  }
  for (const a of me?.announcements ?? []) {
    if (role === 'SAAS_OWNER' || dismissed.includes(a.id)) continue;
    out.push(
      <div key={a.id} className={cn('flex items-center gap-3 rounded-xl border px-4 py-2.5 text-[12.5px]', a.level === 'CRITICAL' ? 'border-bad/30 bg-bad/10 text-bad' : a.level === 'WARNING' ? 'border-warn/30 bg-warn/10 text-warn' : 'border-info/30 bg-info/10 text-info')}>
        <Info className="h-4 w-4 shrink-0" /><span><b>{a.title}</b> — {a.body}</span>
        <button className="ml-auto opacity-70 hover:opacity-100" aria-label="Dismiss" onClick={() => { const d = [...dismissed, a.id]; setDismissed(d); safeStorage.set('dismissed-announcements', d); }}><X className="h-4 w-4" /></button>
      </div>,
    );
  }
  return out.length ? <div className="mb-5 space-y-2 animate-fade-in">{out}</div> : null;
}

export function AppShell() {
  useSmoothScroll();
  const { me, role, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const [collapsed, setCollapsed] = useState(() => safeStorage.get('sidebar-collapsed', false));
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const mainRef = useRef<HTMLDivElement>(null);
  const groups = role === 'SAAS_OWNER' ? ADMIN_NAV : role === 'SITE_SUPERVISOR' ? SUPERVISOR_NAV : COMPANY_NAV;
  const profilePath = role === 'SAAS_OWNER' ? '/admin/profile' : role === 'SITE_SUPERVISOR' ? '/site/profile' : '/app/profile';
  useEffect(() => safeStorage.set('sidebar-collapsed', collapsed), [collapsed]);
  useEffect(() => { setMobile(false); window.scrollTo({ top: 0 }); }, [loc.pathname]);
  useHotkey('k', useCallback(() => setPalette((p) => !p), []));
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="min-h-screen bg-bg">
      {/* Desktop sidebar */}
      <aside className={cn('no-print fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-line bg-panel transition-[width] duration-300 lg:flex', collapsed ? 'w-[76px]' : 'w-[264px]')}>
        <div className="p-3"><Brand collapsed={collapsed} /></div>
        <Sidebar groups={groups} collapsed={collapsed} />
        <div className="border-t border-line p-3">
          <button onClick={() => setCollapsed((c: boolean) => !c)} className="nav-item w-full justify-center">
            <ChevronsLeft className={cn('h-4 w-4 transition-transform', collapsed && 'rotate-180')} />{!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>
      {/* Mobile sidebar */}
      {mobile && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/60 animate-fade-in" onClick={() => setMobile(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[280px] flex-col border-r border-line bg-panel animate-fade-in">
            <div className="flex items-center gap-2 p-3"><div className="flex-1"><Brand collapsed={false} /></div><Button size="icon" variant="ghost" onClick={() => setMobile(false)}><X className="h-4 w-4" /></Button></div>
            <Sidebar groups={groups} collapsed={false} onNavigate={() => setMobile(false)} />
          </aside>
        </div>
      )}

      <div className={cn('transition-[padding] duration-300', collapsed ? 'lg:pl-[76px]' : 'lg:pl-[264px]')}>
        <header className="no-print sticky top-0 z-20 border-b border-line/70 bg-bg/80 backdrop-blur-xl">
          <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
            <Button size="icon" variant="ghost" className="lg:hidden" onClick={() => setMobile(true)} aria-label="Menu"><MenuIcon className="h-5 w-5" /></Button>
            <button onClick={() => setPalette(true)} className="hidden h-9 w-full max-w-md items-center gap-2 rounded-xl border border-line bg-panel px-3 text-[13px] text-subtle transition hover:border-subtle/40 md:flex">
              <Search className="h-4 w-4" /> Search modules, pages…<span className="ml-auto flex items-center gap-1"><span className="kbd flex items-center gap-0.5"><Command className="h-2.5 w-2.5" />K</span></span>
            </button>
            <div className="ml-auto flex items-center gap-2">
              {role === 'SITE_SUPERVISOR' && <SyncIndicator />}
              {me?.support && <Badge tone="warn">Support mode</Badge>}
              <Button size="icon" variant="ghost" onClick={toggle} aria-label="Toggle theme" className="relative overflow-hidden">
                <Sun className={cn('absolute h-[18px] w-[18px] transition-all duration-500', theme === 'dark' ? 'rotate-90 scale-0 opacity-0' : 'rotate-0 scale-100')} />
                <Moon className={cn('absolute h-[18px] w-[18px] transition-all duration-500', theme === 'dark' ? 'rotate-0 scale-100' : '-rotate-90 scale-0 opacity-0')} />
              </Button>
              <Menu trigger={
                <button className="flex items-center gap-2 rounded-xl p-1 pr-2 transition hover:bg-elevated">
                  <Avatar name={me?.user.name} size={30} />
                  <span className="hidden text-left sm:block"><span className="block text-[12.5px] font-medium leading-tight">{me?.user.name}</span><span className="block text-[11px] leading-tight text-subtle">{role === 'SAAS_OWNER' ? 'SaaS Owner' : role === 'SITE_SUPERVISOR' ? 'Site Supervisor' : 'Company Owner'}</span></span>
                </button>
              } items={[{ label: 'My profile', icon: <UserCircle className="h-4 w-4" />, onClick: () => nav(profilePath) }, 'divider', { label: 'Sign out', icon: <LogOut className="h-4 w-4" />, danger: true, onClick: logout }]} />
            </div>
          </div>
        </header>
        <main ref={mainRef} className="mx-auto max-w-[1520px] px-4 py-6 sm:px-6 lg:py-8">
          {loc.pathname.split('/').filter(Boolean).length === 1 && <p className="mb-1 text-[13px] text-muted animate-fade-in">{greet}, {me?.user.name?.split(' ')[0]} 👋</p>}
          <Banners />
          <Outlet />
        </main>
      </div>
      <CommandPalette groups={groups} open={palette} onClose={() => setPalette(false)} />
    </div>
  );
}
