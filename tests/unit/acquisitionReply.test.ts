import { beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({
  role: 'user', query: vi.fn(), auditCreate: vi.fn(), interaction: vi.fn(), notify: vi.fn(), canWork: vi.fn(), lead: vi.fn(), ai: vi.fn(),
  prospect: null as Record<string, unknown> | null, creator: 'u1', reply: null as Record<string, unknown> | null, withdrawn: [] as { id: string }[]
}));
vi.mock('../../lib/db', () => ({
  db: { AuditLog: { create: st.auditCreate } },
  sequelize: { query: st.query, transaction: (fn: (t: unknown) => unknown) => fn('TX') },
  isUuid: (s: string) => /^[0-9a-f-]{36}$/.test(s)
}));
vi.mock('../../lib/viewerContext', () => ({ getViewerContext: async () => ({ userId: 'u1', username: 'qa_test', role: st.role }) }));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => 'org-a' }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: vi.fn() }));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: st.notify }));
vi.mock('../../lib/leadStore', () => ({ canWorkLead: st.canWork, findLeadById: st.lead, assignLeads: vi.fn(), createOrMergeLead: vi.fn(), findDuplicateLead: vi.fn() }));
vi.mock('../../lib/userStore', () => ({ findUserById: async () => ({ username: 'qa_creator' }) }));
vi.mock('../../lib/ai/leadConversationStore', () => ({ createInteraction: st.interaction }));
vi.mock('../../lib/acquisition/aiRunner', () => ({ runAcquisitionAi: st.ai }));
vi.mock('../../lib/acquisition/clientMaster', () => ({ clientContacts: vi.fn(), clientContexts: vi.fn() }));

import { POST } from '../../app/api/acquisition/prospects/[id]/reply/route';
import { runFollowUps } from '../../lib/acquisition/autonomous';
import { followUpsHeld, MAX_REPLY_CHARS, validateReply } from '../../lib/acquisition/reply';
import { prospectsDueFollowUp } from '../../lib/acquisition/store';

const P = '11111111-1111-4111-8111-111111111111';
const L = '33333333-3333-4333-8333-333333333333';
const SECRET = 'Call Ravi on 9876543210';
const run = async (body: unknown, id = P) => {
  const res = await POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id }) });
  return [res.status, await res.json()] as const;
};
const withdrawals = () => st.query.mock.calls.filter(([sql]) => /SET status = 'draft'/.test(sql));

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(st, { role: 'user', creator: 'u1', reply: null, withdrawn: [], prospect: { id: P, status: 'converted', company_name: 'QA_TEST Co', converted_lead_id: L } });
  st.lead.mockResolvedValue({ id: L, created_by: 'qa_boss', assigned_to: 'qa_owner' });
  st.canWork.mockResolvedValue(false);
  st.query.mockImplementation(async (sql: string) => {
    if (/SET status = 'draft'/.test(sql)) return st.withdrawn;
    if (/SELECT created_by_id FROM/.test(sql)) return [{ created_by_id: st.creator }];
    if (/AS outcome/.test(sql)) return st.reply ? [st.reply] : [];
    if (/HAVING/.test(sql)) return st.reply ? [] : [{ id: P, created_by_id: 'u1', sent: 1 }];
    if (/FROM acquisition_insights i/.test(sql)) return [{ kind: 'match', payload: { candidates: [{ productId: 'x', productName: 'Panel' }] }, review: null }];
    if (/ai_lock_until = now/.test(sql)) return [{ id: P }];
    if (/FROM acquisition_prospects p LEFT JOIN users/.test(sql)) return st.prospect ? [st.prospect] : [];
    return [];
  });
});

describe('reply input', () => {
  it('needs a known outcome and limits the text', () => {
    expect(validateReply({ outcome: 'maybe' }).ok).toBe(false);
    expect(validateReply(null).ok).toBe(false);
    expect(validateReply({ outcome: 'not_now', text: ' a\0b ' })).toEqual({ ok: true, outcome: 'not_now', text: 'ab' });
    expect(validateReply({ outcome: 'not_now', text: 'x'.repeat(MAX_REPLY_CHARS + 1) }).ok).toBe(false);
  });
  it('stops follow-ups for good, or for 60 days on "not now"', () => {
    const at = '2026-01-01T00:00:00Z';
    const day = (n: number) => new Date(at).getTime() + n * 86_400_000;
    expect(followUpsHeld(null)).toBe(false);
    expect(followUpsHeld({ outcome: 'not_interested', at }, day(900))).toBe(true);
    expect(followUpsHeld({ outcome: 'interested', at }, day(900))).toBe(true);
    expect(followUpsHeld({ outcome: 'not_now', at }, day(59))).toBe(true);
    expect(followUpsHeld({ outcome: 'not_now', at }, day(61))).toBe(false);
  });
});

describe('log reply route', () => {
  it('interested: alerts the owner and keeps the text out of the audit row and the alert', async () => {
    expect(await run({ outcome: 'interested', text: SECRET })).toEqual([201, { ok: true, withdrawn: 0, alerted: true }]);
    expect(st.interaction).toHaveBeenCalledWith(expect.objectContaining({ leadId: L, direction: 'inbound', body: SECRET }), 'TX');
    expect(st.auditCreate).toHaveBeenCalledWith(expect.objectContaining({ action: 'Reply logged', new_status: 'interested', entity_id: P }), { transaction: 'TX' });
    expect(st.notify).toHaveBeenCalledWith(['qa_owner'], expect.objectContaining({ entityId: L }));
    expect(JSON.stringify([st.auditCreate.mock.calls, st.notify.mock.calls])).not.toContain('Ravi');
  });
  it('not interested: withdraws a waiting follow-up in this organisation and alerts nobody', async () => {
    st.withdrawn = [{ id: 'pitch' }];
    expect(await run({ outcome: 'not_interested' })).toEqual([201, { ok: true, withdrawn: 1, alerted: false }]);
    expect(withdrawals()[0][1]).toMatchObject({ replacements: { org: 'org-a', prospectId: P }, transaction: 'TX' });
    expect(st.interaction).not.toHaveBeenCalled();
    expect(st.notify).not.toHaveBeenCalled();
  });
  it('does not alert an owner about their own entry', async () => {
    st.lead.mockResolvedValue({ id: L, created_by: 'qa_boss', assigned_to: 'qa_test' });
    expect((await run({ outcome: 'interested' }))[1].alerted).toBe(false);
    expect(st.notify).not.toHaveBeenCalled();
  });
  it('fails loudly when the outcome cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    st.auditCreate.mockRejectedValue(new Error('db down'));
    expect((await run({ outcome: 'interested', text: SECRET }))[0]).toBeGreaterThanOrEqual(500);
    expect(st.interaction).not.toHaveBeenCalled();
    expect(withdrawals()).toHaveLength(0);
    expect(st.notify).not.toHaveBeenCalled();
  });
  it('writes nothing when refused', async () => {
    expect((await run({ outcome: 'x' }))[0]).toBe(400);
    expect((await run({ outcome: 'interested' }, 'nope'))[0]).toBe(404);
    st.role = 'engineer';
    expect((await run({ outcome: 'interested' }))[0]).toBe(403);
    st.role = 'user';
    st.creator = 'someone-else';
    expect((await run({ outcome: 'interested' }))[0]).toBe(403);
    st.creator = 'u1';
    st.lead.mockResolvedValue(undefined);
    expect((await run({ outcome: 'interested', text: SECRET }))[0]).toBe(409);
    st.prospect = { ...st.prospect, status: 'pitch_approved' };
    expect((await run({ outcome: 'interested' }))[0]).toBe(409);
    st.prospect = null;
    expect((await run({ outcome: 'interested' }))[0]).toBe(404);
    expect(st.auditCreate).not.toHaveBeenCalled();
    expect(st.notify).not.toHaveBeenCalled();
  });
  it('lets someone who may work the lead log it', async () => {
    st.creator = 'someone-else';
    st.canWork.mockResolvedValue(true);
    expect((await run({ outcome: 'not_now' }))[0]).toBe(201);
    expect(st.canWork).toHaveBeenCalledWith('qa_test', { created_by: 'qa_boss', assigned_to: 'qa_owner' });
  });
});

describe('follow-ups after a reply', () => {
  it('asks the database to leave out prospects that replied', async () => {
    await prospectsDueFollowUp('org-a');
    const [sql, opts] = st.query.mock.calls[0];
    expect(sql).toMatch(/r\.at IS NULL OR \(r\.new_status = 'not_now'/);
    expect(opts.replacements).toMatchObject({ org: 'org-a', replyAction: 'Reply logged', pauseDays: 60 });
  });
  it('drops the draft when a reply arrives while the AI is writing', async () => {
    st.ai.mockImplementation(async () => {
      st.reply = { outcome: 'not_interested', at: new Date().toISOString(), by: 'qa_test' };
      return { ok: true, runId: 'r', data: { subject: 'S', body: 'B' } };
    });
    expect(await runFollowUps('org-a')).toEqual([{ prospectId: P, status: 'skipped', note: 'no longer due' }]);
    expect(st.query.mock.calls.some(([sql]) => /INSERT INTO acquisition_pitches/.test(sql))).toBe(false);
  });
});
