import type { AIPricing } from '../types';
import type { ChatMessage, ChatProviderName, ChatToolSpec, ChatUsage } from './types';

// Cost rules for chat (change E):
//   - Missing pricing for a real provider = REFUSE the call. Never cost 0.
//   - Before each call, RESERVE a conservative estimate against the daily cap,
//     so parallel requests cannot all pass a cap that only one fits under.
//   - After the call, settle to the real cost; if usage is unknown (aborted,
//     provider sent none) settle at the reserved estimate, not 0.

/** Pre-flight heuristic only (chars/4, rounded up, +20% headroom). Never used for billing. */
export function estimatePromptTokens(messages: ChatMessage[], tools: ChatToolSpec[]): number {
  const chars = messages.reduce((n, m) => n + m.content.length + (m.role === 'assistant' ? (m.toolCalls ?? []).reduce((k, c) => k + c.arguments.length + c.name.length, 0) : 0), 0)
    + JSON.stringify(tools).length;
  return Math.ceil((chars / 4) * 1.2) + 50;
}

/** Chat prices: provider -> model -> price. Never lead analysis's `ai.pricing`. */
export type PricingLookup = Partial<Record<string, Record<string, AIPricing>>>;

export function pricingFor(provider: ChatProviderName, model: string, pricing: PricingLookup): AIPricing | null {
  if (provider === 'stub') return { inputPerMTok: 0, outputPerMTok: 0 };
  const models = pricing[provider];
  const p = models && Object.hasOwn(models, model) ? models[model] : undefined;
  if (!p || !(p.inputPerMTok > 0) || !(p.outputPerMTok > 0)) return null;
  return p;
}

const usd = (tokens: number, perMTok: number) => (tokens / 1_000_000) * perMTok;

/** Worst-case cost of one call: estimated prompt + the full output budget. null = refuse (no pricing). */
export function reservationUsd(provider: ChatProviderName, model: string, pricing: PricingLookup, promptTokensEstimate: number, maxOutputTokens: number): number | null {
  const p = pricingFor(provider, model, pricing);
  if (!p) return null;
  return usd(promptTokensEstimate, p.inputPerMTok) + usd(maxOutputTokens, p.outputPerMTok);
}

/** Actual cost; unknown usage settles at the reservation (conservative), never 0. */
export function settledUsd(provider: ChatProviderName, model: string, pricing: PricingLookup, usage: ChatUsage | null, reservedUsd: number): number {
  const p = pricingFor(provider, model, pricing);
  if (!p || !usage) return reservedUsd;
  return usd(usage.promptTokens, p.inputPerMTok) + usd(usage.completionTokens, p.outputPerMTok);
}

/**
 * Daily cap ledger. reserve() must be atomic: it succeeds only if
 * spent + reserved + amount <= cap. The DB implementation (commit 3+) is a
 * single conditional UPDATE on chat_usage_daily; this in-memory one is for
 * tests and single-process dev only.
 */
export interface CostLedger {
  reserve(key: string, amountUsd: number, capUsd: number): Promise<string | null>;
  settle(reservationId: string, actualUsd: number): Promise<void>;
}

export class InMemoryCostLedger implements CostLedger {
  private spent = new Map<string, number>();
  private open = new Map<string, { key: string; amount: number }>();
  private seq = 0;

  async reserve(key: string, amountUsd: number, capUsd: number): Promise<string | null> {
    const reserved = [...this.open.values()].filter((r) => r.key === key).reduce((n, r) => n + r.amount, 0);
    if ((this.spent.get(key) ?? 0) + reserved + amountUsd > capUsd) return null;
    const id = `r${++this.seq}`;
    this.open.set(id, { key, amount: amountUsd });
    return id;
  }

  async settle(reservationId: string, actualUsd: number): Promise<void> {
    const r = this.open.get(reservationId);
    if (!r) return;
    this.open.delete(reservationId);
    this.spent.set(r.key, (this.spent.get(r.key) ?? 0) + actualUsd);
  }

  spentFor(key: string): number {
    return this.spent.get(key) ?? 0;
  }
}
