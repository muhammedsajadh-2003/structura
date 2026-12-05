import { Router } from 'express';
import { z } from 'zod';
import { route } from '../../core/http';
import { many, one } from '../../core/sql';
import { round2 } from '../../core/money';

export const platformDashboardRouter = Router();
const admin = route({ roles: ['SAAS_OWNER'] });

const MONTHLY_EQ = `(case s.billing_cycle when 'ANNUAL' then p.annual_price / 12 when 'QUARTERLY' then coalesce(p.quarterly_price, p.monthly_price * 3) / 3 else p.monthly_price end)`;

platformDashboardRouter.get('/summary', admin(async (ctx) => {
  const c = await one<any>(ctx.db, `select
      count(*)::int as total,
      count(*) filter (where status = 'ACTIVE')::int as active,
      count(*) filter (where status = 'INACTIVE')::int as inactive,
      count(*) filter (where status = 'SUSPENDED')::int as suspended,
      count(*) filter (where created_at >= date_trunc('month', now()))::int as new_this_month
    from app.companies`);
  const s = await one<any>(ctx.db, `select
      count(*) filter (where s.status = 'ACTIVE')::int as active,
      count(*) filter (where s.status = 'TRIAL')::int as trial,
      count(*) filter (where s.status = 'PAST_DUE')::int as past_due,
      count(*) filter (where s.status = 'EXPIRED')::int as expired,
      count(*) filter (where s.status = 'CANCELLED')::int as cancelled,
      coalesce(sum(${MONTHLY_EQ}) filter (where s.status in ('ACTIVE','PAST_DUE')), 0) as mrr
    from app.subscriptions s join app.subscription_plans p on p.id = s.plan_id`);
  const pay = await one<any>(ctx.db, `select
      coalesce(sum(amount - refunded_amount) filter (where status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED')), 0) as revenue,
      count(*) filter (where status = 'PENDING')::int as pending_count,
      coalesce(sum(amount) filter (where status = 'PENDING'), 0) as pending_amount,
      count(*) filter (where status = 'FAILED')::int as failed_count,
      count(*) filter (where status = 'FAILED' and created_at >= date_trunc('month', now()))::int as failed_this_month
    from app.subscription_payments`);
  const renewals = await one<any>(ctx.db, `select count(*)::int as n from app.subscription_events where type = 'RENEWED' and created_at >= date_trunc('month', now())`);
  return {
    companies: c,
    subscriptions: { ...s, mrr: round2(s.mrr), arr: round2(Number(s.mrr) * 12) },
    payments: pay,
    renewalsThisMonth: renewals.n,
  };
}));

const rangeSchema = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

platformDashboardRouter.get('/analytics', admin(async (ctx) => {
  const q = ctx.query(rangeSchema);
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getFullYear(), to.getMonth() - 11, 1);
  const params = [from, to];
  const months = `generate_series(date_trunc('month', $1::timestamptz), date_trunc('month', $2::timestamptz), interval '1 month') as m`;

  const registrations = await many(ctx.db, `select to_char(m, 'YYYY-MM') as month,
      (select count(*) from app.companies c where date_trunc('month', c.created_at) = m)::int as registrations,
      (select count(*) from app.companies c where c.created_at < m + interval '1 month')::int as cumulative
    from ${months} order by m`, params);
  const revenue = await many(ctx.db, `select to_char(m, 'YYYY-MM') as month,
      coalesce((select sum(amount - refunded_amount) from app.subscription_payments p where p.status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED') and date_trunc('month', p.paid_at) = m), 0) as revenue,
      (select count(*) from app.subscription_payments p where p.status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED') and date_trunc('month', p.paid_at) = m)::int as success,
      (select count(*) from app.subscription_payments p where p.status = 'FAILED' and date_trunc('month', p.created_at) = m)::int as failed,
      -- recognised MRR: each successful payment spread evenly over the months it covers
      coalesce((select sum((p.amount + p.proration_credit) / (case p.billing_cycle when 'ANNUAL' then 12 when 'QUARTERLY' then 3 else 1 end))
                  from app.subscription_payments p
                 where p.status in ('SUCCESS','PARTIALLY_REFUNDED') and p.period_start < m + interval '1 month' and p.period_end > m), 0) as mrr
    from ${months} order by m`, params);
  const annual = await many(ctx.db, `select extract(year from paid_at)::int as year, sum(amount - refunded_amount) as revenue
      from app.subscription_payments where status in ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED') group by 1 order by 1`);
  const planDistribution = await many(ctx.db, `select p.name as plan, count(*)::int as companies from app.subscriptions s join app.subscription_plans p on p.id = s.plan_id group by p.name order by 2 desc`);
  const statusDistribution = await many(ctx.db, `select status, count(*)::int as count from app.subscriptions group by status`);
  const conv = await one<any>(ctx.db, `select
      count(distinct company_id) filter (where type = 'CREATED')::int as trials,
      count(distinct company_id) filter (where type = 'ACTIVATED')::int as converted,
      count(distinct company_id) filter (where type = 'CANCELLED')::int as cancelled
    from app.subscription_events where created_at between $1 and $2`, params);
  const activeBase = await one<any>(ctx.db, `select count(*)::int as n from app.subscriptions where status in ('ACTIVE','PAST_DUE','CANCELLED')`);
  return {
    range: { from, to },
    registrations,
    revenue: revenue.map((r: any) => ({ ...r, mrr: round2(r.mrr), arr: round2(Number(r.mrr) * 12) })),
    annual,
    planDistribution,
    statusDistribution,
    trialConversionRate: conv.trials ? round2((conv.converted / conv.trials) * 100) : 0,
    cancellationRate: activeBase.n ? round2((conv.cancelled / activeBase.n) * 100) : 0,
    conversion: conv,
  };
}));

platformDashboardRouter.get('/activity', admin(async (ctx) => {
  const events = await many(ctx.db, `select e.id, e.type, e.created_at, e.details, c.id as company_id, c.name as company_name, fp.name as from_plan, tp.name as to_plan
      from app.subscription_events e join app.companies c on c.id = e.company_id
      left join app.subscription_plans fp on fp.id = e.from_plan_id left join app.subscription_plans tp on tp.id = e.to_plan_id
      order by e.created_at desc limit 25`);
  const companies = await many(ctx.db, `select c.id, c.name, c.code, c.status, c.created_at, p.name as plan, s.status as subscription_status
      from app.companies c left join app.subscriptions s on s.company_id = c.id left join app.subscription_plans p on p.id = s.plan_id
      order by c.created_at desc limit 8`);
  const payments = await many(ctx.db, `select sp.id, sp.payment_ref, sp.amount, sp.status, sp.created_at, sp.paid_at, sp.failure_reason, c.name as company_name, c.id as company_id
      from app.subscription_payments sp join app.companies c on c.id = sp.company_id order by sp.created_at desc limit 10`);
  const suspended = await many(ctx.db, `select a.created_at, a.details, c.id as company_id, c.name as company_name from app.audit_logs a join app.companies c on c.id = a.entity_id::uuid
      where a.entity = 'company' and a.action = 'COMPANY_STATUS_CHANGED' and a.details->>'status' = 'SUSPENDED' order by a.created_at desc limit 5`);
  return { events, companies, payments, suspended };
}));
