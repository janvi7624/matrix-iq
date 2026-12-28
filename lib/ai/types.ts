import { CHAT_SETTINGS_DEFAULTS, type ChatSettings } from './chatSettings';
// The AI provider abstraction — one interface, three adapters.
//
// Generalized from lib/aiFeedbackSuggestions.ts, which already had the right
// instincts (AbortController timeout, never throw, caller-supplied sanitizer,
// strip the code fences the model emits despite being told not to). What it
// lacked, and what ai_runs needs, is usage/latency/status reporting and
// retries — so the null-or-value return becomes a typed result that carries
// those, and a caller that only wants the old behaviour collapses it with
// `result.data`.

export type AIProviderName = 'groq' | 'anthropic' | 'openai';

export const AI_PROVIDER_NAMES: readonly AIProviderName[] = ['groq', 'anthropic', 'openai'] as const;

/**
 * Mirrors ai_runs.status exactly, including 'pending' — the row is INSERTed
 * before the provider is called, so the lifecycle starts there and the
 * provider layer reports one of the terminal values.
 *
 *   ok             usable, sanitized output
 *   timeout        the request outlived req.timeoutMs
 *   provider_error non-retryable HTTP failure, or retries exhausted
 *   schema_invalid replied, but never in a shape the sanitizer accepted
 *   refused        policy said this call must not happen (see dataClass)
 *   no_key         the adapter has no API key configured
 *   internal_error OUR exception, not the provider's — a dropped connection
 *                  in a store, a constraint violation, a bug. Distinct from
 *                  provider_error on purpose: blaming the provider for our
 *                  own throw sends the next reader of the log to the wrong
 *                  place entirely.
 */
export type AIRunStatus =
  | 'pending'
  | 'ok'
  | 'timeout'
  | 'provider_error'
  | 'schema_invalid'
  | 'refused'
  | 'no_key'
  | 'internal_error';

/**
 * What KIND of data this request carries. Required, and deliberately not
 * defaulted.
 *
 * This is the type-level half of the rule that no real customer text reaches
 * an unapproved provider; lib/ai/providerPolicy.ts is the runtime half. A
 * default would make the safe case the one you have to remember, which is
 * exactly the kind of discipline that fails silently the first time somebody
 * adds a new call site.
 *
 *   fixture    hand-written or anonymised — eval sets, tests, seed data
 *   real_lead  anything derived from the leads table or a real conversation
 */
// 'public_chat'  — website visitor text + approved public knowledge (chatbot public mode).
// 'internal_chat' — real MatrixIQ records read by chatbot tools (user mode).
// Each class has its OWN approval list; approving one never approves another.
// 'candidate_resume' — a job applicant's CV and application (HR → Hiring).
//   Approved per organization in Hiring Settings, never by any other list.
export type AIDataClass = 'fixture' | 'real_lead' | 'public_chat' | 'internal_chat' | 'candidate_resume';

export interface AIPromptBlock {
  /** Short name, shown to the model as the block's heading. */
  label: string;
  content: string;
  /**
   * True for anything a customer wrote. Untrusted blocks are fenced, labelled
   * as data, and have fence-lookalike sequences stripped from their content
   * so a block cannot close its own fence and escape into the instructions.
   */
  untrusted?: boolean;
}

export interface AIRequest {
  system: string;
  blocks: AIPromptBlock[];
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
  dataClass: AIDataClass;
}

export interface AIUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface AIResult<T> {
  ok: boolean;
  /** Null unless ok — a sanitizer that rejected the reply yields no data. */
  data: T | null;
  status: AIRunStatus;
  /**
   * Provider-REPORTED counts where the response supplies them, zeroes where
   * it does not. Never the char/4 heuristic: that is for pre-flight budget
   * decisions only, and billing off an estimate would be wrong by ~15% on
   * English and worse on Gujarati, where one character is often several
   * tokens.
   */
  usage: AIUsage;
  /**
   * True when an attempt was aborted mid-flight, so the provider generated
   * and billed tokens we never received.
   *
   * Without this, an aborted call reports usage 0 — which reads as "free" in
   * a spend report when it was anything but. ai_runs stores it so the report
   * can say "billed, amount unknown" and prompt somebody to reconcile
   * against the provider's own invoice, rather than quietly under-counting.
   */
  usageUnknown: boolean;
  latencyMs: number;
  provider: string;
  model: string;
  errorMessage: string;
  /** Provider calls actually made, retries included. */
  attempts: number;
}

/** Validates and narrows a parsed JSON reply, or returns null to reject it. */
export type Sanitizer<T> = (raw: unknown) => T | null;

export interface AIProvider {
  readonly name: AIProviderName;
  readonly model: string;
  /** Key presence. The per-adapter half of the feature flag. */
  available(): boolean;
  /** Never throws. Always resolves to a result. */
  complete<T>(req: AIRequest, sanitize: Sanitizer<T>): Promise<AIResult<T>>;
}

/** Per-million-token rates, read from appConfig — never hard-coded. */
export interface AIPricing {
  inputPerMTok: number;
  outputPerMTok: number;
}

/**
 * The ai.* slice of appConfigStore. Flags live here rather than in env
 * because they are operational decisions an admin makes per department, not
 * deployment facts — only the API keys stay in env.
 */
export interface AiSettings {
  enabled: boolean;
  enabledDepartmentIds: string[];
  /** On: every lead can be analysed, whatever its department — including a lead with none. */
  allDepartments: boolean;
  provider: AIProviderName;
  model: string;
  pricing: Partial<Record<AIProviderName, AIPricing>>;
  knowledgeTokenBudget: number;
  maxOutputTokens: number;
  timeoutMs: number;
  storeRawPrompts: boolean;
  retentionDays: number;
  /**
   * Providers cleared to receive REAL lead data. Empty by default, so the
   * answer to "may this provider see a customer's words" starts as no for
   * every provider including Groq, and becomes yes only when somebody says
   * so in Settings. See lib/ai/providerPolicy.ts.
   */
  realLeadDataApprovedProviders: AIProviderName[];
  /** Providers cleared for chatbot PUBLIC mode. Empty by default. Groq is refused in code regardless. */
  publicChatApprovedProviders: AIProviderName[];
  /** Providers cleared for chatbot USER mode (real records). Empty by default. Groq is refused in code regardless. */
  internalChatApprovedProviders: AIProviderName[];
  /** Chatbot switches (lib/ai/chatSettings.ts). All off by default. */
  chat: ChatSettings;
  /**
   * Whether the scheduled eval may spend money. False keeps /api/cron/ai-eval
   * on Groq's free tier regardless of what else is configured.
   */
  evalPaidProvidersEnabled: boolean;
  /**
   * Rupees per US dollar, for SHOWING AI spend in INR. Providers bill in USD
   * and cost_usd stays the stored truth; this is display-only, set by an
   * admin in AI Settings to match the card's billing rate.
   */
  usdToInrRate: number;
}

export const AI_SETTINGS_DEFAULTS: AiSettings = {
  enabled: false,
  usdToInrRate: 95,
  enabledDepartmentIds: [],
  allDepartments: false,
  provider: 'groq',
  model: '',
  pricing: {},
  knowledgeTokenBudget: 6000,
  // 6000. Both production candidates are REASONING models — thinking is
  // always on and undisableable on Opus 5.5, gpt-oss-120b reasons too — and
  // those tokens count against max_tokens, so the original 1200 would be
  // eaten by reasoning and truncate before any answer appeared.
  //
  // But a ceiling is NOT free once a deadline exists, which is where 16000
  // was wrong: tokens take time to generate, and the route has 90s total.
  // LATENCY ASSUMPTION: a sustained floor of ~80 output tokens/sec, so 6000
  // tokens is ~75s worst case — exactly REASONING_ATTEMPT_MS in jsonCall.ts.
  // 16000 at that rate would be ~200s, which no per-attempt timeout inside a
  // 90s budget can accommodate: every call that actually used the budget
  // would be aborted after being billed.
  //
  // Configurable because it is a guess until the eval reports real p50/p95
  // latency and output tokens per provider. If measurement says reasoning
  // runs slower than 80 tok/s, this number comes down — it does not get more
  // time, because the time belongs to a route a salesperson is waiting on.
  maxOutputTokens: 6000,
  timeoutMs: 30000,
  storeRawPrompts: false,
  retentionDays: 90,
  realLeadDataApprovedProviders: [],
  publicChatApprovedProviders: [],
  internalChatApprovedProviders: [],
  chat: CHAT_SETTINGS_DEFAULTS,
  evalPaidProvidersEnabled: false
};

export function isAIProviderName(value: unknown): value is AIProviderName {
  return typeof value === 'string' && (AI_PROVIDER_NAMES as readonly string[]).includes(value);
}
