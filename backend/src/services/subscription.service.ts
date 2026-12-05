import type { Db } from '../db/pool';
import { env } from '../config/env';
import { badRequest, conflict, notFound } from '../core/errors';
import { hmac, randomToken, safeEqual } from '../core/crypto';
import { round2 } from '../core/money';
import { nextPlatformNumber } from '../core/numbering';
import { insert, one } from '../core/sql';
import { getPlatformSettings } from './settings.service';

export type Cycle = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
const CYCLE_MONTHS: Record<Cycle, number> = { MONTHLY: 1, QUARTERLY: 3, ANNUAL: 12 };

export function planPrice(plan: any, cycle: Cycle): number {
  if (cycle === 'ANNUAL') return Number(plan.annualPrice ?? plan.annual_price);
  if (cycle === 'QUARTERLY') {
    const q = plan.quarterlyPrice ?? plan.quarterly_price;
    if (q === null || q === undefined) throw badRequest('This plan does not offer quarterly billing');
    return Number(q);
  }
  return Number(plan.monthlyPrice ?? plan.monthly_price);
}

export function addMonths(d: Date, months: number) {
  const r = new Date(d);
  r.setMonth(r.getMonth() + months);
  return r;
}

/** Monthly-equivalent price, used to decide upgrade vs downgrade. */
const monthlyEquivalent = (plan: any, cycle: Cycle) => planPrice(plan, cycle) / CYCLE_MONTHS[cycle];

async function loadSub(db: Db, companyId: string) {
  const sub = await one<any>(db, 'select * from app.subscriptions where company_id = $1 for update', [companyId]);
  if (!sub) throw notFound('Subscription');
  return sub;
}

export interface CheckoutQuote {
  purpose: 'NEW' | 'RENEWAL' | 'UPGRADE' | 'REACTIVATION';
  grossAmount: number;
  prorationCredit: number;
  amount: number;
  periodStart: Date;
  periodEnd: Date;
  scheduled?: boolean;
}

/**
 * Prices a plan change. Upgrades apply immediately with proration credit for the
 * unused part of the current paid period; downgrades are scheduled for period end.
 */
export async function quoteCheckout(db: Db, companyId: string, planId: string, cycle: Cycle): Promise<CheckoutQuote> {
  const sub = await loadSub(db, companyId);
  const plan = await one<any>(db, `select * from app.subscription_plans where id = $1 and status = 'PUBLISHED'`, [planId]);
  if (!plan) throw notFound('Published plan');
  const current = await one<any>(db, 'select * from app.subscription_plans where id = $1', [sub.planId]);
  const gross = planPrice(plan, cycle);
  const now = new Date();
  const periodEnd = new Date(sub.currentPeriodEnd);
  const paidAndRunning = (sub.status === 'ACTIVE' || sub.status === 'PAST_DUE') && periodEnd > now;

  if (sub.status === 'TRIAL') return { purpose: 'NEW', grossAmount: gross, prorationCredit: 0, amount: gross, periodStart: now, periodEnd: addMonths(now, CYCLE_MONTHS[cycle]) };
  if (['EXPIRED', 'CANCELLED'].includes(sub.status) || !paidAndRunning) {
    return { purpose: sub.status === 'CANCELLED' ? 'REACTIVATION' : 'RENEWAL', grossAmount: gross, prorationCredit: 0, amount: gross, periodStart: now, periodEnd: addMonths(now, CYCLE_MONTHS[cycle]) };
  }
  if (plan.id === sub.planId && cycle === sub.billingCycle) {
    return { purpose: 'RENEWAL', grossAmount: gross, prorationCredit: 0, amount: gross, periodStart: periodEnd, periodEnd: addMonths(periodEnd, CYCLE_MONTHS[cycle]) };
  }
  const isUpgrade = monthlyEquivalent(plan, cycle) > monthlyEquivalent(current, sub.billingCycle) || CYCLE_MONTHS[cycle] > CYCLE_MONTHS[sub.billingCycle as Cycle];
  if (!isUpgrade) return { purpose: 'UPGRADE', grossAmount: 0, prorationCredit: 0, amount: 0, periodStart: periodEnd, periodEnd: addMonths(periodEnd, CYCLE_MONTHS[cycle]), scheduled: true };

  const start = new Date(sub.currentPeriodStart).getTime();
  const total = Math.max(1, periodEnd.getTime() - start);
  const remaining = Math.max(0, periodEnd.getTime() - now.getTime());
  const lastPaid = await one<{ amount: number }>(db,
    `select amount + proration_credit as amount from app.subscription_payments where company_id = $1 and status = 'SUCCESS' order by paid_at desc limit 1`, [companyId]);
  const paidForPeriod = Number(lastPaid?.amount ?? planPrice(current, sub.billingCycle));
  const credit = Math.min(gross, round2((paidForPeriod * remaining) / total));
  return { purpose: 'UPGRADE', grossAmount: gross, prorationCredit: credit, amount: round2(gross - credit), periodStart: now, periodEnd: addMonths(now, CYCLE_MONTHS[cycle]) };
}

export async function createCheckout(db: Db, companyId: string, userId: string, planId: string, cycle: Cycle) {
  const sub = await loadSub(db, companyId);
  const q = await quoteCheckout(db, companyId, planId, cycle);
  if (q.scheduled) {
    await db.query(`update app.subscriptions set scheduled_plan_id = $2, scheduled_billing_cycle = $3 where id = $1`, [sub.id, planId, cycle]);
    await insert(db, 'subscription_events', { companyId, subscriptionId: sub.id, type: 'DOWNGRADE_SCHEDULED', fromPlanId: sub.planId, toPlanId: planId, details: { cycle, effective: sub.currentPeriodEnd }, actorId: userId });
    return { scheduled: true, effectiveAt: sub.currentPeriodEnd };
  }
  const pending = await one<any>(db, `select id from app.subscription_payments where company_id = $1 and status = 'PENDING' and created_at > now() - interval '30 minutes'`, [companyId]);
  if (pending) await db.query(`update app.subscription_payments set status = 'FAILED', failure_reason = 'Superseded by a new checkout' where id = $1`, [pending.id]);
  const plan = await one<any>(db, 'select currency from app.subscription_plans where id = $1', [planId]);
  const payment = await insert(db, 'subscription_payments', {
    companyId, subscriptionId: sub.id, planId, billingCycle: cycle, purpose: q.purpose, paymentRef: await nextPlatformNumber(db, 'PAYMENT', 'SPAY', 6),
    gateway: 'DUMMY', grossAmount: q.grossAmount, prorationCredit: q.prorationCredit, amount: q.amount, currency: plan.currency,
    periodStart: q.periodStart, periodEnd: q.periodEnd, createdBy: userId,
  });
  return { scheduled: false, payment };
}

// ───────────── Dummy gateway + verified, idempotent webhooks ─────────────
export function signWebhook(body: string) {
  return hmac(env.DUMMY_GATEWAY_SECRET, body);
}
export function verifyWebhookSignature(body: string, signature: string) {
  return !!signature && safeEqual(signWebhook(body), signature);
}

/** What the dummy gateway "sends" after the customer completes the hosted payment page. */
export function buildDummyWebhook(paymentRef: string, outcome: 'SUCCESS' | 'FAILED') {
  const payload = {
    id: `evt_${randomToken(12)}`,
    type: outcome === 'SUCCESS' ? 'payment.captured' : 'payment.failed',
    data: { paymentRef, gatewayTxnId: `dummy_txn_${randomToken(10)}`, failureReason: outcome === 'FAILED' ? 'Card declined by issuing bank (simulated)' : null },
    createdAt: new Date().toISOString(),
  };
  const body = JSON.stringify(payload);
  return { body, signature: signWebhook(body), payload };
}

export async function processWebhook(db: Db, body: string, signature: string) {
  if (!verifyWebhookSignature(body, signature)) throw badRequest('Invalid webhook signature');
  const event = JSON.parse(body);
  const ins = await db.query(
    `insert into app.payment_webhook_events (event_id, event_type, payload) values ($1,$2,$3) on conflict (event_id) do nothing returning id`,
    [event.id, event.type, body],
  );
  if (!ins.rowCount) return { duplicate: true };
  const payment = await one<any>(db, 'select * from app.subscription_payments where payment_ref = $1 for update', [event.data.paymentRef]);
  if (!payment) throw notFound('Payment');
  let result = 'ignored';
  if (payment.status === 'PENDING') {
    if (event.type === 'payment.captured') {
      await applySuccessfulPayment(db, payment, event.data.gatewayTxnId);
      result = 'activated';
    } else if (event.type === 'payment.failed') {
      await db.query(`update app.subscription_payments set status = 'FAILED', failure_reason = $2, gateway_txn_id = $3 where id = $1`, [payment.id, event.data.failureReason, event.data.gatewayTxnId]);
      await insert(db, 'subscription_events', { companyId: payment.companyId, subscriptionId: payment.subscriptionId, type: 'PAYMENT_FAILED', details: { paymentRef: payment.paymentRef, reason: event.data.failureReason } });
      result = 'failed';
    }
  }
  await db.query(`update app.payment_webhook_events set processed_at = now(), result = $2 where event_id = $1`, [event.id, result]);
  return { duplicate: false, result };
}

async function applySuccessfulPayment(db: Db, payment: any, gatewayTxnId: string) {
  const sub = await loadSub(db, payment.companyId);
  await db.query(`update app.subscription_payments set status = 'SUCCESS', gateway_txn_id = $2, paid_at = now() where id = $1`, [payment.id, gatewayTxnId]);
  const isFuture = payment.purpose === 'RENEWAL' && new Date(payment.periodStart) > new Date();
  await db.query(
    `update app.subscriptions set plan_id = $2, billing_cycle = $3, status = 'ACTIVE', current_period_start = $4, current_period_end = $5,
       trial_ends_at = case when status = 'TRIAL' then now() else trial_ends_at end,
       cancel_at_period_end = false, cancelled_at = null, scheduled_plan_id = null, scheduled_billing_cycle = null
     where id = $1`,
    [sub.id, payment.planId, payment.billingCycle, isFuture ? sub.currentPeriodStart : payment.periodStart, payment.periodEnd],
  );
  const typeMap: Record<string, string> = { NEW: 'ACTIVATED', RENEWAL: 'RENEWED', UPGRADE: 'UPGRADED', REACTIVATION: 'REACTIVATED' };
  await insert(db, 'subscription_events', {
    companyId: payment.companyId, subscriptionId: sub.id, type: typeMap[payment.purpose], fromPlanId: sub.planId, toPlanId: payment.planId,
    details: { paymentRef: payment.paymentRef, amount: payment.amount, periodEnd: payment.periodEnd },
  });
  const settings = await getPlatformSettings(db);
  const taxPct = settings.business.platformGstPct ?? 18;
  const total = Number(payment.amount);
  const base = round2(total / (1 + taxPct / 100));
  await insert(db, 'platform_invoices', {
    companyId: payment.companyId, paymentId: payment.id, type: 'INVOICE', invoiceNumber: await nextPlatformNumber(db, 'PLATFORM_INVOICE', 'SINV', 6),
    amount: base, taxAmount: round2(total - base), total,
  });
}

export async function refundPayment(db: Db, paymentId: string, amount: number, reason: string, actorId: string) {
  const p = await one<any>(db, 'select * from app.subscription_payments where id = $1 for update', [paymentId]);
  if (!p) throw notFound('Payment');
  if (!['SUCCESS', 'PARTIALLY_REFUNDED'].includes(p.status)) throw badRequest('Only successful payments can be refunded');
  const refundable = round2(Number(p.amount) - Number(p.refundedAmount));
  if (amount <= 0 || amount > refundable) throw badRequest(`Refund must be between 0 and ${refundable}`);
  const newRefunded = round2(Number(p.refundedAmount) + amount);
  await db.query(
    `update app.subscription_payments set refunded_amount = $2, refund_reason = $3, refunded_at = now(), status = $4 where id = $1`,
    [p.id, newRefunded, reason, newRefunded >= Number(p.amount) ? 'REFUNDED' : 'PARTIALLY_REFUNDED'],
  );
  const settings = await getPlatformSettings(db);
  const base = round2(amount / (1 + (settings.business.platformGstPct ?? 18) / 100));
  await insert(db, 'platform_invoices', {
    companyId: p.companyId, paymentId: p.id, type: 'CREDIT_NOTE', invoiceNumber: await nextPlatformNumber(db, 'PLATFORM_INVOICE', 'SCN', 6),
    amount: -base, taxAmount: -round2(amount - base), total: -amount,
  });
  await insert(db, 'subscription_events', { companyId: p.companyId, subscriptionId: p.subscriptionId, type: 'REFUNDED', details: { paymentRef: p.paymentRef, amount, reason }, actorId });
}

export async function cancelSubscription(db: Db, companyId: string, userId: string) {
  const sub = await loadSub(db, companyId);
  if (sub.status === 'TRIAL') {
    await db.query(`update app.subscriptions set status = 'CANCELLED', cancelled_at = now() where id = $1`, [sub.id]);
  } else if (sub.status === 'ACTIVE' || sub.status === 'PAST_DUE') {
    await db.query(`update app.subscriptions set cancel_at_period_end = true, cancelled_at = now() where id = $1`, [sub.id]);
  } else throw conflict('Subscription is not active');
  await insert(db, 'subscription_events', { companyId, subscriptionId: sub.id, type: 'CANCELLED', details: { atPeriodEnd: sub.status !== 'TRIAL' }, actorId: userId });
}

export async function resumeSubscription(db: Db, companyId: string, userId: string) {
  const sub = await loadSub(db, companyId);
  if (!sub.cancelAtPeriodEnd || new Date(sub.currentPeriodEnd) < new Date()) throw conflict('Nothing to resume — purchase a plan to reactivate');
  await db.query(`update app.subscriptions set cancel_at_period_end = false, cancelled_at = null where id = $1`, [sub.id]);
  await insert(db, 'subscription_events', { companyId, subscriptionId: sub.id, type: 'REACTIVATED', details: {}, actorId: userId });
}

/** Lifecycle sweep (runs on a timer): trial expiry, period end, grace period, scheduled downgrades. */
export async function runSubscriptionLifecycle(db: Db) {
  const settings = await getPlatformSettings(db, true);
  const grace = settings.business.gracePeriodDays;
  const expiredTrials = await db.query(`update app.subscriptions set status = 'EXPIRED' where status = 'TRIAL' and trial_ends_at < now() returning id, company_id, plan_id`);
  for (const r of expiredTrials.rows) await insert(db, 'subscription_events', { companyId: r.company_id, subscriptionId: r.id, type: 'EXPIRED', details: { reason: 'Trial ended' } });

  const ended = await db.query(`select * from app.subscriptions where status = 'ACTIVE' and current_period_end < now() for update`);
  for (const s of ended.rows) {
    if (s.cancel_at_period_end) {
      await db.query(`update app.subscriptions set status = 'CANCELLED' where id = $1`, [s.id]);
      await insert(db, 'subscription_events', { companyId: s.company_id, subscriptionId: s.id, type: 'CANCELLED', details: { reason: 'Cancelled at period end' } });
    } else {
      await db.query(
        `update app.subscriptions set status = 'PAST_DUE', plan_id = coalesce(scheduled_plan_id, plan_id), billing_cycle = coalesce(scheduled_billing_cycle, billing_cycle),
           scheduled_plan_id = null, scheduled_billing_cycle = null where id = $1`, [s.id]);
      if (s.scheduled_plan_id) await insert(db, 'subscription_events', { companyId: s.company_id, subscriptionId: s.id, type: 'DOWNGRADED', fromPlanId: s.plan_id, toPlanId: s.scheduled_plan_id, details: {} });
    }
  }
  const lapsed = await db.query(
    `update app.subscriptions set status = 'EXPIRED' where status = 'PAST_DUE' and current_period_end + make_interval(days => $1) < now() returning id, company_id`, [grace]);
  for (const r of lapsed.rows) await insert(db, 'subscription_events', { companyId: r.company_id, subscriptionId: r.id, type: 'EXPIRED', details: { reason: 'Grace period ended' } });
  return { trials: expiredTrials.rowCount, ended: ended.rowCount, lapsed: lapsed.rowCount };
}
