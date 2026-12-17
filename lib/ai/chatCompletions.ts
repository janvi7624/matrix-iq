import { AIProvider, AIProviderName, AIRequest, AIResult, AIUsage, Sanitizer } from './types';
import { CallDeps, ProviderSpec, runJsonCompletion } from './jsonCall';

// Groq and OpenAI share this file, where Anthropic has its own.
//
// Step B listed three separate adapter files; this is a deliberate departure.
// These two speak the SAME wire format — /chat/completions, a messages array,
// choices[0].message.content, usage.prompt_tokens — so separate files would
// have been the same forty lines twice, which is how two adapters drift apart
// and only one of them gets a bug fixed. Anthropic stays separate because its
// request and response genuinely differ (system as a top-level field,
// content[] blocks, input_tokens, no temperature).

interface ChatCompletionsBody {
  model: string;
  messages: { role: 'system' | 'user'; content: string }[];
  temperature: number;
  max_tokens: number;
  // Reasoning models only (gpt-oss): how long to think before answering.
  // 'low' — extraction into a fixed JSON shape needs little deliberation,
  // and every reasoning token is billed and counted as output.
  reasoning_effort?: 'low' | 'medium' | 'high';
}

function extractChatContent(body: unknown): string | null {
  const choice = (body as { choices?: unknown[] })?.choices?.[0];
  const content = (choice as { message?: { content?: unknown } })?.message?.content;
  return typeof content === 'string' ? content : null;
}

function extractChatUsage(body: unknown): AIUsage {
  const usage = (body as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } })?.usage;
  return {
    promptTokens: typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : 0,
    completionTokens: typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : 0
  };
}

function chatCompletionsSpec(
  name: AIProviderName,
  model: string,
  url: string,
  reasoning: boolean
): ProviderSpec {
  return {
    name,
    model,
    url,
    reasoning,
    headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
    body: (req: AIRequest, userText: string, repromptNote: string): ChatCompletionsBody => ({
      model,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: `${userText}${repromptNote}` }
      ],
      temperature: req.temperature,
      max_tokens: req.maxTokens,
      ...(reasoning ? { reasoning_effort: 'low' as const } : {})
    }),
    extractContent: extractChatContent,
    extractUsage: extractChatUsage,
    // The chat-completions spelling of the same thing Anthropic calls
    // stop_reason 'max_tokens'.
    detectTruncation: (body) => {
      const choice = (body as { choices?: unknown[] })?.choices?.[0];
      return (choice as { finish_reason?: unknown })?.finish_reason === 'length';
    }
    // No detectRefusal: neither provider signals a policy decline in-band the
    // way Anthropic's stop_reason does. A refusal from these arrives as
    // ordinary prose, which the sanitizer rejects — reported as
    // schema_invalid, which is the honest description of what was observed.
  };
}

/**
 * Groq — the free tier, and therefore the default for development and the
 * whole eval phase.
 *
 * gpt-oss-120b carried over from lib/aiFeedbackSuggestions.ts, where it was
 * chosen against the live /v1/models list for this account as the free-tier
 * model with the best instruction-following on a JSON-only task. Its quality
 * on Gujarati and Hindi is UNVERIFIED — that is one of the things the eval
 * exists to answer, not something to assume.
 */
const GROQ_MODEL = 'openai/gpt-oss-120b';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

export function createGroqProvider(options?: { model?: string; deps?: CallDeps }): AIProvider {
  // gpt-oss-120b reasons before answering, so it gets the reasoning rules:
  // a longer per-attempt allowance and no retry on timeout.
  const spec = chatCompletionsSpec('groq', options?.model || GROQ_MODEL, GROQ_URL, true);
  return {
    name: 'groq',
    model: spec.model,
    available: () => Boolean(process.env.GROQ_API_KEY),
    complete<T>(req: AIRequest, sanitize: Sanitizer<T>): Promise<AIResult<T>> {
      return runJsonCompletion(spec, process.env.GROQ_API_KEY || '', req, sanitize, options?.deps);
    }
  };
}

const OPENAI_MODEL = 'gpt-4.1-mini';
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

/**
 * Third provider, present so the eval has a non-Anthropic paid comparison.
 * The model name is a config default rather than a researched choice — set
 * ai.model deliberately before reading anything into its eval numbers.
 */
export function createOpenAIProvider(options?: { model?: string; deps?: CallDeps }): AIProvider {
  // gpt-4.1-mini does not reason before answering, so a timeout here is
  // worth one retry and the configured timeout is the right allowance.
  const spec = chatCompletionsSpec('openai', options?.model || OPENAI_MODEL, OPENAI_URL, false);
  return {
    name: 'openai',
    model: spec.model,
    available: () => Boolean(process.env.OPENAI_API_KEY),
    complete<T>(req: AIRequest, sanitize: Sanitizer<T>): Promise<AIResult<T>> {
      return runJsonCompletion(spec, process.env.OPENAI_API_KEY || '', req, sanitize, options?.deps);
    }
  };
}
