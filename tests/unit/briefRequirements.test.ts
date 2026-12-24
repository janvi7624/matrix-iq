/**
 * Traceability for the 20 tests the enterprise brief requires (§16).
 *
 * Each requirement names the test file(s) that prove it and a phrase from the
 * test's name. This file fails when a proving test is renamed, moved or
 * deleted, so the list cannot quietly drift away from the suite. The tests
 * themselves run in their own files; this one only checks that they exist.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'tests', 'unit');

type Evidence = { file: string; test: string };

const BRIEF: Array<{ n: number; requirement: string; evidence: Evidence[]; note?: string }> = [
  { n: 1, requirement: 'Organization A cannot access Organization B data', evidence: [
    { file: 'tenantHooks.test.ts', test: 'filters a find by the running organization' },
    { file: 'tenantIsolation.db.test.ts', test: 'org B cannot find org A rows, by list or by primary key' },
  ], note: 'the .db test needs TEST_DATABASE_URL' },
  { n: 2, requirement: 'Shared database scoping remains correct', evidence: [
    { file: 'tenantScoping.test.ts', test: 'adds the org as the whole where' },
  ] },
  { n: 3, requirement: 'Dedicated database routing works', evidence: [
    { file: 'databaseRouter.test.ts', test: 'routes an active dedicated organization' },
  ] },
  { n: 4, requirement: 'Organization A cannot access Organization B database', evidence: [
    { file: 'databaseRouter.test.ts', test: 'never trusts a client-made header' },
  ] },
  { n: 5, requirement: 'Invalid database configuration fails securely', evidence: [
    { file: 'databaseRouter.test.ts', test: 'refuses an active database whose schema is behind' },
  ] },
  { n: 6, requirement: 'Failed connections do not expose credentials', evidence: [
    { file: 'ssrfAndCredentialLeak.test.ts', test: 'a failed connection test reports, logs and returns no password' },
  ] },
  { n: 7, requirement: 'Disabled modules cannot be accessed through APIs', evidence: [
    { file: 'entitlementEnforcement.test.ts', test: 'refuses an API call into a module' },
  ] },
  { n: 8, requirement: 'Plan changes update entitlements correctly', evidence: [
    { file: 'entitlementRules.test.ts', test: 'a plan gives exactly its modules' },
  ] },
  { n: 9, requirement: 'Individual module overrides work', evidence: [
    { file: 'entitlementRules.test.ts', test: 'add-ons and assigned grants add modules outside the plan' },
  ] },
  { n: 10, requirement: 'Expired modules become inaccessible', evidence: [
    { file: 'entitlementRules.test.ts', test: 'expired, not-yet-started and revoked grants give nothing' },
  ] },
  { n: 11, requirement: 'Organization Super Admin cannot access platform administration', evidence: [
    { file: 'briefPlatformAndJobs.test.ts', test: 'its token copied into the Platform cookie is still refused' },
  ] },
  { n: 12, requirement: 'Custom modules remain organization-isolated', evidence: [
    { file: 'entitlementRules.test.ts', test: 'a custom module built for organization A never reaches organization B' },
  ] },
  { n: 13, requirement: 'One-time customization charges do not become recurring charges', evidence: [
    { file: 'invoiceRules.test.ts', test: 'the ₹35,000 development fee is not on it' },
    { file: 'invoiceRules.test.ts', test: 'the subscription generator has no input through which a one-time fee could enter' },
  ] },
  { n: 14, requirement: 'Database migration preserves data integrity', evidence: [
    { file: 'dbMigrationRunner.test.ts', test: 'copies, verifies, cuts over and rolls back' },
  ] },
  { n: 15, requirement: 'Failed migration supports rollback', evidence: [
    { file: 'dbMigrationRunner.test.ts', test: 'a failed copy removes what it wrote' },
    { file: 'dbMigrationRunner.test.ts', test: 'a failed rollback stays locked' },
  ] },
  { n: 16, requirement: 'AWS role assumption uses the correct organization configuration', evidence: [
    { file: 'orgStorage.test.ts', test: 'every request names the bucket owner' },
  ], note: 'adapted: AWS is limited to S3 storage, so no STS role assumption is built; the per-organization storage configuration is tested instead' },
  { n: 17, requirement: 'File access remains tenant-isolated', evidence: [
    { file: 'orgStorage.test.ts', test: "another organization's key is never fetched" },
    { file: 'customizationIsolation.test.ts', test: 'getFile never serves one' },
  ] },
  { n: 18, requirement: 'Background jobs use the correct tenant database', evidence: [
    { file: 'briefPlatformAndJobs.test.ts', test: 'each organization’s run queries its own database' },
  ] },
  { n: 19, requirement: 'Platform audit records sensitive changes', evidence: [
    { file: 'securityHardening.test.ts', test: 'chains every entry under a lock, and the stored log verifies' },
    { file: 'infraBillingGenerate.test.ts', test: 'PUT validates, saves at the expected version and audits' },
  ] },
  { n: 20, requirement: 'Existing MatrixIQ functionality remains operational', evidence: [
    { file: 'rawSqlOrgScope.test.ts', test: 'no unreviewed dynamic SQL' },
  ], note: 'the whole suite is the regression test; this entry also checks the suite has not shrunk' },
];

describe('the brief’s 20 required tests are all present', () => {
  it('lists each requirement once, numbered 1–20', () => {
    expect(BRIEF.map((r) => r.n)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  for (const req of BRIEF) {
    it(`${req.n}. ${req.requirement}`, () => {
      expect(req.evidence.length).toBeGreaterThan(0);
      for (const { file, test } of req.evidence) {
        const path = join(DIR, file);
        expect(existsSync(path), `${file} is missing`).toBe(true);
        const source = readFileSync(path, 'utf8');
        const named = new RegExp(`\\bit(?:\\.\\w+)?\\(\\s*['"\`][^'"\`]*${escape(test)}`);
        expect(named.test(source), `${file} has no test named "…${test}…"`).toBe(true);
      }
    });
  }

  it('the suite cannot reach the app database: DATABASE_URL points nowhere while tests run', () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.port).toBe('1');
    expect(url.pathname).toBe('/unit_tests_never_connect');
  });

  it('the regression suite has not shrunk', () => {
    const files = readdirSync(DIR).filter((f) => /\.test\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(220);
  });
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
