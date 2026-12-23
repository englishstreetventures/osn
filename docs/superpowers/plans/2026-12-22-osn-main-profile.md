# Phase 1: a fixed main profile, and no instant profile delete

**Goal** — Each account's oldest profile is its main profile for good, no live route deletes a profile or changes which is main, and a deleted profile takes its consents, authorization codes and Cire guest links with it.

**Follow-up** — once the production release that carries this has shipped both osn-api and cire-api, a second, small pull request removes the `linksProfileId` guard from cire-api (Task 3) and closes #2865. It also repeats this migration's two UPDATEs in a migration of its own, tested as `osn/db/tests/main-profile-migration.test.ts` tests this one: by then no Worker serves the route that moved the mark, and the statements write nothing on an account that is right.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md`

**Issues** — part of #2778. Closes #2864. Part of #2865, which the follow-up closes. Branch `feat/osn-main-profile`, worktree `osn-main-profile`, base `origin/main`.

## Global Constraints

- The main profile is the account's oldest: lowest `created_at`, then lowest `id`. `users.is_default` marks it; the column is not renamed.
- `POST /profiles/:profileId/default` is removed. `POST /profiles/delete` answers 409 `profile_delete_unavailable` for every profile until #2989.
- The service `deleteProfile` stays, for the deletion replay alone, and still makes the oldest profile left the main one when it deletes the main one.
- Nothing moves a guest link to another profile. `git grep -nw linksProfileId -- '*.ts'` finds only cire-api's guard for the release before this one, in `cire/api/src/routes/internal-revoke.ts` and its test.
- A deleted profile's consent rows are deleted with it. When Cire's was one of them, Cire is asked to end the sign-ins of the account's other profiles too, and to clear the account's address from its remaining links.
- The words on screen are exactly "Main profile".
- No step reads a production database. The migration settles the rows itself.
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page.
- A mock of a client returns every field of its type.

## Files

| File | Responsible for |
|---|---|
| `osn/db/drizzle/<stamp>_users_main_is_oldest.sql` (new) | making each account's oldest profile the main one |
| `osn/db/tests/main-profile-migration.test.ts` (new) | proving it |
| `osn/db/src/seed.ts` | the seeded main profile is its account's oldest |
| `osn/api/src/services/profile.ts` | `deleteProfile` deletes consents and codes, reports what went, loses `beforeWrite`; `setDefaultProfile` goes; `createProfile` dates a new profile after the account's others, and its insert holds the profile cap |
| `osn/api/src/services/auth/oidc.ts` | a consent row that goes under a sign-in is written again; `/authorize` answers when a linked profile goes before its code is written |
| `osn/api/src/routes/profile.ts` | the refusal; the default route goes; the `deletionRecords` and `cireOrganiserRevoke` parameters go |
| `osn/api/src/app.ts` | the call at line 374 without those two arguments |
| `osn/api/src/routes/auth/limiters.ts`, `osn/api/src/lib/native-rate-limiters.ts`, `osn/api/src/lib/coordination/durable.ts` | `profileSetDefault` goes |
| `shared/observability/src/metrics/attrs.ts` | `"profile_set_default"` and the `"set_default"` action go |
| `osn/api/src/services/cire-organiser-revoke.ts` | what Cire is told of a deleted profile, and of the account's others |
| `osn/api/src/services/deletion-replay.ts`, `osn/api/src/routes/deletion-replay.ts` | the step's cost, the early stop, the call |
| `cire/api/src/routes/internal-revoke.ts`, `cire/api/src/services/organiser-session.ts`, `cire/api/src/services/linked-account-email.ts`, `cire/api/src/services/account-link.ts`, `cire/api/src/services/account-erasure.ts` | deleting the links |
| `osn/api/src/services/auth/profile-switch.ts`, `osn/api/src/routes/auth/profile-switch.ts` | `mainProfileId` on the list, main first |
| `osn/client/src/tokens.ts`, `osn/client/src/service.ts`, `osn/client/src/solid/context.tsx`, `osn/client/README.md` | `mainProfileId` in the client |
| `musubi/social/src/components/ProfilesSection.tsx`, `musubi/social/src/components/AccountMenu.tsx`, `musubi/social/DESIGN.md` | the mark, and no Delete |
| `tools/e2e/tests/flows/musubi-account-deletion.flow.ts` | the flow's second-profile section |
| `shared/openapi/osn.json` | regenerated |

## Premises, checked on `origin/main` 366b13b3c

- `POST /profiles/:profileId/default` has no client: `git grep -n "profiles/:profileId/default\|setDefaultProfile"` finds only osn-api, its tests, `shared/openapi/osn.json`, changelogs and two wiki pages.
- `oauth_consents.profile_id` and `oauth_authorization_codes.profile_id` reference `users.id` with no delete action (`osn/db/src/schema/index.ts:925` and `:960`), and D1 enforces foreign keys. So do the bun:sqlite tests built on `applySchema` (`osn/db/src/testing.ts:39`), but not the restored database of `routes/deletion-replay.test.ts`, whose `Database.deserialize` (line 195) opens with them off.
- `oauth_consents` is unique on (account, client), and a sign-in as another profile writes that profile over the one row (`recordConsent`, `osn/api/src/services/auth/oidc.ts:738`). So until phase 2 the row names only the profile the account last used with the app, and it is also how `revokeCireOrganiserSessions` (`osn/api/src/services/cire-organiser-revoke.ts:237`) knows the account has used Cire. That is why Cire hears about every profile when the row goes.
- `revokeCireSessionsOfProfile` (`:262`) reads the consent after the write, when it may have gone. That lookup goes.
- `deleteProfile` has two callers: the route (`osn/api/src/routes/profile.ts:155`) and the replay (`osn/api/src/routes/deletion-replay.ts:186`). Only the route passes `beforeWrite`.
- `cire/api/src/services/account-link.ts:15` imports `organiser-session.ts`, so `organiser-session.ts` cannot import `clearViaLinkFor` from it.
- `REPLAY_STEP_COST.profile_deleted` is 12: a profile read, two checks, six writes, the answer, one read after a failed write, and the consent read. It becomes 14: a profile read, three checks, eight writes, the answer, and one read after a refusal or a failed write. A replay call then deletes at most two profiles, not three (40 statements a call); only an operator's replay pays it.
- `cire/api`'s `test` script leaves out `tests/db/d1-integration.test.ts`; only `test:d1` runs it.
- The "Migrate again" step of the restore runbook (`wiki/compliance/backup-dr.md:167`) runs the migrations after a restore to before them, so the rule comes back with the database.

## Invariants

| Trigger | Expected | Proved by |
|---|---|---|
| migration, main is not the oldest | the oldest is main, every other is not | `main-profile-migration.test.ts` |
| migration, main is the oldest | no row changes, `updated_at` included | the same |
| `POST /profiles/delete`, main or not | 409, every row stands | `routes/profile.test.ts` |
| `POST /profiles/delete`, no token | 401 | the same |
| `POST /profiles/:id/default` | 404, `is_default` unchanged | the same |
| replay of a deletion of a non-main profile | it goes, main stands | `routes/deletion-replay.test.ts` |
| replay of a deletion of the main profile | it goes, the oldest left is main | the same |
| replay of a deletion of the last profile | refused, nothing sent to Cire | the same |
| `deleteProfile` with a consent and a code naming the profile, on D1 | both rows and the profile go, another profile's consent and code stand | `d1/profile-delete.test.ts` |
| `deleteProfile` refused because the profile owns an organisation | its consent and codes stand | `services/profile.test.ts` |
| the write lands | Cire is told `links: "delete"` for that profile, whether or not the account has used Cire | `routes/deletion-replay.test.ts` |
| the write lands and Cire's consent named the profile | Cire is also sent the account-wide request, `{ osnProfileId, osnAccountId, requestId }`, for each other profile of the account | the same |
| Cire gets the two requests of one deletion in either order | the deleted profile's links are gone, the account's others stand with no address, neither profile is signed in, another account's link and session stand | `cire/api/tests/routes/internal-revoke.test.ts` |
| the write lands and Cire's consent named another profile, or there was none | no other profile is named to Cire | the same |
| the profile signs in to Cire, or another profile takes the consent over, between the reads and the write | Cire is told by the consents the write deleted | `services/profile.test.ts`, and on D1 `d1/profile-delete.test.ts` |
| the write throws and the row stands, or cannot be read | Cire is told `links: "keep"` | `services/profile.test.ts` for the outcome, `services/cire-organiser-revoke.test.ts` for the body |
| Cire told `links: "delete"` | that profile's sessions and links go, its replies lose their signed-in mark, the account's other links keep their address | `cire/api/tests/routes/internal-revoke.test.ts`, and on D1 `cire/api/tests/db/d1-integration.test.ts` |
| Cire told `links: "keep"` | that profile's sessions go, its links and their address stand | `cire/api/tests/routes/internal-revoke.test.ts` |
| the osn-api of the release before asks with `linksProfileId` | another profile there means `"delete"`, the profile itself means `"keep"` | the same |
| Cire is sent `osnAccountId` with `links` or `linksProfileId` | 400 `invalid_request`, nothing changes | `cire/api/tests/routes/internal-revoke.test.ts` |
| a new profile, whatever the clocks say | strictly younger than every profile the account holds, and `updated_at` is its `created_at` | `services/profile.test.ts`, `services/profile-create.test.ts`, and on D1 `d1/profile-create.test.ts` |
| two creates sent together at one below the cap | one profile is made, the other create gets `profile_limit_reached` | `services/profile-create.test.ts`, and on D1 `d1/profile-create.test.ts` |
| a consent row goes while a sign-in merges into it | it is written again, and the sign-in counts as a new link | `services/auth/oidc-enable-app.test.ts` |
| a linked profile goes before `/authorize` writes its code | the account's consent is read once more: a code for the profile it names now or, with none, what an app with no consent gets | `services/auth/oidc-linked-profile-gone.test.ts`, and on D1 `d1/authorize-linked-profile-gone.test.ts` |
| an account-wide revoke older than the delete commits after it | the account's other links still lose their address | `cire/api/tests/services/organiser-session.test.ts` |

## Not covered by the spec

- **A deletion record from before this rule that names the profile a restored database holds as main.** The replay deletes it and the oldest profile left becomes main. Task 3 tests it.
- **An old Musubi tab whose Delete button is still on screen** gets 409 and shows its general refusal line. No test: the button is gone from the new bundle.
- **osn-api and cire-api deploying a few minutes apart.** The two production jobs have no order between them. When cire-api goes first, the osn-api before this one still takes a live delete and sends `linksProfileId`: cire-api reads it as Task 3 says, so those links go too. When osn-api goes first, only an operator's replay could send `links` to the cire-api before this one, and none runs during a release.
- **A request to Cire that gets no answer.** #2989 sends its notice until Cire answers (#2865 says so).
- **Cire's own record of the links that go with a profile.** #2989 writes it before a live delete exists.
- **The account's other profiles and an app that is not Cire.** The app leaves the connected apps list with the row. A first-party app comes back at the next sign-in; a third-party one asks for consent again. Phase 2 gives each profile its own row.
- **Which profile `/authorize` starts on.** Its list comes from `listAccountProfiles`, and the page starts on the first one when nothing is linked (`musubi/social/src/pages/AuthorizePage.tsx:182`). That is now always the main profile. Task 4 tests the order in the route's answer.
- **No test crosses the two Workers for `links`.** The flow that did loses its trigger. Each side's test states the whole body, field for field; #2989's flow crosses them again.
- **A list answer with no `mainProfileId`**, from an osn-api older than the bundle: the client reads it as unknown and Musubi marks no row. Task 4 tests it.
- **An account with one profile** shows "Main profile" on its one row in Settings. The account menu lists no rows for it, as today.
- **A 320px screen where one row carries "Main profile" and "Active"** must not push either tag out of the card. Task 5 tests it.

## Tests this phase deletes, and what covers the behaviour afterwards

| Deleted | Covered by |
|---|---|
| `routes/profile.test.ts` "returns 200 on success" and "returns 400 for deleting the last profile" (`POST /profiles/delete`) | the 409 test; the last-profile refusal stays at `services/profile.test.ts` "cannot delete the last profile on an account" |
| `routes/profile.test.ts` `POST /profiles/:profileId/default`, both cases, and its rate-limit case | the 404 test |
| `services/profile.test.ts` `setDefaultProfile`, all four, and the two `it.live` cases that call it (lines 424 and 451) | gone with the function; "two deletes of an account's last two profiles" stays |
| `d1/profile-delete.test.ts` "a delete of the default landing after another profile is made the default keeps that one" | gone with the function |
| `routes/deletion-records.test.ts` `POST /profiles/delete records the deletion it accepts`, five cases | the route accepts none. #2989 writes its own record. The replay of `profile_deleted` records stays tested |
| `routes/cire-organiser-revoke.test.ts` `POST /profiles/delete ends that profile's cire organiser sessions`, seven cases | the replay tests (the bodies, and nothing sent on a refusal), `onWritten` outcomes in `services/profile.test.ts`, the outcome-to-body tests in `tests/services/cire-organiser-revoke.test.ts`. "Sends nothing for an account that has never signed in to cire" is no longer true: Cire hears of every deleted profile, as it does of every deleted account. The log and redaction half of the last case is held by "logs each request cire refuses, without the secret or any id" in `tests/services/cire-organiser-revoke.test.ts` |
| `App.profiles.browser.test.tsx` "asks before deleting…", "will not close the confirmation…", "keeps the profile it names…", "deletes nothing when…", "keeps the row and the sheet…", "holds Delete while a profile switch runs", and "offers no Delete" in its two cases | gone with the button; a new case finds no Delete on any row. "Lists every profile, marks the one in use…" and "falls back to the token's profile…" stay and lose their Delete lines; "shoots the shell, Settings' profiles and both sheets" loses the delete sheet |
| `internal-revoke.test.ts` "moves the profile's guest links…" | the delete, keep and `linksProfileId` cases. Its three `linksProfileId` body refusals stay until the follow-up; one refusal of an unknown `links` value joins them |
| `cire/api/tests/services/organiser-session.test.ts` "a revoke that names the profile its guest links go to", nine blocks | its first case becomes "deletes that profile's links, ends its sessions alone, touches no other link, and refuses a sign-in that began before it". "Still clears the account's addresses for an older request…" becomes the older account-wide revoke against another profile's link. "Ends the sessions alone when the links stay…" and "clears the addresses for an older request after one that left the links alone" stay, with `links: "keep"`. The five about the profile that takes the links go: nothing takes them |
| `cire/api/tests/services/account-erasure-replay.test.ts` "deletes a link a deleted profile handed to one the record does not name…" | the same case with the link seeded under a profile the record does not name, so the search by account id stays tested |
| `cire/api/tests/db/d1-integration.test.ts` "a deleted profile's guest links move with their address…" | "a deleted profile's guest links go, and the marks on its replies, on D1" |

Tests that change with a removed limiter, metric or parameter, and are not deleted: `osn/api/tests/lib/native-rate-limiters.test.ts` (209, 227), `osn/api/tests/lib/coordination/budgets.test.ts:43`, `osn/api/tests/routes/profile.test.ts` (635, 658), `shared/observability/tests/attrs.test.ts:42`, and the `createProfileRoutes` calls in `routes/deletion-records.test.ts` (84) and `routes/cire-organiser-revoke.test.ts` (116).

## Tasks

### Task 1 — The oldest profile is main

**Files** — `osn/db/tests/main-profile-migration.test.ts`, `osn/db/drizzle/<stamp>_users_main_is_oldest.sql`, `osn/db/src/seed.ts`, `osn/db/tests/seed.test.ts`

**Consumes** — the helpers in `osn/db/tests/one-default-migration.test.ts` (`before`, `account`, `defaults`); copy them, as that file does.
**Produces** — every account has `is_default = 1` on its oldest profile alone.

- [ ] Write the test: accounts seeded before the migration with (a) main newer than another profile, (b) main already the oldest, (c) two profiles made in the same second, main the one with the higher id, (d) one profile. After it: (a) and (c) hold one main, the oldest, then the lowest id; (b) and (d) are unchanged, `updated_at` included. It finds the migration by the end of its name, `_users_main_is_oldest.sql`, since the stamp comes later.
- [ ] Write the seed test: in the seeded database every account's main profile is its oldest, by `created_at` and then `id`. It fails: the three `acc_seed_multi` profiles share one `createdAt`, and `usr_seed_multi_alt` has the lowest id. Make `usr_seed_multi_main` one second older than the other two.
- [ ] Run them: they fail. Commit the tests.
- [ ] `bun run --cwd osn/db db:generate --name users_main_is_oldest --custom`, then write two statements: clear `is_default` on every row that is main and not the oldest; then set it on every oldest row that is not main. The first runs before the second, or `users_one_default_per_account` refuses the batch.
- [ ] Run it: it passes. Commit.

**Check** — `bun run --cwd osn/db test:run` passes, `ddl-lockstep.test.ts` included.

### Task 2 — `deleteProfile` settles consents and codes, and the routes close

**Files** — `osn/api/src/services/profile.ts`, `osn/api/src/routes/profile.ts`, `osn/api/src/app.ts`, the three limiter files, `attrs.ts`, and the tests in the table above.

**Consumes** — Task 1's rule.
**Produces** — `deleteProfile(accountId, profileId, onWritten?)`, with `onWritten: (written: { outcome: "deleted" | "unknown"; consentsOf: readonly string[]; otherProfileIds: readonly string[] }) => Effect<void, never, Db>`. `consentsOf` holds the client ids of the consents that named the profile, as the write's `RETURNING` answers them or, when the write fails, as read before it; `otherProfileIds` the account's other profiles, read before the write. `createProfileRoutes(authConfig, dbLayer, loggerLayer, rateLimiters, clientIpConfig, runtime)`.

- [ ] Write the D1 test in `d1/profile-delete.test.ts`: an account with two profiles, each named by a consent for its own client and by an authorization code. Delete the second. It succeeds; its `users` row, its consent and its code are gone; the first profile's consent and code stand.
- [ ] Write the service tests: the organisation-owner refusal leaves the consent and code; `onWritten` gets `"deleted"` when the batch throws after the row is gone, and `"unknown"` when the row stands or cannot be read, and each time the client ids whose consent named the profile and the account's other profile ids. The three faults are in the deleted `cire-organiser-revoke.test.ts` cases: move their triggers and the held query.
- [ ] In `routes/deletion-replay.test.ts`, have the harness's `deleteProfile` write the record with `store` and call the service, since the route no longer deletes; and turn foreign keys on in `restore`. Update the two other harnesses for the parameters that go.
- [ ] Write the route tests: `POST /profiles/delete` with a valid token answers 409 `{ "error": "profile_delete_unavailable" }` for the main profile and for another, and both rows stand; with no token, 401; `POST /profiles/:id/default` answers 404 and `is_default` is unchanged. The route keeps its rate limit and that limit's test.
- [ ] Run them: they fail. Commit the tests.
- [ ] In the service, add deletes of `oauthConsents` and `oauthAuthorizationCodes` to the batch, by `accountId` and `profileId` so each uses the table's account index, before the `users` delete and under the same two guards, `otherProfileRemains` and `ownsNone`. Read the consents beside the two checks, and have the check for another profile return them all: an account holds at most `max_profiles`. Drop `beforeWrite`. Delete `setDefaultProfile`.
- [ ] In the route, answer the 409 after the rate limit and the token check, under `// DEFER: bounded until englishstreetventures/osn#2989 lands.` Add 409 to its response schema and keep 200, which `osn/client/tests/token-grant-contract.test.ts` reads. Delete the default route, its limiter, its metric attributes and the two unused parameters.
- [ ] Run them: they pass. Commit.

The replay route compiles against the new `onWritten` in this task and passes `outcome` on as it does now; Task 3 changes what is sent. The one replay case that reads the sent body changes there.

**Check** — `bun run --cwd osn/api test:run`, `bun run --cwd osn/api test:d1`, `bun run --cwd shared/observability test:run` and `bun run typecheck` pass; `git grep -n "setDefaultProfile\|profileSetDefault\|profile_set_default" -- '*.ts'` finds nothing.

### Task 3 — A deleted profile's guest links go

**Files** — the five Cire files, `osn/api/src/services/cire-organiser-revoke.ts`, `osn/api/src/services/deletion-replay.ts`, `osn/api/src/routes/deletion-replay.ts`, and their tests.

**Consumes** — `onWritten`'s argument from Task 2.
**Produces** — the body of `POST /internal/revoke-organiser-sessions` for one profile: `{ osnProfileId, links, requestId }`, `links` being `"delete"` or `"keep"`. With no `links`, the route does what it does today, and that is the body for each other profile of the account, with its `osnAccountId`, when the consent to Cire went.

- [ ] Write the Cire tests in `internal-revoke.test.ts`. Seed two links of one account in two households, one made by each profile, both with an address, and a reply marked as signed in from the first. `links: "delete"` for the first profile: its sessions and link go, the reply loses its mark, the other profile's link keeps its address and its session stands. Sent again: 200, nothing changes. `links: "keep"`: its sessions go, its link and address stand. `links: "move"`: 400. `linksProfileId` naming the other profile does what `"delete"` does, and naming the profile itself what `"keep"` does. The two requests of one deletion, sent in either order, leave the same state. Then the cases the table above names in `organiser-session.test.ts`, `account-erasure-replay.test.ts` and `d1-integration.test.ts`.
- [ ] Write the osn-api tests. In `deletion-replay.test.ts`: a replayed deletion sends `{ osnProfileId, links: "delete", requestId }`, for an account with no Cire consent too; one whose profile the Cire consent named also sends `{ osnProfileId, osnAccountId, requestId }` for each other profile, and none when the consent named another app's client; a refused one sends nothing; a record that names the main profile deletes it and leaves the oldest other profile main; two deletions of one account, the first taking the Cire consent, each send their `"delete"`. In `tests/services/cire-organiser-revoke.test.ts` (new): `"deleted"` sends `"delete"`, `"unknown"` sends `"keep"`, and the other profiles are named in both when Cire's client is in `consentsOf`; with the back-channel unconfigured it warns and sends nothing.
- [ ] Run them: they fail. Commit the tests.
- [ ] In Cire, move `viaLinkRepliesWhere` and `clearViaLinkFor` from `account-link.ts` to `linked-account-email.ts` and fix the imports in `account-link.ts` and `account-erasure.ts`. `revokeAllForProfile(osnProfileId, osnAccountId?, requestId?, links?)` with `links: "delete" | "keep"`: either one leaves every address alone; `"delete"` clears the marks and then deletes the links by `osn_profile_id` in the same batch, whatever the mark row says, since a deleted id never comes back. Delete `moveLinksStatement`, `ID_TOKEN_SECONDS` and the `when` parameter of `clearLinkedAccountEmailsStatement`. The route turns a `linksProfileId` into `links`, under `// DEFER: bounded until englishstreetventures/osn#2865 lands.`
- [ ] In osn-api, `revokeCireSessionsOfProfile(config, accountId, profileId, written, trigger)` sends one request for the profile, and one for each of `otherProfileIds` when `consentsOf` holds Cire's client id, with the account id and no `links`, as `revokeCireOrganiserSessions` sends it. It reads no database. Set `REPLAY_STEP_COST.profile_deleted` to 14 and correct the comment above it; the early stop in `apply` compares against the account's read and the cost of the step it starts with.
- [ ] Run them: they pass. Commit.

**Check** — `bun run --cwd cire/api test`, `bun run --cwd cire/api test:d1`, `bun run --cwd cire/api test:mutation --changed`, `bun run --cwd osn/api test:run` and `bun run typecheck` pass; `git grep -nw linksProfileId -- '*.ts'` finds only the guard and its tests.

### Task 4 — The client knows which profile is main

**Files** — the two `profile-switch.ts` files, `tokens.ts`, `service.ts`, `context.tsx`, their tests, `osn/client/README.md` beside `maxProfiles()`, and every mock that has the provider's `maxProfiles` (`git grep -n "maxProfiles:" -- '*.ts' '*.tsx'`; one, in `App.profiles.browser.test.tsx`, is not a literal function). The type check finds the rest.

**Consumes** — `users.is_default`.
**Produces** — `GET /profiles/list` answers `{ profiles, maxProfiles, mainProfileId }`, the main profile first and the rest by `created_at`, then `id`; `ProfileList.mainProfileId: string | null`; `useAuth().mainProfileId: () => string | null`.

- [ ] Write the tests: the route names the main profile and lists it first, on an account whose main profile has the highest id; `GET /authorize/context` lists it first too; `listProfiles` reads an answer with no `mainProfileId` as `null`; the provider's `mainProfileId()` follows the list it came with and is `null` once the session ends.
- [ ] Run them: they fail. Commit.
- [ ] Follow `maxProfiles` in each file: the schema optional in `tokens.ts`, kept with the list in `context.tsx` as `capOf` keeps the cap.
- [ ] `bun run --cwd osn/api openapi:generate`. Run the tests: they pass. Commit.

**Check** — `bun run --cwd osn/api test:run`, `bun run --cwd musubi/social test:run`, `bun run --cwd osn/client test:run`, `bun run --cwd osn/client test:repo` and `bun run typecheck` pass; `git diff --exit-code shared/openapi/` is clean after a second generate.

### Task 5 — Musubi marks the main profile and draws no Delete

**Builder** — `designer`: where the mark sits in the account menu's row is a design decision.

**Files** — `ProfilesSection.tsx`, `AccountMenu.tsx`, `DESIGN.md` (§Layout, Settings' profiles and The account menu; the outline tag's list of uses; the lines on the delete-profile sheet at 618, 1517 and 1692), `App.profiles.browser.test.tsx`, `AccountMenu.browser.test.tsx`.

**Consumes** — `mainProfileId()` from Task 4.
**Produces** — nothing later tasks import.

- [ ] Write the tests. Settings: the main row carries "Main profile" and no other does; the row in use still carries "Active"; one row can carry both; no row has a Delete button, in one-profile and two-profile accounts; with `mainProfileId()` null no row carries the mark; at 320px both tags lie inside the card. The menu: the main row's accessible name contains "Main profile" and no other row's does, and at 240px wide the row stays one line and its handle keeps at least 48px.
- [ ] Run them: they fail. Commit.
- [ ] In Settings, the mark is the outline tag "Active" already uses, before "Active". Remove the Delete button, its dialog, its signals and `statusOf`; drop the sentences about Delete from the component's comment and from `DESIGN.md`.
- [ ] Run them: they pass. Take screenshots of both surfaces at 320, 390 and 1440px in both schemes. Commit.

**Check** — `bun run --cwd musubi/social test:run` and `bun run --cwd musubi/social test:browser` pass.

### Task 6 — The end-to-end flow, the docs and the changeset

**Files** — `tools/e2e/tests/flows/musubi-account-deletion.flow.ts`, the wiki pages below, `.changeset/*.md`.

- [ ] In the flow, keep "add a second profile from the account menu" and the check that the account holds both. In place of the delete, open Settings → Profile and check that the person's own row says "Main profile", that the second does not, and that neither has a Delete button. Then remove the second profile's row with `writeRow`, as the flow does for other rows, so the rest of the flow stands on one profile. Delete `guestLink`, `sessionsHeldByCire`, `CIRE_SESSIONS` and `CIRE_LINK`. `signBothProfilesInToCireInDb` keeps its first write alone, the person's own Cire consent, under a name that says so: the later step "cire has ended the person's sessions, in a second now past" waits for a revoke that only an account with that row is sent.
- [ ] Update the wiki pages, with the `write-wiki` skill.
- [ ] Comment on #2989 with what this phase leaves to it: the notice sent again until Cire answers, the end-to-end run across both Workers, and Cire's own deletion record for links that go with a profile.
- [ ] Write the changeset and run the gates.

**Check** — `bun run test:e2e` passes and `e2e-artifacts/` holds the flow's trace and `results.json`; `bun run typecheck`, `bun run lint` and `bun run fmt:check` pass.

## Wiki pages this makes stale

- `wiki/osn/identity-model.md`: the default profile, the `deleteProfile` row at line 183, line 295 and the phase table at 405. Say what "main profile" is.
- `wiki/osn/sessions.md` line 113 (what deletes Cire's consent row), line 117 (the hand-over), the list of requests that reach Cire after it, line 120 (what the flow drives) and line 374.
- `wiki/cire/cire-auth.md` lines 139 and 153.
- `wiki/compliance/backup-dr.md` lines 117 and 134; `wiki/compliance/data-map.md` line 86: what is sent for a deleted profile, that it is sent whether or not the account has used Cire, and the ids of the other profiles when Cire's consent goes.
- `wiki/compliance/retention.md` line 82 and `wiki/cire/cire-guest-comms.md` line 156: a deleted profile's links are deleted, not moved.
- `wiki/compliance/access-control.md` line 46 and `wiki/shared/infrastructure-as-code.md` line 434: what the revoke secret can do.
- `wiki/osn/oidc-provider.md`: the consent written again, and the linked profile that goes before its code.
- `wiki/osn/account-deletion.md` lines 296 to 299; `wiki/osn/osn-core.md` line 82; `wiki/musubi/social.md` lines 51, 236 and 420.

## Observability

No new counter. `osn.profile.crud.operations` and `osn.profile.crud.duration` lose the action `set_default`; the endpoint attribute loses `profile_set_default`. `metricCireSessionRevocation` keeps the trigger `profile_deleted`. `revokeCireSessionsOfProfile` keeps its span and its error logs, which name no id.

## Changeset

`@osn/api`, `@osn/db`, `@osn/client`, `@musubi/social`, `@cire/api`, `@shared/observability`, `@tools/e2e`, `@tools/lab`.

## Decided

- The rows are deleted with the profile, and no guest link is handed on — the owner, 2026-12-22 (#2864, #2865).
- When the deleted consent was Cire's, Cire ends the sign-ins of every profile on the account — the owner, 2026-12-22, choosing "Delete it, sign out all of Cire" over keeping the row marked withdrawn. Phase 2 gives each profile its own row, and this rule goes then.
- cire-api understands the old request for one release, and a follow-up removes that — the owner, 2026-12-22, choosing "Guard it in cire-api".
- The account's other links lose their address then, until the next sign-in to Cire — this plan: with the consent gone, no later email change would reach Cire to clear it.
- Cire hears of every deleted profile, not only of those on an account that has used it — this plan: after the account's one Cire row has gone, a second deleted profile would otherwise keep its links. #2989 tells every first-party app too.
- One refusal for every profile, not one for main and one for the rest — this plan: neither can be deleted yet, and #2989 adds its own.
- `@osn/client` keeps `deleteProfile` though no screen calls it — this plan: #2989 needs it, and its handling of a deleted active profile is session code that is costly to write twice.
- `deleteProfile` still makes another profile main — this plan: only a replay of a deletion made before this rule reaches it, and an account must always have a main profile.
- The request for the deleted profile itself no longer clears the account's other addresses when that profile signed in moments before — this plan: that guarded a race between a live delete and an email change, no live route deletes a profile now, and #2989 ends the profile's sessions seven days before its delete.
- A link written by a profile in the moment after its deletion is not chased — this plan, for the same two reasons.

## Check tier

Full: the phase touches sessions, authorization codes and a migration. `stress-plan` ran on this file on 2026-12-22, on `origin/main` 366b13b3c: 19 findings, 17 fixed here, two put to the owner and answered (§Decided), none rejected.
