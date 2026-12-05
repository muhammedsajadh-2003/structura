import type { Db } from '../db/pool';

export interface AuditInput {
  companyId: string | null;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  details?: Record<string, unknown>;
  ip?: string;
  supportAccess?: boolean;
  projectId?: string | null;
  siteId?: string | null;
}

const SENSITIVE = /password|secret|token|mfa/i;
function scrub(obj: Record<string, unknown> = {}) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = SENSITIVE.test(k) ? '[redacted]' : v;
  return out;
}

export async function writeAudit(db: Db, a: AuditInput) {
  await db.query(
    `insert into app.audit_logs (company_id, actor_id, actor_role, action, entity, entity_id, details, ip, support_access, project_id, site_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [a.companyId, a.actorId, a.actorRole, a.action, a.entity, a.entityId, JSON.stringify(scrub(a.details)), a.ip ?? null, a.supportAccess ?? false, a.projectId ?? null, a.siteId ?? null],
  );
}
