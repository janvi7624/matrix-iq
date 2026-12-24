import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { runDatabaseCheck } from './connectionTest';

// "Set up tables": runs this build's migrations on ONE organization's own
// database from the Platform screen (docs/enterprise-saas-audit.md §31), then
// tests the connection so the schema version and Ready status are recorded.
//
// It runs the same reviewed CLI as `npm run db:migrate:org -- <id>`
// (scripts/migrate-org-database.js) in a child process: the database URL with
// its password exists only in that child's environment. Its output is kept
// only as a short, redacted tail for the error message. One run per
// organization at a time, tracked in this process.

export interface PrepareState {
  running: boolean;
  ok: boolean | null;
  message: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Live progress, read from the migration tool's output. */
  progress: PrepareProgress;
}

export interface PrepareProgress {
  /** Migrations applied by this run so far. */
  migrated: number;
  /** The migration running now (file name), or the last one finished. */
  current: string | null;
  /** Its place among all of this build's migrations (1-based), and how many there are. */
  position: number | null;
  total: number;
  /** The last few applied in this run, newest last. */
  recent: string[];
}

declare global {
  var __nantaDbPrepare: Map<string, PrepareState> | undefined;
}
const states = () => (globalThis.__nantaDbPrepare ??= new Map());

const TIMEOUT_MS = 15 * 60_000;
const NO_PROGRESS: PrepareProgress = {
  migrated: 0,
  current: null,
  position: null,
  total: 0,
  recent: []
};
const IDLE: PrepareState = {
  running: false,
  ok: null,
  message: '',
  startedAt: null,
  finishedAt: null,
  progress: NO_PROGRESS
};

/** This build's migration files, in the order they run. */
export function migrationFiles(): string[] {
  try {
    return readdirSync(path.join(process.cwd(), 'db', 'migrations'))
      .filter((f) => f.endsWith('.js'))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Progress from sequelize-cli's output so far ("== <name>: migrating ====",
 * "== <name>: migrated (0.1s)"). Pure; exported for tests.
 */
export function parseProgress(output: string, files: string[]): PrepareProgress {
  const done = [...output.matchAll(/== (\S+?): migrated \(/g)].map((m) => m[1]);
  const started = [...output.matchAll(/== (\S+?): migrating/g)].map((m) => m[1]);
  const current = started.at(-1) ?? done.at(-1) ?? null;
  const index = current ? files.findIndex((f) => f === current || f === `${current}.js` || f.replace(/\.js$/, '') === current) : -1;
  return {
    migrated: done.length,
    current,
    position: index >= 0 ? index + 1 : null,
    total: files.length,
    recent: done.slice(-5)
  };
}

export class PrepareStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrepareStateError';
  }
}

export function prepareState(orgId: string): PrepareState {
  return states().get(orgId) ?? IDLE;
}

/** Output is never shown as-is: connection strings and password=… pairs are removed. Pure; exported for tests. */
export function redactOutput(text: string): string {
  return text.replace(/postgres(ql)?:\/\/\S+/gi, '[redacted]').replace(/\b(password|passwd|pwd|secret|token)\s*[=:]\s*("[^"]*"|'[^']*'|\S+)/gi, '$1=[redacted]');
}

/** The line worth showing from a failed run: the script's own message or the last error line. Pure; exported for tests. */
export function failureLine(output: string): string {
  const lines = redactOutput(output)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const own = [...lines].reverse().find((l) => l.startsWith('migrate-org-database:'));
  if (own) return own.replace(/^migrate-org-database:\s*/, '');
  const err = [...lines].reverse().find((l) => /^ERROR\b|error/i.test(l));
  return (err || lines.at(-1) || 'The migrations failed.').slice(0, 400);
}

/** Counts "== <name>: migrated" lines from sequelize-cli. Pure; exported for tests. */
export function migratedCount(output: string): number {
  return (output.match(/: migrated \(/g) || []).length;
}

export type Spawner = (orgId: string) => {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  on(event: 'close', cb: (code: number | null) => void): void;
  kill(): void;
};

const defaultSpawner: Spawner = (orgId) =>
  spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'migrate-org-database.js'), orgId], {
    cwd: process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });

/**
 * Runs one migration child process, reporting progress as it goes. Never
 * throws: a child that can't start, fails or times out comes back as
 * code !== 0 with a redacted reason. Shared by "Set up tables" and "Run
 * pending migrations".
 */
export function runMigrationChild(
  start: () => ReturnType<Spawner>,
  onProgress: (progress: PrepareProgress) => void
): Promise<{ code: number | null; output: string; progress: PrepareProgress; startError?: string }> {
  const files = migrationFiles();
  let progress: PrepareProgress = { ...NO_PROGRESS, total: files.length };
  return new Promise((resolve) => {
    let output = '';
    let all = ''; // migration lines only, for progress (the tail above is for errors)
    // One keeper per stream: each holds its own line split across chunks.
    const keeper = () => {
      let partial = '';
      return (chunk: Buffer | string) => {
        const text = chunk.toString();
        output = (output + text).slice(-20_000);
        const parts = (partial + text).split(/\r?\n/);
        partial = parts.pop() ?? '';
        const lines = parts.filter((l) => l.startsWith('== '));
        if (!lines.length) return;
        all += lines.join('\n') + '\n';
        progress = parseProgress(all, files);
        onProgress(progress);
      };
    };
    let child: ReturnType<Spawner>;
    try {
      child = start();
    } catch (error) {
      return resolve({ code: -1, output, progress, startError: redactOutput((error as Error).message) });
    }
    child.stdout?.on('data', keeper());
    child.stderr?.on('data', keeper());
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output, progress });
    });
  });
}

export function startPrepare(
  orgId: string,
  by: string,
  deps: {
    spawn?: Spawner;
    check?: (orgId: string, by: string) => Promise<{ ok: boolean; message: string; schemaVersion: string | null }>;
  } = {}
): Promise<void> {
  if (prepareState(orgId).running) throw new PrepareStateError('The tables are already being set up.');
  const startedAt = new Date().toISOString();
  let progress: PrepareProgress = { ...NO_PROGRESS, total: migrationFiles().length };
  states().set(orgId, { running: true, ok: null, message: 'Setting up the tables…', startedAt, finishedAt: null, progress });
  const finish = (ok: boolean, message: string) => states().set(orgId, { running: false, ok, message, startedAt, finishedAt: new Date().toISOString(), progress });

  return (async () => {
    const run = await runMigrationChild(
      () => (deps.spawn ?? defaultSpawner)(orgId),
      (p) => {
        progress = p;
        const current = states().get(orgId);
        if (current?.running) states().set(orgId, { ...current, progress });
      }
    );
    progress = run.progress;
    if (run.startError) return void finish(false, `Could not start the migrations: ${run.startError}`);
    if (run.code !== 0) return void finish(false, `Setting up the tables failed: ${failureLine(run.output)}`);
    const applied = progress.migrated || migratedCount(run.output);
    try {
      const outcome = await (deps.check ?? runDatabaseCheck)(orgId, by);
      finish(outcome.ok, `${applied ? `${applied} migration(s) applied. ` : 'Tables were already up to date. '}${outcome.message}`);
    } catch (error) {
      finish(false, `Tables set up, but the connection test failed: ${redactOutput((error as Error).message)}`);
    }
  })();
}
