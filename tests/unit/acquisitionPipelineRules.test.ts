import { beforeEach, describe, expect, it, vi } from 'vitest';

const P = '11111111-1111-4111-8111-111111111111';
const L = '33333333-3333-4333-8333-333333333333';
const st = vi.hoisted(() => ({
  prospect: {} as Record<string, unknown>, pitch: {} as Record<string, unknown>, reply: null as unknown, contacts: [] as unknown[],
  query: vi.fn(), store: {} as Record<string, ReturnType<typeof vi.fn>>, notify: vi.fn(), audit: vi.fn(), interaction: vi.fn(),
  assign: vi.fn(), merge: vi.fn(), lead: vi.fn(), send: vi.fn(), emailedBefore: 0, optedOut: 0
}));
vi.mock('../../lib/db', () => ({
  db: { AuditLog: { count: async () => st.emailedBefore }, EmailUnsubscribe: { count: async () => st.optedOut } },
  sequelize: { query: st.query }, isUuid: (s: string) => /^[0-9a-f-]{36}$/.test(s)
}));
vi.mock('../../lib/viewerContext', () => ({ getViewerContext: async () => ({ userId: 'boss', username: 'qa_boss', role: 'manager' }) }));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => 'org-a' }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: st.audit }));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: st.notify }));
vi.mock('../../lib/email/emailService', () => ({ sendEmail: st.send, isEmailConfigured: () => true }));
vi.mock('../../lib/userStore', () => ({ findUserById: async () => ({ username: 'qa_creator' }) }));
vi.mock('../../lib/leadStore', () => ({ assignLeads: st.assign, createOrMergeLead: st.merge, findDuplicateLead: async () => null, findLeadById: st.lead, canWorkLead: vi.fn() }));
vi.mock('../../lib/ai/leadConversationStore', () => ({ createInteraction: st.interaction }));
vi.mock('../../lib/acquisition/aiRunner', () => ({ runAcquisitionAi: vi.fn() }));
vi.mock('../../lib/acquisition/clientMaster', () => ({ clientContacts: async () => st.contacts, clientContexts: async () => [] }));
vi.mock('../../lib/acquisition/store', () => new Proxy(st.store, { has: () => true, get: (t, k: string) => (k === 'then' ? undefined : (t[k] ??= vi.fn())) }));

import { POST } from '../../app/api/acquisition/pitches/[id]/route';

const act = async (action: string, note = '') => {
  const res = await POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ action, note }) }) as never, { params: Promise.resolve({ id: P }) });
  return [res.status, await res.json()] as const;
};

beforeEach(() => {
  for (const m of [st.query, st.notify, st.audit, st.interaction, st.assign, st.merge, st.lead, st.send]) m.mockReset();
  Object.assign(st, {
    reply: null, contacts: [], emailedBefore: 0, optedOut: 0,
    prospect: { id: P, status: 'pitch_approved', company_name: 'QA_TEST Co', converted_at: null, converted_lead_id: null, client_key: null },
    pitch: { id: P, prospect_id: P, version: 1, status: 'submitted', created_by_id: 'u1', subject: 'S', body: 'B' }
  });
  st.query.mockResolvedValue([{ created_by_id: 'u1' }]);
  const set = (k: string, f: (...a: unknown[]) => unknown) => { st.store[k] = (st.store[k] ??= vi.fn()).mockReset().mockImplementation(f as never); };
  set('getProspect', async () => st.prospect);
  set('getPitch', async () => st.pitch);
  set('listPitches', async () => [{ ...st.pitch, status: 'approved' }]);
  set('latestReply', async () => st.reply);
  set('transitionPitch', async () => true);
  set('listContacts', async () => [{ name: 'QA_TEST_ Person', phone: '9876543210', email: '', designation: '' }]);
  set('acquireAiLock', async () => true);
  set('releaseAiLock', async () => undefined);
  set('markConverted', async () => true);
  st.merge.mockResolvedValue({ merged: false, record: { id: L, assigned_to: '', assigned_to_id: null } });
  st.interaction.mockResolvedValue({});
  st.assign.mockResolvedValue({ assigned: 1, failed: [] });
  vi.stubEnv('ACQUISITION_EMAIL_ENABLED', 'true');
  vi.stubEnv('APP_URL', 'https://app.example.com');
  vi.stubEnv('UNSUBSCRIBE_SECRET', 'k');
});

describe('approving a first pitch', () => {
  it('tells the salesperson the lead is theirs only when it is', async () => {
    expect((await act('approve'))[1].leadId).toBe(L);
    expect(st.notify).toHaveBeenCalledWith(['qa_creator'], expect.objectContaining({ body: expect.stringContaining('the lead is yours') }));
  });
  it('says the lead has no owner when the creator may not hold leads', async () => {
    st.assign.mockRejectedValue(new Error('not sales'));
    expect((await act('approve'))[1].convertNote).toMatch(/no owner/);
    expect(st.notify).toHaveBeenCalledWith(['qa_creator', 'qa_boss'], expect.objectContaining({ body: expect.stringContaining('no owner yet') }));
    expect(JSON.stringify(st.audit.mock.calls)).toContain('owner unassigned');
  });
  it('tells the owner a merged lead already has', async () => {
    st.merge.mockResolvedValue({ merged: true, record: { id: L, assigned_to: 'qa_owner', assigned_to_id: 'u9' } });
    await act('approve');
    expect(st.assign).not.toHaveBeenCalled();
    expect(st.notify.mock.calls[0][0]).toEqual(['qa_owner']);
  });
});

describe('approving a follow-up', () => {
  it('shows it on the lead, asks the owner to send it, and claims no new lead', async () => {
    Object.assign(st.prospect, { status: 'converted', converted_at: '2026-01-01', converted_lead_id: L });
    st.lead.mockResolvedValue({ id: L, assigned_to: 'qa_owner' });
    expect((await act('approve'))[1].leadId).toBeNull();
    expect(st.interaction).toHaveBeenCalledWith(expect.objectContaining({ leadId: L, direction: 'outbound' }));
    expect(st.notify).toHaveBeenCalledWith(['qa_owner'], expect.objectContaining({ title: expect.stringContaining('ready to send') }));
  });
});

describe('after "not interested"', () => {
  it('refuses to submit or approve, but a rejection is fine', async () => {
    st.reply = { outcome: 'not_interested' };
    expect((await act('approve'))[0]).toBe(409);
    st.pitch.status = 'draft';
    st.pitch.created_by_id = 'boss';
    expect((await act('submit'))[0]).toBe(409);
    expect(st.store.transitionPitch).not.toHaveBeenCalled();
    Object.assign(st.pitch, { status: 'submitted', created_by_id: 'u1' });
    expect((await act('reject', 'wrong product'))[0]).toBe(200);
  });
});

describe('notes and mail', () => {
  it('keeps contact details out of notes, and notes out of the permanent record', async () => {
    expect((await act('reject', 'call Ravi on 98765 43210'))[0]).toBe(400);
    expect((await act('reject', 'too long and vague'))[0]).toBe(200);
    expect(JSON.stringify(st.audit.mock.calls)).not.toContain('vague');
  });
  const client = () => { st.prospect.client_key = 'c'; st.contacts = [{ name: 'QA_TEST_ P', email: 'qa_test@example.com', mobile: '' }]; };
  it('emails an existing client with a link for this organisation, and records no address', async () => {
    client();
    expect((await act('approve'))[1].emailed).toBe(true);
    expect(st.send.mock.calls[0][0].text).toContain('o=org-a');
    expect(JSON.stringify(st.audit.mock.calls)).not.toContain('qa_test@example.com');
  });
  it('does not send without an unsubscribe link, or to someone who opted out', async () => {
    client();
    vi.stubEnv('APP_URL', '');
    expect((await act('approve'))[1].emailNote).toMatch(/APP_URL/);
    vi.stubEnv('APP_URL', 'https://app.example.com');
    st.optedOut = 1;
    expect((await act('approve'))[1].emailNote).toMatch(/unsubscribed/);
    expect(st.send).not.toHaveBeenCalled();
  });
  it('says so when the mail fails, and records it without the address', async () => {
    client();
    st.send.mockRejectedValue(new Error('qa_test@example.com refused'));
    expect((await act('approve'))[1].emailNote).toMatch(/failed/);
    const failed = st.audit.mock.calls.map(([a]) => a).find((a) => a.action === 'Approved pitch email failed');
    expect(JSON.stringify(failed)).not.toContain('@');
    expect(failed).toBeTruthy();
  });
});
