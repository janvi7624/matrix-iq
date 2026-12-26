import type { ChatSettings } from '../../ai/chatSettings';
import { createAnthropicChatProvider, createOpenAiCompatibleChatProvider } from '../../ai/chat/adapters';
import { createStubChatProvider, stubProviderAllowed } from '../../ai/chat/stubProvider';
import type { ChatProvider } from '../../ai/chat/types';

// Candidate providers for user mode, in try order. This list is NOT the
// approval: guardedChatStream filters it by policy before any call. Groq is
// never constructed for chat (and policy hard-blocks it anyway).
export function userChatProviders(chat: ChatSettings, env: Record<string, string | undefined> = process.env): ChatProvider[] {
  const out: ChatProvider[] = [];
  if (stubProviderAllowed(env)) out.push(createStubChatProvider(env));
  for (const name of chat.providerOrder) {
    const model = chat.models[name];
    if (!model) continue;
    if (name === 'anthropic') out.push(createAnthropicChatProvider(model, { env }));
    else if (name === 'openai') out.push(createOpenAiCompatibleChatProvider('openai', model, { env }));
  }
  return out;
}
