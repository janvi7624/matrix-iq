import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import type { ChatSettings } from '../ai/chatSettings';
import type { AiSettings } from '../ai/types';
import { chatGate, userChatGate, type ChatProblem } from './user/providers';
import { CHAT_MODULE_KEYS, type ChatModuleKey } from './screens';

// What Admin > AI > Chatbot may read and change.
//
// Strict on purpose: provider approval, provider order and models are NOT
// settable here, and a request naming them is refused rather than
// silently ignored.
export const ChatSwitchPatch = z
  .strictObject({
    userEnabled: z.boolean(),
    modules: z.strictObject(Object.fromEntries(CHAT_MODULE_KEYS.map((k) => [k, z.boolean()])) as Record<ChatModuleKey, z.ZodBoolean>).partial(),
    userMessagesPerHour: z.number().int().min(1).max(1000),
    userMessagesPerDay: z.number().int().min(1).max(10_000),
    userDailyCapUsd: z.number().min(0).max(1000),
    /** AI answers on the public website. Without it the website assistant uses published text only. */
    publicEnabled: z.boolean(),
    publicDailyCapUsd: z.number().min(0).max(1000)
  })
  .partial();
export type ChatSwitchPatch = z.infer<typeof ChatSwitchPatch>;

/** AI settings are patched one level deep, so `chat` must be complete: anything left out here would be reset. */
export function mergeChatSwitches(current: ChatSettings, patch: ChatSwitchPatch): ChatSettings {
  return { ...current, ...patch, modules: { ...current.modules, ...patch.modules } };
}

export function chatSwitches(chat: ChatSettings) {
  const { userEnabled, modules, userMessagesPerHour, userMessagesPerDay, userDailyCapUsd, publicEnabled, publicDailyCapUsd } = chat;
  return { userEnabled, modules, userMessagesPerHour, userMessagesPerDay, userDailyCapUsd, publicEnabled, publicDailyCapUsd };
}
export type ChatSwitches = ReturnType<typeof chatSwitches>;

/** One readable line per changed switch, for the audit log. */
export function describeChatChanges(before: ChatSettings, after: ChatSettings): string[] {
  const flat = (c: ChatSettings): Record<string, unknown> => {
    const { modules, ...rest } = chatSwitches(c);
    return { ...rest, ...Object.fromEntries(Object.entries(modules).map(([k, v]) => [`modules.${k}`, v])) };
  };
  const a = flat(before);
  const b = flat(after);
  return Object.keys(b).filter((k) => a[k] !== b[k]).map((k) => `chat.${k}: ${String(a[k])} -> ${String(b[k])}`);
}

export interface ChatReadiness {
  /** The chat button is offered (userChatGate, the rule the chat routes use). */
  buttonShown: boolean;
  /** Staff get built-in answers, without AI, until a provider is ready. */
  builtIn: boolean;
  /** Only the built-in test provider answers: no real AI. */
  testOnly: boolean;
  problems: ChatProblem[];
  /** Why the website assistant is not using AI; empty = it is. */
  publicProblems: ChatProblem[];
}

export function chatReadiness(ai: AiSettings, env: Record<string, string | undefined> = process.env): ChatReadiness {
  const { open, providers, builtIn, problems } = userChatGate(ai, env);
  return { buttonShown: open, builtIn, testOnly: providers.length > 0 && providers.every((p) => p.name === 'stub'), problems, publicProblems: chatGate(ai, 'public', env).problems };
}

export interface ChatUsageDay {
  day: string;
  /** Calls to the AI provider: one chat message can take several. */
  calls: number;
  /** Calls refused because the daily spend limit was reached. */
  refusals: number;
  spentUsd: number;
}

/** User-mode totals from `fromDay` on, newest first. Counts and cost only: no user and no chat text. */
export async function chatUsageSince(fromDay: string): Promise<ChatUsageDay[]> {
  const orgId = await sqlOrgId('chat usage summary');
  const rows = (await sequelize.query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, messages, refusals, spent_usd
       FROM chat_usage_daily
      WHERE organization_id = :orgId AND mode = 'user' AND day >= :fromDay
      ORDER BY day DESC`,
    { replacements: { orgId, fromDay }, type: QueryTypes.SELECT }
  )) as { day: string; messages: number; refusals: number; spent_usd: string }[];
  return rows.map((r) => ({ day: r.day, calls: Number(r.messages), refusals: Number(r.refusals), spentUsd: Number(r.spent_usd) }));
}
