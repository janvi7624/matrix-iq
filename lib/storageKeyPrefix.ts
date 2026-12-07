// Client-safe twin of lib/fileStorage.ts's unprefixedStorageKey: new uploads
// are stored under "orgs/<orgId>/…" (multi-organization, see
// docs/platform-multi-tenancy-design.md §6), so a check on what KIND of
// upload a path is ("uploads/partner/<id>/…", "uploads/materials/…") must look
// past that prefix. Organization ownership itself is enforced by
// lib/fileStorage.ts when the file is read, not here.

const ORG_KEY_PREFIX = 'orgs/';

/** "orgs/<id>/uploads/x" -> "uploads/x"; anything else unchanged. */
export function stripOrgPrefix(pathname: string): string {
  if (!pathname.startsWith(ORG_KEY_PREFIX)) return pathname;
  const rest = pathname.slice(ORG_KEY_PREFIX.length);
  const slash = rest.indexOf('/');
  return slash === -1 ? '' : rest.slice(slash + 1);
}
