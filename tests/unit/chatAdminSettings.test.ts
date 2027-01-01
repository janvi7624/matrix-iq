import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  viewer: null as null | { username: string; role: string; isPrivileged: boolean },
  stored: {} as Record<string, unknown>,
  audit: [] as { remarks: string; by: string }[]
}));
vi.mock('../../lib/chat/orgAiKeys', () => ({ chatEnvFor: async () => ({ env: process.env, ownKeys: false }) }));
vi.mock('../../lib/viewerContext', () => ({ getViewerContext: vi.fn(async () => state.viewer) }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: vi.fn(async (a: never) => void state.audit.push(a)) }));
vi.mock('../../lib/tenant/configOrg', () => ({ configOrgId: async () => 'org' }));
vi.mock('../../lib/tenant/scoping', () => ({ sqlOrgId: async () => 'org' }));
vi.mock('../../lib/db', () => ({
  sequelize: { transaction: (fn: (t: object) => unknown) => fn({ LOCK: { UPDATE: 'UPDATE' } }), query: vi.fn(async () => [{ day: '2026-12-26', messages: 4, refusals: 1, spent_usd: '0.250000' }]) },
  db: {
    AppConfig: {
      findOne: async () => ({
        get: () => state.stored,
        update: async (v: { aiSettings: Record<string, unknown> }) => void (state.stored = v.aiSettings)
      })
    }
  }
}));

import { GET, PATCH } from '../../app/api/admin/ai/chat/route';
import { normalizeAiSettings } from '../../lib/ai/aiSettingsStore';
import { chatGate, userChatGate } from '../../lib/chat/user/providers';
import { chatReadiness } from '../../lib/chat/adminChatSettings';

const admin = { username: 'a', role: 'admin', isPrivileged: true };
const CHAT = {
  userEnabled: true,
  publicEnabled: false,
  modules: { tasks: true, leads: true, projects: true },
  providerOrder: ['anthropic'],
  models: { anthropic: 'm-1' },
  maxOutputTokens: 900,
  publicDailyCapUsd: 2,
  userDailyCapUsd: 3,
  userMessagesPerHour: 10,
  userMessagesPerDay: 50,
  prices: { anthropic: { 'm-1': { inputPerMTok: 1, outputPerMTok: 2 } } }
};
const patch = (body: unknown) => PATCH(new NextRequest('http://localhost/api/admin/ai/chat', { method: 'PATCH', body: JSON.stringify(body) }));
const get = () => GET(new NextRequest('http://localhost/api/admin/ai/chat'));

beforeEach(() => {
  state.viewer = admin;
  state.stored = { enabled: true, retentionDays: 45, internalChatApprovedProviders: ['openai'], chat: structuredClone(CHAT) };
  state.audit = [];
});

describe('who may use /api/admin/ai/chat', () => {
  it.each([
    ['superadmin', true, 200],
    ['admin', true, 200],
    ['manager', true, 403], // privileged, and has manageSettings: still not allowed
    ['user', false, 403]
  ])('%s', async (role, isPrivileged, status) => {
    state.viewer = { username: 'x', role, isPrivileged };
    const before = JSON.stringify(state.stored);
    expect((await get()).status).toBe(status);
    expect((await patch({ userEnabled: false })).status).toBe(status);
    expect(JSON.stringify(state.stored) === before).toBe(status !== 200);
  });
  it('a user who is no longer live gets 401', async () => {
    state.viewer = null;
    expect((await get()).status).toBe(401);
    expect((await patch({ userEnabled: false })).status).toBe(401);
  });
});

describe('PATCH', () => {
  it('changes only the named switch and keeps every other setting', async () => {
    const before = normalizeAiSettings(state.stored);
    expect((await patch({ modules: { leads: false } })).status).toBe(200);
    expect(state.stored).toEqual({ ...before, chat: { ...before.chat, modules: { ...before.chat.modules, leads: false } } });
    expect(before.chat.modules).toMatchObject({ tasks: true, leads: true, projects: true, quotations: false, payments: false }); // a new module starts off
  });
  it('writes one readable audit line, and none when nothing changed', async () => {
    await patch({ userEnabled: true });
    expect(state.audit).toHaveLength(0);
    await patch({ userEnabled: false, modules: { tasks: false }, userDailyCapUsd: 5 });
    expect(state.audit).toHaveLength(1);
    expect(state.audit[0]).toMatchObject({ by: 'a', remarks: 'chat.userEnabled: true -> false; chat.userDailyCapUsd: 3 -> 5; chat.modules.tasks: true -> false' });
  });
  it.each([
    { publicEnabled: 'yes' },
    { publicDailyCapUsd: -1 },
    { publicChatApprovedProviders: ['anthropic'] },
    { providerOrder: ['groq'] },
    { models: { groq: 'x' } },
    { internalChatApprovedProviders: ['anthropic'] },
    { modules: { billing: true } },
    { userEnabled: 'yes' },
    { userMessagesPerHour: 0 },
    { userMessagesPerDay: 1.5 },
    { userDailyCapUsd: -1 },
    null,
    []
  ])('refuses %j and saves nothing', async (body) => {
    const before = JSON.stringify(state.stored);
    expect((await patch(body)).status).toBe(400);
    expect(JSON.stringify(state.stored)).toBe(before);
  });
});

describe('GET', () => {
  it('returns switches, readiness and totals, and nothing about providers', async () => {
    const body = await (await get()).json();
    expect(Object.keys(body).sort()).toEqual(['readiness', 'switches', 'today', 'usage', 'usdToInrRate', 'website']);
    expect(body.website).toBe(false); // only the organization that runs the website
    expect(Object.keys(body.switches).sort()).toEqual(['modules', 'userDailyCapUsd', 'userEnabled', 'userMessagesPerDay', 'userMessagesPerHour'].concat('publicDailyCapUsd', 'publicEnabled').sort());
    expect(body.usage).toEqual([{ day: '2026-12-26', calls: 4, refusals: 1, spentUsd: 0.25 }]);
  });
});

describe('chatReadiness', () => {
  const ai = (chat: object, rest: object = {}) => normalizeAiSettings({ chat: { ...CHAT, ...chat }, ...rest });
  const PRICE = { inputPerMTok: 1, outputPerMTok: 2 };
  const approved = { internalChatApprovedProviders: ['anthropic'] };
  const dev = { NODE_ENV: 'development', CHAT_STUB_PROVIDER: 'true' };

  it('no approved provider: built-in answers, and what AI still needs', () => {
    expect(chatReadiness(ai({}), {})).toMatchObject({ buttonShown: true, builtIn: true, testOnly: false, problems: ['no_provider'] });
  });
  it('test provider only: shown, marked as a test; never in production', () => {
    expect(chatReadiness(ai({}), dev)).toMatchObject({ buttonShown: true, testOnly: true, problems: [] });
    expect(chatReadiness(ai({}), { ...dev, NODE_ENV: 'production' })).toMatchObject({ builtIn: true, testOnly: false });
  });
  it('approved provider: names what is still missing', () => {
    expect(chatReadiness(ai({ userDailyCapUsd: 0, models: {}, prices: {} }, approved), {}).problems).toEqual(['no_model', 'no_key', 'no_pricing', 'no_budget']);
    expect(chatReadiness(ai({}, approved), { ANTHROPIC_API_KEY: 'test' })).toMatchObject({ buttonShown: true, builtIn: false, testOnly: false, problems: [] });
  });
  it('one provider must have everything: two half-ready providers are not usable', () => {
    const half = ai({ models: { anthropic: 'm', openai: 'n' }, prices: { openai: { n: PRICE } } }, { internalChatApprovedProviders: ['anthropic', 'openai'] });
    // Anthropic has the key, OpenAI has the price.
    expect(chatReadiness(half, { ANTHROPIC_API_KEY: 'test' })).toMatchObject({ builtIn: true, testOnly: false, problems: ['no_pricing'] });
  });
  it('a ready provider that is not approved does not count, and neither does a public-chat approval', () => {
    const ready = { publicChatApprovedProviders: ['anthropic'], realLeadDataApprovedProviders: ['anthropic'] };
    expect(chatReadiness(ai({}, ready), { ANTHROPIC_API_KEY: 'test' }).problems).toEqual(['no_provider']);
  });
  it.each(['no_model', 'no_key', 'no_pricing', 'no_budget'])('missing only %s: built-in answers', (gap) => {
    const s = ai({ ...(gap === 'no_model' && { models: {} }), ...(gap === 'no_pricing' && { prices: {} }), ...(gap === 'no_budget' && { userDailyCapUsd: 0 }) }, approved);
    expect(chatReadiness(s, gap === 'no_key' ? {} : { ANTHROPIC_API_KEY: 'test' })).toMatchObject({ buttonShown: true, builtIn: true, testOnly: false, problems: gap === 'no_model' ? ['no_model', 'no_pricing'] : [gap] }); // a price belongs to a model
  });
  it('no module on: hidden, even with a usable provider', () => {
    expect(chatReadiness(ai({ modules: {} }, approved), { ANTHROPIC_API_KEY: 'test' })).toMatchObject({ buttonShown: false, problems: ['no_module'] });
  });
  it('built-in answers never open the website assistant, and never when staff chat is off', () => {
    expect(chatGate(ai({ publicEnabled: true }), 'public', {})).toMatchObject({ open: false, builtIn: false });
    expect(userChatGate(ai({ userEnabled: false }), {})).toMatchObject({ open: false, builtIn: false });
  });
  it('unusable providers are never handed to the reply; the rest keep the try order', () => {
    const both = ai({ providerOrder: ['openai', 'anthropic'], models: { anthropic: 'm', openai: 'n' }, prices: { anthropic: { m: PRICE }, openai: { n: PRICE } } }, { internalChatApprovedProviders: ['anthropic', 'openai'] });
    const names = (env: object) => userChatGate(both, env as never).providers.map((p) => p.name);
    expect(names({ ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'b' })).toEqual(['openai', 'anthropic']);
    expect(names({ ANTHROPIC_API_KEY: 'a' })).toEqual(['anthropic']);
  });
  it('no price for THIS model is no price; a lead analysis price does not count', () => {
    const priced = { ...approved, pricing: { anthropic: PRICE } };
    expect(chatReadiness(ai({ models: { anthropic: 'm-2' } }, priced), { ANTHROPIC_API_KEY: 'test' }).problems).toEqual(['no_pricing']);
  });
  it('website AI has its own switch, approval and limit', () => {
    const key = { ANTHROPIC_API_KEY: 'test' };
    const pub = { publicChatApprovedProviders: ['anthropic'] };
    expect(chatReadiness(ai({ publicEnabled: true }, approved), key).publicProblems).toEqual(['no_provider']); // a staff approval does not count
    expect(chatReadiness(ai({ publicEnabled: true, publicDailyCapUsd: 0 }, pub), key).publicProblems).toEqual(['no_budget']);
    expect(chatReadiness(ai({}, pub), key).publicProblems).toEqual(['off']);
    expect(chatReadiness(ai({ publicEnabled: true, userEnabled: false, modules: {} }, pub), key).publicProblems).toEqual([]);
  });
  it('off, with no module', () => {
    expect(chatReadiness(ai({ userEnabled: false, modules: {} }), dev)).toMatchObject({ buttonShown: false, problems: ['off', 'no_module'] });
  });
});
