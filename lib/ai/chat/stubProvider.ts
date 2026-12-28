import type { ChatProvider, ChatRequest, ChatStreamEvent } from './types';

// Deterministic chat provider for UI and live testing on matrixiq_dev. Sends
// nothing anywhere: it answers from the request alone. It refuses to construct
// in production, and only when CHAT_STUB_PROVIDER=true, so it cannot become a
// silent stand-in for a real provider.
//
// Test commands (the whole user message):
//   /tool <name> {json args}   call that tool, if it is offered
//   /open <n>                  get_lead / get_sales_project on the n-th record of the previous answer
//   /slow <seconds>            stream one word per 100 ms for that long
//   /say <text>                echo the text
//   /error                     fail like a provider would
//   /cut                       an answer that stops at the maximum length
//   /talk <name>               text, then that tool
//   /loop                      call a tool every round, to reach the round limit
// Anything else: an offered tool picked by keyword (en/gu/hi), else the out-of-scope reply.

export function stubProviderAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.CHAT_STUB_PROVIDER === 'true';
}

const KEYWORDS: [RegExp, string][] = [
  [/team.*follow|follow.*team/i, 'get_team_follow_ups'],
  [/follow|ફોલો|फॉलो/i, 'get_my_follow_ups'],
  [/sales project|sales deal|પ્રોજેક્ટ|प्रोजेक्ट/i, 'search_sales_projects'],
  [/how many.*lead|lead.*(count|stat)/i, 'lead_stats'],
  [/lead|લીડ|लीड/i, 'search_leads'],
  [/team.*task/i, 'list_team_tasks'],
  [/tms/i, 'list_tms_tasks'],
  [/task|કામ|काम/i, 'get_my_pending_tasks']
];

const NO_USAGE = { promptTokens: 0, completionTokens: 0 };

function plan(text: string, req: ChatRequest): { name: string; args: string; talk?: string } | { say: string; cut?: boolean } | { slow: number } | { error: true } {
  const [, command = '', rest = ''] = /^\/(\w+)\s*([\s\S]*)$/.exec(text.trim()) ?? [];
  if (command === 'say') return { say: rest };
  if (command === 'cut') return { say: 'This answer stops in the', cut: true };
  if (command === 'talk') return { name: rest, args: '{}', talk: 'Let me check.' };
  if (command === 'slow') return { slow: Math.min(120, Number(rest) || 5) };
  if (command === 'error') return { error: true };
  if (command === 'open') {
    const list = req.messages.flatMap((m) => (m.role === 'system' ? (/previous answer[^[]*(\[.*\])$/.exec(m.content)?.[1] ?? []) : []))[0];
    const ref = list ? (JSON.parse(list) as { position: number; type: string; id: string }[]).find((r) => r.position === Number(rest)) : undefined;
    if (ref?.type === 'sales_project') return { name: 'get_sales_project', args: JSON.stringify({ projectId: ref.id }) };
    return ref ? { name: 'get_lead', args: JSON.stringify({ leadId: ref.id }) } : { say: '[stub] No such record in the previous answer.' };
  }
  if (command === 'tool') {
    const [, name = '', args = ''] = /^(\S+)\s*([\s\S]*)$/.exec(rest) ?? [];
    return { name, args: args || '{}' };
  }
  const byWord = KEYWORDS.find(([re, name]) => re.test(text) && req.tools.some((t) => t.name === name))?.[1];
  // Off-topic, or a topic this user has no tool for: the reply the prompt asks for.
  const refusal = req.messages.flatMap((m) => (m.role === 'system' ? (/Reply exactly: "([^"]+)"/.exec(m.content)?.[1] ?? []) : []))[0];
  return byWord ? { name: byWord, args: '{}' } : { say: `[stub] ${refusal ?? 'Hello from the test provider.'}` };
}

/** Counts and flags only, never record content. */
function summarise(name: string, content: string): string {
  let d: Record<string, unknown> = {};
  try {
    d = (JSON.parse(content) as { data?: Record<string, unknown> }).data ?? {};
  } catch {
    /* fixed sentence below */
  }
  const facts = ['shown', 'total', 'noAccess', 'notFound', 'incomplete', 'error'].filter((k) => d[k] !== undefined && d[k] !== false).map((k) => `${k}=${String(d[k])}`);
  return `[stub] ${name} returned results${facts.length ? ` (${facts.join(', ')})` : ''}.`;
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

export function createStubChatProvider(env: Record<string, string | undefined> = process.env): ChatProvider {
  if (!stubProviderAllowed(env)) throw new Error('stub chat provider is disabled (production, or CHAT_STUB_PROVIDER is not true)');
  return {
    name: 'stub',
    model: 'stub-1',
    available: () => true,
    async *stream(req: ChatRequest): AsyncIterable<ChatStreamEvent> {
      const last = req.messages[req.messages.length - 1];
      const canCall = req.tools.length > 0 && req.toolChoice !== 'none';
      const asked = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
      const looping = asked.trim() === '/loop';
      let say = '[stub] Hello from the test provider.';
      let cut = false;
      let slowUntil = 0;
      if (last?.role === 'user' || (looping && canCall)) {
        const p = looping ? { name: req.tools[0]?.name ?? '', args: '{}' } : plan(asked, req);
        if ('error' in p) {
          yield { type: 'error', code: 'provider_error' };
          return;
        }
        if ('say' in p) [say, cut] = [p.say, !!p.cut];
        else if ('slow' in p) slowUntil = Date.now() + p.slow * 1000;
        else if (canCall && req.tools.some((t) => t.name === p.name)) {
          if ('talk' in p && p.talk) yield { type: 'text', delta: p.talk };
          yield { type: 'tool_call', call: { id: `stub-call-${req.messages.length}`, name: p.name, arguments: p.args } };
          yield { type: 'done', usage: NO_USAGE, stopReason: 'tool_calls' };
          return;
        } else if (p.name && req.tools.length) say = `[stub] ${p.name} is not offered.`;
      } else if (last?.role === 'tool') say = summarise(last.name, last.content);

      const stopped = () => !!req.signal?.aborted;
      for (let n = 1; slowUntil > Date.now() && !stopped(); n++) {
        yield { type: 'text', delta: `word${n} ` };
        await pause(100, req.signal);
      }
      if (!slowUntil) for (const word of say.split(' ')) yield { type: 'text', delta: word + ' ' };
      if (stopped()) yield { type: 'error', code: 'aborted' };
      else yield { type: 'done', usage: NO_USAGE, stopReason: cut ? 'length' : 'end' };
    }
  };
}
