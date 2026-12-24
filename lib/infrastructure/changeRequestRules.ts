import { parseDatabaseConfigInput, InfraInputError, type DatabaseProvider } from './databaseConfigRules';
import { parseStorageConfigInput, StorageInputError, type StorageMode } from './storageConfigRules';
import {
  CHANGE_KINDS,
  REQUESTABLE_PROVIDERS,
  REQUESTABLE_STORAGE,
  type ChangeKind,
  type ChangeRequestView,
  type ChangeStatus,
  type ChangeTestResult,
  type DatabaseRequestDetails,
  type RequestDetails,
  type StorageRequestDetails
} from './changeRequestShared';

export * from './changeRequestShared';

// Infrastructure change requests (docs/enterprise-saas-audit.md §15): what an
// organization may ask for, masking, and the views. Pure — no database, no
// network — unit tested. Server side; the page imports changeRequestShared.ts.

export interface ParsedChangeRequest {
  kind: ChangeKind;
  details: RequestDetails;
  message: string;
  /** Present only for kinds that carry one; sealed in the vault by the store, never kept here. */
  password: string | null;
}

export class ChangeRequestInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChangeRequestInputError';
  }
}

const MAX_MESSAGE = 2000;
const MAX_PASSWORD = 1024;

function password(value: unknown): string {
  const text = typeof value === 'string' ? value : '';
  if (!text) throw new ChangeRequestInputError('Enter the database password.');
  if (text.length > MAX_PASSWORD) throw new ChangeRequestInputError('The password is too long.');
  return text;
}

/**
 * Validates what an organization's Super Admin submits. The organization asks;
 * it never sets operational limits (pool size, timeouts) or names a server
 * environment variable (a CA reference): those stay NANTA's.
 */
export function parseChangeRequest(body: unknown): ParsedChangeRequest {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const kind = b.kind as ChangeKind;
  if (!CHANGE_KINDS.includes(kind)) throw new ChangeRequestInputError('Choose what you would like to change.');
  const message = typeof b.message === 'string' ? b.message.trim() : '';
  if (message.length > MAX_MESSAGE) throw new ChangeRequestInputError(`Keep the note under ${MAX_MESSAGE} characters.`);
  const d = (b.details && typeof b.details === 'object' ? b.details : {}) as Record<string, unknown>;

  if (kind === 'other') {
    if (!message) throw new ChangeRequestInputError('Describe the change you need.');
    return { kind, details: {}, message, password: null };
  }

  if (kind === 'database_password') {
    return { kind, details: {}, message, password: password(b.password) };
  }

  if (kind === 'database') {
    const provider = d.provider as DatabaseProvider;
    if (!(REQUESTABLE_PROVIDERS as readonly string[]).includes(provider)) throw new ChangeRequestInputError('Choose a database type.');
    if (provider === 'nanta_managed') {
      return {
        kind,
        details: { provider, host: null, port: null, databaseName: null, username: null, tlsMode: null, allowPrivateNetwork: false },
        message,
        password: null
      };
    }
    try {
      const input = parseDatabaseConfigInput({
        mode: 'dedicated',
        provider,
        host: d.host,
        port: d.port,
        databaseName: d.databaseName,
        username: d.username,
        tlsMode: d.tlsMode,
        allowPrivateNetwork: d.allowPrivateNetwork === true
      });
      return {
        kind,
        details: {
          provider,
          host: input.host,
          port: input.port,
          databaseName: input.databaseName,
          username: input.username,
          tlsMode: input.tlsMode,
          allowPrivateNetwork: input.allowPrivateNetwork
        },
        message,
        password: password(b.password)
      };
    } catch (error) {
      if (error instanceof InfraInputError) throw new ChangeRequestInputError(error.message);
      throw error;
    }
  }

  // storage
  const mode = d.mode as StorageMode;
  if (!(REQUESTABLE_STORAGE as readonly string[]).includes(mode)) throw new ChangeRequestInputError('Choose a storage option.');
  if (mode === 'nanta_dedicated') {
    return { kind, details: { mode, bucket: null, region: null, prefix: '', kmsKeyArn: null, expectedBucketOwner: null }, message, password: null };
  }
  try {
    const input = parseStorageConfigInput({ mode, bucket: d.bucket, region: d.region, prefix: d.prefix, kmsKeyArn: d.kmsKeyArn, expectedBucketOwner: d.expectedBucketOwner });
    return { kind, details: { ...input }, message, password: null };
  } catch (error) {
    if (error instanceof StorageInputError) throw new ChangeRequestInputError(error.message);
    throw error;
  }
}

/**
 * Does approving this request change the configuration by itself? Requests
 * for something NANTA provisions (a NANTA-managed database or bucket) and
 * "other" requests are approved and then carried out by an operator.
 */
export function approvalApplies(kind: ChangeKind, details: RequestDetails): boolean {
  if (kind === 'database_password') return true;
  if (kind === 'database') return (details as DatabaseRequestDetails).provider !== 'nanta_managed';
  if (kind === 'storage') return (details as StorageRequestDetails).mode === 'customer_s3';
  return false;
}

/** Can the connection be tried before approval? (Storage needs the ownership token issued at approval.) */
export function requestTestable(kind: ChangeKind, details: RequestDetails, status: ChangeStatus): boolean {
  if (status !== 'submitted') return false;
  return kind === 'database_password' || (kind === 'database' && (details as DatabaseRequestDetails).provider !== 'nanta_managed');
}

/* ------------------------------ masking ------------------------------ */

const DOT = '•';

/** "123456789012" → "••••••••9012". */
export function maskAccount(account: string | null | undefined): string | null {
  if (!account) return null;
  return account.length <= 4 ? DOT.repeat(4) : `${DOT.repeat(account.length - 4)}${account.slice(-4)}`;
}

/** "db.acme.example.com" → "db•••.example.com"; "10.1.2.3" → "10.•.•.3". */
export function maskHost(host: string | null | undefined): string | null {
  if (!host) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const p = host.split('.');
    return `${p[0]}.${DOT}.${DOT}.${p[3]}`;
  }
  if (host.includes(':')) return `${host.split(':')[0] || ''}:${DOT}${DOT}${DOT}`;
  const labels = host.split('.');
  if (labels.length <= 2) return `${labels[0].slice(0, 2)}${DOT.repeat(3)}${labels.length === 2 ? `.${labels[1]}` : ''}`;
  return `${labels[0].slice(0, 2)}${DOT.repeat(3)}.${labels.slice(-2).join('.')}`;
}

/** "acme-matrixiq-files" → "acm•••les". */
export function maskName(name: string | null | undefined): string | null {
  if (!name) return null;
  return name.length <= 6 ? `${name.slice(0, 1)}${DOT.repeat(3)}` : `${name.slice(0, 3)}${DOT.repeat(3)}${name.slice(-3)}`;
}

/** A KMS ARN reduced to "KMS key in <region> (account ••••1234)". */
export function describeKms(arn: string | null | undefined): string | null {
  if (!arn) return null;
  const m = arn.match(/^arn:aws[a-z-]*:kms:([a-z0-9-]+):(\d{12}):/);
  return m ? `Customer-managed KMS key in ${m[1]} (account ${maskAccount(m[2])})` : 'Customer-managed KMS key';
}

/* --------------------------- client-safe views --------------------------- */

export interface ChangeRequestRow {
  id: string;
  organization_id: string;
  kind: ChangeKind;
  status: ChangeStatus;
  details: RequestDetails;
  message: string;
  secret_ref: string | null;
  submitted_by: string;
  decided_by: string | null;
  decision_note: string | null;
  decided_at: string | null;
  last_test: ChangeTestResult | null;
  created_at: string;
  updated_at: string;
}

/** The request as shown to the organization AND the Platform: the secret reference is never included. */
export function changeRequestView(row: ChangeRequestRow): ChangeRequestView {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    details: row.details,
    message: row.message,
    passwordSubmitted: !!row.secret_ref,
    submittedBy: row.submitted_by,
    decidedBy: row.decided_by,
    decisionNote: row.decision_note,
    decidedAt: row.decided_at,
    lastTest: row.last_test,
    testable: requestTestable(row.kind, row.details, row.status),
    appliesOnApproval: approvalApplies(row.kind, row.details),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

