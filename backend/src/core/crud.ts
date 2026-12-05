import type { Router } from 'express';
import type { ZodTypeAny } from 'zod';
import type { FeatureKey } from '../shared';
import { listQuerySchema } from '../shared';
import { route, type Ctx } from './http';
import { ListQuery, insert, mustFind, update } from './sql';
import { nextFreeCode } from './numbering';

interface MasterOpts {
  table: string;
  entity: string;
  label: string;
  schema: ZodTypeAny;
  /** SELECT … (aliased as x) used for listing; must expose company_id and deleted_at. */
  listSql: string;
  searchCols: string[];
  sortable: Record<string, string>;
  defaultSort?: string;
  defaultOrder?: 'asc' | 'desc';
  codePrefix?: string;
  feature?: FeatureKey;
  filters?: (lq: ListQuery, q: any) => void;
  beforeSave?: (ctx: Ctx, data: any, existing?: any) => Promise<any> | any;
  detail?: (ctx: Ctx, row: any) => Promise<any>;
}

/** Standard list/get/create/update/soft-delete endpoints for company master records. */
export function masterCrud(router: Router, o: MasterOpts) {
  const owner = route({ roles: ['COMPANY_OWNER'], feature: o.feature });

  router.get('/', owner(async (ctx) => {
    const q = ctx.query(listQuerySchema);
    const lq = new ListQuery(`select * from (${o.listSql}) x`).add('company_id = ?', ctx.companyId).add('deleted_at is null').search(q.search, o.searchCols);
    o.filters?.(lq, ctx.req.query);
    if (ctx.req.query.all === '1') return { items: await lq.all(ctx.db, `${o.defaultSort ?? 'name'} ${o.defaultOrder ?? 'asc'}`, 2000) };
    return lq.page(ctx.db, { ...q, order: q.sort ? q.order : (o.defaultOrder ?? q.order), sortable: o.sortable, defaultSort: o.defaultSort ?? 'created_at' });
  }));

  router.get('/:id', owner(async (ctx) => {
    const row = await mustFind(ctx.db, o.table, ctx.params.id, o.label);
    return o.detail ? o.detail(ctx, row) : row;
  }));

  router.post('/', owner(async (ctx) => {
    let data = ctx.body(o.schema) as Record<string, any>;
    if (o.beforeSave) data = await o.beforeSave(ctx, data);
    if (o.codePrefix && !data.code) data.code = await nextFreeCode(ctx.db, ctx.companyId, o.table, o.codePrefix, o.codePrefix);
    const row = await insert(ctx.db, o.table, { ...data, companyId: ctx.companyId, createdBy: ctx.userId });
    await ctx.audit(`${o.entity.toUpperCase()}_CREATED`, o.entity, row.id, { name: data.name });
    return row;
  }));

  router.put('/:id', owner(async (ctx) => {
    const existing = await mustFind(ctx.db, o.table, ctx.params.id, o.label, { lock: true });
    let data = ctx.body(o.schema) as Record<string, any>;
    if (o.beforeSave) data = await o.beforeSave(ctx, data, existing);
    if (o.codePrefix && !data.code) delete data.code;
    const row = await update(ctx.db, o.table, ctx.params.id, { ...data, updatedBy: ctx.userId }, { companyId: ctx.companyId });
    await ctx.audit(`${o.entity.toUpperCase()}_UPDATED`, o.entity, row.id, { name: data.name });
    return row;
  }));

  router.delete('/:id', owner(async (ctx) => {
    await mustFind(ctx.db, o.table, ctx.params.id, o.label);
    await ctx.db.query(`update app.${o.table} set deleted_at = now() where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
    await ctx.audit(`${o.entity.toUpperCase()}_ARCHIVED`, o.entity, ctx.params.id);
    return { ok: true };
  }));
}
