// Words shown by the chat widget. Pure, client-safe.

export type ChatLocale = 'en' | 'hi' | 'gu';
export const LOCALES: { key: ChatLocale; label: string; name: string }[] = [
  { key: 'en', label: 'EN', name: 'English' },
  { key: 'hi', label: 'हिं', name: 'हिन्दी' },
  { key: 'gu', label: 'ગુ', name: 'ગુજરાતી' }
];

export const GREETING: Record<ChatLocale, (name: string) => string> = {
  en: (n) => `Hi ${n}, what would you like to check?`,
  hi: (n) => `नमस्ते ${n}, आप क्या देखना चाहते हैं?`,
  gu: (n) => `નમસ્તે ${n}, તમે શું જોવા માંગો છો?`
};

const SUGGESTIONS: { module: string; text: Record<ChatLocale, string> }[] = [
  { module: 'follow-ups', text: { en: 'What should I follow up on today?', hi: 'आज मुझे किन लोगों से फॉलो-अप करना है?', gu: 'આજે મારે કોનું ફોલો-અપ કરવાનું છે?' } },
  { module: 'leads', text: { en: 'Show my newest leads', hi: 'मेरी नई लीड दिखाओ', gu: 'મારી નવી લીડ બતાવો' } },
  { module: 'projects', text: { en: 'Show my open sales projects', hi: 'मेरे खुले सेल्स प्रोजेक्ट दिखाओ', gu: 'મારા ખુલ્લા સેલ્સ પ્રોજેક્ટ બતાવો' } },
  { module: 'my-tasks', text: { en: 'What are my pending tasks?', hi: 'मेरे कौन से काम बाकी हैं?', gu: 'મારા કયા કામ બાકી છે?' } },
  { module: 'tms-tasks', text: { en: 'Show open TMS tasks', hi: 'खुले TMS टास्क दिखाओ', gu: 'ખુલ્લા TMS ટાસ્ક બતાવો' } },
  { module: 'team-tasks', text: { en: 'Which team tasks are open?', hi: 'टीम के कौन से काम बाकी हैं? (team tasks)', gu: 'ટીમના કયા કામ બાકી છે? (team tasks)' } }
];

export function suggestionsFor(modules: string[], locale: ChatLocale, max = 4): string[] {
  return SUGGESTIONS.filter((s) => modules.includes(s.module)).slice(0, max).map((s) => s.text[locale]);
}

const TOOL_LABEL: Record<string, string> = {
  get_my_pending_tasks: 'your tasks',
  list_team_tasks: 'team tasks',
  list_tms_tasks: 'TMS tasks',
  search_leads: 'leads',
  get_lead: 'the lead',
  lead_stats: 'lead counts',
  get_my_follow_ups: 'your follow-ups',
  get_team_follow_ups: 'team follow-ups',
  search_sales_projects: 'sales projects',
  get_sales_project: 'the sales project'
};
export function toolStatusText(name: string, state: 'running' | 'done' | 'failed'): string {
  const what = TOOL_LABEL[name] ?? 'your records';
  return state === 'running' ? `Checking ${what}…` : state === 'done' ? `Checked ${what}` : `Could not check ${what}`;
}

export const HIDDEN_ANSWER = 'You no longer have access to this answer.';
/** Shown under a finished answer that is not whole; null when it is. */
export function answerNote(m: { incomplete: boolean; cutOff: boolean }, stopped: boolean): string | null {
  if (stopped) return 'Stopped.';
  if (m.cutOff) return 'This answer was cut off at the maximum length. Ask for a shorter or narrower answer.';
  return m.incomplete ? 'This answer may be incomplete.' : null;
}

export const RECORD_LABEL: Record<string, string> = { general_task: 'Task', tms_task: 'TMS task', lead: 'Lead', sales_project: 'Sales project' };

export interface ChatProblem {
  text: string;
  retry: boolean;
}
const PROBLEMS: Record<string, ChatProblem> = {
  busy: { text: 'A reply is still running in another chat or tab. Wait for it to finish, then try again.', retry: true },
  hourly_limit: { text: 'You have reached the hourly message limit. Try again later.', retry: false },
  daily_limit: { text: 'You have reached the daily message limit. Try again tomorrow.', retry: false },
  cap_reached: { text: 'Chat has reached its usage limit for today. Try again tomorrow.', retry: false },
  disabled: { text: 'Chat is switched off right now.', retry: false },
  unavailable: { text: 'Chat is not available right now.', retry: false },
  timeout: { text: 'This took too long, so it was stopped.', retry: true },
  rate_limited: { text: 'The assistant is busy. Try again in a minute.', retry: true },
  model_refusal: { text: 'The assistant could not answer that. Try asking in a different way.', retry: false },
  tool_limit: { text: 'That needed too many steps. Try a narrower question.', retry: false },
  save_failed: { text: 'This answer could not be saved, so it will not be in your history.', retry: false },
  signed_out: { text: 'You have been signed out. Sign in again to continue.', retry: false },
  not_found: { text: 'This chat no longer exists. Start a new one.', retry: false },
  invalid: { text: 'That message is too long. Shorten it and try again.', retry: false },
  offline: { text: 'Could not reach the server. Check your connection and try again.', retry: true }
};
const UNAVAILABLE = ['no_approved_provider', 'refused', 'no_pricing', 'no_key'];

export function problemFor(code: string): ChatProblem {
  return PROBLEMS[UNAVAILABLE.includes(code) ? 'unavailable' : code] ?? { text: 'Something went wrong. Please try again.', retry: true };
}

/** Links in answers: this app's own pages only. Everything else is shown as plain text. */
export function safeChatHref(href: string | undefined): string | null {
  return href && /^\/(?![/\\])[^\s\\]*$/.test(href) && !href.startsWith('/api/') ? href : null;
}

/** {type,id} of the record page that is open, for "this lead". The server re-checks access. */
export function pageContextFrom(pathname: string, search: string): { type: string; id: string } | undefined {
  const id = '([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})';
  const find = (type: string, re: string, s: string) => {
    const m = new RegExp(re, 'i').exec(s);
    return m ? { type, id: m[1] } : undefined;
  };
  return (
    find('general_task', `^/my-tasks/${id}$`, pathname) ??
    find('tms_task', `^/tms/tasks/${id}$`, pathname) ??
    find('sales_project', `^/projects/${id}$`, pathname) ??
    (pathname === '/leads' ? find('lead', `[?&]focus=${id}(?:&|$)`, search) : undefined)
  );
}
