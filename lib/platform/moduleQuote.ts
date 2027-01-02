import { ModulePricingError, parseModuleSelection, priceModules, type Hosting, type ModuleBill, type ModulePricingCatalog, type ModuleSelection } from './modulePricing';
import { cycleCharges, fromPaise, gstPaise, parseDiscount, toPaise, type PriceDiscount } from './subscriptionPricing';

// A subscription quotation: a module-based subscription (priced by
// lib/platform/modulePricing.ts, like every other) plus what only a quotation
// can add — other monthly charges and one-time charges. Pure: the builder
// shows priceModuleQuote() while typing and the server runs it again on save.
// Quotations made when MatrixIQ was sold as plans keep their own breakdown.

export interface QuoteCharge {
  key: string;
  description: string;
  /** ₹, before GST. */
  amount: number;
}

export interface ModuleQuoteInput {
  organizationId: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  selection: ModuleSelection;
  /** Off the modules, users, storage and Administration; not off the charges below. */
  discount: PriceDiscount | null;
  services: QuoteCharge[];
  oneTime: QuoteCharge[];
  validUntil: string | null;
  notes: string;
}

/** What is saved as the quotation's breakdown. Amounts in ₹. */
export interface ModuleQuote {
  kind: 'modules';
  bill: ModuleBill;
  services: QuoteCharge[];
  oneTime: QuoteCharge[];
  /** Subscription after its discount + other monthly charges. */
  monthlySubtotal: number;
  periodSubtotal: number;
  yearlyDiscount: number;
  taxable: number;
  gst: number;
  /** First month or year, with the installation (in `bill`), the one-time charges and GST. */
  total: number;
  /** Every later month or year, with GST. */
  renewal: number;
}

export function isModuleQuote(breakdown: unknown): breakdown is ModuleQuote {
  return !!breakdown && typeof breakdown === 'object' && (breakdown as { kind?: unknown }).kind === 'modules';
}

/** Adds the quotation's own charges to a bill. The yearly discount covers the monthly charges, never the one-time ones or the installation. Pure. */
export function quoteOf(bill: ModuleBill, services: QuoteCharge[], oneTime: QuoteCharge[]): ModuleQuote {
  const sum = (list: QuoteCharge[]) => list.reduce((n, c) => n + toPaise(c.amount), 0);
  const monthlyP = toPaise(bill.monthlySubtotal) + sum(services);
  const charges = cycleCharges(monthlyP, bill.cycle, bill.yearlyDiscountPct);
  const taxableP = charges.taxablePaise + toPaise(bill.installation?.amount ?? 0) + sum(oneTime);
  const gstP = gstPaise(taxableP, bill.gstRate);
  return {
    kind: 'modules',
    bill,
    services,
    oneTime,
    monthlySubtotal: fromPaise(monthlyP),
    periodSubtotal: fromPaise(charges.subtotalPaise),
    yearlyDiscount: fromPaise(charges.annualDiscountPaise),
    taxable: fromPaise(taxableP),
    gst: fromPaise(gstP),
    total: fromPaise(taxableP + gstP),
    renewal: fromPaise(charges.taxablePaise + gstPaise(charges.taxablePaise, bill.gstRate))
  };
}

/** `installed`: the hostings the quoted organization already has; empty for a new customer. */
export function priceModuleQuote(catalog: ModulePricingCatalog, input: Pick<ModuleQuoteInput, 'selection' | 'discount' | 'services' | 'oneTime'>, installed: readonly Hosting[] = []): ModuleQuote {
  return quoteOf(priceModules(catalog, input.selection, input.discount, installed), input.services, input.oneTime);
}

/** The charge rows of the form. Empty rows are dropped; a half-filled one is refused. Throws ModulePricingError. Pure. */
export function parseCharges(raw: unknown, key: string, label: string): QuoteCharge[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 30).flatMap((value, i) => {
    const line = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const description = typeof line.description === 'string' ? line.description.trim().slice(0, 300) : '';
    const text = typeof line.amount === 'string' ? line.amount.trim() : line.amount;
    if (text === '' || text === null || text === undefined) return []; // not charged
    const amount = Number(text);
    if (!Number.isFinite(amount) || amount < 0 || amount > 100_000_000) throw new ModulePricingError(`${label} ${i + 1}: enter an amount of ₹0 or more.`);
    if (amount === 0) return [];
    if (!description) throw new ModulePricingError(`${label} ${i + 1}: describe it.`);
    return [{ key: `${key}-${i + 1}`, description, amount: fromPaise(toPaise(amount)) }];
  });
}

/** Checks a quotation from the builder against today's modules. Any price sent with it is ignored. Throws ModulePricingError. Pure. */
export function parseModuleQuote(catalog: ModulePricingCatalog, raw: Record<string, unknown>): ModuleQuoteInput {
  const text = (k: string, max: number) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const customerName = text('customerName', 200);
  if (!customerName) throw new ModulePricingError('Customer name is required.');
  const customerEmail = text('customerEmail', 255);
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) throw new ModulePricingError('Customer email is not valid.');
  const organizationId = text('organizationId', 36) || null;
  if (organizationId && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(organizationId)) throw new ModulePricingError('Organization is not valid.');
  const validUntil = text('validUntil', 10) || null;
  if (validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(validUntil)))) throw new ModulePricingError('Valid until: a date.');
  let discount: PriceDiscount | null;
  try {
    discount = parseDiscount(raw.discount);
  } catch (error) {
    throw new ModulePricingError(error instanceof Error ? error.message : 'Check the discount.');
  }
  return {
    organizationId,
    customerName,
    customerEmail,
    customerPhone: text('customerPhone', 40),
    selection: parseModuleSelection(catalog, raw.selection),
    discount,
    services: parseCharges(raw.services, 'services', 'Monthly charge'),
    oneTime: parseCharges(raw.oneTime, 'oneTime', 'One-time charge'),
    validUntil,
    notes: text('notes', 2000)
  };
}
