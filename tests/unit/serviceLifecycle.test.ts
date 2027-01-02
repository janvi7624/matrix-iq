import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const notifyUsers = vi.fn();
const sendServiceEndingEmail = vi.fn();
const logPlatformAction = vi.fn();
const notifyPlatform = vi.fn();
vi.mock('../../lib/db', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));
vi.mock('../../lib/tenant/context', () => ({ runUnscoped: (f: () => unknown) => f(), runAsOrg: (_: string, f: () => unknown) => f(), tenantScopingMode: () => 'enforce' }));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: (...a: unknown[]) => notifyUsers(...a) }));
vi.mock('../../lib/email/notifications', () => ({ sendServiceEndingEmail: (...a: unknown[]) => sendServiceEndingEmail(...a) }));
vi.mock('../../lib/platform/store', () => ({ logPlatformAction: (...a: unknown[]) => logPlatformAction(...a) }));
vi.mock('../../lib/platform/notifications', () => ({ notifyPlatform: (...a: unknown[]) => notifyPlatform(...a) }));
vi.mock('../../lib/platform/orgAdmins', () => ({
  listOrgAdmins: async () => [
    { username: 'qa.admin', email: 'qa.admin@example.test', status: 'active' },
    { username: 'qa.gone', email: 'qa.gone@example.test', status: 'inactive' }
  ]
}));

import { graceStopsOn, serviceLabel, serviceMessage, serviceState, type ServiceOrg } from '../../lib/platform/serviceLifecycle';
import { parseServicePeriod } from '../../lib/platform/servicePeriod';
import { runServiceEndSweep, serviceEndSweepEnabled } from '../../lib/platform/serviceEndSweep';
import { getOrgStatus, invalidateOrgStatus } from '../../lib/tenant/orgStatus';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';

const ORG = '11111111-1111-4111-8111-111111111111';
const at = (day: string, clock = '10:00') => new Date(`${day}T${clock}:00+05:30`);
const trial = (over: Partial<ServiceOrg> = {}): ServiceOrg => ({ id: ORG, status: 'trial', trial_ends_at: '2026-12-22T09:30:00Z', profile: {}, ...over });
const told = { endsOn: '2026-12-22', stopsOn: '2026-12-30', lastOn: '2026-12-29' };

describe('serviceState', () => {
  it('runs to the end of the last day, IST', () => {
    expect(serviceState(trial(), at('2026-12-22', '23:59'))).toMatchObject({ phase: 'current', daysLeft: 0 });
    expect(serviceState(trial(), at('2026-12-23', '00:00'))).toMatchObject({ phase: 'grace', stopsOn: '2026-12-30', daysLeft: 7 });
  });
  it('keeps 7 full days, then stops', () => {
    const org = trial({ profile: { serviceNotice: told } });
    expect(serviceState(org, at('2026-12-29', '23:59'))).toMatchObject({ phase: 'grace', daysLeft: 1 });
    expect(serviceState(org, at('2026-12-30', '00:00')).phase).toBe('stopped');
  });
  it('never stops an organization whose admins were not told', () => {
    expect(serviceState(trial(), at('2027-06-01'))).toMatchObject({ phase: 'grace', daysLeft: 7 });
    expect(graceStopsOn('2026-12-22', '2026-12-28')).toBe('2027-01-04');
  });
  it('ignores a notice about an earlier end date', () => {
    const org = trial({ status: 'active', profile: { subscriptionEndsOn: '2027-01-31', serviceNotice: told } });
    expect(serviceState(org, at('2027-01-05')).phase).toBe('current');
    expect(serviceState(org, at('2027-02-01')).phase).toBe('grace');
  });
  it('leaves alone: no end date, the home organization, paused, and an active one with an old trial date', () => {
    const now = at('2028-01-01');
    for (const org of [trial({ trial_ends_at: null }), trial({ id: NANTA_ORG_ID }), trial({ status: 'suspended' }), trial({ status: 'active' })]) {
      expect(serviceState(org, now).phase).toBe('open');
    }
  });
  it('says what happens in plain words', () => {
    const message = serviceMessage(serviceState(trial({ profile: { serviceNotice: told } }), at('2026-12-28')), 'x@example.test')!;
    expect(message.title).toBe('Your MatrixIQ free trial ended on 22 Dec 2026');
    expect(message.body).toContain('Renew by 29 Dec 2026');
    expect(message.body).toContain('2 days left.');
    expect(message.urgent).toBe(true);
    expect(serviceLabel(serviceState(trial(), at('2026-12-20')))).toBe('Trial ends in 2 days');
    expect(serviceMessage(serviceState(trial(), at('2026-12-20')), 'x')).toBeNull();
  });
});

describe('getOrgStatus', () => {
  beforeEach(() => { query.mockReset(); invalidateOrgStatus(ORG); });
  it('reads as suspended once stopped, and as itself after a renewal', async () => {
    query.mockResolvedValueOnce([trial({ profile: { serviceNotice: { ...told, stopsOn: '2020-01-02', endsOn: '2020-01-01' } }, trial_ends_at: '2020-01-01T05:00:00Z' })]);
    expect(await getOrgStatus(ORG)).toBe('suspended');
    invalidateOrgStatus(ORG);
    query.mockResolvedValueOnce([trial({ status: 'active', profile: { subscriptionEndsOn: '2999-01-01' } })]);
    expect(await getOrgStatus(ORG)).toBe('active');
  });
});

describe('parseServicePeriod', () => {
  const now = at('2026-12-28');
  it('accepts a date or, for a subscription, no end', () => {
    expect(parseServicePeriod({ kind: 'trial', endsOn: '2026-12-28' }, now)).toEqual({ kind: 'trial', endsOn: '2026-12-28' });
    expect(parseServicePeriod({ kind: 'subscription', endsOn: null }, now)).toEqual({ kind: 'subscription', endsOn: null });
  });
  it.each([[{ kind: 'x', endsOn: '2027-01-01' }], [{ kind: 'trial', endsOn: null }], [{ kind: 'trial', endsOn: '2026-12-27' }], [{ kind: 'trial', endsOn: '2026-02-31' }], [{ kind: 'subscription', endsOn: '2099-01-01' }], [null]])('refuses %j', (raw) => {
    expect(() => parseServicePeriod(raw, now)).toThrow();
  });
});

describe('runServiceEndSweep', () => {
  beforeEach(() => { for (const f of [query, notifyUsers, sendServiceEndingEmail, logPlatformAction, notifyPlatform]) f.mockReset(); });
  const row = (over = {}) => ({ ...trial(), name: 'QA_TEST_Org', open_due: null, ...over });
  const savedNotice = () => JSON.parse((query.mock.calls[1][1] as { replacements: { notice: string } }).replacements.notice);

  it('reminds active admins once, giving 7 days from the first reminder', async () => {
    query.mockResolvedValueOnce([row()]).mockResolvedValueOnce([{ id: ORG }]);
    expect(await runServiceEndSweep(at('2026-12-28'))).toEqual({ reminded: [ORG], stopped: [] });
    expect(savedNotice()).toEqual({ endsOn: '2026-12-22', stopsOn: '2027-01-04', lastOn: '2026-12-28' });
    expect(notifyUsers.mock.calls[0][0]).toEqual(['qa.admin']);
    expect(sendServiceEndingEmail.mock.calls.map((c) => c[0].email)).toEqual(['qa.admin@example.test']);
  });
  it('sends nothing when the day is already claimed, or before 9 am', async () => {
    query.mockResolvedValueOnce([row()]).mockResolvedValueOnce([]);
    expect((await runServiceEndSweep(at('2026-12-28'))).reminded).toEqual([]);
    expect((await runServiceEndSweep(at('2026-12-28', '08:59'))).reminded).toEqual([]);
    expect(notifyUsers).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('does not stop service before an issued invoice is due', async () => {
    query.mockResolvedValueOnce([row({ status: 'active', profile: { subscriptionEndsOn: '2027-01-31' }, open_due: '2027-02-15' })]).mockResolvedValueOnce([{ id: ORG }]);
    await runServiceEndSweep(at('2027-02-01'));
    expect(savedNotice().stopsOn).toBe('2027-02-16');
  });
  it('announces the stop once, and records it', async () => {
    query.mockResolvedValueOnce([row({ profile: { serviceNotice: told } })]).mockResolvedValueOnce([{ id: ORG }]);
    expect((await runServiceEndSweep(at('2026-12-30'))).stopped).toEqual([ORG]);
    expect(logPlatformAction).toHaveBeenCalledTimes(1);
    query.mockReset();
    query.mockResolvedValueOnce([row({ profile: { serviceNotice: { ...told, stoppedOn: '2026-12-30' } } })]);
    expect((await runServiceEndSweep(at('2026-12-31'))).stopped).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('tells the Platform on the first day and when service stops, not every day', async () => {
    query.mockResolvedValueOnce([row()]).mockResolvedValueOnce([{ id: ORG }]);
    await runServiceEndSweep(at('2026-12-28'));
    expect(notifyPlatform.mock.calls.map((c) => c[0].kind)).toEqual(['service_ended']);
    expect(notifyPlatform.mock.calls[0][0]).toMatchObject({ title: 'QA_TEST_Org: free trial ended on 22 Dec 2026', link: `/platform/organizations/${ORG}` });
    query.mockResolvedValueOnce([row({ profile: { serviceNotice: { ...told, lastOn: '2026-12-27' } } })]).mockResolvedValueOnce([{ id: ORG }]);
    expect((await runServiceEndSweep(at('2026-12-28'))).reminded).toEqual([ORG]);
    expect(notifyPlatform).toHaveBeenCalledTimes(1);
    query.mockResolvedValueOnce([row({ profile: { serviceNotice: told } })]).mockResolvedValueOnce([{ id: ORG }]);
    await runServiceEndSweep(at('2026-12-30'));
    expect(notifyPlatform.mock.calls[1][0].kind).toBe('service_stopped');
  });
  it('is off in development unless switched on', () => {
    expect(serviceEndSweepEnabled({})).toBe(true);
    expect(serviceEndSweepEnabled({ APP_ENV: 'development' })).toBe(false);
    expect(serviceEndSweepEnabled({ APP_ENV: 'development', SERVICE_END_SWEEP: 'on' })).toBe(true);
    expect(serviceEndSweepEnabled({ SERVICE_END_SWEEP: 'off' })).toBe(false);
  });
});
