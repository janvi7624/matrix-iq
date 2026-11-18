import { AIRequest } from '../types';
import { AnalysisRequestInput, __internalBlocksFor } from '../request';

// The ONLY place a 'fixture' request can be constructed.
//
// Why this needs a guard at all: fixtures are unconditionally allowed on any
// provider (that is what lets the eval use Groq's free tier), so 'fixture' is
// the label that bypasses change D's approval check entirely. A mislabelled
// real lead would be sent to an unapproved provider with no refusal and no
// trace — the one failure in this design with an outside blast radius.
//
// A CAPABILITY, NOT A FLAG. The first version set a module-level `armed`
// boolean, which was worse in three ways: the state was global, so arming it
// anywhere armed it everywhere for the life of the process; it needed a
// test-only reset export, which is itself a hole; and a route that imported
// the module inherited whatever the last caller had done to it. Now
// armFixtureBuilder() RETURNS the builder and keeps nothing. A caller that
// holds the function can build; a caller that merely imported the module
// cannot, and there is no state to leak between them or to reset.

/** The capability. Holding one of these is permission to label data a fixture. */
export type FixtureRequestBuilder = (
  input: AnalysisRequestInput & { maxTokens?: number; timeoutMs?: number }
) => AIRequest;

/**
 * Issue a fixture-request builder. Called by the eval runner, and by nothing
 * else.
 *
 * HONEST LIMIT, unchanged from the flag version: TypeScript cannot stop a
 * module being imported, so this makes mislabelling CONSPICUOUS rather than
 * impossible — forging a fixture request now needs an import of a file under
 * lib/ai/eval/ plus a visible call to this function, instead of one
 * plausible-looking string in an object literal. The import boundary itself
 * wants an ESLint no-restricted-imports rule, noted for step 4 with the
 * routes.
 */
export function armFixtureBuilder(): FixtureRequestBuilder {
  return (input) => ({
    system: input.system,
    blocks: __internalBlocksFor(input),
    maxTokens: input.maxTokens ?? input.settings.maxOutputTokens,
    temperature: 0,
    timeoutMs: input.timeoutMs ?? input.settings.timeoutMs,
    dataClass: 'fixture'
  });
}
