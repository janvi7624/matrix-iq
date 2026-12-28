import { createAnthropicChatProvider, createOpenAiCompatibleChatProvider } from '../../ai/chat/adapters';
import { pricingFor } from '../../ai/chat/cost';
import { chatProviderAllowed } from '../../ai/chat/guardedChat';
import { createStubChatProvider, stubProviderAllowed } from '../../ai/chat/stubProvider';
import type { ChatProvider } from '../../ai/chat/types';
import type { AiSettings } from '../../ai/types';

// THE rule for "can chat answer?", for staff (userChatGate) and for the public
// website (chatGate with use public). Approvals, switches and limits of the two
// are separate. GET /api/chat/status, POST
// /api/chat/user and the admin screen all use userChatGate(), so they cannot
// disagree.
//
// A provider is usable only if the SAME provider is approved for that use
// and has a model, an API key and a price, and the daily limit is above 0.
// The test stub needs none of that, and exists outside production only.
// guardedChatStream still checks policy and cost again on every call.

export type ProviderGap = 'no_model' | 'no_key' | 'no_pricing';
export type ChatProblem = 'off' | 'no_module' | 'no_provider' | 'no_budget' | ProviderGap;
export type ChatUse = 'staff' | 'public';
export type RealChatProviderName = 'anthropic' | 'openai';

/** Groq is not here on purpose: it may never receive chat data. */
export const REAL_CHAT_PROVIDERS: readonly RealChatProviderName[] = ['anthropic', 'openai'];

type Env = Record<string, string | undefined>;

function build(name: RealChatProviderName, model: string, env: Env): ChatProvider {
  return name === 'anthropic' ? createAnthropicChatProvider(model, { env }) : createOpenAiCompatibleChatProvider('openai', model, { env });
}

/** Approved real providers in try order. One missing from the order goes last. */
function approvedInOrder(ai: AiSettings, use: ChatUse, env: Env): RealChatProviderName[] {
  const rank = (n: RealChatProviderName) => (ai.chat.providerOrder.includes(n) ? ai.chat.providerOrder.indexOf(n) : 99);
  return REAL_CHAT_PROVIDERS.filter((n) => chatProviderAllowed(n, use === 'staff' ? 'internal_chat' : 'public_chat', ai, env).allowed).sort((a, b) => rank(a) - rank(b));
}

/** What one provider still needs, whether or not it is approved. */
export function providerGaps(ai: AiSettings, name: RealChatProviderName, env: Env = process.env): ProviderGap[] {
  const model = ai.chat.models[name] ?? '';
  return [
    ...(model ? [] : (['no_model'] as const)),
    ...(build(name, model, env).available() ? [] : (['no_key'] as const)),
    ...(pricingFor(name, model, ai.chat.prices) ? [] : (['no_pricing'] as const))
  ];
}

export interface UserChatGate {
  /** Chat is on and can answer. Staff: also a module is on; without a usable provider the built-in answers are used. */
  open: boolean;
  /** Usable providers only, in try order. */
  providers: ChatProvider[];
  /** Staff chat is on but no provider is usable: answer without AI (builtInAnswers.ts). */
  builtIn: boolean;
  /** What is missing, for AI answers too. */
  problems: ChatProblem[];
}

export const userChatGate = (ai: AiSettings, env: Env = process.env): UserChatGate => chatGate(ai, 'staff', env);

export function chatGate(ai: AiSettings, use: ChatUse, env: Env = process.env): UserChatGate {
  const approved = approvedInOrder(ai, use, env);
  const gaps = approved.map((n) => providerGaps(ai, n, env));
  const hasBudget = (use === 'staff' ? ai.chat.userDailyCapUsd : ai.chat.publicDailyCapUsd) > 0;
  const providers: ChatProvider[] = stubProviderAllowed(env) ? [createStubChatProvider(env)] : [];
  if (hasBudget) approved.forEach((n, i) => gaps[i].length || providers.push(build(n, ai.chat.models[n]!, env)));

  const problems: ChatProblem[] = [];
  if (!(use === 'staff' ? ai.chat.userEnabled : ai.chat.publicEnabled)) problems.push('off');
  if (use === 'staff' && !Object.values(ai.chat.modules).some(Boolean)) problems.push('no_module');
  if (!providers.length) {
    if (!approved.length) problems.push('no_provider');
    // Name the gaps of ONE provider: the approved one closest to working.
    else problems.push(...[...gaps].sort((a, b) => a.length - b.length)[0], ...(hasBudget ? [] : (['no_budget'] as const)));
  }
  const builtIn = use === 'staff' && !providers.length && !problems.includes('off') && !problems.includes('no_module');
  return { open: builtIn || problems.length === 0, providers, builtIn, problems };
}
