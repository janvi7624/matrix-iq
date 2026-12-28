import { spawnSync } from 'child_process';
import { describe, expect, it } from 'vitest';

// scripts/sync-prod-to-dev.js erases its target, so it must refuse one that is
// not named as a dev database. Both URLs point at a port nothing listens on: a
// name that is accepted gets as far as a refused connection, never a database.
const url = (name: string) => `postgres://u:hidden-password@127.0.0.1:1/${name}`;
function run(target: string, source = 'matrixiq') {
  const r = spawnSync(process.execPath, ['scripts/sync-prod-to-dev.js', '--yes'], {
    encoding: 'utf8',
    env: { ...process.env, SYNC_SOURCE_DATABASE_URL: url(source), SYNC_TARGET_DATABASE_URL: url(target) }
  });
  return { status: r.status, out: r.stdout + r.stderr };
}

describe('sync-prod-to-dev target check', () => {
  it.each(['matrixiq', 'matrixiq_prod', 'postgres', 'devices', 'prod_dev'])('refuses %s, even with --yes', (name) => {
    const { status, out } = run(name, 'matrixiq_dev');
    expect(status).toBe(1);
    expect(out).toContain('is not named as a dev database');
    expect(out).not.toContain('ECONNREFUSED');
    expect(out).not.toContain('hidden-password');
  });

  it.each(['matrixiq_dev', 'dev-copy', 'matrixiq_development'])('accepts %s', (name) => {
    const { status, out } = run(name);
    expect(status).toBe(1);
    expect(out).not.toContain('is not named as a dev database');
    expect(out).toContain('ECONNREFUSED');
  });
});
