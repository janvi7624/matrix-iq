import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionFromRequest } from '@/lib/auth';
import { runAsOrg } from '@/lib/tenant/context';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { isSameOriginRequest } from '@/lib/chat/sameOrigin';
import { DbCostLedger } from '@/lib/chat/costLedgerDb';
import { acquireRunLock, releaseRunLock } from '@/lib/chat/runLock';
import { clipAssistantAnswer, USER_MESSAGE_MAX } from '@/lib/chat/messageLimits';
import { buildChatViewer, scopeFingerprint } from '@/lib/chat/user/chatViewer';
import { refreshPermissionCaches } from '@/lib/chat/user/freshPermissions';
import { detectLanguage } from '@/lib/chat/user/language';
import { outOfScopeReply, smallTalkReply } from '@/lib/chat/user/scope';
import { offeredTools } from '@/lib/chat/user/savedAnswers';
import { userChatGate } from '@/lib/chat/user/providers';
import { userSystemPrompt, USER_PROMPT_VERSION } from '@/lib/chat/user/systemPrompt';
import { runUserLoop, type LoopResult } from '@/lib/chat/user/loop';
import { openChatModules } from '@/lib/chat/user/tools/moduleGate';
import { startDeadline } from '@/lib/chat/user/deadline';
import { buildHistory, latestReferences, referencesMessage } from '@/lib/chat/user/history';
import { takeUserChatSlots } from '@/lib/chat/user/limits';
import { istTimestamp, istToday } from '@/lib/chat/user/tools/types';
import { checkPageContext } from '@/lib/chat/user/pageContext';
import { logChatAttempts } from '@/lib/chat/user/aiRunLog';
import {
  createConversation,
  findOwnedConversation,
  listMessages,
  saveAssistantMessage,
  saveUserMessage,
  toStoredTurns,
  updateFingerprint
} from '@/lib/chat/user/conversationStore';
import type { ChatMessage } from '@/lib/ai/chat/types';

// POST /api/chat/user — user-mode chat, streamed as Server-Sent Events.
// Order of checks: same-origin → session → ChatViewer from the DB (every
// message) → org context → flag → body → approved provider → conversation
// ownership → per-user limits → one running response. Data class is
// hard-coded internal_chat. Events: text, tool_status, records, error, done.

export const dynamic = 'force-dynamic';
// Longer than REPLY_DEADLINE_MS, so a timed-out reply can still be saved.
export const maxDuration = 90;

const Body = z.object({
  message: z.string().trim().min(1).max(USER_MESSAGE_MAX),
  conversationId: z.guid().optional(),
  locale: z.enum(['en', 'hi', 'gu']).default('en'),
  page: z.object({ type: z.enum(['general_task', 'tms_task', 'lead', 'sales_project']), id: z.guid() }).optional()
});

const json = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status });

const LIMIT_MESSAGE = {
  busy: 'A reply is already running. Wait for it to finish or stop it.',
  hourly_limit: 'You have reached the hourly message limit. Try again later.',
  daily_limit: 'You have reached the daily message limit. Try again tomorrow.'
} as const;

/** Error names only: messages can carry SQL or chat text. */
const logFailure = (what: string, error: unknown) => console.error(`[chat] ${what} failed:`, error instanceof Error ? error.name : 'unknown');

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request.headers)) return json(403, { error: 'Forbidden', code: 'cross_origin' });
  const viewer = await buildChatViewer(await getSessionFromRequest(request));
  if (!viewer) return json(401, { error: 'Unauthorized' });

  return runAsOrg(viewer.orgId, async () => {
    refreshPermissionCaches(viewer.orgId);
    const ai = await getAiSettings();
    if (!ai.chat.userEnabled) return json(403, { error: 'Chat is not enabled', code: 'disabled' });

    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json(400, { error: 'Invalid request', code: 'invalid' });
    const body = parsed.data;

    const { providers, problems } = userChatGate(ai);
    if (problems.includes('no_module')) return json(403, { error: 'Chat is not enabled', code: 'disabled' });
    if (!providers.length) {
      return json(503, { error: 'Chat is not enabled yet', code: 'no_approved_provider' });
    }
    const owned = body.conversationId ? await findOwnedConversation(body.conversationId, viewer.userId) : null;
    if (body.conversationId && !owned) return json(404, { error: 'Not found' });

    const slots = await takeUserChatSlots(viewer, ai.chat);
    if (!slots.ok) return json(slots.code === 'busy' ? 409 : 429, { error: LIMIT_MESSAGE[slots.code], code: slots.code });

    // From here on every exit gives back what it holds.
    const deadline = startDeadline();
    let conversationId = '';
    let runId: string | null = null;
    const release = async () => {
      deadline.clear();
      const done = await Promise.allSettled([runId ? releaseRunLock(conversationId, runId) : null, slots.done()]);
      for (const d of done) if (d.status === 'rejected') logFailure('releasing the run lock', d.reason);
    };

    try {
      // Offered = switched on for chat AND open to this user. Each tool checks access again when it runs.
      const open = await openChatModules(viewer, ai.chat.modules);
      const tools = offeredTools(ai.chat.modules, open);
      const fingerprint = await scopeFingerprint(viewer, open);
      const conversation = owned ?? (await createConversation(viewer.userId, body.message, fingerprint, body.locale, USER_PROMPT_VERSION));
      conversationId = conversation.get('id') as string;

      runId = await acquireRunLock(conversationId);
      if (!runId) {
        deadline.clear();
        await slots.undo();
        return json(409, { error: LIMIT_MESSAGE.busy, code: 'busy' });
      }

      const turns = toStoredTurns(await listMessages(conversationId, 40));
      if ((conversation.get('scope_fingerprint') as string) !== fingerprint) await updateFingerprint(conversationId, fingerprint);
      await saveUserMessage(conversationId, body.message);

      // The language button only decides when the message itself does not.
      const language = detectLanguage(body.message);
      const replyIn = language ?? body.locale;
      const fixedReply = smallTalkReply(body.message, open, replyIn) ?? (tools.length ? null : outOfScopeReply(open, replyIn));
      const today = istToday();
      const page = body.page ? await checkPageContext(viewer, body.page) : null;
      const messages: ChatMessage[] = [
        { role: 'system', content: userSystemPrompt({ name: viewer.name, today, language, locale: body.locale, open }) },
        ...(page ? [{ role: 'system' as const, content: `The user is viewing ${page.type} ${page.id}.` }] : []),
        ...referencesMessage(latestReferences(turns, fingerprint)),
        ...buildHistory(turns, fingerprint),
        { role: 'user', content: body.message }
      ];

      if (request.signal.aborted) deadline.cancel();
      else request.signal.addEventListener('abort', () => deadline.cancel(), { once: true });
      const result: LoopResult = { text: '', incomplete: false, cutOff: false, refs: [], toolsUsed: [], outcome: { provider: null, attempts: [] }, error: null };
      const encoder = new TextEncoder();

      const stream = new ReadableStream<Uint8Array>({
        start: (controller) =>
          runAsOrg(viewer.orgId, async () => {
            const send = (ev: Record<string, unknown>) => {
              try {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
              } catch {
                deadline.cancel();
              }
            };
            let saved = true;
            try {
              send({ type: 'start', conversationId });
              for await (const ev of runUserLoop({
                providers,
                settings: ai,
                cost: { pricing: ai.chat.prices, ledger: new DbCostLedger(), ledgerKey: `${today}:user`, capUsd: ai.chat.userDailyCapUsd },
                tools,
                ctx: { viewer, today, asOf: istTimestamp() },
                messages,
                maxOutputTokens: ai.chat.maxOutputTokens,
                deadline,
                fixedReply,
                result
              })) {
                send(ev);
              }
            } catch (error) {
              logFailure('the reply', error);
              result.incomplete = true;
              send({ type: 'error', code: 'internal_error' });
            }
            // Usage log and answer are independent: either may fail alone.
            const aiRunId = await logChatAttempts({
              purpose: 'chat_user',
              attempts: result.outcome.attempts,
              providers,
              promptVersion: USER_PROMPT_VERSION,
              departmentId: viewer.departmentId || null,
              retentionDays: ai.retentionDays
            }).catch((error) => {
              logFailure('the usage log', error);
              return null;
            });
            // A very long answer is also shortened when it is saved.
            if (clipAssistantAnswer(result.text).clipped) result.cutOff = result.incomplete = true;
            if (result.text || result.error || result.refs.length || result.cutOff) {
              await saveAssistantMessage(conversationId, result.text, { incomplete: result.incomplete, cutOff: result.cutOff, fixed: fixedReply !== null, refs: result.refs, toolsUsed: result.toolsUsed, aiRunId, fingerprint }).catch((error) => {
                logFailure('saving the answer', error);
                saved = false;
              });
            }
            await release();
            send(saved ? { type: 'done', conversationId, incomplete: result.incomplete, cutOff: result.cutOff } : { type: 'error', code: 'save_failed' });
            try {
              controller.close();
            } catch {
              /* client gone */
            }
          }),
        cancel: () => deadline.cancel()
      });

      return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
    } catch (error) {
      logFailure('starting the reply', error);
      await release();
      return json(500, { error: 'Something went wrong. Please try again.', code: 'internal_error' });
    }
  });
}
