import { DataTypes, Op, type Model, type ModelStatic, type WhereOptions } from 'sequelize';
import { getTenantContext, tenantScopingMode, type TenantScopingMode } from './context';
import { GLOBAL_TABLES, NANTA_ORG_ID } from './organizations';
import { requestOrgId } from './requestOrg';

// Automatic per-organization scoping for every tenant model
// (docs/platform-multi-tenancy-design.md §5). Installed once, from lib/db.ts,
// right after the models load. With TENANT_SCOPING=off (the default) it does
// nothing at all, so the app behaves exactly as before the migration.
//
// For each model whose table is not global:
//   - declares the organization_id attribute (so creates can set it),
//   - find / count / bulk update / bulk destroy / restore: AND organization_id = <current org>,
//   - create / bulkCreate / upsert: stamps organization_id = <current org>.
// The org comes from, in order: an explicit job context (runAsOrg), else the
// current request's session (lib/tenant/requestOrg.ts). Neither: observe mode
// logs the call site once and runs the query unfiltered; enforce mode throws.
// runUnscoped() skips all of it on purpose.

export const ORG_COLUMN = 'organization_id';

/** where AND organization_id = orgId, preserving whatever where was there. Pure. */
export function withOrgFilter(where: WhereOptions | undefined, orgId: string): WhereOptions {
  const filter = { [ORG_COLUMN]: orgId } as WhereOptions;
  if (!where || (typeof where === 'object' && !Array.isArray(where) && Object.keys(where).length === 0 && Object.getOwnPropertySymbols(where).length === 0)) {
    return filter;
  }
  return { [Op.and]: [where, filter] } as WhereOptions;
}

export function isTenantTable(tableName: string): boolean {
  return !GLOBAL_TABLES.includes(tableName);
}

const reported = new Set<string>();
const MAX_REPORTED = 500;

/** The first app-code frame that isn't the tenancy layer itself — what to fix. */
function callSite(): string {
  const lines = (new Error().stack || '').split('\n').slice(2);
  const frame = lines.find((l) => !l.includes('node_modules') && !l.includes('lib/tenant') && !l.includes('lib\\tenant') && (l.includes('/lib/') || l.includes('\\lib\\') || l.includes('/app/') || l.includes('\\app\\') || l.includes('/components/') || l.includes('\\components\\')));
  return (frame || lines[0] || '').trim();
}

/**
 * The org to scope this query to, or null to run it unscoped. Throws in
 * enforce mode when there is no context.
 */
export async function resolveScope(
  modelName: string,
  operation: string,
  mode: TenantScopingMode = tenantScopingMode(),
  fromRequest: () => Promise<string | null> = requestOrgId
): Promise<string | null> {
  // 1. Explicit context: a job (runAsOrg) or deliberate cross-org work (runUnscoped).
  const ctx = getTenantContext();
  if (ctx?.unscoped) return null;
  if (ctx?.orgId) return ctx.orgId;
  // 2. The current HTTP request's session (API routes, server-rendered pages).
  const requestOrg = await fromRequest();
  if (requestOrg) return requestOrg;
  if (mode === 'enforce') {
    throw new Error(`Tenant scope missing: ${operation} on ${modelName} ran outside an organization context.`);
  }
  const key = `${modelName}:${operation}:${callSite()}`;
  if (!reported.has(key) && reported.size < MAX_REPORTED) {
    reported.add(key);
    console.warn(`[tenant] unscoped ${operation} on ${modelName} at ${key.split(':').slice(2).join(':')}`);
  }
  return null;
}

type HookOptions = { where?: WhereOptions };

declare global {
  var __nantaTenantHooksActive: boolean | undefined;
}

/**
 * Whether the scoping hooks are really attached in this process. Not the same
 * as tenantScopingMode() !== 'off': `next dev` reloads .env.local without
 * restarting, so the setting can say observe/enforce while the hooks — attached
 * once, when the models first loaded — were installed under 'off' (i.e. not at
 * all). Anything that relies on scoping (creating an organization) checks this.
 */
export function tenantScopingActive(): boolean {
  return global.__nantaTenantHooksActive === true;
}

export function installTenantScoping(models: ModelStatic<Model>[]): number {
  const mode = tenantScopingMode();
  if (mode === 'off') return 0;
  global.__nantaTenantHooksActive = true;
  let installed = 0;
  for (const model of models) {
    const table = model.getTableName();
    const tableName = typeof table === 'string' ? table : table.tableName;
    if (!isTenantTable(tableName)) continue;

    if (!model.rawAttributes[ORG_COLUMN]) {
      // allowNull: true here only so a create that somehow has no context
      // still falls back to the column's database default (NANTA) instead of
      // failing validation; enforce mode throws before that anyway.
      model.rawAttributes[ORG_COLUMN] = { type: DataTypes.UUID, allowNull: true, field: ORG_COLUMN } as never;
      (model as unknown as { refreshAttributes(): void }).refreshAttributes();
    }

    const scopeWhere = async (options: HookOptions, operation: string) => {
      const orgId = await resolveScope(model.name, operation);
      if (orgId) options.where = withOrgFilter(options.where, orgId);
    };
    const stamp = async (values: Record<string, unknown>, operation: string) => {
      const orgId = await resolveScope(model.name, operation);
      if (orgId && !values[ORG_COLUMN]) values[ORG_COLUMN] = orgId;
    };

    model.addHook('beforeFind', 'tenantScope', (options: HookOptions) => scopeWhere(options, 'find'));
    model.addHook('beforeCount', 'tenantScope', (options: HookOptions) => scopeWhere(options, 'count'));
    model.addHook('beforeBulkUpdate', 'tenantScope', (options: HookOptions) => scopeWhere(options, 'update'));
    model.addHook('beforeBulkDestroy', 'tenantScope', (options: HookOptions) => scopeWhere(options, 'destroy'));
    model.addHook('beforeBulkRestore', 'tenantScope', (options: HookOptions) => scopeWhere(options, 'restore'));
    model.addHook('beforeCreate', 'tenantScope', async (instance: Model) => {
      const orgId = await resolveScope(model.name, 'create');
      if (orgId && !instance.get(ORG_COLUMN)) instance.set(ORG_COLUMN, orgId);
    });
    model.addHook('beforeBulkCreate', 'tenantScope', async (instances: Model[]) => {
      const orgId = await resolveScope(model.name, 'bulkCreate');
      if (orgId) for (const i of instances) if (!i.get(ORG_COLUMN)) i.set(ORG_COLUMN, orgId);
    });
    model.addHook('beforeUpsert', 'tenantScope', (values: Model) => stamp(values as unknown as Record<string, unknown>, 'upsert'));
    installed += 1;
  }
  return installed;
}

/**
 * The organization id for a hand-written SQL query (sequelize.query), which
 * the model hooks above never see. Same resolution and same rules as
 * resolveScope: job context → request session → (observe) the NANTA default
 * so raw SQL keeps working before every path has a context / (enforce) throws.
 * With scoping off it returns NANTA — the only organization that exists.
 *
 *   const orgId = await sqlOrgId('po_register list');
 *   sequelize.query('SELECT … FROM po_register_entries WHERE organization_id = :orgId', { replacements: { orgId } })
 */
export async function sqlOrgId(label: string): Promise<string> {
  const mode = tenantScopingMode();
  if (mode === 'off') return NANTA_ORG_ID;
  const ctx = getTenantContext();
  if (ctx?.unscoped) {
    throw new Error(`sqlOrgId(${label}) called inside runUnscoped — pass the organization explicitly.`);
  }
  return (await resolveScope(`sql:${label}`, 'query', mode)) ?? NANTA_ORG_ID;
}
