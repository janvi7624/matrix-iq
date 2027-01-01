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

/**
 * 'stub' is the deterministic dev/UI-test provider; it refuses to run in production.
 * 'builtin' is staff chat without AI (lib/chat/user/builtInAnswers.ts): it runs on this server and sends nothing.
 */
export type ChatProviderName = AIProviderName | 'stub' | 'builtin';

export interface ChatToolCall {
  id: string;
  name: string;
  /** Raw JSON text from the model. Parsed and Zod-validated by the tool layer, never trusted. */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      toolCalls?: ChatToolCall[];
      /**
       * Anthropic only: the assistant turn's content blocks exactly as received
       * (thinking / redacted_thinking with signatures, text, tool_use), in
       * order. Sent back UNCHANGED with the tool results, as the API requires
       * (platform.claude.com/docs/en/build-with-claude/thinking/reference/tool-use).
       * IN MEMORY FOR THE CURRENT TURN ONLY: never stored, logged or shown.
       */
      anthropicContent?: unknown[];
    }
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
  | { type: 'done'; usage: ChatUsage | null; stopReason: 'end' | 'tool_calls' | 'length'; anthropicContent?: unknown[] }
  /** `detail` is for ai_runs only (lib/ai/providerFailure.ts); guardedChatStream never passes it on. */
  | { type: 'error'; code: ChatErrorCode; detail?: string };

/**
 * Fixed codes only. A provider's own error text can echo the prompt or tool
 * data back, so it is never surfaced, logged or stored (ai_runs.error_message
 * gets one of these strings, plus the HTTP status and words from the fixed
 * lists in lib/ai/providerFailure.ts, nothing else).
 */
export type ChatErrorCode =
  | 'refused' // policy: no approved provider
  | 'no_pricing' // no pricing configured for any allowed provider: never treated as cost 0
  | 'cap_reached' // daily cost cap has no room for this call
  | 'model_refusal' // the model itself refused (Anthropic stop_reason 'refusal')
  | 'no_key'
  | 'timeout'
  | 'provider_error'
  | 'rate_limited'
  | 'bad_response' // malformed or INCOMPLETE stream (no finish/stop reason)
  | 'aborted';

export interface ChatRequest {
  messages: ChatMessage[];
  tools: ChatToolSpec[];
  /** 'none' = the model must answer in text. The tools are still sent, because earlier messages contain tool calls. */
  toolChoice?: 'none';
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
