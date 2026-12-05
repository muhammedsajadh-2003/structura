import { Router } from 'express';
import { z } from 'zod';
import { listQuerySchema } from '../../shared';
import { route } from '../../core/http';
import { ListQuery, many, one } from '../../core/sql';
import { refundPayment } from '../../services/subscription.service';

export const platformBillingRouter = Router();
const admin = route({ roles: ['SAAS_OWNER'] });

platformBillingRouter.get('/subscriptions', admin(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ planId: z.string().optional() }));
  const lq = new ListQuery(`select * from (select s.*, c.name as company_name, c.code as company_code, p.name as plan_name, sp.name as scheduled_plan_name,
      (case s.billing_cycle when 'ANNUAL' then p.annual_price when 'QUARTERLY' then coalesce(p.quarterly_price, p.monthly_price * 3) else p.monthly_price end) as cycle_price
    from app.subscriptions s join app.companies c on c.id = s.company_id join app.subscription_plans p on p.id = s.plan_id
    left join app.subscription_plans sp on sp.id = s.scheduled_plan_id) x`)
    .search(q.search, ['company_name', 'company_code', 'plan_name'])
    .addIf(q.status, 'status = ?', q.status)
    .addIf(q.planId, 'plan_id = ?::uuid', q.planId);
  return lq.page(ctx.db, { ...q, sortable: { company: 'company_name', status: 'status', periodEnd: 'current_period_end', plan: 'plan_name' }, defaultSort: 'created_at' });
}));

platformBillingRouter.get('/payments', admin(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ companyId: z.string().optional() }));
  const lq = new ListQuery(`select * from (select sp.*, c.name as company_name, c.code as company_code, p.name as plan_name,
      (select invoice_number from app.platform_invoices pi where pi.payment_id = sp.id and pi.type = 'INVOICE' limit 1) as invoice_number
    from app.subscription_payments sp join app.companies c on c.id = sp.company_id join app.subscription_plans p on p.id = sp.plan_id) x`)
    .search(q.search, ['payment_ref', 'gateway_txn_id', 'company_name', 'company_code'])
    .addIf(q.status, 'status = ?', q.status)
    .addIf(q.companyId, 'company_id = ?::uuid', q.companyId)
    .addIf(q.from, 'created_at >= ?', q.from)
    .addIf(q.to, 'created_at <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { createdAt: 'created_at', amount: 'amount', status: 'status', company: 'company_name' }, defaultSort: 'created_at' });
}));

platformBillingRouter.post('/payments/:id/refund', admin(async (ctx) => {
  const b = ctx.body(z.object({ amount: z.coerce.number().positive(), reason: z.string().trim().min(3).max(500) }));
  await refundPayment(ctx.db, ctx.params.id, b.amount, b.reason, ctx.userId);
  await ctx.audit('PAYMENT_REFUNDED', 'subscription_payment', ctx.params.id, b);
  return { ok: true };
}));

platformBillingRouter.post('/payments/:id/reconcile', admin(async (ctx) => {
  const r = await ctx.db.query(`update app.subscription_payments set reconciled_at = now() where id = $1 and status in ('SUCCESS','REFUNDED','PARTIALLY_REFUNDED') and reconciled_at is null returning id`, [ctx.params.id]);
  await ctx.audit('PAYMENT_RECONCILED', 'subscription_payment', ctx.params.id);
  return { reconciled: !!r.rowCount };
}));

platformBillingRouter.get('/invoices', admin(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select pi.*, c.name as company_name, sp.payment_ref, sp.billing_cycle, p.name as plan_name
     from app.platform_invoices pi join app.companies c on c.id = pi.company_id join app.subscription_payments sp on sp.id = pi.payment_id
     join app.subscription_plans p on p.id = sp.plan_id) x`)
    .search(q.search, ['invoice_number', 'company_name', 'payment_ref'])
    .addIf(q.status, 'type = ?', q.status);
  return lq.page(ctx.db, { ...q, sortable: { issuedAt: 'issued_at', total: 'total' }, defaultSort: 'issued_at' });
}));

platformBillingRouter.get('/revenue', admin(async (ctx) => {
  const byPlan = await many(ctx.db, `select p.name as plan, count(*)::int as payments, sum(sp.amount - sp.refunded_amount) as revenue
      from app.subscription_payments sp join app.subscription_plans p on p.id = sp.plan_id
     where sp.status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED') group by p.name order by revenue desc`);
  const byCycle = await many(ctx.db, `select billing_cycle, sum(amount - refunded_amount) as revenue from app.subscription_payments
     where status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED') group by 1`);
  const totals = await one(ctx.db, `select coalesce(sum(amount),0) as gross, coalesce(sum(refunded_amount),0) as refunds, coalesce(sum(amount - refunded_amount),0) as net,
      coalesce(sum(proration_credit),0) as proration_credits,
      count(*) filter (where reconciled_at is null and status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED'))::int as unreconciled
     from app.subscription_payments where status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED')`);
  const topCompanies = await many(ctx.db, `select c.id, c.name, sum(sp.amount - sp.refunded_amount) as revenue from app.subscription_payments sp join app.companies c on c.id = sp.company_id
     where sp.status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED') group by c.id, c.name order by revenue desc limit 10`);
  return { totals, byPlan, byCycle, topCompanies };
}));
