import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, login, today } from './helpers';
import { pool, withTx } from '../src/db/pool';

/**
 * Mandatory security tests (spec §42) — run against the HTTP API with real sessions.
 */
let admin: string, sky: string, apex: string, ravi: string, priya: string, apexSup: string;
let skyProject: any, apexProject: any, towerA: any, towerB: any, mcpSite: any, apexSite: any;

beforeAll(async () => {
  [admin, sky, apex, ravi, priya, apexSup] = await Promise.all([
    login('owner@structura.app', 'Structura@2026'), login('owner@skyline.demo'), login('owner@apex.demo'),
    login('ravi@skyline.demo'), login('priya@skyline.demo'), login('sup@apex.demo'),
  ]);
  skyProject = (await as(sky).get('/api/company/projects')).body.data.items.find((p: any) => p.code === 'PRJ-0001');
  apexProject = (await as(apex).get('/api/company/projects')).body.data.items[0];
  const skySites = (await as(sky).get('/api/company/sites?all=1')).body.data.items;
  towerA = skySites.find((s: any) => s.name.includes('Tower A'));
  towerB = skySites.find((s: any) => s.name.includes('Tower B'));
  mcpSite = skySites.find((s: any) => s.name.includes('MCP'));
  apexSite = (await as(apex).get('/api/company/sites?all=1')).body.data.items[0];
});
afterAll(async () => { await pool.end(); });

describe('1. Company A cannot access Company B data', () => {
  it('lists only its own projects', async () => {
    const r = await as(apex).get('/api/company/projects');
    expect(r.status).toBe(200);
    expect(r.body.data.items.every((p: any) => p.companyId === apexProject.companyId)).toBe(true);
    expect(r.body.data.items.find((p: any) => p.id === skyProject.id)).toBeUndefined();
  });
  it('cannot open another company\'s project, client, invoice or ledger by id', async () => {
    expect((await as(apex).get(`/api/company/projects/${skyProject.id}`)).status).toBe(404);
    expect((await as(apex).get(`/api/company/clients/${skyProject.clientId}`)).status).toBe(404);
    const inv = (await as(sky).get('/api/company/invoices')).body.data.items[0];
    expect((await as(apex).get(`/api/company/invoices/${inv.id}`)).status).toBe(404);
  });
  it('Row-Level Security hides other tenants even for unfiltered SQL', async () => {
    const rows = await withTx({ companyId: apexProject.companyId }, async (db) => (await db.query('select company_id from app.projects')).rows);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.company_id === apexProject.companyId)).toBe(true);
    const none = await withTx({ companyId: null }, async (db) => (await db.query('select count(*)::int as n from app.journal_entry_lines')).rows[0].n);
    expect(none).toBe(0);
  });
});

describe('2. Supervisor cannot access another company\'s data', () => {
  it('blocks a Skyline supervisor from Apex sites and vice versa', async () => {
    expect((await as(ravi).get(`/api/supervisor/sites/${apexSite.id}`)).status).toBe(403);
    expect((await as(apexSup).get(`/api/supervisor/sites/${towerA.id}`)).status).toBe(403);
    const list = (await as(apexSup).get('/api/supervisor/sites')).body.data;
    expect(list).toEqual([]);
  });
});

describe('3. Supervisor cannot access unassigned sites', () => {
  it('Ravi (Tower A/B) cannot read or write MCP (assigned to Priya)', async () => {
    expect((await as(ravi).get(`/api/supervisor/sites/${mcpSite.id}`)).status).toBe(403);
    expect((await as(ravi).get(`/api/supervisor/attendance?siteId=${mcpSite.id}&date=${today()}`)).status).toBe(403);
    const r = await as(ravi).post('/api/supervisor/issues', { siteId: mcpSite.id, title: 'Test issue', category: 'OTHER', description: 'Should be blocked' });
    expect(r.status).toBe(403);
    const sites = (await as(ravi).get('/api/supervisor/sites')).body.data.map((s: any) => s.id);
    expect(sites).toContain(towerA.id);
    expect(sites).not.toContain(mcpSite.id);
  });
});

describe('4. Supervisor cannot access financial administration APIs', () => {
  it.each(['/api/company/dashboard', '/api/company/invoices', '/api/company/income', '/api/company/supplier-payments', '/api/company/payroll/periods',
    '/api/company/accounts', '/api/company/subscription', '/api/company/settings', '/api/company/supervisors', '/api/company/reports/profit-and-loss'])('%s → 403', async (url) => {
    expect((await as(ravi).get(url)).status).toBe(403);
  });
  it('supervisor material view exposes no prices or valuation', async () => {
    const rows = (await as(ravi).get('/api/supervisor/materials')).body.data;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) { expect(r).not.toHaveProperty('value'); expect(r).not.toHaveProperty('standardRate'); expect(r).not.toHaveProperty('avgCost'); }
  });
});

describe('5. Company owner cannot access SaaS owner APIs', () => {
  it.each(['/api/admin/dashboard/summary', '/api/admin/companies', '/api/admin/plans', '/api/admin/billing/payments', '/api/admin/settings'])('%s → 403', async (url) => {
    expect((await as(sky).get(url)).status).toBe(403);
  });
  it('SaaS owner has no routine access to company operational data', async () => {
    expect((await as(admin).get('/api/company/projects')).status).toBe(403);
    expect((await as(admin).get('/api/company/invoices')).status).toBe(403);
  });
});

describe('6. Expired subscription restrictions', () => {
  it('expired workspace is read-only but billing stays available', async () => {
    const t = await login('owner@sunrise.demo');
    expect((await as(t).get('/api/company/projects')).status).toBe(200);
    const w = await as(t).post('/api/company/clients', { name: 'New client' });
    expect(w.status).toBe(402);
    expect(w.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
    expect((await as(t).get('/api/company/subscription')).status).toBe(200);
  });
});

describe('7. Suspended companies cannot perform prohibited operations', () => {
  it('blocks operations with 423 while allowing subscription/support', async () => {
    const t = await login('owner@buildright.demo');
    expect((await as(t).get('/api/company/projects')).status).toBe(423);
    expect((await as(t).post('/api/company/clients', { name: 'X client' })).status).toBe(402);
    expect((await as(t).get('/api/company/subscription')).status).toBe(200);
    expect((await as(t).get('/api/company/support/tickets')).status).toBe(200);
  });
});

describe('8. Changing IDs in API requests does not bypass authorization', () => {
  it('cannot update or attach to another tenant\'s records', async () => {
    const upd = await as(sky).put(`/api/company/projects/${apexProject.id}`, { name: 'Hijack', type: 'OTHER', status: 'ACTIVE' });
    expect(upd.status).toBe(404);
    const site = await as(sky).post('/api/company/sites', { projectId: apexProject.id, name: 'Rogue site' });
    expect(site.status).toBe(404);
  });
  it('ignores a client-supplied companyId', async () => {
    const r = await as(sky).post('/api/company/clients', { name: 'Tenant-safe client', companyId: apexProject.companyId });
    expect(r.status).toBe(201);
    expect(r.body.data.companyId).toBe(skyProject.companyId);
  });
  it('supervisor cannot submit an expense for a site they are not assigned to', async () => {
    const cats = (await as(ravi).get('/api/supervisor/expense-categories')).body.data;
    const r = await as(ravi).post('/api/supervisor/expenses', { siteId: mcpSite.id, categoryId: cats[0].id, description: 'Fuel', date: today(), amount: 500 });
    expect(r.status).toBe(403);
  });
});

describe('9. Revoked site assignments immediately remove access', () => {
  it('revoking Tower B blocks the same session on the next request', async () => {
    expect((await as(ravi).get(`/api/supervisor/sites/${towerB.id}`)).status).toBe(200);
    const sup = (await as(sky).get('/api/company/supervisors')).body.data.items.find((s: any) => s.email === 'ravi@skyline.demo');
    const a = sup.assignments.find((x: any) => x.siteId === towerB.id);
    expect((await as(sky).post(`/api/company/assignments/${a.assignmentId}/revoke`, { reason: 'Test' })).status).toBe(201);
    expect((await as(ravi).get(`/api/supervisor/sites/${towerB.id}`)).status).toBe(403);
    // historical submissions remain visible to the owner
    const reports = (await as(sky).get(`/api/company/daily-reports?siteId=${towerB.id}`)).body.data.items;
    expect(reports.length).toBeGreaterThan(0);
    await as(sky).post('/api/company/assignments', { supervisorId: sup.id, siteId: towerB.id });
  });
  it('deactivated supervisors lose their sessions', async () => {
    const tok = await login('priya@skyline.demo');
    const sup = (await as(sky).get('/api/company/supervisors')).body.data.items.find((s: any) => s.email === 'priya@skyline.demo');
    await as(sky).patch(`/api/company/supervisors/${sup.id}/status`, { status: 'INACTIVE' });
    expect((await as(tok).get('/api/supervisor/sites')).status).toBe(401);
    await as(sky).patch(`/api/company/supervisors/${sup.id}/status`, { status: 'ACTIVE' });
    priya = await login('priya@skyline.demo');
  });
});

describe('10. Financial transactions cannot be modified without authorized correction', () => {
  it('posted journal lines and inventory ledger rows are immutable at the database level', async () => {
    await expect(withTx({ bypassRls: true }, (db) => db.query('update app.journal_entry_lines set debit = debit + 1 where debit > 0'))).rejects.toThrow(/append-only/);
    await expect(withTx({ bypassRls: true }, (db) => db.query('delete from app.journal_entries'))).rejects.toThrow(/cannot be deleted/);
    await expect(withTx({ bypassRls: true }, (db) => db.query('update app.inventory_transactions set qty_in = 0'))).rejects.toThrow(/append-only/);
    await expect(withTx({ bypassRls: true }, (db) => db.query(`update app.stock_balances set quantity = 999999`))).rejects.toThrow(/only change through inventory transactions/);
  });
  it('an unbalanced entry is rejected at commit', async () => {
    await expect(withTx({ bypassRls: true }, async (db) => {
      const c = (await db.query(`select id from app.companies limit 1`)).rows[0].id;
      const a = (await db.query(`select id from app.chart_of_accounts where company_id = $1 limit 2`, [c])).rows;
      const e = (await db.query(`insert into app.journal_entries (company_id, entry_number, entry_date, description, source_type) values ($1, 'JE-TEST', current_date, 'x', 'TEST') returning id`, [c])).rows[0].id;
      await db.query(`insert into app.journal_entry_lines (company_id, entry_id, entry_date, account_id, debit) values ($1,$2,current_date,$3,100)`, [c, e, a[0].id]);
      await db.query(`insert into app.journal_entry_lines (company_id, entry_id, entry_date, account_id, credit) values ($1,$2,current_date,$3,90)`, [c, e, a[1].id]);
    })).rejects.toThrow(/unbalanced/);
  });
  it('payments are corrected through reversal entries that keep the original', async () => {
    const pay = (await as(sky).get('/api/company/supplier-payments')).body.data.items.find((p: any) => p.status === 'POSTED');
    const before = (await as(sky).get(`/api/company/supplier-invoices/${pay.supplierInvoiceId}`)).body.data.invoice;
    const r = await as(sky).post(`/api/company/supplier-payments/${pay.id}/reverse`, { reason: 'Wrong account' });
    expect(r.status).toBe(201);
    const after = (await as(sky).get(`/api/company/supplier-invoices/${pay.supplierInvoiceId}`)).body.data.invoice;
    expect(Number(after.paidAmount)).toBeCloseTo(Number(before.paidAmount) - Number(pay.amount), 2);
    const entries = (await as(sky).get(`/api/company/ledger/entries?sourceType=SUPPLIER_PAYMENT`)).body.data.items;
    expect(entries.some((e: any) => e.status === 'REVERSED')).toBe(true);
    expect(entries.some((e: any) => e.description.startsWith('Reversal of'))).toBe(true);
    expect((await as(sky).post(`/api/company/supplier-payments/${pay.id}/reverse`, { reason: 'Again' })).status).toBe(409);
  });
});

describe('Role model', () => {
  it('the database accepts exactly three roles', async () => {
    await expect(withTx({ bypassRls: true }, (db) => db.query(`insert into app.users (role, email, password_hash, name) values ('ACCOUNTANT', 'x@y.z', 'x', 'x')`))).rejects.toThrow(/check constraint/);
  });
  it('CSRF protection rejects cookie-authenticated writes without the token', async () => {
    const request = (await import('supertest')).default;
    const { app } = await import('./helpers');
    const login = await request(app).post('/api/auth/login').send({ email: 'owner@skyline.demo', password: 'Demo@1234' });
    const cookies = login.headers['set-cookie'] as unknown as string[];
    const r = await request(app).post('/api/company/clients').set('Cookie', cookies).send({ name: 'CSRF client' });
    expect(r.status).toBe(403);
    const csrf = cookies.find((c) => c.startsWith('csrf='))!.split(';')[0].split('=')[1];
    const ok = await request(app).post('/api/company/clients').set('Cookie', cookies).set('X-CSRF-Token', csrf).send({ name: 'CSRF ok client' });
    expect(ok.status).toBe(201);
  });
  it('login lockout after repeated failures', async () => {
    const request = (await import('supertest')).default;
    const { app } = await import('./helpers');
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ email: 'owner@heritage.demo', password: 'wrong-pass' });
    const r = await request(app).post('/api/auth/login').send({ email: 'owner@heritage.demo', password: 'Demo@1234' });
    expect(r.status).toBe(429);
  });
});

describe('Support access', () => {
  it('requires an explicit, time-limited grant and is read-only', async () => {
    const companies = (await as(admin).get('/api/admin/companies?search=Skyline')).body.data.items;
    const cid = companies[0].id;
    expect((await as(admin).post(`/api/admin/companies/${cid}/support-session`, { reason: 'Investigate' })).status).toBe(403);
    await as(sky).post('/api/company/support/access', { hours: 1, reason: 'Help with GST setup' });
    const r = await as(admin).post(`/api/admin/companies/${cid}/support-session`, { reason: 'GST question' });
    expect(r.status).toBe(201);
    const cookie = (r.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('sid='))!.split(';')[0].split('=')[1];
    const supportTok = decodeURIComponent(cookie);
    expect((await as(supportTok).get('/api/company/projects')).status).toBe(200);
    expect((await as(supportTok).post('/api/company/clients', { name: 'Should fail' })).status).toBe(403);
    expect((await as(supportTok).get('/api/admin/companies')).status).toBe(403);
    const grants = (await as(sky).get('/api/company/support/access')).body.data;
    await as(sky).post(`/api/company/support/access/${grants[0].id}/revoke`);
    expect((await as(supportTok).get('/api/company/projects')).status).toBe(401);
  });
});
