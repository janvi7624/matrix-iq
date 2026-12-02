import { AIProviderName } from './types';

// Per-provider latency and output-token distributions.
//
// These exist so the two numbers the call loop currently GUESSES —
// REASONING_ATTEMPT_MS (75s) and ai.maxOutputTokens (6000), both resting on
// an assumed ~80 output tokens/sec — can be replaced with measurement
// instead of being re-argued. The eval harness itself is build step 7; the
// arithmetic is here now, pure and tested, so the harness has nothing to
// invent when it arrives.
//
// p50 AND p95, not a mean: a mean hides the tail, and the tail is the whole
// question. A provider averaging 20s is useless to us if one call in twenty
// takes 100s, because that call blows the route's deadline and the user sees
// a failure.

export interface EvalRunSample {
  provider: AIProviderName;
  model: string;
  latencyMs: number;
  outputTokens: number;
  /** Excluded from latency stats — see summariseEvalRuns. */
  ok: boolean;
  /** True when an abort means the token count is not trustworthy. */
  usageUnknown?: boolean;
}

export interface ProviderLatencySummary {
  provider: AIProviderName;
  model: string;
  samples: number;
  /** Samples excluded from the token stats because usage was unknown. */
  usageUnknownSamples: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  latencyMaxMs: number;
  outputTokensP50: number;
  outputTokensP95: number;
  outputTokensMax: number;
}

/**
 * Nearest-rank percentile on a sorted ascending array.
 *
 * Nearest-rank rather than interpolated on purpose: with the 30–50 fixtures
 * this eval will have, an interpolated p95 invents a value that no run
 * produced. For a budget decision we want "a real run was this slow", not a
 * number between two real runs.
 */
export function percentile(sortedAscending: number[], fraction: number): number {
  if (!sortedAscending.length) return 0;
  if (fraction <= 0) return sortedAscending[0];
  if (fraction >= 1) return sortedAscending[sortedAscending.length - 1];
  const rank = Math.ceil(fraction * sortedAscending.length);
  const index = Math.min(sortedAscending.length - 1, Math.max(0, rank - 1));
  return sortedAscending[index];
}

function ascending(values: number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

/**
 * Summarise an eval run, one row per provider+model.
 *
 * Two deliberate exclusions, both of which would otherwise flatter the
 * numbers:
 *
 *  - FAILED runs are left out of latency. A call that 500s in 300ms is not
 *    evidence that the provider is fast, and including it drags p50 down
 *    exactly when the provider is having a bad day.
 *  - usageUnknown runs are left out of the TOKEN stats but kept in latency.
 *    An aborted call has a real, known duration — that is the datum we most
 *    need — but its token count is whatever the provider generated before we
 *    hung up, which we never saw. Counting it as its recorded value would
 *    understate the budget we actually need.
 *
 * Both exclusion counts are reported rather than silent, because a summary
 * built from three usable samples out of forty should not look like a
 * summary of forty.
 */
export function summariseEvalRuns(samples: EvalRunSample[]): ProviderLatencySummary[] {
  const groups = new Map<string, EvalRunSample[]>();
  for (const sample of samples) {
    const key = `${sample.provider}::${sample.model}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(sample);
    else groups.set(key, [sample]);
  }

  const out: ProviderLatencySummary[] = [];
  for (const [key, bucket] of groups) {
    const [provider, model] = key.split('::');
    const succeeded = bucket.filter((s) => s.ok);
    const latencies = ascending(succeeded.map((s) => s.latencyMs));
    const tokenSamples = succeeded.filter((s) => !s.usageUnknown);
    const tokens = ascending(tokenSamples.map((s) => s.outputTokens));

    out.push({
      provider: provider as AIProviderName,
      model,
      samples: succeeded.length,
      usageUnknownSamples: succeeded.length - tokenSamples.length,
      latencyP50Ms: percentile(latencies, 0.5),
      latencyP95Ms: percentile(latencies, 0.95),
      latencyMaxMs: latencies.length ? latencies[latencies.length - 1] : 0,
      outputTokensP50: percentile(tokens, 0.5),
      outputTokensP95: percentile(tokens, 0.95),
      outputTokensMax: tokens.length ? tokens[tokens.length - 1] : 0
    });
  }

  return out.sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
}

/**
 * Observed output tokens per second at p95 — the number REASONING_ATTEMPT_MS
 * and ai.maxOutputTokens are both derived from.
 *
 * Returns 0 when there is nothing to divide by, so a missing measurement
 * reads as "unknown" rather than as an implausibly fast model.
 */
export function observedTokensPerSecond(summary: ProviderLatencySummary): number {
  if (summary.latencyP95Ms <= 0 || summary.outputTokensP95 <= 0) return 0;
  return summary.outputTokensP95 / (summary.latencyP95Ms / 1000);
}

/**
 * Does the configured output budget actually fit the per-attempt allowance,
 * at the rate this provider was measured to run at?
 *
 * This is the check that would have caught the 16000-token budget: at ~80
 * tok/s that needs ~200s, and no per-attempt timeout inside a 90s route
 * deadline can accommodate it, so every call that used the budget would have
 * been aborted after being billed.
 */
export function budgetFitsAttempt(
  summary: ProviderLatencySummary,
  maxOutputTokens: number,
  attemptMs: number
): { fits: boolean; neededMs: number; tokensPerSecond: number } {
  const tokensPerSecond = observedTokensPerSecond(summary);
  if (tokensPerSecond <= 0) return { fits: false, neededMs: 0, tokensPerSecond: 0 };
  const neededMs = Math.ceil((maxOutputTokens / tokensPerSecond) * 1000);
  return { fits: neededMs <= attemptMs, neededMs, tokensPerSecond };
}
