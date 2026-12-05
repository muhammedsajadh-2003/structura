import crypto from 'node:crypto';
import type { Ctx } from '../core/http';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { nextNumber } from '../core/numbering';
import { insert, many, mustFind, one } from '../core/sql';
import { round2, sum2, toPaise, fromPaise } from '../core/money';
import { cashLine, costKey, postJournal, reverseJournal } from './ledger.service';

const idem = (ctx: Ctx) => (ctx.req.headers['idempotency-key'] as string | undefined)?.slice(0, 100) || null;

// ───────────── Expenses ─────────────
export interface ExpenseInput {
  projectId?: string | null; siteId?: string | null; categoryId: string; description: string; date: Date; amount: number; taxAmount: number;
  paymentMethod: string; paidTo?: string | null; remarks?: string | null; submit: boolean; receiptDocumentId?: string | null;
}

async function resolveExpenseScope(ctx: Ctx, input: ExpenseInput) {
  const cat = await one<any>(ctx.db, 'select * from app.expense_categories where id = $1 and company_id = $2 and active', [input.categoryId, ctx.companyId]);
  if (!cat) throw badRequest('Invalid expense category');
  let projectId = input.projectId ?? null;
  let siteId = input.siteId ?? null;
  if (ctx.role === 'SITE_SUPERVISOR') {
    if (!siteId) throw badRequest('Select one of your assigned sites');
    const settings = await ctx.settings();
    const allowed = cat.supervisorAllowed || settings.supervisorExpenseCategoryIds.includes(cat.id);
    if (!allowed) throw forbidden('This expense category is not available to site supervisors');
  }
  if (siteId) {
    const site = await ctx.assertSite(siteId);
    if (projectId && projectId !== site.projectId) throw badRequest('Site does not belong to the selected project');
    projectId = site.projectId;
  } else if (projectId) await mustFind(ctx.db, 'projects', projectId, 'Project');
  if (input.receiptDocumentId) {
    const doc = await one(ctx.db, 'select 1 from app.documents where id = $1 and company_id = $2 and deleted_at is null', [input.receiptDocumentId, ctx.companyId]);
    if (!doc) throw badRequest('Receipt document not found');
  }
  return { cat, projectId, siteId };
}

async function postExpenseJournal(ctx: Ctx, exp: any) {
  const cat = await one<any>(ctx.db, 'select cost_category from app.expense_categories where id = $1', [exp.categoryId]);
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: exp.expenseDate, description: `Expense ${exp.expenseNumber}: ${exp.description}`, sourceType: 'EXPENSE', sourceId: exp.id,
    lines: [
      { key: costKey(cat.costCategory), debit: Number(exp.amount), projectId: exp.projectId, siteId: exp.siteId, costCategory: cat.costCategory },
      { key: 'GST_INPUT', debit: Number(exp.taxAmount) },
      { key: 'EXPENSES_PAYABLE', credit: Number(exp.total), partyType: exp.submittedBy ? 'SUPERVISOR' : 'OTHER', partyId: exp.submittedBy ?? null, memo: exp.paidTo },
    ],
  });
  await ctx.db.query('update app.expenses set journal_entry_id = $2 where id = $1', [exp.id, je?.id ?? null]);
}

export async function createExpense(ctx: Ctx, input: ExpenseInput, payNow?: { financialAccountId: string; reference?: string | null }) {
  const clientRef = idem(ctx);
  if (clientRef) {
    const ex = await one(ctx.db, 'select * from app.expenses where company_id = $1 and client_ref = $2', [ctx.companyId, clientRef]);
    if (ex) return ex;
  }
  const { projectId, siteId } = await resolveExpenseScope(ctx, input);
  const isSupervisor = ctx.role === 'SITE_SUPERVISOR';
  const status = isSupervisor ? (input.submit ? 'PENDING_REVIEW' : 'DRAFT') : 'APPROVED';
  const exp = await insert(ctx.db, 'expenses', {
    companyId: ctx.companyId, expenseNumber: await nextNumber(ctx.db, ctx.companyId, 'EXP', (await ctx.settings()).expensePrefix), projectId, siteId,
    categoryId: input.categoryId, description: input.description, expenseDate: input.date, amount: input.amount, taxAmount: input.taxAmount,
    total: round2(input.amount + input.taxAmount), paymentMethod: input.paymentMethod, paidTo: input.paidTo, remarks: input.remarks,
    receiptDocumentId: input.receiptDocumentId, status, submittedBy: isSupervisor ? ctx.userId : null, submittedAt: isSupervisor && input.submit ? new Date() : null,
    reviewedBy: isSupervisor ? null : ctx.userId, reviewedAt: isSupervisor ? null : new Date(), clientRef, createdBy: ctx.userId,
  });
  if (input.receiptDocumentId) await ctx.db.query(`update app.documents set entity_type = 'EXPENSE', entity_id = $2 where id = $1`, [input.receiptDocumentId, exp.id]);
  await insert(ctx.db, 'expense_approvals', { companyId: ctx.companyId, expenseId: exp.id, action: isSupervisor ? (input.submit ? 'SUBMITTED' : 'DRAFTED') : 'CREATED_APPROVED', actorId: ctx.userId });
  if (status === 'APPROVED') {
    await postExpenseJournal(ctx, exp);
    if (payNow) await payExpense(ctx, exp.id, { financialAccountId: payNow.financialAccountId, amount: exp.total, date: input.date, method: input.paymentMethod, reference: payNow.reference });
  }
  await ctx.audit('EXPENSE_CREATED', 'expense', exp.id, { status, total: exp.total }, { projectId, siteId });
  return exp;
}

export async function updateExpense(ctx: Ctx, id: string, input: ExpenseInput) {
  const exp = await mustFind<any>(ctx.db, 'expenses', id, 'Expense', { lock: true });
  if (ctx.role === 'SITE_SUPERVISOR' && exp.createdBy !== ctx.userId) throw forbidden();
  if (!['DRAFT', 'CORRECTION_REQUESTED'].includes(exp.status)) throw conflict('Only draft or correction-requested expenses can be edited');
  const { projectId, siteId } = await resolveExpenseScope(ctx, input);
  await ctx.db.query(
    `update app.expenses set project_id = $2, site_id = $3, category_id = $4, description = $5, expense_date = $6, amount = $7, tax_amount = $8, total = $9,
       payment_method = $10, paid_to = $11, remarks = $12, receipt_document_id = coalesce($13, receipt_document_id),
       status = case when $14 then 'PENDING_REVIEW' else status end, submitted_at = case when $14 then now() else submitted_at end where id = $1`,
    [id, projectId, siteId, input.categoryId, input.description, input.date, input.amount, input.taxAmount, round2(input.amount + input.taxAmount),
      input.paymentMethod, input.paidTo ?? null, input.remarks ?? null, input.receiptDocumentId ?? null, input.submit],
  );
  if (input.submit) await insert(ctx.db, 'expense_approvals', { companyId: ctx.companyId, expenseId: id, action: 'RESUBMITTED', actorId: ctx.userId });
  return { ok: true };
}

export async function reviewExpense(ctx: Ctx, id: string, input: { action: 'APPROVE' | 'REJECT' | 'REQUEST_CORRECTION'; notes?: string | null }) {
  const exp = await mustFind<any>(ctx.db, 'expenses', id, 'Expense', { lock: true });
  if (exp.status !== 'PENDING_REVIEW') throw conflict('Only expenses pending review can be reviewed');
  if (exp.submittedBy === ctx.userId) throw forbidden('You cannot approve your own expense');
  const status = { APPROVE: 'APPROVED', REJECT: 'REJECTED', REQUEST_CORRECTION: 'CORRECTION_REQUESTED' }[input.action];
  await ctx.db.query('update app.expenses set status = $2, reviewed_by = $3, reviewed_at = now(), review_notes = $4 where id = $1', [id, status, ctx.userId, input.notes ?? null]);
  await insert(ctx.db, 'expense_approvals', { companyId: ctx.companyId, expenseId: id, action: input.action, notes: input.notes, actorId: ctx.userId });
  if (status === 'APPROVED') await postExpenseJournal(ctx, { ...exp, status });
  await ctx.audit(`EXPENSE_${input.action}`, 'expense', id, { notes: input.notes }, { projectId: exp.projectId, siteId: exp.siteId });
  return { status };
}

export async function voidExpense(ctx: Ctx, id: string, reason: string) {
  const exp = await mustFind<any>(ctx.db, 'expenses', id, 'Expense', { lock: true });
  if (!['APPROVED'].includes(exp.status) || Number(exp.paidAmount) > 0) throw conflict('Only approved, unpaid expenses can be voided');
  await reverseJournal(ctx.db, ctx.companyId, ctx.userId, exp.journalEntryId, reason);
  await ctx.db.query(`update app.expenses set status = 'REJECTED', review_notes = $2 where id = $1`, [id, `Voided: ${reason}`]);
  await insert(ctx.db, 'expense_approvals', { companyId: ctx.companyId, expenseId: id, action: 'VOIDED', notes: reason, actorId: ctx.userId });
  await ctx.audit('EXPENSE_VOIDED', 'expense', id, { reason });
}

export async function payExpense(ctx: Ctx, id: string, input: { financialAccountId: string; amount: number; date: Date; method: string; reference?: string | null; notes?: string | null }) {
  const exp = await mustFind<any>(ctx.db, 'expenses', id, 'Expense', { lock: true });
  if (!['APPROVED', 'PARTIALLY_PAID'].includes(exp.status)) throw conflict('Only approved expenses can be paid');
  const outstanding = round2(Number(exp.total) - Number(exp.paidAmount));
  if (input.amount > outstanding + 1e-9) throw badRequest(`Payment exceeds outstanding amount (${outstanding})`);
  const pay = await insert(ctx.db, 'expense_payments', {
    companyId: ctx.companyId, number: await nextNumber(ctx.db, ctx.companyId, 'EPAY', 'EPAY'), expenseId: id, financialAccountId: input.financialAccountId,
    amount: input.amount, paymentDate: input.date, method: input.method, reference: input.reference, notes: input.notes, createdBy: ctx.userId,
  });
  const party = { partyType: (exp.submittedBy ? 'SUPERVISOR' : 'OTHER') as 'SUPERVISOR' | 'OTHER', partyId: exp.submittedBy ?? null };
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: input.date, description: `Payment ${pay.number} for expense ${exp.expenseNumber}`, sourceType: 'EXPENSE_PAYMENT', sourceId: pay.id,
    lines: [
      { key: 'EXPENSES_PAYABLE', debit: input.amount, ...party, projectId: exp.projectId },
      await cashLine(ctx.db, ctx.companyId, input.financialAccountId, input.amount, 'credit', { method: input.method, reference: input.reference, projectId: exp.projectId, siteId: exp.siteId }),
    ],
  });
  const paid = round2(Number(exp.paidAmount) + input.amount);
  await ctx.db.query('update app.expenses set paid_amount = $2, status = $3 where id = $1', [id, paid, paid >= Number(exp.total) ? 'PAID' : 'PARTIALLY_PAID']);
  await ctx.db.query('update app.expense_payments set journal_entry_id = $2 where id = $1', [pay.id, je!.id]);
  await ctx.audit('EXPENSE_PAID', 'expense_payment', pay.id, { amount: input.amount }, { projectId: exp.projectId, siteId: exp.siteId });
  return pay;
}

export async function reverseExpensePayment(ctx: Ctx, paymentId: string, reason: string) {
  const pay = await mustFind<any>(ctx.db, 'expense_payments', paymentId, 'Payment', { lock: true });
  if (pay.status !== 'POSTED') throw conflict('Payment already reversed');
  const exp = await mustFind<any>(ctx.db, 'expenses', pay.expenseId, 'Expense', { lock: true });
  await reverseJournal(ctx.db, ctx.companyId, ctx.userId, pay.journalEntryId, reason);
  await ctx.db.query(`update app.expense_payments set status = 'REVERSED' where id = $1`, [paymentId]);
  const paid = round2(Number(exp.paidAmount) - Number(pay.amount));
  await ctx.db.query('update app.expenses set paid_amount = $2, status = $3 where id = $1', [exp.id, paid, paid <= 0 ? 'APPROVED' : 'PARTIALLY_PAID']);
  await ctx.audit('EXPENSE_PAYMENT_REVERSED', 'expense_payment', paymentId, { reason });
}

// ───────────── Milestones ─────────────
export async function setMilestonePlan(ctx: Ctx, input: { projectId: string; reason?: string | null; milestones: { id?: string | null; name: string; percentage: number; dueDate?: Date | null; stageId?: string | null }[] }) {
  const project = await mustFind<any>(ctx.db, 'projects', input.projectId, 'Project');
  const vos = await one<any>(ctx.db, `select coalesce(sum(amount),0) as v from app.variation_orders where project_id = $1 and status = 'APPROVED'`, [project.id]);
  const contract = round2(Number(project.contractValue) + Number(vos.v));
  if (contract <= 0) throw badRequest('Set the project contract value before configuring milestones');
  const current = await many<any>(ctx.db, 'select * from app.project_milestones where project_id = $1 and active order by sequence', [project.id]);
  const locked = current.filter((m) => m.status !== 'PENDING');
  for (const l of locked) {
    const inPlan = input.milestones.find((m) => m.id === l.id);
    if (!inPlan || Number(inPlan.percentage) !== Number(l.percentage)) throw conflict(`Milestone "${l.name}" is already ${l.status.toLowerCase()} and cannot be changed or removed`);
  }
  const revRow = await one<any>(ctx.db, 'select coalesce(max(revision), 0) + 1 as r from app.milestone_revisions where project_id = $1', [project.id]);
  await insert(ctx.db, 'milestone_revisions', { companyId: ctx.companyId, projectId: project.id, revision: revRow.r, reason: input.reason, snapshot: JSON.stringify(current), createdBy: ctx.userId });
  await ctx.db.query(`update app.project_milestones set active = false where project_id = $1 and active and status = 'PENDING'`, [project.id]);
  // amounts: last milestone absorbs rounding so the plan totals the contract exactly
  let allocated = locked.reduce((s, l) => s + toPaise(l.amount), 0);
  const pending = input.milestones.filter((m) => !locked.some((l) => l.id === m.id));
  let seq = 0;
  for (const m of input.milestones) {
    seq++;
    const lock = locked.find((l) => l.id === m.id);
    if (lock) { await ctx.db.query('update app.project_milestones set sequence = $2 where id = $1', [lock.id, seq]); continue; }
    const isLast = m === pending[pending.length - 1];
    const amount = isLast ? fromPaise(toPaise(contract) - allocated) : round2((contract * m.percentage) / 100);
    allocated += toPaise(amount);
    await insert(ctx.db, 'project_milestones', { companyId: ctx.companyId, projectId: project.id, revision: revRow.r, sequence: seq, name: m.name, percentage: m.percentage, amount, dueDate: m.dueDate, stageId: m.stageId });
  }
  await ctx.audit('MILESTONES_REVISED', 'project', project.id, { revision: revRow.r, reason: input.reason }, { projectId: project.id });
  return many(ctx.db, 'select * from app.project_milestones where project_id = $1 and active order by sequence', [project.id]);
}

// ───────────── Customer invoices ─────────────
export async function createCustomerInvoice(ctx: Ctx, input: { clientId: string; projectId: string; milestoneId?: string | null; invoiceDate: Date; dueDate?: Date | null; discountAmount: number; notes?: string | null; issue: boolean; items: { description: string; quantity: number; unitPrice: number; taxPct: number }[] }) {
  await mustFind(ctx.db, 'clients', input.clientId, 'Client');
  const project = await mustFind<any>(ctx.db, 'projects', input.projectId, 'Project');
  if (input.milestoneId) {
    const m = await mustFind<any>(ctx.db, 'project_milestones', input.milestoneId, 'Milestone', { lock: true });
    if (m.projectId !== project.id || !m.active) throw badRequest('Milestone does not belong to this project');
    if (m.status !== 'PENDING') throw conflict('Milestone is already invoiced');
    const draft = await one(ctx.db, `select 1 from app.customer_invoices where milestone_id = $1 and status <> 'CANCELLED'`, [m.id]);
    if (draft) throw conflict('An invoice already exists for this milestone');
  }
  const lines = input.items.map((i) => {
    const amount = round2(i.quantity * i.unitPrice);
    return { ...i, amount };
  });
  const subtotal = sum2(lines.map((l) => l.amount));
  if (input.discountAmount > subtotal) throw badRequest('Discount cannot exceed subtotal');
  const factor = subtotal > 0 ? (subtotal - input.discountAmount) / subtotal : 0;
  const withTax = lines.map((l) => ({ ...l, tax: round2(l.amount * factor * (l.taxPct / 100)) }));
  const tax = sum2(withTax.map((l) => l.tax));
  const total = round2(subtotal - input.discountAmount + tax);
  const settings = await ctx.settings();
  const inv = await insert(ctx.db, 'customer_invoices', {
    companyId: ctx.companyId, invoiceNumber: await nextNumber(ctx.db, ctx.companyId, 'INV', settings.invoicePrefix), clientId: input.clientId, projectId: project.id,
    milestoneId: input.milestoneId, invoiceDate: input.invoiceDate, dueDate: input.dueDate, subtotal, discountAmount: input.discountAmount, taxTotal: tax, total, notes: input.notes, createdBy: ctx.userId,
  });
  let i = 0;
  for (const l of withTax) {
    await insert(ctx.db, 'customer_invoice_items', { companyId: ctx.companyId, invoiceId: inv.id, sortOrder: i++, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, taxPct: l.taxPct, amount: l.amount, taxAmount: l.tax, total: round2(l.amount + l.tax) });
  }
  if (input.issue) await issueCustomerInvoice(ctx, inv.id);
  await ctx.audit('CUSTOMER_INVOICE_CREATED', 'customer_invoice', inv.id, { total, issued: input.issue }, { projectId: project.id });
  return one(ctx.db, 'select * from app.customer_invoices where id = $1', [inv.id]);
}

export async function issueCustomerInvoice(ctx: Ctx, id: string) {
  const inv = await mustFind<any>(ctx.db, 'customer_invoices', id, 'Invoice', { lock: true });
  if (inv.status !== 'DRAFT') throw conflict('Only draft invoices can be issued');
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: inv.invoiceDate, description: `Customer invoice ${inv.invoiceNumber}`, sourceType: 'CUSTOMER_INVOICE', sourceId: inv.id,
    lines: [
      { key: 'AR', debit: Number(inv.total), partyType: 'CLIENT', partyId: inv.clientId, projectId: inv.projectId },
      { key: 'REVENUE', credit: round2(Number(inv.subtotal) - Number(inv.discountAmount)), projectId: inv.projectId },
      { key: 'GST_OUTPUT', credit: Number(inv.taxTotal), projectId: inv.projectId },
    ],
  });
  await ctx.db.query(`update app.customer_invoices set status = 'ISSUED', issued_at = now(), journal_entry_id = $2 where id = $1`, [id, je?.id ?? null]);
  if (inv.milestoneId) await ctx.db.query(`update app.project_milestones set status = 'INVOICED' where id = $1`, [inv.milestoneId]);
  await ctx.audit('CUSTOMER_INVOICE_ISSUED', 'customer_invoice', id, { total: inv.total }, { projectId: inv.projectId });
}

export async function cancelCustomerInvoice(ctx: Ctx, id: string, reason: string) {
  const inv = await mustFind<any>(ctx.db, 'customer_invoices', id, 'Invoice', { lock: true });
  if (inv.status === 'CANCELLED') throw conflict('Invoice already cancelled');
  if (Number(inv.paidAmount) > 0) throw conflict('Reverse receipts before cancelling this invoice');
  if (inv.journalEntryId) await reverseJournal(ctx.db, ctx.companyId, ctx.userId, inv.journalEntryId, reason);
  await ctx.db.query(`update app.customer_invoices set status = 'CANCELLED', cancelled_at = now(), cancel_reason = $2 where id = $1`, [id, reason]);
  if (inv.milestoneId) await ctx.db.query(`update app.project_milestones set status = 'PENDING' where id = $1`, [inv.milestoneId]);
  await ctx.audit('CUSTOMER_INVOICE_CANCELLED', 'customer_invoice', id, { reason }, { projectId: inv.projectId });
}

async function applyToInvoice(ctx: Ctx, invoiceId: string, amount: number) {
  const inv = await mustFind<any>(ctx.db, 'customer_invoices', invoiceId, 'Invoice', { lock: true });
  const paid = round2(Number(inv.paidAmount) + amount);
  const status = paid >= Number(inv.total) ? 'PAID' : 'PARTIALLY_PAID';
  await ctx.db.query('update app.customer_invoices set paid_amount = $2, status = $3 where id = $1', [inv.id, paid, status]);
  if (inv.milestoneId && status === 'PAID') await ctx.db.query(`update app.project_milestones set status = 'PAID' where id = $1`, [inv.milestoneId]);
}

// ───────────── Customer receipts (income) ─────────────
export async function recordCustomerPayment(ctx: Ctx, input: { clientId?: string | null; projectId: string; customerInvoiceId?: string | null; type?: string; financialAccountId: string; amount: number; date: Date; method: string; reference?: string | null; notes?: string | null; description?: string | null }) {
  const project = await mustFind<any>(ctx.db, 'projects', input.projectId, 'Project');
  let clientId = input.clientId ?? project.clientId ?? null;
  let incomeType = input.type ?? 'MILESTONE';
  let inv: any = null;
  if (input.customerInvoiceId) {
    inv = await mustFind<any>(ctx.db, 'customer_invoices', input.customerInvoiceId, 'Invoice', { lock: true });
    if (inv.projectId !== project.id) throw badRequest('Invoice belongs to a different project');
    if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) throw conflict('Invoice is not open for payment');
    const outstanding = round2(Number(inv.total) - Number(inv.paidAmount));
    if (input.amount > outstanding + 1e-9) throw badRequest(`Receipt exceeds invoice outstanding (${outstanding})`);
    clientId = inv.clientId;
  }
  const pay = await insert(ctx.db, 'customer_payments', {
    companyId: ctx.companyId, receiptNumber: await nextNumber(ctx.db, ctx.companyId, 'RCPT', 'RCPT'), clientId, projectId: project.id, customerInvoiceId: inv?.id ?? null,
    incomeType, financialAccountId: input.financialAccountId, amount: input.amount, allocatedAmount: inv ? input.amount : 0, paymentDate: input.date, method: input.method,
    reference: input.reference, description: input.description, notes: input.notes, createdBy: ctx.userId,
  });
  // Cash received is tracked separately from recognised revenue:
  //  invoice receipt → clears receivable; advance → liability; other income → recognised income.
  const creditKey = inv ? 'AR' : incomeType === 'OTHER' ? 'OTHER_INCOME' : 'CUSTOMER_ADVANCES';
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: input.date, description: `Receipt ${pay.receiptNumber}${inv ? ` against ${inv.invoiceNumber}` : ` (${incomeType.toLowerCase().replace('_', ' ')})`}`, sourceType: 'CUSTOMER_PAYMENT', sourceId: pay.id,
    lines: [
      await cashLine(ctx.db, ctx.companyId, input.financialAccountId, input.amount, 'debit', { projectId: project.id, method: input.method, reference: input.reference, partyType: clientId ? 'CLIENT' : null, partyId: clientId }),
      { key: creditKey, credit: input.amount, projectId: project.id, partyType: clientId ? 'CLIENT' : null, partyId: clientId },
    ],
  });
  await ctx.db.query('update app.customer_payments set journal_entry_id = $2 where id = $1', [pay.id, je!.id]);
  if (inv) await applyToInvoice(ctx, inv.id, input.amount);
  await ctx.audit('CUSTOMER_PAYMENT_RECORDED', 'customer_payment', pay.id, { amount: input.amount, type: incomeType }, { projectId: project.id });
  return pay;
}

export async function allocateAdvance(ctx: Ctx, paymentId: string, input: { customerInvoiceId: string; amount: number }) {
  const pay = await mustFind<any>(ctx.db, 'customer_payments', paymentId, 'Receipt', { lock: true });
  if (pay.status !== 'POSTED' || pay.customerInvoiceId || pay.incomeType === 'OTHER') throw conflict('Only unallocated customer advances can be applied to invoices');
  const available = round2(Number(pay.amount) - Number(pay.allocatedAmount));
  const inv = await mustFind<any>(ctx.db, 'customer_invoices', input.customerInvoiceId, 'Invoice', { lock: true });
  if (inv.projectId !== pay.projectId) throw badRequest('Invoice belongs to a different project');
  if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) throw conflict('Invoice is not open');
  const outstanding = round2(Number(inv.total) - Number(inv.paidAmount));
  if (input.amount > available + 1e-9 || input.amount > outstanding + 1e-9) throw badRequest(`Amount must not exceed available advance (${available}) or invoice outstanding (${outstanding})`);
  const alloc = await insert(ctx.db, 'payment_allocations', { companyId: ctx.companyId, customerPaymentId: pay.id, customerInvoiceId: inv.id, amount: input.amount, createdBy: ctx.userId });
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: new Date(), description: `Advance ${pay.receiptNumber} applied to ${inv.invoiceNumber}`, sourceType: 'ADVANCE_ALLOCATION', sourceId: alloc.id,
    lines: [
      { key: 'CUSTOMER_ADVANCES', debit: input.amount, projectId: pay.projectId, partyType: 'CLIENT', partyId: inv.clientId },
      { key: 'AR', credit: input.amount, projectId: pay.projectId, partyType: 'CLIENT', partyId: inv.clientId },
    ],
  });
  await ctx.db.query('update app.payment_allocations set journal_entry_id = $2 where id = $1', [alloc.id, je!.id]);
  await ctx.db.query('update app.customer_payments set allocated_amount = allocated_amount + $2 where id = $1', [pay.id, input.amount]);
  await applyToInvoice(ctx, inv.id, input.amount);
  await ctx.audit('ADVANCE_ALLOCATED', 'customer_payment', pay.id, { invoice: inv.invoiceNumber, amount: input.amount }, { projectId: pay.projectId });
  return alloc;
}

export async function reverseCustomerPayment(ctx: Ctx, id: string, reason: string) {
  const pay = await mustFind<any>(ctx.db, 'customer_payments', id, 'Receipt', { lock: true });
  if (pay.status !== 'POSTED') throw conflict('Receipt already reversed');
  if (!pay.customerInvoiceId && Number(pay.allocatedAmount) > 0) throw conflict('This advance has been applied to invoices and cannot be reversed');
  await reverseJournal(ctx.db, ctx.companyId, ctx.userId, pay.journalEntryId, reason);
  await ctx.db.query(`update app.customer_payments set status = 'REVERSED', notes = concat_ws(E'\\n', notes, $2::text) where id = $1`, [id, `Reversed: ${reason}`]);
  if (pay.customerInvoiceId) {
    const inv = await mustFind<any>(ctx.db, 'customer_invoices', pay.customerInvoiceId, 'Invoice', { lock: true });
    const paid = round2(Number(inv.paidAmount) - Number(pay.amount));
    await ctx.db.query('update app.customer_invoices set paid_amount = $2, status = $3 where id = $1', [inv.id, paid, paid <= 0 ? 'ISSUED' : 'PARTIALLY_PAID']);
    if (inv.milestoneId) await ctx.db.query(`update app.project_milestones set status = 'INVOICED' where id = $1 and status = 'PAID'`, [inv.milestoneId]);
  }
  await ctx.audit('CUSTOMER_PAYMENT_REVERSED', 'customer_payment', id, { reason }, { projectId: pay.projectId });
}

// ───────────── Accounts ─────────────
export async function transferFunds(ctx: Ctx, input: { fromAccountId: string; toAccountId: string; amount: number; date: Date; reference?: string | null; notes?: string | null }) {
  if (input.fromAccountId === input.toAccountId) throw badRequest('Choose two different accounts');
  const id = crypto.randomUUID();
  const je = await postJournal(ctx.db, ctx.companyId, ctx.userId, {
    date: input.date, description: `Fund transfer${input.notes ? `: ${input.notes}` : ''}`, sourceType: 'ACCOUNT_TRANSFER', sourceId: id,
    lines: [
      await cashLine(ctx.db, ctx.companyId, input.toAccountId, input.amount, 'debit', { reference: input.reference, method: 'BANK_TRANSFER' }),
      await cashLine(ctx.db, ctx.companyId, input.fromAccountId, input.amount, 'credit', { reference: input.reference, method: 'BANK_TRANSFER' }),
    ],
  });
  await ctx.audit('FUNDS_TRANSFERRED', 'financial_account', input.fromAccountId, { to: input.toAccountId, amount: input.amount });
  return je;
}

export async function reconcileLines(ctx: Ctx, lineIds: string[], statementDate: Date) {
  const rows = await many<any>(ctx.db, `select l.id from app.journal_entry_lines l where l.company_id = $1 and l.id = any($2::uuid[]) and l.financial_account_id is not null`, [ctx.companyId, lineIds]);
  if (rows.length !== lineIds.length) throw notFound('Some transactions');
  for (const r of rows) {
    await ctx.db.query('insert into app.bank_reconciliations (company_id, line_id, statement_date, reconciled_by) values ($1,$2,$3,$4) on conflict (line_id) do nothing', [ctx.companyId, r.id, statementDate, ctx.userId]);
  }
  await ctx.audit('TRANSACTIONS_RECONCILED', 'financial_account', null, { count: rows.length });
  return { reconciled: rows.length };
}
