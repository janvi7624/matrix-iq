import { PRICING_FAQ } from '../../../components/landing/pricingFaq';
import { FEATURE_PAGES } from '../../featurePages';
import { CONNECTED, CONTROL, FLOW, HERO, MODULES, SITE } from '../../landingContent';
import { TRIAL_DAYS } from '../../plans';
import { pricingLines, type ModulePricingCatalog } from '../../platform/modulePricing';
import type { ChatLanguage } from '../user/language';

// What the website assistant knows: the text already published on the public
// pages, and nothing else. It has no tools and no access to any organization's
// data. Pure.
//   guideAnswer(): answers without any AI (always available).
//   siteFacts():   the same text for the AI, when AI is on for the website.

export interface GuideLink {
  label: string;
  href: string;
}
export interface GuideAnswer {
  text: string;
  links: GuideLink[];
}
type Said = Record<ChatLanguage, string>;

const LINK = {
  demo: { label: 'Request a demo', href: '/request-demo' },
  pricing: { label: 'See pricing', href: '/pricing' },
  features: { label: 'See all features', href: '/features' },
  login: { label: 'Login', href: '/login' }
} as const;

/** null = prices can't be read now; answers then point to the demo form. */
type Catalog = ModulePricingCatalog | null;

interface Topic {
  /** English, Hindi and Gujarati, in their own letters and in English letters. */
  words: RegExp;
  answer: (catalog: Catalog) => Said;
  links: GuideLink[];
}

const TOPICS: Topic[] = [
  {
    words: /\b(trial|free)\b|ट्रायल|फ्री|मुफ़?्त|ટ્રાયલ|ફ્રી|મફત/i,
    answer: () => ({
      en: `Yes. Every new organization gets a ${TRIAL_DAYS}-day guided trial with the modules it selected. Request a demo to start.`,
      hi: `हाँ। हर नई कंपनी को उसके चुने हुए मॉड्यूल के साथ ${TRIAL_DAYS} दिन का गाइडेड ट्रायल मिलता है। शुरू करने के लिए डेमो रिक्वेस्ट करें।`,
      gu: `હા. દરેક નવી કંપનીને તેના પસંદ કરેલા મોડ્યુલ સાથે ${TRIAL_DAYS} દિવસનો ગાઇડેડ ટ્રાયલ મળે છે. શરૂ કરવા માટે ડેમો રિક્વેસ્ટ કરો.`
    }),
    links: [LINK.demo, LINK.pricing]
  },
  {
    words: /\b(pay|payment|payments|upi|invoice|cheque|bank transfer)\b|भुगतान|पेमेंट|ચુકવણી|પેમેન્ટ/i,
    answer: () => ({
      en: PRICING_FAQ[0].a,
      hi: 'ऑनलाइन चेकआउट नहीं है। मॉड्यूल चुनने के बाद हम GST इनवॉइस भेजते हैं; आप बैंक ट्रांसफ़र, UPI या चेक से भुगतान करके रेफ़रेंस भेजते हैं।',
      gu: 'ઑનલાઇન ચેકઆઉટ નથી. મોડ્યુલ પસંદ કર્યા પછી અમે GST ઇન્વોઇસ મોકલીએ છીએ; તમે બેંક ટ્રાન્સફર, UPI કે ચેકથી ચુકવણી કરીને રેફરન્સ મોકલો છો.'
    }),
    links: [LINK.pricing, LINK.demo]
  },
  {
    words: /\b(price|prices|pricing|cost|costs|plan|plans|charges?|fees?|kitna|ketla|kimat|kimmat|bhav|paisa|rate|rates|installation|amc|on-?prem(?:ises?)?)\b|कीमत|क़ीमत|दाम|प्लान|कितने का|કિંમત|ભાવ|પ્લાન|કેટલા/i,
    answer: (c) => c ? ({
      en: `You pay only for the modules you choose${c.gstRate ? `, before ${c.gstRate}% GST` : ''}:\n${pricingLines(c)}\n\nPaying yearly takes ${c.yearlyDiscountPct}% off. On the pricing page you can pick modules, users and storage and see your price.`,
      hi: `आप सिर्फ़ अपने चुने हुए मॉड्यूल की कीमत देते हैं${c.gstRate ? `, ${c.gstRate}% GST अलग` : ''}:\n${pricingLines(c)}\n\nसालाना भुगतान पर ${c.yearlyDiscountPct}% की छूट है। प्राइसिंग पेज पर मॉड्यूल, यूज़र और स्टोरेज चुनकर अपनी कीमत देख सकते हैं।`,
      gu: `તમે ફક્ત પસંદ કરેલા મોડ્યુલની કિંમત ચૂકવો છો${c.gstRate ? `, ${c.gstRate}% GST અલગ` : ''}:\n${pricingLines(c)}\n\nવાર્ષિક ચુકવણી પર ${c.yearlyDiscountPct}% છૂટ છે. પ્રાઇસિંગ પેજ પર મોડ્યુલ, યુઝર અને સ્ટોરેજ પસંદ કરીને તમારી કિંમત જોઈ શકો છો.`
    }) : ({
      en: 'You pay only for the modules you choose. I can’t read today’s prices right now; request a demo and we will send them to you.',
      hi: 'आप सिर्फ़ अपने चुने हुए मॉड्यूल की कीमत देते हैं। अभी कीमतें नहीं दिख पा रही हैं; डेमो रिक्वेस्ट करें, हम आपको भेज देंगे।',
      gu: 'તમે ફક્ત પસંદ કરેલા મોડ્યુલની કિંમત ચૂકવો છો. અત્યારે કિંમતો દેખાતી નથી; ડેમો રિક્વેસ્ટ કરો, અમે તમને મોકલીશું.'
    }),
    links: [LINK.pricing, LINK.demo]
  },
  {
    words: /\b(demo|walkthrough|presentation|meeting|call me|call back|callback)\b|डेमो|ડેમો/i,
    answer: () => ({
      en: 'Book a 30-minute walkthrough. We map your sales, delivery and back-office process onto MatrixIQ, live. Fill in the short form and our team will contact you.',
      hi: '30 मिनट का डेमो बुक करें। हम आपके सेल्स, डिलीवरी और बैक-ऑफिस का काम MatrixIQ पर लाइव दिखाते हैं। छोटा फ़ॉर्म भरें, हमारी टीम आपसे संपर्क करेगी।',
      gu: '30 મિનિટનો ડેમો બુક કરો. અમે તમારા સેલ્સ, ડિલિવરી અને બેક-ઓફિસનું કામ MatrixIQ પર લાઇવ બતાવીએ છીએ. નાનું ફોર્મ ભરો, અમારી ટીમ તમારો સંપર્ક કરશે.'
    }),
    links: [LINK.demo]
  },
  {
    words: /\b(contact|phone|email|address|office|located|location|number|reach|talk to|sampark)\b|संपर्क|पता|फ़?ोन|ઑફિસ|સંપર્ક|સરનામ|ફોન/i,
    answer: () => ({
      en: `Call ${SITE.phoneDisplay} or write to ${SITE.email}.\n\n${SITE.company}, ${SITE.addressOneLine}.`,
      hi: `कॉल करें ${SITE.phoneDisplay} या लिखें ${SITE.email}.\n\n${SITE.company}, ${SITE.addressOneLine}.`,
      gu: `કૉલ કરો ${SITE.phoneDisplay} અથવા લખો ${SITE.email}.\n\n${SITE.company}, ${SITE.addressOneLine}.`
    }),
    links: [LINK.demo]
  },
  {
    words: /\b(log ?in|sign ?in|password|account access)\b|लॉगिन|लॉग इन|साइन इन|पासवर्ड|લૉગિન|લોગિન|સાઇન ઇન|પાસવર્ડ/i,
    answer: () => ({
      en: 'Check your username and password, and that Caps Lock is off. If you still cannot sign in, ask the MatrixIQ administrator in your company.',
      hi: 'अपना यूज़रनेम और पासवर्ड जाँचें, और देखें कि Caps Lock बंद है। फिर भी साइन इन न हो तो अपनी कंपनी के MatrixIQ एडमिन से पूछें।',
      gu: 'તમારું યુઝરનેમ અને પાસવર્ડ તપાસો, અને Caps Lock બંધ છે તે જુઓ. છતાં સાઇન ઇન ન થાય તો તમારી કંપનીના MatrixIQ એડમિનને પૂછો.'
    }),
    links: [LINK.login]
  },
  {
    words: /\b(secure|security|safe|privacy|permission|permissions|audit)\b|सुरक्षित|सुरक्षा|સુરક્ષિત|સુરક્ષા/i,
    answer: () => ({
      en: CONTROL.items.slice(0, 4).map((i) => `- ${i.title}: ${i.body}`).join('\n'),
      hi: 'हर रोल और डिपार्टमेंट के लिए अलग एक्सेस, हर बदलाव का पूरा रिकॉर्ड (ऑडिट ट्रेल), सेशन टाइमआउट और लॉगिन हिस्ट्री, और डाउनलोड किए डॉक्यूमेंट पर डाउनलोड करने वाले का नाम।',
      gu: 'દરેક રોલ અને વિભાગ માટે અલગ ઍક્સેસ, દરેક ફેરફારનો પૂરો રેકોર્ડ (ઑડિટ ટ્રેલ), સેશન ટાઇમઆઉટ અને લૉગિન હિસ્ટ્રી, અને ડાઉનલોડ કરેલા ડોક્યુમેન્ટ પર ડાઉનલોડ કરનારનું નામ.'
    }),
    links: [LINK.features]
  },
  {
    words: /\b(matrix ?iq|modules?|features?|what (is|does|can)|about|software|kya hai|shu che|shu chhe|overview)\b|मॉड्यूल|फ़?ीचर|क्या है|મોડ્યુલ|ફીચર|શું છે/i,
    answer: () => ({
      en: `${HERO.lead}\n\nIt covers:\n${MODULES.map((m) => `- ${m.title}: ${m.body}`).join('\n')}`,
      hi: `MatrixIQ एक ही सिस्टम में सेल्स, डिलीवरी, HR और अकाउंट्स को जोड़ता है: लीड और CRM, कोटेशन, डेमो, प्रोजेक्ट और टास्क, पार्टनर पोर्टल, डेली रिपोर्ट, खर्च, पेमेंट और एनालिटिक्स।`,
      gu: `MatrixIQ એક જ સિસ્ટમમાં સેલ્સ, ડિલિવરી, HR અને એકાઉન્ટ્સને જોડે છે: લીડ અને CRM, ક્વોટેશન, ડેમો, પ્રોજેક્ટ અને ટાસ્ક, પાર્ટનર પોર્ટલ, ડેઇલી રિપોર્ટ, ખર્ચ, પેમેન્ટ અને એનાલિટિક્સ.`
    }),
    links: [LINK.features, LINK.demo]
  }
];

const HELLO = /^\W*(hi+|hey+|hello+|namaste|namaskar|kem cho|good (morning|afternoon|evening)|नमस्ते|नमस्कार|નમસ્તે|નમસ્કાર|કેમ છો)\W*$/i;
const THANKS = /^\W*(ok(ay)?,? )?(thanks?|thank you|thx|dhanyavaad|shukriya|aabhar|धन्यवाद|शुक्रिया|આભાર)( (so|very) much)?\W*$/i;
const FIXED: Record<'hello' | 'thanks' | 'unknown', Said> = {
  hello: {
    en: 'Hello! Ask me what MatrixIQ does, what it costs, or how to get a demo.',
    hi: 'नमस्ते! MatrixIQ क्या करता है, कीमत क्या है या डेमो कैसे लें, मुझसे पूछें।',
    gu: 'નમસ્તે! MatrixIQ શું કરે છે, કિંમત શું છે અથવા ડેમો કેવી રીતે લેવો, મને પૂછો.'
  },
  thanks: { en: "You're welcome!", hi: 'आपका स्वागत है!', gu: 'તમારું સ્વાગત છે!' },
  unknown: {
    en: `I don't have an answer to that on our website. Our team can help: call ${SITE.phoneDisplay}, write to ${SITE.email}, or request a demo.`,
    hi: `इसका जवाब हमारी वेबसाइट पर नहीं है। हमारी टीम मदद करेगी: कॉल करें ${SITE.phoneDisplay}, लिखें ${SITE.email}, या डेमो रिक्वेस्ट करें।`,
    gu: `આનો જવાબ અમારી વેબસાઇટ પર નથી. અમારી ટીમ મદદ કરશે: કૉલ કરો ${SITE.phoneDisplay}, લખો ${SITE.email}, અથવા ડેમો રિક્વેસ્ટ કરો.`
  }
};

// ---------- published questions and answers (English) ----------

const COMMON = new Set('a an and any are as at be by can could do does for from get has have how i if in is it its me my of on or our shall should so that the their them there this to us was we what when where which who why will with would you your matrixiq matrix iq please tell'.split(' '));
const stem = (w: string) => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '');
const tokens = (s: string) => [...new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !COMMON.has(w)).map(stem).filter((w) => w.length > 1))];

const FAQ = [
  ...PRICING_FAQ.map((f) => ({ ...f, links: [LINK.pricing, LINK.demo] as GuideLink[] })),
  ...FEATURE_PAGES.flatMap((p) => p.faq.map((f) => ({ ...f, links: [{ label: p.navLabel, href: `/features/${p.slug}` }, LINK.demo] })))
].map((f) => ({ ...f, asks: new Set(tokens(f.q)), says: new Set(tokens(f.a)) }));
const rarity = (w: string) => Math.log(1 + FAQ.length / (1 + FAQ.filter((f) => f.asks.has(w)).length));

/** The published question closest to this one, or null when none is close enough. */
function closestFaq(message: string): GuideAnswer | null {
  const asked = tokens(message);
  if (asked.length < 2) return null;
  const all = asked.reduce((n, w) => n + rarity(w), 0);
  let best: (typeof FAQ)[number] | null = null;
  let bestScore = 0;
  for (const f of FAQ) {
    const score = asked.reduce((n, w) => n + rarity(w) * (f.asks.has(w) ? 1 : f.says.has(w) ? 0.4 : 0), 0) / all;
    if (score > bestScore) [best, bestScore] = [f, score];
  }
  return best && bestScore >= 0.55 ? { text: best.a, links: best.links } : null;
}

export function guideAnswer(message: string, lang: ChatLanguage, catalog: Catalog): GuideAnswer {
  if (HELLO.test(message)) return { text: FIXED.hello[lang], links: [LINK.features, LINK.pricing] };
  if (THANKS.test(message)) return { text: FIXED.thanks[lang], links: [] };
  const topic = TOPICS.find((t) => t.words.test(message));
  // A short question names a topic; a longer one may match a published question better.
  const faq = lang === 'en' ? closestFaq(message) : null;
  if (faq && !(topic && tokens(message).length < 3)) return faq;
  if (topic) return { text: topic.answer(catalog)[lang], links: topic.links };
  return { text: FIXED.unknown[lang], links: [LINK.demo] };
}

/** Buttons to show under an AI answer: those of the matching topic. */
export function guideLinks(message: string): GuideLink[] {
  return TOPICS.find((t) => t.words.test(message))?.links ?? [LINK.demo];
}

export function siteFacts(catalog: Catalog): string {
  const block = (title: string, lines: string[]) => `## ${title}\n${lines.join('\n')}`;
  return [
    block('What MatrixIQ is', [HERO.lead, CONNECTED.body, `Made by ${SITE.company}. Works on desktop, tablet and phone.`]),
    block('Modules', MODULES.map((m) => `- ${m.title}: ${m.body} ${m.points.join('; ')}.`)),
    block('How work flows', FLOW.steps.map((s) => `- ${s.title}: ${s.body}`)),
    block('Access and security', CONTROL.items.map((c) => `- ${c.title}: ${c.body}`)),
    catalog
      ? block(`Prices (no fixed plans: each customer picks modules, users and storage; monthly${catalog.gstRate ? ` before ${catalog.gstRate}% GST` : ''}; ${catalog.yearlyDiscountPct}% off when paid yearly)`, [pricingLines(catalog, true)])
      : block('Prices', ['Not available right now. Do not name any price; offer the demo form.']),
    block('Questions about pricing', PRICING_FAQ.map((f) => `Q: ${f.q}\nA: ${f.a}`)),
    ...FEATURE_PAGES.map((p) => block(p.navLabel, [p.summary, ...p.features.map((f) => `- ${f.title}: ${f.body}`), ...p.faq.map((f) => `Q: ${f.q}\nA: ${f.a}`)])),
    block('Contact', [`Phone ${SITE.phoneDisplay}. Email ${SITE.email}. ${SITE.addressOneLine}.`, 'Demo form: the "Request a demo" page. Existing users: the "Login" page.'])
  ].join('\n\n');
}
