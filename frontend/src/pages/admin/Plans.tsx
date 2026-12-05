import { useState } from 'react';
import { Check, Edit3, Plus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useGet } from '@/hooks/useApi';
import { Badge, Button, Card, Field, Input, Select, StatusBadge, Switch, Textarea } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { Modal } from '@/components/ui/overlay';
import { useFormState } from '@/components/forms/Form';

const FEATURE_LABELS: Record<string, string> = {
  boq: 'BOQ & estimation', inventory: 'Advanced inventory (multi-warehouse, transfers, verification)', purchases: 'Purchase management', payroll: 'Payroll', costing: 'Project costing',
  advanced_reports: 'Advanced reports', documents: 'Document management', exports: 'PDF / Excel / CSV export', advanced_analytics: 'Advanced analytics',
};
const LIMITS: Array<[string, string]> = [['maxProjects', 'Active projects'], ['maxSites', 'Construction sites'], ['maxSupervisors', 'Supervisor accounts'], ['maxStorageMb', 'Storage (MB)']];
const lim = (v: number) => (Number(v) < 0 ? 'Unlimited' : Number(v).toLocaleString('en-IN'));

export function PlansPage() {
  const plans = useGet<any[]>('/admin/plans');
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Subscription plans" subtitle="Plans, pricing, usage limits and feature entitlements — nothing is hardcoded" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>New plan</Button>} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(plans.data ?? []).map((p, i) => (
          <Card key={p.id} hover delay={i * 60} className={cn('flex flex-col p-6', p.code === 'PROFESSIONAL' && 'border-accent/40')}>
            <div className="flex items-start justify-between">
              <div><h3 className="text-lg font-semibold">{p.name}</h3><p className="text-[12px] text-subtle">{p.code}</p></div>
              <StatusBadge status={p.status} />
            </div>
            <p className="mt-2 min-h-[38px] text-[12.5px] text-muted">{p.description}</p>
            <div className="mt-4 flex items-baseline gap-1"><span className="text-3xl font-semibold tracking-tight">{money(p.monthlyPrice, { decimals: false })}</span><span className="text-muted">/month</span></div>
            <p className="text-[12px] text-subtle">{money(p.annualPrice, { decimals: false })}/year{p.quarterlyPrice ? ` · ${money(p.quarterlyPrice, { decimals: false })}/quarter` : ''} · {p.trialDays}-day trial</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              {LIMITS.map(([k, l]) => <div key={k} className="rounded-xl bg-elevated px-3 py-2"><div className="text-[11px] text-subtle">{l}</div><div className="text-[13px] font-medium">{lim(p.limits?.[k] ?? -1)}</div></div>)}
            </div>
            <ul className="mt-5 flex-1 space-y-1.5">
              {Object.keys(FEATURE_LABELS).map((f) => (
                <li key={f} className={cn('flex items-center gap-2 text-[12.5px]', p.features.includes(f) ? 'text-fg' : 'text-subtle line-through')}>
                  <Check className={cn('h-3.5 w-3.5', p.features.includes(f) ? 'text-good' : 'opacity-30')} />{FEATURE_LABELS[f]}
                </li>
              ))}
            </ul>
            <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
              <span className="flex items-center gap-1.5 text-[12px] text-muted"><Users className="h-3.5 w-3.5" />{p.subscribers} companies</span>
              <Button size="sm" icon={<Edit3 className="h-3.5 w-3.5" />} onClick={() => setEdit(p)}>Edit</Button>
            </div>
          </Card>
        ))}
      </div>
      <PlanEditor plan={edit} onClose={() => setEdit(null)} />
    </>
  );
}

function PlanEditor({ plan, onClose }: { plan: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const init = plan?.id ? { ...plan } : { name: '', code: '', description: '', monthlyPrice: 0, quarterlyPrice: '', annualPrice: 0, currency: 'INR', trialDays: 14, status: 'DRAFT', displayOrder: 10, limits: { maxProjects: 5, maxSites: 10, maxSupervisors: 5, maxStorageMb: 5120 }, features: [] };
  const s = useFormState(init, [plan]);
  const [busy, setBusy] = useState(false);
  const v = s.values;
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...v, monthlyPrice: Number(v.monthlyPrice), annualPrice: Number(v.annualPrice), quarterlyPrice: v.quarterlyPrice === '' || v.quarterlyPrice === null ? null : Number(v.quarterlyPrice), trialDays: Number(v.trialDays), displayOrder: Number(v.displayOrder),
        limits: Object.fromEntries(LIMITS.map(([k]) => [k, Number(v.limits?.[k] ?? -1)])) };
      if (plan?.id) await api.put(`/admin/plans/${plan.id}`, body); else await api.post('/admin/plans', body);
      toast.success('Plan saved'); qc.invalidateQueries({ queryKey: ['/admin/plans'] }); onClose();
    } catch (e) { s.handleError(e); toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const e = (k: string) => s.errors[k]?.[0];
  return (
    <Modal open={!!plan} onClose={onClose} size="lg" title={plan?.id ? `Edit ${plan.name}` : 'New subscription plan'} description="Limit −1 means unlimited. Downgrades never delete existing records."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save plan</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Name" required error={e('name')}><Input value={v.name} onChange={(x) => s.setValue('name', x.target.value)} /></Field>
        <Field label="Code" required error={e('code')} hint="UPPERCASE_WITH_UNDERSCORES"><Input value={v.code} onChange={(x) => s.setValue('code', x.target.value.toUpperCase())} /></Field>
        <Field label="Status"><Select value={v.status} onChange={(x) => s.setValue('status', x.target.value)} options={['DRAFT', 'PUBLISHED', 'ARCHIVED', 'INACTIVE']} /></Field>
        <Field label="Description" className="sm:col-span-3"><Textarea value={v.description ?? ''} onChange={(x) => s.setValue('description', x.target.value)} /></Field>
        <Field label="Monthly price (₹)" error={e('monthlyPrice')}><Input type="number" value={v.monthlyPrice} onChange={(x) => s.setValue('monthlyPrice', x.target.value)} /></Field>
        <Field label="Quarterly price (₹)" hint="Leave blank if not offered"><Input type="number" value={v.quarterlyPrice ?? ''} onChange={(x) => s.setValue('quarterlyPrice', x.target.value)} /></Field>
        <Field label="Annual price (₹)" error={e('annualPrice')}><Input type="number" value={v.annualPrice} onChange={(x) => s.setValue('annualPrice', x.target.value)} /></Field>
        <Field label="Trial days"><Input type="number" value={v.trialDays} onChange={(x) => s.setValue('trialDays', x.target.value)} /></Field>
        <Field label="Display order"><Input type="number" value={v.displayOrder} onChange={(x) => s.setValue('displayOrder', x.target.value)} /></Field>
        <Field label="Currency"><Input value={v.currency} onChange={(x) => s.setValue('currency', x.target.value)} /></Field>
      </div>
      <h4 className="label mb-2 mt-6">Usage limits</h4>
      <div className="grid gap-3 sm:grid-cols-4">
        {LIMITS.map(([k, l]) => <Field key={k} label={l}><Input type="number" value={v.limits?.[k] ?? -1} onChange={(x) => s.setValue('limits', { ...v.limits, [k]: x.target.value })} /></Field>)}
      </div>
      <h4 className="label mb-2 mt-6">Feature entitlements</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        {Object.entries(FEATURE_LABELS).map(([k, l]) => (
          <div key={k} className="rounded-xl border border-line px-3 py-2"><Switch checked={v.features?.includes(k)} onChange={(on) => s.setValue('features', on ? [...(v.features ?? []), k] : v.features.filter((f: string) => f !== k))} label={<span className="text-[12.5px]">{l}</span>} /></div>
        ))}
      </div>
      {plan?.id && plan.subscribers > 0 && <Badge tone="warn" className="mt-4">{plan.subscribers} companies use this plan — changes apply to their entitlements immediately</Badge>}
    </Modal>
  );
}
