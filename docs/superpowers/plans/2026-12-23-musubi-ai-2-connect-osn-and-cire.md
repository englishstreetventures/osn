# Musubi AI, phase 2: osn-api and cire-api use the Worker

Issue: englishstreetventures/osn#2771 · Epic: englishstreetventures/osn#2770 · Written against `origin/main` at 3b1a78505, 2026-12-24

**Goal:** a deleted account, profile or wedding, and a lender who leaves one, is forgotten by the Musubi AI Worker even when it is down; a person's export holds their Musubi AI rows; and cire-api can make one real model call on dev, paid from a wallet osn-api opened.

**Spec:** `docs/superpowers/specs/2026-12-22-musubi-ai-worker-design.md` (approved 2026-12-23), §Who is paying, §Endings, §Done when. The caller's contract is `wiki/musubi/ai-worker.md` §What a caller must do.

## Global Constraints

- Every Global Constraint of phase 1's plan (`2026-12-23-musubi-ai-1-worker.md`) that names data, money, the provider key or the SDK still holds, the forbidden `ANTHROPIC_*` names among them. The ones this phase leans on follow.
- No prompt and no answer is stored, in a table, a log, a span or a metric. No log line, span, metric or error holds an id of a person, wallet, wedding or call.
- Amounts are whole numbers of millionths of a US dollar.
- `MUSUBI_AI_ANTHROPIC_KEY` stays on the AI Worker alone.
- No account id leaves osn-api, and no wallet id reaches Cire.
- A wedding, profile or account deletion never waits for the Worker, and is never lost if the Worker is down.
- Weddings, profiles and accounts deleted before the binding existed need nothing: the Worker holds nothing of theirs.
- Production gets no binding, table row, route or flag from this phase that does anything. The two migrations run there and their tables stay empty.
- Each call has a random `callId`, made from no other id.
- Everything in `AGENTS.md`. Effect Schema decodes in both services; cire's routes decode JSON with it too.

## Decided

1. **Queue wherever the Worker is expected, not only where it is bound** (this plan). A wallet's forget is queued from its `ai_wallets` row, on every tier: the row is the proof that there is something to forget, and production has none. A profile's and Cire's are queued when `aiExpected(env)` holds: `AI` is bound, or the variable `AI_EXPECTED` is `"true"`. `musubiDeclaration` sets it for osn-api on every stage that binds the Worker, and `cireDeclaration` on `dev` alone. Its one reader in each service is `aiExpected`. So a binding dropped by mistake keeps its rows, and each run that finds rows logs an error. `OSN_ENV` cannot say this: cire's is `dev` on an investigation stage too, which binds nothing. Production sets neither, so it keeps no deleted person's id.
2. **Explicit statements, not database triggers** (this plan), as `queueBillingForgets` does. A trigger is lost without a word when a migration rebuilds its table, and it would write rows on production. Task 5 has a test that lists every place cire-api deletes a seat or a wedding, so a new one fails until it queues.
3. **The end of a loan is queued like the rest** (this plan). The spec asks only that Cire tells the Worker. A lost call would leave a person paying for a wedding they have left.
4. **A late end may end a newer loan** (this plan): someone who loses their seat, comes back and lends again before the row of the old seat is sent loses the new loan and must lend again. The other way round, money is spent that nobody offered. The window is from any removal not sent in its own request, or whose call failed, to the run that sends its row. A removal of all of a person's Cire data and an erasure leave every row to the daily run, so no failure is needed: the window is up to a day, and longer while the sweep stop stands or more than 1,000 rows wait. Closing it needs a new column in the Worker's `permissions`. **The owner may choose otherwise**: it is on the handoff's list.
5. **The rotated-session sweep's default falls from 10 chunks to 8** (this plan). osn-api's cron is at 48 to 50 of its 50 D1 queries on dev (`wiki/shared/free-tier-limits.md`), and the new drain needs 2. That is 4,000 records a run in place of 5,000. Production sets its own value and does not change.
6. **cire-api drains on its `30 4 * * *` trigger** (this plan), which spends at most 20 of 50 queries on its own job and runs half an hour after the purge. A run makes at most five passes of 200 rows, one call each and two more when that fails: at most 15 statements, so 35 of 50, and 15 Worker calls of the 31 left to it. It reads the sweep stop before each pass, so 5 R2 reads. One call of a removal queues at most 206 rows and one of an erasure 210, so a run clears four of either. Someone who removes all their Cire data waits for that run, at most a day: those calls have no statement to spare (task 5). Someone who leaves one wedding does not wait.
7. **cire-api is bound on the `dev` stage only** (the outline). An investigation stage of the cire stack would otherwise need a musubi stage of the same name. `AI_ENABLED` is `"true"` on `dev` alone too, and stays `"false"` on an investigation stage.
8. **Two dev-only operator routes** (this plan), each behind its own bearer that an operator puts on the Worker for one run and deletes after. They answer 404 unless `OSN_ENV` is exactly `dev` or `local`; unset is 404. Both names follow `CIRE_OPERATOR_ERASURE_SECRET` in `shared/infra/src/secrets/inventory.ts:237`: neither required nor optional on any tier, so no deploy uploads or overwrites one, and **forbidden on production** and on every other Worker. Each is read from the `env` a request arrives with, never from the app an isolate keeps.
9. **The export leaves other people out** (this plan). A call somebody else ran on this person's money is only `{ ranBy: "someone_else", paidBy, charged, day }`, with the UTC day. For a call this person ran on another's loan it says `paidBy: "shared"` and gives no fund, permission, model, tokens or cost, since a price list turns tokens into the cost. After 90 days the Worker no longer knows who ran a call, and the export says so rather than "someone else".
10. **`AiAccount.forget({ wallets, profiles })` replaces `forgetWallet` and `forgetProfile`** (this plan). Nothing calls those two yet. One call takes up to 200 ids in one batch, so one run keeps up with what the hard delete queues on dev, at most 24 rows. Production could queue 300 a run at its present settings, so the phase that binds it must add a pass. A run costs at most 3 Worker invocations of the 32 it may start: 24 + 1 + 3 = 28 at production's three billing passes.
11. **No product route deletes a profile today**: `POST /profiles/delete` answers 409 until englishstreetventures/osn#2989 (`osn/api/src/routes/profile.ts:169`), and only the operator's replay reaches `deleteProfile`. The row is queued there all the same, and the cron sends it.
12. **The drains wait on the sweep stop** (this plan), like the hard delete and the purge, and so do the two host routes' background drains: the stop is set before a restore, which may bring back what a queued row names.
13. **A host's removal takes at most 6 of the account's owner seats a call, on every tier** (this plan), always whole weddings and at least one. Each owner seat that goes sends its own notice, 3 statements, so the seats bound a call as much as the weddings do. An account holds up to 5 profiles, so one wedding always fits. A person with more owner seats is answered `not_finished`, and the portal calls again as it does for more weddings. **This changes production.** The erasure and the operator's erasure send no notice for each seat and keep their caps.

## Files

| File | Holds |
|---|---|
| `musubi/ai/src/contract.ts`, `src/export.ts`, `src/entry.ts` | `AiAccount.exportRows` and `AiAccount.forget` |
| `musubi/ai/src/accounts.ts` | `addFundsStatements`, taken out of `addFunds` |
| `musubi/ai/scripts/dev-ledger.ts` | `add-funds` and `check-call` on the dev database |
| `osn/db/src/schema/index.ts`, a generated migration | `ai_wallets`, `ai_forgets` |
| `osn/api/src/services/ai-wallets.ts` | the account's wallet id |
| `osn/api/src/services/ai-forgets.ts` | the queue and its drain |
| `osn/api/src/services/{profile,account-erasure,account-export,sweeps}.ts`, `src/index.ts`, `src/{app,build-deps,worker-app,local}.ts`, `src/services/auth/constants.ts` | their callers |
| `osn/api/src/routes/ai-operator.ts`, `src/lib/run-secret.ts` | `POST /internal/ai/wallet`, dev only |
| `osn/api/src/lib/local-ai.ts`, `cire/api/src/lib/local-ai.ts` | the binding over the local bridge |
| `cire/db/src/schema.ts` (or the file that holds `wedding_hosts`), a generated migration, `cire/api/src/db/setup.ts` | `ai_endings`, on all three schema surfaces |
| `cire/api/src/services/ai-endings.ts` | cire's queue and its drain |
| `cire/api/src/services/{hosts,account-erasure,maintenance-sweeps}.ts`, `src/routes/organiser-hosts.ts`, `src/{index,worker-app,app,local}.ts`, `src/lib/run-secret.ts` | their callers |
| `cire/api/src/services/ai.ts` | the client over the `AI` binding |
| `cire/api/src/routes/internal-ai-probe.ts` | `POST /internal/ai/probe`, dev only |
| `cire/infra/src/declaration.ts`, `shared/infra/src/service-binding.ts`, `shared/infra/src/secrets/inventory.ts`, `musubi/infra/src/declaration.ts` | the binding, the forbidden names, the flag |
| `tools/local-ai/src/{main,bridge,config,runner}.ts` | the HTTP bridge for the Bun dev servers |
| `shared/dev-urls/src/app-env.ts`, both `reads.test.ts` | `AI_HTTP_URL` |
| `cire/infra/turbo.json`, `musubi/infra/turbo.json`, `.github/workflows/ci.yml` | the proof's inputs, outputs and upload |

## Not covered by the spec

| Input or failure | What must happen | Task |
|---|---|---|
| The Worker throws, refuses, times out, or answers outside its contract | The row stays with `failed_at` set, and the next run sends it again | 2, 5 |
| A row is queued again while its call is out | The older call does not clear it | 2, 5 |
| A deletion is refused inside its batch (last profile, last owner, a held wedding) | Nothing is queued | 2, 5 |
| Two requests open one account's wallet at once | Both get the same id | 2 |
| A wallet is asked for while the account's deletion is pending | Refused; no row is written | 2 |
| The export runs while the Worker is down | One `degraded` line; every other section is whole | 3 |
| More calls than one page | Every call appears once | 1, 3 |
| Either operator route on production, with no secret, a short one or a wrong one | 404, 501, 501, 401 | 4, 6 |
| A host is removed who had no seat, by any id the owner types | Nothing is queued | 5 |
| The sweep stop stands | No row is sent | 2, 5 |
| A profile, wallet or wedding a row names exists again | The row is not read, so it takes no place in the pass | 2, 5 |
| One bad id among many | The rest still go | 2, 5 |

## Tasks

Run in order. Each builds on the one before, and tasks 2 to 4 all edit osn-api.

### Task 1: the Worker answers an export, forgets in one call, and funds can be added on dev

**Produces**
```ts
interface ExportRowsInput { readonly wallet: string | null; readonly profiles: readonly string[]; readonly after: { readonly at: number; readonly row: number } | null }
type ExportedCall =
  | { readonly ranBy: "you"; readonly feature: string; readonly model: string | null; readonly paidBy: PaidBy; readonly group: string | null;
      readonly charged: number | null; readonly inputTokens: number | null; readonly outputTokens: number | null;
      readonly outcome: string; readonly at: number }
  | { readonly ranBy: "someone_else" | "no_longer_known"; readonly paidBy: PaidBy; readonly charged: number; readonly day: number };
interface ForgetInput { readonly wallets: readonly string[]; readonly profiles: readonly string[] }   // answers Done
type ExportRowsAnswer =
  | { readonly ok: true; readonly funds: readonly ExportedFund[]; readonly changes: readonly ExportedChange[];
      readonly permissions: readonly PermissionUsage[]; readonly freeUse: readonly ExportedFreeUse[];
      readonly calls: readonly ExportedCall[]; readonly next: { readonly at: number; readonly row: number } | null }
  | Refused;
```
`ExportedFund` is `{ kind, group, amount, startsAt, endsAt, createdAt }` for the wallet's funds and for each included fund whose `owner_profile` is one of `profiles`. `ExportedChange` is `{ source, amount, createdAt }` of the wallet's funds. `ExportedFreeUse` is `{ product, profile, spent }`.

- `exportRows` is on `AiAccount` alone. `profiles` is decoded as 1 to 100 ids, `after` as two whole numbers or null, `wallet` as an id or null. All of it is one D1 batch of reads.
- A call is included when its `profile_id` or `free_owner` is one of `profiles`, or its `fund_id` is a fund of the wallet. The three are a `UNION` of three selects, each on its own index, whose second column is `created_at`, never one `OR`; each selects the same columns, `rowid` among them, so the `UNION` drops a call that matches twice. Pages are keyset by `(created_at, rowid)`, which each of those indexes can seek, 2,000 at a time; `next` is the last pair, or null on the last page. `funds`, `changes`, `permissions` and `freeUse` are filled only when `after` is null.
- `ranBy` is `"you"` when `profile_id` is one of `profiles`, `"no_longer_known"` when it is null, else `"someone_else"`. For `"you"`, `model`, `charged` and both token counts are null when another wallet's loan paid.
- `forget` takes 0 to 200 ids of each kind, at least one in all, and does in one batch what the two methods it replaces did, each list read with `json_each`. Those methods, their tests' calls and the five wiki pages that name them (`git grep -nE 'forgetWallet|forgetProfile'`) move to it; no assertion is dropped.
- `addFundsStatements(input, { id, at })` returns the four statements `addFunds` sends, and `addFunds` uses it.
- `bun musubi/ai/scripts/dev-ledger.ts add-funds --wallet <id> --amount <n> --source <id>` prints those statements with their values written in as SQL literals and runs them through `bunx --bun wrangler d1 execute musubi-ai-db-dev --remote`. It takes no database name, and refuses any `--env`. `check-call --call <id>` reads that call's `charged`, tokens, model and outcome, and prints them, and exits 1 when the outcome is not `ok`. It does not claim to check the charge: the Worker made both numbers from one answer. The check is against the Claude Console (§The real call).

**Steps**
- [ ] Failing tests in `tools/local-ai/tests/d1/export.test.ts`: a wallet with credits, a loan, an approval and 2,001 calls comes back whole over two pages with no call twice; another person's id appears nowhere in the answer; a call whose ids `tidy` has cleared is `no_longer_known`; no token count on a call another's loan paid; a profile with no wallet gets its free use and the calls it ran; `CireAi` has no `exportRows` and no `forget`; one `forget` of two wallets and three profiles leaves none of their ids in any table and touches no other's; one id that does not decode refuses the whole call and changes nothing. In `payment.test.ts`'s neighbour `dev-funds.test.ts`: the SQL the script prints, run on Miniflare's D1, leaves what `addFunds` leaves, and `addFunds` sent after it with the same source answers the same fund and adds nothing; an id with a quote in it is written safely.
- [ ] Commit the tests, write the code, commit.

**Check:** `bash scripts/heavy.sh bun run --cwd tools/local-ai test:d1` and `bun run --cwd musubi/ai test:run`, all passing. `tools/local-ai/turbo.json` gains `musubi/ai/scripts/**` in `test:d1`'s inputs.

### Task 2: osn-api keeps the wallet and forgets it

**Produces**
```ts
walletOf(accountId: string): Effect<string, WalletRefused | DatabaseError, Db>        // ai-wallets.ts
queueWalletForget(db, accountId, at), queueProfileForgets(db, which: SQL, at)          // ai-forgets.ts, statements
drainAiForgets(ai: AiForgetBinding | null, options?): Effect<DrainResult, never, Db>
```

- `ai_wallets`: `account_id` primary key referencing `accounts` with `ON DELETE CASCADE`, so osn-api rolled back to older code can still delete an account; `wallet_id` unique; `created_at`. `ai_forgets`: primary key `(kind, id)`, `kind` checked to be `wallet` or `profile`, `queued_at` and `failed_at` in epoch milliseconds, no foreign key.
- `walletOf` inserts a random `wal_` id with `INSERT … SELECT … FROM accounts WHERE` the account is live (`liveAccount` in `services/profile.ts`) `ON CONFLICT DO NOTHING`, then reads the row in the same batch. No row read: `WalletRefused`.
- Every queueing insert runs **before** its delete, selecting the rows that are about to go on the delete's own condition, as `queueBillingForgets` does. A refused delete then queues nothing.
- `deleteProfile` queues its profile when `aiExpected`. `hardDeleteAccount` queues the account's wallet, from its `ai_wallets` row, on every tier, and its profiles when `aiExpected`.
- A pass reads at most 200 rows whose profile, or whose wallet's `ai_wallets` row, no longer exists, by `COALESCE(failed_at, queued_at)`, so a row that failed goes to the back. It makes one `forget` call, 10 s at most. When that fails, it sends the two halves once each, at the same time: a bad id then holds back half as many each run. In one batch it deletes the rows that went and stamps `failed_at` on the rest, each only while `queued_at` is the one read. It returns first when there are no rows. With rows and no binding it sends nothing, keeps them and logs an error.
- A row queued twice takes the later `queued_at` and loses its `failed_at`, as in `queueBillingForgets`.
- In the hard delete, the wallet's insert comes before `accounts` goes, because of the cascade, and the profiles' before `users` goes.
- The cron runs one pass in the hard delete's chain, after the billing drain, so it waits on the sweep stop. `runLocalSweeps` runs it too. The last sweep then waits at most 20 s longer, inside the WARNING at `src/index.ts:195`: the call has its own timeout.
- `ROTATED_SESSION_SWEEP_MAX_CHUNKS` becomes 8.
- `deletion-replay.ts` counts `deleteProfile`'s statements (`profile_deleted: 14`): it becomes 15.
- The Bend law sets are not changed. `tests/laws/deletion-billing.test.ts` must still pass.

**Every way it can fail, one test each** (`tests/services/ai-forgets.test.ts`, `ai-wallets.test.ts`): each row marked 2 above; no profile queued where the Worker is not expected, and a wallet queued even there; rows kept on dev with no binding; the wallet and all profiles of a hard-deleted account queued, and another account's not; `deleteProfile` queues its profile; a hard delete that rolls back queues nothing; a logged failure holds no id. In `tests/d1/`: one cron run at its caps stays within 50 queries.

**Observability:** counter `osn.ai.forgets` with `kind` (`wallet`, `profile`) and `outcome` (`forgotten`, `refused`, `unavailable`, `failed`); span `musubi_ai.forgets.drain`; a failure logs `Musubi AI forget failed` with `outcome`, `waiting` and the oldest row's `age_hours`.

**Check:** `bun run --cwd osn/api test:run`, `bash scripts/heavy.sh bun run --cwd osn/api test:d1`, `bun run --cwd osn/db test:run`, `bun run --cwd musubi/infra test:run`.

### Task 3: the account export holds Musubi AI

- `exportLines` takes the binding. After the osn sections and before the apps, it calls `exportRows` page by page, for the account's wallet (or null) and its profile ids, and writes `musubi_ai.funds`, `musubi_ai.fund_changes`, `musubi_ai.permissions`, `musubi_ai.free_use` and `musubi_ai.calls`. The five names join `EXPORT_SECTIONS`.
- It works while the account's deletion is pending. No wallet id is written. `wiki/compliance/dsar.md:89` names one section; it changes to the five.
- Not bound: nothing is written, as for an app the tier does not run; where the Worker is expected, `{"degraded":"musubi_ai","reason":"not_bound"}`. Every degraded line logs one error with its reason and page. A throw, a refusal, an answer outside the contract or 10 s without one: `{"degraded":"musubi_ai","reason":…}`, with a fixed reason and never the thrown text. The 10 s are for each page. At most 20 pages, 40,000 calls; a 21st writes the same line with `truncated`, and `dsar.md` §Wire format says so.
- Failing tests first, in `tests/services/account-export.test.ts`: each of those, and two pages.

**Check:** `bun run --cwd osn/api test:run`.

### Task 4: an operator opens a wallet on dev

- `POST /internal/ai/wallet`, body `{ profileId, monthlyLimit }`. Finds the live profile's account, takes its wallet with `walletOf`, calls `openWallet`, then `approve` for `cire`. Answers `{ wallet, permission }`.
- 404 unless `OSN_ENV` is `dev` or `local`; 501 while `OSN_AI_OPERATOR_SECRET` is unset or under 32 characters; 401 on a wrong bearer, compared with `timingSafeEqualString`; 429 from the per-IP limiter `/health/ai` uses, on a count of its own; 400 for a malformed body; 404 for no such live profile; 409 when another wallet holds the profile's approval; 503 when the Worker fails. The order is the one written here.
- `src/lib/run-secret.ts` ties the request to its `env`, as cire's file of that name does.
- This route is `walletOf`'s one caller until billing (phase 3) adds the page.

**Tests first:** one for each status; a second call answers the same wallet; a secret deleted between two requests to one app refuses the second; the inventory forbids the name on production.

**Check:** `bun run --cwd osn/api test:run`, `bun run --cwd shared/infra test:run`, `bun run --cwd musubi/infra test:run` (its `reads.test.ts` lists every variable osn-api reads).

### Task 5: Cire ends loans and forgets weddings

- cire-api's binding comes with this task, since the drain is its first reader: `MUSUBI_AI_CIRE: ServiceTarget = { stack: "musubi", worker: "MusubiAi", entrypoint: "CireAi" }`, bound as `AI`, with `AI_EXPECTED`, on the `dev` stage alone. cire's offline stack tests then need a musubi state that holds `MusubiAi`: see how `musubi/infra/tests/service-binding.test.ts` SB2 supplies one. Test: the declaration binds both on `dev`, and on neither production nor an investigation stage.
- `ai_endings`: primary key `(wedding_id, profile_id)`, `profile_id` `''` for the whole wedding, `queued_at` and `failed_at` in epoch milliseconds, no foreign key.
- Each of these queues in its own batch, **before** its delete, from the seats or the wedding that delete is about to take, on the same condition: `hostsService.remove` (`services/hosts.ts:914`); the erasure's owned weddings (`account-erasure.ts:487`) and lower seats (`:834`); the replayed seat removal (`:1305`); `purgeOne` (`maintenance-sweeps.ts:214`), as the whole wedding. In `eraseOwnedWedding` the insert goes after the `weddings` update, whose `deleted_at` the seats' condition reads. All five read their batch results by position, `eraseAccountRows` from the end as well, so each index moves.
- `CireAi.endAccess({ loans: [{ group, profile }], groups: [] })` replaces `endLoans` and `forgetGroup`: up to 200 of each and at least one in all, in one batch of five statements that binds each list as one JSON parameter, on the product's own rows. A row for the whole wedding goes in `groups`; any other in `loans`.
- The two `DELETE /hosts` routes drain their one row in the background, once `restoreStopState` (`services/purge-stop.ts:34`) says no stop stands; an unreadable stop leaves the row for the cron. The erasures do not drain. The `30 4 * * *` trigger drains at most 1,000 (Decision 6), whether or not Stripe is set up, and through `sweepUnlessStopped`, so it waits on the sweep stop.
- A pass's read leaves out a whole-wedding row whose wedding exists. A loan row goes even when the person has a seat again (Decision 4). It is otherwise as task 2 states: one call for at most 200 rows, and on a failure the two halves once, split at random between passes. A run goes on while a pass clears something and rows are left, and after a pass in which the Worker refused a half of more than one row, five passes at most.
- **Statement caps.** A host's removal of their Cire data already sends 50 of 50, counted singly (C13b, `tests/routes/organiser-account.test.ts:960`), and this adds one for each owned wedding and one for the lower seats. So where the Worker is expected a call takes 2 owned weddings and not 3, and one more call for a person who owns more, which each caller already makes. Elsewhere it stays 3 and sends what it sends today, so production does not change and no existing test does. Counted from the code with the Worker expected: the osn-driven erasure 33, with owners' mail 39, a host's removal 38, C13b's case 44, the operator's 35. New cases pin those five, with a third owned wedding finished by a second call. A host's removal also stops at 6 of the account's owner seats (Decision 13), which holds it to 50 with the Worker expected and without, for 1 to 5 profiles on each wedding; a case for each pins the most one call sends. `REPLAY_ERASURE_COST.removeSeats` (`account-erasure.ts:1095`) is 4 there and 3 elsewhere, inside `CIRE_REPLAY_STATEMENT_BUDGET`. If a cap does not fit, return `NEEDS INPUT` with the counts.
- A soft-deleted wedding queues nothing: its owner can still restore it.

**Every way it can fail, one test each** (`tests/services/ai-endings.test.ts`): the rows marked 5 above; each of the five places queues exactly its rows; a role change queues nothing; nothing queued where the Worker is not expected, and rows kept on dev with no binding; a test that reads `cire/api/src` for `.delete(weddingHosts)` and `.delete(weddings)` and fails on a place that is not in its list.

**Observability:** counter `cire.ai.endings` with `kind` (`loans`, `group`) and `outcome`, as in task 2; spans `cire.ai.ending` and `cire.ai.endings.drain`; log `Musubi AI ending failed`.

**Check:** `bash scripts/heavy.sh bun run --cwd cire/api test`, the same for `test:d1` and `test:mutation --changed`, and `test:run` in `cire/infra` and `shared/infra`.

### Task 6: cire-api calls the Worker

- `createAiClient(binding)` in `services/ai.ts`: `run(input)` and `whoPays(input)`, each an Effect that fails with `AiRefused { reason }`. No binding, a throw, 30 s without an answer (the Worker gives the model 25), or an answer outside the contract is `unavailable`. `run` makes the `callId` itself with `crypto.randomUUID()` and returns it.
- `POST /internal/ai/probe`, body `{ profileId }`. Runs `probe` with a fixed text, `asked: true`, and a random group, `probe_<uuid>`, which names no wedding. Answers `{ callId, paidBy }`, or 502 with the reason. Never the model's text. Gated as task 4's route is, in the same order, by `CIRE_AI_PROBE_SECRET`, through `lib/run-secret.ts`.
- A `run` that gets no answer may still be charged, so `AiRefused` carries its `callId` and the probe's 502 answers it, for `dev-ledger.ts check-call`. It is the one error that holds a call's id: its caller answers it or drops it, and never logs it.
- `AI_ENABLED` becomes `"true"` in `musubiDeclaration` on the `dev` stage alone, and in every test that pins it (`git grep -n AI_ENABLED`; AI2 in `musubi/infra/tests/ai-stack.test.ts` checks `dev` and `probe`). Its reader is `musubi/ai/src/env.ts`, `configOf`.
- Counter `cire.ai.calls` with `method` and `outcome`; span `cire.ai.run`.

**Tests first:** the client's five failures; each status of the route; a secret deleted between two requests refuses the second.

**Check:** `bash scripts/heavy.sh bun run --cwd cire/api test`, `bun run --cwd cire/infra test:run`, `bun run --cwd musubi/infra test:run`, `bun run --cwd shared/infra test:run`.

### Task 7: the Worker on the Bun dev servers

- `tools/local-ai/src/main.ts` starts the Worker from `runner.ts` with a kept database under `.local-ai/`. `runner.ts` today makes a temporary folder, deletes it on stop and runs every migration on each start, so it gains a state folder and a record of what it has applied, as `tools/local-billing/src/migrations.ts` keeps. It also starts an HTTP bridge on a loopback port: `POST /cire/<method>` and `POST /account/<method>` with the arguments as a JSON array, as `tools/local-billing` does. Unlike that one, the two classes keep separate paths, so a caller of one cannot reach the other by a method's name.
- The stand-in answers a `probe` with a fixed reply when none is queued. No real key is read.
- `AI_HTTP_URL` gives osn-api and cire-api their binding on the Bun entry, checked to be a loopback origin as `BILLING_HTTP_URL` is. Unset: no binding. `shared/dev-urls/src/app-env.ts` sets it, as it sets `BILLING_HTTP_URL`; `inventory.ts` forbids it in the same four rows (`:101,129,206,234`), and both `reads.test.ts` files list it.
- `dev:cire` and `dev:osn` start it. `.local-ai` joins `.gitignore` and the merge desk's list (`scripts/merge-desk.ts:52`).

**Test:** `tools/local-ai/tests/d1/bridge.test.ts`: a probe through cire-api's local binding, a wallet through osn-api's, a method of the other class refused, and the database kept over a restart.

**Check:** `bash scripts/heavy.sh bun run --cwd tools/local-ai test:d1`, `test:run` in `shared/dev-urls`, `shared/infra`, `cire/infra`, `musubi/infra` and `osn/api`, and `test` in `cire/api`. The bridge test imports the two `lib/local-ai.ts` files by relative path, as `musubi/infra/tests/workerd/ai-binding.test.ts` imports osn-api's types, and `turbo.json`'s `test:d1` inputs list both files.

### Task 8: the proof, and the pages

- `musubi/infra/tests/workerd/ai-binding.test.ts`: on the bundles the stack deploys, open a wallet by the operator route, export the account and find its rows, hard-delete the account by the scheduled run, and find neither its wallet's id nor either of its two profiles' in any table of the AI database. Then the same deletion with the AI Worker's `wallets` table renamed: the row waits, and goes on the next run.
- `cire/infra/tests/workerd/ai-binding.test.ts`: cire-api bound to `CireAi`, with the stand-in for Anthropic. A probe is answered and charged; a second from a profile with no approval is refused `no_payer` and nothing reaches the stand-in; a host who leaves has their loan ended; a purged wedding's id is in no table.
- They write what they saw to `e2e-artifacts/musubi-ai-connect/osn.json` and `…/cire.json`, one file each, ids replaced and times left out, and two runs write the same bytes. `ci.yml`'s D1 job uploads both.
- Each package's `turbo.json` lists that file in `test:d1`'s outputs, and cire's lists `musubi/ai/src/**`, its migrations and `musubi/infra/src/**` in its inputs. Without that a change to the Worker replays a cached pass.
- **Check:** `bash scripts/heavy.sh bun run --cwd musubi/infra test:d1` and the same for `cire/infra`. `test:run` leaves `tests/workerd` out.
- Pages, through the `write-wiki` skill: `wiki/musubi/ai-worker.md` (who calls it, the export, both queues, the operator routes, §Turning it on, the note that nothing shows AI is on), `wiki/shared/free-tier-limits.md` (both crons, the erasure call, the new default), `wiki/compliance/{dsar,data-map,retention,access-control,backup-dr}.md`, `wiki/shared/infrastructure-as-code.md` (the forbidden names), `wiki/osn/account-deletion.md`, `wiki/osn/identity-model.md`, `wiki/shared/observability/metrics.md`, `wiki/conventions/{commands,devloop-urls}.md`, `wiki/shared/monorepo-structure.md` if it lists bridges, and `docs`' outline 10 in the first commit.
- `backup-dr.md` and `ai-worker.md` §Before production say what a restore does, which this phase does not solve and dev alone can meet: `osn-db` put back to before a wallet opened loses the wallet's id, and its approval then blocks a new one; `musubi-ai-db` put back brings forgotten rows with it, and nothing sends them again, the same gap as englishstreetventures/osn#2733. Both must be closed before production is bound.
- Changesets for `@shared/dev-urls`, `@musubi/ai`, `@osn/db`, `@osn/api`, `@cire/db`, `@cire/api`, `@cire/infra`, `@musubi/infra`, `@shared/infra`, `@tools/local-ai`.

## The real call, once the owner's key is on dev

Not part of the build. It needs this code on dev, so it runs after the merge, and the pull request does not wait for it. #2771 stays open until it has passed. The pull request is a draft for one reason: the owner has not approved this plan.

1. Put `OSN_AI_OPERATOR_SECRET` and `CIRE_AI_PROBE_SECRET` on the two dev Workers.
2. `POST /internal/ai/wallet` for a dev profile, then `dev-ledger.ts add-funds` for the wallet it answers.
3. `POST /internal/ai/probe`, then `dev-ledger.ts check-call` for the `callId` it answers. Then compare with a figure from outside the Worker: the usage the Claude Console shows for that key. Its tokens must equal the call's, and its cost the charge, rounded up.
4. Search the dev logs of the three Workers for the probe's text and its answer. Neither may be there.
5. Delete both secrets, and see both routes answer 501. Then run `bun run --cwd shared/infra secrets:check-live -- --tier dev`, with `CLOUDFLARE_ACCOUNT_ID` naming the dev account. It exits 1 until both are gone.

## Order

Phase 1 is on dev: `Deploy` passed for 9081f8544 on 2026-12-24 (run 51484714052). The musubi stack deploys `exportRows` and osn-api together, and cire's stack binds only `CireAi`, which is already there.

## Changed from the outline

The owner has not approved the outline or this plan. This plan adds two operator routes, `forget` in place of two Worker methods, a lower session-sweep default on dev, one fewer wedding for each erasure call where the Worker is expected, a queue for Cire, and a cap of 6 owner seats on each call of a host's removal. Its two migrations run on production, and that cap changes production too: a person whose profiles hold more than 6 owner seats between them finishes in more calls (Decision 13).

## Attacked

2026-12-24, by `attacker`: 34 findings, 6 high, 15 medium, 13 low. All are fixed above but these:

- M2 (restores): conceded for dev and written into the runbook. A condition of binding production.
- M14 (a late end of a loan): Decision 4, for the owner.
- Low 5 (an `approve` after a forget writes the wallet's row again): only task 4's route approves, it refuses an account whose deletion is pending, and phase 3 owns the real one.
- Low 8 (the delete-site test misses raw SQL): none exists. The test also looks for `DELETE FROM wedding` in `cire/api/src`.

A second attack the same day, on what the first changed: 20 findings, none critical or high, 8 medium, 12 low. All are fixed above. Low 1 (a loan row goes although the person is seated again) is Decision 4.
