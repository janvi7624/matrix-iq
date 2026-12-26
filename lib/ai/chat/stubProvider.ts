import type { ChatProvider, ChatRequest, ChatStreamEvent } from './types';

// Deterministic chat provider for UI testing on matrixiq_dev. Sends nothing
// anywhere: it answers from the request alone. It refuses to construct in
// production, and only when CHAT_STUB_PROVIDER=true, so it cannot become a
// silent stand-in for a real provider.

export function stubProviderAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.CHAT_STUB_PROVIDER === 'true';
}

export function createStubChatProvider(env: Record<string, string | undefined> = process.env): ChatProvider {
  if (!stubProviderAllowed(env)) throw new Error('stub chat provider is disabled (production, or CHAT_STUB_PROVIDER is not true)');
  return {
    name: 'stub',
    model: 'stub-1',
    available: () => true,
    async *stream(req: ChatRequest): AsyncIterable<ChatStreamEvent> {
      const last = req.messages[req.messages.length - 1];
      // Turn 1: if a tool is offered and the last message is the user's, call the first tool with {}.
      if (last?.role === 'user' && req.tools.length) {
        yield { type: 'tool_call', call: { id: 'stub-call-1', name: req.tools[0].name, arguments: '{}' } };
        yield { type: 'done', usage: { promptTokens: 0, completionTokens: 0 }, stopReason: 'tool_calls' };
        return;
      }
      // Turn 2 (after tool results) or no tools: echo a fixed sentence plus the tool name, never record content.
      const toolName = last?.role === 'tool' ? last.name : '';
      const text = toolName ? `[stub] ${toolName} returned results.` : '[stub] Hello from the test provider.';
      for (const word of text.split(' ')) yield { type: 'text', delta: word + ' ' };
      yield { type: 'done', usage: { promptTokens: 0, completionTokens: 0 }, stopReason: 'end' };
    }
  };
}
