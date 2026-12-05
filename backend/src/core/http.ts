import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, ZodTypeAny, z } from 'zod';
import type { FeatureKey, Role } from '../shared';
import { withTx, type Db } from '../db/pool';
import { AppError, badRequest, forbidden, fromPg, unauthorized } from './errors';
import { assertFeature, assertWritable, loadEntitlements, type Entitlements } from '../services/entitlement.service';
import { getCompanySettings, type CompanySettings } from '../services/settings.service';
import { writeAudit } from './audit';
import { one, many } from './sql';

export interface AuthInfo {
  userId: string;
  role: Role;
  companyId: string | null;
  name: string;
  email: string;
  sessionId: string;
  viaCookie: boolean;
  /** Present when a SaaS owner is inside a company workspace through an explicit support grant. */
  support?: { companyId: string; grantId: string; expiresAt: string };
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

export interface Ctx {
  db: Db;
  req: Request;
  res: Response;
  auth: AuthInfo;
  userId: string;
  role: Role;
  /** Tenant id derived from the session (throws for platform-only users). */
  companyId: string;
  params: Record<string, string>;
  ip: string;
  body<S extends ZodTypeAny>(schema: S): z.infer<S>;
  query<S extends ZodTypeAny>(schema: S): z.infer<S>;
  entitlements(): Promise<Entitlements>;
  settings(): Promise<CompanySettings>;
  /** Sites the current supervisor is actively assigned to (fresh from DB every request). */
  siteIds(): Promise<string[]>;
  /** Throws 403 unless the user may operate on this site; returns the site row. */
  assertSite(siteId: string): Promise<{ id: string; projectId: string; name: string; code: string; status: string }>;
  audit(action: string, entity: string, entityId?: string | null, details?: Record<string, unknown>, scope?: { projectId?: string | null; siteId?: string | null; companyId?: string | null }): Promise<void>;
}

export interface RouteOpts {
  /** Allowed roles. Omit for public endpoints (set `public: true`). */
  roles?: Role[];
  public?: boolean;
  /** Plan feature that must be enabled for the tenant. */
  feature?: FeatureKey;
  /** Allow writes while the subscription is lapsed (billing/support endpoints). */
  allowLapsed?: boolean;
  /** Run with RLS bypass (platform routes, public registration). */
  system?: boolean;
  status?: number;
  /** Handler writes the response itself (files, redirects). */
  raw?: boolean;
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function parse<S extends ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw badRequest('Validation failed', r.error.flatten());
  return r.data;
}

export function route(opts: RouteOpts = {}) {
  return function <T>(fn: (ctx: Ctx) => Promise<T>): RequestHandler {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth;
        if (!opts.public) {
          if (!auth) throw unauthorized();
          // A SaaS owner inside a company through a support grant acts as a read-only company viewer.
          const effectiveRole: Role = auth.support ? 'COMPANY_OWNER' : auth.role;
          if (opts.roles && !opts.roles.includes(effectiveRole)) {
            throw forbidden(auth.support ? 'Exit support access to use platform administration' : undefined);
          }
        }
        const isPlatform = auth?.role === 'SAAS_OWNER';
        const companyId = auth?.support?.companyId ?? auth?.companyId ?? null;
        // Support sessions are strictly read-only.
        if (auth?.support && UNSAFE.has(req.method)) throw forbidden('Support access is read-only');

        const result = await withTx({ companyId, bypassRls: opts.system || (isPlatform && !auth?.support) }, async (db) => {
          let ent: Entitlements | undefined;
          let settings: CompanySettings | undefined;
          let sites: string[] | undefined;
          const ctx: Ctx = {
            db,
            req,
            res,
            auth: auth as AuthInfo,
            userId: auth?.userId as string,
            role: auth?.role as Role,
            get companyId() {
              if (!companyId) throw forbidden('No company workspace in this session');
              return companyId;
            },
            params: req.params,
            ip: req.ip || '',
            body: (schema) => parse(schema, req.body),
            query: (schema) => parse(schema, req.query),
            entitlements: async () => (ent ??= await loadEntitlements(db, ctx.companyId)),
            settings: async () => (settings ??= await getCompanySettings(db, ctx.companyId)),
            siteIds: async () => {
              if (sites) return sites;
              if (auth?.role !== 'SITE_SUPERVISOR') {
                sites = (await many<{ id: string }>(db, `select id from app.project_sites where company_id = $1 and deleted_at is null`, [ctx.companyId])).map((r) => r.id);
              } else {
                sites = (await many<{ siteId: string }>(db,
                  `select distinct a.site_id from app.site_supervisor_assignments a
                   join app.project_sites s on s.id = a.site_id and s.deleted_at is null
                   where a.company_id = $1 and a.supervisor_id = $2 and a.revoked_at is null
                     and (a.start_date is null or a.start_date <= current_date)
                     and (a.end_date is null or a.end_date >= current_date)`, [ctx.companyId, ctx.userId])).map((r) => r.siteId);
              }
              return sites;
            },
            assertSite: async (siteId: string) => {
              const site = await one<any>(db, `select id, project_id, name, code, status from app.project_sites where id = $1 and company_id = $2 and deleted_at is null`, [siteId, ctx.companyId]);
              if (!site) throw forbidden('Site not found or not accessible');
              if (auth?.role === 'SITE_SUPERVISOR' && !(await ctx.siteIds()).includes(siteId)) throw forbidden('You are not assigned to this site');
              return site;
            },
            audit: (action, entity, entityId, details, scope) =>
              writeAudit(db, {
                companyId: scope?.companyId ?? companyId, actorId: auth?.userId ?? null, actorRole: auth?.role ?? null, action, entity,
                entityId: entityId ?? null, details: details ?? {}, ip: req.ip, supportAccess: !!auth?.support,
                projectId: scope?.projectId ?? null, siteId: scope?.siteId ?? null,
              }),
          };

          if (auth && !opts.public && !isPlatform && companyId) {
            const e = await ctx.entitlements();
            if (opts.feature) assertFeature(e, opts.feature);
            if (UNSAFE.has(req.method) && !opts.allowLapsed) assertWritable(e);
            if (e.company.status === 'SUSPENDED' && !opts.allowLapsed) throw new AppError(423, 'COMPANY_SUSPENDED', 'This company account is suspended. Contact support or review your subscription.');
          }
          if (auth?.support && opts.feature) assertFeature(await ctx.entitlements(), opts.feature);
          return fn(ctx);
        });

        if (opts.raw) return;
        res.status(opts.status ?? (req.method === 'POST' ? 201 : 200)).json({ data: result ?? null });
      } catch (err) {
        next(err);
      }
    };
  };
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err instanceof ZodError) e = badRequest('Validation failed', err.flatten());
  else if (err?.type === 'entity.too.large') e = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  else if (err?.code === 'LIMIT_FILE_SIZE') e = new AppError(413, 'FILE_TOO_LARGE', 'File exceeds the maximum allowed size');
  else e = fromPg(err) ?? new AppError(500, 'INTERNAL', 'Something went wrong');
  if (e.status >= 500) {
    // eslint-disable-next-line no-console
    console.error(`[${req.method} ${req.originalUrl}]`, err);
  }
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details } });
}
