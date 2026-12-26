import { describe, it, expect, vi, beforeEach } from 'vitest';

// Permission parity for the Sales project chat tools: for each role the chat
// must hand the database the same WHERE as GET /api/projects, and open a
// single project only where GET /api/projects/[id] does. projectStore is real;
// db, scope, roles and module config are faked, per role.
//
// Intentional differences (asserted; chat is always the narrower side):
//   D3. Chat applies the page's module gate ('projects'); the APIs have none.
//   D5. The detail API also opens a project to someone with a pending
//       hand-over or technical request on it. Chat does not.

interface Fixture { label: string; role: string; isPrivileged: boolean; department: string; scoped: string[] | null; module: boolean }
const ME = '00000000-0000-0000-0000-0000000000aa';
const PROJECT = '00000000-0000-4000-8000-0000000000c1';
const fx = (role: string, o: Partial<Fixture> = {}): Fixture => ({ label: role, role, isPrivileged: false, department: '', scoped: [ME], module: true, ...o });
const ROLES: Fixture[] = [
  fx('superadmin', { isPrivileged: true, scoped: null }),
  fx('admin', { isPrivileged: true, scoped: null }),
  fx('manager', { label: 'manager (Sales)', isPrivileged: true, department: 'Sales', scoped: [ME, 'rep1'] }),
  fx('manager', { label: 'manager (Accounts)', isPrivileged: true, department: 'Accounts', scoped: [ME, 'acc1'] }),
  fx('manager', { label: 'manager (no dept)', isPrivileged: true }),
  fx('user', { label: 'user (Sales)', department: 'Sales' }),
  fx('user', { label: 'user (Sales), dashboard hidden', department: 'Sales', module: false }),
  fx('technical-manager', { department: 'Robotics', scoped: [ME, 'eng1'] }),
  fx('team-lead', { department: 'AI' }),
  fx('engineer', { department: 'AV' }),
  fx('technician', { department: 'AV', module: false }),
  fx('marketing', { department: 'Marketing', module: false }),
  fx('backoffice', { module: false }),
  fx('accounts', { department: 'Accounts', module: false }),
  fx('hr', { department: 'HR', module: false })
];
let current = ROLES[0];
const row = (o: Record<string, unknown>) => ({ get: (k?: unknown) => (typeof k === 'string' ? o[k] : o) });

const state = vi.hoisted(() => ({ pendingFor: '' }));
vi.mock('../../lib/db', () => {
  const m = () => ({ findAll: vi.fn(async () => []), count: vi.fn(async () => 0), findOne: vi.fn(async () => null), findByPk: vi.fn(async () => null) });
  const db = new Proxy({} as Record<string, unknown>, { get: (t, k: string) => (t[k] ??= m()) });
  return {
    db,
    sequelize: { query: vi.fn(async () => []), where: (...a: unknown[]) => ({ where: a }), cast: (...a: unknown[]) => ({ cast: a }), col: (c: string) => ({ col: c }), literal: (s: string) => s },
    isUuid: () => true
  };
});
vi.mock('../../lib/viewerContext', () => ({
  getViewerContext: vi.fn(async () => ({ userId: ME, username: 'me', name: 'Me', role: current.role, isPrivileged: current.isPrivileged, partnerId: '' }))
}));
vi.mock('../../lib/departmentScope', () => ({
  resolveVisibilityScope: vi.fn(async () => ({ seesOrgWide: !current.scoped, scopedUserIds: current.scoped })),
  canAccessOwnedRecord: vi.fn()
}));
vi.mock('../../lib/departmentStore', () => ({ isUserADepartmentManager: vi.fn(async () => false), departmentsManagedBy: vi.fn(async () => []), listDepartments: vi.fn(async () => []) }));
vi.mock('../../lib/moduleConfigStore', () => ({ isModuleAccessAllowed: vi.fn(async (k: string) => k === 'projects' && current.module) }));
vi.mock('../../lib/tenant/sqlOrg', async (original) => ({ ...(await original<object>()), sqlOrgId: vi.fn(async () => 'org-1') }));
vi.mock('../../lib/projectHandoverStore', () => ({ projectHandoverStore: { findPendingForProject: vi.fn(async () => (state.pendingFor ? { to_user_id: state.pendingFor } : null)) } }));
vi.mock('../../lib/projectTechnicalRequest', () => ({
  canViewForPendingRequest: vi.fn(async () => false), getTechnicalRequestViews: vi.fn(async () => []),
  findPendingTechnicalRequests: vi.fn(), removeTechnicalPerson: vi.fn(), requestTechnicalPerson: vi.fn(), TechnicalRequestError: class extends Error {}
}));
const empty = vi.hoisted(() => () => ({ list: async () => [] }));
vi.mock('../../lib/siteVisitStore', () => ({ siteVisitStore: empty() }));
vi.mock('../../lib/demoScheduleStore', () => ({ demoScheduleStore: empty() }));
vi.mock('../../lib/customerResponseStore', () => ({ customerResponseStore: empty() }));
vi.mock('../../lib/negotiationStore', () => ({ negotiationStore: empty() }));
vi.mock('../../lib/poStore', () => ({ poStore: empty() }));
vi.mock('../../lib/installationStore', () => ({ installationStore: empty() }));
vi.mock('../../lib/deliveryChallanStore', () => ({ deliveryChallanStore: empty() }));
vi.mock('../../lib/marketingRequestStore', () => ({ marketingRequestStore: empty() }));
vi.mock('../../lib/quotationStore', () => ({ searchQuotations: vi.fn(async () => []) }));
vi.mock('../../lib/projectDeadlineExtensionStore', () => ({ listForProject: vi.fn(async () => []) }));

import { db, sequelize } from '../../lib/db';
import { GET as listGET } from '../../app/api/projects/route';
import { GET as detailGET } from '../../app/api/projects/[id]/route';
import { getSalesProject, searchSalesProjects } from '../../lib/chat/user/tools/projects';
import { checkPageContext } from '../../lib/chat/user/pageContext';
import type { ChatViewer } from '../../lib/chat/user/chatViewer';

const fn = (f: unknown) => f as ReturnType<typeof vi.fn>;
const viewer = (): ChatViewer => ({
  userId: ME, username: 'me', name: 'Me', roleKey: current.role, isPrivileged: current.isPrivileged,
  viewAllDepartments: !current.scoped, departmentId: 'd', departmentName: current.department, orgId: 'org-1'
});
const ctx = () => ({ viewer: viewer(), today: '2026-12-26', asOf: 'now' });
const screenList = async (qs: string) => {
  expect((await listGET({ nextUrl: { searchParams: new URLSearchParams(`page=1&pageSize=10${qs}`) } } as never)).status).toBe(200);
};
const screenOpen = async () => (await detailGET({} as never, { params: Promise.resolve({ id: PROJECT }) })).status;
const asked = () => [fn(db.Project.findAll).mock.calls[0]?.[0], fn(db.Project.count).mock.calls[0]?.[0]];
const clear = () => {
  for (const f of [db.Project.findAll, db.Project.count, db.Project.findByPk, db.Project.findOne]) fn(f).mockClear();
};

const PROJECT_ROW = {
  id: PROJECT, project_name: 'Boardroom AV 9876543210', client_name: 'Asha', company: 'Acme', contact_person: 'Secret Contact', phone: '9876543210', email: 'asha@acme.in',
  address: '12 Secret Road', sales_person: 'rep1', created_by: 'rep1', status: 'active', stage: 'quotation', priority: 'high', approx_price: '1250000.00', quote_value: '777123.00',
  expected_closing_date: '2027-01-15', next_follow_up_date: '2026-12-28', departments: ['av'], department_amounts: { av: 654321 }, lost_reason: 'hidden reason', remarks: 'internal words',
  creator: { username: 'rep1', name: 'Rep One' }, assigned_technical_person_id: '', project_lead_id: 'lead1', projectLeadRef: { name: 'Lead One' },
  notes: [{ id: 'n', at: '2026-12-01', by: 'rep1', text: 'private note' }], timeline: [], createdAt: new Date('2026-12-01T20:00:00Z'), updatedAt: new Date('2026-12-20T05:00:00Z')
};

beforeEach(() => {
  vi.clearAllMocks();
  state.pendingFor = '';
  fn(db.Project.findAll).mockResolvedValue([]);
  fn(db.Project.findByPk).mockResolvedValue(null);
  fn(sequelize.query).mockResolvedValue([]);
  // The creator is rep1; everyone else looked up is the viewer.
  fn(db.User.findOne).mockImplementation(async (o: { where: { username?: string } }) => row(o.where.username === 'rep1' ? { id: 'rep1' } : { id: ME, name: 'Me', role: { key: current.role } }));
});

describe.each(ROLES.map((r, i) => [r.label, i] as const))('%s', (_l, i) => {
  beforeEach(() => { current = ROLES[i]; });

  it('search_sales_projects ≡ GET /api/projects', async () => {
    const queries: [string, Record<string, unknown>][] = [
      ['', {}],
      ['&search=acme&stage=quotation', { text: 'acme', stage: 'quotation' }],
      ['&status=won&includeClosed=1', { status: 'won' }],
      ['&status=on_hold', { status: 'on_hold' }],
      ['&closingFrom=2026-12-01&closingTo=2026-12-31&includeClosed=1', { closingFrom: '2026-12-01', closingTo: '2026-12-31' }]
    ];
    for (const [qs, input] of queries) {
      clear();
      await screenList(qs);
      const screen = asked();
      clear();
      const out = await searchSalesProjects.run(ctx(), { limit: 10, ...input } as never);
      if (!current.module) {
        expect(out.data.noAccess).toBe(true);
        expect(asked()).toEqual([undefined, undefined]);
        continue;
      }
      expect(asked()).toEqual(screen);
    }
  });

  it('get_sales_project and page context open a project only where the screen does', async () => {
    fn(db.Project.findByPk).mockResolvedValue(row(PROJECT_ROW));
    const status = await screenOpen();
    expect(status).toBe(!current.scoped || current.scoped.includes('rep1') ? 200 : 403);
    clear();
    const out = await getSalesProject.run(ctx(), { projectId: PROJECT });
    const page = await checkPageContext(viewer(), { type: 'sales_project', id: PROJECT });
    if (!current.module) {
      expect(out.data).toEqual({ asOf: 'now', noAccess: true });
      expect(db.Project.findByPk).not.toHaveBeenCalled();
      expect(page).toBeNull();
      return;
    }
    if (status === 200) {
      expect((out.data.project as { id: string }).id).toBe(PROJECT);
      expect(page).toEqual({ type: 'sales_project', id: PROJECT });
    } else {
      expect(out).toMatchObject({ data: { asOf: 'now', notFound: true }, refs: [] });
      expect(page).toBeNull();
    }
  });
});

describe('answers', () => {
  it('a hidden project and a missing one get the same answer', async () => {
    current = ROLES[5];
    const missing = await getSalesProject.run(ctx(), { projectId: PROJECT });
    fn(db.Project.findByPk).mockResolvedValue(row(PROJECT_ROW));
    expect(await getSalesProject.run(ctx(), { projectId: PROJECT })).toEqual(missing);
  });

  it('D5: a pending hand-over opens the screen, not the chat', async () => {
    current = ROLES[5];
    state.pendingFor = ME;
    fn(db.Project.findByPk).mockResolvedValue(row(PROJECT_ROW));
    expect(await screenOpen()).toBe(200);
    expect((await getSalesProject.run(ctx(), { projectId: PROJECT })).data.notFound).toBe(true);
  });

  it('returns the allowlisted fields only, with contacts masked and links built here', async () => {
    current = ROLES[0];
    fn(db.Project.findAll).mockResolvedValue([row(PROJECT_ROW)]);
    fn(db.Project.count).mockResolvedValueOnce(47);
    fn(db.Project.findByPk).mockResolvedValue(row(PROJECT_ROW));
    fn(sequelize.query).mockResolvedValue([{ project_id: PROJECT, remarks: 'Ring asha@acme.in on 98765 43210', at: new Date('2026-12-19T20:00:00Z'), by: 'rep1' }]);
    const list = await searchSalesProjects.run(ctx(), { limit: 10 });
    expect(list.data).toMatchObject({ shown: 1, total: 47, wonAndLostIncluded: false });
    const item = (list.data.items as Record<string, unknown>[])[0];
    expect(item).toEqual({
      id: PROJECT, name: 'Boardroom AV [phone]', client: 'Asha', company: 'Acme', stage: 'Quotation', status: 'active', priority: 'high', approxValueInr: 1250000,
      closingPercent: expect.any(Number), expectedClosingDate: '2027-01-15', salesPerson: 'Rep One', href: `/projects/${PROJECT}`
    });
    const one = await getSalesProject.run(ctx(), { projectId: PROJECT });
    expect(one.data.project).toEqual({
      ...item, projectLead: 'Lead One', technicalPeople: [], departments: ['av'], nextFollowUpDate: '2026-12-28', createdOn: '2026-12-02', updatedOn: '2026-12-20',
      lastRemark: { on: '2026-12-20', text: 'Ring [email] on [phone]' }
    });
    expect(JSON.stringify([list.data, one.data])).not.toMatch(/9876543210|98765 43210|asha@acme|Secret|777123|654321|hidden reason|internal words|private note|rep1/);
    expect(one.refs).toEqual([{ type: 'sales_project', id: PROJECT, title: 'Boardroom AV [phone]', href: `/projects/${PROJECT}` }]);
  });

  it('a login name is never shown as the sales person', async () => {
    current = ROLES[0];
    fn(db.Project.findAll).mockResolvedValue([row({ ...PROJECT_ROW, creator: { username: 'rep1', name: '' } })]);
    const out = await searchSalesProjects.run(ctx(), { limit: 10 });
    expect(JSON.stringify(out.data)).not.toMatch(/rep1/);
  });
});
