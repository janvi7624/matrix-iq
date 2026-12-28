import { db } from '../../db';
import { clipAssistantAnswer, USER_MESSAGE_MAX } from '../messageLimits';
import type { ToolItemRef } from './tools/types';
import type { StoredTurn } from './history';

// Owner-only access to user-mode conversations. Every read filters on
// user_id = the ChatViewer's id; there is no admin path to chat text.
// organization_id is added by the tenant scoping hooks (lib/tenant/scoping.ts).

const USER_RETENTION_DAYS = 90;

/** One tools_used entry: a tool that ran, or SCOPE_ENTRY. */
export interface StoredTool {
  name: string;
  fingerprint?: string;
  cutOff?: boolean;
  fixed?: boolean;
}

export async function findOwnedConversation(id: string, userId: string) {
  return db.ChatConversation.findOne({ where: { id, mode: 'user', user_id: userId } as never });
}

export async function createConversation(userId: string, title: string, fingerprint: string, locale: string, promptVersion: string) {
  return db.ChatConversation.create({
    mode: 'user',
    user_id: userId,
    title: title.slice(0, 120),
    locale,
    prompt_version: promptVersion,
    scope_fingerprint: fingerprint,
    expires_at: new Date(Date.now() + USER_RETENTION_DAYS * 86400_000)
  } as never);
}

export async function listOwnedConversations(userId: string, limit = 30) {
  const rows = await db.ChatConversation.findAll({
    where: { mode: 'user', user_id: userId } as never,
    attributes: ['id', 'title', 'last_message_at', 'created_at'],
    order: [['last_message_at', 'DESC']],
    limit
  });
  return rows.map((r) => r.get({ plain: true }));
}

export async function deleteOwnedConversation(id: string, userId: string): Promise<boolean> {
  const n = await db.ChatConversation.destroy({ where: { id, mode: 'user', user_id: userId } as never });
  return n > 0;
}

export async function listMessages(conversationId: string, limit = 40) {
  const rows = await db.ChatMessage.findAll({
    where: { conversation_id: conversationId } as never,
    attributes: ['id', 'role', 'content', 'incomplete', 'tool_refs', 'tools_used', 'created_at'],
    order: [['created_at', 'DESC']],
    limit
  });
  return rows.map((r) => r.get({ plain: true }) as { id: string; role: 'user' | 'assistant'; content: string; incomplete: boolean; tool_refs: ToolItemRef[]; tools_used: StoredTool[]; created_at: Date }).reverse();
}

/**
 * Each answer carries the scope it was produced under, as one extra tools_used
 * entry (a hash, no data), so buildHistory can judge every answer on its own.
 * The entry also says whether the answer was cut off at the maximum length, and
 * whether it was a fixed reply (small talk, refusal) that no AI wrote.
 */
export const SCOPE_ENTRY = '_scope';

export function toStoredTurns(messages: Awaited<ReturnType<typeof listMessages>>): StoredTurn[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content,
    refs: m.tool_refs ?? [],
    scope: (m.tools_used ?? []).find((t) => t.name === SCOPE_ENTRY)?.fingerprint ?? ''
  }));
}

export async function saveUserMessage(conversationId: string, content: string) {
  if (content.length > USER_MESSAGE_MAX) throw new Error('user message too long');
  return db.ChatMessage.create({ conversation_id: conversationId, role: 'user', content } as never);
}

export async function saveAssistantMessage(
  conversationId: string,
  text: string,
  opts: { incomplete: boolean; cutOff: boolean; fixed: boolean; refs: ToolItemRef[]; toolsUsed: unknown[]; aiRunId: string | null; fingerprint: string }
) {
  const clipped = clipAssistantAnswer(text);
  return db.ChatMessage.create({
    conversation_id: conversationId,
    role: 'assistant',
    content: clipped.content,
    incomplete: opts.incomplete || clipped.clipped,
    tool_refs: opts.refs.map((r) => ({ type: r.type, id: r.id })),
    tools_used: [...opts.toolsUsed, { name: SCOPE_ENTRY, fingerprint: opts.fingerprint, ...(opts.cutOff && { cutOff: true }), ...(opts.fixed && { fixed: true }) }],
    ai_run_id: opts.aiRunId
  } as never);
}

export async function updateFingerprint(conversationId: string, fingerprint: string) {
  await db.ChatConversation.update({ scope_fingerprint: fingerprint } as never, { where: { id: conversationId } as never });
}
