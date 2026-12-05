import { z } from 'zod';
import * as C from './constants';

const id = z.string().min(1);
const optId = z.string().min(1).optional().nullable();
const money = z.coerce.number().min(0).max(1e12).refine((v) => Math.round(v * 100) === +(v * 100).toFixed(4), 'Max 2 decimals');
const qty = z.coerce.number().min(0).max(1e10);
const posQty = z.coerce.number().positive().max(1e10);
const pct = z.coerce.number().min(0).max(100);
const date = z.coerce.date();
const optDate = z.coerce.date().optional().nullable();
const str = (max = 200) => z.string().trim().max(max);
const optStr = (max = 2000) => z.string().trim().max(max).optional().nullable();
const email = z.string().trim().toLowerCase().email();
const phone = z.string().trim().regex(/^[0-9+\-\s()]{6,20}$/, 'Invalid phone').optional().nullable().or(z.literal(''));
const gstin = z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z0-9]{13}$/, 'Invalid GSTIN').optional().nullable().or(z.literal(''));
const password = z.string().min(8, 'At least 8 characters').max(128)
  .regex(/[A-Z]/, 'Needs an uppercase letter').regex(/[0-9]/, 'Needs a number');

// ───────────── Auth ─────────────
export const loginSchema = z.object({ email, password: z.string().min(1).max(128), mfaCode: optStr(10) });
export const registerCompanySchema = z.object({
  companyName: str(150).min(2),
  ownerName: str(120).min(2),
  email,
  phone: z.string().trim().regex(/^[0-9+\-\s()]{6,20}$/, 'Invalid phone'),
  password,
  planId: optId,
});
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: password });
export const profileSchema = z.object({ name: str(120).min(2), phone });

// ───────────── Platform (SaaS owner) ─────────────
export const planSchema = z.object({
  name: str(80).min(2),
  code: str(30).min(2).regex(/^[A-Z0-9_]+$/, 'Uppercase letters, digits, underscore'),
  description: optStr(500),
  monthlyPrice: money,
  quarterlyPrice: money.optional().nullable(),
  annualPrice: money,
  currency: str(3).default('INR'),
  trialDays: z.coerce.number().int().min(0).max(90).default(14),
  status: z.enum(C.PLAN_STATUSES).default('DRAFT'),
  displayOrder: z.coerce.number().int().min(0).default(0),
  limits: z.object({
    maxProjects: z.coerce.number().int().min(0),
    maxSites: z.coerce.number().int().min(0),
    maxSupervisors: z.coerce.number().int().min(0),
    maxStorageMb: z.coerce.number().int().min(0),
  }),
  features: z.array(z.string()).default([]),
});
export const companyStatusSchema = z.object({ status: z.enum(C.COMPANY_STATUSES), reason: str(500).min(3) });
export const extendSchema = z.object({ days: z.coerce.number().int().min(1).max(365), reason: str(500).min(3) });
export const adminChangePlanSchema = z.object({ planId: id, billingCycle: z.enum(C.BILLING_CYCLES), reason: str(500).min(3) });
export const announcementSchema = z.object({ title: str(150).min(3), body: str(3000).min(3), level: z.enum(['INFO', 'WARNING', 'CRITICAL']).default('INFO'), active: z.boolean().default(true) });
export const platformSettingsSchema = z.record(z.string(), z.any());
export const ticketSchema = z.object({ subject: str(200).min(3), description: str(5000).min(5), priority: z.enum(C.PRIORITIES).default('MEDIUM') });
export const ticketReplySchema = z.object({ message: str(5000).min(1), status: z.enum(C.TICKET_STATUSES).optional() });
export const supportAccessGrantSchema = z.object({ hours: z.coerce.number().int().min(1).max(72), reason: str(500).min(3) });

// ───────────── Subscription (company) ─────────────
export const checkoutSchema = z.object({ planId: id, billingCycle: z.enum(C.BILLING_CYCLES) });
export const dummyPaySchema = z.object({ paymentId: id, outcome: z.enum(['SUCCESS', 'FAILED']) });

// ───────────── Company profile & settings ─────────────
export const companyProfileSchema = z.object({
  name: str(150).min(2), legalName: optStr(200), description: optStr(1000), contactPerson: optStr(120),
  email: email.optional().nullable().or(z.literal('')), phone, website: optStr(200), address: optStr(500),
  gstin, pan: optStr(10), registrationNumber: optStr(50),
  bankName: optStr(120), bankAccountNumber: optStr(30), bankIfsc: optStr(15), brandColor: optStr(9),
});
export const companySettingsSchema = z.object({
  currency: str(3).default('INR'),
  financialYearStartMonth: z.coerce.number().int().min(1).max(12).default(4),
  defaultGstRate: pct.default(18),
  invoicePrefix: str(10).default('INV'), poPrefix: str(10).default('PO'), expensePrefix: str(10).default('EXP'),
  paymentPrefix: str(10).default('PAY'), projectPrefix: str(10).default('PRJ'), sitePrefix: str(10).default('SITE'),
  budgetAlertThresholds: z.array(z.coerce.number().min(1).max(200)).default([70, 80, 90, 100]),
  supervisorCanSeeWages: z.boolean().default(false),
  supervisorCanSeeClient: z.boolean().default(true),
  supervisorExpenseCategoryIds: z.array(z.string()).default([]),
  allowNegativeStock: z.boolean().default(false),
});

// ───────────── Supervisors ─────────────
export const supervisorSchema = z.object({
  name: str(120).min(2), email, phone, employeeRef: optStr(40), joiningDate: optDate,
  address: optStr(500), emergencyContact: optStr(120),
  password: password.optional(),
});
export const assignmentSchema = z.object({ supervisorId: id, siteId: id, startDate: optDate, endDate: optDate });

// ───────────── Clients, projects, sites ─────────────
export const clientSchema = z.object({
  name: str(150).min(2), businessName: optStr(200), phone, email: email.optional().nullable().or(z.literal('')),
  address: optStr(500), gstin, contactPerson: optStr(120), notes: optStr(2000), paymentTerms: optStr(200),
});
export const projectSchema = z.object({
  name: str(150).min(2), code: optStr(30), type: z.enum(C.PROJECT_TYPES), clientId: optId,
  description: optStr(3000), location: optStr(300), startDate: optDate, expectedEndDate: optDate,
  contractValue: money.default(0), estimatedBudget: money.default(0), status: z.enum(C.PROJECT_STATUSES).default('PLANNING'),
  areaSqft: qty.optional().nullable(), notes: optStr(3000),
});
export const siteSchema = z.object({
  projectId: id, name: str(150).min(2), code: optStr(30), address: optStr(500), latitude: z.coerce.number().min(-90).max(90).optional().nullable(),
  longitude: z.coerce.number().min(-180).max(180).optional().nullable(), siteType: optStr(60), startDate: optDate, expectedEndDate: optDate,
  status: z.enum(C.SITE_STATUSES).default('PLANNING'), instructions: optStr(3000), contactInfo: optStr(300),
});
export const stageSchema = z.object({ projectId: id, name: str(100).min(2), sequence: z.coerce.number().int().min(0), plannedStart: optDate, plannedEnd: optDate });
export const taskSchema = z.object({
  projectId: id, siteId: optId, stageId: optId, title: str(200).min(2), description: optStr(3000),
  priority: z.enum(C.PRIORITIES).default('MEDIUM'), startDate: optDate, dueDate: optDate, supervisorId: optId,
  expectedQuantity: qty.optional().nullable(), unit: optStr(20), dependsOnId: optId, isMilestone: z.boolean().default(false),
  status: z.enum(C.TASK_STATUSES).default('NOT_STARTED'), completionPct: pct.default(0),
});
export const projectCloseSchema = z.object({ confirm: z.literal(true), notes: optStr(2000) });

// ───────────── BOQ & budgets ─────────────
export const boqItemSchema = z.object({
  category: str(60), itemCode: optStr(30), description: str(500).min(2), quantity: qty, unit: str(20),
  materialRate: money.default(0), labourRate: money.default(0), equipmentRate: money.default(0), otherRate: money.default(0),
  taxPct: pct.default(0), stageId: optId, materialId: optId,
});
export const boqSchema = z.object({
  projectId: id, title: str(150).min(2), discountPct: pct.default(0), contingencyPct: pct.default(0),
  items: z.array(boqItemSchema).min(1),
});
export const boqReviseSchema = z.object({ reason: str(500).min(3), discountPct: pct.default(0), contingencyPct: pct.default(0), items: z.array(boqItemSchema).min(1) });
export const budgetLineSchema = z.object({ siteId: optId, stageId: optId, category: z.enum(C.COST_CATEGORIES), amount: money });
export const budgetSchema = z.object({ projectId: id, lines: z.array(budgetLineSchema).min(1), reason: optStr(500) });

// ───────────── Materials & inventory ─────────────
export const materialSchema = z.object({
  name: str(150).min(2), code: optStr(30), category: str(60), description: optStr(1000), unit: str(20).min(1),
  standardRate: money.default(0), preferredSupplierId: optId, minStock: qty.default(0), reorderQty: qty.default(0),
  gstRate: pct.default(18), hsnCode: optStr(12), specifications: optStr(2000), active: z.boolean().default(true),
});
export const warehouseSchema = z.object({ name: str(120).min(2), type: z.enum(['COMPANY', 'PROJECT', 'SITE']), projectId: optId, siteId: optId, address: optStr(500) });
export const openingStockSchema = z.object({ warehouseId: id, items: z.array(z.object({ materialId: id, quantity: posQty, unitCost: money })).min(1) });
export const stockTransferSchema = z.object({ fromWarehouseId: id, toWarehouseId: id, date: date.default(() => new Date()), items: z.array(z.object({ materialId: id, quantity: posQty })).min(1), notes: optStr(500) });
export const stockAdjustmentSchema = z.object({
  warehouseId: id, materialId: id, type: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE', 'WASTAGE', 'RETURN']),
  quantity: posQty, unitCost: money.optional(), reason: str(500).min(3), date: date.default(() => new Date()),
});
export const stockVerificationSchema = z.object({ warehouseId: id, counts: z.array(z.object({ materialId: id, physicalQty: qty })).min(1), notes: optStr(500) });

export const materialRequestSchema = z.object({
  siteId: id, requiredDate: optDate, priority: z.enum(C.PRIORITIES).default('MEDIUM'), workCategory: optStr(80), reason: optStr(1000), notes: optStr(1000),
  items: z.array(z.object({ materialId: id, quantity: posQty, notes: optStr(300) })).min(1),
  submit: z.boolean().default(true),
});
export const materialRequestReviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'REQUEST_MODIFICATION']),
  notes: optStr(1000),
  items: z.array(z.object({ itemId: id, approvedQty: qty })).optional(),
});
export const dispatchSchema = z.object({
  fromWarehouseId: id, items: z.array(z.object({ itemId: id, quantity: posQty })).min(1), vehicle: optStr(60), notes: optStr(500),
});
export const dispatchReceiptSchema = z.object({
  items: z.array(z.object({ dispatchItemId: id, receivedQty: qty, damagedQty: qty.default(0) })).min(1), remarks: optStr(1000),
});
export const consumptionSchema = z.object({
  siteId: id, date: date.default(() => new Date()), taskId: optId, stageId: optId, workCategory: optStr(80), remarks: optStr(1000),
  items: z.array(z.object({ materialId: id, quantity: posQty, wastage: qty.default(0) })).min(1),
});

// ───────────── Procurement ─────────────
export const supplierSchema = z.object({
  name: str(150).min(2), code: optStr(30), contactPerson: optStr(120), phone, email: email.optional().nullable().or(z.literal('')),
  address: optStr(500), gstin, bankName: optStr(120), bankAccountNumber: optStr(30), bankIfsc: optStr(15),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(30), category: optStr(60),
});
export const quotationSchema = z.object({
  supplierId: id, projectId: optId, reference: optStr(60), quoteDate: date.default(() => new Date()), validUntil: optDate,
  transportCost: money.default(0), deliveryDays: z.coerce.number().int().min(0).max(365).optional().nullable(), notes: optStr(1000),
  items: z.array(z.object({ materialId: id, quantity: posQty, unitRate: money, discountPct: pct.default(0), gstPct: pct.default(18) })).min(1),
});
const poItem = z.object({ materialId: id, quantity: posQty, unitRate: money, discountPct: pct.default(0), gstPct: pct.default(18) });
export const purchaseOrderSchema = z.object({
  supplierId: id, projectId: optId, siteId: optId, deliveryWarehouseId: id, quotationId: optId, materialRequestId: optId,
  orderDate: date.default(() => new Date()), expectedDelivery: optDate, transportCost: money.default(0),
  terms: optStr(2000), notes: optStr(2000), items: z.array(poItem).min(1),
});
export const grnSchema = z.object({
  purchaseOrderId: id, receivedDate: date.default(() => new Date()), remarks: optStr(1000),
  items: z.array(z.object({ poItemId: id, receivedQty: qty, acceptedQty: qty, damagedQty: qty.default(0), qualityRemarks: optStr(300) })).min(1),
});
export const supplierInvoiceSchema = z.object({
  supplierId: id, invoiceNumber: str(60).min(1), invoiceDate: date, dueDate: optDate, purchaseOrderId: optId,
  projectId: optId, siteId: optId, costCategory: z.enum(C.COST_CATEGORIES).default('MATERIAL'),
  subtotal: money, taxAmount: money.default(0), notes: optStr(1000),
});
export const paymentSchema = z.object({
  financialAccountId: id, amount: money.refine((v) => v > 0, 'Must be greater than zero'), date: date.default(() => new Date()),
  method: z.enum(C.PAYMENT_METHODS), reference: optStr(100), notes: optStr(1000),
});
export const supplierPaymentSchema = paymentSchema.extend({ supplierInvoiceId: id });

// ───────────── Labour ─────────────
export const workerSchema = z.object({
  name: str(120).min(2), code: optStr(30), phone, address: optStr(500), category: str(60), dailyWage: money,
  overtimeRatePerHour: money.default(0), joiningDate: optDate, emergencyContact: optStr(120), siteId: optId,
  status: z.enum(['ACTIVE', 'INACTIVE', 'LEFT']).default('ACTIVE'), idProofNumber: optStr(40),
});
export const attendanceSheetSchema = z.object({
  siteId: id, date, submit: z.boolean().default(false),
  entries: z.array(z.object({
    workerId: id, status: z.enum(C.ATTENDANCE_STATUSES), checkIn: optStr(5), checkOut: optStr(5),
    hoursWorked: z.coerce.number().min(0).max(24).optional().nullable(), overtimeHours: z.coerce.number().min(0).max(16).default(0), remarks: optStr(300),
  })).min(1),
});
export const attendanceCorrectionSchema = z.object({
  attendanceId: id, newStatus: z.enum(C.ATTENDANCE_STATUSES), newOvertimeHours: z.coerce.number().min(0).max(16).default(0), reason: str(500).min(3),
});
export const payrollPeriodSchema = z.object({ name: str(80).min(2), startDate: date, endDate: date }).refine((v) => v.endDate >= v.startDate, { message: 'End before start', path: ['endDate'] });
export const wageAdvanceSchema = paymentSchema.extend({ workerId: id, projectId: optId });
export const wagePaymentSchema = paymentSchema.extend({ wageRecordId: id });
export const wageAdjustSchema = z.object({ deductions: money.default(0), notes: optStr(500) });

// ───────────── Expenses & income ─────────────
export const expenseCategorySchema = z.object({ name: str(80).min(2), group: z.enum(['MATERIAL', 'LABOUR', 'OPERATIONS', 'ADMINISTRATION']), costCategory: z.enum(C.COST_CATEGORIES), supervisorAllowed: z.boolean().default(false), active: z.boolean().default(true) });
export const expenseSchema = z.object({
  projectId: optId, siteId: optId, categoryId: id, description: str(500).min(2), date, amount: money.refine((v) => v > 0, 'Must be > 0'),
  taxAmount: money.default(0), paymentMethod: z.enum(C.PAYMENT_METHODS).default('CASH'), paidTo: optStr(150), remarks: optStr(1000),
  submit: z.boolean().default(true), receiptDocumentId: optId,
});
export const expenseReviewSchema = z.object({ action: z.enum(['APPROVE', 'REJECT', 'REQUEST_CORRECTION']), notes: optStr(1000) });
export const expensePaymentSchema = paymentSchema;
export const incomeSchema = paymentSchema.extend({ projectId: id, type: z.enum(C.INCOME_TYPES), clientId: optId, description: optStr(500) });

// ───────────── Customer billing ─────────────
export const customerInvoiceSchema = z.object({
  clientId: id, projectId: id, milestoneId: optId, invoiceDate: date, dueDate: optDate, discountAmount: money.default(0), notes: optStr(2000), issue: z.boolean().default(true),
  items: z.array(z.object({ description: str(300).min(1), quantity: posQty, unitPrice: money, taxPct: pct.default(18) })).min(1),
});
export const customerPaymentSchema = paymentSchema.extend({ clientId: id, projectId: id, customerInvoiceId: optId });
export const milestonePlanSchema = z.object({
  projectId: id, reason: optStr(500),
  milestones: z.array(z.object({ name: str(100).min(1), percentage: pct, dueDate: optDate, stageId: optId })).min(1),
}).refine((v) => Math.abs(v.milestones.reduce((s, m) => s + m.percentage, 0) - 100) < 0.001, { message: 'Milestone percentages must total 100%', path: ['milestones'] });

// ───────────── Financial accounts ─────────────
export const financialAccountSchema = z.object({
  name: str(100).min(2), type: z.enum(C.FINANCIAL_ACCOUNT_TYPES), bankName: optStr(120), accountNumber: optStr(30), ifsc: optStr(15),
  upiId: optStr(80), openingBalance: money.default(0), openingDate: date.default(() => new Date()),
});
export const accountTransferSchema = z.object({ fromAccountId: id, toAccountId: id, amount: money.refine((v) => v > 0), date: date.default(() => new Date()), reference: optStr(100), notes: optStr(500) });
export const reconcileSchema = z.object({ lineIds: z.array(id).min(1), statementDate: date });
export const reversalSchema = z.object({ reason: str(500).min(3) });

// ───────────── Supervisor site operations ─────────────
export const progressSchema = z.object({
  siteId: id, taskId: optId, stageId: optId, workDate: date, description: str(2000).min(2), quantityCompleted: qty.optional().nullable(), unit: optStr(20),
  completionPct: pct.optional().nullable(), startTime: optStr(5), endTime: optStr(5), workersInvolved: z.coerce.number().int().min(0).optional().nullable(), remarks: optStr(1000),
  photoIds: z.array(id).default([]),
  delay: z.object({ reason: z.enum(C.DELAY_REASONS), expectedDays: z.coerce.number().int().min(0).max(365), requiredAction: optStr(1000) }).optional().nullable(),
});
export const dailyReportSchema = z.object({
  siteId: id, reportDate: date, weather: optStr(80), workingHours: optStr(40), stages: optStr(300), workPerformed: str(5000).min(3),
  workCompleted: optStr(3000), quantityCompleted: optStr(300), workersPresent: z.coerce.number().int().min(0).default(0), workersAbsent: z.coerce.number().int().min(0).default(0),
  materialsConsumed: optStr(2000), materialsReceived: optStr(2000), equipmentUsed: optStr(2000), issues: optStr(2000), delays: optStr(2000),
  safetyObservations: optStr(2000), nextDayPlan: optStr(2000), remarks: optStr(2000), photoIds: z.array(id).default([]), submit: z.boolean().default(false),
});
export const reviewSchema = z.object({ action: z.enum(['APPROVE', 'REQUEST_CORRECTION', 'MARK_REVIEWED']), notes: optStr(1000) });
export const issueSchema = z.object({
  siteId: id, title: str(200).min(3), category: z.enum(C.ISSUE_CATEGORIES), description: str(3000).min(3),
  priority: z.enum(C.PRIORITIES).default('MEDIUM'), requiredAction: optStr(1000), photoIds: z.array(id).default([]),
});
export const issueUpdateSchema = z.object({ status: z.enum(C.ISSUE_STATUSES), resolutionNotes: optStr(2000) });
export const taskProgressSchema = z.object({ status: z.enum(C.TASK_STATUSES), completionPct: pct, note: optStr(1000) });

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().trim().max(100).optional(),
  sort: z.string().max(40).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
  status: z.string().max(40).optional(),
  projectId: z.string().optional(),
  siteId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
}).passthrough();
export type ListQuery = z.infer<typeof listQuerySchema>;
