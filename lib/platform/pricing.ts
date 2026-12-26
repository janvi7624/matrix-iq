import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { currentMonth, getCostReport, parseMonth, previousMonths } from './costs';
import { listAddOns, mergeAddOnCatalog, mergePricingModel, moduleAddOnItems, type AddOnCatalog, type AddOnItem, type PricingModel } from './pricingShared';
import { listModules } from './entitlementStore';
import { mergePricingRules, PRICING_RULES_KEY, type PricingRules } from './subscriptionPricing';

// The pricing model (lib/platform/pricingShared.ts) stored in platform_settings,
// and what our measured costs say each part should be. Server only.

export const PRICING_MODEL_KEY = 'pricing_model';
export const ADDON_CATALOG_KEY = 'addon_catalog';

export interface PricingModelRecord {
  model: PricingModel;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function getPricingModel(): Promise<PricingModelRecord> {
  try {
    const rows = (await runUnscoped(() =>
      sequelize.query('SELECT value, updated_at, updated_by FROM platform_settings WHERE key = :key', {
        replacements: { key: PRICING_MODEL_KEY },
        type: 'SELECT'
      })
    )) as { value: unknown; updated_at: string | null; updated_by: string | null }[];
    const row = rows[0];
    return { model: mergePricingModel(row?.value), updatedAt: row?.updated_at ?? null, updatedBy: row?.updated_by ?? null };
  } catch (error) {
    console.warn('[platform] pricing model unavailable, using defaults', error instanceof Error ? error.message : error);
    return { model: mergePricingModel(null), updatedAt: null, updatedBy: null };
  }
}

export async function savePricingModel(model: PricingModel, updatedBy: string): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      `INSERT INTO platform_settings (key, value, updated_at, updated_by)
       VALUES (:key, CAST(:value AS jsonb), NOW(), :updatedBy)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
      { replacements: { key: PRICING_MODEL_KEY, value: JSON.stringify(model), updatedBy: updatedBy.slice(0, 255) } }
    )
  );
}

/** What last month actually cost us at the MAX rates — the basis for the model's numbers. */
export interface MeasuredCostBasis {
  month: string;
  label: string;
  organizations: number;
  employees: number;
  /** Max server + fixed DB plan bill ÷ organizations, ₹ per month. */
  orgBaseInr: number;
  /** Max variable cost (DB space, files, email, AI) ÷ employees, ₹ per month. */
  perEmployeeInr: number;
  /** Max total cost ÷ employees, ₹ per month (everything, for reference). */
  allInPerEmployeeInr: number;
}

/** Measured from the last full month's cost report (organizations not deleted). null if it can't be worked out. */
export async function getMeasuredCostBasis(now = new Date()): Promise<MeasuredCostBasis | null> {
  try {
    const [last] = previousMonths(currentMonth(now), 2);
    const range = parseMonth(last);
    if (!range) return null;
    const report = await getCostReport(range);
    const rows = report.rows.filter((r) => r.status !== 'deleted');
    if (!rows.length) return null;
    const employees = rows.reduce((n, r) => n + r.employees, 0);
    const fixed = report.rates.serverMonthlyInr + report.rates.dbPlanMonthlyInr;
    // The fixed DB plan is shared out inside each row's dbInr; it is counted in `fixed` instead.
    const variable = Math.max(0, rows.reduce((n, r) => n + (r.totalInr - r.serverInr), 0) - report.rates.dbPlanMonthlyInr);
    const total = rows.reduce((n, r) => n + r.totalInr, 0);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      month: range.month,
      label: range.label,
      organizations: rows.length,
      employees,
      orgBaseInr: r2(fixed / rows.length),
      perEmployeeInr: employees ? r2(variable / employees) : 0,
      allInPerEmployeeInr: employees ? r2(total / employees) : 0
    };
  } catch (error) {
    console.warn('[platform] measured cost basis unavailable', error instanceof Error ? error.message : error);
    return null;
  }
}

/* ------------------------------- add-on catalog ------------------------------- */

async function readSetting(key: string): Promise<{ value: unknown; updated_at: string | null; updated_by: string | null } | null> {
  const rows = (await runUnscoped(() =>
    sequelize.query('SELECT value, updated_at, updated_by FROM platform_settings WHERE key = :key', { replacements: { key }, type: 'SELECT' })
  )) as { value: unknown; updated_at: string | null; updated_by: string | null }[];
  return rows[0] ?? null;
}

export async function getAddOnCatalog(): Promise<AddOnCatalog> {
  try {
    return mergeAddOnCatalog((await readSetting(ADDON_CATALOG_KEY))?.value);
  } catch (error) {
    console.warn('[platform] add-on catalog unavailable', error instanceof Error ? error.message : error);
    return mergeAddOnCatalog(null);
  }
}

export async function saveAddOnCatalog(catalog: AddOnCatalog, updatedBy: string): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      `INSERT INTO platform_settings (key, value, updated_at, updated_by)
       VALUES (:key, CAST(:value AS jsonb), NOW(), :updatedBy)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
      { replacements: { key: ADDON_CATALOG_KEY, value: JSON.stringify(catalog), updatedBy: updatedBy.slice(0, 255) } }
    )
  );
}

/**
 * Every add-on with its cost and price: the saved pricing model and catalog,
 * then the Module Master modules sold at their list price
 * (docs/enterprise-saas-audit.md §21). If the Module Master can't be read the
 * list goes without them, and says so in the log: this list only offers and
 * names add-ons. What an organization pays is its own stored price.
 */
export async function getAddOns(): Promise<{ model: PricingModel; catalog: AddOnCatalog; items: AddOnItem[] }> {
  const [{ model }, catalog, modules] = await Promise.all([
    getPricingModel(),
    getAddOnCatalog(),
    listModules().catch((error) => {
      console.warn('[platform] Module Master unavailable; its add-ons are not listed', error instanceof Error ? error.message : error);
      return [];
    })
  ]);
  return { model, catalog, items: [...listAddOns(model, catalog), ...moduleAddOnItems(modules)] };
}

/* ------------------------------- billing rules ------------------------------- */

// Employee multipliers for add-ons and the annual discount
// (lib/platform/subscriptionPricing.ts), edited in Platform → Plans → Billing rules.

export interface PricingRulesRecord {
  rules: PricingRules;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function getPricingRules(): Promise<PricingRulesRecord> {
  try {
    const row = await readSetting(PRICING_RULES_KEY);
    return { rules: mergePricingRules(row?.value), updatedAt: row?.updated_at ?? null, updatedBy: row?.updated_by ?? null };
  } catch (error) {
    console.warn('[platform] billing rules unavailable, using defaults', error instanceof Error ? error.message : error);
    return { rules: mergePricingRules(null), updatedAt: null, updatedBy: null };
  }
}

export async function savePricingRules(rules: PricingRules, updatedBy: string): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      `INSERT INTO platform_settings (key, value, updated_at, updated_by)
       VALUES (:key, CAST(:value AS jsonb), NOW(), :updatedBy)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
      { replacements: { key: PRICING_RULES_KEY, value: JSON.stringify(rules), updatedBy: updatedBy.slice(0, 255) } }
    )
  );
}
