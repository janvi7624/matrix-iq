import { moduleForNavKey, moduleForPath, type ModuleDefinition } from './moduleCatalog';
import { entitledKeys, type ResolvedModule } from './entitlementRules';
import { listModules, resolveOrgEntitlements } from './platform/entitlementStore';
import { configOrgId } from './tenant/configOrg';

// The one place the app asks "does this organization have this module?"
// (docs/enterprise-saas-audit.md §5.1). Every enforcement point goes through
// here: the API/page request gate (lib/entitlementGate.ts), the nav and
// module checks (lib/moduleConfigStore.ts), and background jobs
// (lib/tenant/jobs.ts). Server only.
//
// MODULE_ENTITLEMENTS (env), rolled out the way tenant scoping was:
//   observe  (default) — decide, LOG every would-be denial, allow anyway.
//                         Every "[entitlements] would deny" line is either a
//                         plan that needs the module or a mapping to fix.
//   enforce            — deny. Also deny when entitlements cannot be read
//                         (fail closed).
//   off                — no checks at all.
//
// The mode covers the API request gate and background jobs only. What people
// SEE — menu tiles, module checks and pages — always follows what is switched
// on for the organization (Platform → Organization → Modules), in every mode.

export type EntitlementMode = 'off' | 'observe' | 'enforce';

export function entitlementMode(): EntitlementMode {
  const v = (process.env.MODULE_ENTITLEMENTS || '').trim().toLowerCase();
  if (v === 'off' || v === 'enforce') return v;
  return 'observe';
}

export interface EntitlementDecision {
  /** Whether the caller may go ahead (always true outside enforce mode). */
  allowed: boolean;
  /** The module the path / tile / job belongs to; null = core, always allowed. */
  moduleKey: string | null;
  /** Whether the organization really has it (false in observe mode means "would deny"). */
  entitled: boolean;
}

const ALLOW_CORE: EntitlementDecision = { allowed: true, moduleKey: null, entitled: true };

// ---- failure handling: the tables may not exist yet (migration not run) ----
// One error is logged per minute, not one per request, and observe mode keeps
// working; enforce mode refuses (fail closed).
let lastFailureLogAt = 0;
function logFailure(error: unknown): void {
  if (Date.now() - lastFailureLogAt < 60_000) return;
  lastFailureLogAt = Date.now();
  console.error('[entitlements] could not resolve module entitlements:', error instanceof Error ? error.message : error);
}

const reported = new Set<string>();
function logWouldDeny(orgId: string, moduleKey: string, where: string): void {
  const key = `${orgId}:${moduleKey}:${where}`;
  if (reported.has(key) || reported.size > 2000) return;
  reported.add(key);
  console.warn(`[entitlements] would deny module "${moduleKey}" to organization ${orgId} at ${where} (observe mode — allowed).`);
}

/** Every module with this organization's status in it. Throws when it cannot be read. */
export async function getOrgEntitlements(orgId: string): Promise<Map<string, ResolvedModule>> {
  return resolveOrgEntitlements(orgId);
}

export async function orgEntitledModuleKeys(orgId: string): Promise<Set<string>> {
  return entitledKeys(await resolveOrgEntitlements(orgId));
}

async function decide(orgId: string | null, owner: Pick<ModuleDefinition, 'key'> | null, where: string): Promise<EntitlementDecision> {
  if (!owner) return ALLOW_CORE;
  const mode = entitlementMode();
  if (mode === 'off') return { allowed: true, moduleKey: owner.key, entitled: true };
  if (!orgId) return { allowed: mode !== 'enforce', moduleKey: owner.key, entitled: false };
  let entitled: boolean;
  try {
    entitled = (await orgEntitledModuleKeys(orgId)).has(owner.key);
  } catch (error) {
    logFailure(error);
    return { allowed: mode !== 'enforce', moduleKey: owner.key, entitled: false };
  }
  if (!entitled && mode === 'observe') logWouldDeny(orgId, owner.key, where);
  return { allowed: entitled || mode !== 'enforce', moduleKey: owner.key, entitled };
}

async function catalogOrNull(): Promise<ModuleDefinition[] | null> {
  try {
    return await listModules();
  } catch (error) {
    logFailure(error);
    return null;
  }
}

/** A page or API path: needs the module that owns it, if any. */
export async function checkPathEntitlement(orgId: string | null, path: string): Promise<EntitlementDecision> {
  if (entitlementMode() === 'off') return ALLOW_CORE;
  const catalog = await catalogOrNull();
  if (!catalog) return { allowed: entitlementMode() !== 'enforce', moduleKey: null, entitled: false };
  return decide(orgId, moduleForPath(path, catalog), path);
}

/**
 * A module_config tile (nav item / module check), for the current
 * organization. Off for the organization = not allowed, whatever
 * MODULE_ENTITLEMENTS says; the mode only decides what happens when the
 * answer cannot be read.
 */
export async function checkNavKeyEntitlement(navKey: string, orgId?: string): Promise<EntitlementDecision> {
  const catalog = await catalogOrNull();
  if (!catalog) return { allowed: entitlementMode() !== 'enforce', moduleKey: null, entitled: false };
  const owner = moduleForNavKey(navKey, catalog);
  if (!owner) return ALLOW_CORE;
  try {
    const entitled = (await orgEntitledModuleKeys(orgId ?? (await configOrgId('module entitlement')))).has(owner.key);
    return { allowed: entitled, moduleKey: owner.key, entitled };
  } catch (error) {
    logFailure(error);
    return { allowed: entitlementMode() !== 'enforce', moduleKey: owner.key, entitled: false };
  }
}

/**
 * Filters module_config tiles to those the organization is entitled to —
 * one resolution for the whole list (the sidebar).
 */
export async function filterEntitledTiles<T extends { key: string }>(tiles: T[], orgId?: string): Promise<T[]> {
  const out: T[] = [];
  for (const t of tiles) if ((await checkNavKeyEntitlement(t.key, orgId)).allowed) out.push(t);
  return out;
}

/** A background job that belongs to a module: run it for this organization? */
export async function jobEntitled(orgId: string, moduleKey: string, label: string): Promise<boolean> {
  return (await decide(orgId, { key: moduleKey }, `job ${label}`)).allowed;
}

/**
 * Page/API prefixes the organization may not open — for the client-side
 * route gate (components/ModuleAccessGate.tsx via /api/sidebar).
 */
export async function blockedPrefixesForOrg(orgId: string): Promise<string[]> {
  const catalog = await catalogOrNull();
  if (!catalog) return [];
  let keys: Set<string>;
  try {
    keys = await orgEntitledModuleKeys(orgId);
  } catch (error) {
    logFailure(error);
    return [];
  }
  return catalog.filter((m) => !keys.has(m.key)).flatMap((m) => m.routePrefixes.filter((p) => !p.startsWith('/api/')));
}
