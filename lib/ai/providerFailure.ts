// What may be written to ai_runs about a provider call that failed.
//
// A provider's error text can quote the prompt back, so it is never kept.
// Only the HTTP status and words from the fixed lists below get out: a value
// that is not on a list is dropped, not cleaned.

const KNOWN_CODES = new Set([
  // OpenAI and Groq
  'invalid_request_error', 'unsupported_parameter', 'unsupported_value', 'invalid_value', 'missing_required_parameter',
  'model_not_found', 'context_length_exceeded', 'request_too_large', 'json_validate_failed', 'content_policy_violation',
  'insufficient_quota', 'rate_limit_exceeded', 'invalid_api_key', 'server_error', 'service_unavailable',
  // Groq names the limit that was reached in error.type
  'tokens', 'requests',
  // Anthropic
  'authentication_error', 'permission_error', 'billing_error', 'not_found_error', 'rate_limit_error', 'api_error', 'overloaded_error'
]);

const KNOWN_PARAMS = new Set([
  'model', 'messages', 'tools', 'tool_choice', 'reasoning_effort', 'temperature', 'max_tokens', 'max_completion_tokens', 'stream_options'
]);

/** "HTTP 400 · invalid_request_error · reasoning_effort". Always starts with "HTTP <status>". */
export function describeHttpFailure(status: number, body: unknown): string {
  const error = (body as { error?: { type?: unknown; code?: unknown; param?: unknown } } | null)?.error;
  const words = [error?.type, error?.code].filter((v): v is string => typeof v === 'string' && KNOWN_CODES.has(v));
  if (typeof error?.param === 'string' && KNOWN_PARAMS.has(error.param)) words.push(error.param);
  return [`HTTP ${status}`, ...new Set(words)].join(' · ');
}

/** Is this errorMessage a "too many requests" refusal? */
export const isRateLimitMessage = (message: string): boolean => /^HTTP 429\b/.test(message);

/** The wait a provider asks for in its retry-after header (seconds, or a date), in ms. Null when absent or unreadable. */
export function retryAfterMs(value: string | null | undefined, now: number): number | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.ceil(Number(raw) * 1000);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}
