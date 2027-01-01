import { NANTA_ORG_ID } from './tenant/organizations';

// Who holds the top rights inside an organization: deleting records, and its
// MatrixIQ subscription and infrastructure.
//
// Super Admin is the platform's word. No organization can create one; NANTA
// keeps a single account from before that rule, and there Admin stays below
// it. Every other organization's Admin is its top role.
//
// Client- and proxy-safe: no database import.

export function isTopRole(role: string | null | undefined, orgId: string | null | undefined): boolean {
  if (role === 'superadmin') return true;
  // No organization on the token means NANTA (lib/auth.ts SessionPayload.orgId).
  return role === 'admin' && !!orgId && orgId !== NANTA_ORG_ID;
}

/** The same question for a resolved viewer (lib/viewerContext.ts). */
export function isTopAdmin(viewer: { role: string; isTopAdmin?: boolean }): boolean {
  return viewer.role === 'superadmin' || viewer.isTopAdmin === true;
}

export const SUPERADMIN_NOT_ASSIGNABLE = 'Super Admin accounts can no longer be created. Choose Admin instead.';
