import { beforeEach, describe, expect, it, vi } from 'vitest';

// look_up: every screen beyond tasks, leads and projects, read as the person.

const s = vi.hoisted(() => ({ modules: [] as string[], stakeholder: false, poTeam: false, calls: [] as string[], cookies: [] as (string | null)[], answer: { status: 200, body: [] as unknown } }));
vi.mock('../../lib/moduleConfigStore', () => ({
  isModuleAccessAllowed: vi.fn(async (k: string, v: { isPartnerStakeholder?: boolean }) => (k === 'partner-workspace' ? !!v.isPartnerStakeholder : s.modules.includes(k)))
}));
vi.mock('../../lib/departmentStore', () => ({ isUserADepartmentManager: async () => false, departmentsManagedBy: async () => [] }));
vi.mock('../../lib/teamTasksAccess', () => ({ requireTeamTasksModule: async () => false }));
vi.mock('../../lib/partnerWorkspaceAccess', () => ({ resolvePartnerStakeholder: async () => s.stakeholder }));
vi.mock('../../lib/poRegisterGuard', () => ({ canUsePoRegister: async () => s.poTeam }));
vi.mock('../../lib/db', () => ({ db: {}, sequelize: {} }));
const route = () => ({
  GET: async (r: { nextUrl: URL; headers: Headers }) => {
    s.calls.push(r.nextUrl.pathname + r.nextUrl.search);
    s.cookies.push(r.headers.get('cookie'));
    return Response.json(s.answer.body, { status: s.answer.status });
  }
});
vi.mock('@/app/api/quotations/mine/route', () => route());
vi.mock('@/app/api/reimbursement/route', () => route());
vi.mock('@/app/api/accounts/payments/route', () => route());

import { CHAT_SCREEN_KEYS, CHAT_SCREENS, moduleSwitches } from '../../lib/chat/screens';
import { lookUp, lookUpTool } from '../../lib/chat/user/tools/lookUp';
import { monthsBetween, SCREEN_READERS } from '../../lib/chat/user/tools/screenReaders';
import { openChatModules } from '../../lib/chat/user/tools/moduleGate';
import { hiddenAnswers, offeredTools } from '../../lib/chat/user/savedAnswers';
import { resolveRecords } from '../../lib/chat/user/records';
import { chatTopics, outOfScopeReply } from '../../lib/chat/user/scope';
import { userSystemPrompt } from '../../lib/chat/user/systemPrompt';
import { latestReferences } from '../../lib/chat/user/history';
import type { ToolContext } from '../../lib/chat/user/tools/types';

const viewer = { userId: 'u', username: 'priya', name: 'Priya', roleKey: 'user', isPrivileged: false, viewAllDepartments: false, departmentId: 'd', departmentName: 'Sales', orgId: 'o' };
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({ viewer, today: '2026-12-28', asOf: 'now', session: { cookie: 'sid=1', role: 'user' }, ...over });
const Q = (n: number, o: object = {}) => ({
  id: `q${n}`, quotation_number: `NT-${n}`, created_at: `2026-12-${10 + n}T05:00:00Z`, client_name: `Client ${n}`, client_company: 'Acme', client_phone: '9876543210', client_email: 'x@y.com', client_address: '12 Road',
  products_summary: 'LED wall, call 98765 43210', total: 1000 * n, status: 'sent', prepared_by: 'Priya', ...o
});

beforeEach(() => {
  Object.assign(s, { modules: ['my-quotations'], stakeholder: false, poTeam: false, calls: [], cookies: [], answer: { status: 200, body: [Q(1), Q(2), Q(3, { status: 'follow_up', client_company: 'Zenith' })] } });
});

describe('access', () => {
  it('reads the screen through its own route, with the person’s own session', async () => {
    const out = await lookUp(ctx(), { screen: 'quotations', limit: 10 });
    expect(s.calls).toEqual(['/api/quotations/mine']);
    expect(s.cookies).toEqual(['sid=1']);
    expect(out.data).toMatchObject({ screen: 'Quotations', shown: 3, total: 3 });
  });
  it.each([
    ['the module is closed to them', () => void (s.modules = []), ctx()],
    ['their role changed after sign-in', () => {}, ctx({ session: { cookie: 'sid=1', role: 'admin' } })],
    ['there is no session', () => {}, ctx({ session: undefined })]
  ])('no access and nothing is read when %s', async (_why, arrange, c) => {
    arrange();
    const out = await lookUp(c, { screen: 'quotations', limit: 10 });
    expect(out.data).toEqual({ asOf: 'now', screen: 'Quotations', noAccess: true });
    expect(out.refs).toEqual([]);
    expect(s.calls).toEqual([]);
  });
  it.each([401, 403])('the screen itself says %i: no access', async (status) => {
    s.answer = { status, body: { error: 'Forbidden: Ravi only' } };
    expect(JSON.stringify(await lookUp(ctx(), { screen: 'quotations', limit: 10 }))).not.toContain('Ravi');
  });
  it('a screen that fails is an error, not an empty list', async () => {
    s.answer = { status: 500, body: {} };
    await expect(lookUp(ctx(), { screen: 'quotations', limit: 10 })).rejects.toThrow();
    s.answer = { status: 200, body: { unexpected: true } };
    await expect(lookUp(ctx(), { screen: 'quotations', limit: 10 })).rejects.toThrow();
  });
  it('needs the admin switch AND the person’s module; the AI is told of nothing else', async () => {
    s.modules = ['my-quotations', 'accounts-payments'];
    const enabled = moduleSwitches({ quotations: true, travel: true });
    const open = await openChatModules(viewer, enabled);
    expect(open).toEqual(['quotations', 'module-guide']);
    const [tool] = offeredTools(enabled, open);
    expect(tool.name).toBe('look_up');
    expect(tool.schema.safeParse({ screen: 'quotations' }).success).toBe(true);
    for (const screen of ['payments', 'travel', 'users']) expect(tool.schema.safeParse({ screen }).success).toBe(false);
    expect(offeredTools(moduleSwitches(), open).map((t) => t.name)).toEqual(['find_module']);
    expect(lookUpTool(['leads', 'my-tasks'])).toBeNull();
  });
  it('the PO Register needs its own team as well as the module', async () => {
    s.modules = ['po-register'];
    expect(await openChatModules(viewer, moduleSwitches({ po_register: true }))).toEqual([]);
    s.poTeam = true;
    expect(await openChatModules(viewer, moduleSwitches({ po_register: true }))).toEqual(['po_register', 'module-guide']);
  });
  it('a screen that is not set up for them says so', async () => {
    s.answer = { status: 409, body: {} };
    expect((await lookUp(ctx(), { screen: 'quotations', limit: 10 })).data).toMatchObject({ notSetUp: true, total: 0 });
  });
  it('partners open by involvement', async () => {
    expect(await openChatModules(viewer, moduleSwitches({ partners: true }))).toEqual([]);
    s.stakeholder = true;
    expect(await openChatModules(viewer, moduleSwitches({ partners: true }))).toEqual(['partners', 'module-guide']);
  });
});

describe('what is sent', () => {
  const NEVER = /phone|mobile|e?mail|address|gst|pan_|pannumber|bank|ifsc|password|basePrice|budget|markup|reference|attach|document|file_|url|weblink|web_|reward_amount|username|created_by$|remarks_json|terms$/i;
  it.each(CHAT_SCREEN_KEYS)('%s: only allowlisted fields, never a private one', (key) => {
    const read: string[] = [];
    const row = new Proxy({}, { get: (_t, k) => (read.push(String(k)), undefined) });
    for (const f of Object.values(SCREEN_READERS[key].fields)) f(row);
    expect(read.length).toBeGreaterThan(1);
    expect(read.filter((k) => NEVER.test(k) && k !== 'payment_terms')).toEqual([]);
    const { date, status, sum = [] } = SCREEN_READERS[key];
    for (const f of [date, status, ...sum]) if (f) expect(SCREEN_READERS[key].fields).toHaveProperty(f);
  });
  it('drops contacts and hides numbers inside text', async () => {
    const sent = JSON.stringify((await lookUp(ctx(), { screen: 'quotations', limit: 10 })).data);
    expect(sent).not.toMatch(/98765|x@y|12 Road/);
    expect(sent).toContain('LED wall, call [phone]');
  });
  it('a hidden field cannot be searched for either', async () => {
    expect((await lookUp(ctx(), { screen: 'quotations', query: '9876543210', limit: 10 })).data).toMatchObject({ total: 0 });
  });
});

describe('answers', () => {
  it('filters, counts by status and adds up ALL matches, not only those listed', async () => {
    const out = await lookUp(ctx(), { screen: 'quotations', limit: 1 });
    expect(out.data).toMatchObject({ shown: 1, total: 3, statusCounts: { sent: 2, follow_up: 1 }, sumInr: { total: 6000 } });
    expect((out.data.items as { number: string }[])[0].number).toBe('NT-3'); // newest first
    expect((await lookUp(ctx(), { screen: 'quotations', query: 'zenith', limit: 5 })).data).toMatchObject({ total: 1, sumInr: { total: 3000 } });
    expect((await lookUp(ctx(), { screen: 'quotations', status: 'Follow up', limit: 5 })).data).toMatchObject({ total: 1, statusCounts: { sent: 2 } });
    expect((await lookUp(ctx(), { screen: 'quotations', from: '2026-12-12', to: '2026-12-12', limit: 5 })).data).toMatchObject({ total: 1 });
  });
  it('a screen that shows one month: this month, or each month asked for', async () => {
    s.modules = ['reimbursement'];
    s.answer.body = { records: [{ date: '2026-12-02', amount: 50 }] };
    const out = await lookUp(ctx(), { screen: 'reimbursements', limit: 5 });
    expect(s.calls).toEqual(['/api/reimbursement?year=2026&month=12']);
    expect(out.data).toMatchObject({ period: { from: '2026-12-01', to: '2026-12-28' }, sumInr: { amount: 50 } });
    expect(monthsBetween('2026-11-15', '2027-01-02')).toEqual([[2026, 11], [2026, 12], [2027, 1]]);
    expect(monthsBetween('2020-01-01', '2026-12-28')).toHaveLength(12);
  });
  it('payments: reads every page before adding up', async () => {
    s.modules = ['accounts-payments'];
    s.answer.body = { items: [{ amount: 10, status: 'pending' }], total: 2 };
    expect((await lookUp(ctx(), { screen: 'payments', limit: 5 })).data).toMatchObject({ total: 2, sumInr: { amount: 20 } });
    expect(s.calls).toHaveLength(2);
  });
});

describe('saved chats', () => {
  it('losing one screen hides only the answers that used it', () => {
    const saved = [{ role: 'assistant' as const, tools_used: [{ name: 'look_up:quotations' }] }, { role: 'assistant' as const, tools_used: [{ name: 'look_up:payments' }] }];
    expect(hiddenAnswers(saved, offeredTools(moduleSwitches({ quotations: true }), ['quotations']))).toEqual([false, true]);
  });
  it('the link to the screen is checked again, and is not "the first one"', async () => {
    const ref = { type: 'screen' as const, id: 'quotations' };
    expect([...(await resolveRecords(viewer, [ref, { type: 'screen', id: 'nope' }])).values()]).toEqual([{ ...ref, title: 'Open Quotations', href: '/my-quotations' }]);
    s.modules = [];
    expect((await resolveRecords(viewer, [ref])).size).toBe(0);
    expect(latestReferences([{ role: 'assistant', content: 'x', scope: 'f', refs: [ref] }], 'f')).toEqual([]);
  });
});

describe('words', () => {
  it('names every topic to the AI, and only the first ones to a person', () => {
    const open = ['my-tasks', ...CHAT_SCREEN_KEYS];
    expect(chatTopics(open, 'en').split(', ')).toHaveLength(open.length);
    expect(outOfScopeReply(open, 'en')).toContain(`and ${open.length - 8} more.`);
    expect(userSystemPrompt({ name: 'P', today: '2026-12-28', language: 'en', locale: 'en', open: ['quotations'] })).toContain('sumInr');
    expect(userSystemPrompt({ name: 'P', today: '2026-12-28', language: 'en', locale: 'en', open: ['leads'] })).not.toContain('look_up');
  });
  it('every screen links to a page of this app and has a name in all three languages', () => {
    for (const d of Object.values(CHAT_SCREENS)) {
      expect(d.href).toMatch(/^\/[a-z]/);
      expect(Object.values(d.topic).every(Boolean)).toBe(true);
    }
  });
});
