import type { AIProviderName } from '../types';
import { providerAllowedForDataClass, type ApprovalSettings } from '../providerPolicy';
import { stubProviderAllowed } from './stubProvider';
import type { ChatProvider, ChatProviderName, ChatRequest, ChatRouteDataClass, ChatStreamEvent } from './types';

// The only door a chat route uses to reach a provider.
//
// The candidate list (primary + fallbacks) is FILTERED BY POLICY BEFORE THE
// FIRST CALL. Fallback then walks only the filtered list, so a provider that
// is not approved for this data class is never in the array a fallback can
// reach — there is no code path that "tries the next one" into it.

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

export interface GuardedChatOutcome {
  /** Provider that produced the stream, or null if every candidate was refused/failed. */
  provider: ChatProviderName | null;
}

/**
 * Streams from the first allowed provider. Falls back to the next ALLOWED
 * provider only if the current one fails before emitting any text or tool
 * call (a half-streamed answer is never stitched to another provider's).
 */
export async function* guardedChatStream(
  dataClass: ChatRouteDataClass,
  providers: ChatProvider[],
  req: ChatRequest,
  settings: ApprovalSettings,
  outcome: GuardedChatOutcome = { provider: null },
  env: Record<string, string | undefined> = process.env
): AsyncIterable<ChatStreamEvent> {
  const { allowed } = filterChatCandidates(dataClass, providers, settings, env);
  if (!allowed.length) {
    yield { type: 'error', code: 'refused' };
    return;
  }
  let lastError: ChatStreamEvent = { type: 'error', code: 'provider_error' };
  for (const provider of allowed) {
    // Re-check at call time (defence in depth against a mutated array).
    if (!chatProviderAllowed(provider.name, dataClass, settings, env).allowed) continue;
    let emitted = false;
    let failed = false;
    for await (const ev of provider.stream(req)) {
      if (ev.type === 'error') {
        lastError = ev;
        failed = true;
        if (emitted || ev.code === 'aborted') {
          yield ev;
          return;
        }
        break;
      }
      emitted = emitted || ev.type === 'text' || ev.type === 'tool_call';
      outcome.provider = provider.name;
      yield ev;
    }
    if (!failed) return;
  }
  outcome.provider = null;
  yield lastError;
}
