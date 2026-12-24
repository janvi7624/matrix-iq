import type { NextRequest } from 'next/server';
import type { SessionPayload } from './auth';
import { checkPathEntitlement, entitlementMode } from './entitlements';
import { userOrganizationId } from './tenant/requestOrg';
import { tenantScopingMode } from './tenant/context';
import { NANTA_ORG_ID } from './tenant/organizations';

// The live module-entitlement check for an authenticated API request
// (registered from lib/db.ts into lib/auth.ts getSessionFromRequest). The
// path decides the module (Module Master route prefixes); core paths pass.
// Returning false makes the request count as signed out (the route answers
// 401) — only in enforce mode; observe mode logs and lets it through.

async function sessionOrgId(session: SessionPayload): Promise<string | null> {
  // The user's row decides, as in lib/tenant/requestOrg.ts — never the token alone.
  const fromUser = await userOrganizationId(session.sub, session.orgId);
  if (fromUser) return fromUser;
  if (tenantScopingMode() === 'off') return NANTA_ORG_ID;
  return null;
}

export async function entitlementRequestGate(request: NextRequest, session: SessionPayload): Promise<boolean> {
  if (entitlementMode() === 'off') return true;
  const path = request.nextUrl?.pathname;
  if (!path) return true;
  const decision = await checkPathEntitlement(await sessionOrgId(session), path);
  if (!decision.allowed) console.warn(`[entitlements] denied ${path} (module "${decision.moduleKey}") for user ${session.sub}.`);
  return decision.allowed;
}
