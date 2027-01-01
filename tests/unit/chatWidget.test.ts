import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const state = vi.hoisted(() => ({ viewer: null as null | { orgId: string; name: string }, userEnabled: true, allowed: ['stub'] as string[] }));
vi.mock('../../lib/chat/orgAiKeys', () => ({ chatEnvFor: async () => ({ env: process.env, ownKeys: false }) }));
vi.mock('../../components/ui/AppLink', () => ({ default: (p: { href: string; children: unknown }) => createElement('a', { href: p.href }, p.children as never) }));
vi.mock('../../lib/auth', () => ({ getSessionFromRequest: vi.fn(async () => null) }));
vi.mock('../../lib/chat/user/chatViewer', () => ({ buildChatViewer: vi.fn(async () => state.viewer) }));
vi.mock('../../lib/tenant/context', () => ({ runAsOrg: (_: string, fn: () => unknown) => fn() }));
vi.mock('../../lib/ai/aiSettingsStore', () => ({ getAiSettings: vi.fn(async () => ({ chat: { userEnabled: state.userEnabled, modules: {} } })) }));
vi.mock('../../lib/chat/user/freshPermissions', () => ({ refreshPermissionCaches: vi.fn() }));
vi.mock('../../lib/chat/user/providers', () => ({ userChatGate: vi.fn((ai: { chat: { userEnabled: boolean } }) => ({ open: ai.chat.userEnabled && state.allowed.length > 0 })) }));
vi.mock('../../lib/chat/user/tools/moduleGate', () => ({ openChatModules: vi.fn(async () => ['leads']) }));

import { GET } from '../../app/api/chat/status/route';
import ChatAnswer from '../../components/chat/ChatAnswer';
import { clearFetchCache } from '../../lib/fetchCached';
import * as chat from '../../lib/chat/client/chatStore';
import { pageContextFrom, problemFor, safeChatHref, suggestionsFor } from '../../lib/chat/client/text';

const ID = '11111111-1111-4111-8111-111111111111';
const CONV = '22222222-2222-4222-8222-222222222222';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const last = () => chat.getChatState().items.at(-1)!;

/** A streaming reply the test can feed; it errors when the client aborts. */
function stream(signal?: AbortSignal | null) {
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (x) => void (c = x) });
  signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
  const enc = new TextEncoder();
  return {
    res: new Response(body, { status: 200 }),
    raw: (b: Uint8Array) => c.enqueue(b),
    send: (...ev: object[]) => ev.forEach((e) => c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))),
    end: () => c.close()
  };
}
const fetchMock = vi.fn();
const sent = (i: number) => JSON.parse(fetchMock.mock.calls[i][1].body);

beforeEach(() => {
  state.viewer = { orgId: 'o', name: 'Asha' };
  state.userEnabled = true;
  state.allowed = ['stub'];
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', { location: { pathname: '/leads', search: `?focus=${ID}` } });
  chat.resetChat();
});
afterEach(() => vi.unstubAllGlobals());

describe('GET /api/chat/status', () => {
  const status = async () => (await GET({} as never)).json();
  it('is available with the modules open to this user', async () => {
    expect(await status()).toEqual({ available: true, name: 'Asha', modules: ['leads'] });
  });
  it('is off, without a reason, when switched off, when it cannot answer, or without a chat viewer', async () => {
    state.userEnabled = false;
    expect(await status()).toEqual({ available: false });
    state.userEnabled = true;
    state.allowed = [];
    expect(await status()).toEqual({ available: false });
    state.allowed = ['stub'];
    state.viewer = null;
    expect(await status()).toEqual({ available: false });
  });
});

describe('answers', () => {
  const html = (text: string) => renderToStaticMarkup(createElement(ChatAnswer, { text }));
  it('never renders HTML, images or outside links', () => {
    const out = html('**ok** <script>alert(1)</script> <b onclick="x()">b</b> ![p](https://evil.test/p.png) [out](https://evil.test) [js](javascript:alert(1)) [lead](/leads?focus=1)');
    expect(out).toContain('<strong>ok</strong>');
    expect(out).not.toMatch(/<script|onclick|<img|evil\.test|javascript:/);
    expect(out).toContain('<a href="/leads?focus=1">lead</a>');
    expect(out.match(/<a /g)).toHaveLength(1);
  });
  it('allows only pages of this app', () => {
    for (const bad of [undefined, '', 'https://a.b', '//a.b', '/\\a.b', '/a\\b', 'javascript:x', 'mailto:a@b.c', '/api/leads', '/a b']) expect(safeChatHref(bad), String(bad)).toBeNull();
    expect(safeChatHref('/my-tasks/1')).toBe('/my-tasks/1');
  });
});

describe('suggestions and page context', () => {
  it('suggests only from open modules', () => {
    expect(suggestionsFor([], 'en')).toEqual([]);
    expect(suggestionsFor(['leads'], 'gu')).toEqual(['મારી નવી લીડ બતાવો']);
    expect(suggestionsFor(['leads', 'follow-ups', 'my-tasks', 'tms-tasks', 'team-tasks'], 'en')).toHaveLength(4);
  });
  it('reads the open record from the address', () => {
    expect(pageContextFrom('/leads', `?focus=${ID}`)).toEqual({ type: 'lead', id: ID });
    expect(pageContextFrom(`/my-tasks/${ID}`, '')).toEqual({ type: 'general_task', id: ID });
    expect(pageContextFrom(`/tms/tasks/${ID}`, '')).toEqual({ type: 'tms_task', id: ID });
    expect(pageContextFrom('/leads', '?focus=abc')).toBeUndefined();
    expect(pageContextFrom('/dashboard', `?focus=${ID}`)).toBeUndefined();
  });
});

describe('chat store', () => {
  it('shows the stream as it arrives, including Gujarati split across network chunks', async () => {
    const s = stream();
    fetchMock.mockResolvedValueOnce(s.res);
    const done = chat.sendMessage(' my leads ');
    expect(sent(0)).toEqual({ message: 'my leads', locale: 'en', page: { type: 'lead', id: ID } });
    s.send({ type: 'start', conversationId: CONV }, { type: 'tool_status', name: 'search_leads', state: 'running' });
    await vi.waitFor(() => expect(last().tools).toEqual([{ name: 'search_leads', state: 'running' }]));
    const card = { type: 'lead', id: ID, title: 'QA', href: `/leads?focus=${ID}` };
    s.send({ type: 'tool_status', name: 'search_leads', state: 'done' }, { type: 'records', records: [card] });
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ type: 'text', delta: 'રમેશ' })}\n\n`);
    s.raw(bytes.slice(0, 32));
    s.raw(bytes.slice(32));
    s.send({ type: 'done', incomplete: false });
    s.end();
    await done;
    expect(last()).toMatchObject({ content: 'રમેશ', records: [card], tools: [{ name: 'search_leads', state: 'done' }], problem: null, incomplete: false });
    expect(chat.getChatState()).toMatchObject({ running: false, conversationId: CONV });
  });

  it('stop keeps the partial answer; retry resends the question and waits out the closing reply', async () => {
    let s!: ReturnType<typeof stream>;
    fetchMock.mockImplementationOnce(async (_u, o) => (s = stream(o.signal)).res);
    const done = chat.sendMessage('q');
    await vi.waitFor(() => expect(s).toBeTruthy());
    s.send({ type: 'start', conversationId: CONV }, { type: 'text', delta: 'half' });
    await vi.waitFor(() => expect(last().content).toBe('half'));
    chat.stopReply();
    await done;
    expect(last()).toMatchObject({ content: 'half', problem: 'stopped', incomplete: true });

    const s2 = stream();
    fetchMock.mockResolvedValueOnce(json(409, { code: 'busy' })).mockResolvedValueOnce(s2.res);
    chat.retryLast();
    s2.send({ type: 'text', delta: 'full' }, { type: 'done' });
    s2.end();
    await vi.waitFor(() => expect(chat.getChatState().running).toBe(false), { timeout: 3000 });
    expect(chat.getChatState().items.map((i) => i.content)).toEqual(['q', 'full']);
    expect(sent(2)).toMatchObject({ message: 'q', conversationId: CONV });
  });

  it('signing out stops the stream and clears everything; late events change nothing', async () => {
    let s!: ReturnType<typeof stream>;
    let signal!: AbortSignal;
    fetchMock.mockImplementationOnce(async (_u, o) => ((signal = o.signal), (s = stream(o.signal)).res));
    const done = chat.sendMessage('secret');
    await vi.waitFor(() => expect(s).toBeTruthy());
    s.send({ type: 'start', conversationId: CONV });
    await vi.waitFor(() => expect(chat.getChatState().conversationId).toBe(CONV));
    clearFetchCache();
    await done;
    expect(signal.aborted).toBe(true);
    expect(chat.getChatState()).toMatchObject({ status: null, open: false, conversationId: null, items: [], running: false, history: null });
  });

  it('gives every refusal its own message', async () => {
    const cases: [number, object, string][] = [
      [409, { code: 'busy' }, 'busy'], [429, { code: 'hourly_limit' }, 'hourly_limit'], [429, { code: 'daily_limit' }, 'daily_limit'],
      [403, { code: 'disabled' }, 'disabled'], [503, { code: 'no_approved_provider' }, 'no_approved_provider'], [401, {}, 'signed_out'], [404, {}, 'not_found'], [500, {}, 'internal_error']
    ];
    for (const [status, body, problem] of cases) {
      chat.resetChat();
      fetchMock.mockResolvedValueOnce(json(status, body));
      await chat.sendMessage('q');
      expect(last().problem).toBe(problem);
      expect(problemFor(problem).text).not.toMatch(/undefined|_/);
    }
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    await chat.sendMessage('q');
    expect(last().problem).toBe('offline');
  });

  it('a stream that ends without a final event is a failure, not a finished answer', async () => {
    const s = stream();
    fetchMock.mockResolvedValueOnce(s.res);
    const done = chat.sendMessage('q');
    s.send({ type: 'text', delta: 'par' });
    s.end();
    await done;
    expect(last()).toMatchObject({ content: 'par', incomplete: true, problem: 'offline' });
  });

  it('deleting the open chat clears it; a failed delete keeps it', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { messages: [{ role: 'user', content: 'q', records: [], incomplete: false }] }));
    await chat.openConversation(CONV);
    fetchMock.mockResolvedValueOnce(json(500, {}));
    expect(await chat.deleteConversation(CONV)).toBe(false);
    expect(chat.getChatState().items).toHaveLength(1);
    fetchMock.mockResolvedValueOnce(json(200, {}));
    expect(await chat.deleteConversation(CONV)).toBe(true);
    expect(chat.getChatState()).toMatchObject({ conversationId: null, items: [] });
  });
});
