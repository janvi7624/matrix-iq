import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activationProblem,
  bucketPolicy,
  describeS3Error,
  normalizePrefix,
  objectKey,
  parseStorageConfigInput,
  sseParams,
  StorageInputError,
  storageStatusAfterCheck,
  validBucketName,
  validKmsKeyArn,
  validRegion,
  STORAGE_STATUSES
} from '../../lib/infrastructure/storageConfigRules';
import { testStorageLocation } from '../../lib/infrastructure/storageTest';
import type { StorageConfigRow, StorageTarget } from '../../lib/infrastructure/storageConfigStore';

// Phase 5 — per-organization S3 file storage (docs/enterprise-saas-audit.md §13).
// No AWS: S3 is a fake that records every command.

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const KMS = 'arn:aws:kms:ap-south-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab';

describe('storage configuration rules', () => {
  it('validates bucket names (no dots), regions and KMS keys', () => {
    for (const ok of ['acme-files', 'abc', 'a1-b2-c3']) expect(validBucketName(ok), ok).toBe(true);
    for (const bad of ['ab', 'Acme', 'acme.files', '-acme', 'acme-', 'xn--acme', 'sthree-x', 'x-s3alias', '192-168-1-1', 'a'.repeat(64)]) expect(validBucketName(bad), bad).toBe(false);
    expect(validRegion('ap-south-1')).toBe(true);
    expect(validRegion('us-gov-west-1')).toBe(true);
    for (const bad of ['', 'localhost', 'ap-south', 'evil.com', 'ap-south-1.evil.com']) expect(validRegion(bad), bad).toBe(false);
    expect(validKmsKeyArn(KMS, 'ap-south-1')).toBe(true);
    expect(validKmsKeyArn('arn:aws:kms:ap-south-1:123456789012:alias/acme', 'ap-south-1')).toBe(true);
    expect(validKmsKeyArn(KMS, 'eu-west-1')).toBe(false); // SSE-KMS needs a key in the bucket's region
    expect(validKmsKeyArn('arn:aws:s3:::bucket', 'ap-south-1')).toBe(false);
  });

  it('normalizes a prefix and refuses traversal', () => {
    expect(normalizePrefix('')).toBe('');
    expect(normalizePrefix('/matrixiq')).toBe('matrixiq/');
    expect(normalizePrefix('tenants/acme/')).toBe('tenants/acme/');
    for (const bad of ['../x', 'a/../b', 'a//b', 'a b', '.hidden', 'a/./b']) expect(() => normalizePrefix(bad), bad).toThrow(StorageInputError);
  });

  it('parses a configuration; a customer bucket needs its owner account', () => {
    expect(parseStorageConfigInput({ mode: 'shared', bucket: 'ignored' })).toMatchObject({ mode: 'shared', bucket: null });
    expect(parseStorageConfigInput({ mode: 'nanta_dedicated', bucket: 'Acme-Files', region: 'ap-south-1', prefix: 'mx' })).toMatchObject({
      bucket: 'acme-files', prefix: 'mx/', expectedBucketOwner: null, kmsKeyArn: null
    });
    expect(() => parseStorageConfigInput({ mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1' })).toThrow(/account ID/);
    expect(() => parseStorageConfigInput({ mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', expectedBucketOwner: '123' })).toThrow(/12 digits/);
    expect(() => parseStorageConfigInput({ mode: 'nanta_dedicated', bucket: 'acme-files', region: 'ap-south-1', kmsKeyArn: KMS.replace('ap-south-1', 'eu-west-1') })).toThrow(/same region/);
    expect(() => parseStorageConfigInput({ mode: 'other' })).toThrow(/Unknown/);
    // No endpoint override exists: an extra field is simply ignored.
    expect(parseStorageConfigInput({ mode: 'nanta_dedicated', bucket: 'acme-files', region: 'ap-south-1', endpoint: 'http://169.254.169.254' })).not.toHaveProperty('endpoint');
  });

  it('keys stay under the prefix; every write is encrypted', () => {
    expect(objectKey('mx/', `orgs/${ORG_A}/bills/a.pdf`)).toBe(`mx/orgs/${ORG_A}/bills/a.pdf`);
    expect(sseParams(null)).toEqual({ ServerSideEncryption: 'AES256' });
    expect(sseParams(KMS)).toEqual({ ServerSideEncryption: 'aws:kms', SSEKMSKeyId: KMS, BucketKeyEnabled: true });
  });

  it('the generated bucket policy grants only object access on the prefix, listing of the org folder, and denies plain HTTP', () => {
    const { bucketPolicy: text, kmsKeyPolicyStatement } = bucketPolicy({ bucket: 'acme-files', prefix: 'mx/', orgId: ORG_A, principalArn: 'arn:aws:iam::111122223333:user/matrixiq', kmsKeyArn: KMS });
    const policy = JSON.parse(text);
    const allow = policy.Statement.find((s: { Sid: string }) => s.Sid === 'MatrixIQObjectAccess');
    expect(allow.Principal).toEqual({ AWS: 'arn:aws:iam::111122223333:user/matrixiq' });
    expect(allow.Resource).toBe('arn:aws:s3:::acme-files/mx/*');
    expect(allow.Action).toEqual(['s3:GetObject', 's3:PutObject', 's3:DeleteObject']);
    const list = policy.Statement.find((s: { Sid: string }) => s.Sid === 'MatrixIQListOwnFolder');
    expect(list).toMatchObject({ Effect: 'Allow', Action: 's3:ListBucket', Resource: 'arn:aws:s3:::acme-files', Condition: { StringLike: { 's3:prefix': `mx/orgs/${ORG_A}/*` } } });
    expect(policy.Statement.filter((s: { Effect: string }) => s.Effect === 'Allow')).toHaveLength(2);
    expect(text).not.toMatch(/PutBucketPolicy|ListAllMyBuckets|s3:\*"\s*,\s*"Resource": "arn:aws:s3:::acme-files\/mx/);
    expect(policy.Statement.find((s: { Effect: string }) => s.Effect === 'Deny').Condition).toEqual({ Bool: { 'aws:SecureTransport': 'false' } });
    expect(JSON.parse(kmsKeyPolicyStatement!).Condition.StringEquals['kms:ViaService']).toBe('s3.ap-south-1.amazonaws.com');
  });

  it('a test never activates; activation needs a recent passing test of this version', () => {
    for (const status of STORAGE_STATUSES) for (const ok of [true, false]) if (status !== 'active') expect(storageStatusAfterCheck(status, ok)).not.toBe('active');
    const now = new Date('2026-12-17T12:00:00Z');
    const base = { mode: 'customer_s3' as const, status: 'verified' as const, version: 3, lastCheckOk: true, lastCheckVersion: 3, lastCheckedAt: '2026-12-17T10:00:00Z' };
    expect(activationProblem(base, now)).toBeNull();
    expect(activationProblem({ ...base, lastCheckVersion: 2 }, now)).toMatch(/current configuration/);
    expect(activationProblem({ ...base, lastCheckOk: false }, now)).toMatch(/successful/);
    expect(activationProblem({ ...base, lastCheckedAt: '2026-12-15T10:00:00Z' }, now)).toMatch(/24 hours/);
    expect(activationProblem({ ...base, status: 'draft' }, now)).toMatch(/successful storage test/);
    expect(activationProblem({ ...base, status: 'disabled' }, now)).toBeNull(); // re-enable
  });

  it('explains S3 errors without leaking anything', () => {
    expect(describeS3Error({ name: 'AccessDenied' }, 'ap-south-1')).toMatch(/bucket policy/);
    expect(describeS3Error({ name: 'PermanentRedirect' }, 'ap-south-1')).toBe('The bucket is not in ap-south-1.');
    expect(describeS3Error({ name: 'NoSuchBucket' }, null)).toBe('The bucket does not exist.');
  });
});

// ---------------------------------------------------------------------------

type Cmd = { name: string; input: Record<string, unknown> };
function fakeS3(handler: (cmd: Cmd) => unknown) {
  const sent: Cmd[] = [];
  return {
    sent,
    client: {
      send: vi.fn(async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
        const cmd = { name: command.constructor.name, input: command.input };
        sent.push(cmd);
        return handler(cmd);
      })
    }
  };
}
const body = (text: string) => ({ transformToString: async () => text, transformToByteArray: async () => new TextEncoder().encode(text) });

function row(patch: Partial<StorageConfigRow> = {}): StorageConfigRow {
  return {
    organization_id: ORG_A, mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', prefix: 'mx/', kms_key_arn: KMS,
    expected_bucket_owner: '123456789012', ownership_token: 'tok-123', status: 'draft', version: 1, activated_at: null,
    last_checked_at: null, last_check_ok: null, last_check_version: null, updated_by: '', updated_at: '', ...patch
  };
}

describe('storage test', () => {
  function happy(overrides: Partial<Record<string, (cmd: Cmd) => unknown>> = {}) {
    let written = '';
    return fakeS3((cmd) => {
      if (cmd.name === 'PutObjectCommand') written = String(cmd.input.Body);
      if (overrides[cmd.name]) return overrides[cmd.name]!(cmd);
      if (cmd.name === 'GetObjectCommand' && String(cmd.input.Key).endsWith('.matrixiq-ownership')) return { Body: body('tok-123\n') };
      if (cmd.name === 'PutObjectCommand') return { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: KMS };
      if (cmd.name === 'GetObjectCommand') return { Body: body(written) };
      return {};
    });
  }

  it('checks ownership, an encrypted write, read-back and delete — every request names the bucket owner', async () => {
    const s3 = happy();
    const outcome = await testStorageLocation(row(), () => s3.client as never);
    expect(outcome.ok, outcome.message).toBe(true);
    expect(outcome.message).toMatch(/ownership confirmed/);
    expect(s3.sent.map((c) => c.name)).toEqual(['GetObjectCommand', 'PutObjectCommand', 'GetObjectCommand', 'DeleteObjectCommand']);
    for (const c of s3.sent) {
      expect(c.input.ExpectedBucketOwner).toBe('123456789012');
      expect(String(c.input.Key).startsWith('mx/')).toBe(true);
    }
    expect(s3.sent[1].input).toMatchObject({ ServerSideEncryption: 'aws:kms', SSEKMSKeyId: KMS });
  });

  it('fails when the ownership file is missing or holds another token (confused deputy)', async () => {
    const missing = happy({ GetObjectCommand: () => { throw Object.assign(new Error('nf'), { name: 'NoSuchKey' }); } });
    expect((await testStorageLocation(row(), () => missing.client as never)).message).toMatch(/ownership file .* is missing/);
    expect(missing.sent.some((c) => c.name === 'PutObjectCommand')).toBe(false); // nothing written to an unproven bucket
    const other = happy();
    const wrong = await testStorageLocation(row({ ownership_token: 'org-b-token' }), () => other.client as never);
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toMatch(/token/);
  });

  it('fails when S3 used another KMS key, or access is denied', async () => {
    const otherKey = happy({ PutObjectCommand: () => ({ ServerSideEncryption: 'aws:kms', SSEKMSKeyId: KMS.replace('1234abcd', 'ffffffff') }) });
    expect((await testStorageLocation(row(), () => otherKey.client as never)).message).toMatch(/different KMS key/);
    const denied = happy({ PutObjectCommand: () => { throw Object.assign(new Error('denied'), { name: 'AccessDenied' }); } });
    expect((await testStorageLocation(row(), () => denied.client as never)).message).toMatch(/Access denied/);
  });

  it('a NANTA-owned bucket needs no ownership file; a delete refusal is only a warning', async () => {
    const s3 = happy({ DeleteObjectCommand: () => { throw Object.assign(new Error('denied'), { name: 'AccessDenied' }); }, PutObjectCommand: () => ({ ServerSideEncryption: 'AES256' }) });
    const outcome = await testStorageLocation(row({ mode: 'nanta_dedicated', kms_key_arn: null, expected_bucket_owner: null }), () => s3.client as never);
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toMatch(/Could not delete/);
    expect(s3.sent[0].name).toBe('PutObjectCommand');
    expect(s3.sent[0].input).not.toHaveProperty('ExpectedBucketOwner');
  });
});

// ---------------------------------------------------------------------------

describe('storage router', () => {
  it('with ORG_STORAGE_ROUTING off it never looks anything up', async () => {
    // The module is mocked for the fileStorage tests below; these test the real one.
    const { orgStorageTarget, __resetStorageRouterForTests } = await vi.importActual<typeof import('../../lib/infrastructure/storageRouter')>('../../lib/infrastructure/storageRouter');
    const load = vi.fn(async () => []);
    __resetStorageRouterForTests(load);
    vi.stubEnv('ORG_STORAGE_ROUTING', '');
    expect(await orgStorageTarget(ORG_A)).toBeNull();
    expect(load).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('with it on, returns the organization’s location and fails closed when nothing could be loaded', async () => {
    // The module is mocked for the fileStorage tests below; these test the real one.
    const { orgStorageTarget, __resetStorageRouterForTests } = await vi.importActual<typeof import('../../lib/infrastructure/storageRouter')>('../../lib/infrastructure/storageRouter');
    vi.stubEnv('ORG_STORAGE_ROUTING', 'on');
    const target = { orgId: ORG_A, bucket: 'acme-files' } as StorageTarget;
    __resetStorageRouterForTests(async () => [target]);
    expect(await orgStorageTarget(ORG_A)).toBe(target);
    expect(await orgStorageTarget(ORG_B)).toBeNull();
    __resetStorageRouterForTests(async () => { throw new Error('control plane down'); });
    await expect(orgStorageTarget(ORG_A)).rejects.toThrow('control plane down');
    vi.unstubAllEnvs();
  });
});

// ---------------------------------------------------------------------------
// lib/fileStorage.ts with a routed organization location.

const state = vi.hoisted(() => ({
  orgId: '',
  target: null as unknown,
  routingError: null as Error | null,
  dbRows: new Map<string, { data: Buffer; content_type: string; organization_id: string }>(),
  sent: [] as { name: string; input: Record<string, unknown> }[],
  bucket: new Map<string, Buffer>()
}));

vi.mock('../../lib/db', () => ({
  sequelize: {
    query: vi.fn(async (sql: string, opts: { bind: Record<string, unknown> }) => {
      const b = opts.bind;
      if (sql.includes('INSERT INTO file_objects')) {
        state.dbRows.set(String(b.path), { data: b.data as Buffer, content_type: String(b.contentType), organization_id: String(b.orgId) });
        return [{ path: b.path }];
      }
      if (sql.includes('SELECT data, content_type')) {
        const r = state.dbRows.get(String(b.path));
        return r && r.organization_id === b.orgId ? [r] : [];
      }
      if (sql.includes('SELECT path FROM file_objects')) {
        return (b.paths as string[]).filter((p) => state.dbRows.get(p)?.organization_id === b.orgId).map((path) => ({ path }));
      }
      return [];
    })
  }
}));
vi.mock('../../lib/tenant/scoping', () => ({ sqlOrgId: async () => state.orgId }));
vi.mock('../../lib/infrastructure/storageRouter', () => ({
  orgStorageTarget: async () => {
    if (state.routingError) throw state.routingError;
    return state.target;
  }
}));
vi.mock('../../lib/infrastructure/s3Clients', () => ({
  s3ClientFor: () => ({
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const cmd = { name: command.constructor.name, input: command.input };
      state.sent.push(cmd);
      const key = String(cmd.input.Key);
      if (cmd.name === 'PutObjectCommand') {
        state.bucket.set(key, cmd.input.Body as Buffer);
        return {};
      }
      const bytes = state.bucket.get(key);
      if (!bytes) throw Object.assign(new Error('nf'), { name: 'NoSuchKey' });
      return cmd.name === 'GetObjectCommand' ? { Body: { transformToByteArray: async () => new Uint8Array(bytes) }, ContentType: 'application/pdf' } : {};
    }
  })
}));

const PDF = () => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], 'bill.pdf');
const targetFor = (writable: boolean): StorageTarget => ({
  orgId: ORG_A, version: 2, mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', prefix: 'mx/', kmsKeyArn: KMS, expectedBucketOwner: '123456789012', writable
});

describe('file storage routing', () => {
  beforeEach(() => {
    state.orgId = ORG_A;
    state.target = null;
    state.routingError = null;
    state.dbRows.clear();
    state.sent.length = 0;
    state.bucket.clear();
    vi.stubEnv('FILE_STORAGE', '');
  });

  it('without an organization location, files go to the shared store exactly as before', async () => {
    const { putFile, getFile } = await import('../../lib/fileStorage');
    const { pathname } = await putFile('bills/a.pdf', PDF());
    expect(pathname).toBe(`orgs/${ORG_A}/bills/a.pdf`);
    expect(state.dbRows.has(pathname)).toBe(true);
    expect(state.sent).toEqual([]);
    expect(await getFile(pathname)).not.toBeNull();
  });

  it('an active location receives new files under its prefix, encrypted, with the bucket owner', async () => {
    state.target = targetFor(true);
    const { putFile, getFile, filesExist } = await import('../../lib/fileStorage');
    const { pathname } = await putFile('bills/a.pdf', PDF());
    expect(state.dbRows.size).toBe(0);
    expect(state.sent[0]).toMatchObject({
      name: 'PutObjectCommand',
      input: { Bucket: 'acme-files', Key: `mx/${pathname}`, ServerSideEncryption: 'aws:kms', SSEKMSKeyId: KMS, ExpectedBucketOwner: '123456789012' }
    });
    expect((await getFile(pathname))?.contentType).toBe('application/pdf');
    expect([...(await filesExist([pathname]))]).toEqual([pathname]);
  });

  it('files stored before activation stay readable from the shared store', async () => {
    const { putFile, getFile, filesExist } = await import('../../lib/fileStorage');
    const { pathname } = await putFile('bills/old.pdf', PDF());
    state.target = targetFor(true);
    expect(await getFile(pathname)).not.toBeNull();
    expect([...(await filesExist([pathname]))]).toEqual([pathname]);
  });

  it('a disabled location is read-only: new files go to the shared store, its files still open', async () => {
    state.target = targetFor(true);
    const { putFile, getFile } = await import('../../lib/fileStorage');
    const inBucket = (await putFile('bills/a.pdf', PDF())).pathname;
    state.target = targetFor(false);
    const afterDisable = (await putFile('bills/b.pdf', PDF())).pathname;
    expect(state.dbRows.has(afterDisable)).toBe(true);
    expect(state.bucket.has(`mx/${afterDisable}`)).toBe(false);
    expect(await getFile(inBucket)).not.toBeNull();
  });

  it("another organization's key is never fetched from this organization's bucket", async () => {
    state.target = targetFor(true);
    const { getFile } = await import('../../lib/fileStorage');
    expect(await getFile(`orgs/${ORG_B}/bills/a.pdf`)).toBeNull();
    expect(state.sent).toEqual([]);
  });

  it('fails closed when routing cannot be determined', async () => {
    state.routingError = new Error('control plane down');
    const { putFile, getFile, StorageUnavailableError } = await import('../../lib/fileStorage');
    await expect(putFile('bills/a.pdf', PDF())).rejects.toBeInstanceOf(StorageUnavailableError);
    await expect(getFile(`orgs/${ORG_A}/bills/a.pdf`)).rejects.toBeInstanceOf(StorageUnavailableError);
    expect(state.dbRows.size).toBe(0);
  });
});
