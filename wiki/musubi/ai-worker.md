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
last-reviewed: 2026-12-23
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
| `AiAccount` | osn-api, as `AI` | `openWallet`, `approve`, `lend`, `endPermission`, `usage`, `forgetWallet`, `forgetProfile`, `tidy`, `health` |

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
- **Give each call its own `callId`.** Once a call is held its id is spent, whatever comes of it. One refused before the hold may be sent again.
- **Never name a deleted owner in `setIncluded`, and never run a call for a deleted group.** The Worker keeps no list of what it has forgotten, so either writes the deleted id again.
- **Never send a wallet id to Cire,** or an account id to this Worker. A wallet id is random, and osn-api alone will know whose it is ([[identity-model#Privacy Rules]]).

## One call

`run` works in this order, and stops at the first refusal:

1. Check the flag, the three limits and the key.
2. Decode the input, and find the feature in [`src/features.ts`](../../musubi/ai/src/features.ts). The Worker picks the model, never the caller.
3. Measure the whole request against the feature's limit.
4. Check the rate limit for the profile.
5. Hold the most the call can cost: one token for each byte of the request, 2,000 tokens for the prompt Anthropic adds to a JSON output format, and the feature's whole output limit.
6. Call the model once, for at most 25 seconds. No retry, since a second try could be billed twice.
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

| The provider's answer | Error | The payer pays | The limits count |
|---|---|---|---|
| A usable answer | none | the real cost | the real cost |
| A refusal that is billed | `declined` | the real cost | the real cost |
| A refusal before any output, in `cyber`, `cryptanalysis`, `general_harms` or no category | `declined` | nothing | nothing |
| An answer that cannot be used: cut off, or not in the feature's format | `unavailable` | the real cost | the real cost |
| An HTTP error, or a request that never left the Worker | `unavailable` | nothing | nothing |
| A timeout, a lost connection, or a body that cannot be read | `unavailable` | nothing | the whole hold |

The last row is on purpose. Anthropic may bill a call whose answer we lost, and a caller could cause one, so the payer is not charged and the day's cap still stops a run of them.

A hold stops counting against a balance and a monthly limit after ten minutes, so a Worker that stops mid-call locks nothing for long. It counts towards that day's limits until it settles, and towards the owner's lifetime free limit until `tidy` expires it.

## The limits

| Limit | Var | Dev value | Stops |
|---|---|---|---|
| Every call of a UTC day | `AI_DAILY_CAP` | `5000000` (US$5) | **All AI, paid use included** |
| Every free group's calls of a UTC day | `AI_FREE_DAILY_CAP` | `1000000` (US$1) | Free groups' included AI |
| One owner's free groups, for ever | `AI_FREE_OWNER_CAP` | `200000` (US$0.20) | That owner's free groups' included AI |
| A person's calls a minute | the binding `RL_AI_PROFILE_20_60` | 20 | That person's calls |

> [!warning] The day's cap is an emergency stop
> When it is reached, nobody's call runs until 00:00 UTC, people spending their own plan or credits included. It bounds the damage from a bug or abuse. Production's value must sit well above a normal day's use, or a busy day turns AI off for people who have paid.

A limit that is missing or is not a whole number turns AI off. None has a default in code. The dev values are for testing.

The day's and the free limits are kept totals, in `day_spend` and `free_use`, changed in the same batch as the call. A group is free when `setIncluded` says so, and its use counts against the profile named as `owner`. Deleting a group gives that owner nothing back.

## Endings

| Event | Method | What goes |
|---|---|---|
| A lender ends a loan, or an approval | `endPermission` | The next call cannot use it; one already running finishes and is charged |
| A lender leaves a group, or every loan to it ends | `endLoans`, with or without `profile` | The same |
| A group is deleted | `forgetGroup` | Its included AI goes and its loans end. Its id is cleared from `permissions` and `calls`. What it spent still counts for its owner |
| A profile is deleted | `forgetProfile` | Its permissions end and its `free_use` goes. Its id is cleared from `permissions`, `funds` and `calls`. A free group it owned gets no included AI until `setIncluded` names another owner |
| An account is deleted | `forgetWallet` | The wallet goes, with its funds, their changes and its permissions |
| 90 days pass | `tidy` | A call loses its profile, group, free owner and permission. It keeps its amounts and its `fund_id` |

No service calls the three `forget` methods yet. The phase that first opens a wallet or includes AI has to wire each to its deletion ([[account-deletion]]).

**A call keeps its fund's id,** because the balance is summed by it. So an old call can be traced to a wallet through the fund, until the wallet is deleted, or to a wedding until the wedding is. After that nothing links them: every fund's id is random, and the purchase it came from is only in `fund_changes`, which goes with the wallet.

`tidy` also marks a call `expired` when it has been open for over an hour, and gives a free one's hold back to its owner's limit. The Worker has no cron, because the dev account has no trigger to spare ([[free-tier-limits#Cloudflare Workers]]): osn-api calls `tidy` in its own run every six hours, waits ten seconds at most, and logs `scheduled Musubi AI tidy failed` with a reason when it fails.

## Turning it on

On dev, in this order:

1. Make an Anthropic API key with a spending limit, in a workspace whose **default inference geography is global**. Anthropic charges 1.1 times the price for US-only inference, and a workspace may default to it. [`src/price.ts`](../../musubi/ai/src/price.ts) holds the global prices and the Worker sends no geography, so under a US default we would record too little.
2. Set it as `MUSUBI_AI_ANTHROPIC_KEY` in the `dev` GitHub Environment. It is optional: without it the stack deploys and AI stays off. A value that is not of the form `sk-ant-…`, or is an admin key or an OAuth token, stops the whole musubi stack's deploy before anything is written ([[infrastructure-as-code#GitHub Environment secrets]]).
3. Set `AI_ENABLED` to `"true"` in `musubiDeclaration` ([`musubi/infra/src/declaration.ts`](../../musubi/infra/src/declaration.ts)) through a pull request. Any other value is off.
4. After the deploy, read the Worker's logs. `musubi_ai: configuration missing or malformed; AI is off` names what is missing, on the first `run` or `whoPays`.

To turn it off, set `AI_ENABLED` to `"false"` and deploy. Included AI, wallets and `tidy` work with the flag off; only `run` and `whoPays` answer `ai_off`.

**Before production,** the owner has to accept Anthropic's data processing agreement and confirm that it does not train on what the API is sent ([[subprocessors]]), and set the real limits.

The key is on this Worker alone, and the inventory forbids it on every other. This Worker in turn may never hold `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS` or `ANTHROPIC_LOG`: the SDK reads each from the environment, and `ANTHROPIC_LOG=debug` prints what is sent.

## Health and deploys

`GET /health/ai` on osn-api answers 200 `{ "ok": true }` when the Worker has read its database, and 503 `{ "ok": false }` when none is bound, it throws, it refuses, it answers outside its contract or it takes over five seconds. It takes `INTERNAL_SERVICE_SECRET` as a bearer and allows ten calls a minute from one address, as `/health/coordination` does. It never says whether AI is on; each 503 logs `Musubi AI health check failed` with the reason `not_bound`, `threw`, `refused`, `answer_outside_contract` or `timed_out`. osn-api on production serves the route too, and answers 503.

The musubi stack's dev job asks it after osn-api's own check has passed ([[dev-environment#2. How a deploy runs]]).

> [!warning] This Worker can hold back osn-api
> It is in osn-api's stack. If its upload or its migration fails on dev, osn-api's dev deploy stops with it. If its check is red on dev, the production release of the musubi stack waits, osn-api included, as it does for every surface's check.

## What it reads

The balance is summed on each hold, so a hold reads every call its fund has ever paid for.

| Read | Rows |
|---|---|
| A hold, in an empty database | 21 |
| … beside 1,000 calls today | 23 |
| … beside 1,000 unrelated wallets, funds, changes and loans as well | 29 |
| … on a fund that has paid 10,000 calls | 10,031 |
| A hold, on a fund that has paid 10,000 calls this month | 20,014 |
| `whoPays`, on that fund | 20,007 |
| `usage`, for that fund's wallet | 40,011 |

*Measured 2026-12-23 at commit 9c89ffa75, on Miniflare's D1 — the holds: `bun test tests/d1/payment.test.ts -t T3` in `tools/local-ai`, whose `results.json` holds each figure. `whoPays` and `usage`: an untracked test beside it that gives one wallet's credits fund and approval 10,000 finished calls this month, then sums `meta.rows_read` over what each method sends.*

The dev account may read five million rows a day in all ([[free-tier-limits#Cloudflare D1]]). On a fund with 10,000 old calls, about 500 holds would spend it all; `usage` on a busy one costs twice what a hold does, so a page that shows it must not poll it.

## Watching it

No log line, span, metric or error holds a prompt, an answer or an id, and no table holds a prompt or an answer. A provider error is logged by its `status` and `type`, never its message, which can quote the prompt. The tables that hold ids are in [[data-map]].

| Signal | What |
|---|---|
| `musubi.ai.calls` | Every `run`, by `feature`, `outcome` and `paid_by` ([[metrics]]) |
| `musubi.ai.spend` | Millionths of a US dollar charged, by `feature`, `model` and `paid_by`, counted once the settle is written |
| Spans | `musubi_ai.<method>`, and inside a `run`, `musubi_ai.hold`, `musubi_ai.provider` and `musubi_ai.settle`, with `product`, `feature`, `model` and `outcome` |

Errors worth an alarm:

| Log line | Means |
|---|---|
| `musubi_ai: the day's spending cap is reached` | All AI is off until 00:00 UTC |
| `musubi_ai: a settle was given up, and its cost may not be charged` | The database failed twice after a call; the line holds the cost |
| `musubi_ai: a call cost more than its hold` | The real cost was charged; the estimate for that feature is too low |
| `musubi_ai: the provider failed` | An HTTP error, a timeout or a lost connection |
| `musubi_ai: the provider's answer cannot be used` | Cut off, or not in the feature's format; the payer was charged |

## Testing it

`bun run --cwd tools/local-ai test:d1` runs the bundle the stack deploys in workerd, on Miniflare's D1, against a stand-in for Anthropic that refuses every other address. Each case writes its answers, rows and requests to `e2e-artifacts/musubi-ai/results.json`, with ids replaced and times left out, so two runs write the same bytes. CI runs it in the D1 job and uploads the file as `musubi-ai-local`. `musubi/ai/tests/price.test.ts` holds the prices alone.
