import { Router } from 'express';
import { z } from 'zod';
import { route } from '../../core/http';
import { many, one } from '../../core/sql';
import { ratioPct, round2 } from '../../core/money';
import { projectFinancials } from '../../services/costing.service';

export const companyDashboardRouter = Router();
const owner = route({ roles: ['COMPANY_OWNER'] });

companyDashboardRouter.get('/', owner(async (ctx) => {
  const cid = ctx.companyId;
  const settings = await ctx.settings();
  const fin = await projectFinancials(ctx.db, cid, undefined, settings.budgetAlertThresholds);
  const projects = await many<any>(ctx.db, `select id, name, code, status, expected_end_date, completion_pct from app.projects where company_id = $1 and deleted_at is null`, [cid]);
  const all = [...fin.values()];
  const sum = (f: (x: any) => number) => round2(all.reduce((s, x) => s + f(x), 0));

  const ledger = await one<any>(ctx.db, `select
      coalesce(sum(case when a.type = 'INCOME' then l.credit - l.debit end), 0) as revenue,
      coalesce(sum(case when a.type = 'EXPENSE' and l.project_id is not null then l.debit - l.credit end), 0) as project_expenses,
      coalesce(sum(case when a.type = 'EXPENSE' then l.debit - l.credit end), 0) as all_expenses,
      coalesce(sum(case when a.system_key = 'AP' then l.credit - l.debit end), 0) as supplier_payables,
      coalesce(sum(case when a.system_key = 'WAGES_PAYABLE' then l.credit - l.debit end), 0) as wages_payable,
      coalesce(sum(case when a.system_key = 'EXPENSES_PAYABLE' then l.credit - l.debit end), 0) as expense_claims_payable,
      coalesce(sum(case when a.system_key = 'INVENTORY' then l.debit - l.credit end), 0) as inventory_value
    from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id where l.company_id = $1`, [cid]);
  const cash = await one<any>(ctx.db, `select
      coalesce(sum(l.debit - l.credit) filter (where f.type = 'CASH'), 0) as cash,
      coalesce(sum(l.debit - l.credit) filter (where f.type in ('BANK','UPI','OTHER')), 0) as bank
    from app.journal_entry_lines l join app.financial_accounts f on f.id = l.financial_account_id where l.company_id = $1`, [cid]);
  const received = await one<any>(ctx.db, `select coalesce(sum(amount),0) as v from app.customer_payments where company_id = $1 and status = 'POSTED'`, [cid]);
  const receivables = await one<any>(ctx.db, `select coalesce(sum(total - paid_amount),0) as v from app.customer_invoices where company_id = $1 and status in ('ISSUED','PARTIALLY_PAID')`, [cid]);
  const contract = await one<any>(ctx.db, `select coalesce(sum(p.contract_value),0) + coalesce((select sum(v.amount) from app.variation_orders v where v.company_id = $1 and v.status = 'APPROVED'),0) as v
      from app.projects p where p.company_id = $1 and p.deleted_at is null and p.status not in ('CANCELLED')`, [cid]);

  const totalBudget = sum((x) => x.approvedBudget);
  const totalActual = sum((x) => x.actualCost);
  const minAlert = Math.min(...settings.budgetAlertThresholds.filter((t) => t < 100), 80);
  const statusCount = (s: string) => projects.filter((p) => p.status === s).length;
  const today = new Date().toISOString().slice(0, 10);
  const delayed = projects.filter((p) => p.status === 'DELAYED' || (p.expectedEndDate && p.expectedEndDate < today && !['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(p.status))).length;

  const ops = await one<any>(ctx.db, `select
      (select count(*) from app.project_sites where company_id = $1 and deleted_at is null)::int as sites,
      (select count(*) from app.project_sites where company_id = $1 and deleted_at is null and status = 'ACTIVE')::int as active_sites,
      (select count(*) from app.users where company_id = $1 and role = 'SITE_SUPERVISOR' and deleted_at is null and status = 'ACTIVE')::int as supervisors,
      (select count(*) from app.workers where company_id = $1 and deleted_at is null and status = 'ACTIVE')::int as workers,
      (select count(*) from app.attendance where company_id = $1 and work_date = current_date and status in ('PRESENT','HALF_DAY'))::int as present_today,
      (select count(*) from app.attendance where company_id = $1 and work_date = current_date and status in ('ABSENT','LEAVE'))::int as absent_today,
      (select count(*) from app.material_requests where company_id = $1 and status in ('SUBMITTED','UNDER_REVIEW'))::int as pending_material_requests,
      (select count(*) from app.purchase_orders where company_id = $1 and status = 'DRAFT')::int as pending_purchase_approvals,
      (select count(*) from app.expenses where company_id = $1 and status = 'PENDING_REVIEW')::int as pending_expenses,
      (select count(*) from app.daily_site_reports where company_id = $1 and report_date = current_date and status <> 'DRAFT')::int as reports_today,
      (select count(*) from app.daily_site_reports where company_id = $1 and status = 'SUBMITTED')::int as reports_pending_review,
      (select count(*) from app.site_issues where company_id = $1 and status not in ('RESOLVED','CLOSED'))::int as open_issues,
      (select count(*) from app.attendance_sheets where company_id = $1 and status = 'SUBMITTED')::int as attendance_to_finalize,
      (select count(*) from (select m.id from app.materials m left join app.stock_balances b on b.material_id = m.id
          left join app.warehouses w on w.id = b.warehouse_id and w.type <> 'TRANSIT'
          where m.company_id = $1 and m.deleted_at is null and m.active and m.min_stock > 0
          group by m.id, m.min_stock having coalesce(sum(case when w.id is not null then b.quantity end), 0) < m.min_stock) q)::int as low_stock`, [cid]);

  const activity = await many(ctx.db, `select a.id, a.action, a.entity, a.entity_id, a.created_at, a.details, u.name as actor_name, a.actor_role, s.name as site_name
      from app.audit_logs a left join app.users u on u.id = a.actor_id left join app.project_sites s on s.id = a.site_id
     where a.company_id = $1 and a.action not in ('LOGIN','LOGIN_FAILED') order by a.created_at desc limit 12`, [cid]);

  const byProject = projects.map((p) => ({ ...p, ...(fin.get(p.id) ?? {}) }))
    .filter((p: any) => !['CANCELLED', 'ARCHIVED'].includes(p.status));

  return {
    financial: {
      totalContractValue: round2(Number(contract.v)),
      recognizedRevenue: round2(Number(ledger.revenue)),
      paymentsReceived: round2(Number(received.v)),
      outstandingReceivables: round2(Number(receivables.v)),
      projectExpenses: round2(Number(ledger.projectExpenses)),
      totalExpenses: round2(Number(ledger.allExpenses)),
      materialCost: sum((x) => x.costByCategory.MATERIAL),
      labourCost: sum((x) => x.costByCategory.LABOUR),
      operationalCost: sum((x) => x.costByCategory.SITE_OPERATIONS + x.costByCategory.TRANSPORT + x.costByCategory.EQUIPMENT + x.costByCategory.OTHER + x.costByCategory.INDIRECT),
      supplierPayables: round2(Number(ledger.supplierPayables)),
      outstandingWages: round2(Number(ledger.wagesPayable)),
      expenseClaimsPayable: round2(Number(ledger.expenseClaimsPayable)),
      cashBalance: round2(Number(cash.cash)),
      bankBalance: round2(Number(cash.bank)),
      inventoryValue: round2(Number(ledger.inventoryValue)),
      projectProfit: sum((x) => x.profit),
      committedCost: sum((x) => x.committedCost),
      budgetUtilization: ratioPct(totalActual, totalBudget),
      totalBudget, totalActual,
    },
    projects: {
      total: projects.length, active: statusCount('ACTIVE'), planning: statusCount('PLANNING'), completed: statusCount('COMPLETED'), onHold: statusCount('ON_HOLD'),
      delayed, cancelled: statusCount('CANCELLED'),
      overBudget: all.filter((x) => x.overBudget).length,
      nearBudget: all.filter((x) => !x.overBudget && x.budgetUtilization !== null && x.budgetUtilization >= minAlert).length,
      nearBudgetThreshold: minAlert,
    },
    operations: ops,
    activity,
    projectRows: byProject,
  };
}));

companyDashboardRouter.get('/charts', owner(async (ctx) => {
  const cid = ctx.companyId;
  const q = ctx.query(z.object({ months: z.coerce.number().int().min(3).max(36).default(12), projectId: z.string().uuid().optional() }));
  const months = `generate_series(date_trunc('month', now()) - make_interval(months => $2 - 1), date_trunc('month', now()), interval '1 month') as m`;
  const pf = q.projectId ? 'and l.project_id = $3' : '';
  const params: unknown[] = q.projectId ? [cid, q.months, q.projectId] : [cid, q.months];

  const monthly = await many<any>(ctx.db, `select to_char(m, 'Mon YY') as month,
      coalesce((select sum(l.credit - l.debit) from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id
                 where l.company_id = $1 and a.type = 'INCOME' and date_trunc('month', l.entry_date) = m ${pf}), 0) as revenue,
      coalesce((select sum(l.debit - l.credit) from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id
                 where l.company_id = $1 and a.type = 'EXPENSE' and date_trunc('month', l.entry_date) = m ${pf}), 0) as expenses,
      coalesce((select sum(l.debit) from app.journal_entry_lines l where l.company_id = $1 and l.financial_account_id is not null and date_trunc('month', l.entry_date) = m ${pf}), 0) as cash_in,
      coalesce((select sum(l.credit) from app.journal_entry_lines l where l.company_id = $1 and l.financial_account_id is not null and date_trunc('month', l.entry_date) = m ${pf}), 0) as cash_out,
      coalesce((select sum(l.credit - l.debit) from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id
                 where l.company_id = $1 and a.system_key = 'AP' and l.entry_date < m + interval '1 month'), 0) as payables,
      coalesce((select sum(l.debit - l.credit) from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id
                 where l.company_id = $1 and a.system_key = 'AR' and l.entry_date < m + interval '1 month'), 0) as receivables
    from ${months} order by m`, params);

  const materialByCategory = await many(ctx.db, `select m.category, round(sum(i.value)::numeric, 2) as value from app.material_consumption_items i
      join app.material_consumption c on c.id = i.consumption_id join app.materials m on m.id = i.material_id
     where i.company_id = $1 ${q.projectId ? 'and c.project_id = $2' : ''} group by m.category order by 2 desc`, q.projectId ? [cid, q.projectId] : [cid]);
  const labourByProject = await many(ctx.db, `select p.name as project, sum(l.debit - l.credit) as value from app.journal_entry_lines l
      join app.chart_of_accounts a on a.id = l.account_id and a.system_key = 'COST_LABOUR' join app.projects p on p.id = l.project_id
     where l.company_id = $1 group by p.name order by 2 desc limit 10`, [cid]);
  const labourByCategory = await many(ctx.db, `select w.category, sum((b->>'gross')::numeric) as value from app.wage_records r join app.workers w on w.id = r.worker_id
      cross join lateral jsonb_array_elements(r.project_breakdown) b
     where r.company_id = $1 and r.status <> 'CALCULATED' group by w.category order by 2 desc`, [cid]);
  return {
    monthly: monthly.map((r) => ({ ...r, profit: round2(Number(r.revenue) - Number(r.expenses)), netCash: round2(Number(r.cashIn) - Number(r.cashOut)) })),
    materialByCategory, labourByProject, labourByCategory,
  };
}));
