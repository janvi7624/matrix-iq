import { QueryTypes } from 'sequelize';
import { controlPlaneSelect, controlPlaneSequelize } from '../infrastructure/controlPlane';
import { vaultOpen } from '../infrastructure/secretBox';
import { storeVaultSecret } from '../infrastructure/secrets';
import { runUnscoped } from '../tenant/context';
import { NANTA_ORG_ID } from '../tenant/organizations';
import { ORG_AI_PROVIDERS, type OrgAiKeyInfo, type OrgAiProvider } from './orgAiKeyShared';

// An organization's own AI keys for its staff chatbot, set on Platform →
// Organization → Infrastructure and kept encrypted in the vault
// (infrastructure_secrets), bound to that organization.
//
// No own key: NANTA's keys on the server, the default. With an own key, ONLY
// the organization's keys are used: a provider it has no key for, or a key
// that cannot be read, counts as "no key". It never falls back to NANTA's,
// which would send its data and its bill through NANTA's account unnoticed.

type Env = Record<string, string | undefined>;

const PURPOSE = { openai: 'ai_key_openai', anthropic: 'ai_key_anthropic' } as const;
const KEY_ENV = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' } as const;

interface Row {
  id: string;
  purpose: string;
  iv: string;
  tag: string;
  ciphertext: string;
  key_id: string;
  created_by: string;
  created_at: string | Date;
}

/** The newest live key of each provider. */
async function liveKeys(orgId: string): Promise<{ provider: OrgAiProvider; row: Row }[]> {
  const rows = await controlPlaneSelect<Row>(
    `SELECT id, purpose, iv, tag, ciphertext, key_id, created_by, created_at FROM infrastructure_secrets
      WHERE organization_id = :orgId AND purpose IN (:purposes) AND revoked_at IS NULL
      ORDER BY created_at DESC`,
    { orgId, purposes: Object.values(PURPOSE) }
  );
  return ORG_AI_PROVIDERS.flatMap((provider) => {
    const row = rows.find((r) => r.purpose === PURPOSE[provider]);
    return row ? [{ provider, row }] : [];
  });
}

export async function listOrgAiKeys(orgId: string): Promise<OrgAiKeyInfo[]> {
  return (await liveKeys(orgId)).map(({ provider, row }) => ({ provider, addedAt: new Date(row.created_at).toISOString(), addedBy: row.created_by }));
}

/** The environment this organization's staff chatbot reads its AI keys from. */
export async function chatEnvFor(orgId: string, env: Env = process.env): Promise<{ env: Env; ownKeys: boolean }> {
  if (orgId === NANTA_ORG_ID) return { env, ownKeys: false };
  const none: Env = { ...env, OPENAI_API_KEY: undefined, ANTHROPIC_API_KEY: undefined };
  let keys: Awaited<ReturnType<typeof liveKeys>>;
  try {
    keys = await liveKeys(orgId);
  } catch (error) {
    // Unknown whether it has its own key: use none. Staff get built-in answers.
    console.error('[chat] reading the organization AI keys failed:', error instanceof Error ? error.name : 'unknown');
    return { env: none, ownKeys: false };
  }
  if (!keys.length) return { env, ownKeys: false };
  const own = { ...none };
  for (const { provider, row } of keys) {
    try {
      own[KEY_ENV[provider]] = vaultOpen({ iv: row.iv, tag: row.tag, ciphertext: row.ciphertext, keyId: row.key_id }, env, row.id, orgId, row.purpose);
    } catch {
      console.error(`[chat] the ${provider} key of organization ${orgId} could not be decrypted`);
    }
  }
  return { env: own, ownKeys: true };
}

async function revoke(orgId: string, provider: OrgAiProvider, exceptId: string | null): Promise<void> {
  await runUnscoped(() =>
    controlPlaneSequelize().query(
      `UPDATE infrastructure_secrets SET revoked_at = NOW(), ciphertext = '', iv = '', tag = ''
        WHERE organization_id = :orgId AND purpose = :purpose AND revoked_at IS NULL AND (:exceptId::uuid IS NULL OR id <> :exceptId::uuid)`,
      { replacements: { orgId, purpose: PURPOSE[provider], exceptId }, type: QueryTypes.UPDATE }
    )
  );
}

/** Stores the key and erases the one it replaces. */
export async function saveOrgAiKey(orgId: string, provider: OrgAiProvider, key: string, by: string): Promise<void> {
  const ref = await storeVaultSecret(orgId, PURPOSE[provider], key, by);
  await revoke(orgId, provider, ref.slice('vault:'.length));
}

/** Erases the key. With none left, the organization is back on NANTA's. */
export const removeOrgAiKey = (orgId: string, provider: OrgAiProvider): Promise<void> => revoke(orgId, provider, null);

const MODELS_URL = { openai: 'https://api.openai.com/v1/models', anthropic: 'https://api.anthropic.com/v1/models' } as const;

/**
 * Asks the provider whether it knows the key, by listing models: free, and
 * sends no data. 'unknown' = no clear answer (network, or a key limited to
 * other calls), which is no reason to refuse it.
 */
export async function checkOrgAiKey(provider: OrgAiProvider, key: string, doFetch: typeof fetch = fetch): Promise<'ok' | 'refused' | 'unknown'> {
  const headers: Record<string, string> = provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { Authorization: `Bearer ${key}` };
  try {
    const response = await doFetch(MODELS_URL[provider], { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    void response.body?.cancel().catch(() => {});
    return response.ok ? 'ok' : response.status === 401 ? 'refused' : 'unknown';
  } catch {
    return 'unknown';
  }
}
