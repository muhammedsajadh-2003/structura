import type { NextFunction, Request, Response } from 'express';
import { env, isProd } from '../config/env';
import { withSystemTx, type Db } from '../db/pool';
import { randomToken, safeEqual, sha256 } from './crypto';
import { AppError, forbidden, unauthorized } from './errors';
import type { AuthInfo } from './http';
import { getPlatformSettings } from '../services/settings.service';

export const SESSION_COOKIE = 'sid';
export const CSRF_COOKIE = 'csrf';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function tokenFrom(req: Request): { token: string | null; viaCookie: boolean } {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return { token: h.slice(7).trim(), viaCookie: false };
  const c = req.cookies?.[SESSION_COOKIE];
  return { token: c || null, viaCookie: !!c };
}

/** Creates a revocable server-side session (opaque token, only its hash is stored). */
export async function createSession(db: Db, userId: string, req: Request, opts: { supportCompanyId?: string; supportGrantId?: string; hours?: number } = {}) {
  const settings = await getPlatformSettings(db);
  const token = randomToken();
  const hours = opts.hours ?? settings.security.sessionHours;
  const expiresAt = new Date(Date.now() + hours * 3_600_000);
  await db.query(
    `insert into app.sessions (user_id, token_hash, ip, user_agent, expires_at, support_company_id, support_grant_id) values ($1,$2,$3,$4,$5,$6,$7)`,
    [userId, sha256(token), req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300), expiresAt, opts.supportCompanyId ?? null, opts.supportGrantId ?? null],
  );
  return { token, expiresAt };
}

export function setSessionCookies(res: Response, token: string, expiresAt: Date) {
  const secure = env.COOKIE_SECURE || isProd;
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, expires: expiresAt, path: '/' });
  res.cookie(CSRF_COOKIE, randomToken(18), { httpOnly: false, sameSite: 'lax', secure, expires: expiresAt, path: '/' });
}
export function clearSessionCookies(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

/** Resolves req.auth from the session on every request (so revocations apply immediately). */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const { token, viaCookie } = tokenFrom(req);
    if (!token) return next();
    if (viaCookie && UNSAFE.has(req.method)) {
      const header = String(req.headers['x-csrf-token'] ?? '');
      const cookie = String(req.cookies?.[CSRF_COOKIE] ?? '');
      if (!header || !cookie || !safeEqual(header, cookie)) throw forbidden('Invalid CSRF token');
    }
    const auth = await withSystemTx(async (db) => {
      const { rows } = await db.query(
        `select s.id as session_id, s.expires_at, s.support_company_id, s.support_grant_id, s.last_seen_at,
                u.id, u.role, u.company_id, u.name, u.email, u.status, u.deleted_at, c.status as company_status,
                g.expires_at as grant_expires, g.revoked_at as grant_revoked
           from app.sessions s
           join app.users u on u.id = s.user_id
           left join app.companies c on c.id = u.company_id
           left join app.support_access_grants g on g.id = s.support_grant_id
          where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now()`,
        [sha256(token)],
      );
      const r = rows[0];
      if (!r) return null;
      if (r.status !== 'ACTIVE' || r.deleted_at) return null;
      if (r.company_status === 'INACTIVE') return null;
      if (r.support_grant_id && (r.grant_revoked || new Date(r.grant_expires).getTime() < Date.now())) {
        await db.query('update app.sessions set revoked_at = now() where id = $1', [r.session_id]);
        return null;
      }
      if (Date.now() - new Date(r.last_seen_at).getTime() > 60_000) {
        await db.query('update app.sessions set last_seen_at = now() where id = $1', [r.session_id]);
      }
      const info: AuthInfo = {
        userId: r.id, role: r.role, companyId: r.company_id, name: r.name, email: r.email, sessionId: r.session_id, viaCookie,
        support: r.support_company_id ? { companyId: r.support_company_id, grantId: r.support_grant_id, expiresAt: r.grant_expires } : undefined,
      };
      return info;
    });
    if (auth) req.auth = auth;
    next();
  } catch (e) {
    next(e);
  }
}

export async function maintenanceGate(req: Request, _res: Response, next: NextFunction) {
  try {
    if (req.path.startsWith('/auth') || req.path.startsWith('/public') || req.auth?.role === 'SAAS_OWNER') return next();
    const s = await withSystemTx((db) => getPlatformSettings(db));
    if (s.maintenance.enabled) throw new AppError(503, 'MAINTENANCE', s.maintenance.message);
    next();
  } catch (e) {
    next(e);
  }
}

export function requireAuth(req: Request) {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
