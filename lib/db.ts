import type { Model, ModelStatic, Sequelize } from 'sequelize';
import { installTenantScoping } from './tenant/scoping';
import { perfTimingOn, timeDatabase } from './perfTiming';
import { installDeleteAudit } from './deleteAudit';
import { registerRequestGate } from './auth';
import { dedicatedDatabasesEnabled, ensureRoutingSnapshot, resolveBundle } from './infrastructure/databaseRouter';
import { routedProxies } from './infrastructure/routedProxies';
import { installWriteGuard } from './infrastructure/writeLocks';

// db/models/*.js build up their exports object with dynamic `db[model.name] =
// model` assignments (sequelize-cli's standard layout), so TypeScript can't
// infer named properties from the plain .js module. Every model is typed
// generically as ModelStatic<Model> here — callers use `.get({ plain: true })`
// and map fields explicitly anyway (see lib/recordStore.ts), so per-model
// attribute typing isn't needed.
interface NantaDb {
  sequelize: Sequelize;
  Sequelize: typeof Sequelize;
  [modelName: string]: ModelStatic<Model> | Sequelize | typeof Sequelize;
}

declare global {
  // eslint-disable-next-line no-var
  var __nantaDb: NantaDb | undefined;
}

function loadDb(): NantaDb {
  if (!global.__nantaDb) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    global.__nantaDb = require('../db/models');
  }
  return global.__nantaDb as NantaDb;
}

const rawDb = loadDb();
if (perfTimingOn()) timeDatabase((rawDb.sequelize as unknown as { connectionManager: { lib: never } }).connectionManager.lib);

declare global {
  var __nantaTenantScopingInstalled: boolean | undefined;
  var __nantaDeleteAuditInstalled: boolean | undefined;
}

// Per-organization query scoping (lib/tenant/scoping.ts), installed once per
// process. A no-op while TENANT_SCOPING is off (the default).
if (!global.__nantaTenantScopingInstalled) {
  global.__nantaTenantScopingInstalled = true;
  installTenantScoping(
    Object.entries(rawDb)
      .filter(([key, v]) => key !== 'sequelize' && key !== 'Sequelize' && typeof v === 'function' && 'getTableName' in v)
      .map(([, v]) => v as ModelStatic<Model>)
  );
}

// Organization write locks (lib/infrastructure/writeLocks.ts): while an
// organization's data is being moved, and afterwards for its retained old
// rows, writes for it are refused on the shared database.
declare global {
  var __nantaWriteGuardInstalled: boolean | undefined;
}
if (!global.__nantaWriteGuardInstalled) {
  global.__nantaWriteGuardInstalled = true;
  installWriteGuard(rawDb.sequelize as never, true);
}

// Who moved a record to Trash — one audit row per soft delete (lib/deleteAudit.ts).
if (!global.__nantaDeleteAuditInstalled) {
  global.__nantaDeleteAuditInstalled = true;
  installDeleteAudit(
    Object.entries(rawDb)
      .filter(([key, v]) => key !== 'sequelize' && key !== 'Sequelize' && typeof v === 'function' && 'getTableName' in v)
      .map(([, v]) => v as ModelStatic<Model>)
  );
}

// Dedicated databases (docs/enterprise-saas-audit.md §4): before any other
// gate touches the database, make sure the routing snapshot is loaded. A
// failed first load refuses the request (fail closed). Registered first —
// gates run in registration order and the entitlement gate reads users.
if (dedicatedDatabasesEnabled()) {
  registerRequestGate('database-routing', async () => {
    try {
      await ensureRoutingSnapshot();
      return true;
    } catch (err) {
      console.error('[db-router] routing snapshot unavailable:', (err as Error)?.message);
      return false;
    }
  });
}

// Module entitlements for every authenticated API route (lib/entitlementGate.ts),
// hooked into lib/auth.ts's getSessionFromRequest. Registered here because
// every data-touching route loads this file and proxy.ts never does — so
// lib/auth.ts itself stays database-free. Imported lazily: entitlementGate
// reaches lib/db through its own imports.
// Paused, deleted or stopped organizations (lib/tenant/orgStatus.ts): also
// covers the routes that read the session without getViewerContext. Logging
// out always works.
registerRequestGate('organization-service', async (request, session) => {
  if (!session.orgId || request.nextUrl?.pathname === '/api/auth/logout') return true;
  const { getOrgStatus, orgIsBlocked } = await import('./tenant/orgStatus');
  return !orgIsBlocked(await getOrgStatus(session.orgId));
});

registerRequestGate('module-entitlements', async (request, session) => {
  const { entitlementRequestGate } = await import('./entitlementGate');
  return entitlementRequestGate(request, session);
});

type TypedDb = Record<string, ModelStatic<Model>> & {
  sequelize: Sequelize;
  Sequelize: typeof Sequelize;
};

// The shared database itself, never routed: control-plane code (platform_*,
// organizations, infrastructure tables) may use these explicitly.
export const sharedDb = rawDb as unknown as TypedDb;
export const sharedSequelize = rawDb.sequelize;

// `db` and `sequelize` — what the rest of the app imports. With
// DEDICATED_DATABASES off (the default) they ARE the shared objects, exactly
// as before. With it on, every property access resolves the current unit of
// work's database (lib/infrastructure/databaseRouter.ts), so
// model calls and raw queries reach the right one without
// changing any caller. Decided once at load: the flag is a deployment setting.
const routed = dedicatedDatabasesEnabled() ? routedProxies(resolveBundle) : null;

// Re-typed so `db.User`, `db.Role`, etc. resolve to ModelStatic<Model> without
// a cast at every call site.
export const db: TypedDb = routed ? (routed.db as unknown as TypedDb) : sharedDb;
export const sequelize: Sequelize = routed ? (routed.sequelize as unknown as Sequelize) : sharedSequelize;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Every id used to be a Date.now()-based string (pre-Supabase-migration
// blob storage) — a session cookie, bookmarked URL, or stale client cache
// issued before the migration can still hand a route an old-format id.
// Postgres throws a hard "invalid input syntax for type uuid" error for
// those rather than just finding no row, which would otherwise crash a
// page instead of letting its normal not-found handling take over (e.g.
// app/page.tsx's `if (!user) redirect('/login')`). Guard any findByPk-style
// lookup that takes an externally-supplied id with this first.
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
