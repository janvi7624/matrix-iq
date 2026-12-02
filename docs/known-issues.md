# Known issues

Repo-wide problems found while working on something else, recorded here so
they reach whoever owns the cleanup instead of being rediscovered.

---

## `npm run typecheck` does not check any test file

**Status:** open. Affects every test file in the repo.

### What happens

`npm run typecheck` runs `tsc -p tsconfig.test.json --noEmit`, and that config
names the tests explicitly:

```jsonc
// tsconfig.test.json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": true },
  "include": ["next-env.d.ts", "lib/**/*.ts", "lib/**/*.tsx", "tests/**/*.ts"]
}
```

It loads **zero** of them:

```bash
$ npx tsc -p tsconfig.test.json --listFilesOnly | grep -c "tests/unit"
0
```

### Cause

`tsconfig.test.json` does not set `exclude`, so it inherits the base config's:

```jsonc
// tsconfig.json
"exclude": ["node_modules", "tests"]
```

In TypeScript, **`exclude` filters `include`** — it is not a separate list that
`include` can override. So `tests` being excluded in the base removes every
file that `tests/**/*.ts` adds here. The `include` entry looks like it works
and does nothing.

### Why it matters

Vitest does not typecheck either: it transpiles and runs. So between the two,
**a type error in a test file is invisible to every gate we have.** It shows up
only when the test fails at runtime for a reason that looks unrelated to types,
or never.

Found exactly that way: two test files constructed a `ProviderSpec` literal
missing a required field, and a mock returned an object missing a required
property. All three compiled "fine" and the tests passed.

### The fix

One line — give `tsconfig.test.json` its own `exclude`:

```jsonc
"exclude": ["node_modules"]
```

### What that will surface

**99 pre-existing errors** across the 142 test files, none of them in
`lib/ai/**` or `tests/unit/ai*.test.ts`. So this is not a quick fix — it is a
cleanup project, which is why it is written down here rather than applied.

Measured on `feature/ai-sales-agent` at `144d454`, 2026-11-18, by copying the
config with the corrected `exclude` and running it.

### Interim measure

`tsconfig.ai.json` + `npm run typecheck:ai` typecheck `lib/ai/**/*.ts` and
`tests/unit/ai*.test.ts` **including the test files**, and exit 0 today. That
covers the AI Sales Agent work only; it is a foothold, not a substitute for
fixing the config above.

---

## A fresh `git worktree` fails typecheck until Next has run once

**Status:** not a bug. Recorded because it reads exactly like one.

### What happens

In a newly created worktree, any `tsc` invocation reports:

```
components/ui/PriorityBadge.tsx(2,20): error TS2307: Cannot find module '../quotationHistory.module.css'
components/ui/StatusBadge.tsx(1,20):  error TS2307: Cannot find module '../quotationHistory.module.css'
```

The file it cannot find **exists**. `components/quotationHistory.module.css` is
right there.

### Cause

`next-env.d.ts` is what declares `*.module.css` as a module, via its
`/// <reference types="next" />`. That file is **generated** by `next dev` /
`next build` and is **gitignored** (`.gitignore:55`), so a fresh worktree has
never had one. Without it, every `.module.css` import is an unknown module.

Only two files surface it, because they are the only ones a lib-scoped
typecheck reaches:

```
tests/unit/aiTms*.test.ts → lib/tmsLabels.ts → @/components/ui/{Status,Priority}Badge → *.module.css
```

### The fix

Run `next build` (or `next dev`) once in the worktree, or copy `next-env.d.ts`
from a tree that has. With it present, `npm run typecheck` exits 0 in the
worktree, same as in the main checkout.

### Why this is written down

It cost real time, and it is actively misleading: the errors name a file that
exists, appear on every branch including untouched ones, and look like
pre-existing repo breakage. They are an artifact of where you are typechecking,
not of what you are typechecking. Anyone debugging two inexplicable CSS-module
errors in a worktree should read this first.
