# Structura — Construction Management & Financial Control SaaS

Multi-tenant SaaS for construction companies: projects, sites, BOQ, budgets, materials and inventory, procurement, labour and payroll, expenses, billing, a double-entry ledger, project costing and reports. A mobile-first app for site supervisors is included.

**Stack:** React 18 + Vite + Tailwind (`frontend/`) · Node.js + Express + TypeScript (`backend/`) · Supabase PostgreSQL (database + Row-Level Security, Storage for files)

**Deploying?** See **[DEPLOYMENT.md](DEPLOYMENT.md)**: GitHub → Render (backend) → Vercel (frontend), step by step.

---

## Folder structure

```
structura/
├── backend/                     Node.js API (deployed to Render)
│   ├── src/
│   │   ├── config/              environment settings
│   │   ├── core/                http wrapper, auth & sessions, crypto, SQL helpers, storage, uploads
│   │   ├── db/                  connection pool, migrate, seed, load-demo
│   │   ├── modules/             routes: auth · platform (admin) · company · supervisor · shared
│   │   ├── services/            business logic: ledger, inventory, procurement, labour, finance, costing, subscription…
│   │   ├── shared/              validation schemas & constants
│   │   ├── app.ts · routes.ts · server.ts · jobs.ts
│   ├── database/
│   │   ├── migrations/          0001 platform … 0006 security (RLS), plain PostgreSQL SQL
│   │   └── demo/demo-data.sql   ready-made demo data (npm run db:demo)
│   ├── tests/                   security + business-rule test suites (vitest)
│   ├── .env.example             every setting, explained
│   └── package.json
├── frontend/                    React website (deployed to Vercel)
│   ├── src/
│   │   ├── components/          ui primitives, DataTable, forms, uploads, charts, layout shell
│   │   ├── pages/               auth · admin · company · supervisor · shared
│   │   ├── hooks/ · lib/        data hooks, api client, auth, theme, offline queue, formatting
│   │   └── styles/globals.css   dark/light design tokens
│   ├── vercel.json              /api forwarding to Render + page routing
│   └── package.json
├── DEPLOYMENT.md
├── README.md
└── package.json                 convenience scripts for running both locally
```

`backend/` and `frontend/` are fully independent: each has its own `package.json` and `package-lock.json` and builds on its own.

## Run locally

1. Install Node.js 22.12+.
2. Open `backend/.env` (copy `backend/.env.example` if it is missing). Paste your Supabase pooler URLs from **Supabase → Connect** exactly as given, keeping `[YOUR-PASSWORD]`, and put your database password in `DB_PASSWORD="…"` (keep the quotes).
3. From the `structura` folder:
   ```bash
   npm run install:all     # installs backend and frontend
   npm run db:demo         # creates the tables and loads the demo data (replaces all data)
   ```
   `db:demo` loads a ready-made snapshot in a few large batches, so it takes seconds even with a distant database. (`npm run db:seed --prefix backend` builds the same data query by query; that is slow over long distances.)
4. Start it in two terminals:
   ```bash
   npm run dev:backend     # http://localhost:4000
   npm run dev:frontend    # http://localhost:5173 (forwards /api to the backend)
   ```
5. Open **http://localhost:5173** and log in as `owner@skyline.demo` / `Demo@1234`.

On start the backend prints a warning that role `postgres` has BYPASSRLS. That is expected for the demo, and the app works normally.

### Using Neon instead of Supabase (optional)
1. **Create a project** at console.neon.tech (choose a region near your users, e.g. *AWS Asia Pacific (Singapore)* for India). Neon creates a database `neondb` and an owner role `neondb_owner`.
2. **Copy two connection strings** from *Dashboard → Connect*:
   - **Direct** (connection pooling toggle **off**) → put in `MIGRATION_DATABASE_URL` (role `neondb_owner`).
   - **Pooled** (toggle **on**, host contains `-pooler`) → you will use it for `DATABASE_URL` in step 4.
3. **Create the tables:**
   ```bash
   npm run db:migrate --prefix backend
   ```
4. **Create the restricted application role.** Neon's owner role has elevated privileges and may be able to bypass Row-Level Security, so the API must use its own role created with `NOBYPASSRLS` (the API checks this at startup). Open the Neon *SQL Editor* (database `neondb`) and run:
   ```sql
   create role structura_app login password '<long-random-password>' nobypassrls;
   grant usage on schema app to structura_app;
   grant select, insert, update, delete on all tables in schema app to structura_app;
   grant usage, select, update on all sequences in schema app to structura_app;
   grant execute on all functions in schema app to structura_app;
   alter default privileges in schema app grant select, insert, update, delete on tables to structura_app;
   alter default privileges in schema app grant usage, select, update on sequences to structura_app;
   alter default privileges in schema app grant execute on functions to structura_app;
   ```
   Neon requires a strong password for roles created in SQL (use 16+ random characters). Then set
   `DATABASE_URL` to the **pooled** string with `structura_app` and that password:
   ```
   DATABASE_URL=postgresql://structura_app:<password>@ep-xxxx-pooler.<region>.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```
5. **Seed** plans, the SaaS owner and (optionally) demo tenants:
   ```bash
   npm run db:seed --prefix backend
   ```
6. On start the API prints the database it connected to and **warns if the role can bypass RLS** — you should see `Database: neon … role "structura_app"` with no warning.

What the API does for Neon automatically: verified TLS for `*.neon.tech`, `channel_binding=require` (SCRAM-SHA-256-PLUS), no unsupported startup parameters on the PgBouncer pooled endpoint (the tenant context and `search_path` are set inside each transaction), and transparent reconnects when Neon suspends an idle compute.

The same restricted-role SQL works on Supabase for a production setup (run it in the Supabase SQL Editor, then use that role in `DATABASE_URL`).

## Roles

There are exactly three roles.

| Role | Scope | Home |
|---|---|---|
| `SAAS_OWNER` | Platform: companies, plans, subscriptions, billing, support, announcements, audit, settings. Never sees tenant data unless a company grants time-limited **read-only** support access. | `/admin` |
| `COMPANY_OWNER` | Everything inside their own company. | `/app` |
| `SITE_SUPERVISOR` | Only their assigned sites. They never see contract values, profit, bank balances or supplier rates. | `/site` |

## Demo accounts

| Login | Password | What it shows |
|---|---|---|
| `owner@structura.app` | `Structura@2026` | SaaS owner console |
| `owner@skyline.demo` | `Demo@1234` | Company owner: Professional plan, rich data, custom logo |
| `ravi@skyline.demo`, `priya@skyline.demo` | `Demo@1234` | Site supervisors |
| `owner@apex.demo` / `sup@apex.demo` | `Demo@1234` | Starter plan on trial (shows feature locks) |

More tenants cover each subscription state: urbannest, coastal, buildright (suspended), sunrise (expired), pinnacle (past due) and heritage (trial).

## Architecture highlights

### Tenant isolation
- Every tenant table has `company_id` with **FORCE ROW LEVEL SECURITY** (standard PostgreSQL — works the same on Neon). The policy compares it with `current_setting('app.company_id')`.
- The API opens one transaction per request (`withTx`) and sets the tenant from the authenticated session. Tenant IDs from the client are never trusted.
- Supervisor site scope is enforced again in services through `assertSite`.

### Authentication and sessions
- Sessions are opaque and revocable. Only a hash of the token is stored.
- The token travels in an httpOnly `sid` cookie. Bearer tokens are also accepted, for mobile clients and tests.
- CSRF uses the double-submit pattern.
- Also included: TOTP MFA with an AES-GCM encrypted secret, login lockout, rate limits, password reset and session management.

### Ledger as the single source of truth
- Every financial event posts a **balanced double-entry journal**. A deferred constraint trigger enforces the balance.
- Posted entries are immutable. Corrections are made with reversal entries, and closed accounting periods block posting.
- Project revenue, cost, profit, payables and receivables are all read from the ledger.

### No double counting
| Event | Journal entry |
|---|---|
| Materials received (GRN) | Dr Inventory / Cr Goods-received-not-invoiced |
| Supplier invoice | Clears GRNI |
| Material consumed on site | Dr Material Cost / Cr Inventory — this is the only point where material becomes project cost |
| Payroll | Dr Labour Cost, split by project and site from attendance |
| Customer invoice | Dr Accounts Receivable / Cr Revenue + GST Output |
| Customer receipt | Clears Accounts Receivable, or is held as Customer Advance |

### Inventory
- An immutable movement ledger with weighted-average cost.
- Stock values are kept in whole paise, so the stock valuation reconciles **exactly** with the Inventory GL account.
- Every site gets its own warehouse. Dispatches pass through a transit warehouse until the supervisor confirms received, damaged and short quantities.

### Costing
For each project:
- **Budget** — the approved budget, falling back to the BOQ, then to the estimate.
- **Committed** — open purchase orders.
- **Actual** — from the ledger.
- **Forecast** = actual + max(remaining budget, committed), or a manual cost-to-complete figure.

These feed the variance, margin, ₹/sq ft and threshold alerts.

### Subscriptions
- Plans, features and limits are stored in the database; nothing is hard-coded.
- A lapsed subscription blocks writes with **402**, and a suspended company with **423**. Data stays readable.
- Upgrades are prorated. Downgrades are scheduled for the end of the period and never delete data.

### Payments
- The gateway is a **dummy, with no real gateway integrated**. Checkout creates a pending payment, and the test-payment screen chooses success or failure.
- The outcome is delivered as an **HMAC-signed webhook** and processed idempotently. Swapping in a real gateway only replaces the checkout redirect and the webhook signature check.

### Company branding
- The company name and logo appear in the app shell for the company owner and their supervisors.
- **Logos must be PNG files with a transparent background.** This is checked in the browser and enforced again on the server, which decodes the PNG and verifies its alpha channel.

### Offline support for supervisors
- Submissions made while offline are queued on the device with an idempotency key and synced automatically when the connection returns. The server re-validates everything.
- Long forms (daily report, progress, expenses, requests) autosave drafts locally.

### UI
- Dark and light themes built from CSS variable tokens.
- Smooth scrolling (Lenis), reveal-on-scroll and hover effects.
- A ⌘K command palette and a collapsible sidebar.
- Chart colours are a colour-blind-validated palette for each theme.

## Tests

```bash
# needs a disposable Postgres database; it is dropped and re-created for every run
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/structura_test npm test --prefix backend
# or a Neon branch made for testing (never your main branch):
# TEST_DATABASE_URL='postgresql://…-pooler.<region>.aws.neon.tech/neondb?sslmode=require' npm test
```

There are 56 tests.
- **Mandatory security tests:** cross-tenant access, supervisor site scope, role escalation, IDOR, RLS without app filters, suspended and lapsed writes, CSRF, lockout, support-access expiry and revocation, and audit immutability.
- **Business rules:** no double counting, the inventory-to-GL reconciliation, idempotency, payroll snapshots, the BOQ engine, approval workflows, plan limits and features, webhook signature checks, scheduled downgrades, separation of SaaS revenue from construction revenue, the transparent-logo rule, and project closure checks.

## Not included (by request)
- Notifications (email, SMS, push)
- Real payment gateways — the dummy gateway stands in for them
