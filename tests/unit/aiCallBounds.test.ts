import { describe, it, expect } from 'vitest';
import { runJsonCompletion, type FetchLike, type ProviderSpec } from '../../lib/ai/jsonCall';
import type { AIRequest } from '../../lib/ai/types';

// Review fixes 2, 3 and 4: usage accumulation, the overall duration bound,
// and truncation detection. All with a stubbed fetch and a fake clock.

const BASE_SPEC: ProviderSpec = {
  name: 'groq',
  model: 'test-model',
  url: 'https://example.invalid/v1/chat',
  reasoning: false,
  headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  body: (_req, userText, repromptNote) => ({ prompt: `${userText}${repromptNote}` }),
  extractContent: (body) => (body as { content?: string })?.content ?? null,
  extractUsage: (body) =>
    (body as { usage?: { promptTokens: number; completionTokens: number } })?.usage ?? {
      promptTokens: 0,
      completionTokens: 0
    }
};

const REQ: AIRequest = {
  system: 'be terse',
  blocks: [{ label: 'Lead', content: 'wants 3 robots' }],
  maxTokens: 500,
  temperature: 0,
  timeoutMs: 30_000,
  dataClass: 'fixture'
};

const sanitize = (raw: unknown) => ((raw as { ok?: boolean })?.ok === true ? { ok: true } : null);

function reply(content: unknown, usage?: { promptTokens: number; completionTokens: number }, extra: object = {}) {
  return { ok: true, status: 200, json: async () => ({ content, usage, ...extra }) };
}
function httpError(status: number) {
  return { ok: false, status, json: async () => ({}) };
}

/** Fake clock that only advances when something asks it to. */
function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    }
  };
}

describe('fix 2 — usage is summed across attempts and both rounds', () => {
  it('reports BOTH calls when a rejected reply is reprompted and then accepted', async () => {
    let n = 0;
    const fetchImpl: FetchLike = async () => {
      n += 1;
      return (n === 1
        ? reply('not json', { promptTokens: 100, completionTokens: 10 })
        : reply(JSON.stringify({ ok: true }), { promptTokens: 120, completionTokens: 30 })) as never;
    };

    const result = await runJsonCompletion(BASE_SPEC, 'k', REQ, sanitize, { fetchImpl, sleep: async () => {} });

    expect(result.status).toBe('ok');
    expect(result.attempts).toBe(2);
    // Previously the second attempt OVERWROTE the first, under-reporting
    // spend on exactly the calls that cost extra.
    expect(result.usage).toEqual({ promptTokens: 220, completionTokens: 40 });
  });

  it('counts a billed refusal even though it produced nothing usable', async () => {
    const spec: ProviderSpec = { ...BASE_SPEC, detectRefusal: () => 'declined (category: cyber)' };
    const fetchImpl: FetchLike = async () =>
      reply(JSON.stringify({ ok: true }), { promptTokens: 55, completionTokens: 5 }) as never;

    const result = await runJsonCompletion(spec, 'k', REQ, sanitize, { fetchImpl, sleep: async () => {} });

    expect(result.status).toBe('refused');
    expect(result.usage).toEqual({ promptTokens: 55, completionTokens: 5 });
  });

  it('reports zero usage for a failure that never reached the model', async () => {
    const fetchImpl: FetchLike = async () => httpError(400) as never;
    const result = await runJsonCompletion(BASE_SPEC, 'k', REQ, sanitize, { fetchImpl, sleep: async () => {} });
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
  });
});

describe('fix 3 — overall duration bound', () => {
  it('stops BEFORE starting an attempt it has no time for', async () => {
    const clock = fakeClock();
    let calls = 0;
    // One slow call that eats the whole budget, returning something the
    // sanitizer rejects — so round 2 is reached with no time left.
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      clock.advance(95_000);
      return reply('not json', { promptTokens: 10, completionTokens: 2 }) as never;
    };

    const result = await runJsonCompletion(BASE_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 90_000
    });

    // The REAL failure, not the clock: the reply was rejected by the
    // sanitizer, and the reprompt was skipped for want of time.
    expect(result.status).toBe('schema_invalid');
    expect(result.errorMessage).toContain('skipped: insufficient time for another attempt');
    expect(calls).toBe(1);
    expect(result.attempts).toBe(1);
    // Usage from the call that did happen is still reported.
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 2 });
  });

  it('clamps each attempt timeout to the remaining budget', async () => {
    const clock = fakeClock();
    // Always aborts — the message names the timeout actually applied, which
    // is how the clamp becomes observable.
    const fetchImpl: FetchLike = async () => {
      clock.advance(20_000);
      const err = new Error('aborted') as Error & { name: string };
      err.name = 'AbortError';
      throw err;
    };

    const result = await runJsonCompletion(BASE_SPEC, 'k', { ...REQ, timeoutMs: 30_000 }, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 40_000
    });

    expect(result.status).toBe('timeout');
    // Attempt 1 got min(30000, 40000) = 30000. Attempt 2 started with 19500ms
    // left and was given exactly that, not the configured 30000 — without the
    // clamp a single attempt could overshoot the whole budget. The deadline
    // chosen here leaves enough for attempt 2 to be worth starting at all;
    // below MIN_USEFUL_ATTEMPT_MS it would be skipped instead, which is a
    // different rule tested separately.
    expect(result.errorMessage).toContain('19500ms');
    expect(result.attempts).toBe(2);
  });

  it('refuses to sleep a backoff it cannot afford', async () => {
    const clock = fakeClock();
    const sleeps: number[] = [];
    const fetchImpl: FetchLike = async () => {
      clock.advance(900);
      return httpError(429) as never;
    };

    const result = await runJsonCompletion(BASE_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock.advance(ms);
      },
      now: clock.now,
      deadlineMs: 1000
    });

    expect(result.status).toBe('timeout');
    // 100ms left and a 500ms backoff due — burning the rest of the budget
    // asleep only to be cut off would be strictly worse than stopping.
    expect(sleeps).toEqual([]);
  });

  it('caps total provider calls across BOTH rounds at 4', async () => {
    const clock = fakeClock();
    let calls = 0;
    // Always a parseable reply the sanitizer rejects, plus retryable errors,
    // so nothing short-circuits except the caps.
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return (calls % 2 === 1 ? httpError(503) : reply('not json')) as never;
    };

    const result = await runJsonCompletion(BASE_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 10_000_000
    });

    expect(result.ok).toBe(false);
    // Six was the old worst case (2 rounds x 3 attempts) — ~184s at a 30s
    // per-call timeout, past the route's maxDuration.
    expect(calls).toBeLessThanOrEqual(4);
    expect(result.attempts).toBeLessThanOrEqual(4);
  });

  it('still succeeds inside the budget on a normal transient failure', async () => {
    const clock = fakeClock();
    let n = 0;
    const fetchImpl: FetchLike = async () => {
      n += 1;
      clock.advance(1200);
      return (n === 1 ? httpError(429) : reply(JSON.stringify({ ok: true }))) as never;
    };

    const result = await runJsonCompletion(BASE_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 90_000
    });

    expect(result.status).toBe('ok');
    expect(result.attempts).toBe(2);
  });
});

describe('fix 4 — truncation is not a parsing failure', () => {
  it('reports truncation and does NOT reprompt', async () => {
    const spec: ProviderSpec = {
      ...BASE_SPEC,
      detectTruncation: (body) => (body as { stop_reason?: string })?.stop_reason === 'max_tokens'
    };
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return reply('{"ok":tr', { promptTokens: 8000, completionTokens: 1200 }, { stop_reason: 'max_tokens' }) as never;
    };

    const result = await runJsonCompletion(spec, 'k', REQ, sanitize, { fetchImpl, sleep: async () => {} });

    expect(result.status).toBe('schema_invalid');
    expect(result.errorMessage).toBe('output truncated at max_tokens');
    // The whole point: a reprompt would truncate identically at the same
    // budget, for the same money.
    expect(calls).toBe(1);
    expect(result.attempts).toBe(1);
    // Still billed, so still counted.
    expect(result.usage.completionTokens).toBe(1200);
  });

  it('leaves an untruncated reply alone', async () => {
    const spec: ProviderSpec = {
      ...BASE_SPEC,
      detectTruncation: (body) => (body as { stop_reason?: string })?.stop_reason === 'max_tokens'
    };
    const fetchImpl: FetchLike = async () =>
      reply(JSON.stringify({ ok: true }), undefined, { stop_reason: 'end_turn' }) as never;

    const result = await runJsonCompletion(spec, 'k', REQ, sanitize, { fetchImpl, sleep: async () => {} });
    expect(result.status).toBe('ok');
  });
});
