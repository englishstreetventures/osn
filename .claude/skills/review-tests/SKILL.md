---
name: review-tests
description: Use when checking whether a branch is adequately tested — building and running the affected workspaces, then auditing changed code for missing test files, untested exports, untested error paths and untested routes — and reporting gaps with T-M/U/E/R/S IDs in the four-field format.
---

Build the affected workspaces, run their tests, and audit what the branch changed against what the branch tests.

`$ARGUMENTS` may name the affected workspace paths. Whether or not it does, start from the diff.

## Step 0 — Write the report skeleton before you audit anything

Do this before the diff, before building anything. The file is the deliverable:
a run that leaves a differently-shaped file has produced nothing, however good
the audit inside it. Writing the shape now means the rest of the run only fills
it in — and it survives a toolchain that turns out to be broken, which is the
case this report most often has to describe.

Copy this verbatim. The report file is `TEST-REVIEW.md` unless the task named
another:

```bash
cat > TEST-REVIEW.md <<'EOF'
## Build

None

## Tests

None

## Coverage gaps

None

## Files audited

None

## Not run

None
EOF
```

Those five `##` headings are the whole permitted set, and that is their order.
Replace a `None` as you fill its section in; leave it where the section really
is empty. `## Not run` keeps that name even when what it records is the whole
toolchain — `## Statement of limitations` is not it. Never add a sixth `##`:
`## Summary`, `## Verdict`, `## Scope and method` and `## Bottom line` are the
ones that get invented, and none is allowed. A summary sentence goes at the top
of `## Coverage gaps`; anything the toolchain stopped you doing goes in
`## Not run`.

**From here on this file is only ever edited, never rewritten.** Every later
change replaces a `None`, or inserts text under a heading that already exists.
Do not compose the report in your head and write it out whole at the end — a
single write to `TEST-REVIEW.md` discards the shape this step just established,
and that is the one way this run fails outright however good the audit is. If
you find yourself about to write the whole file, you have lost the skeleton:
read it back first and edit what is there.

**A gap is a bold label, not a heading.** `T-U1` goes on its own line as bold
text inside `## Coverage gaps`, exactly as **Finding format** shows below.
Promoting it to `## T-U1` adds a top-level section, and a run whose gaps each
became a heading fails the shape check with five correct sections still sitting
in the file. The same goes for `## Summary`, `## Verdict` and anything else the
audit suggests along the way.

Every gap carries a `T-` ID in the four-field format. **Record each gap the moment you have it:** write it under `## Coverage gaps` before you read the next file, and fill `## Build`, `## Tests` and `## Files audited` as each one finishes, not in one pass at the end. A run that a usage limit or an error stops keeps what the file already holds, and a reviewer resumed later starts from that file, not from memory. What each section holds is under **Report shape** at the end of this file.

## When a step cannot run

**No step is a stop.** A failing build, a failing test, a missing package manager, no network — each of those is a result to record, not a reason to abandon the run. Steps 3 and 4 read source and tests from disk and do not need a working toolchain, so they run regardless. Record what did not run, and why, under `## Not run`.

## Step 1 — Resolve the base and the workspaces

```bash
BASE=$(git config --get branch.$(git branch --show-current).gh-merge-base || echo main)
DIFF_BASE=$BASE
git merge-base --is-ancestor "$BASE" "refs/remotes/origin/$BASE" 2>/dev/null && DIFF_BASE="refs/remotes/origin/$BASE"
git diff --name-only "$DIFF_BASE"...HEAD
```

A stacked branch does not merge into `main`; taking the base from `gh-merge-base` keeps the parent branch's files out of this branch's diff. `$DIFF_BASE` is `origin/$BASE` when the local branch is behind it: local `main` lags `origin/main` in the worktree layout, and a diff against it reports other pull requests' files as this branch's.

The affected workspaces are the packages owning those files. Map a path to its package by walking up to the nearest `package.json` and reading its `name`. A walk that reaches the root `package.json` (`name: osn`) found no workspace: the file sits outside them all, in `scripts/`, `wiki/`, `.claude/`, `.github/` or the root itself. Never run the root's `build` or `test` for it — both are turbo over the whole monorepo. Run `bun run test:scripts` instead, with the Bash tool's `run_in_background` since it waits for its turn, for any such file: it tests `scripts/`, and some of its tests load real files from elsewhere in the repository — `.github/workflows/`, `.claude/agents/`, `.claude/skills/`, `.agents/skills/` and `skills-lock.json` among them — so a branch that changes only a workflow or a skill can still fail it. Add `bash` for any `scripts/tests/*.test.sh` the branch touches; `bun test` does not collect those. A `wiki/` page has no test of its own; `review-docs` checks its links with `bun scripts/check-wikilinks.ts`.

## Step 2 — Build and test each workspace

Build:

```bash
bun run --cwd <workspace-path> build
```

Then tests, once per workspace. `test:run` runs a package's tests once; use `test` instead where there is no `test:run`:

```bash
bun run --cwd <workspace-path> test:run   # most workspaces
bun run --cwd <workspace-path> test       # no test:run
```

If the workspace has neither script, it has no test surface — record that; it is itself a finding if the branch added source to it.

Record for each workspace: build pass or fail, test counts, pass or fail. Quote the shortest decisive line of any failure — a failing assertion, not the whole log.

A failure does not end the run. A test that fails on this branch is the most important thing in the report; carry it into `## Tests` and keep going.

## Step 3 — Find the tests for the changed code

Tests live in `tests/` at the package root, mirroring `src/` — every package, `cire/*` included. `src/services/foo.ts` pairs with `tests/services/foo.test.ts`. Test-only support code (mocks, request harnesses, fixtures) lives under `tests/` too, so `src/` holds nothing test-shaped. `scripts/` is not a workspace but follows the same rule, shell tests included. The one carve-out is the Miniflare-backed D1 lane at `tests/d1/` (cire's at `tests/db/`), which only `bun run test:d1` runs.

**Resolve where a package's tests actually are from what is on disk, never from the convention alone.** `cire/*`, the three landing sites and `scripts/` once kept tests beside their source, so an old branch, a vendored tree, or a branch that has not rebased may still be co-located. Run this first, and let it — not this page — decide what pairs with what:

```bash
ls <workspace-path>/tests 2>/dev/null; find <workspace-path>/src -name '*.test.ts*' | head
```

A changed source file with no test file in **either** location is `T-M`. A test file the branch **adds** under `src/` is `T-S` — it is in the wrong place under the current convention and the runner may not even collect it. Tests already sitting beside their source in a checkout that predates the move are not a finding, and proposing to relocate them is out of scope for a review of this branch; say so on the line rather than reporting it.

## Step 4 — Audit each changed source file

For each changed source file, open it and its test file together and check:

- **Every new or changed export is called by a test.** Grep the test file for the identifier. An export nobody calls is `T-U`. Do not count a test that imports a module and never touches the function.
- **Error paths are asserted.** For Effect services, a tagged error (`EventNotFound`-style) is asserted with `Effect.flip`. A happy-path-only test of a function with failure modes is `T-E`. See `wiki/conventions/testing-patterns.md`.
- **New routes have HTTP tests.** An Elysia route needs an integration test through `createXxxRoutes(createTestLayer())` — status codes, and the authorisation gate as well as the success. A route tested only through its service layer is `T-R`.
- **Both sides of a gate are tested.** A middleware, role gate or entitlement check needs a test that it *denies*, not only that it permits. A permit-only test is `T-E`.
- **Every handler in the diff: enumerate what it accepts as a caller, then check the tests present each one.** Do this as a step, not as a glance, because the thing that goes untested is a *branch* of an auth path rather than a whole function, and nothing in the diff looks missing.

  1. For each changed route or handler, find what authenticates it — a `resolveCaller`, a `requireAuth`, a middleware, a session lookup. **Open that resolver even when it is not in the diff.** It usually is not: a branch adds routes and reuses the resolver the repo already had. Its being on the base branch does not put it out of scope, because what is under audit is not the resolver — it is whether *this branch's tests* exercise the ways in it.
  2. List every credential it accepts. A resolver that takes `Authorization: Bearer …` **or** a session cookie accepts two, and they are two separate paths through the handler.
  3. For each, grep the branch's test file for a case that presents it. A credential no test presents is `T-E`, and it is the same finding whether the resolver is new or not.
  4. For each, grep for a case that presents it *wrongly* — absent, malformed, expired, or naming no live session. Missing is `T-E` too, and this is the half that matters most: **a positive-only test cannot tell a working credential lookup from a handler that authenticates nobody**, because both make the request succeed. Say that sentence in the `Why`; it is the argument the finding rests on.

  Name the specific cases in the `Solution` — not "add cookie tests" but "one case presenting a valid session cookie, and one presenting a cookie that names no live session, asserting 401". Do not accept "covered by the resolver's own suite" as an answer: the resolver's tests prove the resolver works, not that the route reaches it.
- **Boundaries are covered.** Empty arrays, maximum lengths, invalid IDs, a cap at exactly its limit and one over. Missing boundaries are `T-S`.
- **A test that needs real CSS or layout is in the right project.** Computed classes, layout, and anything reading geometry belong to the Chromium Vitest project, not jsdom — `wiki/conventions/browser-tests.md`. A layout assertion in a jsdom test is `T-S`, and usually a test that cannot fail.

**Check the shape once, as soon as the first gap is in the file.** Not at the
end — by then a clobbered skeleton has cost the whole run:

```bash
grep -c '^## \(Build\|Tests\|Coverage gaps\|Files audited\|Not run\)$' TEST-REVIEW.md
```

It must print `5`. If it prints less, the skeleton from Step 0 was overwritten
rather than edited: restore the five headings, put the gap back under
`## Coverage gaps`, and edit from then on.

A test asserting only that a function returns without throwing is not coverage. Say so, as `T-U`, and name what it should assert.

**E2E first; isolated tests need a failure list.** The rules are in `wiki/conventions/testing-patterns.md` §What to test, and when. E2E tests live in `tools/e2e`; how to add a flow and read its artifact is §The end-to-end suite on the same page. Hold the branch to them:

- A complex feature (a flow across routes, screens or services) with no E2E test is `T-M`, even when unit tests cover its parts. The `Solution` names the flow to add under `tools/e2e/tests/flows/`, not more unit tests.
- A branch that adds or changes a flow has run each changed flow once (`bun run --cwd tools/e2e e2e <flow>`), and its test plan says so. Read that run's `results.json`: a value in the flow's record that could differ between runs (a random number, a generated id, a timestamp, a measured pixel, a status a run-wide rate-limit window decides) is `T-S`. The daily `E2E determinism` job compares two whole runs and catches what review misses; no pull request runs it. A flow that waits on time (`waitForTimeout`, `setTimeout`, `networkidle`) or checks only the UI when the action writes a row is `T-S`.
- An E2E test that ends without writing an artifact (a trace, screenshots, a JSON results file), or whose artifact changes between runs (unseeded data, the real clock), is `T-S`.
- A unit or isolated test the branch adds is `T-S` unless `NEW-FEAT.md` lists, from before the code, the failure mode it guards. Unit tests written after the code to cover it are the low-signal kind this repo deletes. The `Solution` is to delete the test, or to name the listed failure it maps to.
- Never propose an isolated unit test as a gap's fix when an E2E test can reach the behaviour.
- Never propose deleting a test that checks a refusal or a redaction (an authorisation gate, a permission table, a rate limit, a CSP, an input rejection, log redaction) unless you name the existing test that checks the same refusal; a flow step is not such a test (`wiki/conventions/testing-patterns.md` §Cutting tests).

**No tautological tests.** A test that cannot fail however the code under test changes is not coverage, and it is worse than no test: it reads as coverage. Check every test the branch adds or changes against these shapes:

- **It asserts its own setup.** A mock is told to return `X` and the test asserts `X` came back, with no code of ours transforming it on the way. The same goes for a fixture written and then read straight back.
- **It computes the expected value the way the code does.** The expectation calls the function under test, or copies its formula, so a wrong formula is wrong on both sides.
- **It asserts a hand-written mirror.** A constraint test against a `CREATE TABLE` string, a list of values typed out beside the constant it claims to check, a type restated as a literal. It proves what the author typed, not what the source declares.
- **Its assertion cannot be false.** `expect(true)`, `toBeDefined()` on something just constructed, `toBeTruthy()` on an object, a snapshot of a mock's output, or `expect.anything()` where the value matters.
- **It asserts nothing a user or caller sees.** It checks that a mock was called, and not what the call did.

**No tests that cost more than they catch.** A test the branch adds or changes is `T-S` when it matches a shape in `wiki/conventions/testing-patterns.md` §Cutting tests: it pins implementation detail (class strings, a mocked child tree read through props, `mock.calls` on an internal collaborator, formatter construction counts), it repeats an E2E flow step or a sibling test, it asserts nothing (an opt-in flag, `expect-expect` disabled), or it waits out a real clock constant such as an undo window. The `Solution` is to delete it, naming the flow step or test that covers the behaviour, or to move it to fake timers with a setup that still fails when that behaviour breaks. Reading does not prove a cover; seeing it fail does. Mark a cover `unproved` unless you saw it fail under a break of the line the test guards, so whoever makes the cut breaks the line first, and say when it is only a flow step: §Cutting tests says when such a cut may go ahead. A browser-tier test that reads no layout or computed style is `T-S` too.

When the task is a sweep of a package's whole test tree rather than a branch, classify every test file into those four shapes plus "keeps real value", read each case before proposing its removal, and cite for each proposed removal the named test or flow step that covers it. A cover counts only when it meets every condition under **Choosing a cover** in `wiki/conventions/testing-patterns.md` §Cutting tests, so read that list before the sweep starts. The one sweeps miss most: the cover reaches the guarded line through the same entry point as the case — the same function, method or component — not through a sibling method that shares a helper. Name, too, the single source line whose break the case catches, and why the cover catches the same break, and mark every cover you did not see fail under that break `unproved`, as above; make the break as **Proving it** there says. To see one fail without touching the branch, break a copy of the worktree (`wiki/conventions/testing-patterns.md` §Commit before you red-proof). A proposal made from a line range alone is not a finding. A proposed deletion of a refusal, a role gate, a redaction, a per-currency money case or a drift guard stays out of the list unless its cover is a named test, not a flow step, that you saw fail under the break.

To test a suspect, ask: if I broke the line this test names, would it go red? When the answer is no, that is `T-U` for the export it claims to cover — the export is untested. Name the real behaviour to assert in the `Solution`, and in the `Why` name the change that would pass unnoticed.

For changed cire source, Step 5 runs this check mechanically. Reading still
comes first: a mutant survives only on a line that runs, so a test that never
reaches the code shows as `NoCoverage`, not as a tautology.

**A comment is a claim, not a test.** A `// covered by the integration suite`, a
describe block named after a case it never asserts, or a doc comment listing
error modes is not evidence any of it runs. Grep for the assertion. Coverage is
what an assertion would go red over, nothing else.

## Step 5 — Mutation-test the changed cire source

Every `cire/*` package with tests has a `test:mutation` script that runs
Stryker: it breaks one line at a time and reports each break no test noticed.
Other products have none yet; for them this step is `not applicable`, not
`NOT RUN`.

**Only when the brief says you are alone in the worktree.** Stryker mutates a
copy in `.stryker-tmp-cire-<pkg>/` at the repo root and leaves tracked files
alone, but it is a build-sized load, and two runs in one checkout share that
directory. Not alone: record each run you would have made under `## Not run`.

For each affected cire package, run it on the **lines the branch changed** —
`--base "$DIFF_BASE"` (which implies `--changed`) mutates only the added and changed lines under the
package's `src/`, so every mutant it reports is the branch's. Never the whole
package, which takes hours. Run it in the background (the shell's foreground
limit is ten minutes) and keep auditing while it runs:

```bash
bun run --cwd cire/<pkg> test:mutation --base "$DIFF_BASE" > <scratch>/mutation-<pkg>.log 2>&1
```

It prints `no changed source lines` and exits 0 when the branch changes no
source there — record that and move on. `@cire/api` will not start without
`STRYKER_TESTS`, the test files that cover the mutated code — the paired files
from Step 3, never `tests/db/`:

```bash
STRYKER_TESTS='tests/lib/money.test.ts' bun run --cwd cire/api test:mutation --base "$DIFF_BASE"
```

A run that stops with `No tests were executed` means no test imports a mutated
file: report each such file as `T-M` (no test file reaches it), not as a run
that failed.

First check the log's `Ran N tests per mutant on average` line. `0.00` means
the runner ran no tests at all and every survivor is false — record the run
under `## Not run` with that line quoted, and report no gaps from it.

Read the `[Survived]` and `[NoCoverage]` entries from the log. Each prints the
file, the line and the change. Each one is a gap:

- a survivor or `NoCoverage` in an error path, a gate or a denial is `T-E`;
- any other is `T-U` for the export the line belongs to.

Group survivors that share one missing test into one gap. Quote the mutation in
the `Issue` (`cire/api/src/lib/money.ts:42 — \`<\` → \`<=\` survived`), and in the
`Solution` name the input that tells the two versions apart. A mutant that
cannot change behaviour (an overwritten default, log wording) is not a gap:
list it under the file's line in `## Files audited` as `equivalent mutant` with
the reason. Put each package's mutation score and survivor count in
`## Tests`.

## Finding format

IDs: `T-M1`, … missing test file; `T-U1`, … untested export; `T-E1`, … untested error path; `T-R1`, … untested route; `T-S1`, … suggestion. The counter increments within each tier across the whole report.

Each gap uses exactly this structure:

```
**T-U1** — <short title>
**Issue:** What is untested, with the file and the export name.
**Why:** The failure mode this leaves undetected — what could break in production and no test would go red.
**Solution:** The test to add, named after the pattern it should follow.
**Rationale:** Why that test closes the gap.
```

Tiers:

- **Missing (T-M)** — a changed module with no test file in either layout.
- **Untested export (T-U)** — a new or changed export no test exercises.
- **Error path (T-E)** — failure and denial cases unasserted.
- **Route test (T-R)** — a new route with no HTTP integration test.
- **Suggestion (T-S)** — edge cases and test-placement improvements worth adding.

## Report shape

The file already exists — Step 0 wrote it, with the five sections in order.
Keep that. This section says what goes in each one.

`## Coverage gaps` holds the gaps, in the four-field format above.

`## Build` and `## Tests` list every affected workspace with its status, and test counts where they ran.

`## Files audited` lists **every changed source file** from the Step 1 diff, one line each, with the test file it pairs with and a verdict — a gap ID, or `covered`, or `not source` (lockfiles, generated output, fixtures, migrations). A file you did not open is not covered; say you did not open it and why.

`## Not run` lists every gate that could not run and the reason. An empty section is the good case; an absent section reads as a claim that everything ran.

### Check the file before you finish

Once every area is covered, end the file with one line that is not a heading: `**Review complete.** <n> gaps.` Neither count below depends on that line, so the counts pass on a partial file too. A file without the line is a partial review, and a resumed run finishes it.

Run these two counts on the file you just wrote:

```bash
grep -c '^## \(Build\|Tests\|Coverage gaps\|Files audited\|Not run\)$' <report-file>
grep -c '^## ' <report-file>
```

Both must print `5`. A first count under 5 means a section was renamed,
demoted to `###`, or overwritten while you were filling it in. A second count above 5 means you added a top-level section
of your own — the usual ones are `## Summary`, `## Verdict`, `## Scope and
method` and `## Bottom line`. None of those is allowed as a `##`. A summary
sentence goes at the top of `## Coverage gaps`; anything the toolchain stopped
you doing goes in `## Not run`.

If the build and tests pass and the audit finds no gaps, say "Build and test surface look good." — and still fill in `## Files audited`.
