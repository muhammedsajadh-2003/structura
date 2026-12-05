import { Router } from 'express';
import { z } from 'zod';
import { grnSchema, listQuerySchema, purchaseOrderSchema, quotationSchema, reversalSchema, supplierInvoiceSchema, supplierPaymentSchema, supplierSchema } from '../../shared';
import { route } from '../../core/http';
import { masterCrud } from '../../core/crud';
import { ListQuery, many, mustFind, one } from '../../core/sql';
import { notFound } from '../../core/errors';
import {
  cancelSupplierInvoice, createGrn, createPurchaseOrder, createQuotation, createSupplierInvoice, paySupplier, poWithItems, reverseSupplierPayment, transitionPO,
} from '../../services/procurement.service';

const owner = route({ roles: ['COMPANY_OWNER'] });
const purchasing = route({ roles: ['COMPANY_OWNER'], feature: 'purchases' });

// ───────────── Suppliers ─────────────
export const suppliersRouter = Router();
suppliersRouter.get('/:id/ledger', owner(async (ctx) => {
  const supplier = await mustFind<any>(ctx.db, 'suppliers', ctx.params.id, 'Supplier');
  const lines = await many<any>(ctx.db, `select l.entry_date, e.entry_number, e.description, e.source_type, l.debit, l.credit from app.journal_entry_lines l
      join app.journal_entries e on e.id = l.entry_id join app.chart_of_accounts a on a.id = l.account_id
     where l.company_id = $1 and l.party_type = 'SUPPLIER' and l.party_id = $2 and a.system_key = 'AP' order by l.entry_date, e.created_at`, [ctx.companyId, supplier.id]);
  let bal = 0;
  return { supplier, lines: lines.map((l) => ({ ...l, balance: (bal = Math.round((bal + Number(l.credit) - Number(l.debit)) * 100) / 100) })) };
}));
masterCrud(suppliersRouter, {
  table: 'suppliers', entity: 'supplier', label: 'Supplier', schema: supplierSchema, codePrefix: 'SUP', defaultSort: 'name', defaultOrder: 'asc',
  listSql: `select s.*, coalesce((select sum(i.total - i.paid_amount) from app.supplier_invoices i where i.supplier_id = s.id and i.status in ('UNPAID','PARTIALLY_PAID')), 0) as outstanding,
      coalesce((select sum(i.total) from app.supplier_invoices i where i.supplier_id = s.id and i.status <> 'CANCELLED'), 0) as total_billed,
      (select count(*) from app.purchase_orders po where po.supplier_id = s.id)::int as purchase_orders,
      (select count(*) from app.supplier_invoices i where i.supplier_id = s.id and i.status in ('UNPAID','PARTIALLY_PAID') and i.due_date < current_date)::int as overdue_invoices
    from app.suppliers s`,
  searchCols: ['name', 'code', 'contact_person', 'phone', 'gstin', 'category'], sortable: { name: 'name', outstanding: 'outstanding', billed: 'total_billed' },
  detail: async (ctx, s) => ({
    ...s,
    purchaseOrders: await many(ctx.db, `select po.id, po.po_number, po.order_date, po.total, po.status, p.name as project_name from app.purchase_orders po left join app.projects p on p.id = po.project_id where po.supplier_id = $1 order by po.order_date desc`, [s.id]),
    invoices: await many(ctx.db, `select * from app.supplier_invoices where supplier_id = $1 order by invoice_date desc`, [s.id]),
    payments: await many(ctx.db, `select sp.*, si.invoice_number from app.supplier_payments sp join app.supplier_invoices si on si.id = sp.supplier_invoice_id where sp.supplier_id = $1 order by sp.payment_date desc`, [s.id]),
  }),
});

// ───────────── Quotations ─────────────
export const quotationsRouter = Router();
quotationsRouter.get('/', purchasing(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select q.*, s.name as supplier_name, p.name as project_name,
      coalesce((select json_agg(json_build_object('materialId', i.material_id, 'material', m.name, 'unit', m.unit, 'quantity', i.quantity, 'unitRate', i.unit_rate, 'discountPct', i.discount_pct, 'gstPct', i.gst_pct, 'total', i.total))
        from app.supplier_quotation_items i join app.materials m on m.id = i.material_id where i.quotation_id = q.id), '[]') as items
    from app.supplier_quotations q join app.suppliers s on s.id = q.supplier_id left join app.projects p on p.id = q.project_id) x`).add('company_id = ?', ctx.companyId)
    .search(q.search, ['quotation_number', 'supplier_name', 'reference']).addIf(q.status, 'status = ?', q.status).addIf(q.projectId, 'project_id = ?::uuid', q.projectId);
  return lq.page(ctx.db, { ...q, sortable: { date: 'quote_date', total: 'total' }, defaultSort: 'quote_date' });
}));
/** Side-by-side comparison of all quotations containing the given materials. */
quotationsRouter.get('/compare', purchasing(async (ctx) => {
  const { materialIds, projectId } = ctx.query(z.object({ materialIds: z.string().optional(), projectId: z.string().uuid().optional() }));
  const ids = materialIds ? materialIds.split(',').filter(Boolean) : null;
  return many(ctx.db, `select i.material_id, m.name as material, m.unit, q.id as quotation_id, q.quotation_number, q.quote_date, q.valid_until, q.delivery_days, q.transport_cost, q.status,
      s.id as supplier_id, s.name as supplier, i.quantity, i.unit_rate, i.discount_pct, i.gst_pct, i.amount, i.tax_amount, i.total,
      round(i.unit_rate * (1 - i.discount_pct / 100), 2) as net_rate,
      rank() over (partition by i.material_id order by i.unit_rate * (1 - i.discount_pct / 100) * (1 + i.gst_pct / 100)) as price_rank
    from app.supplier_quotation_items i join app.supplier_quotations q on q.id = i.quotation_id join app.suppliers s on s.id = q.supplier_id join app.materials m on m.id = i.material_id
    where i.company_id = $1 and q.status <> 'REJECTED' ${ids ? 'and i.material_id = any($2::uuid[])' : ''} ${projectId ? `and q.project_id = $${ids ? 3 : 2}` : ''}
    order by m.name, price_rank`, [ctx.companyId, ...(ids ? [ids] : []), ...(projectId ? [projectId] : [])]);
}));
quotationsRouter.post('/', purchasing(async (ctx) => createQuotation(ctx, ctx.body(quotationSchema))));
quotationsRouter.patch('/:id/status', purchasing(async (ctx) => {
  const { status } = ctx.body(z.object({ status: z.enum(['RECEIVED', 'SELECTED', 'REJECTED']) }));
  await ctx.db.query('update app.supplier_quotations set status = $2 where id = $1 and company_id = $3', [ctx.params.id, status, ctx.companyId]);
  await ctx.audit('QUOTATION_STATUS_CHANGED', 'supplier_quotation', ctx.params.id, { status });
  return { ok: true };
}));

// ───────────── Purchase orders ─────────────
export const purchaseOrdersRouter = Router();
purchaseOrdersRouter.get('/', purchasing(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ supplierId: z.string().optional() }));
  const lq = new ListQuery(`select * from (select po.*, s.name as supplier_name, p.name as project_name, ps.name as site_name, w.name as warehouse_name,
      (select coalesce(sum(i.accepted_qty * i.net_rate), 0) from app.purchase_order_items i where i.po_id = po.id) as received_value
    from app.purchase_orders po join app.suppliers s on s.id = po.supplier_id left join app.projects p on p.id = po.project_id
    left join app.project_sites ps on ps.id = po.site_id join app.warehouses w on w.id = po.delivery_warehouse_id) x`).add('company_id = ?', ctx.companyId)
    .search(q.search, ['po_number', 'supplier_name', 'project_name'])
    .addIf(q.status, q.status === 'OPEN' ? `status in ('APPROVED','ISSUED','PARTIALLY_RECEIVED')` : 'status = ?', ...(q.status === 'OPEN' ? [] : [q.status]))
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.supplierId, 'supplier_id = ?::uuid', q.supplierId)
    .addIf(q.from, 'order_date >= ?', q.from).addIf(q.to, 'order_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'order_date', total: 'total', status: 'status', createdAt: 'created_at' }, defaultSort: 'created_at' });
}));
purchaseOrdersRouter.get('/:id', purchasing(async (ctx) => poWithItems(ctx, ctx.params.id)));
purchaseOrdersRouter.post('/', purchasing(async (ctx) => createPurchaseOrder(ctx, ctx.body(purchaseOrderSchema))));
purchaseOrdersRouter.post('/:id/:action(approve|issue|cancel|close)', purchasing(async (ctx) => {
  const { reason } = ctx.body(z.object({ reason: z.string().max(500).optional().nullable() }).default({}));
  return transitionPO(ctx, ctx.params.id, ctx.params.action.toUpperCase() as any, reason);
}));

// ───────────── Goods received ─────────────
export const grnRouter = Router();
grnRouter.get('/', purchasing(async (ctx) => {
  const q = ctx.query(listQuerySchema);
  const lq = new ListQuery(`select * from (select g.*, po.po_number, s.name as supplier_name, w.name as warehouse_name, u.name as received_by_name, po.project_id,
      coalesce((select json_agg(json_build_object('material', m.name, 'unit', m.unit, 'received', gi.received_qty, 'accepted', gi.accepted_qty, 'damaged', gi.damaged_qty, 'short', gi.short_qty, 'value', gi.value, 'remarks', gi.quality_remarks))
        from app.grn_items gi join app.materials m on m.id = gi.material_id where gi.grn_id = g.id), '[]') as items
    from app.goods_received_notes g join app.purchase_orders po on po.id = g.po_id join app.suppliers s on s.id = g.supplier_id
    join app.warehouses w on w.id = g.warehouse_id join app.users u on u.id = g.received_by) x`).add('company_id = ?', ctx.companyId)
    .search(q.search, ['grn_number', 'po_number', 'supplier_name']).addIf(q.from, 'received_date >= ?', q.from).addIf(q.to, 'received_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'received_date', value: 'accepted_value' }, defaultSort: 'created_at' });
}));
grnRouter.post('/', purchasing(async (ctx) => createGrn(ctx, ctx.body(grnSchema))));

// ───────────── Supplier invoices & payments ─────────────
export const supplierInvoicesRouter = Router();
supplierInvoicesRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ supplierId: z.string().optional(), overdue: z.string().optional() }));
  const lq = new ListQuery(`select * from (select i.*, s.name as supplier_name, po.po_number, p.name as project_name,
      (i.total - i.paid_amount) as outstanding, (i.status in ('UNPAID','PARTIALLY_PAID') and i.due_date < current_date) as is_overdue
    from app.supplier_invoices i join app.suppliers s on s.id = i.supplier_id left join app.purchase_orders po on po.id = i.po_id left join app.projects p on p.id = i.project_id) x`)
    .add('company_id = ?', ctx.companyId)
    .search(q.search, ['invoice_number', 'internal_number', 'supplier_name', 'po_number'])
    .addIf(q.status, q.status === 'OPEN' ? `status in ('UNPAID','PARTIALLY_PAID')` : 'status = ?', ...(q.status === 'OPEN' ? [] : [q.status]))
    .addIf(q.supplierId, 'supplier_id = ?::uuid', q.supplierId).addIf(q.projectId, 'project_id = ?::uuid', q.projectId);
  if (q.overdue === '1') lq.add('is_overdue');
  return lq.page(ctx.db, { ...q, sortable: { date: 'invoice_date', due: 'due_date', total: 'total', outstanding: 'outstanding' }, defaultSort: 'invoice_date' });
}));
supplierInvoicesRouter.get('/:id', owner(async (ctx) => {
  const inv = await one<any>(ctx.db, `select i.*, s.name as supplier_name, po.po_number from app.supplier_invoices i join app.suppliers s on s.id = i.supplier_id left join app.purchase_orders po on po.id = i.po_id where i.id = $1 and i.company_id = $2`, [ctx.params.id, ctx.companyId]);
  if (!inv) throw notFound('Supplier invoice');
  const payments = await many(ctx.db, `select sp.*, fa.name as account_name from app.supplier_payments sp join app.financial_accounts fa on fa.id = sp.financial_account_id where sp.supplier_invoice_id = $1 order by sp.payment_date`, [inv.id]);
  return { invoice: inv, payments };
}));
supplierInvoicesRouter.post('/', owner(async (ctx) => createSupplierInvoice(ctx, ctx.body(supplierInvoiceSchema))));
supplierInvoicesRouter.post('/:id/cancel', owner(async (ctx) => { await cancelSupplierInvoice(ctx, ctx.params.id, ctx.body(reversalSchema).reason); return { ok: true }; }));

export const supplierPaymentsRouter = Router();
supplierPaymentsRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ supplierId: z.string().optional() }));
  const lq = new ListQuery(`select * from (select sp.*, s.name as supplier_name, si.invoice_number, fa.name as account_name from app.supplier_payments sp
      join app.suppliers s on s.id = sp.supplier_id join app.supplier_invoices si on si.id = sp.supplier_invoice_id join app.financial_accounts fa on fa.id = sp.financial_account_id) x`)
    .add('company_id = ?', ctx.companyId).search(q.search, ['payment_number', 'supplier_name', 'invoice_number', 'reference'])
    .addIf(q.supplierId, 'supplier_id = ?::uuid', q.supplierId).addIf(q.status, 'status = ?', q.status)
    .addIf(q.from, 'payment_date >= ?', q.from).addIf(q.to, 'payment_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'payment_date', amount: 'amount' }, defaultSort: 'created_at' });
}));
supplierPaymentsRouter.post('/', owner(async (ctx) => paySupplier(ctx, ctx.body(supplierPaymentSchema))));
supplierPaymentsRouter.post('/:id/reverse', owner(async (ctx) => { await reverseSupplierPayment(ctx, ctx.params.id, ctx.body(reversalSchema).reason); return { ok: true }; }));
