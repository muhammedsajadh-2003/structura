import type { Ctx } from '../core/http';
import { badRequest, conflict, forbidden } from '../core/errors';
import { nextNumber } from '../core/numbering';
import { insert, many, mustFind, one } from '../core/sql';

const iso = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const idem = (ctx: Ctx) => (ctx.req.headers['idempotency-key'] as string | undefined)?.slice(0, 100) || null;

async function linkPhotos(ctx: Ctx, ids: string[], entityType: string, entityId: string, siteId: string) {
  if (!ids.length) return;
  const r = await ctx.db.query(
    `update app.documents set entity_type = $1, entity_id = $2 where company_id = $3 and id = any($4::uuid[]) and site_id = $5 and deleted_at is null`,
    [entityType, entityId, ctx.companyId, ids, siteId]);
  if (r.rowCount !== ids.length) throw badRequest('Some photos were not found for this site');
}

export async function recalcProjectCompletion(ctx: Ctx, projectId: string) {
  await ctx.db.query(
    `update app.projects set completion_pct = coalesce((select round(avg(completion_pct), 2) from app.project_tasks where project_id = $1 and deleted_at is null), completion_pct) where id = $1`,
    [projectId]);
}

export async function recordProgress(ctx: Ctx, input: {
  siteId: string; taskId?: string | null; stageId?: string | null; workDate: Date; description: string; quantityCompleted?: number | null; unit?: string | null;
  completionPct?: number | null; startTime?: string | null; endTime?: string | null; workersInvolved?: number | null; remarks?: string | null; photoIds: string[];
  delay?: { reason: string; expectedDays: number; requiredAction?: string | null } | null;
}) {
  const clientRef = idem(ctx);
  if (clientRef) {
    const ex = await one(ctx.db, 'select * from app.site_progress_updates where company_id = $1 and client_ref = $2', [ctx.companyId, clientRef]);
    if (ex) return ex;
  }
  const site = await ctx.assertSite(input.siteId);
  let task: any = null;
  if (input.taskId) {
    task = await mustFind<any>(ctx.db, 'project_tasks', input.taskId, 'Task', { lock: true });
    if (task.projectId !== site.projectId || (task.siteId && task.siteId !== site.id)) throw badRequest('Task does not belong to this site');
    if (ctx.role === 'SITE_SUPERVISOR' && task.supervisorId && task.supervisorId !== ctx.userId) throw forbidden('This task is assigned to another supervisor');
  }
  if (iso(input.workDate) > iso(new Date())) throw badRequest('Work date cannot be in the future');
  const up = await insert(ctx.db, 'site_progress_updates', {
    companyId: ctx.companyId, projectId: site.projectId, siteId: site.id, taskId: task?.id ?? null, stageId: input.stageId ?? task?.stageId ?? null,
    workDate: iso(input.workDate), description: input.description, quantityCompleted: input.quantityCompleted, unit: input.unit ?? task?.unit,
    completionPct: input.completionPct, previousPct: task?.completionPct ?? null, startTime: input.startTime, endTime: input.endTime,
    workersInvolved: input.workersInvolved, remarks: input.remarks, isDelay: !!input.delay, delayReason: input.delay?.reason,
    delayDays: input.delay?.expectedDays, requiredAction: input.delay?.requiredAction, clientRef, createdBy: ctx.userId,
  });
  if (task) {
    const pct = input.completionPct ?? Number(task.completionPct);
    const status = pct >= 100 ? 'COMPLETED' : input.delay ? 'BLOCKED' : pct > 0 ? 'IN_PROGRESS' : task.status;
    await ctx.db.query(
      `update app.project_tasks set completion_pct = $2, status = $3, completed_quantity = completed_quantity + coalesce($4, 0),
         actual_start = coalesce(actual_start, $5::date), completed_at = case when $3 = 'COMPLETED' then coalesce(completed_at, now()) else null end, updated_by = $6 where id = $1`,
      [task.id, pct, status, input.quantityCompleted ?? 0, iso(input.workDate), ctx.userId]);
    await recalcProjectCompletion(ctx, site.projectId);
  }
  await linkPhotos(ctx, input.photoIds, 'PROGRESS', up.id, site.id);
  await ctx.audit(input.delay ? 'DELAY_REPORTED' : 'PROGRESS_RECORDED', 'site_progress', up.id, { taskId: task?.id, pct: input.completionPct, delay: input.delay?.reason }, { projectId: site.projectId, siteId: site.id });
  return up;
}

// ───────────── Daily site reports ─────────────
export async function saveDailyReport(ctx: Ctx, input: any) {
  const site = await ctx.assertSite(input.siteId);
  const date = iso(input.reportDate);
  if (date > iso(new Date())) throw badRequest('Report date cannot be in the future');
  let report = await one<any>(ctx.db, 'select * from app.daily_site_reports where site_id = $1 and report_date = $2 for update', [site.id, date]);
  const fields = {
    weather: input.weather, workingHours: input.workingHours, stages: input.stages, workPerformed: input.workPerformed, workCompleted: input.workCompleted,
    quantityCompleted: input.quantityCompleted, workersPresent: input.workersPresent, workersAbsent: input.workersAbsent, materialsConsumed: input.materialsConsumed,
    materialsReceived: input.materialsReceived, equipmentUsed: input.equipmentUsed, issues: input.issues, delays: input.delays,
    safetyObservations: input.safetyObservations, nextDayPlan: input.nextDayPlan, remarks: input.remarks,
  };
  if (report) {
    if (!['DRAFT', 'CORRECTION_REQUESTED'].includes(report.status)) throw conflict(`A ${report.status.toLowerCase().replace('_', ' ')} report already exists for ${date}`);
    if (ctx.role === 'SITE_SUPERVISOR' && report.supervisorId !== ctx.userId) throw forbidden('This report was created by another supervisor');
    const cols = Object.keys(fields);
    const sets = cols.map((k, i) => `${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)} = $${i + 2}`).join(', ');
    await ctx.db.query(`update app.daily_site_reports set ${sets} where id = $1`, [report.id, ...cols.map((k) => (fields as any)[k] ?? null)]);
  } else {
    report = await insert(ctx.db, 'daily_site_reports', {
      companyId: ctx.companyId, reportNumber: await nextNumber(ctx.db, ctx.companyId, 'DSR', 'DSR'), projectId: site.projectId, siteId: site.id,
      supervisorId: ctx.userId, reportDate: date, ...fields, clientRef: idem(ctx),
    });
  }
  await linkPhotos(ctx, input.photoIds ?? [], 'DAILY_REPORT', report.id, site.id);
  if (input.submit) {
    const fresh = await one<any>(ctx.db, 'select * from app.daily_site_reports where id = $1', [report.id]);
    const version = fresh.status === 'CORRECTION_REQUESTED' ? fresh.version + 1 : fresh.version;
    await ctx.db.query(`update app.daily_site_reports set status = 'SUBMITTED', submitted_at = now(), version = $2 where id = $1`, [report.id, version]);
    await insert(ctx.db, 'daily_report_versions', { companyId: ctx.companyId, reportId: report.id, version, snapshot: { ...fresh, status: 'SUBMITTED', version }, submittedBy: ctx.userId });
    await ctx.audit('DAILY_REPORT_SUBMITTED', 'daily_site_report', report.id, { date, version }, { projectId: site.projectId, siteId: site.id });
  }
  return one(ctx.db, 'select * from app.daily_site_reports where id = $1', [report.id]);
}

/** Suggested values for a daily report, built from the day's actual site records. */
export async function dailyReportPrefill(ctx: Ctx, siteId: string, date: string) {
  await ctx.assertSite(siteId);
  const att = await one<any>(ctx.db, `select count(*) filter (where status in ('PRESENT','HALF_DAY'))::int as present, count(*) filter (where status in ('ABSENT','LEAVE'))::int as absent
      from app.attendance where site_id = $1 and work_date = $2`, [siteId, date]);
  const consumed = await many<any>(ctx.db, `select m.name, m.unit, sum(i.quantity) as qty, sum(i.wastage) as wastage from app.material_consumption c
      join app.material_consumption_items i on i.consumption_id = c.id join app.materials m on m.id = i.material_id
      where c.site_id = $1 and c.consumption_date = $2 group by m.name, m.unit`, [siteId, date]);
  const received = await many<any>(ctx.db, `select m.name, m.unit, sum(t.qty_in) as qty from app.inventory_transactions t join app.materials m on m.id = t.material_id
      join app.warehouses w on w.id = t.warehouse_id and w.site_id = $1 where t.txn_date = $2 and t.txn_type in ('TRANSFER_IN','PURCHASE_RECEIPT') group by m.name, m.unit`, [siteId, date]);
  const progress = await many<any>(ctx.db, `select p.description, p.quantity_completed, p.unit, p.is_delay, t.title as task from app.site_progress_updates p left join app.project_tasks t on t.id = p.task_id
      where p.site_id = $1 and p.work_date = $2 order by p.created_at`, [siteId, date]);
  const issues = await many<any>(ctx.db, `select title, priority from app.site_issues where site_id = $1 and created_at::date = $2`, [siteId, date]);
  const delays = progress.filter((p: any) => p.isDelay);
  return {
    workersPresent: att.present, workersAbsent: att.absent,
    materialsConsumed: consumed.map((c: any) => `${c.name}: ${Number(c.qty)} ${c.unit}${Number(c.wastage) ? ` (+${Number(c.wastage)} wastage)` : ''}`).join('\n'),
    materialsReceived: received.map((r: any) => `${r.name}: ${Number(r.qty)} ${r.unit}`).join('\n'),
    workPerformed: progress.map((p: any) => `${p.task ? `${p.task}: ` : ''}${p.description}${p.quantityCompleted ? ` (${Number(p.quantityCompleted)} ${p.unit ?? ''})` : ''}`).join('\n'),
    issues: issues.map((i: any) => `[${i.priority}] ${i.title}`).join('\n'),
    delays: delays.length ? `${delays.length} delay(s) reported` : '',
  };
}

export async function reviewDailyReport(ctx: Ctx, id: string, input: { action: 'APPROVE' | 'REQUEST_CORRECTION' | 'MARK_REVIEWED'; notes?: string | null }) {
  const r = await mustFind<any>(ctx.db, 'daily_site_reports', id, 'Daily report', { lock: true });
  if (!['SUBMITTED', 'REVIEWED'].includes(r.status)) throw conflict('Only submitted reports can be reviewed');
  const status = { APPROVE: 'APPROVED', REQUEST_CORRECTION: 'CORRECTION_REQUESTED', MARK_REVIEWED: 'REVIEWED' }[input.action];
  await ctx.db.query('update app.daily_site_reports set status = $2, reviewed_by = $3, reviewed_at = now(), review_notes = $4 where id = $1', [id, status, ctx.userId, input.notes ?? null]);
  await ctx.audit(`DAILY_REPORT_${input.action}`, 'daily_site_report', id, { notes: input.notes }, { projectId: r.projectId, siteId: r.siteId });
  return { status };
}

// ───────────── Site issues ─────────────
export async function createIssue(ctx: Ctx, input: { siteId: string; title: string; category: string; description: string; priority: string; requiredAction?: string | null; photoIds: string[] }) {
  const clientRef = idem(ctx);
  if (clientRef) {
    const ex = await one(ctx.db, 'select * from app.site_issues where company_id = $1 and client_ref = $2', [ctx.companyId, clientRef]);
    if (ex) return ex;
  }
  const site = await ctx.assertSite(input.siteId);
  const issue = await insert(ctx.db, 'site_issues', {
    companyId: ctx.companyId, issueNumber: await nextNumber(ctx.db, ctx.companyId, 'ISS', 'ISS'), projectId: site.projectId, siteId: site.id, title: input.title,
    category: input.category, description: input.description, priority: input.priority, requiredAction: input.requiredAction, reportedBy: ctx.userId, clientRef,
  });
  await insert(ctx.db, 'site_issue_events', { companyId: ctx.companyId, issueId: issue.id, status: 'OPEN', notes: 'Reported', actorId: ctx.userId });
  await linkPhotos(ctx, input.photoIds, 'ISSUE', issue.id, site.id);
  await ctx.audit('SITE_ISSUE_REPORTED', 'site_issue', issue.id, { priority: input.priority }, { projectId: site.projectId, siteId: site.id });
  return issue;
}

export async function updateIssue(ctx: Ctx, id: string, input: { status: string; resolutionNotes?: string | null }) {
  const issue = await mustFind<any>(ctx.db, 'site_issues', id, 'Issue', { lock: true });
  await ctx.db.query(
    `update app.site_issues set status = $2, resolution_notes = coalesce($3, resolution_notes),
       resolved_at = case when $2 in ('RESOLVED','CLOSED') then coalesce(resolved_at, now()) else null end where id = $1`,
    [id, input.status, input.resolutionNotes ?? null]);
  await insert(ctx.db, 'site_issue_events', { companyId: ctx.companyId, issueId: id, status: input.status, notes: input.resolutionNotes, actorId: ctx.userId });
  await ctx.audit('SITE_ISSUE_UPDATED', 'site_issue', id, { status: input.status }, { projectId: issue.projectId, siteId: issue.siteId });
  return { ok: true };
}
