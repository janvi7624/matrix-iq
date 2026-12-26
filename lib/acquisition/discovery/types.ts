// Company discovery: the contract every source implements. Pure, client-safe.

/** Fixed list, not free text: each one maps to a reviewed query per provider. */
export const DISCOVERY_CATEGORIES = {
  hotel: { label: 'Hotels', industry: 'Hospitality' },
  hospital: { label: 'Hospitals', industry: 'Healthcare' },
  school: { label: 'Schools', industry: 'Education' },
  college: { label: 'Colleges and universities', industry: 'Education' },
  office: { label: 'Company offices', industry: 'Corporate' },
  industry: { label: 'Factories and works', industry: 'Manufacturing' },
  venue: { label: 'Conference and event venues', industry: 'Events' },
  mall: { label: 'Shopping malls', industry: 'Retail' },
  government: { label: 'Government offices', industry: 'Government' }
} as const;
/** Most companies one person can add in one go: each starts a paid AI run. */
export const MAX_ADD = 25;
export type DiscoveryCategory = keyof typeof DISCOVERY_CATEGORIES;

export interface DiscoveryQuery {
  city: string;
  category: DiscoveryCategory;
}

/** Company-level only. A provider must drop phones, emails and people. */
export interface DiscoveredCompany {
  externalId: string;
  name: string;
  website: string;
  city: string;
  locality: string;
  industry: string;
}

export interface DiscoveryResult {
  companies: DiscoveredCompany[];
  /** The source had more than it returned. */
  truncated: boolean;
}

export type DiscoveryErrorCode = 'not_configured' | 'city_not_found' | 'busy' | 'unavailable';

/** `message` is safe to show: it never includes the provider's URL, which may hold an API key. */
export class DiscoveryError extends Error {
  constructor(readonly code: DiscoveryErrorCode, message: string) {
    super(message);
    this.name = 'DiscoveryError';
  }
}

export interface DiscoveryProvider {
  id: string;
  /** Must be shown wherever the results are. */
  attribution: { text: string; url: string };
  search(query: DiscoveryQuery): Promise<DiscoveryResult>;
}

/** City names go into a provider's query language, so the character set is closed. */
export function parseDiscoveryQuery(raw: unknown): { ok: true; value: DiscoveryQuery } | { ok: false; error: string } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const city = typeof o.city === 'string' ? o.city.trim().replace(/\s+/g, ' ') : '';
  if (!/^\p{L}[\p{L}\p{M} .'-]{1,79}$/u.test(city)) return { ok: false, error: 'Enter a city name.' };
  if (typeof o.category !== 'string' || !Object.hasOwn(DISCOVERY_CATEGORIES, o.category)) return { ok: false, error: 'Choose a type of company.' };
  return { ok: true, value: { city, category: o.category as DiscoveryCategory } };
}
