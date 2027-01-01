// An organization's own AI keys for its staff chatbot: the parts the browser
// may import. Storage and use: orgAiKeys.ts.

export const ORG_AI_PROVIDERS = ['openai', 'anthropic'] as const;
export type OrgAiProvider = (typeof ORG_AI_PROVIDERS)[number];

/** What a screen may know about a stored key. Never the key, nor any part of it. */
export interface OrgAiKeyInfo {
  provider: OrgAiProvider;
  addedAt: string;
  addedBy: string;
}

/** Why `key` cannot be this provider's API key, or null. */
export function orgAiKeyProblem(provider: OrgAiProvider, key: string): string | null {
  if (!key) return 'Enter the API key.';
  if (!/^sk-[\w-]{20,400}$/.test(key)) return 'This does not look like an API key. It starts with “sk-” and has no spaces.';
  const anthropic = key.startsWith('sk-ant-');
  if (provider === 'openai' && anthropic) return 'This is an Anthropic key. Choose Anthropic, or enter an OpenAI key.';
  if (provider === 'anthropic' && !anthropic) return 'This is not an Anthropic key. Anthropic keys start with “sk-ant-”.';
  return null;
}
