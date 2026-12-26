import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import { cleanupReservations } from './costLedgerDb';

const BATCH = 500;

/** Hard-deletes the current organization's chats past their expiry date. Messages and feedback go with them (ON DELETE CASCADE). */
export async function deleteExpiredConversations(): Promise<number> {
  const orgId = await sqlOrgId('chat expiry cleanup');
  let total = 0;
  for (;;) {
    const deleted = (await sequelize.query(
      `DELETE FROM chat_conversations
        WHERE organization_id = :orgId AND expires_at < now()
          AND id IN (SELECT id FROM chat_conversations WHERE organization_id = :orgId AND expires_at < now() ORDER BY expires_at LIMIT :batch)
        RETURNING id`,
      { replacements: { orgId, batch: BATCH }, type: QueryTypes.SELECT }
    )) as unknown[];
    total += deleted.length;
    if (deleted.length < BATCH) return total;
  }
}

/** The daily chat cleanup for one organization. One half failing does not stop the other. Counts only. */
export async function runChatCleanup(): Promise<{ expiredChats: number; settledReservations: number; deletedReservations: number }> {
  const [chats, reservations] = await Promise.allSettled([deleteExpiredConversations(), cleanupReservations()]);
  if (chats.status === 'rejected') throw chats.reason;
  if (reservations.status === 'rejected') throw reservations.reason;
  return { expiredChats: chats.value, settledReservations: reservations.value[0], deletedReservations: reservations.value[1] };
}
