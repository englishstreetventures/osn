# Phase 2: one record per profile and app

**Goal** — osn-api holds one record of which app is on for which profile, and `/authorize`, the code exchange and Musubi's revoke read and write it per profile.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §The record, §Signing in through `/authorize`.

**Issues** — part of #2778. Branch `feat/osn-profile-apps`, worktree `osn-profile-apps`, base `origin/main` f44f333ba, with #3012 merged as 2c307d0ee. Complexity 8: full check tier.

## Global Constraints

- Unique on (`profile_id`, `app`). `app` is `pulse`, `zap`, `cire` or a third-party client id.
- The migration turns apps on for the main profile and for no other. A third-party app is turned on only where the old consent named the main profile.
- The Worker being replaced must keep working on the new schema: no column or index of `oauth_consents` or `app_enrollments` changes, beyond the new index on `oauth_consents.profile_id`.
- Cire is for a person's main profile alone: no other personal profile can have a `cire` row that is on, and no code for Cire names one.
- Third-party clients keep today's `sub` and today's consent screen.
- No step reads a production database; the migration settles the rows itself.
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page; `bun fmt --no-script <new files>` only. A mock of a client returns every field of its type.

## Decided

- Apps move to the main profile alone — the owner, 2026-12-22, told that an app last used as another profile then signs in as the main one.
- A third-party app the person connected as another profile is asked about again — the owner, 2026-12-23, choosing "Ask again": "The main profile gets a live row for a third-party app only when the old consent already named the main profile." This narrows step 1 of the spec's migration; Task 1 corrects the spec.
- One app listed for two profiles shows whose row is whose — the owner, 2026-12-23, choosing "Show the handle": "each row also says which profile it is for, by its @handle". Phase 3 still redesigns the list.
- `profile_apps.profile_id` cascades on delete — this plan: the Worker being replaced deletes a `users` row in its hard delete and knows nothing of this table, so without the cascade its delete would fail on the foreign key. The new code relies on it too, and adds no delete of its own.
- `oauth_clients.app` is unique where set — this plan: one app has one client, so a row of `profile_apps` joins at most one client.
- A lookup of Cire's rows matches `cire` or the configured client id — this plan: a client row seeded with no `app` is keyed by its client id, and a sign-out must still reach Cire. Such a client is held to the main profile too, by its id.
- Revoking an app needs `profileId`, with no fallback for a page loaded before the deploy: that page gets a refusal and its own "Couldn't revoke this app" message, and a reload cures it — this plan. Guessing the profile would turn off the wrong one.
- The export gains `profile_apps`, and until phase 8 `oidc_consents` holds only the consents for which no profile of the account has a `profile_apps` row for the same app — this plan: a third-party consent that is asked about again lives only there, while one the new record replaced would still say `revokedAt: null` after the person turned the app off. This is the one read of the old table left, and it decides nothing.
- In the migration an open enrolment turns an app on even where its old consent was revoked, as the spec's order says — this plan. No stored row can meet this: enrolments exist only for `pulse` and `zap`, and the migration gives neither key to a client.
- `prompt=consent` keeps today's consent screen, and a third-party request with nothing on keeps its `consent` reason, where the spec's table says "chooser" — this plan: no app of ours sends `prompt=consent`, and phase 3 draws the chooser's new states. Task 5 adds both rows to phase 3's outline.
- osn-api stops deciding by `oauth_consents` in this phase, as the approved outline says — the owner, 2026-12-23, choosing "Stop reading it now" over keeping the table in step until phase 8, told: "After a rollback, each app a person turned off since the release would be on again." What that leaves is under §The old table.
- Of a person's own profiles, only the main one can use Cire; vendors still become business profiles in #2779 — the owner, 2026-12-23: "cire should be a main profile only thing", then choosing "Main, plus business". This replaces their earlier answer about the address on guest links of a second profile, which has no case left.
- Nothing in Cire is moved from another profile to the main one — the owner, 2026-12-23, asked what should happen to such data: "no users yet".
- A co-host added by the handle of someone's other profile gets an invite, which they accept as their main profile — the owner, 2026-12-23, choosing "Send them an invite". Phase 5 builds it. Until then the add answers as it does for a handle nobody holds (Task 3), so that no one holds a seat they can never open, an owner's least of all — this plan.
- The rule is `MAIN_PROFILE_APPS` in `services/auth/constants.ts`, a set of app keys holding `cire` — this plan. A client is held to it when its app key is in the set or its client id is `CIRE_OIDC_CLIENT_ID`, which `osn/api/src/build-deps.ts:484` reads today for the origin map alone; the auth config gains the id itself, since that map is empty when the portal's origin is unset. One helper, `isMainProfileOnly(client)`, answers it at the four places it binds: the account read, the decision, the authorize context and the exchange. Musubi's page draws no picker for one profile, so it needs no change. `prompt=select_account` still shows which account is signed in and still offers another account.
- `enabled_at` moves on every write of the row, a wider scope included, as `granted_at` does today — this plan.
- A revoked third-party consent becomes an off row on the profile it named, so that the withdrawal record and the export name the profile that withdrew; a first-party one stays on the main profile, which Cire's sign-out looks for — the reviews of 2026-12-23. No row is made when that profile is no longer one of the account's.
- `oauth_clients.app` has a CHECK: one of the three keys, on a first-party client, or NULL — the reviews. The migration has not shipped, so it goes in the same statement as the column.
- `/authorize` with no screen adds a wider scope by a write of its own, guarded by the scope and the "on" it read, and never turns an app on that way — the reviews.
- The exchange reads the profile, its account and the row in one statement, and asks that the row covers the code's scope — the reviews.
- A revoke matches the row under the client's app key and the one under its client id, in the one batch — the reviews.
- `isMain` goes to cire-api alone, and both internal searches give cire-api main profiles alone, filtered in the query — the reviews.

## Files

| File | Responsible for |
|---|---|
| `osn/db/src/schema/index.ts` | `profileApps`, `oauthClients.app`, `oauth_consents_profile_idx` |
| `osn/db/drizzle/<timestamp>_profile_apps.sql` | the tables and the copy |
| `osn/db/tests/profile-apps-migration.test.ts` | the copy, over seeded rows |
| `osn/api/src/services/deletion-replay.ts` | `REPLAY_STEP_COST.profile_deleted` |
| `osn/api/src/services/auth/oidc.ts` | the record, the `/authorize` table, exchange, revoke, list |
| `osn/api/src/services/auth/errors.ts`, `shared/observability/src/metrics/attrs.ts` | `account_selection_required` |
| `osn/api/src/routes/auth/context.ts`, `osn/api/src/services/auth/index.ts` | the revoke's caller, and the exported names |
| `osn/api/src/routes/graph-internal.ts`, `cire/api/src/services/osn-bridge.ts`, `cire/vendor/src/components/OrgPicker.tsx`, `cire/host/src/components/RemoveCireData.tsx` | Cire's side of the main-profile rule |
| `osn/api/src/build-deps.ts` | Cire's client id in the auth config |
| `osn/api/src/services/auth/constants.ts` | `MAIN_PROFILE_APPS`; `pulse`, `zap` and `cire` join `RESERVED_OIDC_CLIENT_IDS` |
| `osn/api/src/routes/auth/oidc.ts` | context, revoke with `profileId` |
| `osn/api/src/services/cire-organiser-revoke.ts`, `osn/api/src/services/profile.ts`, `osn/api/src/routes/deletion-replay.ts` | who Cire is told about |
| `osn/api/src/services/account-export.ts` | the export |
| `osn/client/src/connections.ts` | `revoke({ clientId, profileId })` |
| `musubi/social/src/components/ConnectedAppsSection.tsx` | the call, and the handle on a repeated app |
| `musubi/infra/src/seeds.ts`, `tools/e2e/src/seed.ts` | `app` on Cire's and Pulse's clients; `profile_apps` rows beside the E2E consent and enrolment |
| `shared/openapi/osn.json` | regenerated (`bun run --cwd osn/api openapi:generate`) |

Wiki pages this makes stale: `wiki/osn/oidc-provider.md` (the two connections routes, the exchange's re-check, the `oauth_consents` and `oauth_clients` entries, the registered-clients table), `wiki/osn/identity-model.md` (which profile an app gets), `wiki/musubi/authorize-ui.md` (which requests reach the picker), `wiki/musubi/social.md` where it describes Connected apps, `wiki/osn/sessions.md` §Cire (who is told, and the paragraph on a deleted profile's consent), `wiki/osn/account-deletion.md` (the hard delete's list), `wiki/compliance/data-map.md`, `wiki/compliance/retention.md`, `wiki/compliance/dsar.md` (`oidc_consents[]`), `wiki/shared/production-deploy.md` §3.5 (the hand-seeded row gains `app`) and §4 (rolling back), the decision page (Cire), `wiki/cire/cire-development.md` and `wiki/cire/cire.md` (the local client row).

Changeset: `@cire/api`, `@cire/vendor`, `@cire/host`, `@osn/db`, `@osn/api`, `@osn/client`, `@shared/observability`, `@musubi/social`, `@musubi/infra`, `@tools/e2e`, each by the exact `name` in its `package.json`.

## Premises, checked on `feat/osn-main-profile` 12005b4be; `osn/api/src` and `osn/db` are the same on the base, and the claims about Musubi's page and Cire were read on `9d13d5fb2`

- `deleteProfile` runs only from the replay of deletions after a restored database (`osn/api/src/routes/deletion-replay.ts:186`): phase 1 closed every live route. So the main profile, which holds Cire's copied row, goes only with its account, or when a replay repeats a deletion recorded before phase 1. That last case would leave the account with no row for Cire, so a later sign-out would not reach it; the owner says Cire has no users yet, and no such record can be made since phase 1.
- osn-api reads `oauth_consents` in `auth/oidc.ts`, `cire-organiser-revoke.ts`, `profile.ts` and `account-export.ts`, and deletes from it in `profile.ts` and `account-erasure.ts`. Nothing else in the repository reads it outside tests and the E2E seed.
- `oauth_consents` is unique on (`account_id`, `client_id`), and `recordConsent` writes the last profile over the one row (`osn/db/src/schema/index.ts:949`, `osn/api/src/services/auth/oidc.ts`).
- Cire's production client is `cid_cire`, first-party (`musubi/infra/src/seeds.ts:129`, `scripts/production-operator.ts:22`). Its E2E client is `cid_cire_e2e` (`tools/e2e/src/config.ts:269`), so code never compares with the literal `cid_cire`; only the migration does.
- Client ids are generated as `cid_…`, and `findClient` refuses a reserved one (`osn/api/src/services/auth/constants.ts:412`).
- The soft delete stores the ids of the enrolments it closes in `deletion_jobs.restore` at `$.enrollments` and sets their `left_at` to the job's `soft_deleted_at` in the same batch (`osn/api/src/services/account-erasure.ts`, `job` and `leaveApps`).
- No relying party sends `prompt=none`: `git grep` over `cire/*/src`, `pulse/*/src` and `shared/*/src` finds only `create` and `select_account`.
- Musubi's authorize page opens its picker for `select_account`, and for any request where no profile is linked and the account has two or more (`musubi/social/src/pages/AuthorizePage.tsx:186`). So it draws the `select_account` answers, and a `consent` answer with nothing linked, with no change.
- `GET /authorize/context` lists the account's profiles, and Musubi's page opens its picker only for two or more (`AuthorizePage.tsx`, `autoPicker`). Two flows of Cire send `select_account`: the sign-in after a sign-out (`cire/ui/src/sign-in-panel.tsx:101`) and the guest's link (`cire/invites/src/components/PulseAccountLink.tsx:188`).
- cire-api reads a revoke with `links: "keep"` as: end that profile's sessions, and leave every link and address alone. A body with only `osnProfileId` clears the address on every link of each account that profile has a link for (`cire/api/src/services/linked-account-email.ts:20`), so this phase never sends one.
- A failed smoke check rolls the Worker back and keeps the migration (`wiki/shared/production-deploy.md` §4).
- The dev seed's upsert is imported after the migrations, and again when the file changes (`musubi/infra/src/seeds.ts:63`).

## The record

```ts
export const profileApps = sqliteTable(
  "profile_apps",
  {
    id: text("id").primaryKey(), // pap_…
    profileId: text("profile_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    app: text("app").notNull(),
    scope: text("scope"),
    enabledAt: integer("enabled_at").notNull(),
    disabledAt: integer("disabled_at"),
  },
  (t) => [unique("profile_apps_profile_app_uq").on(t.profileId, t.app)],
);
```

(The comment above is for this plan; the code carries TSDoc.)

A client's **app key** is `client.app ?? client.clientId`. `OidcClient` gains `appKey: string`, set in `rowToClient`; every read and write below uses it, never `clientId`.

**Every writer of `disabled_at`**, and the state each expects:

| Writer | From | To |
|---|---|---|
| migration steps 1 and 2 | no row | on |
| migration step 3 | no row | off |
| `enableApp` (was `recordConsent`), from `/authorize` with nothing on and from the decision | none, off, or on as read | on; scope replaced when it was off, merged when on |
| `widenApp`, from `/authorize` with no screen; it leaves `disabled_at` alone | on, with the scope `/authorize` read | on, scope merged |
| `disableApp` (was `revokeConsent`) | on | off |
| join and leave, from phase 6 | as phase 6's outline says | on, off |
| the cascade, when `deleteProfile` or the hard delete removes the profile | any | row gone |

## The old table

After this phase osn-api writes `oauth_consents` only to delete from it: `deleteProfile` deletes the rows that name the profile, since the foreign key to `users` would refuse the delete otherwise, and the hard delete removes the account's rows, as both do now. It reads the table only for the export. An app is on for a profile when the profile has a `profile_apps` row for it and `disabled_at` is NULL; nothing else is asked.

The Worker being replaced writes `oauth_consents` alone, between the migration and the deploy and for as long as a rollback lasts. What that leaves, accepted with the owner's choice above:

| What the previous Worker did | What this Worker sees |
|---|---|
| signed a person in to an app with no row, or with a row that is off | the same row or none: the app asks again or turns on at the next sign-in, and is not listed until then. For Cire on an account with no row, nothing osn-api tells Cire about the account arrives until that sign-in: a sign-out everywhere leaves the session to end by itself within seven days, and an email change leaves the old address on guest links |
| revoked an app | still on, until the person revokes it again or phase 8's migration settles it, which it does even if the person has used the app since with no new scope |
| moved a consent to another profile | the row it copied, unchanged |

And a rolled-back Worker sees the consents as the migration found them. For as long as it runs:

- an app turned off since the release is on again;
- an app first used since the release is not in Connected apps and cannot be revoked there, and a first-party one signs the person in as the main profile;
- `select_account` lets a person into Cire as another profile, in a session that can outlast the rollback by up to seven days, and what they make there stays with that profile;
- for an account that first used Cire since the release, a sign-out everywhere, an email change, a disowned recovery and an account deletion do not end its Cire sessions or clear its address there.

So a release with this phase is fixed forward where that is quicker than a rollback, and the release that goes forward again after one carries a migration that repeats the copy's first and last `INSERT`, both `ON CONFLICT DO NOTHING`. Task 5 writes both into `wiki/shared/production-deploy.md` §4.

`app_enrollments` drifts too. Pulse's join and leave calls and the account deletion go on writing it alone, so a person who leaves Pulse keeps a row that is on, and one who joins later has none. Nothing reads those rows before phase 6 mints tokens by them, since no Pulse or Zap client is registered on a deployed tier. Phase 6 therefore settles `profile_apps` from `app_enrollments` in a migration and has join and leave write the main profile's row in their own batch from then on. A row the person turned off in Musubi stays off.

Phase 8's migration turns off any row whose old consent has `revoked_at >= enabled_at`, as its outline says, before it drops the table.

## Not covered by the spec

Each has a test in the task named.

- A client row deleted by hand, or an app with no client (an enrolment in Zap): not shown when the app is first-party, shown with a null name when it is a client id, as today. (Task 2)
- A row whose scope is NULL, from an enrolment: `/authorize` for the first-party app issues a code and stores the requested scopes; the list answers `scope: ""`. (Task 2)
- A profile that signed in to Cire before the migration and got no row: the main profile got one, on or off, so a sign-out everywhere and revoking Cire still reach every live profile. (Task 3)
- A profile deleted between the read and the write of a sign-in: today's one more read stays. (Task 2)
- Cire asked for by a person with several profiles: the main one, whichever was used before; a decision that names another one is refused as an unknown profile. (Task 2)
- A host adds the handle of someone's other profile before phase 5: "no such handle". (Task 3)
- A vendor organisation made in Musubi while another profile was active there: Cire's vendor portal, which checks membership by profile, shows none to the main profile. The picker's empty state says to use the main profile; #2779 settles it by making organisations managed profiles. (Task 3)
- A signed-out person with two profiles on: the context names no linked profile, so the page opens its picker after the sign-in. (Task 2)
- A revoke that names another account's profile: 404, the answer for a profile with the app off. (Task 2)
- `deletion_jobs.restore` that is NULL or not JSON: the migration treats it as empty. (Task 1)

## Task 1: the schema and the migration

**Files** — `osn/db/src/schema/index.ts`, `osn/api/src/services/auth/oidc.ts` (`findClient`, `OidcClient`), the migration, `osn/db/tests/profile-apps-migration.test.ts`, `musubi/infra/src/seeds.ts` and its test, `tools/e2e/src/seed.ts`, the spec.

**Produces** — `profileApps`, `ProfileApp`, `NewProfileApp`, `oauthClients.app: string | null`.

- [x] Write the migration test after the pattern of `osn/db/tests/main-profile-migration.test.ts`: apply every migration before `_profile_apps.sql`, seed, apply it, read. Open the database with `PRAGMA foreign_keys = ON`. Cases:
  1. `cid_cire` gets `app = 'cire'`; a third-party client keeps NULL. After it, the column refuses a value that is not one of the three keys, and any of them on a client that is not first-party.
  2. An account with three profiles and a live Cire consent naming the second: one row, on the main profile, `app = 'cire'`, the consent's scope and `granted_at`.
  3. A live third-party consent naming the main profile: a row on, keyed by the client id. One naming another profile: no row that is on, for any profile, and an off row for the main one is not made either.
  4. A revoked consent: an off row, `disabled_at = revoked_at`, on the main profile for a first-party client and on the profile the consent named for a third-party one. None for a third-party consent whose profile is gone or is another account's.
  5. An open enrolment: a row with NULL scope and `enabled_at = joined_at`. An enrolment closed by the person: none.
  6. An open enrolment and a live consent for one app (key the enrolment `cire`): one row, the consent's. With the consent revoked instead: a row with NULL scope and `disabled_at` NULL, whether the revoke came before or after the join.
  7. An account in its deletion window, enrolment closed at `soft_deleted_at` and named in `restore`: a row on. One closed earlier, or not named: none.
  8. `restore` NULL and `restore = 'not json'`: the migration completes.
  9. After it, deleting a `users` row that has a `profile_apps` row succeeds and takes the row, with foreign keys on.
  10. `oauth_consents` and `app_enrollments` hold the same rows as before.
  11. A client whose row is gone: its consents, live and revoked, are copied under the client id. A first-party client with no `app`: one row for the main profile, under its client id.
- [x] Run `bun run --cwd osn/db test:run`; it fails because no migration ends in `_profile_apps.sql`. Commit the test.
- [x] Add the schema: `profileApps`; `app: text("app")` on `oauthClients` with `uniqueIndex("oauth_clients_app_idx").on(t.app)` and the check `oauth_clients_app_ck`; `index("oauth_consents_profile_idx").on(t.profileId)` on `oauthConsents`. Run `bun run --cwd osn/db db:generate --name profile_apps`.
- [x] Append the copy to the generated file, each statement behind `--> statement-breakpoint`:

```sql
UPDATE `oauth_clients` SET `app` = 'cire' WHERE `client_id` = 'cid_cire' AND `is_first_party` = 1;
--> statement-breakpoint
INSERT INTO `profile_apps` (`id`, `profile_id`, `app`, `scope`, `enabled_at`, `disabled_at`)
SELECT 'pap_' || lower(hex(randomblob(6))), `m`.`id`, coalesce(`c`.`app`, `o`.`client_id`), `o`.`scope`, `o`.`granted_at`, NULL
FROM `oauth_consents` AS `o`
JOIN `users` AS `m` ON `m`.`account_id` = `o`.`account_id` AND `m`.`is_default` = 1
LEFT JOIN `oauth_clients` AS `c` ON `c`.`client_id` = `o`.`client_id`
WHERE `o`.`revoked_at` IS NULL AND (`c`.`is_first_party` = 1 OR `o`.`profile_id` = `m`.`id`)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `profile_apps` (`id`, `profile_id`, `app`, `scope`, `enabled_at`, `disabled_at`)
SELECT 'pap_' || lower(hex(randomblob(6))), `m`.`id`, `e`.`app`, NULL, min(`e`.`joined_at`), NULL
FROM `app_enrollments` AS `e`
JOIN `users` AS `m` ON `m`.`account_id` = `e`.`account_id` AND `m`.`is_default` = 1
WHERE `e`.`left_at` IS NULL OR EXISTS (
	SELECT 1 FROM `deletion_jobs` AS `j`,
		json_each(CASE WHEN json_valid(`j`.`restore`) THEN `j`.`restore` ELSE '{}' END, '$.enrollments') AS `r`
	WHERE `j`.`account_id` = `e`.`account_id` AND `j`.`soft_deleted_at` = `e`.`left_at` AND `r`.`value` = `e`.`id`
)
GROUP BY `m`.`id`, `e`.`app`
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `profile_apps` (`id`, `profile_id`, `app`, `scope`, `enabled_at`, `disabled_at`)
SELECT 'pap_' || lower(hex(randomblob(6))), `u`.`id`, coalesce(`c`.`app`, `o`.`client_id`), `o`.`scope`, `o`.`granted_at`, `o`.`revoked_at`
FROM `oauth_consents` AS `o`
LEFT JOIN `oauth_clients` AS `c` ON `c`.`client_id` = `o`.`client_id`
JOIN `users` AS `u` ON `u`.`account_id` = `o`.`account_id`
	AND CASE WHEN `c`.`is_first_party` = 1 THEN `u`.`is_default` = 1 ELSE `u`.`id` = `o`.`profile_id` END
WHERE `o`.`revoked_at` IS NOT NULL
ON CONFLICT DO NOTHING;
```

- [x] osn-api keeps compiling: `findClient` selects `app`, and `OidcClient` gains `appKey`, unused until Task 2.
- [x] `osnSeedSql` writes `app` `'cire'` in the insert and in the `DO UPDATE`. `tools/e2e/src/seed.ts`: `firstPartyClient` takes `app`; `PULSE_OIDC` is `pulse`, `CIRE_OIDC` is `cire`; the consent `CIRE_REMOVAL_PERSON` holds gains a `profile_apps` row beside it, and the Pulse enrolment of `DELETION_PERSON` gets one beside it.
- [x] Correct the spec: migration step 1 to the owner's answer of 2026-12-23, and "remove a profile's rows in their own batches" to the cascade. Add the Cire rule to §Signing in, §Cire ("for the profile they choose" and "The invite names one profile" go), §Turning an app off ("for that one profile" in Cire's row) and row 4 of the phase table: main profile alone, one guest link per household and account as today, and an invite for the handle of another profile. Correct the decision page (`wiki/decisions/one-account-with-personal-and-managed-profiles.md`) the same way: every app accepts personal profiles, Cire the main one alone.
- [x] Run the tests; commit.

- [x] `wiki/shared/production-deploy.md` §3.5: a hand-seeded first-party client sets `app` in the statement that inserts it, never later, since rows already keyed by its client id would be left behind.

**Check** — `bun run --cwd osn/db test:run`, `bun run --cwd musubi/infra test:run`, `bun run --cwd tools/e2e test`, `bun run typecheck`: all pass, `ddl-lockstep.test.ts` and `tools/e2e/tests/seed.test.ts` among them.

## Task 2: sign-in, the exchange, revoke and the list, in osn-api

One task, because the route tests sign in and then list or revoke.

**Files** — `osn/api/src/services/auth/oidc.ts`, `errors.ts`, `constants.ts`, `osn/api/src/routes/auth/oidc.ts`, `shared/observability/src/metrics/attrs.ts`; `osn/api/tests/services/auth/oidc-profile-apps.test.ts` (new), `oidc-enable-app.test.ts` (was `oidc-consent.test.ts`), `oidc-linked-profile-gone.test.ts`, `osn/api/tests/d1/authorize-linked-profile-gone.test.ts`, `osn/api/tests/d1/revoke-app.test.ts` (new), `osn/api/tests/routes/oidc.test.ts`.

**Consumes** — Task 1's schema.

**Produces**

```ts
interface AccountProfileApp { profileId: string; enabled: { scope: string | null } | null }
type AuthorizingAccount =
  | { state: "gone" } | { state: "pending_deletion" }
  | { state: "live"; profiles: readonly AccountProfileApp[] } // main first, then oldest
findAuthorizingAccount(accountId: string, client: { clientId: string; appKey: string }): Effect<AuthorizingAccount, DatabaseError, Db>
enableApp(client: { appKey: string }, profileId: string, scope: string): Effect<boolean, DatabaseError, Db> // true when it was off or absent
widenApp(client: { appKey: string }, profileId: string, held: string | null, scope: string): Effect<boolean, DatabaseError, Db> // false when the row is not on with `held`
```

- [x] For Cire the table is read with the main profile as the only one. Write one test per row of this table in `oidc-profile-apps.test.ts`, each for the account shape it names, and assert the outcome and the rows of `profile_apps` and `oauth_authorization_codes` after it:

| `prompt` | Profiles with the app on | First-party | Third-party |
|---|---|---|---|
| none given | 0 of 1 | turned on, code | interaction `consent` |
| none given | 0 of 2 | interaction `select_account`, no row | interaction `consent` |
| none given | 1 of 2, not the main one | code for that one | code for it when its scopes cover the request, else interaction `consent` |
| none given | 2 of 2 | interaction `select_account` | interaction `select_account` |
| `select_account` | any | interaction `select_account` | the same |
| `consent` | any | interaction `consent` | the same |
| `none` | 1 | code | code when covered, else `consent_required` |
| `none` | 0 of 1 | turned on, code | `consent_required` |
| `none` | 0 of 2 | `account_selection_required` | `consent_required` |
| `none` | 2 | `account_selection_required` | `account_selection_required` |

  And, for a first-party client whose app is `cire` and an account of three: nothing on turns the main profile on and answers a code for it, with no screen and with `prompt=none`; `select_account` parks the request, its context lists the main profile alone, and a decision naming another profile of the account is refused as an unknown profile, with no row and no code; a second profile's `cire` row put in by hand gets no code. One case more has `app` NULL and the configured client id, and ends the same.

  And: a first-party request for wider scopes than the row holds stores the union with no screen; a row with NULL scope counts as on for a first-party app and as covering nothing for a third-party one; an off row counts as not on; a decision turns the app on for the chosen profile and leaves the other's row as it was; the exchange answers `invalid_grant` when the code's profile has the app off while another profile of the account has it on; a pending deletion, a missing session and `max_age` answer as before in every row; two decisions at once for one profile leave one row.
- [x] Run them; they fail. Commit.
- [x] `findAuthorizingAccount`: one query from `accounts` left join `users` left join `profile_apps` on (`profile_id`, `app = appKey`), ordered by `is_default` descending, `created_at`, `id`. An account's profiles are capped, so it reads few rows. For a client `isMainProfileOnly` holds for, the query keeps the main profile alone, so every row of the table follows.
- [x] `enableApp` keeps `recordConsent`'s shape: insert with `onConflictDoNothing` on (`profileId`, `app`), else read, then an update guarded by the scope and `disabled_at` it read, twice at most. A NULL scope is guarded with `isNull`.
- [x] `prepareAuthorization` answers from the table. `answer` takes the enabled profiles; `orReadOnceMore` stays around each write. `findDefaultProfile` is no longer read here: the one profile is in the account read.
- [x] `completeAuthorization` refuses a profile that is not the main one for such a client with today's `unknownProfile()`, then calls `enableApp(client, profile.id, parked.scope)`. `exchangeAuthorizationCode` reads, in one statement with the profile's claims, whether `row.profileId` has the app on with a scope that covers the code's, and for such a client that it is the main one, and keeps the message "The authorization behind this code has been revoked".
- [x] `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, the main one first. The page takes one alone as its default and opens its picker otherwise, so a person who signed in on the way with two on picks one; its words say what the app will know with none, one, and two or more. For a client `isMainProfileOnly` holds for, it lists the main profile alone. Route tests: a signed-out arrival with one on, with two on, and for Cire with three profiles.
- [x] `account_selection_required` joins `OidcErrorCode`, `OidcAuthorizeResult` and `AUTHORIZE_RESULTS`. `pulse`, `zap` and `cire` join `RESERVED_OIDC_CLIENT_IDS`.
- [x] Move the existing tests to the new names; the table under §Tests that change says which outcomes differ. Run; commit.

- [x] **Revoke and list.** Failing tests first, with the ones above: two profiles hold one app, and revoking one leaves the other's row, its unspent code and its exchange; the revoked one's unspent code is gone; another account's profile id answers 404 and changes nothing; a missing `profileId` is refused and changes nothing; a second revoke answers 404; the list holds one entry per profile, leaves out an enrolment-only app with no client, and shows a NULL scope as `""`.
- [x] **The old table decides nothing**, one failing test: a live old consent with no `profile_apps` row counts as nothing on; an old consent revoked after `enabled_at` leaves the app on; turning an app on and off leaves `oauth_consents` as it was.

```ts
disableApp(accountId: string, clientId: string, profileId: string): Effect<{ revoked: boolean }, DatabaseError, Db>
listProfileApps(accountId: string): Effect<OidcConnectionSummary[], DatabaseError, Db>
```

- [x] `disableApp` runs one named batch: set `disabled_at` where the row is this profile's, is keyed by `clientId` or by the `app` of the client row (a disabled one included), is on, and the profile belongs to the account; delete the codes of (account, profile, client), in the same batch and only for a profile of the account.
- [x] `DELETE /oidc/connections/:clientId` takes `profileId` as a required query string of at most 64 characters. Rate limit, live-session gate and answers stay. `osn/api/src/services/auth/index.ts` exports the new names.
- [x] `listProfileApps` reads rows with `disabled_at` NULL through `users`, left joins `oauth_clients` on `client.app = profile_apps.app OR (client.app IS NULL AND client.client_id = profile_apps.app)`, drops `pulse`, `zap` and `cire` rows with no client, and orders by `enabled_at`, then `id`.
- [x] Regenerate the OpenAPI file.

## Task 3: who Cire is told about

**Files** — `osn/api/src/services/cire-organiser-revoke.ts`, `osn/api/src/services/profile.ts`, `osn/api/src/routes/deletion-replay.ts`, `osn/api/src/routes/auth/oidc.ts`, `osn/api/src/routes/auth/context.ts`; `osn/api/tests/services/cire-organiser-revoke.test.ts`, `osn/api/tests/routes/{cire-organiser-revoke,deletion-replay}.test.ts`, `osn/api/tests/services/profile.test.ts`, `osn/api/tests/d1/profile-delete.test.ts`.

Built with Task 2 and committed with it: the revoke route's Cire tests need both.

"Has used Cire" means: any profile of the account has a `profile_apps` row, on or off, with `app` in (`cire`, the configured client id). The migration gives the main profile such a row, on or off, for every account that held a consent for Cire.

| Trigger | Cire is asked about |
|---|---|
| sign out everywhere, email change, disowned recovery, account deletion | every live profile, with the account id, when the account has used Cire |
| Cire revoked | every live profile, with the account id, as today: only the main one can have it on |
| one profile deleted | that profile, `links` `"delete"` or `"keep"` as today, and no other |

- [x] Write the failing tests, one per row; one with Cire's rows keyed by the client id; one for an account whose only row for Cire is off, which is still told; and for `deleteProfile`, a profile that alone held Cire sends one request, for itself. Commit.
- [x] Remove what phase 1 added to tell Cire of the others, as the outline says: `ProfileDeleteWritten` keeps `outcome` alone, `deleteProfile` drops its read of the consents before the write and the `returning` on their delete, and `revokeCireSessionsOfProfile` sends one request and takes no account id. The delete of the old rows that name the profile stays, under its existing guards. The cascade takes the profile's `profile_apps` rows. Correct the TSDoc of both files. Set `REPLAY_STEP_COST.profile_deleted` (`osn/api/src/services/deletion-replay.ts`), and the sentence above it, to the statements it now runs: 13 by the attack's count, one read fewer than today's 14. `deletion-replay.test.ts` checks an upper bound alone, so add a case that counts the statements and expects the constant to equal them.
- [x] Run; commit.

- [x] **Cire's side of the rule**, a commit of its own, failing tests first. Files: `osn/api/src/routes/graph-internal.ts`, `cire/api/src/services/osn-bridge.ts`, `cire/vendor/src/components/OrgPicker.tsx`, `cire/host/src/components/RemoveCireData.tsx`, and the tests of each.
  - `GET /graph/internal/profile-by-handle` answers `isMain` to cire-api beside what it answers now, and `connection-search` and `profile-search` give cire-api main profiles alone. `createArcHandleResolver`, its one caller, answers `profile_not_found` when `isMain` is `false`, so the add ends as it does for a handle nobody holds: 404, the same body, no seat. An answer with no `isMain` is taken as today, for the minutes when cire-api is newer than osn-api. Tests: the route for a main and another profile; the resolver for `true`, `false` and absent; the add route for another profile's handle, compared with the answer for an unknown one.
  - The picker's empty state says "Vendors publish through an OSN organisation, and your main profile, the one Cire uses, isn't in one. Switch to it in Musubi and create one, then come back here to publish your listing.", and its button opens Musubi's `/organisations`.
  - The hint in `KeepLinks` no longer says to sign in with the other profile, which nobody can do: "Another of your Musubi profiles owns this wedding, and Cire opens with your main profile alone. To download it or add another owner, write to us at <the support address> before you remove your data, and we'll move it to your main profile." A wedding list that failed to load is not taken for another profile's seat: the screen says so and offers the read again.

**Check, Tasks 2 and 3** — `bun run --cwd cire/api test`, `bun run --cwd cire/vendor test:run`, `bun run --cwd cire/host test:run`, `bun run --cwd osn/api test:run`, `bun run --cwd shared/observability test:run`, `bun run test:d1`, `bun run typecheck`: all pass.

## Task 4: the client and Musubi

**Files** — `osn/client/src/connections.ts`, `osn/client/tests/client-errors.test.ts`, `musubi/social/src/components/ConnectedAppsSection.tsx`, its tests, the three E2E flows under §End to end.

**Produces** — `ConnectionsClient.revoke(input: { clientId: string; profileId: string }): Promise<{ success: true }>`.

- [x] Failing tests: the request carries `profileId`; Revoke sends the row's own profile; only that row shows "Revoking…"; an app listed once shows no handle, and one listed twice shows each row's `@handle`. Commit.
- [x] The `AuthContext` mocks of `ConnectedAppsSection.dom.test.tsx` and `ConnectedAppsRows.browser.test.tsx` gain `profiles`, and the first file's connection gains `profileId` and `grantedAt`. While `profiles()` is loading a repeated app draws its rows with the handle's line empty.
- [x] `ConnectedAppsSection` keys its busy state and its lookup by client and profile. The handle comes from the profiles the page's session already holds, on a `text-meta` line of its own under the app's name, never cut. A handle not found once they loaded reads "Another of your profiles". Each Revoke is named by its app and, where the app has two rows, its profile (`musubi/social/DESIGN.md` §Links).
- [x] Update the E2E flows; run; commit.

**Check** — `bun run --cwd osn/client test:run`, `bun run --cwd musubi/social test:run`, `bun run --cwd musubi/social test:browser`, `bun run typecheck`, and `bun run test:e2e` once, with port 4000 free.

## Task 5: erasure, export and the pages

**Files** — `osn/api/src/services/account-export.ts`, its test, `osn/api/tests/d1/account-hard-delete.test.ts`, the wiki pages listed above, the changeset.

- [x] A D1 test that the hard delete of an account whose two profiles hold rows leaves none. It passes as soon as it is written, by Task 1's cascade; see it fail once with the cascade taken out of the schema and the migration. A failing test: the export holds one `profile_apps` record per row, off rows included, with `profileId`, `app`, `clientName`, `scope`, `enabledAt`, `disabledAt`, and `oidc_consents` holds the one consent no row replaces and leaves out the one a row does. `EXPORT_SECTIONS` gains `profile_apps`. Commit.
- [x] The hard delete's batch does not change: the cascade does it, and the sweep's statement count stands.
- [x] Update the later outlines:
  - phase 3 takes the chooser for `prompt=consent` and for a third-party app with nothing on, and loses the line that has Cire's sign-in offer another profile;
  - phase 4 keeps Cire's guest links unique on household and account, and loses the re-keying (its Scope line on the unique key) and the proof that two profiles each link a seat; "Remove my Cire data" takes the main profile's data, which is all an account has there;
  - phase 5 invites the handle of a profile that is not the main one, the host sees the same "invite sent" as for any profile without Cire and the person accepts as their main profile. The accept screen says before the press that the host will see that profile's handle, since the seat then shows it; until the accept nothing tells the host there is one. The invite is held by account, or it could not be accepted. The outline loses "the portal says which profile the invite is for" and the proof of an invite opened as another profile. The add uses the lookup's `isMain`, and the "no such handle" answer Task 3 gave goes;
  - phase 6 settles `profile_apps` from `app_enrollments` and has join and leave write it, as §The old table says;
  - phase 8 turns off each row whose old consent has `revoked_at >= enabled_at`, and removes the export's `oidc_consents` and the two deletes of `oauth_consents` with the table.
- [x] Update the wiki with the `write-wiki` skill, `production-deploy.md` §4 on rolling back past this release and the line on `oidc_consents` in `dsar.md` and `retention.md` among it. In the data map the new record is personal data with today's bases: consent for a third-party app, contract for our own.
- [x] Run; commit.

**Check** — `bun run --cwd osn/api test:run`; `bun run test:d1`; `bun run typecheck`.

## Tests that change

Every file of osn-api's tests that inserts into `oauth_consents` to stand for a sign-in moves to `profile_apps`: `routes/oidc.test.ts`, `routes/live-session-gate.test.ts`, `routes/oidc-manage-data-link.test.ts`, `routes/account-erasure.test.ts`, `routes/cire-organiser-revoke.test.ts` (its hold matches the new query), `routes/deletion-replay.test.ts`, and the service and D1 tests named above. No osn-api test reads or writes `oauth_consents` after this phase, but for the export, the two deletes and the "decides nothing" case. That takes in the refusals that assert the table is empty, which could no longer fail: `routes/oidc.test.ts` (a decline mints nothing, and the five cases of an account pending deletion) and `oidc-linked-profile-gone.test.ts`. Each asserts on `profile_apps` instead. It also takes in the raw `UPDATE oauth_consents` that stands for a revoke in `routes/cire-organiser-revoke.test.ts`. `git grep -n 'oauthConsents\|oauth_consents' -- osn/api/tests` is the check. Cases whose outcome changes:

| Test today | After |
|---|---|
| `oidc-linked-profile-gone.test.ts`, "a first-party app gets a code for the main profile" (three profiles) | two are left with nothing on, so it expects `select_account`. Its D1 twin has two profiles: it keeps its outcome, and moves from `recordConsent` and `oauth_consents` to `enableApp` and `profile_apps` |
| the same file, the two cases of a profile deleted while an app not linked to it signs in, which hold an insert that no longer happens with several profiles | an account of two whose main profile has the app on: one case holds the code's insert, the other asks for a wider scope and holds `enableApp`'s write. The main profile is deleted meanwhile, so the write fails its foreign key, the account is read again, and the one left gets the code |
| `oidc.test.ts`, "names the profile a stored consent links" | kept, on the one enabled profile |
| `oidc.test.ts`, "the token exchange refuses a code whose consent was revoked mid-flight" | kept, its raw SQL on `profile_apps` |
| `deletion-replay.test.ts`, "revokes the whole account at cire for each other profile when cire's consent named the deleted one", and the services file's cases of the same behaviour | the behaviour goes, by the outline: each becomes "a deleted profile that alone held Cire sends one request, for itself" |
| `deletion-replay.test.ts`, "tells cire to delete the links of each of two profiles, though the first took cire's consent with it" | expects one request for each deleted profile and no account-wide one |
| `profile.test.ts` and `profile-delete.test.ts`, the cases that report the consents the write deleted, with rows arriving between the read and the batch | assert that the rows are gone and that `onWritten` gets the outcome; the ones that tell apart only which client ids were reported go, listed by name in the pull request |

No other case is deleted.

## End to end

- `musubi-passkey.flow.ts`: `page.route(pulseConnection, …)` matches one exact URL and the revoke now carries `?profileId=`, so the hold matches by path. Its one revoke stays asserted. The account has two profiles by then and nothing on, so the `/authorize` call for Pulse now ends on the chooser: the flow opens that call in a second page of the same browser context, by `flow.newPage(context)` so that it runs on the suite's clock, with the redirect URI answered by `page.route` so that Pulse never sees its made-up `state`, confirms the account, picks the main profile and allows, reads the code from the redirect, and closes the page. The first page stays on Settings, so its limit on `/profiles/list` reads holds. The silent first link it showed stays proved by `oidc.test.ts`, "returns a code straight away for a first-party client".
- `musubi-step-up-email.flow.ts` (`signInToCireInDb`) seeds a `profile_apps` row in place of the consent, with `ON CONFLICT (profile_id, app) DO UPDATE SET disabled_at = NULL`, since other flows sign the same person in, so the email change reaches Cire by the new record alone. `musubi-account-deletion.flow.ts` (`recordCireSignInInDb`) seeds both, and `appRecords()` counts both tables, since the hard delete clears both.
- The two-profile sign-in flow belongs to phase 3, which ships the chooser (spec §Testing). The artifacts are the flows' traces and `results.json`.

## The attack

Three passes on 2026-12-23. The first two ended in 12 findings each and some smaller ones, the third in 11 on the reworked part. Every one was fixed. The owner then chose the outline over the design those passes had reached, so §The old table, and what used it in Tasks 2, 3 and 5, was rewritten. A fourth pass, on that, ended in 15 findings, 7 medium and 8 low: 14 are fixed above. One is rejected: an off row for Cire written when a replay deletes a main profile, for the reason in the first premise. The owner's rule that Cire is for the main profile alone came after it, and a fifth pass on the rule and the fixes ended in 8, 3 medium and 5 low, all fixed above.

## Observability

No new counter. `metricOidcAuthorize` gains the `account_selection_required` value, and `metricOidcConsentGranted` counts a decision that turned an app on. `disableApp` gets `Effect.withSpan("auth.oidc.connection.revoke")`. No profile id, account id or client id goes in a log or an attribute.

## At the deploy

A code the previous Worker issued for a sign-in that has no `profile_apps` row is refused when it is spent after the deploy. Codes live 60 seconds and signing in again cures it. A sign-in page that listed several profiles for Cire before the deploy, and then allows one that is not the main one, ends on "used or expired"; starting again cures that too.
