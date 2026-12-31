import http from 'node:http';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtRoutes, compileRoutes, safePerfId, safeRoute } from '@/lib/perfRoutes';

/** Every page and API route under app/, as Next names them. */
function appRoutes(): string[] {
  const root = path.resolve(__dirname, '../../app');
  return (readdirSync(root, { recursive: true }) as string[])
    .map((f) => f.replace(/\\/g, '/'))
    .filter((f) => /(^|\/)(page\.tsx|route\.tsx?)$/.test(f))
    .map((f) => `/${f.split('/').slice(0, -1).filter((s) => !/^\(.*\)$/.test(s)).join('/')}`);
}

const pages = appRoutes();
const routes = compileRoutes(pages);
const TOKEN = 'Zk3vQ-9f_LiveShareToken8812';

describe('safeRoute: the timing log names the route, never its values', () => {
  it('hides the token of a share link', () => {
    expect(safeRoute(`/share/design/${TOKEN}`, routes)).toBe('/share/design/[token]');
    expect(safeRoute(`/share/design/${TOKEN}/?a=${TOKEN}#${TOKEN}`, routes)).toBe('/share/design/[token]');
  });

  it('hides numeric ids, uuids and slugs', () => {
    expect(safeRoute('/projects/1024', routes)).toBe('/projects/[id]');
    expect(safeRoute('/api/leads/3f0c1c1e-1111-4222-8333-444455556666', routes)).toBe('/api/leads/[id]');
    expect(safeRoute('/resources/some-customer-name', routes)).toBe('/resources/[slug]');
  });

  it('gives only the first segment of an unknown path', () => {
    expect(safeRoute(`/share/nothing-here/${TOKEN}`, routes)).toBe('/share');
    expect(safeRoute(`/share/design/${TOKEN}/extra`, routes)).toBe('/share');
    expect(safeRoute('/wp-admin/setup.php', routes)).toBe('/wp-admin');
  });

  it('hides a first segment that may itself be a token', () => {
    expect(safeRoute(`/${TOKEN}`, routes)).toBe('/[other]');
    expect(safeRoute(`http://host/${TOKEN}`, routes)).toBe('/[other]');
  });

  it('prefers a fixed page over a dynamic one beside it', () => {
    const list = compileRoutes(['/a/[...rest]', '/a/[id]', '/a/new', '/a/[id]/edit', '/a/new/[step]']);
    expect(['/a/new', '/a/7', '/a/7/edit', '/a/new/edit', '/a/x/y/z'].map((p) => safeRoute(p, list))).toEqual(['/a/new', '/a/[id]', '/a/[id]/edit', '/a/new/[step]', '/a/[...rest]']);
  });

  it('keeps fixed routes readable', () => {
    for (const p of ['/', '/api/sidebar', '/demo-schedule']) expect(safeRoute(p, routes)).toBe(p);
  });

  it('leaks no value on any dynamic route of the app, known or not', () => {
    const dynamic = pages.filter((p) => p.includes('['));
    expect(dynamic.length).toBeGreaterThan(100);
    for (const page of dynamic) {
      for (const value of [TOKEN, '4711', 'acme-industries']) {
        const url = page.replace(/\[\[?\.\.\.[^\]]+\]\]?/g, `${value}/${value}`).replace(/\[[^\]]+\]/g, value);
        expect(safeRoute(url, routes), page).not.toContain(value);
        expect(safeRoute(url, []), page).not.toContain(value);
      }
    }
  });
});

describe('safePerfId', () => {
  it('keeps the short format and drops everything else', () => {
    expect(safePerfId('home-12')).toBe('home-12');
    for (const bad of [undefined, '', 'home', TOKEN, 'home-12 x', 'home-12\n', 'Home-12', 'a'.repeat(13) + '-1', 'home-1234567', ['home-12'], 'user@example.com']) expect(safePerfId(bad)).toBeUndefined();
  });
});

describe('builtRoutes', () => {
  it("reads Next's route list, and knows nothing without it", () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'perf-routes-'));
    try {
      expect(builtRoutes(dir)).toEqual([]);
      writeFileSync(path.join(dir, 'routes-manifest.json'), JSON.stringify({ staticRoutes: [{ page: '/' }], dynamicRoutes: [{ page: '/share/design/[token]' }] }));
      expect(safeRoute(`/share/design/${TOKEN}`, builtRoutes(dir))).toBe('/share/design/[token]');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the printed line', () => {
  const emit = http.Server.prototype.emit;
  afterEach(() => {
    http.Server.prototype.emit = emit;
    globalThis.__mxPerfHttp = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('carries neither the token nor a free-form x-perf-id', async () => {
    vi.stubEnv('PERF_TIMING', '1');
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line) => void lines.push(String(line)));
    const { timeHttpRequests } = await import('@/lib/perfTiming');
    timeHttpRequests();
    const server = http.createServer((_req, res) => res.end('ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    await (await fetch(`${base}/share/design/${TOKEN}?t=${TOKEN}`, { headers: { 'x-perf-id': TOKEN } })).text();
    await (await fetch(`${base}/api/sidebar`, { headers: { 'x-perf-id': 'home-12' } })).text();
    await vi.waitFor(() => expect(lines).toHaveLength(2));
    await new Promise((r) => server.close(r));
    expect(lines.join('\n')).not.toContain(TOKEN);
    expect(lines[0]).toContain('"path":"/share');
    expect(lines[0]).not.toContain('"id"');
    expect(lines[1]).toContain('"id":"home-12"');
  });
});
