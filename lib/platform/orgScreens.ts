import { getOrgScreenStates, listOrgModuleLayout, setOrgScreens } from '../moduleConfigStore';
import { EntitlementInputError, entitledKeys, overrideIsLive, type EntitlementOverride, type ResolvedModule } from '../entitlementRules';
import { runAsOrg } from '../tenant/context';
import { NANTA_ORG_ID } from '../tenant/organizations';
import { addOrgOverride, invalidateEntitlements, listModules, listOrgOverrides, resolveOrgEntitlements, revokeOrgOverride } from './entitlementStore';
import { allItems, buildScreenSections, diffScreens, isRealScreen, screensOn, switchScreens, type ScreenChange, type ScreenSection } from './screenPlan';

// Database side of lib/platform/screenPlan.ts: an organization's screens in
// NANTA's menu layout, and switching them. Server only.

/** Every switchable screen in NANTA's sections, for `orgId` (null = a new organization), with each one's description. */
export async function loadScreenLayout(orgId: string | null): Promise<{ sections: ScreenSection[]; descriptions: Map<string, string> }> {
  const [layout, modules] = await Promise.all([runAsOrg(NANTA_ORG_ID, () => listOrgModuleLayout(NANTA_ORG_ID)), listModules()]);
  // A new customer is not offered a module that is being retired.
  const offered = orgId === null ? modules.filter((m) => m.status !== 'deprecated') : modules;
  const sections = buildScreenSections(layout, modules, orgId)
    .map((s) => ({ ...s, items: s.items.filter((i) => !i.moduleKey || offered.some((m) => m.key === i.moduleKey)) }))
    .filter((s) => s.items.length);
  const descriptions = new Map(layout.map((r) => [r.key, r.desc]));
  for (const i of allItems(sections)) if (!descriptions.has(i.key)) descriptions.set(i.key, modules.find((m) => m.key === i.moduleKey)?.description ?? '');
  return { sections, descriptions };
}

export async function loadScreenSections(orgId: string | null): Promise<ScreenSection[]> {
  return (await loadScreenLayout(orgId)).sections;
}

export interface OrgScreens {
  sections: ScreenSection[];
  /** Screens on now. */
  on: string[];
  entitled: string[];
  resolved: ResolvedModule[];
}

export async function loadOrgScreens(orgId: string): Promise<OrgScreens> {
  const [sections, resolved, states] = await Promise.all([loadScreenSections(orgId), resolveOrgEntitlements(orgId), getOrgScreenStates(orgId)]);
  const entitled = entitledKeys(resolved);
  return { sections, on: screensOn(sections, entitled, states), entitled: [...entitled], resolved: [...resolved.values()] };
}

export interface ScreenChangeInput {
  on: string[];
  off: string[];
  reason: string;
  /** Monthly price agreed per module newly given outside the plan; missing = its Module Master price. */
  prices: Record<string, number>;
}

/** Validates the Modules tab's payload. Pure. */
export function parseScreenChange(raw: Record<string, unknown>): ScreenChangeInput {
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))].slice(0, 300) : []);
  const on = list(raw.on);
  const off = list(raw.off);
  if (!on.length && !off.length) throw new EntitlementInputError('Nothing to change.');
  if (on.some((k) => off.includes(k))) throw new EntitlementInputError('The same screen cannot be turned both on and off.');
  const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 500) : '';
  if (!reason) throw new EntitlementInputError('Give a reason — it is kept in the audit trail.');
  const prices: Record<string, number> = {};
  const rawPrices = raw.prices && typeof raw.prices === 'object' ? (raw.prices as Record<string, unknown>) : {};
  for (const [key, value] of Object.entries(rawPrices)) {
    if (value === '' || value === null || value === undefined) continue;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new EntitlementInputError('Price must be a positive number or empty.');
    prices[key] = Math.round(n * 100) / 100;
  }
  return { on, off, reason, prices };
}

/**
 * Switches screens for one organization. What a screen needs is switched on
 * with it and what depends on it goes off with it, whatever the caller sent.
 *
 * A module that gains its first screen has its restriction lifted, or is
 * assigned when nothing grants it; one that loses its last screen has its
 * grants revoked, or is restricted when the plan or an add-on grants it —
 * the records bills and access already work from.
 */
export async function applyScreenChange(orgId: string, input: ScreenChangeInput, by: string): Promise<ScreenChange> {
  invalidateEntitlements(orgId); // never decide from another request's cached answer
  const [{ sections, on: onNow, entitled, resolved }, overrides, modules] = await Promise.all([loadOrgScreens(orgId), listOrgOverrides(orgId), listModules()]);
  const items = allItems(sections);
  const known = new Set(items.filter((i) => i.moduleKey).map((i) => i.key));
  const unknown = [...input.on, ...input.off].filter((k) => !known.has(k));
  if (unknown.length) throw new EntitlementInputError(`These screens cannot be switched for this organization: ${unknown.join(', ')}.`);

  const before = new Set(onNow);
  const afterOff = switchScreens(items, before, input.off, false).next;
  const after = switchScreens(items, afterOff, input.on, true).next;
  const back = input.off.filter((k) => after.has(k));
  if (back.length) throw new EntitlementInputError(`Still needed by a screen that is being turned on: ${back.join(', ')}.`);
  const change = diffScreens(items, before, after, new Set(entitled));

  // Screens first, so a module never opens with more than was picked. A
  // module being opened gets all its switches set: they may be left over from
  // the last time it was on. One being closed has its switches turned off too,
  // so a screen's own switch always says what the Platform shows.
  const byKey = new Map(items.map((i) => [i.key, i]));
  const opening = items.filter((i) => i.moduleKey && change.modulesOn.includes(i.moduleKey)).map((i) => i.key);
  const touched = [...new Set([...change.on, ...change.off, ...opening])].filter(isRealScreen);
  const withTabs = (keys: string[]) => keys.flatMap((k) => [k, ...(byKey.get(k)?.tabs.map((t) => t.key) ?? [])]);
  if (touched.length) await setOrgScreens(orgId, withTabs(touched), withTabs(touched.filter((k) => after.has(k))));

  const now = new Date();
  const live = (moduleKey: string, restriction: boolean): EntitlementOverride[] =>
    overrides.filter((o) => o.moduleKey === moduleKey && (o.source === 'restriction') === restriction && overrideIsLive(o, now));
  const sourcesOf = (moduleKey: string) => resolved.find((r) => r.key === moduleKey)?.sources ?? [];
  const add = (moduleKey: string, source: 'assigned' | 'restriction', priceMonthly: number | null) =>
    addOrgOverride(orgId, { moduleKey, source, startsAt: null, expiresAt: null, priceMonthly, reason: input.reason }, by);

  for (const key of change.modulesOn) {
    for (const o of live(key, true)) await revokeOrgOverride(orgId, o.id, by);
    if (!sourcesOf(key).length) {
      const price = input.prices[key] ?? modules.find((m) => m.key === key)?.priceMonthly ?? 0;
      await add(key, 'assigned', price > 0 ? price : null);
    }
  }
  for (const key of change.modulesOff) {
    if (sourcesOf(key).some((s) => s === 'plan' || s === 'addon')) await add(key, 'restriction', null);
    else for (const o of live(key, false)) await revokeOrgOverride(orgId, o.id, by);
  }
  return change;
}

/** "Add organization": leaves exactly `picked` (and what they need) on, out of what the plan gives. */
export async function applyNewOrgScreens(orgId: string, picked: string[], by: string): Promise<void> {
  invalidateEntitlements(orgId);
  const { sections, on } = await loadOrgScreens(orgId);
  const items = allItems(sections);
  const wanted = switchScreens(items, new Set(), picked, true).next;
  const change = { on: [...wanted].filter((k) => !on.includes(k)), off: on.filter((k) => !wanted.has(k)) };
  if (!change.on.length && !change.off.length) return;
  await applyScreenChange(orgId, { ...change, reason: 'Chosen when the organization was created', prices: {} }, by);
}
