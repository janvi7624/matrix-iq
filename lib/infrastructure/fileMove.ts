import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { controlPlaneSelect } from './controlPlane';
import type { CheckOutcome } from './databaseConfigStore';
import { describeS3Error, objectKey, sseParams } from './storageConfigRules';
import {
  activateStorageConfig,
  disableStorageConfig,
  getStorageConfigRow,
  releaseStorageLocation,
  type StorageConfigRow
} from './storageConfigStore';
import { runStorageCheck } from './storageTest';
import { refreshStorageSnapshot, STORAGE_SNAPSHOT_TTL_MS } from './storageRouter';
import { s3ClientFor } from './s3Clients';
import { sharedS3Bucket } from '../fileStorage';

// Moving an organization's files between NANTA's shared S3 store and its own
// bucket (docs/enterprise-saas-audit.md §30). Files are COPIED, never deleted:
// the source keeps its copy.
//
//   to_own    test the organization's bucket → activate it (new uploads go
//             there) → wait until every server has seen that → copy every
//             orgs/<orgId>/… object from NANTA's bucket that is not already
//             there with the same size → check each copy's size.
//   to_nanta  disable the organization's bucket (new uploads go to NANTA) →
//             wait → copy every object of its folder back → check sizes →
//             release the bucket: it is no longer read from.
//
// Switching first and copying second means no upload can be missed and no
// write lock is needed: reads look in the organization's bucket first and
// fall back to NANTA's, so a file is readable throughout. A failed move can
// simply be started again; files already copied are skipped.

export type FileMoveDirection = 'to_own' | 'to_nanta';
export type FileMoveStatus = 'running' | 'done' | 'failed';

export interface FileMoveRow {
  id: string;
  organization_id: string;
  direction: FileMoveDirection;
  status: FileMoveStatus;
  step: string;
  files_total: number;
  files_copied: number;
  files_skipped: number;
  bytes_copied: string | number;
  message: string | null;
  error: string | null;
  started_by: string;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export class FileMoveStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileMoveStateError';
  }
}

type Client = Pick<S3Client, 'send'>;

export interface FileMoveDeps {
  shared: () => { client: Client; bucket: string } | null;
  ownClient: (region: string) => Client;
  getConfig: (orgId: string) => Promise<StorageConfigRow | null>;
  checkStorage: (orgId: string, by: string) => Promise<CheckOutcome>;
  activate: (orgId: string, by: string) => Promise<unknown>;
  disable: (orgId: string, by: string) => Promise<unknown>;
  release: (orgId: string, by: string) => Promise<unknown>;
  refresh: () => Promise<void>;
  graceMs: number;
  store: FileMoveStore;
}

export interface FileMoveStore {
  running: (orgId: string) => Promise<FileMoveRow | null>;
  create: (orgId: string, direction: FileMoveDirection, by: string) => Promise<string>;
  update: (id: string, patch: Partial<Pick<FileMoveRow, 'status' | 'step' | 'files_total' | 'files_copied' | 'files_skipped' | 'bytes_copied' | 'message' | 'error'>> & { finished?: boolean }) => Promise<void>;
}

const COLUMNS = `id, organization_id, direction, status, step, files_total, files_copied, files_skipped, bytes_copied, message, error, started_by, created_at, updated_at, finished_at`;

export const fileMoveStore: FileMoveStore = {
  async running(orgId) {
    const [row] = await controlPlaneSelect<FileMoveRow>(`SELECT ${COLUMNS} FROM infrastructure_file_moves WHERE organization_id = :orgId AND status = 'running'`, { orgId });
    return row ?? null;
  },
  async create(orgId, direction, by) {
    const [row] = await controlPlaneSelect<{ id: string }>(
      `INSERT INTO infrastructure_file_moves (organization_id, direction, started_by) VALUES (:orgId, :direction, :by) RETURNING id`,
      { orgId, direction, by: by.slice(0, 255) }
    );
    return row.id;
  },
  async update(id, patch) {
    const sets: string[] = ['updated_at = NOW()'];
    const replacements: Record<string, unknown> = { id };
    for (const k of ['status', 'step', 'files_total', 'files_copied', 'files_skipped', 'bytes_copied', 'message', 'error'] as const) {
      if (patch[k] !== undefined) {
        sets.push(`${k} = :${k}`);
        replacements[k] = typeof patch[k] === 'string' ? (patch[k] as string).slice(0, 2000) : patch[k];
      }
    }
    if (patch.finished) sets.push('finished_at = NOW()');
    await controlPlaneSelect(`UPDATE infrastructure_file_moves SET ${sets.join(', ')} WHERE id = :id RETURNING id`, replacements);
  }
};

/** The latest moves of an organization, newest first. */
export async function listFileMoves(orgId: string, limit = 5): Promise<FileMoveRow[]> {
  return controlPlaneSelect<FileMoveRow>(`SELECT ${COLUMNS} FROM infrastructure_file_moves WHERE organization_id = :orgId ORDER BY created_at DESC LIMIT :limit`, { orgId, limit });
}

export const defaultFileMoveDeps: FileMoveDeps = {
  shared: sharedS3Bucket,
  ownClient: s3ClientFor,
  getConfig: (orgId) => getStorageConfigRow(orgId),
  checkStorage: (orgId, by) => runStorageCheck(orgId, by),
  activate: activateStorageConfig,
  disable: disableStorageConfig,
  release: releaseStorageLocation,
  refresh: refreshStorageSnapshot,
  // Every server refreshes its storage snapshot within this long.
  graceMs: STORAGE_SNAPSHOT_TTL_MS + 5_000,
  store: fileMoveStore
};

/** Can files be moved on this server? NANTA's side must be S3 (FILE_STORAGE=s3). */
export function fileMovesAvailable(deps: Pick<FileMoveDeps, 'shared'> = defaultFileMoveDeps): boolean {
  return deps.shared() !== null;
}

declare global {
  var __nantaFileMoves: Set<string> | undefined;
}
const runs = () => (globalThis.__nantaFileMoves ??= new Set());
const STALE_MS = 10 * 60_000;
const BATCH = 4;

export function fileMoveRunning(id: string): boolean {
  return runs().has(id);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000);

/** One end of a copy: a bucket, how app keys map to its object keys, and the headers its requests need. */
interface Side {
  label: string;
  client: Client;
  bucket: string;
  region: string | null;
  objectKey: (appKey: string) => string;
  appKey: (objectKey: string) => string;
  listPrefix: string;
  owner: { ExpectedBucketOwner?: string };
  write: Record<string, unknown>;
}

function sharedSide(shared: { client: Client; bucket: string }, orgId: string): Side {
  return {
    label: 'NANTA storage',
    client: shared.client,
    bucket: shared.bucket,
    region: null,
    objectKey: (k) => k,
    appKey: (k) => k,
    listPrefix: `orgs/${orgId}/`,
    owner: {},
    write: {}
  };
}

function ownSide(cfg: StorageConfigRow, client: Client, orgId: string): Side {
  return {
    label: 'the organization’s bucket',
    client,
    bucket: cfg.bucket!,
    region: cfg.region,
    objectKey: (k) => objectKey(cfg.prefix, k),
    appKey: (k) => k.slice(cfg.prefix.length),
    listPrefix: `${cfg.prefix}orgs/${orgId}/`,
    owner: cfg.expected_bucket_owner ? { ExpectedBucketOwner: cfg.expected_bucket_owner } : {},
    write: sseParams(cfg.kms_key_arn)
  };
}

function wrap(side: Side, action: string, error: unknown): Error {
  return new Error(`Could not ${action} ${side.label}: ${describeS3Error(error, side.region)}`);
}

async function listFiles(side: Side): Promise<{ key: string; size: number }[]> {
  const out: { key: string; size: number }[] = [];
  let token: string | undefined;
  do {
    let page;
    try {
      page = await side.client.send(new ListObjectsV2Command({ Bucket: side.bucket, Prefix: side.listPrefix, ContinuationToken: token, ...side.owner }));
    } catch (error) {
      throw wrap(side, 'list the files in', error);
    }
    for (const o of page.Contents ?? []) if (o.Key && !o.Key.endsWith('/')) out.push({ key: side.appKey(o.Key), size: Number(o.Size ?? 0) });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return out;
}

async function sizeAt(side: Side, appKey: string): Promise<number | null> {
  try {
    const head = await side.client.send(new HeadObjectCommand({ Bucket: side.bucket, Key: side.objectKey(appKey), ...side.owner }));
    return Number(head.ContentLength ?? 0);
  } catch (error) {
    const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return null;
    throw wrap(side, 'check a file in', error);
  }
}

/** Copies one file unless the destination already has it with the same size. Returns bytes copied, or null when skipped. */
async function copyOne(from: Side, to: Side, file: { key: string; size: number }): Promise<number | null> {
  if ((await sizeAt(to, file.key)) === file.size) return null;
  let bytes: Uint8Array;
  let contentType: string | undefined;
  try {
    const got = await from.client.send(new GetObjectCommand({ Bucket: from.bucket, Key: from.objectKey(file.key), ...from.owner }));
    bytes = (await got.Body?.transformToByteArray()) ?? new Uint8Array();
    contentType = got.ContentType;
  } catch (error) {
    throw wrap(from, 'read a file from', error);
  }
  try {
    await to.client.send(new PutObjectCommand({ Bucket: to.bucket, Key: to.objectKey(file.key), Body: bytes, ContentType: contentType || 'application/octet-stream', ...to.write, ...to.owner }));
  } catch (error) {
    throw wrap(to, 'write a file to', error);
  }
  const written = await sizeAt(to, file.key);
  if (written !== bytes.byteLength) throw new Error(`A copied file has the wrong size in ${to.label} (${file.key}).`);
  return bytes.byteLength;
}

async function copyAll(id: string, from: Side, to: Side, deps: FileMoveDeps): Promise<{ total: number; copied: number; skipped: number; bytes: number }> {
  await deps.store.update(id, { step: 'list' });
  const files = await listFiles(from);
  let copied = 0;
  let skipped = 0;
  let bytes = 0;
  await deps.store.update(id, { step: 'copy', files_total: files.length });
  for (let i = 0; i < files.length; i += BATCH) {
    const results = await Promise.all(files.slice(i, i + BATCH).map((f) => copyOne(from, to, f)));
    for (const r of results) {
      if (r === null) skipped++;
      else {
        copied++;
        bytes += r;
      }
    }
    await deps.store.update(id, { files_copied: copied, files_skipped: skipped, bytes_copied: bytes });
  }
  return { total: files.length, copied, skipped, bytes };
}

/** Starts moving an organization's files. The copy runs in the background (`done`). */
export async function startFileMove(orgId: string, direction: FileMoveDirection, by: string, deps: FileMoveDeps = defaultFileMoveDeps): Promise<{ id: string; done: Promise<void> }> {
  const open = await deps.store.running(orgId);
  if (open) {
    const stale = !fileMoveRunning(open.id) && Date.now() - new Date(open.updated_at).getTime() > STALE_MS;
    if (!stale) throw new FileMoveStateError('A file move for this organization is already running.');
    await deps.store.update(open.id, { status: 'failed', error: 'Stopped (the server running it restarted). Start the move again.', finished: true });
  }
  const shared = deps.shared();
  if (!shared) throw new FileMoveStateError('NANTA’s files are not in S3 on this server (FILE_STORAGE is not s3): they are kept in the database and move with it.');
  const cfg = await deps.getConfig(orgId);
  if (!cfg || cfg.mode === 'shared' || !cfg.bucket || !cfg.region) throw new FileMoveStateError('Save the organization’s own file storage first.');
  if (direction === 'to_nanta' && !cfg.activated_at) throw new FileMoveStateError('This organization’s files are not in its own bucket.');
  const id = await deps.store.create(orgId, direction, by);
  return { id, done: run(id, orgId, direction, by, shared, deps) };
}

async function run(id: string, orgId: string, direction: FileMoveDirection, by: string, shared: { client: Client; bucket: string }, deps: FileMoveDeps): Promise<void> {
  runs().add(id);
  try {
    let cfg = await deps.getConfig(orgId);
    if (!cfg || cfg.mode === 'shared' || !cfg.bucket || !cfg.region) throw new Error('The organization’s file storage configuration is missing.');
    if (direction === 'to_own') {
      if (cfg.status !== 'active') {
        await deps.store.update(id, { step: 'test' });
        const outcome = await deps.checkStorage(orgId, by);
        if (!outcome.ok) throw new Error(`Storage test failed: ${outcome.message}`);
        await deps.store.update(id, { step: 'activate' });
        await deps.activate(orgId, by);
      }
    } else if (cfg.status === 'active') {
      await deps.store.update(id, { step: 'switch_back' });
      await deps.disable(orgId, by);
    }
    await deps.refresh().catch(() => undefined);
    // Let every server pick up where new uploads go before listing.
    await deps.store.update(id, { step: 'wait' });
    if (deps.graceMs) await sleep(deps.graceMs);
    cfg = (await deps.getConfig(orgId)) ?? cfg;

    const own = ownSide(cfg, deps.ownClient(cfg.region!), orgId);
    const nanta = sharedSide(shared, orgId);
    const result = direction === 'to_own' ? await copyAll(id, nanta, own, deps) : await copyAll(id, own, nanta, deps);

    let message = `${result.copied} file(s) copied, ${result.skipped} already there (${result.total} in all). `;
    if (direction === 'to_own') {
      message += 'New files are stored in the organization’s bucket. NANTA keeps its copy.';
    } else {
      await deps.store.update(id, { step: 'release' });
      await deps.release(orgId, by);
      await deps.refresh().catch(() => undefined);
      message += 'New files are stored with NANTA, and the organization’s bucket is no longer used. Its copy was not deleted.';
    }
    await deps.store.update(id, { status: 'done', step: 'done', message, finished: true });
  } catch (error) {
    await deps.store
      .update(id, {
        status: 'failed',
        error: `${errorText(error)} Nothing was deleted; start the move again to continue.`,
        finished: true
      })
      .catch(() => undefined);
  } finally {
    runs().delete(id);
  }
}
