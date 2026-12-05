import type { Ctx } from '../core/http';
import { badRequest, conflict, notFound } from '../core/errors';
import { nextNumber } from '../core/numbering';
import { insert, many, mustFind, one } from '../core/sql';
import { round2, round3 } from '../core/money';
import { moveStock, siteWarehouse, transferStock, transitWarehouse } from './inventory.service';
import { postJournal } from './ledger.service';

const today = () => new Date().toISOString().slice(0, 10);
const idem = (ctx: Ctx) => (ctx.req.headers['idempotency-key'] as string | undefined)?.slice(0, 100) || null;

async function inventoryJournal(ctx: Ctx, p: { date: string | Date; description: string; sourceType: string; sourceId: string; debit: string; credit: string; amount: number; projectId?: string | null; siteId?: string | null; purpose?: string }) {
  const amt = round2(p.amount);
  if (amt <= 0) return null;
  const costCat = p.debit.startsWith('COST_') ? p.debit.slice(5) : p.credit.startsWith('COST_') ? p.credit.slice(5) : null;
  return postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: p.date, description: p.description, sourceType: p.sourceType, sourceId: p.sourceId, purpose: p.purpose,
    lines: [
      { key: p.debit, debit: amt, projectId: p.projectId, siteId: p.siteId, costCategory: p.debit.startsWith('COST_') ? costCat : null },
      { key: p.credit, credit: amt, projectId: p.credit.startsWith('COST_') ? p.projectId : null, siteId: p.credit.startsWith('COST_') ? p.siteId : null, costCategory: p.credit.startsWith('COST_') ? costCat : null },
    ],
  });
}

async function assertMaterials(ctx: Ctx, ids: string[]) {
  const rows = await many<{ id: string }>(ctx.db, `select id from app.materials where company_id = $1 and id = any($2::uuid[]) and deleted_at is null and active`, [ctx.companyId, ids]);
  if (rows.length !== new Set(ids).size) throw badRequest('One or more materials are invalid or inactive');
}

// ───────────── Material requests ─────────────
export async function createMaterialRequest(ctx: Ctx, input: { siteId: string; requiredDate?: Date | null; priority: string; workCategory?: string | null; reason?: string | null; notes?: string | null; items: { materialId: string; quantity: number; notes?: string | null }[]; submit: boolean }) {
  const clientRef = idem(ctx);
  if (clientRef) {
    const existing = await one(ctx.db, 'select * from app.material_requests where company_id = $1 and client_ref = $2', [ctx.companyId, clientRef]);
    if (existing) return existing;
  }
  const site = await ctx.assertSite(input.siteId);
  const merged = new Map<string, { quantity: number; notes?: string | null }>();
  for (const i of input.items) merged.set(i.materialId, { quantity: round3((merged.get(i.materialId)?.quantity ?? 0) + i.quantity), notes: i.notes });
  await assertMaterials(ctx, [...merged.keys()]);
  const req = await insert(ctx.db, 'material_requests', {
    companyId: ctx.companyId, requestNumber: await nextNumber(ctx.db, ctx.companyId, 'MR', 'MR'), projectId: site.projectId, siteId: site.id,
    requestedBy: ctx.userId, requestDate: today(), requiredDate: input.requiredDate, priority: input.priority, workCategory: input.workCategory,
    reason: input.reason, notes: input.notes, status: input.submit ? 'SUBMITTED' : 'DRAFT', clientRef,
  });
  for (const [materialId, v] of merged) await insert(ctx.db, 'material_request_items', { companyId: ctx.companyId, requestId: req.id, materialId, requestedQty: v.quantity, notes: v.notes });
  await ctx.audit(input.submit ? 'MATERIAL_REQUEST_SUBMITTED' : 'MATERIAL_REQUEST_DRAFTED', 'material_request', req.id, { items: merged.size }, { projectId: site.projectId, siteId: site.id });
  return req;
}

export async function updateMaterialRequest(ctx: Ctx, id: string, input: Parameters<typeof createMaterialRequest>[1]) {
  const req = await mustFind<any>(ctx.db, 'material_requests', id, 'Material request', { lock: true });
  await ctx.assertSite(req.siteId);
  if (!['DRAFT', 'MODIFICATION_REQUESTED'].includes(req.status)) throw conflict('Only draft or modification-requested requests can be edited');
  if (input.siteId !== req.siteId) throw badRequest('Site cannot be changed');
  await assertMaterials(ctx, input.items.map((i) => i.materialId));
  await ctx.db.query('delete from app.material_request_items where request_id = $1', [id]);
  const merged = new Map<string, number>();
  for (const i of input.items) merged.set(i.materialId, round3((merged.get(i.materialId) ?? 0) + i.quantity));
  for (const [materialId, q] of merged) await insert(ctx.db, 'material_request_items', { companyId: ctx.companyId, requestId: id, materialId, requestedQty: q });
  await ctx.db.query(`update app.material_requests set required_date = $2, priority = $3, work_category = $4, reason = $5, notes = $6, status = $7 where id = $1`,
    [id, input.requiredDate ?? null, input.priority, input.workCategory ?? null, input.reason ?? null, input.notes ?? null, input.submit ? 'SUBMITTED' : req.status]);
  await ctx.audit('MATERIAL_REQUEST_UPDATED', 'material_request', id, { submitted: input.submit }, { projectId: req.projectId, siteId: req.siteId });
  return { ok: true };
}

export async function reviewMaterialRequest(ctx: Ctx, id: string, input: { action: 'APPROVE' | 'REJECT' | 'REQUEST_MODIFICATION' | 'MARK_UNDER_REVIEW'; notes?: string | null; items?: { itemId: string; approvedQty: number }[] }) {
  const req = await mustFind<any>(ctx.db, 'material_requests', id, 'Material request', { lock: true });
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(req.status)) throw conflict(`Request is ${req.status.toLowerCase().replace(/_/g, ' ')} and cannot be reviewed`);
  const items = await many<any>(ctx.db, 'select * from app.material_request_items where request_id = $1', [id]);
  let status: string;
  if (input.action === 'MARK_UNDER_REVIEW') status = 'UNDER_REVIEW';
  else if (input.action === 'REJECT') status = 'REJECTED';
  else if (input.action === 'REQUEST_MODIFICATION') status = 'MODIFICATION_REQUESTED';
  else {
    const map = new Map((input.items ?? []).map((i) => [i.itemId, i.approvedQty]));
    let full = true;
    let any = false;
    for (const it of items) {
      const q = round3(map.has(it.id) ? Number(map.get(it.id)) : Number(it.requestedQty));
      if (q < 0) throw badRequest('Approved quantity cannot be negative');
      if (q < Number(it.requestedQty)) full = false;
      if (q > 0) any = true;
      await ctx.db.query('update app.material_request_items set approved_qty = $2 where id = $1', [it.id, q]);
    }
    if (!any) throw badRequest('Approve at least one item or reject the request');
    status = full ? 'APPROVED' : 'PARTIALLY_APPROVED';
  }
  await ctx.db.query('update app.material_requests set status = $2, review_notes = coalesce($3, review_notes), reviewed_by = $4, reviewed_at = now() where id = $1', [id, status, input.notes ?? null, ctx.userId]);
  await ctx.audit(`MATERIAL_REQUEST_${input.action}`, 'material_request', id, { status, notes: input.notes }, { projectId: req.projectId, siteId: req.siteId });
  return { status };
}

export async function dispatchMaterials(ctx: Ctx, requestId: string, input: { fromWarehouseId: string; items: { itemId: string; quantity: number }[]; vehicle?: string | null; notes?: string | null }) {
  const req = await mustFind<any>(ctx.db, 'material_requests', requestId, 'Material request', { lock: true });
  if (!['APPROVED', 'PARTIALLY_APPROVED', 'PROCESSING', 'DISPATCHED', 'PARTIALLY_RECEIVED'].includes(req.status)) throw conflict('Only approved requests can be dispatched');
  const from = await one<any>(ctx.db, `select * from app.warehouses where id = $1 and company_id = $2 and active`, [input.fromWarehouseId, ctx.companyId]);
  if (!from || from.type === 'TRANSIT') throw badRequest('Invalid source warehouse');
  const siteWh = await siteWarehouse(ctx.db, ctx.companyId, req.siteId);
  if (from.id === siteWh) throw badRequest('Source cannot be the destination site storage');
  const transit = await transitWarehouse(ctx.db, ctx.companyId);
  const dispatch = await insert(ctx.db, 'material_dispatches', {
    companyId: ctx.companyId, dispatchNumber: await nextNumber(ctx.db, ctx.companyId, 'DSP', 'DSP'), requestId, fromWarehouseId: from.id, toWarehouseId: siteWh,
    projectId: req.projectId, siteId: req.siteId, vehicle: input.vehicle, notes: input.notes, dispatchedBy: ctx.userId,
  });
  for (const it of input.items) {
    const ri = await one<any>(ctx.db, 'select * from app.material_request_items where id = $1 and request_id = $2 for update', [it.itemId, requestId]);
    if (!ri) throw notFound('Request item');
    const remaining = round3(Number(ri.approvedQty) - Number(ri.dispatchedQty));
    if (it.quantity > remaining + 1e-9) throw badRequest(`Dispatch quantity exceeds remaining approved quantity (${remaining})`);
    const t = await transferStock(ctx.db, {
      companyId: ctx.companyId, userId: ctx.userId, materialId: ri.materialId, fromWarehouseId: from.id, toWarehouseId: transit, quantity: it.quantity,
      projectId: req.projectId, siteId: req.siteId, referenceType: 'DISPATCH', referenceId: dispatch.id, notes: `Dispatch ${dispatch.dispatchNumber}`,
    });
    await insert(ctx.db, 'material_dispatch_items', { companyId: ctx.companyId, dispatchId: dispatch.id, requestItemId: ri.id, materialId: ri.materialId, quantity: it.quantity, unitCost: t.out.unitCost });
    await ctx.db.query('update app.material_request_items set dispatched_qty = dispatched_qty + $2 where id = $1', [ri.id, it.quantity]);
  }
  const pending = await one<any>(ctx.db, 'select count(*)::int as n from app.material_request_items where request_id = $1 and dispatched_qty < approved_qty', [requestId]);
  await ctx.db.query('update app.material_requests set status = $2 where id = $1', [requestId, pending.n ? 'PROCESSING' : 'DISPATCHED']);
  await ctx.audit('MATERIAL_DISPATCHED', 'material_dispatch', dispatch.id, { requestId, items: input.items.length }, { projectId: req.projectId, siteId: req.siteId });
  return dispatch;
}

/** Site receipt of a dispatch: good quantity enters site stock; damaged/short is written off to the project. */
export async function confirmDispatchReceipt(ctx: Ctx, dispatchId: string, input: { items: { dispatchItemId: string; receivedQty: number; damagedQty: number }[]; remarks?: string | null }) {
  const d = await mustFind<any>(ctx.db, 'material_dispatches', dispatchId, 'Dispatch', { lock: true });
  await ctx.assertSite(d.siteId);
  if (d.status === 'RECEIVED') throw conflict('This dispatch has already been received');
  const transit = await transitWarehouse(ctx.db, ctx.companyId);
  let lossValue = 0;
  for (const it of input.items) {
    const di = await one<any>(ctx.db, 'select * from app.material_dispatch_items where id = $1 and dispatch_id = $2 for update', [it.dispatchItemId, dispatchId]);
    if (!di) throw notFound('Dispatch item');
    if (di.confirmed) continue;
    const good = round3(it.receivedQty);
    const damaged = round3(it.damagedQty);
    if (good + damaged > Number(di.quantity) + 1e-9) throw badRequest('Received + damaged cannot exceed dispatched quantity');
    const short = round3(Number(di.quantity) - good - damaged);
    if (good > 0) {
      await transferStock(ctx.db, { companyId: ctx.companyId, userId: ctx.userId, materialId: di.materialId, fromWarehouseId: transit, toWarehouseId: d.toWarehouseId, quantity: good,
        projectId: d.projectId, siteId: d.siteId, referenceType: 'DISPATCH_RECEIPT', referenceId: dispatchId, notes: `Received ${d.dispatchNumber}` });
    }
    if (damaged + short > 0) {
      const m = await moveStock(ctx.db, { companyId: ctx.companyId, userId: ctx.userId, materialId: di.materialId, warehouseId: transit, type: 'DAMAGE', quantity: round3(damaged + short),
        projectId: d.projectId, siteId: d.siteId, referenceType: 'DISPATCH_RECEIPT', referenceId: dispatchId, notes: `Transit loss: ${damaged} damaged, ${short} short`, allowNegative: false });
      lossValue += m.value;
    }
    await ctx.db.query('update app.material_dispatch_items set received_qty = $2, damaged_qty = $3, short_qty = $4, confirmed = true where id = $1', [di.id, good, damaged, short]);
    if (di.requestItemId) await ctx.db.query('update app.material_request_items set received_qty = received_qty + $2 where id = $1', [di.requestItemId, good]);
  }
  if (lossValue > 0) {
    await inventoryJournal(ctx, { date: today(), description: `Transit loss on ${d.dispatchNumber}`, sourceType: 'DISPATCH_RECEIPT', sourceId: dispatchId, debit: 'COST_MATERIAL', credit: 'INVENTORY', amount: lossValue, projectId: d.projectId, siteId: d.siteId });
  }
  const open = await one<any>(ctx.db, 'select count(*)::int as n from app.material_dispatch_items where dispatch_id = $1 and not confirmed', [dispatchId]);
  await ctx.db.query('update app.material_dispatches set status = $2, received_by = $3, received_at = now(), remarks = $4 where id = $1', [dispatchId, open.n ? 'PARTIALLY_RECEIVED' : 'RECEIVED', ctx.userId, input.remarks ?? null]);
  if (d.requestId) await refreshRequestReceipt(ctx, d.requestId);
  await ctx.audit('MATERIAL_RECEIPT_CONFIRMED', 'material_dispatch', dispatchId, { lossValue: round2(lossValue) }, { projectId: d.projectId, siteId: d.siteId });
  return { ok: true, lossValue: round2(lossValue) };
}

export async function refreshRequestReceipt(ctx: Ctx, requestId: string) {
  const r = await one<any>(ctx.db, `select count(*) filter (where received_qty + 0.0005 < approved_qty and approved_qty > 0)::int as open,
      coalesce(sum(received_qty), 0) as received from app.material_request_items where request_id = $1`, [requestId]);
  if (Number(r.received) <= 0) return;
  await ctx.db.query(`update app.material_requests set status = $2 where id = $1 and status not in ('CLOSED','REJECTED')`, [requestId, r.open ? 'PARTIALLY_RECEIVED' : 'RECEIVED']);
}

// ───────────── Consumption (site) ─────────────
export async function recordConsumption(ctx: Ctx, input: { siteId: string; date: Date; taskId?: string | null; stageId?: string | null; workCategory?: string | null; remarks?: string | null; items: { materialId: string; quantity: number; wastage: number }[] }) {
  const clientRef = idem(ctx);
  if (clientRef) {
    const existing = await one(ctx.db, 'select * from app.material_consumption where company_id = $1 and client_ref = $2', [ctx.companyId, clientRef]);
    if (existing) return existing;
  }
  const site = await ctx.assertSite(input.siteId);
  if (input.taskId) {
    const t = await one<any>(ctx.db, 'select project_id from app.project_tasks where id = $1 and company_id = $2 and deleted_at is null', [input.taskId, ctx.companyId]);
    if (!t || t.projectId !== site.projectId) throw badRequest('Task does not belong to this site\'s project');
  }
  const settings = await ctx.settings();
  const wh = await siteWarehouse(ctx.db, ctx.companyId, site.id);
  const c = await insert(ctx.db, 'material_consumption', {
    companyId: ctx.companyId, consumptionNumber: await nextNumber(ctx.db, ctx.companyId, 'CON', 'CON'), projectId: site.projectId, siteId: site.id, warehouseId: wh,
    consumptionDate: input.date, taskId: input.taskId, stageId: input.stageId, workCategory: input.workCategory, remarks: input.remarks, recordedBy: ctx.userId, clientRef,
  });
  let total = 0;
  for (const it of input.items) {
    let value = 0;
    let unitCost = 0;
    const base = { companyId: ctx.companyId, userId: ctx.userId, materialId: it.materialId, warehouseId: wh, projectId: site.projectId, siteId: site.id, referenceType: 'CONSUMPTION', referenceId: c.id, date: input.date, allowNegative: settings.allowNegativeStock };
    const mc = await moveStock(ctx.db, { ...base, type: 'CONSUMPTION', quantity: it.quantity });
    value += mc.value; unitCost = mc.unitCost;
    if (it.wastage > 0) {
      const mw = await moveStock(ctx.db, { ...base, type: 'WASTAGE', quantity: it.wastage, notes: 'Wastage during consumption' });
      value += mw.value;
    }
    total += value;
    await insert(ctx.db, 'material_consumption_items', { companyId: ctx.companyId, consumptionId: c.id, materialId: it.materialId, quantity: it.quantity, wastage: it.wastage, unitCost, value });
  }
  await ctx.db.query('update app.material_consumption set total_value = $2 where id = $1', [c.id, total]);
  // Consumed inventory value becomes project material cost (no second "purchase" expense — avoids double counting).
  await inventoryJournal(ctx, { date: input.date, description: `Material consumption ${c.consumptionNumber}`, sourceType: 'CONSUMPTION', sourceId: c.id, debit: 'COST_MATERIAL', credit: 'INVENTORY', amount: total, projectId: site.projectId, siteId: site.id });
  await ctx.audit('MATERIAL_CONSUMED', 'material_consumption', c.id, { value: round2(total) }, { projectId: site.projectId, siteId: site.id });
  return { ...c, totalValue: round2(total) };
}

/** Unused material returned into site stock — reverses project material cost at current average cost. */
export async function returnToStock(ctx: Ctx, input: { siteId: string; materialId: string; quantity: number; reason: string; date: Date }) {
  const site = await ctx.assertSite(input.siteId);
  const wh = await siteWarehouse(ctx.db, ctx.companyId, site.id);
  const bal = await one<any>(ctx.db, 'select quantity, value from app.stock_balances where warehouse_id = $1 and material_id = $2', [wh, input.materialId]);
  const mat = await mustFind<any>(ctx.db, 'materials', input.materialId, 'Material');
  const unitCost = bal && Number(bal.quantity) > 0 ? Number(bal.value) / Number(bal.quantity) : Number(mat.standardRate);
  const adj = await insert(ctx.db, 'stock_adjustments', { companyId: ctx.companyId, number: await nextNumber(ctx.db, ctx.companyId, 'ADJ', 'ADJ'), warehouseId: wh, materialId: input.materialId, type: 'RETURN', quantity: input.quantity, unitCost, reason: input.reason, adjDate: input.date, createdBy: ctx.userId });
  const m = await moveStock(ctx.db, { companyId: ctx.companyId, userId: ctx.userId, materialId: input.materialId, warehouseId: wh, type: 'RETURN', quantity: input.quantity, unitCost, projectId: site.projectId, siteId: site.id, referenceType: 'ADJUSTMENT', referenceId: adj.id, date: input.date, notes: input.reason });
  await inventoryJournal(ctx, { date: input.date, description: `Material returned to stock ${adj.number}`, sourceType: 'STOCK_ADJUSTMENT', sourceId: adj.id, debit: 'INVENTORY', credit: 'COST_MATERIAL', amount: m.value, projectId: site.projectId, siteId: site.id });
  return adj;
}

// ───────────── Warehouse operations (owner) ─────────────
export async function openingStock(ctx: Ctx, input: { warehouseId: string; items: { materialId: string; quantity: number; unitCost: number }[] }) {
  const wh = await mustFind<any>(ctx.db, 'warehouses', input.warehouseId, 'Warehouse');
  if (wh.type === 'TRANSIT') throw badRequest('Opening stock cannot be added to transit');
  await assertMaterials(ctx, input.items.map((i) => i.materialId));
  const ref = await insert(ctx.db, 'stock_adjustments', { companyId: ctx.companyId, number: await nextNumber(ctx.db, ctx.companyId, 'ADJ', 'ADJ'), warehouseId: wh.id, materialId: input.items[0].materialId, type: 'ADJUSTMENT_IN', quantity: input.items.reduce((s, i) => s + i.quantity, 0), unitCost: 0, reason: 'Opening stock', adjDate: today(), createdBy: ctx.userId });
  let total = 0;
  for (const it of input.items) {
    const m = await moveStock(ctx.db, { companyId: ctx.companyId, userId: ctx.userId, materialId: it.materialId, warehouseId: wh.id, type: 'OPENING', quantity: it.quantity, unitCost: it.unitCost, projectId: wh.projectId, siteId: wh.siteId, referenceType: 'OPENING', referenceId: ref.id, notes: 'Opening stock' });
    total += m.value;
  }
  await inventoryJournal(ctx, { date: today(), description: `Opening stock — ${wh.name}`, sourceType: 'OPENING_STOCK', sourceId: ref.id, debit: 'INVENTORY', credit: 'OPENING_EQUITY', amount: total });
  await ctx.audit('OPENING_STOCK', 'warehouse', wh.id, { value: round2(total), items: input.items.length });
  return { value: round2(total) };
}

export async function transferBetweenWarehouses(ctx: Ctx, input: { fromWarehouseId: string; toWarehouseId: string; date: Date; items: { materialId: string; quantity: number }[]; notes?: string | null }) {
  const from = await mustFind<any>(ctx.db, 'warehouses', input.fromWarehouseId, 'Source warehouse');
  const to = await mustFind<any>(ctx.db, 'warehouses', input.toWarehouseId, 'Destination warehouse');
  if (from.type === 'TRANSIT' || to.type === 'TRANSIT') throw badRequest('Use dispatches for in-transit movements');
  const ref = await nextNumber(ctx.db, ctx.companyId, 'TRF', 'TRF');
  for (const it of input.items) {
    await transferStock(ctx.db, { companyId: ctx.companyId, userId: ctx.userId, materialId: it.materialId, fromWarehouseId: from.id, toWarehouseId: to.id, quantity: it.quantity,
      projectId: to.projectId ?? from.projectId, siteId: to.siteId ?? from.siteId, referenceType: 'TRANSFER', date: input.date, notes: `${ref}${input.notes ? ` · ${input.notes}` : ''}` });
  }
  await ctx.audit('STOCK_TRANSFERRED', 'warehouse', from.id, { to: to.id, ref, items: input.items.length });
  return { reference: ref };
}

export async function adjustStock(ctx: Ctx, input: { warehouseId: string; materialId: string; type: 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT' | 'DAMAGE' | 'WASTAGE' | 'RETURN'; quantity: number; unitCost?: number; reason: string; date: Date }, verificationId?: string) {
  const wh = await mustFind<any>(ctx.db, 'warehouses', input.warehouseId, 'Warehouse');
  if (wh.type === 'TRANSIT') throw badRequest('Transit stock cannot be adjusted directly');
  if (input.type === 'RETURN') {
    if (!wh.siteId) throw badRequest('Returns to stock are recorded against a site storage location');
    return returnToStock(ctx, { siteId: wh.siteId, materialId: input.materialId, quantity: input.quantity, reason: input.reason, date: input.date });
  }
  const mat = await mustFind<any>(ctx.db, 'materials', input.materialId, 'Material');
  const isIn = input.type === 'ADJUSTMENT_IN';
  const adj = await insert(ctx.db, 'stock_adjustments', { companyId: ctx.companyId, number: await nextNumber(ctx.db, ctx.companyId, 'ADJ', 'ADJ'), warehouseId: wh.id, materialId: mat.id, type: input.type, quantity: input.quantity, unitCost: input.unitCost ?? 0, reason: input.reason, adjDate: input.date, verificationId, createdBy: ctx.userId });
  let unitCost = input.unitCost;
  if (isIn && unitCost === undefined) {
    const bal = await one<any>(ctx.db, 'select quantity, value from app.stock_balances where warehouse_id = $1 and material_id = $2', [wh.id, mat.id]);
    unitCost = bal && Number(bal.quantity) > 0 ? Number(bal.value) / Number(bal.quantity) : Number(mat.standardRate);
  }
  const m = await moveStock(ctx.db, { companyId: ctx.companyId, userId: ctx.userId, materialId: mat.id, warehouseId: wh.id, type: input.type, quantity: input.quantity, unitCost, projectId: wh.projectId, siteId: wh.siteId, referenceType: 'ADJUSTMENT', referenceId: adj.id, date: input.date, notes: input.reason });
  // Losses at a site storage location are project material cost; elsewhere they are an inventory adjustment expense.
  const lossKey = wh.siteId && (input.type === 'DAMAGE' || input.type === 'WASTAGE') ? 'COST_MATERIAL' : 'INVENTORY_ADJUSTMENT';
  await inventoryJournal(ctx, {
    date: input.date, description: `Stock ${input.type.toLowerCase().replace('_', ' ')} ${adj.number}: ${input.reason}`, sourceType: 'STOCK_ADJUSTMENT', sourceId: adj.id,
    debit: isIn ? 'INVENTORY' : lossKey, credit: isIn ? 'INVENTORY_ADJUSTMENT' : 'INVENTORY', amount: m.value, projectId: wh.projectId, siteId: wh.siteId,
  });
  await ctx.audit('STOCK_ADJUSTED', 'stock_adjustment', adj.id, { type: input.type, quantity: input.quantity, value: round2(m.value) });
  return adj;
}

export async function verifyStock(ctx: Ctx, input: { warehouseId: string; counts: { materialId: string; physicalQty: number }[]; notes?: string | null }) {
  const wh = await mustFind<any>(ctx.db, 'warehouses', input.warehouseId, 'Warehouse');
  const v = await insert(ctx.db, 'stock_verifications', { companyId: ctx.companyId, number: await nextNumber(ctx.db, ctx.companyId, 'PSV', 'PSV'), warehouseId: wh.id, notes: input.notes, createdBy: ctx.userId });
  const lines = [];
  for (const c of input.counts) {
    const bal = await one<any>(ctx.db, 'select quantity from app.stock_balances where warehouse_id = $1 and material_id = $2', [wh.id, c.materialId]);
    const system = Number(bal?.quantity ?? 0);
    const diff = round3(c.physicalQty - system);
    lines.push(await insert(ctx.db, 'stock_verification_lines', { companyId: ctx.companyId, verificationId: v.id, materialId: c.materialId, systemQty: system, physicalQty: c.physicalQty, difference: diff }));
    if (diff !== 0) {
      await adjustStock(ctx, { warehouseId: wh.id, materialId: c.materialId, type: diff > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT', quantity: Math.abs(diff), reason: `Physical verification ${v.number}`, date: new Date() }, v.id);
    }
  }
  return { ...v, lines };
}
