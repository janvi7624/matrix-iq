import { normalizeChatSettings } from './chatSettings';
import { db } from '../db';
import { AI_SETTINGS_DEFAULTS, AIPricing, AIProviderName, AiSettings, isAIProviderName } from './types';
import { configOrgId } from '../tenant/configOrg';

// Reading and writing the ai.* settings slice (app_config.aiSettings).
//
// The stored value is merged OVER AI_SETTINGS_DEFAULTS, never read as-is.
// That is what lets the column default to '{}' and still produce a complete,
// valid settings object — one source of truth for the defaults, in code,
// instead of a copy frozen into every database that ran the migration.

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asPositiveInt(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function asPositiveNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function asProviderList(value: unknown): AIProviderName[] {
  return asStringArray(value).filter(isAIProviderName);
}

function asPricing(value: unknown): Partial<Record<AIProviderName, AIPricing>> {
  if (!value || typeof value !== 'object') return {};
  const out: Partial<Record<AIProviderName, AIPricing>> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isAIProviderName(key) || !raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    out[key] = {
      inputPerMTok: Number(p.inputPerMTok) || 0,
      outputPerMTok: Number(p.outputPerMTok) || 0
    };
  }
  return out;
}

/**
 * Normalise a stored blob into a complete AiSettings.
 *
 * Pure, and exported, so the merge and every coercion can be tested without a
 * database — the shape is validated here rather than by the column, so this
 * function IS the schema and deserves the same scrutiny as one.
 *
 * Unknown keys are dropped and bad types fall back to the default rather than
 * throwing: a settings row that someone hand-edited badly must not take the
 * whole feature down, and an unparseable provider name defaulting to the safe
 * value is better than a 500 on every lead.
 */
export function normalizeAiSettings(stored: unknown): AiSettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const d = AI_SETTINGS_DEFAULTS;

  return {
    enabled: asBool(s.enabled, d.enabled),
    enabledDepartmentIds: Array.isArray(s.enabledDepartmentIds)
      ? asStringArray(s.enabledDepartmentIds)
      : d.enabledDepartmentIds,
    allDepartments: asBool(s.allDepartments, d.allDepartments),
    provider: isAIProviderName(s.provider) ? s.provider : d.provider,
    model: typeof s.model === 'string' ? s.model : d.model,
    pricing: s.pricing === undefined ? d.pricing : asPricing(s.pricing),
    knowledgeTokenBudget: asPositiveInt(s.knowledgeTokenBudget, d.knowledgeTokenBudget),
    maxOutputTokens: asPositiveInt(s.maxOutputTokens, d.maxOutputTokens),
    timeoutMs: asPositiveInt(s.timeoutMs, d.timeoutMs),
    storeRawPrompts: asBool(s.storeRawPrompts, d.storeRawPrompts),
    retentionDays: asPositiveInt(s.retentionDays, d.retentionDays),
    // Both approval lists filter to KNOWN provider names. A typo in either
    // one must not become an approval for a provider that does not exist —
    // or, worse, read as a wildcard to some future `includes` check.
    realLeadDataApprovedProviders: Array.isArray(s.realLeadDataApprovedProviders)
      ? asProviderList(s.realLeadDataApprovedProviders)
      : d.realLeadDataApprovedProviders,
    publicChatApprovedProviders: Array.isArray(s.publicChatApprovedProviders)
      ? asProviderList(s.publicChatApprovedProviders)
      : d.publicChatApprovedProviders,
    internalChatApprovedProviders: Array.isArray(s.internalChatApprovedProviders)
      ? asProviderList(s.internalChatApprovedProviders)
      : d.internalChatApprovedProviders,
    chat: normalizeChatSettings(s.chat),
    evalPaidProvidersEnabled: asBool(s.evalPaidProvidersEnabled, d.evalPaidProvidersEnabled),
    usdToInrRate: asPositiveNumber(s.usdToInrRate, d.usdToInrRate)
  };
}

/**
 * This organisation's app_config row, or null before one exists. AI Settings
 * are per organisation: an unscoped findOne() returned the oldest row
 * (NANTA's), so every other organisation silently ran on NANTA's AI switch,
 * provider and rates.
 */
async function configRow() {
  const orgId = await configOrgId();
  return db.AppConfig.findOne({ where: { organization_id: orgId } as never, order: [['createdAt', 'ASC']] });
}

export async function getAiSettings(): Promise<AiSettings> {
  const row = await configRow();
  // No row at all is a brand-new install: the defaults are correct, and in
  // particular `enabled: false` means nothing runs until somebody says so.
  if (!row) return normalizeAiSettings({});
  return normalizeAiSettings(row.get('aiSettings'));
}

/**
 * Patch the slice. Returns the settings as they now stand.
 *
 * Read-modify-write on purpose: the admin screen sends only the fields it
 * changed, and replacing the whole object from a partial form would silently
 * reset everything the form does not render — which is how an approved
 * provider list gets emptied by somebody editing the retention window.
 */
export async function updateAiSettings(patch: Partial<AiSettings>): Promise<AiSettings> {
  const row = await configRow();
  if (!row) throw new Error('app_config has no row to patch');

  const current = normalizeAiSettings(row.get('aiSettings'));
  const merged = normalizeAiSettings({ ...current, ...patch });
  await row.update({ aiSettings: merged } as never);
  return merged;
}
