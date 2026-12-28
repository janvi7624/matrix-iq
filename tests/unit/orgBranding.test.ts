import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/db', () => ({ sequelize: { query: async () => [] }, db: {} }));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));

import { getCurrentOrgBranding, getOrgBranding, NANTA_LETTERHEAD, resolveBranding } from '../../lib/orgBranding';
import { BRAND } from '../../lib/branding';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import { orgLogoUrl, POWERED_BY } from '../../lib/orgBrandingShared';
import { BrandingInputError, parseBrandingInput } from '../../lib/platform/brandingInput';

const ACME = '11111111-1111-4111-8111-111111111111';

describe('resolveBranding', () => {
  it('keeps NANTA exactly as today when nothing is set', () => {
    const b = resolveBranding({ id: NANTA_ORG_ID, slug: 'nanta', name: 'NANTA', legal_name: 'NANTA TECH LIMITED', profile: null });
    expect(b.displayName).toBe(BRAND.companyName);
    expect(b.logoUrl).toBe(BRAND.logoWeb);
    expect(b.letterhead).toEqual(NANTA_LETTERHEAD);
    expect(b.poweredBy).toBe(POWERED_BY);
  });

  it('gives another org its own name and no logo by default, built from its profile', () => {
    const b = resolveBranding({ id: ACME, slug: 'acme', name: 'Acme', legal_name: 'Acme Systems Pvt Ltd', profile: { gstin: '24ABCDE1234F1Z5', address: 'Plot 4, GIDC\nAhmedabad' } });
    expect(b.displayName).toBe('Acme');
    expect(b.logoUrl).toBeNull();
    expect(b.letterhead.legalName).toBe('ACME SYSTEMS PVT LTD');
    expect(b.letterhead.addressLines).toEqual(['Plot 4', 'GIDC', 'Ahmedabad']);
    expect(b.letterhead.gstin).toBe('24ABCDE1234F1Z5');
  });

  it('uses stored branding and falls back per field', () => {
    const b = resolveBranding({
      id: ACME, slug: 'acme', name: 'Acme', legal_name: '',
      profile: { branding: { displayName: 'Acme Robotics', logoPath: 'orgs/x/uploads/branding/logo.png', primaryColor: '#123456', letterhead: { gstin: '' } } }
    });
    expect(b.displayName).toBe('Acme Robotics');
    expect(b.logoUrl).toBe(orgLogoUrl(ACME, 'orgs/x/uploads/branding/logo.png'));
    expect(b.primaryColor).toBe('#123456');
    expect(b.emailSenderName).toBe('Acme Robotics');
  });
});

// The sign-in and change-password pages name the organization themselves.
describe('with TENANT_SCOPING=enforce and no session', () => {
  it('reads a named organization, each under its own cache entry', async () => {
    vi.stubEnv('TENANT_SCOPING', 'enforce');
    try {
      expect((await getOrgBranding(NANTA_ORG_ID)).displayName).toBe(BRAND.companyName);
      expect((await getOrgBranding(ACME)).orgId).toBe(ACME);
      await expect(getCurrentOrgBranding()).rejects.toThrow(/Tenant scope missing/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('parseBrandingInput', () => {
  it('cleans and keeps the existing logo', () => {
    const out = parseBrandingInput({ displayName: '  Acme ', primaryColor: '#abcdef', letterhead: { addressLines: 'Line 1\n\nLine 2', gstin: '24abcde1234f1z5' } }, 'logo.png');
    expect(out.displayName).toBe('Acme');
    expect(out.letterhead?.addressLines).toEqual(['Line 1', 'Line 2']);
    expect(out.letterhead?.gstin).toBe('24ABCDE1234F1Z5');
    expect(out.logoPath).toBe('logo.png');
  });

  it('rejects a bad colour or GSTIN', () => {
    expect(() => parseBrandingInput({ primaryColor: 'red' })).toThrow(BrandingInputError);
    expect(() => parseBrandingInput({ letterhead: { gstin: '123' } })).toThrow(BrandingInputError);
  });
});
