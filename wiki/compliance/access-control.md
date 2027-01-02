---
title: Production Access Control Matrix (SOC 2 CC6)
tags: [compliance, soc2, access-control]
related:
  - "[[cire-run-sheet]]"
  - "[[index]]"
  - "[[soc2]]"
  - "[[arc-tokens]]"
  - "[[identity-model]]"
  - "[[oidc-provider]]"
  - "[[cire-auth]]"
  - "[[cire]]"
  - "[[cire-vendors]]"
  - "[[subprocessors]]"
  - "[[infrastructure-as-code]]"
  - "[[realtime]]"
  - "[[cire-billing]]"
  - "[[account-deletion]]"
  - "[[cire-vendor-billing]]"
  - "[[ai-worker]]"
  - "[[support]]"
last-reviewed: 2027-01-01
---

# Production Access Control Matrix (SOC 2 CC6)

SOC 2 CC6 demands a documented, reviewed, least-privilege access posture.
This is the matrix.

## End-user authentication (in-product)

Already strong; documented elsewhere.

| Surface | Mechanism | Page |
|---|---|---|
| Account login | Passkey-primary (WebAuthn `userVerification: "required"`) | [[passkey-primary]] |
| API access | ES256 access tokens, 5 min TTL, JWKS-verified. Carries `osn_sid`, a one-way per-profile binding to the session it was minted from, so a cookieless caller can still name its own session on the paths that revoke all the others. An access token outlives its session by up to 5 min; in that window it can mint no step-up token, access token, session, authenticator-app factor or relying-party client secret: step-up, a profile switch, a cross-device approval, authenticator-app enrolment and client registration each need a live, unrestricted, unexpired session of the account, and a switch's new token is bound to it. Passkey enrolment checks the caller's session through its own lookup, which admits a restricted session: a recovery's, or a sign-up's before its first passkey. A session of an account whose deletion is pending mints access tokens with `aud: "osn-pending-deletion"` instead, which every verifier pinning `osn-access` refuses, in osn-api and in Pulse, Zap and cire. Only `GET /account/deletion-status`, `GET /account/export` (with an `account_export` step-up), `POST /account/restore` (with an `account_restore` step-up), the `already_pending` answer of `DELETE /account`, `GET /totp/status`, and the step-up routes for those two purposes admit it, and each refuses it (401) once the account's deletion has been cancelled. The audience is on the reserved OIDC client-id list, and `GET /authorize` refuses such an account (`access_denied`) | [[identity-model]], [[sessions#The pending-deletion session]] |
| Sensitive ops | Step-up tokens (`aud: "osn-step-up"`, single-use JTI). Every step-up route, begin and Resend included, serves only a caller holding a live, unrestricted, unexpired session of the account, so none is minted, and no owner's challenge, link or daily allowance spent, from a session that has ended. Every route that spends a step-up token checks the caller's session the same way before it reads the token, except the ARC route Pulse uses for its own deletion, which sees no user session. Every token is bound to the family of the session that minted it (`osn_fam`), and every gate, the ARC route included, refuses it once that family has no live, unrestricted, unexpired session, before its JTI is claimed; the window between that read and the claim is stated in [`lib/live-session.ts`](../../osn/api/src/lib/live-session.ts). The ARC route spends a deletion purpose only for its own app (`pulse_app_delete` for `pulse-api`, `zap_app_delete` for `zap-api`, `cire_app_delete` for `cire-api`) and only for the account owning the profile the app verified its caller as; cire's purpose is spent through an app step-up request bound to the browser that asked ([[step-up#App step-up requests]]). Email change takes the check at begin, Resend and complete. Session revocation, sign-out-everywhere, withdrawing an app's consent and cancelling an account deletion also need a live session. Cancelling a deletion (`POST /account/restore`) also needs a step-up token for `account_restore`, read after the live-session check | [[step-up]], [[sessions]] |
| New account before its first passkey | The session a completed sign-up hands the tab that began it is restricted: its access tokens carry `aud: "osn-recovery"`, which only `/passkey/register/begin` and `/complete` accept, besides `POST /login/recovery/end`, which ends the session; its cookie is refused at `/authorize` and renews at `/token` only onto `osn-recovery`; it lasts 15 minutes, absolute. Its row records `signup`, which `passkeyRegisterAllowedAmr` cannot hold, so it never takes anyone past the step-up gate, and it mints no step-up token. Enrolling the first passkey lifts it in the batch that inserts the passkey; both enrolment routes answer 401 to a restricted token whose session is lifted, so the client renews into the ordinary session | [[sessions#A sign-up's session before its first passkey]], [[passkey-primary]] |
| Account with no passkey | An ordinary session of an account that holds no passkey and has no deletion job is no session where access is minted: `/token` refuses to renew it, `/authorize` reads it as signed out, and a profile switch or a cross-device approval from it is refused. Its first passkey takes a step-up, except within 72 hours of a recovery, when it is stamped `recovery` | [[sessions#An ordinary session needs a passkey]] |
| Recovery | 64-bit single-use codes (Copenhagen Book M2). A new set is generated only for a caller holding a live, unrestricted, unexpired session of the account, as well as a fresh step-up token. A restricted recovery session (email or TOTP recovery) of an account whose deletion is pending may enrol a passkey; the enrolment lifts the restriction and the session's next refresh mints the pending-deletion audience, so mailbox access alone can reach the cancel | [[recovery-codes]], [[sessions]], [[account-recovery-factors#Recovery of an account whose deletion is pending]] |
| Parked sign-in request (OIDC consent screen) | **Per-request binding cookie** — `__Host-osn_oar_…`, a 256-bit secret set by `GET /authorize` when it parks a request, SHA-256 at rest in the parked entry, compared in constant time; HttpOnly, `SameSite=Lax`, 600 s. On its own it gates reading the parked request (`GET /authorize/context`) and refusing it (`POST /authorize/decline`, which ends the request and sends the app `access_denied`). It never gates approval on its own: `POST /authorize/decision` also requires a session | [[oidc-provider]] |
| Service-to-service | ARC tokens (ES256, scoped, kid-pinned, revocable, scope-validated on cache hit). **Scope reach can widen without the scope name changing — review the routes a scope gates, not just the grant list.** Current `graph:read` reach for `@cire/api`: handle-to-profile resolution, **the either-way block check** (`either-blocked`, asked before an owner seats a co-host), batch profile displays, **global handle prefix search filtered by a requester's blocks**, and **viewer-scoped connection search**; no scope was minted for any of them. Two carry a caller invariant osn-api cannot enforce — connection search's `profileId` and handle search's `requesterId` must each be the calling service's own authenticated end user, never a client-supplied value — see [[cire-auth]]. | [[arc-tokens]] |
| osn-api's calls to the apps (the account deletion, the export and the end of an account's sessions) | ARC tokens osn-api signs with a key each isolate mints and publishes: `arc_outbound_keys`, served at `GET /.well-known/arc-jwks.json`. Each app asks osn-api for the key a token names, verifies the token against it, and takes no registration. Trust root: write access to osn-db's `arc_outbound_keys`, or osn-api's origin; neither gains a power it lacks, as the same write access reaches every account and the same origin vouches for every access token. Scopes osn-api uses at the apps: `account:erase` (erase the person's data at the end of the deletion window: Pulse, Zap, cire; at cire it removes the person's seats, sessions and links, clears their name from other rows, and deletes a wedding left with no owner), `account:export` (the data export: Pulse, Zap, cire; at cire it reads the person's own seats only, with no guest data), `account:deletion-preview` (list what the deletion leaves open, read-only: Pulse, Zap, cire) and `account:sessions-revoke` (end the person's Pulse web sessions when the deletion is asked for, on sign out everywhere else, on an email change and on a disowned recovery: Pulse). Before asking, an app checks the `kid`'s MAC under a key derived from its `OSN_ARC_KID_SECRET` of at least 32 characters (Pulse, Zap, cire-api); without one it checks no kid MAC, and osn-api checks the kid it asks for. cire-api never holds `INTERNAL_SERVICE_SECRET`, the bearer of service-key registration. A token is authenticated by its signature. Revoking a key: delete its row; apps stop accepting it within five minutes | [[arc-tokens#osn-api as issuer — published outbound keys]], [[account-deletion#The app contract]] |
| OSN organisation roles (osn-api) | Three roles a profile holds in an organisation: `member`, `admin`, and the owner, the admin `organisations.owner_id` names. A profile gains a role only by creating the organisation (as its owner), by accepting an invite (as a member or an admin) or an ownership offer, or by inheriting ownership when the owner's account is erased or the profile before it declines; no one can add another profile without its accept. It gives a role up by leaving, by being removed, by being demoted, or by declining an organisation passed to it. Admins edit the organisation, invite members, withdraw member invites and remove members; only the owner grants admin by invite, withdraws an admin invite, changes roles, removes an admin, offers ownership or deletes the organisation; the owner cannot leave. Read from `organisation_members` and `organisations` on each request, never carried in a token; a pending invite stands only while its sender could still send it | [[identity-model#Organisation Invites]], [[identity-model#Organisation Members]] |
| Org admin (Zap M3) | Role-gated `org_agents.role = "admin"` | [[zap]] |
| Cire organiser | OSN access token (`aud: "osn-access"`) verified via `@shared/osn-auth-client`, then per-wedding **role authz**, read from the caller's `wedding_hosts` seat — four tiers: `weddingOwner()` (any owner — a wedding may have several, all equal and never fewer than one: code management, billing, connecting the registry payout account — once a wedding has an account, only the owner who connected it (`registry_settings.stripe_connected_by_osn_profile_id`) may open its onboarding links, every other owner gets 403 `stripe_connector_only` and sees its status, and an account with no connector on record is no owner's; the status refresh stays open to every owner; an owner may give a wedding with no account the account they connected on another wedding they still own (`POST /registry/stripe/reuse`, which takes a wedding id and never an account id), only where every owner of the first is an owner of the second, and is refused one 404 for every source they may not use; any owner may retire the wedding's account (`POST /registry/stripe/retire`, no tier, no Stripe call): its holder may name another owner to hand money gifts to, any other owner may replace it, and the write refuses a hand-over target that is not an owner or is named by anyone but the holder (409 `handover_not_owner`); whether the account's holder still holds an owner seat (`payoutHolderAbsent`, and `payoutHolder` on the hosts list) is told to owners alone, and while they hold none money gifts are closed and an editor or a viewer reads the account as one Stripe has not finished with; the holder's own owner seat cannot be removed, left or moved below owner while they hold the account (409 `holds_payout_account`, in the writing statement), and "Remove my Cire data" refuses them the same way — the CSV exports (all but `run-sheet.csv`, which everyone who reads the run sheet may download, narrowed to what they read), delete, saving how far the wedding's setup has got (`PUT /onboarding`), and **all of host management** — adding a seat at any role, changing a role, setting a helper's run-sheet scope (`own`/`full`) or removing a seat, another owner's included; an editor is refused 403 `forbidden`), `weddingEditor()` (owner or `editor` co-host: module writes for import, invite and locations, marking a household's code sent, and taking a Musubi account off a guest's seat, whose answer and log line name no account; viewers get 403 `read_only_role`) — including `PUT /settings`, which the middleware alone cannot decide: the settings body is owner-only EXCEPT the RSVP-by deadline (`rsvpDeadline` + `rsvpDeadlineTimezone`), so the handler applies a **field-level owner check** on top of the gate and refuses a non-owner patch carrying any other key with 403 `owner_only_fields` (logged + counted on `cire.wedding.settings.owner_only_refused`; the allow-list is derived from the request schema's own field list, so a new setting is owner-only by default). Every settings write records its author in `weddings.updated_by_osn_profile_id` (migration 0056) — the panel has two principal classes now, so a change to a guest-facing control is attributable. A deadline may not be set in the PAST by anyone, owner included: a backdated date locks the invite for every guest the instant it lands (400 `rsvp_deadline_in_past`), `weddingMember()` (any role incl. `viewer`: reads + invite preview), and `weddingRunSheet()` (owner, editor, viewer and `helper`: the day-of run sheet; a helper's rows are narrowed on the server to their own scope, `own` or `full`, by `runSheetVisibleTo`, and every other gate refuses a helper with the same `forbidden` a stranger gets). The realtime push socket, `GET /realtime/:topic` ([[realtime]]), admits on the run-sheet tier's capability (`LISTEN_CAPABILITY`), so every seat may listen, a helper at either scope; it sits behind a per-IP limit and a per-organiser limit of 30 a minute each and a daily ceiling of 300 subscribes per organiser, and a removal, a leave and a wedding delete close the member's sockets (1008). A signal names the wedding and a kind, never a row; every re-read goes through the gates above. Roles live in `wedding_hosts.role` (`owner`/`editor`/`viewer`/`helper`), checked per-request from the DB (demotion is immediate, never embedded in the JWT). **Only an owner may create a seat, change a role, set a helper's run-sheet scope or revoke a seat.** Seats are capped per wedding, owners counted, so no owner's list can truncate below the real count, and `wedding_hosts.added_by_osn_profile_id` is surfaced in the panel so a seat another owner created is visible as such. | [[cire-auth]] |
| Cire organiser-session revoke (osn-api to cire-api) | Shared bearer secret `CIRE_INTERNAL_REVOKE_SECRET`, at least 32 characters, compared in constant time; one value per tier held by osn-api and cire-api only. Provisioned on dev as the `dev` Environment secret of that name, which both stacks upload, and on production by `wrangler secret put` on both Workers, with no Environment copy (set on 2026-11-19); rotated on both together, and removed by deleting it from both, which turns the route off (503). It can end any organiser's cire sessions, clear the address kept on any account's guest links, and delete every guest link a named profile made, with the signed-in mark on those guests' replies. It reads nothing | [[cire-auth]] |
| Guest email's unsubscribe and confirm links (`GET`/`POST /api/guest-comms/unsubscribe` and `/confirm` on cire-api) | The link itself: AES-GCM sealed under a key derived from `CIRE_GUEST_LINK_SECRET`, held by cire-api alone, at least 32 characters, required on dev and optional on production; the URL shows no id or hash. No session, mounted before the origin guard (a mail client posts the one-click unsubscribe), a per-IP limit of 30 a minute. Without the secret both answer 503 and no guest email goes | [[cire-guest-comms#Links]], [[production-deploy#5.13 The guest link key 🔑]] |
| The owner-notice marks' digests (`CIRE_OWNER_NOTICE_MARK_SECRET`) | A secret held by cire-api alone, at least 32 characters (a dev deploy refuses a shorter one), one value per tier, required by the stacks on both; it keys the HMAC each mark in `cire-deletion-records` keeps per owner told, so access to the bucket alone does not tell who was told. The keys behind the four tags in the day's counts of vendor invites derive from it too. Without it cire-api keeps no mark and sends no vendor invite an organiser asks for | [[backup-dr#Deletion records outside the databases]], [[cire-vendors#How many invites go in a day]], [[production-deploy#5.12 The owner-notice mark key 🔑]] |
| osn-api's ARC key-id MAC (`OSN_ARC_KID_SECRET`) | A secret held for this MAC alone, at least 32 characters (a dev deploy refuses a shorter one), generated on its own; one value per tier held by osn-api, zap-api and cire-api, never a copy of `INTERNAL_SERVICE_SECRET`. Required on all three on both tiers: a deployed osn-api answers 503 while it is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. An app holding it refuses a key id with no MAC that verifies under it before it asks osn-api for the key, and looks a key up only by the part of the key id that MAC covers. Opens no route and reads nothing: a key id gates fetching only, and a token stands on its signature. Provisioned on dev as the `dev` Environment secret, which each stack uploads, and on production by `wrangler secret put` on each Worker ([[production-deploy#5.11 The ARC key-id secret 🔑]]) | [[arc-tokens]] |
| Service key registration and the three health probes (`POST /graph/internal/register-service`, `DELETE /graph/internal/service-keys/:keyId`, `PUT /graph/internal/service-scopes/:serviceId`, `GET /health/coordination`, `GET /health/ai`, `GET /health/support`, and Zap's `POST /internal/register-service` and `DELETE /internal/service-keys/:keyId`) | Shared bearer secret `INTERNAL_SERVICE_SECRET`, one value per tier, at least 32 characters (a dev deploy refuses a shorter one, and non-local tiers refuse shorter values at the route). Compared in constant time behind per-IP rate limiting on Zap's internal service-key endpoints, whose registered keys and revocations persist in Zap's D1 (`service_accounts`, `service_account_keys`) with bounded per-isolate caching. It keys no MAC; generate it (`openssl rand -base64 32`), since the 32-character floor refuses only a value too short to be random. Held by osn-api and zap-api, with which a service registers or revokes its ARC public key at osn-api, or has its scopes renewed; and by the osn-api smoke-check steps of `deploy.yml` (dev) and `production-release.yml` (production), which send it on every deploy as the bearer for `GET /health/coordination` on the Worker's public host. The Musubi AI Worker's smoke-check step of `deploy.yml` holds it too, for `GET /health/ai` on the same host, which has that Worker read one row and answers whether it could ([[ai-worker#Health and deploys]]). The Musubi support Worker's smoke-check step holds it too, for `GET /health/support`, which does the same of that Worker ([[support#Health and deploys]]). The coordination probe writes, reads and removes one random coordination-store entry and reads nothing else, but a deploy job that holds the secret for it could also register a service key. On production it is also held by the `register-cire-arc` job of `production-operator.yml`, dispatched by hand and approved through the `production` Environment, which sends it to `PUT /graph/internal/service-scopes/:serviceId` on osn-api's public host to set cire-api's scopes, or, while production osn-api predates that route, to `POST /graph/internal/register-service` and `DELETE /graph/internal/service-keys/:keyId`; that job installs nothing, and holds no other secret beside its own read-only `GITHUB_TOKEN`. On dev, provisioned as the `dev` Environment secret of that name, which the stacks upload and the smoke-check steps read; on production, set on each Worker with `wrangler secret put` and kept in the `production` Environment for the smoke-check step and that job; rotated on both Workers together | [[arc-tokens]], [[coordination-store]] |
| The change-notice run (`POST /internal/change-notices/:noticeId/send` on osn-api) | A bearer secret, `OSN_CHANGE_NOTICE_SECRET`, which the display-name run (below) takes too, at least 32 characters; unset or shorter, the route answers 501 and no notice can be sent. Compared in constant time before the route reads anything. It can mail a notice from osn-api's reviewed registry (`osn/api/src/services/change-notices.json`) to every account, once per notice, and count the accounts it would reach; it cannot send text of its own, and every call must carry the SHA-256 of the notice's words, which osn-api checks against its own. Held by the production osn-api Worker, set through `set-osn-api-secret.yml`, which passes it to its step only when it is the secret chosen; and by the `production` Environment, read only by the `send-change-notice` and `normalise-display-names` jobs of `production-operator.yml`, each dispatched by hand and approved through that Environment, which installs nothing and holds beside it only its read-only `GITHUB_TOKEN`. Not on dev, zap-api or any deploy job | [[change-notices]] |
| The display-name run (`POST /internal/display-names/normalise` on osn-api) | The change-notice run's bearer, `OSN_CHANGE_NOTICE_SECRET`, compared the same way; unset or shorter than 32 characters, the route answers 501. It can apply osn-api's display-name rule to every profile's stored name, trimming it or storing none for one the rule refuses, and count what it would change; it cannot write a name of its own, and it answers counts alone, never a name or a profile id. Held as the row above says; sent only by `normalise-display-names` | [[production-deploy]] |
| An operator's Musubi AI wallet on dev (`POST /internal/ai/wallet` on osn-api) | Its own bearer secret, `OSN_AI_OPERATOR_SECRET`, at least 32 characters, compared in constant time; unset or shorter, the route answers 501. It answers 404 unless `OSN_ENV` is `dev` or `local`, before it reads the secret. An operator puts a fresh one on the dev Worker for one run and deletes it after. No deploy uploads or needs it. A production release refuses a Worker that holds it (`shared/infra/src/secrets/inventory.ts`, forbidden). No dev deploy looks for it: `bun run --cwd shared/infra secrets:check-live -- --tier dev`, the last step of the run, exits 1 while any dev Worker holds it ([[ai-worker#Turning it on]]). The route reads it from each request's `env`, so a deleted one stops working at once. A caller with the secret spends a per-IP limit of 10 a minute. The route opens the wallet of the account a live profile belongs to and approves Cire to spend it up to a monthly limit; it answers the wallet's id and the permission's, and cannot add money. No Environment copy | [[ai-worker]] |
| The Musubi AI probe on dev (`POST /internal/ai/probe` on cire-api) | Its own bearer secret, `CIRE_AI_PROBE_SECRET`, at least 32 characters, compared in constant time with the whole `Authorization` header; unset or shorter, the route answers 501. It answers 404 unless `OSN_ENV` is `dev` or `local`, before it reads the secret. An operator puts a fresh one on the dev Worker for one run and deletes it after. No deploy uploads or needs it. A production release refuses a Worker that holds it (`shared/infra/src/secrets/inventory.ts`, forbidden). No dev deploy looks for it: `bun run --cwd shared/infra secrets:check-live -- --tier dev`, the last step of the run, exits 1 while any dev Worker holds it ([[ai-worker#Turning it on]]). The route reads it from each request's `env`, so a deleted one stops working at once. A caller with the secret spends a per-IP limit of 10 a minute. The route makes one paid call for the profile the caller names, with a fixed text, and answers the call's id and who paid, never the model's text; the Worker's own limits hold what it can spend. No Environment copy | [[ai-worker]] |
| An operator's erasure of a payout account holder's Cire data (`POST /internal/erase-cire-data` on cire-api) | Its own bearer secret, `CIRE_OPERATOR_ERASURE_SECRET`, at least 32 characters, compared in constant time before the route reads anything; unset or shorter, the route answers 503. The owner generates a fresh one for each run, puts it on the production Worker under their own Cloudflare login, keeps it in a file only they can read, and deletes it the same day; a production release that ships cire-api refuses while it is there (`shared/infra/src/secrets/inventory.ts`, forbidden). No Environment copy and no dev value. A refused caller spends a per-IP limiter. The route takes profile ids, which osn-api must place in one live account, and erases that account's Cire data but each owner seat holding a live wedding's payout account; each run is logged as an internal admin action (below, and [[dsar#Erasing a payout account's holder by email]]) | [[dsar]] |
| The Musubi support inbox (`support.musubi.<DEV_DOMAIN>`, dev alone) | Cloudflare Access on the dev account in front, and the Worker's own check of Access's token on every request, read from the `Cf-Access-Jwt-Assertion` header alone: `RS256` against the team's keys, issuer, audience, expiry, and an email equal to `SUPPORT_OPERATOR_EMAIL`, so one address may open it. With a setting missing it answers 503. A form is accepted only from the inbox's own origin. Whoever it admits reads every ticket of both products, answers, closes and deletes them. Before the first production release, each of those writes leaves an audit record ([[#Internal admin actions on user data]]) | [[support#Who can open it]] |
| The operator's replay of cire's deletion records after a restore of `cire-db` (`POST /internal/deletion-records/replay` on cire-api) | Its own bearer secret, `CIRE_DELETION_REPLAY_SECRET`, at least 32 characters, compared in constant time with the whole `Authorization` header; unset or shorter, the route answers 501. The owner generates a fresh one for each run, a release of held weddings included, puts it on the production Worker and in the `production` Environment under their own logins, keeps it in a file only they can read, and deletes it from both after the run; a production release that ships cire-api refuses while it is on the Worker (`shared/infra/src/secrets/inventory.ts`, forbidden). No dev value. Read only by the `replay-deletions` job of `production-operator.yml`, dispatched by hand and approved through that Environment, which hands it to the step only when `product` is `cire` and installs nothing. A refused caller spends a per-IP limiter (429 past ten a minute). It can apply the records in `cire-deletion-records` to `cire-db`, deleting and restoring weddings and erasing seats as the records say, and place and release the purge's holds; every answer is counts, never an id or a hold key | [[backup-dr#cire-api, after a restore of cire-db]] |
| Cire guest | **Guest-session credential class** — family claim code (`families.public_id`) → opaque 256-bit `cire_session` (SHA-256 at rest), family-scoped, gates `/api/rsvp` only. Never an OSN account. | [[cire-auth]] |
| Cire vendor (sole-trader) | **Vendor principal class** — OSN account holder + organization membership (per `org:read` ARC scope grant). Each `/api/vendor` handler that acts for an org asks osn-api for the caller's role in it on every request, and is fail-closed: a caller osn-api does not vouch for, or a check that fails, is refused (403 `not_org_member`, or 404 on an enquiry), never let through. **Any member** reads the listing, its calendar, billing and the enquiries, marks the calendar, and replies and quotes under their own name. **An admin alone** saves the listing, consumes a claim, and opens checkout or the customer portal; a member gets 403 `forbidden`, and a refused claim leaves its link unspent. Scope `org:read` requested by cire-api, granted by osn-api's ARC allowlist. | [[cire-auth]] |
| Cire organiser address lookup | **ARC scope `account:email-read`** — gates `POST /internal/accounts/emails` on osn-api and nothing else. Deliberately not folded into `graph:read`: an email address is the one field the graph routes never return, so the grant can be withdrawn on its own without taking co-host autocomplete down with it. Sole intended holder: `@cire/api`, which never stores an address this route returns (the account addresses it keeps come from its own sign-in: `organiser_sessions.email`, and its copy on a guest's account link, [[cire-guest-comms#Linked Musubi accounts]]) and has five callers: the retention sweep, which has to reach a couple whose gift detail it is about to delete, the daily RSVP digest, which mails a wedding's owners and editor co-hosts ([[cire-rsvp-changes]]), the owner notices, which mail a wedding's owners when one is removed or demoted or the wedding is deleted ([[cire-auth]]), the enquiry open path, which puts the sender's address in an enquiry emailed to a vendor without Vendor Pro so the vendor can reply to the couple ([[cire-vendors]]), and the daily claim sweep, which does the same on that email's owed retries. All five look up only profiles that hold, or in the request being answered held, a seat on a wedding cire holds; the claim sweep asks only for a sender who still holds a seat on the enquiry's wedding that may read enquiries, so not a helper's, and sends the email without the address otherwise; the owner notice looks up the owner just removed, and only when their seat is a day old or was created by someone other than the remover. Returns account email addresses, capped at 100 profile ids per call, as an omit-list — an unknown id, a soft-deleted account and an address-less account are indistinguishable, so the route is not an existence oracle. **Known limitation:** `PERMITTED_SCOPES` in `graph-internal.ts` is one flat allowlist governing what `/graph/internal/register-service` and the scope renewal beside it will grant to any service, so nothing on the registration side binds this scope to cire-api. The restriction is enforced at the point of use instead — the handler checks the signature-verified `iss` against `cire-api` and 401s anything else. Making the registration allowlist per-service is the outstanding fix. | [[arc-tokens]], [[retention]] |

## Production console access (the SOC 2 gap)

The matrix that needs to exist, by environment + system + role.

| System | Role | Granted to | MFA required? | Granted via | Reviewed |
|---|---|---|---|---|---|
| GitHub `englishstreetventures` org | Owner | <named human> | ✓ Hardware key | Per-PR review | Quarterly |
| GitHub `englishstreetventures` org | Maintainer | <named humans> | ✓ Hardware key | Per-PR review | Quarterly |
| GitHub `englishstreetventures` org | Read | <named humans> | ✓ Any TOTP / WebAuthn | Manual | Quarterly |
| Production database | Read-write (operator) | <named humans> | ✓ Via Tailscale + WebAuthn | Manual + audit log | Quarterly |
| Production database | Read-only (debugging) | <named humans> | ✓ | Same | Quarterly |
| Grafana Cloud | Admin | <named humans> | ✓ | Manual | Quarterly |
| Grafana Cloud | Editor | <named humans> | ✓ | Manual | Quarterly |
| Grafana Cloud | Viewer | <named humans> | ✓ | Manual | Quarterly |
| Cloudflare | Super admin | <named humans> | ✓ | Manual | Quarterly |
| Cloudflare | Domain admin | <named humans> | ✓ | Manual | Quarterly |
| Cire Cloudflare D1 (guest DB) | Read-write (operator) | <named humans> | ✓ Via Cloudflare dashboard / Wrangler + WebAuthn | Manual + audit log | Quarterly |
| Cire Cloudflare R2 (`cire-sheets`, raw guest CSVs) | Read-write (operator) | <named humans> | ✓ | Manual + audit log | Quarterly |
| Domain registrar | Owner | <named humans> | ✓ | Manual | Annual |
| Stripe platform Dashboard (cire gift registry — first live use once the PR #760/#762 keys are set; Pulse ticketing later). Dashboard access reaches every couple's connected-account view and the API/webhook secrets below | Admin | <named humans> | ✓ | Manual | Quarterly |
| Stripe Dashboard for billing's own account (vendor subscriptions through Cire's billing Worker, [[cire-billing]]). Dashboard access reaches every subscribing organisation's customer, subscription and invoice records, and mints the billing Worker's key and webhook secret below | Admin | <named humans> | ✓ | Manual | Quarterly |
| Anthropic Console (Musubi AI, [[ai-worker]]; dev only). Mints the Worker's key, and sets its workspace's spend limit and where inference runs | Admin | <named humans> | ✓ | Manual | Quarterly |
| Email provider (Resend today; Cloudflare Email Service is the legacy fallback) | Admin | <named humans> | ✓ | Manual | Quarterly |

This page is the template; the matrix with named humans lives in
a private successor under `wiki/compliance/access-matrix/<YYYY>-<Q>.md`
on a quarterly cadence and is **never committed publicly**. The public
template gives auditors the structure; the private quarterly file gives
them the evidence.

## Worker secrets — Stripe (`cire-api-production`)

Two Cloudflare Workers secrets gate the cire gift-payment surface.
`cire-api-dev`, in the dev account, holds both; the cire stack uploads them
from the `dev` Environment on every dev deploy.
`cire-api-production` holds **neither**, so the code (PR #760, stacked PR
#762) ships inert there; setting either of the two below on production is
gated by the paperwork checklist in [[subprocessors]]
§"Stripe Connect (cire) — the paperwork gate". A third name,
`STRIPE_PLATFORM_WEBHOOK_SECRET`, is read on no tier and forbidden on
production: a release refuses cire-api while it holds it ([[stripe-webhooks]]). They are secrets, never
`[vars]`: the API key can move money, and the signing secret is the only
thing that stops anyone else's webhook body being believed.

*Measured 2026-10-16 — `env CLOUDFLARE_ACCOUNT_ID=<production account id>
bun run --cwd shared/infra secrets:check-live -- --tier production` reports
cire-api production holding exactly its names in
`shared/infra/src/secrets/inventory.ts`: none of the three Stripe names.*

| Secret | What it gates | Provisioned | Rotation |
|---|---|---|---|
| `STRIPE_SECRET_KEY` | Unset ⇒ the organiser Connect routes are **not mounted** (no payment surface, not a broken one). Guests are offered money gifts only with this key **and** `STRIPE_WEBHOOK_SECRET`. The portal reads that from `takesPayments` on `GET /registry`: without both, the Money-gifts panel says money gifts aren't available on this site, and with no key the Connect button answers 404 as a toast. Set ⇒ account creation, onboarding links, live account reads — calls that act on the platform's Stripe account — and a guest's gift Checkout Session on the couple's connected account. No upgrade is sold or refunded with it: the billing Worker does both on its own key ([[cire-billing]]). A restricted key needs the Connect permissions [[stripe-webhooks#What the secret key must be allowed to do]] lists. | First add the name to cire-api's production row in `shared/infra/src/secrets/inventory.ts`, in a pull request, so the release expects it ([[infrastructure-as-code#Secrets]]). Then `bunx wrangler secret put STRIPE_SECRET_KEY --env production` from `cire/api`; no `production` Environment copy, since no stack uploads a production secret and every deploy keeps the live one ([[production-deploy#5.9 Setting a production secret 🔑]], which also says when a warm isolate sees it). Requires Cloudflare access per the matrix above + Stripe Dashboard access to mint the key. Live key on production only; the dev value (`STRIPE_SECRET_KEY` in the `dev` Environment, uploaded by the cire stack) must be a test-mode key, and the cire stack refuses to deploy one that does not start `sk_test_` or `rk_test_` ([[infrastructure-as-code#GitHub Environment secrets]]). | Roll the key in the Stripe Dashboard (Developers, then API keys) with an expiry window, `wrangler secret put` the new value, let a release deploy cire-api ([[production-deploy#5.9 Setting a production secret 🔑]]), let the old key expire. Immediate revocation (suspected compromise): roll with no window — the Worker 502s Stripe calls until the new value is deployed, which is the correct failure. |
| `STRIPE_WEBHOOK_SECRET` | Unset or blank ⇒ `POST /api/stripe/webhook` **does not exist**. Nothing else authenticates that endpoint — the signature IS the authentication — so without a signing secret it must not be reachable. Guests are then offered no money gift either, since nothing would record one, and a Worker holding `STRIPE_SECRET_KEY` logs `money gifts disabled: …` when it builds the app. | Same path: inventory row first, then `wrangler secret put`. The value comes from the Dashboard webhook endpoint (created in checklist step 6). | **Zero-downtime by design, worth writing down:** when a secret is rolled in the Dashboard with an overlap window, Stripe signs each delivery with BOTH secrets, and the verifier (`cire/api/src/services/stripe.ts`) checks every `v1` digest in the header against its one configured secret — so deliveries verify throughout, whichever value the Worker holds. Sequence: roll the secret in the Dashboard with an overlap window, then `wrangler secret put` the new value, then dispatch a release with `force` for `cire_api` to deploy it, then let the old secret expire. |

## Worker secrets — Stripe (`billing-api-cire-production`)

Two Cloudflare Workers secrets gate vendor billing, on billing's own Stripe
account, never cire's platform account: the inventory forbids cire-api's
`STRIPE_SECRET_KEY` on this Worker ([[billing-worker#Configuration]]).
`billing-api-cire-dev`, in the dev account, holds test-mode values that the
cire stack uploads from the `dev` Environment. `billing-api-cire-production`
holds both names, set by the owner on the Worker; today both are test-mode
values, and the Worker refuses checkout on production until its key is a
live-mode one ([[cire-billing#Test-mode values until the owner swaps them]]).
They are secrets, never `[vars]`: the key reads and deletes billing's Stripe
customers, and the signing secret is the only thing that stops anyone else's
body at `POST https://billing.cireweddings.com/webhook` being believed. The
Worker has no Wrangler config, so each goes on by name: `bunx wrangler secret
put <NAME> --name billing-api-cire-production`.

| Secret | What it gates | Provisioned | Rotation |
|---|---|---|---|
| `BILLING_STRIPE_SECRET_KEY` | Every Stripe call the Worker makes: the catalogue's prices, checkout, the portal, the webhook's and the cron's reads of subscriptions and invoices, and `forget`'s customer delete. Unset ⇒ the Worker builds nothing: the webhook answers 503 and every binding call answers `unavailable`, and the release's plan guard refuses to deploy a Worker missing it. A restricted key needs the permissions [[billing-worker#Configuration]] lists | The name is already in the Worker's production row in `shared/infra/src/secrets/inventory.ts`; set the value from your Cloudflare login on the production account, keeping your own copy. Requires Cloudflare access per the matrix above, and Dashboard access to billing's Stripe account to mint the key | Roll the key in billing's Stripe Dashboard (Developers, then API keys) with an expiry window, put the new value, dispatch a release with `force` for `cire_billing` so warm isolates take it ([[production-deploy#5.9 Setting a production secret 🔑]]), let the old key expire. Immediate revocation (suspected compromise): roll with no window; the Worker's Stripe calls fail until the new value is in place |
| `STRIPE_BILLING_WEBHOOK_SECRET` | The signature check on `POST /webhook`, the Worker's one public route. Unset ⇒ the Worker builds nothing and the webhook answers 503, so Stripe retries until it is set | Same path. The value comes from the endpoint on billing's account at `https://billing.cireweddings.com/webhook`, subscribed to the ten events [[cire-billing#Test-mode values until the owner swaps them]] lists | Zero-downtime in the same way as cire's: Stripe signs each delivery with both secrets during an overlap window, and the verifier (`shared/billing/src/stripe/verify.ts`) checks every `v1` digest in the header. Roll the secret in the Dashboard with an overlap window, put the new value, dispatch a release with `force` for `cire_billing`, let the old secret expire |

## Deploy credentials and secret copies

What the Alchemy deploys hold besides the live Workers' own secrets: copies
of Worker secrets, and the credentials that reach them. The secret
inventory, the state store and each tier's credentials are described in
[[infrastructure-as-code]].

| Credential or copy | What it holds, and who can read it | Provisioned | Revoked or removed |
|---|---|---|---|
| GitHub Environment secrets, `dev` and `production` | `dev` holds every dev Worker secret value the secret inventory names, under the same name, and the dev deploy uploads each from there; it also holds `ASTRO_KEY` and the Access service token (`CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`). `production` holds no Worker secret for a stack to upload: the production stacks upload none, and each value lives on its Worker. It keeps `INTERNAL_SERVICE_SECRET`, which osn-api's production smoke check and `production-operator.yml`'s `register-cire-arc` send; `OSN_CHANGE_NOTICE_SECRET`, which that workflow's `send-change-notice` and `normalise-display-names` send and `set-osn-api-secret.yml` reads; and the TOTP key values `set-osn-api-secret.yml` reads, beside the account pair. Readable by any job that runs in that Environment. Both Environments admit only `main`, and a `production` job waits for its required reviewer. | By the owner, with `gh secret set` | `gh secret delete`, and rotate the value at its source: deleting the copy leaves the live value as it was. Deleting a dev Worker secret's copy fails the next dev deploy of its stack before upload |
| Cloudflare CI tokens | `CLOUDFLARE_API_TOKEN` (`production` Environment) is an account API token on the production account, owned by the account rather than any person, and reaches only that account; the owner grants it Secrets Store Edit before bootstrapping the production state store. In `production-release.yml` every deploy runs in an Alchemy job (`alchemy-plan`, `stack-<stack>-production`), and no job deploys a Pages project; in those jobs only the steps that check the token or the state store, read deployments, custom domains or the adopted resources' live state, plan, migrate, deploy or smoke-check hold it, and none of those jobs restores a dependency cache that a job holding no secret could have written. Outside the release, two jobs of `production-operator.yml` hold the production pair in one step each, after their run is approved, and install nothing. `count-deletion-fanouts` sends one read-only count query to `zap-db-prod` over D1's API and prints two counts and no row. `set-cire-manage-data-link` writes: it sends one `UPDATE` of `cid_cire`'s `manage_data_url` in `osn-db-prod`, with an address built in code and both values bound, and prints the rows changed and no row. That write needs the token's right to write D1, which the release's `migrate:production` needs too; the right covers every D1 database in the account, so only the script keeps the job to that one row. The dev account has three credentials, each a `dev` Environment secret that reaches only the dev account: `CLOUDFLARE_DEV_ACCOUNT_ID`, the deploy token `CLOUDFLARE_DEV_ACCOUNT_API_TOKEN` (read by `deploy.yml`'s stack jobs and `alchemy-state.yml`), and the read-only `CLOUDFLARE_DEV_ACCOUNT_API_TOKEN_READONLY` (read by the free-tier alert's dev job). Every CI job that runs Alchemy — each stack job of `deploy.yml`, both tier steps of `alchemy-state.yml`, and `production-release.yml`'s `alchemy-plan` and `stack-<stack>-production` — first checks that its token reaches exactly the account its `CLOUDFLARE_ACCOUNT_ID` names, and, on dev, that it acts on the dev zone and no production zone, and stops otherwise (`token:check`, [[infrastructure-as-code#Accounts]]). The stacks and their package scripts do not run that check, so a person running Alchemy by hand runs `bun run --cwd shared/infra token:check -- --tier <tier>` first. The `dev` Environment holds neither `CLOUDFLARE_ACCOUNT_ID` nor `CLOUDFLARE_API_TOKEN_DEV`, the two names that point at the production account; `secrets:check-github -- --tier dev`, run by hand, fails when it holds either ([[dev-environment#The production account holds no dev tier]]). `CLOUDFLARE_API_TOKEN_READONLY` is a repository-level secret, readable by any job, with read-only rights on the production account (`REPOSITORY_CREDENTIALS` in `shared/infra/src/accounts.ts`). The dev deploy token's grants are in [[dev-environment]]; the production token's are set in the Cloudflare dashboard and recorded nowhere else. | By the owner in the Cloudflare dashboard, then `gh secret set` into its Environment, or into the repository for the read-only token | Any token: roll it in the dashboard and set the new value. Deleting a GitHub secret leaves its token valid, so revoke the token in its account's dashboard as well |
| `CLOUDFLARE_PAGES_DNS_TOKEN` | Retired. It held Pages Edit on the production account and DNS Edit on `cireweddings.com` and `musubi.social`, to move a site's custom domain between its Pages project and its Worker. No workflow reads it (`RETIRED_CREDENTIALS` in `shared/infra/src/accounts.ts`), and `secrets:check-github` refuses it in either Environment, so the check fails on `production` until the secret is deleted. | Nobody | Revoke it in the Cloudflare dashboard, then `gh secret delete CLOUDFLARE_PAGES_DNS_TOKEN --env production`, the day this row lands; then remove this row |
| `production-records` Environment | A GitHub Environment with no required reviewer and deployment branches `main` only, holding no secret. Its jobs (`record-<surface>` in `production-release.yml`, one per surface a production stack deploys, API Workers and sites) run unapproved, after the stack job deployed, kept every secret, and that surface's smoke check passed, check nothing out, and each leaves the Deployment record the release planner reads as the commit that surface runs. The planner counts a record only when its success status links a job of that surface's record-job name that succeeded at the record's commit, in a `production-release.yml` run on `main` in this repository (`scripts/release-plan.ts`), so a forged record can at most make a later release ship the surface again | By the owner: **Settings**, then **Environments**, then **New environment**, no reviewer, deployment branches `main` only | Delete the Environment; the planner then finds no record for those surfaces, and the next release ships them again |
| Alchemy state store bearer token and encryption key (`AlchemyStateStoreToken`, `AlchemyStateStoreEncryptionKey`) | One pair per Cloudflare account, in that account's Secrets Store. Any token on the account with Workers Scripts Edit and Secrets Store Read can read the bearer token, through a temporary edge-preview Worker. | Created by the state store's bootstrap run: dev's before the first dev deploy, production's later | Only by `alchemy state teardown --backend cloudflare`, which no committed command runs and `scripts/check-alchemy-usage.ts` refuses. **Neither can be rotated in place**: Alchemy generates each value once, when the store is created, and keeps it for the store's life: deploying the store creates each secret only when it is absent and never updates or deletes one (`src/StateStore/Deploy.ts` and `src/StateStore/Token.ts` in `@alchemy.run/cloudflare@2.0.0-beta.88`). A leaked bearer token therefore means replacing the store — teardown deletes its Worker, its state and both secrets; a new bootstrap; each stack redeployed with `--adopt` — and rotating every Worker secret its state held. The runbook is [[infrastructure-as-code#Replacing a state store]]. A leaver who ran Alchemy against the store on their own machine without `CI=true`, or with `CI=true` while holding the older cache, or who deployed or upgraded the store with `state:bootstrap` on `2.0.0-beta.84` or earlier, is one cause |
| Local caches of a state store's URL and bearer token (`~/.alchemy/profiles/<profile>/state-stores/cloudflare.json`, and the older `~/.alchemy/credentials/<profile>/cloudflare-state-store.json`) | A plain-text copy of the bearer token, with the store's URL and the account id, in the home directory of anyone who ran Alchemy against the store on their own machine without `CI=true`, or who ran it with `CI=true` while holding only the older file (`src/StateStore/State.ts:506-509` and `686-689` in `@alchemy.run/cloudflare@2.0.0-beta.88` write it only outside CI; the file is mode `0600`). Every committed Alchemy script sets `CI=true`, so none writes a token into it, even one that deploys or upgrades the store. But any run, `CI=true` included, copies an existing older file into the newer one when the newer is absent (`src/StateStore/CredentialsFile.ts:100-124`). Alchemy releases before `2.0.0-beta.84` wrote the older path; later ones copy it into the newer file and never delete it. Whoever can read either file can read every secret value in that account's state. A CI run on a fresh runner holds no older file and writes neither, and the runner is discarded after the job. | Written by the first such run on that machine | Delete both files. That removes these copies only; the token stays valid until the store is replaced |
| Copies of every deployed Worker secret inside Alchemy state | Alchemy writes each `Redacted` prop's value into state (`src/State/StateEncoding.ts:90-94` in `alchemy@2.0.0-beta.88`). Readable by anyone who holds that account's store bearer token, so by any token on the account with Workers Scripts Edit and Secrets Store Read. The dev account's state holds every dev Worker secret; production's holds none, since the production stacks upload no secret. | Written by each Alchemy deploy of a Worker | Only with that resource's state |

## Access lifecycle

### Granting

Pre-conditions to meet before we grant any production access:

1. Documented role per the matrix above (no "founder gets everything by default").
2. WebAuthn / hardware key enrolled on the system.
3. Acknowledged the security policy + this page (signature recorded).
4. PR opened modifying the quarterly matrix file.

### Reviewing

Quarterly cadence, calendar-driven:

1. Pull each system's user list.
2. Diff against last quarter's matrix.
3. Confirm each user still requires the access (manager attestation).
4. Revoke unused (>90 d) accounts unless attested.
5. Commit the new quarterly matrix file.
6. Note exceptions in `wiki/compliance/access-reviews/<YYYY>-<Q>.md` (public — the review record, not the contents).

### Revoking

Triggers:

1. Departure (immediate; same-day SLA).
2. Role change reducing scope (within 7 days).
3. Inactivity >90 d unless attested.
4. Suspected compromise (immediate; rotate keys).

Revocation checklist per leaver:

- [ ] GitHub org member removed
- [ ] All personal access tokens / OAuth apps revoked
- [ ] Cloudflare account removed
- [ ] Ran `state:check` or `state:bootstrap` on their own machine against either account? Treat that account's state store bearer token as leaked: replace the store and rotate the Worker secrets its state holds ([[infrastructure-as-code#Replacing a state store]]). Removing them from Cloudflare does not revoke it: the store checks the bearer token, not account membership
- [ ] Grafana Cloud user removed
- [ ] Database direct-access credential rotated (everyone, not just leaver)
- [ ] SSH keys removed from any bastion
- [ ] Tailscale node removed
- [ ] Slack / comms removed
- [ ] WebAuthn / step-up tokens for any in-product admin role revoked
- [ ] Calendar review: any `wiki/compliance/access-matrix/...` updates needed before next quarter

## Internal admin actions on user data

When an operator queries or modifies production user data, the action
must be:

1. **Necessary** — for support, security, or legal reasons; not curiosity.
2. **Logged** — to a tamper-evident audit log (planned: `admin_actions` table with append-only constraint + Grafana log mirror).
3. **Attributable** — keyed to the operator's account, not a shared service account.
4. **Reviewable** — quarterly sample by a second reviewer.

This is informal today; the `admin_actions` table is on the backlog.

The Musubi support inbox follows these rules in its own database before its
first production release: an answer, a close, a delete and a cleared alert each
write a record of the action, the ticket or limit, the time and the operator, in
the same batch, with none of the ticket's words ([[support]]).

## Service-account hygiene (ARC)

ARC tokens are S2S only; no human ever holds one. Rotation is automatic
(see [[arc-tokens]]). Per service account:

- One private key ever in use; rotated every 24 h with overlap window. osn-api
  holds one per isolate, which lives four hours and is replaced after two.
- Public keys distributed via JWKS, the `service_account_keys` table, or, for
  osn-api's calls to the apps, `arc_outbound_keys`.
- `allowedScopes` enforced at issuer + verifier sides.
- Revoking a registered key (`DELETE /graph/internal/service-keys/:keyId`) is
  immediate in the process that runs it, which calls
  `evictPublicKeyCacheEntry(kid)`; other processes refuse it once their cached
  copy lapses, within the cache TTL (300 s by default). Revoking one of
  osn-api's published keys is a delete of its `arc_outbound_keys` row, which
  apps honour within five minutes: osn-api answers a key for a minute from
  when it read it, and an app keeps it four from when it asked; an app on the
  earlier code reads the whole list fresh and keeps a key five.

## Service bindings

A service binding lets one Worker call another Worker's entrypoint class
inside the same Cloudflare account. It carries no caller identity: the grant
is the entrypoint, and every method that class serves is a method the bound
Worker can call. The targets are named in
[`service-targets.ts`](../../shared/infra/src/service-targets.ts), and each
stack's declaration binds them.

| Caller (binding) | Target and entrypoint | Tiers | Methods | What the caller can change |
|---|---|---|---|---|
| osn-api (`BILLING`) | billing-api-cire, `BillingErasure` | none yet: englishstreetventures/osn#2773 binds it across stacks on dev, investigation stages and production | `forget` alone | Deletes the Stripe customer and the billing rows of any customer reference, from any issuer. osn-api calls it only for an organisation it has deleted ([[account-deletion#Organisation billing]]) |
| cire-api (`BILLING`) | billing-api-cire, `BillingService` | dev and investigation stages; production binds none yet | `check`, `status`, `checkout`, `portal`, `catalogue`, `forget` | Reads any organisation's entitlement and subscription, starts a Checkout or billing-portal session for it, and can forget it. cire-api calls every method but `forget`, and its billing routes check the caller's role in the organisation first ([[cire-vendor-billing]]) |
| osn-api (`AI`) | musubi-ai, `AiAccount` | dev and investigation stages; production binds none | `openWallet`, `approve`, `lend`, `changeLimit`, `endPermission`, `usage`, `exportRows`, `forget`, `tidy`, `health` | Opens, reads and deletes any wallet, and approves a product or lends from one, by its id; reads the calls, the free use and the included funds of any profile, and forgets the profile. It cannot add money: no entrypoint serves that. osn-api calls `openWallet` and `approve` from its operator route on dev, and `exportRows`, `forget`, `tidy` and `health` ([[ai-worker]]) |
| osn-api (`SUPPORT`) | musubi-support, `MusubiSupport` | dev and investigation stages; production binds none | `open`, `openSignedOut`, `list`, `read`, `writeAgain`, `close`, `unread`, `status`, `exportRows`, `forget`, `tidy`, `health` | Opens, reads, writes on and closes the Musubi tickets of any profile it names, and reads and deletes the tickets of any profile in **every** product (`exportRows`, `forget`). osn-api calls `exportRows` for an account export, `forget` for a profile that is gone, `tidy` and `health` ([[support#Who calls it]]) |
| cire-api (`AI`) | musubi-ai, `CireAi` | dev alone; no investigation stage of the cire stack binds it, nor production | `run`, `whoPays`, `setIncluded`, `endAccess` | Runs a call for any profile and group it names, which whoever pays for them is charged for; sets a group's included AI, ends its loans and forgets it, at most 200 loans and 200 groups a call. It cannot open, read, approve or add money to a wallet, and is never given a wallet's id. cire-api calls `run` from its operator route on dev, `endAccess` when a seat goes or a wedding is purged ([[ai-worker#Who calls it]]) |
| cire-api (`SUPPORT`) | musubi-support, `CireSupport` | dev alone; no investigation stage of the cire stack binds it, nor production | `open`, `openSignedOut`, `list`, `read`, `writeAgain`, `close`, `unread`, `status`, `raiseLimit`, `limit`, `forgetPeople`, `forgetSubjects` | Opens, reads, writes on and closes the Cire tickets of any profile it names, deletes them, and takes a wedding or a listing off every Cire ticket that names it. It cannot reach a Musubi ticket. cire-api calls the first group but `openSignedOut` and `status` for the person signed in to a portal, and never for a co-host, and those two for someone with no session, whose ticket names no profile; all of those routes stay closed until `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. It calls `forgetPeople` and `forgetSubjects` when a person's Cire data or a wedding goes, open or not ([[support#Who calls it]]) |

A method added to an entrypoint is a new grant to every Worker bound to it:
the pull request that adds it changes this table, and the quarterly review
([[#Reviewing]]) reads the table with the rest of the matrix.

## Cire access expectations

Cire's guest DB (Cloudflare D1) and `cire-sheets` R2 bucket hold guest PII
including special-category dietary free-text (see [[data-map]]). They are a
**separate** data store from `osn/db`, so operator access is a distinct
grant in the matrix above. Expectations:

- **No standing access.** Operators query cire D1 / R2 only for support,
  security, or a request answered by hand: what the account export does not
  yet carry, a host's emailed request, or help an owner asks for with a
  guest's request (see [[dsar#Cire (wedding-invite) data]]);
  each access is necessary, logged, attributable, and reviewable per
  "Internal admin actions on user data" above.
- **Guest claim codes are credentials.** `families.public_id` is treated as
  a secret (redacted in logs), not a public identifier — do not paste
  codes into tickets or logs.
- **The wedding owner is not an operator.** Organiser access to their own
  wedding is in-product authz (OSN JWT → the `weddingOwner()` /
  `weddingEditor()` / `weddingMember()` role gates), not console access; it
  grants no visibility into other weddings.
- **Co-host roles are least-privilege in-product grants.** Only a wedding's
  owners may seat other OSN accounts (`wedding_hosts.role`: another `owner`, an
  `editor` for module writes, a `viewer` for read-only, or a `helper`, refused
  every gate on the guest data and given only the day's run sheet, behind
  `weddingRunSheet()` and Gold — `GET …/run-sheet`, and the same read as a file,
  `GET …/run-sheet.csv`, both narrowed on the server to
  their scope ([[cire-run-sheet]])), change a role or
  revoke someone else's seat; any co-host, a `helper` included, may give up
  their own (`DELETE /hosts/me`, which takes no profile id and so reaches no
  other seat), and an unknown/corrupted stored role degrades to `helper`, the
  narrowest, never upward. A helper's reach within their role is a second grant,
  and an owner's alone: `wedding_hosts.run_sheet_scope` is `own`, the tasks they
  hold, unless an owner widens it to `full`, every task and who is doing each one,
  behind a confirmation (`PUT …/hosts/:osnProfileId/run-sheet-scope`). Every new
  helper starts at `own`, and any role change other than helper to helper resets
  it to `own` in the same statement, so a widened helper moved away and back
  does not come back widened. See [[cire-auth#The run-sheet scope]]. Two controls
  bound who holds access: seats are capped per wedding below the list's read
  ceiling, so an owner's view of who holds access can never silently truncate;
  and each row records `added_by_osn_profile_id`, surfaced in the panel, so an
  owner can see which seats they did not create. **Residual, and accepted rather
  than solved:** a new seat is live immediately and the owner is not notified.
  See the roles capability matrix in [[cire-auth]].
- **Vendor claims are confirmed by an operator, never by the claim link.**
  A cire organiser chooses the address a directory claim link goes to, so a
  redeemed link only records a pending claim (`directory_vendors.review_*`).
  An operator confirms or rejects it with
  `scripts/cire-vendor-claim-review.ts`, a dry run until `--apply`, which
  writes to the production cire D1 under the operator's own Cloudflare login
  (the "Cire Cloudflare D1" grant above) and reads the claimant's
  organisation from the OSN D1. Each confirm or reject is an admin action on
  user data: record it per "Internal admin actions on user data" above.
  Procedure and checks: [[cire-vendors#Operator review of claims]].

## Project changes required

1. **Quarterly access matrix** — first cycle: 2026-Q3 (also in [[soc2]]).
2. **Quarterly access review** — first cycle: 2026-Q3.
3. **`admin_actions` audit log** — append-only constraint + Grafana mirror.
4. **GitHub org hardening** — required hardware-key MFA, signed commits, branch
   protection, codeowners on prod paths. **Partly done (2026-08-30):**
   `.github/CODEOWNERS` now names an owner for the paths that decide whether a
   guard runs at all — `/.github/`, `scripts/`, `bunfig.toml` and
   `package.json` (all three unanchored, so a `scripts/` directory, a
   `bunfig.toml` or a workspace manifest matches at any depth),
   `/oxlintrc.json`, `/lefthook.yml`, `/.gitleaks.toml`, `/bun.lock`, `/.bun-version` and
   `/tools/oxlint/**`. Branch
   protection is ruleset `13921406` on `englishstreetventures/osn` (active: pull request
   required, linear history, no deletion, no force-push, `CI` and
   `Require changeset`, `Migration history` and `Secret scan` as required status checks).
   **Secret scanning:** the `Secret scan` job runs the scanner and reads the
   policy from `origin/main`, so a pull request cannot switch its own scan off by
   editing those files. It can still edit the workflow file that runs the job; the
   same ruleset gap below leaves that to a reviewer.
   **Still open, and the honest state of the control:** that ruleset sets
   `required_approving_review_count: 0` and `require_code_owner_review: false`,
   because there is one maintainer and a review requirement nobody else can
   satisfy would only block every merge. So CODEOWNERS routes a review request
   today; it does not gate a merge. Also still open: the five production
   topology files (`cire/api/wrangler.toml`, `osn/api/wrangler.toml`,
   `pulse/api/wrangler.toml`, `zap/api/wrangler.toml`,
   `cire/invites/wrangler.jsonc`) are owned by the same patterns but under the
   same un-enforced review; required hardware-key MFA and required signed
   commits are org-level settings and are not set. Both of those, and turning
   code-owner review back on, land when a second maintainer does.
5. **Tailscale or equivalent bastion** — for direct DB access; no public DB endpoint (decision: bastion vs read-replica vs CLI proxy).
6. **Departure runbook** — checklist above formalised.
