import { AIRequest, AiSettings } from './types';

// Request construction — the other half of the data-class guard.
//
// providerPolicy.ts enforces WHERE a data class may be sent. This file
// decides WHO may claim one. dataClass was self-declared: any call site could
// write `dataClass: 'fixture'` and walk straight past change D's approval
// check, because fixtures are unconditionally allowed. Nothing stopped it but
// a comment.
//
// The fix is that nobody passes dataClass any more. There is no parameter for
// it. This builder hardcodes 'real_lead'; the eval's builder (in
// lib/ai/eval/fixtureRequest.ts) hardcodes 'fixture' and refuses to run
// unless the eval runner has armed it. A route cannot mislabel customer text
// without adding an import and an arming call — two conspicuous lines in a
// diff rather than one plausible-looking string.
//
// HONEST LIMIT: TypeScript cannot stop a module from being imported. The
// structural guarantee here is "the builders cannot be told to lie"; the
// import boundary itself wants an ESLint no-restricted-imports rule, noted
// for step 4 where the routes land.

export interface AnalysisRequestInput {
  /** Instructions. Trusted — written by us. */
  system: string;
  /** Approved knowledge-base text for the department. Trusted. */
  knowledge: string;
  /** The whitelisted lead fields. Trusted: we chose which ones to send. */
  leadSummary: string;
  /**
   * The conversation. ALWAYS treated as untrusted, with no way to say
   * otherwise — `leads.meta_raw_field_data` is text a stranger typed into a
   * Facebook form, and `notes` is staff-written but quotes customers.
   */
  conversation: string;
  settings: Pick<AiSettings, 'maxOutputTokens' | 'timeoutMs'>;
}

function blocksFor(input: AnalysisRequestInput): AIRequest['blocks'] {
  return [
    { label: 'Approved knowledge', content: input.knowledge },
    { label: 'Lead record', content: input.leadSummary },
    { label: 'Conversation', content: input.conversation, untrusted: true }
  ];
}

/**
 * The only way the application builds an analysis request.
 *
 * Note what is missing: a dataClass parameter, and an `untrusted` flag on the
 * conversation. Both are decided here, so neither can be got wrong at a call
 * site.
 */
export function buildRealLeadRequest(input: AnalysisRequestInput): AIRequest {
  return {
    system: input.system,
    blocks: blocksFor(input),
    maxTokens: input.settings.maxOutputTokens,
    temperature: 0,
    timeoutMs: input.settings.timeoutMs,
    dataClass: 'real_lead'
  };
}

/** Shared with the eval builder so the two cannot drift in shape. */
export const __internalBlocksFor = blocksFor;
