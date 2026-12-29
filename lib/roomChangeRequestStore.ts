import { AssetConflictError, guarded, select } from './assetStore';
import { deleteRoom, deleteRoomAsset, renameRoom, updateRoomAsset } from './assetRoomStore';
import { ROOM_CHANGE_LABEL, type RoomChangeKind, type RoomChangeRequest } from './roomChangeShared';

// HR → Asset Management → Office: changes to saved rooms and items that wait
// for an admin or the HR manager (table from migration
// 20270110100000-room-change-requests.js). Same isolation rule as
// lib/assetRoomStore.ts: every statement filters or stamps organization_id.

export { ROOM_CHANGE_LABEL } from './roomChangeShared';
export type { RoomChangeKind, RoomChangeStatus, RoomChangeRequest } from './roomChangeShared';

const SELECT = `SELECT q.id, q.kind, q.room_id, q.item_id, q.payload, q.summary, q.status, q.requested_by,
    COALESCE(u.name, u.username, '') AS requested_by_name, COALESCE(d.name, d.username, '') AS decided_by_name,
    q.decided_at, q.decision_remark, q.created_at
  FROM room_change_requests q
  LEFT JOIN users u ON u.id = q.requested_by
  LEFT JOIN users d ON d.id = q.decided_by`;

/** Pending requests, plus the last 20 decided ones. */
export async function listRoomChangeRequests(org: string): Promise<RoomChangeRequest[]> {
  return guarded(async () => [
    ...(await select<RoomChangeRequest>(`${SELECT} WHERE q.organization_id = :org AND q.status = 'pending' ORDER BY q.created_at`, { org })),
    ...(await select<RoomChangeRequest>(`${SELECT} WHERE q.organization_id = :org AND q.status <> 'pending' ORDER BY q.decided_at DESC NULLS LAST LIMIT 20`, { org }))
  ]);
}

export async function createRoomChangeRequest(
  org: string,
  input: { kind: RoomChangeKind; roomId: string; itemId?: string | null; payload?: RoomChangeRequest['payload']; summary: string },
  by: string
): Promise<string> {
  return guarded(async () => {
    const target = input.itemId ?? input.roomId;
    const [open] = await select<{ kind: RoomChangeKind }>(
      `SELECT kind FROM room_change_requests WHERE organization_id = :org AND status = 'pending' AND COALESCE(item_id, room_id) = :target`,
      { org, target }
    );
    if (open) throw new AssetConflictError(`A "${ROOM_CHANGE_LABEL[open.kind]}" request for this is already waiting for approval.`);
    const [row] = await select<{ id: string }>(
      `INSERT INTO room_change_requests (organization_id, kind, room_id, item_id, payload, summary, requested_by)
       VALUES (:org, :kind, :roomId, :itemId, CAST(:payload AS jsonb), :summary, :by) RETURNING id`,
      { org, kind: input.kind, roomId: input.roomId, itemId: input.itemId ?? null, payload: JSON.stringify(input.payload ?? {}), summary: input.summary.slice(0, 400), by }
    );
    return row.id;
  });
}

/**
 * Approve (apply the change) or reject. The requester never decides their own
 * request — the route also checks that the decider is an admin / HR manager.
 */
export async function decideRoomChangeRequest(
  org: string,
  id: string,
  decision: 'approved' | 'rejected',
  remark: string,
  by: string
): Promise<RoomChangeRequest | null> {
  const [request] = await guarded(() => select<RoomChangeRequest>(`${SELECT} WHERE q.organization_id = :org AND q.id = :id`, { org, id }));
  if (!request) return null;
  if (request.status !== 'pending') throw new AssetConflictError('This request has already been decided.');
  if (request.requested_by === by) throw new AssetConflictError('You cannot approve your own request.');

  if (decision === 'approved') {
    let applied = true;
    if (request.kind === 'room_rename' && request.payload.name) applied = !!(await renameRoom(org, request.room_id, request.payload.name, by));
    else if (request.kind === 'room_delete') applied = !!(await deleteRoom(org, request.room_id, by, true));
    else if (request.kind === 'item_update' && request.item_id && request.payload.item) applied = await updateRoomAsset(org, request.item_id, request.payload.item, by);
    else if (request.kind === 'item_delete' && request.item_id) applied = await deleteRoomAsset(org, request.item_id, by);
    if (!applied) throw new AssetConflictError('The room or item no longer exists — reject this request instead.');
  }

  await guarded(() =>
    select(
      `UPDATE room_change_requests SET status = :decision, decided_by = :by, decided_at = now(), decision_remark = :remark, updated_at = now()
        WHERE organization_id = :org AND id = :id AND status = 'pending' RETURNING id`,
      { org, id, decision, remark: remark.slice(0, 500), by }
    )
  );
  return { ...request, status: decision };
}
