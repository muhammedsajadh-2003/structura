import type { Db } from '../db/pool';
import { badRequest } from '../core/errors';
import { nextNumber } from '../core/numbering';
import { one } from '../core/sql';
import { round2 } from '../core/money';

export type InvTxnType =
  | 'OPENING' | 'PURCHASE_RECEIPT' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'CONSUMPTION' | 'RETURN'
  | 'DAMAGE' | 'WASTAGE' | 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT';

const IN_TYPES = new Set<InvTxnType>(['OPENING', 'PURCHASE_RECEIPT', 'TRANSFER_IN', 'ADJUSTMENT_IN', 'RETURN']);

export interface MoveInput {
  companyId: string;
  userId: string;
  materialId: string;
  warehouseId: string;
  type: InvTxnType;
  quantity: number;
  /** Required for inbound movements; outbound movements use weighted-average cost. */
  unitCost?: number;
  /** Exact value for inbound transfers (keeps transfer-out and transfer-in values identical). */
  value?: number;
  projectId?: string | null;
  siteId?: string | null;
  referenceType?: string;
  referenceId?: string | null;
  date?: string | Date;
  notes?: string | null;
  allowNegative?: boolean;
}

export interface MoveResult { unitCost: number; value: number; balanceQty: number; txnId: string }

/**
 * The ONLY way stock changes. Writes an immutable ledger row and updates the
 * balance cache under a row lock using weighted-average costing.
 */
export async function moveStock(db: Db, m: MoveInput): Promise<MoveResult> {
  const qty = Math.round(Number(m.quantity) * 1000) / 1000;
  if (!(qty > 0)) throw badRequest('Quantity must be greater than zero');
  const inbound = IN_TYPES.has(m.type);
  await db.query(`select set_config('app.inventory_posting', 'on', true)`);
  try {
    await db.query(
      `insert into app.stock_balances (company_id, warehouse_id, material_id) values ($1,$2,$3) on conflict do nothing`,
      [m.companyId, m.warehouseId, m.materialId],
    );
    const bal = await one<{ quantity: number; value: number }>(db,
      'select quantity, value from app.stock_balances where warehouse_id = $1 and material_id = $2 for update', [m.warehouseId, m.materialId]);
    const curQty = Number(bal!.quantity);
    const curVal = Number(bal!.value);

    let unitCost: number;
    let value: number;
    let newQty: number;
    let newVal: number;
    if (inbound) {
      unitCost = Number(m.unitCost ?? 0);
      if (unitCost < 0) throw badRequest('Unit cost cannot be negative');
      // Values are kept in whole paise so the stock ledger always equals the Inventory GL account.
      value = m.value !== undefined ? round2(m.value) : round2(qty * unitCost);
      newQty = curQty + qty;
      newVal = curVal + value;
    } else {
      if (curQty < qty && !m.allowNegative) {
        const mat = await one<{ name: string; unit: string }>(db, 'select name, unit from app.materials where id = $1', [m.materialId]);
        throw badRequest(`Insufficient stock for ${mat?.name ?? 'material'}: available ${curQty} ${mat?.unit ?? ''}, required ${qty}`);
      }
      if (curQty > 0) unitCost = curVal / curQty;
      else unitCost = Number((await one<{ standardRate: number }>(db, 'select standard_rate from app.materials where id = $1', [m.materialId]))?.standardRate ?? 0);
      value = round2(qty * unitCost);
      newQty = Math.round((curQty - qty) * 1000) / 1000;
      if (newQty === 0) value = round2(curVal); // clear any residue when the location empties
      newVal = curVal - value;
    }
    newQty = Math.round(newQty * 1000) / 1000;

    await db.query(
      `update app.stock_balances set quantity = $3, value = $4, last_txn_at = now(),
         last_received_at = case when $5 then now() else last_received_at end
       where warehouse_id = $1 and material_id = $2`,
      [m.warehouseId, m.materialId, newQty, round2(newVal), inbound],
    );
    const txnNumber = await nextNumber(db, m.companyId, 'INV', 'INV', { pad: 6 });
    const { rows } = await db.query(
      `insert into app.inventory_transactions (company_id, txn_number, material_id, warehouse_id, project_id, site_id, txn_type, qty_in, qty_out,
         unit_cost, value, balance_qty, reference_type, reference_id, txn_date, notes, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
      [m.companyId, txnNumber, m.materialId, m.warehouseId, m.projectId ?? null, m.siteId ?? null, m.type, inbound ? qty : 0, inbound ? 0 : qty,
        Math.round(unitCost * 10000) / 10000, value, newQty, m.referenceType ?? null, m.referenceId ?? null,
        m.date ? String(m.date instanceof Date ? m.date.toISOString() : m.date).slice(0, 10) : new Date().toISOString().slice(0, 10), m.notes ?? null, m.userId],
    );
    return { unitCost, value, balanceQty: newQty, txnId: rows[0].id };
  } finally {
    await db.query(`select set_config('app.inventory_posting', 'off', true)`);
  }
}

/** Moves stock between warehouses at weighted-average cost (no P&L impact). */
export async function transferStock(db: Db, t: Omit<MoveInput, 'type' | 'warehouseId'> & { fromWarehouseId: string; toWarehouseId: string }) {
  if (t.fromWarehouseId === t.toWarehouseId) throw badRequest('Source and destination warehouses must differ');
  const out = await moveStock(db, { ...t, warehouseId: t.fromWarehouseId, type: 'TRANSFER_OUT' });
  const inn = await moveStock(db, { ...t, warehouseId: t.toWarehouseId, type: 'TRANSFER_IN', unitCost: out.unitCost, value: out.value });
  return { out, in: inn };
}

export async function siteWarehouse(db: Db, companyId: string, siteId: string) {
  const w = await one<{ id: string }>(db, `select id from app.warehouses where company_id = $1 and site_id = $2 and type = 'SITE'`, [companyId, siteId]);
  if (!w) throw badRequest('Site storage location not found');
  return w.id;
}

export async function transitWarehouse(db: Db, companyId: string) {
  const w = await one<{ id: string }>(db, `select id from app.warehouses where company_id = $1 and type = 'TRANSIT'`, [companyId]);
  if (!w) throw badRequest('Transit location not configured');
  return w.id;
}

export async function availableQty(db: Db, warehouseId: string, materialId: string) {
  const r = await one<{ quantity: number }>(db, 'select quantity from app.stock_balances where warehouse_id = $1 and material_id = $2', [warehouseId, materialId]);
  return Number(r?.quantity ?? 0);
}
