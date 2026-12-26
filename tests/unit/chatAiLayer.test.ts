import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { providerAllowedForDataClass, CHAT_HARD_BLOCKED_PROVIDERS } from '../../lib/ai/providerPolicy';
import { AI_PROVIDER_NAMES, AI_SETTINGS_DEFAULTS, type AIDataClass, type AIProviderName } from '../../lib/ai/types';
import { normalizeAiSettings } from '../../lib/ai/aiSettingsStore';
import { filterChatCandidates, guardedChatStream } from '../../lib/ai/chat/guardedChat';
import { createStubChatProvider, stubProviderAllowed } from '../../lib/ai/chat/stubProvider';
import { createAnthropicChatProvider, createOpenAiCompatibleChatProvider, type ChatFetch } from '../../lib/ai/chat/adapters';
import { InMemoryCostLedger, pricingFor, reservationUsd, settledUsd } from '../../lib/ai/chat/cost';
import { maskContacts, prepareFreeText, wrapToolResult } from '../../lib/ai/chat/redact';
import { parseToolArgs, toolSpecFromZod } from '../../lib/ai/chat/toolSpec';
import type { ChatProvider, ChatProviderName, ChatRequest, ChatStreamEvent } from '../../lib/ai/chat/types';

vi.mock('../../lib/db', () => ({ db: {} }));
vi.mock('../../lib/tenant/configOrg', () => ({ configOrgId: vi.fn() }));

const DEV_ENV = { NODE_ENV: 'test', CHAT_STUB_PROVIDER: 'true' };
const PROD_ENV = { NODE_ENV: 'production', CHAT_STUB_PROVIDER: 'true' };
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
    const events = await collect(guardedChatStream('internal_chat', [primary.p, openai.p, groq.p], req, settings, undefined, PROD_ENV));
    expect(primary.calls.n).toBe(1);
    expect(openai.calls.n).toBe(0);
    expect(groq.calls.n).toBe(0);
    expect(events).toEqual([{ type: 'error', code: 'provider_error' }]);
  });

  it('empty approved list → refused, no provider touched (current production state)', async () => {
    const all = (['groq', 'openai', 'anthropic'] as const).map((n) => spyProvider(n));
    const events = await collect(guardedChatStream('internal_chat', all.map((x) => x.p), req, { realLeadDataApprovedProviders: ['openai'] }, undefined, PROD_ENV));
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
    const events = await collect(guardedChatStream('internal_chat', [half.p, second.p], req, both, undefined, PROD_ENV));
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
    const events = await collect(guardedChatStream('internal_chat', [stub], req, { realLeadDataApprovedProviders: [] }, undefined, DEV_ENV));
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
      { type: 'done', usage: { promptTokens: 20, completionTokens: 9 }, stopReason: 'tool_calls' }
    ]);
  });

  it('HTTP error → fixed code only; provider body never read', async () => {
    const body = sseBody(['{"error":"your prompt was: SECRET LEAD NOTES"}']);
    const fetch: ChatFetch = vi.fn(async () => ({ ok: false, status: 400, body }));
    const p = createOpenAiCompatibleChatProvider('openai', 'm', { fetch, env: { OPENAI_API_KEY: 'k' } });
    const events = await collect(p.stream(req));
    expect(events).toEqual([{ type: 'error', code: 'provider_error' }]);
    expect(JSON.stringify(events)).not.toMatch(/SECRET/);
  });

  it('no key → no_key, fetch never called', async () => {
    const fetch = vi.fn() as unknown as ChatFetch;
    const events = await collect(createAnthropicChatProvider('m', { fetch, env: {} }).stream(req));
    expect(events).toEqual([{ type: 'error', code: 'no_key' }]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('cost', () => {
  const pricing = { openai: { inputPerMTok: 2, outputPerMTok: 8 } };

  it('missing or zero pricing refuses (null), never 0', () => {
    expect(reservationUsd('anthropic', pricing, 1000, 500)).toBeNull();
    expect(pricingFor('openai', { openai: { inputPerMTok: 0, outputPerMTok: 8 } })).toBeNull();
    expect(reservationUsd('openai', pricing, 1_000_000, 0)).toBe(2);
  });

  it('unknown usage settles at the reservation, not 0', () => {
    expect(settledUsd('openai', pricing, null, 0.5)).toBe(0.5);
    expect(settledUsd('openai', pricing, { promptTokens: 1_000_000, completionTokens: 1_000_000 }, 0.5)).toBe(10);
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
  it('masks phones and emails, keeps short numbers', () => {
    expect(maskContacts('Call +91 98765 43210 or a.b@x.co, qty 12')).toBe('Call [phone] or [email], qty 12');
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
