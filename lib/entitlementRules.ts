import { moduleIsLive, type ModuleDefinition } from './moduleCatalog';

// How an organization's final module access is worked out
// (docs/enterprise-saas-audit.md §5.1). Pure — the database side is
// lib/platform/entitlementStore.ts, the enforcement side lib/entitlements.ts.
//
// Sources that GRANT a module:
//   plan      the organization's plan, or its custom plan
//   addon     an add-on feature on its bill (organizations.profile.addOns)
//   assigned  given by the Platform outside the plan
//   promo     temporary promotional access
//   custom    a custom module built for this organization
// and one that REMOVES it:
//   restriction   wins over every grant.
// Then, in order, a module is still refused when:
//   - it is not live (draft or archived in the Module Master);
//   - it is 'org_specific' and this is not its owner organization — even if
//     someone granted it by mistake;
//   - a module it depends on is not entitled.
// Deny by default: a module no source grants is not entitled.

export const GRANT_SOURCES = ['plan', 'addon', 'assigned', 'promo', 'custom'] as const;
export type GrantSource = (typeof GRANT_SOURCES)[number];
export const OVERRIDE_SOURCES = ['assigned', 'promo', 'custom', 'restriction'] as const;
export type OverrideSource = (typeof OVERRIDE_SOURCES)[number];

export const SOURCE_LABEL: Record<GrantSource | 'restriction', string> = {
  plan: 'Subscription',
  addon: 'Add-on',
  assigned: 'Assigned',
  promo: 'Promotion',
  custom: 'Custom',
  restriction: 'Restricted'
};

export interface EntitlementOverride {
  id: string;
  moduleKey: string;
  source: OverrideSource;
  effect: 'grant' | 'deny';
  startsAt: string;
  expiresAt: string | null;
  priceMonthly: number | null;
  reason: string;
  createdBy: string;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

export type BlockReason = 'restricted' | 'not-live' | 'not-owner' | 'dependency' | null;

export interface ResolvedModule {
  key: string;
  name: string;
  entitled: boolean;
  /** Every source granting it right now (even when something else blocks it). */
  sources: GrantSource[];
  /** When access ends: null = no end date (plan, add-on or an open-ended grant). */
  expiresAt: string | null;
  blockedBy: BlockReason;
  missingDependencies: string[];
}

export interface EntitlementInput {
  orgId: string;
  catalog: readonly ModuleDefinition[];
  /** The plan's (or custom plan's) modules. */
  planModules: readonly string[];
  /** Module keys among the organization's add-ons. */
  addOnModules: readonly string[];
  overrides: readonly EntitlementOverride[];
  now: Date;
}

/** An override that applies at `now`: not revoked, started, not expired. */
export function overrideIsLive(o: Pick<EntitlementOverride, 'revokedAt' | 'startsAt' | 'expiresAt'>, now: Date): boolean {
  if (o.revokedAt) return false;
  if (new Date(o.startsAt).getTime() > now.getTime()) return false;
  return o.expiresAt === null || new Date(o.expiresAt).getTime() > now.getTime();
}

export function computeEntitlements(input: EntitlementInput): Map<string, ResolvedModule> {
  const live = input.overrides.filter((o) => overrideIsLive(o, input.now));
  const plan = new Set(input.planModules);
  const addOns = new Set(input.addOnModules);
  const result = new Map<string, ResolvedModule>();

  for (const m of input.catalog) {
    const grants = live.filter((o) => o.moduleKey === m.key && o.effect === 'grant');
    const sources: GrantSource[] = [];
    if (plan.has(m.key)) sources.push('plan');
    if (addOns.has(m.key)) sources.push('addon');
    for (const g of grants) if (!sources.includes(g.source as GrantSource)) sources.push(g.source as GrantSource);

    let blockedBy: BlockReason = null;
    if (live.some((o) => o.moduleKey === m.key && o.effect === 'deny')) blockedBy = 'restricted';
    else if (!moduleIsLive(m)) blockedBy = 'not-live';
    else if (m.availability === 'org_specific' && m.ownerOrganizationId !== input.orgId) blockedBy = 'not-owner';

    // Open-ended when the plan or an add-on grants it, or any grant has no end.
    const permanent = sources.includes('plan') || sources.includes('addon') || grants.some((g) => g.expiresAt === null);
    const expiresAt = permanent || !grants.length ? null : grants.map((g) => g.expiresAt as string).sort().at(-1) ?? null;

    result.set(m.key, { key: m.key, name: m.name, entitled: sources.length > 0 && blockedBy === null, sources, expiresAt, blockedBy, missingDependencies: [] });
  }

  // Dependencies, to a fixed point: removing one module can strand another.
  const byKey = new Map(input.catalog.map((m) => [m.key, m]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const r of result.values()) {
      if (!r.entitled) continue;
      const missing = (byKey.get(r.key)?.dependsOn ?? []).filter((d) => !result.get(d)?.entitled);
      if (missing.length) {
        r.entitled = false;
        r.blockedBy = 'dependency';
        r.missingDependencies = missing;
        changed = true;
      }
    }
  }
  return result;
}

export function entitledKeys(resolved: Map<string, ResolvedModule>): Set<string> {
  return new Set([...resolved.values()].filter((r) => r.entitled).map((r) => r.key));
}

export const BLOCK_REASON_LABEL: Record<Exclude<BlockReason, null>, string> = {
  restricted: 'Restricted for this organization',
  'not-live': 'Module is not active in the Module Master',
  'not-owner': 'Built for another organization',
  dependency: 'Needs a module this organization does not have'
};

export class EntitlementInputError extends Error {}

export interface OverrideInput {
  moduleKey: string;
  source: OverrideSource;
  startsAt: string | null;
  expiresAt: string | null;
  priceMonthly: number | null;
  reason: string;
}

/** Validates a grant / restriction from the Platform. `knownKeys`: the Module Master's keys. Pure. */
export function parseOverrideInput(raw: Record<string, unknown>, knownKeys: ReadonlySet<string>, now: Date): OverrideInput {
  const moduleKey = typeof raw.moduleKey === 'string' ? raw.moduleKey.trim() : '';
  if (!knownKeys.has(moduleKey)) throw new EntitlementInputError('Pick a module from the Module Master.');
  const source = String(raw.source ?? '') as OverrideSource;
  if (!OVERRIDE_SOURCES.includes(source)) throw new EntitlementInputError('Pick how the module is given: assigned, promotion, custom, or a restriction.');
  const date = (k: string): string | null => {
    const v = raw[k];
    if (v === '' || v === null || v === undefined) return null;
    const d = new Date(String(v));
    if (Number.isNaN(d.getTime())) throw new EntitlementInputError(`${k === 'expiresAt' ? 'Expiry' : 'Start'} is not a valid date.`);
    return d.toISOString();
  };
  const startsAt = date('startsAt');
  const expiresAt = date('expiresAt');
  if (expiresAt && new Date(expiresAt).getTime() <= (startsAt ? new Date(startsAt) : now).getTime()) {
    throw new EntitlementInputError('Expiry must be after the start.');
  }
  if (source === 'promo' && !expiresAt) throw new EntitlementInputError('A promotion needs an expiry date.');
  let priceMonthly: number | null = null;
  if (raw.priceMonthly !== '' && raw.priceMonthly !== null && raw.priceMonthly !== undefined) {
    const n = Number(raw.priceMonthly);
    if (!Number.isFinite(n) || n < 0) throw new EntitlementInputError('Price must be a positive number or empty.');
    priceMonthly = source === 'restriction' ? null : Math.round(n * 100) / 100;
  }
  const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 500) : '';
  if (!reason) throw new EntitlementInputError('Give a reason — it is kept in the audit trail.');
  return { moduleKey, source, startsAt, expiresAt, priceMonthly, reason };
}
