import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { sqlOrgId } from '../tenant/scoping';
import { select, HiringError, iso, str, isId } from './db';
import { connectorDefinition } from './connectors';

// Website connector records. The API key authenticates a company website's
// SERVER posting applications (never a browser): only its SHA-256 is stored,
// and the raw key is returned exactly once, when generated or rotated.

export interface ConnectorRecord {
  id: string;
  type: string;
  name: string;
  status: 'connected' | 'disconnected';
  public_id: string;
  has_api_key: boolean;
  api_key_prefix: string;
  api_key_created_at: string | null;
  website_url: string;
  allowed_origins: string[];
  last_feed_at: string | null;
  last_application_at: string | null;
  applications_count: number;
  created_at: string;
  updated_at: string;
}

function toConnector(r: Record<string, unknown>): ConnectorRecord {
  const settings = (r.settings && typeof r.settings === 'object' ? r.settings : {}) as Record<string, unknown>;
  return {
    id: str(r.id),
    type: str(r.type),
    name: str(r.name),
    status: str(r.status) === 'disconnected' ? 'disconnected' : 'connected',
    public_id: str(r.public_id),
    has_api_key: Boolean(r.api_key_hash),
    api_key_prefix: str(r.api_key_prefix),
    api_key_created_at: iso(r.api_key_created_at),
    website_url: str(settings.website_url),
    allowed_origins: Array.isArray(settings.allowed_origins) ? (settings.allowed_origins as unknown[]).filter((o): o is string => typeof o === 'string') : [],
    last_feed_at: iso(r.last_feed_at),
    last_application_at: iso(r.last_application_at),
    applications_count: Number(r.applications_count) || 0,
    created_at: iso(r.created_at) || '',
    updated_at: iso(r.updated_at) || ''
  };
}

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
export const PUBLIC_ID_RE = /^wc_[A-Za-z0-9]{16}$/;
export const API_KEY_RE = /^mxh_[A-Za-z0-9_-]{43}$/;

/** https://example.com form, or throws. Pure — exported for tests. */
export function normalizeOrigin(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new HiringError(`"${value}" is not a valid website address. Use the form https://www.example.com.`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1'))) {
    throw new HiringError(`"${value}" must use https://.`);
  }
  return `${url.protocol}//${url.host}`;
}

export async function listConnectors(): Promise<ConnectorRecord[]> {
  const org = await sqlOrgId('hiring connectors list');
  const rows = await select('SELECT * FROM hiring_connectors WHERE organization_id = :org AND deleted_at IS NULL ORDER BY created_at', { org });
  return rows.map(toConnector);
}

export async function findConnector(id: string): Promise<ConnectorRecord | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring connector find');
  const [row] = await select('SELECT * FROM hiring_connectors WHERE organization_id = :org AND id = :id AND deleted_at IS NULL', { org, id });
  return row ? toConnector(row) : null;
}

export async function findConnectorByPublicId(publicId: string): Promise<ConnectorRecord | null> {
  if (!PUBLIC_ID_RE.test(publicId)) return null;
  const org = await sqlOrgId('hiring connector public');
  const [row] = await select("SELECT * FROM hiring_connectors WHERE organization_id = :org AND public_id = :publicId AND deleted_at IS NULL AND status = 'connected'", { org, publicId });
  return row ? toConnector(row) : null;
}

/** The connector a server API key belongs to, or null. Constant-time compare on the stored hash. */
export async function findConnectorByApiKey(apiKey: string): Promise<ConnectorRecord | null> {
  if (!API_KEY_RE.test(apiKey)) return null;
  const org = await sqlOrgId('hiring connector key');
  const hash = hashKey(apiKey);
  const [row] = await select("SELECT * FROM hiring_connectors WHERE organization_id = :org AND api_key_hash = :hash AND deleted_at IS NULL AND status = 'connected'", { org, hash });
  if (!row) return null;
  const stored = Buffer.from(str(row.api_key_hash), 'utf8');
  const given = Buffer.from(hash, 'utf8');
  return stored.length === given.length && timingSafeEqual(stored, given) ? toConnector(row) : null;
}

export interface ConnectorInput {
  name: string;
  website_url: string;
  allowed_origins: string[];
}

export function parseConnectorInput(body: Record<string, unknown>): ConnectorInput {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  if (name.length < 2) throw new HiringError('Give the connector a name, e.g. "Company website".');
  const websiteRaw = typeof body.website_url === 'string' ? body.website_url.trim() : '';
  const website_url = websiteRaw ? normalizeOrigin(websiteRaw) : '';
  const originsRaw = Array.isArray(body.allowed_origins)
    ? body.allowed_origins
    : typeof body.allowed_origins === 'string'
      ? body.allowed_origins.split(/[\s,]+/)
      : [];
  const origins = [...new Set(originsRaw.filter((o): o is string => typeof o === 'string' && !!o.trim()).map(normalizeOrigin))].slice(0, 20);
  if (website_url && !origins.includes(website_url)) origins.unshift(website_url);
  return { name, website_url, allowed_origins: origins };
}

export async function createConnector(type: string, input: ConnectorInput, userId: string): Promise<ConnectorRecord> {
  const def = connectorDefinition(type);
  if (!def) throw new HiringError('Unknown connector type.');
  if (!def.implemented) throw new HiringError(`The ${def.name} connector is not available yet.`, 409);
  const org = await sqlOrgId('hiring connector create');
  const publicId = `wc_${randomBytes(12).toString('base64url').replace(/[-_]/g, 'x').slice(0, 16)}`;
  const [row] = await select(
    `INSERT INTO hiring_connectors (organization_id, type, name, public_id, settings, created_by_id)
     VALUES (:org, :type, :name, :publicId, :settings::jsonb, :userId) RETURNING *`,
    { org, type, name: input.name, publicId, settings: JSON.stringify({ website_url: input.website_url, allowed_origins: input.allowed_origins }), userId }
  );
  return toConnector(row);
}

export async function updateConnector(id: string, input: ConnectorInput & { status?: 'connected' | 'disconnected' }): Promise<ConnectorRecord | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring connector update');
  const [row] = await select(
    `UPDATE hiring_connectors SET name = :name, settings = :settings::jsonb, status = COALESCE(:status, status), updated_at = now()
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING *`,
    { org, id, name: input.name, settings: JSON.stringify({ website_url: input.website_url, allowed_origins: input.allowed_origins }), status: input.status ?? null }
  );
  return row ? toConnector(row) : null;
}

/** Generates (or replaces) the server API key. Returns the raw key once. */
export async function rotateConnectorKey(id: string): Promise<{ connector: ConnectorRecord; apiKey: string } | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring connector rotate');
  const apiKey = `mxh_${randomBytes(32).toString('base64url')}`;
  const [row] = await select(
    `UPDATE hiring_connectors SET api_key_hash = :hash, api_key_prefix = :prefix, api_key_created_at = now(), updated_at = now()
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING *`,
    { org, id, hash: hashKey(apiKey), prefix: apiKey.slice(0, 10) }
  );
  return row ? { connector: toConnector(row), apiKey } : null;
}

export async function revokeConnectorKey(id: string): Promise<ConnectorRecord | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring connector revoke');
  const [row] = await select(
    `UPDATE hiring_connectors SET api_key_hash = NULL, api_key_prefix = '', api_key_created_at = NULL, updated_at = now()
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING *`,
    { org, id }
  );
  return row ? toConnector(row) : null;
}

export async function deleteConnector(id: string): Promise<boolean> {
  if (!isId(id)) return false;
  const org = await sqlOrgId('hiring connector delete');
  const rows = await select(
    `UPDATE hiring_connectors SET deleted_at = now(), status = 'disconnected', api_key_hash = NULL, updated_at = now()
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`,
    { org, id }
  );
  return rows.length > 0;
}

/** Records that the website fetched the job feed — at most one write a minute per connector. */
export async function touchConnectorFeed(id: string): Promise<void> {
  const org = await sqlOrgId('hiring connector feed');
  await select(
    `UPDATE hiring_connectors SET last_feed_at = now()
      WHERE organization_id = :org AND id = :id AND (last_feed_at IS NULL OR last_feed_at < now() - interval '1 minute') RETURNING id`,
    { org, id }
  );
}

export async function recordConnectorApplication(id: string): Promise<void> {
  const org = await sqlOrgId('hiring connector application');
  await select(
    `UPDATE hiring_connectors SET last_application_at = now(), applications_count = applications_count + 1
      WHERE organization_id = :org AND id = :id RETURNING id`,
    { org, id }
  );
}
