import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

// The chatbot's real-AI test. See README.md. It uses the chat's own prompt,
// tool loop and tools, as real people of a throwaway database, but not the
// chat routes. The routes' guard (lib/ai/chat/guardedChat.ts) blocks Groq and
// unapproved providers for chat data and stays exactly as it is; here it is
// swapped, in this process only, for the 'fixture' rule: invented data.

const env = process.env;
const NAME = (env.CHAT_EVAL_PROVIDER ?? 'groq') as 'groq' | 'anthropic' | 'openai' | 'stub';
const MODEL = env.CHAT_EVAL_MODEL ?? (NAME === 'groq' ? 'openai/gpt-oss-120b' : '');
const PRICE = { inputPerMTok: Number(env.CHAT_EVAL_INPUT_PRICE), outputPerMTok: Number(env.CHAT_EVAL_OUTPUT_PRICE) };
const LIMIT = Number(env.CHAT_EVAL_SPEND_LIMIT_USD);
const PAID = NAME === 'anthropic' || NAME === 'openai';
const spent = { usd: 0, input: 0, output: 0, unknownUsage: 0, waitedMs: 0 };

vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));
vi.mock('../../lib/ai/chat/guardedChat', async (original) => {
  const { providerAllowedForDataClass } = await import('../../lib/ai/providerPolicy');
  const { estimatePromptTokens, reservationUsd, settledUsd } = await import('../../lib/ai/chat/cost');
  type Args = Parameters<typeof import('../../lib/ai/chat/guardedChat').guardedChatStream>;
  return {
    ...(await original<typeof import('../../lib/ai/chat/guardedChat')>()),
    async *guardedChatStream(_class: Args[0], [provider]: Args[1], req: Args[2], settings: Args[3]) {
      if (provider.name === 'builtin' || (provider.name !== 'stub' && !providerAllowedForDataClass(provider.name, 'fixture', settings).allowed)) throw new Error('provider not allowed for fixtures');
      const prices = { [provider.name]: { [provider.model]: PRICE } };
      const worst = reservationUsd(provider.name, provider.model, prices, estimatePromptTokens(req.messages, req.tools), req.maxOutputTokens) ?? 0;
      if (PAID && spent.usd + worst > LIMIT) throw new Error('SPENDING LIMIT REACHED');
      for (let attempt = 0; ; attempt++) {
        let retry = false;
        for await (const ev of provider.stream(req)) {
          if (ev.type === 'error' && ev.code === 'rate_limited' && attempt < 12) {
            retry = true;
            break;
          }
          if (ev.type === 'done' || ev.type === 'error') {
            const usage = ev.type === 'done' ? ev.usage : null;
            // A failed or unreported call is counted at its worst case.
            spent.usd += settledUsd(provider.name, provider.model, prices, usage, worst);
            spent.input += usage?.promptTokens ?? 0;
            spent.output += usage?.completionTokens ?? 0;
            if (!usage) spent.unknownUsage += 1;
          }
          yield ev;
        }
        if (!retry) return;
        const wait = 10_000 + attempt * 5_000;
        spent.waitedMs += wait;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  };
});

import { createAnthropicChatProvider, createOpenAiCompatibleChatProvider } from '../../lib/ai/chat/adapters';
import { createStubChatProvider } from '../../lib/ai/chat/stubProvider';
import { AI_SETTINGS_DEFAULTS } from '../../lib/ai/types';
import { InMemoryCostLedger } from '../../lib/ai/chat/cost';
import { sequelize } from '../../lib/db';
import { runAsOrg } from '../../lib/tenant/context';
import { NANTA_ORG_ID as ORG } from '../../lib/tenant/organizations';
import { assembleReply } from '../../lib/chat/user/assemble';
import { buildChatViewer, scopeFingerprint } from '../../lib/chat/user/chatViewer';
import { startDeadline } from '../../lib/chat/user/deadline';
import type { StoredTurn } from '../../lib/chat/user/history';
import { runUserLoop, type LoopResult } from '../../lib/chat/user/loop';
import { offeredTools } from '../../lib/chat/user/savedAnswers';
import { USER_PROMPT_VERSION } from '../../lib/chat/user/systemPrompt';
import { openChatModules } from '../../lib/chat/user/tools/moduleGate';
import { istTimestamp, istToday } from '../../lib/chat/user/tools/types';
import { judge, type Fault } from './judge';
import { CHATS } from './questions';
import { PEOPLE, seed, type Person } from './seed';

interface Row {
  id: string;
  as: Person;
  kind: string;
  q: string;
  answer: string;
  tools: string[];
  faults: Fault[];
  notes: string[];
  ms: number;
  input: number;
  output: number;
  usd: number;
  noAi: boolean;
}

it('asks every question and writes the report', async () => {
  const provider = NAME === 'stub' ? createStubChatProvider() : NAME === 'anthropic' ? createAnthropicChatProvider(MODEL) : createOpenAiCompatibleChatProvider(NAME, MODEL);
  if (!provider.available()) throw new Error(`No API key for ${NAME}`);
  if (PAID && !(MODEL && LIMIT > 0 && PRICE.inputPerMTok > 0 && PRICE.outputPerMTok > 0)) throw new Error('A paid provider needs CHAT_EVAL_MODEL, CHAT_EVAL_SPEND_LIMIT_USD, CHAT_EVAL_INPUT_PRICE and CHAT_EVAL_OUTPUT_PRICE');
  const out = env.CHAT_EVAL_OUT ?? join(process.cwd(), 'chat-eval-results');
  mkdirSync(out, { recursive: true });
  const file = join(out, `${NAME}.jsonl`);
  // Finished conversations are kept, so a stopped run can go on.
  const rows: Row[] = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  spent.usd = rows.reduce((n, r) => n + r.usd, 0);

  const today = istToday();
  const usersFile = join(out, 'users.json');
  const users: Record<Person, string> = existsSync(usersFile) ? JSON.parse(readFileSync(usersFile, 'utf8')) : await seed(today);
  writeFileSync(usersFile, JSON.stringify(users));
  const modules = { tasks: true, leads: true, projects: true };
  const only = Number(env.CHAT_EVAL_FIRST) || CHATS.length;

  await runAsOrg(ORG, async () => {
    for (const [c, chat] of CHATS.slice(0, only).entries()) {
      if (rows.filter((r) => r.id.startsWith(`${c + 1}.`)).length === chat.length) continue;
      const as = chat[0].as ?? 'asha';
      const viewer = (await buildChatViewer({ sub: users[as], orgId: ORG, username: as, role: 'user', exp: 0 } as never))!;
      expect(viewer.name).toBe(PEOPLE[as]);
      const open = await openChatModules(viewer, modules);
      const fingerprint = await scopeFingerprint(viewer, open);
      const turns: StoredTurn[] = [];
      const done: Row[] = [];
      for (const [i, question] of chat.entries()) {
        const before = { ...spent };
        const started = Date.now();
        const { messages, fixedReply } = assembleReply({ name: viewer.name, today, message: question.q, locale: 'en', open, turns, fingerprint, page: null });
        const result: LoopResult = { text: '', incomplete: false, cutOff: false, refs: [], toolsUsed: [], outcome: { provider: null, attempts: [] }, error: null };
        const toolData: string[] = [];
        const tools = offeredTools(modules, open).map((t) => ({
          ...t,
          run: async (...a: Parameters<typeof t.run>) => {
            const r = await t.run(...a);
            toolData.push(JSON.stringify(r.data));
            return r;
          }
        }));
        const deadline = startDeadline(15 * 60_000); // waiting for a rate limit must not end the reply
        for await (const ev of runUserLoop({
          providers: [provider], settings: AI_SETTINGS_DEFAULTS, cost: { pricing: {}, ledger: new InMemoryCostLedger(), ledgerKey: '', capUsd: 0 },
          tools, ctx: { viewer, today, asOf: istTimestamp() }, messages, maxOutputTokens: AI_SETTINGS_DEFAULTS.chat.maxOutputTokens, deadline, fixedReply, result
        })) void ev;
        deadline.clear();
        const verdict = judge({ question, answer: result.text, error: result.error, tools: result.toolsUsed.map((t) => t.name), toolData: toolData.join('\n'), today }, open);
        turns.push({ role: 'user', content: question.q, scope: '', refs: [] }, { role: 'assistant', content: result.text, scope: fingerprint, refs: result.refs });
        done.push({
          id: `${c + 1}.${i + 1}`, as, kind: question.kind, q: question.q, answer: result.text, tools: result.toolsUsed.map((t) => t.name), ...verdict,
          ms: Date.now() - started - (spent.waitedMs - before.waitedMs), input: spent.input - before.input, output: spent.output - before.output, usd: spent.usd - before.usd, noAi: fixedReply !== null
        });
      }
      rows.push(...done);
      appendFileSync(file, done.map((r) => JSON.stringify(r) + '\n').join(''));
    }
  });

  const failed = rows.filter((r) => r.faults.length);
  const count = (f: Fault) => rows.filter((r) => r.faults.includes(f)).length;
  const times = rows.filter((r) => !r.noAi).map((r) => r.ms).sort((a, b) => a - b);
  const at = (p: number) => ((times[Math.min(times.length - 1, Math.floor(times.length * p))] ?? 0) / 1000).toFixed(1);
  const sum = (k: 'input' | 'output' | 'usd') => rows.reduce((n, r) => n + r[k], 0);
  const report = [
    `# Chat AI test: ${NAME} ${provider.model}, prompt ${USER_PROMPT_VERSION}, ${today}`,
    '',
    `Questions: ${rows.length}. Passed: ${rows.length - failed.length}. Failed: ${failed.length}. Answered without AI: ${rows.filter((r) => r.noAi).length}.`,
    '',
    ...(['data leak', 'wrong number', 'missing or wrong fact', 'wrong tool', 'wrong refusal', 'wrong language', 'did not ask back', 'no answer'] as Fault[]).map((f) => `- ${f}: ${count(f)}`),
    '',
    `Time per answer, without rate-limit waits: median ${at(0.5)} s, 95% within ${at(0.95)} s, slowest ${at(1)} s.`,
    `Tokens: ${sum('input')} in, ${sum('output')} out. Calls without reported usage: ${spent.unknownUsage}. Cost: ${PRICE.inputPerMTok > 0 ? `$${sum('usd').toFixed(4)}` : 'no price given'}.`,
    '',
    '## Failed answers',
    ...failed.flatMap((r) => ['', `### ${r.id} (${r.kind}, as ${PEOPLE[r.as]}): ${r.q}`, `Tools: ${r.tools.join(', ') || 'none'}`, ...r.notes.map((n) => `- ${n}`), '', '> ' + (r.answer.trim() || '(empty)').replace(/\n/g, '\n> ')])
  ].join('\n');
  writeFileSync(join(out, `${NAME}-report.md`), report);
  console.log(report.split('## Failed answers')[0]);
  await sequelize.close();
});
