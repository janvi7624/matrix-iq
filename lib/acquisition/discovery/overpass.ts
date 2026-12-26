import { DISCOVERY_CATEGORIES, DiscoveryError, type DiscoveredCompany, type DiscoveryCategory, type DiscoveryProvider, type DiscoveryQuery, type DiscoveryResult } from './types';

// OpenStreetMap through an Overpass API server.
//
// The server is a setting with NO default, on purpose: the best-known one
// (overpass-api.de) forbids commercial use, and Nominatim forbids collecting
// businesses in an area. Use one whose terms allow this:
//   https://overpass.private.coffee/api/interpreter   free, commercial use allowed
//   a paid plan (overpass.ch, Geofabrik), key in the URL
//
// Two small requests per search: where is the city, then one rectangle around
// it. Never a grid sweep. (A single combined query was tried and timed out:
// "around a place in a country" is far more work for the server than a fixed
// rectangle.)

/** Kilometres around the city's centre point. */
const RADIUS_KM = 15;
export const MAX_RESULTS = 200;
/** For the whole search, retry included — under the usual 60 s proxy limit. */
const DEADLINE_MS = 55_000;
/** What a busy server asks callers to wait before trying again, plus a little. */
const RETRY_AFTER_MS = 11_000;
/** Per query. A free server turns callers away often but instantly, so one retry is not enough. */
const MAX_ATTEMPTS = 4;
const MAX_BYTES = 5_000_000;
const MIN_GAP_MS = 1_100;

const FILTERS: Record<DiscoveryCategory, string[]> = {
  hotel: ['["tourism"="hotel"]'],
  hospital: ['["amenity"="hospital"]'],
  school: ['["amenity"="school"]'],
  college: ['["amenity"~"^(college|university)$"]'],
  office: ['["office"~"^(company|it|coworking|financial|insurance|consulting|architect|engineer|telecommunication)$"]'],
  industry: ['["man_made"="works"]', '["industrial"]'],
  venue: ['["amenity"~"^(conference_centre|events_venue|exhibition_centre)$"]'],
  mall: ['["shop"="mall"]'],
  government: ['["office"="government"]']
};

/** The city has already been through parseDiscoveryQuery; it is escaped again here because this is where it matters. */
export function buildPlaceQuery(q: DiscoveryQuery, country: string): string {
  const city = q.city.replace(/[\\"]/g, '\\$&');
  const iso = /^[A-Z]{2}$/.test(country) ? country : 'IN';
  const named = ['name:en', 'name'].map((k) => `node["${k}"="${city}"]["place"~"^(city|town)$"];`).join('');
  // Each matching town is followed by its country's area, only when that is the country we want.
  return `[out:json][timeout:20];(${named})->.named;foreach.named->.p(.p out;.p is_in->.a;area.a["ISO3166-1"="${iso}"]["admin_level"="2"];out ids;);`;
}

export function buildCompanyQuery(category: DiscoveryCategory, [lat, lon]: LatLon): string {
  const dLat = RADIUS_KM / 111.2;
  const dLon = dLat / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const box = [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map((n) => n.toFixed(4)).join(',');
  const found = FILTERS[category].map((f) => `nwr${f}["name"];`).join('');
  return `[out:json][timeout:20][bbox:${box}];(${found});out tags center ${MAX_RESULTS + 1};`;
}

type LatLon = [number, number];

interface Element {
  type?: unknown;
  id?: unknown;
  lat?: unknown;
  lon?: unknown;
  center?: { lat?: unknown; lon?: unknown };
  tags?: Record<string, unknown>;
}

function position(e: Element): LatLon | null {
  const lat = Number(e.lat ?? e.center?.lat);
  const lon = Number(e.lon ?? e.center?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
}

function distanceKm([aLat, aLon]: LatLon, [bLat, bLon]: LatLon): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLon - aLon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

function tag(e: Element, ...keys: string[]): string {
  for (const k of keys) if (typeof e.tags?.[k] === 'string' && (e.tags[k] as string).trim()) return (e.tags[k] as string).trim();
  return '';
}

function elementsOf(body: unknown): Element[] {
  const all = (body as { elements?: unknown } | null)?.elements;
  if (!Array.isArray(all)) throw new DiscoveryError('unavailable', 'The map service sent an answer that could not be read.');
  // A query that ran out of time or memory comes back as 200 with a remark and partial data.
  const remark = String((body as { remark?: unknown }).remark ?? '');
  if (/runtime error|timed out|out of memory/i.test(remark)) throw new DiscoveryError('busy', 'The map service could not finish this search. Try again in a few minutes.');
  return (all as unknown[]).filter((e): e is Element => !!e && typeof e === 'object');
}

/** The city's centre. Several towns can share a name (Aurangabad, Bilaspur): the largest one in the country wins. */
export function parsePlace(body: unknown, city: string): LatLon {
  const elements = elementsOf(body);
  const size = (e: Element) => (Number(tag(e, 'population').replace(/[^\d]/g, '')) || 0) + (tag(e, 'place') === 'city' ? 0.5 : 0);
  const best = elements
    .filter((e, i) => e.type === 'node' && position(e) && elements[i + 1]?.type === 'area')
    .sort((a, b) => size(b) - size(a))[0];
  if (!best) throw new DiscoveryError('city_not_found', `“${city}” was not found on the map. Check the spelling, or try the nearest city.`);
  return position(best)!;
}

/** Server JSON -> companies. Reads only the tags named here, so phone, email and operator tags never get in. */
export function parseCompanies(body: unknown, q: DiscoveryQuery, centre: LatLon): DiscoveryResult {
  const found = elementsOf(body);
  const seen = new Set<string>();
  const companies: DiscoveredCompany[] = [];
  for (const e of found.slice(0, MAX_RESULTS)) {
    const at = position(e);
    const name = tag(e, 'name:en', 'name').slice(0, 200);
    if (!at || !name || typeof e.type !== 'string' || !/^\d+$/.test(String(e.id))) continue;
    if (distanceKm(centre, at) > RADIUS_KM) continue; // the rectangle's corners
    const key = name.toLowerCase();
    if (seen.has(key)) continue; // a building and its entrance are often both mapped
    seen.add(key);
    companies.push({
      externalId: `${e.type}/${e.id}`,
      name,
      website: tag(e, 'website', 'contact:website', 'url').slice(0, 300),
      city: q.city,
      locality: tag(e, 'addr:suburb', 'addr:neighbourhood', 'addr:street').slice(0, 120),
      industry: DISCOVERY_CATEGORIES[q.category].industry
    });
  }
  companies.sort((a, b) => Number(!!b.website) - Number(!!a.website) || a.name.localeCompare(b.name));
  return { companies, truncated: found.length > MAX_RESULTS };
}

function endpoint(): string {
  const raw = (process.env.ACQUISITION_DISCOVERY_URL || '').trim();
  if (!raw) throw new DiscoveryError('not_configured', 'Company search is not set up yet. An administrator needs to choose a map service.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DiscoveryError('not_configured', 'Company search is set up with an address that is not valid.');
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:') throw new DiscoveryError('not_configured', 'Company search needs an https address.');
  if (/(^|\.)overpass-api\.de$/.test(host)) throw new DiscoveryError('not_configured', 'That map service does not allow commercial use. Choose another one.');
  return url.toString();
}

// One request at a time from this process, at least a second apart.
let queue: Promise<unknown> = Promise.resolve();
let lastAt = 0;
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    const wait = lastAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await run();
    } finally {
      lastAt = Date.now();
    }
  });
  queue = next.catch(() => undefined);
  return next;
}

async function readLimited(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error('too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One query, retried while the server says it is busy and there is still time. */
async function ask(url: string, agent: string, query: string, deadline: number): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await inTurn(() =>
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': agent },
          body: new URLSearchParams({ data: query }),
          redirect: 'error',
          signal: AbortSignal.timeout(Math.max(1, deadline - Date.now()))
        })
      );
      if (res.ok) return JSON.parse(await readLimited(res));
      await res.body?.cancel();
      if (res.status !== 429 && res.status !== 504) throw new DiscoveryError('unavailable', `The map service refused the search (${res.status}).`);
    } catch (error) {
      if (error instanceof DiscoveryError) throw error;
      if ((error as { name?: string })?.name === 'TimeoutError') throw new DiscoveryError('busy', 'The map service took too long. Try again in a few minutes.');
      throw new DiscoveryError('unavailable', 'The map service could not be reached.');
    }
    if (attempt === MAX_ATTEMPTS || Date.now() + RETRY_AFTER_MS + 5_000 > deadline) throw new DiscoveryError('busy', 'The map service is busy. Try again in a few minutes.');
    await pause(RETRY_AFTER_MS);
  }
}

export const overpassProvider: DiscoveryProvider = {
  id: 'openstreetmap',
  attribution: { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
  async search(q) {
    const url = endpoint();
    // The service asks callers to identify themselves. Only what the owner put
    // in the setting is sent — never a user's name or email.
    const contact = (process.env.ACQUISITION_DISCOVERY_CONTACT || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 120);
    const country = (process.env.ACQUISITION_DISCOVERY_COUNTRY || 'IN').trim().toUpperCase();
    const agent = `company-discovery/1.0${contact ? ` (${contact})` : ''}`;
    const deadline = Date.now() + DEADLINE_MS;
    const centre = parsePlace(await ask(url, agent, buildPlaceQuery(q, country), deadline), q.city);
    return parseCompanies(await ask(url, agent, buildCompanyQuery(q.category, centre), deadline), q, centre);
  }
};
