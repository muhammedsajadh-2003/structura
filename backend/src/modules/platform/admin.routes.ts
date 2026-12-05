import { Router } from 'express';
import { z } from 'zod';
import { announcementSchema, listQuerySchema, ticketReplySchema } from '../../shared';
import { route } from '../../core/http';
import { ListQuery, insert, many, mustFind, one, update } from '../../core/sql';
import { badRequest } from '../../core/errors';
import { PLATFORM_DEFAULTS, getPlatformSettings, invalidatePlatformSettings } from '../../services/settings.service';
import { pool } from '../../db/pool';

const admin = route({ roles: ['SAAS_OWNER'] });

// ───────────── Support tickets ─────────────
export const platformSupportRouter = Router();

platformSupportRouter.get('/', admin(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ companyId: z.string().optional() }));
  const lq = new ListQuery(`select * from (select t.*, c.name as company_name, c.code as company_code, u.name as created_by_name,
      (select count(*) from app.support_ticket_messages m where m.ticket_id = t.id)::int as messages,
      extract(epoch from (coalesce(t.resolved_at, now()) - t.created_at)) / 3600 as hours_open
    from app.support_tickets t join app.companies c on c.id = t.company_id join app.users u on u.id = t.created_by) x`)
    .search(q.search, ['ticket_number', 'subject', 'company_name', 'company_code'])
    .addIf(q.status, 'status = ?', q.status)
    .addIf(q.companyId, 'company_id = ?::uuid', q.companyId);
  return lq.page(ctx.db, { ...q, sortable: { createdAt: 'created_at', priority: 'priority', status: 'status' }, defaultSort: 'created_at' });
}));

platformSupportRouter.get('/stats', admin(async (ctx) => one(ctx.db, `select
    count(*) filter (where status = 'OPEN')::int as open, count(*) filter (where status = 'IN_PROGRESS')::int as in_progress,
    count(*) filter (where status = 'WAITING_FOR_RESPONSE')::int as waiting, count(*) filter (where status in ('RESOLVED','CLOSED'))::int as resolved,
    coalesce(avg(extract(epoch from (resolved_at - created_at)) / 3600) filter (where resolved_at is not null), 0) as avg_resolution_hours,
    coalesce(avg(extract(epoch from (first_response_at - created_at)) / 3600) filter (where first_response_at is not null), 0) as avg_first_response_hours
  from app.support_tickets`)));

platformSupportRouter.get('/:id', admin(async (ctx) => {
  const ticket = await one(ctx.db, `select t.*, c.name as company_name, u.name as created_by_name, u.email as created_by_email from app.support_tickets t
      join app.companies c on c.id = t.company_id join app.users u on u.id = t.created_by where t.id = $1`, [ctx.params.id]);
  if (!ticket) throw badRequest('Ticket not found');
  const messages = await many(ctx.db, `select m.*, u.name as author_name from app.support_ticket_messages m join app.users u on u.id = m.author_id where m.ticket_id = $1 order by m.created_at`, [ctx.params.id]);
  const attachments = await many(ctx.db, `select id, title, file_name, mime_type, size_bytes, created_at from app.documents where entity_type = 'COMPANY' and entity_id = $1 and deleted_at is null`, [ctx.params.id]);
  return { ticket, messages, attachments };
}));

platformSupportRouter.post('/:id/reply', admin(async (ctx) => {
  const b = ctx.body(ticketReplySchema);
  const t = await mustFind<any>(ctx.db, 'support_tickets', ctx.params.id, 'Ticket');
  await insert(ctx.db, 'support_ticket_messages', { ticketId: t.id, companyId: t.companyId, authorId: ctx.userId, authorRole: 'SAAS_OWNER', message: b.message });
  const status = b.status ?? (t.status === 'OPEN' ? 'WAITING_FOR_RESPONSE' : t.status);
  await ctx.db.query(
    `update app.support_tickets set status = $2, first_response_at = coalesce(first_response_at, now()),
       resolved_at = case when $2 in ('RESOLVED','CLOSED') then coalesce(resolved_at, now()) else null end where id = $1`, [t.id, status]);
  await ctx.audit('TICKET_REPLIED', 'support_ticket', t.id, { status }, { companyId: t.companyId });
  return { ok: true };
}));

platformSupportRouter.patch('/:id/status', admin(async (ctx) => {
  const { status } = ctx.body(z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_FOR_RESPONSE', 'RESOLVED', 'CLOSED']) }));
  const t = await mustFind<any>(ctx.db, 'support_tickets', ctx.params.id, 'Ticket');
  await ctx.db.query(`update app.support_tickets set status = $2, resolved_at = case when $2 in ('RESOLVED','CLOSED') then coalesce(resolved_at, now()) else null end where id = $1`, [t.id, status]);
  await ctx.audit('TICKET_STATUS_CHANGED', 'support_ticket', t.id, { status }, { companyId: t.companyId });
  return { ok: true };
}));

// ───────────── Announcements ─────────────
export const platformAnnouncementsRouter = Router();
platformAnnouncementsRouter.get('/', admin(async (ctx) => many(ctx.db, `select a.*, u.name as created_by_name from app.platform_announcements a left join app.users u on u.id = a.created_by order by a.created_at desc`)));
platformAnnouncementsRouter.post('/', admin(async (ctx) => {
  const b = ctx.body(announcementSchema);
  const a = await insert(ctx.db, 'platform_announcements', { ...b, createdBy: ctx.userId });
  await ctx.audit('ANNOUNCEMENT_CREATED', 'announcement', a.id, { title: b.title });
  return a;
}));
platformAnnouncementsRouter.put('/:id', admin(async (ctx) => {
  const b = ctx.body(announcementSchema);
  const a = await update(ctx.db, 'platform_announcements', ctx.params.id, b);
  await ctx.audit('ANNOUNCEMENT_UPDATED', 'announcement', a.id, { active: b.active });
  return a;
}));

// ───────────── Audit logs ─────────────
export const platformAuditRouter = Router();
platformAuditRouter.get('/', admin(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ companyId: z.string().optional(), action: z.string().optional(), scope: z.enum(['platform', 'all']).default('platform') }));
  const lq = new ListQuery(`select * from (select a.*, u.name as actor_name, u.email as actor_email, c.name as company_name
      from app.audit_logs a left join app.users u on u.id = a.actor_id left join app.companies c on c.id = a.company_id) x`)
    .search(q.search, ['action', 'entity', 'actor_name', 'company_name', 'entity_id'])
    .addIf(q.companyId, 'company_id = ?::uuid', q.companyId)
    .addIf(q.action, 'action = ?', q.action)
    .addIf(q.from, 'created_at >= ?', q.from)
    .addIf(q.to, 'created_at <= ?', q.to);
  // Platform scope: SaaS-owner actions, security events and support access — not tenants' business activity.
  if (q.scope === 'platform') lq.add(`(actor_role = 'SAAS_OWNER' or support_access or action in ('LOGIN_FAILED','COMPANY_REGISTERED','LOGIN'))`);
  return lq.page(ctx.db, { ...q, sortable: { createdAt: 'created_at', action: 'action' }, defaultSort: 'created_at' });
}));

// ───────────── Platform settings & system health ─────────────
export const platformSettingsRouter = Router();
platformSettingsRouter.get('/', admin(async (ctx) => getPlatformSettings(ctx.db, true)));
platformSettingsRouter.put('/:section', admin(async (ctx) => {
  const section = ctx.params.section as keyof typeof PLATFORM_DEFAULTS;
  if (!(section in PLATFORM_DEFAULTS)) throw badRequest('Unknown settings section');
  const body = ctx.body(z.record(z.string(), z.any()));
  const allowed = Object.keys(PLATFORM_DEFAULTS[section]);
  const clean: Record<string, unknown> = {};
  for (const k of allowed) if (k in body) clean[k] = body[k];
  if (section === 'security') {
    const s = clean as any;
    if (s.passwordMinLength !== undefined && (s.passwordMinLength < 8 || s.passwordMinLength > 64)) throw badRequest('Password length must be 8–64');
    if (s.sessionHours !== undefined && (s.sessionHours < 1 || s.sessionHours > 720)) throw badRequest('Session length must be 1–720 hours');
  }
  await ctx.db.query(
    `insert into app.system_settings (key, value, updated_by, updated_at) values ($1, $2, $3, now())
     on conflict (key) do update set value = app.system_settings.value || excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
    [section, JSON.stringify(clean), ctx.userId],
  );
  invalidatePlatformSettings();
  await ctx.audit('PLATFORM_SETTINGS_UPDATED', 'system_settings', section, { keys: Object.keys(clean) });
  return getPlatformSettings(ctx.db, true);
}));

platformSettingsRouter.get('/health', admin(async (ctx) => {
  const started = Date.now();
  await ctx.db.query('select 1');
  const dbLatencyMs = Date.now() - started;
  const db = await one(ctx.db, `select pg_database_size(current_database()) as size_bytes, (select count(*) from pg_stat_activity where datname = current_database())::int as connections, version()`);
  const recentErrors = await one(ctx.db, `select count(*)::int as failed_logins from app.audit_logs where action = 'LOGIN_FAILED' and created_at > now() - interval '24 hours'`);
  const webhooks = await one(ctx.db, `select count(*)::int as total, count(*) filter (where processed_at is null)::int as unprocessed from app.payment_webhook_events`);
  return {
    status: 'healthy', uptimeSeconds: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576), node: process.version,
    database: { ...db, latencyMs: dbLatencyMs, pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount } },
    security: recentErrors, webhooks,
    backups: { provider: 'Supabase (managed daily backups + PITR on paid tiers)', note: 'Configure in Supabase → Database → Backups' },
  };
}));
