import { beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({ query: vi.fn(), complete: vi.fn(), notify: vi.fn(), audit: vi.fn(), runUpdate: vi.fn(), waiting: 0, runs: 0, status: 'new' }));
vi.mock('../../lib/db', () => ({
  db: { AiRun: { create: async () => ({ get: () => 'run' }), update: st.runUpdate } },
  sequelize: { query: st.query, transaction: (fn: (t: unknown) => unknown) => fn('TX') },
  isUuid: () => true
}));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: st.audit }));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: st.notify }));
vi.mock('../../lib/leadStore', () => ({}));
vi.mock('../../lib/userStore', () => ({}));
vi.mock('../../lib/ai/leadConversationStore', () => ({}));
vi.mock('../../lib/ai/aiSettingsStore', () => ({ getAiSettings: async () => ({ enabled: true, maxOutputTokens: 4000, retentionDays: 30 }) }));
vi.mock('../../lib/ai/registry', () => ({ resolveProvider: () => ({ provider: { name: 'groq' } }) }));
vi.mock('../../lib/ai/providerPolicy', () => ({ guardedComplete: st.complete }));
vi.mock('../../lib/ai/cost', () => ({ costUsdFor: () => 0, retentionUntil: () => null }));
vi.mock('../../lib/acquisition/clientMaster', () => ({ clientContacts: async () => [], clientContexts: async () => [] }));

import { remindApprovers, runAcquisitionSweep } from '../../lib/acquisition/autonomous';
import { resolveActionableNotifications } from '../../lib/notificationResolver';

const P = '11111111-1111-4111-8111-111111111111';
const fail = (errorMessage: string) => ({ ok: false, status: 'provider_error', errorMessage, usage: { promptTokens: 0, completionTokens: 0 }, provider: 'groq', model: 'm' });

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(st, { waiting: 0, runs: 0, status: 'new' });
  st.query.mockImplementation(async (sql: string) => {
    if (/ORDER BY \(status = 'new'\) DESC/.test(sql)) return ['a', 'b', 'c'].map((id) => ({ id, created_by_id: 'u1' }));
    if (/ai_lock_until = now/.test(sql)) return [{ id: 'x' }];
    if (/FROM ai_runs WHERE/.test(sql)) return [{ n: String(st.runs) }];
    if (/array_agg/.test(sql)) return [{ n: st.waiting, oldest: st.waiting ? P : null }];
    if (/FROM users u JOIN roles r ON r\.id = u\."roleId"\s+WHERE/.test(sql)) return [{ id: 'm', username: 'qa_manager' }];
    if (/FROM acquisition_prospects p LEFT JOIN users/.test(sql)) return [{ id: 'x', status: st.status, company_name: 'QA_TEST Co', website: '', industry: '', city: '', country: '', company_size: '', notes: '', source: 'manual' }];
    return [];
  });
});

describe('automatic sweep', () => {
  it('stops at the first rate limit, without marking the prospect\'s history', async () => {
    st.complete.mockResolvedValue(fail('HTTP 429 · tokens · rate_limit_exceeded'));
    const { processed } = await runAcquisitionSweep('org-a');
    expect(processed).toHaveLength(1);
    expect(processed[0]).toMatchObject({ prospectId: 'a', status: 'skipped', rateLimited: true });
    expect(processed[0].note).toMatch(/Try again in a minute/);
    expect(st.complete).toHaveBeenCalledTimes(1);
    expect(st.audit).not.toHaveBeenCalled();
    expect(st.query.mock.calls.some(([sql]) => /HAVING/.test(sql))).toBe(false);
    expect(st.runUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_message: 'HTTP 429 · tokens · rate_limit_exceeded' }), expect.anything());
  });
  it('carries on past any other failure, and records it', async () => {
    st.complete.mockResolvedValue(fail('HTTP 500'));
    const { processed } = await runAcquisitionSweep('org-a');
    expect(processed.map((p) => p.status)).toEqual(['failed', 'failed', 'failed']);
    expect(st.audit).toHaveBeenCalledTimes(3);
  });
});

describe('sweep limits', () => {
  it('makes no AI call once the day\'s automatic runs are used up', async () => {
    st.runs = 200;
    expect((await runAcquisitionSweep('org-a')).processed).toEqual([]);
    expect(st.complete).not.toHaveBeenCalled();
  });
  it('skips a prospect another sweep finished meanwhile', async () => {
    st.status = 'matched';
    const { processed } = await runAcquisitionSweep('org-a');
    expect(processed.map((p) => p.note)).toEqual(Array(3).fill('already processed'));
    expect(st.complete).not.toHaveBeenCalled();
  });
});

describe('approval reminder', () => {
  it('carries a real id, so it can be stored and opened', async () => {
    st.waiting = 2;
    expect(await remindApprovers('org-a')).toBe(1);
    const [to, n] = st.notify.mock.calls[0];
    expect(to).toEqual(['qa_manager']);
    expect(n).toMatchObject({ entityType: 'acquisition', entityId: P });
    const open = await resolveActionableNotifications([
      { entity_type: n.entityType, entity_id: n.entityId }, { entity_type: 'acquisition_prospect', entity_id: P }
    ] as never);
    expect(open.map((x) => x.href)).toEqual(['/acquisition', `/acquisition/${P}`]);
  });
  it('stays quiet when nothing is waiting', async () => {
    expect(await remindApprovers('org-a')).toBe(0);
    expect(st.notify).not.toHaveBeenCalled();
  });
});
