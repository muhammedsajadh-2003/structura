import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { checkoutSchema, companyProfileSchema, companySettingsSchema, expenseCategorySchema, supportAccessGrantSchema, ticketReplySchema, ticketSchema } from '../../shared';
import { route } from '../../core/http';
import { logoUpload } from '../../core/upload';
import { insert, many, mustFind, one, update } from '../../core/sql';
import { badRequest, conflict, forbidden } from '../../core/errors';
import { assertTransparentPng } from '../../core/files';
import { storage } from '../../core/storage';
import { nextPlatformNumber } from '../../core/numbering';
import { usage } from '../../services/entitlement.service';
import { buildDummyWebhook, cancelSubscription, createCheckout, processWebhook, quoteCheckout, resumeSubscription } from '../../services/subscription.service';

const owner = route({ roles: ['COMPANY_OWNER'] });
const ownerLapsed = route({ roles: ['COMPANY_OWNER'], allowLapsed: true });

// ───────────── Profile & branding ─────────────
export const companyProfileRouter = Router();

companyProfileRouter.get('/', owner(async (ctx) => {
  const c = await mustFind<any>(ctx.db, 'companies', ctx.companyId, 'Company');
  return { ...c, logoUrl: c.logoPath ? await storage.signedUrl(c.logoPath, { ttlSeconds: 3600 }) : null };
}));

companyProfileRouter.put('/', owner(async (ctx) => {
  const b = ctx.body(companyProfileSchema);
  const c = await update(ctx.db, 'companies', ctx.companyId, b);
  await ctx.audit('COMPANY_PROFILE_UPDATED', 'company', ctx.companyId, { fields: Object.keys(b) });
  return c;
}));

/** Only PNG logos with a removed (transparent) background are accepted. */
companyProfileRouter.post('/logo', logoUpload.single('logo'), owner(async (ctx) => {
  const f = ctx.req.file;
  if (!f) throw badRequest('Choose a PNG logo to upload');
  if (!/\.png$/i.test(f.originalname)) throw badRequest('Only PNG files are allowed for the company logo');
  const dims = assertTransparentPng(f.buffer);
  const key = `companies/${ctx.companyId}/branding/logo-${crypto.randomUUID()}.png`;
  await storage.put(key, f.buffer, 'image/png');
  const prev = await one<any>(ctx.db, 'select logo_path from app.companies where id = $1', [ctx.companyId]);
  await ctx.db.query('update app.companies set logo_path = $2, storage_used_bytes = storage_used_bytes + $3 where id = $1', [ctx.companyId, key, f.size]);
  if (prev?.logoPath) await storage.remove(prev.logoPath).catch(() => undefined);
  await ctx.audit('COMPANY_LOGO_UPDATED', 'company', ctx.companyId, dims);
  return { logoUrl: await storage.signedUrl(key, { ttlSeconds: 43_200 }), ...dims };
}));

companyProfileRouter.delete('/logo', owner(async (ctx) => {
  const prev = await one<any>(ctx.db, 'select logo_path from app.companies where id = $1', [ctx.companyId]);
  await ctx.db.query('update app.companies set logo_path = null where id = $1', [ctx.companyId]);
  if (prev?.logoPath) await storage.remove(prev.logoPath).catch(() => undefined);
  await ctx.audit('COMPANY_LOGO_REMOVED', 'company', ctx.companyId);
  return { ok: true };
}));

// ───────────── Settings & configuration ─────────────
export const companySettingsRouter = Router();

companySettingsRouter.get('/', owner(async (ctx) => {
  const settings = await ctx.settings();
  const stages = await many(ctx.db, `select name, count(*)::int as projects from app.project_phases where company_id = $1 group by name order by min(sequence)`, [ctx.companyId]);
  return { settings, stages };
}));

companySettingsRouter.put('/', owner(async (ctx) => {
  const b = ctx.body(companySettingsSchema);
  if (b.supervisorExpenseCategoryIds.length) {
    const n = await one<any>(ctx.db, 'select count(*)::int as n from app.expense_categories where company_id = $1 and id = any($2::uuid[])', [ctx.companyId, b.supervisorExpenseCategoryIds]);
    if (n.n !== b.supervisorExpenseCategoryIds.length) throw badRequest('Invalid expense categories');
  }
  await ctx.db.query(`insert into app.company_settings (company_id, settings) values ($1, $2) on conflict (company_id) do update set settings = excluded.settings, updated_at = now()`, [ctx.companyId, JSON.stringify(b)]);
  await ctx.audit('COMPANY_SETTINGS_UPDATED', 'company_settings', ctx.companyId);
  return b;
}));

const catRouter = (table: string, label: string) => {
  const r = Router();
  r.get('/', route({ roles: ['COMPANY_OWNER', 'SITE_SUPERVISOR'] })(async (ctx) => many(ctx.db, `select * from app.${table} where company_id = $1 order by name`, [ctx.companyId])));
  r.post('/', owner(async (ctx) => {
    const { name } = ctx.body(z.object({ name: z.string().trim().min(2).max(80) }));
    const row = await insert(ctx.db, table, { companyId: ctx.companyId, name });
    await ctx.audit(`${label}_CREATED`, table, row.id, { name });
    return row;
  }));
  r.delete('/:id', owner(async (ctx) => {
    await ctx.db.query(`delete from app.${table} where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
    return { ok: true };
  }));
  return r;
};
export const workerCategoriesRouter = catRouter('worker_categories', 'WORKER_CATEGORY');
export const materialCategoriesRouter = catRouter('material_categories', 'MATERIAL_CATEGORY');

export const expenseCategoriesRouter = Router();
expenseCategoriesRouter.get('/', route({ roles: ['COMPANY_OWNER', 'SITE_SUPERVISOR'] })(async (ctx) => {
  if (ctx.role === 'SITE_SUPERVISOR') {
    const s = await ctx.settings();
    return many(ctx.db, `select id, name, "group", cost_category from app.expense_categories where company_id = $1 and active and (supervisor_allowed or id = any($2::uuid[])) order by name`, [ctx.companyId, s.supervisorExpenseCategoryIds]);
  }
  return many(ctx.db, `select * from app.expense_categories where company_id = $1 order by "group", name`, [ctx.companyId]);
}));
expenseCategoriesRouter.post('/', owner(async (ctx) => insert(ctx.db, 'expense_categories', { ...ctx.body(expenseCategorySchema), companyId: ctx.companyId })));
expenseCategoriesRouter.put('/:id', owner(async (ctx) => update(ctx.db, 'expense_categories', ctx.params.id, ctx.body(expenseCategorySchema), { companyId: ctx.companyId })));

export const accountingPeriodsRouter = Router();
accountingPeriodsRouter.get('/', owner(async (ctx) => many(ctx.db, 'select * from app.accounting_periods where company_id = $1 order by start_date desc', [ctx.companyId])));
accountingPeriodsRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(z.object({ name: z.string().min(2).max(60), startDate: z.coerce.date(), endDate: z.coerce.date() }));
  return insert(ctx.db, 'accounting_periods', { companyId: ctx.companyId, ...b });
}));
accountingPeriodsRouter.post('/:id/close', owner(async (ctx) => {
  await ctx.db.query(`update app.accounting_periods set status = 'CLOSED', closed_by = $3, closed_at = now() where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId, ctx.userId]);
  await ctx.audit('ACCOUNTING_PERIOD_CLOSED', 'accounting_period', ctx.params.id);
  return { ok: true };
}));
accountingPeriodsRouter.post('/:id/reopen', owner(async (ctx) => {
  await ctx.db.query(`update app.accounting_periods set status = 'OPEN', closed_by = null, closed_at = null where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
  await ctx.audit('ACCOUNTING_PERIOD_REOPENED', 'accounting_period', ctx.params.id);
  return { ok: true };
}));

// ───────────── Subscription & billing (own company only) ─────────────
export const companySubscriptionRouter = Router();

companySubscriptionRouter.get('/', ownerLapsed(async (ctx) => {
  const e = await ctx.entitlements();
  const sub = await one(ctx.db, `select s.*, p.name as plan_name, p.code as plan_code, p.monthly_price, p.quarterly_price, p.annual_price, p.currency, sp.name as scheduled_plan_name
      from app.subscriptions s join app.subscription_plans p on p.id = s.plan_id left join app.subscription_plans sp on sp.id = s.scheduled_plan_id where s.company_id = $1`, [ctx.companyId]);
  const plans = await many(ctx.db, `select p.*, coalesce((select array_agg(feature_key) from app.plan_features f where f.plan_id = p.id), '{}') as features
      from app.subscription_plans p where p.status = 'PUBLISHED' order by p.display_order, p.monthly_price`);
  const payments = await many(ctx.db, `select sp.*, p.name as plan_name, (select invoice_number from app.platform_invoices i where i.payment_id = sp.id and i.type = 'INVOICE' limit 1) as invoice_number
      from app.subscription_payments sp join app.subscription_plans p on p.id = sp.plan_id where sp.company_id = $1 order by sp.created_at desc`, [ctx.companyId]);
  const invoices = await many(ctx.db, 'select * from app.platform_invoices where company_id = $1 order by issued_at desc', [ctx.companyId]);
  const events = await many(ctx.db, `select e.type, e.created_at, e.details, fp.name as from_plan, tp.name as to_plan from app.subscription_events e
      left join app.subscription_plans fp on fp.id = e.from_plan_id left join app.subscription_plans tp on tp.id = e.to_plan_id where e.company_id = $1 order by e.created_at desc limit 30`, [ctx.companyId]);
  return { subscription: sub, entitlements: e, usage: await usage(ctx.db, ctx.companyId), plans, payments, invoices, events };
}));

companySubscriptionRouter.post('/quote', ownerLapsed(async (ctx) => {
  const b = ctx.body(checkoutSchema);
  return quoteCheckout(ctx.db, ctx.companyId, b.planId, b.billingCycle);
}));

companySubscriptionRouter.post('/checkout', ownerLapsed(async (ctx) => {
  const b = ctx.body(checkoutSchema);
  const r = await createCheckout(ctx.db, ctx.companyId, ctx.userId, b.planId, b.billingCycle);
  await ctx.audit(r.scheduled ? 'DOWNGRADE_SCHEDULED' : 'CHECKOUT_STARTED', 'subscription', null, b);
  return r;
}));

/**
 * Dummy hosted-payment completion. In production this page lives at the gateway; here it
 * emits the same signed webhook the gateway would send, processed through the verified handler.
 */
companySubscriptionRouter.post('/payments/:id/complete', ownerLapsed(async (ctx) => {
  const { outcome } = ctx.body(z.object({ outcome: z.enum(['SUCCESS', 'FAILED']) }));
  const p = await one<any>(ctx.db, 'select * from app.subscription_payments where id = $1 and company_id = $2', [ctx.params.id, ctx.companyId]);
  if (!p) throw badRequest('Payment not found');
  if (p.status !== 'PENDING') throw conflict('This payment has already been processed');
  const hook = buildDummyWebhook(p.paymentRef, outcome);
  const result = await processWebhook(ctx.db, hook.body, hook.signature);
  await ctx.audit(outcome === 'SUCCESS' ? 'SUBSCRIPTION_PAYMENT_SUCCEEDED' : 'SUBSCRIPTION_PAYMENT_FAILED', 'subscription_payment', p.id, { amount: p.amount });
  return { ...result, paymentRef: p.paymentRef };
}));

companySubscriptionRouter.post('/cancel', ownerLapsed(async (ctx) => {
  await cancelSubscription(ctx.db, ctx.companyId, ctx.userId);
  await ctx.audit('SUBSCRIPTION_CANCELLED', 'subscription', null);
  return { ok: true };
}));
companySubscriptionRouter.post('/resume', ownerLapsed(async (ctx) => {
  await resumeSubscription(ctx.db, ctx.companyId, ctx.userId);
  await ctx.audit('SUBSCRIPTION_RESUMED', 'subscription', null);
  return { ok: true };
}));
companySubscriptionRouter.post('/cancel-scheduled-change', ownerLapsed(async (ctx) => {
  await ctx.db.query('update app.subscriptions set scheduled_plan_id = null, scheduled_billing_cycle = null where company_id = $1', [ctx.companyId]);
  return { ok: true };
}));

// ───────────── Support tickets & support-access grants ─────────────
export const companySupportRouter = Router();
companySupportRouter.get('/tickets', ownerLapsed(async (ctx) => many(ctx.db, `select t.*, (select count(*) from app.support_ticket_messages m where m.ticket_id = t.id)::int as messages
    from app.support_tickets t where t.company_id = $1 order by t.created_at desc`, [ctx.companyId])));
companySupportRouter.post('/tickets', ownerLapsed(async (ctx) => {
  const b = ctx.body(ticketSchema);
  const t = await insert(ctx.db, 'support_tickets', { ticketNumber: await nextPlatformNumber(ctx.db, 'TICKET', 'TKT', 5), companyId: ctx.companyId, createdBy: ctx.userId, ...b });
  await ctx.audit('SUPPORT_TICKET_CREATED', 'support_ticket', t.id, { subject: b.subject });
  return t;
}));
companySupportRouter.get('/tickets/:id', ownerLapsed(async (ctx) => {
  const t = await mustFind<any>(ctx.db, 'support_tickets', ctx.params.id, 'Ticket');
  if (t.companyId !== ctx.companyId) throw forbidden();
  const messages = await many(ctx.db, `select m.*, u.name as author_name from app.support_ticket_messages m join app.users u on u.id = m.author_id where m.ticket_id = $1 order by m.created_at`, [t.id]);
  return { ticket: t, messages };
}));
companySupportRouter.post('/tickets/:id/reply', ownerLapsed(async (ctx) => {
  const b = ctx.body(ticketReplySchema);
  const t = await mustFind<any>(ctx.db, 'support_tickets', ctx.params.id, 'Ticket');
  if (t.companyId !== ctx.companyId) throw forbidden();
  await insert(ctx.db, 'support_ticket_messages', { ticketId: t.id, companyId: ctx.companyId, authorId: ctx.userId, authorRole: 'COMPANY_OWNER', message: b.message });
  await ctx.db.query(`update app.support_tickets set status = case when status in ('WAITING_FOR_RESPONSE','RESOLVED') then 'OPEN' else status end where id = $1`, [t.id]);
  return { ok: true };
}));

companySupportRouter.get('/access', ownerLapsed(async (ctx) => many(ctx.db, `select g.*, u.name as granted_by_name,
    (select count(*) from app.audit_logs a where a.company_id = g.company_id and a.support_access and a.created_at >= g.created_at and a.created_at <= coalesce(g.revoked_at, g.expires_at))::int as actions
    from app.support_access_grants g join app.users u on u.id = g.granted_by where g.company_id = $1 order by g.created_at desc`, [ctx.companyId])));
companySupportRouter.post('/access', ownerLapsed(async (ctx) => {
  const b = ctx.body(supportAccessGrantSchema);
  const g = await insert(ctx.db, 'support_access_grants', { companyId: ctx.companyId, grantedBy: ctx.userId, reason: b.reason, expiresAt: new Date(Date.now() + b.hours * 3_600_000) });
  await ctx.audit('SUPPORT_ACCESS_GRANTED', 'support_access_grant', g.id, b);
  return g;
}));
companySupportRouter.post('/access/:id/revoke', ownerLapsed(async (ctx) => {
  await ctx.db.query('update app.support_access_grants set revoked_at = now(), revoked_by = $3 where id = $1 and company_id = $2 and revoked_at is null', [ctx.params.id, ctx.companyId, ctx.userId]);
  await ctx.db.query('update app.sessions set revoked_at = now() where support_grant_id = $1 and revoked_at is null', [ctx.params.id]);
  await ctx.audit('SUPPORT_ACCESS_REVOKED', 'support_access_grant', ctx.params.id);
  return { ok: true };
}));
companySupportRouter.get('/access-log', ownerLapsed(async (ctx) => many(ctx.db, `select a.*, u.name as actor_name from app.audit_logs a left join app.users u on u.id = a.actor_id
    where a.company_id = $1 and a.support_access order by a.created_at desc limit 200`, [ctx.companyId])));
