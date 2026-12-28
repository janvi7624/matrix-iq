import { expect, it } from 'vitest';
import { detectLanguage } from '../../lib/chat/user/language';
import { CHATS } from '../../scripts/chat-eval/questions';

// null = the AI decides, so only a WRONG language is a fault here.
it('language detection is never wrong on the AI test questions', () => {
  const wrong = CHATS.flat().filter((q) => ![q.lang, null].includes(detectLanguage(q.q)));
  expect(wrong.map((q) => `${q.q}: ${detectLanguage(q.q)}`)).toEqual([]);
});
