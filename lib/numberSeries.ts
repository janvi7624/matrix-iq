// Application Configuration → Number series: the prefix in front of every
// number the app assigns itself. Each organization sets its own. Pure, client-
// and server-safe — the generators, the settings screen and the draft previews
// all read this one list.
//
// Changing a prefix never renumbers anything: a saved number is stored on its
// record. Only the part in front is configurable; dates, department codes and
// the running number keep their fixed shape.

import { quotationCompanyCode } from './quotationNumber';

export interface NumberSeriesDef {
  key: string;
  /** The screens that hand out this number; the series is offered when the organization has any of them. */
  screens: readonly string[];
  group: string;
  label: string;
  /** What the number looks like after the prefix, in words. */
  help: string;
  /** NANTA's own. What an organization that set nothing gets is defaultPrefix() below. */
  defaultPrefix: string;
  /** Longest prefix that still fits the database column with the rest of the number. */
  maxLength: number;
  /** A sample number carrying this prefix. */
  example: (prefix: string, now: Date) => string;
}

const two = (n: number) => String(n).padStart(2, '0');
const running = (prefix: string) => `${prefix}0001`;

export const NUMBER_SERIES = [
  {
    key: 'quotation',
    screens: ['quotation', 'interior-design'],
    group: 'Sales',
    label: 'Quotation',
    help: 'Followed by the product code, the date and that day’s running number. Left blank, it starts with your company code.',
    defaultPrefix: 'NT-',
    maxLength: 12,
    example: (p, d) => `${p}AV-${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}/001`
  },
  {
    // Stored in its own older column, app_config.dcNumberPrefix.
    key: 'deliveryChallan',
    screens: ['backoffice'],
    group: 'Back office',
    label: 'Delivery Challan',
    help: 'Followed by a running number. Its first part is your company code, which quotations use too while their own prefix is blank.',
    defaultPrefix: 'NT-DC-',
    maxLength: 12,
    example: running
  },
  { key: 'tmsProject', screens: ['tms-projects'], group: 'TMS', label: 'Project', help: 'Followed by a running number.', defaultPrefix: 'TMS-PRJ-', maxLength: 12, example: running },
  { key: 'bomRequest', screens: ['tms-bom-requests'], group: 'TMS', label: 'BOM request', help: 'Followed by a running number.', defaultPrefix: 'BOM-', maxLength: 12, example: running },
  { key: 'procurement', screens: ['tms-procurement'], group: 'TMS', label: 'Procurement', help: 'Followed by a running number.', defaultPrefix: 'PROC-', maxLength: 12, example: running },
  {
    key: 'partner',
    screens: ['partners', 'partner-workspace'],
    group: 'Partners & support',
    label: 'Partner code',
    help: 'Followed by the department (AI, ROB, AV or ALL) when there is one, then a running number.',
    defaultPrefix: 'PTR-',
    maxLength: 12,
    example: (p) => `${p}AI-0001`
  },
  {
    key: 'supportTicket',
    screens: ['support-tickets', 'partner-support'],
    group: 'Partners & support',
    label: 'Support ticket',
    help: 'Followed by the year and a running number that restarts every year.',
    defaultPrefix: 'TKT-',
    maxLength: 12,
    example: (p, d) => `${p}${d.getFullYear()}-0001`
  },
  { key: 'travelRequest', screens: ['travel-schedule'], group: 'HR & accounts', label: 'Travel request', help: 'Followed by a running number.', defaultPrefix: 'TR-', maxLength: 12, example: running },
  {
    key: 'jobOpening',
    screens: ['hr-hiring'],
    group: 'HR & accounts',
    label: 'Job opening',
    help: 'Followed by a running number, which carries on when the prefix changes.',
    defaultPrefix: 'JOB-',
    maxLength: 12,
    example: running
  },
  {
    key: 'reimbursementSheet',
    screens: ['reimbursement'],
    group: 'HR & accounts',
    label: 'Reimbursement sheet',
    help: 'Followed by the employee ID, the year and the month.',
    defaultPrefix: 'REIMB-',
    maxLength: 8,
    example: (p, d) => `${p}EMP001-${d.getFullYear()}${two(d.getMonth() + 1)}`
  },
  {
    key: 'officeExpenseVoucher',
    screens: ['office-operation-expenses'],
    group: 'HR & accounts',
    label: 'Office expense voucher',
    help: 'Followed by the year and month. Worked out at each export, so older months also show the new prefix.',
    defaultPrefix: 'OOE/',
    maxLength: 12,
    example: (p, d) => `${p}${d.getFullYear()}/${two(d.getMonth() + 1)}`
  }
] as const satisfies readonly NumberSeriesDef[];

export type NumberSeriesKey = (typeof NUMBER_SERIES)[number]['key'];
/** Everything kept in app_config.numberSeries (the challan has its own column). */
export type StoredNumberSeriesKey = Exclude<NumberSeriesKey, 'deliveryChallan'>;
export type NumberSeriesPrefixes = Record<StoredNumberSeriesKey, string>;

const STORED_SERIES = NUMBER_SERIES.filter((d) => d.key !== 'deliveryChallan');

export const DEFAULT_NUMBER_SERIES = Object.fromEntries(STORED_SERIES.map((d) => [d.key, d.defaultPrefix])) as NumberSeriesPrefixes;

/** Why this prefix can't be used, or '' when it can. Blank is fine: it means the default. */
export function numberPrefixError(key: NumberSeriesKey, value: string): string {
  const prefix = value.trim();
  if (!prefix) return '';
  const { maxLength } = NUMBER_SERIES.find((d) => d.key === key)!;
  if (prefix.length > maxLength) return `Use at most ${maxLength} characters.`;
  if (!/^[A-Za-z0-9][A-Za-z0-9/._-]*$/.test(prefix)) return 'Use letters, digits and - / . _ only, starting with a letter or digit.';
  // "PRJ2" + "0001" would read as number 20001 of the series "PRJ".
  if (/\d$/.test(prefix)) return 'End with a letter or a separator such as -, so the prefix does not run into the number.';
  return '';
}

/** The settings an organization's own company code is read from. */
type CompanyCodeConfig = { dcNumberPrefix?: string; companyName?: string };

/**
 * The prefix in use while the organization has set none. Quotations and challans
 * carry its own company code, never another company's.
 */
export function defaultPrefix(config: CompanyCodeConfig | null | undefined, key: NumberSeriesKey): string {
  if (key === 'quotation') return `${quotationCompanyCode(config ?? {})}-`;
  if (key === 'deliveryChallan') return `${quotationCompanyCode(config ?? {})}-DC-`;
  return DEFAULT_NUMBER_SERIES[key];
}

/** What to store: known series only, valid, and different from this organization's default. */
export function cleanNumberSeries(input: unknown, config: CompanyCodeConfig): Partial<NumberSeriesPrefixes> {
  const given = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: Partial<NumberSeriesPrefixes> = {};
  for (const { key } of STORED_SERIES) {
    const value = typeof given[key] === 'string' ? (given[key] as string).trim() : '';
    if (value && value !== defaultPrefix(config, key) && !numberPrefixError(key, value)) out[key as StoredNumberSeriesKey] = value;
  }
  return out;
}

/** The stored overrides over the defaults: every series with the prefix in use. */
export function resolveNumberSeries(stored: unknown, config: CompanyCodeConfig): NumberSeriesPrefixes {
  return { ...DEFAULT_NUMBER_SERIES, quotation: defaultPrefix(config, 'quotation'), ...cleanNumberSeries(stored, config) };
}

/** The prefix in use for one series; the default when the settings are not loaded. */
export function seriesPrefix(config: (CompanyCodeConfig & { numberSeries?: Partial<NumberSeriesPrefixes> }) | null | undefined, key: StoredNumberSeriesKey): string {
  return config?.numberSeries?.[key] || defaultPrefix(config, key);
}

/**
 * The next running number under a prefix: the highest existing one + 1, not a
 * count, so a deleted record's number is never used again. Pass every code the
 * organization has, deleted records included.
 */
export function nextInSeries(prefix: string, existing: readonly unknown[]): string {
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`);
  let max = 0;
  for (const code of existing) {
    const match = typeof code === 'string' ? pattern.exec(code) : null;
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}
