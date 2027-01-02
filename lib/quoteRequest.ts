import type { BillingCycle } from './platform/subscriptionPricing';

// What a subscription request from /pricing or an organization stores beside
// its module columns (lib/platform/quoteRequestStore.ts). `selection` and the
// `detail` of `summary` are only on requests sent when MatrixIQ was sold as
// fixed plans; those requests stay readable.

export interface QuoteRequestSelection {
  planId: string;
  employees: number;
  cycle: BillingCycle;
  features: string[];
  /** Custom plan only. */
  storageGb: number | null;
}

export interface QuoteRequestSummary {
  planName: string;
  custom: boolean;
  /** Label / value rows for the email and the request page. */
  rows: [string, string][];
  /** Short figure, e.g. "₹12,400/month". */
  budget: string;
  /** Monthly subtotal, ₹ (before GST); null when it could not be priced. */
  monthly: number | null;
  detail?: QuoteRequestDetail;
}

/** One picked feature as priced: base × multiplier = amount (₹ / month). */
export interface QuoteDetailLine {
  key: string;
  name: string;
  group: string;
  base: number;
  multiplier: number;
  amount: number;
  note: string;
}

export interface QuoteRequestDetail {
  planId: string;
  planName: string;
  custom: boolean;
  /** Plan list price, ₹ / month (null = custom). */
  planListPrice: number | null;
  includedEmployees: number | null;
  extraEmployeePrice: number | null;
  planStorageGb: number | null;
  employees: number;
  extraEmployees: number;
  /** Extra employees × rate, ₹ / month. */
  overage: number;
  cycle: BillingCycle;
  tierLabel: string;
  /** null = above the last tier (quoted). */
  multiplier: number | null;
  included: { key: string; name: string; group: string }[];
  features: QuoteDetailLine[];
  storage: { gb: number; rate: number; amount: number } | null;
  /** Plan price in the total, ₹ / month. */
  planAmount: number;
  monthlyDiscount: number;
  monthly: number;
  annual: number;
  annualDiscountPct: number;
  annualDiscount: number;
  gstRate: number;
  gst: number;
  /** Payable per month or per year (cycle), incl. GST. */
  total: number;
}
