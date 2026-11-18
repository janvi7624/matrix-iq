import { AIRequest } from '../types';
import { AnalysisRequestInput, __internalBlocksFor } from '../request';

// The ONLY place a 'fixture' request can be constructed.
//
// Why this needs a guard at all: fixtures are unconditionally allowed on any
// provider (that is what lets the eval use Groq's free tier), so 'fixture' is
// the label that bypasses change D's approval check entirely. A mislabelled
// real lead would be sent to an unapproved provider with no refusal and no
// trace — the one failure in this whole design with an outside blast radius.
//
// Deliberately under lib/ai/eval/ rather than beside the production builder,
// so an import of it reads as what it is in any diff.

let armed = false;

/**
 * Called by the eval runner at entry, and by nothing else.
 *
 * A route wanting to forge a fixture request would have to import this and
 * call it — two obvious lines, rather than one plausible-looking string in an
 * object literal. That is the whole claim: this makes mislabelling
 * conspicuous, not impossible. Impossible needs the ESLint import boundary
 * noted in request.ts.
 */
export function armFixtureBuilder(): void {
  armed = true;
}

/** Test-only: restore the default so one test cannot arm another. */
export function __resetFixtureBuilder(): void {
  armed = false;
}

export function isFixtureBuilderArmed(): boolean {
  return armed;
}

/**
 * Build a request carrying anonymised or hand-written fixture data.
 *
 * Throws rather than returning an error, and throws rather than silently
 * downgrading to 'real_lead'. A downgrade would make the eval refuse every
 * call against an unapproved provider and look like a policy problem; the
 * throw names the actual mistake at the point it was made.
 */
export function buildFixtureRequest(
  input: AnalysisRequestInput & { maxTokens?: number; timeoutMs?: number }
): AIRequest {
  if (!armed) {
    throw new Error(
      'buildFixtureRequest() called without armFixtureBuilder(). Only the eval runner may ' +
        'construct fixture requests — fixture data bypasses the real-lead provider approval check.'
    );
  }

  return {
    system: input.system,
    blocks: __internalBlocksFor(input),
    maxTokens: input.maxTokens ?? input.settings.maxOutputTokens,
    temperature: 0,
    timeoutMs: input.timeoutMs ?? input.settings.timeoutMs,
    dataClass: 'fixture'
  };
}
