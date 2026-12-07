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
 * PLACEHOLDER defaults — edit them in /platform/costs ("Cost rates") once the
 * real bills are known. Derived from list prices at the time of writing:
 *   db      ≈ USD 0.115 / GB-month (RDS gp3 storage) × 85
 *   storage ≈ USD 0.023 / GB-month (S3 standard) × 85
 *   email   ≈ USD 0.10 / 1,000 (SES) × 85
 *   server  a mid-size VPS; db plan 0 (Postgres on the same server).
 */
export const DEFAULT_COST_RATES: CostRates = {
  dbInrPerGbMonth: 10,
  storageInrPerGbMonth: 2,
  emailInrPer1000: 8.5,
  usdToInr: 85,
  serverMonthlyInr: 2500,
  dbPlanMonthlyInr: 0
};

export const COST_RATE_FIELDS: { key: keyof CostRates; label: string; hint: string }[] = [
  { key: 'dbInrPerGbMonth', label: 'Database, ₹ per GB-month', hint: 'Multiplied by each organization’s row bytes.' },
  { key: 'storageInrPerGbMonth', label: 'File storage, ₹ per GB-month', hint: 'Multiplied by each organization’s uploaded file bytes.' },
  { key: 'emailInrPer1000', label: 'Email, ₹ per 1,000 sent', hint: 'Counted per recipient from the email usage counter.' },
  { key: 'usdToInr', label: 'USD → INR rate (AI)', hint: 'AI spend is recorded in USD per call.' },
  { key: 'serverMonthlyInr', label: 'Server / hosting bill, ₹ per month', hint: 'Split by share of activity (records created + logins).' },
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

export interface CostRatesRecord {
  rates: CostRates;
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
    return { rates: mergeCostRates(row?.value), updatedAt: row?.updated_at ?? null, updatedBy: row?.updated_by ?? null };
  } catch (error) {
    // Table not migrated yet: the defaults still make the report usable.
    console.warn('[platform] cost rates unavailable, using defaults', error instanceof Error ? error.message : error);
    return { rates: { ...DEFAULT_COST_RATES }, updatedAt: null, updatedBy: null };
  }
}

export async function saveCostRates(rates: CostRates, updatedBy: string): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      `INSERT INTO platform_settings (key, value, updated_at, updated_by)
       VALUES (:key, CAST(:value AS jsonb), NOW(), :updatedBy)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
      { replacements: { key: COST_RATES_KEY, value: JSON.stringify(rates), updatedBy: updatedBy.slice(0, 255) } }
    )
  );
}
