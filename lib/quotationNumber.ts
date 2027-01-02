import { DomainKey } from './types';
import { DEFAULT_NUMBER_SERIES } from './numberSeries';

export const DOMAIN_QUOTE_PREFIX: Record<DomainKey, string> = {
  av: 'AV',
  robotics: 'ROBO',
  ai: 'AI',
  si: 'SI',
  visitiq: 'VIQ'
};

export function computeQuotationPrefix(domains: DomainKey[]): string {
  const unique = new Set(domains);
  if (unique.size > 1) return 'COMBO';
  const only = [...unique][0];
  // NANTA's 'NT' is already the leading company code (see formatQuotationNumber) — a
  // quotation with no single recognized domain yet (e.g. a fresh draft
  // before any product is added, or a custom-product-only quotation) used to
  // fall back to 'NT' here too, producing a redundant "NT-NT-..." number.
  return (only && DOMAIN_QUOTE_PREFIX[only]) || 'GEN';
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

// Format: {companyPrefix}{PREFIX}-{DD}/{MM}/{YYYY}/{sequence}, e.g. NT-ROBO-21/07/2026/001.
// companyPrefix is the organization's own (Application Configuration → Number
// series, 'NT-' unless changed); PREFIX is the product domain's.
// The sequence is per-prefix-per-day and only assigned authoritatively on save
// (see lib/quotationStore.ts) — this just renders the number given a known sequence.
export function formatQuotationNumber(prefix: string, year: number, month: number, day: number, sequence: number, companyPrefix: string = DEFAULT_NUMBER_SERIES.quotation): string {
  return `${companyPrefix}${prefix}-${pad(day, 2)}/${pad(month, 2)}/${year}/${pad(sequence, 3)}`;
}

// Client-side draft number shown before the record is actually saved to the log
// (the real sequence is only known once the server assigns it).
export function generateDraftQuotationNumber(prefix: string, companyPrefix: string = DEFAULT_NUMBER_SERIES.quotation, now: Date = new Date()): string {
  return `${companyPrefix}${prefix}-${pad(now.getDate(), 2)}/${pad(now.getMonth() + 1, 2)}/${now.getFullYear()}/---`;
}

// The date and sequence are kept; whatever company/domain prefix is in front is
// replaced, so a draft begun before the settings loaded also picks up the
// organization's own prefix.
export function refreshDraftQuotationNumber(current: string, prefix: string, companyPrefix: string = DEFAULT_NUMBER_SERIES.quotation): string {
  const match = current.match(/[A-Z]-(\d{2}\/\d{2}\/\d{4}\/.+)$/);
  if (match) return `${companyPrefix}${prefix}-${match[1]}`;
  if (!current.trim()) return generateDraftQuotationNumber(prefix, companyPrefix);
  return current;
}

/** Still the placeholder (".../---"), not a number the server assigned. */
export function isDraftQuotationNumber(value: string): boolean {
  return value.endsWith('/---');
}
