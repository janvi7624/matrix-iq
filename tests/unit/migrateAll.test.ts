import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MigrateAllDeps } from '../../lib/infrastructure/migrateAll';

// "Run pending migrations" for every database (docs/enterprise-saas-audit.md §32).

vi.mock('../../lib/infrastructure/connectionTest', () => ({ runDatabaseCheck: vi.fn() }));
const { migrateAllState, migrationTargets, pendingCount, startMigrateAll } = await import('../../lib/infrastructure/migrateAll');

const FILES = ['20260101-a.js', '20260102-b.js', '20260103-c.js'];

function child(output: string, code: number) {
  const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  setTimeout(() => {
    c.stdout.write(output);
    setTimeout(() => c.emit('close', code), 5);
  }, 5);
  return c;
}

let prepared: string[] = [];
const results = new Map<string, { running: boolean; ok: boolean | null; message: string; progress: { migrated: number; current: string | null; position: number | null; total: number; recent: string[] } }>();
const progress = { migrated: 0, current: null, position: null, total: 3, recent: [] };

function deps(over: Partial<MigrateAllDeps> = {}): MigrateAllDeps {
  return {
    files: () => FILES,
    sharedApplied: async () => ['20260101-a.js'],
    orgTargets: async () => [
      { id: 'org-current', name: 'Acme', schemaVersion: '20260103-c.js' },
      { id: 'org-behind', name: 'Beta', schemaVersion: '20260101-a.js' },
      { id: 'org-new', name: 'Gamma', schemaVersion: null }
    ],
    spawnShared: () => child('== 20260102-b: migrating ===\n== 20260102-b: migrated (0.1s)\n== 20260103-c: migrating ===\n== 20260103-c: migrated (0.1s)\n', 0),
    prepareOrg: async (orgId) => {
      prepared.push(orgId);
      results.set(orgId, { running: false, ok: true, message: `2 migration(s) applied. Connected.`, progress });
    },
    orgResult: (orgId) => results.get(orgId) ?? { running: false, ok: null, message: '', progress },
    ...over
  };
}

beforeEach(() => {
  prepared = [];
  results.clear();
  globalThis.__nantaMigrateAll = undefined;
});

describe('pending migrations everywhere', () => {
  it('counts what each database is missing', async () => {
    expect(pendingCount(FILES, ['20260101-a.js'])).toBe(2);
    expect(pendingCount(FILES, '20260102-b.js')).toBe(1);
    expect(pendingCount(FILES, '20260103-c.js')).toBe(0);
    expect(pendingCount(FILES, null)).toBeNull();
    expect(await migrationTargets(deps())).toEqual([
      { key: 'shared', name: 'NANTA database (shared)', pending: 2 },
      { key: 'org-current', name: 'Acme', pending: 0 },
      { key: 'org-behind', name: 'Beta', pending: 2 },
      { key: 'org-new', name: 'Gamma', pending: null }
    ]);
  });

  it('runs the shared database first, then each organization that is behind or never tested; skips the up-to-date', async () => {
    const { done } = await startMigrateAll('ops', deps());
    expect(migrateAllState().running).toBe(true);
    await done;
    const s = migrateAllState();
    expect(s.running).toBe(false);
    expect(prepared).toEqual(['org-behind', 'org-new']);
    expect(s.items.map((i) => [i.key, i.status, i.message])).toEqual([
      ['shared', 'done', '2 migration(s) applied.'],
      ['org-current', 'skipped', 'Up to date.'],
      ['org-behind', 'done', '2 migration(s) applied. Connected.'],
      ['org-new', 'done', '2 migration(s) applied. Connected.']
    ]);
  });

  it('a failure on one database is reported and the others still run', async () => {
    const { done } = await startMigrateAll('ops', deps({ spawnShared: () => child('ERROR: permission denied for schema public\n', 1) }));
    await done;
    const s = migrateAllState();
    expect(s.items[0]).toMatchObject({ key: 'shared', status: 'failed', message: 'ERROR: permission denied for schema public' });
    expect(prepared).toEqual(['org-behind', 'org-new']);
  });

  it('one run at a time; an organization already setting up its tables is skipped', async () => {
    results.set('org-behind', { running: true, ok: null, message: '', progress });
    const { done } = await startMigrateAll('ops', deps());
    await expect(startMigrateAll('ops', deps())).rejects.toThrow(/already running/);
    await done;
    expect(migrateAllState().items.find((i) => i.key === 'org-behind')).toMatchObject({ status: 'skipped' });
    expect(prepared).toEqual(['org-new']);
  });

  it('nothing pending anywhere: everything is skipped', async () => {
    const { done } = await startMigrateAll('ops', deps({ sharedApplied: async () => FILES, orgTargets: async () => [{ id: 'o', name: 'O', schemaVersion: '20260103-c.js' }] }));
    await done;
    expect(migrateAllState().items.every((i) => i.status === 'skipped')).toBe(true);
  });
});
