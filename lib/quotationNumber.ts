import { DomainKey } from './types';

export const DOMAIN_QUOTE_PREFIX: Record<DomainKey, string> = {
  av: 'AV',
  robotics: 'ROBO',
  ai: 'AI',
  si: 'SI',
  visitiq: 'VIQ'
};

/**
 * The company code an organization's quotation numbers start with. It is the
 * first part of its Delivery Challan prefix (Application Settings → Number
 * series), so both documents carry the same code: "NT-DC-" → NT. With no
 * usable prefix, the company name is used — never another company's code.
 */
export function quotationCompanyCode(config: { dcNumberPrefix?: string; companyName?: string }): string {
  const code = (config.dcNumberPrefix || '').toUpperCase().match(/[A-Z0-9]+/)?.[0] || '';
  if (code && code !== 'DC') return code.slice(0, 12);
  return (config.companyName || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'QT';
}

export function computeQuotationPrefix(domains: DomainKey[]): string {
  const unique = new Set(domains);
  if (unique.size > 1) return 'COMBO';
  const only = [...unique][0];
  // The company code already leads the number (see formatQuotationNumber) — a
  // quotation with no single recognized domain yet (e.g. a fresh draft
  // before any product is added, or a custom-product-only quotation) used to
  // fall back to NANTA's 'NT' here too, producing a redundant "NT-NT-..." number.
  return (only && DOMAIN_QUOTE_PREFIX[only]) || 'GEN';
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

// Format: {CODE}-{PREFIX}-{DD}/{MM}/{YYYY}/{sequence}, e.g. NT-ROBO-21/07/2026/001,
// where CODE is the organization's own (quotationCompanyCode).
// The sequence is per-organization-per-day and only assigned authoritatively on save
// (see lib/quotationStore.ts) — this just renders the number given a known sequence.
export function formatQuotationNumber(code: string, prefix: string, year: number, month: number, day: number, sequence: number): string {
  return `${code}-${prefix}-${pad(day, 2)}/${pad(month, 2)}/${year}/${pad(sequence, 3)}`;
}

// Client-side draft number shown before the record is actually saved to the log
// (the real sequence is only known once the server assigns it). Blank while the
// organization's code is still loading.
export function generateDraftQuotationNumber(code: string, prefix: string, now: Date = new Date()): string {
  if (!code) return '';
  return `${code}-${prefix}-${pad(now.getDate(), 2)}/${pad(now.getMonth() + 1, 2)}/${now.getFullYear()}/---`;
}

export function refreshDraftQuotationNumber(current: string, code: string, prefix: string): string {
  const match = current.match(/^([A-Z0-9]+)-[A-Z]+-(\d{2}\/\d{2}\/\d{4}\/.+)$/);
  if (match) return `${match[1]}-${prefix}-${match[2]}`;
  if (!current.trim()) return generateDraftQuotationNumber(code, prefix);
  return current;
}
