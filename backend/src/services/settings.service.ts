import { companySettingsSchema } from '../shared';
import type { z } from 'zod';
import type { Db } from '../db/pool';

export type CompanySettings = z.infer<typeof companySettingsSchema>;

export async function getCompanySettings(db: Db, companyId: string): Promise<CompanySettings> {
  const { rows } = await db.query('select settings from app.company_settings where company_id = $1', [companyId]);
  return companySettingsSchema.parse(rows[0]?.settings ?? {});
}

// ───────────── Platform (SaaS) settings ─────────────
export const PLATFORM_DEFAULTS = {
  general: { platformName: 'Structura', contactEmail: 'support@structura.app', supportPhone: '+91 80 0000 0000', address: 'Bengaluru, India', websiteUrl: 'https://structura.app', logoPath: null as string | null },
  business: { defaultCurrency: 'INR', supportedCurrencies: ['INR'], timeZone: 'Asia/Kolkata', dateFormat: 'DD MMM YYYY', financialYearStartMonth: 4, gracePeriodDays: 7, defaultTrialDays: 14, platformGstPct: 18 },
  communication: {
    emailFromName: 'Structura', emailFromAddress: 'no-reply@structura.app', smtpHost: '', smtpPort: 587,
    templates: {
      welcome: 'Welcome to {{platformName}}, {{ownerName}}! Your workspace {{companyName}} is ready.',
      paymentSuccess: 'Payment of {{amount}} received for {{planName}}. Thank you!',
      paymentFailure: 'We could not process your payment of {{amount}}. Please retry from Subscription & Billing.',
      expiryReminder: 'Your {{planName}} subscription expires on {{expiryDate}}. Renew to avoid interruption.',
    },
  },
  security: { passwordMinLength: 8, sessionHours: 12, maxFailedLogins: 5, lockMinutes: 15, mfaRequiredForSaasOwner: false, loginRateLimitPerMinute: 10, auditRetentionDays: 730, securityAlerts: true },
  maintenance: { enabled: false, message: 'Scheduled maintenance in progress. We will be back shortly.' },
};
export type PlatformSettings = typeof PLATFORM_DEFAULTS;

let cache: { at: number; value: PlatformSettings } | null = null;

export async function getPlatformSettings(db: Db, fresh = false): Promise<PlatformSettings> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.value;
  const { rows } = await db.query('select key, value from app.system_settings');
  const value: any = structuredClone(PLATFORM_DEFAULTS);
  for (const r of rows) if (r.key in value) value[r.key] = { ...value[r.key], ...r.value };
  cache = { at: Date.now(), value };
  return value;
}
export const invalidatePlatformSettings = () => { cache = null; };
