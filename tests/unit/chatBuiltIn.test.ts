import { describe, expect, it, vi } from 'vitest';

// Staff chat without AI: question -> one of the same tools -> a plain list.

vi.mock('../../lib/db', () => ({ db: {}, sequelize: {}, isUuid: () => true }));

import { filterChatCandidates, guardedChatStream } from '../../lib/ai/chat/guardedChat';
import { AI_SETTINGS_DEFAULTS } from '../../lib/ai/types';
import type { ChatMessage, ChatStreamEvent, ChatToolSpec } from '../../lib/ai/chat/types';
import { CHAT_SCREEN_KEYS, CHAT_SCREENS } from '../../lib/chat/screens';
import { suggestionsFor } from '../../lib/chat/client/text';
import { createBuiltInChat, findDays, findNames, findTopic, planQuestion, statusAsked } from '../../lib/chat/user/builtInAnswers';

const TODAY = '2026-12-28'; // a Monday
const OWN = ['my-tasks', 'team-tasks', 'tms-tasks', 'leads', 'follow-ups', 'projects'];
const ALL = [...OWN, ...CHAT_SCREEN_KEYS];
const plan = (q: string, open = ALL) => planQuestion(q, open, TODAY);

describe('topic', () => {
  it.each(ALL.flatMap((key) => (['en', 'hi', 'gu'] as const).flatMap((lang) => suggestionsFor([key], lang).map((q) => [q, key]))))('suggested question "%s" -> %s', (q, key) => {
    expect(findTopic(q, ALL)?.key).toBe(key);
  });
  it.each(CHAT_SCREEN_KEYS)('%s is found by its own name in all three languages', (key) => {
    for (const name of [CHAT_SCREENS[key].label, ...Object.values(CHAT_SCREENS[key].topic)]) {
      const found = findTopic(name, ALL)?.key;
      // "My daily reports" and "your reimbursements" have no rival; everything must find itself.
      expect(found, name).toBe(key);
    }
  });
  it('only topics open to this person are ever found', () => {
    expect(plan('show payments', ['leads'])).toBeNull();
    expect(plan('show quotations', [])).toBeNull();
  });
  it('whole words only', () => {
    expect(findTopic('support', ['po_register'])).toBeNull();
    expect(findTopic('What is the weather?', ALL)).toBeNull();
  });
  it('someone with only TMS tasks can still say "my tasks"', () => {
    expect(plan('my tasks', ['tms-tasks'])?.tool).toBe('get_my_pending_tasks');
  });
});

describe('dates', () => {
  it.each([
    ['quotations today', '2026-12-28', '2026-12-28'],
    ['yesterday', '2026-12-27', '2026-12-27'],
    ['this week', '2026-12-28', '2027-01-03'],
    ['last week', '2026-12-21', '2026-12-27'],
    ['last month', '2026-11-01', '2026-11-30'],
    ['next month', '2027-01-01', '2027-01-31'],
    ['इस महीने की कोटेशन', '2026-12-01', '2026-12-31'],
    ['આ મહિનાનાં ક્વોટેશન', '2026-12-01', '2026-12-31'],
    ['in October', '2026-10-01', '2026-10-31'],
    ['15 March 2026', '2026-03-15', '2026-03-15'],
    ['on 2026-02-03', '2026-02-03', '2026-02-03']
  ])('%s', (q, from, to) => expect(findDays(q, TODAY)).toMatchObject({ from, to }));
  it('"may I see" is not the month', () => expect(findDays('may I see leads', TODAY)).toBeNull());
});

describe('names and status', () => {
  it.each([
    ['show quotations for Acme Industries this month', 'Acme Industries'],
    ['Find the quotation NT-2026/045', 'NT-2026/045'],
    ["What is Zenith's quotation total?", 'Zenith'],
    ['Acme ની ક્વોટેશન બતાવો', 'Acme'],
    ['mara badha quotations batavo', ''],
    ['Which quotations are pending?', ''],
    ['Show my quotations from this month', '']
  ])('%s -> "%s"', (q, names) => expect(plan(q)?.names).toBe(names));
  it('text in quotes is taken as it is', () => expect(findNames('quotations "Open Sky"', [])).toBe('Open Sky'));
  it('no suggested question looks for a name', () => {
    for (const lang of ['en', 'hi', 'gu'] as const) for (const q of suggestionsFor(ALL, lang, 99)) expect(plan(q)?.names, q).toBe('');
  });
  it('a status is matched as whole words, the longest first', () => {
    expect(statusAsked('show in progress tickets', { progress: 1, in_progress: 2 })).toBe('in_progress');
    expect(statusAsked('reopened tickets', { open: 1 })).toBeNull();
  });
  it('leads and projects use their own filters', () => {
    expect(plan('hot leads this month')?.args).toMatchObject({ priority: 'hot', createdFrom: '2026-12-01' });
    expect(plan('how many leads do I have')?.tool).toBe('lead_stats');
    expect(plan('won sales projects')?.args).toMatchObject({ status: 'won' });
    expect(plan('overdue tasks')?.args).toMatchObject({ status: 'overdue' });
    expect(plan('tasks due today')?.args).toMatchObject({ status: 'due_today' });
    expect(plan('team follow ups')?.tool).toBe('get_team_follow_ups');
  });
});

describe('a whole reply', () => {
  const tools = ['look_up', 'search_leads', 'get_my_pending_tasks', 'lead_stats'].map((name) => ({ name, description: '', parameters: {} })) as ChatToolSpec[];
  /** Plays the loop: `answer` is what the tool returns for the arguments it was given. */
  async function reply(q: string, answer: (args: Record<string, unknown>) => unknown, o: { open?: string[]; language?: 'en' | 'hi' | 'gu'; before?: string[] } = {}) {
    const chat = createBuiltInChat({ language: o.language ?? 'en', open: o.open ?? ALL, today: TODAY });
    const messages: ChatMessage[] = [...(o.before ?? []).map((content) => ({ role: 'user' as const, content })), { role: 'user', content: q }];
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    for (let i = 0; i < 6; i++) {
      const events: ChatStreamEvent[] = [];
      for await (const e of chat.stream({ messages, tools, maxOutputTokens: 100, timeoutMs: 1000 })) events.push(e);
      const call = events.find((e) => e.type === 'tool_call');
      if (call?.type !== 'tool_call') return { calls, text: events.map((e) => (e.type === 'text' ? e.delta : '')).join('') };
      const args = JSON.parse(call.call.arguments);
      calls.push({ name: call.call.name, args });
      messages.push({ role: 'assistant', content: '', toolCalls: [call.call] }, { role: 'tool', toolCallId: call.call.id, name: call.call.name, content: JSON.stringify({ data: answer(args) }) });
    }
    throw new Error('never finished');
  }
  const Q1 = { number: 'NT-1', date: '2026-12-11', client: 'Acme', total: 125000, status: 'follow_up' };

  it('lists records with amounts, statuses and the sum', async () => {
    const r = await reply('show my quotations', () => ({ screen: 'Quotations', shown: 1, total: 12, items: [Q1], statusCounts: { follow_up: 10, sent: 2 }, sumInr: { total: 900000 } }));
    expect(r.text).toContain('**Quotations:** 12 found, first 1 shown');
    expect(r.text).toContain('- **NT-1**: date 11 Dec 2026, client Acme, total ₹1,25,000, status follow up');
    expect(r.text).toContain('By status: follow up 10, sent 2');
    expect(r.text).toContain('total ₹9,00,000');
  });
  it('asks again with the status the question names', async () => {
    const r = await reply('sent quotations', (a) => ({ screen: 'Quotations', total: a.status ? 2 : 12, items: [Q1], statusCounts: { follow_up: 10, sent: 2 } }));
    expect(r.calls.map((c) => c.args.status)).toEqual([undefined, 'sent']);
    expect(r.text).toContain('Status: sent');
  });
  it('says so when a name matches nothing, and shows the list', async () => {
    const r = await reply('quotations for Zzz', (a) => (a.query ? { screen: 'Quotations', total: 0, items: [] } : { screen: 'Quotations', total: 1, items: [Q1] }));
    expect(r.calls.map((c) => c.args.query)).toEqual(['Zzz', undefined]);
    expect(r.text).toMatch(/^Nothing matches "Zzz"/);
  });
  it('a list that cannot be searched or dated says so', async () => {
    const r = await reply('tasks for Ramesh last month', () => ({ generalTasks: { shown: 1, total: 1, items: [{ title: 'Call' }] } }));
    expect(r.text).toContain('not limited to "Ramesh"');
    expect(r.text).toContain('cannot be limited to dates');
  });
  it('"and last month?" keeps the topic', async () => {
    const r = await reply('and last month?', () => ({ screen: 'Quotations', total: 0, items: [] }), { before: ['show quotations'] });
    expect(r.calls[0].args).toMatchObject({ screen: 'quotations', from: '2026-11-01', to: '2026-11-30' });
    expect(r.text).toContain('Nothing found.');
  });
  it('unclear, or not open: the same reply, and nothing is looked up', async () => {
    const closed = await reply('show payments', () => ({}), { open: ['leads'] });
    const unknown = await reply('tell me a joke', () => ({}), { open: ['leads'] });
    expect(closed).toEqual(unknown);
    expect(closed.calls).toEqual([]);
    expect(closed.text).toContain('leads');
  });
  it('no access and a failed lookup never look like an empty list', async () => {
    expect((await reply('quotations', () => ({ noAccess: true }))).text).toContain("I can't help with that here");
    expect((await reply('quotations', () => ({ error: 'could not load; answer is incomplete' }))).text).toContain('could not load');
  });
  it('record text cannot become a link or formatting', async () => {
    const r = await reply('quotations', () => ({ screen: 'Quotations', total: 1, items: [{ number: '[x](/admin) **b**\n# h' }] }));
    expect(r.text).toContain('\\[x\\](/admin) \\*\\*b\\*\\* \\# h');
  });
  it('answers in the language asked', async () => {
    expect((await reply('मेरी कोटेशन', () => ({ screen: 'Quotations', total: 0, items: [] }), { language: 'hi' })).text).toBe('कुछ नहीं मिला।');
  });
});

describe('the guard', () => {
  const settings = AI_SETTINGS_DEFAULTS;
  const chat = () => createBuiltInChat({ language: 'en', open: ['leads'], today: TODAY });
  it('built-in answers are for staff only', () => {
    expect(filterChatCandidates('internal_chat', [chat()], settings, {}).allowed).toHaveLength(1);
    expect(filterChatCandidates('public_chat', [chat()], settings, {}).allowed).toHaveLength(0);
  });
  it('cost nothing and are not counted as AI use, even with a spend limit of 0', async () => {
    const ledger = { reserve: vi.fn(async () => null), settle: vi.fn() };
    const outcome = { provider: null, attempts: [] };
    const out = [];
    for await (const e of guardedChatStream('internal_chat', [chat()], { messages: [{ role: 'user', content: 'joke' }], tools: [], maxOutputTokens: 10, timeoutMs: 100 }, settings, { pricing: {}, ledger, ledgerKey: 'k', capUsd: 0 }, outcome, {})) out.push(e.type);
    expect(out).toEqual(['text', 'done']);
    expect(ledger.reserve).not.toHaveBeenCalled();
    expect(outcome.attempts).toEqual([]);
  });
});
