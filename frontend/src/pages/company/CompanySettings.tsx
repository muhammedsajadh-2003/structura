import { useEffect, useState } from 'react';
import { Building2, Check, CreditCard, KeyRound, LifeBuoy, Plus, Send, ShieldCheck, ShieldOff, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, date, dateTime, humanize, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, CardHeader, Field, Input, Progress, Select, Skeleton, StatusBadge, Switch, Tabs, Textarea } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { DataTable } from '@/components/ui/DataTable';
import { Drawer, Modal, useConfirm } from '@/components/ui/overlay';
import { FieldInput, FormModal, useFormState, type FieldDef } from '@/components/forms/Form';
import { LogoUploader } from '@/components/forms/Uploads';

const n = (v: unknown) => Number(v || 0);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const FEATURE_LABELS: Record<string, string> = {
  boq: 'BOQ & estimation', inventory: 'Advanced inventory', purchases: 'Purchase management', payroll: 'Payroll', costing: 'Project costing',
  advanced_reports: 'Advanced reports', documents: 'Document management', exports: 'PDF / Excel / CSV export', advanced_analytics: 'Advanced analytics',
};
const LIMITS: Array<[string, string]> = [['maxProjects', 'Active projects'], ['maxSites', 'Construction sites'], ['maxSupervisors', 'Supervisor accounts'], ['maxStorageMb', 'Storage (MB)']];
const lim = (v: unknown) => (Number(v) < 0 ? 'Unlimited' : Number(v).toLocaleString('en-IN'));

function FieldGrid({ fields, form }: { fields: FieldDef[]; form: ReturnType<typeof useFormState> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map((f) => (
        <Field key={f.name} label={f.label} required={f.required} hint={f.hint} error={form.errors[f.name]?.[0]} className={f.span === 2 || f.type === 'textarea' ? 'sm:col-span-2' : undefined}>
          <FieldInput f={f} value={form.values[f.name]} onChange={(v) => form.setValue(f.name, v)} />
        </Field>
      ))}
    </div>
  );
}

// ───────────── Company profile & branding ─────────────
const PROFILE_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Company name', required: true, hint: 'Shown in the sidebar and on every document' }, { name: 'legalName', label: 'Legal / registered name' },
  { name: 'contactPerson', label: 'Contact person' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'website', label: 'Website' },
  { name: 'address', label: 'Registered address', type: 'textarea' }, { name: 'description', label: 'About the company', type: 'textarea' },
];
const TAX_FIELDS: FieldDef[] = [
  { name: 'gstin', label: 'GSTIN', placeholder: '22AAAAA0000A1Z5' }, { name: 'pan', label: 'PAN' }, { name: 'registrationNumber', label: 'Registration / CIN' },
  { name: 'bankName', label: 'Bank name' }, { name: 'bankAccountNumber', label: 'Account number' }, { name: 'bankIfsc', label: 'IFSC' },
];

export function CompanyProfilePage() {
  const { refresh } = useAuth();
  const qc = useQueryClient();
  const q = useGet<any>('/company/profile');
  const form = useFormState(q.data ?? {}, [q.data]);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const keys = [...PROFILE_FIELDS, ...TAX_FIELDS].map((f) => f.name);
    try {
      await api.put('/company/profile', Object.fromEntries(keys.map((k) => [k, form.values[k] === '' ? null : form.values[k] ?? null]).concat([['name', form.values.name]])));
      toast.success('Company profile saved'); await refresh(); qc.invalidateQueries({ queryKey: ['/company/profile'] });
    } catch (e) { form.handleError(e); toast.error((e as Error).message); } finally { setSaving(false); }
  };
  if (!q.data) return <Skeleton className="h-96" />;
  return (
    <>
      <PageHeader title="Company profile" subtitle="Your branding, contact, tax and bank details" actions={<Button variant="primary" loading={saving} onClick={save}>Save changes</Button>} />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="p-6">
          <h3 className="label mb-4">Logo</h3>
          <LogoUploader current={q.data.logoUrl} onDone={() => { refresh(); qc.invalidateQueries({ queryKey: ['/company/profile'] }); }} />
          <div className="mt-6 rounded-xl border border-line bg-elevated p-4">
            <div className="label mb-2">Sidebar preview</div>
            <div className="flex items-center gap-2.5">
              {q.data.logoUrl ? <img src={q.data.logoUrl} alt="" className="h-9 w-9 object-contain" /> : <span className="grid h-9 w-9 place-items-center rounded-xl gradient-accent text-white"><Building2 className="h-4 w-4" /></span>}
              <div className="min-w-0"><div className="truncate font-semibold">{form.values.name || q.data.name}</div><div className="text-[11px] text-subtle">{q.data.code}</div></div>
            </div>
          </div>
          <dl className="mt-5 space-y-2 text-[12.5px]">
            <div className="flex justify-between"><dt className="text-muted">Company code</dt><dd className="font-medium">{q.data.code}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Status</dt><dd><StatusBadge status={q.data.status} /></dd></div>
            <div className="flex justify-between"><dt className="text-muted">Member since</dt><dd>{date(q.data.createdAt)}</dd></div>
          </dl>
        </Card>
        <div className="space-y-4 xl:col-span-2">
          <Card className="p-6"><h3 className="label mb-4">Company details</h3><FieldGrid fields={PROFILE_FIELDS} form={form} /></Card>
          <Card className="p-6" delay={60}><h3 className="label mb-4">Tax & bank (printed on invoices)</h3><FieldGrid fields={TAX_FIELDS} form={form} /></Card>
        </div>
      </div>
    </>
  );
}

// ───────────── Settings & configuration ─────────────
export function CompanySettingsPage() {
  const qc = useQueryClient();
  const q = useGet<any>('/company/settings');
  const [tab, setTab] = useState<'general' | 'numbering' | 'supervisors' | 'categories'>('general');
  const [s, setS] = useState<any>(null);
  const [thresholds, setThresholds] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (q.data) { setS(q.data.settings); setThresholds(q.data.settings.budgetAlertThresholds.join(', ')); } }, [q.data]);
  const cats = useGet<any[]>('/company/expense-categories');
  const set = (k: string, v: any) => setS((x: any) => ({ ...x, [k]: v }));
  const save = async () => {
    const t = thresholds.split(/[,\s]+/).filter(Boolean).map(Number);
    if (t.some((x) => !Number.isFinite(x) || x <= 0 || x > 200)) return toast.error('Alert thresholds must be numbers between 1 and 200');
    setSaving(true);
    try { await api.put('/company/settings', { ...s, budgetAlertThresholds: [...new Set(t)].sort((a, b) => a - b) }); toast.success('Settings saved'); qc.invalidateQueries({ queryKey: ['/company/settings'] }); }
    catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  };
  if (!s) return <Skeleton className="h-96" />;
  return (
    <>
      <PageHeader title="Settings" subtitle="Numbering, tax, alert thresholds, supervisor permissions and master categories"
        actions={tab !== 'categories' && <Button variant="primary" loading={saving} onClick={save}>Save settings</Button>} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'general', label: 'General' }, { value: 'numbering', label: 'Numbering' }, { value: 'supervisors', label: 'Supervisor permissions' }, { value: 'categories', label: 'Categories' }]} />
      {tab === 'general' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="space-y-4 p-6">
            <h3 className="label">Finance</h3>
            <Field label="Currency"><Select value={s.currency} onChange={(e) => set('currency', e.target.value)} options={[{ value: 'INR', label: 'INR — Indian Rupee' }]} /></Field>
            <Field label="Financial year starts in"><Select value={String(s.financialYearStartMonth)} onChange={(e) => set('financialYearStartMonth', Number(e.target.value))} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} /></Field>
            <Field label="Default GST rate (%)"><Input type="number" value={s.defaultGstRate} onChange={(e) => set('defaultGstRate', Number(e.target.value))} /></Field>
          </Card>
          <Card className="space-y-4 p-6" delay={60}>
            <h3 className="label">Budget alerts & inventory</h3>
            <Field label="Budget alert thresholds (%)" hint="Comma-separated. An alert is raised as each level of budget utilisation is crossed."><Input value={thresholds} onChange={(e) => setThresholds(e.target.value)} placeholder="70, 80, 90, 100" /></Field>
            <Switch checked={s.allowNegativeStock} onChange={(v) => set('allowNegativeStock', v)} label="Allow issuing material beyond available stock" />
            <p className="text-[12px] text-muted">Recommended off — negative stock breaks weighted-average costing and stock valuation.</p>
            {q.data.stages.length > 0 && <div><div className="label mb-2">Construction stages in use</div><div className="flex flex-wrap gap-1.5">{q.data.stages.map((st: any) => <Badge key={st.name}>{st.name} · {st.projects}</Badge>)}</div></div>}
          </Card>
        </div>
      )}
      {tab === 'numbering' && (
        <Card className="p-6">
          <h3 className="label mb-1">Document numbering</h3>
          <p className="mb-4 text-[12.5px] text-muted">Prefixes apply to new documents. Numbers are sequential per company and never reused.</p>
          <div className="grid gap-4 sm:grid-cols-3">
            {[['invoicePrefix', 'Customer invoices', 'INV'], ['poPrefix', 'Purchase orders', 'PO'], ['expensePrefix', 'Expenses', 'EXP'], ['paymentPrefix', 'Payments', 'PAY'], ['projectPrefix', 'Projects', 'PRJ'], ['sitePrefix', 'Sites', 'SITE']].map(([k, l, d]) => (
              <Field key={k} label={l} hint={`Next: ${(s[k] || d).toUpperCase()}-${new Date().getFullYear()}-0001`}><Input value={s[k]} maxLength={10} onChange={(e) => set(k, e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))} /></Field>
            ))}
          </div>
        </Card>
      )}
      {tab === 'supervisors' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="space-y-4 p-6">
            <h3 className="label">Visibility</h3>
            <Switch checked={s.supervisorCanSeeClient} onChange={(v) => set('supervisorCanSeeClient', v)} label="Supervisors can see client name & contact" />
            <Switch checked={s.supervisorCanSeeWages} onChange={(v) => set('supervisorCanSeeWages', v)} label="Supervisors can see worker daily wages" />
            <p className="text-[12px] text-muted">Supervisors never see contract values, profit, company bank balances, supplier rates or other sites — regardless of these settings.</p>
          </Card>
          <Card className="p-6" delay={60}>
            <h3 className="label mb-1">Expense categories supervisors can submit</h3>
            <p className="mb-3 text-[12px] text-muted">In addition to categories marked "supervisor allowed".</p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {(cats.data ?? []).filter((c) => c.active).map((c) => {
                const on = s.supervisorExpenseCategoryIds.includes(c.id) || c.supervisorAllowed;
                return (
                  <button key={c.id} type="button" disabled={c.supervisorAllowed} onClick={() => set('supervisorExpenseCategoryIds', on ? s.supervisorExpenseCategoryIds.filter((x: string) => x !== c.id) : [...s.supervisorExpenseCategoryIds, c.id])}
                    className={cn('flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] transition', on ? 'border-accent/50 bg-accent/10' : 'border-line hover:bg-elevated', c.supervisorAllowed && 'cursor-default opacity-80')}>
                    <span className={cn('grid h-4 w-4 place-items-center rounded border', on ? 'border-accent bg-accent text-white' : 'border-line')}>{on && <Check className="h-3 w-3" />}</span>{c.name}
                  </button>
                );
              })}
            </div>
          </Card>
        </div>
      )}
      {tab === 'categories' && <CategoriesTab />}
    </>
  );
}

function CategoriesTab() {
  const qc = useQueryClient();
  const cats = useGet<any[]>('/company/expense-categories');
  const [edit, setEdit] = useState<any | null>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ['/company/expense-categories'] });
  return (
    <div className="space-y-4">
      <DataTable id="exp-cats" rows={cats.data ?? []} loading={cats.isLoading} pageSize={50} onRowClick={setEdit}
        toolbar={<Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setEdit({})}>Expense category</Button>}
        columns={[
          { key: 'name', label: 'Expense category' }, { key: 'group', label: 'Group', render: (r) => humanize(r.group) }, { key: 'costCategory', label: 'Posts to cost', render: (r) => <Badge>{humanize(r.costCategory)}</Badge> },
          { key: 'supervisorAllowed', label: 'Supervisors', render: (r) => (r.supervisorAllowed ? <Badge tone="good">Allowed</Badge> : '—') }, { key: 'active', label: 'Status', render: (r) => <StatusBadge status={r.active ? 'ACTIVE' : 'INACTIVE'} /> },
        ]} />
      <div className="grid gap-4 lg:grid-cols-2">
        <SimpleCategories endpoint="/company/worker-categories" title="Worker categories" />
        <SimpleCategories endpoint="/company/material-categories" title="Material categories" />
      </div>
      <FormModal open={!!edit} onClose={() => setEdit(null)} size="md" title={edit?.id ? 'Edit expense category' : 'New expense category'}
        fields={[{ name: 'name', label: 'Name', required: true, span: 2 }, { name: 'group', label: 'Group', type: 'select', options: ['MATERIAL', 'LABOUR', 'OPERATIONS', 'ADMINISTRATION'], required: true },
          { name: 'costCategory', label: 'Cost category', type: 'select', options: ['MATERIAL', 'LABOUR', 'EQUIPMENT', 'TRANSPORT', 'SITE_OPERATIONS', 'OTHER', 'INDIRECT'], required: true },
          { name: 'supervisorAllowed', label: 'Supervisors', type: 'switch', placeholder: 'Supervisors may submit this' }, { name: 'active', label: 'Active', type: 'switch', placeholder: 'Active' }]}
        initial={edit?.id ? edit : { group: 'OPERATIONS', costCategory: 'SITE_OPERATIONS', supervisorAllowed: false, active: true }}
        onSubmit={async (v) => { const body = { name: v.name, group: v.group, costCategory: v.costCategory, supervisorAllowed: !!v.supervisorAllowed, active: v.active !== false }; if (edit?.id) await api.put(`/company/expense-categories/${edit.id}`, body); else await api.post('/company/expense-categories', body); toast.success('Saved'); reload(); }} />
    </div>
  );
}

function SimpleCategories({ endpoint, title }: { endpoint: string; title: string }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useGet<any[]>(endpoint);
  const [name, setName] = useState('');
  const reload = () => qc.invalidateQueries({ queryKey: [endpoint] });
  const add = async () => { if (name.trim().length < 2) return; try { await api.post(endpoint, { name: name.trim() }); setName(''); reload(); } catch (e: any) { toast.error(e.message); } };
  return (
    <Card reveal={false}>
      <CardHeader title={title} />
      <div className="p-4">
        <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Add a category" /><Button type="submit" icon={<Plus className="h-4 w-4" />}>Add</Button></form>
        <div className="flex flex-wrap gap-1.5">
          {(q.data ?? []).map((c) => (
            <span key={c.id} className="group inline-flex items-center gap-1 rounded-full border border-line bg-elevated py-1 pl-3 pr-1.5 text-[12.5px]">{c.name}
              <button aria-label={`Remove ${c.name}`} className="rounded-full p-0.5 text-subtle opacity-60 transition hover:bg-bad/15 hover:text-bad group-hover:opacity-100"
                onClick={async () => { if ((await confirm({ title: `Remove "${c.name}"?`, tone: 'danger', confirmLabel: 'Remove' })).ok) { try { await api.del(`${endpoint}/${c.id}`); reload(); } catch (e: any) { toast.error(e.message); } } }}><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      </div>
    </Card>
  );
}

// ───────────── Subscription & billing ─────────────
export function SubscriptionPage() {
  const { refresh } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useGet<any>('/company/subscription');
  const [cycle, setCycle] = useState<'MONTHLY' | 'QUARTERLY' | 'ANNUAL'>('MONTHLY');
  const [quote, setQuote] = useState<{ plan: any; data: any } | null>(null);
  const [payment, setPayment] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = async () => { await qc.invalidateQueries({ queryKey: ['/company/subscription'] }); await refresh(); };
  useEffect(() => { if (q.data?.subscription?.billingCycle) setCycle(q.data.subscription.billingCycle); }, [q.data?.subscription?.billingCycle]);
  if (!q.data) return <Skeleton className="h-96" />;
  const { subscription: s, entitlements: e, usage, plans, payments, invoices, events } = q.data;
  const status = e.subscription?.effectiveStatus ?? s?.status;
  const price = (p: any) => (cycle === 'ANNUAL' ? p.annualPrice : cycle === 'QUARTERLY' ? p.quarterlyPrice ?? n(p.monthlyPrice) * 3 : p.monthlyPrice);

  const openQuote = async (plan: any) => {
    try { setQuote({ plan, data: await api.post('/company/subscription/quote', { planId: plan.id, billingCycle: cycle }) }); } catch (err: any) { toast.error(err.message); }
  };
  const checkout = async () => {
    if (!quote) return;
    setBusy(true);
    try {
      const r = await api.post('/company/subscription/checkout', { planId: quote.plan.id, billingCycle: cycle });
      setQuote(null);
      if (r.scheduled) { toast.success(`Change to ${quote.plan.name} scheduled for ${date(r.effectiveAt)}`); reload(); } else setPayment({ ...r.payment, planName: quote.plan.name });
    } catch (err: any) { toast.error(err.message); } finally { setBusy(false); }
  };
  const complete = async (outcome: 'SUCCESS' | 'FAILED') => {
    setBusy(true);
    try {
      await api.post(`/company/subscription/payments/${payment.id}/complete`, { outcome });
      if (outcome === 'SUCCESS') toast.success('Payment successful — subscription updated'); else toast.error('Payment failed — no changes were made');
      setPayment(null); reload();
    } catch (err: any) { toast.error(err.message); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Subscription & billing" subtitle="Your plan, usage, invoices and payment history" />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="relative overflow-hidden p-6">
          <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-accent/15 blur-2xl" />
          <div className="flex items-center justify-between"><span className="label">Current plan</span><StatusBadge status={status} /></div>
          <div className="mt-3 text-2xl font-semibold tracking-tight">{s?.planName}</div>
          <div className="text-muted">{s && `${money(s.billingCycle === 'ANNUAL' ? s.annualPrice : s.billingCycle === 'QUARTERLY' ? s.quarterlyPrice ?? n(s.monthlyPrice) * 3 : s.monthlyPrice)} / ${humanize(s.billingCycle).toLowerCase()}`}</div>
          <dl className="mt-5 space-y-2 text-[12.5px]">
            {s?.status === 'TRIAL' ? <div className="flex justify-between"><dt className="text-muted">Trial ends</dt><dd className="font-medium">{date(s.trialEndsAt)}</dd></div>
              : <div className="flex justify-between"><dt className="text-muted">{s?.cancelAtPeriodEnd ? 'Access until' : 'Renews on'}</dt><dd className="font-medium">{date(s?.currentPeriodEnd)}</dd></div>}
            {s?.scheduledPlanName && <div className="flex items-center justify-between rounded-lg bg-info/10 px-2.5 py-2"><span>Changes to <b>{s.scheduledPlanName}</b> on {date(s.currentPeriodEnd)}</span><Button size="sm" variant="ghost" onClick={async () => { await api.post('/company/subscription/cancel-scheduled-change'); reload(); }}>Undo</Button></div>}
            {s?.cancelAtPeriodEnd && <div className="rounded-lg bg-warn/10 px-2.5 py-2 text-warn">Cancellation scheduled — your data is kept and you can resume any time.</div>}
            {e.reason && <div className="rounded-lg bg-bad/10 px-2.5 py-2 text-bad">{e.reason}. Renew to continue adding records.</div>}
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            {s?.cancelAtPeriodEnd ? <Button variant="primary" onClick={async () => { await api.post('/company/subscription/resume'); toast.success('Subscription resumed'); reload(); }}>Resume subscription</Button>
              : ['ACTIVE', 'PAST_DUE'].includes(s?.status) && <Button variant="ghost" onClick={async () => { if ((await confirm({ title: 'Cancel subscription?', description: 'You keep full access until the end of the current billing period. Your data is never deleted.', tone: 'danger', confirmLabel: 'Cancel at period end' })).ok) { await api.post('/company/subscription/cancel'); reload(); } }}>Cancel subscription</Button>}
          </div>
        </Card>
        <Card className="p-6 xl:col-span-2" delay={60}>
          <h3 className="label mb-4">Usage vs plan limits</h3>
          <div className="grid gap-5 sm:grid-cols-2">
            {LIMITS.map(([k, l]) => {
              const limit = n(e.limits[k]); const used = n(usage[k]); const p = limit < 0 ? 0 : limit === 0 ? 100 : (used / limit) * 100;
              return (
                <div key={k}>
                  <div className="mb-1.5 flex justify-between text-[13px]"><span>{l}</span><span className="font-medium">{used.toLocaleString('en-IN')} <span className="text-subtle">/ {lim(limit)}</span></span></div>
                  <Progress value={limit < 0 ? 4 : p} tone={p >= 100 ? 'bad' : p >= 80 ? 'warn' : 'accent'} />
                </div>
              );
            })}
          </div>
          <div className="mt-6 flex flex-wrap gap-1.5">
            {Object.entries(FEATURE_LABELS).map(([k, l]) => <Badge key={k} tone={e.features.includes(k) ? 'good' : 'neutral'}>{e.features.includes(k) ? <Check className="mr-1 inline h-3 w-3" /> : <X className="mr-1 inline h-3 w-3 opacity-50" />}{l}</Badge>)}
          </div>
        </Card>
      </div>

      <div className="mb-4 mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[16px] font-semibold">Plans</h2>
        <Tabs value={cycle} onChange={setCycle} tabs={[{ value: 'MONTHLY', label: 'Monthly' }, { value: 'QUARTERLY', label: 'Quarterly' }, { value: 'ANNUAL', label: 'Annual · save more' }]} />
      </div>
      <div className={cn('grid gap-4 md:grid-cols-2', plans.length >= 4 ? 'xl:grid-cols-4' : 'xl:grid-cols-3')}>
        {plans.map((p: any, i: number) => {
          const current = p.id === s?.planId && s?.billingCycle === cycle && s?.status === 'ACTIVE' && !s?.cancelAtPeriodEnd;
          return (
            <Card key={p.id} hover delay={i * 50} className={cn('flex flex-col p-6', p.id === s?.planId && 'border-accent/50 shadow-glow')}>
              <div className="flex items-center justify-between"><h3 className="font-semibold">{p.name}</h3>{p.id === s?.planId && <Badge tone="accent">Current</Badge>}</div>
              <p className="mt-1 min-h-[36px] text-[12.5px] text-muted">{p.description}</p>
              <div className="mt-4"><span className="text-3xl font-semibold tracking-tight">{money(price(p))}</span><span className="text-muted"> / {cycle === 'ANNUAL' ? 'year' : cycle === 'QUARTERLY' ? 'quarter' : 'month'}</span></div>
              <ul className="mt-4 flex-1 space-y-1.5 text-[12.5px]">
                {LIMITS.map(([k, l]) => <li key={k} className="flex justify-between"><span className="text-muted">{l}</span><span>{lim(p.limits?.[k] ?? -1)}</span></li>)}
                <li className="pt-2" />
                {Object.entries(FEATURE_LABELS).map(([k, l]) => <li key={k} className={cn('flex items-center gap-2', !p.features.includes(k) && 'text-subtle line-through decoration-line')}><Check className={cn('h-3.5 w-3.5', p.features.includes(k) ? 'text-good' : 'opacity-0')} />{l}</li>)}
              </ul>
              <Button className="mt-5 w-full" variant={p.id === s?.planId ? 'secondary' : 'primary'} disabled={current} onClick={() => openQuote(p)}>
                {current ? 'Current plan' : p.id === s?.planId ? (s?.status === 'ACTIVE' ? 'Switch cycle' : 'Renew') : n(price(p)) > n(price(plans.find((x: any) => x.id === s?.planId) ?? {})) ? 'Upgrade' : 'Choose plan'}
              </Button>
            </Card>
          );
        })}
      </div>

      <div className="mt-8 grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <DataTable id="sub-payments" rows={payments} pageSize={10} searchable={false} toolbar={<h3 className="label">Payments</h3>} columns={[
            { key: 'paymentRef', label: 'Reference' }, { key: 'createdAt', label: 'Date', render: (r) => dateTime(r.createdAt) }, { key: 'planName', label: 'Plan', render: (r) => `${r.planName} · ${humanize(r.billingCycle)}` },
            { key: 'purpose', label: 'Type', render: (r) => humanize(r.purpose) }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => <div>{money(r.amount)}{n(r.prorationCredit) > 0 && <div className="text-[10.5px] text-subtle">−{money(r.prorationCredit)} credit</div>}</div> },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'invoiceNumber', label: 'Invoice' },
            { key: 'a', label: '', render: (r) => r.status === 'PENDING' && <Button size="sm" onClick={() => setPayment(r)}>Complete payment</Button> },
          ]} />
          <DataTable className="mt-4" id="sub-invoices" rows={invoices} pageSize={10} searchable={false} toolbar={<h3 className="label">Invoices & credit notes</h3>} columns={[
            { key: 'invoiceNumber', label: 'Number' }, { key: 'type', label: 'Type', render: (r) => <Badge tone={r.type === 'CREDIT_NOTE' ? 'warn' : 'info'}>{humanize(r.type)}</Badge> }, { key: 'issuedAt', label: 'Issued', render: (r) => date(r.issuedAt) },
            { key: 'amount', label: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'taxAmount', label: 'GST', align: 'right', render: (r) => money(r.taxAmount) }, { key: 'total', label: 'Total', align: 'right', render: (r) => <b>{money(r.total)}</b> },
          ]} />
        </div>
        <Card reveal={false}><CardHeader title="Subscription history" />
          <ol className="relative space-y-4 px-5 pb-5 before:absolute before:bottom-5 before:left-[27px] before:top-0 before:w-px before:bg-line">
            {events.map((ev: any, i: number) => (
              <li key={i} className="relative flex gap-3 pl-1"><span className="z-[1] mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-accent ring-4 ring-panel" />
                <div className="text-[12.5px]"><div className="font-medium">{humanize(ev.type)}</div><div className="text-subtle">{ev.fromPlan && ev.toPlan && ev.fromPlan !== ev.toPlan ? `${ev.fromPlan} → ${ev.toPlan} · ` : ev.toPlan ? `${ev.toPlan} · ` : ''}{ago(ev.createdAt)}</div></div></li>
            ))}
            {!events.length && <li className="text-[12.5px] text-muted">No events yet.</li>}
          </ol>
        </Card>
      </div>

      <Modal open={!!quote} onClose={() => setQuote(null)} size="sm" title={quote ? `${quote.plan.name} · ${humanize(cycle)}` : ''}
        footer={<><Button variant="ghost" onClick={() => setQuote(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={checkout}>{quote?.data.scheduled ? 'Schedule change' : 'Continue to payment'}</Button></>}>
        {quote && (quote.data.scheduled
          ? <p className="text-[13px]">This is a downgrade. It takes effect at the end of your current period ({date(quote.data.periodStart)}); no payment is due today. Existing projects and data stay intact — only new creation above the new limits is blocked.</p>
          : <div className="space-y-2 text-[13px]">
              <div className="flex justify-between"><span className="text-muted">Plan price</span><span>{money(quote.data.grossAmount)}</span></div>
              {n(quote.data.prorationCredit) > 0 && <div className="flex justify-between text-good"><span>Unused time credit</span><span>−{money(quote.data.prorationCredit)}</span></div>}
              <div className="flex justify-between border-t border-line pt-2 text-[15px] font-semibold"><span>Due today</span><span>{money(quote.data.amount)}</span></div>
              <p className="pt-1 text-[12px] text-muted">New period: {date(quote.data.periodStart)} – {date(quote.data.periodEnd)} · {humanize(quote.data.purpose)}</p>
            </div>)}
      </Modal>

      <Modal open={!!payment} onClose={() => !busy && setPayment(null)} size="sm" title="Test payment">
        {payment && (
          <div className="text-center">
            <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl gradient-accent text-white"><CreditCard className="h-5 w-5" /></div>
            <div className="text-[12px] uppercase tracking-wider text-subtle">Dummy gateway · no real money moves</div>
            <div className="mt-2 text-3xl font-semibold">{money(payment.amount)}</div>
            <div className="text-[12.5px] text-muted">{payment.planName ?? ''} · Ref {payment.paymentRef}</div>
            <p className="mx-auto mt-4 max-w-xs text-[12px] text-muted">Choose an outcome. The result is delivered to the server as a signed webhook — exactly as a real gateway would.</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <Button loading={busy} onClick={() => complete('FAILED')} icon={<X className="h-4 w-4" />}>Simulate failure</Button>
              <Button variant="primary" loading={busy} onClick={() => complete('SUCCESS')} icon={<Check className="h-4 w-4" />}>Pay successfully</Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

// ───────────── Support ─────────────
export function SupportPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [tab, setTab] = useState<'tickets' | 'access'>('tickets');
  const tickets = useGet<any[]>('/company/support/tickets');
  const grants = useGet<any[]>(tab === 'access' ? '/company/support/access' : null);
  const log = useGet<any[]>(tab === 'access' ? '/company/support/access-log' : null);
  const [create, setCreate] = useState(false);
  const [grant, setGrant] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const reload = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/support') });
  const activeGrant = (grants.data ?? []).find((g) => !g.revokedAt && new Date(g.expiresAt) > new Date());
  return (
    <>
      <PageHeader title="Support" subtitle="Raise tickets with the Structura team and control their access to your account"
        actions={tab === 'tickets' ? <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>New ticket</Button> : <Button variant="primary" icon={<KeyRound className="h-4 w-4" />} disabled={!!activeGrant} onClick={() => setGrant(true)}>Grant support access</Button>} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'tickets', label: 'Tickets', count: tickets.data?.filter((t) => !['RESOLVED', 'CLOSED'].includes(t.status)).length }, { value: 'access', label: 'Support access' }]} />
      {tab === 'tickets' ? (
        <DataTable id="my-tickets" rows={tickets.data ?? []} loading={tickets.isLoading} onRowClick={(r) => setOpen(r.id)}
          empty={<div className="py-10 text-center"><LifeBuoy className="mx-auto mb-2 h-6 w-6 text-subtle" /><p className="text-muted">No tickets yet — we're here when you need us.</p></div>}
          columns={[{ key: 'ticketNumber', label: 'Ticket' }, { key: 'subject', label: 'Subject', className: 'max-w-sm truncate' }, { key: 'priority', label: 'Priority', render: (r) => <StatusBadge status={r.priority} /> },
            { key: 'messages', label: 'Replies', align: 'right' }, { key: 'createdAt', label: 'Opened', render: (r) => ago(r.createdAt) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />
      ) : (
        <div className="space-y-4">
          <Card className={cn('flex flex-wrap items-center gap-4 p-5', activeGrant ? 'border-warn/40' : '')} reveal={false}>
            <span className={cn('grid h-11 w-11 place-items-center rounded-2xl', activeGrant ? 'bg-warn/15 text-warn' : 'bg-good/15 text-good')}>{activeGrant ? <ShieldOff className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{activeGrant ? 'Support access is active' : 'Support cannot access your account'}</div>
              <div className="text-[12.5px] text-muted">{activeGrant ? `Read-only access expires ${dateTime(activeGrant.expiresAt)} · ${activeGrant.reason}` : 'Structura staff can only view your data after you grant time-limited, read-only access. Every action is logged below.'}</div>
            </div>
            {activeGrant && <Button icon={<Trash2 className="h-4 w-4" />} onClick={async () => { if ((await confirm({ title: 'Revoke support access now?', tone: 'danger', confirmLabel: 'Revoke' })).ok) { await api.post(`/company/support/access/${activeGrant.id}/revoke`); toast.success('Access revoked — active support sessions were ended'); reload(); } }}>Revoke now</Button>}
          </Card>
          <DataTable id="grants" rows={grants.data ?? []} loading={grants.isLoading} searchable={false} toolbar={<h3 className="label">Access grants</h3>} columns={[
            { key: 'createdAt', label: 'Granted', render: (r) => dateTime(r.createdAt) }, { key: 'grantedByName', label: 'By' }, { key: 'reason', label: 'Reason', className: 'max-w-xs truncate' },
            { key: 'expiresAt', label: 'Expires', render: (r) => dateTime(r.expiresAt) }, { key: 'actions', label: 'Actions logged', align: 'right' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.revokedAt ? 'REVOKED' : new Date(r.expiresAt) < new Date() ? 'EXPIRED' : 'ACTIVE'} /> },
          ]} />
          <DataTable id="support-log" rows={log.data ?? []} loading={log.isLoading} toolbar={<h3 className="label">Support access log</h3>} columns={[
            { key: 'createdAt', label: 'When', render: (r) => dateTime(r.createdAt) }, { key: 'actorName', label: 'Staff member' }, { key: 'action', label: 'Action', render: (r) => humanize(r.action) },
            { key: 'entityType', label: 'Record', render: (r) => humanize(r.entityType) }, { key: 'ipAddress', label: 'IP' },
          ]} />
        </div>
      )}
      <FormModal open={create} onClose={() => setCreate(false)} title="New support ticket" fields={[{ name: 'subject', label: 'Subject', required: true, span: 2 }, { name: 'priority', label: 'Priority', type: 'select', options: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], required: true }, { name: 'description', label: 'Describe the issue', type: 'textarea', required: true }]}
        initial={{ priority: 'MEDIUM' }} onSubmit={async (v) => { await api.post('/company/support/tickets', v); toast.success('Ticket created'); reload(); }} />
      <FormModal open={grant} onClose={() => setGrant(false)} size="md" title="Grant support access" description="Support staff get read-only access for the selected time. They cannot create, edit or delete anything, and you can revoke access at any time."
        fields={[{ name: 'hours', label: 'Duration', type: 'select', options: [{ value: '1', label: '1 hour' }, { value: '4', label: '4 hours' }, { value: '24', label: '24 hours' }, { value: '72', label: '3 days' }], required: true }, { name: 'reason', label: 'Reason / ticket reference', type: 'textarea', required: true }]}
        initial={{ hours: '4' }} submitLabel="Grant access" onSubmit={async (v) => { await api.post('/company/support/access', { hours: Number(v.hours), reason: v.reason }); toast.success('Support access granted'); reload(); }} />
      <TicketDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function TicketDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useGet<any>(id ? `/company/support/tickets/${id}` : null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const t = q.data?.ticket;
  const send = async () => {
    if (!msg.trim()) return;
    setBusy(true);
    try { await api.post(`/company/support/tickets/${id}/reply`, { message: msg.trim() }); setMsg(''); qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/company/support') }); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <Drawer open={!!id} onClose={onClose} title={t ? `${t.ticketNumber} · ${t.subject}` : 'Ticket'} subtitle={t && <span className="flex items-center gap-2"><StatusBadge status={t.priority} /><StatusBadge status={t.status} /> opened {ago(t.createdAt)}</span>}
      footer={t && t.status !== 'CLOSED' && <div className="flex w-full gap-2"><Textarea className="min-h-[44px] flex-1" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Write a reply…" /><Button variant="primary" loading={busy} icon={<Send className="h-4 w-4" />} onClick={send}>Send</Button></div>}>
      {t && <div className="space-y-3">
        <div className="rounded-xl border border-line bg-elevated p-4 text-[13px] whitespace-pre-wrap">{t.description}</div>
        {q.data.messages.map((m: any) => {
          const mine = m.authorRole === 'COMPANY_OWNER';
          return (
            <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
              <div className={cn('max-w-[85%] rounded-2xl px-4 py-2.5 text-[13px]', mine ? 'rounded-br-md bg-accent text-white' : 'rounded-bl-md border border-line bg-panel')}>
                <div className="whitespace-pre-wrap">{m.message}</div>
                <div className={cn('mt-1 text-[10.5px]', mine ? 'text-white/70' : 'text-subtle')}>{mine ? 'You' : `${m.authorName} · Structura support`} · {ago(m.createdAt)}</div>
              </div>
            </div>
          );
        })}
      </div>}
    </Drawer>
  );
}
