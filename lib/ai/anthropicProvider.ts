import { AIProvider, AIRequest, AIResult, AIUsage, Sanitizer } from './types';
import { CallDeps, ProviderSpec, runJsonCompletion } from './jsonCall';

// Anthropic Messages API adapter.
//
// RAW HTTP, NOT @anthropic-ai/sdk — a deliberate choice, not an oversight.
// Three reasons, in order: "no new dependencies" was an explicit decision for
// this phase; this layer exists to put three providers behind ONE interface,
// and an SDK for one of them would mean two shapes of client and two sets of
// error semantics to reason about; and the eval runs all three through the
// same path, which is only a fair comparison if they share a transport.
// If the SDK is approved later this file is the only one that changes.

/**
 * Pinned. The newer 2026-10-21 version rejects temperature/top_p/top_k on
 * EVERY model, so moving to it is a decision with code consequences rather
 * than a version bump — see shared/api-version-migration.md. Pinning means a
 * future API change cannot alter behaviour under us.
 */
const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

/**
 * Default model. Opus 5.5 is the current, most capable Opus.
 *
 * Overridable from appConfig (ai.model) because lead analysis is a
 * high-volume extraction task where a cheaper model may well score the same
 * in the eval — but that is a measurement to make, not an assumption to bake
 * in, so the capable model is the default and the eval gets to argue it down.
 */
const DEFAULT_MODEL = 'claude-opus-5-5';

/**
 * Thinking is always on for this model and cannot be disabled — effort is
 * the only control, and its default is 'medium'. Set explicitly to 'low':
 * this is structured extraction against supplied knowledge, not a reasoning
 * problem, and effort is the first thing to turn down on a task that runs
 * per lead.
 */
const DEFAULT_EFFORT = 'low';

interface AnthropicBody {
  model: string;
  max_tokens: number;
  system: string;
  messages: { role: 'user'; content: string }[];
  output_config: { effort: string };
}

/**
 * Pull the text out of a Messages response.
 *
 * MUST search content[] by type rather than taking content[0]. With thinking
 * always on, the first block is frequently a thinking block, and
 * `content[0].text` would be undefined — a bug that surfaces as "the model
 * returned nothing" on exactly the model we intend to use in production.
 */
function extractAnthropicText(body: unknown): string | null {
  const blocks = (body as { content?: unknown })?.content;
  if (!Array.isArray(blocks)) return null;
  const parts: string[] = [];
  for (const block of blocks) {
    const b = block as { type?: unknown; text?: unknown };
    if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.length ? parts.join('\n') : null;
}

/**
 * A policy decline arrives as HTTP 200 with stop_reason 'refusal' and a
 * stop_details category — never as an error status. Checking stop_reason
 * before reading content is required, not defensive.
 */
function detectAnthropicRefusal(body: unknown): string | null {
  const res = body as { stop_reason?: unknown; stop_details?: { category?: unknown; explanation?: unknown } };
  if (res?.stop_reason !== 'refusal') return null;
  const category = typeof res.stop_details?.category === 'string' ? res.stop_details.category : 'unspecified';
  const explanation = typeof res.stop_details?.explanation === 'string' ? res.stop_details.explanation : '';
  return `anthropic declined this request (category: ${category})${explanation ? `: ${explanation}` : ''}`;
}

function extractAnthropicUsage(body: unknown): AIUsage {
  const usage = (body as { usage?: { input_tokens?: unknown; output_tokens?: unknown } })?.usage;
  return {
    promptTokens: typeof usage?.input_tokens === 'number' ? usage.input_tokens : 0,
    completionTokens: typeof usage?.output_tokens === 'number' ? usage.output_tokens : 0
  };
}

export function anthropicSpec(model = DEFAULT_MODEL, effort = DEFAULT_EFFORT): ProviderSpec {
  return {
    name: 'anthropic',
    model,
    url: ANTHROPIC_URL,
    // Thinking is always on for this family and cannot be disabled, so every
    // call reasons before answering. Timeouts are therefore not retried.
    reasoning: true,
    headers: (apiKey) => ({
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION
    }),
    body: (req: AIRequest, userText: string, repromptNote: string): AnthropicBody => ({
      model,
      max_tokens: req.maxTokens,
      system: req.system,
      messages: [{ role: 'user', content: `${userText}${repromptNote}` }],
      // NO `temperature`. This model rejects temperature/top_p/top_k with a
      // 400 — the determinism knob the other two adapters use does not exist
      // here, so prompt and sanitizer carry that weight instead.
      output_config: { effort }
    }),
    extractContent: extractAnthropicText,
    extractUsage: extractAnthropicUsage,
    detectRefusal: detectAnthropicRefusal,
    // stop_reason 'max_tokens' means the reply was cut off. Truncated JSON is
    // unparseable, so without this it reads as a model that cannot follow
    // instructions and earns a reprompt that truncates identically.
    detectTruncation: (body) => (body as { stop_reason?: unknown })?.stop_reason === 'max_tokens'
  };
}

export function createAnthropicProvider(options?: { model?: string; effort?: string; deps?: CallDeps }): AIProvider {
  const spec = anthropicSpec(options?.model || DEFAULT_MODEL, options?.effort || DEFAULT_EFFORT);
  return {
    name: 'anthropic',
    model: spec.model,
    available: () => Boolean(process.env.ANTHROPIC_API_KEY),
    complete<T>(req: AIRequest, sanitize: Sanitizer<T>): Promise<AIResult<T>> {
      return runJsonCompletion(spec, process.env.ANTHROPIC_API_KEY || '', req, sanitize, options?.deps);
    }
  };
}
