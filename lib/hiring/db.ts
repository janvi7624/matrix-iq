import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';

// The one place Hiring's hand-written SQL reaches the database. Every caller
// passes a literal statement that filters/stamps organization_id itself
// (checked by tests/unit/rawSqlOrgScope.test.ts, which lists the hiring
// stores as helper wrappers).

export type Row = Record<string, unknown>;

/** A business-rule refusal written for the person reading it — routes answer 400/409 with the message. */
export class HiringError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'HiringError';
    this.status = status;
  }
}

/** The hiring tables do not exist yet (migration not run). */
export class HiringNotReadyError extends Error {
  constructor() {
    super('Hiring is not set up on this database yet. Run the database migration (npm run db:migrate) to create its tables.');
    this.name = 'HiringNotReadyError';
  }
}

function translate(error: unknown): never {
  const code = (error as { parent?: { code?: string }; original?: { code?: string } })?.parent?.code ?? (error as { original?: { code?: string } })?.original?.code;
  const message = error instanceof Error ? error.message : '';
  if (code === '42P01' || /relation "hiring_[a-z_]+" does not exist/.test(message)) throw new HiringNotReadyError();
  throw error;
}

async function runSql<T>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  try {
    return (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as T[];
  } catch (error) {
    translate(error);
  }
}

/** Every statement in lib/hiring goes through select(): SELECT, or INSERT/UPDATE/DELETE … RETURNING. */
export function select<T = Row>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return runSql<T>(sql, replacements, transaction);
}

export async function inTransaction<T>(fn: (t: Transaction) => Promise<T>): Promise<T> {
  try {
    return await sequelize.transaction(fn);
  } catch (error) {
    translate(error);
  }
}

export function isUniqueViolation(error: unknown): boolean {
  const code = (error as { parent?: { code?: string }; original?: { code?: string } })?.parent?.code ?? (error as { original?: { code?: string } })?.original?.code;
  return code === '23505' || (error as { name?: string })?.name === 'SequelizeUniqueConstraintError';
}

export const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
export const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
export const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
export const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
