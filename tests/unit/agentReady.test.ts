import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as robots } from '../../app/robots.txt/route';
import { isPrivateAppPath } from '../../lib/appSections';
import { FEATURE_PAGES } from '../../lib/featurePages';
import type { PublicPricingCatalog } from '../../lib/publicPricing';
import { prefersMarkdown } from '../../lib/publicSite/accept';
import { AGENT_TOOLS } from '../../lib/publicSite/agentTools';
import { CATEGORY_PAGE, GUIDE_PAGES, RESOURCES_PAGE } from '../../lib/publicSite/guidePages';
import { INFO_PAGES } from '../../lib/publicSite/infoPages';
import { publicPageMarkdown } from '../../lib/publicSite/markdown';
import { SERVER_CARD, WELL_KNOWN_CARD, answerMcp } from '../../lib/publicSite/mcp';
import { PUBLIC_SEO_PAGES } from '../../lib/seo';

const ROOT = join(__dirname, '..', '..');
const catalog = { plans: [{ name: 'QA plan', monthlyPrice: 1234, includedUsers: 5, storageGb: 10 }], gstRate: 18, annualDiscountPct: 10 } as unknown as PublicPricingCatalog;
const read = (path: string) => publicPageMarkdown(path, async () => catalog);

let proxy: (typeof import('../../proxy'))['proxy'];
beforeAll(async () => {
  process.env.ADMIN_SESSION_SECRET ||= 'qa-test-secret-qa-test-secret-qa-test';
  ({ proxy } = await import('../../proxy'));
});
const visit = (path: string, accept = 'text/html') => proxy(new NextRequest(`https://app.test${path}`, { headers: { accept } }));

// A rewrite or "next" would hand the request to the app, so neither may appear.
function expectClosed404(res: Response, path: string) {
  expect(res.status, path).toBe(404);
  for (const header of ['x-middleware-next', 'x-middleware-rewrite', 'location']) expect(res.headers.get(header), `${path} ${header}`).toBeNull();
}

describe('addresses for signed-out visitors', () => {
  const OPEN = ['about', 'business-management-software-india', 'careers', 'contact', 'terms', 'features', 'login', 'pricing', 'request-demo', 'resources', 'robots.txt', '.well-known', 'api', 'platform'];
  it('every folder under app/ is either open or in the signed-in list', () => {
    const folders = readdirSync(join(ROOT, 'app'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    expect(folders.filter((f) => !OPEN.includes(f) && !isPrivateAppPath(`/${f}`))).toEqual([]);
    expect(OPEN.filter((f) => isPrivateAppPath(`/${f}`))).toEqual([]);
  });
  it('a signed-in area still goes to login; an unknown address goes to the 404 page; APIs still answer 401', async () => {
    for (const path of ['/leads', '/tms/projects/1', '/admin/users']) expect((await visit(path)).headers.get('location'), path).toContain('/login?next=');
    for (const path of ['/no-such-page', '/a/b', '/leadsX']) {
      const res = await visit(path);
      expect(res.headers.get('location'), path).toBeNull();
      expectClosed404(res, path);
      expect(await res.text(), path).toContain('Page not found');
    }
    expect((await visit('/api/leads')).status).toBe(401);
    expect((await visit('/api/no-such')).status).toBe(401);
  });
});

describe('public pages', () => {
  it('each opens without a login, has a real route, and links only to public pages', async () => {
    const paths = new Set<string>([...PUBLIC_SEO_PAGES.map((p) => p.path), ...FEATURE_PAGES.map((p) => `/features/${p.slug}`), '/login']);
    for (const path of paths) expect((await visit(path)).headers.get('location'), path).toBeNull();
    for (const page of [...INFO_PAGES, CATEGORY_PAGE, RESOURCES_PAGE, ...GUIDE_PAGES]) {
      for (const href of page.sections.flatMap((s) => s.links ?? []).map((l) => l.href)) if (href.startsWith('/')) expect(paths.has(href), `${page.path} -> ${href}`).toBe(true);
    }
    expectClosed404(await visit('/resources/no-such-guide'), '/resources/no-such-guide');
  });
});

it('the 404 carries the per-request policy when script nonces are on', async () => {
  vi.stubEnv('MX_CSP_MODE', 'enforce');
  vi.stubEnv('MX_CSP_SCRIPT_NONCE', 'on');
  try {
    const policy = async (path: string) => (await visit(path)).headers.get('content-security-policy')?.replace(/'nonce-[^']+'/, 'NONCE');
    expect(await policy('/no-such-page')).toContain('NONCE');
    expect(await policy('/no-such-page')).toBe(await policy('/login'));
  } finally {
    vi.unstubAllEnvs();
  }
});

describe('a signed-in section missing from the list', () => {
  it('stays closed: the proxy answers itself and never passes the request on', async () => {
    vi.resetModules();
    vi.doMock('../../lib/appSections', () => ({ isPrivateAppPath: () => false }));
    try {
      const { proxy: unlisted } = await import('../../proxy');
      for (const path of ['/leads', '/tms/projects/1', '/admin/users']) expectClosed404(await unlisted(new NextRequest(`https://app.test${path}`)), path);
    } finally {
      vi.doUnmock('../../lib/appSections');
      vi.resetModules();
    }
  });
});

describe('Markdown copies', () => {
  it('only for clients that ask for it', () => {
    expect(prefersMarkdown('text/markdown')).toBe(true);
    expect(prefersMarkdown('text/markdown, text/html, */*')).toBe(true);
    expect(prefersMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=0')).toBe(false);
    expect(prefersMarkdown('text/html,application/xhtml+xml,*/*;q=0.8')).toBe(false);
    expect(prefersMarkdown(null)).toBe(false);
  });
  it('the proxy serves them for public pages only', async () => {
    // The mark next.config.ts's rewrites look for; test:built checks the page itself.
    const MARK = 'x-middleware-request-x-mx-markdown';
    for (const path of ['/', '/features/crm']) {
      expect((await visit(path, 'text/markdown')).headers.get(MARK), path).toBe('1');
      expect((await visit(path)).headers.get(MARK), path).toBeNull();
    }
    for (const path of ['/', '/login', '/leads']) {
      const forged = await proxy(new NextRequest(`https://app.test${path}`, { headers: { 'x-mx-markdown': '1' } }));
      expect(forged.headers.get(MARK), path).toBeNull();
    }
    expect((await visit('/leads', 'text/markdown')).headers.get('location')).toContain('/login');
  });
  it('exist for every public page, and for nothing else', async () => {
    for (const path of [...PUBLIC_SEO_PAGES.map((p) => p.path), ...FEATURE_PAGES.map((p) => `/features/${p.slug}`)]) expect(await read(path), path).toMatch(/^# /);
    expect(await read('/pricing')).toContain('1,234');
    for (const path of ['/leads', '/features/none', '/login']) expect(await read(path), path).toBeNull();
  });
});

describe('public MCP server', () => {
  const call = (method: string, params?: unknown, id: unknown = 1) => answerMcp({ jsonrpc: '2.0', id, method, params }, read) as Promise<{ result: any; error: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  it('answers initialize, tools/list and tools/call as the cards describe', async () => {
    const init = (await call('initialize', { protocolVersion: '2025-06-18' })).result;
    expect(init.protocolVersion).toBe('2025-06-18');
    expect((await call('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion).toBe(WELL_KNOWN_CARD.protocolVersion);
    expect(init.serverInfo).toEqual(WELL_KNOWN_CARD.serverInfo);
    expect(init.capabilities).toEqual(WELL_KNOWN_CARD.capabilities);
    expect(SERVER_CARD.remotes[0].url).toBe(WELL_KNOWN_CARD.transport.endpoint);
    expect(SERVER_CARD.description.length).toBeLessThanOrEqual(100);
    const { tools } = (await call('tools/list')).result;
    expect(tools).toHaveLength(AGENT_TOOLS.length);
    for (const tool of tools) expect((await call('tools/call', { name: tool.name, arguments: {} })).result.content[0].text, tool.name).toMatch(/^# /);
    expect((await call('tools/call', { name: 'get_features', arguments: { feature: 'crm' } })).result.content[0].text).toContain('# CRM');
  });
  it('refuses bad input and does not answer notifications', async () => {
    for (const feature of ['../../leads', 7, null]) expect((await call('tools/call', { name: 'get_features', arguments: { feature } })).result.isError).toBe(true);
    expect((await call('tools/call', { name: 'nope' })).error.code).toBe(-32602);
    expect((await call('resources/list')).error.code).toBe(-32601);
    expect(((await answerMcp([], read)) as { error: { code: number } }).error.code).toBe(-32600);
    expect(await answerMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, read)).toBeNull();
  });
});

describe('robots.txt and llms.txt', () => {
  const text = (host: string) => robots(new Request('https://app.test/robots.txt', { headers: { host } })).text();
  it('declares content signals on the main site; other addresses disallow everything', async () => {
    expect(await text('matrix-iq.nantatech.com')).toContain('\nContent-Signal: search=yes, ai-input=yes, ai-train=no\n');
    // Open by default: a public page must never need adding to robots.txt.
    const main = await text('matrix-iq.nantatech.com');
    expect(main).toContain('\nAllow: /\n');
    expect(main.match(/^Disallow: .*/gm)).toEqual(['Disallow: /api/']);
    expect(await text('acme.example.com')).toBe('User-Agent: *\nDisallow: /\n');
  });
  it('llms.txt has a title, a summary and links to every public page', () => {
    const llms = readFileSync(join(ROOT, 'public', 'llms.txt'), 'utf8');
    expect(llms).toMatch(/^# MatrixIQ\r?\n\r?\n> /);
    for (const p of [...INFO_PAGES.map((i) => i.path), ...PUBLIC_SEO_PAGES.map((i) => i.path), ...FEATURE_PAGES.map((f) => `/features/${f.slug}`)]) expect(llms, p).toContain(`](https://matrix-iq.nantatech.com${p})`);
  });
});
