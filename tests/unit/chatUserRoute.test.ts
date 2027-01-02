import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Commit 4: ChatViewer from the DB, same-origin guard, cache refresh keys,
// route refusal path, ownership, one running response.

const state = vi.hoisted(() => ({
  session: null as null | Record<string, unknown>,
  status: null as null | Record<string, unknown>,
  userRow: null as null | Record<string, unknown>,
  ai: null as null | Record<string, unknown>,
  owned: null as null | { get: (k: string) => unknown },
  lock: 'run-1' as string | null
}));

vi.mock('../../lib/chat/orgAiKeys', () => ({ chatEnvFor: async () => ({ env: process.env, ownKeys: false }) }));
vi.mock('../../lib/db', () => ({
  db: {
    User: { findOne: vi.fn(async () => (state.userRow ? { get: () => state.userRow } : null)) },
    Role: {},
    ChatConversation: { update: vi.fn() }
  },
  isUuid: () => true
}));
vi.mock('../../lib/auth', () => ({
  getSessionFromRequest: vi.fn(async () => state.session),
  isSessionEpochCurrent: vi.fn(() => true)
}));
vi.mock('../../lib/userStore', () => ({ findUserStatusById: vi.fn(async () => state.status) }));
vi.mock('../../lib/tenant/orgStatus', () => ({ getOrgStatus: vi.fn(async () => 'active'), orgIsBlocked: () => false }));
vi.mock('../../lib/departmentStore', () => ({ departmentsManagedBy: vi.fn(async () => []), isUserADepartmentManager: vi.fn(async () => false) }));
vi.mock('../../lib/departmentScope', () => ({ resolveVisibilityScope: vi.fn(async () => ({ seesOrgWide: false, scopedUserIds: [] })) }));
vi.mock('../../lib/moduleConfigStore', () => ({ isModuleAccessAllowed: vi.fn(async () => true), isModuleActionAllowed: vi.fn(async () => true) }));
vi.mock('../../lib/ai/aiSettingsStore', () => ({ getAiSettings: vi.fn(async () => state.ai) }));
vi.mock('../../lib/chat/user/conversationStore', () => ({
  findOwnedConversation: vi.fn(async () => state.owned),
  createConversation: vi.fn(async () => ({ get: (k: string) => (k === 'id' ? 'c-new' : '') })),
  listMessages: vi.fn(async () => []),
  toStoredTurns: vi.fn(() => []),
  saveUserMessage: vi.fn(),
  saveAssistantMessage: vi.fn(async () => {}),
  updateFingerprint: vi.fn(),
  listOwnedConversations: vi.fn(async () => []),
  deleteOwnedConversation: vi.fn(async () => false)
}));
vi.mock('../../lib/chat/runLock', () => ({ RUN_LOCK_SECONDS: 120, acquireRunLock: vi.fn(async () => state.lock), releaseRunLock: vi.fn(async () => true) }));
vi.mock('../../lib/chat/costLedgerDb', () => ({ DbCostLedger: class { async reserve() { return 'r'; } async settle() {} } }));
vi.mock('../../lib/chat/user/aiRunLog', () => ({ logChatAttempts: vi.fn(async () => null) }));

import { buildChatViewer } from '../../lib/chat/user/chatViewer';
import { isSameOriginRequest } from '../../lib/chat/sameOrigin';
import { ROLES_CACHE_KEY, DEPARTMENTS_CACHE_KEY, MODULES_CACHE_PREFIX } from '../../lib/chat/user/freshPermissions';
import { POST } from '../../app/api/chat/user/route';
import { GET as getConversation } from '../../app/api/chat/conversations/[id]/route';
import { AI_SETTINGS_DEFAULTS } from '../../lib/ai/types';

const UID = '11111111-2222-3333-4444-555555555555';
const ORG = '99999999-0000-0000-0000-000000000001';

function headers(h: Record<string, string>) {
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (n: string) => lower[n.toLowerCase()] ?? null };
}
function request(body: unknown, h: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) {
  return { headers: headers(h), json: async () => body, signal: new AbortController().signal } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.session = { sub: UID, orgId: ORG, username: 'priya', role: 'admin', exp: 0 }; // token says ADMIN
  state.status = { id: UID, status: 'active', name: 'Priya', partnerId: '', sessionEpoch: null, organizationId: ORG };
  state.userRow = { id: UID, username: 'priya', name: 'Priya', department: 'Sales', departmentId: 'd-sales', status: 'active', role: { key: 'user', isPrivileged: false, status: 'active', permissions: {} } }; // DB says USER
  state.ai = { ...AI_SETTINGS_DEFAULTS, chat: { ...AI_SETTINGS_DEFAULTS.chat, userEnabled: true, modules: { tasks: true, leads: false, projects: false } } };
  state.owned = null;
  state.lock = 'run-1';
  process.env.CHAT_STUB_PROVIDER = '';
  globalThis.__nantaRateLimits = undefined;
});

describe('buildChatViewer', () => {
  it('takes role and privilege from the DB role row, not the token', async () => {
    const v = await buildChatViewer(state.session as never);
    expect(v).toMatchObject({ roleKey: 'user', isPrivileged: false, viewAllDepartments: false, departmentId: 'd-sales', orgId: ORG });
  });

  it('refuses inactive users, partners, missing sessions and inactive DB rows', async () => {
    expect(await buildChatViewer(null)).toBeNull();
    state.status = { ...state.status, status: 'inactive' };
    expect(await buildChatViewer(state.session as never)).toBeNull();
    state.status = { ...state.status, status: 'active', partnerId: 'p1' };
    expect(await buildChatViewer(state.session as never)).toBeNull();
    state.status = { ...state.status, partnerId: '' };
    state.userRow = { ...state.userRow, status: 'inactive' };
    expect(await buildChatViewer(state.session as never)).toBeNull();
  });

  it('an inactive role grants no privilege', async () => {
    state.userRow = { ...state.userRow, role: { key: 'admin', isPrivileged: true, status: 'inactive', permissions: { viewAllDepartments: true } } };
    expect(await buildChatViewer(state.session as never)).toMatchObject({ isPrivileged: false, viewAllDepartments: false });
  });
});

describe('same-origin (CSRF) guard', () => {
  it.each([
    [{ 'sec-fetch-site': 'same-origin' }, true],
    [{ 'sec-fetch-site': 'cross-site' }, false],
    [{ 'sec-fetch-site': 'same-site' }, false],
    [{ origin: 'https://app.example.com', host: 'app.example.com' }, true],
    [{ origin: 'https://evil.example', host: 'app.example.com' }, false],
    [{ origin: 'https://app.example.com', 'x-forwarded-host': 'app.example.com', host: 'internal:3000' }, true],
    [{ host: 'app.example.com' }, false]
  ])('%o → %s', (h, ok) => {
    expect(isSameOriginRequest(headers(h as Record<string, string>))).toBe(ok);
  });
});

describe('permission cache refresh keys match the stores', () => {
  it('uses the exact cache keys declared in roleStore / departmentStore / moduleConfigStore', () => {
    const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
    expect(src('lib/roleStore.ts')).toContain(`const ROLES_CACHE_KEY = '${ROLES_CACHE_KEY}'`);
    expect(src('lib/departmentStore.ts')).toContain(`const DEPARTMENTS_CACHE_KEY = '${DEPARTMENTS_CACHE_KEY}'`);
    expect(src('lib/moduleConfigStore.ts')).toContain(`const MODULES_CACHE_PREFIX = '${MODULES_CACHE_PREFIX}'`);
  });
});

describe('POST /api/chat/user guards', () => {
  it('cross-origin → 403 before anything else', async () => {
    const res = await POST(request({ message: 'hi' }, { origin: 'https://evil.example', host: 'app' }));
    expect(res.status).toBe(403);
  });

  it('no session → 401', async () => {
    state.session = null;
    expect((await POST(request({ message: 'hi' }))).status).toBe(401);
  });

  it('flag off → 403 disabled', async () => {
    state.ai = { ...AI_SETTINGS_DEFAULTS };
    const res = await POST(request({ message: 'hi' }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('disabled');
  });

  it.each([[[]], [['anthropic']]])('no usable provider (approved: %j) → built-in answers, and no request leaves the server', async (approved) => {
    const outside = vi.spyOn(globalThis, 'fetch');
    state.ai = { ...(state.ai as object), internalChatApprovedProviders: approved } as never;
    const res = await POST(request({ message: 'my tasks' }));
    expect(res.status).toBe(200);
    const text = await new Response(res.body).text();
    expect(text).toMatch(/"name":"get_my_pending_tasks"/);
    expect(text).toMatch(/"type":"done"/);
    expect(text).not.toMatch(/\[stub\]/);
    expect(outside).not.toHaveBeenCalled();
    outside.mockRestore();
  });

  it('no module on → 403', async () => {
    process.env.CHAT_STUB_PROVIDER = 'true';
    state.ai = { ...(state.ai as object), chat: { ...AI_SETTINGS_DEFAULTS.chat, userEnabled: true } } as never;
    const res = await POST(request({ message: 'hi' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'disabled' });
  });

  it('invalid body / oversize message → 400', async () => {
    expect((await POST(request({ message: '' }))).status).toBe(400);
    expect((await POST(request({ message: 'x'.repeat(2001) }))).status).toBe(400);
  });

  it("someone else's conversationId → 404", async () => {
    process.env.CHAT_STUB_PROVIDER = 'true';
    state.owned = null;
    const res = await POST(request({ message: 'hi', conversationId: '22222222-2222-2222-2222-222222222222' }));
    expect(res.status).toBe(404);
  });

  it('a reply already running → 409 busy', async () => {
    process.env.CHAT_STUB_PROVIDER = 'true';
    state.lock = null;
    const res = await POST(request({ message: 'hi' }));
    expect(res.status).toBe(409);
  });

  it('stub provider (dev only) streams SSE through the tool loop and ends with done', async () => {
    process.env.CHAT_STUB_PROVIDER = 'true';
    const res = await POST(request({ message: 'my tasks?' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const text = await new Response(res.body).text();
    expect(text).toMatch(/"type":"tool_status"/);
    expect(text).toMatch(/"type":"done"/);
  });
});

describe('GET /api/chat/conversations/:id', () => {
  it('not the owner → 404', async () => {
    state.owned = null;
    const res = await getConversation({ headers: headers({}) } as never, { params: Promise.resolve({ id: '22222222-2222-2222-2222-222222222222' }) });
    expect(res.status).toBe(404);
  });
});

describe('static rules for lib/chat/user', () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : [p];
    });
  }
  const userFiles = [...files(join(process.cwd(), 'lib/chat/user')), join(process.cwd(), 'app/api/chat/user/route.ts')];

  it('never uses getViewerContext, the token role or token isPrivileged', () => {
    // One exception: look_up and look_up_custom REFUSE when the token role is not the live one. They never grant anything from it.
    const refusal = 'if (!ctx.session || ctx.session.role !== ctx.viewer.roleKey) return noAccess;';
    expect(userFiles.filter((f) => readFileSync(f, 'utf8').includes(refusal))).toHaveLength(2);
    for (const f of userFiles) {
      const src = readFileSync(f, 'utf8').replace(refusal, '');
      expect(src, f).not.toMatch(/getViewerContext\(|session\.role|session\.isPrivileged/);
    }
  });

  it('never imports the routes/helpers the chatbot must not reuse', () => {
    for (const f of userFiles) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/listLightUnscoped|canManageGeneralTask|api\/search|readAllBySourceModule|listForProject/);
    }
  });
});
