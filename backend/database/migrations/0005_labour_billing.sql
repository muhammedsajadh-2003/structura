-- ════════════════════════════════════════════════════════════════════════════
-- Structura · 0005 · Labour (workers, attendance, payroll with wage snapshots),
-- expenses, customer billing, milestones, customer receipts.
-- ════════════════════════════════════════════════════════════════════════════
set search_path = app, public;

-- ───────────── Workers & attendance ─────────────
create table app.worker_categories (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  name       text not null,
  unique (company_id, name)
);

create table app.workers (
  id                     uuid primary key default gen_random_uuid(),
  company_id             uuid not null references app.companies(id),
  code                   text not null,
  name                   text not null,
  phone                  text,
  address                text,
  category               text not null,
  daily_wage             numeric(14,2) not null check (daily_wage >= 0),
  overtime_rate_per_hour numeric(14,2) not null default 0,
  joining_date           date,
  emergency_contact      text,
  site_id                uuid references app.project_sites(id),
  status                 text not null default 'ACTIVE' check (status in ('ACTIVE','INACTIVE','LEFT')),
  id_proof_number        text,
  created_by             uuid references app.users(id),
  updated_by             uuid references app.users(id),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  deleted_at             timestamptz,
  unique (company_id, code)
);
create index workers_site_idx on app.workers (site_id) where deleted_at is null;
create trigger trg_workers_updated before update on app.workers for each row execute function app.touch_updated_at();

create table app.attendance_sheets (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references app.companies(id),
  project_id   uuid not null references app.projects(id),
  site_id      uuid not null references app.project_sites(id),
  work_date    date not null,
  status       text not null default 'DRAFT' check (status in ('DRAFT','SUBMITTED','FINALIZED')),
  recorded_by  uuid not null references app.users(id),
  submitted_at timestamptz,
  finalized_by uuid references app.users(id),
  finalized_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (site_id, work_date)
);
create trigger trg_att_sheet_updated before update on app.attendance_sheets for each row execute function app.touch_updated_at();

create table app.attendance (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  sheet_id       uuid not null references app.attendance_sheets(id),
  worker_id      uuid not null references app.workers(id),
  project_id     uuid not null references app.projects(id),
  site_id        uuid not null references app.project_sites(id),
  work_date      date not null,
  status         text not null check (status in ('PRESENT','ABSENT','HALF_DAY','LEAVE')),
  check_in       text,
  check_out      text,
  hours_worked   numeric(5,2),
  overtime_hours numeric(5,2) not null default 0 check (overtime_hours >= 0),
  remarks        text,
  recorded_by    uuid not null references app.users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- a worker can only be marked once per day across all sites of the company
  unique (company_id, worker_id, work_date)
);
create index attendance_site_date_idx on app.attendance (site_id, work_date);
create trigger trg_attendance_updated before update on app.attendance for each row execute function app.touch_updated_at();

create table app.attendance_corrections (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references app.companies(id),
  attendance_id uuid not null references app.attendance(id),
  old_status    text not null,
  new_status    text not null,
  old_overtime  numeric(5,2) not null,
  new_overtime  numeric(5,2) not null,
  reason        text not null,
  status        text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  requested_by  uuid not null references app.users(id),
  reviewed_by   uuid references app.users(id),
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);

create table app.payroll_periods (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references app.companies(id),
  name             text not null,
  start_date       date not null,
  end_date         date not null,
  status           text not null default 'DRAFT' check (status in ('DRAFT','CALCULATED','APPROVED','PARTIALLY_PAID','PAID')),
  total_gross      numeric(14,2) not null default 0,
  total_net        numeric(14,2) not null default 0,
  approved_by      uuid references app.users(id),
  approved_at      timestamptz,
  journal_entry_id uuid references app.journal_entries(id),
  created_by       uuid references app.users(id),
  created_at       timestamptz not null default now(),
  check (end_date >= start_date),
  unique (company_id, name)
);

-- Wage snapshots: rates are copied at calculation time so later wage changes never alter history.
create table app.wage_records (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references app.companies(id),
  payroll_period_id   uuid not null references app.payroll_periods(id),
  worker_id           uuid not null references app.workers(id),
  daily_wage_snapshot numeric(14,2) not null,
  ot_rate_snapshot    numeric(14,2) not null,
  present_days        int not null default 0,
  half_days           int not null default 0,
  day_units           numeric(8,2) not null default 0,
  overtime_hours      numeric(8,2) not null default 0,
  base_wages          numeric(14,2) not null default 0,
  overtime_amount     numeric(14,2) not null default 0,
  gross               numeric(14,2) not null default 0,
  advance_recovery    numeric(14,2) not null default 0,
  deductions          numeric(14,2) not null default 0,
  net_payable         numeric(14,2) not null default 0,
  paid_amount         numeric(14,2) not null default 0,
  status              text not null default 'CALCULATED' check (status in ('CALCULATED','APPROVED','PARTIALLY_PAID','PAID')),
  project_breakdown   jsonb not null default '[]'::jsonb,
  notes               text,
  unique (payroll_period_id, worker_id),
  check (paid_amount <= net_payable)
);

create table app.wage_advances (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references app.companies(id),
  number               text not null,
  worker_id            uuid not null references app.workers(id),
  project_id           uuid references app.projects(id),
  financial_account_id uuid not null references app.financial_accounts(id),
  amount               numeric(14,2) not null check (amount > 0),
  recovered_amount     numeric(14,2) not null default 0,
  advance_date         date not null,
  method               text not null,
  reference            text,
  notes                text,
  status               text not null default 'OPEN' check (status in ('OPEN','RECOVERED','REVERSED')),
  journal_entry_id     uuid references app.journal_entries(id),
  created_by           uuid references app.users(id),
  created_at           timestamptz not null default now(),
  unique (company_id, number),
  check (recovered_amount <= amount)
);

create table app.wage_payments (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references app.companies(id),
  number               text not null,
  wage_record_id       uuid not null references app.wage_records(id),
  worker_id            uuid not null references app.workers(id),
  financial_account_id uuid not null references app.financial_accounts(id),
  amount               numeric(14,2) not null check (amount > 0),
  payment_date         date not null,
  method               text not null,
  reference            text,
  notes                text,
  status               text not null default 'POSTED' check (status in ('POSTED','REVERSED')),
  journal_entry_id     uuid references app.journal_entries(id),
  created_by           uuid references app.users(id),
  created_at           timestamptz not null default now(),
  unique (company_id, number)
);

-- ───────────── Expenses ─────────────
create table app.expense_categories (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references app.companies(id),
  name               text not null,
  "group"            text not null check ("group" in ('MATERIAL','LABOUR','OPERATIONS','ADMINISTRATION')),
  cost_category      text not null check (cost_category in ('MATERIAL','LABOUR','EQUIPMENT','TRANSPORT','SITE_OPERATIONS','OTHER','INDIRECT')),
  supervisor_allowed boolean not null default false,
  active             boolean not null default true,
  unique (company_id, name)
);

create table app.expenses (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references app.companies(id),
  expense_number      text not null,
  project_id          uuid references app.projects(id),
  site_id             uuid references app.project_sites(id),
  category_id         uuid not null references app.expense_categories(id),
  description         text not null,
  expense_date        date not null,
  amount              numeric(14,2) not null check (amount > 0),
  tax_amount          numeric(14,2) not null default 0,
  total               numeric(14,2) not null,
  payment_method      text not null default 'CASH',
  paid_to             text,
  remarks             text,
  receipt_document_id uuid references app.documents(id),
  status              text not null default 'DRAFT' check (status in ('DRAFT','PENDING_REVIEW','CORRECTION_REQUESTED','APPROVED','REJECTED','PAID','PARTIALLY_PAID')),
  submitted_by        uuid references app.users(id),
  submitted_at        timestamptz,
  reviewed_by         uuid references app.users(id),
  reviewed_at         timestamptz,
  review_notes        text,
  paid_amount         numeric(14,2) not null default 0,
  journal_entry_id    uuid references app.journal_entries(id),
  client_ref          text,
  created_by          uuid not null references app.users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (company_id, expense_number),
  unique (company_id, client_ref),
  check (paid_amount <= total)
);
create index expenses_status_idx on app.expenses (company_id, status);
create index expenses_site_idx on app.expenses (site_id);
create trigger trg_expenses_updated before update on app.expenses for each row execute function app.touch_updated_at();

create table app.expense_approvals (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  expense_id uuid not null references app.expenses(id),
  action     text not null,
  notes      text,
  actor_id   uuid not null references app.users(id),
  created_at timestamptz not null default now()
);

create table app.expense_payments (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references app.companies(id),
  number               text not null,
  expense_id           uuid not null references app.expenses(id),
  financial_account_id uuid not null references app.financial_accounts(id),
  amount               numeric(14,2) not null check (amount > 0),
  payment_date         date not null,
  method               text not null,
  reference            text,
  notes                text,
  status               text not null default 'POSTED' check (status in ('POSTED','REVERSED')),
  journal_entry_id     uuid references app.journal_entries(id),
  created_by           uuid references app.users(id),
  created_at           timestamptz not null default now(),
  unique (company_id, number)
);

-- ───────────── Milestones & customer billing ─────────────
create table app.project_milestones (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references app.companies(id),
  project_id  uuid not null references app.projects(id),
  revision    int not null default 1,
  sequence    int not null default 0,
  name        text not null,
  percentage  numeric(6,3) not null check (percentage >= 0 and percentage <= 100),
  amount      numeric(14,2) not null,
  due_date    date,
  stage_id    uuid references app.project_phases(id),
  status      text not null default 'PENDING' check (status in ('PENDING','INVOICED','PAID')),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index milestones_project_idx on app.project_milestones (project_id, active, sequence);

create table app.milestone_revisions (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  project_id uuid not null references app.projects(id),
  revision   int not null,
  reason     text,
  snapshot   jsonb not null,
  created_by uuid references app.users(id),
  created_at timestamptz not null default now(),
  unique (project_id, revision)
);

create table app.customer_invoices (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references app.companies(id),
  invoice_number   text not null,
  client_id        uuid not null references app.clients(id),
  project_id       uuid not null references app.projects(id),
  milestone_id     uuid references app.project_milestones(id),
  invoice_date     date not null,
  due_date         date,
  subtotal         numeric(14,2) not null default 0,
  discount_amount  numeric(14,2) not null default 0,
  tax_total        numeric(14,2) not null default 0,
  total            numeric(14,2) not null default 0,
  paid_amount      numeric(14,2) not null default 0,
  status           text not null default 'DRAFT' check (status in ('DRAFT','ISSUED','PARTIALLY_PAID','PAID','CANCELLED')),
  notes            text,
  journal_entry_id uuid references app.journal_entries(id),
  issued_at        timestamptz,
  cancelled_at     timestamptz,
  cancel_reason    text,
  created_by       uuid references app.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (company_id, invoice_number),
  check (paid_amount <= total)
);
create index cinv_project_idx on app.customer_invoices (project_id, status);
create trigger trg_cinv_updated before update on app.customer_invoices for each row execute function app.touch_updated_at();

create table app.customer_invoice_items (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references app.companies(id),
  invoice_id  uuid not null references app.customer_invoices(id),
  sort_order  int not null default 0,
  description text not null,
  quantity    numeric(14,3) not null check (quantity > 0),
  unit_price  numeric(14,2) not null,
  tax_pct     numeric(5,2) not null default 0,
  amount      numeric(14,2) not null,
  tax_amount  numeric(14,2) not null,
  total       numeric(14,2) not null
);

-- Receipts (income). Either linked to an invoice, or held as an unallocated
-- customer advance / other income that can later be applied to invoices.
create table app.customer_payments (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references app.companies(id),
  receipt_number       text not null,
  client_id            uuid references app.clients(id),
  project_id           uuid not null references app.projects(id),
  customer_invoice_id  uuid references app.customer_invoices(id),
  income_type          text not null default 'MILESTONE' check (income_type in ('ADVANCE','MILESTONE','STAGE','ADDITIONAL_WORK','FINAL_SETTLEMENT','OTHER')),
  financial_account_id uuid not null references app.financial_accounts(id),
  amount               numeric(14,2) not null check (amount > 0),
  allocated_amount     numeric(14,2) not null default 0,
  payment_date         date not null,
  method               text not null,
  reference            text,
  description          text,
  notes                text,
  status               text not null default 'POSTED' check (status in ('POSTED','REVERSED')),
  journal_entry_id     uuid references app.journal_entries(id),
  created_by           uuid references app.users(id),
  created_at           timestamptz not null default now(),
  unique (company_id, receipt_number),
  check (allocated_amount <= amount)
);
create index cpay_project_idx on app.customer_payments (project_id);

create table app.payment_allocations (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references app.companies(id),
  customer_payment_id uuid not null references app.customer_payments(id),
  customer_invoice_id uuid not null references app.customer_invoices(id),
  amount              numeric(14,2) not null check (amount > 0),
  journal_entry_id    uuid references app.journal_entries(id),
  created_by          uuid references app.users(id),
  created_at          timestamptz not null default now()
);
