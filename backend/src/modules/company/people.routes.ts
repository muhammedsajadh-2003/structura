import { Router } from 'express';
import { z } from 'zod';
import { assignmentSchema, clientSchema, listQuerySchema, supervisorSchema } from '../../shared';
import { route } from '../../core/http';
import { masterCrud } from '../../core/crud';
import { ListQuery, insert, many, mustFind, one } from '../../core/sql';
import { badRequest, conflict, notFound } from '../../core/errors';
import { hashPassword, randomToken } from '../../core/crypto';
import { assertWithinLimit } from '../../services/entitlement.service';
import { issuePasswordReset } from '../auth/auth.routes';
import { env } from '../../config/env';

const owner = route({ roles: ['COMPANY_OWNER'] });

// ───────────── Site supervisors ─────────────
export const supervisorsRouter = Router();

async function loadSupervisor(ctx: any, id: string) {
  const s = await one<any>(ctx.db, `select * from app.users where id = $1 and company_id = $2 and role = 'SITE_SUPERVISOR' and deleted_at is null`, [id, ctx.companyId]);
  if (!s) throw notFound('Supervisor');
  return s;
}

supervisorsRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select u.id, u.company_id, u.name, u.email, u.phone, u.employee_ref, u.status, u.last_login_at, u.created_at, u.joining_date, u.deleted_at, u.role,
      coalesce((select json_agg(json_build_object('assignmentId', a.id, 'siteId', s.id, 'siteName', s.name, 'siteCode', s.code, 'projectId', p.id, 'projectName', p.name, 'startDate', a.start_date, 'endDate', a.end_date, 'assignedAt', a.created_at) order by a.created_at)
         from app.site_supervisor_assignments a join app.project_sites s on s.id = a.site_id join app.projects p on p.id = s.project_id
         where a.supervisor_id = u.id and a.revoked_at is null), '[]') as assignments,
      (select max(r.submitted_at) from app.daily_site_reports r where r.supervisor_id = u.id) as last_report_at,
      (select count(*) from app.daily_site_reports r where r.supervisor_id = u.id and r.status <> 'DRAFT')::int as reports_submitted,
      (select count(*) from app.daily_site_reports r where r.supervisor_id = u.id and r.status in ('DRAFT','CORRECTION_REQUESTED'))::int as reports_pending,
      (select count(*) from app.material_requests m where m.requested_by = u.id)::int as material_requests,
      (select count(*) from app.expenses e where e.submitted_by = u.id)::int as expense_submissions,
      (select count(*) from app.attendance_sheets sh where sh.recorded_by = u.id)::int as attendance_sheets
    from app.users u) x`)
    .add('company_id = ?', ctx.companyId).add(`role = 'SITE_SUPERVISOR'`).add('deleted_at is null')
    .search(q.search, ['name', 'email', 'phone', 'employee_ref'])
    .addIf(q.status, 'status = ?', q.status);
  if (ctx.req.query.all === '1') return { items: await lq.all(ctx.db, 'name asc') };
  return lq.page(ctx.db, { ...q, sortable: { name: 'name', lastLogin: 'last_login_at', createdAt: 'created_at' }, defaultSort: 'created_at' });
}));

supervisorsRouter.get('/:id', owner(async (ctx) => {
  const s = await loadSupervisor(ctx, ctx.params.id);
  delete s.passwordHash; delete s.mfaSecret;
  const assignments = await many(ctx.db, `select a.*, s.name as site_name, s.code as site_code, p.name as project_name, ab.name as assigned_by_name, rb.name as revoked_by_name
      from app.site_supervisor_assignments a join app.project_sites s on s.id = a.site_id join app.projects p on p.id = s.project_id
      left join app.users ab on ab.id = a.assigned_by left join app.users rb on rb.id = a.revoked_by
      where a.supervisor_id = $1 order by a.created_at desc`, [s.id]);
  const activity = await many(ctx.db, `select a.action, a.entity, a.entity_id, a.created_at, a.details, si.name as site_name from app.audit_logs a left join app.project_sites si on si.id = a.site_id
      where a.actor_id = $1 order by a.created_at desc limit 100`, [s.id]);
  const stats = await one(ctx.db, `select
      (select count(*) from app.daily_site_reports where supervisor_id = $1 and status <> 'DRAFT')::int as reports_submitted,
      (select count(*) from app.material_requests where requested_by = $1)::int as material_requests,
      (select count(*) from app.expenses where submitted_by = $1)::int as expenses,
      (select coalesce(sum(total),0) from app.expenses where submitted_by = $1 and status in ('APPROVED','PAID','PARTIALLY_PAID')) as expenses_approved_value,
      (select count(*) from app.attendance_sheets where recorded_by = $1)::int as attendance_sheets,
      (select count(*) from app.site_issues where reported_by = $1)::int as issues`, [s.id]);
  return { supervisor: s, assignments, activity, stats };
}));

supervisorsRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(supervisorSchema);
  await assertWithinLimit(ctx.db, await ctx.entitlements(), 'maxSupervisors');
  const exists = await one(ctx.db, `select 1 from app.users where lower(email) = lower($1) and deleted_at is null`, [b.email]);
  if (exists) throw conflict('A user with this email already exists');
  const tempPassword = b.password ?? `Sv-${randomToken(6)}9A`;
  const u = await insert(ctx.db, 'users', {
    companyId: ctx.companyId, role: 'SITE_SUPERVISOR', email: b.email, passwordHash: await hashPassword(tempPassword), name: b.name, phone: b.phone || null,
    employeeRef: b.employeeRef, joiningDate: b.joiningDate, address: b.address, emergencyContact: b.emergencyContact, createdBy: ctx.userId,
  });
  await ctx.audit('SUPERVISOR_CREATED', 'user', u.id, { email: b.email });
  return { id: u.id, name: u.name, email: u.email, temporaryPassword: b.password ? undefined : tempPassword };
}));

supervisorsRouter.put('/:id', owner(async (ctx) => {
  const b = ctx.body(supervisorSchema.omit({ password: true }));
  const s = await loadSupervisor(ctx, ctx.params.id);
  const dup = await one(ctx.db, `select 1 from app.users where lower(email) = lower($1) and id <> $2 and deleted_at is null`, [b.email, s.id]);
  if (dup) throw conflict('Email already in use');
  await ctx.db.query(`update app.users set name = $2, email = $3, phone = $4, employee_ref = $5, joining_date = $6, address = $7, emergency_contact = $8 where id = $1`,
    [s.id, b.name, b.email, b.phone || null, b.employeeRef ?? null, b.joiningDate ?? null, b.address ?? null, b.emergencyContact ?? null]);
  await ctx.audit('SUPERVISOR_UPDATED', 'user', s.id);
  return { ok: true };
}));

supervisorsRouter.patch('/:id/status', owner(async (ctx) => {
  const { status } = ctx.body(z.object({ status: z.enum(['ACTIVE', 'INACTIVE']) }));
  const s = await loadSupervisor(ctx, ctx.params.id);
  if (status === 'ACTIVE' && s.status !== 'ACTIVE') await assertWithinLimit(ctx.db, await ctx.entitlements(), 'maxSupervisors');
  await ctx.db.query('update app.users set status = $2 where id = $1', [s.id, status]);
  if (status === 'INACTIVE') await ctx.db.query('update app.sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [s.id]);
  await ctx.audit(status === 'ACTIVE' ? 'SUPERVISOR_REACTIVATED' : 'SUPERVISOR_DEACTIVATED', 'user', s.id);
  return { ok: true };
}));

supervisorsRouter.post('/:id/reset-credentials', owner(async (ctx) => {
  const s = await loadSupervisor(ctx, ctx.params.id);
  const token = await issuePasswordReset(ctx.db, s.id, ctx.userId);
  await ctx.audit('SUPERVISOR_CREDENTIALS_RESET', 'user', s.id);
  return { resetUrl: `${env.APP_URL.split(',')[0]}/reset-password?token=${encodeURIComponent(token)}`, expiresInHours: 24 };
}));

// ───────────── Site assignments ─────────────
export const assignmentsRouter = Router();
assignmentsRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(assignmentSchema);
  const s = await loadSupervisor(ctx, b.supervisorId);
  if (s.status !== 'ACTIVE') throw badRequest('Supervisor account is inactive');
  const site = await mustFind<any>(ctx.db, 'project_sites', b.siteId, 'Site');
  if (b.startDate && b.endDate && b.endDate < b.startDate) throw badRequest('End date must be after start date');
  const dup = await one(ctx.db, 'select 1 from app.site_supervisor_assignments where site_id = $1 and supervisor_id = $2 and revoked_at is null', [site.id, s.id]);
  if (dup) throw conflict('Supervisor is already assigned to this site');
  const a = await insert(ctx.db, 'site_supervisor_assignments', { companyId: ctx.companyId, siteId: site.id, supervisorId: s.id, startDate: b.startDate, endDate: b.endDate, assignedBy: ctx.userId });
  await ctx.audit('SUPERVISOR_ASSIGNED', 'site_supervisor_assignment', a.id, { supervisor: s.name, site: site.name }, { projectId: site.projectId, siteId: site.id });
  return a;
}));

/** Replace supervisor on a site: revokes current active assignments and assigns the new one atomically. */
assignmentsRouter.post('/replace', owner(async (ctx) => {
  const b = ctx.body(assignmentSchema.extend({ reason: z.string().trim().max(300).optional() }));
  const site = await mustFind<any>(ctx.db, 'project_sites', b.siteId, 'Site');
  const s = await loadSupervisor(ctx, b.supervisorId);
  await ctx.db.query(`update app.site_supervisor_assignments set revoked_at = now(), revoked_by = $2, revoke_reason = $3 where site_id = $1 and revoked_at is null and supervisor_id <> $4`,
    [site.id, ctx.userId, b.reason ?? 'Replaced', s.id]);
  const existing = await one(ctx.db, 'select id from app.site_supervisor_assignments where site_id = $1 and supervisor_id = $2 and revoked_at is null', [site.id, s.id]);
  const a = existing ?? await insert(ctx.db, 'site_supervisor_assignments', { companyId: ctx.companyId, siteId: site.id, supervisorId: s.id, startDate: b.startDate, endDate: b.endDate, assignedBy: ctx.userId });
  await ctx.audit('SUPERVISOR_REPLACED', 'project_site', site.id, { supervisor: s.name, reason: b.reason }, { projectId: site.projectId, siteId: site.id });
  return a;
}));

/** Unassigning takes effect immediately: access is re-evaluated from the DB on every request. */
assignmentsRouter.post('/:id/revoke', owner(async (ctx) => {
  const { reason } = ctx.body(z.object({ reason: z.string().trim().max(300).optional() }));
  const a = await mustFind<any>(ctx.db, 'site_supervisor_assignments', ctx.params.id, 'Assignment');
  if (a.revokedAt) throw conflict('Assignment already revoked');
  await ctx.db.query('update app.site_supervisor_assignments set revoked_at = now(), revoked_by = $2, revoke_reason = $3 where id = $1', [a.id, ctx.userId, reason ?? null]);
  await ctx.audit('SUPERVISOR_UNASSIGNED', 'site_supervisor_assignment', a.id, { reason }, { siteId: a.siteId });
  return { ok: true };
}));

// ───────────── Clients ─────────────
export const clientsRouter = Router();
clientsRouter.get('/:id/ledger', owner(async (ctx) => {
  const client = await mustFind<any>(ctx.db, 'clients', ctx.params.id, 'Client');
  const lines = await many<any>(ctx.db, `select l.entry_date, e.entry_number, e.description, e.source_type, a.system_key, l.debit, l.credit, p.name as project_name
      from app.journal_entry_lines l join app.journal_entries e on e.id = l.entry_id join app.chart_of_accounts a on a.id = l.account_id
      left join app.projects p on p.id = l.project_id
     where l.company_id = $1 and l.party_type = 'CLIENT' and l.party_id = $2 and a.system_key in ('AR','CUSTOMER_ADVANCES') order by l.entry_date, e.created_at`, [ctx.companyId, client.id]);
  let bal = 0;
  return { client, lines: lines.map((l) => ({ ...l, balance: (bal = Math.round((bal + Number(l.debit) - Number(l.credit)) * 100) / 100) })) };
}));
clientsRouter.post('/:id/communications', owner(async (ctx) => {
  const b = ctx.body(z.object({ commDate: z.coerce.date().default(() => new Date()), channel: z.enum(['CALL', 'EMAIL', 'MEETING', 'WHATSAPP', 'LETTER', 'OTHER']), summary: z.string().trim().min(2).max(2000) }));
  await mustFind(ctx.db, 'clients', ctx.params.id, 'Client');
  return insert(ctx.db, 'client_communications', { companyId: ctx.companyId, clientId: ctx.params.id, ...b, createdBy: ctx.userId });
}));
masterCrud(clientsRouter, {
  table: 'clients', entity: 'client', label: 'Client', schema: clientSchema, codePrefix: 'CLI',
  listSql: `select c.*, (select count(*) from app.projects p where p.client_id = c.id and p.deleted_at is null)::int as projects,
      (select coalesce(sum(p.contract_value),0) from app.projects p where p.client_id = c.id and p.deleted_at is null) as contract_value,
      (select coalesce(sum(i.total - i.paid_amount),0) from app.customer_invoices i where i.client_id = c.id and i.status in ('ISSUED','PARTIALLY_PAID')) as outstanding,
      (select coalesce(sum(cp.amount),0) from app.customer_payments cp where cp.client_id = c.id and cp.status = 'POSTED') as received
    from app.clients c`,
  searchCols: ['name', 'business_name', 'code', 'phone', 'email', 'gstin'], sortable: { name: 'name', outstanding: 'outstanding', createdAt: 'created_at' },
  detail: async (ctx, row) => ({
    ...row,
    projects: await many(ctx.db, `select id, code, name, status, contract_value, start_date, expected_end_date from app.projects where client_id = $1 and deleted_at is null order by created_at desc`, [row.id]),
    invoices: await many(ctx.db, `select i.id, i.invoice_number, i.invoice_date, i.due_date, i.total, i.paid_amount, i.status, p.name as project_name from app.customer_invoices i join app.projects p on p.id = i.project_id where i.client_id = $1 order by i.invoice_date desc`, [row.id]),
    payments: await many(ctx.db, `select cp.id, cp.receipt_number, cp.payment_date, cp.amount, cp.method, cp.status, cp.income_type, p.name as project_name from app.customer_payments cp join app.projects p on p.id = cp.project_id where cp.client_id = $1 order by cp.payment_date desc`, [row.id]),
    communications: await many(ctx.db, `select c.*, u.name as created_by_name from app.client_communications c left join app.users u on u.id = c.created_by where c.client_id = $1 order by c.comm_date desc, c.created_at desc`, [row.id]),
    documents: await many(ctx.db, `select id, title, file_name, created_at from app.documents where entity_type = 'CLIENT' and entity_id = $1 and deleted_at is null`, [row.id]),
  }),
});
