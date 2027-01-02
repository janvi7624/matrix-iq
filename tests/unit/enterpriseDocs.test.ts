/**
 * The enterprise documentation (docs/enterprise/) against the code, so it
 * cannot drift: every documented endpoint exists with its method, every route
 * in the enterprise areas is documented, every migration is in the schema doc,
 * every documented variable is in .env.example, and every relative link works.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { EXPECTED_SCHEMA_VERSION } from '../../lib/infrastructure/schemaVersion';

const ROOT = process.cwd();
const DOCS = join(ROOT, 'docs', 'enterprise');
const read = (file: string) => readFileSync(join(DOCS, file), 'utf8');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/** Route folders (relative to app/api) whose every endpoint must be in api.md. */
const AREAS = [
  'platform/customizations',
  'platform/gst',
  'platform/invoices',
  'platform/payments',
  'platform/modules',
  'platform/notifications',
  'platform/plans',
  'platform/team',
  'platform/audit/verify',
  'platform/auth/step-up',
  'platform/auth/logout',
  'platform/organizations/[id]/entitlements',
  'platform/organizations/[id]/infrastructure',
  'platform/organizations/[id]/infrastructure-billing',
  'admin/customizations',
  'settings/infrastructure',
  'public/csp-report'
];

function routeFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === 'route.ts' ? [full] : [];
  });
}

function exportedMethods(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  return METHODS.filter((m) => new RegExp(`export\\s+(async\\s+)?(function|const)\\s+${m}\\b`).test(src));
}

/** `| METHOD | `/api/...` |` rows of api.md. */
function documentedEndpoints(): Array<{ method: string; path: string }> {
  return [...read('api.md').matchAll(/^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`(\/api\/[^`]+)`/gm)].map((m) => ({ method: m[1], path: m[2] }));
}

describe('api.md matches the route files', () => {
  const documented = documentedEndpoints();
  const key = (method: string, path: string) => `${method} ${path}`;
  const documentedKeys = new Set(documented.map((d) => key(d.method, d.path)));

  it('documents a reasonable number of endpoints', () => {
    expect(documented.length).toBeGreaterThan(60);
  });

  it('every documented endpoint exists and exports its method', () => {
    const missing = documented.filter(({ method, path }) => {
      const file = join(ROOT, 'app', path, 'route.ts');
      return !existsSync(file) || !exportedMethods(file).includes(method);
    });
    expect(missing).toEqual([]);
  });

  it('every endpoint in the enterprise areas is documented', () => {
    const undocumented: string[] = [];
    for (const area of AREAS) {
      for (const file of routeFiles(join(ROOT, 'app', 'api', ...area.split('/')))) {
        const path = '/' + relative(join(ROOT, 'app'), dirname(file)).split(sep).join('/');
        for (const method of exportedMethods(file)) if (!documentedKeys.has(key(method, path))) undocumented.push(key(method, path));
      }
    }
    expect(undocumented).toEqual([]);
  });

  it('every route marked step-up in the code is marked step-up in api.md, and vice versa', () => {
    const doc = read('api.md');
    const rowFor = (method: string, path: string) => doc.split('\n').find((l) => l.startsWith(`| ${method} | \`${path}\``)) ?? '';
    const mismatched: string[] = [];
    for (const area of AREAS) {
      for (const file of routeFiles(join(ROOT, 'app', 'api', ...area.split('/')))) {
        const path = '/' + relative(join(ROOT, 'app'), dirname(file)).split(sep).join('/');
        const src = readFileSync(file, 'utf8');
        const codeStepUp = /stepUp: true|requireStepUp\(/.test(src);
        for (const method of exportedMethods(file)) {
          const row = rowFor(method, path);
          // A file may guard only some methods (e.g. PUT, not GET): the doc may mark a subset, never a route without it.
          if (/\*\*step-up\*\*/.test(row) && !codeStepUp) mismatched.push(`${key(method, path)} documented as step-up, code has none`);
        }
        if (codeStepUp && !exportedMethods(file).some((m) => /\*\*step-up\*\*/.test(rowFor(m, path)))) mismatched.push(`${path} requires step-up, api.md doesn't say so`);
      }
    }
    expect(mismatched).toEqual([]);
  });
});

describe('database-schema.md matches the migrations', () => {
  const files = readdirSync(join(ROOT, 'db', 'migrations')).filter((f) => f.endsWith('.js') && f >= '20261217100000').sort();

  it('lists every enterprise migration file', () => {
    const doc = read('database-schema.md');
    expect(files.length).toBeGreaterThanOrEqual(10);
    expect(files.filter((f) => !doc.includes(f))).toEqual([]);
  });

  it('the newest migration is the expected schema version', () => {
    expect(files[files.length - 1]).toBe(EXPECTED_SCHEMA_VERSION);
  });

  it('operations.md gives rollback guidance for every enterprise migration', () => {
    const doc = read('operations.md');
    expect(files.map((f) => f.replace(/\.js$/, '')).filter((f) => !doc.includes(f))).toEqual([]);
  });
});

describe('environment.md matches .env.example', () => {
  const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
  const inExample = (name: string) => new RegExp(`^#?\\s*${name}=`, 'm').test(example);
  // First-column variables of environment.md's tables.
  const documented = [...read('environment.md').matchAll(/^\|\s*((?:`[A-Z][A-Z0-9_]+`(?:,\s*)?)+)\s*\|/gm)].flatMap((m) => [...m[1].matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((v) => v[1]));

  it('every variable it documents is in .env.example', () => {
    expect(documented.length).toBeGreaterThan(15);
    expect([...new Set(documented)].filter((v) => !inExample(v))).toEqual([]);
  });

  it('every enterprise variable in .env.example is documented', () => {
    const enterprise = [
      'TENANT_SCOPING', 'MODULE_ENTITLEMENTS', 'DEDICATED_DATABASES', 'DEDICATED_DB_CONNECTION_BUDGET',
      'INFRA_SECRETS_KEY', 'INFRA_VAULT_KEYS', 'INFRA_ALLOW_LOCAL_TARGETS', 'ORG_STORAGE_ROUTING',
      'AWS_S3_PRINCIPAL_ARN', 'DATABASE_SSL_MODE', 'DATABASE_SSL_CA', 'CSP_MODE', 'CSP_SCRIPT_NONCE', 'RATE_LIMIT_STORE', 'PLATFORM_MFA',
      'TEST_DATABASE_URL', 'TEST_DEDICATED_DATABASE_URL', 'TEST_MIGRATION_DATABASE_URL'
    ];
    expect(enterprise.filter((v) => !inExample(v))).toEqual([]);
    expect(enterprise.filter((v) => !documented.includes(v))).toEqual([]);
  });

  it('.env.example lists no variable twice', () => {
    const names = [...example.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });
});

describe('docs/enterprise links', () => {
  it('every relative link points at a file that exists', () => {
    const broken: string[] = [];
    for (const file of readdirSync(DOCS).filter((f) => f.endsWith('.md'))) {
      for (const m of read(file).matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
        const target = m[1];
        if (/^[a-z]+:/i.test(target)) continue;
        if (!existsSync(resolve(DOCS, target))) broken.push(`${file} → ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('every in-page anchor that docs link to exists', () => {
    const broken: string[] = [];
    const anchorsOf = (file: string) => {
      const text = read(file);
      const ids = [...text.matchAll(/<a id="([^"]+)">/g)].map((m) => m[1]);
      const headings = [...text.matchAll(/^#+\s+(.+)$/gm)].map((m) =>
        m[1].toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-')
      );
      return new Set([...ids, ...headings]);
    };
    for (const file of readdirSync(DOCS).filter((f) => f.endsWith('.md'))) {
      for (const m of read(file).matchAll(/\]\(([^)#\s]*\.md)?#([^)]+)\)/g)) {
        const target = m[1] ?? file;
        if (target.startsWith('..')) continue;
        if (!anchorsOf(target).has(m[2])) broken.push(`${file} → ${target}#${m[2]}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
