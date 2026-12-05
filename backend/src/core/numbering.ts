import type { Db } from '../db/pool';

/**
 * Gap-free, concurrency-safe document numbers per company (row lock on the counter).
 * Example: nextNumber(db, companyId, 'PO', 'PO') → "PO-2026-00042"
 */
export async function nextNumber(db: Db, companyId: string, key: string, prefix: string, opts: { yearly?: boolean; pad?: number } = {}) {
  const yearly = opts.yearly ?? true;
  const year = new Date().getFullYear();
  const counterKey = yearly ? `${key}:${year}` : key;
  const { rows } = await db.query(
    `insert into app.company_counters (company_id, key, value) values ($1, $2, 1)
     on conflict (company_id, key) do update set value = app.company_counters.value + 1
     returning value`,
    [companyId, counterKey],
  );
  const n = String(rows[0].value).padStart(opts.pad ?? 5, '0');
  return yearly ? `${prefix}-${year}-${n}` : `${prefix}-${n}`;
}

/** Platform-wide sequence (company codes, ticket numbers, platform invoices). */
const PLATFORM_SEQUENCES = { COMPANY: 'app.seq_company', TICKET: 'app.seq_ticket', PLATFORM_INVOICE: 'app.seq_platform_invoice', PAYMENT: 'app.seq_payment' } as const;

export async function nextPlatformNumber(db: Db, key: keyof typeof PLATFORM_SEQUENCES, prefix: string, pad = 5) {
  const { rows } = await db.query(`select nextval($1::regclass) as v`, [PLATFORM_SEQUENCES[key]]);
  return `${prefix}-${String(rows[0].v).padStart(pad, '0')}`;
}

const CODE_TABLES = new Set(['projects', 'project_sites', 'clients', 'suppliers', 'materials', 'workers']);
/** Next free master-record code (skips codes entered manually or imported). */
export async function nextFreeCode(db: Db, companyId: string, table: string, key: string, prefix: string) {
  if (!CODE_TABLES.has(table)) throw new Error('Unsupported code table');
  for (let i = 0; i < 1000; i++) {
    const code = await nextNumber(db, companyId, key, prefix, { yearly: false, pad: 4 });
    const { rowCount } = await db.query(`select 1 from app.${table} where company_id = $1 and code = $2`, [companyId, code]);
    if (!rowCount) return code;
  }
  throw new Error('Unable to allocate a unique code');
}
