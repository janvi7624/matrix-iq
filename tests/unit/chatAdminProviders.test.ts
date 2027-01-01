import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ role: 'superadmin' as string | null, stored: {} as Record<string, unknown>, audit: [] as string[], auditFails: false }));
vi.mock('../../lib/chat/orgAiKeys', () => ({ chatEnvFor: async () => ({ env: process.env, ownKeys: false }) }));
vi.mock('../../lib/viewerContext', () => ({ getViewerContext: vi.fn(async () => (state.role ? { username: 'boss', role: state.role, isPrivileged: true } : null)) }));
vi.mock('../../lib/tenant/configOrg', () => ({ configOrgId: async () => 'org' }));
vi.mock('../../lib/auditLogStore', () => ({
  logAudit: vi.fn(),
  logAuditOrThrow: vi.fn(async (a: { remarks: string }) => {
    if (state.auditFails) throw new Error('audit down');
    state.audit.push(a.remarks);
  })
}));
vi.mock('../../lib/db', () => ({
  sequelize: {
    // Rolls back like a real transaction.
    transaction: async (fn: (t: object) => Promise<unknown>) => {
      const before = state.stored;
      try {
        return await fn({ LOCK: { UPDATE: 'UPDATE' } });
      } catch (e) {
        state.stored = before;
        throw e;
      }
    }
  },
  db: { AppConfig: { findOne: async () => ({ get: () => state.stored, update: async (v: { aiSettings: Record<string, unknown> }) => void (state.stored = v.aiSettings) }) } }
}));

import { GET, PATCH } from '../../app/api/admin/ai/chat-providers/route';
import { PATCH as PATCH_SETTINGS } from '../../app/api/admin/ai/settings/route';
import { normalizeAiSettings } from '../../lib/ai/aiSettingsStore';
import { AI_SETTINGS_DEFAULTS } from '../../lib/ai/types';
import { approvalNotice } from '../../lib/chat/providerDisclosure';

const send = (h: typeof PATCH, body: unknown) => h(new NextRequest('http://localhost/x', { method: 'PATCH', body: JSON.stringify(body) }));
const patch = (body: unknown) => send(PATCH, body);
const get = () => GET(new NextRequest('http://localhost/x'));
const saved = () => normalizeAiSettings(state.stored);

beforeEach(() => {
  Object.assign(state, { role: 'superadmin', stored: { retentionDays: 45, chat: { userEnabled: true, userDailyCapUsd: 3 } }, audit: [], auditFails: false });
  vi.unstubAllEnvs();
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  vi.stubEnv('OPENAI_API_KEY', '');
});

it('nothing is approved or filled in by default', () => {
  const d = AI_SETTINGS_DEFAULTS;
  expect([d.internalChatApprovedProviders, d.publicChatApprovedProviders, d.pricing, d.chat.prices, d.chat.models, d.chat.providerOrder]).toEqual([[], [], {}, {}, {}, []]);
});

describe('who', () => {
  it.each([['superadmin', 200, 200], ['admin', 200, 200], ['manager', 403, 403], ['user', 403, 403], [null, 401, 401]])('%s: view %i, change %i', async (role, view, change) => {
    state.role = role;
    const res = await get();
    expect(res.status).toBe(view);
    expect((await patch({ provider: 'openai', staffApproved: true, confirmed: 'staff' })).status).toBe(change);
    expect(saved().internalChatApprovedProviders).toEqual(change === 200 ? ['openai'] : []);
  });
  it.each(['admin', 'superadmin'])('%s: the general settings API changes no chat provider setting', async (role) => {
    const before = saved();
    state.role = role;
    const P = { inputPerMTok: 1, outputPerMTok: 1 };
    const chat = { userEnabled: false, publicEnabled: true, modules: { leads: true }, models: { openai: 'x' }, prices: { openai: { x: P } }, providerOrder: ['openai'], maxOutputTokens: 8000, userDailyCapUsd: 99 };
    expect((await send(PATCH_SETTINGS, { retentionDays: 30, chat, prices: chat.prices, models: chat.models, providerOrder: ['openai'], internalChatApprovedProviders: ['openai'], publicChatApprovedProviders: ['openai'] })).status).toBe(200);
    expect(saved()).toEqual({ ...before, retentionDays: 30 });
  });
  it('lead analysis prices: an admin sets them as before, and they are not chat prices', async () => {
    state.role = 'admin';
    const P = { inputPerMTok: 1, outputPerMTok: 1 };
    expect((await send(PATCH_SETTINGS, { pricing: { anthropic: P } })).status).toBe(200);
    expect(saved()).toMatchObject({ pricing: { anthropic: P }, chat: { prices: {} } });
  });
  it('an admin cannot slip an approval in through the general settings API', async () => {
    state.role = 'admin';
    expect((await send(PATCH_SETTINGS, { retentionDays: 30, internalChatApprovedProviders: ['openai'], publicChatApprovedProviders: ['openai'], chat: { models: { openai: 'x' }, providerOrder: ['openai'] } })).status).toBe(200);
    expect(saved()).toMatchObject({ retentionDays: 30, pricing: {}, internalChatApprovedProviders: [], publicChatApprovedProviders: [], chat: { models: {}, providerOrder: [] } });
  });
});

describe('PATCH', () => {
  it('approving needs the confirmation for that same use; removing does not', async () => {
    for (const body of [
      { provider: 'anthropic', staffApproved: true },
      { provider: 'anthropic', staffApproved: true, confirmed: 'public' },
      { provider: 'anthropic', publicApproved: true, confirmed: 'staff' },
      { provider: 'anthropic', staffApproved: true, publicApproved: true, confirmed: 'staff' }
    ]) expect((await patch(body)).status).toBe(400);
    expect((await patch({ provider: 'anthropic', staffApproved: true, confirmed: 'staff' })).status).toBe(200);
    expect(saved()).toMatchObject({ internalChatApprovedProviders: ['anthropic'], publicChatApprovedProviders: [], realLeadDataApprovedProviders: [] });
    expect((await patch({ provider: 'anthropic', staffApproved: false })).status).toBe(200);
    expect(saved().internalChatApprovedProviders).toEqual([]);
  });

  it.each([
    { provider: 'groq', staffApproved: true, confirmed: 'staff' },
    { provider: 'groq', model: 'x' },
    { order: ['groq', 'openai'] },
    { order: ['openai'] },
    { order: ['openai', 'openai'] },
    { provider: 'openai', apiKey: 'sk-secret' },
    { provider: 'openai', price: { inputPerMTok: 0, outputPerMTok: 2 } },
    { provider: 'openai', price: { inputPerMTok: 1 } },
    { provider: 'openai', model: 'a b<script>' },
    null
  ])('refuses %j', async (body) => {
    const before = JSON.stringify(state.stored);
    expect((await patch(body)).status).toBe(400);
    expect(JSON.stringify(state.stored)).toBe(before);
  });

  it('model, price and order change only themselves, and are audited readably', async () => {
    await patch({ provider: 'openai', model: 'm-1', price: { inputPerMTok: 1.5, outputPerMTok: 6 } });
    await patch({ order: ['openai', 'anthropic'] });
    await patch({ provider: 'openai', staffApproved: true, confirmed: 'staff' });
    await patch({ provider: 'openai', staffApproved: true, confirmed: 'staff' }); // no change, no entry
    expect(saved()).toMatchObject({ retentionDays: 45, pricing: {}, chat: { prices: { openai: { 'm-1': { inputPerMTok: 1.5, outputPerMTok: 6 } } }, userEnabled: true, userDailyCapUsd: 3, models: { openai: 'm-1' }, providerOrder: ['openai', 'anthropic'] } });
    expect(state.audit).toEqual([
      'OpenAI model: none -> m-1; OpenAI price per 1M tokens: none -> $1.5 in / $6 out',
      'try order: not set -> openai, anthropic',
      'OpenAI approved for staff chat: no -> yes; data notice confirmed'
    ]);
    await patch({ provider: 'openai', model: '', price: null });
    expect(saved()).toMatchObject({ pricing: {}, chat: { models: {}, prices: { openai: { 'm-1': { inputPerMTok: 1.5, outputPerMTok: 6 } } } } });
  });

  it('each model has its own price; a price needs a model; lead analysis prices never move', async () => {
    const lead = { openai: { inputPerMTok: 9, outputPerMTok: 9 } };
    state.stored = { ...state.stored, pricing: lead };
    const A = { inputPerMTok: 1, outputPerMTok: 2 };
    const B = { inputPerMTok: 3, outputPerMTok: 4 };
    expect((await patch({ provider: 'openai', price: A })).status).toBe(400);
    await patch({ provider: 'openai', model: 'a', price: A });
    await patch({ provider: 'openai', model: 'b' });
    const row = async () => ((await (await get()).json()).providers as { name: string; price: unknown; gaps: string[] }[]).find((r) => r.name === 'openai')!;
    expect(await row()).toMatchObject({ price: null, gaps: expect.arrayContaining(['no_pricing']) });
    await patch({ provider: 'openai', price: B });
    expect(saved()).toMatchObject({ pricing: lead, chat: { prices: { openai: { a: A, b: B } } } });
    await patch({ provider: 'openai', price: null });
    expect(saved().chat.prices).toEqual({ openai: { a: A } });
    expect(saved().pricing).toEqual(lead);
  });

  it('maximum answer length: admin or superadmin, within limits, audited', async () => {
    for (const bad of [99, 8001, 500.5, '900']) expect((await patch({ maxOutputTokens: bad })).status).toBe(400);
    expect((await patch({ maxOutputTokens: 900 })).status).toBe(200);
    expect(saved().chat).toMatchObject({ maxOutputTokens: 900, userEnabled: true });
    expect(state.audit).toEqual(['maximum answer length (tokens): 1500 -> 900']);
    expect((await (await get()).json()).maxOutputTokens).toBe(900);
    state.role = 'manager';
    expect((await patch({ maxOutputTokens: 200 })).status).toBe(403);
    expect(saved().chat.maxOutputTokens).toBe(900);
    state.role = 'admin';
    expect((await patch({ maxOutputTokens: 200 })).status).toBe(200);
    expect(saved().chat.maxOutputTokens).toBe(200);
  });

  it('no audit entry, no change', async () => {
    state.auditFails = true;
    expect((await patch({ provider: 'openai', staffApproved: true, confirmed: 'staff' })).status).toBe(500);
    expect(saved().internalChatApprovedProviders).toEqual([]);
  });
});

it('keys: only found or missing, never the value', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-very-secret');
  const text = await (await get()).text();
  expect(text).not.toContain('sk-very-secret');
  expect(JSON.parse(text).providers.map((p: { name: string; keyFound: boolean }) => [p.name, p.keyFound])).toEqual([['anthropic', true], ['openai', false]]);
});

it('the notice names the provider and the data', () => {
  expect(approvalNotice('openai', 'staff')).toMatch(/OpenAI.*exactly as typed.*leads.*project values/);
  expect(approvalNotice('anthropic', 'public')).toMatch(/visitors.*Anthropic.*No MatrixIQ records are sent/);
});
