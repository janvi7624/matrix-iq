import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),

  // ---------------------------------------------------------------------
  // AI Sales Agent: the import boundary around lib/ai/eval.
  //
  // armFixtureBuilder() issues the capability to label data 'fixture', and
  // fixtures are unconditionally allowed on every provider — that is what
  // lets the eval run on Groq's free tier. So 'fixture' is the one label
  // that bypasses the real-lead provider approval check entirely, and a
  // mislabelled real lead would reach an unapproved provider with no refusal
  // and no trace.
  //
  // The builder being a capability means it cannot be told to lie. This rule
  // is the other half: it stops application code from obtaining the
  // capability in the first place. Together they make mislabelling
  // impossible from the app rather than merely conspicuous.
  //
  // Allowed importers, and nothing else:
  //   lib/ai/eval/**            the module itself
  //   app/api/cron/ai-eval/**   the scheduled eval runner
  //   scripts/**                the local eval script
  //   tests/**                  which must be able to test the guard
  // ---------------------------------------------------------------------
  {
    files: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"],
    ignores: ["lib/ai/eval/**", "app/api/cron/ai-eval/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/ai/eval/*", "**/ai/eval", "@/lib/ai/eval/*", "@/lib/ai/eval"],
              message:
                "lib/ai/eval is the eval runner's own. Importing it would let application code mint the 'fixture' data class, which bypasses the real-lead provider approval check. Use buildRealLeadRequest() from lib/ai/request instead.",
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;
