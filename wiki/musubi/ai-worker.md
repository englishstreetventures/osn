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
  - "[[account-deletion]]"
  - "[[backup-dr]]"
  - "[[devloop-urls]]"
  - "[[production-deploy]]"
  - "[[overview]]"
last-reviewed: 2026-12-24
---

# The Musubi AI Worker

One Worker makes every AI model call for our products. Before a call it finds who pays and holds the most the call can cost; after it, it charges the real cost. The provider is Anthropic, called directly.

It runs on dev with its flag on, and answers `ai_off` there until its key is set ([[#Turning it on]]). osn-api and cire-api both bind it ([[#Who calls it]]), and no page offers AI yet: an operator opens the only wallets, and makes the only calls to a model. Production declares no Worker, database, secret or binding for it.

|               |                                                                                                                                                                                                                                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package       | `@musubi/ai` ([`musubi/ai`](../../musubi/ai))                                                                                                                                                                                                                                                                                                       |
| Entry         | [`src/entry.ts`](../../musubi/ai/src/entry.ts): `CireAi`, `AiAccount`, and a default handler that answers 404                                                                                                                                                                                                                                       |
| Worker        | `musubi-ai-dev` on dev, `musubi-ai-<stage>` on an investigation stage. No host, no route, no cron                                                                                                                                                                                                                                                   |
| Database      | `musubi-ai-db-dev`, logical id `MusubiAiDb`, migrated from `musubi/ai/migrations`                                                                                                                                                                                                                                                                   |
| Stack         | `musubi/infra`, declared before osn-api, which binds it; `cire/infra` binds it to cire-api across the stacks ([[infrastructure-as-code#The stacks]])                                                                                                                                                                                                |
| Spec and plan | [`2026-12-22-musubi-ai-worker-design.md`](../../docs/superpowers/specs/2026-12-22-musubi-ai-worker-design.md), [`2026-12-23-musubi-ai-1-worker.md`](../../docs/superpowers/plans/2026-12-23-musubi-ai-1-worker.md), [`2026-12-23-musubi-ai-2-connect-osn-and-cire.md`](../../docs/superpowers/plans/2026-12-23-musubi-ai-2-connect-osn-and-cire.md) |

## The contract

A caller's rights come from the class it binds, so the two classes share no base class. The types are in [`src/contract.ts`](../../musubi/ai/src/contract.ts).

| Class       | For               | Methods                                                                                                            |
| ----------- | ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `CireAi`    | cire-api, as `AI` | `run`, `whoPays`, `setIncluded`, `endAccess`                                                                       |
| `AiAccount` | osn-api, as `AI`  | `openWallet`, `approve`, `lend`, `changeLimit`, `endPermission`, `usage`, `exportRows`, `forget`, `tidy`, `health` |

`addFunds` and `removeFunds` are functions in [`src/accounts.ts`](../../musubi/ai/src/accounts.ts), on neither class: nothing sells a plan or credits yet. On dev, [`dev-ledger.ts`](../../musubi/ai/scripts/dev-ledger.ts) runs the statements of the first by hand ([[#The operator's two routes]]).

Every method answers `{ ok: true, … }` or `{ ok: false, error }`, and none throws an error of its own. The binding itself can still fail, so a caller catches that.

| Error           | When                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `bad_request`   | The input does not decode, the feature is unknown or not allowed on this tier, or the wallet, permission or purchase does not match |
| `ai_off`        | The flag is off, a limit or the key is missing, or the day's cap is reached                                                         |
| `too_large`     | The whole request to the provider is over the feature's limit                                                                       |
| `rate_limited`  | More than 20 calls a minute from one profile                                                                                        |
| `duplicate`     | The `callId` was used before                                                                                                        |
| `no_payer`      | This call has no included AI, and, when it was asked for, no approval or loan either                                                |
| `limit_reached` | A source exists, and none can cover the call                                                                                        |
| `declined`      | The model refused                                                                                                                   |
| `unavailable`   | The provider, the database or the Worker failed                                                                                     |

Of these, only `declined` and `unavailable` can cost anything ([[#What a call is charged]]).

An amount is a whole number of millionths of a US dollar, at the provider's list price. A balance is always summed from `funds` and `calls`, never kept.

### What a caller must do

- **Check the person first.** `run` trusts the profile and group it is given. The caller checks that the profile may spend for the group.
- **Give each call its own random `callId`, made from no other id.** It is kept for ever, so one built from a profile or a wedding would name it for ever. Once a call is held its id is spent, whatever comes of it; one refused before the hold may be sent again.
- **Send `asOf` with every `setIncluded`.** It is the time, in epoch milliseconds, the caller read the state it sends, taken after its own change has committed and before the read. The Worker keeps it on the group's fund, and a call with an older one changes nothing and answers `{ ok: true }`, so the state read last wins in whatever order the calls arrive. Two sent with the same time apply in the order they arrive. Left out, the change applies whatever was read last, so Cire always sends it. A time that is not a whole number, or is over a minute ahead of the Worker's clock, is refused.
- **Start a permission with `approve` or `lend`, and change its limit with `changeLimit`.** The first two start a new permission when the last one has ended, so a page that changes a limit never sends them. `changeLimit` takes the permission's id, changes one of that wallet's live permissions, and answers `bad_request` for any other.
- **Never name a deleted profile or group in any call but a `forget` one.** The Worker keeps no list of what it has forgotten. A deleted owner named in `setIncluded`, a call run for a deleted group, or a loan or an approval for either writes the id again.
- **Never send a wallet id to Cire,** or an account id to this Worker. A wallet id is random, and osn-api alone knows whose it is, in `ai_wallets` ([[identity-model#Privacy Rules]]).

## Who calls it

| Caller   | Method                  | When                                                                                                                                         |
| -------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| osn-api  | `openWallet`, `approve` | An operator asks, on dev ([[#The operator's two routes]])                                                                                    |
| osn-api  | `exportRows`            | A person downloads their data ([[dsar#Art. 15 — Right of access]])                                                                           |
| osn-api  | `forget`                | Its run every six hours, for each profile and wallet that is gone ([[#The two queues]])                                                      |
| osn-api  | `tidy`                  | The same run                                                                                                                                 |
| osn-api  | `health`                | `GET /health/ai`                                                                                                                             |
| cire-api | `run`                   | An operator's probe, on dev                                                                                                                  |
| cire-api | `endAccess`             | A host's seat goes: in the background of the request that takes it, or at 04:30 UTC. A wedding is purged: at 04:30 UTC ([[#The two queues]]) |

Nothing calls `whoPays`, `setIncluded`, `lend`, `changeLimit`, `endPermission` or `usage` yet. cire-api's client has `whoPays` ready ([`services/ai.ts`](../../cire/api/src/services/ai.ts)).

Each caller decodes what comes back before it reads it, and treats a throw, no answer in time and an answer outside the contract as a failure with a fixed name. cire-api waits 30 seconds for a `run`, five more than the model gets, and 10 for any other call; osn-api waits 10, and 5 for `health`. A `run` that ends with no answer may still be charged, so cire-api's failure carries the `callId` it sent, for its caller and never for a log.

`AI_EXPECTED`, which both stacks set beside the binding, says the tier runs this Worker. With the binding lost, a deletion is then still queued, the drain logs `not_bound` and keeps its rows, and the export says what it could not read. A tier with neither, as production is, queues no profile and no wedding, and its export has no line about Musubi AI.

### The operator's two routes

Both are there while `OSN_ENV` is `dev` or `local`, take a bearer secret of their own, and answer 501 while it is unset ([[access-control]]).

| Route                                 | Body                          | Does                                                                                             | Answers                                                                       |
| ------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `POST /internal/ai/wallet` on osn-api | `{ profileId, monthlyLimit }` | Opens the wallet of the profile's account, and approves Cire to spend it for that profile        | `{ wallet, permission }`. Sent again, the same two, with the new limit        |
| `POST /internal/ai/probe` on cire-api | `{ profileId }`               | Runs `probe` for the profile, with a fixed text, in a group `probe_<uuid>` that names no wedding | `{ callId, paidBy }`, or 502 with `{ error, callId }`. Never the model's text |

Neither adds money. `bun musubi/ai/scripts/dev-ledger.ts add-funds --wallet <id> --amount <millionths of a US dollar> --source <id>` adds credits to an open wallet, once for each `source`. `dev-ledger.ts check-call --call <callId>` prints what a call was charged, its tokens, its model and its outcome. The script runs on `musubi-ai-db-dev` alone, with your own Wrangler sign-in.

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

| Order | Source                                                                  | `paidBy`   |
| ----- | ----------------------------------------------------------------------- | ---------- |
| 1     | The group's included AI                                                 | `included` |
| 2     | The person's own approval: their plan, then their credits               | `own`      |
| 3     | Loans to the group, the oldest first: each one's plan, then its credits | `shared`   |

With `asked: false`, a suggestion nobody requested, only included AI is tried. Of two plan periods that are both running, the one that ends first is spent first. An approval and a loan each have a monthly limit, counted by UTC month.

`whoPays` answers the same question without a hold. It prices the feature's largest input, so a smaller call may be paid by an earlier source.

### What a call is charged

| The provider's answer                                                                    | Error         | The payer pays | The day's and free limits count |
| ---------------------------------------------------------------------------------------- | ------------- | -------------- | ------------------------------- |
| A usable answer                                                                          | none          | the real cost  | the real cost                   |
| A refusal that is billed                                                                 | `declined`    | the real cost  | the real cost                   |
| A refusal before any output, in `cyber`, `cryptanalysis`, `general_harms` or no category | `declined`    | nothing        | nothing                         |
| An answer that cannot be used: cut off, or not in the feature's format                   | `unavailable` | the real cost  | the real cost                   |
| An HTTP error, a redirect, or a request that never left the Worker                       | `unavailable` | nothing        | nothing                         |
| A timeout, a lost connection, or a body that cannot be read                              | `unavailable` | nothing        | the whole hold                  |

The last row is on purpose. Anthropic may bill a call whose answer we lost, and a caller could cause one, so the payer is not charged, their monthly limit counts nothing, and the day's cap still stops a run of them.

A hold stops counting against a balance and a monthly limit after ten minutes, so a Worker that stops mid-call locks nothing for long. It counts towards that day's limits until it settles, and towards the owner's lifetime free limit until `tidy` expires it.

## The limits

| Limit                                                           | Var                               | Dev value          | Stops                                 |
| --------------------------------------------------------------- | --------------------------------- | ------------------ | ------------------------------------- |
| Every call of a UTC day                                         | `AI_DAILY_CAP`                    | `5000000` (US$5)   | **All AI, paid use included**         |
| Every free group's calls of a UTC day                           | `AI_FREE_DAILY_CAP`               | `1000000` (US$1)   | Free groups' included AI              |
| One owner's free groups, for ever                               | `AI_FREE_OWNER_CAP`               | `200000` (US$0.20) | That owner's free groups' included AI |
| A profile's calls a minute, counted in each Cloudflare location | the binding `RL_AI_PROFILE_20_60` | 20                 | That profile's calls                  |

> [!warning] The day's cap is an emergency stop
> A call whose hold does not fit under what is left of it is refused with `ai_off`, whoever pays. Once it is spent nobody's call runs until 00:00 UTC, people spending their own plan or credits included. It bounds the damage from a bug or abuse. Production's value must sit well above a normal day's use, or a busy day turns AI off for people who have paid.

A limit that is missing or is not a whole number turns AI off. None has a default in code. The dev values are for testing.

The day's and the free limits are kept totals, in `day_spend` and `free_use`, changed in the same batch as the call. Each call keeps what it adds to its day in `counted`, so a day's calls add up to its total. A group is free when `setIncluded` says so, and its use counts against the profile named as `owner`. Deleting a group gives that owner nothing back.

## Endings

| Event                                                                              | Method                                                                | What goes                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A lender ends a loan, or an approval                                               | `endPermission`                                                       | The next call cannot use it; one already running finishes and is charged                                                                                                                  |
| A lender leaves a group, as a host who leaves a wedding or is removed from it does | `endAccess`, with the group and the lender in `loans`                 | The same                                                                                                                                                                                  |
| A group is deleted, as a wedding is when it is purged                              | `endAccess`, with it in `groups`                                      | Its included AI goes and its loans end. Its id is cleared from `permissions` and `calls`. What it spent still counts for its owner                                                        |
| A profile is deleted                                                               | `forget`, with it in `profiles`                                       | Its permissions end and its `free_use` goes. Its id is cleared from `permissions`, `funds` and `calls`. A free group it owned gets no included AI until `setIncluded` names another owner |
| An account is deleted                                                              | `forget`, with its wallet in `wallets` and its profiles in `profiles` | The wallet goes, with its funds, their changes and its permissions. Each profile goes as in the row above                                                                                 |
| 90 days pass                                                                       | `tidy`                                                                | A call loses its profile, group, free owner and permission. It keeps its `call_id`, its amounts and its `fund_id`                                                                         |

`forget` takes up to 200 wallets and 200 profiles, at least one id in all, and does it in one batch: one id that does not decode refuses the whole call and changes nothing. `endAccess` takes up to 200 loans and 200 groups by the same rule, in one batch of five statements, and changes the rows of `cire` alone.

### The two queues

A deletion never waits for this Worker. The batch that deletes a row queues what the Worker has to forget, in a statement that runs before it, and a scheduled run sends the queue until the Worker answers `ok`.

|                      | osn-api                                                                                                                                              | cire-api                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table                | `ai_forgets` in osn-api's database                                                                                                                   | `ai_endings` in cire's                                                                                                                                                                                                                                                                                                              |
| A row                | A wallet or a profile                                                                                                                                | A profile's seat on a wedding, or a whole wedding (an empty `profile_id`)                                                                                                                                                                                                                                                           |
| Queued by            | The deletion of a profile, and the hard delete of an account, for its wallet and each profile                                                        | Everything that takes a seat (a host removed or leaving, a host's removal of their Cire data, an account's erasure, an operator's erasure, a replay after a restore), and the purge                                                                                                                                                 |
| Sent by              | The run every six hours, after the hard deletes: at most 200 rows in one `forget`. When that fails, the two halves are sent once each                | The run at 04:30 UTC: at most five passes, each of at most 200 rows in one `endAccess`, and its two halves once each when that fails. It stops when no row is left, and after a pass that cleared none, unless the Worker refused it and other rows wait. The request that takes a host's seat sends that one row in its background |
| Sent only when       | The wallet or profile is gone                                                                                                                        | A whole wedding's row: the wedding is gone. A seat's: always, so a person who is seated again has to lend again                                                                                                                                                                                                                     |
| A failure            | Keeps the rows and stamps `failed_at`, so they go behind every row queued before that. A binding that is not there keeps the rows and stamps nothing | The same                                                                                                                                                                                                                                                                                                                            |
| Waits                | While the deletion sweeps are stopped for a restore ([[backup-dr]])                                                                                  | The same                                                                                                                                                                                                                                                                                                                            |
| Log line, with no id | `Musubi AI forget failed`                                                                                                                            | `Musubi AI ending failed`                                                                                                                                                                                                                                                                                                           |

One "Remove my Cire data" call queues at most 206 rows, 200 seats below owner and 6 owner seats, and an account's erasure at most 210, so a run clears four of either. A row the Worker refuses holds back half as many others each pass, as each pass splits its rows at random. What fails last goes behind the rest.

Both log lines are errors, one for each pass that keeps rows, with a reason, how many rows still wait, and the age in hours of the oldest that failed. A profile, a seat or a wedding is queued only where `AI_EXPECTED` or the binding says the Worker runs. A wallet is queued wherever it has a row.

**A call keeps its fund's id,** because the balance is summed by it. So an old call can be traced to a wallet through the fund, until the wallet is deleted, or to a wedding until the wedding is. After that nothing links them, as long as callers keep to random call ids: every fund's id is random, and the purchase it came from is only in `fund_changes`, which goes with the wallet.

`tidy` first marks each call open for over an hour as `expired`, and gives a free one's hold back to its owner's limit, both in one batch. Then it clears the ids of old calls, 500 at a time and at most 2,500 in a run, with 75 ms between two. It never clears an open call's. A failure undoes nothing before it, and a run that stops at its bound leaves the rest to the next one. The Worker has no cron, because the dev account has no trigger to spare ([[free-tier-limits#Cloudflare Workers]]): osn-api calls `tidy` in its own run every six hours, waits ten seconds at most, and logs `scheduled Musubi AI tidy failed` with a reason when it fails.

## Turning it on

On dev, in this order:

1. Make a [workspace](https://platform.claude.com/docs/en/manage-claude/workspaces) for it in the Claude Console, with a monthly spend limit and a [default inference geography](https://platform.claude.com/docs/en/manage-claude/data-residency) of **global**. The limit belongs to the workspace, not to a key. Anthropic charges 1.1 times the price for US-only inference; [`src/price.ts`](../../musubi/ai/src/price.ts) holds the global prices and the Worker sends no geography, so under a US default we would record too little.
2. Make a key scoped to that workspace, owned by a service account, so it outlives the person who made it.
3. Set it as `MUSUBI_AI_ANTHROPIC_KEY` in the `dev` GitHub Environment, with no newline at its end ([[infrastructure-as-code#GitHub Environment secrets]] has the command). It is optional: without it the stack deploys and AI stays off. A value that does not start `sk-ant-`, holds whitespace, or has `admin`, `oat`, `ort`, `sid` or `req` after `sk-ant-` stops the whole musubi stack's deploy before anything is written.
4. Dispatch **Deploy** for the musubi stack. A new secret alone deploys nothing. `AI_ENABLED` is `"true"` on the `dev` stage alone, in `musubiDeclaration` ([`musubi/infra/src/declaration.ts`](../../musubi/infra/src/declaration.ts)), and AI2 in `musubi/infra/tests/ai-stack.test.ts` pins it. Any other value is off, and an investigation stage has `"false"`.
5. Make one real call, which is the only thing that shows AI is on: `/health/ai` does not say. With a secret of at least 32 characters put on each of the two Workers for this run ([[access-control]]):
   1. `POST /internal/ai/wallet` on osn-api with a profile and a monthly limit. Keep the `wallet` it answers.
   2. `bun musubi/ai/scripts/dev-ledger.ts add-funds` with that wallet, an amount and a `source` of your own.
   3. `POST /internal/ai/probe` on cire-api with the same profile. A 200 with `"paidBy": "own"` is a call Anthropic answered.
   4. `dev-ledger.ts check-call --call <callId>` prints what it was charged.
   5. Delete both secrets, then run the check below. It exits 1 until both are gone, and nothing else on dev says that one was left behind. It needs the dev account's id, and a Wrangler sign-in or token for that account ([[infrastructure-as-code]]).

      ```bash
      env CLOUDFLARE_ACCOUNT_ID=<dev account id> bun run --cwd shared/infra secrets:check-live -- --tier dev
      ```

A refusal with `ai_off` logs `musubi_ai: configuration missing or malformed; AI is off` in `musubi-ai-dev`'s logs, with what is missing.

To turn it off, set `AI_ENABLED` to `"false"` there and in AI2, and deploy. Included AI, wallets and `tidy` work with the flag off; only `run` and `whoPays` answer `ai_off`.

**Before production,** the owner has to accept Anthropic's data processing agreement and confirm that it does not train on what the API is sent ([[subprocessors]]), and set the real limits. Two gaps a restore opens have to be closed too ([[backup-dr#Failure modes and mitigations]]):

- `osn-db` put back to before a wallet was opened loses the wallet's id. The account's next wallet is a new one, and the approval the lost one holds then refuses it: the operator's route answers 409 `held_by_another_wallet`. The lost wallet is in no export and no deletion.
- `musubi-ai-db` put back brings back rows that were forgotten since. A queue's row is deleted once the Worker answers, so nothing sends them again. It is the gap englishstreetventures/osn#2733 closes for the billing Worker.

Measure a `forget` of 200 profiles with many calls each too: it clears their ids from every call in one batch, and the ledger takes no hold and no settle until that ends. If one takes over about a second (`meta.duration`), lower `FORGETS_PER_PASS` in [`ai-forgets.ts`](../../osn/api/src/services/ai-forgets.ts), and have a run make more passes.

The two filtered installs in [`production-release.yml`](../../.github/workflows/production-release.yml) that name `@musubi/infra` must then name `@musubi/ai` too: the stack bundles it by path, and `@musubi/infra` does not depend on it.

The key is on this Worker alone, and the inventory forbids it on every other. This Worker in turn may never hold `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS` or `ANTHROPIC_LOG`: the SDK reads each from the environment, and `ANTHROPIC_LOG=debug` would print what is sent. The client also sets its own key, address and log level, so for those three the ban is a second guard.

## Health and deploys

`GET /health/ai` on osn-api answers 200 `{ "ok": true }` when the Worker has read its database, and 503 `{ "ok": false }` when none is bound, it throws, it refuses, it answers outside its contract or it takes over five seconds. It takes `INTERNAL_SERVICE_SECRET` as a bearer and allows ten calls a minute from one address, as `/health/coordination` does. It never says whether AI is on. osn-api on production serves the route too, and answers 503.

Each 503 logs `Musubi AI health check failed` in **osn-api's** logs, with a reason:

| Reason                    | Means                                                            | Do                                                                                                                                                                             |
| ------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `not_bound`               | osn-api has no `AI` binding. Always so on production             | On dev, compare osn-api with `musubiDeclaration` and deploy                                                                                                                    |
| `threw`                   | The call over the binding failed                                 | Read `musubi-ai-dev`'s logs; a Worker that does not start shows there                                                                                                          |
| `refused`                 | The Worker could not read its database, or our code failed there | Read its logs for `musubi_ai: the database failed` and its `code`, `musubi_ai: no database is bound`, `musubi_ai: call failed unexpectedly` or `musubi_ai: the runtime failed` |
| `answer_outside_contract` | The two Workers disagree on the answer's shape                   | Deploy the whole musubi stack from one commit                                                                                                                                  |
| `timed_out`               | No answer in five seconds                                        | Read `musubi-ai-dev`'s logs, and check D1's status                                                                                                                             |

The musubi stack's dev job asks it after osn-api's own check has passed ([[dev-environment#2. How a deploy runs]]). A wrong answer rolls `musubi-ai-dev` back to its last version, if this run uploaded a new one. The rollback leaves the database's migrations in place, and a first deploy has nothing to go back to ([[production-deploy#The automatic check]]).

> [!warning] This Worker can hold back osn-api
> It is in osn-api's stack.
>
> - **Its upload or its migration fails on dev:** osn-api's dev deploy stops with it, and osn-api's own changes wait to reach production until a dev deploy passes.
> - **Its check is red on dev:** the musubi stack job fails. A production release that changes `musubi/infra/` or `shared/infra/` then holds the whole musubi stack back, osn-api included, unless a recent successful dev run of that job deployed the same content of both folders, or the release is forced. Any other release of the stack still ships.

## What it reads

The balance is summed on each hold, so a hold reads every call its payer's fund has ever paid for. It tries the sources in order and sums a later one's calls only when no earlier one can cover the cost.

| Read                                                               | Rows   |
| ------------------------------------------------------------------ | ------ |
| A hold, in a near-empty database                                   | 24     |
| … beside 1,000 calls today                                         | 26     |
| … beside 1,000 unrelated wallets, funds, changes and loans as well | 31     |
| … on a fund that has paid 10,000 calls before this month           | 10,033 |
| A hold, on a fund that has paid 10,000 calls this month            | 20,018 |
| `whoPays`, on that fund                                            | 20,013 |
| `usage`, for that fund's wallet                                    | 20,213 |
| `exportRows`, for a wallet with no calls                           | 30     |
| … for a wallet with 1,000 calls, on its one page                   | 7,023  |
| … for a wallet with 10,000 calls, all of its 5 pages               | 70,107 |

With several payers, where the person's own credits and each of two loans to the group have paid 10,000 calls this month:

| The hold                                            | Rows   |
| --------------------------------------------------- | ------ |
| The group's included AI pays                        | 23     |
| Their own credits pay                               | 20,034 |
| Their own limit is reached, and the first loan pays | 50,037 |
| Every limit is reached, so nobody pays              | 30,029 |
| The day's cap is reached                            | 10     |

_Measured 2026-12-23 at commit 48eece780, on Miniflare's D1 — the first four: `bun test tests/d1/payment.test.ts -t T3` in `tools/local-ai`, whose `results.json` holds each. The rest: an untracked test beside it that seeds finished calls this month on each wallet's credits and permission, then sums `meta.rows_read` over what each method sends. The order of random ids moves some of these by a row. `tests/d1/payers.test.ts` holds the shape of the second table on 1,000 calls. The three `exportRows` rows: 2026-12-24 at commit 1315cc463 with pages of 2,000 calls, an untracked test that seeds calls the person ran on their own credits and sums `meta.rows_read` over every page._

The dev account may read five million rows a day in all ([[free-tier-limits#Cloudflare D1]]). On a fund with 10,000 calls, about 500 holds would spend it all when those are from before this month, and about 250 when they are this month's: a call on an approval or a loan sums them a second time, for its monthly limit. `usage` on a busy one costs what a hold does, so a page that shows it must not poll it. An export of 10,000 calls reads 1.4% of the day. Each page starts where the last one ended, by `created_at` in the index of each of the three ways a call can be the person's. An account may ask for one export a day.

A page holds 2,000 calls (`CALLS_A_PAGE` in [`src/export.ts`](../../musubi/ai/src/export.ts)), which bounds what one call to this Worker reads and answers. It does not bound osn-api's CPU, which a Worker counts over the whole request: four pages of 500 cost 8.7 ms, and one of 2,000 cost 8.5 to 10.1. What counts is how many calls the export holds, against the 10 ms a request may use on Workers Free, which dev runs on:

| Calls  | CPU, median   | CPU, first run in a new process |
| ------ | ------------- | ------------------------------- |
| 500    | 2.8 to 3.9 ms | 21 to 27 ms                     |
| 1,000  | 5.0 ms        | 26 ms                           |
| 2,000  | 8.7 ms        | 38 ms                           |
| 10,000 | 39 ms         | 116 ms                          |

So on dev an export of more than about 2,000 calls may be stopped part way, and then has no `end` line. Production runs on Workers Paid, whose limit is 30 seconds. At most 20 pages, 40,000 calls, go in one export; past that it says `truncated` ([[dsar#Art. 15 — Right of access]]).

_Measured 2026-12-24 at commit 12ec7858d — an untracked script under Node 24, 40 runs a row, that decodes each page and writes its lines with osn-api's own `exportLines` and stream, in pages of 500 for every row of the table, on a Mac whose load average was about 300, so a quiet machine is faster. Not measured on workerd or on dev._

A call writes rows too. In a near-empty local database:

| A call                          | Hold     | Settle | In all   |
| ------------------------------- | -------- | ------ | -------- |
| On free included AI             | 10 to 11 | 3      | 13 to 14 |
| On paid included AI             | 8        | 2      | 10       |
| On one's own credits, or a loan | 9        | 2      | 11       |

An owner's first free call is the one whose hold writes 11. `tidy` writes each call once more after 90 days, to clear its ids; that is not counted here. A run of it that clears its most, 2,500 calls, reads 12,506 rows and writes 2,500, and one with nothing to do reads 9. The dev account may write 100,000 rows a day in all ([[free-tier-limits#Cloudflare D1]]).

_Measured 2026-12-23 at commit 48eece780, on Miniflare's D1 — an untracked test beside `payment.test.ts` in `tools/local-ai/tests/d1` that runs three calls of each kind, each kind on a database of its own, and `tidy` three times over 20,000 old calls, and sums `meta.rows_written` and `meta.rows_read` over the statements each sends._

## Watching it

No log line, span or metric holds a prompt, an answer or an id. No error does either, but for the one cire-api fails a `run` with, which carries the call's id to its caller. No table holds a prompt or an answer. A provider error is logged by its `status` and `type`, never its message, which can quote the prompt. The tables that hold ids are in [[data-map]].

No metric reaches an exporter on any runtime yet ([[metrics]], englishstreetventures/osn#501), so logs and spans are what can be read today.

| Signal                             | What                                                                                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `musubi.ai.calls`                  | Every `run`, by `feature`, `outcome` and `paid_by` ([[metrics]])                                                                                                                                                       |
| `musubi.ai.spend`                  | Millionths of a US dollar charged, by `feature`, `model` and `paid_by`, counted once the settle is written                                                                                                             |
| `osn.ai.forgets`                   | osn-api's queued forgets, by `kind` and `outcome`                                                                                                                                                                      |
| `cire.ai.calls`, `cire.ai.endings` | cire-api's calls by `method` and `outcome`, and its queued endings by `kind` and `outcome`                                                                                                                             |
| Spans                              | `musubi_ai.<method>`, and inside a `run`, `musubi_ai.hold`, `musubi_ai.provider` and `musubi_ai.settle`. Each has `product` and `outcome`; `run`, `whoPays`, the hold and the provider also have `feature` and `model` |

Each error below is in the logs of `musubi-ai-dev`, and names no call or person. Where the two Workers' logs are: [[overview]].

| Log line                                                                                                                     | Means                                                                                                                                                                                    | Do                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `musubi_ai: configuration missing or malformed; AI is off`                                                                   | The flag is on, and `missing` names each limit or key that is absent or not a whole number                                                                                               | Correct it and deploy                                                                                                                    |
| `musubi_ai: the day's spending cap is reached`                                                                               | A call, or a `whoPays`, did not fit under the day's cap                                                                                                                                  | Find what spent it in `day_spend` and `calls` before raising the cap                                                                     |
| `musubi_ai: the provider failed`                                                                                             | An HTTP error or a redirect (`status` holds it), a timeout, a lost connection, an unreadable answer, or a request that never left                                                        | On 401 or 403, replace the key in the `dev` Environment and dispatch **Deploy**; a new secret alone deploys nothing. On 429 or 5xx, wait |
| `musubi_ai: the provider's answer cannot be used`                                                                            | Cut off, or not in the feature's format; the payer was charged                                                                                                                           | Read `stopReason`. For `max_tokens`, raise the feature's output limit                                                                    |
| `musubi_ai: the feature's output check threw`                                                                                | A fault in the feature's own schema; the payer was charged                                                                                                                               | Correct the feature                                                                                                                      |
| `musubi_ai: a call cost more than its hold`                                                                                  | The real cost was charged; the estimate is too low                                                                                                                                       | Raise the estimate in `src/price.ts`                                                                                                     |
| `musubi_ai: a settle found no open call, and its cost was not charged`                                                       | The call's row was expired, or gone, before its answer came. `charged` and `counted` hold what was not written; the caller still got the answer, and `musubi.ai.spend` does not count it | Find why the call ran past an hour, or what else wrote to `calls`                                                                        |
| `musubi_ai: a settle was given up, and its cost may not be charged`                                                          | The database failed twice. `charged` holds the cost, 0 after a failed hold. No row can be corrected by hand from it                                                                      | Treat it as the next row                                                                                                                 |
| `musubi_ai: the database failed`                                                                                             | D1 refused a statement; `code` holds SQLite's name for the fault, or `unknown` when D1's error has none                                                                                  | Check the account's daily rows ([[free-tier-limits#Cloudflare D1]]), then the last migration                                             |
| `musubi_ai: tidy left old calls for its next run` (a warning)                                                                | At least 2,500 calls were due. `cleared` holds how many this run did                                                                                                                     | Nothing for one run. If every run says so, more calls are made in six hours than it clears: raise its bound in `src/accounts.ts`         |
| `musubi_ai: no database is bound`, `musubi_ai: no rate limiter is bound`                                                     | The deploy lacks a binding                                                                                                                                                               | Compare the Worker with `musubiDeclaration` and deploy                                                                                   |
| `musubi_ai: call failed unexpectedly`, `musubi_ai: asking the provider failed unexpectedly`, `musubi_ai: the runtime failed` | A fault in our code                                                                                                                                                                      | Roll back to the last good deploy, then correct it                                                                                       |

The callers' own lines, in **osn-api's** and **cire-api's** logs:

| Log line                                                                  | Means                                                                                                                                                         | Do                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Musubi AI forget failed` (osn-api), `Musubi AI ending failed` (cire-api) | Rows of a queue were kept. `reason` is `not_bound`, `threw`, `timed_out`, `answer_outside_contract` or the Worker's own error; `waiting` counts the rows left | One run: nothing, the next sends them again. Every run: a deleted person's ids are still held. For `not_bound`, compare the caller with its declaration and deploy; otherwise read `musubi-ai-dev`'s logs                                            |
| `Musubi AI export page failed` (osn-api)                                  | An export went out with a gap, and says so ([[dsar#Art. 15 — Right of access]])                                                                               | Read `musubi-ai-dev`'s logs. For `truncated`, the person has more than 40,000 calls: raise `AI_PAGES_AT_MOST` in `osn/api/src/services/account-export.ts` on a tier whose CPU allows it, and leave room under the 32 Worker calls a request may make |
| `Musubi AI call failed` (cire-api)                                        | A `run` or a `whoPays` got no answer cire-api could read. The call may still be charged                                                                       | Read `musubi-ai-dev`'s logs                                                                                                                                                                                                                          |

## Running it locally

`bun run dev:osn` and `bun run dev:cire` start the Worker beside the APIs, from [`tools/local-ai`](../../tools/local-ai): the bundle the stack deploys, in workerd, on a local database. A stand-in answers for Anthropic and refuses every other address, so no key is needed and nothing is spent.

|                  |                                                                                                                                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Address          | `https://ai.musubi.localhost`, or `http://127.0.0.1:8791` with `bun run --cwd tools/local-ai start` ([[devloop-urls]])                                                                                                 |
| Calls            | `POST /cire/<method>` for `CireAi` and `POST /account/<method>` for `AiAccount`, with the arguments as a JSON array. A Bun server has no service binding, so osn-api and cire-api reach it here, through `AI_HTTP_URL` |
| `AI_LOCAL_PORT`  | The port; else the `PORT` portless gives, else 8791. `0` takes a free one                                                                                                                                              |
| `AI_LOCAL_STATE` | Where the database is kept; `.local-ai/` at the repository root, which git ignores. Remove it to start again                                                                                                           |

A `probe` answers `no_payer` until somebody can pay. Give its group included AI:

```bash
curl -X POST http://127.0.0.1:8791/cire/setIncluded -H 'content-type: application/json' \
  -d '[{"group":"group_1","amount":1000000,"owner":"usr_1","free":false}]'
```

The bridge answers 403 to a request for a host that is not loopback or `*.localhost`, to one a proxy passed on for another machine, and to one with an `Origin`, as every browser `POST` has. Miniflare's own port, behind it, answers 403 without a secret drawn at each start.

## Testing it

`bun run --cwd tools/local-ai test:d1` runs the bundle the stack deploys in workerd, on Miniflare's D1, against a stand-in for Anthropic that refuses every other address. Each case writes its answers, rows and requests to `e2e-artifacts/musubi-ai/results.json`, with ids replaced and times left out, so two runs write the same bytes. CI runs it in the D1 job and uploads the file as `musubi-ai-local`.

Two more bind the same bundle to its callers' bundles, in the `test:d1` of each package:

- `tests/workerd/ai-binding.test.ts` in `musubi/infra`, with osn-api: it asks `/health/ai`, exports an account's rows, and has the scheduled run forget a deleted account, once while the Worker answers and once after a run it could not take.
- `tests/workerd/ai-binding.test.ts` in `cire/infra`, with cire-api: a probe one profile pays for and one nobody does, a host's loan ended as the host leaves, and a purged wedding forgotten.

They write `osn.json` and `cire.json` to `e2e-artifacts/musubi-ai-connect/`, the same bytes on each run, and CI uploads both as `musubi-ai-connect`.

In `musubi/ai`, `tests/entry.test.ts` checks that a call's spans reach the Workers tracer, `tests/price.test.ts` checks the arithmetic of the prices, and `tests/db/ddl-lockstep.test.ts` that the migrations build what the schema declares.
