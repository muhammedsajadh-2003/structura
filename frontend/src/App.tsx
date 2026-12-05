import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { homeFor, useAuth, type Role } from '@/lib/auth';
import { AppShell } from '@/components/layout/AppShell';
import { Spinner } from '@/components/ui/primitives';

const L = (f: () => Promise<any>, name: string) => lazy(() => f().then((m) => ({ default: m[name] })));
// Auth & shared
const Login = L(() => import('./pages/auth/AuthPages'), 'LoginPage');
const Register = L(() => import('./pages/auth/AuthPages'), 'RegisterPage');
const ResetPassword = L(() => import('./pages/auth/AuthPages'), 'ResetPasswordPage');
const Profile = L(() => import('./pages/shared/ProfilePage'), 'ProfilePage');
// SaaS owner
const AdminDashboard = L(() => import('./pages/admin/AdminDashboard'), 'AdminDashboard');
const AdminAnalytics = L(() => import('./pages/admin/AdminDashboard'), 'AdminAnalytics');
const Companies = L(() => import('./pages/admin/Companies'), 'CompaniesPage');
const CompanyDetail = L(() => import('./pages/admin/Companies'), 'CompanyDetailPage');
const Plans = L(() => import('./pages/admin/Plans'), 'PlansPage');
const Subscriptions = L(() => import('./pages/admin/Billing'), 'SubscriptionsPage');
const Billing = L(() => import('./pages/admin/Billing'), 'BillingPage');
const Revenue = L(() => import('./pages/admin/Billing'), 'RevenuePage');
const AdminSupport = L(() => import('./pages/admin/AdminOps'), 'AdminSupportPage');
const Announcements = L(() => import('./pages/admin/AdminOps'), 'AnnouncementsPage');
const AuditLogs = L(() => import('./pages/admin/AdminOps'), 'AuditLogsPage');
const PlatformSettings = L(() => import('./pages/admin/AdminOps'), 'PlatformSettingsPage');
// Company owner
const CompanyDashboard = L(() => import('./pages/company/Dashboard'), 'CompanyDashboard');
const CompanyProfile = L(() => import('./pages/company/CompanySettings'), 'CompanyProfilePage');
const CompanySettings = L(() => import('./pages/company/CompanySettings'), 'CompanySettingsPage');
const Subscription = L(() => import('./pages/company/CompanySettings'), 'SubscriptionPage');
const Support = L(() => import('./pages/company/CompanySettings'), 'SupportPage');
const Projects = L(() => import('./pages/company/Projects'), 'ProjectsPage');
const ProjectDetail = L(() => import('./pages/company/ProjectDetail'), 'ProjectDetailPage');
const Sites = L(() => import('./pages/company/Projects'), 'SitesPage');
const Supervisors = L(() => import('./pages/company/People'), 'SupervisorsPage');
const SupervisorDetail = L(() => import('./pages/company/People'), 'SupervisorDetailPage');
const Clients = L(() => import('./pages/company/People'), 'ClientsPage');
const ClientDetail = L(() => import('./pages/company/People'), 'ClientDetailPage');
const Operations = L(() => import('./pages/company/Operations'), 'OperationsPage');
const Boq = L(() => import('./pages/company/Boq'), 'BoqPage');
const BoqEditor = L(() => import('./pages/company/Boq'), 'BoqEditorPage');
const Budgets = L(() => import('./pages/company/Boq'), 'BudgetsPage');
const Materials = L(() => import('./pages/company/Inventory'), 'MaterialsPage');
const Inventory = L(() => import('./pages/company/Inventory'), 'InventoryPage');
const MaterialRequests = L(() => import('./pages/company/Inventory'), 'MaterialRequestsPage');
const Suppliers = L(() => import('./pages/company/Procurement'), 'SuppliersPage');
const Quotations = L(() => import('./pages/company/Procurement'), 'QuotationsPage');
const PurchaseOrders = L(() => import('./pages/company/Procurement'), 'PurchaseOrdersPage');
const GoodsReceived = L(() => import('./pages/company/Procurement'), 'GoodsReceivedPage');
const Workers = L(() => import('./pages/company/Labour'), 'WorkersPage');
const Attendance = L(() => import('./pages/company/Labour'), 'AttendancePage');
const Payroll = L(() => import('./pages/company/Labour'), 'PayrollPage');
const Expenses = L(() => import('./pages/company/Finance'), 'ExpensesPage');
const Income = L(() => import('./pages/company/Finance'), 'IncomePage');
const Invoices = L(() => import('./pages/company/Finance'), 'InvoicesPage');
const InvoiceView = L(() => import('./pages/company/Finance'), 'InvoiceViewPage');
const SupplierPayments = L(() => import('./pages/company/Finance'), 'SupplierPaymentsPage');
const Accounts = L(() => import('./pages/company/Finance'), 'AccountsPage');
const Costing = L(() => import('./pages/company/Reports'), 'CostingPage');
const Reports = L(() => import('./pages/company/Reports'), 'ReportsPage');
const Documents = L(() => import('./pages/company/Reports'), 'DocumentsPage');
// Site supervisor
const SupDashboard = L(() => import('./pages/supervisor/SupervisorDashboard'), 'SupervisorDashboard');
const SupProjects = L(() => import('./pages/supervisor/SupervisorSites'), 'SupProjectsPage');
const SupSites = L(() => import('./pages/supervisor/SupervisorSites'), 'SupSitesPage');
const SupTasks = L(() => import('./pages/supervisor/SupervisorWork'), 'SupTasksPage');
const SupProgress = L(() => import('./pages/supervisor/SupervisorWork'), 'SupProgressPage');
const SupAttendance = L(() => import('./pages/supervisor/SupervisorWork'), 'SupAttendancePage');
const SupMaterials = L(() => import('./pages/supervisor/SupervisorMaterials'), 'SupMaterialsPage');
const SupRequests = L(() => import('./pages/supervisor/SupervisorMaterials'), 'SupRequestsPage');
const SupConsumption = L(() => import('./pages/supervisor/SupervisorMaterials'), 'SupConsumptionPage');
const SupReceipts = L(() => import('./pages/supervisor/SupervisorMaterials'), 'SupReceiptsPage');
const SupExpenses = L(() => import('./pages/supervisor/SupervisorReporting'), 'SupExpensesPage');
const SupReports = L(() => import('./pages/supervisor/SupervisorReporting'), 'SupReportsPage');
const SupIssues = L(() => import('./pages/supervisor/SupervisorReporting'), 'SupIssuesPage');
const SupPhotos = L(() => import('./pages/supervisor/SupervisorReporting'), 'SupPhotosPage');

const Loading = () => <div className="grid min-h-[50vh] place-items-center"><Spinner className="h-6 w-6" /></div>;

function Guard({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { me, role, loading } = useAuth();
  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner className="h-6 w-6" /></div>;
  if (!me) return <Navigate to="/login" replace />;
  if (!role || !roles.includes(role)) return <Navigate to={homeFor(role)} replace />;
  return <>{children}</>;
}

function Home() {
  const { me, role, loading } = useAuth();
  if (loading) return <Loading />;
  return <Navigate to={me ? homeFor(role) : '/login'} replace />;
}

export function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/reset-password" element={<ResetPassword />} />

        <Route path="/admin" element={<Guard roles={['SAAS_OWNER']}><AppShell /></Guard>}>
          <Route index element={<AdminDashboard />} />
          <Route path="analytics" element={<AdminAnalytics />} />
          <Route path="companies" element={<Companies />} />
          <Route path="companies/:id" element={<CompanyDetail />} />
          <Route path="plans" element={<Plans />} />
          <Route path="subscriptions" element={<Subscriptions />} />
          <Route path="billing" element={<Billing />} />
          <Route path="revenue" element={<Revenue />} />
          <Route path="support" element={<AdminSupport />} />
          <Route path="announcements" element={<Announcements />} />
          <Route path="audit-logs" element={<AuditLogs />} />
          <Route path="settings" element={<PlatformSettings />} />
          <Route path="profile" element={<Profile />} />
        </Route>

        <Route path="/app" element={<Guard roles={['COMPANY_OWNER']}><AppShell /></Guard>}>
          <Route index element={<CompanyDashboard />} />
          <Route path="company" element={<CompanyProfile />} />
          <Route path="projects" element={<Projects />} />
          <Route path="projects/:id" element={<ProjectDetail />} />
          <Route path="sites" element={<Sites />} />
          <Route path="supervisors" element={<Supervisors />} />
          <Route path="supervisors/:id" element={<SupervisorDetail />} />
          <Route path="clients" element={<Clients />} />
          <Route path="clients/:id" element={<ClientDetail />} />
          <Route path="operations" element={<Operations />} />
          <Route path="boq" element={<Boq />} />
          <Route path="boq/:id" element={<BoqEditor />} />
          <Route path="budgets" element={<Budgets />} />
          <Route path="materials" element={<Materials />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="material-requests" element={<MaterialRequests />} />
          <Route path="suppliers" element={<Suppliers />} />
          <Route path="quotations" element={<Quotations />} />
          <Route path="purchase-orders" element={<PurchaseOrders />} />
          <Route path="goods-received" element={<GoodsReceived />} />
          <Route path="workers" element={<Workers />} />
          <Route path="attendance" element={<Attendance />} />
          <Route path="payroll" element={<Payroll />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="income" element={<Income />} />
          <Route path="invoices" element={<Invoices />} />
          <Route path="invoices/:id" element={<InvoiceView />} />
          <Route path="supplier-payments" element={<SupplierPayments />} />
          <Route path="accounts" element={<Accounts />} />
          <Route path="costing" element={<Costing />} />
          <Route path="reports" element={<Reports />} />
          <Route path="documents" element={<Documents />} />
          <Route path="subscription" element={<Subscription />} />
          <Route path="support" element={<Support />} />
          <Route path="settings" element={<CompanySettings />} />
          <Route path="profile" element={<Profile />} />
        </Route>

        <Route path="/site" element={<Guard roles={['SITE_SUPERVISOR']}><AppShell /></Guard>}>
          <Route index element={<SupDashboard />} />
          <Route path="projects" element={<SupProjects />} />
          <Route path="sites" element={<SupSites />} />
          <Route path="tasks" element={<SupTasks />} />
          <Route path="progress" element={<SupProgress />} />
          <Route path="attendance" element={<SupAttendance />} />
          <Route path="materials" element={<SupMaterials />} />
          <Route path="material-requests" element={<SupRequests />} />
          <Route path="consumption" element={<SupConsumption />} />
          <Route path="receipts" element={<SupReceipts />} />
          <Route path="expenses" element={<SupExpenses />} />
          <Route path="reports" element={<SupReports />} />
          <Route path="issues" element={<SupIssues />} />
          <Route path="photos" element={<SupPhotos />} />
          <Route path="profile" element={<Profile />} />
        </Route>
        <Route path="*" element={<Home />} />
      </Routes>
    </Suspense>
  );
}
