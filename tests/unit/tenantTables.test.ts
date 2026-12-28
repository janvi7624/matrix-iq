import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GLOBAL_TABLES as LIB_GLOBAL, NANTA_ORG_ID as LIB_NANTA } from '../../lib/tenant/organizations';

// The tenancy migration lists every table by hand (a migration must never
// import app code). This keeps that list honest: a model added later without
// being classified fails here, not silently in production.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../db/migrations/20261205100000-create-organizations-and-tenant-columns.js') as {
  NANTA_ORG_ID: string;
  GLOBAL_TABLES: string[];
  TENANT_TABLES: string[];
};
// Tables added after that migration (old migrations are never edited).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { LATER_TENANT_TABLES } = require('../../db/tenantTablesLater.js') as { LATER_TENANT_TABLES: string[] };
const ALL_TENANT_TABLES = [...migration.TENANT_TABLES, ...LATER_TENANT_TABLES];

const modelsDir = join(__dirname, '../../db/models');
const modelTables = readdirSync(modelsDir)
  .filter((f) => f.endsWith('.js') && f !== 'index.js')
  .map((f) => readFileSync(join(modelsDir, f), 'utf8').match(/tableName:\s*'([a-z_]+)'/)?.[1])
  .filter((t): t is string => !!t);

describe('tenant table classification', () => {
  it('classifies every model table as tenant or global', () => {
    const known = new Set([...ALL_TENANT_TABLES, ...migration.GLOBAL_TABLES]);
    expect(modelTables.filter((t) => !known.has(t))).toEqual([]);
    expect(modelTables.length).toBeGreaterThan(100);
  });

  it('never lists a table as both', () => {
    expect(ALL_TENANT_TABLES.filter((t) => migration.GLOBAL_TABLES.includes(t))).toEqual([]);
    expect(new Set(ALL_TENANT_TABLES).size).toBe(ALL_TENANT_TABLES.length);
  });

  it('agrees with the app-side constants', () => {
    expect([...LIB_GLOBAL].sort()).toEqual([...migration.GLOBAL_TABLES].sort());
    expect(LIB_NANTA).toBe(migration.NANTA_ORG_ID);
  });

  it('scopes users, roles, departments and the audit log — they are per organization', () => {
    for (const t of ['users', 'roles', 'departments', 'audit_logs', 'module_config', 'app_config']) {
      expect(migration.TENANT_TABLES).toContain(t);
    }
  });
});
