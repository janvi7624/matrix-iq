import type { ChatMessage } from '../../ai/chat/types';
import type { ToolItemRef } from './tools/types';

// What earlier turns the model may see. Pure.

export const HISTORY_MAX_MESSAGES = 20;
export const HISTORY_MAX_CHARS = 24_000;

export interface StoredTurn {
  role: 'user' | 'assistant';
  content: string;
  /** Scope fingerprint the answer was produced under; '' = unknown, never replayed. */
  scope: string;
  refs: ToolItemRef[];
}

/**
 * Newest turns that fit both caps, oldest first. An assistant answer is kept
 * only if it was produced under the user's CURRENT scope, checked per message:
 * a permission change keeps older answers out for good, not for one turn.
 * Empty answers (stopped or failed) are skipped, and the result starts with a
 * user turn.
 */
export function buildHistory(turns: StoredTurn[], fingerprint: string, maxMessages = HISTORY_MAX_MESSAGES, maxChars = HISTORY_MAX_CHARS): ChatMessage[] {
  const usable = turns.filter((t) => t.content.trim() && (t.role === 'user' || t.scope === fingerprint));
  const kept: StoredTurn[] = [];
  let chars = 0;
  for (let i = usable.length - 1; i >= 0 && kept.length < maxMessages; i--) {
    if (chars + usable[i].content.length > maxChars) break;
    chars += usable[i].content.length;
    kept.unshift(usable[i]);
  }
  while (kept.length && kept[0].role !== 'user') kept.shift();
  return kept.map((t) => ({ role: t.role, content: t.content }));
}

/** The latest answer's records, in the order the user saw them. None if the scope changed since. */
export function latestReferences(turns: StoredTurn[], fingerprint: string): (ToolItemRef & { position: number })[] {
  const last = turns.filter((t) => t.role === 'assistant').at(-1);
  if (!last || last.scope !== fingerprint) return [];
  // A link to a screen is not a record the user can call "the second one".
  return last.refs.filter((r) => r.type !== 'screen' && r.type !== 'module').map((r, i) => ({ position: i + 1, type: r.type, id: r.id }));
}

export const REFERENCES_PREFIX = 'Records shown in your previous answer, in order (use these ids for "the first one", "the second one"): ';

export function referencesMessage(refs: (ToolItemRef & { position: number })[]): ChatMessage[] {
  return refs.length ? [{ role: 'system', content: REFERENCES_PREFIX + JSON.stringify(refs) }] : [];
}
