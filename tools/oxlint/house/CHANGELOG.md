# @tools/oxlint-house

## 0.3.8

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.3.7

### Patch Changes

- 278f799: The host portal reads time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, counts calendar days in one place (`src/lib/days.ts`), and ships no Temporal polyfill. An enquiry whose last message has no time and a past change with no upload time show no date, and an invite whose opened time is missing is not called opened. `@shared/temporal/iso` gains `epochMillisecondsToLocalIso`, the reader's own clock as ISO text with no offset. In the date picker, the days of the months beside the one shown and the prompt of an empty field are drawn in the full muted ink, which reads at 4.5:1 or more.

## 0.3.6

### Patch Changes

- 0742c8e: The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.

## 0.3.5

### Patch Changes

- 0bb1d1e: Hold every wedding, host, household, guest, event and invite time as an exact moment (`Temporal.Instant`), and move the last `Date` calls in `cire/api` and `cire/db` to Temporal. What a row stores does not change.

## 0.3.4

### Patch Changes

- aa7498f: The registry, gift, payout, upgrade and unlock code tables hold their times as `Temporal.Instant`, through a new `instant` column type in `@cire/db/instant`. A stored time keeps its value, and so do the answers and exports made from it.

  - A stored time that cannot be read counts as 1970, so one bad row leaves the rest of the gift export whole. So does a Stripe event's time that cannot be read.
  - An `instant` column takes a `Temporal.Instant` or null, and throws for anything else.
  - A lost Stripe dispute refunds its gift even when the notice that opened the dispute arrives at the same moment.
  - Marking a failed contribution as thanked answers 404, as hiding its note does.

## 0.3.3

### Patch Changes

- 341325e: Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.

## 0.3.2

### Patch Changes

- f44f333: The `house/no-date` test probes a Pulse path for the list of paths still on `Date`, since most of Cire's API is now listed folder by folder.

## 0.3.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.

## 0.3.0

### Minor Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.

## 0.2.1

### Patch Changes

- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.

## 0.2.0

### Minor Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.

## 0.1.8

### Patch Changes

- 550aea3: Turn on `landmines-style/no-comments` at `error` with `allow: ["WARNING", "DEFER"]`. Code keeps directives, licence headers, TSDoc on exports, and one-line `// WARNING:` and `// DEFER:` comments.
- faa7c57: Delete prose comments. What stays: directives, one-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and licence headers. The lab story test is now `tests/stories.dom.test.tsx` in the `unit-dom` project. No behaviour change.

## 0.1.7

### Patch Changes

- c621f31: `pulse-event-rsvp` ends by writing a padded and then a refused display name into osn-db for the host and creating two events and a series through the API: the rows hold the name trimmed, and, in place of the refused one, the `@handle` osn-api serves, which the step sets apart from the one the session holds. The host's name and handle are put back after.

  Tests only in `@tools/oxlint-house`: `law-set-imports.test.ts` probes `pulse/api/src`, where oxlint refuses law-set imports and every `@osn/api` or `@osn/db` import except `@osn/db/display-name`.

## 0.1.6

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.1.5

### Patch Changes

- Repo-wide: Bun moves to 1.4.5 (`.bun-version`, `packageManager`) and the root
  `bun-types` dev dependency moves to 1.4.5 with it. The 1.4.5 type definitions
  match 1.4.4's apart from the version number, so no code changes.

## 0.1.4

### Patch Changes

- Dependency bumps past their waiting period: `effect` and the `@effect/*`
  packages 4.1.7, `astro` 7.4.12, `@astrojs/cloudflare` 14.4.9,
  `@astrojs/solid-js` 7.1.6, `vite` 8.3.8, `vitest` and the `@vitest/*` packages 5.1.0, `wrangler` 4.160.0,
  `@cloudflare/vite-plugin` 1.69.1, `@cloudflare/workers-types` 5.20261128.1,
  `oxlint` and `@oxlint/plugins` 1.94.0, `@growthbook/growthbook` 2.0.0,
  `@shadcn/lint` 0.2.5, `lefthook` 2.2.4, `turbo` 2.11.13, `lucide-solid` 1.73.0, `portless` 0.18.0 and `jose` 6.2.18.

  `vite`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types`,
  `@effect/platform-node-shared` and `@effect/sql-d1` are now declared by the
  workspaces that use them, not pinned by root `overrides`. Each still resolves
  to a single copy.

  `@solidjs/start` stays on 2.1.0. 2.2 depends on `seroval ^1.8.0`, while
  `solid-js` 1.9 depends on `~1.6.11`, so the root `seroval` override still keeps
  one copy.

  `astro` stops at 7.4.12: 7.4.13's dev toolbar calls
  `performance.addEventListener` as it loads, which throws under Playwright's
  fake clock in the E2E flows. `playwright` and `@playwright/test` stay on
  1.64.1: the Chromium 159 that 1.65 drives loses the page in the `cire/host`
  profile-menu cross-fade browser test.

  `mime` stays on 4.0.7 in `@shared/infra`: the asset-upload patch must type
  files exactly as the `mime` 4.0.7 bundled into Wrangler does.

  `cire/api`'s boot test stubs the `Span`, `Tracing` and `ExecutionContext` members that the new `@cloudflare/workers-types` require.

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

## 0.1.3

### Patch Changes

- A new suite, `tests/law-set-imports.test.ts`, run by `test`, lints probe files with the root `oxlintrc.json` and fails unless importing a Bend law set (`<workspace>/laws/<topic>/`) is an error in a workspace's `src/` and allowed in its `tests/`. No rule changes.

## 0.1.2

### Patch Changes

- Tests only: nine "reports under the plugin's rule id" cases are removed, since a kept case in each file fails on every break they caught. The serial-concurrency rule keeps its case: nothing else fails when that rule throws while reporting.

## 0.1.1

### Patch Changes

- Dependency bumps that cleared the waiting rules on 2026-11-15: `effect` and the
  `@effect/*` packages 4.1.4 (with the root overrides for `@effect/sql-d1` and
  `@effect/platform-node-shared`), `astro` 7.4.11, `@astrojs/solid-js` 7.1.5,
  `@astrojs/cloudflare` 14.4.7, `@elysiajs/openapi` 1.4.17 (escapes OpenAPI
  values in the Swagger UI and Scalar pages), `@opentelemetry/*` 2.12.1 and
  0.223.1, `jose` 6.2.17, `turbo` 2.11.11, `portless` 0.15.13, `nitro`
  3.0.261103-rc, `@solidjs/start` 2.1.0, `wrangler` 4.156.1 (with the root override of `@cloudflare/vite-plugin` raised to 1.67.0, the release that pins that Wrangler, so the tree carries one Wrangler), `oxlint` and
  `@oxlint/plugins` 1.90.0, `lucide-solid` 1.66.0, `@shadcn/lint` 0.2.3, and
  `three` and `@types/three` 0.187.0.

  Effect's tracers now leave a successful span's status Unset rather than Ok.

  `mime` stays on 4.0.7 in `@shared/infra`: Wrangler 4.156.1 still bundles 4.0.7,
  and the asset upload types every file the way that copy does.

## 0.1.0

### Minor Changes

- New rule `house/no-literal-motion`, at `error` in product `src/`: a written duration, delay or easing in a `transition` or `animation` (class strings, style objects, injected stylesheets, vendor-prefixed properties included), Tailwind's `duration-*`, `delay-*` and `ease-linear` and their arbitrary forms, Tailwind's `ease-in`, `ease-out` and `ease-in-out` wherever they read Tailwind's own curve rather than an app's theme token (everywhere but cire, and `ease-in` in cire too), and `transition-all` are reported, so a motion reads the token for its job. Its matcher, `scripts/lib/motion-literals.ts`, also runs over `.css` and `.astro` files through `scripts/check-motion-literals.ts`, which CI runs. In cire, the hero fades, the scroll cue, the closing band, the marketing site's reveal, fan and cross-fades and the envelope's prompt now scale their durations by `--motion-scale` like every other cire duration, which changes nothing on screen; the envelope's prompt fades in on cire's `--ease-out`. The RSVP fill's sweep and the envelope's cover keep their written times, each with its reason: both are timed with script. The `cire-invite-envelope` flow now checks that a phone lays out only the hero's narrow crop layer and a desk only the wide one, each fading on 0.7s.

## 0.0.19

### Patch Changes

- `no-tracker-ref-in-comment` reports a state-review (`G-`) or design-review (`U-`) finding tag in a comment, as it does every other review finding tag. Its message for a finding tag now says the tag means nothing without the review that raised it, which holds for the public `G-` and `U-` tags as well as the tracker's.

## 0.0.18

### Patch Changes

- Add the `no-serial-effect-concurrency` house rule: `{ concurrency: 1 }` in shipped source is an error unless suppressed with a reason.

## 0.0.17

### Patch Changes

- Add the `no-sequential-independent-await` house rule: two adjacent awaited reads in shipped source where the second ignores the first's result are an error.

## 0.0.16

### Patch Changes

- Dependency bumps within the caution window: `astro` 7.4.4, `@astrojs/solid-js`
  7.1.0, `@astrojs/cloudflare` 14.4.3, `motion` 13.5.1, `cropperjs` 2.3.1,
  `lucide-solid` 1.59.0, `effect` 4.0.7, `jose` 6.2.14, `oxlint` and
  `@oxlint/plugins` 1.88.0, `oxfmt` 0.73.0,
  `lefthook` 2.2.2, `turbo` 2.11.9, `bun-types` 1.4.4, `portless` 0.15.12,
  `@opentelemetry/*` 0.223.0 and 2.12.0, `vitest` and the `@vitest/*` packages
  5.0.5. `@shadcn/lint` stays on 0.1.0: 0.2.3 flags the `AccountMenu` trigger
  classes in `musubi/social`.

  `cropperjs` 2.3.1 adds a named `Cropper` export beside the default, so
  `ImageCropModal` imports the named one.

  `bun-types` 1.4.4 widens `Subprocess.signalCode` to `number | Signals | null`.
  The dev-urls test now normalises the signal to a string before comparing.

  `solid-js` stays on 1.9.15: 1.9.18 changes effect timing that two component
  suites assume (the URL fragment write and a list count).

## 0.0.15

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.0.14

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.0.13

### Patch Changes

- Pin the module-doc shape for a file whose line 1 holds a pragma, and use it in the two haptics tests (englishstreetventures/osn#928).

  `house/no-stacked-doc-block` gains a fixture with a `// @vitest-environment` pragma on line 1, a module doc block, an `import`, then a declaration with its own doc block. The rule reports nothing for it, because it never reads the comments in front of an import. The rule itself is unchanged.

  In `@cire/host` and `@cire/vendor`, `tests/lib/haptics.test.ts` had its module doc merged into the doc block of `load()`. The module doc now sits under the pragma and above the `import`, and `load()` keeps its own one-line doc. Comments only; no test or behaviour changed.

## 0.0.12

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.0.11

### Patch Changes

- `@tools/oxlint-house`: new `no-unbounded-in-array` rule, on at `error`. It reports drizzle's `inArray` or `notInArray` when the list's length is not fixed by the source: each element is one bound parameter, D1 refuses a statement over 100, and `bun:sqlite` allows 999, so the overflow shows only in production. `jsonEachIn(list)`, a subquery, an array literal and same-file `as const` tuples pass; a list that an enforced cap keeps under 100 is suppressed on its line with a reason that names the cap.

  `@cire/api`: the organiser's premium-template read, a household's events on the invite, the carried-code check on an import preview, the vendor inbox's org filter and the before-image prune bind their id lists as one JSON parameter.

## 0.0.10

### Patch Changes

- Keep a cold CI test run from hanging. The R2 walk test now drives workerd's R2
  through a small Worker script, one request per call with plain JSON back,
  instead of Miniflare's proxy, whose every property read on a listed object is a
  blocking round trip. The cron tests in `tests/index.test.ts` and the three
  oxlint-house tests that lint with the root config get a 30 s budget instead of
  bun's 5 s default. Tests only.

## 0.0.9

### Patch Changes

- `@cire/api`: every `WEB_ORIGIN` entry must now be an exact origin over
  `https://`; `http://localhost` is accepted only outside a deployed tier, the 503
  names a bad entry by position, and the cron digest skips itself on the same
  failure. The image serve warnings log the slot kind instead of the cache slot,
  which carried the wedding slug.

  `@tools/oxlint-house`: new `no-module-scope-process-env` rule, on for
  `cire/api/src/**`, reporting a `process.env` read that runs while a Worker
  module loads.

## 0.0.8

### Patch Changes

- `house/no-tracker-ref-in-comment` now catches every spelling of a private-tracker reference, not only `osn-tracker#N`.

  The pattern is `\b(?:osn-)?tracker[ \t]*#\d+`, case-insensitive: both the `osn-` prefix and the space before the `#` are optional, so `osn-tracker#98`, `tracker#98`, `osn-tracker #98`, `tracker #98` and `Tracker #98` all report.

  Each variant was found live only _after_ a narrower pattern had shipped and the tree had been declared clean. The bare `tracker#N` spelling surfaced first — 35 occurrences across `osn/api`, all invisible to the original `osn-tracker#N` pattern. Widening for that then left the spaced forms still hiding, and they turned out to be 22 more occurrences across 15 files (`#98`, `#287`, `#388`, `#454`, `#616`–`#619`, `#635`) in packages the earlier passes had reported as fully clean. Verified against the full tree before widening again: every match is a genuine private-issue citation, no false positives.

  Two of those occurrences were not comments at all, so no comment-scoped rule would ever have caught them — a runtime error message shown to anyone who trips the `motion` SSR stub, and an `::error::` annotation printed into CI logs on every violation of the Astro test-route guard. Both are fixed in this changeset's sibling packages; the rule cannot police string literals and is not being asked to.

  A **bare `#N` is still deliberately not matched**, and the rule now says why in its own source: that shape is an ordinary public cross-reference, and flagging it would fire on healthy comments. The consequence is a trap worth naming — dropping only the word `tracker` from a reference silences the rule while leaving a number that resolves to an unrelated issue in the public repo, so the edit looks clean and quietly invents a wrong cross-reference. A rewrite therefore removes the whole reference, never just its prefix.

  Mutation-tested rather than only run to green: the space allowance was reverted, the new fixture confirmed to fail, then restored.

## 0.0.7

### Patch Changes

- Add `house/no-tracker-ref-in-comment`, an oxlint rule that flags a comment carrying work-tracking state or a bug's history.

  Four shapes, each reported separately with its own message and pointed at the line it sits on rather than the top of the block containing it: an `osn-tracker#` issue number, a review finding tag (`\b[CDPST]-[A-Z]\d+\b`, covering the security, perf, tests, docs and compliance tiers, single- or multi-digit, and matched mid-line so a parenthesised `(S-M1)` or a prefixed `IB-S-L2` is caught), a phase or plan code (`\b[A-Z]\d+:`), and past-tense narration ("used to be", "was reported as"). All four stop resolving once the issue closes or the plan ships, and the code they annotate is then left with a reason nobody can look up — and osn is public, so a comment naming a private tracker finding is a disclosure as well as a dead link.

  A bare `#123` is deliberately not matched: that is an ordinary public cross-reference, and flagging it would make the rule fire on healthy "follows the approach in #123" comments. Present-tense "reported as" is likewise left alone — it is ordinary prose ("anything slower is reported as a timeout"), and only the past-tense form reliably marks narration.

  The rule ships at `"warn"` rather than `"error"`. `bun run lint` runs oxlint unscoped over the whole tree with no `--deny-warnings`, and it reports 1600 references across 483 files today (1396 finding tags, 101 plan codes, 60 tracker issues, 43 narrations), so `"error"` would fail every pull request's lint job — including the one adding the rule. The cleanup that clears those files raises the severity as its last step.

  A citation to a standard that numbers its clauses — the Copenhagen Book, an RFC, NIST, OWASP, WCAG, ISO, FIPS — is exempt from the plan-code pattern. Those numbers look identical to an internal phase tag and are the opposite thing: a stable external reference, which is the kind of pointer the convention exists to encourage. A bare plan code on the same line still reports.

  A reference is reported once per occurrence rather than once per comment, so a line carrying two tags reports twice and a single pass over the warnings clears the file. The phase-code pattern refuses a match preceded by a hyphen, because a finding tag used as a label ends in a colon as well and would otherwise report a second time as a plan code that was never there.

  The convention was not written down anywhere before, so the rule and its documentation land together. `wiki/conventions/code-comments.md` is the new page — what earns a comment, the four references that rot, what to write instead in order of preference (a rename, then a `@see` to a wiki path or public issue, then an inline reason), and where the line sits on length. CLAUDE.md gets a one-line Conventions row pointing at it, and an entry in the wiki-navigation table.

  A stable reference is the encouraged form, not a banned one: a wiki page by repo path, or a public `englishstreetventures/osn` issue. Only the private tracker's IDs and the finding tags are out, and a bare `#123` was never matched.

  oxlint's jsdoc plugin is turned on alongside, at `warn`, for the five rules that measured zero hits across the tree — `empty-tags`, `require-param-description`, `require-returns-description`, `no-defaults`, `implements-on-classes`. They only ever fire on new drift, and together they say a tag you write must carry content. `require-param` and `require-returns` are deliberately excluded: they would add 1624 and 1934 warnings asking for a restatement of a signature TypeScript already carries, which is the redundant-comment problem in a tag's clothing. Two further rules are explicitly `off` because listing the plugin enables its whole set and both sit in the correctness category this repo treats as an error — `require-yields` wants a tag on every generator, which here means every `Effect.gen`, and `check-tag-names` reads a scoped package name wrapped onto the start of a line as a tag.

## 0.0.6

### Patch Changes

- Add `house/no-stacked-doc-block`, an oxlint rule that fails a declaration with more than one doc block in front of it.

  Only the last block is attached. The earlier ones document nothing, an editor shows the reader the wrong text on hover, and whatever the first block was really describing has quietly lost its comment — which is how `osn/api/src/lib/arc-middleware.ts` ends up with a block naming `requireArc` sitting on a different function.

  The rule reads the comments before a declaration through `sourceCode.getCommentsBefore` rather than measuring line gaps, so a blank line between two blocks is treated as the same defect it is. A block opening the file is exempt: that one documents the module, not whatever declaration follows it. Reports once per declaration and counts the blocks in the message.

  64 sites across 62 files today — 18 with no gap at all, 46 separated only by blank lines, four of them in auth code. It ships at `warn` for that reason and goes to `error` once the list is clear. The count was arrived at twice, once by the rule and once by an independent line-based scan, and the two agree.

  `jsdoc/check-tag-names` moves from `off` to `error` with `typed: true`, which is what turns the closed tag set in `wiki/conventions/code-comments.md` into a gate: the rule denies any tag it does not recognise, covering every TSDoc-only spelling (`@remarks`, `@defaultValue`, `@typeParam`, `@inheritDoc`, `@packageDocumentation`, `@alpha`, `@beta`) and anything invented. It does not reject the classic-JSDoc spellings — `@example`, `@throws`, `@internal`, `@since`, `@public`, `@override` all pass — so keeping those out stays a convention a reviewer enforces. `typed: true` additionally rejects tags duplicating what TypeScript states, and was measured to add no diagnostics of its own.

## 0.0.5

### Patch Changes

- Close five review gaps in `house/no-non-subscribing-store-read`.

  The rule matched only `cache.get(id)?.accessor()` written as one direct chain. It now also catches the same bug split across two statements — `const entry = cache.get(id)` followed by `entry?.accessor()`, or by a guarded `if (!entry) return; entry.accessor()` — which is the established idiom this codebase already reaches for once a reader does more than one thing (`patchCachedEvent` in `events-store.ts`). A zero-argument call is what tells that guarded read apart from a guarded setter call like `patchCachedEvent`'s own `entry.setEvents(...)`, so the setter path stays unflagged without naming it specially.

  The exemption for `peekCached*`/`hasCached*` was a bare `startsWith` test on the nearest named function, so a local helper named `peekCachedRows` nested inside an unrelated function inherited the exemption, and the prefix alone couldn't tell a real `peekCachedTasks` from a coincidental `peekCachedTasksReactively`. It now requires the name to match `/^(peekCached|hasCached)[A-Z]/` and the function to be exported at module top level — reaching `Program` via an `ExportNamedDeclaration` without passing through another function first.

  `boundName` (shared with `no-in-operator-key-guard`) now also derives a name from a class `MethodDefinition`/`PropertyDefinition`, so a `peekCachedTasks` written as a class method or field arrow is recognised instead of false-flagged.

  `oxlintrc.json`'s override widened from `cire/host/src/lib/*-store.ts` — which missed nested paths and never matched at all against an absolute path — to `cire/**/*-store.ts`, now also covering `cire/vendor/src/lib/{enquiries,vendor}-store.ts`. Enabling the rule unscoped across the whole repo produces zero diagnostics; `cire/**` is chosen anyway to hold the blast radius to the one product whose organiser-cache convention it encodes.

  The fixture suite now asserts `diagnostics.length` and the reported line for every broken fixture, not just the reported file set, and adds fixtures for both escapes above plus the shapes the rule deliberately still misses (an aliased `cache` identifier, a computed accessor) — each pinned with a comment stating whether it is expected to report.

## 0.0.4

### Patch Changes

- Take oxlint and @oxlint/plugins 1.80.0 (from 1.78.0) and oxfmt 0.65.0 (from 0.62.0).

  oxlint 1.80 newly errors on five sites in this tree, all of them fair:

  - `cire/api/src/services/spreadsheet.ts` had a real, invisible U+FEFF sitting in the docblock that explains why an invisible U+FEFF breaks CSV imports. Replaced with a written-out escape sequence, which is what the comment meant to show.
  - Four indirect `(0, eval)` calls across `cire/host/tests/lib/theme.test.ts` and `cire/vendor/tests/lib/theme.test.ts`, which deliberately execute the real inlined theme boot script. 1.78 only caught the direct form; 1.80 catches `(0, eval)` too. Each now carries the same `no-eval` disable comment a sibling site in the same file already had.

  oxfmt 0.65 reformats nothing — 1435 files unchanged.

## 0.0.3

### Patch Changes

- Check file modes in the vendored anti-slop tree.

  `SHA256SUMS` hashes contents and the guard's file-set diff compares names, so flipping a vendored file from `100644` to `100755` passed both halves and landed with nothing firing. Nothing in that tree is executed — oxlint imports the modules — so the bit changes nothing at runtime; what it changed was the truth of the claim the tree makes, which is byte-for-byte fidelity to a reviewed copy, and which `wiki/compliance/soc2.md` cites as an integrity control.

  Asserted as an invariant — every tracked file is `100644`, or `120000` for a symlink — rather than recorded as a second column in the manifest. That keeps `SHA256SUMS` a plain `shasum -c`-readable file, leaves the re-vendor recipe unchanged, and means a re-vendor that genuinely brings an executable fails the check rather than passing quietly.

## 0.0.2

### Patch Changes

- Close the gaps in the guards around the dependency and vendored-plugin surface. No rule changes; this is the wiring that decides whether the guards run at all.

  - `scripts/verify-vendored-anti-slop.sh` now takes an optional base ref. With none — lefthook's pre-commit hook, and the CI steps ahead of `bun install` — it only proves the tree matches its own `SHA256SUMS`, same as before. With one — CI's `script-tests` job, on pull requests, passed the PR's base SHA — it also fails a change to `tools/oxlint/anti-slop` that does not move the pinned upstream commit in that directory's `README.md`. The checksum half is a self-certification: regenerate the manifest after an edit and it certifies whatever the tree now holds. The pin half is what that manifest cannot do, and it lives in the same script because it guards the same tree.
  - `.github/CODEOWNERS` now covers the paths a change could route around a guard through: `bun.lock`, `.bun-version`, every workspace `package.json`, `bunfig.toml` at any depth, and the five `wrangler.toml`/`wrangler.jsonc` files that name production routes and bindings.
  - `.github/workflows/ci.yml` declares `permissions: contents: read`. Nothing in it writes an issue, a comment or a package, and the default token is write-all on this repository.
  - `check:release-age-excludes` runs in `lefthook.yml` on pre-push, not only in CI, and it now also refuses a second `bunfig.toml` below the repository root. Bun reads the file nearest the working directory, and several scripts run with `--cwd`, so a second one would set the install policy for those runs while the guard went on passing against the root file.
  - The re-vendor recipe in `tools/oxlint/anti-slop/README.md` generates the manifest with `find . ! -type d` rather than `-type f`, so it agrees with the checker's `git ls-files` on what counts as a file. A vendored symlink used to read as a spurious diff.

## 0.0.1

### Patch Changes

- Add `house/no-in-operator-key-guard`, an oxlint rule that fails a type predicate decided by the `in` operator.

  `in` walks the prototype chain, so a guard written as `value is keyof typeof MAP` returning `value in MAP` also accepts `constructor`, `toString` and `__proto__` — and then tells every caller downstream that an inherited `Object.prototype` member is a real entry in the map. `Object.hasOwn(MAP, value)` asks the question the guard meant to ask.

  The rule matches the parameter the predicate narrows rather than the literal `keyof typeof` syntax, so it catches the aliased form too. It stays quiet on a string-literal discriminant (`"foo" in value`), on `#brand in value`, and on any `in` outside a type predicate.

  The rule lives in a new `@tools/oxlint-house` workspace, kept separate from the vendored `tools/oxlint/anti-slop` tree, which is a verbatim upstream copy and must not gain files.
