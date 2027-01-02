import { describe, expect, it } from 'vitest';
import { formatQuotationNumber, generateDraftQuotationNumber, quotationCompanyCode, refreshDraftQuotationNumber } from '@/lib/quotationNumber';

describe('quotation numbers use the organization code', () => {
  it('takes the code from the delivery challan prefix', () => {
    expect(quotationCompanyCode({ dcNumberPrefix: 'NT-DC-', companyName: 'NANTA' })).toBe('NT');
    expect(quotationCompanyCode({ dcNumberPrefix: 'ARCEDI-DC-', companyName: 'Arcedior' })).toBe('ARCEDI');
    expect(quotationCompanyCode({ dcNumberPrefix: 'arc/2026/DC/', companyName: 'Arcedior' })).toBe('ARC');
  });
  it('falls back to the company name, never to NT', () => {
    expect(quotationCompanyCode({ dcNumberPrefix: '', companyName: 'Arcedior' })).toBe('ARCEDI');
    expect(quotationCompanyCode({ dcNumberPrefix: 'DC-', companyName: 'Allbotix' })).toBe('ALLBOT');
    expect(quotationCompanyCode({})).toBe('QT');
  });
  it('builds the saved and draft numbers', () => {
    expect(formatQuotationNumber('NT-', 'ROBO', 2026, 7, 21, 1)).toBe('NT-ROBO-21/07/2026/001');
    expect(formatQuotationNumber('ARC-', 'GEN', 2027, 1, 1, 12)).toBe('ARC-GEN-01/01/2027/012');
    const day = new Date(2027, 0, 1);
    expect(generateDraftQuotationNumber('ARC-', 'GEN', day)).toBe('ARC-GEN-01/01/2027/---');
    expect(generateDraftQuotationNumber('', 'GEN', day)).toBe('');
  });
  it('changes only the domain part of a number when products change', () => {
    expect(refreshDraftQuotationNumber('ARC-GEN-01/01/2027/---', 'ARC-', 'AV')).toBe('ARC-AV-01/01/2027/---');
    expect(refreshDraftQuotationNumber('', 'ARC-', 'AV')).toMatch(/^ARC-AV-/);
    expect(refreshDraftQuotationNumber('ARC/2026/009', 'ARC-', 'AV')).toBe('ARC/2026/009');
  });
});
