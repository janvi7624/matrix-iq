import { guardedChatStream, type ChatCostControl, type GuardedChatOutcome } from '../../ai/chat/guardedChat';
import { toolSpecFromZod, parseToolArgs } from '../../ai/chat/toolSpec';
import { wrapToolResult } from '../../ai/chat/redact';
import type { ApprovalSettings } from '../../ai/providerPolicy';
import type { ChatMessage, ChatProvider, ChatErrorCode } from '../../ai/chat/types';
import { recordKey, type ChatRecord, type ChatTool, type ToolContext } from './tools/types';
import type { Deadline } from './deadline';

// Provider-neutral tool loop for user mode. Hard-coded data class:
// 'internal_chat' — nothing in a request can change it.

export const MAX_TOOL_ROUNDS = 4;
export const MAX_TOOL_CALLS_PER_MESSAGE = 8;

export type LoopEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_status'; name: string; state: 'running' | 'done' | 'failed' }
  | { type: 'records'; records: ChatRecord[] }
  | { type: 'error'; code: ChatErrorCode | 'tool_limit' };

export interface LoopResult {
  text: string;
  incomplete: boolean;
  /** The provider stopped at the maximum answer length. */
  cutOff: boolean;
  /** Every record shown, in order, without repeats. */
  refs: ChatRecord[];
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
  deadline: Deadline;
  /** Sent as the whole answer, without calling a provider: small talk, or no tool open to the user. */
  fixedReply: string | null;
  result: LoopResult;
}): AsyncIterable<LoopEvent> {
  const { result } = opts;
  if (opts.fixedReply !== null) {
    result.text = opts.fixedReply;
    yield { type: 'text', delta: result.text };
    return;
  }
  const specs = opts.tools.map((t) => toolSpecFromZod(t.name, t.description, t.schema));
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  const messages = [...opts.messages];
  let callsUsed = 0;
  const fail = (code: ChatErrorCode | 'tool_limit'): LoopEvent => {
    result.error = code;
    result.incomplete = true;
    return { type: 'error', code };
  };
  // An abort is either our deadline or the browser going away.
  const stopCode = (): ChatErrorCode => (opts.deadline.timedOut() ? 'timeout' : 'aborted');

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    if (opts.deadline.signal.aborted) {
      yield fail(stopCode());
      return;
    }
    // Last round: answer in text. The tools stay in the request because the
    // messages contain tool calls; tool_choice 'none' stops new ones.
    const finalRound = round === MAX_TOOL_ROUNDS;
    let text = '';
    const calls: { id: string; name: string; arguments: string }[] = [];
    let anthropicContent: unknown[] | undefined;
    let stop: 'end' | 'tool_calls' | 'length' | null = null;
    for await (const ev of guardedChatStream(
      'internal_chat',
      opts.providers,
      { messages, tools: specs, ...(finalRound ? { toolChoice: 'none' as const } : {}), maxOutputTokens: opts.maxOutputTokens, timeoutMs: Math.min(25_000, Math.max(1, opts.deadline.remainingMs())), signal: opts.deadline.signal },
      opts.settings,
      opts.cost,
      result.outcome
    )) {
      if (ev.type === 'text') {
        // Text of an earlier round is already on screen: start a new paragraph.
        const startsLater = !text.trim() && !!result.text;
        text += ev.delta;
        const delta = startsLater ? ev.delta.trimStart() : ev.delta;
        if (!delta) continue;
        const shown = startsLater ? `\n\n${delta}` : delta;
        result.text = startsLater ? result.text.trimEnd() + shown : result.text + shown;
        yield { type: 'text', delta: shown };
      } else if (ev.type === 'tool_call') calls.push(ev.call);
      else if (ev.type === 'done') {
        stop = ev.stopReason;
        anthropicContent = ev.anthropicContent;
      } else if (ev.type === 'error') {
        yield fail(ev.code === 'aborted' || opts.deadline.signal.aborted ? stopCode() : ev.code);
        return;
      }
    }
    if (stop === 'length') result.cutOff = result.incomplete = true;
    if (stop !== 'tool_calls' || !calls.length) return;
    if (finalRound) {
      yield fail('tool_limit');
      return;
    }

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
        const out = await opts.deadline.race(tool.run(opts.ctx, parsed.value as never));
        const seen = new Set(result.refs.map(recordKey));
        const fresh = out.refs.filter((r) => !seen.has(recordKey(r)) && seen.add(recordKey(r)));
        result.refs.push(...fresh);
        result.toolsUsed.push(out.summary);
        if ((out.data as { incomplete?: boolean }).incomplete) result.incomplete = true;
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: wrapToolResult(out.data) });
        yield { type: 'tool_status', name: tool.name, state: 'done' };
        if (fresh.length) yield { type: 'records', records: fresh };
      } catch {
        result.incomplete = true;
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: wrapToolResult({ error: 'could not load; answer is incomplete' }) });
        yield { type: 'tool_status', name: tool.name, state: 'failed' };
        if (opts.deadline.signal.aborted) {
          yield fail(stopCode());
          return;
        }
      }
    }
  }
}
