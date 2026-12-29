import type { Transaction } from 'sequelize';
import { sequelize } from './db';
import { AssetConflictError, exec, guarded, select } from './assetStore';
import { MAX_ROOM_QUANTITY, roomItemName, roomKindLabel, type AssetRoom, type RoomAssetRecord, type RoomAssets, type RoomItemInput } from './assetRooms';

// HR → Asset Management → Office — database access (tables from migration
// 20270108100000-office-room-assets.js). Same isolation rule as
// lib/assetStore.ts: every statement filters or stamps organization_id from
// `org`, which routes take from the session.

const ITEM_SELECT = `SELECT i.id, i.room_id, r.name AS room_name, i.item_type, i.item_kind, i.other_name, i.quantity,
    COALESCE(c.name, c.username, '') AS created_by_name, i.created_at, i.updated_at
  FROM room_assets i
  JOIN asset_rooms r ON r.id = i.room_id AND r.organization_id = i.organization_id
  LEFT JOIN users c ON c.id = i.created_by`;

export async function listRoomAssets(org: string): Promise<RoomAssets> {
  return guarded(async () => {
    const [rooms, items] = await Promise.all([
      select<AssetRoom>('SELECT id, name FROM asset_rooms WHERE organization_id = :org AND deleted_at IS NULL ORDER BY lower(name)', { org }),
      select<RoomAssetRecord>(
        `${ITEM_SELECT} WHERE i.organization_id = :org AND i.deleted_at IS NULL AND r.deleted_at IS NULL
          ORDER BY lower(r.name), i.item_type = 'other', i.item_type, i.item_kind, lower(i.other_name)`,
        { org }
      )
    ]);
    return { rooms, items };
  });
}

export async function findRoomAsset(org: string, id: string): Promise<RoomAssetRecord | null> {
  return guarded(async () => (await select<RoomAssetRecord>(`${ITEM_SELECT} WHERE i.organization_id = :org AND i.id = :id AND i.deleted_at IS NULL`, { org, id }))[0] ?? null);
}

/** The room, locked: adding an item and deleting the room wait for each other. */
async function lockRoom(org: string, id: string, transaction: Transaction): Promise<AssetRoom | null> {
  const [room] = await select<AssetRoom>('SELECT id, name FROM asset_rooms WHERE organization_id = :org AND id = :id AND deleted_at IS NULL FOR UPDATE', { org, id }, transaction);
  return room ?? null;
}

async function refuseTakenName(org: string, name: string, exceptId: string | null): Promise<void> {
  const [taken] = await select<AssetRoom>(
    `SELECT id, name FROM asset_rooms WHERE organization_id = :org AND lower(name) = lower(:name) AND deleted_at IS NULL AND id IS DISTINCT FROM CAST(:exceptId AS uuid)`,
    { org, name, exceptId }
  );
  if (taken) throw new AssetConflictError(`There is already a room called "${taken.name}".`);
}

export async function createRoom(org: string, name: string, by: string): Promise<AssetRoom> {
  return guarded(async () => {
    await refuseTakenName(org, name, null);
    const [room] = await select<AssetRoom>('INSERT INTO asset_rooms (organization_id, name, created_by, updated_by) VALUES (:org, :name, :by, :by) RETURNING id, name', { org, name, by });
    return room;
  });
}

export async function renameRoom(org: string, id: string, name: string, by: string): Promise<AssetRoom | null> {
  return guarded(async () => {
    await refuseTakenName(org, name, id);
    const [room] = await select<AssetRoom>(
      'UPDATE asset_rooms SET name = :name, updated_by = :by, updated_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id, name',
      { org, id, name, by }
    );
    return room ?? null;
  });
}

/** Items assigned to a room right now. */
export async function countRoomItems(org: string, id: string): Promise<number> {
  return guarded(async () => (await select<{ n: number }>('SELECT count(*)::int AS n FROM room_assets WHERE organization_id = :org AND room_id = :id AND deleted_at IS NULL', { org, id }))[0]?.n ?? 0);
}

/**
 * Soft delete. Refused while anything is still assigned to the room, unless
 * `withItems` — an approved delete — which removes the items with it.
 */
export async function deleteRoom(org: string, id: string, by: string, withItems = false): Promise<AssetRoom | null> {
  return guarded(() =>
    sequelize.transaction(async (transaction) => {
      const room = await lockRoom(org, id, transaction);
      if (!room) return null;
      const [{ n }] = await select<{ n: number }>('SELECT count(*)::int AS n FROM room_assets WHERE organization_id = :org AND room_id = :id AND deleted_at IS NULL', { org, id }, transaction);
      if (n && withItems) {
        await exec('UPDATE room_assets SET deleted_at = now(), updated_by = :by, updated_at = now() WHERE organization_id = :org AND room_id = :id AND deleted_at IS NULL', { org, id, by }, transaction);
      } else if (n) throw new AssetConflictError(`"${room.name}" still has ${n} item${n === 1 ? '' : 's'}. Remove ${n === 1 ? 'it' : 'them'} first.`);
      await exec('UPDATE asset_rooms SET deleted_at = now(), updated_by = :by, updated_at = now() WHERE organization_id = :org AND id = :id', { org, id, by }, transaction);
      return room;
    })
  );
}

const SAME_ITEM = 'item_type = :itemType AND item_kind = :itemKind AND lower(other_name) = lower(:otherName)';

/** Put items in a room. An item the room already has gets the new count added to it. */
export async function assignRoomItems(org: string, roomId: string, items: RoomItemInput[], by: string): Promise<{ room: AssetRoom; ids: string[] }> {
  return guarded(() =>
    sequelize.transaction(async (transaction) => {
      const room = await lockRoom(org, roomId, transaction);
      if (!room) throw new AssetConflictError('That room no longer exists — pick another.');
      const ids: string[] = [];
      for (const item of items) {
        const values = { org, roomId, by, ...item };
        const [existing] = await select<{ id: string; quantity: number }>(
          `SELECT id, quantity FROM room_assets WHERE organization_id = :org AND room_id = :roomId AND deleted_at IS NULL AND ${SAME_ITEM} FOR UPDATE`,
          values,
          transaction
        );
        if (existing) {
          const quantity = existing.quantity + item.quantity;
          if (quantity > MAX_ROOM_QUANTITY) {
            const name = [roomKindLabel(item.itemType, item.itemKind), roomItemName({ item_type: item.itemType, other_name: item.otherName })].filter(Boolean).join(' ');
            throw new AssetConflictError(`${room.name} already has ${existing.quantity} × ${name}. The total can be at most ${MAX_ROOM_QUANTITY}.`);
          }
          await exec('UPDATE room_assets SET quantity = :quantity, updated_by = :by, updated_at = now() WHERE organization_id = :org AND id = :id', { org, id: existing.id, quantity, by }, transaction);
          ids.push(existing.id);
          continue;
        }
        const [row] = await select<{ id: string }>(
          `INSERT INTO room_assets (organization_id, room_id, item_type, item_kind, other_name, quantity, created_by, updated_by)
           VALUES (:org, :roomId, :itemType, :itemKind, :otherName, :quantity, :by, :by) RETURNING id`,
          values,
          transaction
        );
        ids.push(row.id);
      }
      return { room, ids };
    })
  );
}

/** Correct an item: what it is, or how many. */
export async function updateRoomAsset(org: string, id: string, item: RoomItemInput, by: string): Promise<boolean> {
  return guarded(async () => {
    const [twin] = await select(
      `SELECT 1 FROM room_assets WHERE organization_id = :org AND id <> :id AND deleted_at IS NULL AND ${SAME_ITEM}
          AND room_id = (SELECT room_id FROM room_assets WHERE organization_id = :org AND id = :id)`,
      { org, id, ...item }
    );
    if (twin) throw new AssetConflictError('This room already has that item — change the count on its own line instead.');
    const rows = await select(
      `UPDATE room_assets SET item_type = :itemType, item_kind = :itemKind, other_name = :otherName, quantity = :quantity, updated_by = :by, updated_at = now()
        WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`,
      { org, id, by, ...item }
    );
    return rows.length > 0;
  });
}

export async function deleteRoomAsset(org: string, id: string, by: string): Promise<boolean> {
  return guarded(
    async () => (await select('UPDATE room_assets SET deleted_at = now(), updated_by = :by, updated_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id', { org, id, by })).length > 0
  );
}
