import { describe, expect, it } from 'vitest';
import { includedCustomTerms, isTermIncluded, normalizeTermsChoice, standardTerms, DEFAULT_QUOTATION_TERMS } from '../../lib/quotationTerms';

describe('quotation terms choice', () => {
  it('falls back to the built-in list and strips numbering', () => {
    expect(standardTerms(null)).toHaveLength(DEFAULT_QUOTATION_TERMS.length);
    expect(standardTerms(['1. Payment advance', '2. Taxes extra'])).toEqual(['Payment advance', 'Taxes extra']);
  });
  it('un-ticked standard terms are excluded, case- and number-insensitively', () => {
    const c = normalizeTermsChoice({ excluded: ['3. Payment advance'], custom: [] });
    expect(isTermIncluded(c, 'payment ADVANCE')).toBe(false);
    expect(isTermIncluded(c, 'Taxes extra')).toBe(true);
  });
  it('only ticked, non-empty custom terms are printed', () => {
    const c = normalizeTermsChoice({ custom: [{ text: 'A', included: true }, { text: 'B', included: false }, { text: '  ', included: true }] });
    expect(includedCustomTerms(c)).toEqual(['A']);
  });
  it('tolerates null, bad JSON and strings', () => {
    expect(normalizeTermsChoice(null)).toEqual({ excluded: [], custom: [] });
    expect(normalizeTermsChoice('{bad')).toEqual({ excluded: [], custom: [] });
    expect(normalizeTermsChoice(JSON.stringify({ excluded: ['X'] })).excluded).toEqual(['X']);
  });
});
