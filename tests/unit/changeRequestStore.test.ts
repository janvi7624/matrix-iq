import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { DatabaseConfigRow, DatabaseTarget } from '../../lib/infrastructure/databaseConfigStore';
import type { ChangeRequestDeps } from '../../lib/infrastructure/changeRequestStore';

// Phase 7 — infrastructure change requests end to end without a database
// (docs/enterprise-saas-audit.md §15): the control plane is an in-memory
// table, the vault and the configuration stores are fakes.

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const st = vi.hoisted(() => ({
  requests: new Map<string, Record<string, unknown>>(),
  seq: 0,
  vault: new Map<string, { orgId: string; value: string; revoked: boolean }>(),
  vaultOn: true,
  config: null as Record<string, unknown> | null,
  saved: [] as { kind: string; input: Record<string, unknown> }[],
  saveFails: null as Error | null,
  migrationOpen: false,
  failNextInsert: false
}));

vi.mock('../../lib/infrastructure/controlPlane', () => {
  const now = () => new Date().toISOString();
  const select = async (sql: string, r: Record<string, unknown> = {}) => {
    const rows = [...st.requests.values()];
    if (sql.startsWith('INSERT INTO infrastructure_change_requests')) {
      if (st.failNextInsert) {
        st.failNextInsert = false;
        throw new Error('connection lost');
      }
      if (rows.some((x) => x.organization_id === r.orgId && x.kind === r.kind && x.status === 'submitted')) {
        throw Object.assign(new Error('duplicate key value violates unique constraint "infra_cr_one_open"'), { name: 'SequelizeUniqueConstraintError' });
      }
      const row = {
        id: `00000000-0000-4000-8000-${String(++st.seq).padStart(12, '0')}`, organization_id: r.orgId, kind: r.kind, status: 'submitted', details: JSON.parse(String(r.details)),
        message: r.message, secret_ref: r.secretRef, submitted_by: r.by, decided_by: null, decision_note: null, decided_at: null, last_test: null, created_at: now(), updated_at: now()
      };
      st.requests.set(row.id, row);
      return [row];
    }
    if (sql.includes("SET status = 'approved'")) {
      const row = st.requests.get(String(r.id));
      if (!row || row.organization_id !== r.orgId || row.status !== 'submitted') return [];
      Object.assign(row, { status: 'approved', decided_by: r.by, decided_at: now(), decision_note: r.note });
      return [{ ...row }];
    }
    if (sql.includes('SET status = :status')) {
      const row = st.requests.get(String(r.id));
      if (!row || row.organization_id !== r.orgId || row.status !== 'submitted') return [];
      Object.assign(row, { status: r.status }, r.status === 'rejected' ? { decided_by: r.by, decided_at: now(), decision_note: r.note } : {});
      return [{ ...row }];
    }
    if (sql.includes('FROM infrastructure_change_requests WHERE id = :id')) {
      const row = st.requests.get(String(r.id));
      return row && row.organization_id === r.orgId ? [{ ...row }] : [];
    }
    if (sql.includes('UPDATE organization_database_configs SET secret_ref')) {
      if (!st.config || st.config.version !== r.version || st.config.status !== 'active') return [];
      Object.assign(st.config, { secret_ref: r.newRef, version: Number(st.config.version) + 1 });
      return [{ version: st.config.version }];
    }
    throw new Error(`unexpected SQL: ${sql}`);
  };
  return {
    controlPlaneSelect: select,
    controlPlaneSequelize: () => ({
      query: async (sql: string, o: { replacements: Record<string, unknown> }) => {
        const r = o.replacements;
        const row = st.requests.get(String(r.id));
        if (sql.includes("SET status = 'submitted'") && row) Object.assign(row, { status: 'submitted', decided_by: null, decided_at: null, decision_note: null });
        else if (sql.includes('SET last_test') && row && row.organization_id === r.orgId) row.last_test = JSON.parse(String(r.t));
        return [];
      }
    })
  };
});

vi.mock('../../lib/infrastructure/secrets', () => ({
  SecretUnavailableError: class extends Error {},
  vaultAvailable: () => st.vaultOn,
  storeVaultSecret: async (orgId: string, _p: string, value: string) => {
    const id = `vault:11111111-1111-4111-8111-${String(st.vault.size + 1).padStart(12, '0')}`;
    st.vault.set(id, { orgId, value, revoked: false });
    return id;
  },
  revokeSecret: async (ref: string | null, orgId: string) => {
    const s = ref ? st.vault.get(ref) : null;
    if (s && s.orgId === orgId) s.revoked = true;
  }
}));

vi.mock('../../lib/infrastructure/databaseConfigStore', () => ({
  getDatabaseConfigRow: async () => (st.config ? { ...st.config } : null),
  toTarget: (row: DatabaseConfigRow): DatabaseTarget | null =>
    row.mode === 'dedicated' && row.host
      ? { orgId: row.organization_id, version: row.version, host: row.host, port: row.port, database: row.database_name!, username: row.username!, secretRef: row.secret_ref!, caCertRef: null, tlsMode: row.tls_mode, allowPrivateNetwork: row.allow_private_network, poolMax: 3, statementTimeoutMs: 30000, schemaVersion: null }
      : null,
  saveDatabaseConfig: async (_orgId: string, input: Record<string, unknown>) => {
    if (st.saveFails) throw st.saveFails;
    st.saved.push({ kind: 'database', input });
  }
}));
vi.mock('../../lib/infrastructure/storageConfigStore', () => ({
  saveStorageConfig: async (_orgId: string, input: Record<string, unknown>) => void st.saved.push({ kind: 'storage', input })
}));
vi.mock('../../lib/infrastructure/migration/migrationStore', () => ({ openMigration: async () => (st.migrationOpen ? { id: 'm1' } : null) }));
vi.mock('../../lib/infrastructure/connectionTest', () => ({ testDatabaseTarget: vi.fn(), runDatabaseCheck: vi.fn() }));
vi.mock('../../lib/infrastructure/databaseRouter', () => ({ refreshRoutingSnapshot: vi.fn(), retireOrgPool: vi.fn() }));
vi.mock('../../lib/infrastructure/storageRouter', () => ({ refreshStorageSnapshot: vi.fn(async () => undefined) }));

const store = await import('../../lib/infrastructure/changeRequestStore');
const { parseChangeRequest } = await import('../../lib/infrastructure/changeRequestRules');

const DB = { provider: 'aws_rds', host: 'acme.example.com', port: 5432, databaseName: 'acme', username: 'acme_app', tlsMode: 'verify-full' };

function deps(ok = true) {
  const tested: DatabaseTarget[] = [];
  const d: ChangeRequestDeps & { tested: DatabaseTarget[]; changed: string[] } = {
    tested,
    changed: [],
    testTarget: async (t) => {
      tested.push(t);
      return { ok, latencyMs: 5, serverVersion: 'PostgreSQL 16', tls: true, schemaVersion: null, message: ok ? 'OK' : 'password authentication failed' };
    },
    afterDatabaseChange: async (orgId) => void d.changed.push(orgId),
    afterStorageChange: async () => undefined
  };
  return d;
}

function activeConfig() {
  st.config = {
    organization_id: ORG, mode: 'dedicated', provider: 'aws_rds', host: 'acme.example.com', port: 5432, database_name: 'acme', username: 'acme_app',
    secret_ref: 'vault:old', tls_mode: 'verify-full', ca_cert_ref: null, allow_private_network: false, pool_max: 3, statement_timeout_ms: 30000, status: 'active', version: 7
  };
  st.vault.set('vault:old', { orgId: ORG, value: 'old-pw', revoked: false });
}

beforeEach(() => {
  st.requests.clear();
  st.vault.clear();
  st.saved.length = 0;
  st.seq = 0;
  st.vaultOn = true;
  st.config = null;
  st.saveFails = null;
  st.migrationOpen = false;
  st.failNextInsert = false;
});

describe('change requests', () => {
  it('a submitted password goes to the vault; the request keeps only the reference', async () => {
    const row = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: DB, password: 'P@ss-123' }), 'org user boss');
    expect(row.secret_ref).toMatch(/^vault:/);
    expect(JSON.stringify(row)).not.toContain('P@ss-123');
    expect(st.vault.get(row.secret_ref!)).toEqual({ orgId: ORG, value: 'P@ss-123', revoked: false });
  });

  it('no vault → no password accepted; a failed insert revokes the sealed secret; one open request per kind', async () => {
    st.vaultOn = false;
    await expect(store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: DB, password: 'x' }), 'u')).rejects.toThrow(/vault is not configured/);
    st.vaultOn = true;
    st.failNextInsert = true;
    await expect(store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: DB, password: 'x' }), 'u')).rejects.toThrow(/connection lost/);
    expect([...st.vault.values()].every((s) => s.revoked)).toBe(true);
    await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'other', message: 'a' }), 'u');
    await expect(store.createChangeRequest(ORG, parseChangeRequest({ kind: 'other', message: 'b' }), 'u')).rejects.toThrow(/already waiting/);
  });

  it('password rotation needs a dedicated database', async () => {
    await expect(store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database_password', password: 'n' }), 'u')).rejects.toThrow(/no dedicated database/);
  });

  it('cancel and decline destroy the submitted password; neither works twice or across organizations', async () => {
    const a = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: DB, password: 'pw' }), 'u');
    await expect(store.cancelChangeRequest(a.id, OTHER, 'x')).rejects.toThrow(/still waiting/);
    expect(st.vault.get(a.secret_ref!)!.revoked).toBe(false);
    await store.cancelChangeRequest(a.id, ORG, 'u');
    expect(st.vault.get(a.secret_ref!)!.revoked).toBe(true);
    await expect(store.cancelChangeRequest(a.id, ORG, 'u')).rejects.toThrow();
    const b = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: DB, password: 'pw2' }), 'u');
    const declined = await store.rejectChangeRequest(b.id, ORG, 'ops@nanta', 'Use TLS verify-full with a CA');
    expect(declined).toMatchObject({ status: 'rejected', decision_note: 'Use TLS verify-full with a CA' });
    expect(st.vault.get(b.secret_ref!)!.revoked).toBe(true);
  });

  it('approving a database request saves it as configuration with the vault reference (never the password)', async () => {
    const r = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: DB, password: 'pw' }), 'u');
    const { applied, request } = await store.approveChangeRequest(r.id, ORG, 'ops@nanta', 'ok', deps());
    expect(applied).toBe(true);
    expect(request.status).toBe('approved');
    expect(st.saved[0].input).toMatchObject({ mode: 'dedicated', host: 'acme.example.com', caCertRef: null, poolMax: 3, secret: { kind: 'ref', ref: r.secret_ref } });
    expect(JSON.stringify(st.saved)).not.toContain('"pw"');
    expect(st.vault.get(r.secret_ref!)!.revoked).toBe(false); // now owned by the configuration
  });

  it('if applying fails, the request is waiting again and nothing changed', async () => {
    const r = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: DB, password: 'pw' }), 'u');
    st.migrationOpen = true;
    await expect(store.approveChangeRequest(r.id, ORG, 'ops', '', deps())).rejects.toThrow(/migration/);
    expect(st.requests.get(r.id)).toMatchObject({ status: 'submitted', decided_by: null });
    st.migrationOpen = false;
    st.saveFails = new Error('Enter a valid host');
    await expect(store.approveChangeRequest(r.id, ORG, 'ops', '', deps())).rejects.toThrow(/valid host/);
    expect(st.requests.get(r.id)!.status).toBe('submitted');
    activeConfig();
    st.saveFails = null;
    await expect(store.approveChangeRequest(r.id, ORG, 'ops', '', deps())).rejects.toThrow(/already served from a dedicated database/);
  });

  it('NANTA-provisioned and "other" requests are approved without touching configuration', async () => {
    const r = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'storage', details: { mode: 'nanta_dedicated' } }), 'u');
    expect((await store.approveChangeRequest(r.id, ORG, 'ops', '', deps())).applied).toBe(false);
    expect(st.saved).toEqual([]);
    const s = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'storage', details: { mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', expectedBucketOwner: '123456789012' } }), 'u');
    expect((await store.approveChangeRequest(s.id, ORG, 'ops', '', deps())).applied).toBe(true);
    expect(st.saved[0]).toMatchObject({ kind: 'storage', input: { bucket: 'acme-files' } });
  });

  it('rotating a live database password: tested first, swapped only if it works, old one revoked, pool restarted', async () => {
    activeConfig();
    const r = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database_password', password: 'new-pw' }), 'u');
    const bad = deps(false);
    await expect(store.approveChangeRequest(r.id, ORG, 'ops', '', bad)).rejects.toThrow(/did not work, so nothing was changed/);
    expect(bad.tested[0]).toMatchObject({ host: 'acme.example.com', secretRef: r.secret_ref });
    expect(st.config).toMatchObject({ secret_ref: 'vault:old', version: 7 });
    expect(st.requests.get(r.id)!.status).toBe('submitted');

    const good = deps(true);
    await store.approveChangeRequest(r.id, ORG, 'ops', '', good);
    expect(st.config).toMatchObject({ secret_ref: r.secret_ref, version: 8, status: 'active' });
    expect(st.vault.get('vault:old')!.revoked).toBe(true);
    expect(good.changed).toEqual([ORG]);
  });

  it('pre-approval tests: the organization can never reach private addresses; the Platform keeps the agreed setting', async () => {
    const r = await store.createChangeRequest(ORG, parseChangeRequest({ kind: 'database', details: { ...DB, provider: 'on_prem', allowPrivateNetwork: true }, password: 'pw' }), 'u');
    const d = deps();
    await store.testChangeRequest(r.id, ORG, 'org user boss', 'organization', d);
    await store.testChangeRequest(r.id, ORG, 'ops', 'platform', d);
    expect(d.tested.map((t) => t.allowPrivateNetwork)).toEqual([false, true]);
    expect(d.tested[0]).toMatchObject({ orgId: ORG, secretRef: r.secret_ref, host: 'acme.example.com' });
    expect(st.requests.get(r.id)!.last_test).toMatchObject({ ok: true, by: 'ops' });
    await expect(store.testChangeRequest(r.id, OTHER, 'x', 'organization', d)).rejects.toThrow(/cannot be tested/);
  });
});

/* -------------------------------- routes -------------------------------- */

const viewer = vi.hoisted(() => ({ role: 'superadmin' as string, org: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as string | null }));
vi.mock('../../lib/viewerContext', () => ({ getViewerContext: async () => ({ id: 'u1', username: 'boss', name: 'Boss', role: viewer.role, isPrivileged: true }) }));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => viewer.org }));
vi.mock('../../lib/platform/store', () => ({ logPlatformAction: vi.fn(async () => undefined) }));
vi.mock('../../lib/db', () => ({ isUuid: (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) }));

describe('organization routes', () => {
  const req = (url: string, body: unknown) => new NextRequest(`http://acme.localhost${url}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

  beforeEach(() => {
    viewer.role = 'superadmin';
    viewer.org = ORG;
  });

  it('only a Super Admin may raise a request', async () => {
    const { POST } = await import('../../app/api/settings/infrastructure/requests/route');
    viewer.role = 'admin';
    expect((await POST(req('/api/settings/infrastructure/requests', { kind: 'other', message: 'x' }))).status).toBe(403);
  });

  it('the organization comes from the session, never the body; the password never comes back', async () => {
    const { POST } = await import('../../app/api/settings/infrastructure/requests/route');
    const res = await POST(req('/api/settings/infrastructure/requests', { kind: 'database', details: DB, password: 'route-secret', organization_id: OTHER, organizationId: OTHER }));
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toMatch(/route-secret|vault:/);
    expect(JSON.parse(text).request.passwordSubmitted).toBe(true);
    expect([...st.requests.values()][0].organization_id).toBe(ORG);
  });

  it('another organization’s request is "not found"', async () => {
    const r = await store.createChangeRequest(OTHER, parseChangeRequest({ kind: 'other', message: 'x' }), 'u');
    const { POST } = await import('../../app/api/settings/infrastructure/requests/[id]/route');
    const res = await POST(req(`/api/settings/infrastructure/requests/${r.id}`, { action: 'cancel' }), { params: Promise.resolve({ id: r.id }) });
    expect(res.status).toBe(404);
    expect(st.requests.get(r.id)!.status).toBe('submitted');
  });
});
