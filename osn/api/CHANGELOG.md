# @osn/osn

## 3.72.2

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @osn/db@0.38.1
  - @shared/coordination@0.1.15
  - @shared/crypto@0.20.13
  - @shared/db-utils@0.16.6
  - @shared/observability@0.30.11
  - @shared/email@0.30.1

## 3.72.1

### Patch Changes

- Updated dependencies [8f1d75f]
  - @shared/turnstile@0.3.0

## 3.72.0

### Minor Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.

### Patch Changes

- Updated dependencies [f3a09a5]
  - @osn/db@0.38.0
  - @shared/crypto@0.20.12

## 3.71.8

### Patch Changes

- fa7d111: The `cire-soft-shapes`, `cire-window-sizes` and `guests-speed` flows wait for a recorded reply to land, by the focus it gives back, before they go on. `cire-soft-shapes` records its reply on a seeded event and reads the badge in that guest's own row. `guests-speed` times a reply that no question stops. The local API servers and the suite's stand-ins hold an idle connection for 255 seconds, up from Bun's ten, so a request that reuses one after a short pause no longer meets `ECONNRESET`.

## 3.71.7

### Patch Changes

- 2abc668: GET /health/support says whether the Musubi support Worker reads its database, and the six-hourly run has it delete old tickets and send waiting emails. GET /health/ai and GET /health/support log the reason `defect` for a fault in osn-api's own code.
- Updated dependencies [2abc668]
- Updated dependencies [2abc668]
  - @shared/email@0.30.0
  - @shared/observability@0.30.10
  - @shared/crypto@0.20.11

## 3.71.6

### Patch Changes

- 2af6a19: Every sign-in to Cire, from the host portal, the vendor portal or an invitation, asks for a musubi sign-in made in the last 12 hours. Someone whose sign-in is older signs in to musubi again. `beginLogin` takes a `maxAge`, and `completeLogin` checks the ID token's `auth_time` against it.

## 3.71.5

### Patch Changes

- Updated dependencies [29f3a9b]
  - @shared/email@0.29.0

## 3.71.4

### Patch Changes

- Updated dependencies [f5a355c]
  - @shared/email@0.28.6

## 3.71.3

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/coordination@0.1.14
  - @shared/crypto@0.20.10
  - @shared/db-utils@0.16.5
  - @shared/email@0.28.5
  - @shared/observability@0.30.9
  - @shared/rate-limit@0.4.8
  - @osn/db@0.37.2

## 3.71.2

### Patch Changes

- 1146287: Signing out everywhere else, changing the account's email and disowning a recovery end the account's sessions in each app that keeps its own, through one helper. Pulse's leave sweeps delete expired web sessions.

## 3.71.1

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4
  - @osn/db@0.37.1
  - @shared/crypto@0.20.9

## 3.71.0

### Minor Changes

- 55103a1: osn-api uses the Musubi AI Worker on dev, where its flag is now on. osn-api keeps a random wallet id for each account that opens one, adds the person's Musubi AI data to their export (2,000 calls a page, at most 40,000), and tells the Worker to forget every deleted wallet and profile, from a queue it sends until the Worker answers. An operator's route, on dev and local alone, opens a wallet and approves Cire to spend from it, and `musubi/ai/scripts/dev-ledger.ts` adds credits to it and reads what a call cost. The sweep of rotated sessions deletes at most 8 chunks a run where no limit is set, as on dev.

### Patch Changes

- Updated dependencies [55103a1]
  - @osn/db@0.37.0
  - @shared/crypto@0.20.8

## 3.70.0

### Minor Changes

- a0d8ccf: Signing in to an app with several profiles asks which one to use. `/authorize` lists the profiles, with the main one marked and, when the app is already on for two or more, "Show other profiles" for the rest; Continue goes straight to the app when it needs no consent. `GET /authorize/context` answers with `mainProfileId`, `chooseProfile` and `readyProfileIds`, and `POST /authorize/decision` takes `consentShown` and refuses with `consent_required` when a consent screen is needed after all. Settings' Connected apps lists each profile's apps under that profile.

## 3.69.0

### Minor Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @osn/db@0.36.0
  - @shared/observability@0.30.9
  - @shared/crypto@0.20.7
  - @shared/email@0.28.4

## 3.68.6

### Patch Changes

- Updated dependencies [3a936ac]
  - @shared/email@0.28.3

## 3.68.5

### Patch Changes

- Updated dependencies [eb8817e]
  - @shared/email@0.28.2

## 3.68.4

### Patch Changes

- 9081f85: The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.
- Updated dependencies [9081f85]
  - @shared/observability@0.30.8
  - @shared/crypto@0.20.6
  - @shared/email@0.28.1

## 3.68.3

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @shared/email@0.28.0
  - @shared/observability@0.30.7
  - @shared/crypto@0.20.5

## 3.68.2

### Patch Changes

- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @shared/db-utils@0.16.3
  - @osn/db@0.35.2
  - @shared/crypto@0.20.4

## 3.68.1

### Patch Changes

- Updated dependencies [341325e]
  - @osn/db@0.35.1
  - @shared/coordination@0.1.13
  - @shared/db-utils@0.16.2
  - @shared/observability@0.30.6
  - @shared/openapi-tools@0.2.1
  - @shared/rate-limit@0.4.7
  - @shared/turnstile@0.2.47
  - @shared/crypto@0.20.3
  - @shared/email@0.27.7

## 3.68.0

### Minor Changes

- 2c307d0: An account's oldest profile is its main profile, for good. Musubi marks it "Main profile" in Settings and in the account menu, and lists it first. No one can change which profile is main, and no one can delete a single profile for now: the Delete button is gone, `POST /profiles/:profileId/default` is removed, and `POST /profiles/delete` answers 409 `profile_delete_unavailable`. `GET /profiles/list` names the main profile as `mainProfileId`, and `@osn/client` exposes it. When an operator's replay after a database restore deletes a profile again, the profile's app consents and authorization codes go with it, and Cire deletes the guest links it made. If the account's consent to Cire named that profile, Cire also signs out the account's other profiles. A new profile is always younger than every other on its account, and creates sent together never take an account past its profile cap. When a profile is deleted while an app signs in as it, `GET /authorize` answers as for the account's current consent, or for none, and `POST /authorize/decision` answers 400 `invalid_request`. Cire refuses a revoke that names both an account and what becomes of a profile's guest links with 400 `invalid_request`.

### Patch Changes

- Updated dependencies [2c307d0]
  - @osn/db@0.35.0
  - @shared/observability@0.30.5
  - @shared/crypto@0.20.2
  - @shared/email@0.27.6

## 3.67.1

### Patch Changes

- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0
  - @shared/coordination@0.1.12
  - @shared/crypto@0.20.1
  - @shared/db-utils@0.16.1
  - @shared/email@0.27.5
  - @shared/observability@0.30.4
  - @shared/rate-limit@0.4.6
  - @osn/db@0.34.8

## 3.67.0

### Minor Changes

- d5258a4: Add post-quantum algorithm agility (RFC 9964 `AKP` / `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) across `@shared/crypto`, `@shared/osn-auth-client`, `@osn/api`, and `@zap/api` while keeping the default verifier allowlist at `["ES256"]`; retire the unpaginated full-list fallback on `GET /.well-known/arc-jwks.json` (requiring `?kid=`); raise `EMAIL_VERIFICATION_TOKEN_MAX` to 20480 with `AKP` support; and make WebAuthn `supportedAlgorithmIDs` configurable via `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS`.

### Patch Changes

- Updated dependencies [d5258a4]
  - @shared/crypto@0.20.0

## 3.66.13

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @osn/db@0.34.7
  - @shared/crypto@0.19.2
  - @shared/observability@0.30.4
  - @shared/email@0.27.4

## 3.66.12

### Patch Changes

- 805e158: The identity API and its database package read time through `Temporal` from `@shared/temporal` instead of `Date`. In `@osn/api` every moment is a `Temporal.Instant` and every length a `Temporal.Duration`, built by `src/lib/clock.ts`; length constants drop their unit suffix (`ROTATION_GRACE`, `RECOVERY_COOLDOWN`). Columns, JSON bodies, JWT claims, cookies and coordination-store values keep the same bytes. A set `OSN_ACCESS_TOKEN_TTL` that is not a whole number of seconds above 0 stops osn-api's boot with an error naming it, as `OSN_REFRESH_TOKEN_TTL` already did; unset or blank still means 300 seconds. `@osn/auth-ui`'s link-lockout contract test reads the renamed constants.
- Updated dependencies [805e158]
  - @osn/db@0.34.6
  - @shared/crypto@0.19.1

## 3.66.11

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/crypto@0.19.0
  - @shared/db-utils@0.16.0
  - @shared/email@0.27.3
  - @shared/coordination@0.1.11
  - @shared/rate-limit@0.4.5
  - @shared/observability@0.30.3
  - @osn/db@0.34.5

## 3.66.10

### Patch Changes

- Updated dependencies [cf13059]
  - @shared/email@0.27.2

## 3.66.9

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @osn/db@0.34.4
  - @shared/coordination@0.1.10
  - @shared/db-utils@0.15.4
  - @shared/observability@0.30.2
  - @shared/crypto@0.18.12
  - @shared/email@0.27.1

## 3.66.8

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.
- Updated dependencies [bf774ad]
  - @shared/coordination@0.1.9

## 3.66.7

### Patch Changes

- 4b658f8: Access tokens are signed and verified with the algorithm of the configured key: ES256 for the P-256 keys production loads, EdDSA for an Ed25519 key. At startup osn-api refuses a JWT key pair whose public key does not verify a signature from its private key. Adds a tear model test of refresh-token rotation (`bun run --cwd osn/api test:tear`).

## 3.66.6

### Patch Changes

- deaf98f: The E2E suite and `bun run dev:cire` run Cire's real billing Worker against a local Stripe in place of a hand-written stand-in. The local cire-api and osn-api take a `*.localhost` origin for `BILLING_HTTP_URL`.

## 3.66.5

### Patch Changes

- 152114f: Changing a Musubi account's email now reaches cire: osn-api asks cire-api to end the account's cire sessions and drop the old address from its guest links, and the next cire sign-in stores the new one. The change also deletes the account's OIDC authorization codes in flight, as signing out everywhere else does.

  A retry of an email change whose change is already stored is answered with the new address at every step that could refuse it, and asks cire again.

  Deleting one profile of an account ends that profile's cire sessions too, with `profile_deleted` as the `trigger` of `osn.auth.cire_session.revocations`, and so does a replay of osn-api's deletion records that deletes the profile again. The profile's guest links go to the profile the account last signed in to cire with and keep their address.

  Every request that ends cire sessions is sent up to twice more when cire fails, times out or answers 5xx, and `osn.auth.cire_session.revocations` counts each profile's last answer, with `email_changed` a new `trigger`. The tries of one request carry one random `requestId`, and cire acts on one of them alone, so a cire sign-in made in between stands. A run, its profile lookup included, stops after 25 seconds and counts one `timeout`.

  Neither a revoke nor a sign-in writes a guest link that already holds the address it would leave there.

  A cire sign-in must begin after its profile's last revoke. cire keeps the latest time it was asked, whatever order the requests arrive in, for an hour, and a sign-in that came back to cire by then makes no session and stores no address; `cire.organiser_session.created` counts it as `revoked`.

## 3.66.4

### Patch Changes

- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.

## 3.66.3

### Patch Changes

- Updated dependencies [6437210]
  - @shared/db-utils@0.15.3
  - @osn/db@0.34.3
  - @shared/crypto@0.18.11

## 3.66.2

### Patch Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

- Updated dependencies [29ffbe2]
  - @shared/email@0.27.0

## 3.66.1

### Patch Changes

- Updated dependencies [cf828a6]
  - @shared/observability@0.30.1
  - @shared/crypto@0.18.10
  - @shared/email@0.26.3

## 3.66.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- 8890164: The four routes whose JSON body may be absent (`POST /totp/enroll/begin`, `DELETE /totp`, `DELETE /passkeys/:id`, account restore) take `parse: [parseOptionalJson, "application/json"]`, so an empty body still reaches the handler as `{}` and the OpenAPI document keeps their `application/json` request body. `GET /dev/login` refuses a `secret` query parameter itself. `GET /account/deletion-preview` and `DELETE /account`'s 409 send their large bodies without Elysia's response normalising, whose cost grows with the body.
- Updated dependencies [8890164]
- Updated dependencies [8890164]
  - @shared/observability@0.30.0
  - @shared/openapi-tools@0.2.0
  - @shared/crypto@0.18.9
  - @shared/email@0.26.2

## 3.65.0

### Minor Changes

- 9c5eccf: Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.

## 3.64.2

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @shared/crypto@0.18.8
  - @shared/observability@0.29.1
  - @osn/db@0.34.2
  - @shared/email@0.26.1

## 3.64.1

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @osn/db@0.34.1
  - @shared/crypto@0.18.7
  - @shared/db-utils@0.15.2

## 3.64.0

### Minor Changes

- 914df0d: An admin invites a member instead of adding one: the invited profile joins only when it accepts, by `POST /organisations/:handle/invite-accept`, or declines. Any member but the owner can leave, and the owner can offer the organisation to another member, which moves it only when they accept. `POST /organisations/:handle/members/:profileHandle` is gone. A pending invite stands only while its sender could still send it, so removals, demotions, leaving, changes of owner, blocks, profile deletions and erasure requests delete the invites they cover in the same batch. Invites expire after 30 days and a retention sweep deletes them. `GET /organisations/:handle` sends its owner the standing ownership offer as `offer`, and the offer route answers 201 with the offer it wrote. A sender whose account is pending deletion writes no invite or offer. The account export gains an `organisation_invites` section, which names the other party of each invite by handle, and the deletion preview counts the invites a deletion would drop (`pending_invites`).

### Patch Changes

- Updated dependencies [914df0d]
- Updated dependencies [914df0d]
- Updated dependencies [914df0d]
  - @osn/db@0.34.0
  - @shared/email@0.26.0
  - @shared/observability@0.29.0
  - @shared/crypto@0.18.6

## 3.63.8

### Patch Changes

- 619b403: Cancelling an account deletion puts back each profile's display name by the display-name rule: none for a name the rule refuses, and for one it accepts the trimmed name, or none for a name of spaces.

## 3.63.7

### Patch Changes

- 0c23f92: App enrolments: an account holds at most one open row per app. A migration closes all but the earliest open row of each account and app, then makes `app_enrollments_active_idx` a partial unique index; two joins at once open one row, and a leave closes every open row of the account in that app. A leave while the account's deletion is pending stays in force after a cancel, and the leave counter counts the rows a leave closed.
- Updated dependencies [0c23f92]
  - @osn/db@0.33.7
  - @shared/crypto@0.18.5

## 3.63.6

### Patch Changes

- fe07abc: Deleting an organisation now erases its billing. Every statement that deletes an organisation (the owner's delete, a decline with no one to pass to, and the owner's hard delete) queues the forget of its billing in the same batch, in the new `organisation_billing_forgets` table. osn-api then calls the billing Worker's `forget` for each queued organisation over a new `BILLING` service binding, in the background after the delete and on every cron run after the hard-delete sweep, and deletes the row only when the Worker answers `ok: true`; any other answer, a failure or a timeout leaves it for the next pass. A pass sends at most 8, 2 of them kept for rows that failed before; the cron makes another pass while the last was full and the Worker cleared at least one, up to `OSN_BILLING_FORGET_MAX_PASSES` (unset: 1; production sets 3). A deletion of an id still queued queues it again, and a pass clears and stamps only the rows it read, so a re-queue during a pass stays queued. An answer outside the contract is logged as `answer_outside_contract`, never the answer itself. The reference is `OSN_ISSUER_URL`'s origin and the organisation id, as cire-api builds it. The billing Worker serves `forget` alone on a new `BillingErasure` entrypoint, which the musubi stack binds to osn-api on dev and production; `BILLING_ERASURE` in `@shared/infra` names it, and the secret inventory forbids osn-api's `BILLING_HTTP_URL`, the Bun server's loopback stand-in, on both tiers. The account-deletion law set proves that a deleted organisation holds no billing at the Worker or has its forget queued, and the E2E suite's billing stand-in answers `forget`: the `musubi-org-detail` flow deletes an organisation that holds a subscription and checks the stand-in then refuses to bill it.
- Updated dependencies [fe07abc]
  - @osn/db@0.33.6
  - @shared/crypto@0.18.4

## 3.63.5

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/coordination@0.1.8
  - @shared/crypto@0.18.3
  - @shared/db-utils@0.15.1
  - @shared/email@0.25.1
  - @shared/observability@0.28.4
  - @shared/openapi-tools@0.1.12
  - @shared/rate-limit@0.4.4
  - @shared/turnstile@0.2.46
  - @osn/db@0.33.5

## 3.63.4

### Patch Changes

- df6ab6c: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [df6ab6c]
  - @osn/db@0.33.4
  - @shared/crypto@0.18.2

## 3.63.3

### Patch Changes

- 1e5375f: An account deletion request that lands while a cancel, a hard delete or another deletion request of the same account is still running on bun:sqlite now writes nothing and is refused, instead of recording the redacted profiles as what a cancel puts back, or failing with a database error and keeping its deletion record. Its job is written only while the account has no tombstone and no job, every later statement only while that job stands, and the answer comes from the tombstone it wrote. A cancel deletes the job only while the account is tombstoned, so it never takes the job of a deletion request still part way. A cancel reopens at most one app enrolment per app, the earliest its restore record names, where two closed at the deletion's time would both have reopened.

## 3.63.2

### Patch Changes

- ff2d5cc: `@shared/db-utils` adds `@shared/db-utils/replay-engine` (`runReplayCall`, `checkReplayWindow`, `ReplayWindowChanged`), the one loop a product's deletion replay runs a call through. osn-api's and zap-api's replays run on it, and their routes answer the same.
- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0
  - @osn/db@0.33.3
  - @shared/crypto@0.18.1

## 3.63.1

### Patch Changes

- Updated dependencies [a83dff2]
  - @shared/email@0.25.0

## 3.63.0

### Minor Changes

- b8fc677: osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.

### Patch Changes

- Updated dependencies [b8fc677]
  - @shared/crypto@0.18.0
  - @osn/db@0.33.2

## 3.62.2

### Patch Changes

- bffe977: Restoring a Pulse leave now tells osn-api the account is back, so its Pulse enrolment opens again. Leaves, restores and onboarding write the account's one row in the new `pulse_enrollment_notices` table, in the batch of the change; the latest ask replaces the last, so a stale leave can no longer land after a restore's join. Each ask is sent at once, and every send reads the row just before calling osn-api; the enrolment calls abort their request after 10 seconds. An ask settles only when osn-api answers a call made 15 minutes or more after it, which the six-hourly sweep makes, so onboarding's join now gets retries too. When the row turns to the other state during a call, its ask is sent once more after that ask's own call has had its timeout. A leave ask goes with the account's last leave job, and one the hard delete's own statement deleted before it settled counts as `abandoned` on the new `pulse.enrollment.notice.outcome` counter, which replaces `pulse.account.deletion.enrollment_notify` and `pulse.onboarding.enrollment_notify`. A notice sweep that cannot read its asks is logged, and the hard delete runs anyway. `pulse_deletion_jobs.enrollment_notify_done_at` is dropped. `POST /account/restore` still answers only `{ cancelled }`, and answers `cancelled: false` when the hard delete or the deadline took the job first. Completing onboarding for an account Pulse has erased stores nothing and answers 401. The account export carries the account's notice as a `pulse.enrolment` section (`state`, `requestedAt`, `sentAt`, no id), which osn-api's export header now lists. `@shared/db-utils` adds `commitBatchResults`, which commits like `commitBatch` and answers each statement's result. The `pulse-event-rsvp` E2E flow checks that onboarding and a restore each open the account's enrolment at osn-api.
- Updated dependencies [bffe977]
  - @shared/db-utils@0.14.1
  - @osn/db@0.33.1
  - @shared/crypto@0.17.17

## 3.62.1

### Patch Changes

- Updated dependencies [97a6ea2]
  - @shared/coordination@0.1.7

## 3.62.0

### Minor Changes

- 9c34059: After a D1 Time Travel restore, the operator can apply each product's deletion records again. osn-api and zap-api each gain `POST /internal/deletion-records/replay`, behind their own optional secrets `OSN_DELETION_REPLAY_SECRET` and `ZAP_DELETION_REPLAY_SECRET` (off while unset or under 32 characters). The replay reads the records from a minute before the restore point to the minute the restore finished and applies what each says was done, bounded to the ids it lists; anything it cannot settle goes to an operator list in the product's private bucket. Answers carry counts only.

  osn-api holds every deletion job that stood at the restore point: `deletion_jobs` gains `replay_hold` and `replay_since`, the fan-out and hard-delete sweeps skip a held job, and only the operator releases one, by its key. The cron also skips both deletion sweeps while `sweep/stop` sits in `osn-deletion-records`.

  `@shared/db-utils` adds `./deletion-replay`: the window, cursor, operator lists and sweep stop. A withdrawal's record that lands after its write timed out now stays, unless the database refused the withdrawal. `@shared/infra` lists the two secrets as optional production secrets; `@musubi/infra` and `@zap/infra` name them as unset on dev.

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0
  - @osn/db@0.33.0
  - @shared/crypto@0.17.16

## 3.61.6

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0
  - @osn/db@0.32.4
  - @shared/crypto@0.17.15

## 3.61.5

### Patch Changes

- 15894a1: Route tests now check that rejecting a cross-device sign-in refuses a caller with no access token (401) and a wrong secret (400), and that the request stays pending after either.

## 3.61.4

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @osn/db@0.32.3
  - @shared/coordination@0.1.6
  - @shared/crypto@0.17.14
  - @shared/db-utils@0.12.1
  - @shared/email@0.24.6
  - @shared/observability@0.28.3
  - @shared/openapi-tools@0.1.11
  - @shared/rate-limit@0.4.3
  - @shared/turnstile@0.2.45

## 3.61.3

### Patch Changes

- Updated dependencies [c621f31]
  - @osn/db@0.32.2
  - @shared/crypto@0.17.13

## 3.61.2

### Patch Changes

- 82a26f8: Source comments state what the code does now. The passkey routes' header says a rename needs a step-up token, as the handler already requires, and that delete takes `passkeyDeleteAllowedAmr` (passkey-only by default). The TOTP module's header names its recovery role beside step-up. The graph and organisation routes no longer call `makeSafeError` `FiberFailure`-aware. Review-finding tags and plan codes are gone from comments under `src/`, and so is the history wording in the comments this change touches. No behaviour changes.

## 3.61.1

### Patch Changes

- Updated dependencies [3615bbc]
  - @shared/db-utils@0.12.0
  - @osn/db@0.32.1
  - @shared/crypto@0.17.12

## 3.61.0

### Minor Changes

- f38fae5: osn-api gains `POST /internal/display-names/normalise`, the operator's run that applies the display-name rule to names stored before it: it trims a name with spaces at either end and stores none for a name of spaces or one the rule refuses, one page of profiles a call, and answers counts alone. Its bearer is `OSN_CHANGE_NOTICE_SECRET`, and it keeps its place in the new `display_name_sweeps` table. The rule moves to `@osn/db/display-name`, which osn-api and both seeds apply, and a seed refuses a name the rule would change. The secret's descriptions in the inventory and the musubi stack's tests name the new route.

### Patch Changes

- Updated dependencies [f38fae5]
  - @osn/db@0.32.0
  - @shared/crypto@0.17.11

## 3.60.3

### Patch Changes

- 4ab5c1f: The auth store test checks for the birthdate without the random digests and expiry, so a digest that holds `1990` no longer fails it.

## 3.60.2

### Patch Changes

- 164012f: A local bun:sqlite write now waits up to five seconds (`LOCAL_SQLITE_BUSY_TIMEOUT_MS`) for another process's read lock instead of failing at once with `database is locked`, which made osn-api answer pulse-api's key registration with a 500 during E2E boot. Every 500 from osn-api's `/graph/internal/*` routes now writes one error line, `graph internal route failed`, naming the route's pattern and the failure's classes and code, never the request or the error's text; the scopes renewal's line takes the same message and adds `service_id`. `register-service` answers 409 `kid_revoked` when the key it registers is revoked while the registration runs.
- Updated dependencies [164012f]
  - @shared/db-utils@0.11.2
  - @osn/db@0.31.5
  - @shared/crypto@0.17.10

## 3.60.1

### Patch Changes

- 16d3b12: A profile create past the account's cap says so. `POST /profiles/create` answers an account at its cap with `400 { error: "profile_limit_reached" }`, for any well-formed, unreserved handle and valid display name; every other `400` from the route stays `invalid_request`. `@osn/client` adds the code to `OsnApiErrorCode` with the sentence "You've reached this account's limit of profiles.". `@osn/auth-ui`'s `CreateProfileForm` shows the sentence without marking the handle invalid. Musubi's `DESIGN.md` describes the sheet's refusal.

## 3.60.0

### Minor Changes

- 1619320: A profile's display name can be changed from Musubi's Settings, and every route that takes one holds it to one rule.

  - `@osn/api`: `PATCH /profiles/:profileId` with `{ display_name }` changes the display name of a profile of the caller's account and answers `{ profile }` as it now stands. Another account's profile and one that does not exist both get `400 invalid_request`, as does one whose account's deletion begins while the request runs; a token of an account whose deletion is already pending gets `401`. It is rate limited per IP, ten a minute. Profile create, the new route and sign-up's `/register/begin` refuse a display name over 100 characters with `422`, and one that holds a hidden or control character, stacks eight or more marks on a letter or shows nothing with `400`, and store it trimmed, with none for a name of spaces.
  - `@osn/client`: `updateProfile(profileId, { displayName })` on the auth service, and on `useAuth()`, which writes the answer into `profiles()` in place, keeping the cap; a list that was out when a rename landed is listed again rather than shown. `DISPLAY_NAME_MAX_LENGTH` is the bound.
  - `@musubi/social`: "Edit name" on Settings' Profile tab changes the display name in place; the new name shows at once in the card, the account menu and the profile list.
  - `@shared/observability`: `ProfileCrudAction` gains `"update"` and `AuthRateLimitedEndpoint` gains `"profile_update"`.
  - `@tools/lab`: the auth-ui stories' auth values carry `updateProfile`.

### Patch Changes

- Updated dependencies [1619320]
  - @shared/observability@0.28.2
  - @shared/crypto@0.17.9
  - @shared/email@0.24.5

## 3.59.2

### Patch Changes

- da2ce98: Pulse records an event's or series' creator name from osn-api at creation, and a web session's claims carry no display name. The session probe asks osn-api for the profile's handle, name and avatar again once the stored ones are five minutes old (`pulse_web_sessions.profile_checked_at`, a new nullable column). Pulse's profile-display lookup keeps only the entries of osn-api's answer that carry a string id and handle, and aborts its request on a timeout. osn-api's example env sets `OSN_ACCESS_TOKEN_TTL=300`, the value every deployed tier already uses.

## 3.59.1

### Patch Changes

- 0ca7310: A comment in `client-links.ts` names the production operator's `set-cire-manage-data-link` action as the writer of a client's manage-your-data link. No behaviour changes.

## 3.59.0

### Minor Changes

- a701bf3: An account at its profile cap is no longer offered "Add a profile".

  - `@osn/api`: `GET /profiles/list` answers `maxProfiles`, the most profiles the account may hold (`accounts.maxProfiles`), beside `profiles`.
  - `@osn/client`: `listProfiles()` now resolves to a `ProfileList`, `{ profiles, maxProfiles }`, where it resolved to the array; `maxProfiles` is `null` when the answer names none. `useAuth()` gains `maxProfiles()`, the cap the list on screen came with.
  - `@musubi/social`: at the cap, the account menu's "Add a profile" gives way to a row that cannot be chosen, and Settings' button to a line, both saying "You've reached this account's limit of N profiles."
  - `@tools/lab`: the auth-ui stories' auth values carry `maxProfiles`.

## 3.58.1

### Patch Changes

- 632d717: Dependency bumps past their waiting period: `effect` and the `@effect/*`
  packages 4.1.7, `astro` 7.4.12, `@astrojs/cloudflare` 14.4.9,
  `@astrojs/solid-js` 7.1.6, `vite` 8.3.8, `vitest` and the `@vitest/*` packages 5.1.0, `wrangler` 4.160.0,
  `@cloudflare/vite-plugin` 1.69.1, `@cloudflare/workers-types` 5.20261128.1,
  `oxlint` and `@oxlint/plugins` 1.94.0, `@growthbook/growthbook` 2.0.0,
  `@shadcn/lint` 0.2.5, `lefthook` 2.2.4, `turbo` 2.11.13, `lucide-solid` 1.73.0, `portless` 0.18.0 and `jose` 6.2.18.

  `vite`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types`,
  `@effect/platform-node-shared` and `@effect/sql-d1` are now declared by the
  workspaces that use them, not pinned by root `overrides`. Each still resolves
  to a single copy.

  `@solidjs/start` stays on 2.1.0. 2.2 depends on `seroval ^1.8.0`, while
  `solid-js` 1.9 depends on `~1.6.11`, so the root `seroval` override still keeps
  one copy.

  `astro` stops at 7.4.12: 7.4.13's dev toolbar calls
  `performance.addEventListener` as it loads, which throws under Playwright's
  fake clock in the E2E flows. `playwright` and `@playwright/test` stay on
  1.64.1: the Chromium 159 that 1.65 drives loses the page in the `cire/host`
  profile-menu cross-fade browser test.

  `mime` stays on 4.0.7 in `@shared/infra`: the asset-upload patch must type
  files exactly as the `mime` 4.0.7 bundled into Wrangler does.

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

- Updated dependencies [632d717]
  - @osn/db@0.31.4
  - @shared/coordination@0.1.5
  - @shared/crypto@0.17.8
  - @shared/db-utils@0.11.1
  - @shared/email@0.24.4
  - @shared/observability@0.28.1
  - @shared/openapi-tools@0.1.10
  - @shared/rate-limit@0.4.2
  - @shared/turnstile@0.2.44

## 3.58.0

### Minor Changes

- cb59a35: The Security tab of Settings dates each session by when its device signed in and when it was last used: "Signed in 3 days ago at 9:12 AM", "Last used yesterday at 10:47 PM". The time, in the reader's own clock and without seconds, follows the day words while they name one day; from a week back the day words stand alone ("2 weeks ago"). A session with no recorded use reads "Never used".

  `GET /sessions` returns `signedInAt` in place of `createdAt`: when the device signed in, kept across every renewal (`coalesce(authenticated_at, created_at)`), and lists only unexpired sessions. `@osn/client`'s `SessionSummary` carries the same field. A list without it draws the row's "Last used" line alone. The account export's `sessions` records gain the same `signedInAt`.

## 3.57.1

### Patch Changes

- Updated dependencies [bb0450c]
  - @shared/observability@0.28.0
  - @shared/email@0.24.3
  - @shared/crypto@0.17.7

## 3.57.0

### Minor Changes

- 6854ddf: Passkeys in Settings: the last passkey's Remove is disabled and described by "You can't remove your last passkey." under the list; Rename opens a field focused on the name, selected, where Enter saves and Escape cancels; adding, renaming and removing a passkey each end in a success toast; dates show the day, and "Last used" is relative ("3 days ago", "Never used"); an account with none says so. A new passkey's default name comes from the device that added it ("Safari on iOS", "Security key", "Phone or tablet"), numbered when the account already holds it ("Chrome on Windows #2"). A passkey's transports are stored and read back only as a list of strings.

### Patch Changes

- Updated dependencies [6854ddf]
  - @osn/db@0.31.3
  - @shared/observability@0.27.1
  - @shared/crypto@0.17.6
  - @shared/email@0.24.2

## 3.56.1

### Patch Changes

- df4fda0: `/authorize` is finished. Every Cancel declines the request through `POST /authorize/decline`, so a person signed out can say no from the sign-in screen and nobody is asked to sign in only to refuse. Allow reads "Allowing…" and Cancel "Cancelling…" while they wait. A request that has been used or has expired ends on one sentence, "This request has already been used or has expired.", on a card with a way to Musubi and no retry. Each screen names its browser tab. "Terms" and "Privacy" sit at the foot of every `/authorize` screen and of the rail.

  osn-api's page for an `/authorize` it cannot hand over now wears Musubi's colours and type, says what went wrong without printing the error code, and is served with a policy that allows only its own inline style.

## 3.56.0

### Minor Changes

- a4ca4f7: `POST /login/recovery/end` ends a restricted session by its own access token: it deletes the restricted sessions of the family the token's `osn_sid` names, live or renewed since, and clears the session cookie and its marker only when the cookie names that family. It answers 204 whatever it finds, and has its own per-IP limit of 10 a minute. `@osn/client`'s `RecoveryClient` gains `endRecoverySession({ accessToken })`. `RecoveryLoginForm` sends it whenever it lets a held session go without a passkey: Leave, Start again, the timed-out screen, the form unmounting, and a recovery answer that lands after the form has gone. `@shared/observability` adds the `recovery_end` rate-limited endpoint, the `end_recovery` session action and `RecoverySessionEndResult`, counted as `osn.auth.recovery.session_end`. The lab's recovery stubs carry the new method.

### Patch Changes

- Updated dependencies [a4ca4f7]
  - @shared/observability@0.27.0
  - @shared/crypto@0.17.5
  - @shared/email@0.24.1

## 3.55.0

### Minor Changes

- 92a3716: An ordinary session counts only on an account that holds a passkey or has a deletion job. On any other account, `POST /token` refuses to renew it (`400 invalid_grant`, marker retracted), `GET /authorize`, its context and its decision read it as signed out, and `POST /profiles/switch` and a cross-device approval refuse it with `409 session_stale`, minting nothing. The check reads in the statement that already reads the session, and the `/token` grant's compare-and-swap holds it again, so a deletion cancelled mid-grant fails the grant as a rotation race; it never deletes the row. An ordinary session enrols the account's first passkey behind a `passkey_register` step-up, stamped by it, except within 72 hours of a recovery, when it needs none and is stamped `recovery`; a sign-up's or a recovery's restricted session is unchanged. The dev sign-in gives its principal a passkey that no authenticator holds, and answers 500 `provisioning_failed` when it cannot. New counter `osn.auth.session.passkeyless_refused{reader}`. `@osn/client`'s `registerBegin` doc says every passkey from a signed-in session takes a step-up.

## 3.54.0

### Minor Changes

- 4b6fa55: Each accepted erasure request is recorded outside the database before it is written, so a D1 restore cannot lose it. `@shared/db-utils/deletion-records` holds the record (its kind, its time and ids only; the encoder refuses anything else), the R2, memory and missing stores, `withDeletionRecord`, which discards the record of a request refused after it was written, and `settleDeletionRecord`, which writes a request's outcome over its record or drops it, trying a failed store once more and logging a failure by kind, reason and key. osn-api records `DELETE /account`, `POST /account/restore` and `POST /profiles/delete`; zap-api records the account erasure osn-api's fan-out asks of it. A request whose record cannot be written answers 503 and writes nothing; a cancel goes ahead and logs the failure. The musubi and zap stacks declare `osn-deletion-records` and `zap-deletion-records`, private, each record deleted after 31 days, bound as `DELETION_RECORDS`, and production adopts them (`deletionRecordsBucket` in `@shared/infra`).

### Patch Changes

- Updated dependencies [4b6fa55]
  - @shared/db-utils@0.11.0
  - @osn/db@0.31.2
  - @shared/crypto@0.17.4

## 3.53.3

### Patch Changes

- 440a4d8: `@shared/email` adds the `registry-payout-holder-erased` template, and it and `registry-payout-retired` wrap a wedding name with no spaces inside their frame. osn-api's scheduled deletion email gives an app action whose only choice is its default that choice's words under "Delete everything". Musubi's deletion flow leaves such an action's words at full strength when "Delete everything" is ticked.
- Updated dependencies [440a4d8]
  - @shared/email@0.24.0

## 3.53.2

### Patch Changes

- a7432cd: The rows-affected guard (`tests/no-raw-rows-affected.test.ts`) runs as `@shared/db-utils`'s `test:repo` task, whose inputs are the Worker source trees it scans and every Worker's Wrangler config, so turbo reruns it whenever one of them changes. It flags a member, bracket or destructured read of `changes` or `rowsAffected` taken from anything but a plain name, and fails when a Worker that binds D1 is not scanned. osn-api reads a change notice's fields, among them `changes`, its list of change lines, by destructuring the notice; the notice digest is unchanged, and a test pins it.
- Updated dependencies [a7432cd]
  - @shared/db-utils@0.10.1
  - @osn/db@0.31.1
  - @shared/crypto@0.17.3

## 3.53.1

### Patch Changes

- d2c8d63: The Cloudflare fallback email transport sends Cloudflare's documented Email Sending request: it posts to `/accounts/{id}/email/sending/send`, with `to` and `from` as `{ address, name? }` objects. A configured sender of the form `Name <address>` goes out as a display name and a bare address; a bare address goes out unchanged. A malformed sender makes `makeCloudflareEmailLive` throw when the layer is built, and the new `cloudflareSenderProblem` export gives the reason. osn-api checks `OSN_EMAIL_FROM` with it when it selects the Cloudflare transport and refuses to boot on a malformed one, naming the variable.
- Updated dependencies [d2c8d63]
  - @shared/email@0.23.1

## 3.53.0

### Minor Changes

- c05552d: osn-api can mail a change notice — a privacy notice or the terms are changing, what changes, the day it takes effect, a link to the page — to every account that can still sign in or restore, when the operator runs `send-change-notice` in the production operator workflow.

  `@shared/email` adds the `change-notice` template, a legal notice with no unsubscribe link or header, and `sendKeyedBatch`: one batch of at most 100 in one Resend call, under an idempotency key and in permissive validation, answering how many addresses Resend accepted and refused. `EmailError` carries Resend's HTTP status and error name when Resend answered.

  `@osn/db` adds `change_notice_runs`: per notice, a cursor and the batch in hand, so a run that stops half way resumes without skipping or repeating anyone. It stores no address.

  `@osn/api` adds `POST /internal/change-notices/:noticeId/send`, behind its own optional secret, `OSN_CHANGE_NOTICE_SECRET` (off while unset or under 32 characters). It sends only notices in the reviewed registry `services/change-notices.json`, which ships empty, refuses unless the notice's words match the digest the approver saw, and answers counts only. Metrics `osn.change_notice.batches` and `osn.change_notice.emails`.

  `@shared/infra` lists `OSN_CHANGE_NOTICE_SECRET` as an optional osn-api production secret; `@musubi/infra`'s parity and read checks name it, and `OSN_CHANGE_NOTICES_FILE`, as unset on dev.

### Patch Changes

- Updated dependencies [c05552d]
  - @shared/email@0.23.0
  - @osn/db@0.31.0
  - @shared/crypto@0.17.2

## 3.52.1

### Patch Changes

- c322ae6: osn-api's account-deletion laws and the model they are proved about move into `laws/account-deletion/`, beside the code; the agreement tests in `tests/laws/` import the model from there and run in the ordinary `test`, as a vitest project of their own. No production code changes.

## 3.52.0

### Minor Changes

- e393eb0: A sign-up's session is restricted until the new account has its first passkey. The completing status poll now issues a session whose access tokens carry `osn-recovery`, so only `/passkey/register/*` accepts them; its cookie is no signed-in session to `/authorize` or to a `/token` grant for anything but its own rotation, and it lives 15 minutes. Its row records `signup`, which takes nobody past the step-up gate and stamps the first passkey `webauthn`. Enrolling lifts the restriction in the batch that inserts the passkey, so the two commit together, and the sign-up funnel counts the first passkey as its `passkey_enroll` step. `/passkey/register/begin` and `/complete` answer 401 to a restricted token whose session a passkey has already lifted, so a tab that missed the answer renews into the ordinary session. Migration `20261126014432_end_passkeyless_sessions` ends the ordinary sessions of accounts made before this that never added a passkey, sparing restricted sessions and any account with a deletion job; those people come back through the emailed recovery link. Migration `20261126022912_sessions_restriction_known` adds two triggers that refuse a session row whose `restricted_amr` is not `webauthn`, `otp`, `totp` or `signup`, or is set while `restricted_until` is NULL. `@osn/client` exports `isRestrictedToken`, and its cold start publishes no session for a restricted cookie.

### Patch Changes

- Updated dependencies [e393eb0]
  - @osn/db@0.30.4
  - @shared/crypto@0.17.1

## 3.51.1

### Patch Changes

- 1f6f344: The account-deletion rules gain agreement tests: `tests/laws/` runs the same events through the Bend model in `tools/deletion-laws` (compiled to `model.mjs`) and through `requestErasure`, `cancelErasure`, the fan-out and hard-delete sweeps, the handle check and `DELETE /account`, and fails when they disagree. They run as the package's `test:repo` task, which turbo reruns when the model changes. No production code changes.

## 3.51.0

### Minor Changes

- b8fc725: Musubi chooses profiles, draws avatars and offers organisation actions in one way each.

  - `/authorize` is one layout. Every screen that decides leads with the app's client card, the picker included. Its heading is an `AuthHeader` `h2`. One notice slot sits directly above the actions. The actions are one full-width column, with Cancel `secondary` and last. The account screen and the picker choose a profile with the new `ProfileChoice`: radios in bordered rows, the chosen one edged in ink. The picker leaves only on Continue. Allow is offered only while the profile it would post is on screen, and a choice made for one account never stands for another.
  - The account menu is the profile switcher. Each profile is a `menuitemradio` row, the active one checked. Choosing another switches to it, and every row is held while the switch runs. The "Switch profile" dialog is gone, and so is `ResponsiveDialogContent`'s `width` prop.
  - `ProfileAvatar` and `OrgAvatar` draw every avatar. A person's is a circle and an organisation's a square with 8px corners. Each shows the picture or the initials, never both, and one rule makes the initials. The account menu's 20px circle shows the first initial alone, since two at 12px overflow it.
  - `GET /organisations/:handle` answers the caller's own standing, `caller: { role, owner } | null`, and `@osn/client`'s `getOrg` types it. An organisation's page offers Edit to an admin and Delete to the owner. It offers Remove on a member's row to an admin, and on an admin's row too to the owner, never on the reader's own row. A reader whose standing is unknown is offered nothing. A read of the standing that fails, a defect included, is logged and answers `null`.
  - `@osn/auth-ui`: comments and `DESIGN.md` name the account menu as Musubi's switcher, and `AuthHeader`'s comment gives what `/authorize` loads for its dialog module, measured from `vite build`.

## 3.50.0

### Minor Changes

- 8235ebd: Apps ask osn-api for the one ARC key a token names instead of the whole key list. `verifyOsnArcToken` (`@shared/osn-auth-client/arc`) fetches `<issuer>/.well-known/arc-jwks.json?kid=<ask>` and keeps an osn-api key four minutes from when its fetch started; it reads a whole-list answer the same way, so an osn-api on the earlier code still verifies. `resolvePublicKeyForKid`'s third argument is now a `KeyLookup` (`names`, the `from` URL, `ttlMs`), whose fetches share one flight per cache key apart from access-token fetches; two-argument calls are unchanged. `@shared/crypto/arc-kid` adds `ask` to `checkArcKid`'s lookup (the `<uuid>.<expiry>` and the parts shaped as MACs), `readArcKeyAsk`, which osn-api reads an ask with, and `holdsArcKidKey`.

  osn-api answers `?kid=`: an ask no osn-api could have minted a kid for gets no key and no read; a kid one of whose MACs verifies under a secret it holds is answered from the isolate's memory (a key found held a minute from its read's start, one not found 30 seconds; at most 1,024 keys and, apart, 128 absences; asks share a read for five seconds), with one primary-key read when not held; a kid it cannot verify is answered from memory when its key is held, and otherwise read under 30 a minute per app zone or address (per Cloudflare location), holding a key found and never an absence. An app's ask spends no other budget and calls no coordination store. The whole list keeps its minute budgets and per-zone hour budget; every address now shares one hour budget of 60. A failed key read answers 500. New counter `osn.arc.jwks.key_lookups`; `osn.arc.jwks.refused` gains reason `probe`. Zap's and Pulse's test stand-ins answer by kid.

### Patch Changes

- Updated dependencies [8235ebd]
  - @shared/crypto@0.17.0

## 3.49.0

### Minor Changes

- 1bf7502: osn-api's outbound ARC key ids can carry a MAC under `OSN_ARC_KID_SECRET`, a secret held for that alone, beside the one under `INTERNAL_SERVICE_SECRET`. `@shared/crypto/arc-kid` takes both secrets (`ArcKidSecrets`): `mintArcKid` puts one MAC in the kid for each secret of at least 32 characters, and `checkArcKid` admits a kid one of whose MACs verifies under a secret the app holds, answering what to look the key up by (`ArcKidLookup`), or `null`. A checked kid is looked up and cached by the `<uuid>.<expiry>` its verified MAC covers, through the new `names` argument of `resolvePublicKeyForKid` (`@shared/osn-auth-client/jwks-cache`), never by a part the app did not verify. `OsnArcVerification` takes `kidSecret` and `serviceSecret`. osn-api, Zap and Pulse read `OSN_ARC_KID_SECRET`; unset, each behaves as before. osn-api warns once per key, naming the secret, when either is too short to key a MAC. Every Worker ignores a kid secret equal to the service secret, and osn-api warns of it. The inventory lists the secret as optional for osn-api, zap-api and cire-api on dev and production, one value per tier; dev refuses one under 32 characters, or equal to `INTERNAL_SERVICE_SECRET` on a Worker holding both.

### Patch Changes

- Updated dependencies [1bf7502]
  - @shared/crypto@0.16.0
  - @osn/db@0.30.3

## 3.48.1

### Patch Changes

- 86d8c6f: `GET /.well-known/arc-jwks.json` admits each caller's address (an IPv6 one by its /64) 30 times a minute and 60 an hour, and each configured app's fetch, which reaches osn-api from the address every Worker's cross-zone subrequest shares, under the app's zone instead. Past either budget, for an address that cannot be resolved, or while the coordination store fails, it answers 429 before reading any key. Each refusal is counted (`osn.arc.jwks.refused`, by lane and reason) and the first in each minute per lane is logged.

## 3.48.0

### Minor Changes

- c266b7f: Removing an app's data takes a passkey. `pulse_app_delete` and `zap_app_delete` at `/internal/step-up/verify`, and `cire_app_delete` at `POST /step-up/requests/:id/confirm`, now admit a passkey step-up alone (`appDeleteAllowedAmr`, fixed in `context.ts`), and a passkey added by an emailed link, an authenticator code or recovery only once it is 72 hours old. The confirm route answers a passkey inside that hold `403 { error: "passkey_held", hold_ends_at }`; `createAppStepUpClient().confirm` resolves it as `{ status: "held", holdEndsAt }`.

  `StepUpDialog` offers the passkey alone for the three purposes. Musubi's confirm page always tells a person with no such passkey to add one in Settings and start again from the app in 3 days, and names the day and time a held passkey's hold ends.

  Every passkey enrolled from a restricted recovery session is stamped `recovery`, and so is an account's first passkey enrolled within 72 hours of any recovery, so it waits out the same hold; a first passkey from sign-up stays `webauthn`.

  `osn.auth.step_up.verified` gains a bounded `purpose` attribute, and `osn.auth.recovery.cooldown` an `app_delete_refused` outcome.

  The lab's `osn/auth-ui/StepUpDialog/AppDataRemoval` story shows the sheet for removing an app's data, and the playground offers `cire_app_delete`.

### Patch Changes

- Updated dependencies [c266b7f]
  - @shared/observability@0.26.6
  - @shared/crypto@0.15.14
  - @shared/email@0.22.1

## 3.47.2

### Patch Changes

- Updated dependencies [89d6af2]
  - @shared/db-utils@0.10.0
  - @osn/db@0.30.2
  - @shared/crypto@0.15.13

## 3.47.1

### Patch Changes

- 78d8f1f: In `@osn/api`, each Worker isolate writes its outbound ARC key after its first request, whatever the route, through `ctx.waitUntil`, and its replacement after the first request once that is due; every cron run whose deletion app settings parse does the same. A failed background write never reaches the answer and pauses background writes for a minute; a call to an app still writes the key before it signs when no write of it has started. A key lives four hours and is replaced after two. `GET /.well-known/arc-jwks.json` serves at most the newest 1,000 keys and warns from 500, and a call whose key has fallen outside them, or whose row was deleted, mints, writes and signs with a new one, or fails without signing; a key whose first write failed is dropped, so a key's expiry dates its first write. In `@osn/db`, the `arcOutboundKeys` comment says when the key is written.
- Updated dependencies [78d8f1f]
  - @osn/db@0.30.1
  - @shared/crypto@0.15.12

## 3.47.0

### Minor Changes

- 91b32ae: Musubi's Settings › Connected apps links an app's own screen for removing a person's data from it, as "Remove my data from <app>". `oauth_clients` gains a nullable `manage_data_url` that only an operator sets (migration `20261119150713_oauth_clients_manage_data_url`). `GET /oidc/connections` answers it as `manageDataUrl` only while it passes a read rule in `osn/api/src/services/auth/client-links.ts`: at most 512 characters, canonical, no user name or password, `https:` (or `http:` to localhost), on the origin of a registered redirect URI or of the app origin osn-api's deployment pins to the client (`CIRE_ORGANISER_ORIGIN` for `CIRE_OIDC_CLIENT_ID`), and never for a disabled client; a refused value counts on the new `osn.oidc.manage_data_link.refused`, and a client whose stored `redirect_uris` is no JSON list refuses only its own link. `@osn/client`'s `OidcConnection` carries `manageDataUrl`. Musubi draws the link on its own line in the app's row, through `followableLink`, in a new tab; the page cache records each Connected apps row's kind so the placeholder keeps each row's height. The musubi stack's dev seed sets cire's link to the organiser portal's `/#/remove-data`. Account erasure keeps the time an owner disabled their client, where it had one.

### Patch Changes

- Updated dependencies [91b32ae]
  - @osn/db@0.30.0
  - @shared/crypto@0.15.11

## 3.46.4

### Patch Changes

- Updated dependencies [6223317]
  - @shared/email@0.22.0

## 3.46.3

### Patch Changes

- Updated dependencies [9b7ecdc]
  - @shared/observability@0.26.5
  - @shared/crypto@0.15.10
  - @shared/email@0.21.4

## 3.46.2

### Patch Changes

- 0bdcb05: Production osn-api sends account email as `Musubi <hello@musubi.social>` instead of `hello@cireweddings.com`, so sign-up, recovery and step-up links and security notices come from Musubi's own verified domain and no longer share cire's sending reputation. `OSN_EMAIL_FROM` in `osn/api/wrangler.toml` matches it.

## 3.46.1

### Patch Changes

- e242196: Tests only: cut 15 cases another test in the package repeats, each against a cover seen failing under a hand break, and repaired the checks that could not fail, the real-clock waits and the names and comments that carried finding tags or history. Four untested refusals of the internal graph and organisation routes now have tests.

## 3.46.0

### Minor Changes

- 9c94043: `/authorize` parks a sign-in from an app by an account whose deletion is pending for Musubi's page, and `GET /authorize/context` says `pendingDeletion: true`, so the page can show the deletion screen. The app hears nothing until the person acts: going back sends the refusal a Cancel sends, and keeping the account lets them approve the same request. `prompt=none` answers as for a browser with no session. An approval from such an account is refused with `access_denied` before the request is spent. `@osn/client`'s authorize client reads `pendingDeletion`, names `access_denied`, and gains `decline(requestId)`; its Solid `AuthProvider` takes `listProfiles={false}` for a screen that shows no profile.

  Musubi's `/authorize` shows such an account the deletion screen under the app's card: the day the account is deleted, Keep my account, Download my data, Back to the app and Sign out, with a line saying the person is not signed in to the app. After a keep the page goes on to consent for the same request; if the request has expired by then, it says the account is back and to start again from the app. If the screen's code fails to load, the page still offers Back to the app.

## 3.45.2

### Patch Changes

- Updated dependencies [ec393cb]
  - @shared/email@0.21.3

## 3.45.1

### Patch Changes

- af3afd7: The account-deletion screen and the scheduled email name the day the account is deleted on or shortly after, never a clock time, and offer the keep before that day. The screen prints the day in the reader's zone; the emails print UTC days and say so, and the account-deleted email gives the day the handles are released. An organisation's decline is offered before its last day, not until it. osn-api's notice test reads the new wording.
- Updated dependencies [af3afd7]
  - @shared/email@0.21.2

## 3.45.0

### Minor Changes

- 41c1a77: New `PUT /graph/internal/service-scopes/:serviceId`, behind the `INTERNAL_SERVICE_SECRET` bearer like `/register-service`, sets the ARC scopes of a service that already has a row and a live key, with no key in the request. Scope names must match `PERMITTED_SCOPES` exactly; a service with no row answers 404 `unknown_service`, one whose every key is revoked or expired answers 409 `no_live_key`, and neither writes. The answer carries `staleForUpToSeconds`, how long an isolate may keep a key's old scopes. `/register-service` and the key revoke now share one bearer check, with the same 501 and 401 answers as before.

### Patch Changes

- Updated dependencies [41c1a77]
  - @shared/crypto@0.15.9

## 3.44.3

### Patch Changes

- 4e00cbe: Sessions record no hash of the sign-in IP address: osn-api writes `sessions.ip_hash` on no session, copies it on no refresh and leaves it out of the account export's `sessions[]`, and the cross-device sign-in request keeps no IP hash for device B. Migration `20261119031316_clear_sessions_ip_hash` empties the column, and the Drizzle schema leaves it out (excused in the lockstep test) until a later release drops it. `security_events.ip_hash` stays, and the account export's `security_events[]` carries each event's `uaLabel` and `ipHash`, as `GET /account/security-events` does.
- Updated dependencies [4e00cbe]
  - @osn/db@0.29.1
  - @shared/crypto@0.15.8

## 3.44.2

### Patch Changes

- Updated dependencies [381257f]
  - @shared/email@0.21.1

## 3.44.1

### Patch Changes

- Updated dependencies [26d9daa]
  - @shared/email@0.21.0

## 3.44.0

### Minor Changes

- 5742a4e: An app whose own pages cannot run a step-up asks for one through Musubi: an app step-up request. osn-api adds the purpose `cire_app_delete` (spent by `cire-api` alone), `POST /internal/step-up/requests` to begin a request bound to the hash of a secret the app's cookie holds in the asking browser, `GET /step-up/requests/:id` and `POST /step-up/requests/:id/confirm` for Musubi's confirm page, and a request form of `/internal/step-up/verify` that spends nothing and answers the account and every profile of it. The return address is pinned to `CIRE_ORGANISER_ORIGIN`, which the musubi stack sets. `@osn/client` adds `createAppStepUpClient`; `@osn/auth-ui`'s step-up sheet offers its three factors for the new purpose. Musubi adds `/confirm/:requestId`, and follows an app's `http:` link to this machine, which osn-api forwards from a local run only. New counter `osn.auth.app_step_up.requests`; two step-up limiters join the rate-limit endpoint list. The musubi stack registers cire-api's dev key with `step-up:verify`.

### Patch Changes

- Updated dependencies [5742a4e]
  - @shared/observability@0.26.4
  - @shared/crypto@0.15.7
  - @shared/email@0.20.1

## 3.43.1

### Patch Changes

- 2aca4d6: The local Bun servers listen on the address their own variable names: `OSN_LOCAL_HOSTNAME` for `@osn/api`, `PULSE_LOCAL_HOSTNAME` for `@pulse/api`. Unset, as under `bun run dev`, each listens on every interface. `@musubi/infra`'s check of what osn-api reads on dev lists `OSN_LOCAL_HOSTNAME` among the names the dev stack leaves unset.

## 3.43.0

### Minor Changes

- db8c428: Account deletion gets its emails and the calls its screens need.

  - `@shared/email`: five templates — `account-deletion-scheduled`, `account-deletion-cancelled`, `account-deleted`, `organisation-ownership-received` and `account-data-link`. Text another party wrote is escaped and never in a subject; every one names an organisation by its handle only. Every template draws its button through one helper, `emailButton`: the recovery, step-up and email-change links' buttons take 6px corners at the text's own weight, as every other button already did.
  - `@osn/api`: `DELETE /account` mails the scheduled notice (the date, how to keep the account and download the data, and what each answer does, from the request's own preview); `POST /account/restore` mails the cancelled one. The hard delete reads the address, the held handles and what each app kept before its batch, and once the batch has removed the account mails the old address and each organisation's new owner, side by side, each send giving up after 10 seconds (at most 10 ownership notices one by one on a transport with no batch send); a pass whose batch removed nothing mails nothing. The cron and the local sweeper provide the email transport to it; local sweeps run on the app's runtime and skip a tick while a pass runs. New `POST /account/data-link` mails the account a link to its download page (per IP, then three a day per account). New `POST /organisations/:handle/decline-ownership`: a member who received an organisation by succession may hand it back within 30 days; it passes on as the hard delete would pass it, or is deleted, and the decliner leaves it in the same batch, the next owner mailed. `GET` on the same path answers whether the caller may decline it, and until when, with the same refusals, and writes nothing. `removeMember` and `deleteOrganisation` write only while the caller still owns the organisation. The deletion preview's organisation actions carry `candidates`, the members a successor answer may name, read beside the organisations at most 50 an organisation. CORS exposes `Content-Disposition` and `Retry-After`. The local Bun server keys its per-address limiters on a sent `cf-connecting-ip` when `OSN_E2E_CLIENT_ADDRESS=1`, which only the E2E stack sets.
  - `@osn/db`: `organisations.owner_inherited_at` (migration `20261116094005_organisation_owner_inherited_at`), NULL for every existing row.
  - `@osn/client`: a 401 after a renewal that minted a pending-deletion token reaches the caller and ends nothing; `onSessionChange` gains `pending-deletion`; `isPendingDeletionToken`. The Solid provider gains `pendingDeletion` and `renewSession`, and lists no profiles for a pending-deletion session. `deleteAccount` throws `AccountDeletionRefusedError` with the open actions, fresh preview or refused action; new `exportAccount`, `sendDataLink`, `declineOwnership` and `declineOwnershipStatus`.
  - `@shared/observability`: `OrgAction` gains `decline_ownership`; the auth rate-limit endpoint union gains `account_data_link`.
  - `@tools/lab`: the auth-ui stories' hand-built auth contexts carry `pendingDeletion` and `renewSession`.
  - `@shared/design-tokens`: a contract colour, `--ui-choice-edge`, for the edge of an unchosen radio, checkbox or switch track, owing 3:1. It falls back to `--ui-hairline-strong`, so an app that does not map it looks as before, and the conformance check measures it unmapped as that token, under that token's waiver (`COLOR_FALLBACKS`, `colorFallback`).
  - `@shared/ui`: `RadioGroup`'s circle, `Checkbox`'s box, `Switch`'s track and the unticked native box draw their edge in `--ui-choice-edge`.
  - `@osn/auth-ui`: `InlineAction`, the underlined button that ends an error line, is exported as `@osn/auth-ui/InlineAction`.
  - `@musubi/infra`: the dev stack's env check lists `OSN_E2E_CLIENT_ADDRESS` as left unset on dev: only the Bun dev server reads it, for the E2E suite.

### Patch Changes

- Updated dependencies [db8c428]
  - @osn/db@0.29.0
  - @shared/email@0.20.0
  - @shared/observability@0.26.3
  - @shared/crypto@0.15.6

## 3.42.8

### Patch Changes

- 7ca19be: The account-deletion fan-out names only the deleted account's own profiles to each app.

## 3.42.7

### Patch Changes

- Updated dependencies [adec70d]
  - @shared/crypto@0.15.5
  - @shared/observability@0.26.2
  - @shared/email@0.19.1
  - @shared/db-utils@0.9.5
  - @shared/coordination@0.1.4
  - @osn/db@0.28.3

## 3.42.6

### Patch Changes

- Updated dependencies [f040da3]
  - @osn/db@0.28.2
  - @shared/openapi-tools@0.1.9
  - @shared/rate-limit@0.4.1
  - @shared/turnstile@0.2.43
  - @shared/crypto@0.15.4

## 3.42.5

### Patch Changes

- 048a636: Production sign-up accepts a browser Email Verification API token: a person on Chrome signed in to Gmail joins with no emailed link. Dev already did.

## 3.42.4

### Patch Changes

- Updated dependencies [59eb9a9]
  - @shared/email@0.19.0

## 3.42.3

### Patch Changes

- 5fe4379: `GET /account/export` lists `cire.weddings` among its sections: cire-api now answers the export's call, with the person's seats on cire weddings and, for a wedding they own, a link to download it.

## 3.42.2

### Patch Changes

- d9a12fc: Musubi's dev tier can try the browser Email Verification API with a real Chrome: musubi social serves a second Chrome origin-trial token, for the dev zone and its subdomains, beside the production one, and the musubi stack turns `OSN_EMAIL_VERIFICATION_API` on for osn-api on stage `dev` only. Production stays off. The origin-trial test checks every token in `_headers` and fails 14 days before one expires, and the verifier sets its outcome on the `auth.email_verification.verify` span, where the dev tier's traces show it.

## 3.42.1

### Patch Changes

- 5347e06: Dependency bumps that cleared the waiting rules on 2026-11-15: `effect` and the
  `@effect/*` packages 4.1.4 (with the root overrides for `@effect/sql-d1` and
  `@effect/platform-node-shared`), `astro` 7.4.11, `@astrojs/solid-js` 7.1.5,
  `@astrojs/cloudflare` 14.4.7, `@elysiajs/openapi` 1.4.17 (escapes OpenAPI
  values in the Swagger UI and Scalar pages), `@opentelemetry/*` 2.12.1 and
  0.223.1, `jose` 6.2.17, `turbo` 2.11.11, `portless` 0.15.13, `nitro`
  3.0.261103-rc, `@solidjs/start` 2.1.0, `wrangler` 4.156.1 (with the root override of `@cloudflare/vite-plugin` raised to 1.67.0, the release that pins that Wrangler, so the tree carries one Wrangler), `oxlint` and
  `@oxlint/plugins` 1.90.0, `lucide-solid` 1.66.0, `@shadcn/lint` 0.2.3, and
  `three` and `@types/three` 0.187.0.

  Effect's tracers now leave a successful span's status Unset rather than Ok.

  `mime` stays on 4.0.7 in `@shared/infra`: Wrangler 4.156.1 still bundles 4.0.7,
  and the asset upload types every file the way that copy does.

  `@shared/db-utils`: `@effect/sql-d1` 4.1.3 stopped making a D1 client a subtype of `SqlClient`, so `commitEffectWrites` takes a handle whose `$client` is either.

- Updated dependencies [5347e06]
  - @osn/db@0.28.1
  - @shared/crypto@0.15.3
  - @shared/db-utils@0.9.4
  - @shared/email@0.18.7
  - @shared/observability@0.26.1

## 3.42.0

### Minor Changes

- 05ca2d8: The account deletion reaches cire: cire is the third app in `DELETION_APPS` (audience `cire-api`), with `deletion_jobs.cire_done_at`, which reads as pending on a row written before the column. osn-api reads cire-api's origin from `CIRE_API_URL`, renamed from `CIRE_INTERNAL_REVOKE_URL`, for both the deletion and the organiser-session revoke; on a deployed tier a value that is not `https:` now refuses the boot. The musubi stack sets it on dev and production, and the dev URLs set it locally. `DELETE /account` ends the person's cire organiser sessions through that revoke (trigger `account_deletion`) when it schedules a deletion. No app is sent the person's email address any more: `receivesEmail` and the `email` field of `POST /internal/account-deleted` are gone. `DeletionFanoutService` gains `cire`.

### Patch Changes

- Updated dependencies [05ca2d8]
  - @osn/db@0.28.0
  - @shared/observability@0.26.0
  - @shared/crypto@0.15.2
  - @shared/email@0.18.6

## 3.41.1

### Patch Changes

- 4deee2c: `POST /profiles/delete` answers with `default_profile_id`, the account's default profile once the deleted one is gone; when the deleted profile was the default, or the account had none, the oldest remaining profile becomes the default. A delete removes nothing when its profile is the account's last at the moment it writes, and an account keeps exactly one default whichever profile write lands first; `POST /profiles/:profileId/default` answers `400` when the profile is gone by the time it writes. `POST /token` refuses an empty or malformed `profile_id` as it refuses a profile the account does not own, before it reads the cookie, and counts it as `validation_error` on `osn.auth.token.refresh`. The dev-tier sign-in puts its fixed profile back as a plain profile where its account already has a default. `@osn/db` adds a partial unique index, `users_one_default_per_account`; its migration first leaves each account exactly one default, its oldest. The local seed leaves a seeded default plain where its account already has another; new export `seedProfileRows`. `@osn/client` names a profile in every `POST /token` grant from a page that holds an account: deleting the active profile makes active a profile the page holds a token for, or else that default, and an answer that names none leaves the deleted profile active, whose next grant is refused. A token a renewal or a switch brings back for a profile the page has deleted is not kept. New export: `decodeDeleteProfileResponse`.
- Updated dependencies [4deee2c]
  - @osn/db@0.27.1
  - @shared/crypto@0.15.1

## 3.41.0

### Minor Changes

- 582649a: Account deletion reaches every app through one contract. `GET /account/deletion-preview` asks each app (`POST /internal/account-deletion-preview`) what it holds beside the organisations the account owns, and names any app it could not check; `DELETE /account` takes `delete_everything`, answers 409 `could_not_check` while an app cannot be asked and 409 `stale_choices` for an answer to an app action the fresh preview does not list, and stores app answers on the job. Once the window has passed, the fan-out sends every app (`POST /internal/account-deleted`) the person's answers to its actions and the delete-everything flag, and their email address only to an app whose entry says it receives it (neither Pulse nor Zap), for every account, a job written with the old `-1` marks included, and stores what each app kept in `deletion_jobs.app_outcomes`. The preview and the session end carry no account id. The fan-out reads each job once, marks a skipped app in its claim, counts an app done only when its own write set the mark, and stamps any job whose fan-out fails (`fanout_failed_at`), which is then read after the others. A deletion of everything stores no answers, and two triggers on `deletion_jobs` refuse the pair; the preview and erasure timeouts are part of the deletion's app settings; `OSN_DELETION_FANOUT_MAX_JOBS` caps the jobs and hard deletes per run; an app is skipped only on a local run without its URL or where `OSN_DELETION_ABSENT_APPS` declares it, a deployed tier with neither holds the deletion, and an app URL that is not `https:` (or, locally, `http:` to a loopback host) fails the boot. The soft delete ends the person's Pulse web sessions. `osn.account.deletion.fanout_oldest_age` records each app's oldest unfinished job.

  osn-api publishes each isolate's outbound ARC public key in `arc_outbound_keys` and serves the set at `GET /.well-known/arc-jwks.json`; the registration it pushed to each app is gone. Each call signs with the key it published, and concurrent first calls share one write of it. A deployed osn-api needs `INTERNAL_SERVICE_SECRET`; when it is at least 32 characters long, a key derived from it MACs the outbound key ids. `@osn/client`'s deletion preview carries each app's actions and `could_not_check`, and `deleteAccount` takes `deleteEverything`.

### Patch Changes

- Updated dependencies [582649a]
- Updated dependencies [582649a]
  - @osn/db@0.27.0
  - @shared/crypto@0.15.0
  - @shared/observability@0.25.1
  - @shared/email@0.18.5

## 3.40.1

### Patch Changes

- 9172b9c: `POST /token` mints for a named `profile_id` only when the session's account owns it, and answers any other named profile with `400 invalid_grant` before it mints or rotates anything; the client ends the session on that answer. A grant naming no profile mints for the default profile. `@osn/client` changes only comments.

## 3.40.0

### Minor Changes

- 3437d4a: Make account erasure undoable for the whole seven-day window, keep deleted handles from being taken, and pass owned organisations on.

  - The soft delete keeps passkeys, recovery codes and TOTP until the hard delete. It writes a restore record on the deletion job (each profile's handle, display name and avatar, and the app enrolments it closed) and holds each profile's handle.
  - A sign-in or refresh of an account whose deletion is pending mints an access token with audience `osn-pending-deletion`. That token reaches only `GET /account/deletion-status`, `GET /account/export` (with an `account_export` step-up), `POST /account/restore` (with an `account_restore` step-up), the `already_pending` answer of `DELETE /account`, `GET /totp/status`, and the step-up routes for those two purposes. Every verifier that pins `osn-access` refuses it. The audience is on the reserved OIDC client-id list. A restricted recovery session of such an account may enrol a passkey, so email or TOTP recovery leads to a cancel.
  - `POST /account/restore` needs a step-up token for the new purpose `account_restore`, from the body's `step_up_token` or the `x-step-up-token` header, and accepts any live session of the account. A cancel puts back each profile's handle, display name and avatar, reopens the enrolments the deletion closed, and releases the holds. A handle taken since stays redacted. A job written before the restore record cancels as before.
  - Handle holds: `handle_holds` stores a keyed hash of each handle, held while the deletion is pending and for 30 days after the hard delete. Registration, sign-up finish, the handle check, profile creation and organisation creation refuse a held handle as they refuse a taken one. Every check that creates or offers a handle, sign-up finish included, refuses one that starts with `deleted_`, the form the soft delete gives a profile. When another profile already has a profile's `deleted_<id suffix>`, the soft delete gives it `deleted_<id suffix>_<8 hex>` instead, and a cancel puts back either form.
  - The soft delete decides in its own statements what the job needs: the Pulse and Zap marks come from the enrolments the job insert reads, and the tombstone is written last. A cancel removes only the job it read, by the job's new random `job_id`. Profile creation and `joinApp` write nothing for an account whose deletion is pending; profile creation answers `Account not found`.
  - `GET /account/deletion-preview` lists each organisation a profile of the account owns, who would take it over and the choices it allows. `DELETE /account` takes `choices`; it answers 409 `open_actions` when an organisation with no other admin has no answer, and 400 `invalid_choice` for a choice the organisation does not offer or a successor who is not a member. The checks run before the step-up token is spent.
  - The hard delete passes each owned organisation to the named successor, else the longest-standing other admin, else the longest-standing other member (made admin), and deletes it when there is none or the person chose `delete`. It deletes the account's `app_enrollments` rows. `updateMemberRole` writes only while the caller still owns the organisation.
  - One account's failed hard delete leaves the sweep running: it is logged without ids, counted as `hard_failed`, stamped on the job, and read last on the next pass. Three failures in a row end the pass, with one warning. New counter `osn.account.deletion.organisation` (`outcome`: `transferred` or `deleted`).
  - Deleting a profile that owns an organisation answers "Delete the organisations this profile owns before deleting it".
  - Two deletes at once answer one scheduled and one `already_pending`, and a repeat during the window answers `already_pending`.
  - `/authorize` refuses an account whose deletion is pending with `access_denied`, for every client, before it records a consent or mints a code.
  - The six-hourly cron sweeps `security_events` past 12 months, `email_changes` past 90 days and handle holds past their release, in chunks of 500, at most two a run, through one shared `runRetentionSweep`. The Bun dev server runs the same sweeps, the OIDC code sweep included.

  `/internal/app-enrollment/join` and `/leave` write only for the calling service's own app (`pulse-api` for `pulse`, `zap-api` for `zap`); a token from any other service gets 401. A hard delete runs only while both app purges read done at the moment it claims and writes; a refused join that sends an app's purge back rolls the batch back.

  A sign-in ends the family its cookie named for every account, an account scheduled for deletion and its cancel handle included: the account can sign in again. The one exception is the cancel handle of a deletion job written before the restore record existed (`deletion_jobs.restore` NULL), whose account has no credential left: a sign-in spares it and marks it `replaced_at`. `POST /account/restore` answers a database fault while it checks the step-up token as a 500, not `step_up_required`.

### Patch Changes

- Updated dependencies [3437d4a]
- Updated dependencies [3437d4a]
  - @osn/db@0.26.0
  - @shared/observability@0.25.0
  - @shared/crypto@0.14.35
  - @shared/email@0.18.4

## 3.39.2

### Patch Changes

- 2dc810a: A sign-in on the browser holding the cancel handle of an account scheduled for deletion keeps that session live, so the account can still cancel, and marks it replaced in the new nullable `sessions.replaced_at` column; a token of it rotated out past the grace window still counts as reuse and ends it. A replaced session renews only for a profile its own account owns, whatever becomes of the deletion, and `/authorize` reads it as no session. An unmarked session of an account scheduled for deletion is refused a named profile its account does not own, and a renewal that read a session unmarked rotates nothing once a mark lands.
- Updated dependencies [2dc810a]
  - @osn/db@0.25.9
  - @shared/crypto@0.14.34

## 3.39.1

### Patch Changes

- c34015f: A step-up token is now bound to the session that minted it. `POST /step-up/passkey/complete`, `POST /step-up/email/:requestId/status` and `POST /step-up/totp/complete` stamp the family of the caller's live session into the token as `osn_fam`, and every gate that spends a token, `POST /internal/step-up/verify` included, refuses one whose family has no live, unrestricted, unexpired session of the account left, or that carries no `osn_fam`, before it claims the token's single-use id. A token minted on a device that has since signed out, been revoked or been swept is refused at every gate, whoever presents it, another live session of the account and Pulse included; a renewal keeps the family, so the minting session's silent refresh does not end it. The refusal counts as `osn.auth.step_up.verified{result="session_ended"}`, a new label on `StepUpVerifyResult`.

  `POST /internal/step-up/verify` takes a required `profile_id`, the profile the calling service verified its own caller as, and refuses a token that is not of the account owning it; it spends `pulse_app_delete` only for `pulse-api` and `zap_app_delete` only for `zap-api`, and accepts no `account_delete`. Pulse's `DELETE /account` sends its caller's profile id. `issueStepUpToken`, `completeStepUpPasskey`, `completeStepUpTotp` and `stepUpEmailStatus` take a `MintingSession` (`{ accountId, familyId }`) in place of the account id; `verifyStepUpForExternalPurpose` takes the profile id; `verifyStepUpToken` always takes the expected account; and every step-up verifier now needs `Db` and can fail with `DatabaseError`, which `DELETE /account`, `GET /account/export` and `POST /internal/step-up/verify` answer as a 500.

- Updated dependencies [c34015f]
  - @shared/observability@0.24.2
  - @shared/crypto@0.14.33
  - @shared/email@0.18.3

## 3.39.0

### Minor Changes

- 0d8f467: Starting a Musubi sign-up again for the same address from a new tab of the same browser, or after closing the waiting tab, mails the link at once. `@osn/api`'s `POST /register/begin` answers a `retireSecret` beside the claim secret, for a free, taken or held address alike, stored only as a SHA-256 hash. It can only end its request: no status poll, Resend, candidates read or confirm accepts it. Begin's `previous` is `{ requestId, retireSecret }`, never the claim secret, and it retires the earlier request only when that request is for the address this begin is for; a wrong secret, the claim secret, an unknown request or another address retires nothing, at the same one store read and with the same answer. `@osn/client`'s `BegunRegistration` carries `retireSecret`, `PreviousRegistration` is `{ requestId, retireSecret }`, and the status poll and Resend take a `RegistrationClaim`. `@osn/auth-ui`'s `Register` keeps the claim secret in the tab's `sessionStorage` as before, and shares the live request's id, retire secret and expiry with the browser's other tabs in `localStorage` (`osn.signup.live`), nothing about the address; a tab that begins sends it as `previous`. The tab's own left request (`osn.signup.previous`, in its `sessionStorage`) carries the retire secret and the address it was for, and is sent first for that address. The entry goes when its request ends or expires, and no tab removes another tab's entry; a begin refused with a 4xx other than 429 is not sent with the same `previous` again. Only sign-up's requests carry a retire secret. `@shared/observability` redacts `retireSecret` in logs.

### Patch Changes

- Updated dependencies [0d8f467]
  - @shared/observability@0.24.1
  - @shared/crypto@0.14.32
  - @shared/email@0.18.2

## 3.38.3

### Patch Changes

- 8404646: Every route that sets a new session cookie (passkey sign-in, recovery-code sign-in, the sign-up, email-recovery and cross-device polls, TOTP recovery, and dev sign-in) now ends the family of the session cookie the request carried, once the new session exists. A `/token` grant sent with the old cookie that answers after the sign-in can then never leave a live old session in the browser: its rotated cookie names no session, and the next renewal with it is refused. A sign-in with no cookie, or one that is refused or not finished, ends nothing; a failure to end the old family is logged and the sign-in still answers with its cookie.

  Reuse of a rotated-out session token is counted once even when two requests (a renewal, a logout or a sign-in) replay it at the same moment: the request whose delete removes the family's rotation records counts it.

## 3.38.2

### Patch Changes

- 19e9fdf: Every route that spends a step-up token now answers `409 { error: "session_stale" }` before it reads the token unless the caller holds a live session (its session cookie, or its access token's `osn_sid` binding, names an unrestricted, unexpired session of the account): `DELETE /account`, `GET /account/export`, `POST /account/security-events/:id/ack` and `/ack-all`, `DELETE /totp`, `PATCH /passkeys/:id` and `DELETE /passkeys/:id`. So do `POST /account/restore`, `DELETE /sessions/:id`, `POST /sessions/revoke-all-other` and `DELETE /oidc/connections/:clientId`, before anything is revoked or withdrawn; `POST /sessions/revoke-all-other` serves a caller whose access token's `osn_sid` names a live session even with no session cookie, and passkey registration's begin refuses a restricted recovery caller whose session names no row before it reads a step-up token.

  The session the check finds is the one sign-out-everywhere and a passkey deletion spare, and the one an account deletion keeps as its cancel handle, by the family the check found, so a renewal in another tab before the sweep keeps the device that can cancel. Of two concurrent deletes of an account's two passkeys, the one that finds its passkey the last is refused and records nothing. The check lives in `lib/live-session.ts`; `createAccountExportRoutes` takes the cookie configuration as its second, required argument; `deletePasskey` takes the caller's session hash as a string; `requestErasure` takes `cancel: { sessionId, familyId } | null`; `resolveLiveOrdinarySession` answers the session's hash and family.

## 3.38.1

### Patch Changes

- 6e75a5f: Alchemy is the migrator of every production database. `flattenMigrations()` writes production's extra files (refusing placeholders for archived names, and the freeze of Wrangler's `d1_migrations`) and `migrationFiles()` lists them; `retainedD1Props()` names the `__alchemy_migrations` table; `read:live` reads each migrated database's ledger through D1's `/query`, keeping counts only, and the plan guard refuses a ledger Alchemy could not convert or would replay from, and a frozen ledger whose trigger is gone (`readLedger()`, `countLedger()`, `judgeLedger()`). The musubi and zap stacks declare `osn-db-prod` and `zap-db-prod` with their migrations, and `migrate:production` deploys each database alone before the release's deploy. The `[env.production]` D1 blocks of `osn/api` and `zap/api` name no `migrations_dir`, and `osn/db` and `zap/db` drop `db:migrate:prod`. `bun run --cwd shared/infra test:d1` proves the conversion on local copies of each database.
- Updated dependencies [6e75a5f]
  - @osn/db@0.25.8
  - @shared/crypto@0.14.31

## 3.38.0

### Minor Changes

- 3e4d663: `@osn/api` counts every begin's first sign-up link against a per-mailbox window of ten an hour (`registrationFirstLinkCap`, keyed like the Resend cap, so every `+tag` and Gmail form of an address shares it); the mailbox's first link of the hour always goes, and a begin past the window answers as a mailed one with nothing sent. It replaces the restart window and its decline mark: a begin that carried `previous`, or that follows a decline, counts as every first link does.

## 3.37.0

### Minor Changes

- 45c409b: `@osn/api` answers the tab that began a sign-up, recovery or email change alike whatever the link's reader does: a decline, a wrong number, or a right one the account's lockout refuses ends the request (`declined` or `ended`) and keeps it until its expiry, its poll answering `pending` with the number and its Resend `sent` with nothing mailed, as for an address nobody was mailed; wrong link secrets there no longer end the request, and every one past the fifth is refused unread. A begin's first sign-up link counts against a per-mailbox restart window (ten an hour, `registration_restart`) when the begin carried `previous` or a sign-up to the mailbox was declined in the hour before; a plain first begin always mails. Step-up writes a `step_up_link_declined` security event on a decline and a `step_up_link_lockout` event when wrong numbers lock its links, with the `osn.auth.step_up.lockout` counter. Recovery's per-address link allowance keys an IPv6 client by its /64. `@shared/rate-limit` adds `clientNetwork`. `@shared/observability` adds the two event kinds. `@osn/auth-ui`'s waiting screen's way back reads "Start again" from the first moment, the link page's refusal and "Cancelled" copy sends a sign-up, recovery or email change back to it, and the security banner names a turned-down step-up request; `@osn/client` knows the kind. `@musubi/social`'s layout test and `@tools/lab`'s story name "Start again".

### Patch Changes

- Updated dependencies [45c409b]
  - @shared/observability@0.24.0
  - @shared/rate-limit@0.4.0
  - @shared/crypto@0.14.30
  - @shared/email@0.18.1

## 3.36.2

### Patch Changes

- b5ff9b9: The production API Workers deploy through the Alchemy stacks. The musubi stack declares osn-api and its database on production, and the new zap production stack declares zap-api and its database; each adopts the existing Worker, database and Durable Object class by name, and a release migrates the database with Wrangler before the deploy.

  - `@shared/infra`: `apiWorker()` adopts a production Worker under its own name only; production secrets stay on the Worker (`source: "worker"` in the inventory), and the patched provider keeps every live secret an upload does not name. A new live read (`readProductionLive()`, `runReadLiveCli()`) gives the plan guard each adopted resource's live settings and secret names, and checks after a deploy that no secret went. The plan guard refuses creating a database or bucket, creating an API Worker that does not exist live, unbinding a Durable Object, and a release whose Worker lacks a required secret.
  - `@musubi/infra`, `@zap/infra`: `read:live` reads what the stack's adopted resources hold live; zap gains `plan:production`, `deploy:production` and `plan:guard`.
  - `@osn/api`, `@zap/api`: no hand-deploy script; production deploys only through the release workflow.

## 3.36.1

### Patch Changes

- 788225c: Every Bearer route that mints a step-up token, an access token, a session, an authenticator-app factor or a relying party's client secret, or that writes or spends what the owner's own ceremonies depend on, now answers `409 { error: "session_stale" }` unless the caller holds a live session: its session cookie, or its access token's `osn_sid` binding, must name an unrestricted, unexpired session of the account. The new routes are `POST /step-up/passkey/begin`, `POST /step-up/email/begin`, `/step-up/email/:requestId/status` and `/resend`, `POST /account/email/begin`, `/account/email/:requestId/resend` and `/complete`, `POST /profiles/switch`, `POST /login/cross-device/:requestId/approve`, `POST /totp/enroll/begin` and `/complete`, `POST /oidc/clients`, and `POST /passkey/register/begin` for an ordinary caller (a restricted recovery session keeps its own check). The check runs before anything is read, written or spent, so a refusal parks no challenge, sends no mail, spends no per-account cap, link or step-up token, replaces no pending email change, and mints nothing.

  The route context's new `liveSession` answers the session it found: `POST /profiles/switch` binds its new token to that session, and an email change spares it from the sweep of other sessions, so a caller admitted by its `osn_sid` alone keeps its own device. `switchProfile` takes the session's hash and never mints an unbound token. `completeEmailChange` takes the caller's session hash as a string. `resolveLiveOrdinarySession` replaces `holdsLiveOrdinarySession`; `resolveCallerSession` is removed (use `classifyCallerSession`).

## 3.36.0

### Minor Changes

- f052448: Step-up and email change confirm by an emailed link in place of the six-digit code. `POST /step-up/email/begin` (Bearer, `{ purpose }`) mails a link to the account's own address for that one purpose and answers a request id, a claim secret and a number; whoever opens the link types the number, and the tab that began, signed in as the same account, polls `POST /step-up/email/:requestId/status` and gets a step-up token for that purpose, once (`amr: ["otp"]`, the emailed factor, so never accepted at `passkey_delete`). `POST /account/email/begin` mails a link to the new address and answers the same shape whether or not another account holds it; its status answers `confirmed` once the link is picked, and `POST /account/email/:requestId/complete` with a step-up token for `email_change` moves the account and revokes its other sessions. `/step-up/otp/*` and `/account/email/complete` are gone, with the code store, templates and dev log line.

  `@osn/api` counts wrong typed step-up numbers on a per-account lockout (five in 15 minutes: no step-up link mailed, a right number refused), counts wrong email-change picks on the per-address link lockout sign-up uses, caps step-up links at 10 a day per account and Resends of both at 3 a day per mailbox (`+tag` and Gmail dots folded). `@osn/client` replaces `otpBegin`/`otpComplete` with `emailBegin`, `emailStatus` and `emailResend`, and gives the account client `changeEmailStatus`, `changeEmailResend` and a request-based `changeEmailComplete`; `emailLinkPurpose` knows step-up and email-change links. `@osn/auth-ui`'s `StepUpDialog` offers "Use email instead" under the passkey and waits on the link with `CheckEmailView` (no purpose, no email factor); `ChangeEmailForm` waits on the new address's link, then steps up and completes. `@musubi/social` asks for the number typed on a step-up link's page. `@shared/email` replaces `otp-step-up` and `otp-email-change` with `link-step-up` and `link-email-change`. `@shared/observability` adds the two flows, their routes and the `resend` steps. `@osn/db` updates a schema comment.

### Patch Changes

- Updated dependencies [f052448]
  - @shared/email@0.18.0
  - @shared/observability@0.23.0
  - @osn/db@0.25.7
  - @shared/crypto@0.14.29

## 3.35.0

### Minor Changes

- 0821963: Sign-up can accept a browser Email Verification API token, behind the osn-api flag `OSN_EMAIL_VERIFICATION_API` (off unless it reads true). With it on, `POST /register/email-verification-nonce` hands the sign-up form a nonce, `Register` adds the hidden `email-verification-token` field, and a begin whose token verifies confirms a free address at once: no email, no number to match, and the first status poll makes the account before the passkey step. A taken or held address, and every token that fails a check, takes the emailed link path unchanged. `@osn/client` gains `emailVerificationNonce()` and the begin fields `emailVerificationToken` and `nonceSecret`; `@shared/observability` gains `EmailVerificationTokenOutcome` and redacts both fields.

### Patch Changes

- Updated dependencies [0821963]
  - @shared/observability@0.22.0
  - @shared/crypto@0.14.28
  - @shared/email@0.17.1

## 3.34.0

### Minor Changes

- cbd32bd: Email account recovery uses an emailed link in place of the six-digit code. `POST /login/recovery/email/begin` answers every address alike with a request id, a claim secret and a pairing number (202), and mails `<frontend origin>/verify/<request id>#<link secret>` to an account's address. Whoever opens the link types the number the waiting screen shows (a blind guess is right 1 time in 100; a wrong number ends the request) or turns it down; confirming signs nobody in. The tab that began polls `POST /login/recovery/email/:requestId/status` with its claim secret and gets the restricted recovery session (passkey enrolment only), once; `POST /login/recovery/email/:requestId/resend` sends another link for the same request. `/login/recovery/email/complete` is gone.

  `@osn/api` gives each emailed-link flow a pairing mode (sign-up picks among five candidates; recovery types the number), refuses a malformed pick like any other refusal, counts wrong typed numbers on the account's recovery lockout (five in 15 minutes) and wrong link secrets only on their request, records a `recovery_link_declined` security event, and caps recovery links at 3 a day per account and client address, 3 Resends a day per account and 20 links a day per account in all; the pending recovery-code store and its cap go. `@osn/client` replaces `emailRecoveryComplete` with `emailRecoveryStatus` and `emailRecoveryResend`, all sent through `reach` so `describeAuthError` reads what they throw, `emailRecoveryBegin` answers the request, and `emailLinkPurpose` knows recovery links. `@osn/auth-ui`'s `RecoveryLoginForm` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (never the number), and `@osn/auth-ui/pending-recovery` exports `hasPendingRecovery`, with no component in it, so a page can ask without loading `SignIn`; `SignIn` opens on its recovery view when one is pending; `createLinkPoll` is the shared poll loop; `SignIn` and `RecoveryLoginForm` ask phones not to capitalise a typed identifier (`autocapitalize="none"`); the security banner names a turned-down recovery request. `@musubi/social` reopens sign-in for a pending recovery and asks for the number typed on a recovery link's page. `@shared/email` replaces `otp-recovery` with `link-recovery`. `@shared/observability` adds the recovery flow, its routes, the `email_resend` step and the `recovery_link_declined` event kind.

- 9d193fe: Sign-up proves the address with an emailed link in place of the six-digit code. `POST /register/begin` answers a request id, a claim secret and a pairing number, and mails `<frontend origin>/verify/<request id>#<link secret>`; the link's page reads the candidates (`POST /email-link/:requestId/candidates`) and confirms (`POST /email-link/:requestId/confirm`) with the number picked, since the confirm step requires the number shown on the waiting screen; "I didn't ask for this" ends the request and answers `declined`, again when repeated. Confirming never signs anyone in: the tab that began polls `POST /register/:requestId/status` with its claim secret, which answers the number while it waits, and gets the account and session once; `POST /register/:requestId/resend` sends another link for the same request. `/register/complete` is gone.

  `@osn/api` adds the shared email-link challenge for every flow that emails a link, the `email_link` ceremony store, the `registration_link_lockout` counter, keyed on the address as typed (lowercased), and the `registrationSendCap` limiter, keyed on the address's mailbox key (`mailboxKey`: `+tag` cut, Gmail dots dropped), which feeds no stored or mailed address. `POST /register/begin` holds `previous` to the request-id and secret patterns the status and resend routes use. A begin for an address another live sign-up holds sends nothing; its Resend parks the sign-up and sends the link once that sign-up has ended, unless an account has the address or the handle by then: every sign-up link's send checks both first. `@osn/client` replaces `completeRegistration` with `registrationStatus` and `resendRegistrationLink`, and adds `createEmailLinkClient` and `emailLinkPurpose`. `@osn/auth-ui`'s `Register` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (the number is never stored; the first poll after a reload brings it back), and `@osn/auth-ui/pending-sign-up` exports `hasPendingSignUp`, with no component in it, so a page can ask without loading `Register`. `@musubi/social` serves the link's page at `/verify/:requestId` with `ConfirmLinkPage`. `@shared/email` replaces `otp-registration` with `link-registration`. `@shared/observability` adds the email-link metric attributes and redacts the link and claim secrets and the pairing values. `@osn/client`'s `EmailLinkError` is an `OsnApiError`, and the link calls and the status poll send through `reach`, so `describeAuthError` reads what they throw. `registerProfile` stores the address lower-cased. `@musubi/social`'s Try again on a failed `/authorize` or `/verify/:requestId` card is busy while it reads again.

### Patch Changes

- 8f71f38: `POST /recovery/generate` and the step-up completions that call the new `liveSessionGate` answer `409 { error: "session_stale" }` unless the caller holds a live session: its session cookie, or its access token's `osn_sid` binding, must name an unrestricted, unexpired session of the same account. The gate runs before any factor is read or spent, so a refusal mints no step-up token, records no authenticator-app step and leaves the recovery codes and the step-up token untouched. It lives on the auth route context, over the new `holdsLiveOrdinarySession` service read; refusals count on `osn.auth.session.stale_refused{endpoint}`.
- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @shared/email@0.17.0
  - @shared/observability@0.21.0
  - @shared/crypto@0.14.27

## 3.33.3

### Patch Changes

- f37df67: No step-up factor can acknowledge an `email_changed` security event for 7 days after the change it records (`EMAIL_CHANGE_ACK_HOLD_SECONDS`, the change cap's window); after that, any factor the gate admits can. `POST /account/security-events/:id/ack` on a held event answers 403 `{ "error": "email_change_held", "holdEndsAt": <unix seconds> }`, `POST /account/security-events/ack-all` acknowledges every other event and leaves it, and `GET /account/security-events` always lists it, beside the newest 50.

## 3.33.2

### Patch Changes

- 64cb5fa: Completing an email change now mails the address it replaced and records an `email_changed` security event, as the other credential changes do. The event is written in the same batch as the change and only when the change is on record, with the device and hashed IP of the request that made it, so `GET /account/security-events` lists it. The notice, the new `email-changed` template, names the new address masked (`a•••@example.com`) and keeps it out of the subject; it goes out after the commit with a 10-second timeout, so a slow or failing mailer never delays or fails the change, and it still goes out when the commit reports a failure for a change that stands. The swap moves the address only while the account holds the address the request read, so the address mailed is the one the change replaced. Acknowledging one security event, or all of them, is one guarded write that reports and counts the rows it changed. `SecurityEventKind` gains `email_changed`, and the security-event module gains `notifySecurityEventTo` for a notice to an address the caller names.
- Updated dependencies [64cb5fa]
  - @shared/email@0.16.18
  - @shared/observability@0.20.3
  - @shared/crypto@0.14.26

## 3.33.1

### Patch Changes

- 12b4731: Sign-in and recovery find an account by its email address or handle in any case. `normaliseIdentifier` trims the identifier, strips any leading `@` and lower-cases it, and every lookup and store key in passkey sign-in, recovery-code sign-in, and email and authenticator-code recovery starts from that one string, so `Alice@X.com` and `@Alice` reach the account stored as `alice@x.com` and `alice`, and a ceremony begun in one case finishes in another. An email lookup matches the address as typed or lower-cased in one statement, preferring the row stored as typed, and reaches the account's default profile. `resolveIdentifier` treats an identifier longer than 255 characters as naming nobody and looks nothing up, and an identified passkey sign-in that finds no challenge runs the same credential lookup as one that does before it refuses. `registerProfile` stores the email lower-cased. The identity database refuses an email holding a capital A to Z: a migration adds two triggers, one on insert and one on update of `email`, and changes no stored row. `@osn/db/testing` and `db:push` add the same triggers.
- Updated dependencies [12b4731]
  - @osn/db@0.25.6
  - @shared/crypto@0.14.25

## 3.33.0

### Minor Changes

- 2cf9439: Add `POST /authorize/decline`: a browser that reaches the consent screen without a session can refuse the sign-in request, and the app that asked gets the OAuth `access_denied` error at its registered redirect URI. The body is `{ requestId }`; the answer is `{ redirectTo }`, which the page navigates to. The route needs the request's binding cookie, answers an unknown, expired, answered or wrong-browser request with `400 invalid_request`, and draws on the same rate limit as `POST /authorize/decision`.

## 3.32.1

### Patch Changes

- 73043c4: The identity database refuses an organisation member role other than `admin` or `member`. A migration adds two triggers, one on insert and one on update, and stops without changing anything if a stored row already holds another role; its header gives the recovery. `@osn/db/testing` adds the same triggers to every test database, and `db:push` adds them to the local database after `drizzle-kit push`. `@osn/api` gains a Miniflare D1 test of the refusals over the real migration chain. The pulse and zap lockstep tests name their own package in a comment.
- Updated dependencies [73043c4]
  - @osn/db@0.25.5
  - @shared/crypto@0.14.24

## 3.32.0

### Minor Changes

- c06ee7a: A page's session now outlives its access token. `createOsnAuthRuntime({ issuerUrl })` builds the page's one auth service, and its `authFetch` sends the active profile's token and renews it: before the token expires, and once on a 401. Only a refusal ends the session: the stored account is cleared, `AuthProvider` goes to signed out, and the call rejects with `AuthExpiredError`. A grant whose body names a lost rotation race or a storage error is retried once. A renewal that cannot reach the issuer, or is rate limited, keeps the session: the request goes out with the token in hand while it is valid, otherwise the call rejects with `TokenRefreshError`, and renewal then pauses (the issuer's `Retry-After`, or 2 s doubling to 30 s) so no call in the pause sends a grant. Access tokens, the ID token and scopes stay in the page's memory: the stored account holds only whether a session is held, the active profile and a random id for the sign-in, so no script that reads storage finds a token. A reload rebuilds the session from the cookie, naming the profile the page was on; an account stored with tokens by an older client is rewritten without them on its first read, and no token is ever read from storage; a reload whose grant is refused forgets the stored account. Each tab renews for itself. The stored account carries a random id per sign-in on the device, and a tab ends its session, with no request, as soon as another tab signs out or a new sign-in replaces the stored account (`checkStoredAccount`, which the runtime runs on every `storage` event for the key, and before every `authFetch`). `authFetch` rejects a request that fails or is aborted with what `fetch` gave, and refuses a URL off the issuer's origin with a `TypeError` before anything is sent. The clients pass an abort and the session rejections (`AuthExpiredError`, `TokenRefreshError`, `ActiveProfileResetError`, `StorageError`) through unchanged, and turn a failed request into their own `OsnApiError` at status `0`.

  `POST /token` takes an optional `profile_id`, and renewal names the active profile in it: the issuer mints for that profile when the session's account owns it, and for the default profile otherwise, so renewal is one request and spends no profile switch. A grant that comes back for the default profile means the account does not own the active one: the default profile becomes active and the call rejects with `ActiveProfileResetError`. A restricted recovery session ignores the field.

  Breaking: `AuthProvider` takes `auth` (the runtime) in place of `config` and `storage`. `decodeAccountSession` is gone; `decodeStoredAccount` reads the stored account, typed `StoredAccount`; `OsnAuthService` gains `checkStoredAccount`, and `ACCOUNT_SESSION_KEY` names the storage key. Every authenticated client (`createGraphClient`, `createOrgClient`, `createRecommendationClient`, `createSessionsClient`, `createSecurityEventsClient`, `createConnectionsClient`, `createPasskeysClient`, `createTotpClient`, `createStepUpClient`, `createRecoveryClient`, `createAccountClient`) takes `{ issuerUrl, authFetch }`, and no method takes an access token. `GraphProvider` and `OrgProvider` are removed. The `@osn/auth-ui` views (`SessionsView`, `PasskeysView`, `TotpView`, `RecoveryCodesView`, `SecurityEventsBanner`, `ChangeEmailForm`, `StepUpDialog`) drop the `accessToken` prop.

  Musubi builds one runtime, `osnAuth`, hands it to both of its providers and builds every authenticated client with its `authFetch`. Settings, connections, organisations, discovery and search keep working past five minutes, and a refused renewal shows the signed-out page. Musubi's built `_headers` now carries a `script-src` (the app, its two inline scripts by hash, and Turnstile when the build has a sitekey) and a `connect-src` (the app and the issuer it was built for): scripts run only from those sources, and `fetch`, XHR, WebSocket and `sendBeacon` reach only the app and the issuer. Images, frames, styles and navigation stay unrestricted, so the policy does not stop a script sending data off the page.

## 3.31.14

### Patch Changes

- c687234: Every workspace that uses Effect runs `effect` 4.1.2, with `@effect/platform-bun`,
  `@effect/platform-node`, `@effect/sql-d1`, `@effect/opentelemetry` and
  `@effect/vitest` at 4.1.2 and the root overrides for
  `@effect/platform-node-shared` and `@effect/sql-d1` with them. The stacks run
  `alchemy` and `@alchemy.run/cloudflare` 2.0.0-beta.85, which loads on Effect
  4.1 unpatched; the provider's patch, carried to beta.85, keeps the D1 import
  the stacks ran on beta.84 and the content types Wrangler uploads assets with.
  beta.85 deploys state store version 8, which beta.84 cannot use, so a tier's
  store cannot go back once it is upgraded.

  The production plan guard reads beta.85's console lines
  (`[hh:mm:ss.mmm] INFO: …`), and `messageOf()` reads no logfmt record.
  `@shared/infra`'s tests hold the AWS SDK the provider installs,
  `@distilled.cloud/aws`, to listing and aborting an R2 bucket's multipart
  uploads, and run both under Bun. `RETIRED_STAGING_HOSTS` is gone from
  `@shared/infra`, and `domainRefusals()` takes `(changes, unflip)`: a site's
  Worker gives up only its current spare host without an `unflip` naming the
  site.

- Updated dependencies [c687234]
  - @osn/db@0.25.4
  - @shared/crypto@0.14.23
  - @shared/db-utils@0.9.3
  - @shared/email@0.16.17
  - @shared/observability@0.20.2

## 3.31.13

### Patch Changes

- a85cca2: Stop exporting symbols used only inside their own file, drop re-exports nothing imports, and delete declarations nothing reads. No behaviour changes.

## 3.31.12

### Patch Changes

- Updated dependencies [6dbdb99]
  - @osn/db@0.25.3
  - @shared/observability@0.20.1
  - @shared/crypto@0.14.22
  - @shared/email@0.16.16

## 3.31.11

### Patch Changes

- 08d9eaf: Workers tracing and logging move to Cloudflare's own observability. `@shared/observability/tracing` exports `WorkersTracingLive` and `installWorkersTracing`: a Worker installs its handler's `ctx.tracing`, and every sampled `Effect.withSpan` then joins the invocation's Workers trace as a custom span, beside Cloudflare's own handler, D1 and `fetch` spans. A mirrored span carries string, number and boolean attributes (a deny-listed key as `[REDACTED]`), marks a failure with `error.type` and error status, never an error message, and records no exception. On workerd the redacting logger now hands Workers Logs each entry as an object, through the console method of its level, so its keys are indexed, and lists no tracer logger there; elsewhere the tracer logger sees redacted input. Every logger scrubs a logged cause's failures and defects before rendering it, the mirror matches a deny-listed key on its last dotted segment too, and `loadConfig` parses `OTEL_EXPORTER_OTLP_HEADERS` only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

  Removed, since nothing registered the global OpenTelemetry provider or propagator they needed: `instrumentedFetch` and the `./fetch` subpath (callers use `fetch`, which Cloudflare traces on a Worker), the workerd OTLP exporter `makeOtlpTracing`, the `traceparent` helpers, and the Elysia plugin's server span. `observabilityPlugin()` takes no options. No call between services carries trace context. osn-api installs `ctx.tracing` in `fetch` and `scheduled`, no longer flushes spans, and runs its cron sweeps on `runOsn`. `@shared/feature-flags` and `@shared/turnstile` drop their `@shared/observability` dependency.

- Updated dependencies [08d9eaf]
  - @shared/observability@0.20.0
  - @shared/email@0.16.15
  - @shared/turnstile@0.2.42
  - @shared/crypto@0.14.21

## 3.31.10

### Patch Changes

- Updated dependencies [e6b19ae]
  - @shared/observability@0.19.5
  - @shared/crypto@0.14.20
  - @shared/email@0.16.14
  - @shared/turnstile@0.2.41

## 3.31.9

### Patch Changes

- Updated dependencies [a56d73d]
  - @shared/observability@0.19.4
  - @shared/crypto@0.14.19
  - @shared/email@0.16.13
  - @shared/turnstile@0.2.40

## 3.31.8

### Patch Changes

- 4ecd4e9: The service-account key routes report what they did: revoke answers 404 for an unknown key id and `alreadyRevoked` for a repeat, and register answers 409 `kid_revoked` for a revoked key id.

## 3.31.7

### Patch Changes

- ad20023: The Elysia plugin's hooks now run for the app that mounts it, so each request's server span ends, its HTTP metrics are recorded, and the in-flight gauge falls when the request finishes. A request's error span records the error's name and Elysia's error code, never its message or stack; the server span names the matched route template and carries no URL path; and the `http.request.method` metric attribute is one of the standard methods or `_OTHER`. Comments in the config loader, the plugin, the health routes and osn-api's app factory now state what the code guarantees.
- Updated dependencies [ad20023]
  - @shared/observability@0.19.3
  - @shared/crypto@0.14.18
  - @shared/email@0.16.12
  - @shared/turnstile@0.2.39

## 3.31.6

### Patch Changes

- Updated dependencies [432200d]
  - @shared/observability@0.19.2
  - @shared/crypto@0.14.17
  - @shared/email@0.16.11
  - @shared/turnstile@0.2.38

## 3.31.5

### Patch Changes

- 1eda358: Run independent awaits concurrently on hot paths: OIDC consent context, event status transitions and coordination store clear.
- Updated dependencies [1eda358]
  - @shared/coordination@0.1.3

## 3.31.4

### Patch Changes

- dfae4a2: Run most test files with `isolate: false`, so a Vitest worker loads the app once instead of once per file. Files that call `vi.mock`, `vi.doMock` or `vi.resetModules` keep their own module cache in a separate project, and a setup file restores timers, mocks, stubs and `process.env` after each file.
- Updated dependencies [dfae4a2]
  - @shared/coordination@0.1.2

## 3.31.3

### Patch Changes

- ef3d36d: Dependency bumps within the caution window: `effect`, `@effect/platform-bun`,
  `@effect/platform-node`, `@effect/sql-d1` and `@effect/opentelemetry` 4.0.7
  (with the matching root overrides for `@effect/platform-node-shared`,
  `@effect/sql-d1` and `@effect/sql-sqlite-do`), `jose` 6.2.14, `astro` 7.4.4,
  `@astrojs/solid-js` 7.1.0, `@opentelemetry/*` 0.223.0 and 2.12.0,
  `@growthbook/growthbook` 1.8.0, `@solidjs/start` 2.0.6, `cropperjs` 2.3.1,
  `lucide-solid` 1.59.0, `motion` 13.5.1, `vitest` and the `@vitest/*` packages
  5.0.5 (which clears the moderate dev-server file-read advisory). The root
  overrides for `@opentelemetry/core` (`^2.12.0`) and `seroval` (`~1.6.11`, which
  clears two moderate serialisation advisories) rise with them. `wrangler` stays on 4.149.0, which
  `@cloudflare/vite-plugin` pins exactly. `solid-js` stays on 1.9.15 (see the cire
  changeset for why).
- Updated dependencies [ef3d36d]
  - @osn/db@0.25.2
  - @shared/coordination@0.1.1
  - @shared/crypto@0.14.16
  - @shared/db-utils@0.9.2
  - @shared/email@0.16.10
  - @shared/observability@0.19.1
  - @shared/openapi-tools@0.1.8
  - @shared/rate-limit@0.3.10
  - @shared/turnstile@0.2.37

## 3.31.2

### Patch Changes

- 078d70d: `@simplewebauthn/server` moves to 14. The passkey begin routes keep their wire shape: credential descriptors still carry `type: "public-key"`, now set by `services/auth/webauthn-options.ts` because the library types it as any string. On the Worker the advertised algorithms stay EdDSA, ES256 and RS256; under Bun, which verifies ML-DSA-44, the library also offers ML-DSA-44 first.

## 3.31.1

### Patch Changes

- 66a7c30: On bun:sqlite, a refresh whose write fails removes everything it wrote: its new session, and its rotation record when that record landed before the failure, so the device can refresh the same token again. Both clean-ups match the record on the token's hash and the grant's own `rotated_at`. A record the clean-up cannot remove is logged at error as `Refresh rotation could not remove its own rotation record after a failed write`, annotated `restricted` only. On D1 the rotation is one batch, which commits whole or not at all.

  `verifyRefreshToken` returns the session's account, family, hash, authentication time and restriction deadline; the restriction's factor is read off the session row where it is needed.

  The auth service has no `invalidateAccountSessions`, which nothing called. The deletes that end every session on an account (recovery, erasure) and the one that ends every other device after a passkey change (`invalidateOtherAccountSessions`) are unchanged.

  Three metric descriptions read as what they count: `osn.auth.session.security_invalidation` is "Session invalidation sweeps, by the security change or revoke that triggered them", and the security-event and data-export counters drop their review labels. Names and attributes are unchanged.

- Updated dependencies [66a7c30]
  - @osn/db@0.25.1
  - @shared/crypto@0.14.15

## 3.31.0

### Minor Changes

- 403cd83: osn-api keeps its short-lived shared state on a Cloudflare Durable Object instead of Upstash Redis, and the `@shared/redis` package is deleted.

  - `@shared/coordination` (new): `CoordinationStore`, a SQLite-backed Durable Object class with one object per key — `increment`, `count`, `read`, `write`, `remove` (given `{ value }`, only while that is the live value; given `{ hits }`, only that many hits off the count), `claim`, `guess` (read the value and count one guess on the same record), `take` (read the value and remove it) and `swap` (replace the value only while it is the expected one, `null` for none), each atomic on its object, with expiry checked on read and an alarm that empties the object — and a typed client with a fail-closed fixed-window limiter. The client gets every object with `locationHint: "oc"`, so objects are created in Cloudflare's Oceania region. Only `read` and `count` are retried, once. A failed call reports its kind (`overloaded`, `reset`, `retryable`, `invalid_input` or `other`) to `onError`, never its message.
  - `@osn/api`: the hour- and day-window limiters, the per-account caps, the per-account export limiter, the per-IP deletion and restore limiters, the ceremony stores, the step-up token guard and the three lockout counters run on the `COORDINATION` binding. Every one fails closed; a failed ceremony call answers 503, and the log line for a failed store call carries its kind. The graph, organisation and recommendation limiters run on two new native bindings, `RL_USER_20_60` and `RL_USER_60_60`, and the account export's per-IP guard and `GET /account/deletion-status` on `RL_AUTH_IP_30_60`. Every route factory gets the bundle's stores. A code ceremony reads its entry and counts the guess in one call, keeping the count on the entry; passkey sign-in, passkey registration and step-up by passkey read and remove their challenge in one call. A discoverable passkey sign-in's challenge carries a MAC and an expiry, so `begin` stores nothing; `challengeId` is now `options.challenge`, and a used challenge's nonce stays claimed for a minute past the challenge's life. Registration `begin` makes one `swap` on every branch, so of two begins for one address at once only one sends a code, and it sends that code after it answers, so no branch waits on the mail. Cross-device approval stores no token: it reserves a session row for device B, which counts against the session cap, and records the account and profile; the poll takes the approved entry and, in one D1 batch with the profile read, turns that row into device B's session only while the row, the account and the profile still stand, so a revocation between approval and poll holds; the poll evicts nothing. Approve and reject each replace the pending entry in one `swap`, so one decision lands. At the session cap, only the approval that lands evicts the least recently used session, after its `swap`, so a lost race or a failed store call signs no device out; every other insert of a session row evicts at the cap first. The approval that lands writes its security event beside that eviction, each run to its end, and sends its notice either way; it reads the request and the approver's default profile side by side. A poll or approval that finds the request rejected or past its expiry deletes the entry after it answers. Independent store calls on the recovery and TOTP routes run side by side, and a refused recovery code records its failure while the read that classifies the refusal runs. A TOTP check counts the attempt before it compares the code, so attempts sent at once compare at most the threshold's worth of codes in a window, and a right code takes back its own count after the answer. A recovery-code or emailed-code lockout lookup answers the failures it counted with its verdict; a success skips the reset when none were counted, and otherwise takes back those failures, a recovery code after the answer and an emailed code beside its claim. A failure or attempt counted after the success's own read stands. A used step-up token's id stays claimed for the token's life, the verifier's 30-second clock tolerance and a minute, so a token verifies once. A right code's claim and a wrong code's delete at the cap remove only the entry that code's guess read, so a code begun meanwhile keeps its entry and the old code wins nothing. Email change complete claims its entry beside its D1 preflight, before it commits, so of two right codes, each with its own step-up token, one commits; a commit that fails after the claim has spent the code. Registration complete deletes its spent entry after the answer. A registration whose code could not be sent settles the entry its `begin` wrote in one call naming it: removed when nothing was sent, held a minute when the code may still arrive. Passkey sign-in `begin`, registration `begin` and recovery-code sign-in make the same store calls on every branch, and a lockout's audit row is written after the answer. An identifier or registration address over 255 characters is refused with 400. Rotated-session records move to D1, written in the same batch as the session that replaces them; the 6-hourly sweep deletes expired ones in chunks of 500 with a 75 ms pause between two chunks, at most `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS` chunks a run (10 when unset; staging and production set 100), and logs a warning when a run ends on a full chunk. `GET /health/coordination` writes, reads and removes a key through the store for a caller holding the `INTERNAL_SERVICE_SECRET` bearer (401 without it, 501 where it is unset), and the post-deploy smoke check asks it with that secret. The Worker's module is now `src/entry.ts`, which exports the handler and the `CoordinationStore` class. A deployed Worker without `COORDINATION`, or outside `local` without the `RL_USER_*` bindings, answers 503 on every route; a malformed `OSN_REFRESH_TOKEN_TTL` fails the boot. The Worker reads none of `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `REDIS_URL` or `REDIS_REQUIRED`, and does not depend on `@shared/redis`. The `osn.coordination.store.operations` counter is new, and so are `osn.retention.rows_deleted` and `osn.retention.cycle.duration`, one of each per sweep pass under `table`; `osn.auth.ceremony_store.entries` and `osn.auth.session.rotated_store.*` are removed.
  - `@osn/db`: a `rotated_sessions` table (migration `20261026102423_rotated_sessions`), indexed on `expires_at` and on `(account_id, family_id)`.
  - `@pulse/api`: every rate limiter is in memory, built from one budget table (`PULSE_WRITE_LIMITS`, `PULSE_IP_LIMITS` in `src/lib/rate-limit.ts`). It reads neither `REDIS_URL` nor `REDIS_REQUIRED`, and does not depend on `@shared/redis`.
  - `@shared/observability`: the `RotatedStoreAction`, `RotatedStoreResult` and `RotatedStoreBackend` metric attribute types are removed.
  - `@musubi/infra`: osn-api's dev Worker binds `COORDINATION` and the two per-user rate limits, and is bundled from `osn/api/src/entry.ts`. Dev leaves `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS` unset, as the parity and reads checks record.
  - `@shared/infra`: osn-api's secret inventory lists no Upstash secrets, and the workflow check lets osn-api's dev smoke check read `INTERNAL_SERVICE_SECRET`.
  - `@musubi/social`, `@pulse/web`: the privacy page names Cloudflare, not Upstash, for rate-limit state. Musubi's says Cloudflare hosts the databases in its Oceania region and keeps sign-in and rate-limit state there where it can, counting per-minute rate limits where a request arrives.
  - `@shared/crypto`, `@shared/rate-limit`: comments only.

### Patch Changes

- 403cd83: Writes that follow a read now hold only while what was read still holds.

  - Email change complete counts the changes in the last 7 days again inside each statement of its commit: the address changes and the audit row goes in only while fewer than two are on record, and the other sessions end only once that row is in. Of two changes that each passed the preflight with one on record, one commits and the other is refused with `Email change limit reached (2 per 7 days)`.
  - Accepting, declining or cancelling a connection request and removing a connection change the connection only while it is as read; one accepted, declined or removed in between is left, and the request is refused with `Pending request not found` or `Connection not found`. A connection request is written only while neither profile blocks the other and no connection stands between them, either way round; otherwise `Cannot send connection request` or `Connection already exists`, where two requests at once answered a database error. A block is inserted before the connections between the two are deleted. Of two unblocks at once, the second answers `Block not found`.
  - Adding a member, removing one, changing a role and updating an organisation write only while the caller's admin row and the member's row (and, for an admin removing a member, its plain-member role) are as checked. A caller demoted, or a member promoted or removed, in between changes nothing, and the request is refused with the message the checks give: `Only admins can add members`, `Only admins can remove members`, `Only the owner can remove an admin`, `Only admins can update the organisation`, `Member not found`, `Organisation not found` or `Profile is already a member`, where two adds of one profile at once answered a database error.
  - A refresh token's lazy delete of its expired session deletes it only while it is still expired, so a session another verify of the same token has just extended stays.

- 403cd83: Session revoke, consent re-grant, passkey counters and erasure cancel hold against a request that lands between their read and their write.

  - `DELETE /sessions/:id` revokes the device: every session in the family of the session its handle names, deleted in one statement. A handle the device has since refreshed past still finds its family, through the rotation records. A refresh rotation inserts the new session (copying the device and any restriction from the old row as it stands) before it deletes the old one, so a revoke, a reuse revoke or any account-wide sign-out that lands mid-rotation leaves no session behind it. A failed rotation keeps the old session. A grant that loses its swap removes what it wrote and answers the race message, as a concurrent grant does.
  - Re-approving an OIDC consent writes the merged scope only while the consent is as it was read. A revoke landing in between makes the approval start from exactly the scope it approved, never the withdrawn one; a second change in that window fails the approval with a 500 and writes nothing.
  - A passkey assertion's counter is written only while the stored counter still lets it through (below the new one, or both 0). Of two assertions verified against one counter, the second to write is refused with `Passkey verification failed` at sign-in and at step-up, as it is when they arrive in turn; a passkey deleted between the read and the write is refused too.
  - `deletion_jobs` gains `purge_started_at` (migration `20261030093003_deletion_job_purge_claim`). The fan-out and hard-delete sweeps stamp it before they purge anything; `POST /account/restore` cancels only while it is unset and the grace window is open, in the same statement, and answers `{ cancelled: false }` otherwise. A cancel that lands first leaves the sweep nothing to purge.
  - A cancel deletes only the job it read, and records one `account_deletion_cancelled` event per job: the event's id is derived from the account and the job, so of two cancels of one job the second answers `{ cancelled: false }` and writes nothing, and a cancel that read a job since cancelled and asked for again leaves the new job standing.
  - Sign out everywhere else, passkey add and delete, email change and erasure keep the caller's device, the whole session family of the live session the request named, not that one session id. The caller stays signed in through a refresh of that session in flight in another tab. A session already rotated out when the delete runs spares nothing, so a stale token cannot shield its family.
  - `POST /logout` ends the device: every session in the family of the session the cookie names, found from the live session or from the token's live rotation record, so a refresh of the same token in another tab cannot leave a session behind. `DELETE /sessions/:id` answers `revokedSelf` by that family, so the cookie is cleared when the caller's device went, whichever of its sessions the cookie holds. The restriction lift at passkey enrolment covers the whole family of the caller's live session, so a refresh in flight cannot leave its new session restricted.
  - `osn.auth.session.family_revoked` and its warning count a reuse revoke only when it removed a session; a stale replay whose family is already gone counts `reuse_detected` and logs at info.
  - `GET /sessions` marks `isCurrent` on the caller's device, the family of the session the cookie names, so a cookie the device refreshed past within the rotation grace window still marks its live session; an older one marks none.
  - `POST /logout` with a token rotated out more than the grace window ago counts as reuse, as `/token` does: `reuse_detected`, then `family_revoked` and a warning when it removed a session, and it deletes the family's rotation records so one token counts once.
  - `verifyRefreshToken` drops `createdAt`, `uaLabel` and `ipHash` from what it returns; no caller read them.
  - On bun:sqlite, a rotation that cannot remove its own new session after a failed write logs it at error, annotated with whether the session was restricted.

- Updated dependencies [403cd83]
- Updated dependencies [403cd83]
  - @osn/db@0.25.0
  - @shared/coordination@0.1.0
  - @shared/crypto@0.14.14
  - @shared/observability@0.19.0
  - @shared/rate-limit@0.3.9
  - @shared/email@0.16.9
  - @shared/turnstile@0.2.36

## 3.30.3

### Patch Changes

- d9c5c7d: `GET /graph/internal/profile-search` takes an optional `requesterId` and, when given one, leaves out the requester and every profile with a block against them, either way round, in the same statement, so the page still fills to its limit. Without it the results are as before.

## 3.30.2

### Patch Changes

- Updated dependencies [e54a834]
  - @shared/db-utils@0.9.1
  - @osn/db@0.24.15
  - @shared/crypto@0.14.13

## 3.30.1

### Patch Changes

- 34b2468: Dev sign-in mounts only on a named tier, and the origin guard exempts only requests that carry credentials.

  The dev sign-in routes now need `OSN_ENV` set to `local`, `dev` or `development`. An unset `OSN_ENV` leaves the routes unmounted, even with `DEV_LOGIN_SECRET` bound, although every other gate still reads unset as `local`. `bun run dev` names `local` for itself when `OSN_ENV` is unset (`dev:app` starts `src/local.ts` with `--devloop`), and a value in `osn/api/.env` still wins. `bun run start` takes no default. `wrangler dev`, the E2E stack and the musubi dev stack already set the tier.

  The secret no longer travels in a URL. `GET /dev/login` serves a form that posts the secret to `/dev/login/form`, which signs in and redirects to an allowlisted `return_to`. A `secret` query parameter is refused with 422. The form POST is exempt from the origin guard by its exact path: it needs the secret in its body, so a cross-site form has nothing to borrow.

  Under `/internal`, `/graph/internal` and `/organisations/internal`, the origin guard now skips the `Origin` check only for a request carrying `Authorization: Bearer …`, the service secret that service registration and key revocation compare. `Authorization: ARC …` stays exempt on every path. A request there with no credential header, or with another scheme, is checked like any other route. Every caller already sends one of the two headers.

## 3.30.0

### Minor Changes

- 0a77bba: Signing out everywhere else, and revoking cire's connection, now also end the account's cire organiser sessions. After the OSN side succeeds, osn-api asks cire-api's `POST /internal/revoke-organiser-sessions` to end the sessions of every profile on the account, in the background, so the response never waits for cire. Only an account that has signed in to cire (it holds a consent row for cire's client) is sent; revoking any other app's connection leaves cire alone. A refused, redirected or failed call is an error log and an `osn.auth.cire_session.revocations` count; nothing retries it. Signing out everywhere else also deletes the account's OIDC authorization codes in flight.

  osn-api reads three new settings: `CIRE_INTERNAL_REVOKE_URL` (cire-api's origin, HTTPS or HTTP to a loopback host), `CIRE_OIDC_CLIENT_ID` (`cid_cire`) and the optional secret `CIRE_INTERNAL_REVOKE_SECRET`, at least 32 characters, which cire-api must hold too. With any of them unset or unusable, each such request logs a warning and sends nothing. The secret inventory holds the secret as optional on osn-api and cire-api on both tiers, as one shared value, at least 32 characters on dev and production. The musubi dev stack sets the URL and client id, and `bun run dev` gives osn-api the local cire-api's URL.

## 3.29.17

### Patch Changes

- Updated dependencies [5bf9d31]
  - @shared/db-utils@0.9.0
  - @osn/db@0.24.14
  - @shared/crypto@0.14.12

## 3.29.16

### Patch Changes

- 75ebdfb: Move the monorepo's drizzle-orm from 1.0.0-rc.4 to 1.0.0-rc.5 and drizzle-kit to
  1.0.0-rc.5 in the db packages. The repository patch that keeps bound values out
  of drizzle's errors and logs is ported to rc.5 and now also drops `params` from
  the Effect query error's JSON.
- Updated dependencies [75ebdfb]
  - @shared/db-utils@0.8.3
  - @shared/crypto@0.14.11
  - @osn/db@0.24.13

## 3.29.15

### Patch Changes

- acc966b: The Resend transport logs every failed send as `email.dispatch_failed` (template, reason, HTTP status, Resend's error code and a fixed reading of its message, never the recipient, message text or key) and every send a caller's timeout cuts off as `email.dispatch_interrupted`. A send a caller's timeout cuts off aborts its request, and a refusal's error body is read only up to 4096 bytes. When a sign-up code's send fails or takes over ten seconds, osn-api answers the sign-up as it answers every other one. A refused send removes that request's pending entry, so the next "Resend code" sends a new code; a send that timed out or never got an answer, whose code may still arrive, holds the entry for one minute.
- Updated dependencies [acc966b]
  - @shared/email@0.16.8

## 3.29.14

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @osn/db@0.24.12
  - @shared/crypto@0.14.10
  - @shared/db-utils@0.8.2
  - @shared/email@0.16.7
  - @shared/observability@0.18.12
  - @shared/openapi-tools@0.1.7
  - @shared/rate-limit@0.3.8
  - @shared/redis@0.8.7
  - @shared/turnstile@0.2.35

## 3.29.13

### Patch Changes

- Updated dependencies [a3364fb]
  - @shared/observability@0.18.11
  - @shared/crypto@0.14.9
  - @shared/email@0.16.6
  - @shared/turnstile@0.2.34

## 3.29.12

### Patch Changes

- cfe1171: The consent page's context read allows 60 requests a minute per IP on every stage.

## 3.29.11

### Patch Changes

- 961a09e: The dev tier is built in its own Cloudflare account by three new Alchemy stacks here and the cire stack, deployed from `deploy.yml`.

  - `@shared/infra`: every dev host derived from one `DEV_DOMAIN`, a guard that refuses a stack run against the wrong account or with a `.env` file Bun would load, a migrations flattener, prebuilt Workers with assets and sites with an entry module, seed imports, the stack-to-Worker map, `plainVars` for the names a tier holds as plain vars while another holds them as secrets, the `dev-hosts` and `plan-summary` commands, a check that refuses a prebuilt site not built for the stage's hosts, and on dev a `requireSecrets` refusal of a live Stripe key or a short dev sign-in secret. `secrets:check-github` also requires the secrets only workflows read (`WORKFLOW_SECRETS`: on dev `ASTRO_KEY` and the Access service token) and, on dev, the read-only account token. `token:check` takes `--tier`, and on dev also refuses a token that can act on another account's zone, a production zone, or no `DEV_DOMAIN` zone.
  - `@musubi/infra` (osn-api, its database and seed, musubi social, musubi landing), `@zap/infra` (zap-api and its first dev database) and `@pulse/infra` (pulse landing): the stacks, with version preview URLs off on every Worker.
  - `@pulse/landing`: `/api/geo` moves into one handler shared by the Pages Function and a new Worker entry, which serves it on dev beside the assets.
  - `@osn/api`, `@osn/db`, `@zap/api`, `@zap/db`: the old dev tier's Wrangler deploy and migration paths are gone (`[env.dev]` in `osn/api/wrangler.toml`, `db:migrate:dev`, zap-api's `deploy:dev`). Production configs are unchanged.

- Updated dependencies [961a09e]
  - @osn/db@0.24.11
  - @shared/crypto@0.14.8

## 3.29.10

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.
- Updated dependencies [569c73b]
  - @osn/db@0.24.10
  - @shared/crypto@0.14.7
  - @shared/db-utils@0.8.1
  - @shared/email@0.16.5
  - @shared/observability@0.18.10
  - @shared/redis@0.8.6
  - @shared/turnstile@0.2.33

## 3.29.9

### Patch Changes

- 9a8ef42: Musubi stops calling itself "OSN" where its users can see it. The tab title, the wordmark, the Settings and Connections subtitles, the Connected apps panel and the consent screen now say Musubi, and a first-party app's badge on the consent screen reads "Verified by Musubi". The Terms of Service and Privacy Notice govern "your Musubi account", and both pages are dated 2026-10-17.

  `@shared/email`: the twelve account emails osn-api sends (sign-up, step-up, recovery and email-change codes, and the security notices) take the identity instance's name as `instanceName` in their data and escape it in HTML, so the package names no product of its own. Every send of those templates must now pass it.

  `@osn/api`: `AuthConfig` gains `instanceName`, set to "Musubi" in `build-deps.ts` until it becomes a setting, and osn-api passes it to every account email. The account-export download is named after it (`musubi-account-export.ndjson`). The `age_restricted` response's message no longer names a product. The passkey prompt and authenticator-app label say Musubi: `OSN_RP_NAME` is "Musubi" in production and local, "Musubi (dev)" and "Musubi (staging)" on those tiers, and falls back to the instance name when unset. Existing passkeys and authenticator codes keep working, since neither is checked against the name. Dev sends account email from `Musubi <hello@musubi.social>`, which needs `musubi.social` verified in Resend before it deploys; production still sends from `hello@cireweddings.com`.

  `@osn/auth-ui`: `RecoveryCodesView` takes a required `productName` prop and saves the codes as `<product>-recovery-codes.txt`; `recoveryCodesFileName()` is exported.

  `@osn/client`: a network failure on the authorize flow reads "Could not reach the server" instead of naming OSN.

  `@musubi/landing`: the footer's "Docs" link to a source repository is gone, with the `PUBLIC_DOCS_URL` build variable that set it. The README and code comments call the site Musubi's.

- Updated dependencies [9a8ef42]
  - @shared/email@0.16.4

## 3.29.8

### Patch Changes

- 130d873: Move to drizzle-orm and drizzle-kit 1.0.0-rc.4, and make a database migration
  one flat timestamped file.

  `@shared/db-utils`: `Db` is `SQLiteAsyncDatabase<"sync" | "async", unknown>` and
  takes no schema type; `createDrizzleClient`, `createD1Db`, `makeDbLive` and
  `makeD1DbLive` no longer take a schema. `driverErrorText` reads a failed
  query's reason through its whole `cause` chain, since drizzle 1.0 wraps a
  failed statement in `DrizzleQueryError` on bun:sqlite as on D1.

  `@osn/api`: the handle and email races read the database's reason through
  `driverErrorText`, so a handle taken in a race answers "Handle already taken"
  on D1 instead of a database error.

  `@osn/db`, `@pulse/db`, `@zap/db`: `db:generate --name <snake_case>` writes the
  next migration as `drizzle/<YYYYMMDDHHMMSS>_<name>.sql`; `db:migrate` runs it
  too. `drizzle/meta/` is gone. `@osn/db` declares `users.handle` unique through
  the `users_handle_unique` index the database already holds.

- Updated dependencies [130d873]
  - @shared/db-utils@0.8.0
  - @shared/crypto@0.14.6
  - @osn/db@0.24.9

## 3.29.7

### Patch Changes

- 11d24cb: The D1 integration file no longer times out on a busy machine. Its bulk
  fixtures (the co-member fan-out's 1,522 rows, the friend-of-friend test's 191
  and the profile-list tests' 150 and 62) are written inside workerd as one D1
  batch per test, instead of a proxied `prepare` and `bind` per statement, and
  every test and hook in the file runs on a 30-second budget. Test-only: nothing
  that ships changes.

## 3.29.6

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @osn/db@0.24.8
  - @shared/crypto@0.14.5
  - @shared/db-utils@0.7.6
  - @shared/email@0.16.3
  - @shared/observability@0.18.9
  - @shared/openapi-tools@0.1.6
  - @shared/rate-limit@0.3.7
  - @shared/redis@0.8.5
  - @shared/turnstile@0.2.32

## 3.29.5

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- Updated dependencies [ddece0f]
  - @osn/db@0.24.7
  - @shared/crypto@0.14.4
  - @shared/db-utils@0.7.5
  - @shared/email@0.16.2
  - @shared/observability@0.18.8
  - @shared/rate-limit@0.3.6
  - @shared/redis@0.8.4
  - @shared/turnstile@0.2.31

## 3.29.4

### Patch Changes

- 7dc62af: Update Wrangler across Worker and D1 workspaces. Enable unredacted native traces in local and dev Worker tiers, and configure query-string redaction while production and staging trace rollout is gated on live URL checks.
- Updated dependencies [7dc62af]
  - @osn/db@0.24.6
  - @shared/crypto@0.14.3

## 3.29.3

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @osn/db@0.24.5
  - @shared/crypto@0.14.2
  - @shared/db-utils@0.7.4
  - @shared/email@0.16.1
  - @shared/observability@0.18.7
  - @shared/openapi-tools@0.1.5
  - @shared/rate-limit@0.3.5
  - @shared/redis@0.8.3
  - @shared/turnstile@0.2.30

## 3.29.2

### Patch Changes

- Updated dependencies [8e0cb0d]
  - @shared/email@0.16.0

## 3.29.1

### Patch Changes

- Updated dependencies [36c1fce]
  - @shared/email@0.15.0

## 3.29.0

### Minor Changes

- 02e80c7: The Resend transport can send to a local Resend emulator instead of Resend. `ResendEmailConfig.apiUrl` replaces `https://api.resend.com` with an emulator's origin. It accepts only a loopback origin with no credentials, path, query or fragment: `localhost`, `127.0.0.1` or `[::1]` over http or https, or a `*.localhost` name over https only, since a resolver decides where such a name goes. `makeResendEmailLive` throws on anything else. `resendApiUrlProblem` exports that check. Unset or blank keeps Resend's own origin.

  osn-api reads it from `RESEND_API_URL`. Locally, with `RESEND_API_KEY` also set, mail goes through the Resend transport to that emulator instead of the in-memory recorder. In a non-local env, osn-api refuses to boot while the variable holds any non-blank value, and the production deploy refuses to run while it exists as a secret. The email sections of `.env.example` and `.dev.vars.example` now describe Resend first.

  The log redaction deny-list gains `apiKey` and `apiToken`, the bearer fields of the Resend and Cloudflare email transport configs, so a logged transport config never shows its key.

### Patch Changes

- Updated dependencies [02e80c7]
  - @shared/email@0.14.0
  - @shared/observability@0.18.6
  - @shared/crypto@0.14.1
  - @shared/turnstile@0.2.29

## 3.28.13

### Patch Changes

- 0da7ae1: Queries that filter by a list of ids now bind the list as one JSON parameter (`jsonEachIn`) instead of one parameter per id, so their parameter count no longer grows with the list and cannot pass D1's limit of 100: in `@osn/api` the profile and organisation search probes, the graph list hydrations, the profile-display batch read, the account-email lookup and the erasure, export and passkey reads; in `@pulse/api` the data-subject export and the erasure batch; in `@zap/api` the export reads.

  `@pulse/api`: `/internal/account-export` accepts at most 50 profile ids, the same cap as `/internal/account-deleted`, and answers 422 above it.

## 3.28.12

### Patch Changes

- fd3ca2e: Make two flaky `@osn/api` tests deterministic. No runtime behaviour changes.

  - `tests/lib/background.test.ts`, "is a no-op reference outside a request": the test waited a fixed 10 ms for the detached fiber and failed in CI when the scheduler was slower. The forked effect now resolves a promise and the test awaits it, so it passes whenever the work runs and fails on Vitest's timeout if `forkBackground` stops running work outside a request.
  - `tests/services/recovery-session.test.ts`, "a rotation late in the window mints a token that dies with the row": the session's deadline came from the real clock and the test read the clock again afterwards, so a second boundary between the two reads left 29 seconds instead of 30. The test now freezes `Date` at a fixed base before issuing the session and moves it by a whole number of seconds.

  Two doc comments in `src/lib/background.ts` now say what the no-op sink drops (the completion promise) and what still happens (the work runs).

## 3.28.11

### Patch Changes

- Updated dependencies [f2f244d]
  - @shared/crypto@0.14.0
  - @shared/observability@0.18.5
  - @shared/email@0.13.2
  - @shared/turnstile@0.2.28

## 3.28.10

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @osn/db@0.24.4
  - @shared/crypto@0.13.11
  - @shared/db-utils@0.7.3
  - @shared/email@0.13.1
  - @shared/observability@0.18.4
  - @shared/openapi-tools@0.1.4
  - @shared/rate-limit@0.3.4
  - @shared/redis@0.8.2
  - @shared/turnstile@0.2.27

## 3.28.9

### Patch Changes

- ffe22ab: Document cire's owner notices as a third caller of `POST /internal/accounts/emails`.
- Updated dependencies [ffe22ab]
  - @shared/email@0.13.0

## 3.28.8

### Patch Changes

- Updated dependencies [2aad97e]
  - @shared/email@0.12.0

## 3.28.7

### Patch Changes

- Updated dependencies [30946c9]
  - @shared/email@0.11.0

## 3.28.6

### Patch Changes

- a575226: `drizzle-orm` is patched so a failed query's error message carries only the SQL
  text, and its bound values sit on a non-enumerable `params` field. A failed
  write no longer puts personal data into log lines, `String(e)` reasons or
  exported span exceptions. `@shared/dev-urls`: its test mirroring the cire
  `WEB_ORIGIN` rule follows the stricter exact-origin check.

## 3.28.5

### Patch Changes

- 478743b: Add an optional `sendBatch` to `EmailService`: the Resend transport sends up to 100 emails in one `POST /emails/batch`, all or nothing, so a sender with a fixed budget of outbound requests (a Worker cron) can mail many people for one request. Existing `send` callers are unchanged.

  Add the `rsvp-change-digest` email template: cire's daily note to a wedding's organisers that guests changed their RSVPs, with counts per kind of change, the wedding's name and a link to the organiser portal, and no guest name. `@osn/api` only rewords the documentation of the `account:email-read` scope and `POST /internal/accounts/emails`, whose one caller, cire-api, now also uses it for this digest; no behaviour changes.

- Updated dependencies [478743b]
  - @shared/email@0.10.0

## 3.28.4

### Patch Changes

- Updated dependencies [0a37a96]
  - @shared/db-utils@0.7.2
  - @osn/db@0.24.3
  - @shared/crypto@0.13.10

## 3.28.3

### Patch Changes

- b229bf5: Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner.
  Comments and test strings only; no behaviour changes.
- Updated dependencies [b229bf5]
  - @shared/crypto@0.13.9

## 3.28.2

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.
- Updated dependencies [76aa4f6]
  - @osn/db@0.24.2
  - @shared/observability@0.18.3
  - @shared/crypto@0.13.8
  - @shared/email@0.9.2
  - @shared/turnstile@0.2.26

## 3.28.1

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/observability@0.18.2
  - @shared/crypto@0.13.7
  - @shared/email@0.9.1
  - @shared/turnstile@0.2.25

## 3.28.0

### Minor Changes

- c281004: Add `POST /internal/accounts/emails` to osn-api, which resolves OSN profile ids to the address of the account that owns each. It is ARC-authenticated behind a new `account:email-read` scope, capped at 100 ids per call, and omits any id it cannot answer for rather than saying why — so it is not an existence oracle. Adds the `registry-gift-summary` email template it exists to serve.

### Patch Changes

- Updated dependencies [c281004]
  - @shared/email@0.9.0

## 3.27.2

### Patch Changes

- 8734a58: Stop the same-second passkey-provenance test from depending on the wall clock. It enrolled two credentials back to back and asserted they shared a unix second; when the second turned over between them the precondition failed in the test's own setup, before the guard it exists to check ever ran. Both rows are now stamped onto one named second.

## 3.27.1

### Patch Changes

- 98fd9ee: Take the patch-tier dependency upgrades from the 2026-09-11 review: `jose`
  6.2.10 → 6.2.12 (refactors and performance work on the JWS/JWE cores and the
  JWKS key-import path, no semantic change to any acceptance check),
  `@elysiajs/openapi` 1.4.15 → 1.4.16 (additive — OpenAPI 3.1, regex path scopes,
  `withHeaders` headers), `@kobalte/core` 0.13.13 → 0.13.14 (three bug fixes,
  including `aria-hidden` preserved during modal handoff) and `@upstash/redis`
  1.38.3 → 1.38.4.

  The `@upstash/redis` release is a read-your-writes fix, not the CI-only change
  its commit range suggests: 1.38.3 wrote the `upstash-sync-token` header onto the
  client _after_ the request headers were merged, so the token only reached
  Upstash on the following call and every read was one request behind on replica
  consistency. `readYourWrites` defaults on and `shared/redis/src/upstash.ts` does
  not disable it, so this covers the rate-limit counters and the ceremony stores.

  `@elysiajs/openapi` 1.4.16 also changes what the generator emits, which the
  OpenAPI freshness job catches: nullable schemas now carry `nullable: true`
  beside a type array rather than beside an `anyOf`, and
  `stripRedundantNullable` only recognised the `anyOf` spelling. It now accepts
  either, so the shipped documents stay free of a keyword OpenAPI 3.1 does not
  have. `shared/openapi/*.json` are regenerated: 3.1.2 rather than 3.1.0 (the
  plugin sets the version itself now, so the hard-coded value in each app's
  `documentation` block is dropped), and one `anyOf` of consts is emitted as an
  `enum`. The Swift package builds against both regenerated documents.

- Updated dependencies [98fd9ee]
  - @shared/crypto@0.13.6
  - @shared/openapi-tools@0.1.3
  - @shared/redis@0.8.1

## 3.27.0

### Minor Changes

- 73a8454: `OSN_TOTP_ENCRYPTION_KEY` can now be rotated without every enrolled user
  re-enrolling their authenticator.

  osn-api holds the key as a version-to-key ring built from `OSN_TOTP_ENCRYPTION_KEY`
  and a new optional `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS`. New ciphertext is written
  under the highest version present, and each successful code check re-encrypts its
  own row under the current key — inside the same conditional UPDATE that consumes
  the RFC 6238 step, so single use is unchanged and no read-then-write is
  introduced. The outgoing key drains as people use their second factor: no bulk
  job, no downtime. A re-encryption that fails never fails the verify; the row
  stays where it is and the next check tries again.

  A row's `key_version` is a hint rather than a lookup key. Decryption tries every
  configured key and takes whichever opens the row, because a rotation stages its
  two Worker secrets some time apart and in that window a row's stamp and the key
  it is really under disagree — selecting on the stamp would refuse those rows, and
  a row rewritten during the disagreement could never be opened again. Trial
  decryption is sound because AES-GCM authenticates, and the accountId is still
  bound in as additional authenticated data on every attempt, so a row copied onto
  another account opens under nothing.

  A credential no configured key can open is now the same generic failure as a
  wrong code rather than a 500, closing an oracle that told an unauthenticated
  caller at `POST /login/recovery/totp/complete` whether an account had a second
  factor at all. It is counted as `osn.auth.totp.verified{result="unreadable"}`,
  alongside a new `osn.auth.totp.rekeyed{result}` counter for the drain.

  Booting with only `OSN_TOTP_ENCRYPTION_KEY` set behaves exactly as before. The
  previous-key secret is optional in every tier, but not lenient: present and
  malformed fails the boot, as the current key does.

### Patch Changes

- Updated dependencies [73a8454]
  - @shared/observability@0.18.1
  - @osn/db@0.24.1
  - @shared/crypto@0.13.5
  - @shared/email@0.8.2
  - @shared/turnstile@0.2.24

## 3.26.1

### Patch Changes

- f9cffd9: The post-recovery passkey-enrolment screen now gets the whole fifteen minutes the
  restricted session grants, instead of dying after five.

  Two deadlines were in play and only the shorter reached the browser. The session
  row lives `RECOVERY_SESSION_TTL_SEC` (900 s); the access token in the same
  response was signed with `accessTokenTtl` (300 s). `<RecoveryLoginForm>` holds
  that session without adopting it — it must, because `@musubi/social` unmounts the
  flow the moment a session is published, and a `aud: "osn-recovery"` token is one
  every ordinary route rejects. Holding it also puts the flow outside `authFetch`,
  where silent refresh lives. So a user who read the screen for six minutes and
  pressed "Add a passkey" sent a dead bearer and got a 401, with ten minutes of
  their window unspent.

  `@osn/client` gains `refreshHeldSession`: a `/token` grant that returns a fresh
  token set **without adopting it**. It reuses the existing single-flight grant, so
  a held-session refresh and a cold-start bootstrap still produce one request —
  two would replay a rotated cookie, which is what revokes a session family.
  `<RecoveryLoginForm>` refreshes 30 s before each token expires.

  `refreshHeldSession` resolves to a new exported `HeldSession` — `{ held: true;
  session: Session }` — rather than a bare `Session`. `adoptSession` and
  `setSession` still take a plain `Session`, so a caller cannot write
  `adoptSession(await refreshHeldSession())`: that is precisely the mistake
  holding rather than adopting exists to rule out, and it is now a compile error
  instead of a token minted for the recovery audience getting published as an
  ordinary session. Every caller unwraps `.session` once it has decided to keep
  holding it.

  `@osn/api` caps a restricted session's access token at the life its own row has
  left, at both issuance sites. Rotation carries the absolute deadline forward
  rather than extending it, so without the cap a grant late in the window minted a
  full-length token outliving the row behind it. Nothing was granted by such a
  token — the enrolment bypass tests the row, not the token — but the browser was
  told a deadline the server would not honour, and the screen showed a live button
  that every request refused. Capped, the last token of the window expires exactly
  when the row does, so the timed-out screen and the session's death coincide and
  the client needs no copy of the fifteen minutes. An ordinary session is
  untouched: the cap only ever applies where `restricted_until` is set.

  The refresh loop is bounded by the server rather than by a client-side constant:
  once a token arrives with less than the refresh lead on it, that token is the
  deadline and the screen waits it out. A refused grant is retried on a halving
  gap first, because `@osn/client` reports a transient 5xx exactly like a dead
  cookie and giving up on the first refusal would cost the user the window this
  change exists to return.

## 3.26.0

### Minor Changes

- f756993: Let an account at the passkey cap complete a recovery.

  An account holding `MAX_PASSKEYS_PER_ACCOUNT` credentials that lost its last
  device was unreachable: it could not enrol another, and it could not delete one
  to make room, because deleting needs a WebAuthn step-up and a restricted
  recovery session cannot mint a step-up at all.

  An enrolment from a restricted recovery session is no longer refused at the cap,
  or at any count — a count-based refusal there is an account nobody can reach
  again. What keeps the count from ratcheting instead is a reclaim, one credential
  above the cap, and it can only take back the slots that same recovery lent:
  `recovery` provenance _and_ created at or after the account's recorded recovery
  instant, deleted in the same batch as the insert that replaces them.

  Nothing that predates the recovery is ever taken. That bound is the point rather
  than a detail: passkey provenance is stamped once and never updated, so a
  credential an earlier recovery lent still reads `recovery` long after it has
  become the account's real, daily device — and the cooldown puts the earliest
  second recovery at the moment that credential matures. Where there is nothing of
  its own to reclaim, the enrolment still happens and the account ends a credential
  above the ceiling.

  An ordinary enrolment at the cap is refused exactly as before, and no credential
  the account established for itself can be reclaimed.

  Adds the `passkey_reclaimed` security-event kind and the
  `osn.auth.recovery.passkey_reclaim` counter (`headroom_used`, `reclaimed`,
  `ceiling_yielded`).

### Patch Changes

- Updated dependencies [f756993]
  - @shared/observability@0.18.0
  - @shared/crypto@0.13.4
  - @shared/email@0.8.1
  - @shared/turnstile@0.2.23

## 3.25.0

### Minor Changes

- 46023fa: Gate passkey deletion and email change on credential provenance, not on wall clock alone

  A passkey registered a minute ago under an emailed code minted a step-up token indistinguishable from one the user had held for a year, so the narrow allow-lists on `passkey_delete` and `email_change` constrained only the direct path. Registering a credential and asserting it reached both gates in two hops.

  `passkeys.provenance_amr` now records the effective strength of the ceremony chain behind each credential, inherited so the pivot cannot be laundered by another hop, and `accounts.last_recovered_at` opens a 72-hour window after any recovery. A credential that predates the recovery acts immediately; one the recovery produced waits. Adds `POST /recovery/disown`, the single-use "this wasn't me" lever carried by the recovery notice, which revokes the credentials that recovery enrolled, every session on the account, and the window itself.

  The disown route answers the same `202` on every branch a caller without the token can reach, and a `500` on one they cannot: a database failure after the token has matched. That branch is the difference between the lever having fired and not, so it is reported rather than hidden, and the token is put back for a second attempt. A token reaches only the recovery it was minted for — a later recovery keeps its own credentials and its own window.

### Patch Changes

- Updated dependencies [46023fa]
  - @osn/db@0.24.0
  - @shared/email@0.8.0
  - @shared/observability@0.17.0
  - @shared/redis@0.8.0
  - @shared/crypto@0.13.3
  - @shared/turnstile@0.2.22

## 3.24.0

### Minor Changes

- 5e47301: Email and TOTP account recovery routes

  The three public endpoints that let a locked-out user back in, each ending in the
  restricted recovery session the audience work built:
  `POST /login/recovery/email/{begin,complete}` and
  `POST /login/recovery/totp/complete`. Neither factor is a login factor and
  neither mints an ordinary session — both produce an `osn-recovery` token that
  can enrol a passkey and nothing else, and enrolling one is what lifts the
  restriction.

  `begin` takes an **email address, not a handle**. `/login/passkey/begin` accepts
  a handle because it sends nothing; this endpoint puts mail in somebody's inbox,
  and a handle is public, so accepting one would turn a public identifier into a
  way to mail a stranger. The check is syntactic and never touches the database,
  so refusing a handle discloses nothing.

  **A uniform 202 is not enough, because the send is the oracle.** Every existing
  OTP send awaits the provider, and a Resend round trip is hundreds of
  milliseconds against a sub-millisecond database probe — so response latency
  separates a resolving identifier from a non-resolving one however identical the
  body is. The send is dispatched detached with a timeout, and the non-resolving
  branch makes the same number of store round trips, so both return at probe cost.
  A test parks the transport on a gate, asserts the response returns anyway, then
  releases it and asserts the mail actually went — the second half is what stops a
  fibre that never runs from passing like one that works.

  **And closing that at `begin` alone would only move it to `complete`.** `begin`
  answers 202 either way but parks a code only for an address that resolves, so
  the attack is two calls: `begin` for a candidate address, then `complete` with a
  wrong code, timed. Every store here is an HTTP hop to Upstash in each tier but
  `local`, so a branch that makes two hops answers measurably sooner than one that
  makes four. All three routes therefore pin a fixed count on every branch —
  `begin` two, `/login/recovery/email/complete` four, and
  `/login/recovery/totp/complete` whatever `checkTotpCode` costs — padded to the
  costliest real branch rather than the cheapest, since padding down is the same
  oracle upside down. The TOTP route matters most: it takes an email address as
  readily as a handle, so a cheap non-resolving branch there lets a stranger ask
  whether an address has an OSN account at all. Its padding lives beside
  `checkTotpCode` as `burnTotpCheckCost`, so a round trip added to one is added
  where the other will be read. The padding is reads even where it stands in for a
  write — what a caller can time is the number of hops, and a probe write would
  leave a counter key behind per request. Wall-clock assertions would be flaky and
  would pin nothing against an in-memory store, so the guard counts calls: the
  stores are wrapped and every branch is asserted to make the same number.

  **The recipient is the victim**, so the flood control is per resolved account (3
  per 24 h) as well as per IP: the address is the account holder's own, a rotating
  fleet already defeats per-IP keys at this issuer, and an endpoint that trains a
  user to expect unsolicited recovery mail is doing a phisher's groundwork. The
  cap is keyed on the resolved `accountId` and never on the submitted identifier,
  or it would double as an existence oracle, and a capped call returns without
  parking a code — replacing the code the user is holding would be a denial of
  service dressed as flood control.

  Completion matches `consumeRecoveryCode` rather than inventing a second, quieter
  ceremony: every session on the account is revoked and an `account_recovered`
  audit row is written in the same batch, before the new session exists, and a
  `recovery-used` notice is detached afterwards.

  Two things beyond the issue, both found by attacking the plan before writing it:

  - **The TOTP lockout counter is now scoped by ceremony.** `checkTotpCode` is
    shared with `POST /step-up/totp/complete`, which is authenticated; the new
    recovery route is not, and it accepts a public handle. On a shared counter,
    five requests from anyone who knew a handle would have locked that account's
    step-up for fifteen minutes — taking `passkey_register`, `recovery_generate`,
    `totp_enroll`, `totp_disable`, `account_delete` and `account_export` with it
    for any user whose only non-passkey factor is TOTP — repeatedly and
    indefinitely. `checkTotpCode` now takes a required `scope` and keys the two
    surfaces apart; the lockout metric gains a bounded `scope` attribute so a
    dashboard can tell which surface is under attack.
  - **A failed `complete` with no pending code does not move the lockout
    counter.** It is not a guess against anything, and counting it would hand
    anyone who knows the identifier a lever to lock the owner out of their own
    recovery without ever trying a digit.

  `AuthMethod` gains `email_recovery` and `totp_recovery`. That union is pinned by
  a test whose whole purpose is to stop OTP primary login creeping back, so the
  pin now carries the argument rather than just the members: what separates these
  from the factor `[[passkey-primary]]` removed is not the name but the audience —
  a restricted session refused by all seven verifiers, accepted by one resolver,
  and dead in fifteen minutes.

### Patch Changes

- Updated dependencies [5e47301]
  - @shared/observability@0.16.0
  - @shared/email@0.7.0
  - @shared/redis@0.7.0
  - @shared/crypto@0.13.2
  - @shared/turnstile@0.2.21

## 3.23.1

### Patch Changes

- 6bb25f2: Route every detached background send through a per-request sink that the Worker
  entry hands to `ExecutionContext.waitUntil`.

  On workerd a promise never passed to `waitUntil` may not run once the response
  is returned, so all seven `Effect.forkDetach` notification sites could silently
  drop their outbound email on the deployed Worker. It diverges only there — on
  the Bun dev server the fibre completes, so no unit test, local run or
  `wrangler deploy --dry-run` could observe it.

## 3.23.0

### Minor Changes

- 2aedc02: The `osn-recovery` token audience, for restricted recovery sessions

  Account recovery has to end in a session that can enrol a fresh passkey and do
  nothing else. This adds that primitive. **No route mints one yet** — the
  recovery endpoints are separate work, and the tests are this change's reader.

  The restriction is a distinct access-token audience, `osn-recovery`, not a
  column. There is no single guard a column could be checked in: four entry points
  in osn-api verify access tokens, and `pulse/api`, `zap/api` and `cire/api` verify
  the same token over JWKS with no access to OSN's database. All seven already pin
  `osn-access`, so all seven reject the new audience with **no change to any of
  them** — fail-closed by construction, and not waiting on three other services to
  deploy. `resolvePasskeyEnrollPrincipal` is the only resolver taught to accept it,
  which makes `/passkey/register/begin` and `/complete` the only two routes it
  reaches.

  `sessions.restricted_until` (new column, migration `0008`) is the source of truth
  for **rotation**, not for request-time authorisation: `refreshTokens` copies it
  forward and re-mints on the recovery audience, or the restriction would die on
  the first silent refresh five minutes in. It also pins an absolute 15-minute
  expiry that never slides — and that guard has to be explicit, because a
  restricted session's whole life sits inside half of a 30-day TTL, so the sliding
  window's own condition is always true for exactly the session that must expire on
  schedule. `completePasskeyRegistration` clears the column and restores an
  ordinary TTL, which is what lifts the restriction.

  A recovery-audience caller **bypasses the passkey step-up gate**, deliberately:
  losing a phone does not delete its passkey row, so the gate would otherwise block
  the common recovery case. The alternative — letting a restricted session mint
  step-up tokens — would hand it `/recovery/generate`, `DELETE /account`,
  `GET /account/export` and `/account/email/complete` as well.

  That bypass is the one grant of privilege here, and it is priced rather than
  assumed. `issueRecoverySession` takes a **required** `amr` — `"otp"`, `"totp"` or
  `"webauthn"` — refuses at mint time anything `passkeyRegisterAllowedAmr` does not
  admit, and records it in `sessions.restricted_amr` (new column, migration
  `0009`), which rotation carries forward alongside the deadline.
  `beginPasskeyRegistration` reads that column back off the caller's own session
  row, so its `caller` argument is now the session's hash
  (`{ recoverySessionHash }`) rather than a boolean the route asserted from the
  token's audience: no route can mint a session whose factor the gate would have
  refused, and narrowing the allow-list withdraws the bypass from sessions already
  issued.

  Two predicates were added to the write that lifts the restriction, which is the
  one place a restricted session becomes a full one. It is now scoped to the
  caller's `account_id`, like the two sibling session writes that take the same
  server-derived hash, and to `expires_at > now` — `liveSessionIds` has no expiry
  term, so an expired restricted row still classified as the caller's own and
  enrolment converted it into an ordinary 30-day session, making the real bound the
  15-minute deadline plus one access-token TTL rather than 15 minutes.

  Two behaviour changes beyond the issue, both closing ways the restriction would
  have failed open:

  - `verifyRefreshToken` now **rejects a restricted session unless the caller opts
    in**, and `refreshTokens` is the only caller that does. `GET /authorize`
    resolves the signed-in user from the session cookie rather than an access
    token, so without this a recovery session would have completed an OIDC
    authorization and signed the user into every relying party.
  - `ACCESS_TOKEN_AUDIENCE` moves into `constants.ts` beside the new one, and the
    reserved OIDC client-id deny-list references both by name instead of repeating
    the literals — the deny-list can no longer drift from the audiences it guards.

### Patch Changes

- Updated dependencies [2aedc02]
  - @osn/db@0.23.0
  - @shared/crypto@0.13.1

## 3.22.0

### Minor Changes

- d287d72: TOTP enrolment, verification and disable on osn-api

  An account can now enrol an authenticator app, use it to satisfy a step-up
  ceremony, and remove it. TOTP is a step-up factor only — it is not a login
  factor, and passkeys remain the sole primary one.

  The shared secret is the one credential in the schema that cannot be hashed,
  because RFC 6238 verification needs the raw HMAC key back. It is AES-256-GCM
  encrypted under a new `OSN_TOTP_ENCRYPTION_KEY` Worker secret, with the account
  id as additional authenticated data. **osn-api refuses to boot in a deployed
  tier without that secret**, so it has to be provisioned before this ships;
  local dev generates an ephemeral key, exactly as the JWT signing pair does.
  That key **cannot be rotated**: rows carry a `key_version` and the service holds
  exactly one key, so installing a new one makes every enrolled credential
  unverifiable. The column is there so adding rotation later needs no migration.

  `verifyTotpCode` in `@shared/crypto/totp` now returns the step it matched
  (`{ step } | null`) rather than a boolean. RFC 6238 §5.2 single use is not
  enforceable without it, and the alternative — refusing every code for the rest
  of the drift window after a success — would fail a legitimate second ceremony
  ninety seconds later. Breaking, and free: nothing outside its own test consumed
  it.

  Also: a `totp` AMR value, `totp_enroll` and `totp_disable` step-up purposes,
  `totp_enrolled` / `totp_disabled` security events and notification emails, five
  new rate-limiter slots, a `TotpClient` in `@osn/client`, and a `totp` section in
  the DSAR export.

  `passkeyDeleteAllowedAmr` stays WebAuthn-only and the email-change gate keeps an
  allow-list of its own, so neither admits a `totp` AMR **directly**. Neither is a
  boundary against a TOTP seed, and neither was one before this branch: any factor
  those gates' sibling `passkeyRegisterAllowedAmr` admits can register a passkey
  and assert it, arriving with the `webauthn` AMR both lists accept. Closing that
  needs credential provenance and is tracked separately.

### Patch Changes

- Updated dependencies [d287d72]
  - @shared/crypto@0.13.0
  - @shared/observability@0.15.0
  - @shared/redis@0.6.0
  - @shared/email@0.6.0
  - @osn/db@0.22.0
  - @shared/turnstile@0.2.20

## 3.21.5

### Patch Changes

- 13d8ee3: Separate OSN, the system, from Musubi, our implementation of it.

  OSN is now the headless core — identity, the social graph, authorisation and
  the OpenID Connect issuer — with no user interface, runnable by anyone for
  their own private social graph. Musubi is our implementation and the product
  built on it: the social app, its marketing site, the brand, and the
  `musubi.social` instance we host.

  `@osn/social` becomes `@musubi/social` and `@osn/landing` becomes
  `@musubi/landing`, both moving to a new top-level `musubi/` workspace
  directory. The backend packages, `@osn/ui`, the shared packages and every
  wire-level identifier — the `osn-access` and `osn-step-up` token audiences,
  `/.well-known/jwks.json`, claim names, the pairwise subject derivation and the
  ARC token format — keep the OSN name, because an independent implementation has
  to match them to interoperate. That is the rule the split now runs on: if
  another implementation must use the same string, it is OSN; otherwise it is
  Musubi.

  The remaining packages change only in the references they carry. Two of them
  were resolving the moved package by filesystem path rather than by package name
  — `tools/lab/src/lab.css` and `tools/metrics/src/metrics.css` both `@import`
  the social app's stylesheet — and would have failed to build without the
  update.

  Two repository guards learned about the new directory: `fmt` and `fmt:check`
  hardcode the list of workspace directories oxfmt walks, and
  `scripts/validate-changesets.sh` builds its known-workspace-name set from a
  hardcoded `find`. Neither would have reported anything unusual; the format
  check would simply have stopped covering two packages.

  Cloudflare Pages project names (`osn-social`, `osn-social-dev`, `osn-landing`)
  are deliberately unchanged — renaming a Pages project attached to a live apex
  is a deploy operation, not a rename.

## 3.21.4

### Patch Changes

- Updated dependencies [3447d5b]
  - @shared/crypto@0.12.0

## 3.21.3

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @osn/db@0.21.2
  - @shared/crypto@0.11.3
  - @shared/email@0.5.3
  - @shared/observability@0.14.3
  - @shared/redis@0.5.1
  - @shared/turnstile@0.2.19

## 3.21.2

### Patch Changes

- b78deb7: State four comment constraints directly instead of citing a tracker finding.

  `recommendations.ts` carried D1's 100-bound-parameter cap as a tracker citation
  three times over; each now states the constraint, and a claim the old text made
  about the query binding `profileId` "once" is corrected — it binds a fixed
  number of times, which is what the file's own measurement a few hundred lines
  down already said. `d1ParamCounts.test.ts` loses five tracker numbers that its
  own six-site index already covers, and `redact.ts` loses a finding tag from its
  fast-path note. The deny-list's three-part admission test is untouched.

  No behavior changes; every edit is comment text.

- b78deb7: Rewrite every private-tracker comment reference in these packages to state the durable constraint directly (englishstreetventures/osn#924's highest-priority batch).

  A comment citing `osn-tracker#N` (or the shorter `tracker#N` spelling, also found live and now caught by `house/no-tracker-ref-in-comment` too) means nothing to a reader who cannot open the private tracker, and stops resolving once the finding closes — this repo is public, the tracker is not, so the number was a disclosure as well as a dead end. Every citation is now the fact it stood for: which D1 bind-parameter cap a query respects and why, which cookie-scoping attack a `__Host-` prefix defeats, which reflow guard a `resize-none` textarea keeps sound, why a response is never cached. One citation (`#130`) is to a finding that is still **open** — its replacement states the constraint as a live rule rather than implying a fix that hasn't happened, and links nothing.

  Nineteen of the twenty tracker issues behind these citations are closed and fixed; none of that fix history is repeated here — only the fact that survives it. No behavior changed anywhere in this changeset: every edit is comment text.

  Every rewrite was independently adversarially verified against the real diff and the current code (not the original finding's problem description) before being accepted; two of thirty-seven were caught wrong on the first pass — one a factual overstatement carried over from the finding's language rather than the code as implemented, one a bare `#N` left behind by an earlier pass — and both were corrected.

- Updated dependencies [b78deb7]
  - @shared/observability@0.14.2
  - @shared/crypto@0.11.2
  - @shared/email@0.5.2
  - @shared/turnstile@0.2.18

## 3.21.1

### Patch Changes

- 6474854: Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  A declaration with two or more leading doc blocks only has its last block attached — the earlier one silently documents nothing, and an editor hovering the declaration never shows it. Two shapes accounted for all 26 sites across these packages: a genuine module doc that had been placed after the file's `import` line rather than at line 1, which the rule's module-block exemption checks literally, and so read as stacked in front of whatever the doc block happened to precede — moved to line 1, restoring both blocks to their correct attachment; and two doc blocks that were both actually describing the same declaration, split apart for no good reason — merged into one, with content preserved and no duplication.

  No prose was rewritten and no behavior changed. Every fix was spot-checked by an independent adversarial pass against the real diff before being applied, confirming no content was lost and every surviving block attaches to the declaration it actually describes.

- Updated dependencies [6474854]
  - @shared/crypto@0.11.1
  - @shared/db-utils@0.7.1
  - @shared/observability@0.14.1
  - @osn/db@0.21.1
  - @shared/email@0.5.1
  - @shared/turnstile@0.2.17

## 3.21.0

### Minor Changes

- d3af349: Move every Effect dependency to 4.0.0-rc.112 and convert the service keys.

  `effect`, `@effect/vitest` and `@effect/opentelemetry` are pinned to one exact
  version, because v4 releases the ecosystem under a single version number and is
  still pre-GA — a caret range would let an install move the target mid-migration.
  `@effect/platform` is dropped: v4 merged it into core, and nothing here imported
  it.

  `Context.Tag` no longer exists. Class declarations become
  `Context.Service<Self, Shape>()(id)` — note the argument order flips — and the
  `Context.Tag<any, A>` parameter types in `@shared/db-utils` become
  `Context.Key<any, A>`. Every service identifier string is unchanged, since those
  are the runtime lookup keys. Call sites are untouched: a v4 service key still
  extends `Effect`, so `yield* Db` works as before.

  This is the first phase of the Effect v4 migration and does not stand alone —
  the tree does not type-check until the `Schema` work lands.

- d3af349: OTLP trace export now works on Cloudflare Workers. Both deployed Workers
  (`id.musubi.social`, `api.cireweddings.com`) had `Effect.withSpan` at 177 call
  sites and exported nothing: `shared/observability/src/tracing/layer.ts` builds
  `NodeSdk.layer(...)`, and `@effect/opentelemetry` ships only `NodeSdk`/`WebSdk`,
  neither of which runs on workerd.

  New `shared/observability/src/tracing/otlp.ts` — `makeOtlpTracing(config)` —
  builds a tracing layer on Effect v4's own `effect/unstable/observability`
  (`OtlpTracer` + `OtlpSerialization.layerJson`) over `FetchHttpClient`, so the
  whole path is `globalThis.fetch` and has no Node dependency. It returns
  `{ layer, flush, enabled }`; the layer is a `Layer.Layer<never>` (the
  `Tracer.Tracer` reference is erased from a layer's output type) so it drops
  straight into the existing layer graphs and no route factory or `AppDeps`
  signature changed.

  The background export interval is deliberately pushed 24h out: on workerd no
  fiber survives between requests, and a failed background export disables the
  exporter — dropping spans — for 60 seconds. `flush` inside `ctx.waitUntil(...)`,
  after the response is produced, is the only sound drain, and it drains every
  live exporter (a `Layer` is memoized per `MemoMap`, so osn/api's two long-lived
  runtimes each hold one). `config.traceSampleRatio` is applied as a head-based,
  parent-respecting sampler, matching what the Bun path gets from
  `ParentBasedSampler`.

  Inert unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set: the layer is `Layer.empty`,
  `flush` is a no-op, and nothing is ever POSTed.

  `osn/api`:

  - `osnLoggerLayer` now carries the tracer as well as the redacting logger, and
    `build-deps.ts` already merges it into the shared `appRuntime` every route
    runs on — so the route spans are exported without touching a route.
  - `runOsn`/`runOsnSync` moved onto a module-scope `ManagedRuntime` (mirroring
    cire/api). `Effect.provide` opens _and closes_ a layer's scope per call, which
    with an exporter attached meant building and tearing one down per call.
  - `OsnWorkerHandler.fetch` gained an **optional** third `ctx: ExecutionContext`
    parameter, needed for `ctx.waitUntil(flushOsnTelemetry())`. Optional so every
    existing two-argument caller keeps compiling and behaving identically (they
    just skip the flush); a deployed Worker always receives the context.

  `shared/observability`:

  - `otlpExporterUrl` moved to `src/tracing/url.ts` (re-exported from
    `src/tracing/layer.ts`, so its import path is unchanged) — the workerd
    exporter needs it and must not reach the NodeSdk module.
  - `src/tracing/index.ts` is now the workerd-safe barrel and no longer
    re-exports `./layer`; `makeTracingLayer` is still exported from the package
    root, which is Bun-only by construction.
  - `tests/tracing/workerd-safety.test.ts` walks the static import graph of every
    subpath the two Workers import and fails on a Node-only dependency, including
    a not-vacuous check that the detector still fires on the Bun-only root barrel.

  Traces only. Metric export stays deferred: `src/metrics/factory.ts` builds its
  instruments from the raw `@opentelemetry/api` meter rather than Effect's
  `Metric`, so `OtlpMetrics` cannot see any of them.

  Known limitation, documented in the code: `src/fetch/instrument.ts` and
  `src/tracing/propagation.ts` use the raw `@opentelemetry/api` registry, which
  nothing bridges to Effect's tracer. An inbound `traceparent` does not become the
  parent of these spans and `instrumentedFetch`'s client spans are not their
  children, so what is exported is a correctly attributed root span per fiber root
  rather than one joined request trace — which is already the shape of the data,
  since the repo makes 244 separate `runCire()`/`runOsn()`/`run()` calls.

### Patch Changes

- d3af349: Apply the Effect v4 combinator renames and the Cause/Runtime rework.

  Renames resolved from upstream's generated reference: `catchAllDefect` →
  `catchDefect`, `catchAllCause` → `catchCause`, `catchAll` → `catch`, `either` →
  `result`, `forkDaemon` → `forkDetach`, `zipRight` → `andThen`, `dieMessage` →
  `die(new Error(…))`, `Layer.scoped` → `Layer.effect`, `Cause.failureOption` →
  `Cause.findErrorOption`. The `Either` module became `Result`, whose variants are
  tagged `Success`/`Failure` and carry `success`/`failure` rather than
  `right`/`left`.

  `Runtime.isFiberFailure` and `FiberFailureCauseId` are gone: v4's runner rejects
  with `Cause.squash(cause)`, which is the typed failure itself, so the two
  osn-api error-shaping helpers no longer unwrap anything. That changes one thing
  on a security path — `Cause.squash` surfaces a _defect_ where v3's
  `Cause.failureOption` returned `None` — and both helpers now document it.

  Adds a test asserting the Redis layer's finalizer runs on scope close. The
  `Layer.scoped` → `Layer.effect` rewrite would have leaked connections silently
  if the scope had been dropped: it type-checks either way, and nothing covered it.

  Second phase of the Effect v4 migration; the tree does not type-check until the
  `Schema` work lands.

- d3af349: Rebuild the logger for Effect v4, and fix a secret leak in annotation redaction.

  `redact()` matches the deny-list against an object's **keys**, and the v3 logger
  mapped over each annotation **value** — so it only ever saw a bare scalar with no
  key attached and passed it through. `Effect.annotateLogs({ accessToken })`
  reached the sink in clear, along with every other deny-listed key, on every tier.
  The record is now passed whole.

  v4 moved annotations off the logger's `Options` and onto the fiber, so redaction
  moves to the output side, wrapping `Logger.formatStructured`. `Logger.layer`
  replaces the whole active set, so `Logger.tracerLogger` is listed explicitly —
  omitting it drops log-to-span correlation silently. `LogLevel` is now string
  literals (`"Warn"`, not v3's `"Warning"`), and the minimum level is a
  `References.MinimumLogLevel` service rather than `Logger.minimumLogLevel`.

  Adds `PrettyLoggerLive` for the dev-server entrypoints, replacing v3's
  `Logger.pretty`. It exists as one export rather than eleven inline
  `Logger.layer([…])` arrays so `tracerLogger` has a single place to be got right.

  Local output loses ANSI colour for an indented structured rendering:
  `consolePretty` is opaque, so there is no seam to redact through it, and one
  redaction point covering every tier is the better trade.

  **The JSON severity field is now `level`, not `logLevel`.** Grafana queries,
  panels and alerts filtering on the old name match nothing and must be updated in
  Grafana Cloud by hand.

- d3af349: Migrate the Effect Schema surface of the four service packages to v4.

  v3's constraint combinators are v4 _checks_, applied through a schema's
  `.check(...)` rather than `.pipe(...)`: `maxLength`/`minLength`/`minItems`/
  `maxItems` collapse onto `isMaxLength`/`isMinLength`, `int` becomes `isInt`, and
  `between(a, b)` becomes `isBetween({ minimum, maximum })` — still inclusive at
  both ends, so no range moved. `Schema.filter` becomes
  `Schema.check(Schema.makeFilter(…))`, and because a v4 filter carries its own
  failure message in its return value, the `{ message: () => "…" }` option becomes
  the predicate returning that string; every validator keeps its exact wording.
  `Schema.Literal` takes a single literal, so enums (and the spreads over
  `SUPPORTED_CURRENCIES`, `SHARE_SOURCES` and `INTEREST_CATEGORIES`) become
  `Schema.Literals([…])`. `Schema.decodeUnknown` becomes
  `Schema.decodeUnknownEffect`, and `Schema.Record` takes its key and value
  positionally.

  Three copies of a workaround are deleted rather than ported. `@pulse/api`'s
  events, series and discovery services each carried a hand-rolled "validate the
  string, then transform to a Date" pair because v3's `DateFromString` accepted a
  string that parses to an Invalid Date. v4's rejects it, so all three are now
  `Schema.DateFromString`.

  `@osn/client`'s `isAuthExpiredError` keeps all three of its arms, but the
  comments no longer claim a `FiberFailure` is what arrives: v4 removed the
  wrapper and `runPromise` rejects with the squashed error itself, so `instanceof`
  now carries the common path. The printout arm stays for a consumer bundle built
  against v3, and for any boundary that strips both the prototype and the `_tag`.

  Every migrated check was verified to still _reject_, not merely type-check.

- d3af349: Drop five `Logger` imports left dead by the v4 logger rework, and finish the
  Effect v4 migration: with `@cire/api` moved off v3 in the same change, the
  whole monorepo type-checks and passes its tests under Effect v4.

  The observability change is the test-only one: `Logger.layer` replaces the
  whole active logger set, so the default logger that used to emit a separate
  "Fiber terminated…" stack dump is gone, and a capture is now exactly the
  entry under test.

- d3af349: Stop a defect carrying an allow-listed tag from reaching a client.

  Effect v4 removed `FiberFailure`. `ManagedRuntime.runPromise` rejects with
  `Cause.squash(cause)`, and `squash` returns the **defect object** when the cause
  carries no `Fail` — where v3's `Cause.failureOption` returned `None` and the
  helper answered `null`. A `Data.TaggedError` IS an `Error` carrying a `_tag`, so
  `Effect.die`, `Effect.orDie` and a bare `throw` inside `Effect.sync` all put an
  allow-listed tag straight in front of `makeSafeError`'s allowlist, which then
  returns the defect's message. `Effect.orDie` is already an established pattern
  here (`routes/graph.ts`, `recommendations.ts`, `organisation.ts`).

  Nothing was leaking: every construction site of the three allow-listed tags uses
  `Effect.fail`. But that is a convention with no enforcement, and the doc comments
  asserted it as a structural guarantee. Now it is one.

  `makeAppRunner` goes through `runPromiseExit` and inspects the `Exit`: a `Fail`
  is rethrown via `Cause.findErrorOption` (unchanged for all 136 call sites, and
  `run` keeps its `Promise<A>` signature), anything else becomes an `OpaqueDefect`
  that deliberately carries no `_tag`. Both the shared-runtime and test-layer
  branches funnel through the same path, so a test cannot observe error handling
  the routes do not have.

  `OpaqueDefect` exposes its `Cause` through a prototype getter over the native
  non-enumerable `Error.cause`, not an own field: a constructor parameter property
  is enumerable, and `JSON.stringify` would then serialise the whole `Cause` —
  re-opening the leak through any structured logger that walks enumerable keys.
  `JSON.stringify(defect)` is `{"name":"OpaqueDefect"}`.

  `public-error.ts` needed no behaviour change but its comments were stale: the
  `FiberFailure → Cause → Fail` justification is dead, and the symbol-key
  rationale was wrong (v4 brands `Cause` with _string_ keys). What `Reflect.ownKeys`
  actually buys now is reaching the **non-enumerable** `Error.cause`, which is the
  only route to a defect's `Cause` — pinned by a test.

  Also fixes a latent flaw in both old test harnesses: `throw new Error("expected
  rejection")` sat inside the `try`, so its own rejection became the value under
  test and a generic-message assertion could pass vacuously.

  osn/api: 1141 -> 1153.

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @osn/db@0.21.0
  - @shared/crypto@0.11.0
  - @shared/db-utils@0.7.0
  - @shared/email@0.5.0
  - @shared/observability@0.14.0
  - @shared/redis@0.5.0
  - @shared/turnstile@0.2.16

## 3.20.34

### Patch Changes

- Updated dependencies [8fca0c0]
  - @shared/observability@0.13.8
  - @shared/crypto@0.10.18
  - @shared/email@0.4.12
  - @shared/turnstile@0.2.15

## 3.20.33

### Patch Changes

- Updated dependencies [613c916]
  - @shared/db-utils@0.6.6
  - @osn/db@0.20.13
  - @shared/crypto@0.10.17

## 3.20.32

### Patch Changes

- 0312c9e: Take @cloudflare/workers-types 5.20260830.1 (from 4.20260702.1). This also fixes a peer range nobody had noticed: wrangler 4.127.1 declares an optional peer on `@cloudflare/workers-types` `^5.20260722.1`, which the old `^4.20260702.1` pin did not satisfy. Types only, no runtime change.
- d96da64: Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges.

  `fast-uri` 3.1.5 → 3.1.7. Four high advisories against 3.1.5 landed on 2026-09-02 (GHSA-5jgf-p345-68v8, GHSA-f65p-4m7j-42xc, GHSA-fph4-wmhf-6fwf, GHSA-jqff-g426-hqxp — two SSRF, two host confusion) and the pre-push `bun audit` gate went red. Taking 3.1.6, which is what those four advisories name as fixed, would have left two more: 3.1.7 also fixes GHSA-qw65-cvwx-89v3 (authority injection via an unvalidated port in `serialize()`) and GHSA-58mr-gqgx-xq4g (host confusion via unbalanced IP-literal brackets), neither of which is in the public advisory database yet, so no audit tool reports them. Reachability is the Astro language server only — `ajv` appears once in the lockfile, under `@astrojs/check`, and no deployed Worker or shipped bundle contains it. `smol-toml` 1.6.1 → 1.8.0 is the same shape: 1.7.1 carries the fix for GHSA-7w5x-hrqm-74c2, also absent from the database.

  The rest is lockfile lag. The dependency sweep in this stack raised every declared range, but `bun.lock` stayed behind versions those ranges already admitted: `esbuild` 0.28.2, `postcss` 8.5.26, `picomatch` 4.0.7, `sharp` 0.35.4 (libvips 1.3.3), `js-yaml` 4.3.2, `ws` 8.21.3, `devalue` 5.9.2, `happy-dom` 20.12.2, `@cloudflare/workers-types` 5.20260903.1. Two are worth knowing about rather than just taking: `ws` 8.21.1 **lowers the `maxBufferedChunks` and `maxFragments` defaults** and counts empty fragments toward the limit, which is a behaviour change inside a patch and touches Zap's WebSocket surface; `picomatch` 4.0.5–4.0.7 are all matching-semantics fixes, so glob-driven config can shift.

  `astro` 7.2.9 → 7.2.10 is the one with deployed consequences. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. It is pinned to 7.2.10 rather than left to float: 7.3.0 and 7.3.1 clear the three-day soak but not the fourteen-day rule for a minor, so they wait.

  Two overrides were correcting themselves in the wrong direction and are fixed here. `undici` was pinned `^7.29.0` while `jsdom` 30 declares `undici ^8.9.0` and `unifont` 0.7.5 declares `^8.0.0` — a floor being used as a ceiling, holding both consumers a whole major below what they were written for and cutting the tree off from undici 8 security fixes. Raised to `^8.9.0` (resolves 8.10.1). Because top-level `miniflare` 4 pins undici at exactly 7.28.0 and the wrangler-nested miniflare 5 alpha pins 7.29.0, this was verified rather than assumed: type check, the full test suite, the Miniflare D1 tier, all four Worker builds, and a real `wrangler dev --local` boot of `osn-api` on workerd, which serves 200 on `/health`, `/.well-known/jwks.json` and `/` with no errors. `postcss` and `picomatch` were likewise below what `vite` 8.2.2 asks for (`^8.5.26` and `^4.0.5`), a floor gap opened by raising vite earlier in this stack.

  Also: the `protobufjs` override matched nothing in the lockfile and is removed, and `bunfig.toml`'s note on the removed `fast-uri` soak exclusion claimed the package "parses URIs on the request path via ajv", which is not true of this tree and would have mispriced exactly the decision this changeset had to make.

  One source change, in `cire/api/tests/index.test.ts`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` a required member of `Span`, so the test's `StubSpan` gains it, typed off the interface rather than restated so the next daily types release cannot drift it.

- afa5920: Take ioredis 6.0.0 (from 5.11.1). This is not a dev-only bump: `osn/api/src/index.ts` and `pulse/api/src/index.ts` both statically import `./redis`, which statically imports `@shared/redis/ioredis`, so ioredis is compiled into both deployed Worker bundles and its module body runs at isolate startup. v6 drops the `redis-parser` package for an in-tree RESP decoder — confirmed, `redis-parser` is gone from the lockfile.

  Verified by booting the real built bundle on workerd (`wrangler dev --local`), not by a dry run: `osn-api` starts clean and serves 200 on `/health`, `/.well-known/jwks.json` and `/`, with no errors in the log. The Worker bundle grows 4594.90 KiB to 4716.41 KiB.

  One thing the bundle growth understates, found while reviewing this bump and filed separately: the ioredis in these Worker bundles can never execute. `osn/api/src/index.ts` reaches it only through `initRedisClientFromEnv`, which on workerd selects Upstash-over-HTTP or the in-memory store; the socket-opening `createClientFromUrl` is reached solely from `osn/api/src/local.ts`. Stubbing that one import out and rebuilding puts ioredis at 449.58 KiB raw / 72.50 KiB gzip in `osn-api`, about 8.8% of the compressed script, parsed on every cold isolate start. That is pre-existing — it was 337.98 / 61.75 KiB gzip on ioredis 5 — and this bump adds 111.60 / 10.75 to it. The fix is a module split in `@shared/redis`, not a change to this bump.

- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

- Updated dependencies [0312c9e]
- Updated dependencies [d96da64]
- Updated dependencies [afa5920]
- Updated dependencies [01437b3]
- Updated dependencies [00ed19f]
  - @osn/db@0.20.12
  - @shared/db-utils@0.6.5
  - @shared/redis@0.4.7
  - @shared/crypto@0.10.16
  - @shared/email@0.4.11
  - @shared/observability@0.13.7
  - @shared/openapi-tools@0.1.2
  - @shared/rate-limit@0.3.3
  - @shared/turnstile@0.2.14

## 3.20.31

### Patch Changes

- 853367f: Take jose 6.2.10 (from 6.2.4). Releases 6.2.5 through 6.2.10 are all JOSE and JWT input-validation hardening: reject characters outside the Base64URL alphabet, reject invalid UTF-8 in JOSE headers and JWT claims sets, reject truncated ASN.1 key data, reject duplicate `crit` values, reject an unencoded payload in the JWS Compact Serialization, compare claim values correctly for falsy validation options, and enforce verification key metadata from a JWKS. jose sits under both the ARC service-to-service tokens and the five-minute osn-access JWTs, so this is parser hardening on the two token types where it matters most. No API change; the tightening only narrows what parses.
- Updated dependencies [853367f]
  - @shared/crypto@0.10.15

## 3.20.30

### Patch Changes

- 981ea54: Move every remaining colocated test file into its package's `tests/` tree, the
  layout `wiki/conventions/testing-patterns.md` has documented all along.

  `osn/landing` and `pulse/landing` kept their suites beside the source in `src/`
  (and `pulse/landing` a third under `functions/`); those now mirror `src/` under
  `tests/`. The three API packages' Miniflare-backed D1 suites move from
  `src/d1-integration.test.ts` to `tests/d1/d1-integration.test.ts` — they used to
  sit outside the vitest `include` glob by accident of living in `src/`, and are
  now excluded from it explicitly by path, so `bun run test:d1` stays the only
  thing that runs them. `tsconfig.json` gains `tests/**/*` wherever the tests were
  previously type-checked only because they lived under `src/`.

  No test bodies changed; only their location and the relative paths inside them.

- Updated dependencies [981ea54]
  - @osn/db@0.20.11
  - @shared/crypto@0.10.14

## 3.20.29

### Patch Changes

- 3b668c4: P-C1 (osn-tracker#589) — `GET /recommendations/connections` threw for any
  caller with more than 50 accepted connections. The friends-of-friends fan-out
  bound the caller's connection ids twice, once per edge direction, and D1 caps
  a query at 100 bound parameters — 51 accepted connections already produced
  102 binds and threw `D1_ERROR: too many SQL variables` in production.

  Fixed by binding `profileId` instead of the id list: the fan-out now reads
  the caller's own accepted edges through a correlated `IN (<subquery>)`
  rather than pasting them in as literals, so the bind count is fixed
  regardless of how many connections the caller has. Measured on real
  (Miniflare/workerd) D1: a correlated `EXISTS` was tried first and rejected
  (it planned as a full scan of the whole `connections` table); the
  `IN (<subquery>)` shape uses the same indexes the original query did and
  reads 484 rows against the old shape's 400 for an identical 40-connection
  result set.

  `osn/api/src/d1-integration.test.ts` had a characterisation test pinning the
  broken behaviour (added on the parent branch); it now asserts the call
  succeeds with a connection count well past the old cliff and returns the
  correct friend-of-friend candidates.

  Security review of that fix found a regression it introduced (S-H1): the
  fan-out's new seed subquery reads `connections` live, in its own D1 round
  trip, separate from the earlier snapshot `suggestConnections` takes of the
  caller's own edges — a window the old, single-snapshot query could not open.
  A connection the caller accepted from a second in-flight request, in that
  window, was misclassified as a suggestion candidate rather than a mutual
  connection, so the caller's own brand-new connection could come back as
  "someone you may know." Fixed by re-checking, fresh, against `connections`
  and `blocks` immediately before hydration, for just the ids that survived
  ranking (at most 50) — bound once per query via the same `IN (<subquery>)`
  shape, 53 params measured against real D1, not the 102 a naive two-sided
  `inArray` would cost at that size.

- 423dbd5: Connection recommendations (`GET /recommendations/connections`):

  - **Fixed** (osn-tracker#574): the organisation co-member fan-out was one query
    bounded by a single global row cap, ordered by organisation id — so whichever
    organisation the caller happened to belong to sorted first absorbed the whole
    budget, and every other organisation contributed nothing, permanently (50
    organisations of 250 members each, only ~8 ever won). The fan-out is now a
    `UNION ALL` of a per-organisation subselect each bounded by its own share of
    the budget, so every organisation the caller belongs to contributes
    candidates.
  - **Fixed** (osn-tracker#589, P-C1 — the fix above's own regression): that
    `UNION ALL` was one statement for up to 50 organisations, which throws on
    real D1 for any caller in 6 or more — D1 runs on workerd's embedded SQLite,
    capped at 5 terms in a compound `SELECT`, not the 500-term default
    `bun:sqlite` (and the original comment) assumed. The fan-out now runs in
    batches of at most 5 organisations per statement, executed concurrently and
    merged in application code, so a caller in any number of organisations up to
    the 50-organisation cap gets a result instead of a 500.
  - Added `generatedAt` (ISO 8601) to the response, alongside `suggestions`, so a
    client can tell how fresh a list is (osn-tracker#311, timestamp half only —
    the cache half is a separate, undecided change). `@osn/client`'s
    `suggestConnections` return type carries the new field.

## 3.20.28

### Patch Changes

- e38d6de: Email change and registration now correctly tell a real database fault apart from a genuine duplicate-address conflict, and a rate-capped account can no longer learn whether an email address is taken by watching which check fails first.
- Updated dependencies [e38d6de]
- Updated dependencies [e9ba055]
  - @osn/db@0.20.10
  - @shared/redis@0.4.6
  - @shared/crypto@0.10.13

## 3.20.27

### Patch Changes

- 5c51a23: Enforce foreign keys on `bun:sqlite`, and fix the two erasure bugs that were hiding behind it.

  SQLite defaults `PRAGMA foreign_keys` to **OFF** while D1 enforces them, so every local run and every test accepted writes production rejects. The cheap, fast environment was the permissive one, which is the worst way round: a statement that orphans a row, or deletes a parent before its children, passed the whole suite and would have failed on deploy.

  Turning it on found `hardDeleteAccount` broken in two ways, both of which would make GDPR Art. 17 erasure throw rather than complete. It deletes the `accounts` row while deliberately keeping `security_events` and `email_changes` under Art. 6(1)(c) — but both declared a foreign key to `accounts`, so a column documented to outlive its parent referenced it. Those two constraints are dropped. It also deleted `users` before the `oauth_consents` and `oauth_authorization_codes` rows that carry a `profile_id` referencing them; those deletes now run first.

  `dev-login`'s provisioning batch declared itself infallible through `Effect.promise` while being a chain of inserts that reference rows an earlier `onConflictDoNothing` may have skipped. With foreign keys on, that arrived as a defect and escaped the route's own error handling, answering 400 where the contract says 500 `provisioning_failed`.

- Updated dependencies [5c51a23]
  - @shared/db-utils@0.6.4
  - @osn/db@0.20.9
  - @shared/crypto@0.10.12

## 3.20.26

### Patch Changes

- 965c2ee: Hardened the email-change ceremony against a race where two accounts complete
  a change to the same address at once. The database-uniqueness check now only
  catches a genuine UNIQUE-constraint violation, so any other write failure
  correctly surfaces as a database error instead of being folded into the same
  generic message. When a change loses that race, its now-stale pending entry
  is deleted rather than left behind. The write path's pre-check now reads
  only the one column it needs from the account.

  Metrics gained a `metricResult` override: an error can now name its own
  outcome bucket directly, taking precedence over the usual message-keyword
  classification. This lets the email-change conflict path report as
  `conflict` instead of `validation_error`. `@shared/observability` exports its
  `RESULT_VALUES` runtime tuple alongside the existing `Result` type so
  downstream packages can build this kind of override without redefining the
  set of allowed outcomes.

- Updated dependencies [965c2ee]
  - @shared/observability@0.13.6
  - @shared/crypto@0.10.11
  - @shared/email@0.4.10
  - @shared/turnstile@0.2.13

## 3.20.25

### Patch Changes

- Updated dependencies [e382c40]
  - @shared/crypto@0.10.10

## 3.20.24

### Patch Changes

- 0f7d0e1: Halve the rows the connection-suggestion fan-out reads, and stop it labelling a suggestion with an organisation that no longer exists.

  `suggestConnections` fanned out to up to 2,000 organisation co-members and joined `organisations` on each row — a primary-key probe per membership row, so roughly 4,000 rows read where the query needed 2,000. D1 bills rows read. The fan-out now selects ids only, and the organisations that survive ranking (at most 50, usually far fewer) are hydrated in the same concurrent step as the profiles, so the request costs no extra round trip.

  The fan-out also gains `ORDER BY (organisation_id, profile_id)`. That pins what was left to the planner rather than fixing an observed problem: SQLite already walked `org_members_pair_idx` in exactly this order, so the plan is identical either way and no behaviour changes today. The index is UNIQUE on those two columns, so the ordering is its own and adds no sort.

  A candidate whose only basis was a shared organisation, and whose organisation has since been deleted, is now dropped rather than returned claiming `shared_organisation` with nothing to name — which is what the removed inner join used to do.

## 3.20.23

### Patch Changes

- 31008a2: Cover the `/authorize` error page's copy and its own-property guard with
  tests: each known error code now has its rendered wording pinned, an
  unrecognised code is checked against its fallback text, a code named after a
  built-in `Object.prototype` member (`constructor`) is checked against
  leaking that built-in's own string form, a property planted on
  `Object.prototype` is checked against being read as copy, and the
  `rate_limited` variant is now exercised end to end through the route when
  its rate limiter denies a request. `renderAuthorizeErrorPage` is exported
  from `oidc.ts` so the unit-level cases can call it directly; its behaviour
  is unchanged.

## 3.20.22

### Patch Changes

- 93b8474: Fix `publicError`'s `_tag` walk to stop charging the 512-node traversal budget for primitive property values, so a wide chain of string fields no longer exhausts the budget before a real tagged error is found and misreported as a 400. Also replace the queue's `Array#shift()` with a read cursor, so the walk is linear in the number of nodes visited instead of quadratic.

## 3.20.21

### Patch Changes

- 518bc7d: Stop suppressing `no-await-in-loop` where the awaits do not actually need to be sequential.

  `commitBatch` in `@shared/db-utils` chains its bun:sqlite fallback statements instead of looping over them, keeping the children-first ordering the caller built without disabling the rule.

  In `@osn/api`, the outbound ARC key registration in `outbound-arc.ts` registered with each downstream one after the next; the downstreams are independent and registration is an idempotent upsert, so both calls now go out together and a failure on a configured stack still aborts boot. The NDJSON fan-out in `account-export.ts` reads its response with `for await` rather than a manual reader loop, which also means abandoning the generator cancels the stream instead of leaving the downstream sending a bundle nobody is reading.

  No behaviour change. The one remaining disable is the keyset pagination generator, where each page's cursor comes from the page before it.

- Updated dependencies [518bc7d]
  - @shared/db-utils@0.6.3
  - @osn/db@0.20.8
  - @shared/crypto@0.10.9

## 3.20.20

### Patch Changes

- 7c101b2: Tracker#466–470 — added `Cache-Control` to every authenticated response that
  was missing one: `no-store` on `/token` and `/recovery/generate`, and
  `private, no-store` on the per-user reads (sessions, passkeys, profile list,
  account-deletion status, the graph routes, the recommendation routes). Set as
  the first statement of each handler, above the rate-limit and auth checks, so
  a 401 or 429 carries the header too, not just a 200.

  `/recovery/status` already set `no-store`, but only after its DB read, inside
  a `try` — so a rejection never got it. Moved the existing assignment up
  rather than adding a second one.

## 3.20.19

### Patch Changes

- Updated dependencies [c6d023b]
  - @shared/redis@0.4.5

## 3.20.18

### Patch Changes

- Updated dependencies [8fac137]
  - @shared/crypto@0.10.8

## 3.20.17

### Patch Changes

- ee304e6: Require an `exp` claim when verifying an access or step-up token. `jose`
  validates expiry only when the claim is present, so a token minted without one
  verified for as long as the signing key lived — no expiry, and neither verifier
  looks at token age by any other route. The issuer always sets `exp` (5 minutes
  for access tokens), so requiring it rejects nothing that was ever meant to work.

## 3.20.16

### Patch Changes

- 225fee1: `publicError`'s tag walk reads each own key with a plain property access instead of allocating an `Object.getOwnPropertyDescriptor` per key, which is much faster on the common untagged-error path (tracker#446). `GET /account/security-events` now sets `Cache-Control: private, no-store` (tracker#346).

## 3.20.15

### Patch Changes

- 330ebbd: Fix the three OIDC map-membership guards to use `Object.hasOwn` instead of
  `in`, so an inherited `Object.prototype` key (`constructor`, `toString`,
  `__proto__`) can no longer pass as a real map entry.

## 3.20.14

### Patch Changes

- Updated dependencies [15fe22c]
  - @shared/redis@0.4.4

## 3.20.13

### Patch Changes

- ee195a3: Add missing test coverage: the UNIQUE-constraint conflict branch in
  `completeEmailChange`, and route-level 401 coverage for an expired bearer
  access token on a protected Pulse and Zap route.

## 3.20.12

### Patch Changes

- Updated dependencies [b219759]
  - @shared/db-utils@0.6.2
  - @osn/db@0.20.7
  - @shared/crypto@0.10.7

## 3.20.11

### Patch Changes

- Updated dependencies [7a75d6c]
  - @shared/crypto@0.10.6

## 3.20.10

### Patch Changes

- fe3ee5d: Run the devloop behind portless: named HTTPS hosts instead of ports, and one stack per worktree.

  Every app's `dev` script is now `portless`, which reads that package's own `"portless"` key and runs its real command (`dev:app`) behind the proxy. `@osn/api` answers on `https://id.musubi.localhost`, `@pulse/web` on `https://pulse.localhost`, and so on — twelve port numbers nobody has to remember, and no clash when two things want 4321. The names mirror production hostnames.

  The nesting under a shared parent is load-bearing rather than cosmetic. A WebAuthn RP ID has to be the origin's host or a registrable suffix of it, so passkeys created on `@osn/social` are only verifiable by `@osn/api` if both sit under one parent: `musubi.localhost` and `id.musubi.localhost`, RP ID `musubi.localhost`. Flat names would have put every local passkey out of reach of the API that checks it.

  In a linked worktree portless prepends the branch, so `bun run dev` in two worktrees gives two complete, independent stacks. That is also why no app can be told where its siblings live from a committed `.env` — the answer differs per worktree. The new `@shared/dev-urls` package derives it instead: its `dev-env` launcher fronts each `dev:app`, reads the app's own `PORTLESS_URL`, splits off the shared worktree prefix and TLD, and rebuilds every sibling's origin from them. It exports the same env vars the deployed tiers set (`OSN_ISSUER_URL`, `OSN_RP_ID`, `OSN_ORIGIN`, `PULSE_CORS_ORIGIN`, `PUBLIC_API_URL`, …), so no app source knows portless exists.

  Two posture changes worth naming. `OSN_RP_ID` was the bare `localhost`, which every app on the machine shares; it is now `musubi.localhost`, so a local passkey is scoped to the account family — existing `localhost` passkeys will not resolve and need re-enrolling. And `DEV_LOGIN_RETURN_ORIGINS`, which the Bun devloop left unset (closed: every `return_to` a 400), now carries the same four frontend origins `wrangler.toml` already set for `wrangler dev`. The route still only mounts when `DEV_LOGIN_SECRET` is set.

  `PORTLESS=0 bun run dev` still gives the old fixed-port devloop. The ports the frontends lost from their `dev` scripts moved into their configs behind `devPort()`, which prefers the `PORT` portless assigns and falls back to the old literal, so the bypass keeps working and the four Astro apps do not all land on 4321.

## 3.20.9

### Patch Changes

- 1d09efd: Narrow the `listMembers` service projection to `{ id, handle, displayName }`.

  The service selected and returned `avatarUrl`, `createdAt` and `updatedAt` as
  well, and its only caller — the `GET /organisations/:id/members` route — never
  used them: the route already gates on membership and already projects the wire
  response down to `handle` and `displayName`. So nothing leaked; this is
  defence in depth. Handing back four unused fields meant a future route that
  spread the profile object instead of projecting it would widen the response
  without anyone noticing. `id` stays, because clients need it to call
  `removeMember` and `updateMemberRole`. The wire contract does not change.

- 1d1d9b4: Drop the duplicate session SELECT in the token-refresh path: `verifyRefreshToken` now returns the device metadata from the row it already loaded, and `refreshTokens` carries it onto the rotated-in row instead of re-reading the same session by primary key.

## 3.20.8

### Patch Changes

- 2440ea9: Derive a signed token's `exp` from the same clock read as its `iat`.

  Both ARC tokens (`signArcToken`) and OSN access/step-up tokens (`signToken`)
  called `setIssuedAt()` — which takes its own `Date.now()` — and then computed
  the expiry from a second, later read. A token minted across a second boundary
  therefore carried `exp - iat = ttl + 1`, a lifetime nobody configured, and made
  `@shared/crypto`'s TTL assertion fail intermittently in CI.

- Updated dependencies [2440ea9]
  - @shared/crypto@0.10.5

## 3.20.7

### Patch Changes

- Updated dependencies [60e9c51]
  - @shared/observability@0.13.5
  - @shared/crypto@0.10.4
  - @shared/email@0.4.9
  - @shared/turnstile@0.2.12

## 3.20.6

### Patch Changes

- d4553ed: Clear every `anti-slop/no-chained-type-assertions` hit in application source and
  raise the rule from `warn` to `error`. A double assertion — `x as unknown as T` —
  tells the compiler to stop checking, so each of the 32 sites was either a type
  that could be stated honestly or a claim that was no longer true.

  Most were the second kind. `buildAppDeps` and `selectEmailLayer` now name the
  env vars they read instead of taking a loose string record, so the Workers `env`
  binding passes structurally with no cast at all. `UpstashLike` mirrors the
  `@upstash/redis` mutable array signature and the wrapper copies on the way in.
  `FLAGS` is widened once on the way out of the registry, which removes three
  casts and a `Widen` round-trip at every call site. `commitBatch` probes for
  `.batch()` with a type guard rather than asserting the driver has one.

  One was a live bug: `pulse/web`'s create-event form cast a `Date` to `string`
  and relied on `JSON.stringify` to serialise it on the way out. It now calls
  `toISOString()` where the conversion happens.

  Test files still hold 161 hits — mostly a fixture cast to the shape under test —
  so the rule stays off in the test override.

- 587f561: Clear every `anti-slop/no-conditional-empty-object-spread` hit in application
  source and raise the rule from `warn` to `error`. A `...(cond ? { k: v } : {})`
  inside an object literal hides an omitted property in the middle of a shape, so
  the reader has to run the condition in their head to know what the object
  actually holds. Each of the 56 sites is now a named binding built in statements,
  with the optional field added after.

  Most were option bags handed to a constructor: `cire/api/src/index.ts` and both
  Pulse entrypoints (`index.ts`, `local.ts`) now build a typed `AppOptions` and
  set the origin, limiter and login-URL fields conditionally, which also makes the
  comment explaining each one sit next to the assignment instead of inside a
  ternary. `shared/crypto/src/arc.ts` and `shared/osn-auth-client/src/verify.ts`
  build a `JWTVerifyOptions` the same way, so the "unset issuer means jose does
  not enforce `iss`" rule (X2) is a single readable line.

  The rest are wire payloads and drizzle update sets. `pulse/api`'s series
  instance update was thirteen consecutive conditional spreads; it is now thirteen
  `if` statements over a `Partial<typeof events.$inferInsert>`, same thirteen keys.
  `guest-event-draft.ts`, `spreadsheet.ts`, `import.ts` and `zap-bridge.ts` follow
  the same shape. `organiser-hosts.ts` gains `HostPersonDto` and `HostSeatDto`, so
  the co-host panel's response is a named type rather than an inline literal with
  four conditional keys.

  Two fixes in `osn/api/src/services/auth/step-up.ts` beyond the rule: the claims
  object reuses the exported `StepUpTokenClaims` instead of redeclaring it, and it
  is built inside the `Effect.tryPromise` thunk so a throw still maps to
  `AuthError`.

  Test files still hold 25 hits, all fixture builders folding an optional argument
  into a request body, so the rule stays off in the test override.

- c87ea88: Clear every `anti-slop/no-known-value-widening` hit in application source and
  raise the rule from `warn` to `error`. The rule fires when a value the compiler
  already knows the shape of — an object literal, an arrow function, a `new` —
  is annotated with something broad enough to throw that knowledge away:
  `unknown`, `object`, an inline type literal, or any `Record<K, V>`.

  Nearly all 116 hits were lookup tables annotated `Record<string, T>`. They split
  two ways, and the split is the whole substance of this change:

  **Closed-key tables** now carry a trailing `satisfies Record<ClosedUnion, T>`
  instead of a leading annotation. The table keeps its literal type, so a missing
  key is a compile error rather than a silent `undefined` at the read site — the
  opposite of what the `Record` annotation gave.

  **Genuinely open-key tables** — the ones read with a runtime string and a `??`
  fallback — now declare a named `interface` with an index signature. This states
  the real contract (any key may miss) where `Record<string, T>` claimed every key
  is present. It also avoids the alternative the first pass reached for, a
  `key as keyof typeof TABLE` assertion, which is unsound and would have added to
  the `require-safety-comment-for-type-assertion` backlog.

  Two of these were latent bugs. `selectAuthRateLimiters` assembled its bundle in
  a `Record<string, RateLimiterBackend>` and cast the result to
  `AuthRateLimiters`, so a missing limiter slot typechecked; it now builds into a
  mapped type with the `readonly` stripped and returns without a cast. `Icon`'s
  glyph table was annotated `Record<string, () => JSX.Element>`, which let a new
  `IconName` be added to the union with no glyph behind it; the `satisfies` now
  forces coverage while `name` stays a plain `string`, since an unrecognised name
  rendering nothing is the documented behaviour its tests assert.

  Return-type hits were handled by naming the shape. `satisfies` does not silence
  those — the rule unwraps it — so `initObservability` and friends now return an
  exported interface instead of an inline type literal.

  Test files still hold 62 hits, nearly all a fixture table or a stub response
  annotated `Record<string, …>` so the test can index it with a computed key, so
  the rule stays off in the test override.

- 9f1b272: Clear every `anti-slop/no-unknown-returns` hit in application source and raise
  the rule from `warn` to `error`. A function returning `unknown` hands its caller
  a value with no contract, so every site either had a shape worth naming or was
  returning a value nobody read.

  The three `arc-middleware.ts` copies (osn, pulse, zap) now decode a JWT segment
  to text and parse it through `parseArcHeader` / `parseArcPayload`, which narrow
  with `in` checks and contain no type assertions at all. `zap-bridge.ts` gains
  four named response types and a parser per endpoint, so a malformed zap-api
  reply throws at the bridge — naming the endpoint — instead of surfacing as an
  `undefined` field several layers up. `safe-error.ts` and `grant-failure.ts`
  share a `TaggedServiceError` guard in place of duck-typed shape checks.

  `shared/redis` exports a recursive `RedisReply` and narrows ioredis's `unknown`
  through `toRedisReply()` once, at the driver boundary. `shared/observability`'s
  redactor returns a `RedactedValue` union, and `shared/openapi-tools` normalises
  through a `JsonNode` union that throws on anything JSON cannot represent.
  `@osn/ui` exports `RunPasskeyCeremony` and `RunPasskeyRegistration` so the four
  step-up call sites name the ceremony callback instead of typing it
  `(options: unknown) => Promise<unknown>`, and `@osn/client`'s two registration
  begins return `PublicKeyCredentialCreationOptionsJSON`.

  Test files still hold 18 hits, all in fetch/JSON helpers, so the rule stays off
  in the test override.

- 1ddf9bb: Clear every `anti-slop/no-unsafe-dictionary-type` hit in application source and
  raise the rule from `warn` to `error`. `Record<string, unknown>` says only "an
  object with string keys" — it accepts any key, guarantees no field, and hides
  whichever shape the code actually meant. Each of the 67 hits was one of four
  things, and each got a different fix.

  **A shape that was always known.** `@shared/crypto` exports an `Es256Jwk`
  interface and `validateEs256Jwk` asserts against it, so `importKeyFromJwk` takes
  `unknown` and does the checking itself instead of trusting a caller's cast —
  `@osn/api`'s boot path now hands it the raw string. `@osn/api`'s auth helpers
  name the four claim sets it signs (`AccessTokenClaims`, `StepUpTokenClaims`,
  `IdTokenClaims`, `OidcAccessTokenClaims`), and `verifyJwt` returns a
  `VerifiedJwtClaims` whose every field stays `unknown` on purpose: one key signs
  all four sets, so callers must still narrow on `aud`. `@pulse/api`'s account
  export becomes a discriminated union on `section`, so a reader that switches on
  the tag knows exactly which record fields it has.

  **A drizzle update set.** `@osn/api`'s organisation update and both `@cire/api`
  registry updates are typed `Partial<typeof table.$inferInsert>`, so a key that
  isn't a column fails at the assignment rather than at the D1 boundary.
  `@shared/db-utils` replaces seven `S extends Record<string, unknown>` schema
  constraints with a real `DrizzleSchema`.

  **An untrusted payload.** The CSP report normaliser, the osn-bridge org
  decoder, the crop validator and the guest claim-response guard now name the
  wire shape with every field left `unknown`, or narrow with `in` and drop the
  stand-in type entirely. Nothing gains a guarantee the wire never made.

  **A cast that was hiding a working type.** `@shared/feature-flags` uses
  GrowthBook's own `FeatureDefinitions` / `SavedGroupsValues`, which removes the
  `payload as never` at `initSync`. `@shared/observability`'s redactor and
  `@shared/openapi-tools`' normaliser drop casts their narrowing had already
  earned; `generate.ts` now throws on a non-object OpenAPI document instead of
  asserting one. `@osn/api`'s public-error walker reads through
  `Object.getOwnPropertyDescriptor` rather than indexing a widened object.

  Test files still hold 102 hits — nearly all a stub request body or a drizzle row
  the test then asserts on field by field — so the rule stays off in the test
  override.

- c9b3c75: Adopt the `anti-slop` oxlint plugin, vendored at `tools/oxlint/anti-slop` from
  upstream commit `446268e`. The rules target the type-system escape hatches that
  generated code reaches for instead of modelling the domain — chained `as`
  assertions, `unknown` in signatures, `object` parameters, runtime `typeof`
  branching, index-signature dictionaries.

  Upstream ships all 15 rules at `error`. Enabling them here produced 4686
  diagnostics across 541 files, so `oxlintrc.json` runs them as a ratchet
  instead: seven rules that are already clean in application source are `error`,
  five with bounded debt are `warn`, and three whose debt runs into the hundreds
  or thousands are `off` with the counts recorded inline. A test override turns
  off the rules whose only violations are test idioms — `Reflect.get` in Proxy
  traps, `vi.mock`, `body: object` request helpers.

  No behaviour change: `bun run lint` still reports zero errors.

- Updated dependencies [d4553ed]
- Updated dependencies [587f561]
- Updated dependencies [c87ea88]
- Updated dependencies [9f1b272]
- Updated dependencies [1ddf9bb]
  - @shared/db-utils@0.6.1
  - @shared/observability@0.13.4
  - @shared/redis@0.4.3
  - @shared/crypto@0.10.3
  - @shared/email@0.4.8
  - @shared/openapi-tools@0.1.1
  - @osn/db@0.20.6
  - @shared/turnstile@0.2.11

## 3.20.5

### Patch Changes

- c5cc541: Add a passkey-less dev sign-in (`GET|POST /dev/login`) for the `local` and `dev`
  tiers, so the seeded wedding is reachable without enrolling a WebAuthn
  credential.

  A passkey is the only primary login factor, which leaves any seeded account
  permanently locked out — a seed script cannot enrol a credential on its own
  behalf. The route mints a **real** OSN session for one fixed principal
  (`usr_dev_bootstrap_owner`, the id the cire seed writes as the seeded wedding's
  owner), so the OIDC authorize/token chain, the organiser portal, the vendor
  portal and `@osn/social` all run untouched. There is no bypass anywhere else in
  the stack, no identifier parameter, and nothing to enumerate.

  **Two gates, both fail closed**, both applied in `buildAppDeps` — `OSN_ENV` must
  be unset (the repo-wide local default) or read as `local`/`dev`, and
  `DEV_LOGIN_SECRET` must be set. Fail either and the routes are never mounted, so
  the path answers 404 rather than a 401 that would admit the surface exists. The
  tier list is its own, deliberately not an alias of the OpenAPI-docs gate, so a
  later change to how docs are gated cannot quietly widen a credential bypass. The
  secret is compared in constant time; the endpoint carries its own 10/min limiter,
  per app instance, keyed on the resolved IP. The production deploy job now refuses
  to run while `DEV_LOGIN_SECRET` is set on the production Worker.

  `return_to` is optional and checked against `DEV_LOGIN_RETURN_ORIGINS` — its own
  comma-separated var, **not** the CORS allowlist, because a redirect target need
  not be an origin that fetches this API with credentials and `OSN_CORS_ORIGIN`
  also feeds the CSRF origin guard. Unset ⇒ every `return_to` is a 400, so the
  endpoint cannot become an open redirect that leaks the session cookie. The check
  runs before the secret compare, and both verbs answer `Referrer-Policy:
  no-referrer` so the secret-bearing URL never reaches the target. `GET` is the
  primary verb: the origin guard rejects a POST without a matching `Origin`, and a
  URL keeps the secret out of every public frontend bundle.

  The principal is provisioned idempotently on first use (`onConflictDoNothing`
  inside a single `commitBatch`), since `osn-db-dev` is never reset. Its handles
  `dev_bootstrap` and `dev_bootstrap_org` are now in `RESERVED_HANDLES` so no real
  registration can occupy the row first — and organisation creation now consults
  that set too, which also closes a pre-existing gap that let `admin`, `api` and
  friends be taken as organisation handles.

## 3.20.4

### Patch Changes

- d50c68e: Comments only: repoint every "tracked in wiki/TODO.md" reference at GitHub
  Issues. Findings keep their IDs and now name the private `englishstreetventures/osn-tracker`;
  planned work points at open issues in `englishstreetventures/osn`. No behaviour change.
- Updated dependencies [d50c68e]
  - @shared/crypto@0.10.2
  - @shared/observability@0.13.3
  - @shared/rate-limit@0.3.2
  - @shared/email@0.4.7
  - @shared/turnstile@0.2.10

## 3.20.3

### Patch Changes

- b0bb1ee: Serve the OpenAPI docs on `local` and `dev` only

  The Scalar UI at `/openapi` and the document at `/openapi/json` are now mounted
  on the `local` and `dev` tiers only; on `staging` and `production` the plugin is
  never mounted and both paths 404.

  The document maps every route, parameter and error shape, and nothing reads it
  at runtime — `shared/openapi/{osn,pulse}.json` are committed, the generated
  clients are built from those files, and each generator boots its own app to
  produce one. A deployed public host gains nothing by serving it.

  Both gates take the tier from the request-scoped `env.OSN_ENV` binding rather
  than `process.env`, which workerd leaves empty during module evaluation; a
  decision made at import time would read `local` on every deployed tier. They
  fail closed, so an unrecognised tier string leaves the docs off.

  `pulse/api/wrangler.toml` now sets `OSN_ENV` on `staging` and `production`. That
  var also drives the cookie `Secure` flag, the plaintext-JWKS refusal and the
  fail-closed CORS check, all of which were inert on those tiers because the var
  was never set. Neither tier has ever deployed (both still carry placeholder D1
  ids), and both will now refuse to boot until their CORS and issuer vars are
  real — which is the intended posture.

## 3.20.2

### Patch Changes

- fd4c2f1: Stop a bot fleet from spending half the daily Worker budget on pointless
  `POST /token` grants. Roughly 33k requests a day were arriving at
  `osn-api-production` from one AWS region, all of them anonymous bootstrap
  grants fired by page loads of the `osn-social.pages.dev` copy of the app.

  Two causes, both fixed here:

  - **The client asked for a session it had no reason to think existed.** A
    cold page load with no stored account always replayed the cookie against
    `/token`, even in a browser that had never signed in. The API now sets a
    readable `osn_has_session` marker cookie beside the HttpOnly session cookie;
    the client skips the grant when the marker is absent. The marker holds no secret — a forged one buys a single 400. It carries `Domain` from the new `OSN_COOKIE_DOMAIN` var, because the
    issuer (`id.musubi.social`) and the app (`musubi.social`) are different
    hosts; the session cookie itself stays `__Host-` and host-only. Where there
    is no `document` — iOS, SSR — the gate is inert.

  - **Every refusal was retried as if it were a blip.** A cross-origin CORS
    refusal surfaces as an opaque `TypeError`, indistinguishable from a network
    failure, and the client ran the full transient ladder over it: three
    requests per blocked page load. The network path now retries once. A real
    transient status (429/5xx) keeps the full ladder.

  The session cookie is never cleared on a rejected grant — that path also
  covers a storage blip, and clearing would harden a transient failure into a
  permanent logout.

## 3.20.1

### Patch Changes

- 2e8e8ba: Deploy OSN identity to its own dev tier, isolated from production.

  The cire dev tier needs an identity provider it can break. `[env.dev]` in
  `osn/api/wrangler.toml` was a set of localhost placeholders pointing at the
  production `osn-db`; it is now a real deployed tier — route
  `id.dev.musubi.social` (`custom_domain = true`), `OSN_RP_ID = "dev.musubi.social"`,
  its own issuer and authorize-UI URLs, the `osn-db-dev` D1 database, five native
  rate-limit namespaces on fresh ids, and its own `[env.dev.triggers]`. Dev
  passkeys are separate credentials from production, which is the point.

  Same `process.env` fix as `@cire/api`: this Worker also pins
  `compatibility_date = "2025-03-01"` without
  `nodejs_compat_populate_process_env`, so `loadConfig` resolved the `local` tier
  in production and the logger picked the local format and level. The flag is
  listed explicitly and the module-top-level read moves to request scope —
  `process.env` populates lazily on first access, so the flag alone would not have
  fixed a top-level read. The comment in `shared/observability` asserting that
  `nodejs_compat` populates `process.env` was wrong and is corrected.

  `@osn/db` gains the same per-env migrate script shape as the other db packages.

- Updated dependencies [2e8e8ba]
  - @osn/db@0.20.5
  - @shared/observability@0.13.2
  - @shared/crypto@0.10.1
  - @shared/email@0.4.6
  - @shared/turnstile@0.2.9

## 3.20.0

### Minor Changes

- ae68f78: Declare `response:` schemas for the core session-lifecycle auth routes, and stop the OpenAPI document dropping `/.well-known/*`.

  Fourteen operations — handle availability, registration, `/token`, logout, passkey login, session introspection and revocation, profile list and switch, OIDC discovery and JWKS — now declare TypeBox `response:` schemas and an `operationId`. Shared shapes (`errorResponse`, `tokenResponse`, `publicProfile`, `sessionSummary`, the WebAuthn request options) live in a new `routes/auth/response-schemas.ts`.

  These schemas are not documentation. Elysia validates and _cleans_ every response against them at runtime: an undeclared key is deleted from the body before it is sent, and a value that fails its type check turns the route into a 500. Each schema here was written against the handler's actual return value and the service's return type rather than the endpoint's intent. The JWK object carries `additionalProperties: true` for exactly that reason — a JWK field the schema forgot would be silently stripped from the document every relying party verifies signatures against.

  `jwtPublicKeyJwk` on `AuthConfig` is now typed as jose's `JWK` rather than `Record<string, unknown>`, because a property of type `unknown` satisfies no TypeBox schema. The three `as Record<string, unknown>` casts at its call sites are gone.

  The generated document also gains `/.well-known/openid-configuration` and `/.well-known/jwks.json`, which had never appeared in it: `@elysiajs/openapi` decides a route serves a static file when its path contains a dot, and dropped both. No route in `@osn/api` serves a file, so the heuristic is now off.

### Patch Changes

- cc81135: Describe the response bodies of the last nine operations: profiles, recommendations, account erasure and account export. Every operation in the OpenAPI document now declares its success and error shapes, so a generated client no longer has to guess.

  Account export keeps its 200 out of the `response` map on purpose — the success path streams a raw NDJSON `Response`, and an Elysia response schema is a runtime validator as much as a document. It is described through `detail.responses` instead.

- 3feb77c: Graph route group — response schemas and stable operation ids (PR 5 of the
  `shared/openapi/osn.json` series). All eleven user-facing routes in
  `routes/graph.ts` — connection request, respond, remove, the three connection
  lists, connection status, block, unblock, block list and the block check —
  previously generated with an empty `responses` object, and so a `Void` return
  in any generated client. Each now describes every status it can emit.

  The schemas live in a new `routes/response-schemas.ts`, deliberately separate
  from `routes/auth/response-schemas.ts`. The two groups do not share an error
  envelope: the auth surface funnels failures through `publicError`, whose body
  carries an optional human-readable `message` alongside `error`, while these
  routes answer with a bare `{ error }` whose value already IS the message —
  either a fixed string ("Unauthorized", "Profile not found", "Too many
  requests") or `makeSafeError`'s output. A single shared const would have had to
  be a superset of both, documenting a `message` field that half the API never
  sends.

  Each status set is taken from the handler's literal control flow rather than
  from what the endpoint looks like it should do. Three consequences worth
  naming:

  - The three list endpoints and `GET /blocks` declare only 200/401/500. They are
    reads, so no rate limiter runs, and they take no handle, so nothing can 404.
  - Both mutations that create a row (`POST /connections/:handle`,
    `POST /blocks/:handle`) answer 201; every other mutation answers 200.
  - "Not connected", "no pending request" and "no block to remove" are all 400,
    not 404. The profile in the path exists in each case — it is the edge that
    doesn't, and `resolveHandle` is what owns 404.

  `resolveHandle` also sets **500** when the lookup itself throws, returning null
  either way, so every route that resolves a handle can emit a 500 carrying the
  same `{ error: "Profile not found" }` shape. That is why 500 is declared with
  the error envelope throughout rather than left off the read paths.

  `getConnectionStatus` returns a closed union (`none` / `pending_sent` /
  `pending_received` / `connected`) rather than a plain string, matching the
  service's own return type, so a generated client gets an enum it can switch
  over. It is directional on purpose: a client can label the button "Cancel" or
  "Accept" without a second call.

  No behaviour change: the route set in `shared/openapi/osn.json` is identical
  before and after (62 paths, 73 operations), and `shared/openapi/pulse.json`
  regenerates byte-identical.

- e485818: OIDC route group — response schemas and stable operation ids (PR 4 of the
  `shared/openapi/osn.json` series). Covers `routes/auth/oidc-clients.ts` (client
  registration, list, disable) and `routes/auth/oidc.ts` (`/authorize`,
  `/authorize/context`, `/authorize/decision`, `/oidc/token`,
  `/oidc/connections`). Nine operations that previously generated with an empty
  `responses` object — and so a `Void` return in any generated client — now
  describe every status they can emit.

  Two things about this group are unlike the ones before it.

  The OIDC routes emit **two different error envelopes at the same status**.
  Their own refusals use the RFC 6749 §5.2 `{ error, error_description }` shape;
  the shared rate-limit gate and `handleError` use the house
  `{ error, message }`. Elysia's `response:` schemas clean as well as validate —
  an undeclared key is deleted from the body before it is sent — so a schema
  carrying only the RFC pair would silently blank the message on a 429 or a 500.
  `oidcErrorResponse` is therefore a superset of both, with `error_description`
  and `message` each optional, rather than a union.

  `GET /authorize` is the only route in the auth surface whose body is sometimes
  a string. It answers a browser navigation, not a fetch, and has three shapes:
  an empty body at 302 (every success and every post-validation error, which
  travels back to the relying party as query parameters); a rendered HTML page at
  400/401/429, because RFC 6749 §4.1.2.1 forbids redirecting before the client
  and redirect URI are trusted, so the user is stranded and gets a real page; and
  a JSON error at 400/500 when a non-OIDC failure falls through `handleError`.
  Its 400 is a `t.Union([t.String(), oidcErrorResponse])` for that reason —
  declaring only the object would have made Elysia reject the error page it was
  rendering.

  Four new schema consts in `routes/auth/response-schemas.ts`
  (`oidcErrorResponse`, `ownedClientSummary`, `oidcConnectionSummary`,
  `oidcTokenResponse`), each modelled on the service's literal return type rather
  than the endpoint's apparent intent. Routes authenticated by session cookie or
  client credentials get an `operationId` but no `security: [{ bearerAuth: [] }]`,
  since a bearer token is not what authenticates them.

  No behaviour change: the route set in `shared/openapi/osn.json` is identical
  before and after, and `shared/openapi/pulse.json` regenerates byte-identical.

- 2c06824: Organisation route group — response schemas and stable operation ids (PR 6 of
  the `shared/openapi/osn.json` series). All nine routes in
  `routes/organisation.ts` — create, list mine, read, update, delete, add member,
  remove member, change role, list members — previously generated with an empty
  `responses` object. Nine of the eighteen remaining empty operations; the last
  nine are account erasure/export, profiles and recommendations.

  Two consts in `routes/response-schemas.ts` were named after the graph but are
  not specific to it, so they are renamed rather than duplicated per group:
  `graphErrorResponse` → `errorResponse` and `graphOkResponse` → `okResponse`.
  Both are internal to `osn/api` and the generated spec is unchanged by the
  rename. Four groups still to come would each have needed its own copy.

  Points where the described behaviour is not what the endpoint looks like:

  - **`POST /organisations/` cannot 500.** Its catch maps every service failure
    to 400, so a taken handle and a database fault are reported identically. The
    schema says so rather than declaring a 500 that never arrives.
  - **Authorisation refusals are 400, not 403,** everywhere a check lives in the
    service: "only admins can update", "only the owner can delete", "only the
    owner can grant admin". The single real 403 is `GET
    /organisations/:handle/members`, whose membership check runs in the route.
  - **404 on the member routes covers two different misses** — no such
    organisation and no such profile — told apart by the message, since both
    handles are in the path.
  - `resolveOrg` sets **500** when the lookup itself throws and returns null
    either way, so every handle-resolving route can emit a 500 carrying the same
    `{ error: "Organisation not found" }` body.

  One behaviour change, and it is a fix: in `GET /organisations/:handle/members`
  the `getMemberRole` call sat outside the `try`, so a database fault during the
  membership check escaped to Elysia's default handler and answered with a body
  unlike every other error in the group. It now runs inside the `try` and reports
  `{ error }` at 500 like its neighbours. The 200 and 403 paths are untouched.

  `listMembers` also had its return type narrowed from `role: string` to the
  column's own `"admin" | "member"`. The roster is what a client reads before
  PATCHing a role back, and both request bodies accept exactly those two values,
  so the wider type was wrong at the source — and a `t.String()` in the response
  schema would have propagated it into every generated client.

  Route set unchanged: 62 paths, 73 operations before and after.
  `shared/openapi/pulse.json` regenerates byte-identical.

- deee38a: Declare response schemas for the passkey, step-up, recovery, cross-device, email-change and security-event routes.

  Twenty-one operations now carry a `response` map and an `operationId`, so the generated OpenAPI document describes what each one actually returns instead of an untyped body. Every schema is taken from the service's real return type, because Elysia deletes any key a response schema omits — an incomplete schema is silent data loss, not a documentation gap.

  Two details worth naming:

  - The WebAuthn registration options declare `extensions`, which `@simplewebauthn/server` fills with `credProps` unconditionally. Omitting it would have stripped the extension and broken enrolment in the browser.
  - `POST /login/cross-device/:requestId/status` is a union of four shapes discriminated by `status`, only one of which carries a session.

  Enum-ish WebAuthn members stay plain strings: those vocabularies grow, and an unrecognised value would fail response validation and take down the ceremony.

  New tests pin the full key set of the registration options, the passkey list and the security-event list, so a future schema edit that drops a field fails a test rather than a client.

## 3.19.0

### Minor Changes

- 87bd5f8: Generate an OpenAPI document for `@osn/api`, and share the post-processing with `@pulse/api`.

  `@osn/api` now mounts `@elysiajs/openapi` and gains an `openapi:generate` script that boots the real app, fetches its own `/openapi/json`, and writes `shared/openapi/osn.json` — the same pipeline Pulse already used, so the committed spec cannot drift from what the app serves. CI regenerates both documents and fails on a diff.

  The ~290 lines of document post-processing that lived in Pulse's generator script moved to a new `@shared/openapi-tools` package, now covered by tests. `shared/openapi/pulse.json` regenerates byte-identical.

  The ARC-gated internal routes (`/graph/internal/*`, `/organisations/internal/*`, `/internal/*`) are excluded from the OSN document: only other OSN services call them, and they authenticate with signed ES256 tokens rather than a user session.

### Patch Changes

- Updated dependencies [87bd5f8]
  - @shared/openapi-tools@0.1.0

## 3.18.1

### Patch Changes

- Updated dependencies [1c19bae]
  - @shared/crypto@0.10.0

## 3.18.0

### Minor Changes

- 4e0509f: Add a "Sent" tab to Connections so an outgoing request is actually visible somewhere.

  `listPendingRequests` was always addressee-only by design (a request you sent
  never shows up there), and `listConnections` only returns accepted rows, so a
  sender had no page anywhere in `@osn/social` that showed their own outstanding
  requests — the toast on send was the only trace, and it vanished on
  navigation. Reported as "I tried connecting with someone and it didn't work,
  don't see it in pending or accepted," but the request was landing fine on the
  recipient's side the whole time.

  - `@osn/api`: new `graph.listOutgoingRequests` service method and
    `GET /graph/connections/sent` route (mirrors the existing `/pending`
    endpoint, filtered by `requesterId` instead of `addresseeId`).
  - `@osn/client`: `GraphClient.listSentRequests` + `SentRequestEntry` type.
  - `@osn/social`: a "Sent" tab on `ConnectionsPage` listing outgoing requests,
    with a Cancel action (`removeConnection`, which already cancels a pending
    request in either direction).

  Also gives the desktop rail combobox and the `/search` page search fields a
  prepended "@" inside the existing pill styling, replacing the magnifying-glass
  icon — reusing the `@osn/ui` `UsernameInput` field's own `@`-prefix visual
  convention. `UsernameInput`'s availability-check `status` machinery doesn't
  fit a live people/org combobox that also matches by display name, so this
  borrows the visual token rather than the component itself.

## 3.17.2

### Patch Changes

- 25ee66c: Remove the Tauri desktop/mobile shell from Pulse. `@pulse/app` stays exactly where it is, keeps its package name, and stays a browser SPA — Pulse is going native in Swift instead, and no Tauri build ever shipped.

  Deleted `pulse/app/src-tauri/` outright (Rust crate, `gen/apple/` Xcode project, capabilities, build guard scripts) along with the `@tauri-apps/*` dependencies, the `tauri://localhost` CORS/origin-guard allowance in `@osn/api` and `@pulse/api`, and the `@tauri-apps/plugin-opener` usage in `MapPreview.tsx` / `AddToCalendarButton.tsx` (replaced with plain browser APIs). `@osn/client`'s `session-fetch.ts` keeps its `setSessionFetch`/`sessionFetch` seam — only the Tauri-specific doc comments referencing it were dropped.

  Dev ports (1420 for `@pulse/app`, 1422 for `@osn/social`) and `strictPort` are untouched; `@osn/social`'s dev server drops its `TAURI_DEV_HOST` host/HMR override and its `src-tauri` watch-ignore, which changes nothing about the shipped build. CI, docs, and wiki pages updated to match; historical changelog entries are left as-is.

## 3.17.1

### Patch Changes

- 8cb8b04: Fix graph/organisation routes swallowing every business-rule error into a
  generic "Request failed".

  Route handlers run service effects through `ManagedRuntime.runPromise` (see
  `makeAppRunner`), which rejects with Effect's `FiberFailure` wrapping the
  typed failure — never the tagged error itself. The per-route `safeError`
  copies checked `_tag` on the caught value directly, so the check never
  matched: tagged `GraphError` / `OrgError` / `NotFoundError` messages
  ("Connection already exists", "Cannot connect to yourself", "Pending request
  not found", …) all collapsed into the generic "Request failed". In
  `@osn/social` this surfaced as an unexplained "Request failed" toast when
  Connect hit an already-pending edge (e.g. the other person had already sent
  a request, or a previous click had succeeded despite the error toast).

  The four copies are replaced by a shared `makeSafeError(allowedTags)` in
  `osn/api/src/lib/safe-error.ts` that unwraps a `FiberFailure` to its typed
  failure (`Runtime.isFiberFailure` → `Cause.failureOption`) before applying
  the tag allowlist. Non-allow-listed failures (`DatabaseError`, defects) still
  collapse to the generic message, so the S-M17 no-leak invariant is unchanged.

## 3.17.0

### Minor Changes

- dea594b: Rank OSN search on social proximity and name tokens, not text alone

  `GET /recommendations/search` now follows the tiering Facebook's typeahead
  describes — retrieve the caller's own graph first, then the global index, then
  score the whole candidate set before slicing.

  - **New retrieval pass over the caller's own edges.** An index seek on the
    connection indexes joined to `users`, capped at 50 rows. It is a recall
    guarantee, not a duplicate: every global pass is `ORDER BY handle LIMIT
    overfetch`, so a common prefix filled the window with whoever sorted
    alphabetically first and a connection could be missed entirely regardless of
    ranking. Organisation search gained the same pass over the caller's own
    memberships.
  - **Ranking is text score + proximity score**, summed, computed before the page
    is sliced rather than after. Connections, then pending requests, then
    co-members of an organisation the caller belongs to, outrank strangers on the
    same text tier. Friends-of-friends is deliberately excluded: nothing exposes
    another profile's connection list, so ordering by mutuals would be the same
    graph-inference oracle that keeps `mutualCount` out of the payload.
  - **Name-token prefix is now its own tier**, above handle infix. `"smith"` used
    to score `"Roberta Smith"` as a name infix — indistinguishable from
    `"Blacksmith Ltd"` and ranked below `@blacksmith`.
  - **Multi-word queries work.** Tokens are matched independently, so
    `"Smith, John"` and `"smi joh"` both find `John Smith`, and the tokens are
    rejoined to spell the handle they imply, so `"john smith"` seeks `@johnsmith`
    on the index instead of skipping the seek on account of the space.
  - **The minimum query length is 1**, down from 2. What a character reaches still
    widens in steps: 1 searches only the caller's own connections and
    organisations, 2 unlocks the global handle seek, 3 unlocks name matching.
  - The three post-retrieval probes (blocks, connection state, shared
    organisations) now run concurrently, so the request has one fewer sequential
    database step than before despite the added signal.

  `@shared/db-utils/search` gains `tokeniseQuery`, `joinTokens`,
  `tokenContentLength` and `tokensPrefixName`. The tokeniser keeps every LIKE
  metacharacter (`%`, `_`, `\`) inside the token, because `escapeLike` can only
  neutralise a character that survives tokenisation — treating `%` as a separator
  would turn `"a%b"` into `a` + `b` and convert the one wildcard the escape exists
  to defuse back into a wildcard. Ordinary punctuation still splits, so
  `"Smith, John"` tokenises the way a person reads it.

  Two findings from the pre-merge security review, both introduced and fixed on
  this branch:

  - **S-M1** — the length gates compared the raw phrase, while the SQL they gate
    is built from the tokens. Since tokenisation drops separators, `"a."` reached
    a one-character global handle seek and `"a a"` a one-character global infix
    scan, bypassing the scope rule the 1-character floor depends on. The prefix
    pass now gates on the handle prefix actually bound into the range, and the
    infix pass on the longest token — an `AND` of `LIKE` patterns is only as
    selective as its most selective conjunct.
  - **S-M2** — token count was unbounded. `q`'s 64-character cap admits 32
    single-character tokens, each emitting its own ANDed pair of `LIKE`
    predicates: 64 evaluations per scanned row on a conjunction that matches
    nothing, so `LIMIT` never short-circuits the scan. Capped at
    `MAX_QUERY_TOKENS = 6`.

  The infix gate is **script-aware** (`hasScanworthyToken`). A minimum-length
  gate is a proxy for a minimum-selectivity gate, and character count is only a
  good proxy inside one alphabet: two Han characters pick a name out of a very
  large space where two Latin letters barely narrow anything. Tokens in Han,
  Hiragana, Katakana or Hangul therefore clear the gate at two characters. This
  was a regression the token-length fix above introduced — `"日本 太郎"` is a
  complete name whose every token is two characters, and a flat three-character
  rule made it unsearchable.

  No change to the response shape of either search surface.

### Patch Changes

- Updated dependencies [dea594b]
  - @shared/db-utils@0.6.0
  - @osn/db@0.20.4
  - @shared/crypto@0.9.5

## 3.16.2

### Patch Changes

- 4d5f815: Fix two silent DDL-emitter defects and consolidate test harnesses

  The schema-reflection emitters in `@osn/db/testing`, `@pulse/db/testing` and
  `@zap/db/testing` dropped two kinds of constraint when building test databases:

  - **Column-level `UNIQUE`.** `emitColumn()` read only the table config's
    `uniqueConstraints` (table-level `unique()`), never `col.isUnique`, where
    Drizzle records column-level `.unique()`. Seven OSN constraints were dropped —
    `accounts.email`, `accounts.passkey_user_id`, `users.handle`,
    `passkeys.credential_id`, `recovery_codes.code_hash`, `organisations.handle`,
    `oauth_clients.client_id`.
  - **Partial-index `WHERE` clauses.** Four OSN partial indexes were emitted as
    full indexes, and `deletion_jobs`' pulse/zap pending pair collapsed into a
    single duplicate.

  The blast radius was narrower than it first appears, and worth stating
  precisely: `osn/api`'s unit lane used a hand-written DDL block that already
  carried all seven UNIQUEs, so replacing it with `applySchema()` is drift-proofing
  rather than new coverage. The lane that genuinely ran without them is the
  Miniflare D1 in `osn/api/src/d1-integration.test.ts`, which builds from
  `createSchemaSql()` directly — the only test proving OSN core runs on real D1 was
  doing so against a schema that accepted duplicates and had four indexes widened.

  `osn/db/tests/ddl-lockstep.test.ts` (new) diffs a normalised structural
  snapshot of the emitted schema against the full `osn/db/drizzle/*.sql`
  migration chain — columns, defaults, indexes (including column order within an
  index), partial predicates, foreign keys and their referential actions — and
  fails on any divergence. `zap/db` gets the same test. Both emitter fixes are
  applied to all three copies; pulse and zap were unaffected in practice (neither
  schema uses column-level `.unique()` or partial indexes today) but carried the
  same latent trap.

  The emitter also now emits `ON DELETE`/`ON UPDATE` actions, which it previously
  dropped — harmless while every OSN foreign key is `no action`, but the first
  `onDelete: "cascade"` would otherwise have cascaded in production and restricted
  in every test.

  Two performance fixes to the emitters, both measured: the reflected DDL is
  memoised (it was ~24% of per-test database setup, recomputed for a schema that
  cannot change within a process) and the `SQLiteSyncDialect` is hoisted out of
  the per-index loop.

  Also in this change:

  - `osn/db/tests/schema.test.ts` builds its fixture with `applySchema()` instead
    of a hand-written `CREATE TABLE` block. Its three "enforces unique …
    constraint" tests previously asserted against DDL typed in the same file, so
    removing every `.unique()` from `osn/db/src/schema` left all 50 tests green;
    they now fail as intended.
  - `osn/api/tests/helpers/db.ts` drops 239 lines of hand-maintained DDL for the
    same `applySchema()` call.
  - New `@shared/crypto/testing` export with `makeAccessTokenSigner()`, replacing
    the duplicated ES256 key-pair + `makeToken` block in 12 pulse/zap route
    suites; `@cire/api`'s `makeOsnTestAuth()` becomes a thin adapter over it.
  - `pulse/api/tests/services/rsvps.test.ts` — the test named "upsertRsvp ensures
    pulse_users row is created" asserted `expect(true).toBe(true)`; it now queries
    `pulse_users`.
  - `zap/api/src/d1-integration.test.ts` — repaired a stale fixture that had been
    failing unnoticed: it created a DM as a bare `{ type: "dm" }`, predating the
    Z3 "a DM is exactly two people" guard and the Z4 consent gate. Nothing caught
    it because the D1 integration lane runs outside the default vitest include and
    no CI workflow invokes `test:d1` — tracked as T-C1 in `wiki/TODO.md`.

- Updated dependencies [4d5f815]
  - @shared/crypto@0.9.4
  - @osn/db@0.20.3

## 3.16.1

### Patch Changes

- 2a98413: Share the search primitives, and make internal handle search an index seek.

  - `@shared/db-utils`: new `@shared/db-utils/search` module (also re-exported
    from the barrel) holding `normaliseHandleQuery`, `escapeLike`, `likeContains`
    and `handlePrefixRange`. These were three private near-copies across
    `recommendations.ts`, `graph-internal.ts` and cire's `directory.ts`, and the
    copies had drifted: only one knew that `handle LIKE 'q%'` does not use the
    index, and the normalisers disagreed on trim-versus-strip order. Dependency-free
    string math, so the subpath is reachable without the drizzle/effect graph.
  - `@osn/api`: `GET /graph/internal/profile-search` now matches on the half-open
    BINARY range instead of `LIKE 'q%'` — `EXPLAIN QUERY PLAN` goes from
    `SCAN users USING INDEX users_handle_idx` to
    `SEARCH … (handle>? AND handle<?)`. Closes backlog item P-I
    (`internal-profile-search-scan`). The range makes `_` literal for free, so the
    LIKE escaping on that path is gone rather than merely correct, and a query
    containing a character no handle can hold now skips the read entirely.
  - `@osn/api`: fixes a normalisation bug the shared version absorbed — the local
    normaliser tested `startsWith("@")` _before_ trimming, so `" @alice"` (a paste,
    or a mobile keyboard's auto-space) kept its sigil and resolved to nothing on
    `/profile-by-handle` and `/profile-search`.
  - `@osn/api`: new `GET /graph/internal/connection-search` — ARC `graph:read`,
    returns one profile's own **accepted** connections (handle-prefix range OR
    display-name substring, tombstoned accounts excluded, ordered by handle, capped
    at 10). Backs cire's connection-aware co-host autocomplete. Unlike
    `/profile-search` it has no minimum query length and treats an empty query as
    "first page of connections", because the result set is bounded by one profile's
    graph — a list that profile can already read via the user-facing
    `GET /graph/connections` — rather than by the handle namespace.

- Updated dependencies [2a98413]
  - @shared/db-utils@0.5.0
  - @osn/db@0.20.2
  - @shared/crypto@0.9.3

## 3.16.0

### Minor Changes

- 94ab93e: Contact suggestions and a shell search bar in OSN Social. Search is reachable
  from anywhere — a live combobox in the desktop rail and a `/search` page behind
  a new Search tab in the mobile bottom bar — and Discover's suggestion cards now
  say why each person is being suggested.

  - `@osn/api`: new `GET /recommendations/search?q=&limit=&orgLimit=` —
    autocomplete over people **and** organisations, both sections in one round
    trip. One endpoint rather than two because this is typeahead: one request per
    keystroke means one abort to cancel, one rate-limit budget to reason about,
    and no torn state where the people half of a result set is newer than the
    organisation half. People match on handle and display name, two-phase by
    design: pass 1 is an index **seek** over a half-open handle range, and the
    unanchored `%q%` pass over handle + display name runs only when that
    under-fills the page _and_ the query is at least three characters. The range
    is deliberate — `handle LIKE 'q%'` does **not** use the index, because
    SQLite's LIKE-prefix optimisation needs a collation matching LIKE's case
    sensitivity and both handle indexes are BINARY with `case_sensitive_like`
    off, so it plans as `SCAN … USING INDEX`. The two forms are exactly
    equivalent here (handles are lowercase and `^[a-z0-9_]+$`), so this is a pure
    planner win. Queries are normalised (trim, strip `@`, lowercase) and
    LIKE-escaped so an underscore in a handle matches literally; anything under
    two characters returns an empty list rather than a 4xx. Self, tombstoned
    accounts and profiles blocked in either direction are excluded. Each result
    carries the caller's own connection state (`none` / `pending_sent` /
    `pending_received` / `connected`), batched in one query for the whole page —
    the same fact `GET /graph/connections/:handle` already reports per handle, so
    no new disclosure. Deliberately no mutual counts: search takes an arbitrary
    handle, and answering "how many mutuals" for arbitrary handles is a
    graph-inference oracle.
  - `@osn/api`: organisation results follow the same two-phase shape and share
    the ranking function, but carry no exclusions — organisations are public, and
    the caller's own are _more_ relevant in a search box, so they come back
    flagged `isMember: true` and render a badge instead of a CTA. Results are
    addressed by **handle**, not the internal `org_*` id: `GET
    /organisations/:handle` resolves by handle and the public `orgProjection`
    omits the id. Chasing that down also turned up a pre-existing bug —
    `OrganisationsPage` linked `/organisations/${org.id}` against that same
    id-less projection, so every organisation row navigated to
    `/organisations/undefined`. Fixed in passing.
  - `@osn/api`: `suggestConnections` gains organisation co-members as a second
    signal, so an account with no connections yet has something to act on — FOF
    alone returns nothing until the first connection is accepted. Suggestions now
    carry a `reason` (`mutual_connections` | `shared_organisation`) naming the
    strongest signal plus the shared organisation as card context, and rank by
    mutual count, then shared-organisation count, then profile id for stable
    ties. Two fixes fell out of the rework: an edge in _any_ state now excludes a
    candidate (a pending request used to keep the person in Discover behind a
    Connect button that could only fail with "Connection already exists"), and
    the hydrate step joins `accounts` so a profile mid-erasure is never
    suggested.
  - `@osn/api`: the recommendations route factory now takes a
    `RecommendationRateLimiters` pair instead of a single backend —
    `createRedisRecommendationRateLimiters` supplies `recs:read` at 20/user/min
    for the fan-out and `recs:search` at 60/user/min for typeahead, which fires
    once per debounced keystroke and would otherwise 429 a user mid-word. Both
    stay per-user and fail-closed.
  - `@osn/client`: `createRecommendationClient` gains `search`, returning people
    and organisations together and taking an `AbortSignal` so a caller can cancel
    a superseded keystroke; `Suggestion` gains `reason` and `sharedOrganisation`.
  - `@osn/social`: search now lives in the shell rather than on one page.
    `GlobalSearch` is an ARIA combobox in the desktop rail — arrow keys move
    `aria-activedescendant` across both sections without leaving the field, Enter
    acts on the active row (Connect / Accept for a person, navigate for an
    organisation), Escape closes. The new `/search` page groups results under
    section headings and is the mobile shell's **Search tab**: the bottom bar is
    the thumb-reachable surface, where a header field is not. `NAV_ITEMS` gained
    a `mobileOnly` flag so the rail — which has the live field — doesn't also
    carry the link, and Discover's icon moved from a magnifier to a person-plus
    so the tab bar doesn't show two magnifiers. Both surfaces share one
    `createSearchController` (debounce, abort, optimistic status), so a row's
    state flips locally on success rather than refetching and reordering the list
    under the cursor — and a failed request renders an error instead of spinning
    forever, since Solid's `resource.latest` rethrows in the error state unless
    the error is read first. The two surfaces run different ARIA patterns on
    purpose: the rail is a combobox whose options carry no operable descendants
    (a listbox option is flattened to its accessible name, so a nested button is
    unreachable to assistive tech), while the page is a plain list with real
    buttons. Discover is now suggestions-only, its cards rendering the
    reason line ("3 mutual connections" / "Also in Acme Inc").

## 3.15.3

### Patch Changes

- 9c3a48a: Allow the Pulse iOS webview origin (`tauri://localhost`) through CORS and the
  Origin guard in local and dev environments. A literal `null` origin stays
  rejected.

## 3.15.2

### Patch Changes

- 46a301d: Backlog sweep — seven tracked findings closed, no behaviour changes beyond
  each item's own scope.

  **AZ-P-I2 — the authorize client had no deadline.** `createAuthorizeClient`'s
  two `fetch` calls carried neither timeout nor `AbortSignal`, so a stalled
  issuer left the consent screen on its spinner until the browser gave up; the
  retry screen only helps once the promise settles. Both calls now take an
  optional `signal` and run under a default 10s ceiling
  (`DEFAULT_AUTHORIZE_TIMEOUT_MS`, overridable via `timeoutMs`). A timeout or
  transport failure surfaces as a retryable `AuthorizeError` — previously a
  transport failure escaped as a raw `TypeError`, contradicting the documented
  error contract — while a caller's own abort is re-thrown untouched.
  `AuthorizePage` aborts its in-flight context read on unmount.

  **AZ-P-I1 — no `preconnect` to the issuer.** `/authorize` is a cold
  cross-origin landing, so `GET /authorize/context` paid DNS + TCP + TLS before
  it could start. A Vite plugin emits `<link rel="preconnect" crossorigin>` from
  the resolved `VITE_OSN_ISSUER_URL`; a missing or malformed value emits no tag
  rather than a dead one.

  **A-L1 — the consent screen announced nothing.** `<Switch>` swapped the whole
  screen without moving focus, so a screen reader was told nothing when the page
  flipped to "Taking you back…" or to a terminal state. An always-mounted polite
  live region announces each transition; the error screen is left to its
  existing `role="alert"` rather than announced twice.

  **`isAuthExpiredError()` exported from `@osn/client`.** Effect's `FiberFailure`
  wrapping defeats `instanceof AuthExpiredError`, so consumers were
  string-matching the printout by hand. The predicate now ships next to the error
  class and can no longer drift from it.

  **S-L4 — recipient email in the dev OTP log.** `logDevOtp` interpolated the
  address into a free-text message, which the key-based redaction deny-list in
  `@shared/observability` cannot see — the `OSN_ENV` gate was the only thing
  between an OTP recipient and the log sink. The address is dropped; the
  `purpose` + code stay.

  **S-L30 — `createInternalGraphRoutes` had no `loggerLayer`.** Every sibling
  route factory merges the observability layer into its fallback runtime; this
  one did not, so anything it logged off the shared runtime went to Effect's
  default logger, unredacted.

  **S-L2 (series) — RRULE expansion bounds.** An `UNTIL` before `dtstart` parsed
  as valid grammar and silently produced a series with zero instances; it is now
  rejected when the caller knows `dtstart`. `expandRRule` returns immediately on
  an empty window — a routine input, since `extend_window` passes a
  now-plus-90-days horizon — and its safety valve drops from 10,000 iterations
  (~70k `Date` allocations) to `MAX_SERIES_INSTANCES`, which provably cannot
  truncate a legitimate expansion.

  **Recovery-codes loading skeleton.** The generate button was disabled until the
  first `GET /recovery/status` read settled, under a blank gap — indistinguishable
  from a broken button on a slow link. A skeleton holds the status line's height
  and the button reads "Checking…" while it waits.

  ***

  **Corrections from the prep-pr reviews, applied in-branch.**

  **S-M1 (security)** — the deadline and the page's unmount abort originally
  covered `submitDecision` as well. That call is state-changing: it consumes the
  parked request, records the consent row and mints the code. Aborting a fetch
  does not un-send it, so a timeout firing mid-commit surfaced a _retryable_
  error over a grant that had actually happened — Allow/Cancel became clickable
  again, the next click hit a consumed request and rendered "this sign-in request
  has expired", and a live consent sat in Connected apps the user believed they
  had cancelled. The write now carries no default deadline and no unmount signal;
  only the idempotent read does.

  **P-W1 / S-L3 / T-S1 (performance + security)** — the timer was cleared when
  `fetch` resolved, i.e. at response _headers_. A server that flushed headers and
  then stalled mid-body escaped the deadline entirely, which is the exact
  indefinite spinner the feature exists to bound. The body read moved inside the
  guarded window.

  **P-W2 / S-L1 (performance + security)** — the preconnect shipped
  `crossorigin=""`, which is _anonymous_ mode. The connection-pool key includes
  the credentials flag, so an anonymous preconnect is not reused by the
  `credentials: "include"` context read: it opened a second idle TLS connection
  and the handshake was paid anyway — strictly worse than emitting no tag. Now
  `use-credentials`.

  **S-L2 (security)** — both `isAuthExpiredError` and cire's `isAuthExpired`
  matched the tag anywhere in the error printout, so an error whose message
  echoed a server-supplied code could decide to sign a user out. Both matches are
  now anchored to the tag heading the string, which is the shape Effect actually
  renders.

  **P-I1 (performance)** — the new recovery-codes skeleton keyed on raw
  `status.loading`, so the refetch after `acknowledge()` withdrew an
  already-known count from the screen. Gated on the cold read only.

  **P-I3 (performance)** — removed an unreachable branch in the money formatter's
  cache lookup.

  Test coverage added for each of the above, plus the gaps the test review named:
  the preconnect plugin, the `aria-live` region, the unmount abort, `logDevOtp`'s
  redaction, the `loggerLayer` fallback path, `timeoutMs: 0`, and the tightest
  legal RRULE walk.

## 3.15.1

### Patch Changes

- 8226487: Refresh dependencies across the monorepo (routine maintenance audit).

  Security-relevant: `@simplewebauthn/server` 13.3.0 → 13.3.2 closes
  GHSA-6hxq-p678-4hr2 (CVSS v4 Low 2.0), where a maliciously-crafted attestation
  `x5c` could present a self-signed "root certificate" rather than chaining to an
  RP-specified trust anchor. Reached through `verifyRegistrationResponse()` on the
  passkey registration path. Exposure was nil rather than merely limited: we
  configure no trust anchors anywhere, so `validateCertificatePath` short-circuits
  on `trustAnchorsPEM.length === 0` and no chain decision was ever made — in
  13.3.0 as much as in 13.3.2. Tracked as S-L102, which also records why
  `attestationType: "none"` is _not_ the control here.

  `jose` moves 6.2.3 → 6.2.4 only, which is a docs update plus an `exportJWK`
  refactor that drops `undefined`-valued properties. That change is inert for us:
  `exportKeyToJwk` immediately `JSON.stringify`s its result, and `thumbprintKid`
  feeds RFC 7638 canonicalisation over `kty`/`crv`/`x`/`y`, so existing `kid`s and
  stored JWKs are byte-identical. The JOSE input-validation hardening (Base64URL
  alphabet, UTF-8 in headers and claims, truncated ASN.1 key data, duplicate
  `crit`) is in **6.2.5**, which this branch does _not_ take — it published
  2026-07-29 and is inside the 3-day quarantine. That upgrade is tracked
  separately and matters, since `jose` sits under both ARC S2S tokens and the
  5-minute `osn-access` JWTs.

  `effect` 3.21.2 → 3.22.0 (deprecates `Graph.neighborsDirected`, unused here),
  with `@effect/vitest` 0.29 → 0.30 and `@effect/opentelemetry` 0.63 → 0.64
  following its `^3.22.0` peer. `@effect/platform` is now an explicit
  `@shared/observability` dependency at `^0.97.0`: it was previously auto-installed
  at 0.94.5 purely to satisfy `@effect/opentelemetry`'s peer and did not actually
  meet it.

  `oxlint` 1.70 → 1.76 makes `vitest/expect-expect` effective inside `it.effect`
  bodies for the first time — the rule was already configured with
  `additionalTestBlockFunctions`, but earlier versions never walked those blocks.
  Ten `@osn/api` tests (of 644) were relying on "the Effect didn't fail" as their
  only assertion; each now asserts the behaviour its name claims, with no change
  to what is under test.

  The `@opentelemetry/*` SDK packages are held at `~2.9.0` rather than moved to
  2.10.0. The exporters and `sdk-logs` cannot follow yet — 0.221.0 is inside the
  14-day minor window — and the 0.220.0 exporters pin `core`/`resources`/
  `sdk-metrics`/`sdk-trace` to exactly 2.9.0, so taking only the SDK half splits
  the tree across two lines and links 2.10.0 packages against `core@2.9.0`. The
  tilde is deliberate: `^2.9.0` still admits 2.10.0. The whole line moves together
  once the exporters are eligible (2026-08-04).

  The root `esbuild` override rises `^0.27.0` → `^0.28.1`, closing
  GHSA-g7r4-m6w7-qqqr. The override had inverted from protective to harmful:
  wrangler 4.114 pins `esbuild 0.28.1` — the fixed version — and the `^0.27.0`
  floor was clamping the whole tree back down to the vulnerable 0.27.7. astro
  already declares `^0.28.0`, so `^0.28.1` now agrees with both consumers instead
  of fighting either. `bun audit` reports no vulnerabilities.

  `oxfmt` 0.44 → 0.59 spans four breaking formatter changes, but produces no
  output change here: the `fmt` script already excludes CSS, astro and markdown,
  and the `sort_imports` reclassification of subpath imports matches nothing in
  the tree. `bun run fmt` is a no-op on the current sources and `fmt:check` is
  clean. 0.60/0.61 stay out until they clear the 14-day minor window.

  Everything else is a patch/minor bugfix bump with no migration steps.

- Updated dependencies [8226487]
  - @osn/db@0.20.1
  - @shared/crypto@0.9.2
  - @shared/db-utils@0.4.1
  - @shared/email@0.4.5
  - @shared/observability@0.13.1
  - @shared/rate-limit@0.3.1
  - @shared/redis@0.4.2
  - @shared/turnstile@0.2.8

## 3.15.0

### Minor Changes

- 55a8ea8: Security + UX hardening across the auth stack (review of PRs #315–#324).

  **Identity / OIDC provider (`@osn/api`, `@osn/db`)**

  - Pairwise-`sub` isolation: a self-serve OIDC client's sector is now its
    server-generated `client_id`, not the first redirect-URI host (attacker-chosen
    and unverified), so colluding clients can no longer share a sector to correlate
    the same user across apps.
  - `auth_time` survives silent session rotation: sessions gain an immutable
    `authenticated_at` (new column, copied forward on every refresh), so a relying
    party's `max_age`/`prompt=login` reflects the real passkey ceremony instead of
    the last background token refresh.
  - Consent-screen anti-impersonation: client names are NFKC-normalised, reject
    bidi/zero-width/control characters, and are blocked when they fold to a
    confusable skeleton of a first-party app name (Musubi, OSN, Pulse, Zap, Cire).
  - Step-up tokens are bound to their ceremony purpose at every gate (passkey
    register/delete, email change, security-event ack), closing cross-ceremony
    replay of a still-unconsumed token.
  - Destructive passkey routes fail closed (409) on a presented-but-stale session
    binding instead of degrading to an account-wide session wipe (S-M2).
  - Minor OIDC hardening: generic token-endpoint errors (no internal cause on the
    wire), RFC 9207 `iss` on authorization responses, required browser-binding on
    every parked request (S-L4), a total-rows cap on client registration, and a
    branded HTML error page for pre-validation `/authorize` failures.

  **Client + UI (`@osn/client`, `@osn/ui`, `@osn/social`)**

  - New OIDC connections SDK; Settings → "Connected apps" now lists and revokes
    real connections (GDPR Art. 7(3)) instead of a hardcoded list.
  - The security-events banner is mounted (recovery-code generate/consume events
    now reach the user in-app), and the consent screen surfaces a verifiable
    identity signal (verified-app badge / third-party redirect host).
  - Consent UX: a `login_required` re-auth loop is capped, the profile picker gets
    a decline path, and a trailing-slash `/authorize/` no longer escapes the bare
    layout. CSP tightened (object-src/base-uri/form-action).
  - Recovery codes are guarded against silent loss on navigation after the old set
    is revoked; the rotation warning uses the component-library dialog; the
    step-up dialog explains why re-auth is needed; a failed passkey ceremony maps
    to an actionable recovery message.

### Patch Changes

- Updated dependencies [55a8ea8]
  - @osn/db@0.20.0
  - @shared/crypto@0.9.1

## 3.14.1

### Patch Changes

- 0c7dc46: Support `prompt=create` — let a relying party open the consent screen on its
  sign-up half.

  "Initiating User Registration via OpenID Connect 1.0". A relying party sends
  `prompt=create` when it knows the visitor has no account yet; the provider then
  leads with registration rather than sign-in, and the new user lands back on the
  app signed in, inside the same OIDC transaction.

  **`@osn/api`.** `prepareAuthorization` checks `create` before every other branch
  — a signed-in visitor who clicked "create an account" meant it — and parks the
  request with the same `requireAuthAfter = now` that `prompt=login` uses, so the
  decision only accepts a session created after the request arrived. Registration
  ends in an enrolled passkey and an adopted session, which satisfies that. The
  pre-existing rule that `none` may not be combined with another value already
  rejects `none`+`create`, so the branch is unreachable in silent mode.

  **`@osn/social`.** `AuthorizeSignIn` now holds both halves of "who are you" and
  swaps between them: a "No account yet? Create one" link under sign-in, and
  Cancel back from registration. It opens on registration when the server says
  `reason=create`. Without that second half a relying party's "Create account"
  button was a dead end — the screen only ever offered a passkey ceremony to
  someone who had no passkey. `reason` is advisory copy; the server re-derives
  every requirement at decision time, so a tampered value widens nothing.

  **`@shared/rp-auth`.** `signInUrl` takes an options bag, and `startCreateAccount`
  is the same journey opened on the sign-up screen. Only `create` is ever passed
  through.

## 3.14.0

### Minor Changes

- 2b7a7f1: Support relying parties that sign people in through the OSN OIDC issuer.

  - `@shared/rp-auth` (new): the browser half of a relying party — `signInUrl`,
    `startSignIn`, `fetchSession`, `signOut`, `createAuthFetch`, `readAuthError`,
    `clearAuthError`, `isAuthExpired` and `AuthExpiredError`, plus an
    `AuthProvider`/`useAuth` pair on the `/solid` sub-path. Every request carries
    `credentials: "include"`, because the RP holds its own session cookie and the
    browser never sees an OSN token.
  - `@shared/osn-auth-client`: new `verifyIdToken` — signature over the issuer's
    JWKS, `iss`/`aud`/`exp`/`nonce` checks, and the claims a relying party reads.
  - `@shared/crypto`: `timingSafeEqual` moved here from `@osn/api`, so both sides
    of a code exchange can compare secrets without one importing the other.
  - `@osn/api`: ID tokens for first-party clients now carry an `osn_profile_id`
    claim holding the real `usr_*` profile id, so a first-party app can address a
    person by the same id the ARC routes use instead of the pairwise `sub`. The
    internal profile-organisations route returns full organisation summaries
    (`organisations`) rather than bare `organisationIds` — the public
    `/organisations` projection still has no id, which is why the caller needs
    this one.
  - `@osn/social`: the settings page reads and writes the URL fragment, so other
    apps can deep-link to `/settings#security`. Passkeys are bound to this
    origin's RP ID and can only be managed here.

### Patch Changes

- Updated dependencies [2b7a7f1]
  - @shared/crypto@0.9.0

## 3.13.0

### Minor Changes

- 79b19e1: Move OSN identity to its own domain: osn-api on `id.musubi.social`, `@osn/social` on the
  `musubi.social` apex, WebAuthn RP ID `musubi.social`.

  Identity was living on `cireweddings.com`, a domain that belongs to one product. It now
  has a registrable domain of its own, which is what lets any later surface — cire, pulse,
  zap — sign in through the same issuer without borrowing another product's name.

  **`@osn/social` deploys to Cloudflare Pages.** `deploy.yml` gains a `deploy-osn-social`
  job publishing the app to the `osn-social` project, served at the apex. The apex is the
  right home rather than a subdomain: the RP ID is the registrable domain, so ceremonies
  run legally on `musubi.social` itself _and_ on every `*.musubi.social` surface added later.
  `__Host-osn_session` and the per-request `__Host-osn_oar_<12hex>` binding cookie are
  host-bound and `SameSite=Lax`, and apex → `id.musubi.social` is same-site, so they ride
  along on the consent screen's credentialed fetches. Feature-branch previews go to a
  separate `osn-social-preview` project — the preview workflow deploys to a project's
  production branch, so aimed at `osn-social` it would put unreviewed branch code on a
  live hostname.

  **osn-api production vars.** `OSN_RP_ID = musubi.social`, `OSN_ISSUER_URL =
  https://id.musubi.social`, `OSN_ORIGIN = https://musubi.social`, `OSN_AUTHORIZE_UI_URL =
  https://musubi.social/authorize` (unset, the provider falls back to `/authorize` on the
  first `OSN_ORIGIN` entry — right today by accident, so it stays explicit), plus a
  `custom_domain` route on `id.musubi.social`. `OSN_CORS_ORIGIN` keeps the three cire
  origins: these are two different lists, and CORS governs bearer-token calls, which
  still work cross-site. `OSN_ORIGIN` governs WebAuthn ceremonies, which do not.
  `OSN_EMAIL_FROM` stays `hello@cireweddings.com` — the only verified Resend sender, and
  moving it would fail closed and take OTP step-up with it.

  **Consumers repointed** at the new issuer: cire-api (`[env.production]` and
  `[env.preview]`, which shares production identity by design), zap-api, the cire
  organiser and guest build-time `PUBLIC_OSN_ISSUER_URL`, `@osn/social`'s
  `VITE_OSN_ISSUER_URL`, and the guest site's CSP `connect-src`.

  **Two costs, both accepted, both breaking.** Changing the RP ID invalidates every
  passkey enrolled under `cireweddings.com` — the private half is bound to the RP ID
  inside the authenticator, and no server-side change rebinds it. Recovery codes were
  minted for both production accounts first, and are the only way back in: recovery-code
  login → OTP step-up (`purpose: passkey_register`) → enroll → regenerate codes. And cire
  sign-in — organiser, vendor, guest linking — is down until those frontends move to the
  OIDC redirect flow, because a `cireweddings.com` origin can neither run a `musubi.social`
  ceremony nor replay a now-cross-site session cookie. Bearer-token verification is
  unaffected.

  The two dashboard steps neither wrangler nor CI can do — the apex on the `osn-social` Pages
  project, and `musubi.social` on the Turnstile widget's domain list — were done by hand on
  2026-07-27. Reasoning and cutover order in `wiki/runbooks/musubi-identity-migration.md`.

## 3.12.1

### Patch Changes

- 43a88ae: Fix two compare-and-swap gates that read the wrong rows-affected field on D1 —
  refresh rotation and passkey rename both failed on every production call.

  Drizzle reports rows affected differently per driver: bun:sqlite and
  better-sqlite3 use `{ changes }`, libsql uses `{ rowsAffected }`, and Cloudflare
  D1 uses `{ success, meta: { changes }, results }`. Both call sites read
  `changes ?? rowsAffected ?? 0`. Tests run on bun:sqlite and production runs on
  D1, so the gates were green in CI and read 0 for every write in production.

  - **Refresh rotation** (`services/auth/tokens.ts`). The old-session `DELETE` is
    the CAS; 0 rows means "a concurrent grant won the race". Reading 0 every time
    meant every production refresh deleted the session it was renewing, skipped
    the replacement INSERT, and answered `400 invalid_grant`. Access tokens live
    five minutes, so every session died at the first refresh — the long-standing
    "logged out for no reason" report. Prod backs this up: no session row has ever
    had `last_used_at` move past `created_at`.
  - **Passkey rename** (`services/auth/passkey-management.ts`). Same read, so a
    rename that updated the row still answered "Passkey not found".

  Both now go through `rowsChanged` from `@shared/db-utils`, which knows all
  three shapes. `cire/api` carried three copies of the same helper — one per
  service — so the fix lands in the one place every package already reaches for
  Drizzle helpers, and the copies are gone. Regression tests drive each osn gate
  through a driver proxy that reports counts D1-style, and unit tests in
  `@shared/db-utils` cover every shape plus junk input.

- Updated dependencies [43a88ae]
  - @shared/db-utils@0.4.0
  - @osn/db@0.19.1
  - @shared/crypto@0.8.11

## 3.12.0

### Minor Changes

- 0953024: Wire recovery codes into the settings UI, and fix the generate call that could never succeed.

  `generateRecoveryCodes` in `@osn/client` posted an empty body and no step-up token, so `POST /recovery/generate` answered 403 `step_up_required` every time. It now forwards the token, and `RecoveryCodesView` runs the passkey/OTP ceremony that mints it — the same `StepUpDialog` flow `PasskeysView` uses.

  Binds the generate gate to a purpose (S-M1). `POST /recovery/generate` now requires a step-up token minted with `purpose: "recovery_generate"`, so a token from another ceremony — an email change, a passkey delete — cannot be replayed against the one action that destroys an account's whole existing set. `StepUpDialog` gained a `purpose` prop and `@osn/client` forwards it through both `/complete` routes; a purposeless token is refused, with no legacy fallback.

  Adds `GET /recovery/status`, which reports how many codes an account has left and when the set was minted. It carries counts only, never a code, so it needs no step-up — gating it would be circular, since the answer is what tells a user whether starting a ceremony is worth it. The view leads with it, and says outright when an account has no codes at all.

  `RecoveryCodesView` is now mounted in Settings → Security in `@osn/social` (it previously rendered nowhere).

### Patch Changes

- Updated dependencies [0953024]
  - @shared/observability@0.13.0
  - @shared/crypto@0.8.10
  - @shared/email@0.4.4
  - @shared/turnstile@0.2.7

## 3.11.1

### Patch Changes

- d334152: Stop passkey add/remove from signing a Bearer-only caller out of every device.

  Passkey register (H1) and passkey delete (S-L3) revoke every session on the
  account except the caller's own, and the caller's own session was read only
  from the HttpOnly cookie. A request that authenticated with a Bearer access
  token but carried no cookie — a cross-origin call, a proxy that strips
  cookies, a native client — looked sessionless, so both paths took the "no self
  to preserve" branch and deleted **every** session on the account. Removing or
  adding a passkey logged the user out everywhere, including on the device they
  were using.

  Access tokens now carry a `osn_sid` claim: `sha256(session_hash + ":" + profile_id)`
  truncated to 128 bits. It is one-way (the session hash is itself a SHA-256 of a
  160-bit random token) and per-profile — sessions are account-scoped and shared
  across profile switches, so a plain session id would have let an observer tie
  two profiles of one account together, which P6 forbids. Recognition is by
  recomputation over the account's session rows (bounded by
  `MAX_SESSIONS_PER_ACCOUNT`), via the new `resolveSessionByBinding`. No new
  secret, no schema change.

  `issueTokens` and `refreshTokens` generate the session token before signing the
  JWT so the access token binds to the session it ships with — on refresh, the
  rotated-in session, not the retired one. `switchProfile` resolves the caller's
  session from the old profile's `osn_sid` and re-derives it for the target profile.

  Routes call one helper, `resolveCallerSession`: the cookie wins when it names a
  session that is still live, otherwise the `osn_sid` binding does. A cookie that
  is merely present no longer counts — a stale one hashes to a value matching no
  row, and passing that on would delete every session, the same failure through a
  different door. With neither a live cookie nor a resolvable binding the
  account-wide revocation stands, so a token minted before this claim existed
  degrades to the old behaviour rather than failing.

## 3.11.0

### Minor Changes

- 307a2c1: OIDC provider deferred-hardening batch — closes every deferred finding from the PR #315 prep-pr review that didn't genuinely need the consent-screen UI.

  **@osn/api (minor)**

  - **S-H1 (oidc)** — honest `auth_time` + enforced freshness. `verifyRefreshToken` now returns `authenticatedAt` (session `created_at`); codes and ID tokens carry the session's real authentication time instead of the code-mint time. `max_age` is parsed and bounded; exceeding it behaves like `prompt=login`; both park the request with `requireAuthAfter` and `/authorize/decision` refuses (`400 login_required`, request kept alive for retry) any session created before that instant, re-checking `max_age` at decision time.
  - **S-M1 (oidc)** — per-request browser-binding cookie. `/authorize` sets a 600 s HttpOnly `__Host-`-prefixed cookie per parked request; the store keeps only its SHA-256. Context reads without it 404 like an unknown id; decisions without it fail before the request is consumed.
  - **S-M2 (oidc)** — `RESERVED_OIDC_CLIENT_IDS` deny-list enforced at `findClient` (reserved ids read as absent); OIDC access tokens carry a `typ: "at+jwt"` header (RFC 9068) via a new optional `typ` parameter on `signJwt`.
  - **S-M3 / C-M3 (oidc)** — user-facing connections routes: `GET /oidc/connections` (live grants with client name/logo) and `DELETE /oidc/connections/:clientId` (revokes the consent and deletes in-flight authorization codes for the pair — withdrawal is immediate). Two new rate-limiter slots (`oidcConnectionsList` 30/min, `oidcConnectionsRevoke` 10/min) across the in-memory, Redis, and native-binding bundles.
  - **C-M1 (oidc)** — DSAR export gains an `oidc_consents` section (clientId, clientName, profileId, scope, grantedAt, revokedAt; revoked grants included as withdrawal history).
  - **P-W1/2/4/5, P-I3 (oidc)** — exchange and decision return their metric dimensions instead of re-reading the client/parked request; `recordConsent` is insert-first (`ON CONFLICT DO NOTHING`); the two token signatures run concurrently; client/consent reads use explicit projections. P-W3 declined: the `/token` reads are dependency-ordered — consuming the code before client auth would burn a victim's code on an attacker's failed attempt.
  - PKCE `code_challenge` is now required to be exactly 43 base64url characters (an S256 digest's only possible length); discovery advertises `auth_time`, `preferred_username`, `picture`, `email_verified`.
  - Prep-pr review fixes: `prompt=login` records its freshness demand on the signed-out park path too; a re-grant after revocation replaces the stored scope instead of resurrecting withdrawn scopes; the token exchange re-checks consent liveness (revocation is race-free); binding-mismatch errors are byte-identical to unknown-id errors; binding-hash compares are constant-time.

  - **Self-serve client registration** — `POST /oidc/clients` (server-generated `cid_`, secret shown exactly once with only its SHA-256 stored, https-only redirect URIs with loopback-http dev tolerance, no fragments, https-only `logo_url`, derived `sector_identifier`, `is_first_party` never settable, 5-live-clients-per-account cap), `GET /oidc/clients` (owner's list, never the secret), `DELETE /oidc/clients/:clientId` (disable — the client reads as absent everywhere at once). Three new rate-limiter slots (`oidcClientCreate` 5/hour on the hour-window tier, `oidcClientList` 30/min, `oidcClientDisable` 10/min). Account erasure disables and unlinks owned clients; DSAR export gains an `oidc_clients_owned` section.
  - New GitHub workflow `set-osn-pairwise-salt.yml` (`workflow_dispatch`, production environment): sets the `OSN_PAIRWISE_SALT` Worker secret idempotently — generates 64 random bytes in-job, never prints them, and refuses to touch an existing secret (rotation is forbidden by design).

  **@osn/db (minor)**

  - `oauth_clients` gains `owner_account_id` (nullable, references `accounts`) + `oauth_clients_owner_idx` (migration `0003_sleepy_mongoose`) — the self-registration ownership link.

  **@shared/observability (patch)**

  - `AuthRateLimitedEndpoint` widened with `oidc_connections_list`, `oidc_connections_revoke`, `oidc_client_create`, `oidc_client_list`, `oidc_client_disable`.

### Patch Changes

- Updated dependencies [307a2c1]
  - @osn/db@0.19.0
  - @shared/observability@0.12.3
  - @shared/crypto@0.8.9
  - @shared/email@0.4.3
  - @shared/turnstile@0.2.6

## 3.10.0

### Minor Changes

- f57a201: Add an OpenID Connect provider to osn-api, so any app can recognise an OSN
  account without holding a passkey of its own.

  Passkeys bind to one domain and cannot be moved, so every product that wants
  its own sign-in either shares the identity domain or asks the user to enrol
  again. This is the way out: the ceremony stays on the identity domain, and
  other apps get there by redirect.

  Three endpoints and a discovery document:

  - `GET /authorize` — authorization code flow, PKCE with S256 only. Errors
    follow RFC 6749 §4.1.2.1: until the client and its redirect URI are both
    known good the error is rendered, never redirected, so the provider cannot
    be turned into an open redirect. `prompt=none|login|select_account|consent`
    all behave as the spec says.
  - `GET /authorize/context` and `POST /authorize/decision` — what the consent
    screen reads and writes. The request id is single use, so an approval
    cannot be replayed into a second code.
  - `POST /oidc/token` — code for tokens. One code, one exchange; the code is
    deleted as it is read. Public clients must present no secret, confidential
    clients may use `client_secret_basic` or the body, never both.

  Subjects are pairwise: each client sees a `sub` derived by HMAC from its own
  sector and the profile, so two clients cannot join their records by user id.
  Codes are stored hashed, as session tokens already are.

  New tables in `@osn/db`: `oauth_clients`, `oauth_authorization_codes`,
  `oauth_consents` (migration `0002_wet_gamora`).

  Four rate limiters and their metric attributes come along with it. Both
  shared packages change only to widen a closed union — no behaviour moves.

  Before the next non-local deploy, set `OSN_PAIRWISE_SALT` (32 bytes or more)
  as a Worker secret. The check is fail closed: without it osn-api will not
  boot outside local. Set `OSN_AUTHORIZE_UI_URL` once the consent screen has a
  home; it falls back to `/authorize` on the web origin.

  See `[[wiki/systems/oidc-provider]]`.

### Patch Changes

- Updated dependencies [f57a201]
  - @osn/db@0.18.0
  - @shared/observability@0.12.2
  - @shared/redis@0.4.1
  - @shared/crypto@0.8.8
  - @shared/email@0.4.2
  - @shared/turnstile@0.2.5

## 3.9.11

### Patch Changes

- 6e7fbc5: Allow the guest invite site on osn-api's CORS and WebAuthn origin allowlists. The guest "Link my Pulse account" island talks to the OSN issuer from `invite.cireweddings.com`, but production `OSN_CORS_ORIGIN`/`OSN_ORIGIN` only listed the organiser and vendor portals, so every token call died on CORS. Adds the invite origin in production and `localhost:4321` to the local dev lists.

## 3.9.10

### Patch Changes

- Updated dependencies [f951187]
  - @shared/observability@0.12.1
  - @shared/crypto@0.8.7
  - @shared/email@0.4.1
  - @shared/turnstile@0.2.4

## 3.9.9

### Patch Changes

- Updated dependencies [945702c]
  - @shared/email@0.4.0

## 3.9.8

### Patch Changes

- e01206c: fix(auth): stop refresh-token rotation from logging users out on concurrent grants

  Refresh-token rotation revoked the entire session family whenever two grants of the same current token raced — multiple tabs bootstrapping on reload, a cold-start bootstrap racing a 401-refresh, or a retried grant after a lost response. That is a false positive (a replay of an already-rotated token can't reach the CAS branch; only concurrent use of the live token does), and it logged legitimate users out across every device well before the 30-day session TTL.

  Server (`@osn/api`): a 0-rows rotation CAS is now treated as benign concurrency (family preserved, `rotation_race` metric) instead of reuse, and `detectReuse` applies a short `ROTATION_GRACE_MS` (10 s) window — a rotated-out token replayed within the window is benign, outside it is still genuine reuse and still revokes the family. `RotatedSessionStore.check` now returns the rotation timestamp.

  Client (`@osn/client`): the bootstrap and refresh paths share one `/token` single-flight so a bootstrap racing a refresh in one tab fires the grant once.

## 3.9.7

### Patch Changes

- de286e2: Allow https://vendor.cireweddings.com in OSN_ORIGIN / OSN_CORS_ORIGIN so the new vendor portal can call the /organisations API cross-origin.

## 3.9.6

### Patch Changes

- 6a38d0f: Add `org:read` to the register-service permitted-scopes allowlist in `@osn/api` so downstream services (cire-api) can resolve OSN org membership over ARC for the Vendors feature. Add the `vendor-claim-invite` transactional email template to `@shared/email` (fail-soft: sent on claim-token minting; missing `RESEND_API_KEY` degrades to a logged no-op).
- Updated dependencies [6a38d0f]
  - @shared/email@0.3.4

## 3.9.5

### Patch Changes

- 9856ea5: Prune the transitional `app.cireweddings.com` origin from osn-api's production
  `OSN_ORIGIN` / `OSN_CORS_ORIGIN` allowlists now that the organiser portal has
  cut over to `host.cireweddings.com`. RP ID stays the registrable apex, so
  existing organiser passkeys are unaffected. Also drops a stale "deploy osn-api
  manually" comment (osn-api is CI-deployed since 2026-07-16).

## 3.9.4

### Patch Changes

- d32fd6f: CI: auto-deploy osn-api to production. Add a `deploy-osn-api` job to
  `.github/workflows/deploy.yml` (mirrors `deploy-cire-api`): on merge to `main` it
  applies the prod osn D1 migrations (`wrangler d1 migrations apply osn-db-prod
  --remote --env production`) then deploys the Worker (`wrangler deploy --env
  production`) against the already-set out-of-band secrets.

  Removes the last manual production deploy step. osn-api has been a deployed
  Cloudflare Worker (workerd + Upstash + native rate-limiters) since the 2026-06
  cutover, so the old "gated until the ioredis→Workers-Redis swap" reason in the
  `deploy.yml` stub was stale. Merging this PR runs the job, which also picks up the
  domain-reshuffle `OSN_ORIGIN`/`OSN_CORS_ORIGIN` (`host.cireweddings.com`) already
  on `main`. As with cire-api, osn's D1 migrations now auto-apply on merge.

## 3.9.3

### Patch Changes

- c256caf: Domain reshuffle (organiser portal `app.cireweddings.com` → `host.cireweddings.com`):
  add the new portal origin to osn-api's prod WebAuthn/CORS allowlists.
  `[env.production].OSN_ORIGIN` and `OSN_CORS_ORIGIN` now list
  `https://host.cireweddings.com,https://app.cireweddings.com` (both kept for the
  switchover window; prune `app.` after the move + verify).

  `OSN_RP_ID` stays `cireweddings.com` (the registrable apex), so existing organiser
  passkeys keep working on the new subdomain with no re-registration — credentials
  are scoped to the RP ID, not the full origin. osn-api is deployed MANUALLY (not
  CI): run `cd osn/api && bunx wrangler deploy --env production` after this merges
  for the var change to take effect.

## 3.9.2

### Patch Changes

- 7a36be4: Test-hardening (test-only, no production behaviour change): add direct,
  deterministic coverage for the refresh-rotation compare-and-swap (CAS)
  family-revoke branch in `refreshTokens` (landed in #253).

  Previously the happy path and the `verifyRefreshToken` → `detectReuse` reuse
  path were tested, but the CAS-0-rows branch — where the session row is present
  at verify time yet the rotation DELETE reports 0 rows affected (a concurrent /
  replayed writer already rotated it out) — had no direct test. The new test
  proxies the drizzle `Db` handle to force the DELETE to report 0 rows on demand
  (the row is genuinely removed, mirroring a lost CAS) and asserts the reuse
  guarantee: the whole session family is revoked, no sibling session is minted,
  and the reuse / family-revoke metrics fire. A control case proves the
  interception — not a broken layer — is what drives the branch.

## 3.9.1

### Patch Changes

- f569c7c: Harden ARC S2S auth: bind the public-key cache to `(issuer, kid)` and fix Origin-guard S2S drift.

  The ARC public-key cache was keyed by `kid` alone, so a cache hit returned the
  key for whatever `issuer` the caller passed — silently skipping the
  `serviceId == issuer` DB binding that only runs on the miss path. The same
  forged-`iss` token was therefore rejected on a cold cache but accepted on a warm
  one. The cache is now keyed by `(issuer, kid)` so the binding holds on both
  paths; `evictPublicKeyCacheEntry` scans the composite keys. `verifyArcToken` now
  requires `exp`/`iat`/`iss`/`aud` via jose `requiredClaims` so a token minted
  without `exp` can never be treated as non-expiring.

  The Origin-guard's hardcoded S2S exemption list had drifted from the real
  internal route prefixes (`/internal/*` was unlisted and `/organisation-internal`
  matched no route), so in production every ARC POST to `/internal/*` was 403'd
  before ARC verification ran. The guard now exempts on the `Authorization: ARC`
  header (immune to route renames) with segment-boundary path matching as a
  secondary signal.

- f569c7c: Harden deployment posture and the Pulse Worker's JWKS scheme check.

  - Pulse's Workers entry now fails closed when `OSN_JWKS_URL` is missing or
    plaintext `http://` in a non-local env (mirrors zap-api), so a misconfigured
    JWKS URL can't let a network attacker serve a forged key set.
  - `workers_dev = false` on the top-level (env-less) wrangler configs for osn-api
    and cire-api, and the `deploy` scripts are now `wrangler deploy --env
    production`. A bare `wrangler deploy` (which binds the production D1 with a
    local security posture) now fails loudly instead of publishing a public shadow
    Worker. Real deploys go through `--env production`; CI migrations are
    unaffected.

- f569c7c: Close org privilege-escalation via add/remove and gate the member roster.

  The owner-only role gate (`updateMemberRole`) was bypassable: `addMember` let
  any admin insert a target as `admin`, and `removeMember` let any admin remove
  other admins — so an admin could mint or strip admins via remove+add. Granting
  `admin` now requires the owner, and removing an admin now requires the owner;
  admins may still add and remove plain members.

  `GET /:handle/members` returned the full roster (handles, display names, roles)
  to any authenticated user with no membership check. It is now restricted to
  members of the org. If public org pages are desired later, gate on an explicit
  `organisations.visibility` flag rather than dropping the check.

- f569c7c: Make refresh-token rotation atomic (compare-and-swap on the old session).

  `refreshTokens` verified the session then deleted-old/inserted-new in a batch.
  Two concurrent refreshes presenting the same token both passed verification and
  both inserted a new session, leaving two live sessions in one family with reuse
  detection never firing. The old-session DELETE is now the CAS gate: rotation
  proceeds only while the old row still exists (rows-affected == 1); a 0-rows
  result means the token was already rotated out (concurrent refresh or replay),
  which is treated as C2 reuse — the whole family is revoked instead of minting a
  sibling session. Mirrors the recovery-code CAS already in this file.

- Updated dependencies [f569c7c]
  - @shared/crypto@0.8.6

## 3.9.0

### Minor Changes

- 6b14961: C-H1 — account data export (`GET /account/export`, DSAR Art. 15 / 20 + CCPA).

  Self-service, step-up gated (new `account_export` step-up purpose), rate-limited
  to 1 export / 24 h / account. Streams the locked NDJSON bundle
  (`{"version":1,...}` header → `{"section","record"}` lines → `{"end":true}`
  terminator) via a `ReadableStream`, so the response never materialises the full
  dataset. osn's own sections (account, profiles, passkeys, sessions,
  security_events, recovery_codes counts, email_changes, connections, blocks,
  organisations) are read with keyset pagination (`LIMIT 500 WHERE id > :cursor`,
  no OFFSET). The internal `accountId` is never emitted (P6 invariant).

  The `pulse.*` / `zap.*` sections are fetched over ARC (new `account:export`
  scope, registered downstream alongside `account:erase`) from a new
  `POST /internal/account-export` on each app and streamed through the outer
  envelope line-by-line; a failing bridge degrades to a `{"degraded":...}` line
  rather than breaking the stream. Pulse returns rsvps / events-hosted /
  close-friends; Zap returns chat memberships only (message ciphertext excluded).

  Also builds Zap's inbound-ARC infrastructure from scratch (it previously had
  none): `zap/api` gains an `arc-middleware` (`requireArc` + key registry +
  `register-service` bootstrap) mirroring Pulse's, closing the latent gap where
  osn's cross-service fan-out targeted a Zap `/internal` surface that did not
  exist.

  `@shared/observability` adds the `account_export` value to the `StepUpPurpose`
  metric-attribute union.

- 6b14961: C-H8: COPPA under-13 age gate on registration.

  `POST /register/begin` now requires a `birthdate` (`YYYY-MM-DD`). The
  registration service validates the date format (`BirthdateSchema`) and then
  hard-rejects any registrant under 13 with a new `AgeRestrictionError` →
  HTTP 422 `{ error: "age_restricted", message: "OSN is for users 13 and older" }`
  — **before** any collision probe or OTP dispatch, so OSN never gains "actual
  knowledge" of a child's data. The birthdate is a transient argument and is
  never written to any store or table (no rejected or accepted DOB retained).

  The client SDK's `beginRegistration` gains a required `birthdate` field, and
  `@osn/ui`'s `Register` form adds a date-of-birth input that mirrors the gate
  client-side for immediate feedback (the server remains authoritative). The
  legacy, unrouted `registerProfile` seed helper is intentionally left ungated.

  Also hardens `publicError`: `Effect.runPromise` rejects with a `FiberFailure`
  that stores the tagged error under a symbol-keyed `Cause`, which the previous
  walker never traversed — so every Effect failure silently fell through to the
  default 400. The walker now descends through all own keys (including symbols)
  and skips Effect's internal Cause tags, so tagged errors like
  `AgeRestrictionError` (422) map to their real status.

### Patch Changes

- Updated dependencies [6b14961]
  - @shared/observability@0.12.0
  - @shared/crypto@0.8.5
  - @shared/email@0.3.3
  - @shared/turnstile@0.2.3

## 3.8.10

### Patch Changes

- 630e98f: TODO-backlog hardening sweep:

  - **S-H (arc-scope-pattern)** — `@shared/crypto` `SCOPE_PATTERN` rejected hyphens, so every ARC token minted with the deployed hyphenated scopes (`step-up:verify`, `app-enrollment:write`) threw `Invalid scope format` at sign time — the Flow B leave-Pulse fan-out was broken end-to-end. Pattern now admits `-`; regression-tested round-trip.
  - **S-H1 (arc-key-scopes, prep-pr review) — mitigation** — osn-api stores `allowedScopes` per SERVICE (upsert = full replace) while pulse-api registers TWO keys under one serviceId; disjoint scope sets clobbered each other on every boot race / 24h rotation, randomly fail-closing either the graph bridge or Flow B. Both pulse registrations (graphBridge + outbound-arc) and the seed now carry the identical four-scope union, and the false "per-key isolation" comment is corrected. Real per-key scope storage is tracked in wiki/TODO.md.
  - **S-L1 (prep-pr review)** — osn-api's `requireArc` early exits (malformed token, unknown/revoked kid, registry scope denial) now record the shared `arc.token.verification` counter, mirroring the pulse receiver; infra (DB-query) failures are excluded from the counter.
  - **S-M1 (pulse-onboarding)** — dedicated `graph:resolve-account` ARC scope gates `GET /graph/internal/profile-account` (least privilege on the profileId → accountId lookup). Granted to pulse-api (self-registration + seed) and cire-api (runbook); a `graph:read`-only token now gets 401 on that endpoint.
  - **S-L6 (account-deletion)** — Pulse `requireArc` now records the shared `arc.token.verification` counter on its early-exit branches (malformed / kid-unknown / kid-revoked / registry-scope-denied); new bounded `revoked_key` result value in `@shared/observability`.
  - **S-M4 (auth)** — `loadJwtKeyPair` asserts the imported `OSN_JWT_PRIVATE_KEY` carries the `sign` usage, failing at boot when the public JWK is pasted into the private slot.
  - **S-L5 (auth)** — boot-time assertion that `OSN_ORIGIN` is set in non-local envs (mirrors the CORS fail-closed guard) instead of silently falling back to the localhost WebAuthn origin.
  - **M3 (Copenhagen)** — `EmailSchema` caps emails at 255 chars.
  - **Dead metric cleanup (pulse)** — `pulse.auth.jwks_cache.lookups` deleted (cache moved to `@shared/osn-auth-client`, uninstrumented); `pulse.events.create.duration` wired around `createEvent` via `withEventCreateDuration`; `pulse.events.host_cancelled.hard_delete` wired into `runEventCancellationSweep`.

- Updated dependencies [630e98f]
  - @osn/db@0.17.3
  - @shared/crypto@0.8.4
  - @shared/observability@0.11.2
  - @shared/email@0.3.2
  - @shared/turnstile@0.2.2

## 3.8.9

### Patch Changes

- f62784d: Code-quality sweep: lint-config repair + convention fixes monorepo-wide.

  - oxlint config: pin rules that leaked in via an upstream category re-shuffle
    (`no-underscore-dangle` off — Effect `_tag` is idiomatic;
    `unicorn/consistent-function-scoping` off — boot-time factory modules and
    Effect-context DI make it noise; `no-await-in-loop` off in tests), raise
    `jsx-a11y/control-has-associated-label` depth for Solid control-flow
    wrappers. 463 → 21 warnings; the survivors are the deliberate aspirational
    jsx-a11y set.
  - S-M5 (osn): `/account` erasure endpoints now thread `clientIpConfig` +
    socket peer into per-IP rate-limit keying (spoofable XFF no longer picks
    the bucket; unresolved IPs are denied, S-M34 posture) — with route tests.
  - pulse/api + zap/api route factories now build their Effect layer graph once
    per factory via `ManagedRuntime` instead of `Effect.provide(dbLayer)` inside
    every request (convention: `osn/api/src/lib/route-runtime.ts`); dead
    pre-instantiated route-group exports removed.
  - Dead exports removed: `decodeSession` (@osn/client), `getHandleFromToken`
    (@pulse/app).
  - Assorted lint fixes: variable shadowing renames, unused imports, promise
    handling in `TurnstileWidget`, `toSorted` in tests.

## 3.8.8

### Patch Changes

- 368e3e8: Performance audit sweep (versioned packages). No behavioural or security
  changes — fail-closed rate limiting, visibility gates, consent checks,
  single-use guarantees, and tenant scoping are preserved exactly.

  - `@zap/api`: `listChats` is cursor-paginated (default 50, max 100) with a
    composite `(createdAt, id)` keyset cursor (same-second creation bursts are
    never skipped) and caller-scoped cursors (unknown/foreign cursors
    rejected); `getChatMembers` is limit/offset-paginated (default 100, max 500) and skips its redundant existence load when the route has already
    asserted membership; both list responses carry `hasMore` (+ `nextCursor`
    for chats) continuation metadata; `addMember` checks the member cap with
    `COUNT(*)` instead of fetching every member row.
  - `@osn/api`: ceremony-store TTL sweep debounced to once per 30s (hard cap
    still enforced on every set); `beginRegistration`/`registerProfile`
    uniqueness probes collapsed to one round-trip via `UNION ALL` of two
    indexed single-table arms (an `OR` across the users-accounts join defeats
    SQLite's OR-optimization and plans as a full table scan);
    `sendConnectionRequest` reads run concurrently; `consumeRecoveryCode` is a
    single atomic conditional `UPDATE … RETURNING` (also closes the remaining
    check-then-act window); `countActiveRecoveryCodes` is a SQL aggregate that
    no longer fetches `code_hash` values; redundant accounts read moved out of
    the identified passkey-login path; per-call `TextEncoder` allocation and
    per-issuance `process.env` reads hoisted to module scope.
  - `@pulse/api`: status-transition persistence batched to one `UPDATE … WHERE
    id IN (…)` per (from → to) group across all five list surfaces (was up to
    500 writes per GET on series instances); `updateSeries`/`cancelSeries`
    collapsed to single race-free `UPDATE … RETURNING`; `listTodayEvents`
    capped at 200 rows; RSVP routes thread the already-loaded event row into
    `listRsvps`/`rsvpCounts`/`latestRsvps`; `createEvent` uses `INSERT …
    RETURNING`; `GET /events/:id/ics` sends `Cache-Control: private,
    no-cache` + a weak ETag and honours `If-None-Match` (including `*` and
    multi-value lists) with 304 — every reuse revalidates through the
    visibility gate.
  - `@pulse/db`: new `event_rsvps_event_status_idx (event_id, status)`
    composite index; the subsumed single-column `event_rsvps_event_idx` is
    dropped (migration 0008).
  - `@osn/client`: `RegistrationClient.checkHandle` accepts an optional
    `AbortSignal` so debounced callers can cancel stale availability probes.
  - `@osn/ui`: `Register` and `CreateProfileForm` abort the previous in-flight
    handle check before issuing a new one and on unmount.
  - `@pulse/app`: Explore map resize handling is debounced (100 ms), grid
    geometry is memoized per size, and theme detection is a reactive
    `MutationObserver`-driven signal instead of a per-access DOM read.

## 3.8.7

### Patch Changes

- 5aa3273: Refactor the auth monoliths into module directories, behaviour-preserving. `services/auth.ts` (~4,500 lines) becomes `services/auth/` — domain factories (profiles, registration, tokens, passkeys, passkey management, profile switch, sessions, recovery, security events, step-up, email change, cross-device) composed over a shared `AuthContext` by `index.ts`; the three duplicated security-notification mailers collapse into one shared helper. `routes/auth.ts` (~1,800 lines) becomes `routes/auth/` — one Elysia route group per domain over a shared `AuthRouteContext`, mounted by `index.ts`. Public surfaces and import paths are unchanged.

## 3.8.6

### Patch Changes

- f4b9c6b: Upgrade oxlint to 1.70; satisfy tightened vitest rules — add toThrow messages and fix standalone-expect in test suites
- Updated dependencies [f4b9c6b]
  - @osn/db@0.17.2
  - @shared/crypto@0.8.3

## 3.8.5

### Patch Changes

- Updated dependencies [5d6a97c]
  - @shared/observability@0.11.1
  - @shared/crypto@0.8.2
  - @shared/email@0.3.1
  - @shared/turnstile@0.2.1

## 3.8.4

### Patch Changes

- 5add635: Handle prefix search for co-host autocomplete.

  - `@osn/db`: add a B-tree index on `users.handle` (`users_handle_idx`) to back
    left-anchored `LIKE 'prefix%'` scans, with forward-only migration
    `0001_exotic_lady_vermin.sql`. DEPLOY: this migration must be applied to
    osn-db-prod manually at deploy time — it is NOT in CI's `deploy.yml`
    (`bun run --cwd osn/db db:migrate:prod`).
  - `@osn/api`: new ARC-gated `GET /graph/internal/profile-search?prefix=&limit=`
    (scope `graph:read`, audience `osn-api`, same guard as the sibling internal
    endpoints). Normalises the prefix like `profile-by-handle` (strips `@`,
    lowercases), requires a minimum prefix length of 2 (returns an empty list,
    not an error, below it), excludes tombstoned/soft-deleted accounts
    (`deletedAt IS NULL`), escapes `LIKE` wildcards in the user input, orders by
    handle, and hard-caps results at 10 (default 8). Returns
    `{ profiles: [{ id, handle, displayName, avatarUrl }] }`.

- Updated dependencies [5add635]
  - @osn/db@0.17.1
  - @shared/crypto@0.8.1

## 3.8.3

### Patch Changes

- 59a1dab: Raise the per-IP rate limits on the auth endpoints that legitimately auto-fire,
  which were tripping a 429 on normal sign-in. `passkey_login_begin` is fired by
  the passkey **conditional-UI / autofill** ceremony on every login-page load, and
  `handle_check` fires as-you-type during registration — both were capped at
  10/min/IP, which a couple of page reloads exhausted. New per-IP/60s tiers:
  `passkey_login_begin` 10 → **60**, `passkey_login_complete` 10 → **20**,
  `handle_check` 10 → **30** (native Workers binding tiers + the local in-memory
  mirror). The security-relevant gates (`register_complete`, `*_complete`,
  step-up, recovery, email-change) are unchanged — begin is cheap and completion
  still requires a valid assertion.

## 3.8.2

### Patch Changes

- c261a5f: Fix two auth-path bugs that only surfaced on the deployed Cloudflare Worker
  (workerd).

  - **Bug A — `/graph/internal/register-service` + `/service-keys/:keyId` 500
    ("crypto.timingSafeEqual is not a function").** The `INTERNAL_SERVICE_SECRET`
    bearer check compared the header with the GLOBAL `crypto` (Web Crypto), which
    has no `timingSafeEqual` on workerd, so the compare threw and the request
    500'd — blocking the cire→osn ARC key registration (the "add hosts by handle"
    feature). The compare now uses a new workerd-safe `timingSafeEqualString`
    helper (`osn/api/src/lib/timing-safe.ts`) backed by `node:crypto`
    (`nodejs_compat`), keeping the constant-time property and the length-mismatch
    guard. `osn/api/src/services/auth.ts` now reuses the same shared helper
    instead of its private copy.

  - **Bug B — organiser "Security → add a passkey" returned 401 "unauthorized".**
    `/passkey/register/{begin,complete}` resolved the enrol principal by requiring
    the client to echo a `body.profileId` exactly equal to the access token's
    `sub`. When the client's notion of the active profile drifted from the token's
    `sub` (e.g. after a silent token refresh re-issues the access token for the
    account's default profile), this produced a spurious 401. The principal is now
    resolved from the access token's OWN verified `sub` (the same pattern
    `/step-up/passkey/*` already uses), so enrolment always binds to the caller's
    own account; the client-supplied `profileId` is no longer a trust input and a
    foreign `profileId` can never redirect enrolment onto another account.

  - **Bug C — organiser login looped back to login once Turnstile was enabled.**
    `/login/passkey/begin` is hit by TWO frontend paths: the interactive
    identifier-bound form (renders the Turnstile widget, carries a token) and the
    silent conditional-UI / passkey-autofill ceremony (NO identifier, NO token, by
    design). With Turnstile configured the gate fail-closed on EVERY caller, so the
    autofill path — the common way passkey users sign in — got `turnstile_failed`
    and bounced back to login. The gate now fires only when a non-empty
    `identifier` is present (the interactive form); the no-identifier conditional-UI
    ceremony is exempt — it discloses nothing account-specific, still requires a
    valid passkey assertion to complete, and stays per-IP rate-limited.

## 3.8.1

### Patch Changes

- d541a79: ops: email is now required in prod (Resend delivery confirmed from hello@cireweddings.com) — removed the `OSN_EMAIL_OPTIONAL` degraded opt-in from osn-api's production vars, so osn-api fails closed at startup if `RESEND_API_KEY` is ever absent rather than silently dropping OTP/security mail. Also activated the Cloudflare Turnstile sitekey in the cire/web + cire/organiser Pages builds (`deploy.yml`), reading the `PUBLIC_TURNSTILE_SITEKEY` repo Variable; the matching `TURNSTILE_SECRET_KEY` is set on the osn-api + cire-api Workers (sitekey-first rollout so the gate never blocks before the widget is live).

## 3.8.0

### Minor Changes

- 0880d75: Add Resend as osn-api's preferred transactional-email transport.

  `@shared/email` gains `ResendEmailLive` (`makeResendEmailLive`) — POSTs to Resend's HTTP API (`https://api.resend.com/emails`, bearer-authed), works on workerd with no paid Workers plan. It reuses the exact template/render path of `CloudflareEmailLive` and matches its instrumented-fetch, span, metric, and non-2xx → tagged-failure semantics (429 → `rate_limited`, other non-2xx → `dispatch_failed`, fetch reject → `api_unreachable`). The `RESEND_API_KEY` is placed only in the `Authorization` header — never in a URL, span/metric attribute, log, or `EmailError.cause`.

  `osn/api`'s `selectEmailLayer` now prefers Resend: precedence is **Resend → Cloudflare (legacy fallback) → local Log → `OSN_EMAIL_OPTIONAL` Noop → throw**. `RESEND_API_KEY` is added to the Worker `Env` type. Key-optional / non-breaking: with no key, behaviour is exactly as before. With Resend configured, `OSN_EMAIL_OPTIONAL` is no longer needed (a future Resend outage then fails closed like any normal misconfig).

### Patch Changes

- Updated dependencies [0880d75]
  - @shared/email@0.3.0

## 3.7.0

### Minor Changes

- 44b0982: Add an ARC-gated internal endpoint `GET /graph/internal/profile-by-handle` that
  resolves an OSN handle (e.g. `@alice`) to its profile id (plus handle +
  display name), or 404. Requires audience `osn-api` + scope `graph:read`, mirrors
  the existing `/profile-account` route, and applies the same tombstone rule (a
  soft-deleted account is invisible during the grace window). Handle input is
  normalised (strips a leading `@`, lowercases) before the exact-match lookup.

  Consumed by cire to turn an organiser-typed handle into a `usr_*` id when adding
  a wedding co-host — cire has no other way to map a handle to a profile id.

- 5055e1a: OSN core auth hardening (W6):

  - **O1 — issuer pinning + clock tolerance.** Access and step-up JWTs are now
    signed with `iss = AuthConfig.issuerUrl` and verified with `issuer` pinned +
    a 30s `clockTolerance` at every verify site (local signer + verifier half;
    the downstream `@shared/osn-auth-client` verifier is W7). Rollout is
    verifier-first: the tolerant verifier must deploy before the signer enforces
    `iss`.
  - **O2 — recovery-code per-account lockout.** `consumeRecoveryCode` now counts
    failed attempts keyed on the RESOLVED accountId (threshold 5, 15-min
    lockout), Redis-backed with an in-memory fallback. Lockout returns the same
    generic error (no enumeration oracle), writes a `recovery_code_lockout`
    security-event row, and resets on success. Unknown identifiers never lock a
    victim.
  - **O3 — full Redis ceremony-store epic.** Every process-local ceremony /
    pending-state store (registration + login + step-up challenges, pending
    registrations, step-up OTP, pending email changes, cross-device requests) now
    has an injectable Redis-backed implementation alongside the in-memory default,
    plus the two per-account caps (profile-switch, email-change-begin) routed
    through the rate-limiter family. New `RedisNamespace` metric union in
    `@shared/redis` and per-namespace store telemetry.
  - **O4 — passkey-register cookieless fix.** `completePasskeyRegistration` now
    invalidates ALL account sessions (with a logged anomaly + invalidation
    metric) when no caller session is resolvable, instead of silently skipping
    H1 invalidation.
  - **O5 — randomised enumeration-probe sentinels.** The fixed `acc_enum_probe` /
    `__nonexistent__` burn-in keys are now per-request random non-matching ids.

  `@shared/observability` adds the `recovery_code_lockout` security-event kind.

- dbed689: Rate-limit + IP-trust hardening for osn-api behind Cloudflare.

  - **Client-IP trust (security fix):** the non-local Workers runtime now keys per-IP rate limiting on `cf-connecting-ip` exclusively (`trustCloudflare: true`), never the spoofable `x-forwarded-for`. This closes the bypass where an attacker forged XFF to rotate past the per-IP auth limits. Local Bun dev keeps socket-peer keying; `TRUSTED_PROXY_COUNT` is now ignored in deployed tiers. Unresolved IPs still deny (429), never bucket-share.
  - **Native Workers rate limiting:** the 60-second-window per-IP auth limiters move off Upstash onto the Cloudflare Workers native Rate Limiting binding (global + atomic at the edge, fail-closed). The three 1-hour-window per-IP limiters (recovery generate/complete, email-change-begin), every per-user/per-account limiter, and every stateful store stay on Upstash. `createWorkersRateLimiter` + `WorkersRateLimitBinding` are now shared from `@shared/rate-limit`.
  - **Workers observability:** `[observability]` enabled in `osn/api/wrangler.toml` (and every named env) so Workers Logs/invocations are captured in the Cloudflare dashboard.

  Per-colo trade-off accepted: native rate limiting is counted per Cloudflare location, not globally. osn-api must be redeployed for the new bindings + observability to take effect.

- 5aa1594: osn-api runs on Cloudflare Workers (`export default { fetch, scheduled }`).

  `osn/api/src/index.ts` is now the workerd entry, mirroring cire's proven
  template: a per-isolate `cached` app, fail-closed 503 on missing
  bindings/vars, everything built from the request-scoped `env` binding (not
  module-top `process.env`), and a cron `scheduled` handler that runs the
  account-erasure fan-out-retry + hard-delete sweeps (replacing the Bun
  `setInterval`). The Bun dev server moved into `src/local.ts` and is unchanged
  in behavior (default `bun run dev`); a runtime-agnostic `src/build-deps.ts`
  holds the shared composition both entries call.

  Highlights:

  - S-L1: the Workers Redis path env-gates the in-memory fallback — a deployed
    Worker (`OSN_ENV` set & != "local") with missing Upstash bindings fails
    closed at construction instead of silently downgrading rate-limiters /
    step-up-jti to per-isolate in-memory.
  - P-I3: the Upstash client + Effect runtime + Elysia app are built once per
    isolate and cached, never reconstructed in the request path.
  - S-H3: the Workers entry re-applies the `x-request-id` sanitize-and-echo the
    omitted observability plugin used to do.
  - Secrets (`INTERNAL_SERVICE_SECRET`, `PULSE_API_URL`/`ZAP_API_URL`) are
    threaded through `env`/the `createApp` factory instead of module-top
    `process.env` reads, since workerd surfaces secrets only on `env`.
  - `createApp` gains an `aot` flag (Workers passes `false`; AOT's `new
    Function` is forbidden on workerd) and keeps `includeObservabilityPlugin:
    false` + the redacting `osnLoggerLayer` on the Workers path.

  `@osn/db` / `@shared/db-utils`: `DbLive`'s bun:sqlite path is resolved lazily
  (`makeDbLive` now accepts a path thunk) so `fileURLToPath(import.meta.url)` no
  longer runs at module load — it threw on workerd, where `import.meta.url` is
  undefined, even though the Workers path never builds the bun:sqlite layer.

  wrangler.toml gains `main`, the real per-env D1 ids, per-env `[vars]`, and a
  6-hourly `[triggers] crons` for the sweeper. New devloop scripts: `dev`
  (unchanged fast Bun loop), `dev:wrangler` (workerd + local D1 + in-memory
  Redis, no external services), `deploy`, `types`, `build`.

- aed9d98: Add a Workers-compatible Upstash REST Redis backend (migration Phase 2).

  `@shared/redis` now ships three interchangeable `RedisClient` backends behind
  the same interface, split so the Workers bundle never statically imports
  `ioredis` (which needs Node `net`/`tls` sockets and cannot run on workerd):

  - **ioredis split to a subpath.** `wrapIoRedis`, `createClientFromUrl`,
    `ConnectableRedisClient`, and the Effect `RedisLive` layer moved to a new
    `@shared/redis/ioredis` subpath export. The top-level `@shared/redis` entry
    now exports only the `RedisClient` interface, the in-memory client, and the
    new Upstash client — no static `ioredis` import in its graph.
  - **Upstash adapter.** New `@shared/redis/upstash` with `wrapUpstash(redis)`
    and `createUpstashClient({ url, token })`. `createUpstashClient` sets
    `automaticDeserialization: false` so `get` returns raw strings (matching
    ioredis and the rotated-session-store's opaque family-id round-trips); `set`
    maps `pxMs` to `{ px }`; `eval` passes the script/keys/args straight through
    (preserving numeric returns for the rate-limit Lua and the `1`/`"1"` step-up
    jti check); `quit` is a no-op for the stateless REST transport.

  `@osn/api` gains `initRedisClientFromEnv(env)` — a synchronous, ioredis-free,
  side-effect-free selector that returns `createUpstashClient(...)` when both
  `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are present on the
  Workers `env` binding, else an in-memory client. It performs no startup health
  check, has no `REDIS_REQUIRED` fail-closed mode, and never calls
  `process.exit` — those stay on the Bun `initRedisClient` path, which is
  unchanged. Consumers (rate limiters, rotated-session/step-up/ceremony stores)
  remain backend-agnostic; no call sites changed.

- d81383d: Add Cloudflare Turnstile bot protection to the OSN auth surface (key-optional, fail-closed).

  New `@shared/turnstile` package exposes `createTurnstileVerifier(secret?)` — a key-optional, fail-closed siteverify helper. When the `TURNSTILE_SECRET_KEY` secret is **unset** the verifier is `null` and every gate is skipped (flows behave exactly as before — safe to merge before the widget exists). When **set**, it POSTs the token to Cloudflare's managed `siteverify` endpoint via `instrumentedFetch`, passing the caller's `cf-connecting-ip` as `remoteip`, and rejects on any missing / invalid / expired / duplicate (single-use) token or unreachable endpoint. The secret is never logged or returned to the client.

  - **`@osn/api`**: `/register/begin` and `/login/passkey/begin` are gated. The verifier is built once per isolate in `build-deps.ts` from `env.TURNSTILE_SECRET_KEY` and threaded through `createAuthRoutes`; a configured gate fails closed with `400 turnstile_failed`. New bounded metric `osn.auth.turnstile.rejected{endpoint}`.
  - **`@osn/client`**: `RegistrationClient.beginRegistration` and `LoginClient.passkeyBegin` accept an optional `turnstileToken`, sent on the begin call (omitted cleanly when absent — the no-Turnstile call shape is unchanged, and the silent conditional-UI passkey ceremony carries no token).
  - **`@osn/ui`**: new `TurnstileWidget` (Solid) renders Cloudflare's widget only when a `siteKey` prop is provided (lazy-loads `api.js`, `data-action="turnstile-spin-v1"`); `Register` + `SignIn` take an optional `turnstileSiteKey` prop and gate submit on a solved challenge. Omitted ⇒ no widget, no gate.

  The sitekey is public (embedded in client HTML at build time via `PUBLIC_TURNSTILE_SITEKEY`); the secret is a `wrangler secret` on osn-api. Both halves are optional and graceful, mirroring the maps-embed key and `OSN_EMAIL_OPTIONAL` precedents.

### Patch Changes

- 892fe3e: Wire the `cireweddings.com` custom domain into osn-api's production config. OSN
  identity runs under the cireweddings.com zone for now (a dedicated OSN domain is
  deferred). In `osn/api/wrangler.toml` `[env.production]`:

  - `OSN_RP_ID = "cireweddings.com"` — the WebAuthn RP ID is the registrable apex
    shared by the organiser portal (`app.cireweddings.com`), the only prod passkey
    surface. Prod passkeys are now UNBLOCKED (previously deferred pending a domain).
  - `OSN_ORIGIN = "https://app.cireweddings.com"` — the organiser portal is the
    passkey origin.
  - `OSN_ISSUER_URL = "https://id.cireweddings.com"` (JWT `iss`).
  - `OSN_CORS_ORIGIN = "https://app.cireweddings.com"` — only the organiser portal
    calls osn-api; an empty list throws at boot.
  - `OSN_EMAIL_FROM = "noreply@cireweddings.com"`.
  - A custom-domain route `[[env.production.routes]]` (`pattern =
    "id.cireweddings.com"`, `custom_domain = true`) serving the Worker on
    `id.cireweddings.com` — auto-provisions DNS + cert since the zone is in-account.

  Config-only; no app logic changed. dev/staging keep their current config. Validated
  with `wrangler deploy --env production --dry-run`.

- 7c7fab4: Refactor osn/api into a pure `createApp` factory + a Bun dev entry, with no
  behaviour change (Phase 1 of the Cloudflare Workers migration).

  - `src/app.ts` exports `createApp(deps)` — the Elysia route composition,
    verbatim — taking an explicit `AppDeps` struct (auth config, cookie config,
    CORS origins, origin guard, rate limiters, stores, layers, shared
    `appRuntime`). It never reads `process.env`.
  - `src/local.ts` owns all env-driven Bun wiring: `buildAppDeps()` loads the JWT
    key pair, validates the session-IP pepper, initialises Redis-backed stores +
    rate limiters, selects the email transport, and builds the Effect layer graph
    ONCE into a shared `ManagedRuntime`; `startBunServer()` keeps the
    `app.listen`, ephemeral-key warning, outbound ARC key rotation, and the
    account-erasure sweeper.
  - `src/index.ts` stays the Bun composition entry tests import: it calls
    `buildAppDeps()` + `createApp()`, still exports `app`, and still conditionally
    listens off `NODE_ENV`.

  Redis/ioredis, observability, and the Workers `fetch` entry are untouched —
  they belong to later phases.

- f2c1351: Allow osn-api to boot in non-local environments WITHOUT Cloudflare email as an explicit opt-in.

  By default osn-api still fails closed at startup when `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_EMAIL_API_TOKEN` are absent in a non-local env. Setting the new non-secret boolean `OSN_EMAIL_OPTIONAL=true` now lets it boot with a no-op email transport (`makeNoopEmailLive` in `@shared/email`) that discards transactional mail and emits a loud, redacted startup warning instead of throwing. Cloudflare creds always win when present. Transport selection is centralised in `osn/api/src/lib/email-layer.ts` (shared by the Bun and Workers entries).

- 4d44795: Fix: register osn's outbound ARC public key with Pulse/Zap on the Cloudflare
  Workers path before the account-erasure deletion fan-out.

  Pulse + Zap verify osn's inbound ARC tokens against a **pre-registered** public
  key (kid → registered key; no JWKS-by-kid pull). The Bun server registers that
  key at boot via `startOutboundKeyRotation` (`local.ts`), but the workerd
  `scheduled` handler — which runs the deletion fan-out and mints `account:erase`
  ARC tokens — never did. The first `/internal/account-deleted` POST would be
  401'd by the downstream and the GDPR Art. 17 erasure would stall (P6 finding).

  The `scheduled` handler now calls a new `registerOutboundKeysOnce` (reusing the
  existing `registerWithDownstream` logic) **before** the fan-out sweeps,
  registering once per isolate (a module latch suppresses re-POSTing on later cron
  ticks; the downstream upsert is idempotent regardless). A registration failure
  is logged via `Effect.logError` and swallowed so a transient downstream outage
  never aborts the cron — the latch only flips on full success, so the next tick
  retries. The misleading "lazily inits on first outbound use" comment in
  `src/index.ts` is corrected. No change to the Bun path.

- 8af4c92: Add a workerd-safe, logger-only observability layer to `@osn/api` so the
  eventual Cloudflare Workers entry never imports `@effect/opentelemetry/NodeSdk`
  (Node-only, won't run on workerd).

  - New `osn/api/src/observability.ts` mirrors `cire/api`'s: exports
    `osnLoggerLayer` (built via `makeLoggerLayer(loadConfig({ serviceName: "osn-api" }))`,
    importing only the effect-only `@shared/observability/config` + `/logger`
    subpaths) plus `runOsn` / `runOsnSync` helpers. It deliberately never calls
    `initObservability` / `makeTracingLayer`, which pull the Node OTel SDK. Typed
    `Layer.Layer<never>`, so it is interchangeable with the full layer in the app
    runtime / route signatures.
  - `createApp` (`app.ts`) gains an `includeObservabilityPlugin: boolean` deps
    flag. The Elysia `observabilityPlugin` calls `process.hrtime.bigint()` on the
    per-request hot path (start timestamp + duration), which is not available on
    workerd without `nodejs_compat`; the flag lets the Workers path omit it while
    keeping `healthRoutes` + the redacting logger. The Bun path passes `true` —
    no behaviour change.

- 5055e1a: Harden client-IP resolution for rate limiting (S-M34).

  `getClientIp` now accepts an optional `ClientIpOptions { trustedProxyCount?, trustCloudflare?, socketIp? }` and resolves the keying IP under an explicit trust policy that **fails closed**:

  - `trustCloudflare` → trust `cf-connecting-ip` only (never falls back to `x-forwarded-for`); missing/invalid → unresolved.
  - `trustedProxyCount > 0` → take the entry N-from-the-right of `x-forwarded-for` (spoofing-resistant); missing/short/malformed → unresolved.
  - otherwise (direct/dev) → trust the transport socket peer (`socketIp`) only; absent/invalid → unresolved.

  New exports: `UNRESOLVED_IP`, `isUnresolvedIp(ip)`, `isValidIp(value)`, and the `ClientIpOptions` type. The legacy no-options call form (`getClientIp(headers)`) is preserved and marked `@deprecated` — it keeps the old left-most-XFF / `"unknown"` behaviour so consumers can migrate incrementally; the hardened behaviour is opt-in via the options argument.

  `@osn/api` adopts the hardened path at its auth + profile rate-limit call sites: the composition root reads `TRUSTED_PROXY_COUNT` (validated integer, default 0 = direct/socket-peer mode), wires Bun's `server.requestIP` as `socketIp`, and emits a startup warning when a non-local deploy leaves it unset. Requests whose IP is unresolved are denied (429) rather than sharing a single bucket. Session-IP persistence uses the same resolved IP.

- 5055e1a: Harden shared crypto / auth-client issuer handling (W7).

  - `@shared/crypto` `verifyArcToken` gains an optional `expectedIssuer` argument
    (X1). When set, jose enforces the signed `iss`, cryptographically binding the
    token issuer to the `kid`→issuer DB mapping. The OSN ARC middleware now passes
    the peeked issuer so a token whose `iss` differs from its `kid`'s registered
    service is rejected at verification time. Pulse's in-memory ARC receiver
    passes the registered issuer too (its explicit post-verify `iss` check is kept
    as defence-in-depth). Backward compatible — omitting the argument leaves `iss`
    unenforced.
  - ARC token cache key now includes the requested `ttl` and a canonicalised
    scope (X3), so a token requested with a shorter TTL never reuses a
    longer-lived cached entry and formatting-only scope differences collapse onto
    one entry. Scope is not sorted (differing scope order stays distinct, matching
    the signed claim).
  - The ARC public-key cache TTL is now overridable via
    `ARC_PUBLIC_KEY_CACHE_TTL_SECONDS` (default 300), bounding the cross-process
    key-revocation window (X4).
  - `@shared/osn-auth-client` `extractClaims` / `osnAuth` adapters gain an optional
    `issuer` option and apply a 30s `clockTolerance` (X2). Issuer is optional and
    unset by default for rollout safety — when unset, `iss` is not enforced so
    pre-issuer-stamping access tokens still verify. An issuer mismatch is terminal
    (no JWKS refetch).
  - `@shared/redis` in-memory client `eval` now asserts it is only ever handed the
    rate-limit Lua script (X5), so a future, semantically-different script cannot
    silently inherit fixed-window rate-limit behaviour.

- Updated dependencies [5055e1a]
- Updated dependencies [dd2dad3]
- Updated dependencies [f2c1351]
- Updated dependencies [dbed689]
- Updated dependencies [5aa1594]
- Updated dependencies [aed9d98]
- Updated dependencies [130e6c5]
- Updated dependencies [5055e1a]
- Updated dependencies [5055e1a]
- Updated dependencies [d81383d]
  - @shared/redis@0.4.0
  - @shared/observability@0.11.0
  - @osn/db@0.17.0
  - @shared/email@0.2.7
  - @shared/rate-limit@0.3.0
  - @shared/db-utils@0.3.1
  - @shared/crypto@0.8.0
  - @shared/turnstile@0.2.0

## 3.6.0

### Minor Changes

- f466a65: Migrate Pulse and the OSN core DB layer onto the four-environment database story
  (local bun:sqlite / dev·staging·prod D1). D1 has no interactive transaction, so
  every `db.transaction(async tx => …)` is rewritten to the shared `commitBatch`
  helper — an atomic `db.batch([...])` on D1, sequential awaited writes on
  bun:sqlite — preserving all-or-nothing semantics on the deployed driver.

  `@pulse/api`: 5 account-erasure transactions → `commitBatch`; `createApp`
  factory (`aot: false`) + `local.ts` (Bun.serve) + Workers `index.ts` (D1) +
  `wrangler.toml` (dev/staging/production) + a Miniflare integration test.

  `@osn/api`: all 17 transactions across auth / profile / graph / organisation /
  account-erasure → `commitBatch`, preserving the S-H1/S-M2 atomicity invariants
  (UNIQUE-constraint guards for handle/email races; a count-guarded conditional
  DELETE for the last-passkey invariant). Adds a Miniflare integration test and a
  `wrangler.toml` for D1 migration tooling. NOTE: full Workers _hosting_ of
  osn-api remains gated on replacing ioredis with a Workers-compatible Redis —
  its DB layer is D1-ready but it still runs only as the Bun.serve `local` host.

  `@pulse/db` / `@osn/db`: broadened service `Db` type + `makeDbD1Live`,
  schema-reflection `./testing` export, and wrangler-based `db:migrate:*` scripts.

### Patch Changes

- Updated dependencies [f466a65]
- Updated dependencies [f466a65]
  - @shared/db-utils@0.3.0
  - @osn/db@0.16.0
  - @shared/crypto@0.7.1

## 3.5.2

### Patch Changes

- 87b2f75: Build the application layer graph once into a shared `ManagedRuntime` instead
  of re-providing `DbLive` + the observability layer inside every request's
  `Effect.runPromise`. The old per-request pattern restarted and tore down the
  whole OpenTelemetry NodeSdk (and opened a fresh SQLite connection) on each
  call; the teardown's exporter flush stalled interactive endpoints by ~3s
  locally — most visibly the debounced username-availability check
  (`GET /handle/:handle`). All nine route factories now run handlers against the
  single process-wide runtime (tests wrap their layer in a one-time runtime),
  eliminating the per-request rebuild.

  Also lightens the handle-availability check itself: it now runs a single-column
  `users.handle` existence probe instead of `findProfileByHandle`, which joined
  `accounts` to hydrate an email the check discarded.

## 3.5.1

### Patch Changes

- af2cf69: Bring cire under the OSN oxlint + oxfmt conventions cleanly — cire was the
  source of 34 of the repo's 40 oxlint warnings; it is now warning-free under
  the shared `oxlintrc.json`.

  Lint fixes (behaviour-preserving):

  - `unicorn/no-array-sort` — replaced mutating `Array#sort()` with
    non-mutating `Array#toSorted()` in test assertions across `cire/api`
    (`claim`, `rsvp`, `spreadsheet` service + route tests).
  - `unicorn/prefer-add-event-listener` — `FileReader`/`script` `on*`
    assignments converted to `addEventListener(...)` in
    `cire/organiser` `ImportPanel`, `cire/web` `PinterestBoard`, and the
    `cire/web` calendar test.
  - `unicorn/consistent-function-scoping` — hoisted scope-independent
    helpers (`pad` in `cire/web/calendar`, `tooManyRows` / `cellTooLarge`
    in `cire/api/spreadsheet`) to module scope.
  - `no-console` — annotated the `cire/api` local-dev server banner
    (`local.ts`, a Bun shim, not the deployed Worker) with the repo's
    standard `eslint-disable-next-line no-console -- …` justification.

  Tooling parity:

  - The root `fmt` / `fmt:check` scripts now include `cire` (the `lint`
    script already covered it via `.`), so CI's format check enforces cire
    too. The two cire `astro.config.mjs` files were import-sorted to match.

  Also cleared the remaining 6 repo-wide oxlint warnings so the whole tree
  is warning-free under the shared config:

  - `@pulse/api` events feed — `Array#sort()` → `Array#toSorted()`.
  - `@pulse/app` Explore — hoisted `isDark` to module scope
    (`consistent-function-scoping`) and prefixed an unused mock param.
  - `@osn/api` outbound-arc + `@shared/osn-auth-client` jwks-cache test —
    justified `no-await-in-loop` disables where the sequential `await` is
    intentional (short-circuit on a configured stack / LRU access order
    under test), plus a hoisted test url helper.

- 04e0bf2: Audit + align cross-workspace dependency ranges and adopt TypeScript 6.0.

  - Resolve declared-range drift: `solid-js` → `^1.9.13` and `vitest` → `^4.1.8`
    everywhere they were behind; `@osn/landing` switched from pinned
    `astro@6.1.10` / `@astrojs/solid-js@6.0.1` to the caret ranges (`^6.4.2` /
    `^6.0.1`) used by the cire Astro apps.
  - Bump `typescript` `^5.9.3` → `^6.0.3` across the repo. The shared tsconfig was
    already TS 6.0-clean (`strict: true`, `target` ≥ ES2015, ESNext modules, no
    removed flags), so no `ignoreDeprecations` shim was needed. Three call sites
    surfaced by the stricter compiler were fixed:
    - `@osn/social`: added the missing `src/vite-env.d.ts`
      (`/// <reference types="vite/client" />`) so side-effect CSS imports type
      again (TS2882).
    - `@pulse/api`: dropped the now-deprecated `baseUrl` from `tsconfig.json`
      (the `#db` / `#routes` `paths` are already tsconfig-relative; TS5101).
    - `@pulse/api`: annotated `createClient`'s return type as
      `Treaty.Create<App>` to satisfy the tightened declaration-portability check
      (TS2883).

- 1bb4270: Dev auth ergonomics for the multi-frontend monorepo:

  - `OSN_ORIGIN` now accepts a comma-separated list of accepted WebAuthn origins
    (parsed in `index.ts`; `AuthConfig.origin` widened to `string | string[]` and
    passed straight to `@simplewebauthn`'s `expectedOrigin`). Lets pulse (1420),
    social (1422), cire organiser (4322) and the SDK example (5173) all run passkey
    ceremonies against one OSN API. Backward compatible — a single origin still
    works.
  - Local-only OTP visibility: registration / step-up / email-change now emit a
    debug log of the OTP code, gated strictly on a local environment (`OSN_ENV`
    unset or `"local"`). Never logs in staging/production. Makes email-OTP dev
    flows testable without a real inbox (the `LogEmailLive` transport records the
    body but deliberately never logs the code).

- Updated dependencies [d04dc20]
- Updated dependencies [77f91a4]
- Updated dependencies [04e0bf2]
- Updated dependencies [940561f]
  - @shared/crypto@0.7.0
  - @shared/observability@0.10.1
  - @osn/db@0.15.1
  - @shared/email@0.2.6
  - @shared/rate-limit@0.2.2
  - @shared/redis@0.3.1

## 3.5.0

### Minor Changes

- c3cca40: Account deletion compliance (C-H2 / GDPR Art. 17).

  Two flows:

  - **Flow A — full OSN account delete.** New `DELETE /account` on osn-api with step-up gate, 7-day soft-delete grace + manual fast-track, ARC fan-out to currently-enrolled apps, hard-delete sweeper.
  - **Flow B — leave Pulse.** New `DELETE /account` on pulse-api with step-up verification round-trip to osn-api. Hosted events flip into a 14-day public cancellation window before hard-delete (audience commitment, independent of the 7-day account grace).

  Schema additions:

  - `osn/db`: `accounts.deleted_at`, `accounts.processing_restricted_at`, new `app_enrollments` (modular-platform opt-in tracking) and `deletion_jobs` (in-flight tombstones with per-bridge `*_done_at`).
  - `pulse/db`: `events.cancelled_at` / `hard_delete_at` / `cancellation_reason`, new `pulse_deletion_jobs`.

  Other surfaces:

  - New step-up token `purpose` claim (`account_delete`, `pulse_app_delete`) — confused-deputy guard for cross-service flows.
  - New osn-api internal endpoints: `/internal/step-up/verify`, `/internal/app-enrollment/{join,leave}`. ARC scopes `step-up:verify`, `app-enrollment:write`, `account:erase` added to the register-service allowlist.
  - Pulse becomes an ARC verifier (in-memory key registry + `/internal/register-service`) and an ARC issuer for the leave-app callback.
  - New observability: `osn.account.deletion.{requested,completed,duration,fanout,fanout_pending_age}`, `osn.account.app_enrollment.{joined,left}`, `pulse.account.deletion.*`, `pulse.events.host_cancelled[.hard_delete]`.
  - New `osn/client` SDK methods: `deleteAccount`, `cancelAccountDeletion`, `getAccountDeletionStatus`.

### Patch Changes

- Updated dependencies [c3cca40]
  - @osn/db@0.15.0
  - @shared/observability@0.10.0
  - @shared/crypto@0.6.12
  - @shared/email@0.2.5

## 3.4.1

### Patch Changes

- 2420fc8: Add http://localhost:4322 (@cire/organiser) to the local-dev CORS
  fallback so the organiser portal's OSN passkey sign-in works
  out-of-the-box.
- Updated dependencies [9f6874b]
  - @shared/observability@0.9.2
  - @shared/crypto@0.6.11
  - @shared/email@0.2.4

## 3.4.0

### Minor Changes

- dd742dd: Pulse first-run onboarding: six-step `/welcome` flow with themed coral illustrations (welcome rings, editorial map, interest constellation, location pin drop, notifications ember, finish date stamp). Captures interests, location/notifications permissions, and reminder opt-in. Account-keyed server-side via a new `pulse_account_onboarding` table + `pulse_profile_accounts` mapping cache + new `GET /graph/internal/profile-account` ARC endpoint on `osn/api` — preserves the multi-account privacy invariant (accountId never on the wire). Server-side first-run gate redirects new users to `/welcome` and is idempotent on the completion POST. See `wiki/systems/pulse-onboarding.md`.

## 3.3.2

### Patch Changes

- 073238d: Migrate close friends from OSN core to Pulse.

  Close friends is now a Pulse-scoped feature, not an OSN core feature. Each OSN
  app can implement its own close-friends-style list against the OSN connection
  graph; OSN core retains only `connections` and `blocks`.

  What it does in Pulse:

  - **Feed boost.** Events organised by a close friend surface higher in
    `listEvents` (stable partition: chronological order preserved within each
    bucket; not applied for anonymous viewers).
  - **Hosting affordance.** The existing RSVP avatar ring — driven by an
    attendee having marked the viewer as a close friend — is preserved end-to-end,
    now backed by the local `pulse_close_friends` table.
  - **Management UI.** New `/close-friends` page in `@pulse/app` (linked from the
    header avatar dropdown).

  Surface changes:

  - New: `pulse_close_friends` table in `@pulse/db`; Effect service + four CRUD
    routes (`GET/POST/DELETE /close-friends/...`) in `@pulse/api`; metrics
    `pulse.close_friends.{added,removed,listed,list.size,batch.size}`.
  - Removed: OSN-core `close_friends` table, services, routes (user-facing
    `/graph/close-friends/*` and internal `/graph/internal/close-friends*`),
    graph close-friend SDK methods on `@osn/client`, the close-friends tab in
    `@osn/social` ConnectionsPage, the `withGraphCloseFriendOp` metric helper,
    and the `GraphCloseFriendAction` observability attribute.
  - Connection projection now includes `id` so cross-DB references (Pulse adding
    by profile id) work without duplicating handle→id resolution.

  Pre-launch: the OSN `close_friends` table is dropped outright; seed data
  updated. No migration path or backwards-compatibility shims.

- Updated dependencies [073238d]
  - @osn/db@0.14.2
  - @shared/observability@0.9.1
  - @shared/crypto@0.6.10
  - @shared/email@0.2.3

## 3.3.1

### Patch Changes

- Updated dependencies [9de67a2]
  - @shared/observability@0.9.0
  - @shared/crypto@0.6.9
  - @shared/email@0.2.2

## 3.3.0

### Minor Changes

- ac7312b: Add cross-device login: QR-code mediated session transfer allowing authentication on a new device by scanning a QR code from an already-authenticated device.

### Patch Changes

- Updated dependencies [ac7312b]
  - @shared/observability@0.8.1
  - @shared/email@0.2.1
  - @shared/crypto@0.6.8

## 3.2.0

### Minor Changes

- d431e9d: Switch email transport from Worker-proxy to Cloudflare Email Service REST API.

  `@shared/email` `CloudflareEmailLive` now POSTs directly to `https://api.cloudflare.com/client/v4/accounts/{id}/email-service/send` with a bearer token. Removes the ARC-token-signing intermediary and the `@shared/crypto` dependency. Error reason `worker_unreachable` renamed to `api_unreachable`.

  `@osn/email-worker` is deleted — the Cloudflare Worker middleman is no longer needed since the REST API is available from any runtime, not just Workers.

  `@osn/api` replaces `OSN_EMAIL_WORKER_URL` with `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_EMAIL_API_TOKEN` env vars.

### Patch Changes

- Updated dependencies [d431e9d]
  - @shared/email@0.2.0

## 3.1.1

### Patch Changes

- 92e9486: Fix CORS blocking handle checks and passkey flows from Tauri apps in local dev. `OSN_CORS_ORIGIN` now falls back to the actual monorepo frontend ports (`http://localhost:1420` for `@pulse/app`, `http://localhost:1422` for `@osn/social`) instead of the WebAuthn example-app origin (`5173`). Non-local envs still require `OSN_CORS_ORIGIN` to be set explicitly.

## 3.1.0

### Minor Changes

- 31957b4: In-range minor bumps:

  - `effect` 3.19.19 → 3.21.2 (11 workspaces)
  - `elysia` 1.2.0 → 1.4.28 + `@elysiajs/eden` 1.2.0 → 1.4.9
  - `@simplewebauthn/server` 13.1.1 → 13.3.0
  - `ioredis` 5.6.0 → 5.10.1
  - `happy-dom` 20.8.4 → 20.9.0
  - `better-sqlite3` 12.5.0 → 12.9.0 (SQLite 3.51.1 → 3.53.0)
  - OpenTelemetry stable cluster 2.0.0 → 2.7.0 (`resources`, `sdk-metrics`, `sdk-trace-base`, `sdk-trace-node`) — note: `OTEL_RESOURCE_ATTRIBUTES` parsing tightened in 2.6.0 (the entire env var is dropped on any invalid entry; whitespace must be percent-encoded). Audit deployment configs.
  - `@opentelemetry/semantic-conventions` 1.34.0 → 1.40.0
  - Root tooling: `turbo` 2.9.6, `oxlint` 1.61.0, `lefthook` 2.1.6, `@changesets/cli` 2.31.0

### Patch Changes

- 31957b4: Fix oxlint warnings: hoist helpers that don't capture parent scope, replace `Array#sort()` with `Array#toSorted()` in tests, parallelise independent session evictions, route pulse-api boot error through the observability layer, and de-shadow `token` in `OrgDetailPage`.
- 31957b4: Bump `drizzle-orm` 0.45.0 → 0.45.2 (SQL injection fix in `sql.identifier()` / `sql.as()` escaping) and `astro` 6.1.5 → 6.1.9 (unsafe HTML insertion + prototype-key safeguards in error handling).
- 31957b4: In-range patch bumps: `drizzle-kit` 0.31.10, `vitest` + `@vitest/coverage-istanbul` 4.1.5, `@elysiajs/cors` 1.4.1, `@opentelemetry/api` 1.9.1, `solid-js` 1.9.12, `@solidjs/router` 0.16.1, `@tailwindcss/vite` + `tailwindcss` 4.2.4, `vite` 8.0.9, `vite-plugin-solid` 2.11.12, `@types/leaflet` 1.9.21. Adds `vite-plugin-solid` to `@osn/client` (the vitest 4.1.5 + vite 8.0.9 combo enforces stricter import-analysis on transitively imported `.tsx` files).
- Updated dependencies [31957b4]
- Updated dependencies [31957b4]
- Updated dependencies [31957b4]
  - @osn/db@0.14.1
  - @shared/crypto@0.6.7
  - @shared/observability@0.8.0
  - @shared/rate-limit@0.2.1
  - @shared/redis@0.3.0

## 3.0.0

### Major Changes

- 6387b98: Passkey-primary login (M-PK). WebAuthn (passkey or security key) is the only primary login factor. OTP and magic-link primary login, and the `enrollmentToken` JWT machinery, have been removed. Registration is WebAuthn-gated and first-credential enrollment is mandatory; `deletePasskey` refuses unconditionally if it would leave zero credentials. The "Lost your passkey?" path (recovery codes) is the single escape hatch.

  Hardenings from the security review: **S-H1** step-up gate on `/passkey/register/*` when the account already has ≥1 passkey + `security_events{passkey_register}` audit row + best-effort email notification + server-derived session token (no user-supplied body field). **S-H2** options/verifier `userVerification` alignment (`required` on both sides; rejects UP-only U2F). **S-M1** `/login/passkey/begin` returns a uniform synthetic response for unknown identifiers, closing the enumeration oracle. **S-M2** access tokens carry `aud: "osn-access"` and `verifyAccessToken` asserts it.

  **Breaking — @osn/api**

  - Removed routes: `POST /login/otp/begin`, `POST /login/otp/complete`, `POST /login/magic/begin`, `POST /login/magic/verify`.
  - Removed service methods: `beginOtp`, `completeOtpDirect`, `beginMagic`, `verifyMagicDirect`, `issueEnrollmentToken`, `verifyEnrollmentToken`.
  - `/passkey/register/{begin,complete}` now authenticates via the normal access token; enrollment tokens are gone.
  - `/passkey/register/begin` accepts an optional `step_up_token` body field or `X-Step-Up-Token` header; **required** when the account already has ≥1 passkey (S-H1).
  - `/passkey/register/complete` body no longer accepts `session_token`; the server derives it from the HttpOnly cookie (S-H1).
  - `/register/complete` response drops `enrollment_token`.
  - `/login/passkey/begin` now returns `200 { options }` in all cases (including unknown identifier) — previously 400 on unknown (S-M1).
  - Access tokens carry `aud: "osn-access"` (S-M2).
  - `AuthConfig` drops `magicLinkBaseUrl` / `magicTtl`; adds `passkeyRegisterAllowedAmr` (default `["webauthn", "otp"]`). `AuthRateLimiters` drops `otpBegin`, `otpComplete`, `magicBegin`.
  - `SecurityEventKind` union adds `"passkey_register"`.
  - `deletePasskey` refuses to drop below 1 passkey regardless of recovery-code state.
  - WebAuthn registration options use `residentKey: "preferred"` + `userVerification: "required"`; both login paths use `userVerification: "required"` to match the verifier (S-H2).

  **Breaking — @osn/client**

  - `LoginClient` now only exposes `passkeyBegin` / `passkeyComplete`. `otpBegin`, `otpComplete`, `magicBegin`, `magicVerify` removed.
  - `CompleteRegistrationResult` no longer contains `enrollmentToken`.
  - `RegistrationClient.passkeyRegisterBegin` / `passkeyRegisterComplete` take `accessToken` instead of `enrollmentToken`.
  - `RegistrationClient.passkeyRegisterBegin` additionally accepts an optional `stepUpToken` — required when adding a passkey to an account that already has one (S-H1). The bootstrap first-passkey flow from `completeRegistration` still works without it.

  **Breaking — @osn/ui**

  - `<SignIn>` now requires a `recoveryClient: RecoveryClient` prop. The component is WebAuthn-only; it renders an informational screen when WebAuthn is unsupported, and exposes a "Lost your passkey?" link into `<RecoveryLoginForm>`.
  - `<Register>` is WebAuthn-gated. No flow path exists without WebAuthn support, and the "Skip for now" button is gone.
  - `<MagicLinkHandler>` deleted.

  **@shared/observability (minor)**

  - `AuthMethod` narrowed to `"passkey" | "recovery_code" | "refresh"`.
  - `AuthRateLimitedEndpoint` dropped `otp_begin`, `otp_complete`, `magic_begin`.

  **@pulse/app / @osn/social (patch)**

  - Pass a `recoveryClient` into `<SignIn>`; `<MagicLinkHandler>` removed from the root layout.

### Patch Changes

- Updated dependencies [6387b98]
  - @shared/observability@0.7.0
  - @shared/crypto@0.6.6

## 2.1.0

### Minor Changes

- b1d5980: M-PK: passkey-primary prerequisites — passkey management surface + discoverable-credential login.

  **Features**

  - `GET /passkeys`, `PATCH /passkeys/:id`, `DELETE /passkeys/:id` (step-up gated) — list, rename, remove credentials from Settings.
  - Discoverable-credential / conditional-UI passkey login. `POST /login/passkey/begin` accepts an empty body and returns `{ options, challengeId }`; clients round-trip the challenge ID to `/login/passkey/complete`.
  - `last_used_at` tracking on every assertion + step-up ceremony (60s coalesce).
  - WebAuthn enrolment tightened to `residentKey: "required"` + `userVerification: "required"`.
  - Hard cap of 10 passkeys per account (P-I10), enforced at both `begin` and `complete`.
  - New `SecurityEventKind` `passkey_delete` — audit row + out-of-band notification, same pattern as recovery-code generate/consume.
  - Last-passkey lockout guard: `DELETE /passkeys/:id` refuses the final credential unless recovery codes exist.
  - New `@osn/client` surface `createPasskeysClient`; `@osn/ui/auth/PasskeysView` settings panel.
  - `SignIn` opportunistically invokes `navigator.credentials.get({ mediation: "conditional" })` on mount when supported.

  **Breaking**

  - Removed the legacy unverified `POST /register` HTTP endpoint — use `/register/begin` + `/register/complete`.
  - `LoginClient.passkeyComplete` now takes `{ identifier | challengeId, assertion }` instead of positional args.
  - `AuthMethod` attribute union dropped `"password"` (OSN is passwordless).

  **DB**

  - Migration `0007_passkey_management.sql` adds `label`, `last_used_at`, `aaguid`, `backup_eligible`, `backup_state`, `updated_at` columns to `passkeys` (all nullable).

  **Observability**

  - New span names `auth.passkey.{list,rename,delete}`.
  - New counter `osn.auth.passkey.operations{action, result}`.
  - New histogram `osn.auth.passkey.duration{action, result}`.
  - New counter `osn.auth.passkey.login_discoverable{result}`.
  - `SecurityInvalidationTrigger` extended with `passkey_delete`.
  - Log redaction deny-list adds `attestation`, `passkeyLabel`/`passkey_label`.

### Patch Changes

- Updated dependencies [b1d5980]
  - @osn/db@0.14.0
  - @shared/observability@0.6.1
  - @shared/crypto@0.6.5

## 2.0.0

### Major Changes

- c04163d: Remove legacy OAuth authorization-code / PKCE flow.

  The first-party `/login/*` endpoints (Session + PublicProfile returned inline)
  are now the only sign-in surface. The following are gone:

  - Server routes `GET /authorize`, `POST /token` `grant_type=authorization_code`,
    `POST /passkey/login/{begin,complete}`, `POST /otp/{begin,complete}`,
    `POST /magic/begin`, `GET /magic/verify`
  - Service methods `exchangeCode`, `issueCode`, `completePasskeyLogin`,
    `completeOtp`, `verifyMagic`, `validateRedirectUri`; `AuthConfig.allowedRedirectUris`
  - Client API `OsnAuthService.startLogin` / `handleCallback`, module `@osn/client/pkce`,
    errors `AuthorizationError`, `TokenExchangeError`, `StateMismatchError`;
    `OsnAuthConfig.clientId`
  - Solid context methods `login` / `handleCallback`
  - `<CallbackHandler />` components in `@pulse/app` and `@osn/social`
  - Helper files `osn/api/src/lib/html.ts`, `osn/api/src/lib/crypto.ts`
  - Rate-limiter slot `magicVerify` and `AuthRateLimitedEndpoint` variant `magic_verify`

  OIDC discovery now reports `grant_types_supported: ["refresh_token"]` only.
  Magic-link emails point at `/login/magic/verify` (consumed client-side by
  `MagicLinkHandler`).

### Patch Changes

- Updated dependencies [c04163d]
  - @shared/observability@0.6.0
  - @shared/crypto@0.6.4

## 1.8.0

### Minor Changes

- 811eda4: feat(auth): out-of-band security-event audit + notification for recovery-code regeneration (M-PK1b)

  - Adds a `security_events` table and inserts an audit row inside the same transaction that regenerates recovery codes. The row captures the UA label + peppered IP hash of the request that triggered it.
  - Sends a best-effort notification email ("Your OSN recovery codes were regenerated") on success. Email failure is logged and reported via metrics but never rolls back the primary action — the audit row is the signal.
  - Exposes `GET /account/security-events` and `POST /account/security-events/:id/ack` (Bearer-authenticated, rate-limited). The list surface only returns unacknowledged rows; ack is idempotent and scoped to the owning account.
  - Adds a `SecurityEventsBanner` component (`@osn/ui/auth`) plus `createSecurityEventsClient` (`@osn/client`) so the Settings surface can render "was this you?" prompts that keep rendering until dismissed — regardless of whether the confirmation email was delivered.
  - New OTel counters + histogram on `osn.auth.security_event.*` (recorded, notified, acknowledged, notify.duration), all with bounded string-literal attributes.
  - Redaction deny-list now covers `securityEventId` / `security_event_id`.

  Unblocks the Phase 5 passkey-primary migration: a stolen access token + inbox hijack can no longer silently burn the account's recovery codes.

### Patch Changes

- Updated dependencies [811eda4]
  - @osn/db@0.13.0
  - @shared/observability@0.5.2
  - @shared/crypto@0.6.3

## 1.7.1

### Patch Changes

- 58e3e12: Cluster-safe rotated-session store for C2 reuse detection (S-H1 session / P-W1 session). Extracted `RotatedSessionStore` interface with in-memory + Redis-backed impls in `osn/api/src/lib/rotated-session-store.ts`, wired from `osn/api/src/index.ts`. Shipping with `{action, result, backend}`-dimensioned counter + duration histogram (`osn.auth.session.rotated_store.*`) and `RotatedStoreAction`/`RotatedStoreResult`/`RotatedStoreBackend` attribute unions in `@shared/observability`. Fail-open on Redis error so an outage cannot manufacture false-positive family revocations.
- Updated dependencies [58e3e12]
  - @shared/observability@0.5.1
  - @shared/crypto@0.6.2

## 1.7.0

### Minor Changes

- dc8c384: Auth phase 5a: step-up (sudo) ceremonies, session introspection/revocation, and email change.

  **New features**

  - **Step-up (sudo) tokens** — short-lived (5 min) ES256 JWTs with `aud: "osn-step-up"` minted by a passkey or OTP ceremony, required by sensitive endpoints. Replay-guarded via `jti` tracking. Routes: `POST /step-up/{passkey,otp}/{begin,complete}`.
  - **Session introspection + revocation** — `GET /sessions`, `DELETE /sessions/:id`, `POST /sessions/revoke-all-other`. Each session now carries a coarse UA label (e.g. "Firefox on macOS"), an HMAC-peppered IP hash, and a `last_used_at` timestamp. Revocation handles are the first 16 hex chars of the session SHA-256.
  - **Email change** — `POST /account/email/{begin,complete}`, step-up-gated. Hard cap of 2 changes per trailing 7 days. Atomic with session invalidation so a partial failure can never leave a stale-email session alive. Audit rows persist in the new `email_changes` table.

  **Breaking changes**

  - `/recovery/generate` now requires a step-up token (`X-Step-Up-Token` header or `step_up_token` body param) with `webauthn` or `otp` amr. The old "1 per day" rate limit is replaced by a per-hour throttle; the step-up gate is the real defence.
  - `Session` no longer carries `refreshToken` — the refresh token is HttpOnly-cookie-only after C3. `AccountSession` drops `refreshToken` and adds `hasSession: boolean`. Any stored client session state will fail schema validation and be silently cleared (users will re-login).
  - `POST /logout` no longer accepts `refresh_token` in the body — cookie-only.

  **Observability**

  - New metrics: `osn.auth.step_up.{issued,verified}`, `osn.auth.session.operations`, `osn.auth.account.email_change.{attempts,duration}`.
  - New `SecurityInvalidationTrigger` enum members: `session_revoke`, `session_revoke_all`.
  - New redaction deny-list entries: `stepUpToken`, `ipHash`, `uaLabel` (both spellings).

  Migration `0005_sessions_metadata_and_email_change.sql` adds `sessions.ua_label`, `sessions.ip_hash`, `sessions.last_used_at`, and the new `email_changes` table.

### Patch Changes

- Updated dependencies [dc8c384]
  - @osn/db@0.12.0
  - @shared/observability@0.5.0
  - @shared/crypto@0.6.1

## 1.6.0

### Minor Changes

- 9459f5e: feat(auth): recovery codes (Copenhagen Book M2) + short-lived access tokens

  **Recovery codes (M2)**

  - 10 × 64-bit single-use codes per generation (`xxxx-xxxx-xxxx-xxxx`), SHA-256 hashed at rest in the new `recovery_codes` table.
  - `POST /recovery/generate` (Bearer-auth, 3/hr/IP) returns the raw codes exactly once; regenerating atomically invalidates the prior set.
  - `POST /login/recovery/complete` (5/hr/IP) consumes a code, revokes every session on the account, and establishes a fresh session + cookie.
  - `@shared/crypto` exports `generateRecoveryCodes`, `hashRecoveryCode`, `verifyRecoveryCode`.
  - `@osn/client` exposes `createRecoveryClient`; `@osn/ui` ships `RecoveryCodesView` and `RecoveryLoginForm`.
  - Observability: `osn.auth.recovery.codes_generated`, `osn.auth.recovery.code_consumed{result}`, `osn.auth.recovery.duration`; spans `auth.recovery.{generate,consume}`; redaction deny-list additions for recovery fields.

  **Short-lived access tokens**

  - Default access-token TTL cut from 3600s to 300s (breaking for third-party consumers that cached past `expires_in`).
  - New `OsnAuthService.authFetch(input, init)` (also exposed via the SolidJS `useAuth()` context) silent-refreshes on 401 via the HttpOnly session cookie and retries once; surfaces `AuthExpiredError` when refresh fails.

  **Migration**

  - New Drizzle migration `osn/db/drizzle/0004_add_recovery_codes.sql`.
  - `AuthRateLimiters` gains `recoveryGenerate` and `recoveryComplete` (Redis bundle auto-populated).

  Mitigates prior backlog items: `S-M20` (refresh tokens in localStorage — now paired with a 5-min access-token ceiling) and unblocks M-PK (passkey-primary migration).

### Patch Changes

- Updated dependencies [9459f5e]
  - @osn/db@0.11.0
  - @shared/crypto@0.6.0
  - @shared/observability@0.4.0

## 1.5.0

### Minor Changes

- 2d5cce9: HttpOnly cookie sessions (C3), Origin guard (M1), hash magic/OTP tokens (H2/H3), extract shared auth derive (S-M2)

### Patch Changes

- Updated dependencies [2d5cce9]
  - @shared/observability@0.3.3
  - @shared/crypto@0.5.3

## 1.4.0

### Minor Changes

- 2a7eb82: feat(auth): refresh token rotation (C2), session invalidation on security events (H1), profile endpoints migrated to access token auth (S-H1)

  - **C2**: Refresh token rotation on every `/token` refresh grant. New `familyId` column on `sessions` table groups all tokens in a chain. Replaying a rotated-out token revokes the entire family.
  - **H1**: `invalidateOtherAccountSessions(accountId, keepSessionHash)` revokes all sessions except the caller's on passkey registration.
  - **S-H1**: `/profiles/list`, `/profiles/switch`, `/profiles/create`, `/profiles/delete`, `/profiles/:id/default` authenticate via `Authorization: Bearer <access_token>` instead of `refresh_token` in body.
  - Observability: 4 new session metrics, 3 new spans, `familyId` added to redaction deny-list.

### Patch Changes

- Updated dependencies [2a7eb82]
  - @osn/db@0.10.0
  - @shared/observability@0.3.2
  - @shared/crypto@0.5.2

## 1.3.0

### Minor Changes

- ac6a86c: feat(auth): server-side sessions with revocation (Copenhagen Book C1)

  Replace stateless JWT refresh tokens with opaque server-side session tokens.
  Session tokens use 160-bit entropy, stored as SHA-256 hashes in the new `sessions` table.
  Sliding-window expiry, single-session and account-wide revocation, `POST /logout` endpoint.
  Removes deprecated `User`/`NewUser` type aliases and legacy client session migration.

### Patch Changes

- Updated dependencies [ac6a86c]
  - @osn/db@0.9.0
  - @shared/crypto@0.5.1

## 1.2.0

### Minor Changes

- 0edef32: Switch OSN access token signing from HS256 to ES256 and expose a JWKS endpoint.

  - `@shared/crypto`: add `thumbprintKid(publicKey)` helper (RFC 7638 SHA-256 thumbprint)
  - `@shared/observability`: add `JwksCacheResult` metric attribute type
  - `@osn/api`: replace `AuthConfig.jwtSecret` with `jwtPrivateKey`, `jwtPublicKey`, `jwtKid`, `jwtPublicKeyJwk`; add `GET /.well-known/jwks.json`; update OIDC discovery with `jwks_uri`; ephemeral key pair in local dev when env vars are unset
  - `@pulse/api`: replace symmetric JWT verification with JWKS-backed ES256 verification; add in-process JWKS key cache with 5-minute TTL and rotation-aware refresh; remove `OSN_JWT_SECRET` dependency

### Patch Changes

- Updated dependencies [0edef32]
  - @shared/crypto@0.5.0
  - @shared/observability@0.3.1

## 1.1.1

### Patch Changes

- Updated dependencies [1f14c6a]
  - @shared/crypto@0.4.1

## 1.1.0

### Minor Changes

- 177eeea: Merge `@osn/core` into `@osn/api` and move `@osn/crypto` to `@shared/crypto`.

  - `@osn/api` now owns all auth, graph, org, profile, and recommendations routes and services directly — no longer delegates to `@osn/core`
  - `@shared/crypto` is the new home for ARC token crypto (was `@osn/crypto`); available to all workspace packages
  - ARC audience claim updated from `"osn-core"` to `"osn-api"` for consistency with the merged service identity
  - `@pulse/api` updated to import from `@shared/crypto` and target `aud: "osn-api"` on outbound ARC tokens

### Patch Changes

- Updated dependencies [177eeea]
  - @shared/crypto@0.4.0

## 1.0.3

### Patch Changes

- Updated dependencies [fe55da8]
  - @osn/db@0.8.0
  - @osn/core@0.18.0

## 1.0.2

### Patch Changes

- Updated dependencies [f594a46]
  - @osn/core@0.17.2

## 1.0.1

### Patch Changes

- Updated dependencies [1d9be5a]
  - @osn/core@0.17.1

## 1.0.0

### Major Changes

- 4197434: Rename package from `@osn/app` to `@osn/api` and move directory from `osn/app/` to `osn/api/`. The server binary is now `@osn/api` — a clearer name that signals this is an API server, not a frontend app.

## 0.3.12

### Patch Changes

- e2e010e: Add `@osn/social` app — identity and social graph management UI. Add
  `recommendations` service and route to `@osn/core`. Add `graph` and
  `organisations` client modules with Solid `GraphProvider` and `OrgProvider`.
  Fix dropdown menu not opening by wrapping `DropdownMenuLabel` in
  `DropdownMenuGroup` (required by Kobalte).
- Updated dependencies [e2e010e]
  - @osn/core@0.17.0

## 0.3.11

### Patch Changes

- Updated dependencies [d691034]
  - @osn/core@0.16.4

## 0.3.10

### Patch Changes

- 09a2a60: Add four-tier environment model (local/dev/staging/production). Local env gets debug log level and OTP codes printed to terminal; all other environments default to info. Disable SO_REUSEPORT on all servers so stale processes cause EADDRINUSE errors instead of silently intercepting requests. Add email validation message to registration form. Remove Vite devtools plugin.
- Updated dependencies [09a2a60]
  - @shared/observability@0.3.0
  - @osn/core@0.16.3

## 0.3.9

### Patch Changes

- Updated dependencies [42589e2]
  - @shared/observability@0.2.10
  - @osn/core@0.16.2

## 0.3.8

### Patch Changes

- Updated dependencies [a723923]
  - @osn/core@0.16.1
  - @osn/db@0.7.2
  - @shared/observability@0.2.9

## 0.3.7

### Patch Changes

- Updated dependencies [8137051]
  - @osn/core@0.16.0
  - @shared/observability@0.2.8

## 0.3.6

### Patch Changes

- Updated dependencies [33e6513]
  - @osn/core@0.15.0
  - @shared/observability@0.2.7

## 0.3.5

### Patch Changes

- Updated dependencies [5520d90]
  - @osn/db@0.7.1
  - @osn/core@0.14.1

## 0.3.4

### Patch Changes

- Updated dependencies [f5c1780]
  - @osn/db@0.7.0
  - @osn/core@0.14.0
  - @shared/observability@0.2.6

## 0.3.3

### Patch Changes

- e2ef57b: Add organisation support with membership and role management
- Updated dependencies [e2ef57b]
  - @osn/db@0.6.0
  - @osn/core@0.13.0
  - @shared/observability@0.2.5

## 0.3.2

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).
- Updated dependencies [8732b5a]
  - @osn/core@0.12.1
  - @osn/db@0.5.3
  - @shared/observability@0.2.4
  - @shared/redis@0.2.2

## 0.3.1

### Patch Changes

- b48d68e: Add ARC token verification middleware and internal graph routes for S2S authentication on `/graph/internal/*` endpoints.
- Updated dependencies [b48d68e]
  - @osn/core@0.12.0

## 0.3.0

### Minor Changes

- 19c39ba: feat(redis): wire up Redis-backed rate limiters (Phase 3)

  - Add `createRedisAuthRateLimiters()` and `createRedisGraphRateLimiter()` factories
    in `@osn/core` that build Redis-backed rate limiters from a `RedisClient`
  - Add `createClientFromUrl()` to `@shared/redis` so consumers don't need ioredis
    as a direct dependency
  - Wire env-driven backend selection in `@osn/app`: `REDIS_URL` set → Redis with
    startup health check; unset → in-memory fallback; graceful degradation on
    connection failure
  - All 12 rate limiters (11 auth + 1 graph) now use Redis when available
  - Resolves S-M2 (rate limiter resets on restart) for production deployments

### Patch Changes

- Updated dependencies [19c39ba]
  - @osn/core@0.11.0
  - @shared/redis@0.2.1

## 0.2.4

### Patch Changes

- Updated dependencies [77ce7ad]
  - @osn/core@0.10.0

## 0.2.3

### Patch Changes

- Updated dependencies [e8b4f93]
  - @osn/core@0.9.0
  - @osn/db@0.5.2
  - @shared/observability@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [f87d7d2]
  - @osn/core@0.8.0
  - @shared/observability@0.2.2

## 0.2.1

### Patch Changes

- 1cc3aa5: Migrate dev-mode `console.log` of registration OTP, login OTP, and magic-link
  URL in `osn/core/src/services/auth.ts` to `Effect.logDebug` (S-H21). The values
  stay interpolated into the message string so the redacting logger doesn't scrub
  them — the whole point of these dev branches is to expose the code/URL to the
  developer.

  `createAuthRoutes` and `createGraphRoutes` now accept an optional third
  `loggerLayer: Layer.Layer<never>` parameter (defaulting to `Layer.empty`) which
  is provided to the per-request Effect runtime alongside `dbLayer`. Without this
  wiring `Effect.logDebug` calls inside auth services would be silently dropped
  by Effect's default `Info` minimum log level, breaking local dev UX after the
  migration. `osn/app/src/index.ts` now threads its `observabilityLayer` through
  to both route factories (S-L1). The parameter is optional and backwards
  compatible for any downstream caller.

  Trim the redaction deny-list in `@shared/observability` to only the keys that
  correspond to real object properties in the codebase today: `authorization`,
  the OAuth token fields (`accessToken`/`refreshToken`/`idToken`/`enrollmentToken`

  - snake_case), the WebAuthn `assertion` body, ARC `privateKey`, and the user
    PII fields `email` / `handle` / `displayName`. Removes ~30 speculative entries
    (Signal/E2E keys, password fields, address/SSN/etc.) that were never reached.
    `enrollmentToken` is added because it is a real bearer credential returned by
    `/register/complete` and sent back as `Authorization: Bearer <token>` for
    passkey enrollment (S-M1). Adds a documented criteria block at the top of
    `redact.ts` explaining when to add or remove keys, a lock-step assertion in
    `redact.test.ts` pinning the exact set, a positive assertion for the enrollment
    token, and a behavioural regression anchor (T-S1) that proves previously-
    scrubbed keys now pass through unchanged. Dev-log branch coverage is locked
    with three new `it.effect` tests using a `Logger.replace` capture sink (T-U1).

- Updated dependencies [1cc3aa5]
  - @osn/core@0.7.0
  - @shared/observability@0.2.1

## 0.2.0

### Minor Changes

- cab97ca: Wire `@shared/observability` into OSN Core (auth + social graph) and the
  OSN auth server (`@osn/app`).

  **`@osn/core`**:

  - New `src/metrics.ts` defines typed OSN Core counters and histograms:
    - `osn.auth.register.attempts{step,result}` + `.duration{step}`
    - `osn.auth.login.attempts{method,result}` + `.duration{method}`
    - `osn.auth.token.refresh{result}`
    - `osn.auth.handle.check{result}` (`available` / `taken` / `invalid`)
    - `osn.auth.otp.sent{purpose}` (`registration` / `login`)
    - `osn.auth.magic_link.sent{result}`
    - `osn.graph.connection.operations{action,result}`
    - `osn.graph.block.operations{action,result}`
  - Curried pipe-friendly helpers (`withAuthRegister("begin")`,
    `withAuthLogin("passkey")`, `withGraphConnectionOp("request")`, …)
    attach a span AND record the outcome in a single `.pipe()` call.
    Duration histograms use the standard latency buckets from
    `@shared/observability`.
  - `classifyError()` maps any caught Effect error into the bounded
    `Result` union so metric cardinality stays compile-time enforced.
  - Auth service: `beginRegistration`, `completeRegistration`, `checkHandle`,
    `refreshTokens`, `beginPasskeyLogin`, `completePasskeyLogin`,
    `completePasskeyLoginDirect`, `beginOtp`, `completeOtp`,
    `completeOtpDirect`, `beginMagic`, `verifyMagic`, `verifyMagicDirect`
    are now instrumented with spans + metrics. OTP-sent and magic-link-sent
    counters fire on the happy path inside the relevant flows.
  - Graph service: `sendConnectionRequest`, `acceptConnection`,
    `rejectConnection`, `removeConnection`, `blockUser`, `unblockUser` are
    instrumented with spans + typed graph counters.

  **`@osn/app`**:

  - Entry point now calls `initObservability({ serviceName: "osn-app" })`
    and wires up `observabilityPlugin` + `healthRoutes` (replacing the
    inline `/health` handler). Updated the existing test to match the new
    shared health-route shape (`{ status: "ok", service: "osn-app" }`).
  - Structured boot log via `Effect.logInfo` instead of `console.log`.

  **Under the hood**:

  - `@shared/observability/src/tracing/layer.ts` now imports `NodeSdk`
    directly from the `@effect/opentelemetry/NodeSdk` subpath (not the
    root barrel) so that vitest doesn't eagerly try to resolve the
    optional `@opentelemetry/sdk-trace-web` peer dep the barrel's
    `WebSdk.js` module pulls in.

  **Out of scope for this PR** (deliberately): migration of stray
  `console.*` calls in auth flows (tracked as S-L8), WebSocket
  instrumentation, dashboards and alerts, actual Grafana Cloud endpoint
  provisioning.

### Patch Changes

- Updated dependencies [cab97ca]
- Updated dependencies [cab97ca]
  - @osn/core@0.6.0
  - @shared/observability@0.2.0

## 0.1.7

### Patch Changes

- 97f35e5: Restructure the monorepo by domain. Top-level directories are now `osn/`, `pulse/`, and `shared/`, with matching workspace prefixes (`@osn/*`, `@pulse/*`, `@shared/*`). Key renames:

  - `@osn/osn` (apps/osn) → `@osn/app` (osn/app)
  - `@osn/pulse` (apps/pulse) → `@pulse/app` (pulse/app)
  - `@osn/api` (packages/api) → `@pulse/api` (pulse/api) — this package has always been Pulse's events server, the `@osn/` prefix was misleading
  - `@utils/db` → `@shared/db-utils`
  - `@osn/typescript-config` → `@shared/typescript-config`

  `@osn/core` remains unchanged as the OSN identity library consumed by `@osn/app`. The prefix rule going forward: `@osn/*` = identity stack, `@pulse/*` = events stack, `@shared/*` = cross-cutting utilities.

- Updated dependencies [97f35e5]
- Updated dependencies [97f35e5]
  - @osn/core@0.5.0
  - @osn/db@0.5.1

## 0.1.6

### Patch Changes

- Updated dependencies [cf57969]
  - @osn/core@0.4.0

## 0.1.5

### Patch Changes

- 3a0196b: Update CLAUDE.md with complete ARC token usage guidance: when to use ARC vs. direct package import, calling/receiving service patterns with code examples, and service registration steps.
- Updated dependencies [3a0196b]
  - @osn/core@0.3.2

## 0.1.4

### Patch Changes

- Updated dependencies [45248b2]
- Updated dependencies [45248b2]
  - @osn/db@0.5.0
  - @osn/core@0.3.1

## 0.1.3

### Patch Changes

- Updated dependencies [623ad9f]
  - @osn/db@0.4.0
  - @osn/core@0.3.0

## 0.1.2

### Patch Changes

- Updated dependencies [9caa8c7]
  - @osn/db@0.3.0
  - @osn/core@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [05a9022]
  - @osn/db@0.2.3
  - @osn/core@0.1.1

## 0.1.0

### Minor Changes

- 75f801b: Implement OSN Core auth system.

  - `@osn/core`: new auth implementation — passkey (WebAuthn via @simplewebauthn/server), OTP, and magic-link sign-in flows; PKCE authorization endpoint; JWT-based token issuance and refresh; OIDC discovery; Elysia route factory; sign-in HTML page with three-tab UI; 25 service tests + route integration tests
  - `@osn/osn`: new Bun/Elysia auth server entrypoint at port 4000; imports `@osn/core` routes; dev JWT secret fallback
  - `@osn/db`: schema updated with `users` and `passkeys` tables; migration generated
  - `@osn/client`: `getSession()` now checks `expiresAt` and clears expired sessions; `handleCallback` exposed from `AuthProvider` context
  - `@osn/pulse`: `CallbackHandler` handles OAuth redirect on page load; fix events resource to load without waiting for auth; fix location autocomplete re-triggering search after selection
  - `@osn/api`: HTTP-level route tests for category filter and invalid startTime/endTime

### Patch Changes

- Updated dependencies [75f801b]
  - @osn/core@0.1.0
  - @osn/db@0.2.2
