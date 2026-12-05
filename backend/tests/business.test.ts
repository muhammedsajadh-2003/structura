import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, login, makePng, today } from './helpers';
import { pool, withTx } from '../src/db/pool';
import { calculateBoq } from '../src/modules/company/boq.routes';

let sky: string, ravi: string, apex: string, admin: string;
let towerA: any, gvr: any, mainWh: any, cement: any, hdfc: any;
const gl = async (companyId: string, key: string) => withTx({ companyId }, async (db) =>
  Number((await db.query(`select coalesce(sum(l.debit - l.credit),0) as v from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id where a.system_key = $1`, [key])).rows[0].v));

beforeAll(async () => {
  [sky, ravi, apex, admin] = await Promise.all([login('owner@skyline.demo'), login('ravi@skyline.demo'), login('owner@apex.demo'), login('owner@structura.app', 'Structura@2026')]);
  gvr = (await as(sky).get('/api/company/projects?search=Green')).body.data.items[0];
  towerA = (await as(sky).get('/api/company/sites?all=1')).body.data.items.find((s: any) => s.name.includes('Tower A'));
  mainWh = (await as(sky).get('/api/company/warehouses')).body.data.find((w: any) => w.type === 'COMPANY');
  cement = (await as(sky).get('/api/company/materials?search=Cement')).body.data.items[0];
  hdfc = (await as(sky).get('/api/company/accounts')).body.data.find((a: any) => a.type === 'BANK');
});
afterAll(async () => { await pool.end(); });

describe('Ledger integrity', () => {
  it('trial balance balances and stock reconciles to the Inventory account for every tenant', async () => {
    const rows = await withTx({ bypassRls: true }, async (db) => (await db.query(`select c.id,
        (select coalesce(sum(debit),0) - coalesce(sum(credit),0) from app.journal_entry_lines where company_id = c.id) as tb,
        (select coalesce(sum(l.debit - l.credit),0) from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id where a.system_key = 'INVENTORY' and l.company_id = c.id) as gl,
        (select coalesce(sum(value),0) from app.stock_balances where company_id = c.id) as stock from app.companies c`)).rows);
    for (const r of rows) { expect(Number(r.tb)).toBe(0); expect(Number(r.gl)).toBeCloseTo(Number(r.stock), 2); }
  });
  it('trial-balance report totals match', async () => {
    const r = (await as(sky).get('/api/company/reports/trial-balance')).body.data;
    expect(r.totals.debit).toBeCloseTo(r.totals.credit, 2);
  });
});

describe('Inventory — no double counting of purchases and consumption', () => {
  it('purchase hits inventory (not cost); consumption moves value to project cost', async () => {
    const cid = gvr.companyId;
    const costBefore = (await as(sky).get(`/api/company/costing/${gvr.id}`)).body.data.financials.costByCategory.MATERIAL;
    const invBefore = await gl(cid, 'INVENTORY');
    // Receive 100 bags at ₹400 into the main warehouse
    const po = (await as(sky).post('/api/company/purchase-orders', { supplierId: cement.preferredSupplierId, projectId: gvr.id, deliveryWarehouseId: mainWh.id, items: [{ materialId: cement.id, quantity: 100, unitRate: 400, gstPct: 28 }] })).body.data;
    await as(sky).post(`/api/company/purchase-orders/${po.id}/approve`);
    await as(sky).post(`/api/company/purchase-orders/${po.id}/issue`);
    const detail = (await as(sky).get(`/api/company/purchase-orders/${po.id}`)).body.data;
    const grn = await as(sky).post('/api/company/goods-received', { purchaseOrderId: po.id, items: [{ poItemId: detail.items[0].id, receivedQty: 100, acceptedQty: 100, damagedQty: 0 }] });
    expect(grn.status).toBe(201);
    expect(await gl(cid, 'INVENTORY')).toBeCloseTo(invBefore + 40000, 2);
    const costAfterPurchase = (await as(sky).get(`/api/company/costing/${gvr.id}`)).body.data.financials.costByCategory.MATERIAL;
    expect(costAfterPurchase).toBeCloseTo(costBefore, 2);

    // Supervisor consumes 20 bags at Tower A (site has cement in stock)
    const siteStock = (await as(ravi).get(`/api/supervisor/materials?siteId=${towerA.id}`)).body.data.find((m: any) => m.id === cement.id);
    expect(Number(siteStock.available)).toBeGreaterThan(20);
    const c = await as(ravi).post('/api/supervisor/material-consumption', { siteId: towerA.id, date: today(), items: [{ materialId: cement.id, quantity: 20, wastage: 0 }] });
    expect(c.status).toBe(201);
    const fin = (await as(sky).get(`/api/company/costing/${gvr.id}`)).body.data.financials;
    expect(fin.costByCategory.MATERIAL).toBeGreaterThan(costAfterPurchase);
    expect(fin.costByCategory.MATERIAL - costAfterPurchase).toBeLessThan(20 * 420); // valued at weighted-average cost, counted once
  });
  it('prevents unauthorised negative stock', async () => {
    const r = await as(ravi).post('/api/supervisor/material-consumption', { siteId: towerA.id, date: today(), items: [{ materialId: cement.id, quantity: 999999, wastage: 0 }] });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/Insufficient stock/);
  });
  it('idempotency keys prevent duplicate offline submissions', async () => {
    const body = { siteId: towerA.id, date: today(), items: [{ materialId: cement.id, quantity: 1, wastage: 0 }] };
    const a = await as(ravi).post('/api/supervisor/material-consumption', body).set('Idempotency-Key', 'offline-abc-1');
    const b = await as(ravi).post('/api/supervisor/material-consumption', body).set('Idempotency-Key', 'offline-abc-1');
    expect(a.body.data.id).toBe(b.body.data.id);
  });
});

describe('Material request workflow', () => {
  it('submit → partial approve → dispatch → site receipt with damage', async () => {
    const mr = (await as(ravi).post('/api/supervisor/material-requests', { siteId: towerA.id, priority: 'HIGH', items: [{ materialId: cement.id, quantity: 50 }] })).body.data;
    expect(mr.status).toBe('SUBMITTED');
    const d = (await as(sky).get(`/api/company/material-requests/${mr.id}`)).body.data;
    const rev = await as(sky).post(`/api/company/material-requests/${mr.id}/review`, { action: 'APPROVE', items: [{ itemId: d.items[0].id, approvedQty: 30 }] });
    expect(rev.body.data.status).toBe('PARTIALLY_APPROVED');
    expect((await as(sky).post(`/api/company/material-requests/${mr.id}/dispatch`, { fromWarehouseId: mainWh.id, items: [{ itemId: d.items[0].id, quantity: 40 }] })).status).toBe(400);
    const dsp = (await as(sky).post(`/api/company/material-requests/${mr.id}/dispatch`, { fromWarehouseId: mainWh.id, items: [{ itemId: d.items[0].id, quantity: 30 }] })).body.data;
    const receipts = (await as(ravi).get('/api/supervisor/material-receipts')).body.data.dispatches.find((x: any) => x.id === dsp.id);
    const r = await as(ravi).post(`/api/supervisor/material-receipts/dispatch/${dsp.id}`, { items: [{ dispatchItemId: receipts.items[0].id, receivedQty: 28, damagedQty: 2 }] });
    expect(r.status).toBe(201);
    const after = (await as(sky).get(`/api/company/material-requests/${mr.id}`)).body.data;
    expect(after.request.status).toBe('PARTIALLY_RECEIVED');
    expect(Number(after.items[0].receivedQty)).toBe(28);
  });
});

describe('Expenses', () => {
  it('supervisor submissions stay pending until the owner approves', async () => {
    const cats = (await as(ravi).get('/api/supervisor/expense-categories')).body.data;
    const e = (await as(ravi).post('/api/supervisor/expenses', { siteId: towerA.id, categoryId: cats[0].id, description: 'Diesel 20L', date: today(), amount: 1900 })).body.data;
    expect(e.status).toBe('PENDING_REVIEW');
    expect(e.journalEntryId).toBeNull();
    const ap = await as(sky).post(`/api/company/expenses/${e.id}/review`, { action: 'APPROVE' });
    expect(ap.body.data.status).toBe('APPROVED');
    const pay = await as(sky).post(`/api/company/expenses/${e.id}/pay`, { financialAccountId: hdfc.id, amount: 1900, method: 'BANK_TRANSFER' });
    expect(pay.status).toBe(201);
    expect((await as(sky).post(`/api/company/expenses/${e.id}/pay`, { financialAccountId: hdfc.id, amount: 1, method: 'CASH' })).status).toBe(409);
  });
  it('supervisors cannot use categories not enabled for them', async () => {
    const all = (await as(sky).get('/api/company/expense-categories')).body.data;
    const ownerOnly = all.find((c: any) => !c.supervisorAllowed);
    const r = await as(ravi).post('/api/supervisor/expenses', { siteId: towerA.id, categoryId: ownerOnly.id, description: 'Owner-only category', date: today(), amount: 100 });
    expect(r.status).toBe(403);
  });
});

describe('Payroll', () => {
  it('approved wages keep their snapshot when the worker rate changes', async () => {
    const period = (await as(sky).get('/api/company/payroll/periods')).body.data.find((p: any) => ['APPROVED', 'PARTIALLY_PAID', 'PAID'].includes(p.status));
    const detail = (await as(sky).get(`/api/company/payroll/periods/${period.id}`)).body.data;
    const rec = detail.records[0];
    const worker = (await as(sky).get(`/api/company/workers/${rec.workerId}`)).body.data;
    await as(sky).put(`/api/company/workers/${worker.id}`, { ...worker, dailyWage: Number(worker.dailyWage) + 500, phone: worker.phone, siteId: worker.siteId, joiningDate: worker.joiningDate });
    const again = (await as(sky).get(`/api/company/payroll/periods/${period.id}`)).body.data.records.find((r: any) => r.id === rec.id);
    expect(Number(again.dailyWageSnapshot)).toBe(Number(rec.dailyWageSnapshot));
    expect(Number(again.gross)).toBe(Number(rec.gross));
    expect((await as(sky).post(`/api/company/payroll/periods/${period.id}/calculate`)).status).toBe(409);
  });
  it('attendance inside approved payroll is locked; duplicates across sites are rejected', async () => {
    const period = (await as(sky).get('/api/company/payroll/periods')).body.data.find((p: any) => p.status !== 'CALCULATED' && p.status !== 'DRAFT');
    const sheet = (await as(sky).get(`/api/company/attendance/sheets?from=${period.startDate}&to=${period.endDate}`)).body.data.items[0];
    expect((await as(sky).post(`/api/company/attendance/sheets/${sheet.id}/reopen`)).status).toBe(409);
    const workers = (await as(ravi).get(`/api/supervisor/attendance?siteId=${towerA.id}&date=${today()}`)).body.data.workers;
    const towerB = (await as(sky).get('/api/company/sites?all=1')).body.data.items.find((s: any) => s.name.includes('Tower B'));
    await as(ravi).post('/api/supervisor/attendance', { siteId: towerA.id, date: today(), entries: [{ workerId: workers[0].id, status: 'PRESENT' }] });
    const dup = await as(sky).post('/api/company/attendance/sheet', { siteId: towerB.id, date: today(), entries: [{ workerId: workers[0].id, status: 'PRESENT' }] });
    expect(dup.status).toBe(409);
  });
});

describe('Customer billing', () => {
  it('receipts cannot exceed invoice outstanding; invoices post revenue separately from cash', async () => {
    const inv = (await as(sky).get('/api/company/invoices?status=OUTSTANDING')).body.data.items[0];
    const over = await as(sky).post('/api/company/income', { projectId: inv.projectId, customerInvoiceId: inv.id, type: 'MILESTONE', financialAccountId: hdfc.id, amount: Number(inv.outstanding) + 1, method: 'BANK_TRANSFER' });
    expect(over.status).toBe(400);
    const fin = (await as(sky).get(`/api/company/costing/${inv.projectId}`)).body.data.financials;
    expect(fin.recognizedRevenue).not.toBe(fin.paymentsReceived);
  });
  it('milestone plans must total 100%', async () => {
    const r = await as(sky).put('/api/company/milestones', { projectId: gvr.id, milestones: [{ name: 'A', percentage: 50 }, { name: 'B', percentage: 30 }] });
    expect(r.status).toBe(400);
  });
});

describe('BOQ engine', () => {
  it('calculates base, components, discount, contingency and tax', () => {
    const r = calculateBoq([{ category: 'Concrete', description: 'RCC', quantity: 10, unit: 'cum', materialRate: 5000, labourRate: 1000, equipmentRate: 500, otherRate: 0, taxPct: 18 } as any], 10, 5);
    expect(r.lines[0].unitRate).toBe(6500);
    expect(r.totals.subtotal).toBe(65000);
    expect(r.totals.discountAmount).toBe(6500);
    expect(r.totals.contingencyAmount).toBe(2925);
    expect(r.totals.taxTotal).toBe(11700);
    expect(r.totals.grandTotal).toBe(65000 - 6500 + 2925 + 11700);
  });
  it('approved BOQ items cannot be modified', async () => {
    const boq = (await as(sky).get(`/api/company/boq?projectId=${gvr.id}`)).body.data.find((b: any) => b.status === 'APPROVED');
    const r = await as(sky).put(`/api/company/boq/${boq.id}`, { title: 'Edited BOQ', discountPct: 0, contingencyPct: 0, items: [{ category: 'Concrete', description: 'Edited line', quantity: 1, unit: 'cum' }] });
    expect(r.status).toBe(409);
    await expect(withTx({ bypassRls: true }, (db) => db.query('update app.boq_items set quantity = 1 where boq_version_id = $1', [boq.id]))).rejects.toThrow(/cannot be modified/);
  });
});

describe('Subscriptions, entitlements & limits', () => {
  it('Starter plan enforces project limits and locks purchase management', async () => {
    for (let i = 0; i < 2; i++) expect((await as(apex).post('/api/company/projects', { name: `Apex project ${i}`, type: 'INFRASTRUCTURE', status: 'ACTIVE' })).status).toBe(201);
    const blocked = await as(apex).post('/api/company/projects', { name: 'Fourth', type: 'INFRASTRUCTURE', status: 'ACTIVE' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PLAN_LIMIT_REACHED');
    expect((await as(apex).get('/api/company/purchase-orders')).body.error.code).toBe('FEATURE_NOT_IN_PLAN');
  });
  it('dummy checkout upgrades immediately via a verified, idempotent webhook', async () => {
    const plans = (await as(apex).get('/api/company/subscription')).body.data.plans;
    const pro = plans.find((p: any) => p.code === 'PROFESSIONAL');
    const co = (await as(apex).post('/api/company/subscription/checkout', { planId: pro.id, billingCycle: 'MONTHLY' })).body.data;
    expect(co.payment.status).toBe('PENDING');
    const done = await as(apex).post(`/api/company/subscription/payments/${co.payment.id}/complete`, { outcome: 'SUCCESS' });
    expect(done.body.data.result).toBe('activated');
    expect((await as(apex).post(`/api/company/subscription/payments/${co.payment.id}/complete`, { outcome: 'SUCCESS' })).status).toBe(409);
    expect((await as(apex).get('/api/company/purchase-orders')).status).toBe(200);
    const request = (await import('supertest')).default;
    const { app } = await import('./helpers');
    const bad = await request(app).post('/api/public/webhooks/dummy').set('Content-Type', 'application/json').set('x-dummy-signature', 'nope').send(JSON.stringify({ id: 'evt_x', type: 'payment.captured', data: { paymentRef: co.payment.paymentRef } }));
    expect(bad.status).toBe(400);
  });
  it('downgrades are scheduled, never deleting data', async () => {
    const plans = (await as(apex).get('/api/company/subscription')).body.data.plans;
    const starter = plans.find((p: any) => p.code === 'STARTER');
    const r = (await as(apex).post('/api/company/subscription/checkout', { planId: starter.id, billingCycle: 'MONTHLY' })).body.data;
    expect(r.scheduled).toBe(true);
    const sub = (await as(apex).get('/api/company/subscription')).body.data.subscription;
    expect(sub.scheduledPlanName).toBe('Starter');
  });
  it('SaaS revenue is fully separate from construction ledgers', async () => {
    const n = await withTx({ bypassRls: true }, async (db) => (await db.query(`select count(*)::int as n from app.journal_entries where source_type ilike '%SUBSCRIPTION%'`)).rows[0].n);
    expect(n).toBe(0);
    const s = (await as(admin).get('/api/admin/dashboard/summary')).body.data;
    expect(s.subscriptions.mrr).toBeGreaterThan(0);
  });
});

describe('Company branding', () => {
  const transparent = makePng(64, 64, (x, y) => ((x - 32) ** 2 + (y - 32) ** 2 < 400 ? [109, 40, 217, 255] : [0, 0, 0, 0]));
  const opaque = makePng(64, 64, () => [255, 255, 255, 255]);
  it('accepts only PNG logos with a transparent background', async () => {
    expect((await as(sky).upload('/api/company/profile/logo', 'logo', opaque, 'logo.png')).status).toBe(400);
    expect((await as(sky).upload('/api/company/profile/logo', 'logo', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'logo.jpg')).status).toBe(400);
    const ok = await as(sky).upload('/api/company/profile/logo', 'logo', transparent, 'logo.png');
    expect(ok.status).toBe(201);
    const me = (await as(sky).get('/api/auth/me')).body.data;
    expect(me.company.name).toBe('Skyline Builders Pvt Ltd');
    expect(me.company.logoUrl).toMatch(/\/api\/files\?/);
  });
});

describe('Project closure', () => {
  it('lists closure checks and blocks closing with open items unless acknowledged', async () => {
    const c = (await as(sky).get(`/api/company/projects/${gvr.id}/closure-check`)).body.data;
    expect(c.checks.length).toBeGreaterThan(5);
    const r = await as(sky).post(`/api/company/projects/${gvr.id}/close`, { confirm: true });
    expect(r.status).toBe(400);
  });
});
