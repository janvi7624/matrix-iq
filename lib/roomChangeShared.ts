import type { RoomItemInput } from './assetRooms';

// Office change requests — types and labels shared by the store, routes and UI (no DB access).

export type RoomChangeKind = 'room_rename' | 'room_delete' | 'item_update' | 'item_delete';
export type RoomChangeStatus = 'pending' | 'approved' | 'rejected';

export interface RoomChangeRequest {
  id: string;
  kind: RoomChangeKind;
  room_id: string;
  item_id: string | null;
  payload: { name?: string; item?: RoomItemInput };
  summary: string;
  status: RoomChangeStatus;
  requested_by: string | null;
  requested_by_name: string;
  decided_by_name: string;
  decided_at: string | null;
  decision_remark: string;
  created_at: string;
}

export const ROOM_CHANGE_LABEL: Record<RoomChangeKind, string> = {
  room_rename: 'Rename room',
  room_delete: 'Delete room',
  item_update: 'Edit item',
  item_delete: 'Delete item'
};
