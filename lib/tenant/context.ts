import { AsyncLocalStorage } from 'node:async_hooks';

// Which organization the current unit of work belongs to — the request-level
// half of tenant scoping (docs/platform-multi-tenancy-design.md §5). Server
// only.
//
// Set once per request (getViewerContext → enterOrg) or around a job
// (runAsOrg). Sequelize hooks (lib/tenant/scoping.ts) read it to filter every
// query on a tenant table by organization_id and to stamp new rows.
//
// runUnscoped marks deliberate cross-organization work (platform jobs that
// list organizations, login before the org is known). It is explicit so an
// accidental "no context" can be told apart from an intended one.

export interface TenantContext {
  orgId: string | null;
  /** True only inside runUnscoped: queries run without an org filter on purpose. */
  unscoped?: boolean;
}

declare global {
  var __nantaTenantStorage: AsyncLocalStorage<TenantContext> | undefined;
}

// One store per PROCESS, not per module instance. Next bundles each route
// separately, so this module can be loaded several times; the Sequelize models
// (and the scoping hooks attached to them) are a process-wide singleton
// (lib/db.ts), so the hooks would read whichever copy loaded first. A
// runAsOrg() from any other copy (e.g. "Add organization" seeding the new
// org) was then invisible to them: its queries silently ran against NANTA.
const storage = (globalThis.__nantaTenantStorage ??= new AsyncLocalStorage<TenantContext>());

export function getTenantContext(): TenantContext | undefined {
  return storage.getStore();
}

export function currentOrgId(): string | null {
  return storage.getStore()?.orgId ?? null;
}

/**
 * Binds the rest of the current async flow (one request handler) to an
 * organization. Used where wrapping in a callback isn't practical — e.g.
 * getViewerContext, which every API route already awaits first.
 */
export function enterOrg(orgId: string): void {
  storage.enterWith({ orgId });
}

/** Runs `fn` as organization `orgId` — background jobs, one org at a time. */
export function runAsOrg<T>(orgId: string, fn: () => T): T {
  return storage.run({ orgId }, fn);
}

/** Runs `fn` with tenant filtering switched off on purpose. Use sparingly; platform/system code only. */
export function runUnscoped<T>(fn: () => T): T {
  return storage.run({ orgId: null, unscoped: true }, fn);
}

export type TenantScopingMode = 'off' | 'observe' | 'enforce';

/**
 * TENANT_SCOPING env:
 *   observe  (default) — filter by org when the context is known; log (don't
 *              throw) a query that has none.
 *   enforce  — a tenant query without an org context throws (fail closed).
 *   off      — only when set explicitly: no filtering at all. Every
 *              organization would see every other's data, so with it off
 *              only NANTA may sign in (app/api/auth/login).
 *
 * The default used to be off, which meant a server whose environment simply
 * lacked the variable showed NANTA's records to every other organization.
 * Scoping now has to be switched off on purpose.
 */
export function tenantScopingMode(): TenantScopingMode {
  const value = (process.env.TENANT_SCOPING || '').trim().toLowerCase();
  if (value === 'off' || value === 'enforce') return value;
  return 'observe';
}
