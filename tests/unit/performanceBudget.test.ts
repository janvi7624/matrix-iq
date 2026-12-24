import { describe, expect, it } from 'vitest';
import { performance } from 'node:perf_hooks';
import { computeEntitlements } from '../../lib/entitlementRules';
import { DEFAULT_MODULE_CATALOG } from '../../lib/moduleCatalog';
import { classifyAddress } from '../../lib/infrastructure/targetGuard';
import { isWriteStatement } from '../../lib/infrastructure/writeLocks';
import { decideRoute } from '../../lib/infrastructure/databaseRouter';
import { auditHash, verifyChain, type ChainedRow } from '../../lib/platform/auditChain';
import { revenueReport, type RevenueInvoice } from '../../lib/platform/revenueRules';
import { EXPECTED_SCHEMA_VERSION } from '../../lib/infrastructure/schemaVersion';

// Phase 9 — performance budgets for code that runs on every request or over
// every row (docs/enterprise-saas-audit.md §17; brief Phase 9 "Performance
// tests"). Each runs far more work than one request needs and must finish
// well inside a generous budget: a budget ~10× the time measured on a
// development machine, so the test catches an accidental quadratic loop or a
// per-call recompilation, not normal machine-to-machine variance. These are
// not load tests: they never touch a database or the network.

function timed(fn: () => void): number {
  fn(); // warm up
  const start = performance.now();
  fn();
  return performance.now() - start;
}

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('performance budgets', () => {
  it('entitlements: 2,000 resolutions of the whole catalog with 200 overrides < 3 s', () => {
    const keys = DEFAULT_MODULE_CATALOG.map((m) => m.key);
    const overrides = Array.from({ length: 200 }, (_, i) => ({
      id: `o${i}`, moduleKey: keys[i % keys.length], source: 'assigned' as const, effect: i % 7 ? ('grant' as const) : ('deny' as const),
      startsAt: '2026-01-01T00:00:00Z', expiresAt: i % 3 ? null : '2027-01-01T00:00:00Z', priceMonthly: null, reason: 'x', createdBy: 'x', createdAt: '2026-01-01T00:00:00Z', revokedAt: null, revokedBy: null
    }));
    const now = new Date('2026-12-17T00:00:00Z');
    const ms = timed(() => {
      for (let i = 0; i < 2000; i++) computeEntitlements({ orgId: ORG, catalog: DEFAULT_MODULE_CATALOG, planModules: keys.slice(0, 20), addOnModules: keys.slice(20, 25), overrides, now });
    });
    expect(ms).toBeLessThan(3000);
  });

  it('SSRF guard: 100,000 address classifications < 2 s', () => {
    const ips = ['52.1.2.3', '10.0.0.1', '::ffff:a9fe:a9fe', '2600:1f18::1', '0:0:0:0:0:0:0:1', '64:ff9b::7f00:1', 'fd00:ec2::254', '169.254.169.254'];
    const ms = timed(() => {
      for (let i = 0; i < 100_000; i++) classifyAddress(ips[i % ips.length]);
    });
    expect(ms).toBeLessThan(2000);
  });

  it('write guard: 200,000 statement checks < 1 s (runs on every query)', () => {
    const sql = ['SELECT * FROM users WHERE id = $1', 'INSERT INTO leads (a) VALUES (1)', 'WITH x AS (SELECT 1) UPDATE t SET a = 1', '  update t set a=1'];
    const ms = timed(() => {
      for (let i = 0; i < 200_000; i++) isWriteStatement(sql[i % sql.length]);
    });
    expect(ms).toBeLessThan(1000);
  });

  it('database routing: 500,000 decisions over 1,000 dedicated organizations < 1 s (runs on every query)', () => {
    const snapshot = new Map(
      Array.from({ length: 1000 }, (_, i) => {
        const id = `${String(i).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
        return [id, { orgId: id, version: 1, host: 'h', port: 5432, database: 'd', username: 'u', secretRef: 'env:X', caCertRef: null, tlsMode: 'verify-full' as const, allowPrivateNetwork: false, poolMax: 2, statementTimeoutMs: 1000, schemaVersion: EXPECTED_SCHEMA_VERSION }];
      })
    );
    const ids = [...snapshot.keys(), ORG];
    const ms = timed(() => {
      for (let i = 0; i < 500_000; i++) decideRoute({ enabled: true, context: { orgId: ids[i % ids.length] }, requestOrgId: null, snapshot });
    });
    expect(ms).toBeLessThan(1000);
  });

  it('audit chain: verifying 20,000 entries < 3 s', () => {
    const rows: ChainedRow[] = [];
    for (let i = 1; i <= 20_000; i++) {
      const content = { at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), actorId: null, actorEmail: 'o@x', organizationId: ORG, action: 'Organization updated', details: { i, field: 'name' }, ip: '' };
      const prevHash = rows[i - 2]?.hash ?? '';
      rows.push({ ...content, seq: i, prevHash, hash: auditHash(i, prevHash, content) });
    }
    const start = performance.now();
    expect(verifyChain(rows).ok).toBe(true);
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it('revenue report: 20,000 invoices with 80,000 lines and 20,000 payments over 24 months < 2 s', () => {
    const invoices: RevenueInvoice[] = Array.from({ length: 20_000 }, (_, i) => ({
      id: `i${i}`, organization_id: `o${i % 300}`, organization_name: `Org ${i % 300}`, kind: 'subscription', status: i % 3 ? 'paid' : 'issued',
      invoice_date: `2026-${String((i % 12) + 1).padStart(2, '0')}-05`, created_at: '2026-01-05', due_date: '2026-06-01', amount: 1000, total: 1180, amount_paid: i % 3 ? 1180 : 0
    }));
    const lines = invoices.flatMap((inv) => (['plan', 'addon', 'infrastructure', 'maintenance'] as const).map((kind) => ({ invoice_id: inv.id, kind, amount: 250 })));
    const payments = invoices.filter((i) => i.status === 'paid').map((i) => ({ invoice_id: i.id, amount: 1180, status: 'verified' as const, verified_at: '2026-07-01' }));
    const months = Array.from({ length: 24 }, (_, k) => `${2025 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`);
    let total = 0;
    const ms = timed(() => {
      total = revenueReport({ invoices, lines, payments, months, today: '2026-12-17' }).totals.invoicedTotal;
    });
    expect(total).toBe(20_000_000);
    expect(ms).toBeLessThan(2000);
  });
});
