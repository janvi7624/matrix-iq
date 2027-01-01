import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Platform → Organizations → Chatbot: PATCH changes ONE organization's
// settings row, and only the on/off switch and the modules.

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GONE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const st = vi.hoisted(() => ({
  viewer: null as null | { id: string; email: string; role: string },
  rows: {} as Record<string, Record<string, unknown>>,
  audit: [] as { organizationId: string; action: string; details: { changes: string[] } }[]
}));
vi.mock('../../lib/chat/orgAiKeys', () => ({ chatEnvFor: async () => ({ env: process.env, ownKeys: false }) }));
vi.mock('../../lib/platform/viewer', () => ({
  PLATFORM_PERMISSIONS: {},
  getPlatformViewer: async () => st.viewer,
  platformCan: (v: { role: string }, permission: string) => permission === 'manageOrganizations' && ['owner', 'admin'].includes(v.role)
}));
vi.mock('../../lib/platform/store', () => ({
  findOrganization: async (id: string) => (id === GONE ? { id, status: 'deleted' } : st.rows[id] ? { id, status: 'active' } : null),
  logPlatformAction: async (a: never) => void st.audit.push(a)
}));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));
vi.mock('../../lib/appConfigStore', () => ({ getAppConfig: async () => ({}) }));
vi.mock('../../lib/db', () => ({
  isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v),
  sequelize: { transaction: (fn: (t: object) => unknown) => fn({ LOCK: { UPDATE: 'UPDATE' } }) },
  db: {
    AppConfig: {
      findOne: async ({ where }: { where: { organization_id: string } }) => ({
        get: () => st.rows[where.organization_id],
        update: async (v: { aiSettings: Record<string, unknown> }) => void (st.rows[where.organization_id] = v.aiSettings)
      })
    }
  }
}));

import { PATCH } from '../../app/api/platform/organizations/[id]/chatbot/route';
import { loadOrgChat } from '../../lib/platform/orgChat';

const patch = (id: string, body: unknown) => PATCH(new NextRequest('http://localhost/x', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const chatOf = (id: string) => st.rows[id].chat as { userEnabled: boolean; userDailyCapUsd: number; modules: Record<string, boolean> };
const SAVED = { retentionDays: 45, internalChatApprovedProviders: ['openai'], chat: { userEnabled: false, userDailyCapUsd: 3, modules: { tasks: true } } };

beforeEach(() => {
  st.viewer = { id: 'p', email: 'p@example.test', role: 'owner' };
  st.rows = { [A]: structuredClone(SAVED), [B]: structuredClone(SAVED) };
  st.audit = [];
});

describe('PATCH /api/platform/organizations/[id]/chatbot', () => {
  it('turns the chatbot on for that organization only, and keeps every other setting', async () => {
    const response = await patch(A, { userEnabled: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ enabled: true, buttonShown: true });
    expect(chatOf(A)).toMatchObject({ userEnabled: true, userDailyCapUsd: 3, modules: { tasks: true, leads: false } });
    expect(st.rows[A]).toMatchObject({ retentionDays: 45, internalChatApprovedProviders: ['openai'] });
    expect(st.rows[B]).toEqual(SAVED);
    expect((await loadOrgChat(A)).enabled).toBe(true);
    expect((await loadOrgChat(B)).enabled).toBe(false);
  });

  it('changes single modules and records what changed', async () => {
    await patch(A, { modules: { leads: true } });
    expect(chatOf(A).modules).toMatchObject({ tasks: true, leads: true });
    expect(st.audit).toMatchObject([{ organizationId: A, action: 'Chatbot settings updated', details: { changes: ['chat.modules.leads: false -> true'] } }]);
    await patch(A, { modules: { leads: true } });
    expect(st.audit).toHaveLength(1);
  });

  it('says the button is hidden while no module is on', async () => {
    const body = await (await patch(A, { userEnabled: true, modules: { tasks: false } })).json();
    expect(body).toMatchObject({ enabled: true, buttonShown: false });
    expect(body.problems).toContain('no_module');
  });

  it('refuses limits, the public website switch, providers, unknown modules and empty bodies', async () => {
    for (const body of [{ userDailyCapUsd: 9 }, { userEnabled: true, publicEnabled: true }, { internalChatApprovedProviders: ['openai'] }, { modules: { nope: true } }, { userEnabled: 'yes' }, {}, null]) expect((await patch(A, body)).status).toBe(400);
    expect(st.rows[A]).toEqual(SAVED);
  });

  it('refuses people without the permission, unknown and deleted organizations', async () => {
    expect((await patch(GONE, { userEnabled: true })).status).toBe(409);
    expect((await patch('dddddddd-dddd-4ddd-8ddd-dddddddddddd', { userEnabled: true })).status).toBe(404);
    expect((await patch('nope', { userEnabled: true })).status).toBe(404);
    st.viewer = { id: 's', email: 's@example.test', role: 'support' };
    expect((await patch(A, { userEnabled: true })).status).toBe(403);
    st.viewer = null;
    expect((await patch(A, { userEnabled: true })).status).toBe(401);
    expect(st.rows[A]).toEqual(SAVED);
  });
});
