import { FOLLOW_UP_SHEET_MODULE_KEY } from '../../salesFollowUpSheet';

// What chat may talk about for ONE user: the module keys openChatModules()
// returned, in words. Used for the prompt, the refusal, and the fixed reply
// when nothing is open. The refusal is the same whether a topic is not in
// chat yet, not open to this user, or does not exist: it must not tell which.

type Locale = 'en' | 'gu' | 'hi';
const LABELS: Record<string, Record<Locale, string>> = {
  'my-tasks': { en: 'your tasks', gu: 'તમારાં કામ', hi: 'आपके काम' },
  'team-tasks': { en: 'team tasks', gu: 'ટીમનાં કામ', hi: 'टीम के काम' },
  'tms-tasks': { en: 'TMS tasks', gu: 'TMS કામ', hi: 'TMS काम' },
  leads: { en: 'leads', gu: 'લીડ', hi: 'लीड' },
  [FOLLOW_UP_SHEET_MODULE_KEY]: { en: 'follow-ups', gu: 'ફોલો-અપ', hi: 'फॉलो-अप' },
  projects: { en: 'sales projects', gu: 'સેલ્સ પ્રોજેક્ટ', hi: 'सेल्स प्रोजेक्ट' }
};
const asLocale = (l: string): Locale => (l === 'gu' || l === 'hi' ? l : 'en');

export function chatTopics(open: string[], locale: string): string {
  return Object.keys(LABELS).filter((k) => open.includes(k)).map((k) => LABELS[k][asLocale(locale)]).join(', ');
}

/** The one reply for anything outside `open`. */
export function outOfScopeReply(open: string[], locale: string): string {
  const topics = chatTopics(open, locale);
  switch (asLocale(locale)) {
    case 'gu':
      return `હું અહીં આમાં મદદ કરી શકતો નથી.${topics ? ` હું આમાં મદદ કરી શકું છું: ${topics}.` : ''} જો તમારી પાસે તેની ઍક્સેસ હોય, તો MatrixIQ માં તે સ્ક્રીન ખોલો.`;
    case 'hi':
      return `मैं यहाँ इसमें मदद नहीं कर सकता।${topics ? ` मैं इनमें मदद कर सकता हूँ: ${topics}.` : ''} अगर आपके पास इसका एक्सेस है, तो MatrixIQ में वह स्क्रीन खोलें।`;
    default:
      return `I can't help with that here.${topics ? ` I can help with: ${topics}.` : ''} If you have access to it, open that screen in MatrixIQ.`;
  }
}
