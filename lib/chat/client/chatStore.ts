'use client';

import { useSyncExternalStore } from 'react';
import { onFetchCacheClear } from '../../fetchCached';
import { pageContextFrom, type ChatLocale } from './text';

// The chat widget's state. It lives outside React because every page renders
// its own AppShell: opening a record card must not lose the chat or cut a
// running reply. Signing out clears it and stops the stream (clearFetchCache
// runs on every sign-out path). Nothing is written to browser storage.

export interface ChatCard {
  type: string;
  id: string;
  title: string;
  href: string;
}
export interface ChatItem {
  key: string;
  role: 'user' | 'assistant';
  content: string;
  records: ChatCard[];
  tools: { name: string; state: 'running' | 'done' | 'failed' }[];
  incomplete: boolean;
  /** Stopped at the maximum answer length. */
  cutOff: boolean;
  /** Saved answer the user may no longer see: no text or cards were sent. */
  hidden: boolean;
  problem: string | null;
}
export interface ChatSummary {
  id: string;
  title: string;
  last_message_at: string;
}
export interface ChatState {
  status: { available: boolean; name: string; modules: string[]; /** Answers come from built-in rules, without AI. */ builtIn: boolean } | null;
  open: boolean;
  view: 'chat' | 'history';
  locale: ChatLocale;
  conversationId: string | null;
  items: ChatItem[];
  running: boolean;
  loading: boolean;
  history: ChatSummary[] | null;
  historyFailed: boolean;
}

const EMPTY: ChatState = { status: null, open: false, view: 'chat', locale: 'en', conversationId: null, items: [], running: false, loading: false, history: null, historyFailed: false };
let state: ChatState = EMPTY;
const listeners = new Set<() => void>();
let abort: AbortController | null = null;
let statusRequest: Promise<void> | null = null;
/** Bumped by anything that replaces the conversation; late work for an older one is dropped. */
let epoch = 0;
let lastStopAt = 0;
let seq = 0;

function set(patch: Partial<ChatState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
export const getChatState = () => state;
export function useChat(): ChatState {
  return useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), getChatState, () => EMPTY);
}
const item = (role: ChatItem['role'], content: string, over: Partial<ChatItem> = {}): ChatItem => ({ key: `m${++seq}`, role, content, records: [], tools: [], incomplete: false, cutOff: false, hidden: false, problem: null, ...over });

/** Signed out: forget everything and stop the stream. */
export function resetChat(): void {
  epoch += 1;
  abort?.abort();
  abort = null;
  statusRequest = null;
  lastStopAt = 0;
  set(EMPTY);
}
onFetchCacheClear(resetChat);

export function loadChatStatus(): Promise<void> {
  if (state.status) return Promise.resolve();
  const mine = epoch;
  return (statusRequest ??= (async () => {
    const body = await fetch('/api/chat/status').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (mine !== epoch) return;
    set({ status: { available: !!body?.available, name: body?.name ?? '', modules: body?.modules ?? [], builtIn: !!body?.builtIn } });
  })());
}

export const setChatOpen = (open: boolean) => set({ open });
export const setChatLocale = (locale: ChatLocale) => set({ locale });

export function newChat(): void {
  epoch += 1;
  if (state.running) lastStopAt = Date.now();
  abort?.abort();
  set({ conversationId: null, items: [], running: false, loading: false, view: 'chat' });
}

export function stopReply(): void {
  lastStopAt = Date.now();
  abort?.abort();
}

export async function showHistory(): Promise<void> {
  const mine = epoch;
  set({ view: 'history', historyFailed: false });
  const r = await fetch('/api/chat/conversations').catch(() => null);
  const body = r?.ok ? await r.json().catch(() => null) : null;
  if (mine !== epoch) return;
  set(body ? { history: body.conversations } : { historyFailed: true });
}
export const showChat = () => set({ view: 'chat' });

export async function openConversation(id: string): Promise<void> {
  newChat();
  const mine = epoch;
  set({ loading: true, conversationId: id });
  const r = await fetch(`/api/chat/conversations/${id}`).catch(() => null);
  const body = r?.ok ? await r.json().catch(() => null) : null;
  if (mine !== epoch) return;
  if (!body) {
    const code = r?.status === 404 ? 'not_found' : r?.status === 401 ? 'signed_out' : 'offline';
    set({ loading: false, conversationId: null, items: [item('assistant', '', { problem: code })] });
    return;
  }
  type Saved = { role: ChatItem['role']; content: string; records: ChatCard[]; incomplete: boolean; cutOff?: boolean; hidden?: boolean };
  set({ loading: false, items: (body.messages as Saved[]).map((m) => item(m.role, m.content, { records: m.records, incomplete: m.incomplete, cutOff: !!m.cutOff, hidden: !!m.hidden })) });
}

/** True when the chat is gone (deleted now, or already deleted). */
export async function deleteConversation(id: string): Promise<boolean> {
  if (id === state.conversationId && state.running) stopReply();
  const r = await fetch(`/api/chat/conversations/${id}`, { method: 'DELETE' }).catch(() => null);
  if (!r || (!r.ok && r.status !== 404)) return false;
  if (id === state.conversationId) {
    const { view } = state;
    newChat();
    set({ view });
  }
  set({ history: state.history?.filter((c) => c.id !== id) ?? null });
  return true;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sendMessage(raw: string): Promise<void> {
  const text = raw.trim();
  if (!text || state.running || state.loading) return;
  const mine = epoch;
  const ctrl = new AbortController();
  abort = ctrl;
  const answer = item('assistant', '');
  set({ items: [...state.items, item('user', text), answer], running: true, view: 'chat' });

  const update = (fn: (a: ChatItem) => ChatItem) => {
    if (mine === epoch) set({ items: state.items.map((i) => (i.key === answer.key ? fn(i) : i)) });
  };
  const fail = (code: string) => update((a) => ({ ...a, incomplete: !!a.content, problem: code }));

  try {
    const request = () =>
      fetch('/api/chat/user', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: text, locale: state.locale, conversationId: state.conversationId ?? undefined, page: pageContextFrom(window.location.pathname, window.location.search) }),
        signal: ctrl.signal
      });
    let res = await request();
    // Right after Stop the server may still be closing the previous reply.
    for (let i = 0; res.status === 409 && Date.now() - lastStopAt < 10_000 && i < 8; i++) {
      await wait(700);
      if (mine !== epoch) return;
      res = await request();
    }
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => null);
      const code = res.status === 401 ? 'signed_out' : res.status === 404 ? 'not_found' : (body?.code ?? 'internal_error');
      if (mine === epoch && res.status === 404) set({ conversationId: null });
      fail(code);
      return;
    }
    let ended = false;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done || mine !== epoch) break;
      buffer += value;
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        if (!part.startsWith('data: ')) continue;
        const ev = JSON.parse(part.slice(6));
        if (ev.type === 'start') set({ conversationId: ev.conversationId });
        else if (ev.type === 'text') update((a) => ({ ...a, content: a.content + ev.delta }));
        else if (ev.type === 'records') update((a) => ({ ...a, records: [...a.records, ...ev.records] }));
        else if (ev.type === 'tool_status')
          update((a) => {
            const at = a.tools.findIndex((t) => t.name === ev.name && t.state === 'running');
            const next = { name: ev.name, state: ev.state };
            return { ...a, tools: at < 0 ? [...a.tools, next] : a.tools.map((t, i) => (i === at ? next : t)) };
          });
        else if (ev.type === 'error') {
          ended = true;
          fail(ev.code);
        } else if (ev.type === 'done') {
          ended = true;
          if (ev.incomplete) update((a) => ({ ...a, incomplete: true, cutOff: !!ev.cutOff }));
        }
      }
    }
    if (!ended) fail('offline');
  } catch {
    if (ctrl.signal.aborted) update((a) => ({ ...a, incomplete: true, problem: 'stopped', tools: a.tools.filter((t) => t.state !== 'running') }));
    else fail('offline');
  } finally {
    if (abort === ctrl) abort = null;
    if (mine === epoch) set({ running: false });
  }
}

/** Ask the last question again, replacing the failed pair on screen. */
export function retryLast(): void {
  if (state.running) return;
  const at = state.items.findLastIndex((i) => i.role === 'user');
  if (at < 0) return;
  const text = state.items[at].content;
  set({ items: state.items.slice(0, at) });
  void sendMessage(text);
}
