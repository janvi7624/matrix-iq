// What an organization's Super Admin sees on /settings/infrastructure
// (docs/enterprise-saas-audit.md §15). Client-safe types only. Every value is
// already masked by the server: no host, bucket, account or key appears in
// full, and no secret or secret reference appears at all.

export type Health = 'ok' | 'failing' | 'unknown';

export interface CheckSummary {
  at: string;
  ok: boolean;
  latencyMs: number | null;
  /** Only for infrastructure the organization owns; NANTA's own hosts are never described. */
  message: string | null;
}

export interface OrgInfrastructureView {
  deployment: { mode: 'shared' | 'dedicated' | 'dedicated_pending'; label: string; detail: string };
  database: {
    engine: string;
    provider: string;
    customerOwned: boolean;
    location: string | null;
    status: string;
    tls: string | null;
    schemaCurrent: boolean | null;
    health: Health;
    lastCheck: CheckSummary | null;
    migration: { status: string; step: string; startedAt: string } | null;
    canVerify: boolean;
  };
  storage: {
    provider: string;
    customerOwned: boolean;
    bucket: string | null;
    region: string | null;
    awsAccount: string | null;
    encryption: string;
    status: string;
    health: Health;
    lastCheck: CheckSummary | null;
    canVerify: boolean;
    /** For a customer bucket not yet in use: what to apply in the customer's AWS account. */
    setup: {
      bucketPolicy: string | null;
      kmsKeyPolicyStatement: string | null;
      ownershipObjectKey: string;
      ownershipToken: string;
      nantaPrincipalArn: string | null;
    } | null;
  };
  usage: {
    database: { rows: number; bytes: number; asOf: string } | null;
    files: { files: number; bytes: number; asOf: string; note: string | null } | null;
    pending: boolean;
  };
  backups: { tracked: false; responsibility: string };
  health: Health;
  residency: { data: string; location: string }[];
  options: { key: string; label: string; detail: string; requestKind: 'database' | 'storage'; requestValue: string; current: boolean }[];
  vaultAvailable: boolean;
}
