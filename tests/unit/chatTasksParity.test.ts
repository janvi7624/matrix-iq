import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Op } from 'sequelize';

// Permission parity: for every real role, the chat Tasks tools must allow /
// refuse exactly when the real screen API does, and must hand the database
// exactly the same visibility WHERE as the screen. The screen handlers are
// the REAL route modules (app/api/my-tasks, team-tasks, tms/tasks); only the
// lowest layers (db, scope resolvers, module config) are faked, per role.
//
// Intentional differences (asserted below, not hidden):
//   D1. Chat lists OPEN tasks only (status NOT IN closed), the screens list all.
//   D2. get_my_pending_tasks gates the general half on the 'my-tasks' module
//       (the nav/page rule); GET /api/my-tasks itself has no module gate.

interface Fixture {
  role: string;
  isPrivileged: boolean;
  departmentName: string;
  departmentId: string;
  managed: { id: string; name: string }[];
  scope: { seesOrgWide: boolean; scopedUserIds: string[] | null };
  modules: string[];
  tmsManage: boolean;
}

const ME = '00000000-0000-0000-0000-0000000000aa';
const fx = (over: Partial<Fixture> & { role: string }): Fixture => ({
  isPrivileged: false,
  departmentName: '',
  departmentId: '',
  managed: [],
  scope: { seesOrgWide: false, scopedUserIds: [ME] },
  modules: ['my-tasks'],
  tmsManage: false,
  ...over
});

const ROLES: Fixture[] = [
  fx({ role: 'superadmin', isPrivileged: true, scope: { seesOrgWide: true, scopedUserIds: null }, modules: ['my-tasks', 'team-tasks', 'tms-tasks'], tmsManage: true }),
  fx({ role: 'admin', isPrivileged: true, scope: { seesOrgWide: true, scopedUserIds: null }, modules: ['my-tasks', 'team-tasks', 'tms-tasks'], tmsManage: true }),
  fx({ role: 'manager', isPrivileged: true, departmentName: 'Sales', departmentId: 'd-sales', managed: [{ id: 'd-sales', name: 'Sales' }], scope: { seesOrgWide: false, scopedUserIds: [ME, 'u-rep1', 'u-rep2'] }, modules: ['my-tasks', 'team-tasks'] }),
  fx({ role: 'manager', isPrivileged: true, modules: ['my-tasks', 'team-tasks'] }), // manager with NO department
  fx({ role: 'technical-manager', departmentName: 'Robotics', departmentId: 'd-rob', managed: [{ id: 'd-rob', name: 'Robotics' }], scope: { seesOrgWide: false, scopedUserIds: [ME, 'u-eng'] }, modules: ['my-tasks', 'team-tasks', 'tms-tasks'], tmsManage: true }),
  fx({ role: 'team-lead', departmentName: 'AI', departmentId: 'd-ai', modules: ['my-tasks', 'tms-tasks'], tmsManage: true }),
  fx({ role: 'engineer', departmentName: 'AV', departmentId: 'd-av', modules: ['my-tasks', 'tms-tasks'] }),
  fx({ role: 'technician', departmentName: 'AV', departmentId: 'd-av', modules: ['my-tasks', 'tms-tasks'] }),
  fx({ role: 'user', departmentName: 'Sales', departmentId: 'd-sales' }),
  fx({ role: 'marketing', departmentName: 'Marketing', departmentId: 'd-mkt' }),
  fx({ role: 'backoffice' }),
  fx({ role: 'accounts', departmentName: 'Accounts', departmentId: 'd-acc' }),
  fx({ role: 'hr', departmentName: 'HR', departmentId: 'd-hr' })
];

let current: Fixture = ROLES[0];

vi.mock('../../lib/db', () => ({
  db: {
    GeneralTask: { findAll: vi.fn(async () => []), count: vi.fn(async () => 0) },
    TmsTask: { findAll: vi.fn(async () => []), count: vi.fn(async () => 0) },
    Department: { findOne: vi.fn(async () => (current.departmentId ? { get: () => current.departmentId } : null)) },
    User: {},
    Role: {},
    Project: {},
    TmsProject: {}
  },
  isUuid: () => true
}));
vi.mock('../../lib/viewerContext', () => ({
  getViewerContext: vi.fn(async () => ({ userId: ME, username: 'me', name: 'Me', role: current.role, isPrivileged: current.isPrivileged, partnerId: '' }))
}));
vi.mock('../../lib/userStore', () => ({ findUserById: vi.fn(async () => ({ department: current.departmentName })) }));
vi.mock('../../lib/departmentScope', () => ({ resolveVisibilityScope: vi.fn(async () => current.scope) }));
vi.mock('../../lib/departmentStore', () => ({
  departmentsManagedBy: vi.fn(async () => current.managed),
  isUserADepartmentManager: vi.fn(async () => current.managed.length > 0),
  findDepartmentById: vi.fn()
}));
vi.mock('../../lib/moduleConfigStore', () => ({
  isModuleAccessAllowed: vi.fn(async (key: string) => current.modules.includes(key)),
  isModuleActionAllowed: vi.fn(async () => true)
}));
vi.mock('../../lib/permissions', () => ({
  isModuleActionAllowed: vi.fn(async (_v: unknown, _k: string, action: string) => (action === 'manage' ? current.tmsManage : true))
}));
// Unused by GET handlers, stubbed so the route modules load without a DB.
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: vi.fn() }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: vi.fn() }));
vi.mock('../../lib/email/notifications', () => ({ sendTaskLifecycleEmail: vi.fn() }));
vi.mock('../../lib/departmentEmployeeStore', () => ({ employeeBelongsToDepartment: vi.fn() }));
vi.mock('../../lib/tmsProjectStore', () => ({ tmsProjectStore: {} }));
vi.mock('../../lib/tmsCrossDepartment', () => ({ notifyIfCrossDepartmentAssignment: vi.fn() }));

import { db } from '../../lib/db';
import { GET as myTasksGET } from '../../app/api/my-tasks/route';
import { GET as teamTasksGET } from '../../app/api/team-tasks/route';
import { GET as tmsTasksGET } from '../../app/api/tms/tasks/route';
import { getMyPendingTasks, listTeamTasks, listTmsTasks } from '../../lib/chat/user/tools/tasks';
import type { ChatViewer } from '../../lib/chat/user/chatViewer';

const fn = (f: unknown) => f as ReturnType<typeof vi.fn>;
const req = {} as never;

function chatViewer(f: Fixture): ChatViewer {
  return {
    userId: ME,
    username: 'me',
    name: 'Me',
    roleKey: f.role,
    isPrivileged: f.isPrivileged,
    viewAllDepartments: f.scope.seesOrgWide,
    departmentId: f.departmentId,
    departmentName: f.departmentName,
    orgId: 'org-1'
  };
}
const ctx = () => ({ viewer: chatViewer(current), today: '2026-12-26', asOf: '2026-12-26T00:00:00.000Z' });

/** The visibility part of the chat tool's WHERE (first Op.and arm). */
function chatScope(where: Record<string | symbol, unknown>): unknown {
  return (where[Op.and as unknown as string] as unknown[])[0];
}

beforeEach(() => vi.clearAllMocks());

describe.each(ROLES.map((r, i) => [`${r.role}${r.role === 'manager' ? (r.departmentId ? ' (with dept)' : ' (no dept)') : ''}`, i] as const))('role %s', (_label, i) => {
  beforeEach(() => {
    current = ROLES[i];
  });

  it('list_team_tasks ≡ GET /api/team-tasks (access decision + visibility WHERE)', async () => {
    const screen = await teamTasksGET(req);
    const screenWhere = fn(db.GeneralTask.findAll).mock.calls[0]?.[0]?.where;
    fn(db.GeneralTask.findAll).mockClear();
    const out = await listTeamTasks.run(ctx(), { limit: 10 });
    if (screen.status === 403) {
      expect(out.data.noAccess).toBe(true);
      expect(db.GeneralTask.findAll).not.toHaveBeenCalled();
      return;
    }
    expect(screen.status).toBe(200);
    const chatWhere = fn(db.GeneralTask.findAll).mock.calls[0][0].where;
    expect(chatScope(chatWhere)).toEqual(screenWhere);
    // D1: chat adds an open-only filter on top of the screen's rule.
    expect((chatWhere[Op.and as unknown as string] as unknown[])[1]).toEqual({ status: { [Op.notIn]: ['completed', 'cancelled', 'approved', 'rejected', 'declined'] } });
  });

  it('list_tms_tasks ≡ GET /api/tms/tasks (access decision + visibility WHERE)', async () => {
    const screen = await tmsTasksGET(req);
    const screenWhere = fn(db.TmsTask.findAll).mock.calls[0]?.[0]?.where;
    fn(db.TmsTask.findAll).mockClear();
    const out = await listTmsTasks.run(ctx(), { limit: 10 });
    if (screen.status === 403) {
      expect(out.data.noAccess).toBe(true);
      expect(db.TmsTask.findAll).not.toHaveBeenCalled();
      return;
    }
    expect(screen.status).toBe(200);
    const chatWhere = fn(db.TmsTask.findAll).mock.calls[0][0].where;
    // Admin tier: screen reads all (no where), chat's scope arm is {} (no filter).
    expect(chatScope(chatWhere)).toEqual(screenWhere ?? {});
  });

  it('get_my_pending_tasks ≡ GET /api/my-tasks for the general half (own assignee only)', async () => {
    const screen = await myTasksGET(req);
    expect(screen.status).toBe(200);
    const screenWhere = fn(db.GeneralTask.findAll).mock.calls[0][0].where;
    fn(db.GeneralTask.findAll).mockClear();
    fn(db.TmsTask.findAll).mockClear();
    const out = await getMyPendingTasks.run(ctx(), { limit: 10 });
    const chatWhere = fn(db.GeneralTask.findAll).mock.calls[0][0].where;
    expect(chatWhere.assignee_id).toBe(screenWhere.assignee_id);
    expect(chatWhere.assignee_id).toBe(ME);
    // TMS half: present only with tms-tasks module access, and own assignee only.
    if (current.modules.includes('tms-tasks')) {
      expect(fn(db.TmsTask.findAll).mock.calls[0][0].where.assignee_id).toBe(ME);
      expect(out.data.tmsTasks).toBeDefined();
    } else {
      expect(db.TmsTask.findAll).not.toHaveBeenCalled();
      expect(out.data.tmsTasks).toBeUndefined();
    }
    expect(out.data.incomplete).toBe(false);
  });
});

describe('intentional difference D2 and failure handling', () => {
  it('no my-tasks module → general half omitted (screen API would still answer)', async () => {
    current = fx({ role: 'user', modules: [] });
    const out = await getMyPendingTasks.run(ctx(), { limit: 10 });
    expect(out.data.generalTasks).toBeUndefined();
    expect(db.GeneralTask.findAll).not.toHaveBeenCalled();
  });

  it('one source failing → incomplete=true with a note; the other half still returned', async () => {
    current = fx({ role: 'engineer', modules: ['my-tasks', 'tms-tasks'] });
    fn(db.TmsTask.count).mockRejectedValueOnce(new Error('db down'));
    const out = await getMyPendingTasks.run(ctx(), { limit: 10 });
    expect(out.data.incomplete).toBe(true);
    expect(String(out.data.note)).toMatch(/TMS/);
    expect(out.data.generalTasks).toBeDefined();
  });

  it('true totals come from COUNT, not the page length', async () => {
    current = ROLES[0];
    fn(db.GeneralTask.count).mockResolvedValueOnce(47);
    fn(db.GeneralTask.findAll).mockResolvedValueOnce(
      Array.from({ length: 10 }, (_, k) => ({ get: () => ({ id: `t${k}`, title: 'x', status: 'pending', source_module: 'team', assignee: { name: 'A' } }) }))
    );
    const out = await listTeamTasks.run(ctx(), { limit: 10 });
    expect(out.data).toMatchObject({ shown: 10, total: 47 });
    expect((out.data.items as { href: string; source: string }[])[0]).toMatchObject({ href: '/team-tasks', source: 'Team task' });
  });

  it('items carry the real source label and a server-built href', async () => {
    current = ROLES[0];
    fn(db.GeneralTask.findAll).mockResolvedValueOnce([
      { get: () => ({ id: 'a1', title: 'A', status: 'pending', source_module: 'admin' }) },
      { get: () => ({ id: 'h1', title: 'H', status: 'pending', source_module: 'hr' }) }
    ]);
    fn(db.TmsTask.findAll).mockResolvedValueOnce([{ get: () => ({ id: 'm1', name: 'M', status: 'to_do', project: { name: 'P' } }) }]);
    const out = await getMyPendingTasks.run(ctx(), { limit: 10 });
    const g = (out.data.generalTasks as { items: { source: string; href: string }[] }).items;
    expect(g.map((x) => x.source)).toEqual(['Admin task', 'HR task']);
    expect(g[0].href).toBe('/my-tasks/a1');
    expect((out.data.tmsTasks as { items: { source: string; href: string }[] }).items[0]).toMatchObject({ source: 'Technical task', href: '/tms/tasks/m1' });
    expect(out.refs).toEqual([
      { type: 'general_task', id: 'a1', title: 'A', href: '/my-tasks/a1' },
      { type: 'general_task', id: 'h1', title: 'H', href: '/my-tasks/h1' },
      { type: 'tms_task', id: 'm1', title: 'M', href: '/tms/tasks/m1' }
    ]);
  });
});
