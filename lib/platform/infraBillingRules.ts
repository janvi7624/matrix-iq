import { InvoiceInputError, isInstallationLine, normalizeLine, type InvoiceLine, type InvoiceLineInput, type LineKind } from './invoiceRules';

// How an organization's infrastructure is charged, and what a month's bill is
// made of (docs/enterprise-saas-audit.md §16). Pure — safe in client and
// server code. The store (lib/platform/infraBilling.ts) persists the setting;
// lib/platform/billing.ts puts these lines on invoices.
//
// Brief §12: infrastructure may be included, a monthly add-on, charged by
// usage, or billed separately — and a recurring infrastructure charge is
// always its OWN line ('infrastructure'), never folded into the plan price.

export const INFRA_BILLING_MODES = ['included', 'monthly_addon', 'usage', 'separate'] as const;
export type InfraBillingMode = (typeof INFRA_BILLING_MODES)[number];

export const INFRA_BILLING_MODE_LABEL: Record<InfraBillingMode, string> = {
  included: 'Included',
  monthly_addon: 'Monthly add-on',
  usage: 'Charged by usage',
  separate: 'Billed separately'
};

export const INFRA_BILLING_MODE_HELP: Record<InfraBillingMode, string> = {
  included: 'Part of the subscription. Nothing extra is charged; invoices say “Infrastructure: included”.',
  monthly_addon: 'A fixed monthly amount, on the subscription invoice as its own line.',
  usage: 'An optional base amount plus GB above the included allowance × rate (database and files apart), on the subscription invoice.',
  separate: 'A fixed monthly amount on its own infrastructure invoice, never on the subscription one.'
};

export interface InfraBilling {
  mode: InfraBillingMode;
  /** ₹ per month: the add-on / separate amount, or the base in usage mode. */
  monthlyAmount: number;
  includedDbGb: number;
  dbRatePerGb: number;
  includedFileGb: number;
  fileRatePerGb: number;
  /** ₹ per month, optional recurring maintenance (line kind 'maintenance'). */
  maintenanceMonthly: number;
  /** Shown on the invoice line, e.g. "Dedicated database (Mumbai)". */
  description: string;
  /** 0 = never saved (the default). */
  version: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

export const DEFAULT_INFRA_BILLING: InfraBilling = {
  mode: 'included',
  monthlyAmount: 0,
  includedDbGb: 0,
  dbRatePerGb: 0,
  includedFileGb: 0,
  fileRatePerGb: 0,
  maintenanceMonthly: 0,
  description: '',
  version: 0,
  updatedBy: null,
  updatedAt: null
};

export type InfraBillingInput = Pick<InfraBilling, 'mode' | 'monthlyAmount' | 'includedDbGb' | 'dbRatePerGb' | 'includedFileGb' | 'fileRatePerGb' | 'maintenanceMonthly' | 'description'>;

const MAX_AMOUNT = 10_000_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

function money(raw: Record<string, unknown>, key: string, label: string): number {
  const v = raw[key];
  if (v === undefined || v === null || v === '') return 0;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) throw new InvoiceInputError(`${label} must be a number, 0 or more.`);
  if (n > MAX_AMOUNT) throw new InvoiceInputError(`${label} is too large.`);
  return round2(n);
}

/**
 * Validates what the Platform form sends. Fields that don't apply to the mode
 * are cleared, so a stored setting never carries a rate that isn't charged.
 * Throws InvoiceInputError. Pure.
 */
export function parseInfraBillingInput(raw: Record<string, unknown>): InfraBillingInput {
  const mode = raw.mode;
  if (typeof mode !== 'string' || !(INFRA_BILLING_MODES as readonly string[]).includes(mode)) throw new InvoiceInputError('Pick how infrastructure is charged.');
  const m = mode as InfraBillingMode;
  const out: InfraBillingInput = {
    mode: m,
    monthlyAmount: money(raw, 'monthlyAmount', 'Monthly amount'),
    includedDbGb: money(raw, 'includedDbGb', 'Included database GB'),
    dbRatePerGb: money(raw, 'dbRatePerGb', 'Database rate per GB'),
    includedFileGb: money(raw, 'includedFileGb', 'Included file GB'),
    fileRatePerGb: money(raw, 'fileRatePerGb', 'File rate per GB'),
    maintenanceMonthly: money(raw, 'maintenanceMonthly', 'Maintenance'),
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 200) : ''
  };
  if (m !== 'usage') {
    out.includedDbGb = 0;
    out.dbRatePerGb = 0;
    out.includedFileGb = 0;
    out.fileRatePerGb = 0;
  }
  if (m === 'included') out.monthlyAmount = 0;
  if ((m === 'monthly_addon' || m === 'separate') && !(out.monthlyAmount > 0)) throw new InvoiceInputError('Enter the monthly amount.');
  if (m === 'usage' && !(out.monthlyAmount > 0 || out.dbRatePerGb > 0 || out.fileRatePerGb > 0)) {
    throw new InvoiceInputError('Usage billing needs a base amount or a rate per GB.');
  }
  return out;
}

/** Bytes an organization uses, from the Platform's usage snapshots. null = no reading. */
export interface InfraUsageReading {
  dbBytes: number | null;
  fileBytes: number | null;
  asOf: string | null;
}

export const GB = 1024 ** 3;

export interface InfraCharges {
  /** Which invoice carries the lines: none, the subscription one, or a separate infrastructure invoice. */
  target: 'none' | 'subscription' | 'separate';
  lines: InvoiceLine[];
  /** Infrastructure is part of the subscription (mode 'included'). */
  included: boolean;
  /** Set when a charge can't be worked out (usage mode without a reading): nothing may be billed. */
  problem: string | null;
}

/**
 * The infrastructure (and infrastructure maintenance) lines of one month.
 * Usage mode without a usage reading FAILS CLOSED: it returns a problem and
 * no lines, so an invoice is never drafted with a silently missing charge.
 * Pure.
 */
export function infrastructureCharges(billing: InfraBilling, usage: InfraUsageReading | null): InfraCharges {
  const name = billing.description || 'Dedicated infrastructure';
  const lines: InvoiceLineInput[] = [];
  const line = (kind: LineKind, description: string, quantity: number, unitPrice: number, sourceRef: string) =>
    lines.push({ kind, description, quantity, unitPrice, recurring: true, sourceRef });

  if (billing.mode === 'monthly_addon' || billing.mode === 'separate') {
    if (billing.monthlyAmount > 0) line('infrastructure', `Infrastructure: ${name} — monthly`, 1, billing.monthlyAmount, 'infrastructure:base');
  }
  if (billing.mode === 'usage') {
    if (billing.monthlyAmount > 0) line('infrastructure', `Infrastructure: ${name} — monthly base`, 1, billing.monthlyAmount, 'infrastructure:base');
    const parts: { bytes: number | null | undefined; included: number; rate: number; what: string; ref: string }[] = [
      { bytes: usage?.dbBytes, included: billing.includedDbGb, rate: billing.dbRatePerGb, what: 'Database storage', ref: 'infrastructure:db-usage' },
      { bytes: usage?.fileBytes, included: billing.includedFileGb, rate: billing.fileRatePerGb, what: 'File storage', ref: 'infrastructure:file-usage' }
    ];
    for (const p of parts) {
      if (!(p.rate > 0)) continue;
      if (p.bytes === null || p.bytes === undefined || !Number.isFinite(p.bytes)) {
        return { target: 'none', lines: [], included: false, problem: `${p.what} usage isn’t available yet, so the usage charge can’t be worked out. Try again after the next usage scan.` };
      }
      const usedGb = round2(p.bytes / GB);
      const overGb = round2(Math.max(0, usedGb - p.included));
      if (overGb > 0) line('infrastructure', `${p.what}: ${usedGb} GB used, ${p.included} GB included — ${overGb} GB above${usage?.asOf ? ` (reading ${usage.asOf.slice(0, 10)})` : ''}`, overGb, p.rate, p.ref);
    }
  }
  if (billing.maintenanceMonthly > 0) line('maintenance', `Infrastructure maintenance${billing.description ? `: ${billing.description}` : ''}`, 1, billing.maintenanceMonthly, 'infrastructure:maintenance');

  const target = lines.length === 0 ? 'none' : billing.mode === 'separate' ? 'separate' : 'subscription';
  return { target, lines: lines.map(normalizeLine), included: billing.mode === 'included', problem: null };
}

/* ------------------------------ bill components ------------------------------ */

// Brief §12's independent financial components, in display order.
export const BILL_COMPONENTS = ['base', 'premium', 'custom', 'one_time', 'infrastructure', 'maintenance', 'other'] as const;
export type BillComponent = (typeof BILL_COMPONENTS)[number];

export const BILL_COMPONENT_LABEL: Record<BillComponent, string> = {
  base: 'Base subscription',
  premium: 'Premium modules & add-ons',
  custom: 'Custom module subscription',
  one_time: 'One-time: installation and customization',
  infrastructure: 'Infrastructure',
  maintenance: 'Maintenance',
  other: 'Other'
};

export const LINE_COMPONENT: Record<LineKind, BillComponent> = {
  plan: 'base',
  extra_employees: 'base',
  addon: 'premium',
  module: 'premium',
  custom_module: 'custom',
  customization: 'one_time',
  milestone: 'one_time',
  infrastructure: 'infrastructure',
  maintenance: 'maintenance',
  other: 'other'
};

/** The component a line counts to. Pure. */
export const lineComponent = (line: { kind: LineKind; sourceRef?: string | null }): BillComponent => (isInstallationLine(line) ? 'one_time' : LINE_COMPONENT[line.kind] ?? 'other');

export type ComponentTotals = Record<BillComponent, number>;

export function emptyComponentTotals(): ComponentTotals {
  return { base: 0, premium: 0, custom: 0, one_time: 0, infrastructure: 0, maintenance: 0, other: 0 };
}

/** Line amounts summed by component (before discount and GST). Pure. */
export function billBreakdown(lines: (Pick<InvoiceLine, 'kind' | 'amount'> & { sourceRef?: string })[]): ComponentTotals & { total: number } {
  const totals = emptyComponentTotals();
  for (const l of lines) {
    const c = lineComponent(l);
    totals[c] = round2(totals[c] + l.amount);
  }
  return { ...totals, total: round2(lines.reduce((n, l) => n + l.amount, 0)) };
}
