import { Router } from 'express';
import { z } from 'zod';
import {
  accountTransferSchema, customerInvoiceSchema, customerPaymentSchema, expensePaymentSchema, expenseReviewSchema, expenseSchema, financialAccountSchema,
  incomeSchema, listQuerySchema, milestonePlanSchema, reconcileSchema, reversalSchema,
} from '../../shared';
import { route } from '../../core/http';
import { ListQuery, many, mustFind, one } from '../../core/sql';
import { badRequest, notFound } from '../../core/errors';
import { round2 } from '../../core/money';
import { createFinancialAccount, financialAccountBalance } from '../../services/ledger.service';
import {
  allocateAdvance, cancelCustomerInvoice, createCustomerInvoice, createExpense, issueCustomerInvoice, payExpense, reconcileLines, recordCustomerPayment,
  reverseCustomerPayment, reverseExpensePayment, reviewExpense, setMilestonePlan, transferFunds, voidExpense,
} from '../../services/finance.service';

const owner = route({ roles: ['COMPANY_OWNER'] });

// ───────────── Expenses ─────────────
export const expensesRouter = Router();
const EXP_LIST = `select * from (select e.*, c.name as category_name, c."group" as category_group, c.cost_category, p.name as project_name, s.name as site_name,
    sb.name as submitted_by_name, cb.name as created_by_name, (e.total - e.paid_amount) as outstanding
  from app.expenses e join app.expense_categories c on c.id = e.category_id left join app.projects p on p.id = e.project_id
  left join app.project_sites s on s.id = e.site_id left join app.users sb on sb.id = e.submitted_by join app.users cb on cb.id = e.created_by) x`;
expensesRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ categoryId: z.string().optional(), submittedBy: z.string().optional(), source: z.enum(['supervisor', 'owner']).optional() }));
  const lq = new ListQuery(EXP_LIST).add('company_id = ?', ctx.companyId).add(`(status <> 'DRAFT' or created_by = ?)`, ctx.userId)
    .search(q.search, ['expense_number', 'description', 'paid_to', 'category_name', 'site_name'])
    .addIf(q.status, q.status === 'UNPAID' ? `status in ('APPROVED','PARTIALLY_PAID')` : 'status = ?', ...(q.status === 'UNPAID' ? [] : [q.status]))
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.siteId, 'site_id = ?::uuid', q.siteId)
    .addIf(q.categoryId, 'category_id = ?::uuid', q.categoryId).addIf(q.submittedBy, 'submitted_by = ?::uuid', q.submittedBy)
    .addIf(q.from, 'expense_date >= ?', q.from).addIf(q.to, 'expense_date <= ?', q.to);
  if (q.source === 'supervisor') lq.add('submitted_by is not null');
  if (q.source === 'owner') lq.add('submitted_by is null');
  return lq.page(ctx.db, { ...q, sortable: { date: 'expense_date', amount: 'total', status: 'status', createdAt: 'created_at' }, defaultSort: 'created_at' });
}));
expensesRouter.get('/:id', owner(async (ctx) => {
  const e = await one<any>(ctx.db, `${EXP_LIST} where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
  if (!e) throw notFound('Expense');
  const approvals = await many(ctx.db, `select a.*, u.name as actor_name from app.expense_approvals a join app.users u on u.id = a.actor_id where a.expense_id = $1 order by a.created_at`, [e.id]);
  const payments = await many(ctx.db, `select p.*, fa.name as account_name from app.expense_payments p join app.financial_accounts fa on fa.id = p.financial_account_id where p.expense_id = $1 order by p.payment_date`, [e.id]);
  const documents = await many(ctx.db, `select id, title, file_name, mime_type, kind from app.documents where ((entity_type = 'EXPENSE' and entity_id = $1) or id = $2) and deleted_at is null`, [e.id, e.receiptDocumentId]);
  return { expense: e, approvals, payments, documents };
}));
expensesRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(expenseSchema.extend({ payNow: z.boolean().default(false), financialAccountId: z.string().uuid().optional().nullable(), reference: z.string().max(100).optional().nullable() }));
  if (b.payNow && !b.financialAccountId) throw badRequest('Select the account the expense was paid from');
  return createExpense(ctx, b, b.payNow ? { financialAccountId: b.financialAccountId!, reference: b.reference } : undefined);
}));
expensesRouter.post('/:id/review', owner(async (ctx) => reviewExpense(ctx, ctx.params.id, ctx.body(expenseReviewSchema))));
expensesRouter.post('/:id/pay', owner(async (ctx) => payExpense(ctx, ctx.params.id, ctx.body(expensePaymentSchema))));
expensesRouter.post('/:id/void', owner(async (ctx) => { await voidExpense(ctx, ctx.params.id, ctx.body(reversalSchema).reason); return { ok: true }; }));
expensesRouter.post('/payments/:paymentId/reverse', owner(async (ctx) => { await reverseExpensePayment(ctx, ctx.params.paymentId, ctx.body(reversalSchema).reason); return { ok: true }; }));

// ───────────── Customer receipts / income ─────────────
export const incomeRouter = Router();
incomeRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ clientId: z.string().optional(), type: z.string().optional(), unallocated: z.string().optional() }));
  const lq = new ListQuery(`select * from (select cp.*, c.name as client_name, p.name as project_name, i.invoice_number, fa.name as account_name, (cp.amount - cp.allocated_amount) as unallocated
      from app.customer_payments cp left join app.clients c on c.id = cp.client_id join app.projects p on p.id = cp.project_id
      left join app.customer_invoices i on i.id = cp.customer_invoice_id join app.financial_accounts fa on fa.id = cp.financial_account_id) x`)
    .add('company_id = ?', ctx.companyId).search(q.search, ['receipt_number', 'client_name', 'project_name', 'invoice_number', 'reference'])
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.clientId, 'client_id = ?::uuid', q.clientId)
    .addIf(q.type, 'income_type = ?', q.type).addIf(q.status, 'status = ?', q.status)
    .addIf(q.from, 'payment_date >= ?', q.from).addIf(q.to, 'payment_date <= ?', q.to);
  if (q.unallocated === '1') lq.add(`customer_invoice_id is null and income_type <> 'OTHER' and status = 'POSTED' and amount > allocated_amount`);
  return lq.page(ctx.db, { ...q, sortable: { date: 'payment_date', amount: 'amount' }, defaultSort: 'created_at' });
}));
incomeRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(incomeSchema.extend({ customerInvoiceId: z.string().uuid().optional().nullable() }));
  return recordCustomerPayment(ctx, { ...b, type: b.type });
}));
incomeRouter.post('/:id/allocate', owner(async (ctx) => allocateAdvance(ctx, ctx.params.id, ctx.body(z.object({ customerInvoiceId: z.string().uuid(), amount: z.coerce.number().positive() })))));
incomeRouter.post('/:id/reverse', owner(async (ctx) => { await reverseCustomerPayment(ctx, ctx.params.id, ctx.body(reversalSchema).reason); return { ok: true }; }));

// ───────────── Customer invoices ─────────────
export const invoicesRouter = Router();
const INV_LIST = `select * from (select i.*, c.name as client_name, c.gstin as client_gstin, c.address as client_address, p.name as project_name, p.code as project_code, m.name as milestone_name,
    (i.total - i.paid_amount) as outstanding,
    case when i.status in ('ISSUED','PARTIALLY_PAID') and i.due_date < current_date then 'OVERDUE' else i.status end as display_status
  from app.customer_invoices i join app.clients c on c.id = i.client_id join app.projects p on p.id = i.project_id left join app.project_milestones m on m.id = i.milestone_id) x`;
invoicesRouter.get('/', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ clientId: z.string().optional() }));
  const lq = new ListQuery(INV_LIST).add('company_id = ?', ctx.companyId).search(q.search, ['invoice_number', 'client_name', 'project_name'])
    .addIf(q.status, q.status === 'OUTSTANDING' ? `status in ('ISSUED','PARTIALLY_PAID')` : 'display_status = ?', ...(q.status === 'OUTSTANDING' ? [] : [q.status]))
    .addIf(q.projectId, 'project_id = ?::uuid', q.projectId).addIf(q.clientId, 'client_id = ?::uuid', q.clientId)
    .addIf(q.from, 'invoice_date >= ?', q.from).addIf(q.to, 'invoice_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'invoice_date', due: 'due_date', total: 'total', outstanding: 'outstanding' }, defaultSort: 'created_at' });
}));
invoicesRouter.get('/:id', owner(async (ctx) => {
  const inv = await one<any>(ctx.db, `${INV_LIST} where id = $1 and company_id = $2`, [ctx.params.id, ctx.companyId]);
  if (!inv) throw notFound('Invoice');
  const items = await many(ctx.db, 'select * from app.customer_invoice_items where invoice_id = $1 order by sort_order', [inv.id]);
  const payments = await many(ctx.db, `select cp.receipt_number, cp.payment_date, cp.amount, cp.method, cp.reference, cp.status, 'RECEIPT' as kind from app.customer_payments cp where cp.customer_invoice_id = $1
      union all select cp.receipt_number, pa.created_at::date, pa.amount, 'ADVANCE', cp.reference, 'POSTED', 'ADVANCE_APPLIED' from app.payment_allocations pa join app.customer_payments cp on cp.id = pa.customer_payment_id where pa.customer_invoice_id = $1
      order by 2`, [inv.id]);
  const company = await one(ctx.db, 'select name, legal_name, address, gstin, pan, phone, email, bank_name, bank_account_number, bank_ifsc, logo_path from app.companies where id = $1', [ctx.companyId]);
  return { invoice: inv, items, payments, company };
}));
invoicesRouter.post('/', owner(async (ctx) => createCustomerInvoice(ctx, ctx.body(customerInvoiceSchema))));
invoicesRouter.post('/:id/issue', owner(async (ctx) => { await issueCustomerInvoice(ctx, ctx.params.id); return { ok: true }; }));
invoicesRouter.post('/:id/cancel', owner(async (ctx) => { await cancelCustomerInvoice(ctx, ctx.params.id, ctx.body(reversalSchema).reason); return { ok: true }; }));

export const customerPaymentsRouter = Router();
customerPaymentsRouter.post('/', owner(async (ctx) => recordCustomerPayment(ctx, ctx.body(customerPaymentSchema))));

// ───────────── Milestones ─────────────
export const milestonesRouter = Router();
milestonesRouter.get('/', owner(async (ctx) => {
  const { projectId } = ctx.query(z.object({ projectId: z.string().uuid() }));
  const milestones = await many(ctx.db, `select m.*, ph.name as stage_name, (select i.id from app.customer_invoices i where i.milestone_id = m.id and i.status <> 'CANCELLED' limit 1) as invoice_id
      from app.project_milestones m left join app.project_phases ph on ph.id = m.stage_id where m.project_id = $1 and m.company_id = $2 and m.active order by m.sequence`, [projectId, ctx.companyId]);
  const revisions = await many(ctx.db, `select r.revision, r.reason, r.created_at, u.name as created_by_name from app.milestone_revisions r left join app.users u on u.id = r.created_by where r.project_id = $1 order by r.revision desc`, [projectId]);
  return { milestones, revisions };
}));
milestonesRouter.put('/', owner(async (ctx) => {
  const schema = z.object({ ...milestonePlanSchema.shape, milestones: z.array(z.object({ id: z.string().uuid().optional().nullable(), name: z.string().trim().min(1).max(100), percentage: z.coerce.number().min(0).max(100), dueDate: z.coerce.date().optional().nullable(), stageId: z.string().uuid().optional().nullable() })).min(1) })
    .refine((v) => Math.abs(v.milestones.reduce((s, m) => s + m.percentage, 0) - 100) < 0.001, { message: 'Milestone percentages must total 100%', path: ['milestones'] });
  return setMilestonePlan(ctx, ctx.body(schema));
}));

// ───────────── Financial accounts ─────────────
export const accountsRouter = Router();
accountsRouter.get('/', owner(async (ctx) => {
  const rows = await many<any>(ctx.db, `select fa.*, coalesce((select sum(l.debit - l.credit) from app.journal_entry_lines l where l.financial_account_id = fa.id), 0) as balance,
      (select count(*) from app.journal_entry_lines l left join app.bank_reconciliations br on br.line_id = l.id where l.financial_account_id = fa.id and br.id is null)::int as unreconciled
    from app.financial_accounts fa where fa.company_id = $1 order by fa.active desc, fa.type, fa.name`, [ctx.companyId]);
  return rows;
}));
accountsRouter.post('/', owner(async (ctx) => {
  const b = ctx.body(financialAccountSchema);
  const fa = await createFinancialAccount(ctx.db, ctx.companyId, ctx.userId, b);
  await ctx.audit('FINANCIAL_ACCOUNT_CREATED', 'financial_account', fa.id, { name: b.name, opening: b.openingBalance });
  return fa;
}));
accountsRouter.put('/:id', owner(async (ctx) => {
  const b = ctx.body(z.object({ name: z.string().trim().min(2).max(100), bankName: z.string().max(120).optional().nullable(), accountNumber: z.string().max(30).optional().nullable(), ifsc: z.string().max(15).optional().nullable(), upiId: z.string().max(80).optional().nullable(), active: z.boolean() }));
  const fa = await mustFind<any>(ctx.db, 'financial_accounts', ctx.params.id, 'Account');
  if (!b.active && Math.abs(await financialAccountBalance(ctx.db, fa.id)) > 0.004) throw badRequest('Transfer the balance out before deactivating this account');
  await ctx.db.query('update app.financial_accounts set name = $2, bank_name = $3, account_number = $4, ifsc = $5, upi_id = $6, active = $7 where id = $1', [fa.id, b.name, b.bankName ?? null, b.accountNumber ?? null, b.ifsc ?? null, b.upiId ?? null, b.active]);
  await ctx.audit('FINANCIAL_ACCOUNT_UPDATED', 'financial_account', fa.id, { active: b.active });
  return { ok: true };
}));
accountsRouter.get('/:id/statement', owner(async (ctx) => {
  const q = ctx.query(z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() }));
  const fa = await mustFind<any>(ctx.db, 'financial_accounts', ctx.params.id, 'Account');
  const from = q.from ?? new Date(new Date().getFullYear(), new Date().getMonth() - 2, 1);
  const to = q.to ?? new Date();
  const opening = await one<any>(ctx.db, 'select coalesce(sum(debit - credit),0) as v from app.journal_entry_lines where financial_account_id = $1 and entry_date < $2', [fa.id, from]);
  const lines = await many<any>(ctx.db, `select * from app.financial_transactions where financial_account_id = $1 and date between $2 and $3 order by date, transaction_id`, [fa.id, from, to]);
  let bal = Number(opening.v);
  return { account: fa, opening: round2(bal), lines: lines.map((l) => ({ ...l, balance: (bal = round2(bal + Number(l.amount))) })), closing: round2(bal), from, to };
}));
accountsRouter.post('/transfers', owner(async (ctx) => transferFunds(ctx, ctx.body(accountTransferSchema))));
accountsRouter.post('/reconcile', owner(async (ctx) => { const b = ctx.body(reconcileSchema); return reconcileLines(ctx, b.lineIds, b.statementDate); }));

// ───────────── Ledger (read-only; corrections via reversals in each module) ─────────────
export const ledgerRouter = Router();
ledgerRouter.get('/entries', owner(async (ctx) => {
  const q = ctx.query(listQuerySchema.extend({ sourceType: z.string().optional() }));
  const lq = new ListQuery(`select * from (select e.*, u.name as created_by_name from app.journal_entries e left join app.users u on u.id = e.created_by) x`)
    .add('company_id = ?', ctx.companyId).search(q.search, ['entry_number', 'description', 'source_type'])
    .addIf(q.sourceType, 'source_type = ?', q.sourceType).addIf(q.status, 'status = ?', q.status)
    .addIf(q.from, 'entry_date >= ?', q.from).addIf(q.to, 'entry_date <= ?', q.to);
  return lq.page(ctx.db, { ...q, sortable: { date: 'entry_date', total: 'total', createdAt: 'created_at' }, defaultSort: 'created_at' });
}));
ledgerRouter.get('/entries/:id', owner(async (ctx) => {
  const e = await one<any>(ctx.db, 'select * from app.journal_entries where id = $1 and company_id = $2', [ctx.params.id, ctx.companyId]);
  if (!e) throw notFound('Journal entry');
  const lines = await many(ctx.db, `select l.*, a.code as account_code, a.name as account_name, p.name as project_name, s.name as site_name from app.journal_entry_lines l
      join app.chart_of_accounts a on a.id = l.account_id left join app.projects p on p.id = l.project_id left join app.project_sites s on s.id = l.site_id where l.entry_id = $1 order by l.debit desc`, [e.id]);
  return { entry: e, lines };
}));
ledgerRouter.get('/accounts', owner(async (ctx) => many(ctx.db, `select a.*, coalesce(sum(l.debit),0) as debit, coalesce(sum(l.credit),0) as credit,
    case when a.type in ('ASSET','EXPENSE') then coalesce(sum(l.debit - l.credit),0) else coalesce(sum(l.credit - l.debit),0) end as balance
  from app.chart_of_accounts a left join app.journal_entry_lines l on l.account_id = a.id where a.company_id = $1 group by a.id order by a.code`, [ctx.companyId])));
