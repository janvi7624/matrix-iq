import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { buildRealLeadRequest, type AnalysisRequestInput } from '../../lib/ai/request';
import {
  armFixtureBuilder,
  buildFixtureRequest,
  isFixtureBuilderArmed,
  __resetFixtureBuilder
} from '../../lib/ai/eval/fixtureRequest';
import { providerAllowedForDataClass } from '../../lib/ai/providerPolicy';
import { AI_SETTINGS_DEFAULTS } from '../../lib/ai/types';
import { resolveProvider, providerForEvalRun, createProvider } from '../../lib/ai/registry';
import { anthropicSpec } from '../../lib/ai/anthropicProvider';

const INPUT: AnalysisRequestInput = {
  system: 'analyse this lead',
  knowledge: 'Robot X costs 45000',
  leadSummary: 'Hiren Patel, Shakti Industries, Rajkot',
  conversation: 'we need 3 units next month',
  settings: AI_SETTINGS_DEFAULTS
};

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

describe('fix 5 — dataClass can no longer be self-declared', () => {
  beforeEach(() => __resetFixtureBuilder());

  it('the production builder always says real_lead, whatever it is given', () => {
    // There is no dataClass parameter to get wrong — that is the guarantee.
    expect(buildRealLeadRequest(INPUT).dataClass).toBe('real_lead');
    expect(buildRealLeadRequest({ ...INPUT, conversation: '' }).dataClass).toBe('real_lead');
    expect(buildRealLeadRequest({ ...INPUT, knowledge: '' }).dataClass).toBe('real_lead');
  });

  it('always marks the conversation untrusted, and never the knowledge', () => {
    const req = buildRealLeadRequest(INPUT);
    const conversation = req.blocks.find((b) => b.label === 'Conversation');
    const knowledge = req.blocks.find((b) => b.label === 'Approved knowledge');

    expect(conversation?.untrusted).toBe(true);
    expect(knowledge?.untrusted).toBeFalsy();
  });

  it('a real-lead request is refused on an unapproved provider', () => {
    // The end-to-end consequence: the builder's label is what change D reads.
    const req = buildRealLeadRequest(INPUT);
    expect(providerAllowedForDataClass('groq', req.dataClass, AI_SETTINGS_DEFAULTS).allowed).toBe(false);
  });

  it('the fixture builder REFUSES until the eval runner arms it', () => {
    expect(isFixtureBuilderArmed()).toBe(false);
    expect(() => buildFixtureRequest(INPUT)).toThrow(/only the eval runner/i);
  });

  it('throws rather than silently downgrading to real_lead', () => {
    // A downgrade would make the eval refuse every call and look like a
    // policy misconfiguration instead of a coding mistake.
    let built: unknown = 'not built';
    try {
      built = buildFixtureRequest(INPUT);
    } catch {
      built = 'threw';
    }
    expect(built).toBe('threw');
  });

  it('builds a fixture request once armed', () => {
    armFixtureBuilder();
    const req = buildFixtureRequest(INPUT);
    expect(req.dataClass).toBe('fixture');
    expect(providerAllowedForDataClass('groq', req.dataClass, AI_SETTINGS_DEFAULTS).allowed).toBe(true);
  });

  it('arming does not leak across resets', () => {
    armFixtureBuilder();
    expect(isFixtureBuilderArmed()).toBe(true);
    __resetFixtureBuilder();
    expect(() => buildFixtureRequest(INPUT)).toThrow();
  });

  it('uses the raised output budget by default', () => {
    expect(buildRealLeadRequest(INPUT).maxTokens).toBe(16000);
  });
});

describe('fix 1 — a free provider is never substituted with a paid one', () => {
  it('returns null rather than promoting Groq to Anthropic', () => {
    // The hole: a missing or expired GROQ_API_KEY would silently start
    // billing Anthropic for every configured-as-Groq call, the scheduled
    // eval included.
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'groq', model: '' });
    expect(resolved).toBeNull();
  });

  it('will not promote Groq to OpenAI either', () => {
    onlyKeys({ OPENAI_API_KEY: 'x' });
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'groq', model: '' })).toBeNull();
  });

  it('still allows a PAID provider to fall back to the free one', () => {
    // Costs less, not more — and it is reported.
    onlyKeys({ GROQ_API_KEY: 'x' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' });
    expect(resolved?.provider.name).toBe('groq');
    expect(resolved?.substituted).toBe(true);
  });

  it('allows a paid-to-paid substitution', () => {
    onlyKeys({ OPENAI_API_KEY: 'x' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' });
    expect(resolved?.provider.name).toBe('openai');
  });
});

describe('fix 1 — the eval path has no fallback at all', () => {
  it('builds exactly the provider change F chose, and reports it unavailable', () => {
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    const out = providerForEvalRun({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic' });

    // Forced to groq by change F; groq has no key; so the eval SKIPS rather
    // than quietly running on the paid provider that does have one.
    expect(out.provider.name).toBe('groq');
    expect(out.forced).toBe(true);
    expect(out.available).toBe(false);
  });

  it('a missing key yields no_key rather than a silent re-point', async () => {
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    const out = providerForEvalRun({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic' });
    const result = await out.provider.complete(
      { system: 's', blocks: [], maxTokens: 10, temperature: 0, timeoutMs: 100, dataClass: 'fixture' },
      () => ({ ok: true })
    );
    expect(result.status).toBe('no_key');
    expect(result.provider).toBe('groq');
  });

  it('runs on the paid provider when it is explicitly enabled and keyed', () => {
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    const out = providerForEvalRun({
      ...AI_SETTINGS_DEFAULTS,
      provider: 'anthropic',
      evalPaidProvidersEnabled: true
    });
    expect(out.provider.name).toBe('anthropic');
    expect(out.forced).toBe(false);
    expect(out.available).toBe(true);
  });

  it('does not carry ai.model onto a change-F substitution', () => {
    onlyKeys({ GROQ_API_KEY: 'x' });
    const out = providerForEvalRun({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic' });
    expect(out.provider.model).not.toBe(createProvider('anthropic').model);
  });
});

describe('fix 4 — truncation detection per provider', () => {
  it('anthropic reads stop_reason max_tokens', () => {
    const spec = anthropicSpec();
    expect(spec.detectTruncation?.({ stop_reason: 'max_tokens' })).toBe(true);
    expect(spec.detectTruncation?.({ stop_reason: 'end_turn' })).toBe(false);
  });
});
