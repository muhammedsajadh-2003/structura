import { Router } from 'express';
import { z } from 'zod';
import { issueUpdateSchema, listQuerySchema, progressSchema, reviewSchema } from '../../shared';
import { route } from '../../core/http';
import { ListQuery, many, one } from '../../core/sql';
import { notFound } from '../../core/errors';
import { recordProgress, reviewDailyReport, updateIssue } from '../../services/siteops.service';

const owner = route({ roles: ['COMPANY_OWNER'] });

// ───────────── Daily site reports (review) ─────────────
export const dailyReportsRouter = Router();
const DSR = `select * from (select r.*, p.name as project_name, s.name as site_name, u.name as supervisor_name, rv.name as reviewed_by_name,
    (select count(*) from app.documents d where d.entity_type = 'DAILY_REPORT' and d.entity_id = r.id and d.deleted_at is null)::int as photos
  from app.daily_site_reports r join app.projects p on p.id = r.project_id join app.project_sites s on s.id = r.site_id join app.users u on u.id = r.supervisor_id
  left join app.users rv on rv.id = r.reviewed_by) x`;
dailyReportsRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ supervisorId: z.string().optional() }));
  const lq = new ListQuery(DSR).add('company_id = ?', ctx.companyId).add(`status <> 'DRAFT'`)
    .search(q.search, ['report_number', 'site_name', 'project_name', 'supervisor_name', 'work_performed'])
    .addIf(q.status, 'status = ?', q.status).addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .addIf(q.supervisorId, 'supervisor_id = ?::uuid', q.supervisorId).addIf(q.from, 'report_date >= ?', q.from).addIf(q.to, 'report_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'report_date', submitted: 'submitted_at' }, defaultSort: 'report_date' });
}));
dailyReportsRouter.get('/:id', owner(async (ctx) => {
  const r = await one<any>(ctx.db, `${DSR} where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
  if (!r) throw notFound('Daily report');
  const versions = await many(ctx.db, `select v.version, v.created_at, u.name as submitted_by from app.daily_report_versions v join app.users u on u.id = v.submitted_by where v.report_id = $1 order by v.version desc`, [r.id]);
  const company = await one(ctx.db, 'select name, logo_path, address, phone from app.companies where id = $1', [ctx.companyId]);
  return { report: r, versions, company };
}));
dailyReportsRouter.get('/:id/versions/:version', owner(async (ctx) => one(ctx.db, 'select * from app.daily_report_versions where report_id = $1 and version = $2 and company_id = $3', [ctx.params.id, Number(ctx.params.version), ctx.companyId])));
dailyReportsRouter.post('/:id/review', owner(async (ctx) => reviewDailyReport(ctx, ctx.params.id, ctx.body(reviewSchema))));

// ───────────── Site issues ─────────────
export const issuesRouter = Router();
const ISS = `select * from (select i.*, p.name as project_name, s.name as site_name, u.name as reported_by_name,
    (select count(*) from app.documents d where d.entity_type = 'ISSUE' and d.entity_id = i.id and d.deleted_at is null)::int as photos
  from app.site_issues i join app.projects p on p.id = i.project_id join app.project_sites s on s.id = i.site_id join app.users u on u.id = i.reported_by) x`;
issuesRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ priority: z.string().optional(), category: z.string().optional() }));
  const lq = new ListQuery(ISS).add('company_id = ?', ctx.companyId).search(q.search, ['issue_number', 'title', 'site_name'])
    .addIf(q.status, q.status === 'OPEN_ALL' ? `status not in ('RESOLVED','CLOSED')` : 'status = ?', ...(q.status === 'OPEN_ALL' ? [] : [q.status]))
    .addIf(q.priority, 'priority = ?', q.priority).addIf(q.category, 'category = ?', q.category)
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.siteId, 'site_id = ?::uuid', q.siteId);
  return lq.page(ctx.db, { ...q, sortable: { createdAt: 'created_at', priority: `case priority when 'CRITICAL' then 4 when 'HIGH' then 3 when 'MEDIUM' then 2 else 1 end` }, defaultSort: 'created_at' });
}));
issuesRouter.get('/:id', owner(async (ctx) => {
  const i = await one<any>(ctx.db, `${ISS} where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
  if (!i) throw notFound('Issue');
  const events = await many(ctx.db, `select e.*, u.name as actor_name from app.site_issue_events e join app.users u on u.id = e.actor_id where e.issue_id = $1 order by e.created_at`, [i.id]);
  return { issue: i, events };
}));
issuesRouter.patch('/:id', owner(async (ctx) => updateIssue(ctx, ctx.params.id, ctx.body(issueUpdateSchema))));

// ───────────── Progress feed & delays ─────────────
export const progressRouter = Router();
progressRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ delays: z.string().optional() }));
  const lq = new ListQuery(`select * from (select u.*, t.title as task_title, p.name as project_name, s.name as site_name, us.name as recorded_by,
      (select count(*) from app.documents d where d.entity_type = 'PROGRESS' and d.entity_id = u.id and d.deleted_at is null)::int as photos
    from app.site_progress_updates u left join app.project_tasks t on t.id = u.task_id join app.projects p on p.id = u.project_id join app.project_sites s on s.id = u.site_id join app.users us on us.id = u.created_by) x`)
    .add('company_id = ?', ctx.companyId).search(q.search, ['description', 'task_title', 'site_name'])
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .addIf(q.from, 'work_date >= ?', q.from).addIf(q.to, 'work_date <= ?', q.to);
  if (q.delays === '1') lq.add('is_delay');
  return lq.page(ctx.db, { ...q, sortable: { date: 'work_date', createdAt: 'created_at' }, defaultSort: 'created_at' });
}));
progressRouter.post('/', owner(async (ctx) => recordProgress(ctx, ctx.body(progressSchema))));
