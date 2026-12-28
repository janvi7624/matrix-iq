import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand
} from '@aws-sdk/client-s3';
import { QueryTypes } from 'sequelize';
import { sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { runAsOrg, tenantScopingMode } from './tenant/context';
import { NANTA_ORG_ID } from './tenant/organizations';
import { orgStorageTarget } from './infrastructure/storageRouter';
import type { StorageTarget } from './infrastructure/storageConfigStore';
import { objectKey, sseParams } from './infrastructure/storageConfigRules';
import { s3ClientFor } from './infrastructure/s3Clients';

// Attachment storage — bills, business cards, PO documents, demo reports.
//
// Replaces the previous Supabase Storage bucket, whose project stopped
// existing: uploads failed with undici's bare "fetch failed" and every
// already-uploaded file became unreachable.
//
// TWO BACKENDS, one interface:
//   database (default) — bytes in file_objects on our own Postgres. Nothing
//                        extra to run, pay for or authorise; included in the
//                        database backup; works the moment the migration is
//                        applied.
//   s3                 — set FILE_STORAGE=s3 with AWS_S3_BUCKET. Better once
//                        attachments get large, since it keeps the database
//                        small, but it needs a bucket and an IAM policy.
// Switching is one environment variable, and both write the SAME key, so a
// file's stored URL does not change if the backend does.
//
// The security model is unchanged and deliberate for both: storage is PRIVATE
// and nothing here ever produces a public or presigned URL. Files come back
// only through the app's own authenticated routes (/api/uploads/file/...),
// which check the session first. These are employees' expense bills — do not
// swap in public links without revisiting that.

export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

export class UnsupportedFileTypeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedFileTypeError';
  }
}

// Content-Type on upload is whatever the CLIENT's multipart part claims —
// trivially forgeable (a plain <script> saved as evil.html, submitted with a
// forged `Content-Type: text/html` part). Trusting that value, storing it,
// and later echoing it back on GET is a stored-XSS hole: this endpoint backs
// demo attachments, PO documents, installation reports, and partner
// submissions, so ANY authenticated user — including an external partner —
// could plant a file that runs script in whoever opens it next, same-origin,
// with that viewer's session.
//
// Fixed with magic-byte sniffing instead of trusting the declared type (zero
// extra dependency — the few signatures this app's uploads actually need are
// cheap to check by hand), on both sides:
//   - upload (putFile): the sniffed type must be on the allowlist below, or
//     the upload is rejected outright. The SNIFFED type is what gets stored,
//     never the client's claimed one.
//   - serve (safeServeHeaders, used by every read-through proxy route):
//     only the handful of types that cannot execute as markup when rendered
//     (actual images, PDF) are ever sent inline; everything else is forced to
//     download as application/octet-stream with Content-Disposition, and
//     every response carries X-Content-Type-Options: nosniff so a browser
//     can't MIME-sniff its way back to treating it as HTML regardless. This
//     also protects whatever was already stored before this fix shipped.
const INLINE_SAFE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);

function matchesSignature(bytes: Buffer, offset: number, signature: number[]): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

// Returns the sniffed type if it's one we recognize and allow, else null.
// `null` means "reject this upload" — an unrecognized file is not given the
// benefit of the doubt.
export function sniffContentType(bytes: Buffer): string | null {
  if (matchesSignature(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (matchesSignature(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (matchesSignature(bytes, 0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (matchesSignature(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && matchesSignature(bytes, 8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  if (matchesSignature(bytes, 0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  // OOXML (.docx/.xlsx/.pptx) and plain .zip are all a PK\x03\x04 zip
  // container — we don't need to tell them apart, only that it's a real zip
  // and not something pretending to be one; never served inline either way.
  if (matchesSignature(bytes, 0, [0x50, 0x4b, 0x03, 0x04])) return 'application/zip';
  // Legacy OLE compound file (.doc/.xls) — same reasoning as zip above.
  if (matchesSignature(bytes, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'application/octet-stream';
  return null;
}

// What every read-through proxy route (uploads, site-visit images, …) should
// actually send: inline with its real sniffed type for the handful of types
// that can't execute as markup, forced download as a generic octet-stream
// otherwise — and nosniff always, so a browser never second-guesses this.
export function safeServeHeaders(contentType: string, pathname: string): Record<string, string> {
  if (INLINE_SAFE_TYPES.has(contentType)) {
    return { 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff' };
  }
  const filename = pathname.split('/').pop() || 'download';
  return {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${filename.replace(/["\r\n]/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff'
  };
}

export type StorageBackend = 'database' | 's3';

// Explicit rather than inferred: a half-set AWS variable should not silently
// change where this company's bills are written.
export function storageBackend(): StorageBackend {
  return (process.env.FILE_STORAGE || '').trim().toLowerCase() === 's3' ? 's3' : 'database';
}

function unavailable(message: string): never {
  throw new StorageUnavailableError(message);
}

/* ---------------------------- organizations ---------------------------- */

// Multi-organization (docs/platform-multi-tenancy-design.md §5, "Files"): new
// uploads go under orgs/<orgId>/…, so a key says which organization owns it.
// Keys written before that (no orgs/ prefix) are NANTA's and are read exactly
// as stored — stored keys are never rewritten.
const ORG_KEY_PREFIX = 'orgs/';

/** The org-prefixed key a NEW upload is stored under. Idempotent on an already org-prefixed key. Pure. */
export function orgStorageKey(pathname: string, orgId: string): string {
  if (pathname.startsWith(ORG_KEY_PREFIX)) return pathname;
  return `${ORG_KEY_PREFIX}${orgId}/${pathname.replace(/^\/+/, '')}`;
}

/** The org a stored key belongs to, from the key alone: orgs/<id>/… → <id>; a legacy key → NANTA. Pure. */
export function storageKeyOrgId(pathname: string): string | null {
  if (!pathname.startsWith(ORG_KEY_PREFIX)) return NANTA_ORG_ID;
  const id = pathname.slice(ORG_KEY_PREFIX.length).split('/')[0];
  return id ? id : null;
}

/** The key without its orgs/<id>/ prefix, for path-shape checks (folder, owner). A legacy key is returned as-is. Pure. */
export function unprefixedStorageKey(pathname: string): string {
  if (!pathname.startsWith(ORG_KEY_PREFIX)) return pathname;
  const rest = pathname.slice(ORG_KEY_PREFIX.length);
  const slash = rest.indexOf('/');
  return slash === -1 ? '' : rest.slice(slash + 1);
}

/** May the current organization read this key? Used for s3, which has no row to check. Pure. */
export function storageKeyVisibleToOrg(pathname: string, orgId: string): boolean {
  return storageKeyOrgId(pathname) === orgId;
}

/* ------------------------------ database ------------------------------ */

// Raw SQL rather than a Sequelize model on purpose: this is the one table
// whose rows are multi-megabyte binaries, and a model would invite the rest
// of the app to SELECT it by accident.
async function dbPut(pathname: string, bytes: Buffer, contentType: string, uploadedBy: string, orgId: string): Promise<void> {
  let written = true;
  try {
    // path stays the conflict key (it is the storage key, globally unique —
    // new keys carry the org prefix), but the replace only ever touches a row
    // of the same organization.
    const rows = await sequelize.query<{ path: string }>(
      `INSERT INTO file_objects (path, content_type, size_bytes, data, uploaded_by, organization_id)
       VALUES ($path, $contentType, $size, $data, $uploadedBy, $orgId)
       ON CONFLICT (path) DO UPDATE
         SET data = EXCLUDED.data,
             content_type = EXCLUDED.content_type,
             size_bytes = EXCLUDED.size_bytes
         WHERE file_objects.organization_id = EXCLUDED.organization_id
       RETURNING path`,
      {
        // Upsert mirrors the previous backend's upsert:true, so a retried
        // upload replaces rather than colliding.
        bind: { path: pathname, contentType, size: bytes.byteLength, data: bytes, uploadedBy: uploadedBy || null, orgId },
        type: QueryTypes.SELECT
      }
    );
    written = rows.length > 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[storage] database write failed for ${pathname}: ${message}`, error);
    if (/relation "?file_objects"? does not exist/i.test(message)) {
      unavailable('File storage is not set up on this server yet — the attachments table is missing. Please report this to IT.');
    }
    unavailable('Attachments cannot be saved right now — the database rejected the file. Please report this to IT.');
  }
  // The key exists but belongs to another organization: never overwrite it.
  if (!written) {
    console.error(`[storage] refused to overwrite ${pathname}: owned by another organization`);
    unavailable('Attachments cannot be saved right now — the database rejected the file. Please report this to IT.');
  }
}

async function dbGet(pathname: string, orgId: string): Promise<{ blob: Blob; contentType: string } | null> {
  try {
    // Another organization's file reads as not found.
    const rows = await sequelize.query<{ data: Buffer; content_type: string }>(
      `SELECT data, content_type FROM file_objects WHERE path = $path AND organization_id = $orgId LIMIT 1`,
      { bind: { path: pathname, orgId }, type: QueryTypes.SELECT }
    );
    const row = rows[0];
    // A file that genuinely is not here stays a 404 for the caller.
    if (!row) return null;
    const contentType = row.content_type || 'application/octet-stream';
    const bytes = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
    return { blob: new Blob([new Uint8Array(bytes)], { type: contentType }), contentType };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[storage] database read failed for ${pathname}: ${message}`, error);
    if (/relation "?file_objects"? does not exist/i.test(message)) {
      unavailable('File storage is not set up on this server yet — the attachments table is missing. Please report this to IT.');
    }
    // An unreachable database is NOT a missing file: returning null would show
    // every existing attachment as individually deleted and hide the outage.
    unavailable('This attachment cannot be fetched right now — the file store is not reachable. Please report this to IT.');
  }
}

/* --------------------------------- s3 --------------------------------- */

const BUCKET = process.env.AWS_S3_BUCKET || '';
const REGION = process.env.AWS_S3_REGION || process.env.AWS_REGION || '';
const ACCESS_KEY_ID = process.env.AWS_S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || '';
const SECRET_ACCESS_KEY = process.env.AWS_S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || '';

let client: S3Client | null = null;
function s3(): S3Client {
  if (!client) {
    client = new S3Client({ region: REGION, credentials: { accessKeyId: ACCESS_KEY_ID, secretAccessKey: SECRET_ACCESS_KEY } });
  }
  return client;
}

/**
 * NANTA's shared S3 bucket, for moving an organization's files to or from its
 * own bucket (lib/infrastructure/fileMove.ts). Null unless FILE_STORAGE=s3
 * and the bucket is fully configured: with the database backend, files live
 * in file_objects and move with the organization's database.
 */
export function sharedS3Bucket(): { client: S3Client; bucket: string } | null {
  if (storageBackend() !== 's3' || !BUCKET || !REGION || !ACCESS_KEY_ID || !SECRET_ACCESS_KEY) return null;
  return { client: s3(), bucket: BUCKET };
}

function assertS3Configured(): void {
  const missing = [
    !BUCKET && 'AWS_S3_BUCKET',
    !REGION && 'AWS_S3_REGION (or AWS_REGION)',
    !ACCESS_KEY_ID && 'AWS_S3_ACCESS_KEY_ID (or AWS_ACCESS_KEY_ID)',
    !SECRET_ACCESS_KEY && 'AWS_S3_SECRET_ACCESS_KEY (or AWS_SECRET_ACCESS_KEY)'
  ].filter(Boolean);
  if (missing.length) {
    console.error(`[storage] FILE_STORAGE=s3 but configuration is incomplete — missing: ${missing.join(', ')}`);
    unavailable('File storage is not configured on this server. Please report this to IT.');
  }
}

// One S3 place files are read from / written to: the shared bucket (env, as
// before — keys as-is, no extra headers) or an organization's own location
// (docs/enterprise-saas-audit.md §13 — its prefix, SSE-S3 or SSE-KMS on every
// write, and ExpectedBucketOwner on every request).
interface S3Location {
  client(): S3Client;
  bucket: string;
  region: string;
  key(storageKey: string): string;
  writeExtras: Record<string, unknown>;
  ownerExtras: { ExpectedBucketOwner?: string };
  assertReady(): void;
}

const SHARED_S3: S3Location = {
  client: () => s3(),
  get bucket() {
    return BUCKET;
  },
  get region() {
    return REGION;
  },
  key: (k) => k,
  writeExtras: {},
  ownerExtras: {},
  assertReady: () => assertS3Configured()
};

function orgLocation(target: StorageTarget): S3Location {
  return {
    client: () => {
      try {
        return s3ClientFor(target.region);
      } catch (error) {
        console.error(`[storage] organization ${target.orgId}: ${(error as Error).message}`);
        unavailable('File storage is not configured on this server. Please report this to IT.');
      }
    },
    bucket: target.bucket,
    region: target.region,
    key: (k) => objectKey(target.prefix, k),
    writeExtras: sseParams(target.kmsKeyArn),
    ownerExtras: target.expectedBucketOwner ? { ExpectedBucketOwner: target.expectedBucketOwner } : {},
    assertReady: () => undefined
  };
}

/** The organization's own storage location, if any (ORG_STORAGE_ROUTING). Fails closed as StorageUnavailableError. */
async function ownLocation(orgId: string): Promise<{ location: S3Location; writable: boolean } | null> {
  let target: StorageTarget | null;
  try {
    target = await orgStorageTarget(orgId);
  } catch (error) {
    console.error('[storage] organization storage routing unavailable:', (error as Error)?.message);
    unavailable('Attachments are unavailable right now — the file store could not be determined. Please report this to IT.');
  }
  return target ? { location: orgLocation(target), writable: target.writable } : null;
}

function isMissingObject(error: { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } }): boolean {
  return error?.name === 'NoSuchKey' || error?.name === 'NotFound' || error?.Code === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404;
}

function asS3Error(error: unknown, action: string, location: S3Location = SHARED_S3): never {
  const err = error as { name?: string; message?: string; cause?: { code?: string; message?: string }; $metadata?: { httpStatusCode?: number } };
  const detail = err?.cause?.code || err?.cause?.message || err?.message || String(error);
  console.error(`[storage] could not ${action} s3://${location.bucket} in ${location.region}: ${err?.name || ''} ${detail}`, error);
  // A permissions problem is worth separating: it is the difference between
  // "retry later" and "someone must fix the IAM policy".
  const isAuth = err?.name === 'AccessDenied' || err?.$metadata?.httpStatusCode === 403 || /InvalidAccessKeyId|SignatureDoesNotMatch/.test(err?.name || '');
  unavailable(
    isAuth
      ? 'Attachments cannot be saved right now — this server is not permitted to use the file store. Please report this to IT.'
      : 'Attachments cannot be saved right now — the file storage service is not reachable. Please report this to IT; the server log names the bucket.'
  );
}

async function s3Put(pathname: string, bytes: Buffer, contentType: string, location: S3Location = SHARED_S3): Promise<void> {
  location.assertReady();
  try {
    await location.client().send(
      new PutObjectCommand({
        Bucket: location.bucket,
        Key: location.key(pathname),
        Body: bytes,
        ContentType: contentType,
        ContentLength: bytes.byteLength,
        ...location.writeExtras,
        ...location.ownerExtras
      })
    );
  } catch (error) {
    asS3Error(error, 'upload to', location);
  }
}

async function s3Get(pathname: string, location: S3Location = SHARED_S3): Promise<{ blob: Blob; contentType: string } | null> {
  location.assertReady();
  try {
    const result = await location.client().send(new GetObjectCommand({ Bucket: location.bucket, Key: location.key(pathname), ...location.ownerExtras }));
    if (!result.Body) return null;
    const bytes = await result.Body.transformToByteArray();
    const contentType = result.ContentType || 'application/octet-stream';
    return { blob: new Blob([new Uint8Array(bytes)], { type: contentType }), contentType };
  } catch (error) {
    if (isMissingObject(error as Record<string, never>)) return null;
    asS3Error(error, 'download from', location);
  }
}

/* --------------------------- existence checks -------------------------- */

// One round trip for the database backend; a HEAD per key for s3. Unlike
// getFile these never download the bytes, so it is cheap enough to ask "which
// of these bills can still be opened?" across a whole claims list.
async function dbExisting(pathnames: string[], orgId: string): Promise<Set<string>> {
  try {
    const rows = await sequelize.query<{ path: string }>(
      `SELECT path FROM file_objects WHERE path = ANY($paths) AND organization_id = $orgId`,
      { bind: { paths: pathnames, orgId }, type: QueryTypes.SELECT }
    );
    return new Set(rows.map((r) => r.path));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[storage] database existence check failed: ${message}`, error);
    unavailable('Attachments cannot be checked right now — the file store is not reachable. Please report this to IT.');
  }
}

async function s3Existing(pathnames: string[], location: S3Location = SHARED_S3): Promise<Set<string>> {
  location.assertReady();
  const found = new Set<string>();
  const queue = [...pathnames];
  const worker = async () => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      try {
        await location.client().send(new HeadObjectCommand({ Bucket: location.bucket, Key: location.key(key), ...location.ownerExtras }));
        found.add(key);
      } catch (error) {
        if (!isMissingObject(error as Record<string, never>)) asS3Error(error, 'check', location);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
  return found;
}

/* ------------------------------ public API ---------------------------- */

// Which of these keys are actually stored. A storage OUTAGE throws
// StorageUnavailableError rather than reporting everything as missing — the
// difference between "these bills were lost" and "we can't tell right now".
//
// Checks the OTHER backend too for whatever the primary doesn't have, before
// giving up on it. This is the guard the 90-bill incident (2026-10) didn't
// have: FILE_STORAGE got switched database -> s3 without migrate-files-to-s3.js
// having copied everything first, so files that were only ever written to the
// database became permanently "missing" the moment s3 became primary, even
// though they still existed right where they were left. A future switch in
// either direction now degrades to "found in the other backend" instead of
// silently orphaning files again. Checking twice only costs anything on an
// actual miss — a healthy, fully-migrated deployment never touches the
// fallback path. If the fallback backend errors or isn't configured at all,
// that's swallowed and the primary's answer stands; only the primary's own
// errors still surface as a real outage.
export async function filesExist(pathnames: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(pathnames.filter(Boolean)));
  if (!unique.length) return new Set();
  const orgId = await sqlOrgId('file storage exists');
  const primaryIsS3 = storageBackend() === 's3';
  // s3 keys have no row: an s3 key counts only when its prefix is this org's.
  const s3Keys = (keys: string[]) => keys.filter((k) => storageKeyVisibleToOrg(k, orgId));
  // The organization's own location first (when it has one), then the shared
  // store for files written before it — or after it was disabled.
  const own = await ownLocation(orgId);
  const found = own ? await s3Existing(s3Keys(unique), own.location) : new Set<string>();
  const sharedKeys = unique.filter((p) => !found.has(p));
  if (!sharedKeys.length) return found;
  (await (primaryIsS3 ? s3Existing(s3Keys(sharedKeys)) : dbExisting(sharedKeys, orgId))).forEach((p) => found.add(p));
  const remaining = unique.filter((p) => !found.has(p));
  if (!remaining.length) return found;
  try {
    const fromOther = await (primaryIsS3 ? dbExisting(remaining, orgId) : s3Existing(s3Keys(remaining)));
    fromOther.forEach((p) => found.add(p));
  } catch {
    // Other backend not configured/reachable — primary's result stands.
  }
  return found;
}

// `uploadedBy` is optional so existing call sites keep working unchanged; the
// database backend records it when given.
//
// The key actually stored — and returned — is org-prefixed (orgStorageKey)
// once tenant scoping is on; callers already use the returned pathname. With
// TENANT_SCOPING=off nothing changes, because path-shape checks elsewhere
// (partner prefix, material and bill folders) still expect the bare key.
export async function putFile(pathname: string, file: File, uploadedBy = ''): Promise<{ pathname: string }> {
  if (isPlatformStorageKey(pathname) || isHiringStorageKey(pathname)) throw new UnsupportedFileTypeError('This folder is reserved.');
  return writeOwnFile(pathname, file, uploadedBy);
}

async function writeOwnFile(pathname: string, file: File, uploadedBy: string): Promise<{ pathname: string }> {
  const orgId = await sqlOrgId('file storage put');
  const key = tenantScopingMode() === 'off' ? pathname : orgStorageKey(pathname, orgId);
  // Buffered rather than streamed on purpose: the routes cap uploads at 10MB,
  // and both backends want a known length.
  const bytes = Buffer.from(await file.arrayBuffer());
  // The client's declared `file.type` is never trusted for what gets stored
  // — see UnsupportedFileTypeError's comment above. The actual bytes decide.
  const contentType = sniffContentType(bytes);
  if (!contentType) {
    throw new UnsupportedFileTypeError(`${file.name || 'This file'} is not a supported file type.`);
  }
  const own = await ownLocation(orgId);
  if (own?.writable) await s3Put(key, bytes, contentType, own.location);
  else if (storageBackend() === 's3') await s3Put(key, bytes, contentType);
  else await dbPut(key, bytes, contentType, uploadedBy, orgId);
  return { pathname: key };
}


// Same other-backend fallback as filesExist, and for the same reason: a file
// left behind by a FILE_STORAGE switch should still open, not 404. Only tried
// on a clean "not found" from the primary — an outage there (StorageUnavailableError)
// still propagates immediately rather than being masked by a fallback miss.
export async function getFile(pathname: string): Promise<{ blob: Blob; contentType: string } | null> {
  // Platform documents (customization attachments, payment proofs) sit in the
  // organization's own storage area but are NOT company attachments: any
  // employee can read those through /api/uploads/file. Only the dedicated
  // platform routes read them, through getPlatformFile.
  if (isPlatformStorageKey(pathname)) return null;
  // Candidate resumes likewise: only the Hiring routes read them (getHiringFile),
  // after checking the viewer's access to that candidate.
  if (isHiringStorageKey(pathname)) return null;
  return readOwnFile(pathname);
}

async function readOwnFile(pathname: string): Promise<{ blob: Blob; contentType: string } | null> {
  const orgId = await sqlOrgId('file storage get');
  const primaryIsS3 = storageBackend() === 's3';
  // s3 has no row to check, so ownership comes from the key's org prefix.
  const s3GetOwn = async (key: string) => (storageKeyVisibleToOrg(key, orgId) ? s3Get(key) : null);
  // The organization's own location first (read-only once disabled), then the
  // shared store. An outage there propagates, like the primary's.
  const own = await ownLocation(orgId);
  if (own && storageKeyVisibleToOrg(pathname, orgId)) {
    const fromOwn = await s3Get(pathname, own.location);
    if (fromOwn) return fromOwn;
  }
  const result = await (primaryIsS3 ? s3GetOwn(pathname) : dbGet(pathname, orgId));
  if (result) return result;
  try {
    return await (primaryIsS3 ? dbGet(pathname, orgId) : s3GetOwn(pathname));
  } catch {
    return null;
  }
}

/* ------------------------------ platform documents ------------------------------ */

// Documents the Platform keeps about an organization — customization specs
// and attachments, offline-payment proofs (docs/enterprise-saas-audit.md §5.2).
// They are stored in that organization's own storage area (so they follow it
// to its own bucket once storage routing exists), under a reserved
// platform/ folder that putFile refuses and getFile never serves.
const PLATFORM_FOLDER = 'platform/';

/** Is this a reserved platform key (with or without the orgs/<id>/ prefix)? Pure. */
export function isPlatformStorageKey(pathname: string): boolean {
  return unprefixedStorageKey(pathname.replace(/^\/+/, '')).startsWith(PLATFORM_FOLDER);
}

/** Stores a platform document for `orgId`. `relativePath` is placed under platform/. */
export async function putPlatformFile(orgId: string, relativePath: string, file: File, uploadedBy: string): Promise<{ pathname: string; contentType: string; size: number }> {
  const clean = relativePath.replace(/^\/+/, '').replace(/\.\.+/g, '.');
  const stored = await runAsOrg(orgId, () => writeOwnFile(`${PLATFORM_FOLDER}${clean}`, file, uploadedBy));
  const head = Buffer.from(await file.slice(0, 16).arrayBuffer());
  return { pathname: stored.pathname, contentType: sniffContentType(head) || 'application/octet-stream', size: file.size };
}

/** Reads a platform document of `orgId`; null for any other key. Callers authorize first. */
export async function getPlatformFile(orgId: string, pathname: string): Promise<{ blob: Blob; contentType: string } | null> {
  if (!isPlatformStorageKey(pathname)) return null;
  const owner = storageKeyOrgId(pathname);
  if (pathname.startsWith(ORG_KEY_PREFIX) && owner !== orgId) return null;
  return runAsOrg(orgId, () => readOwnFile(pathname));
}

/* ------------------------------ hiring documents ------------------------------ */

// Candidate resumes (HR → Hiring). Same arrangement as platform documents: a
// reserved hiring/ folder that putFile refuses and getFile never serves, so
// /api/uploads/file and the other generic read-through routes cannot hand a
// CV to any signed-in employee. Only lib/hiring reads and writes here, and
// its routes authorize the viewer for that candidate first.
const HIRING_FOLDER = 'hiring/';

/** Is this a reserved hiring key (with or without the orgs/<id>/ prefix)? Pure. */
export function isHiringStorageKey(pathname: string): boolean {
  return unprefixedStorageKey(pathname.replace(/^\/+/, '')).startsWith(HIRING_FOLDER);
}

/** Stores a hiring document for the current organization. `relativePath` is placed under hiring/. */
export async function putHiringFile(relativePath: string, file: File, uploadedBy: string): Promise<{ pathname: string }> {
  const clean = relativePath.replace(/^\/+/, '').replace(/\.\.+/g, '.');
  return writeOwnFile(`${HIRING_FOLDER}${clean}`, file, uploadedBy);
}

/** Reads a hiring document of the current organization; null for any other key. Callers authorize first. */
export async function getHiringFile(pathname: string): Promise<{ blob: Blob; contentType: string } | null> {
  if (!isHiringStorageKey(pathname)) return null;
  return readOwnFile(pathname);
}
