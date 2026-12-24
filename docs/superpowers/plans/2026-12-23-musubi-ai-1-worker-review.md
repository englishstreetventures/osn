> Findings on the plan as it stood before 2026-12-23's fixes, so its line numbers are the old plan's. Two passes. No finding was rejected. All are fixed in `2026-12-23-musubi-ai-1-worker.md` but A3, which the plan states as its difference 10 and leaves to the owner. The repository secret in H1 was confirmed to exist (`gh api repos/englishstreetventures/osn/actions/secrets`, names only).

# Attack on `2026-12-23-musubi-ai-1-worker.md`

I read the plan, the spec and phase 2 against `/Users/ac/.work/osn.git/main` at 25cd078dd. I also read:
- the cached SDK (`~/.bun/install/cache/@anthropic-ai/sdk@1.23.0@@@1`)
- the installed Miniflare 4.20260730.0
- Anthropic's, Cloudflare's and GitHub's public docs

I ran two throwaway SQL snippets in an in-memory SQLite 3.55. I ran no build and no repository test, and edited nothing. "Plan:N" is a line of the plan and "Spec:N" a line of the spec.

**Count:** 4 high, 14 medium, 8 low. No critical, because the flag is off and production declares nothing. Fix H1 to H4 before any code is written.

---

## High

### H1. The dev Worker may be given the repository's existing Anthropic key
- **Plan:66** says `ANTHROPIC_API_KEY` is `optional`, "so the stack deploys without it" until the owner adds a key to the `dev` Environment.
- `wiki/shared/dev-environment.md:353-354` records a **repository-level** secret with that name, measured 2026-10-28. I could not check whether it still exists.
- GitHub gives the lowest level precedence when names clash. With no Environment secret, `${{ secrets.ANTHROPIC_API_KEY }}` in `stack-musubi-dev` resolves to the repository one.
- `requireSecrets` then sees a value and uploads it (`shared/infra/src/secrets/require.ts`, `read(name, false)`).
- So a merge would put a key made for something else, perhaps with no spending limit, on this Worker. `health()` would report `keyed: true`, and phase 2 turns the flag on. This bypasses the owner action at Plan:257.
- No workflow reads that repository secret today. `claude.yml:49` uses the OAuth token.
- **Smallest change:** use a name nothing else holds, such as `MUSUBI_AI_ANTHROPIC_KEY`, in the inventory, `deploy.yml`, `env.ts` and Done when. Add a `TIER_VALUE_RULES.dev` entry for its form. Ask the owner to delete the stale repository secret.

### H2. `ORDER BY … kind` spends credits before the plan
- **Plan:84 and :92** say "`kind` puts a plan before credits". The column holds the text `'plan'|'credits'|'included'` (Plan:74), and `'credits' < 'plan'`. I ran it: ascending order returns `credits` first.
- This breaks the approved rule at Spec:49. The allowance does not roll over, so it lapses while the person's prepaid credits are spent.
- **No test catches it.** T4 is the spec's wording, "included AI pays first, then the person's own, then a loan" (Spec:166). Plan before credits (Spec:49) and "the oldest pays first" (Spec:47) are in none of the seventeen tests.
- **Smallest change:** order by an explicit rank, `CASE kind WHEN 'plan' THEN 0 ELSE 1 END`. Extend T4 with a wallet holding both funds, and with two loans whose ids sort opposite to their ages.

### H3. The hold does not compile: `RETURNING … source` names no column
- **Plan:84** returns `source`. `calls` (Plan:78) has no such column, and SQLite's `RETURNING` sees only the inserted table. I ran it: `no such column: source`.
- The value is needed for the `paidBy` answer (Spec:115), for `paid_by` on both metrics (Plan:231), and for the lender's view in `usage`. `permission_id` alone cannot tell "own" from "shared".
- **Smallest change:** add `paid_by 'included'|'own'|'shared'` to `calls`, write it in the hold and return it. Do this before the migration is generated in Task 1.

### H4. `ctx.waitUntil` does not cover a 120-second call, so spend is lost and limits can be avoided
- **Plan:103** promises "The real cost is still charged (`ctx.waitUntil`)", and Plan:33 allows 120,000 ms.
- Cloudflare's Context page says `waitUntil` extends execution "for up to 30 seconds after the response is sent or the client disconnects", then cancels. The repository already relies on that limit (`wiki/osn/sessions.md:115`). The page says "HTTP-triggered"; I found nothing giving an RPC callee longer.
- If the caller leaves with more than 30 s to run, Anthropic bills and `settle` never runs. The hold stops counting after ten minutes (Plan:34), and `tidy` marks the row `expired` with nothing charged.
- That spend is missing from the fund, `free_use`, the daily free cap and the day cap. Anyone who can start a call and drop the connection can repeat it.
- The same hole opens when `settle` fails twice (Plan:240).
- **T13 cannot show it.** I believe local workerd does not enforce the 30-second limit, and the test releases the stand-in quickly.
- **Smallest change:** set the SDK timeout below 30 s in this phase (25,000 ms). `probe` needs no more, and longer features settle it in build 4. Also count `held` for `expired` rows towards the day cap and both free caps, but never towards a person's balance or monthly limit. That keeps Spec:128 and closes the avoidance.

---

## Medium

### M1. The SDK reads more environment variables than the plan forbids, and one logs prompts
- Plan:29 and :239 guard `ANTHROPIC_BASE_URL` alone. The constructor also reads these, even with `apiKey` and `baseURL` passed:
  - `ANTHROPIC_LOG` (`client.mjs:168`)
  - `ANTHROPIC_CUSTOM_HEADERS` (`:183`)
  - `ANTHROPIC_WEBHOOK_SIGNING_KEY` (`:107`)
  - `ANTHROPIC_OPEN_TELEMETRY*` (`internal/tracing.mjs:77-83`), including a content mode
- The billing Worker's flags, which this one copies, include `nodejs_compat_populate_process_env` (`cire/infra/src/billing-worker.ts`), so any var set on the Worker reaches them.
- `ANTHROPIC_LOG=debug` logs the request options, body included, to `console`. `formatRequestDetails` strips only headers. That breaks Plan:27.
- The SDK's own spans are on by default (metadata only), against the attribute list at Plan:230.
- The Review Focus line "nothing in it reads `ANTHROPIC_BASE_URL`" is false as text: `client.mjs:107` holds the read as a default that is not evaluated.
- If `apiKey` is undefined, the client falls through to a default credential chain. Plan:35 turns AI off for a missing limit but says nothing about a missing key.
- **Smallest change:** pass `logLevel: "off"`, `openTelemetry: false` and `webhookKey: null`. Forbid `ANTHROPIC_LOG` and `ANTHROPIC_CUSTOM_HEADERS` on this row. State that no key means `ai_off`, and add that to T16.

### M2. `tools/local-ai` is not a workspace
- The root `workspaces` list names each tool (`package.json:16-29`; `tools/local-billing` at :21). Plan:56 changes that file only for `fmt` and `fmt:check`.
- Without the entry, dependencies are not linked, turbo's filter finds nothing, and the leg's `expect: 13` fails.
- **Smallest change:** add `workspaces` to that row and to Task 2.

### M3. "Scripts as `shared/billing-worker/package.json`" copies a `test:d1` that breaks CI
- That file has `"test:d1": "bun test tests/d1/"`. `@musubi/ai` has no such directory.
- `scripts/tests/deploy-workflows.test.ts:2931-2951` requires the D1 legs to name exactly every workspace with that script.
- **Smallest change:** say "without `test:d1`" in Task 1.

### M4. No task creates `ai-worker.ts`, and Task 2 cannot run without it
- Plan:55 lists `musubi/infra/src/ai-worker.ts`. Tasks 1 to 5 never mention it.
- The runner copied in Task 2 imports its equivalent through a package export (`tools/local-billing/src/bundle.ts` imports `@cire/infra/billing-worker`; `cire/infra/package.json:12-14`). `musubi/infra/package.json` has no `exports` and is not in Modify.
- `entry.ts` is also needed in Task 2 and assigned to no task.
- **Smallest change:** create `ai-worker.ts`, the export and a 404-only `entry.ts` at the start of Task 2.

### M5. The red step in Task 2 proves nothing, and Task 3's done state cannot be reached
- "Every case fails, because the Worker exports no entrypoint" (Plan:159) is one boot failure seen seventeen times. The tests are then locked without any having failed for its own reason. T9's "must fail as not a method" half would pass for the wrong reason.
- Task 3 expects T2 and T10 to pass (Plan:187) before `run` exists (Task 4). T2 calls `run`.
- T10 requires "the call settles, `free_use` grows" (Plan:106), but Task 3's provider step always answers `unavailable`, which charges 0 (Plan:210).
- **Smallest change:** build a skeleton of both classes answering `unavailable` before the red run. Move T2 and T10 to Task 4's gate. In Task 4, remove each guarantee once and record which test goes red: the atomic hold (T3), `waitUntil` (T13), `WHERE outcome = 'open'` (T6), the `free_owner` check (T10).

### M6. Existing tests that must change are not listed, and one is a security guard
The plan names no existing test. These fail:

| Test | Why |
|---|---|
| `musubi/infra/tests/service-binding.test.ts:114-124` (SB4) | Asserts osn-api has **no** service binding on `dev` and `probe` |
| `musubi/infra/tests/stack.test.ts:85`, `:150`, `:169` (K1, K11, K13) | Exact lists of resources, Workers and surfaces |
| `musubi/infra/tests/parity.test.ts:55`, `:83` (K2) | `AI` must join `DEV_ONLY` |
| `scripts/tests/check-migration-orders.test.ts:139` | Needs a named `…: MigrationSources` constant in the declaration, and a row |
| `scripts/tests/deploy-workflows.test.ts:156`, `:2675` | `DEV_HOST_OUTPUT`, and `ALCHEMY_OUTSIDE_INFRA` for `@tools/local-ai` |
| `shared/infra/tests/package.test.ts:291` (PK1) | `shared/infra/turbo.json` must list `musubi/ai/src/**` |
| `shared/observability/tests/redact.test.ts:578` | Exact list of redaction keys |

- **Smallest change:** list them. For SB4, require exactly one service binding on dev and probe, `AI` to `AiAccount`, and keep the assertion that `BILLING` is absent. Do not delete the check.

### M7. No bundle-size check, and an oversized bundle blocks osn-api's dev deploy
- The dev account is on Workers Free: 3 MB per Worker, compressed, source maps included (`wiki/shared/free-tier-limits.md`, Worker size). cire-api has 319,073 bytes left, and most of each bundle is maps.
- This Worker carries Effect, Drizzle and the whole Anthropic client. The existing size test covers osn-api alone (`musubi/infra/tests/bundle.test.ts:38`). The billing Worker has its own (KB3, `cire/infra/tests/bundle.test.ts:233`).
- osn-api waits on this Worker's upload, so a refusal stops osn-api's deploy too.
- **Smallest change:** add KB3's and KB5's equivalents to `musubi/infra/tests/bundle.test.ts`, and measure in Task 2.

### M8. "A few thousand calls" is wrong, and the cost of summing is not bounded by it
- Plan:246 rests on every call costing its hold. A finished call counts `charged`. A `probe` with about 300 tokens in and 100 out costs 80 millionths, so US$5 allows about 62,000 calls a day. `unavailable` calls charge 0 and never reach the cap.
- Each hold reads every one of the day's rows for the day cap alone. After n calls that is about n²/2 rows. At about 3,200 calls it passes 5,000,000 rows, the whole dev account's daily D1 allowance (`free-tier-limits.md:239`), which osn-api and cire-api share.
- `spent(fund)` is not a daily sum. A credits fund or a wedding's included fund sums every call it ever paid for. T3 measures only "1,000 calls today" (Plan:158).
- **Can the design avoid it?** For the day and free caps, yes. They are not balances, so Spec:102 does not require summing. A `day_spend(day, free, amount)` row changed in the hold and settle batches makes each check one read.
- **Smallest change:** correct the number. Have T3 also record a fund with 10,000 old calls. Either add `day_spend`, or say what happens when dev's allowance runs out.

### M9. Deleting a profile leaves its id in three places, and one brings `free_use` back
- `forgetProfile` ends permissions, removes the `free_use` row and clears `calls` (Spec:140).
- `funds.owner_profile` (Plan:74) still names the deleted profile. The next free call on that wedding, by a co-owner, copies it into `calls.free_owner`, and `settle` creates the `free_use` row again. Plan:107 covers only a call already running.
- If `owner_profile` is set to null instead, the owner cap compares with null. It either refuses for ever or, with `COALESCE`, is skipped, which avoids a free limit.
- Ended rows in `permissions` keep `profile_id` and `group_id`, and `calls.permission_id` still points to them. So both `forgetProfile` and the 90-day clearing leave each call linkable to the person.
- **Smallest change:** `forgetProfile` nulls `owner_profile`, and a free fund with no owner refuses until `setIncluded` names one. `forgetProfile` and `forgetGroup` null the ids on ended permissions, or delete them. Extend T10 to search every table for the id.

### M10. `funds.amount` has two writers that disagree
- `setIncluded` sets a total. `addFunds` and `removeFunds` set `amount` to the **sum of `fund_changes`** (Plan:185). The plan does not say `setIncluded` writes a change row.
- `removeFunds({ fund, … })` accepts any fund id and takes no wallet. Called on an included fund, it replaces the total with minus the refund.
- The plan does not say how `addFunds` finds the fund. The only unique index is for included funds (Plan:74). Two first purchases at once can create two `credits` funds. Since one call has one payer, neither may cover a cost their total would. A replayed notice can leave an empty fund behind.
- **Smallest change:** limit both functions to `kind <> 'included'`. Add a unique index on `wallet_id` where `kind = 'credits'`. Derive a plan fund's id from its `source`. T15 asserts the count of `funds` rows as well as `fund_changes`.

### M11. `approve` can meet another wallet's permission
- The unique index is `(product, profile_id)` (Plan:76), without the wallet. "Again: new limit" (Plan:175) suggests an upsert on it. If wallet B approves a profile that wallet A holds, the upsert either changes A's limit or answers success while A goes on paying.
- osn-api should never send this, but this class is where money is protected.
- **Smallest change:** add `WHERE permissions.wallet_id = excluded.wallet_id` to the upsert, answer an error when no row returns, and add the case to T9.

### M12. The two classes are checked in one direction only
- T9 calls `AiAccount` methods on `CireAi` (Plan:157). Nothing checks that `AiAccount` lacks `run`, `setIncluded`, `endLoans` and `forgetGroup`, or that neither class has `addFunds` or `removeFunds`.
- **Smallest change:** T9 calls every method of each class on the other, and both fund functions on both.

### M13. T8 leaves out traces
- Spec:170 says "the database, logs or traces". T8 searches the tables and `logs` (Plan:157). Miniflare's output holds no spans, so nothing proves Plan:27's rule for spans, and M1 shows the SDK makes its own.
- **Smallest change:** collect spans in the test (a stand-in for `ctx.tracing`), or state in the plan that traces are not proved until phase 2 reads dev's.

### M14. `results.json` will not repeat byte for byte
- In T3 either call may win, and "ids replaced by their order of appearance" (Plan:127) does not fix which answer comes first.
- Miniflare's limiter counts per clock minute (`epoch = Math.floor(Date.now() / (period * 1e3))`, then clears). T16's 21 calls can cross a minute, and the 21st is then allowed.
- Tests that back-date rows into "today" or "this month" break near midnight UTC.
- **Smallest change:** sort T3's answers. Start T16's burst only with enough of the minute left. Back-date relative to the UTC day and month start.

---

## Low

- **L1. A missing changeset and Modify row.** Plan:233 edits `shared/observability/src/logger/redact.ts`. That file is not in Modify (Plan:56), and `@shared/observability` is not in the changesets (Plan:226).
- **L2. Done when fails on the plan's own runner.** `git grep -lw ANTHROPIC_API_KEY -- '*/src/*'` (Plan:252) will also match `tools/local-ai/src/`, which must bind the key. Exclude `tools/`.
- **L3. `ended_at` needs a prior state.** Three writers set it and none is said to require `ended_at IS NULL`, so a later ending overwrites the first date. Add the condition.
- **L4. The smoke check can blame the wrong Worker.** `/health/ai` is served by osn-api. If osn-api's check fails and rolls back first, the route is gone and `musubi-ai-dev` is rolled back too. State the order, or check `musubi_ai` before `osn_api`.
- **L5. `whoPays` has no input (Plan:168), so its cost is undefined.** Say it uses `maxInputBytes`, and that a real call may be paid by a different source.
- **L6. The `2_000` allowance has no source (Plan:143).** Anthropic says only that the format prompt raises input "slightly". A low guess puts the real cost above the hold. Take the number from phase 2's real call and mark it as a guess until then.
- **L7. A timeout charges 0 (Plan:210)**, though Anthropic may bill it. Spec:126 allows this. Counting `held` towards the caps, as in H4, bounds it.
- **L8. `tidy` rereads every old row every six hours.** `created_at < cutoff` matches the whole history for ever. Add a partial index on rows that still hold ids.

---

## State written, and who writes it

| State | Writer: prior state expected | Risk |
|---|---|---|
| `calls.outcome` | hold: no row. `settle`: `open`. `tidy`: `open` and over an hour old | `settle` after `tidy` does nothing. Unreachable at a 120 s timeout, except through H4 |
| `permissions.ended_at` | `endLoans`, `endPermission`, `forgetProfile`: not stated. `forgetGroup` and `forgetWallet` delete the row | L3, M9 |
| `funds.amount` | `setIncluded`: any. `addFunds`, `removeFunds`: sum of changes | M10. The first two can overwrite each other |
| `free_use.spent` | `settle` adds while `open`. `forgetProfile` deletes | `settle` can create the row again: M9 |

`settle`'s batch order is right. D1 runs a batch as one transaction, so the `open` check and the update see the same row, and a second `settle` adds nothing.

## Data read at run time

| Data | Who else can write it | When it is false or missing |
|---|---|---|
| `usage`, `stop_reason` from Anthropic | Nobody else | An unknown `stop_reason` (`pause_turn`, `model_context_window_exceeded`, both in the SDK type) has no row in Plan:204-210. Add a default: `unavailable`, charged `usage` |
| `funds.owner_profile`, `free` | cire-api, through `setIncluded` | M9 |
| `group`, `profile`, `asked` | cire-api alone | Trusted by design (Spec:107) |
| Balance, day and month sums | This Worker | Reads grow with no cap: M8 |

## The hold against D1's rules

- **Compound SELECT:** D1 allows 5 terms (`wiki/shared/d1-limits.md`). One arm per source, joined to `funds`, is 3. Splitting plan and credits is exactly 5, with no room left. State "three arms".
- **Bound parameters:** the cap is 100, and Drizzle binds each repeated value again. The plan never counts them. Add an assertion in T3.
- **Ordering:** one `INSERT … SELECT` on one writer does stop two calls taking the same money. The outer `WHERE` also avoids SQLite's `ON CONFLICT` parsing trap.
- **Double counting:** I found no path that counts a hold twice.
- **Spending without a row:** none before the provider is called. After it, H4 is the only one.
- **Charging someone who did not agree:** only M11. H2 charges the right person from the wrong fund.

## Checked and correct

- **Prices:** Haiku 5.5's prices and the 100,000-token threshold match Anthropic's page, and all four worked numbers at Plan:145 are right.
- **Refusals:** the billing table matches Anthropic's page.
- **`schema_enforcement_failed`:** it is documented for models later than Claude 5.5 and is absent from SDK 1.23.0's `StopReason` type. Compare it as a string.
- **SDK auth:** 1.23.0 sends `Authorization: Bearer`, so the stand-in's check is right.
- **`handleRuntimeStdio`** exists in Miniflare 4.20260730.0.
- **Namespace `2108`** is unused.
- **Dev crons:** the dev account holds four or five of its five.
- **Repository citations:** `deploy.yml:245` and `:585`, and `service-binding.ts:40-47`, say what the plan claims. `/health/coordination` is a sound model for `/health/ai`.
- **In-stack binding:** `toBindings` already accepts `workers`, but no caller in the musubi stack passes it. Task 5 has to.
- **Missing rate-limit answer:** the limiter wrapper refuses when the binding throws.

---

# Second attack: the parts of `2026-12-23-musubi-ai-1-worker.md` that changed

I read the plan, the first review, the spec and phase 2 against `/Users/ac/.work/osn.git/main` at 25cd078dd.

I wrote the plan's tables, hold, `settle`, `tidy`, `forgetProfile`, `forgetGroup` and `setIncluded` as SQL and ran them in an in-memory SQLite. I also ran one Miniflare check. Both were in a scratch folder, now deleted. I edited nothing in the repository and ran no build or test there.

"Plan:N" is a line of the plan as it now stands. "Spec:N" is a line of the spec.

**Count: 1 high, 6 medium, 7 low.** The kept totals add up in every order I tried. The high finding is about what the plan tells them to subtract.

---

## High

### A1. A timed-out call is refunded from every limit, so L7 is recorded as fixed but is not
- **Plan:229** charges 0 for "an HTTP error, a timeout, no connection". **Plan:108** then has `settle` add `charged − held` to `day_spend` and `free_use`. For a timeout that is `−held`, so the call leaves no trace in any limit.
- The first review's L7 said Anthropic may bill a timed-out call, and that counting `held` towards the caps bounds it. Plan:25 and Plan:39 do that only for a call that **never settles**. A timeout does settle.
- I ran 500 timed-out calls in a row, each holding 71,000, on one free wedding with the plan's caps. **All 500 were accepted**, and `spent`, `free_spent` and `free_use` all ended at 0. If Anthropic bills them, that is US$35 past a US$5 day cap.
- The provider limit is now 25 seconds, down from 120, so timeouts are more likely. A caller can cause them with an input that makes a long answer.
- The day cap is the only limit on "a bug or abuse" (Spec:130), and this is a way past it.
- I did not confirm whether Anthropic bills an abandoned request. The plan already assumes it can (Plan:38, "A retry could be billed twice").
- **Smallest change:** separate what the payer is charged from what the limits count.
  - When the request was sent and no usage came back (a timeout, a lost connection, an unreadable 200), charge the payer 0 and leave `held` in `day_spend` and `free_use`.
  - Refund the totals only when an HTTP error status came back.
  - Split the Plan:229 row in two, and add the timeout to T7 with both totals asserted.

---

## Medium

### A2. A lost hold takes away an owner's free AI for life, and nothing can give it back
- `free_use` never resets (Spec:97), so "stays for good" (Plan:25, :110) means for ever there. For `day_spend` it means until midnight UTC.
- Only `settle` lowers `free_use`, and only while the row is `open`. Once `tidy` marks the row `expired`, no writer can correct it.
- With `AI_FREE_OWNER_CAP` at 200,000 and a feature that holds 71,000, two lost holds were enough. The third call was refused, and was still refused a year later. For `probe` (at most 912 a hold) it takes about 219.
- 71,000 is my example: about 102,000 tokens in and 8,000 out at Haiku's higher rate.
- A crash, a CPU limit or a D1 failure after the hold causes this, not the owner. The ten-minute rule (Spec:128) exists to prevent this kind of lock, and a free wedding does not get its benefit.
- **Smallest change:** in `tidy`'s batch, subtract `held` from `free_use` for each row it expires, while the row is `open`. Leave `day_spend` alone, so the daily caps still bound anyone who can cause losses. Keep A1's timeouts in both totals, because a caller can cause those on purpose.

### A3. After 90 days the cleared ids can still be recovered through `fund_id`
- Plan:204 clears four ids and keeps `fund_id`. Spec:103 says the call "loses its profile and group ids".
- For an `included` call, `fund_id` leads to `funds.group_id`, the wedding. For an `own` call, it leads to the wallet, whose live permission names the profile.
- I cleared the four ids and joined. The query returned the wedding for the first call and the person's profile for the second.
- M9 raised this same link for `permission_id`. The plan closed that one and left this one, so M9 is only partly fixed. T14 checks columns, so it will pass.
- Balances do need `fund_id`, so it cannot simply be cleared.
- **Smallest change:** list this as a tenth difference from the spec, and say it in `data-map.md` and `retention.md`: the link lasts until the wedding or account goes.
- **The fuller fix, for the owner to choose:** `tidy` folds old charges into a settled amount on the fund and clears `fund_id`. That also stops the sum in Plan:278 from growing, but it bends Spec:102.

### A4. Task 1's gate cannot pass
- Plan:164 adds `musubi/ai/migrations` to `ALCHEMY_DIRS`, and Plan:165 requires `bun run test:scripts` to pass.
- `scripts/tests/check-migration-orders.test.ts:138-154` compares `ALCHEMY_DIRS` with four constants read from the stacks' `declaration.ts` files. The matching `MUSUBI_AI_DB_MIGRATIONS` and its row arrive in Task 5 (Plan:244).
- The `LIVE_DIRS` change breaks the same file a second way. Its fixture creates five named directories (`:171-177`), and the command calls `listMigrations` on every live directory (`scripts/check-migration-orders.ts:175-186`). That reads the directory with `readdirSync`, which throws when it is missing. The case expecting exit 0 will fail.
- **Smallest change:** move the constant, its row and the fixture directory into Task 1, or move all three directory-list edits to Task 5. Add the fixture to the table at Plan:244 either way.

### A5. Task 2's and Task 3's gates cannot be met with the files that exist then
- **Task 2** (Plan:176) wants every case to fail "on its own assertion".
  - Plan:202 has the tests call `addFunds` and `removeFunds` from `accounts.ts`, which arrives in Task 3.
  - T8's span test imports `run` (Plan:141), which arrives in Task 4.
  - The skeleton (Plan:173) has neither, so those files fail at import. That is the shared failure M5 was meant to remove.
- **Task 3** (Plan:206) wants T15 to pass through `whoPays`.
  - `whoPays` prices the call "at the feature's largest input" (Plan:185).
  - `features.ts` and `probe` arrive in Task 4 (Plan:210-219).
- **Smallest change:** the skeleton also exports stub `addFunds`, `removeFunds` and `run`. Move `features.ts` with `probe` to Task 3. Name the task that creates `env.ts`, `runtime.ts` and `metrics.ts`, since none does.

### A6. Two of Task 4's five break-it checks do not test what they name, and no case settles twice
- **`WHERE outcome = 'open'` (T6):** a repeated `callId` is refused by the hold, so it never reaches `settle`. I removed the condition and repeated a `callId`: the totals and the charge did not change, so T6 stays green.
- A second settle, and a settle after `tidy`, are the two orders this condition protects. None of the seventeen cases covers either.
- **`UPDATE` rather than upsert (T10):** `forgetProfile` has already set `calls.free_owner` to null.
  - A plain upsert fails with `NOT NULL constraint failed: free_use.profile_id`, so T10 goes red because the settle broke, not because a row came back.
  - An upsert that skips null owners inserts nothing, so T10 stays green.
- The `waitUntil` check (T13) is sound. In Miniflare, a call whose caller had left finished with `waitUntil` and was cancelled without it.
- **Smallest change:** T6 also calls `settle` a second time over the D1 handle with a different charge. T14 calls it after `tidy`. Both assert the totals. For T10, break the clearing of `calls.free_owner` and the `UPDATE` together, or drop that check.

### A7. The list of existing tests that must change is still short, so M6 is only partly fixed
Adding the `musubi_ai` surface (Plan:252) also breaks these exact lists, and Plan:237-247 names none of them:

| Test | Holds |
|---|---|
| `scripts/tests/deploy-surfaces.test.ts:38-52` | All eleven surfaces, and `toBe(11)` |
| `scripts/tests/deploy-surfaces.test.ts:81-97` (DS1) | Each surface's production job, `"none"` included |
| `scripts/tests/deploy-surfaces.cli.test.ts:67`, compared at `:103`, `:141`, `:304` | `DEV_KEYS`, in order |
| `scripts/tests/check-migration-orders.test.ts:171-177` | The fixture directories (A4) |

- `test:scripts` in Task 5 will catch them. But the plan says "weaken none", and a builder who meets them unlisted has no instruction.
- **Smallest change:** add the four rows. I did not run the suite, so treat this as a minimum.

---

## Low

- **B1. Two live plan periods are spent in no fixed order.** Plan:92 orders by `source, granted_at, permission_id, fund_rank`, and two plan funds of one wallet tie on all four. When I ran it, the one ending **later** was spent first, so the earlier allowance would lapse. A plan change mid-period could cause this. Add `ends_at`, then the fund id, to the order.
- **B2. The plan does not say what `run` does when `hold` throws.** If D1 committed and the answer was lost, the row stays `open` and its hold stays in the totals.
  - Retrying with the same `attempt` adds the hold a second time: a hold of 1,000 left 2,000 in all three totals.
  - Retrying with a new one answers `duplicate`.
  - State that a hold is never retried, and that on a throw `run` calls `settle` with 0, which does nothing if no row exists.
- **B3. Permissions that ended earlier may keep their ids.** Plan:204 clears ids "on them", meaning the ones it has just ended, and Plan:202 makes every writer of `ended_at` require it to be null. Written as one `UPDATE … WHERE ended_at IS NULL`, a loan ended last month keeps a deleted person's id. Say it clears every row with that profile or group, ended or not. Give T10 a loan that had already ended.
- **B4. A cleared loan looks like an approval.** `permissions` has no kind column; a loan is a row with a group (Spec:96). Once `forgetGroup` nulls `group_id`, `usage` cannot tell it from an ended approval of Cire. Add a `loan` flag, or leave cleared rows out of `usage`.
- **B5. A repeated `lend` is not defined.** Plan:193 is silent, while `approve` says "again: new limit". The unique index `(wallet_id, product, group_id)` ignores the profile, so a person with two profiles in one wedding meets their other profile's loan. If it is updated in place, the loan ends when the wrong profile leaves. Say what it answers: a new limit for the same profile, `bad_request` for another.
- **B6. L4's fault has moved, not gone.** `/health/ai` is served by osn-api, and Plan:252 now checks it first.
  - If the new osn-api answers wrongly, the check rolls back `musubi-ai-dev`, which is sound (`scripts/smoke-check.ts:1250-1257`).
  - Then osn-api's own check fails too.
  - Check osn-api first, and run the `musubi_ai` step only when `steps.smoke_osn_api.outcome == 'success'`.
- **B7. Task 2 locks new cases in a file the suite already has.** Plan:175-176 adds to `musubi/infra/tests/bundle.test.ts`, then says "Commit and lock". `wiki/conventions/testing-patterns.md` §Locked tests says to put locked tests in files of their own, because a lock also holds the old cases. The size measured then is also the skeleton's, without the SDK or Drizzle. Use a new file, and record the size again after Task 4.

---

## What holds, and how I checked

**1. The kept totals.** I ran 3,000 random sequences of 60 steps each across a UTC midnight. They mixed these events:
- holds, repeated `callId`s, settles, second settles and `tidy`
- `forgetProfile` and `forgetGroup`
- `setIncluded` raised, lowered, switched either way, and with the owner changed mid-call

After every step I compared `day_spend` and `free_use` with a separate count. **There were no mismatches**, and `free_spent` never went below zero. By reading:

| Event | Result |
|---|---|
| Owner changed mid-call | The old owner keeps the charge, which is right |
| `free` switched mid-call | The call keeps the flag it was held with |
| `forgetWallet` mid-call | It touches neither total, and `calls` has no foreign key to block it |
| A call that crosses midnight | It settles against its own day |

The errors left are A1 (too low), and A2 and B2 (too high).

**2. Candidate selection.** Run with one call at a time, the order was:
- included, own plan, own credits
- the oldest loan's plan, then its credits
- the newer loan's plan, then its credits
- refused

The two loans' ids sorted opposite to their ages. An unasked call used included AI only. Monthly limits passed on to the next source. The day cap refused and wrote no total. This matches Spec:47-49, apart from B1.

**3. Holds that never settle.** After ten minutes the balance and the monthly limit were free again, and the day total stayed. I found no way for a caller to leave a hold open by hanging up. The SDK's timeout covers reading the body as well as the headers (`client.mjs:667-669`, `:801`; `internal/parse.mjs:100`), so 25 seconds is a real limit.

**4. Cleared ids.**
- The monthly limit needs `permission_id` for at most 31 days, and `tidy` clears it at 90.
- `forgetProfile` and `forgetGroup` leave `permission_id` alone.
- `usage` can still find a wallet's calls through `fund_id`.
- `settle` finds its row by `callId`, and `forgetGroup` leaves `free_owner`, so a deleted wedding's spending still counts.

**5. Task order.** Apart from A4 to A6, each gate can be met where it stands. T9 can pass in Task 3.

**6. The 26 findings.**

| State | Findings |
|---|---|
| Not fixed | L7 (A1) |
| Partly fixed | M5 (A5, A6), M6 (A7), M9 (A3), L4 (B6) |
| Closed in the plan's text | The other 21 |

H4's own case, a caller who hangs up, is closed. A1 is the gap beside it.
