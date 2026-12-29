import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import { runAsOrg, runUnscoped } from '../../lib/tenant/context';
import { ORG_HEADER, ORG_SIGNATURE_HEADER, signOrgHeader, trustedOrgHeaders } from '../../lib/tenant/orgHeader';
import { trustedOrgFromHeaders, verifyOrgSignature } from '../../lib/infrastructure/requestOrgHeader';
import { routedProxies } from '../../lib/infrastructure/routedProxies';
import { EXPECTED_SCHEMA_VERSION } from '../../lib/infrastructure/schemaVersion';
import { DatabaseUnavailableError } from '../../lib/infrastructure/poolRegistry';
import type { DatabaseTarget } from '../../lib/infrastructure/databaseConfigStore';

// Phase 4 — which database a unit of work reaches (docs/enterprise-saas-audit.md §12).
// No real database: the shared and dedicated "bundles" are fakes; the request
// store is Next's real one, so a Next upgrade that changes it fails here.

// Next's server sets this global at boot; its request store needs it.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SECRET = 'test-session-secret';

type FakeBundle = { sequelize: { name: string; query: (...a: unknown[]) => Promise<unknown> }; Sequelize: object; User: { name: string } };
function fakeBundle(name: string, rows: unknown[] = []): FakeBundle {
  const sequelize = {
    name,
    query: vi.fn(async function (this: unknown) {
      return rows.length ? rows : [{ who: name, boundTo: (this as { name?: string })?.name }];
    })
  };
  return { sequelize, Sequelize: {}, User: { name: `${name}.User` } };
}

const shared = fakeBundle('shared');
const dedicatedA = fakeBundle('A', [{ organization_id: ORG_A }]);
const targetA: DatabaseTarget = {
  orgId: ORG_A, version: 1, host: 'db.example.com', port: 5432, database: 'acme', username: 'u', secretRef: 'env:ACME_DB_PASSWORD',
  caCertRef: null, tlsMode: 'verify-full', allowPrivateNetwork: false, poolMax: 2, statementTimeoutMs: 30000, schemaVersion: EXPECTED_SCHEMA_VERSION
};

const env = { ...process.env };
beforeAll(() => {
  (globalThis as { __nantaDb?: unknown }).__nantaDb = shared;
  process.env.ADMIN_SESSION_SECRET = SECRET;
});
afterAll(() => {
  process.env = env;
  delete (globalThis as { __nantaDb?: unknown }).__nantaDb;
});

async function router(targets: DatabaseTarget[] = [targetA]) {
  const mod = await import('../../lib/infrastructure/databaseRouter');
  mod.__resetRouterForTests({ loadTargets: async () => targets, factory: (t) => ({ bundle: (t.orgId === ORG_A ? dedicatedA : fakeBundle(t.orgId)) as never, close: async () => undefined }) });
  return mod;
}

async function inRequest<T>(headers: Record<string, string>, fn: () => T): Promise<T> {
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
  return workUnitAsyncStorage.run({ type: 'request', headers: new Headers(headers) } as never, fn);
}

describe('decideRoute', () => {
  it('covers every branch', async () => {
    const { decideRoute } = await import('../../lib/infrastructure/databaseRouter');
    const snapshot = new Map([[ORG_A, targetA]]);
    expect(decideRoute({ enabled: false, context: { orgId: ORG_A }, requestOrgId: null, snapshot })).toEqual({ kind: 'shared' });
    expect(decideRoute({ enabled: true, context: { orgId: null, unscoped: true }, requestOrgId: ORG_A, snapshot })).toEqual({ kind: 'shared' });
    expect(decideRoute({ enabled: true, context: undefined, requestOrgId: null, snapshot })).toEqual({ kind: 'shared' });
    expect(decideRoute({ enabled: true, context: { orgId: ORG_A }, requestOrgId: null, snapshot })).toEqual({ kind: 'dedicated', target: targetA });
    expect(decideRoute({ enabled: true, context: undefined, requestOrgId: ORG_A, snapshot })).toEqual({ kind: 'dedicated', target: targetA });
    // The job/script context wins over the request header.
    expect(decideRoute({ enabled: true, context: { orgId: ORG_B }, requestOrgId: ORG_A, snapshot })).toEqual({ kind: 'shared' });
    expect(decideRoute({ enabled: true, context: { orgId: ORG_A }, requestOrgId: null, snapshot: null })).toEqual({ kind: 'not-ready', orgId: ORG_A });
    const behind = new Map([[ORG_A, { ...targetA, schemaVersion: '20200101000000-old.js' }]]);
    expect(decideRoute({ enabled: true, context: { orgId: ORG_A }, requestOrgId: null, snapshot: behind })).toEqual({ kind: 'schema-behind', orgId: ORG_A });
  });
});

describe('resolveBundle', () => {
  beforeEach(() => {
    process.env.DEDICATED_DATABASES = 'on';
  });

  it('with the flag off, everything uses the shared database', async () => {
    process.env.DEDICATED_DATABASES = '';
    const { resolveBundle, ensureRoutingSnapshot } = await router();
    await ensureRoutingSnapshot();
    expect(runAsOrg(ORG_A, resolveBundle)).toBe(shared);
  });

  it('fails closed for organization work before the snapshot has loaded, but not for unscoped work', async () => {
    const { resolveBundle, RoutingNotReadyError } = await router();
    expect(() => runAsOrg(ORG_B, resolveBundle)).toThrow(RoutingNotReadyError);
    expect(runUnscoped(resolveBundle)).toBe(shared);
    expect(resolveBundle()).toBe(shared); // no organization at all
  });

  it('routes an active dedicated organization to its own database and every other one to the shared database', async () => {
    const { resolveBundle, ensureRoutingSnapshot, isDedicatedOrg } = await router();
    await ensureRoutingSnapshot();
    expect(runAsOrg(ORG_A, resolveBundle)).toBe(dedicatedA);
    expect(runAsOrg(ORG_B, resolveBundle)).toBe(shared);
    expect(runUnscoped(resolveBundle)).toBe(shared);
    expect(isDedicatedOrg(ORG_A)).toBe(true);
    expect(isDedicatedOrg(ORG_B)).toBe(false);
  });

  it('reads the organization from the signed request header set by proxy.ts', async () => {
    const { resolveBundle, ensureRoutingSnapshot } = await router();
    await ensureRoutingSnapshot();
    const signed = { [ORG_HEADER]: ORG_A, [ORG_SIGNATURE_HEADER]: await signOrgHeader(ORG_A, SECRET) };
    expect(await inRequest(signed, resolveBundle)).toBe(dedicatedA);
  });

  it('never trusts a client-made header: unsigned or wrongly signed means no organization', async () => {
    const { resolveBundle, ensureRoutingSnapshot } = await router();
    await ensureRoutingSnapshot();
    expect(await inRequest({ [ORG_HEADER]: ORG_A }, resolveBundle)).toBe(shared);
    expect(await inRequest({ [ORG_HEADER]: ORG_A, [ORG_SIGNATURE_HEADER]: await signOrgHeader(ORG_A, 'guessed') }, resolveBundle)).toBe(shared);
    // A signature for B replayed with A's id.
    expect(await inRequest({ [ORG_HEADER]: ORG_A, [ORG_SIGNATURE_HEADER]: await signOrgHeader(ORG_B, SECRET) }, resolveBundle)).toBe(shared);
  });

  it('refuses an active database whose schema is behind this build (never falls back to shared)', async () => {
    const { resolveBundle, ensureRoutingSnapshot } = await router([{ ...targetA, schemaVersion: '20200101000000-old.js' }]);
    await ensureRoutingSnapshot();
    expect(() => runAsOrg(ORG_A, resolveBundle)).toThrow(DatabaseUnavailableError);
  });

  it('refuses an organisation database that has every migration except the newest one', async () => {
    const [before, newest] = readdirSync('db/migrations').filter((f) => f.endsWith('.js')).sort().slice(-2);
    const { resolveBundle, ensureRoutingSnapshot } = await router([{ ...targetA, schemaVersion: before }]);
    await ensureRoutingSnapshot();
    expect(() => runAsOrg(ORG_A, resolveBundle)).toThrow(DatabaseUnavailableError);

    const after = await router([{ ...targetA, schemaVersion: newest }]);
    await after.ensureRoutingSnapshot();
    expect(runAsOrg(ORG_A, after.resolveBundle)).toBe(dedicatedA);
  });

  it('keeps the previous snapshot when a refresh fails', async () => {
    const mod = await import('../../lib/infrastructure/databaseRouter');
    let calls = 0;
    mod.__resetRouterForTests({
      loadTargets: async () => {
        calls += 1;
        if (calls > 1) throw new Error('control plane down');
        return [targetA];
      },
      factory: () => ({ bundle: dedicatedA as never, close: async () => undefined })
    });
    await mod.ensureRoutingSnapshot();
    await expect(mod.refreshRoutingSnapshot()).rejects.toThrow('control plane down');
    expect(runAsOrg(ORG_A, mod.resolveBundle)).toBe(dedicatedA);

    // With no snapshot at all, a failed load leaves organization work refused.
    mod.__resetRouterForTests({ loadTargets: async () => { throw new Error('control plane down'); } });
    await expect(mod.ensureRoutingSnapshot()).rejects.toThrow('control plane down');
    expect(() => runAsOrg(ORG_A, mod.resolveBundle)).toThrow(mod.RoutingNotReadyError);
  });
});

describe('the request-organization header', () => {
  it('proxy.ts strips client copies and sets a signed pair from the verified session', async () => {
    const client = new Headers({ [ORG_HEADER]: ORG_B, [ORG_SIGNATURE_HEADER]: 'f'.repeat(64), cookie: 'x=1' });
    const out = await trustedOrgHeaders(client, ORG_A, SECRET);
    expect(out.get(ORG_HEADER)).toBe(ORG_A);
    expect(verifyOrgSignature(ORG_A, out.get(ORG_SIGNATURE_HEADER)!, SECRET)).toBe(true);
    expect(out.get('cookie')).toBe('x=1');
    const anonymous = await trustedOrgHeaders(client, null, SECRET);
    expect(anonymous.has(ORG_HEADER)).toBe(false);
    expect(anonymous.has(ORG_SIGNATURE_HEADER)).toBe(false);
  });

  it('accepts only a well-formed id with a valid signature', async () => {
    const sig = await signOrgHeader(ORG_A, SECRET);
    const h = (o: Record<string, string>) => new Headers(o);
    expect(trustedOrgFromHeaders(h({ [ORG_HEADER]: ORG_A, [ORG_SIGNATURE_HEADER]: sig }), SECRET)).toBe(ORG_A);
    expect(trustedOrgFromHeaders(h({ [ORG_HEADER]: ORG_A, [ORG_SIGNATURE_HEADER]: sig }), undefined)).toBeNull();
    expect(trustedOrgFromHeaders(h({ [ORG_HEADER]: 'not-a-uuid', [ORG_SIGNATURE_HEADER]: sig }), SECRET)).toBeNull();
    expect(trustedOrgFromHeaders(h({ [ORG_HEADER]: ORG_A, [ORG_SIGNATURE_HEADER]: 'zz' }), SECRET)).toBeNull();
  });

  it('every pass-through in proxy.ts goes through passThrough (which strips the headers)', () => {
    const src = readFileSync(join(__dirname, '../../proxy.ts'), 'utf8');
    expect(src).not.toMatch(/NextResponse\.next\(\s*\)/);
    expect(src.match(/NextResponse\.next\(/g)).toHaveLength(1); // only inside passThrough
    expect(src).toMatch(/trustedOrgHeaders\(request\.headers, orgId, process\.env\.ADMIN_SESSION_SECRET\)/);
    expect(src).toMatch(/return passThrough\(request, session\.orgId \?\? null\)/);
  });

  it("Next's request store still exposes synchronous headers (the router depends on it)", async () => {
    const mod = await import('next/dist/server/app-render/work-unit-async-storage.external');
    expect(typeof mod.workUnitAsyncStorage.getStore).toBe('function');
    expect(typeof mod.workUnitAsyncStorage.run).toBe('function');
  });
});

describe('routed proxies', () => {
  it('resolve the bundle on every access and bind Sequelize methods to the real instance', async () => {
    let current: FakeBundle = shared;
    const { db, sequelize } = routedProxies(() => current as never);
    expect((db as unknown as FakeBundle).User.name).toBe('shared.User');
    const query = (sequelize as unknown as FakeBundle['sequelize']).query;
    current = dedicatedA;
    expect((db as unknown as FakeBundle).User.name).toBe('A.User');
    expect('User' in db).toBe(true);
    expect(await (sequelize as unknown as FakeBundle['sequelize']).query('SELECT 1')).toEqual([{ organization_id: ORG_A }]);
    // A method taken off the proxy earlier stays bound to the instance it came from.
    expect(await query('SELECT 1')).toEqual([{ who: 'shared', boundTo: 'shared' }]);
    expect(() => {
      (db as unknown as Record<string, unknown>).User = {};
    }).toThrow();
  });
});

describe('lib/db.ts exports', () => {
  it('with DEDICATED_DATABASES off, db and sequelize ARE the shared objects (unchanged behaviour)', async () => {
    vi.resetModules();
    process.env.DEDICATED_DATABASES = '';
    const mod = await import('../../lib/db');
    expect(mod.db).toBe(shared);
    expect(mod.sequelize).toBe(shared.sequelize);
    expect(mod.sharedDb).toBe(shared);
  });

  it('with it on, they route by context; sharedDb never does', async () => {
    vi.resetModules();
    process.env.DEDICATED_DATABASES = 'on';
    const { ensureRoutingSnapshot } = await router();
    await ensureRoutingSnapshot();
    const mod = await import('../../lib/db');
    expect(mod.db).not.toBe(shared);
    expect(runAsOrg(ORG_A, () => (mod.db as unknown as FakeBundle).User.name)).toBe('A.User');
    expect(runAsOrg(ORG_B, () => (mod.db as unknown as FakeBundle).User.name)).toBe('shared.User');
    expect(runAsOrg(ORG_A, () => mod.sharedDb)).toBe(shared);
  });

  it("a dedicated organization's user is looked up in its own database and must belong to it", async () => {
    vi.resetModules();
    process.env.DEDICATED_DATABASES = 'on';
    const { ensureRoutingSnapshot } = await router();
    await ensureRoutingSnapshot();
    const { userOrganizationId } = await import('../../lib/tenant/requestOrg');
    const user = '11111111-1111-4111-8111-111111111111';
    expect(await userOrganizationId(user, ORG_A)).toBe(ORG_A);
    expect(dedicatedA.sequelize.query).toHaveBeenCalled();

    // A row in A's database that names another organization is not trusted.
    const other = fakeBundle('A2', [{ organization_id: ORG_B }]);
    const mod = await import('../../lib/infrastructure/databaseRouter');
    mod.__resetRouterForTests({ loadTargets: async () => [targetA], factory: () => ({ bundle: other as never, close: async () => undefined }) });
    await mod.ensureRoutingSnapshot();
    expect(await userOrganizationId('22222222-2222-4222-8222-222222222222', ORG_A)).toBeNull();
  });
});
