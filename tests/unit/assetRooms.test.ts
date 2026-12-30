import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOM_ITEM_KINDS, ROOM_ITEM_TYPES, ROOM_REPORT_HEADERS, roomItemKey, roomItemName, roomReportRow, validateRoomAssignInput, validateRoomItem, validateRoomName } from '../../lib/assetRooms';

const ROOM = '11111111-1111-4111-8111-111111111111';
const chair = (patch: Record<string, unknown> = {}) => ({ itemType: 'chair', itemKind: 'executive', quantity: 4, ...patch });

describe('validateRoomName', () => {
  it('needs a name, tidied and not too long', () => {
    expect(validateRoomName({ name: '  Conference   Room ' })).toEqual({ ok: true, value: 'Conference Room' });
    expect(validateRoomName({ name: '   ' }).ok).toBe(false);
    expect(validateRoomName(null).ok).toBe(false);
    expect(validateRoomName({ name: 'x'.repeat(81) }).ok).toBe(false);
  });
});

describe('validateRoomItem', () => {
  it('asks Table, Chair and AC for their type', () => {
    for (const itemType of ['table', 'chair', 'ac'] as const) {
      expect(validateRoomItem({ itemType, quantity: 1 }).ok, itemType).toBe(false);
      for (const { value } of ROOM_ITEM_KINDS[itemType]!) expect(validateRoomItem({ itemType, itemKind: value, quantity: 1 }).ok, `${itemType} ${value}`).toBe(true);
    }
    expect(validateRoomItem({ itemType: 'ac', itemKind: 'executive', quantity: 1 })).toEqual({ ok: false, error: 'Item: choose the AC type' });
  });

  it('takes Rack and Light with a count only, dropping anything else sent', () => {
    expect(validateRoomItem({ itemType: 'rack', itemKind: 'executive', otherName: 'x', quantity: 2 })).toEqual({ ok: true, value: { itemType: 'rack', itemKind: '', otherName: '', quantity: 2 } });
    expect(validateRoomItem({ itemType: 'light', quantity: 12 }).ok).toBe(true);
  });

  it('needs a name for Other', () => {
    expect(validateRoomItem({ itemType: 'other', quantity: 1 })).toEqual({ ok: false, error: 'Item: enter the item name' });
    expect(validateRoomItem({ itemType: 'other', otherName: ' White  board ', quantity: 1 })).toMatchObject({ ok: true, value: { otherName: 'White board' } });
  });

  it('takes whole counts from 1 to 9999 only', () => {
    for (const quantity of [0, -1, 1.5, 10000, NaN, '4', undefined]) expect(validateRoomItem(chair({ quantity })).ok, String(quantity)).toBe(false);
    expect(validateRoomItem(chair({ quantity: 9999 })).ok).toBe(true);
  });

  it('refuses an unknown item', () => {
    expect(validateRoomItem({ itemType: 'sofa', quantity: 1 }).ok).toBe(false);
  });
});

describe('validateRoomAssignInput', () => {
  it('needs a room and at least one item, and names the failing line', () => {
    expect(validateRoomAssignInput({ items: [chair()] })).toEqual({ ok: false, error: 'Choose a room' });
    expect(validateRoomAssignInput({ roomId: ROOM, items: [] }).ok).toBe(false);
    expect(validateRoomAssignInput({ roomId: ROOM, items: [chair(), chair({ itemKind: '' })] })).toEqual({ ok: false, error: 'Item 2: choose the Chair type' });
    expect(validateRoomAssignInput({ roomId: ROOM, items: [chair(), { itemType: 'light', quantity: 3 }] }).ok).toBe(true);
  });
});

it('treats the same Other name in any case as one item', () => {
  expect(roomItemKey('other', '', ' Whiteboard')).toBe(roomItemKey('other', '', 'whiteboard'));
  expect(roomItemKey('chair', 'executive', '')).not.toBe(roomItemKey('chair', 'manager', ''));
  expect(roomItemName({ item_type: 'other', other_name: 'Whiteboard' })).toBe('Whiteboard');
});

it('writes one report line per item, matching the headers', () => {
  const base = { id: 'i', room_id: ROOM, room_name: 'Cabin 1', other_name: '', created_by_name: 'QA', created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-05T10:00:00.000Z' };
  const row = roomReportRow({ ...base, item_type: 'chair', item_kind: 'executive', quantity: 4 }, 0);
  expect(row).toEqual([1, 'Cabin 1', 'Chair', 'Executive', 4, 'QA', '01-12-2026', '05-12-2026']);
  expect(row).toHaveLength(ROOM_REPORT_HEADERS.length);
  expect(roomReportRow({ ...base, item_type: 'other', item_kind: '', other_name: 'Whiteboard', quantity: 1 }, 1).slice(0, 4)).toEqual([2, 'Cabin 1', 'Whiteboard', '']);
});

it('lists the same items and types as the database', () => {
  const sql = readFileSync(join(__dirname, '../../db/migrations/20270108100000-office-room-assets.js'), 'utf8');
  expect(sql).toContain(`item_type IN (${ROOM_ITEM_TYPES.map((t) => `'${t}'`).join(',')})`);
  for (const kinds of Object.values(ROOM_ITEM_KINDS)) expect(sql).toContain(`item_kind IN (${kinds.map((k) => `'${k.value}'`).join(',')})`);
});
