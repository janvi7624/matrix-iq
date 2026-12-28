import { AIDataClass, AIProvider, AIProviderName, AIRequest, AIResult, AiSettings, Sanitizer } from './types';

// The two policy rules that are enforced here rather than remembered.
//
// CHANGE D — real customer text may reach only an approved provider.
// CHANGE F — the scheduled eval may not spend money unless told it may.
//
// Both were asked for as CONFIG, explicitly not as convention, because a
// convention is a sentence in a comment that the fourteenth call site has
// never read. Everything in this file is a pure function over AiSettings, so
// the rules can be tested exhaustively without a provider, a database or a
// network — and guardedComplete() below is the single door every call goes
// through, so there is no "forgot to check" path.

/** Providers that cost money per call. Groq's free tier is the exception. */
const PAID_PROVIDERS: readonly AIProviderName[] = ['anthropic', 'openai'] as const;

export const FREE_EVAL_PROVIDER: AIProviderName = 'groq';

export interface PolicyVerdict {
  allowed: boolean;
  /** Always populated — on refusal this is what lands in ai_runs.error_message. */
  reason: string;
}

export function isPaidProvider(provider: AIProviderName): boolean {
  return PAID_PROVIDERS.includes(provider);
}

/**
 * CHANGE D. May this provider see this class of data?
 *
 * 'fixture' is unconditionally allowed: a hand-written or anonymised record
 * is not anyone's personal data, which is the entire reason the eval can run
 * on Groq's free tier at all.
 *
 * 'real_lead' requires the provider to be named in
 * ai.realLeadDataApprovedProviders, which defaults to EMPTY. That default is
 * the point of the whole mechanism: on a fresh config no provider may receive
 * a customer's words, including the one configured as ai.provider, so the
 * failure mode of forgetting to configure this is "nothing runs" rather than
 * "everything runs and the data has already left".
 */
/**
 * Chatbot classes may NEVER reach these providers, whatever an admin puts in
 * a list. Groq is the free eval provider: invented fixtures only.
 */
export const CHAT_HARD_BLOCKED_PROVIDERS: readonly AIProviderName[] = ['groq'] as const;

export type ApprovalSettings = Pick<AiSettings, 'realLeadDataApprovedProviders'> &
  Partial<Pick<AiSettings, 'publicChatApprovedProviders' | 'internalChatApprovedProviders'>> & {
    /** HR → Hiring's own list (lib/hiring/settingsStore.ts). Not part of AiSettings: it is HR's call, per organization. */
    candidateDataApprovedProviders?: AIProviderName[];
  };

export function providerAllowedForDataClass(
  provider: AIProviderName,
  dataClass: AIDataClass,
  settings: ApprovalSettings
): PolicyVerdict {
  if (dataClass === 'fixture') {
    return { allowed: true, reason: '' };
  }

  if (dataClass === 'public_chat' || dataClass === 'internal_chat') {
    if (CHAT_HARD_BLOCKED_PROVIDERS.includes(provider)) {
      return { allowed: false, reason: `${provider} may never receive chatbot data (${dataClass}).` };
    }
    // Independent lists: a lead-analysis approval approves nothing here.
    const approved = (dataClass === 'public_chat' ? settings.publicChatApprovedProviders : settings.internalChatApprovedProviders) || [];
    if (approved.includes(provider)) return { allowed: true, reason: '' };
    return { allowed: false, reason: `${provider} is not approved for ${dataClass}.` };
  }

  if (dataClass === 'candidate_resume') {
    // A real person's CV: same hard block as chat — Groq is for invented fixtures only.
    if (CHAT_HARD_BLOCKED_PROVIDERS.includes(provider)) {
      return { allowed: false, reason: `${provider} may never receive candidate data.` };
    }
    // Its own list: approving lead analysis or chat approves nothing here.
    if ((settings.candidateDataApprovedProviders || []).includes(provider)) return { allowed: true, reason: '' };
    return { allowed: false, reason: `${provider} is not approved to receive candidate resumes. Approve it in Hiring → Settings.` };
  }

  const approved = settings.realLeadDataApprovedProviders || [];
  if (approved.includes(provider)) {
    return { allowed: true, reason: '' };
  }

  return {
    allowed: false,
    reason:
      `${provider} is not approved to receive real lead data. ` +
      (approved.length
        ? `Approved: ${approved.join(', ')}.`
        : 'No provider is approved yet — add one in AI Settings before analysing real leads.')
  };
}

/**
 * CHANGE F. Which provider may the SCHEDULED eval use?
 *
 * Defaults to forcing Groq. A cron job is the one caller nobody is watching
 * when it runs, so it is the one that must not be able to quietly bill a paid
 * provider across 30–50 fixtures on every firing. `forced` is returned rather
 * than silently swapped so the caller can log that a substitution happened.
 */
export function providerForEval(
  settings: Pick<AiSettings, 'provider' | 'evalPaidProvidersEnabled'>
): { provider: AIProviderName; forced: boolean; reason: string } {
  const requested = settings.provider;

  if (!isPaidProvider(requested)) {
    return { provider: requested, forced: false, reason: '' };
  }

  if (settings.evalPaidProvidersEnabled) {
    return { provider: requested, forced: false, reason: '' };
  }

  return {
    provider: FREE_EVAL_PROVIDER,
    forced: true,
    reason: `scheduled eval forced from ${requested} to ${FREE_EVAL_PROVIDER}: paid providers are not enabled for the eval`
  };
}

/**
 * Is the feature on for this department?
 *
 * Both switches must be true. The master flag alone being enough would mean
 * turning the feature on for a pilot department turned it on for everybody.
 */
export function aiEnabledForDepartment(
  settings: Pick<AiSettings, 'enabled' | 'enabledDepartmentIds'> & Partial<Pick<AiSettings, 'allDepartments'>>,
  departmentId: string | null | undefined
): boolean {
  if (!settings.enabled) return false;
  if (settings.allDepartments) return true;
  if (!departmentId) return false;
  return (settings.enabledDepartmentIds || []).includes(departmentId);
}

/** A refusal shaped like any other result, so callers have one code path. */
export function refusedResult<T>(provider: string, model: string, reason: string): AIResult<T> {
  return {
    ok: false,
    data: null,
    status: 'refused',
    usage: { promptTokens: 0, completionTokens: 0 },
    // Nothing was sent, so 0 is the truth here, not an unknown.
    usageUnknown: false,
    latencyMs: 0,
    provider,
    model,
    errorMessage: reason,
    attempts: 0
  };
}

/**
 * The only way the rest of the app should call a provider.
 *
 * Checks policy BEFORE the provider is touched, so a refusal costs nothing
 * and — more to the point — a refusal means the data never left the process.
 * A check performed inside the adapter, after the body had been assembled,
 * would be a check performed too late to matter.
 */
export async function guardedComplete<T>(
  provider: AIProvider,
  req: AIRequest,
  sanitize: Sanitizer<T>,
  settings: ApprovalSettings
): Promise<AIResult<T>> {
  const verdict = providerAllowedForDataClass(provider.name, req.dataClass, settings);
  if (!verdict.allowed) {
    return refusedResult<T>(provider.name, provider.model, verdict.reason);
  }
  return provider.complete(req, sanitize);
}
