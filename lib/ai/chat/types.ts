import type { AIProviderName } from '../types';

// Chatbot AI layer — ADDITIVE to lib/ai. Nothing here is imported by the
// existing single-shot JSON path (jsonCall.ts / analyzeLead / acquisition),
// so those callers cannot change behaviour because of it.

/**
 * The data class a chat ROUTE hard-codes. The fixture class is deliberately
 * absent: nothing reachable from a request can select it. Fixture (eval) runs
 * go through lib/ai's existing eval path, never through a chat route.
 */
export type ChatRouteDataClass = 'public_chat' | 'internal_chat';

/** 'stub' is the deterministic dev/UI-test provider; it refuses to run in production. */
export type ChatProviderName = AIProviderName | 'stub';

export interface ChatToolCall {
  id: string;
  name: string;
  /** Raw JSON text from the model. Parsed and Zod-validated by the tool layer, never trusted. */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ChatToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ChatToolSpec {
  name: string;
  description: string;
  /** JSON Schema (draft 2020-12 subset), generated from the tool's Zod schema. */
  parameters: Record<string, unknown>;
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
}

export type ChatStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; call: ChatToolCall }
  | { type: 'done'; usage: ChatUsage | null; stopReason: 'end' | 'tool_calls' | 'length' }
  | { type: 'error'; code: ChatErrorCode };

/**
 * Fixed codes only. A provider's own error text can echo the prompt or tool
 * data back, so it is never surfaced, logged or stored (ai_runs.error_message
 * gets one of these strings, nothing else).
 */
export type ChatErrorCode = 'refused' | 'no_key' | 'timeout' | 'provider_error' | 'rate_limited' | 'bad_response' | 'aborted';

export interface ChatRequest {
  messages: ChatMessage[];
  tools: ChatToolSpec[];
  maxOutputTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ChatProvider {
  name: ChatProviderName;
  model: string;
  available(): boolean;
  stream(req: ChatRequest): AsyncIterable<ChatStreamEvent>;
}
