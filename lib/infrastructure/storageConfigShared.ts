// Constants and labels for per-organization file storage that the browser
// also needs (components/platform/OrgStorageSection.tsx). No imports.

export const STORAGE_MODES = ['shared', 'nanta_dedicated', 'customer_s3'] as const;
export type StorageMode = (typeof STORAGE_MODES)[number];
export const STORAGE_MODE_LABELS: Record<StorageMode, string> = {
  shared: 'Shared NANTA storage (default)',
  nanta_dedicated: 'Dedicated bucket in NANTA’s AWS account',
  customer_s3: 'Bucket in the customer’s own AWS account'
};

export const STORAGE_STATUSES = ['draft', 'verified', 'active', 'disabled', 'error'] as const;
export type StorageStatus = (typeof STORAGE_STATUSES)[number];
export const STORAGE_STATUS_LABELS: Record<StorageStatus, string> = {
  draft: 'Draft — not tested',
  verified: 'Verified — not in use',
  active: 'Active — new files are stored here',
  disabled: 'Disabled — read only',
  error: 'Last check failed'
};

/** Object (relative to the prefix) the customer creates to prove they control the bucket. */
export const OWNERSHIP_OBJECT = '.matrixiq-ownership';
