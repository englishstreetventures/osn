---
title: Cire
description: Wedding-invite stack (guest site, organiser portal, API, DB)
tags: [app, weddings]
status: active
packages:
  - "@cire/invites"
  - "@cire/host"
  - "@cire/vendor"
  - "@cire/api"
  - "@cire/db"
  - "@cire/theme"
  - "@cire/landing"
related:
  - "[[cire-auth]]"
  - "[[cire-landing]]"
  - "[[cire-platform-plan]]"
  - "[[cire-invite-builder]]"
  - "[[cire-organiser]]"
  - "[[identity-model]]"
  - "[[passkey-primary]]"
  - "[[turnstile]]"
  - "[[realtime]]"
  - "[[data-map]]"
  - "[[dpia/cire-guest-data]]"
  - "[[cire-rsvp-changes]]"
  - "[[cire-guest-comms]]"
  - "[[account-deletion]]"
  - "[[cire-rsvp-questions]]"
  - "[[support]]"
last-reviewed: 2027-01-01
---

# Cire

Cire is a digital wedding invite: an animated guest-facing site plus an organiser portal that manages the guest list by spreadsheet import. It began as a standalone repo (`cire.git`) and moved into the OSN monorepo as a sibling workspace (`cire/*`, first in the root `workspaces` array). The data model is already multi-tenant (a `weddings` root table), so the build can grow into a platform later without a schema rewrite.

## Packages

| Package | Dir | Dev host | Purpose |
|---|---|---|---|
| `@cire/invites` | `cire/invites` | `invite.cire.localhost` | Guest-facing Astro + SolidJS site (claim code → events → RSVP) |
| `@cire/host` | `cire/host` | `host.cire.localhost` | Organiser portal (Astro + SolidJS) — guest/event tables, spreadsheet import, OSN sign-in by OIDC redirect |
| `@cire/vendor` | `cire/vendor` | `vendor.cire.localhost` | Vendor portal (Astro + SolidJS) — listing claim, enquiry inbox, quotes |
| `@cire/api` | `cire/api` | `api.cire.localhost` | Elysia on Cloudflare Workers + Effect services + Drizzle on D1 |
| `@cire/db` | `cire/db` | — | Drizzle schema + D1 SQL migrations |
| `@cire/theme` | `cire/theme` | — | Zero-dependency theming validators (CSS-colour allow-list) |
| `@cire/landing` | `cire/landing` | `cire.localhost` | Static marketing site for the apex `cireweddings.com` — see [[cire-landing]] |

Dev hosts are the portless names, branch-prefixed in a linked worktree — see [[devloop-urls]].

Note: cire-api ships an Elysia app compiled at build time, since Elysia compiles routes with `new Function` at runtime and Cloudflare Workers forbids it ([[backend-patterns#Elysia AOT build on Workers]]). Organiser auth is cire's own `osnAuth()` resolve (`cire/api/src/middleware/osn-auth.ts`): the organiser session cookie first, then an OSN access token verified by `@shared/osn-auth-client`'s `extractClaims` (see [[cire-auth]]).

## Auth model (summary)

Two separate systems by design — full contract in [[cire-auth]]:

- **Guests** never become OSN account holders. A guest exchanges a family claim code (`families.public_id`, e.g. `SHARMA-IVY-QM42`) at `POST /api/claim` for a 256-bit session token (SHA-256-hashed at rest), carried in a 30-day HttpOnly `cire_session` cookie. `sessionAuth()` protects `/api/rsvp`.
- **Organisers** sign in with their OSN account through the **OIDC redirect** (since 2026-07-27): the portal navigates to cire-api's `/api/auth/oidc/start`, the passkey ceremony runs on `musubi.social`, with no consent screen, and cire-api exchanges the code server-side and sets its own `cire_org_session` cookie. Registering a new OSN account happens on musubi too — the portal carries neither `@osn/client` nor `@osn/auth-ui`. A person signs in as their main profile ([[oidc-provider]]). **Any logged-in OSN user is a full organiser** (the old bootstrap-owner 503 gate is gone — #156, see below). `osnAuth()` reads that cookie, falling back to an `aud: "osn-access"` bearer token for non-browser callers. Per-wedding authorisation reads the caller's seat in the `wedding_hosts` table: `weddingOwner()` (any owner, destructive/management routes) and `weddingMember()` (owner **or** co-host, dashboard reads), among the gates listed in [[cire-auth]].
- **Multiple weddings + co-hosts** — an organiser lists / selects / creates weddings (`GET`/`POST /api/organiser/weddings`, #147); every wedding-scoped route carries an explicit `:weddingId` (the import routes were rescoped from global, and now live under `/api/organiser/weddings/:weddingId/changes/*` — see [[cire-guest-event-editor]] §7). An owner adds co-hosts **by OSN handle** (#148): `cire/api` resolves the handle via an ARC-gated osn-api `GET /graph/internal/profile-by-handle` call (a handle of a profile that is not its account's main one answers as one nobody holds, since a person signs in to Cire as their main profile), asks `GET /graph/internal/either-blocked` that neither the person nor the adding owner has blocked the other, and writes a `wedding_hosts` row; editors and viewers get the read dashboard via `weddingMember()`, a helper only the run sheet, and none of them anything destructive.
- **OSN account deletion** reaches cire over ARC: osn-api's preview and erasure calls (`/internal/account-deletion-preview`, `/internal/account-deleted`, audience `cire-api`; [[cire-auth#osn-api's ARC calls (account deletion)]]). An account that is the only owner of a live wedding cannot be deleted until the person adds another owner, deletes the wedding, or answers `delete`; at the erasure its seats go, a wedding left with no owner is deleted in the same batch, and everything that names the person is cleared ([[dsar#Cire (wedding-invite) data]]). The whole flow, and the contract every app implements: [[account-deletion]].
- **Taking a wedding away.** An owner downloads the whole wedding as one ZIP from the portal's `#/w/<weddingId>/settings/export` page (`POST /api/organiser/weddings/:weddingId/archive`): every CSV the portal offers, the rest of the wedding's rows, and the pictures and uploaded spreadsheets it holds in R2, at any plan tier ([[cire-development#CSV exports]]). osn-api's account export carries the person's seats as its `cire.weddings` section, from the third ARC call, `/internal/account-export`, and points an owner at that page ([[dsar#Art. 15 — Right of access]]).
- **Optional guest account linking** — an invitee may attach their seat to an OSN/Pulse account. `PulseAccountLink` renders in the claim and welcome panel after a claim ([[cire-invite-designs]]); signing in is the same OIDC redirect the organiser uses, so the invite origin never runs a ceremony. `POST /api/account/link` is the one dual-credential route (guest `cire_session` cookie binds the household, the cire OSN session cookie names the account); it resolves the profile to an account id over ARC and writes `guest_account_links`. Full contract + the 401/dual-credential nuances in [[cire-auth]].

## Guest + organiser features (shipped by 2026-07-22)

- **Per-section invite theming (#152)** — organisers theme each invite section with a bounded set of fonts + colours (migration `0014`). The allowlist is CSS-injection-safe: only known font keys and validated colour values reach the rendered styles, so a malicious value can't break out into arbitrary CSS. The colour validator's single source of truth is the zero-dependency `@cire/theme` package (`isSafeCssColor`) — `cire/api` validates at write time and `cire/invites` re-checks at render time from the same definition. A shared **scoped token bridge** (`sectionTokenBridge`, 2026-07-09) re-points the guest site's Tailwind tokens at the validated `--invite-*` vars per section, so the theme reaches every descendant (event-card buttons, hover states, the RSVP/details modals). This fixed the reported "details theme only changed the header" bug. Migration `0028` made the last hardcoded guest-facing copy editable (events-section eyebrow/heading + the post-claim welcome greeting), and the guest tab `<title>` follows the couple's hero title. A shared invite link unfurls as a card with that title and the couple's hero photo, or a fixed wax-seal image when there is none. Full contract in [[cire-invite-builder]].
- **Google Maps Embed preview (#146)** — venue/location previews use the Maps Embed API, key-optional with a CSS-card fallback when no key is set (same graceful-degradation pattern as Turnstile and the optional email).
- **Turnstile bot protection (#154)** — the guest claim is gated by Cloudflare Turnstile, key-optional and fail-closed; **inert until a widget is created**. RSVP carries no challenge, since the claim already gates it. See [[turnstile]].
- **Organiser Security / Devices section (#155)** — the portal's `SecurityPanel` ("Your devices & passkeys") links to Musubi instead of mounting `@osn/auth-ui`'s `PasskeysView`. Passkeys are bound to `musubi.social`, so `host.cireweddings.com` cannot run the ceremony, and under the OIDC redirect the portal holds no OSN token to manage them with. "Manage on Musubi" opens Musubi's Settings → Security (`/settings#security`) in a new tab, and says that signing out of Cire leaves the Musubi account signed in. See [[passkey-primary]], [[sessions]].
- **Remove my Cire data** — the portal's account menu opens a screen (`#/remove-data`, `RemoveCireData`) where a host removes their Cire data and keeps their Musubi account: it lists each wedding they hold a seat on and what removal does to it, offers each wedding they alone own its download and a way to add another owner, sends them to Money gifts to hand over any wedding's payout account they hold, takes an answer for each, sends them to Musubi to confirm it's them, and removes everything at once ([[cire-auth#A host removes their Cire data]], [[dsar#Cire (wedding-invite) data]]). Above that, when the account is linked to guest seats, a guest part lists those weddings by name and, after the same confirmation, removes the links and the "signed in" mark on the replies their seats sent, and nothing else ([[cire-auth#A guest removes their Cire data]]). A wedding's download page (`#/w/<id>/settings/export`) also offers an owner the way to add another owner; Musubi's account deletion links each wedding the person alone owns there.

### Help

Hosts and vendors ask for help inside their portals, on dev. "Help with this page" stands at the foot of each page of a wedding and of the vendor portal, "Help" is in the account menu, and `#/help` lists the person's own requests and our answers. A co-host sees none of them. The portals show nothing of it while cire-api says support is off, as it does in production. What each portal draws, the routes and the Worker behind them are in [[support#What people see]].

## Data model

- `weddings` is the root table; `families`, `events`, and `imports` carry a `wedding_id` NOT NULL FK (cascade). Multiple weddings per organiser are live (#147) — there is no longer a single seeded wedding.
- `wedding_hosts(wedding_id, osn_profile_id, role, …)` (#148) holds every organiser's **seat**, unique per `(wedding_id, osn_profile_id)`. A wedding's owners are its seats with role `owner` — it can have several, all equal, counted towards the 50-seat cap, and always at least one: the seat routes refuse to remove or demote the last owner, and an OSN account's erasure deletes a wedding its removal leaves with no owner, in the same batch (migration `0076` moved ownership here from the dropped `weddings.owner_osn_profile_id`). The profile id is an opaque `usr_*` string — **no cross-DB FK** (cire's D1 and OSN's DB are separate databases). See [[cire-auth#Equal owners]].
- `weddings.deleted_at` + `deleted_by_osn_profile_id` (migration `0077`) make a wedding **soft-deleted**: an owner's delete sets them, or an account erasure (naming the profile whose owner seat went, until the erasure's last call clears it), and from that moment the wedding is hidden from every guest, vendor and co-host path. Any owner can restore it for 7 days; then the daily purge hard-deletes the row (at once, for a deleted wedding with no owner left to restore it) and, by FK cascade, every child, and reaps the R2 objects those rows name. See [[cire-auth#Soft-deleted weddings]].
- A **plus-one** is an ordinary `guests` row whose `plus_one_of_guest_id` names the guest who brought them; `guests.plus_one_allowed` is the organiser's permission (migration 0066). The household names them on the invite; the change pipeline never matches one. See [[cire-plus-ones]].
- `rsvp_questions` and `rsvp_question_options` hold what a couple asks guests with the RSVP, per event, a meal choice among them; `rsvp_answers` holds a guest's answers and `rsvp_household_answers` a household's (migration `20261215031733_rsvp_questions`). The couple reads an answer only while its reply attends and holds consent that covers answers, and a no deletes the guest's answers and dietary needs there. See [[cire-rsvp-questions]]. Two triggers a column hold `rsvps.status` and `rsvps.consent_source` to their values (migration `20261215092243_rsvp_value_sets`).
- `rsvp_changes` logs each household RSVP change (ids, kind, time; `seq` AUTOINCREMENT cursor; cascades with the household and wedding, purged at 90 days) and each organiser save that sets a status and gives no dietary answer, naming the organiser (migration 0084; read by nothing that tells organisers about changes), and `host_rsvp_notices` keeps each organiser's read marker and digest switch per wedding (migration 0068). See [[cire-rsvp-changes]].
- `guest_account_links` records the optional per-invitee OSN link: `guest_id`/`family_id`/`wedding_id` (cascade FKs) + opaque `osn_account_id` / `osn_profile_id` (no cross-DB FK). See [[cire-auth]].
- **No bootstrap owner / no boot gate (#156).** Earlier builds seeded a demo wedding `wed_bootstrap` and gated the whole Worker on a `BOOTSTRAP_OWNER_PROFILE_ID` env var (`ensureBootstrapOwner` threw → 503 in any deployed tier until a real `usr_*` owner was set). That entire mechanism is **removed**: migration `0015_drop_bootstrap_wedding.sql` deletes the demo wedding, the env var + `ensureBootstrapOwner` + `resolveBootstrapOwnerProfileId` are gone, and a freshly signed-in account gets `GET /api/organiser/weddings → 200 {weddings: []}` and creates its first wedding. (Migration `0006_multi_tenant.sql` still uses the `__keep_*` snapshot/restore pattern for the multi-tenant scaffold — DROP TABLE under enforced FKs fires ON DELETE CASCADE into children on D1, verified by testing.)

## Local dev

```bash
bun run dev:cire   # @cire/api + @cire/invites + @cire/host + @cire/vendor + @osn/api + the local billing, Musubi AI and Musubi support Workers
```

`@osn/api` is included because organiser sign-in redirects to the OSN issuer. Every
surface answers on its portless host rather than a port, and the `dev-env` launcher
derives each app's view of its siblings from its own hostname — so a worktree's portal
always talks to that worktree's API. See [[devloop-urls]]. The billing Worker runs
against a local Stripe and moves no money ([[billing-worker#Running it locally]]).

Local sign-in also needs an `oauth_clients` row, its `app` set to `cire`,
in the local OSN D1 and
`CIRE_OIDC_CLIENT_SECRET` in `cire/api/.env` (in `.dev.vars` under `wrangler dev`).
Without the secret, sign-in goes back to `/login` with
`?auth_error=sign_in_unavailable`, and the read of one reply to record answers 503
([[cire-rsvp-questions#The read]]); the rest of cire works as normal.

### Resetting / seeding the local DB

```bash
bun run db:reset                          # root: resets every app DB (osn/pulse/zap/cire)
bun run --cwd cire/db db:reset            # cire only: wipe local D1 → db:push → seed
bun run --cwd cire/db db:seed             # seed only (runs scripts/cire-db-seed.sh)
```

Two databases hold the sample wedding, each owned by the fixed dev id
`usr_dev_bootstrap_owner` until `CIRE_DEV_OWNER_PROFILE_ID` names your profile:

```bash
CIRE_DEV_OWNER_PROFILE_ID=usr_<your-osn-profile-id>
```

| Database | Seeded by | Reads the variable from |
|---|---|---|
| The dev server's own, which `bun run dev:cire` serves | `cire/api/src/local.ts`, as it starts | `cire/api/.env` |
| The local miniflare D1, which the dev server never reads | `scripts/cire-db-seed.sh` | `cire/db/.env` |

So to see the sample wedding under your signed-in dev account, set it in
`cire/api/.env`. The dev server keeps its database **in memory**, and hands over the
owner seat through `repointDevOwnerSeat` in
[`cire/api/src/db/setup.ts`](../../cire/api/src/db/setup.ts).
Set `CIRE_LOCAL_DB_PATH` to a file path and it keeps that DB in the file instead
of in memory, so another process can read what it writes; the E2E suite does
this ([[testing-patterns#The end-to-end suite]]). A file that already holds the
sample wedding keeps its rows and is not seeded again, so delete it to pick up a
changed seed or schema.

Both the script and `repointDevOwnerSeat` first delete any other seat the profile holds
on the sample wedding, because a profile holds one seat per wedding. They are two copies
of one rule — SQL in a shell string in
[`scripts/cire-db-seed.sh`](../../scripts/cire-db-seed.sh), Drizzle in
`setup.ts` — so a change to one belongs in the other. The Drizzle copy also applies it
to the two minted weddings below, which the D1 seed does not have. Both paths are
dev-only: neither runs in the deployed Worker (entry `src/entry.ts`, which
re-exports the handler in `src/index.ts` and the realtime hub class).

The seed's claim codes are fixed, so tests can name them. To sign in as a guest with
codes from the real generator, set `CIRE_LOCAL_MINTED_CODES=1` in `cire/api/.env`. The
dev server then adds two weddings, one with `simple` codes and one with `secure`
(`applyLocalMintedCodes` in `setup.ts`), and logs one line per household as it starts:

```text
dev: claim code NGUYEN-MERLIN-08S6H7 for The Nguyen Family at https://invite.cire.localhost/minted-simple-codes
```

Open the page on the line and type its code there: a code opens its own wedding, and
only that wedding's page keeps the guest signed in after a reload. The address is the
first entry of `WEB_ORIGIN`, which `dev-env` sets for each worktree ([[devloop-urls]]).
Each start mints new codes; with `CIRE_LOCAL_DB_PATH` set, a restart keeps the ones in
the file.

`cire/db` drizzle.config points `db:studio` at the local D1 sqlite (override via
`CIRE_DATABASE_URL`; the hashed file name follows the local database id in
`cire/api/wrangler.toml`, `local:cire-db`).

## Deployment — live on `cireweddings.com`

The cire stack is **deployed in production** on `cireweddings.com` (Cloudflare
Free tier throughout — see [[free-tier-limits]]). Domains (#149):

| Host | Surface |
|---|---|
| `cireweddings.com` (apex) | marketing site (`cire/landing`, the `cire-landing` Worker) |
| `invite.cireweddings.com` | guest site (`cire/invites`, the `cire-invites` SSR Worker) |
| `host.cireweddings.com` | organiser portal (`cire/host`, the `cire-host` Worker) |
| `vendor.cireweddings.com` | vendor portal (`cire/vendor`, the `cire-vendor` Worker) |
| `api.cireweddings.com` | `cire-api` Worker |
| `id.musubi.social` | `osn-api` Worker — the OSN issuer, on a **zone of its own** since 2026-07-27 (was `id.cireweddings.com`) |
| `musubi.social` (apex) | `@musubi/social` — the identity app and the OIDC consent screen |

**Passkey RP ID is `musubi.social`, not `cireweddings.com`.** The identity move
([[musubi-identity-migration]]) took the RP ID with it, and a WebAuthn ceremony
is only legal on an origin same-site with the RP ID — so no cireweddings.com
host can run one any more. **That is why cire signs in over the OIDC redirect**
(shipped 2026-07-27): cire is a registered client, the ceremony runs on
`musubi.social/authorize`, and cire-api exchanges the code server-side. No
cireweddings.com origin runs a WebAuthn ceremony. Production deploys run via the **GitHub Actions
workflow** `.github/workflows/production-release.yml`: gated on a build/test job and the
`production` Environment's approvals, it applies the remote cire D1 migrations and deploys
the **cire-api Worker** and the **cire-invites guest Worker**, and through the cire stack
the **organiser portal, vendor portal and marketing site Workers**
([[production-deploy]] §5.3) in each daily or hand-run release; the dev tier deploys from `deploy.yml` on
every merge. The Cloudflare API tokens sit on the `production`
and `dev` GitHub Environments. Prod wrangler config redeclares the D1, R2, rate-limit and Durable Object bindings under
`[env.production]` (named envs don't inherit top-level bindings); cire-api no
longer needs a bootstrap owner (#156). The full secret/var checklist, the
one-time Turnstile widget step, and post-deploy smoke checks live in the
[[production-deploy]] runbook.

### Realtime push

cire-api binds the `@shared/realtime` hub as `REALTIME_HUB` on both tiers —
production in `[env.production]` of [wrangler.toml](../../cire/api/wrangler.toml),
dev in the cire stack ([`cire/infra/src/declaration.ts`](../../cire/infra/src/declaration.ts))
— and answers `GET /realtime/:topic`
before the Elysia app, for every seat that reads the run sheet — a helper's
included. On `cire:wedding:<id>` it publishes `members-changed` after a seat is
added, re-roled, removed or left, after a helper's run-sheet scope moves, and
after the wedding is deleted, and `tasks-changed` after every checklist write
that changed something and every schedule change, applied or reverted, that
touched an event. An open organiser tab re-reads its wedding list and its
co-host panel on the first, its checklist and Overview on the second, and its
run sheet — a helper's included — on both. A member who lost their seat is
revoked: their sockets close and their tab stops listening. See [[realtime]],
[[cire-auth]], [[cire-checklist-tasks]], [[cire-run-sheet]] and
[[cire-host-portal-layout]].
Seeds and data migrations change `wedding_hosts` and `tasks` with no signal.
Open tabs catch up on their next refetch.

### Turning realtime push off

Push is off when cire-api has no `REALTIME_HUB` binding: `/realtime/*` answers
503, publishes do nothing, and tabs fall back to their own refetch triggers.
Each deployed isolate then logs `REALTIME_HUB binding missing in a deployed
tier` once, as an error ([`src/index.ts`](../../cire/api/src/index.ts)), which
is expected while push is off. No var turns push off; the binding is the
switch.

Both tiers deploy cire-api through the cire Alchemy stack, from the same
module, `src/entry.ts`, which exports the `TopicHub` class. The class lives by
different rules on each.

| | dev | production |
|---|---|---|
| Uploads cire-api | `stack-cire-dev` in `.github/workflows/deploy.yml`; `deploy-cire-api-dev` only records the run | `stack-cire-production` in `.github/workflows/production-release.yml`; `record-cire-api` only records the run |
| Binds `REALTIME_HUB` | `cireDeclaration()` in [`cire/infra/src/declaration.ts`](../../cire/infra/src/declaration.ts) | `cireProductionApis()` in the same file; `[[env.production.durable_objects.bindings]]` in [wrangler.toml](../../cire/api/wrangler.toml) mirrors it |
| Deletes the class | the first deploy in which no binding names it | no release: the live read refuses every release while the Worker hosts a class no declared binding names ([[infrastructure-as-code#Production API Workers and storage]]) |

**How Alchemy treats the class.** Alchemy `2.0.0-beta.85` records each class
the Worker hosts, keyed by its binding's env key, in the Worker's
`alchemy:dos:` tags. Each deploy compares those tags with the bindings, and
gives a class that no binding names any more a `deleted` tombstone in the
upload's `exports` map. Alchemy does not refuse this, and needs no migration
written for it. It decides while uploading, so `alchemy plan` does not show the
tombstone. Cloudflare then:

- refuses the upload while `src/entry.ts` still exports the class
  (`tombstone_delete_class_still_in_code`): the cire stack's deploy step fails
  and nothing is deleted;
- deletes the namespace and every object in it once the export is gone. The
  hub stores nothing, so only open sockets are lost, but no rollback crosses
  the deletion.

The reverse also holds: while any binding names `TopicHub`, Alchemy keeps the
class, whatever the binding is called. Sources: `@alchemy.run/cloudflare`'s
`src/Workers/WorkerProvider.ts` (the Durable Object reconciliation
in the upload path, with `getDurableObjectTagMap`, `getDurableObjectBindings`
and `buildDurableObjectExports`) and `src/Workers/DurableObject.ts`
("removing a DO deletes it; that is the default"); Cloudflare's
[Durable Object exports](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)
page, its error table and "Rollbacks cannot cross a lifecycle change".
`assertStackRetained` does not cover Durable Object namespaces
([[infrastructure-as-code]]).

#### Push off, class kept

- **Production** deploys through the cire stack too, from
  `cireProductionApis()`. Dropping the `REALTIME_HUB` binding there would
  have the upload delete `TopicHub` with its storage, and the live read
  refuses every release while cire-api hosts a class no declared binding names
  ([[infrastructure-as-code#Production API Workers and storage]]). So no
  release turns push off on production by dropping the binding; a rename that
  keeps `className: "TopicHub"`, as on dev, keeps the class named. The
  `[[env.production.durable_objects.bindings]]` block in `wrangler.toml`
  mirrors the declaration, and `cire/infra/tests/parity.test.ts` (PA2) holds
  the two equal.

  *Unverified — a production release that renames the binding has not run.*
- **Dev.** Rename the binding's key in `declaration.ts` (to `REALTIME_HUB_OFF`,
  say) and keep `className: "TopicHub"`. A binding still names the class, so
  Alchemy keeps it and creates nothing, and cire-api finds no `REALTIME_HUB`.
  Renaming it back turns push back on. Tests to change: K2 (the new name in
  `DEV_ONLY`, `REALTIME_HUB` in `PRODUCTION_ONLY`, and its Durable Object loop)
  and K9 in `cire/infra/tests/reads.test.ts` (`REALTIME_HUB` in
  `UNSET_ON_DEV`). K10 holds.

[[free-tier-limits]], [[realtime]] and [[dev-environment]] (step 5 of
verifying the dev tier) say push is on; change them in the same pull request.

#### Removing push from both tiers

One change, which deletes the class on dev, and on production once the live
read allows it (below):

1. Remove the `TopicHub` export from `src/entry.ts`, both `REALTIME_HUB`
   entries from `declaration.ts` (`cireDeclaration()` and
   `cireProductionApis()`), and the read of `env.REALTIME_HUB` and its error
   log from `src/index.ts`.
2. Delete both `REALTIME_HUB` blocks from `wrangler.toml`, and add a
   `[[migrations]]` entry with a new tag and `deleted_classes = ["TopicHub"]`.
   Never edit `v1`.
3. Change the tests that pin the hub: K10 in `cire/infra/tests/bundle.test.ts`
   to an exact empty list (it is the only check that pins the classes the dev
   Worker hosts, whatever production binds), K2's `durable_objects` reads,
   `cire/api/tests/wrangler-config.test.ts`,
   `cire/api/tests/workerd/entry.test.ts`, and every test in
   `cire/api/tests/index.test.ts` that passes an `env.REALTIME_HUB` or checks
   its missing-binding log.
4. Change the pages that describe the hub: [[realtime]], [[free-tier-limits]],
   [[dev-environment]], [[infrastructure-as-code]], [[subprocessors]] and
   [[data-map]].

The merge deploys dev, where Alchemy's tombstone deletes the namespace. On
production the live read refuses every release while cire-api hosts `TopicHub`
and no declared binding names it, so the change holds every cire production
release until the guard is changed to let that one deletion through
([[infrastructure-as-code#Production API Workers and storage]]). Neither
deletion can be rolled back, so ship the removal in a release with no other
cire-api change. Turning push back on repeats the adoption steps in
[[realtime]].

*Unverified — that Cloudflare re-creates a class under a name it has deleted;
Alchemy declares it as a new SQLite class.*

#### What does not turn push off

- **Dropping the dev binding alone.** Cloudflare refuses the tombstone while
  `src/entry.ts` exports the class. The failed stack deploy records no dev
  deployment for any cire surface, so production releases hold back every
  cire surface that changed until a fix deploys.
- **Removing the export alone**, as reverting the change that added push
  (#1260) would; it leaves the dev binding. K10 fails first. Past it, Cloudflare
  refuses both tiers' uploads: dev's declares a live class the module does not
  export (`config_export_not_in_code`), and production still has a namespace
  for it.

## Cire-internal docs

Cire used to keep a second Obsidian vault at `cire/wiki/`. It was folded into this
one on 2026-08-21, so every cire page is now a wikilink away instead of a backticked
path that resolves nowhere:

- Architecture — [[cire-platform-plan]], [[cire-invite-builder]], [[cire-guest-event-editor]], [[cire-consent]], [[cire-host-portal-layout]], [[drag-and-drop]]
- Systems — [[cire-organiser]], [[cire-budget]], [[cire-checklist-tasks]], [[cire-run-sheet]], [[cire-entitlements]] (the Ivory, Gold and Crimson plan tiers), [[cire-upgrades]], [[cire-invite-designs]], [[cire-registry]], [[cire-seating]], [[cire-rsvp-deadline]], [[cire-rsvp-changes]], [[cire-rsvp-questions]], [[cire-rsvp-table]], [[cire-agent-tools]], [[cire-vendors]], [[feature-flags]]
- Observability — [[cire-workerd]] · Conventions — [[browser-tests]]

Cire's build conventions — the backend patterns, the two test tiers, and the
commands that differ from the platform defaults — are in [[cire-development]].
The root `AGENTS.md` is the one agent entry
point, and everything product-specific is a wiki page.

## Marketing site + platform roadmap

The apex `cireweddings.com` gets its own **marketing site**, `@cire/landing` — a
static Astro site that opens on a finished invitation, shows each step from the
guest's and the couple's side, publishes the three plans and their prices, and
carries a couple's names into the organiser portal (full design + deploy/migration
plan in [[cire-landing]]). The end state
is three concerns on three hosts: marketing (apex) · invites
(`invite.cireweddings.com`) · organiser (`host.cireweddings.com`).

Longer term, the plan is to grow the organiser portal into a full wedding
**management platform** on the scale of withjoy.com: guests + events promoted to
invite-independent sources of truth (the invite becomes one module), vendor
discovery with availability + location search, context-aware pricing estimates,
budget, checklist, seating, and guest comms. The multi-tenant `weddings` root
means this is a product build-out, not a migration. **A phased build plan now
exists**: architecture + schema sketches in
[[cire-platform-plan]], actionable items as open issues
(`gh issue list --repo englishstreetventures/osn --label product:cire`).

## Future integrations

- **Pulse event feed** — surface cire weddings in Pulse's event feed. Mechanism undecided: ARC-token pull from `cire/api` vs push-on-publish into `pulse/db` (an open decision issue in `englishstreetventures/osn`).
- **Roles for co-hosts** — co-host *membership* shipped (#148, `wedding_hosts` + `weddingMember()`); co-hosts currently get read-only dashboard access. A future role column (`owner`/`editor`/`viewer`) would let a co-host be granted write access short of full ownership.
- **Guest account-linking frontend** — backend shipped (see [[cire-auth]]); the guest-site "link my Pulse account" affordance is the remaining piece. Once invitees are linked, the Pulse event-feed integration above can surface their invitations.

## Vendor enquiries (S4)

Cire acts as **BFF / orchestrator** for the couple ↔ vendor enquiry flow. The pieces are:

- **`vendor_enquiries` table** (`cire/db/migrations/0001_initial.sql`) — links a wedding to a directory listing with a state machine (`open` / `quoted` / `closed`), a `quoted_minor` column mirrored to the couple's CRM on quote, and a transient `pending_body` that holds the first message while it waits for a chat.
- **c2b thread in Zap** — for a listing an organisation owns, cire-api opens a Zap c2b (`class: 'c2b'`) chat as the enquiry is sent, unless the vendor gate sends it by email, by outbound ARC calls with scope `chat:c2b` and audience `zap-api`. Every message (the enquiry, the couple's replies, the vendor's replies and quotes) goes to that chat through `@zap/api`'s internal routes, and cire-api reads it back for both portals. How it opens, who joins it and what each side is shown: [[cire-vendors#Enquiry conversations]].
- **Buffer and daily hand-off** — if nobody owns the listing when a couple opens an enquiry, the first-message text is held in `pending_body`, and the enquiry email goes to the listing's address, or to its `lead_forward_email` when it has none (nothing writes that column — englishstreetventures/osn#1622). A vendor's claim waits for an operator ([[cire-vendors#Operator review of claims]]). An enquiry to an owned listing is held the same way when Zap does not take it. The daily cron hands over held enquiries, at most 20 a run on production and 10 elsewhere, whose listing has an owner and was not emailed about that wedding in the last 24 hours, and whose sender still has a profile and a seat on the wedding other than a helper's (`flushBufferedEnquiry`): the Zap c2b thread is created, `pending_body` is forwarded as the first message, and the field is cleared.
- **Details the couple chooses** — an enquiry can carry an event's date and name, an area and a guest number, each only when the couple picks it; the vendor sees exactly those ([[cire-vendors#The details a couple sends]]).
- **Quote to budget** — a vendor quotes with `POST /api/vendor/enquiries/:id/quote`, whose body is `{ amountMinor, currency, seenMinor, note?, key? }`: `currency` is the code the amount was typed in, `seenMinor` the price its sender had seen or null ([[cire-vendors#Who writes in it]]), and either one missing or malformed is a 400. The amount goes up to 9,000,000,000,000 minor units and the note to 2,000 characters. Any member of the organisation that owns the listing may quote or reply; anyone else gets 404 `enquiry_not_found`. cire-api writes `vendor_enquiries.quoted_minor` and, in the same batch, `vendors.quoted_minor` in the couple's per-wedding CRM. Both UPDATEs match only while the wedding is live, the enquiry is not closed, the enquiry holds no price the sender had not seen and the wedding still uses that currency; once the currency has changed, the answer is 409 `{ error: "quote_currency_changed", currency }` with the wedding's own, and nothing is stored or posted. The vendor portal then takes the new currency, empties the amount and keeps the note. After a stored quote cire-api posts `Quote: <amount>` to the thread, printed in the wedding currency's own minor unit (`formatMinor` in [`lib/money.ts`](../../cire/api/src/lib/money.ts): `¥50,000` for 50,000 minor units, `KWD 1.500` for 1,500, in the runtime's default locale). The couple's `POST /enquiries/:id/add-to-budget` puts the vendor in the budget at that quote, once: a second add answers the line that is there ([[cire-budget#A line's vendor]]).
- **Daily limits** — a wedding opens at most 20 new enquiries in any 24 hours and one to a listing, and a listing gets at most one email about it in that time. What a person sends from a wedding they made and still have a seat on is held to 40, and to the same one enquiry and one email to a listing, across all such weddings. `vendor_enquiry_sends` holds the times ([[cire-vendors#How many enquiries a wedding may send]]).
- **Per-user spam limiter** — every couple-side write (`POST /enquiries`, a move to a conversation, a reply, a delete, add to budget) and both vendor-side writes (`POST /enquiries/:id/messages` to reply, `POST /enquiries/:id/quote`) run through a per-user rate limiter to prevent spam across enquiries.
- **Both inboxes are paged** — `GET /api/organiser/weddings/:weddingId/enquiries` and `GET /api/vendor/enquiries` answer `{ enquiries, nextCursor }` (each vendor row also carries the wedding's name, its `currency`, which the vendor portal reads and prints quotes in (a row without one shows no figure and takes no quote), `canReply`, true once the enquiry has a chat, and `willEmail`, true when the daily hand-off will email the vendor once it has opened that chat): at most 50 a page (`?limit=` asks for fewer), newest message first with the enquiry id breaking a tie within one second, and `?cursor=<nextCursor>` for the next page. A cursor the API did not write gets 400 `invalid_cursor`. Every page is read in index order and stops at its size: the couple's through `vendor_enquiries_wedding_last_msg_idx` (`wedding_id, last_message_at, id`), the vendor's one listing at a time through `vendor_enquiries_directory_last_msg_idx` (`directory_vendor_id, last_message_at, id`), each listing an arm of a `UNION ALL` with five arms to a statement, D1's compound-select ceiling ([[d1-limits]]). A vendor in up to five organisations is one statement, each arm finding its organisation's listing; above five, a lookup comes first and reads at most 100 listings. Both portals offer "Load more enquiries", and a failed next page clears the inbox in both. The vendor portal reads its loaded pages again on every return to the inbox, so it keeps the vendor's place and drops what the API leaves out. The sort key moves with every message, so an enquiry on a page not yet loaded that gains a message moves above the cursor: the vendor portal shows it on its next return to the inbox, and the organiser portal once the dashboard mounts again.
- **Not E2E encrypted** — the c2b thread is server-visible (not end-to-end encrypted). Both thread views and the couple's enquiry composer tell the reader that enquiries are not end-to-end encrypted.

Auth boundaries: couple routes are under `/api/organiser/weddings/:weddingId/enquiries` — reads are `weddingMember`-gated (viewer co-hosts can read), writes, `DELETE …/enquiries/:enquiryId` among them, are `weddingEditor`-gated (viewer co-hosts get 403 `read_only_role`), and every plan has them but `add-to-budget`, which requires the Crimson plan tier (402 `payment_required` below it, before the write limiter — see [[cire-entitlements]]). Every id-bearing handler re-scopes the loaded enquiry to the gated `weddingId` and returns 404 on a cross-tenant id. Vendor routes are under `/api/vendor/enquiries` — each handler resolves the listing's `owner_org_id`, asks osn-api whether the caller is a member of that org, and answers 404 when they are not or osn-api cannot say (no enumeration); the inbox lists only the listings of the caller's own orgs. Compliance rows: [[data-map]] (S4 section) + [[retention]] (S4 rows) + [[scope-matrix]] (DSA Art. 30 out-of-scope note). Deploy-time step: [[production-deploy]] §9.3 (registering cire's ARC key with Zap).

## Compliance

Guest data (family/guest names, RSVP status, **special-category dietary
free-text**, claim codes) lives in cire's own Cloudflare D1 + R2 and is
recorded in the OSN compliance programme:

- [[data-map]] — cire section (fields, lawful basis, recipients); dietary Art. 9(2)(a) consent captured (PR #123), covering both `rsvps.dietary` and the `rsvps.dietary_presets` vocabulary, and, under its own versions, the answers to the couple's questions; residual R2 retention + the age-gate note
- [[dpia/cire-guest-data]] — Art. 35 DPIA (dietary special-category, presets and free text alike; consent asked once per submission and never pre-ticked for a member with no record; gating consent mitigation RESOLVED PR #123, sign-off pending residual retention items)
- [[retention]] — cire rows: guest data swept a year after the final event, or three years after creation for a wedding the sweep cannot date or with no events (PR #132) + expired guest sessions swept daily (PR #127); R2 objects reaped with their rows and by the daily reconcilers, with the cached copies of images left as residuals
- [[subprocessors]] — Cloudflare D1/R2 (guest-PII volume) + Pinterest embed
- privacy notice — guest site publishes `/privacy` + `/terms`
- [[dsar]] — cross-DB reachability, the account export's cire section and the owner's whole-wedding download, and what an OSN account deletion does in cire
- [[access-control]] — cire D1/R2 operator access + the two cire credential classes
- [[soc2]] — `@cire/api` observability exception; redaction deny-list interim guard

## Related

- [[cire-landing]] — the marketing site for the apex + the domain migration / platform roadmap
- [[cire-auth]] — the two-auth-system contract (guest sessions + organiser OSN passkeys)
- [[identity-model]] — OSN accounts/profiles that organiser auth builds on
- [[passkey-primary]] — the passkey-only login model organisers use
- [[turnstile]] — bot protection on guest claim / RSVP + organiser register / login
- [[free-tier-limits]] — the Cloudflare Free-tier ceilings the deployed stack runs under
