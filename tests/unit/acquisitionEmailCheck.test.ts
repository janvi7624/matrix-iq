import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({ role: 'user', send: vi.fn(), store: { getProspect: vi.fn(), listContacts: vi.fn(), takeEmailCheck: vi.fn(), setEmailStatus: vi.fn() }, audit: vi.fn() }));
vi.mock('@aws-sdk/client-sesv2', () => ({
  SESv2Client: class { send = st.send; },
  GetEmailAddressInsightsCommand: class { constructor(readonly input: unknown) {} }
}));
vi.mock('../../lib/db', () => ({ db: {}, sequelize: {}, isUuid: (s: string) => /^[0-9a-f-]{36}$/.test(s) }));
vi.mock('../../lib/viewerContext', () => ({ getViewerContext: async () => ({ userId: 'u1', username: 'qa_test', role: st.role }) }));
vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => 'org-a' }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: st.audit }));
vi.mock('../../lib/acquisition/store', () => st.store);

import { POST } from '../../app/api/acquisition/prospects/[id]/contacts/[contactId]/check-email/route';
import { DAILY_CHECK_LIMIT, statusFromInsights } from '../../lib/acquisition/emailCheck';
import { pitchMailto } from '../../lib/acquisition/pitchMailto';

type V = 'HIGH' | 'MEDIUM' | 'LOW';
const v = (overall: V | undefined, e: Record<string, V> = {}) =>
  ({ IsValid: overall && { ConfidenceVerdict: overall }, Evaluations: Object.fromEntries(Object.entries(e).map(([k, x]) => [k, { ConfidenceVerdict: x }])) }) as never;
const P = '11111111-1111-4111-8111-111111111111';
const C = '22222222-2222-4222-8222-222222222222';
const run = async () => {
  const res = await POST(new Request('http://x', { method: 'POST' }) as never, { params: Promise.resolve({ id: P, contactId: C }) });
  return [res.status, await res.json()] as const;
};
const contact = { id: C, email: 'qa_test@example.com', email_status: 'unchecked' };

beforeEach(() => {
  vi.resetAllMocks();
  st.role = 'user';
  for (const k of ['AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) vi.stubEnv(k, 'x');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  st.store.getProspect.mockResolvedValue({ id: P, status: 'converted' });
  st.store.listContacts.mockResolvedValue([contact]);
  st.store.takeEmailCheck.mockResolvedValue(true);
  st.store.setEmailStatus.mockResolvedValue(true);
  st.send.mockResolvedValue({ MailboxValidation: v('HIGH') });
});
afterEach(() => vi.unstubAllEnvs());

describe('reading SES verdicts', () => {
  it('does not call an address invalid just because the server would not say', () => {
    expect(statusFromInsights(v('HIGH'))).toBe('verified');
    expect(statusFromInsights(v('MEDIUM'))).toBe('risky');
    expect(statusFromInsights(v('LOW', { MailboxExists: 'MEDIUM' }))).toBe('risky');
    expect(statusFromInsights(v('LOW'))).toBe('risky');
    expect(statusFromInsights(v('LOW', { MailboxExists: 'LOW' }))).toBe('invalid');
  });
  it('trusts a broken address or domain, and doubts throwaway ones', () => {
    expect(statusFromInsights(v('MEDIUM', { HasValidDnsRecords: 'LOW' }))).toBe('invalid');
    expect(statusFromInsights(v('MEDIUM', { HasValidSyntax: 'LOW' }))).toBe('invalid');
    expect(statusFromInsights(v('HIGH', { IsDisposable: 'HIGH' }))).toBe('risky');
    expect(statusFromInsights(v('HIGH', { IsRoleAddress: 'HIGH' }))).toBe('verified');
  });
  it('gives no status when there is no verdict', () => {
    expect(statusFromInsights(undefined)).toBeNull();
    expect(statusFromInsights(v(undefined))).toBeNull();
  });
});

describe('check-email route', () => {
  it('takes a slot without the address, then saves the result against that address', async () => {
    expect(await run()).toEqual([200, { status: 'verified' }]);
    expect(st.store.setEmailStatus).toHaveBeenCalledWith('org-a', P, C, contact.email, 'verified');
    expect(JSON.stringify(st.store.takeEmailCheck.mock.calls)).not.toContain('qa_test@');
    expect(st.store.takeEmailCheck).toHaveBeenCalledWith('org-a', P, DAILY_CHECK_LIMIT, expect.objectContaining({ userId: 'u1' }));
    expect(st.store.takeEmailCheck.mock.invocationCallOrder[0]).toBeLessThan(st.send.mock.invocationCallOrder[0]);
  });
  it('pays for nothing when refused, over the limit, or already checked', async () => {
    st.role = 'engineer';
    expect((await run())[0]).toBe(403);
    st.role = 'user';
    st.store.takeEmailCheck.mockResolvedValue(false);
    expect((await run())[0]).toBe(429);
    st.store.listContacts.mockResolvedValue([{ ...contact, email_status: 'risky' }]);
    expect(await run()).toEqual([200, { status: 'risky' }]);
    st.store.listContacts.mockResolvedValue([{ ...contact, email: '' }]);
    expect((await run())[0]).toBe(400);
    st.store.getProspect.mockResolvedValue(null);
    expect((await run())[0]).toBe(404);
    expect(st.send).not.toHaveBeenCalled();
  });
  it('leaves the contact unchecked when SES fails, and says what to fix', async () => {
    for (const [name, status, text] of [['AccessDeniedException', 503, /ses:GetEmailAddressInsights/], ['TooManyRequestsException', 503, /busy/], ['BadRequestException', 502, /could not be checked/]] as const) {
      st.send.mockRejectedValueOnce(Object.assign(new Error(`${contact.email} failed`), { name }));
      const [code, body] = await run();
      expect(code).toBe(status);
      expect(body.error).toMatch(text);
      expect(body.error).not.toContain(contact.email);
    }
    st.send.mockResolvedValueOnce({});
    expect((await run())[0]).toBe(502);
    expect(st.store.setEmailStatus).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(contact.email);
  });
  it('drops the result when the address changed meanwhile', async () => {
    st.store.setEmailStatus.mockResolvedValue(false);
    expect((await run())[0]).toBe(409);
  });
});

describe('open in email', () => {
  it('fills in the whole pitch when it fits, safely encoded', () => {
    const { href, complete } = pitchMailto('qa_test@example.com', 'A & B?\r\nBcc: x@example.com', 'Line 1\nLine 2 & more #1');
    expect(complete).toBe(true);
    const u = new URL(href);
    expect(u.pathname).toBe('qa_test@example.com');
    expect([...u.searchParams.keys()]).toEqual(['subject', 'body']);
    expect(u.searchParams.get('subject')).toBe('A & B? Bcc: x@example.com');
    expect(u.searchParams.get('body')).toBe('Line 1\r\nLine 2 & more #1');
    expect(pitchMailto('a?bcc=x@example.com', 's', 'b').href).toContain('mailto:a%3Fbcc%3Dx@example.com?subject=s');
  });
  it('leaves a long pitch out, to be pasted', () => {
    const r = pitchMailto('qa_test@example.com', 'S', 'x'.repeat(3000));
    expect(r).toEqual({ href: 'mailto:qa_test@example.com?subject=S', complete: false });
  });
});
