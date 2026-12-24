import { PROVIDER_LABELS, type DatabaseProvider, type TlsMode } from './databaseConfigShared';
import { STORAGE_MODE_LABELS, type StorageMode } from './storageConfigShared';

// Client-safe constants and types for infrastructure change requests
// (docs/enterprise-saas-audit.md §15). No Node imports: the
// /settings/infrastructure page and the Platform panel use this file.

export const CHANGE_KINDS = ['database', 'database_password', 'storage', 'other'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
export const CHANGE_KIND_LABELS: Record<ChangeKind, string> = {
  database: 'Dedicated database',
  database_password: 'Database password rotation',
  storage: 'File storage',
  other: 'Other infrastructure change'
};

export const CHANGE_STATUSES = ['submitted', 'approved', 'rejected', 'cancelled'] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];
export const CHANGE_STATUS_LABELS: Record<ChangeStatus, string> = {
  submitted: 'Waiting for NANTA TECH',
  approved: 'Approved',
  rejected: 'Declined',
  cancelled: 'Cancelled'
};

/** Database providers an organization may ask for. NANTA-managed needs no connection details. */
export const REQUESTABLE_PROVIDERS = ['nanta_managed', 'aws_rds', 'customer_managed', 'on_prem'] as const satisfies readonly DatabaseProvider[];
/** Storage modes an organization may ask for. */
export const REQUESTABLE_STORAGE = ['nanta_dedicated', 'customer_s3'] as const satisfies readonly StorageMode[];

export interface DatabaseRequestDetails {
  provider: DatabaseProvider;
  host: string | null;
  port: number | null;
  databaseName: string | null;
  username: string | null;
  tlsMode: TlsMode | null;
  allowPrivateNetwork: boolean;
}
export interface StorageRequestDetails {
  mode: StorageMode;
  bucket: string | null;
  region: string | null;
  prefix: string;
  kmsKeyArn: string | null;
  expectedBucketOwner: string | null;
}
export type RequestDetails = DatabaseRequestDetails | StorageRequestDetails | Record<string, never>;

export interface ChangeTestResult {
  ok: boolean;
  message: string;
  latencyMs: number | null;
  tls: boolean | null;
  at: string;
  by: string;
}

export interface ChangeRequestView {
  id: string;
  kind: ChangeKind;
  status: ChangeStatus;
  details: RequestDetails;
  message: string;
  /** Whether a password was submitted — never the password or where it is kept. */
  passwordSubmitted: boolean;
  submittedBy: string;
  decidedBy: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  lastTest: ChangeTestResult | null;
  testable: boolean;
  appliesOnApproval: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One line describing what is asked for. */
export function describeRequest(view: Pick<ChangeRequestView, 'kind' | 'details'>): string {
  if (view.kind === 'database') {
    const d = view.details as DatabaseRequestDetails;
    if (d.provider === 'nanta_managed') return 'A dedicated database hosted by NANTA TECH';
    return `${PROVIDER_LABELS[d.provider]} at ${d.host}:${d.port}/${d.databaseName} (user ${d.username}, TLS ${d.tlsMode})`;
  }
  if (view.kind === 'storage') {
    const d = view.details as StorageRequestDetails;
    if (d.mode === 'nanta_dedicated') return 'A dedicated bucket hosted by NANTA TECH';
    return `${STORAGE_MODE_LABELS[d.mode]}: s3://${d.bucket}/${d.prefix} in ${d.region} (account ${d.expectedBucketOwner})`;
  }
  if (view.kind === 'database_password') return 'Replace the dedicated database password';
  return 'Other change (see the note)';
}
