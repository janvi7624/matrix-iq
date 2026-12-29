import { controlPlaneSelect } from './infrastructure/controlPlane';
import { forgetUser, recall, remember } from './userOrgMemory';

// infrastructure_user_directory (db/migrations/20261229100000): which
// organization every user belongs to, in NANTA's database, whatever database
// the organization's own data is in. Sign-in and the per-request session
// check read it to know which database holds the user (lib/userStore.ts).
// Only id, organization and username are kept here — the user's record and
// password stay in the organization's own database.
//
// Written best-effort: a failed write is logged, never fails the user change
// that triggered it. The session check falls back to the signed session's
// organization and re-adds a missing entry the next time the user is seen, so
// the directory heals itself.

export interface UserDirectoryEntry {
  userId: string;
  orgId: string;
  username: string;
}

/** The organization a user belongs to, or null (not recorded yet, or the table isn't there yet). */
export async function findUserDirectoryEntry(userId: string): Promise<UserDirectoryEntry | null> {
  const known = recall<UserDirectoryEntry>(`directory:${userId}`);
  if (known) return known;
  try {
    const [row] = await controlPlaneSelect<{ user_id: string; organization_id: string; username: string }>(
      'SELECT user_id, organization_id, username FROM infrastructure_user_directory WHERE user_id = :userId',
      { userId }
    );
    const entry = row ? { userId: row.user_id, orgId: row.organization_id, username: row.username } : null;
    remember(`directory:${userId}`, entry);
    return entry;
  } catch (error) {
    console.warn('[user-directory] lookup failed; using the session organization instead:', (error as Error)?.message);
    return null;
  }
}

/** Adds or updates a user's entry (created, renamed, or first seen). */
export async function recordUserInDirectory(userId: string, orgId: string, username: string): Promise<void> {
  forgetUser(userId);
  try {
    await controlPlaneSelect(
      `INSERT INTO infrastructure_user_directory (user_id, organization_id, username)
       VALUES (:userId, :orgId, :username)
       ON CONFLICT (user_id) DO UPDATE SET organization_id = EXCLUDED.organization_id, username = EXCLUDED.username, updated_at = NOW()
       RETURNING user_id`,
      { userId, orgId, username }
    );
  } catch (error) {
    console.warn(`[user-directory] could not record user ${userId}:`, (error as Error)?.message);
  }
}

/** Removes a deleted user's entry. */
export async function removeUserFromDirectory(userId: string): Promise<void> {
  forgetUser(userId);
  try {
    await controlPlaneSelect('DELETE FROM infrastructure_user_directory WHERE user_id = :userId RETURNING user_id', { userId });
  } catch (error) {
    console.warn(`[user-directory] could not remove user ${userId}:`, (error as Error)?.message);
  }
}
