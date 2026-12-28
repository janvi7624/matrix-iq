import type { ChatMessage } from '../../ai/chat/types';
import { buildHistory, latestReferences, referencesMessage, type StoredTurn } from './history';
import { detectLanguage, type ChatLanguage } from './language';
import { outOfScopeReply, smallTalkReply } from './scope';
import { userSystemPrompt } from './systemPrompt';

/**
 * Everything one reply starts from: the messages for the AI, and the fixed
 * reply when no AI is needed (small talk, or nothing open to the user). Pure.
 * Used by POST /api/chat/user and by the AI test (scripts/chat-eval).
 */
export function assembleReply(o: {
  name: string;
  today: string;
  message: string;
  /** The language button: decides only when the message itself does not. */
  locale: ChatLanguage;
  open: string[];
  turns: StoredTurn[];
  fingerprint: string;
  page: { type: string; id: string } | null;
}): { messages: ChatMessage[]; fixedReply: string | null } {
  const language = detectLanguage(o.message);
  const replyIn = language ?? o.locale;
  return {
    fixedReply: smallTalkReply(o.message, o.open, replyIn) ?? (o.open.length ? null : outOfScopeReply(o.open, replyIn)),
    messages: [
      { role: 'system', content: userSystemPrompt({ name: o.name, today: o.today, language, locale: o.locale, open: o.open }) },
      ...(o.page ? [{ role: 'system' as const, content: `The user is viewing ${o.page.type} ${o.page.id}.` }] : []),
      ...referencesMessage(latestReferences(o.turns, o.fingerprint)),
      ...buildHistory(o.turns, o.fingerprint),
      { role: 'user', content: o.message }
    ]
  };
}
