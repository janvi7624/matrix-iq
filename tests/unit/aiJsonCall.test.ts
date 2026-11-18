import { describe, it, expect } from 'vitest';
import { runJsonCompletion, type FetchLike, type ProviderSpec } from '../../lib/ai/jsonCall';
import type { AIRequest } from '../../lib/ai/types';

// The shared HTTP/retry/validate loop. Everything here is a stubbed fetch —
// no network, no keys, no provider. Each test pins a decision that costs
// either money or correctness when it goes wrong.

const SPEC: ProviderSpec = {
  name: 'groq',
  model: 'test-model',
  url: 'https://example.invalid/v1/chat',
  reasoning: false,
  headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  body: (_req, userText, repromptNote) => ({ prompt: `${userText}${repromptNote}` }),
  extractContent: (body) => (body as { content?: string })?.content ?? null,
  extractUsage: (body) => (body as { usage?: { promptTokens: number; completionTokens: number } })?.usage
    ?? { promptTokens: 0, completionTokens: 0 }
};

const REQ: AIRequest = {
  system: 'be terse',
  blocks: [{ label: 'Lead', content: 'wants 3 robots' }],
  maxTokens: 500,
  temperature: 0,
  timeoutMs: 1000,
  dataClass: 'fixture'
};

/** Accepts { ok: true } and nothing else, so rejection is unambiguous. */
const sanitize = (raw: unknown) => ((raw as { ok?: boolean })?.ok === true ? { ok: true } : null);

function reply(content: unknown, usage?: { promptTokens: number; completionTokens: number }) {
  return { ok: true, status: 200, json: async () => ({ content, usage }) };
}
function httpError(status: number) {
  return { ok: false, status, json: async () => ({}) };
}

/** Records every call so attempt counts and backoff can be asserted. */
function recorder(responses: Array<() => unknown>) {
  const calls: Record<string, unknown>[] = [];
  const sleeps: number[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    calls.push(init);
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return next() as never;
  };
  return { calls, sleeps, fetchImpl, sleep: async (ms: number) => { sleeps.push(ms); } };
}

describe('runJsonCompletion', () => {
  it('returns no_key WITHOUT calling the provider when the key is missing', async () => {
    const r = recorder([() => reply(JSON.stringify({ ok: true }))]);
    const result = await runJsonCompletion(SPEC, '', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('no_key');
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(0);
    // The point of the test: a missing key must not spend a request.
    expect(r.calls).toHaveLength(0);
  });

  it('parses a clean reply and reports provider usage, not an estimate', async () => {
    const r = recorder([() => reply(JSON.stringify({ ok: true }), { promptTokens: 1234, completionTokens: 56 })]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('ok');
    expect(result.data).toEqual({ ok: true });
    expect(result.usage).toEqual({ promptTokens: 1234, completionTokens: 56 });
    expect(result.attempts).toBe(1);
  });

  it('strips a ```json fence the model added despite instructions', async () => {
    const r = recorder([() => reply('```json\n{"ok":true}\n```')]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });
    expect(result.status).toBe('ok');
  });

  it('recovers JSON that follows leading prose', async () => {
    const r = recorder([() => reply('Sure! Here is the JSON:\n{"ok":true}')]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });
    expect(result.status).toBe('ok');
  });

  it('retries a 429 with backoff and succeeds', async () => {
    let n = 0;
    const r = recorder([
      () => {
        n += 1;
        return n === 1 ? httpError(429) : reply(JSON.stringify({ ok: true }));
      }
    ]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('ok');
    expect(result.attempts).toBe(2);
    expect(r.sleeps).toEqual([500]);
  });

  it('gives up after 3 attempts on repeated 500s', async () => {
    const r = recorder([() => httpError(500)]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('provider_error');
    expect(result.attempts).toBe(3);
    expect(r.sleeps).toEqual([500, 1500]);
  });

  it('does NOT retry a 400 — the same bad request would only cost again', async () => {
    const r = recorder([() => httpError(400)]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('provider_error');
    expect(result.attempts).toBe(1);
    expect(r.sleeps).toEqual([]);
  });

  it('reports a timeout as timeout, not as a provider error', async () => {
    const r = recorder([
      () => {
        const err = new Error('aborted') as Error & { name: string };
        err.name = 'AbortError';
        throw err;
      }
    ]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('timeout');
    // Retried, because a cold model load is a real and recoverable cause.
    expect(result.attempts).toBe(3);
  });

  it('reprompts EXACTLY ONCE when the sanitizer rejects the reply', async () => {
    const r = recorder([() => reply(JSON.stringify({ ok: 'nope' }))]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('schema_invalid');
    expect(result.data).toBeNull();
    // Two rounds of one HTTP attempt each — not a loop that bills forever.
    expect(result.attempts).toBe(2);
    const bodies = r.calls.map((c) => JSON.parse(c.body as string).prompt as string);
    expect(bodies[0]).not.toContain('could not be parsed');
    expect(bodies[1]).toContain('could not be parsed');
  });

  it('accepts a good reply on the reprompt', async () => {
    let n = 0;
    const r = recorder([
      () => {
        n += 1;
        return n === 1 ? reply('not json at all') : reply(JSON.stringify({ ok: true }));
      }
    ]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });
    expect(result.status).toBe('ok');
    expect(result.attempts).toBe(2);
  });

  it('treats a 200 with no content as final, without paying for a reprompt', async () => {
    const r = recorder([() => reply('')]);
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('schema_invalid');
    expect(result.attempts).toBe(1);
  });

  it('maps an in-band refusal to refused, with no reprompt', async () => {
    const refusingSpec: ProviderSpec = { ...SPEC, detectRefusal: () => 'declined (category: cyber)' };
    const r = recorder([() => reply(JSON.stringify({ ok: true }))]);
    const result = await runJsonCompletion(refusingSpec, 'k', REQ, sanitize, { fetchImpl: r.fetchImpl, sleep: r.sleep });

    expect(result.status).toBe('refused');
    expect(result.attempts).toBe(1);
    expect(result.errorMessage).toContain('cyber');
  });

  it('never throws, even when the transport fails outright', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('ECONNRESET');
    };
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, { fetchImpl, sleep: async () => {} });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('provider_error');
    expect(result.errorMessage).toContain('ECONNRESET');
  });

  it('reports latency from the injected clock', async () => {
    const r = recorder([() => reply(JSON.stringify({ ok: true }))]);
    let t = 1000;
    const result = await runJsonCompletion(SPEC, 'k', REQ, sanitize, {
      fetchImpl: r.fetchImpl,
      sleep: r.sleep,
      now: () => (t += 250)
    });
    expect(result.latencyMs).toBeGreaterThan(0);
  });
});
