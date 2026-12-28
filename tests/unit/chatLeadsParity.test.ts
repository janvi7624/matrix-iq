import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Op } from 'sequelize';

// Permission parity for the Leads and Follow-ups chat tools: for each role the
// chat must hand the database the same WHERE as the REAL screen API
// (app/api/leads, leads/stats, follow-ups). leadStore, permissions,
// salesFollowUpSheet and leadFilters are real; only db, scope, role/department
// lists and module config are faked, per role.
//
// Intentional differences (asserted below; chat is always the narrower side):
//   D3. Chat applies the page's module gate ('leads' / 'follow-ups'); the APIs have none.
//   D4. Team follow-ups: "everyone" needs viewAllDepartments, not just isPrivileged.

interface Fixture {
  label: string;
  role: string;
  isPrivileged: boolean;
  viewAll: boolean;
  department: string;
  managed: string[];
  scoped: string[] | null;
  modules: string[];
}
const ME = '00000000-0000-0000-0000-0000000000aa';
const LEAD = '00000000-0000-0000-0000-0000000000b1';
const BOTH = ['leads', 'follow-ups'];
const fx = (o: Partial<Fixture> & { role: string }): Fixture => ({ label: o.role, isPrivileged: false, viewAll: false, department: '', managed: [], scoped: [ME], modules: [], ...o });

const ROLES: Fixture[] = [
  fx({ role: 'superadmin', isPrivileged: true, viewAll: true, scoped: null, modules: BOTH }),
  fx({ role: 'admin', isPrivileged: true, viewAll: true, scoped: null, modules: BOTH }),
  fx({ role: 'manager', label: 'manager (Sales)', isPrivileged: true, department: 'Sales', managed: ['Sales'], scoped: [ME, 'rep1'], modules: BOTH }),
  fx({ role: 'manager', label: 'manager (GEM - Sales)', isPrivileged: true, department: 'GEM - Sales', managed: ['GEM - Sales'], scoped: [ME, 'gem1'], modules: BOTH }),
  fx({ role: 'manager', label: 'manager (Accounts)', isPrivileged: true, department: 'Accounts', managed: ['Accounts'], scoped: [ME, 'acc1'], modules: BOTH }),
  fx({ role: 'manager', label: 'manager (no dept)', isPrivileged: true, modules: BOTH }),
  fx({ role: 'user', label: 'user (Sales)', department: 'Sales', modules: BOTH }),
  fx({ role: 'user', label: 'user (Sales) who manages Sales', department: 'Sales', managed: ['Sales'], scoped: [ME, 'rep1'], modules: BOTH }),
  fx({ role: 'marketing', department: 'Marketing', modules: ['leads'] }),
  fx({ role: 'technical-manager', department: 'Robotics', managed: ['Robotics'], scoped: [ME, 'eng1'], modules: ['leads'] }),
  fx({ role: 'team-lead', department: 'AI', modules: ['leads'] }),
  fx({ role: 'engineer', department: 'AV', modules: ['leads'] }),
  fx({ role: 'technician', department: 'AV' }),
  fx({ role: 'backoffice' }),
  fx({ role: 'accounts', department: 'Accounts' }),
  fx({ role: 'hr', department: 'HR' })
];
let current = ROLES[0];

const TEAM = [
  { id: 'rep1', username: 'rep1', name: 'Rep One', email: '', status: 'active', department: 'Sales' },
  { id: 'gem1', username: 'gem1', name: 'Gem One', email: '', status: 'active', department: 'GEM - Sales' }
];
const row = (o: Record<string, unknown>) => ({ get: (k?: unknown) => (typeof k === 'string' ? o[k] : o) });

vi.mock('../../lib/db', () => {
  const m = () => ({ findAll: vi.fn(async () => []), count: vi.fn(async () => 0), findOne: vi.fn(async () => null), findByPk: vi.fn(async () => null) });
  return {
    db: { Lead: m(), LeadAiAssessment: m(), Project: m(), Quotation: m(), User: m(), Role: {}, sequelize: { literal: (s: string) => s } },
    sequelize: {},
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
vi.mock('../../lib/departmentStore', () => ({
  listDepartmentManagers: vi.fn(async () => Object.fromEntries(current.managed.map((d) => [d, [{ username: 'me' }]]))),
  isUserADepartmentManager: vi.fn(async () => current.managed.length > 0),
  departmentsManagedBy: vi.fn(async () => [])
}));
vi.mock('../../lib/roleStore', () => ({
  findRoleByKey: vi.fn(async () => ({ status: 'active', isPrivileged: current.isPrivileged, permissions: { viewAllDepartments: current.viewAll, modules: {} } }))
}));
vi.mock('../../lib/moduleConfigStore', () => ({ isModuleAccessAllowed: vi.fn(async (k: string) => current.modules.includes(k)) }));
vi.mock('../../lib/userStore', () => ({ findUserNameAndDeptByUsername: vi.fn() }));
vi.mock('../../lib/imd/designStore', () => ({ listDesignFollowUps: vi.fn(async () => []) }));
vi.mock('../../lib/leadHandover', () => ({ findHandoverRecipient: vi.fn(), handOverCapturedLead: vi.fn() }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: vi.fn() }));

import { db } from '../../lib/db';
import { isModuleAccessAllowed } from '../../lib/moduleConfigStore';
import { GET as leadsGET } from '../../app/api/leads/route';
import { GET as statsGET } from '../../app/api/leads/stats/route';
import { GET as followUpsGET } from '../../app/api/follow-ups/route';
import { getLead, leadStats, searchLeads } from '../../lib/chat/user/tools/leads';
import { getMyFollowUps, getTeamFollowUps } from '../../lib/chat/user/tools/followUps';
import { checkPageContext } from '../../lib/chat/user/pageContext';
import type { ChatViewer } from '../../lib/chat/user/chatViewer';

const fn = (f: unknown) => f as ReturnType<typeof vi.fn>;
const req = (qs = '') => ({ nextUrl: { searchParams: new URLSearchParams(qs) } }) as never;
const viewer = (): ChatViewer => ({
  userId: ME, username: 'me', name: 'Me', roleKey: current.role, isPrivileged: current.isPrivileged,
  viewAllDepartments: current.viewAll, departmentId: 'd', departmentName: current.department, orgId: 'org-1'
});
const ctx = () => ({ viewer: viewer(), today: '2026-12-26', asOf: 'now' });

/** Every WHERE handed to a model, in order. */
const wheres = (model: 'Lead' | 'Project' | 'Quotation') => fn(db[model].findAll).mock.calls.map((c) => c[0]?.where);
const clear = () => {
  for (const m of [db.Lead, db.Project, db.Quotation, db.LeadAiAssessment]) for (const f of [m.findAll, m.count, m.findOne]) fn(f).mockClear();
};
const untouched = () => {
  for (const m of [db.Lead, db.Project, db.Quotation]) for (const f of [m.findAll, m.count, m.findByPk]) expect(f).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  fn(db.User.findOne).mockImplementation(async () => row({ role: { key: current.role } }));
  fn(db.User.findAll).mockImplementation(async (o: { where?: { department?: unknown } }) => (o.where?.department ? TEAM.map(row) : []));
});

describe.each(ROLES.map((r, i) => [r.label, i] as const))('%s', (_l, i) => {
  beforeEach(() => {
    current = ROLES[i];
  });
  const allowed = (k: string) => ROLES[i].modules.includes(k);

  it('search_leads ≡ GET /api/leads', async () => {
    const queries: [string, Record<string, unknown>][] = [
      ['', {}],
      ['&search=acme&priority=hot&assignee=@mine', { text: 'acme', priority: 'hot', assigned: 'me' }],
      ['&unattended=1', { status: 'unattended' }],
      ['&callOutcome=to-call', { status: 'to_call' }],
      ['&callOutcome=callback-due&assignee=@unassigned', { status: 'callback_due', assigned: 'unassigned' }]
    ];
    for (const [qs, input] of queries) {
      clear();
      expect((await leadsGET(req(`page=1&pageSize=10${qs}`))).status).toBe(200);
      const screen = wheres('Lead');
      const screenCount = fn(db.Lead.count).mock.calls[0][0].where;
      clear();
      const out = await searchLeads.run(ctx(), { limit: 10, ...input } as never);
      if (!allowed('leads')) {
        expect(out.data.noAccess).toBe(true);
        untouched();
        continue;
      }
      expect(wheres('Lead')).toEqual(screen);
      expect(fn(db.Lead.count).mock.calls[0][0].where).toEqual(screenCount);
    }
  });

  it('lead_stats ≡ GET /api/leads/stats', async () => {
    const screen = await (await statsGET(req())).json();
    const screenWhere = wheres('Lead');
    clear();
    const out = await leadStats.run(ctx(), {});
    if (!allowed('leads')) {
      expect(out.data.noAccess).toBe(true);
      return untouched();
    }
    expect(wheres('Lead')).toEqual(screenWhere);
    expect(out.data.total).toBe(screen.total);
  });

  it('get_lead and lead page context use the list filter plus the id', async () => {
    await leadsGET(req('page=1'));
    const scope = fn(db.Lead.count).mock.calls[0][0].where[Op.and as unknown as string][0];
    clear();
    const out = await getLead.run(ctx(), { leadId: LEAD });
    if (!allowed('leads')) {
      expect(out.data.noAccess).toBe(true);
      expect(await checkPageContext(viewer(), { type: 'lead', id: LEAD })).toBeNull();
      return untouched();
    }
    // count → 0: refused without ever loading the record.
    expect(out.data).toEqual({ asOf: 'now', notFound: true });
    expect(db.Lead.findByPk).not.toHaveBeenCalled();
    expect(fn(db.Lead.count).mock.calls[0][0].where).toEqual({ id: LEAD, ...scope });
    expect(await checkPageContext(viewer(), { type: 'lead', id: LEAD })).toBeNull();
  });

  it('get_my_follow_ups ≡ GET /api/follow-ups, own items only', async () => {
    // "today" is the only free input: compare after replacing the screen's real date.
    const real = await (await followUpsGET(req())).json();
    const norm = (o: unknown) => JSON.stringify(o, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries([...Object.entries(v), ...Object.getOwnPropertySymbols(v).map((s) => [String(s), (v as never)[s]])]) : v)).replaceAll(real.date, '2026-12-26');
    const screen = (['Lead', 'Project', 'Quotation'] as const).map((m) => norm(wheres(m)));
    clear();
    const out = await getMyFollowUps.run(ctx(), { limit: 10 });
    if (!allowed('follow-ups')) {
      expect(out.data.noAccess).toBe(true);
      return untouched();
    }
    expect((['Lead', 'Project', 'Quotation'] as const).map((m) => norm(wheres(m)))).toEqual(screen);
    expect(wheres('Project')[0].created_by).toBe(ME);
    for (const w of wheres('Lead')) expect(w.assigned_to_id).toBe(ME);
  });

  it('get_team_follow_ups: never more people than the screen', async () => {
    const people = () => new Set(wheres('Project').map((w) => w.created_by));
    await followUpsGET(req('scope=team'));
    const screen = people();
    clear();
    const out = await getTeamFollowUps.run(ctx(), { limit: 20 });
    const chat = people();
    const expected = !allowed('follow-ups') ? [] : current.viewAll ? ['rep1', 'gem1'] : TEAM.filter((t) => current.managed.includes(t.department)).map((t) => t.id);
    expect([...chat].sort()).toEqual([...expected].sort());
    for (const id of chat) expect(screen.has(id)).toBe(true);
    expect(!!out.data.noAccess).toBe(expected.length === 0);
  });
});

describe('gates, D4 and output fields', () => {
  it('uses the screens’ module keys with the department always passed', async () => {
    current = ROLES[6];
    await searchLeads.run(ctx(), { limit: 5 });
    await getMyFollowUps.run(ctx(), { limit: 5 });
    expect(fn(isModuleAccessAllowed).mock.calls.map((c) => [c[0], c[1].department])).toEqual([['leads', 'Sales'], ['follow-ups', 'Sales']]);
  });

  it('D4: the screen gives an Accounts manager the sales team; chat does not', async () => {
    current = ROLES[4];
    await followUpsGET(req('scope=team'));
    expect(wheres('Project')).toHaveLength(2);
    clear();
    expect((await getTeamFollowUps.run(ctx(), { limit: 20 })).data.noAccess).toBe(true);
    untouched();
  });

  const LEAD_ROW = {
    id: LEAD, name: 'Asha 9876543210', company: 'Acme', city: 'Surat', mobile: '9876543210', alt_mobile: '9123456780', email: 'asha@acme.in',
    company_address: '12 Secret Road', budget: '55 lakh', designation: 'CTO', interests: ['av'], sub_interests: [], follow_up_actions: ['Call'],
    notes: 'Call on +91 98765 43210 or asha@acme.in', call_remark: 'asked for 9123456780', call_outcome: 'callback', callback_at: '2026-12-20',
    called_at: new Date('2026-12-18T05:00:00Z'), priority: 'hot', source: 'manual', lead_source: '', createdAt: new Date('2026-12-01T05:00:00Z'),
    assignee: { username: 'rep1', name: 'Rep One' }, creator: { username: 'rep1' }
  };
  const SECRETS = /9876543210|98765 43210|9123456780|asha@acme|Secret Road|55 lakh|rep1/;

  it('contacts, address, budget and usernames never leave; links are server-built', async () => {
    current = ROLES[0];
    fn(db.Lead.findAll).mockResolvedValueOnce([row(LEAD_ROW)]);
    fn(db.Lead.count).mockResolvedValueOnce(47).mockResolvedValueOnce(1);
    fn(db.Lead.findByPk).mockResolvedValueOnce(row(LEAD_ROW));
    const list = await searchLeads.run(ctx(), { limit: 10 });
    expect(list.data).toMatchObject({ shown: 1, total: 47 });
    expect((list.data.items as Record<string, unknown>[])[0]).toMatchObject({ name: 'Asha [phone]', assignedTo: 'Rep One', href: `/leads?focus=${LEAD}` });
    const one = await getLead.run(ctx(), { leadId: LEAD });
    expect(one.data.lead).toMatchObject({ notes: 'Call on [phone] or [email]', company: 'Acme' });
    expect(JSON.stringify([list.data, one.data])).not.toMatch(SECRETS);
    expect(one.refs).toEqual([{ type: 'lead', id: LEAD, title: 'Asha [phone] · Acme', href: `/leads?focus=${LEAD}` }]);
  });

  it('follow-up sheet drops phones and quotation amounts, and keeps true totals', async () => {
    current = ROLES[6];
    const cb = { id: LEAD, name: 'Asha', company: 'Acme', mobile: '9876543210', callback_at: '2026-12-20', call_remark: 'ring 9876543210' };
    fn(db.Lead.findAll).mockResolvedValueOnce([row(cb), row(cb), row(cb)]);
    fn(db.Quotation.findAll).mockResolvedValueOnce([row({ id: 'q', quotation_number: 'Q-1', client_name: 'Acme', client_company: '', total: 777123, created_at: '2026-01-01' })]);
    const out = await getMyFollowUps.run(ctx(), { limit: 2 });
    expect(out.data).toMatchObject({ total: 4, leadCallbacks: { shown: 2, total: 3 }, quotations: { shown: 1, total: 1 } });
    expect(JSON.stringify(out.data)).not.toMatch(/9876543210|777123/);
  });

  it('date filter covers whole IST days', async () => {
    current = ROLES[0];
    await searchLeads.run(ctx(), { limit: 5, createdFrom: '2026-12-01', createdTo: '2026-12-01' });
    const and = fn(db.Lead.count).mock.calls[0][0].where[Op.and as unknown as string] as Record<string, Record<symbol, Date>>[];
    expect(and[1].createdAt[Op.gte].toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(and[2].createdAt[Op.lt].toISOString()).toBe('2026-12-01T18:30:00.000Z');
  });
});
