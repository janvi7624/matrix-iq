import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// An organization's own AI key for its staff chatbot: NANTA's by default, and
// never mixed with it, or with another organization's, once it has its own.

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OPENAI = 'sk-QA_TEST_openai_0000000000001';
const OPENAI_2 = 'sk-QA_TEST_openai_0000000000002';
const ANTHROPIC = 'sk-ant-QA_TEST_000000000000001';

type Row = { id: string; organization_id: string; purpose: string; iv: string; tag: string; ciphertext: string; key_id: string; created_by: string; created_at: string; revoked: boolean };
const st = vi.hoisted(() => ({ rows: [] as Row[], down: false, role: 'owner' as string | null, audit: [] as unknown[] }));

vi.mock('../../lib/infrastructure/controlPlane', () => ({
  controlPlaneSelect: async (_sql: string, r: { orgId: string; purposes: string[] }) => {
    if (st.down) throw new Error('db down');
    return st.rows.filter((x) => x.organization_id === r.orgId && r.purposes.includes(x.purpose) && !x.revoked).reverse();
  },
  controlPlaneSequelize: () => ({
    query: async (sql: string, { replacements: r }: { replacements: Record<string, string> }) => {
      if (sql.includes('INSERT')) st.rows.push({ id: r.id, organization_id: r.orgId, purpose: r.purpose, iv: r.iv, tag: r.tag, ciphertext: r.ciphertext, key_id: r.keyId, created_by: r.by, created_at: '2027-01-01T00:00:00Z', revoked: false });
      else for (const x of st.rows) if (x.organization_id === r.orgId && x.purpose === r.purpose && x.id !== r.exceptId) Object.assign(x, { revoked: true, ciphertext: '' });
    }
  })
}));
vi.mock('../../lib/platform/viewer', () => ({
  PLATFORM_PERMISSIONS: {},
  getPlatformViewer: async () => (st.role ? { id: 'p', email: 'p@example.test', role: st.role } : null),
  platformCan: (v: { role: string }, permission: string) => permission === 'manageInfrastructure' && v.role === 'owner'
}));
vi.mock('../../lib/platform/stepUp', () => ({ requireStepUp: () => null }));
vi.mock('../../lib/platform/store', () => ({ findOrganization: async (id: string) => ({ id, status: 'active' }), logPlatformAction: async (a: unknown) => void st.audit.push(a) }));
vi.mock('../../lib/db', () => ({ isUuid: () => true }));

import { chatEnvFor, checkOrgAiKey, listOrgAiKeys, removeOrgAiKey, saveOrgAiKey } from '../../lib/chat/orgAiKeys';
import { orgAiKeyProblem } from '../../lib/chat/orgAiKeyShared';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import { DELETE, PUT } from '../../app/api/platform/organizations/[id]/infrastructure/ai-key/route';

const keysOf = async (orgId: string) => {
  const { env, ownKeys } = await chatEnvFor(orgId);
  return { ownKeys, openai: env.OPENAI_API_KEY, anthropic: env.ANTHROPIC_API_KEY };
};
const NANTA = { ownKeys: false, openai: 'nanta-openai', anthropic: 'nanta-anthropic' };
const call = (fn: typeof PUT, id: string, body: unknown) => fn(new NextRequest('http://localhost/x', { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  Object.assign(st, { rows: [], down: false, role: 'owner', audit: [] });
  vi.stubEnv('INFRA_VAULT_KEYS', randomBytes(32).toString('base64'));
  vi.stubEnv('OPENAI_API_KEY', 'nanta-openai');
  vi.stubEnv('ANTHROPIC_API_KEY', 'nanta-anthropic');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('which key the chatbot uses', () => {
  it('NANTA’s by default', async () => {
    expect(await keysOf(A)).toEqual(NANTA);
  });

  it('only its own once it has one, and nobody else’s changes', async () => {
    await saveOrgAiKey(A, 'openai', OPENAI, 'p');
    expect(await keysOf(A)).toEqual({ ownKeys: true, openai: OPENAI, anthropic: undefined });
    expect(await keysOf(B)).toEqual(NANTA);
    expect(await keysOf(NANTA_ORG_ID)).toEqual(NANTA);
    expect(process.env.OPENAI_API_KEY).toBe('nanta-openai');
  });

  it('replacing erases the old key; removing the last goes back to NANTA’s', async () => {
    await saveOrgAiKey(A, 'openai', OPENAI, 'p');
    await saveOrgAiKey(A, 'openai', OPENAI_2, 'p');
    await saveOrgAiKey(A, 'anthropic', ANTHROPIC, 'p');
    expect(await keysOf(A)).toEqual({ ownKeys: true, openai: OPENAI_2, anthropic: ANTHROPIC });
    expect(st.rows[0]).toMatchObject({ revoked: true, ciphertext: '' });
    await removeOrgAiKey(A, 'openai');
    expect(await keysOf(A)).toEqual({ ownKeys: true, openai: undefined, anthropic: ANTHROPIC });
    await removeOrgAiKey(A, 'anthropic');
    expect(await keysOf(A)).toEqual(NANTA);
  });

  it('an unreadable key, or one copied from another organization, never falls back to NANTA’s', async () => {
    await saveOrgAiKey(A, 'openai', OPENAI, 'p');
    st.rows.push({ ...st.rows[0], organization_id: B });
    expect(await keysOf(B)).toEqual({ ownKeys: true, openai: undefined, anthropic: undefined });
    vi.stubEnv('INFRA_VAULT_KEYS', randomBytes(32).toString('base64'));
    expect(await keysOf(A)).toEqual({ ownKeys: true, openai: undefined, anthropic: undefined });
    st.down = true;
    expect(await keysOf(A)).toEqual({ ownKeys: false, openai: undefined, anthropic: undefined });
  });
});

describe('the key itself', () => {
  it('is checked for the right company', () => {
    expect(orgAiKeyProblem('openai', OPENAI)).toBeNull();
    expect(orgAiKeyProblem('anthropic', ANTHROPIC)).toBeNull();
    for (const [p, k] of [['openai', ANTHROPIC], ['anthropic', OPENAI], ['openai', ''], ['openai', 'hello'], ['openai', `${OPENAI} x`]] as const) expect(orgAiKeyProblem(p, k)).toBeTruthy();
  });

  it('only a clear refusal counts as refused', async () => {
    const answer = (status: number) => checkOrgAiKey('openai', OPENAI, (async () => new Response('', { status })) as never);
    expect(await Promise.all([200, 401, 403, 500].map(answer))).toEqual(['ok', 'refused', 'unknown', 'unknown']);
    expect(await checkOrgAiKey('openai', OPENAI, (async () => { throw new Error(); }) as never)).toBe('unknown');
  });
});

describe('/api/platform/organizations/[id]/infrastructure/ai-key', () => {
  it('saves and removes, without returning, storing or logging the key in clear', async () => {
    const saved = await call(PUT, A, { provider: 'openai', key: ` ${OPENAI} ` });
    expect(saved.status).toBe(200);
    const body = await saved.json();
    expect(body).toMatchObject({ confirmed: true, keys: [{ provider: 'openai', addedBy: 'p@example.test' }] });
    expect(JSON.stringify([body, st.rows, st.audit])).not.toContain(OPENAI);
    expect(st.audit).toHaveLength(1);
    expect((await call(DELETE, A, { provider: 'openai' })).status).toBe(200);
    expect(await listOrgAiKeys(A)).toEqual([]);
  });

  it('a refused key changes nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
    expect((await call(PUT, A, { provider: 'openai', key: OPENAI })).status).toBe(400);
    expect(st.rows).toEqual([]);
  });

  it('only platform owners, and not for NANTA', async () => {
    expect((await call(PUT, NANTA_ORG_ID, { provider: 'openai', key: OPENAI })).status).toBe(409);
    st.role = 'admin';
    expect((await call(PUT, A, { provider: 'openai', key: OPENAI })).status).toBe(403);
    expect((await call(DELETE, A, { provider: 'openai' })).status).toBe(403);
    st.role = null;
    expect((await call(PUT, A, { provider: 'openai', key: OPENAI })).status).toBe(401);
    expect(st.rows).toEqual([]);
  });
});
