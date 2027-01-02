import type { ChatProvider, ChatRequest, ChatStreamEvent } from '../../ai/chat/types';
import { isChatScreen } from '../screens';
import { isSmallWord, type ChatLanguage } from './language';
import { outOfScopeReply, shortTopics } from './scope';
import { LOOK_UP } from './tools/lookUp';

// Staff chat without any AI, used when no AI provider is ready. It finds the
// topic, dates, status and names in a question by plain rules, asks for ONE of
// the same tools the AI would get, and writes the result out as a list.
// Nothing leaves this server. The tools check access exactly as they do for an
// AI, so this can show nothing more.

type Said = Record<ChatLanguage, string>;
type Data = Record<string, unknown>;

// ---------- topic ----------

/** Topic key (as in openChatModules) -> how people name it. The longest match wins. */
const TOPIC_WORDS: Record<string, RegExp> = {
  'follow-ups': /(what should i |my |team )?follow[ -]?ups?|call ?backs?|फॉलो[- ]?अप|ફોલો[- ]?અપ/i,
  leads: /leads?|enquir(y|ies)|inquir(y|ies)|लीड्?स?|લીડ/i,
  projects: /(open )?sales (projects?|deals?)|projects?|deals?|(सेल्स )?प्रोजेक्ट|(સેલ્સ )?પ્રોજેક્ટ/i,
  'team-tasks': /team('s)? tasks?|tasks? of (my|the) team|टीम के (कौन से )?(काम|टास्क)|ટીમના? (કયા )?(કામ|ટાસ્ક)/i,
  'tms-tasks': /(tms|technical|टेक्निकल|ટેકનિકલ) (tasks?|टास्क|काम|ટાસ્ક|કામ)/i,
  'my-tasks': /(my )?(pending )?(tasks?|to-?dos?)|काम|टास्क|કામ|ટાસ્ક/i,
  quotations: /quotations?|quotes?|कोटेशन|ક્વોટેશન/i,
  demos: /(demo schedule|demos?|demonstrations?)|डेमो|ડેમો/i,
  site_visits: /site visits?|साइट विज़?िट|સાઇટ વિઝિટ/i,
  clients: /clients?|customers?|क्लाइंट|ग्राहक|ક્લાયન્ટ|ગ્રાહક/i,
  sales_billing: /billings?|bills?|बिलिंग|બિલિંગ/i,
  targets: /(sales )?targets?|achievements?|(सेल्स )?टारगेट|(સેલ્સ )?ટાર્ગેટ/i,
  vendors: /vendor assessments?|vendors?|suppliers?|वेंडर( असेसमेंट)?|વેન્ડર( અસેસમેન્ટ)?/i,
  prospects: /prospects?|acquisition|प्रॉस्पेक्ट|પ્રોસ્પેક્ટ/i,
  interior_designs: /interior( designs?)?|designs?|(इंटीरियर )?डिज़?ाइन|(ઇન્ટિરિયર )?ડિઝાઇન/i,
  products: /products?|प्रोडक्ट|પ્રોડક્ટ/i,
  marketing_requests: /marketing( requests?)?|मार्केटिंग( रिक्वेस्ट)?|માર્કેટિંગ( રિક્વેસ્ટ)?/i,
  materials: /(marketing )?materials?|brochures?|datasheets?|catalogues?|(मार्केटिंग )?मटीरियल|(માર્કેટિંગ )?મટિરિયલ/i,
  po_register: /purchase orders?|po register|\bpos?\b|परचेज़? ऑर्डर|પરચેઝ ઓર્ડર/i,
  delivery_challans: /(delivery )?challans?|\bdcs?\b|(डिलीवरी )?चालान|(ડિલિવરી )?ચલણ/i,
  tms_projects: /(technical|tms) projects?|(टेक्निकल|tms) प्रोजेक्ट|(ટેકનિકલ|tms) પ્રોજેક્ટ/i,
  bom_requests: /\bboms?\b( requests?)?|bom (रिक्वेस्ट|રિક્વેસ્ટ)/i,
  procurement: /procurements?|प्रोक्योरमेंट|પ્રોક્યોરમેન્ટ/i,
  partners: /partners?|dealers?|पार्टनर|પાર્ટનર/i,
  partner_quotes: /partner (quotations?|quotes?)( requests?)?|quotation requests?|पार्टनर कोटेशन( रिक्वेस्ट)?|પાર્ટનર ક્વોટેશન( રિક્વેસ્ટ)?/i,
  support_tickets: /support( tickets?)?|tickets?|complaints?|(सपोर्ट )?टिकट|(સપોર્ટ )?ટિકિટ/i,
  employees: /employees?|staff|कर्मचारी|કર્મચારી/i,
  my_daily_reports: /(my )?(daily|dpr) reports?|\bdpr\b|डेली रिपोर्ट|ડેઇલી રિપોર્ટ/i,
  team_daily_reports: /(team('s)?|who (has|have|did)( not|n't)? filed( (a|the|their|his|her))?) daily reports?|(टीम की|आज किसने) डेली रिपोर्ट|(ટીમના|આજે કોણે) ડેઇલી રિપોર્ટ/i,
  travel: /travels?( requests?| schedules?)?|trips?|ट्रैवल( रिक्वेस्ट)?|ટ્રાવેલ( રિક્વેસ્ટ)?/i,
  reimbursements: /reimbursements?|my (claims?|expenses?)|रीइम्बर्समेंट|રીઇમ્બર્સમેન્ટ/i,
  admin_expenses: /admin expenses?|एडमिन खर्च|એડમિન ખર્ચ/i,
  office_expenses: /office( operations?)? expenses?|ऑफिस खर्च|ઓફિસ ખર્ચ/i,
  assets: /assets?|laptops?|एसेट|એસેટ/i,
  appreciations: /(employee )?appreciations?|awards?|(कर्मचारी )?सराहना|(કર્મચારી )?પ્રશંસા/i,
  festivals: /festivals?|holidays?|त्योहार|તહેવાર/i,
  payments: /payments?|(unpaid|due) (bills?|items?)|पेमेंट|भुगतान|પેમેન્ટ|ચુકવણી/i,
  my_products: /(my|your) products?|(आपके|मेरे) प्रोडक्ट|(તમારા|મારા) પ્રોડક્ટ/i,
  product_managers: /product managers?|प्रोडक्ट मैनेजर|પ્રોડક્ટ મેનેજર/i,
  interior_catalogue: /interior catalogu?es?|इंटीरियर कैटलॉग|ઇન્ટિરિયર કેટલોગ/i,
  sold_projects: /(my|your) sold projects?|sold projects?|(आपके|मेरे) बेचे प्रोजेक्ट|(તમારા|મારા) વેચેલા પ્રોજેક્ટ/i,
  completed_projects: /completed projects?|delivered projects?|पूरे हुए प्रोजेक्ट|પૂર્ણ થયેલા પ્રોજેક્ટ/i,
  hiring_jobs: /hiring: jobs|job openings?|openings?|vacanc(y|ies)|जॉब ओपनिंग|જોબ ઓપનિંગ/i,
  hiring_candidates: /hiring: candidates|candidates?|applicants?|applications?|कैंडिडेट|ઉમેદવાર/i,
  interviews: /hiring: interviews|interviews?|इंटरव्यू|ઇન્ટરવ્યૂ/i,
  hr_expense_report: /(the )?hr expense reports?|expense reports?|HR खर्च रिपोर्ट|HR ખર્ચ રિપોર્ટ/i,
  celebrations: /company celebrations?|celebrations?|albums?|कंपनी सेलिब्रेशन|કંપની સેલિબ્રેશન/i,
  knowledge: /ai knowledge|knowledge( base)?|AI नॉलेज|AI નોલેજ/i,
  customizations: /customi[sz]ation requests?|customi[sz]ations?|कस्टमाइज़ेशन रिक्वेस्ट|કસ્ટમાઇઝેશન રિક્વેસ્ટ/i,
  departments: /departments?|विभाग|વિભાગ/i,
  custom_modules: /(your )?custom modules?|(आपके )?कस्टम मॉड्यूल|(તમારા )?કસ્ટમ મોડ્યુલ/i
};
const LATIN = /[a-z]/i;

/** Latin words match whole words only ("support" is not "PO"). */
function matchOf(re: RegExp, text: string): string {
  let best = '';
  for (const m of text.matchAll(new RegExp(re.source, 'gi'))) {
    const [before, after] = [text[m.index - 1] ?? ' ', text[m.index + m[0].length] ?? ' '];
    if (LATIN.test(m[0][0] ?? '') && /[a-z0-9]/i.test(before)) continue;
    if (LATIN.test(m[0].at(-1) ?? '') && /[a-z0-9]/i.test(after)) continue;
    if (m[0].length > best.length) best = m[0];
  }
  return best;
}

export function findTopic(message: string, open: string[]): { key: string; words: string } | null {
  let found: { key: string; words: string } | null = null;
  // "tasks" alone also works for someone who has only TMS tasks.
  const keys = open.includes('tms-tasks') && !open.includes('my-tasks') ? [...open, 'my-tasks'] : open;
  for (const key of keys) {
    const words = TOPIC_WORDS[key] ? matchOf(TOPIC_WORDS[key], message) : '';
    if (words.length > (found?.words.length ?? 0)) found = { key, words };
  }
  return found;
}

// ---------- dates ----------

const iso = (d: Date) => d.toISOString().slice(0, 10);
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export interface Days { from: string; to: string; words: string }

export function findDays(message: string, today: string): Days | null {
  const [y, m, d] = today.split('-').map(Number);
  const at = (yy: number, mm: number, dd: number) => iso(new Date(Date.UTC(yy, mm - 1, dd)));
  const monday = d - ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7);
  const rules: [RegExp, string, string][] = [
    [/\b(last|previous|past) month('s)?\b|\b(pichh?le|gaya|gaye) (mahine|mahina|mahino)\b|पिछले महीने|ગયા મહિન\S*/i, at(y, m - 1, 1), at(y, m, 0)],
    [/\b(this|current) month('s)?\b|\b(is mahine|aa mahin[aeo])\b|इस महीने|આ મહિન\S*/i, at(y, m, 1), at(y, m + 1, 0)],
    [/\bnext month('s)?\b|अगले महीने|આવતા મહિન\S*/i, at(y, m + 1, 1), at(y, m + 2, 0)],
    [/\b(last|previous|past) week('s)?\b|पिछले (हफ़?्ते|सप्ताह)|ગયા અઠવાડિય\S*/i, at(y, m, monday - 7), at(y, m, monday - 1)],
    [/\b(this|current) week('s)?\b|\bis hafte\b|इस (हफ़?्ते|सप्ताह)|આ અઠવાડિય\S*/i, at(y, m, monday), at(y, m, monday + 6)],
    [/\bnext week('s)?\b|अगले (हफ़?्ते|सप्ताह)|આવતા અઠવાડિય\S*/i, at(y, m, monday + 7), at(y, m, monday + 13)],
    [/\blast year('s)?\b|पिछले साल|ગયા વર્ષ\S*/i, at(y - 1, 1, 1), at(y - 1, 12, 31)],
    [/\bthis year('s)?\b|इस साल|આ વર્ષ\S*/i, at(y, 1, 1), at(y, 12, 31)],
    [/\byesterday('s)?\b|\b(gai ?kale|gaikale)\b|ગઈ ?કાલ\S*/i, at(y, m, d - 1), at(y, m, d - 1)],
    [/\btomorrow('s)?\b|આવતી ?કાલ\S*/i, at(y, m, d + 1), at(y, m, d + 1)],
    [/\btoday('s)?\b|\b(aaj|aaje)\b|आज|આજે?/i, today, today]
  ];
  for (const [re, from, to] of rules) {
    const hit = re.exec(message);
    if (hit) return { from, to, words: hit[0] };
  }
  const named = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)? )?(${MONTHS.join('|')})(?: (20\\d\\d))?\\b`, 'i').exec(message);
  if (named) {
    const month = MONTHS.indexOf(named[2].toLowerCase()) + 1;
    // "may" is also an ordinary word: only with a day, a year or "in".
    if (month !== 5 || named[1] || named[3] || /\bin may\b/i.test(message)) {
      const year = named[3] ? Number(named[3]) : y;
      const day = Number(named[1] ?? 0);
      if (day && day <= 31) return { from: at(year, month, day), to: at(year, month, day), words: named[0] };
      return { from: at(year, month, 1), to: at(year, month + 1, 0), words: named[0] };
    }
  }
  const exact = /\b20\d\d-\d\d-\d\d\b/.exec(message);
  return exact && !Number.isNaN(Date.parse(exact[0])) ? { from: exact[0], to: exact[0], words: exact[0] } : null;
}

// ---------- names to search for ----------

const ORDINARY = new Set(
  `open closed running waiting pending filed file due overdue late done complete completed active new newest latest recent old oldest total totals
   sum amount value count number numbers list full details detail record records data info information status check see view display report reports
   request requests help need want people person company every each more most top still left yet no only also just please sir bhai ji
   who's what's how's there's i'm am been being than then so if but as us me up down out into over under between during since until ago
   hot warm cool cold won lost hold unattended unassigned assigned approved rejected month week year day days date dates name names named called
   today tomorrow yesterday matrixiq matrix iq hi hello hey ok okay whose somebody anyone everybody everyone team task tasks sales technical`
    .split(/\s+/)
);

/** What is left once the topic, dates and ordinary words are gone: a name or a number to look for. */
export function findNames(message: string, used: string[]): string {
  const quoted = /["“]([^"”]{2,60})["”]/.exec(message);
  if (quoted) return quoted[1].trim();
  let rest = ` ${message} `;
  for (const u of used) if (u) rest = rest.replace(u, ' ');
  const words = (rest.match(/[A-Za-z0-9][A-Za-z0-9&/._-]*(?:'s)?/g) ?? []).map((w) => w.replace(/'s$/i, '').replace(/[._/-]+$/, ''));
  return words.filter((w) => w.length > 1 && !ORDINARY.has(w.toLowerCase()) && !isSmallWord(w)).slice(0, 5).join(' ').slice(0, 100);
}

// ---------- question -> tool ----------

export interface Plan { tool: string; args: Data; days: Days | null; names: string; topic: string }
const LIMIT = 8;
const has = (re: RegExp, s: string) => re.test(s);

export function planQuestion(message: string, open: string[], today: string): Plan | null {
  const topic = findTopic(message, open);
  if (!topic) return null;
  const days = findDays(message, today);
  const names = findNames(message, [topic.words, days?.words ?? '']);
  const limit = has(/\b(all|every|full|complete list)\b|सभी|सारे|બધા|બધી/i, message) ? 20 : LIMIT;
  const plan = (tool: string, args: Data = {}): Plan => ({ tool, args: { limit, ...args }, days, names, topic: topic.key });
  const dates = days ? { from: days.from, to: days.to } : {};
  switch (topic.key) {
    case 'follow-ups':
      return plan(has(/\bteam|टीम|ટીમ/i, message) ? 'get_team_follow_ups' : 'get_my_follow_ups');
    case 'my-tasks':
    case 'team-tasks':
    case 'tms-tasks': {
      const status = has(/overdue|\blate\b|delayed/i, message) ? 'overdue' : days && days.from === today && days.to === today ? 'due_today' : undefined;
      return plan({ 'my-tasks': 'get_my_pending_tasks', 'team-tasks': 'list_team_tasks', 'tms-tasks': 'list_tms_tasks' }[topic.key], { status });
    }
    case 'leads': {
      if (!days && !names && has(/\b(how many|count|total|summary|stats?|statistics|kitn[aei]|ketl[aiou]+)\b|कितन|કેટલ/i, message)) return { ...plan('lead_stats'), args: {} };
      return plan('search_leads', {
        text: names || undefined,
        priority: /\b(hot|warm|cool)\b/i.exec(message)?.[1].toLowerCase(),
        status: has(/unattended/i, message) ? 'unattended' : undefined,
        assigned: has(/unassigned/i, message) ? 'unassigned' : has(/assigned to me/i, message) ? 'me' : undefined,
        createdFrom: days?.from,
        createdTo: days?.to
      });
    }
    case 'projects':
      return plan('search_sales_projects', {
        text: names || undefined,
        status: has(/\bwon\b/i, message) ? 'won' : has(/\blost\b/i, message) ? 'lost' : has(/\bon hold\b/i, message) ? 'on_hold' : undefined,
        closingFrom: days?.from,
        closingTo: days?.to
      });
    default:
      return isChatScreen(topic.key) ? plan(LOOK_UP, { screen: topic.key, query: names || undefined, ...dates }) : null;
  }
}

/** A status of the result that the question names ("rejected quotations"). */
export function statusAsked(message: string, counts: Record<string, number>): string | null {
  const flat = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `;
  const asked = flat(message);
  const hits = Object.keys(counts).filter((s) => s !== 'none' && asked.includes(flat(s)));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}

// ---------- result -> text ----------

const SAY = {
  found: { en: (n: number, m: number) => (n > m ? `${n} found, first ${m} shown` : `${n} found`), hi: (n: number, m: number) => (n > m ? `कुल ${n}, पहले ${m} यहाँ हैं` : `कुल ${n}`), gu: (n: number, m: number) => (n > m ? `કુલ ${n}, પહેલા ${m} અહીં છે` : `કુલ ${n}`) },
  none: { en: 'Nothing found.', hi: 'कुछ नहीं मिला।', gu: 'કંઈ મળ્યું નથી.' } as Said,
  missed: { en: (q: string) => `Nothing matches "${q}", so this is the list without it.`, hi: (q: string) => `"${q}" से कुछ नहीं मिला, इसलिए यह पूरी लिस्ट है।`, gu: (q: string) => `"${q}" સાથે કંઈ મળ્યું નથી, એટલે આ પૂરી યાદી છે.` },
  notSearched: { en: (q: string) => `This list cannot be searched, so it is not limited to "${q}".`, hi: (q: string) => `इस लिस्ट में खोज नहीं हो सकती, इसलिए यह सिर्फ़ "${q}" की नहीं है।`, gu: (q: string) => `આ યાદીમાં શોધી શકાતું નથી, એટલે તે ફક્ત "${q}" ની નથી.` },
  notDated: { en: 'This list cannot be limited to dates, so it shows everything.', hi: 'यह लिस्ट तारीख से सीमित नहीं हो सकती, इसलिए सब दिखाया है।', gu: 'આ યાદી તારીખથી મર્યાદિત થઈ શકતી નથી, એટલે બધું બતાવ્યું છે.' } as Said,
  notSetUp: { en: 'This screen is not set up for you yet.', hi: 'यह स्क्रीन अभी आपके लिए सेट नहीं है।', gu: 'આ સ્ક્રીન હજી તમારા માટે સેટ નથી.' } as Said,
  failed: { en: 'I could not load that just now. Please try again.', hi: 'अभी यह लोड नहीं हो पाया। फिर से कोशिश करें।', gu: 'હમણાં આ લોડ થઈ શક્યું નથી. ફરી પ્રયત્ન કરો.' } as Said,
  unclear: {
    en: (t: string) => `I did not find a topic in that. Ask about one of these, with a name, date or status if you like: ${t}.`,
    hi: (t: string) => `मुझे इसमें कोई विषय नहीं मिला। इनमें से किसी के बारे में पूछें, चाहें तो नाम, तारीख या स्टेटस के साथ: ${t}.`,
    gu: (t: string) => `મને આમાં કોઈ વિષય મળ્યો નથી. આમાંથી કોઈ વિશે પૂછો, ઇચ્છો તો નામ, તારીખ કે સ્ટેટસ સાથે: ${t}.`
  },
  dates: { en: 'Dates', hi: 'तारीख', gu: 'તારીખ' } as Said,
  status: { en: 'By status', hi: 'स्टेटस', gu: 'સ્ટેટસ' } as Said,
  only: { en: 'Status', hi: 'स्टेटस', gu: 'સ્ટેટસ' } as Said,
  sum: { en: 'Total for all of them', hi: 'सभी का जोड़', gu: 'બધાનો સરવાળો' } as Said
};

/** Record text is shown as text, never as formatting or a link. */
const safe = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/([\\`*[\]<>~|#])/g, '\\$1');
const words = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().replace(/\bpo\b/g, 'PO').replace(/ inr$/, '');
const heading = (key: string) => words(key).replace(/^./, (c) => c.toUpperCase());
const dayText = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3).replace(/^./, (c) => c.toUpperCase())} ${d.slice(0, 4)}`;
const MONEY = /^(total|amount|perPerson|target|achieved|unitRate)$|(cost|price|value|valueInr)$/i;
const STATUS_FIELD = /status$|^(stage|callOutcome|purchaseStatus)$/i;

function valueText(key: string, v: unknown): string {
  if (typeof v === 'number') return MONEY.test(key) ? `₹${v.toLocaleString('en-IN')}` : `${v.toLocaleString('en-IN')}${/percent$/i.test(key) ? '%' : ''}`;
  if (typeof v === 'boolean') return 'yes';
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return dayText(s);
  return safe(STATUS_FIELD.test(key) ? s.replace(/_/g, ' ') : s.length > 90 ? `${s.slice(0, 90)}…` : s);
}

const NAME_FIELDS = ['number', 'poNumber', 'title', 'name', 'design', 'deal', 'festival', 'payee', 'person', 'employee', 'company', 'client', 'customer', 'partner', 'asset', 'item', 'code', 'description', 'date'];
const HIDDEN_FIELDS = new Set(['id', 'href', 'source', 'convertedToProject', 'aiBand', 'sample']);
const DETAILS = 5;

function itemLine(item: Data): string {
  const known = Object.entries(item).filter(([k, v]) => !HIDDEN_FIELDS.has(k) && v !== null && v !== undefined && v !== '' && v !== false);
  if (!known.length) return '';
  const name = NAME_FIELDS.map((f) => known.find(([k]) => k === f)).find(Boolean) ?? known[0];
  const rest = known.filter((e) => e !== name && e[1] !== name[1]);
  // Status and amounts are what people look for: never cut them off.
  const first = rest.filter(([k]) => STATUS_FIELD.test(k) || MONEY.test(k)).slice(0, 3);
  const shown = rest.filter((e) => first.includes(e) || rest.filter((r) => !first.includes(r)).indexOf(e) < DETAILS - first.length);
  return `- **${valueText(name[0], name[1]).trim()}**${shown.length ? `: ${shown.map(([k, v]) => `${words(k)} ${valueText(k, v)}`).join(', ')}` : ''}`;
}
type Group = { shown: number; total: number; items: Data[] };
const isGroup = (v: unknown): boolean => !!v && typeof v === 'object' && Array.isArray((v as Group).items);
const lines = (g: Group) => g.items.map(itemLine).filter(Boolean).join('\n');

function resultText(data: Data, plan: Plan, status: string | null, missed: string, message: string, lang: ChatLanguage): string {
  if (data.error) return SAY.failed[lang];
  if (data.notSetUp) return SAY.notSetUp[lang];
  const out: string[] = [];
  const searched = plan.tool === LOOK_UP || plan.tool === 'search_leads' || plan.tool === 'search_sales_projects';
  if (missed) out.push(SAY.missed[lang](safe(missed)));
  else if (plan.names && !searched) out.push(SAY.notSearched[lang](safe(plan.names)));
  const range = (data.period as { from: string; to: string } | undefined) ?? (searched && !data.datesIgnored ? plan.days : null);
  const dates = range ? `${SAY.dates[lang]}: ${range.from === range.to ? dayText(range.from) : `${dayText(range.from)} – ${dayText(range.to)}`}` : '';
  const dueToday = plan.args.status === 'due_today';
  if (plan.days && ((!searched && !dueToday && !plan.tool.endsWith('follow_ups')) || data.datesIgnored)) out.push(SAY.notDated[lang]);

  if (plan.tool === 'lead_stats') {
    const facts = ['total', 'createdToday', 'hot', 'unattended', 'unassigned', 'assignedToMe'].filter((k) => typeof data[k] === 'number');
    return [...out, facts.map((k) => `- ${heading(k)}: ${Number(data[k]).toLocaleString('en-IN')}`).join('\n')].join('\n\n');
  }
  const groups: [string, Group][] = isGroup(data) ? [[String(data.screen ?? ''), data as unknown as Group]] : Object.entries(data).filter((e) => isGroup(e[1])).map(([k, v]) => [k, v as Group]);
  const filled = groups.filter(([, g]) => g.total > 0);
  if (!filled.length) return [...out, dates, SAY.none[lang]].filter(Boolean).join('\n\n');
  for (const [title, g] of filled) out.push(`${title ? `**${isGroup(data) ? safe(title) : heading(title)}:** ` : ''}${SAY.found[lang](g.total, g.items.length)}`, ...(dates ? [dates] : []), lines(g));
  if (status) out.push(`${SAY.only[lang]}: ${valueText('status', status)}`);
  else if (data.statusCounts) {
    const counts = Object.entries(data.statusCounts as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (counts.length > 1) out.push(`${SAY.status[lang]}: ${counts.map(([s, n]) => `${valueText('status', s)} ${n}`).join(', ')}`);
  }
  const sums = Object.entries((data.sumInr as Record<string, number> | undefined) ?? {}).filter(([, n]) => n > 0);
  if (sums.length) out.push(`${SAY.sum[lang]}: ${sums.map(([k, n]) => `${words(k)} ₹${n.toLocaleString('en-IN')}`).join(', ')}`);
  if (typeof data.note === 'string') out.push(safe(data.note));
  return out.filter(Boolean).join('\n\n');
}

// ---------- provider ----------

/** One per message: it remembers what it already asked for. */
export function createBuiltInChat(o: { language: ChatLanguage; open: string[]; today: string }): ChatProvider {
  let plan: Plan | null = null;
  let status: string | null = null;
  let missed = '';
  let calls = 0;
  let asked = '';

  function next(req: ChatRequest): { call: Plan } | { say: string } {
    const last = req.messages[req.messages.length - 1];
    if (last?.role !== 'tool') {
      const questions = req.messages.filter((m) => m.role === 'user').map((m) => m.content);
      asked = questions.at(-1) ?? '';
      plan = planQuestion(asked, o.open, o.today);
      // "and last month?" keeps the topic of the question before it.
      const days = plan ? null : findDays(asked, o.today);
      const earlier = days && !findNames(asked, [days.words]) ? questions.slice(0, -1).reverse().map((q) => findTopic(q, o.open)).find(Boolean) : null;
      if (earlier) plan = planQuestion(`${earlier.words} ${asked}`, o.open, o.today);
      if (plan && req.tools.some((t) => t.name === plan!.tool)) return { call: plan };
      const topics = shortTopics(o.open, o.language);
      return { say: topics ? SAY.unclear[o.language](topics) : outOfScopeReply(o.open, o.language) };
    }
    if (!plan) return { say: SAY.failed[o.language] };
    let data: Data = { error: 'unreadable' };
    try {
      data = (JSON.parse(last.content) as { data: Data }).data;
    } catch {
      /* says "could not load" */
    }
    if (data.noAccess) return { say: outOfScopeReply(o.open, o.language) };
    if (!data.error && calls < 3) {
      const name = plan.args.query ?? plan.args.text;
      if (name && data.total === 0) {
        missed = String(name);
        plan = { ...plan, args: { ...plan.args, query: undefined, text: undefined } };
        return { call: plan };
      }
      const found = plan.tool === LOOK_UP && !status ? statusAsked(asked, (data.statusCounts as Record<string, number> | undefined) ?? {}) : null;
      if (found) {
        status = found;
        plan = { ...plan, args: { ...plan.args, status: found } };
        return { call: plan };
      }
    }
    return { say: resultText(data, plan, status, missed, asked, o.language) };
  }

  return {
    name: 'builtin',
    model: 'rules-1',
    available: () => true,
    async *stream(req: ChatRequest): AsyncIterable<ChatStreamEvent> {
      const usage = { promptTokens: 0, completionTokens: 0 };
      const step = next(req);
      if ('call' in step) {
        calls += 1;
        yield { type: 'tool_call', call: { id: `builtin-${calls}`, name: step.call.tool, arguments: JSON.stringify(step.call.args) } };
        yield { type: 'done', usage, stopReason: 'tool_calls' };
        return;
      }
      yield { type: 'text', delta: step.say };
      yield { type: 'done', usage, stopReason: 'end' };
    }
  };
}
