import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { providerAllowedForDataClass, CHAT_HARD_BLOCKED_PROVIDERS } from '../../lib/ai/providerPolicy';
import { AI_PROVIDER_NAMES, AI_SETTINGS_DEFAULTS, type AIDataClass, type AIProviderName } from '../../lib/ai/types';
import { normalizeAiSettings } from '../../lib/ai/aiSettingsStore';
import { filterChatCandidates, guardedChatStream, type GuardedChatOutcome } from '../../lib/ai/chat/guardedChat';
import { createStubChatProvider, stubProviderAllowed } from '../../lib/ai/chat/stubProvider';
import { createAnthropicChatProvider, createOpenAiCompatibleChatProvider, type ChatFetch } from '../../lib/ai/chat/adapters';
import { type PricingLookup, InMemoryCostLedger, pricingFor, reservationUsd, settledUsd } from '../../lib/ai/chat/cost';
import { maskContacts, prepareFreeText, wrapToolResult } from '../../lib/ai/chat/redact';
import { parseToolArgs, toolSpecFromZod } from '../../lib/ai/chat/toolSpec';
import type { ChatProvider, ChatProviderName, ChatRequest, ChatStreamEvent } from '../../lib/ai/chat/types';

vi.mock('../../lib/db', () => ({ db: {} }));
vi.mock('../../lib/tenant/configOrg', () => ({ configOrgId: vi.fn() }));

const DEV_ENV = { NODE_ENV: 'test', CHAT_STUB_PROVIDER: 'true' };
const PROD_ENV = { NODE_ENV: 'production', CHAT_STUB_PROVIDER: 'true' };
const PRICING = { anthropic: { m: { inputPerMTok: 3, outputPerMTok: 15 } }, openai: { m: { inputPerMTok: 2, outputPerMTok: 8 } } };
function mkCost(over: Partial<{ pricing: PricingLookup; capUsd: number; ledger: InMemoryCostLedger }> = {}) {
  return { pricing: over.pricing ?? PRICING, ledger: over.ledger ?? new InMemoryCostLedger(), ledgerKey: '2026-12-26:user', capUsd: over.capUsd ?? 100 };
}
const req: ChatRequest = { messages: [{ role: 'user', content: 'hi' }], tools: [], maxOutputTokens: 100, timeoutMs: 5000 };

async function collect(it: AsyncIterable<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const out: ChatStreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

/** A provider whose HTTP layer is a spy — the test asserts it is NEVER touched when refused. */
function spyProvider(name: ChatProviderName, events: ChatStreamEvent[] = [{ type: 'text', delta: 'ok' }, { type: 'done', usage: null, stopReason: 'end' }]) {
  const calls = { n: 0 };
  const p: ChatProvider = {
    name,
    model: 'm',
    available: () => true,
    async *stream() {
      calls.n++;
      for (const e of events) yield e;
    }
  };
  return { p, calls };
}

describe('provider policy — chat classes', () => {
  const classes: AIDataClass[] = ['fixture', 'real_lead', 'public_chat', 'internal_chat'];
  const lists = [[], ['groq'], ['openai'], ['anthropic'], ['groq', 'openai', 'anthropic']] as AIProviderName[][];

  it('exhaustive matrix: each class reads only its own list; Groq never passes a chat class', () => {
    for (const dataClass of classes) {
      for (const provider of AI_PROVIDER_NAMES) {
        for (const realLead of lists) for (const pub of lists) for (const internal of lists) {
          const v = providerAllowedForDataClass(provider, dataClass, {
            realLeadDataApprovedProviders: realLead,
            publicChatApprovedProviders: pub,
            internalChatApprovedProviders: internal
          });
          let expected: boolean;
          if (dataClass === 'fixture') expected = true;
          else if (dataClass === 'real_lead') expected = realLead.includes(provider);
          else if (CHAT_HARD_BLOCKED_PROVIDERS.includes(provider)) expected = false;
          else expected = (dataClass === 'public_chat' ? pub : internal).includes(provider);
          expect(v.allowed, `${provider}/${dataClass}`).toBe(expected);
        }
      }
    }
  });

  it('real_lead behaviour is unchanged for existing callers (only realLeadDataApprovedProviders passed)', () => {
    expect(providerAllowedForDataClass('openai', 'real_lead', { realLeadDataApprovedProviders: ['openai'] }).allowed).toBe(true);
    expect(providerAllowedForDataClass('openai', 'real_lead', { realLeadDataApprovedProviders: [] }).reason).toMatch(/No provider is approved yet/);
    expect(providerAllowedForDataClass('groq', 'real_lead', { realLeadDataApprovedProviders: ['groq'] }).allowed).toBe(true);
  });

  it('a real-lead approval approves nothing for chat', () => {
    const s = { realLeadDataApprovedProviders: ['openai', 'anthropic'] as AIProviderName[] };
    expect(providerAllowedForDataClass('openai', 'internal_chat', s).allowed).toBe(false);
    expect(providerAllowedForDataClass('anthropic', 'public_chat', s).allowed).toBe(false);
  });

  it('defaults: both chat lists empty; settings normaliser drops unknown names', () => {
    expect(AI_SETTINGS_DEFAULTS.publicChatApprovedProviders).toEqual([]);
    expect(AI_SETTINGS_DEFAULTS.internalChatApprovedProviders).toEqual([]);
    const n = normalizeAiSettings({ internalChatApprovedProviders: ['openai', 'evil', '*'], publicChatApprovedProviders: 'openai' });
    expect(n.internalChatApprovedProviders).toEqual(['openai']);
    expect(n.publicChatApprovedProviders).toEqual([]);
  });
});

describe('guardedChatStream — fallback can never reach an unapproved provider', () => {
  const settings = { realLeadDataApprovedProviders: [] as AIProviderName[], internalChatApprovedProviders: ['anthropic'] as AIProviderName[] };

  it('primary approved but fails → fallback skips unapproved openai and groq', async () => {
    const primary = spyProvider('anthropic', [{ type: 'error', code: 'provider_error' }]);
    const openai = spyProvider('openai');
    const groq = spyProvider('groq');
    const events = await collect(guardedChatStream('internal_chat', [primary.p, openai.p, groq.p], req, settings, mkCost(), undefined, PROD_ENV));
    expect(primary.calls.n).toBe(1);
    expect(openai.calls.n).toBe(0);
    expect(groq.calls.n).toBe(0);
    expect(events).toEqual([{ type: 'error', code: 'provider_error' }]);
  });

  it('no pricing for the provider → provider never called; fallback to a priced one', async () => {
    const both = { realLeadDataApprovedProviders: [] as AIProviderName[], internalChatApprovedProviders: ['anthropic', 'openai'] as AIProviderName[] };
    const unpriced = spyProvider('anthropic');
    const priced = spyProvider('openai');
    const events = await collect(guardedChatStream('internal_chat', [unpriced.p, priced.p], req, both, mkCost({ pricing: { openai: PRICING.openai } }), undefined, PROD_ENV));
    expect(unpriced.calls.n).toBe(0);
    expect(priced.calls.n).toBe(1);
    expect(events[0]).toEqual({ type: 'text', delta: 'ok' });
  });

  it('no pricing anywhere → no_pricing, nothing called', async () => {
    const a = spyProvider('anthropic');
    const events = await collect(guardedChatStream('internal_chat', [a.p], req, settings, mkCost({ pricing: {} }), undefined, PROD_ENV));
    expect(a.calls.n).toBe(0);
    expect(events).toEqual([{ type: 'error', code: 'no_pricing' }]);
  });

  it('no cap space → cap_reached, no provider called (including fallbacks)', async () => {
    const both = { realLeadDataApprovedProviders: [] as AIProviderName[], internalChatApprovedProviders: ['anthropic', 'openai'] as AIProviderName[] };
    const a = spyProvider('anthropic');
    const b = spyProvider('openai');
    const events = await collect(guardedChatStream('internal_chat', [a.p, b.p], req, both, mkCost({ capUsd: 0 }), undefined, PROD_ENV));
    expect(a.calls.n + b.calls.n).toBe(0);
    expect(events).toEqual([{ type: 'error', code: 'cap_reached' }]);
  });

  it('each attempt reserves and settles; failed primary + fallback = two settlements', async () => {
    const both = { realLeadDataApprovedProviders: [] as AIProviderName[], internalChatApprovedProviders: ['anthropic', 'openai'] as AIProviderName[] };
    const ledger = new InMemoryCostLedger();
    const outcome = { provider: null, attempts: [] } as { provider: null | string; attempts: { provider: string; settledUsd: number; reservedUsd: number }[] };
    const failing = spyProvider('anthropic', [{ type: 'error', code: 'provider_error' }]);
    const ok = spyProvider('openai', [{ type: 'text', delta: 'x' }, { type: 'done', usage: { promptTokens: 1_000_000, completionTokens: 0 }, stopReason: 'end' }]);
    await collect(guardedChatStream('internal_chat', [failing.p, ok.p], req, both, mkCost({ ledger }), outcome as never, PROD_ENV));
    expect(outcome.attempts.map((x) => x.provider)).toEqual(['anthropic', 'openai']);
    // failed attempt reported no usage → settles at its full reservation (never 0); openai settles at actual $2.
    expect(outcome.attempts[0].settledUsd).toBe(outcome.attempts[0].reservedUsd);
    expect(outcome.attempts[1].settledUsd).toBe(2);
    expect(ledger.spentFor('2026-12-26:user')).toBeCloseTo(outcome.attempts[0].reservedUsd + 2);
  });

  it('consumer stopping early still settles the reservation', async () => {
    const ledger = new InMemoryCostLedger();
    const p = spyProvider('anthropic', [{ type: 'text', delta: 'a' }, { type: 'text', delta: 'b' }, { type: 'done', usage: null, stopReason: 'end' }]);
    for await (const ev of guardedChatStream('internal_chat', [p.p], req, settings, mkCost({ ledger }), undefined, PROD_ENV)) {
      if (ev.type === 'text') break;
    }
    expect(ledger.spentFor('2026-12-26:user')).toBeGreaterThan(0);
  });

  it('empty approved list → refused, no provider touched (current production state)', async () => {
    const all = (['groq', 'openai', 'anthropic'] as const).map((n) => spyProvider(n));
    const events = await collect(guardedChatStream('internal_chat', all.map((x) => x.p), req, { realLeadDataApprovedProviders: ['openai'] }, mkCost(), undefined, PROD_ENV));
    expect(events).toEqual([{ type: 'error', code: 'refused' }]);
    expect(all.every((x) => x.calls.n === 0)).toBe(true);
  });

  it('Groq added to the chat list by an admin is still refused', () => {
    const v = filterChatCandidates('public_chat', [spyProvider('groq').p], { realLeadDataApprovedProviders: [], publicChatApprovedProviders: ['groq'] }, PROD_ENV);
    expect(v.allowed).toEqual([]);
  });

  it('falls back only before anything was emitted', async () => {
    const both = { ...settings, internalChatApprovedProviders: ['anthropic', 'openai'] as AIProviderName[] };
    const half = spyProvider('anthropic', [{ type: 'text', delta: 'par' }, { type: 'error', code: 'timeout' }]);
    const second = spyProvider('openai');
    const events = await collect(guardedChatStream('internal_chat', [half.p, second.p], req, both, mkCost(), undefined, PROD_ENV));
    expect(second.calls.n).toBe(0);
    expect(events.at(-1)).toEqual({ type: 'error', code: 'timeout' });
  });

  it('stub: allowed only outside production with CHAT_STUB_PROVIDER=true', async () => {
    expect(stubProviderAllowed(DEV_ENV)).toBe(true);
    expect(stubProviderAllowed(PROD_ENV)).toBe(false);
    expect(stubProviderAllowed({ NODE_ENV: 'development' })).toBe(false);
    expect(() => createStubChatProvider(PROD_ENV)).toThrow();
    const stub = createStubChatProvider(DEV_ENV);
    expect(filterChatCandidates('internal_chat', [stub], { realLeadDataApprovedProviders: [] }, PROD_ENV).allowed).toEqual([]);
    const events = await collect(guardedChatStream('internal_chat', [stub], req, { realLeadDataApprovedProviders: [] }, mkCost(), undefined, DEV_ENV));
    expect(events.filter((e) => e.type === 'text').length).toBeGreaterThan(0);
  });
});

describe('route data class is hard-coded — nothing in a request can choose fixture', () => {
  it("ChatRouteDataClass excludes 'fixture' and no lib/ai/chat file accepts a dataClass string from outside", () => {
    const types = readFileSync(join(process.cwd(), 'lib/ai/chat/types.ts'), 'utf8');
    expect(types).toMatch(/export type ChatRouteDataClass = 'public_chat' \| 'internal_chat';/);
    for (const f of readdirSync(join(process.cwd(), 'lib/ai/chat'))) {
      const src = readFileSync(join(process.cwd(), 'lib/ai/chat', f), 'utf8');
      expect(src, f).not.toMatch(/'fixture'/);
    }
  });
});

function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    }
  });
}

describe('streaming adapters (fake fetch, no network)', () => {
  it('OpenAI-compatible: text deltas, split tool-call arguments, usage', async () => {
    const fetch: ChatFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: sseBody([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"search_leads","arguments":"{\\"te"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"xt\\":\\"a\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7}}\n\ndata: [DONE]\n\n'
      ])
    }));
    const p = createOpenAiCompatibleChatProvider('openai', 'gpt-x', { fetch, env: { OPENAI_API_KEY: 'k' } });
    const events = await collect(p.stream(req));
    expect(events).toEqual([
      { type: 'text', delta: 'Hel' },
      { type: 'text', delta: 'lo' },
      { type: 'tool_call', call: { id: 'c1', name: 'search_leads', arguments: '{"text":"a"}' } },
      { type: 'done', usage: { promptTokens: 11, completionTokens: 7 }, stopReason: 'tool_calls' }
    ]);
  });

  it('Anthropic: text, tool_use with partial JSON, usage', async () => {
    const fetch: ChatFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: sseBody([
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20,"output_tokens":1}}}\n\n',
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}\n\n',
        'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"get_lead"}}\n\n',
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"leadId\\":"}}\n\n',
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"x\\"}"}}\n\n',
        'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}\n\n'
      ])
    }));
    const p = createAnthropicChatProvider('claude-x', { fetch, env: { ANTHROPIC_API_KEY: 'k' } });
    const events = await collect(p.stream(req));
    expect(events).toEqual([
      { type: 'text', delta: 'Hi' },
      { type: 'tool_call', call: { id: 't1', name: 'get_lead', arguments: '{"leadId":"x"}' } },
      {
        type: 'done',
        usage: { promptTokens: 20, completionTokens: 9 },
        stopReason: 'tool_calls',
        anthropicContent: [{ type: 'text', text: 'Hi' }, { type: 'tool_use', id: 't1', name: 'get_lead', input: { leadId: 'x' } }]
      }
    ]);
  });

  it('HTTP error → fixed code and status only; provider text never leaves', async () => {
    const body = sseBody(['{"error":"your prompt was: SECRET LEAD NOTES"}']);
    const fetch: ChatFetch = vi.fn(async () => ({ ok: false, status: 400, body }));
    const p = createOpenAiCompatibleChatProvider('openai', 'm', { fetch, env: { OPENAI_API_KEY: 'k' } });
    const events = await collect(p.stream(req));
    expect(events).toEqual([{ type: 'error', code: 'provider_error', detail: 'HTTP 400' }]);
    expect(JSON.stringify(events)).not.toMatch(/SECRET/);
  });

  it('HTTP error → known error words reach the run log, never the chat', async () => {
    const error = { message: 'SECRET LEAD NOTES', type: 'invalid_request_error', code: 'SECRET CODE', param: 'reasoning_effort' };
    const fetch: ChatFetch = async () => ({ ok: false, status: 400, body: new Response(JSON.stringify({ error })).body });
    const p = createOpenAiCompatibleChatProvider('openai', 'm', { fetch, env: { OPENAI_API_KEY: 'k' } });
    const outcome: GuardedChatOutcome = { provider: null, attempts: [] };
    const settings = { realLeadDataApprovedProviders: [] as AIProviderName[], internalChatApprovedProviders: ['openai'] as AIProviderName[] };
    const events = await collect(guardedChatStream('internal_chat', [p], req, settings, mkCost(), outcome, PROD_ENV));
    expect(events).toEqual([{ type: 'error', code: 'provider_error' }]);
    expect(outcome.attempts[0]).toMatchObject({ outcome: 'provider_error', detail: 'HTTP 400 · invalid_request_error · reasoning_effort' });
  });

  it('sends reasoning_effort none with tools, only to the models that need it', async () => {
    const sent = async (model: string, tools: ChatRequest['tools'], name: 'openai' | 'groq' = 'openai') => {
      let body: Record<string, unknown> = {};
      const fetch: ChatFetch = async (_u, i) => { body = JSON.parse(i.body); return { ok: false, status: 500, body: null }; };
      await collect(createOpenAiCompatibleChatProvider(name, model, { fetch, env: { OPENAI_API_KEY: 'k', GROQ_API_KEY: 'k' } }).stream({ ...req, tools }));
      return body.reasoning_effort;
    };
    const tools = [{ name: 't', description: 'd', parameters: {} }];
    for (const m of ['gpt-6-luna', 'gpt-6-sol', 'gpt-6-luna-2026-08-01', 'gpt-5.6', 'gpt-5.6-terra']) expect(await sent(m, tools), m).toBe('none');
    for (const m of ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-4.1-mini', 'gpt-5']) expect(await sent(m, tools), m).toBeUndefined();
    expect(await sent('gpt-6-luna', [])).toBeUndefined();
    expect(await sent('gpt-6-luna', tools, 'groq')).toBeUndefined();
  });

  it('no key → no_key, fetch never called', async () => {
    const fetch = vi.fn() as unknown as ChatFetch;
    const events = await collect(createAnthropicChatProvider('m', { fetch, env: {} }).stream(req));
    expect(events).toEqual([{ type: 'error', code: 'no_key' }]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('cost', () => {
  const pricing = { openai: { m: { inputPerMTok: 2, outputPerMTok: 8 } } };

  it('a price belongs to one provider and one model', () => {
    expect(pricingFor('openai', 'other', pricing)).toBeNull();
    expect(pricingFor('anthropic', 'm', pricing)).toBeNull();
    expect(pricingFor('openai', 'constructor', pricing)).toBeNull();
  });

  it('missing or zero pricing refuses (null), never 0', () => {
    expect(reservationUsd('anthropic', 'm', pricing, 1000, 500)).toBeNull();
    expect(pricingFor('openai', 'm', { openai: { m: { inputPerMTok: 0, outputPerMTok: 8 } } })).toBeNull();
    expect(reservationUsd('openai', 'm', pricing, 1_000_000, 0)).toBe(2);
  });

  it('unknown usage settles at the reservation, not 0', () => {
    expect(settledUsd('openai', 'm', pricing, null, 0.5)).toBe(0.5);
    expect(settledUsd('openai', 'm', pricing, { promptTokens: 1_000_000, completionTokens: 1_000_000 }, 0.5)).toBe(10);
  });

  it('parallel reservations cannot pass the cap together', async () => {
    const ledger = new InMemoryCostLedger();
    const results = await Promise.all(Array.from({ length: 10 }, () => ledger.reserve('org:2026-12-26:user', 0.3, 1)));
    expect(results.filter(Boolean)).toHaveLength(3);
    // Settling one at 0.1 frees 0.2: 0.1 spent + 0.6 still reserved = 0.7, so one more 0.3 fits, then none.
    await ledger.settle(results.find(Boolean)!, 0.1);
    expect(await ledger.reserve('org:2026-12-26:user', 0.3, 1)).not.toBeNull();
    expect(await ledger.reserve('org:2026-12-26:user', 0.3, 1)).toBeNull();
    expect(ledger.spentFor('org:2026-12-26:user')).toBeCloseTo(0.1);
  });
});

describe('free-text redaction', () => {
  it.each(['2026-12-26', '26-12-2026', '15000000', '1,50,00,000', 'GeM bid 2026 12 7452557', 'ref 12345678', 'qty 12'])('does not mask %s', (text) => {
    expect(maskContacts(text)).toBe(text);
  });

  it.each(['+91 98765 43210', '079-26581234', '૯૮૭૬૫૪૩૨૧૦', '९८७६५४३२१०', '9876543210', '98765-43210', '+1 415 555 0100'])('masks %s', (text) => {
    expect(maskContacts(text)).toBe('[phone]');
  });

  it('masks phones and emails, keeps short numbers', () => {
    expect(maskContacts('Call +91 98765 43210 or a.b@x.co, qty 12')).toBe('Call [phone] or [email], qty 12');
    expect(maskContacts('Bid 2026 12 7452557 due 26-12-2026, call 079-26581234')).toBe('Bid 2026 12 7452557 due 26-12-2026, call [phone]');
  });

  it('masks before clipping and caps at 500', () => {
    const out = prepareFreeText('x'.repeat(495) + ' 9876543210');
    expect(out).not.toMatch(/98765/);
    expect(prepareFreeText('y'.repeat(900)).length).toBe(501);
  });

  it('wraps tool results as data', () => {
    expect(wrapToolResult({ a: 1 })).toBe('{"data":{"a":1}}');
  });
});

describe('Zod tool specs (v4 built-in JSON Schema)', () => {
  const schema = z.object({ text: z.string().max(100).optional(), limit: z.number().int().min(1).max(20).default(10) });

  it('produces JSON Schema without $schema', () => {
    const spec = toolSpecFromZod('search_leads', 'Search leads', schema);
    expect(spec.parameters.type).toBe('object');
    expect(spec.parameters.$schema).toBeUndefined();
    expect((spec.parameters.properties as Record<string, unknown>).limit).toBeTruthy();
  });

  it('parses untrusted args without throwing', () => {
    expect(parseToolArgs(schema, '')).toEqual({ ok: true, value: { limit: 10 } });
    expect(parseToolArgs(schema, '{bad')).toEqual({ ok: false, error: 'invalid_json' });
    expect(parseToolArgs(schema, '{"limit":500}')).toEqual({ ok: false, error: 'invalid_args' });
  });
});

describe('adapters: early exit, incomplete streams, thinking blocks', () => {
  /** A body that never ends on its own, so only an abort/cancel stops it. */
  function endlessBody(first: string, onCancel: () => void): ReadableStream<Uint8Array> {
    const enc = new TextEncoder();
    return new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(first));
      },
      cancel() {
        onCancel();
      }
    });
  }

  it('consumer stops early → upstream request aborted and reader cancelled', async () => {
    let signal: AbortSignal | undefined;
    let cancelled = false;
    const fetch: ChatFetch = vi.fn(async (_u, init) => {
      signal = init.signal;
      return { ok: true, status: 200, body: endlessBody('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n', () => (cancelled = true)) };
    });
    const p = createOpenAiCompatibleChatProvider('openai', 'm', { fetch, env: { OPENAI_API_KEY: 'k' } });
    for await (const ev of p.stream(req)) {
      expect(ev).toEqual({ type: 'text', delta: 'Hi' });
      break;
    }
    expect(signal?.aborted).toBe(true);
    expect(cancelled).toBe(true);
  });

  it('browser disconnect (caller signal aborts mid-stream) → aborted, upstream aborted', async () => {
    const caller = new AbortController();
    let signal: AbortSignal | undefined;
    const fetch: ChatFetch = vi.fn(async (_u, init) => {
      signal = init.signal;
      return { ok: true, status: 200, body: endlessBody('data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n', () => undefined) };
    });
    const p = createAnthropicChatProvider('m', { fetch, env: { ANTHROPIC_API_KEY: 'k' } });
    const it = p.stream({ ...req, signal: caller.signal })[Symbol.asyncIterator]();
    const pending = it.next();
    await new Promise((r) => setTimeout(r, 10));
    caller.abort();
    const results: ChatStreamEvent[] = [];
    let n = await pending;
    while (!n.done) {
      results.push(n.value);
      n = await it.next();
    }
    expect(signal?.aborted).toBe(true);
    expect(results.at(-1)).toEqual({ type: 'error', code: 'aborted' });
  });

  it('already-aborted signal → no fetch at all', async () => {
    const caller = new AbortController();
    caller.abort();
    const fetch = vi.fn() as unknown as ChatFetch;
    const events = await collect(createOpenAiCompatibleChatProvider('openai', 'm', { fetch, env: { OPENAI_API_KEY: 'k' } }).stream({ ...req, signal: caller.signal }));
    expect(events).toEqual([{ type: 'error', code: 'aborted' }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  const okFetch = (chunks: string[]): ChatFetch => vi.fn(async () => ({ ok: true, status: 200, body: sseBody(chunks) }));

  it('OpenAI: stream without finish_reason → bad_response, not end', async () => {
    const p = createOpenAiCompatibleChatProvider('openai', 'm', { fetch: okFetch(['data: {"choices":[{"delta":{"content":"Hal"}}]}\n\n']), env: { OPENAI_API_KEY: 'k' } });
    expect((await collect(p.stream(req))).at(-1)).toEqual({ type: 'error', code: 'bad_response' });
  });

  it('OpenAI: length during a tool call → length, tool call NOT emitted', async () => {
    const p = createOpenAiCompatibleChatProvider('openai', 'm', {
      fetch: okFetch(['data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","function":{"name":"get_lead","arguments":"{\\"lea"}}]},"finish_reason":"length"}]}\n\n']),
      env: { OPENAI_API_KEY: 'k' }
    });
    const events = await collect(p.stream(req));
    expect(events.some((e) => e.type === 'tool_call')).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'done', usage: null, stopReason: 'length' });
  });

  it('Anthropic: no stop_reason → bad_response; max_tokens mid tool → length without tool call; refusal → model_refusal', async () => {
    const mk = (chunks: string[]) => createAnthropicChatProvider('m', { fetch: okFetch(chunks), env: { ANTHROPIC_API_KEY: 'k' } });
    const start = 'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t","name":"get_lead","input":{}}}\n\n';
    const partial = 'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"le"}}\n\n';
    expect((await collect(mk([start, partial]).stream(req))).at(-1)).toEqual({ type: 'error', code: 'bad_response' });
    const maxed = await collect(mk([start, partial, 'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n']).stream(req));
    expect(maxed.some((e) => e.type === 'tool_call')).toBe(false);
    expect(maxed.at(-1)).toMatchObject({ type: 'done', stopReason: 'length' });
    expect((await collect(mk(['data: {"type":"message_delta","delta":{"stop_reason":"refusal"}}\n\n']).stream(req))).at(-1)).toEqual({ type: 'error', code: 'model_refusal' });
  });

  it('Anthropic: thinking + redacted_thinking kept with signatures, never yielded as text, replayed unchanged with the tool result', async () => {
    const chunks = [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":5,"output_tokens":0}}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"secret reasoning"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"SIG123"}}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"ENCRYPTED"}}\n\n',
      'data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"t1","name":"get_lead","input":{}}}\n\n',
      'data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"leadId\\":\\"x\\"}"}}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}\n\n'
    ];
    const p = createAnthropicChatProvider('m', { fetch: okFetch(chunks), env: { ANTHROPIC_API_KEY: 'k' } });
    const events = await collect(p.stream(req));
    expect(JSON.stringify(events.filter((e) => e.type === 'text'))).not.toMatch(/secret/);
    const done = events.at(-1) as Extract<ChatStreamEvent, { type: 'done' }>;
    expect(done.stopReason).toBe('tool_calls');
    expect(done.anthropicContent).toEqual([
      { type: 'thinking', thinking: 'secret reasoning', signature: 'SIG123' },
      { type: 'redacted_thinking', data: 'ENCRYPTED' },
      { type: 'tool_use', id: 't1', name: 'get_lead', input: { leadId: 'x' } }
    ]);

    // Next request: the assistant turn goes back verbatim, followed by the tool result.
    let sent: { messages: { role: string; content: unknown[] }[] } | undefined;
    const fetch2: ChatFetch = vi.fn(async (_u, init) => {
      sent = JSON.parse(init.body);
      return { ok: true, status: 200, body: sseBody(['data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n']) };
    });
    await collect(createAnthropicChatProvider('m', { fetch: fetch2, env: { ANTHROPIC_API_KEY: 'k' } }).stream({
      ...req,
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'get_lead', arguments: '{"leadId":"x"}' }], anthropicContent: done.anthropicContent },
        { role: 'tool', toolCallId: 't1', name: 'get_lead', content: '{"data":{}}' }
      ]
    }));
    expect(sent!.messages[1]).toEqual({ role: 'assistant', content: done.anthropicContent });
    expect(sent!.messages[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1' });
  });
});
