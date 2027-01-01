import { AIRequest, AIResult, AIRunStatus, AIUsage, AIProviderName, Sanitizer } from './types';
import { parseJsonReply, renderBlocks } from './prompt';
import { describeHttpFailure, retryAfterMs } from './providerFailure';

// The one HTTP/retry/validate loop every adapter shares. Each provider
// contributes only its URL, headers, request shape, the extractors, and
// whether its model reasons before answering — so "what counts as a retry",
// "when do we give up" and "how long may this take in total" are decided
// once, not three times with three sets of off-by-ones.

/** Minimal shape so tests can stub without constructing a real Response. */
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export type FetchLike = (url: string, init: Record<string, unknown>) => Promise<HttpResponseLike>;

export interface ProviderSpec {
  name: AIProviderName;
  model: string;
  url: string;
  /**
   * Does this model reason before answering?
   *
   * Load-bearing, not descriptive. A reasoning model spends tokens — and
   * therefore seconds — before the first character of the answer appears, so
   * two of this loop's rules flip for it: a timeout is NOT retried (the
   * second attempt would be just as slow, billed again, and would spend the
   * rest of the budget), and the per-attempt allowance is raised to
   * REASONING_ATTEMPT_MS because the configured 30s is simply the wrong
   * number for a model that may legitimately take a minute.
   */
  reasoning: boolean;
  /** `userText` is the rendered prompt; `repromptNote` is '' on the first try. */
  body(req: AIRequest, userText: string, repromptNote: string): unknown;
  extractContent(body: unknown): string | null;
  extractUsage(body: unknown): AIUsage;
  headers(apiKey: string): Record<string, string>;
  /**
   * Did the provider DECLINE on policy grounds? Returns a reason, or null.
   *
   * Optional because only some providers have it. Anthropic's safety
   * classifiers answer HTTP 200 with stop_reason 'refusal' and no usable
   * text, which without this hook would look identical to a malformed reply
   * and buy a pointless reprompt — and would then be filed in ai_runs as
   * 'schema_invalid', sending whoever reads the log looking for a parsing bug
   * that does not exist.
   */
  detectRefusal?(body: unknown): string | null;
  /**
   * Did the reply stop because it hit the output ceiling?
   *
   * Anthropic says stop_reason 'max_tokens'; chat-completions says
   * finish_reason 'length'. Truncated JSON is unparseable, so without this
   * hook it reads as a model that cannot follow instructions and earns a
   * reprompt — which produces the same truncation again at the same cost.
   * The fix is a bigger budget, not another attempt.
   */
  detectTruncation?(body: unknown): boolean;
}

export interface CallDeps {
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Overrides the overall deadline. Tests inject a small one. */
  deadlineMs?: number;
}

/** Per round: 1 initial call + 2 retries. */
const MAX_HTTP_ATTEMPTS_PER_ROUND = 3;

/**
 * Hard ceiling on provider calls across BOTH rounds.
 *
 * Without it the worst case was 2 rounds x 3 attempts = 6 calls, which at a
 * 30s per-call timeout plus backoff is ~184s — comfortably past the
 * /analyze route's maxDuration, so the platform would kill the request
 * mid-flight and leave its ai_runs row stuck in 'pending', holding the
 * lead's in-flight lock until the stale-lock sweep released it.
 */
const MAX_TOTAL_ATTEMPTS = 4;

/**
 * Overall wall-clock budget for one completion.
 *
 * ASSUMPTION: /analyze declares `maxDuration = 120` (seconds). 90s here
 * leaves a 30s margin for everything else in that request — packing the
 * knowledge budget, the ai_runs insert, scoring, the assessment write, the
 * notification, and serialising the response.
 *
 * This is a HARD bound, not a target: each attempt's own timeout is clamped
 * to the time remaining, so the loop cannot overshoot by a whole attempt.
 * If maxDuration changes, change this with it — the comment is the contract.
 */
const OVERALL_DEADLINE_MS = 90_000;

/**
 * What a single attempt on a REASONING model may use, out of the 90s.
 *
 * LATENCY ASSUMPTION, and the number to replace with measurement: a
 * sustained floor of ~80 output tokens/sec. At that rate the 6000-token
 * reasoning budget (ai.maxOutputTokens) needs ~75s in the worst case where
 * the model uses all of it. Leaves ~15s inside the deadline for a reprompt
 * round or the final bookkeeping.
 *
 * Both halves of that sum are guesses until the eval reports real p50/p95
 * latency and output-token counts per provider — see lib/ai/evalMetrics.ts.
 * If measurement says reasoning runs slower than 80 tok/s, the output budget
 * comes down; it does not get more time, because the time belongs to a
 * route the user is waiting on.
 */
const REASONING_ATTEMPT_MS = 75_000;

/**
 * The shortest attempt worth STARTING.
 *
 * Without this the loop would begin an attempt with whatever time was left —
 * 15s, say — clamp its timeout to that, and watch it abort. Three things
 * went wrong at once: the provider was billed for the tokens it generated
 * before we hung up; usageUnknown got set, so a perfectly well-understood
 * run was filed as "billed, amount unknown"; and worst, the resulting
 * 'timeout' OVERWROTE the real failure, so a reply that had been rejected by
 * the sanitizer was reported as a provider timeout and whoever read the log
 * went looking for a slow provider instead of a bad reply.
 *
 * 30s for a reasoning model, 5s otherwise: an attempt that cannot plausibly
 * produce an answer in the time left is not worth the money, and skipping it
 * preserves the diagnosis we already have.
 */
const MIN_USEFUL_ATTEMPT_MS = { reasoning: 30_000, standard: 5_000 };

/** Applied after attempt 1 and attempt 2 respectively, within a round. */
const BACKOFF_MS = [500, 1500];

/**
 * Appended on the second and final round when the first reply did not survive
 * the sanitizer. One reprompt, not a loop: if a model has produced prose
 * twice it will keep producing prose, and each further round is paid for.
 */
const REPROMPT_NOTE =
  '\n\nYour previous reply could not be parsed. Reply with JSON only — no prose, no markdown fences.';

const TRUNCATED_MESSAGE = 'output truncated at max_tokens';

function zeroUsage(): AIUsage {
  return { promptTokens: 0, completionTokens: 0 };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface AttemptOutcome {
  kind: 'ok' | 'fail';
  content?: string;
  /**
   * Present whenever the provider returned a JSON body — including refusals
   * and truncations, which are billed like any other response. Omitting them
   * would under-report spend on exactly the failures worth noticing.
   */
  usage?: AIUsage;
  status?: AIRunStatus;
  message?: string;
  retryable?: boolean;
  /** How long the provider asked us to wait before trying again. */
  waitMs?: number | null;
}

/**
 * Which HTTP failures are worth paying for again.
 *
 * 429 and 5xx are the provider's problem and usually transient. 4xx other
 * than 429 is our problem — a bad key, a model name that does not exist, a
 * malformed body — and retrying it just spends the same money to be told the
 * same thing.
 */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function attemptOnce(
  spec: ProviderSpec,
  apiKey: string,
  req: AIRequest,
  userText: string,
  repromptNote: string,
  timeoutMs: number,
  fetchImpl: FetchLike,
  now: () => number
): Promise<AttemptOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(spec.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...spec.headers(apiKey) },
      body: JSON.stringify(spec.body(req, userText, repromptNote)),
      signal: controller.signal
    });

    if (!response.ok) {
      return {
        kind: 'fail',
        status: 'provider_error',
        message: describeHttpFailure(response.status, await response.json().catch(() => null)),
        retryable: isRetryableStatus(response.status),
        waitMs: retryAfterMs(response.headers?.get('retry-after'), now())
      };
    }

    const body = await response.json();
    // Read usage first: everything below this line was billed.
    const usage = spec.extractUsage(body);

    const refusal = spec.detectRefusal ? spec.detectRefusal(body) : null;
    if (refusal) {
      return { kind: 'fail', status: 'refused', message: refusal, retryable: false, usage };
    }

    if (spec.detectTruncation && spec.detectTruncation(body)) {
      // Not retryable and not reprompted: the same budget truncates again.
      return { kind: 'fail', status: 'schema_invalid', message: TRUNCATED_MESSAGE, retryable: false, usage };
    }

    const content = spec.extractContent(body);
    if (typeof content !== 'string' || !content.trim()) {
      // Final, and deliberately not reprompted: a 200 carrying no content at
      // all is a different animal from a reply the sanitizer rejected, and a
      // model that returns nothing once returns nothing twice.
      return { kind: 'fail', status: 'schema_invalid', message: 'response contained no content', retryable: false, usage };
    }

    return { kind: 'ok', content, usage };
  } catch (error) {
    const err = error as { name?: string; message?: string };
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      return {
        kind: 'fail',
        status: 'timeout',
        message: `timed out after ${timeoutMs}ms`,
        // A reasoning model that was too slow once will be too slow again,
        // and the retry is billed for the tokens it generates before being
        // cut off a second time. Fail fast and let the caller lower the
        // output budget instead.
        retryable: !spec.reasoning
      };
    }
    // Network-level failure (DNS, reset, TLS). Transient often enough to retry.
    return { kind: 'fail', status: 'provider_error', message: err?.message || 'network error', retryable: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run one completion to a usable, sanitized object — or to a typed failure.
 *
 * Never throws. Every exit path returns an AIResult, because the caller's job
 * is to write an ai_runs row either way: a provider outage that threw would
 * leave the run row stuck in 'pending' and the lead's in-flight lock held
 * until the stale-lock sweep released it.
 */
export async function runJsonCompletion<T>(
  spec: ProviderSpec,
  apiKey: string,
  req: AIRequest,
  sanitize: Sanitizer<T>,
  deps: CallDeps = {}
): Promise<AIResult<T>> {
  const fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? (() => Date.now());
  const startedAt = now();
  const deadlineAt = startedAt + (deps.deadlineMs ?? OVERALL_DEADLINE_MS);

  const base = { provider: spec.name, model: spec.model };
  // Accumulated across every attempt and both rounds. A reply that was
  // rejected and then reprompted cost two calls, and ai_runs must say so.
  const usage: AIUsage = zeroUsage();
  let attempts = 0;
  /**
   * Set when an attempt was aborted mid-flight. The provider generated — and
   * billed — an unknown number of tokens that we never received, so the
   * honest report is "billed, amount unknown" rather than the 0 that a
   * missing response body would otherwise imply.
   *
   * An abort before the connection was established is indistinguishable from
   * one after, so this errs toward "unknown". For a spend report that is the
   * safe direction: it prompts someone to check the provider's own invoice
   * instead of quietly under-counting.
   */
  let usageUnknown = false;

  const addUsage = (part?: AIUsage) => {
    if (!part) return;
    usage.promptTokens += part.promptTokens;
    usage.completionTokens += part.completionTokens;
  };

  const finish = (
    partial: Pick<AIResult<T>, 'ok' | 'data' | 'status' | 'errorMessage'>
  ): AIResult<T> => ({
    ...partial,
    ...base,
    usage,
    usageUnknown,
    attempts,
    latencyMs: Math.max(0, now() - startedAt)
  });

  if (!apiKey) {
    return finish({ ok: false, data: null, status: 'no_key', errorMessage: `${spec.name}: no API key configured` });
  }

  const userText = renderBlocks(req.blocks);
  const minUsefulAttemptMs = spec.reasoning
    ? MIN_USEFUL_ATTEMPT_MS.reasoning
    : MIN_USEFUL_ATTEMPT_MS.standard;
  let status: AIRunStatus = 'provider_error';
  let message = 'no attempt completed';

  // Round 0 is the real call; round 1 exists only to reprompt a reply the
  // sanitizer rejected.
  for (let round = 0; round < 2; round++) {
    const repromptNote = round === 0 ? '' : REPROMPT_NOTE;
    let content: string | null = null;

    for (let tryIndex = 0; tryIndex < MAX_HTTP_ATTEMPTS_PER_ROUND; tryIndex++) {
      if (attempts >= MAX_TOTAL_ATTEMPTS) {
        return finish({ ok: false, data: null, status, errorMessage: `${message} (attempt cap reached)` });
      }

      const remaining = deadlineAt - now();
      if (remaining < minUsefulAttemptMs) {
        // Nothing has run yet, so there is no real failure to report and the
        // deadline genuinely was the problem.
        if (attempts === 0) {
          return finish({
            ok: false,
            data: null,
            status: 'timeout',
            errorMessage:
              `skipped: insufficient time for another attempt ` +
              `(${Math.max(0, remaining)}ms left, ${minUsefulAttemptMs}ms needed)`
          });
        }
        // Something HAS run. Report what actually went wrong, not the clock.
        return finish({
          ok: false,
          data: null,
          status,
          errorMessage: `${message} — skipped: insufficient time for another attempt`
        });
      }

      // A reasoning model gets REASONING_ATTEMPT_MS even when the configured
      // timeout is lower, because 30s against a 6000-token reasoning budget
      // would abort every legitimate call. Still clamped to what is left, so
      // the loop cannot overshoot the deadline by a whole attempt.
      const attemptBudget = spec.reasoning ? Math.max(req.timeoutMs, REASONING_ATTEMPT_MS) : req.timeoutMs;
      const perAttemptTimeout = Math.min(attemptBudget, remaining);

      attempts++;
      const outcome = await attemptOnce(spec, apiKey, req, userText, repromptNote, perAttemptTimeout, fetchImpl, now);
      addUsage(outcome.usage);
      if (outcome.status === 'timeout') usageUnknown = true;

      if (outcome.kind === 'ok') {
        content = outcome.content as string;
        break;
      }

      status = outcome.status as AIRunStatus;
      message = outcome.message as string;
      if (!outcome.retryable || tryIndex === MAX_HTTP_ATTEMPTS_PER_ROUND - 1) break;

      // A per-minute limit does not clear in two seconds, so a wait the
      // provider asks for replaces our own shorter one.
      const asked = outcome.waitMs ?? 0;
      const backoff = Math.max(BACKOFF_MS[tryIndex], asked);
      // Don't sleep a backoff that leaves no room for the retry it precedes.
      // Accounts for both the sleep and the minimum useful attempt after it.
      if (deadlineAt - now() - backoff < minUsefulAttemptMs) {
        return finish({
          ok: false,
          data: null,
          status,
          errorMessage: asked > BACKOFF_MS[tryIndex]
            ? `${message} — not retried: provider asked to wait ${Math.ceil(asked / 1000)}s`
            : `${message} — skipped: insufficient time for another attempt`
        });
      }
      await sleep(backoff);
    }

    // A transport-level failure is final: repeating the same request after the
    // retries are spent would only add cost.
    if (content === null) {
      return finish({ ok: false, data: null, status, errorMessage: message });
    }

    const parsed = parseJsonReply(content);
    const data = parsed === null ? null : sanitize(parsed);
    if (data !== null) {
      return finish({ ok: true, data, status: 'ok', errorMessage: '' });
    }

    status = 'schema_invalid';
    message = 'reply was not valid JSON in the expected shape';
  }

  return finish({ ok: false, data: null, status, errorMessage: message });
}
