import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LABEL, checkMigrations, githubLabel } from '../../scripts/migration-check.js';

// A real pull request in a throwaway git repository; only the label is faked.
let dir: string;
let base: string;
let labelled: boolean;
const labels = { has: async () => labelled, remove: async () => { labelled = false; } };

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function commit(file: string, content = file): string {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
  git('add', '-A');
  git('commit', '-qm', file);
  return git('rev-parse', 'HEAD');
}
const opened = (head: string) => checkMigrations({ action: 'opened', base, head }, labels, dir);
const pushed = (before: string, head: string) => checkMigrations({ action: 'synchronize', before, base, head }, labels, dir);
const labelAdded = (head: string) => { labelled = true; return checkMigrations({ action: 'labeled', base, head }, labels, dir); };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migration-check-'));
  labelled = false;
  git('init', '-q', '-b', 'main');
  base = commit('db/migrations/001-old.js');
  git('checkout', '-qb', 'work');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

describe('Database update needed', () => {
  it('passes without a migration', async () => {
    expect(await opened(commit('app/page.tsx'))).toMatchObject({ ok: true, migrations: [] });
  });

  it('new migration fails, the label passes it, and another migration fails it again', async () => {
    const first = commit('db/migrations/002-new.js');
    const before = await opened(first);
    expect(before).toMatchObject({ ok: false, migrations: ['db/migrations/002-new.js'] });
    expect(before.message).toContain('db/migrations/002-new.js');

    expect(await labelAdded(first)).toMatchObject({ ok: true });

    const second = commit('db/migrations/003-another.js');
    expect(await pushed(first, second)).toMatchObject({ ok: false, labelRemoved: true, migrations: ['db/migrations/002-new.js', 'db/migrations/003-another.js'] });
    expect(labelled).toBe(false);
    expect(await pushed(second, commit('app/page.tsx'))).toMatchObject({ ok: false });
    expect(await labelAdded(git('rev-parse', 'HEAD'))).toMatchObject({ ok: true });
  });

  it('changing an approved migration removes the label', async () => {
    const first = commit('db/migrations/002-new.js');
    await labelAdded(first);
    expect(await pushed(first, commit('db/migrations/002-new.js', 'changed'))).toMatchObject({ ok: false, labelRemoved: true });
  });

  it('a push without a migration keeps the label', async () => {
    const first = commit('db/migrations/002-new.js');
    await labelAdded(first);
    expect(await pushed(first, commit('app/page.tsx'))).toMatchObject({ ok: true, labelRemoved: false });
    expect(labelled).toBe(true);
  });

  it('migrations that arrive by merging the base branch are not this pull request’s', async () => {
    const first = commit('db/migrations/002-new.js');
    await labelAdded(first);
    git('checkout', '-q', 'main');
    base = commit('db/migrations/004-from-main.js');
    git('checkout', '-q', 'work');
    git('merge', '-q', '--no-edit', 'main');
    expect(await pushed(first, git('rev-parse', 'HEAD'))).toMatchObject({ ok: true, migrations: ['db/migrations/002-new.js'] });
  });

  it('removes the label when what was approved cannot be known', async () => {
    const head = commit('db/migrations/002-new.js');
    labelled = true;
    expect(await pushed('0123456789012345678901234567890123456789', head)).toMatchObject({ ok: false, labelRemoved: true });
    labelled = true;
    expect(await checkMigrations({ action: 'reopened', base, head }, labels, dir)).toMatchObject({ ok: false, labelRemoved: true });
    labelled = true;
    expect(await checkMigrations({ action: 'edited', base, head, baseChanged: true }, labels, dir)).toMatchObject({ ok: false, labelRemoved: true });
    labelled = true;
    expect(await checkMigrations({ action: 'edited', base, head }, labels, dir)).toMatchObject({ ok: true });
  });

  it('fails when the label cannot be read or removed', async () => {
    const label = githubLabel({ repository: 'o/r', number: 1, token: 't' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    await expect(label.has()).rejects.toThrow('403');
    await expect(label.remove()).rejects.toThrow('by hand');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ name: LABEL }])));
    expect(await label.has()).toBe(true);
  });
});
