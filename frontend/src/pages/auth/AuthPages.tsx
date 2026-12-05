import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Building2, CheckCircle2, HardHat, KeyRound, Moon, ShieldCheck, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { homeFor, type Role } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { moneyShort } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Button, Field, Input } from '@/components/ui/primitives';

function AuthLayout({ children, title, subtitle }: { children: ReactNode; title: string; subtitle: string }) {
  const { theme, toggle } = useTheme();
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-line bg-panel lg:block">
        <div className="absolute inset-0 opacity-60" style={{ background: 'radial-gradient(800px 400px at 20% 10%, rgb(var(--accent)/0.25), transparent 60%), radial-gradient(600px 400px at 90% 90%, rgb(var(--info)/0.18), transparent 60%)' }} />
        <div className="relative flex h-full flex-col justify-between p-12">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl gradient-accent text-lg font-bold text-white shadow-glow">S</span>
            <span className="text-lg font-semibold">Structura</span>
          </div>
          <div className="max-w-md animate-fade-up">
            <h2 className="text-gradient text-4xl font-semibold leading-tight tracking-tight">Every project, site and rupee — in one place.</h2>
            <p className="mt-4 text-muted">Construction management and financial control for builders: BOQ to handover, purchase to payment, attendance to payroll.</p>
            <div className="mt-10 grid grid-cols-2 gap-3">
              {[['Projects tracked', 'Real-time cost & profit'], ['Double-entry ledger', 'Reports reconcile to the paisa'], ['Site supervisors', 'Mobile-first, works offline'], ['Multi-tenant', 'Row-level isolation']].map(([a, b], i) => (
                <div key={a} className="card p-4 animate-fade-up" style={{ animationDelay: `${150 + i * 80}ms` }}><div className="text-[13px] font-semibold">{a}</div><div className="mt-1 text-[12px] text-muted">{b}</div></div>
              ))}
            </div>
          </div>
          <p className="text-[12px] text-subtle">© {new Date().getFullYear()} Structura · Built for Indian construction businesses</p>
        </div>
      </div>
      <div className="relative flex items-center justify-center p-6">
        <Button variant="ghost" size="icon" onClick={toggle} className="absolute right-4 top-4" aria-label="Toggle theme">{theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</Button>
        <div className="w-full max-w-[400px] animate-fade-up">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mb-7 mt-1 text-muted">{subtitle}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

const DEMOS: Array<{ label: string; email: string; password: string; icon: typeof ShieldCheck }> = [
  { label: 'SaaS Owner', email: 'owner@structura.app', password: 'Structura@2026', icon: ShieldCheck },
  { label: 'Company Owner', email: 'owner@skyline.demo', password: 'Demo@1234', icon: Building2 },
  { label: 'Site Supervisor', email: 'ravi@skyline.demo', password: 'Demo@1234', icon: HardHat },
];

export function LoginPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState({ email: '', password: '', mfaCode: '' });
  const [mfa, setMfa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e?: React.FormEvent, override?: { email: string; password: string }) => {
    e?.preventDefault();
    setBusy(true); setError('');
    try {
      const body = override ?? { email: form.email, password: form.password, ...(mfa ? { mfaCode: form.mfaCode } : {}) };
      const r = await api.post<{ role?: Role; mfaRequired?: boolean }>('/auth/login', body);
      if (r.mfaRequired) { setMfa(true); return; }
      await qc.invalidateQueries({ queryKey: ['me'] });
      nav(homeFor(r.role ?? null), { replace: true });
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to your workspace">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@company.com" /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="••••••••" /></Field>
        {mfa && <Field label="Authenticator code" hint="Enter the 6-digit code from your authenticator app"><Input autoFocus inputMode="numeric" maxLength={8} value={form.mfaCode} onChange={(e) => setForm({ ...form, mfaCode: e.target.value })} /></Field>}
        {error && <div className="rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-[12.5px] text-bad animate-fade-in">{error}</div>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Sign in <ArrowRight className="h-4 w-4" /></Button>
      </form>
      <div className="mt-8">
        <div className="mb-3 flex items-center gap-3 text-[11px] uppercase tracking-wider text-subtle"><span className="h-px flex-1 bg-line" />Demo accounts<span className="h-px flex-1 bg-line" /></div>
        <div className="grid grid-cols-3 gap-2">
          {DEMOS.map((d) => (
            <button key={d.email} type="button" disabled={busy} onClick={() => { setForm({ ...form, email: d.email, password: d.password }); submit(undefined, d); }}
              className="card card-hover flex flex-col items-center gap-1.5 p-3 text-center text-[11.5px] text-muted">
              <d.icon className="h-4 w-4 text-accent-2" />{d.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-8 text-center text-[13px] text-muted">New construction company? <Link to="/register" className="font-medium text-accent-2 hover:underline">Start a free trial</Link></p>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const plans = useGet<any[]>('/auth/public/plans');
  const [form, setForm] = useState({ companyName: '', ownerName: '', email: '', phone: '', password: '', planId: '' });
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setForm({ ...form, [k]: v }); setErrors({ ...errors, [k]: [] }); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/auth/register', { ...form, planId: form.planId || plans.data?.[0]?.id });
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast.success('Workspace created — your free trial has started');
      nav('/app', { replace: true });
    } catch (err) { const e2 = err as ApiError; setErrors(e2.fieldErrors); if (!Object.keys(e2.fieldErrors).length) toast.error(e2.message); } finally { setBusy(false); }
  };
  const selected = form.planId || plans.data?.[0]?.id;
  return (
    <AuthLayout title="Create your company workspace" subtitle="14-day free trial · no card required">
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Company name" error={errors.companyName?.[0]} required><Input value={form.companyName} onChange={(e) => set('companyName', e.target.value)} placeholder="Skyline Builders Pvt Ltd" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Your name" error={errors.ownerName?.[0]} required><Input value={form.ownerName} onChange={(e) => set('ownerName', e.target.value)} /></Field>
          <Field label="Phone" error={errors.phone?.[0]} required><Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+91" /></Field>
        </div>
        <Field label="Work email" error={errors.email?.[0]} required><Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="Password" error={errors.password?.[0]} hint="8+ characters with an uppercase letter and a number" required><Input type="password" value={form.password} onChange={(e) => set('password', e.target.value)} /></Field>
        <div>
          <span className="mb-1.5 block text-[12px] font-medium text-muted">Plan for your trial</span>
          <div className="grid grid-cols-3 gap-2">
            {(plans.data ?? []).map((p) => (
              <button type="button" key={p.id} onClick={() => set('planId', p.id)} className={cn('rounded-xl border p-2.5 text-left transition', selected === p.id ? 'border-accent bg-accent/10' : 'border-line hover:border-subtle/50')}>
                <div className="flex items-center justify-between text-[12.5px] font-semibold">{p.name}{selected === p.id && <CheckCircle2 className="h-3.5 w-3.5 text-accent-2" />}</div>
                <div className="text-[11px] text-muted">{moneyShort(p.monthlyPrice)}/mo</div>
              </button>
            ))}
          </div>
        </div>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Create workspace</Button>
      </form>
      <p className="mt-6 text-center text-[13px] text-muted">Already have an account? <Link to="/login" className="font-medium text-accent-2 hover:underline">Sign in</Link></p>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await api.post('/auth/password-reset/confirm', { token: params.get('token'), password: pw }); toast.success('Password set — please sign in'); nav('/login'); }
    catch (err) { toast.error((err as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <AuthLayout title="Set a new password" subtitle="This one-time link was issued by your company administrator">
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" hint="8+ characters with an uppercase letter and a number"><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} icon={<KeyRound className="h-4 w-4" />}>Save password</Button>
      </form>
    </AuthLayout>
  );
}
