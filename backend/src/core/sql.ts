import type { Db } from '../db/pool';
import { notFound } from './errors';

const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (s: string) => {
  if (!IDENT.test(s)) throw new Error(`Unsafe identifier: ${s}`);
  return s === 'group' ? '"group"' : s;
};
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

/** Converts snake_case DB rows to camelCase API objects (recursively for json columns). */
export function toCamel<T = any>(row: any): T {
  if (Array.isArray(row)) return row.map(toCamel) as any;
  if (row === null || typeof row !== 'object' || row instanceof Date) return row;
  const out: any = {};
  for (const [k, v] of Object.entries(row)) out[camel(k)] = v && typeof v === 'object' && !(v instanceof Date) ? toCamel(v) : v;
  return out;
}

/** Build a row object from camelCase input, dropping undefined values. */
function cols(data: Record<string, unknown>) {
  const keys: string[] = [];
  const values: unknown[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    keys.push(ident(snake(k)));
    values.push(v === '' ? null : v);
  }
  return { keys, values };
}

export async function insert<T = any>(db: Db, table: string, data: Record<string, unknown>): Promise<T> {
  const { keys, values } = cols(data);
  const sql = `insert into app.${ident(table)} (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning *`;
  const { rows } = await db.query(sql, values);
  return toCamel<T>(rows[0]);
}

export async function insertMany(db: Db, table: string, rows: Record<string, unknown>[]) {
  const out: any[] = [];
  for (const r of rows) out.push(await insert(db, table, r));
  return out;
}

export async function update<T = any>(db: Db, table: string, id: string, data: Record<string, unknown>, where: Record<string, unknown> = {}): Promise<T> {
  const { keys, values } = cols(data);
  if (!keys.length) return (await findById<T>(db, table, id))!;
  const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  const params: unknown[] = [...values, id];
  let cond = `id = $${params.length}`;
  for (const [k, v] of Object.entries(where)) {
    params.push(v);
    cond += ` and ${ident(snake(k))} = $${params.length}`;
  }
  const { rows } = await db.query(`update app.${ident(table)} set ${sets} where ${cond} returning *`, params);
  if (!rows[0]) throw notFound();
  return toCamel<T>(rows[0]);
}

export async function findById<T = any>(db: Db, table: string, id: string, opts: { lock?: boolean; includeDeleted?: boolean } = {}): Promise<T | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { rows } = await db.query(`select * from app.${ident(table)} where id = $1 ${opts.lock ? 'for update' : ''}`, [id]);
  const row = rows[0];
  if (!row) return null;
  if (!opts.includeDeleted && row.deleted_at) return null;
  return toCamel<T>(row);
}

export async function mustFind<T = any>(db: Db, table: string, id: string | null | undefined, what: string, opts: { lock?: boolean } = {}): Promise<T> {
  const row = id ? await findById<T>(db, table, id, opts) : null;
  if (!row) throw notFound(what);
  return row;
}

export async function many<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await db.query(sql, params);
  return rows.map((r) => toCamel<T>(r));
}

export async function one<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T | null> {
  const { rows } = await db.query(sql, params);
  return rows[0] ? toCamel<T>(rows[0]) : null;
}

export async function scalar<T = number>(db: Db, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query(sql, params);
  const r = rows[0];
  return (r ? Object.values(r)[0] : null) as T;
}

/**
 * Small, safe query builder for filtered/paginated listings.
 * Only whitelisted sort columns are accepted.
 */
export class ListQuery {
  private where: string[] = [];
  params: unknown[] = [];
  constructor(private base: string) {}

  add(cond: string, ...values: unknown[]) {
    let c = cond;
    for (const v of values) {
      this.params.push(v);
      c = c.replace('?', `$${this.params.length}`);
    }
    this.where.push(c);
    return this;
  }
  addIf(test: unknown, cond: string, ...values: unknown[]) {
    if (test !== undefined && test !== null && test !== '') this.add(cond, ...values);
    return this;
  }
  search(term: string | undefined, columns: string[]) {
    if (!term) return this;
    this.params.push(`%${term.replace(/[%_]/g, (m) => `\\${m}`)}%`);
    const p = `$${this.params.length}`;
    this.where.push(`(${columns.map((c) => `${c}::text ilike ${p}`).join(' or ')})`);
    return this;
  }
  whereSql() {
    return this.where.length ? ` where ${this.where.join(' and ')}` : '';
  }
  async page<T = any>(db: Db, opts: { page?: number; pageSize?: number; sort?: string; order?: 'asc' | 'desc'; sortable: Record<string, string>; defaultSort: string }) {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, opts.pageSize ?? 20));
    const sortCol = (opts.sort && opts.sortable[opts.sort]) || opts.defaultSort;
    const dir = opts.order === 'asc' ? 'asc' : 'desc';
    const where = this.whereSql();
    const total = Number((await db.query(`select count(*)::int as n from (${this.base}${where}) q`, this.params)).rows[0].n);
    const { rows } = await db.query(
      `${this.base}${where} order by ${sortCol} ${dir} nulls last limit ${pageSize} offset ${(page - 1) * pageSize}`,
      this.params,
    );
    return { items: rows.map((r) => toCamel<T>(r)), total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
  }
  async all<T = any>(db: Db, orderBy: string, limit = 1000) {
    const { rows } = await db.query(`${this.base}${this.whereSql()} order by ${orderBy} limit ${limit}`, this.params);
    return rows.map((r) => toCamel<T>(r));
  }
}
