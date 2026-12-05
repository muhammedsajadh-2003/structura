-- ════════════════════════════════════════════════════════════════════════════
-- Structura · 0002 · Company operations: clients, projects, sites, supervisors,
-- tasks, BOQ, budgets, documents, site operations.
-- Every tenant-owned row carries company_id (enforced again by RLS in 0005).
-- ════════════════════════════════════════════════════════════════════════════
set search_path = app, public;

-- ───────────── Clients ─────────────
create table app.clients (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  code           text not null,
  name           text not null,
  business_name  text,
  phone          text,
  email          text,
  address        text,
  gstin          text,
  contact_person text,
  payment_terms  text,
  notes          text,
  created_by     uuid references app.users(id),
  updated_by     uuid references app.users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  unique (company_id, code)
);
create index clients_company_idx on app.clients (company_id) where deleted_at is null;
create trigger trg_clients_updated before update on app.clients for each row execute function app.touch_updated_at();

create table app.client_communications (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  client_id  uuid not null references app.clients(id),
  comm_date  date not null default current_date,
  channel    text not null default 'CALL' check (channel in ('CALL','EMAIL','MEETING','WHATSAPP','LETTER','OTHER')),
  summary    text not null,
  created_by uuid references app.users(id),
  created_at timestamptz not null default now()
);
create index client_comms_idx on app.client_communications (client_id, comm_date desc);

-- ───────────── Projects & sites ─────────────
create table app.projects (
  id                     uuid primary key default gen_random_uuid(),
  company_id             uuid not null references app.companies(id),
  code                   text not null,
  name                   text not null,
  type                   text not null check (type in ('RESIDENTIAL','COMMERCIAL','INDUSTRIAL','INSTITUTIONAL','INFRASTRUCTURE','RENOVATION','INTERIOR','OTHER')),
  client_id              uuid references app.clients(id),
  description            text,
  location               text,
  start_date             date,
  expected_end_date      date,
  actual_end_date        date,
  contract_value         numeric(14,2) not null default 0 check (contract_value >= 0),
  estimated_budget       numeric(14,2) not null default 0 check (estimated_budget >= 0),
  area_sqft              numeric(14,2),
  status                 text not null default 'PLANNING' check (status in ('PLANNING','ACTIVE','ON_HOLD','DELAYED','COMPLETED','CANCELLED','ARCHIVED')),
  completion_pct         numeric(5,2) not null default 0 check (completion_pct between 0 and 100),
  estimated_cost_to_complete numeric(14,2),
  notes                  text,
  closed_at              timestamptz,
  closure_notes          text,
  closure_snapshot       jsonb,
  created_by             uuid references app.users(id),
  updated_by             uuid references app.users(id),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  deleted_at             timestamptz,
  unique (company_id, code)
);
create index projects_company_status_idx on app.projects (company_id, status) where deleted_at is null;
create trigger trg_projects_updated before update on app.projects for each row execute function app.touch_updated_at();

-- Variation orders change the revised contract value without touching the original.
create table app.variation_orders (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references app.companies(id),
  project_id  uuid not null references app.projects(id),
  vo_number   text not null,
  description text not null,
  amount      numeric(14,2) not null,
  vo_date     date not null default current_date,
  status      text not null default 'APPROVED' check (status in ('APPROVED','CANCELLED')),
  created_by  uuid references app.users(id),
  created_at  timestamptz not null default now(),
  unique (company_id, vo_number)
);
create index vo_project_idx on app.variation_orders (project_id);

create table app.project_sites (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references app.companies(id),
  project_id        uuid not null references app.projects(id),
  code              text not null,
  name              text not null,
  address           text,
  latitude          numeric(9,6),
  longitude         numeric(9,6),
  site_type         text,
  start_date        date,
  expected_end_date date,
  status            text not null default 'PLANNING' check (status in ('PLANNING','ACTIVE','ON_HOLD','COMPLETED')),
  instructions      text,
  contact_info      text,
  created_by        uuid references app.users(id),
  updated_by        uuid references app.users(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  unique (company_id, code)
);
create index sites_project_idx on app.project_sites (project_id) where deleted_at is null;
create trigger trg_sites_updated before update on app.project_sites for each row execute function app.touch_updated_at();

-- Historical assignment records: never deleted, revoked via revoked_at.
create table app.site_supervisor_assignments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references app.companies(id),
  site_id       uuid not null references app.project_sites(id),
  supervisor_id uuid not null references app.users(id),
  start_date    date,
  end_date      date,
  is_primary    boolean not null default true,
  assigned_by   uuid references app.users(id),
  revoked_at    timestamptz,
  revoked_by    uuid references app.users(id),
  revoke_reason text,
  created_at    timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index ssa_supervisor_idx on app.site_supervisor_assignments (supervisor_id) where revoked_at is null;
create index ssa_site_idx on app.site_supervisor_assignments (site_id) where revoked_at is null;
create unique index ssa_active_uq on app.site_supervisor_assignments (site_id, supervisor_id) where revoked_at is null;

-- ───────────── Stages, tasks, progress ─────────────
create table app.project_phases (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references app.companies(id),
  project_id    uuid not null references app.projects(id),
  name          text not null,
  sequence      int not null default 0,
  planned_start date,
  planned_end   date,
  actual_start  date,
  actual_end    date,
  status        text not null default 'NOT_STARTED' check (status in ('NOT_STARTED','IN_PROGRESS','COMPLETED')),
  created_at    timestamptz not null default now(),
  unique (project_id, name)
);
create index phases_project_idx on app.project_phases (project_id, sequence);

create table app.project_tasks (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references app.companies(id),
  project_id         uuid not null references app.projects(id),
  site_id            uuid references app.project_sites(id),
  stage_id           uuid references app.project_phases(id),
  title              text not null,
  description        text,
  priority           text not null default 'MEDIUM' check (priority in ('LOW','MEDIUM','HIGH','CRITICAL')),
  start_date         date,
  due_date           date,
  supervisor_id      uuid references app.users(id),
  expected_quantity  numeric(14,3),
  completed_quantity numeric(14,3) not null default 0,
  unit               text,
  completion_pct     numeric(5,2) not null default 0 check (completion_pct between 0 and 100),
  status             text not null default 'NOT_STARTED' check (status in ('NOT_STARTED','IN_PROGRESS','BLOCKED','COMPLETED')),
  depends_on_id      uuid references app.project_tasks(id),
  is_milestone       boolean not null default false,
  actual_start       date,
  completed_at       timestamptz,
  created_by         uuid references app.users(id),
  updated_by         uuid references app.users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz
);
create index tasks_project_idx on app.project_tasks (project_id) where deleted_at is null;
create index tasks_site_idx on app.project_tasks (site_id) where deleted_at is null;
create index tasks_supervisor_idx on app.project_tasks (supervisor_id) where deleted_at is null;
create trigger trg_tasks_updated before update on app.project_tasks for each row execute function app.touch_updated_at();

-- Append-only progress history (site_progress_updates) — includes delay reports.
create table app.site_progress_updates (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references app.companies(id),
  project_id         uuid not null references app.projects(id),
  site_id            uuid not null references app.project_sites(id),
  task_id            uuid references app.project_tasks(id),
  stage_id           uuid references app.project_phases(id),
  work_date          date not null,
  description        text not null,
  quantity_completed numeric(14,3),
  unit               text,
  completion_pct     numeric(5,2),
  previous_pct       numeric(5,2),
  start_time         text,
  end_time           text,
  workers_involved   int,
  remarks            text,
  is_delay           boolean not null default false,
  delay_reason       text check (delay_reason in ('MATERIAL_SHORTAGE','LABOUR_SHORTAGE','WEATHER','EQUIPMENT_FAILURE','DESIGN_CHANGES','SITE_ACCESS','OTHER')),
  delay_days         int,
  required_action    text,
  client_ref         text,
  created_by         uuid not null references app.users(id),
  created_at         timestamptz not null default now(),
  unique (company_id, client_ref)
);
create index progress_site_idx on app.site_progress_updates (site_id, work_date desc);
create index progress_task_idx on app.site_progress_updates (task_id, created_at desc);
create trigger trg_progress_immutable before update or delete on app.site_progress_updates for each row execute function app.forbid_mutation();

-- ───────────── BOQ & estimation ─────────────
create table app.boq_versions (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references app.companies(id),
  project_id         uuid not null references app.projects(id),
  title              text not null,
  version            int not null,
  parent_id          uuid references app.boq_versions(id),
  status             text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','SUPERSEDED')),
  revision_reason    text,
  discount_pct       numeric(5,2) not null default 0,
  contingency_pct    numeric(5,2) not null default 0,
  material_total     numeric(14,2) not null default 0,
  labour_total       numeric(14,2) not null default 0,
  equipment_total    numeric(14,2) not null default 0,
  other_total        numeric(14,2) not null default 0,
  subtotal           numeric(14,2) not null default 0,
  tax_total          numeric(14,2) not null default 0,
  discount_amount    numeric(14,2) not null default 0,
  contingency_amount numeric(14,2) not null default 0,
  grand_total        numeric(14,2) not null default 0,
  approved_by        uuid references app.users(id),
  approved_at        timestamptz,
  created_by         uuid references app.users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (project_id, version)
);
create trigger trg_boq_updated before update on app.boq_versions for each row execute function app.touch_updated_at();

create table app.boq_items (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  boq_version_id uuid not null references app.boq_versions(id),
  sort_order     int not null default 0,
  category       text not null,
  item_code      text,
  description    text not null,
  quantity       numeric(14,3) not null check (quantity >= 0),
  unit           text not null,
  material_rate  numeric(14,2) not null default 0,
  labour_rate    numeric(14,2) not null default 0,
  equipment_rate numeric(14,2) not null default 0,
  other_rate     numeric(14,2) not null default 0,
  unit_rate      numeric(14,2) not null default 0,
  base_amount    numeric(14,2) not null default 0,
  tax_pct        numeric(5,2) not null default 0,
  tax_amount     numeric(14,2) not null default 0,
  total          numeric(14,2) not null default 0,
  stage_id       uuid references app.project_phases(id),
  material_id    uuid,
  -- revision trace
  previous_quantity numeric(14,3),
  previous_rate     numeric(14,2)
);
create index boq_items_version_idx on app.boq_items (boq_version_id, sort_order);

-- Approved BOQs are immutable: items of an approved/superseded version cannot change.
create or replace function app.protect_approved_boq_items() returns trigger language plpgsql as $$
declare st text;
begin
  select status into st from app.boq_versions where id = coalesce(old.boq_version_id, new.boq_version_id);
  if st in ('APPROVED','SUPERSEDED') then
    raise exception 'Approved BOQ items cannot be modified; create a revision instead' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
create trigger trg_boq_items_protect before update or delete on app.boq_items for each row execute function app.protect_approved_boq_items();

-- ───────────── Budgets (versioned) ─────────────
create table app.project_budgets (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references app.companies(id),
  project_id  uuid not null references app.projects(id),
  version     int not null,
  status      text not null default 'ACTIVE' check (status in ('ACTIVE','SUPERSEDED')),
  reason      text,
  total       numeric(14,2) not null default 0,
  created_by  uuid references app.users(id),
  created_at  timestamptz not null default now(),
  unique (project_id, version)
);
create unique index budgets_one_active on app.project_budgets (project_id) where status = 'ACTIVE';

create table app.budget_lines (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  budget_id  uuid not null references app.project_budgets(id),
  project_id uuid not null references app.projects(id),
  site_id    uuid references app.project_sites(id),
  stage_id   uuid references app.project_phases(id),
  category   text not null check (category in ('MATERIAL','LABOUR','EQUIPMENT','TRANSPORT','SITE_OPERATIONS','OTHER','INDIRECT')),
  amount     numeric(14,2) not null check (amount >= 0)
);
create index budget_lines_budget_idx on app.budget_lines (budget_id);

-- ───────────── Documents (private storage, versioned) ─────────────
create table app.documents (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references app.companies(id),
  entity_type        text not null check (entity_type in ('COMPANY','PROJECT','SITE','BOQ','PURCHASE_ORDER','SUPPLIER','WORKER','EXPENSE','INVOICE','PAYMENT','DAILY_REPORT','ISSUE','PROGRESS','GRN','RECEIPT','CLIENT','TASK')),
  entity_id          uuid,
  project_id         uuid references app.projects(id),
  site_id            uuid references app.project_sites(id),
  kind               text not null default 'DOCUMENT' check (kind in ('DOCUMENT','PHOTO','RECEIPT','DRAWING')),
  title              text not null,
  description        text,
  related_activity   text,
  file_name          text not null,
  mime_type          text not null,
  size_bytes         bigint not null check (size_bytes > 0),
  storage_path       text not null,
  version            int not null default 1,
  parent_document_id uuid references app.documents(id),
  is_latest          boolean not null default true,
  uploaded_by        uuid not null references app.users(id),
  created_at         timestamptz not null default now(),
  deleted_at         timestamptz
);
create index documents_entity_idx on app.documents (company_id, entity_type, entity_id) where deleted_at is null;
create index documents_site_idx on app.documents (site_id) where deleted_at is null;
create index documents_search_idx on app.documents using gin (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(description,'') || ' ' || file_name));

-- ───────────── Daily site reports ─────────────
create table app.daily_site_reports (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references app.companies(id),
  report_number       text not null,
  project_id          uuid not null references app.projects(id),
  site_id             uuid not null references app.project_sites(id),
  supervisor_id       uuid not null references app.users(id),
  report_date         date not null,
  weather             text,
  working_hours       text,
  stages              text,
  work_performed      text not null,
  work_completed      text,
  quantity_completed  text,
  workers_present     int not null default 0,
  workers_absent      int not null default 0,
  materials_consumed  text,
  materials_received  text,
  equipment_used      text,
  issues              text,
  delays              text,
  safety_observations text,
  next_day_plan       text,
  remarks             text,
  status              text not null default 'DRAFT' check (status in ('DRAFT','SUBMITTED','REVIEWED','APPROVED','CORRECTION_REQUESTED')),
  version             int not null default 1,
  submitted_at        timestamptz,
  reviewed_by         uuid references app.users(id),
  reviewed_at         timestamptz,
  review_notes        text,
  client_ref          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (company_id, report_number),
  unique (site_id, report_date)
);
create index dsr_site_idx on app.daily_site_reports (site_id, report_date desc);
create trigger trg_dsr_updated before update on app.daily_site_reports for each row execute function app.touch_updated_at();

create table app.daily_report_versions (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references app.companies(id),
  report_id    uuid not null references app.daily_site_reports(id),
  version      int not null,
  snapshot     jsonb not null,
  submitted_by uuid not null references app.users(id),
  created_at   timestamptz not null default now(),
  unique (report_id, version)
);

-- ───────────── Site issues ─────────────
create table app.site_issues (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references app.companies(id),
  issue_number     text not null,
  project_id       uuid not null references app.projects(id),
  site_id          uuid not null references app.project_sites(id),
  title            text not null,
  category         text not null check (category in ('MATERIAL_SHORTAGE','LABOUR_SHORTAGE','EQUIPMENT','QUALITY','SAFETY','WEATHER','SITE_ACCESS','DESIGN','OTHER')),
  description      text not null,
  priority         text not null default 'MEDIUM' check (priority in ('LOW','MEDIUM','HIGH','CRITICAL')),
  required_action  text,
  status           text not null default 'OPEN' check (status in ('OPEN','UNDER_REVIEW','ACTION_REQUIRED','IN_PROGRESS','RESOLVED','CLOSED')),
  resolution_notes text,
  resolved_at      timestamptz,
  reported_by      uuid not null references app.users(id),
  client_ref       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (company_id, issue_number),
  unique (company_id, client_ref)
);
create index issues_site_idx on app.site_issues (site_id, status);
create trigger trg_issues_updated before update on app.site_issues for each row execute function app.touch_updated_at();

create table app.site_issue_events (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  issue_id   uuid not null references app.site_issues(id),
  status     text not null,
  notes      text,
  actor_id   uuid not null references app.users(id),
  created_at timestamptz not null default now()
);
create index issue_events_idx on app.site_issue_events (issue_id, created_at);
