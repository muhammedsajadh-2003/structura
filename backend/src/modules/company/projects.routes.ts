import { Router } from 'express';
import { z } from 'zod';
import { DEFAULT_STAGES, listQuerySchema, projectSchema, siteSchema, stageSchema, taskSchema } from '../../shared';
import { route, type Ctx } from '../../core/http';
import { ListQuery, insert, many, mustFind, one, update } from '../../core/sql';
import { badRequest, conflict } from '../../core/errors';
import { nextFreeCode, nextNumber } from '../../core/numbering';
import { round2 } from '../../core/money';
import { assertWithinLimit } from '../../services/entitlement.service';
import { budgetVsActual, projectFinancials } from '../../services/costing.service';
import { recalcProjectCompletion } from '../../services/siteops.service';

const owner = route({ roles: ['COMPANY_OWNER'] });
const LIVE = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'DELAYED'];

// ───────────── Projects ─────────────
export const projectsRouter = Router();

projectsRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ type: z.string().optional(), clientId: z.string().optional(), budget: z.enum(['over', 'near']).optional() }));
  const lq = new ListQuery(`select * from (select p.*, c.name as client_name,
      (select count(*) from app.project_sites s where s.project_id = p.id and s.deleted_at is null)::int as sites,
      (select count(distinct a.supervisor_id) from app.site_supervisor_assignments a join app.project_sites s on s.id = a.site_id where s.project_id = p.id and a.revoked_at is null)::int as supervisors
    from app.projects p left join app.clients c on c.id = p.client_id) x`)
    .add('company_id = ?', ctx.companyId).add('deleted_at is null')
    .search(q.search, ['name', 'code', 'client_name', 'location'])
    .addIf(q.status, q.status === 'DELAYED' ? `(status = 'DELAYED' or (expected_end_date < current_date and status in ('PLANNING','ACTIVE','ON_HOLD')))` : 'status = ?', ...(q.status === 'DELAYED' ? [] : [q.status]))
    .addIf(q.type, 'type = ?', q.type)
    .addIf(q.clientId, 'client_id = ?::uuid', q.clientId);
  const all = ctx.req.query.all === '1' || !!q.budget;
  const page = all ? { items: await lq.all<any>(ctx.db, 'created_at desc'), total: 0, page: 1, pageSize: 0, pages: 1 } : await lq.page<any>(ctx.db, { ...q, sortable: { name: 'name', code: 'code', status: 'status', contractValue: 'contract_value', startDate: 'start_date', completion: 'completion_pct', createdAt: 'created_at' }, defaultSort: 'created_at' });
  const settings = await ctx.settings();
  const fin = await projectFinancials(ctx.db, ctx.companyId, page.items.map((p: any) => p.id), settings.budgetAlertThresholds);
  let items = page.items.map((p: any) => ({ ...p, financials: fin.get(p.id) }));
  if (q.budget === 'over') items = items.filter((p: any) => p.financials?.overBudget);
  if (q.budget === 'near') {
    const t = Math.min(...settings.budgetAlertThresholds.filter((x) => x < 100), 80);
    items = items.filter((p: any) => !p.financials?.overBudget && (p.financials?.budgetUtilization ?? 0) >= t);
  }
  return { ...page, items, total: all ? items.length : page.total };
}));

projectsRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(projectSchema);
  if (LIVE.includes(b.status)) await assertWithinLimit(ctx.db, await ctx.entitlements(), 'maxProjects');
  if (b.clientId) await mustFind(ctx.db, 'clients', b.clientId, 'Client');
  if (b.startDate && b.expectedEndDate && b.expectedEndDate < b.startDate) throw badRequest('Expected completion must be after the start date');
  const settings = await ctx.settings();
  const code = b.code || (await nextFreeCode(ctx.db, ctx.companyId, 'projects', 'PRJ', settings.projectPrefix));
  const p = await insert(ctx.db, 'projects', { ...b, code, companyId: ctx.companyId, createdBy: ctx.userId });
  let seq = 0;
  for (const name of DEFAULT_STAGES) await insert(ctx.db, 'project_phases', { companyId: ctx.companyId, projectId: p.id, name, sequence: ++seq });
  await insert(ctx.db, 'warehouses', { companyId: ctx.companyId, name: `Project Store — ${code}`, type: 'PROJECT', projectId: p.id });
  await ctx.audit('PROJECT_CREATED', 'project', p.id, { name: b.name, contractValue: b.contractValue }, { projectId: p.id });
  return p;
}));

projectsRouter.get('/:id', owner(async (ctx) => {
  const p = await mustFind<any>(ctx.db, 'projects', ctx.params.id, 'Project');
  const settings = await ctx.settings();
  const financials = (await projectFinancials(ctx.db, ctx.companyId, [p.id], settings.budgetAlertThresholds)).get(p.id);
  const client = p.clientId ? await one(ctx.db, 'select * from app.clients where id = $1', [p.clientId]) : null;
  const sites = await many(ctx.db, `select s.*, coalesce((select json_agg(json_build_object('id', u.id, 'name', u.name, 'assignmentId', a.id)) from app.site_supervisor_assignments a join app.users u on u.id = a.supervisor_id
        where a.site_id = s.id and a.revoked_at is null), '[]') as supervisors,
      (select count(*) from app.workers w where w.site_id = s.id and w.deleted_at is null and w.status = 'ACTIVE')::int as workers
      from app.project_sites s where s.project_id = $1 and s.deleted_at is null order by s.created_at`, [p.id]);
  const stages = await many(ctx.db, `select ph.*, (select count(*) from app.project_tasks t where t.stage_id = ph.id and t.deleted_at is null)::int as tasks,
      (select coalesce(round(avg(t.completion_pct), 1), 0) from app.project_tasks t where t.stage_id = ph.id and t.deleted_at is null) as completion
      from app.project_phases ph where ph.project_id = $1 order by ph.sequence`, [p.id]);
  const taskStats = await one(ctx.db, `select count(*)::int as total, count(*) filter (where status = 'COMPLETED')::int as completed, count(*) filter (where status = 'BLOCKED')::int as blocked,
      count(*) filter (where due_date < current_date and status <> 'COMPLETED')::int as overdue from app.project_tasks where project_id = $1 and deleted_at is null`, [p.id]);
  const milestones = await many(ctx.db, 'select * from app.project_milestones where project_id = $1 and active order by sequence', [p.id]);
  const variations = await many(ctx.db, 'select * from app.variation_orders where project_id = $1 order by vo_date desc', [p.id]);
  const purchases = await many(ctx.db, `select po.id, po.po_number, po.order_date, po.total, po.status, s.name as supplier_name from app.purchase_orders po join app.suppliers s on s.id = po.supplier_id where po.project_id = $1 order by po.order_date desc limit 10`, [p.id]);
  const expenses = await many(ctx.db, `select e.id, e.expense_number, e.expense_date, e.description, e.total, e.status, c.name as category from app.expenses e join app.expense_categories c on c.id = e.category_id where e.project_id = $1 order by e.expense_date desc limit 10`, [p.id]);
  const activity = await many(ctx.db, `select a.action, a.entity, a.created_at, a.details, u.name as actor_name from app.audit_logs a left join app.users u on u.id = a.actor_id where a.project_id = $1 order by a.created_at desc limit 25`, [p.id]);
  const labour = await one(ctx.db, `select count(distinct worker_id)::int as workers, count(*) filter (where status in ('PRESENT','HALF_DAY'))::int as man_days from app.attendance where project_id = $1`, [p.id]);
  const materials = await many(ctx.db, `select m.name, m.unit, sum(i.quantity) as consumed, sum(i.wastage) as wastage, sum(i.value) as value
      from app.material_consumption c join app.material_consumption_items i on i.consumption_id = c.id join app.materials m on m.id = i.material_id
      where c.project_id = $1 group by m.name, m.unit order by value desc limit 10`, [p.id]);
  return { project: p, client, financials, sites, stages, taskStats, milestones, variations, purchases, expenses, activity, labour, materials };
}));

projectsRouter.put('/:id', owner(async (ctx) => {
  const b = ctx.body(projectSchema);
  const p = await mustFind<any>(ctx.db, 'projects', ctx.params.id, 'Project', { lock: true });
  if (['COMPLETED', 'ARCHIVED'].includes(p.status) && b.status !== p.status) throw conflict('Closed projects can only be archived');
  if (!LIVE.includes(p.status) && LIVE.includes(b.status)) await assertWithinLimit(ctx.db, await ctx.entitlements(), 'maxProjects');
  if (b.status === 'COMPLETED' && p.status !== 'COMPLETED') throw badRequest('Use the project closure workflow to complete a project');
  const updated = await update(ctx.db, 'projects', p.id, { ...b, code: b.code || p.code, updatedBy: ctx.userId });
  await ctx.audit('PROJECT_UPDATED', 'project', p.id, { status: b.status, contractValue: b.contractValue }, { projectId: p.id });
  return updated;
}));

projectsRouter.patch('/:id/forecast', owner(async (ctx) => {
  const b = ctx.body(z.object({ estimatedCostToComplete: z.coerce.number().min(0).nullable() }));
  await ctx.db.query('update app.projects set estimated_cost_to_complete = $2 where id = $1 and company_id = $3', [ctx.params.id, b.estimatedCostToComplete, ctx.companyId]);
  await ctx.audit('PROJECT_FORECAST_UPDATED', 'project', ctx.params.id, b, { projectId: ctx.params.id });
  return { ok: true };
}));

projectsRouter.get('/:id/budget-vs-actual', owner(async (ctx) => budgetVsActual(ctx.db, ctx.companyId, ctx.params.id)));

async function closureChecks(ctx: Ctx, projectId: string) {
  const r = await one<any>(ctx.db, `select
      (select count(*) from app.project_tasks where project_id = $1 and deleted_at is null and status <> 'COMPLETED')::int as open_tasks,
      (select count(*) from app.project_tasks where project_id = $1 and deleted_at is null)::int as total_tasks,
      (select count(*) from app.material_requests where project_id = $1 and status in ('SUBMITTED','UNDER_REVIEW','APPROVED','PARTIALLY_APPROVED','PROCESSING','DISPATCHED'))::int as open_requests,
      (select count(*) from app.purchase_orders where project_id = $1 and status in ('DRAFT','APPROVED','ISSUED','PARTIALLY_RECEIVED'))::int as open_pos,
      (select coalesce(sum(b.value),0) from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id where (w.project_id = $1 or w.site_id in (select id from app.project_sites where project_id = $1)) and b.quantity > 0) as remaining_stock_value,
      (select count(*) from app.material_dispatches where project_id = $1 and status <> 'RECEIVED')::int as pending_dispatches,
      (select coalesce(sum(total - paid_amount),0) from app.supplier_invoices where project_id = $1 and status in ('UNPAID','PARTIALLY_PAID')) as supplier_balance,
      (select count(*) from app.expenses where project_id = $1 and status in ('PENDING_REVIEW','DRAFT','CORRECTION_REQUESTED'))::int as pending_expenses,
      (select count(*) from app.attendance_sheets where project_id = $1 and status <> 'FINALIZED')::int as unfinalized_attendance,
      (select coalesce(sum(total - paid_amount),0) from app.customer_invoices where project_id = $1 and status in ('ISSUED','PARTIALLY_PAID')) as customer_outstanding,
      (select count(*) from app.daily_site_reports where project_id = $1 and status = 'SUBMITTED')::int as unreviewed_reports`, [projectId]);
  const fin = (await projectFinancials(ctx.db, ctx.companyId, [projectId])).get(projectId)!;
  const item = (key: string, label: string, ok: boolean, detail: string) => ({ key, label, ok, detail });
  return {
    checks: [
      item('tasks', 'All major tasks completed', r.openTasks === 0, `${r.totalTasks - r.openTasks}/${r.totalTasks} tasks completed`),
      item('progress', 'Final progress recorded', Number(fin.completionPct) >= 100 || r.totalTasks === 0, `Completion ${fin.completionPct}%`),
      item('materials', 'Remaining materials accounted for', Number(r.remainingStockValue) === 0 && r.pendingDispatches === 0, `Stock value ₹${round2(Number(r.remainingStockValue))} · ${r.pendingDispatches} dispatch(es) not received`),
      item('requests', 'No open material requests / purchase orders', r.openRequests === 0 && r.openPos === 0, `${r.openRequests} request(s), ${r.openPos} PO(s) open`),
      item('suppliers', 'Supplier balances reviewed', Number(r.supplierBalance) === 0, `Outstanding ₹${round2(Number(r.supplierBalance))}`),
      item('wages', 'Worker wages reviewed', r.unfinalizedAttendance === 0, `${r.unfinalizedAttendance} attendance sheet(s) not finalized`),
      item('expenses', 'Expenses reviewed', r.pendingExpenses === 0, `${r.pendingExpenses} expense(s) pending`),
      item('customer', 'Customer outstanding reviewed', Number(r.customerOutstanding) === 0, `Outstanding ₹${round2(Number(r.customerOutstanding))}`),
      item('reports', 'Site reports reviewed', r.unreviewedReports === 0, `${r.unreviewedReports} report(s) awaiting review`),
    ],
    financials: fin,
  };
}

projectsRouter.get('/:id/closure-check', owner(async (ctx) => {
  await mustFind(ctx.db, 'projects', ctx.params.id, 'Project');
  return closureChecks(ctx, ctx.params.id);
}));

projectsRouter.post('/:id/close', owner(async (ctx) => {
  const b = ctx.body(z.object({ confirm: z.literal(true), notes: z.string().max(2000).optional().nullable(), acknowledgeWarnings: z.boolean().default(false) }));
  const p = await mustFind<any>(ctx.db, 'projects', ctx.params.id, 'Project', { lock: true });
  if (!LIVE.includes(p.status)) throw conflict('Project is not open');
  const c = await closureChecks(ctx, p.id);
  const failing = c.checks.filter((x) => !x.ok);
  if (failing.length && !b.acknowledgeWarnings) throw badRequest('Some closure checks are not satisfied', { failing });
  await ctx.db.query(`update app.projects set status = 'COMPLETED', actual_end_date = current_date, closed_at = now(), closure_notes = $2, closure_snapshot = $3, completion_pct = greatest(completion_pct, 0) where id = $1`,
    [p.id, b.notes ?? null, JSON.stringify({ checks: c.checks, financials: c.financials, closedBy: ctx.userId })]);
  await ctx.db.query(`update app.project_sites set status = 'COMPLETED' where project_id = $1`, [p.id]);
  await ctx.audit('PROJECT_CLOSED', 'project', p.id, { warnings: failing.map((f) => f.key), finalCost: c.financials.actualCost }, { projectId: p.id });
  return { ok: true, financials: c.financials };
}));

projectsRouter.post('/:id/archive', owner(async (ctx) => {
  const p = await mustFind<any>(ctx.db, 'projects', ctx.params.id, 'Project');
  if (!['COMPLETED', 'CANCELLED'].includes(p.status)) throw conflict('Only completed or cancelled projects can be archived');
  await ctx.db.query(`update app.projects set status = 'ARCHIVED' where id = $1`, [p.id]);
  await ctx.audit('PROJECT_ARCHIVED', 'project', p.id, {}, { projectId: p.id });
  return { ok: true };
}));

projectsRouter.get('/:id/timeline', owner(async (ctx) => {
  const p = await mustFind<any>(ctx.db, 'projects', ctx.params.id, 'Project');
  const stages = await many(ctx.db, 'select * from app.project_phases where project_id = $1 order by sequence', [p.id]);
  const tasks = await many(ctx.db, `select t.*, s.name as site_name, u.name as supervisor_name, d.title as depends_on_title, d.status as depends_on_status
      from app.project_tasks t left join app.project_sites s on s.id = t.site_id left join app.users u on u.id = t.supervisor_id left join app.project_tasks d on d.id = t.depends_on_id
      where t.project_id = $1 and t.deleted_at is null order by coalesce(t.start_date, t.due_date) nulls last, t.created_at`, [p.id]);
  const delays = await many(ctx.db, `select u.*, t.title as task_title, us.name as reported_by from app.site_progress_updates u left join app.project_tasks t on t.id = u.task_id join app.users us on us.id = u.created_by
      where u.project_id = $1 and u.is_delay order by u.work_date desc`, [p.id]);
  const milestones = await many(ctx.db, 'select * from app.project_milestones where project_id = $1 and active order by sequence', [p.id]);
  return { project: p, stages, tasks, delays, milestones };
}));

// Variation orders (revised contract value)
projectsRouter.post('/:id/variations', owner(async (ctx) => {
  const b = ctx.body(z.object({ description: z.string().trim().min(3).max(500), amount: z.coerce.number().refine((v) => v !== 0, 'Amount cannot be zero'), voDate: z.coerce.date().default(() => new Date()) }));
  const p = await mustFind<any>(ctx.db, 'projects', ctx.params.id, 'Project');
  const vo = await insert(ctx.db, 'variation_orders', { companyId: ctx.companyId, projectId: p.id, voNumber: await nextNumber(ctx.db, ctx.companyId, 'VO', 'VO'), ...b, createdBy: ctx.userId });
  await ctx.audit('VARIATION_ORDER_APPROVED', 'variation_order', vo.id, b, { projectId: p.id });
  return vo;
}));
projectsRouter.post('/:id/variations/:voId/cancel', owner(async (ctx) => {
  await ctx.db.query(`update app.variation_orders set status = 'CANCELLED' where id = $1 and project_id = $2 and company_id = $3`, [ctx.params.voId, ctx.params.id, ctx.companyId]);
  await ctx.audit('VARIATION_ORDER_CANCELLED', 'variation_order', ctx.params.voId, {}, { projectId: ctx.params.id });
  return { ok: true };
}));

// ───────────── Sites ─────────────
export const sitesRouter = Router();
sitesRouter.get('/', route({ roles: ['COMPANY_OWNER'] })(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select s.*, p.name as project_name, p.code as project_code,
      coalesce((select json_agg(json_build_object('id', u.id, 'name', u.name, 'assignmentId', a.id, 'startDate', a.start_date, 'endDate', a.end_date))
         from app.site_supervisor_assignments a join app.users u on u.id = a.supervisor_id where a.site_id = s.id and a.revoked_at is null), '[]') as supervisors,
      (select count(*) from app.workers w where w.site_id = s.id and w.deleted_at is null and w.status = 'ACTIVE')::int as workers,
      (select count(*) from app.attendance at where at.site_id = s.id and at.work_date = current_date and at.status in ('PRESENT','HALF_DAY'))::int as present_today,
      (select coalesce(sum(b.value),0) from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id where w.site_id = s.id) as stock_value,
      (select max(r.report_date) from app.daily_site_reports r where r.site_id = s.id and r.status <> 'DRAFT') as last_report_date
    from app.project_sites s join app.projects p on p.id = s.project_id and p.deleted_at is null) x`)
    .add('company_id = ?', ctx.companyId).add('deleted_at is null')
    .search(q.search, ['name', 'code', 'project_name', 'address'])
    .addIf(q.status, 'status = ?', q.status)
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId);
  if (ctx.req.query.all === '1') return { items: await lq.all(ctx.db, 'project_name, name') };
  return lq.page(ctx.db, { ...q, sortable: { name: 'name', project: 'project_name', status: 'status', createdAt: 'created_at' }, defaultSort: 'created_at' });
}));

sitesRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(siteSchema);
  const p = await mustFind<any>(ctx.db, 'projects', b.projectId, 'Project');
  if (!LIVE.includes(p.status)) throw conflict('Sites can only be added to open projects');
  if (b.status !== 'COMPLETED') await assertWithinLimit(ctx.db, await ctx.entitlements(), 'maxSites');
  const settings = await ctx.settings();
  const code = b.code || (await nextFreeCode(ctx.db, ctx.companyId, 'project_sites', 'SITE', settings.sitePrefix));
  const s = await insert(ctx.db, 'project_sites', { ...b, code, companyId: ctx.companyId, createdBy: ctx.userId });
  await insert(ctx.db, 'warehouses', { companyId: ctx.companyId, name: `Site Store — ${code}`, type: 'SITE', projectId: p.id, siteId: s.id, address: b.address });
  await ctx.audit('SITE_CREATED', 'project_site', s.id, { name: b.name }, { projectId: p.id, siteId: s.id });
  return s;
}));

sitesRouter.get('/:id', owner(async (ctx) => {
  const s = await mustFind<any>(ctx.db, 'project_sites', ctx.params.id, 'Site');
  const project = await one(ctx.db, 'select id, name, code, status from app.projects where id = $1', [s.projectId]);
  const supervisors = await many(ctx.db, `select a.id as assignment_id, a.start_date, a.end_date, a.created_at, u.id, u.name, u.email, u.phone from app.site_supervisor_assignments a join app.users u on u.id = a.supervisor_id where a.site_id = $1 and a.revoked_at is null`, [s.id]);
  const history = await many(ctx.db, `select a.*, u.name as supervisor_name from app.site_supervisor_assignments a join app.users u on u.id = a.supervisor_id where a.site_id = $1 order by a.created_at desc`, [s.id]);
  const stock = await many(ctx.db, `select m.id, m.name, m.code, m.unit, m.min_stock, b.quantity, b.value from app.stock_balances b join app.materials m on m.id = b.material_id join app.warehouses w on w.id = b.warehouse_id where w.site_id = $1 and b.quantity <> 0 order by m.name`, [s.id]);
  const workers = await many(ctx.db, `select id, code, name, category, status from app.workers where site_id = $1 and deleted_at is null order by name`, [s.id]);
  return { site: s, project, supervisors, history, stock, workers };
}));

sitesRouter.put('/:id', owner(async (ctx) => {
  const b = ctx.body(siteSchema);
  const s = await mustFind<any>(ctx.db, 'project_sites', ctx.params.id, 'Site', { lock: true });
  if (b.projectId !== s.projectId) throw badRequest('A site cannot be moved to another project');
  if (s.status === 'COMPLETED' && b.status !== 'COMPLETED') await assertWithinLimit(ctx.db, await ctx.entitlements(), 'maxSites');
  const row = await update(ctx.db, 'project_sites', s.id, { ...b, code: b.code || s.code, updatedBy: ctx.userId });
  await ctx.audit('SITE_UPDATED', 'project_site', s.id, { status: b.status }, { projectId: s.projectId, siteId: s.id });
  return row;
}));

sitesRouter.delete('/:id', owner(async (ctx) => {
  const s = await mustFind<any>(ctx.db, 'project_sites', ctx.params.id, 'Site');
  const used = await one<any>(ctx.db, `select (select count(*) from app.inventory_transactions t join app.warehouses w on w.id = t.warehouse_id where w.site_id = $1)
      + (select count(*) from app.attendance where site_id = $1) + (select count(*) from app.journal_entry_lines where site_id = $1) as n`, [s.id]);
  if (Number(used.n) > 0) throw conflict('This site has operational history. Mark it completed instead of deleting it.');
  await ctx.db.query('update app.project_sites set deleted_at = now() where id = $1', [s.id]);
  await ctx.db.query(`update app.site_supervisor_assignments set revoked_at = now(), revoked_by = $2, revoke_reason = 'Site removed' where site_id = $1 and revoked_at is null`, [s.id, ctx.userId]);
  await ctx.audit('SITE_DELETED', 'project_site', s.id, {}, { projectId: s.projectId });
  return { ok: true };
}));

// ───────────── Stages ─────────────
export const stagesRouter = Router();
stagesRouter.get('/', route({ roles: ['COMPANY_OWNER'] })(async (ctx) => {
  const { projectId } = ctx.query(z.object({ projectId: z.string().uuid() }));
  return many(ctx.db, 'select * from app.project_phases where project_id = $1 and company_id = $2 order by sequence', [projectId, ctx.companyId]);
}));
stagesRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(stageSchema);
  await mustFind(ctx.db, 'projects', b.projectId, 'Project');
  return insert(ctx.db, 'project_phases', { ...b, companyId: ctx.companyId });
}));
stagesRouter.put('/:id', owner(async (ctx) => {
  const b = ctx.body(stageSchema.extend({ status: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED']).default('NOT_STARTED'), actualStart: z.coerce.date().optional().nullable(), actualEnd: z.coerce.date().optional().nullable() }));
  const { projectId, ...rest } = b;
  return update(ctx.db, 'project_phases', ctx.params.id, rest, { companyId: ctx.companyId, projectId });
}));
stagesRouter.delete('/:id', owner(async (ctx) => {
  const used = await one<any>(ctx.db, 'select count(*)::int as n from app.project_tasks where stage_id = $1 and deleted_at is null', [ctx.params.id]);
  if (used.n) throw conflict('Stage has tasks — move or delete them first');
  await ctx.db.query('delete from app.project_phases where id = $1 and company_id = $2', [ctx.params.id, ctx.companyId]);
  return { ok: true };
}));

// ───────────── Tasks ─────────────
export const tasksRouter = Router();

async function validateTask(ctx: Ctx, b: z.infer<typeof taskSchema>, id?: string) {
  await mustFind(ctx.db, 'projects', b.projectId, 'Project');
  if (b.siteId) {
    const s = await mustFind<any>(ctx.db, 'project_sites', b.siteId, 'Site');
    if (s.projectId !== b.projectId) throw badRequest('Site does not belong to this project');
  }
  if (b.stageId) {
    const st = await mustFind<any>(ctx.db, 'project_phases', b.stageId, 'Stage');
    if (st.projectId !== b.projectId) throw badRequest('Stage does not belong to this project');
  }
  if (b.supervisorId) {
    if (!b.siteId) throw badRequest('Select a site before assigning a supervisor');
    const a = await one(ctx.db, 'select 1 from app.site_supervisor_assignments where site_id = $1 and supervisor_id = $2 and revoked_at is null', [b.siteId, b.supervisorId]);
    if (!a) throw badRequest('The supervisor is not assigned to the selected site');
  }
  if (b.dependsOnId) {
    if (b.dependsOnId === id) throw badRequest('A task cannot depend on itself');
    const d = await mustFind<any>(ctx.db, 'project_tasks', b.dependsOnId, 'Dependency');
    if (d.projectId !== b.projectId) throw badRequest('Dependency must be in the same project');
  }
  if (b.startDate && b.dueDate && b.dueDate < b.startDate) throw badRequest('Due date must be after the start date');
}

tasksRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ stageId: z.string().optional(), supervisorId: z.string().optional(), overdue: z.string().optional() }));
  const lq = new ListQuery(`select * from (select t.*, p.name as project_name, s.name as site_name, ph.name as stage_name, u.name as supervisor_name
      from app.project_tasks t join app.projects p on p.id = t.project_id left join app.project_sites s on s.id = t.site_id
      left join app.project_phases ph on ph.id = t.stage_id left join app.users u on u.id = t.supervisor_id) x`)
    .add('company_id = ?', ctx.companyId).add('deleted_at is null')
    .search(q.search, ['title', 'project_name', 'site_name'])
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId)
    .addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .addIf(q.stageId, 'stage_id = ?::uuid', q.stageId)
    .addIf(q.supervisorId, 'supervisor_id = ?::uuid', q.supervisorId)
    .addIf(q.status, 'status = ?', q.status);
  if (q.overdue === '1') lq.add(`due_date < current_date and status <> 'COMPLETED'`);
  return lq.page(ctx.db, { ...q, sortable: { title: 'title', dueDate: 'due_date', priority: 'priority', completion: 'completion_pct', createdAt: 'created_at' }, defaultSort: 'created_at' });
}));

tasksRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(taskSchema);
  await validateTask(ctx, b);
  const t = await insert(ctx.db, 'project_tasks', { ...b, companyId: ctx.companyId, createdBy: ctx.userId });
  await recalcProjectCompletion(ctx, b.projectId);
  await ctx.audit('TASK_CREATED', 'project_task', t.id, { title: b.title }, { projectId: b.projectId, siteId: b.siteId });
  return t;
}));

tasksRouter.get('/:id', owner(async (ctx) => {
  const t = await one<any>(ctx.db, `select t.*, p.name as project_name, s.name as site_name, ph.name as stage_name, u.name as supervisor_name from app.project_tasks t
      join app.projects p on p.id = t.project_id left join app.project_sites s on s.id = t.site_id left join app.project_phases ph on ph.id = t.stage_id
      left join app.users u on u.id = t.supervisor_id where t.id = $1 and t.company_id = $2 and t.deleted_at is null`, [ctx.params.id, ctx.companyId]);
  if (!t) throw badRequest('Task not found');
  const history = await many(ctx.db, `select u.*, us.name as recorded_by from app.site_progress_updates u join app.users us on us.id = u.created_by where u.task_id = $1 order by u.created_at desc`, [t.id]);
  return { task: t, history };
}));

tasksRouter.put('/:id', owner(async (ctx) => {
  const b = ctx.body(taskSchema);
  await mustFind(ctx.db, 'project_tasks', ctx.params.id, 'Task');
  await validateTask(ctx, b, ctx.params.id);
  const t = await update(ctx.db, 'project_tasks', ctx.params.id, { ...b, updatedBy: ctx.userId, completedAt: b.status === 'COMPLETED' ? new Date() : null });
  await recalcProjectCompletion(ctx, b.projectId);
  await ctx.audit('TASK_UPDATED', 'project_task', t.id, { status: b.status, pct: b.completionPct }, { projectId: b.projectId, siteId: b.siteId });
  return t;
}));

tasksRouter.delete('/:id', owner(async (ctx) => {
  const t = await mustFind<any>(ctx.db, 'project_tasks', ctx.params.id, 'Task');
  await ctx.db.query('update app.project_tasks set deleted_at = now() where id = $1', [t.id]);
  await recalcProjectCompletion(ctx, t.projectId);
  await ctx.audit('TASK_DELETED', 'project_task', t.id, {}, { projectId: t.projectId });
  return { ok: true };
}));
