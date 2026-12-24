import { describe, expect, it } from 'vitest';
import { DEFAULT_MODULE_CATALOG, type ModuleDefinition } from '../../lib/moduleCatalog';
import { EntitlementInputError, computeEntitlements, entitledKeys, parseOverrideInput, type EntitlementOverride } from '../../lib/entitlementRules';

// The entitlement resolution order (docs/enterprise-saas-audit.md §5.1),
// covering brief tests 8–10 and 12: plan changes, individual overrides,
// expiry, and custom modules staying with their own organization.

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-17T10:00:00Z');

const custom: ModuleDefinition = {
  key: 'assetTracking', name: 'Asset tracking', description: '', category: 'Custom', version: '1.0.0', status: 'active', tier: 'custom',
  availability: 'org_specific', ownerOrganizationId: ORG_A, priceMonthly: null, dependsOn: [], navKeys: [], routePrefixes: ['/asset-tracking'], sort: 99
};
const catalog = [...DEFAULT_MODULE_CATALOG, custom];

let n = 0;
function override(partial: Partial<EntitlementOverride>): EntitlementOverride {
  return {
    id: `o${++n}`, moduleKey: 'tms', source: 'assigned', effect: 'grant', startsAt: '2026-12-01T00:00:00Z', expiresAt: null, priceMonthly: null,
    reason: 'test', createdBy: 'p@x', createdAt: '2026-12-01T00:00:00Z', revokedAt: null, revokedBy: null, ...partial
  };
}

function keys(input: { orgId?: string; planModules?: string[]; addOnModules?: string[]; overrides?: EntitlementOverride[]; catalog?: ModuleDefinition[] }) {
  return entitledKeys(
    computeEntitlements({ orgId: input.orgId ?? ORG_A, catalog: input.catalog ?? catalog, planModules: input.planModules ?? [], addOnModules: input.addOnModules ?? [], overrides: input.overrides ?? [], now: NOW })
  );
}

describe('computeEntitlements', () => {
  it('denies by default: no plan, no grants, no modules', () => {
    expect(keys({}).size).toBe(0);
  });

  it('a plan gives exactly its modules; changing the plan changes them', () => {
    expect([...keys({ planModules: ['leads', 'quotations'] })].sort()).toEqual(['leads', 'quotations']);
    expect([...keys({ planModules: ['leads', 'tms'] })].sort()).toEqual(['leads', 'tms']);
  });

  it('add-ons and assigned grants add modules outside the plan', () => {
    const got = keys({ planModules: ['leads'], addOnModules: ['expenses'], overrides: [override({ moduleKey: 'tms' })] });
    expect([...got].sort()).toEqual(['expenses', 'leads', 'tms']);
  });

  it('a restriction removes a module the plan includes, and beats any grant', () => {
    const got = keys({ planModules: ['leads', 'tms'], overrides: [override({ moduleKey: 'tms' }), override({ moduleKey: 'tms', source: 'restriction', effect: 'deny' })] });
    expect(got.has('tms')).toBe(false);
    expect(got.has('leads')).toBe(true);
  });

  it('expired, not-yet-started and revoked grants give nothing', () => {
    const got = keys({
      overrides: [
        override({ moduleKey: 'tms', source: 'promo', expiresAt: '2026-12-16T00:00:00Z' }),
        override({ moduleKey: 'expenses', startsAt: '2027-01-01T00:00:00Z' }),
        override({ moduleKey: 'support', revokedAt: '2026-12-10T00:00:00Z' })
      ]
    });
    expect(got.size).toBe(0);
  });

  it('reports when a temporary grant ends, and no end when the plan also has it', () => {
    const promo = override({ moduleKey: 'tms', source: 'promo', expiresAt: '2027-01-31T00:00:00Z' });
    expect(computeEntitlements({ orgId: ORG_A, catalog, planModules: [], addOnModules: [], overrides: [promo], now: NOW }).get('tms')?.expiresAt).toBe('2027-01-31T00:00:00Z');
    expect(computeEntitlements({ orgId: ORG_A, catalog, planModules: ['tms'], addOnModules: [], overrides: [promo], now: NOW }).get('tms')?.expiresAt).toBeNull();
  });

  it('a draft or archived module is nobody’s, whatever the plan says', () => {
    const archived = catalog.map((m) => (m.key === 'tms' ? { ...m, status: 'archived' as const } : m));
    const r = computeEntitlements({ orgId: ORG_A, catalog: archived, planModules: ['tms'], addOnModules: [], overrides: [], now: NOW }).get('tms');
    expect(r).toMatchObject({ entitled: false, blockedBy: 'not-live', sources: ['plan'] });
  });

  it('a custom module built for organization A never reaches organization B, even if granted by mistake', () => {
    const grant = override({ moduleKey: 'assetTracking', source: 'custom' });
    expect(keys({ orgId: ORG_A, overrides: [grant] }).has('assetTracking')).toBe(true);
    const b = computeEntitlements({ orgId: ORG_B, catalog, planModules: ['assetTracking'], addOnModules: [], overrides: [grant], now: NOW }).get('assetTracking');
    expect(b).toMatchObject({ entitled: false, blockedBy: 'not-owner' });
  });

  it('a module whose dependency is missing is blocked, through chains', () => {
    const chain = catalog.map((m) => (m.key === 'tms' ? { ...m, dependsOn: ['metaLeads'] } : m));
    const r = computeEntitlements({ orgId: ORG_A, catalog: chain, planModules: ['metaLeads', 'tms'], addOnModules: [], overrides: [], now: NOW });
    // metaLeads needs leads (not in the plan) → metaLeads blocked → tms blocked too.
    expect(r.get('metaLeads')).toMatchObject({ entitled: false, blockedBy: 'dependency', missingDependencies: ['leads'] });
    expect(r.get('tms')).toMatchObject({ entitled: false, blockedBy: 'dependency', missingDependencies: ['metaLeads'] });
  });

  it('ignores plan keys the Module Master does not know', () => {
    expect([...keys({ planModules: ['leads', 'retiredThing'] })]).toEqual(['leads']);
  });
});

describe('parseOverrideInput', () => {
  const known = new Set(['tms', 'leads']);
  const ok = { moduleKey: 'tms', source: 'assigned', reason: 'Agreed on the call' };

  it('accepts a grant and normalises dates', () => {
    const r = parseOverrideInput({ ...ok, expiresAt: '2027-03-31', priceMonthly: '1500' }, known, NOW);
    expect(r).toMatchObject({ moduleKey: 'tms', source: 'assigned', startsAt: null, priceMonthly: 1500 });
    expect(r.expiresAt).toBe(new Date('2027-03-31').toISOString());
  });

  it('refuses unknown modules, missing reasons, promos without expiry and backwards periods', () => {
    expect(() => parseOverrideInput({ ...ok, moduleKey: 'nope' }, known, NOW)).toThrow(EntitlementInputError);
    expect(() => parseOverrideInput({ ...ok, reason: ' ' }, known, NOW)).toThrow(/reason/);
    expect(() => parseOverrideInput({ ...ok, source: 'promo' }, known, NOW)).toThrow(/expiry/);
    expect(() => parseOverrideInput({ ...ok, startsAt: '2027-02-01', expiresAt: '2027-01-01' }, known, NOW)).toThrow(/after the start/);
    expect(() => parseOverrideInput({ ...ok, source: 'plan' }, known, NOW)).toThrow(/Pick how/);
  });

  it('a restriction carries no price', () => {
    expect(parseOverrideInput({ ...ok, source: 'restriction', priceMonthly: '99' }, known, NOW).priceMonthly).toBeNull();
  });
});
