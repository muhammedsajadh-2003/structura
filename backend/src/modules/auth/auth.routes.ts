import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { changePasswordSchema, loginSchema, profileSchema, registerCompanySchema } from '../../shared';
import { route } from '../../core/http';
import { withSystemTx } from '../../db/pool';
import { createSession, setSessionCookies, clearSessionCookies } from '../../core/auth';
import { decrypt, encrypt, generateTotpSecret, hashPassword, randomToken, sha256, verifyPassword, verifyTotp } from '../../core/crypto';
import { AppError, badRequest, forbidden, unauthorized } from '../../core/errors';
import { many, one } from '../../core/sql';
import { writeAudit } from '../../core/audit';
import { storage } from '../../core/storage';
import { registerCompany } from '../../services/tenant.service';
import { getPlatformSettings } from '../../services/settings.service';
import { loadEntitlements, usage } from '../../services/entitlement.service';

export const authRouter = Router();
const pub = route({ public: true, system: true });
const authed = route({ roles: ['SAAS_OWNER', 'COMPANY_OWNER', 'SITE_SUPERVISOR'], allowLapsed: true });

authRouter.post('/login', pub(async (ctx) => {
  const body = ctx.body(loginSchema);
  const settings = await getPlatformSettings(ctx.db);
  const user = await one<any>(ctx.db,
    `select u.*, c.status as company_status from app.users u left join app.companies c on c.id = u.company_id
      where lower(u.email) = lower($1) and u.deleted_at is null`, [body.email]);
  const fail = async (reason: string) => {
    if (user) {
      // Recorded in its own transaction so it is not rolled back with the failed request.
      await withSystemTx(async (db) => {
        const { rows } = await db.query('update app.users set failed_logins = failed_logins + 1 where id = $1 returning failed_logins', [user.id]);
        if (rows[0].failed_logins >= settings.security.maxFailedLogins) {
          await db.query(`update app.users set failed_logins = 0, locked_until = now() + make_interval(mins => $2) where id = $1`, [user.id, settings.security.lockMinutes]);
        }
        await writeAudit(db, { companyId: user.companyId, actorId: user.id, actorRole: user.role, action: 'LOGIN_FAILED', entity: 'user', entityId: user.id, details: { reason }, ip: ctx.ip });
      });
    }
    throw unauthorized('Invalid email or password');
  };
  if (!user) return fail('unknown');
  if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
  if (!(await verifyPassword(body.password, user.passwordHash))) return fail('password');
  if (user.status !== 'ACTIVE') throw forbidden('Your account has been deactivated. Contact your administrator.');
  if (user.companyStatus === 'INACTIVE') throw forbidden('This company account is inactive.');
  if (user.mfaEnabled) {
    if (!body.mfaCode) return { mfaRequired: true };
    if (!verifyTotp(decrypt(user.mfaSecret), body.mfaCode)) return fail('mfa');
  }
  await ctx.db.query('update app.users set failed_logins = 0, locked_until = null, last_login_at = now() where id = $1', [user.id]);
  const { token, expiresAt } = await createSession(ctx.db, user.id, ctx.req);
  setSessionCookies(ctx.res, token, expiresAt);
  await writeAudit(ctx.db, { companyId: user.companyId, actorId: user.id, actorRole: user.role, action: 'LOGIN', entity: 'user', entityId: user.id, ip: ctx.ip });
  return { role: user.role, token, expiresAt, mfaSetupRequired: user.role === 'SAAS_OWNER' && settings.security.mfaRequiredForSaasOwner && !user.mfaEnabled };
}));

authRouter.post('/register', pub(async (ctx) => {
  const body = ctx.body(registerCompanySchema);
  const settings = await getPlatformSettings(ctx.db);
  if (settings.maintenance.enabled) throw new AppError(503, 'MAINTENANCE', settings.maintenance.message);
  const { company, owner } = await registerCompany(ctx.db, body);
  const { token, expiresAt } = await createSession(ctx.db, owner.id, ctx.req);
  setSessionCookies(ctx.res, token, expiresAt);
  await writeAudit(ctx.db, { companyId: company.id, actorId: owner.id, actorRole: 'COMPANY_OWNER', action: 'COMPANY_REGISTERED', entity: 'company', entityId: company.id, ip: ctx.ip });
  return { companyId: company.id, role: 'COMPANY_OWNER', token, expiresAt };
}));

authRouter.get('/public/plans', pub(async (ctx) => {
  return many(ctx.db, `select p.id, p.name, p.code, p.description, p.monthly_price, p.quarterly_price, p.annual_price, p.currency, p.trial_days, p.limits,
     coalesce((select array_agg(feature_key) from app.plan_features f where f.plan_id = p.id), '{}') as features
     from app.subscription_plans p where p.status = 'PUBLISHED' order by p.display_order, p.monthly_price`);
}));

authRouter.post('/logout', route({ public: true, system: true })(async (ctx) => {
  if (ctx.req.auth) await ctx.db.query('update app.sessions set revoked_at = now() where id = $1', [ctx.req.auth.sessionId]);
  clearSessionCookies(ctx.res);
  return { ok: true };
}));

authRouter.get('/me', route({ roles: ['SAAS_OWNER', 'COMPANY_OWNER', 'SITE_SUPERVISOR'], allowLapsed: true, system: true })(async (ctx) => {
  const user = await one<any>(ctx.db, 'select id, role, company_id, email, name, phone, avatar_path, mfa_enabled, last_login_at, employee_ref from app.users where id = $1', [ctx.userId]);
  const platform = await getPlatformSettings(ctx.db);
  const companyId = ctx.auth.support?.companyId ?? user.companyId;
  let company: any = null;
  let entitlements: any = null;
  let companySettings: any = null;
  if (companyId) {
    company = await one<any>(ctx.db, 'select id, code, name, legal_name, logo_path, brand_color, status, gstin from app.companies where id = $1', [companyId]);
    // A missing or unreachable logo file must never stop the app from loading — fall back to the initial.
    company.logoUrl = company.logoPath ? await storage.signedUrl(company.logoPath, { ttlSeconds: 43_200 }).catch((e: Error) => { console.warn(`[logo] ${e.message}`); return null; }) : null;
    entitlements = await loadEntitlements(ctx.db, companyId);
    entitlements.usage = await usage(ctx.db, companyId);
    const s = await one<any>(ctx.db, 'select settings from app.company_settings where company_id = $1', [companyId]);
    companySettings = { currency: s?.settings?.currency ?? 'INR', supervisorCanSeeWages: !!s?.settings?.supervisorCanSeeWages, supervisorCanSeeClient: s?.settings?.supervisorCanSeeClient !== false };
  }
  // Platform announcements target company owners; supervisors only see warnings/critical notices (e.g. maintenance).
  const announcements = await many(ctx.db, `select id, title, body, level, created_at from app.platform_announcements
      where active ${user.role === 'SITE_SUPERVISOR' ? `and level <> 'INFO'` : ''} order by created_at desc limit 5`);
  return {
    user, company, entitlements, companySettings, announcements,
    support: ctx.auth.support ?? null,
    platform: { name: platform.general.platformName, maintenance: platform.maintenance.enabled, currency: platform.business.defaultCurrency },
  };
}));

authRouter.patch('/profile', authed(async (ctx) => {
  const body = ctx.body(profileSchema);
  await ctx.db.query('update app.users set name = $2, phone = $3 where id = $1', [ctx.userId, body.name, body.phone || null]);
  await ctx.audit('PROFILE_UPDATED', 'user', ctx.userId);
  return { ok: true };
}));

authRouter.post('/change-password', authed(async (ctx) => {
  const body = ctx.body(changePasswordSchema);
  const settings = await getPlatformSettings(ctx.db);
  if (body.newPassword.length < settings.security.passwordMinLength) throw badRequest(`Password must be at least ${settings.security.passwordMinLength} characters`);
  const u = await one<any>(ctx.db, 'select password_hash from app.users where id = $1', [ctx.userId]);
  if (!(await verifyPassword(body.currentPassword, u.passwordHash))) throw badRequest('Current password is incorrect');
  await ctx.db.query('update app.users set password_hash = $2, password_changed_at = now() where id = $1', [ctx.userId, await hashPassword(body.newPassword)]);
  await ctx.db.query('update app.sessions set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null', [ctx.userId, ctx.auth.sessionId]);
  await ctx.audit('PASSWORD_CHANGED', 'user', ctx.userId);
  return { ok: true };
}));

// ───────────── MFA (TOTP) ─────────────
authRouter.post('/mfa/setup', authed(async (ctx) => {
  const secret = generateTotpSecret();
  await ctx.db.query('update app.users set mfa_secret = $2 where id = $1 and mfa_enabled = false', [ctx.userId, encrypt(secret)]);
  const platform = await getPlatformSettings(ctx.db);
  const uri = `otpauth://totp/${encodeURIComponent(platform.general.platformName)}:${encodeURIComponent(ctx.auth.email)}?secret=${secret}&issuer=${encodeURIComponent(platform.general.platformName)}`;
  return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
}));
authRouter.post('/mfa/enable', authed(async (ctx) => {
  const { code } = ctx.body(z.object({ code: z.string().min(6).max(8) }));
  const u = await one<any>(ctx.db, 'select mfa_secret from app.users where id = $1', [ctx.userId]);
  if (!u?.mfaSecret || !verifyTotp(decrypt(u.mfaSecret), code)) throw badRequest('Invalid verification code');
  await ctx.db.query('update app.users set mfa_enabled = true where id = $1', [ctx.userId]);
  await ctx.audit('MFA_ENABLED', 'user', ctx.userId);
  return { ok: true };
}));
authRouter.post('/mfa/disable', authed(async (ctx) => {
  const { password } = ctx.body(z.object({ password: z.string().min(1) }));
  const u = await one<any>(ctx.db, 'select password_hash from app.users where id = $1', [ctx.userId]);
  if (!(await verifyPassword(password, u.passwordHash))) throw badRequest('Password is incorrect');
  await ctx.db.query('update app.users set mfa_enabled = false, mfa_secret = null where id = $1', [ctx.userId]);
  await ctx.audit('MFA_DISABLED', 'user', ctx.userId);
  return { ok: true };
}));

// ───────────── Sessions ─────────────
authRouter.get('/sessions', authed(async (ctx) =>
  many(ctx.db, `select id, ip, user_agent, created_at, last_seen_at, expires_at, (id = $2) as current from app.sessions
                 where user_id = $1 and revoked_at is null and expires_at > now() order by last_seen_at desc`, [ctx.userId, ctx.auth.sessionId])));
authRouter.delete('/sessions/:id', authed(async (ctx) => {
  await ctx.db.query('update app.sessions set revoked_at = now() where id = $1 and user_id = $2', [ctx.params.id, ctx.userId]);
  return { ok: true };
}));

// ───────────── Password reset (one-time tokens issued by an administrator or self-service) ─────────────
authRouter.post('/password-reset/confirm', pub(async (ctx) => {
  const body = ctx.body(z.object({ token: z.string().min(10), password: changePasswordSchema.shape.newPassword }));
  const r = await one<any>(ctx.db, 'select * from app.password_resets where token_hash = $1 and used_at is null and expires_at > now()', [sha256(body.token)]);
  if (!r) throw badRequest('This reset link is invalid or has expired');
  await ctx.db.query('update app.users set password_hash = $2, password_changed_at = now(), failed_logins = 0, locked_until = null where id = $1', [r.userId, await hashPassword(body.password)]);
  await ctx.db.query('update app.password_resets set used_at = now() where id = $1', [r.id]);
  await ctx.db.query('update app.sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [r.userId]);
  return { ok: true };
}));

export async function issuePasswordReset(db: import('../../db/pool').Db, userId: string, createdBy: string) {
  const token = randomToken(24);
  await db.query(`insert into app.password_resets (user_id, token_hash, expires_at, created_by) values ($1,$2, now() + interval '24 hours', $3)`, [userId, sha256(token), createdBy]);
  await db.query('update app.sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [userId]);
  return token;
}
