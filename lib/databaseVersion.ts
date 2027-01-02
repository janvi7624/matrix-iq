import { QueryTypes } from 'sequelize';
import { sequelize } from './db';

// Whether the main database has every migration this build was made with, for
// /api/health. That route is public, so this answers true, false or "unknown"
// and nothing else: no migration names, no counts, no error text.
//
// The list is fixed at build time (next.config.ts), not read from disk here: the
// standalone server does not ship db/migrations. A database that is AHEAD of the
// build is up to date. Organizations' own dedicated databases are not checked.

export type DatabaseUpToDate = boolean | 'unknown';

const KEEP_MS = 60_000;
const KEEP_UNKNOWN_MS = 10_000;
const TIMEOUT_MS = 3_000;

let cached: { value: DatabaseUpToDate; until: number } | null = null;
let running: Promise<DatabaseUpToDate> | null = null;

async function check(): Promise<DatabaseUpToDate> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const expected = (process.env.MX_DB_MIGRATIONS || '').split(',').filter(Boolean);
    if (expected.length === 0) return 'unknown';
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS); });
    const rows = await Promise.race([
      sequelize.query<{ name: string }>('SELECT name FROM "SequelizeMeta"', { type: QueryTypes.SELECT }),
      timeout
    ]);
    const applied = new Set(rows.map((r) => r.name));
    return expected.every((name) => applied.has(name));
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
  }
}

/** Kept for a minute, and asked once at a time, so the public route cannot be used to load the database. */
export async function databaseUpToDate(): Promise<DatabaseUpToDate> {
  if (cached && cached.until > Date.now()) return cached.value;
  running ??= check().then((value) => {
    cached = { value, until: Date.now() + (value === 'unknown' ? KEEP_UNKNOWN_MS : KEEP_MS) };
    running = null;
    return value;
  });
  return running;
}

export function resetDatabaseVersionCache(): void {
  cached = null;
  running = null;
}
