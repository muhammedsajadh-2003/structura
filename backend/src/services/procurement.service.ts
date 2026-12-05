import type { Ctx } from '../core/http';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { nextNumber } from '../core/numbering';
import { insert, many, mustFind, one } from '../core/sql';
import { round2, round3, sum2 } from '../core/money';
import { moveStock, siteWarehouse } from './inventory.service';
import { cashLine, costKey, postJournal, reverseJournal } from './ledger.service';
import { refreshRequestReceipt } from './materials.service';

const today = () => new Date().toISOString().slice(0, 10);
const iso = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

interface LineIn { materialId: string; quantity: number; unitRate: number; discountPct: number; gstPct: number }
function priceLines(items: LineIn[]) {
  return items.map((i) => {
    const gross = round2(i.quantity * i.unitRate);
    const netRate = Math.round(i.unitRate * (1 - i.discountPct / 100) * 10000) / 10000;
    const amount = round2(i.quantity * netRate);
    const tax = round2((amount * i.gstPct) / 100);
    return { ...i, gross, netRate, amount, tax, total: round2(amount + tax) };
  });
}

// ───────────── Quotations ─────────────
export async function createQuotation(ctx: Ctx, input: { supplierId: string; projectId?: string | null; reference?: string | null; quoteDate: Date; validUntil?: Date | null; transportCost: number; deliveryDays?: number | null; notes?: string | null; items: LineIn[] }) {
  await mustFind(ctx.db, 'suppliers', input.supplierId, 'Supplier');
  if (input.projectId) await mustFind(ctx.db, 'projects', input.projectId, 'Project');
  const lines = priceLines(input.items);
  const subtotal = sum2(lines.map((l) => l.gross));
  const net = sum2(lines.map((l) => l.amount));
  const tax = sum2(lines.map((l) => l.tax));
  const q = await insert(ctx.db, 'supplier_quotations', {
    companyId: ctx.companyId, quotationNumber: await nextNumber(ctx.db, ctx.companyId, 'QTN', 'QTN'), supplierId: input.supplierId, projectId: input.projectId,
    reference: input.reference, quoteDate: input.quoteDate, validUntil: input.validUntil, transportCost: input.transportCost, deliveryDays: input.deliveryDays,
    subtotal, discountTotal: round2(subtotal - net), taxTotal: tax, total: round2(net + tax + input.transportCost), notes: input.notes, createdBy: ctx.userId,
  });
  for (const l of lines) {
    await insert(ctx.db, 'supplier_quotation_items', { companyId: ctx.companyId, quotationId: q.id, materialId: l.materialId, quantity: l.quantity, unitRate: l.unitRate, discountPct: l.discountPct, gstPct: l.gstPct, amount: l.amount, taxAmount: l.tax, total: l.total });
  }
  await ctx.audit('QUOTATION_RECORDED', 'supplier_quotation', q.id, { total: q.total });
  return q;
}

// ───────────── Purchase orders ─────────────
export async function createPurchaseOrder(ctx: Ctx, input: { supplierId: string; projectId?: string | null; siteId?: string | null; deliveryWarehouseId: string; quotationId?: string | null; materialRequestId?: string | null; orderDate: Date; expectedDelivery?: Date | null; transportCost: number; terms?: string | null; notes?: string | null; items: LineIn[] }) {
  const supplier = await mustFind<any>(ctx.db, 'suppliers', input.supplierId, 'Supplier');
  if (!supplier.active) throw badRequest('Supplier is inactive');
  let projectId = input.projectId ?? null;
  if (input.siteId) {
    const site = await mustFind<any>(ctx.db, 'project_sites', input.siteId, 'Site');
    if (projectId && projectId !== site.projectId) throw badRequest('Site does not belong to the selected project');
    projectId = site.projectId;
  }
  const wh = await mustFind<any>(ctx.db, 'warehouses', input.deliveryWarehouseId, 'Delivery warehouse');
  if (wh.type === 'TRANSIT') throw badRequest('Cannot deliver to transit');
  if (input.materialRequestId) {
    const mr = await mustFind<any>(ctx.db, 'material_requests', input.materialRequestId, 'Material request');
    if (!['APPROVED', 'PARTIALLY_APPROVED', 'PROCESSING'].includes(mr.status)) throw badRequest('Material request is not approved');
    projectId = mr.projectId;
  }
  const lines = priceLines(input.items);
  const subtotal = sum2(lines.map((l) => l.gross));
  const net = sum2(lines.map((l) => l.amount));
  const tax = sum2(lines.map((l) => l.tax));
  const po = await insert(ctx.db, 'purchase_orders', {
    companyId: ctx.companyId, poNumber: await nextNumber(ctx.db, ctx.companyId, 'PO', (await ctx.settings()).poPrefix), supplierId: supplier.id, projectId, siteId: input.siteId ?? wh.siteId ?? null,
    deliveryWarehouseId: wh.id, quotationId: input.quotationId, materialRequestId: input.materialRequestId, orderDate: input.orderDate, expectedDelivery: input.expectedDelivery,
    transportCost: input.transportCost, subtotal, discountTotal: round2(subtotal - net), taxTotal: tax, total: round2(net + tax + input.transportCost), terms: input.terms, notes: input.notes, createdBy: ctx.userId,
  });
  for (const l of lines) {
    await insert(ctx.db, 'purchase_order_items', { companyId: ctx.companyId, poId: po.id, materialId: l.materialId, quantity: l.quantity, unitRate: l.unitRate, discountPct: l.discountPct, gstPct: l.gstPct, netRate: l.netRate, amount: l.amount, taxAmount: l.tax, total: l.total });
  }
  if (input.quotationId) await ctx.db.query(`update app.supplier_quotations set status = 'SELECTED' where id = $1`, [input.quotationId]);
  if (input.materialRequestId) {
    await ctx.db.query(`update app.material_requests set status = 'PROCESSING' where id = $1 and status in ('APPROVED','PARTIALLY_APPROVED')`, [input.materialRequestId]);
    for (const l of lines) await ctx.db.query('update app.material_request_items set ordered_qty = ordered_qty + $3 where request_id = $1 and material_id = $2', [input.materialRequestId, l.materialId, l.quantity]);
  }
  await ctx.audit('PO_CREATED', 'purchase_order', po.id, { total: po.total }, { projectId });
  return po;
}

export async function transitionPO(ctx: Ctx, id: string, action: 'APPROVE' | 'ISSUE' | 'CANCEL' | 'CLOSE', reason?: string | null) {
  const po = await mustFind<any>(ctx.db, 'purchase_orders', id, 'Purchase order', { lock: true });
  const map: Record<string, [string[], string]> = {
    APPROVE: [['DRAFT'], 'APPROVED'], ISSUE: [['APPROVED'], 'ISSUED'], CANCEL: [['DRAFT', 'APPROVED', 'ISSUED'], 'CANCELLED'], CLOSE: [['PARTIALLY_RECEIVED', 'RECEIVED'], 'CLOSED'],
  };
  const [from, to] = map[action];
  if (!from.includes(po.status)) throw conflict(`Cannot ${action.toLowerCase()} a ${po.status.toLowerCase().replace('_', ' ')} purchase order`);
  if (action === 'CANCEL') {
    const grn = await one(ctx.db, 'select 1 from app.goods_received_notes where po_id = $1 limit 1', [id]);
    if (grn) throw conflict('Purchase orders with goods received cannot be cancelled — close them instead');
  }
  await ctx.db.query(
    `update app.purchase_orders set status = $2, approved_by = case when $2 = 'APPROVED' then $3::uuid else approved_by end,
       approved_at = case when $2 = 'APPROVED' then now() else approved_at end, issued_at = case when $2 = 'ISSUED' then now() else issued_at end,
       notes = case when $4::text is not null then concat_ws(E'\\n', notes, $4::text) else notes end where id = $1`,
    [id, to, ctx.userId, reason ?? null],
  );
  await ctx.audit(`PO_${action}`, 'purchase_order', id, { reason }, { projectId: po.projectId });
  return { status: to };
}

// ───────────── Goods received notes ─────────────
export async function createGrn(ctx: Ctx, input: { purchaseOrderId: string; receivedDate: Date; remarks?: string | null; items: { poItemId: string; receivedQty: number; acceptedQty: number; damagedQty: number; qualityRemarks?: string | null }[] }) {
  const clientRef = (ctx.req.headers['idempotency-key'] as string | undefined)?.slice(0, 100) || null;
  if (clientRef) {
    const ex = await one(ctx.db, 'select * from app.goods_received_notes where company_id = $1 and client_ref = $2', [ctx.companyId, clientRef]);
    if (ex) return ex;
  }
  const po = await mustFind<any>(ctx.db, 'purchase_orders', input.purchaseOrderId, 'Purchase order', { lock: true });
  if (!['APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status)) throw conflict('Goods can only be received against approved/issued purchase orders');
  const wh = await mustFind<any>(ctx.db, 'warehouses', po.deliveryWarehouseId, 'Warehouse');
  if (ctx.role === 'SITE_SUPERVISOR') {
    if (!wh.siteId) throw forbidden('This purchase order is not delivered to a site');
    await ctx.assertSite(wh.siteId);
  }
  const grn = await insert(ctx.db, 'goods_received_notes', {
    companyId: ctx.companyId, grnNumber: await nextNumber(ctx.db, ctx.companyId, 'GRN', 'GRN'), poId: po.id, supplierId: po.supplierId, warehouseId: wh.id,
    receivedDate: input.receivedDate, remarks: input.remarks, receivedBy: ctx.userId, clientRef,
  });
  let value = 0;
  for (const it of input.items) {
    if (it.receivedQty <= 0 && it.acceptedQty <= 0) continue;
    const pi = await one<any>(ctx.db, 'select * from app.purchase_order_items where id = $1 and po_id = $2 for update', [it.poItemId, po.id]);
    if (!pi) throw notFound('PO item');
    if (it.acceptedQty + it.damagedQty > it.receivedQty + 1e-9) throw badRequest('Accepted + damaged cannot exceed received quantity');
    const remaining = round3(Number(pi.quantity) - Number(pi.acceptedQty));
    if (it.acceptedQty > remaining + 1e-9) throw badRequest(`Accepted quantity exceeds remaining ordered quantity (${remaining})`);
    const short = Math.max(0, round3(remaining - it.receivedQty));
    const lineValue = round2(it.acceptedQty * Number(pi.netRate));
    if (it.acceptedQty > 0) {
      // Only accepted quantities enter usable stock.
      await moveStock(ctx.db, { companyId: ctx.companyId, userId: ctx.userId, materialId: pi.materialId, warehouseId: wh.id, type: 'PURCHASE_RECEIPT', quantity: it.acceptedQty,
        unitCost: Number(pi.netRate), projectId: po.projectId, siteId: wh.siteId, referenceType: 'GRN', referenceId: grn.id, date: input.receivedDate, notes: `${grn.grnNumber} / ${po.poNumber}` });
    }
    value += lineValue;
    await insert(ctx.db, 'grn_items', { companyId: ctx.companyId, grnId: grn.id, poItemId: pi.id, materialId: pi.materialId, receivedQty: it.receivedQty, acceptedQty: it.acceptedQty, damagedQty: it.damagedQty, shortQty: short, unitCost: pi.netRate, value: lineValue, qualityRemarks: it.qualityRemarks });
    await ctx.db.query('update app.purchase_order_items set received_qty = received_qty + $2, accepted_qty = accepted_qty + $3 where id = $1', [pi.id, it.receivedQty, it.acceptedQty]);
    if (po.materialRequestId && wh.siteId) {
      await ctx.db.query('update app.material_request_items set received_qty = received_qty + $3 where request_id = $1 and material_id = $2', [po.materialRequestId, pi.materialId, it.acceptedQty]);
    }
  }
  value = round2(value);
  await ctx.db.query('update app.goods_received_notes set accepted_value = $2 where id = $1', [grn.id, value]);
  if (value > 0) {
    await postJournal(ctx.db, ctx.companyId, ctx.userId, {
      date: input.receivedDate, description: `Goods received ${grn.grnNumber} against ${po.poNumber}`, sourceType: 'GRN', sourceId: grn.id,
      lines: [{ key: 'INVENTORY', debit: value }, { key: 'GRNI', credit: value, partyType: 'SUPPLIER', partyId: po.supplierId }],
    });
  }
  const open = await one<any>(ctx.db, 'select count(*)::int as n from app.purchase_order_items where po_id = $1 and accepted_qty < quantity', [po.id]);
  await ctx.db.query('update app.purchase_orders set status = $2 where id = $1', [po.id, open.n ? 'PARTIALLY_RECEIVED' : 'RECEIVED']);
  if (po.materialRequestId) await refreshRequestReceipt(ctx, po.materialRequestId);
  await ctx.audit('GRN_RECORDED', 'goods_received_note', grn.id, { po: po.poNumber, value }, { projectId: po.projectId, siteId: wh.siteId });
  return { ...grn, acceptedValue: value };
}

// ───────────── Supplier invoices & payments ─────────────
export async function createSupplierInvoice(ctx: Ctx, input: { supplierId: string; invoiceNumber: string; invoiceDate: Date; dueDate?: Date | null; purchaseOrderId?: string | null; projectId?: string | null; siteId?: string | null; costCategory: string; subtotal: number; taxAmount: number; notes?: string | null }) {
  const supplier = await mustFind<any>(ctx.db, 'suppliers', input.supplierId, 'Supplier');
  let projectId = input.projectId ?? null;
  let siteId = input.siteId ?? null;
  let grniPortion = 0;
  let po: any = null;
  if (input.purchaseOrderId) {
    po = await mustFind<any>(ctx.db, 'purchase_orders', input.purchaseOrderId, 'Purchase order', { lock: true });
    if (po.supplierId !== supplier.id) throw badRequest('Purchase order belongs to a different supplier');
    if (po.status === 'CANCELLED' || po.status === 'DRAFT') throw badRequest('Purchase order is not active');
    projectId = po.projectId;
    siteId = po.siteId;
    const goods = Number((await one<any>(ctx.db, 'select coalesce(sum(amount),0) as v from app.purchase_order_items where po_id = $1', [po.id])).v);
    const cleared = Number((await one<any>(ctx.db, `select coalesce(sum(grni_cleared),0) as v from app.supplier_invoices where po_id = $1 and status <> 'CANCELLED'`, [po.id])).v);
    grniPortion = round2(Math.max(0, Math.min(input.subtotal, goods - cleared)));
  } else if (siteId) {
    const s = await mustFind<any>(ctx.db, 'project_sites', siteId, 'Site');
    projectId = s.projectId;
  }
  const total = round2(input.subtotal + input.taxAmount);
  const due = input.dueDate ?? new Date(new Date(input.invoiceDate).getTime() + supplier.paymentTermsDays * 86_400_000);
  const inv = await insert(ctx.db, 'supplier_invoices', {
    companyId: ctx.companyId, internalNumber: await nextNumber(ctx.db, ctx.companyId, 'SINV', 'SINV'), supplierId: supplier.id, invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDate, dueDate: due, poId: po?.id ?? null, projectId, siteId, costCategory: input.costCategory, subtotal: input.subtotal,
    taxAmount: input.taxAmount, total, grniCleared: grniPortion, notes: input.notes, createdBy: ctx.userId,
  });
  const rest = round2(input.subtotal - grniPortion);
  const restKey = po ? 'COST_TRANSPORT' : costKey(input.costCategory);
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: input.invoiceDate, description: `Supplier invoice ${input.invoiceNumber} — ${supplier.name}`, sourceType: 'SUPPLIER_INVOICE', sourceId: inv.id,
    lines: [
      { key: 'GRNI', debit: grniPortion, partyType: 'SUPPLIER', partyId: supplier.id, memo: po ? `Matched to ${po.poNumber}` : null },
      { key: restKey, debit: rest, projectId, siteId, costCategory: restKey.slice(5), memo: po ? 'Freight / price difference' : null },
      { key: 'GST_INPUT', debit: input.taxAmount },
      { key: 'AP', credit: total, partyType: 'SUPPLIER', partyId: supplier.id },
    ],
  });
  await ctx.db.query('update app.supplier_invoices set journal_entry_id = $2 where id = $1', [inv.id, je?.id ?? null]);
  await ctx.audit('SUPPLIER_INVOICE_RECORDED', 'supplier_invoice', inv.id, { total }, { projectId });
  return inv;
}

export async function cancelSupplierInvoice(ctx: Ctx, id: string, reason: string) {
  const inv = await mustFind<any>(ctx.db, 'supplier_invoices', id, 'Supplier invoice', { lock: true });
  if (inv.status === 'CANCELLED') throw conflict('Already cancelled');
  if (Number(inv.paidAmount) > 0) throw conflict('Reverse the payments before cancelling this invoice');
  await reverseJournal(ctx.db, ctx.companyId, ctx.userId, inv.journalEntryId, reason);
  await ctx.db.query(`update app.supplier_invoices set status = 'CANCELLED', notes = concat_ws(E'\\n', notes, $2::text) where id = $1`, [id, `Cancelled: ${reason}`]);
  await ctx.audit('SUPPLIER_INVOICE_CANCELLED', 'supplier_invoice', id, { reason });
}

export async function paySupplier(ctx: Ctx, input: { supplierInvoiceId: string; financialAccountId: string; amount: number; date: Date; method: string; reference?: string | null; notes?: string | null }) {
  const inv = await mustFind<any>(ctx.db, 'supplier_invoices', input.supplierInvoiceId, 'Supplier invoice', { lock: true });
  if (!['UNPAID', 'PARTIALLY_PAID'].includes(inv.status)) throw conflict('Invoice is not payable');
  const outstanding = round2(Number(inv.total) - Number(inv.paidAmount));
  if (input.amount > outstanding + 1e-9) throw badRequest(`Payment exceeds outstanding amount (${outstanding})`);
  const pay = await insert(ctx.db, 'supplier_payments', {
    companyId: ctx.companyId, paymentNumber: await nextNumber(ctx.db, ctx.companyId, 'SPAY', (await ctx.settings()).paymentPrefix), supplierId: inv.supplierId, supplierInvoiceId: inv.id,
    financialAccountId: input.financialAccountId, amount: input.amount, paymentDate: input.date, method: input.method, reference: input.reference, notes: input.notes, createdBy: ctx.userId,
  });
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: input.date, description: `Supplier payment ${pay.paymentNumber} for ${inv.invoiceNumber}`, sourceType: 'SUPPLIER_PAYMENT', sourceId: pay.id,
    lines: [
      { key: 'AP', debit: input.amount, partyType: 'SUPPLIER', partyId: inv.supplierId, projectId: inv.projectId },
      await cashLine(ctx.db, ctx.companyId, input.financialAccountId, input.amount, 'credit', { projectId: inv.projectId, method: input.method, reference: input.reference, partyType: 'SUPPLIER', partyId: inv.supplierId }),
    ],
  });
  const paid = round2(Number(inv.paidAmount) + input.amount);
  await ctx.db.query('update app.supplier_invoices set paid_amount = $2, status = $3 where id = $1', [inv.id, paid, paid >= Number(inv.total) ? 'PAID' : 'PARTIALLY_PAID']);
  await ctx.db.query('update app.supplier_payments set journal_entry_id = $2 where id = $1', [pay.id, je!.id]);
  await ctx.audit('SUPPLIER_PAID', 'supplier_payment', pay.id, { amount: input.amount, invoice: inv.invoiceNumber }, { projectId: inv.projectId });
  return pay;
}

export async function reverseSupplierPayment(ctx: Ctx, id: string, reason: string) {
  const pay = await mustFind<any>(ctx.db, 'supplier_payments', id, 'Payment', { lock: true });
  if (pay.status !== 'POSTED') throw conflict('Payment already reversed');
  const inv = await mustFind<any>(ctx.db, 'supplier_invoices', pay.supplierInvoiceId, 'Invoice', { lock: true });
  await reverseJournal(ctx.db, ctx.companyId, ctx.userId, pay.journalEntryId, reason);
  await ctx.db.query(`update app.supplier_payments set status = 'REVERSED', notes = concat_ws(E'\\n', notes, $2::text) where id = $1`, [id, `Reversed: ${reason}`]);
  const paid = round2(Number(inv.paidAmount) - Number(pay.amount));
  await ctx.db.query('update app.supplier_invoices set paid_amount = $2, status = $3 where id = $1', [inv.id, paid, paid <= 0 ? 'UNPAID' : 'PARTIALLY_PAID']);
  await ctx.audit('SUPPLIER_PAYMENT_REVERSED', 'supplier_payment', id, { reason });
}

export async function poWithItems(ctx: Ctx, id: string) {
  const po = await one<any>(ctx.db, `select po.*, s.name as supplier_name, s.gstin as supplier_gstin, s.address as supplier_address, p.name as project_name, ps.name as site_name, w.name as warehouse_name
      from app.purchase_orders po join app.suppliers s on s.id = po.supplier_id left join app.projects p on p.id = po.project_id
      left join app.project_sites ps on ps.id = po.site_id join app.warehouses w on w.id = po.delivery_warehouse_id where po.id = $1`, [id]);
  if (!po) throw notFound('Purchase order');
  po.items = await many(ctx.db, `select i.*, m.name as material_name, m.code as material_code, m.unit from app.purchase_order_items i join app.materials m on m.id = i.material_id where i.po_id = $1 order by m.name`, [id]);
  po.grns = await many(ctx.db, `select g.*, u.name as received_by_name from app.goods_received_notes g join app.users u on u.id = g.received_by where g.po_id = $1 order by g.created_at`, [id]);
  po.invoices = await many(ctx.db, 'select * from app.supplier_invoices where po_id = $1 order by invoice_date', [id]);
  return po;
}

export { iso, today, siteWarehouse };
