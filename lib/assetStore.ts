import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from './db';
import {
  DEFAULT_ASSET_MASTER,
  type AssetEmployee,
  type AssetHandler,
  type AssetItemInput,
  type AssetMasterInput,
  type AssetMasterItem,
  type AssetStatus,
  type EmployeeAssetRecord,
  type HandlerInput
} from './assetShared';

// HR → Asset Management — database access (tables from migration
// 20261216100000-create-asset-management.js).
//
// ISOLATION RULE: every statement here filters or stamps organization_id from
// the `org` argument, explicitly — the TENANT_SCOPING hooks only cover
// Sequelize models, and these are raw-SQL tables. Routes get `org` from
// sqlOrgId() (the signed-in session), never from the request body.

type Row = Record<string, unknown>;

export async function select<T = Row>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as T[];
}

export async function exec(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<void> {
  await sequelize.query(sql, { replacements, transaction });
}

/** Thrown when the tables don't exist yet (migration not run) — routes answer 503. */
export class AssetsUnavailableError extends Error {
  constructor() {
    super('Asset Management is not set up yet — the database migration has not been run.');
  }
}

/** A request the data itself refuses (duplicate name, asset already replaced…) — routes answer 409. */
export class AssetConflictError extends Error {}

/** The viewer does not handle this asset department — routes answer 403. */
export class AssetForbiddenError extends Error {}

function rethrow(error: unknown): never {
  const code = (error as { parent?: { code?: string }; original?: { code?: string } })?.parent?.code ?? (error as { original?: { code?: string } })?.original?.code;
  if (code === '42P01') throw new AssetsUnavailableError();
  if (code === '23505') throw new AssetConflictError('That entry already exists.');
  throw error;
}

export async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    rethrow(error);
  }
}

// ---------------------------------------------------------------------------
// Which asset items a viewer may handle: every item (admins, HR Manager), or
// only those of some asset departments (a handler — e.g. IT, Admin). Employees
// are never limited: a handler issues their items to anyone.

export interface AssetScope {
  all: boolean;
  /** Asset Master department names, compared case-insensitively. */
  assetDepartments: string[];
  /** A handler sees only the records they entered themselves (employee_assets.created_by). */
  createdBy?: string;
}

export const ALL_ASSETS: AssetScope = { all: true, assetDepartments: [] };

/** SQL fragment (AND …) limiting `column` (an asset department) to the scope. */
function scopeClause(scope: AssetScope, column: string, r: Record<string, unknown>): string {
  if (scope.all) return '';
  if (!scope.assetDepartments.length) return 'AND false';
  r.scopeDepartments = scope.assetDepartments.map((d) => d.trim().toLowerCase());
  return `AND lower(btrim(${column})) IN (:scopeDepartments)`;
}

// ---------------------------------------------------------------------------
// Asset Master

/** First use in an organization: insert the default list. Never re-seeds once anything exists (deleted rows count too). */
async function ensureMasterSeeded(org: string): Promise<void> {
  const [{ n }] = await select<{ n: number }>('SELECT count(*)::int AS n FROM asset_master WHERE organization_id = :org', { org });
  if (n > 0) return;
  await sequelize.transaction(async (transaction) => {
    for (const [i, item] of DEFAULT_ASSET_MASTER.entries()) {
      await exec(
        `INSERT INTO asset_master (organization_id, department, description, sort_order)
         VALUES (:org, :department, :description, :sort) ON CONFLICT DO NOTHING`,
        { org, department: item.department, description: item.description, sort: i + 1 },
        transaction
      );
    }
  });
}

/** The Asset Master — only the departments in `scope` (a handler sees just their own items). */
export async function listAssetMaster(org: string, includeInactive: boolean, scope: AssetScope = ALL_ASSETS): Promise<AssetMasterItem[]> {
  return guarded(async () => {
    await ensureMasterSeeded(org);
    const r: Record<string, unknown> = { org };
    return select<AssetMasterItem>(
      `SELECT id, department, description, sort_order, is_active FROM asset_master
        WHERE organization_id = :org AND deleted_at IS NULL ${includeInactive ? '' : 'AND is_active'} ${scopeClause(scope, 'department', r)}
        ORDER BY lower(department), sort_order, lower(description)`,
      r
    );
  });
}

/** Distinct asset department names in the Asset Master — the Handlers tab's choices. */
export async function listAssetDepartments(org: string): Promise<string[]> {
  return guarded(async () => {
    await ensureMasterSeeded(org);
    const rows = await select<{ department: string }>(
      `SELECT min(department) AS department FROM asset_master WHERE organization_id = :org AND deleted_at IS NULL GROUP BY lower(btrim(department)) ORDER BY 1`,
      { org }
    );
    return rows.map((row) => row.department);
  });
}

export async function createAssetMaster(org: string, input: AssetMasterInput, by: string): Promise<AssetMasterItem> {
  return guarded(async () => {
    const [row] = await select<AssetMasterItem>(
      `INSERT INTO asset_master (organization_id, department, description, sort_order, created_by)
       VALUES (:org, :department, :description,
               (SELECT COALESCE(max(sort_order), 0) + 1 FROM asset_master WHERE organization_id = :org), :by)
       RETURNING id, department, description, sort_order, is_active`,
      { org, ...input, by }
    );
    return row;
  });
}

export async function updateAssetMaster(org: string, id: string, patch: Partial<AssetMasterInput> & { is_active?: boolean }): Promise<AssetMasterItem | null> {
  return guarded(() =>
    sequelize.transaction(async (transaction) => {
      const [before] = await select<{ department: string }>('SELECT department FROM asset_master WHERE organization_id = :org AND id = :id AND deleted_at IS NULL FOR UPDATE', { org, id }, transaction);
      if (!before) return null;
      const [row] = await select<AssetMasterItem>(
        `UPDATE asset_master SET
            department = COALESCE(:department, department),
            description = COALESCE(:description, description),
            is_active = COALESCE(:active, is_active),
            updated_at = now()
          WHERE organization_id = :org AND id = :id AND deleted_at IS NULL
          RETURNING id, department, description, sort_order, is_active`,
        { org, id, department: patch.department ?? null, description: patch.description ?? null, active: patch.is_active ?? null },
        transaction
      );
      // Handlers are granted by department NAME. A renamed department adds
      // the new name to everyone who handled the old one (the old name stays,
      // so records already issued under it remain visible to them).
      if (row.department.trim().toLowerCase() !== before.department.trim().toLowerCase()) {
        await exec(
          `UPDATE asset_handlers SET asset_departments = asset_departments || to_jsonb(:newName::text), updated_at = now()
            WHERE organization_id = :org AND deleted_at IS NULL
              AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(asset_departments) x WHERE lower(btrim(x)) = lower(btrim(:oldName)))
              AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(asset_departments) x WHERE lower(btrim(x)) = lower(btrim(:newName)))`,
          { org, oldName: before.department, newName: row.department },
          transaction
        );
      }
      return row;
    })
  );
}

/** Soft delete. Issued records keep their own copy of the name, so removing it from the list loses no history. */
export async function deleteAssetMaster(org: string, id: string): Promise<boolean> {
  return guarded(async () => {
    const rows = await select('UPDATE asset_master SET deleted_at = now(), updated_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id', { org, id });
    return rows.length > 0;
  });
}

// ---------------------------------------------------------------------------
// Employees

const EMPLOYEE_COLUMNS = `u.id, COALESCE(u."employeeId", '') AS employee_code, COALESCE(u.name, u.username) AS name,
  COALESCE(u.designation, '') AS designation, COALESCE(NULLIF(u.department, ''), d.name, '') AS department,
  u."departmentId" AS department_id, COALESCE(u.location, '') AS location`;

/** Every active internal employee — the Employee ID dropdown. */
export async function listAssetEmployees(org: string): Promise<AssetEmployee[]> {
  return select<AssetEmployee>(
    `SELECT ${EMPLOYEE_COLUMNS}
       FROM users u LEFT JOIN departments d ON d.id = u."departmentId"
      WHERE u.organization_id = :org AND u.status = 'active' AND u."deletedAt" IS NULL AND u."partnerId" IS NULL
      ORDER BY NULLIF(u."employeeId", '') IS NULL, u."employeeId", name`,
    { org }
  );
}

export async function findAssetEmployee(org: string, id: string): Promise<AssetEmployee | null> {
  const [row] = await select<AssetEmployee>(
    `SELECT ${EMPLOYEE_COLUMNS}
       FROM users u LEFT JOIN departments d ON d.id = u."departmentId"
      WHERE u.organization_id = :org AND u.id = :id AND u.status = 'active' AND u."deletedAt" IS NULL AND u."partnerId" IS NULL`,
    { org, id }
  );
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Employee asset records

const RECORD_COLUMNS = `a.id, a.employee_id, COALESCE(u."employeeId", '') AS employee_code, COALESCE(u.name, u.username) AS employee_name,
  COALESCE(u.designation, '') AS designation, COALESCE(NULLIF(u.department, ''), d.name, '') AS department, COALESCE(u.location, '') AS location,
  a.asset_master_id, a.asset_department, a.asset_description, a.brand_model, a.serial_no, a.condition,
  to_char(a.issue_date, 'YYYY-MM-DD') AS issue_date, to_char(a.handover_date, 'YYYY-MM-DD') AS handover_date,
  a.status, a.replaces_id,
  (SELECT n.id FROM employee_assets n WHERE n.replaces_id = a.id AND n.deleted_at IS NULL AND n.organization_id = a.organization_id LIMIT 1) AS replaced_by_id,
  a.remarks, COALESCE(c.name, c.username, '') AS created_by_name, a.created_at, a.updated_at`;

const RECORD_FROM = `employee_assets a
  JOIN users u ON u.id = a.employee_id
  LEFT JOIN departments d ON d.id = u."departmentId"
  LEFT JOIN users c ON c.id = a.created_by`;

export interface RecordFilters {
  employeeId?: string;
  status?: AssetStatus | 'current';
  assetDepartment?: string;
  department?: string;
  from?: string;
  to?: string;
  q?: string;
}

export async function listEmployeeAssets(org: string, scope: AssetScope, filters: RecordFilters = {}): Promise<EmployeeAssetRecord[]> {
  return guarded(async () => {
    const r: Record<string, unknown> = { org };
    const where = ['a.organization_id = :org', 'a.deleted_at IS NULL'];
    if (filters.employeeId) { where.push('a.employee_id = :employeeId'); r.employeeId = filters.employeeId; }
    if (filters.status === 'current') where.push(`a.status = 'issued'`);
    else if (filters.status) { where.push('a.status = :status'); r.status = filters.status; }
    if (filters.assetDepartment) { where.push('lower(a.asset_department) = lower(:assetDepartment)'); r.assetDepartment = filters.assetDepartment; }
    if (filters.department) { where.push(`lower(COALESCE(NULLIF(u.department, ''), d.name, '')) = lower(:department)`); r.department = filters.department; }
    if (filters.from) { where.push('a.issue_date >= :from'); r.from = filters.from; }
    if (filters.to) { where.push('a.issue_date <= :to'); r.to = filters.to; }
    if (filters.q) {
      where.push(`(u.name ILIKE :q OR u."employeeId" ILIKE :q OR a.asset_description ILIKE :q OR a.brand_model ILIKE :q OR a.serial_no ILIKE :q)`);
      r.q = `%${filters.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    }
    return select<EmployeeAssetRecord>(
      `SELECT ${RECORD_COLUMNS} FROM ${RECORD_FROM}
        WHERE ${where.join(' AND ')} ${recordScopeClause(scope, r)}
        ORDER BY NULLIF(u."employeeId", '') IS NULL, u."employeeId", employee_name, a.issue_date DESC, a.created_at DESC`,
      r
    );
  });
}

export async function findEmployeeAsset(org: string, id: string, scope: AssetScope): Promise<EmployeeAssetRecord | null> {
  return guarded(async () => {
    const r: Record<string, unknown> = { org, id };
    const [row] = await select<EmployeeAssetRecord>(
      `SELECT ${RECORD_COLUMNS} FROM ${RECORD_FROM}
        WHERE a.organization_id = :org AND a.id = :id AND a.deleted_at IS NULL ${recordScopeClause(scope, r)}`,
      r
    );
    return row ?? null;
  });
}

/** Records only: also limits a handler to the entries they created. */
function recordScopeClause(scope: AssetScope, r: Record<string, unknown>): string {
  const own = scope.createdBy ? ' AND a.created_by = :scopeCreatedBy' : '';
  if (scope.createdBy) r.scopeCreatedBy = scope.createdBy;
  return `${scopeClause(scope, 'a.asset_department', r)}${own}`;
}

/** The Asset Master rows named, keyed by id; throws if any is missing or outside the viewer's asset departments. */
async function masterRows(org: string, ids: string[], scope: AssetScope, transaction: Transaction): Promise<Map<string, AssetMasterItem>> {
  const rows = await select<AssetMasterItem>(
    'SELECT id, department, description, sort_order, is_active FROM asset_master WHERE organization_id = :org AND id IN (:ids) AND deleted_at IS NULL',
    { org, ids: [...new Set(ids)] },
    transaction
  );
  const map = new Map(rows.map((m) => [m.id, m]));
  for (const id of ids) if (!map.has(id)) throw new AssetConflictError('That asset is no longer in the Asset Master — pick another.');
  if (!scope.all) {
    const allowed = new Set(scope.assetDepartments.map((d) => d.trim().toLowerCase()));
    for (const m of map.values()) {
      if (!allowed.has(m.department.trim().toLowerCase())) throw new AssetForbiddenError(`You do not handle ${m.department} assets.`);
    }
  }
  return map;
}

async function insertRecord(org: string, employeeId: string, item: AssetItemInput, master: AssetMasterItem, by: string, replacesId: string | null, transaction: Transaction): Promise<string> {
  const [row] = await select<{ id: string }>(
    `INSERT INTO employee_assets (organization_id, employee_id, asset_master_id, asset_department, asset_description,
        brand_model, serial_no, condition, issue_date, handover_date, status, replaces_id, remarks, created_by, updated_by)
     VALUES (:org, :employeeId, :masterId, :department, :description, :brandModel, :serialNo, :condition,
        :issueDate, :handoverDate, :status, :replacesId, :remarks, :by, :by)
     RETURNING id`,
    {
      org, employeeId, masterId: master.id, department: master.department, description: master.description,
      brandModel: item.brandModel, serialNo: item.serialNo, condition: item.condition, issueDate: item.issueDate,
      handoverDate: item.handoverDate, status: item.handoverDate ? 'returned' : 'issued', replacesId, remarks: item.remarks, by
    },
    transaction
  );
  return row.id;
}

/** Assign several assets to one employee in one go. Returns the new record ids. */
export async function createEmployeeAssets(org: string, employeeId: string, items: AssetItemInput[], by: string, scope: AssetScope): Promise<string[]> {
  return guarded(() =>
    sequelize.transaction(async (transaction) => {
      const masters = await masterRows(org, items.map((i) => i.assetMasterId), scope, transaction);
      const ids: string[] = [];
      for (const item of items) ids.push(await insertRecord(org, employeeId, item, masters.get(item.assetMasterId)!, by, null, transaction));
      return ids;
    })
  );
}

/**
 * Correct a record's details, or record its handover (return). A replaced
 * record stays replaced and must keep a handover date.
 */
export async function updateEmployeeAsset(org: string, id: string, item: AssetItemInput, by: string, scope: AssetScope): Promise<void> {
  return guarded(() =>
    sequelize.transaction(async (transaction) => {
      const [current] = await select<{ status: AssetStatus }>(
        'SELECT status FROM employee_assets WHERE organization_id = :org AND id = :id AND deleted_at IS NULL FOR UPDATE',
        { org, id },
        transaction
      );
      if (!current) throw new AssetConflictError('This asset record no longer exists.');
      if (current.status === 'replaced' && !item.handoverDate) throw new AssetConflictError('A replaced asset must keep its handover date.');
      const master = (await masterRows(org, [item.assetMasterId], scope, transaction)).get(item.assetMasterId)!;
      const status: AssetStatus = current.status === 'replaced' ? 'replaced' : item.handoverDate ? 'returned' : 'issued';
      await exec(
        `UPDATE employee_assets SET asset_master_id = :masterId, asset_department = :department, asset_description = :description,
            brand_model = :brandModel, serial_no = :serialNo, condition = :condition, issue_date = :issueDate,
            handover_date = :handoverDate, status = :status, remarks = :remarks, updated_by = :by, updated_at = now()
          WHERE organization_id = :org AND id = :id`,
        {
          org, id, masterId: master.id, department: master.department, description: master.description,
          brandModel: item.brandModel, serialNo: item.serialNo, condition: item.condition, issueDate: item.issueDate,
          handoverDate: item.handoverDate, status, remarks: item.remarks, by
        },
        transaction
      );
    })
  );
}

/**
 * Replacement / re-issue: the old record is closed — status 'replaced', its
 * handover date set to the new issue date unless it already had one — and a
 * NEW record is created for the same employee pointing back at it. The old
 * record's asset details are never changed, so the history stays intact.
 */
export async function replaceEmployeeAsset(org: string, id: string, item: AssetItemInput, by: string, scope: AssetScope): Promise<string> {
  return guarded(() =>
    sequelize.transaction(async (transaction) => {
      const [old] = await select<{ employee_id: string; status: AssetStatus; issue_date: string; handover_date: string | null }>(
        `SELECT employee_id, status, to_char(issue_date, 'YYYY-MM-DD') AS issue_date, to_char(handover_date, 'YYYY-MM-DD') AS handover_date
           FROM employee_assets WHERE organization_id = :org AND id = :id AND deleted_at IS NULL FOR UPDATE`,
        { org, id },
        transaction
      );
      if (!old) throw new AssetConflictError('This asset record no longer exists.');
      if (old.status === 'replaced') throw new AssetConflictError('This asset has already been replaced.');
      if (item.issueDate < old.issue_date) throw new AssetConflictError('The new issue date cannot be before the original issue date.');
      const handover = old.handover_date ?? item.issueDate;
      await exec(
        `UPDATE employee_assets SET status = 'replaced', handover_date = :handover, updated_by = :by, updated_at = now()
          WHERE organization_id = :org AND id = :id`,
        { org, id, handover, by },
        transaction
      );
      const master = (await masterRows(org, [item.assetMasterId], scope, transaction)).get(item.assetMasterId)!;
      return insertRecord(org, old.employee_id, item, master, by, id, transaction);
    })
  );
}

/**
 * Remove a record entered by mistake (soft delete). If it was a replacement,
 * the record it replaced goes back to 'returned' — its handover date stays.
 */
export async function deleteEmployeeAsset(org: string, id: string, by: string): Promise<boolean> {
  return guarded(() =>
    sequelize.transaction(async (transaction) => {
      const [row] = await select<{ replaces_id: string | null }>(
        `UPDATE employee_assets SET deleted_at = now(), updated_by = :by, updated_at = now()
          WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING replaces_id`,
        { org, id, by },
        transaction
      );
      if (!row) return false;
      if (row.replaces_id) {
        await exec(
          `UPDATE employee_assets SET status = 'returned', updated_by = :by, updated_at = now()
            WHERE organization_id = :org AND id = :prev AND status = 'replaced'
              AND NOT EXISTS (SELECT 1 FROM employee_assets n WHERE n.replaces_id = :prev AND n.deleted_at IS NULL)`,
          { org, prev: row.replaces_id, by },
          transaction
        );
      }
      return true;
    })
  );
}

// ---------------------------------------------------------------------------
// Handlers

const HANDLER_SELECT = `SELECT h.id, h.user_id, COALESCE(u.name, u.username) AS user_name, u.username, h.asset_departments
  FROM asset_handlers h JOIN users u ON u.id = h.user_id AND h.deleted_at IS NULL`;

export async function listAssetHandlers(org: string): Promise<AssetHandler[]> {
  return guarded(() => select<AssetHandler>(`${HANDLER_SELECT} WHERE h.organization_id = :org AND u."deletedAt" IS NULL ORDER BY user_name`, { org }));
}

/** The handler grant for a signed-in username, if any. Missing tables = no grant (the module just isn't set up). */
export async function findAssetHandlerByUsername(org: string, username: string): Promise<AssetHandler | null> {
  try {
    const [row] = await select<AssetHandler>(
      `${HANDLER_SELECT} WHERE h.organization_id = :org AND u.username = :username AND u.status = 'active' AND u."deletedAt" IS NULL`,
      { org, username }
    );
    return row ?? null;
  } catch (error) {
    const code = (error as { parent?: { code?: string } })?.parent?.code;
    if (code === '42P01') return null;
    throw error;
  }
}

export async function saveAssetHandler(org: string, input: HandlerInput, by: string, id?: string): Promise<void> {
  return guarded(async () => {
    const [user] = await select('SELECT id FROM users WHERE organization_id = :org AND id = :userId AND "deletedAt" IS NULL AND "partnerId" IS NULL', { org, userId: input.userId });
    if (!user) throw new AssetConflictError('That person is not an employee of this organization.');
    const values = { org, userId: input.userId, departments: JSON.stringify(input.assetDepartments), by };
    if (id) {
      const rows = await select(
        `UPDATE asset_handlers SET user_id = :userId, asset_departments = CAST(:departments AS jsonb), updated_at = now()
          WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`,
        { ...values, id }
      );
      if (!rows.length) throw new AssetConflictError('This handler no longer exists.');
      return;
    }
    const [existing] = await select('SELECT id FROM asset_handlers WHERE organization_id = :org AND user_id = :userId AND deleted_at IS NULL', { org, userId: input.userId });
    if (existing) throw new AssetConflictError('This person is already an asset handler — edit their entry instead.');
    await exec(
      `INSERT INTO asset_handlers (organization_id, user_id, asset_departments, created_by)
       VALUES (:org, :userId, CAST(:departments AS jsonb), :by)`,
      values
    );
  });
}

export async function deleteAssetHandler(org: string, id: string): Promise<boolean> {
  return guarded(async () => (await select('UPDATE asset_handlers SET deleted_at = now(), updated_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id', { org, id })).length > 0);
}
