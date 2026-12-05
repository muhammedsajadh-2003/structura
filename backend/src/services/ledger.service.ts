import type { CostCategory } from '../shared';
import type { Db } from '../db/pool';
import { badRequest, notFound } from '../core/errors';
import { toPaise, fromPaise } from '../core/money';
import { nextNumber } from '../core/numbering';
import { insert, one } from '../core/sql';

/**
 * Double-entry ledger. Every financial event in the product posts a balanced,
 * immutable journal entry; reports are derived from these lines only.
 */
export const SYSTEM_ACCOUNTS: Array<{ key: string; code: string; name: string; type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE'; costCategory?: CostCategory }> = [
  { key: 'AR', code: '1200', name: 'Accounts Receivable', type: 'ASSET' },
  { key: 'GST_INPUT', code: '1210', name: 'GST Input Credit', type: 'ASSET' },
  { key: 'INVENTORY', code: '1300', name: 'Inventory — Materials', type: 'ASSET' },
  { key: 'WAGE_ADVANCES', code: '1400', name: 'Labour Wage Advances', type: 'ASSET' },
  { key: 'AP', code: '2000', name: 'Accounts Payable — Suppliers', type: 'LIABILITY' },
  { key: 'GRNI', code: '2010', name: 'Goods Received Not Invoiced', type: 'LIABILITY' },
  { key: 'WAGES_PAYABLE', code: '2100', name: 'Wages Payable', type: 'LIABILITY' },
  { key: 'EXPENSES_PAYABLE', code: '2110', name: 'Expense Claims Payable', type: 'LIABILITY' },
  { key: 'CUSTOMER_ADVANCES', code: '2200', name: 'Customer Advances', type: 'LIABILITY' },
  { key: 'GST_OUTPUT', code: '2300', name: 'GST Output Payable', type: 'LIABILITY' },
  { key: 'OPENING_EQUITY', code: '3000', name: 'Opening Balance Equity', type: 'EQUITY' },
  { key: 'REVENUE', code: '4000', name: 'Contract Revenue', type: 'INCOME' },
  { key: 'OTHER_INCOME', code: '4100', name: 'Other Project Income', type: 'INCOME' },
  { key: 'COST_MATERIAL', code: '5000', name: 'Material Cost', type: 'EXPENSE', costCategory: 'MATERIAL' },
  { key: 'COST_LABOUR', code: '5100', name: 'Labour Cost', type: 'EXPENSE', costCategory: 'LABOUR' },
  { key: 'COST_EQUIPMENT', code: '5200', name: 'Equipment Cost', type: 'EXPENSE', costCategory: 'EQUIPMENT' },
  { key: 'COST_TRANSPORT', code: '5300', name: 'Transportation Cost', type: 'EXPENSE', costCategory: 'TRANSPORT' },
  { key: 'COST_SITE_OPERATIONS', code: '5400', name: 'Site Operational Cost', type: 'EXPENSE', costCategory: 'SITE_OPERATIONS' },
  { key: 'COST_OTHER', code: '5500', name: 'Other Direct Cost', type: 'EXPENSE', costCategory: 'OTHER' },
  { key: 'COST_INDIRECT', code: '6000', name: 'Indirect & Administrative Cost', type: 'EXPENSE', costCategory: 'INDIRECT' },
  { key: 'INVENTORY_ADJUSTMENT', code: '6100', name: 'Inventory Adjustments & Losses', type: 'EXPENSE', costCategory: 'OTHER' },
];

export const costKey = (cat: string) => `COST_${cat}`;

export async function bootstrapChartOfAccounts(db: Db, companyId: string) {
  for (const a of SYSTEM_ACCOUNTS) {
    await db.query(
      `insert into app.chart_of_accounts (company_id, code, name, type, system_key, cost_category, is_system)
       values ($1,$2,$3,$4,$5,$6,true) on conflict do nothing`,
      [companyId, a.code, a.name, a.type, a.key, a.costCategory ?? null],
    );
  }
}

const accountCache = new WeakMap<Db, Map<string, string>>();
export async function accountId(db: Db, companyId: string, key: string) {
  let m = accountCache.get(db);
  if (!m) accountCache.set(db, (m = new Map()));
  const ck = `${companyId}:${key}`;
  if (m.has(ck)) return m.get(ck)!;
  const r = await one<{ id: string }>(db, 'select id from app.chart_of_accounts where company_id = $1 and system_key = $2', [companyId, key]);
  if (!r) throw new Error(`System account ${key} missing for company`);
  m.set(ck, r.id);
  return r.id;
}

export interface JLine {
  key?: string;
  accountId?: string;
  debit?: number;
  credit?: number;
  projectId?: string | null;
  siteId?: string | null;
  costCategory?: string | null;
  financialAccountId?: string | null;
  partyType?: 'CLIENT' | 'SUPPLIER' | 'WORKER' | 'SUPERVISOR' | 'OTHER' | null;
  partyId?: string | null;
  method?: string | null;
  reference?: string | null;
  memo?: string | null;
}

export interface JournalInput {
  date: string | Date;
  description: string;
  sourceType: string;
  sourceId: string | null;
  purpose?: string;
  reversalOfId?: string;
  lines: JLine[];
}

const isoDate = (d: string | Date) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

export async function postJournal(db: Db, companyId: string, userId: string | null, input: JournalInput) {
  const lines = input.lines
    .map((l) => ({ ...l, d: toPaise(l.debit ?? 0), c: toPaise(l.credit ?? 0) }))
    .filter((l) => l.d !== 0 || l.c !== 0);
  for (const l of lines) {
    if (l.d < 0 || l.c < 0) throw new Error('Negative journal amounts are not allowed');
    if (l.d > 0 && l.c > 0) throw new Error('A journal line cannot have both debit and credit');
  }
  const totalD = lines.reduce((s, l) => s + l.d, 0);
  const totalC = lines.reduce((s, l) => s + l.c, 0);
  if (totalD !== totalC) throw new Error(`Unbalanced journal (${fromPaise(totalD)} vs ${fromPaise(totalC)})`);
  if (lines.length < 2 || totalD === 0) return null;

  const entryNumber = await nextNumber(db, companyId, 'JE', 'JE', { pad: 6 });
  const date = isoDate(input.date);
  const entry = await insert(db, 'journal_entries', {
    companyId, entryNumber, entryDate: date, description: input.description, sourceType: input.sourceType,
    sourceId: input.sourceId, purpose: input.purpose ?? 'POST', reversalOfId: input.reversalOfId, total: fromPaise(totalD), createdBy: userId,
  });
  for (const l of lines) {
    const acct = l.accountId ?? (await accountId(db, companyId, l.key!));
    await db.query(
      `insert into app.journal_entry_lines (company_id, entry_id, entry_date, account_id, debit, credit, project_id, site_id, cost_category,
         financial_account_id, party_type, party_id, payment_method, reference, memo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [companyId, entry.id, date, acct, fromPaise(l.d), fromPaise(l.c), l.projectId ?? null, l.siteId ?? null, l.costCategory ?? null,
        l.financialAccountId ?? null, l.partyType ?? null, l.partyId ?? null, l.method ?? null, l.reference ?? null, l.memo ?? null],
    );
  }
  return entry as { id: string; entryNumber: string };
}

/** Corrections never edit posted entries: a mirror entry is posted and the original is flagged REVERSED. */
export async function reverseJournal(db: Db, companyId: string, userId: string, entryId: string | null | undefined, reason: string, date?: string) {
  if (!entryId) return null;
  const entry = await one<any>(db, 'select * from app.journal_entries where id = $1 and company_id = $2 for update', [entryId, companyId]);
  if (!entry) throw notFound('Journal entry');
  if (entry.status !== 'POSTED') throw badRequest('Journal entry is already reversed');
  const { rows: lines } = await db.query('select * from app.journal_entry_lines where entry_id = $1', [entryId]);
  const rev = await postJournal(db, companyId, userId, {
    date: date ?? new Date().toISOString().slice(0, 10),
    description: `Reversal of ${entry.entryNumber}: ${reason}`,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    purpose: `REVERSAL:${entry.id}`,
    reversalOfId: entry.id,
    lines: lines.map((l: any) => ({
      accountId: l.account_id, debit: Number(l.credit), credit: Number(l.debit), projectId: l.project_id, siteId: l.site_id,
      costCategory: l.cost_category, financialAccountId: l.financial_account_id, partyType: l.party_type, partyId: l.party_id,
      method: l.payment_method, reference: l.reference, memo: `Reversal: ${reason}`,
    })),
  });
  await db.query(`update app.journal_entries set status = 'REVERSED', reversed_by_id = $2, reversal_reason = $3 where id = $1`, [entryId, rev!.id, reason]);
  return rev;
}

/** Ledger line hitting a cash/bank/UPI account. */
export async function cashLine(db: Db, companyId: string, financialAccountId: string, amount: number, side: 'debit' | 'credit', extra: Partial<JLine> = {}): Promise<JLine> {
  const fa = await one<{ ledgerAccountId: string; active: boolean }>(db, 'select ledger_account_id, active from app.financial_accounts where id = $1 and company_id = $2', [financialAccountId, companyId]);
  if (!fa) throw notFound('Financial account');
  if (!fa.active) throw badRequest('Financial account is inactive');
  return { accountId: fa.ledgerAccountId, financialAccountId, [side]: amount, ...extra };
}

export async function financialAccountBalance(db: Db, financialAccountId: string) {
  const r = await one<{ bal: number }>(db, 'select coalesce(sum(debit - credit), 0) as bal from app.journal_entry_lines where financial_account_id = $1', [financialAccountId]);
  return Number(r?.bal ?? 0);
}

export async function createFinancialAccount(db: Db, companyId: string, userId: string | null, data: {
  name: string; type: string; bankName?: string | null; accountNumber?: string | null; ifsc?: string | null; upiId?: string | null; openingBalance: number; openingDate: string | Date;
}) {
  const { rows } = await db.query(`select coalesce(max(code::int), 1099) + 1 as code from app.chart_of_accounts where company_id = $1 and code ~ '^1[01][0-9][0-9]$'`, [companyId]);
  const ledger = await insert(db, 'chart_of_accounts', {
    companyId, code: String(rows[0].code), name: `${data.type === 'CASH' ? 'Cash' : data.type === 'BANK' ? 'Bank' : data.type === 'UPI' ? 'UPI' : 'Account'} — ${data.name}`,
    type: 'ASSET', systemKey: null, isSystem: false,
  });
  const fa = await insert(db, 'financial_accounts', {
    companyId, name: data.name, type: data.type, bankName: data.bankName, accountNumber: data.accountNumber, ifsc: data.ifsc, upiId: data.upiId,
    openingBalance: data.openingBalance, openingDate: isoDate(data.openingDate), ledgerAccountId: ledger.id, createdBy: userId,
  });
  if (data.openingBalance > 0) {
    await postJournal(db, companyId, userId, {
      date: data.openingDate, description: `Opening balance — ${data.name}`, sourceType: 'OPENING_BALANCE', sourceId: fa.id,
      lines: [
        { accountId: ledger.id, financialAccountId: fa.id, debit: data.openingBalance, memo: 'Opening balance' },
        { key: 'OPENING_EQUITY', credit: data.openingBalance },
      ],
    });
  }
  return fa;
}
