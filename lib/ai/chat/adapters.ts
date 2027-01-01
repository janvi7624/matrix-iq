import type { ChatErrorCode, ChatMessage, ChatProvider, ChatRequest, ChatStreamEvent, ChatToolCall } from './types';
import type { AIProviderName } from '../types';
import { describeHttpFailure } from '../providerFailure';
import { readSseData } from './sse';

// Streaming, tool-calling chat adapters. New exports only — the existing
// createGroqProvider/createOpenAIProvider/createAnthropicProvider and
// runJsonCompletion are untouched. Keys are read from the same env vars the
// existing adapters use and never logged. A provider's error text
// never leaves here: only a fixed ChatErrorCode, and for the run log the HTTP
// status with words from a fixed list (../providerFailure.ts).

export type ChatFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  body: ReadableStream<Uint8Array> | null;
}>;

const URLS = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages'
} as const;

const KEY_ENV: Record<AIProviderName, string> = { groq: 'GROQ_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };

function statusCode(status: number): ChatErrorCode {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'no_key';
  return 'provider_error';
}

const MAX_ERROR_BYTES = 16_384;

/** Status and known error words of a refused call. The body is read only to look those words up. */
async function refusedCall(res: { status: number; body: ReadableStream<Uint8Array> | null }): Promise<ChatStreamEvent> {
  let body: unknown = null;
  const reader = res.body?.getReader();
  try {
    const decoder = new TextDecoder();
    let text = '';
    for (let size = 0; reader && size < MAX_ERROR_BYTES; ) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(text);
  } catch {
    // Unreadable: the status alone is reported.
  } finally {
    void reader?.cancel().catch(() => {});
  }
  return { type: 'error', code: statusCode(res.status), detail: describeHttpFailure(res.status, body) };
}

/**
 * These models take tools on /chat/completions only with reasoning effort
 * 'none', and default to 'medium', so leaving it out is refused with a 400
 * (developers.openai.com/docs/models/gpt-6-luna). Listed by name because other
 * models refuse 'none' (reported for gpt-6.1-sol and gpt-6-astra) or do not
 * know the setting.
 */
const TOOLS_NEED_EFFORT_NONE = /^gpt-(5\.6|6-(sol|luna))(-|$)/;

/**
 * One AbortController per attempt, aborted by: the timeout, the caller's
 * signal (browser disconnect) — including one that is ALREADY aborted — and
 * the generator's own finally, so a consumer that stops iterating early
 * aborts the upstream request too.
 */
function withTimeout(req: ChatRequest): { signal: AbortSignal; clear: () => void; callerAborted: () => boolean } {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (req.signal?.aborted) ctrl.abort();
  else req.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs);
  return {
    signal: ctrl.signal,
    callerAborted: () => !!req.signal?.aborted,
    clear: () => {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onAbort);
      ctrl.abort(); // no-op if the stream already completed; cancels it on early exit
    }
  };
}

// ---------- OpenAI-compatible (OpenAI; Groq for fixtures only) ----------

function toOpenAiMessages(messages: ChatMessage[]): unknown[] {
  return messages.map((m) => {
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
    if (m.role === 'assistant' && m.toolCalls?.length) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } }))
      };
    }
    return { role: m.role, content: m.content };
  });
}

export function createOpenAiCompatibleChatProvider(
  name: 'openai' | 'groq',
  model: string,
  deps: { fetch?: ChatFetch; env?: Record<string, string | undefined> } = {}
): ChatProvider {
  const env = deps.env ?? process.env;
  const doFetch = deps.fetch ?? (globalThis.fetch as unknown as ChatFetch);
  return {
    name,
    model,
    available: () => Boolean(env[KEY_ENV[name]]),
    async *stream(req: ChatRequest): AsyncIterable<ChatStreamEvent> {
      const key = env[KEY_ENV[name]];
      if (!key) {
        yield { type: 'error', code: 'no_key' };
        return;
      }
      const t = withTimeout(req);
      try {
        if (t.signal.aborted) {
          yield { type: 'error', code: t.callerAborted() ? 'aborted' : 'timeout' };
          return;
        }
        const res = await doFetch(URLS[name], {
          method: 'POST',
          headers: { 'content-type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model,
            stream: true,
            stream_options: { include_usage: true },
            max_completion_tokens: req.maxOutputTokens,
            messages: toOpenAiMessages(req.messages),
            ...(req.tools.length
              ? { tools: req.tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })),
                  // developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create
                  ...(req.toolChoice ? { tool_choice: 'none' } : {}),
                  ...(name === 'openai' && TOOLS_NEED_EFFORT_NONE.test(model) ? { reasoning_effort: 'none' } : {}) }
              : {})
          }),
          signal: t.signal
        });
        if (!res.ok || !res.body) {
          yield await refusedCall(res);
          return;
        }
        const calls = new Map<number, ChatToolCall>();
        let usage: { promptTokens: number; completionTokens: number } | null = null;
        let finish: string | null = null;
        for await (const data of readSseData(res.body, t.signal)) {
          if (data === '[DONE]') break;
          let chunk: {
            choices?: { delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[];
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          try {
            chunk = JSON.parse(data);
          } catch {
            yield { type: 'error', code: 'bad_response' };
            return;
          }
          if (chunk.usage) usage = { promptTokens: chunk.usage.prompt_tokens ?? 0, completionTokens: chunk.usage.completion_tokens ?? 0 };
          const choice = chunk.choices?.[0];
          if (!choice) continue;
          if (choice.delta?.content) yield { type: 'text', delta: choice.delta.content };
          for (const tc of choice.delta?.tool_calls ?? []) {
            const cur = calls.get(tc.index) ?? { id: '', name: '', arguments: '' };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.arguments += tc.function.arguments;
            calls.set(tc.index, cur);
          }
          if (choice.finish_reason) finish = choice.finish_reason;
        }
        if (t.signal.aborted) {
          yield { type: 'error', code: t.callerAborted() ? 'aborted' : 'timeout' };
          return;
        }
        // No finish_reason = the stream was cut off: incomplete, never 'end'.
        if (!finish) {
          yield { type: 'error', code: 'bad_response' };
          return;
        }
        if (finish === 'content_filter') {
          yield { type: 'error', code: 'model_refusal' };
          return;
        }
        // Output limit hit (possibly mid tool call): report 'length' and do NOT emit the tool calls.
        if (finish === 'length') {
          yield { type: 'done', usage, stopReason: 'length' };
          return;
        }
        for (const call of calls.values()) yield { type: 'tool_call', call };
        yield { type: 'done', usage, stopReason: calls.size ? 'tool_calls' : 'end' };
      } catch {
        yield t.signal.aborted ? { type: 'error', code: t.callerAborted() ? 'aborted' : 'timeout' } : { type: 'error', code: 'provider_error', detail: 'connection failed' };
      } finally {
        t.clear();
      }
    }
  };
}

// ---------- Anthropic Messages API ----------

function toAnthropic(messages: ChatMessage[]): { system: string; messages: unknown[] } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const out: { role: 'user' | 'assistant'; content: unknown[] }[] = [];
  const push = (role: 'user' | 'assistant', block: unknown) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(block);
    else out.push({ role, content: [block] });
  };
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'user') push('user', { type: 'text', text: m.content });
    else if (m.role === 'tool') push('user', { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content });
    else if (m.anthropicContent?.length) {
      // Verbatim replay (thinking + signatures first, then text/tool_use), as the API requires.
      for (const block of m.anthropicContent) push('assistant', block);
    } else {
      if (m.content) push('assistant', { type: 'text', text: m.content });
      for (const c of m.toolCalls ?? []) {
        let input: unknown = {};
        try {
          input = JSON.parse(c.arguments || '{}');
        } catch {
          input = {};
        }
        push('assistant', { type: 'tool_use', id: c.id, name: c.name, input });
      }
    }
  }
  return { system, messages: out };
}

export function createAnthropicChatProvider(model: string, deps: { fetch?: ChatFetch; env?: Record<string, string | undefined> } = {}): ChatProvider {
  const env = deps.env ?? process.env;
  const doFetch = deps.fetch ?? (globalThis.fetch as unknown as ChatFetch);
  return {
    name: 'anthropic',
    model,
    available: () => Boolean(env.ANTHROPIC_API_KEY),
    async *stream(req: ChatRequest): AsyncIterable<ChatStreamEvent> {
      const key = env.ANTHROPIC_API_KEY;
      if (!key) {
        yield { type: 'error', code: 'no_key' };
        return;
      }
      const t = withTimeout(req);
      try {
        if (t.signal.aborted) {
          yield { type: 'error', code: t.callerAborted() ? 'aborted' : 'timeout' };
          return;
        }
        const { system, messages } = toAnthropic(req.messages);
        const res = await doFetch(URLS.anthropic, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model,
            stream: true,
            max_tokens: req.maxOutputTokens,
            ...(system ? { system } : {}),
            messages,
            ...(req.tools.length ? { tools: req.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })),
                  // platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools; works with thinking:
                  // platform.claude.com/docs/en/build-with-claude/thinking/reference/tool-use
                  ...(req.toolChoice ? { tool_choice: { type: 'none' } } : {}) } : {})
          }),
          signal: t.signal
        });
        if (!res.ok || !res.body) {
          yield await refusedCall(res);
          return;
        }
        // Every content block in arrival order, so the assistant turn can be
        // replayed unchanged (thinking blocks keep their signatures).
        const blocks = new Map<number, Record<string, unknown>>();
        const toolJson = new Map<number, string>();
        let promptTokens = 0;
        let completionTokens = 0;
        let sawUsage = false;
        let stop: string | null = null;
        for await (const data of readSseData(res.body, t.signal)) {
          let ev: {
            type?: string;
            index?: number;
            message?: { usage?: { input_tokens?: number; output_tokens?: number } };
            content_block?: Record<string, unknown> & { type?: string };
            delta?: { type?: string; text?: string; thinking?: string; signature?: string; partial_json?: string; stop_reason?: string };
            usage?: { output_tokens?: number };
          };
          try {
            ev = JSON.parse(data);
          } catch {
            yield { type: 'error', code: 'bad_response' };
            return;
          }
          const idx = ev.index ?? 0;
          if (ev.type === 'message_start' && ev.message?.usage) {
            sawUsage = true;
            promptTokens = ev.message.usage.input_tokens ?? 0;
            completionTokens = ev.message.usage.output_tokens ?? 0;
          } else if (ev.type === 'content_block_start' && ev.content_block) {
            // redacted_thinking arrives whole here; thinking/text/tool_use fill in via deltas.
            blocks.set(idx, { ...ev.content_block });
            if (ev.content_block.type === 'tool_use') toolJson.set(idx, '');
          } else if (ev.type === 'content_block_delta') {
            const b = blocks.get(idx);
            const d = ev.delta;
            if (!b || !d) continue;
            if (d.type === 'text_delta' && d.text) {
              b.text = String(b.text ?? '') + d.text;
              yield { type: 'text', delta: d.text };
            } else if (d.type === 'thinking_delta') {
              b.thinking = String(b.thinking ?? '') + (d.thinking ?? ''); // never yielded: not shown
            } else if (d.type === 'signature_delta') {
              b.signature = String(b.signature ?? '') + (d.signature ?? '');
            } else if (d.type === 'input_json_delta') {
              toolJson.set(idx, (toolJson.get(idx) ?? '') + (d.partial_json ?? ''));
            }
          } else if (ev.type === 'message_delta') {
            if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
            if (ev.usage?.output_tokens !== undefined) {
              sawUsage = true;
              completionTokens = ev.usage.output_tokens;
            }
          } else if (ev.type === 'error') {
            yield { type: 'error', code: 'provider_error' };
            return;
          }
        }
        if (t.signal.aborted) {
          yield { type: 'error', code: t.callerAborted() ? 'aborted' : 'timeout' };
          return;
        }
        const usage = sawUsage ? { promptTokens, completionTokens } : null;
        if (stop === 'refusal') {
          yield { type: 'error', code: 'model_refusal' };
          return;
        }
        // Output/context limit (possibly mid tool call): 'length', and the tool calls are NOT emitted.
        if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') {
          yield { type: 'done', usage, stopReason: 'length' };
          return;
        }
        // No stop reason (cut off), pause_turn, schema_enforcement_failed, anything unknown: incomplete.
        if (stop !== 'end_turn' && stop !== 'stop_sequence' && stop !== 'tool_use') {
          yield { type: 'error', code: 'bad_response' };
          return;
        }
        const ordered = [...blocks.entries()].sort((a, b) => a[0] - b[0]);
        const calls: ChatToolCall[] = [];
        for (const [i, b] of ordered) {
          if (b.type !== 'tool_use') continue;
          const raw = toolJson.get(i) || '{}';
          try {
            b.input = JSON.parse(raw);
          } catch {
            yield { type: 'error', code: 'bad_response' };
            return;
          }
          calls.push({ id: String(b.id ?? ''), name: String(b.name ?? ''), arguments: raw });
        }
        const isToolTurn = stop === 'tool_use' && calls.length > 0;
        if (isToolTurn) for (const call of calls) yield { type: 'tool_call', call };
        yield {
          type: 'done',
          usage,
          stopReason: isToolTurn ? 'tool_calls' : 'end',
          ...(isToolTurn ? { anthropicContent: ordered.map(([, b]) => b) } : {})
        };
      } catch {
        yield t.signal.aborted ? { type: 'error', code: t.callerAborted() ? 'aborted' : 'timeout' } : { type: 'error', code: 'provider_error', detail: 'connection failed' };
      } finally {
        t.clear();
      }
    }
  };
}
