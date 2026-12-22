import { describe, expect, it } from 'vitest';
import {
  ASSET_REPORT_HEADERS,
  DEFAULT_ASSET_MASTER,
  assetReportRow,
  formatAssetDate,
  handlesAssetDepartment,
  validateAssetItem,
  validateAssetMasterInput,
  validateAssignInput,
  validateHandlerInput,
  type EmployeeAssetRecord
} from '../../lib/assetShared';

const ID = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const item = (patch: Record<string, unknown> = {}) => ({ assetMasterId: ID, condition: 'new', issueDate: '2026-12-01', ...patch });

describe('asset master defaults', () => {
  it('ships the 19 assets from the requirement, IT first then Admin', () => {
    expect(DEFAULT_ASSET_MASTER).toHaveLength(19);
    expect(DEFAULT_ASSET_MASTER.filter((a) => a.department === 'IT').map((a) => a.description)).toEqual(['Laptop', 'Charger', 'Mouse', 'Keyboard', 'PC', 'Printer', 'Gimbals', 'Connector', 'External HDD', 'RAM', 'Laptop Cooling Pad', 'Digital Wireless Microphone', '3D Laser Printer', 'Labelling Printer', 'Others']);
    expect(DEFAULT_ASSET_MASTER.filter((a) => a.department === 'Admin').map((a) => a.description)).toEqual(['Table', 'Chair', 'Cabin', 'AC']);
  });

  it('requires a department and a description', () => {
    expect(validateAssetMasterInput({ department: ' IT ', description: ' Monitor ' })).toEqual({ ok: true, value: { department: 'IT', description: 'Monitor' } });
    expect(validateAssetMasterInput({ department: '', description: 'Monitor' }).ok).toBe(false);
    expect(validateAssetMasterInput({ department: 'IT' }).ok).toBe(false);
  });
});

describe('validateAssetItem', () => {
  it('accepts a minimal line and trims text', () => {
    const r = validateAssetItem(item({ brandModel: '  Dell 5440 ', serialNo: ' SN1 ' }));
    expect(r).toEqual({ ok: true, value: { assetMasterId: ID, brandModel: 'Dell 5440', serialNo: 'SN1', condition: 'new', issueDate: '2026-12-01', handoverDate: null, remarks: '' } });
  });

  it('needs an asset, a New/Old condition and a real issue date', () => {
    expect(validateAssetItem(item({ assetMasterId: 'x' })).ok).toBe(false);
    expect(validateAssetItem(item({ condition: 'used' })).ok).toBe(false);
    expect(validateAssetItem(item({ issueDate: '' })).ok).toBe(false);
    expect(validateAssetItem(item({ issueDate: '2026-02-30' })).ok).toBe(false);
  });

  it('refuses a handover before the issue date', () => {
    expect(validateAssetItem(item({ handoverDate: '2026-11-30' })).ok).toBe(false);
    const r = validateAssetItem(item({ handoverDate: '2026-12-01' }));
    expect(r.ok && r.value.handoverDate).toBe('2026-12-01');
  });
});

describe('validateAssignInput', () => {
  it('takes several assets for one employee', () => {
    const r = validateAssignInput({ employeeId: ID2, items: [item(), item({ condition: 'old' })] });
    expect(r.ok && r.value.items.map((i) => i.condition)).toEqual(['new', 'old']);
  });

  it('names the failing line when there are several', () => {
    const r = validateAssignInput({ employeeId: ID2, items: [item(), item({ condition: '' })] });
    expect(r).toEqual({ ok: false, error: 'Asset 2: condition must be New or Old' });
  });

  it('needs an employee and at least one asset', () => {
    expect(validateAssignInput({ items: [item()] }).ok).toBe(false);
    expect(validateAssignInput({ employeeId: ID2, items: [] }).ok).toBe(false);
  });
});

describe('asset handlers', () => {
  it('takes the asset departments they handle, trimmed and de-duplicated case-insensitively', () => {
    const r = validateHandlerInput({ userId: ID, assetDepartments: [' IT ', 'it', 'Admin', '', 42] });
    expect(r).toEqual({ ok: true, value: { userId: ID, assetDepartments: ['IT', 'Admin'] } });
  });

  it('needs a person and at least one asset department', () => {
    expect(validateHandlerInput({ assetDepartments: ['IT'] }).ok).toBe(false);
    expect(validateHandlerInput({ userId: ID, assetDepartments: [] }).ok).toBe(false);
    expect(validateHandlerInput({ userId: ID }).ok).toBe(false);
  });

  it('an IT handler handles IT items only', () => {
    expect(handlesAssetDepartment(['IT'], 'IT')).toBe(true);
    expect(handlesAssetDepartment(['IT'], ' it ')).toBe(true);
    expect(handlesAssetDepartment(['IT'], 'Admin')).toBe(false);
    expect(handlesAssetDepartment(['IT', 'Admin'], 'Admin')).toBe(true);
  });
});

describe('asset report', () => {
  it('formats dates as DD-MM-YYYY', () => {
    expect(formatAssetDate('2026-12-16')).toBe('16-12-2026');
    expect(formatAssetDate(null)).toBe('');
  });

  it('writes one value per report column, in order', () => {
    const record = {
      employee_code: 'ABX-101', employee_name: 'Priya Shah', department: 'Sales', asset_department: 'IT', asset_description: 'Laptop',
      brand_model: 'Dell 5440', serial_no: 'SN1', condition: 'old', issue_date: '2026-12-01', handover_date: null, status: 'issued'
    } as EmployeeAssetRecord;
    const row = assetReportRow(record, 0);
    expect(row).toHaveLength(ASSET_REPORT_HEADERS.length);
    expect(row).toEqual([1, 'ABX-101', 'Priya Shah', 'Sales', 'IT', 'Laptop', 'Dell 5440', 'SN1', 'Old', '01-12-2026', '', 'Issued']);
  });
});
