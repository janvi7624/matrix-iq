import { describe, it, expect, afterEach } from 'vitest';
import { runJsonCompletion, type FetchLike, type ProviderSpec } from '../../lib/ai/jsonCall';
import { AI_SETTINGS_DEFAULTS, type AIRequest } from '../../lib/ai/types';
import { armFixtureBuilder } from '../../lib/ai/eval/fixtureRequest';
import * as fixtureModule from '../../lib/ai/eval/fixtureRequest';
import { buildRealLeadRequest, type AnalysisRequestInput } from '../../lib/ai/request';
import { resolveProvider } from '../../lib/ai/registry';
import {
  budgetFitsAttempt,
  observedTokensPerSecond,
  percentile,
  summariseEvalRuns,
  type EvalRunSample
} from '../../lib/ai/evalMetrics';

// Follow-ups 1, 2 and 3.

const REASONING_SPEC: ProviderSpec = {
  name: 'groq',
  model: 'openai/gpt-oss-120b',
  url: 'https://example.invalid/v1/chat',
  reasoning: true,
  headers: (k) => ({ Authorization: `Bearer ${k}` }),
  body: (_r, userText, note) => ({ prompt: `${userText}${note}` }),
  extractContent: (b) => (b as { content?: string })?.content ?? null,
  extractUsage: () => ({ promptTokens: 0, completionTokens: 0 })
};
const PLAIN_SPEC: ProviderSpec = { ...REASONING_SPEC, name: 'openai', model: 'gpt-4.1-mini', reasoning: false };

const REQ: AIRequest = {
  system: 's',
  blocks: [{ label: 'Lead', content: 'x' }],
  maxTokens: 6000,
  temperature: 0,
  timeoutMs: 30_000,
  dataClass: 'fixture'
};

const sanitize = (raw: unknown) => ((raw as { ok?: boolean })?.ok === true ? { ok: true } : null);

function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

/** Aborts after burning `burnMs`, and records the timeout it was given. */
function abortingFetch(clock: ReturnType<typeof fakeClock>, burnMs: number) {
  const calls: number[] = [];
  const fetchImpl: FetchLike = async () => {
    calls.push(1);
    clock.advance(burnMs);
    const err = new Error('aborted') as Error & { name: string };
    err.name = 'AbortError';
    throw err;
  };
  return { fetchImpl, calls };
}

describe('follow-up 1 — reasoning models get one long attempt, not three short ones', () => {
  it('does NOT retry a timeout on a reasoning model', async () => {
    const clock = fakeClock();
    const { fetchImpl, calls } = abortingFetch(clock, 75_000);

    const result = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 90_000
    });

    expect(result.status).toBe('timeout');
    // One attempt. A second would be just as slow and billed again.
    expect(calls).toHaveLength(1);
    expect(result.attempts).toBe(1);
  });

  it('still retries a timeout on a non-reasoning model', async () => {
    const clock = fakeClock();
    const { fetchImpl, calls } = abortingFetch(clock, 1_000);

    const result = await runJsonCompletion(PLAIN_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 90_000
    });

    expect(result.status).toBe('timeout');
    expect(calls).toHaveLength(3);
  });

  it('gives a reasoning attempt ~75s even though the config says 30s', async () => {
    const clock = fakeClock();
    const { fetchImpl } = abortingFetch(clock, 80_000);

    const result = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async () => {},
      now: clock.now,
      deadlineMs: 90_000
    });

    // The message names the timeout actually applied. 30s would have aborted
    // every legitimate call against a 6000-token reasoning budget.
    expect(result.errorMessage).toContain('75000ms');
  });

  it('leaves a non-reasoning attempt on the configured timeout', async () => {
    const clock = fakeClock();
    const { fetchImpl } = abortingFetch(clock, 1_000);

    // Deadline deliberately far away so nothing is clamped and the message
    // reflects the CONFIGURED allowance rather than whatever was left.
    const result = await runJsonCompletion(PLAIN_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async () => {},
      now: clock.now,
      deadlineMs: 10_000_000
    });

    expect(result.errorMessage).toContain('30000ms');
  });

  it('marks an aborted call usageUnknown — billed, amount unseen', async () => {
    const clock = fakeClock();
    const { fetchImpl } = abortingFetch(clock, 75_000);

    const result = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async () => {},
      now: clock.now,
      deadlineMs: 90_000
    });

    expect(result.usageUnknown).toBe(true);
    // Zero here would read as "free" in a spend report. It wasn't.
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
  });

  it('does not mark usageUnknown when nothing was ever sent', async () => {
    const result = await runJsonCompletion(REASONING_SPEC, '', REQ, sanitize, {
      fetchImpl: async () => { throw new Error('should not be called'); },
      sleep: async () => {}
    });
    expect(result.status).toBe('no_key');
    expect(result.usageUnknown).toBe(false);
  });

  it('does not mark usageUnknown for a clean success or an HTTP error', async () => {
    const okFetch: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: JSON.stringify({ ok: true }) })
    });
    const ok = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, { fetchImpl: okFetch, sleep: async () => {} });
    expect(ok.status).toBe('ok');
    expect(ok.usageUnknown).toBe(false);

    const errFetch: FetchLike = async () => ({ ok: false, status: 400, json: async () => ({}) });
    const err = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, { fetchImpl: errFetch, sleep: async () => {} });
    expect(err.usageUnknown).toBe(false);
  });

  it('defaults the output budget to 6000, which fits the 75s attempt', () => {
    expect(AI_SETTINGS_DEFAULTS.maxOutputTokens).toBe(6000);
    // At the assumed 80 tok/s floor: 6000 / 80 = 75s. 16000 would need 200s,
    // which no attempt inside a 90s deadline can accommodate.
    expect(Math.ceil(6000 / 80)).toBe(75);
    expect(Math.ceil(16000 / 80)).toBeGreaterThan(90);
  });
});

describe('follow-up 4 — never start an attempt that cannot finish', () => {
  it('a 75s reasoning reply that fails the sanitizer reports schema_invalid, not timeout', async () => {
    const clock = fakeClock();
    let calls = 0;
    // Burns 75s and returns something the sanitizer rejects. 15s remain of
    // the 90s, below the 30s a reasoning attempt needs to be worth starting.
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      clock.advance(75_000);
      return { ok: true, status: 200, json: async () => ({ content: 'not json' }) };
    };

    const result = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 90_000
    });

    // The real diagnosis survives. Previously the doomed reprompt aborted and
    // its 'timeout' overwrote this, sending a reader after a slow provider
    // instead of a bad reply.
    expect(result.status).toBe('schema_invalid');
    expect(result.errorMessage).toContain('skipped: insufficient time for another attempt');
    expect(result.attempts).toBe(1);
    expect(calls).toBe(1);
    // Nothing was aborted, so the token count is known — not 'unknown'.
    expect(result.usageUnknown).toBe(false);
  });

  it('skips a doomed RETRY too, keeping the HTTP error as the status', async () => {
    const clock = fakeClock();
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      clock.advance(70_000);
      return { ok: false, status: 503, json: async () => ({}) };
    };

    const result = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 90_000
    });

    expect(result.status).toBe('provider_error');
    expect(result.errorMessage).toContain('HTTP 503');
    expect(result.errorMessage).toContain('skipped: insufficient time');
    expect(calls).toBe(1);
  });

  it('uses the lower 5s minimum for a non-reasoning model', async () => {
    const clock = fakeClock();
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      clock.advance(10_000);
      return { ok: true, status: 200, json: async () => ({ content: 'not json' }) };
    };

    // 10s used, 10s left: too little for a reasoning attempt (30s), plenty
    // for a standard one (5s), so the reprompt DOES go out.
    const result = await runJsonCompletion(PLAIN_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async (ms) => clock.advance(ms),
      now: clock.now,
      deadlineMs: 20_000
    });

    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(result.status).toBe('schema_invalid');
  });

  it('reports timeout when there was never time for even one attempt', async () => {
    const clock = fakeClock();
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => ({ content: '{"ok":true}' }) };
    };

    const result = await runJsonCompletion(REASONING_SPEC, 'k', REQ, sanitize, {
      fetchImpl,
      sleep: async () => {},
      now: clock.now,
      deadlineMs: 1_000
    });

    // No attempt ran, so there is no real failure to report and the clock
    // genuinely was the problem.
    expect(result.status).toBe('timeout');
    expect(result.attempts).toBe(0);
    expect(calls).toBe(0);
    expect(result.usageUnknown).toBe(false);
  });
});

describe('follow-up 2 — the fixture builder is a capability, not a flag', () => {
  const INPUT: AnalysisRequestInput = {
    system: 'analyse',
    knowledge: 'k',
    leadSummary: 'l',
    conversation: 'c',
    settings: AI_SETTINGS_DEFAULTS
  };

  it('importing the module exposes NO way to build without arming', () => {
    const exported = Object.keys(fixtureModule);
    expect(exported).toEqual(['armFixtureBuilder']);
    // Specifically: the old global-state escape hatches are gone.
    expect(exported).not.toContain('buildFixtureRequest');
    expect(exported).not.toContain('__resetFixtureBuilder');
    expect(exported).not.toContain('isFixtureBuilderArmed');
  });

  it('builds a fixture request only through the returned capability', () => {
    const build = armFixtureBuilder();
    expect(typeof build).toBe('function');
    expect(build(INPUT).dataClass).toBe('fixture');
  });

  it('keeps no module state — two capabilities are independent', () => {
    const a = armFixtureBuilder();
    const b = armFixtureBuilder();
    expect(a).not.toBe(b);
    expect(a(INPUT).dataClass).toBe('fixture');
    expect(b(INPUT).dataClass).toBe('fixture');
  });

  it('still marks the conversation untrusted, same as the production builder', () => {
    const build = armFixtureBuilder();
    const fixture = build(INPUT);
    const real = buildRealLeadRequest(INPUT);
    expect(fixture.blocks.find((x) => x.label === 'Conversation')?.untrusted).toBe(true);
    expect(real.blocks.find((x) => x.label === 'Conversation')?.untrusted).toBe(true);
  });
});

describe('follow-up 3 — substitution is paid -> free only', () => {
  const KEYS = ['GROQ_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'] as const;
  const original: Record<string, string | undefined> = {};
  for (const k of KEYS) original[k] = process.env[k];

  function onlyKeys(present: Partial<Record<(typeof KEYS)[number], string>>) {
    for (const k of KEYS) delete process.env[k];
    for (const [k, v] of Object.entries(present)) process.env[k] = v;
  }

  afterEach(() => {
    for (const k of KEYS) {
      if (original[k] === undefined) delete process.env[k];
      else process.env[k] = original[k];
    }
  });

  it('refuses paid -> paid: Anthropic does not become OpenAI', () => {
    // Same spend, different vendor receiving the data and a different model
    // answering, under a config naming neither.
    onlyKeys({ OPENAI_API_KEY: 'x' });
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' })).toBeNull();
  });

  it('refuses paid -> paid in the other direction too', () => {
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'openai', model: '' })).toBeNull();
  });

  it('allows paid -> free, and reports it', () => {
    onlyKeys({ GROQ_API_KEY: 'x' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' });
    expect(resolved?.provider.name).toBe('groq');
    expect(resolved?.substituted).toBe(true);
    expect(resolved?.reason).toContain('no API key');
  });

  it('still refuses free -> paid', () => {
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'groq', model: '' })).toBeNull();
  });
});

describe('eval metrics — the measurements these guesses get replaced by', () => {
  it('uses nearest-rank percentiles, so every figure is a real run', () => {
    const xs = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(xs, 0.5)).toBe(50);
    expect(percentile(xs, 0.95)).toBe(100);
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([7], 0.95)).toBe(7);
  });

  it('summarises per provider and model', () => {
    const samples: EvalRunSample[] = [
      { provider: 'groq', model: 'a', latencyMs: 1000, outputTokens: 100, ok: true },
      { provider: 'groq', model: 'a', latencyMs: 3000, outputTokens: 300, ok: true },
      { provider: 'anthropic', model: 'b', latencyMs: 9000, outputTokens: 900, ok: true }
    ];
    const out = summariseEvalRuns(samples);
    expect(out).toHaveLength(2);
    expect(out[0].provider).toBe('anthropic');
    expect(out[1].samples).toBe(2);
    expect(out[1].latencyMaxMs).toBe(3000);
  });

  it('excludes failures from latency — a fast 500 is not a fast provider', () => {
    const samples: EvalRunSample[] = [
      { provider: 'groq', model: 'a', latencyMs: 300, outputTokens: 0, ok: false },
      { provider: 'groq', model: 'a', latencyMs: 40_000, outputTokens: 500, ok: true }
    ];
    const [summary] = summariseEvalRuns(samples);
    expect(summary.samples).toBe(1);
    expect(summary.latencyP50Ms).toBe(40_000);
  });

  it('keeps an aborted run in latency but out of the token stats, and says so', () => {
    const samples: EvalRunSample[] = [
      { provider: 'groq', model: 'a', latencyMs: 75_000, outputTokens: 0, ok: true, usageUnknown: true },
      { provider: 'groq', model: 'a', latencyMs: 20_000, outputTokens: 1500, ok: true }
    ];
    const [summary] = summariseEvalRuns(samples);
    expect(summary.samples).toBe(2);
    expect(summary.usageUnknownSamples).toBe(1);
    // The abort's duration is the datum we most need; its token count is not.
    expect(summary.latencyMaxMs).toBe(75_000);
    expect(summary.outputTokensMax).toBe(1500);
  });

  it('catches the 16000-token budget that would not fit the attempt', () => {
    const [summary] = summariseEvalRuns([
      { provider: 'groq', model: 'a', latencyMs: 10_000, outputTokens: 800, ok: true }
    ]);
    expect(observedTokensPerSecond(summary)).toBeCloseTo(80, 5);

    expect(budgetFitsAttempt(summary, 6000, 75_000).fits).toBe(true);
    const tooBig = budgetFitsAttempt(summary, 16_000, 75_000);
    expect(tooBig.fits).toBe(false);
    expect(tooBig.neededMs).toBe(200_000);
  });

  it('reports unknown rather than a fast model when there is nothing measured', () => {
    const [summary] = summariseEvalRuns([
      { provider: 'groq', model: 'a', latencyMs: 0, outputTokens: 0, ok: true }
    ]);
    expect(observedTokensPerSecond(summary)).toBe(0);
    expect(budgetFitsAttempt(summary, 6000, 75_000).fits).toBe(false);
  });
});
