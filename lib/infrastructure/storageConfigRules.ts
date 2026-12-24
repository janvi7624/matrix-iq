import { STORAGE_MODES, OWNERSHIP_OBJECT, type StorageMode, type StorageStatus } from './storageConfigShared';

// Pure rules for an organization's S3 storage (docs/enterprise-saas-audit.md
// §13). No AWS or database access — unit tested.
//
// There is no endpoint field on purpose: the S3 endpoint always comes from the
// AWS SDK for a validated region, so a storage configuration can never point
// the server at an arbitrary host (no SSRF surface).

export * from './storageConfigShared';

export class StorageInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageInputError';
  }
}

export interface StorageConfigInput {
  mode: StorageMode;
  bucket: string | null;
  region: string | null;
  prefix: string;
  kmsKeyArn: string | null;
  expectedBucketOwner: string | null;
}

// S3 bucket naming rules, minus dots: a dotted name breaks TLS certificate
// matching on virtual-hosted-style requests.
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const REGION_RE = /^(us|eu|ap|sa|ca|me|af|il|mx)(-gov)?-(north|south|east|west|central|northeast|southeast|northwest|southwest)-\d$/;
const PREFIX_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const ACCOUNT_RE = /^\d{12}$/;

export function validBucketName(bucket: string): boolean {
  return BUCKET_RE.test(bucket) && !bucket.startsWith('xn--') && !bucket.startsWith('sthree-') && !bucket.endsWith('-s3alias') && !bucket.endsWith('--ol-s3') && !/^\d+-\d+-\d+-\d+$/.test(bucket);
}

export function validRegion(region: string): boolean {
  return REGION_RE.test(region);
}

/** '' or "a/b/" — segments of safe characters, always ending in '/'. Throws on anything else. */
export function normalizePrefix(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim().replace(/^\/+/, '').replace(/\/+$/, '') : '';
  if (!text) return '';
  const segments = text.split('/');
  if (segments.some((s) => !PREFIX_SEGMENT_RE.test(s) || s === '.' || s.includes('..'))) {
    throw new StorageInputError('The folder prefix may contain letters, digits, dot, dash and underscore, separated by "/".');
  }
  const prefix = `${segments.join('/')}/`;
  if (prefix.length > 200) throw new StorageInputError('The folder prefix is too long.');
  return prefix;
}

/** A KMS key or alias ARN in `region`. Pure. */
export function validKmsKeyArn(arn: string, region: string): boolean {
  const m = arn.match(/^arn:aws(-[a-z]+)?:kms:([a-z0-9-]+):(\d{12}):(key\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|alias\/[A-Za-z0-9/_-]{1,250})$/);
  return !!m && m[2] === region;
}

export function parseStorageConfigInput(body: unknown): StorageConfigInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const mode = (b.mode ?? 'shared') as StorageMode;
  if (!STORAGE_MODES.includes(mode)) throw new StorageInputError('Unknown storage mode.');
  if (mode === 'shared') return { mode, bucket: null, region: null, prefix: '', kmsKeyArn: null, expectedBucketOwner: null };

  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const bucket = str(b.bucket)?.toLowerCase() ?? null;
  const region = str(b.region)?.toLowerCase() ?? null;
  if (!bucket || !validBucketName(bucket)) throw new StorageInputError('Enter a valid bucket name: 3–63 lowercase letters, digits and dashes (no dots).');
  if (!region || !validRegion(region)) throw new StorageInputError('Enter a valid AWS region, e.g. ap-south-1.');
  const prefix = normalizePrefix(b.prefix);
  const kmsKeyArn = str(b.kmsKeyArn);
  if (kmsKeyArn && !validKmsKeyArn(kmsKeyArn, region)) {
    throw new StorageInputError('The KMS key must be a key or alias ARN in the same region as the bucket.');
  }
  const expectedBucketOwner = str(b.expectedBucketOwner);
  if (expectedBucketOwner && !ACCOUNT_RE.test(expectedBucketOwner)) throw new StorageInputError('The AWS account ID is 12 digits.');
  if (mode === 'customer_s3' && !expectedBucketOwner) throw new StorageInputError("Enter the customer's AWS account ID (the bucket owner).");
  return { mode, bucket, region, prefix, kmsKeyArn, expectedBucketOwner };
}

/** The S3 object key for an app storage key (orgs/<orgId>/…). Pure. */
export function objectKey(prefix: string, key: string): string {
  return `${prefix}${key.replace(/^\/+/, '')}`;
}

export function ownershipKey(prefix: string): string {
  return `${prefix}${OWNERSHIP_OBJECT}`;
}

export function healthcheckKey(prefix: string, id: string): string {
  return `${prefix}.matrixiq-healthcheck/${id}`;
}

/** Encryption headers for every write: SSE-KMS with the given key, else SSE-S3. Pure. */
export function sseParams(kmsKeyArn: string | null): { ServerSideEncryption: 'aws:kms' | 'AES256'; SSEKMSKeyId?: string; BucketKeyEnabled?: boolean } {
  return kmsKeyArn ? { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: kmsKeyArn, BucketKeyEnabled: true } : { ServerSideEncryption: 'AES256' };
}

/**
 * The bucket policy (and KMS key policy statement) the customer applies so
 * NANTA's S3 principal can use exactly this prefix — read, write and delete
 * objects, and list only this organization's own folder (needed to move its
 * files back to NANTA); no other listing, no bucket-level permissions. Also
 * denies plain-HTTP access. Pure.
 */
export function bucketPolicy(input: { bucket: string; prefix: string; orgId: string; principalArn: string; kmsKeyArn: string | null }): { bucketPolicy: string; kmsKeyPolicyStatement: string | null } {
  const objects = `arn:aws:s3:::${input.bucket}/${input.prefix}*`;
  const policy = {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'MatrixIQObjectAccess',
        Effect: 'Allow',
        Principal: { AWS: input.principalArn },
        Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        Resource: objects
      },
      {
        Sid: 'MatrixIQListOwnFolder',
        Effect: 'Allow',
        Principal: { AWS: input.principalArn },
        Action: 's3:ListBucket',
        Resource: `arn:aws:s3:::${input.bucket}`,
        Condition: { StringLike: { 's3:prefix': `${input.prefix}orgs/${input.orgId}/*` } }
      },
      {
        Sid: 'DenyInsecureTransport',
        Effect: 'Deny',
        Principal: '*',
        Action: 's3:*',
        Resource: [`arn:aws:s3:::${input.bucket}`, `arn:aws:s3:::${input.bucket}/*`],
        Condition: { Bool: { 'aws:SecureTransport': 'false' } }
      }
    ]
  };
  const kms = input.kmsKeyArn
    ? {
        Sid: 'MatrixIQUseOfTheKey',
        Effect: 'Allow',
        Principal: { AWS: input.principalArn },
        Action: ['kms:GenerateDataKey', 'kms:Decrypt'],
        Resource: '*',
        Condition: { StringEquals: { 'kms:ViaService': `s3.${input.kmsKeyArn.split(':')[3]}.amazonaws.com` } }
      }
    : null;
  return { bucketPolicy: JSON.stringify(policy, null, 2), kmsKeyPolicyStatement: kms ? JSON.stringify(kms, null, 2) : null };
}

/** Status after a storage check. Never active: activation is its own step. Pure. */
export function storageStatusAfterCheck(current: StorageStatus, ok: boolean): StorageStatus {
  if (current === 'active' || current === 'disabled') return current;
  return ok ? 'verified' : 'error';
}

/** May this configuration start receiving new files? Pure. */
export function activationProblem(config: { mode: StorageMode; status: StorageStatus; version: number; lastCheckOk: boolean | null; lastCheckVersion: number | null; lastCheckedAt: string | null }, now: Date): string | null {
  if (config.mode === 'shared') return 'Shared storage needs no activation.';
  if (config.status === 'active') return 'Already active.';
  if (config.status !== 'verified' && config.status !== 'disabled') return 'Run a successful storage test first.';
  if (!config.lastCheckOk || config.lastCheckVersion !== config.version) return 'Run a successful storage test of the current configuration first.';
  if (!config.lastCheckedAt || now.getTime() - new Date(config.lastCheckedAt).getTime() > 24 * 3600_000) return 'The last successful test is older than 24 hours. Test again.';
  return null;
}

/** Once a location has received files it is locked (still readable when disabled). Pure. */
export function storageLocationLocked(activatedAt: string | null): boolean {
  return !!activatedAt;
}

/** A user-facing explanation of an S3 error; never echoes credentials. Pure. */
export function describeS3Error(error: unknown, region: string | null): string {
  const e = error as { name?: string; Code?: string; message?: string; $metadata?: { httpStatusCode?: number } };
  const name = e?.name || e?.Code || '';
  const status = e?.$metadata?.httpStatusCode;
  if (name === 'NoSuchBucket') return 'The bucket does not exist.';
  if (name === 'PermanentRedirect' || name === 'AuthorizationHeaderMalformed' || status === 301) return `The bucket is not in ${region || 'the configured region'}.`;
  if (name === 'AccessDenied' || status === 403) return 'Access denied — check the bucket policy, the bucket owner account ID and (with KMS) the key policy.';
  if (name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch') return "NANTA's S3 credentials on this server are invalid.";
  if (name === 'KMS.NotFoundException' || /KMS/i.test(name)) return 'The KMS key could not be used — check it exists in this region and its key policy.';
  if (name === 'NoSuchKey' || status === 404) return 'Not found.';
  return (e?.message || 'The storage service could not be reached.').slice(0, 300);
}
