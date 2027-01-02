import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { listAddOnsForSeed } from './moduleSeedPrices';
import { getGstSettings, saveGstSettings } from './billing';
import { getPricingRules, savePricingRules } from './pricing';
import { syncYearlyPrices } from './planStore';
import { loadScreenLayout } from './orgScreens';
import { recordPriceChange } from './subscriptionStore';
import { formatRupees } from './subscriptionPricing';
import {
  buildModuleCatalog,
  DEFAULT_MODULE_PRICING,
  MODULE_PRICING_KEY,
  ModulePricingError,
  parseModulePricingSettings,
  parsePercent,
  parsePrice,
  startingModulePrices,
  type ModulePriceRow,
  type ModulePricingCatalog,
  type ModulePricingSettings
} from './modulePricing';

// Database side of lib/platform/modulePricing.ts: module prices
// (platform_module_prices) joined with the live sidebar modules, and the
// user / storage / Administration settings. The yearly discount and the GST
// rate are the ones invoices already use (billing rules, GST settings).
// Server only; control plane.

async function select<T>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction }))) as T[];
}

interface PriceRecord {
  module_key: string;
  price_monthly: string;
  status: ModulePriceRow['status'];
  created_at: string;
  updated_at: string;
  updated_by: string;
}

async function readPrices(): Promise<Map<string, ModulePriceRow>> {
  const rows = await select<PriceRecord>('SELECT * FROM platform_module_prices');
  return new Map(
    rows.map((r) => [r.module_key, { price: Number(r.price_monthly), status: r.status, createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(), updatedBy: r.updated_by }])
  );
}

const UPSERT_PRICE = `INSERT INTO platform_module_prices (module_key, price_monthly, status, updated_by)
  VALUES (:key, :price, :status, :by)`;

async function readSettings(): Promise<ModulePricingSettings> {
  const [row] = await select<{ value: unknown }>('SELECT value FROM platform_settings WHERE key = :key', { key: MODULE_PRICING_KEY });
  if (!row) return { ...DEFAULT_MODULE_PRICING };
  return parseModulePricingSettings(row.value);
}

/**
 * The live modules with today's prices and settings. Throws when they can't be
 * read: a price must never be worked out from defaults by accident.
 */
export async function loadModulePricing(): Promise<ModulePricingCatalog> {
  const [{ sections, descriptions }, settings, { rules }, gst] = await Promise.all([loadScreenLayout(null), readSettings(), getPricingRules(), getGstSettings()]);
  let prices = await readPrices();
  if (!prices.size) {
    // First use: start from what the commercial modules sell for today.
    for (const [key, price] of startingModulePrices(sections, await listAddOnsForSeed())) {
      await select(`${UPSERT_PRICE} ON CONFLICT (module_key) DO NOTHING RETURNING module_key`, { key, price, status: 'active', by: 'Starting price' });
    }
    prices = await readPrices();
  }
  return buildModuleCatalog(sections, prices, { settings, yearlyDiscountPct: rules.annualDiscountPct, gstRate: gst.defaultRate }, descriptions);
}

/** null when pricing can't be shown (e.g. the database is not ready); pages then ask the visitor to contact us. */
export async function loadModulePricingOrNull(): Promise<ModulePricingCatalog | null> {
  try {
    return await loadModulePricing();
  } catch (error) {
    console.error('[module-pricing] not available:', error instanceof Error ? error.message : error);
    return null;
  }
}

/** Saves the price and on/off state of the given modules. Returns what really changed, by module name. */
export async function saveModulePrices(raw: unknown, by: string): Promise<{ before: Record<string, string>; after: Record<string, string> }> {
  const catalog = await loadModulePricing();
  const byKey = new Map(catalog.modules.map((m) => [m.key, m]));
  const changes: { key: string; price: number; status: 'active' | 'inactive' }[] = [];
  const before: Record<string, string> = {};
  const after: Record<string, string> = {};
  const say = (price: number | null, status: string) => `${price === null ? 'No price' : formatRupees(price)}${status === 'inactive' ? ' (inactive)' : ''}`;
  for (const item of (Array.isArray(raw) ? raw : []).slice(0, 1000)) {
    const { key, price: rawPrice, status } = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const m = byKey.get(String(key));
    if (!m) throw new ModulePricingError('A module in the list no longer exists. Refresh the page.');
    if (m.included) throw new ModulePricingError(`${m.name} is part of every organization and can’t be priced.`);
    if (status !== 'active' && status !== 'inactive') throw new ModulePricingError(`${m.name}: choose Active or Inactive.`);
    const price = parsePrice(rawPrice, m.name);
    if (m.price === price && m.status === status) continue;
    changes.push({ key: m.key, price, status });
    before[m.name] = say(m.price, m.status);
    after[m.name] = say(price, status);
  }
  if (!changes.length) return { before, after };
  await runUnscoped(() =>
    sequelize.transaction(async (t) => {
      for (const c of changes) {
        await select(
          `${UPSERT_PRICE} ON CONFLICT (module_key) DO UPDATE
             SET price_monthly = EXCLUDED.price_monthly, status = EXCLUDED.status, updated_at = NOW(), updated_by = EXCLUDED.updated_by
           RETURNING module_key`,
          { ...c, by: by.slice(0, 255) },
          t
        );
      }
    })
  );
  await recordPriceChange('module_price', 'modules', before, after, by);
  return { before, after };
}

/** Saves any of the settings, the yearly discount and the GST rate; a part that is missing stays as it is. */
export async function savePricingConfig(raw: unknown, by: string): Promise<{ before: Record<string, unknown>; after: Record<string, unknown> }> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as { settings?: unknown; yearlyDiscountPct?: unknown; gstRate?: unknown };
  const [current, { rules }, gst] = await Promise.all([readSettings(), getPricingRules(), getGstSettings()]);
  // Everything is checked before anything is saved.
  const settings = src.settings === undefined ? current : parseModulePricingSettings(src.settings, current);
  const yearly = src.yearlyDiscountPct === undefined ? rules.annualDiscountPct : parsePercent(src.yearlyDiscountPct, 'Yearly discount', 90);
  const gstRate = src.gstRate === undefined ? gst.defaultRate : parsePercent(src.gstRate, 'GST', 28);

  if (JSON.stringify(settings) !== JSON.stringify(current)) {
    await select(
      `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES (:key, CAST(:value AS jsonb), NOW(), :by)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by RETURNING key`,
      { key: MODULE_PRICING_KEY, value: JSON.stringify(settings), by: by.slice(0, 255) }
    );
  }
  if (yearly !== rules.annualDiscountPct) {
    await savePricingRules({ ...rules, annualDiscountPct: yearly }, by);
    await syncYearlyPrices(yearly);
  }
  if (gstRate !== gst.defaultRate) {
    const { updatedAt: _at, updatedBy: _by, ...seller } = gst;
    await saveGstSettings({ ...seller, defaultRate: gstRate }, by);
  }
  const before = { ...current, yearlyDiscountPct: rules.annualDiscountPct, gstRate: gst.defaultRate };
  const after = { ...settings, yearlyDiscountPct: yearly, gstRate };
  if (JSON.stringify(before) !== JSON.stringify(after)) await recordPriceChange('module_pricing', 'settings', before, after, by);
  return { before, after };
}
