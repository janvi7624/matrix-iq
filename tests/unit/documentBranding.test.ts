import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/db', () => ({ sequelize: { query: async () => [] }, db: {} }));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));

import { NANTA_LETTERHEAD, resolveBranding } from '../../lib/orgBranding';
import { BRAND } from '../../lib/branding';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import {
  NANTA_DEFAULT_LETTERHEAD,
  customLetterhead,
  docCompanyName,
  docCreator,
  docLogoSource,
  effectiveCompanyOverride,
  fitLogo
} from '../../lib/documentBranding';
import { letterheadText, demoSummaryFileName, ADDRESS, COMPANY } from '../../lib/demoSummaryExport';

const ACME = '11111111-1111-4111-8111-111111111111';
const nanta = resolveBranding({ id: NANTA_ORG_ID, slug: 'nanta', name: 'NANTA', legal_name: 'NANTA TECH LIMITED', profile: null });
const acme = resolveBranding({
  id: ACME,
  slug: 'acme',
  name: 'Acme',
  legal_name: 'Acme Systems Pvt Ltd',
  profile: { gstin: '24ABCDE1234F1Z5', address: 'Plot 4, GIDC\nAhmedabad', branding: { logoPath: 'org/acme/logo.png' } }
});
const acmeNoLogo = { ...acme, logoUrl: null };

describe('documentBranding — NANTA keeps its documents', () => {
  it('the client-side NANTA letterhead copy matches the server one', () => {
    expect(NANTA_DEFAULT_LETTERHEAD).toEqual(NANTA_LETTERHEAD);
  });

  it('no branding or NANTA’s untouched letterhead -> no custom letterhead (legacy text is printed)', () => {
    expect(customLetterhead(undefined)).toBeNull();
    expect(customLetterhead(null)).toBeNull();
    expect(customLetterhead(nanta)).toBeNull();
    expect(letterheadText(nanta)).toEqual({ company: COMPANY, address: ADDRESS });
    expect(letterheadText(undefined)).toEqual({ company: COMPANY, address: ADDRESS });
  });

  it('NANTA after editing its letterhead prints the edited one', () => {
    const edited = { ...nanta, letterhead: { ...nanta.letterhead, addressLines: ['New Office', 'Ahmedabad'] } };
    expect(customLetterhead(edited)?.addressLines).toEqual(['New Office', 'Ahmedabad']);
  });

  it('NANTA keeps NANTA.png and the exact box every document draws it in', () => {
    expect(docLogoSource(nanta)).toEqual({ url: BRAND.companyDocLogo, isDefault: true });
    expect(docLogoSource(undefined)).toEqual({ url: BRAND.companyDocLogo, isDefault: true });
    expect(fitLogo(26, 18, { width: 935, height: 267 }, true)).toEqual({ w: 26, h: 18 });
  });

  it('names and file names are unchanged for NANTA', () => {
    expect(docCompanyName(nanta)).toBe('NANTA');
    expect(docCreator(nanta)).toBe(`NANTA ${BRAND.appName}`);
    expect(demoSummaryFileName('Mar 2026', 'pdf', nanta)).toBe('NANTA_Demo_Expense_Summary_Mar_2026.pdf');
    expect(demoSummaryFileName('Mar 2026', 'pdf')).toBe('NANTA_Demo_Expense_Summary_Mar_2026.pdf');
  });

  it('keeps NANTA’s AppConfig company override', () => {
    const override = { legalName: 'NANTA TECH LIMITED', addressLines: ['x'] };
    expect(effectiveCompanyOverride(override, nanta)).toBe(override);
    expect(effectiveCompanyOverride(override, undefined)).toBe(override);
  });
});

describe('documentBranding — another organization', () => {
  it('prints its own letterhead, logo and names', () => {
    expect(customLetterhead(acme)?.legalName).toBe('ACME SYSTEMS PVT LTD');
    expect(letterheadText(acme)).toEqual({ company: 'ACME SYSTEMS PVT LTD', address: 'Plot 4, GIDC, Ahmedabad' });
    expect(docLogoSource(acme)).toEqual({ url: acme.logoUrl, isDefault: false });
    expect(docCompanyName(acme)).toBe('Acme');
    expect(demoSummaryFileName('Q1', 'xlsx', acme)).toBe('Acme_Demo_Expense_Summary_Q1.xlsx');
  });

  it('no logo -> none (the document prints its name as text)', () => {
    expect(docLogoSource(acmeNoLogo)).toBeNull();
  });

  it('fits its logo inside the box without stretching it', () => {
    expect(fitLogo(26, 18, { width: 100, height: 100 }, false)).toEqual({ w: 18, h: 18 });
    expect(fitLogo(40, 10, { width: 800, height: 100 }, false)).toEqual({ w: 40, h: 5 });
    // Unknown size: the box as given.
    expect(fitLogo(20, 14, null, false)).toEqual({ w: 20, h: 14 });
  });

  it('drops an AppConfig override still holding NANTA’s seeded defaults, keeps its own', () => {
    expect(effectiveCompanyOverride({ legalName: 'NANTA TECH LIMITED', addressLines: [] }, acme)).toBeUndefined();
    const own = { legalName: 'Acme Systems Pvt Ltd', addressLines: ['Plot 4'] };
    expect(effectiveCompanyOverride(own, acme)).toBe(own);
  });
});
