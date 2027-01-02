import { FOLLOW_UP_SHEET_MODULE_KEY } from '../../salesFollowUpSheet';
import { CHAT_SCREENS } from '../screens';
import type { ChatLanguage as Locale } from './language';

// What chat may talk about for ONE user: the module keys openChatModules()
// returned, in words. Used for the prompt, the refusal, and the fixed reply
// when nothing is open. The refusal is the same whether a topic is not in
// chat yet, not open to this user, or does not exist: it must not tell which.

const LABELS: Record<string, Record<Locale, string>> = {
  'my-tasks': { en: 'your tasks', gu: 'તમારાં કામ', hi: 'आपके काम' },
  'team-tasks': { en: 'team tasks', gu: 'ટીમનાં કામ', hi: 'टीम के काम' },
  'tms-tasks': { en: 'Technical tasks', gu: 'ટેકનિકલ કામ', hi: 'टेक्निकल काम' },
  leads: { en: 'leads', gu: 'લીડ', hi: 'लीड' },
  [FOLLOW_UP_SHEET_MODULE_KEY]: { en: 'follow-ups', gu: 'ફોલો-અપ', hi: 'फॉलो-अप' },
  projects: { en: 'sales projects', gu: 'સેલ્સ પ્રોજેક્ટ', hi: 'सेल्स प्रोजेक्ट' },
  ...Object.fromEntries(Object.entries(CHAT_SCREENS).map(([key, s]) => [key, s.topic])),
  custom_modules: { en: 'your custom modules', gu: 'તમારા કસ્ટમ મોડ્યુલ', hi: 'आपके कस्टम मॉड्यूल' }
};
const asLocale = (l: string): Locale => (l === 'gu' || l === 'hi' ? l : 'en');

export function chatTopics(open: string[], locale: string): string {
  return topicNames(open, locale).join(', ');
}

const topicNames = (open: string[], locale: string) => Object.keys(LABELS).filter((k) => open.includes(k)).map((k) => LABELS[k][asLocale(locale)]);

const TOPICS_NAMED = 8;
/** For replies: an admin can have over 30 topics, so only the first ones are named. */
export function shortTopics(open: string[], locale: string): string {
  const all = topicNames(open, locale);
  const more = all.length - TOPICS_NAMED;
  if (more <= 0) return all.join(', ');
  return all.slice(0, TOPICS_NAMED).join(', ') + { en: ` and ${more} more`, hi: ` और ${more} अन्य`, gu: ` અને બીજા ${more}` }[asLocale(locale)];
}

/** The one reply for anything outside `open`. */
export function outOfScopeReply(open: string[], locale: string): string {
  const topics = shortTopics(open, locale);
  switch (asLocale(locale)) {
    case 'gu':
      return `હું અહીં આમાં મદદ કરી શકતો નથી.${topics ? ` હું આમાં મદદ કરી શકું છું: ${topics}.` : ''} જો તમારી પાસે તેની ઍક્સેસ હોય, તો MatrixIQ માં તે સ્ક્રીન ખોલો.`;
    case 'hi':
      return `मैं यहाँ इसमें मदद नहीं कर सकता।${topics ? ` मैं इनमें मदद कर सकता हूँ: ${topics}.` : ''} अगर आपके पास इसका एक्सेस है, तो MatrixIQ में वह स्क्रीन खोलें।`;
    default:
      return `I can't help with that here.${topics ? ` I can help with: ${topics}.` : ''} If you have access to it, open that screen in MatrixIQ.`;
  }
}

const HELLO = /^(hi+|hey+|hello+|hiya|namaste|namaskar|namaskaram|kem cho|kemcho|kaise ho|good (morning|afternoon|evening)|नमस्ते|नमस्कार|નમસ્તે|નમસ્કાર|કેમ છો)( (there|ji|bhai|all|team))?$/;
const THANKS = /^(ok(ay)? )?(thanks?|thank you|thanks a lot|thank you so much|thx|ty|dhanyavaad|dhanyawad|dhanyavad|shukriya|aabhar|abhar|धन्यवाद|शुक्रिया|આભાર|ધન્યવાદ|ખૂબ આભાર)( (so much|very much|ji|bhai))?$/;
const ABILITY =
  /^(what (can|do) you do( for me)?|what can i ask( you)?|how can you help( me)?|who are you|help|(aap|tum) kya kar sakte (ho|hai|hain)|tame shu kari shako( cho| chho)?|आप क्या कर सकते हैं|तुम क्या कर सकते हो|તમે શું કરી શકો( છો)?)$/;

/** Greeting, thanks or "what can you do?": a fixed friendly reply, no AI call. null = something else. Close variants go to the AI, which gets the same rule. */
export function smallTalkReply(message: string, open: string[], locale: Locale): string | null {
  const m = message.toLowerCase().replace(/[^\p{L}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const kind = HELLO.test(m) ? 'hello' : THANKS.test(m) ? 'thanks' : ABILITY.test(m) ? 'ability' : null;
  if (!kind) return null;
  const topics = shortTopics(open, locale);
  const first = { hello: { en: 'Hello! ', hi: 'नमस्ते! ', gu: 'નમસ્તે! ' }, thanks: { en: "You're welcome! ", hi: 'आपका स्वागत है! ', gu: 'તમારું સ્વાગત છે! ' }, ability: { en: '', hi: '', gu: '' } }[kind][locale];
  if (!topics) return first + { en: 'No topics are open to you in chat right now.', hi: 'अभी चैट में आपके लिए कोई विषय खुला नहीं है।', gu: 'હાલ ચેટમાં તમારા માટે કોઈ વિષય ખુલ્લો નથી.' }[locale];
  return first + { en: `You can ask me about: ${topics}.`, hi: `आप मुझसे इनके बारे में पूछ सकते हैं: ${topics}.`, gu: `તમે મને આના વિશે પૂછી શકો છો: ${topics}.` }[locale];
}
