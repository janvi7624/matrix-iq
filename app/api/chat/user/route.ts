import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionFromRequest } from '@/lib/auth';
import { runAsOrg } from '@/lib/tenant/context';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { filterChatCandidates } from '@/lib/ai/chat/guardedChat';
import { isSameOriginRequest } from '@/lib/chat/sameOrigin';
import { DbCostLedger } from '@/lib/chat/costLedgerDb';
import { acquireRunLock, releaseRunLock } from '@/lib/chat/runLock';
import { USER_MESSAGE_MAX } from '@/lib/chat/messageLimits';
import { buildChatViewer, scopeFingerprint } from '@/lib/chat/user/chatViewer';
import { refreshPermissionCaches } from '@/lib/chat/user/freshPermissions';
import { userChatProviders } from '@/lib/chat/user/providers';
import { userSystemPrompt, USER_PROMPT_VERSION } from '@/lib/chat/user/systemPrompt';
import { runUserLoop, type LoopResult } from '@/lib/chat/user/loop';
import { TASK_TOOLS } from '@/lib/chat/user/tools/tasks';
import { istToday } from '@/lib/chat/user/tools/types';
import { checkPageContext } from '@/lib/chat/user/pageContext';
import { logChatAttempts } from '@/lib/chat/user/aiRunLog';
import {
  createConversation,
  findOwnedConversation,
  listMessages,
  saveAssistantMessage,
  saveUserMessage,
  updateFingerprint
} from '@/lib/chat/user/conversationStore';
import type { ChatMessage } from '@/lib/ai/chat/types';

// POST /api/chat/user — user-mode chat, streamed as Server-Sent Events.
// Order of checks: same-origin → session → ChatViewer from the DB (every
// message) → org context → flag → body → approved provider → conversation
// ownership → one running response. Data class is hard-coded internal_chat.

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Body = z.object({
  message: z.string().trim().min(1).max(USER_MESSAGE_MAX),
  conversationId: z.guid().optional(),
  locale: z.enum(['en', 'hi', 'gu']).default('en'),
  page: z.object({ type: z.enum(['general_task', 'tms_task', 'lead', 'sales_project']), id: z.guid() }).optional()
});

const json = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status });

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

    const providers = userChatProviders(ai.chat);
    if (!filterChatCandidates('internal_chat', providers, ai).allowed.length) {
      return json(503, { error: 'Chat is not enabled yet', code: 'no_approved_provider' });
    }

    const tools = TASK_TOOLS.filter((t) => ai.chat.modules[t.module]);
    const fingerprint = await scopeFingerprint(viewer);
    let conversation = body.conversationId ? await findOwnedConversation(body.conversationId, viewer.userId) : null;
    if (body.conversationId && !conversation) return json(404, { error: 'Not found' });
    if (!conversation) conversation = await createConversation(viewer.userId, body.message, fingerprint, body.locale, USER_PROMPT_VERSION);
    const conversationId = conversation.get('id') as string;

    const runId = await acquireRunLock(conversationId);
    if (!runId) return json(409, { error: 'A reply is already running in this conversation', code: 'busy' });

    // History: if role/scope changed since, earlier ASSISTANT answers are not replayed.
    const scopeChanged = (conversation.get('scope_fingerprint') as string) !== fingerprint;
    const history = await listMessages(conversationId, 20);
    if (scopeChanged) await updateFingerprint(conversationId, fingerprint);
    await saveUserMessage(conversationId, body.message);

    const today = istToday();
    const page = body.page ? await checkPageContext(viewer, body.page) : null;
    const messages: ChatMessage[] = [
      { role: 'system', content: userSystemPrompt({ name: viewer.name, today, locale: body.locale }) },
      ...(page ? [{ role: 'system' as const, content: `The user is viewing ${page.type} ${page.id}.` }] : []),
      ...history.filter((m) => m.role === 'user' || !scopeChanged).map((m) => ({ role: m.role, content: m.content }) as ChatMessage),
      { role: 'user', content: body.message }
    ];

    const abort = new AbortController();
    request.signal.addEventListener('abort', () => abort.abort(), { once: true });
    const result: LoopResult = { text: '', incomplete: false, refs: [], toolsUsed: [], outcome: { provider: null, attempts: [] }, error: null };
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) =>
        runAsOrg(viewer.orgId, async () => {
          const send = (ev: Record<string, unknown>) => {
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
            } catch {
              abort.abort();
            }
          };
          try {
            for await (const ev of runUserLoop({
              providers,
              settings: ai,
              cost: { pricing: ai.pricing, ledger: new DbCostLedger(), ledgerKey: `${today}:user`, capUsd: ai.chat.userDailyCapUsd },
              tools,
              ctx: { viewer, today, asOf: new Date().toISOString() },
              messages,
              maxOutputTokens: ai.chat.maxOutputTokens,
              signal: abort.signal,
              result
            })) {
              send(ev);
            }
          } catch {
            result.incomplete = true;
            send({ type: 'error', code: 'internal_error' });
          } finally {
            try {
              const aiRunId = await logChatAttempts({
                purpose: 'chat_user',
                attempts: result.outcome.attempts,
                providers,
                promptVersion: USER_PROMPT_VERSION,
                departmentId: viewer.departmentId || null,
                retentionDays: ai.retentionDays
              });
              if (result.text || result.error) {
                await saveAssistantMessage(conversationId, result.text, { incomplete: result.incomplete, refs: result.refs, toolsUsed: result.toolsUsed, aiRunId });
              }
            } finally {
              await releaseRunLock(conversationId, runId);
              send({ type: 'done', conversationId, incomplete: result.incomplete, refs: result.refs.length });
              try {
                controller.close();
              } catch {
                /* client gone */
              }
            }
          }
        }),
      cancel: () => abort.abort()
    });

    return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
  });
}
