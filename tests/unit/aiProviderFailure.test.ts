import { describe, it, expect } from 'vitest';
import { runJsonCompletion, type FetchLike, type ProviderSpec } from '../../lib/ai/jsonCall';
import { describeHttpFailure, isRateLimitMessage, retryAfterMs } from '../../lib/ai/providerFailure';
import type { AIRequest } from '../../lib/ai/types';

describe('describeHttpFailure', () => {
  it('keeps the status and known words', () => {
    expect(describeHttpFailure(429, { error: { type: 'tokens', code: 'rate_limit_exceeded' } })).toBe('HTTP 429 · tokens · rate_limit_exceeded');
    expect(describeHttpFailure(429, { error: { type: 'insufficient_quota', code: 'insufficient_quota' } })).toBe('HTTP 429 · insufficient_quota');
  });
  it('drops everything else', () => {
    const hostile = { error: { message: 'SECRET', type: 'SECRET', code: ['tokens'], param: 'messages[0].SECRET' } };
    expect(describeHttpFailure(400, hostile)).toBe('HTTP 400');
    for (const body of [null, undefined, 'SECRET', [], { error: 'SECRET' }, { error: null }]) expect(describeHttpFailure(500, body)).toBe('HTTP 500');
  });
  it('is still recognised as a rate limit', () => {
    expect(isRateLimitMessage('HTTP 429')).toBe(true);
    expect(isRateLimitMessage('HTTP 429 · tokens — not retried: provider asked to wait 340s')).toBe(true);
    expect(isRateLimitMessage('HTTP 400')).toBe(false);
  });
});

it('retryAfterMs reads seconds and dates', () => {
  const now = Date.parse('2026-12-31T10:00:00Z');
  expect(retryAfterMs('21', now)).toBe(21_000);
  expect(retryAfterMs('7.66', now)).toBe(7_660);
  expect(retryAfterMs('Thu, 31 Dec 2026 10:00:30 GMT', now)).toBe(30_000);
  expect(retryAfterMs('Thu, 31 Dec 2026 09:00:00 GMT', now)).toBe(0);
  for (const v of [null, undefined, '', 'soon']) expect(retryAfterMs(v, now)).toBeNull();
});

describe('waiting as long as the provider asks', () => {
  const SPEC: ProviderSpec = {
    name: 'groq', model: 'm', url: 'https://example.invalid', reasoning: true, headers: () => ({}), body: () => ({}),
    extractContent: (b) => (b as { content?: string }).content ?? null,
    extractUsage: () => ({ promptTokens: 0, completionTokens: 0 })
  };
  const REQ: AIRequest = { system: '', blocks: [], maxTokens: 100, temperature: 0, timeoutMs: 30_000, dataClass: 'fixture' };

  async function run(retryAfter: string | null) {
    let t = 1_000_000;
    let n = 0;
    const sleeps: number[] = [];
    const fetchImpl: FetchLike = async () =>
      ++n === 1
        ? { ok: false, status: 429, headers: { get: (h) => (h === 'retry-after' ? retryAfter : null) }, json: async () => ({ error: { type: 'tokens' } }) }
        : { ok: true, status: 200, json: async () => ({ content: '{"ok":true}' }) };
    const result = await runJsonCompletion(SPEC, 'k', REQ, (raw) => raw as object, { fetchImpl, now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; } });
    return { result, sleeps };
  }

  it('waits, then succeeds', async () => {
    const { result, sleeps } = await run('21');
    expect(sleeps).toEqual([21_000]);
    expect(result).toMatchObject({ ok: true, attempts: 2 });
  });
  it('never waits less than our own backoff', async () => {
    expect((await run('0')).sleeps).toEqual([500]);
    expect((await run(null)).sleeps).toEqual([500]);
  });
  it('stops at once when the wait does not fit', async () => {
    const { result, sleeps } = await run('340');
    expect(sleeps).toEqual([]);
    expect(result).toMatchObject({ ok: false, attempts: 1, errorMessage: 'HTTP 429 · tokens — not retried: provider asked to wait 340s' });
  });
});
