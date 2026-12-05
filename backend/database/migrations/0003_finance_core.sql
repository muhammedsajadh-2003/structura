-- ════════════════════════════════════════════════════════════════════════════
-- Structura · 0003 · Financial core: chart of accounts, financial accounts,
-- double-entry journal (immutable once posted), accounting periods,
-- bank reconciliation. Every money movement in the product posts here.
-- ════════════════════════════════════════════════════════════════════════════
set search_path = app, public;

create table app.chart_of_accounts (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references app.companies(id),
  code          text not null,
  name          text not null,
  type          text not null check (type in ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE')),
  system_key    text,            -- e.g. AR, AP, INVENTORY, COST_MATERIAL … (null for user accounts)
  cost_category text check (cost_category in ('MATERIAL','LABOUR','EQUIPMENT','TRANSPORT','SITE_OPERATIONS','OTHER','INDIRECT')),
  is_system     boolean not null default false,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (company_id, code),
  unique (company_id, system_key)
);

create table app.financial_accounts (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references app.companies(id),
  name              text not null,
  type              text not null check (type in ('CASH','BANK','UPI','OTHER')),
  bank_name         text,
  account_number    text,
  ifsc              text,
  upi_id            text,
  opening_balance   numeric(14,2) not null default 0,
  opening_date      date not null default current_date,
  ledger_account_id uuid not null references app.chart_of_accounts(id),
  active            boolean not null default true,
  created_by        uuid references app.users(id),
  created_at        timestamptz not null default now(),
  unique (company_id, name)
);

create table app.accounting_periods (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  name       text not null,
  start_date date not null,
  end_date   date not null,
  status     text not null default 'OPEN' check (status in ('OPEN','CLOSED')),
  closed_by  uuid references app.users(id),
  closed_at  timestamptz,
  check (end_date >= start_date),
  unique (company_id, name)
);

create table app.journal_entries (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  entry_number   text not null,
  entry_date     date not null,
  description    text not null,
  source_type    text not null,  -- SUPPLIER_INVOICE, SUPPLIER_PAYMENT, GRN, CONSUMPTION, …
  source_id      uuid,
  purpose        text not null default 'POST', -- POST | REVERSAL | ALLOCATION:<id> …
  status         text not null default 'POSTED' check (status in ('POSTED','REVERSED')),
  reversal_of_id uuid references app.journal_entries(id),
  reversed_by_id uuid references app.journal_entries(id),
  reversal_reason text,
  total          numeric(14,2) not null default 0,
  created_by     uuid references app.users(id),
  created_at     timestamptz not null default now(),
  unique (company_id, entry_number),
  -- prevents the same business event from posting twice
  unique (company_id, source_type, source_id, purpose)
);
create index je_company_date_idx on app.journal_entries (company_id, entry_date desc);

create table app.journal_entry_lines (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references app.companies(id),
  entry_id             uuid not null references app.journal_entries(id),
  entry_date           date not null,
  account_id           uuid not null references app.chart_of_accounts(id),
  debit                numeric(14,2) not null default 0 check (debit >= 0),
  credit               numeric(14,2) not null default 0 check (credit >= 0),
  project_id           uuid references app.projects(id),
  site_id              uuid references app.project_sites(id),
  cost_category        text,
  financial_account_id uuid references app.financial_accounts(id),
  party_type           text check (party_type in ('CLIENT','SUPPLIER','WORKER','SUPERVISOR','OTHER')),
  party_id             uuid,
  payment_method       text,
  reference            text,
  memo                 text,
  check ((debit = 0) <> (credit = 0))
);
create index jel_entry_idx on app.journal_entry_lines (entry_id);
create index jel_account_idx on app.journal_entry_lines (company_id, account_id, entry_date);
create index jel_project_idx on app.journal_entry_lines (company_id, project_id, entry_date) where project_id is not null;
create index jel_finacct_idx on app.journal_entry_lines (financial_account_id, entry_date) where financial_account_id is not null;
create index jel_party_idx on app.journal_entry_lines (party_type, party_id) where party_id is not null;

create table app.bank_reconciliations (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  line_id        uuid not null unique references app.journal_entry_lines(id),
  statement_date date not null,
  reconciled_by  uuid not null references app.users(id),
  created_at     timestamptz not null default now()
);

-- ───────────── Ledger integrity ─────────────
-- 1. Balanced entries (checked at commit, so lines can be inserted one by one).
create or replace function app.check_journal_balanced() returns trigger language plpgsql as $$
declare d numeric; c numeric; n int;
begin
  select coalesce(sum(debit),0), coalesce(sum(credit),0), count(*) into d, c, n
    from app.journal_entry_lines where entry_id = new.entry_id;
  if n < 2 then raise exception 'Journal entry % needs at least two lines', new.entry_id using errcode = 'P0001'; end if;
  if d <> c then raise exception 'Journal entry % is unbalanced (debit %, credit %)', new.entry_id, d, c using errcode = 'P0001'; end if;
  return null;
end $$;
create constraint trigger trg_journal_balanced after insert on app.journal_entry_lines
  deferrable initially deferred for each row execute function app.check_journal_balanced();

-- 2. Posted lines are immutable — corrections use reversal entries.
create trigger trg_jel_immutable before update or delete on app.journal_entry_lines
  for each row execute function app.forbid_mutation();

-- 3. Entries: only POSTED → REVERSED (with link to reversing entry) is allowed.
create or replace function app.protect_journal_entry() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Journal entries cannot be deleted' using errcode = 'P0001'; end if;
  if old.status = 'POSTED' and new.status = 'REVERSED' and new.reversed_by_id is not null
     and new.entry_date = old.entry_date and new.description = old.description and new.total = old.total
     and new.source_type = old.source_type and new.company_id = old.company_id then
    return new;
  end if;
  raise exception 'Posted journal entries are immutable' using errcode = 'P0001';
end $$;
create trigger trg_je_protect before update or delete on app.journal_entries
  for each row execute function app.protect_journal_entry();

-- 4. No posting into closed accounting periods.
create or replace function app.check_period_open() returns trigger language plpgsql as $$
begin
  if exists (select 1 from app.accounting_periods p where p.company_id = new.company_id and p.status = 'CLOSED'
             and new.entry_date between p.start_date and p.end_date) then
    raise exception 'Accounting period for % is closed', new.entry_date using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger trg_je_period before insert on app.journal_entries for each row execute function app.check_period_open();

-- "financial_transactions": every movement through a cash/bank/UPI account,
-- derived from the immutable ledger so the two can never disagree.
create or replace view app.financial_transactions as
select l.id, l.company_id, e.entry_number as transaction_id, l.entry_date as date, l.project_id, l.site_id,
       l.financial_account_id, fa.name as financial_account, e.source_type as transaction_type,
       (l.debit - l.credit) as amount, l.debit as inflow, l.credit as outflow,
       l.reference, l.payment_method, e.source_id as related_id, e.created_by, e.status, e.description,
       br.id is not null as reconciled
from app.journal_entry_lines l
join app.journal_entries e on e.id = l.entry_id
join app.financial_accounts fa on fa.id = l.financial_account_id
left join app.bank_reconciliations br on br.line_id = l.id;
