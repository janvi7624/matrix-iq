import { AIPricing, AIProviderName, AIUsage, AiSettings } from './types';

// Cost arithmetic, kept pure and separate so it can be tested without a
// provider — and so there is exactly one place that knows the formula.
//
// Rates come from ai.pricing in appConfigStore and are NEVER hard-coded here.
// A rate baked into source is a rate that goes stale silently and then
// under-reports spend in a report somebody is budgeting against.

/** Postgres NUMERIC arrives as a string via node-postgres. */
export type NumericLike = number | string | null | undefined;

/**
 * Parse a DECIMAL that may have come back from Postgres as a string.
 *
 * The trap this exists for: `'0.600' >= 0.6` is TRUE, because comparing a
 * string with a number coerces — so unparsed values appear to work and the
 * bug only shows up when two of them meet (`>=` goes lexical: `'10' >= '9'`
 * is false) or when `+` concatenates (`'0.5' + 0.25` is '0.50.25', and
 * Number('0.50.25') is NaN, not a plausible wrong number).
 *
 * Returns 0 for anything unparseable rather than NaN, so one bad row cannot
 * turn a whole spend report into NaN.
 */
export function toNumber(value: NumericLike): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string' || !value.trim()) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Sum DECIMALs that may be strings, without ever using `+` on raw values. */
export function sumNumeric(values: NumericLike[]): number {
  return values.reduce<number>((total, value) => total + toNumber(value), 0);
}

const PER_MILLION = 1_000_000;
/** ai_runs.cost_usd is NUMERIC(10,6). */
const COST_DECIMALS = 6;

export function roundCost(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** COST_DECIMALS;
  return Math.round(value * factor) / factor;
}

/**
 * Cost of one call, in USD.
 *
 * Returns 0 when the provider has no configured pricing — deliberately, and
 * worth knowing when reading a spend report: an unpriced provider shows as
 * free rather than blocking the call or inventing a rate. The admin run log
 * is where that gets surfaced, by showing how many runs were costed at zero.
 */
export function costUsd(usage: AIUsage, pricing: AIPricing | undefined): number {
  if (!pricing) return 0;
  const input = (toNumber(usage.promptTokens) / PER_MILLION) * toNumber(pricing.inputPerMTok);
  const output = (toNumber(usage.completionTokens) / PER_MILLION) * toNumber(pricing.outputPerMTok);
  return roundCost(input + output);
}

export function costUsdFor(
  provider: AIProviderName,
  usage: AIUsage,
  settings: Pick<AiSettings, 'pricing'>
): number {
  return costUsd(usage, settings.pricing?.[provider]);
}

/** True when a run could not be costed, so the UI can say so. */
export function isPricingConfigured(provider: AIProviderName, settings: Pick<AiSettings, 'pricing'>): boolean {
  const pricing = settings.pricing?.[provider];
  if (!pricing) return false;
  return toNumber(pricing.inputPerMTok) > 0 || toNumber(pricing.outputPerMTok) > 0;
}

/**
 * The retention stamp for a new ai_runs row.
 *
 * Computed at INSERT from today's policy rather than derived from created_at
 * at purge time, so shortening the window later cannot retroactively destroy
 * history somebody was relying on. `today` is injected because a function
 * that reads the clock cannot be tested across a policy change.
 */
export function retentionUntil(today: Date, retentionDays: number): string {
  const days = Number.isFinite(retentionDays) && retentionDays > 0 ? Math.floor(retentionDays) : 0;
  const stamp = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  stamp.setUTCDate(stamp.getUTCDate() + days);
  return stamp.toISOString().slice(0, 10);
}
