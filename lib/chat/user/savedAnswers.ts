import type { ChatSettings } from '../../ai/chatSettings';
import { SCOPE_ENTRY, type StoredTool } from './conversationStore';
import { USER_TOOLS } from './tools';
import type { ChatTool } from './tools/types';

/** Tools switched on for chat AND open to this user. `open` = openChatModules(). Each tool still checks access when it runs. */
export function offeredTools(enabled: ChatSettings['modules'], open: string[]): ChatTool[] {
  return USER_TOOLS.filter((t) => enabled[t.module] && t.opensWith.some((k) => open.includes(k)));
}

type Saved = { role: 'user' | 'assistant'; tools_used: StoredTool[] };

/**
 * For each message, oldest first: must it be hidden now? An answer is hidden
 * when a tool it used is no longer offered to this user (or no longer exists).
 * An AI answer that used no tool may repeat an earlier one ("summarise that"),
 * so it counts as using that answer's tools. Fixed replies hold no data.
 */
export function hiddenAnswers(messages: Saved[], offered: ChatTool[], olderLeftOut = false): boolean[] {
  const names = new Set(offered.map((t) => t.name));
  // With older messages left out, what the first answers repeat is unknown: hide those.
  let basis: string[] = olderLeftOut ? ['unknown'] : [];
  return messages.map((m) => {
    const used = m.tools_used ?? [];
    if (m.role === 'user' || used.some((t) => t.name === SCOPE_ENTRY && t.fixed)) return false;
    const own = used.filter((t) => t.name !== SCOPE_ENTRY).map((t) => t.name);
    if (own.length) basis = own;
    return basis.some((n) => !names.has(n));
  });
}
