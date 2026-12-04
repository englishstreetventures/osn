# Cire guests remove their own data — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A guest signed in with Musubi removes the links between their account and Cire's guest seats, and the "signed in as" mark on the replies those seats sent, and keeps the Musubi account.

**Architecture:** A second removal beside the host one, under `/api/organiser/account/`, with its own preview and `DELETE`, the existing `cire_app_delete` confirmation and `cire_removal` cookie, and a deletion record written before any row changes. One service helper clears `rsvps.submitted_via_link` ahead of every link delete, so the unlink and the account deletion use it too. The portal screen gains a guest section.

**Tech Stack:** Bun, Elysia, Effect v4, Drizzle on D1 and bun:sqlite, SolidJS (`cire/host`), `@shared/db-utils/deletion-records`.

**Spec:** `docs/superpowers/specs/2026-12-04-cire-guest-remove-data-design.md` (approved by the owner 2026-12-05). Issue: englishstreetventures/osn#2448. One phase, one PR.

## Global Constraints

- No agent reads a production database or runs against production. Counts only in any response, log, span, metric or CI output.
- Destructive-path tests seed two accounts and assert the bystander's links and flags untouched.
- Tests live in `tests/` at the package root, mirroring `src/`. E2E first; a unit test that catches no bug E2E would miss is deleted, except refusals (auth, input rejection, redaction), which stay.
- Effect: build layers once; no `Effect.provide` of a database layer inside a per-request `runPromise`. TypeBox vs Effect Schema as the neighbouring route does (cire routes decode bodies with Effect Schema).
- Observability: no `console.*`, bounded metric attributes. Comments state what the code guarantees now, never history or an issue id.
- A browser `fetch` that sets or reads the session cookie passes `credentials: "include"`.
- Changesets named by exact workspace name (`@cire/api`, `@cire/host`, `@shared/db-utils` if touched; versioned and version-less never mixed in one file). Check with `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh`.
- Never a bare `bun install`; never `--no-verify`; docs and wiki edits go through the `write-wiki` skill first.
- Run `test:mutation --changed` in `cire/api` before calling the tests done.
- Before code, `NEW-FEAT.md` lists every way the removal can fail, one test per entry (the Review Focus lines below seed it).

## Review Focus

1. Account with no links calls the removal: 200, `{ removedLinks: 0, clearedReplies: 0 }`, nothing else touched.
2. Retry after a success: same answer as 1, never an error.
3. A reply sent by a seat that was never linked keeps `submitted_via_link` as it was.
4. Another account linked on the same household (different seat) keeps its link and its replies' flags.
5. A person who is host and guest: the guest removal ends no organiser session and removes no seat or wedding.

---

### Task 1: Clear the flag wherever a link is deleted

**Files:**
- Modify: `cire/api/src/services/account-link.ts` (`unlink`, add `removeForAccount`)
- Modify: `cire/api/src/services/account-erasure.ts:768-781` (the non-host link delete)
- Test: `cire/api/tests/services/account-link.test.ts`, `cire/api/tests/services/account-erasure.test.ts`

**Interfaces:**
- Produces: `accountLinkService.removeForAccount(input: { accountId: string; profileIds: ReadonlyArray<string> }): Effect<{ removedLinks: number; clearedReplies: number }, AccountLinkWriteError, DbService>`; and an exported `clearViaLinkFor(db: Db, linkWhere: SQL): <statement>`, a statement that sets `rsvps.submitted_via_link = 0` where `submitted_by_guest_id IN (SELECT guest_id FROM guest_account_links WHERE <linkWhere>)`. The link delete's batch puts this statement first.
- Consumes: `guestAccountLinks`, `rsvps` from `@cire/db`; `inProfiles` as `account-erasure.ts` uses it.

- [ ] **Step 1: Failing tests.** In `account-link.test.ts`: `unlink clears submitted_via_link on the unlinked seat's replies only` (seed two linked seats, one reply each with the flag set; unlink seat A; assert A's reply false, B's true, B's link present). `removeForAccount deletes links by account id or profile id and returns counts` (seed account X with two links on different weddings, account Y with one; expect `{removedLinks: 2, clearedReplies: 2}`, Y's link and flag untouched). `removeForAccount with no links returns zeros`. In `account-erasure.test.ts`: `an account erasure clears the flag on the erased account's seats' replies and leaves another account's`.
- [ ] **Step 2:** Run `bun run --cwd cire/api test:run tests/services/account-link.test.ts tests/services/account-erasure.test.ts`. Expected: the four new tests FAIL.
- [ ] **Step 3: Implement** `clearViaLinkFor` and `removeForAccount` as one batch (flag UPDATE first, then link DELETE; counts read from the two statements' results, or a count read before the batch if the driver reports none). Use it in `unlink` (match `familyId`+`guestId`) and in the erasure's non-host delete (match `osnAccountId` or `inProfiles(osnProfileId, p)`). The host scope still deletes no links.
- [ ] **Step 4:** Re-run the command from Step 2. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "fix: clear the signed-in mark on a reply when its seat's account link goes"`.

### Task 2: Deletion record kind for the guest removal

**Files:**
- Modify: `shared/db-utils/src/deletion-records.ts` (add kind next to `organiser_data_removed`, line ~117)
- Test: `shared/db-utils/tests/deletion-records.test.ts`
- Modify: `wiki/compliance/backup-dr.md` (§Deletion records outside the databases: the new kind and its replay rule)

**Interfaces:**
- Produces: record kind `"guest_links_removed"` with fields `{ v: 1, kind, at: number, accountId: string, profileIds: string[] }`, validated by the same patterns `organiser_data_removed` uses for ids. It carries no names, no counts.

- [ ] **Step 1: Failing test** `accepts a guest_links_removed record and refuses an extra field` mirroring the existing `organiser_data_removed` cases.
- [ ] **Step 2:** `bun run --cwd shared/db-utils test:run`. Expected: FAIL (unknown kind).
- [ ] **Step 3: Add the schema member and include it in `DeletionRecord`.** Wiki: say a restore replay of cire applies it by deleting links by account id or profile id and clearing the flag first; phase 7 (cire replay, `feat/deletion-records-replay-cire`) must implement it. Run `write-wiki` first.
- [ ] **Step 4:** Re-run Step 2's command. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: Preview and removal routes

**Files:**
- Modify: `cire/api/src/routes/organiser-account.ts` (two routes in the same Elysia instance, behind `osnAuth` and `rateLimitMiddlewareByUser`)
- Modify: `cire/api/src/services/account-removal.ts` (add `guestPlan`)
- Modify: `cire/api/src/metrics.ts` (a counter beside `metricAccountRemoval`, bounded `result` attribute)
- Test: `cire/api/tests/routes/organiser-account.test.ts`, `cire/api/tests/services/account-removal.test.ts`

**Interfaces:**
- Produces: `accountRemovalService.guestPlan(accountId: string, profileIds: ReadonlyArray<string>): Effect<{ weddings: ReadonlyArray<{ weddingId: string; name: string; seats: number }>; more: number }, …, DbService>`, capped at `MAX_LISTED_SEATS`, `more` the remainder.
- `POST /api/organiser/account/guest-removal/preview` → `200 { weddings, more }` for the signed-in profile's account (read links by account id or profile ids; resolve the account as `confirmedProfiles` and the host preview do).
- `DELETE /api/organiser/account/guest-links`, body `{ code: string }` (Effect Schema, as `RemoveBody`) → `200 { removedLinks, clearedReplies }`. Order: decode (400 `invalid_body`), `confirmedProfiles` (403 `confirmation_required`, 503 on `unavailable`), write the record `{ v: 1, kind: "guest_links_removed", at, accountId, profileIds }` (503 `deletion_not_recorded` when it cannot be written, nothing erased), then `removeForAccount`. It ends no organiser session and touches no seat, wedding or vendor claim.

- [ ] **Step 1: Failing tests** in `organiser-account.test.ts`: `guest-links removal is refused with no confirmation cookie (403, links untouched)`; `…with a wrong code (403)`; `…with an invalid body (400)`; `…deletes the account's links and clears the flag, answers the counts, writes one guest_links_removed record`; `…leaves another account's links and flags untouched`; `…answers 503 deletion_not_recorded and erases nothing when the record store refuses` (use `missingDeletionRecordStore`); `…for an account with no links answers zeros`; `…keeps the account's organiser session and wedding seat`; `preview lists wedding names with seat counts and nothing of another account`. In `account-removal.test.ts`: `guestPlan caps its list and counts the rest`.
- [ ] **Step 2:** `bun run --cwd cire/api test:run tests/routes/organiser-account.test.ts tests/services/account-removal.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** the routes and `guestPlan`; reuse `confirmedProfiles`, `records`, `runCire`, and the failure helpers already in the file. Do not extend `RemoveBody`.
- [ ] **Step 4:** Re-run Step 2's command. Expected: PASS. Then `bun run --cwd cire/api typecheck`.
- [ ] **Step 5: Commit.**

### Task 4: Portal screen

**Files:**
- Modify: `cire/host/src/lib/account-removal.ts` (client calls for the two routes, `credentials: "include"`)
- Modify: `cire/host/src/lib/dashboard-route.ts` (a marker so the return from Musubi runs the guest `DELETE`, as `#/remove-data?code=` runs the host one)
- Modify: `cire/host/src/components/RemoveCireData.tsx` (guest section; host section gains one line saying it keeps your guest links)
- Test: `cire/host/tests/components/RemoveCireData.test.tsx`, `cire/host/tests/lib/dashboard-route.test.ts` (extend if it exists)

**Interfaces:**
- Consumes: the Task 3 routes. Both sections share the confirmation call `POST /api/organiser/account/removal/confirmation`.
- Produces: guest section copy. Goes: your link between each invitation and your Musubi account (so Pulse stops showing the invitation) and the "signed in" note on replies you sent. Stays: your household's replies, names and notes, which belong to the wedding; to change those, ask the couple. A section with nothing to show is hidden; a person with only guest links sees only the guest section.

- [ ] **Step 1: Failing tests:** `shows the guest section with wedding names when the account has guest links`; `hides the host section for a person with no seats`; `hides the guest section for a person with no guest links`; `a host who is also a guest sees both, and the guest action never sends the host removal`; `the guest confirmation returns with a code and runs DELETE /guest-links`; `a failed removal shows its words and removes nothing from the list`.
- [ ] **Step 2:** `bun run --cwd cire/host test:run`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** with `@cire/ui` parts the screen already uses (`cardClass`, existing buttons); no new component.
- [ ] **Step 4:** Re-run Step 2; run `bun run --cwd cire/host test:browser` for the screen's browser test file. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 5: End to end, wiki, changesets

**Files:**
- Create: `tools/e2e/tests/flows/cire-guest-remove-data.flow.ts` (follow `cire-member-step.flow.ts` for seeding a household, and the existing host-removal flow if one exists, for the Musubi confirmation)
- Modify: `wiki/osn/account-deletion.md` (§Leaving one app: replace the sentence that says the screen is for hosts and keeps a guest's link; the table row at line 44), `wiki/cire/cire-auth.md` (new "A guest removes their Cire data" beside the host section), and the wiki pages that name `guest_account_links` and say the flag or link survives an unlink or account deletion (`git grep -nw guest_account_links -- wiki`)
- Modify: `musubi/social/src/pages/ConfirmRequestPage.tsx` only if its `cire_app_delete` sentence describes the host removal alone
- Create: `.changeset/cire-guest-remove-data.md` (`@cire/api` minor, `@cire/host` minor; one more file if `@shared/db-utils` or `@musubi/social` changed)

- [ ] **Step 1:** Write the flow: a guest links a seat, replies signed in, opens the screen from Musubi's link, confirms with a passkey, removes. The artifact (`e2e-artifacts/`, JSON results) shows the link gone, the flag false, the RSVP answers intact, a second account's link untouched.
- [ ] **Step 2:** `bun run test:e2e`. Expected: the new flow PASSES and a rerun (`test:e2e:repro`) matches byte for byte.
- [ ] **Step 3:** Wiki edits (invoke `write-wiki` first); check `ConfirmRequestPage.tsx` wording and adjust if needed.
- [ ] **Step 4:** Run the changeset check from Global Constraints, `bun run lint`, `bun run fmt`, `bun run typecheck`, `bun run --cwd cire/api test:mutation --changed`. Expected: clean.
- [ ] **Step 5: Commit**, then `prep-pr` opens the PR with `Closes englishstreetventures/osn#2448`.

---

## Amendments from stress-plan (binding; where they differ from a task above, they win)

Findings were attacked cold on origin/main 3e7be4d29. Each is closed below. The ones marked **session call** are design choices the owner did not make; the session took the recommended answer and the draft PR body lists them for the owner to veto.

- **H1 fixed.** cire/api and cire/host have no `test:run` script; every test command above uses `bun run --cwd <pkg> test <paths>`. A "FAIL expected" step must show a real assertion failure, not "script not found".
- **H2 fixed.** The E2E stack runs with `cire.account-linking` off, so no link box exists and `submitted_via_link` is never set by the UI. The flow seeds the link and the flag with `writeRow`, signs in as its own person with its own client address (add `CIRE_GUEST_REMOVAL_PERSON` and address to `tools/e2e/src/config.ts` and `seed.ts`; never reuse `CIRE_REMOVAL_PERSON`, which the host-removal flow and its step-up limits use). Model it on `cire-remove-my-data.flow.ts` for the Musubi step-up, not on `cire-member-step.flow.ts`.
- **H3 fixed, session call.** The host section is NOT hidden. A profile with no seats still gets the host removal today (`RemoveCireData.tsx` ~619; it clears attestation columns, `rsvp_changes` actor, budget rows, sessions), and the existing browser case `RemoveCireData.browser.test.tsx:224` stays. Only the guest section is conditional. Drop the test "hides the host section for a person with no seats".
- **M1 fixed, session call.** The guest preview mirrors the host preview's scope. Without a code it reads links by the signed-in profile id only (`organiser-account.ts:263`), so one profile never reveals another profile's weddings before step-up (`wiki/osn/identity-model.md` §profile correlation). With a valid confirmation code it reads by account id and profile ids, as `confirmedProfiles` does. The guest section shows when the profile's own links exist, or, after confirmation, when the account's links exist; the confirmed list names the weddings.
- **M2 fixed.** `returnTo` is fixed on the server (`organiser-account.ts:176`) and the confirmation route takes no body; do not change either. Drop the `dashboard-route.ts` marker. The host return only re-runs the preview; the DELETE waits for a button press. The guest path does the same: after the return, the screen is confirmed and shows both sections, each with its own Remove button. No DELETE runs on load.
- **M3 fixed.** One code arms both removals (osn-api's verify spends nothing). After a guest DELETE succeeds the screen calls `forgetRemoval` (clears the `cire_removal` cookie and the kept code) and shows a done note for the guest part; it does NOT call `props.onRemoved` (that shows `RemovalDone`, "signed out of Cire"). Files `cire/host/src/components/OrganiserApp.tsx` and `RemovalDone.tsx` are in scope only if the wiring needs them. Same-origin is inherited: `cire/api/tests/app.test.ts:209-233` walks every write route.
- **M4 fixed.** Update `account-erasure.test.ts:431` (statement count gains the flag clear: 22, not 21; assert the new total). Classify the two new routes in `soft-deleted-wedding.test.ts` (`REQUESTS` or `NOT_WEDDING_SCOPED`): session call, they are `NOT_WEDDING_SCOPED` — the links belong to the person, and a deleted wedding's link is listed and removed like any other.
- **M5 fixed, session call.** The `guest_links_removed` record states what was done, bounded to the ids it lists: the replay deletes the `guest_account_links` rows for exactly those account and profile ids and clears the flag on replies of the seats those rows named, first. It does not run the service again. This is the same shape as `organiser_data_removed`. The route writes a record only when it read at least one link (before the write); with none it answers zeros and writes nothing, so Review Focus 1 holds ("nothing else touched"). Wiki (`backup-dr.md` §Deletion records outside the databases): also state that the `account_erased` replay now clears the flag too. Parked PR #2659 (`feat/deletion-records-replay`) edits the same `deletion-records.ts` and `backup-dr.md`; keep the new kind a separate adjacent block, and name this overlap in the PR body (merge order is the owner's). Phase 7 (cire replay) must implement `guest_links_removed` and `cire_data_erased`.
- **M6 fixed.** Pulse reads no Cire links yet (`listByAccount` has no Pulse caller). The guest copy must not say Pulse stops showing the invitation. Say: the link between each invitation and your Musubi account is removed, so the account no longer shows those invitations.
- **M7 split.** Fixed in this branch: the three link-deleting paths (unlink, new removal, account erasure) clear the flag first. NOT in this branch, to go on ONE follow-up issue by the implementer (public, product:cire; `write-issue`; check no tracker content): flags already orphaned by past unlinks and erasures; a host deleting a guest leaves other members' replies with `submitted_via_link=1` and `submitted_by_guest_id` NULL; the race where `rsvp.ts:423` writes the flag after `memberMatch` read a link that a removal then deleted. None is made worse by this change.
- **L1 fixed.** The flag UPDATE adds `AND submitted_via_link = 1`, so `clearedReplies` counts only flagged replies. Read counts through `rowsChanged` (`shared/db-utils/src/index.ts:235`); never `.changes` (`no-raw-rows-affected.test.ts`). No count-before fallback.
- **L2 fixed.** `inProfiles` is a private const in `account-erasure.ts:270`; export it or move it to the shared place both services import, and say which in the commit.
- **L3 fixed.** `musubi/social/src/pages/ConfirmRequestPage.tsx:29` says the `cire_app_delete` request "takes every profile of this account off its weddings and signs you out of Cire". It must change to cover both removals, so `@musubi/social` changes and gets its own changeset (versioned package: a separate file from the version-less `@cire/*` ones). The spec line "no change in musubi/social" is wrong; edit the spec in this branch to say so. Wording for a page the owner reads: show before and after in the PR body.
- **L4 fixed.** Also run `bun run --cwd cire/host test:mutation --changed`.
- **L5 fixed.** Add a `test:d1` case (`cire/api/tests/d1/` or cire's `tests/db/`, whichever the neighbours use) that the flag clear and the link delete land together or not at all; the bun:sqlite path runs statements one by one without a transaction (`db/index.ts:150-154`), so do not claim atomicity from a unit test.
- **L6 session call.** The per-user limiter (10 a minute, `app.ts:280`) is shared by the removal routes and the screen now makes a second preview call per load. Check the neighbouring limits; if one load plus a retry fits, leave it; if not, fold the guest list into the existing preview response instead of a second route and say so in the PR.
- **L7 fixed.** Also read and update, where they state the flag or link survives: `wiki/cire/data-map.md` (~165), `retention.md` (~64), `wiki/compliance/dpia/cire-guest-data.md`, `feature-flags.md` (~97), `dsar.md`. Search with `git grep -nw submitted_via_link -- wiki` as well as `guest_account_links`. Wording on legal pages and in emails stays the owner's: a legal page is not edited here (list it for the owner instead).
