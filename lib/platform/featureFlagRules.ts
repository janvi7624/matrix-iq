// Feature flags — the pure half (key validation, override handling,
// resolution). Used by lib/platform/featureFlags.ts, the platform UI and unit
// tests.

export const FLAG_KEY_MAX = 80;
export const FLAG_KEY_PATTERN = /^[a-z0-9_.-]+$/;
export const FLAG_DESCRIPTION_MAX = 1000;

export interface FeatureFlagRecord {
  key: string;
  description: string;
  enabled_default: boolean;
  org_overrides: Record<string, boolean>;
  updated_at: string;
  updated_by: string;
}

/** Override state of one organization: on, off, or inherit the default. */
export type FlagOverride = boolean | null;

export function validateFlagKey(raw: unknown): { ok: true; key: string } | { ok: false; error: string } {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) return { ok: false, error: 'Key is required.' };
  if (key.length > FLAG_KEY_MAX) return { ok: false, error: `Key must be at most ${FLAG_KEY_MAX} characters.` };
  if (!FLAG_KEY_PATTERN.test(key)) return { ok: false, error: 'Key may only use lower-case letters, digits, "_", "." and "-".' };
  return { ok: true, key };
}

/** Keeps only {string: boolean} entries — whatever jsonb held. */
export function normalizeOverrides(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'boolean') out[k] = v;
  return out;
}

/** Sets (true/false) or clears (null) one organization's override; returns a new object. */
export function withOverride(overrides: Record<string, boolean>, orgId: string, value: FlagOverride): Record<string, boolean> {
  const next = { ...normalizeOverrides(overrides) };
  if (value === null) delete next[orgId];
  else next[orgId] = value;
  return next;
}

/** An org override wins; otherwise the default. An unknown flag is off. */
export function resolveFlag(
  flag: { enabled_default: unknown; org_overrides: unknown } | null | undefined,
  orgId: string | null | undefined
): boolean {
  if (!flag) return false;
  if (orgId) {
    const overrides = normalizeOverrides(flag.org_overrides);
    if (Object.prototype.hasOwnProperty.call(overrides, orgId)) return overrides[orgId];
  }
  return flag.enabled_default === true;
}

/** Parses the API's override value: true / false / null ("inherit"). undefined when invalid. */
export function parseOverride(raw: unknown): FlagOverride | undefined {
  if (raw === true || raw === 'on') return true;
  if (raw === false || raw === 'off') return false;
  if (raw === null || raw === 'inherit') return null;
  return undefined;
}
