import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { EMPTY_EMPLOYEE_FILTERS, EMPTY_OFFICE_FILTERS, employeeReportSection, filterEmployeeAssets, filterRoomAssets, hasFilters, officeReportSection, sectionTotalRow } from '../../lib/assetReport';
import { buildAssetReportXlsx } from '../../lib/assetReportXlsx';
import type { EmployeeAssetRecord } from '../../lib/assetShared';
import type { RoomAssetRecord } from '../../lib/assetRooms';

const emp = (patch: Partial<EmployeeAssetRecord>) =>
  ({ id: 'e', employee_id: 'u1', employee_code: 'E1', employee_name: 'QA One', department: 'Sales', asset_department: 'IT', asset_description: 'Laptop', brand_model: 'Dell', serial_no: 'S1', condition: 'new', issue_date: '2026-12-01', handover_date: null, status: 'issued', ...patch }) as EmployeeAssetRecord;
const item = (patch: Partial<RoomAssetRecord>): RoomAssetRecord => ({ id: 'i', room_id: 'a', room_name: 'Cabin 1', item_type: 'chair', item_kind: 'executive', other_name: '', quantity: 4, created_by_name: 'QA', created_at: '2026-12-01', updated_at: '2026-12-01', ...patch });

const people = [emp({}), emp({ asset_description: 'Mouse', status: 'returned' }), emp({ employee_id: 'u2', employee_name: 'QA Two', department: 'HR', asset_description: 'Monitor', issue_date: '2026-12-10' })];
const office = { rooms: [{ id: 'a', name: 'Cabin 1' }, { id: 'b', name: 'Hall' }], items: [item({}), item({ item_type: 'ac', item_kind: 'inverter_normal', quantity: 1 }), item({ room_id: 'b', room_name: 'Hall', quantity: 10 })] };

describe('filters', () => {
  it('narrows employee assets', () => {
    const count = (patch: object) => filterEmployeeAssets(people, { ...EMPTY_EMPLOYEE_FILTERS, ...patch }).length;
    expect(count({})).toBe(3);
    expect(count({ items: ['Laptop', 'monitor'] })).toBe(2);
    expect(count({ items: ['Laptop', 'Mouse'], status: 'issued' })).toBe(1);
    expect(count({ department: 'hr' })).toBe(1);
    expect(count({ from: '2026-12-02', to: '2026-12-10' })).toBe(1);
    expect(count({ q: 'mouse' })).toBe(1);
  });
  it('narrows office assets', () => {
    const count = (patch: object) => filterRoomAssets(office.items, { ...EMPTY_OFFICE_FILTERS, ...patch }).length;
    expect(count({})).toBe(3);
    expect(count({ roomIds: ['a', 'b'], itemTypes: ['chair'] })).toBe(2);
    expect(count({ roomIds: ['b'], itemTypes: ['ac'] })).toBe(0);
    expect(count({ q: 'inverter' })).toBe(1);
  });
  it('knows when any filter is set', () => {
    expect(hasFilters(EMPTY_EMPLOYEE_FILTERS)).toBe(false);
    expect(hasFilters({ ...EMPTY_OFFICE_FILTERS, itemTypes: ['ac'] })).toBe(true);
  });
});

it('puts each report on its own sheet, with the filters used and the office total', async () => {
  const sections = [
    employeeReportSection(people, { ...EMPTY_EMPLOYEE_FILTERS, items: ['Laptop'] }),
    officeReportSection(office, { ...EMPTY_OFFICE_FILTERS, itemTypes: ['chair'] })
  ];
  expect(sectionTotalRow(sections[0])).toBeNull();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildAssetReportXlsx(sections));
  expect(wb.worksheets.map((w) => w.name)).toEqual(['Employee Assets', 'Office Assets']);
  const [e, o] = wb.worksheets;
  expect(e.getCell('A2').text).toContain('Assets: Laptop');
  expect(e.getCell('F5').value).toBe('Laptop');
  expect(o.getCell('A2').text).toContain('Items: Chair');
  expect(o.getCell('B6').value).toBe('Hall');
  expect(o.getCell('E7').value).toEqual({ formula: 'SUBTOTAL(109,E5:E6)', result: 14 });
});

it('says so when a chosen report is empty', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildAssetReportXlsx([officeReportSection(office, { ...EMPTY_OFFICE_FILTERS, q: 'nothing' })]));
  expect(wb.worksheets[0].getCell('A5').value).toBe('No records match these filters');
});
