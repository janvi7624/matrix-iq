import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { keyId, parseSecretRef, vaultConfigured, vaultKeys, vaultOpen, vaultSeal } from '../../lib/infrastructure/secretBox';
import {
  approvalApplies,
  changeRequestView,
  ChangeRequestInputError,
  describeKms,
  maskAccount,
  maskHost,
  maskName,
  parseChangeRequest,
  requestTestable,
  type ChangeRequestRow
} from '../../lib/infrastructure/changeRequestRules';
import { buildOrgInfrastructureView, type OrgInfrastructureInput } from '../../lib/infrastructure/orgInfrastructureView';
import { EXPECTED_SCHEMA_VERSION } from '../../lib/infrastructure/schemaVersion';
import { isAdminOnlyPath, mayReachAdminArea } from '../../lib/adminAreaAccess';
import { takeActionSlot } from '../../lib/infrastructure/actionRateLimit';
import { __resetRateLimitsForTests } from '../../lib/platform/rateLimits';
import type { DatabaseConfigView, HealthCheck } from '../../lib/infrastructure/databaseConfigStore';
import type { StorageConfigView } from '../../lib/infrastructure/storageConfigStore';

// Phase 7 — the organization's infrastructure area (docs/enterprise-saas-audit.md §15):
// the vault, what an organization may request, and what it is shown.

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const k = () => randomBytes(32).toString('base64');

/* --------------------------------- vault --------------------------------- */

const cp = vi.hoisted(() => ({ rows: new Map<string, Record<string, string>>(), inserts: [] as Record<string, unknown>[], updates: [] as Record<string, unknown>[] }));
vi.mock('../../lib/infrastructure/controlPlane', () => ({
  controlPlaneSelect: async (sql: string, r: Record<string, string>) => {
    const row = cp.rows.get(r.id);
    return row && row.organization_id === r.orgId && !row.revoked_at ? [row] : [];
  },
  controlPlaneSequelize: () => ({
    query: async (sql: string, o: { replacements: Record<string, unknown> }) => {
      if (sql.includes('INSERT INTO infrastructure_secrets')) {
        cp.inserts.push(o.replacements);
        const r = o.replacements as Record<string, string>;
        cp.rows.set(r.id, { id: r.id, organization_id: r.orgId, purpose: r.purpose, iv: r.iv, tag: r.tag, ciphertext: r.ciphertext, key_id: r.keyId });
      } else if (sql.includes('UPDATE infrastructure_secrets')) {
        cp.updates.push({ sql, ...o.replacements });
      }
      return [];
    }
  })
}));

describe('vault', () => {
  it('seals with the first key, binds the ciphertext to its row, organization and purpose', () => {
    const env = { INFRA_VAULT_KEYS: k() };
    const box = vaultSeal('s3cr3t-Pässword', env, ID, ORG, 'database_password');
    expect(box.ciphertext).not.toContain('s3cr3t');
    expect(vaultOpen(box, env, ID, ORG, 'database_password')).toBe('s3cr3t-Pässword');
    expect(() => vaultOpen(box, env, ID, OTHER, 'database_password')).toThrow();
    expect(() => vaultOpen(box, env, ID, ORG, 'other_purpose')).toThrow();
    expect(() => vaultOpen(box, env, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', ORG, 'database_password')).toThrow();
    expect(() => vaultOpen({ ...box, tag: Buffer.alloc(16).toString('base64') }, env, ID, ORG, 'database_password')).toThrow();
  });

  it('rotates: a new key first still opens secrets sealed with the old one; dropping the old key loses them', () => {
    const oldKey = k();
    const newKey = k();
    const box = vaultSeal('pw', { INFRA_VAULT_KEYS: oldKey }, ID, ORG, 'database_password');
    expect(vaultOpen(box, { INFRA_VAULT_KEYS: `${newKey},${oldKey}` }, ID, ORG, 'database_password')).toBe('pw');
    expect(vaultSeal('pw', { INFRA_VAULT_KEYS: `${newKey},${oldKey}` }, ID, ORG, 'database_password').keyId).toBe(keyId(Buffer.from(newKey, 'base64')));
    expect(() => vaultOpen(box, { INFRA_VAULT_KEYS: newKey }, ID, ORG, 'database_password')).toThrow(/not in INFRA_VAULT_KEYS/);
  });

  it('refuses malformed keys and reports itself unconfigured', () => {
    expect(() => vaultKeys({ INFRA_VAULT_KEYS: 'short' })).toThrow(/32-byte/);
    expect(vaultConfigured({ INFRA_VAULT_KEYS: 'short' })).toBe(false);
    expect(vaultConfigured({})).toBe(false);
    expect(vaultConfigured({ INFRA_VAULT_KEYS: k() })).toBe(true);
    expect(parseSecretRef(`vault:${ID}`)).toEqual({ kind: 'vault', id: ID });
    expect(parseSecretRef('vault:../../etc')).toBeNull();
  });

  describe('through secrets.ts', () => {
    beforeEach(() => {
      cp.rows.clear();
      cp.inserts.length = 0;
      cp.updates.length = 0;
      vi.stubEnv('INFRA_VAULT_KEYS', k());
    });

    it('stores only ciphertext, resolves in production for its own organization only, and erases on revoke', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      const { storeVaultSecret, resolveSecret, revokeSecret, describeSecretRef } = await import('../../lib/infrastructure/secrets');
      const ref = await storeVaultSecret(ORG, 'database_password', 'hunter2-very-secret', 'org user boss');
      expect(ref).toMatch(/^vault:[0-9a-f-]{36}$/);
      expect(JSON.stringify(cp.inserts)).not.toContain('hunter2');
      expect(await resolveSecret(ref, ORG)).toBe('hunter2-very-secret');
      await expect(resolveSecret(ref, OTHER)).rejects.toThrow(/not found/);
      // local: stays refused in production; vault: is the production path.
      await expect(resolveSecret(`local:${ID}`, ORG)).rejects.toThrow(/refused in production/);
      expect(describeSecretRef(ref)).toBe('Stored encrypted in the vault');
      await revokeSecret(ref, ORG);
      expect(cp.updates[0]).toMatchObject({ orgId: ORG });
      expect(String(cp.updates[0].sql)).toMatch(/ciphertext = ''/);
      vi.unstubAllEnvs();
    });

    it('refuses to store without a vault key', async () => {
      vi.stubEnv('INFRA_VAULT_KEYS', '');
      const { storeVaultSecret } = await import('../../lib/infrastructure/secrets');
      await expect(storeVaultSecret(ORG, 'database_password', 'x', 'by')).rejects.toThrow(/vault is not configured/);
      vi.unstubAllEnvs();
    });
  });
});

/* ------------------------------ requests -------------------------------- */

describe('what an organization may request', () => {
  const db = { provider: 'aws_rds', host: 'Acme.abc123.ap-south-1.rds.amazonaws.com', port: 5432, databaseName: 'acme', username: 'acme_app', tlsMode: 'verify-full' };

  it('a database of its own needs connection details and a password — and nothing operational', () => {
    const r = parseChangeRequest({ kind: 'database', details: { ...db, poolMax: 99, statementTimeoutMs: 1, caCertRef: 'env:DATABASE_URL' }, password: 'pw', message: ' hi ' });
    expect(r.details).toEqual({ ...db, host: db.host.toLowerCase(), allowPrivateNetwork: false });
    expect(JSON.stringify(r.details)).not.toMatch(/poolMax|statementTimeout|caCert|pw/);
    expect(r.password).toBe('pw');
    expect(r.message).toBe('hi');
    expect(() => parseChangeRequest({ kind: 'database', details: db })).toThrow(/password/);
    expect(() => parseChangeRequest({ kind: 'database', details: { ...db, host: 'bad host!' }, password: 'pw' })).toThrow(ChangeRequestInputError);
    expect(() => parseChangeRequest({ kind: 'database', details: { ...db, port: 22 }, password: 'pw' })).toThrow(/Port/);
    expect(() => parseChangeRequest({ kind: 'database', details: { ...db, tlsMode: 'disable' }, password: 'pw' })).toThrow(/private network/);
    expect(() => parseChangeRequest({ kind: 'database', details: { ...db, provider: 'aws_rds', allowPrivateNetwork: true }, password: 'pw' })).toThrow(/private network/);
    expect(parseChangeRequest({ kind: 'database', details: { ...db, provider: 'on_prem', allowPrivateNetwork: true }, password: 'pw' }).details).toMatchObject({ allowPrivateNetwork: true });
  });

  it('a NANTA-hosted database or bucket needs no details or password and is carried out by NANTA', () => {
    const r = parseChangeRequest({ kind: 'database', details: { provider: 'nanta_managed', host: 'ignored' }, password: 'ignored' });
    expect(r.password).toBeNull();
    expect(r.details).toMatchObject({ provider: 'nanta_managed', host: null });
    expect(approvalApplies(r.kind, r.details)).toBe(false);
    const st = parseChangeRequest({ kind: 'storage', details: { mode: 'nanta_dedicated' } });
    expect(approvalApplies(st.kind, st.details)).toBe(false);
  });

  it('a customer bucket is validated like the Platform form; no endpoint can be supplied', () => {
    const r = parseChangeRequest({ kind: 'storage', details: { mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', prefix: 'mx', expectedBucketOwner: '123456789012', endpoint: 'http://169.254.169.254' } });
    expect(r.details).toEqual({ mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', prefix: 'mx/', kmsKeyArn: null, expectedBucketOwner: '123456789012' });
    expect(approvalApplies(r.kind, r.details)).toBe(true);
    expect(() => parseChangeRequest({ kind: 'storage', details: { mode: 'customer_s3', bucket: 'a.b.c', region: 'ap-south-1', expectedBucketOwner: '123456789012' } })).toThrow(/bucket/);
    expect(() => parseChangeRequest({ kind: 'storage', details: { mode: 'shared' } })).toThrow(/storage option/);
  });

  it('other requests need a message; unknown kinds and long notes are refused', () => {
    expect(() => parseChangeRequest({ kind: 'other' })).toThrow(/Describe/);
    expect(parseChangeRequest({ kind: 'other', message: 'Need a VPN' }).details).toEqual({});
    expect(() => parseChangeRequest({ kind: 'drop_tables' })).toThrow(/Choose/);
    expect(() => parseChangeRequest({ kind: 'other', message: 'x'.repeat(2001) })).toThrow(/under/);
    expect(parseChangeRequest({ kind: 'database_password', password: 'new' })).toMatchObject({ kind: 'database_password', password: 'new' });
  });

  it('only submitted database requests can be tested before approval', () => {
    expect(requestTestable('database', { provider: 'aws_rds' } as never, 'submitted')).toBe(true);
    expect(requestTestable('database', { provider: 'nanta_managed' } as never, 'submitted')).toBe(false);
    expect(requestTestable('database_password', {}, 'approved')).toBe(false);
    expect(requestTestable('storage', { mode: 'customer_s3' } as never, 'submitted')).toBe(false);
  });

  it('the request view never carries the secret reference', () => {
    const row: ChangeRequestRow = {
      id: ID, organization_id: ORG, kind: 'database', status: 'submitted', details: { ...db, allowPrivateNetwork: false } as never, message: '',
      secret_ref: `vault:${ID}`, submitted_by: 'org user boss', decided_by: null, decision_note: null, decided_at: null, last_test: null,
      created_at: '2026-12-17T00:00:00Z', updated_at: '2026-12-17T00:00:00Z'
    };
    const view = changeRequestView(row);
    expect(view.passwordSubmitted).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(/vault:|secret_ref|organization_id/);
  });
});

/* -------------------------------- masking -------------------------------- */

describe('masking', () => {
  it('masks accounts, hosts, names and KMS keys', () => {
    expect(maskAccount('123456789012')).toBe('••••••••9012');
    expect(maskHost('acme.abc123.ap-south-1.rds.amazonaws.com')).toBe('ac•••.amazonaws.com');
    expect(maskHost('10.20.30.40')).toBe('10.•.•.40');
    expect(maskHost('localhost')).toBe('lo•••');
    expect(maskHost('2001:db8::1')).toBe('2001:•••');
    expect(maskName('acme-matrixiq-files')).toBe('acm•••les');
    expect(maskName('abc')).toBe('a•••');
    expect(describeKms('arn:aws:kms:ap-south-1:123456789012:key/11111111-2222-3333-4444-555555555555')).toBe('Customer-managed KMS key in ap-south-1 (account ••••••••9012)');
  });
});

/* --------------------------- the organization view --------------------------- */

function dbView(over: Partial<DatabaseConfigView> = {}): DatabaseConfigView {
  return {
    organizationId: ORG, mode: 'shared', provider: 'nanta_managed', host: null, port: 5432, databaseName: null, username: null, secret: 'none', secretKind: null,
    secretEnvName: null, tlsMode: 'verify-full', caCertRef: null, allowPrivateNetwork: false, poolMax: 3, statementTimeoutMs: 30000, status: 'draft', version: 0,
    schemaVersion: null, schemaCurrent: false, lastCheckedAt: null, lastCheckOk: null, updatedBy: '', updatedAt: null, ...over
  };
}
function stView(over: Partial<StorageConfigView> = {}): StorageConfigView {
  return {
    organizationId: ORG, mode: 'shared', bucket: null, region: null, prefix: '', kmsKeyArn: null, expectedBucketOwner: null, ownershipToken: null, status: 'draft',
    version: 0, activatedAt: null, locked: false, lastCheckedAt: null, lastCheckOk: null, lastCheckVersion: null, updatedBy: '', updatedAt: null, ...over
  };
}
const check = (ok: boolean, message: string): HealthCheck => ({ id: '1', configVersion: 1, ok, latencyMs: 12, serverVersion: 'PostgreSQL 16', tls: true, schemaVersion: EXPECTED_SCHEMA_VERSION, message, checkedBy: 'x', checkedAt: '2026-12-17T10:00:00Z' });
function input(over: Partial<OrgInfrastructureInput> = {}): OrgInfrastructureInput {
  return { database: dbView(), databaseChecks: [], storage: stView(), storageChecks: [], storagePolicy: null, nantaPrincipalArn: null, migration: null, dbUsage: null, fileUsage: null, usagePending: false, vaultAvailable: true, ...over };
}

describe('the organization’s view of its infrastructure', () => {
  it('shared by default, healthy, with an honest backup note and residency', () => {
    const v = buildOrgInfrastructureView(input());
    expect(v.deployment.mode).toBe('shared');
    expect(v.health).toBe('ok');
    expect(v.database.canVerify).toBe(false);
    expect(v.backups.tracked).toBe(false);
    expect(v.residency.map((r) => r.location)).toContain('NANTA TECH (always — needed to run the service)');
    expect(v.options.every((o) => !o.current)).toBe(true);
  });

  it('a customer database: masked, failing check explained to its owner, no secret anywhere', () => {
    const host = 'acme.abc123.ap-south-1.rds.amazonaws.com';
    const v = buildOrgInfrastructureView(
      input({
        database: dbView({ mode: 'dedicated', provider: 'aws_rds', host, databaseName: 'acme', username: 'acme_app', status: 'active', version: 4, secret: 'Environment variable ACME_DB_PASSWORD', secretKind: 'env', secretEnvName: 'ACME_DB_PASSWORD', schemaCurrent: true }),
        databaseChecks: [check(false, 'Connection refused')]
      })
    );
    expect(v.deployment.mode).toBe('dedicated');
    expect(v.database.location).toBe('ac•••.amazonaws.com');
    expect(v.database.health).toBe('failing');
    expect(v.health).toBe('failing');
    expect(v.database.lastCheck?.message).toBe('Connection refused');
    expect(v.options.find((o) => o.key === 'db-rds')?.current).toBe(true);
    const json = JSON.stringify(v);
    for (const leak of [host, 'ACME_DB_PASSWORD', 'env:', 'vault:', 'acme_app']) expect(json).not.toContain(leak);
  });

  it('NANTA-hosted infrastructure: check messages are not passed on', () => {
    const v = buildOrgInfrastructureView(
      input({ database: dbView({ mode: 'dedicated', provider: 'nanta_managed', host: 'pg-7.internal.nanta.example', status: 'active', version: 2 }), databaseChecks: [check(true, 'connected to 10.0.3.7')] })
    );
    expect(v.database.lastCheck).toMatchObject({ ok: true, message: null });
    expect(JSON.stringify(v)).not.toContain('10.0.3.7');
  });

  it('a configured but not yet active database is "being prepared"; a migration shows', () => {
    const v = buildOrgInfrastructureView(
      input({ database: dbView({ mode: 'dedicated', provider: 'aws_rds', host: 'x.example.com', status: 'ready', version: 1 }), migration: { status: 'running', step: 'copy', created_at: '2026-12-17T10:00:00Z' } })
    );
    expect(v.deployment.mode).toBe('dedicated_pending');
    expect(v.database.migration).toEqual({ status: 'running', step: 'copy', startedAt: '2026-12-17T10:00:00Z' });
    expect(v.database.health).toBe('ok'); // not serving the organization yet
  });

  it('a customer bucket awaiting setup shows the policy and ownership token; account masked', () => {
    const storage = stView({ mode: 'customer_s3', bucket: 'acme-matrixiq-files', region: 'ap-south-1', prefix: 'mx/', expectedBucketOwner: '123456789012', ownershipToken: 'tok123', status: 'draft', version: 1 });
    const v = buildOrgInfrastructureView(input({ storage, storagePolicy: { bucketPolicy: '{"Version":"2012-10-17"}', kmsKeyPolicyStatement: null }, nantaPrincipalArn: 'arn:aws:iam::999999999999:user/nanta' }));
    expect(v.storage.awsAccount).toBe('••••••••9012');
    expect(v.storage.bucket).toBe('acm•••les');
    expect(v.storage.setup).toEqual({ bucketPolicy: '{"Version":"2012-10-17"}', kmsKeyPolicyStatement: null, ownershipObjectKey: 'mx/.matrixiq-ownership', ownershipToken: 'tok123', nantaPrincipalArn: 'arn:aws:iam::999999999999:user/nanta' });
    const active = buildOrgInfrastructureView(input({ storage: { ...storage, status: 'active', activatedAt: '2026-12-17T00:00:00Z' } }));
    expect(active.storage.setup).toBeNull();
    expect(active.residency[1].location).toMatch(/Files from before remain/);
  });
});

/* ----------------------------- access and limits ----------------------------- */

describe('access and limits', () => {
  it('/settings and /api/settings are inside the privileged gate', () => {
    expect(isAdminOnlyPath('/settings/infrastructure')).toBe(true);
    expect(isAdminOnlyPath('/api/settings/infrastructure/requests')).toBe(true);
    expect(isAdminOnlyPath('/settingsx')).toBe(false);
    expect(mayReachAdminArea('/settings/infrastructure', { isPrivileged: false })).toBe(false);
    expect(mayReachAdminArea('/api/settings/infrastructure', { isPrivileged: false, departmentHead: true })).toBe(false);
  });

  it('rate-limits per key in a sliding window', async () => {
    __resetRateLimitsForTests();
    const t = 1_000_000;
    for (let i = 0; i < 5; i += 1) expect(await takeActionSlot('a', 5, 60_000, t + i)).toBe(true);
    expect(await takeActionSlot('a', 5, 60_000, t + 10)).toBe(false);
    expect(await takeActionSlot('b', 5, 60_000, t + 10)).toBe(true);
    expect(await takeActionSlot('a', 5, 60_000, t + 60_001)).toBe(true);
  });
});
