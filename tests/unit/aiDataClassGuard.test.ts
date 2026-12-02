import { describe, it, expect, afterEach } from 'vitest';
import { buildRealLeadRequest, type AnalysisRequestInput } from '../../lib/ai/request';
import { providerAllowedForDataClass } from '../../lib/ai/providerPolicy';
import { AI_SETTINGS_DEFAULTS } from '../../lib/ai/types';
import { resolveProvider, providerForEvalRun, createProvider } from '../../lib/ai/registry';
import { anthropicSpec } from '../../lib/ai/anthropicProvider';

// The production request builder and the eval provider path.
//
// The fixture-builder capability is covered in aiReasoningBudget.test.ts,
// alongside the follow-up that introduced it.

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

describe('dataClass can no longer be self-declared', () => {
  it('the production builder always says real_lead, whatever it is given', () => {
    // There is no dataClass parameter to get wrong — that is the guarantee.
    expect(buildRealLeadRequest(INPUT).dataClass).toBe('real_lead');
    expect(buildRealLeadRequest({ ...INPUT, conversation: '' }).dataClass).toBe('real_lead');
    expect(buildRealLeadRequest({ ...INPUT, knowledge: '' }).dataClass).toBe('real_lead');
  });

  it('always marks the conversation untrusted, and never the knowledge', () => {
    const req = buildRealLeadRequest(INPUT);
    expect(req.blocks.find((b) => b.label === 'Conversation')?.untrusted).toBe(true);
    expect(req.blocks.find((b) => b.label === 'Approved knowledge')?.untrusted).toBeFalsy();
  });

  it('a real-lead request is refused on an unapproved provider', () => {
    // The end-to-end consequence: the builder's label is what change D reads.
    const req = buildRealLeadRequest(INPUT);
    expect(providerAllowedForDataClass('groq', req.dataClass, AI_SETTINGS_DEFAULTS).allowed).toBe(false);
  });

  it('uses the reasoning-safe output budget', () => {
    // 6000, sized to the ~75s per-attempt allowance at the assumed 80 tok/s.
    expect(buildRealLeadRequest(INPUT).maxTokens).toBe(6000);
  });

  it('pins temperature to 0 — this is extraction, not writing', () => {
    expect(buildRealLeadRequest(INPUT).temperature).toBe(0);
  });
});

describe('substitution never increases spend or changes vendor silently', () => {
  it('refuses free -> paid: Groq does not become Anthropic', () => {
    // The hole: a missing or expired GROQ_API_KEY would silently start
    // billing Anthropic for every configured-as-Groq call, the scheduled
    // eval included.
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'groq', model: '' })).toBeNull();
  });

  it('refuses free -> paid for OpenAI too', () => {
    onlyKeys({ OPENAI_API_KEY: 'x' });
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'groq', model: '' })).toBeNull();
  });

  it('refuses paid -> paid: same spend, different vendor and model', () => {
    onlyKeys({ OPENAI_API_KEY: 'x' });
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' })).toBeNull();
  });

  it('allows paid -> free, and reports it', () => {
    onlyKeys({ GROQ_API_KEY: 'x' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' });
    expect(resolved?.provider.name).toBe('groq');
    expect(resolved?.substituted).toBe(true);
  });

  it('uses the configured provider untouched when it has a key', () => {
    onlyKeys({ ANTHROPIC_API_KEY: 'x' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' });
    expect(resolved?.provider.name).toBe('anthropic');
    expect(resolved?.substituted).toBe(false);
  });
});

describe('the eval path has no fallback at all', () => {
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
    expect(result.usageUnknown).toBe(false);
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

describe('truncation detection per provider', () => {
  it('anthropic reads stop_reason max_tokens', () => {
    const spec = anthropicSpec();
    expect(spec.detectTruncation?.({ stop_reason: 'max_tokens' })).toBe(true);
    expect(spec.detectTruncation?.({ stop_reason: 'end_turn' })).toBe(false);
  });

  it('anthropic is declared a reasoning model, so its timeouts are not retried', () => {
    expect(anthropicSpec().reasoning).toBe(true);
  });
});
