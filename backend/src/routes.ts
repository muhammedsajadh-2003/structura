import { Router } from 'express';
import { route } from './core/http';
import { createSession, setSessionCookies } from './core/auth';
import { forbidden } from './core/errors';
import { authRouter } from './modules/auth/auth.routes';
// Platform (SaaS owner)
import { platformDashboardRouter } from './modules/platform/dashboard.routes';
import { platformCompaniesRouter } from './modules/platform/companies.routes';
import { platformPlansRouter } from './modules/platform/plans.routes';
import { platformBillingRouter } from './modules/platform/billing.routes';
import { platformAnnouncementsRouter, platformAuditRouter, platformSettingsRouter, platformSupportRouter } from './modules/platform/admin.routes';
// Company owner
import { companyDashboardRouter } from './modules/company/dashboard.routes';
import {
  accountingPeriodsRouter, companyProfileRouter, companySettingsRouter, companySubscriptionRouter, companySupportRouter, expenseCategoriesRouter,
  materialCategoriesRouter, workerCategoriesRouter,
} from './modules/company/settings.routes';
import { assignmentsRouter, clientsRouter, supervisorsRouter } from './modules/company/people.routes';
import { projectsRouter, sitesRouter, stagesRouter, tasksRouter } from './modules/company/projects.routes';
import { boqRouter, budgetsRouter } from './modules/company/boq.routes';
import { consumptionRouter, dispatchesRouter, inventoryRouter, materialRequestsRouter, materialsRouter, warehousesRouter } from './modules/company/inventory.routes';
import { grnRouter, purchaseOrdersRouter, quotationsRouter, supplierInvoicesRouter, supplierPaymentsRouter, suppliersRouter } from './modules/company/procurement.routes';
import { attendanceRouter, payrollRouter, workersRouter } from './modules/company/labour.routes';
import { accountsRouter, customerPaymentsRouter, expensesRouter, incomeRouter, invoicesRouter, ledgerRouter, milestonesRouter } from './modules/company/finance.routes';
import { dailyReportsRouter, issuesRouter, progressRouter } from './modules/company/operations.routes';
import { costingRouter, reportsRouter } from './modules/company/reports.routes';
// Supervisor & shared
import { supervisorRouter } from './modules/supervisor/supervisor.routes';
import { documentsRouter } from './modules/shared/documents.routes';

export const apiRouter = Router();

apiRouter.use('/auth', authRouter);

/** Leave read-only support mode and return to a normal SaaS-owner session. */
apiRouter.post('/auth/support/exit', route({ roles: ['COMPANY_OWNER'], allowLapsed: true, system: true })(async (ctx) => {
  if (!ctx.auth.support) throw forbidden('Not in support mode');
  const companyId = ctx.auth.support.companyId;
  await ctx.db.query('update app.sessions set revoked_at = now() where id = $1', [ctx.auth.sessionId]);
  const { token, expiresAt } = await createSession(ctx.db, ctx.userId, ctx.req);
  setSessionCookies(ctx.res, token, expiresAt);
  await ctx.db.query(`insert into app.audit_logs (company_id, actor_id, actor_role, action, entity, entity_id, details, ip, support_access) values ($1::uuid,$2,'SAAS_OWNER','SUPPORT_SESSION_ENDED','company',$1::text,'{}',$3,true)`, [companyId, ctx.userId, ctx.ip]);
  return { ok: true };
}));

// ───────── /api/admin — SaaS owner ─────────
const admin = Router();
admin.use('/dashboard', platformDashboardRouter);
admin.use('/companies', platformCompaniesRouter);
admin.use('/plans', platformPlansRouter);
admin.use('/billing', platformBillingRouter);
admin.use('/support', platformSupportRouter);
admin.use('/announcements', platformAnnouncementsRouter);
admin.use('/audit-logs', platformAuditRouter);
admin.use('/settings', platformSettingsRouter);
apiRouter.use('/admin', admin);

// ───────── /api/company — construction company owner ─────────
const company = Router();
company.use('/dashboard', companyDashboardRouter);
company.use('/profile', companyProfileRouter);
company.use('/settings', companySettingsRouter);
company.use('/expense-categories', expenseCategoriesRouter);
company.use('/worker-categories', workerCategoriesRouter);
company.use('/material-categories', materialCategoriesRouter);
company.use('/accounting-periods', accountingPeriodsRouter);
company.use('/subscription', companySubscriptionRouter);
company.use('/support', companySupportRouter);
company.use('/supervisors', supervisorsRouter);
company.use('/assignments', assignmentsRouter);
company.use('/clients', clientsRouter);
company.use('/projects', projectsRouter);
company.use('/sites', sitesRouter);
company.use('/stages', stagesRouter);
company.use('/tasks', tasksRouter);
company.use('/boq', boqRouter);
company.use('/budgets', budgetsRouter);
company.use('/materials', materialsRouter);
company.use('/warehouses', warehousesRouter);
company.use('/inventory', inventoryRouter);
company.use('/material-requests', materialRequestsRouter);
company.use('/dispatches', dispatchesRouter);
company.use('/consumption', consumptionRouter);
company.use('/suppliers', suppliersRouter);
company.use('/quotations', quotationsRouter);
company.use('/purchase-orders', purchaseOrdersRouter);
company.use('/goods-received', grnRouter);
company.use('/supplier-invoices', supplierInvoicesRouter);
company.use('/supplier-payments', supplierPaymentsRouter);
company.use('/workers', workersRouter);
company.use('/attendance', attendanceRouter);
company.use('/payroll', payrollRouter);
company.use('/expenses', expensesRouter);
company.use('/income', incomeRouter);
company.use('/invoices', invoicesRouter);
company.use('/customer-payments', customerPaymentsRouter);
company.use('/milestones', milestonesRouter);
company.use('/accounts', accountsRouter);
company.use('/ledger', ledgerRouter);
company.use('/daily-reports', dailyReportsRouter);
company.use('/issues', issuesRouter);
company.use('/progress', progressRouter);
company.use('/costing', costingRouter);
company.use('/reports', reportsRouter);
company.use('/documents', documentsRouter);
apiRouter.use('/company', company);

// ───────── /api/supervisor — site supervisor ─────────
supervisorRouter.use('/documents', documentsRouter);
apiRouter.use('/supervisor', supervisorRouter);
