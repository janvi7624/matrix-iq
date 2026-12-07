import { Model, ModelStatic, Op, QueryTypes, Transaction } from 'sequelize';
import { db, isUuid, sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { LogAuditInput, logAudit, logAuditMany } from './auditLogStore';
import { UserRole } from './types';
import {
  FkDeleteRule,
  ReferenceCount,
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
}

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
}

const deletedWhere = () => ({ deletedAt: { [Op.ne]: null } });

/** Every allow-listed type with how many soft-deleted rows it holds. */
export async function listTrashTypes(): Promise<TrashTypeSummary[]> {
  return Promise.all(
    TRASH_TYPES.map(async (t) => {
      let count = 0;
      try {
        count = await modelFor(t).count({ where: deletedWhere() as never, paranoid: false });
      } catch (error) {
        // One broken table must not take the whole picker down.
        console.error(`[trash] count failed for ${t.key}`, error);
      }
      return { key: t.key, label: t.label, count };
    })
  );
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

export async function listTrash(config: TrashTypeConfig, page: number, pageSize: number): Promise<TrashPage> {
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
}

export async function restoreTrash(config: TrashTypeConfig, id: string): Promise<TrashActionResult> {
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
  return { id, name };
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
export function trashAuditEntry(actor: TrashActor, config: TrashTypeConfig, kind: 'restore' | 'purge', result: TrashActionResult & { cascaded?: string[] }, note = ''): LogAuditInput {
  const typeLabel = config.label.replace(/s$/, '');
  const cascaded = result.cascaded?.length ? ` Also removed: ${result.cascaded.join(', ')}.` : '';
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

export async function auditTrashAction(actor: TrashActor, config: TrashTypeConfig, kind: 'restore' | 'purge', result: TrashActionResult & { cascaded?: string[] }, note = ''): Promise<void> {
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
