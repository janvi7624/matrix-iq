import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileMoveDeps, FileMoveRow, FileMoveStore } from '../../lib/infrastructure/fileMove';
import type { StorageConfigRow } from '../../lib/infrastructure/storageConfigStore';

// "Move all data" — the file part (docs/enterprise-saas-audit.md §30): files
// copied between NANTA's shared bucket and an organization's own bucket, in
// both directions, through an in-memory S3. Nothing is ever deleted.

vi.mock('../../lib/fileStorage', () => ({ sharedS3Bucket: () => null }));

const { startFileMove, fileMovesAvailable } = await import('../../lib/infrastructure/fileMove');

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWNER = '111122223333';

/* ------------------------------- fake S3 ------------------------------- */

interface Obj { body: Uint8Array; contentType?: string; sse?: string }
const buckets = new Map<string, Map<string, Obj>>();
const bucketOwner: Record<string, string> = { 'acme-files': OWNER };
const denied = new Set<string>(); // "<bucket>:<Command>"
const sent: { bucket: string; command: string; input: Record<string, unknown> }[] = [];

function s3Error(name: string, status: number) {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
}

const client = {
  async send(cmd: { constructor: { name: string }; input: Record<string, unknown> }) {
    const command = cmd.constructor.name;
    const input = cmd.input;
    const bucket = String(input.Bucket);
    sent.push({ bucket, command, input });
    const store = buckets.get(bucket);
    if (!store) throw s3Error('NoSuchBucket', 404);
    if (denied.has(`${bucket}:${command}`)) throw s3Error('AccessDenied', 403);
    if (bucketOwner[bucket] && input.ExpectedBucketOwner !== bucketOwner[bucket]) throw s3Error('AccessDenied', 403);
    const key = String(input.Key ?? '');
    if (command === 'ListObjectsV2Command') {
      const all = [...store.keys()].filter((k) => k.startsWith(String(input.Prefix))).sort();
      const start = input.ContinuationToken ? Number(input.ContinuationToken) : 0;
      const page = all.slice(start, start + 2); // tiny pages: paging is exercised
      const more = start + 2 < all.length;
      return { Contents: page.map((k) => ({ Key: k, Size: store.get(k)!.body.byteLength })), IsTruncated: more, NextContinuationToken: more ? String(start + 2) : undefined };
    }
    if (command === 'HeadObjectCommand') {
      const o = store.get(key);
      if (!o) throw s3Error('NotFound', 404);
      return { ContentLength: o.body.byteLength };
    }
    if (command === 'GetObjectCommand') {
      const o = store.get(key);
      if (!o) throw s3Error('NoSuchKey', 404);
      return { ContentType: o.contentType, Body: { transformToByteArray: async () => o.body } };
    }
    if (command === 'PutObjectCommand') {
      store.set(key, { body: input.Body as Uint8Array, contentType: input.ContentType as string, sse: input.ServerSideEncryption as string });
      return {};
    }
    throw new Error(`unexpected ${command}`);
  }
};

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (o: Obj | undefined) => (o ? new TextDecoder().decode(o.body) : undefined);

/* ---------------------------- control plane ---------------------------- */

let rows: FileMoveRow[] = [];
let cfg: StorageConfigRow;
const calls: string[] = [];

const store: FileMoveStore = {
  running: async (orgId) => rows.find((r) => r.organization_id === orgId && r.status === 'running') ?? null,
  create: async (orgId, direction, by) => {
    const row = { id: `fm${rows.length + 1}`, organization_id: orgId, direction, status: 'running', step: 'start', files_total: 0, files_copied: 0, files_skipped: 0, bytes_copied: 0, message: null, error: null, started_by: by, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), finished_at: null } as FileMoveRow;
    rows.push(row);
    return row.id;
  },
  update: async (id, patch) => {
    const row = rows.find((r) => r.id === id)!;
    const { finished, ...rest } = patch;
    Object.assign(row, rest, { updated_at: new Date().toISOString() }, finished ? { finished_at: new Date().toISOString() } : {});
  }
};

function deps(over: Partial<FileMoveDeps> = {}): FileMoveDeps {
  return {
    shared: () => ({ client, bucket: 'nanta-shared' }),
    ownClient: () => client,
    getConfig: async () => ({ ...cfg }),
    checkStorage: async () => {
      calls.push('test');
      return { ok: true, latencyMs: 1, serverVersion: null, tls: true, schemaVersion: null, message: 'ok' };
    },
    activate: async () => {
      calls.push('activate');
      cfg = { ...cfg, status: 'active', activated_at: cfg.activated_at ?? new Date().toISOString() };
    },
    disable: async () => {
      calls.push('disable');
      cfg = { ...cfg, status: 'disabled' };
    },
    release: async () => {
      calls.push('release');
      cfg = { ...cfg, activated_at: null };
    },
    refresh: async () => void calls.push('refresh'),
    graceMs: 0,
    store,
    ...over
  };
}

beforeEach(() => {
  rows = [];
  calls.length = 0;
  sent.length = 0;
  denied.clear();
  buckets.clear();
  buckets.set('nanta-shared', new Map([
    [`orgs/${ORG}/bills/a.pdf`, { body: bytes('AAAA'), contentType: 'application/pdf' }],
    [`orgs/${ORG}/bills/b.png`, { body: bytes('BBBBBB'), contentType: 'image/png' }],
    [`orgs/${ORG}/platform/spec.pdf`, { body: bytes('SPEC'), contentType: 'application/pdf' }],
    [`orgs/${OTHER}/bills/x.pdf`, { body: bytes('OTHER'), contentType: 'application/pdf' }],
    ['legacy/nanta.pdf', { body: bytes('LEGACY'), contentType: 'application/pdf' }]
  ]));
  buckets.set('acme-files', new Map());
  cfg = {
    organization_id: ORG, mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', prefix: 'mx/', kms_key_arn: null, expected_bucket_owner: OWNER,
    ownership_token: 't', status: 'verified', version: 2, activated_at: null, last_checked_at: null, last_check_ok: true, last_check_version: 2, updated_by: 'x', updated_at: 'x'
  };
});

describe('moving files to the organization’s bucket', () => {
  it('tests, activates, then copies only this organization’s files — encrypted, sizes checked, NANTA keeps its copy', async () => {
    const { id, done } = await startFileMove(ORG, 'to_own', 'ops', deps());
    await done;
    const row = rows.find((r) => r.id === id)!;
    expect(row).toMatchObject({ status: 'done', files_total: 3, files_copied: 3, files_skipped: 0, bytes_copied: 14 });
    // Switched first, copied second: no upload can be missed.
    expect(calls.slice(0, 3)).toEqual(['test', 'activate', 'refresh']);
    const acme = buckets.get('acme-files')!;
    expect([...acme.keys()].sort()).toEqual([`mx/orgs/${ORG}/bills/a.pdf`, `mx/orgs/${ORG}/bills/b.png`, `mx/orgs/${ORG}/platform/spec.pdf`]);
    expect(text(acme.get(`mx/orgs/${ORG}/bills/b.png`))).toBe('BBBBBB');
    expect(acme.get(`mx/orgs/${ORG}/bills/b.png`)!.contentType).toBe('image/png');
    expect(acme.get(`mx/orgs/${ORG}/bills/a.pdf`)!.sse).toBe('AES256');
    // Nothing was deleted from NANTA, and no other organization's file moved.
    expect(buckets.get('nanta-shared')!.size).toBe(5);
    expect(sent.some((s) => s.command.startsWith('Delete'))).toBe(false);
    // Every request to the customer's bucket carries the owner check.
    expect(sent.filter((s) => s.bucket === 'acme-files').every((s) => s.input.ExpectedBucketOwner === OWNER)).toBe(true);
  });

  it('a second run skips files already there with the same size, and re-copies a damaged one', async () => {
    await (await startFileMove(ORG, 'to_own', 'ops', deps())).done;
    buckets.get('acme-files')!.set(`mx/orgs/${ORG}/bills/a.pdf`, { body: bytes('A') });
    const { id, done } = await startFileMove(ORG, 'to_own', 'ops', deps());
    await done;
    expect(rows.find((r) => r.id === id)).toMatchObject({ status: 'done', files_copied: 1, files_skipped: 2 });
    expect(text(buckets.get('acme-files')!.get(`mx/orgs/${ORG}/bills/a.pdf`))).toBe('AAAA');
    // Already active: not tested or activated again.
    expect(calls.filter((c) => c === 'activate')).toHaveLength(1);
  });

  it('a failed storage test stops before anything is switched or copied', async () => {
    const { id, done } = await startFileMove(ORG, 'to_own', 'ops', deps({ checkStorage: async () => ({ ok: false, latencyMs: 1, serverVersion: null, tls: true, schemaVersion: null, message: 'Access denied' }) }));
    await done;
    const row = rows.find((r) => r.id === id)!;
    expect(row.status).toBe('failed');
    expect(row.error).toMatch(/Storage test failed: Access denied.*Nothing was deleted/);
    expect(calls).not.toContain('activate');
    expect(buckets.get('acme-files')!.size).toBe(0);
  });

  it('a write the bucket refuses fails the move with a clear reason; starting again continues', async () => {
    denied.add('acme-files:PutObjectCommand');
    const first = await startFileMove(ORG, 'to_own', 'ops', deps());
    await first.done;
    expect(rows.find((r) => r.id === first.id)!.error).toMatch(/Could not write a file to the organization’s bucket: Access denied/);
    denied.clear();
    const second = await startFileMove(ORG, 'to_own', 'ops', deps());
    await second.done;
    expect(rows.find((r) => r.id === second.id)).toMatchObject({ status: 'done', files_copied: 3 });
  });
});

describe('moving files back to NANTA', () => {
  beforeEach(async () => {
    await (await startFileMove(ORG, 'to_own', 'ops', deps())).done;
    // Uploaded while the organization used its own bucket:
    buckets.get('acme-files')!.set(`mx/orgs/${ORG}/bills/new.pdf`, { body: bytes('NEWNEW'), contentType: 'application/pdf' });
    calls.length = 0;
  });

  it('switches new uploads back first, copies everything back, then stops reading their bucket — their copy stays', async () => {
    const { id, done } = await startFileMove(ORG, 'to_nanta', 'ops', deps());
    await done;
    expect(rows.find((r) => r.id === id)).toMatchObject({ status: 'done', files_total: 4, files_copied: 1, files_skipped: 3 });
    expect(calls[0]).toBe('disable');
    expect(calls.at(-2)).toBe('release');
    expect(text(buckets.get('nanta-shared')!.get(`orgs/${ORG}/bills/new.pdf`))).toBe('NEWNEW');
    expect(buckets.get('acme-files')!.size).toBe(4); // not deleted
    expect(cfg.activated_at).toBeNull();
    // The listing asked only for this organization's folder, with the owner check.
    const lists = sent.filter((s) => s.command === 'ListObjectsV2Command' && s.bucket === 'acme-files');
    expect(lists.every((s) => s.input.Prefix === `mx/orgs/${ORG}/` && s.input.ExpectedBucketOwner === OWNER)).toBe(true);
  });

  it('without list permission on their bucket it fails, keeps reading their bucket, and says why', async () => {
    denied.add('acme-files:ListObjectsV2Command');
    const { id, done } = await startFileMove(ORG, 'to_nanta', 'ops', deps());
    await done;
    expect(rows.find((r) => r.id === id)!.error).toMatch(/Could not list the files in the organization’s bucket: Access denied/);
    expect(calls).not.toContain('release');
    expect(cfg.activated_at).not.toBeNull();
  });
});

describe('when a move can start', () => {
  it('needs NANTA files in S3, a saved own storage, and for moving back, files in it', async () => {
    expect(fileMovesAvailable(deps({ shared: () => null }))).toBe(false);
    await expect(startFileMove(ORG, 'to_own', 'ops', deps({ shared: () => null }))).rejects.toThrow(/FILE_STORAGE is not s3/);
    cfg = { ...cfg, mode: 'shared', bucket: null, region: null };
    await expect(startFileMove(ORG, 'to_own', 'ops', deps())).rejects.toThrow(/Save the organization’s own file storage first/);
    cfg = { ...cfg, mode: 'customer_s3', bucket: 'acme-files', region: 'ap-south-1', activated_at: null };
    await expect(startFileMove(ORG, 'to_nanta', 'ops', deps())).rejects.toThrow(/not in its own bucket/);
  });

  it('one move at a time; a move left running by a restarted server can be replaced', async () => {
    await store.create(ORG, 'to_own', 'ops');
    await expect(startFileMove(ORG, 'to_own', 'ops', deps())).rejects.toThrow(/already running/);
    rows[0].updated_at = new Date(Date.now() - 11 * 60_000).toISOString();
    const { done } = await startFileMove(ORG, 'to_own', 'ops', deps());
    await done;
    expect(rows[0]).toMatchObject({ status: 'failed' });
    expect(rows[1]).toMatchObject({ status: 'done' });
  });
});
