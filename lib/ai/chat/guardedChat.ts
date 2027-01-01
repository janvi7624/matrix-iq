import type { AIProviderName } from '../types';
import { providerAllowedForDataClass, type ApprovalSettings } from '../providerPolicy';
import { stubProviderAllowed } from './stubProvider';
import { estimatePromptTokens, reservationUsd, settledUsd, type CostLedger, type PricingLookup } from './cost';
import type { ChatErrorCode, ChatProvider, ChatProviderName, ChatRequest, ChatRouteDataClass, ChatStreamEvent, ChatUsage } from './types';

// The only door a chat route uses to reach a provider.
//
// 1. POLICY: the candidate list (primary + fallbacks) is filtered BEFORE the
//    first call. Fallback walks only the filtered list, so an unapproved
//    provider is never in the array a fallback can reach.
// 2. COST, per attempt (fallback included): pricing check → reservation
//    against the daily cap → call → settlement. No pricing, or no room under
//    the cap, means that provider is never called. Unknown usage settles at
//    the full reservation.

export interface CandidateVerdict {
  allowed: ChatProvider[];
  refused: { name: ChatProviderName; reason: string }[];
}

export function chatProviderAllowed(
  name: ChatProviderName,
  dataClass: ChatRouteDataClass,
  settings: ApprovalSettings,
  env: Record<string, string | undefined> = process.env
): { allowed: boolean; reason: string } {
  if (name === 'builtin') {
    // Runs on this server and sends nothing. Staff only: it exists to read staff tools.
    return dataClass === 'internal_chat' ? { allowed: true, reason: '' } : { allowed: false, reason: 'built-in answers are for staff chat only' };
  }
  if (name === 'stub') {
    return stubProviderAllowed(env)
      ? { allowed: true, reason: '' }
      : { allowed: false, reason: 'stub provider is disabled (production, or CHAT_STUB_PROVIDER is not true)' };
  }
  return providerAllowedForDataClass(name as AIProviderName, dataClass, settings);
}

export function filterChatCandidates(
  dataClass: ChatRouteDataClass,
  providers: ChatProvider[],
  settings: ApprovalSettings,
  env: Record<string, string | undefined> = process.env
): CandidateVerdict {
  const allowed: ChatProvider[] = [];
  const refused: CandidateVerdict['refused'] = [];
  for (const p of providers) {
    const v = chatProviderAllowed(p.name, dataClass, settings, env);
    if (v.allowed) allowed.push(p);
    else refused.push({ name: p.name, reason: v.reason });
  }
  return { allowed, refused };
}

export interface ChatCostControl {
  pricing: PricingLookup;
  ledger: CostLedger;
  /** `${IST day}:${mode}` — the organisation comes from the server-side tenant context. */
  ledgerKey: string;
  capUsd: number;
}

export interface AttemptRecord {
  provider: ChatProviderName;
  reservedUsd: number;
  settledUsd: number;
  usage: ChatUsage | null;
  outcome: 'ok' | ChatErrorCode;
  /** HTTP status and known error words, for ai_runs. */
  detail?: string;
}

export interface GuardedChatOutcome {
  /** Provider that produced the stream, or null if every candidate was refused/failed. */
  provider: ChatProviderName | null;
  /** One entry per provider actually called (for ai_runs: names, tokens, cost, fixed codes only). */
  attempts: AttemptRecord[];
}

/**
 * Streams from the first allowed, priced provider that fits under the cap.
 * Falls back only if the current one fails before emitting any text or tool
 * call (a half-streamed answer is never stitched to another provider's).
 */
export async function* guardedChatStream(
  dataClass: ChatRouteDataClass,
  providers: ChatProvider[],
  req: ChatRequest,
  settings: ApprovalSettings,
  cost: ChatCostControl,
  outcome: GuardedChatOutcome = { provider: null, attempts: [] },
  env: Record<string, string | undefined> = process.env
): AsyncIterable<ChatStreamEvent> {
  const { allowed } = filterChatCandidates(dataClass, providers, settings, env);
  if (!allowed.length) {
    yield { type: 'error', code: 'refused' };
    return;
  }
  const promptEstimate = estimatePromptTokens(req.messages, req.tools);
  let lastError: ChatErrorCode = 'no_pricing';
  for (const provider of allowed) {
    // Re-check at call time (defence in depth against a mutated array).
    if (!chatProviderAllowed(provider.name, dataClass, settings, env).allowed) continue;
    if (req.signal?.aborted) {
      yield { type: 'error', code: 'aborted' };
      return;
    }

    // No outside call, so nothing to price, cap or count as usage.
    if (provider.name === 'builtin') {
      outcome.provider = provider.name;
      yield* provider.stream(req);
      return;
    }

    const reserveUsd = reservationUsd(provider.name, provider.model, cost.pricing, promptEstimate, req.maxOutputTokens);
    if (reserveUsd === null) {
      lastError = 'no_pricing'; // never cost 0: try the next allowed provider, this one is not called
      continue;
    }
    const reservationId = await cost.ledger.reserve(cost.ledgerKey, reserveUsd, cost.capUsd);
    if (!reservationId) {
      // The cap is shared by every provider: no room means nobody is called.
      outcome.provider = null;
      yield { type: 'error', code: 'cap_reached' };
      return;
    }

    let emitted = false;
    let usage: ChatUsage | null = null;
    let failure: ChatErrorCode | null = null;
    let detail: string | undefined;
    try {
      for await (const ev of provider.stream(req)) {
        if (ev.type === 'error') {
          failure = ev.code;
          detail = ev.detail;
          if (emitted || ev.code === 'aborted') yield { type: 'error', code: ev.code };
          break;
        }
        if (ev.type === 'done') usage = ev.usage;
        emitted = emitted || ev.type === 'text' || ev.type === 'tool_call';
        outcome.provider = provider.name;
        yield ev;
      }
    } finally {
      // Runs on normal end, failure, AND early exit by the consumer.
      const actual = settledUsd(provider.name, provider.model, cost.pricing, usage, reserveUsd);
      await cost.ledger.settle(reservationId, actual);
      outcome.attempts.push({ provider: provider.name, reservedUsd: reserveUsd, settledUsd: actual, usage, outcome: failure ?? 'ok', ...(detail && { detail }) });
    }
    if (!failure) return;
    lastError = failure;
    if (emitted || failure === 'aborted') return;
  }
  outcome.provider = null;
  yield { type: 'error', code: lastError };
}
