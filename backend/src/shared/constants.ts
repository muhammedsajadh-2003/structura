/**
 * The platform has EXACTLY three application roles. Never add another.
 * Workers, suppliers and clients are business records, not roles.
 */
export const ROLES = ['SAAS_OWNER', 'COMPANY_OWNER', 'SITE_SUPERVISOR'] as const;
export type Role = (typeof ROLES)[number];

export const COMPANY_STATUSES = ['ACTIVE', 'INACTIVE', 'SUSPENDED'] as const;
export const SUBSCRIPTION_STATUSES = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'CANCELLED'] as const;
export const BILLING_CYCLES = ['MONTHLY', 'QUARTERLY', 'ANNUAL'] as const;
export const PLAN_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED', 'INACTIVE'] as const;
export const PAYMENT_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED'] as const;

export const PROJECT_STATUSES = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'DELAYED', 'COMPLETED', 'CANCELLED', 'ARCHIVED'] as const;
export const PROJECT_TYPES = ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'INSTITUTIONAL', 'INFRASTRUCTURE', 'RENOVATION', 'INTERIOR', 'OTHER'] as const;
export const SITE_STATUSES = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED'] as const;
export const TASK_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED'] as const;
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;

export const DEFAULT_STAGES = [
  'Planning', 'Site preparation', 'Excavation', 'Foundation', 'Structural work', 'Masonry', 'Roofing',
  'Electrical', 'Plumbing', 'Plastering', 'Flooring', 'Painting', 'Finishing', 'Inspection', 'Handover',
];

export const BOQ_CATEGORIES = [
  'Earthwork', 'Excavation', 'Foundation', 'Concrete', 'Reinforcement', 'Masonry', 'Plastering',
  'Roofing', 'Flooring', 'Electrical', 'Plumbing', 'Painting', 'Finishing',
];
export const BOQ_STATUSES = ['DRAFT', 'APPROVED', 'SUPERSEDED'] as const;

export const COST_CATEGORIES = ['MATERIAL', 'LABOUR', 'EQUIPMENT', 'TRANSPORT', 'SITE_OPERATIONS', 'OTHER', 'INDIRECT'] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];

export const MATERIAL_CATEGORIES = [
  'Cement', 'Steel', 'Sand', 'Aggregate', 'Bricks', 'Blocks', 'Tiles', 'Paint', 'Electrical materials',
  'Plumbing materials', 'Roofing materials', 'Wood', 'Hardware', 'Other materials',
];
export const WAREHOUSE_TYPES = ['COMPANY', 'PROJECT', 'SITE', 'TRANSIT'] as const;
export const INVENTORY_TXN_TYPES = [
  'OPENING', 'PURCHASE_RECEIPT', 'TRANSFER_OUT', 'TRANSFER_IN', 'CONSUMPTION', 'RETURN',
  'DAMAGE', 'WASTAGE', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT',
] as const;

export const MATERIAL_REQUEST_STATUSES = [
  'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'MODIFICATION_REQUESTED', 'PARTIALLY_APPROVED', 'APPROVED', 'REJECTED',
  'PROCESSING', 'DISPATCHED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED',
] as const;
export const PO_STATUSES = ['DRAFT', 'APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'] as const;
export const QUOTATION_STATUSES = ['RECEIVED', 'SELECTED', 'REJECTED'] as const;
export const INVOICE_STATUSES = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'] as const;

export const WORKER_CATEGORIES = ['Mason', 'Carpenter', 'Electrician', 'Plumber', 'Painter', 'Welder', 'Helper', 'General labourer'];
export const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE'] as const;
export const ATTENDANCE_SHEET_STATUSES = ['DRAFT', 'SUBMITTED', 'FINALIZED'] as const;
export const PAYROLL_STATUSES = ['DRAFT', 'APPROVED', 'PARTIALLY_PAID', 'PAID'] as const;

export const EXPENSE_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'CORRECTION_REQUESTED', 'APPROVED', 'REJECTED', 'PAID'] as const;
export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'UPI', 'CHEQUE', 'CARD', 'OTHER'] as const;
export const FINANCIAL_ACCOUNT_TYPES = ['CASH', 'BANK', 'UPI', 'OTHER'] as const;
export const INCOME_TYPES = ['ADVANCE', 'MILESTONE', 'STAGE', 'ADDITIONAL_WORK', 'FINAL_SETTLEMENT', 'OTHER'] as const;

export const REPORT_STATUSES = ['DRAFT', 'SUBMITTED', 'REVIEWED', 'APPROVED', 'CORRECTION_REQUESTED'] as const;
export const ISSUE_CATEGORIES = [
  'MATERIAL_SHORTAGE', 'LABOUR_SHORTAGE', 'EQUIPMENT', 'QUALITY', 'SAFETY', 'WEATHER', 'SITE_ACCESS', 'DESIGN', 'OTHER',
] as const;
export const ISSUE_STATUSES = ['OPEN', 'UNDER_REVIEW', 'ACTION_REQUIRED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export const DELAY_REASONS = ['MATERIAL_SHORTAGE', 'LABOUR_SHORTAGE', 'WEATHER', 'EQUIPMENT_FAILURE', 'DESIGN_CHANGES', 'SITE_ACCESS', 'OTHER'] as const;
export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_FOR_RESPONSE', 'RESOLVED', 'CLOSED'] as const;

/** Plan feature keys understood by the entitlement engine. Plans are configured in the DB, never hardcoded. */
export const FEATURE_KEYS = {
  BOQ: 'boq',
  INVENTORY: 'inventory',
  PURCHASES: 'purchases',
  PAYROLL: 'payroll',
  COSTING: 'costing',
  ADVANCED_REPORTS: 'advanced_reports',
  DOCUMENTS: 'documents',
  EXPORTS: 'exports',
  ADVANCED_ANALYTICS: 'advanced_analytics',
} as const;
export type FeatureKey = (typeof FEATURE_KEYS)[keyof typeof FEATURE_KEYS];

export const LIMIT_KEYS = ['maxProjects', 'maxSites', 'maxSupervisors', 'maxStorageMb'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  boq: 'BOQ & estimation',
  inventory: 'Advanced inventory',
  purchases: 'Purchase management',
  payroll: 'Payroll',
  costing: 'Project costing',
  advanced_reports: 'Advanced reports',
  documents: 'Document management',
  exports: 'PDF / Excel / CSV export',
  advanced_analytics: 'Advanced analytics',
};

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
export const ALLOWED_UPLOAD_MIME = [
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/vnd.dwg', 'application/acad', 'application/dxf', 'text/csv',
];
