import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';

// Platform-wide settings (global table platform_settings, migration
// 20261207120000). One row per key, value jsonb. Today it holds only the cost
// rates the cost report (lib/platform/costs.ts) multiplies usage by. Server
// only for the read/write half; the defaults and validation are pure.

export const COST_RATES_KEY = 'cost_rates';

export interface CostRates {
  /** INR per GB-month of database rows (managed Postgres storage). */
  dbInrPerGbMonth: number;
  /** INR per GB-month of uploaded files (file_objects or S3). */
  storageInrPerGbMonth: number;
  /** INR per 1,000 emails sent (SES). */
  emailInrPer1000: number;
  /** USD → INR conversion for AI spend (ai_runs.cost_usd). */
  usdToInr: number;
  /** Monthly server / hosting bill, INR — allocated by share of activity. */
  serverMonthlyInr: number;
  /** Monthly fixed database plan bill, INR — allocated by share of DB bytes. */
  dbPlanMonthlyInr: number;
}

/**
 * Every rate is kept as a range — a MIN and a MAX — because the real bills
 * vary (yearly vs monthly hosting price, exchange rate, S3 / SES tiers). The
 * cost report is worked out once with each, so every organization shows a
 * minimum and a maximum cost.
 *
 * PLACEHOLDER defaults for our set-up — edit them in /platform/costs ("Cost
 * rates") once the real bills are known:
 *   server   our own VPS running the app AND Postgres: ~₹1,000–1,500 a month
 *   db       0 per GB, and no db plan — the database is on that same server,
 *            so it is already in the server bill
 *   storage  S3 standard ≈ USD 0.023 / GB-month
 *   email    SES ≈ USD 0.10 / 1,000
 *   AI       Groq, recorded in USD per call; converted at the USD → INR rate
 *
 * DEFAULT_COST_RATES is the MAX (and what older code reading a single set gets).
 */
export const DEFAULT_COST_RATES: CostRates = {
  // Our own server's disk: ~₹1,000–1,500 a month buys ~100 GB of SSD, so a GB
  // of database space costs about ₹10–15 a month.
  dbInrPerGbMonth: 15,
  storageInrPerGbMonth: 2.5,
  emailInrPer1000: 9,
  usdToInr: 88,
  serverMonthlyInr: 1500,
  dbPlanMonthlyInr: 0
};

export const DEFAULT_MIN_COST_RATES: CostRates = {
  dbInrPerGbMonth: 10,
  storageInrPerGbMonth: 2,
  emailInrPer1000: 8.5,
  usdToInr: 84,
  serverMonthlyInr: 1000,
  dbPlanMonthlyInr: 0
};

export const COST_RATE_FIELDS: { key: keyof CostRates; label: string; hint: string }[] = [
  { key: 'dbInrPerGbMonth', label: 'Database, ₹ per GB-month', hint: 'The cost of 1 GB of disk on our own server for a month (server price ÷ disk size), multiplied by the space each organization’s data takes.' },
  { key: 'storageInrPerGbMonth', label: 'File storage, ₹ per GB-month', hint: 'Multiplied by each organization’s uploaded file bytes.' },
  { key: 'emailInrPer1000', label: 'Email, ₹ per 1,000 sent', hint: 'Counted per recipient from the email usage counter.' },
  { key: 'usdToInr', label: 'USD → INR rate (AI)', hint: 'AI spend is recorded in USD per call.' },
  { key: 'serverMonthlyInr', label: 'Server / hosting bill, ₹ per month', hint: 'The whole server bill (app + database). Split by share of activity (records created + logins).' },
  { key: 'dbPlanMonthlyInr', label: 'Fixed database plan, ₹ per month', hint: 'Split by share of database bytes. 0 if none.' }
];

const MAX_RATE = 100_000_000;

export type CostRatesValidation = { ok: true; rates: CostRates } | { ok: false; errors: Record<string, string> };

/** Every field present, a finite number, 0 ≤ n ≤ 100,000,000. Numeric strings accepted. Pure. */
export function validateCostRates(input: unknown): CostRatesValidation {
  const errors: Record<string, string> = {};
  const source = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!source) return { ok: false, errors: { _: 'Send the rates as an object.' } };
  const rates = { ...DEFAULT_COST_RATES };
  for (const { key, label } of COST_RATE_FIELDS) {
    const raw = source[key];
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isFinite(value)) errors[key] = `${label} must be a number.`;
    else if (value < 0) errors[key] = `${label} cannot be negative.`;
    else if (value > MAX_RATE) errors[key] = `${label} is too large.`;
    else rates[key] = value;
  }
  if (rates.usdToInr === 0 && !errors.usdToInr) errors.usdToInr = 'USD → INR rate must be more than 0.';
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, rates };
}

/** Stored value merged over the defaults; anything invalid falls back to its default. Pure. */
export function mergeCostRates(stored: unknown): CostRates {
  const rates = { ...DEFAULT_COST_RATES };
  if (!stored || typeof stored !== 'object') return rates;
  for (const { key } of COST_RATE_FIELDS) {
    const v = (stored as Record<string, unknown>)[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_RATE) rates[key] = v;
  }
  return rates;
}

/**
 * The min half of what is stored (`value.min`). Rates saved before ranges
 * existed have no `min`: they are then both the min and the max, so a saved
 * real bill is never undercut by a placeholder minimum. Pure.
 */
export function mergeMinCostRates(stored: unknown, max: CostRates): CostRates {
  const s = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : null;
  if (!s) return { ...DEFAULT_MIN_COST_RATES };
  if (!s.min || typeof s.min !== 'object') return { ...max };
  const min = { ...DEFAULT_MIN_COST_RATES };
  for (const { key } of COST_RATE_FIELDS) {
    const v = (s.min as Record<string, unknown>)[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_RATE) min[key] = v;
  }
  return min;
}

/** Validates a min and a max set, and that no min is above its max. Pure. */
export function validateCostRateRange(input: unknown): { ok: true; min: CostRates; max: CostRates } | { ok: false; errors: Record<string, string> } {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!source) return { ok: false, errors: { _: 'Send the rates as { min, max }.' } };
  const min = validateCostRates(source.min);
  const max = validateCostRates(source.max);
  const errors: Record<string, string> = {};
  if (!min.ok) for (const [k, v] of Object.entries(min.errors)) errors[`min.${k}`] = `Min: ${v}`;
  if (!max.ok) for (const [k, v] of Object.entries(max.errors)) errors[`max.${k}`] = `Max: ${v}`;
  if (min.ok && max.ok) {
    for (const { key, label } of COST_RATE_FIELDS) {
      if (min.rates[key] > max.rates[key]) errors[`min.${key}`] = `${label}: the min can't be more than the max.`;
    }
  }
  if (Object.keys(errors).length || !min.ok || !max.ok) return { ok: false, errors };
  return { ok: true, min: min.rates, max: max.rates };
}

export interface CostRatesRecord {
  /** The MAX rates (kept as `rates` for code that reads a single set). */
  rates: CostRates;
  minRates: CostRates;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function getCostRates(): Promise<CostRatesRecord> {
  try {
    const rows = (await runUnscoped(() =>
      sequelize.query('SELECT value, updated_at, updated_by FROM platform_settings WHERE key = :key', {
        replacements: { key: COST_RATES_KEY },
        type: 'SELECT'
      })
    )) as { value: unknown; updated_at: string | null; updated_by: string | null }[];
    const row = rows[0];
    const rates = mergeCostRates(row?.value);
    return { rates, minRates: mergeMinCostRates(row?.value, rates), updatedAt: row?.updated_at ?? null, updatedBy: row?.updated_by ?? null };
  } catch (error) {
    // Table not migrated yet: the defaults still make the report usable.
    console.warn('[platform] cost rates unavailable, using defaults', error instanceof Error ? error.message : error);
    return { rates: { ...DEFAULT_COST_RATES }, minRates: { ...DEFAULT_MIN_COST_RATES }, updatedAt: null, updatedBy: null };
  }
}

/** Stored as the max rates at the top level (older readers keep working) plus `min`. */
export async function saveCostRates(rates: CostRates, updatedBy: string, minRates: CostRates = rates): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      `INSERT INTO platform_settings (key, value, updated_at, updated_by)
       VALUES (:key, CAST(:value AS jsonb), NOW(), :updatedBy)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
      { replacements: { key: COST_RATES_KEY, value: JSON.stringify({ ...rates, min: minRates }), updatedBy: updatedBy.slice(0, 255) } }
    )
  );
}
