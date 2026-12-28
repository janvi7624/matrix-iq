import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// lib/fileStorage imports lib/db (a live Sequelize connection); the helpers
// tested below are pure, so the connection is stubbed out.
vi.mock('../../lib/db', () => ({ db: {}, sequelize: {}, isUuid: () => true }));

import { orgStorageKey, storageKeyOrgId, storageKeyVisibleToOrg, unprefixedStorageKey } from '../../lib/fileStorage';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';

// Hand-written SQL (sequelize.query) bypasses the tenant hooks in
// lib/tenant/scoping.ts, so every raw statement on a tenant table must filter
// / stamp organization_id itself. This is a static check over the source:
// each sequelize.query call whose SQL reads or writes a tenant table must
// mention organization_id.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../db/migrations/20261205100000-create-organizations-and-tenant-columns.js') as { TENANT_TABLES: string[] };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { LATER_TENANT_TABLES } = require('../../db/tenantTablesLater.js') as { LATER_TENANT_TABLES: string[] };
const TENANT = new Set([...migration.TENANT_TABLES, ...LATER_TENANT_TABLES]);

const ROOT = join(__dirname, '../..');

/** Every .ts/.tsx under the app's source folders, as repo-relative paths with forward slashes. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(relative(ROOT, path).split('\\').join('/'));
  }
  return out;
}

// Discovered, not listed: a fixed list missed new raw SQL (an unscoped query
// in lib/dailyReportLinkLog.ts returned other organizations' entries).
const FILES = ['lib', 'app', 'components']
  .flatMap((d) => sourceFiles(join(ROOT, d)))
  .filter((f) => /sequelize\.query/.test(readFileSync(join(ROOT, f), 'utf8')))
  .sort();

// Control-plane code: reads and writes global platform tables and works
// across organizations ON PURPOSE, inside runUnscoped with explicit org ids.
// Never checked against the per-org rule, and nothing tenant-facing may live here.
// lib/infrastructure/migration/ is the data-migration engine (§14): it moves
// ONE organization's rows between databases with SQL built from the catalog,
// every statement filtered by an explicit organization id (tested in
// dbMigration.test.ts).
const CONTROL_PLANE = /^lib\/(platform|tenant|infrastructure\/migration)\//;

// Files whose SQL is passed through a local helper (select(sql, …) /
// exec(sql, …)), so sequelize.query itself only ever sees a variable. The
// helper's literal call sites are checked instead. A new dynamic
// sequelize.query anywhere else fails 'no unreviewed dynamic SQL' below.
const WRAPPERS: { file: string; fns: string[]; reason?: string }[] = [
  { file: 'lib/assetStore.ts', fns: ['select', 'exec'] },
  { file: 'lib/acquisition/store.ts', fns: ['select', 'exec'] },
  { file: 'app/api/acquisition/results/route.ts', fns: ['one'] },
  { file: 'lib/projectCloseRequestStore.ts', fns: ['select'] },
  { file: 'lib/imd/catalogStore.ts', fns: ['select', 'q'] },
  { file: 'lib/imd/designStore.ts', fns: ['select'] },
  { file: 'lib/imd/shareStore.ts', fns: ['select'] },
  { file: 'lib/hiring/db.ts', fns: ['runSql'], reason: 'the Hiring query helper itself: every caller passes SQL that binds :org (checked per store below)' },
  { file: 'lib/hiring/access.ts', fns: ['select'] },
  { file: 'lib/hiring/analysis.ts', fns: ['select'] },
  { file: 'lib/hiring/applicationStore.ts', fns: ['select'] },
  { file: 'lib/hiring/connectorStore.ts', fns: ['select'] },
  { file: 'lib/hiring/dashboard.ts', fns: ['select'] },
  { file: 'lib/hiring/interviewStore.ts', fns: ['select'] },
  { file: 'lib/hiring/jobStore.ts', fns: ['select'] },
  { file: 'lib/hiring/notify.ts', fns: ['select'] },
  { file: 'lib/hiring/settingsStore.ts', fns: ['select'] },
  {
    file: 'lib/trashStore.ts',
    fns: ['restoreOnlyQuery'],
    reason: 'restore/purge SQL is built from foreign-key discovery; every statement binds :orgId (reviewed)'
  }
];

// Exempt on purpose, with the reason. Matched against the call text.
const EXEMPT: { file: string; marker: RegExp; reason: string }[] = [
  {
    file: 'lib/trashStore.ts',
    marker: /FROM pg_constraint/,
    reason: 'foreign-key discovery reads pg_catalog / information_schema — schema metadata, not tenant data'
  }
];

/** Index just past the string literal starting at `i` (a quote char). Handles ${…} nesting in template literals. */
function skipString(src: string, i: number): number {
  const quote = src[i];
  i++;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (quote === '`' && ch === '$' && src[i + 1] === '{') {
      i = skipBalanced(src, i + 2, '{', '}');
      continue;
    }
    i++;
  }
  return i;
}

/** From just inside an `open`, the index just past its matching `close`. */
function skipBalanced(src: string, i: number, open: string, close: string): number {
  let depth = 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = skipString(src, i);
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) depth--;
    i++;
  }
  return i;
}

/** The full text of every sequelize.query(...) call in a source file. */
function sequelizeQueryCalls(src: string): string[] {
  const calls: string[] = [];
  const re = /sequelize\.query(<[^>]*>)?\(/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const start = m.index + m[0].length;
    const end = skipBalanced(src, start, '(', ')');
    calls.push(src.slice(m.index, end));
  }
  return calls;
}

/** Tenant tables a SQL text reads or writes (FROM / JOIN / INTO / UPDATE <table>). */
function tenantTablesIn(sql: string): string[] {
  const found = new Set<string>();
  const re = /\b(?:FROM|JOIN|INTO|UPDATE)\s+"?([a-z_][a-z0-9_]*)"?/gi;
  for (let m = re.exec(sql); m; m = re.exec(sql)) {
    if (TENANT.has(m[1])) found.add(m[1]);
  }
  return [...found];
}

const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

/** Literal-SQL calls of a local helper, e.g. select('SELECT …', { org }). */
function helperCalls(src: string, fn: string): string[] {
  const calls: string[] = [];
  const re = new RegExp(`(?<![\\w.])${fn}(<[^>]*>)?\\(\\s*[\`'"]`, 'g');
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const open = src.indexOf('(', m.index);
    calls.push(src.slice(m.index, skipBalanced(src, open + 1, '(', ')')));
  }
  return calls;
}

/** Whether a sequelize.query call's SQL is a string literal (checkable) or a variable. */
function isLiteralCall(call: string): boolean {
  return /^sequelize\.query(<[^>]*>)?\(\s*[`'"]/.test(call.replace(/^.*?(?=sequelize\.query)/s, ''));
}

const TENANT_FILES = FILES.filter((f) => !CONTROL_PLANE.test(f));

describe('raw SQL is organization-scoped', () => {
  it('finds the call sites it is meant to check', () => {
    const total = TENANT_FILES.reduce((n, f) => n + sequelizeQueryCalls(read(f)).length, 0);
    // The original hand-picked files must all still be found by discovery.
    for (const f of ['lib/quotationStore.ts', 'lib/poRegisterStore.ts', 'lib/fileStorage.ts', 'lib/dailyReportLinkLog.ts', 'lib/salesAchievement.ts', 'lib/assetStore.ts']) {
      expect(TENANT_FILES, f).toContain(f);
    }
    expect(total).toBeGreaterThanOrEqual(43);
  });

  it('no unreviewed dynamic SQL: a sequelize.query on a variable must be a listed helper', () => {
    const unreviewed = TENANT_FILES.filter(
      (f) => sequelizeQueryCalls(read(f)).some((c) => !isLiteralCall(c)) && !WRAPPERS.some((w) => w.file === f)
    );
    expect(unreviewed).toEqual([]);
  });

  it.each(WRAPPERS)('$file: every helper call on a tenant table mentions organization_id', ({ file, fns }) => {
    const src = read(file);
    const calls = fns.flatMap((fn) => helperCalls(src, fn));
    if (fns.includes('select') || fns.includes('exec')) expect(calls.length).toBeGreaterThan(0);
    const offenders = calls.filter((c) => tenantTablesIn(c).length && !/organization_id/.test(c)).map((c) => c.slice(0, 160));
    expect(offenders).toEqual([]);
  });

  it.each(TENANT_FILES)('%s: every statement on a tenant table mentions organization_id', (file) => {
    const offenders: string[] = [];
    for (const call of sequelizeQueryCalls(read(file))) {
      if (EXEMPT.some((e) => e.file === file && e.marker.test(call))) continue;
      const tables = tenantTablesIn(call);
      if (tables.length && !/organization_id/.test(call)) offenders.push(`${tables.join(', ')}: ${call.slice(0, 160)}`);
    }
    expect(offenders).toEqual([]);
  });

  it('every exemption still matches a real call (no stale entries)', () => {
    for (const e of EXEMPT) {
      expect(sequelizeQueryCalls(read(e.file)).some((c) => e.marker.test(c)), e.reason).toBe(true);
    }
  });

  it('the scanner itself sees tables and nested template literals', () => {
    const src = "await sequelize.query<{ a: string }>(`SELECT a FROM users u JOIN leads l ON l.x = u.id ${x ? 'AND (y)' : ''}`, { bind: {} });";
    const calls = sequelizeQueryCalls(src);
    expect(calls).toHaveLength(1);
    expect(calls[0].endsWith('})')).toBe(true);
    expect(tenantTablesIn(calls[0]).sort()).toEqual(['leads', 'users']);
    expect(tenantTablesIn('SELECT 1 FROM pg_constraint JOIN festivals f ON true')).toEqual([]);
  });

  it('quotation_sequences upserts per organization', () => {
    const call = sequelizeQueryCalls(read('lib/quotationStore.ts')).find((c) => c.includes('quotation_sequences'))!;
    expect(call).toMatch(/ON CONFLICT \(organization_id, sequence_date\)/);
  });
});

describe('file storage org prefix helpers', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';

  it('prefixes a new key with orgs/<orgId>/, once', () => {
    expect(orgStorageKey('uploads/misc/alice/1-a.pdf', ORG)).toBe(`orgs/${ORG}/uploads/misc/alice/1-a.pdf`);
    expect(orgStorageKey('/uploads/x.pdf', ORG)).toBe(`orgs/${ORG}/uploads/x.pdf`);
    expect(orgStorageKey(`orgs/${ORG}/uploads/x.pdf`, ORG)).toBe(`orgs/${ORG}/uploads/x.pdf`);
  });

  it('reads the owning org from a key; legacy keys are NANTA', () => {
    expect(storageKeyOrgId(`orgs/${ORG}/uploads/x.pdf`)).toBe(ORG);
    expect(storageKeyOrgId('uploads/reimbursement/bob/1-bill.jpg')).toBe(NANTA_ORG_ID);
    expect(storageKeyOrgId('orgs/')).toBeNull();
  });

  it('only lets an org see its own keys', () => {
    expect(storageKeyVisibleToOrg(`orgs/${ORG}/a.pdf`, ORG)).toBe(true);
    expect(storageKeyVisibleToOrg(`orgs/${ORG}/a.pdf`, NANTA_ORG_ID)).toBe(false);
    expect(storageKeyVisibleToOrg('uploads/a..b.pdf', NANTA_ORG_ID)).toBe(true);
    expect(storageKeyVisibleToOrg('uploads/a.pdf', ORG)).toBe(false);
  });

  it('strips the org prefix for path-shape checks', () => {
    expect(unprefixedStorageKey(`orgs/${ORG}/uploads/reimbursement/bob/x.jpg`)).toBe('uploads/reimbursement/bob/x.jpg');
    expect(unprefixedStorageKey('uploads/reimbursement/bob/x.jpg')).toBe('uploads/reimbursement/bob/x.jpg');
    expect(unprefixedStorageKey('orgs/abc')).toBe('');
  });
});

describe('quotation_sequences migration', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const m = require('../../db/migrations/20261205110000-quotation-sequences-per-org.js') as { sameColumns(a: string[], b: string[]): boolean };

  it('matches key columns exactly and in order', () => {
    expect(m.sameColumns(['sequence_date'], ['sequence_date'])).toBe(true);
    expect(m.sameColumns(['organization_id', 'sequence_date'], ['sequence_date'])).toBe(false);
    expect(m.sameColumns(['sequence_date', 'organization_id'], ['organization_id', 'sequence_date'])).toBe(false);
  });
});
