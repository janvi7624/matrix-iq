import type { AIProviderName } from './types';

// Chatbot switches, stored inside the AI Settings slice (app_config.aiSettings.chat).
// Everything defaults OFF / empty. Only superadmin/admin may change them (admin
// page, later commit). Provider APPROVAL is separate: the approval lists in
// AiSettings decide what may receive data; providerOrder only says which
// approved provider to try first.

export interface ChatSettings {
  publicEnabled: boolean;
  userEnabled: boolean;
  modules: { tasks: boolean; leads: boolean; projects: boolean };
  /** Try order among APPROVED providers. Unapproved entries are filtered out by guardedChatStream. */
  providerOrder: AIProviderName[];
  /** Model id per provider for chat. A provider with no model is not used. */
  models: Partial<Record<AIProviderName, string>>;
  maxOutputTokens: number;
  publicDailyCapUsd: number;
  userDailyCapUsd: number;
  /** Messages one user may send per hour / per 24 hours. */
  userMessagesPerHour: number;
  userMessagesPerDay: number;
}

export const CHAT_SETTINGS_DEFAULTS: ChatSettings = {
  publicEnabled: false,
  userEnabled: false,
  modules: { tasks: false, leads: false, projects: false },
  providerOrder: [],
  models: {},
  maxOutputTokens: 1500,
  publicDailyCapUsd: 0,
  userDailyCapUsd: 0,
  userMessagesPerHour: 30,
  userMessagesPerDay: 200
};

const PROVIDERS: readonly string[] = ['groq', 'anthropic', 'openai'];
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const count = (v: unknown, d: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 10_000 ? v : d);
const money = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);

export function normalizeChatSettings(raw: unknown): ChatSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = CHAT_SETTINGS_DEFAULTS;
  const m = (s.modules && typeof s.modules === 'object' ? s.modules : {}) as Record<string, unknown>;
  const models: Partial<Record<AIProviderName, string>> = {};
  if (s.models && typeof s.models === 'object') {
    for (const [k, v] of Object.entries(s.models as Record<string, unknown>)) {
      if (PROVIDERS.includes(k) && typeof v === 'string' && v.trim()) models[k as AIProviderName] = v.trim().slice(0, 80);
    }
  }
  return {
    publicEnabled: bool(s.publicEnabled, d.publicEnabled),
    userEnabled: bool(s.userEnabled, d.userEnabled),
    modules: { tasks: bool(m.tasks, false), leads: bool(m.leads, false), projects: bool(m.projects, false) },
    providerOrder: Array.isArray(s.providerOrder)
      ? Array.from(new Set(s.providerOrder.filter((p): p is AIProviderName => typeof p === 'string' && PROVIDERS.includes(p))))
      : d.providerOrder,
    models,
    maxOutputTokens: typeof s.maxOutputTokens === 'number' && s.maxOutputTokens >= 100 && s.maxOutputTokens <= 8000 ? Math.floor(s.maxOutputTokens) : d.maxOutputTokens,
    publicDailyCapUsd: money(s.publicDailyCapUsd, d.publicDailyCapUsd),
    userDailyCapUsd: money(s.userDailyCapUsd, d.userDailyCapUsd),
    userMessagesPerHour: count(s.userMessagesPerHour, d.userMessagesPerHour),
    userMessagesPerDay: count(s.userMessagesPerDay, d.userMessagesPerDay)
  };
}
