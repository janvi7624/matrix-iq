import { describe, it, expect, afterEach } from 'vitest';
import { createProvider, resolveProvider } from '../../lib/ai/registry';
import { AI_SETTINGS_DEFAULTS } from '../../lib/ai/types';
import { anthropicSpec } from '../../lib/ai/anthropicProvider';

// Key presence is read from process.env, so each test sets exactly the keys
// it means to and the originals are restored afterwards — otherwise a stray
// real key in a developer's shell would change the outcome.

const KEYS = ['GROQ_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'] as const;
const original: Record<string, string | undefined> = {};
for (const k of KEYS) original[k] = process.env[k];

function onlyKeys(present: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(present)) process.env[k] = v;
}

afterEach(() => {
  for (const k of KEYS) {
    if (original[k] === undefined) delete process.env[k];
    else process.env[k] = original[k];
  }
});

describe('createProvider', () => {
  it('builds each named provider', () => {
    expect(createProvider('groq').name).toBe('groq');
    expect(createProvider('anthropic').name).toBe('anthropic');
    expect(createProvider('openai').name).toBe('openai');
  });

  it('reports availability from key presence', () => {
    onlyKeys({ GROQ_API_KEY: 'x' });
    expect(createProvider('groq').available()).toBe(true);
    expect(createProvider('anthropic').available()).toBe(false);
  });
});

describe('resolveProvider', () => {
  it('uses the configured provider when it has a key', () => {
    onlyKeys({ ANTHROPIC_API_KEY: 'x', GROQ_API_KEY: 'y' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' });
    expect(resolved?.provider.name).toBe('anthropic');
    expect(resolved?.substituted).toBe(false);
  });

  it('substitutes a keyed provider and SAYS SO', () => {
    onlyKeys({ GROQ_API_KEY: 'y' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: '' });
    expect(resolved?.provider.name).toBe('groq');
    expect(resolved?.substituted).toBe(true);
    expect(resolved?.reason).toContain('no API key');
  });

  it('does NOT carry ai.model onto a substitute', () => {
    // Handing 'claude-opus-5-5' to Groq would fail every call; the substitute
    // must fall back to its own default model.
    onlyKeys({ GROQ_API_KEY: 'y' });
    const resolved = resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'anthropic', model: 'claude-opus-5-5' });
    expect(resolved?.provider.name).toBe('groq');
    expect(resolved?.provider.model).not.toBe('claude-opus-5-5');
  });

  it('returns null when nothing has a key', () => {
    onlyKeys({});
    expect(resolveProvider({ ...AI_SETTINGS_DEFAULTS, provider: 'groq', model: '' })).toBeNull();
  });
});

describe('anthropic request shape', () => {
  const spec = anthropicSpec();
  const req = {
    system: 'sys',
    blocks: [{ label: 'Lead', content: 'text' }],
    maxTokens: 777,
    temperature: 0.4,
    timeoutMs: 1000,
    dataClass: 'fixture' as const
  };

  it('OMITS temperature — this model rejects it with a 400', () => {
    const body = spec.body(req, 'rendered', '') as Record<string, unknown>;
    expect('temperature' in body).toBe(false);
    expect('top_p' in body).toBe(false);
    expect(body.max_tokens).toBe(777);
    expect(body.system).toBe('sys');
  });

  it('sends the version header and the key as x-api-key, not a bearer token', () => {
    const headers = spec.headers('secret');
    expect(headers['x-api-key']).toBe('secret');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(headers.Authorization).toBeUndefined();
  });

  it('finds the text block instead of trusting content[0]', () => {
    // Thinking is always on for this model, so content[0] is routinely a
    // thinking block — content[0].text would be undefined.
    const body = {
      content: [
        { type: 'thinking', thinking: 'considering…' },
        { type: 'text', text: '{"ok":true}' }
      ]
    };
    expect(spec.extractContent(body)).toBe('{"ok":true}');
  });

  it('reads input_tokens/output_tokens, not prompt_tokens', () => {
    expect(spec.extractUsage({ usage: { input_tokens: 10, output_tokens: 3 } })).toEqual({
      promptTokens: 10,
      completionTokens: 3
    });
    expect(spec.extractUsage({ usage: { prompt_tokens: 10 } })).toEqual({ promptTokens: 0, completionTokens: 0 });
  });

  it('detects a policy refusal, which arrives as HTTP 200', () => {
    expect(spec.detectRefusal?.({ stop_reason: 'end_turn' })).toBeNull();
    const reason = spec.detectRefusal?.({
      stop_reason: 'refusal',
      stop_details: { category: 'cyber', explanation: 'nope' }
    });
    expect(reason).toContain('cyber');
    expect(reason).toContain('nope');
  });
});
