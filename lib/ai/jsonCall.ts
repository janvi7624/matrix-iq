import { AIRequest, AIResult, AIRunStatus, AIUsage, AIProviderName, Sanitizer } from './types';
import { parseJsonReply, renderBlocks } from './prompt';

// The one HTTP/retry/validate loop every adapter shares. Each provider
// contributes only its URL, headers, request shape and two extractors — so
// "what counts as a retry" and "when do we give up" are decided once, not
// three times with three sets of off-by-ones.

/** Minimal shape so tests can stub without constructing a real Response. */
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (url: string, init: Record<string, unknown>) => Promise<HttpResponseLike>;

export interface ProviderSpec {
  name: AIProviderName;
  model: string;
  url: string;
  headers(apiKey: string): Record<string, string>;
  /** `userText` is the rendered prompt; `repromptNote` is '' on the first try. */
  body(req: AIRequest, userText: string, repromptNote: string): unknown;
  extractContent(body: unknown): string | null;
  extractUsage(body: unknown): AIUsage;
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
}

export interface CallDeps {
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** 1 initial call + 2 retries. */
const MAX_HTTP_ATTEMPTS = 3;
/** Applied after attempt 1 and attempt 2 respectively. */
const BACKOFF_MS = [500, 1500];

/**
 * Appended on the second and final round when the first reply did not survive
 * the sanitizer. One reprompt, not a loop: if a model has produced prose
 * twice it will keep producing prose, and each further round is paid for.
 */
const REPROMPT_NOTE =
  '\n\nYour previous reply could not be parsed. Reply with JSON only — no prose, no markdown fences.';

const ZERO_USAGE: AIUsage = { promptTokens: 0, completionTokens: 0 };

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface AttemptOutcome {
  kind: 'ok' | 'fail';
  content?: string;
  usage?: AIUsage;
  status?: AIRunStatus;
  message?: string;
  retryable?: boolean;
}

/**
 * Which HTTP failures are worth paying for again.
 *
 * 429 and 5xx are the provider's problem and usually transient. 4xx other
 * than 429 is our problem — a bad key, a model name that does not exist, a
 * malformed body — and retrying it just spends the same money to be told the
 * same thing. A timeout is retried once because a cold model load is a real
 * and recoverable cause.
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
  fetchImpl: FetchLike
): Promise<AttemptOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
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
        message: `HTTP ${response.status}`,
        retryable: isRetryableStatus(response.status)
      };
    }

    const body = await response.json();

    const refusal = spec.detectRefusal ? spec.detectRefusal(body) : null;
    if (refusal) {
      return { kind: 'fail', status: 'refused', message: refusal, retryable: false };
    }

    const content = spec.extractContent(body);
    if (typeof content !== 'string' || !content.trim()) {
      // Final, and deliberately not reprompted: a 200 carrying no content at
      // all is a different animal from a reply the sanitizer rejected, and a
      // model that returns nothing once returns nothing twice.
      return { kind: 'fail', status: 'schema_invalid', message: 'response contained no content', retryable: false };
    }
    return { kind: 'ok', content, usage: spec.extractUsage(body) };
  } catch (error) {
    const err = error as { name?: string; message?: string };
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      return { kind: 'fail', status: 'timeout', message: `timed out after ${req.timeoutMs}ms`, retryable: true };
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

  const base = { provider: spec.name, model: spec.model };
  const finish = (
    partial: Pick<AIResult<T>, 'ok' | 'data' | 'status' | 'errorMessage'>,
    usage: AIUsage,
    attempts: number
  ): AIResult<T> => ({ ...partial, ...base, usage, attempts, latencyMs: Math.max(0, now() - startedAt) });

  if (!apiKey) {
    return finish(
      { ok: false, data: null, status: 'no_key', errorMessage: `${spec.name}: no API key configured` },
      ZERO_USAGE,
      0
    );
  }

  const userText = renderBlocks(req.blocks);
  let attempts = 0;
  let usage: AIUsage = ZERO_USAGE;
  let status: AIRunStatus = 'provider_error';
  let message = 'no attempt completed';

  // Round 0 is the real call; round 1 exists only to reprompt a reply the
  // sanitizer rejected.
  for (let round = 0; round < 2; round++) {
    const repromptNote = round === 0 ? '' : REPROMPT_NOTE;
    let content: string | null = null;

    for (let tryIndex = 0; tryIndex < MAX_HTTP_ATTEMPTS; tryIndex++) {
      attempts++;
      const outcome = await attemptOnce(spec, apiKey, req, userText, repromptNote, fetchImpl);

      if (outcome.kind === 'ok') {
        content = outcome.content as string;
        usage = outcome.usage as AIUsage;
        break;
      }

      status = outcome.status as AIRunStatus;
      message = outcome.message as string;
      if (!outcome.retryable || tryIndex === MAX_HTTP_ATTEMPTS - 1) break;
      await sleep(BACKOFF_MS[tryIndex]);
    }

    // A transport-level failure is final: repeating the same request after the
    // retries are spent would only add cost.
    if (content === null) {
      return finish({ ok: false, data: null, status, errorMessage: message }, usage, attempts);
    }

    const parsed = parseJsonReply(content);
    const data = parsed === null ? null : sanitize(parsed);
    if (data !== null) {
      return finish({ ok: true, data, status: 'ok', errorMessage: '' }, usage, attempts);
    }

    status = 'schema_invalid';
    message = 'reply was not valid JSON in the expected shape';
  }

  return finish({ ok: false, data: null, status, errorMessage: message }, usage, attempts);
}
