import { Router } from 'express';
import { z } from 'zod';
import { FEATURE_KEYS, planSchema } from '../../shared';
import { route } from '../../core/http';
import { insert, many, mustFind, update } from '../../core/sql';
import { badRequest } from '../../core/errors';

export const platformPlansRouter = Router();
const admin = route({ roles: ['SAAS_OWNER'] });
const VALID_FEATURES = new Set<string>(Object.values(FEATURE_KEYS));

const PLAN_SELECT = `select p.*, coalesce((select array_agg(feature_key order by feature_key) from app.plan_features f where f.plan_id = p.id), '{}') as features,
  (select count(*) from app.subscriptions s where s.plan_id = p.id)::int as subscribers from app.subscription_plans p`;

platformPlansRouter.get('/', admin(async (ctx) => many(ctx.db, `${PLAN_SELECT} order by p.display_order, p.monthly_price`)));
platformPlansRouter.get('/features', admin(async () => Object.values(FEATURE_KEYS)));

async function setFeatures(db: any, planId: string, features: string[]) {
  const bad = features.filter((f) => !VALID_FEATURES.has(f));
  if (bad.length) throw badRequest(`Unknown features: ${bad.join(', ')}`);
  await db.query('delete from app.plan_features where plan_id = $1', [planId]);
  for (const f of new Set(features)) await db.query('insert into app.plan_features (plan_id, feature_key) values ($1,$2)', [planId, f]);
}

platformPlansRouter.post('/', admin(async (ctx) => {
  const b = ctx.body(planSchema);
  const plan = await insert(ctx.db, 'subscription_plans', {
    name: b.name, code: b.code, description: b.description, monthlyPrice: b.monthlyPrice, quarterlyPrice: b.quarterlyPrice ?? null, annualPrice: b.annualPrice,
    currency: b.currency, trialDays: b.trialDays, status: b.status, displayOrder: b.displayOrder, limits: b.limits,
  });
  await setFeatures(ctx.db, plan.id, b.features);
  await ctx.audit('PLAN_CREATED', 'plan', plan.id, { code: b.code });
  return plan;
}));

platformPlansRouter.put('/:id', admin(async (ctx) => {
  const b = ctx.body(planSchema);
  await mustFind(ctx.db, 'subscription_plans', ctx.params.id, 'Plan');
  const plan = await update(ctx.db, 'subscription_plans', ctx.params.id, {
    name: b.name, code: b.code, description: b.description ?? null, monthlyPrice: b.monthlyPrice, quarterlyPrice: b.quarterlyPrice ?? null, annualPrice: b.annualPrice,
    currency: b.currency, trialDays: b.trialDays, status: b.status, displayOrder: b.displayOrder, limits: b.limits,
  });
  await setFeatures(ctx.db, plan.id, b.features);
  await ctx.audit('PLAN_UPDATED', 'plan', plan.id, { code: b.code });
  return plan;
}));

platformPlansRouter.patch('/:id/status', admin(async (ctx) => {
  const { status } = ctx.body(z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED', 'INACTIVE']) }));
  const plan = await update(ctx.db, 'subscription_plans', ctx.params.id, { status });
  await ctx.audit('PLAN_STATUS_CHANGED', 'plan', plan.id, { status });
  return plan;
}));
