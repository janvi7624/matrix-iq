import { guardedChatStream, type ChatCostControl, type GuardedChatOutcome } from '../../ai/chat/guardedChat';
import { toolSpecFromZod, parseToolArgs } from '../../ai/chat/toolSpec';
import { wrapToolResult } from '../../ai/chat/redact';
import type { ApprovalSettings } from '../../ai/providerPolicy';
import type { ChatMessage, ChatProvider, ChatErrorCode } from '../../ai/chat/types';
import type { ChatTool, ToolContext, ToolItemRef } from './tools/types';

// Provider-neutral tool loop for user mode. Hard-coded data class:
// 'internal_chat' — nothing in a request can change it.

export const MAX_TOOL_ROUNDS = 4;
export const MAX_TOOL_CALLS_PER_MESSAGE = 8;

export type LoopEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_status'; name: string; state: 'running' | 'done' | 'failed' }
  | { type: 'error'; code: ChatErrorCode | 'tool_limit' };

export interface LoopResult {
  text: string;
  incomplete: boolean;
  refs: ToolItemRef[];
  toolsUsed: { name: string; count: number; total: number | null }[];
  outcome: GuardedChatOutcome;
  error: ChatErrorCode | 'tool_limit' | null;
}

export async function* runUserLoop(opts: {
  providers: ChatProvider[];
  settings: ApprovalSettings;
  cost: ChatCostControl;
  tools: ChatTool[];
  ctx: ToolContext;
  messages: ChatMessage[];
  maxOutputTokens: number;
  signal: AbortSignal;
  result: LoopResult;
}): AsyncIterable<LoopEvent> {
  const { result } = opts;
  const specs = opts.tools.map((t) => toolSpecFromZod(t.name, t.description, t.schema));
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  const messages = [...opts.messages];
  let callsUsed = 0;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const offerTools = round < MAX_TOOL_ROUNDS;
    let text = '';
    const calls: { id: string; name: string; arguments: string }[] = [];
    let anthropicContent: unknown[] | undefined;
    let stop: 'end' | 'tool_calls' | 'length' | null = null;
    for await (const ev of guardedChatStream(
      'internal_chat',
      opts.providers,
      { messages, tools: offerTools ? specs : [], maxOutputTokens: opts.maxOutputTokens, timeoutMs: 25_000, signal: opts.signal },
      opts.settings,
      opts.cost,
      result.outcome
    )) {
      if (ev.type === 'text') {
        text += ev.delta;
        result.text += ev.delta;
        yield ev;
      } else if (ev.type === 'tool_call') calls.push(ev.call);
      else if (ev.type === 'done') {
        stop = ev.stopReason;
        anthropicContent = ev.anthropicContent;
      } else if (ev.type === 'error') {
        result.error = ev.code;
        result.incomplete = true;
        yield { type: 'error', code: ev.code };
        return;
      }
    }
    if (stop === 'length') result.incomplete = true;
    if (stop !== 'tool_calls' || !calls.length) return;

    messages.push({ role: 'assistant', content: text, toolCalls: calls, anthropicContent });
    for (const call of calls) {
      const tool = byName.get(call.name);
      callsUsed += 1;
      if (!tool || callsUsed > MAX_TOOL_CALLS_PER_MESSAGE) {
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: wrapToolResult({ error: tool ? 'tool call limit reached' : 'unknown tool' }) });
        if (tool) result.incomplete = true;
        continue;
      }
      yield { type: 'tool_status', name: tool.name, state: 'running' };
      const parsed = parseToolArgs(tool.schema, call.arguments);
      if (!parsed.ok) {
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: wrapToolResult({ error: parsed.error }) });
        yield { type: 'tool_status', name: tool.name, state: 'failed' };
        continue;
      }
      try {
        // Permission is re-checked inside every tool run, on every call.
        const out = await tool.run(opts.ctx, parsed.value as never);
        result.refs.push(...out.refs);
        result.toolsUsed.push(out.summary);
        if ((out.data as { incomplete?: boolean }).incomplete) result.incomplete = true;
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: wrapToolResult(out.data) });
        yield { type: 'tool_status', name: tool.name, state: 'done' };
      } catch {
        result.incomplete = true;
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: wrapToolResult({ error: 'could not load; answer is incomplete' }) });
        yield { type: 'tool_status', name: tool.name, state: 'failed' };
      }
    }
  }
}
