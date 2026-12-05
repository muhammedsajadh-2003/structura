import { Router } from 'express';
import { z } from 'zod';
import { adminChangePlanSchema, companyStatusSchema, extendSchema, listQuerySchema, registerCompanySchema } from '../../shared';
import { route } from '../../core/http';
import { ListQuery, many, mustFind, one, insert } from '../../core/sql';
import { badRequest, forbidden } from '../../core/errors';
import { createSession, setSessionCookies } from '../../core/auth';
import { registerCompany } from '../../services/tenant.service';
import { usage } from '../../services/entitlement.service';
import { addMonths } from '../../services/subscription.service';

export const platformCompaniesRouter = Router();
const admin = route({ roles: ['SAAS_OWNER'] });

const BASE = `select * from (select c.id, c.code, c.name, c.email, c.phone, c.status, c.created_at, c.storage_used_bytes, c.logo_path,
    u.name as owner_name, u.email as owner_email, p.id as plan_id, p.name as plan_name, s.status as subscription_status, s.current_period_end, s.trial_ends_at,
    (select count(*) from app.projects pr where pr.company_id = c.id and pr.deleted_at is null and pr.status not in ('COMPLETED','CANCELLED','ARCHIVED'))::int as active_projects,
    (select count(*) from app.users su where su.company_id = c.id and su.role = 'SITE_SUPERVISOR' and su.deleted_at is null)::int as supervisors,
    exists (select 1 from app.support_access_grants g where g.company_id = c.id and g.revoked_at is null and g.expires_at > now()) as support_access_available
  from app.companies c
  left join lateral (select name, email from app.users where company_id = c.id and role = 'COMPANY_OWNER' and deleted_at is null order by created_at limit 1) u on true
  left join app.subscriptions s on s.company_id = c.id
  left join app.subscription_plans p on p.id = s.plan_id) x`;

platformCompaniesRouter.get('/', admin(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ subscriptionStatus: z.string().optional(), planId: z.string().optional() }));
  const lq = new ListQuery(BASE)
    .search(q.search, ['name', 'code', 'owner_name', 'owner_email', 'email', 'phone'])
    .addIf(q.status, 'status = ?', q.status)
    .addIf(q.subscriptionStatus, 'subscription_status = ?', q.subscriptionStatus)
    .addIf(q.planId, 'plan_id = ?::uuid', q.planId)
    .addIf(q.from, 'created_at >= ?', q.from)
    .addIf(q.to, 'created_at <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { name: 'name', createdAt: 'created_at', status: 'status', plan: 'plan_name', projects: 'active_projects', storage: 'storage_used_bytes' }, defaultSort: 'created_at' });
}));

platformCompaniesRouter.post('/', admin(async (ctx) => {
  const body = ctx.body(registerCompanySchema);
  const r = await registerCompany(ctx.db, body, ctx.userId);
  await ctx.audit('COMPANY_CREATED_BY_ADMIN', 'company', r.company.id, { name: body.companyName }, { companyId: r.company.id });
  return r.company;
}));

platformCompaniesRouter.get('/:id', admin(async (ctx) => {
  const company = await mustFind<any>(ctx.db, 'companies', ctx.params.id, 'Company');
  const owner = await one(ctx.db, `select id, name, email, phone, last_login_at, mfa_enabled, status from app.users where company_id = $1 and role = 'COMPANY_OWNER' and deleted_at is null order by created_at limit 1`, [company.id]);
  const subscription = await one(ctx.db, `select s.*, p.name as plan_name, p.code as plan_code, p.limits, sp.name as scheduled_plan_name
      from app.subscriptions s join app.subscription_plans p on p.id = s.plan_id left join app.subscription_plans sp on sp.id = s.scheduled_plan_id where s.company_id = $1`, [company.id]);
  const payments = await many(ctx.db, `select sp.*, p.name as plan_name from app.subscription_payments sp join app.subscription_plans p on p.id = sp.plan_id where sp.company_id = $1 order by sp.created_at desc`, [company.id]);
  const events = await many(ctx.db, `select e.*, fp.name as from_plan, tp.name as to_plan, u.name as actor_name from app.subscription_events e
      left join app.subscription_plans fp on fp.id = e.from_plan_id left join app.subscription_plans tp on tp.id = e.to_plan_id left join app.users u on u.id = e.actor_id
      where e.company_id = $1 order by e.created_at desc`, [company.id]);
  const counts = await one(ctx.db, `select
      (select count(*) from app.projects where company_id = $1 and deleted_at is null)::int as total_projects,
      (select count(*) from app.projects where company_id = $1 and deleted_at is null and status = 'ACTIVE')::int as active_projects,
      (select count(*) from app.project_sites where company_id = $1 and deleted_at is null)::int as total_sites,
      (select count(*) from app.users where company_id = $1 and role = 'SITE_SUPERVISOR' and deleted_at is null)::int as total_supervisors,
      (select count(*) from app.documents where company_id = $1 and deleted_at is null)::int as documents`, [company.id]);
  const grants = await many(ctx.db, `select g.*, u.name as granted_by_name from app.support_access_grants g join app.users u on u.id = g.granted_by where g.company_id = $1 order by g.created_at desc limit 10`, [company.id]);
  const adminLog = await many(ctx.db, `select a.*, u.name as actor_name from app.audit_logs a left join app.users u on u.id = a.actor_id
      where a.company_id = $1 and (a.actor_role = 'SAAS_OWNER' or a.support_access) order by a.created_at desc limit 50`, [company.id]);
  return { company, owner, subscription, payments, events, usage: { ...counts, ...(await usage(ctx.db, company.id)), storageBytes: company.storageUsedBytes }, grants, adminLog };
}));

platformCompaniesRouter.patch('/:id/status', admin(async (ctx) => {
  const body = ctx.body(companyStatusSchema);
  const company = await mustFind<any>(ctx.db, 'companies', ctx.params.id, 'Company');
  await ctx.db.query('update app.companies set status = $2, status_reason = $3 where id = $1', [company.id, body.status, body.reason]);
  if (body.status === 'INACTIVE') {
    await ctx.db.query(`update app.sessions set revoked_at = now() where revoked_at is null and user_id in (select id from app.users where company_id = $1)`, [company.id]);
  }
  await ctx.audit('COMPANY_STATUS_CHANGED', 'company', company.id, { from: company.status, status: body.status, reason: body.reason }, { companyId: company.id });
  return { ok: true };
}));

platformCompaniesRouter.post('/:id/extend-trial', admin(async (ctx) => {
  const body = ctx.body(extendSchema);
  const sub = await one<any>(ctx.db, 'select * from app.subscriptions where company_id = $1 for update', [ctx.params.id]);
  if (!sub) throw badRequest('Company has no subscription');
  if (!['TRIAL', 'EXPIRED'].includes(sub.status)) throw badRequest('Only trial or expired-trial subscriptions can have their trial extended');
  const base = sub.trialEndsAt && new Date(sub.trialEndsAt) > new Date() ? new Date(sub.trialEndsAt) : new Date();
  const end = new Date(base.getTime() + body.days * 86_400_000);
  await ctx.db.query(`update app.subscriptions set status = 'TRIAL', trial_ends_at = $2, current_period_end = $2 where id = $1`, [sub.id, end]);
  await insert(ctx.db, 'subscription_events', { companyId: ctx.params.id, subscriptionId: sub.id, type: 'TRIAL_EXTENDED', details: { days: body.days, reason: body.reason, until: end }, actorId: ctx.userId });
  await ctx.audit('TRIAL_EXTENDED', 'company', ctx.params.id, { days: body.days, reason: body.reason }, { companyId: ctx.params.id });
  return { trialEndsAt: end };
}));

platformCompaniesRouter.post('/:id/extend-expiry', admin(async (ctx) => {
  const body = ctx.body(extendSchema);
  const sub = await one<any>(ctx.db, 'select * from app.subscriptions where company_id = $1 for update', [ctx.params.id]);
  if (!sub) throw badRequest('Company has no subscription');
  if (sub.status === 'TRIAL') throw badRequest('Use "extend trial" for trial subscriptions');
  const base = new Date(sub.currentPeriodEnd) > new Date() ? new Date(sub.currentPeriodEnd) : new Date();
  const end = new Date(base.getTime() + body.days * 86_400_000);
  await ctx.db.query(`update app.subscriptions set status = 'ACTIVE', current_period_end = $2, cancel_at_period_end = false where id = $1`, [sub.id, end]);
  await insert(ctx.db, 'subscription_events', { companyId: ctx.params.id, subscriptionId: sub.id, type: 'EXPIRY_EXTENDED', details: { days: body.days, reason: body.reason, until: end }, actorId: ctx.userId });
  await ctx.audit('SUBSCRIPTION_EXTENDED', 'company', ctx.params.id, { days: body.days, reason: body.reason }, { companyId: ctx.params.id });
  return { currentPeriodEnd: end };
}));

platformCompaniesRouter.post('/:id/change-plan', admin(async (ctx) => {
  const body = ctx.body(adminChangePlanSchema);
  const sub = await one<any>(ctx.db, 'select * from app.subscriptions where company_id = $1 for update', [ctx.params.id]);
  if (!sub) throw badRequest('Company has no subscription');
  const plan = await mustFind<any>(ctx.db, 'subscription_plans', body.planId, 'Plan');
  if (plan.status === 'ARCHIVED') throw badRequest('Archived plans cannot be assigned');
  const months = body.billingCycle === 'ANNUAL' ? 12 : body.billingCycle === 'QUARTERLY' ? 3 : 1;
  const keepPeriod = ['ACTIVE', 'PAST_DUE'].includes(sub.status) && new Date(sub.currentPeriodEnd) > new Date();
  await ctx.db.query(
    `update app.subscriptions set plan_id = $2, billing_cycle = $3, status = case when status = 'TRIAL' then 'TRIAL' else 'ACTIVE' end,
       current_period_end = $4, scheduled_plan_id = null, scheduled_billing_cycle = null where id = $1`,
    [sub.id, plan.id, body.billingCycle, keepPeriod || sub.status === 'TRIAL' ? sub.currentPeriodEnd : addMonths(new Date(), months)],
  );
  await insert(ctx.db, 'subscription_events', { companyId: ctx.params.id, subscriptionId: sub.id, type: 'PLAN_CHANGED_BY_ADMIN', fromPlanId: sub.planId, toPlanId: plan.id, details: { reason: body.reason, billingCycle: body.billingCycle }, actorId: ctx.userId });
  await ctx.audit('PLAN_CHANGED_BY_ADMIN', 'company', ctx.params.id, { planId: plan.id, reason: body.reason }, { companyId: ctx.params.id });
  return { ok: true };
}));

/** Enter a company workspace in read-only support mode — only with an active, company-issued grant. */
platformCompaniesRouter.post('/:id/support-session', admin(async (ctx) => {
  const grant = await one<any>(ctx.db, `select * from app.support_access_grants where company_id = $1 and revoked_at is null and expires_at > now() order by expires_at desc limit 1`, [ctx.params.id]);
  if (!grant) throw forbidden('The company has not granted support access (or it has expired)');
  const { reason } = ctx.body(z.object({ reason: z.string().trim().min(3).max(300) }));
  const hours = Math.max(0.05, (new Date(grant.expiresAt).getTime() - Date.now()) / 3_600_000);
  const { token, expiresAt } = await createSession(ctx.db, ctx.userId, ctx.req, { supportCompanyId: ctx.params.id, supportGrantId: grant.id, hours });
  await ctx.db.query('update app.support_access_grants set used_at = now() where id = $1', [grant.id]);
  await ctx.db.query('update app.sessions set revoked_at = now() where id = $1', [ctx.auth.sessionId]);
  setSessionCookies(ctx.res, token, expiresAt);
  await ctx.db.query(
    `insert into app.audit_logs (company_id, actor_id, actor_role, action, entity, entity_id, details, ip, support_access) values ($1::uuid,$2,'SAAS_OWNER','SUPPORT_SESSION_STARTED','company',$1::text,$3,$4,true)`,
    [ctx.params.id, ctx.userId, JSON.stringify({ reason, grantId: grant.id, expiresAt }), ctx.ip],
  );
  return { ok: true, expiresAt };
}));
