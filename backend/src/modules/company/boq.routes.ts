import { Router } from 'express';
import { z } from 'zod';
import { boqItemSchema, boqReviseSchema, boqSchema, budgetSchema } from '../../shared';
import { route, type Ctx } from '../../core/http';
import { insert, many, mustFind, one } from '../../core/sql';
import { badRequest, conflict, notFound } from '../../core/errors';
import { round2, sum2 } from '../../core/money';

const owner = route({ roles: ['COMPANY_OWNER'], feature: 'boq' });
const ownerBudget = route({ roles: ['COMPANY_OWNER'] });
type Item = z.infer<typeof boqItemSchema>;

/** BOQ calculation engine: Quantity × Unit Rate = Base; components, tax, discount, contingency. */
export function calculateBoq(items: Item[], discountPct: number, contingencyPct: number) {
  const lines = items.map((i, idx) => {
    const unitRate = round2(i.materialRate + i.labourRate + i.equipmentRate + i.otherRate);
    const base = round2(i.quantity * unitRate);
    const tax = round2((base * i.taxPct) / 100);
    return { ...i, sortOrder: idx, unitRate, baseAmount: base, taxAmount: tax, total: round2(base + tax) };
  });
  const comp = (k: 'materialRate' | 'labourRate' | 'equipmentRate' | 'otherRate') => sum2(items.map((i) => i.quantity * i[k]));
  const subtotal = sum2(lines.map((l) => l.baseAmount));
  const discount = round2((subtotal * discountPct) / 100);
  const contingency = round2(((subtotal - discount) * contingencyPct) / 100);
  const tax = sum2(lines.map((l) => l.taxAmount));
  return {
    lines,
    totals: {
      materialTotal: comp('materialRate'), labourTotal: comp('labourRate'), equipmentTotal: comp('equipmentRate'), otherTotal: comp('otherRate'),
      subtotal, discountAmount: discount, contingencyAmount: contingency, taxTotal: tax, grandTotal: round2(subtotal - discount + contingency + tax),
    },
  };
}

async function writeItems(ctx: Ctx, versionId: string, lines: ReturnType<typeof calculateBoq>['lines'], previous?: any[]) {
  for (const l of lines) {
    const prev = previous?.find((p) => (l.itemCode && p.itemCode === l.itemCode) || p.description === l.description);
    await insert(ctx.db, 'boq_items', {
      companyId: ctx.companyId, boqVersionId: versionId, sortOrder: l.sortOrder, category: l.category, itemCode: l.itemCode, description: l.description, quantity: l.quantity,
      unit: l.unit, materialRate: l.materialRate, labourRate: l.labourRate, equipmentRate: l.equipmentRate, otherRate: l.otherRate, unitRate: l.unitRate,
      baseAmount: l.baseAmount, taxPct: l.taxPct, taxAmount: l.taxAmount, total: l.total, stageId: l.stageId, materialId: l.materialId,
      previousQuantity: prev ? prev.quantity : null, previousRate: prev ? prev.unitRate : null,
    });
  }
}

export const boqRouter = Router();

boqRouter.get('/', owner(async (ctx) => {
  const { projectId } = ctx.query(z.object({ projectId: z.string().uuid().optional() }));
  return many(ctx.db, `select v.*, p.name as project_name, p.code as project_code, u.name as created_by_name, a.name as approved_by_name,
      (select count(*) from app.boq_items i where i.boq_version_id = v.id)::int as items
    from app.boq_versions v join app.projects p on p.id = v.project_id left join app.users u on u.id = v.created_by left join app.users a on a.id = v.approved_by
    where v.company_id = $1 ${projectId ? 'and v.project_id = $2' : ''} order by p.name, v.version desc`, projectId ? [ctx.companyId, projectId] : [ctx.companyId]);
}));

boqRouter.get('/consumption-variance', owner(async (ctx) => {
  const { projectId } = ctx.query(z.object({ projectId: z.string().uuid() }));
  return many(ctx.db, `with planned as (
      select i.material_id, sum(i.quantity) as planned_qty, sum(i.quantity * i.material_rate) as planned_value from app.boq_items i
      join app.boq_versions v on v.id = i.boq_version_id and v.status = 'APPROVED' and v.project_id = $1 where i.material_id is not null group by i.material_id),
    actual as (
      select ci.material_id, sum(ci.quantity) as consumed, sum(ci.wastage) as wastage, sum(ci.value) as actual_value from app.material_consumption c
      join app.material_consumption_items ci on ci.consumption_id = c.id where c.project_id = $1 group by ci.material_id)
    select m.id as material_id, m.name, m.code, m.unit, coalesce(p.planned_qty,0) as planned_qty, coalesce(a.consumed,0) as consumed, coalesce(a.wastage,0) as wastage,
      coalesce(a.consumed,0) + coalesce(a.wastage,0) - coalesce(p.planned_qty,0) as variance_qty,
      case when coalesce(p.planned_qty,0) > 0 then round(((coalesce(a.consumed,0) + coalesce(a.wastage,0)) / p.planned_qty) * 100, 1) end as utilization_pct,
      coalesce(p.planned_value,0) as planned_value, coalesce(a.actual_value,0) as actual_value
    from planned p full outer join actual a on a.material_id = p.material_id join app.materials m on m.id = coalesce(p.material_id, a.material_id) order by m.name`, [projectId]);
}));

boqRouter.get('/:id', owner(async (ctx) => {
  const v = await one<any>(ctx.db, `select v.*, p.name as project_name, p.code as project_code from app.boq_versions v join app.projects p on p.id = v.project_id where v.id = $1 and v.company_id = $2`, [ctx.params.id, ctx.companyId]);
  if (!v) throw notFound('BOQ');
  const items = await many(ctx.db, `select i.*, ph.name as stage_name, m.name as material_name from app.boq_items i left join app.project_phases ph on ph.id = i.stage_id left join app.materials m on m.id = i.material_id where i.boq_version_id = $1 order by i.sort_order`, [v.id]);
  const history = await many(ctx.db, `select id, version, status, revision_reason, grand_total, created_at, approved_at from app.boq_versions where project_id = $1 order by version`, [v.projectId]);
  return { version: v, items, history };
}));

boqRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(boqSchema);
  await mustFind(ctx.db, 'projects', b.projectId, 'Project');
  const draft = await one(ctx.db, `select 1 from app.boq_versions where project_id = $1 and status = 'DRAFT'`, [b.projectId]);
  if (draft) throw conflict('This project already has a draft BOQ — edit it instead');
  const approved = await one(ctx.db, `select 1 from app.boq_versions where project_id = $1 and status = 'APPROVED'`, [b.projectId]);
  if (approved) throw conflict('An approved BOQ exists — create a revision instead');
  const { lines, totals } = calculateBoq(b.items, b.discountPct, b.contingencyPct);
  const next = await one<any>(ctx.db, 'select coalesce(max(version),0) + 1 as v from app.boq_versions where project_id = $1', [b.projectId]);
  const v = await insert(ctx.db, 'boq_versions', { companyId: ctx.companyId, projectId: b.projectId, title: b.title, version: next.v, discountPct: b.discountPct, contingencyPct: b.contingencyPct, ...totals, createdBy: ctx.userId });
  await writeItems(ctx, v.id, lines);
  await ctx.audit('BOQ_CREATED', 'boq_version', v.id, { grandTotal: totals.grandTotal }, { projectId: b.projectId });
  return v;
}));

boqRouter.put('/:id', owner(async (ctx) => {
  const b = ctx.body(boqSchema.omit({ projectId: true }).extend({ revisionReason: z.string().max(500).optional() }));
  const v = await mustFind<any>(ctx.db, 'boq_versions', ctx.params.id, 'BOQ', { lock: true });
  if (v.status !== 'DRAFT') throw conflict('Approved BOQs cannot be edited — create a revision');
  const prevItems = v.parentId ? await many(ctx.db, 'select * from app.boq_items where boq_version_id = $1', [v.parentId]) : undefined;
  await ctx.db.query('delete from app.boq_items where boq_version_id = $1', [v.id]);
  const { lines, totals } = calculateBoq(b.items, b.discountPct, b.contingencyPct);
  await writeItems(ctx, v.id, lines, prevItems);
  const cols = { title: b.title, discount_pct: b.discountPct, contingency_pct: b.contingencyPct, material_total: totals.materialTotal, labour_total: totals.labourTotal, equipment_total: totals.equipmentTotal,
    other_total: totals.otherTotal, subtotal: totals.subtotal, discount_amount: totals.discountAmount, contingency_amount: totals.contingencyAmount, tax_total: totals.taxTotal, grand_total: totals.grandTotal,
    revision_reason: b.revisionReason ?? v.revisionReason };
  const keys = Object.keys(cols);
  await ctx.db.query(`update app.boq_versions set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [v.id, ...Object.values(cols)]);
  await ctx.audit('BOQ_UPDATED', 'boq_version', v.id, { grandTotal: totals.grandTotal }, { projectId: v.projectId });
  return { ok: true, totals };
}));

boqRouter.post('/:id/approve', owner(async (ctx) => {
  const v = await mustFind<any>(ctx.db, 'boq_versions', ctx.params.id, 'BOQ', { lock: true });
  if (v.status !== 'DRAFT') throw conflict('Only draft BOQs can be approved');
  await ctx.db.query(`update app.boq_versions set status = 'SUPERSEDED' where project_id = $1 and status = 'APPROVED'`, [v.projectId]);
  await ctx.db.query(`update app.boq_versions set status = 'APPROVED', approved_by = $2, approved_at = now() where id = $1`, [v.id, ctx.userId]);
  await ctx.audit('BOQ_APPROVED', 'boq_version', v.id, { version: v.version, grandTotal: v.grandTotal }, { projectId: v.projectId });
  return { ok: true };
}));

boqRouter.post('/:id/revise', owner(async (ctx) => {
  const b = ctx.body(boqReviseSchema);
  const base = await mustFind<any>(ctx.db, 'boq_versions', ctx.params.id, 'BOQ');
  if (base.status !== 'APPROVED') throw conflict('Revisions are created from the approved BOQ');
  const draft = await one(ctx.db, `select id from app.boq_versions where project_id = $1 and status = 'DRAFT'`, [base.projectId]);
  if (draft) throw conflict('A draft revision already exists');
  const prevItems = await many(ctx.db, 'select * from app.boq_items where boq_version_id = $1', [base.id]);
  const { lines, totals } = calculateBoq(b.items, b.discountPct, b.contingencyPct);
  const next = await one<any>(ctx.db, 'select coalesce(max(version),0) + 1 as v from app.boq_versions where project_id = $1', [base.projectId]);
  const v = await insert(ctx.db, 'boq_versions', { companyId: ctx.companyId, projectId: base.projectId, title: base.title, version: next.v, parentId: base.id, revisionReason: b.reason,
    discountPct: b.discountPct, contingencyPct: b.contingencyPct, ...totals, createdBy: ctx.userId });
  await writeItems(ctx, v.id, lines, prevItems);
  await ctx.audit('BOQ_REVISION_CREATED', 'boq_version', v.id, { reason: b.reason, from: base.version }, { projectId: base.projectId });
  return v;
}));

boqRouter.get('/:id/compare', owner(async (ctx) => {
  const v = await mustFind<any>(ctx.db, 'boq_versions', ctx.params.id, 'BOQ');
  if (!v.parentId) return { version: v, rows: [] };
  const rows = await many(ctx.db, `select coalesce(n.item_code, o.item_code) as item_code, coalesce(n.description, o.description) as description, coalesce(n.unit, o.unit) as unit,
      o.quantity as previous_quantity, n.quantity as new_quantity, o.unit_rate as previous_rate, n.unit_rate as new_rate,
      coalesce(n.base_amount,0) - coalesce(o.base_amount,0) as cost_difference,
      case when o.id is null then 'ADDED' when n.id is null then 'REMOVED' when o.quantity <> n.quantity or o.unit_rate <> n.unit_rate then 'CHANGED' else 'UNCHANGED' end as change
    from (select * from app.boq_items where boq_version_id = $1) n
    full outer join (select * from app.boq_items where boq_version_id = $2) o on (n.item_code is not null and n.item_code = o.item_code) or (n.item_code is null and n.description = o.description)
    order by coalesce(n.sort_order, o.sort_order)`, [v.id, v.parentId]);
  const parent = await one(ctx.db, 'select version, grand_total from app.boq_versions where id = $1', [v.parentId]);
  return { version: v, parent, rows };
}));

/** Creates a new budget version from the BOQ cost components (excl. GST, which is recoverable). */
boqRouter.post('/:id/to-budget', owner(async (ctx) => {
  const v = await mustFind<any>(ctx.db, 'boq_versions', ctx.params.id, 'BOQ');
  if (v.status !== 'APPROVED') throw conflict('Only an approved BOQ can be converted into a budget');
  const items = await many<any>(ctx.db, 'select * from app.boq_items where boq_version_id = $1', [v.id]);
  const byStage = new Map<string | null, Record<string, number>>();
  for (const i of items) {
    const k = i.stageId ?? null;
    const r = byStage.get(k) ?? { MATERIAL: 0, LABOUR: 0, EQUIPMENT: 0, OTHER: 0 };
    r.MATERIAL += Number(i.quantity) * Number(i.materialRate);
    r.LABOUR += Number(i.quantity) * Number(i.labourRate);
    r.EQUIPMENT += Number(i.quantity) * Number(i.equipmentRate);
    r.OTHER += Number(i.quantity) * Number(i.otherRate);
    byStage.set(k, r);
  }
  const factor = 1 - Number(v.discountPct) / 100;
  const lines: any[] = [];
  for (const [stageId, r] of byStage) for (const [category, amt] of Object.entries(r)) if (amt > 0) lines.push({ stageId, siteId: null, category, amount: round2(amt * factor) });
  if (Number(v.contingencyAmount) > 0) lines.push({ stageId: null, siteId: null, category: 'OTHER', amount: Number(v.contingencyAmount) });
  return createBudgetVersion(ctx, v.projectId, lines, `From BOQ v${v.version}`);
}));

// ───────────── Budgets ─────────────
async function createBudgetVersion(ctx: Ctx, projectId: string, lines: { siteId?: string | null; stageId?: string | null; category: string; amount: number }[], reason?: string | null) {
  await mustFind(ctx.db, 'projects', projectId, 'Project');
  for (const l of lines) {
    if (l.siteId) { const s = await mustFind<any>(ctx.db, 'project_sites', l.siteId, 'Site'); if (s.projectId !== projectId) throw badRequest('Budget site must belong to the project'); }
    if (l.stageId) { const s = await mustFind<any>(ctx.db, 'project_phases', l.stageId, 'Stage'); if (s.projectId !== projectId) throw badRequest('Budget stage must belong to the project'); }
  }
  const next = await one<any>(ctx.db, 'select coalesce(max(version),0) + 1 as v from app.project_budgets where project_id = $1', [projectId]);
  await ctx.db.query(`update app.project_budgets set status = 'SUPERSEDED' where project_id = $1 and status = 'ACTIVE'`, [projectId]);
  const total = sum2(lines.map((l) => l.amount));
  const b = await insert(ctx.db, 'project_budgets', { companyId: ctx.companyId, projectId, version: next.v, reason: reason ?? (next.v === 1 ? 'Original budget' : 'Revision'), total, createdBy: ctx.userId });
  for (const l of lines) await insert(ctx.db, 'budget_lines', { companyId: ctx.companyId, budgetId: b.id, projectId, siteId: l.siteId ?? null, stageId: l.stageId ?? null, category: l.category, amount: l.amount });
  await ctx.audit(next.v === 1 ? 'BUDGET_APPROVED' : 'BUDGET_REVISED', 'project_budget', b.id, { total, version: next.v, reason }, { projectId });
  return b;
}

export const budgetsRouter = Router();
budgetsRouter.get('/', ownerBudget(async (ctx) => {
  const { projectId } = ctx.query(z.object({ projectId: z.string().uuid() }));
  const versions = await many(ctx.db, `select b.*, u.name as created_by_name from app.project_budgets b left join app.users u on u.id = b.created_by where b.project_id = $1 and b.company_id = $2 order by b.version desc`, [projectId, ctx.companyId]);
  const active = versions.find((v: any) => v.status === 'ACTIVE') as any;
  const lines = active ? await many(ctx.db, `select l.*, s.name as site_name, ph.name as stage_name from app.budget_lines l left join app.project_sites s on s.id = l.site_id
      left join app.project_phases ph on ph.id = l.stage_id where l.budget_id = $1 order by l.category`, [active.id]) : [];
  return { versions, active: active ?? null, lines };
}));
budgetsRouter.post('/', ownerBudget(async (ctx) => {
  const b = ctx.body(budgetSchema);
  return createBudgetVersion(ctx, b.projectId, b.lines, b.reason);
}));
