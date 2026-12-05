import type { Request, Response } from 'express';
import type { Role } from '../shared';
import type { Db } from '../db/pool';
import type { Ctx } from './http';
import { loadEntitlements } from '../services/entitlement.service';
import { getCompanySettings } from '../services/settings.service';
import { writeAudit } from './audit';
import { many, one } from './sql';
import { forbidden } from './errors';

/**
 * Builds a handler context outside HTTP (seed scripts, background jobs, tests),
 * applying the same tenant and site-assignment rules as real requests.
 */
export function serviceCtx(db: Db, o: { companyId: string; userId: string; role: Role; idempotencyKey?: string }): Ctx {
  const req = { headers: o.idempotencyKey ? { 'idempotency-key': o.idempotencyKey } : {}, query: {}, params: {}, ip: '127.0.0.1' } as unknown as Request;
  let sites: string[] | undefined;
  const ctx: Ctx = {
    db, req, res: {} as Response,
    auth: { userId: o.userId, role: o.role, companyId: o.companyId, name: 'system', email: 'system', sessionId: 'system', viaCookie: false },
    userId: o.userId, role: o.role, companyId: o.companyId, params: {}, ip: '127.0.0.1',
    body: (schema) => schema.parse({}),
    query: (schema) => schema.parse({}),
    entitlements: () => loadEntitlements(db, o.companyId),
    settings: () => getCompanySettings(db, o.companyId),
    siteIds: async () => {
      if (sites) return sites;
      sites = o.role === 'SITE_SUPERVISOR'
        ? (await many<{ siteId: string }>(db, `select site_id from app.site_supervisor_assignments where supervisor_id = $1 and revoked_at is null
              and (start_date is null or start_date <= current_date) and (end_date is null or end_date >= current_date)`, [o.userId])).map((r) => r.siteId)
        : (await many<{ id: string }>(db, 'select id from app.project_sites where company_id = $1 and deleted_at is null', [o.companyId])).map((r) => r.id);
      return sites;
    },
    assertSite: async (siteId) => {
      const site = await one<any>(db, 'select id, project_id, name, code, status from app.project_sites where id = $1 and company_id = $2 and deleted_at is null', [siteId, o.companyId]);
      if (!site) throw forbidden('Site not found or not accessible');
      if (o.role === 'SITE_SUPERVISOR' && !(await ctx.siteIds()).includes(siteId)) throw forbidden('You are not assigned to this site');
      return site;
    },
    audit: (action, entity, entityId, details, scope) => writeAudit(db, {
      companyId: scope?.companyId ?? o.companyId, actorId: o.userId, actorRole: o.role, action, entity, entityId: entityId ?? null, details: details ?? {},
      projectId: scope?.projectId ?? null, siteId: scope?.siteId ?? null,
    }),
  };
  return ctx;
}
