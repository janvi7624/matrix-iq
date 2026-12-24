import { createSessionToken, type SessionPayload } from './auth';
import { findUserStatusById } from './userStore';
import { resolveIsPrivileged } from './permissions';
import { isConfiguredPartnerCreator } from './partnerAccess';
import { isUserADepartmentManager } from './departmentStore';
import type { UserRecord } from './types';
import { NANTA_ORG_ID } from './tenant/organizations';

/**
 * A fresh session token for a user who is already signed in, after their
 * password state changed (changed it, or skipped the forced change). Carries
 * every claim the original did — partnerId included, or a partner would be
 * handed an internal-shaped session — with mustChangePassword cleared.
 */
export async function reissueSessionToken(user: UserRecord, session: SessionPayload, sessionEpochMs?: number): Promise<string> {
  const [isPrivileged, status, partnerCreator, departmentHead] = await Promise.all([
    resolveIsPrivileged(user.role),
    findUserStatusById(user.id, session.orgId || NANTA_ORG_ID),
    isConfiguredPartnerCreator(user.id),
    isUserADepartmentManager(user.username)
  ]);
  return createSessionToken({
    id: user.id,
    username: user.username,
    role: user.role,
    mustChangePassword: false,
    isPrivileged,
    partnerCreator,
    departmentHead,
    partnerId: status?.partnerId,
    organizationId: status?.organizationId,
    organizationSlug: session.orgSlug,
    sessionEpoch: sessionEpochMs ?? status?.sessionEpoch ?? Date.now()
  });
}
