import type { Db } from '../db/pool';
import { many } from '../core/sql';
import { ratioPct, round2 } from '../core/money';

export interface ProjectFinancials {
  projectId: string;
  contractValue: number;
  variations: number;
  revisedContractValue: number;
  recognizedRevenue: number;
  paymentsReceived: number;
  outstandingReceivables: number;
  invoicedAmount: number;
  approvedBudget: number;
  originalBudget: number;
  budgetSource: 'BUDGET' | 'BOQ' | 'ESTIMATE';
  committedCost: number;
  actualCost: number;
  costByCategory: Record<string, number>;
  outstandingPayables: number;
  estimatedCostToComplete: number;
  forecastFinalCost: number;
  profit: number;
  profitMargin: number | null;
  budgetVariance: number;
  budgetUtilization: number | null;
  forecastVariance: number;
  costPerSqft: number | null;
  completionPct: number;
  alertLevel: number | null;
  overBudget: boolean;
  forecastOverBudget: boolean;
}

const byProject = <T extends { projectId: string }>(rows: T[]) => new Map(rows.map((r) => [r.projectId, r]));

/**
 * Centralised project costing engine — the single source of truth for project
 * revenue, cost, profit and budget figures across dashboards and reports.
 * Revenue/cost are recognised from the ledger; cash is tracked separately.
 */
export async function projectFinancials(db: Db, companyId: string, projectIds?: string[], thresholds: number[] = [70, 80, 90, 100]): Promise<Map<string, ProjectFinancials>> {
  const filter = projectIds?.length ? 'and p.id = any($2::uuid[])' : '';
  const params: unknown[] = projectIds?.length ? [companyId, projectIds] : [companyId];

  const projects = await many<any>(db,
    `select p.id as project_id, p.contract_value, p.estimated_budget, p.completion_pct, p.estimated_cost_to_complete, p.area_sqft
       from app.projects p where p.company_id = $1 and p.deleted_at is null ${filter}`, params);
  const vos = byProject(await many<any>(db,
    `select p.id as project_id, coalesce(sum(v.amount),0) as amount from app.projects p join app.variation_orders v on v.project_id = p.id and v.status = 'APPROVED'
      where p.company_id = $1 ${filter} group by p.id`, params));
  const ledger = await many<any>(db,
    `select p.id as project_id, a.type, coalesce(a.cost_category, 'OTHER') as cost_category, sum(l.debit - l.credit) as net
       from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id join app.projects p on p.id = l.project_id
      where l.company_id = $1 and a.type in ('INCOME','EXPENSE') ${filter}
      group by p.id, a.type, coalesce(a.cost_category, 'OTHER')`, params);
  const received = byProject(await many<any>(db,
    `select p.id as project_id, coalesce(sum(c.amount),0) as amount from app.projects p join app.customer_payments c on c.project_id = p.id and c.status = 'POSTED'
      where p.company_id = $1 ${filter} group by p.id`, params));
  const receivables = byProject(await many<any>(db,
    `select p.id as project_id, coalesce(sum(i.total - i.paid_amount),0) as outstanding, coalesce(sum(i.total),0) as invoiced
       from app.projects p join app.customer_invoices i on i.project_id = p.id and i.status in ('ISSUED','PARTIALLY_PAID','PAID')
      where p.company_id = $1 ${filter} group by p.id`, params));
  const budgets = byProject(await many<any>(db,
    `select p.id as project_id, b.total,
            (select b0.total from app.project_budgets b0 where b0.project_id = p.id order by b0.version asc limit 1) as original
       from app.projects p join app.project_budgets b on b.project_id = p.id and b.status = 'ACTIVE'
      where p.company_id = $1 ${filter}`, params));
  const boqs = byProject(await many<any>(db,
    `select distinct on (p.id) p.id as project_id, v.grand_total from app.projects p join app.boq_versions v on v.project_id = p.id and v.status = 'APPROVED'
      where p.company_id = $1 ${filter} order by p.id, v.version desc`, params));
  const committed = byProject(await many<any>(db,
    `select p.id as project_id, coalesce(sum(greatest(i.quantity - i.accepted_qty, 0) * i.net_rate),0) as amount
       from app.projects p join app.purchase_orders po on po.project_id = p.id and po.status in ('APPROVED','ISSUED','PARTIALLY_RECEIVED')
       join app.purchase_order_items i on i.po_id = po.id
      where p.company_id = $1 ${filter} group by p.id`, params));
  const supplierPayables = byProject(await many<any>(db,
    `select p.id as project_id, coalesce(sum(s.total - s.paid_amount),0) as amount from app.projects p join app.supplier_invoices s on s.project_id = p.id and s.status in ('UNPAID','PARTIALLY_PAID')
      where p.company_id = $1 ${filter} group by p.id`, params));
  const expensePayables = byProject(await many<any>(db,
    `select p.id as project_id, coalesce(sum(e.total - e.paid_amount),0) as amount from app.projects p join app.expenses e on e.project_id = p.id and e.status in ('APPROVED','PARTIALLY_PAID')
      where p.company_id = $1 ${filter} group by p.id`, params));
  const wagePayables = byProject(await many<any>(db,
    `select (b->>'projectId')::uuid as project_id,
            coalesce(sum(case when w.gross > 0 then (w.net_payable - w.paid_amount) * ((b->>'gross')::numeric / w.gross) else 0 end),0) as amount
       from app.wage_records w cross join lateral jsonb_array_elements(w.project_breakdown) b
      where w.company_id = $1 and w.status in ('APPROVED','PARTIALLY_PAID') group by 1`, [companyId]));

  const out = new Map<string, ProjectFinancials>();
  for (const p of projects) {
    const pid = p.projectId;
    const costByCategory: Record<string, number> = { MATERIAL: 0, LABOUR: 0, EQUIPMENT: 0, TRANSPORT: 0, SITE_OPERATIONS: 0, OTHER: 0, INDIRECT: 0 };
    let revenue = 0;
    for (const l of ledger.filter((x) => x.projectId === pid)) {
      if (l.type === 'INCOME') revenue += -Number(l.net);
      else costByCategory[l.costCategory] = round2((costByCategory[l.costCategory] ?? 0) + Number(l.net));
    }
    const actual = round2(Object.values(costByCategory).reduce((s, v) => s + v, 0));
    const variations = Number(vos.get(pid)?.amount ?? 0);
    const b = budgets.get(pid);
    const boq = boqs.get(pid);
    const approvedBudget = Number(b?.total ?? boq?.grandTotal ?? p.estimatedBudget ?? 0);
    const budgetSource: ProjectFinancials['budgetSource'] = b ? 'BUDGET' : boq ? 'BOQ' : 'ESTIMATE';
    const committedCost = round2(Number(committed.get(pid)?.amount ?? 0));
    const etc = p.estimatedCostToComplete !== null && p.estimatedCostToComplete !== undefined
      ? Number(p.estimatedCostToComplete)
      : Math.max(approvedBudget - actual, committedCost, 0);
    const forecast = round2(actual + etc);
    revenue = round2(revenue);
    const profit = round2(revenue - actual);
    const utilization = ratioPct(actual, approvedBudget);
    const crossed = thresholds.filter((t) => utilization !== null && utilization >= t);
    out.set(pid, {
      projectId: pid,
      contractValue: Number(p.contractValue),
      variations,
      revisedContractValue: round2(Number(p.contractValue) + variations),
      recognizedRevenue: revenue,
      paymentsReceived: Number(received.get(pid)?.amount ?? 0),
      outstandingReceivables: round2(Number(receivables.get(pid)?.outstanding ?? 0)),
      invoicedAmount: Number(receivables.get(pid)?.invoiced ?? 0),
      approvedBudget,
      originalBudget: Number(b?.original ?? approvedBudget),
      budgetSource,
      committedCost,
      actualCost: actual,
      costByCategory,
      outstandingPayables: round2(Number(supplierPayables.get(pid)?.amount ?? 0) + Number(expensePayables.get(pid)?.amount ?? 0) + Number(wagePayables.get(pid)?.amount ?? 0)),
      estimatedCostToComplete: round2(etc),
      forecastFinalCost: forecast,
      profit,
      profitMargin: ratioPct(profit, revenue),
      budgetVariance: round2(actual - approvedBudget),
      budgetUtilization: utilization,
      forecastVariance: round2(forecast - approvedBudget),
      costPerSqft: p.areaSqft ? round2(actual / Number(p.areaSqft)) : null,
      completionPct: Number(p.completionPct),
      alertLevel: crossed.length ? Math.max(...crossed) : null,
      overBudget: approvedBudget > 0 && actual > approvedBudget,
      forecastOverBudget: approvedBudget > 0 && forecast > approvedBudget,
    });
  }
  return out;
}

/** Budget vs actual by category (and optionally site/stage) for a project. */
export async function budgetVsActual(db: Db, companyId: string, projectId: string) {
  const budget = await many<any>(db,
    `select bl.category, bl.site_id, s.name as site_name, bl.stage_id, ph.name as stage_name, sum(bl.amount) as budget
       from app.budget_lines bl join app.project_budgets b on b.id = bl.budget_id and b.status = 'ACTIVE'
       left join app.project_sites s on s.id = bl.site_id left join app.project_phases ph on ph.id = bl.stage_id
      where bl.company_id = $1 and bl.project_id = $2 group by bl.category, bl.site_id, s.name, bl.stage_id, ph.name`, [companyId, projectId]);
  const actual = await many<any>(db,
    `select coalesce(a.cost_category, 'OTHER') as category, l.site_id, sum(l.debit - l.credit) as actual
       from app.journal_entry_lines l join app.chart_of_accounts a on a.id = l.account_id
      where l.company_id = $1 and l.project_id = $2 and a.type = 'EXPENSE' group by 1, 2`, [companyId, projectId]);
  const categories = ['MATERIAL', 'LABOUR', 'EQUIPMENT', 'TRANSPORT', 'SITE_OPERATIONS', 'OTHER', 'INDIRECT'];
  const byCategory = categories.map((c) => {
    const bud = budget.filter((b) => b.category === c).reduce((s, b) => s + Number(b.budget), 0);
    const act = actual.filter((a) => a.category === c).reduce((s, a) => s + Number(a.actual), 0);
    return { category: c, budget: round2(bud), actual: round2(act), variance: round2(act - bud), utilization: ratioPct(act, bud) };
  });
  const siteIds = Array.from(new Set([...budget.map((b) => b.siteId), ...actual.map((a) => a.siteId)].filter(Boolean)));
  const sites = siteIds.length ? await many<any>(db, 'select id, name from app.project_sites where id = any($1::uuid[])', [siteIds]) : [];
  const bySite = sites.map((s) => {
    const bud = budget.filter((b) => b.siteId === s.id).reduce((x, b) => x + Number(b.budget), 0);
    const act = actual.filter((a) => a.siteId === s.id).reduce((x, a) => x + Number(a.actual), 0);
    return { siteId: s.id, siteName: s.name, budget: round2(bud), actual: round2(act), variance: round2(act - bud) };
  });
  const byStage = budget.filter((b) => b.stageId).map((b) => ({ stageId: b.stageId, stageName: b.stageName, category: b.category, budget: Number(b.budget) }));
  return { byCategory, bySite, byStage };
}
