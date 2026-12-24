import { DATABASE_STATUS_LABELS, PROVIDER_LABELS, type DatabaseProvider } from './databaseConfigShared';
import { STORAGE_MODE_LABELS, STORAGE_STATUS_LABELS } from './storageConfigShared';
import { ownershipKey } from './storageConfigRules';
import { describeKms, maskAccount, maskHost, maskName } from './changeRequestRules';
import type { DatabaseConfigView, HealthCheck } from './databaseConfigStore';
import type { StorageConfigView } from './storageConfigStore';
import type { CheckSummary, Health, OrgInfrastructureView } from './orgInfrastructureShared';

// The organization's own view of its infrastructure (/settings/infrastructure,
// docs/enterprise-saas-audit.md §15). buildOrgInfrastructureView is pure and
// unit tested: it is the one place that decides what is masked. The loader
// below gathers its inputs.

const CUSTOMER_PROVIDERS: DatabaseProvider[] = ['aws_rds', 'customer_managed', 'on_prem'];

export interface OrgInfrastructureInput {
  database: DatabaseConfigView;
  databaseChecks: HealthCheck[];
  storage: StorageConfigView;
  storageChecks: HealthCheck[];
  storagePolicy: { bucketPolicy: string; kmsKeyPolicyStatement: string | null } | null;
  nantaPrincipalArn: string | null;
  migration: { status: string; step: string; created_at: string } | null;
  dbUsage: { rows: number; bytes: number; asOf: string } | null;
  fileUsage: { files: number; bytes: number; asOf: string; note: string | null } | null;
  usagePending: boolean;
  vaultAvailable: boolean;
}

function summary(check: HealthCheck | undefined, describe: boolean): CheckSummary | null {
  if (!check) return null;
  return { at: check.checkedAt, ok: check.ok, latencyMs: check.latencyMs, message: describe ? check.message : null };
}

function healthOf(check: CheckSummary | null, inUse: boolean): Health {
  if (!inUse) return 'ok'; // NANTA's shared service: monitored by NANTA, not per organization
  if (!check) return 'unknown';
  return check.ok ? 'ok' : 'failing';
}

export function buildOrgInfrastructureView(input: OrgInfrastructureInput): OrgInfrastructureView {
  const db = input.database;
  const dedicated = db.mode === 'dedicated' && db.version > 0;
  const dbActive = dedicated && db.status === 'active';
  const dbCustomer = dedicated && CUSTOMER_PROVIDERS.includes(db.provider);
  const dbCheck = dedicated ? summary(input.databaseChecks[0], dbCustomer) : null;

  const st = input.storage;
  const ownBucket = st.mode !== 'shared' && !!st.bucket;
  const stCustomer = st.mode === 'customer_s3';
  const stInUse = ownBucket && st.status === 'active';
  const stCheck = ownBucket ? summary(input.storageChecks[0], stCustomer) : null;

  const dbHealth = healthOf(dbCheck, dbActive);
  const stHealth = healthOf(stCheck, stInUse);
  const health: Health = dbHealth === 'failing' || stHealth === 'failing' ? 'failing' : dbHealth === 'unknown' || stHealth === 'unknown' ? 'unknown' : 'ok';

  const dbWhere = dbActive ? (dbCustomer ? `your database (${PROVIDER_LABELS[db.provider]})` : 'a dedicated database hosted by NANTA TECH') : 'the shared NANTA TECH database';
  const filesWhere = stInUse ? (stCustomer ? `your S3 bucket (${maskName(st.bucket)}, ${st.region})` : `a dedicated bucket hosted by NANTA TECH (${st.region})`) : 'shared NANTA TECH storage';

  return {
    deployment: dbActive
      ? { mode: 'dedicated', label: 'Dedicated database', detail: `Your business data is served from ${dbWhere}.` }
      : dedicated && db.status !== 'disabled'
        ? { mode: 'dedicated_pending', label: 'Shared — dedicated database being prepared', detail: 'Your data is still in the shared database until NANTA TECH moves it and verifies the copy.' }
        : { mode: 'shared', label: 'Shared (multi-tenant)', detail: 'Your data is kept apart from other organizations in NANTA TECH’s shared database.' },
    database: {
      engine: 'PostgreSQL',
      provider: dedicated ? PROVIDER_LABELS[db.provider] : 'NANTA TECH (shared)',
      customerOwned: dbCustomer,
      location: dedicated ? maskHost(db.host) : null,
      status: dedicated ? DATABASE_STATUS_LABELS[db.status] : 'In use',
      tls: dedicated ? (db.tlsMode === 'verify-full' ? 'Encrypted, certificate verified' : db.tlsMode === 'require' ? 'Encrypted' : 'Not encrypted (private network)') : 'Encrypted',
      schemaCurrent: dedicated ? db.schemaCurrent : null,
      health: dbHealth,
      lastCheck: dbCheck,
      migration: input.migration ? { status: input.migration.status, step: input.migration.step, startedAt: input.migration.created_at } : null,
      canVerify: dedicated && db.status !== 'disabled'
    },
    storage: {
      provider: ownBucket ? STORAGE_MODE_LABELS[st.mode] : 'NANTA TECH (shared)',
      customerOwned: stCustomer,
      bucket: ownBucket ? maskName(st.bucket) : null,
      region: ownBucket ? st.region : null,
      awsAccount: stCustomer ? maskAccount(st.expectedBucketOwner) : null,
      encryption: ownBucket ? (st.kmsKeyArn ? (describeKms(st.kmsKeyArn) ?? 'KMS') : 'Amazon S3 managed keys (SSE-S3)') : 'Encrypted at rest by NANTA TECH',
      status: ownBucket ? STORAGE_STATUS_LABELS[st.status] : 'In use',
      health: stHealth,
      lastCheck: stCheck,
      canVerify: ownBucket && st.status !== 'disabled',
      setup:
        stCustomer && st.status !== 'active' && st.status !== 'disabled' && st.ownershipToken
          ? {
              bucketPolicy: input.storagePolicy?.bucketPolicy ?? null,
              kmsKeyPolicyStatement: input.storagePolicy?.kmsKeyPolicyStatement ?? null,
              ownershipObjectKey: ownershipKey(st.prefix),
              ownershipToken: st.ownershipToken,
              nantaPrincipalArn: input.nantaPrincipalArn
            }
          : null
    },
    usage: { database: input.dbUsage, files: input.fileUsage, pending: input.usagePending },
    backups: {
      tracked: false,
      responsibility: dbActive && dbCustomer
        ? 'Your database is yours to back up. MatrixIQ does not see or record its backups.'
        : 'Backups of NANTA TECH-hosted databases are run by NANTA TECH. MatrixIQ does not yet report them here.'
    },
    health,
    residency: [
      { data: 'Business records (customers, HR, projects, sales …)', location: dbWhere },
      { data: 'Files and attachments', location: stInUse ? `New files: ${filesWhere}. Files from before remain in shared NANTA TECH storage.` : filesWhere },
      { data: 'Sign-in, licences, billing and the platform audit log', location: 'NANTA TECH (always — needed to run the service)' },
      { data: 'Outgoing email', location: 'Passes through NANTA TECH’s email service' }
    ],
    options: [
      { key: 'db-nanta', label: 'Dedicated database hosted by NANTA TECH', detail: 'Your own PostgreSQL database, run by NANTA TECH.', requestKind: 'database', requestValue: 'nanta_managed', current: dbActive && !dbCustomer },
      { key: 'db-rds', label: 'Your Amazon RDS / Aurora database', detail: 'In your AWS account, reached over TLS.', requestKind: 'database', requestValue: 'aws_rds', current: dbActive && db.provider === 'aws_rds' },
      { key: 'db-customer', label: 'Your own PostgreSQL', detail: 'Any PostgreSQL you run, reached over TLS.', requestKind: 'database', requestValue: 'customer_managed', current: dbActive && db.provider === 'customer_managed' },
      { key: 'db-onprem', label: 'On-premises PostgreSQL', detail: 'In your premises, over a VPN or private link agreed with NANTA TECH.', requestKind: 'database', requestValue: 'on_prem', current: dbActive && db.provider === 'on_prem' },
      { key: 'st-nanta', label: 'Dedicated bucket hosted by NANTA TECH', detail: 'Your files in their own S3 bucket.', requestKind: 'storage', requestValue: 'nanta_dedicated', current: stInUse && !stCustomer },
      { key: 'st-customer', label: 'Your own Amazon S3 bucket', detail: 'Files stay in your AWS account; you grant NANTA TECH access to one folder.', requestKind: 'storage', requestValue: 'customer_s3', current: stInUse && stCustomer }
    ],
    vaultAvailable: input.vaultAvailable
  };
}
