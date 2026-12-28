import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Op } from 'sequelize';

// Chatbot Step C, commit 1. The where-builders were extracted from list()
// so the chatbot can COUNT and LIMIT with the exact same rule. These tests
// pin (a) the rule each builder produces per viewer tier and (b) that list()
// hands Sequelize exactly what the builder returns — i.e. no behaviour change.

vi.mock('../../lib/db', () => ({
  db: {
    GeneralTask: { findAll: vi.fn() },
    TmsTask: { findAll: vi.fn() },
    Project: { findAll: vi.fn() },
    ProjectTechnicalAssignment: { findAll: vi.fn(), findOne: vi.fn() },
    User: { findOne: vi.fn() },
    Department: {},
    Role: {}
  },
  sequelize: { query: vi.fn() },
  isUuid: () => true
}));
vi.mock('../../lib/departmentScope', () => ({ resolveVisibilityScope: vi.fn(), canAccessOwnedRecord: vi.fn() }));
vi.mock('../../lib/departmentStore', () => ({ departmentsManagedBy: vi.fn(), isUserADepartmentManager: vi.fn() }));
vi.mock('../../lib/tmsAccess', () => ({
  isTmsAdminTier: (v: { role: string }) => v.role === 'admin' || v.role === 'superadmin',
  canManageAllTmsTasks: vi.fn(),
  tmsTeamDepartmentIds: vi.fn()
}));
vi.mock('../../lib/tenant/scoping', () => ({ sqlOrgId: vi.fn() }));
vi.mock('../../lib/userIdLookup', () => ({ userIdByUsername: vi.fn() }));
vi.mock('../../lib/projectSalesPersonName', () => ({ resolveSalesPersonName: vi.fn() }));
vi.mock('../../lib/projectLeadStore', () => ({ resolveProjectLead: vi.fn() }));

import { db } from '../../lib/db';
import { resolveVisibilityScope } from '../../lib/departmentScope';
import { departmentsManagedBy } from '../../lib/departmentStore';
import { canManageAllTmsTasks, tmsTeamDepartmentIds } from '../../lib/tmsAccess';
import { generalTaskStore, generalTaskVisibilityWhere } from '../../lib/generalTaskStore';
import { tmsTaskStore, tmsTaskVisibilityWhere } from '../../lib/tmsTaskStore';
import { projectOwnerWhere } from '../../lib/projectStore';

const fn = (f: unknown) => f as ReturnType<typeof vi.fn>;
const viewer = { userId: 'u-me', username: 'me', name: 'Me', role: 'user', isPrivileged: false, partnerId: null } as never;

beforeEach(() => {
  vi.clearAllMocks();
  fn(db.GeneralTask.findAll).mockResolvedValue([]);
  fn(db.TmsTask.findAll).mockResolvedValue([]);
  fn(db.ProjectTechnicalAssignment.findAll).mockResolvedValue([]);
  fn(departmentsManagedBy).mockResolvedValue([]);
});

describe('generalTaskVisibilityWhere', () => {
  it('org-wide viewer: only the source filter', async () => {
    fn(resolveVisibilityScope).mockResolvedValue({ seesOrgWide: true, scopedUserIds: null });
    expect(await generalTaskVisibilityWhere(viewer, { sourceModule: 'team' })).toEqual({ source_module: 'team' });
  });

  it('scoped viewer: assignee OR creator in scope, plus unassigned tasks of managed departments', async () => {
    fn(resolveVisibilityScope).mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-me', 'u-rep'] });
    fn(departmentsManagedBy).mockResolvedValue([{ id: 'd-1', name: 'Sales' }]);
    const where = await generalTaskVisibilityWhere(viewer, { sourceModule: 'team' });
    expect(where.source_module).toBe('team');
    expect(where[Op.or as unknown as string]).toEqual([
      { assignee_id: { [Op.in]: ['u-me', 'u-rep'] } },
      { created_by: { [Op.in]: ['u-me', 'u-rep'] } },
      { assignee_id: { [Op.is]: null }, department_id: { [Op.in]: ['d-1'] } }
    ]);
  });

  it('list() queries with exactly the builder output', async () => {
    fn(resolveVisibilityScope).mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-me'] });
    const expected = await generalTaskVisibilityWhere(viewer, { sourceModule: 'hr' });
    await generalTaskStore.list(viewer, { sourceModule: 'hr' });
    expect(fn(db.GeneralTask.findAll).mock.calls[0][0].where).toEqual(expected);
  });
});

describe('tmsTaskVisibilityWhere', () => {
  const tms = (role: string, departmentId = '') => ({ userId: 'u-me', username: 'me', role, isPrivileged: false, departmentId }) as never;

  it('admin tier: null (no filter) and list() reads everything', async () => {
    expect(await tmsTaskVisibilityWhere(tms('admin'))).toBeNull();
    await tmsTaskStore.list(tms('admin'));
    expect(fn(db.TmsTask.findAll).mock.calls[0][0].where).toBeUndefined();
  });

  it('engineer: own assignee/creator only', async () => {
    fn(canManageAllTmsTasks).mockResolvedValue(false);
    expect(await tmsTaskVisibilityWhere(tms('engineer'))).toEqual({ [Op.or]: [{ assignee_id: 'u-me' }, { created_by: 'u-me' }] });
  });

  it('manager tier with team departments adds department arm', async () => {
    fn(canManageAllTmsTasks).mockResolvedValue(true);
    fn(tmsTeamDepartmentIds).mockResolvedValue(['d-rob']);
    expect(await tmsTaskVisibilityWhere(tms('team-lead', 'd-rob'))).toEqual({
      [Op.or]: [{ assignee_id: 'u-me' }, { created_by: 'u-me' }, { department_id: ['d-rob'] }]
    });
  });

  it('manager tier with NO department falls back to own only', async () => {
    fn(canManageAllTmsTasks).mockResolvedValue(true);
    fn(tmsTeamDepartmentIds).mockResolvedValue([]);
    expect(await tmsTaskVisibilityWhere(tms('technical-manager'))).toEqual({ [Op.or]: [{ assignee_id: 'u-me' }, { created_by: 'u-me' }] });
  });

  it('list() queries with exactly the builder output', async () => {
    fn(canManageAllTmsTasks).mockResolvedValue(false);
    const expected = await tmsTaskVisibilityWhere(tms('engineer'));
    await tmsTaskStore.list(tms('engineer'));
    expect(fn(db.TmsTask.findAll).mock.calls[0][0].where).toEqual(expected);
  });
});

describe('projectOwnerWhere', () => {
  it('org-wide viewer: no filter', async () => {
    fn(resolveVisibilityScope).mockResolvedValue({ seesOrgWide: true, scopedUserIds: null });
    expect(await projectOwnerWhere('admin')).toEqual({});
  });

  it('scoped viewer: creator / technical person / lead / extra assignments', async () => {
    fn(resolveVisibilityScope).mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-me'] });
    fn(db.ProjectTechnicalAssignment.findAll).mockResolvedValue([{ get: () => 'p-9' }]);
    const where = await projectOwnerWhere('me');
    expect(where[Op.or as unknown as string]).toEqual([
      { created_by: { [Op.in]: ['u-me'] } },
      { assigned_technical_person_id: { [Op.in]: ['u-me'] } },
      { project_lead_id: { [Op.in]: ['u-me'] } },
      { id: { [Op.in]: ['p-9'] } }
    ]);
  });
});
