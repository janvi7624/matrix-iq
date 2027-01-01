import { describe, expect, it } from 'vitest';
import { renderEmailShell, withEmailBranding, emailLogoUrl, currentEmailBranding } from '../../lib/email/templates/layout';
import { renderCelebrationEmail } from '../../lib/email/templates/celebration';
import { renderFestivalClientEmail } from '../../lib/email/templates/festivalClient';
import { BRAND } from '../../lib/branding';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import { POWERED_BY, type OrgBranding } from '../../lib/orgBrandingShared';

const letterhead = { legalName: '', addressLines: [], gstin: '', pan: '', stateName: '', phone: '', email: '', website: '' };
const nanta: OrgBranding = {
  orgId: NANTA_ORG_ID,
  slug: 'nanta',
  displayName: 'NANTA',
  logoUrl: BRAND.logoWeb,
  primaryColor: '#dc2626',
  emailSenderName: 'NANTA',
  letterhead: { ...letterhead, legalName: BRAND.companyLegalName },
  poweredBy: POWERED_BY
};
const acme: OrgBranding = {
  ...nanta,
  orgId: '11111111-1111-4111-8111-111111111111',
  slug: 'acme',
  displayName: 'Acme',
  logoUrl: '/api/public/org-logo/11111111-1111-4111-8111-111111111111?v=abc',
  emailSenderName: 'Acme',
  letterhead: { ...letterhead, legalName: 'ACME SYSTEMS PVT LTD' }
};

describe('renderEmailShell — organization branding', () => {
  it('NANTA (or no organization) reads exactly as before, plus Powered by', () => {
    const plain = renderEmailShell('S', '<p>x</p>');
    const asNanta = renderEmailShell('S', '<p>x</p>', undefined, undefined, nanta);
    expect(asNanta).toBe(plain);
    expect(plain).toContain(`${BRAND.appName} Team</strong> &middot; ${BRAND.companyLegalName}`);
    expect(plain).not.toContain('<img');
    expect(plain).toContain(POWERED_BY);
  });

  it('another organization gets its own name, legal name and logo', () => {
    const prev = process.env.APP_URL;
    process.env.APP_URL = 'https://app.example.com';
    try {
      const html = renderEmailShell('S', '<p>x</p>', undefined, undefined, acme);
      expect(html).toContain('Acme Team</strong> &middot; ACME SYSTEMS PVT LTD');
      expect(html).toContain('src="https://app.example.com/api/public/org-logo/');
      expect(html).not.toContain(BRAND.companyLegalName);
      expect(html).toContain(POWERED_BY);
    } finally {
      process.env.APP_URL = prev;
    }
  });

  it('withEmailBranding applies to templates rendered inside it, and only there', () => {
    const inside = withEmailBranding(acme, () => renderCelebrationEmail({ name: 'Ravi', celebrantName: 'Ravi', type: 'birthday', audience: 'personal' }));
    expect(inside.text).toContain('Everyone at Acme');
    expect(currentEmailBranding()).toBeUndefined();
    const outside = renderCelebrationEmail({ name: 'Ravi', celebrantName: 'Ravi', type: 'birthday', audience: 'personal' });
    expect(outside.text).toContain(`Everyone at ${BRAND.companyName}`);
  });

  it('logo URLs: NANTA PNG, the org’s upload, nothing without one', () => {
    expect(emailLogoUrl('https://x.test/login', nanta)).toBe('https://x.test/matrixiq-logo-email.png');
    expect(emailLogoUrl('https://x.test/login', undefined)).toBe('https://x.test/matrixiq-logo-email.png');
    expect(emailLogoUrl('https://x.test', acme)).toBe(`https://x.test${acme.logoUrl}`);
    expect(emailLogoUrl('https://x.test', { ...acme, logoUrl: null })).toBe('');
    expect(emailLogoUrl('', nanta)).toBe('');
  });

  it('the client festival mail names the sending organization', () => {
    const mail = withEmailBranding(acme, () =>
      renderFestivalClientEmail({ recipientName: '', company: '', festivalName: 'Diwali', headline: 'Happy Diwali', message: 'Hi', bannerUrl: '', logoUrl: '', unsubscribeUrl: '', websiteUrl: '' })
    );
    expect(mail.subject).toContain('Acme');
    expect(mail.html).toContain('ACME SYSTEMS PVT LTD');
    expect(mail.html).not.toContain(BRAND.companyLegalName);
    expect(mail.html).toContain(POWERED_BY);
  });
});
