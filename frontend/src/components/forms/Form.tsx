import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useGet } from '@/hooks/useApi';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { money } from '@/lib/format';
import { Button, Field, Input, Select, Switch, Textarea } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/overlay';

export type FieldType = 'text' | 'email' | 'tel' | 'number' | 'money' | 'date' | 'select' | 'textarea' | 'switch' | 'entity' | 'password' | 'time' | 'multiselect';
export interface FieldDef {
  name: string;
  label: string;
  type?: FieldType;
  options?: Array<string | { value: string; label: string }>;
  endpoint?: string;
  params?: Record<string, unknown>;
  optionLabel?: (r: any) => string;
  required?: boolean;
  span?: 1 | 2;
  placeholder?: string;
  hint?: string;
  step?: string;
  showIf?: (v: Record<string, any>) => boolean;
  disabled?: boolean;
}

/** Async option list from an API endpoint (`?all=1` lists or plain arrays). */
export function EntitySelect({ endpoint, params, value, onChange, placeholder = 'Select…', optionLabel, disabled, filter, className }: {
  endpoint: string; params?: Record<string, unknown>; value: string | null | undefined; onChange: (v: string, row?: any) => void; placeholder?: string; optionLabel?: (r: any) => string; disabled?: boolean; filter?: (r: any) => boolean; className?: string;
}) {
  const q = useGet<any>(endpoint, { all: 1, ...params }, { staleTime: 30_000 });
  const rows: any[] = useMemo(() => {
    const d = q.data;
    const list = Array.isArray(d) ? d : d?.items ?? [];
    return filter ? list.filter(filter) : list;
  }, [q.data, filter]);
  const label = optionLabel ?? ((r: any) => (r.code ? `${r.name} · ${r.code}` : r.name ?? r.title ?? r.id));
  return (
    <Select className={className} value={value ?? ''} disabled={disabled || q.isLoading} onChange={(e) => onChange(e.target.value, rows.find((r) => r.id === e.target.value))}
      placeholder={q.isLoading ? 'Loading…' : placeholder} options={rows.map((r) => ({ value: r.id, label: label(r) }))} />
  );
}

export function FieldInput({ f, value, onChange }: { f: FieldDef; value: any; onChange: (v: any) => void }) {
  switch (f.type) {
    case 'textarea': return <Textarea value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} disabled={f.disabled} />;
    case 'select': return <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)} options={f.options ?? []} placeholder={f.required ? undefined : f.placeholder ?? '—'} disabled={f.disabled} />;
    case 'entity': return <EntitySelect endpoint={f.endpoint!} params={f.params} value={value} onChange={onChange} optionLabel={f.optionLabel} placeholder={f.placeholder} disabled={f.disabled} />;
    case 'switch': return <div className="pt-1"><Switch checked={!!value} onChange={onChange} label={f.placeholder} /></div>;
    case 'money': return <div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle">₹</span><Input type="number" step="0.01" min="0" className="pl-7" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={f.disabled} /></div>;
    case 'number': return <Input type="number" step={f.step ?? 'any'} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} disabled={f.disabled} />;
    case 'date': return <Input type="date" value={value ? String(value).slice(0, 10) : ''} onChange={(e) => onChange(e.target.value)} disabled={f.disabled} />;
    default: return <Input type={f.type ?? 'text'} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} disabled={f.disabled} />;
  }
}

/** Normalises form values before sending: '' → null, numeric strings → numbers. */
export function cleanValues(fields: FieldDef[], v: Record<string, any>) {
  const out: Record<string, any> = { ...v };
  for (const f of fields) {
    const x = out[f.name];
    if (x === '' || x === undefined) out[f.name] = f.type === 'switch' ? false : null;
    else if ((f.type === 'number' || f.type === 'money') && x !== null) out[f.name] = Number(x);
  }
  return out;
}

export function FormGrid({ fields, values, setValue, errors }: { fields: FieldDef[]; values: Record<string, any>; setValue: (k: string, v: any) => void; errors: Record<string, string[]> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.filter((f) => !f.showIf || f.showIf(values)).map((f) => (
        <Field key={f.name} label={f.label} required={f.required} hint={f.hint} error={errors[f.name]?.[0]} className={cn((f.span === 2 || f.type === 'textarea') && 'sm:col-span-2')}>
          <FieldInput f={f} value={values[f.name]} onChange={(v) => setValue(f.name, v)} />
        </Field>
      ))}
    </div>
  );
}

export function useFormState(initial: Record<string, any>, deps: unknown[] = []) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setValues(initial); setErrors({}); }, deps);
  return {
    values, setValues, errors, setErrors,
    setValue: (k: string, v: any) => { setValues((s) => ({ ...s, [k]: v })); setErrors((e) => ({ ...e, [k]: [] })); },
    handleError: (e: unknown) => { if (e instanceof ApiError) setErrors(e.fieldErrors); },
  };
}

export function FormModal({ open, onClose, title, description, fields, initial = {}, onSubmit, submitLabel = 'Save', size = 'lg', children }: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; fields: FieldDef[]; initial?: Record<string, any>;
  onSubmit: (values: Record<string, any>) => Promise<unknown>; submitLabel?: string; size?: 'sm' | 'md' | 'lg' | 'xl'; children?: ReactNode;
}) {
  const s = useFormState(initial, [open]);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try { await onSubmit(cleanValues(fields, s.values)); onClose(); } catch (err) { s.handleError(err); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={title} description={description} size={size}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => submit()}>{submitLabel}</Button></>}>
      <form onSubmit={submit}>
        <FormGrid fields={fields} values={s.values} setValue={s.setValue} errors={s.errors} />
        {children}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

// ───────────── Line items editor ─────────────
export interface LineCol { key: string; label: string; type?: 'text' | 'number' | 'money' | 'entity' | 'select'; endpoint?: string; options?: Array<string | { value: string; label: string }>; width?: string; onPick?: (row: any, line: any) => Record<string, unknown> }
export function LineItems({ cols, lines, onChange, newLine, total, footer, minRows = 1 }: { cols: LineCol[]; lines: any[]; onChange: (l: any[]) => void; newLine: () => any; total?: (l: any) => number; footer?: ReactNode; minRows?: number }) {
  const set = (i: number, patch: Record<string, unknown>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full min-w-[720px] text-left">
        <thead className="bg-panel/80"><tr>{cols.map((c) => <th key={c.key} className="px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-subtle" style={{ width: c.width }}>{c.label}</th>)}{total && <th className="px-2 text-right text-[11px] font-semibold uppercase text-subtle">Total</th>}<th className="w-10" /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-line/70 animate-fade-in">
              {cols.map((c) => (
                <td key={c.key} className="px-1.5 py-1.5">
                  {c.type === 'entity' ? <EntitySelect endpoint={c.endpoint!} value={l[c.key]} onChange={(v, row) => set(i, { [c.key]: v, ...(c.onPick && row ? c.onPick(row, l) : {}) })} />
                    : c.type === 'select' ? <Select value={l[c.key] ?? ''} onChange={(e) => set(i, { [c.key]: e.target.value })} options={c.options ?? []} />
                    : <Input type={c.type === 'number' || c.type === 'money' ? 'number' : 'text'} step="any" value={l[c.key] ?? ''} onChange={(e) => set(i, { [c.key]: e.target.value })} className="h-8" />}
                </td>
              ))}
              {total && <td className="whitespace-nowrap px-2 text-right text-[13px] tabular-nums">{money(total(l))}</td>}
              <td className="px-1"><Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={lines.length <= minRows} onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label="Remove line"><Trash2 className="h-3.5 w-3.5" /></Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between border-t border-line px-3 py-2">
        <Button type="button" size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => onChange([...lines, newLine()])}>Add line</Button>
        {footer}
      </div>
    </div>
  );
}
