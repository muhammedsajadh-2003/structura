import { Router } from 'express';
import { z } from 'zod';
import {
  attendanceCorrectionSchema, attendanceSheetSchema, consumptionSchema, dailyReportSchema, dispatchReceiptSchema, expenseSchema, grnSchema, issueSchema,
  materialRequestSchema, progressSchema, taskProgressSchema,
} from '../../shared';
import { route, type Ctx } from '../../core/http';
import { ListQuery, many, mustFind, one } from '../../core/sql';
import { forbidden, notFound } from '../../core/errors';
import { confirmDispatchReceipt, createMaterialRequest, recordConsumption, updateMaterialRequest } from '../../services/materials.service';
import { createGrn } from '../../services/procurement.service';
import { requestAttendanceCorrection, saveAttendanceSheet } from '../../services/labour.service';
import { createExpense, updateExpense } from '../../services/finance.service';
import { createIssue, dailyReportPrefill, recordProgress, saveDailyReport } from '../../services/siteops.service';

/** Every supervisor endpoint is limited to sites with an active assignment (re-checked per request). */
const sup = route({ roles: ['SITE_SUPERVISOR'] });
export const supervisorRouter = Router();

async function scope(ctx: Ctx) {
  const sites = await ctx.siteIds();
  return { sites, empty: sites.length === 0 };
}

// ───────────── Dashboard ─────────────
supervisorRouter.get('/dashboard', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  const s = sites.length ? sites : ['00000000-0000-0000-0000-000000000000'];
  const cards = await one<any>(ctx.db, `select
      (select count(distinct project_id) from app.project_sites where id = any($1::uuid[]))::int as projects,
      cardinality($1::uuid[]) as sites,
      (select count(*) from app.project_tasks where site_id = any($1::uuid[]) and deleted_at is null and status <> 'COMPLETED' and (supervisor_id = $2 or supervisor_id is null)
         and (start_date <= current_date or start_date is null) and (due_date >= current_date or due_date is null))::int as todays_tasks,
      (select count(*) from app.project_tasks where site_id = any($1::uuid[]) and deleted_at is null and status = 'COMPLETED' and (supervisor_id = $2 or supervisor_id is null))::int as completed_tasks,
      (select count(*) from app.project_tasks where site_id = any($1::uuid[]) and deleted_at is null and status <> 'COMPLETED' and (supervisor_id = $2 or supervisor_id is null))::int as pending_tasks,
      (select count(*) from app.attendance where site_id = any($1::uuid[]) and work_date = current_date and status in ('PRESENT','HALF_DAY'))::int as present_today,
      (select count(*) from app.attendance where site_id = any($1::uuid[]) and work_date = current_date and status in ('ABSENT','LEAVE'))::int as absent_today,
      (select count(*) from app.workers where site_id = any($1::uuid[]) and deleted_at is null and status = 'ACTIVE')::int as workers,
      (select count(*) from app.material_requests where site_id = any($1::uuid[]) and status in ('SUBMITTED','UNDER_REVIEW'))::int as requests_pending,
      (select count(*) from app.material_requests where site_id = any($1::uuid[]) and status in ('APPROVED','PARTIALLY_APPROVED','PROCESSING','DISPATCHED'))::int as requests_approved,
      (select count(*) from app.expenses where submitted_by = $2 and status <> 'DRAFT')::int as expenses_submitted,
      (select count(*) from app.daily_site_reports where supervisor_id = $2 and status <> 'DRAFT')::int as reports_submitted,
      (select count(*) from app.site_issues where site_id = any($1::uuid[]) and status not in ('RESOLVED','CLOSED'))::int as open_issues,
      (select count(*) from app.material_dispatches where site_id = any($1::uuid[]) and status <> 'RECEIVED')::int as deliveries_pending`, [s, ctx.userId]);
  const siteRows = await many(ctx.db, `select s.id, s.name, s.code, s.status, s.address, s.instructions, p.id as project_id, p.name as project_name,
      (select ph.name from app.project_phases ph where ph.project_id = p.id and ph.status = 'IN_PROGRESS' order by ph.sequence limit 1) as current_stage,
      p.completion_pct, (select status from app.attendance_sheets sh where sh.site_id = s.id and sh.work_date = current_date) as attendance_status,
      (select status from app.daily_site_reports r where r.site_id = s.id and r.report_date = current_date) as report_status
    from app.project_sites s join app.projects p on p.id = s.project_id where s.id = any($1::uuid[]) order by s.name`, [s]);
  const tasks = await many(ctx.db, `select t.id, t.title, t.status, t.priority, t.due_date, t.completion_pct, s.name as site_name from app.project_tasks t join app.project_sites s on s.id = t.site_id
      where t.site_id = any($1::uuid[]) and t.deleted_at is null and t.status <> 'COMPLETED' and (t.supervisor_id = $2 or t.supervisor_id is null) order by t.due_date nulls last limit 8`, [s, ctx.userId]);
  const lowStock = await many(ctx.db, `select m.name, m.unit, m.min_stock, b.quantity, w.site_id from app.stock_balances b join app.materials m on m.id = b.material_id join app.warehouses w on w.id = b.warehouse_id
      where w.site_id = any($1::uuid[]) and m.min_stock > 0 and b.quantity < m.min_stock order by m.name limit 8`, [s]);
  const deliveries = await many(ctx.db, `select d.id, d.dispatch_number, d.dispatched_at, d.status, s.name as site_name from app.material_dispatches d join app.project_sites s on s.id = d.site_id where d.site_id = any($1::uuid[]) and d.status <> 'RECEIVED' order by d.dispatched_at desc limit 5`, [s]);
  const issues = await many(ctx.db, `select id, issue_number, title, priority, status, created_at from app.site_issues where site_id = any($1::uuid[]) and status not in ('RESOLVED','CLOSED') order by created_at desc limit 5`, [s]);
  const recentRequests = await many(ctx.db, `select r.id, r.request_number, r.status, r.priority, r.created_at, s.name as site_name from app.material_requests r join app.project_sites s on s.id = r.site_id where r.site_id = any($1::uuid[]) order by r.created_at desc limit 5`, [s]);
  return { cards, sites: siteRows, tasks, lowStock, deliveries, issues, recentRequests };
}));

// ───────────── Projects & sites (read-only, no financials) ─────────────
supervisorRouter.get('/projects', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  const settings = await ctx.settings();
  return many(ctx.db, `select p.id, p.code, p.name, p.type, p.description, p.location, p.start_date, p.expected_end_date, p.status, p.completion_pct, p.notes as instructions,
      ${settings.supervisorCanSeeClient ? 'c.name' : 'null'} as client_name,
      (select ph.name from app.project_phases ph where ph.project_id = p.id and ph.status = 'IN_PROGRESS' order by ph.sequence limit 1) as current_stage,
      coalesce((select json_agg(json_build_object('id', s.id, 'name', s.name, 'code', s.code)) from app.project_sites s where s.project_id = p.id and s.id = any($1::uuid[])), '[]') as my_sites,
      (select count(*) from app.project_tasks t where t.project_id = p.id and t.site_id = any($1::uuid[]) and t.deleted_at is null and t.status <> 'COMPLETED')::int as open_tasks
    from app.projects p left join app.clients c on c.id = p.client_id where p.id in (select project_id from app.project_sites where id = any($1::uuid[])) order by p.name`, [sites]);
}));

supervisorRouter.get('/sites', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  return many(ctx.db, `select s.id, s.code, s.name, s.address, s.latitude, s.longitude, s.site_type, s.status, s.instructions, s.contact_info, s.start_date, s.expected_end_date,
      p.id as project_id, p.name as project_name, (select count(*) from app.workers w where w.site_id = s.id and w.deleted_at is null and w.status = 'ACTIVE')::int as workers
    from app.project_sites s join app.projects p on p.id = s.project_id where s.id = any($1::uuid[]) order by s.name`, [sites]);
}));

supervisorRouter.get('/sites/:id', sup(async (ctx) => {
  const site = await ctx.assertSite(ctx.params.id);
  const settings = await ctx.settings();
  const detail = await one(ctx.db, `select s.*, p.name as project_name, p.code as project_code, p.description as project_description, p.start_date as project_start, p.expected_end_date as project_end,
      ${settings.supervisorCanSeeClient ? 'c.name' : 'null'} as client_name from app.project_sites s join app.projects p on p.id = s.project_id left join app.clients c on c.id = p.client_id where s.id = $1`, [site.id]);
  const workers = await many(ctx.db, `select id, code, name, category, status ${settings.supervisorCanSeeWages ? ', daily_wage' : ''} from app.workers where site_id = $1 and deleted_at is null order by name`, [site.id]);
  const stages = await many(ctx.db, 'select id, name, sequence, status, planned_start, planned_end from app.project_phases where project_id = $1 order by sequence', [site.projectId]);
  return { site: detail, workers, stages };
}));

// ───────────── Tasks & progress ─────────────
supervisorRouter.get('/tasks', sup(async (ctx) => {
  const q = ctx.query(z.object({ status: z.string().optional(), siteId: z.string().uuid().optional() }));
  const { sites } = await scope(ctx);
  const lq = new ListQuery(`select * from (select t.id, t.title, t.description, t.priority, t.status, t.start_date, t.due_date, t.completion_pct, t.expected_quantity, t.completed_quantity, t.unit,
      t.site_id, t.project_id, t.supervisor_id, t.deleted_at, t.created_at, s.name as site_name, p.name as project_name, ph.name as stage_name, t.stage_id
    from app.project_tasks t join app.project_sites s on s.id = t.site_id join app.projects p on p.id = t.project_id left join app.project_phases ph on ph.id = t.stage_id) x`)
    .add('site_id = any(?::uuid[])', sites).add('deleted_at is null').add('(supervisor_id = ? or supervisor_id is null)', ctx.userId)
    .addIf(q.status, q.status === 'OPEN' ? `status <> 'COMPLETED'` : 'status = ?', ...(q.status === 'OPEN' ? [] : [q.status]))
    .addIf(q.siteId, 'site_id = ?::uuid', q.siteId);
  return lq.all(ctx.db, `case status when 'BLOCKED' then 0 when 'IN_PROGRESS' then 1 when 'NOT_STARTED' then 2 else 3 end, due_date nulls last`);
}));
supervisorRouter.get('/tasks/:id', sup(async (ctx) => {
  const t = await mustFind<any>(ctx.db, 'project_tasks', ctx.params.id, 'Task');
  if (!t.siteId) throw forbidden();
  await ctx.assertSite(t.siteId);
  const history = await many(ctx.db, `select u.*, us.name as recorded_by from app.site_progress_updates u join app.users us on us.id = u.created_by where u.task_id = $1 order by u.created_at desc`, [t.id]);
  return { task: t, history };
}));
supervisorRouter.post('/tasks/:id/progress', sup(async (ctx) => {
  const b = ctx.body(taskProgressSchema);
  const t = await mustFind<any>(ctx.db, 'project_tasks', ctx.params.id, 'Task');
  if (!t.siteId) throw forbidden();
  return recordProgress(ctx, { siteId: t.siteId, taskId: t.id, workDate: new Date(), description: b.note || `Status updated to ${b.status.toLowerCase().replace('_', ' ')}`, completionPct: b.status === 'COMPLETED' ? 100 : b.completionPct, photoIds: [], delay: null });
}));
supervisorRouter.get('/progress', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  return many(ctx.db, `select u.*, t.title as task_title, s.name as site_name, (select count(*) from app.documents d where d.entity_type = 'PROGRESS' and d.entity_id = u.id)::int as photos
      from app.site_progress_updates u left join app.project_tasks t on t.id = u.task_id join app.project_sites s on s.id = u.site_id where u.site_id = any($1::uuid[]) order by u.created_at desc limit 100`, [sites]);
}));
supervisorRouter.post('/progress', sup(async (ctx) => recordProgress(ctx, ctx.body(progressSchema))));

// ───────────── Workers & attendance ─────────────
supervisorRouter.get('/workers', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  const settings = await ctx.settings();
  return many(ctx.db, `select w.id, w.code, w.name, w.category, w.status, w.site_id, s.name as site_name ${settings.supervisorCanSeeWages ? ', w.daily_wage' : ''}
      from app.workers w join app.project_sites s on s.id = w.site_id where w.site_id = any($1::uuid[]) and w.deleted_at is null order by s.name, w.name`, [sites]);
}));
supervisorRouter.get('/attendance', sup(async (ctx) => {
  const { siteId, date } = ctx.query(z.object({ siteId: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }));
  await ctx.assertSite(siteId);
  const sheet = await one(ctx.db, 'select * from app.attendance_sheets where site_id = $1 and work_date = $2', [siteId, date]);
  const workers = await many(ctx.db, `select w.id, w.code, w.name, w.category, a.id as attendance_id, a.status, a.check_in, a.check_out, a.hours_worked, a.overtime_hours, a.remarks,
      (select status from app.attendance_corrections c where c.attendance_id = a.id order by c.created_at desc limit 1) as correction_status,
      (select s2.name from app.attendance a2 join app.project_sites s2 on s2.id = a2.site_id where a2.worker_id = w.id and a2.work_date = $2 and a2.site_id <> $1) as marked_elsewhere
    from app.workers w left join app.attendance a on a.worker_id = w.id and a.work_date = $2 and a.site_id = $1
    where w.site_id = $1 and w.deleted_at is null and (w.status = 'ACTIVE' or a.id is not null) order by w.name`, [siteId, date]);
  return { sheet, workers };
}));
supervisorRouter.get('/attendance/history', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  return many(ctx.db, `select sh.*, s.name as site_name,
      (select count(*) filter (where status in ('PRESENT','HALF_DAY')) from app.attendance a where a.sheet_id = sh.id)::int as present,
      (select count(*) filter (where status in ('ABSENT','LEAVE')) from app.attendance a where a.sheet_id = sh.id)::int as absent
    from app.attendance_sheets sh join app.project_sites s on s.id = sh.site_id where sh.site_id = any($1::uuid[]) order by sh.work_date desc limit 60`, [sites]);
}));
supervisorRouter.post('/attendance', sup(async (ctx) => saveAttendanceSheet(ctx, ctx.body(attendanceSheetSchema))));
supervisorRouter.post('/attendance/corrections', sup(async (ctx) => requestAttendanceCorrection(ctx, ctx.body(attendanceCorrectionSchema))));

// ───────────── Materials ─────────────
supervisorRouter.get('/materials', sup(async (ctx) => {
  const { siteId } = ctx.query(z.object({ siteId: z.string().uuid().optional() }));
  const { sites } = await scope(ctx);
  if (siteId) await ctx.assertSite(siteId);
  // No supplier prices or valuation exposed to supervisors.
  return many(ctx.db, `select m.id, m.code, m.name, m.unit, m.category, m.min_stock, s.id as site_id, s.name as site_name,
      coalesce(b.quantity, 0) as available, b.last_received_at,
      (select coalesce(sum(di.quantity), 0) from app.material_dispatch_items di join app.material_dispatches d on d.id = di.dispatch_id where d.site_id = s.id and d.status <> 'RECEIVED' and not di.confirmed and di.material_id = m.id) as in_transit,
      (select coalesce(sum(ri.approved_qty - ri.received_qty), 0) from app.material_request_items ri join app.material_requests r on r.id = ri.request_id
         where r.site_id = s.id and ri.material_id = m.id and r.status in ('APPROVED','PARTIALLY_APPROVED','PROCESSING','DISPATCHED','PARTIALLY_RECEIVED')) as pending_delivery
    from app.project_sites s join app.warehouses w on w.site_id = s.id and w.type = 'SITE' cross join app.materials m
    left join app.stock_balances b on b.warehouse_id = w.id and b.material_id = m.id
    where s.id = any($1::uuid[]) ${siteId ? 'and s.id = $2' : ''} and m.company_id = $${siteId ? 3 : 2} and m.deleted_at is null and m.active
      and (coalesce(b.quantity, 0) <> 0 or exists (select 1 from app.material_request_items ri join app.material_requests r on r.id = ri.request_id where r.site_id = s.id and ri.material_id = m.id))
    order by s.name, m.name`, siteId ? [sites, siteId, ctx.companyId] : [sites, ctx.companyId]);
}));
supervisorRouter.get('/materials/catalogue', sup(async (ctx) => many(ctx.db, `select id, code, name, unit, category from app.materials where company_id = $1 and deleted_at is null and active order by name`, [ctx.companyId])));

supervisorRouter.get('/material-requests', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  return many(ctx.db, `select r.*, s.name as site_name, p.name as project_name,
      coalesce((select json_agg(json_build_object('id', i.id, 'materialId', i.material_id, 'material', m.name, 'unit', m.unit, 'requested', i.requested_qty, 'approved', i.approved_qty, 'dispatched', i.dispatched_qty, 'received', i.received_qty))
        from app.material_request_items i join app.materials m on m.id = i.material_id where i.request_id = r.id), '[]') as items
    from app.material_requests r join app.project_sites s on s.id = r.site_id join app.projects p on p.id = r.project_id where r.site_id = any($1::uuid[]) order by r.created_at desc limit 200`, [sites]);
}));
supervisorRouter.post('/material-requests', sup(async (ctx) => createMaterialRequest(ctx, ctx.body(materialRequestSchema))));
supervisorRouter.put('/material-requests/:id', sup(async (ctx) => updateMaterialRequest(ctx, ctx.params.id, ctx.body(materialRequestSchema))));

supervisorRouter.get('/material-consumption', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  return many(ctx.db, `select c.id, c.consumption_number, c.consumption_date, c.work_category, c.remarks, c.created_at, s.name as site_name, t.title as task_title,
      coalesce((select json_agg(json_build_object('material', m.name, 'unit', m.unit, 'quantity', i.quantity, 'wastage', i.wastage)) from app.material_consumption_items i join app.materials m on m.id = i.material_id where i.consumption_id = c.id), '[]') as items
    from app.material_consumption c join app.project_sites s on s.id = c.site_id left join app.project_tasks t on t.id = c.task_id where c.site_id = any($1::uuid[]) order by c.created_at desc limit 100`, [sites]);
}));
supervisorRouter.post('/material-consumption', sup(async (ctx) => {
  const r: any = await recordConsumption(ctx, ctx.body(consumptionSchema));
  delete r.totalValue;
  return r;
}));

// Receipts: dispatched transfers and supplier deliveries to my sites
supervisorRouter.get('/material-receipts', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  const dispatches = await many(ctx.db, `select d.id, d.dispatch_number, d.status, d.dispatched_at, d.vehicle, d.notes, d.received_at, s.name as site_name, r.request_number,
      coalesce((select json_agg(json_build_object('id', di.id, 'material', m.name, 'unit', m.unit, 'quantity', di.quantity, 'received', di.received_qty, 'damaged', di.damaged_qty, 'short', di.short_qty, 'confirmed', di.confirmed))
        from app.material_dispatch_items di join app.materials m on m.id = di.material_id where di.dispatch_id = d.id), '[]') as items
    from app.material_dispatches d join app.project_sites s on s.id = d.site_id left join app.material_requests r on r.id = d.request_id where d.site_id = any($1::uuid[]) order by d.dispatched_at desc limit 100`, [sites]);
  const purchaseOrders = await many(ctx.db, `select po.id, po.po_number, po.status, po.order_date, po.expected_delivery, sp.name as supplier_name, s.name as site_name,
      coalesce((select json_agg(json_build_object('id', i.id, 'material', m.name, 'unit', m.unit, 'quantity', i.quantity, 'accepted', i.accepted_qty))
        from app.purchase_order_items i join app.materials m on m.id = i.material_id where i.po_id = po.id), '[]') as items
    from app.purchase_orders po join app.warehouses w on w.id = po.delivery_warehouse_id join app.project_sites s on s.id = w.site_id join app.suppliers sp on sp.id = po.supplier_id
    where w.site_id = any($1::uuid[]) and po.status in ('APPROVED','ISSUED','PARTIALLY_RECEIVED') order by po.expected_delivery nulls last`, [sites]);
  return { dispatches, purchaseOrders };
}));
supervisorRouter.post('/material-receipts/dispatch/:id', sup(async (ctx) => confirmDispatchReceipt(ctx, ctx.params.id, ctx.body(dispatchReceiptSchema))));
supervisorRouter.post('/material-receipts/grn', sup(async (ctx) => {
  const r: any = await createGrn(ctx, ctx.body(grnSchema));
  return { id: r.id, grnNumber: r.grnNumber };
}));

// ───────────── Expenses ─────────────
supervisorRouter.get('/expenses', sup(async (ctx) => many(ctx.db, `select e.id, e.expense_number, e.expense_date, e.description, e.amount, e.tax_amount, e.total, e.status, e.payment_method, e.paid_to, e.remarks,
    e.review_notes, e.site_id, e.category_id, e.receipt_document_id, e.paid_amount, c.name as category_name, s.name as site_name
  from app.expenses e join app.expense_categories c on c.id = e.category_id left join app.project_sites s on s.id = e.site_id where e.created_by = $1 order by e.created_at desc limit 200`, [ctx.userId])));
supervisorRouter.post('/expenses', sup(async (ctx) => createExpense(ctx, ctx.body(expenseSchema))));
supervisorRouter.put('/expenses/:id', sup(async (ctx) => updateExpense(ctx, ctx.params.id, ctx.body(expenseSchema))));

// ───────────── Daily site reports ─────────────
supervisorRouter.get('/daily-reports', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  return many(ctx.db, `select r.*, s.name as site_name, p.name as project_name, (select count(*) from app.documents d where d.entity_type = 'DAILY_REPORT' and d.entity_id = r.id and d.deleted_at is null)::int as photos
    from app.daily_site_reports r join app.project_sites s on s.id = r.site_id join app.projects p on p.id = r.project_id where r.site_id = any($1::uuid[]) order by r.report_date desc limit 120`, [sites]);
}));
supervisorRouter.get('/daily-reports/prefill', sup(async (ctx) => {
  const { siteId, date } = ctx.query(z.object({ siteId: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }));
  return dailyReportPrefill(ctx, siteId, date);
}));
supervisorRouter.get('/daily-reports/:id', sup(async (ctx) => {
  const r = await mustFind<any>(ctx.db, 'daily_site_reports', ctx.params.id, 'Report');
  await ctx.assertSite(r.siteId);
  return r;
}));
supervisorRouter.post('/daily-reports', sup(async (ctx) => saveDailyReport(ctx, ctx.body(dailyReportSchema))));

// ───────────── Issues ─────────────
supervisorRouter.get('/issues', sup(async (ctx) => {
  const { sites } = await scope(ctx);
  return many(ctx.db, `select i.*, s.name as site_name, (select count(*) from app.documents d where d.entity_type = 'ISSUE' and d.entity_id = i.id)::int as photos,
      coalesce((select json_agg(json_build_object('status', e.status, 'notes', e.notes, 'at', e.created_at) order by e.created_at) from app.site_issue_events e where e.issue_id = i.id), '[]') as events
    from app.site_issues i join app.project_sites s on s.id = i.site_id where i.site_id = any($1::uuid[]) order by i.created_at desc limit 200`, [sites]);
}));
supervisorRouter.post('/issues', sup(async (ctx) => createIssue(ctx, ctx.body(issueSchema))));

supervisorRouter.get('/expense-categories', sup(async (ctx) => {
  const s = await ctx.settings();
  return many(ctx.db, `select id, name, "group" from app.expense_categories where company_id = $1 and active and (supervisor_allowed or id = any($2::uuid[])) order by name`, [ctx.companyId, s.supervisorExpenseCategoryIds]);
}));

supervisorRouter.get('/sites/:id/stages', sup(async (ctx) => {
  const site = await ctx.assertSite(ctx.params.id);
  if (!site) throw notFound();
  return many(ctx.db, 'select id, name from app.project_phases where project_id = $1 order by sequence', [site.projectId]);
}));
