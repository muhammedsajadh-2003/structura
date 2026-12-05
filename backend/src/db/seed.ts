/* eslint-disable no-console */
/**
 * Seeds subscription plans, the SaaS owner and (optionally) realistic demo tenants.
 * Demo data is created through the real business services, so ledgers, stock and
 * reports are fully consistent — nothing is inserted "around" the accounting engine.
 */
import { env } from '../config/env';
import { pool, withSystemTx, type Db } from './pool';
import { runMigrations } from './migrate';
import { hashPassword } from '../core/crypto';
import { insert, one } from '../core/sql';
import { serviceCtx } from '../core/service-ctx';
import { demoLogoPng } from '../core/png';
import { storage } from '../core/storage';
import { registerCompany } from '../services/tenant.service';
import { createFinancialAccount } from '../services/ledger.service';
import { buildDummyWebhook, createCheckout, processWebhook } from '../services/subscription.service';
import { createMaterialRequest, dispatchMaterials, confirmDispatchReceipt, openingStock, recordConsumption, reviewMaterialRequest } from '../services/materials.service';
import { createGrn, createPurchaseOrder, createQuotation, createSupplierInvoice, paySupplier, transitionPO } from '../services/procurement.service';
import { approvePayroll, calculatePayroll, createPayrollPeriod, finalizeSheet, giveAdvance, payWages, saveAttendanceSheet } from '../services/labour.service';
import { allocateAdvance, createCustomerInvoice, createExpense, payExpense, recordCustomerPayment, reviewExpense, setMilestonePlan, transferFunds } from '../services/finance.service';
import { createIssue, recordProgress, saveDailyReport } from '../services/siteops.service';

const day = (offset: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - offset); return d; };
const iso = (d: Date) => d.toISOString().slice(0, 10);

async function seedPlans(db: Db) {
  const plans = [
    { name: 'Starter', code: 'STARTER', description: 'For small builders running a few projects.', monthlyPrice: 2999, quarterlyPrice: 8499, annualPrice: 29990, trialDays: 14, displayOrder: 1,
      limits: { maxProjects: 3, maxSites: 6, maxSupervisors: 3, maxStorageMb: 2048 }, features: ['boq', 'payroll'] },
    { name: 'Professional', code: 'PROFESSIONAL', description: 'Full procurement, inventory, costing and reporting for growing firms.', monthlyPrice: 7999, quarterlyPrice: 22999, annualPrice: 79990, trialDays: 14, displayOrder: 2,
      limits: { maxProjects: 15, maxSites: 40, maxSupervisors: 15, maxStorageMb: 20480 }, features: ['boq', 'inventory', 'purchases', 'payroll', 'costing', 'advanced_reports', 'documents', 'exports'] },
    { name: 'Enterprise', code: 'ENTERPRISE', description: 'Unlimited scale, advanced analytics and priority support.', monthlyPrice: 19999, quarterlyPrice: 56999, annualPrice: 199990, trialDays: 30, displayOrder: 3,
      limits: { maxProjects: -1, maxSites: -1, maxSupervisors: -1, maxStorageMb: -1 }, features: ['boq', 'inventory', 'purchases', 'payroll', 'costing', 'advanced_reports', 'documents', 'exports', 'advanced_analytics'] },
  ];
  const out: Record<string, any> = {};
  for (const p of plans) {
    const existing = await one<any>(db, 'select * from app.subscription_plans where code = $1', [p.code]);
    const row = existing ?? await insert(db, 'subscription_plans', { ...p, features: undefined, status: 'PUBLISHED', currency: 'INR' });
    if (!existing) for (const f of p.features) await db.query('insert into app.plan_features (plan_id, feature_key) values ($1,$2)', [row.id, f]);
    out[p.code] = row;
  }
  return out;
}

async function paySubscription(db: Db, companyId: string, userId: string, planId: string, cycle: 'MONTHLY' | 'ANNUAL' | 'QUARTERLY', outcome: 'SUCCESS' | 'FAILED' = 'SUCCESS', backdateDays = 0) {
  const r: any = await createCheckout(db, companyId, userId, planId, cycle);
  const hook = buildDummyWebhook(r.payment.paymentRef, outcome);
  await processWebhook(db, hook.body, hook.signature);
  if (backdateDays) {
    await db.query(`update app.subscription_payments set created_at = now() - make_interval(days => $2), paid_at = case when paid_at is not null then now() - make_interval(days => $2) end,
      period_start = period_start - make_interval(days => $2), period_end = period_end - make_interval(days => $2) where id = $1`, [r.payment.id, backdateDays]);
  }
  return r.payment;
}

async function seedDemo(db: Db, plans: Record<string, any>) {
  // ───────── Tenant 1: Skyline Builders (Professional, active) ─────────
  const sky = await registerCompany(db, { companyName: 'Skyline Builders Pvt Ltd', ownerName: 'Arjun Mehta', email: 'owner@skyline.demo', phone: '+91 98450 11223', password: 'Demo@1234', planId: plans.PROFESSIONAL.id });
  const cid = sky.company.id;
  const ownerId = sky.owner.id;
  await db.query(`update app.companies set legal_name = 'Skyline Builders Private Limited', gstin = '29ABCDE1234F1Z5', pan = 'ABCDE1234F', address = '4th Floor, Prestige Tower, MG Road, Bengaluru 560001',
    website = 'https://skylinebuilders.example', registration_number = 'U45200KA2015PTC080001', bank_name = 'HDFC Bank', bank_account_number = '50200012345678', bank_ifsc = 'HDFC0000123', created_at = now() - interval '200 days' where id = $1`, [cid]);
  const logo = demoLogoPng();
  const logoKey = `companies/${cid}/branding/logo-demo.png`;
  await storage.put(logoKey, logo, 'image/png');
  await db.query('update app.companies set logo_path = $2, storage_used_bytes = storage_used_bytes + $3 where id = $1', [cid, logoKey, logo.length]);
  await paySubscription(db, cid, ownerId, plans.PROFESSIONAL.id, 'MONTHLY', 'SUCCESS', 62);
  await paySubscription(db, cid, ownerId, plans.PROFESSIONAL.id, 'MONTHLY', 'SUCCESS', 31);
  await paySubscription(db, cid, ownerId, plans.PROFESSIONAL.id, 'MONTHLY');

  const ctx = serviceCtx(db, { companyId: cid, userId: ownerId, role: 'COMPANY_OWNER' });
  const pw = await hashPassword('Demo@1234');
  const ravi = await insert(db, 'users', { companyId: cid, role: 'SITE_SUPERVISOR', email: 'ravi@skyline.demo', passwordHash: pw, name: 'Ravi Kumar', phone: '+91 99000 22110', employeeRef: 'SUP-001', joiningDate: iso(day(400)), createdBy: ownerId });
  const priya = await insert(db, 'users', { companyId: cid, role: 'SITE_SUPERVISOR', email: 'priya@skyline.demo', passwordHash: pw, name: 'Priya Sharma', phone: '+91 99000 33445', employeeRef: 'SUP-002', joiningDate: iso(day(250)), createdBy: ownerId });

  const clients = [];
  for (const [i, c] of [['Lakshmi Developers', 'Lakshmi Developers LLP', 'Suresh Rao'], ['Metro Retail Ventures', 'Metro Retail Ventures Pvt Ltd', 'Anita Desai'], ['Mr. Vikram Iyer', null, 'Vikram Iyer']].entries()) {
    clients.push(await insert(db, 'clients', { companyId: cid, code: `CLI-000${i + 1}`, name: c[0], businessName: c[1], contactPerson: c[2], phone: `+91 98860 4${i}210`, email: `contact${i + 1}@client.example`, address: 'Bengaluru, Karnataka', paymentTerms: '15 days from invoice', createdBy: ownerId }));
  }
  await db.query(`insert into app.company_counters (company_id, key, value) values ($1, 'CLI', 3), ($1, 'PRJ', 3), ($1, 'SITE', 4) on conflict do nothing`, [cid]);

  const mkProject = async (code: string, name: string, type: string, clientId: string, contract: number, budget: number, status: string, start: number, end: number, area: number, location: string) => {
    const p = await insert(db, 'projects', { companyId: cid, code, name, type, clientId, contractValue: contract, estimatedBudget: budget, status, startDate: iso(day(start)), expectedEndDate: iso(day(-end)), areaSqft: area, location, description: `${name} — ${type.toLowerCase()} construction project.`, createdBy: ownerId });
    let seq = 0;
    const stages: Record<string, string> = {};
    for (const s of ['Planning', 'Site preparation', 'Excavation', 'Foundation', 'Structural work', 'Masonry', 'Roofing', 'Electrical', 'Plumbing', 'Plastering', 'Flooring', 'Painting', 'Finishing', 'Inspection', 'Handover']) {
      const st = await insert(db, 'project_phases', { companyId: cid, projectId: p.id, name: s, sequence: ++seq, status: seq <= 3 ? 'COMPLETED' : seq <= 5 ? 'IN_PROGRESS' : 'NOT_STARTED' });
      stages[s] = st.id;
    }
    await insert(db, 'warehouses', { companyId: cid, name: `Project Store — ${code}`, type: 'PROJECT', projectId: p.id });
    return { ...p, stages };
  };
  const gvr = await mkProject('PRJ-0001', 'Green Valley Residency', 'RESIDENTIAL', clients[0].id, 48_000_000, 38_500_000, 'ACTIVE', 120, 420, 62000, 'Whitefield, Bengaluru');
  const mcp = await mkProject('PRJ-0002', 'Metro Commercial Plaza', 'COMMERCIAL', clients[1].id, 120_000_000, 96_000_000, 'ACTIVE', 75, 600, 145000, 'Outer Ring Road, Bengaluru');
  const rvr = await mkProject('PRJ-0003', 'Riverside Villa Renovation', 'RENOVATION', clients[2].id, 8_500_000, 6_800_000, 'PLANNING', 5, 150, 4200, 'Sarjapur Road, Bengaluru');

  const mkSite = async (p: any, code: string, name: string, address: string, status = 'ACTIVE') => {
    const s = await insert(db, 'project_sites', { companyId: cid, projectId: p.id, code, name, address, status, siteType: 'Building', startDate: p.startDate, latitude: 12.97 + Math.random() / 10, longitude: 77.59 + Math.random() / 10, instructions: 'Safety helmets mandatory. Material unloading only between 7 AM and 6 PM.', contactInfo: 'Site office: +91 80 4000 1000', createdBy: ownerId });
    await insert(db, 'warehouses', { companyId: cid, name: `Site Store — ${code}`, type: 'SITE', projectId: p.id, siteId: s.id, address });
    return s;
  };
  const sA = await mkSite(gvr, 'SITE-0001', 'GVR — Tower A', 'Plot 12, Whitefield Main Rd');
  const sB = await mkSite(gvr, 'SITE-0002', 'GVR — Tower B', 'Plot 13, Whitefield Main Rd');
  const sM = await mkSite(mcp, 'SITE-0003', 'MCP — Main Block', 'Sy. No 45, ORR, Marathahalli');
  await mkSite(rvr, 'SITE-0004', 'Riverside Villa', '22 Riverside Layout, Sarjapur', 'PLANNING');
  for (const [sup, site] of [[ravi, sA], [ravi, sB], [priya, sM]] as const) {
    await insert(db, 'site_supervisor_assignments', { companyId: cid, siteId: site.id, supervisorId: sup.id, startDate: iso(day(100)), assignedBy: ownerId });
  }
  const raviCtx = serviceCtx(db, { companyId: cid, userId: ravi.id, role: 'SITE_SUPERVISOR' });
  const priyaCtx = serviceCtx(db, { companyId: cid, userId: priya.id, role: 'SITE_SUPERVISOR' });

  // Suppliers & materials
  const sup = async (code: string, name: string, cat: string, terms: number) => insert(db, 'suppliers', { companyId: cid, code, name, category: cat, contactPerson: 'Sales Desk', phone: '+91 80 2222 3333', email: `${code.toLowerCase()}@supplier.example`, gstin: '29AAACS1234A1Z1', paymentTermsDays: terms, address: 'Peenya Industrial Area, Bengaluru', createdBy: ownerId });
  const sCement = await sup('SUP-0001', 'Karnataka Cement Traders', 'Cement', 30);
  const sSteel = await sup('SUP-0002', 'Southern Steel Distributors', 'Steel', 45);
  const sAgg = await sup('SUP-0003', 'Sri Ganesh Sand & Aggregates', 'Aggregates', 15);
  const sBrick = await sup('SUP-0004', 'Deccan Bricks & Blocks', 'Masonry', 30);
  await db.query(`insert into app.company_counters (company_id, key, value) values ($1, 'SUP', 4), ($1, 'MAT', 8), ($1, 'WRK', 10) on conflict do nothing`, [cid]);
  const mat = async (code: string, name: string, category: string, unit: string, rate: number, min: number, supplierId: string, gst = 18) =>
    insert(db, 'materials', { companyId: cid, code, name, category, unit, standardRate: rate, minStock: min, reorderQty: min * 2, preferredSupplierId: supplierId, gstRate: gst, createdBy: ownerId });
  const mCement = await mat('MAT-0001', 'Cement OPC 53 Grade', 'Cement', 'bag', 385, 200, sCement.id, 28);
  const mSteel = await mat('MAT-0002', 'TMT Steel Fe550 12mm', 'Steel', 'kg', 64, 2000, sSteel.id);
  const mSteel8 = await mat('MAT-0003', 'TMT Steel Fe550 8mm', 'Steel', 'kg', 66, 1000, sSteel.id);
  const mSand = await mat('MAT-0004', 'M-Sand (Manufactured)', 'Sand', 'cft', 55, 1500, sAgg.id, 5);
  const mAgg = await mat('MAT-0005', 'Aggregate 20mm', 'Aggregate', 'cft', 48, 1500, sAgg.id, 5);
  const mBrick = await mat('MAT-0006', 'Solid Concrete Block 6"', 'Blocks', 'nos', 42, 3000, sBrick.id, 12);
  const mPaint = await mat('MAT-0007', 'Exterior Emulsion Paint', 'Paint', 'ltr', 310, 50, sBrick.id);
  await mat('MAT-0008', 'PVC Pipe 4" (6m)', 'Plumbing materials', 'nos', 780, 20, sBrick.id);

  // Financial accounts
  const hdfc = await createFinancialAccount(db, cid, ownerId, { name: 'HDFC Current A/c', type: 'BANK', bankName: 'HDFC Bank', accountNumber: '50200012345678', ifsc: 'HDFC0000123', openingBalance: 4_500_000, openingDate: day(130) });
  await createFinancialAccount(db, cid, ownerId, { name: 'Company UPI', type: 'UPI', upiId: 'skyline@hdfcbank', openingBalance: 0, openingDate: day(130) });
  const petty = await one<any>(db, `select id from app.financial_accounts where company_id = $1 and type = 'CASH'`, [cid]);
  await transferFunds(ctx, { fromAccountId: hdfc.id, toAccountId: petty.id, amount: 150_000, date: day(110), reference: 'CHQ 000451', notes: 'Site petty cash' });

  // BOQ (approved) + budget for Green Valley
  const boqItems: Array<[string, string, string, number, string, number, number, number, number, string | null]> = [
    ['Earthwork', 'EW-01', 'Excavation in all soils up to 3m depth', 4200, 'cum', 0, 180, 120, 0, null],
    ['Concrete', 'CC-01', 'PCC 1:4:8 below foundations', 380, 'cum', 3900, 650, 250, 0, null],
    ['Concrete', 'RCC-01', 'RCC M25 for footings, columns, beams & slabs', 6200, 'cum', 5200, 900, 450, 0, null],
    ['Reinforcement', 'ST-01', 'TMT Fe550 reinforcement — cutting, bending & placing', 720000, 'kg', 64, 9, 0, 0, null],
    ['Masonry', 'MS-01', '6" solid block masonry in CM 1:6', 18500, 'sqm', 520, 210, 0, 0, null],
    ['Plastering', 'PL-01', 'Internal plaster 12mm CM 1:4', 52000, 'sqm', 110, 95, 0, 0, null],
    ['Flooring', 'FL-01', 'Vitrified tile flooring 600x600', 38000, 'sqm', 780, 140, 0, 0, null],
    ['Painting', 'PT-01', 'Exterior emulsion two coats over primer', 41000, 'sqm', 95, 55, 0, 0, null],
    ['Electrical', 'EL-01', 'Concealed electrical wiring & fittings', 1, 'LS', 2600000, 900000, 0, 0, null],
    ['Plumbing', 'PB-01', 'Internal plumbing, CP & sanitary fittings', 1, 'LS', 2100000, 650000, 0, 0, null],
  ];
  const { calculateBoq } = await import('../modules/company/boq.routes');
  const items = boqItems.map(([category, itemCode, description, quantity, unit, materialRate, labourRate, equipmentRate, otherRate]) => ({
    category, itemCode, description, quantity, unit, materialRate, labourRate, equipmentRate, otherRate, taxPct: 18, stageId: null, materialId: itemCode === 'ST-01' ? mSteel.id : null,
  }));
  const calc = calculateBoq(items as any, 0, 3);
  const boq = await insert(db, 'boq_versions', { companyId: cid, projectId: gvr.id, title: 'GVR — Main BOQ', version: 1, discountPct: 0, contingencyPct: 3, ...calc.totals, createdBy: ownerId });
  for (const l of calc.lines) await insert(db, 'boq_items', { companyId: cid, boqVersionId: boq.id, sortOrder: l.sortOrder, category: l.category, itemCode: l.itemCode, description: l.description, quantity: l.quantity, unit: l.unit, materialRate: l.materialRate, labourRate: l.labourRate, equipmentRate: l.equipmentRate, otherRate: l.otherRate, unitRate: l.unitRate, baseAmount: l.baseAmount, taxPct: l.taxPct, taxAmount: l.taxAmount, total: l.total, materialId: l.materialId });
  await db.query(`update app.boq_versions set status = 'APPROVED', approved_by = $2, approved_at = now() - interval '100 days' where id = $1`, [boq.id, ownerId]);
  const budget = await insert(db, 'project_budgets', { companyId: cid, projectId: gvr.id, version: 1, reason: 'Original budget (from BOQ v1)', total: 38_500_000, createdBy: ownerId });
  for (const [cat, amt, site] of [['MATERIAL', 21_500_000, sA.id], ['MATERIAL', 0, null], ['LABOUR', 9_800_000, null], ['EQUIPMENT', 3_200_000, null], ['TRANSPORT', 900_000, null], ['SITE_OPERATIONS', 1_800_000, null], ['OTHER', 1_300_000, null]] as const) {
    if (amt) await insert(db, 'budget_lines', { companyId: cid, budgetId: budget.id, projectId: gvr.id, siteId: site, category: cat, amount: amt });
  }
  const mcpBudget = await insert(db, 'project_budgets', { companyId: cid, projectId: mcp.id, version: 1, reason: 'Original budget', total: 96_000_000, createdBy: ownerId });
  for (const [cat, amt] of [['MATERIAL', 55_000_000], ['LABOUR', 24_000_000], ['EQUIPMENT', 9_000_000], ['TRANSPORT', 2_500_000], ['SITE_OPERATIONS', 3_500_000], ['OTHER', 2_000_000]] as const) {
    await insert(db, 'budget_lines', { companyId: cid, budgetId: mcpBudget.id, projectId: mcp.id, category: cat, amount: amt });
  }

  // Opening stock in main warehouse
  const mainWh = await one<any>(db, `select id from app.warehouses where company_id = $1 and type = 'COMPANY'`, [cid]);
  await openingStock(ctx, { warehouseId: mainWh.id, items: [{ materialId: mCement.id, quantity: 600, unitCost: 380 }, { materialId: mSteel.id, quantity: 8000, unitCost: 62 }, { materialId: mBrick.id, quantity: 6000, unitCost: 41 }, { materialId: mPaint.id, quantity: 120, unitCost: 300 }] });

  // Procurement cycle: quotations → PO → GRN → invoice → payment
  await createQuotation(ctx, { supplierId: sCement.id, projectId: gvr.id, reference: 'KCT/Q/118', quoteDate: day(96), transportCost: 4000, deliveryDays: 3, items: [{ materialId: mCement.id, quantity: 1500, unitRate: 372, discountPct: 1, gstPct: 28 }] });
  const q2 = await createQuotation(ctx, { supplierId: sAgg.id, projectId: gvr.id, reference: 'SGA/77', quoteDate: day(96), transportCost: 0, deliveryDays: 2, items: [{ materialId: mCement.id, quantity: 1500, unitRate: 379, discountPct: 0, gstPct: 28 }] });
  await db.query(`update app.supplier_quotations set status = 'REJECTED' where id = $1`, [q2.id]);
  const po1 = await createPurchaseOrder(ctx, { supplierId: sCement.id, projectId: gvr.id, deliveryWarehouseId: mainWh.id, orderDate: day(95), expectedDelivery: day(92), transportCost: 4000, terms: '30 days credit', items: [{ materialId: mCement.id, quantity: 1500, unitRate: 372, discountPct: 1, gstPct: 28 }] });
  await transitionPO(ctx, po1.id, 'APPROVE');
  await transitionPO(ctx, po1.id, 'ISSUE');
  const po1Item = await one<any>(db, 'select id from app.purchase_order_items where po_id = $1', [po1.id]);
  await createGrn(ctx, { purchaseOrderId: po1.id, receivedDate: day(92), remarks: 'Received in good condition', items: [{ poItemId: po1Item.id, receivedQty: 1500, acceptedQty: 1480, damagedQty: 20, qualityRemarks: '20 bags torn' }] });
  const si1 = await createSupplierInvoice(ctx, { supplierId: sCement.id, invoiceNumber: 'KCT/2026/4471', invoiceDate: day(91), purchaseOrderId: po1.id, costCategory: 'MATERIAL', subtotal: 549_120, taxAmount: 153_754 });
  await paySupplier(ctx, { supplierInvoiceId: si1.id, financialAccountId: hdfc.id, amount: 400_000, date: day(70), method: 'BANK_TRANSFER', reference: 'NEFT N123456' });

  const po2 = await createPurchaseOrder(ctx, { supplierId: sSteel.id, projectId: mcp.id, siteId: sM.id, deliveryWarehouseId: (await one<any>(db, `select id from app.warehouses where site_id = $1`, [sM.id])).id, orderDate: day(60), expectedDelivery: day(55), transportCost: 12000, items: [{ materialId: mSteel.id, quantity: 25000, unitRate: 63, discountPct: 2, gstPct: 18 }, { materialId: mSteel8.id, quantity: 8000, unitRate: 65, discountPct: 2, gstPct: 18 }] });
  await transitionPO(ctx, po2.id, 'APPROVE');
  await transitionPO(ctx, po2.id, 'ISSUE');
  const po2Items = await db.query('select id, material_id from app.purchase_order_items where po_id = $1', [po2.id]);
  await createGrn(priyaCtx, { purchaseOrderId: po2.id, receivedDate: day(55), remarks: 'Partial delivery — balance next week', items: po2Items.rows.map((r: any) => ({ poItemId: r.id, receivedQty: r.material_id === mSteel.id ? 18000 : 8000, acceptedQty: r.material_id === mSteel.id ? 18000 : 8000, damagedQty: 0 })) });
  const si2 = await createSupplierInvoice(ctx, { supplierId: sSteel.id, invoiceNumber: 'SSD-INV-9081', invoiceDate: day(54), purchaseOrderId: po2.id, costCategory: 'MATERIAL', subtotal: 1_635_000, taxAmount: 294_300 });
  await paySupplier(ctx, { supplierInvoiceId: si2.id, financialAccountId: hdfc.id, amount: 1_929_300, date: day(30), method: 'BANK_TRANSFER', reference: 'RTGS R778812' });

  const po3 = await createPurchaseOrder(ctx, { supplierId: sAgg.id, projectId: gvr.id, deliveryWarehouseId: mainWh.id, orderDate: day(20), expectedDelivery: day(15), transportCost: 0, items: [{ materialId: mSand.id, quantity: 6000, unitRate: 54, discountPct: 0, gstPct: 5 }, { materialId: mAgg.id, quantity: 5000, unitRate: 47, discountPct: 0, gstPct: 5 }] });
  await transitionPO(ctx, po3.id, 'APPROVE');
  await transitionPO(ctx, po3.id, 'ISSUE');
  const po3Items = await db.query('select id from app.purchase_order_items where po_id = $1', [po3.id]);
  await createGrn(ctx, { purchaseOrderId: po3.id, receivedDate: day(15), items: po3Items.rows.map((r: any) => ({ poItemId: r.id, receivedQty: r.id ? 5000 : 0, acceptedQty: 5000, damagedQty: 0 })) });
  await createSupplierInvoice(ctx, { supplierId: sAgg.id, invoiceNumber: 'SGA-1192', invoiceDate: day(14), purchaseOrderId: po3.id, costCategory: 'MATERIAL', subtotal: 505_000, taxAmount: 25_250 });
  await createSupplierInvoice(ctx, { supplierId: sBrick.id, invoiceNumber: 'DBB-RENT-22', invoiceDate: day(40), projectId: gvr.id, siteId: sA.id, costCategory: 'EQUIPMENT', subtotal: 185_000, taxAmount: 33_300, notes: 'Scaffolding & mixer rental — 2 months' });
  const draftPo = await createPurchaseOrder(ctx, { supplierId: sBrick.id, projectId: gvr.id, deliveryWarehouseId: mainWh.id, orderDate: day(1), expectedDelivery: day(-5), transportCost: 2500, items: [{ materialId: mBrick.id, quantity: 8000, unitRate: 41.5, discountPct: 0, gstPct: 12 }] });
  void draftPo;

  // Material requests → dispatch → receipt → consumption (supervisor flows)
  const mr1: any = await createMaterialRequest(raviCtx, { siteId: sA.id, requiredDate: day(85), priority: 'HIGH', workCategory: 'Foundation', reason: 'Footing concrete for grid A1–A6', items: [{ materialId: mCement.id, quantity: 600 }, { materialId: mSteel.id, quantity: 5000 }, { materialId: mSand.id, quantity: 1200 }], submit: true });
  await db.query('update app.material_requests set created_at = now() - interval \'88 days\', request_date = $2 where id = $1', [mr1.id, iso(day(88))]);
  const mr1Items = await db.query('select id, material_id, requested_qty from app.material_request_items where request_id = $1', [mr1.id]);
  await reviewMaterialRequest(ctx, mr1.id, { action: 'APPROVE', notes: 'Sand will follow from the next purchase', items: mr1Items.rows.map((r: any) => ({ itemId: r.id, approvedQty: r.material_id === mSand.id ? 0 : Number(r.requested_qty) })) });
  const dsp1: any = await dispatchMaterials(ctx, mr1.id, { fromWarehouseId: mainWh.id, vehicle: 'KA-01-AB-4521', items: mr1Items.rows.filter((r: any) => r.material_id !== mSand.id).map((r: any) => ({ itemId: r.id, quantity: Number(r.requested_qty) })) });
  const dsp1Items = await db.query('select id, quantity, material_id from app.material_dispatch_items where dispatch_id = $1', [dsp1.id]);
  await confirmDispatchReceipt(raviCtx, dsp1.id, { remarks: '5 bags damaged in transit', items: dsp1Items.rows.map((r: any) => ({ dispatchItemId: r.id, receivedQty: r.material_id === mCement.id ? Number(r.quantity) - 5 : Number(r.quantity), damagedQty: r.material_id === mCement.id ? 5 : 0 })) });

  const mr2: any = await createMaterialRequest(raviCtx, { siteId: sB.id, requiredDate: day(10), priority: 'MEDIUM', workCategory: 'Masonry', reason: 'Block work level 2', items: [{ materialId: mBrick.id, quantity: 3500 }, { materialId: mCement.id, quantity: 150 }, { materialId: mSand.id, quantity: 900 }], submit: true });
  const mr2Items = await db.query('select id, requested_qty from app.material_request_items where request_id = $1', [mr2.id]);
  await reviewMaterialRequest(ctx, mr2.id, { action: 'APPROVE', items: mr2Items.rows.map((r: any) => ({ itemId: r.id, approvedQty: Number(r.requested_qty) })) });
  await dispatchMaterials(ctx, mr2.id, { fromWarehouseId: mainWh.id, vehicle: 'KA-03-MN-9087', items: mr2Items.rows.map((r: any) => ({ itemId: r.id, quantity: Number(r.requested_qty) })) });
  await createMaterialRequest(priyaCtx, { siteId: sM.id, requiredDate: day(-3), priority: 'CRITICAL', workCategory: 'Structural work', reason: 'Slab casting level 4 — urgent', items: [{ materialId: mCement.id, quantity: 400 }, { materialId: mAgg.id, quantity: 1800 }], submit: true });
  await createMaterialRequest(raviCtx, { siteId: sA.id, requiredDate: day(-7), priority: 'LOW', workCategory: 'Painting', reason: 'Sample panels', items: [{ materialId: mPaint.id, quantity: 40 }], submit: true });

  const consumptionPlan: Array<[any, any, number, Array<[string, number, number]>]> = [
    [raviCtx, sA, 80, [[mCement.id, 180, 4], [mSteel.id, 1800, 35]]],
    [raviCtx, sA, 62, [[mCement.id, 160, 3], [mSteel.id, 1500, 20]]],
    [raviCtx, sA, 41, [[mCement.id, 120, 2], [mSteel.id, 1100, 15]]],
    [priyaCtx, sM, 50, [[mSteel.id, 6500, 80], [mSteel8.id, 2400, 30]]],
    [priyaCtx, sM, 28, [[mSteel.id, 5200, 60], [mSteel8.id, 2100, 25]]],
    [priyaCtx, sM, 6, [[mSteel.id, 2800, 30]]],
    [raviCtx, sA, 12, [[mCement.id, 90, 2], [mSteel.id, 400, 5]]],
  ];
  for (const [c, s, ago, list] of consumptionPlan) {
    await recordConsumption(c, { siteId: s.id, date: day(ago), stageId: gvr.stages['Foundation'] && s.projectId === gvr.id ? gvr.stages['Foundation'] : mcp.stages['Structural work'], workCategory: s.projectId === gvr.id ? 'Foundation' : 'Structural work', remarks: 'Daily consumption', items: list.map(([materialId, quantity, wastage]) => ({ materialId, quantity, wastage })) });
  }

  // Tasks & progress
  const mkTask = async (p: any, site: any, stage: string, title: string, supId: string | null, start: number, due: number, pct: number, status: string, priority = 'MEDIUM', qty?: number, unit?: string) =>
    insert(db, 'project_tasks', { companyId: cid, projectId: p.id, siteId: site.id, stageId: p.stages[stage], title, supervisorId: supId, startDate: iso(day(start)), dueDate: iso(day(due)), completionPct: pct, status, priority, expectedQuantity: qty, unit, createdBy: ownerId, isMilestone: false });
  await mkTask(gvr, sA, 'Excavation', 'Bulk excavation — Tower A', ravi.id, 115, 95, 100, 'COMPLETED', 'HIGH', 2100, 'cum');
  const tFootA = await mkTask(gvr, sA, 'Foundation', 'Isolated footings grid A1–A12', ravi.id, 92, 40, 100, 'COMPLETED', 'HIGH', 240, 'cum');
  const tColA = await mkTask(gvr, sA, 'Structural work', 'Ground floor columns & beams', ravi.id, 40, -10, 65, 'IN_PROGRESS', 'HIGH', 180, 'cum');
  await mkTask(gvr, sA, 'Structural work', 'First floor slab', ravi.id, 5, -35, 0, 'NOT_STARTED', 'MEDIUM', 150, 'cum');
  await mkTask(gvr, sB, 'Foundation', 'Raft foundation — Tower B', ravi.id, 60, 5, 80, 'IN_PROGRESS', 'CRITICAL', 410, 'cum');
  await mkTask(gvr, sB, 'Masonry', 'Block masonry level 1', null, 8, -25, 10, 'IN_PROGRESS', 'MEDIUM', 2200, 'sqm');
  await mkTask(mcp, sM, 'Structural work', 'Level 3 slab casting', priya.id, 35, 12, 100, 'COMPLETED', 'HIGH', 520, 'cum');
  const tL4 = await mkTask(mcp, sM, 'Structural work', 'Level 4 columns & slab', priya.id, 12, -18, 45, 'BLOCKED', 'CRITICAL', 540, 'cum');
  await mkTask(mcp, sM, 'Electrical', 'Conduiting basement levels', priya.id, 20, -30, 30, 'IN_PROGRESS', 'LOW');
  await db.query(`update app.projects set completion_pct = 34 where id = $1`, [gvr.id]);
  await db.query(`update app.projects set completion_pct = 27 where id = $1`, [mcp.id]);
  await recordProgress(raviCtx, { siteId: sA.id, taskId: tColA.id, workDate: day(2), description: 'Shuttering and reinforcement for columns C7–C12 completed; concreting done for C1–C6.', quantityCompleted: 28, unit: 'cum', completionPct: 65, workersInvolved: 14, photoIds: [] });
  await recordProgress(raviCtx, { siteId: sA.id, taskId: tFootA.id, workDate: day(40), description: 'All footings cast and cured.', quantityCompleted: 240, unit: 'cum', completionPct: 100, photoIds: [] });
  await recordProgress(priyaCtx, { siteId: sM.id, taskId: tL4.id, workDate: day(1), description: 'Slab casting postponed — ready-mix plant breakdown and cement shortage.', completionPct: 45, photoIds: [], delay: { reason: 'MATERIAL_SHORTAGE', expectedDays: 4, requiredAction: 'Expedite cement request MR for level 4' } });

  // Workers, attendance (finalized), payroll
  const crew: Array<[string, string, number, number, any]> = [
    ['Ramesh Gowda', 'Mason', 950, 150, sA], ['Mohammed Irfan', 'Mason', 950, 150, sA], ['Suresh Naik', 'Carpenter', 900, 140, sA], ['Basavaraj', 'Helper', 650, 90, sA],
    ['Anil Patil', 'Mason', 920, 145, sB], ['Kiran Shetty', 'Helper', 650, 90, sB], ['Joseph D\'Souza', 'Electrician', 1100, 170, sM], ['Harish Kumar', 'Welder', 1050, 160, sM],
    ['Venkatesh', 'Helper', 650, 90, sM], ['Lakshman Rao', 'Plumber', 1000, 150, sM],
  ];
  const workers = [];
  for (const [i, [name, category, wage, ot, site]] of crew.entries()) {
    workers.push(await insert(db, 'workers', { companyId: cid, code: `WRK-${String(i + 1).padStart(4, '0')}`, name, category, dailyWage: wage, overtimeRatePerHour: ot, siteId: site.id, joiningDate: iso(day(200 - i * 7)), phone: `+91 90000 1${String(i).padStart(4, '0')}`, createdBy: ownerId }));
  }
  const periodStart = day(30);
  const periodEnd = day(16);
  const statuses = ['PRESENT', 'PRESENT', 'PRESENT', 'PRESENT', 'HALF_DAY', 'PRESENT', 'ABSENT'];
  for (let ago = 30; ago >= 1; ago--) {
    const date = day(ago);
    if (date.getDay() === 0) continue;
    for (const [c, site] of [[raviCtx, sA], [raviCtx, sB], [priyaCtx, sM]] as const) {
      const ws = workers.filter((w) => w.siteId === site.id);
      const sheet: any = await saveAttendanceSheet(c, { siteId: site.id, date, submit: true, entries: ws.map((w, i) => ({ workerId: w.id, status: statuses[(ago + i) % statuses.length], overtimeHours: (ago + i) % 5 === 0 ? 2 : 0 })) });
      if (ago >= 3) await finalizeSheet(ctx, sheet.id, 'FINALIZE');
    }
  }
  await giveAdvance(ctx, { workerId: workers[0].id, projectId: gvr.id, financialAccountId: petty.id, amount: 3000, date: day(28), method: 'CASH', notes: 'Festival advance' });
  const period: any = await createPayrollPeriod(ctx, { name: `Wages ${iso(periodStart)} to ${iso(periodEnd)}`, startDate: periodStart, endDate: periodEnd });
  await calculatePayroll(ctx, period.id);
  await approvePayroll(ctx, period.id);
  const recs = await db.query('select id, net_payable from app.wage_records where payroll_period_id = $1 order by net_payable desc', [period.id]);
  for (const [i, r] of recs.rows.entries()) {
    if (i < 6) await payWages(ctx, { wageRecordId: r.id, financialAccountId: i % 2 ? petty.id : hdfc.id, amount: Number(r.net_payable), date: day(14), method: i % 2 ? 'CASH' : 'BANK_TRANSFER' });
    else if (i === 6) await payWages(ctx, { wageRecordId: r.id, financialAccountId: petty.id, amount: Math.round(Number(r.net_payable) / 2), date: day(14), method: 'CASH' });
  }
  const period2: any = await createPayrollPeriod(ctx, { name: `Wages ${iso(day(15))} to ${iso(day(3))}`, startDate: day(15), endDate: day(3) });
  await calculatePayroll(ctx, period2.id);

  // Expenses
  const cat = async (name: string) => (await one<any>(db, 'select id from app.expense_categories where company_id = $1 and name = $2', [cid, name])).id;
  const e1: any = await createExpense(raviCtx, { siteId: sA.id, categoryId: await cat('Fuel'), description: 'Diesel for DG set — 120 L', date: day(26), amount: 11_400, taxAmount: 0, paymentMethod: 'CASH', paidTo: 'Indian Oil, Whitefield', submit: true });
  await reviewExpense(ctx, e1.id, { action: 'APPROVE', notes: 'OK' });
  await payExpense(ctx, e1.id, { financialAccountId: petty.id, amount: 11_400, date: day(25), method: 'CASH' });
  const e2: any = await createExpense(raviCtx, { siteId: sB.id, categoryId: await cat('Loading & unloading'), description: 'Unloading 3,500 blocks', date: day(9), amount: 4_200, taxAmount: 0, paymentMethod: 'CASH', paidTo: 'Local labour', submit: true });
  await reviewExpense(ctx, e2.id, { action: 'APPROVE' });
  await createExpense(priyaCtx, { siteId: sM.id, categoryId: await cat('Food'), description: 'Refreshments for night slab pour crew', date: day(2), amount: 2_850, taxAmount: 0, paymentMethod: 'UPI', paidTo: 'Annapoorna Caterers', submit: true });
  await createExpense(priyaCtx, { siteId: sM.id, categoryId: await cat('Transportation'), description: 'Tractor hire for debris removal', date: day(1), amount: 6_500, taxAmount: 0, paymentMethod: 'CASH', paidTo: 'Shiva Transports', submit: true });
  const e5: any = await createExpense(raviCtx, { siteId: sA.id, categoryId: await cat('Water'), description: 'Water tanker x 6', date: day(5), amount: 5_400, taxAmount: 0, paymentMethod: 'CASH', paidTo: 'Tanker supplier', submit: true });
  await reviewExpense(ctx, e5.id, { action: 'REQUEST_CORRECTION', notes: 'Please attach the tanker receipts' });
  for (const [ago, desc, amt, catName, project, site] of [[100, 'Site office setup & furniture', 86_000, 'Office expenses', gvr, sA], [65, 'Structural consultant fee', 175_000, 'Professional services', mcp, sM], [33, 'Electricity connection deposit', 45_000, 'Electricity', mcp, sM], [18, 'Crane rental — 6 days', 132_000, 'Equipment rental', mcp, sM]] as const) {
    await createExpense(ctx, { projectId: project.id, siteId: site.id, categoryId: await cat(catName), description: desc, date: day(ago), amount: amt, taxAmount: Math.round(amt * 0.18), paymentMethod: 'BANK_TRANSFER', paidTo: 'Vendor', submit: true }, { financialAccountId: hdfc.id, reference: `NEFT-${ago}` });
  }

  // Milestones, invoices & receipts
  await setMilestonePlan(ctx, { projectId: gvr.id, reason: 'Contract milestones', milestones: [
    { name: 'Booking advance', percentage: 10, dueDate: day(110) }, { name: 'Foundation complete', percentage: 20, dueDate: day(30) },
    { name: 'Structure complete', percentage: 30, dueDate: day(-150) }, { name: 'Roofing complete', percentage: 20, dueDate: day(-280) }, { name: 'Handover', percentage: 20, dueDate: day(-420) },
  ] });
  const ms = await db.query('select id, amount, name from app.project_milestones where project_id = $1 and active order by sequence', [gvr.id]);
  const inv1: any = await createCustomerInvoice(ctx, { clientId: clients[0].id, projectId: gvr.id, milestoneId: ms.rows[0].id, invoiceDate: day(105), dueDate: day(90), discountAmount: 0, issue: true, items: [{ description: `Milestone: ${ms.rows[0].name} (10%)`, quantity: 1, unitPrice: Number(ms.rows[0].amount), taxPct: 18 }] });
  await recordCustomerPayment(ctx, { projectId: gvr.id, customerInvoiceId: inv1.id, financialAccountId: hdfc.id, amount: Number(inv1.total), date: day(96), method: 'BANK_TRANSFER', reference: 'RTGS LD-4411' });
  const inv2: any = await createCustomerInvoice(ctx, { clientId: clients[0].id, projectId: gvr.id, milestoneId: ms.rows[1].id, invoiceDate: day(35), dueDate: day(20), discountAmount: 0, issue: true, items: [{ description: `Milestone: ${ms.rows[1].name} (20%)`, quantity: 1, unitPrice: Number(ms.rows[1].amount), taxPct: 18 }] });
  await recordCustomerPayment(ctx, { projectId: gvr.id, customerInvoiceId: inv2.id, financialAccountId: hdfc.id, amount: 6_000_000, date: day(18), method: 'BANK_TRANSFER', reference: 'RTGS LD-5120' });
  const adv: any = await recordCustomerPayment(ctx, { projectId: mcp.id, clientId: clients[1].id, type: 'ADVANCE', financialAccountId: hdfc.id, amount: 15_000_000, date: day(72), method: 'BANK_TRANSFER', reference: 'MRV-ADV-01', description: 'Mobilisation advance' });
  const inv3: any = await createCustomerInvoice(ctx, { clientId: clients[1].id, projectId: mcp.id, invoiceDate: day(25), dueDate: day(10), discountAmount: 0, issue: true, items: [{ description: 'RA Bill 1 — Substructure & level 1–3 frame', quantity: 1, unitPrice: 14_500_000, taxPct: 18 }] });
  await allocateAdvance(ctx, adv.id, { customerInvoiceId: inv3.id, amount: 10_000_000 });
  await createCustomerInvoice(ctx, { clientId: clients[2].id, projectId: rvr.id, invoiceDate: day(2), dueDate: day(-13), discountAmount: 0, issue: false, items: [{ description: 'Design & mobilisation charges', quantity: 1, unitPrice: 425_000, taxPct: 18 }] });
  await insert(db, 'variation_orders', { companyId: cid, projectId: gvr.id, voNumber: `VO-${new Date().getFullYear()}-00001`, description: 'Additional basement waterproofing', amount: 1_250_000, voDate: iso(day(20)), createdBy: ownerId });

  // Daily reports & issues
  for (const [c, s, ago, submitted] of [[raviCtx, sA, 3, true], [raviCtx, sA, 2, true], [raviCtx, sB, 2, true], [priyaCtx, sM, 1, true], [raviCtx, sA, 1, false]] as const) {
    await saveDailyReport(c, { siteId: s.id, reportDate: day(ago), weather: ago % 2 ? 'Sunny, 31°C' : 'Partly cloudy', workingHours: '8:00 AM – 6:00 PM', stages: 'Structural work', workPerformed: 'Column reinforcement, shuttering and concreting as planned.', workCompleted: 'Columns C1–C6 cast', quantityCompleted: '28 cum concrete', workersPresent: 12, workersAbsent: 2, materialsConsumed: 'Cement 90 bags, Steel 400 kg', materialsReceived: '', equipmentUsed: 'Concrete mixer, vibrator, bar bender', issues: '', delays: '', safetyObservations: 'All workers wearing PPE. Barricading at slab edges checked.', nextDayPlan: 'Shuttering for beams B1–B8', remarks: '', photoIds: [], submit: submitted });
  }
  const dsr = await one<any>(db, `select id from app.daily_site_reports where site_id = $1 order by report_date asc limit 1`, [sA.id]);
  await db.query(`update app.daily_site_reports set status = 'APPROVED', reviewed_by = $2, reviewed_at = now(), review_notes = 'Good progress' where id = $1`, [dsr.id, ownerId]);
  await createIssue(priyaCtx, { siteId: sM.id, title: 'Ready-mix plant breakdown', category: 'EQUIPMENT', description: 'RMC supplier plant down for 2 days; level 4 slab pour on hold.', priority: 'CRITICAL', requiredAction: 'Arrange alternate RMC vendor', photoIds: [] });
  await createIssue(raviCtx, { siteId: sA.id, title: 'Water seepage in excavation pit', category: 'QUALITY', description: 'Groundwater seepage observed near grid A9 after overnight rain.', priority: 'HIGH', requiredAction: 'Dewatering pump required', photoIds: [] });
  await createIssue(raviCtx, { siteId: sB.id, title: 'Missing edge protection at level 1', category: 'SAFETY', description: 'Temporary railing removed by subcontractor.', priority: 'MEDIUM', photoIds: [] });

  // ───────── Tenant 2: Apex Infra (trial, Starter) — used for isolation tests ─────────
  const apex = await registerCompany(db, { companyName: 'Apex Infra Projects', ownerName: 'Neha Kapoor', email: 'owner@apex.demo', phone: '+91 98111 22334', password: 'Demo@1234', planId: plans.STARTER.id });
  const apexCtx = serviceCtx(db, { companyId: apex.company.id, userId: apex.owner.id, role: 'COMPANY_OWNER' });
  const apexP = await insert(db, 'projects', { companyId: apex.company.id, code: 'PRJ-0001', name: 'Highway Service Road Package 3', type: 'INFRASTRUCTURE', contractValue: 22_000_000, estimatedBudget: 18_000_000, status: 'ACTIVE', startDate: iso(day(20)), createdBy: apex.owner.id });
  await insert(db, 'project_sites', { companyId: apex.company.id, projectId: apexP.id, code: 'SITE-0001', name: 'Chainage 12–18 km', status: 'ACTIVE', createdBy: apex.owner.id });
  await insert(db, 'users', { companyId: apex.company.id, role: 'SITE_SUPERVISOR', email: 'sup@apex.demo', passwordHash: pw, name: 'Mahesh Yadav', createdBy: apex.owner.id });
  void apexCtx;

  // ───────── Additional tenants for platform analytics ─────────
  const extra: Array<[string, string, string, string, number, 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'PAST_DUE' | 'TRIAL', 'MONTHLY' | 'ANNUAL']> = [
    ['Urban Nest Constructions', 'Rahul Verma', 'owner@urbannest.demo', 'ENTERPRISE', 160, 'ACTIVE', 'ANNUAL'],
    ['Coastal Homes & Infra', 'Fatima Sheikh', 'owner@coastal.demo', 'PROFESSIONAL', 140, 'ACTIVE', 'MONTHLY'],
    ['BuildRight Contractors', 'Gopal Reddy', 'owner@buildright.demo', 'STARTER', 110, 'SUSPENDED', 'MONTHLY'],
    ['Sunrise Realty Works', 'Divya Nair', 'owner@sunrise.demo', 'STARTER', 85, 'EXPIRED', 'MONTHLY'],
    ['Pinnacle Structures', 'Imran Khan', 'owner@pinnacle.demo', 'PROFESSIONAL', 45, 'PAST_DUE', 'MONTHLY'],
    ['Heritage Interiors', 'Kavya Menon', 'owner@heritage.demo', 'STARTER', 8, 'TRIAL', 'MONTHLY'],
  ];
  for (const [name, ownerName, email, plan, ageDays, state, cycle] of extra) {
    const r = await registerCompany(db, { companyName: name, ownerName, email, phone: '+91 90000 00000', password: 'Demo@1234', planId: plans[plan].id });
    await db.query(`update app.companies set created_at = now() - make_interval(days => $2) where id = $1`, [r.company.id, ageDays]);
    await db.query(`update app.subscription_events set created_at = now() - make_interval(days => $2) where company_id = $1`, [r.company.id, ageDays]);
    if (state === 'TRIAL') continue;
    if (state === 'EXPIRED') {
      await db.query(`update app.subscriptions set status = 'EXPIRED', trial_ends_at = now() - interval '60 days', current_period_end = now() - interval '60 days' where company_id = $1`, [r.company.id]);
      continue;
    }
    const months = cycle === 'ANNUAL' ? [ageDays - 14] : Array.from({ length: Math.max(1, Math.floor((ageDays - 14) / 30)) }, (_, i) => ageDays - 14 - i * 30).filter((d) => d > 0);
    for (const ago of months) await paySubscription(db, r.company.id, r.owner.id, plans[plan].id, cycle, 'SUCCESS', ago);
    if (state === 'PAST_DUE') {
      await paySubscription(db, r.company.id, r.owner.id, plans[plan].id, cycle, 'FAILED');
      await db.query(`update app.subscriptions set status = 'PAST_DUE', current_period_end = now() - interval '2 days' where company_id = $1`, [r.company.id]);
    }
    if (state === 'SUSPENDED') await db.query(`update app.companies set status = 'SUSPENDED', status_reason = 'Repeated payment failures' where id = $1`, [r.company.id]);
  }
  await insert(db, 'support_tickets', { ticketNumber: 'TKT-00001', companyId: cid, createdBy: ownerId, subject: 'Need help configuring GST on invoices', description: 'How do we set a different GST rate for works contract services?', priority: 'MEDIUM' });
  await db.query(`select setval('app.seq_ticket', 1)`);
  await insert(db, 'platform_announcements', { title: 'New: Project costing forecasts', body: 'Forecast final cost and committed cost are now available in Project Costing.', level: 'INFO', active: true });
  console.log('  ✔ demo tenants seeded');
}

async function main() {
  await runMigrations(undefined, true);
  await withSystemTx(async (db) => {
    const plans = await seedPlans(db);
    console.log('  ✔ subscription plans');
    const owner = await one<any>(db, `select id from app.users where role = 'SAAS_OWNER' and lower(email) = lower($1)`, [env.SAAS_OWNER_EMAIL]);
    if (!owner) {
      await insert(db, 'users', { role: 'SAAS_OWNER', email: env.SAAS_OWNER_EMAIL, passwordHash: await hashPassword(env.SAAS_OWNER_PASSWORD), name: 'Platform Owner' });
      console.log(`  ✔ SaaS owner ${env.SAAS_OWNER_EMAIL}`);
    }
    const hasDemo = await one(db, `select 1 from app.users where email = 'owner@skyline.demo'`);
    if (env.SEED_DEMO_DATA && !hasDemo) await seedDemo(db, plans);
  });
  await pool.end();
  console.log('Seed complete.');
}

main().catch(async (e) => {
  console.error(e);
  await pool.end();
  process.exit(1);
});
