import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Festival greetings with Obedien set up (docs/obedien.md): a client is mailed
// only after a clear yes, employees are not asked about, and when Obedien can't
// be reached the campaign goes back to 'approved' for the next sweep instead of
// mailing anyone on a guess.

const st = vi.hoisted(() => ({
  status: 'approved',
  sent: [] as string[],
  recorded: [] as string[],
  notes: [] as string[]
}));

vi.mock('../../lib/db', () => {
  const row = (values: Record<string, unknown>) => ({ get: (k: unknown) => (typeof k === 'string' ? values[k] : values), update: async () => undefined });
  return {
    sequelize: {},
    db: {
      FestivalCampaign: {
        findByPk: async () => row({ id: 'c1', status: st.status, festival: { name: 'Diwali', date: '2026-11-08', greeting: 'Hi' } }),
        update: async (patch: { status?: string }, { where }: { where: { status?: unknown } }) => {
          if (typeof where.status === 'string' && where.status !== st.status) return [0];
          if (patch.status) st.status = patch.status;
          return [1];
        }
      },
      FestivalCampaignSend: {
        create: async ({ email }: { email: string }) => {
          if (st.recorded.includes(email)) throw Object.assign(new Error('dup'), { name: 'SequelizeUniqueConstraintError' });
          st.recorded.push(email);
          return row({ email });
        },
        count: async ({ where }: { where: { status: unknown } }) => (where.status === 'failed' ? 0 : st.recorded.length)
      },
      Project: { findAll: async () => [row({ email: 'yes@client.com', client_name: 'Yes', company: '' }), row({ email: 'no@client.com', client_name: 'No', company: '' })] },
      Lead: { findAll: async () => [] },
      EmailUnsubscribe: { findAll: async () => [] }
    }
  };
});
vi.mock('../../lib/userStore', () => ({ listUsers: async () => [{ username: 'emp', name: 'Emp', email: 'Emp@nanta.com', status: 'active', role: 'admin' }], findUserByUsername: async () => null }));
vi.mock('../../lib/departmentStore', () => ({ listDepartmentManagers: async () => ({}), findHrManagers: () => [] }));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: async (_: string[], n: { body: string }) => void st.notes.push(n.body) }));
vi.mock('../../lib/email/emailService', () => ({ isEmailConfigured: () => true, sendEmail: async ({ to }: { to: string }) => void st.sent.push(to) }));
vi.mock('../../lib/safeOrgBranding', () => ({ safeCurrentOrgBranding: async () => undefined }));
vi.mock('../../lib/marketingRequestStore', () => ({ marketingRequestStore: {} }));
vi.mock('../../lib/appConfigStore', () => ({ getAppConfig: async () => ({}) }));
vi.mock('../../lib/hrAccess', () => ({ requireHrModule: async () => false }));
vi.mock('../../lib/permissions', () => ({ isMarketingManager: () => false }));

import { executeCampaignSend } from '../../lib/festivalCampaignStore';
import { runAsOrg } from '../../lib/tenant/context';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';

const asked: string[] = [];
let down = false;

beforeEach(() => {
  Object.assign(st, { status: 'approved', sent: [], recorded: [], notes: [] });
  asked.length = 0;
  down = false;
  vi.stubEnv('FESTIVAL_CLIENT_MAIL_ENABLED', 'true');
  vi.stubEnv('OBEDIEN_API_BASE', 'https://api.obedien.test');
  vi.stubEnv('OBEDIEN_SECRET_KEY', 'ak_x');
  vi.stubEnv('OBEDIEN_MARKETING_PURPOSE', 'marketing');
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    if (down) throw new Error('unreachable');
    const { principalEmail } = JSON.parse(String(init.body)) as { principalEmail: string };
    asked.push(principalEmail);
    return new Response(JSON.stringify({ data: { permit: principalEmail === 'yes@client.com' } }));
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const send = (org = NANTA_ORG_ID) => runAsOrg(org, () => executeCampaignSend('c1'));

describe('festival greetings and consent', () => {
  it('mails clients who agreed, and employees without asking', async () => {
    await send();
    expect(st.sent.sort()).toEqual(['emp@nanta.com', 'yes@client.com']);
    expect(asked.sort()).toEqual(['no@client.com', 'yes@client.com']);
    expect(st.status).toBe('sent');
    expect(st.notes.join()).toContain('1 without marketing consent in Obedien');
  });

  it('mails nobody while Obedien can’t be reached, then goes on at the next sweep', async () => {
    down = true;
    await expect(send()).rejects.toThrow(/could not be checked/);
    expect(st.sent).toEqual([]);
    expect(st.status).toBe('approved');
    down = false;
    await send();
    expect(st.sent.sort()).toEqual(['emp@nanta.com', 'yes@client.com']);
  });

  it('works as before without a marketing purpose, and for other organizations', async () => {
    await send('11111111-1111-4111-8111-111111111111');
    expect(st.sent).toHaveLength(3);
    Object.assign(st, { status: 'approved', sent: [], recorded: [] });
    vi.stubEnv('OBEDIEN_MARKETING_PURPOSE', '');
    await send();
    expect(st.sent).toHaveLength(3);
    expect(asked).toEqual([]);
  });
});
