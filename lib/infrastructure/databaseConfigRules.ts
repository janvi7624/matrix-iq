import { isIP } from 'node:net';
import { ALLOWED_DATABASE_PORTS, classifyAddress, validHostname } from './targetGuard';
import { parseSecretRef } from './secretBox';

// Pure rules for an organization's database configuration
// (organization_database_configs). No database access — unit tested.

export {
  DATABASE_PROVIDERS,
  PROVIDER_LABELS,
  TLS_MODES,
  DATABASE_STATUSES,
  DATABASE_STATUS_LABELS,
  MAX_POOL_PER_ORG
} from './databaseConfigShared';
export type { DatabaseProvider, TlsMode, DatabaseStatus } from './databaseConfigShared';
import { DATABASE_PROVIDERS, MAX_POOL_PER_ORG, TLS_MODES, type DatabaseProvider, type DatabaseStatus, type TlsMode } from './databaseConfigShared';

export class InfraInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InfraInputError';
  }
}

export type SecretInput =
  | { kind: 'keep' }
  | { kind: 'env'; name: string }
  | { kind: 'local'; value: string }
  | { kind: 'vault'; value: string }
  /** A secret already in the vault (an approved change request). Never parsed from a request body. */
  | { kind: 'ref'; ref: string };

export interface DatabaseConfigInput {
  mode: 'shared' | 'dedicated';
  provider: DatabaseProvider;
  host: string | null;
  port: number;
  databaseName: string | null;
  username: string | null;
  tlsMode: TlsMode;
  caCertRef: string | null;
  allowPrivateNetwork: boolean;
  poolMax: number;
  statementTimeoutMs: number;
  secret: SecretInput;
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/;
// Role names are wider than identifiers: poolers put the project or tenant in
// them (Supabase: postgres.<project-ref>, Azure: user@server). Only ever sent
// as a connection parameter, never written into SQL.
const USER_RE = /^[A-Za-z0-9_][A-Za-z0-9_.@$+-]{0,62}$/;

function intIn(value: unknown, min: number, max: number, label: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new InfraInputError(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
}

export interface ParsedDatabaseUrl {
  host: string;
  port: number;
  databaseName: string;
  username: string;
  password: string;
  tlsMode: TlsMode;
}

const SSL_MODES: Record<string, TlsMode> = {
  disable: 'disable',
  allow: 'require',
  prefer: 'require',
  require: 'require',
  'verify-ca': 'verify-full',
  'verify-full': 'verify-full'
};

/**
 * Splits a postgres://user:password@host:port/database?sslmode=… URL into
 * the configuration's fields. The URL itself is never stored: the password
 * goes to the vault and the rest into ordinary columns. Errors never echo the
 * URL (it contains the password). Pure.
 *
 * No sslmode means "require": always encrypted, certificate not checked —
 * what managed providers (Supabase, Neon, RDS proxies …) work with out of the
 * box, since their certificates are often signed by the provider's own CA.
 * sslmode=verify-full (or verify-ca) checks the certificate too.
 */
export function parseDatabaseUrl(raw: unknown): ParsedDatabaseUrl {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw new InfraInputError('Enter the database URL.');
  if (text.length > 2048) throw new InfraInputError('The database URL is too long.');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new InfraInputError('The database URL is not valid. Use postgres://user:password@host:5432/database');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') throw new InfraInputError('The database URL must start with postgres:// or postgresql://');
  const decode = (v: string) => {
    try {
      return decodeURIComponent(v);
    } catch {
      throw new InfraInputError('The database URL has an invalid %-escape.');
    }
  };
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || !validHostname(host)) throw new InfraInputError('The database URL has no valid host.');
  const port = url.port ? Number(url.port) : 5432;
  if (!ALLOWED_DATABASE_PORTS.includes(port)) throw new InfraInputError(`The port must be one of ${ALLOWED_DATABASE_PORTS.join(', ')}.`);
  const databaseName = decode(url.pathname.replace(/^\//, ''));
  if (!databaseName || !IDENT_RE.test(databaseName)) throw new InfraInputError('The database URL must name a valid database (…/database).');
  const username = decode(url.username);
  if (!username || !USER_RE.test(username)) throw new InfraInputError('The database URL must include a valid user name.');
  const password = decode(url.password);
  if (!password) throw new InfraInputError('The database URL must include the password.');
  if (password.length > 1024) throw new InfraInputError('The password is too long.');
  const sslmode = (url.searchParams.get('sslmode') || 'require').toLowerCase();
  const tlsMode = SSL_MODES[sslmode];
  if (!tlsMode) throw new InfraInputError('Unknown sslmode in the database URL.');
  return { host, port, databaseName, username, password, tlsMode };
}

/**
 * Is this the shared (NANTA) database itself? Same host, port and database —
 * "moving" an organization into the database it is already in must be refused.
 * Pure.
 */
export function sameAsSharedDatabase(input: { host: string | null; port: number; databaseName: string | null }, sharedUrl: string | undefined): boolean {
  if (!sharedUrl || !input.host) return false;
  try {
    const u = new URL(sharedUrl);
    return u.hostname.replace(/^\[|\]$/g, '').toLowerCase() === input.host && Number(u.port || 5432) === input.port && decodeURIComponent(u.pathname.replace(/^\//, '')) === input.databaseName;
  } catch {
    return false;
  }
}

/** A private (RFC 1918 / CGNAT / ULA) IP literal: a database on the customer's own network. Pure. */
function isPrivateLiteral(host: string): boolean {
  return isIP(host) !== 0 && classifyAddress(host) === 'private';
}

/** Validates a configuration form. Throws InfraInputError with a user-facing message. */
export function parseDatabaseConfigInput(body: unknown, secretStore: { vault: boolean; local: boolean } = { vault: true, local: false }): DatabaseConfigInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  // Own database given as one URL: split it, keep the password for the vault.
  if (b.mode === 'dedicated' && typeof b.databaseUrl === 'string' && b.databaseUrl.trim()) {
    const u = parseDatabaseUrl(b.databaseUrl);
    const allowPrivateNetwork = isPrivateLiteral(u.host);
    if (u.tlsMode === 'disable' && !allowPrivateNetwork) {
      throw new InfraInputError('sslmode=disable is allowed only for a database at a private IP address.');
    }
    if (!secretStore.vault && !secretStore.local) {
      throw new InfraInputError('The secure vault is not configured on this server (INFRA_VAULT_KEYS), so the password cannot be stored.');
    }
    return {
      mode: 'dedicated',
      provider: 'customer_managed',
      host: u.host,
      port: u.port,
      databaseName: u.databaseName,
      username: u.username,
      tlsMode: u.tlsMode,
      caCertRef: null,
      allowPrivateNetwork,
      poolMax: 3,
      statementTimeoutMs: 30000,
      secret: { kind: secretStore.vault ? 'vault' : 'local', value: u.password }
    };
  }
  const mode = b.mode === 'dedicated' ? 'dedicated' : b.mode === 'shared' || b.mode === undefined ? 'shared' : null;
  if (!mode) throw new InfraInputError('Mode must be shared or dedicated.');
  const provider = (b.provider ?? 'nanta_managed') as DatabaseProvider;
  if (!DATABASE_PROVIDERS.includes(provider)) throw new InfraInputError('Unknown provider.');
  const tlsMode = (b.tlsMode ?? 'verify-full') as TlsMode;
  if (!TLS_MODES.includes(tlsMode)) throw new InfraInputError('Unknown TLS mode.');
  const allowPrivateNetwork = b.allowPrivateNetwork === true;
  if (allowPrivateNetwork && provider !== 'on_prem' && provider !== 'customer_managed') {
    throw new InfraInputError('A private network is allowed only for on-premises or customer-managed databases.');
  }
  if (tlsMode === 'disable' && !allowPrivateNetwork) {
    throw new InfraInputError('TLS can be disabled only for a database on a private network.');
  }
  const caCertRef = typeof b.caCertRef === 'string' && b.caCertRef.trim() ? b.caCertRef.trim() : null;
  if (caCertRef) {
    const ref = parseSecretRef(caCertRef);
    if (!ref || ref.kind !== 'env') throw new InfraInputError('The CA certificate must be an env: reference (env:NAME holding the PEM).');
  }

  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const host = str(b.host)?.toLowerCase() ?? null;
  const databaseName = str(b.databaseName);
  const username = str(b.username);
  const port = intIn(b.port, 1, 65535, 'Port', 5432);
  const poolMax = intIn(b.poolMax, 1, MAX_POOL_PER_ORG, 'Pool size', 3);
  const statementTimeoutMs = intIn(b.statementTimeoutMs, 1000, 600000, 'Statement timeout (ms)', 30000);

  let secret: SecretInput = { kind: 'keep' };
  const s = (b.secret && typeof b.secret === 'object' ? b.secret : {}) as Record<string, unknown>;
  if (s.kind === 'env') {
    const name = str(s.name);
    if (!name || !parseSecretRef(`env:${name}`)) throw new InfraInputError('The environment variable name must be UPPER_CASE letters, digits and underscores.');
    secret = { kind: 'env', name };
  } else if (s.kind === 'local' || s.kind === 'vault') {
    const value = typeof s.value === 'string' ? s.value : '';
    if (!value) throw new InfraInputError('Enter the password to store.');
    if (value.length > 1024) throw new InfraInputError('The password is too long.');
    secret = { kind: s.kind, value };
  } else if (s.kind !== undefined && s.kind !== 'keep') {
    throw new InfraInputError('Unknown secret type.');
  }

  if (mode === 'dedicated') {
    if (!host || !validHostname(host)) throw new InfraInputError('Enter a valid host name or IP address.');
    if (!ALLOWED_DATABASE_PORTS.includes(port)) throw new InfraInputError(`Port must be one of ${ALLOWED_DATABASE_PORTS.join(', ')}.`);
    if (!databaseName || !IDENT_RE.test(databaseName)) throw new InfraInputError('Enter a valid database name.');
    if (!username || !USER_RE.test(username)) throw new InfraInputError('Enter a valid database user name.');
  }

  return { mode, provider, host, port, databaseName, username, tlsMode, caCertRef, allowPrivateNetwork, poolMax, statementTimeoutMs, secret };
}

/** Configuration may be edited on this screen only before it is serving the organization. Pure. */
export function configEditable(status: DatabaseStatus): boolean {
  return status !== 'active';
}

/** Does a change to these fields require a new connection test? Pure. */
export function coordinatesChanged(
  before: Pick<DatabaseConfigInput, 'mode' | 'host' | 'port' | 'databaseName' | 'username' | 'tlsMode' | 'caCertRef' | 'allowPrivateNetwork'> | null,
  after: DatabaseConfigInput
): boolean {
  if (!before) return true;
  if (after.secret.kind !== 'keep') return true;
  return (
    before.mode !== after.mode ||
    before.host !== after.host ||
    before.port !== after.port ||
    before.databaseName !== after.databaseName ||
    before.username !== after.username ||
    before.tlsMode !== after.tlsMode ||
    before.caCertRef !== after.caCertRef ||
    before.allowPrivateNetwork !== after.allowPrivateNetwork
  );
}

/**
 * Status after a connection test. An active or disabled configuration keeps
 * its status (the check is only recorded); activation is the Phase 6 cut-over,
 * never a side effect of a test. Pure.
 */
export function statusAfterCheck(current: DatabaseStatus, ok: boolean, schemaCurrent: boolean): DatabaseStatus {
  if (current === 'active' || current === 'disabled') return current;
  if (!ok) return 'error';
  return schemaCurrent ? 'ready' : 'validated';
}
