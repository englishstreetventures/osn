---
title: House lint rules
description: The oxlint rules this repository writes for itself in tools/oxlint/house, the landmines test rules it adopts, what each one catches, the rule of code each enforces, and the shape of a written rule where lint cannot decide
tags: [convention, lint, tooling]
related:
  - "[[code-comments]]"
  - "[[component-library]]"
  - "[[frontend-patterns]]"
  - "[[testing-patterns]]"
  - "[[backend-patterns]]"
  - "[[d1-limits]]"
  - "[[design-tokens]]"
  - "[[agent-tooling]]"
  - "[[dates-and-times]]"
  - "[[state-transitions]]"
last-reviewed: 2026-12-30
---

# House lint rules

`tools/oxlint/house` (`@tools/oxlint-house`) holds the lint rules this repository needs and nobody publishes. It is an ordinary workspace — formatted, linted, typechecked and tested like any other — and `oxlintrc.json` loads it as the `house` plugin. A rule this repository needs but nobody publishes belongs here. `tools/oxlint/anti-slop` beside it is a different thing: a verbatim upstream copy, covered in [[agent-tooling]].

Each rule's own source file holds the full reasoning and the bug that prompted it. This page is the index. `oxlintrc.json` also loads five test rules from the published `@interfere/landmines` plugin, covered in [[#Landmines]] below.

| Rule                              | Level                                                 | Catches                                                                                                                                                                           |
| --------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-in-operator-key-guard`        | error                                                 | A type guard that narrows to `keyof typeof MAP` using `key in MAP`                                                                                                                |
| `no-module-scope-process-env`     | error, `cire/api/src/**` only (`src/local.ts` exempt) | A `process.env` read that runs while a Worker module loads                                                                                                                        |
| `no-non-subscribing-store-read`   | error, `cire/**/*-store.ts` only                      | A tracked read of an organiser cache that registers no dependency                                                                                                                 |
| `no-base-variant-at-call-site`    | error                                                 | A `base:` utility passed to one of our components from its call site                                                                                                              |
| `no-control-in-live-region`       | error                                                 | A button, link, field, frame or clickable element written inside a live region — see §Controls in live regions below                                                              |
| `no-empty-suite`                  | error, `*.test.*` only                                | A test file or a `describe` that declares no test, which `bun test` passes — see [[testing-patterns#Which runner]]                                                                |
| `no-stacked-doc-block`            | error                                                 | Two or more doc blocks in front of one declaration                                                                                                                                |
| `no-tracker-ref-in-comment`       | warn                                                  | A tracker issue, finding tag, phase code or history in a comment — see [[code-comments]]                                                                                          |
| `no-unbounded-in-array`           | error                                                 | An `inArray` or `notInArray` list whose length the source does not fix — one D1 parameter per element                                                                             |
| `no-sequential-independent-await` | error, `**/src/**` only                               | Two adjacent awaited reads (`get*`, `find*`, `list*`, `load*` ...) where the second does not use the first's result — start both and wait once with `Promise.all` or `Effect.all` |
| `no-serial-effect-concurrency`    | error, `**/src/**` only                               | `{ concurrency: 1 }` on an Effect batch — items run one at a time; suppress with the reason when the order is the point                                                           |
| `no-literal-motion`               | error, product `src/**` only                          | A written duration, delay or easing where a motion token belongs, and `transition: all` — see §Literal motion below; `.css` and `.astro` files are checked by a script            |
| `no-date`                         | error, off for the paths still on `Date`              | `new Date(…)`, `Date(…)`, `Date.now`, `Date.parse` or `Date.UTC` — see §Dates and times below                                                                                     |
| `fake-temporal-with-date`         | error                                                 | A fake-timer `toFake` list that holds `"Date"` but not `"Temporal"`                                                                                                               |

## Suppressing a house rule

A house rule is suppressed on the line it reports, with a reason after `--`:

```ts
// oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids: one page, its limit clamped to 50 in routes/vendor-directory.ts
.where(inArray(directoryVendorCategories.directoryVendorId, ids))
```

The reason states the fact that makes the reported code safe and where the code enforces it, so a reader can check it without the rule.

## Writing a rule

oxlint's `createOnce` builds a rule's visitor once and reuses it for every file, so a rule holds no per-file state outside the visitor's own calls. Read a shared regular expression with `matchAll`, which clones it; `exec` or `test` on a global one carries its `lastIndex` from one file to the next. `no-tracker-ref-in-comment` is the worked example.

## When lint cannot decide it

Write a lint rule when the code alone shows every violation: lint is exact, and it runs on every commit. A rule that turns on meaning, such as whether a value came from a stale read, is written down instead, in four parts:

| Part | Says | Test it by |
| --- | --- | --- |
| **Subject** | The kind of code, task or screen the rule governs | A reader can tell whether a given case is in or out |
| **Assertion** | What must be true of it, as one statement | A reader can call it true or false from the files as they stand, without knowing what changed |
| **Purpose** | What goes wrong without it | It names a consequence, and adds no second requirement |
| **Exceptions** | The cases it leaves alone | Each names something visible in the code. "Where appropriate" is not an exception |

One rule states one practice, in the file that owns its subject, so whoever works there reads it:

| The rule is about | It goes in |
| --- | --- |
| Code | The wiki page for that system or pattern |
| How an agent does a task | That task's `SKILL.md`, or `AGENTS.md` when every session needs it |
| How a screen looks | The `DESIGN.md` or wiki page that governs that surface |

Before adding one, search those files for a rule that covers the case, contradicts it or needs one more exception, and change that rule instead. Loosening a rule, by an exception or by removing it, is the owner's call. When a review skill should check the rule, the same pull request adds the line that says so.

[[state-transitions#Rule 1 in full]] is the worked example. The `retro` skill writes these from the corrections a session received.

## Map-membership guards

A guard that narrows to `keyof typeof MAP` must test `Object.hasOwn(MAP, key)`, never `key in MAP`. `in` walks the prototype chain, so `constructor`, `toString` and `__proto__` pass, and the predicate then asserts that an inherited `Object.prototype` member is a real entry. The rule matches the narrowed parameter, not the literal `keyof typeof` text, so an aliased predicate is caught too. `cire/theme/src/palette.ts` shows the house form.

## Module-scope `process.env` in a Worker

On workerd, `nodejs_compat_populate_process_env` fills `process.env` on first access inside a request or cron handler, never while a module is being evaluated. A read at module scope therefore sees an empty object in every deployed tier and silently takes its fallback, and `wrangler deploy --dry-run` does not show it. The type checker cannot help: `@cloudflare/workers-types` declares `process` as `any`, and a dependency's declarations pull in `@types/node`.

The rule reports `process.env`, `process["env"]`, `globalThis.process.env` and `const { env } = process` outside any function. A function body, a default parameter and an instance class-field initialiser run later and pass; a static field or static block runs at load and is reported. An immediately invoked function at module scope also runs at load and is not caught. Read the handler's `env` binding, or read inside a function that runs per request, as `cire/api/src/observability.ts` does behind `Layer.suspend`.

It is on for the cire Worker only. The osn, pulse and zap Worker sources still hold module-scope reads (their `lib/jwks.ts`, `lib/outbound-arc.ts` and similar), so turning it on there waits on moving those reads first. See [[backend-patterns]].

## Non-subscribing store reads

In a cire organiser cache (`*-store.ts`), `entryFor(id).accessor()` is the subscribing read: it mints the cache entry, so a tracked read always has something to depend on. `cache.get(id)?.accessor()` does not mint it. When the entry is absent the read short-circuits before `accessor` runs, registers no dependency, and never re-runs once the entry appears.

The non-minting form is allowed only inside `peekCached*` and `hasCached*` functions — whether written as one `cache.get(id)?.accessor()` or `cache.get(id)?.held()` chain, or split across `const entry = cache.get(id)` and a later `entry?.accessor()` or guarded `entry.accessor()`.

## `base:` at a call site

A component's defaults use `base:` classes (`:where(&)`, zero specificity) so that a caller's **plain** utility wins. A caller that also writes `base:` ties on specificity, and the winner falls to the order Tailwind emitted the rules — visible nowhere at the call site. So a call site of one of our components (`@shared/ui`, `@osn/auth-ui`, `@cire/ui`, or a relative import) writes plain utilities. See [[component-library]].

## Controls in live regions

An open `Dialog` (UI SDK's) makes the page behind it `inert` but keeps every live region readable and operable, with all it holds, so a status line or an alert still reaches a screen reader ([[component-library#Overlay components (Dialog, Popover, Tooltip, Tabs)]]). A control inside a live region would therefore stay pressable by a screen reader or voice control behind the dialog. So a live region holds words only.

The rule reports a control written anywhere inside an element that is a live region. A control is a `button`, `a`, `input`, `select`, `textarea`, `summary`, `iframe`, `Button`, `NoticeAction`, `A` or `Link`; any element with an `onClick` or a `tabindex` that is not negative; a component defined in the same file that draws one of those; and a `const` in the same file whose JSX holds one, written into the region by name. A live region is `role` `alert`, `status` or `log` (a literal, either branch of a conditional, or a `const` in the same file that holds one), `aria-live` other than `"off"`, `<output>`, `<Notice alert>` with any `alert` but a literal `false`, and Musubi's `<EmptyNote>`, whose words sit in an `<output>`. A control in the region's own attributes, such as `Notice`'s `action` or `EmptyNote`'s `after` and `action`, is not inside it. Move the control out: `Notice` takes it as `action` and draws it after the words, outside the region; `EmptyNote` takes the rest of a sentence that holds a link as `after`; elsewhere, put the role on the words' own element, as `ShellNotices`' signed-out line does.

The rule reads one file's JSX, so it cannot see a control a component from another file draws. Suppress it only where no dialog can open over the region, and say why: the toaster, which every `Dialog` keeps operable on purpose, and `cire/vendor`, which renders no `Dialog` or `Modal`. `oxlintrc.json` holds that second reason: in `cire/vendor/src/**`, `no-restricted-imports` refuses `@shared/ui`'s `dialog` and `modal` and UI SDK's `dialog`, `alert-dialog` and `drawer`.

## Dates and times

Code takes time from `Temporal`, imported from `@shared/temporal` ([[dates-and-times]]). `no-date` reports `new Date(…)`, `Date(…)`, `Date.now`, `Date.parse` and `Date.UTC`, written bare or through `globalThis`, `window` or `self`, destructured (`const { now } = Date`), or with `Date` passed to `Reflect.construct` or `Reflect.apply`. It leaves the `Date` type, `instanceof Date`, a `Date`'s own methods and a local binding named `Date`, `globalThis`, `window` or `self` alone. `fake-temporal-with-date` reports a `toFake` list that fakes `Date` and leaves `Temporal.Now` on the real clock.

Both run at error. One `overrides` entry in `oxlintrc.json` turns `no-date` off for every path whose code still uses `Date`; a path leaves that list when its code moves, and none joins it. `fake-temporal-with-date` holds everywhere, since a test of an unmoved package still runs shared code that reads `Temporal.Now`. A moved line that must hand a library a real `Date` (a drizzle `mode: "timestamp"` column, Alchemy's `prettyLine`) carries `// oxlint-disable-next-line house/no-date -- <library> takes a Date`, the one directive form the rule takes ([[dates-and-times#Lint]]). The same file refuses the global `Temporal` everywhere but `shared/temporal/src/**`, the E2E suite clock (`tools/e2e/src/clock.mjs`) and its test's `tools/e2e/tests/support/temporal-out-of-reach.mjs` with oxlint's own `no-restricted-globals` and `no-restricted-properties`; the second matches `globalThis.Temporal`, `window.Temporal` and `self.Temporal` by name, so it also refuses a local binding called `self` or `window` that holds a `Temporal` property. `tools/oxlint/house/tests/temporal-global.test.ts`, `no-date.test.ts` and `fake-temporal-with-date.test.ts` lint probe files with the root config, so turning either house rule off, or dropping the global ban, fails a test.

## Per-element `IN` lists

drizzle's `inArray(column, list)` and `notInArray` bind one parameter per element of a JavaScript array. D1 refuses a statement with more than 100 bound parameters and `bun:sqlite` allows 999, so a list that outgrows the cap passes every test tier but the Miniflare one and fails only in production. [[d1-limits]] holds the numbers and the history.

The rule reports the list argument of any `inArray` or `notInArray` imported from `drizzle-orm` unless the source fixes how many parameters it binds:

| Passes                                                                                                                                                                 | Why                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `jsonEachIn(ids)` imported from `@shared/db-utils`                                                                                                                     | One bound JSON parameter, however long the list                                                          |
| A chain that starts with `.select(`, `.selectDistinct(` or `.selectDistinctOn(` and calls only builder steps after it (`.from(`, `.where(`, a join, `.limit(`, `.as(`) | A subquery binds no list. A chain that runs the query first — `.all().map(…)`, `.then(…)` — is reported  |
| An array literal, spreading only a same-file `as const` tuple                                                                                                          | Its length is written in the source                                                                      |
| A `sql` template                                                                                                                                                       | Judged as written, unless it interpolates `sql.join(…)` over anything but an array literal, at any depth |
| A same-file `const` bound to one of the above, or to an `as const` tuple                                                                                               | The same value under a name; a plain `const ids = []` can still be pushed to, so it does not pass        |
| A call to a same-file `const` arrow function whose expression body passes                                                                                              | A helper that returns a subquery                                                                         |

The rule follows a name through at most four `const` bindings or helpers. Everything else is reported: a parameter, a `let`, `body.ids`, `[...set]`, `[...map.keys()]`, any other call. Convert the list with `jsonEachIn`. Suppress instead only when a cap the code enforces keeps the whole statement under 100 parameters, and name that cap in the reason — a `safeLimit` slice, a clamped page size, a closed set of constants such as the paid tiers. A list bound twice in one statement, as in an `or` over both columns of an edge, counts twice.

The rule cannot see a list built in another module, an array interpolated into a `sql` template by name, or a namespace import (`drizzle.inArray`). It does not cover the multi-row `.values(rows)` insert, which reaches the cap at one parameter per column per row; that rule waits on englishstreetventures/osn#1450.

## Literal motion

A motion takes its duration, delay and curve from a token chosen by its job: the shared `--ui-dur-*` and `--ui-ease-*` ([[design-tokens]] §Motion), or an app's own, as cire's `--dur-*` and `--ease-*`. A number written where it is used follows none of them. Cire's ladder shortens at a desk, and a written `200ms` keeps the touch pace there ([[frontend-patterns]] §Motion follows the input).

It runs in two halves that share one matcher, [scripts/lib/motion-literals.ts](../../scripts/lib/motion-literals.ts), so they cannot disagree. The matcher imports nothing and uses only TypeScript that type stripping can erase, because CI's `script-tests` job runs it with no install and `bun run lint` loads it under Node's type stripping:

| Half                                                                       | Reads                                                                                                                                                                                                     | Runs in                                                                                                              |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `house/no-literal-motion`                                                  | `.ts`, `.tsx`, `.js` under `osn/*/src`, `musubi/*/src`, `pulse/*/src`, `cire/*/src`, `shared/*/src`, `zap/*/src`: class strings, style objects, `x.style.transition = …`, injected stylesheets in strings | `bun run lint`, locally and in CI                                                                                    |
| [scripts/check-motion-literals.ts](../../scripts/check-motion-literals.ts) | `.css` files, and `.astro` `<style>` blocks, markup classes, quoted `style` attributes, and classes in the frontmatter and `<script>`, under the same trees                                               | `bun run scripts/check-motion-literals.ts` locally; CI's `script-tests` job, and its tests in `bun run test:scripts` |

oxlint never parses `.css`, and `oxlintrc.json` ignores `*.astro` (oxlint would read only an Astro file's frontmatter and `<script>`), which is why the second half exists. `bun run lint` does not run the script, so a literal in a stylesheet passes it and fails CI; run the script before you push a style change.

**What it reports.** In a `transition`, `animation` or one of their duration, delay, timing-function or property longhands, matched without regard to case or a vendor prefix (`-webkit-transition`), once every `var(…)` is set aside: a non-zero time, a written easing (`ease`, `ease-out`, `linear`, `cubic-bezier(…)`, `steps(…)`, `linear(…)`), and `all` in `transition` or `transition-property`. Among Tailwind classes: `duration-<n>` and `delay-<n>`, `ease-linear`, `transition-all`, an arbitrary value with a literal inside (`duration-[300ms]`, `animate-[spin_1s_linear_infinite]`, `[transition:opacity_200ms]`), and a named easing that reads Tailwind's stock curve (below).

**Tailwind's named easings.** `ease-in`, `ease-out` and `ease-in-out` read the theme's `--ease-in`, `--ease-out` and `--ease-in-out`. Every cire app sets `--ease-out` and `--ease-in-out` to cire's curves, so under `cire/*/src` those two pass. No other app sets any of them, and no app sets `--ease-in`, so everywhere else they compile to Tailwind's stock curves (`ease-out` is `cubic-bezier(0, 0, 0.2, 1)`, not `--ui-ease-out`) and are reported; write `ease-(--ui-ease-out)` or `ease-(--ui-ease-in-out)`. The file's path decides which.

**What passes.** A token's fallback (`var(--ui-dur-fast, 120ms)`); cire's scaled form, `calc(2.6s * var(--motion-scale))`; anything inside `@media (prefers-reduced-motion: reduce)` or behind `motion-reduce:`; a zero time; a custom property, which is a token's definition; and every named `animate-*`, which reads the theme's `--animate-*`. A query that negates or lists, such as `not (prefers-reduced-motion: reduce)` or `(prefers-reduced-motion: reduce), (min-width: 0)`, can match where motion is on, so nothing inside it passes; nor does anything under `motion-safe:` or `(prefers-reduced-motion: no-preference)`.

**Keeping a literal.** Replace a literal with the token of its job, even when the value moves: a hover takes `--ui-dur-fast` whether it was written 150ms or 160ms. Keep one only where no token's job fits it: a loop, a stagger, choreography slower than the ladder's longest step, or a time shared with script. A number is never the reason. A kept literal stays with its reason, in the form its file takes:

| Where                                                                            | Form                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A declaration in a stylesheet, an Astro `<style>` or a quoted `style` attribute  | `/* motion-literal: <reason> */` inside the declaration, on the line above it, or after its `;` on the same line. It keeps that declaration and no other                                                                                          |
| Anything in `.ts`, `.tsx` or `.js`: a class string, a style object, a CSS string | `// oxlint-disable-next-line house/no-literal-motion -- <reason>` on the line above. It keeps every report on that line, so in a CSS string with several motion declarations, put `/* motion-literal: <reason> */` in the one declaration instead |
| A class in Astro markup                                                          | `{/* motion-literal: <reason> */}` straight before the tag. Astro drops the comment from the page                                                                                                                                                 |
| A class string in an Astro file's frontmatter or `<script>`                      | `// motion-literal: <reason>` (or `/* … */`) on the line directly above the line that holds the class                                                                                                                                             |

A marker with no reason keeps nothing. In a string that ships to the page, such as `Modal`'s injected stylesheet, keep the in-string reason to a short tag and write the full reason in the pull request. The rule does not read JavaScript animation options (`element.animate()`'s `{ duration: 350 }`), Tailwind's bare `transition` and `transition-colors`, which run its default 150ms, or a `style={…}` expression in Astro markup, where only a quoted `style` attribute is read — englishstreetventures/osn#2104 covers the first two.

## Landmines

`@interfere/landmines` is a published oxlint plugin of rules that stop a test passing for the wrong reason. It is a pinned root `devDependency`, and `oxlintrc.json` registers three of its four plugins: `landmines-testing`, `landmines-structure` and `landmines-style`. `landmines-style/no-comments` runs at `error` with `allow: ["WARNING", "DEFER"]`; what it keeps is in [[code-comments]]. `landmines-types` is not loaded, so `no-explicit-return-types` cannot be switched on by accident. Its rules need Node 22.18 or later; the `lint` CI job and `release.yml`'s lint count pin Node 24.

| Rule                                   | Level                    | Reports                                                                                                                                                                                                                                                          |
| -------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `landmines-testing/no-fixed-sleep`     | error, with an allow map | An awaited fixed delay in a test or hook body, or in an `act`, `waitFor` or `step` callback or a `.then`, `.catch` or `.finally` callback inside one: `new Promise((r) => setTimeout(r, n))`, `setTimeout` from `timers/promises`, `Bun.sleep`, `scheduler.wait` |
| `landmines-testing/no-flake-masking`   | error, with an allow map | A raised timeout or a `retry` on a test or suite, in `vi.setConfig`, or as `testTimeout` or `hookTimeout` in a Vitest config                                                                                                                                     |
| `landmines-testing/no-unsignaled-poll` | error, no allow map      | `vi.waitFor` or `expect.poll` over a spy or a request recorder                                                                                                                                                                                                   |
| `landmines-testing/strict-msw`         | error                    | MSW started without `onUnhandledRequest: "error"` (msw 2) or `onUnhandledFrame: "error"` (msw 3)                                                                                                                                                                 |
| `landmines-structure/package-exports`  | error                    | A `package.json` export that opens a whole tree, such as `"./*": "./src/*.ts"`                                                                                                                                                                                   |

Three rules are off, each with its reason beside it in `oxlintrc.json`. `no-test-doubles` reports 4,358 sites in 430 test files (module mocks, `vi.fn(impl)`, stubbed globals), and the tests have no MSW server to use instead; englishstreetventures/osn#2436 adds one and turns the rule on. `no-comments` waits on englishstreetventures/osn#2437, which first settles which comments stay. `colocated-tests` and `test-file-names` reject the package-root `tests/` layout that `AGENTS.md` requires, in 577 and 1,584 files.

_Measured 2026-11-19 on e4f812ccb — `bunx --bun oxlint -c oxlintrc.json --format json .` with each rule at `error`, diagnostics counted per rule_

**What they cannot see.** `no-unsignaled-poll` reads `vi.waitFor` and `expect.poll` only, so testing-library's `waitFor(() => expect(spy).toHaveBeenCalled())` races the same deadline unreported. `no-fixed-sleep` reads only the forms in the table written inline, so `await sleep(50)` through a helper passes, and one `vi.useFakeTimers()` anywhere in a file exempts every sleep in it. Where lint is blind, the rule in [[testing-patterns]] still holds: wait on the event, never on a fixed sleep or a polled spy.

### The allow maps

`no-fixed-sleep` and `no-flake-masking` each carry an `allow` map in `oxlintrc.json`: every file that had sites when the rules were turned on, keyed by repo-relative path, sorted, one line per file, with its exact count. They hold 128 sleeps in 59 files and 306 raised timeouts in 47 files; no file retries.

_Measured 2026-11-30 on main 3b0d4fc55 — `bunx --bun oxlint -c oxlintrc.json --format json .` with both rules at `error`, each file over or under its entry counted from its reports_

The rule compares a file with its entry and nothing else:

| The file has         | The rule                                                                    |
| -------------------- | --------------------------------------------------------------------------- |
| its count            | reports nothing                                                             |
| more than its count  | reports every site in the file; fix the new one, never raise the count      |
| fewer than its count | reports the entry as stale until it is lowered to match; at none, delete it |

Lower an entry in the pull request that removes the site: lint fails until you do. The stale message tells you to edit `.oxlintrc.jsonc`; in this repository that file is `oxlintrc.json`.

### The allowlist guard

Since the rule only compares a file with its entry, lint passes a pull request that adds a sleep and raises the count by one. [scripts/check-landmines-allowlist.ts](../../scripts/check-landmines-allowlist.ts) stops that. CI's `Scripts` job runs it on every pull request against `HEAD^1`, the base the merge commit was made on, as the job's first step after checkout, so no script from the pull request has run in the job before it. It runs the base's copy of the script once `main` has one, so a pull request that edits the script still meets the base's. It stops slips, not an author set on loosening a rule: a pull request runs its own copy of `ci.yml`, so one that edits the step, or the workflow, is caught only by review. For each `landmines-` rule the base sets, it refuses:

- the rule missing at head, or at a lower severity; renaming the plugin alias renames every key, so the guard refuses that as well;
- an `allow` count raised, or a key the base's map lacks; a file git sees as renamed keeps its count under the new key;
- a landmines entry in `overrides[].rules` added, changed or dropped;
- an `extends` list that differs from the base's, since an extended file's overrides can switch a rule off out of the guard's sight;
- a comment in a changed code file that disables a landmines rule by name (`oxlint-disable-next-line landmines-…`) and that the base's copy of the file lacks, on one line or across several; oxlint honours such a comment for these rules as for any other. The guard reads the comments from the files, not from a diff, so a `.gitattributes` entry cannot hide one.

On any base it also refuses an `allow` key that matches no tracked file, which would hand its budget to whatever file is created there next. Lowered and removed counts pass. Unlike a [[#Suppressing a house rule|house rule]], a landmines rule has no suppression with a reason: loosening one is the owner's call, made in a pull request that changes the guard. Run it before you push:

```bash
bun run scripts/check-landmines-allowlist.ts --base "$(git merge-base origin/main HEAD)"
```

It does not see a new `ignorePatterns` entry, which stops lint reading a file at all; a bare `/* oxlint-disable */` that names no rule, which silences every rule in its file, these included; a change to a rule's other options, such as `no-fixed-sleep`'s `runNow`; the plugin's `specifier` pointed elsewhere under the same name; or a file under about 400 bytes moved over a deleted allow-listed one, which git reports as an edit rather than a rename, so the moved file takes the deleted one's count. `.github/CODEOWNERS` requests the owner's review of every `oxlintrc.json` change, but that request does not block a merge, so review is the only check on those five.
