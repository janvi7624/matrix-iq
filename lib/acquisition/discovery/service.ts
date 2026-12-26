import { QueryTypes } from 'sequelize';
import { sequelize } from '../../db';
import { companyKey, validateProspect, websiteDomain, type NormalisedProspect } from '../prospectInput';
import { existingKeys, insertProspect } from '../store';
import { overpassProvider } from './overpass';
import { DISCOVERY_CATEGORIES, DiscoveryError, type DiscoveredCompany, type DiscoveryProvider, type DiscoveryQuery, type DiscoveryResult } from './types';

// Company discovery: cache, daily limit, and turning chosen results into
// prospects. Every statement filters or stamps organization_id explicitly (the
// ISOLATION RULE in ../store.ts).
//
// Nothing here adds a company by itself. Each new prospect starts a paid AI
// run, so a person picks which companies to add, up to MAX_ADD at a time.

export const DAILY_SEARCH_LIMIT = 20;
export const CACHE_DAYS = 30;
export const MAX_ADD = 25;

export interface FoundCompany extends DiscoveredCompany {
  alreadyProspect: boolean;
}

export type SearchOutcome =
  | { status: 'ok'; searchId: string; cached: boolean; searchedAt: string; truncated: boolean; companies: FoundCompany[]; attribution: DiscoveryProvider['attribution'] }
  | { status: 'limit'; limit: number };

interface SearchRow {
  id: string;
  created_at: string | Date;
  result: DiscoveryResult;
}

function toProspect(c: DiscoveredCompany, category: string): NormalisedProspect | null {
  const notes = `Listed on OpenStreetMap under ${category}.${c.locality ? ` Area: ${c.locality}.` : ''}`;
  const base = { companyName: c.name, website: websiteDomain(c.website) ? c.website : '', industry: c.industry, city: c.city, country: '', companySize: '' };
  // Map data is typed by the public: an address holding a phone number would
  // fail validation, so fall back to the note without it.
  for (const n of [notes, `Listed on OpenStreetMap under ${category}.`]) {
    const v = validateProspect({ ...base, notes: n });
    if (v.ok && v.value) return v.value;
  }
  return null;
}

async function withExisting(org: string, companies: DiscoveredCompany[]): Promise<FoundCompany[]> {
  const keys = await existingKeys(org);
  return companies.map((c) => {
    const domain = websiteDomain(c.website);
    return { ...c, alreadyProspect: keys.companyKeys.has(companyKey(c.name)) || (!!domain && keys.domains.has(domain)) };
  });
}

export async function searchCompanies(org: string, userId: string, q: DiscoveryQuery, provider: DiscoveryProvider = overpassProvider): Promise<SearchOutcome> {
  const cityKey = q.city.toLowerCase();
  const done = async (row: SearchRow, cached: boolean): Promise<SearchOutcome> => ({
    status: 'ok',
    searchId: row.id,
    cached,
    searchedAt: new Date(row.created_at).toISOString(),
    truncated: row.result.truncated,
    companies: await withExisting(org, row.result.companies),
    attribution: provider.attribution
  });

  // The slot is taken before the request goes out, under a per-organisation
  // lock, so parallel clicks cannot run past the limit. Failed searches count:
  // they reached the service too.
  const slot = await sequelize.transaction(async (transaction): Promise<{ hit: SearchRow } | { id: string; created_at: string } | null> => {
    await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('acquisition_discovery'), hashtext(:org))", { replacements: { org }, type: QueryTypes.SELECT, transaction });
    const [hit] = (await sequelize.query(
      `SELECT id, created_at, result FROM acquisition_discovery_searches
        WHERE organization_id = :org AND provider = :provider AND city_key = :cityKey AND category = :category
          AND status = 'done' AND created_at > now() - make_interval(days => :days)
        ORDER BY created_at DESC LIMIT 1`,
      { replacements: { org, provider: provider.id, cityKey, category: q.category, days: CACHE_DAYS }, type: QueryTypes.SELECT, transaction }
    )) as SearchRow[];
    if (hit) return { hit };
    const [{ n }] = (await sequelize.query(
      `SELECT count(*) AS n FROM acquisition_discovery_searches
        WHERE organization_id = :org AND created_at > now() - interval '24 hours'`,
      { replacements: { org }, type: QueryTypes.SELECT, transaction }
    )) as { n: string }[];
    if (Number(n) >= DAILY_SEARCH_LIMIT) return null;
    const [row] = (await sequelize.query(
      `INSERT INTO acquisition_discovery_searches (organization_id, provider, city, city_key, category, created_by_id)
       VALUES (:org, :provider, :city, :cityKey, :category, :userId) RETURNING id, created_at`,
      { replacements: { org, provider: provider.id, city: q.city, cityKey, category: q.category, userId }, type: QueryTypes.SELECT, transaction }
    )) as { id: string; created_at: string }[];
    return row;
  });
  if (!slot) return { status: 'limit', limit: DAILY_SEARCH_LIMIT };
  if ('hit' in slot) return done(slot.hit, true);

  try {
    const result = await provider.search(q);
    await sequelize.query(
      `UPDATE acquisition_discovery_searches SET status = 'done', result = CAST(:result AS jsonb)
        WHERE organization_id = :org AND id = :id`,
      { replacements: { org, id: slot.id, result: JSON.stringify(result) } }
    );
    return done({ ...slot, result }, false);
  } catch (error) {
    // Never sent, so it does not use up the day's allowance.
    const notSent = error instanceof DiscoveryError && error.code === 'not_configured';
    const replacements = { org, id: slot.id };
    await (notSent
      ? sequelize.query('DELETE FROM acquisition_discovery_searches WHERE organization_id = :org AND id = :id', { replacements })
      : sequelize.query("UPDATE acquisition_discovery_searches SET status = 'failed' WHERE organization_id = :org AND id = :id", { replacements })
    ).catch(() => undefined);
    throw error;
  }
}

export type AddOutcome =
  | { status: 'ok'; created: { id: string; companyName: string }[]; duplicates: number; rejected: number }
  | { status: 'not_found' }
  | { status: 'invalid'; error: string };

/** Adds chosen companies from a stored search. The caller sends ids only; names and websites come from our own copy. */
export async function addDiscovered(org: string, userId: string, searchId: string, externalIds: unknown): Promise<AddOutcome> {
  const ids = Array.isArray(externalIds) ? [...new Set(externalIds.filter((x): x is string => typeof x === 'string'))] : [];
  if (!ids.length) return { status: 'invalid', error: 'Choose at least one company.' };
  if (ids.length > MAX_ADD) return { status: 'invalid', error: `Add at most ${MAX_ADD} companies at a time.` };
  const [search] = (await sequelize.query(
    `SELECT category, result FROM acquisition_discovery_searches WHERE organization_id = :org AND id = :searchId AND status = 'done'`,
    { replacements: { org, searchId }, type: QueryTypes.SELECT }
  )) as { category: keyof typeof DISCOVERY_CATEGORIES; result: DiscoveryResult }[];
  if (!search) return { status: 'not_found' };
  const byId = new Map(search.result.companies.map((c) => [c.externalId, c]));
  const chosen = ids.map((id) => byId.get(id));
  if (chosen.some((c) => !c)) return { status: 'invalid', error: 'Some of those companies are not in this search. Search again.' };

  const category = (DISCOVERY_CATEGORIES[search.category]?.label ?? search.category).toLowerCase();
  const created: { id: string; companyName: string }[] = [];
  let duplicates = 0;
  let rejected = 0;
  for (const c of chosen as DiscoveredCompany[]) {
    const p = toProspect(c, category);
    if (!p) {
      rejected += 1;
      continue;
    }
    const id = await insertProspect(org, userId, p, 'discovery', null);
    if (id) created.push({ id, companyName: p.companyName });
    else duplicates += 1;
  }
  return { status: 'ok', created, duplicates, rejected };
}
