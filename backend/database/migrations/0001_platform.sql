-- ════════════════════════════════════════════════════════════════════════════
-- Structura · 0001 · Platform (SaaS) schema
-- All objects live in the private "app" schema, which Supabase does NOT expose
-- through PostgREST. The Node API is the only gateway to this data.
-- ════════════════════════════════════════════════════════════════════════════
create extension if not exists pgcrypto;
create schema if not exists app;
set search_path = app, public;

-- ───────────── Shared helpers ─────────────
create or replace function app.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ───────────── Companies (tenants) ─────────────
create table app.companies (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique,
  name                text not null,
  legal_name          text,
  logo_path           text,
  description         text,
  contact_person      text,
  email               text,
  phone               text,
  website             text,
  address             text,
  gstin               text,
  pan                 text,
  registration_number text,
  bank_name           text,
  bank_account_number text,
  bank_ifsc           text,
  brand_color         text,
  status              text not null default 'ACTIVE' check (status in ('ACTIVE','INACTIVE','SUSPENDED')),
  status_reason       text,
  storage_used_bytes  bigint not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create trigger trg_companies_updated before update on app.companies for each row execute function app.touch_updated_at();

-- ───────────── Users — EXACTLY three roles ─────────────
create table app.users (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid references app.companies(id),
  role              text not null check (role in ('SAAS_OWNER','COMPANY_OWNER','SITE_SUPERVISOR')),
  email             text not null,
  password_hash     text not null,
  name              text not null,
  phone             text,
  avatar_path       text,
  employee_ref      text,
  joining_date      date,
  address           text,
  emergency_contact text,
  status            text not null default 'ACTIVE' check (status in ('ACTIVE','INACTIVE')),
  mfa_enabled       boolean not null default false,
  mfa_secret        text,
  failed_logins     int not null default 0,
  locked_until      timestamptz,
  last_login_at     timestamptz,
  password_changed_at timestamptz not null default now(),
  created_by        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  constraint users_role_company check (
    (role = 'SAAS_OWNER' and company_id is null) or (role <> 'SAAS_OWNER' and company_id is not null)
  )
);
create unique index users_email_uq on app.users (lower(email)) where deleted_at is null;
create index users_company_idx on app.users (company_id, role);
create trigger trg_users_updated before update on app.users for each row execute function app.touch_updated_at();

create table app.sessions (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references app.users(id),
  token_hash         text not null unique,
  ip                 text,
  user_agent         text,
  support_company_id uuid references app.companies(id),
  support_grant_id   uuid,
  created_at         timestamptz not null default now(),
  last_seen_at       timestamptz not null default now(),
  expires_at         timestamptz not null,
  revoked_at         timestamptz
);
create index sessions_user_idx on app.sessions (user_id) where revoked_at is null;

create table app.password_resets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app.users(id),
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_by  uuid,
  created_at  timestamptz not null default now()
);

-- ───────────── Company settings & document numbering ─────────────
create table app.company_settings (
  company_id uuid primary key references app.companies(id),
  settings   jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table app.company_counters (
  company_id uuid not null references app.companies(id),
  key        text not null,
  value      bigint not null default 0,
  primary key (company_id, key)
);

-- ───────────── Subscription plans & entitlements ─────────────
create table app.subscription_plans (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  code            text not null unique,
  description     text,
  monthly_price   numeric(14,2) not null default 0 check (monthly_price >= 0),
  quarterly_price numeric(14,2) check (quarterly_price >= 0),
  annual_price    numeric(14,2) not null default 0 check (annual_price >= 0),
  currency        text not null default 'INR',
  trial_days      int not null default 14 check (trial_days between 0 and 90),
  status          text not null default 'DRAFT' check (status in ('DRAFT','PUBLISHED','ARCHIVED','INACTIVE')),
  display_order   int not null default 0,
  limits          jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger trg_plans_updated before update on app.subscription_plans for each row execute function app.touch_updated_at();

create table app.plan_features (
  plan_id     uuid not null references app.subscription_plans(id) on delete cascade,
  feature_key text not null,
  primary key (plan_id, feature_key)
);

-- One live subscription row per company; full history lives in subscription_events.
create table app.subscriptions (
  id                      uuid primary key default gen_random_uuid(),
  company_id              uuid not null unique references app.companies(id),
  plan_id                 uuid not null references app.subscription_plans(id),
  status                  text not null check (status in ('TRIAL','ACTIVE','PAST_DUE','EXPIRED','CANCELLED')),
  billing_cycle           text not null default 'MONTHLY' check (billing_cycle in ('MONTHLY','QUARTERLY','ANNUAL')),
  trial_ends_at           timestamptz,
  current_period_start    timestamptz not null default now(),
  current_period_end      timestamptz not null,
  cancel_at_period_end    boolean not null default false,
  cancelled_at            timestamptz,
  scheduled_plan_id       uuid references app.subscription_plans(id),
  scheduled_billing_cycle text check (scheduled_billing_cycle in ('MONTHLY','QUARTERLY','ANNUAL')),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create trigger trg_subs_updated before update on app.subscriptions for each row execute function app.touch_updated_at();

create table app.subscription_events (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references app.companies(id),
  subscription_id uuid not null references app.subscriptions(id),
  type            text not null, -- CREATED, ACTIVATED, RENEWED, UPGRADED, DOWNGRADE_SCHEDULED, DOWNGRADED, CANCELLED, REACTIVATED, EXPIRED, TRIAL_EXTENDED, EXPIRY_EXTENDED, PLAN_CHANGED_BY_ADMIN, PAYMENT_FAILED
  from_plan_id    uuid references app.subscription_plans(id),
  to_plan_id      uuid references app.subscription_plans(id),
  details         jsonb not null default '{}'::jsonb,
  actor_id        uuid references app.users(id),
  created_at      timestamptz not null default now()
);
create index sub_events_company_idx on app.subscription_events (company_id, created_at desc);

create table app.subscription_payments (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references app.companies(id),
  subscription_id  uuid not null references app.subscriptions(id),
  plan_id          uuid not null references app.subscription_plans(id),
  billing_cycle    text not null check (billing_cycle in ('MONTHLY','QUARTERLY','ANNUAL')),
  purpose          text not null check (purpose in ('NEW','RENEWAL','UPGRADE','REACTIVATION')),
  payment_ref      text not null unique,
  gateway          text not null default 'DUMMY',
  gateway_txn_id   text unique,
  gross_amount     numeric(14,2) not null check (gross_amount >= 0),
  proration_credit numeric(14,2) not null default 0 check (proration_credit >= 0),
  amount           numeric(14,2) not null check (amount >= 0),
  currency         text not null default 'INR',
  status           text not null default 'PENDING' check (status in ('PENDING','SUCCESS','FAILED','REFUNDED','PARTIALLY_REFUNDED')),
  failure_reason   text,
  period_start     timestamptz,
  period_end       timestamptz,
  paid_at          timestamptz,
  refunded_amount  numeric(14,2) not null default 0,
  refund_reason    text,
  refunded_at      timestamptz,
  reconciled_at    timestamptz,
  created_by       uuid references app.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index sub_payments_company_idx on app.subscription_payments (company_id, created_at desc);
create index sub_payments_status_idx on app.subscription_payments (status, created_at desc);
create trigger trg_subpay_updated before update on app.subscription_payments for each row execute function app.touch_updated_at();

-- Webhook idempotency: an event id is processed at most once.
create table app.payment_webhook_events (
  id           uuid primary key default gen_random_uuid(),
  event_id     text not null unique,
  event_type   text not null,
  payload      jsonb not null,
  processed_at timestamptz,
  result       text,
  created_at   timestamptz not null default now()
);

create table app.platform_invoices (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  payment_id     uuid not null references app.subscription_payments(id),
  type           text not null default 'INVOICE' check (type in ('INVOICE','CREDIT_NOTE')),
  invoice_number text not null unique,
  amount         numeric(14,2) not null,
  tax_amount     numeric(14,2) not null default 0,
  total          numeric(14,2) not null,
  issued_at      timestamptz not null default now()
);
create index platform_invoices_company_idx on app.platform_invoices (company_id);

-- ───────────── Support ─────────────
create table app.support_tickets (
  id            uuid primary key default gen_random_uuid(),
  ticket_number text not null unique,
  company_id    uuid not null references app.companies(id),
  created_by    uuid not null references app.users(id),
  subject       text not null,
  description   text not null,
  priority      text not null default 'MEDIUM' check (priority in ('LOW','MEDIUM','HIGH','CRITICAL')),
  status        text not null default 'OPEN' check (status in ('OPEN','IN_PROGRESS','WAITING_FOR_RESPONSE','RESOLVED','CLOSED')),
  first_response_at timestamptz,
  resolved_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index tickets_company_idx on app.support_tickets (company_id, created_at desc);
create trigger trg_tickets_updated before update on app.support_tickets for each row execute function app.touch_updated_at();

create table app.support_ticket_messages (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references app.support_tickets(id),
  company_id  uuid not null references app.companies(id),
  author_id   uuid not null references app.users(id),
  author_role text not null,
  message     text not null,
  created_at  timestamptz not null default now()
);
create index ticket_msgs_idx on app.support_ticket_messages (ticket_id, created_at);

create table app.support_access_grants (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references app.companies(id),
  granted_by  uuid not null references app.users(id),
  reason      text not null,
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  revoked_by  uuid references app.users(id),
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index support_grants_company_idx on app.support_access_grants (company_id);

create table app.platform_announcements (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  body       text not null,
  level      text not null default 'INFO' check (level in ('INFO','WARNING','CRITICAL')),
  active     boolean not null default true,
  created_by uuid references app.users(id),
  created_at timestamptz not null default now()
);

create table app.system_settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid references app.users(id),
  updated_at timestamptz not null default now()
);

-- ───────────── Audit log (append-only) ─────────────
create table app.audit_logs (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid references app.companies(id),
  actor_id       uuid references app.users(id),
  actor_role     text,
  action         text not null,
  entity         text not null,
  entity_id      text,
  project_id     uuid,
  site_id        uuid,
  details        jsonb not null default '{}'::jsonb,
  ip             text,
  support_access boolean not null default false,
  created_at     timestamptz not null default now()
);
create index audit_company_idx on app.audit_logs (company_id, created_at desc);
create index audit_entity_idx on app.audit_logs (entity, entity_id);
create index audit_project_idx on app.audit_logs (project_id, created_at desc) where project_id is not null;

create or replace function app.forbid_mutation() returns trigger language plpgsql as $$
begin raise exception 'Table % is append-only', tg_table_name using errcode = 'P0001'; end $$;
-- Audit rows can never be edited; deletion is only possible for the retention job (app.audit_purge = 'on').
create or replace function app.protect_audit_log() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('app.audit_purge', true), '') = 'on' then return old; end if;
  raise exception 'audit_logs is append-only' using errcode = 'P0001';
end $$;
create trigger trg_audit_immutable before update or delete on app.audit_logs for each row execute function app.protect_audit_log();

-- Generic idempotency store (offline sync, retries)
create table app.idempotency_keys (
  company_id  uuid not null references app.companies(id),
  key         text not null,
  user_id     uuid not null references app.users(id),
  route       text not null,
  response    jsonb,
  status_code int,
  created_at  timestamptz not null default now(),
  primary key (company_id, key)
);

-- Platform-wide human-readable number sequences
create sequence if not exists app.seq_company;
create sequence if not exists app.seq_ticket;
create sequence if not exists app.seq_platform_invoice;
create sequence if not exists app.seq_payment;
