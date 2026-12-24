import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

// "Set up tables" for an organization's own database (docs/enterprise-saas-audit.md §31).

vi.mock('../../lib/infrastructure/connectionTest', () => ({ runDatabaseCheck: vi.fn() }));
const { failureLine, migratedCount, parseProgress, prepareState, redactOutput, startPrepare } = await import('../../lib/infrastructure/prepareDatabase');

function fakeChild(output: string, code: number) {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  setTimeout(() => {
    child.stdout.write(output);
    setTimeout(() => child.emit('close', code), 5);
  }, 5);
  return child;
}

const ok = { ok: true, message: 'Connected. Schema is up to date.', schemaVersion: 'x' };

describe('set up tables', () => {
  it('runs the migrations, then tests the connection and reports both', async () => {
    const check = vi.fn(async () => ok);
    const out = '== 20261217100000-a: migrating =======\n== 20261217100000-a: migrated (0.1s)\n== 20261218100000-b: migrated (0.2s)\n';
    const done = startPrepare('org-1', 'ops', { spawn: () => fakeChild(out, 0), check });
    expect(prepareState('org-1').running).toBe(true);
    await done;
    expect(check).toHaveBeenCalledWith('org-1', 'ops');
    expect(prepareState('org-1')).toMatchObject({ running: false, ok: true, message: '2 migration(s) applied. Connected. Schema is up to date.' });
  });

  it('one run at a time per organization', async () => {
    const done = startPrepare('org-2', 'ops', { spawn: () => fakeChild('', 0), check: async () => ok });
    expect(() => startPrepare('org-2', 'ops', { spawn: () => fakeChild('', 0), check: async () => ok })).toThrow(/already being set up/);
    await done;
    expect(prepareState('org-2').message).toMatch(/already up to date/);
  });

  it('a failed run shows the reason without any connection string or password, and does not test', async () => {
    const check = vi.fn(async () => ok);
    const out = 'Loaded configuration\nERROR: permission denied for schema public (postgres://u:hunter2@db.acme.com/x)\n';
    await startPrepare('org-3', 'ops', { spawn: () => fakeChild(out, 1), check });
    const state = prepareState('org-3');
    expect(state).toMatchObject({ running: false, ok: false });
    expect(state.message).toMatch(/^Setting up the tables failed: ERROR: permission denied for schema public/);
    expect(state.message).not.toContain('hunter2');
    expect(check).not.toHaveBeenCalled();
  });

  it('reports progress while it runs: how many applied, which one now, and where among all migrations', () => {
    const files = ['20261201000000-a.js', '20261202000000-b.js', '20261203000000-c.js', '20261204000000-d.js'];
    const out = '== 20261201000000-a: migrating =======\n== 20261201000000-a: migrated (0.1s)\n\n== 20261202000000-b: migrating =======\n';
    expect(parseProgress(out, files)).toEqual({ migrated: 1, current: '20261202000000-b', position: 2, total: 4, recent: ['20261201000000-a'] });
    expect(parseProgress('', files)).toEqual({ migrated: 0, current: null, position: null, total: 4, recent: [] });
  });

  it('progress survives a line split across output chunks', async () => {
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    let release: () => void = () => undefined;
    const done = startPrepare('org-4', 'ops', { spawn: () => child, check: async () => ok });
    child.stdout.write('== 20261217100000-a: migr');
    child.stdout.write('ated (0.1s)\n== 20261218100000-b: migrating ===\n');
    await new Promise<void>((r) => { release = r; setTimeout(release, 20); });
    expect(prepareState('org-4')).toMatchObject({ running: true, progress: { migrated: 1, current: '20261218100000-b' } });
    expect(prepareState('org-4').progress.total).toBeGreaterThan(100);
    child.emit('close', 0);
    await done;
    expect(prepareState('org-4').message).toMatch(/^1 migration\(s\) applied/);
  });

  it('prefers the script’s own message, and redacts password pairs', () => {
    expect(failureLine('x\nmigrate-org-database: The host resolves to an address that is not allowed.\n')).toBe('The host resolves to an address that is not allowed.');
    expect(redactOutput('password=abc123 next')).toBe('password=[redacted] next');
    expect(migratedCount('nothing')).toBe(0);
  });
});
