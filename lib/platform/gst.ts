// GST for Platform invoices (docs/enterprise-saas-audit.md §5.2) — pure,
// safe in client and server code.
//
// The seller is NANTA TECH, configured once in Platform → Billing → GST
// settings (platform_settings 'gst'). Each invoice snapshots the seller and
// the buyer (the organization's legal name, GSTIN and state) when it is
// created, so a later settings change never rewrites an issued invoice.
//
// Tax split (IGST Act s.12(2), B2B services — place of supply is the
// recipient's location):
//   buyer's state = seller's state  → CGST + SGST, half the rate each
//   any other state                 → IGST at the full rate
// When the buyer's state is not known (no GSTIN, no state set), the invoice
// is treated as intra-state and says so — set the organization's GSTIN or
// state to fix it. That choice is a default, not tax advice.

export const GST_SETTINGS_KEY = 'gst';

export interface GstSettings {
  /** Seller (NANTA TECH) legal name printed on invoices. */
  sellerName: string;
  /** 15-character GSTIN; '' = not registered (invoices then carry no GST). */
  sellerGstin: string;
  /** Two-digit state code, e.g. '27' (Maharashtra). Taken from the GSTIN when that is set. */
  sellerStateCode: string;
  sellerAddress: string;
  /** SAC printed on lines; '' = not printed. */
  sacCode: string;
  /** Default GST %, 0–28. */
  defaultRate: number;
  /** Bank details and UPI ID printed for offline payment. */
  paymentInstructions: string;
}

export const DEFAULT_GST_SETTINGS: GstSettings = {
  sellerName: 'NANTA TECH',
  sellerGstin: '',
  sellerStateCode: '',
  sellerAddress: '',
  sacCode: '',
  defaultRate: 18,
  paymentInstructions: ''
};

/** GST state / UT codes (first two characters of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory'
};

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Shape check of a GSTIN (state code, PAN, entity, 'Z', checksum character). Pure. */
export function isValidGstin(gstin: string): boolean {
  const g = gstin.trim().toUpperCase();
  return GSTIN_RE.test(g) && g.slice(0, 2) in GST_STATES;
}

/** The state code a GSTIN names, or '' when it is not a valid GSTIN. Pure. */
export function gstinStateCode(gstin: string): string {
  return isValidGstin(gstin) ? gstin.trim().slice(0, 2) : '';
}

export class GstSettingsError extends Error {}

/** Validates the settings form. Throws GstSettingsError. Pure. */
export function parseGstSettings(raw: Record<string, unknown>): GstSettings {
  const s = (k: string, max: number) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const sellerGstin = s('sellerGstin', 15).toUpperCase();
  if (sellerGstin && !isValidGstin(sellerGstin)) throw new GstSettingsError('Seller GSTIN is not a valid GSTIN.');
  let sellerStateCode = s('sellerStateCode', 2);
  if (sellerGstin) sellerStateCode = sellerGstin.slice(0, 2);
  if (sellerStateCode && !(sellerStateCode in GST_STATES)) throw new GstSettingsError('Pick the seller’s state.');
  const sacCode = s('sacCode', 8);
  if (sacCode && !/^\d{4,8}$/.test(sacCode)) throw new GstSettingsError('SAC code: 4–8 digits.');
  const rate = raw.defaultRate === '' || raw.defaultRate == null ? 18 : Number(raw.defaultRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 28) throw new GstSettingsError('Default GST rate: 0–28%.');
  const sellerName = s('sellerName', 200);
  if (!sellerName) throw new GstSettingsError('Seller name is required.');
  return {
    sellerName,
    sellerGstin,
    sellerStateCode,
    sellerAddress: s('sellerAddress', 1000),
    sacCode,
    defaultRate: rate,
    paymentInstructions: s('paymentInstructions', 2000)
  };
}

/** Stored value over the defaults; anything invalid is dropped. Pure. */
export function mergeGstSettings(stored: unknown): GstSettings {
  if (!stored || typeof stored !== 'object') return { ...DEFAULT_GST_SETTINGS };
  try {
    return parseGstSettings({ ...DEFAULT_GST_SETTINGS, ...(stored as Record<string, unknown>) });
  } catch {
    return { ...DEFAULT_GST_SETTINGS };
  }
}

export interface InvoiceParty {
  name: string;
  gstin: string;
  stateCode: string;
  address: string;
}

export interface GstSplit {
  taxable: number;
  rate: number;
  cgst: number;
  sgst: number;
  igst: number;
  gst: number;
  total: number;
  interState: boolean;
  /** The buyer's state was not known; treated as intra-state. */
  placeOfSupplyAssumed: boolean;
}

const paise = (n: number) => Math.round(n * 100) / 100;

/**
 * Splits GST on a taxable amount. The halves are each rounded to the paisa,
 * and the total GST is their sum — so CGST + SGST always equals the GST
 * printed. Pure.
 */
export function splitGst(taxable: number, rate: number, sellerStateCode: string, buyerStateCode: string): GstSplit {
  const t = paise(Math.max(0, taxable));
  const r = Math.max(0, rate);
  const placeOfSupplyAssumed = !buyerStateCode;
  const interState = !!sellerStateCode && !!buyerStateCode && sellerStateCode !== buyerStateCode;
  if (interState) {
    const igst = paise((t * r) / 100);
    return { taxable: t, rate: r, cgst: 0, sgst: 0, igst, gst: igst, total: paise(t + igst), interState, placeOfSupplyAssumed };
  }
  const half = paise((t * r) / 200);
  return { taxable: t, rate: r, cgst: half, sgst: half, igst: 0, gst: paise(half * 2), total: paise(t + half * 2), interState, placeOfSupplyAssumed };
}

/** The buyer snapshot from an organization's details. Pure. */
export function buyerParty(org: { name: string; legal_name?: string | null; profile?: unknown }): InvoiceParty {
  const p = (org.profile && typeof org.profile === 'object' ? org.profile : {}) as Record<string, unknown>;
  const gstin = typeof p.gstin === 'string' ? p.gstin.trim().toUpperCase() : '';
  const declaredState = typeof p.gstStateCode === 'string' ? p.gstStateCode : '';
  return {
    name: (org.legal_name || '').trim() || org.name,
    gstin,
    stateCode: gstinStateCode(gstin) || (declaredState in GST_STATES ? declaredState : ''),
    address: typeof p.address === 'string' ? p.address : ''
  };
}

/** The seller snapshot from the settings. Pure. */
export function sellerParty(s: GstSettings): InvoiceParty & { sac: string } {
  return { name: s.sellerName, gstin: s.sellerGstin, stateCode: s.sellerStateCode, address: s.sellerAddress, sac: s.sacCode };
}
