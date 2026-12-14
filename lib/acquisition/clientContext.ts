import { clientDirectoryKey } from '../clientSimilarity';
import { DOMAIN_DISPLAY_NAME } from '../domainLabels';
import type { DomainKey } from '../types';

// Pure half (no database) of lib/acquisition/clientMaster.ts.
//
// AI Client Acquisition ← Client Master: pitch EXISTING clients (upsell /
// cross-sell). Client Master is not a table — it is derived from projects and
// their quotations' line items (lib/clientMasterStore.ts). That store's list()
// is NOT organisation-filtered in SQL (it relies on the tenant hooks, which
// only log while TENANT_SCOPING=observe), so this module reads the same
// sources itself, with organization_id filtered explicitly on every table.
//
// Company-level only (D-51): the candidate and the snapshot stored on the
// prospect carry the company name, location, project counts, the products we
// already supply and the owning staff. Contact names, phones, emails and the
// free-text project remarks are never copied. Contacts are read separately
// (clientContacts) only to pre-fill the CRM hand-off form, on request, and
// are not stored in any acquisition table.

export interface ClientProjectRow {
  id: string;
  company: string;
  city: string;
  state: string;
  status: string;
  created_at: string | Date;
  updated_at: string | Date;
  owner_name: string | null;
  domains: string[] | null;
}

export interface ClientContext {
  clientKey: string;
  displayName: string;
  city: string;
  state: string;
  projectCount: number;
  statusCounts: Record<string, number>;
  productsSupplied: string[];
  owners: string[];
  firstProjectAt: string;
  lastActivityAt: string;
}

export interface ClientCandidate extends ClientContext {
  alreadyProspect: boolean;
}

const STATUS_WORD: Record<string, string> = { active: 'active', on_hold: 'on hold', won: 'won', lost: 'lost' };

function iso(v: string | Date): string {
  if (!v) return '';
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function productLabel(domain: string): string {
  return DOMAIN_DISPLAY_NAME[domain as DomainKey] || domain;
}

/** Groups project rows into one company-level candidate per Client Master key. Pure. */
export function buildClientContexts(rows: ClientProjectRow[]): ClientContext[] {
  const groups = new Map<string, ClientContext>();
  for (const r of rows) {
    const company = (r.company || '').trim();
    const key = clientDirectoryKey(company);
    if (!key) continue;
    let g = groups.get(key);
    if (!g) {
      g = { clientKey: key, displayName: company, city: '', state: '', projectCount: 0, statusCounts: {}, productsSupplied: [], owners: [], firstProjectAt: '', lastActivityAt: '' };
      groups.set(key, g);
    }
    if (company.length > g.displayName.length) g.displayName = company;
    if (!g.city && r.city) g.city = r.city.trim();
    if (!g.state && r.state) g.state = r.state.trim();
    g.projectCount += 1;
    const status = r.status || 'active';
    g.statusCounts[status] = (g.statusCounts[status] || 0) + 1;
    for (const d of r.domains ?? []) {
      const label = productLabel(String(d || '').trim());
      if (label && !g.productsSupplied.includes(label)) g.productsSupplied.push(label);
    }
    const owner = (r.owner_name || '').trim();
    if (owner && !g.owners.includes(owner)) g.owners.push(owner);
    const c = iso(r.created_at);
    const u = iso(r.updated_at);
    if (c && (!g.firstProjectAt || c < g.firstProjectAt)) g.firstProjectAt = c;
    if (u && (!g.lastActivityAt || u > g.lastActivityAt)) g.lastActivityAt = u;
  }
  for (const g of groups.values()) g.productsSupplied.sort();
  return [...groups.values()].sort((a, b) => (b.lastActivityAt || '').localeCompare(a.lastActivityAt || ''));
}

/**
 * The relationship block added to the prospect text the AI sees. Evidence
 * quotes may come from it, so it states only what our records hold.
 */
export function clientContextText(ctx: ClientContext | null | undefined): string {
  if (!ctx) return '';
  const statuses = Object.entries(ctx.statusCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([s, n]) => `${n} ${STATUS_WORD[s] || s}`)
    .join(', ');
  return [
    `Existing client of ours: ${ctx.projectCount} project(s) on record (${statuses}).`,
    ctx.productsSupplied.length ? `Products/solutions we have already quoted or supplied to them: ${ctx.productsSupplied.join(', ')}.` : 'No product line items are recorded for them yet.',
    ctx.firstProjectAt && `Client since: ${ctx.firstProjectAt.slice(0, 10)}.`
  ]
    .filter(Boolean)
    .join('\n');
}

/** Narrows an untrusted stored value back to a ClientContext (or null). */
export function asClientContext(v: unknown): ClientContext | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.clientKey !== 'string' || typeof o.projectCount !== 'number') return null;
  return o as unknown as ClientContext;
}

export function searchCandidates<T extends ClientContext>(list: T[], q: string, limit = 50): T[] {
  const needle = q.trim().toLowerCase();
  const hit = needle
    ? list.filter((c) => [c.displayName, c.city, c.state, ...c.productsSupplied, ...c.owners].some((s) => s.toLowerCase().includes(needle)))
    : list;
  return hit.slice(0, limit);
}

