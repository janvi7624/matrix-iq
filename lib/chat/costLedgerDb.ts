import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import { orgWriteLock } from '../infrastructure/writeLocks';
import type { CostLedger } from '../ai/chat/cost';

// Postgres implementation of the chat daily cost cap (design §0.6).
//
//   reserve(): INSERT the (org, day, mode) row with ON CONFLICT DO NOTHING,
//              then ONE conditional UPDATE that adds the amount only if
//              spent + reserved + amount <= cap. Two parallel requests cannot
//              both pass a cap only one fits under: the UPDATE row lock
//              serialises them and the second re-evaluates the condition.
//   settle():  ONE transaction, effective once: the reservation is marked
//              settled only WHERE settled_at IS NULL; if that touched no row
//              (already settled), nothing else changes.
//
// The key passed to reserve() is `${day}:${mode}`; the organisation always
// comes from the server-side tenant context (sqlOrgId), never from a caller.

// The write guard loads its lock set on the first write of a process, on a
// second connection. Inside a transaction, a burst of first requests would
// each hold a connection and wait for one more: pool deadlock. So load it
// (cached afterwards) before opening the transaction.
const warmWriteGuard = orgWriteLock;

type Mode = 'public' | 'user';

function parseKey(key: string): { day: string; mode: Mode } {
  const [day, mode] = key.split(':');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (mode !== 'public' && mode !== 'user')) throw new Error('invalid ledger key');
  return { day, mode };
}

export class DbCostLedger implements CostLedger {
  async reserve(key: string, amountUsd: number, capUsd: number): Promise<string | null> {
    const { day, mode } = parseKey(key);
    if (!(amountUsd >= 0) || !(capUsd >= 0)) return null;
    const orgId = await sqlOrgId('chat cost reserve');
    await warmWriteGuard(orgId);
    return sequelize.transaction(async (transaction: Transaction) => {
      await sequelize.query(
        `INSERT INTO chat_usage_daily (organization_id, day, mode) VALUES (:orgId, :day, :mode)
         ON CONFLICT (organization_id, day, mode) DO NOTHING`,
        { replacements: { orgId, day, mode }, transaction }
      );
      const updated = (await sequelize.query(
        `UPDATE chat_usage_daily SET reserved_usd = reserved_usd + :amount
          WHERE organization_id = :orgId AND day = :day AND mode = :mode
            AND spent_usd + reserved_usd + :amount <= :cap
          RETURNING day`,
        { replacements: { orgId, day, mode, amount: amountUsd, cap: capUsd }, type: QueryTypes.SELECT, transaction }
      )) as unknown[];
      if (!updated.length) {
        await sequelize.query(
          `UPDATE chat_usage_daily SET refusals = refusals + 1 WHERE organization_id = :orgId AND day = :day AND mode = :mode`,
          { replacements: { orgId, day, mode }, transaction }
        );
        return null;
      }
      const rows = (await sequelize.query(
        `INSERT INTO chat_cost_reservations (organization_id, day, mode, amount_usd) VALUES (:orgId, :day, :mode, :amount) RETURNING id`,
        { replacements: { orgId, day, mode, amount: amountUsd }, type: QueryTypes.SELECT, transaction }
      )) as { id: string }[];
      return rows[0].id;
    });
  }

  async settle(reservationId: string, actualUsd: number): Promise<void> {
    const orgId = await sqlOrgId('chat cost settle');
    await warmWriteGuard(orgId);
    await sequelize.transaction(async (transaction: Transaction) => {
      const rows = (await sequelize.query(
        `UPDATE chat_cost_reservations SET settled_at = now()
          WHERE organization_id = :orgId AND id = :id AND settled_at IS NULL
          RETURNING day, mode, amount_usd`,
        { replacements: { orgId, id: reservationId }, type: QueryTypes.SELECT, transaction }
      )) as { day: string; mode: Mode; amount_usd: string }[];
      if (!rows.length) return; // already settled: once only
      const r = rows[0];
      await sequelize.query(
        `UPDATE chat_usage_daily
            SET reserved_usd = GREATEST(reserved_usd - :reserved, 0),
                spent_usd = spent_usd + :actual,
                messages = messages + 1
          WHERE organization_id = :orgId AND day = :day AND mode = :mode`,
        { replacements: { orgId, day: r.day, mode: r.mode, reserved: Number(r.amount_usd), actual: Math.max(actualUsd, 0) }, transaction }
      );
    });
  }
}

/**
 * Cleanup (cron, per organisation): settle reservations left open by a crash
 * at their full amount (conservative), then delete settled reservations
 * older than 7 days. Returns [settledStale, deleted].
 */
export async function cleanupReservations(): Promise<[number, number]> {
  const orgId = await sqlOrgId('chat cost cleanup');
  const ledger = new DbCostLedger();
  const stale = (await sequelize.query(
    `SELECT id, amount_usd FROM chat_cost_reservations
      WHERE organization_id = :orgId AND settled_at IS NULL AND created_at < now() - interval '5 minutes'`,
    { replacements: { orgId }, type: QueryTypes.SELECT }
  )) as { id: string; amount_usd: string }[];
  for (const r of stale) await ledger.settle(r.id, Number(r.amount_usd));
  const deleted = (await sequelize.query(
    `DELETE FROM chat_cost_reservations
      WHERE organization_id = :orgId AND settled_at IS NOT NULL AND settled_at < now() - interval '7 days'
      RETURNING id`,
    { replacements: { orgId }, type: QueryTypes.SELECT }
  )) as unknown[];
  return [stale.length, deleted.length];
}
