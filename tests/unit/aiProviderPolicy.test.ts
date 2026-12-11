import { describe, it, expect } from 'vitest';
import {
  aiEnabledForDepartment,
  FREE_EVAL_PROVIDER,
  guardedComplete,
  isPaidProvider,
  providerAllowedForDataClass,
  providerForEval
} from '../../lib/ai/providerPolicy';
import { AI_SETTINGS_DEFAULTS, type AIProvider, type AIRequest, type AiSettings } from '../../lib/ai/types';

// Changes D and F. These are the tests that matter most in this step: if the
// policy is wrong, real customer text reaches a provider nobody approved, or
// a nightly cron quietly bills a paid provider on every firing.

function settings(overrides: Partial<AiSettings> = {}): AiSettings {
  return { ...AI_SETTINGS_DEFAULTS, ...overrides };
}

const REQ = (dataClass: AIRequest['dataClass']): AIRequest => ({
  system: 's',
  blocks: [{ label: 'Lead', content: 'text' }],
  maxTokens: 100,
  temperature: 0,
  timeoutMs: 1000,
  dataClass
});

/** Records whether complete() was reached at all. */
function spyProvider(name: AIProvider['name'] = 'groq') {
  const calls: AIRequest[] = [];
  const provider: AIProvider = {
    name,
    model: 'spy-model',
    available: () => true,
    complete: async (req) => {
      calls.push(req);
      return {
        ok: true,
        data: { ok: true } as never,
        status: 'ok',
        usage: { promptTokens: 1, completionTokens: 1 },
        usageUnknown: false,
        latencyMs: 1,
        provider: name,
        model: 'spy-model',
        errorMessage: '',
        attempts: 1
      };
    }
  };
  return { provider, calls };
}

describe('change D — real lead data may only reach an approved provider', () => {
  it('DEFAULTS to refusing every provider, including the configured one', () => {
    // The whole mechanism rests on this: an unconfigured install must not be
    // able to send a customer's words anywhere.
    for (const name of ['groq', 'anthropic', 'openai'] as const) {
      const verdict = providerAllowedForDataClass(name, 'real_lead', settings());
      expect(verdict.allowed).toBe(false);
      expect(verdict.reason).toContain('No provider is approved yet');
    }
  });

  it('allows a provider once it is explicitly approved', () => {
    const s = settings({ realLeadDataApprovedProviders: ['anthropic'] });
    expect(providerAllowedForDataClass('anthropic', 'real_lead', s).allowed).toBe(true);
  });

  it('still refuses a provider that is not on the list', () => {
    const s = settings({ realLeadDataApprovedProviders: ['anthropic'] });
    const verdict = providerAllowedForDataClass('groq', 'real_lead', s);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toContain('Approved: anthropic');
  });

  it('allows fixtures on any provider, which is what lets the eval use Groq', () => {
    for (const name of ['groq', 'anthropic', 'openai'] as const) {
      expect(providerAllowedForDataClass(name, 'fixture', settings()).allowed).toBe(true);
    }
  });

  it('guardedComplete refuses BEFORE the provider is touched', async () => {
    const { provider, calls } = spyProvider('groq');
    const result = await guardedComplete(provider, REQ('real_lead'), () => ({ ok: true }), settings());

    expect(result.status).toBe('refused');
    expect(result.attempts).toBe(0);
    // The assertion with teeth: refusing after assembling the body would be
    // refusing too late. The data never reached complete().
    expect(calls).toHaveLength(0);
  });

  it('guardedComplete passes an approved call through', async () => {
    const { provider, calls } = spyProvider('anthropic');
    const s = settings({ realLeadDataApprovedProviders: ['anthropic'] });
    const result = await guardedComplete(provider, REQ('real_lead'), () => ({ ok: true }), s);

    expect(result.status).toBe('ok');
    expect(calls).toHaveLength(1);
  });

  it('checks the provider ACTUALLY used, not the configured name', async () => {
    // A substituted provider (registry fallback) must be re-checked, or the
    // approval would apply to a provider that never ran.
    const { provider, calls } = spyProvider('openai');
    const s = settings({ provider: 'anthropic', realLeadDataApprovedProviders: ['anthropic'] });
    const result = await guardedComplete(provider, REQ('real_lead'), () => ({ ok: true }), s);

    expect(result.status).toBe('refused');
    expect(calls).toHaveLength(0);
  });
});

describe('change F — the scheduled eval may not spend money by default', () => {
  it('forces a paid provider down to Groq', () => {
    for (const paid of ['anthropic', 'openai'] as const) {
      const out = providerForEval(settings({ provider: paid }));
      expect(out.provider).toBe(FREE_EVAL_PROVIDER);
      expect(out.forced).toBe(true);
      expect(out.reason).toContain(paid);
    }
  });

  it('leaves Groq alone and reports no substitution', () => {
    const out = providerForEval(settings({ provider: 'groq' }));
    expect(out.provider).toBe('groq');
    expect(out.forced).toBe(false);
  });

  it('honours an explicit opt-in to paid providers', () => {
    const out = providerForEval(settings({ provider: 'anthropic', evalPaidProvidersEnabled: true }));
    expect(out.provider).toBe('anthropic');
    expect(out.forced).toBe(false);
  });

  it('classifies which providers cost money', () => {
    expect(isPaidProvider('groq')).toBe(false);
    expect(isPaidProvider('anthropic')).toBe(true);
    expect(isPaidProvider('openai')).toBe(true);
  });
});

describe('department gating', () => {
  it('needs BOTH the master flag and the department opt-in', () => {
    expect(aiEnabledForDepartment(settings({ enabled: false, enabledDepartmentIds: ['d1'] }), 'd1')).toBe(false);
    expect(aiEnabledForDepartment(settings({ enabled: true, enabledDepartmentIds: [] }), 'd1')).toBe(false);
    expect(aiEnabledForDepartment(settings({ enabled: true, enabledDepartmentIds: ['d1'] }), 'd1')).toBe(true);
  });

  it('is off for a lead with no department rather than defaulting on', () => {
    const s = settings({ enabled: true, enabledDepartmentIds: ['d1'] });
    expect(aiEnabledForDepartment(s, null)).toBe(false);
    expect(aiEnabledForDepartment(s, '')).toBe(false);
  });

  it('allDepartments covers every lead, including one with no department, but only with the master switch on', () => {
    expect(aiEnabledForDepartment(settings({ enabled: true, enabledDepartmentIds: [], allDepartments: true }), 'd9')).toBe(true);
    expect(aiEnabledForDepartment(settings({ enabled: true, enabledDepartmentIds: [], allDepartments: true }), null)).toBe(true);
    expect(aiEnabledForDepartment(settings({ enabled: false, enabledDepartmentIds: [], allDepartments: true }), 'd9')).toBe(false);
    expect(AI_SETTINGS_DEFAULTS.allDepartments).toBe(false);
  });

  it('is off by default', () => {
    expect(AI_SETTINGS_DEFAULTS.enabled).toBe(false);
    expect(AI_SETTINGS_DEFAULTS.storeRawPrompts).toBe(false);
    expect(AI_SETTINGS_DEFAULTS.realLeadDataApprovedProviders).toEqual([]);
    expect(AI_SETTINGS_DEFAULTS.evalPaidProvidersEnabled).toBe(false);
  });
});
