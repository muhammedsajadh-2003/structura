import { Router } from 'express';
import { z } from 'zod';
import {
  consumptionSchema, dispatchReceiptSchema, dispatchSchema, listQuerySchema, materialRequestReviewSchema, materialSchema, openingStockSchema,
  stockAdjustmentSchema, stockTransferSchema, stockVerificationSchema, warehouseSchema,
} from '../../shared';
import { route } from '../../core/http';
import { masterCrud } from '../../core/crud';
import { ListQuery, insert, many, mustFind, one, update } from '../../core/sql';
import { badRequest, notFound } from '../../core/errors';
import {
  adjustStock, confirmDispatchReceipt, dispatchMaterials, openingStock, recordConsumption, reviewMaterialRequest, transferBetweenWarehouses, verifyStock,
} from '../../services/materials.service';

const owner = route({ roles: ['COMPANY_OWNER'] });
const advanced = route({ roles: ['COMPANY_OWNER'], feature: 'inventory' });

// ───────────── Material catalogue ─────────────
export const materialsRouter = Router();
materialsRouter.get('/:id/stock', owner(async (ctx) => {
  const m = await mustFind<any>(ctx.db, 'materials', ctx.params.id, 'Material');
  const balances = await many(ctx.db, `select w.id as warehouse_id, w.name as warehouse, w.type, s.name as site_name, b.quantity, b.value, b.last_received_at
      from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id left join app.project_sites s on s.id = w.site_id where b.material_id = $1 order by w.type, w.name`, [m.id]);
  const ledger = await many(ctx.db, `select t.*, w.name as warehouse, u.name as created_by_name from app.inventory_transactions t join app.warehouses w on w.id = t.warehouse_id
      left join app.users u on u.id = t.created_by where t.material_id = $1 order by t.created_at desc limit 200`, [m.id]);
  return { material: m, balances, ledger };
}));
masterCrud(materialsRouter, {
  table: 'materials', entity: 'material', label: 'Material', schema: materialSchema, codePrefix: 'MAT', defaultSort: 'name', defaultOrder: 'asc',
  listSql: `select m.*, s.name as preferred_supplier_name,
      coalesce((select sum(b.quantity) from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id and w.type <> 'TRANSIT' where b.material_id = m.id), 0) as stock_qty,
      coalesce((select sum(b.value) from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id and w.type <> 'TRANSIT' where b.material_id = m.id), 0) as stock_value
    from app.materials m left join app.suppliers s on s.id = m.preferred_supplier_id`,
  searchCols: ['name', 'code', 'category', 'hsn_code'], sortable: { name: 'name', code: 'code', category: 'category', stock: 'stock_qty', value: 'stock_value' },
  filters: (lq, q) => {
    if (q.category) lq.add('category = ?', q.category);
    if (q.lowStock === '1') lq.add('min_stock > 0 and stock_qty < min_stock');
    if (q.active === '1') lq.add('active');
  },
});

// ───────────── Warehouses ─────────────
export const warehousesRouter = Router();
warehousesRouter.get('/', owner(async (ctx) => many(ctx.db, `select w.*, p.name as project_name, s.name as site_name,
    coalesce((select sum(b.value) from app.stock_balances b where b.warehouse_id = w.id), 0) as stock_value,
    (select count(*) from app.stock_balances b where b.warehouse_id = w.id and b.quantity <> 0)::int as materials
  from app.warehouses w left join app.projects p on p.id = w.project_id left join app.project_sites s on s.id = w.site_id
  where w.company_id = $1 order by case w.type when 'COMPANY' then 0 when 'PROJECT' then 1 when 'SITE' then 2 else 3 end, w.name`, [ctx.companyId])));
warehousesRouter.post('/', advanced(async (ctx) => {
  const b = ctx.body(warehouseSchema);
  if (b.type === 'SITE') throw badRequest('Site storage is created automatically with each site');
  const w = await insert(ctx.db, 'warehouses', { ...b, companyId: ctx.companyId });
  await ctx.audit('WAREHOUSE_CREATED', 'warehouse', w.id, { name: b.name });
  return w;
}));
warehousesRouter.put('/:id', advanced(async (ctx) => {
  const b = ctx.body(z.object({ name: z.string().trim().min(2).max(120), address: z.string().max(500).optional().nullable(), active: z.boolean().default(true) }));
  return update(ctx.db, 'warehouses', ctx.params.id, b, { companyId: ctx.companyId });
}));

// ───────────── Stock & ledger ─────────────
export const inventoryRouter = Router();
inventoryRouter.get('/balances', owner(async (ctx) => {
  const q = ctx.query(z.object({ warehouseId: z.string().uuid().optional(), siteId: z.string().uuid().optional(), search: z.string().optional(), nonZero: z.coerce.boolean().default(true) }));
  const lq = new ListQuery(`select * from (select b.company_id, b.warehouse_id, b.material_id, b.quantity, b.value, b.last_txn_at, b.last_received_at,
      case when b.quantity > 0 then b.value / b.quantity else 0 end as avg_cost, m.name as material_name, m.code as material_code, m.unit, m.category, m.min_stock,
      w.name as warehouse_name, w.type as warehouse_type, w.site_id from app.stock_balances b join app.materials m on m.id = b.material_id join app.warehouses w on w.id = b.warehouse_id) x`)
    .add('company_id = ?', ctx.companyId)
    .addIf(q.warehouseId, 'warehouse_id = ?::uuid', q.warehouseId)
    .addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .search(q.search, ['material_name', 'material_code', 'warehouse_name']);
  if (q.nonZero) lq.add('quantity <> 0');
  return lq.all(ctx.db, 'warehouse_type, warehouse_name, material_name', 5000);
}));

inventoryRouter.get('/summary', owner(async (ctx) => one(ctx.db, `select
    coalesce(sum(b.value) filter (where w.type <> 'TRANSIT'), 0) as stock_value,
    coalesce(sum(b.value) filter (where w.type = 'TRANSIT'), 0) as in_transit_value,
    (select count(*) from app.materials where company_id = $1 and deleted_at is null and active)::int as materials,
    (select count(*) from (select m.id from app.materials m left join app.stock_balances b2 on b2.material_id = m.id left join app.warehouses w2 on w2.id = b2.warehouse_id and w2.type <> 'TRANSIT'
        where m.company_id = $1 and m.deleted_at is null and m.min_stock > 0 group by m.id, m.min_stock having coalesce(sum(case when w2.id is not null then b2.quantity end),0) < m.min_stock) q)::int as low_stock,
    (select coalesce(sum(value),0) from app.inventory_transactions where company_id = $1 and txn_type = 'CONSUMPTION' and txn_date >= date_trunc('month', now())) as consumed_this_month,
    (select coalesce(sum(value),0) from app.inventory_transactions where company_id = $1 and txn_type in ('WASTAGE','DAMAGE') and txn_date >= date_trunc('month', now())) as wastage_this_month
  from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id where b.company_id = $1`, [ctx.companyId])));

inventoryRouter.get('/ledger', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ materialId: z.string().optional(), warehouseId: z.string().optional(), type: z.string().optional() }));
  const lq = new ListQuery(`select * from (select t.*, m.name as material_name, m.code as material_code, m.unit, w.name as warehouse_name, p.name as project_name, s.name as site_name, u.name as created_by_name
      from app.inventory_transactions t join app.materials m on m.id = t.material_id join app.warehouses w on w.id = t.warehouse_id
      left join app.projects p on p.id = t.project_id left join app.project_sites s on s.id = t.site_id left join app.users u on u.id = t.created_by) x`)
    .add('company_id = ?', ctx.companyId)
    .search(q.search, ['txn_number', 'material_name', 'material_code', 'notes'])
    .addIf(q.materialId, 'material_id = ?::uuid', q.materialId)
    .addIf(q.warehouseId, 'warehouse_id = ?::uuid', q.warehouseId)
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId)
    .addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .addIf(q.type, 'txn_type = ?', q.type)
    .addIf(q.from, 'txn_date >= ?', q.from)
    .addIf(q.to, 'txn_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'txn_date', createdAt: 'created_at', value: 'value' }, defaultSort: 'created_at' });
}));

inventoryRouter.post('/opening', owner(async (ctx) => openingStock(ctx, ctx.body(openingStockSchema))));
inventoryRouter.post('/transfers', advanced(async (ctx) => transferBetweenWarehouses(ctx, ctx.body(stockTransferSchema))));
inventoryRouter.post('/adjustments', advanced(async (ctx) => adjustStock(ctx, ctx.body(stockAdjustmentSchema))));
inventoryRouter.get('/adjustments', owner(async (ctx) => many(ctx.db, `select a.*, m.name as material_name, m.unit, w.name as warehouse_name, u.name as created_by_name from app.stock_adjustments a
    join app.materials m on m.id = a.material_id join app.warehouses w on w.id = a.warehouse_id left join app.users u on u.id = a.created_by
    where a.company_id = $1 and a.reason <> 'Opening stock' order by a.created_at desc limit 300`, [ctx.companyId])));
inventoryRouter.post('/verifications', advanced(async (ctx) => verifyStock(ctx, ctx.body(stockVerificationSchema))));
inventoryRouter.get('/verifications', owner(async (ctx) => many(ctx.db, `select v.*, w.name as warehouse_name, u.name as created_by_name,
    (select count(*) from app.stock_verification_lines l where l.verification_id = v.id and l.difference <> 0)::int as differences,
    coalesce((select json_agg(json_build_object('material', m.name, 'unit', m.unit, 'systemQty', l.system_qty, 'physicalQty', l.physical_qty, 'difference', l.difference))
      from app.stock_verification_lines l join app.materials m on m.id = l.material_id where l.verification_id = v.id), '[]') as lines
    from app.stock_verifications v join app.warehouses w on w.id = v.warehouse_id left join app.users u on u.id = v.created_by where v.company_id = $1 order by v.created_at desc`, [ctx.companyId])));

// ───────────── Material requests (review, allocate, dispatch) ─────────────
export const materialRequestsRouter = Router();
const MR_LIST = `select * from (select r.*, p.name as project_name, s.name as site_name, u.name as requested_by_name,
    (select count(*) from app.material_request_items i where i.request_id = r.id)::int as items
  from app.material_requests r join app.projects p on p.id = r.project_id join app.project_sites s on s.id = r.site_id join app.users u on u.id = r.requested_by) x`;
materialRequestsRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(MR_LIST).add('company_id = ?', ctx.companyId)
    .search(q.search, ['request_number', 'project_name', 'site_name', 'requested_by_name'])
    .addIf(q.status, q.status === 'PENDING' ? `status in ('SUBMITTED','UNDER_REVIEW')` : 'status = ?', ...(q.status === 'PENDING' ? [] : [q.status]))
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId)
    .addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .add(`status <> 'DRAFT'`);
  return lq.page(ctx.db, { ...q, sortable: { createdAt: 'created_at', requiredDate: 'required_date', priority: 'priority' }, defaultSort: 'created_at' });
}));
materialRequestsRouter.get('/:id', owner(async (ctx) => {
  const r = await one<any>(ctx.db, `${MR_LIST} where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
  if (!r) throw notFound('Material request');
  const items = await many(ctx.db, `select i.*, m.name as material_name, m.code as material_code, m.unit, m.standard_rate,
      coalesce((select sum(b.quantity) from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id and w.type in ('COMPANY','PROJECT') where b.material_id = i.material_id), 0) as available_central,
      coalesce((select sum(b.quantity) from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id and w.site_id = $2 where b.material_id = i.material_id), 0) as available_at_site,
      coalesce((select json_agg(json_build_object('warehouseId', w.id, 'warehouse', w.name, 'quantity', b.quantity)) from app.stock_balances b join app.warehouses w on w.id = b.warehouse_id
        where b.material_id = i.material_id and w.type in ('COMPANY','PROJECT') and b.quantity > 0), '[]') as stock_by_warehouse
    from app.material_request_items i join app.materials m on m.id = i.material_id where i.request_id = $1 order by m.name`, [r.id, r.siteId]);
  const dispatches = await many(ctx.db, `select d.*, w.name as from_warehouse, coalesce((select json_agg(json_build_object('material', m.name, 'unit', m.unit, 'quantity', di.quantity, 'received', di.received_qty, 'damaged', di.damaged_qty, 'short', di.short_qty))
      from app.material_dispatch_items di join app.materials m on m.id = di.material_id where di.dispatch_id = d.id), '[]') as items
    from app.material_dispatches d join app.warehouses w on w.id = d.from_warehouse_id where d.request_id = $1 order by d.dispatched_at`, [r.id]);
  const purchaseOrders = await many(ctx.db, `select po.id, po.po_number, po.status, po.total, s.name as supplier_name from app.purchase_orders po join app.suppliers s on s.id = po.supplier_id where po.material_request_id = $1`, [r.id]);
  const history = await many(ctx.db, `select a.action, a.created_at, a.details, u.name as actor_name from app.audit_logs a left join app.users u on u.id = a.actor_id where a.entity = 'material_request' and a.entity_id = $1 order by a.created_at`, [r.id]);
  return { request: r, items, dispatches, purchaseOrders, history };
}));
materialRequestsRouter.post('/:id/review', owner(async (ctx) => reviewMaterialRequest(ctx, ctx.params.id, ctx.body(materialRequestReviewSchema.extend({ action: z.enum(['APPROVE', 'REJECT', 'REQUEST_MODIFICATION', 'MARK_UNDER_REVIEW']) })))));
materialRequestsRouter.post('/:id/dispatch', owner(async (ctx) => dispatchMaterials(ctx, ctx.params.id, ctx.body(dispatchSchema))));
materialRequestsRouter.post('/:id/close', owner(async (ctx) => {
  await ctx.db.query(`update app.material_requests set status = 'CLOSED' where id = $1 and company_id = $2 and status not in ('DRAFT','SUBMITTED','UNDER_REVIEW')`, [ctx.params.id, ctx.companyId]);
  await ctx.audit('MATERIAL_REQUEST_CLOSED', 'material_request', ctx.params.id);
  return { ok: true };
}));

export const dispatchesRouter = Router();
dispatchesRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select d.*, r.request_number, s.name as site_name, p.name as project_name, w.name as from_warehouse, u.name as dispatched_by_name
      from app.material_dispatches d left join app.material_requests r on r.id = d.request_id join app.project_sites s on s.id = d.site_id join app.projects p on p.id = d.project_id
      join app.warehouses w on w.id = d.from_warehouse_id join app.users u on u.id = d.dispatched_by) x`).add('company_id = ?', ctx.companyId)
    .search(q.search, ['dispatch_number', 'request_number', 'site_name']).addIf(q.status, 'status = ?', q.status).addIf(q.siteId, 'site_id = ?::uuid', q.siteId);
  return lq.page(ctx.db, { ...q, sortable: { dispatchedAt: 'dispatched_at' }, defaultSort: 'dispatched_at' });
}));
dispatchesRouter.post('/:id/receive', owner(async (ctx) => confirmDispatchReceipt(ctx, ctx.params.id, ctx.body(dispatchReceiptSchema))));

// ───────────── Consumption (owner can also record) ─────────────
export const consumptionRouter = Router();
consumptionRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select c.*, p.name as project_name, s.name as site_name, u.name as recorded_by_name, t.title as task_title,
      coalesce((select json_agg(json_build_object('material', m.name, 'unit', m.unit, 'quantity', i.quantity, 'wastage', i.wastage, 'value', i.value)) from app.material_consumption_items i
        join app.materials m on m.id = i.material_id where i.consumption_id = c.id), '[]') as items
    from app.material_consumption c join app.projects p on p.id = c.project_id join app.project_sites s on s.id = c.site_id join app.users u on u.id = c.recorded_by
    left join app.project_tasks t on t.id = c.task_id) x`).add('company_id = ?', ctx.companyId)
    .search(q.search, ['consumption_number', 'site_name', 'project_name', 'work_category'])
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .addIf(q.from, 'consumption_date >= ?', q.from).addIf(q.to, 'consumption_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'consumption_date', value: 'total_value' }, defaultSort: 'consumption_date' });
}));
consumptionRouter.post('/', owner(async (ctx) => recordConsumption(ctx, ctx.body(consumptionSchema))));
