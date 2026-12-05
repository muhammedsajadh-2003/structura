import { DEFAULT_STAGES, MATERIAL_CATEGORIES, WORKER_CATEGORIES } from '../shared';
import type { Db } from '../db/pool';
import { badRequest, conflict } from '../core/errors';
import { hashPassword } from '../core/crypto';
import { nextPlatformNumber } from '../core/numbering';
import { insert, one } from '../core/sql';
import { bootstrapChartOfAccounts, createFinancialAccount } from './ledger.service';
import { getPlatformSettings } from './settings.service';

const DEFAULT_EXPENSE_CATEGORIES: Array<[string, string, string, boolean]> = [
  // name, group, cost category, supervisor allowed
  ['Cement', 'MATERIAL', 'MATERIAL', false], ['Steel', 'MATERIAL', 'MATERIAL', false], ['Sand', 'MATERIAL', 'MATERIAL', false],
  ['Aggregate', 'MATERIAL', 'MATERIAL', false], ['Bricks', 'MATERIAL', 'MATERIAL', false], ['Minor site purchases', 'MATERIAL', 'MATERIAL', true],
  ['Daily wages', 'LABOUR', 'LABOUR', false], ['Contractor payments', 'LABOUR', 'LABOUR', false], ['Loading & unloading', 'LABOUR', 'LABOUR', true],
  ['Fuel', 'OPERATIONS', 'SITE_OPERATIONS', true], ['Transportation', 'OPERATIONS', 'TRANSPORT', true], ['Equipment rental', 'OPERATIONS', 'EQUIPMENT', false],
  ['Machinery repair', 'OPERATIONS', 'EQUIPMENT', false], ['Electricity', 'OPERATIONS', 'SITE_OPERATIONS', false], ['Water', 'OPERATIONS', 'SITE_OPERATIONS', true],
  ['Accommodation', 'OPERATIONS', 'SITE_OPERATIONS', false], ['Food', 'OPERATIONS', 'SITE_OPERATIONS', true],
  ['Office expenses', 'ADMINISTRATION', 'INDIRECT', false], ['Communication', 'ADMINISTRATION', 'INDIRECT', false],
  ['Documentation', 'ADMINISTRATION', 'INDIRECT', false], ['Professional services', 'ADMINISTRATION', 'INDIRECT', false],
];

export interface RegisterInput {
  companyName: string;
  ownerName: string;
  email: string;
  phone: string;
  password: string;
  planId?: string | null;
}

/** Creates an isolated tenant workspace with all defaults (runs under system scope). */
export async function registerCompany(db: Db, input: RegisterInput, actorId: string | null = null) {
  const exists = await one(db, 'select 1 from app.users where lower(email) = lower($1) and deleted_at is null', [input.email]);
  if (exists) throw conflict('An account with this email already exists');

  const plan = input.planId
    ? await one<any>(db, `select * from app.subscription_plans where id = $1 and status = 'PUBLISHED'`, [input.planId])
    : await one<any>(db, `select * from app.subscription_plans where status = 'PUBLISHED' order by display_order, monthly_price limit 1`);
  if (!plan) throw badRequest('No published subscription plan available');

  const code = await nextPlatformNumber(db, 'COMPANY', 'CMP', 4);
  const company = await insert(db, 'companies', { code, name: input.companyName, email: input.email, phone: input.phone, contactPerson: input.ownerName });
  const owner = await insert(db, 'users', {
    companyId: company.id, role: 'COMPANY_OWNER', email: input.email.toLowerCase(), passwordHash: await hashPassword(input.password),
    name: input.ownerName, phone: input.phone, createdBy: actorId,
  });

  await db.query(`insert into app.company_settings (company_id, settings) values ($1, '{}'::jsonb)`, [company.id]);
  await bootstrapChartOfAccounts(db, company.id);
  for (const [name, group, cost, sup] of DEFAULT_EXPENSE_CATEGORIES) {
    await insert(db, 'expense_categories', { companyId: company.id, name, group, costCategory: cost, supervisorAllowed: sup });
  }
  for (const name of WORKER_CATEGORIES) await insert(db, 'worker_categories', { companyId: company.id, name });
  for (const name of MATERIAL_CATEGORIES) await insert(db, 'material_categories', { companyId: company.id, name });
  await insert(db, 'warehouses', { companyId: company.id, name: 'Main Warehouse', type: 'COMPANY' });
  await insert(db, 'warehouses', { companyId: company.id, name: 'In Transit', type: 'TRANSIT' });
  await createFinancialAccount(db, company.id, owner.id, { name: 'Petty Cash', type: 'CASH', openingBalance: 0, openingDate: new Date() });

  const settings = await getPlatformSettings(db);
  const trialDays = plan.trial_days ?? settings.business.defaultTrialDays;
  const trialEnd = new Date(Date.now() + trialDays * 86_400_000);
  const sub = await insert(db, 'subscriptions', {
    companyId: company.id, planId: plan.id, status: trialDays > 0 ? 'TRIAL' : 'PAST_DUE', billingCycle: 'MONTHLY',
    trialEndsAt: trialDays > 0 ? trialEnd : null, currentPeriodStart: new Date(), currentPeriodEnd: trialDays > 0 ? trialEnd : new Date(),
  });
  await insert(db, 'subscription_events', { companyId: company.id, subscriptionId: sub.id, type: 'CREATED', toPlanId: plan.id, details: { trialDays }, actorId: actorId ?? owner.id });
  return { company, owner, subscription: sub };
}

export { DEFAULT_STAGES };
