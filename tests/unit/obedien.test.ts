import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Obedien consent management (docs/obedien.md): what is switched on by which
// setting, that only a clear "yes" lets promotional mail out, that a webhook is
// trusted only with a valid signature, and that each report to Obedien keeps
// the same idempotency key until it is delivered.

const st = vi.hoisted(() => ({
  sql: [] as { sql: string; r: Record<string, unknown> }[],
  /** Rows the next statement starting with this text returns. */
  rows: {} as Record<string, unknown[]>,
  notified: [] as { to: string[]; type: string }[]
}));

vi.mock('../../lib/db', () => ({
  db: {},
  isUuid: () => true,
  sequelize: {
    transaction: async (fn: (t: object) => unknown) => fn({}),
    query: async (sql: string, o: { replacements?: Record<string, unknown> } = {}) => {
      const text = sql.trim();
      st.sql.push({ sql: text, r: o.replacements ?? {} });
      return st.rows[Object.keys(st.rows).find((k) => text.startsWith(k)) ?? ''] ?? [];
    }
  }
}));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: vi.fn() }));
vi.mock('../../lib/demoRequestIntake', () => ({ findSalesManagers: async () => [{ id: 'u1', username: 'sales.manager', name: 'S' }], ingestDemoRequest: vi.fn() }));
vi.mock('../../lib/departmentStore', () => ({ listDepartmentManagers: async () => ({}), findHrManagers: () => [{ username: 'hr.manager' }] }));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: async (to: string[], n: { type: string }) => void st.notified.push({ to, type: n.type }) }));
vi.mock('../../lib/platform/rateLimits', () => ({ takeRateLimitSlots: async () => ({ release: async () => undefined, clear: async () => undefined }) }));

import { collectorConfig, marketingPurposeKey, obedienSecretKey, parsePurpose } from '../../lib/obedien/config';
import { ConsentUnknownError, isPermitted, requestIdentityAssertion } from '../../lib/obedien/client';
import { applyConsentEvent, parseConsentEvent, verifyObedienSignature, type ConsentEvent } from '../../lib/obedien/events';
import { deliverReports, recordConsentGiven, reportMarketingWithdrawal, startObedienReports } from '../../lib/obedien/reports';
import { consentOrigins, cspHeaders, nonceCspHeader } from '../../lib/security/contentSecurityPolicy.js';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import { POST as webhook } from '../../app/api/integrations/obedien/webhook/route';
import { POST as consentStep } from '../../app/api/public/demo-request/consent/route';

const ENV = {
  OBEDIEN_API_BASE: 'https://api.obedien.test',
  OBEDIEN_COLLECTOR_SRC: 'https://app.obedien.test/collector/v1/obedien-consent.js',
  OBEDIEN_COLLECTOR_INTEGRITY: 'sha384-abc123',
  OBEDIEN_PUBLISHABLE_KEY: 'pk_live',
  OBEDIEN_SECRET_KEY: 'ak_live',
  OBEDIEN_WEBHOOK_SECRET: 'ws_new,ws_old',
  OBEDIEN_PROCESSOR_ID: '',
  OBEDIEN_CONTACT_PURPOSE: 'contact:2',
  OBEDIEN_RECRUITMENT_PURPOSE: 'recruitment:1',
  OBEDIEN_MARKETING_PURPOSE: 'marketing'
};
const OTHER_ORG = '11111111-1111-4111-8111-111111111111';

const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown>; raw: string }[] = [];
let answer: () => Response | Promise<Response>;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  st.sql = [];
  st.rows = {};
  st.notified = [];
  calls.length = 0;
  answer = () => json({ data: {} });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)), raw: String(init.body) });
    return answer();
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('settings', () => {
  it('reads a purpose as key or key:version', () => {
    expect(parsePurpose('contact:2')).toEqual({ key: 'contact', version: 2 });
    expect(parsePurpose(' marketing ')).toEqual({ key: 'marketing', version: null });
    for (const bad of ['', undefined, 'a b', 'contact:', 'contact:0', 'contact:x']) expect(parsePurpose(bad)).toBeNull();
  });

  it('shows the consent form only with every value it needs, and never with a secret key in the page', () => {
    expect(collectorConfig(ENV)).toEqual({ publishableKey: 'pk_live', apiBase: 'https://api.obedien.test', scriptSrc: ENV.OBEDIEN_COLLECTOR_SRC, integrity: 'sha384-abc123' });
    expect(JSON.stringify(collectorConfig(ENV))).not.toMatch(/ak_|ws_/);
    for (const key of ['OBEDIEN_API_BASE', 'OBEDIEN_COLLECTOR_SRC', 'OBEDIEN_COLLECTOR_INTEGRITY', 'OBEDIEN_PUBLISHABLE_KEY', 'OBEDIEN_SECRET_KEY']) {
      expect(collectorConfig({ ...ENV, [key]: '' }), key).toBeNull();
    }
    expect(collectorConfig({ ...ENV, OBEDIEN_PUBLISHABLE_KEY: 'ak_live' })).toBeNull();
    expect(obedienSecretKey({ ...ENV, OBEDIEN_SECRET_KEY: 'pk_live' })).toBeNull();
  });

  it('checks marketing consent for NANTA only: the account is NANTA’s', () => {
    expect(marketingPurposeKey(NANTA_ORG_ID)).toBe('marketing');
    expect(marketingPurposeKey(OTHER_ORG)).toBeNull();
    expect(marketingPurposeKey(NANTA_ORG_ID, { ...ENV, OBEDIEN_MARKETING_PURPOSE: '' })).toBeNull();
    expect(marketingPurposeKey(NANTA_ORG_ID, {})).toBeNull();
  });

  it('the CSP allows the script and API origins only while the form is on', () => {
    const csp = (env: object) => cspHeaders({ NODE_ENV: 'production', CSP_MODE: 'enforce', ...env })[0].value;
    expect(csp(ENV)).toContain("script-src 'self' 'unsafe-inline' https://app.obedien.test;");
    expect(csp(ENV)).toContain("connect-src 'self' https://api.obedien.test;");
    expect(csp({ ...ENV, OBEDIEN_PUBLISHABLE_KEY: '' })).not.toContain('obedien');
    const built = consentOrigins(ENV).join(' ');
    const nonce = nonceCspHeader({ CSP_SCRIPT_NONCE: 'on', CSP_MODE: 'enforce', NODE_ENV: 'production', CONSENT_ORIGINS: built }, 'a'.repeat(22) + '==')!;
    expect(nonce.value).toContain("connect-src 'self' https://api.obedien.test;");
  });
});

describe('checking consent before use', () => {
  it('only permit: true is a yes', async () => {
    answer = () => json({ data: { permit: true, cacheTtlSeconds: 60 } });
    expect(await isPermitted('a@x.com', 'marketing')).toBe(true);
    expect(calls[0].url).toBe('https://api.obedien.test/api/v1/consent/decisions');
    expect(calls[0].headers.authorization).toBe('Bearer ak_live');
    expect(calls[0].body).toEqual({ principalEmail: 'a@x.com', purposeKey: 'marketing' });
    for (const data of [{ permit: false }, { permit: 'true' }, {}]) {
      answer = () => json({ data });
      expect(await isPermitted('a@x.com', 'marketing')).toBe(false);
    }
    answer = () => json({ error: { code: 'NOT_FOUND' } }, 404);
    expect(await isPermitted('a@x.com', 'marketing')).toBe(false);
  });

  it('no answer is not a yes: it stops the caller', async () => {
    for (const status of [401, 403, 500, 503]) {
      answer = () => json({ error: { code: 'X' } }, status);
      await expect(isPermitted('a@x.com', 'marketing')).rejects.toBeInstanceOf(ConsentUnknownError);
    }
    answer = () => Promise.reject(new Error('timeout'));
    await expect(isPermitted('a@x.com', 'marketing')).rejects.toBeInstanceOf(ConsentUnknownError);
  });
});

describe('the consent step of the demo form', () => {
  const form = { name: 'Asha Patel', company: 'Acme', email: 'Asha@Example.com', mobile: '+91 98000 00000' };
  const step = (body: object, headers: Record<string, string> = {}) =>
    consentStep(new NextRequest('https://matrix-iq.test/api/public/demo-request/consent', { method: 'POST', body: JSON.stringify(body), headers: { host: 'matrix-iq.test', origin: 'https://matrix-iq.test', ...headers } }));

  it('vouches for a typed email as UNVERIFIED, for the page’s own origin', async () => {
    answer = () => json({ data: { assertion: 'tok' } });
    const res = await step(form);
    expect(await res.json()).toEqual({ assertion: 'tok' });
    expect(calls[0].body).toEqual({ principalEmail: 'asha@example.com', origin: 'https://matrix-iq.test', identityAssurance: 'UNVERIFIED' });
  });

  it('never passes on another site’s origin', async () => {
    vi.stubEnv('APP_URL', 'https://matrix-iq.test/');
    answer = () => json({ data: { assertion: 'tok' } });
    await step(form, { origin: 'https://evil.test' });
    expect(calls[0].body.origin).toBe('https://matrix-iq.test');
  });

  it('asks Obedien nothing for a form that would be refused, or for a bot', async () => {
    const bad = await step({ ...form, mobile: '1' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).fields).toHaveProperty('mobile');
    expect(await (await step({ ...form, website: 'http://spam' })).json()).toEqual({ assertion: null });
    expect(calls).toEqual([]);
  });

  it('answers 502 when Obedien refuses, so the page shows its own checkbox', async () => {
    answer = () => json({ error: { code: 'COLLECTOR_ORIGIN_NOT_ALLOWLISTED' } }, 403);
    expect((await step(form)).status).toBe(502);
    expect(await requestIdentityAssertion('a@x.com', 'https://x.test')).toBeNull();
  });
});

const sign = (raw: string, secret = 'ws_new', t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
const eventBody = (over: object = {}, data: object = {}) =>
  JSON.stringify({ id: 'd1', eventId: 'e1', type: 'consent.withdrawn', grantRevision: 4, data: { purposeKey: 'marketing', purposeVersion: 1, principalEmail: 'Asha@Example.com', status: 'WITHDRAWN', ...data }, ...over });

describe('webhook signature', () => {
  const secrets = ['ws_new', 'ws_old'];
  it('accepts either secret while rotating, over the exact body', () => {
    const raw = eventBody();
    expect(verifyObedienSignature(raw, sign(raw), secrets)).toBe(true);
    expect(verifyObedienSignature(raw, sign(raw, 'ws_old'), secrets)).toBe(true);
    expect(verifyObedienSignature(raw, sign(raw, 'ws_other'), secrets)).toBe(false);
    expect(verifyObedienSignature(`${raw} `, sign(raw), secrets)).toBe(false);
  });
  it('refuses an old, missing or malformed signature', () => {
    const raw = eventBody();
    const old = Math.floor(Date.now() / 1000) - 301;
    expect(verifyObedienSignature(raw, sign(raw, 'ws_new', old), secrets)).toBe(false);
    for (const header of [null, '', 't=,v1=', 'v1=abc', `t=${Math.floor(Date.now() / 1000)},v1=é`]) expect(verifyObedienSignature(raw, header, secrets)).toBe(false);
    expect(verifyObedienSignature(raw, sign(raw), [])).toBe(false);
  });
});

describe('webhook', () => {
  const send = (raw: string, signature = sign(raw)) =>
    webhook(new NextRequest('https://matrix-iq.test/api/integrations/obedien/webhook', { method: 'POST', body: raw, headers: { 'x-obedien-signature': signature } }));

  it('touches nothing without a valid signature or a secret', async () => {
    expect((await send(eventBody(), 't=1,v1=00')).status).toBe(401);
    vi.stubEnv('OBEDIEN_WEBHOOK_SECRET', '');
    expect((await send(eventBody())).status).toBe(503);
    expect(st.sql).toEqual([]);
  });

  it('answers 200 to a test and to events it does not know, 422 to a broken one', async () => {
    expect((await send(JSON.stringify({ id: 't', type: 'consent.test' }))).status).toBe(200);
    expect((await send(JSON.stringify({ id: 't', type: 'consent.something_new' }))).status).toBe(200);
    expect((await send(eventBody({ grantRevision: 'x' }))).status).toBe(422);
    expect((await send('not json')).status).toBe(422);
    expect(st.sql).toEqual([]);
  });

  it('puts a marketing withdrawal on the opt-out list, as NANTA', async () => {
    st.rows = { 'INSERT INTO consent_states': [{ id: 's1' }] };
    expect(await (await send(eventBody())).json()).toEqual({ ok: true, result: 'applied' });
    const optOut = st.sql.find((q) => q.sql.startsWith('INSERT INTO email_unsubscribes'))!;
    expect(optOut.r).toEqual({ org: NANTA_ORG_ID, email: 'asha@example.com' });
  });

  it('answers 500 when the change could not be saved, so Obedien sends it again', async () => {
    const { sequelize } = await import('../../lib/db');
    vi.spyOn(sequelize, 'transaction').mockRejectedValueOnce(new Error('connection lost') as never);
    expect((await send(eventBody())).status).toBe(500);
  });
});

describe('applying a change', () => {
  const event = (over: Partial<ConsentEvent> = {}): ConsentEvent => ({ ...(parseConsentEvent(eventBody()) as ConsentEvent), ...over });

  it('ignores a repeated or older event', async () => {
    expect(await applyConsentEvent(event())).toBe('ignored');
    expect(st.sql).toHaveLength(1);
    expect(st.sql[0].sql).toContain('consent_states.grant_revision < EXCLUDED.grant_revision');
  });

  it('a renewed consent only lifts an opt-out that came from Obedien', async () => {
    st.rows = { 'INSERT INTO consent_states': [{ id: 's1' }] };
    await applyConsentEvent(event({ status: 'GRANTED' }));
    expect(st.sql[1].sql).toMatch(/^DELETE FROM email_unsubscribes .* AND source = 'obedien'$/);
  });

  it('tells people about the purposes people have to stop', async () => {
    st.rows = { 'INSERT INTO consent_states': [{ id: 's1' }], 'SELECT l.id': [{ id: 'l1', username: 'rep' }] };
    await applyConsentEvent(event({ purposeKey: 'contact' }));
    await applyConsentEvent(event({ purposeKey: 'recruitment' }));
    await settle();
    expect(st.notified).toContainEqual({ to: ['sales.manager', 'rep'], type: 'consent_contact_stopped' });
    expect(st.notified).toContainEqual({ to: ['hr.manager'], type: 'consent_recruitment_stopped' });
    expect(st.sql.some((q) => q.sql.includes('email_unsubscribes'))).toBe(false);
  });

  it('acknowledges a marketing withdrawal only once acknowledgements are enabled', async () => {
    st.rows = { 'INSERT INTO consent_states': [{ id: 's1' }], 'INSERT INTO consent_outbox': [{ id: 'r1' }] };
    await applyConsentEvent(event());
    expect(st.sql.some((q) => q.sql.startsWith('INSERT INTO consent_outbox'))).toBe(false);
    vi.stubEnv('OBEDIEN_PROCESSOR_ID', 'proc_1');
    await applyConsentEvent(event());
    const queued = st.sql.find((q) => q.sql.startsWith('INSERT INTO consent_outbox'))!;
    expect(queued.r.kind).toBe('acknowledgement');
    expect(JSON.parse(String(queued.r.payload))).toMatchObject({ event_id: 'e1', grant_revision: 4, status: 'processing_stopped' });
  });
});

describe('reports to Obedien', () => {
  it('records a ticked box with the exact text shown', async () => {
    st.rows = { 'INSERT INTO consent_outbox': [{ id: 'r1' }] };
    await recordConsentGiven('contact', 'a@x.com', 'I agree');
    expect(JSON.parse(String(st.sql[0].r.payload))).toEqual({
      principalEmail: 'a@x.com',
      purposeKey: 'contact',
      purposeVersion: 2,
      channel: 'WEB',
      evidence: { action: 'CHECKBOX_TICKED', controlText: 'I agree', preChecked: false, noticeLanguage: 'en' }
    });
  });

  it('does nothing when not set up, for another organization, or without the version', async () => {
    await reportMarketingWithdrawal('a@x.com', OTHER_ORG);
    vi.stubEnv('OBEDIEN_CONTACT_PURPOSE', 'contact');
    await recordConsentGiven('contact', 'a@x.com', 'I agree');
    vi.stubEnv('OBEDIEN_SECRET_KEY', '');
    await reportMarketingWithdrawal('a@x.com', NANTA_ORG_ID);
    await recordConsentGiven('recruitment', 'a@x.com', 'I agree');
    expect(st.sql).toEqual([]);
  });

  const queued = (kind: string, attempts = 1) => {
    st.rows = { 'UPDATE consent_outbox SET attempts': [{ id: 'r1', kind, attempts, payload: { principalEmail: 'a@x.com' } }] };
  };
  const last = () => st.sql[st.sql.length - 1];

  it('sends with the row id as idempotency key and deletes the delivered row', async () => {
    queued('grant');
    expect(await deliverReports()).toEqual({ sent: 1, failed: 0, waiting: 0 });
    expect(calls[0].url).toMatch(/\/consent\/grants$/);
    expect(calls[0].headers['idempotency-key']).toBe('r1');
    expect(last().sql).toMatch(/^DELETE FROM consent_outbox/);
  });

  it('retries an outage or a wrong key, gives up on a refusal, and logs no address', async () => {
    for (const status of [401, 429, 503]) {
      queued('withdrawal', 3);
      answer = () => json({ error: { code: 'BUSY' } }, status);
      expect(await deliverReports()).toMatchObject({ waiting: 1 });
      expect(last().r).toMatchObject({ status: 'pending', error: 'BUSY', minutes: 30 });
    }
    queued('grant');
    answer = () => json({ error: { code: 'CONSENT_PURPOSE_VERSION_STALE' } }, 409);
    expect(await deliverReports()).toMatchObject({ failed: 1 });
    expect(last().r).toMatchObject({ status: 'failed', error: 'CONSENT_PURPOSE_VERSION_STALE' });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('a@x.com');
  });

  it('a withdrawal for someone Obedien does not know is done', async () => {
    queued('withdrawal');
    answer = () => json({ error: { code: 'NOT_FOUND' } }, 404);
    expect(await deliverReports()).toMatchObject({ sent: 1 });
  });

  it('signs an acknowledgement with the newest secret, without the API key', async () => {
    vi.stubEnv('OBEDIEN_PROCESSOR_ID', 'proc_1');
    queued('acknowledgement');
    await deliverReports();
    const { headers, raw } = calls[0];
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headers['x-obedien-signature'])!;
    expect(v1).toBe(createHmac('sha256', 'ws_new').update(`ack.v1.${t}.${raw}`).digest('hex'));
    expect(headers['x-obedien-processor-id']).toBe('proc_1');
    expect(headers.authorization).toBeUndefined();
  });

  it('never retries from a developer’s machine', () => {
    startObedienReports({ ...ENV, APP_ENV: 'development' });
    expect(globalThis.__nantaObedienReports).toBeUndefined();
  });
});
