import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { localKey, localSecretsAllowed, open, parseSecretRef, seal, vaultConfigured, vaultOpen, vaultSeal } from './secretBox';
import { controlPlaneSelect, controlPlaneSequelize } from './controlPlane';
import { runUnscoped } from '../tenant/context';

// Secret references → values (docs/enterprise-saas-audit.md §6.1). Values are
// resolved only at the moment a connection is opened, never cached here,
// never logged and never returned by any route. Errors name the reference
// KIND, not its value.

export class SecretUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretUnavailableError';
  }
}

/** The secret's value for `ref`, owned by `orgId`. Throws SecretUnavailableError (fail closed). */
export async function resolveSecret(ref: string, orgId: string, env: Record<string, string | undefined> = process.env): Promise<string> {
  const parsed = parseSecretRef(ref);
  if (!parsed) throw new SecretUnavailableError('The secret reference is not valid.');
  if (parsed.kind === 'env') {
    const value = env[parsed.id];
    if (!value) throw new SecretUnavailableError(`Environment variable ${parsed.id} is not set on this server.`);
    return value;
  }
  if (parsed.kind === 'aws-sm') {
    throw new SecretUnavailableError('AWS Secrets Manager references are not supported (AWS is used for file storage only).');
  }
  if (parsed.kind === 'vault') {
    const [row] = await controlPlaneSelect<{ id: string; purpose: string; iv: string; tag: string; ciphertext: string; key_id: string }>(
      `SELECT id, purpose, iv, tag, ciphertext, key_id FROM infrastructure_secrets
        WHERE id = :id AND organization_id = :orgId AND revoked_at IS NULL`,
      { id: parsed.id, orgId }
    );
    if (!row) throw new SecretUnavailableError('The stored secret was not found or has been revoked.');
    try {
      return vaultOpen({ iv: row.iv, tag: row.tag, ciphertext: row.ciphertext, keyId: row.key_id }, env, row.id, orgId, row.purpose);
    } catch {
      throw new SecretUnavailableError('The stored secret could not be decrypted (its key is not in INFRA_VAULT_KEYS).');
    }
  }
  if (!localSecretsAllowed(env)) {
    throw new SecretUnavailableError('Locally stored secrets are refused in production. Use an env: reference.');
  }
  const [row] = await controlPlaneSelect<{ id: string; iv: string; tag: string; ciphertext: string; key_id: string }>(
    `SELECT id, iv, tag, ciphertext, key_id FROM infrastructure_secrets
      WHERE id = :id AND organization_id = :orgId AND revoked_at IS NULL`,
    { id: parsed.id, orgId }
  );
  if (!row) throw new SecretUnavailableError('The stored secret was not found or has been revoked.');
  try {
    return open({ iv: row.iv, tag: row.tag, ciphertext: row.ciphertext, keyId: row.key_id }, localKey(env), row.id);
  } catch {
    throw new SecretUnavailableError('The stored secret could not be decrypted (INFRA_SECRETS_KEY missing or changed).');
  }
}

/**
 * Encrypts `plaintext` into infrastructure_secrets and returns its `local:`
 * reference. Development and test only.
 */
export async function storeLocalSecret(orgId: string, purpose: string, plaintext: string, by: string): Promise<string> {
  if (!localSecretsAllowed()) {
    throw new SecretUnavailableError('Locally stored secrets are refused in production. Use an env: reference.');
  }
  if (!plaintext) throw new SecretUnavailableError('The secret is empty.');
  const id = randomUUID();
  const box = seal(plaintext, localKey(), id);
  await runUnscoped(() =>
    controlPlaneSequelize().query(
      `INSERT INTO infrastructure_secrets (id, organization_id, purpose, iv, tag, ciphertext, key_id, created_by)
       VALUES (:id, :orgId, :purpose, :iv, :tag, :ciphertext, :keyId, :by)`,
      { replacements: { id, orgId, purpose: purpose.slice(0, 40), iv: box.iv, tag: box.tag, ciphertext: box.ciphertext, keyId: box.keyId, by }, type: QueryTypes.INSERT }
    )
  );
  return `local:${id}`;
}

export const SECRET_PURPOSES = ['database_password', 'ai_key_openai', 'ai_key_anthropic'] as const;
export type SecretPurpose = (typeof SECRET_PURPOSES)[number];
const MAX_SECRET_LENGTH = 1024;

/** Is the production vault usable on this server (INFRA_VAULT_KEYS set and valid)? */
export function vaultAvailable(env: Record<string, string | undefined> = process.env): boolean {
  return vaultConfigured(env);
}

/**
 * Encrypts `plaintext` into the vault and returns its `vault:` reference.
 * The value is never readable through any API again; only resolveSecret, at
 * connection time, decrypts it.
 */
export async function storeVaultSecret(orgId: string, purpose: SecretPurpose, plaintext: string, by: string): Promise<string> {
  if (!vaultAvailable()) throw new SecretUnavailableError('The secure vault is not configured on this server (INFRA_VAULT_KEYS).');
  if (!plaintext) throw new SecretUnavailableError('The secret is empty.');
  if (plaintext.length > MAX_SECRET_LENGTH) throw new SecretUnavailableError('The secret is too long.');
  if (!SECRET_PURPOSES.includes(purpose)) throw new SecretUnavailableError('Unknown secret purpose.');
  const id = randomUUID();
  const box = vaultSeal(plaintext, process.env, id, orgId, purpose);
  await runUnscoped(() =>
    controlPlaneSequelize().query(
      `INSERT INTO infrastructure_secrets (id, organization_id, purpose, iv, tag, ciphertext, key_id, created_by)
       VALUES (:id, :orgId, :purpose, :iv, :tag, :ciphertext, :keyId, :by)`,
      { replacements: { id, orgId, purpose, iv: box.iv, tag: box.tag, ciphertext: box.ciphertext, keyId: box.keyId, by: by.slice(0, 255) }, type: QueryTypes.INSERT }
    )
  );
  return `vault:${id}`;
}

/**
 * Revokes a stored (local or vault) secret: its ciphertext is erased and the
 * row kept, for the audit trail, as revoked. env: references are the
 * operator's and are left alone.
 */
export async function revokeSecret(ref: string | null | undefined, orgId: string): Promise<void> {
  const parsed = parseSecretRef(ref);
  if (!parsed || (parsed.kind !== 'local' && parsed.kind !== 'vault')) return;
  await runUnscoped(() =>
    controlPlaneSequelize().query(
      `UPDATE infrastructure_secrets SET revoked_at = NOW(), ciphertext = '', iv = '', tag = ''
        WHERE id = :id AND organization_id = :orgId AND revoked_at IS NULL`,
      { replacements: { id: parsed.id, orgId } }
    )
  );
}

/** The reference with its identifying part masked, for display. */
export function describeSecretRef(ref: string | null | undefined): string {
  const parsed = parseSecretRef(ref);
  if (!parsed) return 'none';
  if (parsed.kind === 'env') return `Environment variable ${parsed.id}`;
  if (parsed.kind === 'local') return 'Stored encrypted (development only)';
  if (parsed.kind === 'vault') return 'Stored encrypted in the vault';
  return 'AWS Secrets Manager';
}
