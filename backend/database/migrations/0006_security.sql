-- ════════════════════════════════════════════════════════════════════════════
-- Structura · 0006 · Row-Level Security (defence in depth for tenant isolation)
--
-- The API runs every request inside a transaction that sets:
--   app.company_id  → tenant derived from the authenticated session (never the client)
--   app.bypass_rls  → 'on' only for SaaS-owner platform routes and system jobs
-- RLS is FORCED so even the table owner is subject to it. Connect the API with a
-- role that does NOT have BYPASSRLS (see README → "Database role").
-- ════════════════════════════════════════════════════════════════════════════
set search_path = app, public;

do $$
declare t record;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.table_schema = 'app' and c.column_name = 'company_id'
  loop
    execute format('alter table app.%I enable row level security', t.table_name);
    execute format('alter table app.%I force row level security', t.table_name);
    execute format('drop policy if exists tenant_isolation on app.%I', t.table_name);
    execute format($p$create policy tenant_isolation on app.%I using (
        current_setting('app.bypass_rls', true) = 'on'
        or company_id = nullif(current_setting('app.company_id', true), '')::uuid
      ) with check (
        current_setting('app.bypass_rls', true) = 'on'
        or company_id = nullif(current_setting('app.company_id', true), '')::uuid
      )$p$, t.table_name);
  end loop;
end $$;

-- companies: keyed by id rather than company_id
alter table app.companies enable row level security;
alter table app.companies force row level security;
create policy tenant_isolation on app.companies using (
  current_setting('app.bypass_rls', true) = 'on' or id = nullif(current_setting('app.company_id', true), '')::uuid
) with check (
  current_setting('app.bypass_rls', true) = 'on' or id = nullif(current_setting('app.company_id', true), '')::uuid
);

-- Views evaluate RLS as the querying role
alter view app.financial_transactions set (security_invoker = true);

-- Supabase: make sure the public API roles can never reach the private schema.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema app from anon';
    execute 'revoke all on all tables in schema app from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on schema app from authenticated';
    execute 'revoke all on all tables in schema app from authenticated';
  end if;
end $$;
