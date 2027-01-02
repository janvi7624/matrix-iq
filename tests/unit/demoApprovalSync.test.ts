import { describe, it, expect, vi, beforeEach } from 'vitest';

// Manager-Controlled Demo Approval Sync. The setting lives on each manager,
// and a demo is synced only when EVERY manager who may approve it has it on —
// approversFor is additive (reporting manager alongside department managers),
// so one manager's choice must not shorten a chain another is answerable for.

const findByPk = vi.fn();
const findAll = vi.fn();
const update = vi.fn();
vi.mock('../../lib/db', () => ({
  db: {
    User: {
      findByPk: (...args: unknown[]) => findByPk(...args),
      findAll: (...args: unknown[]) => findAll(...args),
      update: (...args: unknown[]) => update(...args)
    }
  }
}));

const approversFor = vi.fn();
const approversForMany = vi.fn();
vi.mock('../../lib/reportingManagers', () => ({
  approversFor: (...a: unknown[]) => approversFor(...a),
  approversForMany: (...a: unknown[]) => approversForMany(...a)
}));

const listDepartmentManagers = vi.fn(async () => ({}));
vi.mock('../../lib/departmentStore', () => ({ listDepartmentManagers: () => listDepartmentManagers() }));

const findUsersByIds = vi.fn();
vi.mock('../../lib/userStore', () => ({ findUsersByIds: (...a: unknown[]) => findUsersByIds(...a) }));

import {
  annotateApprovalSync,
  approvedStatusFor,
  getDemoApprovalSync,
  resolveDemoApprovalSync,
  setDemoApprovalSync
} from '../../lib/demoApprovalSync';

/** A users row as Sequelize hands it back. */
const row = (plain: Record<string, unknown>) => ({ get: (key: string) => plain[key] });

beforeEach(() => {
  findByPk.mockReset();
  findAll.mockReset();
  update.mockReset();
  approversFor.mockReset();
  approversForMany.mockReset();
  findUsersByIds.mockReset();
});

describe('getDemoApprovalSync', () => {
  it('defaults to off for an unknown user', async () => {
    findByPk.mockResolvedValue(null);
    expect(await getDemoApprovalSync('u1')).toBe(false);
  });

  it('defaults to off when the column is null', async () => {
    findByPk.mockResolvedValue(row({ demo_approval_sync: null }));
    expect(await getDemoApprovalSync('u1')).toBe(false);
  });

  it('reads the stored value', async () => {
    findByPk.mockResolvedValue(row({ demo_approval_sync: true }));
    expect(await getDemoApprovalSync('u1')).toBe(true);
  });

  it('is off without a user id, without querying', async () => {
    expect(await getDemoApprovalSync('')).toBe(false);
    expect(findByPk).not.toHaveBeenCalled();
  });
});

describe('setDemoApprovalSync', () => {
  it('writes only that one manager\u2019s row', async () => {
    update.mockResolvedValue([1]);
    await setDemoApprovalSync('u1', true);
    expect(update).toHaveBeenCalledWith({ demo_approval_sync: true }, { where: { id: 'u1' } });
  });
});

describe('resolveDemoApprovalSync', () => {
  it('is off with no assigned person', async () => {
    expect(await resolveDemoApprovalSync(null)).toEqual({ enabled: false, approvers: [] });
    expect(approversFor).not.toHaveBeenCalled();
  });

  it('is off when the assigned person has no department', async () => {
    expect(await resolveDemoApprovalSync({ id: 'e1', department: '' })).toEqual({ enabled: false, approvers: [] });
  });

  it('is off when nobody can approve — an empty list is not a yes', async () => {
    approversFor.mockResolvedValue([]);
    const result = await resolveDemoApprovalSync({ id: 'e1', department: 'Technical' });
    expect(result.enabled).toBe(false);
    expect(findAll).not.toHaveBeenCalled();
  });

  it('is on when every approver has it on', async () => {
    approversFor.mockResolvedValue([{ id: 'm1' }, { id: 'm2' }]);
    findAll.mockResolvedValue([
      row({ id: 'm1', demo_approval_sync: true }),
      row({ id: 'm2', demo_approval_sync: true })
    ]);
    const result = await resolveDemoApprovalSync({ id: 'e1', department: 'Technical' });
    expect(result.enabled).toBe(true);
    expect(result.approvers).toHaveLength(2);
  });

  it('is off when one approver has it off', async () => {
    approversFor.mockResolvedValue([{ id: 'm1' }, { id: 'm2' }]);
    findAll.mockResolvedValue([
      row({ id: 'm1', demo_approval_sync: true }),
      row({ id: 'm2', demo_approval_sync: false })
    ]);
    expect((await resolveDemoApprovalSync({ id: 'e1', department: 'Technical' })).enabled).toBe(false);
  });

  it('is off when an approver row has gone missing', async () => {
    approversFor.mockResolvedValue([{ id: 'm1' }, { id: 'm2' }]);
    findAll.mockResolvedValue([row({ id: 'm1', demo_approval_sync: true })]);
    expect((await resolveDemoApprovalSync({ id: 'e1', department: 'Technical' })).enabled).toBe(false);
  });
});

describe('approvedStatusFor', () => {
  it('sends a virtual demo straight to its date, skipping Back Office', () => {
    expect(approvedStatusFor('virtual')).toBe('ready_for_demo');
  });
  it('sends an on-site demo to Back Office', () => {
    expect(approvedStatusFor('onsite')).toBe('pending_backoffice');
    expect(approvedStatusFor('')).toBe('pending_backoffice');
  });
});

describe('annotateApprovalSync', () => {
  it('marks a demo with no assignee as not synced', async () => {
    const out = await annotateApprovalSync([{ assigned_technical_person_id: '' }]);
    expect(out[0]).toMatchObject({ approval_sync: false });
    expect(findUsersByIds).not.toHaveBeenCalled();
  });

  it('resolves once per distinct assignee, not once per demo', async () => {
    findUsersByIds.mockResolvedValue([{ id: 'e1', department: 'Technical' }]);
    approversForMany.mockResolvedValue(new Map([['e1', [{ id: 'm1', demoApprovalSync: true }]]]));

    const out = await annotateApprovalSync([
      { assigned_technical_person_id: 'e1' },
      { assigned_technical_person_id: 'e1' }
    ]);
    expect(out.map((r) => (r as { approval_sync: boolean }).approval_sync)).toEqual([true, true]);
    expect(approversForMany).toHaveBeenCalledTimes(1);
    expect(findUsersByIds).toHaveBeenCalledWith(['e1']);
  });

  it('is false for an assignee whose department has no manager', async () => {
    findUsersByIds.mockResolvedValue([{ id: 'e1', department: 'Technical' }]);
    approversForMany.mockResolvedValue(new Map([['e1', []]]));
    const out = await annotateApprovalSync([{ assigned_technical_person_id: 'e1' }]);
    expect(out[0]).toMatchObject({ approval_sync: false });
  });
});
