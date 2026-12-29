import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { DEFAULT_MODULE_CATALOG, ModuleInputError, catalogAdditions, duplicateRoutePrefixes, type ModuleDefinition } from '../moduleCatalog';
import { computeEntitlements, type EntitlementOverride, type OverrideInput, type ResolvedModule } from '../entitlementRules';
import { CUSTOM_PLAN_ID, addOnModuleKey, readOrgBilling } from './pricingShared';
import { getPlatformPlan } from './planStore';
import { entitlementCache, invalidateEntitlements } from './entitlementCache';

export { invalidateEntitlements };

// Control-plane side of the module engine (docs/enterprise-saas-audit.md §5.1):
// the Module Master (platform_modules) and per-organization grants and
// restrictions (organization_module_entitlements). Global tables, so every
// query runs inside runUnscoped with the organization passed explicitly.
// Server only.

type Row = Record<string, unknown>;

async function select<T = Row>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

async function exec(sql: string, replacements: Record<string, unknown> = {}): Promise<void> {
  await runUnscoped(() => sequelize.query(sql, { replacements }));
}

declare global {
  /** Signature of the catalog last seeded (CATALOG_SIGNATURE); a change seeds again. */
  var __mxModuleSeeded: string | boolean | undefined;
  var __mxModuleCache: { at: number; modules: ModuleDefinition[] } | undefined;
}

const MODULE_TTL_MS = 60_000;
const ENTITLEMENT_TTL_MS = 30_000;

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function toModule(r: Row): ModuleDefinition {
  return {
    key: String(r.key),
    name: String(r.name),
    description: String(r.description ?? ''),
    category: String(r.category ?? 'General'),
    version: String(r.version ?? '1.0.0'),
    status: r.status as ModuleDefinition['status'],
    tier: r.tier as ModuleDefinition['tier'],
    availability: r.availability as ModuleDefinition['availability'],
    ownerOrganizationId: (r.owner_organization_id as string | null) ?? null,
    priceMonthly: r.price_monthly === null || r.price_monthly === undefined ? null : Number(r.price_monthly),
    dependsOn: asList(r.depends_on),
    navKeys: asList(r.nav_keys),
    routePrefixes: asList(r.route_prefixes),
    sort: Number(r.sort ?? 0)
  };
}

const CATALOG_SIGNATURE = JSON.stringify(DEFAULT_MODULE_CATALOG.map((m) => [m.key, m.navKeys, m.routePrefixes]));

/** TMS → Projects started inside the 'tms' module and now has its own ('tmsProjects'). */
const CATALOG_MOVES: { from: string; navKeys: string[]; routePrefixes: string[] }[] = [
  { from: 'tms', navKeys: ['tms-workspace'], routePrefixes: ['/tms/workspace'] }
];

/**
 * Inserts any default module the table lacks. ON CONFLICT DO NOTHING: a row
 * the Platform has edited is never overwritten by a deploy. Then adds to
 * existing rows the screens and routes the code's catalog gained since
 * (catalogAdditions) — a screen added to the sidebar shows up in the Platform
 * and in its counts without anyone editing the Module Master. Once per process.
 */
async function seedMissingModules(): Promise<void> {
  // Keyed on the catalog itself, not a plain "done" flag: globalThis outlives
  // hot reloads in development, so a module added to the code would otherwise
  // not reach the table until the server restarted (and the Platform would
  // list its screen as "Always included").
  if (globalThis.__mxModuleSeeded === CATALOG_SIGNATURE) return;
  for (const m of DEFAULT_MODULE_CATALOG) {
    await exec(
      `INSERT INTO platform_modules (key, name, description, category, version, status, tier, availability, price_monthly, depends_on, nav_keys, route_prefixes, sort, updated_by)
       VALUES (:key, :name, :description, :category, :version, :status, :tier, :availability, :price, CAST(:dependsOn AS jsonb), CAST(:navKeys AS jsonb), CAST(:routePrefixes AS jsonb), :sort, 'seed')
       ON CONFLICT (key) DO NOTHING`,
      {
        key: m.key, name: m.name, description: m.description, category: m.category, version: m.version, status: m.status, tier: m.tier,
        availability: m.availability, price: m.priceMonthly, dependsOn: JSON.stringify(m.dependsOn), navKeys: JSON.stringify(m.navKeys),
        routePrefixes: JSON.stringify(m.routePrefixes), sort: m.sort
      }
    );
  }
  // Screens moved from one default module to another: drop them from the old
  // row first, or that row would keep claiming them (a key or route is owned
  // by one module only).
  for (const move of CATALOG_MOVES) {
    await exec(
      `UPDATE platform_modules
          SET nav_keys = COALESCE(nav_keys, '[]'::jsonb) - CAST(:navKeys AS text[]),
              route_prefixes = COALESCE(route_prefixes, '[]'::jsonb) - CAST(:routePrefixes AS text[])
        WHERE key = :key AND (nav_keys ?| CAST(:navKeys AS text[]) OR route_prefixes ?| CAST(:routePrefixes AS text[]))`,
      { key: move.from, navKeys: `{${move.navKeys.join(',')}}`, routePrefixes: `{${move.routePrefixes.join(',')}}` }
    );
  }
  const stored = (await select('SELECT key, nav_keys, route_prefixes FROM platform_modules')).map((r) => ({
    key: String(r.key),
    navKeys: asList(r.nav_keys),
    routePrefixes: asList(r.route_prefixes)
  }));
  for (const add of catalogAdditions(DEFAULT_MODULE_CATALOG, stored)) {
    await exec(
      `UPDATE platform_modules
          SET nav_keys = COALESCE(nav_keys, '[]'::jsonb) || CAST(:navKeys AS jsonb),
              route_prefixes = COALESCE(route_prefixes, '[]'::jsonb) || CAST(:routePrefixes AS jsonb)
        WHERE key = :key`,
      { key: add.key, navKeys: JSON.stringify(add.navKeys), routePrefixes: JSON.stringify(add.routePrefixes) }
    );
  }
  globalThis.__mxModuleSeeded = CATALOG_SIGNATURE;
  globalThis.__mxModuleCache = undefined;
}

/** The whole Module Master, every status. Cached briefly; writes below drop the cache. */
export async function listModules(): Promise<ModuleDefinition[]> {
  // Seeding first (a no-op once done for this catalog) so a cached list never hides a newly added module.
  await seedMissingModules();
  const hit = globalThis.__mxModuleCache;
  if (hit && Date.now() - hit.at < MODULE_TTL_MS) return hit.modules;
  const modules = (await select('SELECT * FROM platform_modules ORDER BY sort, name')).map(toModule);
  globalThis.__mxModuleCache = { at: Date.now(), modules };
  return modules;
}

export async function getModule(key: string): Promise<ModuleDefinition | null> {
  return (await listModules()).find((m) => m.key === key) ?? null;
}

function invalidateModules(): void {
  globalThis.__mxModuleCache = undefined;
  entitlementCache.clear();
}

/** Creates or updates a Module Master row. Refuses a route already owned by another module. */
export async function saveModule(def: ModuleDefinition, isNew: boolean, by: string): Promise<void> {
  const others = (await listModules()).filter((m) => m.key !== def.key);
  const clash = duplicateRoutePrefixes([...others, def]);
  if (clash.length) throw new ModuleInputError(`Routes already owned by another module: ${clash.join('; ')}`);
  const navClash = def.navKeys.filter((n) => others.some((o) => o.navKeys.includes(n)));
  if (navClash.length) throw new ModuleInputError(`Navigation keys already owned by another module: ${navClash.join(', ')}`);
  if (def.availability === 'org_specific' && def.ownerOrganizationId) {
    const [org] = await select<{ id: string }>("SELECT id FROM organizations WHERE id = :id AND status <> 'deleted'", { id: def.ownerOrganizationId });
    if (!org) throw new ModuleInputError('Owner organization not found.');
  }
  const replacements = {
    key: def.key, name: def.name, description: def.description, category: def.category, version: def.version, status: def.status,
    tier: def.tier, availability: def.availability, owner: def.ownerOrganizationId, price: def.priceMonthly,
    dependsOn: JSON.stringify(def.dependsOn), navKeys: JSON.stringify(def.navKeys), routePrefixes: JSON.stringify(def.routePrefixes), sort: def.sort, by
  };
  if (isNew) {
    await exec(
      `INSERT INTO platform_modules (key, name, description, category, version, status, tier, availability, owner_organization_id, price_monthly, depends_on, nav_keys, route_prefixes, sort, updated_by)
       VALUES (:key, :name, :description, :category, :version, :status, :tier, :availability, :owner, :price, CAST(:dependsOn AS jsonb), CAST(:navKeys AS jsonb), CAST(:routePrefixes AS jsonb), :sort, :by)`,
      replacements
    );
  } else {
    await exec(
      `UPDATE platform_modules SET name = :name, description = :description, category = :category, version = :version, status = :status,
         tier = :tier, availability = :availability, owner_organization_id = :owner, price_monthly = :price, depends_on = CAST(:dependsOn AS jsonb),
         nav_keys = CAST(:navKeys AS jsonb), route_prefixes = CAST(:routePrefixes AS jsonb), sort = :sort, updated_by = :by, updated_at = NOW()
       WHERE key = :key`,
      replacements
    );
  }
  invalidateModules();
}

/** How many organizations have a live grant or restriction on each module, for the Module Master list. */
export async function countOverridesByModule(): Promise<Record<string, number>> {
  const rows = await select<{ module_key: string; n: number }>(
    `SELECT module_key, COUNT(DISTINCT organization_id)::int AS n FROM organization_module_entitlements
      WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) GROUP BY module_key`
  );
  return Object.fromEntries(rows.map((r) => [r.module_key, r.n]));
}

// ---------- per-organization grants and restrictions ----------

function toOverride(r: Row): EntitlementOverride {
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return {
    id: String(r.id),
    moduleKey: String(r.module_key),
    source: r.source as EntitlementOverride['source'],
    effect: r.effect as EntitlementOverride['effect'],
    startsAt: iso(r.starts_at) as string,
    expiresAt: iso(r.expires_at),
    priceMonthly: r.price_monthly === null || r.price_monthly === undefined ? null : Number(r.price_monthly),
    reason: String(r.reason ?? ''),
    createdBy: String(r.created_by ?? ''),
    createdAt: iso(r.created_at) as string,
    revokedAt: iso(r.revoked_at),
    revokedBy: (r.revoked_by as string | null) ?? null
  };
}

export async function listOrgOverrides(orgId: string): Promise<EntitlementOverride[]> {
  return (
    await select('SELECT * FROM organization_module_entitlements WHERE organization_id = :orgId ORDER BY revoked_at NULLS FIRST, created_at DESC', { orgId })
  ).map(toOverride);
}

export async function addOrgOverride(orgId: string, input: OverrideInput, by: string): Promise<string> {
  const target = await getModule(input.moduleKey);
  if (!target) throw new ModuleInputError('Unknown module.');
  // A custom module built for one organization is refused for any other one
  // here too, not only at resolution time — the mistake is caught on entry.
  if (input.source !== 'restriction' && target.availability === 'org_specific' && target.ownerOrganizationId !== orgId) {
    throw new ModuleInputError(`"${target.name}" was built for another organization and cannot be given to this one.`);
  }
  const [row] = await select<{ id: string }>(
    `INSERT INTO organization_module_entitlements (organization_id, module_key, source, effect, starts_at, expires_at, price_monthly, reason, created_by)
     VALUES (:orgId, :moduleKey, :source, :effect, COALESCE(CAST(:startsAt AS timestamptz), NOW()), CAST(:expiresAt AS timestamptz), :price, :reason, :by)
     RETURNING id`,
    {
      orgId, moduleKey: input.moduleKey, source: input.source, effect: input.source === 'restriction' ? 'deny' : 'grant',
      startsAt: input.startsAt, expiresAt: input.expiresAt, price: input.priceMonthly, reason: input.reason, by
    }
  );
  invalidateEntitlements(orgId);
  return row.id;
}

/** Revokes one grant/restriction of this organization (kept for the audit trail). false when not found or already revoked. */
export async function revokeOrgOverride(orgId: string, id: string, by: string): Promise<EntitlementOverride | null> {
  const rows = await select(
    `UPDATE organization_module_entitlements SET revoked_at = NOW(), revoked_by = :by
      WHERE id = :id AND organization_id = :orgId AND revoked_at IS NULL RETURNING *`,
    { id, orgId, by }
  );
  invalidateEntitlements(orgId);
  return rows[0] ? toOverride(rows[0]) : null;
}

// ---------- resolution ----------

/** The plan's (or custom plan's) modules and the add-on module keys of one organization. */
async function loadOrgPlanModules(orgId: string): Promise<{ planId: string | null; planModules: string[]; addOnModules: string[] }> {
  const [org] = await select<{ profile: unknown }>('SELECT profile FROM organizations WHERE id = :orgId', { orgId });
  if (!org) return { planId: null, planModules: [], addOnModules: [] };
  const profile = (org.profile && typeof org.profile === 'object' ? org.profile : {}) as Record<string, unknown>;
  const planId = typeof profile.plan === 'string' ? profile.plan : null;
  const billing = readOrgBilling(profile);
  let planModules: string[] = [];
  if (planId === CUSTOM_PLAN_ID) planModules = billing.custom?.modules ?? [];
  else if (planId) planModules = (await getPlatformPlan(planId))?.modules ?? [];
  // 'module:<key>' add-ons unlock that Module Master module; non-module add-ons unlock nothing.
  return { planId, planModules, addOnModules: billing.addOns.map((a) => addOnModuleKey(a.key)).filter((k): k is string => k !== null) };
}

/** Every Module Master module with whether this organization has it and why. Cached ~30 s per organization. */
export async function resolveOrgEntitlements(orgId: string, now = new Date()): Promise<Map<string, ResolvedModule>> {
  const hit = entitlementCache.get(orgId);
  if (hit && Date.now() - hit.at < ENTITLEMENT_TTL_MS) return hit.resolved;
  const [catalog, plan, overrides] = await Promise.all([listModules(), loadOrgPlanModules(orgId), listOrgOverrides(orgId)]);
  const resolved = computeEntitlements({ orgId, catalog, planModules: plan.planModules, addOnModules: plan.addOnModules, overrides, now });
  entitlementCache.set(orgId, { at: Date.now(), resolved });
  return resolved;
}

// ---------- releases ----------

export interface ModuleRelease {
  id: string;
  moduleKey: string;
  version: string;
  notes: string;
  customizationId: string | null;
  customizationNumber: string | null;
  releasedBy: string;
  releasedAt: string;
}

/** A release version: 1–20 of letters, digits, '.', '-'. Pure. */
export function isValidReleaseVersion(version: string): boolean {
  return /^[0-9A-Za-z][0-9A-Za-z.-]{0,19}$/.test(version);
}

export async function listModuleReleases(moduleKey: string): Promise<ModuleRelease[]> {
  const rows = await select<Row>(
    `SELECT r.*, c.number AS customization_number FROM platform_module_releases r
     LEFT JOIN customization_requests c ON c.id = r.customization_id
     WHERE r.module_key = :moduleKey ORDER BY r.released_at DESC LIMIT 100`,
    { moduleKey }
  );
  return rows.map((r) => ({
    id: String(r.id),
    moduleKey: String(r.module_key),
    version: String(r.version),
    notes: String(r.notes ?? ''),
    customizationId: (r.customization_id as string | null) ?? null,
    customizationNumber: (r.customization_number as string | null) ?? null,
    releasedBy: String(r.released_by ?? ''),
    releasedAt: String(r.released_at)
  }));
}

/**
 * Records that a reviewed release of a module's code shipped, and makes it
 * the module's current version. A record only: the code itself is deployed
 * with the application, never uploaded here.
 */
export async function recordModuleRelease(input: { moduleKey: string; version: string; notes: string; customizationId: string | null }, by: string): Promise<void> {
  if (!isValidReleaseVersion(input.version)) throw new ModuleInputError('Version: letters, digits, dots and dashes, up to 20.');
  if (!(await getModule(input.moduleKey))) throw new ModuleInputError('Unknown module.');
  const [dup] = await select('SELECT 1 FROM platform_module_releases WHERE module_key = :moduleKey AND version = :version', input);
  if (dup) throw new ModuleInputError(`Version ${input.version} is already recorded.`);
  await exec(
    `INSERT INTO platform_module_releases (module_key, version, notes, customization_id, released_by) VALUES (:moduleKey, :version, :notes, :customizationId, :by)`,
    { ...input, notes: input.notes.slice(0, 4000), by: by.slice(0, 255) }
  );
  await exec('UPDATE platform_modules SET version = :version, updated_by = :by, updated_at = NOW() WHERE key = :moduleKey', { moduleKey: input.moduleKey, version: input.version, by: by.slice(0, 255) });
  invalidateModules();
}
