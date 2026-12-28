// Rendered per request: the branding is the signed-in organization's. Prerendered
// at build time there is no session, so every organization got NANTA's card
// (and the build failed under TENANT_SCOPING=enforce).
export const dynamic = 'force-dynamic';

import ChangePasswordClient from './ChangePasswordClient';
import { getCurrentOrgBranding, getOrgBranding } from '@/lib/orgBranding';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import type { OrgBranding } from '@/lib/orgBrandingShared';

// A server wrapper only so the card can show the signed-in organization's
// logo (from the session) without a request of its own; the form itself is
// ./ChangePasswordClient. A lookup failure shows NANTA's card, as before.
async function pageBranding(): Promise<OrgBranding> {
  try {
    return await getCurrentOrgBranding();
  } catch {
    return getOrgBranding(NANTA_ORG_ID);
  }
}

export default async function ChangePasswordPage() {
  return <ChangePasswordClient branding={await pageBranding()} />;
}
