import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { NextRequest } from 'next/server';
import { EXPECTED_SCHEMA_VERSION } from '../../lib/infrastructure/schemaVersion';
import type { DatabaseTarget } from '../../lib/infrastructure/databaseConfigStore';

// Phase 9 — brief §16 items 11 and 18, which no earlier test covered end to
// end (docs/enterprise-saas-audit.md §17):
//   11. An organization's Super Admin cannot reach Platform administration.
//   18. Background jobs use the correct tenant database.

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SECRET = 'brief-tests-secret';

// The fake shared database is installed before any import can load lib/db,
// so nothing in this file can reach a real database.
const hoisted = vi.hoisted(() => {
  // lib/db decides once, when first loaded, whether it routes by organization.
  process.env.DEDICATED_DATABASES = 'on';
  process.env.TENANT_SCOPING = 'enforce';
  return { queries: [] as { bundle: string; sql: string }[] };
});

const env = { ...process.env };
beforeAll(() => {
  process.env.ADMIN_SESSION_SECRET = SECRET;
  // The Platform falls back to the same secret: only its signing domain keeps the two apart.
  delete process.env.PLATFORM_SESSION_SECRET;
});
afterAll(() => {
  process.env = env;
});

describe('11. an organization Super Admin cannot reach Platform administration', () => {
  async function orgSuperAdminToken() {
    const { createSessionToken } = await import('../../lib/auth');
    return createSessionToken({ id: '33333333-3333-4333-8333-333333333333', username: 'boss', role: 'superadmin', isPrivileged: true, organizationId: ORG_A, sessionEpoch: Date.now() });
  }

  it('with its own session cookie: Platform pages go to the Platform login, Platform APIs answer 401', async () => {
    const { proxy } = await import('../../proxy');
    const { SESSION_COOKIE } = await import('../../lib/auth');
    const cookie = `${SESSION_COOKIE}=${await orgSuperAdminToken()}`;
    const page = await proxy(new NextRequest('http://localhost/platform/organizations', { headers: { cookie } }));
    expect(page.status).toBe(307);
    expect(page.headers.get('location')).toMatch(/\/platform\/login$/);
    for (const path of ['/api/platform/organizations', '/api/platform/team', '/api/platform/audit/verify', '/api/platform/auth/step-up']) {
      const api = await proxy(new NextRequest(`http://localhost${path}`, { method: 'POST', headers: { cookie } }));
      expect(api.status, path).toBe(401);
    }
  });

  it('its token copied into the Platform cookie is still refused (separate signing domain)', async () => {
    const { proxy } = await import('../../proxy');
    const { PLATFORM_COOKIE, verifyPlatformToken } = await import('../../lib/platform/session');
    const token = await orgSuperAdminToken();
    expect(await verifyPlatformToken(token)).toBeNull();
    const api = await proxy(new NextRequest('http://localhost/api/platform/organizations', { headers: { cookie: `${PLATFORM_COOKIE}=${token}` } }));
    expect(api.status).toBe(401);
  });

  it('the Platform route check refuses it too, behind the proxy', async () => {
    const { platformRoute } = await import('../../lib/platform/routeAuth');
    const { SESSION_COOKIE } = await import('../../lib/auth');
    const res = await platformRoute(new NextRequest('http://localhost/api/platform/organizations', { headers: { cookie: `${SESSION_COOKIE}=${await orgSuperAdminToken()}` } }), 'viewOrganizations');
    expect((res as Response).status).toBe(401);
  }, 30_000);
});

/* ------------------------------ 18. jobs ------------------------------ */

type FakeBundle = { sequelize: { name: string; query: (sql: string) => Promise<unknown> }; Sequelize: object };
const queries = hoisted.queries;
function fakeBundle(name: string): FakeBundle {
  return {
    Sequelize: {},
    sequelize: {
      name,
      query: async (sql: string) => {
        queries.push({ bundle: name, sql });
        if (/FROM organizations WHERE status IN/.test(sql)) return [{ id: ORG_A }, { id: ORG_B }];
        return [{ served_by: name }];
      }
    }
  };
}
const shared = fakeBundle('shared');
(globalThis as { __nantaDb?: unknown }).__nantaDb = shared;
const dedicatedA = fakeBundle('dedicated-A');
const targetA: DatabaseTarget = {
  orgId: ORG_A, version: 1, host: 'db.example.com', port: 5432, database: 'acme', username: 'u', secretRef: 'env:ACME_DB_PASSWORD',
  caCertRef: null, tlsMode: 'verify-full', allowPrivateNetwork: false, poolMax: 2, statementTimeoutMs: 30000, schemaVersion: EXPECTED_SCHEMA_VERSION
};

vi.mock('../../lib/infrastructure/writeLocks', async (orig) => ({
  ...(await orig<typeof import('../../lib/infrastructure/writeLocks')>()),
  orgWriteLock: async () => null
}));

describe('18. background jobs use the correct tenant database', () => {
  afterAll(() => {
    delete (globalThis as { __nantaDb?: unknown }).__nantaDb;
  });

  it('each organization’s run queries its own database: A its dedicated one, B the shared one', async () => {
    const router = await import('../../lib/infrastructure/databaseRouter');
    router.__resetRouterForTests({ loadTargets: async () => [targetA], factory: () => ({ bundle: dedicatedA as never, close: async () => undefined }) });
    const { forEachJobOrganization } = await import('../../lib/tenant/jobs');
    const { sequelize } = await import('../../lib/db');
    const { currentOrgId } = await import('../../lib/tenant/context');
    queries.length = 0;
    const results = await forEachJobOrganization('brief-18', async () => {
      const [row] = (await sequelize.query('SELECT 1 AS job_query')) as { served_by: string }[];
      return { org: currentOrgId(), servedBy: row.served_by };
    });
    expect(results).toEqual([
      { orgId: ORG_A, result: { org: ORG_A, servedBy: 'dedicated-A' } },
      { orgId: ORG_B, result: { org: ORG_B, servedBy: 'shared' } }
    ]);
    // The organization list itself is control-plane work on the shared database.
    expect(queries.find((q) => /FROM organizations/.test(q.sql))?.bundle).toBe('shared');
    expect(queries.filter((q) => q.sql === 'SELECT 1 AS job_query').map((q) => q.bundle)).toEqual(['dedicated-A', 'shared']);
  });

  it('if routing can’t be loaded, a dedicated organization’s job fails instead of reaching the shared database', async () => {
    const router = await import('../../lib/infrastructure/databaseRouter');
    router.__resetRouterForTests({
      loadTargets: async () => {
        throw new Error('control plane down');
      },
      factory: () => ({ bundle: dedicatedA as never, close: async () => undefined })
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { forEachJobOrganization } = await import('../../lib/tenant/jobs');
    const { sequelize } = await import('../../lib/db');
    queries.length = 0;
    const results = await forEachJobOrganization('brief-18', async () => sequelize.query('SELECT 1 AS job_query'));
    expect(results.every((r) => r.error && !r.result)).toBe(true);
    expect(queries.filter((q) => q.sql === 'SELECT 1 AS job_query')).toEqual([]);
  });
});
