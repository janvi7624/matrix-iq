import { controlPlaneSequelize } from '../controlPlane';
import { getDatabaseConfigRow, toTarget, type CheckOutcome, type DatabaseTarget } from '../databaseConfigStore';
import { testDatabaseTarget } from '../connectionTest';
import { createDedicatedSequelize } from '../dedicatedBundle';
import { dedicatedDatabasesEnabled, refreshRoutingSnapshot, retireOrgPool } from '../databaseRouter';
import { schemaIsCurrent } from '../schemaVersion';
import { LOCK_GRACE_MS } from '../writeLocks';
import { readCatalog } from './catalog';
import { sequelizeConn, type Conn } from './conn';
import { checksumTables, copyReferences, copyTable, deleteOrgRows, inboundKeys, orgRowCounts, removeStaleRows, upsertTable } from './copier';
import { alignSchemas, buildCopyPlan, checksumMismatches, leftoverDataSql, unclassifiedRowsSql, type Catalog, type CopyPlan, type TableInfo } from './plan';
import {
  clearWriteLock,
  createMigration,
  findMigration,
  logMigration,
  MigrationStateError,
  migrationTxn,
  openMigration,
  setWriteLock,
  updateMigration,
  type MigrationRow
} from './migrationStore';

// Moving an organization from the shared database to its dedicated one
// (docs/enterprise-saas-audit.md §4, §14). Every step is logged.
//
//   start     lock writes (migrating) → wait for every process to see it →
//             validate the target (connection, TLS, schema version, identical
//             columns, no rows of this organization yet, no unclassified data)
//             → copy (reference rows, then tenant tables in FK order) →
//             verify (row counts + checksums, every table) → 'verified'.
//             Any failure: the target's partial copy is removed, the lock
//             released, the shared database was never changed → 'failed'.
//   cutover   re-verify → in ONE control-plane transaction: the database
//             configuration becomes active (version + 1), the shared rows
//             become read-only (source_retained), the move is 'cut_over' with
//             a rollback window. The router then serves the organization from
//             its own database.
//   move back two steps, so the person moving it decides when to switch:
//     copy    ("Move all data back to NANTA", copyOnly) lock writes → bring
//             the retained shared rows up to date from the dedicated database
//             (rows added/updated in place, rows deleted there removed) →
//             verify → unlock → still 'cut_over', step 'copied_back': the
//             organization keeps its own database until someone chooses.
//     switch  ("Switch to NANTA's database", or a retry) lock writes → copy
//             whatever changed since → verify → configuration no longer
//             active → unlocked → 'rolled_back' → remove the (now duplicate)
//             copy from the dedicated database.
//     keep    ("Keep their own database") nothing changes; back to
//             'retaining_source'.
//   abort     before cut-over: remove the target's copy, unlock.
//
// The retained shared rows are never deleted: after cut-over they stay
// read-only in the shared database (brief: never delete data automatically).

export const RETENTION_DAYS = 14;
const STALE_RUN_MS = 10 * 60_000;

export interface MigrationDeps {
  source: () => Conn;
  target: (target: DatabaseTarget) => { conn: Conn; close: () => Promise<void> };
  testTarget: (target: DatabaseTarget) => Promise<CheckOutcome>;
  graceMs: number;
  routingEnabled: () => boolean;
  afterRoutingChange: (orgId: string) => Promise<void>;
}

export const defaultMigrationDeps: MigrationDeps = {
  source: () => sequelizeConn(controlPlaneSequelize(), 'shared'),
  target: (t) => {
    const sequelize = createDedicatedSequelize(t);
    return { conn: sequelizeConn(sequelize, 'dedicated'), close: () => sequelize.close() };
  },
  testTarget: (t) => testDatabaseTarget(t),
  graceMs: LOCK_GRACE_MS,
  routingEnabled: () => dedicatedDatabasesEnabled(),
  afterRoutingChange: async (orgId) => {
    retireOrgPool(orgId, 'routing changed');
    await refreshRoutingSnapshot();
  }
};

declare global {
  var __nantaMigrationRuns: Set<string> | undefined;
  var __nantaMigrationProgress: Map<string, MigrationProgress> | undefined;
}
const runs = () => (globalThis.__nantaMigrationRuns ??= new Set());

/** Live progress of a running move, for the screen (this server process only; never stored). */
export interface MigrationProgress {
  phase: 'validate' | 'copy' | 'verify' | 'cutover' | 'copy_back' | 'verify_back' | 'cleanup';
  tablesDone: number;
  tablesTotal: number;
  currentTable: string | null;
  rows: number;
}
const progressMap = () => (globalThis.__nantaMigrationProgress ??= new Map());
function setProgress(id: string, patch: Partial<MigrationProgress>): void {
  const before = progressMap().get(id) ?? { phase: 'validate', tablesDone: 0, tablesTotal: 0, currentTable: null, rows: 0 };
  progressMap().set(id, { ...before, ...patch });
}

/** The live progress of a move running in this process, or null. */
export function migrationProgress(id: string): MigrationProgress | null {
  return runs().has(id) ? (progressMap().get(id) ?? null) : null;
}

export function migrationRunning(id: string): boolean {
  return runs().has(id);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/postgres(ql)?:\/\/\S+/gi, '[redacted]').slice(0, 2000);

async function step(id: string, name: string, text: string, details?: unknown): Promise<void> {
  await updateMigration(id, { step: name });
  await logMigration(id, name, 'info', text, details);
}

async function dedicatedTarget(orgId: string): Promise<{ target: DatabaseTarget; version: number; status: string }> {
  const row = await getDatabaseConfigRow(orgId);
  const target = row && toTarget(row);
  if (!row || !target) throw new MigrationStateError('This organization has no dedicated database configuration.');
  return { target, version: row.version, status: row.status };
}

/** The tables as both databases have them: only shared columns (alignSchemas). */
async function alignedInfos(source: Conn, target: Conn, names: string[]): Promise<TableInfo[]> {
  const [s, t] = await Promise.all([readCatalog(source), readCatalog(target)]);
  return alignSchemas(names, s, t).tables;
}

function tableInfos(catalog: Catalog, names: string[]): TableInfo[] {
  const map = new Map(catalog.tables.map((t) => [t.name, t]));
  return names.map((n) => map.get(n)).filter((t): t is TableInfo => !!t);
}

/* ------------------------------- start ------------------------------- */

/**
 * Starts a move. With `autoCutover` (the "Move all data" button) a verified
 * copy is cut over straight away; if that is refused (routing off, the
 * configuration changed) the move stays verified for a manual cut-over.
 */
export async function startMigration(
  orgId: string,
  by: string,
  deps: MigrationDeps = defaultMigrationDeps,
  opts: { autoCutover?: boolean } = {}
): Promise<{ id: string; done: Promise<void> }> {
  const { status, version } = await dedicatedTarget(orgId);
  if (status !== 'ready') throw new MigrationStateError('The dedicated database must be Ready: test the connection, with the schema up to date, first.');
  if (await openMigration(orgId)) throw new MigrationStateError('A migration for this organization is already open.');
  const id = await migrationTxn(async (t) => {
    const migrationId = await createMigration(orgId, version, by, t);
    await setWriteLock(orgId, 'migrating', migrationId, 'Moving to a dedicated database', t);
    return migrationId;
  });
  await logMigration(id, 'lock', 'info', `Writes locked for this organization by ${by}.`);
  return { id, done: runForward(id, orgId, deps, opts.autoCutover ? by : null) };
}

async function runForward(id: string, orgId: string, deps: MigrationDeps, autoCutoverBy: string | null = null): Promise<void> {
  runs().add(id);
  let target: { conn: Conn; close: () => Promise<void> } | null = null;
  let plan: CopyPlan | null = null;
  let sourceCatalog: Catalog | null = null;
  let copyStarted = false; // nothing to clean up in the target before the copy starts
  try {
    if (deps.graceMs) await sleep(deps.graceMs);
    const { target: cfg } = await dedicatedTarget(orgId);

    await step(id, 'validate', 'Checking the target database.');
    const check = await deps.testTarget(cfg);
    if (!check.ok) throw new Error(`Target connection failed: ${check.message}`);
    if (!schemaIsCurrent(check.schemaVersion)) throw new Error('The target schema is behind this build. Run the migrations for this organization first.');
    if (check.tls === false && cfg.tlsMode !== 'disable') throw new Error('The target session is not encrypted.');
    target = deps.target(cfg);
    const source = deps.source();
    sourceCatalog = await readCatalog(source);
    const targetCatalog = await readCatalog(target.conn);
    plan = buildCopyPlan(sourceCatalog);
    if (plan.problems.length) throw new Error(`Copy plan problems: ${plan.problems.join(' ')}`);
    if (plan.unclassified.length) {
      // Only rows that could be THIS organization's block the move (attributed through a link to an
      // organization's table where there is one); other organizations' rows are not ours to move.
      const tenantNames = plan.tenantTables;
      const counts = await Promise.all(
        plan.unclassified.map(async (t) => ({
          t,
          n: Number((await source.select<{ n: string }>(unclassifiedRowsSql(t, sourceCatalog!, tenantNames), { replacements: { orgId } }))[0]?.n ?? 0)
        }))
      );
      const withRows = counts.filter((c) => c.n > 0).map((c) => `${c.t} (${c.n})`);
      if (withRows.length) throw new Error(`Tables without organization_id hold rows that may be this organization's, so they can't be moved safely: ${withRows.join(', ')}. Add organization_id to them (or remove the rows) first.`);
      const others = counts.filter((c) => c.n === 0).map((c) => c.t);
      if (others.length) await logMigration(id, 'validate', 'info', `Not copied (no organization_id, no rows of this organization): ${others.join(', ')}.`);
    }
    // Line the shared database up with this build's schema (the target). Leftovers only the shared
    // database has (from migrations that no longer exist) stay there — never deleted — unless this
    // organization has data in them: then the move is refused rather than leave its data behind.
    const align = alignSchemas(plan.tenantTables, sourceCatalog, targetCatalog);
    const refAlign = alignSchemas(plan.references.map((r) => r.table), sourceCatalog, targetCatalog);
    if (refAlign.missingTables.length) throw new Error(`Missing in the target database: ${refAlign.missingTables.join(', ')}.`);
    const leftoverTables = Object.keys(align.sourceOnlyColumns);
    const defaults = leftoverTables.length
      ? await source.select<{ table_name: string; column_name: string; column_default: string | null }>(
          `SELECT table_name, column_name, column_default FROM information_schema.columns WHERE table_schema = current_schema() AND table_name IN (:tables)`,
          { replacements: { tables: leftoverTables } }
        )
      : [];
    const checks: { label: string; sql: string | null }[] = [
      ...align.missingTables.map((t) => ({ label: `${t} (table not in this app's schema)`, sql: leftoverDataSql(tableInfos(sourceCatalog!, [t])[0], null) })),
      ...leftoverTables.map((t) => ({
        label: align.sourceOnlyColumns[t].map((c) => `${t}.${c}`).join(', '),
        sql: leftoverDataSql(
          tableInfos(sourceCatalog!, [t])[0],
          align.sourceOnlyColumns[t].map((c) => ({ name: c, default: defaults.find((d) => d.table_name === t && d.column_name === c)?.column_default ?? null }))
        )
      }))
    ];
    const held: string[] = [];
    for (const c of checks) {
      const n = c.sql ? Number((await source.select<{ n: string }>(c.sql, { replacements: { orgId } }))[0]?.n ?? 0) : 0;
      if (n > 0) held.push(`${c.label}: ${n} row(s)`);
    }
    if (held.length) {
      throw new Error(`This organization has data in parts of NANTA's database that are not in this app's schema, so they would not be copied: ${held.join('; ')}. Add them with a migration (then run the migrations on both databases), or clear that data, first.`);
    }
    if (checks.length) {
      await logMigration(id, 'validate', 'warn', `Left in NANTA's database (not in this app's schema; no data of this organization): ${checks.map((c) => c.label).join('; ')}.`);
    }
    const extraTarget = Object.entries(align.targetOnlyColumns).map(([t, cols]) => cols.map((c) => `${t}.${c}`).join(', '));
    if (extraTarget.length) await logMigration(id, 'validate', 'info', `Only in the target (filled with their defaults): ${extraTarget.join('; ')}.`);
    plan = { ...plan, tenantTables: align.tables.map((t) => t.name), cyclic: plan.cyclic.filter((t) => !align.missingTables.includes(t)) };
    const tenantInfos = align.tables;
    const refInfos = new Map(refAlign.tables.map((t) => [t.name, t]));
    const existing = await orgRowCounts(target.conn, tenantInfos, orgId);
    if (Object.keys(existing).length) {
      plan = { ...plan, tenantTables: [] }; // never clean up rows this run did not write
      throw new Error(`The target already holds rows of this organization (${Object.keys(existing).slice(0, 5).join(', ')}…).`);
    }
    await updateMigration(id, { plan: { tenantTables: plan.tenantTables, references: plan.references.map((r) => r.table), cyclic: plan.cyclic } });
    await logMigration(id, 'validate', 'info', `Target OK (${check.serverVersion ?? 'PostgreSQL'}, TLS ${check.tls ? 'on' : 'off'}). ${plan.tenantTables.length} tables to copy.`);

    await step(id, 'copy', 'Copying data.');
    copyStarted = true;
    setProgress(id, { phase: 'copy', tablesDone: 0, tablesTotal: tenantInfos.length, currentTable: null, rows: 0 });
    let rows = 0;
    for (const ref of plan.references) {
      const info = refInfos.get(ref.table)!;
      const n = await copyReferences(source, target.conn, { ...ref, nullColumns: ref.nullColumns.filter((c) => info.columns.includes(c)) }, info, orgId);
      if (n) await logMigration(id, 'copy', 'info', `${ref.table}: ${n} referenced row(s).`);
    }
    const cyclic = new Set(plan.cyclic);
    for (const [i, info] of tenantInfos.entries()) {
      setProgress(id, { tablesDone: i, currentTable: info.name });
      const n = await copyTable(source, target.conn, info, orgId, cyclic.has(info.name));
      rows += n;
      setProgress(id, { tablesDone: i + 1, rows });
      if (n) await logMigration(id, 'copy', 'info', `${info.name}: ${n} row(s).`);
    }
    await updateMigration(id, { rowsCopied: rows });

    await step(id, 'verify', `Verifying ${tenantInfos.length} tables (${rows} rows).`);
    setProgress(id, { phase: 'verify', currentTable: null });
    const [sourceSums, targetSums] = await Promise.all([checksumTables(source, tenantInfos, orgId), checksumTables(target.conn, tenantInfos, orgId)]);
    const bad = checksumMismatches(sourceSums, targetSums);
    if (bad.length) throw new Error(`Verification failed for: ${bad.join(', ')}.`);
    await updateMigration(id, { status: 'verified', step: 'awaiting_cutover', sourceChecksums: sourceSums, targetChecksums: targetSums });
    await logMigration(id, 'verify', 'info', 'Every table matches (row counts and checksums). Ready to cut over.');
    if (autoCutoverBy) {
      // Its own try: a refused cut-over leaves a good, verified copy — never clean it up.
      setProgress(id, { phase: 'cutover' });
      try {
        await cutOver(id, autoCutoverBy, deps);
      } catch (error) {
        await logMigration(id, 'cutover', 'warn', `Not switched over automatically: ${message(error)} Press Cut over, or Abort.`).catch(() => undefined);
      }
    }
  } catch (error) {
    await logMigration(id, 'failed', 'error', message(error)).catch(() => undefined);
    // The shared database was never changed. Remove what was copied and unlock.
    if (copyStarted && target && plan && sourceCatalog && plan.tenantTables.length) {
      try {
        const removed = await deleteOrgRows(target.conn, tableInfos(sourceCatalog, plan.tenantTables), orgId);
        await logMigration(id, 'failed', 'info', `Removed ${removed} partially copied row(s) from the target.`);
      } catch (cleanup) {
        await logMigration(id, 'failed', 'warn', `Could not remove the partial copy from the target: ${message(cleanup)}`).catch(() => undefined);
      }
    }
    await migrationTxn(async (t) => {
      await updateMigration(id, { status: 'failed', error: message(error), finished: true }, t);
      await clearWriteLock(orgId, t);
    }).catch(() => undefined);
    await logMigration(id, 'failed', 'info', 'Writes unlocked. The organization keeps using the shared database.').catch(() => undefined);
  } finally {
    runs().delete(id);
    progressMap().delete(id);
    await target?.close().catch(() => undefined);
  }
}

/* ------------------------------ cut over ------------------------------ */

export async function cutOver(id: string, by: string, deps: MigrationDeps = defaultMigrationDeps): Promise<void> {
  const migration = await findMigration(id);
  if (!migration || migration.status !== 'verified') throw new MigrationStateError('Only a verified migration can be cut over.');
  if (!deps.routingEnabled()) throw new MigrationStateError('Dedicated-database routing (DEDICATED_DATABASES) is off on this server; cutting over would leave the organization read-only.');
  const orgId = migration.organization_id;
  const { target: cfg } = await dedicatedTarget(orgId);
  const target = deps.target(cfg);
  try {
    // Writes have been locked since the copy; check nothing moved anyway.
    await logMigration(id, 'cutover', 'info', `Re-verifying before cut-over (${by}).`);
    const infos = await alignedInfos(deps.source(), target.conn, migration.plan?.tenantTables ?? []);
    const [s, t] = await Promise.all([checksumTables(deps.source(), infos, orgId), checksumTables(target.conn, infos, orgId)]);
    const bad = checksumMismatches(s, t);
    if (bad.length) throw new MigrationStateError(`Re-verification failed (${bad.join(', ')}). Abort and start again.`);
    await migrationTxn(async (tx) => {
      const locked = await findMigration(id, tx);
      if (locked?.status !== 'verified') throw new MigrationStateError('The migration changed meanwhile.');
      const [cfgRow] = (await controlPlaneSequelize().query(
        `UPDATE organization_database_configs SET status = 'active', version = version + 1, updated_by = :by, updated_at = NOW()
          WHERE organization_id = :orgId AND version = :version AND status = 'ready' AND schema_version IS NOT NULL RETURNING version`,
        { replacements: { orgId, by, version: migration.config_version }, transaction: tx, type: 'SELECT' }
      )) as { version: number }[];
      if (!cfgRow) throw new MigrationStateError('The database configuration changed since the copy. Abort and start again.');
      await controlPlaneSequelize().query(
        `UPDATE database_migrations SET status = 'cut_over', step = 'retaining_source', cut_over_at = NOW(), cut_over_by = :by,
                retain_until = NOW() + (:days || ' days')::interval, source_checksums = CAST(:s AS jsonb), target_checksums = CAST(:t AS jsonb), updated_at = NOW()
          WHERE id = :id`,
        { replacements: { id, by, days: String(RETENTION_DAYS), s: JSON.stringify(s), t: JSON.stringify(t) }, transaction: tx }
      );
      await setWriteLock(orgId, 'source_retained', id, 'Moved to a dedicated database; shared rows kept read-only for rollback', tx);
    });
    await deps.afterRoutingChange(orgId).catch((e) => logMigration(id, 'routing', 'warn', `Routing refresh failed; servers pick the change up within a minute. ${message(e)}`).catch(() => undefined));
    await logMigration(id, 'cutover', 'info', `Cut over by ${by}. The organization is served from its dedicated database; its shared rows are read-only for ${RETENTION_DAYS} days.`);
  } finally {
    await target.close().catch(() => undefined);
  }
}

/* ------------------------------ rollback ------------------------------ */

/**
 * Moves the organization back to the shared database. With `copyOnly` (the
 * "Move all data back to NANTA" button) the data is copied and verified, and
 * the organization stays on its own database until someone switches it
 * (startRollback without copyOnly) or keeps it there (keepOwnDatabase).
 */
export async function startRollback(
  id: string,
  by: string,
  deps: MigrationDeps = defaultMigrationDeps,
  opts: { copyOnly?: boolean } = {}
): Promise<{ done: Promise<void> }> {
  const migration = await findMigration(id);
  const retry = migration?.status === 'rolling_back' && !migrationRunning(id);
  if (!migration || (migration.status !== 'cut_over' && !retry)) throw new MigrationStateError('Only a cut-over migration can be rolled back.');
  // A copy that fails goes back to cut_over, so a stuck rolling_back is always a switch to retry.
  const copyOnly = !!opts.copyOnly && !retry;
  await migrationTxn(async (t) => {
    // Re-read under the row lock.
    const locked = await findMigration(id, t);
    if (locked?.status !== 'cut_over' && locked?.status !== 'rolling_back') throw new MigrationStateError('The migration changed meanwhile.');
    await updateMigration(id, { status: 'rolling_back', step: copyOnly ? 'copy_back_lock' : 'rollback_lock', error: null }, t);
    await setWriteLock(migration.organization_id, 'migrating', id, copyOnly ? 'Copying back to the shared database' : 'Rolling back to the shared database', t);
  });
  await logMigration(
    id,
    'rollback',
    'info',
    copyOnly
      ? `Copying the data back to NANTA's database, started by ${by}. Writes locked while it copies; the organization keeps its own database until someone switches it.`
      : `Rollback started by ${by}. Writes locked.`
  );
  return { done: runRollback(migration, by, deps, copyOnly) };
}

/** After a copy back: keep the organization on its own database. NANTA's copy stays read-only. */
export async function keepOwnDatabase(id: string, by: string): Promise<void> {
  const migration = await findMigration(id);
  if (!migration || migration.status !== 'cut_over' || migration.step !== 'copied_back') throw new MigrationStateError('There is no copy in NANTA’s database waiting for a decision.');
  await updateMigration(id, { step: 'retaining_source', error: null });
  await logMigration(id, 'rollback', 'info', `${by} chose to keep the organization's own database. NANTA's copy stays read-only; it can be moved back again at any time.`);
}

async function runRollback(migration: MigrationRow, by: string, deps: MigrationDeps, copyOnly = false): Promise<void> {
  const { id, organization_id: orgId } = migration;
  runs().add(id);
  const { target: cfg } = await dedicatedTarget(orgId).catch(() => ({ target: null as DatabaseTarget | null }));
  const target = cfg ? deps.target(cfg) : null;
  try {
    if (!target) throw new Error('The dedicated database configuration is missing.');
    if (deps.graceMs) await sleep(deps.graceMs);
    const source = deps.source();
    const catalog = await readCatalog(source);
    const targetCatalog = await readCatalog(target.conn);
    const infos = alignSchemas(migration.plan?.tenantTables ?? [], catalog, targetCatalog).tables;
    const now = await checksumTables(target.conn, infos, orgId);
    // Compared with what the shared database holds now (not the cut-over checksums): a copy back
    // done earlier, or a partial one that failed, is picked up here.
    const changed = checksumMismatches(now, await checksumTables(source, infos, orgId));
    if (changed.length) {
      await step(id, 'rollback_copy', `${changed.length} table(s) differ from NANTA's copy. Bringing NANTA's copy up to date (rows added or updated in place).`);
      const plan = buildCopyPlan(catalog);
      for (const ref of plan.references) {
        const info = alignSchemas([ref.table], catalog, targetCatalog).tables[0];
        if (info) await copyReferences(target.conn, source, { ...ref, nullColumns: ref.nullColumns.filter((c) => info.columns.includes(c)) }, info, orgId);
      }
      const cyclic = new Set(migration.plan?.cyclic ?? []);
      const differing = new Set(changed);
      const todo = infos.filter((t) => differing.has(t.name)); // parents first, like infos
      let copiedBack = 0;
      setProgress(id, { phase: 'copy_back', tablesDone: 0, tablesTotal: todo.length, currentTable: null, rows: 0 });
      for (const [i, info] of todo.entries()) {
        setProgress(id, { tablesDone: i, currentTable: info.name });
        copiedBack += await upsertTable(target.conn, source, info, orgId, cyclic.has(info.name));
        setProgress(id, { tablesDone: i + 1, rows: copiedBack });
      }
      // Rows deleted in the dedicated database after cut-over. Never lets ON DELETE actions reach
      // shared rows of other tables (festivals.created_by …): refused instead (removeStaleRows).
      const removed = await removeStaleRows(target.conn, source, todo, orgId, inboundKeys(catalog, plan.tenantTables));
      await logMigration(id, 'rollback_copy', 'info', `Copied back: ${copiedBack} row(s) added or updated${removed ? `, ${removed} row(s) deleted in the organization's database removed` : ''}.`);
    } else {
      await logMigration(id, 'rollback', 'info', 'No changes since cut-over: the retained shared rows should be current.');
    }
    // Either way, the shared rows must now equal the dedicated database's.
    setProgress(id, { phase: 'verify_back', currentTable: null, tablesTotal: infos.length });
    const back = await checksumTables(source, infos, orgId);
    const bad = checksumMismatches(now, back);
    if (bad.length) throw new Error(`The shared rows don't match the dedicated database for: ${bad.join(', ')}.`);
    await logMigration(id, 'rollback', 'info', 'Shared rows verified against the dedicated database.');
    if (copyOnly) {
      // Stop here: the organization keeps its own database until someone chooses.
      await migrationTxn(async (t) => {
        await updateMigration(id, { status: 'cut_over', step: 'copied_back' }, t);
        await setWriteLock(orgId, 'source_retained', id, 'Copied back to NANTA; waiting for a decision. Shared rows read-only.', t);
      });
      await logMigration(id, 'rollback', 'info', `All data is in NANTA's database and verified. Writes unlocked; the organization still uses its own database. Choose: switch to NANTA's database, or keep theirs.`);
      return;
    }
    await migrationTxn(async (t) => {
      await controlPlaneSequelize().query(
        `UPDATE organization_database_configs SET status = 'ready', version = version + 1, updated_by = :by, updated_at = NOW() WHERE organization_id = :orgId`,
        { replacements: { orgId, by }, transaction: t }
      );
      await updateMigration(id, { status: 'rolled_back', step: 'done', finished: true }, t);
      await clearWriteLock(orgId, t);
    });
    await deps.afterRoutingChange(orgId).catch((e) => logMigration(id, 'routing', 'warn', `Routing refresh failed; servers pick the change up within a minute. ${message(e)}`).catch(() => undefined));
    await logMigration(id, 'rollback', 'info', 'Rolled back: the organization uses the shared database again.');
    // The dedicated copy is now a verified duplicate. Once every process has
    // stopped routing there, remove it so a later migration can start clean.
    try {
      setProgress(id, { phase: 'cleanup' });
      if (deps.graceMs) await sleep(deps.graceMs);
      const removed = await deleteOrgRows(target.conn, infos, orgId);
      await logMigration(id, 'rollback', 'info', `Removed the ${removed} row(s) of the verified copy from the dedicated database.`);
    } catch (cleanup) {
      await logMigration(id, 'rollback', 'warn', `Could not remove the copy from the dedicated database; remove it before migrating again. ${message(cleanup)}`).catch(() => undefined);
    }
  } catch (error) {
    if (copyOnly) {
      // Nothing was switched: the organization keeps its own database, so unlock its writes.
      // A partial copy in the shared (read-only, unused) rows is brought up to date by the next try.
      await migrationTxn(async (t) => {
        await updateMigration(id, { status: 'cut_over', step: 'retaining_source', error: message(error) }, t);
        await setWriteLock(orgId, 'source_retained', id, 'Moved to a dedicated database; shared rows kept read-only for rollback', t);
      }).catch(() => undefined);
      await logMigration(id, 'rollback', 'error', `Copying back failed; the organization keeps using its own database (writes unlocked). Try again. ${message(error)}`).catch(() => undefined);
      return;
    }
    // Stay locked: which database is current is not settled until a retry succeeds.
    await updateMigration(id, { error: message(error) }).catch(() => undefined);
    await logMigration(id, 'rollback', 'error', `Rollback failed; writes stay locked. Retry the rollback. ${message(error)}`).catch(() => undefined);
  } finally {
    runs().delete(id);
    progressMap().delete(id);
    await target?.close().catch(() => undefined);
  }
}

/* ------------------------------- abort ------------------------------- */

export async function abortMigration(id: string, by: string, deps: MigrationDeps = defaultMigrationDeps): Promise<void> {
  const migration = await findMigration(id);
  if (!migration) throw new MigrationStateError('Not found.');
  const stale = migration.status === 'running' && !migrationRunning(id) && Date.now() - new Date(migration.updated_at).getTime() > STALE_RUN_MS;
  if (migration.status !== 'verified' && !stale) {
    throw new MigrationStateError(migration.status === 'running' ? 'The migration is still running.' : 'Only a verified (not yet cut over) migration can be aborted.');
  }
  const orgId = migration.organization_id;
  const { target: cfg } = await dedicatedTarget(orgId);
  const target = deps.target(cfg);
  try {
    const infos = await alignedInfos(deps.source(), target.conn, migration.plan?.tenantTables ?? []);
    const removed = infos.length ? await deleteOrgRows(target.conn, infos, orgId) : 0;
    await migrationTxn(async (t) => {
      await updateMigration(id, { status: 'aborted', step: 'done', finished: true }, t);
      await clearWriteLock(orgId, t);
    });
    await logMigration(id, 'abort', 'info', `Aborted by ${by}. Removed ${removed} copied row(s) from the target. Writes unlocked.`);
  } finally {
    await target.close().catch(() => undefined);
  }
}
