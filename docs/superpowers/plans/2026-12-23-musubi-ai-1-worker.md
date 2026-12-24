# Musubi AI, phase 1: the Worker, its ledger and its limits — Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. `orchestrate` dispatches the builder, which runs `new-feat` against this plan, and `prep-pr` at the end.

**Goal:** `@musubi/ai` runs on dev behind a flag that is off: it checks who is paying, holds the money, calls Claude, charges the real cost, and passes the spec's twelve tests on workerd and D1.

**Architecture:** One Worker with two `WorkerEntrypoint` classes and no public route, deployed by the musubi stack with its own D1. The ledger is one `INSERT … SELECT` that picks the payer and holds the money together. Tests run the bundle the stack deploys, in Miniflare, against a stand-in for Anthropic.

**Tech Stack:** Effect 4.1.7, Drizzle 1.0.0-rc.6, D1, `@anthropic-ai/sdk` 1.23.0, Miniflare, Alchemy.

**Spec:** `docs/superpowers/specs/2026-12-22-musubi-ai-worker-design.md` (approved 2026-12-23). **Issue:** englishstreetventures/osn#2771 (complexity 5). **Base:** origin/main; facts read at 44e82bfe8.

**Status:** the owner approved this plan on 2026-12-23.

## Where this plan differs from the spec

Each is this plan's call, for the owner to correct.

1. **Build 1 is two phases.** The cire and musubi dev stack jobs run side by side (`deploy.yml:245`, `:585`), and a binding to a Worker another stack has not deployed fails the plan (`shared/infra/src/service-binding.ts:40-47`). So the Worker lands first, and cire-api binds it in phase 2, with the spec's last check: one real call.
2. **The Worker has no cron.** The dev account may hold five triggers and holds four or five (`wiki/shared/free-tier-limits.md:82`). osn-api's six-hourly run calls `AiAccount.tidy()` instead.
3. **One more error, `bad_request`,** for an unknown feature or a malformed call. That is a bug in the caller, and nothing is charged.
4. **One test feature, `probe`,** allowed only while `OSN_ENV` is `dev` or `local`. It uses `claude-haiku-5-5` because it only proves the connection. The five real features choose their models in build 4.
5. **All twelve tests run on the D1 tier,** not test 3 alone, since they run the real bundle there.
6. **The day's and the free limits are kept totals,** in `free_use` and a seventh table, `day_spend`, changed in the same batch as the call. They are not balances, so the spec's rule against a kept balance holds. Summing them would read every one of the day's calls on each hold: about 3,200 calls would use up the five million rows a day the whole dev account may read.
7. **A call whose real cost we never learn still counts towards the day's and the free limits,** at its held amount, though the payer is charged nothing. That is a timeout, a lost connection or an answer we cannot read. Anthropic may bill it, and a caller could cause it on purpose. A Worker that stops mid-call counts towards the day's limits only: `tidy` gives the hold back to the owner's lifetime free limit, since a crash is not the owner's doing. The most that can cost is one day's `AI_FREE_DAILY_CAP`.
8. **The provider gets 25 seconds,** because Cloudflare stops a Worker 30 seconds after its caller leaves. A feature that needs longer settles how in its own spec.
9. **The key is named `MUSUBI_AI_ANTHROPIC_KEY`.** The repository already holds a secret called `ANTHROPIC_API_KEY`, set 2025-12-23 and read by no workflow. Under that name the first deploy would put it on this Worker before the owner had added one with a spending limit.

10. **After 90 days a call can still be traced to a wedding or a wallet through its fund.** The call loses its profile and group ids, as the spec says, but the balance is summed by `fund_id`. The link goes when the wedding or the account does. The other way is for `tidy` to fold old charges into a settled amount on the fund, which would keep a second number the spec rules out for balances. **The owner accepted this on 2026-12-23**: a call may be traced through its fund until the wedding or the account is deleted.

11. **The script that adds funds on dev** is not built in this phase; the phase 2 outline holds it.

## Global Constraints

- No prompt or answer text in a table, log line, span, metric or error. A provider error logs its `status` and `type`, never its `message`.
- Amounts are whole millionths of a US dollar. Prices are held as millionths per million tokens (Haiku input `100_000`), and one call's cost is rounded up once, at the end.
- `MUSUBI_AI_ANTHROPIC_KEY` is read by `@musubi/ai` alone, and the inventory forbids it on every other Worker. It forbids `ANTHROPIC_BASE_URL`, `ANTHROPIC_LOG`, `ANTHROPIC_CUSTOM_HEADERS` and `ANTHROPIC_API_KEY` on this one: the SDK reads each from the environment, and `ANTHROPIC_LOG=debug` prints request bodies.
- No key means AI is off (`ai_off`), as a missing limit does. The client is never built without one, because the SDK would then look for other credentials.
- The provider is sent the feature's input and nothing that names a profile, wallet, account or wedding.
- Cire never receives a wallet id. osn-api never sends an account id.
- A call over a binding never throws. It answers `{ ok: true, … }` or `{ ok: false, error }`.
- SDK client: `apiKey`, `baseURL: "https://api.anthropic.com"`, `maxRetries: 0`, `timeout: 25_000`, `logLevel: "off"`, `openTelemetry: false` and `webhookKey: null`, all passed explicitly. A retry could be billed twice.
- A hold counts against a balance and a monthly limit for 600,000 ms, and towards the day's and the free limits until it settles, or until `tidy` expires it for the lifetime free limit. Rate limit: 20 calls a minute per profile. Ids leave `calls` after 90 days.
- A missing or malformed limit turns AI off. No limit has a default in code.
- Production declares nothing in this phase: no Worker, database, secret or binding.
- `@anthropic-ai/sdk` is pinned at 1.23.0 (published 2026-12-18; 1.24.0 is inside the three-day wait in `bunfig.toml:4`).

## Files

| Path | Holds |
|---|---|
| `musubi/ai/src/entry.ts` | `CireAi`, `AiAccount`, and a default export that answers 404. The one module importing `cloudflare:workers` |
| `musubi/ai/src/env.ts` | `Env`, and `configOf(env)`: the flag, the three limits, the key |
| `musubi/ai/src/runtime.ts` | The one `ManagedRuntime`, as `shared/billing-worker/src/runtime.ts` |
| `musubi/ai/src/db/schema.ts`, `migrations/`, `drizzle.config.ts` | Seven tables |
| `musubi/ai/src/price.ts` | Model prices, `highestCost`, `costOf` |
| `musubi/ai/src/features.ts` | The feature registry; `probe` |
| `musubi/ai/src/ledger.ts` | `hold`, `settle`, `whoPays` |
| `musubi/ai/src/accounts.ts` | Wallets, permissions, funds, included AI, endings, `tidy` |
| `musubi/ai/src/provider.ts` | The one Anthropic call |
| `musubi/ai/src/run.ts` | `run`, in the spec's order |
| `musubi/ai/src/metrics.ts` | Two counters |
| `tools/local-ai/` | `@tools/local-ai`: the deployed bundle in Miniflare, the stand-in, a caller Worker, the tests. Copy `tools/local-billing` (`src/bundle.ts`, `src/runner.ts`, `src/outbound.ts`, `tests/d1/support/boot.ts`) |
| `musubi/infra/src/ai-worker.ts` | `AI_WORKER_COMPATIBILITY`, `AI_WORKER_BUILD`, as `cire/infra/src/billing-worker.ts`, exported from `musubi/infra/package.json` as `cire/infra/package.json:12-14` does |
| Modify | `musubi/infra/{alchemy.run.ts,package.json,src/declaration.ts}`, `shared/infra/src/{secrets/inventory,stacks,service-binding}.ts`, `shared/infra/turbo.json` (`musubi/ai/src/**`), `shared/observability/src/logger/redact.ts`, `osn/api/src/{worker-app,index,app}.ts`, a new `osn/api/src/routes/health-ai.ts`, `scripts/{deploy-surfaces,smoke-check,check-migration-orders,guard-migration-history}.ts`, `.github/workflows/{ci,deploy}.yml`, root `package.json` (`workspaces`, which names each tool, `fmt`, `fmt:check`) |

## Config values and who reads them

| Value | Set in | Read by |
|---|---|---|
| `AI_ENABLED` = `"false"` | `musubi/infra/src/declaration.ts` | `env.ts` `configOf`; only `"true"` is on |
| `AI_DAILY_CAP` = `"5000000"` (US$5) | same | `configOf` → `hold` |
| `AI_FREE_DAILY_CAP` = `"1000000"`, `AI_FREE_OWNER_CAP` = `"200000"` | same | `configOf` → `hold`. Dev test values; the owner sets the real ones in build 3 |
| `OSN_ENV` = `"dev"` | same | `features.ts`, to allow `probe` |
| `MUSUBI_AI_ANTHROPIC_KEY` | dev GitHub Environment, by the owner; its form in `TIER_VALUE_RULES.dev` | `configOf` → `provider.ts`. Listed `optional`, so the stack deploys without it; `requireSecrets` would fail the whole musubi stack on a missing required one |
| `RL_AI_PROFILE_20_60`, namespace `2108` | `declaration.ts` | `run.ts`, through `createWorkersRateLimiter` |

## Tables

`amount`, `held`, `charged` and `counted` are integers. Every `*_at`, and `as_of`, is epoch milliseconds.

- `wallets(id PK, created_at)`
- `funds(id PK, kind 'plan'|'credits'|'included', wallet_id → wallets CASCADE, product, group_id, amount, starts_at, ends_at, free, owner_profile, as_of, created_at)`. A CHECK holds that `included` has a group and no wallet, and the others the reverse; another, that a plan has both dates, in order, and the others none. Unique `(product, group_id)` where included; unique `(wallet_id)` where credits, so a wallet has one credits fund. Indexes: `(wallet_id)`, `(owner_profile)`. Every fund's id is random, because `calls.fund_id` outlives the account and must not lead back to an invoice. A notice sent twice finds the same fund through `fund_changes.source`, which goes with the wallet. `owner_profile` may be null; a `free` fund without one pays for nothing until `setIncluded` names an owner. `as_of` is when an included fund's state was read, and null on the others.
- `fund_changes(source PK, fund_id → funds CASCADE, amount, created_at)`, for plan and credits funds alone. Index: `(fund_id)`. `setIncluded` is the only writer of an included fund's `amount`.
- `permissions(id PK, wallet_id → wallets CASCADE, product, loan, profile_id, group_id, monthly_limit, created_at, ended_at)`. `loan` is 0 or 1, so a loan whose group id was cleared still reads as a loan. `profile_id`, and a loan's `group_id`, may be null only once ended (a CHECK). Unique `(product, profile_id)` where it is no loan and has not ended; unique `(wallet_id, product, group_id)` where it is a loan and has not ended. Indexes: `(wallet_id)`, `(group_id)`, `(profile_id)`.
- `free_use(product, profile_id, spent, PK(product, profile_id))`
- `day_spend(day PK, spent, free_spent)`, `day` being `created_at / 86_400_000`
- `calls(product, call_id, PK(product, call_id), attempt, paid_by 'included'|'own'|'shared', feature, model, profile_id, group_id, fund_id, permission_id, free, free_owner, held, charged, counted, input_tokens, output_tokens, outcome 'open'|'ok'|'declined'|'unavailable'|'expired', created_at)`. `attempt` is random, one per hold. `counted` is what the day's total keeps for the call: `held` until it settles, and still `held` when it expires. Indexes: `(fund_id, created_at)`; `(created_at)` where `outcome = 'open'`; `(created_at)` where any id is still set; and `(permission_id, created_at)`, `(group_id)`, `(profile_id)` and `(free_owner)`, each where its first column is not null. No foreign key to `funds` or `permissions`: a call outlives both.

## The hold

`spent(rows)` is the sum of `charged`, or of `held` for an `open` row younger than 600,000 ms, else 0. It is used for a fund and for a permission's month, never for the day's or the free limits, which read one row each.

One batch, so all of it happens or none:

1. `INSERT INTO calls … WITH day, included, own, shared SELECT … FROM (included UNION ALL own UNION ALL shared) ORDER BY source, granted_at, permission_id, fund_rank, ends_at, fund_id LIMIT 1 ON CONFLICT DO NOTHING RETURNING paid_by`. `RETURNING` sees the columns of `calls` alone.
2. Add `held` to today's `day_spend` (`spent`, and `free_spent` for a free call), selecting from `calls` by `product`, `call_id` and this hold's `attempt`. A refused or repeated call has no such row, so it adds nothing.
3. The same for the `free_owner`'s `free_use`. This is the only statement that may create a `free_use` row.

Four steps, each a `MATERIALIZED` CTE. `day` holds one row while the day's cap has room, and each source below, only where the cost fits, runs while `day` has a row and no earlier source has one. A step is skipped only when an earlier one can pay, by every rule in the table, and never because one exists: an empty fund leaves the call to the next source. The two tests come first in each `WHERE`, because SQLite would sum the calls before a later one. `whoPays` runs the same steps.

| Source | What | `paid_by` | Must hold |
|---|---|---|---|
| 1 | The group's `included` fund | `included` | `amount − spent(fund) ≥ cost`. If `free`: `owner_profile` is set, its `free_use.spent` plus cost ≤ `AI_FREE_OWNER_CAP`, and today's `free_spent` plus cost ≤ `AI_FREE_DAILY_CAP` |
| 2 | The profile's own permission: plan, then credits | `own` | `asked`; the permission has not ended; its calls this UTC month plus cost ≤ `monthly_limit`; the fund is in its dates and covers the cost |
| 3 | Loans to the group, oldest first: each one's plan, then its credits | `shared` | As source 2, for the loan |

`granted_at` is the permission's `created_at`. `fund_rank` is `CASE kind WHEN 'plan' THEN 0 ELSE 1 END`, because the words themselves sort `credits` first. So the oldest loan's credits come before a newer loan's plan, and of two live plan periods the one that ends first is spent first. The day cap is today's `spent` plus cost ≤ `AI_DAILY_CAP`.

No row back means a refusal. A second, read-only query names it, in this order: the call exists → `duplicate`; the day cap → `ai_off`; no source at all → `no_payer`; otherwise `limit_reached`.

A hold is never retried: the first try may have been written although its answer was lost, and a second would count it twice. When `hold` throws, `run` calls `settle` with its own `attempt`, 0 and 0, which does nothing if that hold wrote no row, and answers `unavailable`.

`settle(product, callId, attempt, charged, counted)` is one batch, and every statement in it matches `attempt` as well as the call. Without that, a repeated `callId` whose hold throws would close the first call's row at no charge while that call still runs. `charged` is what the payer pays, and `counted` is what the limits keep: the same number, except when the cost is unknown (§The model call), where they are 0 and `held`. First it adds `counted − held` to the `day_spend` row of the call's own day, and to `free_use` for a free call, each only while the call's row is `open`. Both are an `UPDATE`, never an insert, so a deleted profile's `free_use` stays gone. Then it updates the row `WHERE outcome = 'open'`. So a second settle, or one after `tidy`, adds nothing. Last it reads the row back: when the row does not hold this settlement, `run` counts no spend and logs an error with the outcome and the cost. A retried settle that had landed holds it, and logs nothing.

`tidy` marks a row `expired` only while it is `open` and over an hour old. In the same batch, and first, it takes `held` off `free_use` for each such free call. `day_spend` stays as it is. The ids of calls over 90 days old are cleared after that batch, never an open call's, 500 at a time and at most 2,500 in a run.

## Invariants

| Event | Expected | Test |
|---|---|---|
| Two calls at once, money for one | One runs, one `limit_reached`, one request reaches the stand-in | T3 |
| The caller goes away mid-call | The real cost is still charged (`ctx.waitUntil`) | T13 |
| The Worker stops mid-call | The balance and monthly limit are free again after ten minutes, that day's limits still count the hold, and `tidy` marks the row `expired` and gives it back to `free_use` | T14 |
| A `callId` is repeated while its first call runs, and `settle` is called for the repeat | `duplicate`; the first call's row and both totals are unchanged, and it settles at its real cost | T6 |
| Calls time out again and again | Each costs the payer nothing and counts at its held amount, so the day's cap stops them | T7 |
| A loan ends while its call runs | That call finishes and is charged; the next is refused | T5 |
| A wedding is deleted while its call runs | The call settles, `free_use` grows, no included fund returns | T10 |
| A profile is deleted while its free call runs | The call settles and `free_use` stays gone | T10 |
| A co-owner runs a free call after the owner's profile is deleted | Included AI refuses until `setIncluded` names an owner, and no `free_use` row returns | T10 |
| A wallet approves a profile another wallet holds | `bad_request`, and the first wallet's permission and limit are unchanged | T9 |
| A purchase notice arrives twice | One `fund_changes` row, the amount added once | T15 |
| A refund larger than what is left | The fund covers nothing, and other funds still pay | T15 |
| A new month starts | A loan at its limit pays again | T5 |
| `setIncluded` arrives after one that read a later state | Nothing changes, and it answers `{ ok: true }` | `included.test.ts` |
| `setIncluded` repeated, raised, lowered | No change; more to spend and limits lifted; less to spend, never below what was spent | T12 |

## Failure modes tested in isolation

`price.ts` alone (`musubi/ai/tests/price.test.ts`), because a wrong price is silent and the stand-in would repeat it:

1. A prompt over 100,000 tokens is charged at Haiku's lower rate.
2. Two sub-millionth parts are each rounded up.
3. `highestCost` uses the lower rate while the byte count is over the threshold.

Everything else is reached through the bundle.

## Tests on workerd (`tools/local-ai/tests/d1/`)

T1 to T12 are the spec's list, in its order and wording, with these additions. **T3** also records `rows_read` for a hold with 1,000 calls today, and for one whose fund paid 10,000 old calls, and asserts the hold binds fewer than 100 parameters. **T4** also covers a wallet with a plan and credits, and two loans whose ids sort opposite to their ages. **T6** also settles an open call under another `attempt`, and a finished call a second time, over the D1 handle and with another charge, and **T14** settles a call `tidy` has expired; both assert the totals. **T7** covers an HTTP error, which gives the hold back to every limit, and a timeout, which does not. **T9** calls every method of each class on the other, and `addFunds` and `removeFunds` on both. **T10** searches every column of every table for the deleted id, and holds a loan that had ended before the deletion. **T8**'s spans are read in `tools/local-ai/tests/d1/spans.test.ts`, which imports `run` and follows `cire/api/tests/test-helpers/capture-spans.ts`, since Miniflare's output holds no spans. Three more come from the input classes the spec implies: **T13** the caller goes away; **T14** holds expire, and `tidy` clears ids past 90 days; **T15** fund changes. **T16** covers each refusal that costs nothing: flag off, a missing limit, a missing key, over the size limit, the 21st call in a minute, an unknown feature, malformed input. **T17** covers answers that are not used: a refusal that is billed and one that is not, a cut-off answer, output that does not match, a `stop_reason` the code does not know, and a real cost above its hold.

Time is moved by back-dating rows through Miniflare's D1 handle, relative to the start of the UTC day or month, never by a clock in the product. T16's burst starts only with 20 seconds or more left in the clock minute, which is how Miniflare's limiter counts. T3's two answers are sorted before they are recorded, since either call may win. Every case appends its call answers, table rows and stand-in requests to `e2e-artifacts/musubi-ai/results.json`, with ids replaced by their order of appearance and times left out, so two runs give the same file.

---

### Task 1: The package, its tables and its prices

**Produces:**

```ts
// price.ts
export type ModelId = "claude-haiku-5-5";
export interface Usage { readonly inputTokens: number; readonly outputTokens: number }
export const costOf: (model: ModelId, usage: Usage) => number;
export const highestCost: (model: ModelId, inputBytes: number, maxOutputTokens: number) => number;
```

Haiku 5.5: input `100_000`, output `500_000`; for a prompt over 100,000 tokens, `500_000` and `2_500_000`. `highestCost` counts one token per byte plus `2_000`, because a JSON output format adds a system prompt of the provider's own, which is billed. The `2_000` is a guess until phase 2's real call measures it. A cost above its hold is charged and logged, so a low guess is seen.

- [ ] Write `musubi/ai/tests/price.test.ts`, one test per listed failure: `costOf("claude-haiku-5-5", { inputTokens: 3, outputTokens: 1 })` is `1`; `{ inputTokens: 100_000, outputTokens: 0 }` is `10_000`; `{ inputTokens: 100_001, outputTokens: 0 }` is `50_001`; `highestCost("claude-haiku-5-5", 98_001, 100)` is `50_251`.
- [ ] Run `bun run --cwd musubi/ai test:run`: fails, no module. Commit the tests, and lock them in `NEW-FEAT.md`.
- [ ] Create the package (`"version": "0.0.0"`, scripts as `shared/billing-worker/package.json` without `test:d1`: `deploy-workflows.test.ts:2931` wants every workspace with that script on a CI leg), the schema and `price.ts`. `bun add @anthropic-ai/sdk@1.23.0 --exact --cwd musubi/ai`. Generate the migration with `db:generate`.
- [ ] Copy `shared/billing-worker/tests/db/ddl-lockstep.test.ts`. The lists of migration directories change in Task 5, with the constant they are checked against.
- [ ] Run the package's tests: pass. Commit.

### Task 2: The local runner and the seventeen tests

**Produces:** `startLocalAi(options): Promise<LocalAi>` with `cire.call(method, ...args)` and `account.call(method, ...args)` through a caller Worker holding one binding to each entrypoint; `provider.next(reply)`, `provider.requests`; `db` (the D1 handle); `logs` (the Worker's own output, from Miniflare's `handleRuntimeStdio`); `stop()`.

The stand-in answers `POST https://api.anthropic.com/v1/messages` with the test's key as a bearer token, 401 without it, and 502 for any other address, as `tools/local-billing/src/outbound.ts` does for Stripe. It can answer, refuse, stop at the limit, answer 529, hang until the timeout, or wait for the test's go-ahead.

- [ ] First a skeleton that boots: `env.ts`, `runtime.ts`, and `entry.ts` with both classes, every method in Task 3's list answering `{ ok: false, error: "unavailable" }`; stubs of `run`, `settle`, `addFunds` and `removeFunds` that do the same, so every test file loads; `ai-worker.ts` and its export; `tools/local-ai` in the root `workspaces`; and `tools/local-ai/turbo.json`, which declares the artifact as `tools/local-billing`'s does.
- [ ] Write the runner, the stand-in and T1 to T17. Miniflare's `ratelimits` entry needs a `namespace_id`. For T8, send a marker string in the input and another in the answer, then search every column of every table and all of `logs` for both. For T9, a method of the other class must fail as not a method, and no `CireAi` answer may hold a wallet id.
- [ ] Test the bundle's size and settings in a new file, `musubi/infra/tests/ai-bundle.test.ts` (a lock on `bundle.test.ts` would hold its old cases too), as KB3 and KB5 in `cire/infra/tests/bundle.test.ts`: dev allows 3 MB compressed, maps included, and a refused upload stops osn-api's deploy too.
- [ ] Run `bun run --cwd tools/local-ai test:d1`: the Worker boots, and every case fails on its own assertion. A case that passes against the skeleton proves nothing: strengthen it. Commit and lock.

### Task 3: The ledger, accounts and the feature registry

**Consumes:** Task 1's schema. **Produces:** `hold`, `settle` and `whoPays` (above), and the methods below.

```ts
// CireAi, product "cire" fixed by the class
run(i: { callId: string; profile: string; group: string; feature: string; input: unknown; asked: boolean })
whoPays(i: { profile: string; group: string; feature: string; asked: boolean })  // { ok: true; paidBy }, priced at the feature's largest input, so a call may still be paid by another source
setIncluded(i: { group: string; amount: number; owner: string; free: boolean; asOf?: number })
// asOf: when the caller read the state it sends; an older one than the fund holds changes nothing, and one over a minute ahead is refused. Cire always sends it
endLoans(i: { group: string; profile?: string })   // with a profile, that lender's; without, all
forgetGroup(i: { group: string })

// AiAccount
openWallet(i: { wallet: string })                  // repeating it changes nothing
approve(i: { wallet: string; product: "cire"; profile: string; monthlyLimit: number }) // starts one; again while it is live: new limit
lend(i: { wallet: string; product: "cire"; profile: string; group: string; monthlyLimit: number })
// starts one; again while it is live: a new limit for the same profile; bad_request when the wallet's other profile lends to that group
changeLimit(i: { wallet: string; permission: string; monthlyLimit: number }) // a live permission of that wallet; else bad_request
endPermission(i: { wallet: string; permission: string })
usage(i: { wallet: string })  // funds with what is left, permissions with this month's use, last 100 calls
forgetWallet(i: { wallet: string })
forgetProfile(i: { profile: string })
tidy()                        // expires open calls past an hour, clears ids past 90 days
health()                      // { ok: true; on: boolean; keyed: boolean } after one read of `wallets`
```

`addFunds({ wallet, kind, amount, source, startsAt, endsAt })` and `removeFunds({ fund, amount, source })` are functions in `accounts.ts`, on neither class: build 2 brings the class that exposes them. The tests call them over the D1 handle. Each inserts the change `ON CONFLICT DO NOTHING`, then sets `funds.amount` to the sum of its changes, in one batch. `usage` returns, for a loan, who used it, when and how much, and no `callId` or feature input. Every method that takes a wallet checks the row belongs to it. `approve` updates only a permission of the same wallet, and answers `bad_request` when another wallet holds that profile. `addFunds` and `removeFunds` refuse an included fund. Each writer of `ended_at` requires it to be null.

`forgetProfile` ends the profile's live permissions, then sets `profile_id` and `group_id` to null on every permission that names it, ended before or now, `funds.owner_profile` to null, and its ids in `calls` to null, and deletes its `free_use`. `forgetGroup` does the same for a group's loans. `tidy` clears `profile_id`, `group_id`, `free_owner` and `permission_id` from a call after 90 days, in chunks; `fund_id` stays, because the balance is summed from it.

- [ ] Implement, with `features.ts` and `probe` (below) and `run` still answering `unavailable`. T9 and T15 pass. T15 asks `whoPays`, and counts the rows of `funds` as well as `fund_changes`. Commit.

### Task 4: The model call and `run`

```ts
// features.ts
export interface Feature<I, O> {
  readonly product: "cire"; readonly model: ModelId; readonly tiers: "all" | "dev-only";
  readonly maxInputBytes: number; readonly maxOutputTokens: number; readonly effort: "low" | "medium" | "high";
  readonly system: string; readonly input: Schema.Codec<I>; readonly output: Schema.Codec<O>;
}
```

`probe`: input `{ text: string }`, output `{ reply: string }`, 2,000 bytes, 1,024 output tokens (thinking counts toward it), effort `low`.

`run`: flag and limits → decode → size, over the whole serialised request → rate limit → `hold` → provider → `settle`. The entry passes the promise to `ctx.waitUntil` and returns it. The answer comes from the response's `text` blocks by type, never by position, and is decoded with `feature.output`.

| Provider answer | Outcome | `charged` | `counted` |
|---|---|---|---|
| `end_turn` and the output decodes | `ok` | `usage` | `usage` |
| `refusal` with output, or before output in `bio`, `frontier_llm` or `reasoning_extraction`, or in a category not listed here | `declined` | `usage` | `usage` |
| `refusal` before output in `cyber`, `cryptanalysis`, `general_harms` or no category | `declined` | 0. `usage` lists tokens here that Anthropic does not bill (its page "Refusals and fallback pricing", read 2026-12-23) | 0 |
| `max_tokens`, `schema_enforcement_failed` (absent from SDK 1.23.0's type, so compared as a string), any other `stop_reason`, or output that does not decode | `unavailable` | `usage` | `usage` |
| An HTTP error status | `unavailable` | 0 | 0 |
| A timeout, a lost connection, or a 200 whose body or `usage` cannot be read | `unavailable` | 0 | `held` |

- [ ] Implement, with `metrics.ts`. Run `bun run --cwd tools/local-ai test:d1` twice: all seventeen pass, and `results.json` is the same both times. Commit.
- [ ] Take each guarantee out once, see the named test go red, and put it back: the check and the insert as two statements (T3), `waitUntil` (T13), `WHERE outcome = 'open'` in `settle` (T6 and T14), the clearing of `calls.free_owner` together with the `UPDATE` on `free_use`, which cover each other (T10), `fund_rank` (T4). Read the bundle's size again, now that it holds the SDK and Drizzle. Record the five results in `NEW-FEAT.md`.

### Task 5: Dev deploy, and osn-api's side

- [ ] Write the failing tests: `musubi/infra/tests` (the dev stack declares `MusubiAi` and `MusubiAiDb`, osn-api's dev bindings hold `AI`, production declares none of the three); the inventory test that `MUSUBI_AI_ANTHROPIC_KEY` is on `musubi-ai` alone and forbidden elsewhere; `osn/api/tests/routes/health-ai.test.ts` (no bearer 401, a bound Worker `{ ok: true }`, none bound 503, a throw 503).
- [ ] Change the existing tests that hold exact lists, and weaken none:

| Test | Change |
|---|---|
| `musubi/infra/tests/service-binding.test.ts:114` (SB4) | On `dev` and `probe`, exactly one service binding, `AI` to `AiAccount`; none on `production`; `BILLING` absent on all three |
| `musubi/infra/tests/stack.test.ts:85`, `:150`, `:169` (K1, K11, K13) | The new resources, Worker and surface |
| `musubi/infra/tests/parity.test.ts:55`, `:83` (K2) | `AI` joins `DEV_ONLY` |
| `scripts/tests/check-migration-orders.test.ts:139`, `:171` | A `MUSUBI_AI_DB_MIGRATIONS: MigrationSources` constant in the declaration, its row, and the fixture's directory |
| `scripts/tests/deploy-surfaces.test.ts:38`, `:81` (DS1), `scripts/tests/deploy-surfaces.cli.test.ts:67` | `musubi_ai`: a twelfth surface, with no production job |
| `scripts/tests/deploy-workflows.test.ts:156`, `:2675` | `DEV_HOST_OUTPUT`, and `ALCHEMY_OUTSIDE_INFRA` for `@tools/local-ai` |
| `shared/infra/tests/package.test.ts:291` (PK1) | `musubi/ai/src/**` |
| `shared/observability/tests/redact.test.ts:578` | The three new keys |

- [ ] Add `musubi/ai/migrations` to `LIVE_DIRS`, `ALCHEMY_DIRS` and `MIGRATION_DIRS`.
- [ ] Declare the Worker in `musubiDeclaration`: `worker: "musubi-ai"`, name `musubi-ai-dev`, `domain: null`, `crons: []`, `aot: null`, `workersDev: false`, `previewUrls: false`. Its database is `musubi-ai-db-dev`, with `osnDb`'s settings. Declare it before osn-api, so the in-stack binding resolves: pass `workers` to `toBindings`, which no caller in this stack does yet.
- [ ] Add the inventory row: dev `optional: ["MUSUBI_AI_ANTHROPIC_KEY"]`; production `scriptName: null` with empty lists. Add the name to `forbidden` on every other row, both tiers.
- [ ] osn-api: `AI?: AiAccountBinding` in `worker-app.ts`, an interface written there as `OrganisationBillingBinding` is, so `osn/` imports nothing from `musubi/`. Add `GET /health/ai` beside `routes/health-coordination.ts`, with its bearer and limiter. In `scheduled`, call `tidy()` when `AI` is bound, and log a failure.
- [ ] Add the surface `musubi_ai` (dev only, paths `^musubi/ai/`) and its smoke target: worker `musubi-ai-dev`, one probe, `/health/ai` on osn-api's origin with the bearer. It runs after osn-api's check and only when that passed, since osn-api serves the route. Add the step and the record job to `deploy.yml`. In `ci.yml`, add `--filter=@tools/local-ai` to the `rest` leg, set `expect: 13`, and upload `e2e-artifacts/musubi-ai/`.
- [ ] Run `bun run --cwd musubi/infra test:run`, `bun run --cwd shared/infra test:run`, `bun run --cwd osn/api test:run`, `bun run test:scripts`, `bun run typecheck`, `bun run lint`, `bun run fmt:check`: pass. Commit.

### Task 6: Pages and changesets

- [ ] With `write-wiki`: a new `wiki/musubi/ai-worker.md` (contract, payment order, limits, endings, metrics, how to turn it on), linked from `wiki/index.md`. Update `wiki/compliance/{data-map,subprocessors,retention,access-control}.md` (seven tables; the link in difference 10; Anthropic's row with its agreement marked as not yet accepted, and production off until it is), `wiki/shared/{monorepo-structure,dev-environment,infrastructure-as-code,free-tier-limits}.md` and `wiki/shared/observability/metrics.md`.
- [ ] Changesets: `@musubi/ai` and `@tools/local-ai` minor; `@musubi/infra`, `@shared/infra`, `@shared/observability` and `@osn/api` patch.

## Observability

- Spans `musubi_ai.<method>`, `musubi_ai.hold`, `musubi_ai.provider`, `musubi_ai.settle`. Attributes: product, feature, model, outcome. Never an id.
- `musubi.ai.calls { feature, outcome, paid_by }` and `musubi.ai.spend { feature, model, paid_by }` (millionths charged), with closed string types.
- `Effect.logError`: missing configuration, a provider failure (`status`, `type`), a real cost above its hold, the day cap reached, a settle that failed. `logInfo`: every other refusal.
- `apiKey` is already in `REDACT_KEYS`. Add `anthropicKey`, `walletId` and `wallet_id`.

## Review Focus

- The hold: can any path spend without a row, or count a hold twice?
- `AiAccount` is a class osn-api holds alone. No shared base class may put its methods on `CireAi`.
- The provider client: every option in Global Constraints is passed, so no environment variable changes where a call goes or what is logged.
- A failed `settle` after a paid call: it is tried once more, then logged as an error with the call's outcome and cost, and no ids.

## Decided

- Spec §Decisions, items 1 to 12: the owner, 2026-12-22 and 2026-12-23.
- The eleven differences above: this plan.
- Balances are summed on each hold rather than kept: the spec. A fund's sum grows with every call it ever paid for, and T3 records the rows read at 10,000. The page states the number.
- Stress-planned twice on 2026-12-23: 26 findings, then 14 on the changed hold, all in `2026-12-23-musubi-ai-1-worker-review.md`. None was rejected. 39 are fixed above. The other is difference 10, which the owner accepted on 2026-12-23. The second pass also ran the kept totals through 3,000 random orders of every method that writes them, with no mismatch. Run in a scratch directory the same day: the hold statement and the kept totals on Miniflare's D1, and the SDK, bundled with the billing Worker's settings, on workerd.

## Done when

- The seventeen cases pass on workerd, twice, with the same `results.json`.
- A merge deploys `musubi-ai-dev` with the flag off, and `/health/ai` answers `{ ok: true }`.
- `git grep -lw MUSUBI_AI_ANTHROPIC_KEY -- '*/src/*' ':!tools/'` names `musubi/ai` and `shared/infra` alone.

## Owner actions

- Before phase 2's real call: make an Anthropic API key for dev with a spending limit, and add it to the `dev` GitHub Environment as `MUSUBI_AI_ANTHROPIC_KEY`.
- Delete the repository secret `ANTHROPIC_API_KEY` (set 2025-12-23) if nothing outside this repository's workflows needs it; none of them reads it.
