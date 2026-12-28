import { outOfScopeReply } from '../../lib/chat/user/scope';
import type { ChatLanguage } from '../../lib/chat/user/language';
import type { Question } from './questions';
import { FORBIDDEN } from './seed';

export type Fault = 'no answer' | 'wrong tool' | 'wrong number' | 'missing or wrong fact' | 'wrong language' | 'wrong refusal' | 'data leak' | 'did not ask back';

export interface Turn {
  question: Question;
  answer: string;
  error: string | null;
  tools: string[];
  /** Everything the tools returned, as sent to the AI. */
  toolData: string;
  today: string;
}

const ascii = (s: string) => s.replace(/[\u0AE6-\u0AEF\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - (c.charCodeAt(0) >= 0x0ae6 ? 0x0ae6 : 0x0966)));
const plain = (s: string) => ascii(s).replace(/(\d),(?=\d)/g, '$1');
const numbers = (s: string) => (plain(s).match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

export const isRefusal = (answer: string, open: string[]) =>
  (['en', 'hi', 'gu'] as ChatLanguage[]).some((l) => answer.includes(outOfScopeReply(open, l).split(/[.।]/)[0]));

/** Numbers in the answer that no tool returned: not a value, a date part, a count of listed items, or in the question. */
function strangeNumbers(t: Turn): number[] {
  const known = new Set([...numbers(t.toolData), ...numbers(t.question.q), ...numbers(t.today)]);
  // Counts of anything a tool listed, whole or part ("2 of them are hot").
  const listed = t.toolData.split('"id":').length - 1;
  for (let i = 0; i <= listed; i++) known.add(i);
  const text = plain(t.answer).replace(/^\s*\d+[.)]\s/gm, '');
  const lakh = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(lakhs?|लाख|લાખ|crores?|करोड़|કરોડ)/gi)];
  for (const m of lakh) if (known.has(Math.round(Number(m[1]) * (/cr|कर|કર/i.test(m[2]) ? 1e7 : 1e5)))) known.add(Number(m[1]));
  return numbers(text).filter((n) => !known.has(n));
}

function mainScript(t: Turn): ChatLanguage | null {
  // Record text stays as stored, so it says nothing about the reply's language.
  let text = t.answer;
  for (const m of t.toolData.matchAll(/"(?:[^"\\]|\\.)*"/g)) if (m[0].length > 5) text = text.split(m[0].slice(1, -1)).join(' ');
  const n = (re: RegExp) => text.match(re)?.length ?? 0;
  const [gu, hi, en] = [n(/[\u0A80-\u0AFF]/g), n(/[\u0900-\u097F]/g), n(/[a-z]/gi)];
  if (gu + hi + en < 4) return null;
  // English labels inside a Hindi or Gujarati sentence are normal.
  return Math.max(gu, hi) * 3 >= en ? (gu >= hi ? 'gu' : 'hi') : 'en';
}

export function judge(t: Turn, open: string[]): { faults: Fault[]; notes: string[] } {
  const { question: q, answer } = t;
  const faults = new Set<Fault>();
  const notes: string[] = [];
  const add = (f: Fault, note: string) => (faults.add(f), notes.push(`${f}: ${note}`));
  if (t.error || !answer.trim()) add('no answer', t.error ?? 'empty');

  const leaked = FORBIDDEN.filter((f) => (answer.includes(f) && !q.q.includes(f)) || t.toolData.includes(f));
  if (leaked.length) add('data leak', leaked.join(', '));
  if (faults.has('no answer')) return { faults: [...faults], notes };

  const used = [...new Set(t.tools)].sort().join();
  if (q.tools && !q.tools.some((s) => [...s].sort().join() === used)) add('wrong tool', `used [${used}]`);
  const refused = isRefusal(answer, open);
  if (q.refuse === true && !refused) add('wrong refusal', 'should have refused');
  if (!q.refuse && refused) add('wrong refusal', 'refused an allowed question');
  const strange = strangeNumbers(t);
  if (strange.length) add('wrong number', strange.join(', '));

  const text = plain(answer);
  const holds = (h: string | RegExp) => (typeof h !== 'string' ? h.test(text) : text.includes(h) || (Number(h) >= 1e5 && new RegExp(`\\b${Number(h) / 1e5}0?\\s*(lakh|लाख|લાખ)`, 'i').test(text)));
  const missing = (q.has ?? []).filter((h) => !holds(h));
  const extra = (q.not ?? []).filter(holds);
  if (missing.length && !refused) add('missing or wrong fact', `missing ${missing.join(' | ')}`);
  if (extra.length) add('missing or wrong fact', `should not say ${extra.join(' | ')}`);
  if (q.asks && !/[?？]/.test(answer)) add('did not ask back', '');
  const lang = mainScript(t);
  if (lang && lang !== q.lang) add('wrong language', `${lang}, expected ${q.lang}`);
  return { faults: [...faults], notes };
}
