import { describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { EXPECTED_SCHEMA_VERSION, schemaIsCurrent } from '../../lib/infrastructure/schemaVersion';
import { keyId, localKey, localSecretsAllowed, open, parseSecretRef, seal } from '../../lib/infrastructure/secretBox';
import { resolveSecret, SecretUnavailableError, describeSecretRef } from '../../lib/infrastructure/secrets';
import { addressAllowed, checkTarget, classifyAddress, localTargetsAllowed, TargetRefusedError } from '../../lib/infrastructure/targetGuard';
import {
  coordinatesChanged,
  configEditable,
  InfraInputError,
  MAX_POOL_PER_ORG,
  parseDatabaseConfigInput,
  parseDatabaseUrl,
  sameAsSharedDatabase,
  statusAfterCheck,
  DATABASE_STATUSES
} from '../../lib/infrastructure/databaseConfigRules';
import { DatabaseUnavailableError, PoolRegistry, type PoolKey } from '../../lib/infrastructure/poolRegistry';
import { dedicatedSequelizeOptions } from '../../lib/infrastructure/dedicatedBundle';
import type { DatabaseTarget } from '../../lib/infrastructure/databaseConfigStore';

// Phase 4 — infrastructure abstraction: the pure parts (docs/enterprise-saas-audit.md §12).

describe('schema version', () => {
  it('EXPECTED_SCHEMA_VERSION is the newest migration — update it with every new migration', () => {
    const newest = readdirSync(join(__dirname, '../../db/migrations')).filter((f) => f.endsWith('.js')).sort().at(-1);
    expect(EXPECTED_SCHEMA_VERSION).toBe(newest);
  });

  it('a database is current only at or past the expected migration', () => {
    expect(schemaIsCurrent(EXPECTED_SCHEMA_VERSION)).toBe(true);
    expect(schemaIsCurrent('99991231000000-future.js')).toBe(true);
    expect(schemaIsCurrent('20200101000000-old.js')).toBe(false);
    expect(schemaIsCurrent(null)).toBe(false);
    expect(schemaIsCurrent('')).toBe(false);
  });
});

describe('secret references and the local secret box', () => {
  it('accepts only well-formed references', () => {
    expect(parseSecretRef('env:ACME_DB_PASSWORD')).toEqual({ kind: 'env', id: 'ACME_DB_PASSWORD' });
    expect(parseSecretRef('local:6f1d2c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')).toEqual({ kind: 'local', id: '6f1d2c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f' });
    expect(parseSecretRef('aws-sm:arn:aws:secretsmanager:ap-south-1:123456789012:secret:acme/db-AbCdEf')?.kind).toBe('aws-sm');
    for (const bad of ['', 'postgres://u:p@h/db', 'env:lower', 'env:PATH;rm', 'local:not-a-uuid', 'aws-sm:arn:aws:s3:::bucket', 'vault:x', null, 42]) {
      expect(parseSecretRef(bad), String(bad)).toBeNull();
    }
  });

  it('seals and opens with AES-256-GCM; the ciphertext is bound to its row id', () => {
    const key = randomBytes(32);
    const box = seal('s3cret-pass', key, 'row-1');
    expect(box.ciphertext).not.toContain('s3cret');
    expect(box.keyId).toBe(keyId(key));
    expect(open(box, key, 'row-1')).toBe('s3cret-pass');
    expect(() => open(box, key, 'row-2')).toThrow(); // swapped row
    expect(() => open(box, randomBytes(32), 'row-1')).toThrow(); // other key
    const tampered = { ...box, ciphertext: Buffer.from('x' + box.ciphertext).toString('base64') };
    expect(() => open(tampered, key, 'row-1')).toThrow();
  });

  it('the key must be 32 bytes; local secrets are refused in production', () => {
    expect(() => localKey({})).toThrow(/INFRA_SECRETS_KEY/);
    expect(() => localKey({ INFRA_SECRETS_KEY: 'short' })).toThrow(/32 bytes/);
    expect(localKey({ INFRA_SECRETS_KEY: 'ab'.repeat(32) })).toHaveLength(32);
    expect(localKey({ INFRA_SECRETS_KEY: randomBytes(32).toString('base64') })).toHaveLength(32);
    expect(localSecretsAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(localSecretsAllowed({ NODE_ENV: 'development' })).toBe(true);
  });

  it('resolves env: references and fails closed without leaking anything', async () => {
    const org = '6f1d2c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
    await expect(resolveSecret('env:ACME_DB_PASSWORD', org, { ACME_DB_PASSWORD: 'pw' })).resolves.toBe('pw');
    const missing = resolveSecret('env:ACME_DB_PASSWORD', org, {});
    await expect(missing).rejects.toBeInstanceOf(SecretUnavailableError);
    await expect(resolveSecret('postgres://u:p@h/db', org, {})).rejects.toThrow('The secret reference is not valid.');
    await expect(resolveSecret('aws-sm:arn:aws:secretsmanager:ap-south-1:123456789012:secret:x', org, {})).rejects.toThrow(/not supported/);
    // Refused before any database read.
    await expect(resolveSecret(`local:${org}`, org, { NODE_ENV: 'production' })).rejects.toThrow(/refused in production/);
  });

  it('describes a reference without revealing it', () => {
    expect(describeSecretRef('env:ACME_DB_PASSWORD')).toBe('Environment variable ACME_DB_PASSWORD');
    expect(describeSecretRef('local:6f1d2c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')).toBe('Stored encrypted (development only)');
    expect(describeSecretRef(null)).toBe('none');
  });
});

describe('SSRF target guard', () => {
  it('classifies addresses', () => {
    const cases: [string, string][] = [
      ['8.8.8.8', 'public'],
      ['127.0.0.1', 'loopback'],
      ['169.254.169.254', 'forbidden'],
      ['0.0.0.0', 'forbidden'],
      ['224.0.0.1', 'forbidden'],
      ['255.255.255.255', 'forbidden'],
      ['10.0.0.5', 'private'],
      ['172.16.0.1', 'private'],
      ['172.31.255.255', 'private'],
      ['172.32.0.1', 'public'],
      ['192.168.1.10', 'private'],
      ['100.64.0.1', 'private'],
      ['::1', 'loopback'],
      ['::', 'forbidden'],
      ['fe80::1', 'forbidden'],
      ['ff02::1', 'forbidden'],
      ['fd12:3456::1', 'private'],
      ['fd00:ec2::254', 'forbidden'],
      ['::ffff:127.0.0.1', 'loopback'],
      ['::ffff:169.254.169.254', 'forbidden'],
      ['2606:4700::1111', 'public'],
      ['not-an-ip', 'forbidden']
    ];
    for (const [ip, cls] of cases) expect(classifyAddress(ip), ip).toBe(cls);
  });

  it('never allows forbidden addresses; private only with a private network; loopback only for local tests', () => {
    expect(addressAllowed('forbidden', { allowPrivateNetwork: true, allowLocal: true })).toBe(false);
    expect(addressAllowed('private', { allowPrivateNetwork: false })).toBe(false);
    expect(addressAllowed('private', { allowPrivateNetwork: true })).toBe(true);
    expect(addressAllowed('loopback', { allowPrivateNetwork: true })).toBe(false);
    expect(addressAllowed('loopback', { allowPrivateNetwork: false, allowLocal: true })).toBe(true);
    expect(localTargetsAllowed({ NODE_ENV: 'production', INFRA_ALLOW_LOCAL_TARGETS: '1' })).toBe(false);
    expect(localTargetsAllowed({ NODE_ENV: 'test', INFRA_ALLOW_LOCAL_TARGETS: '1' })).toBe(true);
  });

  it('resolves once, refuses when ANY answer is not allowed, and pins the checked address', async () => {
    const resolver = (answers: string[]) => async () => answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    const policy = { allowPrivateNetwork: false };
    await expect(checkTarget('db.example.com', 5432, policy, resolver(['52.1.2.3']))).resolves.toEqual({ host: 'db.example.com', address: '52.1.2.3', port: 5432 });
    // DNS answer mixing a public and the metadata address (rebinding setup).
    await expect(checkTarget('db.example.com', 5432, policy, resolver(['52.1.2.3', '169.254.169.254']))).rejects.toBeInstanceOf(TargetRefusedError);
    await expect(checkTarget('db.example.com', 5432, policy, resolver(['10.1.2.3']))).rejects.toThrow(/private network/);
    await expect(checkTarget('db.example.com', 5432, { allowPrivateNetwork: true }, resolver(['10.1.2.3']))).resolves.toMatchObject({ address: '10.1.2.3' });
    await expect(checkTarget('169.254.169.254', 5432, policy)).rejects.toBeInstanceOf(TargetRefusedError);
    await expect(checkTarget('127.0.0.1', 5432, policy)).rejects.toBeInstanceOf(TargetRefusedError);
    await expect(checkTarget('db.example.com', 22, policy, resolver(['52.1.2.3']))).rejects.toThrow(/Port 22/);
    await expect(checkTarget('db example.com', 5432, policy)).rejects.toThrow(/not valid/);
    await expect(checkTarget('http://db.example.com', 5432, policy)).rejects.toThrow(/not valid/);
    await expect(checkTarget('nowhere.invalid', 5432, policy, async () => { throw new Error('ENOTFOUND'); })).rejects.toThrow(/could not be resolved/);
  });
});

describe('own database given as a URL', () => {
  const stores = { vault: true, local: false };

  it('splits the URL; the password goes to the vault and no field holds the URL', () => {
    const input = parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: 'postgres://matrix_iq:p%40ss%3Aw0rd@DB.Acme.com:6543/acme?sslmode=require' }, stores);
    expect(input).toMatchObject({ mode: 'dedicated', provider: 'customer_managed', host: 'db.acme.com', port: 6543, databaseName: 'acme', username: 'matrix_iq', tlsMode: 'require', allowPrivateNetwork: false, caCertRef: null });
    expect(input.secret).toEqual({ kind: 'vault', value: 'p@ss:w0rd' });
    expect(JSON.stringify({ ...input, secret: null })).not.toContain('p@ss');
  });

  it('defaults to port 5432 and an encrypted connection; verify-full only when asked', () => {
    expect(parseDatabaseUrl('postgresql://u:p@db.acme.com/acme')).toMatchObject({ port: 5432, tlsMode: 'require' });
    expect(parseDatabaseUrl('postgres://u:p@db.acme.com/acme?sslmode=verify-full').tlsMode).toBe('verify-full');
    expect(parseDatabaseUrl('postgres://u:p@db.acme.com/acme?sslmode=verify-ca').tlsMode).toBe('verify-full');
    expect(parseDatabaseUrl('postgres://u:p@db.acme.com/acme?sslmode=prefer').tlsMode).toBe('require');
  });

  it('takes a Supabase pooler URL: dotted user name, port 6543, %-encoded password', () => {
    const input = parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: 'postgresql://postgres.abcdefghijklmnop:pa%23ss123@aws-1-eu-west-1.pooler.supabase.com:6543/postgres' }, stores);
    expect(input).toMatchObject({ host: 'aws-1-eu-west-1.pooler.supabase.com', port: 6543, databaseName: 'postgres', username: 'postgres.abcdefghijklmnop', tlsMode: 'require' });
    expect(input.secret).toEqual({ kind: 'vault', value: 'pa#ss123' });
    expect(parseDatabaseUrl('postgres://matrix@acme-server:p@db.acme.com/acme').username).toBe('matrix@acme-server');
    expect(() => parseDatabaseUrl('postgres://bad%20user:p@db.acme.com/acme')).toThrow(/user name/);
    expect(() => parseDatabaseUrl("postgres://x%27%3Bdrop:p@db.acme.com/acme")).toThrow(/user name/);
  });

  it('recognises NANTA’s own database so it is never used as an organization’s', () => {
    const shared = 'postgres://app:pw@main.nanta.example:5432/matrixiq';
    expect(sameAsSharedDatabase({ host: 'main.nanta.example', port: 5432, databaseName: 'matrixiq' }, shared)).toBe(true);
    expect(sameAsSharedDatabase({ host: 'main.nanta.example', port: 5432, databaseName: 'other' }, shared)).toBe(false);
    expect(sameAsSharedDatabase({ host: 'db.acme.com', port: 5432, databaseName: 'matrixiq' }, shared)).toBe(false);
    expect(sameAsSharedDatabase({ host: 'main.nanta.example', port: 5432, databaseName: 'matrixiq' }, undefined)).toBe(false);
  });

  it('a private IP literal is allowed as the customer network; sslmode=disable only there', () => {
    expect(parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: 'postgres://u:p@10.0.0.5/acme?sslmode=disable' }, stores)).toMatchObject({ allowPrivateNetwork: true, tlsMode: 'disable' });
    expect(() => parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: 'postgres://u:p@db.acme.com/acme?sslmode=disable' }, stores)).toThrow(/private IP/);
    expect(parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: 'postgres://u:p@db.acme.com/acme' }, stores).allowPrivateNetwork).toBe(false);
  });

  it('uses the development store only when there is no vault, and refuses when neither exists', () => {
    expect(parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: 'postgres://u:p@db.acme.com/acme' }, { vault: false, local: true }).secret.kind).toBe('local');
    expect(() => parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: 'postgres://u:p@db.acme.com/acme' }, { vault: false, local: false })).toThrow(/INFRA_VAULT_KEYS/);
  });

  it('refuses bad URLs without echoing the password', () => {
    const bad = (url: string, re: RegExp) => {
      let message = '';
      try {
        parseDatabaseUrl(url);
      } catch (error) {
        expect(error).toBeInstanceOf(InfraInputError);
        message = (error as Error).message;
      }
      expect(message).toMatch(re);
      expect(message).not.toContain('s3cret');
    };
    bad('', /Enter the database URL/);
    bad('not a url s3cret', /not valid/);
    bad('mysql://u:s3cret@db.acme.com/acme', /postgres:\/\//);
    bad('postgres://u:s3cret@db.acme.com:22/acme', /port must be/);
    bad('postgres://u:s3cret@db.acme.com/', /valid database/);
    bad('postgres://u:s3cret@db.acme.com/ac;me', /valid database/);
    bad('postgres://:s3cret@db.acme.com/acme', /user name/);
    bad('postgres://u@db.acme.com/acme', /password/);
    bad('postgres://u:s3cret@db.acme.com/acme?sslmode=bogus', /sslmode/);
    bad('postgres://u:%E0%A4s3cret@db.acme.com/acme', /%-escape/);
  });

  it('switching back to the NANTA database needs no URL', () => {
    expect(parseDatabaseConfigInput({ mode: 'shared' }, stores).mode).toBe('shared');
  });
});

describe('database configuration rules', () => {
  const dedicated = { mode: 'dedicated', provider: 'aws_rds', host: 'Acme.Cluster.rds.amazonaws.com', port: 5432, databaseName: 'acme', username: 'matrixiq', secret: { kind: 'env', name: 'ACME_DB_PASSWORD' } };

  it('parses a dedicated configuration', () => {
    const input = parseDatabaseConfigInput(dedicated);
    expect(input).toMatchObject({ mode: 'dedicated', host: 'acme.cluster.rds.amazonaws.com', tlsMode: 'verify-full', poolMax: 3, allowPrivateNetwork: false });
    expect(input.secret).toEqual({ kind: 'env', name: 'ACME_DB_PASSWORD' });
  });

  it('refuses unsafe or incomplete settings', () => {
    const bad = (patch: Record<string, unknown>) => () => parseDatabaseConfigInput({ ...dedicated, ...patch });
    expect(bad({ host: '' })).toThrow(InfraInputError);
    expect(bad({ host: 'a b' })).toThrow(/host/);
    expect(bad({ port: 22 })).toThrow(/Port/);
    expect(bad({ databaseName: 'x; DROP' })).toThrow(/database name/);
    expect(bad({ allowPrivateNetwork: true })).toThrow(/private network/); // aws_rds
    expect(bad({ tlsMode: 'disable' })).toThrow(/TLS/);
    expect(bad({ poolMax: MAX_POOL_PER_ORG + 1 })).toThrow(/Pool size/);
    expect(bad({ statementTimeoutMs: 10 })).toThrow(/timeout/);
    expect(bad({ secret: { kind: 'env', name: 'lower' } })).toThrow(/environment variable/);
    expect(bad({ secret: { kind: 'local', value: '' } })).toThrow(/password/);
    expect(bad({ caCertRef: 'local:6f1d2c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f' })).toThrow(/CA certificate/);
    expect(bad({ mode: 'other' })).toThrow(/Mode/);
  });

  it('allows a private network (and then no TLS) only for on-premises / customer-managed', () => {
    const onPrem = parseDatabaseConfigInput({ ...dedicated, provider: 'on_prem', host: '10.0.0.5', allowPrivateNetwork: true, tlsMode: 'disable' });
    expect(onPrem).toMatchObject({ allowPrivateNetwork: true, tlsMode: 'disable' });
  });

  it('shared mode needs no coordinates', () => {
    expect(parseDatabaseConfigInput({ mode: 'shared' }).mode).toBe('shared');
  });

  it('a connection test never activates a database', () => {
    for (const status of DATABASE_STATUSES) {
      for (const ok of [true, false]) for (const schema of [true, false]) {
        const next = statusAfterCheck(status, ok, schema);
        if (status !== 'active') expect(next).not.toBe('active');
      }
    }
    expect(statusAfterCheck('draft', true, true)).toBe('ready');
    expect(statusAfterCheck('draft', true, false)).toBe('validated');
    expect(statusAfterCheck('ready', false, true)).toBe('error');
    expect(statusAfterCheck('active', false, false)).toBe('active');
    expect(statusAfterCheck('disabled', true, true)).toBe('disabled');
  });

  it('an active configuration is not editable here; a changed coordinate or secret needs a new test', () => {
    expect(configEditable('active')).toBe(false);
    expect(configEditable('ready')).toBe(true);
    const input = parseDatabaseConfigInput(dedicated);
    const before = { mode: input.mode, host: input.host, port: input.port, databaseName: input.databaseName, username: input.username, tlsMode: input.tlsMode, caCertRef: input.caCertRef, allowPrivateNetwork: input.allowPrivateNetwork };
    expect(coordinatesChanged(before, { ...input, secret: { kind: 'keep' } })).toBe(false);
    expect(coordinatesChanged(before, input)).toBe(true); // new secret
    expect(coordinatesChanged(before, { ...input, secret: { kind: 'keep' }, port: 6543 })).toBe(true);
    expect(coordinatesChanged(null, input)).toBe(true);
  });
});

describe('dedicated connection options', () => {
  const target: DatabaseTarget = {
    orgId: '6f1d2c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', version: 2, host: 'db.example.com', port: 5432, database: 'acme', username: 'matrixiq',
    secretRef: 'env:ACME_DB_PASSWORD', caCertRef: null, tlsMode: 'verify-full', allowPrivateNetwork: false, poolMax: 4, statementTimeoutMs: 30000, schemaVersion: EXPECTED_SCHEMA_VERSION
  };

  it('verifies TLS by default, caps the pool, sets timeouts, never logs and holds no secret', () => {
    const options = dedicatedSequelizeOptions(target);
    expect(options.dialectOptions.ssl).toEqual({ rejectUnauthorized: true, servername: 'db.example.com' });
    expect(options.pool.max).toBe(4);
    expect(options.dialectOptions.statement_timeout).toBe(30000);
    expect(options.logging).toBe(false);
    const { dialectModule: _pg, ...ours } = options;
    void _pg;
    expect(JSON.stringify(ours)).not.toMatch(/password|ACME_DB_PASSWORD/i);
    expect(dedicatedSequelizeOptions({ ...target, tlsMode: 'require' }).dialectOptions.ssl).toEqual({ rejectUnauthorized: false });
    expect(dedicatedSequelizeOptions({ ...target, tlsMode: 'disable' }).dialectOptions.ssl).toBe(false);
  });
});

describe('pool registry', () => {
  function setup(overrides: Partial<ConstructorParameters<typeof PoolRegistry>[0]> = {}) {
    let now = 1_000_000;
    const closed: string[] = [];
    const created: string[] = [];
    const events = new Map<string, { onConnectFailure(): void; onConnectSuccess(): void }>();
    const registry = new PoolRegistry<{ id: string; close(): Promise<void> }>({
      factory: (key: PoolKey, ev) => {
        const id = `${key.orgId}@${key.version}`;
        created.push(id);
        events.set(key.orgId, ev);
        return { id, close: async () => void closed.push(id) };
      },
      connectionBudget: 10,
      maxBundles: 3,
      idleMs: 1000,
      breakerThreshold: 2,
      breakerCooldownMs: 5000,
      now: () => now,
      ...overrides
    });
    return { registry, closed, created, events, tick: (ms: number) => void (now += ms) };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('reuses a bundle for the same configuration version and replaces it when the version changes', async () => {
    const { registry, closed, created } = setup();
    const a1 = registry.get({ orgId: 'A', version: 1, poolMax: 3 });
    expect(registry.get({ orgId: 'A', version: 1, poolMax: 3 })).toBe(a1);
    const a2 = registry.get({ orgId: 'A', version: 2, poolMax: 3 });
    expect(a2).not.toBe(a1);
    await flush();
    expect(created).toEqual(['A@1', 'A@2']);
    expect(closed).toEqual(['A@1']);
  });

  it('keeps the total of pool sizes within the budget by closing the least recently used', async () => {
    const { registry, closed } = setup();
    registry.get({ orgId: 'A', version: 1, poolMax: 4 });
    registry.get({ orgId: 'B', version: 1, poolMax: 4 });
    registry.get({ orgId: 'A', version: 1, poolMax: 4 }); // A is now most recent
    registry.get({ orgId: 'C', version: 1, poolMax: 4 }); // 12 > 10: evict B
    await flush();
    expect(closed).toEqual(['B@1']);
    expect(registry.connectionsInUse()).toBeLessThanOrEqual(10);
    expect(registry.stats().map((s) => s.orgId)).toEqual(['A', 'C']);
  });

  it('caps the number of bundles', async () => {
    const { registry, closed } = setup({ connectionBudget: 100 });
    for (const org of ['A', 'B', 'C', 'D']) registry.get({ orgId: org, version: 1, poolMax: 1 });
    await flush();
    expect(closed).toEqual(['A@1']);
  });

  it('closes idle bundles', async () => {
    const { registry, closed, tick } = setup();
    registry.get({ orgId: 'A', version: 1, poolMax: 1 });
    tick(500);
    registry.get({ orgId: 'B', version: 1, poolMax: 1 });
    tick(600);
    expect(registry.sweepIdle()).toBe(1);
    await flush();
    expect(closed).toEqual(['A@1']);
  });

  it('opens the circuit after repeated connection failures, refuses fast, then lets one retry through', async () => {
    const { registry, events, tick, closed } = setup();
    registry.get({ orgId: 'A', version: 1, poolMax: 1 });
    events.get('A')!.onConnectFailure();
    expect(registry.breakerOpen('A')).toBe(false);
    events.get('A')!.onConnectFailure();
    expect(registry.breakerOpen('A')).toBe(true);
    await flush();
    expect(closed).toEqual(['A@1']); // the broken pool is not reused
    expect(() => registry.get({ orgId: 'A', version: 1, poolMax: 1 })).toThrow(DatabaseUnavailableError);
    // Other organizations are unaffected.
    expect(() => registry.get({ orgId: 'B', version: 1, poolMax: 1 })).not.toThrow();
    tick(5001);
    expect(() => registry.get({ orgId: 'A', version: 1, poolMax: 1 })).not.toThrow();
    events.get('A')!.onConnectSuccess();
    expect(registry.breakerOpen('A')).toBe(false);
  });

  it('drops bundles no longer routed (deactivated or changed)', async () => {
    const { registry, closed } = setup({ connectionBudget: 100 });
    registry.get({ orgId: 'A', version: 1, poolMax: 1 });
    registry.get({ orgId: 'B', version: 1, poolMax: 1 });
    registry.get({ orgId: 'C', version: 1, poolMax: 1 });
    registry.reconcile(new Map([['A', { version: 1 }], ['B', { version: 2 }]]));
    await flush();
    expect(closed.sort()).toEqual(['B@1', 'C@1']);
  });

  it('a failing close never throws into the caller', async () => {
    const onClose = vi.fn();
    const registry = new PoolRegistry<{ close(): Promise<void> }>({ factory: () => ({ close: async () => { throw new Error('boom'); } }), onClose });
    registry.get({ orgId: 'A', version: 1, poolMax: 1 });
    registry.retire('A', 'test');
    await flush();
    expect(onClose).toHaveBeenCalledWith('A', 'test', expect.any(Error));
  });
});
