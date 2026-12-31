import { db } from '../../db';
import type { AttemptRecord } from '../../ai/chat/guardedChat';
import type { ChatProvider } from '../../ai/chat/types';

// One ai_runs row per provider attempt. Tokens, cost and a FIXED status/code
// only: output_json is {} (the column is NOT NULL, db/models/aiRun.js:56),
// raw_prompt stays NULL, error_message is a ChatErrorCode plus the HTTP status and
// known error words (lib/ai/providerFailure.ts) — never provider
// text, chat text or tool results.

const STATUS: Record<string, string> = { ok: 'ok', timeout: 'timeout', refused: 'refused', no_key: 'no_key' };

export async function logChatAttempts(opts: {
  purpose: 'chat_user' | 'chat_public';
  attempts: AttemptRecord[];
  providers: ChatProvider[];
  promptVersion: string;
  departmentId: string | null;
  retentionDays: number;
}): Promise<string | null> {
  let lastId: string | null = null;
  const retention = new Date(Date.now() + opts.retentionDays * 86400_000).toISOString().slice(0, 10);
  for (const a of opts.attempts) {
    const model = opts.providers.find((p) => p.name === a.provider)?.model ?? '';
    const row = await db.AiRun.create({
      purpose: opts.purpose,
      provider: a.provider,
      model,
      prompt_version: opts.promptVersion,
      prompt_tokens: a.usage?.promptTokens ?? 0,
      completion_tokens: a.usage?.completionTokens ?? 0,
      total_tokens: (a.usage?.promptTokens ?? 0) + (a.usage?.completionTokens ?? 0),
      cost_usd: a.settledUsd,
      latency_ms: 0,
      usage_unknown: !a.usage,
      status: STATUS[a.outcome] ?? 'provider_error',
      error_message: a.outcome === 'ok' ? '' : [a.outcome, a.detail].filter(Boolean).join(' · '),
      attempts: 1,
      retrieval_mode: 'chat',
      output_json: {},
      department_id: opts.departmentId,
      retention_until: retention
    } as never);
    lastId = row.get('id') as string;
  }
  return lastId;
}
