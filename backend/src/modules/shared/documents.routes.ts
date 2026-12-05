import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { route, type Ctx } from '../../core/http';
import { upload } from '../../core/upload';
import { ListQuery, many, mustFind, one } from '../../core/sql';
import { badRequest, forbidden } from '../../core/errors';
import { safeFileName, validateUpload } from '../../core/files';
import { storage } from '../../core/storage';
import { assertWithinLimit, hasFeature } from '../../services/entitlement.service';

export const documentsRouter = Router();
const both = route({ roles: ['COMPANY_OWNER', 'SITE_SUPERVISOR'] });

const ENTITY_TYPES = ['COMPANY', 'PROJECT', 'SITE', 'BOQ', 'PURCHASE_ORDER', 'SUPPLIER', 'WORKER', 'EXPENSE', 'INVOICE', 'PAYMENT', 'DAILY_REPORT', 'ISSUE', 'PROGRESS', 'GRN', 'RECEIPT', 'CLIENT', 'TASK'] as const;
const SUPERVISOR_ENTITIES = new Set(['SITE', 'PROJECT', 'DAILY_REPORT', 'ISSUE', 'PROGRESS', 'GRN', 'EXPENSE', 'RECEIPT', 'TASK']);

const metaSchema = z.object({
  entityType: z.enum(ENTITY_TYPES),
  entityId: z.string().uuid().optional().nullable().or(z.literal('')),
  projectId: z.string().uuid().optional().nullable().or(z.literal('')),
  siteId: z.string().uuid().optional().nullable().or(z.literal('')),
  kind: z.enum(['DOCUMENT', 'PHOTO', 'RECEIPT', 'DRAWING']).default('DOCUMENT'),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(1000).optional(),
  relatedActivity: z.string().trim().max(200).optional(),
});

/** Supervisors may only see documents of their assigned sites (plus project-level drawings for those sites' projects). */
async function supervisorScope(ctx: Ctx) {
  const sites = await ctx.siteIds();
  const projects = sites.length ? (await many<{ projectId: string }>(ctx.db, 'select distinct project_id from app.project_sites where id = any($1::uuid[])', [sites])).map((r) => r.projectId) : [];
  return { sites, projects };
}

async function assertDocAccess(ctx: Ctx, doc: any) {
  if (ctx.role !== 'SITE_SUPERVISOR') return;
  const { sites, projects } = await supervisorScope(ctx);
  const ok = (doc.siteId && sites.includes(doc.siteId)) || (!doc.siteId && doc.projectId && projects.includes(doc.projectId) && ['DRAWING', 'DOCUMENT'].includes(doc.kind) && doc.entityType === 'PROJECT');
  if (!ok || !SUPERVISOR_ENTITIES.has(doc.entityType)) throw forbidden('You do not have access to this document');
}

export async function storeDocuments(ctx: Ctx, files: Express.Multer.File[], raw: unknown) {
  const meta = metaSchema.parse(raw);
  let projectId = meta.projectId || null;
  let siteId = meta.siteId || null;
  if (ctx.role === 'SITE_SUPERVISOR') {
    if (!SUPERVISOR_ENTITIES.has(meta.entityType)) throw forbidden();
    if (!siteId) throw badRequest('Select a site for the upload');
  }
  if (siteId) projectId = (await ctx.assertSite(siteId)).projectId;
  else if (projectId) await mustFind(ctx.db, 'projects', projectId, 'Project');
  if (ctx.role === 'COMPANY_OWNER' && ['DOCUMENT', 'DRAWING'].includes(meta.kind) && !hasFeature(await ctx.entitlements(), 'documents') && ['COMPANY', 'PROJECT', 'SITE', 'SUPPLIER', 'WORKER', 'CLIENT', 'BOQ'].includes(meta.entityType)) {
    throw badRequest('Document management is not included in your plan. Photos and receipts can still be uploaded.');
  }
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  const ent = await ctx.entitlements();
  const limitMb = Number(ent.limits.maxStorageMb ?? -1);
  if (limitMb >= 0) {
    const used = Number((await one<any>(ctx.db, 'select storage_used_bytes from app.companies where id = $1', [ctx.companyId])).storageUsedBytes);
    if (used + totalBytes > limitMb * 1048576) await assertWithinLimit(ctx.db, ent, 'maxStorageMb', Math.ceil(totalBytes / 1048576));
  }
  const out = [];
  for (const f of files) {
    const mime = validateUpload(f.buffer, f.mimetype, f.originalname);
    if (meta.kind === 'PHOTO' && !mime.startsWith('image/')) throw badRequest('Photos must be JPG, PNG or WEBP images');
    const name = safeFileName(f.originalname);
    const key = `companies/${ctx.companyId}/${meta.entityType.toLowerCase()}/${crypto.randomUUID()}-${name}`;
    await storage.put(key, f.buffer, mime);
    const { rows } = await ctx.db.query(
      `insert into app.documents (company_id, entity_type, entity_id, project_id, site_id, kind, title, description, related_activity, file_name, mime_type, size_bytes, storage_path, uploaded_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id, title, file_name, mime_type, size_bytes, kind, created_at`,
      [ctx.companyId, meta.entityType, meta.entityId || null, projectId, siteId, meta.kind, meta.title || f.originalname, meta.description || null, meta.relatedActivity || null, name, mime, f.size, key, ctx.userId],
    );
    out.push(rows[0]);
  }
  await ctx.db.query('update app.companies set storage_used_bytes = storage_used_bytes + $2 where id = $1', [ctx.companyId, totalBytes]);
  await ctx.audit('DOCUMENTS_UPLOADED', 'document', out[0]?.id, { count: out.length, entityType: meta.entityType, bytes: totalBytes }, { projectId, siteId });
  return out.map((d: any) => ({ id: d.id, title: d.title, fileName: d.file_name, mimeType: d.mime_type, sizeBytes: Number(d.size_bytes), kind: d.kind, createdAt: d.created_at }));
}

documentsRouter.post('/', upload.array('files', 10), both(async (ctx) => {
  const files = (ctx.req.files as Express.Multer.File[]) ?? [];
  if (!files.length) throw badRequest('No files uploaded');
  return storeDocuments(ctx, files, ctx.req.body);
}));

documentsRouter.get('/', both(async (ctx) => {
  const q = ctx.query(z.object({
    entityType: z.string().optional(), entityId: z.string().optional(), projectId: z.string().optional(), siteId: z.string().optional(), kind: z.string().optional(),
    search: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().default(24), latestOnly: z.coerce.boolean().default(true),
  }));
  const lq = new ListQuery(`select * from (select d.id, d.entity_type, d.entity_id, d.project_id, d.site_id, d.kind, d.title, d.description, d.related_activity, d.file_name, d.mime_type,
      d.size_bytes, d.storage_path, d.version, d.is_latest, d.parent_document_id, d.created_at, d.company_id, d.deleted_at, u.name as uploaded_by_name, p.name as project_name, s.name as site_name
    from app.documents d join app.users u on u.id = d.uploaded_by left join app.projects p on p.id = d.project_id left join app.project_sites s on s.id = d.site_id) x`)
    .add('company_id = ?', ctx.companyId).add('deleted_at is null')
    .addIf(q.entityType, 'entity_type = ?', q.entityType)
    .addIf(q.entityId, 'entity_id = ?::uuid', q.entityId)
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId)
    .addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .addIf(q.kind, 'kind = ?', q.kind)
    .search(q.search, ['title', 'file_name', 'description']);
  if (q.latestOnly) lq.add('is_latest');
  if (ctx.role === 'SITE_SUPERVISOR') {
    const { sites, projects } = await supervisorScope(ctx);
    lq.add(`(site_id = any(?::uuid[]) or (site_id is null and entity_type = 'PROJECT' and kind in ('DRAWING','DOCUMENT') and project_id = any(?::uuid[])))`, sites, projects);
    lq.add(`entity_type = any(?::text[])`, [...SUPERVISOR_ENTITIES]);
  }
  const page = await lq.page(ctx.db, { page: q.page, pageSize: q.pageSize, sortable: {}, defaultSort: 'created_at' });
  for (const d of page.items as any[]) {
    d.url = await storage.signedUrl(d.storagePath, { fileName: d.fileName, ttlSeconds: 900 });
    delete d.storagePath;
  }
  return page;
}));

documentsRouter.get('/:id/url', both(async (ctx) => {
  const doc = await mustFind<any>(ctx.db, 'documents', ctx.params.id, 'Document');
  await assertDocAccess(ctx, doc);
  const download = ctx.req.query.download === '1';
  return { url: await storage.signedUrl(doc.storagePath, { fileName: doc.fileName, inline: !download, ttlSeconds: 300 }) };
}));

documentsRouter.get('/:id/versions', both(async (ctx) => {
  const doc = await mustFind<any>(ctx.db, 'documents', ctx.params.id, 'Document');
  await assertDocAccess(ctx, doc);
  return many(ctx.db, `with recursive chain as (
      select * from app.documents where id = $1
      union all select d.* from app.documents d join chain c on d.id = c.parent_document_id)
    select c.id, c.version, c.file_name, c.size_bytes, c.created_at, u.name as uploaded_by_name from chain c join app.users u on u.id = c.uploaded_by order by c.version desc`, [doc.id]);
}));

documentsRouter.post('/:id/version', upload.single('file'), route({ roles: ['COMPANY_OWNER'] })(async (ctx) => {
  const prev = await mustFind<any>(ctx.db, 'documents', ctx.params.id, 'Document', { lock: true });
  const f = ctx.req.file;
  if (!f) throw badRequest('No file uploaded');
  if (!prev.isLatest) throw badRequest('Upload new versions against the latest version');
  const [doc] = await storeDocuments(ctx, [f], { entityType: prev.entityType, entityId: prev.entityId, projectId: prev.projectId, siteId: prev.siteId, kind: prev.kind, title: prev.title, description: prev.description });
  await ctx.db.query('update app.documents set parent_document_id = $2, version = $3 where id = $1', [doc.id, prev.id, prev.version + 1]);
  await ctx.db.query('update app.documents set is_latest = false where id = $1', [prev.id]);
  return { ...doc, version: prev.version + 1 };
}));

documentsRouter.delete('/:id', both(async (ctx) => {
  const doc = await mustFind<any>(ctx.db, 'documents', ctx.params.id, 'Document');
  await assertDocAccess(ctx, doc);
  if (ctx.role === 'SITE_SUPERVISOR' && doc.uploadedBy !== ctx.userId) throw forbidden('You can only remove your own uploads');
  if (ctx.role === 'SITE_SUPERVISOR' && doc.entityId) throw forbidden('Attached documents cannot be removed after submission');
  await ctx.db.query('update app.documents set deleted_at = now() where id = $1', [doc.id]);
  await ctx.audit('DOCUMENT_DELETED', 'document', doc.id, { title: doc.title }, { projectId: doc.projectId, siteId: doc.siteId });
  return { ok: true };
}));
