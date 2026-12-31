import { NANTA_ORG_ID } from '../tenant/organizations';

// Obedien (consent management) settings — docs/obedien.md.
//
// The keys are server env vars and belong to NANTA's Obedien account, the same
// rule as the Meta credentials (lib/metaWebhookOrg.ts): no other organization's
// people are ever sent there or checked against it.
//
// Each part is off until its own variables are set, and the app then behaves
// as it did without Obedien. No imports with side effects: pure.

export const OBEDIEN_ORG_ID = NANTA_ORG_ID;

type Env = Record<string, string | undefined>;

export interface Purpose {
  key: string;
  /** Needed to record a consent, not to check or withdraw one. */
  version: number | null;
}

/** "marketing" or "marketing:2" → key and version; anything else is null. */
export function parsePurpose(raw: string | undefined): Purpose | null {
  const m = /^([A-Za-z0-9][\w.-]{0,119})(?::([1-9]\d{0,5}))?$/.exec((raw || '').trim());
  return m ? { key: m[1], version: m[2] ? Number(m[2]) : null } : null;
}

export type PurposeName = 'contact' | 'marketing' | 'recruitment';

export function obedienPurpose(name: PurposeName, env: Env = process.env): Purpose | null {
  return parsePurpose({ contact: env.OBEDIEN_CONTACT_PURPOSE, marketing: env.OBEDIEN_MARKETING_PURPOSE, recruitment: env.OBEDIEN_RECRUITMENT_PURPOSE }[name]);
}

function httpsUrl(raw: string | undefined): URL | null {
  try {
    const url = new URL((raw || '').trim());
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function obedienApiBase(env: Env = process.env): string | null {
  return httpsUrl(env.OBEDIEN_API_BASE)?.origin ?? null;
}

/** The ak_ key, server only. */
export function obedienSecretKey(env: Env = process.env): string | null {
  const key = (env.OBEDIEN_SECRET_KEY || '').trim();
  return key.startsWith('ak_') && obedienApiBase(env) ? key : null;
}

/** The ws_ secrets that may have signed a webhook: "new,old" while rotating. */
export function obedienWebhookSecrets(env: Env = process.env): string[] {
  return (env.OBEDIEN_WEBHOOK_SECRET || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Set only once the Obedien administrator has enabled acknowledgements. */
export function obedienProcessorId(env: Env = process.env): string | null {
  return (env.OBEDIEN_PROCESSOR_ID || '').trim() || null;
}

/** What the browser needs to show the consent form. Public values only. */
export interface CollectorConfig {
  publishableKey: string;
  apiBase: string;
  scriptSrc: string;
  integrity: string;
}

/**
 * The web collector, or null when it is off. Our server confirms each visitor
 * ("option A"), so it also needs the secret key; and the script never loads
 * without its integrity hash.
 */
export function collectorConfig(env: Env = process.env): CollectorConfig | null {
  const publishableKey = (env.OBEDIEN_PUBLISHABLE_KEY || '').trim();
  const script = httpsUrl(env.OBEDIEN_COLLECTOR_SRC);
  const integrity = (env.OBEDIEN_COLLECTOR_INTEGRITY || '').trim();
  const apiBase = obedienApiBase(env);
  if (!publishableKey.startsWith('pk_') || !script || !apiBase || !obedienSecretKey(env)) return null;
  if (!/^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/.test(integrity)) return null;
  return { publishableKey, apiBase, scriptSrc: script.href, integrity };
}

/**
 * The purpose a person must have agreed to before this organization sends them
 * promotional mail; null = no Obedien check (another organization, or not set up).
 */
export function marketingPurposeKey(orgId: string, env: Env = process.env): string | null {
  if (orgId !== OBEDIEN_ORG_ID || !obedienSecretKey(env)) return null;
  return obedienPurpose('marketing', env)?.key ?? null;
}
