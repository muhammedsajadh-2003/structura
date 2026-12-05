import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { route, type Ctx } from '../../core/http';
import { many, one } from '../../core/sql';
import { badRequest, notFound } from '../../core/errors';
import { ratioPct, round2 } from '../../core/money';
import { assertFeature, hasFeature } from '../../services/entitlement.service';
import { budgetVsActual, projectFinancials } from '../../services/costing.service';

type ColType = 'text' | 'money' | 'number' | 'date' | 'pct' | 'status';
interface Col { key: string; label: string; type?: ColType }
interface Filters { from: string; to: string; projectId?: string; siteId?: string; supplierId?: string; workerId?: string; clientId?: string; categoryId?: string; status?: string; accountId?: string }
interface ReportDef {
  title: string; group: 'Project' | 'Material' | 'Labour' | 'Financial'; description: string; advanced?: boolean; filters: string[];
  columns: Col[]; run: (ctx: Ctx, f: Filters) => Promise<any[]>; totals?: string[];
}

const pf = (f: Filters, col = 'project_id', idx = 4) => (f.projectId ? ` and ${col} = $${idx}` : '');
const base = (ctx: Ctx, f: Filters) => [ctx.companyId, f.from, f.to, ...(f.projectId ? [f.projectId] : [])];

const REPORTS: Record<string, ReportDef> = {
  // ───────────── Project ─────────────
  'project-summary': {
    title: 'Project summary', group: 'Project', description: 'Contract, revenue, cost, profit and completion for every project.', filters: ['status'],
    columns: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Project' }, { key: 'status', label: 'Status', type: 'status' }, { key: 'revisedContractValue', label: 'Contract', type: 'money' },
      { key: 'recognizedRevenue', label: 'Revenue', type: 'money' }, { key: 'paymentsReceived', label: 'Received', type: 'money' }, { key: 'actualCost', label: 'Actual cost', type: 'money' },
      { key: 'profit', label: 'Profit', type: 'money' }, { key: 'profitMargin', label: 'Margin', type: 'pct' }, { key: 'completionPct', label: 'Complete', type: 'pct' }],
    totals: ['revisedContractValue', 'recognizedRevenue', 'paymentsReceived', 'actualCost', 'profit'],
    run: async (ctx, f) => {
      const ps = await many<any>(ctx.db, `select id, code, name, status from app.projects where company_id = $1 and deleted_at is null ${f.status ? 'and status = $2' : ''} order by code`, f.status ? [ctx.companyId, f.status] : [ctx.companyId]);
      const fin = await projectFinancials(ctx.db, ctx.companyId, ps.map((p) => p.id));
      return ps.map((p) => ({ ...p, ...fin.get(p.id) }));
    },
  },
  'project-progress': {
    title: 'Project progress', group: 'Project', description: 'Schedule and task progress by project.', filters: ['projectId'],
    columns: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Project' }, { key: 'startDate', label: 'Start', type: 'date' }, { key: 'expectedEndDate', label: 'Expected end', type: 'date' },
      { key: 'totalTasks', label: 'Tasks', type: 'number' }, { key: 'completedTasks', label: 'Done', type: 'number' }, { key: 'overdueTasks', label: 'Overdue', type: 'number' },
      { key: 'delays', label: 'Delays reported', type: 'number' }, { key: 'completionPct', label: 'Complete', type: 'pct' }, { key: 'status', label: 'Status', type: 'status' }],
    run: (ctx, f) => many(ctx.db, `select p.code, p.name, p.start_date, p.expected_end_date, p.completion_pct, p.status,
        (select count(*) from app.project_tasks t where t.project_id = p.id and t.deleted_at is null)::int as total_tasks,
        (select count(*) from app.project_tasks t where t.project_id = p.id and t.deleted_at is null and t.status = 'COMPLETED')::int as completed_tasks,
        (select count(*) from app.project_tasks t where t.project_id = p.id and t.deleted_at is null and t.status <> 'COMPLETED' and t.due_date < current_date)::int as overdue_tasks,
        (select count(*) from app.site_progress_updates u where u.project_id = p.id and u.is_delay and u.work_date between $2 and $3)::int as delays
      from app.projects p where p.company_id = $1 and p.deleted_at is null ${pf(f, 'p.id')} order by p.code`, base(ctx, f)),
  },
  'project-cost': {
    title: 'Project cost by category', group: 'Project', description: 'Recognised cost from the ledger split by cost category.', filters: ['projectId', 'date'],
    columns: [{ key: 'project', label: 'Project' }, { key: 'material', label: 'Material', type: 'money' }, { key: 'labour', label: 'Labour', type: 'money' }, { key: 'equipment', label: 'Equipment', type: 'money' },
      { key: 'transport', label: 'Transport', type: 'money' }, { key: 'siteOperations', label: 'Site ops', type: 'money' }, { key: 'other', label: 'Other', type: 'money' }, { key: 'total', label: 'Total', type: 'money' }],
    totals: ['material', 'labour', 'equipment', 'transport', 'siteOperations', 'other', 'total'],
    run: (ctx, f) => many(ctx.db, `select p.name as project,
        sum(l.debit - l.credit) filter (where a.cost_category = 'MATERIAL') as material, sum(l.debit - l.credit) filter (where a.cost_category = 'LABOUR') as labour,
        sum(l.debit - l.credit) filter (where a.cost_category = 'EQUIPMENT') as equipment, sum(l.debit - l.credit) filter (where a.cost_category = 'TRANSPORT') as transport,
        sum(l.debit - l.credit) filter (where a.cost_category = 'SITE_OPERATIONS') as site_operations, sum(l.debit - l.credit) filter (where a.cost_category in ('OTHER','INDIRECT')) as other,
        sum(l.debit - l.credit) as total
      from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id and a.type = 'EXPENSE' join app.projects p on p.id = l.project_id
      where l.company_id = $1 and l.entry_date between $2 and $3 ${pf(f, 'l.project_id')} group by p.name order by p.name`, base(ctx, f)),
  },
  'project-income': {
    title: 'Project income', group: 'Project', description: 'Invoiced revenue and cash received per project.', filters: ['projectId', 'date'],
    columns: [{ key: 'project', label: 'Project' }, { key: 'invoiced', label: 'Invoiced (incl. GST)', type: 'money' }, { key: 'revenue', label: 'Recognised revenue', type: 'money' },
      { key: 'received', label: 'Cash received', type: 'money' }, { key: 'advances', label: 'Unapplied advances', type: 'money' }, { key: 'outstanding', label: 'Outstanding', type: 'money' }],
    totals: ['invoiced', 'revenue', 'received', 'advances', 'outstanding'],
    run: (ctx, f) => many(ctx.db, `select p.name as project,
        coalesce((select sum(i.total) from app.customer_invoices i where i.project_id = p.id and i.status <> 'CANCELLED' and i.status <> 'DRAFT' and i.invoice_date between $2 and $3), 0) as invoiced,
        coalesce((select sum(l.credit - l.debit) from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id and a.type = 'INCOME' where l.project_id = p.id and l.entry_date between $2 and $3), 0) as revenue,
        coalesce((select sum(c.amount) from app.customer_payments c where c.project_id = p.id and c.status = 'POSTED' and c.payment_date between $2 and $3), 0) as received,
        coalesce((select sum(c.amount - c.allocated_amount) from app.customer_payments c where c.project_id = p.id and c.status = 'POSTED' and c.customer_invoice_id is null and c.income_type <> 'OTHER'), 0) as advances,
        coalesce((select sum(i.total - i.paid_amount) from app.customer_invoices i where i.project_id = p.id and i.status in ('ISSUED','PARTIALLY_PAID')), 0) as outstanding
      from app.projects p where p.company_id = $1 and p.deleted_at is null ${pf(f, 'p.id')} order by p.name`, base(ctx, f)),
  },
  'project-expenses': {
    title: 'Project expenses', group: 'Project', description: 'Approved expenses by project and category.', filters: ['projectId', 'siteId', 'date', 'categoryId'],
    columns: [{ key: 'expenseDate', label: 'Date', type: 'date' }, { key: 'expenseNumber', label: 'No.' }, { key: 'project', label: 'Project' }, { key: 'site', label: 'Site' }, { key: 'category', label: 'Category' },
      { key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'taxAmount', label: 'GST', type: 'money' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'status', label: 'Status', type: 'status' }],
    totals: ['amount', 'taxAmount', 'total'],
    run: (ctx, f) => {
      const params: unknown[] = base(ctx, f);
      const extra = [f.siteId && `and e.site_id = $${params.push(f.siteId)}::uuid`, f.categoryId && `and e.category_id = $${params.push(f.categoryId)}::uuid`].filter(Boolean).join(' ');
      return many(ctx.db, `select e.expense_date, e.expense_number, p.name as project, s.name as site, c.name as category, e.description, e.amount, e.tax_amount, e.total, e.status
      from app.expenses e join app.expense_categories c on c.id = e.category_id left join app.projects p on p.id = e.project_id left join app.project_sites s on s.id = e.site_id
      where e.company_id = $1 and e.expense_date between $2 and $3 and e.status in ('APPROVED','PAID','PARTIALLY_PAID') ${pf(f, 'e.project_id')} ${extra} order by e.expense_date desc`, params);
    },
  },
  'project-profitability': {
    title: 'Project profitability comparison', group: 'Project', advanced: true, description: 'Revenue, cost, profit, margin, variance and cost/sqft side by side.', filters: [],
    columns: [{ key: 'name', label: 'Project' }, { key: 'recognizedRevenue', label: 'Revenue', type: 'money' }, { key: 'actualCost', label: 'Actual cost', type: 'money' }, { key: 'profit', label: 'Profit', type: 'money' },
      { key: 'profitMargin', label: 'Margin', type: 'pct' }, { key: 'budgetVariance', label: 'Budget variance', type: 'money' }, { key: 'forecastFinalCost', label: 'Forecast cost', type: 'money' },
      { key: 'completionPct', label: 'Complete', type: 'pct' }, { key: 'costPerSqft', label: 'Cost / sqft', type: 'money' }],
    totals: ['recognizedRevenue', 'actualCost', 'profit'],
    run: async (ctx) => {
      const ps = await many<any>(ctx.db, `select id, name from app.projects where company_id = $1 and deleted_at is null and status <> 'CANCELLED' order by name`, [ctx.companyId]);
      const fin = await projectFinancials(ctx.db, ctx.companyId, ps.map((p) => p.id));
      return ps.map((p) => ({ name: p.name, ...fin.get(p.id) })).sort((a: any, b: any) => b.profit - a.profit);
    },
  },
  'budget-vs-actual': {
    title: 'Budget vs actual', group: 'Project', advanced: true, description: 'Approved budget against recognised cost per category.', filters: ['projectId'],
    columns: [{ key: 'project', label: 'Project' }, { key: 'category', label: 'Category', type: 'status' }, { key: 'budget', label: 'Budget', type: 'money' }, { key: 'actual', label: 'Actual', type: 'money' },
      { key: 'variance', label: 'Variance', type: 'money' }, { key: 'utilization', label: 'Utilisation', type: 'pct' }],
    totals: ['budget', 'actual', 'variance'],
    run: async (ctx, f) => {
      const ps = await many<any>(ctx.db, `select id, name from app.projects where company_id = $1 and deleted_at is null ${f.projectId ? 'and id = $2' : ''} order by name`, f.projectId ? [ctx.companyId, f.projectId] : [ctx.companyId]);
      const out: any[] = [];
      for (const p of ps) for (const r of (await budgetVsActual(ctx.db, ctx.companyId, p.id)).byCategory) if (r.budget || r.actual) out.push({ project: p.name, ...r });
      return out;
    },
  },
  'project-cash-flow': {
    title: 'Project cash flow', group: 'Project', advanced: true, description: 'Monthly cash in and out attributed to each project.', filters: ['projectId', 'date'],
    columns: [{ key: 'month', label: 'Month' }, { key: 'project', label: 'Project' }, { key: 'cashIn', label: 'Cash in', type: 'money' }, { key: 'cashOut', label: 'Cash out', type: 'money' }, { key: 'net', label: 'Net', type: 'money' }],
    totals: ['cashIn', 'cashOut', 'net'],
    run: (ctx, f) => many(ctx.db, `select to_char(date_trunc('month', l.entry_date), 'YYYY-MM') as month, p.name as project, sum(l.debit) as cash_in, sum(l.credit) as cash_out, sum(l.debit - l.credit) as net
      from app.journal_entry_lines l join app.projects p on p.id = l.project_id where l.company_id = $1 and l.financial_account_id is not null and l.entry_date between $2 and $3 ${pf(f, 'l.project_id')}
      group by 1, p.name order by 1, p.name`, base(ctx, f)),
  },
  'site-performance': {
    title: 'Site-wise performance', group: 'Project', advanced: true, description: 'Cost, man-days, consumption and reporting discipline per site.', filters: ['projectId', 'date'],
    columns: [{ key: 'site', label: 'Site' }, { key: 'project', label: 'Project' }, { key: 'cost', label: 'Recognised cost', type: 'money' }, { key: 'manDays', label: 'Man-days', type: 'number' },
      { key: 'materialValue', label: 'Material consumed', type: 'money' }, { key: 'reports', label: 'Reports', type: 'number' }, { key: 'openIssues', label: 'Open issues', type: 'number' }, { key: 'delays', label: 'Delays', type: 'number' }],
    totals: ['cost', 'manDays', 'materialValue'],
    run: (ctx, f) => many(ctx.db, `select s.name as site, p.name as project,
        coalesce((select sum(l.debit - l.credit) from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id and a.type = 'EXPENSE' where l.site_id = s.id and l.entry_date between $2 and $3), 0) as cost,
        coalesce((select sum(case a.status when 'PRESENT' then 1 when 'HALF_DAY' then 0.5 else 0 end) from app.attendance a where a.site_id = s.id and a.work_date between $2 and $3), 0) as man_days,
        coalesce((select sum(c.total_value) from app.material_consumption c where c.site_id = s.id and c.consumption_date between $2 and $3), 0) as material_value,
        (select count(*) from app.daily_site_reports r where r.site_id = s.id and r.status <> 'DRAFT' and r.report_date between $2 and $3)::int as reports,
        (select count(*) from app.site_issues i where i.site_id = s.id and i.status not in ('RESOLVED','CLOSED'))::int as open_issues,
        (select count(*) from app.site_progress_updates u where u.site_id = s.id and u.is_delay and u.work_date between $2 and $3)::int as delays
      from app.project_sites s join app.projects p on p.id = s.project_id where s.company_id = $1 and s.deleted_at is null ${pf(f, 's.project_id')} order by p.name, s.name`, base(ctx, f)),
  },

  // ───────────── Material ─────────────
  'material-purchases': {
    title: 'Material purchases', group: 'Material', description: 'Accepted goods received by material and supplier.', filters: ['projectId', 'supplierId', 'date'],
    columns: [{ key: 'receivedDate', label: 'Date', type: 'date' }, { key: 'grnNumber', label: 'GRN' }, { key: 'poNumber', label: 'PO' }, { key: 'supplier', label: 'Supplier' }, { key: 'material', label: 'Material' },
      { key: 'acceptedQty', label: 'Accepted', type: 'number' }, { key: 'unit', label: 'Unit' }, { key: 'unitCost', label: 'Rate', type: 'money' }, { key: 'value', label: 'Value', type: 'money' }],
    totals: ['value'],
    run: (ctx, f) => many(ctx.db, `select g.received_date, g.grn_number, po.po_number, s.name as supplier, m.name as material, gi.accepted_qty, m.unit, gi.unit_cost, gi.value
      from app.grn_items gi join app.goods_received_notes g on g.id = gi.grn_id join app.purchase_orders po on po.id = g.po_id join app.suppliers s on s.id = g.supplier_id join app.materials m on m.id = gi.material_id
      where gi.company_id = $1 and g.received_date between $2 and $3 ${pf(f, 'po.project_id')} ${f.supplierId ? `and g.supplier_id = '${f.supplierId}'::uuid` : ''} order by g.received_date desc`, base(ctx, f)),
  },
  'material-consumption': {
    title: 'Material consumption', group: 'Material', description: 'Quantities and value consumed per site.', filters: ['projectId', 'siteId', 'date'],
    columns: [{ key: 'consumptionDate', label: 'Date', type: 'date' }, { key: 'consumptionNumber', label: 'No.' }, { key: 'site', label: 'Site' }, { key: 'material', label: 'Material' },
      { key: 'quantity', label: 'Consumed', type: 'number' }, { key: 'wastage', label: 'Wastage', type: 'number' }, { key: 'unit', label: 'Unit' }, { key: 'value', label: 'Value', type: 'money' }, { key: 'task', label: 'Task' }],
    totals: ['value'],
    run: (ctx, f) => many(ctx.db, `select c.consumption_date, c.consumption_number, s.name as site, m.name as material, i.quantity, i.wastage, m.unit, i.value, t.title as task
      from app.material_consumption_items i join app.material_consumption c on c.id = i.consumption_id join app.project_sites s on s.id = c.site_id join app.materials m on m.id = i.material_id
      left join app.project_tasks t on t.id = c.task_id where i.company_id = $1 and c.consumption_date between $2 and $3 ${pf(f, 'c.project_id')} ${f.siteId ? `and c.site_id = '${f.siteId}'::uuid` : ''} order by c.consumption_date desc`, base(ctx, f)),
  },
  'inventory-balance': {
    title: 'Inventory balance', group: 'Material', description: 'Current stock by warehouse at weighted-average cost.', filters: [],
    columns: [{ key: 'warehouse', label: 'Location' }, { key: 'material', label: 'Material' }, { key: 'code', label: 'Code' }, { key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'unit', label: 'Unit' },
      { key: 'avgCost', label: 'Avg cost', type: 'money' }, { key: 'value', label: 'Value', type: 'money' }, { key: 'minStock', label: 'Min stock', type: 'number' }],
    totals: ['value'],
    run: (ctx) => many(ctx.db, `select w.name as warehouse, m.name as material, m.code, b.quantity, m.unit, case when b.quantity > 0 then b.value / b.quantity else 0 end as avg_cost, b.value, m.min_stock
      from app.stock_balances b join app.materials m on m.id = b.material_id join app.warehouses w on w.id = b.warehouse_id where b.company_id = $1 and b.quantity <> 0 order by w.name, m.name`, [ctx.companyId]),
  },
  'stock-movement': {
    title: 'Stock movement', group: 'Material', description: 'Every inventory ledger transaction in the period.', filters: ['projectId', 'date'],
    columns: [{ key: 'txnDate', label: 'Date', type: 'date' }, { key: 'txnNumber', label: 'Txn' }, { key: 'txnType', label: 'Type', type: 'status' }, { key: 'material', label: 'Material' }, { key: 'warehouse', label: 'Location' },
      { key: 'qtyIn', label: 'In', type: 'number' }, { key: 'qtyOut', label: 'Out', type: 'number' }, { key: 'balanceQty', label: 'Balance', type: 'number' }, { key: 'value', label: 'Value', type: 'money' }],
    run: (ctx, f) => many(ctx.db, `select t.txn_date, t.txn_number, t.txn_type, m.name as material, w.name as warehouse, t.qty_in, t.qty_out, t.balance_qty, t.value
      from app.inventory_transactions t join app.materials m on m.id = t.material_id join app.warehouses w on w.id = t.warehouse_id
      where t.company_id = $1 and t.txn_date between $2 and $3 ${pf(f, 't.project_id')} order by t.created_at desc limit 5000`, base(ctx, f)),
  },
  wastage: {
    title: 'Wastage & damage', group: 'Material', description: 'Wastage, damage and transit losses.', filters: ['projectId', 'date'],
    columns: [{ key: 'txnDate', label: 'Date', type: 'date' }, { key: 'txnType', label: 'Type', type: 'status' }, { key: 'material', label: 'Material' }, { key: 'site', label: 'Site' },
      { key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'unit', label: 'Unit' }, { key: 'value', label: 'Value', type: 'money' }, { key: 'notes', label: 'Notes' }],
    totals: ['value'],
    run: (ctx, f) => many(ctx.db, `select t.txn_date, t.txn_type, m.name as material, s.name as site, t.qty_out as quantity, m.unit, t.value, t.notes
      from app.inventory_transactions t join app.materials m on m.id = t.material_id left join app.project_sites s on s.id = t.site_id
      where t.company_id = $1 and t.txn_type in ('WASTAGE','DAMAGE') and t.txn_date between $2 and $3 ${pf(f, 't.project_id')} order by t.txn_date desc`, base(ctx, f)),
  },
  'material-valuation': {
    title: 'Material valuation', group: 'Material', description: 'Company-wide stock value per material (reconciles to the Inventory ledger account).', filters: [],
    columns: [{ key: 'material', label: 'Material' }, { key: 'category', label: 'Category' }, { key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'unit', label: 'Unit' }, { key: 'avgCost', label: 'Avg cost', type: 'money' }, { key: 'value', label: 'Value', type: 'money' }],
    totals: ['value'],
    run: (ctx) => many(ctx.db, `select m.name as material, m.category, sum(b.quantity) as quantity, m.unit, case when sum(b.quantity) > 0 then sum(b.value) / sum(b.quantity) else 0 end as avg_cost, sum(b.value) as value
      from app.stock_balances b join app.materials m on m.id = b.material_id where b.company_id = $1 group by m.id, m.name, m.category, m.unit having sum(b.quantity) <> 0 or sum(b.value) <> 0 order by value desc`, [ctx.companyId]),
  },
  'supplier-purchases': {
    title: 'Supplier-wise purchases', group: 'Material', description: 'Purchase orders, receipts, billing and payments per supplier.', filters: ['date'],
    columns: [{ key: 'supplier', label: 'Supplier' }, { key: 'orders', label: 'POs', type: 'number' }, { key: 'ordered', label: 'Ordered', type: 'money' }, { key: 'received', label: 'Received', type: 'money' },
      { key: 'billed', label: 'Billed', type: 'money' }, { key: 'paid', label: 'Paid', type: 'money' }, { key: 'outstanding', label: 'Outstanding', type: 'money' }],
    totals: ['ordered', 'received', 'billed', 'paid', 'outstanding'],
    run: (ctx, f) => many(ctx.db, `select s.name as supplier,
        (select count(*) from app.purchase_orders po where po.supplier_id = s.id and po.status <> 'CANCELLED' and po.order_date between $2 and $3)::int as orders,
        coalesce((select sum(po.total) from app.purchase_orders po where po.supplier_id = s.id and po.status <> 'CANCELLED' and po.order_date between $2 and $3), 0) as ordered,
        coalesce((select sum(g.accepted_value) from app.goods_received_notes g where g.supplier_id = s.id and g.received_date between $2 and $3), 0) as received,
        coalesce((select sum(i.total) from app.supplier_invoices i where i.supplier_id = s.id and i.status <> 'CANCELLED' and i.invoice_date between $2 and $3), 0) as billed,
        coalesce((select sum(p.amount) from app.supplier_payments p where p.supplier_id = s.id and p.status = 'POSTED' and p.payment_date between $2 and $3), 0) as paid,
        coalesce((select sum(i.total - i.paid_amount) from app.supplier_invoices i where i.supplier_id = s.id and i.status in ('UNPAID','PARTIALLY_PAID')), 0) as outstanding
      from app.suppliers s where s.company_id = $1 and s.deleted_at is null order by ordered desc`, [ctx.companyId, f.from, f.to]),
  },

  // ───────────── Labour ─────────────
  attendance: {
    title: 'Attendance summary', group: 'Labour', description: 'Present, half-day, absent and overtime per worker.', filters: ['siteId', 'workerId', 'date'],
    columns: [{ key: 'worker', label: 'Worker' }, { key: 'code', label: 'Code' }, { key: 'category', label: 'Category' }, { key: 'present', label: 'Present', type: 'number' }, { key: 'halfDay', label: 'Half-day', type: 'number' },
      { key: 'absent', label: 'Absent', type: 'number' }, { key: 'leave', label: 'Leave', type: 'number' }, { key: 'workingDays', label: 'Working days', type: 'number' }, { key: 'overtime', label: 'OT hours', type: 'number' }],
    totals: ['workingDays', 'overtime'],
    run: (ctx, f) => many(ctx.db, `select w.name as worker, w.code, w.category,
        count(*) filter (where a.status = 'PRESENT')::int as present, count(*) filter (where a.status = 'HALF_DAY')::int as half_day,
        count(*) filter (where a.status = 'ABSENT')::int as absent, count(*) filter (where a.status = 'LEAVE')::int as leave,
        sum(case a.status when 'PRESENT' then 1 when 'HALF_DAY' then 0.5 else 0 end) as working_days, sum(a.overtime_hours) as overtime
      from app.attendance a join app.workers w on w.id = a.worker_id where a.company_id = $1 and a.work_date between $2 and $3
      ${f.siteId ? `and a.site_id = '${f.siteId}'::uuid` : ''} ${f.workerId ? `and a.worker_id = '${f.workerId}'::uuid` : ''} group by w.id, w.name, w.code, w.category order by w.name`, [ctx.companyId, f.from, f.to]),
  },
  'monthly-working-days': {
    title: 'Monthly working days', group: 'Labour', description: 'Working-day units per worker per month.', filters: ['date'],
    columns: [{ key: 'month', label: 'Month' }, { key: 'worker', label: 'Worker' }, { key: 'workingDays', label: 'Working days', type: 'number' }, { key: 'overtime', label: 'OT hours', type: 'number' }],
    run: (ctx, f) => many(ctx.db, `select to_char(date_trunc('month', a.work_date), 'YYYY-MM') as month, w.name as worker,
        sum(case a.status when 'PRESENT' then 1 when 'HALF_DAY' then 0.5 else 0 end) as working_days, sum(a.overtime_hours) as overtime
      from app.attendance a join app.workers w on w.id = a.worker_id where a.company_id = $1 and a.work_date between $2 and $3 group by 1, w.name order by 1 desc, w.name`, [ctx.companyId, f.from, f.to]),
  },
  overtime: {
    title: 'Overtime', group: 'Labour', description: 'Overtime hours by date, site and worker.', filters: ['siteId', 'date'],
    columns: [{ key: 'workDate', label: 'Date', type: 'date' }, { key: 'worker', label: 'Worker' }, { key: 'site', label: 'Site' }, { key: 'overtimeHours', label: 'OT hours', type: 'number' }, { key: 'otAmount', label: 'OT value (current rate)', type: 'money' }],
    totals: ['overtimeHours', 'otAmount'],
    run: (ctx, f) => many(ctx.db, `select a.work_date, w.name as worker, s.name as site, a.overtime_hours, a.overtime_hours * w.overtime_rate_per_hour as ot_amount
      from app.attendance a join app.workers w on w.id = a.worker_id join app.project_sites s on s.id = a.site_id where a.company_id = $1 and a.overtime_hours > 0 and a.work_date between $2 and $3
      ${f.siteId ? `and a.site_id = '${f.siteId}'::uuid` : ''} order by a.work_date desc`, [ctx.companyId, f.from, f.to]),
  },
  'wage-calculation': {
    title: 'Wage calculation', group: 'Labour', description: 'Wage snapshots per worker for payroll periods in range.', filters: ['date', 'workerId'],
    columns: [{ key: 'period', label: 'Period' }, { key: 'worker', label: 'Worker' }, { key: 'dayUnits', label: 'Days', type: 'number' }, { key: 'dailyWageSnapshot', label: 'Daily wage', type: 'money' },
      { key: 'baseWages', label: 'Base', type: 'money' }, { key: 'overtimeAmount', label: 'OT', type: 'money' }, { key: 'gross', label: 'Gross', type: 'money' }, { key: 'advanceRecovery', label: 'Advance', type: 'money' },
      { key: 'deductions', label: 'Deductions', type: 'money' }, { key: 'netPayable', label: 'Net', type: 'money' }, { key: 'paidAmount', label: 'Paid', type: 'money' }, { key: 'status', label: 'Status', type: 'status' }],
    totals: ['gross', 'netPayable', 'paidAmount'],
    run: (ctx, f) => many(ctx.db, `select p.name as period, w.name as worker, r.day_units, r.daily_wage_snapshot, r.base_wages, r.overtime_amount, r.gross, r.advance_recovery, r.deductions, r.net_payable, r.paid_amount, r.status
      from app.wage_records r join app.payroll_periods p on p.id = r.payroll_period_id join app.workers w on w.id = r.worker_id
      where r.company_id = $1 and p.end_date >= $2 and p.start_date <= $3 ${f.workerId ? `and r.worker_id = '${f.workerId}'::uuid` : ''} order by p.start_date desc, w.name`, [ctx.companyId, f.from, f.to]),
  },
  payroll: {
    title: 'Payroll periods', group: 'Labour', description: 'Gross, net, paid and outstanding per payroll period.', filters: ['date'],
    columns: [{ key: 'name', label: 'Period' }, { key: 'startDate', label: 'From', type: 'date' }, { key: 'endDate', label: 'To', type: 'date' }, { key: 'workers', label: 'Workers', type: 'number' },
      { key: 'totalGross', label: 'Gross', type: 'money' }, { key: 'totalNet', label: 'Net', type: 'money' }, { key: 'paid', label: 'Paid', type: 'money' }, { key: 'outstanding', label: 'Outstanding', type: 'money' }, { key: 'status', label: 'Status', type: 'status' }],
    totals: ['totalGross', 'totalNet', 'paid', 'outstanding'],
    run: (ctx, f) => many(ctx.db, `select p.name, p.start_date, p.end_date, p.status, p.total_gross, p.total_net,
        (select count(*) from app.wage_records r where r.payroll_period_id = p.id)::int as workers,
        (select coalesce(sum(paid_amount),0) from app.wage_records r where r.payroll_period_id = p.id) as paid,
        (select coalesce(sum(net_payable - paid_amount),0) from app.wage_records r where r.payroll_period_id = p.id and r.status <> 'CALCULATED') as outstanding
      from app.payroll_periods p where p.company_id = $1 and p.end_date >= $2 and p.start_date <= $3 order by p.start_date desc`, [ctx.companyId, f.from, f.to]),
  },
  'labour-cost-by-project': {
    title: 'Labour cost by project', group: 'Labour', description: 'Approved payroll cost allocated to projects and sites (from the ledger).', filters: ['projectId', 'date'],
    columns: [{ key: 'project', label: 'Project' }, { key: 'site', label: 'Site' }, { key: 'cost', label: 'Labour cost', type: 'money' }],
    totals: ['cost'],
    run: (ctx, f) => many(ctx.db, `select p.name as project, s.name as site, sum(l.debit - l.credit) as cost from app.journal_entry_lines l
      join app.chart_of_accounts a on a.id = l.account_id and a.system_key = 'COST_LABOUR' join app.projects p on p.id = l.project_id left join app.project_sites s on s.id = l.site_id
      where l.company_id = $1 and l.entry_date between $2 and $3 ${pf(f, 'l.project_id')} group by p.name, s.name order by p.name, s.name`, base(ctx, f)),
  },
  'worker-payments': {
    title: 'Worker payment history', group: 'Labour', description: 'Wage payments and advances paid to workers.', filters: ['workerId', 'date'],
    columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'kind', label: 'Type', type: 'status' }, { key: 'number', label: 'No.' }, { key: 'worker', label: 'Worker' }, { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'method', label: 'Method', type: 'status' }, { key: 'account', label: 'Account' }, { key: 'status', label: 'Status', type: 'status' }],
    totals: ['amount'],
    run: (ctx, f) => many(ctx.db, `select * from (
        select wp.payment_date as date, 'WAGE' as kind, wp.number, w.name as worker, wp.amount, wp.method, fa.name as account, wp.status, wp.worker_id from app.wage_payments wp join app.workers w on w.id = wp.worker_id join app.financial_accounts fa on fa.id = wp.financial_account_id where wp.company_id = $1
        union all select a.advance_date, 'ADVANCE', a.number, w.name, a.amount, a.method, fa.name, a.status, a.worker_id from app.wage_advances a join app.workers w on w.id = a.worker_id join app.financial_accounts fa on fa.id = a.financial_account_id where a.company_id = $1
      ) x where date between $2 and $3 ${f.workerId ? `and worker_id = '${f.workerId}'::uuid` : ''} order by date desc`, [ctx.companyId, f.from, f.to]),
  },

  // ───────────── Financial ─────────────
  'profit-and-loss': {
    title: 'Profit & loss', group: 'Financial', description: 'Income and expense accounts for the period (from the ledger).', filters: ['projectId', 'date'],
    columns: [{ key: 'section', label: 'Section', type: 'status' }, { key: 'code', label: 'Code' }, { key: 'account', label: 'Account' }, { key: 'amount', label: 'Amount', type: 'money' }],
    run: async (ctx, f) => {
      const rows = await many<any>(ctx.db, `select a.type as section, a.code, a.name as account,
          case when a.type = 'INCOME' then sum(l.credit - l.debit) else sum(l.debit - l.credit) end as amount
        from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id
        where l.company_id = $1 and a.type in ('INCOME','EXPENSE') and l.entry_date between $2 and $3 ${pf(f, 'l.project_id')} group by a.type, a.code, a.name order by a.type desc, a.code`, base(ctx, f));
      const inc = rows.filter((r) => r.section === 'INCOME').reduce((s, r) => s + Number(r.amount), 0);
      const exp = rows.filter((r) => r.section === 'EXPENSE').reduce((s, r) => s + Number(r.amount), 0);
      return [...rows, { section: 'TOTAL', account: 'Total income', amount: round2(inc) }, { section: 'TOTAL', account: 'Total expenses', amount: round2(exp) }, { section: 'TOTAL', account: inc - exp >= 0 ? 'Net profit' : 'Net loss', amount: round2(inc - exp) }];
    },
  },
  'income-statement': {
    title: 'Income statement', group: 'Financial', description: 'All recognised income lines in the period.', filters: ['projectId', 'date'],
    columns: [{ key: 'entryDate', label: 'Date', type: 'date' }, { key: 'entryNumber', label: 'Entry' }, { key: 'account', label: 'Account' }, { key: 'project', label: 'Project' }, { key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', type: 'money' }],
    totals: ['amount'],
    run: (ctx, f) => many(ctx.db, `select l.entry_date, e.entry_number, a.name as account, p.name as project, e.description, l.credit - l.debit as amount
      from app.journal_entry_lines l join app.journal_entries e on e.id = l.entry_id join app.chart_of_accounts a on a.id = l.account_id and a.type = 'INCOME' left join app.projects p on p.id = l.project_id
      where l.company_id = $1 and l.entry_date between $2 and $3 ${pf(f, 'l.project_id')} order by l.entry_date desc`, base(ctx, f)),
  },
  'expense-statement': {
    title: 'Expense statement', group: 'Financial', description: 'All recognised cost/expense lines in the period.', filters: ['projectId', 'date'],
    columns: [{ key: 'entryDate', label: 'Date', type: 'date' }, { key: 'entryNumber', label: 'Entry' }, { key: 'account', label: 'Account' }, { key: 'project', label: 'Project' }, { key: 'site', label: 'Site' }, { key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', type: 'money' }],
    totals: ['amount'],
    run: (ctx, f) => many(ctx.db, `select l.entry_date, e.entry_number, a.name as account, p.name as project, s.name as site, e.description, l.debit - l.credit as amount
      from app.journal_entry_lines l join app.journal_entries e on e.id = l.entry_id join app.chart_of_accounts a on a.id = l.account_id and a.type = 'EXPENSE'
      left join app.projects p on p.id = l.project_id left join app.project_sites s on s.id = l.site_id
      where l.company_id = $1 and l.entry_date between $2 and $3 ${pf(f, 'l.project_id')} order by l.entry_date desc`, base(ctx, f)),
  },
  'cash-flow': {
    title: 'Cash flow', group: 'Financial', advanced: true, description: 'Cash/bank movements grouped by activity, with opening and closing balances.', filters: ['date'],
    columns: [{ key: 'activity', label: 'Activity' }, { key: 'inflow', label: 'Inflow', type: 'money' }, { key: 'outflow', label: 'Outflow', type: 'money' }, { key: 'net', label: 'Net', type: 'money' }],
    run: async (ctx, f) => {
      const opening = await one<any>(ctx.db, `select coalesce(sum(debit - credit),0) as v from app.journal_entry_lines where company_id = $1 and financial_account_id is not null and entry_date < $2`, [ctx.companyId, f.from]);
      const rows = await many<any>(ctx.db, `select replace(initcap(replace(e.source_type, '_', ' ')), ' ', ' ') as activity, sum(l.debit) as inflow, sum(l.credit) as outflow, sum(l.debit - l.credit) as net
        from app.journal_entry_lines l join app.journal_entries e on e.id = l.entry_id where l.company_id = $1 and l.financial_account_id is not null and l.entry_date between $2 and $3 group by e.source_type order by net desc`, [ctx.companyId, f.from, f.to]);
      const net = rows.reduce((s, r) => s + Number(r.net), 0);
      return [{ activity: 'Opening balance', net: round2(Number(opening.v)) }, ...rows, { activity: 'Net change', net: round2(net) }, { activity: 'Closing balance', net: round2(Number(opening.v) + net) }];
    },
  },
  'accounts-receivable': {
    title: 'Accounts receivable (aging)', group: 'Financial', description: 'Open customer invoices by age bucket.', filters: ['projectId'],
    columns: [{ key: 'invoiceNumber', label: 'Invoice' }, { key: 'client', label: 'Client' }, { key: 'project', label: 'Project' }, { key: 'invoiceDate', label: 'Date', type: 'date' }, { key: 'dueDate', label: 'Due', type: 'date' },
      { key: 'current', label: 'Not due', type: 'money' }, { key: 'd30', label: '1–30', type: 'money' }, { key: 'd60', label: '31–60', type: 'money' }, { key: 'd90', label: '61–90', type: 'money' }, { key: 'd90plus', label: '90+', type: 'money' }, { key: 'outstanding', label: 'Outstanding', type: 'money' }],
    totals: ['current', 'd30', 'd60', 'd90', 'd90plus', 'outstanding'],
    run: (ctx, f) => many(ctx.db, `select i.invoice_number, c.name as client, p.name as project, i.invoice_date, i.due_date, (i.total - i.paid_amount) as outstanding,
        case when coalesce(i.due_date, i.invoice_date) >= current_date then i.total - i.paid_amount else 0 end as current,
        case when current_date - coalesce(i.due_date, i.invoice_date) between 1 and 30 then i.total - i.paid_amount else 0 end as d30,
        case when current_date - coalesce(i.due_date, i.invoice_date) between 31 and 60 then i.total - i.paid_amount else 0 end as d60,
        case when current_date - coalesce(i.due_date, i.invoice_date) between 61 and 90 then i.total - i.paid_amount else 0 end as d90,
        case when current_date - coalesce(i.due_date, i.invoice_date) > 90 then i.total - i.paid_amount else 0 end as d90plus
      from app.customer_invoices i join app.clients c on c.id = i.client_id join app.projects p on p.id = i.project_id
      where i.company_id = $1 and i.status in ('ISSUED','PARTIALLY_PAID') ${f.projectId ? 'and i.project_id = $2' : ''} order by i.due_date nulls last`, f.projectId ? [ctx.companyId, f.projectId] : [ctx.companyId]),
  },
  'accounts-payable': {
    title: 'Accounts payable (aging)', group: 'Financial', description: 'Open supplier invoices by age bucket.', filters: ['supplierId'],
    columns: [{ key: 'invoiceNumber', label: 'Invoice' }, { key: 'supplier', label: 'Supplier' }, { key: 'invoiceDate', label: 'Date', type: 'date' }, { key: 'dueDate', label: 'Due', type: 'date' },
      { key: 'current', label: 'Not due', type: 'money' }, { key: 'd30', label: '1–30', type: 'money' }, { key: 'd60', label: '31–60', type: 'money' }, { key: 'd90', label: '61–90', type: 'money' }, { key: 'd90plus', label: '90+', type: 'money' }, { key: 'outstanding', label: 'Outstanding', type: 'money' }],
    totals: ['current', 'd30', 'd60', 'd90', 'd90plus', 'outstanding'],
    run: (ctx, f) => many(ctx.db, `select i.invoice_number, s.name as supplier, i.invoice_date, i.due_date, (i.total - i.paid_amount) as outstanding,
        case when coalesce(i.due_date, i.invoice_date) >= current_date then i.total - i.paid_amount else 0 end as current,
        case when current_date - coalesce(i.due_date, i.invoice_date) between 1 and 30 then i.total - i.paid_amount else 0 end as d30,
        case when current_date - coalesce(i.due_date, i.invoice_date) between 31 and 60 then i.total - i.paid_amount else 0 end as d60,
        case when current_date - coalesce(i.due_date, i.invoice_date) between 61 and 90 then i.total - i.paid_amount else 0 end as d90,
        case when current_date - coalesce(i.due_date, i.invoice_date) > 90 then i.total - i.paid_amount else 0 end as d90plus
      from app.supplier_invoices i join app.suppliers s on s.id = i.supplier_id where i.company_id = $1 and i.status in ('UNPAID','PARTIALLY_PAID') ${f.supplierId ? 'and i.supplier_id = $2' : ''}
      order by i.due_date nulls last`, f.supplierId ? [ctx.companyId, f.supplierId] : [ctx.companyId]),
  },
  'supplier-ledger': {
    title: 'Supplier ledger', group: 'Financial', description: 'Accounts-payable movements per supplier with running balance.', filters: ['supplierId', 'date'],
    columns: [{ key: 'entryDate', label: 'Date', type: 'date' }, { key: 'supplier', label: 'Supplier' }, { key: 'entryNumber', label: 'Entry' }, { key: 'description', label: 'Description' },
      { key: 'debit', label: 'Paid (Dr)', type: 'money' }, { key: 'credit', label: 'Billed (Cr)', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' }],
    run: async (ctx, f) => {
      const rows = await many<any>(ctx.db, `select l.entry_date, s.name as supplier, s.id as supplier_id, e.entry_number, e.description, l.debit, l.credit from app.journal_entry_lines l join app.journal_entries e on e.id = l.entry_id
        join app.chart_of_accounts a on a.id = l.account_id and a.system_key = 'AP' join app.suppliers s on s.id = l.party_id
        where l.company_id = $1 and l.entry_date between $2 and $3 ${f.supplierId ? `and l.party_id = '${f.supplierId}'::uuid` : ''} order by s.name, l.entry_date, e.created_at`, [ctx.companyId, f.from, f.to]);
      const bal = new Map<string, number>();
      return rows.map((r) => { const b = round2((bal.get(r.supplierId) ?? 0) + Number(r.credit) - Number(r.debit)); bal.set(r.supplierId, b); return { ...r, balance: b }; });
    },
  },
  'customer-ledger': {
    title: 'Customer ledger', group: 'Financial', description: 'Receivable and advance movements per client with running balance.', filters: ['clientId', 'date'],
    columns: [{ key: 'entryDate', label: 'Date', type: 'date' }, { key: 'client', label: 'Client' }, { key: 'entryNumber', label: 'Entry' }, { key: 'description', label: 'Description' }, { key: 'account', label: 'Account' },
      { key: 'debit', label: 'Billed (Dr)', type: 'money' }, { key: 'credit', label: 'Received (Cr)', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' }],
    run: async (ctx, f) => {
      const rows = await many<any>(ctx.db, `select l.entry_date, c.name as client, c.id as client_id, e.entry_number, e.description, a.name as account, l.debit, l.credit from app.journal_entry_lines l
        join app.journal_entries e on e.id = l.entry_id join app.chart_of_accounts a on a.id = l.account_id and a.system_key in ('AR','CUSTOMER_ADVANCES') join app.clients c on c.id = l.party_id
        where l.company_id = $1 and l.entry_date between $2 and $3 ${f.clientId ? `and l.party_id = '${f.clientId}'::uuid` : ''} order by c.name, l.entry_date, e.created_at`, [ctx.companyId, f.from, f.to]);
      const bal = new Map<string, number>();
      return rows.map((r) => { const b = round2((bal.get(r.clientId) ?? 0) + Number(r.debit) - Number(r.credit)); bal.set(r.clientId, b); return { ...r, balance: b }; });
    },
  },
  'bank-cash-statement': {
    title: 'Bank & cash statement', group: 'Financial', description: 'Opening, inflows, outflows and closing balance per account.', filters: ['date'],
    columns: [{ key: 'account', label: 'Account' }, { key: 'type', label: 'Type', type: 'status' }, { key: 'opening', label: 'Opening', type: 'money' }, { key: 'inflow', label: 'Inflow', type: 'money' },
      { key: 'outflow', label: 'Outflow', type: 'money' }, { key: 'closing', label: 'Closing', type: 'money' }, { key: 'unreconciled', label: 'Unreconciled', type: 'number' }],
    totals: ['opening', 'inflow', 'outflow', 'closing'],
    run: (ctx, f) => many(ctx.db, `select fa.name as account, fa.type,
        coalesce((select sum(debit - credit) from app.journal_entry_lines where financial_account_id = fa.id and entry_date < $2), 0) as opening,
        coalesce((select sum(debit) from app.journal_entry_lines where financial_account_id = fa.id and entry_date between $2 and $3), 0) as inflow,
        coalesce((select sum(credit) from app.journal_entry_lines where financial_account_id = fa.id and entry_date between $2 and $3), 0) as outflow,
        coalesce((select sum(debit - credit) from app.journal_entry_lines where financial_account_id = fa.id and entry_date <= $3), 0) as closing,
        (select count(*) from app.journal_entry_lines l left join app.bank_reconciliations br on br.line_id = l.id where l.financial_account_id = fa.id and br.id is null)::int as unreconciled
      from app.financial_accounts fa where fa.company_id = $1 order by fa.type, fa.name`, [ctx.companyId, f.from, f.to]),
  },
  'trial-balance': {
    title: 'Trial balance', group: 'Financial', advanced: true, description: 'Debit and credit balances of every ledger account (always balances).', filters: ['date'],
    columns: [{ key: 'code', label: 'Code' }, { key: 'account', label: 'Account' }, { key: 'type', label: 'Type', type: 'status' }, { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }],
    totals: ['debit', 'credit'],
    run: (ctx, f) => many(ctx.db, `select a.code, a.name as account, a.type, greatest(sum(l.debit - l.credit), 0) as debit, greatest(sum(l.credit - l.debit), 0) as credit
      from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id where l.company_id = $1 and l.entry_date <= $3 and $2::date is not null
      group by a.code, a.name, a.type having sum(l.debit) <> sum(l.credit) order by a.code`, [ctx.companyId, f.from, f.to]),
  },
  'gst-summary': {
    title: 'GST summary', group: 'Financial', advanced: true, description: 'Output GST on invoices vs input credit on purchases & expenses.', filters: ['date'],
    columns: [{ key: 'month', label: 'Month' }, { key: 'outputGst', label: 'Output GST', type: 'money' }, { key: 'inputGst', label: 'Input credit', type: 'money' }, { key: 'net', label: 'Net payable', type: 'money' }],
    totals: ['outputGst', 'inputGst', 'net'],
    run: (ctx, f) => many(ctx.db, `select to_char(date_trunc('month', l.entry_date), 'YYYY-MM') as month,
        coalesce(sum(l.credit - l.debit) filter (where a.system_key = 'GST_OUTPUT'), 0) as output_gst, coalesce(sum(l.debit - l.credit) filter (where a.system_key = 'GST_INPUT'), 0) as input_gst,
        coalesce(sum(l.credit - l.debit) filter (where a.system_key = 'GST_OUTPUT'), 0) - coalesce(sum(l.debit - l.credit) filter (where a.system_key = 'GST_INPUT'), 0) as net
      from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id and a.system_key in ('GST_OUTPUT','GST_INPUT')
      where l.company_id = $1 and l.entry_date between $2 and $3 group by 1 order by 1`, [ctx.companyId, f.from, f.to]),
  },
};

const filtersSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  projectId: z.string().uuid().optional(), siteId: z.string().uuid().optional(), supplierId: z.string().uuid().optional(), workerId: z.string().uuid().optional(),
  clientId: z.string().uuid().optional(), categoryId: z.string().uuid().optional(), status: z.string().max(40).optional(),
});

async function runReport(ctx: Ctx, key: string) {
  const def = REPORTS[key];
  if (!def) throw notFound('Report');
  const e = await ctx.entitlements();
  if (def.advanced) assertFeature(e, 'advanced_reports');
  const q = ctx.query(filtersSchema);
  const today = new Date().toISOString().slice(0, 10);
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const f: Filters = { ...q, from: q.from ?? yearAgo, to: q.to ?? today };
  if (f.from > f.to) throw badRequest('"From" date must be before "To" date');
  const rows = await def.run(ctx, f);
  const totals: Record<string, number> = {};
  for (const k of def.totals ?? []) totals[k] = round2(rows.reduce((s, r) => s + Number(r[k] ?? 0), 0));
  return { key, title: def.title, group: def.group, columns: def.columns, rows, totals, filters: f, generatedAt: new Date().toISOString() };
}

export const reportsRouter = Router();
const owner = route({ roles: ['COMPANY_OWNER'] });
reportsRouter.get('/', owner(async (ctx) => {
  const e = await ctx.entitlements();
  return Object.entries(REPORTS).map(([key, d]) => ({ key, title: d.title, group: d.group, description: d.description, filters: d.filters, locked: !!d.advanced && !hasFeature(e, 'advanced_reports') }));
}));
reportsRouter.get('/:key', owner(async (ctx) => runReport(ctx, ctx.params.key)));
reportsRouter.get('/:key/export', route({ roles: ['COMPANY_OWNER'], feature: 'exports', raw: true })(async (ctx) => {
  const report = await runReport(ctx, ctx.params.key);
  const format = ctx.req.query.format === 'xlsx' ? 'xlsx' : 'csv';
  const company = await one<any>(ctx.db, 'select name from app.companies where id = $1', [ctx.companyId]);
  const fileBase = `${report.key}-${report.filters.from}-to-${report.filters.to}`;
  await ctx.audit('REPORT_EXPORTED', 'report', report.key, { format });
  if (format === 'csv') {
    const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [report.columns.map((c) => esc(c.label)).join(','), ...report.rows.map((r: any) => report.columns.map((c) => esc(r[c.key])).join(','))];
    ctx.res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    ctx.res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.csv"`);
    ctx.res.send('﻿' + lines.join('\n'));
    return;
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = company?.name ?? 'Structura';
  const ws = wb.addWorksheet(report.title.slice(0, 31));
  ws.addRow([company?.name ?? '']).font = { bold: true, size: 14 };
  ws.addRow([`${report.title} · ${report.filters.from} to ${report.filters.to}`]).font = { color: { argb: 'FF666666' } };
  ws.addRow([]);
  const header = ws.addRow(report.columns.map((c) => c.label));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF6D28D9' } }; });
  for (const r of report.rows as any[]) {
    ws.addRow(report.columns.map((c) => (c.type === 'money' || c.type === 'number' || c.type === 'pct') && r[c.key] !== null && r[c.key] !== undefined ? Number(r[c.key]) : r[c.key] ?? ''));
  }
  if (Object.keys(report.totals).length) {
    const t = ws.addRow(report.columns.map((c, i) => (i === 0 ? 'Total' : report.totals[c.key] ?? '')));
    t.font = { bold: true };
  }
  report.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.min(48, Math.max(12, c.label.length + 4));
    if (c.type === 'money') col.numFmt = '#,##0.00';
  });
  ctx.res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  ctx.res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.xlsx"`);
  ctx.res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}));

// ───────────── Project costing ─────────────
export const costingRouter = Router();
const costing = route({ roles: ['COMPANY_OWNER'], feature: 'costing' });
costingRouter.get('/', costing(async (ctx) => {
  const settings = await ctx.settings();
  const ps = await many<any>(ctx.db, `select id, code, name, status, type, area_sqft from app.projects where company_id = $1 and deleted_at is null and status <> 'ARCHIVED' order by name`, [ctx.companyId]);
  const fin = await projectFinancials(ctx.db, ctx.companyId, ps.map((p) => p.id), settings.budgetAlertThresholds);
  const rows = ps.map((p) => ({ ...p, ...fin.get(p.id) }));
  const tot = (k: string) => round2(rows.reduce((s: number, r: any) => s + Number(r[k] ?? 0), 0));
  return {
    rows, thresholds: settings.budgetAlertThresholds,
    totals: { revenue: tot('recognizedRevenue'), actual: tot('actualCost'), profit: tot('profit'), budget: tot('approvedBudget'), committed: tot('committedCost'), forecast: tot('forecastFinalCost'), margin: ratioPct(tot('profit'), tot('recognizedRevenue')) },
    alerts: rows.filter((r: any) => r.alertLevel !== null || r.forecastOverBudget).map((r: any) => ({ projectId: r.id, name: r.name, level: r.alertLevel, overBudget: r.overBudget, forecastOverBudget: r.forecastOverBudget, utilization: r.budgetUtilization })),
  };
}));
costingRouter.get('/:projectId', costing(async (ctx) => {
  const settings = await ctx.settings();
  const fin = (await projectFinancials(ctx.db, ctx.companyId, [ctx.params.projectId], settings.budgetAlertThresholds)).get(ctx.params.projectId);
  if (!fin) throw notFound('Project');
  const bva = await budgetVsActual(ctx.db, ctx.companyId, ctx.params.projectId);
  const monthly = await many(ctx.db, `select to_char(date_trunc('month', l.entry_date), 'Mon YY') as month, date_trunc('month', l.entry_date) as m,
      sum(case when a.type = 'EXPENSE' then l.debit - l.credit else 0 end) as cost, sum(case when a.type = 'INCOME' then l.credit - l.debit else 0 end) as revenue
    from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id where l.project_id = $1 and a.type in ('INCOME','EXPENSE') group by 1, 2 order by 2`, [ctx.params.projectId]);
  let cum = 0;
  return { financials: fin, budgetVsActual: bva, monthly: monthly.map((m: any) => ({ ...m, cumulativeCost: (cum = round2(cum + Number(m.cost))) })) };
}));
