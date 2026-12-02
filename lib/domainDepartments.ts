import { DomainKey } from './types';

// Which real Department holds each product domain.
//
// Extracted from lib/domainLeads.ts — which is a 'use client' module — so
// server code can read the same map without pulling a client component into
// a route bundle. domainLeads.ts now imports it, so there is still one
// source: two copies of this map would disagree the first time a domain was
// added, and the disagreement would show up as leads being analysed against
// the wrong department's knowledge base.
//
// si/visitiq are deliberately absent: they have no department of their own,
// which is the same gap domainLeads.ts already documented for the technical
// domain-manager concept. A lead interested only in those resolves to no
// department and falls through to the ownership fallbacks.
export const DOMAIN_DEPARTMENT: Partial<Record<DomainKey, string>> = {
  av: 'AV',
  robotics: 'Robotics',
  ai: 'AI'
};
