---
title: Testing Patterns
description: Test conventions, patterns, and examples for the OSN monorepo
tags: [convention, testing]
related:
  - "[[backend-patterns]]"
  - "[[schema-layers]]"
  - "[[commands]]"
  - "[[bundle-size-guards]]"
  - "[[devloop-urls]]"
  - "[[browser-tests]]"
  - "[[infrastructure-as-code]]"
  - "[[realtime]]"
  - "[[tracing]]"
  - "[[billing-worker]]"
  - "[[sessions]]"
last-reviewed: 2026-12-31
---

# Testing Patterns

## What to test, and when

Three rules decide what kind of test a change gets. They come before every pattern on this page.

1. **End-to-end tests first, and ideally only.** A complex feature is proved by an E2E test that drives the real stack the way a user or caller does: browser, API, database. Reach for nothing else unless the E2E test cannot reach the behaviour. Code only an E2E flow covers gets its branch list in `NEW-FEAT.md` too: each branch the code takes and the flow step that reaches it, before the code exists.
2. **Every E2E test ends by producing an artifact.** It writes something a reviewer can check without rerunning the suite, and that comes out the same on every run: a Playwright trace, screenshots of the final state, or a JSON record of the requests and results. It runs against seeded data and a fixed clock, so a second run gives the same artifact. Name where the artifact lands in the PR test plan. The suite that does this, and how to add a flow to it, is [[#The end-to-end suite]].
3. **Isolated tests are written failure-modes first.** When a system must be tested on its own (a parser, a crypto routine, a rate-limit window, a state machine an E2E test cannot steer into every state), first write down every way it can fail. Put that list in `NEW-FEAT.md`, before any code exists. Write one test per entry, then the code that makes them pass. A test that maps to no listed failure does not get written. The list includes code the change does not touch but now reaches: when a client starts sending a field, or a write starts filling a column, every existing branch on that value was dead before and is live now, and mutation testing on the changed lines never mutates it. A gift-list change that sent `itemId` for the first time made the payment-page reuse lookup's `item_id` match decide where money went, and only a test review found it untested.

**Never write unit tests after the code.** A unit test written to cover code that already works describes what the code does, not what it must do. It goes green on the first run and stays green through the bugs that matter. Those tests are the low-signal kind this repo has deleted: constants asserted against themselves, mock echoes, "renders without crashing", snapshots of static markup, framework behaviour, types the compiler already checks.

The bar for keeping any non-E2E test: **name the real bug it catches that no E2E test would.** No name, no test. One exception: a test that checks a refusal or a redaction (an authorisation gate, a permission table, a rate limit, a CSP, an input rejection, log redaction) stays unless a named, existing test checks the same refusal. "An E2E test could catch it" is not enough; one has to exist. [[#Assertions that cannot fail]] lists the shapes that fail that bar most often.

### Changing a test

See a test written before its code fail for the right reason, and commit it, before the code exists. After that any session may change it, with no word from the owner, when the test is wrong or the plan has changed. Never loosen an assertion to get wrong code past it. Name a migration's test for what the migration does (`migration-wedding-month.test.ts`), with no timestamp in the file name or in a test's title: the migration takes a later timestamp whenever another one merges first.

### Cutting tests

Size and speed follow from the bar above, not from a ratio of test lines to source lines: every agent session reruns the suite, so a test that catches nothing costs time on every change. A test goes when it matches one of these shapes:

- **It pins implementation detail.** Tailwind class strings on a component whose look a browser test or a flow already checks, a child tree mocked out to read props pass through, `mock.calls` on an internal collaborator, a count of how often a formatter was built.
- **It repeats another test.** An E2E flow step or a sibling test checks the same behaviour. Name that step or test; "an E2E test could catch it" is not a name.
- **It asserts nothing.** A file behind an opt-in environment flag that only takes pictures, or one that disables `expect-expect`. Such a file belongs under `tools/`, not in the suite.
- **It waits on the real clock.** A test that sits out a five-second undo window uses fake timers instead; it keeps every assertion, and a setup that still fails when the behaviour it names breaks.

**Find flakes before planning.** Run the package's unit suite about 20 times, four copies at once, before choosing any cut. A case that fails under that load is fixed, with a time budget of its own or fake timers, and is never cut for being flaky.

**Choosing a cover.** Read each case before you cut it, and never cut by line range: most ranges one audit proposed held a refusal or a case no flow reached. Each removed case goes in the plan's table with the test or flow step that covers it afterwards. A cover counts only when all of these hold:

- **It runs the same entry point.** The cover calls the same function, method or component as the cut case, and reaches the guarded line from there. A sibling method that shares a helper does not count: rewire the cut case's method off the helper and that line loses its last test, with nothing turning red.
- **It holds whatever today's data holds.** A stack test that reaches a branch because one product declares a value today (a location hint, invocation logs left on, a file present in two directories) stops covering it the day that value changes, with nothing turning red. UI order is data too: a flow step that reaches a screen only because its nav item comes first today is no cover.
- **It tests the same layer.** A test of a function does not cover a test that runs the script around it: the script's argument parsing and exit codes are their own branch. A test in another package does not cover a library's case: that package may later be trimmed against this one, and this package's own mutation run no longer sees the line. `cire/envelope`'s `src/index.ts` scores 73.33 instead of 93.33 without "accepts every catalog id", the only case in the package that kills three of its mutants.

  *Measured 2026-11-16 — `bun run --cwd cire/envelope test:mutation --mutate src/index.ts`, with and without "accepts every catalog id" in `cire/envelope`'s tests*

- **It survives the same pass, and the next.** When two cases each name the other as cover, one of them stays; a cut table never lists a cover as a cut. A test that pins a design value, a motion timing or a formatter count carries no cut either: it may go later, and take the cut case's only check with it.
- **It holds what the cuts held together.** When two cuts name one cover, check what the two cases hold together that the cover lacks, not only what each holds alone. Anything found keeps one of them.
- **No wiki row names the case.** A row that lists the case as coverage, such as one in [[browser-tests#Current coverage]], is edited in the same pull request, or the case stays.

**A flow step is a cover a merge waits on, at pull-request time only.** The `main` ruleset requires `CI`, and the `CI` job in [`ci.yml`](../../.github/workflows/ci.yml) needs `E2E`, so a pull request cannot merge while a flow is red ([[#The end-to-end suite]]). The merge queue and the push to `main` skip `E2E`, so no flow runs on the commit that lands: two pull requests that each pass alone can break a flow together in one queue group, and a pull request whose last run was against an older `main`, a stacked child retargeted to `main` without its merge of `main` among them ([[stacked-prs#One pull request at a time]]), can land a break against the newer one. A test in the cut case's own package runs again in the queue, since every other job the gate needs, Build & Test, the `@cire/api` and `@cire/invites` unit tests and the browser legs among them, runs on every queue group, and that package's mutation run sees it, where the package has one; a flow step does neither. So a case whose only cover is a flow step is cut only where the plan says so and the pull request lists it, and that flow is proved against the break like any other cover ([[#What to do with a survivor]], item 4). These go only against a named test that checks the same thing and is seen to fail, never against a flow step ([[#What to test, and when]]): a refusal or role gate, a redaction, a per-currency money case (a flow proves one currency), and a drift guard for something the type checker cannot see (a renamed key that silently stops a prefetch). A flow that proves a deleted case's behaviour joins an existing flow's sign-in: the suite caps organiser sign-ins at seven (`tools/e2e/tests/flows.test.ts`), a cap its OIDC rate limits set.

**Proving it.** A cover is proved, not read. Before a case is cut, break the source line it guards, by hand ([[#Commit before you red-proof]]) or with `test:mutation --mutate <src>` where the package has it, and see the named cover go red with the case deleted; a cover that stays green is not a cover, and the case stays. Covers named by reading failed in every trim that checked them: 3 of 8 in `@shared/billing`, 5 of 31 in `@shared/infra`, at least 3 of 47 in `@tools/pr-metrics` and 4 of about 50 across fifteen small packages.

*Measured 2026-11-16 — in the fifteen small packages, a hand break of each guarded source line, then the package's tests; in `@shared/billing`, the plan's review, then a mutation for each of the five cuts; in `@tools/pr-metrics`, a break of each line whose cover looked thin; in `@shared/infra`, a plan review and a test review that traced each cover's branch*

- **Break one condition.** The break changes the single condition the cut case checks, and leaves the cover's own trigger working. A break that removes two guards at once, or one on a line both tests reach from different triggers, proves nothing: the cover can go red for a reason of its own. After the break, check which line changed (`git diff`) and that the run executed it.
- **Break it the way the case checks it.** A case that checks the code reads a shared constant is broken by writing the value inline in the source, not by changing the constant. A cover that pins the value as a literal stays green under that break, so it is no cover.
- **Try a second edit.** One break per line is a floor. Ask what other plausible edit the cut case catches (an added class, a list hidden while an error shows) and try it too. Where the package has `test:mutation`, run `--mutate` over each whole source file behind the cuts, before the cuts and after, and restore every case whose loss lets a mutant live.
- **Red means an assertion failed.** A cover that goes red only by timing out proves nothing; it has to fail on an assertion or a failed query. testing-library's `waitFor` cannot move Vitest's fake timers, so in a fake-timer file a wait that is never met hangs until the test's timeout.
- **See the case run.** `-t` takes a regular expression: a name with parentheses matches nothing, every case is skipped, and the run exits 0. Escape the name, and count a proof only when the reporter shows the case ran. Read the exit status as well as the JSON report: Vitest's JSON reporter marks a case passed when an unhandled error is charged to its file, and only the exit status shows the failure.
- **Break a kept refusal once.** A refusal case that stays because no named test checks the same refusal is broken once too. One that stays green cannot fail, and is repaired as the next paragraph says.
- **Break the line before you remove a sleep.** Before taking a sleep out of a case, break the guarded line and see the case go red without the sleep: the sleep may be what lets a lazy module load, and without it the case can pass before anything renders.

**A case that cannot fail is repaired, or cut against a proved cover; it is never moved as it is.** These look like tests and cannot fail: a duplicate-key check the type checker already makes, an idempotency case whose two calls land at the same instant, a pointer event with no `pointerId`, and a real-clock case whose setup hides the bug its name describes. Moving such a case to fake timers without fixing its setup keeps a test that cannot fail; [[#Assertions that cannot fail]] lists more shapes.

**After the cut.**

- **Run each changed test file whole, then the flake runs again.** Repeat the 20 runs that found flakes before planning. A cut case can be the one that resets shared state, or loads a module, for the cases after it; those then fail only in a full run of the file, or under load.
- **Report time honestly.** Give three runs before the cut and three after, interleaved (the merge base's tests and the branch's in turn), with their spread, or each file's duration from the test reporter. Run Vitest browser tests one run at a time on a developer machine: two at once fail to connect to the browser session. Where a suite's time sits in subprocess fixtures or environment start-up, cuts save lines, not seconds, and the report says so.

## The end-to-end suite

`tools/e2e` (`@tools/e2e`) is where E2E tests live. `bun run test:e2e` boots the real stack, runs every flow in Chromium, and writes the artifact. `bun run test:e2e:repro` runs it twice and fails unless both runs wrote the same `results.json` byte for byte.

CI runs the suite in two jobs, each on a runner of its own, one flow against Stripe's real test mode in a third, and one timing flow in a fourth:

| Job | Runs | When | What it uploads |
|---|---|---|---|
| `E2E` (`ci.yml`) | `bun run test:e2e` once; a failed run is run again whole, at most two runs, each cut at 25 minutes ([`e2e-with-retry.sh`](../../scripts/e2e-with-retry.sh)) | Every push to a pull request that changes more than prose ([[contributing#What CI runs for a change]]); never in the merge queue or on a push to `main`. The required `CI` check needs it, so a pull request cannot merge while it is red | `e2e-artifacts` (the last run's), and `e2e-artifacts-attempt-1` when the first run failed |
| `E2E determinism` ([`e2e-repro.yml`](../../.github/workflows/e2e-repro.yml)) | `bun run test:e2e:repro` | Daily at 05:17 UTC, and by hand (`workflow_dispatch`); never on a pull request, a push or a merge-queue group. Not a required check | `e2e-repro-artifacts` (the second run's) |
| `E2E Stripe test mode` ([`e2e-stripe-test-mode.yml`](../../.github/workflows/e2e-stripe-test-mode.yml)) | `bun run test:e2e:stripe` once, after a preflight; skips, successfully, while its Environment holds neither value, and fails when it holds the account without the key ([[#A gift against Stripe's test mode]]) | Daily at 04:41 UTC, and by hand; never on a pull request, a push or a merge-queue group. Not a required check | `e2e-stripe-test-mode-artifacts`, when the preflight said run |
| `E2E perf` ([`e2e-perf.yml`](../../.github/workflows/e2e-perf.yml)) | `bun run test:e2e:perf` once, with `PERF_GATE=0`: timings recorded, never gated ([[#Timing the Guests views]]) | Daily at 05:43 UTC, and by hand; never on a pull request, a push or a merge-queue group. Not a required check | `e2e-perf-artifacts`: all of `e2e-artifacts/`, `perf/timings.json` and the median traces with it |

**The retry is the whole run, never one flow.** Each run boots the stack afresh, on newly seeded databases with empty in-memory rate-limit windows. The flows spend small windows that last the whole run — five osn-api sign-up begins a minute from the suite's one address, ten link confirms, five step-up email begins, ten profile lists, three recovery links an account a day — and seeded state a flow can use once, so a flow retried inside the run it failed in can fail again for that alone. Playwright's own `retries` stay at 0 (`tools/e2e/playwright.config.ts`). A pass on the second run is still a flake: the job passes, but shows a warning annotation and a line in its summary naming the failed run and the flows that failed in it (from `failed-flows.txt`, which the suite's reporter writes), and uploads that run's traces, screenshots and logs as `e2e-artifacts-attempt-1`. Read them before calling the change done.

**A pull request runs the suite once.** Only the flows it adds or edits run again, three times, in a job of their own ([[#Changed tests run several times]]). The determinism job runs it twice, so it stays off pull requests and pushes. The cost: a flow that starts recording a value that differs between runs, through a change under `tools/e2e` or a page that starts doing something on a timer, is found by the next daily run, or by a person who runs `bun run test:e2e:repro`, not by the pull request that adds it. That is why a flow records only facts every run reproduces ([[#Reading the artifact]]), and why whoever adds or changes a flow reads its record for such values before the pull request opens ([[#Adding a flow]], step 9).

**Nothing runs the suite on the commit that lands.** The merge queue and the push to `main` skip `E2E`, so the determinism run is the suite's only run on `main`, and GitHub starts it hours after its cron. A break that lands, from two pull requests that pass alone or from one last run against an older `main`, turns every open pull request's `E2E` red until a fix merges; the fix's own run passes, since it runs on `main` with the fix. So when `E2E` fails on a flow the pull request does not touch, check `main` before the branch: the same flow red on other pull requests opened since, or on the latest determinism run, puts the break on `main`. [[#Cutting tests]] says what this means for a flow step used as a cover.

*Measured 2026-11-25 — `gh run list --repo englishstreetventures/osn --workflow e2e-repro.yml --event schedule -L 10 --json startedAt`: the ten scheduled runs from 2026-11-15 to 2026-11-24 started between 12:44 and 15:57 UTC, against a 05:17 UTC cron*

These E2E tests live outside it. Each needs no stack, only an install and Node. CI's Build & Test job runs the two on real Wrangler, and its Type Check job runs the third:

- [`scripts/tests/guest-route-parity-wrangler.e2e.ts`](../../scripts/tests/guest-route-parity-wrangler.e2e.ts), run by `bun run test:scripts:wrangler`. It runs the guest route comparison's Node child on a fixture Worker ([[infrastructure-as-code#The guest route comparison]]). Its `.e2e.ts` name keeps it out of `bun test ./scripts/`, since the Scripts job installs nothing. Its artifact, the fake origins' request logs with ports and paths normalised, goes to `test-artifacts/guest-route-parity-wrangler.json`.
- [`shared/observability/tests/wrangler/workers-observability.e2e.ts`](../../shared/observability/tests/wrangler/workers-observability.e2e.ts), run by `bun run --cwd shared/observability test:wrangler`. It starts `wrangler dev` on a fixture Worker that composes the shared logger and the Workers trace mirror as osn-api and cire-api do, sends two overlapping requests, and reads their spans and logs back through wrangler's local explorer (`POST /cdn-cgi/local/explorer/api/local/observability/query`) ([[tracing#Effect spans in Workers traces]]). Its `.e2e.ts` name keeps it out of vitest's `tests/**/*.test.ts`; it is not in `test:d1`, which gates the dev deploy and every production release. Its artifact, each request's spans and log lines with ids, times and ports removed, goes to `test-artifacts/observability-workers.json`.
- [`scripts/tests/astro-typecheck.e2e.ts`](../../scripts/tests/astro-typecheck.e2e.ts), run by `bun run test:scripts:astro-typecheck`. It runs the Astro sites' type check on a fixture site with planted errors ([[frontend-patterns#Type-checking .astro files]]). Its `.e2e.ts` name keeps it out of `bun test ./scripts/`. Its artifact, each run's page, output and exit code with paths and timings removed, goes to `test-artifacts/astro-typecheck.json`.

All three write to `test-artifacts/`, not `e2e-artifacts/`, which the suite clears.

Another runs in CI's D1 job, through `bun run test:d1`: [`tools/local-billing/tests/d1/purchase.test.ts`](../../tools/local-billing/tests/d1/purchase.test.ts) runs Cire's billing Worker, the bundle the cire stack deploys, in workerd against local Stripe ([[billing-worker#Running it locally]]), takes one wedding purchase through payment, refund, expiry by its webhook and expiry found by the cron, and takes one vendor subscription through a trial, a cancel, a paid checkout and a second cancel. It writes each purchase step's answer to `e2e-artifacts/billing-local/purchase.json`, with session ids and times replaced by names, and the fields each subscription step checks to `subscription.json`, whether the test passes or fails; the D1 job uploads both as `billing-local`. A local run of the E2E suite after it clears those files. A test that needs Stripe's answers to the billing Worker's calls takes [`@tools/local-stripe`](../../tools/local-stripe/src/index.ts): a Stripe that lives in the test's process, answers those calls as Stripe does, moves sessions, trials and periods by a clock the test can set, and signs and delivers its events, those a call or the clock sets off one at a time in the order it made them, retrying a refused one in the background. It makes no network call.

A fourth runs there too: [`tools/local-ai/tests/d1/`](../../tools/local-ai/tests/d1) runs the Musubi AI Worker, the bundle the musubi stack deploys, in workerd against a stand-in for Anthropic, and writes `e2e-artifacts/musubi-ai/results.json`, uploaded as `musubi-ai-local` ([[ai-worker#Testing it]]). Its `bridge.test.ts` checks the HTTP way in that the Bun dev servers use. Two more join that bundle to its callers' own, over the service bindings the stacks declare: [`musubi/infra/tests/workerd/ai-binding.ts`](../../musubi/infra/tests/workerd/ai-binding.ts) with osn-api, which `bindings.test.ts` beside it runs, and [`cire/infra/tests/workerd/ai-binding.test.ts`](../../cire/infra/tests/workerd/ai-binding.test.ts) with cire-api. They write `osn.json` and `cire.json` to `e2e-artifacts/musubi-ai-connect/`, with ids replaced by names, uploaded as `musubi-ai-connect`.

A fifth, [`tools/local-support/tests/d1/`](../../tools/local-support/tests/d1), runs the Musubi support Worker, the bundle the musubi stack deploys, in workerd against stand-ins for Cloudflare Access and its mail, and writes `e2e-artifacts/support/results.json`, uploaded as `musubi-support-local` ([[support#Testing it]]). Its `bridge.test.ts` checks the HTTP way in that the Bun dev servers use. Two more join that bundle to its callers' own: [`musubi/infra/tests/workerd/support-binding.ts`](../../musubi/infra/tests/workerd/support-binding.ts) with osn-api, and [`cire/infra/tests/workerd/support-binding.test.ts`](../../cire/infra/tests/workerd/support-binding.test.ts) with cire-api. They write `osn.json` and `cire.json` to `e2e-artifacts/support-connect/`, uploaded as `musubi-support-connect`. `bindings.test.ts` in the musubi folder boots osn-api once, with both Workers behind it, for these cases and Musubi AI's: import `bound.ts` in a new one rather than boot it again.

A test or launcher that starts `wrangler dev` passes `--inspector-port 0`, and `--port 0` too unless the origin must be fixed before the start; with `--port 0` it reads the port from Wrangler's `Ready on` line. A port the caller picks and passes in can be taken before workerd binds it, and Wrangler then exits with `Address already in use`; for the inspector port, the message names `socket "direct:1:default"`. Left unset, the inspector port is the first free one from 9229, which cire invites' `astro dev` also picks from. The observability test passes both; the E2E stack's Musubi keeps its fixed 1422 and passes `--inspector-port 0`. The guest route comparison picks a free port before it starts its child, because the Worker must know its own origin first, and the child starts Wrangler with no inspector (`inspector: false`).

A script test that needs no install but waits out seconds is named out of `bun test ./scripts/` too, since that command runs its files one after another, and gets a root script and a step of its own in the Scripts job, not in Build & Test, whose time sets when the `ci` gate finishes on a cold turbo cache. The one such test is the relay's 13 s idle-timeout test, [`scripts/tests/guest-route-parity-relay-idle.slow.ts`](../../scripts/tests/guest-route-parity-relay-idle.slow.ts), run by `bun run test:scripts:relay-idle`.

### What one run does

1. Refuses to start if any of its ports is taken, and names the port. It never reuses a server it did not start. Stop your `bun run dev` first. A refused run leaves the previous run's artifacts where they are. The ports are fixed for the whole machine, so two worktrees cannot run the suite at once. Runs that go through [[agent-tooling#The heavy test queue]] take turns; when a dev server or another worktree's run holds them, `lsof -nP -iTCP:4000 -sTCP:LISTEN` names its process, and `lsof -p <pid>` its directory. Wait for that run to finish rather than stopping it, and start once the ports have stayed free for a minute or so, since a repro frees them for a moment between its two runs.
2. Clears `e2e-artifacts/`, so nothing from an earlier run survives.
3. Checks that the shared clock reaches a Bun child and a Node child: `Date.now()`, `new Date()` and `Date()` each, and `Temporal.Now.instant()`, `Temporal.Now.zonedDateTimeISO("UTC")` and `Temporal.Now.plainDateTimeISO("UTC")` wherever the runtime has `Temporal`. Bun must have it; Node 24 has none, and the polyfill there reads the shifted `Date.now()`.
4. Builds fresh SQLite files from each package's `applySchema` and seeds fixed rows: Pulse and the cire organiser portal are registered with osn-api as first-party OIDC clients, and osn-api gets one profile with no passkey (`e2e_member`) and two organisations it owns (`e2e_other_org`, `e2e_declined_org`), for `musubi-org-detail` (`MUSUBI_ORG` in `config.ts`). A seeded person whose session a flow uses (`DELETION_PERSON`, its heir, `CIRE_REMOVAL_PERSON`) also holds a seeded passkey, since osn-api renews no ordinary session of an account with none ([[sessions#An ordinary session needs a passkey]]). Its key pair derives from the passkey's id (`tools/e2e/src/passkey.ts`): the seed writes the public half, and a flow that signs in or steps up with it gives its page's virtual authenticator the private half (`addVirtualAuthenticator(page).hold(passkeyId, passkeyUserId)`). A seeded passkey is stamped `webauthn`, as an account's first passkey is, so no 72-hour hold refuses its step-ups; a passkey a flow enrolled from an ordinary session would need a step-up and be held. `musubi-step-up-email` writes one for the dev principal the same way, with `writeRow`. osn-api also holds the public half of an ARC key for cire-api, made fresh each run (`generateCireArcKey` in `src/seed.ts`, its scopes in `CIRE_API_ARC_SCOPES`), and cire-api gets the private half. With it cire-api looks up the owners' addresses for its owner notices, and finds the person behind a handle and checks for a block when an owner adds them to a wedding, as `cire-setup-checkout` does. Each cire-api seeds its own file at boot (`CIRE_LOCAL_DB_PATH`).
5. Starts a stand-in for the Resend API (port 4590), which osn-api and cire-api both send to, one for Stripe (port 4591, `tools/e2e/src/stripe.ts`), one for the Email Verification API's mail provider (port 4592, `tools/e2e/src/issuer.ts`) and one for Zap's internal chat routes (port 4596, `tools/e2e/src/zap.ts`), then every app at once except pulse-api. Cire's billing Worker is one of them, the deployed bundle in workerd against local Stripe ([[billing-worker#Running it locally]]), its database, Stripe state and bundle in `e2e-artifacts/state/billing`. Once it answers, the launcher subscribes each organisation in `BILLING_ACTIVE_AT_BOOT` (`config.ts`) through a real checkout (`subscribe` in `tools/e2e/src/billing.ts`), and no flow starts before that. cire-api enforces the vendor gate against it ([[cire-vendor-billing#End to end]]), and osn-api sends it each deleted organisation's `forget` ([[account-deletion#Organisation billing]]); the Zap stand-in holds the one seeded vendor chat, `SEEDED_CHAT`. Musubi's support Worker is another of the apps, bundled the same way and run in workerd off the suite clock, its database in `e2e-artifacts/state/support`; it starts empty, and `support-inbox.flow.ts` sends it tickets through `tools/e2e/src/support.ts`. pulse-api registers two keys with osn-api at boot, its graph-bridge key and its leave-app key, so it starts once osn-api answers, and counts as ready once both are in osn-api's database (`pulseKeysRegistered` in `tools/e2e/src/launcher.ts`). A wait that runs out says how many arrived: pulse-api keeps running when its leave-app registration fails. An app with a build step (Musubi) runs it to the end first, into its own log; a build that fails stops the run.
6. Stops the run, naming each API that answers, if any API accepts a connection at the machine's first IPv4 address that is not loopback (`apisOnLoopbackAlone` in `tools/e2e/src/launcher.ts`). A machine with no such address skips the check and says so.
7. Runs Playwright, serially and with no retries. CI's retry runs the launcher again, so a second run starts from step 1.
8. Stops every process group, the Playwright runner's included, whether the run passed, failed or was interrupted. A `SIGINT` or `SIGTERM` sent to the launcher alone stops them too.

Each server runs in a process group of its own and writes to its log file (`tools/e2e/src/processes.ts`): a pipe nobody reads fills up and blocks the server mid-request, and a group can be stopped whole, so no grandchild keeps a port. pulse-api starts after osn-api, because it registers its two service keys with osn-api once, at boot. The suite clock (`tools/e2e/src/clock.mjs`) wraps `Date` in a `Proxy` rather than a subclass, so a date made anywhere keeps the native prototype and `instanceof Date` holds. Where `Temporal` is native (Bun), it replaces the `Temporal.Now` functions that read the time in place with ones read off the shifted `Date.now()`, and leaves `timeZoneId` and the classes alone ([[dates-and-times#Fake timers]]).

| App | Port | Started as |
|---|---|---|
| osn-api | 4000 | `bun --no-env-file --preload src/clock.mjs src/local.ts` |
| osn-api, with the Email Verification API on | 4593 | same |
| pulse-api | 3001 | same |
| cire-api | 8787 | same |
| cire-api, with a Stripe key and no Connect webhook secret | 4594 | same |
| cire's billing Worker | 8790 | `bun --no-env-file src/main.ts` in `tools/local-billing` |
| Musubi's support Worker | 8792 | `bun --no-env-file src/main.ts` in `tools/local-support` |
| Musubi | 1422 | `bun run build`, then `wrangler dev --config tools/e2e/musubi-social.wrangler.jsonc --inspector-port 0` |
| Pulse web | 1420 | `bun run dev:app` |
| cire invites | 4321 | `bun run dev:app --ignore-lock` |
| cire host (the organiser portal) | 4322 | `bun run dev:app --ignore-lock` |
| cire landing | 4323 | `bunx --bun astro build`, then `bunx --bun astro preview --ignore-lock` |
| cire vendor (the vendor portal) | 4326 | `bun run dev:app --ignore-lock` |

cire landing, cire host and cire vendor reach the internet as they start: their Astro font pipelines fetch Google Fonts (`fonts` in each package's `astro.config.mjs`). Each portal's dev server caches them under its package's `.astro/`, the landing's build under its `node_modules/.astro/`. With no network each logs `No data found for font family …` and serves pages in fallback faces, so the stack still boots. The landing's build downloads every font file and fails, and the run with it, when Google lists the fonts but one file will not download, so the E2E jobs restore the font cache `ci.yml` saves (`.github/actions/e2e-setup/action.yml`). Both portals run under `astro dev`, which serves no Content Security Policy (the build writes it into `dist/_headers`), so the browser tier keeps the CSP checks.

**Musubi runs as it deploys.** Its build writes the Content-Security-Policy into `dist/_headers` ([[social#Response headers]]), and only a server that reads that file sends it, so the stack builds Musubi and serves the build through Wrangler's local asset server, which applies `_headers` and answers deep links with the single-page fallback as the deployed Worker does (`musubi-social.wrangler.jsonc`). The build carries Cloudflare's always-pass Turnstile test sitekey (`TURNSTILE_TEST_SITEKEY` in `config.ts`), so its sign-in and registration forms load the widget, and osn-api, holding no secret, checks no token, as on the dev tier. A flow that sets the `turnstile` fixture option gets a stand-in for Turnstile at its real script and frame URLs (`standInForTurnstile` in `tests/support/fixtures.ts`), so the page loads both through the policy, and the fixture counts what it served. It is an option, not the default, because any `route` in a browser context turns off that context's HTTP cache, which `cire-invite-envelope` counts on. The fixture records every Content-Security-Policy refusal twice over: the browser's `securitypolicyviolation` event, filed under the document it happened in whichever script caused it, and the console line, filed under the page; each Musubi flow checks that none happened on a Musubi page, and `musubi-passkey` checks the policy it is served. A change to Musubi needs no dev server restart between runs: each run builds afresh.

**cire landing runs as it deploys, bar its headers.** The stack builds it and serves the build, because an island that fails to hydrate in a build prints nothing ([[frontend-patterns#The toolchain]]): only a flow that presses its buttons notices, and only on the build. `astro preview` applies no `_headers`.

*Measured 2026-12-22 — `bunx --bun astro build` in `cire/landing` in a sandbox that refused every host, with `.astro/` and `node_modules/.astro/` removed: exit 0.*

*Measured 2026-10-20 — `astro dev` for `@cire/host` with the same two variables, `PORT=4322`, in a sandbox whose egress proxy refused `fonts.google.com`: `/login` answered 200 after 8.9 s, its log saying `No data found for font family Schibsted Grotesk`.*

The ports are the `PORTLESS=0` ones from `DEV_APPS` in `@shared/dev-urls`, and `tools/e2e/tests/config.test.ts` keeps the two lists equal. Children get an explicit environment, not your shell's: `PATH`, `HOME` and a few proxy and certificate variables, plus every sibling origin set by name. The APIs also start with `--no-env-file`, so neither a `.env` file nor your shell's `OSN_DATABASE_URL`, `OSN_ENV` or Turnstile key reaches them. The frontends still read their own `.env*` files, as Vite and Astro always do. Every variable the suite relies on there (each API origin, the Turnstile site keys) is set in their environment, and that beats a `.env` value.

**The APIs listen on loopback alone.** Every API in the stack listens on `127.0.0.1`, as the stand-ins do: the secrets the stack hands them (`DEV_LOGIN_SECRET`, `INTERNAL_SERVICE_SECRET`, the OIDC client secrets, the Stripe webhook secrets) are committed placeholders, so no other machine on the network may reach them. Each package's `src/local.ts` reads the address from its own variable, `OSN_LOCAL_HOSTNAME`, `PULSE_LOCAL_HOSTNAME` or `CIRE_LOCAL_HOSTNAME`, which the stack sets to `API_HOSTNAME` in `tools/e2e/src/stack.ts`; unset, as under `bun run dev`, the server listens on every interface. Clients still reach every API at `http://localhost:<port>`. `tools/e2e/tests/stack.test.ts` holds each API spec to loopback and each `local.ts` to reading its variable, so an API new to the stack needs its variable there too, and step 6 above checks on every run that each server binds what it reads.

**The clock.** Every server but the billing and support Workers, and every browser page, starts at `2026-10-01T00:00:00Z` and then ticks in real time. The APIs load `tools/e2e/src/clock.mjs` with `--preload`, which shifts `Date` and Bun's `Temporal.Now`. Vite and Astro load it through `NODE_OPTIONS`; Node has no `Temporal`, and the polyfill follows the shifted `Date`. Each page gets `page.clock.install` before it navigates, which moves `Date`, native `Temporal` and the polyfill alike. That clock also replaces the page's `performance` with one whose `getEntriesByType` answers `[]` for everything, so the `flow` fixture hands back the browser's own `navigation` entry: a page can still read the address it was opened at. The date is fixed so that seeded deadlines and "must be in the future" checks resolve the same way whatever the real date is. Time still moves so that debounces and timers in the UI still fire. The billing Worker, the support Worker and local Stripe run on the real clock, since workerd loads no preload, so a flow never compares a billing or support time with one of the suite's. Each flow checks that the rows it wrote carry a timestamp on the suite clock, so a server that missed the preload fails on the day it breaks, not on the day a seeded deadline passes.

**A deadline the browser can pass.** cire-api's sample wedding carries the RSVP deadline `CIRE_RSVP_DEADLINE` (`2099-01-01`, from `tools/e2e/src/config.ts`), which `cire/api/src/local.ts` reads as `CIRE_E2E_RSVP_DEADLINE`. It is far past the suite clock, so the server takes replies on every run. A flow that needs the closed invite moves only its own page past it, with `page.clock.setSystemTime(Date.parse(CIRE_RSVP_CLOSED_ISO))` and a reload, as `cire-rsvp-after-deadline.flow.ts` does; the invite decides "closed" from the browser's clock. What the server refuses past a deadline is proven in cire-api's own tests, not here.

**A gift list behind the claim code.** The stack starts cire-api with `CIRE_E2E_REGISTRY=1`, which `cire/api/src/local.ts` reads to add a second wedding, `gift-wedding`, on Gold with a published list and a cash fund, one household of one and the wedding's host preview household (`seedE2eGiftList` in `cire/api/src/db/setup.ts`; the values the flows check are written out again as `CIRE_GIFT_LIST` in `tools/e2e/src/config.ts`). The couple's settings take money, and the account's holder holds the wedding's one owner seat, since cire-api offers no money while the holder holds none. It is a wedding of its own so the gift band a published list puts on the invite never enters the other cire flows. `cire-registry-locked.flow.ts` proves a browser without a claim receives none of the list, and `cire-registry-claimed.flow.ts` proves the household's code opens it; the second checks visible every gift title, the headline and the section's intro the first checks absent, finds the message in the signed-in answers, since the intro stands in its place on screen, and reads the cash fund's name and words from the database, since no guest is offered the fund there, so a seed that drifts from the config fails a flow instead of passing one on nothing. `cire-registry-claimed` and `cire-registry-preview.flow.ts` run against the key-only cire-api (**A deployment that takes no money gift**, below): the first reads from that server's database that the couple's settings take money and an owner holds the account, then checks that neither the money form nor the fund reaches the guest, and reads `logs/cireApiKeyOnly.log` for the one warning cire-api logs only in that setup, so the checks cannot quietly turn into a test of a stack with no key. `cire-registry-preview` opens the invitation at the preview code, as the organiser's **Preview invite** does, and proves the preview reads the list, its note leaves money out, every Reserve control is disabled, and a reservation sent anyway is refused `403`. Whether a guest downloads the band's code at all is checked by module path (`GIFT_LIST_MODULES` and `guestSitePaths` in `tools/e2e/tests/support/fixtures.ts`; `astro dev` serves each source module as its own request): `cire-registry-claimed` checks the Gold wedding's invitation requests the band and its display helpers and never the client that claims and gives, and `cire-rsvp-after-deadline`, whose household is on the Ivory sample wedding, checks a second tab on its session requests none of the three. That tab is read at the end of the flow, after the steps between, because no page state marks that a download the list read's answer set off has had time to start.

**A deployment that takes no money gift.** The stack's cire-api holds a Stripe key and the Connect webhook's secret (`STRIPE_CONNECT_WEBHOOK_SECRET` in `config.ts`), so it takes money gifts. A second cire-api, `cireApiKeyOnly` on port 4594, holds the same key and no secret: a deployment that could open a gift's payment page but never record the gift, so it must offer guests no money at all. It boots from the same `src/local.ts` with its own database file (`state/cire-key-only.db`), the gift-list seed, the three site origins and the stand-in's URLs, and nothing else. Both cire-apis listen on loopback alone, as every API in the stack does (above). A flow reaches it by calling `throughKeyOnlyCireApi(context)` (`tools/e2e/tests/support/fixtures.ts`), which sends every request the context makes to cire-api's origin there, as `throughEmailVerificationApi` does for the second osn-api. Playwright reports each such request and its response at the second server's URL, so the flow waits on `ORIGINS.cireApiKeyOnly`, reads `DB_FILES.cireKeyOnly`, and its request lines read `cire-api-key-only`. The guest site's server render still reads the first cire-api, which seeds the same wedding; nothing it renders depends on whether a server takes money. `cire-registry-claimed` and `cire-registry-preview` call it. What the organiser portal says on such a site stays in `cire/host`'s component tests and cire-api's route tests: the portal would need a sign-in on the second server, past the sign-in cap.

**The guests' claim budget is spent.** cire-api allows five claims a minute per client address (`defaultClaimLimiter` in `cire/api/src/app.ts`), counted in one fixed window per address, and five claims come from the suite's own address: `cire-member-step`, `cire-rsvp`, `cire-rsvp-after-deadline`, `cire-rsvp-partial-after-deadline`, and `cire-registry-money`'s fund steps (`tools/e2e/tests/support/cire-fund-gift.ts`), whose guest opens the invitation at her household's link. They usually run inside one minute, so a sixth claim, or a wrong code typed anywhere in the run, is answered `429` and fails a flow whose own steps look fine, on a slow machine sooner than a fast one. A flow claims by pressing "Open invitation" or by opening the invitation at a `code=` link, which claims on load. `tools/e2e/tests/flows.test.ts` counts both, the press in any case, since Playwright matches a role's name without regard to case, and fails above five, so the commit that adds a sixth goes red under `bun test` rather than on some CI runs. A link is counted only as its literal text, so a flow writes it out rather than building it with `searchParams`. A flow that calls `throughKeyOnlyCireApi` claims in the key-only cire-api's own window, presses and links alike, also at most five (two today: `cire-registry-claimed` and `cire-registry-preview`); no source calls both it and `claimFromOrganiserAddress`, since the two routes do not chain. A new cire flow that needs a household reuses a claiming flow's journey instead of adding a claim.

**An organiser, signed in.** cire-host signs in through cire-api's OIDC routes, and osn-api is the provider. The seed registers cire as a first-party client (`CIRE_OIDC` in `config.ts`, `seedOsn` in `src/seed.ts`), and the stack gives cire-api its id, secret, issuer and API origin, which `cire/api/src/local.ts` builds into the client config. The stack also starts osn-api with `DEV_LOGIN_SECRET`, which mounts `GET /dev/login` (`osn/api/src/routes/auth/dev-login.ts`, local and dev tiers only). That route signs in as the fixed dev principal, whose profile owns cire's sample wedding and whose account holds a passkey no authenticator holds, written by the route, so its session renews and signs in at `/authorize`; its `DEV_LOGIN_RETURN_ORIGINS` is the host's origin. A flow opens the form at `/dev/login?return_to=<host>/login/?returnTo=<hash route>`, types the secret and submits it, waits for the login page's `GET /api/auth/session`, then presses "Continue with Musubi". With a session and a first-party client, osn-api issues the code straight back to cire-api, so Musubi's `/authorize` page never loads. `cire-event-details.flow.ts` does this: the organiser edits an event in its form on the Events page (its details, city, run of show, getting-there notes and guest policy), saves, adds an event dated before the others, discards one that took its city's zone, and reverts a second save from the change history. A co-host then uploads the events sheet while a form is open, so the next save is refused and kept. The organiser allows Eli a plus-one, records Eli's reply to the added event, and deletes that event, which asks first. On its own weddings it then fixes an event saved before the editor checked one, and reads the dashboard's warning of the guest-data sweep's three years from creation, near and past, until the save that dates the event clears it. Last it previews the invitation and opens Eli's to see the policy that household is shown. It edits Kitchen Tea and Eli's household, which no other flow reads.

**Organiser flows on their own weddings.** The checklist, run-sheet, money-gift and seating flows sign in with `signInToCireHost(flow, page)` (`tools/e2e/tests/support/fixtures.ts`) instead. It posts the secret to `/dev/login/form` with the page's own request client, so the cookie lands in the browser's jar, then makes the sign-in a host makes from the portal's `/login/`: "Continue with Musubi", cire-api's `/api/auth/oidc/start`, osn-api's `/authorize` with no screen, and cire-api's callback, which sets `cire_org_session`. The portal then settles on `/#/weddings`. Given `{ arriveAt }` as a third argument, a portal-root address with a query the portal reads and drops (`/?name=…`), the fixture opens that address signed out first, checks the `/login/?returnTo=` the portal sends it to carries it, and signs in from there; the callback lands on it. `landsAt` beside it names the address the portal settles on where that is not the list: `/#/weddings/new` for the claim link, whose names open setup. Given `"login-page"`, it presses "Continue with Musubi" on the `/login/` the page already shows, with no navigation. `cire-helper-scope` uses that after `declineCireHostSignIn`, which runs before any OSN session exists: it opens the portal root signed out, presses "Continue with Musubi", waits for the conditional `POST /login/passkey/begin` Musubi's signed-out form sends as it settles (so the line is in the record on every run), presses Cancel, and checks the portal's `/login/` shows "Error: Sign-in was cancelled. Nothing was shared with Cire." with no `auth_error` or `returnTo` left in the address. Musubi's form needs the Turnstile stand-in, so that flow sets `test.use({ turnstile: true })`. The fixture checks that Musubi's `/authorize` page never loads, that the cookie is HttpOnly, and that the dev profile, `usr_dev_bootstrap_owner`, holds one more `organiser_sessions` row. The stack starts cire-api with `CIRE_E2E_ORGANISER=1`, which adds twenty-six weddings with a seat for that profile, each on Gold but six on Crimson and five on Ivory, and three with no seat for the envelope flow below (`seedE2eOrganiser` in `cire/api/src/db/setup.ts`; the ids are written out again as `CIRE_ORGANISER` in `tools/e2e/src/config.ts`). That profile owns twenty-five of the twenty-six: one in June 2099 with no events and an empty checklist (`cire-checklist-starter`, which signs in from `/?name=Amara%20%26%20Sam`, the address the marketing site's claim link sends a couple to, which sends them to `/#/weddings/new`, setup's first page, with the names in its fields; it goes through setup to the dashboard (`setUpWedding` in `tools/e2e/tests/support/cire-setup.ts`), which makes a wedding of its own, and on the same sign-in then collapses the module rail, reloads to find it still collapsed, expands it, and reads Crimson's step price from its footer's Upgrade; it then deletes three of the starter's tasks, one taken back with Undo, one whose toast runs out, and one as the page is left, and reads cire's database for each, and changes the title and then the date of the task it took back, which stops following the wedding only at the second; after the request-log steps below, it chooses another month in Settings, adds an event in that month and removes it again, and reads the first task's due date on the checklist after each, so the wedding ends with no events, as it began), one in the same month with two events, one household and a reply its owner has not seen (`cire-checklist-starter` again, after its delete steps: the portal's request log, below), one with an open task, an editor, a viewer and a comped `premium_templates` row, which opens the premium envelope on Gold (`cire-checklist-holders`, which on the same sign-in then picks the Wax seal in the invite builder, reloads to find it held, reads the hero notes and sets None again with Home, so no later flow meets an envelope, and then gives that wedding a schedule and two made-up WithJoy exports, reading the households, IDs and invitations each leaves, with only counts and booleans in the record: `importFromWithJoy` in `tools/e2e/tests/support/cire-withjoy-import.ts`), one with two households, Nguyen's code already sent, and two live unlock codes, a Gold one and a Crimson one (`cire-checklist-holders` again, last on its sign-in: Settings shows the plan's counts and Crimson's offer; a code naming nothing is refused 404, the Gold code 409 and left unspent, the Crimson code moves the wedding to Crimson; then the re-mint warns of the sent code and rotates both, compared with the seeded codes in the database and never recorded; then the owner deletes the wedding, finds it under "Recently deleted" with its row marked deleted, and restores it, so no shared wedding is re-minted or deleted), one with a helper (`cire-helper-scope`'s scope steps), one whose day, 2026-10-01 in Sydney, has events with runs of show and tasks linked to them (`cire-helper-scope`'s run-sheet steps, which hold the page clock at `CLOCK_T0` plus five minutes so a task twenty minutes away reads "Coming up" on every run), one whose settings take money, with a cash fund and two group gifts (`cire-registry-money`, which checks the portal says this stack takes money gifts; on a second page it then adds a budget line there, records its cost, sets a total it runs over, ticks a deposit paid and deletes the line once its Undo toast runs out), three more it owns alone, one holding a Stripe account it connected, one with no registry yet, and one with an open registry and no account (`cire-registry-money`'s Stripe steps), one with a published, empty gift list, money gifts on, an account its other owner connected, and one household of one guest (`cire-registry-money`'s fund steps, **A guest's gift to a cash fund** below), two on Ivory (`cire-checklist-starter`'s upgrade steps, **An upgrade bought and refunded** below), one on Crimson with two live directory listings, a florist's, made in the vendor portal with no vendor profile on it, and a claimed string quartet's, whose enquiry already has a quote (`cire-registry-money` again: an enquiry to the florist, whose organisation subscribes, waits on the listing and mints no claim link, and the quartet's quote goes to the budget with Add to budget, with that thread's messages read from the Zap stand-in), three more on Crimson with one live listing a claimed photographer's organisation owns (`cire-registry-money`'s vendor billing steps: two enquiries sent by email while the organisation does not subscribe, the first refused until the composer has said so and the second told as it opens, and one that opens a thread once it does), two more on Crimson, one with two events and one with none, beside a live listing the dev profile's own organisation owns (`cire-registry-money`'s vendor availability steps: the vendor portal, on the same session since cookies on localhost ignore the port, marks and clears days, and the directory answers for each event; and its vendor quote steps: the one with no events keeps its money in yen and has an open enquiry to that listing; on it the couple then change the vendor they added by hand, take back a delete of the one who quoted, and let a second delete go, which takes the enquiry with it), one whose first event was saved before the editor checked one (`cire-event-details`), two created close to three years before the suite's clock, one whose Ceremony's Start holds a date and no time, which the guest-data sweep cannot read, and one with no events (`cire-event-details` again, which reads the warning on both, moves the first's creation past the three years with `writeRow`, and dates its Ceremony from the warning's own button), one with a single household, of a guest with no email address and a guest with her own (`cire-seating`'s guest-email steps, which share its sign-in and run before the seating steps; they end with a sheet that adds a household, which the owner reverts from Change history), one with a reception whose one seating plan seats three guests and an after party with no plan (`cire-seating`, which copies, changes, renames, uses and deletes plans there, starts a blank plan, and checks where the keyboard focus lands after each plan control; before its downloads it asks two RSVP questions there, answers them on the invite's form as the household, reads the meals back, opens the same form in the couple's preview, reads the counts and downloads the catering list on the Answers page, and puts everything as it was), and one on Ivory that kept two seating plans (`cire-seating`'s last step, the locked module's download, so its screenshot is that wedding's Settings page). On the twenty-fourth it is a helper who sees their own tasks, so the same sign-in reads the run sheet as such a helper. That flow ends on three parts of the portal's session: a session check answered 503 and its Try again, a sign-out followed by Musubi's account screen, and a role change refused 401 on a session whose row is gone. The local cire-api resolves no OSN names, so co-hosts show, and are found, by profile id. `cire-registry-money` then signs the dev account out everywhere else through osn-api (`POST /token`, then `POST /sessions/revoke-all-other`, each with Musubi's `Origin`), polls cire-api's `GET /api/auth/session` until the cookie the browser holds signs nobody in, finds no `organiser_sessions` row left for the dev profile, sees the gift list read with that cookie answer 401, and opens the portal again to land on `/login/`: osn-api reaches cire-api's `POST /internal/revoke-organiser-sessions` with the `CIRE_INTERNAL_REVOKE_SECRET` the stack gives both ([[sessions#Sign out everywhere else reaches cire]]). Those steps share that flow's sign-in, after its budget and enquiry steps, and come last in it because they end it; a later flow signs in afresh. It polls over HTTP rather than reading cire's database, because cire-api is writing the revoke while it waits. A sign-in, through the fixture or a flow's own `/dev/login?…` link, spends two of cire-api's OIDC redirect legs (15 a minute per address), one `/dev/login` (10 a minute) and one osn-api `/authorize` (20 a minute, which the Pulse flow's two sign-ins share), so `flows.test.ts` counts both kinds and fails above seven sign-ins in the run (seven today, `cire-soft-shapes` among them; a new organiser flow joins one that already signs in, or the budget is raised with the limits it rests on). The cap counts every call, but `cire-helper-scope`'s sign-in, like its decline, goes from `CIRE_DECLINE_ADDRESS` (below), so the suite's own address spends twelve of the fifteen redirect legs a minute and six osn-api `/authorize`. The count also reads `tests/support/`, so a doc comment there that writes the fixture's name followed by a parenthesis counts as a sign-in. A Musubi sign-in as the dev profile, `signInToMusubiAsDev`, spends one `/dev/login` and nothing else; the same test counts it with the organiser sign-ins against the ten dev logins a minute (eight today). `musubi-org-detail` signs in that way, and its OSN session lands after `cire-registry-money` has counted the dev account's sessions, because flows run in name order.

**The window sizes flow signs nobody in.** `cire-window-sizes` opens the portal at every size from 320 to 3440px (`windowSizeSteps` in `tools/e2e/tests/support/cire-window-sizes.ts`), as a host of its own, `CIRE_WINDOW_SIZES` in `config.ts`. It writes the session row, the wedding and its rows into cire's database itself, so it takes none of the seven sign-ins and has its own allowance of `GET …/rsvps`, which it reads at every page. The wedding is on Crimson because a locked page lands on the Overview, and the sweep would then measure the Overview again in its place. The page clips its sideways overflow (`overflow-x: clip` on `html` and `body`), so a page too wide for its window has no scrollbar to show it: the flow lifts the clip before it measures. One step stops Seating's switch to Floor where Chromium can stop it ([[frontend-patterns#A resize can stop a view transition before its first frame]]) and checks that the portal ends it.

**An organiser flow that holds its session.** `cire-checklist-by-date`, `cire-reorder` and `cire-vendor-every-plan` make no sign-in, which the suite has few of. `holdOrganiserSession(context, name)` (`tools/e2e/tests/support/organiser-session.ts`) writes the `organiser_sessions` row for the dev profile, or for another profile given as a third argument, and sets the cookie that names it; `writeWedding` and `writeHost` beside it make the wedding the flow works on. Use it where the sign-in is not what the flow proves.

**Vendors on a free plan.** `cire-vendor-every-plan` holds a session for the owner of an Ivory wedding it writes, and, in a browser context of its own, one for the vendor: the seeded Musubi member (`MUSUBI_ORG.member`), whom the flow makes the owner of an organisation that owns one of its two listings and starts a trial. The couple open Vendors on Browse, read the card in place of My vendors and its Crimson price, write to the vendor, read the reply it sends from the vendor portal and answer it. The vendor, in the same context and session, answers again while the couple's page is hidden with a reply begun. The page's clock goes on fifteen seconds and the page comes back to the front: it reads the list and the thread once each, shows the message, and keeps the draft and the open row. The couple then delete that enquiry in its thread; once its toast has gone the row is gone, the vendor and the record of the send stay, and the composer, opened again, says it is too soon. The daily limit then comes from rows, never from a shorter limit or a switch in the code: the flow writes nineteen more to `vendor_enquiry_sends`, and the next enquiry is refused with the time the oldest of them passes 24 hours, and stores, sends and opens nothing. The last steps read a locked module's card, from the collapsed rail and from the phone's menu. The flow removes the organisation when it ends, so `musubi-org-detail`, which runs later as the same member, finds only its own.

**The organiser's downloads share one allowance.** cire-api allows one organiser ten exports a minute (`defaultExportLimiter` in `cire/api/src/app.ts`), and `GET …/module-rows`, which the portal reads on its own, spends it too. The suite signs in as one organiser, so a download added to a flow can be answered `429` on a fast run while the flow passes alone. A locked module's card that offers a download, or an owner's Settings below Gold, reads `…/module-rows`. So `cire-checklist-starter`'s upgrade journeys open each page from Events, through Run sheet's card, which offers no download, and the flow fails if the two journeys send any request on the allowance. A wedding download (`POST …/archive`) spends one however many files it holds, so a flow that needs several files reads them from one download, as `cire-seating` and `cire-helper-scope` do (`cire-seating` takes `catering.csv` once more from its own menu, to compare the two); `cire-helper-scope` spends three in all, the archive and the run sheet's own file as an owner and as a helper. `GET …/rsvps` answers to its own limit, sixty a minute (`defaultRsvpsReadLimiter`), which the portal spends on every wedding open where nothing has read the replies yet, on the Overview and the RSVPs tab, and on its refresh while the tab is in front. `cire-checklist-holders`, `cire-checklist-starter` and `cire-event-details` run close together: they spend none, none and two of the export allowance (`cire-event-details`' `events.csv` and the wedding's archive), and read `…/rsvps` 7, 17 and 9 times, which fits both limits even inside one minute. `cire-vendor-every-plan` spends one: the locked Checklist card it opens reads `…/module-rows`, once for the page. It can share a minute with `cire-seating`, which spends six.

*Measured 2026-12-22 — requests to `…/rsvps`, `…/module-rows`, `*.csv` and `…/archive` in each flow's trace under `e2e-artifacts/traces/`, one run of `bun run test:e2e`; `cire-checklist-starter` 2026-12-25, one run of `bun run --cwd tools/e2e e2e cire-checklist-starter`*

*Measured 2026-12-25, `cire-vendor-every-plan` and `cire-seating` — the same requests, in one run of `bun run test:e2e`*

**The flows save without a limit.** cire-api allows one organiser ten change previews a minute, ten applies and ten reverts ([[rate-limiting#Cire per-organiser change limits]]). The suite signs in as one organiser, and `cire-event-details` alone sends 13 previews in less than a minute. The stack therefore starts cire-api with `CIRE_E2E_UNMETERED_CHANGES=1`, which makes its local server admit every change (`localChangeLimiters` in `cire/api/src/lib/local-change-limits.ts`). Only `cire/api/src/local.ts` reads it, so any other local cire-api keeps the limits. A test in `tools/e2e/tests/flows.test.ts` checks the stack sets the flag and `local.ts` reads it; the limits themselves are held by `cire/api/tests/routes/organiser-changes-limits.test.ts`.

*Measured 2026-12-31 — `POST …/changes/preview` requests, and their start times, in two traces of 2026-12-29 under `e2e-artifacts/traces/cire-event-details*/`*

**The organiser claims from its own address.** A flow that previews calls `claimFromOrganiserAddress(context)` (`tools/e2e/tests/support/fixtures.ts`), which sends that context's claims with `cf-connecting-ip: ORGANISER_ADDRESS` (TEST-NET-1, from `config.ts`), as an organiser on their own network would. The route stays for the rest of the flow: while any route is installed Playwright pauses every request in the context, and removing it while the page still loads strands the request paused at that moment, so a module import the claim's reveal waits on never settles. The stack starts cire-api with `CIRE_E2E_CLIENT_ADDRESS=1`, the one case where the local server keeps a client address the request sends (`localClientAddress` in `cire/api/src/lib/local-client-address.ts`); any other local cire-api replaces it with the socket peer. Those claims count in the organiser's window, also at most five (five today: two in `cire-event-details`, the preview household and Eli's, two in `cire-seating`, the household that answers the couple's questions and the preview household, and one in `cire-soft-shapes`, Ada's), and such a flow may claim only through a `code=` link: a press in a second, unrouted context would spend the guests' window while being counted in the organiser's. A second test in `flows.test.ts` checks the stack sets the flag and `local.ts` reads it.

**The account-deletion flow reaches osn-api from its own address.** osn-api's per-address limiters are shared by the whole run from the suite's own address, and the Musubi flows run inside one minute: `musubi-passkey`, `musubi-org-detail` and `musubi-recovery` between them spend nine of `/profiles/list`'s ten a minute ([[#Adding a flow]], step 6; `profileList` in `osn/api/src/routes/auth/limiters.ts`). `musubi-account-deletion` therefore calls `callOsnApiFrom(context, ACCOUNT_DELETION_ADDRESS)` (`tools/e2e/tests/support/fixtures.ts`) on each context it opens, which sends every osn-api request with `cf-connecting-ip: 192.0.2.11`. The stack starts osn-api with `OSN_E2E_CLIENT_ADDRESS=1`, which makes its local Bun server keep a well-formed sent address (`keepSentClientAddress`, `osn/api/src/lib/local-client-address.ts`); without the flag the local server keys on the socket peer, and the deployed Worker trusts only the header Cloudflare sets. `tools/e2e/tests/flows.test.ts` holds the flag on. `musubi-step-up-email` does the same from `EMAIL_CHANGE_ADDRESS` (192.0.2.13) once it loads Musubi for the change of email; the calls its tab made before that, through the page's request client, are not routed and go from the suite's address. `declineCireHostSignIn` calls `callOsnApiFrom` and `routeOidcLegsFrom(context, ORIGINS.cireApi, …)` from `CIRE_DECLINE_ADDRESS` (192.0.2.15), so the decline's two cire-api legs, its `/authorize`, `/authorize/decline` and the form's calls, and the two sign-ins after it, spend that address's windows. Playwright routes only the first request of a redirect chain, so the routed-leg count after that sign-in is three, not four: its callback follows `/authorize`'s redirect, carrying the header with it. A decline, the sign-in after it and the sign-in after a sign-out spend six of that address's fifteen cire-api legs a minute, and `flows.test.ts` fails when the decline calls would spend more than fifteen. cire-api's `GET /api/auth/session` probes and `/dev/login/form`, sent by the page's request client, stay on the suite's address.

**One flow changes the sample wedding's design.** `cire-soft-shapes` switches the sample wedding to the Gala design to picture its corners, then back to Classic, as seeded. The switch back also runs when a Gala step fails, but there its own failure is dropped so that the Gala step's error is the one reported: when both fail, a flow that runs after it finds the wedding on Gala.

**The envelope opening.** Every context the `flow` fixture records gets an init script that deletes `HTMLCanvasElement.prototype.requestPaint` (`NO_HTML_IN_CANVAS` in `tools/e2e/tests/support/fixtures.ts`), so the cire invite's boot script finds no HTML-in-Canvas and no flow meets an envelope by accident, whatever Chromium the suite runs. A flow that wants it sets the fixture's `envelope: true` option; only `cire-invite-envelope` does, launching Chromium with `--enable-blink-features=CanvasDrawElement` on a Pixel 7 profile at 2x through `test.use`, with `executablePath` given again (`resolveChromium`). Its weddings come from `seedE2eEnvelope`: `envelope-wedding` (Crimson, the Wax seal, a hero with a cropped image the local server serves from `cire/api/src/db/e2e-envelope-hero.jpg`), `plain-envelope-wedding` (the same envelope, a hero with no image, in the gala pack) and `no-envelope-wedding` (Gold, a shown hero, no envelope). The flow drives each opening with the page clock paused, `pauseAt` after consent is answered and the overlay is armed, then `runFor`: the timeline advances on `requestAnimationFrame`, which the clock fakes, while the canvas's `paint` events come from real rendering between the clock's timers. CI draws WebGL in software, at about half a second a frame for the lit envelope on a phone at 2.6x, so the flow plays an opening in steps of 80 ms with `fastForward`, which fires each timer once and so draws one frame a step (`advance`; under the 100 ms the scene caps a frame at, past which the opening would run late; 25 ms where it times two taps), on a phone at 2x and a desk of 800 by 500, and at 1x on the pages whose photographs it does not check. It stops a running clock in three calls (`pauseClock` in the flow): `setFixedTime` at a time read from the page, `pauseAt` 16 ms past it, then `setSystemTime` to that time. `pauseAt` alone refuses a time the running clock has passed, and a time read from the page is behind by however long the next call takes to arrive, so on a loaded runner it fails with `Cannot fast-forward to the past`. A frozen `Date` cannot run past the time read, and `setSystemTime` lets it move with `runFor` again. The helper then checks that `performance.now()` read the same either side of `setSystemTime`, so a pause that does not hold fails the flow rather than leaving its watchdogs on real time. It reads the last frame with `toDataURL` from a `MutationObserver` on `data-envelope`, in the task that drew it, and compares it in the page with a screenshot of the hero beneath. It also reads the mean colour of named points in the photographs it takes on the way (`checkSights`), each held to a wide limit, since `data-phase` moves on whether or not anything is drawn. Only the pass or fail goes in `results.json`; a failure's message carries the colours and differences. A warm-up visit first takes `astro dev`'s cold compile of the scene modules off the 3 s readiness watchdog. A context that holds a request with `page.route` until a watchdog has fired (the scene module, the hero image) navigates with `waitUntil: "commit"`, since a held subresource keeps the document's `load` from firing, and pauses the page clock before it navigates, so each watchdog fires on `runFor` and not on a slow runner's real time; routing also turns that page's HTTP cache off, so the hero's download count is read over CDP in the main context only. Astro's Solid renderer starts islands one at a time, each after a `setTimeout` hand-off from the one before, which a paused clock does not reliably fire, so a page loaded under a paused clock can leave `InviteHeader` queued behind the gift-list teaser; the overlay waits on that island's `data-hero-backdrop`, so the step whose scene never paints steps the clock 1 ms at a time until the overlay attaches (`stepClockUntilOverlay`), failing at 500 ms, well inside the hero's 1500 ms backdrop wait. See [[cire-envelope#Testing]].

**The portal's request log.** `cire-checklist-starter`, on the same sign-in, moves between the views of `CIRE_ORGANISER.cache` and logs what the portal asks cire-api for each view (`tools/e2e/tests/support/request-log.ts`). `logApiCalls`, added before the sign-in so every document the page loads has it, wraps `fetch` in the page. `visit` watches `document.body` with a `MutationObserver`, whose callback runs before the page paints, and notes how many calls had been sent when the view's own content first entered the document; then it waits for every call to answer. The reads sent before that moment, sorted, are a check per visit in `results.json`, so a view that waits on a read, or sends one as it mounts, shows there, and a read sent after the view drew does not; the whole log, after-draw reads and writes included, is `e2e-artifacts/request-logs/cire-checklist-starter.json`. A second visit inside a minute reads nothing before it draws, except Settings › Profile and the invite builder, which read on every visit ([[cire-host-portal-layout#View caches: one factory, one minute]]). The page's time holds still for the section (`page.clock.setFixedTime`, which keeps timers running), so no cached value ages however slow the run, and moves again from the suite clock (`setSystemTime(suiteNow())`) before the upgrade steps; the age itself is tested in `cire/host/tests/lib/wedding-cache.test.ts`. Each view's content is named by something only it draws (a household's code cell, a guest's remove button, a reply's Edit button), never by a heading the view draws before its rows.

**An upgrade bought and refunded.** The stack's cire-api has `BILLING_HTTP_URL` naming the local billing Worker and `WEDDING_UPGRADES_ENABLED=true`, and the Worker has `BILLING_EVENTS_URL` naming cire-api's loopback port, so the Worker's purchase changes reach cire-api's local route as the queue's would on dev ([[cire-upgrades#Local development]]). Gold is the Worker's `wedding_gold` at 99.00. A page's URL is on `https://checkout.stripe.com`, which the flow routes to a blank page; local Stripe pays it at `POST /__local/stripe/sessions/<id>/complete` on the Worker's origin and closes it unpaid, telling the Worker nothing, at `…/expire-quietly` (`payCheckout` and `expireCheckoutQuietly` in `tools/e2e/src/billing.ts`). `cire-checklist-starter`, already signed in, runs both journeys in `tools/e2e/tests/support/cire-upgrade.ts` on its own page after its rail steps. It opens each page from the wedding's Events module, through Run sheet's locked card. First it opens a Gold page for `wed_e2e_upgrade_refund`, checks the row is `pending` and the Worker's, then sets the wedding's `deleted_at` straight in cire-api's database (`writeRow` in `fixtures.ts`), because the portal refuses that delete while a page is payable, and pays. It waits on state, never on a clock: for the refund record's `owners_notified_at` and the mail, then for the Worker's `acknowledgedStatus` to read `refunded`. The record reads `auto_refunded` with reason `wedding_not_live`, the dev profile's address (`dev@seed.osn.dev`) gets one refund mail, and the same paid change posted to cire-api again answers 204 and changes and mails nothing. Then, for `wed_e2e_upgrade`, it opens a page, closes it quietly, and opens another: cire-api settles the first as `expired` and opens a new one. It goes to `about:blank`, pays, and polls `/__local/events` until the paid change shows cire-api's 204; the wedding is on `gold` with no poll from the portal. Back on the success URL the portal says "Upgrade complete — this wedding is on Gold." (`screenshots/cire-checklist-starter/upgrade-granted.png`), with one sale of 9900. The Worker's deliveries for the two weddings go to `e2e-artifacts/cire-upgrade/events.json` as `{ wedding, status, answer }`, a repeated `(wedding, status)` keeping its last answer. The Crimson check earlier in the flow reads the catalogue's one offer for a Gold wedding, Crimson at 50.00.

**A guest's gift to a cash fund.** The Stripe stand-in also serves a Checkout session on a connected account (`Stripe-Account`), priced inline with `price_data` as cire-api's contribute route asks; its `pay` answer for such a session is the `checkout.session.completed` a Connect event is, naming the account in `account` and signed with the Connect webhook's secret. `cire-registry-money`, already signed in, runs the journey in `tools/e2e/tests/support/cire-fund-gift.ts` on its second page after its enquiry steps and before its sign-out, on `wed_e2e_fund` (`CIRE_ORGANISER.fund`): Gold, a published list with nothing on it, money gifts on, an Express account its other owner connected, so no other wedding of the dev profile is offered it, and one household of one guest, Pia. The owner adds a cash fund through the gift list's form, and the flow records the request's keys, so the run crosses the portal's own request shape. Pia, in a browser context of her own, opens the invitation at her household's link, chooses the fund in the gift page's money panel, types an amount, a name and a note, and presses "Continue to payment": cire-api answers with the stand-in's Checkout URL, which the flow routes to a blank page. The flow pays there, delivers the event to `/api/stripe/webhook` itself, and checks one `registry_contributions` row for the household, `succeeded`, under the fund's id and name, the guest thanked back on the gift page, and the owner's gift log showing the gift received. It also checks that the guest's browser asked nothing of any host but localhost, bar the Checkout page the flow answered. The money panel, the fund chosen, is `screenshots/cire-registry-money/guest-money-panel.png`. The flow then moves the wedding and its account to forints (`writeRow`), and Pia, in the same browser and so with no second claim, reads the list again, finds forint amounts on offer, types 5000 and pays: the flow checks the figure Stripe was asked for, the row and the gift log (`guest-money-panel-forints.png`). The fund's, the gift's and the session's ids are compared, never recorded. A second press inside five minutes would ask the stand-in to read the session back, which it does not serve, so the flow presses once; that path is in cire-api's route tests.

**Handing a wedding's Stripe account over.** The stand-in also makes Express accounts: `POST /v1/accounts` answers `acct_e2eExpress<n>`, which cannot take charges yet, under Stripe's idempotency; `POST /v1/account_links` answers an onboarding link on `https://connect.stripe.com` for an account it made; and `GET /v1/accounts/:id` answers such an account as Express and not ready, any other as the Standard account that can charge. `cire-registry-money`, already signed in, runs three sections from `tools/e2e/tests/support/cire-payout-account.ts` ([[cire-registry#The settings tab (`@cire/host`)]]): Kit's seat on Money Wedding marked in the hosts panel and its removal refused; on Handover Wedding (`CIRE_ORGANISER.handover`) the dev profile's own step-down and leave refused while it holds the account, a hand-over to Kit from the Money gifts panel, and the step-down going through after; and, last before the sign-out, on Absent Holder Wedding (`CIRE_ORGANISER.absent`, Kit an editor), the panel's words, the refused save turning money on, and "Use your own account" through to the stand-in's onboarding link, which the flow routes itself. The hand-over runs before Party Wedding's account question, which would otherwise offer Handover Wedding's account. The Stripe routes and the retire share one limiter per profile, ten a minute in one fixed window (`defaultRegistryStripeLimiter` in `cire/api/src/app.ts`), and the flow's calls before the last section reach nine, so that section first has the limiter open a window of its own, by the limiter's answers and not a clock (the rule above): it spends what is left of the current window through `…/stripe/accounts`, the one Stripe route that asks Stripe nothing, until a call is refused, then asks again until one passes, the first of a new window, which then holds that call and the section's four. A refused call counts against nothing, and these calls go outside the browser and are not recorded, so `results.json` does not depend on how many were left. More than 62 seconds after the flow's last earlier Stripe call (a `performance.now()` reading, not a wait), every window those calls opened has closed, so the section asks nothing first. Otherwise the wait lasts until the window rolls over, up to a minute, so the flow is marked `test.slow()`, which triples its two-minute limit. The new account's id is compared by its prefix, never recorded. Each section ends with a screenshot under `screenshots/cire-registry-money/` (`holder-seat.png`, `own-seat.png`, `handed-over.png`, `replaced.png`).

*Measured 2026-11-26 — `bun run --cwd tools/e2e e2e cire-registry-money` on an idle machine: the flow passed in 1.1 minutes, the limiter's wait included. With a mutation run and a test suite running beside it, the same flow ran past the two-minute limit at 2.5 minutes, which is why it is marked slow.*

**A stand-in for cire's push hub.** For each wedding it shows, the portal opens a socket to cire-api's `/realtime/<topic>` ([[realtime]]), and the stack's cire-api has no hub: its Bun entry answers `/realtime/*` with 404. Left alone, every subscription would fail, retry on the client's jittered backoff (six attempts, up to 31 seconds of waiting, from `Math.random`) and then post `POST /api/realtime/fallback`, so a dashboard open long enough would put that beacon in one run's `results.json` and not the next. The `flow` fixture stands in for the hub in every context it records (`standInForCireHub` in `tools/e2e/tests/support/fixtures.ts`): Playwright's `routeWebSocket` takes each socket to cire-api's `/realtime/`, opens it, answers `ping` with `pong` as `TopicHub` does, and sends no signal, so no subscription gives up. Every other socket, Vite's included, opens on the network as before. The two words and the ping interval are written out for Node as `REALTIME_KEEPALIVE` in `tools/e2e/src/config.ts`, and `tools/e2e/tests/config.test.ts` holds them equal to `@shared/realtime`'s `PING`, `PONG` and `PING_INTERVAL_MS`. `cire-helper-scope` checks that its co-hosts page's socket reached the stand-in, and that the page holds one socket for its wedding both once it opens and after the scope and role changes, so a portal that moves or reopens its socket fails on every run, not the repro on some. `cire-checklist-starter` moves its page clock on one ping interval (`page.clock.runFor`) after its checklist steps and checks that the stand-in received the ping and that the page's socket received the pong (counted in the page by an init script), so a ping word that drifts from `@shared/realtime`'s, an interval that grows past 25 seconds, or a stand-in that stops answering, fails there (a shorter interval passes it, which the unit test catches); nothing that page runs in that interval calls the API. It then hides the page by shadowing `document.visibilityState`, jumps the clock two ping intervals with `page.clock.fastForward`, shows the page again, and checks that the socket reopened once and the wedding list was read once, both counted in the page by a second init script. The jump fires each due timer once: the ping, then the close the hidden tab scheduled. `runFor` could tick the ping twice with the first unanswered, which the client counts as a lost socket, and that sends a re-read of its own. Its module-rail steps come after both, because their reload starts a new document, which counts its pongs and reads afresh. No flow sees a push signal until englishstreetventures/osn#1653 boots cire-api with its real hub. Keep a portal flow to one page per context: a tab the browser reports hidden for two ping intervals (50 seconds) closes its socket and reopens it when shown, and the re-read that follows would land in some runs only.

### Timing the Guests views

`bun run test:e2e:perf` ([`perf-launcher.ts`](../../tools/e2e/src/perf-launcher.ts), [`playwright.perf.config.ts`](../../tools/e2e/playwright.perf.config.ts)) runs one flow, [`tests/perf/guests-speed.flow.ts`](../../tools/e2e/tests/perf/guests-speed.flow.ts), which times every move between Households, Edit and RSVPs and the interactions inside them. It lives apart from `tests/flows` because its numbers differ on every run, and `results.json` must not ([[#Reading the artifact]]).

- **The stack.** osn-api, cire-api and the cire host, the host built for production (`astro build` into `cire/host/dist-perf`, which `astro.config.mjs` reads from `CIRE_HOST_OUT_DIR`, then `astro preview`), through the launcher's `specs` hook. The build fetches the portal's fonts, so it needs the network. The suite clock starts at the real now (`E2E_REAL_CLOCK_T0`), and the page's clock is the browser's own.
- **The data.** After sign-in the flow writes `cire/db/seed/dev-seed.sql` into the run's cire database, growing the sample wedding to 199 households.
- **The metric.** Input to the next paint, read from a Chrome trace per step ([`paint-timing.ts`](../../tools/e2e/tests/perf/paint-timing.ts), tested in `tests/paint-timing.test.ts`): from the act's `pointerdown` or `keydown` to the first `Paint` or `Commit` after the act's last task. A step whose work can land later — a move, whose view may draw its rows a task after the click; the debounced households search; a saved reply — ends after the task holding the page's last `performance.mark` of that change, which a `MutationObserver` the flow adds puts. A step with no paint after it fails, never reads as 0.
- **The rounds.** Five rounds of the six moves, each round from a reload and a visit to every view, so a move draws from a fresh cache; a move into RSVPs that reads the replies fails. Five runs of each interaction.
- **The gates.** Each move's median must be at most half the median it took on this harness when every view drew every row (`GATES` in the flow). Run locally, a slower median fails the run; `PERF_GATE=0`, which the nightly job sets, records it only.
- **The artifact.** Measurements go in their own file, never `results.json`: `e2e-artifacts/perf/timings.json` holds every run, the median and worst of each step, the worst move into each view and each gate's result, and `perf/<step>.trace.json` the median run's trace, which Chrome's Performance panel opens. A run that fails part way still writes what it measured.

### Reading the artifact

```
e2e-artifacts/
  results.json                     flows, steps, API requests, assertions: the reproducible part
  screenshots/<flow>.png           each flow's final state
  screenshots/<name>/*.png         the views a flow or a tests/support/ module shoots
  traces/<file>-<flow>/trace.zip   bunx playwright show-trace <path>, or trace.playwright.dev
  logs/<app>.log                   each server's output, for when a flow fails
  state/*.db                       the databases as the run left them
```

`results.json` lists one record per flow, sorted by name. Each record has:

- `status`: the runner's own result. A flow that dies before it writes a record still appears, with empty lists.
- `steps`: the flow's named steps, in order.
- `requests`: one line per distinct API call, as `METHOD app /path status`. The list is sorted.
- `assertions`: each named check, with `expected`, `actual` and `pass`.

Requests are kept only for the APIs: osn-api and its second, pulse-api, and cire-api and its key-only second (`API_LABELS` in `config.ts`). Query strings are dropped, because they carry OIDC `state`, nonces and PKCE values. Generated ids in a path become `:id`. The list is a set, because how many parallel fetches a page makes depends on timing, while which calls it makes does not. Nothing time-shaped is recorded: no timestamps, durations or retry counts. A flow records only what every run reproduces: a pass or fail, a fixed label, a count the seed decides. Never a random value or a measurement: `musubi-passkey` records whether the reloaded waiting screen shows the same pairing number, never the number, which osn-api draws at random. If `results.json` changes between two runs, a flow is recording something nondeterministic. Fix the recording; do not rerun until it matches. Only `results.json` is byte-stable. Traces and screenshots are not.

### Adding a flow

1. Create `tools/e2e/tests/flows/<product>-<what>.flow.ts`. Playwright collects only `*.flow.ts`. The test title is the flow's name in `results.json`, and the screenshot and trace are named after it.
2. Import `test` and `expect` from `../support/fixtures`, and take the `flow` fixture.
3. Wrap each user-visible action in `flow.step("…", …)`. Record every outcome a reviewer should see with `flow.check(name, expected, actual)`, which also asserts. Check the database row, not only the UI: `queryOne(DB_FILES.<db>, sql, …)` reads a stack database read-only, and waits up to five seconds for a server's write to commit rather than failing with `database is locked`. The servers wait the same five seconds for a reader's lock (`LOCAL_SQLITE_BUSY_TIMEOUT_MS` in `@shared/db-utils`), so a flow's read never makes a server's write fail. Join on seeded or fixed values, never on a generated id.
4. For a second user, create a context with `browser.newContext()` and open pages with `flow.newPage(context)`, so they get the suite clock and their requests are recorded. Close such a context only after the reads its last page sends on landing have answered: arm a `page.waitForResponse` for them before the action that navigates, as `musubi-account-deletion`'s heir step does, or the record keeps them in some runs and not others. Point `flow.finalPage` at the page whose end state the screenshot should show.
5. To create an OSN account, register through the UI when registration is what the flow tests (`linkFor(email)` reads the sign-up link, `waitingScreenNumber(page)` reads the number the waiting screen shows, `confirmLinkOnPage(page, number)` taps that number on the link's page, which confirms — `musubi-passkey` opens the link in a second context, as a person's other device, and first spends a link on a wrong number with `pickWrongNumberOnPage`; `musubi-register-retry` says "I didn't ask for this" with `declineLinkOnPage` — and `mailFor(email, until)` waits until a message matching `until` has reached the address, then returns every message sent to it so far, to check a subject or body). osn-api allows five sign-up begins and ten link confirms a minute from the suite's one address, and `flows.test.ts` counts every "Send verification link" press, every tap through those three helpers and every `registerThroughApi` against them: five begins today, so a flow that needs a new sign-up request reuses one of these flows instead. Otherwise call `registerThroughApi(flow, context.request, person)`. A flow on the cire organiser portal signs in with `signInToCireHost(flow, page)` instead, as the dev profile that owns the seeded organiser weddings. A Musubi flow that needs a signed-in profile but does not test registration signs in with `signInToMusubiAsDev(flow, page, path)`, which returns the access token Musubi holds for the flow's own API calls (`musubi-org-detail` invites an organisation member with it). Only Musubi's first page load trades the cookie for that token, so such a flow navigates inside the app afterwards, and `musubi-org-detail` checks it made one `GET /profiles/list` (ten a minute per address) and one `POST /token`. After those checks it loads `/authorize` with no request, a route that runs outside the session provider and so trades nothing, to read the page's dead-end box. Fixed people and values go in `tools/e2e/src/config.ts`.
6. Spend the run's shared windows on purpose. osn-api's limits are fixed windows per client address, in memory, and every flow in the run spends the same ones from the suite's one address. The one exception is a flow that calls `throughEmailVerificationApi`, whose calls go to the stack's second osn-api, with windows of its own; `flows.test.ts` counts its begins apart. The first osn-api's windows: five sign-up begins and ten link confirms a minute (counted by `flows.test.ts`, step 5); five step-up email begins a minute (`stepUpEmailBegin`), which `flows.test.ts` counts as every press of the step-up sheet's "Email me a link" outside a recovery flow plus every `/step-up/email/begin` call, two today (`musubi-passkey` presses it once, `musubi-step-up-email` calls the route once). A recovery flow is one that presses "Send the link", the recovery begin's own words: "Email me a link" names both the step-up factor and recovery's chooser, so it cannot tell them apart. Five recovery begins an hour (`recoveryEmailBegin`), and three recovery links a day to one account (`recoveryLinkAddressCap`, keyed on the account and the address): `flows.test.ts` has each recovery flow recover an account of its own (`const person = <NAME>;`, seeded in `src/seed.ts`), spend at most three links on it, and the flows begin at most five together, four today (`musubi-recovery` three, `musubi-recovery-leave` one). Then ten `/dev/login` (counted with the sign-ins there), five `POST /profiles/create` a minute (`profileCreate`), two today, both `musubi-passkey`'s, one of them refused at the account's cap, five cross-device sign-in begins a minute (`crossDeviceBegin`), one today, `musubi-passkey`'s, whose phone signs in through the API so its session can be signed out from Settings, and ten `GET /profiles/list`, which Musubi makes on every signed-in page load and `flows.test.ts` does not count. The run uses nine lists today: `musubi-passkey` checks it makes at most seven and `musubi-org-detail` exactly one, both with `flow.count`, and `musubi-recovery` spends one it does not check. A window past its limit answers `429` only on runs fast enough to fit in one minute, so the flow fails on some runs and the repro differs. A new flow that only drives osn-api takes its token with `signInToMusubiAsDevWithoutApp(flow, page)`, which never loads Musubi and lists nothing, as `musubi-step-up-email` does for its export and checks before it loads Musubi. A new flow that loads a signed-in Musubi page needs a list the run does not have: take it from another flow first, and check its own count with `flow.count`, or reach osn-api from an address of its own with `callOsnApiFrom`, as `musubi-account-deletion` and `musubi-step-up-email` do.
7. Wait on state only: `expect(locator)`, `expect(page).toHaveURL`, `page.waitForResponse`. `tools/e2e/tests/flows.test.ts` fails on `waitForTimeout`, `setTimeout`, `networkidle` or `.only` in a flow. Arm a `waitForResponse` before the action that fires the request, and match the whole URL: `…/registry` is a prefix of `…/registry/mine`, and both fire on one mount. A field in a server-rendered island exists before the island hydrates, and text filled into it then never reaches the form, so its submit button stays disabled. A flow that waited for the consent prompt on that page has already waited long enough; otherwise fill inside `expect(async () => …).toPass({ timeout })` until the button enables, as `cire-registry-claimed.flow.ts` does.

   The suite clock replaces `requestAnimationFrame` with a timer, so two of them in a row do not prove the browser has drawn a frame: on a loaded machine a page is then measured in the layout of its last size. Wait on a `ResizeObserver`, which the clock leaves alone and which fires only when the browser draws, as `settled` in `cire-window-sizes.ts` does. After a step that starts a view transition, also wait until `document.activeViewTransition` is `null` before measuring or resizing, as `open` in `cire-window-sizes.ts` does.

   A paused page clock (`page.clock.pauseAt`) also stops `requestAnimationFrame` and timers, so a menu, a toast or a focus move that waits on either stays half done until the clock runs again. Wait for what the last step started to end before pausing, as `choosePlace` in `cire-preview-wave.ts` waits for its menu to leave. Under reduced motion the cire portals give every element a 0.01 ms transition, except the host portal's `.ui-modal` panels, which keep their own fade, so a style that has just changed computes to its old value until the next frame: poll a focus ring or a colour with `expect.poll` or `toHaveCSS`, never read it once.

   A page that opens on data already read sends no request for it, and a `waitForResponse` for one times out on a page that is right. So a change to which requests a page sends, or when, needs `git grep -n "<path>" tools/e2e/tests` for the waits on them before a flow joins the queue.

   After a save, wait for what the save leaves on the page, not for its button to go: a button that reads "Saving…" while it works is already gone under its old name, and the save's answer then moves focus or redraws rows under the next step. `badgeTip` in `cire-buttons.ts` waits for focus on the saved guest's reply button. Read a badge or a row by the guest it belongs to, never as the first on the page, where another flow's guest can stand.

   Wait for a view transition to end before you resize the window: when the size changes in its first frames, Chrome can stop laying the page out for seconds, and a width measured then is wrong.

   A heading is not proof a screen has landed: a lazily loaded screen's loading frame can draw its heading with placeholders where the buttons go, so wait on the control the step reads or clicks. Nor are its words proof that the content has loaded: a `HollowWait` in the cire host portal holds the content's own words from a sample, drawn clear or at `opacity: 0`, and Playwright counts both as visible. Wait for what only the loaded content has, such as an enabled button. A pointer resting on a toast holds it, and a click that lands on a leaving toast reaches neither it nor the control under it: before clicking a control a toast may cover, move the pointer off (`page.mouse.move(0, 0)`) and wait for `.ui-toast` to have count 0, as `cire-checklist-holders` does before Restore.

8. A step that ends on a server-rendered element leaves the page's islands still hydrating, and they keep running into the next step: `page.goto` replaces the page only when the next document answers. An island that reads a cookie or storage on mount, as the guest site's session restore reads `cire_claimed`, then sees whatever the next step set and sends requests the record keeps in one run and not the next, which the next step's `waitForResponse` can also take for its own. Before a step changes cookies or storage, leave the page with `page.goto("about:blank")`, as `cire-registry-locked.flow.ts` does before its return visit.
9. Run the flow once, on its own: `bun run --cwd tools/e2e e2e flows/<flow>`. `playwright test` matches that against each flow file's whole path, so without `flows/` a name the worktree's own folder also holds runs every flow. Then read its record in `e2e-artifacts/results.json` for any value that could come out differently on another run: a random number, a generated id, a timestamp, a measured pixel, or a request status that a run-wide rate-limit window decides (step 6), which a run of one flow never reaches. Fix each before the pull request opens. The pull request runs the suite once; the daily `E2E determinism` job compares two whole runs and finds what this read misses.

A new app in the stack goes in `appSpecs()` in `tools/e2e/src/stack.ts`, with its port in `config.ts`.

### What it cannot see

Every app is served from `localhost`. Cookies ignore the port, so the suite proves that a cross-origin `fetch` carries `credentials: "include"`: without it the browser drops `Set-Cookie` and the flow's cookie checks fail. The Musubi flow also clears the client's cached account and reloads, so the session can only come back through the cookie on `POST /token`, and then clears the cookie too and checks the reload is signed out. It cannot prove anything about how a cookie is scoped between real hosts. Locally there is no `Secure`, no `__Host-` prefix, and no `OSN_COOKIE_DOMAIN` marker. The browser tier ([[browser-tests]]) and the deploy checks own those.

The Musubi flow reports conditional mediation as unavailable. The virtual authenticator answers an autofill passkey request on its own, which a person never does, so leaving it on would race the "@handle → Continue" path the flow drives.

A flow step that opens a DevTools session of its own on a page with a virtual authenticator, to send `Input.dispatchTouchEvent` for instance, leaves it attached until the page closes. A detached session leaves every passkey ceremony later in the flow waiting on "Waiting for your passkey…" until the step times out, so `musubi-surfaces.ts`'s drag of the create-profile sheet leaves its session attached.

*Measured 2026-11-23 — `bun run --cwd tools/e2e e2e musubi-passkey`, twice with the `detach()` (both failed at "add an authenticator app: the setup key"), once without the drag step and once with the session left attached (both passed).*

### A gift against Stripe's test mode

`bun run test:e2e:stripe` ([`stripe-test-mode-launcher.ts`](../../tools/e2e/src/stripe-test-mode-launcher.ts)) runs one flow, [`tests/stripe-test-mode/cire-fund-gift-stripe.flow.ts`](../../tools/e2e/tests/stripe-test-mode/cire-fund-gift-stripe.flow.ts), against a Stripe sandbox instead of the stand-in. The nightly `E2E Stripe test mode` job runs it; the pull request suite never does, and needs no Stripe secret. It catches what the stand-in cannot: a field Stripe renames, or a check it tightens, in the calls cire-api makes and the event it sends.

It reads two values, from the `stripe-test-mode` GitHub Environment in CI and from the shell locally:

| Name | Kind | What it holds |
|---|---|---|
| `STRIPE_TEST_SECRET_KEY` | Environment secret | The sandbox's test-mode key: `sk_test_` (or `rk_test_`, untested) followed by letters and digits, nothing around it |
| `STRIPE_TEST_CONNECTED_ACCOUNT` | Environment variable | The sandbox's Australian connected account, `acct_…`, that can take card charges and settles in AUD |

The flow's check `stripe: the event is in the API version cire-api pins` needs the sandbox's default API version to be the one cire-api pins on its requests (`STRIPE_API_VERSION`, `2026-08-26.dahlia`, in [`cire/api/src/services/stripe.ts`](../../cire/api/src/services/stripe.ts)): `stripe listen` delivers events in the sandbox's default version, which its `Ready!` line in `logs/stripe-listen.log` names, and can ask for no other but the latest (`--latest`). The sandbox the nightly job runs against defaults to `2026-08-26.dahlia`. Changing that default in Workbench turns the check red until the pin moves with it ([[stripe-webhooks#API version]]).

*Measured 2026-12-07 — the `Ready!` line of `logs/stripe-listen.log` in the artifacts of `E2E Stripe test mode` run 47784605069*

- **Refusals.** The job's first step, `--preflight`, needs no install. With neither value set it writes a notice and a line in the job summary and the job succeeds, skipping the rest. The account with no key fails it, naming the key and saying the setup is half undone, so a key deleted after the run has worked turns the job red instead of quietly skipping it. A key that is not a test-mode one, a key with a missing or malformed account id, or an Environment whose deployment branches are anything but the `main` branch alone, fails it too, all before anything installs; the run itself refuses everything but the branch rule again. No message names a value. The preflight cannot see where a secret lives, so the key is stored in the Environment alone: at repository or organisation scope, `secrets.` would hand it to any branch's job. Which secrets a job in this Environment reads is held by `shared/infra/tests/secrets/environments.test.ts`, where it is declared outside the tier model ([[infrastructure-as-code#GitHub Environment secrets]]).
- **The clock.** The run starts the suite clock at the real now (`E2E_REAL_CLOCK_T0`, read once by `tools/e2e/src/config.ts`): Stripe refuses a Checkout session that closes less than 30 minutes after real now, and cire-api an event signed more than five minutes from its own now. The entry loads nothing that reaches `config.ts` before it sets the value, which a test holds, and the flow checks its organiser session row's time against the runner's real clock.
- **The install.** The job sets up through `.github/actions/e2e-setup` with `cache: "false"`: it runs the installed packages and Chromium holding the key, so bun fetches each package against the lockfile's integrity hashes and Playwright downloads its pinned Chromium, rather than restoring caches any workflow on `main` can write. The browser is launched without the key (`tools/e2e/playwright.stripe-test-mode.config.ts`); only the worker, which calls Stripe, holds it.
- **The stack.** osn-api, cire-api, the billing Worker, cire host and cire invites, beside the stand-ins. The billing Worker talks to local Stripe alone and is never given the test key. cire-api holds the key and the listen secret and nothing else of Stripe's: no stand-in URL, Gold Price or Connect client id.
- **The webhook.** Before the apps start, the run starts `stripe listen --events checkout.session.completed --events-from @accounts --forward-connect-to http://127.0.0.1:8787/api/stripe/webhook --format JSON` with a home of its own, and gives cire-api the signing secret it prints. The CLI holds a connection to Stripe open, so no public address is needed ([Stripe CLI `listen`](https://docs.stripe.com/cli/listen)). Its output goes to `logs/stripe-listen.log` with every secret redacted and any other account's events left out.
- **The flow.** It points Fund Wedding's settings at the account with charges off and no currency, so the portal's settings page asks Stripe for the account through cire-api. The owner adds a fund, and Pia chooses it as in `cire-registry-money`, through the same steps (`addFund` and `chooseTheFund` in `tests/support/cire-fund-gift.ts`). cire-api opens the session at Stripe, and her browser opens Stripe's own Checkout page (`screenshots/cire-fund-gift-stripe-test-mode/stripe-checkout.png`, taken once the page's script has loaded the session through `/v1/payment_pages/<id>/init`). The flow pays with the test card `tok_visa` through the calls `stripe trigger checkout.session.completed` makes (`/v1/payment_pages/<id>/confirm`), since Stripe's pages are built to stop automated testing ([Stripe: automated testing](https://docs.stripe.com/automated-testing)). It confirms the amount due in Stripe's answer to that `init`: [Adaptive Pricing](https://docs.stripe.com/payments/currencies/localize-prices/adaptive-pricing) shows a guest their own currency, chosen from where the browser is, so a runner in the US pays in US dollars, and Stripe refuses any other amount with `checkout_amount_mismatch`. A refusal reaches the check as Stripe's code, parameter and message, with its secrets redacted. It waits for the forwarded event and cire-api's answer, checks the event carries the gift's amount in the wedding's currency, and checks one row for the household, `succeeded`, under the fund's id and name. It then compares the stand-in's account, open session and paid event with Stripe's, field by field, in `stripe-fields.json` (paths and types, no values), and checks the event is in cire-api's pinned API version. Whatever check fails, it refunds the payment whenever Stripe reads the session as paid.

Run it locally with a sandbox key and account of your own and the Stripe CLI on your `PATH` (or named by `STRIPE_CLI`). Each run creates one Checkout session, one payment method and one payment on the account, and refunds the payment. Stripe asks that such checks run seldom, because its API is rate limited.

## Directory Layout

Test files live in `tests/` at the package root and mirror the `src/` structure. **Every**
package, without exception, `cire/*`, the three landing sites and `scripts/` included.
CI's `Lint & Format` job runs
[check-tests-outside-src.ts](../../scripts/check-tests-outside-src.ts), which fails on any
file under a workspace's `src/` whose name holds `.test.`, `.spec.`, `_test.` or `_spec.`,
`_`-prefixed or not, and on any symlink there. It reads names only, so it cannot see a test
helper. Keep test-only support code (mocks, fixtures, request harnesses) under `tests/`
too, never in `src/`:

```
pulse/api/
  tests/
    helpers/db.ts                  # createTestLayer() -- shared test utility
    services/events.test.ts        # Effect service tests
    routes/events.test.ts          # HTTP integration tests
osn/api/
  tests/
    helpers/db.ts                  # createTestLayer() for osn/db (accounts, profiles, passkeys, sessions)
    services/auth.test.ts          # Effect service tests
    routes/auth.test.ts            # HTTP integration tests
    tear/refresh-rotation.tear.ts  # tear model test -- see Model tests
    tear/gated-db.ts               # its statement gates and planted bugs
pulse/db/
  tests/
    schema.test.ts                 # Schema smoke tests
cire/api/
  tests/
    test-helpers.ts                # appRequest() -- Elysia request harness
    test-helpers/osn-token.ts      # makeOsnTestAuth()
    test-helpers/organiser-session.ts  # seedOrganiserSession()
    routes/rsvp.test.ts            # HTTP integration tests
    db/d1-integration.test.ts      # Miniflare tier -- see The D1 integration lane
cire/host/
  tests/
    test-support/mocks.ts          # shared Solid mocks for the organiser portal
    components/Overview.dom.test.tsx   # unit tier (happy-dom)
    components/ImportPanel.browser.test.tsx  # browser tier (real Chromium)
scripts/
  tests/
    check-astro-fonts.test.ts      # scripts/ is not a workspace; `bun test ./scripts/`
    changeset-required.test.sh     # shell tests too
tools/e2e/
  tests/
    flows/cire-rsvp.flow.ts        # E2E flow (Playwright, *.flow.ts only)
    support/fixtures.ts            # the `flow` fixture, OTP and DB readers
    ports.test.ts                  # the harness's own failure modes (bun test)
shared/ui/
  tests/
    test-support/browser-commands.ts # Vitest browser commands (emulateMedia)
    ui/otp-input.dom.test.tsx            # unit tier (happy-dom) -- DOM shape and class lists
    modal.browser.test.tsx           # browser tier (real Chromium) -- top layer, focus trap, ::backdrop
osn/auth-ui/
  tests/
    SignIn.dom.test.tsx                 # passkey-only sign-in view
    Register.dom.test.tsx               # registration view
    RecoveryLoginForm.dom.test.tsx      # lost-passkey recovery flow
    StepUpDialog.dom.test.tsx           # sudo-token ceremony for sensitive actions
    SessionsView.dom.test.tsx           # session list / revoke
    PasskeysView.dom.test.tsx           # passkey management
```

### Which runner

A package's `test` script says which runner it uses. Both run test files that import from `vitest`: `bun test` answers that import with its own copy, so most files move between them unedited. A file that imports `@effect/vitest` does not: the package reads `it.only` as it loads, and `bun test` refuses that when `CI` is set, so in CI the file fails to load.

| Runner | Packages |
|---|---|
| `bun test --isolate` | `@osn/db`, `@pulse/db`, `@zap/db`, `@tools/metrics`, and in `shared/`: `color`, `coordination`, `db-utils`, `design-tokens`, `dev-urls`, `feature-flags`, `observability`, `openapi-tools`, `osn-auth-client`, `rate-limit`, `turnstile` |
| `bun test` | `@cire/api`, `@cire/db`, `@cire/dietary`, `@cire/guest-email`, `@cire/places`, `@cire/theme`, `@tools/e2e`, `@tools/local-billing`, `@tools/local-stripe`, `@tools/merge-desk`, `@tools/oxlint-house`, `@tools/pr-metrics`, `@tools/stryker` |
| Vitest | the rest: packages that need a Vite plugin, a DOM project or a browser tier, cire packages that Stryker tests through its Vitest runner, and those whose tests fail under `bun test`: `@shared/infra`, and the packages that use `@effect/vitest` (`@osn/api`, `@osn/client`, `@pulse/api`, `@zap/api`, `@shared/crypto`, `@shared/email`) |

- **Plain `bun test` runs every file in one process**, with one `process.env` and one `globalThis`. `--isolate` gives each file fresh ones, as Vitest does by default, and `--parallel` does the same over several processes. A package that moves off Vitest takes one of the two.
- **Try a move with `CI=true`.** `bun test` refuses `.only` there, and a suite that passes without it can fail to load.
- **`bun test` passes a file, or a `describe`, that holds no test; Vitest fails it.** The lint rule `house/no-empty-suite` ([[house-lint-rules]]) reports both. It reads the source, so it cannot see tests built from a list that turns out empty: keep a plain `it` beside those.
- **`bun test` runs in UTC unless `TZ` is set**, where Vitest takes the machine's zone. UTC hides a zone bug, so a package whose source reads the local date sets `TZ` in its script.
- **Types.** A package on `bun test` drops `vitest` and lists `"bun-types/vitest"` beside `"bun-types"` in the `types` of the tsconfig that covers its tests, which declares only what Bun implements.
- **A package whose tests need the Solid plugin stays on Vitest.** `@tools/metrics` tests plain functions only; its first component test needs a Vitest config again.

### Test environments

This section is about the packages on Vitest. A test file's name sets its Vitest environment. No file carries a
`@vitest-environment` pragma: `landmines-style/no-comments` reports it
([[code-comments]]).

| Name | Environment | Project |
|---|---|---|
| `*.test.ts(x)` | the package's default: a DOM in a Solid package, usually `node` elsewhere | `unit` |
| `*.dom.test.ts(x)` | `happy-dom` | `unit-dom` |
| `*.jsdom.test.ts(x)` | `jsdom` | `unit-jsdom` |
| `*.node.test.ts(x)` | `node`, in a package whose default is a DOM | `unit-node` |
| `*.ssr.test.ts(x)` | `node`, with Solid's server build (`cire/invites` only) | `ssr` |
| `*.hydrate.test.ts(x)` | `jsdom`, over HTML the server compile rendered (`cire/invites` only) | `unit-hydrate` |
| `*.browser.test.ts(x)` | real Chromium | `browser` |

Each package's `vitest.config.ts` declares the projects its files need. The one
that takes plain `*.test.*` files excludes the suffixes the others include, so a
file lands in exactly one.
Package scripts that filter projects use `--project 'unit*'`, so a new `unit-…`
project runs without a script change. Check where a file lands with
`bunx --bun vitest list --json`.

A Solid package's default is a DOM because `@solidjs/vite-plugin` compiles a
project whose environment is `node` for the server, where an effect runs once
and never again: a reactive test there passes on code that never updates. Its
plain `*.test.*` files run on happy-dom (jsdom in `cire/invites`' `unit`
project and the Musubi and Pulse landings), and a file that needs Node (one
that reads files through `import.meta.url`, or a server test whose `Request`
must keep its headers) takes the `*.node.test.*` name. Most of these configs
say so in a `// WARNING:` line above the default `environment`. Only
`cire/invites`' `ssr` project (`*.ssr.test.tsx`) runs Solid's server build on
purpose, and `cire/waves`' `unit` project, which loads no Solid plugin, stays on
`node`. [[#Solid component tests]] has the rest.

**A test that hydrates server HTML is named `*.hydrate.test.tsx`**
(`cire/invites` only). Use it for what an island does as it starts on the HTML
the Worker sent, where Solid keeps the server's text and attributes rather than
writing its own; no other project joins the two halves. The `unit-hydrate`
project compiles for the DOM with `hydratable: true`. Its global setup,
[`server-islands.ts`](../../cire/invites/tests/test-support/server-islands.ts),
renders each island first, in the Vitest process, with the server compile and
Astro's own renderer, and provides the HTML, render id and props. The test puts
them in an `<astro-island>` and starts it with Astro's own
`@astrojs/solid-js/client.js`.
[`InviteHeader.hydrate.test.tsx`](../../cire/invites/tests/frames/InviteHeader.hydrate.test.tsx)
is the worked example. Four rules:

- Give the server render only what the Worker knows. A store forced on in both
  halves makes them agree, and the test then passes with the mount gate gone.
- Find the nodes before the start, and assert on those same nodes after it. An
  island drawn afresh leaves them detached and unchanged, so the test fails.
- Run the provided head script before the first start: without it `hydrate()`
  throws. Start islands through Astro's client, not `hydrate()` directly: once
  one pass has ended, `_$HY.done` is true and a bare `hydrate()` draws the next
  island afresh, which hides every fault this tier looks for.
- Assert attributes and text here. Hydration needs no CSS or
  layout, so jsdom is enough; a claim about paint belongs in `browser`.

`--project 'unit*'` selects it, so `bun run --cwd cire/invites test` and CI's
"Unit tests (@cire/invites)" job run it.

### Tests that read files outside their package

turbo caches a package's `test` on the package's own files. A test that also reads files elsewhere in the repository — another package's source, a workflow, `bun.lock` — needs those files as inputs, or it serves a stale green. In a Vitest package, put such tests in a project of their own and run it as the root `test:repo` task: the package's `turbo.json` names the outside files as `test:repo` inputs and makes `test` depend on `test:repo`, so `bun run test` runs both. turbo folds a dependency's hash into the task that depends on it, so a change to an outside file reruns the package's whole `test` too, not only `test:repo`. A package that runs `bun test` leaves them out of `test` with `--path-ignore-patterns` and runs them by path in `test:repo`. A package with no `test:repo` script runs nothing for it. Examples: `@shared/infra` ([[infrastructure-as-code#Testing]]) and `@cire/landing` ([[cire-landing#Tests]]). A test that reads a file its own package holds, such as the deletion model's agreement tests reading their package's `laws/` ([[account-deletion-laws]]), needs none of this. A test whose result depends on the installed dependency tree alone, not on other packages' files, takes a task of its own whose inputs are the lockfile and the root manifest, so it does not rerun on every source edit `test:repo` sees: `@shared/infra`'s `test:alchemy`, which runs the Alchemy CLI.

## Service Test Pattern

Service tests use `it.effect` from `@effect/vitest` with an isolated DB per test via `Effect.provide(createTestLayer())`.

```typescript
// Service tests: it.effect from @effect/vitest, isolated DB per test
import { it, expect } from "@effect/vitest";
import { Effect } from "effect";
import { createTestLayer } from "../helpers/db";

it.effect("creates event with evt_ prefix", () =>
  Effect.gen(function* () {
    const event = yield* createEvent({ title: "Test", startTime: "2030-06-01T10:00:00.000Z" });
    expect(event.id).toMatch(/^evt_/);
  }).pipe(Effect.provide(createTestLayer()))
);
```

### Error Assertion Pattern

Use `Effect.flip` to promote errors to the success channel for assertion:

```typescript
// Error assertions: use Effect.flip to promote errors to success channel
it.effect("fails with EventNotFound", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(getEvent("nonexistent"));
    expect(error._tag).toBe("EventNotFound");
  }).pipe(Effect.provide(createTestLayer()))
);
```

### Reading the error out of an `Exit` (Effect v4)

`Effect.flip` is the first choice because it needs no unwrapping. When a test
holds an `Exit` instead — from `runPromiseExit`, or a helper that returns one —
read the error with `Cause.findErrorOption`. v4's `Cause` is a flat list of
reasons, so there is no `Fail` node to match on and the v3 form does not
type-check:

```typescript
// v3: exit.cause._tag === "Fail" && exit.cause.error instanceof VendorNotInWedding
expect(
  Option.getOrUndefined(Cause.findErrorOption(exit.cause)) instanceof VendorNotInWedding,
).toBe(true);
```

`findErrorOption` returns `None` for a **defect**, so this refuses one exactly
as the `_tag === "Fail"` check did — a test that should be catching a typed
failure does not quietly start passing on a crash.

Three more v4 facts that decide whether an assertion is real:

- **`Effect.runPromise` rejects with `Cause.squash(cause)`**, which for a typed
  failure is the error instance itself. v3 wrapped it in a `FiberFailure` whose
  prototype was not the error class, so tests written then may assert
  `instanceof` is `false`. Under v4 it is `true`.
- **`Either` is `Result`**, and its tags are `"Success"`/`"Failure"`, not
  `"Right"`/`"Left"`. `expect(x._tag).toBe("Right")` compiles fine against
  `toBe`'s `any` and simply never matches, so it fails as a puzzling assertion
  rather than a type error.
- **`@effect/vitest`'s `assertFailure` changed meaning**: in v3 it asserted on
  an `Exit`, in v4 it asserts a `Result.Failure`, and the v3 behaviour moved to
  `assertExitFailure`. This repo uses neither, so nothing here is exposed — but
  a helper added from a v3 example would be asserting something else.

## Route Test Pattern

Route tests use plain vitest with a fresh app per test via `beforeEach`:

```typescript
// Route tests: plain vitest, fresh app per test via beforeEach
import { describe, it, expect, beforeEach } from "vitest";
import { createEventsRoutes } from "../../src/routes/events";

describe("events routes", () => {
  let app: ReturnType<typeof createEventsRoutes>;
  beforeEach(() => { app = createEventsRoutes(createTestLayer()); });

  it("GET /events -> 200", async () => {
    const res = await app.handle(new Request("http://localhost/events"));
    expect(res.status).toBe(200);
  });
});
```

## Model tests

A model test drives real code through thousands of seeded sequences of actions and checks named invariants after every step. It is for a state machine whose bugs need two requests to overlap or the clock to land on an edge, which no E2E flow can steer into. The tool is [tear](https://github.com/anomalyco/tear) (`@anomaly/tear`, pinned exactly). A failure shrinks to the fewest steps that still fail and prints a replay token that reproduces it.

The one model test is `osn/api/tests/tear/refresh-rotation.tear.ts`, over refresh-token rotation ([[sessions#Refresh-token rotation chain (C2)]]):

```bash
bun run --cwd osn/api test:tear                       # 200 trials, statement order chosen by tear
bunx --bun --no-install tear test tests/tear/refresh-rotation.tear.ts --bug-name keep-lost-row   # from osn/api
bunx --bun --no-install tear test tests/tear/refresh-rotation.tear.ts --replay <token> --twice   # reproduce
```

The rules a model test follows here:

- **Files** live under `tests/tear/` and end `.tear.ts`, so Vitest, which reads only `*.test.ts`, never runs them. `tsconfig.json` still type-checks them.
- **Name every assertion.** The name is the failure's identity; tear shrinks and groups by it.
- **Every invariant has a planted bug that turns it red**, applied by the test's own host (for rotation, the database wrapper in `tests/tear/gated-db.ts`), never by a switch in `src/`. A `--bug-name` run must fail on that invariant before the invariant counts. An invariant with no bug that breaks it is removed.
- **Statement order is tear's choice.** On bun:sqlite each request's statements otherwise finish in one go and never interleave. The wrapper makes each statement wait at a `DbGates` gate named `<slot>:<kind>`, the host's `round` gives each action of a round its slot (`s0`, `s1`), and signatures go through the same gates. SQL the wrapper does not recognise is recorded and fails the `known-sql` check, so a changed query fails the run even where the code under test swallows the error.
- **Sign with Ed25519 in a model test.** Under its virtual clock on Bun, tear refuses ECDSA signing and EC key generation, which it cannot seed. `signJwt` and `verifyJwt` take their algorithm from the key, so the test's Ed25519 key signs `EdDSA` while production keys, P-256 only, sign `ES256`.
- **Run tear with `bunx --bun --no-install`.** Without `--no-install`, a checkout whose install is missing makes `bunx` fetch the unrelated npm package named `tear`.
- **Replies are labels**, never tokens or other secrets: tear prints replies and the last 64 KiB of host output in every failure.
- **A race a model test finds in auth code is a security finding**: it goes to the private tracker, and its output stays out of public CI logs.

The rotation test runs the bun:sqlite path. Production's D1 path sends the same statements as one atomic batch, which this test does not cover.

## Rules

- **All tests use in-memory SQLite** -- no file DB, no migrations needed. Each test gets a fresh database via `createTestLayer()`.

- **Service tests: `it.effect` + `Effect.provide(createTestLayer())` per test.** Every test gets full isolation. Never share state between tests.

- **Route tests: `createXxxRoutes(createTestLayer())` in `beforeEach`.** Full isolation per test. The route factory accepts an optional `dbLayer` param for injection; the default is `DbLive`.

- **A cire route test that calls a rate-limited route passes its own limiter to `createApp`.** The limiters `createApp` defaults to (`defaultExportLimiter`, `defaultGiftExportLimiter` and their siblings in `cire/api/src/app.ts`) are module-level, so every test file in one `bun test` process spends the same per-user buckets. A file that downloads `seating.csv` a few times once pushed `tests/routes/organiser-changes.test.ts` past the export limit, 429 instead of 200, only in the full run. Build the app with `createApp(db, { exportLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }) })`, and a `giftExportLimiter` as well for a file that downloads `gifts.csv`, as `tests/routes/organiser-weddings.test.ts` does; a test of the limit itself passes a small one. The limits on the change routes are made per app, so a suite passes its own only where one app makes more than ten changes: `roomyChangeLimiters()` in `cire/api/tests/test-helpers/change-routes.ts`.

- **OSN auth routes use `createAuthRoutes(authConfig, dbLayer?)`.** The `authConfig` parameter is required (no global default). `dbLayer` defaults to `DbLive`.

- **Use `bunx --no-install --bun vitest`** (not plain `vitest`) when you call Vitest yourself, in a package that lists `vitest` -- the flag is required for `bun:sqlite` module access. A package's own `test` and `test:run` scripts already carry the flags its tests need: most of those that run Vitest say `bunx --bun vitest`, and the few whose tests never load `bun:sqlite` call plain `vitest`.

- **Use future dates for test events.** For example, `2030-06-01T10:00:00.000Z`. The default `listEvents` implementation filters out past events, so tests with past dates will produce confusing empty results. A fixed date a few days or weeks ahead expires, and a view that shows only a window ahead of today (cire's overview agenda: today to 90 days on) has no date that stays inside it. There, pin the clock: `vi.useFakeTimers({ toFake: ["Date", "Temporal"] })` and `vi.setSystemTime(...)` in `beforeEach`, `vi.useRealTimers()` in `afterEach`, at a moment derived from the fixture's own dates so the two cannot drift (`NOW` in `cire/host/tests/components/skeletons.browser.test.tsx`). A case that reads the time of day (a greeting, a date that turns over at midnight) fails on any run that crosses the boundary; pin the clock there too.

- **Never hand-write a DDL mirror.** Test databases are built from the live Drizzle schema via `applySchema()` (`@osn/db/testing`, `@pulse/db/testing`, `@zap/db/testing`) — never a `CREATE TABLE` string in a helper or a test file. A hand-written mirror makes constraint tests tautological: they assert the `UNIQUE` the author typed a few lines above, not the one the schema declares, so dropping `.unique()` from `src/schema` leaves them green. Triggers, which Drizzle cannot declare, are the one exception. See [[#Schema-derived test databases]].

- **A test must fail for the reason it is named.** Before landing a test that asserts a side effect (a row written, a notice sent), break the code path and confirm the test goes red. `expect(true).toBe(true)` after an action asserts nothing. Ways that check is passed by a test which still cannot fail — a timestamp tie, a `waitFor`ed absence, a red-proof that ate its own fix, a route the app never mounted, a hand-written input where the driver's output belongs, and a helper that supplies the thing under test — are in [[#Assertions that cannot fail]].

- **Wait on the event, never on a fixed sleep.** A test that sleeps 10 ms for a forked fiber fails whenever a loaded CI runner takes longer. Have the forked effect resolve a `Promise.withResolvers()` promise and await that; if the work never runs, the test fails on Vitest's timeout ("is a no-op reference outside a request" in `osn/api/tests/lib/background.test.ts`). Polling a spy, `vi.waitFor(() => expect(spy).toHaveBeenCalled())`, races its deadline the same way: have the spy's implementation resolve the promise, await it, then assert the call count once (`nextCall` in `osn/auth-ui/tests/RecoveryLoginForm.dom.test.tsx`). Under fake timers `vi.waitFor` also moved the clock 50 ms before each look, so a test that relied on that time advances it itself. `landmines-testing/no-fixed-sleep` and `no-unsignaled-poll` report the inline forms of both. A sleep behind a helper, testing-library's `waitFor` on a spy, and any file that uses fake timers get past them, and the rule holds there all the same ([[house-lint-rules#Landmines]]).

- **A wait whose length is the input under test is not a sleep.** When the code's answer turns on how much time passed, wait that long, past the threshold by a stated margin, and name the helper for the threshold: `holdPastUiSdkPressHold` in `cire/host/tests/components/SeatingView.browser.test.tsx` holds a press 250 ms because UI SDK reads a press shorter than 200 ms as a click (`menu-api.js`). Everything else in the test still waits on its event. A moment the code only reads as a value is not such a length: give the code the moment. `cire/db/tests/migration-flow.test.ts` passes `scripts/db-generate.ts` a `--now <YYYY-MM-DDTHH:MM:SSZ>`, so two migrations never wait a second for different stamps.

- **Freeze the clock before the first read when asserting whole seconds.** Code that stamps a deadline in unix seconds, followed by a test that reads the real clock again to move time forward, gives a different answer whenever a second boundary falls between the two reads. Call `vi.useFakeTimers({ toFake: ["Date", "Temporal"] })` and `vi.setSystemTime(base)` before the code under test first reads the clock, then move by whole seconds ("a rotation late in the window" in `osn/api/tests/services/recovery-session.test.ts`). Fake only `Date` and `Temporal`: faking every timer stalls Effect's scheduler. To move the clock without fake timers, as a spy on `Date.now` did, call `vi.setSystemTime` alone; it moves `Date` and `Temporal` together and `vi.useRealTimers` restores both ([[dates-and-times#Fake timers]]).

- **Fake only the timers the code waits on.** Effect's sleeps wait on `setTimeout`, so to skip a retry pause fake `setTimeout` and `clearTimeout` and leave `setImmediate` real: Effect's scheduler yields on it, and faking it stops every fiber (`fakeSleeps` in `osn/client/tests/helpers/fake-sleeps.ts`). `TestClock` cannot reach such a sleep when the code starts its own `Effect.runPromise`, which runs on its own default clock. A list that fakes `setInterval` fakes `clearInterval` with it: testing-library's `waitFor` polls on `setInterval`, a real `clearInterval` cannot clear a fake interval, and the poll outlives the wait.

- **Move a `TestClock` only once the sleep has started.** `TestClock.adjust` wakes only the sleeps already waiting. A sleep that starts after a promise settles has not started when the test adjusts at once, and then never wakes. Wait, by macrotask turns rather than by time, until the fiber has started the sleep, then adjust (`onTestClock` in `shared/realtime/tests/server/publish.test.ts`).

- **Every Solid Vitest config names `shared/test-config/no-jest-dom.ts` in `setupFiles`.** `@solidjs/vite-plugin` prepends `@testing-library/jest-dom/vitest` to `setupFiles` whenever it can resolve `@testing-library/jest-dom` from the package, and only three things stop it: one of your own `setupFiles` paths matching the regex `/jest-dom/` (`getJestDomExport` in the plugin's `dist/esm/index.mjs`), a browser-mode project, whose assertions carry the matchers already, or a project whose `environment` is `node`, which it compiles for the server. That file is a marker whose whole job is to match the regex. It exports nothing and must stay that way; a package that wants real shared setup adds a second entry of its own. All 19 configs that import the plugin carry it, and `bun run check:jest-dom-markers` (the `Scripts` CI job) fails the build if one loses it. The guard is per **file**, not per project: a DOM project that leaves `setupFiles` out of a config that names the marker elsewhere still takes the injection.

- **A Vitest config that names `exclude` spreads `configDefaults.exclude` into it.** Naming `exclude` replaces Vitest's default list rather than adding to it (`osn/api/vitest.config.ts`). A Solid package's config also keeps `@solidjs/vite-plugin` on its DOM projects: there the plugin compiles Solid for the browser and inlines `solid-js` and `@solidjs/web`, so their browser builds load, where effects run; the server build never runs them again (`shared/realtime/vitest.config.ts`, [[#Test environments]]).

- **When tests need a wider type surface than the shipped source, give them `tests/tsconfig.json`.** It extends `../tsconfig.json`, widens what the tests need (`bun-types`, a later `lib`), and the package's `typecheck` script runs it, with `bun check`, after the main config. The package's own `tsconfig.json` then covers only shipped source, so the compiler rejects what the runtime lacks. Name it `tests/tsconfig.json`, not `tsconfig.test.json` beside the main one: the editor looks for a file named `tsconfig.json` in the nearest ancestor directory, so a sibling config leaves test files on the repo-root `tsconfig.json`, which has no JSX or DOM settings. `cire/api`, `cire/invites`, `cire/dietary`, `cire/theme`, `shared/color`, `shared/db-utils`, `shared/design-tokens` and `shared/ui` use it — [[cire-development#Type-check configs]].

- **Import the matchers where you assert with them, and declare the dependency only there.** A test that uses `toHaveAttribute` or `toBeInTheDocument` writes `import "@testing-library/jest-dom/vitest";` at the top of the file, and its package lists `@testing-library/jest-dom` in `devDependencies`. Five packages do — `cire/host`, `cire/ui`, `cire/vendor`, `pulse/web` and `shared/ui`. Bun's install layout is not hoisted, so an undeclared dependency is unresolvable rather than quietly satisfied: the failure is a red `Cannot find module`, not a green suite. `tsconfig.json` already has the test files in `include`, so the matcher types resolve across a package from any one import. `@vitest/browser` declares some of the same matchers with narrower types (its `toHaveTextContent` takes no regular expression), and the declaration TypeScript reads first wins, so a new file can change the order and break the type check. `cire/host` and `cire/vendor` each name a [`tests/test-support/jest-dom.d.ts`](../../cire/host/tests/test-support/jest-dom.d.ts) in their `tsconfig.json`'s `files`, which TypeScript reads before anything in `include`. `cire/ui`, `pulse/web` and `shared/ui` run both tiers too, and need no such file while none of their tests passes `toHaveTextContent` a regular expression. Compiler `types` load after both and do not settle the order.

- **In a browser test, match part of a text with `toMatchTextContent`.** Unless the file imports jest-dom, its `toHaveTextContent` is `@vitest/browser`'s, which compares the whole string exactly, whatever the types say. So `.not.toHaveTextContent(/x/)` type-checks in `cire/host` and `cire/vendor` and always passes, even with `x` on the page, and `.not.toHaveTextContent("x")` passes unless `x` is the whole text. Write `.not.toMatchTextContent(/x/)`, which takes a string or a regular expression and fails when the text is there.

- **A file that renders calls `afterEach(cleanup)`.** No Vitest config here turns on `globals`, and `@tools/solid-testing` registers its own cleanup only when `afterEach` is a global. Without the call, each test's render stays mounted into the next: its effects and timers keep running, and `screen` queries find it. The queries `render()` returns are bound to that render's container, so a file that uses only those passes without the call and still leaks. A file in `@shared/ui`'s browser tier leaves it out: the setup file its config names calls it after every test ([[browser-tests#Putting the page back]]).

- **Check the Bun version before you believe a failure that names no code you touched.** CI installs the Bun that `.bun-version` pins, so a different local Bun can fail a test on its own wording or behaviour while CI stays green. Compare `bun --version` with `.bun-version` first; a `SessionStart` hook runs [check-bun-version.sh](../../scripts/check-bun-version.sh), which warns at the start of every session when they differ. To rerun under the pin without changing the installed Bun, put that version's binary first on `PATH`. Most CLI tests under `scripts/tests/` start their child `bun` by name, so a binary run by its path alone leaves those children on the installed one; the few that start `process.execPath` follow whichever Bun runs the suite.

## Solid component tests

Every Solid package that tests a component renders it with `@tools/solid-testing`
([`tools/solid-testing/src/index.ts`](../../tools/solid-testing/src/index.ts)),
the repository's own helper over `@testing-library/dom`, declared as a
`workspace:*` dev dependency. It is written for Solid 2, which applies a write
on the next flush rather than at once.

| Import | From | Does |
|---|---|---|
| `render(() => <View />, options?)` | `@tools/solid-testing` | mounts the component, calls `flush()`, and returns the queries bound to its container, with `container`, `baseElement`, `asFragment` and `unmount` |
| `fireEvent`, `fireEvent.click(…)` and the other methods | `@tools/solid-testing` | fires the event and calls `flush()`, so what the handler wrote is on the page when the next line looks |
| `cleanup()` | `@tools/solid-testing` | disposes every tree `render` drew and takes out the containers it made |
| `screen`, `waitFor`, `within`, `isInaccessible` | `@tools/solid-testing` | `@testing-library/dom`'s, unchanged |
| `renderAt(path, routes, { root })` | `@tools/solid-testing/router` | mounts route definitions at `path` in an in-memory router (`memoryHistory`) and returns its `history` as well |

`renderAt` sits on its own entry so a package without `@solidjs/router` can
import the main one. The routed page tests in `@musubi/social` and
`@pulse/web` mount through it.

- **A write the test makes itself shows after `flush()`.** A test that sets a
  signal or a store, or awaits a promise whose handler writes, calls `flush()`
  from `solid-js` before it reads the page. An event fired through
  `fireEvent` needs no call; one dispatched by hand (`el.dispatchEvent`) does.
  A `waitFor` gets there too, a poll later, but a `flush()` says what the test
  waits for.
- **happy-dom misreads an unquoted attribute.** The compiler leaves the
  quotes off a template attribute where HTML allows it, and happy-dom parses
  `<a href=/>` as `href=""`. A package whose tests read a link's `href`
  passes the plugin `omitQuotes: false` in its happy-dom projects, as
  `musubi/social/vitest.config.ts` does.
- **A file that renders calls `afterEach(cleanup)`** ([[#Rules]]).
- **happy-dom writes no text for a falsy `textContent`**, so Solid 2's lone
  `0` child would draw nothing. The helper patches the setter under happy-dom
  to write `String(value)`; a test that mounts without it sees an empty
  element where the browser shows `0`.

## Assertions that cannot fail

[[#Rules]] says a test must fail for the reason it is named. This is the
catalogue of how that goes wrong here. Every entry below was found by
deliberately breaking the code and watching the test stay green — never by
reading it. One epic produced four such tests and four destroyed fixes from
these three causes alone.

### Tautological tests

A tautological test passes whatever the code under test does, because it checks the test against itself. Do not write one; `review-tests` reports each as an untested export. The shapes:

- asserting what a mock or fixture was just told to return, with none of our code in between;
- computing the expected value by calling the function under test, or copying its formula;
- asserting a hand-written mirror — a `CREATE TABLE` string, a list typed out beside the constant it claims to check (see [[#Rules]] on DDL mirrors);
- an assertion that cannot be false: `expect(true)`, `toBeDefined()` on a value just built, a snapshot of a mock;
- asserting only that a mock was called, not what the call did.

The check is the same as for the entries below: break the line the test names, and it must go red. For cire code, [[#Mutation testing]] does the breaking for you.

### `created_at` is unix seconds, so rows written together tie

Four separate false greens in one epic, all the same shape.

A helper picked "the newest row" by sorting `created_at`. Two credentials
enrolled in the same second tied, so the test read the *parent's* value and
asserted it against the child — and an implementation that did the wrong thing
passed the one test written to catch it. Elsewhere every fixture was backdated,
so `<` and `<=` agreed on every row and a boundary went untested until a
same-second case was added.

Two rules follow:

- **Order by something exact.** Where a decision comes down to which row is
  newer, break the tie on an id the code already returns, not on the timestamp.
  A test that seeds two rows and expects a particular one to win must make the
  ordering explicit rather than hope the clock separates them.
- **Read the clock once, not once per seed.** A tie test that reads the clock
  twice is hoping both reads land in the same second. Build the value once and
  hand it to both seeds.

And where a comparison could flip — `<` against `<=` — seed the exact-equal
case. That is the only row on which the two operators disagree.

### `waitFor` calls its callback synchronously on the first attempt

`@testing-library/dom` runs the callback once, immediately, before yielding. So
this passes before anything has rendered:

```ts
// Green whether or not the guard exists.
await waitFor(() => expect(screen.queryByRole("button", { name: X })).toBeNull());
```

`toBeNull()` is already true on an empty document, `waitFor` resolves on the
spot, and a resource that would have rendered the button never gets a tick to
settle. Wrapping a racy absence check in `waitFor` is the same bug with more
ceremony — two such assertions were confirmed green 5/5 and 3/3 runs against a
deliberately reintroduced bug.

**Mount the case under test beside one that does render the thing**, wait for
that sibling to paint, then assert the absence. The wait then turns on a
condition that starts out false, so it has to observe a real render:

```ts
// The admitting twin is what makes the wait mean something.
renderAdmitting();
renderRefusing();
await vi.waitFor(() => expect(screen.getByRole("button", { name: X })).toBeVisible());
expect(screen.queryAllByRole("button", { name: X })).toHaveLength(1);
```

Under faked timers use `vi.waitFor`, not testing-library's — the latter schedules
against the `setTimeout` the fake clock has replaced.

### The seed and the failure result are the same value

A value that starts at its fallback, and whose failure path leaves it there,
cannot be tested by reading it. `createInviteRetry`
(`cire/invites/src/components/invite-retry.ts`) starts at `fallback()` and
writes nothing on a non-OK response, a thrown fetch or an unparseable body, which
is the point of it — a failed retry keeps what is painted. So this is green
whether the failure paths exist, rebuild the fallback instead, or map the
response anyway:

```ts
// The value already equals the fallback before the fetch settles.
expect(data()).toEqual(fallback);
```

Four things together make it able to fail, and all four are needed:

- **Wait for the handler to finish.** Stub the response so its body settles in
  microtasks (a plain object with `ok` and a `json` that returns a resolved
  promise), then wait one macrotask. Without the wait the read happens before
  the fetch has resolved.
- **Pair it with a success twin** that uses the same wait and asserts the value
  *changed*. That is what proves the wait is long enough to see a write at all.
- **Compare identity against one sentinel** (`toBe`, on a module-level object),
  not shape. `toEqual` cannot tell the painted value from a lookalike a failure
  path rebuilt.
- **Assert the mapper was not called.** A spy on `select` asserted
  `not.toHaveBeenCalled()` is the only thing separating a non-OK response from a
  successful one whose mapping happened to return the same value.

A sentinel cannot catch a failure path that calls `fallback()` again, because
the sentinel fallback returns itself. A call site's fallback builds a fresh
object on every call, so give one test a fallback that does the same and count
the runs of an effect that reads the value: a second run means a failed retry
handed every consumer a new object for the same data.

The same shape appears one layer up, in a component seeded from a prop: a test
whose stubbed response is `JSON.stringify(initial)` — the object it passed in —
asserts nothing about whether the component reads the response at all. Give the
response a **different** value and assert the new one wins and the old is gone.
Three of five planned tests and both design packs' headers were caught by this
in one branch.

### An out-of-type fixture that fails the comparison anyway

Feeding garbage to a clamp only tests the clamp if the garbage would otherwise
be visible. `titleBackdropOf` (`cire/invites/src/components/hero-display.ts`) drops a non-number to a default,
and the panel it feeds in the invite headers renders only when the value is `> 0`:

```ts
// Green with the clamp, and green with the clamp deleted: "abc" > 0 is false,
// so nothing renders either way.
heroDisplay: { titleBackdrop: { opacity: "abc", blur: 0 } }
```

A **numeric string** is the fixture that can fail — `"60"` renders a 60% panel
if the guard is removed and nothing while it stands. The rule generalises: an
invalid fixture has to be one the broken code would treat as valid, or the test
passes for the wrong reason. Where the value under test is only observable
alongside another (here, a blur that is emitted only when the opacity is
non-zero), the other one has to be valid too.

### Commit before you red-proof

Breaking a guard to watch a test go red is the only way to know the test works.
Restoring with `git checkout -- <path>` while the work is **uncommitted**
restores `origin/main`, not the work — silently deleting the fix being proved.

Four people hit this in one epic. One noticed only because a test count changed;
another only because an unrelated test failed. Nothing announces it.

Commit first, then break, then `git checkout --` restores the commit. If the
change genuinely cannot be committed yet, copy the file aside and restore from
the copy. A read-only reviewer should mutate a copy of the whole worktree
instead — `cp -Rc` is a cheap clone on APFS — which also means an interrupted
review costs nothing.

### `document.activeElement` is `<body>` when nothing has focus

A test that a focus move landed asserted
`document.activeElement?.contains(notice)`. With the move deleted, focus stayed
on `<body>`, which contains the whole page, so the test stayed green. Assert the
element itself — `expect(document.activeElement).toBe(target)` — or at least
that it is not `document.body` before any `contains` check.
`cire/host/tests/components/HostsPanel.dom.test.tsx` ("moves focus to the offer…")
shows the form.

In jsdom 31, as in Chrome, a focused control that becomes `disabled` or hidden
keeps focus until the next frame, and only then does `<body>` have it. A test
that reads `document.activeElement` straight after the change reads the old
control, so wait for the place focus should end at.

*Measured 2026-12-25 — jsdom 31.0.1 in `cire/invites`' `unit` project: a focused
button set `disabled` or `display: none` was still `document.activeElement` after
a microtask and a 0ms timer, and `<body>` was after 40ms; a removed button gave
way to `<body>` at once.*

### A route the app never mounted

A test POSTed to a webhook path on an app that did not mount it, and asserted the response was not 403. An Elysia `onBeforeHandle` hook never runs for a path the router does not match, so an unmatched POST returns 404 with or without the exemption under test. The assertion passed on the 404.
*Instead:* mount a stub route at the real path on a bare origin guard, as `cire/api/tests/lib/origin-guard.test.ts` does, so the hook is reached.

### Hand-written input where the driver's output should be

A test passed a literal error string containing an index name to the classifier that reads it. SQLite names the columns in a unique-violation message, never the index, so the production path could never reach the matching branch, and the test was green either way.
*Instead:* drive a real insert against the real index, and assert the message does **not** contain the index name, so the classifier cannot match on it.

### A test helper that supplies the thing under test

`appRequest` in `cire/api/tests/test-helpers.ts` adds an `Origin` header to every request. Any origin-guard test written through it passes whether or not the guard works.
*Instead:* build the request by hand for any test of a header the helper injects.

### Two timers on the same beat

`osn/auth-ui/src/TurnstileWidget.tsx` looks for the challenge script every 50 ms and gives up at a 15 s deadline, which clears the waiting look. Started together, a look and the deadline both fall due at 15,000 ms, so the look runs in the same advance and finds the load already failed: with the `clearTimeout(timer)` deleted, `vi.getTimerCount()` is still 0.
*Instead:* start the loop off the deadline's beat, so a look is still waiting when the deadline fires, then assert no timer is left. "stops looking for the challenge once the load deadline passes, and leaves no timer running" in `osn/auth-ui/tests/TurnstileWidget.dom.test.tsx` fires the script's `load` 25 ms in.

### A fake that ignores its target

A fake `ResizeObserver` whose `fire()` calls every live observer, whatever each was asked to observe, stays green when the code's `observe(el)` call is deleted: the callback runs either way.
*Instead:* record the elements `observe()` receives, and fire only the observers watching the element the test resizes.

### `toEqual` skips an `undefined` array item

`expect(entries.map((e) => e.tier)).toEqual(["gold"])` passed with a junk string in `entries`: the junk mapped to `undefined`, and `toEqual`, in bun as in Jest, treats an `undefined` array item as absent. The catalogue test in `cire/api/tests/services/upgrade-shop.test.ts` let a mutant that returned `["Stryker was here"]` survive this way.
*Instead:* compare a mapped array with `toStrictEqual`, which counts every item.

Each of these was caught the same way: revert the fix and watch the test go red. Two cautions. A revert made by text substitution must be confirmed applied before the result is trusted: `bun fmt` reflows code, so a multi-line pattern captured before formatting can fail to match, and the "mutation" never happens while the test stays green. And restore the fix before committing.

## Mutation testing

Every check in [[#Assertions that cannot fail]] comes down to one question: if
the line this test names were broken, would the test go red? [Stryker](https://stryker-mutator.io/)
answers it mechanically. It makes one small change to the source at a time —
`<` to `<=`, a condition to `true`, a string to `""`, a block emptied — runs the
tests that cover that line, and reports the change as **killed** (a test went
red) or **survived** (every test stayed green). A survivor is a behaviour no
assertion pins, found without anyone having to spot it.

Every `cire/*` package with tests has a `stryker/` directory holding its
Stryker config (`stryker/config.mjs`) and a
`test:mutation` script. Other products do not have it yet.

Outside cire, break the changed lines by hand: a scratch script swaps one line at a time for a broken form, runs the test file that covers it, and restores the file, checking its hash after the last swap. Confirm each swap matched, as [[#Assertions that cannot fail]] warns. It pays even after a failure-modes-first list. For the alchemy D1 import patch (`shared/infra/tests/d1-import.test.ts`), 19 cases, each seen red before the code, still let 8 of 11 hand mutants survive. The list named behaviours, and the survivors were mostly fields copied from one shape into another (`error: init.error` set to `undefined`), plus an error branch whose test reply, carrying no bookmark, also failed the next branch down with the same text.

*Measured 2026-10-26 — 11 one-line mutants of the patched `src/Cloudflare/D1/ImportDatabase.ts` in `alchemy@2.0.0-beta.83` (now `src/D1/ImportDatabase.ts` in `@alchemy.run/cloudflare`), each run with `bunx --bun vitest run --project package tests/d1-import.test.ts -t "src copy"` in `shared/infra`*

### When to run it

When you write or change tests for cire source, run it on the lines you
changed, before calling the tests done. `--changed` mutates only the lines the
branch adds or changes under the package's `src/` — committed or not, plus any
untracked source file whole — so no time goes on mutants nobody will read. A
whole file is several hundred mutants (one `@cire/host` file is about ten
minutes); a whole package is hours and is for a baseline, not a branch.

```bash
# The lines this branch changed, against origin/main (on a stacked branch: --base <parent>)
bun run --cwd cire/host test:mutation --changed

# A file, several files, or a line range
bun run --cwd cire/host test:mutation --mutate src/lib/guest-event-draft.ts
bun run --cwd cire/vendor test:mutation --mutate 'src/lib/enquiry-inbox.ts,src/lib/preferences.ts:15-18'

# @cire/api: also name the tests that cover the code — it will not start without them
STRYKER_TESTS=tests/lib/money.test.ts bun run --cwd cire/api test:mutation --changed
```

`test:mutation --help` lists the flags: `--changed`, `--base`, `--mutate`,
`--incremental`, `--dry-run` and `--concurrency`. Any other Stryker option goes
after `--` (`test:mutation --changed -- --logLevel debug`).

After adding a test, `--incremental` re-tests only the mutants whose code or
covering tests changed. Use it in the vitest packages only: the command-runner
packages report no coverage, so Stryker would keep every earlier survivor.

**A run waits for its turn in [[agent-tooling#The heavy test queue]]**, then
starts four test runners at a low CPU priority, each mutant with 30 seconds on
top of its expected time. `@cire/infra` gets 60 seconds, and `@cire/api` three
runners and 60 seconds: each mutant runs every `STRYKER_TESTS` file, and nine
at once starve each other past Stryker's default timeout. A timed-out mutant
counts as killed, so such a run reports a high score that proves nothing: one
seating run at nine reported 368 of 461 mutants timed out and 92.6%, and the
same run at three with a 60-second timeout had no timeouts, 123 survivors and
73.3%. Read the `# timeout` column before the score, and raise `--concurrency`
only on a machine doing nothing else.
Leave `tests/routes/tier-gate-pairing.test.ts` out of `STRYKER_TESTS`: it
parses the source files, which Stryker has instrumented, and fails the dry run.

**`cire/invites/stryker/vitest.config.ts` turns `server.fs.strict` off.** The sandbox is a copy of the repository whose `node_modules` links still point at the original checkout, so a `?raw` import of a workspace file resolves outside the sandbox and Vite refuses it with "Denied ID". The config also drops the browser project, so a mutant that only a browser test kills shows as a survivor.

*Measured 2026-10-26 — `bun run --cwd cire/api test:mutation --changed` on the
seating plans branch, at nine runners, then with `--concurrency 3 -- --timeoutMS 60000`.*

**`cire/host/stryker/vitest.config.ts` sets `CIRE_MUTATION_RUN=1` in every
project it keeps.** Stryker's coverage instrumentation slows the code many times
over, so a wall-clock budget fails the dry run and the whole run stops. A case
that times code skips on that variable
(`it.skipIf(process.env.CIRE_MUTATION_RUN === "1")`) and asserts nothing else;
what the timed code returns goes in a case of its own, which still runs. The
seating floor's 100-table layout runs in 13 ms plain and 382 ms instrumented,
against a 200 ms budget (`tests/lib/seating-floor.test.ts`, G14).

**`cire/api` mutation runs set it too**, in the test command of
`cire/api/stryker/config.mjs`. Under it, S13 of
`tests/services/upload-match.test.ts`, which settles weddings drawn from fixed
seeds, draws 200 for each seed in place of 1,000, and the cases that time the
matching (S11) skip.

*Measured 2026-12-18 — `bunx --bun vitest run --project unit tests/lib/seating-floor.test.ts -t G14` in `cire/host`, and the dry run of `test:mutation --base feat/cire-seating-floor-view`.*

**A Solid component's markup can fail the dry run.** Solid compiles a
conditional whose test and branch both hold a call to a memo, and Stryker's
switch around an expression puts a call in both. A prop that ships as a plain
value then makes a memo each time it is read. A component that reads such a
prop inside `onSettled` throws `[PRIMITIVE_IN_FORBIDDEN_SCOPE]`, which stops
every later update.
`cire/host/stryker/vitest.config.ts` and `cire/vendor/stryker/vitest.config.ts`
put [`solidMutants()`](../../tools/stryker/src/solid-mutants.ts) before Solid's
plugin, which rewrites the switches so that they add no memo to a prop. It
takes out no mutant. Another package whose dry run fails this way needs the
same line.

*Measured 2026-12-30 — `RunTimeEditor`, `ChecklistView` and six more of the 12
`@cire/host` components tried, instrumented by Stryker and run against their
jsdom tests, fail without the plugin; all 12 pass with it.*

Two things the plugin leaves as they are. A child written `{n() > 3 && <Foo />}`
ships with a memo and has none in a mutation run, so `Foo` is built again on
each change of `n`; a ternary keeps its memo. And Solid's compiler leaves out a
component's `ref` that Stryker has put a switch in, mutant and all: 20 of the
39,355 mutants in `@cire/host` and `@cire/vendor` markup files (the `ref` rule
under [[#How the runners differ]]).

*Measured 2026-12-31 — Stryker's instrumenter, then Solid's compiler, over the
198 `.tsx` files of both packages, counting the mutant IDs the output lacks.*

**The dry run is Vitest on Node, in worker threads.** The package's `test:run`
under Bun can pass where it stops, and it stops at the first failure. Setting
`TZ` inside a test does nothing in a worker thread, so a test that needs its own
zone is `it.runIf(isMainThread)`, from `node:worker_threads`; the lines it holds
then report as survivors. Node and Bun also write some dates differently: the
short June is "June" in one and "Jun" in the other, so a test of a short month
uses May. Before waiting for a turn, run the suite the same way, in the package:

```bash
TZ=Australia/Sydney node node_modules/vitest/vitest.mjs run --project 'unit*' --pool threads
```

Run a long one in the background: the agent shell's foreground limit is ten
minutes, and an interrupted run only wastes the time already spent. The report
is printed as it finishes and written to `reports/mutation/mutation.html` in
the package (git-ignored).

### What to do with a survivor

Each survivor prints as the file (from the repo root), the line, and the change that survived:

```text
[Survived] EqualityOperator
cire/dietary/src/index.ts:224:7
-     if (labels.length < chosen.size) {
+     if (labels.length <= chosen.size) {
```

1. **Kill it.** Write the test that tells the two versions apart — here, the
   case where `labels.length` equals `chosen.size` — and run again. The new test
   must assert what a caller sees, never the mutated expression itself.
2. **Or name it equivalent.** Some mutants cannot change behaviour (a default
   that is overwritten on every path, a log message's wording). Leave it, and
   say why in the pull request; do not write a test that asserts a string only
   to kill a mutant. A guard is equivalent only while what makes it redundant
   is pinned: a re-entry check behind a button that disables while it runs is
   equivalent only if a test fails when the button stops disabling.
3. **Or name the browser test that kills it.** The `@cire/host` and
   `@cire/invites` runs leave the browser tier out (below), so a mutant a
   `*.browser.test.tsx` already kills still reports as a survivor. Run that
   test against the mutant once, then name it in the pull request beside the
   survivor. Do not copy the browser test into jsdom to raise the score: that is
   a unit test written after the code, and every later change to the component
   then edits both. A jsdom test is the answer only where no browser test
   reaches the behaviour: a path the browser tier's Chromium never takes, such
   as a browser without the popover API.
4. **Or name the E2E step, or the D1-tier test, that kills it.** Stryker runs
   neither the E2E suite nor `test:d1`, so code only a flow or real D1 reaches
   reports as a survivor or `NoCoverage`. Apply the mutant by hand, run that
   flow alone (`bun run test:e2e -- --grep <flow>`) or that D1-tier file,
   restore the file and check its hash, then name the failing `flow.check` or
   test in the pull request beside the survivor. Do not add a jsdom test for a
   path the flow already proves.
5. **`NoCoverage` is worse than a survivor.** No test even ran the line.
   In a vitest package, a run that stops with `No tests were executed` is the
   same verdict for a whole file: Stryker runs only the tests that import the
   mutated file, and none does (`cire/landing/src/lib/site.ts`, used only by
   `.astro` pages, is one).

A score is not a target. Chasing 100% buys tests that assert log wording and
class strings; what matters is that no survivor sits on a line your branch
changed without one of the answers above.

### How the runners differ

| Packages | Runner | What it runs per mutant |
|---|---|---|
| `@cire/host`, `@cire/invites`, `@cire/vendor`, `@cire/ui`, `@cire/waves`, `@cire/landing`, `@cire/build-tools`, `@cire/invite-designs` | `@stryker-mutator/vitest-runner` | only the tests that cover the mutated line |
| `@cire/api`, `@cire/db`, `@cire/dietary`, `@cire/places`, `@cire/theme` | Stryker's `command` runner | the whole command — `bun test`, or `@cire/api`'s `STRYKER_TESTS`; `@cire/places` leaves out `tests/data/`, which reads the whole list of towns |
| `@cire/infra` | Stryker's `command` runner | the whole suite, `bunx --bun vitest run`, under Bun: its tests evaluate the stacks with Bun's platform layer and read SQLite through `bun:sqlite`, which the vitest runner cannot, since it runs tests under Node. Four mutants at a time with a 60-second timeout: one per core starves each run past Stryker's default timeout. The sandbox keeps `musubi/`, whose declaration the cross-stack test imports, and `osn/`, whose `osn/api/wrangler.toml` it reads |

What the configs depend on, and what breaks without it:

- **Stryker runs on Node, not Bun.** Its binary is `#!/usr/bin/env node`, so the
  vitest packages' tests run under Node during a mutation run, not under
  `bunx --bun`. None of them use a `bun:` module today; one that does cannot be
  mutation-tested through the vitest runner.
- **Stryker's instrumenter runs on Babel 8**, the only `@babel/core` in the
  lockfile: Solid compiles through `@solidjs/compiler`, which needs no Babel.
  Leave `@babel/core` out of the root `overrides`: under `^7` Stryker crashes
  while instrumenting.
- **The vitest runner must be 10.1.1 or later.** Stryker filters the tests to
  run per mutant by name, and Vitest 5 joins a test's suite chain with ` > `;
  an earlier runner joins it with a space, so every mutant runs no tests and
  survives. A run reporting `Ran 0.00 tests per mutant` is that failure.
- **Every vitest config names `@stryker-mutator/vitest-runner` in `plugins`.**
  Bun's isolated install hides the runner from Stryker's plugin discovery, which
  fails with "Cannot find TestRunner plugin".
- **Stryker runs from the repo root, not the package.** It copies its working
  directory into a sandbox (`.stryker-tmp-cire-<pkg>/` at the root) and mutates
  the copy, so the working tree is never touched. Run from the package, the copy
  would hold that package alone, and every path a test reaches outside it with
  — `../../shared/test-config/no-jest-dom.ts`, a contract test reading
  `../../../api/src`, a seed test running `../../../../scripts` — would resolve
  to nothing. [`tools/stryker`](../../tools/stryker/src/app.ts), which
  every `test:mutation` script calls, runs Stryker from the root with the
  package's config and rewrites `--mutate` paths from package-relative to
  root-relative. The options every config shares — what to mutate, what the
  sandbox leaves out, where the report goes — are in
  [`tools/stryker/src/options.mjs`](../../tools/stryker/src/options.mjs).
  Stryker does not read `.gitignore`, so that file's `ignorePatterns` keeps
  local secret files (`.env*`, `.dev.vars*`, keys) out of the copy. Do not switch a config to `inPlace`: it writes
  `// @ts-nocheck` into every source and test file for the length of the run,
  and leaves the mutated source behind if the run is killed.
- **Each vitest package runs `stryker/vitest.config.ts`**, which is its
  `vitest.config.ts` with `root` pinned back to the package — Vitest otherwise
  takes the root from Stryker's working directory.
- **`@cire/host`'s and `@cire/invites`' configs also drop the `browser`
  project**, because the vitest runner starts every project and a Chromium per
  mutant is not affordable. A
  mutant only the browser tier can kill reports as a survivor.
- **`@cire/waves`' config keeps the `browser` project**: its code runs only in
  Chromium, so dropping it leaves every mutant uncovered and Stryker stops with
  "No tests were executed". Set `VITEST_BROWSER_EXECUTABLE_PATH` for the run as
  for `test:browser`.
- **`@cire/host`'s script sets `TZ=Australia/Sydney`.** The vitest runner forces
  the `threads` pool, where a project's `env: { TZ }` cannot take effect, and the
  zone-dependent tests then fail the dry run.
  The zone is non-UTC on purpose in the plain unit run too (`cire/host/vitest.config.ts`):
  a test of the organiser's own zone must fail if the code falls back to UTC,
  and under a UTC runner a `browserTimeZone` rewritten to return `"UTC"` passed
  them all. `TZ` does not reach the browser project; a browser test that needs
  a zone sets `contextOptions.timezoneId`.
- **`@cire/api` needs `STRYKER_TESTS`**, its files with a space between them. With
  commas the list is read as one file name, no test runs, and Stryker stops at
  "There were failed tests in the initial test run". The full suite takes over a
  minute and boots workerd; the command runner would run it once per mutant, several at a
  time. Keep `tests/db/` out of it: a Miniflare test that times out is counted as
  a kill.
- **A Solid component's `ref` is a named function or a variable, never an
  arrow written in the JSX.** The instrumenter wraps every arrow in a condition
  that picks the mutant or the original, and Solid's compiler leaves out a
  component's `ref` that is a condition, so a wrapped one is never called. The dry run then
  fails on whatever the `ref` set up, though the plain suite passes.
  `SeatingView`'s print-sheet portal takes `ref={markPrintSheet}` for this.

## Writes queued past a test's end

A component can queue a write on a timer or a frame — an overlay's
`aria-hidden` or `inert` on the page around it, a history entry — and the test
that drew it can end before the write runs. It then lands in a later,
unrelated test: `<body>` carries `aria-hidden="true"` and every `getByRole`
fails with "There are no accessible roles", or a spy counts a call that test
never made. Whether a test fails depends on where it sits in the file, so it
shows up when someone adds or moves a test, far from the code that caused it.
`@shared/ui`'s `DropdownMenu` writes nothing outside its panel: under its
default `modal="pointer"` UI SDK neither hides nor locks the page around it.

A suite whose components queue such writes lets them run before the next test starts. Name the drain for the path it follows, a timer turn and then a frame, and call it from the hook:

```ts
/** Lets writes queued on a zero-delay timer, and the frame each one
 *  requests, run before the next test starts. */
function drainQueuedWrites() {
  return new Promise<void>((resolve) => {
    setTimeout(() => requestAnimationFrame(() => resolve()), 0);
  });
}

afterEach(async () => {
  cleanup();
  await drainQueuedWrites();
});
```

`cire/host/tests/components/OrganiserApp.dom.test.tsx` drains this way,
written inline; lint passes it only because the file calls `vi.useFakeTimers()`, which exempts the whole file ([[house-lint-rules#Landmines]]). `@shared/ui`'s browser tier needs none: no test
there leaves an `aria-hidden` or `inert` write on `<html>` or `<body>` for the
next ([[browser-tests#Putting the page back]]). Prove a fix like this with
`--sequence.shuffle` under several seeds, not with one green run in file
order. Without the drain, `OrganiserApp.dom.test.tsx` fails under two of three
seeds.

`landmines-testing/no-fixed-sleep` reports `await new Promise((r) => setTimeout(r, 0))` written inline in a hook or test. The named drain above does not trip it, and it should not: it waits for one turn of the timer queue and one frame, the path a queued write takes, and guesses no length of time. Write it that way in a new suite rather than adding an allow-map entry, which the allowlist guard refuses ([[house-lint-rules#The allowlist guard]]). A zero delay is the only delay this form allows: a drain that waits a number of milliseconds is a guess; wait on a signal instead.

*Measured 2026-12-16 — drain removed, in `cire/host`: `bunx --bun vitest run --project unit-dom tests/components/OrganiserApp.dom.test.tsx --sequence.shuffle --sequence.seed=<1|7|42>`; seeds 1 and 7 failed "writes a chosen RSVP event into the address without a new history entry" (`pushState` called twice), 42 and file order passed*

A closed overlay leaves the page at once under happy-dom, which runs no
animation: UI SDK finds none on a closing `Dialog`, `DropdownMenu`, `Popover`
or `Tooltip` and lets it go, as on the reduced-motion path.
A test of what happens while an exit runs makes one that never ends:
`exitThatNeverEnds` in `osn/auth-ui/tests/helpers/motion.ts` gives every
dialog an animation that starts as it closes and whose `finished` never
settles. UI SDK keeps the dialog for that animation's 250 ms and its own
50 ms margin, then lets it go. `@osn/auth-ui`'s `StepUpDialog` tests use it
to check that the host gets its outcome within 300 ms, and no second one.

## A `lazy()` component's first render in a test

A component loaded through Solid's `lazy()` renders once its chunk has loaded,
and so does one that awaits a plain `import()` before it draws: the invite
builder's narrow preview awaits its wave module when Preview is pressed.
In a Vitest run, the first load of that chunk includes Vite transforming every
file it imports that nothing has imported yet. CI pays that on every run, since
it starts with no `node_modules/.vitest-cache`. A local run seldom does: Vitest
5 keeps transformed modules there between runs (`fsModuleCache`, on by
default), so only a changed file is transformed again. On a loaded CI runner the
transform can outlast the one-second default of `waitFor` and `findBy*`, so the
first test in the file to render the component fails with the element missing
(`expected null to be truthy`, or `Unable to find role="dialog"` from a
`findByRole`) and passes on rerun. Later tests in the file find the module
loaded, so the failure lands on the first one. Run with `--no-fsModuleCache` to
pay the cold cost locally.

A component that asks for its chunk early does not spare the test. The `cire/host`
sidebar asks for its phone menu's chunk once its size probe reports, which in
the unit test is just after the test presses More, so the load still falls
inside the wait for the sheet. Heavy load can fail a local run too, cache and
all.

Import the module in a `beforeAll` of the `describe` that renders it:

```ts
beforeAll(async () => {
  await import("../../../src/designs/gala/FaqSection");
});
```

The hook's budget, ten seconds (thirty in the browser tier), covers the
transform. The test still renders
through `lazy()` and its `<Loading>` boundary, so it waits only for the swap.
Raising the first test's `waitFor` budget instead covers that test alone: run
another with `-t` and it pays the load inside its own one-second wait. A module
the file replaces with `vi.mock` loads the mock and needs no warming.

`cire/invites/tests/frames/gala/InvitePage.test.tsx` and its classic twin warm
`EventCard` and each pack's `FaqSection` this way, and
`cire/invites/tests/frames/InvitePage.browser.test.tsx` warms `FaqSection` for
its Chromium tests. [[browser-tests]] covers that tier. Without the warm-up, a
1.5 s transform failed both packs' first FAQ test in every run; with it, every
run passed.

*Measured 2026-11-05 — in `cire/invites`, a throwaway Vitest config adding a Vite plugin that delays `FaqSection.tsx`'s transform by 1.5 s, then `bunx vitest run --config <it> --no-fsModuleCache tests/designs/gala/InvitePage.test.tsx tests/designs/classic/InvitePage.test.tsx`, 10 runs each way: without the `beforeAll` both failed at 1010–1015 ms with `expected null to be truthy`; with it both passed in 11–39 ms*

In `cire/host`, `ModuleSidebar.dom.test.tsx` and the four browser test files that
open the phone menu (`ModuleSidebar.keyboard`, `.collapse` and `.contrast`, and
`tests/styles/readable-gold`) warm `MenuSheet`, `ModuleShell.disclosure` warms
`SeatingView`, and `InviteBuilder.dom.test.tsx`
warms `@cire/waves/gilded` for its preview tests. Unwarmed, the first test to
open the sheet or the preview failed with the error CI showed in every run
with a 1.5 s transform, and in one run in three to six on a heavily loaded
machine with the cache on.

*Measured 2026-12-08 — in `cire/host`, a throwaway Vitest config adding a Vite plugin that delays one module's transform by 1.5 s, run with `--no-fsModuleCache`: without the `beforeAll`, `ModuleSidebar.dom.test.tsx`'s first sheet test failed at 1013–1028 ms (`MenuSheet.tsx` delayed, 3 of 3 runs), `InviteBuilder.dom.test.tsx`'s preview test at 1022–1024 ms (`gilded.ts` delayed, 3 of 3) and `ModuleSidebar.keyboard.browser.test.tsx`'s first sheet test at 1213–1230 ms (2 of 2); with it, all passed, the first two in 25–26 ms and 883–904 ms*

*Measured 2026-12-08 — `bun run --cwd cire/host test:run <file>` on a ten-core Mac running 300 `yes` processes, runs of the unwarmed and warmed file taken in turn: for `tests/components/ModuleSidebar.dom.test.tsx`, the unwarmed file failed its first sheet test in 4 of 12 runs, the warmed one in 0 of 12; for `tests/components/InviteBuilder.dom.test.tsx`, the unwarmed file failed its preview test in 1 of 6, the warmed one in 0 of 6. Run 50 times each under the same load, the warmed ModuleSidebar file passed 50 and the warmed InviteBuilder file 50 in a second set; a first set lost 4 runs to Vitest's 5-second test timeout, in 1 to 14 tests each, while other work on the machine slowed those runs to 106–299 s against a median of 75 s*

A test that watches the chunk arrive cannot warm it: the warm-up loads the
module before the first frame the test measures. Import every chunk the
component waits for inside the test instead, after that measurement and before
the `waitFor`. Musubi's rail draws once its own chunk has loaded, and shows
its Sign in once the shell dialogs' chunk has too, so in the plain form a test
that waits for that Sign in imports the pair:

```ts
const before = main(); // the first frame, the chunks still loading
await Promise.all([
  import("../src/components/Sidebar"),
  import("../src/components/ShellDialogSet"),
]);
await waitFor(() => expect(shown(railSignIn())).toBe(true));
```

The specifiers resolve to the URLs the app imports, so the imports join the
load the app started and the page holds one copy of each module. The test's
own budget, 15 seconds in the browser tier, covers the transform, and
`waitFor` waits only for the render. A chunk left out of the list loads inside
`waitFor`'s one second, so keep one list that the component and its tests both
read. In musubi, `src/App.tsx` exports `shells`, whose `load` for each shell
is what `Reserved` awaits before that shell draws, and
[`musubi/social/tests/test-support/shell-chunks.ts`](../../musubi/social/tests/test-support/shell-chunks.ts)
awaits the same `load` in `railChunks()` and `topBarChunks()`, and the
dialogs' chunk in `dialogChunk()`. Every wait for a shell in that package's
browser tests awaits one of the first two first, and every wait for a
signed-out shell's Sign in `dialogChunk()` as well, so a load added to a
shell's `load` reaches those waits with no second edit.

*Measured 2026-11-10 — in `musubi/social`, a throwaway Vitest config adding a Vite plugin that delays `Sidebar.tsx`'s transform by 2.5 s and logs each request for a shell module, then `bunx --bun vitest run --config <it> --no-fsModuleCache tests/App.browser.test.tsx`: waiting with `waitFor` alone, the first rail test failed at 1110–1131 ms in 3 of 3 runs; awaiting the chunks, it passed in 2645–2702 ms in 10 of 10, with one request per shell module in each run*

## Schema-derived test databases

Every DB package exports an emitter that builds `CREATE TABLE`/`CREATE INDEX` from the live Drizzle schema:

```typescript
import { applySchema } from "@osn/db/testing"; // or @pulse/db, @zap/db

const sqlite = new Database(":memory:");
applySchema(sqlite);
```

Adding a column is then a one-file change in `src/schema/`. The emitter carries column-level `.unique()` (via `col.isUnique`), partial-index `WHERE` clauses, and foreign-key `ON DELETE`/`ON UPDATE` actions — all three were silently dropped before 2026-08, so tests ran on a shape production D1 rejects. The emitted array is memoised and frozen: the schema is a static module import, so reflecting it per test database was pure recomputation.

Each `applySchema` also runs `PRAGMA foreign_keys = ON`. SQLite leaves foreign keys off by default and D1 enforces them, so without it a test database accepts writes production refuses. The three emitters (`@osn/db/testing`, `@pulse/db/testing`, `@zap/db/testing`) change together.

`osn/db/tests/ddl-lockstep.test.ts` diffs a normalised structural snapshot of the emitted schema against the full `osn/db/drizzle/*.sql` migration chain. It compares columns, types, defaults, nullability, indexes (**including column order within an index** — SQLite serves only a leading prefix), partial predicates, foreign keys and their referential actions, and the CHECK constraints, triggers and views of both surfaces as normalised SQL. It fails when a migration lands without a schema change, when a schema change lands without a migration, when the emitter loses a constraint, or when the migrations directory holds anything wrangler would not apply (a folder, a `meta/` journal) — the chain is replayed through `scripts/migration-files.ts`, in wrangler's order. `pulse/db` and `zap/db` have the same test; `cire/api/tests/db/ddl-lockstep.test.ts` covers cire's three-way mirror.

`@shared/billing` owns no migrations — its consumer generates them — so its tests take their DDL from drizzle-kit's own generator (`generateMigration` from `drizzle-kit/payload/sqlite`, in `shared/billing/tests/support/ddl.ts`): the statements `drizzle-kit generate` would write for the consumer.

**If you extend one emitter, extend all three** — they are copies, and all three (`osn/db`, `pulse/db`, `zap/db`) now carry the lockstep test.

Triggers are the one exception, to both that rule and the rule against hand-written DDL mirrors. Drizzle cannot declare a trigger, so a migration creates it and osn's emitter appends a hand-written copy from `osn/db/src/triggers.ts`; of the three emitters, only osn's carries triggers (cire mirrors its own in `cire/api/src/db/setup.ts`), and pulse's and zap's lockstep tests fail on the first migration that adds one until their emitter carries it. The lockstep test holds the copy to the migrations, but its normalised SQL ignores case, string literals included, so it cannot tell `'admin'` from `'Admin'` in a trigger's value list. A trigger's refusal is therefore tested on Miniflare D1 over the migration chain itself (`osn/api/tests/d1/organisation-member-role.test.ts`, `osn/api/tests/d1/account-email-lower-case.test.ts`), never over `applySchema`. The local database is built by `drizzle-kit push`, which cannot declare a trigger either, so osn's `db:push` runs `src/push-triggers.ts` after it to add the same copies.

Writing pulse's found that a `user_id` → `profile_id` rename had reached `src/schema` without ever reaching migration `0000`, and three `events` columns existed with no migration at all — so `wrangler d1 migrations apply pulse-db` against a fresh D1 would have failed. Every Pulse test builds from `applySchema()`, so nothing exercised the chain until this test did.

When you write one of these, prove it can fail. Mutate the emitter — drop a constraint, reverse an index's columns — and confirm the test goes red. The first version of the osn test passed with every foreign key removed and with composite index columns reversed.

## Shared test harnesses

Reach for these before hand-rolling setup:

| Harness | Use for |
|---|---|
| `@shared/crypto/testing` → `makeAccessTokenSigner()` | ES256 OSN access tokens (`aud: "osn-access"`, 5-minute `exp` matching production). Returns `{ privateKey, publicKey, sign(profileId, claims?) }`; `claims` covers `email`, `audience`, `expiresIn`, `issuer`, `kid` for negative tests. Used by the pulse, zap and cire route suites. |
| `cire/api/tests/test-helpers/osn-token.ts` → `makeOsnTestAuth()` | The cire-shaped `{ key, sign }` adapter over the above. `sign(profileId, claims?)` takes the same claims, so a cire suite reaches the expired, foreign-issuer and wrong-audience reject paths. |
| `cire/api/tests/test-helpers/organiser-session.ts` → `seedOrganiserSession()` | A live `cire_org_session` token for a profile, minted by `organiserSessionService.create`, the function the OIDC callback calls. Send it as a `Cookie` with no bearer to test that an organiser route reads the cookie. |
| `cire/api/tests/test-helpers.ts` → `appRequest()` | Elysia requests with `cf-connecting-ip` + `Origin` pre-injected. |
| `cire/host/tests/test-support/mocks.ts` | The `@shared/rp-auth/solid` + `@shared/toast` + `lib/api` mock trio, their spies, and `resetOrganiserMocks()`. |
| `pulse/web/tests/helpers/toast.ts` → `toastMock()` | Same idea for the Pulse app. |
| `cire/invites/tests/test-support/consent.ts`: `seedConsentForTest()` / `resetConsentForTest()` | A returning guest's consent cookie, written with the app's own record encoder under the http name `cire_consent` (an https origin reads only `__Host-cire_consent`, so it ignores the seed), and a reset that deletes both consent cookie names and both names of the off marker, and returns the store to before hydration. For any `cire/invites` suite that renders a consent-gated component on the default http origin. See [[cire-consent]]. |
| `cire/api/tests/test-helpers/metrics-harness.ts` → `counterValue()` | Reading a counter back in a `@cire/api` test. See [[#Asserting a metric]]. |
| `shared/billing/tests/support/metrics.ts` → `counterValue()`, `counterDelta()` | Reading a counter back in a `@shared/billing` test, loaded by Vitest's `setupFiles`. See [[#Asserting a metric]]. |

Call `makeAccessTokenSigner()` once per suite in `beforeAll` — there is no reason to re-key per test.

`vi.mock` is hoisted per module, so registration stays in the test file; only the factory body is shared. Use the dynamic-import form so the factory never reads an uninitialised binding:

```typescript
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

afterEach(() => {
  cleanup();
  resetOrganiserMocks(); // the spies are module singletons — reset every one
});
```

Because the spies are shared, a `describe` block that forgets a reset inherits call counts from the block above it. Always call `resetOrganiserMocks()` rather than hand-listing the spies you happen to remember.

A suite that genuinely needs a different shape (an extra `useAuth` field, its own `redirectToLogin` spy) keeps its own local mock. These harnesses cover the common case; they are not a mandate.

A local mock of `lib/api` still spreads the real module and overrides only the exports it controls:

```typescript
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    redirectToLogin: redirectToLoginMock, // from vi.hoisted
  };
});
```

Never return an object that lists a few exports. The next export added to `lib/api` is then missing from the mock, and the failure does not point at the mock: Vitest throws `No "<name>" export is defined on the mock` when the component calls it, the component's own `try`/`catch` turns that into a load-error banner, and the test fails on a missing row. An override replaces that one export only; the real module's own functions still call each other, so the real `allAuthFirst` uses the real `isAuthExpired` whatever the mock overrides. The same factory works in the browser tier ([[browser-tests#Rendering]]).

## Files that share a worker

`@osn/api` and `@pulse/api` run most test files with `isolate: false`: a Vitest worker loads the app and its dependencies once and reuses that module cache for every file it runs, rather than loading them again per file. Each `vitest.config.ts` reads its test files when the config loads and splits them into two projects:

| Project | Files | Isolation |
|---|---|---|
| `shared` | every file that calls none of `vi.mock`, `vi.doMock` or `vi.resetModules` | `isolate: false` |
| `isolated` | the files that call one of them | the default, a fresh module cache per file |

A file that replaces a module cannot share the cache: `vi.mock` cannot apply to a module another file in the worker already loaded, and `vi.resetModules` clears the cache for every file after it. The split is read from the files, so a new test file lands in the right project with nobody editing a list.

Both configs spread `configDefaults.exclude` into their own `exclude` list: naming `exclude` at all replaces Vitest's default list, and without the spread `node_modules` test files would run.

`tests/setup/reset-between-files.ts` runs before every file and, after the file's last test, puts back the real clock, every spy and mock implementation, stubbed globals and environment variables, and `process.env` as it was before the file. It cannot reset what a module keeps in its own variables, such as an in-memory store: a test that needs that state empty resets it itself.

In `@osn/api` this halves the suite's CPU time, 44 s to 22 s, with the same 94 files and 1,707 tests. Both suites pass with every shared file in one worker under five shuffled file orders.

*Measured 2026-11-02 — `/usr/bin/time -p bunx --bun vitest run` in `osn/api` on a 10-core Mac, against the config without the split; `vitest run --maxWorkers=1 --sequence.shuffle.files --sequence.seed=<11, 23, 37, 41, 59>` in each package*

## Asserting a metric

A metric test that does not install a meter provider asserts nothing.

`createCounter` (`shared/observability/src/metrics/factory.ts`) resolves its
meter through OpenTelemetry's **global** provider, and with none installed that
is the API's NoOp meter — which accepts every call and records nothing. So a
test written against it passes with the `metric*()` call deleted from the route,
which is the one failure a metric test exists to catch.

> [!warning] The instrument is cached on first use
> `createCounter` builds its instrument on the first `.inc()` and keeps it in a
> closure. A provider installed after that point is never consulted again for
> that counter. `bun test` runs every file in one process, so "first use" is
> process-wide: one earlier file's `.inc()` freezes the NoOp instrument in for
> every file after it. CI's `Unit tests (@cire/api)` job, and the deploy and
> release workflows' `Test @cire/api` steps, add `--parallel`, which spreads
> the files over one worker process per core; each worker loads
> the preload before its files, so the same holds per worker.

`@cire/api` solves that with a **preload**, not an import — its `test` script is
`bun test --preload ./tests/test-helpers/metrics-harness.ts`, and a preload runs
before any test file. To run a few files, pass them through the script —
`bun run --cwd cire/api test tests/routes/invite.test.ts tests/services/invite-image-transform.test.ts`
— never a bare `bun test` with more than one file: that skips the preload, and a
metric test that runs after a route test reads zero and fails. The harness installs an in-memory `MeterProvider` backed by
an on-demand `MetricReader`, and exports one function:

```typescript
import { counterValue } from "../test-helpers/metrics-harness";
import { CIRE_METRICS } from "../../src/metrics";

const before = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "dietary_consent" });
await post(body, cookie);
expect(await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "dietary_consent" })).toBe(
  before + 1,
);
```

Three rules come with it:

- **Read a delta, never an absolute.** The reader is cumulative and the provider
  outlives every file in the run, so a counter carries whatever earlier tests
  added. Read before, act, read after, assert the difference.
- **`attrs` is the whole attribute set**, not a subset — a data point is keyed by
  all of its attributes, and a partial match finds nothing.
- **`counterValue` throws** when the installed provider is not the harness's,
  rather than answering `0`. Without that the failure reads "expected 1,
  received 0" with nothing to say the harness never ran.

Running one file directly (`bun test tests/routes/rsvp.test.ts`) works without
the preload, because a file that reads a counter imports the harness and the
instruments are not built until the first `.inc()`. The preload is what makes the
**whole-suite** run safe.

Two things deliberately avoided, both for the same one-process reason:

- **`mock.module`** is global, so a mock of `../../src/metrics` in one file leaks
  into every file that runs after it.
- **`PeriodicExportingMetricReader`** would attach an interval to every run and
  make collection timing the test's problem. `MetricReader.collect()` is public,
  so a subclass with two inert hooks gives an on-demand read and no timer.

Constructing a raw OTel provider is allowed here because it is test code under
`tests/`. Source may still only reach instruments through
`@shared/observability/metrics` — see [[overview]].

`@shared/billing` has the same harness for Vitest,
[`shared/billing/tests/support/metrics.ts`](../../shared/billing/tests/support/metrics.ts),
loaded through `setupFiles` in its `vitest.config.ts`, so every file a worker
runs reads the one provider. Beside `counterValue` it exports
`counterDelta(name, attrs)`, which reads now and answers how far the counter
has moved since:

```typescript
const gaveUp = await counterDelta(BILLING_METRICS.refundOutcomes, { outcome: "gave_up" });
await reconcile(h);
expect(await gaveUp()).toBe(1);
```

`@osn/api`, `@pulse/api` and `@zap/api` have the same blind spot and no harness
yet; their metric suites today assert only that a call does not throw.

## The D1 integration lane

Each API package has a `tests/d1/d1-integration.test.ts` (cire's is `tests/db/d1-integration.test.ts`) that runs against a real workerd-backed D1 via Miniflare. They are the only coverage of the **asynchronous** D1 driver that dev/staging/prod actually use, as opposed to the synchronous `bun:sqlite` every other suite runs on. `shared/realtime` joins this lane too, though its `tests/d1/hub.test.ts` covers `TopicHub` on workerd rather than D1 — the hibernation API it exercises exists only in the runtime, so it needs the same Miniflare tier for the same reason. `shared/coordination` joins for that reason too: `tests/d1/store.test.ts` covers `CoordinationStore`, whose synchronous storage API exists only on workerd. `shared/billing` joins with `tests/d1/storage.test.ts`, the storage contract its unit suite runs on bun:sqlite, run again on D1 under `bun test` ([[billing]]). And osn/api's lane holds `tests/d1/worker-e2e.test.ts`, osn-api end to end on workerd ([[#osn-api on workerd, end to end]]), and pulse/api's holds `tests/d1/worker-arc-registration.test.ts`, its Worker's ARC key registration on workerd ([[#pulse-api's ARC keys on workerd]]).

How the fast tier avoids these files differs by runner, and the difference is worth knowing before you read a CI log:

| Package | Fast-tier runner | Does `bun run test` load the D1/Miniflare file? |
|---|---|---|
| `shared/coordination` | `bun test` | **No.** Its `test` script passes `--path-ignore-patterns='tests/d1/**'`. |
| `osn/api`, `pulse/api`, `zap/api`, `shared/realtime`, `shared/billing` | vitest | **No** — the configs `exclude: ["tests/d1/**"]`. Vitest cannot load these files at all: they import `bun:test`. |
| `cire/api` | bare `bun test` | **No.** The `test` script passes `--path-ignore-patterns` for `d1-integration.test.ts`, `d1-seating-seats.test.ts`, `d1-event-order.test.ts`, `d1-household-codes.test.ts` and `deletion-replay-entry.test.ts` under `tests/db/`, and for `tests/workerd/**`, which also drops a file named by path. `test:d1` carries no such flag, so it runs them. A new test under `tests/workerd/`, or one this list ignores, runs nowhere until `test:d1` names it. Other files in the fast tier still boot workerd: see [[#Miniflare in cire's fast tier]]. `tests/db/migrate-wrapper.test.ts`, which runs real wrangler, skips unless `CIRE_D1_TIER=1`, which only `test:d1` sets. |

See [[realtime]] for what `hub.test.ts` covers.

A config that names `exclude` replaces Vitest's default list, so `osn/api`, `pulse/api` and `zap/api` spread `configDefaults.exclude` into theirs. A bare array drops `**/node_modules/**` and `**/.git/**`.

```bash
bun run test:d1            # every D1/Miniflare package, serially
bun run --cwd zap/api test:d1
```

Run serially. Concurrent Miniflare workerd instances contend and fail spuriously, which is why the root script pins `--concurrency=1`. Both `ci.yml` and `deploy.yml` run this lane; before 2026-08 neither did, and zap's test sat failing on a stale fixture for as long as it took someone to run it by hand.

Most CI runs replay this lane from turbo's cache, so a test in it that fails one run in a few can sit unseen for weeks. A change that moves the lane or what it runs on should be checked on cold runs: set `TURBO_FORCE: "true"` in the workflow's `env` on a throwaway commit, run it three times, and revert the commit. A wall-clock window in a Miniflare test needs room for one call to a new Durable Object, which has taken over 300 ms on a fresh runner.

*Measured 2026-11-02 — CI runs 41410437803 and 41415396574 on #1910 with `TURBO_FORCE`, n=6: one read past a 300 ms TTL*

### osn-api on workerd, end to end

`osn/api/tests/d1/worker-e2e.test.ts` is the one test that runs osn-api as it is
deployed. Every other osn-api test, and `tools/e2e`, runs the Bun entry with the
in-memory coordination stores, so this file is the only coverage of the Durable
Object path ([[coordination-store]]).

- **The bundle.** It runs `wrangler deploy --dry-run --outdir` and loads the
  `entry.js` that builds into Miniflare as an ES module. Pointing Miniflare at the
  file with `scriptPath` fails: Miniflare refuses the bundle's computed `import()`
  of `@shared/db-utils`' Bun driver.
- **The bindings.** `COORDINATION` on `CoordinationStore` (SQLite), the native
  rate limits read from `wrangler.toml`, and D1 seeded from `createSchemaSql`,
  all persisted in a temporary directory, so a restarted Miniflare keeps state.
  Outbound calls to Resend go to a loopback stand-in and are captured.
- **What it proves.** A step-up token is used once, a one-time code is used
  once, an hour-window limiter's count outlives a restart, a recovery-code
  lockout holds, and refresh-token reuse is detected.
- **The artifact.** It ends by writing `e2e-artifacts/osn-api-workerd/results.json`:
  each request's step, method, path, status and error code, and the counts read
  off the store. No token, code, timestamp or IP goes in it, so a rerun writes
  the same bytes. `osn/api/turbo.json` declares the file as the `test:d1` task's
  output, so a cached run restores it, and `ci.yml` uploads it as the
  `osn-api-workerd-e2e` artifact, on a failed run too.

### pulse-api's ARC keys on workerd

`pulse/api/tests/d1/worker-arc-registration.test.ts` runs pulse-api's Worker
bundle and checks that it keeps its two outbound ARC keys registered with
osn-api ([[s2s-patterns#The Worker]]). Each case boots a fresh Miniflare, so a
fresh isolate.

- **The bundle.** It runs `wrangler deploy --dry-run --env= --outdir` with
  `NODE_ENV` removed from wrangler's environment, and loads `index.js` as an ES
  module, with the compatibility date and flags read from `wrangler.toml`.
  wrangler compiles the shell's `NODE_ENV` into the bundle, and `bun test` sets
  it to `test`, which no deploy has.
- **The stand-in.** osn-api is a stand-in behind Miniflare's `outboundService`.
  It registers keys as `POST /graph/internal/register-service` does, serves the
  access-token JWKS, and answers an ARC call only when its token verifies
  against a key it accepted. A test can hold or refuse a registration. The
  Worker's log lines come back through Miniflare's `handleStructuredLogs`.
- **What it proves.** The first requests to an isolate are answered after both
  keys register, each with the full scope string and the life its own variable
  sets; a request waits the keeper's 3-second budget, and not much more, for a
  held registration, which still finishes after the answer; while no key is
  accepted, a call to osn-api is refused and its route fails closed; each
  refused registration writes an error line naming its key and is sent again
  on the next request; and later calls to osn-api carry a kid osn-api
  accepted.
- **The artifact.** It ends by writing
  `e2e-artifacts/pulse-api-workerd/results.json`: per case, each request's
  status and the registrations it sent, how the stand-in answered each ARC
  call, any other outbound call, and the keys the failure lines named. No kid,
  token, secret or time goes in it,
  so a rerun writes the same bytes. `pulse/api/turbo.json` declares the
  directory as the `test:d1` task's output, and `ci.yml` uploads it as the
  `pulse-api-workerd-e2e` artifact, on a failed run too.

### Miniflare in cire's fast tier

`@cire/api#test` leaves the D1 suite and `tests/workerd/` to `test:d1` but still boots workerd in `tests/index.test.ts`, `tests/db/d1-session.test.ts`, `tests/db/query-error.test.ts`, `tests/services/r2-reconcile.test.ts` and `tests/test-helpers/miniflare.test.ts`. Four things about them are easy to miss.

- **Proxied reads block.** `mf.getD1Database()` and `mf.getR2Bucket()` return proxies. A property read on a proxied object, such as a listed R2 object's `key` or `uploaded`, or a D1 statement's `prepare` and `bind`, is a synchronous round trip to workerd: Miniflare makes it with `Atomics.wait` on the test's main thread. A test that makes thousands of them takes a second on a laptop and tens of seconds when CI runs many test files at once, as its `Unit tests (@cire/api)` job does with `--parallel`.
- **A timeout is worse than a failure.** When a Miniflare-backed test outlives its budget, bun kills the file's workerd (the log says `killed 1 dangling process`), and the next proxied read waits forever. `bun test` never exits, and the CI job runs until its own timeout cancels it. Where the next read does return, it fails instead, and so does every later test in the file: osn/api's D1 file shows `The socket connection was closed unexpectedly` and `Attempted to use poisoned stub` after one timeout.
- **Import Miniflare from the test helper.** Every file under `cire/api/tests` takes it from [test-helpers/miniflare.ts](../../cire/api/tests/test-helpers/miniflare.ts), never from `miniflare`; lint refuses the direct import (`no-restricted-imports` in `oxlintrc.json`). Miniflare 4's worker thread marks a reply ready and then wakes the test's thread, as two steps, and the test's thread waits once. On a busy machine the wake can arrive late, during the next call, which finds no reply. That call fails with `AssertionError: false == true` at `message?.id === id`, and so does every later call in the file. The `message?.id === id` line is what identifies this fault: cloudflare/workers-sdk#16445 describes another one that prints the same `false == true`, from `proxy.worker.ts`. Code that catches the first error can hide it, so the first sign may be a wrong result. The helper waits again when it is woken and nothing has changed. `tests/test-helpers/miniflare.test.ts` forces the late wake. No 4.x release has the fix (cloudflare/workers-sdk#15552); a move to Miniflare 5 removes the need for the helper.
- **A lone `ECONNRESET` is a different fault, and the helper does not stop it.** One call fails with `The socket connection was closed unexpectedly` on `/cdn-cgi/platform-proxy`, and the calls after it pass. workerd closes a connection 5 s after its last reply, and Bun can send the next request on it at that moment (cloudflare/workers-sdk#16445). Read the error printed under the failing test's own name: the log also holds errors that passing tests cause on purpose, such as `no such table`.

So keep bulk reads and writes inside workerd. Give Miniflare a small Worker script that does the work against its own binding and answers with plain JSON, as [r2-reconcile.test.ts](../../cire/api/tests/services/r2-reconcile.test.ts) does. Give every Miniflare-backed test a budget well above its time in a cold run of the whole suite. A change to `bun.lock` makes every turbo task miss its cache, so the next CI run is that cold run.

The R2 walk test read a thousand listed objects through the proxy and took 28–36 s against its 30 s budget in a cold run.

*Measured 2026-10-07 — `bun run test` on ubuntu-latest with no turbo cache, n=3*

### Seeding a Miniflare test

Keeping bulk work inside workerd holds for every Miniflare-backed file, not only cire's fast tier.

- **D1: send drizzle's SQL to the Worker.** Build the rows with drizzle as usual and call `toSQL()` on each insert: it returns the statement's text and its parameters already mapped to driver values. The file's Worker runs the list as one `env.DB.batch(...)` against its own binding, in order and all or nothing. `seedInWorkerd` in [osn/api's d1-integration.test.ts](../../osn/api/tests/d1/d1-integration.test.ts) does this. One row per statement keeps each under D1's 100 bound parameters ([[d1-limits]]). A test whose subject is drizzle's D1 write path still writes through `mf.getD1Database()`, since that path is what it proves.
- **Keep each request short.** After one request keeps workerd busy for about ten seconds, the next request bun's fetch sends over the same keep-alive connection fails with `TypeError: The socket connection was closed unexpectedly`. A request that only waits that long does not do it. A seed that writes everything in one request is quick on an idle machine and crosses that line on a busy one, so send it in slices: [r2-reconcile.test.ts](../../cire/api/tests/services/r2-reconcile.test.ts) writes 100 keys per request.
- **Set the budget once per file.** `setDefaultTimeout(ms)` from `bun:test`, called at the top of a file, gives every test and hook in that file the budget and reaches no other file in the same run. A third argument on each `it` does the same per test, but bun fmt then re-indents every test body that takes one, and a case added without it gets bun's 5 s. Cire's D1 file calls `setDefaultTimeout(MF_TIMEOUT_MS)` for that reason, so a new case there needs no argument.

The osn co-member fan-out test seeded 1,522 rows with about 3,000 proxied `prepare` and `bind` calls and took 4.7 s of its 5 s budget on an idle machine. Seeded in one request, it takes 0.5 s idle and under 1 s with every core busy.

*Measured 2026-10-21 — `bun test tests/d1/d1-integration.test.ts --reporter=junit` in `osn/api`, 4-core cloud container, idle and beside four `while :; do :; done` loops; n=1 before, n=5 after*

One request writing 7,000 R2 objects (13–18 s) broke the request after it 4 times in 4. The same objects in 100-key requests did not, and neither did one request that slept for 16 s.

*Measured 2026-10-21 — scratch Miniflare probe in `cire/api/tests`, 4-core cloud container, idle, n=4 each*

### D1's error shape in a bun test

On both drivers drizzle wraps a failed single statement in `DrizzleQueryError`, whose message is `Failed query: <statement>`. What sits on its `cause` differs:

| Driver | Error chain, outermost first |
|---|---|
| bun:sqlite | `DrizzleQueryError` → the database's error |
| D1, one statement | `DrizzleQueryError` → `D1_ERROR: <reason>` → the database's error |
| D1, `batch()` | `D1_ERROR: <reason>` → the database's error (no `DrizzleQueryError`) |

*Measured 2026-10-21 — scratch probe in `cire/api/tests`: one unique conflict on Miniflare D1 and on bun:sqlite, each error's `cause` chain printed*

Code that reads the reason from `String(e)` misses it on every driver, and code that reads a fixed depth of `cause` can pass on bun:sqlite and miss on D1. That is why cire reads it through `driverErrorText`, which walks the whole chain ([[cire-development]]).

Two helpers in [cire/api/tests/test-helpers.ts](../../cire/api/tests/test-helpers.ts) let a bun:sqlite test reach those paths without Miniflare:

- `failLikeD1(db)` gives every statement `db` runs from then on D1's one-statement chain when it fails: it puts the database's error inside a `D1_ERROR: <reason>` error, which drizzle then wraps. That covers the statements cire's `commitBatch` runs in its bun:sqlite transaction too, though a real D1 `batch()` failure is not wrapped.
- `beforeStatement(db, pattern, write)` runs `write` once, just before `db` prepares the first statement matching `pattern`. That stands in for another request's write landing between this request's read and its own write: the race a unique index exists to settle. Where the match is in a batch, `write` lands before the whole batch, wherever in it the match is, because the batch prepares every statement before it runs one; no write can land between two statements of a batch on either driver. The hook is spent before `write` runs, so `write` may insert into the same table. It hands each statement on to the `query` the client had when it went in, so after `failLikeD1` both apply.

The route tests for the upgrade checkout and the vendor directory's add use both; the account link's uses `failLikeD1`. The D1 lane still proves the real wording: `tests/db/d1-integration.test.ts` "unique conflicts over D1" drives each conflict on Miniflare.

## Testing an oxlint rule

`tools/oxlint/house` holds the repo's own oxlint rules. Its tests lint fixtures
instead of calling a function, and its `test` script is `bun test`. It has no
`test:run`, so run them with `bun run --cwd tools/oxlint/house test`.

`@oxlint/plugins` ships no `RuleTester` — the package is four files and exports
`definePlugin`, `defineRule` and `eslintCompatPlugin`, nothing else. So a rule
test writes its fixtures to a temp directory along with a config that enables
that one rule, runs the real `oxlint` binary over them, and asserts on the JSON:

```jsonc
{
  "diagnostics": [
    {
      "message": "…",
      "code": "house(no-in-operator-key-guard)",
      "severity": "error",
      "filename": "/abs/path/bad.ts",
      "labels": [{ "span": { "offset": 118, "length": 12, "line": 4, "column": 9 } }]
    }
  ]
}
```

Four things about that output are worth knowing before you write assertions:

- **`code` is `plugin(rule)`**, not `plugin/rule` — the config key and the
  diagnostic code are spelled differently.
- **`filename` is absolute**, so match on the basename.
- **oxlint exits non-zero when it finds anything.** Read stdout and ignore the
  exit code; treating it as failure makes every red fixture look like a crashed
  run.
- **The plugin `specifier` in the temp config must be an absolute path.** The
  `cwd` may be the temp directory: `@oxlint/plugins` resolves from the plugin
  file's own location, not the config's.

Turning the whole `correctness` category off in that config (`"categories":
{"correctness": "off"}`, `"plugins": []`) is what keeps a fixture's other
problems out of the result, so the assertion is about the rule under test.

Fixtures earn their place by pinning a decision. `no-in-operator-key-guard`
matches the parameter a type predicate narrows, not the literal
`is keyof typeof MAP` syntax, so it carries a fixture for the aliased form the
repo actually contains — and negative fixtures for `#brand in value` and for a
string-literal discriminant, both of which are also `in` inside a predicate and
both of which must stay silent.

The rule itself is wired into `oxlintrc.json` as a second `jsPlugins` entry, so
`bun run lint` runs it over the whole repo like any published rule.

## Testing a script that runs another program

A `scripts/*.ts` file with an `import.meta.main` block that spawns a program
(wrangler, drizzle-kit, `gh`) has two halves. The pure half is tested by
importing it. The CLI half decides what reaches the program and what the
script exits with, and it needs a program to talk to, but not the real one.
Left untested, it is where a change that ignores a refusal or swallows an exit
code passes a suite that covers only the pure half.

- Copy the script byte for byte into a temporary tree shaped like the
  repository, so its `import.meta.dir`-relative paths resolve inside the tree.
  Symlink in anything it only reads.
- Put a stand-in where the script looks for the program, for example
  `cire/api/node_modules/.bin/wrangler`: a bash script that appends its working
  directory and arguments to a log, then prints and exits with whatever files
  the test wrote. `kill -9 $$` in the stand-in gives a signal exit.
- Run the copy with `process.execPath run`, then assert on the exit code,
  stderr and the log — including that a refused case never logged the call it
  must not make.
- Each test builds its own tree, so `describe.concurrent` is safe, unless a
  run hands a port from one process to another. A script that frees a
  loopback port and passes it to a child, as `guest-route-parity.ts` does for
  its Wrangler reference, races every other test's port-0 server for it: the
  child fails to listen, or the run takes another test's answers for its own.
  The script starts a child that exits with "Address already in use" again on a
  new port, three times at most (`startOnFreePort`); a port taken by a server
  that answers is not caught. Such a file runs its tests one at a time, as
  [guest-route-parity.cli.test.ts](../../scripts/tests/guest-route-parity.cli.test.ts)
  does. A test that needs a port nothing answers holds a server that drops each
  connection, rather than closing one and hoping no one else is given it.
- Assert the exit code with the run's output as the message
  (`expect(exitCode, stdout).toBe(0)`), so a failure in CI says why.
- A test that starts Node, or any program whose first start on a fresh runner
  is slow, pays that start in a `beforeAll` with a limit of its own, so each
  test's limit times a warm start:
  [node-warm-up.ts](../../scripts/tests/node-warm-up.ts) does it for the
  guest route comparison's Node child.
- On macOS, `realpathSync` the temporary root: `/var` links to `/private/var`,
  and the stand-in reports the real path.

Nothing in the script points it at the stand-in — no flag, no environment
variable — so the code under test is the code CI runs.
[cire-db-migrate.cli.test.ts](../../scripts/tests/cire-db-migrate.cli.test.ts)
is the worked example. A run against the real program that needs a database
belongs in the D1 integration lane above.

A stand-in proves what reaches the program, never how the program takes it.
After changing a flag or a variable the script passes, run the real program
once: a stand-in that logs `wrangler dev --env-file <a path that does not
exist>` passes every test, and the real Wrangler refuses to start
(`node: <path>: not found`). Nor does a stand-in fail the way the real program
does: Wrangler's `unstable_startWorker` throws a generic error with the reason
in its `cause`. Where the real program can run in CI, keep a test that runs
it, as `guest-route-parity-wrangler.e2e.ts` does for the guest route
comparison's child.

## Reading TypeScript from a test

TypeScript 7 exports no in-process compiler API: `import ts from "typescript"` gives only `{ version }`. A test that parses source or reads a tsconfig uses the client API, which talks to the native compiler in a child process, and which client works depends on the runtime the test runs under:

| Client | Under `bun test` | Under Vitest (Node) |
|---|---|---|
| `typescript/async` (`await api.createSourceFile(…)`) | Works | Works |
| `typescript/sync` (`api.readConfigFile(…)`) | Throws at `new API()`: it needs Node's child-process stream handles | Works |

Create one `API` per file and close it in `afterAll`: each instance is a process. AST guards come from `typescript/ast/is` (`isCallExpression`, `isStringLiteralLikeNode`), and a node walks with `node.forEachChild(visit)`. To ask which files a program loads, run `node_modules/.bin/tsc -p <dir> --listFilesOnly` (add `--runExternalCode` for an Astro site). `cire/api/tests/routes/tier-gate-pairing.test.ts` (async, under Bun) and `cire/invites/tests/browser-floor.node.test.ts` (sync, under Vitest) are the two shapes.

## Running Tests

```bash
# All tests
bun run test

# Package-specific (run once)
bun run --cwd pulse/api test:run
bun run --cwd osn/api test:run
bun run --cwd osn/client test:run
bun run --cwd osn/auth-ui test:run
bun run --cwd shared/ui test:run          # unit project only
bun run --cwd pulse/db test:run
bun run --cwd zap/api test:run
bun run --cwd zap/db test:run

# Watch mode
bun run --cwd pulse/api test

# The browser tier, per package
bun run --cwd shared/ui test:browser

# The end-to-end suite (boots the stack; stop `bun run dev` first)
bun run test:e2e
bun run test:e2e:repro                     # twice, results.json compared byte for byte
bun run test:e2e:stripe                    # one flow against a Stripe sandbox (needs its key)
bun run test:e2e:perf                      # times the Guests views on a production build

# Mutation testing, cire only, scoped to the lines this branch changed
bun run --cwd cire/host test:mutation --changed
```

`@shared/ui` runs the two-project split — `unit` and `browser` — that
`@cire/host`, `@musubi/social` and `@pulse/web` also run, so its `test` and
`test:run` scripts name `--project unit` and the Chromium tier is the separate
`test:browser` script. `@cire/ui` adds a third project, `astro`
(`cire/ui/vitest.astro.config.ts`, files named `*.astro.test.ts`), which renders
its Astro components with Astro's container API, so a test reads the markup a
site serves; its `test` and `test:run` scripts name `--project unit --project
astro`, and Stryker leaves `astro` out. `@osn/auth-ui` has one plain config and
therefore no `test:browser` to run.

### A test that fails only sometimes

The merge queue tests a pull request on the commit it would land as, often on a
busy runner, and drops the pull request when a check fails there. So CI runs
each test tier once, and when a run of the unit tests, the Scripts tier or a
browser leg fails, [`test-with-retry.sh`](../../scripts/test-with-retry.sh) runs the whole
tier once more. It does so on every event: pull request, merge queue and push
to `main`. The `E2E` job, which runs on pull requests only, does the same
through [`e2e-with-retry.sh`](../../scripts/e2e-with-retry.sh)
([[#The end-to-end suite]]). When the second run passes, the merge desk counts
a flake for each test the job's warning names. When both runs fail, it decides
whether the job runs again and whether the test counts as a flake
([[agent-tooling#Red CI]]).

| Step (`.github/workflows/ci.yml`) | Runs | Each run cut at |
|---|---|---|
| `Build & Test`, "Test" | `bun run test` for every package but `@cire/api`, `@cire/invites` and `@tools/merge-desk` | 8 minutes |
| `Unit tests (@cire/api)` and `Unit tests (@cire/invites)`, "Test" | that package's `test` | 5 minutes |
| `Scripts`, "Test the scripts" | `bun run test:scripts` | 5 minutes |
| `Scripts`, "Test the merge desk" | `bun test ./tools/merge-desk/` | 5 minutes |
| `Browser tests (<leg>)`, "Browser tests" | `turbo run test:browser` with the leg's filters | 7 minutes |

- **Only after a failure.** A run that passes never runs again, and no step
  repeats tests that passed (`--rerun-each`, `--repeats`) or shuffles them
  (`--randomize`). The owner decided that a test runs twice only when it failed
  once, with one exception: the test files a pull request adds or edits
  ([[#Changed tests run several times]]). `deploy-workflows.test.ts` PR3 fails
  when any workflow step carries one of those flags, or when a second step
  runs the repeat script.
- **The whole tier, on new processes.** The second run starts every process
  afresh, so a browser test file gets a new page. Under turbo, each package
  that passed replays from turbo's cache, and only a failed package runs again.
  Never retry a test inside the page it failed in (Vitest's `--retry` or
  `--repeats`): that run starts from what the first left there, such as a
  loaded module, a request route, the pointer or the DOM, and can pass or fail
  for that alone ([[browser-tests#A test run twice in one page]]).
- **A pass on the second run is a flake, and shows.** The step passes with a
  `::warning::` annotation and a section in the job's summary. Both name the
  tier and the lines of the first run's output that name a failing test (bun's
  `(fail)`, Vitest's `FAIL` and `×`), at most 40, with the count. The first
  run's whole output sits above the second's in the step's log. A flake is
  still a bug: fix the test, and never raise its timeout to quiet the warning.
- **Both runs failing** fails the step with the last run's status (124 when
  the run was cut at its limit), and the summary lists the last run's failing
  lines.

`deploy.yml` and `production-release.yml` run their unit steps once, with no
second run.

### An amount or a date in the wrong locale

A test that prints an amount or a date with no locale named takes the machine's. On
the owner's Mac a Vitest run inside the Bash sandbox gets `en-AU` and one outside it
gets `en-US`, so A$3,000 reads `$3,000` in the first and `A$3,000` in the second. A
case can then pass every time in the sandbox and fail in the full run. Expect what the
page's own formatter gives (`formatMinor` in `cire/host`), as a string: a regular
expression built from it holds a `$`, which matches the end of the text.

*Measured 2026-12-26 — `bunx --bun vitest run --project 'unit*'` in `cire/host`, on a
test that prints `Intl.DateTimeFormat().resolvedOptions().locale`, in the sandbox and
outside it.*

### Changed tests run several times

The `Repeat changed tests` job in `ci.yml` runs the test files a pull request
adds or edits several times over, so a test that fails only sometimes stops the
pull request that brings it. It runs on pull requests only, one runner per tier,
and starts nothing when no test file changed.
[`changed-test-files.sh`](../../scripts/changed-test-files.sh) lists the files
and [`repeat-changed-tests.ts`](../../scripts/repeat-changed-tests.ts) runs
them, each run in new processes:

| Tier | Runs | How | Each run cut at |
|---|---|---|---|
| unit | 10 | once alone, then three copies at a time; `@cire/invites` and `tools/oxlint/house` one at a time | 5 minutes |
| browser | 10 | one at a time | 7 minutes |
| E2E flow | 3 | one at a time, a new stack each | 15 minutes |

- **A red run is the branch's to fix**, even when the test was flaky before the
  branch edited its file. Never rerun the job to get it green. The error names
  the test, how many runs failed, and whether it failed only beside copies of
  itself, which points at a shared path, a shared port or a tight time limit.
- **"The stack did not start"** and **"did not build"** are not flakes of the
  test. Read the run's output in the log; a runner fault may be rerun once.
- **A file whose tests never ran is named in a notice**, never counted as a
  pass: D1 and workerd files, which skip themselves outside `test:d1`, are the
  usual case. The job reads each run's report for this, not the file's path. A
  file that ran once and then runs no test fails.
- **Tests with a command of their own are not repeated**, and no notice names
  them: `*.test.sh`, `*.e2e.ts`, `*.slow.ts`, `*.tear.ts`, and the E2E flows
  outside `tools/e2e/tests/flows/`.
- **A failure in a test of auth, sessions, tokens, single-use challenges or
  rate limits may be a race in the code.** Treat it as one first: reproduce it
  locally, file it in the private tracker if the code is at fault, and never
  loosen the assertion. The rule for the model test above holds here too: what
  such a race prints stays out of public text.
- **After ten minutes no new round starts**, and the job says how many ran. A
  file whose run was cut, and a test that failed all of its first four runs or
  more, is not run again. At 25 minutes the script ends itself: a file whose
  first run had not ended fails, and a later round is dropped.
- **It does not see every flake.** A few files make little load, so a time limit
  that breaks only beside the whole suite can still pass here. Three runs catch
  a flow that fails one time in three about 70% of the time.

Run it before a push with `bash scripts/heavy.sh bun scripts/repeat-changed-tests.ts
--tier unit --base origin/main`, once the tests are committed.

### Budgets for tests that spawn processes

A test that spawns a shell or a process for each case in a loop takes one test
per case (`test.each`), so each case has its own budget: one test that loops
over every workflow step spends bun's 5000 ms default on a slow machine.
`deploy-workflows.test.ts` PW10 runs each production Alchemy step as its own
case, and its slowest case takes 0.68 s.

*Measured 2026-11-13 — `bun test scripts/tests/deploy-workflows.test.ts -t PW10 --reporter=junit --reporter-outfile=<file>`, slowest `testcase` time, 11 cases.*

### Budgets for tests that fill a limit

A test that must reach a large limit (10,000 people remembered, say) fills it by
the cheapest public call that reaches the same bound, and makes full requests
only for the entries its assertion names. What the cheap call skips needs a test
of its own: list it, and check each part is covered, before cutting the full
requests. A starved CI runner can take over ten times
as long, so a loop that takes half a second there on a quiet run can outlive
bun's 5000 ms default. Keep the real limit: a smaller one passed in for the test
no longer proves the number that ships. Assert which entries are left, not how
many, so that one entry too few and one too many each fail by name. P6 in
`shared/db-utils/tests/deletion-records-supersede.test.ts` fills the store's
memory through `accepted`, which writes nothing and hashes no ids, so a second P6
case checks the hash against a known answer.

*Measured 2026-12-24 — the test times in the Build & Test logs of CI runs 51603452766 and 51611800146, first run against rerun: a loop of 10,004 full requests took 389–520 ms on the rerun and passed 5000 ms on the first run, where a neighbouring test took 290–313 ms against 18 ms*

## Related

- [[backend-patterns]] -- service and route layer architecture
- [[schema-layers]] -- Elysia TypeBox vs Effect Schema
- [[commands]] -- full CLI reference
- [[devloop-urls]] -- the fixed ports the E2E suite boots on
