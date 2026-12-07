import type { OrgBranding } from './orgBrandingShared';

// The branding of the organization the current request or job belongs to
// (lib/orgBranding.ts getCurrentOrgBranding), for emails and server-built
// documents.
//
// Never throws: an email or export must still go out (with NANTA's
// long-standing look) if the organization cannot be resolved. lib/orgBranding
// is imported lazily so that modules which merely import a sender (and their
// unit tests) do not load the database layer at import time.
export async function safeCurrentOrgBranding(): Promise<OrgBranding | undefined> {
  try {
    const { getCurrentOrgBranding } = await import('./orgBranding');
    return await getCurrentOrgBranding();
  } catch {
    return undefined;
  }
}
