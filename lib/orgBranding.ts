import { sequelize } from './db';
import { BRAND } from './branding';
import { cached, invalidateCache } from './memoCache';
import { getTenantContext, runAsOrg, runUnscoped } from './tenant/context';
import { requestOrgId } from './tenant/requestOrg';
import { missingOrgFallback } from './tenant/configOrg';
import { NANTA_ORG_ID } from './tenant/organizations';
import {
  DEFAULT_PRIMARY_COLOR,
  POWERED_BY,
  isHexColor,
  orgLogoUrl,
  type OrgBranding,
  type OrgBrandingInput,
  type OrgLetterhead
} from './orgBrandingShared';

// Resolves an organization's branding (lib/orgBrandingShared.ts) from
// organizations.profile.branding, falling back field by field:
//   NANTA  -> today's hard-coded NANTA values (lib/branding.ts + the letterhead
//             the PDFs have always printed), so NANTA looks exactly as before;
//   others -> their organization name, no logo (name shown as text).
// Server only.

export const NANTA_LETTERHEAD: OrgLetterhead = {
  legalName: BRAND.companyLegalName,
  addressLines: ['Floor No. 2nd Floor', 'F Block, Office No-205-206-207', 'Shivalik Sharda Harmony', 'IIM Road, Ahmedabad'],
  gstin: '24AAICN9633K1Z1',
  pan: '',
  stateName: 'Gujarat, Code : 24',
  phone: '',
  email: '',
  website: ''
};

interface OrgRow {
  id: string;
  slug: string;
  name: string;
  legal_name: string;
  profile: { branding?: OrgBrandingInput; address?: string; gstin?: string; contactEmail?: string; contactPhone?: string } | null;
}

/** Pure: the resolved branding for one organization row. Exported for tests. */
export function resolveBranding(row: OrgRow): OrgBranding {
  const isNanta = row.id === NANTA_ORG_ID;
  const b = row.profile?.branding ?? {};
  const lh = b.letterhead ?? {};
  const base: OrgLetterhead = isNanta
    ? NANTA_LETTERHEAD
    : {
        legalName: (row.legal_name || row.name).toUpperCase(),
        addressLines: (row.profile?.address || '').split(/\r?\n|,\s*/).map((l) => l.trim()).filter(Boolean).slice(0, 5),
        gstin: row.profile?.gstin || '',
        pan: '',
        stateName: '',
        phone: row.profile?.contactPhone || '',
        email: row.profile?.contactEmail || '',
        website: ''
      };
  const letterhead: OrgLetterhead = {
    legalName: lh.legalName?.trim() || base.legalName,
    addressLines: lh.addressLines?.filter((l) => l.trim()).length ? lh.addressLines.map((l) => l.trim()).filter(Boolean) : base.addressLines,
    gstin: lh.gstin?.trim() || base.gstin,
    pan: lh.pan?.trim() || base.pan,
    stateName: lh.stateName?.trim() || base.stateName,
    phone: lh.phone?.trim() || base.phone,
    email: lh.email?.trim() || base.email,
    website: lh.website?.trim() || base.website
  };
  const displayName = b.displayName?.trim() || (isNanta ? BRAND.companyName : row.name);
  return {
    orgId: row.id,
    slug: row.slug,
    displayName,
    // NANTA is the product's own tenant: its screens (login, header,
    // change-password) always carry the MatrixIQ product logo, and its
    // documents keep the standard NANTA logo (lib/documentBranding.ts maps
    // BRAND.logoWeb to BRAND.companyDocLogo). An upload on NANTA is ignored.
    logoUrl: isNanta ? BRAND.logoWeb : b.logoPath ? orgLogoUrl(row.id, b.logoPath) : null,
    primaryColor: b.primaryColor && isHexColor(b.primaryColor) ? b.primaryColor : DEFAULT_PRIMARY_COLOR,
    emailSenderName: b.emailSenderName?.trim() || displayName,
    letterhead,
    poweredBy: POWERED_BY
  };
}

const NANTA_FALLBACK_ROW: OrgRow = { id: NANTA_ORG_ID, slug: 'nanta', name: 'NANTA', legal_name: BRAND.companyLegalName, profile: null };

async function loadRow(orgId: string): Promise<OrgRow | null> {
  try {
    const rows = (await runUnscoped(() =>
      sequelize.query('SELECT id, slug, name, legal_name, profile FROM organizations WHERE id = :orgId', { replacements: { orgId }, type: 'SELECT' })
    )) as OrgRow[];
    return rows[0] ?? null;
  } catch {
    // Before the tenancy migration there is no organizations table: NANTA.
    return null;
  }
}

const CACHE_KEY = (orgId: string) => `org-branding:${orgId}`;

/**
 * Branding of a given organization (cached 60s). The organization is named by
 * the caller, so the cache is read as that one: the sign-in page has no
 * session, and under TENANT_SCOPING=enforce a cache read without an
 * organization throws.
 */
export async function getOrgBranding(orgId: string): Promise<OrgBranding> {
  return runAsOrg(orgId, () =>
    cached(CACHE_KEY(orgId), 60_000, async () => {
      const row = (await loadRow(orgId)) ?? (orgId === NANTA_ORG_ID ? NANTA_FALLBACK_ROW : { ...NANTA_FALLBACK_ROW, id: orgId, name: 'Organization', legal_name: '' });
      return resolveBranding(row);
    })
  );
}

/** Branding of the organization this request / job belongs to. */
export async function getCurrentOrgBranding(): Promise<OrgBranding> {
  const ctx = getTenantContext();
  const orgId = (!ctx?.unscoped && ctx?.orgId) || (await requestOrgId()) || missingOrgFallback('branding');
  return getOrgBranding(orgId);
}

export function invalidateOrgBranding(orgId: string): void {
  invalidateCache(CACHE_KEY(orgId));
}
