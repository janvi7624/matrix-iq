import type { ChatErrorCode, ChatMessage, ChatProvider, ChatRequest, ChatStreamEvent, ChatToolCall } from './types';
import type { AIProviderName } from '../types';
import { readSseData } from './sse';

// Streaming, tool-calling chat adapters. New exports only — the existing
// createGroqProvider/createOpenAIProvider/createAnthropicProvider and
// runJsonCompletion are untouched. Keys are read from the same env vars the
// existing adapters use and never logged. Provider error bodies are never
// read into an event or message: only a fixed ChatErrorCode leaves here.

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

function withTimeout(req: ChatRequest): { signal: AbortSignal; clear: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs);
  req.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  return { signal: ctrl.signal, clear: () => clearTimeout(timer) };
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
              ? { tools: req.tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })) }
              : {})
          }),
          signal: t.signal
        });
        if (!res.ok || !res.body) {
          yield { type: 'error', code: statusCode(res.status) };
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
          yield { type: 'error', code: req.signal?.aborted ? 'aborted' : 'timeout' };
          return;
        }
        for (const call of calls.values()) yield { type: 'tool_call', call };
        yield { type: 'done', usage, stopReason: calls.size ? 'tool_calls' : finish === 'length' ? 'length' : 'end' };
      } catch {
        yield { type: 'error', code: t.signal.aborted ? (req.signal?.aborted ? 'aborted' : 'timeout') : 'provider_error' };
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
    else {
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
            ...(req.tools.length ? { tools: req.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })) } : {})
          }),
          signal: t.signal
        });
        if (!res.ok || !res.body) {
          yield { type: 'error', code: statusCode(res.status) };
          return;
        }
        const blocks = new Map<number, ChatToolCall>();
        let promptTokens = 0;
        let completionTokens = 0;
        let sawUsage = false;
        let stop: string | null = null;
        for await (const data of readSseData(res.body, t.signal)) {
          let ev: {
            type?: string;
            index?: number;
            message?: { usage?: { input_tokens?: number; output_tokens?: number } };
            content_block?: { type?: string; id?: string; name?: string };
            delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string };
            usage?: { output_tokens?: number };
          };
          try {
            ev = JSON.parse(data);
          } catch {
            yield { type: 'error', code: 'bad_response' };
            return;
          }
          if (ev.type === 'message_start' && ev.message?.usage) {
            sawUsage = true;
            promptTokens = ev.message.usage.input_tokens ?? 0;
            completionTokens = ev.message.usage.output_tokens ?? 0;
          } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
            blocks.set(ev.index ?? 0, { id: ev.content_block.id ?? '', name: ev.content_block.name ?? '', arguments: '' });
          } else if (ev.type === 'content_block_delta') {
            if (ev.delta?.type === 'text_delta' && ev.delta.text) yield { type: 'text', delta: ev.delta.text };
            if (ev.delta?.type === 'input_json_delta') {
              const b = blocks.get(ev.index ?? 0);
              if (b) b.arguments += ev.delta.partial_json ?? '';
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
          yield { type: 'error', code: req.signal?.aborted ? 'aborted' : 'timeout' };
          return;
        }
        for (const call of blocks.values()) yield { type: 'tool_call', call };
        yield {
          type: 'done',
          usage: sawUsage ? { promptTokens, completionTokens } : null,
          stopReason: blocks.size ? 'tool_calls' : stop === 'max_tokens' ? 'length' : 'end'
        };
      } catch {
        yield { type: 'error', code: t.signal.aborted ? (req.signal?.aborted ? 'aborted' : 'timeout') : 'provider_error' };
      } finally {
        t.clear();
      }
    }
  };
}
