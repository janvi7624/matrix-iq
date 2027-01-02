import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const query = vi.fn();
const sendEmail = vi.fn();
const mail = { configured: true, suppressed: false };
vi.mock('@/lib/db', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) }, isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v) }));
vi.mock('../../lib/db', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) }, isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v) }));
vi.mock('../../lib/email/emailService', () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a), isEmailConfigured: () => mail.configured, isEmailSuppressed: () => mail.suppressed }));
vi.mock('../../lib/platform/team', () => ({
  listTeam: async () => [
    { email: 'Owner@nanta.test', status: 'active' },
    { email: 'left@nanta.test', status: 'inactive' }
  ]
}));
const platformRoute = vi.fn();
vi.mock('@/lib/platform/routeAuth', () => ({ platformRoute: (...a: unknown[]) => platformRoute(...a) }));

import { addNotificationEmail, listNotifications, notifyPlatform, sendTestNotification } from '../../lib/platform/notifications';
import {
  customizationDecisionNotice,
  customizationMessageNotice,
  customizationRequestNotice,
  isFirstFile,
  parseNotificationEmail,
  subscriptionNotice,
  type PlatformNotice
} from '../../lib/platform/notificationRules';
import { PLATFORM_PERMISSIONS } from '../../lib/platform/viewer';
import type { CustomizationRecord } from '../../lib/platform/customizationRules';

const ID = '11111111-1111-4111-8111-111111111111';
const request = { id: 'r1', number: 'CR-2027-0001', organizationId: 'o1', organizationName: 'Acme', title: 'Gate pass', category: '', scope: 'A gate pass screen', priority: 'urgent', status: 'PROPOSAL_SENT', requestedVia: 'organization', requestedBy: 'Ravi', createdAt: '2027-01-02T10:00:00Z' } as CustomizationRecord;
const notice: PlatformNotice = { kind: 'customization_request', title: 'New <b>request</b>', body: 'Acme sent it.', link: '/platform/customizations/r1', organizationId: 'o1', details: [['Request', 'CR-1'], ['Category', '']] };

/** Answers by what the SQL is about; `emails` are on the list. */
const database = (emails: string[], insert: () => unknown = () => [{ id: '1' }]) =>
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('INSERT INTO platform_notifications')) return insert();
    if (sql.includes('FROM platform_notification_emails ORDER')) return emails.map((email) => ({ id: email === emails[0] ? ID : 'x', email, name: '', created_by: '', created_at: '2027-01-01' }));
    return [];
  });
/** Emails go out in the background. */
const sent = async (n: number) => {
  await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(n));
  return sendEmail.mock.calls.map((c) => c[0] as { to: string; subject: string; html: string; text: string });
};

beforeEach(() => {
  vi.clearAllMocks();
  query.mockReset();
  sendEmail.mockReset();
  Object.assign(mail, { configured: true, suppressed: false });
  vi.stubEnv('APP_URL', 'https://app.test/');
});

describe('what the Platform is told', () => {
  it('a subscription request, with its price and where it came from', () => {
    const n = subscriptionNotice({ id: 'q1', name: 'Asha', company: 'Acme', organization_id: null, source: 'website', summary: { planName: '4 modules', custom: true, rows: [], budget: '', monthly: 1 }, total_amount: 11800, billing_cycle: 'monthly' }, []);
    expect(n).toMatchObject({ title: 'New subscription request from Acme', body: 'Asha asked for 4 modules, ₹11,800 per month with GST. Sent from the pricing page.', link: '/platform/plans/requests/q1' });
  });
  it('a customization request, and the decision by what was decided on', () => {
    expect(customizationRequestNotice(request)).toMatchObject({ title: 'New customization request: Gate pass', body: 'Acme sent CR-2027-0001. Priority: urgent.' });
    expect(customizationDecisionNotice(request, 'reject', 'Ravi', 'Too costly').title).toBe('Acme declined the proposal: Gate pass');
    expect(customizationDecisionNotice(request, 'reject', 'Ravi', 'Too costly').body).toBe('CR-2027-0001, decided by Ravi. They wrote: Too costly');
    expect(customizationDecisionNotice({ ...request, status: 'CLIENT_APPROVAL' }, 'approve', 'Ravi', '').title).toBe('Acme accepted the delivery: Gate pass');
  });
  it('a message opens Messages, a file alone opens Files', () => {
    expect(customizationMessageNotice(request, 'Ravi', 'When is it ready?', '')).toMatchObject({ body: 'Ravi, Acme: When is it ready?', link: '/platform/customizations/r1?tab=messages' });
    expect(customizationMessageNotice(request, 'Ravi', '', 'plan.pdf')).toMatchObject({ title: 'New file on CR-2027-0001: Gate pass', body: 'Ravi, Acme: plan.pdf', link: '/platform/customizations/r1?tab=files' });
  });
  it('the files sent along with a new request are not news; a message or a later file is', () => {
    expect(isFirstFile(request, '', new Date('2027-01-02T10:01:00Z'))).toBe(true);
    expect(isFirstFile(request, 'See this', new Date('2027-01-02T10:01:00Z'))).toBe(false);
    expect(isFirstFile(request, '', new Date('2027-01-02T10:11:00Z'))).toBe(false);
    expect(isFirstFile({ ...request, requestedVia: 'platform' }, '', new Date('2027-01-02T10:01:00Z'))).toBe(false);
  });
});

describe('notifyPlatform', () => {
  it('emails every address separately; only people who can sign in get a link', async () => {
    database(['boss@acme.test', 'owner@nanta.test', 'left@nanta.test']);
    await notifyPlatform(notice);
    const mails = await sent(3);
    expect(mails.map((m) => m.to)).toEqual(['boss@acme.test', 'owner@nanta.test', 'left@nanta.test']);
    expect(mails.map((m) => m.text.includes('https://app.test/platform/customizations/r1'))).toEqual([false, true, false]);
    expect(mails[0].html).not.toContain('/platform/');
    expect(mails[0].html).toContain('New &lt;b&gt;request&lt;/b&gt;');
    expect(mails[0].text).toContain('Request: CR-1');
    expect(mails[0].text).not.toContain('Category');
  });
  it('one failing address does not stop the next, and nobody is mailed twice', async () => {
    database(['bad@acme.test', 'owner@nanta.test', 'ok@acme.test']);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    sendEmail.mockRejectedValueOnce(new Error('bounced'));
    await notifyPlatform(notice, ['Owner@nanta.test']);
    expect((await sent(2)).map((m) => m.to)).toEqual(['bad@acme.test', 'ok@acme.test']);
  });
  it('never throws, and still emails when it could not be saved', async () => {
    database(['boss@acme.test'], () => { throw new Error('no table'); });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(notifyPlatform(notice)).resolves.toBeUndefined();
    await sent(1);
  });
});

describe('the email list', () => {
  it('accepts one plain address and tidies it', () => {
    expect(parseNotificationEmail({ email: ' Boss@Acme.test ', name: '  The  boss ' })).toEqual({ email: 'boss@acme.test', name: 'The boss' });
  });
  it.each(['', 'boss', 'a@b', 'a@b.test, c@d.test', 'a@b.test\nBcc: c@d.test', '<a@b.test>', null])('refuses %j', (email) => {
    expect(() => parseNotificationEmail({ email })).toThrow('valid email');
  });
  it('says so when the address is already there or the list is full', async () => {
    query.mockResolvedValueOnce([{ n: 3 }]).mockResolvedValueOnce([]);
    await expect(addNotificationEmail({ email: 'a@b.test', name: '' }, 'me')).rejects.toThrow('already on the list');
    query.mockResolvedValueOnce([{ n: 50 }]);
    await expect(addNotificationEmail({ email: 'a@b.test', name: '' }, 'me')).rejects.toThrow('at most');
  });
  it('a test says why nothing was sent', async () => {
    database(['boss@acme.test']);
    mail.configured = false;
    await expect(sendTestNotification(ID)).rejects.toThrow('not set up');
    expect(sendEmail).not.toHaveBeenCalled();
    mail.configured = true;
    expect(await sendTestNotification(ID)).toBe('boss@acme.test');
    expect(await sendTestNotification('22222222-2222-4222-8222-222222222222')).toBeNull();
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});

describe('reading', () => {
  it('pages by the last id shown', async () => {
    query.mockResolvedValueOnce([3, 2, 1].map((id) => ({ id: String(id), kind: 'service_ended', title: 't', body: '', link: '', created_at: '2027-01-01', read: id === 2 })));
    const page = await listNotifications('u1', { limit: 2 });
    expect(page.items.map((n) => [n.id, n.read])).toEqual([['3', false], ['2', true]]);
    expect(page.next).toBe('2');
  });
});

describe('the routes', () => {
  const req = (method: string, body?: unknown) => new NextRequest('http://localhost/api/platform/notifications', { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = { params: Promise.resolve({ id: ID }) };
  it('only owners and admins change who is emailed', async () => {
    expect(PLATFORM_PERMISSIONS.manageNotificationEmails).toEqual(['owner', 'admin']);
    platformRoute.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }));
    const add = await import('../../app/api/platform/notifications/emails/route');
    const one = await import('../../app/api/platform/notifications/emails/[id]/route');
    const test = await import('../../app/api/platform/notifications/emails/[id]/test/route');
    expect((await add.POST(req('POST', { email: 'a@b.test' }))).status).toBe(403);
    expect((await one.DELETE(req('DELETE'), ctx)).status).toBe(403);
    expect((await test.POST(req('POST'), ctx)).status).toBe(403);
    expect(platformRoute.mock.calls.map((c) => c[1])).toEqual(Array(3).fill('manageNotificationEmails'));
    expect(query).not.toHaveBeenCalled();
  });
  it('marks only as the signed-in person, and refuses anything that is not an id', async () => {
    platformRoute.mockResolvedValue({ viewer: { id: 'me' }, audit: vi.fn() });
    query.mockResolvedValue([{ n: 4 }]);
    const { PATCH } = await import('../../app/api/platform/notifications/route');
    const ok = await PATCH(req('PATCH', { upTo: '9', userId: 'someone else' }));
    expect(await ok.json()).toEqual({ unread: 4 });
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 'me', upTo: '9' });
    expect((await PATCH(req('PATCH', { id: '9; DROP' }))).status).toBe(400);
  });
});
