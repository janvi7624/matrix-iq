import { spawn } from 'node:child_process';
import path from 'node:path';
import { controlPlaneSelect } from './controlPlane';
import { failureLine, migratedCount, migrationFiles, prepareState, runMigrationChild, startPrepare, type PrepareProgress, type Spawner } from './prepareDatabase';

// "Run pending migrations" (docs/enterprise-saas-audit.md §32): one button
// that brings EVERY database this build uses up to date — NANTA's shared
// database first, then each organization's own database — running only
// what each is missing. One run at a time, tracked in this process.
//
//   shared   sequelize-cli db:migrate with this server's DATABASE_URL.
//   org      the same reviewed path as "Set up tables" (scripts/
//            migrate-org-database.js, then a connection test that records
//            the schema version). An organization whose last test shows it is
//            up to date is skipped; one never tested is run (sequelize-cli
//            applies only what is pending, so that is harmless).

export interface MigrationTarget {
  key: string; // 'shared' or the organization id
  name: string;
  /** Migrations this database is missing, when known. */
  pending: number | null;
}

export interface MigrateAllItem extends MigrationTarget {
  status: 'waiting' | 'running' | 'done' | 'failed' | 'skipped';
  message: string;
  progress: PrepareProgress | null;
}

export interface MigrateAllState {
  running: boolean;
  by: string;
  startedAt: string | null;
  finishedAt: string | null;
  items: MigrateAllItem[];
}

declare global {
  var __nantaMigrateAll: MigrateAllState | undefined;
}

const IDLE: MigrateAllState = { running: false, by: '', startedAt: null, finishedAt: null, items: [] };

export class MigrateAllStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrateAllStateError';
  }
}

/** The current (or last) run, with live progress for the organization running now. */
export function migrateAllState(): MigrateAllState {
  const s = globalThis.__nantaMigrateAll ?? IDLE;
  return {
    ...s,
    items: s.items.map((item) => (item.key !== 'shared' && item.status === 'running' ? { ...item, progress: prepareState(item.key).progress } : item))
  };
}

/** How many of this build's migrations are missing, given the applied names (or the newest applied one). Pure. */
export function pendingCount(files: string[], applied: string[] | string | null): number | null {
  if (Array.isArray(applied)) {
    const done = new Set(applied);
    return files.filter((f) => !done.has(f)).length;
  }
  if (applied == null) return null;
  return files.filter((f) => f > applied).length;
}

export interface MigrateAllDeps {
  files: () => string[];
  sharedApplied: () => Promise<string[]>;
  orgTargets: () => Promise<{ id: string; name: string; schemaVersion: string | null }[]>;
  spawnShared: () => ReturnType<Spawner>;
  prepareOrg: (orgId: string, by: string) => Promise<void>;
  orgResult: (orgId: string) => { running: boolean; ok: boolean | null; message: string; progress: PrepareProgress };
}

export const defaultMigrateAllDeps: MigrateAllDeps = {
  files: migrationFiles,
  sharedApplied: async () => (await controlPlaneSelect<{ name: string }>('SELECT name FROM "SequelizeMeta"')).map((r) => r.name),
  orgTargets: () =>
    controlPlaneSelect<{ id: string; name: string; schemaVersion: string | null }>(
      `SELECT c.organization_id AS id, o.name, c.schema_version AS "schemaVersion"
         FROM organization_database_configs c JOIN organizations o ON o.id = c.organization_id
        WHERE c.mode = 'dedicated' AND c.status <> 'disabled' AND c.version > 0
        ORDER BY o.name`
    ),
  spawnShared: () =>
    spawn(process.execPath, [path.join(process.cwd(), 'node_modules', 'sequelize-cli', 'lib', 'sequelize'), 'db:migrate'], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }),
  prepareOrg: (orgId, by) => startPrepare(orgId, by),
  orgResult: (orgId) => prepareState(orgId)
};

/** What a run would do right now: every database and how many migrations it is missing. */
export async function migrationTargets(deps: MigrateAllDeps = defaultMigrateAllDeps): Promise<MigrationTarget[]> {
  const files = deps.files();
  const [applied, orgs] = await Promise.all([deps.sharedApplied(), deps.orgTargets()]);
  return [
    { key: 'shared', name: 'NANTA database (shared)', pending: pendingCount(files, applied) },
    ...orgs.map((o) => ({ key: o.id, name: o.name, pending: pendingCount(files, o.schemaVersion) }))
  ];
}

/** Starts a run over every database. Resolves (`done`) when all have finished. */
export async function startMigrateAll(by: string, deps: MigrateAllDeps = defaultMigrateAllDeps): Promise<{ done: Promise<void> }> {
  if (globalThis.__nantaMigrateAll?.running) throw new MigrateAllStateError('Migrations are already running.');
  const targets = await migrationTargets(deps);
  const state: MigrateAllState = {
    running: true,
    by,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    items: targets.map((t) => ({ ...t, status: 'waiting', message: '', progress: null }))
  };
  globalThis.__nantaMigrateAll = state;
  return { done: run(state, by, deps) };
}

async function run(state: MigrateAllState, by: string, deps: MigrateAllDeps): Promise<void> {
  const set = (key: string, patch: Partial<MigrateAllItem>) => {
    state.items = state.items.map((i) => (i.key === key ? { ...i, ...patch } : i));
  };
  try {
    for (const item of state.items) {
      if (item.pending === 0) {
        set(item.key, { status: 'skipped', message: 'Up to date.' });
        continue;
      }
      set(item.key, { status: 'running', message: 'Running…' });
      if (item.key === 'shared') {
        const result = await runMigrationChild(deps.spawnShared, (progress) => set('shared', { progress }));
        const applied = result.progress.migrated || migratedCount(result.output);
        if (result.startError) set('shared', { status: 'failed', message: `Could not start: ${result.startError}`, progress: result.progress });
        else if (result.code !== 0) set('shared', { status: 'failed', message: failureLine(result.output), progress: result.progress });
        else set('shared', { status: 'done', message: applied ? `${applied} migration(s) applied.` : 'Up to date.', progress: result.progress });
        continue;
      }
      if (deps.orgResult(item.key).running) {
        set(item.key, { status: 'skipped', message: 'Migrations are already running for this organization.' });
        continue;
      }
      try {
        await deps.prepareOrg(item.key, by);
        const r = deps.orgResult(item.key);
        set(item.key, { status: r.ok ? 'done' : 'failed', message: r.message, progress: r.progress });
      } catch (error) {
        set(item.key, { status: 'failed', message: (error as Error).message });
      }
    }
  } finally {
    state.running = false;
    state.finishedAt = new Date().toISOString();
  }
}
