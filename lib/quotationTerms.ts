// Terms & conditions chosen per quotation. Pure, client- and server-safe.
//
// The standard list (Application Configuration → quotationTerms, else the
// built-in list below) is shown as checkboxes: a term the rep un-ticks is
// left out of that quotation's PDF. Custom terms are the rep's own lines,
// each with its own tick. Saved on the quotation (terms_json) so a
// re-download prints exactly the same terms.

export const DEFAULT_QUOTATION_TERMS = [
  'Any items other than mentioned in the above BOQ will be charged additional as per the feasibility of the solution.',
  'Standard delivery period: 20-25 working days approx from the date of order. Installation after delivery.',
  'Payment - 100% advance or as mutually agreed.',
  "Above charges are only for supply of components. Installation is in the partner's scope; commissioning, if required, will be provided by NANTA Technology on a chargeable basis.",
  'Any drawings / layout / placement details / DB level / modular reports will be charged additional under documentation charges.',
  'All post-sales support and installation support is virtual (telephonic and remote support).',
  'Onsite support charges will be extra after complete handover of the project.',
  'Payment needs to be done as per agreed terms and cannot be put on hold for any performance-related issues.',
  'NANTA Technology reserves the right to change the above quote at any given point of time.',
  'Warranty will be guided by the OEM warranty terms for the items listed above and is void if not installed / operated per OEM guidelines.',
  'Taxes will be charged as per applicable government terms.',
  'The scope of supply includes only the items listed above. Prices are for the complete bill of material and are not valid for partial purchases.',
  'SITC (Supply, Installation, Testing & Commissioning) is included in the above scope unless mentioned otherwise.'
];

export interface CustomTerm {
  text: string;
  included: boolean;
}

export interface QuotationTermsChoice {
  /** Standard terms (their text, without any leading number) left OUT of this quotation. */
  excluded: string[];
  /** The rep's own terms, each with its own tick. */
  custom: CustomTerm[];
}

export const EMPTY_TERMS_CHOICE: QuotationTermsChoice = { excluded: [], custom: [] };

/** "3. Payment…" → "Payment…" — the stored lists sometimes carry a numeral. */
export const stripTermNumber = (t: string) => t.replace(/^\s*\d+\.\s*/, '').trim();

/** The standard list in effect: the configured one, else the built-in one. */
export function standardTerms(configured?: string[] | null): string[] {
  const list = configured && configured.length ? configured : DEFAULT_QUOTATION_TERMS;
  return list.map(stripTermNumber).filter(Boolean);
}

/** Accepts whatever was stored (object, JSON string, null) and returns a clean choice. */
export function normalizeTermsChoice(raw: unknown): QuotationTermsChoice {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw || 'null');
    } catch {
      v = null;
    }
  }
  if (!v || typeof v !== 'object') return { excluded: [], custom: [] };
  const o = v as { excluded?: unknown; custom?: unknown };
  const excluded = Array.isArray(o.excluded) ? o.excluded.filter((t): t is string => typeof t === 'string').map(stripTermNumber).filter(Boolean) : [];
  const custom = Array.isArray(o.custom)
    ? o.custom
        .map((c) => (c && typeof c === 'object' ? { text: String((c as CustomTerm).text ?? '').trim(), included: (c as CustomTerm).included !== false } : null))
        .filter((c): c is CustomTerm => !!c && !!c.text)
    : [];
  return { excluded: excluded.slice(0, 100), custom: custom.slice(0, 50).map((c) => ({ ...c, text: c.text.slice(0, 1000) })) };
}

/** Is this standard term ticked (included)? */
export function isTermIncluded(choice: QuotationTermsChoice, term: string): boolean {
  const key = stripTermNumber(term).toLowerCase();
  return !choice.excluded.some((e) => e.toLowerCase() === key);
}

/** Included custom terms, as the PDF's "one per line" text. */
export function includedCustomTerms(choice: QuotationTermsChoice): string[] {
  return choice.custom.filter((c) => c.included && c.text.trim()).map((c) => c.text.trim());
}
