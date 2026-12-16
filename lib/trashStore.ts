import { Model, ModelStatic, Op, QueryTypes, Transaction } from 'sequelize';
import { db, isUuid, sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { LogAuditInput, logAudit, logAuditMany } from './auditLogStore';
import { UserRole } from './types';
import { upsertCustomModuleTile } from './moduleConfigStore';
import {
  DELETED_TOGETHER_SECONDS,
  FkDeleteRule,
  RESTORE_ONLY_TYPES,
  ReferenceCount,
  RestoreOnlyTypeConfig,
  TRASH_BULK_LIMIT,
  TRASH_TYPES,
  TrashTypeConfig,
  planPurge,
  purgeCutoff,
  trashDisplayName
} from './trashRules';

// Trash / Deleted records — the database half. The allow-list and the purge
// guard's decision logic are pure and live in lib/trashRules.ts; this file
// only gathers the facts (rows, foreign keys, reference counts) and acts.

const SCHEMA = process.env.DATABASE_SCHEMA || 'public';

function trashError(message: string): Error {
  // apiErrorResponse (lib/apiError.ts) turns this name into a 409 with the
  // message intact — a refusal written for the admin, not a server fault.
  const err = new Error(message);
  err.name = 'ConflictError';
  return err;
}

function notFound(): Error {
  const err = new Error('Record not found');
  err.name = 'TrashNotFound';
  return err;
}

export function isTrashNotFound(error: unknown): boolean {
  return error instanceof Error && error.name === 'TrashNotFound';
}

function modelFor(config: TrashTypeConfig): ModelStatic<Model> {
  const model = db[config.model] as ModelStatic<Model> | undefined;
  if (!model) throw new Error(`Model ${config.model} is not loaded`);
  return model;
}

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const qualified = (table: string): string => `${quoteIdent(SCHEMA)}.${quoteIdent(table)}`;

function iso(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

export interface TrashTypeSummary {
  key: string;
  label: string;
  count: number;
  /** false for restore-only types (RESTORE_ONLY_TYPES): they can be restored, never purged. */
  purgeable: boolean;
}

/** Either kind of type the Trash page can list and restore. */
export type AnyTrashType = TrashTypeConfig | RestoreOnlyTypeConfig;

const isRestoreOnly = (config: AnyTrashType): config is RestoreOnlyTypeConfig => !('model' in config);

export interface TrashRow {
  id: string;
  name: string;
  deletedAt: string;
  createdAt: string;
  /** From the audit trail when the delete was logged; '' otherwise. */
  deletedBy: string;
  /** e.g. "Project: Acme HQ" — the record's parent, when it has one. */
  context: string;
}

export interface TrashPage {
  type: string;
  label: string;
  rows: TrashRow[];
  total: number;
  page: number;
  pageSize: number;
  purgeable: boolean;
}

const deletedWhere = () => ({ deletedAt: { [Op.ne]: null } });

/** Every allow-listed type with how many soft-deleted rows it holds. */
export async function listTrashTypes(): Promise<TrashTypeSummary[]> {
  const purgeable = await Promise.all(
    TRASH_TYPES.map(async (t) => {
      let count = 0;
      try {
        count = await modelFor(t).count({ where: deletedWhere() as never, paranoid: false });
      } catch (error) {
        // One broken table must not take the whole picker down.
        console.error(`[trash] count failed for ${t.key}`, error);
      }
      return { key: t.key, label: t.label, count, purgeable: true };
    })
  );
  const orgId = await sqlOrgId('trash types');
  const restoreOnly = await Promise.all(
    RESTORE_ONLY_TYPES.map(async (t) => {
      try {
        const [row] = await sequelize.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${qualified(t.table)} WHERE organization_id = :orgId AND ${quoteIdent(t.deletedColumn)} IS NOT NULL`,
          { replacements: { orgId }, type: QueryTypes.SELECT }
        );
        return { key: t.key, label: t.label, count: Number(row?.n ?? 0), purgeable: false };
      } catch (error) {
        // Usually the soft-delete migration has not run yet — leave the type out.
        console.error(`[trash] count failed for ${t.key}`, error);
        return null;
      }
    })
  );
  return [...purgeable, ...restoreOnly.filter((t): t is TrashTypeSummary => t !== null)].sort((a, b) => a.label.localeCompare(b.label));
}

// Who deleted it — only knowable when the delete route wrote an audit row
// (most do). Newest matching row per record wins.
async function deletedByLookup(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const rows = await db.AuditLog.findAll({
    where: { entity_id: { [Op.in]: ids }, action: { [Op.iLike]: '%delet%' } } as never,
    attributes: ['entity_id', 'by', 'at'],
    order: [['at', 'DESC']]
  });
  for (const r of rows) {
    const plain = r.get({ plain: true }) as Record<string, unknown>;
    const id = String(plain.entity_id);
    if (!out.has(id)) out.set(id, String(plain.by ?? ''));
  }
  return out;
}

async function parentLookup(config: TrashTypeConfig, rows: Record<string, unknown>[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const parent = config.parent;
  if (!parent) return out;
  const ids = [...new Set(rows.map((r) => r[parent.column]).filter((v): v is string => typeof v === 'string' && isUuid(v)))];
  if (!ids.length) return out;
  const model = db[parent.model] as ModelStatic<Model> | undefined;
  if (!model) return out;
  const parents = await model.findAll({ where: { id: { [Op.in]: ids } } as never, paranoid: false });
  for (const p of parents) {
    const plain = p.get({ plain: true }) as Record<string, unknown>;
    const name = parent.display(plain) || String(plain.id).slice(0, 8);
    out.set(String(plain.id), `${parent.label}: ${name}${plain.deletedAt ? ' (deleted)' : ''}`);
  }
  return out;
}

export async function listTrash(config: AnyTrashType, page: number, pageSize: number): Promise<TrashPage> {
  if (isRestoreOnly(config)) return listRestoreOnly(config, page, pageSize);
  const { count, rows } = await modelFor(config).findAndCountAll({
    where: deletedWhere() as never,
    paranoid: false,
    order: [['deletedAt', 'DESC']],
    limit: pageSize,
    offset: (page - 1) * pageSize
  });
  const plain = rows.map((r) => r.get({ plain: true }) as Record<string, unknown>);
  const [deletedBy, parents] = await Promise.all([
    deletedByLookup(plain.map((r) => String(r.id))),
    parentLookup(config, plain)
  ]);
  return {
    type: config.key,
    label: config.label,
    total: count,
    page,
    pageSize,
    purgeable: true,
    rows: plain.map((r) => ({
      id: String(r.id),
      name: trashDisplayName(config, r),
      deletedAt: iso(r.deletedAt),
      createdAt: iso(r.createdAt),
      deletedBy: deletedBy.get(String(r.id)) ?? '',
      context: config.parent ? parents.get(String(r[config.parent.column])) ?? '' : ''
    }))
  };
}

async function findDeleted(config: TrashTypeConfig, id: string, transaction?: Transaction): Promise<Model> {
  if (!isUuid(id)) throw notFound();
  const row = await modelFor(config).findByPk(id, { paranoid: false, transaction });
  if (!row) throw notFound();
  if (!row.get('deletedAt')) throw trashError('This record is not deleted, so it is not in the trash. Nothing was changed.');
  return row;
}

export interface TrashActionResult {
  id: string;
  name: string;
  /** What else came back with it, for the audit trail — e.g. "Also restored 4 entries of that month." */
  extra?: string;
}

export async function restoreTrash(config: AnyTrashType, id: string): Promise<TrashActionResult> {
  if (isRestoreOnly(config)) return restoreRestoreOnly(config, id);
  const row = await findDeleted(config, id);
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const name = trashDisplayName(config, plain);

  // Bringing back a child whose parent is still in the trash would leave it
  // pointing at something no screen shows. Restore the parent first.
  const parent = config.parent;
  const parentId = parent ? plain[parent.column] : null;
  if (parent && typeof parentId === 'string' && isUuid(parentId)) {
    const parentModel = db[parent.model] as ModelStatic<Model> | undefined;
    const parentRow = parentModel ? await parentModel.findByPk(parentId, { paranoid: false }) : null;
    if (parentRow && parentRow.get('deletedAt')) {
      const parentName = parent.display(parentRow.get({ plain: true }) as Record<string, unknown>) || parentId.slice(0, 8);
      throw trashError(`Its ${parent.label.toLowerCase()} "${parentName}" is also deleted. Restore that first.`);
    }
  }

  try {
    await row.restore();
  } catch (error) {
    if (error instanceof Error && error.name === 'SequelizeUniqueConstraintError') {
      throw trashError('A live record already uses the same unique value (for example the same number or SKU), so this one cannot be restored.');
    }
    throw error;
  }
  // Deleting a custom module removed its sidebar tile (a module_configs row),
  // so bring the tile back too, or the restored module has no way in.
  if (config.key === 'custom_module') {
    await upsertCustomModuleTile({
      key: String(plain.key ?? ''),
      label: String(plain.name ?? ''),
      icon: String(plain.icon ?? ''),
      section: String(plain.section ?? ''),
      enabled: plain.enabled !== false
    });
  }
  return { id, name };
}

// ---------------------------------------------------------------------------
// Restore-only types: raw SQL, always limited to the current organization.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

function restoreOnlySelect(config: RestoreOnlyTypeConfig): string {
  const user = config.userColumn;
  return user
    ? `SELECT t.*, COALESCE(u.name, u.username) AS _user_name FROM ${qualified(config.table)} t
         LEFT JOIN ${qualified('users')} u ON u.id::text = t.${quoteIdent(user)}::text`
    : `SELECT t.* FROM ${qualified(config.table)} t`;
}

async function restoreOnlyParents(config: RestoreOnlyTypeConfig, rows: Row[], orgId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const parent = config.parent;
  if (!parent) return out;
  const ids = [...new Set(rows.map((r) => r[parent.column]).filter((v): v is string => typeof v === 'string' && isUuid(v)))];
  if (!ids.length) return out;
  const parents = await sequelize.query<Row>(
    `SELECT * FROM ${qualified(parent.table)} WHERE id IN (:ids) AND organization_id = :orgId`,
    { replacements: { ids, orgId }, type: QueryTypes.SELECT }
  );
  for (const p of parents) {
    const name = parent.display(p) || String(p.id).slice(0, 8);
    out.set(String(p.id), `${parent.label}: ${name}${p[parent.deletedColumn] ? ' (deleted)' : ''}`);
  }
  return out;
}

async function listRestoreOnly(config: RestoreOnlyTypeConfig, page: number, pageSize: number): Promise<TrashPage> {
  const orgId = await sqlOrgId('trash list');
  const del = `t.${quoteIdent(config.deletedColumn)}`;
  const where = `WHERE t.organization_id = :orgId AND ${del} IS NOT NULL`;
  const [countRow] = await sequelize.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${qualified(config.table)} t ${where}`, {
    replacements: { orgId },
    type: QueryTypes.SELECT
  });
  const rows = await sequelize.query<Row>(`${restoreOnlySelect(config)} ${where} ORDER BY ${del} DESC LIMIT :limit OFFSET :offset`, {
    replacements: { orgId, limit: pageSize, offset: (page - 1) * pageSize },
    type: QueryTypes.SELECT
  });
  const [deletedBy, parents] = await Promise.all([deletedByLookup(rows.map((r) => String(r.id))), restoreOnlyParents(config, rows, orgId)]);
  return {
    type: config.key,
    label: config.label,
    total: Number(countRow?.n ?? 0),
    page,
    pageSize,
    purgeable: false,
    rows: rows.map((r) => ({
      id: String(r.id),
      name: trashDisplayName(config, r),
      deletedAt: iso(r[config.deletedColumn]),
      createdAt: iso(r[config.createdColumn]),
      deletedBy: deletedBy.get(String(r.id)) ?? '',
      context: config.parent ? parents.get(String(r[config.parent.column])) ?? '' : ''
    }))
  };
}

/** SQL: `column` was stamped within DELETED_TOGETHER_SECONDS of :at. */
const deletedTogether = (column: string): string =>
  `${quoteIdent(column)} BETWEEN CAST(:at AS timestamptz) - make_interval(secs => ${DELETED_TOGETHER_SECONDS}) AND CAST(:at AS timestamptz) + make_interval(secs => ${DELETED_TOGETHER_SECONDS})`;

async function restoreOnlyQuery<T extends object = Row>(sql: string, replacements: Row, transaction: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
}

/** Mode-specific checks and companion restores. Runs inside the restore transaction, before the row itself is restored. */
async function restoreCompanions(config: RestoreOnlyTypeConfig, row: Row, orgId: string, transaction: Transaction): Promise<string> {
  const at = row[config.deletedColumn];
  switch (config.restoreMode) {
    case 'reimbursement': {
      if (row.is_admin_entry && row.admin_note) {
        const live = await restoreOnlyQuery(
          'SELECT 1 FROM reimbursements WHERE organization_id = :orgId AND is_admin_entry AND admin_note = :note AND deleted_at IS NULL LIMIT 1',
          { orgId, note: row.admin_note },
          transaction
        );
        if (live.length) throw trashError('This admin expense batch was edited or re-created after this entry was deleted, so the old version cannot be restored.');
        const back = await restoreOnlyQuery(
          `UPDATE reimbursements SET deleted_at = NULL, updated_at = now()
            WHERE organization_id = :orgId AND is_admin_entry AND admin_note = :note AND id <> :id AND ${deletedTogether('deleted_at')} RETURNING id`,
          { orgId, note: row.admin_note, id: row.id, at },
          transaction
        );
        return back.length ? `Also restored ${back.length} other entr${back.length === 1 ? 'y' : 'ies'} of the same batch.` : '';
      }
      const sheet = await restoreOnlyQuery(
        `SELECT 1 FROM reimbursement_sheets
          WHERE organization_id = :orgId AND created_by = :createdBy AND deleted_at IS NULL
            AND year = EXTRACT(YEAR FROM CAST(:date AS date))::int AND month = EXTRACT(MONTH FROM CAST(:date AS date))::int LIMIT 1`,
        { orgId, createdBy: row.created_by, date: row.date },
        transaction
      );
      if (sheet.length) throw trashError('That month already has a reimbursement sheet, so restoring this entry would change a sheet that has been filed.');
      return '';
    }
    case 'reimbursement_sheet': {
      const year = Number(row.year);
      const month = Number(row.month);
      const start = `${year}-${String(month).padStart(2, '0')}-01`;
      const end = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
      const back = await restoreOnlyQuery(
        `UPDATE reimbursements SET deleted_at = NULL, updated_at = now()
          WHERE organization_id = :orgId AND created_by = :createdBy AND is_admin_entry = false
            AND date >= CAST(:start AS date) AND date < CAST(:end AS date) AND ${deletedTogether('deleted_at')} RETURNING id`,
        { orgId, createdBy: row.created_by, start, end, at },
        transaction
      );
      return back.length ? `Also restored ${back.length} entr${back.length === 1 ? 'y' : 'ies'} of that month.` : '';
    }
    case 'celebration_category': {
      const back = await restoreOnlyQuery(
        `UPDATE company_celebrations SET deleted_at = NULL, updated_at = now()
          WHERE organization_id = :orgId AND category = :key AND ${deletedTogether('deleted_at')} RETURNING id`,
        { orgId, key: row.key, at },
        transaction
      );
      return back.length ? `Also restored ${back.length} photo${back.length === 1 ? '' : 's'}/video${back.length === 1 ? '' : 's'} in it.` : '';
    }
    case 'celebration_item': {
      const folders = await restoreOnlyQuery<{ live: boolean; hidden: boolean | null }>(
        `SELECT (deleted_at IS NULL) AS live, hidden FROM company_celebration_categories WHERE organization_id = :orgId AND key = :key`,
        { orgId, key: row.category },
        transaction
      );
      const live = folders.find((f) => f.live);
      if (live?.hidden) throw trashError('The folder this was in has been deleted (hidden). Restore is not possible until the folder is back.');
      if (!live && folders.length) throw trashError('The folder this was in is also deleted. Restore that folder first.');
      return '';
    }
    case 'employee_asset': {
      if (!row.replaces_id) return '';
      const other = await restoreOnlyQuery(
        'SELECT 1 FROM employee_assets WHERE organization_id = :orgId AND replaces_id = :prev AND id <> :id AND deleted_at IS NULL LIMIT 1',
        { orgId, prev: row.replaces_id, id: row.id },
        transaction
      );
      if (other.length) throw trashError('The asset this one replaced has since been replaced by another record, so this one cannot come back.');
      await restoreOnlyQuery(
        `UPDATE employee_assets SET status = 'replaced', updated_at = now()
          WHERE organization_id = :orgId AND id = :prev AND status = 'returned' RETURNING id`,
        { orgId, prev: row.replaces_id },
        transaction
      );
      return '';
    }
    default:
      return '';
  }
}

async function restoreRestoreOnly(config: RestoreOnlyTypeConfig, id: string): Promise<TrashActionResult> {
  if (!isUuid(id)) throw notFound();
  const orgId = await sqlOrgId('trash restore');
  const del = quoteIdent(config.deletedColumn);
  try {
    return await sequelize.transaction(async (transaction) => {
      const [row] = await restoreOnlyQuery(`${restoreOnlySelect(config)} WHERE t.id = :id AND t.organization_id = :orgId FOR UPDATE OF t`, { id, orgId }, transaction);
      if (!row) throw notFound();
      if (!row[config.deletedColumn]) throw trashError('This record is not deleted, so it is not in the trash. Nothing was changed.');
      const name = trashDisplayName(config, row);

      const parent = config.parent;
      const parentId = parent ? row[parent.column] : null;
      if (parent && typeof parentId === 'string' && isUuid(parentId)) {
        const [p] = await restoreOnlyQuery(`SELECT * FROM ${qualified(parent.table)} WHERE id = :parentId AND organization_id = :orgId`, { parentId, orgId }, transaction);
        if (p && p[parent.deletedColumn]) {
          throw trashError(`Its ${parent.label.toLowerCase()} "${parent.display(p) || parentId.slice(0, 8)}" is also deleted. Restore that first.`);
        }
      }

      const extra = await restoreCompanions(config, row, orgId, transaction);
      await sequelize.query(`UPDATE ${qualified(config.table)} SET ${del} = NULL WHERE id = :id AND organization_id = :orgId`, {
        replacements: { id, orgId },
        transaction
      });
      return { id, name, ...(extra ? { extra } : {}) };
    });
  } catch (error) {
    const code = (error as { parent?: { code?: string } }).parent?.code;
    if ((error instanceof Error && error.name === 'SequelizeUniqueConstraintError') || code === '23505') {
      throw trashError('A live record already uses the same unique value (for example the same name, number or month), so this one cannot be restored.');
    }
    throw error;
  }
}

interface FkRow {
  child_table: string;
  child_column: string;
  rule: FkDeleteRule;
  has_deleted_at: string | null;
  /** Whether the child table carries organization_id (tenant table) — global tables don't. */
  has_org: boolean;
}

// Every single-column foreign key in the schema that points at this table,
// straight from pg_constraint — so a table added later is guarded without
// anyone remembering to list it here. Catalog metadata, not tenant data, so
// this query is deliberately not organization-scoped.
async function referencingKeys(table: string, transaction?: Transaction): Promise<FkRow[]> {
  return sequelize.query<FkRow>(
    `SELECT cl.relname AS child_table,
            a.attname AS child_column,
            con.confdeltype AS rule,
            (SELECT c.column_name FROM information_schema.columns c
              WHERE c.table_schema = :schema AND c.table_name = cl.relname
                AND c.column_name IN ('deleted_at', 'deletedAt') LIMIT 1) AS has_deleted_at,
            EXISTS (SELECT 1 FROM information_schema.columns c
              WHERE c.table_schema = :schema AND c.table_name = cl.relname
                AND c.column_name = 'organization_id') AS has_org
       FROM pg_constraint con
       JOIN pg_class ct ON ct.oid = con.confrelid
       JOIN pg_namespace n ON n.oid = ct.relnamespace
       JOIN pg_class cl ON cl.oid = con.conrelid
       JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
      WHERE con.contype = 'f' AND n.nspname = :schema AND ct.relname = :table`,
    { replacements: { schema: SCHEMA, table }, type: QueryTypes.SELECT, transaction }
  );
}

// Child rows are counted (and, on purge, deleted) only within the current
// organization — orgFilter() for a tenant child table, nothing for a global
// one (no organization_id column there).
const orgFilter = (hasOrg: boolean): string => (hasOrg ? ' AND organization_id = :orgId' : '');

async function countReferences(
  table: string,
  id: string,
  orgId: string,
  transaction?: Transaction
): Promise<{ refs: ReferenceCount[]; orgScoped: Set<string> }> {
  const keys = await referencingKeys(table, transaction);
  const out: ReferenceCount[] = [];
  const orgScoped = new Set<string>();
  for (const k of keys) {
    if (k.has_org) orgScoped.add(k.child_table);
    const deletedCol = k.has_deleted_at;
    const where = `${quoteIdent(k.child_column)} = :id${orgFilter(k.has_org)}`;
    const sql = deletedCol
      ? `SELECT COUNT(*) FILTER (WHERE ${quoteIdent(deletedCol)} IS NULL)::int AS live,
                COUNT(*) FILTER (WHERE ${quoteIdent(deletedCol)} IS NOT NULL)::int AS soft
           FROM ${qualified(k.child_table)} WHERE ${where}`
      : `SELECT COUNT(*)::int AS live, 0 AS soft FROM ${qualified(k.child_table)} WHERE ${where}`;
    const [row] = await sequelize.query<{ live: number; soft: number }>(sql, { replacements: { id, orgId }, type: QueryTypes.SELECT, transaction });
    out.push({ table: k.child_table, column: k.child_column, rule: k.rule, live: Number(row?.live ?? 0), softDeleted: Number(row?.soft ?? 0) });
  }
  return { refs: out, orgScoped };
}

export interface PurgeResult extends TrashActionResult {
  /** Owned child rows removed with it, e.g. ["project notes (3)"]. */
  cascaded: string[];
}

/** Hard-deletes one soft-deleted record after the reference guard passes. Throws ConflictError when refused. */
export async function purgeTrash(config: TrashTypeConfig, id: string): Promise<PurgeResult> {
  try {
    return await purgeInTransaction(config, id);
  } catch (error) {
    // The guard covers every FK pointing at the record itself; this catches
    // the rarer case of something pointing at one of its owned children.
    // The transaction has rolled back, so nothing was removed.
    if (error instanceof Error && error.name === 'SequelizeForeignKeyConstraintError') {
      const table = (error as Error & { table?: string }).table;
      throw trashError(`Cannot permanently delete this record: other records${table ? ` in ${table.replace(/_/g, ' ')}` : ''} still depend on it or on its details. Nothing was removed.`);
    }
    throw error;
  }
}

async function purgeInTransaction(config: TrashTypeConfig, id: string): Promise<PurgeResult> {
  const orgId = await sqlOrgId('trash purge');
  return sequelize.transaction(async (transaction) => {
    // findDeleted goes through the model, so the tenant hooks already limit it
    // to this organization's rows — another org's id reads as not found.
    const row = await findDeleted(config, id, transaction);
    const name = trashDisplayName(config, row.get({ plain: true }) as Record<string, unknown>);
    const { refs, orgScoped } = await countReferences(config.table, id, orgId, transaction);
    const plan = planPurge(config, refs);
    if (!plan.ok) throw trashError(`Cannot permanently delete "${name}": ${plan.blockers.join(' ')}`);

    for (const child of plan.cascade) {
      await sequelize.query(`DELETE FROM ${qualified(child.table)} WHERE ${quoteIdent(child.column)} = :id${orgFilter(orgScoped.has(child.table))}`, {
        replacements: { id, orgId },
        transaction
      });
    }
    await row.destroy({ force: true, transaction });
    return { id, name, cascaded: plan.cascade.map((c) => `${c.table.replace(/_/g, ' ')} (${c.rows})`) };
  });
}

export interface TrashActor {
  username: string;
  role: UserRole;
  ip: string;
}

// Every restore and purge leaves an audit row — a purge is irreversible, so
// the trail is the only record that the row ever existed. entity_type is
// 'trash' (filterable on the Audit Log page); the type, id and name are in
// the row itself so it still reads correctly after the record is gone.
export function trashAuditEntry(actor: TrashActor, config: AnyTrashType, kind: 'restore' | 'purge', result: TrashActionResult & { cascaded?: string[] }, note = ''): LogAuditInput {
  const typeLabel = config.label.replace(/s$/, '');
  const cascaded = (result.cascaded?.length ? ` Also removed: ${result.cascaded.join(', ')}.` : '') + (result.extra ? ` ${result.extra}` : '');
  return {
    by: actor.username,
    role: actor.role,
    entityType: 'trash',
    entityId: result.id,
    action: kind === 'restore' ? `Restored ${typeLabel} from trash: ${result.name}` : `Permanently deleted ${typeLabel}: ${result.name}`,
    previousStatus: 'deleted',
    newStatus: kind === 'restore' ? 'restored' : 'purged',
    remarks: `type=${config.key}; id=${result.id}; name=${result.name}.${cascaded}${note ? ` ${note}` : ''}`,
    ip: actor.ip
  };
}

export async function auditTrashAction(actor: TrashActor, config: AnyTrashType, kind: 'restore' | 'purge', result: TrashActionResult & { cascaded?: string[] }, note = ''): Promise<void> {
  await logAudit(trashAuditEntry(actor, config, kind, result, note));
}

export async function auditTrashBulk(actor: TrashActor, config: TrashTypeConfig, results: PurgeResult[], note: string): Promise<void> {
  await logAuditMany(results.map((r) => trashAuditEntry(actor, config, 'purge', r, note)));
}

export interface BulkPurgeResult {
  purged: PurgeResult[];
  skipped: { id: string; name: string; reason: string }[];
  /** True when more matching rows remain than one request handles. */
  more: boolean;
}

/** Purges every row of one type deleted more than `days` days ago, one guarded transaction per row. */
export async function purgeTrashOlderThan(config: TrashTypeConfig, days: number, now: Date = new Date()): Promise<BulkPurgeResult> {
  const cutoff = purgeCutoff(days, now);
  const candidates = await modelFor(config).findAll({
    where: { deletedAt: { [Op.ne]: null, [Op.lt]: cutoff } } as never,
    paranoid: false,
    order: [['deletedAt', 'ASC']],
    limit: TRASH_BULK_LIMIT + 1
  });
  const more = candidates.length > TRASH_BULK_LIMIT;
  const result: BulkPurgeResult = { purged: [], skipped: [], more };
  for (const row of candidates.slice(0, TRASH_BULK_LIMIT)) {
    const id = String(row.get('id'));
    try {
      result.purged.push(await purgeTrash(config, id));
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unexpected error';
      result.skipped.push({ id, name: trashDisplayName(config, row.get({ plain: true }) as Record<string, unknown>), reason });
    }
  }
  return result;
}
