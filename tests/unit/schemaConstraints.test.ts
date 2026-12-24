/**
 * Database CHECK constraints against the values the code really writes.
 *
 * The unit tests run on in-memory fakes that never enforce CHECK constraints,
 * so a constraint that refuses a value the code produces only fails on a real
 * database. That happened: organization_database_configs.secret_ref allowed
 * env:/local:/aws-sm: but approving a request writes vault:<id>
 * (fixed by 20261225100000-database-config-vault-refs). These tests read the
 * newest definition of each constraint from the migrations' up() steps and
 * run it against the code's own values.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseSecretRef } from '../../lib/infrastructure/secretBox';

const DIR = join(process.cwd(), 'db', 'migrations');

/** The up() part of every migration, oldest first. */
function upSteps(): Array<{ file: string; up: string }> {
  return readdirSync(DIR)
    .filter((f) => f.endsWith('.js'))
    .sort()
    .map((file) => {
      const src = readFileSync(join(DIR, file), 'utf8');
      const start = src.search(/async up\s*\(|up:\s*async/);
      const end = src.search(/async down\s*\(|down:\s*async/);
      return { file, up: start >= 0 ? src.slice(start, end > start ? end : undefined) : '' };
    });
}

/** The regular expression in the newest `name CHECK (… ~ '<re>')`, with the file that defines it. */
function latestRegexCheck(name: string): { file: string; re: RegExp } {
  let found: { file: string; re: RegExp } | null = null;
  for (const { file, up } of upSteps()) {
    const at = up.lastIndexOf(name);
    if (at < 0) continue;
    const tail = up.slice(at, at + 400);
    // Inline literal, or a JS constant interpolated with ${…}.
    let pattern = tail.match(/~\s*'([^']+)'/)?.[1];
    if (!pattern) {
      const constName = tail.match(/~\s*\$\{(\w+)\}/)?.[1];
      const src = readFileSync(join(DIR, file), 'utf8');
      pattern = constName ? src.match(new RegExp(`const ${constName}\\s*=\\s*"'([^']+)'"`))?.[1] : undefined;
    }
    if (pattern) found = { file, re: new RegExp(pattern) };
  }
  if (!found) throw new Error(`no CHECK named ${name} with a regular expression`);
  return found;
}

describe('secret reference constraints accept every reference the code writes', () => {
  const kinds: Record<string, string> = {
    env: 'env:ORG_DB_PASSWORD',
    local: `local:${randomUUID()}`,
    vault: `vault:${randomUUID()}`,
    'aws-sm': 'aws-sm:arn:aws:secretsmanager:ap-south-1:123456789012:secret:org-db'
  };

  it('the sample references are the ones the secret box itself accepts', () => {
    for (const [kind, ref] of Object.entries(kinds)) expect(parseSecretRef(ref)?.kind).toBe(kind);
  });

  it('organization_database_configs.secret_ref accepts env:, local: and vault: (and the reserved aws-sm:)', () => {
    const { file, re } = latestRegexCheck('odc_secret_ref_check');
    for (const ref of Object.values(kinds)) expect(re.test(ref), `${file} refuses ${ref.split(':')[0]}:`).toBe(true);
    expect(re.test('postgres://user:pw@host/db')).toBe(false);
    expect(re.test('plain-password')).toBe(false);
  });

  it('the newest definition is the vault fix, not the original', () => {
    expect(latestRegexCheck('odc_secret_ref_check').file).toBe('20261225100000-database-config-vault-refs.js');
  });
});
