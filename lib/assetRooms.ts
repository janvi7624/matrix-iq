import { formatAssetDate, isUuidLike } from './assetShared';

// HR → Asset Management → Office: the rooms, what can stand in them, and the
// input rules. Pure — no db import — shared by the API routes, the screens and
// the unit tests. The database repeats the item list in its CHECKs
// (db/migrations/20270108100000-office-room-assets.js).

export const ROOM_ITEM_TYPES = ['table', 'chair', 'ac', 'rack', 'light', 'other'] as const;
export type RoomItemType = (typeof ROOM_ITEM_TYPES)[number];
export const ROOM_ITEM_LABEL: Record<RoomItemType, string> = { table: 'Table', chair: 'Chair', ac: 'AC', rack: 'Rack', light: 'Light', other: 'Other' };

const SEATING = [
  { value: 'executive', label: 'Executive' },
  { value: 'manager', label: 'Manager' }
];

/** The kinds an item comes in. An item that is not listed has none. */
export const ROOM_ITEM_KINDS: Partial<Record<RoomItemType, readonly { value: string; label: string }[]>> = {
  table: SEATING,
  chair: SEATING,
  ac: [
    { value: 'ceiling_cassette', label: 'Ceiling Cassette AC' },
    { value: 'inverter_normal', label: 'Inverter / Normal AC' }
  ]
};

export const MAX_ROOM_QUANTITY = 9999;
export const MAX_ROOM_NAME = 80;
export const MAX_OTHER_NAME = 120;

/** Rooms are office items, so a handler needs this asset department to manage them. */
export const ROOM_ASSET_DEPARTMENT = 'Admin';

export interface AssetRoom {
  id: string;
  name: string;
}

export interface RoomItemInput {
  itemType: RoomItemType;
  /** '' for an item without kinds. */
  itemKind: string;
  /** Only for 'other'. */
  otherName: string;
  quantity: number;
}

export interface RoomAssetRecord {
  id: string;
  room_id: string;
  room_name: string;
  item_type: RoomItemType;
  item_kind: string;
  other_name: string;
  quantity: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface RoomAssets {
  rooms: AssetRoom[];
  items: RoomAssetRecord[];
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export const roomKindLabel = (type: RoomItemType, kind: string): string => ROOM_ITEM_KINDS[type]?.find((k) => k.value === kind)?.label ?? '';

/** "Chair", or the name typed for an Other item. */
export const roomItemName = (r: Pick<RoomAssetRecord, 'item_type' | 'other_name'>): string => (r.item_type === 'other' ? r.other_name : ROOM_ITEM_LABEL[r.item_type]);

export const ROOM_REPORT_HEADERS = ['Sr. No.', 'Room', 'Item', 'Type', 'Count', 'Added By', 'Added On', 'Last Updated'] as const;

/** One line of the Office Assets report: the same cells on screen, in Excel and in the PDF. */
export function roomReportRow(r: RoomAssetRecord, index: number): (string | number)[] {
  return [
    index + 1,
    r.room_name,
    roomItemName(r),
    roomKindLabel(r.item_type, r.item_kind),
    r.quantity,
    r.created_by_name,
    formatAssetDate(r.created_at),
    formatAssetDate(r.updated_at)
  ];
}

/** Two entries for the same thing: they share one line in a room. */
export const roomItemKey = (type: string, kind: string, otherName: string): string => `${type}|${kind}|${otherName.trim().toLowerCase()}`;

export function validateRoomName(body: unknown): Result<string> {
  const raw = (body as { name?: unknown } | null)?.name;
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { ok: false, error: 'Enter the room name' };
  if (name.length > MAX_ROOM_NAME) return { ok: false, error: `The room name can be at most ${MAX_ROOM_NAME} characters` };
  return { ok: true, value: name };
}

export function validateRoomItem(body: unknown, label = 'Item'): Result<RoomItemInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const itemType = b.itemType as RoomItemType;
  if (!ROOM_ITEM_TYPES.includes(itemType)) return { ok: false, error: `${label}: choose the item` };

  const kinds = ROOM_ITEM_KINDS[itemType];
  const itemKind = kinds ? kinds.find((k) => k.value === b.itemKind)?.value : '';
  if (itemKind === undefined) return { ok: false, error: `${label}: choose the ${ROOM_ITEM_LABEL[itemType]} type` };

  const otherName = itemType === 'other' && typeof b.otherName === 'string' ? b.otherName.trim().replace(/\s+/g, ' ') : '';
  if (itemType === 'other' && !otherName) return { ok: false, error: `${label}: enter the item name` };
  if (otherName.length > MAX_OTHER_NAME) return { ok: false, error: `${label}: the name can be at most ${MAX_OTHER_NAME} characters` };

  const quantity = b.quantity;
  if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ROOM_QUANTITY) {
    return { ok: false, error: `${label}: the count must be a whole number from 1 to ${MAX_ROOM_QUANTITY}` };
  }
  return { ok: true, value: { itemType, itemKind, otherName, quantity } };
}

/** POST body for assigning one or more items to a room. */
export function validateRoomAssignInput(body: unknown): Result<{ roomId: string; items: RoomItemInput[] }> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isUuidLike(b.roomId)) return { ok: false, error: 'Choose a room' };
  if (!Array.isArray(b.items) || b.items.length === 0) return { ok: false, error: 'Add at least one item' };
  if (b.items.length > 50) return { ok: false, error: 'At most 50 items at a time' };
  const items: RoomItemInput[] = [];
  for (const [i, raw] of b.items.entries()) {
    const r = validateRoomItem(raw, b.items.length > 1 ? `Item ${i + 1}` : 'Item');
    if (!r.ok) return r;
    items.push(r.value);
  }
  return { ok: true, value: { roomId: b.roomId, items } };
}
