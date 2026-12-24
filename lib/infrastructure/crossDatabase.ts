import { QueryTypes } from 'sequelize';
import { runUnscoped } from '../tenant/context';
import { controlPlaneSequelize } from './controlPlane';
import { activeDedicatedBundles } from './databaseRouter';

// Platform reads that span organizations (usage, cost, user counts —
// docs/enterprise-saas-audit.md §14). One SQL statement, run on the shared
// database AND on every active dedicated database, each row attributed by its
// organization column:
//   - from the shared database, rows of organizations that now live in their
//     own database are dropped (they are the read-only retained copy);
//   - from a dedicated database, only its own organization's rows are kept.
// A dedicated database that fails is reported, never silently counted as zero.

export interface CrossDatabaseResult<T> {
  rows: T[];
  warnings: string[];
}

export async function selectAcrossDatabases<T>(
  sql: string,
  replacements: Record<string, unknown>,
  orgOf: (row: T) => string | null | undefined
): Promise<CrossDatabaseResult<T>> {
  const dedicated = await activeDedicatedBundles();
  const movedAway = new Set(dedicated.map((d) => d.orgId));
  const shared = (await runUnscoped(() => controlPlaneSequelize().query(sql, { replacements, type: QueryTypes.SELECT }))) as T[];
  const rows = shared.filter((r) => !movedAway.has(String(orgOf(r) ?? '')));
  const warnings: string[] = [];
  for (const d of dedicated) {
    const db = d.sequelize;
    if (!db) {
      warnings.push(`Dedicated database of organization ${d.orgId} is unavailable (${d.error}); its figures are missing.`);
      continue;
    }
    try {
      const own = (await runUnscoped(() => db.query(sql, { replacements, type: QueryTypes.SELECT }))) as T[];
      rows.push(...own.filter((r) => String(orgOf(r) ?? '') === d.orgId));
    } catch (error) {
      warnings.push(`Dedicated database of organization ${d.orgId} could not be read: ${(error as Error)?.message ?? error}`);
    }
  }
  return { rows, warnings };
}
