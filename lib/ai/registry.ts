import { AIProvider, AIProviderName, AiSettings } from './types';
import { CallDeps } from './jsonCall';
import { createAnthropicProvider } from './anthropicProvider';
import { createGroqProvider, createOpenAIProvider } from './chatCompletions';

// Turning a provider NAME into a provider. Separate from providerPolicy.ts so
// that file stays free of adapter imports and its tests stay pure.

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
 * Falls back to any other provider that HAS a key, rather than returning the
 * configured-but-keyless one, so a half-finished deployment degrades to
 * "works, on a different provider, and says so" instead of "every call
 * returns no_key". The substitution is reported rather than silent, because
 * a provider swap changes both cost and output quality and must be visible in
 * ai_runs — and because the data-class policy is checked against whichever
 * provider actually ends up being used, never against the configured one.
 *
 * Returns null only when no provider has a key at all. Callers treat that as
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
