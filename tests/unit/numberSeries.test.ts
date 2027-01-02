import { describe, expect, it } from 'vitest';
import { cleanNumberSeries, DEFAULT_NUMBER_SERIES, defaultPrefix, nextInSeries, NUMBER_SERIES, numberPrefixError, resolveNumberSeries, seriesPrefix } from '../../lib/numberSeries';
import { formatQuotationNumber, generateDraftQuotationNumber, isDraftQuotationNumber, refreshDraftQuotationNumber } from '../../lib/quotationNumber';
import { partnerCodePrefix } from '../../lib/partnerCode';
import { DEFAULT_MODULE_CATALOG, moduleForNavKey } from '../../lib/moduleCatalog';
import { orgAppConfigSeed, validateNewOrganization } from '../../lib/platform/createOrganization';

const NANTA = { dcNumberPrefix: 'NT-DC-', companyName: 'NANTA' };
const ARC = { dcNumberPrefix: 'ARCEDI-DC-', companyName: 'Arcedior' };

describe('number series prefixes', () => {
  it('NANTA, having changed nothing, keeps the prefixes used until now', () => {
    expect(resolveNumberSeries({}, NANTA)).toEqual({
      quotation: 'NT-', tmsProject: 'TMS-PRJ-', bomRequest: 'BOM-', procurement: 'PROC-', partner: 'PTR-', supportTicket: 'TKT-',
      travelRequest: 'TR-', jobOpening: 'JOB-', reimbursementSheet: 'REIMB-', officeExpenseVoucher: 'OOE/'
    });
    expect(resolveNumberSeries(null, NANTA)).toEqual(DEFAULT_NUMBER_SERIES);
    expect(seriesPrefix({}, 'partner')).toBe('PTR-');
  });
  it('an organization with no quotation prefix of its own uses its company code, never NT', () => {
    expect(resolveNumberSeries({}, ARC).quotation).toBe('ARCEDI-');
    expect(seriesPrefix(ARC, 'quotation')).toBe('ARCEDI-');
    expect(seriesPrefix(null, 'quotation')).toBe('QT-');
    expect(defaultPrefix({ dcNumberPrefix: '', companyName: 'Arcedior' }, 'deliveryChallan')).toBe('ARCEDI-DC-');
  });
  it('the prefix set in Number series wins over the company code', () => {
    expect(resolveNumberSeries({ quotation: 'SALES/' }, ARC).quotation).toBe('SALES/');
    expect(cleanNumberSeries({ quotation: 'NT-' }, ARC)).toEqual({ quotation: 'NT-' });
    expect(cleanNumberSeries({ quotation: 'ARCEDI-' }, ARC)).toEqual({});
  });
  it('a long company code still gives a prefix that can be saved', () => {
    expect(numberPrefixError('quotation', defaultPrefix({ dcNumberPrefix: 'ABCDEFGHIJKL' }, 'quotation'))).toBe('');
  });
  it('every series names real screens, or it would never be offered in Settings', () => {
    for (const d of NUMBER_SERIES) for (const screen of d.screens) expect(moduleForNavKey(screen, DEFAULT_MODULE_CATALOG), screen).not.toBeNull();
  });
  it('every default passes its own rules', () => {
    for (const d of NUMBER_SERIES) expect(numberPrefixError(d.key, d.defaultPrefix)).toBe('');
  });
  it('stores only known, valid, changed prefixes', () => {
    expect(cleanNumberSeries({ quotation: ' ACME- ', bomRequest: 'BOM-', procurement: '', partner: 'bad prefix', other: 'X-' }, NANTA)).toEqual({ quotation: 'ACME-' });
  });
  it('refuses a prefix that is too long, has odd characters or runs into the number', () => {
    expect(numberPrefixError('tmsProject', 'PRJ2')).not.toBe('');
    expect(numberPrefixError('tmsProject', 'PRJ 2-')).not.toBe('');
    expect(numberPrefixError('tmsProject', 'ABCDEFGHIJKLM')).not.toBe('');
    expect(numberPrefixError('tmsProject', 'PRJ/26-27/')).toBe('');
    expect(numberPrefixError('tmsProject', '')).toBe('');
  });
  it('the longest allowed prefix still fits the shortest columns', () => {
    const max = (key: string) => NUMBER_SERIES.find((d) => d.key === key)!.maxLength;
    expect(max('travelRequest') + 6).toBeLessThanOrEqual(20); // travel_schedules.request_code
    expect(max('jobOpening') + 6).toBeLessThanOrEqual(20); // hiring_jobs.job_code
    expect(max('supportTicket') + 11).toBeLessThanOrEqual(32); // support_tickets.ticket_number
    expect(max('partner') + 10).toBeLessThanOrEqual(32); // partners.partner_code
  });
  it('numbers from the highest existing one, within the prefix only', () => {
    expect(nextInSeries('BOM-', [])).toBe('BOM-0001');
    expect(nextInSeries('BOM-', ['BOM-0002', 'BOM-0009', 'XBOM-0050', 'BOM-X-0100', null, ''])).toBe('BOM-0010');
    expect(nextInSeries('A.B/', ['AxB/0007', 'A.B/0003'])).toBe('A.B/0004');
    expect(nextInSeries('NEW-', ['BOM-0009'])).toBe('NEW-0001');
    expect(nextInSeries('BOM-', ['BOM-9999'])).toBe('BOM-10000');
  });
});

describe('where the prefix is used', () => {
  it('quotation numbers', () => {
    expect(formatQuotationNumber('NT-', 'AV', 2026, 7, 21, 1)).toBe('NT-AV-21/07/2026/001');
    expect(formatQuotationNumber('ACME/', 'AV', 2026, 7, 21, 1)).toBe('ACME/AV-21/07/2026/001');
    const draft = generateDraftQuotationNumber('NT-', 'GEN', new Date(2026, 6, 21));
    expect(draft).toBe('NT-GEN-21/07/2026/---');
    expect(isDraftQuotationNumber(draft)).toBe(true);
    expect(isDraftQuotationNumber('NT-GEN-21/07/2026/001')).toBe(false);
    expect(refreshDraftQuotationNumber(draft, 'NT-', 'AV')).toBe('NT-AV-21/07/2026/---');
    expect(refreshDraftQuotationNumber(draft, 'ACME-', 'AV')).toBe('ACME-AV-21/07/2026/---');
    expect(refreshDraftQuotationNumber('AC.1/ROBO-21/07/2026/---', 'AC.1/', 'AI')).toBe('AC.1/AI-21/07/2026/---');
    expect(refreshDraftQuotationNumber(draft, '', 'AV')).toBe(draft);
  });
  it('partner codes', () => {
    expect(partnerCodePrefix(['ai'], 'DLR-')).toBe('DLR-AI-');
    expect(partnerCodePrefix([], 'DLR-')).toBe('DLR-');
  });
  it("a new organization's numbers carry its own code, not NANTA's", () => {
    const seed = orgAppConfigSeed(validateNewOrganization({ name: 'Acme Systems', slug: 'acme-systems', plan: 'basic', adminName: 'Asha', adminEmail: 'asha@acme.test', adminUsername: 'asha' }));
    expect(seed.dcNumberPrefix).toBe('ACMESY-DC-');
    expect(seed.numberSeries.quotation).toBe('ACMESY-');
    expect(numberPrefixError('quotation', seed.numberSeries.quotation)).toBe('');
  });
});
