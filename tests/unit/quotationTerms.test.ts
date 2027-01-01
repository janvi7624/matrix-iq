import { describe, expect, it } from 'vitest';
import { includedCustomTerms, isTermIncluded, normalizeTermsChoice, standardTerms, unplacedDealTerms, DEFAULT_QUOTATION_TERMS } from '../../lib/quotationTerms';
import { orgAppConfigSeed, validateNewOrganization } from '../../lib/platform/createOrganization';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';

describe('quotation terms choice', () => {
  it('falls back to the built-in list and strips numbering', () => {
    expect(standardTerms(null)).toHaveLength(DEFAULT_QUOTATION_TERMS.length);
    expect(standardTerms(['1. Payment advance', '2. Taxes extra'])).toEqual(['Payment advance', 'Taxes extra']);
  });
  it("never gives another organization NANTA's terms", () => {
    const other = '11111111-1111-4111-8111-111111111111';
    expect(standardTerms([])).toEqual([]);
    expect(standardTerms([], other)).toEqual([]);
    expect(standardTerms(null, other)).toEqual([]);
    expect(standardTerms(null, NANTA_ORG_ID)).toHaveLength(DEFAULT_QUOTATION_TERMS.length);
  });
  it('a new organization starts with no quotation terms', () => {
    const input = validateNewOrganization({ name: 'Acme Systems', slug: 'acme', plan: 'basic', adminName: 'Asha', adminEmail: 'asha@acme.test', adminUsername: 'asha' });
    expect(orgAppConfigSeed(input).quotationTerms).toEqual([]);
  });
  it('a typed delivery period / warranty gets its own line only when no standard line carries it', () => {
    expect(unplacedDealTerms([], '10 days', '1 year')).toEqual(['Delivery period: 10 days from the date of order.', 'Warranty: 1 year']);
    expect(unplacedDealTerms([], '10 days', '1 year warranty')[1]).toBe('1 year warranty');
    expect(unplacedDealTerms([], ' ', undefined)).toEqual([]);
    expect(unplacedDealTerms(DEFAULT_QUOTATION_TERMS, '10 days', '1 year')).toEqual([]);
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
