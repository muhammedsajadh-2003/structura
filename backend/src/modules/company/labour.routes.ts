import { Router } from 'express';
import { z } from 'zod';
import {
  attendanceCorrectionSchema, attendanceSheetSchema, listQuerySchema, paymentSchema, payrollPeriodSchema, reversalSchema, wageAdjustSchema, wageAdvanceSchema, wagePaymentSchema, workerSchema,
} from '../../shared';
import { route } from '../../core/http';
import { masterCrud } from '../../core/crud';
import { ListQuery, many, mustFind, one } from '../../core/sql';
import { notFound } from '../../core/errors';
import {
  adjustWageRecord, approvePayroll, calculatePayroll, createPayrollPeriod, finalizeSheet, giveAdvance, payAllWages, payWages, requestAttendanceCorrection,
  reverseWagePayment, reviewAttendanceCorrection, saveAttendanceSheet,
} from '../../services/labour.service';

const owner = route({ roles: ['COMPANY_OWNER'] });
const payroll = route({ roles: ['COMPANY_OWNER'], feature: 'payroll' });

// ───────────── Workers ─────────────
export const workersRouter = Router();
masterCrud(workersRouter, {
  table: 'workers', entity: 'worker', label: 'Worker', schema: workerSchema, codePrefix: 'WRK', defaultSort: 'name', defaultOrder: 'asc',
  listSql: `select w.*, s.name as site_name, p.name as project_name,
      (select a.status from app.attendance a where a.worker_id = w.id and a.work_date = current_date) as today_status,
      coalesce((select sum(r.net_payable - r.paid_amount) from app.wage_records r where r.worker_id = w.id and r.status in ('APPROVED','PARTIALLY_PAID')), 0) as wages_due,
      coalesce((select sum(a.amount - a.recovered_amount) from app.wage_advances a where a.worker_id = w.id and a.status = 'OPEN'), 0) as advance_balance
    from app.workers w left join app.project_sites s on s.id = w.site_id left join app.projects p on p.id = s.project_id`,
  searchCols: ['name', 'code', 'phone', 'category', 'site_name'], sortable: { name: 'name', code: 'code', category: 'category', wage: 'daily_wage', site: 'site_name' },
  filters: (lq, q) => {
    if (q.siteId) lq.add('site_id = ?::uuid', q.siteId);
    if (q.category) lq.add('category = ?', q.category);
    if (q.status) lq.add('status = ?', q.status);
  },
  beforeSave: async (ctx, data) => {
    if (data.siteId) await mustFind(ctx.db, 'project_sites', data.siteId, 'Site');
    return data;
  },
  detail: async (ctx, w) => ({
    ...w,
    attendance: await many(ctx.db, `select a.work_date, a.status, a.overtime_hours, a.hours_worked, s.name as site_name from app.attendance a join app.project_sites s on s.id = a.site_id where a.worker_id = $1 order by a.work_date desc limit 62`, [w.id]),
    wages: await many(ctx.db, `select r.*, p.name as period_name, p.start_date, p.end_date from app.wage_records r join app.payroll_periods p on p.id = r.payroll_period_id where r.worker_id = $1 order by p.start_date desc`, [w.id]),
    payments: await many(ctx.db, `select wp.*, fa.name as account_name from app.wage_payments wp join app.financial_accounts fa on fa.id = wp.financial_account_id where wp.worker_id = $1 order by wp.payment_date desc`, [w.id]),
    advances: await many(ctx.db, `select * from app.wage_advances where worker_id = $1 order by advance_date desc`, [w.id]),
  }),
});

// ───────────── Attendance (review & finalize) ─────────────
export const attendanceRouter = Router();
attendanceRouter.get('/sheets', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select sh.*, s.name as site_name, p.name as project_name, u.name as recorded_by_name,
      (select count(*) filter (where a.status = 'PRESENT') from app.attendance a where a.sheet_id = sh.id)::int as present,
      (select count(*) filter (where a.status = 'HALF_DAY') from app.attendance a where a.sheet_id = sh.id)::int as half_day,
      (select count(*) filter (where a.status in ('ABSENT','LEAVE')) from app.attendance a where a.sheet_id = sh.id)::int as absent,
      (select coalesce(sum(a.overtime_hours),0) from app.attendance a where a.sheet_id = sh.id) as overtime
    from app.attendance_sheets sh join app.project_sites s on s.id = sh.site_id join app.projects p on p.id = sh.project_id join app.users u on u.id = sh.recorded_by) x`)
    .add('company_id = ?', ctx.companyId)
    .search(q.search, ['site_name', 'project_name', 'recorded_by_name'])
    .addIf(q.status, 'status = ?', q.status).addIf(q.siteId, 'site_id = ?::uuid', q.siteId).addIf(q.projectId, 'project_id = ?::uuid', q.projectId)
    .addIf(q.from, 'work_date >= ?', q.from).addIf(q.to, 'work_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'work_date', status: 'status' }, defaultSort: 'work_date' });
}));
attendanceRouter.get('/sheet', owner(async (ctx) => {
  const { siteId, date } = ctx.query(z.object({ siteId: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }));
  await ctx.assertSite(siteId);
  const sheet = await one(ctx.db, 'select * from app.attendance_sheets where site_id = $1 and work_date = $2', [siteId, date]);
  const workers = await many(ctx.db, `select w.id, w.code, w.name, w.category, w.daily_wage, a.id as attendance_id, a.status, a.check_in, a.check_out, a.hours_worked, a.overtime_hours, a.remarks,
      (select s2.name from app.attendance a2 join app.project_sites s2 on s2.id = a2.site_id where a2.worker_id = w.id and a2.work_date = $2 and a2.site_id <> $1) as marked_elsewhere
    from app.workers w left join app.attendance a on a.worker_id = w.id and a.work_date = $2 and a.site_id = $1
    where w.company_id = $3 and w.deleted_at is null and (w.site_id = $1 or a.id is not null) and (w.status = 'ACTIVE' or a.id is not null) order by w.name`, [siteId, date, ctx.companyId]);
  return { sheet, workers };
}));
attendanceRouter.post('/sheet', owner(async (ctx) => saveAttendanceSheet(ctx, ctx.body(attendanceSheetSchema))));
attendanceRouter.post('/sheets/:id/:action(finalize|reopen)', owner(async (ctx) => finalizeSheet(ctx, ctx.params.id, ctx.params.action.toUpperCase() as any)));
attendanceRouter.post('/sheets/finalize-bulk', owner(async (ctx) => {
  const { ids } = ctx.body(z.object({ ids: z.array(z.string().uuid()).min(1) }));
  for (const id of ids) await finalizeSheet(ctx, id, 'FINALIZE');
  return { finalized: ids.length };
}));
attendanceRouter.get('/corrections', owner(async (ctx) => many(ctx.db, `select c.*, w.name as worker_name, a.work_date, s.name as site_name, u.name as requested_by_name
    from app.attendance_corrections c join app.attendance a on a.id = c.attendance_id join app.workers w on w.id = a.worker_id join app.project_sites s on s.id = a.site_id
    join app.users u on u.id = c.requested_by where c.company_id = $1 order by c.status = 'PENDING' desc, c.created_at desc limit 200`, [ctx.companyId])));
attendanceRouter.post('/corrections', owner(async (ctx) => requestAttendanceCorrection(ctx, ctx.body(attendanceCorrectionSchema))));
attendanceRouter.post('/corrections/:id/:action(approve|reject)', owner(async (ctx) => reviewAttendanceCorrection(ctx, ctx.params.id, ctx.params.action.toUpperCase() as any)));

// ───────────── Payroll ─────────────
export const payrollRouter = Router();
payrollRouter.get('/periods', payroll(async (ctx) => many(ctx.db, `select p.*, (select count(*) from app.wage_records r where r.payroll_period_id = p.id)::int as workers,
    (select coalesce(sum(r.paid_amount),0) from app.wage_records r where r.payroll_period_id = p.id) as total_paid
    from app.payroll_periods p where p.company_id = $1 order by p.start_date desc`, [ctx.companyId])));
payrollRouter.post('/periods', payroll(async (ctx) => createPayrollPeriod(ctx, ctx.body(payrollPeriodSchema))));
payrollRouter.get('/periods/:id', payroll(async (ctx) => {
  const period = await mustFind<any>(ctx.db, 'payroll_periods', ctx.params.id, 'Payroll period');
  const records = await many(ctx.db, `select r.*, w.name as worker_name, w.code as worker_code, w.category, w.daily_wage as current_daily_wage,
      coalesce((select sum(a.amount - a.recovered_amount) from app.wage_advances a where a.worker_id = r.worker_id and a.status = 'OPEN'), 0) as advance_outstanding
    from app.wage_records r join app.workers w on w.id = r.worker_id where r.payroll_period_id = $1 order by w.name`, [period.id]);
  const unfinalized = await one<any>(ctx.db, `select count(*)::int as n from app.attendance_sheets where company_id = $1 and work_date between $2 and $3 and status <> 'FINALIZED'`, [ctx.companyId, period.startDate, period.endDate]);
  return { period, records, unfinalizedSheets: unfinalized.n };
}));
payrollRouter.post('/periods/:id/calculate', payroll(async (ctx) => calculatePayroll(ctx, ctx.params.id)));
payrollRouter.post('/periods/:id/approve', payroll(async (ctx) => approvePayroll(ctx, ctx.params.id)));
payrollRouter.post('/periods/:id/pay-all', payroll(async (ctx) => payAllWages(ctx, ctx.params.id, ctx.body(paymentSchema.omit({ amount: true, notes: true })))));
payrollRouter.patch('/records/:id', payroll(async (ctx) => adjustWageRecord(ctx, ctx.params.id, ctx.body(wageAdjustSchema.extend({ advanceRecovery: z.coerce.number().min(0).optional() })))));
payrollRouter.post('/payments', payroll(async (ctx) => payWages(ctx, ctx.body(wagePaymentSchema))));
payrollRouter.get('/payments', payroll(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ workerId: z.string().optional() }));
  const lq = new ListQuery(`select * from (select wp.*, w.name as worker_name, w.code as worker_code, fa.name as account_name, p.name as period_name from app.wage_payments wp
      join app.workers w on w.id = wp.worker_id join app.financial_accounts fa on fa.id = wp.financial_account_id
      join app.wage_records r on r.id = wp.wage_record_id join app.payroll_periods p on p.id = r.payroll_period_id) x`)
    .add('company_id = ?', ctx.companyId).search(q.search, ['number', 'worker_name', 'reference']).addIf(q.workerId, 'worker_id = ?::uuid', q.workerId);
  return lq.page(ctx.db, { ...q, sortable: { date: 'payment_date', amount: 'amount' }, defaultSort: 'created_at' });
}));
payrollRouter.post('/payments/:id/reverse', payroll(async (ctx) => { await reverseWagePayment(ctx, ctx.params.id, ctx.body(reversalSchema).reason); return { ok: true }; }));
payrollRouter.get('/advances', payroll(async (ctx) => many(ctx.db, `select a.*, w.name as worker_name, w.code as worker_code, p.name as project_name, fa.name as account_name from app.wage_advances a
    join app.workers w on w.id = a.worker_id left join app.projects p on p.id = a.project_id join app.financial_accounts fa on fa.id = a.financial_account_id
    where a.company_id = $1 order by a.advance_date desc limit 500`, [ctx.companyId])));
payrollRouter.post('/advances', payroll(async (ctx) => giveAdvance(ctx, ctx.body(wageAdvanceSchema))));
payrollRouter.get('/outstanding', payroll(async (ctx) => {
  const r = await one(ctx.db, `select coalesce(sum(net_payable - paid_amount),0) as wages_due, count(distinct worker_id) filter (where net_payable > paid_amount)::int as workers
    from app.wage_records where company_id = $1 and status in ('APPROVED','PARTIALLY_PAID')`, [ctx.companyId]);
  if (!r) throw notFound();
  return r;
}));
