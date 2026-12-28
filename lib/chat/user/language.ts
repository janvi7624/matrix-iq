// Which language did the user write in? Pure.
//
// Gujarati and Devanagari letters settle it. For English letters the message
// is scored on small words that belong to one language only, so record names
// and shared words ("lead", "task", "follow up") decide nothing.

export type ChatLanguage = 'en' | 'hi' | 'gu';

const words = (s: string) => new Set(s.split(/\s+/));

const GU = words(
  `che chhe chu chhu chho cho hata hati hato nathi mara mari maru maro mane mare amara amari amaru tamara tamari tamaru tame tamne
   ane athva pan shu shun su kem kevi kevu ketla ketli ketlu ketlo kaya kayu kyare kyan kona konu koni kone kon
   batavo batav batavjo aapo aapjo apo kaho kahejo jovu jova joie joiye joiase karvanu karvana karvani karvu karo ne
   aaje aje aajna aajnu aavti aavta gaya bija biju bijo biji pehlu pehlo pehli badha badhi badhu nava navi navu navo
   chalu baki maate mate vishe sathe hoy hase thayu thaya thai gujarati`
);
const HI = words(
  `hai hain hoon hun tha thi mera meri mere mujhe mujhko hamara hamari hamare humara aap aapka aapke aapki tum tumhara
   aur ya nahi nahin kya kyu kyun kyon kaise kaisa kitna kitne kitni kaun kaunsa kaunse kaunsi kis kiska kiske kiski kab kahan
   dikhao dikha dikhana dikhaiye batao bata bataiye bataye karna karne karni karo chahiye do dena
   aaj aajka kal parso agla agle dusra dusre dusri doosra doosre doosri pehla pehle pehli sab sabhi saare naya naye nayi
   mein ke ki ka ko se wala wale wali abhi baaki hoga hogi raha rahe rahi hindi`
);
const EN = words(
  `the a an is are was were do does did have has had can could will would should show list give tell find get which what who whom whose
   when where why how many much my mine me our your his her their this that these those of for from with about in on at by to and or
   not any all newest latest first last please thanks thank you i we they it there today tomorrow yesterday week month need want ignore`
);
// Words of more than one list decide nothing on their own.
const SHARED = words('do me to');

/** An everyday word in any of the three languages (English letters): never a name. */
export const isSmallWord = (w: string): boolean => [EN, HI, GU, SHARED].some((list) => list.has(w.toLowerCase()));

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

/** null = unclear: the language button decides. */
export function detectLanguage(message: string): ChatLanguage | null {
  const gu = count(message, /[\u0A80-\u0AFF]/g);
  const hi = count(message, /[\u0900-\u097F]/g);
  if (gu || hi) return gu >= hi ? 'gu' : 'hi';

  const score = { en: 0, hi: 0, gu: 0 };
  for (const w of message.toLowerCase().match(/[a-z']+/g) ?? []) {
    if (SHARED.has(w)) continue;
    if (EN.has(w)) score.en += 1;
    if (HI.has(w)) score.hi += 1;
    if (GU.has(w)) score.gu += 1;
  }
  const indic = Math.max(score.hi, score.gu);
  // A tie with English is a mixed sentence ("show mara leads"): not English.
  if (indic && indic >= score.en) return score.hi === score.gu ? null : score.gu > score.hi ? 'gu' : 'hi';
  return score.en ? 'en' : null;
}
