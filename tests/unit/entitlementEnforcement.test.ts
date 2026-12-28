import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { DEFAULT_MODULE_CATALOG } from '../../lib/moduleCatalog';
import { computeEntitlements } from '../../lib/entitlementRules';

// Enforcement of module entitlements (docs/enterprise-saas-audit.md §5.1):
// the decision in each MODULE_ENTITLEMENTS mode, the request gate every
// authenticated API passes through, and jobs skipping organizations.
// Brief tests 7 (disabled modules unreachable through APIs) and 11 (an org
// admin's permissions cannot widen the plan) rest on these.

const ORG_STARTER = '11111111-1111-4111-8111-111111111111';
const ORG_FULL = '22222222-2222-4222-8222-222222222222';
const PLAN: Record<string, string[]> = { [ORG_STARTER]: ['leads', 'quotations', 'projects', 'tasks', 'dailyReports', 'attendance'], [ORG_FULL]: DEFAULT_MODULE_CATALOG.map((m) => m.key) };
const failing = { value: false };

vi.mock('../../lib/platform/entitlementStore', () => ({
  listModules: async () => {
    if (failing.value) throw new Error('relation "platform_modules" does not exist');
    return DEFAULT_MODULE_CATALOG;
  },
  resolveOrgEntitlements: async (orgId: string) => {
    if (failing.value) throw new Error('relation "platform_modules" does not exist');
    return computeEntitlements({ orgId, catalog: DEFAULT_MODULE_CATALOG, planModules: PLAN[orgId] ?? [], addOnModules: [], overrides: [], now: new Date() });
  }
}));
vi.mock('../../lib/tenant/requestOrg', () => ({
  requestOrgId: async () => null,
  userOrganizationId: async (userId: string) => (userId === 'starter-user' ? ORG_STARTER : userId === 'full-user' ? ORG_FULL : null)
}));
vi.mock('../../lib/db', () => ({ sequelize: { query: vi.fn(async () => [{ id: ORG_STARTER }, { id: ORG_FULL }]) }, db: {}, isUuid: () => true }));

import { blockedPrefixesForOrg, checkNavKeyEntitlement, checkPathEntitlement, filterEntitledTiles, jobEntitled } from '../../lib/entitlements';
import { entitlementRequestGate } from '../../lib/entitlementGate';
import { SESSION_COOKIE, createSessionToken, registerRequestGate, getSessionFromRequest, type SessionPayload } from '../../lib/auth';
import { forEachJobOrganization } from '../../lib/tenant/jobs';

beforeEach(() => {
  failing.value = false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('TENANT_SCOPING', 'enforce');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const request = (path: string) => ({ nextUrl: { pathname: path }, cookies: { get: () => undefined } }) as unknown as NextRequest;
const session = (sub: string) => ({ sub, username: sub, role: 'user', isPrivileged: false }) as unknown as SessionPayload;

describe('decisions by mode', () => {
  it('enforce: a Starter organization cannot reach a module outside its plan, page or API', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    expect(await checkPathEntitlement(ORG_STARTER, '/api/tms/projects')).toMatchObject({ allowed: false, moduleKey: 'tms', entitled: false });
    expect(await checkPathEntitlement(ORG_STARTER, '/tms/projects')).toMatchObject({ allowed: false });
    expect(await checkPathEntitlement(ORG_STARTER, '/api/leads')).toMatchObject({ allowed: true, moduleKey: 'leads' });
    expect(await checkPathEntitlement(ORG_FULL, '/api/tms/projects')).toMatchObject({ allowed: true });
  });

  it('core paths are always allowed', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    expect(await checkPathEntitlement(ORG_STARTER, '/api/sidebar')).toEqual({ allowed: true, moduleKey: null, entitled: true });
    expect(await checkPathEntitlement(null, '/api/auth/me')).toMatchObject({ allowed: true });
  });

  it('observe: works the decision out, logs a would-be denial, allows', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'observe');
    expect(await checkPathEntitlement(ORG_STARTER, '/api/accounts/payments')).toMatchObject({ allowed: true, moduleKey: 'accounts', entitled: false });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('would deny module "accounts"'));
  });

  it('off: no checks', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'off');
    expect(await checkPathEntitlement(ORG_STARTER, '/api/accounts')).toMatchObject({ allowed: true });
  });

  it('fails closed when entitlements cannot be read in enforce mode, open (logged) in observe', async () => {
    failing.value = true;
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    expect((await checkPathEntitlement(ORG_FULL, '/api/leads')).allowed).toBe(false);
    vi.stubEnv('MODULE_ENTITLEMENTS', 'observe');
    expect((await checkPathEntitlement(ORG_FULL, '/api/leads')).allowed).toBe(true);
  });

  it('enforce: no organization means no module access', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    expect((await checkPathEntitlement(null, '/api/leads')).allowed).toBe(false);
  });

  it('nav tiles follow the same rule (step 0 of isModuleAccessAllowed)', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    expect((await checkNavKeyEntitlement('tms-projects', ORG_STARTER)).allowed).toBe(false);
    expect((await checkNavKeyEntitlement('leads', ORG_STARTER)).allowed).toBe(true);
    expect((await checkNavKeyEntitlement('user-management', ORG_STARTER)).allowed).toBe(true);
    expect((await checkNavKeyEntitlement('custom:visitors', ORG_STARTER)).allowed).toBe(false);
  });

  it.each(['off', 'observe', 'enforce'])('a module off for the organization is hidden in mode %s', async (mode) => {
    vi.stubEnv('MODULE_ENTITLEMENTS', mode);
    const tiles = [{ key: 'leads' }, { key: 'interior-design' }, { key: 'interior-catalogue' }];
    expect(await filterEntitledTiles(tiles, ORG_STARTER)).toEqual([{ key: 'leads' }]);
    expect(await filterEntitledTiles(tiles, ORG_FULL)).toEqual(tiles);
  });

  it('keeps the menu when entitlements cannot be read, unless enforcing', async () => {
    failing.value = true;
    vi.stubEnv('MODULE_ENTITLEMENTS', 'observe');
    expect((await checkNavKeyEntitlement('leads', ORG_FULL)).allowed).toBe(true);
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    expect((await checkNavKeyEntitlement('leads', ORG_FULL)).allowed).toBe(false);
  });

  it.each(['observe', 'enforce'])('the client route gate gets the pages of missing modules in mode %s', async (mode) => {
    vi.stubEnv('MODULE_ENTITLEMENTS', mode);
    const blocked = await blockedPrefixesForOrg(ORG_STARTER);
    expect(blocked).toContain('/tms');
    expect(blocked).not.toContain('/leads');
    expect(blocked.some((p) => p.startsWith('/api/'))).toBe(false);
  });
});

describe('request gate (lib/auth.ts getSessionFromRequest)', () => {
  it('refuses an API call into a module the user’s organization does not have', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    expect(await entitlementRequestGate(request('/api/accounts/payments'), session('starter-user'))).toBe(false);
    expect(await entitlementRequestGate(request('/api/accounts/payments'), session('full-user'))).toBe(true);
    expect(await entitlementRequestGate(request('/api/profile'), session('starter-user'))).toBe(true);
  });

  it('decides the organization from the user, never from the token claim', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    const forged = { ...session('starter-user'), orgId: ORG_FULL } as SessionPayload;
    expect(await entitlementRequestGate(request('/api/tms/projects'), forged)).toBe(false);
  });

  it('a registered gate turns a valid session into no session, and only for the paths it refuses', async () => {
    vi.stubEnv('ADMIN_SESSION_SECRET', 'test-secret-for-gate-0123456789abcdef');
    const token = await createSessionToken({ id: 'starter-user', username: 'starter', role: 'user', isPrivileged: false, sessionEpoch: Date.now() } as never);
    const withCookie = (path: string) => ({ nextUrl: { pathname: path }, cookies: { get: (n: string) => (n === SESSION_COOKIE ? { value: token } : undefined) } }) as unknown as NextRequest;
    const before = new Map(globalThis.__mxRequestGates ?? []);
    try {
      globalThis.__mxRequestGates = new Map();
      registerRequestGate('module-entitlements', entitlementRequestGate);
      vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
      expect(await getSessionFromRequest(withCookie('/api/tms/projects'))).toBeNull();
      expect((await getSessionFromRequest(withCookie('/api/leads')))?.sub).toBe('starter-user');
    } finally {
      globalThis.__mxRequestGates = before;
    }
  });
});

describe('background jobs', () => {
  it('skip organizations not entitled to the job’s module (enforce), run the rest', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
    const ran: string[] = [];
    const { currentOrgId } = await import('../../lib/tenant/context');
    const results = await forEachJobOrganization('test', async () => { ran.push(currentOrgId()!); return 'done'; }, { module: 'partnerPortal' });
    expect(ran).toEqual([ORG_FULL]);
    expect(results.find((r) => r.orgId === ORG_STARTER)?.skipped).toMatch(/partnerPortal/);
  });

  it('observe: logs and still runs every organization', async () => {
    vi.stubEnv('MODULE_ENTITLEMENTS', 'observe');
    expect(await jobEntitled(ORG_STARTER, 'partnerPortal', 'test')).toBe(true);
  });
});
