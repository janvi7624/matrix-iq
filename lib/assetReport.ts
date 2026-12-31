import { ASSET_REPORT_HEADERS, ASSET_STATUS_LABEL, assetReportRow, formatAssetDate, type AssetStatus, type EmployeeAssetRecord } from './assetShared';
import { ROOM_ITEM_LABEL, ROOM_REPORT_HEADERS, roomItemName, roomKindLabel, roomReportRow, type RoomAssetRecord, type RoomAssets, type RoomItemType } from './assetRooms';

// HR → Assets Management → Assets Report: what the filters mean, and what goes
// in the Excel / PDF. Pure, so the screen, the export dialog and the files
// always show the same rows.

export interface EmployeeReportFilters {
  q: string;
  employeeId: string;
  department: string;
  assetDepartment: string;
  /** Asset descriptions, e.g. Laptop. Empty = every asset. */
  items: string[];
  status: '' | AssetStatus;
  from: string;
  to: string;
}
export const EMPTY_EMPLOYEE_FILTERS: EmployeeReportFilters = { q: '', employeeId: '', department: '', assetDepartment: '', items: [], status: '', from: '', to: '' };

export interface OfficeReportFilters {
  q: string;
  /** Empty = every room. */
  roomIds: string[];
  /** Empty = every item. */
  itemTypes: RoomItemType[];
}
export const EMPTY_OFFICE_FILTERS: OfficeReportFilters = { q: '', roomIds: [], itemTypes: [] };

export const hasFilters = (f: EmployeeReportFilters | OfficeReportFilters): boolean => Object.values(f).some((v) => v.length > 0);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function filterEmployeeAssets(rows: EmployeeAssetRecord[], f: EmployeeReportFilters): EmployeeAssetRecord[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!f.employeeId || r.employee_id === f.employeeId) &&
      (!f.department || same(r.department, f.department)) &&
      (!f.assetDepartment || same(r.asset_department, f.assetDepartment)) &&
      (!f.items.length || f.items.some((i) => same(i, r.asset_description))) &&
      (!f.status || r.status === f.status) &&
      (!f.from || r.issue_date >= f.from) &&
      (!f.to || r.issue_date <= f.to) &&
      (!q || [r.employee_name, r.employee_code, r.asset_description, r.brand_model, r.serial_no].some((v) => v.toLowerCase().includes(q)))
  );
}

export function filterRoomAssets(rows: RoomAssetRecord[], f: OfficeReportFilters): RoomAssetRecord[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!f.roomIds.length || f.roomIds.includes(r.room_id)) &&
      (!f.itemTypes.length || f.itemTypes.includes(r.item_type)) &&
      (!q || [r.room_name, roomItemName(r), roomKindLabel(r.item_type, r.item_kind)].some((v) => v.toLowerCase().includes(q)))
  );
}

/** One table of the exported file: an Excel sheet, or a part of the PDF. */
export interface AssetReportSection {
  title: string;
  /** The filters used, in words. */
  filters: string;
  headers: readonly string[];
  /** Excel column widths. */
  widths: number[];
  rows: (string | number)[][];
  /** Column (from 0) to add up in a last "Total" line. */
  totalCol?: number;
}

const describe = (parts: (string | false)[], all: string) => parts.filter(Boolean).join(' · ') || all;

export function employeeReportSection(records: EmployeeAssetRecord[], f: EmployeeReportFilters): AssetReportSection {
  const person = f.employeeId && records.find((r) => r.employee_id === f.employeeId);
  return {
    title: 'Employee Assets',
    filters: describe(
      [
        !!person && `Employee: ${person.employee_name}`,
        !!f.department && `Department: ${f.department}`,
        !!f.assetDepartment && `Assets dept.: ${f.assetDepartment}`,
        !!f.items.length && `Assets: ${f.items.join(', ')}`,
        !!f.status && `Status: ${ASSET_STATUS_LABEL[f.status]}`,
        !!(f.from || f.to) && `Issued ${formatAssetDate(f.from) || '…'} to ${formatAssetDate(f.to) || '…'}`,
        !!f.q.trim() && `Search: ${f.q.trim()}`
      ],
      'All employee assets'
    ),
    headers: ASSET_REPORT_HEADERS,
    widths: [7, 12, 24, 20, 12, 20, 22, 18, 10, 12, 14, 11],
    rows: filterEmployeeAssets(records, f).map(assetReportRow)
  };
}

export function officeReportSection(data: RoomAssets, f: OfficeReportFilters): AssetReportSection {
  return {
    title: 'Office Assets',
    filters: describe(
      [
        !!f.roomIds.length && `Rooms: ${data.rooms.filter((r) => f.roomIds.includes(r.id)).map((r) => r.name).join(', ')}`,
        !!f.itemTypes.length && `Items: ${f.itemTypes.map((t) => ROOM_ITEM_LABEL[t]).join(', ')}`,
        !!f.q.trim() && `Search: ${f.q.trim()}`
      ],
      'All office assets'
    ),
    headers: ROOM_REPORT_HEADERS,
    widths: [7, 26, 24, 22, 10, 24, 14, 14],
    rows: filterRoomAssets(data.items, f).map(roomReportRow),
    totalCol: 4
  };
}

/** The last line of a section that adds a column up, or null. */
export function sectionTotalRow({ rows, headers, totalCol }: AssetReportSection): (string | number)[] | null {
  if (totalCol === undefined || !rows.length) return null;
  return headers.map((_, c) => (c === 1 ? 'Total' : c === totalCol ? rows.reduce((n, r) => n + Number(r[c]), 0) : ''));
}
