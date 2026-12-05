import type { Ctx } from '../core/http';
import { badRequest, conflict, forbidden } from '../core/errors';
import { nextNumber } from '../core/numbering';
import { insert, many, mustFind, one } from '../core/sql';
import { round2, toPaise, fromPaise } from '../core/money';
import { cashLine, postJournal, reverseJournal, type JLine } from './ledger.service';

const iso = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

async function assertNotInApprovedPayroll(ctx: Ctx, date: string) {
  const p = await one<any>(ctx.db, `select name from app.payroll_periods where company_id = $1 and status in ('APPROVED','PARTIALLY_PAID','PAID') and $2::date between start_date and end_date`, [ctx.companyId, date]);
  if (p) throw conflict(`Attendance on ${date} is locked by approved payroll "${p.name}"`);
}

// ───────────── Attendance ─────────────
export async function saveAttendanceSheet(ctx: Ctx, input: { siteId: string; date: Date; submit: boolean; entries: { workerId: string; status: string; checkIn?: string | null; checkOut?: string | null; hoursWorked?: number | null; overtimeHours: number; remarks?: string | null }[] }) {
  const site = await ctx.assertSite(input.siteId);
  const date = iso(input.date);
  if (date > iso(new Date())) throw badRequest('Attendance cannot be recorded for a future date');
  await assertNotInApprovedPayroll(ctx, date);
  let sheet = await one<any>(ctx.db, 'select * from app.attendance_sheets where site_id = $1 and work_date = $2 for update', [site.id, date]);
  if (sheet?.status === 'FINALIZED') throw conflict('Attendance for this date is finalized. Use the correction workflow.');
  if (sheet?.status === 'SUBMITTED' && ctx.role === 'SITE_SUPERVISOR') throw conflict('Attendance already submitted. Use the correction workflow to change entries.');
  const ids = [...new Set(input.entries.map((e) => e.workerId))];
  if (ids.length !== input.entries.length) throw badRequest('Each worker can appear only once on a sheet');
  const workers = await many<any>(ctx.db, `select id, site_id, status from app.workers where company_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.companyId, ids]);
  if (workers.length !== ids.length) throw badRequest('One or more workers are invalid');
  for (const w of workers) {
    if (w.status !== 'ACTIVE') throw badRequest('Inactive workers cannot be marked');
    if (ctx.role === 'SITE_SUPERVISOR' && w.siteId !== site.id) throw forbidden('You can only mark attendance for workers assigned to this site');
  }
  if (!sheet) {
    sheet = await insert(ctx.db, 'attendance_sheets', { companyId: ctx.companyId, projectId: site.projectId, siteId: site.id, workDate: date, recordedBy: ctx.userId });
  }
  for (const e of input.entries) {
    const other = await one<any>(ctx.db, `select a.id, s.name from app.attendance a join app.project_sites s on s.id = a.site_id where a.company_id = $1 and a.worker_id = $2 and a.work_date = $3 and a.site_id <> $4`, [ctx.companyId, e.workerId, date, site.id]);
    if (other) throw conflict(`A worker is already marked on ${date} at ${other.name}`);
    const hours = e.hoursWorked ?? (e.status === 'PRESENT' ? 8 : e.status === 'HALF_DAY' ? 4 : 0);
    const ot = e.status === 'PRESENT' || e.status === 'HALF_DAY' ? e.overtimeHours : 0;
    await ctx.db.query(
      `insert into app.attendance (company_id, sheet_id, worker_id, project_id, site_id, work_date, status, check_in, check_out, hours_worked, overtime_hours, remarks, recorded_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       on conflict (company_id, worker_id, work_date) do update set status = excluded.status, check_in = excluded.check_in, check_out = excluded.check_out,
         hours_worked = excluded.hours_worked, overtime_hours = excluded.overtime_hours, remarks = excluded.remarks, recorded_by = excluded.recorded_by`,
      [ctx.companyId, sheet.id, e.workerId, site.projectId, site.id, date, e.status, e.checkIn ?? null, e.checkOut ?? null, hours, ot, e.remarks ?? null, ctx.userId],
    );
  }
  if (input.submit && sheet.status === 'DRAFT') {
    await ctx.db.query(`update app.attendance_sheets set status = 'SUBMITTED', submitted_at = now() where id = $1`, [sheet.id]);
  }
  await ctx.audit(input.submit ? 'ATTENDANCE_SUBMITTED' : 'ATTENDANCE_SAVED', 'attendance_sheet', sheet.id, { date, entries: input.entries.length }, { projectId: site.projectId, siteId: site.id });
  return one(ctx.db, 'select * from app.attendance_sheets where id = $1', [sheet.id]);
}

export async function finalizeSheet(ctx: Ctx, sheetId: string, action: 'FINALIZE' | 'REOPEN') {
  const sheet = await mustFind<any>(ctx.db, 'attendance_sheets', sheetId, 'Attendance sheet', { lock: true });
  if (action === 'FINALIZE') {
    if (sheet.status !== 'SUBMITTED') throw conflict('Only submitted attendance can be finalized');
    await ctx.db.query(`update app.attendance_sheets set status = 'FINALIZED', finalized_by = $2, finalized_at = now() where id = $1`, [sheetId, ctx.userId]);
  } else {
    await assertNotInApprovedPayroll(ctx, sheet.workDate);
    if (sheet.status === 'DRAFT') throw conflict('Sheet is already open');
    await ctx.db.query(`update app.attendance_sheets set status = 'DRAFT', finalized_by = null, finalized_at = null where id = $1`, [sheetId]);
  }
  await ctx.audit(`ATTENDANCE_${action}`, 'attendance_sheet', sheetId, { date: sheet.workDate }, { projectId: sheet.projectId, siteId: sheet.siteId });
  return { ok: true };
}

export async function requestAttendanceCorrection(ctx: Ctx, input: { attendanceId: string; newStatus: string; newOvertimeHours: number; reason: string }) {
  const a = await mustFind<any>(ctx.db, 'attendance', input.attendanceId, 'Attendance');
  await ctx.assertSite(a.siteId);
  await assertNotInApprovedPayroll(ctx, a.workDate);
  const pending = await one(ctx.db, `select 1 from app.attendance_corrections where attendance_id = $1 and status = 'PENDING'`, [a.id]);
  if (pending) throw conflict('A correction for this entry is already pending review');
  const c = await insert(ctx.db, 'attendance_corrections', {
    companyId: ctx.companyId, attendanceId: a.id, oldStatus: a.status, newStatus: input.newStatus, oldOvertime: a.overtimeHours, newOvertime: input.newOvertimeHours, reason: input.reason, requestedBy: ctx.userId,
  });
  if (ctx.role !== 'SITE_SUPERVISOR') await reviewAttendanceCorrection(ctx, c.id, 'APPROVE');
  await ctx.audit('ATTENDANCE_CORRECTION_REQUESTED', 'attendance', a.id, { from: a.status, to: input.newStatus, reason: input.reason }, { siteId: a.siteId });
  return c;
}

export async function reviewAttendanceCorrection(ctx: Ctx, id: string, action: 'APPROVE' | 'REJECT') {
  const c = await mustFind<any>(ctx.db, 'attendance_corrections', id, 'Correction', { lock: true });
  if (c.status !== 'PENDING') throw conflict('Correction already reviewed');
  if (action === 'APPROVE') {
    const a = await mustFind<any>(ctx.db, 'attendance', c.attendanceId, 'Attendance');
    await assertNotInApprovedPayroll(ctx, a.workDate);
    const hours = c.newStatus === 'PRESENT' ? 8 : c.newStatus === 'HALF_DAY' ? 4 : 0;
    await ctx.db.query('update app.attendance set status = $2, overtime_hours = $3, hours_worked = $4 where id = $1', [a.id, c.newStatus, ['PRESENT', 'HALF_DAY'].includes(c.newStatus) ? c.newOvertime : 0, hours]);
  }
  await ctx.db.query('update app.attendance_corrections set status = $2, reviewed_by = $3, reviewed_at = now() where id = $1', [id, action === 'APPROVE' ? 'APPROVED' : 'REJECTED', ctx.userId]);
  await ctx.audit(`ATTENDANCE_CORRECTION_${action}`, 'attendance_correction', id);
  return { ok: true };
}

// ───────────── Payroll ─────────────
export async function createPayrollPeriod(ctx: Ctx, input: { name: string; startDate: Date; endDate: Date }) {
  const overlap = await one<any>(ctx.db, `select name from app.payroll_periods where company_id = $1 and daterange(start_date, end_date, '[]') && daterange($2::date, $3::date, '[]')`, [ctx.companyId, iso(input.startDate), iso(input.endDate)]);
  if (overlap) throw conflict(`Period overlaps with "${overlap.name}"`);
  const p = await insert(ctx.db, 'payroll_periods', { companyId: ctx.companyId, name: input.name, startDate: iso(input.startDate), endDate: iso(input.endDate), createdBy: ctx.userId });
  await ctx.audit('PAYROLL_PERIOD_CREATED', 'payroll_period', p.id, { name: input.name });
  return p;
}

async function outstandingAdvance(ctx: Ctx, workerId: string) {
  const r = await one<any>(ctx.db, `select coalesce(sum(amount - recovered_amount), 0) as v from app.wage_advances where worker_id = $1 and status = 'OPEN'`, [workerId]);
  return Number(r.v);
}

/** Calculates wages from FINALIZED attendance, snapshotting current wage rates. */
export async function calculatePayroll(ctx: Ctx, periodId: string) {
  const period = await mustFind<any>(ctx.db, 'payroll_periods', periodId, 'Payroll period', { lock: true });
  if (!['DRAFT', 'CALCULATED'].includes(period.status)) throw conflict('Approved payroll cannot be recalculated');
  await ctx.db.query('delete from app.wage_records where payroll_period_id = $1', [periodId]);
  const rows = await many<any>(ctx.db,
    `select a.worker_id, a.project_id, a.site_id, w.daily_wage, w.overtime_rate_per_hour,
            count(*) filter (where a.status = 'PRESENT')::int as present, count(*) filter (where a.status = 'HALF_DAY')::int as half,
            coalesce(sum(a.overtime_hours), 0) as ot
       from app.attendance a join app.attendance_sheets s on s.id = a.sheet_id and s.status = 'FINALIZED'
       join app.workers w on w.id = a.worker_id
      where a.company_id = $1 and a.work_date between $2 and $3 and a.status in ('PRESENT','HALF_DAY')
      group by a.worker_id, a.project_id, a.site_id, w.daily_wage, w.overtime_rate_per_hour`,
    [ctx.companyId, period.startDate, period.endDate]);
  const byWorker = new Map<string, any[]>();
  for (const r of rows) byWorker.set(r.workerId, [...(byWorker.get(r.workerId) ?? []), r]);
  let totalGross = 0;
  let totalNet = 0;
  for (const [workerId, parts] of byWorker) {
    const wage = Number(parts[0].dailyWage);
    const otRate = Number(parts[0].overtimeRatePerHour);
    const breakdown = parts.map((p) => {
      const units = p.present + p.half * 0.5;
      const gross = round2(units * wage + Number(p.ot) * otRate);
      return { projectId: p.projectId, siteId: p.siteId, dayUnits: units, overtimeHours: Number(p.ot), gross };
    });
    const present = parts.reduce((s, p) => s + p.present, 0);
    const half = parts.reduce((s, p) => s + p.half, 0);
    const ot = parts.reduce((s, p) => s + Number(p.ot), 0);
    const units = present + half * 0.5;
    const base = round2(units * wage);
    const otAmt = round2(ot * otRate);
    const gross = round2(base + otAmt);
    const recovery = round2(Math.min(await outstandingAdvance(ctx, workerId), gross));
    const net = round2(gross - recovery);
    totalGross += gross;
    totalNet += net;
    await insert(ctx.db, 'wage_records', {
      companyId: ctx.companyId, payrollPeriodId: periodId, workerId, dailyWageSnapshot: wage, otRateSnapshot: otRate, presentDays: present, halfDays: half, dayUnits: units,
      overtimeHours: ot, baseWages: base, overtimeAmount: otAmt, gross, advanceRecovery: recovery, deductions: 0, netPayable: net, projectBreakdown: JSON.stringify(breakdown),
    });
  }
  const unfinalized = await one<any>(ctx.db, `select count(*)::int as n from app.attendance_sheets where company_id = $1 and work_date between $2 and $3 and status <> 'FINALIZED'`, [ctx.companyId, period.startDate, period.endDate]);
  await ctx.db.query(`update app.payroll_periods set status = 'CALCULATED', total_gross = $2, total_net = $3 where id = $1`, [periodId, round2(totalGross), round2(totalNet)]);
  await ctx.audit('PAYROLL_CALCULATED', 'payroll_period', periodId, { workers: byWorker.size, gross: round2(totalGross) });
  return { workers: byWorker.size, totalGross: round2(totalGross), totalNet: round2(totalNet), unfinalizedSheets: unfinalized.n };
}

export async function adjustWageRecord(ctx: Ctx, id: string, input: { deductions: number; advanceRecovery?: number; notes?: string | null }) {
  const w = await mustFind<any>(ctx.db, 'wage_records', id, 'Wage record', { lock: true });
  const period = await mustFind<any>(ctx.db, 'payroll_periods', w.payrollPeriodId, 'Period');
  if (period.status !== 'CALCULATED') throw conflict('Only calculated (unapproved) payroll can be adjusted');
  const recovery = round2(input.advanceRecovery ?? Number(w.advanceRecovery));
  const maxRecovery = await outstandingAdvance(ctx, w.workerId);
  if (recovery > maxRecovery + 1e-9) throw badRequest(`Advance recovery cannot exceed outstanding advances (${maxRecovery})`);
  const net = round2(Number(w.gross) - recovery - input.deductions);
  if (net < 0) throw badRequest('Deductions and recovery cannot exceed gross wages');
  await ctx.db.query('update app.wage_records set deductions = $2, advance_recovery = $3, net_payable = $4, notes = $5 where id = $1', [id, input.deductions, recovery, net, input.notes ?? null]);
  await ctx.db.query(`update app.payroll_periods set total_net = (select coalesce(sum(net_payable),0) from app.wage_records where payroll_period_id = $1) where id = $1`, [period.id]);
  return { netPayable: net };
}

export async function approvePayroll(ctx: Ctx, periodId: string) {
  const period = await mustFind<any>(ctx.db, 'payroll_periods', periodId, 'Payroll period', { lock: true });
  if (period.status !== 'CALCULATED') throw conflict('Calculate the payroll before approving');
  const records = await many<any>(ctx.db, 'select * from app.wage_records where payroll_period_id = $1', [periodId]);
  if (!records.length) throw badRequest('Nothing to approve — no wages calculated for this period');
  const lines: JLine[] = [];
  for (const r of records) {
    const parts: any[] = r.projectBreakdown ?? [];
    let allocated = 0;
    parts.forEach((p, i) => {
      const amt = i === parts.length - 1 ? fromPaise(toPaise(r.gross) - allocated) : round2(p.gross);
      allocated += toPaise(amt);
      lines.push({ key: 'COST_LABOUR', debit: amt, projectId: p.projectId, siteId: p.siteId, costCategory: 'LABOUR', partyType: 'WORKER', partyId: r.workerId });
    });
    lines.push({ key: 'WAGE_ADVANCES', credit: Number(r.advanceRecovery), partyType: 'WORKER', partyId: r.workerId, memo: 'Advance recovered' });
    lines.push({ key: 'OTHER_INCOME', credit: Number(r.deductions), partyType: 'WORKER', partyId: r.workerId, memo: 'Wage deductions' });
    lines.push({ key: 'WAGES_PAYABLE', credit: Number(r.netPayable), partyType: 'WORKER', partyId: r.workerId });
    // FIFO recovery against open advances
    let left = toPaise(r.advanceRecovery);
    if (left > 0) {
      const advs = await many<any>(ctx.db, `select * from app.wage_advances where worker_id = $1 and status = 'OPEN' order by advance_date, created_at for update`, [r.workerId]);
      for (const a of advs) {
        if (left <= 0) break;
        const avail = toPaise(a.amount) - toPaise(a.recoveredAmount);
        const take = Math.min(avail, left);
        left -= take;
        const rec = fromPaise(toPaise(a.recoveredAmount) + take);
        await ctx.db.query('update app.wage_advances set recovered_amount = $2, status = $3 where id = $1', [a.id, rec, rec >= Number(a.amount) ? 'RECOVERED' : 'OPEN']);
      }
    }
  }
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, { date: period.endDate, description: `Payroll ${period.name}`, sourceType: 'PAYROLL', sourceId: periodId, lines });
  await ctx.db.query(`update app.wage_records set status = case when net_payable = 0 then 'PAID' else 'APPROVED' end where payroll_period_id = $1`, [periodId]);
  await ctx.db.query(`update app.payroll_periods set status = 'APPROVED', approved_by = $2, approved_at = now(), journal_entry_id = $3 where id = $1`, [periodId, ctx.userId, je?.id ?? null]);
  await refreshPeriodStatus(ctx, periodId);
  await ctx.audit('PAYROLL_APPROVED', 'payroll_period', periodId, { gross: period.totalGross });
  return { ok: true };
}

async function refreshPeriodStatus(ctx: Ctx, periodId: string) {
  const r = await one<any>(ctx.db, `select count(*) filter (where status <> 'PAID')::int as open, coalesce(sum(paid_amount),0) as paid from app.wage_records where payroll_period_id = $1`, [periodId]);
  const status = r.open === 0 ? 'PAID' : Number(r.paid) > 0 ? 'PARTIALLY_PAID' : 'APPROVED';
  await ctx.db.query(`update app.payroll_periods set status = $2 where id = $1 and status in ('APPROVED','PARTIALLY_PAID','PAID')`, [periodId, status]);
}

export async function payWages(ctx: Ctx, input: { wageRecordId: string; financialAccountId: string; amount: number; date: Date; method: string; reference?: string | null; notes?: string | null }) {
  const w = await mustFind<any>(ctx.db, 'wage_records', input.wageRecordId, 'Wage record', { lock: true });
  if (!['APPROVED', 'PARTIALLY_PAID'].includes(w.status)) throw conflict('Wages must be approved before payment');
  const outstanding = round2(Number(w.netPayable) - Number(w.paidAmount));
  if (input.amount > outstanding + 1e-9) throw badRequest(`Payment exceeds outstanding wages (${outstanding})`);
  const pay = await insert(ctx.db, 'wage_payments', {
    companyId: ctx.companyId, number: await nextNumber(ctx.db, ctx.companyId, 'WPAY', 'WPAY'), wageRecordId: w.id, workerId: w.workerId, financialAccountId: input.financialAccountId,
    amount: input.amount, paymentDate: input.date, method: input.method, reference: input.reference, notes: input.notes, createdBy: ctx.userId,
  });
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: input.date, description: `Wage payment ${pay.number}`, sourceType: 'WAGE_PAYMENT', sourceId: pay.id,
    lines: [
      { key: 'WAGES_PAYABLE', debit: input.amount, partyType: 'WORKER', partyId: w.workerId },
      await cashLine(ctx.db, ctx.companyId, input.financialAccountId, input.amount, 'credit', { method: input.method, reference: input.reference, partyType: 'WORKER', partyId: w.workerId }),
    ],
  });
  const paid = round2(Number(w.paidAmount) + input.amount);
  await ctx.db.query('update app.wage_records set paid_amount = $2, status = $3 where id = $1', [w.id, paid, paid >= Number(w.netPayable) ? 'PAID' : 'PARTIALLY_PAID']);
  await ctx.db.query('update app.wage_payments set journal_entry_id = $2 where id = $1', [pay.id, je!.id]);
  await refreshPeriodStatus(ctx, w.payrollPeriodId);
  await ctx.audit('WAGES_PAID', 'wage_payment', pay.id, { amount: input.amount });
  return pay;
}

export async function payAllWages(ctx: Ctx, periodId: string, input: { financialAccountId: string; date: Date; method: string; reference?: string | null }) {
  const records = await many<any>(ctx.db, `select id, net_payable - paid_amount as due from app.wage_records where payroll_period_id = $1 and status in ('APPROVED','PARTIALLY_PAID')`, [periodId]);
  let total = 0;
  for (const r of records) {
    if (Number(r.due) <= 0) continue;
    await payWages(ctx, { wageRecordId: r.id, financialAccountId: input.financialAccountId, amount: round2(Number(r.due)), date: input.date, method: input.method, reference: input.reference });
    total += Number(r.due);
  }
  return { paidRecords: records.length, total: round2(total) };
}

export async function reverseWagePayment(ctx: Ctx, id: string, reason: string) {
  const pay = await mustFind<any>(ctx.db, 'wage_payments', id, 'Wage payment', { lock: true });
  if (pay.status !== 'POSTED') throw conflict('Payment already reversed');
  const w = await mustFind<any>(ctx.db, 'wage_records', pay.wageRecordId, 'Wage record', { lock: true });
  await reverseJournal(ctx.db, ctx.companyId, ctx.userId, pay.journalEntryId, reason);
  await ctx.db.query(`update app.wage_payments set status = 'REVERSED' where id = $1`, [id]);
  const paid = round2(Number(w.paidAmount) - Number(pay.amount));
  await ctx.db.query('update app.wage_records set paid_amount = $2, status = $3 where id = $1', [w.id, paid, paid <= 0 ? 'APPROVED' : 'PARTIALLY_PAID']);
  await refreshPeriodStatus(ctx, w.payrollPeriodId);
  await ctx.audit('WAGE_PAYMENT_REVERSED', 'wage_payment', id, { reason });
}

export async function giveAdvance(ctx: Ctx, input: { workerId: string; projectId?: string | null; financialAccountId: string; amount: number; date: Date; method: string; reference?: string | null; notes?: string | null }) {
  const worker = await mustFind<any>(ctx.db, 'workers', input.workerId, 'Worker');
  const adv = await insert(ctx.db, 'wage_advances', {
    companyId: ctx.companyId, number: await nextNumber(ctx.db, ctx.companyId, 'ADV', 'ADV'), workerId: worker.id, projectId: input.projectId, financialAccountId: input.financialAccountId,
    amount: input.amount, advanceDate: input.date, method: input.method, reference: input.reference, notes: input.notes, createdBy: ctx.userId,
  });
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: input.date, description: `Wage advance ${adv.number} — ${worker.name}`, sourceType: 'WAGE_ADVANCE', sourceId: adv.id,
    lines: [
      { key: 'WAGE_ADVANCES', debit: input.amount, partyType: 'WORKER', partyId: worker.id, projectId: input.projectId },
      await cashLine(ctx.db, ctx.companyId, input.financialAccountId, input.amount, 'credit', { method: input.method, reference: input.reference, partyType: 'WORKER', partyId: worker.id, projectId: input.projectId }),
    ],
  });
  await ctx.db.query('update app.wage_advances set journal_entry_id = $2 where id = $1', [adv.id, je!.id]);
  await ctx.audit('WAGE_ADVANCE_GIVEN', 'wage_advance', adv.id, { amount: input.amount, worker: worker.name });
  return adv;
}
