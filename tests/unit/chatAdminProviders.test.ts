import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ role: 'superadmin' as string | null, stored: {} as Record<string, unknown>, audit: [] as string[], auditFails: false }));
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
  expect([d.internalChatApprovedProviders, d.publicChatApprovedProviders, d.pricing, d.chat.models, d.chat.providerOrder]).toEqual([[], [], {}, {}, []]);
});

describe('who', () => {
  it.each([['superadmin', 200, 200], ['admin', 200, 403], ['manager', 403, 403], ['user', 403, 403], [null, 401, 401]])('%s: view %i, change %i', async (role, view, change) => {
    state.role = role;
    const res = await get();
    expect(res.status).toBe(view);
    if (view === 200) expect((await res.json()).canEdit).toBe(role === 'superadmin');
    expect((await patch({ provider: 'openai', staffApproved: true, confirmed: 'staff' })).status).toBe(change);
    expect(saved().internalChatApprovedProviders).toEqual(change === 200 ? ['openai'] : []);
  });
  it('an admin cannot set prices, or slip an approval in, through the general settings API', async () => {
    state.role = 'admin';
    expect((await send(PATCH_SETTINGS, { pricing: { anthropic: { inputPerMTok: 1, outputPerMTok: 1 } } })).status).toBe(403);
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
    expect(saved()).toMatchObject({ retentionDays: 45, pricing: { openai: { inputPerMTok: 1.5, outputPerMTok: 6 } }, chat: { userEnabled: true, userDailyCapUsd: 3, models: { openai: 'm-1' }, providerOrder: ['openai', 'anthropic'] } });
    expect(state.audit).toEqual([
      'OpenAI model: none -> m-1; OpenAI price per 1M tokens: none -> $1.5 in / $6 out',
      'try order: not set -> openai, anthropic',
      'OpenAI approved for staff chat: no -> yes; data notice confirmed'
    ]);
    await patch({ provider: 'openai', model: '', price: null });
    expect(saved()).toMatchObject({ pricing: {}, chat: { models: {} } });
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
  expect(approvalNotice('anthropic', 'public')).toMatch(/visitors.*Anthropic/);
});
