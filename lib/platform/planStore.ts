import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { invalidateOrgStatus } from '../tenant/orgStatus';
import { ALL_MODULES, PLANS, TRIAL_DAYS, type ModuleKey } from '../plans';
import { invalidateEntitlements } from './entitlementCache';
import { quotePrice, type OrgAddOn, type OrgCustomPlan, type PricingModel } from './pricingShared';
import { yearlyListPrice } from './subscriptionPricing';

// Plans & pricing as data (platform_plans, migration 20261207130000). The
// first read seeds the table from lib/plans.ts (the marketing definitions),
// after which the Platform edits it. Server only.

export const PLAN_LIMIT_KEYS = ['users', 'partners', 'departments', 'storageGb', 'emailsPerMonth', 'aiRunsPerMonth', 'quotationsPerMonth'] as const;
export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number];
export const PLAN_LIMIT_LABEL: Record<PlanLimitKey, string> = {
  users: 'Employees',
  partners: 'Partners',
  departments: 'Departments',
  storageGb: 'File storage (GB)',
  emailsPerMonth: 'Emails / month',
  aiRunsPerMonth: 'AI runs / month',
  quotationsPerMonth: 'Quotations / month'
};

export interface PlatformPlan {
  id: string;
  name: string;
  tagline: string;
  price_monthly: number | null;
  price_yearly: number | null;
  currency: string;
  included_users: number | null;
  extra_user_price: number | null;
  modules: ModuleKey[];
  /** null / missing = unlimited. */
  limits: Partial<Record<PlanLimitKey, number | null>>;
  trial_days: number;
  is_public: boolean;
  is_active: boolean;
  sort: number;
  updated_at: string;
  /** Archived plans stay readable (organizations may still be on them) but cannot be picked. */
  archived_at: string | null;
}

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

function normalize(row: PlatformPlan): PlatformPlan {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return { ...row, price_monthly: num(row.price_monthly), price_yearly: num(row.price_yearly), extra_user_price: num(row.extra_user_price) };
}

async function seedIfEmpty(): Promise<void> {
  const [{ n }] = await select<{ n: number }>('SELECT COUNT(*)::int AS n FROM platform_plans');
  if (n > 0) return;
  for (const [i, p] of PLANS.entries()) {
    await runUnscoped(() =>
      sequelize.query(
        `INSERT INTO platform_plans (id, name, tagline, price_monthly, price_yearly, included_users, extra_user_price, modules, limits, trial_days, is_public, sort)
         VALUES (:id, :name, :tagline, :pm, :py, :iu, :eu, CAST(:modules AS jsonb), CAST(:limits AS jsonb), :trial, true, :sort)
         ON CONFLICT (id) DO NOTHING`,
        {
          replacements: {
            id: p.id, name: p.name, tagline: p.tagline, pm: p.monthlyPrice, py: p.yearlyPrice, iu: p.includedUsers, eu: p.extraUserPrice,
            modules: JSON.stringify(p.modules),
            limits: JSON.stringify({ users: p.includedUsers, departments: p.maxDepartments, storageGb: p.storageGb }),
            trial: TRIAL_DAYS, sort: i
          }
        }
      )
    );
  }
}

export async function listPlatformPlans(): Promise<PlatformPlan[]> {
  await seedIfEmpty();
  return (await select<PlatformPlan>('SELECT * FROM platform_plans ORDER BY sort, name')).map(normalize);
}

export async function getPlatformPlan(id: string): Promise<PlatformPlan | null> {
  await seedIfEmpty();
  const rows = await select<PlatformPlan>('SELECT * FROM platform_plans WHERE id = :id', { id });
  return rows[0] ? normalize(rows[0]) : null;
}

export class PlanInputError extends Error {}

export interface PlanInput {
  id: string;
  name: string;
  tagline: string;
  priceMonthly: number | null;
  priceYearly: number | null;
  includedUsers: number | null;
  extraUserPrice: number | null;
  modules: ModuleKey[];
  limits: Partial<Record<PlanLimitKey, number | null>>;
  trialDays: number;
  isPublic: boolean;
  isActive: boolean;
  sort: number;
}

/**
 * Pure validation of the plan editor's payload. `knownModules`: the Module
 * Master's keys (lib/platform/entitlementStore.ts listModules), so a module
 * created in the Platform can be put in a plan; defaults to the built-in
 * catalogue for callers that have not loaded it.
 */
export function parsePlanInput(raw: Record<string, unknown>, isNew: boolean, knownModules?: ReadonlySet<string>): PlanInput {
  const s = (k: string, max: number) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const money = (k: string): number | null => {
    const v = raw[k];
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new PlanInputError(`${k} must be a positive number or empty.`);
    return Math.round(n * 100) / 100;
  };
  const count = (v: unknown): number | null => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new PlanInputError('Limits must be whole numbers (empty = unlimited).');
    return n;
  };
  const id = s('id', 40).toLowerCase();
  if (isNew && !/^[a-z][a-z0-9-]{1,39}$/.test(id)) throw new PlanInputError('Plan id: lowercase letters, digits, hyphens (e.g. "pro").');
  const name = s('name', 80);
  if (!name) throw new PlanInputError('Plan name is required.');
  const known: ReadonlySet<string> = knownModules ?? new Set(ALL_MODULES.map((m) => m.key));
  // Typed as ModuleKey for the pricing helpers, which skip keys they have no cost for.
  const modules = (Array.isArray(raw.modules) ? raw.modules : []).filter((m): m is ModuleKey => typeof m === 'string' && known.has(m));
  const rawLimits = (raw.limits && typeof raw.limits === 'object' ? raw.limits : {}) as Record<string, unknown>;
  const limits: PlanInput['limits'] = {};
  for (const key of PLAN_LIMIT_KEYS) limits[key] = count(rawLimits[key]);
  const trialDays = Number(raw.trialDays ?? TRIAL_DAYS);
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365) throw new PlanInputError('Trial days: 0–365.');
  return {
    id,
    name,
    tagline: s('tagline', 300),
    priceMonthly: money('priceMonthly'),
    priceYearly: money('priceYearly'),
    includedUsers: count(raw.includedUsers),
    extraUserPrice: money('extraUserPrice'),
    modules: [...new Set(modules)],
    limits,
    trialDays,
    isPublic: raw.isPublic !== false,
    isActive: raw.isActive !== false,
    sort: Number.isInteger(Number(raw.sort)) ? Number(raw.sort) : 0
  };
}

export async function savePlatformPlan(input: PlanInput, isNew: boolean): Promise<void> {
  await seedIfEmpty();
  const replacements = {
    id: input.id, name: input.name, tagline: input.tagline, pm: input.priceMonthly, py: input.priceYearly,
    iu: input.includedUsers, eu: input.extraUserPrice, modules: JSON.stringify(input.modules), limits: JSON.stringify(input.limits),
    trial: input.trialDays, pub: input.isPublic, act: input.isActive, sort: input.sort
  };
  if (isNew) {
    const existing = await select('SELECT id FROM platform_plans WHERE id = :id', { id: input.id });
    if (existing.length) throw new PlanInputError(`A plan with id "${input.id}" already exists.`);
    await runUnscoped(() =>
      sequelize.query(
        `INSERT INTO platform_plans (id, name, tagline, price_monthly, price_yearly, included_users, extra_user_price, modules, limits, trial_days, is_public, is_active, sort)
         VALUES (:id, :name, :tagline, :pm, :py, :iu, :eu, CAST(:modules AS jsonb), CAST(:limits AS jsonb), :trial, :pub, :act, :sort)`,
        { replacements }
      )
    );
  } else {
    await runUnscoped(() =>
      sequelize.query(
        `UPDATE platform_plans SET name = :name, tagline = :tagline, price_monthly = :pm, price_yearly = :py, included_users = :iu,
           extra_user_price = :eu, modules = CAST(:modules AS jsonb), limits = CAST(:limits AS jsonb), trial_days = :trial,
           is_public = :pub, is_active = :act, sort = :sort, updated_at = NOW()
         WHERE id = :id`,
        { replacements }
      )
    );
  }
  // Every organization on this plan may have gained or lost modules.
  invalidateEntitlements();
}

/**
 * A copy of a plan under a new id — same prices, modules and limits — created
 * retired (not offered to new organizations, hidden from the pricing page)
 * so it can be adjusted before anyone sees it.
 */
export async function duplicatePlatformPlan(sourceId: string, newId: string, newName: string): Promise<void> {
  const source = await getPlatformPlan(sourceId);
  if (!source) throw new PlanInputError('Plan to copy not found.');
  const id = newId.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(id)) throw new PlanInputError('Plan id: lowercase letters, digits, hyphens (e.g. "pro").');
  const name = newName.trim().slice(0, 80);
  if (!name) throw new PlanInputError('Plan name is required.');
  if ((await select('SELECT id FROM platform_plans WHERE id = :id', { id })).length) throw new PlanInputError(`A plan with id "${id}" already exists.`);
  await runUnscoped(() =>
    sequelize.query(
      `INSERT INTO platform_plans (id, name, tagline, price_monthly, price_yearly, currency, included_users, extra_user_price, modules, limits, trial_days, is_public, is_active, sort)
       SELECT :id, :name, tagline, price_monthly, price_yearly, currency, included_users, extra_user_price, modules, limits, trial_days, false, false, sort + 1
         FROM platform_plans WHERE id = :sourceId`,
      { replacements: { id, name, sourceId } }
    )
  );
}

/**
 * Archives a plan (or restores it). Archiving also retires it and hides it
 * from the pricing page; organizations already on it keep it and its modules.
 * Restoring only clears the archive mark — offering it again is a separate,
 * deliberate edit.
 */
export async function setPlatformPlanArchived(id: string, archived: boolean): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      archived
        ? 'UPDATE platform_plans SET archived_at = NOW(), is_active = false, is_public = false, updated_at = NOW() WHERE id = :id'
        : 'UPDATE platform_plans SET archived_at = NULL, updated_at = NOW() WHERE id = :id',
      { replacements: { id } }
    )
  );
}

/** Organizations on each plan (organizations.profile.plan), for the plans list. */
export async function countOrganizationsByPlan(): Promise<Record<string, number>> {
  const rows = await select<{ plan: string | null; n: number }>(
    "SELECT profile->>'plan' AS plan, COUNT(*)::int AS n FROM organizations WHERE status <> 'deleted' GROUP BY 1"
  );
  return Object.fromEntries(rows.filter((r) => r.plan).map((r) => [r.plan as string, r.n]));
}

/** Moves an organization to a plan (and optionally restarts/extends its trial). */
export async function setOrganizationPlan(orgId: string, planId: string, trialDays: number | null): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      `UPDATE organizations
          SET profile = jsonb_set(COALESCE(profile, '{}'::jsonb), '{plan}', to_jsonb(CAST(:planId AS text)), true),
              trial_ends_at = CASE WHEN :trialDays IS NULL THEN trial_ends_at ELSE NOW() + (CAST(:trialDays AS int) || ' days')::interval END,
              status = CASE WHEN :trialDays IS NULL THEN status WHEN CAST(:trialDays AS int) > 0 AND status IN ('active','trial') THEN 'trial' ELSE status END,
              updated_at = NOW()
        WHERE id = :orgId`,
      { replacements: { orgId, planId, trialDays } }
    )
  );
  invalidateEntitlements(orgId);
  invalidateOrgStatus(orgId);
}

/** Saves an organization's custom plan (null clears it) and add-on features in its profile. */
export async function setOrganizationBilling(orgId: string, billing: { custom: OrgCustomPlan | null; addOns: OrgAddOn[] }): Promise<void> {
  const patch: Record<string, unknown> = { addOns: billing.addOns };
  if (billing.custom) patch.custom = billing.custom;
  await runUnscoped(() =>
    sequelize.query(
      `UPDATE organizations
          SET profile = (COALESCE(profile, '{}'::jsonb) - 'custom' - 'addOns') || CAST(:patch AS jsonb),
              updated_at = NOW()
        WHERE id = :orgId`,
      { replacements: { orgId, patch: JSON.stringify(patch) } }
    )
  );
  invalidateEntitlements(orgId);
}

/**
 * Keeps every plan's yearly list price = 12 months less the annual discount
 * (Billing rules). Run after a plan is saved and when the discount changes.
 */
export async function syncYearlyPrices(annualDiscountPct: number): Promise<void> {
  const plans = await select<{ id: string; price_monthly: string | null }>('SELECT id, price_monthly FROM platform_plans');
  for (const p of plans) {
    const yearly = yearlyListPrice(p.price_monthly === null ? null : Number(p.price_monthly), annualDiscountPct);
    await runUnscoped(() => sequelize.query('UPDATE platform_plans SET price_yearly = :py WHERE id = :id AND price_yearly IS DISTINCT FROM :py', { replacements: { id: p.id, py: yearly } }));
  }
}

export interface PlanPriceChange {
  id: string;
  name: string;
  before: { monthly: number | null; yearly: number | null; extraEmployee: number | null };
  after: { monthly: number; yearly: number; extraEmployee: number; maxCost: number };
}

/**
 * Sets every plan's prices to its max cost + margin (pricing model): monthly,
 * yearly and per extra employee. Plans with unlimited employees are quoted
 * per customer and left as they are.
 */
export async function applyCostPricesToPlans(model: PricingModel): Promise<PlanPriceChange[]> {
  const plans = await listPlatformPlans();
  const changes: PlanPriceChange[] = [];
  for (const p of plans) {
    if (p.included_users === null) continue;
    const q = quotePrice(model, { employees: p.included_users, modules: p.modules, storageGb: p.limits.storageGb });
    await runUnscoped(() =>
      sequelize.query(
        'UPDATE platform_plans SET price_monthly = :pm, price_yearly = :py, extra_user_price = :eu, updated_at = NOW() WHERE id = :id',
        { replacements: { id: p.id, pm: q.priceMonthly, py: q.priceYearly, eu: q.extraEmployeePrice } }
      )
    );
    changes.push({
      id: p.id,
      name: p.name,
      before: { monthly: p.price_monthly, yearly: p.price_yearly, extraEmployee: p.extra_user_price },
      after: { monthly: q.priceMonthly, yearly: q.priceYearly, extraEmployee: q.extraEmployeePrice, maxCost: q.maxCost }
    });
  }
  return changes;
}
