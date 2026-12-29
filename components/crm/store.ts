'use client';

import { useSyncExternalStore } from 'react';
import {
  CONVERTED_STATUS,
  buildSeed,
  defaultSettings,
  stageOf,
  uid,
  type Account,
  type Activity,
  type Campaign,
  type Contact,
  type CrmData,
  type CrmSettings,
  type Deal,
  type Lead,
  type RelatedType
} from './data';

// The CRM demo store. Each entity lives in its own localStorage key and
// localStorage is the single source of truth once seeded; a missing or
// unreadable key falls back to the sample data. Read through
// useSyncExternalStore, so every screen updates on a change — also from
// another tab (storage event). No API calls, no database.

export const STORAGE_KEYS = {
  leads: 'matrixiq_crm_leads',
  contacts: 'matrixiq_crm_contacts',
  accounts: 'matrixiq_crm_accounts',
  deals: 'matrixiq_crm_deals',
  activities: 'matrixiq_crm_activities',
  campaigns: 'matrixiq_crm_campaigns',
  settings: 'matrixiq_crm_settings'
} as const;
type Key = keyof typeof STORAGE_KEYS;
const CHANGE_EVENT = 'matrixiq:crm-change';

let cache: CrmData | null = null;
let seed: CrmData | null = null;
const seedData = () => (seed ??= buildSeed());

function load<K extends Key>(key: K): CrmData[K] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS[key]);
    if (raw) {
      const parsed = JSON.parse(raw) as CrmData[K];
      if (key === 'settings' ? parsed && typeof parsed === 'object' && Array.isArray((parsed as CrmSettings).dealStages) : Array.isArray(parsed)) {
        return key === 'settings' ? ({ ...defaultSettings(), ...(parsed as CrmSettings) } as CrmData[K]) : parsed;
      }
    }
  } catch {
    // unreadable: fall back to the sample data below
  }
  const fallback = seedData()[key];
  persist(key, fallback);
  return fallback;
}

function persist<K extends Key>(key: K, value: CrmData[K]) {
  try {
    window.localStorage.setItem(STORAGE_KEYS[key], JSON.stringify(value));
  } catch {
    // storage full or blocked: the change still lives for this session
  }
}

function read(): CrmData {
  if (cache) return cache;
  cache = {
    leads: load('leads'),
    contacts: load('contacts'),
    accounts: load('accounts'),
    deals: load('deals'),
    activities: load('activities'),
    campaigns: load('campaigns'),
    settings: load('settings')
  };
  return cache;
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (!e.key || !Object.values(STORAGE_KEYS).includes(e.key as (typeof STORAGE_KEYS)[Key])) return;
    cache = null;
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** All CRM data; null while rendering on the server (localStorage is browser-only). */
export function useCrm(): CrmData | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

/** Writes only the keys that changed. */
function commit(next: Partial<CrmData>) {
  const current = read();
  cache = { ...current, ...next };
  for (const key of Object.keys(next) as Key[]) persist(key, cache[key] as never);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

const now = () => new Date().toISOString();

type Collection = 'leads' | 'contacts' | 'accounts' | 'deals' | 'activities' | 'campaigns';
type RecordOf<C extends Collection> = CrmData[C][number];
export type Draft<C extends Collection> = Omit<RecordOf<C>, 'id' | 'createdAt' | 'updatedAt'>;

const RELATED_BY_COLLECTION: Partial<Record<Collection, RelatedType>> = { leads: 'lead', contacts: 'contact', accounts: 'account', deals: 'deal' };

export const crm = {
  create<C extends Collection>(collection: C, draft: Draft<C>): RecordOf<C> {
    const at = now();
    const prefix = { leads: 'lead', contacts: 'con', accounts: 'acc', deals: 'deal', activities: 'act', campaigns: 'cmp' }[collection];
    const record = { ...draft, id: uid(prefix), createdAt: at, updatedAt: at } as RecordOf<C>;
    commit({ [collection]: [record, ...(read()[collection] as RecordOf<C>[])] } as Partial<CrmData>);
    return record;
  },

  update<C extends Collection>(collection: C, id: string, patch: Partial<Draft<C>>) {
    const list = read()[collection] as RecordOf<C>[];
    commit({ [collection]: list.map((r) => (r.id === id ? { ...r, ...patch, updatedAt: now() } : r)) } as Partial<CrmData>);
  },

  /** Deletes records and keeps the rest consistent: links to them are cleared, their activities go with them. */
  remove(collection: Collection, ids: string[]) {
    const gone = new Set(ids);
    const d = read();
    const next: Partial<CrmData> = { [collection]: (d[collection] as { id: string }[]).filter((r) => !gone.has(r.id)) } as Partial<CrmData>;
    const relType = RELATED_BY_COLLECTION[collection];
    if (relType) next.activities = (next.activities ?? d.activities).filter((a) => !(a.related?.type === relType && gone.has(a.related.id)));
    if (collection === 'accounts') {
      next.contacts = d.contacts.map((c) => (c.accountId && gone.has(c.accountId) ? { ...c, accountId: null } : c));
      next.deals = d.deals.map((x) => (x.accountId && gone.has(x.accountId) ? { ...x, accountId: null } : x));
    }
    if (collection === 'contacts') next.deals = d.deals.map((x) => (x.contactId && gone.has(x.contactId) ? { ...x, contactId: null } : x));
    if (collection === 'campaigns') {
      next.leads = d.leads.map((l) => (l.campaignId && gone.has(l.campaignId) ? { ...l, campaignId: null } : l));
      next.deals = (next.deals ?? d.deals).map((x) => (x.campaignId && gone.has(x.campaignId) ? { ...x, campaignId: null } : x));
    }
    commit(next);
  },

  /** Moves a deal to a stage: the probability follows the stage; a won/lost stage closes it. */
  setDealStage(id: string, stage: string) {
    const d = read();
    const st = stageOf(d.settings, stage);
    commit({
      deals: d.deals.map((x) =>
        x.id === id ? { ...x, stage, probability: st.probability, closedAt: st.kind === 'open' ? null : x.closedAt ?? now(), updatedAt: now() } : x
      )
    });
  },

  toggleActivity(id: string) {
    const d = read();
    commit({
      activities: d.activities.map((a) =>
        a.id === id ? { ...a, status: a.status === 'completed' ? 'open' : 'completed', completedAt: a.status === 'completed' ? null : now(), updatedAt: now() } : a
      )
    });
  },

  /**
   * Converts a lead: a new or existing account, a new contact and optionally a
   * deal. The lead's activities move to the contact, as in most CRMs.
   */
  convertLead(
    leadId: string,
    opts: { accountId: string | null; accountName: string; ownerId: string; deal: { name: string; amount: number; stage: string; closingDate: string } | null }
  ): { accountId: string; contactId: string; dealId: string | null } | null {
    const d = read();
    const lead = d.leads.find((l) => l.id === leadId);
    if (!lead || lead.converted) return null;
    const at = now();
    let accounts = d.accounts;
    let accountId = opts.accountId;
    if (!accountId) {
      const account: Account = {
        id: uid('acc'),
        name: opts.accountName.trim() || lead.company || `${lead.firstName} ${lead.lastName}`,
        industry: lead.industry,
        type: 'Prospect',
        website: lead.website,
        phone: lead.phone,
        street: '',
        city: lead.city,
        state: lead.state,
        country: 'India',
        annualRevenue: lead.annualRevenue,
        employees: lead.employees,
        ownerId: opts.ownerId,
        description: '',
        createdAt: at,
        updatedAt: at
      };
      accounts = [account, ...accounts];
      accountId = account.id;
    }
    const contact: Contact = {
      id: uid('con'),
      firstName: lead.firstName,
      lastName: lead.lastName,
      accountId,
      title: lead.title,
      department: '',
      email: lead.email,
      phone: lead.phone,
      mobile: '',
      source: lead.source,
      ownerId: opts.ownerId,
      city: lead.city,
      description: lead.description,
      createdAt: at,
      updatedAt: at
    };
    let deals = d.deals;
    let dealId: string | null = null;
    if (opts.deal) {
      const st = stageOf(d.settings, opts.deal.stage);
      const deal: Deal = {
        id: uid('deal'),
        name: opts.deal.name,
        accountId,
        contactId: contact.id,
        amount: opts.deal.amount,
        stage: opts.deal.stage,
        probability: st.probability,
        closingDate: opts.deal.closingDate,
        ownerId: opts.ownerId,
        type: 'New Business',
        source: lead.source,
        campaignId: lead.campaignId,
        description: '',
        closedAt: st.kind === 'open' ? null : at,
        createdAt: at,
        updatedAt: at
      };
      deals = [deal, ...deals];
      dealId = deal.id;
    }
    const statuses = d.settings.leadStatuses.includes(CONVERTED_STATUS) ? d.settings.leadStatuses : [...d.settings.leadStatuses, CONVERTED_STATUS];
    commit({
      accounts,
      contacts: [contact, ...d.contacts],
      deals,
      leads: d.leads.map((l) => (l.id === leadId ? { ...l, status: CONVERTED_STATUS, converted: { at, contactId: contact.id, accountId: accountId as string, dealId }, updatedAt: at } : l)),
      activities: d.activities.map((a) => (a.related?.type === 'lead' && a.related.id === leadId ? { ...a, related: { type: 'contact', id: contact.id } } : a)),
      settings: statuses === d.settings.leadStatuses ? d.settings : { ...d.settings, leadStatuses: statuses }
    });
    return { accountId: accountId as string, contactId: contact.id, dealId };
  },

  saveSettings(patch: Partial<CrmSettings>) {
    commit({ settings: { ...read().settings, ...patch } });
  },

  /** Renames a list value and every record that uses it. */
  renameOption(list: 'leadSources' | 'leadStatuses' | 'industries' | 'campaignTypes' | 'dealStage', from: string, to: string) {
    const d = read();
    const swap = (v: string) => (v === from ? to : v);
    if (list === 'dealStage') {
      commit({ settings: { ...d.settings, dealStages: d.settings.dealStages.map((s) => (s.name === from ? { ...s, name: to } : s)) }, deals: d.deals.map((x) => ({ ...x, stage: swap(x.stage) })) });
      return;
    }
    const settings = { ...d.settings, [list]: d.settings[list].map(swap) };
    if (list === 'leadSources') commit({ settings, leads: d.leads.map((l) => ({ ...l, source: swap(l.source) })), contacts: d.contacts.map((c) => ({ ...c, source: swap(c.source) })), deals: d.deals.map((x) => ({ ...x, source: swap(x.source) })) });
    else if (list === 'leadStatuses') commit({ settings, leads: d.leads.map((l) => ({ ...l, status: swap(l.status) })) });
    else if (list === 'industries') commit({ settings, leads: d.leads.map((l) => ({ ...l, industry: swap(l.industry) })), accounts: d.accounts.map((a) => ({ ...a, industry: swap(a.industry) })) });
    else commit({ settings, campaigns: d.campaigns.map((c) => ({ ...c, type: swap(c.type) })) });
  },

  /** Throws away every change and reloads the sample data (all keys). */
  resetAll() {
    seed = buildSeed();
    commit({ ...seed });
  },

  /** Counts per key, for the Settings page. */
  storageSummary(): { key: string; records: number }[] {
    const d = read();
    return (Object.keys(STORAGE_KEYS) as Key[]).map((k) => ({ key: STORAGE_KEYS[k], records: k === 'settings' ? 1 : (d[k] as unknown[]).length }));
  }
};

export type { Lead, Contact, Account, Deal, Activity, Campaign };
