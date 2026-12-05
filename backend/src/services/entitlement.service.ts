import { FEATURE_LABELS, type FeatureKey, type LimitKey } from '../shared';
import type { Db } from '../db/pool';
import { AppError, featureLocked, limitReached } from '../core/errors';
import { getPlatformSettings } from './settings.service';

export interface Entitlements {
  company: { id: string; name: string; status: string };
  subscription: {
    id: string; planId: string; planName: string; planCode: string; status: string; effectiveStatus: string;
    billingCycle: string; currentPeriodEnd: string; trialEndsAt: string | null; graceEndsAt: string | null;
  } | null;
  features: string[];
  limits: Record<LimitKey, number>;
  writable: boolean;
  reason: string | null;
}

/** Centralised feature-entitlement engine. Plans live in the DB, nothing is hardcoded. */
export async function loadEntitlements(db: Db, companyId: string): Promise<Entitlements> {
  const { rows } = await db.query(
    `select c.id, c.name, c.status as company_status, s.id as sub_id, s.status, s.billing_cycle, s.current_period_end, s.trial_ends_at,
            p.id as plan_id, p.name as plan_name, p.code as plan_code, p.limits,
            coalesce((select array_agg(feature_key) from app.plan_features f where f.plan_id = p.id), '{}') as features
       from app.companies c
       left join app.subscriptions s on s.company_id = c.id
       left join app.subscription_plans p on p.id = s.plan_id
      where c.id = $1`,
    [companyId],
  );
  const r = rows[0];
  if (!r) throw new AppError(404, 'NOT_FOUND', 'Company not found');
  const settings = await getPlatformSettings(db);
  const now = Date.now();
  let effective = r.status ?? 'EXPIRED';
  let graceEndsAt: Date | null = null;
  if (r.status === 'TRIAL' && r.trial_ends_at && new Date(r.trial_ends_at).getTime() < now) effective = 'EXPIRED';
  if ((r.status === 'ACTIVE' || r.status === 'PAST_DUE') && r.current_period_end) {
    const end = new Date(r.current_period_end).getTime();
    graceEndsAt = new Date(end + settings.business.gracePeriodDays * 86_400_000);
    if (end < now) effective = graceEndsAt.getTime() >= now ? 'PAST_DUE' : 'EXPIRED';
  }
  const limits = { maxProjects: -1, maxSites: -1, maxSupervisors: -1, maxStorageMb: -1, ...(r.limits ?? {}) };
  let writable = true;
  let reason: string | null = null;
  if (r.company_status !== 'ACTIVE') { writable = false; reason = `Company is ${String(r.company_status).toLowerCase()}`; }
  else if (!['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(effective)) { writable = false; reason = `Subscription is ${String(effective).toLowerCase()}`; }
  return {
    company: { id: r.id, name: r.name, status: r.company_status },
    subscription: r.sub_id ? {
      id: r.sub_id, planId: r.plan_id, planName: r.plan_name, planCode: r.plan_code, status: r.status, effectiveStatus: effective,
      billingCycle: r.billing_cycle, currentPeriodEnd: r.current_period_end, trialEndsAt: r.trial_ends_at, graceEndsAt: graceEndsAt?.toISOString() ?? null,
    } : null,
    features: r.features ?? [],
    limits,
    writable,
    reason,
  };
}

export function hasFeature(e: Entitlements, key: FeatureKey) {
  return e.features.includes(key);
}

export function assertFeature(e: Entitlements, key: FeatureKey) {
  if (!hasFeature(e, key)) throw featureLocked(FEATURE_LABELS[key] ?? key);
}

export function assertWritable(e: Entitlements) {
  if (!e.writable) {
    throw new AppError(402, 'SUBSCRIPTION_REQUIRED', `${e.reason}. Your workspace is read-only until the subscription is renewed.`, {
      status: e.subscription?.effectiveStatus, companyStatus: e.company.status,
    });
  }
}

export async function usage(db: Db, companyId: string): Promise<Record<LimitKey, number>> {
  const { rows } = await db.query(
    `select
      (select count(*) from app.projects where company_id = $1 and deleted_at is null and status not in ('COMPLETED','CANCELLED','ARCHIVED'))::int as projects,
      (select count(*) from app.project_sites s join app.projects p on p.id = s.project_id where s.company_id = $1 and s.deleted_at is null and p.deleted_at is null and s.status <> 'COMPLETED')::int as sites,
      (select count(*) from app.users where company_id = $1 and role = 'SITE_SUPERVISOR' and deleted_at is null and status = 'ACTIVE')::int as supervisors,
      (select storage_used_bytes from app.companies where id = $1) as storage`,
    [companyId],
  );
  const r = rows[0];
  return { maxProjects: r.projects, maxSites: r.sites, maxSupervisors: r.supervisors, maxStorageMb: Math.ceil(Number(r.storage) / 1048576) };
}

const LIMIT_LABEL: Record<LimitKey, string> = {
  maxProjects: 'active projects', maxSites: 'construction sites', maxSupervisors: 'site supervisor accounts', maxStorageMb: 'storage (MB)',
};

/** Blocks creation when usage is at/over the plan limit (existing records are never deleted on downgrade). */
export async function assertWithinLimit(db: Db, e: Entitlements, key: LimitKey, adding = 1) {
  const limit = Number(e.limits[key] ?? -1);
  if (limit < 0) return;
  const used = (await usage(db, e.company.id))[key];
  if (used + adding > limit) {
    throw limitReached(`Your plan allows ${limit} ${LIMIT_LABEL[key]} and you are using ${used}. Upgrade your plan or free up capacity.`, { key, limit, used });
  }
}
