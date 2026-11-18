import { AIProvider, AIProviderName, AiSettings } from './types';
import { CallDeps } from './jsonCall';
import { isPaidProvider, providerForEval } from './providerPolicy';
import { createAnthropicProvider } from './anthropicProvider';
import { createGroqProvider, createOpenAIProvider } from './chatCompletions';

// Turning a provider NAME into a provider.

export function createProvider(
  name: AIProviderName,
  options?: { model?: string; deps?: CallDeps }
): AIProvider {
  switch (name) {
    case 'anthropic':
      return createAnthropicProvider(options);
    case 'openai':
      return createOpenAIProvider(options);
    case 'groq':
    default:
      return createGroqProvider(options);
  }
}

export interface ResolvedProvider {
  provider: AIProvider;
  /** True when the configured provider had no key and another was used. */
  substituted: boolean;
  reason: string;
}

/**
 * The configured provider, or an explanation.
 *
 * Falls back to another provider that HAS a key, so a half-finished
 * deployment degrades to "works, on a different provider, and says so"
 * instead of "every call returns no_key". The substitution is reported
 * rather than silent, because a provider swap changes both cost and output
 * quality and must be visible in ai_runs — and because the data-class policy
 * is checked against whichever provider actually ends up being used.
 *
 * THE ONLY PERMITTED SUBSTITUTION IS PAID -> FREE.
 *
 * Never free -> paid: with a plain "use whatever has a key" fallback, a
 * deployment whose GROQ_API_KEY was missing or expired would silently promote
 * every configured-as-Groq call to Anthropic and start billing — including
 * the scheduled eval, which change F exists specifically to keep on the free
 * tier. Convenience may fill in a missing key; it may not decide to start
 * spending money.
 *
 * And never paid -> paid either. Swapping Anthropic for OpenAI keeps the
 * spending but changes which vendor receives the data and which model
 * produced the answer, silently, under a config that names neither — a
 * substitution nobody chose, costing money nobody approved, with eval
 * numbers filed against the wrong model. Paid -> free is the one case worth
 * having: it costs less rather than more, and it is reported.
 *
 * Returns null when no free provider has a key. Callers treat that as
 * "feature unavailable", not as an error worth alarming a salesperson with.
 */
export function resolveProvider(
  settings: Pick<AiSettings, 'provider' | 'model'>,
  options?: { deps?: CallDeps; order?: AIProviderName[] }
): ResolvedProvider | null {
  const configured = createProvider(settings.provider, { model: settings.model, deps: options?.deps });
  if (configured.available()) {
    return { provider: configured, substituted: false, reason: '' };
  }

  // Model from settings is NOT carried to a substitute: ai.model names a
  // model belonging to the configured provider, and handing 'claude-opus-5-5'
  // to Groq would fail on every call. Each adapter's own default applies.
  const order = options?.order ?? (['groq', 'anthropic', 'openai'] as AIProviderName[]);
  for (const name of order) {
    if (name === settings.provider) continue;
    // Candidates are free providers only — see the note above.
    if (isPaidProvider(name)) continue;
    const candidate = createProvider(name, { deps: options?.deps });
    if (candidate.available()) {
      return {
        provider: candidate,
        substituted: true,
        reason: `${settings.provider} has no API key configured; using ${name} instead`
      };
    }
  }

  return null;
}

/**
 * The provider for a SCHEDULED EVAL run. No fallback, by design.
 *
 * resolveProvider() must not be used on this path. Its fallback — even with
 * the free-to-paid rule above — is the wrong shape for the eval: the eval has
 * already had its provider decided by change F's policy, and any
 * substitution at this point would run a comparison against a provider
 * nobody chose and record the numbers as if they were the configured one's.
 *
 * So: resolve the policy's answer and build exactly that. A missing key
 * yields a provider whose available() is false and whose calls return
 * 'no_key'; the eval runner skips rather than silently re-pointing.
 */
export function providerForEvalRun(
  settings: Pick<AiSettings, 'provider' | 'evalPaidProvidersEnabled'>,
  options?: { deps?: CallDeps }
): { provider: AIProvider; forced: boolean; reason: string; available: boolean } {
  const decision = providerForEval(settings);
  // No `model` passed: ai.model belongs to settings.provider, which may not
  // be the provider change F just selected.
  const provider = createProvider(decision.provider, { deps: options?.deps });
  return {
    provider,
    forced: decision.forced,
    reason: decision.reason,
    available: provider.available()
  };
}
