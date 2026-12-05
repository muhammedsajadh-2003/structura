-- ════════════════════════════════════════════════════════════════════════════
-- Structura · 0004 · Materials, inventory ledger, material requests/dispatch,
-- consumption, suppliers, quotations, purchase orders, GRN, supplier invoices.
-- Stock only changes through inventory_transactions (ledger) — stock_balances is
-- a cache maintained in the same DB transaction and guarded by a trigger.
-- ════════════════════════════════════════════════════════════════════════════
set search_path = app, public;

create table app.material_categories (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  name       text not null,
  unique (company_id, name)
);

create table app.suppliers (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references app.companies(id),
  code               text not null,
  name               text not null,
  contact_person     text,
  phone              text,
  email              text,
  address            text,
  gstin              text,
  bank_name          text,
  bank_account_number text,
  bank_ifsc          text,
  payment_terms_days int not null default 30,
  category           text,
  active             boolean not null default true,
  created_by         uuid references app.users(id),
  updated_by         uuid references app.users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,
  unique (company_id, code)
);
create trigger trg_suppliers_updated before update on app.suppliers for each row execute function app.touch_updated_at();

create table app.materials (
  id                    uuid primary key default gen_random_uuid(),
  company_id            uuid not null references app.companies(id),
  code                  text not null,
  name                  text not null,
  category              text not null,
  description           text,
  unit                  text not null,
  standard_rate         numeric(14,2) not null default 0,
  preferred_supplier_id uuid references app.suppliers(id),
  min_stock             numeric(14,3) not null default 0,
  reorder_qty           numeric(14,3) not null default 0,
  gst_rate              numeric(5,2) not null default 18,
  hsn_code              text,
  specifications        text,
  active                boolean not null default true,
  created_by            uuid references app.users(id),
  updated_by            uuid references app.users(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  deleted_at            timestamptz,
  unique (company_id, code)
);
create trigger trg_materials_updated before update on app.materials for each row execute function app.touch_updated_at();
alter table app.boq_items add constraint boq_items_material_fk foreign key (material_id) references app.materials(id);

create table app.warehouses (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies(id),
  name       text not null,
  type       text not null check (type in ('COMPANY','PROJECT','SITE','TRANSIT')),
  project_id uuid references app.projects(id),
  site_id    uuid references app.project_sites(id),
  address    text,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);
create unique index warehouses_site_uq on app.warehouses (site_id) where type = 'SITE';
create unique index warehouses_transit_uq on app.warehouses (company_id) where type = 'TRANSIT';

create table app.stock_balances (
  company_id   uuid not null references app.companies(id),
  warehouse_id uuid not null references app.warehouses(id),
  material_id  uuid not null references app.materials(id),
  quantity     numeric(14,3) not null default 0,
  value        numeric(16,4) not null default 0,
  last_txn_at  timestamptz,
  last_received_at timestamptz,
  primary key (warehouse_id, material_id)
);
create index stock_bal_company_idx on app.stock_balances (company_id, material_id);

create table app.inventory_transactions (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references app.companies(id),
  txn_number      text not null,
  material_id     uuid not null references app.materials(id),
  warehouse_id    uuid not null references app.warehouses(id),
  project_id      uuid references app.projects(id),
  site_id         uuid references app.project_sites(id),
  txn_type        text not null check (txn_type in ('OPENING','PURCHASE_RECEIPT','TRANSFER_OUT','TRANSFER_IN','CONSUMPTION','RETURN','DAMAGE','WASTAGE','ADJUSTMENT_IN','ADJUSTMENT_OUT')),
  qty_in          numeric(14,3) not null default 0 check (qty_in >= 0),
  qty_out         numeric(14,3) not null default 0 check (qty_out >= 0),
  unit_cost       numeric(16,4) not null default 0,
  value           numeric(16,4) not null default 0,
  balance_qty     numeric(14,3) not null,
  reference_type  text,
  reference_id    uuid,
  txn_date        date not null default current_date,
  notes           text,
  approval_status text not null default 'POSTED' check (approval_status in ('POSTED')),
  created_by      uuid references app.users(id),
  created_at      timestamptz not null default now(),
  check ((qty_in = 0) <> (qty_out = 0)),
  unique (company_id, txn_number)
);
create index inv_txn_material_idx on app.inventory_transactions (company_id, material_id, txn_date desc);
create index inv_txn_wh_idx on app.inventory_transactions (warehouse_id, material_id, created_at);
create index inv_txn_ref_idx on app.inventory_transactions (reference_type, reference_id);
create trigger trg_inv_txn_immutable before update or delete on app.inventory_transactions for each row execute function app.forbid_mutation();

-- stock_balances may only change when the matching ledger row is written in the
-- same transaction (the service sets app.inventory_posting = 'on' while posting).
create or replace function app.guard_stock_balance() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.inventory_posting', true), '') <> 'on' then
    raise exception 'Stock balances can only change through inventory transactions' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
create trigger trg_stock_guard before insert or update or delete on app.stock_balances for each row execute function app.guard_stock_balance();

-- ───────────── Stock adjustments & verification ─────────────
create table app.stock_adjustments (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references app.companies(id),
  number       text not null,
  warehouse_id uuid not null references app.warehouses(id),
  material_id  uuid not null references app.materials(id),
  type         text not null check (type in ('ADJUSTMENT_IN','ADJUSTMENT_OUT','DAMAGE','WASTAGE','RETURN')),
  quantity     numeric(14,3) not null check (quantity > 0),
  unit_cost    numeric(16,4) not null default 0,
  reason       text not null,
  adj_date     date not null,
  verification_id uuid,
  created_by   uuid references app.users(id),
  created_at   timestamptz not null default now(),
  unique (company_id, number)
);

create table app.stock_verifications (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references app.companies(id),
  number       text not null,
  warehouse_id uuid not null references app.warehouses(id),
  verified_on  date not null default current_date,
  notes        text,
  created_by   uuid references app.users(id),
  created_at   timestamptz not null default now(),
  unique (company_id, number)
);
create table app.stock_verification_lines (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references app.companies(id),
  verification_id uuid not null references app.stock_verifications(id),
  material_id     uuid not null references app.materials(id),
  system_qty      numeric(14,3) not null,
  physical_qty    numeric(14,3) not null,
  difference      numeric(14,3) not null
);

-- ───────────── Material requests → dispatch → site receipt ─────────────
create table app.material_requests (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  request_number text not null,
  project_id     uuid not null references app.projects(id),
  site_id        uuid not null references app.project_sites(id),
  requested_by   uuid not null references app.users(id),
  request_date   date not null default current_date,
  required_date  date,
  priority       text not null default 'MEDIUM' check (priority in ('LOW','MEDIUM','HIGH','CRITICAL')),
  work_category  text,
  reason         text,
  notes          text,
  status         text not null default 'DRAFT' check (status in ('DRAFT','SUBMITTED','UNDER_REVIEW','MODIFICATION_REQUESTED','PARTIALLY_APPROVED','APPROVED','REJECTED','PROCESSING','DISPATCHED','PARTIALLY_RECEIVED','RECEIVED','CLOSED')),
  review_notes   text,
  reviewed_by    uuid references app.users(id),
  reviewed_at    timestamptz,
  client_ref     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (company_id, request_number),
  unique (company_id, client_ref)
);
create index mr_site_idx on app.material_requests (site_id, status);
create trigger trg_mr_updated before update on app.material_requests for each row execute function app.touch_updated_at();

create table app.material_request_items (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  request_id     uuid not null references app.material_requests(id),
  material_id    uuid not null references app.materials(id),
  requested_qty  numeric(14,3) not null check (requested_qty > 0),
  approved_qty   numeric(14,3) not null default 0 check (approved_qty >= 0),
  dispatched_qty numeric(14,3) not null default 0,
  received_qty   numeric(14,3) not null default 0,
  ordered_qty    numeric(14,3) not null default 0,
  notes          text,
  unique (request_id, material_id)
);

create table app.material_dispatches (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references app.companies(id),
  dispatch_number   text not null,
  request_id        uuid references app.material_requests(id),
  from_warehouse_id uuid not null references app.warehouses(id),
  to_warehouse_id   uuid not null references app.warehouses(id),
  project_id        uuid not null references app.projects(id),
  site_id           uuid not null references app.project_sites(id),
  status            text not null default 'DISPATCHED' check (status in ('DISPATCHED','PARTIALLY_RECEIVED','RECEIVED')),
  vehicle           text,
  notes             text,
  dispatched_by     uuid not null references app.users(id),
  dispatched_at     timestamptz not null default now(),
  received_by       uuid references app.users(id),
  received_at       timestamptz,
  remarks           text,
  unique (company_id, dispatch_number)
);
create index dispatch_site_idx on app.material_dispatches (site_id, status);

-- material_receipts: per-item receipt confirmation of a dispatch
create table app.material_dispatch_items (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references app.companies(id),
  dispatch_id     uuid not null references app.material_dispatches(id),
  request_item_id uuid references app.material_request_items(id),
  material_id     uuid not null references app.materials(id),
  quantity        numeric(14,3) not null check (quantity > 0),
  unit_cost       numeric(16,4) not null default 0,
  received_qty    numeric(14,3) not null default 0,
  damaged_qty     numeric(14,3) not null default 0,
  short_qty       numeric(14,3) not null default 0,
  confirmed       boolean not null default false
);

create table app.material_consumption (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references app.companies(id),
  consumption_number text not null,
  project_id         uuid not null references app.projects(id),
  site_id            uuid not null references app.project_sites(id),
  warehouse_id       uuid not null references app.warehouses(id),
  consumption_date   date not null,
  task_id            uuid references app.project_tasks(id),
  stage_id           uuid references app.project_phases(id),
  work_category      text,
  remarks            text,
  total_value        numeric(16,4) not null default 0,
  recorded_by        uuid not null references app.users(id),
  client_ref         text,
  created_at         timestamptz not null default now(),
  unique (company_id, consumption_number),
  unique (company_id, client_ref)
);
create index consumption_site_idx on app.material_consumption (site_id, consumption_date desc);

create table app.material_consumption_items (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references app.companies(id),
  consumption_id uuid not null references app.material_consumption(id),
  material_id    uuid not null references app.materials(id),
  quantity       numeric(14,3) not null check (quantity > 0),
  wastage        numeric(14,3) not null default 0 check (wastage >= 0),
  unit_cost      numeric(16,4) not null default 0,
  value          numeric(16,4) not null default 0
);
create index consumption_items_material_idx on app.material_consumption_items (material_id);

-- ───────────── Procurement ─────────────
create table app.supplier_quotations (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references app.companies(id),
  quotation_number text not null,
  supplier_id      uuid not null references app.suppliers(id),
  project_id       uuid references app.projects(id),
  reference        text,
  quote_date       date not null,
  valid_until      date,
  transport_cost   numeric(14,2) not null default 0,
  delivery_days    int,
  subtotal         numeric(14,2) not null default 0,
  discount_total   numeric(14,2) not null default 0,
  tax_total        numeric(14,2) not null default 0,
  total            numeric(14,2) not null default 0,
  status           text not null default 'RECEIVED' check (status in ('RECEIVED','SELECTED','REJECTED')),
  notes            text,
  created_by       uuid references app.users(id),
  created_at       timestamptz not null default now(),
  unique (company_id, quotation_number)
);
create table app.supplier_quotation_items (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references app.companies(id),
  quotation_id uuid not null references app.supplier_quotations(id),
  material_id  uuid not null references app.materials(id),
  quantity     numeric(14,3) not null,
  unit_rate    numeric(14,2) not null,
  discount_pct numeric(5,2) not null default 0,
  gst_pct      numeric(5,2) not null default 0,
  amount       numeric(14,2) not null,
  tax_amount   numeric(14,2) not null,
  total        numeric(14,2) not null
);

create table app.purchase_orders (
  id                    uuid primary key default gen_random_uuid(),
  company_id            uuid not null references app.companies(id),
  po_number             text not null,
  supplier_id           uuid not null references app.suppliers(id),
  project_id            uuid references app.projects(id),
  site_id               uuid references app.project_sites(id),
  delivery_warehouse_id uuid not null references app.warehouses(id),
  quotation_id          uuid references app.supplier_quotations(id),
  material_request_id   uuid references app.material_requests(id),
  order_date            date not null,
  expected_delivery     date,
  transport_cost        numeric(14,2) not null default 0,
  subtotal              numeric(14,2) not null default 0,
  discount_total        numeric(14,2) not null default 0,
  tax_total             numeric(14,2) not null default 0,
  total                 numeric(14,2) not null default 0,
  status                text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','ISSUED','PARTIALLY_RECEIVED','RECEIVED','CLOSED','CANCELLED')),
  terms                 text,
  notes                 text,
  approved_by           uuid references app.users(id),
  approved_at           timestamptz,
  issued_at             timestamptz,
  created_by            uuid references app.users(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (company_id, po_number)
);
create index po_status_idx on app.purchase_orders (company_id, status);
create trigger trg_po_updated before update on app.purchase_orders for each row execute function app.touch_updated_at();

create table app.purchase_order_items (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references app.companies(id),
  po_id        uuid not null references app.purchase_orders(id),
  material_id  uuid not null references app.materials(id),
  quantity     numeric(14,3) not null check (quantity > 0),
  unit_rate    numeric(14,2) not null,
  discount_pct numeric(5,2) not null default 0,
  gst_pct      numeric(5,2) not null default 0,
  net_rate     numeric(16,4) not null,          -- unit cost after discount, before GST (inventory valuation)
  amount       numeric(14,2) not null,          -- after discount, before tax
  tax_amount   numeric(14,2) not null,
  total        numeric(14,2) not null,
  received_qty numeric(14,3) not null default 0,
  accepted_qty numeric(14,3) not null default 0
);

create table app.goods_received_notes (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references app.companies(id),
  grn_number   text not null,
  po_id        uuid not null references app.purchase_orders(id),
  supplier_id  uuid not null references app.suppliers(id),
  warehouse_id uuid not null references app.warehouses(id),
  received_date date not null,
  accepted_value numeric(14,2) not null default 0,
  remarks      text,
  received_by  uuid not null references app.users(id),
  client_ref   text,
  created_at   timestamptz not null default now(),
  unique (company_id, grn_number),
  unique (company_id, client_ref)
);
create table app.grn_items (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references app.companies(id),
  grn_id          uuid not null references app.goods_received_notes(id),
  po_item_id      uuid not null references app.purchase_order_items(id),
  material_id     uuid not null references app.materials(id),
  received_qty    numeric(14,3) not null check (received_qty >= 0),
  accepted_qty    numeric(14,3) not null check (accepted_qty >= 0),
  damaged_qty     numeric(14,3) not null default 0,
  short_qty       numeric(14,3) not null default 0,
  unit_cost       numeric(16,4) not null,
  value           numeric(14,2) not null,
  quality_remarks text,
  check (accepted_qty + damaged_qty <= received_qty)
);

create table app.supplier_invoices (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references app.companies(id),
  internal_number text not null,
  supplier_id     uuid not null references app.suppliers(id),
  invoice_number  text not null,
  invoice_date    date not null,
  due_date        date,
  po_id           uuid references app.purchase_orders(id),
  project_id      uuid references app.projects(id),
  site_id         uuid references app.project_sites(id),
  cost_category   text not null default 'MATERIAL',
  subtotal        numeric(14,2) not null check (subtotal >= 0),
  tax_amount      numeric(14,2) not null default 0,
  total           numeric(14,2) not null,
  paid_amount     numeric(14,2) not null default 0,
  grni_cleared    numeric(14,2) not null default 0,  -- portion matched against goods-received accrual
  status          text not null default 'UNPAID' check (status in ('UNPAID','PARTIALLY_PAID','PAID','CANCELLED')),
  notes           text,
  journal_entry_id uuid references app.journal_entries(id),
  created_by      uuid references app.users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (company_id, internal_number),
  unique (company_id, supplier_id, invoice_number),
  check (paid_amount <= total)
);
create index sinv_supplier_idx on app.supplier_invoices (supplier_id, status);
create trigger trg_sinv_updated before update on app.supplier_invoices for each row execute function app.touch_updated_at();

create table app.supplier_payments (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references app.companies(id),
  payment_number       text not null,
  supplier_id          uuid not null references app.suppliers(id),
  supplier_invoice_id  uuid not null references app.supplier_invoices(id),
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
  unique (company_id, payment_number)
);
create index spay_invoice_idx on app.supplier_payments (supplier_invoice_id);
