import {
  Activity, BadgeIndianRupee, Banknote, BarChart3, Boxes, Briefcase, Building2, Calculator, CalendarCheck, ClipboardList, CreditCard, FileBarChart,
  FileSpreadsheet, FileText, FolderKanban, FolderOpen, Gauge, HandCoins, HardHat, Layers, LayoutDashboard, LifeBuoy, ListChecks, MapPin, Megaphone, Package, PackageCheck,
  PackageOpen, PieChart, Receipt, ScrollText, Settings, ShoppingCart, Truck, UserCircle, Users, Wallet, Warehouse, AlertTriangle, Camera, TrendingUp, Wrench,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem { to: string; label: string; icon: LucideIcon; feature?: string; end?: boolean }
export interface NavGroup { label: string; items: NavItem[] }

export const ADMIN_NAV: NavGroup[] = [
  { label: 'Overview', items: [{ to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true }, { to: '/admin/analytics', label: 'Analytics', icon: BarChart3 }] },
  { label: 'Business', items: [
    { to: '/admin/companies', label: 'Companies', icon: Building2 }, { to: '/admin/plans', label: 'Subscription Plans', icon: Layers },
    { to: '/admin/subscriptions', label: 'Subscriptions', icon: CreditCard }, { to: '/admin/billing', label: 'Billing & Payments', icon: Receipt },
    { to: '/admin/revenue', label: 'Platform Revenue', icon: TrendingUp },
  ] },
  { label: 'Operations', items: [
    { to: '/admin/support', label: 'Support Tickets', icon: LifeBuoy }, { to: '/admin/announcements', label: 'Announcements', icon: Megaphone },
    { to: '/admin/audit-logs', label: 'Audit Logs', icon: ScrollText }, { to: '/admin/settings', label: 'Platform Settings', icon: Settings },
  ] },
  { label: 'Account', items: [{ to: '/admin/profile', label: 'My Profile', icon: UserCircle }] },
];

export const COMPANY_NAV: NavGroup[] = [
  { label: 'Overview', items: [{ to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true }, { to: '/app/company', label: 'Company Profile', icon: Building2 }] },
  { label: 'Projects', items: [
    { to: '/app/projects', label: 'Projects', icon: FolderKanban }, { to: '/app/sites', label: 'Sites', icon: MapPin },
    { to: '/app/supervisors', label: 'Site Supervisors', icon: HardHat }, { to: '/app/clients', label: 'Clients', icon: Briefcase },
    { to: '/app/operations', label: 'Site Operations', icon: Activity },
  ] },
  { label: 'Estimation', items: [{ to: '/app/boq', label: 'BOQ & Estimation', icon: Calculator, feature: 'boq' }, { to: '/app/budgets', label: 'Project Budgets', icon: Gauge }] },
  { label: 'Materials', items: [
    { to: '/app/materials', label: 'Materials', icon: Package }, { to: '/app/inventory', label: 'Inventory', icon: Warehouse },
    { to: '/app/material-requests', label: 'Material Requests', icon: PackageOpen },
  ] },
  { label: 'Procurement', items: [
    { to: '/app/suppliers', label: 'Suppliers', icon: Truck }, { to: '/app/quotations', label: 'Quotations', icon: FileSpreadsheet, feature: 'purchases' },
    { to: '/app/purchase-orders', label: 'Purchase Orders', icon: ShoppingCart, feature: 'purchases' }, { to: '/app/goods-received', label: 'Goods Received', icon: PackageCheck, feature: 'purchases' },
  ] },
  { label: 'Labour', items: [
    { to: '/app/workers', label: 'Workers', icon: Users }, { to: '/app/attendance', label: 'Attendance', icon: CalendarCheck },
    { to: '/app/payroll', label: 'Payroll', icon: HandCoins, feature: 'payroll' },
  ] },
  { label: 'Finance', items: [
    { to: '/app/expenses', label: 'Expenses', icon: Wallet }, { to: '/app/income', label: 'Income & Receipts', icon: BadgeIndianRupee },
    { to: '/app/invoices', label: 'Customer Invoices', icon: FileText }, { to: '/app/supplier-payments', label: 'Supplier Payments', icon: Banknote },
    { to: '/app/accounts', label: 'Financial Accounts', icon: CreditCard }, { to: '/app/costing', label: 'Project Costing', icon: PieChart, feature: 'costing' },
    { to: '/app/reports', label: 'Reports & Analytics', icon: FileBarChart },
  ] },
  { label: 'Workspace', items: [
    { to: '/app/documents', label: 'Documents', icon: FolderOpen }, { to: '/app/subscription', label: 'Subscription & Billing', icon: Receipt },
    { to: '/app/support', label: 'Support', icon: LifeBuoy }, { to: '/app/settings', label: 'Company Settings', icon: Settings }, { to: '/app/profile', label: 'My Profile', icon: UserCircle },
  ] },
];

export const SUPERVISOR_NAV: NavGroup[] = [
  { label: 'Overview', items: [{ to: '/site', label: 'Dashboard', icon: LayoutDashboard, end: true }, { to: '/site/projects', label: 'My Projects', icon: FolderKanban }, { to: '/site/sites', label: 'My Assigned Sites', icon: MapPin }] },
  { label: 'Work', items: [{ to: '/site/tasks', label: 'My Tasks', icon: ListChecks }, { to: '/site/progress', label: 'Work Progress', icon: TrendingUp }, { to: '/site/attendance', label: 'Worker Attendance', icon: CalendarCheck }] },
  { label: 'Materials', items: [
    { to: '/site/materials', label: 'Site Materials', icon: Boxes }, { to: '/site/material-requests', label: 'Material Requests', icon: PackageOpen },
    { to: '/site/consumption', label: 'Material Consumption', icon: Wrench }, { to: '/site/receipts', label: 'Material Receipts', icon: PackageCheck },
  ] },
  { label: 'Reporting', items: [
    { to: '/site/expenses', label: 'Site Expenses', icon: Wallet }, { to: '/site/reports', label: 'Daily Site Reports', icon: ClipboardList },
    { to: '/site/issues', label: 'Site Issues', icon: AlertTriangle }, { to: '/site/photos', label: 'Site Photos & Documents', icon: Camera },
  ] },
  { label: 'Account', items: [{ to: '/site/profile', label: 'My Profile', icon: UserCircle }] },
];

