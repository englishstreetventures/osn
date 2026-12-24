---
title: "@musubi/ai — the Musubi AI Worker"
aliases:
  - Musubi AI
  - musubi-ai
tags:
  - musubi
  - ai
  - billing
  - worker
status: current
packages:
  - "@musubi/ai"
  - "@tools/local-ai"
related:
  - "[[osn-and-musubi]]"
  - "[[identity-model]]"
  - "[[dev-environment]]"
  - "[[infrastructure-as-code]]"
  - "[[free-tier-limits]]"
  - "[[data-map]]"
  - "[[subprocessors]]"
  - "[[retention]]"
  - "[[access-control]]"
  - "[[production-deploy]]"
  - "[[overview]]"
last-reviewed: 2026-12-24
---

# The Musubi AI Worker

One Worker makes every AI model call for our products. Before a call it finds who pays and holds the most the call can cost; after it, it charges the real cost. The provider is Anthropic, called directly.

It runs on dev with its flag off. No product calls it yet: osn-api asks for its health and tidies it, and nothing binds the class Cire will call. Production declares no Worker, database, secret or binding for it.

| | |
|---|---|
| Package | `@musubi/ai` ([`musubi/ai`](../../musubi/ai)) |
| Entry | [`src/entry.ts`](../../musubi/ai/src/entry.ts): `CireAi`, `AiAccount`, and a default handler that answers 404 |
| Worker | `musubi-ai-dev` on dev, `musubi-ai-<stage>` on an investigation stage. No host, no route, no cron |
| Database | `musubi-ai-db-dev`, logical id `MusubiAiDb`, migrated from `musubi/ai/migrations` |
| Stack | `musubi/infra`, declared before osn-api, which binds it ([[infrastructure-as-code#The stacks]]) |
| Spec and plan | [`2026-12-22-musubi-ai-worker-design.md`](../../docs/superpowers/specs/2026-12-22-musubi-ai-worker-design.md), [`2026-12-23-musubi-ai-1-worker.md`](../../docs/superpowers/plans/2026-12-23-musubi-ai-1-worker.md) |

## The contract

A caller's rights come from the class it binds, so the two classes share no base class. The types are in [`src/contract.ts`](../../musubi/ai/src/contract.ts).

| Class | For | Methods |
|---|---|---|
| `CireAi` | cire-api, which does not bind it yet | `run`, `whoPays`, `setIncluded`, `endLoans`, `forgetGroup` |
| `AiAccount` | osn-api, as `AI` | `openWallet`, `approve`, `lend`, `changeLimit`, `endPermission`, `usage`, `exportRows`, `forget`, `tidy`, `health` |

`addFunds` and `removeFunds` are functions in [`src/accounts.ts`](../../musubi/ai/src/accounts.ts), on neither class: nothing sells a plan or credits yet.

Every method answers `{ ok: true, … }` or `{ ok: false, error }`, and none throws an error of its own. The binding itself can still fail, so a caller catches that.

| Error | When |
|---|---|
| `bad_request` | The input does not decode, the feature is unknown or not allowed on this tier, or the wallet, permission or purchase does not match |
| `ai_off` | The flag is off, a limit or the key is missing, or the day's cap is reached |
| `too_large` | The whole request to the provider is over the feature's limit |
| `rate_limited` | More than 20 calls a minute from one profile |
| `duplicate` | The `callId` was used before |
| `no_payer` | This call has no included AI, and, when it was asked for, no approval or loan either |
| `limit_reached` | A source exists, and none can cover the call |
| `declined` | The model refused |
| `unavailable` | The provider, the database or the Worker failed |

Of these, only `declined` and `unavailable` can cost anything ([[#What a call is charged]]).

An amount is a whole number of millionths of a US dollar, at the provider's list price. A balance is always summed from `funds` and `calls`, never kept.

### What a caller must do

- **Check the person first.** `run` trusts the profile and group it is given. The caller checks that the profile may spend for the group.
- **Give each call its own random `callId`, made from no other id.** It is kept for ever, so one built from a profile or a wedding would name it for ever. Once a call is held its id is spent, whatever comes of it; one refused before the hold may be sent again.
- **Send `asOf` with every `setIncluded`.** It is the time, in epoch milliseconds, the caller read the state it sends, taken after its own change has committed and before the read. The Worker keeps it on the group's fund, and a call with an older one changes nothing and answers `{ ok: true }`, so the state read last wins in whatever order the calls arrive. Two sent with the same time apply in the order they arrive. Left out, the change applies whatever was read last, so Cire always sends it. A time that is not a whole number, or is over a minute ahead of the Worker's clock, is refused.
- **Start a permission with `approve` or `lend`, and change its limit with `changeLimit`.** The first two start a new permission when the last one has ended, so a page that changes a limit never sends them. `changeLimit` takes the permission's id, changes one of that wallet's live permissions, and answers `bad_request` for any other.
- **Never name a deleted profile or group in any call but a `forget` one.** The Worker keeps no list of what it has forgotten. A deleted owner named in `setIncluded`, a call run for a deleted group, or a loan or an approval for either writes the id again.
- **Never send a wallet id to Cire,** or an account id to this Worker. A wallet id is random, and osn-api alone will know whose it is ([[identity-model#Privacy Rules]]).

## One call

`run` works in this order, and stops at the first refusal:

1. Check the flag, the three limits and the key.
2. Decode the input, and find the feature in [`src/features.ts`](../../musubi/ai/src/features.ts). The Worker picks the model, never the caller.
3. Measure the whole request against the feature's limit.
4. Check the rate limit for the profile.
5. Hold the most the call can cost: one token for each byte of the request, 2,000 tokens as our guess at the prompt Anthropic adds to a JSON output format, and the feature's whole output limit.
6. Call the model once, for at most 25 seconds. No retry, since a second try could be billed twice, and no redirect is followed.
7. Settle: charge the real cost and let go of the rest.

The call runs under `ctx.waitUntil`, so it is still charged when its caller goes away. The one feature today is `probe`, which only proves the connection and runs only while `OSN_ENV` is `dev` or `local`.

### Who pays

One source pays for the whole call: the first that can cover what it holds.

| Order | Source | `paidBy` |
|---|---|---|
| 1 | The group's included AI | `included` |
| 2 | The person's own approval: their plan, then their credits | `own` |
| 3 | Loans to the group, the oldest first: each one's plan, then its credits | `shared` |

With `asked: false`, a suggestion nobody requested, only included AI is tried. Of two plan periods that are both running, the one that ends first is spent first. An approval and a loan each have a monthly limit, counted by UTC month.

`whoPays` answers the same question without a hold. It prices the feature's largest input, so a smaller call may be paid by an earlier source.

### What a call is charged

| The provider's answer | Error | The payer pays | The day's and free limits count |
|---|---|---|---|
| A usable answer | none | the real cost | the real cost |
| A refusal that is billed | `declined` | the real cost | the real cost |
| A refusal before any output, in `cyber`, `cryptanalysis`, `general_harms` or no category | `declined` | nothing | nothing |
| An answer that cannot be used: cut off, or not in the feature's format | `unavailable` | the real cost | the real cost |
| An HTTP error, a redirect, or a request that never left the Worker | `unavailable` | nothing | nothing |
| A timeout, a lost connection, or a body that cannot be read | `unavailable` | nothing | the whole hold |

The last row is on purpose. Anthropic may bill a call whose answer we lost, and a caller could cause one, so the payer is not charged, their monthly limit counts nothing, and the day's cap still stops a run of them.

A hold stops counting against a balance and a monthly limit after ten minutes, so a Worker that stops mid-call locks nothing for long. It counts towards that day's limits until it settles, and towards the owner's lifetime free limit until `tidy` expires it.

## The limits

| Limit | Var | Dev value | Stops |
|---|---|---|---|
| Every call of a UTC day | `AI_DAILY_CAP` | `5000000` (US$5) | **All AI, paid use included** |
| Every free group's calls of a UTC day | `AI_FREE_DAILY_CAP` | `1000000` (US$1) | Free groups' included AI |
| One owner's free groups, for ever | `AI_FREE_OWNER_CAP` | `200000` (US$0.20) | That owner's free groups' included AI |
| A profile's calls a minute, counted in each Cloudflare location | the binding `RL_AI_PROFILE_20_60` | 20 | That profile's calls |

> [!warning] The day's cap is an emergency stop
> A call whose hold does not fit under what is left of it is refused with `ai_off`, whoever pays. Once it is spent nobody's call runs until 00:00 UTC, people spending their own plan or credits included. It bounds the damage from a bug or abuse. Production's value must sit well above a normal day's use, or a busy day turns AI off for people who have paid.

A limit that is missing or is not a whole number turns AI off. None has a default in code. The dev values are for testing.

The day's and the free limits are kept totals, in `day_spend` and `free_use`, changed in the same batch as the call. Each call keeps what it adds to its day in `counted`, so a day's calls add up to its total. A group is free when `setIncluded` says so, and its use counts against the profile named as `owner`. Deleting a group gives that owner nothing back.

## Endings

| Event | Method | What goes |
|---|---|---|
| A lender ends a loan, or an approval | `endPermission` | The next call cannot use it; one already running finishes and is charged |
| A lender leaves a group, or every loan to it ends | `endLoans`, with or without `profile` | The same |
| A group is deleted | `forgetGroup` | Its included AI goes and its loans end. Its id is cleared from `permissions` and `calls`. What it spent still counts for its owner |
| A profile is deleted | `forget`, with it in `profiles` | Its permissions end and its `free_use` goes. Its id is cleared from `permissions`, `funds` and `calls`. A free group it owned gets no included AI until `setIncluded` names another owner |
| An account is deleted | `forget`, with its wallet in `wallets` and its profiles in `profiles` | The wallet goes, with its funds, their changes and its permissions. Each profile goes as in the row above |
| 90 days pass | `tidy` | A call loses its profile, group, free owner and permission. It keeps its `call_id`, its amounts and its `fund_id` |

`forget` takes up to 200 wallets and 200 profiles, at least one id in all, and does it in one batch: one id that does not decode refuses the whole call and changes nothing.

No service calls `forget` or `forgetGroup` yet. The phase that first opens a wallet or includes AI has to wire each to the deletions it answers ([[account-deletion]]). Before the first wallet opens, the account export has to include a person's Musubi AI rows too ([[dsar#Art. 15 — Right of access]]).

**A call keeps its fund's id,** because the balance is summed by it. So an old call can be traced to a wallet through the fund, until the wallet is deleted, or to a wedding until the wedding is. After that nothing links them, as long as callers keep to random call ids: every fund's id is random, and the purchase it came from is only in `fund_changes`, which goes with the wallet.

`tidy` first marks each call open for over an hour as `expired`, and gives a free one's hold back to its owner's limit, both in one batch. Then it clears the ids of old calls, 500 at a time and at most 2,500 in a run, with 75 ms between two. It never clears an open call's. A failure undoes nothing before it, and a run that stops at its bound leaves the rest to the next one. The Worker has no cron, because the dev account has no trigger to spare ([[free-tier-limits#Cloudflare Workers]]): osn-api calls `tidy` in its own run every six hours, waits ten seconds at most, and logs `scheduled Musubi AI tidy failed` with a reason when it fails.

## Turning it on

On dev, in this order:

1. Make a [workspace](https://platform.claude.com/docs/en/manage-claude/workspaces) for it in the Claude Console, with a monthly spend limit and a [default inference geography](https://platform.claude.com/docs/en/manage-claude/data-residency) of **global**. The limit belongs to the workspace, not to a key. Anthropic charges 1.1 times the price for US-only inference; [`src/price.ts`](../../musubi/ai/src/price.ts) holds the global prices and the Worker sends no geography, so under a US default we would record too little.
2. Make a key scoped to that workspace, owned by a service account, so it outlives the person who made it.
3. Set it as `MUSUBI_AI_ANTHROPIC_KEY` in the `dev` GitHub Environment, with no newline at its end ([[infrastructure-as-code#GitHub Environment secrets]] has the command). It is optional: without it the stack deploys and AI stays off. A value that does not start `sk-ant-`, holds whitespace, or has `admin`, `oat`, `ort`, `sid` or `req` after `sk-ant-` stops the whole musubi stack's deploy before anything is written.
4. In a pull request, set `AI_ENABLED` to `"true"` in `musubiDeclaration` ([`musubi/infra/src/declaration.ts`](../../musubi/infra/src/declaration.ts)), and in the test that pins it, AI2 in `musubi/infra/tests/ai-stack.test.ts`. Any other value is off.

> [!note] Nothing on dev can show that AI is on yet
> The Worker reports a missing limit or key only on a `run` or a `whoPays`, and nothing binds `CireAi`, so nobody can make one. `/health/ai` does not say either. Once a product binds it, a first `probe` call is the check, and a refusal logs `musubi_ai: configuration missing or malformed; AI is off` with what is missing.

To turn it off, set `AI_ENABLED` to `"false"` and deploy. Included AI, wallets and `tidy` work with the flag off; only `run` and `whoPays` answer `ai_off`.

**Before production,** the owner has to accept Anthropic's data processing agreement and confirm that it does not train on what the API is sent ([[subprocessors]]), and set the real limits. The two filtered installs in [`production-release.yml`](../../.github/workflows/production-release.yml) that name `@musubi/infra` must then name `@musubi/ai` too: the stack bundles it by path, and `@musubi/infra` does not depend on it.

The key is on this Worker alone, and the inventory forbids it on every other. This Worker in turn may never hold `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS` or `ANTHROPIC_LOG`: the SDK reads each from the environment, and `ANTHROPIC_LOG=debug` would print what is sent. The client also sets its own key, address and log level, so for those three the ban is a second guard.

## Health and deploys

`GET /health/ai` on osn-api answers 200 `{ "ok": true }` when the Worker has read its database, and 503 `{ "ok": false }` when none is bound, it throws, it refuses, it answers outside its contract or it takes over five seconds. It takes `INTERNAL_SERVICE_SECRET` as a bearer and allows ten calls a minute from one address, as `/health/coordination` does. It never says whether AI is on. osn-api on production serves the route too, and answers 503.

Each 503 logs `Musubi AI health check failed` in **osn-api's** logs, with a reason:

| Reason | Means | Do |
|---|---|---|
| `not_bound` | osn-api has no `AI` binding. Always so on production | On dev, compare osn-api with `musubiDeclaration` and deploy |
| `threw` | The call over the binding failed | Read `musubi-ai-dev`'s logs; a Worker that does not start shows there |
| `refused` | The Worker could not read its database, or our code failed there | Read its logs for `musubi_ai: the database failed` and its `code`, `musubi_ai: no database is bound`, `musubi_ai: call failed unexpectedly` or `musubi_ai: the runtime failed` |
| `answer_outside_contract` | The two Workers disagree on the answer's shape | Deploy the whole musubi stack from one commit |
| `timed_out` | No answer in five seconds | Read `musubi-ai-dev`'s logs, and check D1's status |

The musubi stack's dev job asks it after osn-api's own check has passed ([[dev-environment#2. How a deploy runs]]). A wrong answer rolls `musubi-ai-dev` back to its last version, if this run uploaded a new one. The rollback leaves the database's migrations in place, and a first deploy has nothing to go back to ([[production-deploy#The automatic check]]).

> [!warning] This Worker can hold back osn-api
> It is in osn-api's stack.
>
> - **Its upload or its migration fails on dev:** osn-api's dev deploy stops with it, and osn-api's own changes wait to reach production until a dev deploy passes.
> - **Its check is red on dev:** the musubi stack job fails. A production release that changes `musubi/infra/` or `shared/infra/` then holds the whole musubi stack back, osn-api included, unless a recent successful dev run of that job deployed the same content of both folders, or the release is forced. Any other release of the stack still ships.

## What it reads

The balance is summed on each hold, so a hold reads every call its payer's fund has ever paid for. It tries the sources in order and sums a later one's calls only when no earlier one can cover the cost.

| Read | Rows |
|---|---|
| A hold, in a near-empty database | 24 |
| … beside 1,000 calls today | 26 |
| … beside 1,000 unrelated wallets, funds, changes and loans as well | 31 |
| … on a fund that has paid 10,000 calls before this month | 10,033 |
| A hold, on a fund that has paid 10,000 calls this month | 20,018 |
| `whoPays`, on that fund | 20,013 |
| `usage`, for that fund's wallet | 20,213 |

With several payers, where the person's own credits and each of two loans to the group have paid 10,000 calls this month:

| The hold | Rows |
|---|---|
| The group's included AI pays | 23 |
| Their own credits pay | 20,034 |
| Their own limit is reached, and the first loan pays | 50,037 |
| Every limit is reached, so nobody pays | 30,029 |
| The day's cap is reached | 10 |

*Measured 2026-12-23 at commit 48eece780, on Miniflare's D1 — the first four: `bun test tests/d1/payment.test.ts -t T3` in `tools/local-ai`, whose `results.json` holds each. The rest: an untracked test beside it that seeds finished calls this month on each wallet's credits and permission, then sums `meta.rows_read` over what each method sends. The order of random ids moves some of these by a row. `tests/d1/payers.test.ts` holds the shape of the second table on 1,000 calls.*

The dev account may read five million rows a day in all ([[free-tier-limits#Cloudflare D1]]). On a fund with 10,000 calls, about 500 holds would spend it all when those are from before this month, and about 250 when they are this month's: a call on an approval or a loan sums them a second time, for its monthly limit. `usage` on a busy one costs what a hold does, so a page that shows it must not poll it.

A call writes rows too. In a near-empty local database:

| A call | Hold | Settle | In all |
|---|---|---|---|
| On free included AI | 10 to 11 | 3 | 13 to 14 |
| On paid included AI | 8 | 2 | 10 |
| On one's own credits, or a loan | 9 | 2 | 11 |

An owner's first free call is the one whose hold writes 11. `tidy` writes each call once more after 90 days, to clear its ids; that is not counted here. A run of it that clears its most, 2,500 calls, reads 12,506 rows and writes 2,500, and one with nothing to do reads 9. The dev account may write 100,000 rows a day in all ([[free-tier-limits#Cloudflare D1]]).

*Measured 2026-12-23 at commit 48eece780, on Miniflare's D1 — an untracked test beside `payment.test.ts` in `tools/local-ai/tests/d1` that runs three calls of each kind, each kind on a database of its own, and `tidy` three times over 20,000 old calls, and sums `meta.rows_written` and `meta.rows_read` over the statements each sends.*

## Watching it

No log line, span, metric or error holds a prompt, an answer or an id, and no table holds a prompt or an answer. A provider error is logged by its `status` and `type`, never its message, which can quote the prompt. The tables that hold ids are in [[data-map]].

No metric reaches an exporter on any runtime yet ([[metrics]], englishstreetventures/osn#501), so logs and spans are what can be read today.

| Signal | What |
|---|---|
| `musubi.ai.calls` | Every `run`, by `feature`, `outcome` and `paid_by` ([[metrics]]) |
| `musubi.ai.spend` | Millionths of a US dollar charged, by `feature`, `model` and `paid_by`, counted once the settle is written |
| Spans | `musubi_ai.<method>`, and inside a `run`, `musubi_ai.hold`, `musubi_ai.provider` and `musubi_ai.settle`. Each has `product` and `outcome`; `run`, `whoPays`, the hold and the provider also have `feature` and `model` |

Each error below is in the logs of `musubi-ai-dev`, and names no call or person. Where the two Workers' logs are: [[overview]].

| Log line | Means | Do |
|---|---|---|
| `musubi_ai: configuration missing or malformed; AI is off` | The flag is on, and `missing` names each limit or key that is absent or not a whole number | Correct it and deploy |
| `musubi_ai: the day's spending cap is reached` | A call, or a `whoPays`, did not fit under the day's cap | Find what spent it in `day_spend` and `calls` before raising the cap |
| `musubi_ai: the provider failed` | An HTTP error or a redirect (`status` holds it), a timeout, a lost connection, an unreadable answer, or a request that never left | On 401 or 403, replace the key in the `dev` Environment and dispatch **Deploy**; a new secret alone deploys nothing. On 429 or 5xx, wait |
| `musubi_ai: the provider's answer cannot be used` | Cut off, or not in the feature's format; the payer was charged | Read `stopReason`. For `max_tokens`, raise the feature's output limit |
| `musubi_ai: the feature's output check threw` | A fault in the feature's own schema; the payer was charged | Correct the feature |
| `musubi_ai: a call cost more than its hold` | The real cost was charged; the estimate is too low | Raise the estimate in `src/price.ts` |
| `musubi_ai: a settle found no open call, and its cost was not charged` | The call's row was expired, or gone, before its answer came. `charged` and `counted` hold what was not written; the caller still got the answer, and `musubi.ai.spend` does not count it | Find why the call ran past an hour, or what else wrote to `calls` |
| `musubi_ai: a settle was given up, and its cost may not be charged` | The database failed twice. `charged` holds the cost, 0 after a failed hold. No row can be corrected by hand from it | Treat it as the next row |
| `musubi_ai: the database failed` | D1 refused a statement; `code` holds SQLite's name for the fault, or `unknown` when D1's error has none | Check the account's daily rows ([[free-tier-limits#Cloudflare D1]]), then the last migration |
| `musubi_ai: tidy left old calls for its next run` (a warning) | At least 2,500 calls were due. `cleared` holds how many this run did | Nothing for one run. If every run says so, more calls are made in six hours than it clears: raise its bound in `src/accounts.ts` |
| `musubi_ai: no database is bound`, `musubi_ai: no rate limiter is bound` | The deploy lacks a binding | Compare the Worker with `musubiDeclaration` and deploy |
| `musubi_ai: call failed unexpectedly`, `musubi_ai: asking the provider failed unexpectedly`, `musubi_ai: the runtime failed` | A fault in our code | Roll back to the last good deploy, then correct it |

## Testing it

`bun run --cwd tools/local-ai test:d1` runs the bundle the stack deploys in workerd, on Miniflare's D1, against a stand-in for Anthropic that refuses every other address. Each case writes its answers, rows and requests to `e2e-artifacts/musubi-ai/results.json`, with ids replaced and times left out, so two runs write the same bytes. CI runs it in the D1 job and uploads the file as `musubi-ai-local`. `tests/workerd/ai-binding.test.ts` in `musubi/infra` binds the same bundle to osn-api's, asks `/health/ai` and starts osn-api's scheduled run. In `musubi/ai`, `tests/entry.test.ts` checks that a call's spans reach the Workers tracer, `tests/price.test.ts` checks the arithmetic of the prices, and `tests/db/ddl-lockstep.test.ts` that the migrations build what the schema declares.
