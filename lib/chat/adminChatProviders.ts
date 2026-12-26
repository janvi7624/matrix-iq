import { z } from 'zod';
import { pricingFor } from '../ai/chat/cost';
import type { AIProviderName, AiSettings } from '../ai/types';
import { CHAT_PROVIDER_LABEL } from './providerDisclosure';
import { providerGaps, REAL_CHAT_PROVIDERS, type ProviderGap, type RealChatProviderName } from './user/providers';

// Admin > AI > Settings > Chat provider. Which provider may receive chat data,
// with which model, order and price. API keys are never read into a response:
// only whether the server has one.

const Provider = z.enum(['anthropic', 'openai']); // no Groq: it may never receive chat data
const price = z.number().positive().max(10_000);

export const ChatProviderPatch = z.union([
  z
    .strictObject({
      provider: Provider,
      /** '' clears it. */
      model: z.string().trim().regex(/^[\w.:/-]{0,80}$/).optional(),
      /** USD per million tokens; null clears it. */
      price: z.strictObject({ inputPerMTok: price, outputPerMTok: price }).nullable().optional(),
      staffApproved: z.boolean().optional(),
      publicApproved: z.boolean().optional(),
      /** The approval the notice was shown for. Required to approve, one approval at a time. */
      confirmed: z.enum(['staff', 'public']).optional()
    })
    .refine((p) => (!p.staffApproved || p.confirmed === 'staff') && (!p.publicApproved || p.confirmed === 'public'), 'Approval was not confirmed'),
  z.strictObject({ order: z.array(Provider).length(2).refine((o) => new Set(o).size === o.length) })
]);
export type ChatProviderPatch = z.infer<typeof ChatProviderPatch>;

const toggled = (list: AIProviderName[], name: AIProviderName, on: boolean | undefined) =>
  on === undefined ? list : on ? [...new Set([...list, name])] : list.filter((p) => p !== name);

export function applyChatProviderPatch(ai: AiSettings, patch: ChatProviderPatch): Partial<AiSettings> {
  if ('order' in patch) return { chat: { ...ai.chat, providerOrder: patch.order } };
  const { provider, model, price: newPrice } = patch;
  const pricing = { ...ai.pricing };
  if (newPrice === null) delete pricing[provider];
  else if (newPrice) pricing[provider] = newPrice;
  return {
    pricing,
    chat: { ...ai.chat, models: { ...ai.chat.models, ...(model !== undefined && { [provider]: model }) } }, // '' is dropped by normalizeChatSettings
    internalChatApprovedProviders: toggled(ai.internalChatApprovedProviders, provider, patch.staffApproved),
    publicChatApprovedProviders: toggled(ai.publicChatApprovedProviders, provider, patch.publicApproved)
  };
}

export interface ChatProviderRow {
  name: RealChatProviderName;
  model: string;
  price: { inputPerMTok: number; outputPerMTok: number } | null;
  staffApproved: boolean;
  publicApproved: boolean;
  keyFound: boolean;
  gaps: ProviderGap[];
}

/** In try order. */
export function chatProviderRows(ai: AiSettings, env: Record<string, string | undefined> = process.env): ChatProviderRow[] {
  const rank = (n: RealChatProviderName) => (ai.chat.providerOrder.includes(n) ? ai.chat.providerOrder.indexOf(n) : 99);
  return [...REAL_CHAT_PROVIDERS]
    .sort((a, b) => rank(a) - rank(b))
    .map((name) => {
      const gaps = providerGaps(ai, name, env);
      return {
        name,
        model: ai.chat.models[name] ?? '',
        price: pricingFor(name, ai.pricing),
        staffApproved: ai.internalChatApprovedProviders.includes(name),
        publicApproved: ai.publicChatApprovedProviders.includes(name),
        keyFound: !gaps.includes('no_key'),
        gaps
      };
    });
}

export function describeChatProviderChanges(before: AiSettings, after: AiSettings): string[] {
  const flat = (ai: AiSettings) => {
    const out: Record<string, string> = { 'try order': ai.chat.providerOrder.join(', ') || 'not set' };
    for (const r of chatProviderRows(ai, {})) {
      const n = CHAT_PROVIDER_LABEL[r.name];
      out[`${n} approved for staff chat`] = r.staffApproved ? 'yes' : 'no';
      out[`${n} approved for public chat`] = r.publicApproved ? 'yes' : 'no';
      out[`${n} model`] = r.model || 'none';
      out[`${n} price per 1M tokens`] = r.price ? `$${r.price.inputPerMTok} in / $${r.price.outputPerMTok} out` : 'none';
    }
    return out;
  };
  const a = flat(before);
  const b = flat(after);
  return Object.keys(b).filter((k) => a[k] !== b[k]).map((k) => `${k}: ${a[k]} -> ${b[k]}`);
}
