import { BRAND } from '../branding';
import { orgLogoUrl } from '../orgBrandingShared';
import { NANTA_ORG_ID } from '../tenant/organizations';

/**
 * The square logo shown for an organization in the Platform panel: its
 * uploaded logo, NANTA's company logo (not the MatrixIQ mark), or null (initials are shown instead).
 */
export function platformOrgLogoUrl(org: { id: string; profile?: unknown }): string | null {
  const logoPath = (org.profile as { branding?: { logoPath?: string } } | null)?.branding?.logoPath;
  if (logoPath) return orgLogoUrl(org.id, logoPath);
  return org.id === NANTA_ORG_ID ? BRAND.companyDocLogo : null;
}
