import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { calls, replies } = vi.hoisted(() => ({ calls: [] as { sql: string; replacements: Record<string, unknown> }[], replies: [] as unknown[] }));
vi.mock('../../lib/db', () => ({
  db: {},
  sequelize: {
    query: vi.fn(async (sql: string, o: { replacements: Record<string, unknown> }) => {
      calls.push({ sql, replacements: o.replacements });
      return replies.shift() ?? [];
    }),
    transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn({}))
  }
}));

import { buildCompanyQuery, buildPlaceQuery, MAX_RESULTS, overpassProvider, parseCompanies, parsePlace } from '../../lib/acquisition/discovery/overpass';
import { addDiscovered, DAILY_SEARCH_LIMIT, searchCompanies } from '../../lib/acquisition/discovery/service';
import { DISCOVERY_CATEGORIES, DiscoveryError, MAX_ADD, parseDiscoveryQuery, type DiscoveryCategory, type DiscoveryProvider } from '../../lib/acquisition/discovery/types';

const Q = { city: 'Surat', category: 'hotel' as const };
const SURAT = { type: 'node', id: 1, lat: 21.17, lon: 72.83, tags: { place: 'city', name: 'Surat', population: '4,467,797' } };
const INDIA = { type: 'area', id: 3600304716 };
const AT: [number, number] = [21.17, 72.83];
const hotel = (id: number, name: string, tags = {}, lat = 21.18) => ({ type: 'way', id, center: { lat, lon: 72.83 }, tags: { name, tourism: 'hotel', ...tags } });

beforeEach(() => {
  calls.length = 0;
  replies.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('query input', () => {
  it('accepts city names and closes the character set to query syntax', () => {
    for (const city of ['Surat', 'Navi Mumbai', "St. John's", 'સુરત']) expect(parseDiscoveryQuery({ city, category: 'hotel' }).ok, city).toBe(true);
    for (const city of ['', 'S', 'Surat"];out;', 'a[b]', 'x\\', 'Surat;', '123']) expect(parseDiscoveryQuery({ city, category: 'hotel' }).ok, city).toBe(false);
    for (const category of ['', 'nope', 'toString', '__proto__', null]) expect(parseDiscoveryQuery({ city: 'Surat', category }).ok).toBe(false);
  });
  it('builds one bounded rectangle for every category', () => {
    for (const category of Object.keys(DISCOVERY_CATEGORIES) as DiscoveryCategory[]) {
      const s = buildCompanyQuery(category, AT);
      expect(s).toContain('[bbox:21.0351,72.6853,21.3049,72.9747]');
      expect(s).toContain(`out tags center ${MAX_RESULTS + 1};`);
    }
    expect(buildPlaceQuery(Q, 'x"];')).toContain('"ISO3166-1"="IN"');
  });
});

describe('reading map data', () => {
  it('keeps company facts and drops phones, emails and people', () => {
    const r = parseCompanies({ elements: [hotel(2, 'QA_TEST_ Inn', { phone: '+91 98765 43210', email: 'a@example.com', operator: 'QA Person', website: 'https://qa.example', 'addr:suburb': 'Adajan' })] }, Q, AT);
    expect(r).toEqual({ truncated: false, companies: [{ externalId: 'way/2', name: 'QA_TEST_ Inn', website: 'https://qa.example', city: 'Surat', locality: 'Adajan', industry: 'Hospitality' }] });
  });
  it('picks the largest town of that name inside the country', () => {
    const australia = { ...SURAT, id: 8, lat: -27, tags: { place: 'town', name: 'Surat', population: '99999999' } };
    const small = { ...SURAT, id: 9, lat: 25, tags: { place: 'town', name: 'Surat', population: '9000' } };
    expect(parsePlace({ elements: [australia, small, INDIA, SURAT, INDIA] }, 'Surat')).toEqual(AT);
  });
  it('drops the corners of the rectangle', () => {
    expect(parseCompanies({ elements: [hotel(2, 'QA_TEST_ Near'), hotel(3, 'QA_TEST_ Far', {}, 21.32)] }, Q, AT).companies.map((c) => c.name)).toEqual(['QA_TEST_ Near']);
  });
  it('merges a place mapped twice, puts websites first, and says when there was more', () => {
    const many = Array.from({ length: MAX_RESULTS + 1 }, (_, i) => hotel(i + 10, `QA_TEST_ ${i}`));
    expect(parseCompanies({ elements: many }, Q, AT)).toMatchObject({ truncated: true, companies: { length: MAX_RESULTS } });
    const r = parseCompanies({ elements: [hotel(2, 'QA_TEST_ A'), hotel(3, 'qa_test_ a'), hotel(4, 'QA_TEST_ B', { website: 'b.example' })] }, Q, AT);
    expect(r.companies.map((c) => c.externalId)).toEqual(['way/4', 'way/2']);
  });
  it('separates "no such city", "ran out of time" and "unreadable" from "no results"', () => {
    const code = (run: () => unknown) => { try { run(); return 'ok'; } catch (e) { return (e as DiscoveryError).code; } };
    expect(code(() => parsePlace({ elements: [] }, 'Surat'))).toBe('city_not_found');
    expect(code(() => parsePlace({ elements: [SURAT] }, 'Surat'))).toBe('city_not_found');
    expect(code(() => parseCompanies({ elements: [] }, Q, AT))).toBe('ok');
    expect(code(() => parseCompanies({ elements: [], remark: 'runtime error: Query timed out' }, Q, AT))).toBe('busy');
    expect(code(() => parsePlace(null, 'Surat'))).toBe('unavailable');
  });
});

describe('map service request', () => {
  const code = async () => overpassProvider.search(Q).then(() => 'ok', (e: DiscoveryError) => e.code);
  it('sends nothing until a permitted https server is set', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    for (const url of ['', 'http://maps.example/api', 'not a url', 'https://overpass-api.de/api/interpreter', 'https://lz4.overpass-api.de/api/interpreter']) {
      vi.stubEnv('ACQUISITION_DISCOVERY_URL', url);
      expect(await code(), url).toBe('not_configured');
    }
    expect(f).not.toHaveBeenCalled();
  });
  const server = (...statuses: number[]) => vi.fn(async (...[, init]: [string, RequestInit]) => {
    const status = statuses.shift() ?? 200;
    const place = String((init.body as URLSearchParams).get('data')).includes('is_in');
    return new Response(status === 200 ? JSON.stringify({ elements: place ? [SURAT, INDIA] : [hotel(2, 'QA_TEST_ Inn')] }) : '', { status });
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('ACQUISITION_DISCOVERY_URL', 'https://maps.example/SECRETKEY/api');
    vi.stubEnv('ACQUISITION_DISCOVERY_CONTACT', '');
  });
  afterEach(() => vi.useRealTimers());
  /** Runs a search with the waits skipped. */
  const settle = async <T,>(p: Promise<T>): Promise<T> => {
    let done = false;
    const watched = p.finally(() => { done = true; });
    watched.catch(() => undefined);
    while (!done) await vi.advanceTimersByTimeAsync(1_000);
    return watched;
  };
  it('finds the city, then its companies, and identifies the app generically', async () => {
    const f = server();
    vi.stubGlobal('fetch', f);
    expect((await settle(overpassProvider.search(Q))).companies).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(2);
    expect((f.mock.calls[0][1].headers as Record<string, string>)['User-Agent']).toBe('company-discovery/1.0');
  });
  it('waits and retries while the server is busy, then gives up in time', async () => {
    let f = server(504, 429, 200, 200);
    vi.stubGlobal('fetch', f);
    expect(await settle(code())).toBe('ok');
    expect(f).toHaveBeenCalledTimes(4);
    f = server(504, 504, 504, 504, 504);
    vi.stubGlobal('fetch', f);
    const from = Date.now();
    expect(await settle(code())).toBe('busy');
    expect(f).toHaveBeenCalledTimes(4);
    expect(Date.now() - from).toBeLessThan(55_000);
  });
  it('does not retry a refusal, and never puts the server address in an error', async () => {
    const f = server(403);
    vi.stubGlobal('fetch', f);
    expect(await settle(code())).toBe('unavailable');
    expect(f).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connect https://maps.example/SECRETKEY/api'); }));
    const message = await settle(overpassProvider.search(Q).then(() => '', (e: Error) => e.message));
    expect(message).toBe('The map service could not be reached.');
  });
});

describe('search limit and cache', () => {
  const company = { externalId: 'way/2', name: 'QA_TEST_ Inn Pvt Ltd', website: '', city: 'Surat', locality: '', industry: 'Hospitality' };
  const provider = (search: DiscoveryProvider['search']): DiscoveryProvider => ({ id: 'fake', attribution: { text: 't', url: 'u' }, search });
  it('reuses a recent search without calling the service, and flags known companies', async () => {
    const search = vi.fn();
    replies.push([], [{ id: 's1', created_at: '2026-12-01T00:00:00Z', result: { companies: [company], truncated: false } }], [{ company_key: 'qa test inn', website_domain: '' }]);
    const r = await searchCompanies('org-a', 'u1', Q, provider(search));
    expect(r).toMatchObject({ status: 'ok', cached: true, companies: [{ alreadyProspect: true }] });
    expect(search).not.toHaveBeenCalled();
  });
  it('stops at the daily limit before calling the service', async () => {
    const search = vi.fn();
    replies.push([], [], [{ n: String(DAILY_SEARCH_LIMIT) }]);
    expect((await searchCompanies('org-a', 'u1', Q, provider(search))).status).toBe('limit');
    expect(search).not.toHaveBeenCalled();
  });
  it('records the slot first, then the result, all inside the organisation', async () => {
    replies.push([], [], [{ n: '0' }], [{ id: 's1', created_at: '2026-12-26T00:00:00Z' }]);
    const r = await searchCompanies('org-a', 'u1', Q, provider(async () => ({ companies: [company], truncated: false })));
    expect(r).toMatchObject({ status: 'ok', cached: false, searchId: 's1' });
    expect(calls.every((c) => c.replacements.org === 'org-a')).toBe(true);
    expect(calls.findIndex((c) => /INSERT/.test(c.sql))).toBeLessThan(calls.findIndex((c) => /'done', result/.test(c.sql)));
  });
  it('counts a failed search, but not one that was never sent', async () => {
    for (const [code, sql] of [['busy', /'failed'/], ['not_configured', /^DELETE/]] as const) {
      calls.length = 0;
      replies.push([], [], [{ n: '0' }], [{ id: 's1', created_at: '2026-12-26T00:00:00Z' }]);
      await expect(searchCompanies('org-a', 'u1', Q, provider(async () => { throw new DiscoveryError(code, 'x'); }))).rejects.toThrow('x');
      expect(calls.at(-1)!.sql).toMatch(sql);
    }
  });

  it('adds only companies from the stored search, and counts duplicates', async () => {
    const stored = [{ category: 'hotel', result: { truncated: false, companies: [{ ...company, locality: 'call 98765 43210', website: 'not a url' }, { ...company, externalId: 'way/3' }] } }];
    replies.push(stored, [{ id: 'p1' }], []);
    expect(await addDiscovered('org-a', 'u1', 's1', ['way/2', 'way/3', 'way/2'])).toEqual({ status: 'ok', created: [{ id: 'p1', companyName: company.name }], duplicates: 1, rejected: 0 });
    expect(calls[1].replacements).toMatchObject({ source: 'discovery', website: '', notes: 'Listed on OpenStreetMap under hotels.' });
    replies.push(stored);
    expect((await addDiscovered('org-a', 'u1', 's1', ['way/999'])).status).toBe('invalid');
    expect((await addDiscovered('org-b', 'u1', 's1', ['way/2'])).status).toBe('not_found');
    expect((await addDiscovered('org-a', 'u1', 's1', Array.from({ length: MAX_ADD + 1 }, (_, i) => `way/${i}`))).status).toBe('invalid');
    expect((await addDiscovered('org-a', 'u1', 's1', 'way/2')).status).toBe('invalid');
  });
});
