# @shared/observability

## 0.30.11

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.30.10

### Patch Changes

- 2abc668: Logs and traces redact replyTo, reply_to, operatorEmail, subjectName and subject_name.

## 0.30.9

### Patch Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

## 0.30.8

### Patch Changes

- 9081f85: The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.

## 0.30.7

### Patch Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

## 0.30.6

### Patch Changes

- 341325e: Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.

## 0.30.5

### Patch Changes

- 2c307d0: An account's oldest profile is its main profile, for good. Musubi marks it "Main profile" in Settings and in the account menu, and lists it first. No one can change which profile is main, and no one can delete a single profile for now: the Delete button is gone, `POST /profiles/:profileId/default` is removed, and `POST /profiles/delete` answers 409 `profile_delete_unavailable`. `GET /profiles/list` names the main profile as `mainProfileId`, and `@osn/client` exposes it. When an operator's replay after a database restore deletes a profile again, the profile's app consents and authorization codes go with it, and Cire deletes the guest links it made. If the account's consent to Cire named that profile, Cire also signs out the account's other profiles. A new profile is always younger than every other on its account, and creates sent together never take an account past its profile cap. When a profile is deleted while an app signs in as it, `GET /authorize` answers as for the account's current consent, or for none, and `POST /authorize/decision` answers 400 `invalid_request`. Cire refuses a revoke that names both an account and what becomes of a profile's guest links with 400 `invalid_request`.

## 0.30.4

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.

## 0.30.3

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.

## 0.30.2

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.

## 0.30.1

### Patch Changes

- cf828a6: The API lets a couple on Gold ask guests their own questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. Guests answer through the claim and RSVP routes, for themselves, the household and a plus-one, and an organiser can record answers for them. An answer is stored only under a consent wording that names it, and shows only while its reply attends under that consent. A household sees its own answers whether or not a question is still asked, and can clear them at any tier. Co-hosts read the answers with meal counts; owners download `rsvp-answers.csv`, `catering.csv` and `catering-totals.csv`, and find them in the wedding download. `seating.csv` gains Meal, Dietary and Dietary Notes columns, and lists a plus-one straight after the guest who brought them; a line under its button on the seating chart says the file includes meals and dietary needs. Renaming a plus-one clears their answers with their dietary needs, the yearly guest-data sweep deletes answers, and `grant-tier.ts --lower` refuses a wedding that holds answers unless told `--allow-answers`. The RSVP routes read at most 256 KB of a body and the question routes 32 KB, and answer 413 past that. The database holds a reply's status and consent source to their known values. The logger redacts free-text answers. No screen asks a question yet. The invite's dietary consent wording is unchanged and comes from `@cire/dietary`; the RSVP sheet's Save draws with the shared button, so it presses as Cancel beside it does.

## 0.30.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

## 0.29.1

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.

## 0.29.0

### Minor Changes

- 914df0d: `OrgMemberAction` drops `add` and gains `invite`, `accept`, `decline`, `withdraw`, `leave` and `offer_ownership`; `OrgInviteKind` names what an organisation invite offers.

## 0.28.4

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.

## 0.28.3

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 0.28.2

### Patch Changes

- 1619320: A profile's display name can be changed from Musubi's Settings, and every route that takes one holds it to one rule.

  - `@osn/api`: `PATCH /profiles/:profileId` with `{ display_name }` changes the display name of a profile of the caller's account and answers `{ profile }` as it now stands. Another account's profile and one that does not exist both get `400 invalid_request`, as does one whose account's deletion begins while the request runs; a token of an account whose deletion is already pending gets `401`. It is rate limited per IP, ten a minute. Profile create, the new route and sign-up's `/register/begin` refuse a display name over 100 characters with `422`, and one that holds a hidden or control character, stacks eight or more marks on a letter or shows nothing with `400`, and store it trimmed, with none for a name of spaces.
  - `@osn/client`: `updateProfile(profileId, { displayName })` on the auth service, and on `useAuth()`, which writes the answer into `profiles()` in place, keeping the cap; a list that was out when a rename landed is listed again rather than shown. `DISPLAY_NAME_MAX_LENGTH` is the bound.
  - `@musubi/social`: "Edit name" on Settings' Profile tab changes the display name in place; the new name shows at once in the card, the account menu and the profile list.
  - `@shared/observability`: `ProfileCrudAction` gains `"update"` and `AuthRateLimitedEndpoint` gains `"profile_update"`.
  - `@tools/lab`: the auth-ui stories' auth values carry `updateProfile`.

## 0.28.1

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

## 0.28.0

### Minor Changes

- bb0450c: The Security tab of Settings lists the account's sessions after Recovery codes. This device's row is tagged "This device" and has no Sign out; another device's Sign out acts at once on the handle its row was drawn with; "Sign out everywhere else" asks first in a confirm sheet instead of the browser's dialog. The list reads through Musubi's page cache, and a passkey added or removed on the tab reads it again.

  The security-event banner gives every kind of event osn-api records a headline of its own, in plain words, links to the host's security settings (`securityHref`), and keeps on show any event an acknowledgement left. `@osn/client` lists every security-event kind (`SECURITY_EVENT_KIND_VALUES`), held equal to `@shared/observability`'s by a contract test, and `logout()` resolves whether osn-api cleared the session.

  The account menu says "Sign out", and signing out says how it went in one toast. The recovery-codes notice email points at Settings, under Security.

## 0.27.1

### Patch Changes

- 6854ddf: Passkeys in Settings: the last passkey's Remove is disabled and described by "You can't remove your last passkey." under the list; Rename opens a field focused on the name, selected, where Enter saves and Escape cancels; adding, renaming and removing a passkey each end in a success toast; dates show the day, and "Last used" is relative ("3 days ago", "Never used"); an account with none says so. A new passkey's default name comes from the device that added it ("Safari on iOS", "Security key", "Phone or tablet"), numbered when the account already holds it ("Chrome on Windows #2"). A passkey's transports are stored and read back only as a list of strings.

## 0.27.0

### Minor Changes

- a4ca4f7: `POST /login/recovery/end` ends a restricted session by its own access token: it deletes the restricted sessions of the family the token's `osn_sid` names, live or renewed since, and clears the session cookie and its marker only when the cookie names that family. It answers 204 whatever it finds, and has its own per-IP limit of 10 a minute. `@osn/client`'s `RecoveryClient` gains `endRecoverySession({ accessToken })`. `RecoveryLoginForm` sends it whenever it lets a held session go without a passkey: Leave, Start again, the timed-out screen, the form unmounting, and a recovery answer that lands after the form has gone. `@shared/observability` adds the `recovery_end` rate-limited endpoint, the `end_recovery` session action and `RecoverySessionEndResult`, counted as `osn.auth.recovery.session_end`. The lab's recovery stubs carry the new method.

## 0.26.6

### Patch Changes

- c266b7f: Removing an app's data takes a passkey. `pulse_app_delete` and `zap_app_delete` at `/internal/step-up/verify`, and `cire_app_delete` at `POST /step-up/requests/:id/confirm`, now admit a passkey step-up alone (`appDeleteAllowedAmr`, fixed in `context.ts`), and a passkey added by an emailed link, an authenticator code or recovery only once it is 72 hours old. The confirm route answers a passkey inside that hold `403 { error: "passkey_held", hold_ends_at }`; `createAppStepUpClient().confirm` resolves it as `{ status: "held", holdEndsAt }`.

  `StepUpDialog` offers the passkey alone for the three purposes. Musubi's confirm page always tells a person with no such passkey to add one in Settings and start again from the app in 3 days, and names the day and time a held passkey's hold ends.

  Every passkey enrolled from a restricted recovery session is stamped `recovery`, and so is an account's first passkey enrolled within 72 hours of any recovery, so it waits out the same hold; a first passkey from sign-up stays `webauthn`.

  `osn.auth.step_up.verified` gains a bounded `purpose` attribute, and `osn.auth.recovery.cooldown` an `app_delete_refused` outcome.

  The lab's `osn/auth-ui/StepUpDialog/AppDataRemoval` story shows the sheet for removing an app's data, and the playground offers `cire_app_delete`.

## 0.26.5

### Patch Changes

- 9b7ecdc: `test:wrangler` starts `wrangler dev` with `--port 0 --inspector-port 0` and reads the port from its `Ready on` line, in place of ports it picked and closed first, which another bind could take before workerd's.

## 0.26.4

### Patch Changes

- 5742a4e: An app whose own pages cannot run a step-up asks for one through Musubi: an app step-up request. osn-api adds the purpose `cire_app_delete` (spent by `cire-api` alone), `POST /internal/step-up/requests` to begin a request bound to the hash of a secret the app's cookie holds in the asking browser, `GET /step-up/requests/:id` and `POST /step-up/requests/:id/confirm` for Musubi's confirm page, and a request form of `/internal/step-up/verify` that spends nothing and answers the account and every profile of it. The return address is pinned to `CIRE_ORGANISER_ORIGIN`, which the musubi stack sets. `@osn/client` adds `createAppStepUpClient`; `@osn/auth-ui`'s step-up sheet offers its three factors for the new purpose. Musubi adds `/confirm/:requestId`, and follows an app's `http:` link to this machine, which osn-api forwards from a local run only. New counter `osn.auth.app_step_up.requests`; two step-up limiters join the rate-limit endpoint list. The musubi stack registers cire-api's dev key with `step-up:verify`.

## 0.26.3

### Patch Changes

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

## 0.26.2

### Patch Changes

- adec70d: Tests only: cases a kept sibling already fails on are removed, each checked by breaking the source and watching both fail, and the observability Worker import walk now follows multi-line exports. Tests that could not fail now can, and realtime and email tests that waited on the real clock run on the test clock.

## 0.26.1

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

## 0.26.0

### Minor Changes

- 05ca2d8: The account deletion reaches cire: cire is the third app in `DELETION_APPS` (audience `cire-api`), with `deletion_jobs.cire_done_at`, which reads as pending on a row written before the column. osn-api reads cire-api's origin from `CIRE_API_URL`, renamed from `CIRE_INTERNAL_REVOKE_URL`, for both the deletion and the organiser-session revoke; on a deployed tier a value that is not `https:` now refuses the boot. The musubi stack sets it on dev and production, and the dev URLs set it locally. `DELETE /account` ends the person's cire organiser sessions through that revoke (trigger `account_deletion`) when it schedules a deletion. No app is sent the person's email address any more: `receivesEmail` and the `email` field of `POST /internal/account-deleted` are gone. `DeletionFanoutService` gains `cire`.

## 0.25.1

### Patch Changes

- 582649a: `@shared/osn-auth-client/arc` verifies an ARC token osn-api sent an app against the keys osn-api publishes, refusing a token from another issuer, for a scope the app does not let osn-api use, or whose kid fails its MAC, before fetching anything. `@shared/crypto/arc-kid` mints and checks those key ids under a MAC key derived from the secret with HKDF-SHA-256, never the secret itself, and derives none from a secret under 32 characters; a dev deploy refuses an `INTERNAL_SERVICE_SECRET` that short; `@shared/crypto/arc-metrics` is a Worker-safe export of the ARC metrics. `DeletionRequestResult` gains `could_not_check` and `stale_choices`. The musubi stack gives osn-api Zap's address on dev and production and declares Pulse absent.

## 0.25.0

### Minor Changes

- 3437d4a: Add the attribute values account erasure reports: `StepUpPurpose` gains `account_restore`, `DeletionCompletedResult` gains `hard_failed` (a hard delete the sweep could not finish and will try again), and `AuthRateLimitedEndpoint` gains `account_deletion_preview`.

## 0.24.2

### Patch Changes

- c34015f: A step-up token is now bound to the session that minted it. `POST /step-up/passkey/complete`, `POST /step-up/email/:requestId/status` and `POST /step-up/totp/complete` stamp the family of the caller's live session into the token as `osn_fam`, and every gate that spends a token, `POST /internal/step-up/verify` included, refuses one whose family has no live, unrestricted, unexpired session of the account left, or that carries no `osn_fam`, before it claims the token's single-use id. A token minted on a device that has since signed out, been revoked or been swept is refused at every gate, whoever presents it, another live session of the account and Pulse included; a renewal keeps the family, so the minting session's silent refresh does not end it. The refusal counts as `osn.auth.step_up.verified{result="session_ended"}`, a new label on `StepUpVerifyResult`.

  `POST /internal/step-up/verify` takes a required `profile_id`, the profile the calling service verified its own caller as, and refuses a token that is not of the account owning it; it spends `pulse_app_delete` only for `pulse-api` and `zap_app_delete` only for `zap-api`, and accepts no `account_delete`. Pulse's `DELETE /account` sends its caller's profile id. `issueStepUpToken`, `completeStepUpPasskey`, `completeStepUpTotp` and `stepUpEmailStatus` take a `MintingSession` (`{ accountId, familyId }`) in place of the account id; `verifyStepUpForExternalPurpose` takes the profile id; `verifyStepUpToken` always takes the expected account; and every step-up verifier now needs `Db` and can fail with `DatabaseError`, which `DELETE /account`, `GET /account/export` and `POST /internal/step-up/verify` answer as a 500.

## 0.24.1

### Patch Changes

- 0d8f467: Starting a Musubi sign-up again for the same address from a new tab of the same browser, or after closing the waiting tab, mails the link at once. `@osn/api`'s `POST /register/begin` answers a `retireSecret` beside the claim secret, for a free, taken or held address alike, stored only as a SHA-256 hash. It can only end its request: no status poll, Resend, candidates read or confirm accepts it. Begin's `previous` is `{ requestId, retireSecret }`, never the claim secret, and it retires the earlier request only when that request is for the address this begin is for; a wrong secret, the claim secret, an unknown request or another address retires nothing, at the same one store read and with the same answer. `@osn/client`'s `BegunRegistration` carries `retireSecret`, `PreviousRegistration` is `{ requestId, retireSecret }`, and the status poll and Resend take a `RegistrationClaim`. `@osn/auth-ui`'s `Register` keeps the claim secret in the tab's `sessionStorage` as before, and shares the live request's id, retire secret and expiry with the browser's other tabs in `localStorage` (`osn.signup.live`), nothing about the address; a tab that begins sends it as `previous`. The tab's own left request (`osn.signup.previous`, in its `sessionStorage`) carries the retire secret and the address it was for, and is sent first for that address. The entry goes when its request ends or expires, and no tab removes another tab's entry; a begin refused with a 4xx other than 429 is not sent with the same `previous` again. Only sign-up's requests carry a retire secret. `@shared/observability` redacts `retireSecret` in logs.

## 0.24.0

### Minor Changes

- 45c409b: `@osn/api` answers the tab that began a sign-up, recovery or email change alike whatever the link's reader does: a decline, a wrong number, or a right one the account's lockout refuses ends the request (`declined` or `ended`) and keeps it until its expiry, its poll answering `pending` with the number and its Resend `sent` with nothing mailed, as for an address nobody was mailed; wrong link secrets there no longer end the request, and every one past the fifth is refused unread. A begin's first sign-up link counts against a per-mailbox restart window (ten an hour, `registration_restart`) when the begin carried `previous` or a sign-up to the mailbox was declined in the hour before; a plain first begin always mails. Step-up writes a `step_up_link_declined` security event on a decline and a `step_up_link_lockout` event when wrong numbers lock its links, with the `osn.auth.step_up.lockout` counter. Recovery's per-address link allowance keys an IPv6 client by its /64. `@shared/rate-limit` adds `clientNetwork`. `@shared/observability` adds the two event kinds. `@osn/auth-ui`'s waiting screen's way back reads "Start again" from the first moment, the link page's refusal and "Cancelled" copy sends a sign-up, recovery or email change back to it, and the security banner names a turned-down step-up request; `@osn/client` knows the kind. `@musubi/social`'s layout test and `@tools/lab`'s story name "Start again".

## 0.23.0

### Minor Changes

- f052448: Step-up and email change confirm by an emailed link in place of the six-digit code. `POST /step-up/email/begin` (Bearer, `{ purpose }`) mails a link to the account's own address for that one purpose and answers a request id, a claim secret and a number; whoever opens the link types the number, and the tab that began, signed in as the same account, polls `POST /step-up/email/:requestId/status` and gets a step-up token for that purpose, once (`amr: ["otp"]`, the emailed factor, so never accepted at `passkey_delete`). `POST /account/email/begin` mails a link to the new address and answers the same shape whether or not another account holds it; its status answers `confirmed` once the link is picked, and `POST /account/email/:requestId/complete` with a step-up token for `email_change` moves the account and revokes its other sessions. `/step-up/otp/*` and `/account/email/complete` are gone, with the code store, templates and dev log line.

  `@osn/api` counts wrong typed step-up numbers on a per-account lockout (five in 15 minutes: no step-up link mailed, a right number refused), counts wrong email-change picks on the per-address link lockout sign-up uses, caps step-up links at 10 a day per account and Resends of both at 3 a day per mailbox (`+tag` and Gmail dots folded). `@osn/client` replaces `otpBegin`/`otpComplete` with `emailBegin`, `emailStatus` and `emailResend`, and gives the account client `changeEmailStatus`, `changeEmailResend` and a request-based `changeEmailComplete`; `emailLinkPurpose` knows step-up and email-change links. `@osn/auth-ui`'s `StepUpDialog` offers "Use email instead" under the passkey and waits on the link with `CheckEmailView` (no purpose, no email factor); `ChangeEmailForm` waits on the new address's link, then steps up and completes. `@musubi/social` asks for the number typed on a step-up link's page. `@shared/email` replaces `otp-step-up` and `otp-email-change` with `link-step-up` and `link-email-change`. `@shared/observability` adds the two flows, their routes and the `resend` steps. `@osn/db` updates a schema comment.

## 0.22.0

### Minor Changes

- 0821963: Sign-up can accept a browser Email Verification API token, behind the osn-api flag `OSN_EMAIL_VERIFICATION_API` (off unless it reads true). With it on, `POST /register/email-verification-nonce` hands the sign-up form a nonce, `Register` adds the hidden `email-verification-token` field, and a begin whose token verifies confirms a free address at once: no email, no number to match, and the first status poll makes the account before the passkey step. A taken or held address, and every token that fails a check, takes the emailed link path unchanged. `@osn/client` gains `emailVerificationNonce()` and the begin fields `emailVerificationToken` and `nonceSecret`; `@shared/observability` gains `EmailVerificationTokenOutcome` and redacts both fields.

## 0.21.0

### Minor Changes

- cbd32bd: Email account recovery uses an emailed link in place of the six-digit code. `POST /login/recovery/email/begin` answers every address alike with a request id, a claim secret and a pairing number (202), and mails `<frontend origin>/verify/<request id>#<link secret>` to an account's address. Whoever opens the link types the number the waiting screen shows (a blind guess is right 1 time in 100; a wrong number ends the request) or turns it down; confirming signs nobody in. The tab that began polls `POST /login/recovery/email/:requestId/status` with its claim secret and gets the restricted recovery session (passkey enrolment only), once; `POST /login/recovery/email/:requestId/resend` sends another link for the same request. `/login/recovery/email/complete` is gone.

  `@osn/api` gives each emailed-link flow a pairing mode (sign-up picks among five candidates; recovery types the number), refuses a malformed pick like any other refusal, counts wrong typed numbers on the account's recovery lockout (five in 15 minutes) and wrong link secrets only on their request, records a `recovery_link_declined` security event, and caps recovery links at 3 a day per account and client address, 3 Resends a day per account and 20 links a day per account in all; the pending recovery-code store and its cap go. `@osn/client` replaces `emailRecoveryComplete` with `emailRecoveryStatus` and `emailRecoveryResend`, all sent through `reach` so `describeAuthError` reads what they throw, `emailRecoveryBegin` answers the request, and `emailLinkPurpose` knows recovery links. `@osn/auth-ui`'s `RecoveryLoginForm` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (never the number), and `@osn/auth-ui/pending-recovery` exports `hasPendingRecovery`, with no component in it, so a page can ask without loading `SignIn`; `SignIn` opens on its recovery view when one is pending; `createLinkPoll` is the shared poll loop; `SignIn` and `RecoveryLoginForm` ask phones not to capitalise a typed identifier (`autocapitalize="none"`); the security banner names a turned-down recovery request. `@musubi/social` reopens sign-in for a pending recovery and asks for the number typed on a recovery link's page. `@shared/email` replaces `otp-recovery` with `link-recovery`. `@shared/observability` adds the recovery flow, its routes, the `email_resend` step and the `recovery_link_declined` event kind.

- 9d193fe: Sign-up proves the address with an emailed link in place of the six-digit code. `POST /register/begin` answers a request id, a claim secret and a pairing number, and mails `<frontend origin>/verify/<request id>#<link secret>`; the link's page reads the candidates (`POST /email-link/:requestId/candidates`) and confirms (`POST /email-link/:requestId/confirm`) with the number picked, since the confirm step requires the number shown on the waiting screen; "I didn't ask for this" ends the request and answers `declined`, again when repeated. Confirming never signs anyone in: the tab that began polls `POST /register/:requestId/status` with its claim secret, which answers the number while it waits, and gets the account and session once; `POST /register/:requestId/resend` sends another link for the same request. `/register/complete` is gone.

  `@osn/api` adds the shared email-link challenge for every flow that emails a link, the `email_link` ceremony store, the `registration_link_lockout` counter, keyed on the address as typed (lowercased), and the `registrationSendCap` limiter, keyed on the address's mailbox key (`mailboxKey`: `+tag` cut, Gmail dots dropped), which feeds no stored or mailed address. `POST /register/begin` holds `previous` to the request-id and secret patterns the status and resend routes use. A begin for an address another live sign-up holds sends nothing; its Resend parks the sign-up and sends the link once that sign-up has ended, unless an account has the address or the handle by then: every sign-up link's send checks both first. `@osn/client` replaces `completeRegistration` with `registrationStatus` and `resendRegistrationLink`, and adds `createEmailLinkClient` and `emailLinkPurpose`. `@osn/auth-ui`'s `Register` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (the number is never stored; the first poll after a reload brings it back), and `@osn/auth-ui/pending-sign-up` exports `hasPendingSignUp`, with no component in it, so a page can ask without loading `Register`. `@musubi/social` serves the link's page at `/verify/:requestId` with `ConfirmLinkPage`. `@shared/email` replaces `otp-registration` with `link-registration`. `@shared/observability` adds the email-link metric attributes and redacts the link and claim secrets and the pairing values. `@osn/client`'s `EmailLinkError` is an `OsnApiError`, and the link calls and the status poll send through `reach`, so `describeAuthError` reads what they throw. `registerProfile` stores the address lower-cased. `@musubi/social`'s Try again on a failed `/authorize` or `/verify/:requestId` card is busy while it reads again.

## 0.20.3

### Patch Changes

- 64cb5fa: Completing an email change now mails the address it replaced and records an `email_changed` security event, as the other credential changes do. The event is written in the same batch as the change and only when the change is on record, with the device and hashed IP of the request that made it, so `GET /account/security-events` lists it. The notice, the new `email-changed` template, names the new address masked (`a•••@example.com`) and keeps it out of the subject; it goes out after the commit with a 10-second timeout, so a slow or failing mailer never delays or fails the change, and it still goes out when the commit reports a failure for a change that stands. The swap moves the address only while the account holds the address the request read, so the address mailed is the one the change replaced. Acknowledging one security event, or all of them, is one guarded write that reports and counts the rows it changed. `SecurityEventKind` gains `email_changed`, and the security-event module gains `notifySecurityEventTo` for a notice to an address the caller names.

## 0.20.2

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

## 0.20.1

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.

## 0.20.0

### Minor Changes

- 08d9eaf: Workers tracing and logging move to Cloudflare's own observability. `@shared/observability/tracing` exports `WorkersTracingLive` and `installWorkersTracing`: a Worker installs its handler's `ctx.tracing`, and every sampled `Effect.withSpan` then joins the invocation's Workers trace as a custom span, beside Cloudflare's own handler, D1 and `fetch` spans. A mirrored span carries string, number and boolean attributes (a deny-listed key as `[REDACTED]`), marks a failure with `error.type` and error status, never an error message, and records no exception. On workerd the redacting logger now hands Workers Logs each entry as an object, through the console method of its level, so its keys are indexed, and lists no tracer logger there; elsewhere the tracer logger sees redacted input. Every logger scrubs a logged cause's failures and defects before rendering it, the mirror matches a deny-listed key on its last dotted segment too, and `loadConfig` parses `OTEL_EXPORTER_OTLP_HEADERS` only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

  Removed, since nothing registered the global OpenTelemetry provider or propagator they needed: `instrumentedFetch` and the `./fetch` subpath (callers use `fetch`, which Cloudflare traces on a Worker), the workerd OTLP exporter `makeOtlpTracing`, the `traceparent` helpers, and the Elysia plugin's server span. `observabilityPlugin()` takes no options. No call between services carries trace context. osn-api installs `ctx.tracing` in `fetch` and `scheduled`, no longer flushes spans, and runs its cron sweeps on `runOsn`. `@shared/feature-flags` and `@shared/turnstile` drop their `@shared/observability` dependency.

## 0.19.5

### Patch Changes

- e6b19ae: Inbound trace context becomes a span link, never the parent. Every server span the Elysia observability plugin starts is a new root with its own sampling decision, whatever headers the request carries, and a well-formed inbound `traceparent` is attached to it as a link holding the caller's trace id, span id and sampled bit. The `getRequestContext` helper, which no package entry point exported, is removed.

## 0.19.4

### Patch Changes

- a56d73d: The Bun tracing layer samples root traces at `OSN_TRACE_SAMPLE_RATIO`. `makeTracingLayer` passed its sampler where `NodeSdk.layer` never reads it, so every root trace was sampled whatever the ratio; the sampler now sits under `tracerConfig`. The standard `OTEL_TRACES_SAMPLER` variables, which the provider's fallback read, are no longer consulted.

## 0.19.3

### Patch Changes

- ad20023: The Elysia plugin's hooks now run for the app that mounts it, so each request's server span ends, its HTTP metrics are recorded, and the in-flight gauge falls when the request finishes. A request's error span records the error's name and Elysia's error code, never its message or stack; the server span names the matched route template and carries no URL path; and the `http.request.method` metric attribute is one of the standard methods or `_OTHER`. Comments in the config loader, the plugin, the health routes and osn-api's app factory now state what the code guarantees.

## 0.19.2

### Patch Changes

- 432200d: Add `@shared/billing`: code-defined plans and features, Stripe subscriptions over `fetch` (API version `2025-03-31.basil`, no SDK), feature access from the database, and a webhook that verifies, claims, re-fetches and applies access under a per-customer lease. `status()` exposes the paid period an invoice confirmed, so a trial or an unpaid renewal never counts as paid. `syncPlans` writes the plans to Stripe and is a dry run unless told to apply. Tables come from `createBillingSqliteSchema({ prefix })` for D1 and bun:sqlite; the consumer owns the migrations.

  `@shared/observability` redacts the billing provider's `secretKey` and `webhookSecret`, and the Stripe customer fields that invoices, Checkout sessions and customer objects carry: `customer_details`, `customer_address`, `customer_email`, `customer_name`, `customer_phone`, `customer_shipping`, `customer_tax_ids`, `address` and `tax_ids`.

## 0.19.1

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

## 0.19.0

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

## 0.18.12

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.

## 0.18.11

### Patch Changes

- a3364fb: The metric factory's doc comment no longer claims CI rejects a raw `metrics.getMeter()` call; it says code review has to catch one.

## 0.18.10

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.

## 0.18.9

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.18.8

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.18.7

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.

## 0.18.6

### Patch Changes

- 02e80c7: The Resend transport can send to a local Resend emulator instead of Resend. `ResendEmailConfig.apiUrl` replaces `https://api.resend.com` with an emulator's origin. It accepts only a loopback origin with no credentials, path, query or fragment: `localhost`, `127.0.0.1` or `[::1]` over http or https, or a `*.localhost` name over https only, since a resolver decides where such a name goes. `makeResendEmailLive` throws on anything else. `resendApiUrlProblem` exports that check. Unset or blank keeps Resend's own origin.

  osn-api reads it from `RESEND_API_URL`. Locally, with `RESEND_API_KEY` also set, mail goes through the Resend transport to that emulator instead of the in-memory recorder. In a non-local env, osn-api refuses to boot while the variable holds any non-blank value, and the production deploy refuses to run while it exists as a secret. The email sections of `.env.example` and `.dev.vars.example` now describe Resend first.

  The log redaction deny-list gains `apiKey` and `apiToken`, the bearer fields of the Resend and Cloudflare email transport configs, so a logged transport config never shows its key.

## 0.18.5

### Patch Changes

- f2f244d: `@shared/crypto/recovery` exports the recovery-code helpers on their own, so a Worker can use them without the package index, which pulls in `@osn/db`. `generateRecoveryCode` builds its hex from the bytes directly, which type-checks under `@cloudflare/workers-types`; its output is unchanged.

  The log redaction list gains `unlockCode`, the body field a cire owner redeems an unlock code with.

## 0.18.4

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.

## 0.18.3

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.

## 0.18.2

### Patch Changes

- d326ae3: Add `dietaryPresets` / `dietary_presets` to the log-redaction deny-list.

  Cire stores dietary requirements as keys from a closed vocabulary as well as free
  text. A key is no less revealing than the sentence it replaced — `halal` names a
  religious practice outright, `nuts` a health condition — so it needs the same
  scrubbing `dietary` already had. Structured is not anonymous.

  Also: a `Popover` opened from inside a `Modal` now mounts its panel into the open
  dialog rather than `<body>`.

  `Modal` is `<dialog>` + `showModal()`, so it paints in the top layer, above every
  stacking context in the document — a panel portalled to `<body>` sat behind it at
  any `z-index`, laid out and announced by a screen reader but dead to a pointer.
  Mounting into the dialog inherits its top-layer promotion and leaves Kobalte's
  positioning untouched. A `frame` Modal is `overflow-hidden` and still clips the
  panel; that case is recorded in `popover-in-modal.browser.test.tsx` and tracked
  separately.

## 0.18.1

### Patch Changes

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

## 0.18.0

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

## 0.17.0

### Minor Changes

- 46023fa: Gate passkey deletion and email change on credential provenance, not on wall clock alone

  A passkey registered a minute ago under an emailed code minted a step-up token indistinguishable from one the user had held for a year, so the narrow allow-lists on `passkey_delete` and `email_change` constrained only the direct path. Registering a credential and asserting it reached both gates in two hops.

  `passkeys.provenance_amr` now records the effective strength of the ceremony chain behind each credential, inherited so the pivot cannot be laundered by another hop, and `accounts.last_recovered_at` opens a 72-hour window after any recovery. A credential that predates the recovery acts immediately; one the recovery produced waits. Adds `POST /recovery/disown`, the single-use "this wasn't me" lever carried by the recovery notice, which revokes the credentials that recovery enrolled, every session on the account, and the window itself.

  The disown route answers the same `202` on every branch a caller without the token can reach, and a `500` on one they cannot: a database failure after the token has matched. That branch is the difference between the lever having fired and not, so it is reported rather than hidden, and the token is put back for a second attempt. A token reaches only the recovery it was minted for — a later recovery keeps its own credentials and its own window.

## 0.16.0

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

## 0.15.0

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

## 0.14.3

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

## 0.14.2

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

## 0.14.1

### Patch Changes

- 6474854: Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  A declaration with two or more leading doc blocks only has its last block attached — the earlier one silently documents nothing, and an editor hovering the declaration never shows it. Two shapes accounted for all 26 sites across these packages: a genuine module doc that had been placed after the file's `import` line rather than at line 1, which the rule's module-block exemption checks literally, and so read as stacked in front of whatever the doc block happened to precede — moved to line 1, restoring both blocks to their correct attachment; and two doc blocks that were both actually describing the same declaration, split apart for no good reason — merged into one, with content preserved and no duplication.

  No prose was rewritten and no behavior changed. Every fix was spot-checked by an independent adversarial pass against the real diff before being applied, confirming no content was lost and every surviving block attaches to the declaration it actually describes.

## 0.14.0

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

- d3af349: Drop five `Logger` imports left dead by the v4 logger rework, and finish the
  Effect v4 migration: with `@cire/api` moved off v3 in the same change, the
  whole monorepo type-checks and passes its tests under Effect v4.

  The observability change is the test-only one: `Logger.layer` replaces the
  whole active logger set, so the default logger that used to emit a separate
  "Fiber terminated…" stack dump is gone, and a capture is now exactly the
  entry under test.

- d3af349: Redact the pretty logger, stop a deployed Worker from using it, and stop
  `redact` from killing the fiber that logged.

  `layer.ts` claimed `Logger.consolePretty()` was "opaque, so there is no seam to
  redact through", and the v4 migration gave up ANSI colour on the `local` tier on
  that basis. The claim was false. v4 exposes the entry on the **input** side:
  `Logger.Options` carries `message`, and the pretty logger reads annotations as
  `fiber.getRef(References.CurrentLogAnnotations)`. Shadowing both and delegating
  to an untouched `consolePretty` redacts it while Effect keeps ownership of
  colour, log spans, `LogToStderr`, `ConsoleRef` and the fiber id.

  So `PrettyLoggerLive` is redacted now, and `local` gets colour back — the
  colour-for-redaction trade was never a real trade. The unredacted-logger
  category is gone from the codebase entirely, which is the point: no call site
  can pick the wrong one.

  `redact` gained an `Error` branch returning a real `Error` with scrubbed own
  properties, so the stack traces the pretty logger exists for survive the scrub.
  Nothing changes on the JSON path, where `formatStructured` has already flattened
  values before `redact` sees them.

  `redact` also no longer **throws** on cyclic input; it returns `[Circular]`. It
  runs inside the logger on every deployed tier, so `Effect.logError("x", err)`
  with a looping `cause` chain was killing the fiber that logged. A logger must
  not be able to do that. The primitive fast path is untouched.

  `zap/api/src/index.ts` is a deployed Worker (`main = "src/index.ts"`, route
  `zap.cireweddings.com`) and was the only non-dev-server consumer of
  `PrettyLoggerLive` — so its two registration log lines had no redaction, no
  minimum log level, no span correlation, and emitted multi-line ANSI into Workers
  Logs, which is exactly what the `dev` tier is denied the pretty logger for. It
  now builds `makeLoggerLayer` from the workerd-safe subpaths, memoised per
  isolate. No secret was reaching those lines today — all four reachable throw
  sites in `registerWithOsnApi` are benign — the problem was the shape.

  shared/observability: 92 -> 101. zap/api: 179, unchanged.

## 0.13.8

### Patch Changes

- 8fca0c0: Check the annotation key against the redaction deny-list, not just the value.

  `redact()` matches the deny-list against an object's keys. The redacting logger
  mapped over each annotation value and discarded the key `HashMap.map` supplies
  as its second argument, so a bare scalar arrived with no key attached and passed
  straight through. Nested values were still scrubbed; only top-level annotation
  keys escaped.

  No call site annotates a deny-listed key today, so nothing was leaking — but the
  control did not work, and the first `Effect.annotateLogs({ accessToken })` would
  have written the token in clear with nothing to catch it.

  Replaces the layer test that was named for this and did not test it: it built the
  layer into an unused variable, provided a raw capture logger with no redaction in
  the chain, and asserted the annotation came through unredacted. The new one runs
  the real layer, reads what reaches stdout, and is verified to fail against the
  old code.

## 0.13.7

### Patch Changes

- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

## 0.13.6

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

## 0.13.5

### Patch Changes

- 60e9c51: Move the whole OpenTelemetry dependency line to 2.10.0 / 0.221.0 in one step, and restore caret ranges.

  `@opentelemetry/resources`, `sdk-metrics`, `sdk-trace-base` and `sdk-trace-node` were pinned at `~2.9.0` while the three OTLP exporters and `sdk-logs` sat on the `0.2x` experimental line; the root `@opentelemetry/core` override held `^2.9.0`. The OTel packages only work as a set — a stable package and an experimental one that disagree on `core` produce two copies of the SDK in one process, and the exporter then reads a context the tracer never wrote.

  All eight package ranges plus the root override now name the same release train, back on carets so a patch arrives without an edit here.

  Installing this collapses the tree to exactly one copy of every `@opentelemetry/*` package. The second sub-tree came from `@effect/opentelemetry`'s undeclared `@opentelemetry/sdk-trace-web` peer, which had locked at 2.6.1 and dragged its own `sdk-trace-base`, `resources` and `semantic-conventions` copies along; re-resolving the lock lifts it to 2.10.0 with the rest. No override was added for it — an override alone does not re-resolve an already-locked auto-installed peer.

## 0.13.4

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

## 0.13.3

### Patch Changes

- d50c68e: Comments only: repoint every "tracked in wiki/TODO.md" reference at GitHub
  Issues. Findings keep their IDs and now name the private `englishstreetventures/osn-tracker`;
  planned work points at open issues in `englishstreetventures/osn`. No behaviour change.

## 0.13.2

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

## 0.13.1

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

## 0.13.0

### Minor Changes

- 0953024: Wire recovery codes into the settings UI, and fix the generate call that could never succeed.

  `generateRecoveryCodes` in `@osn/client` posted an empty body and no step-up token, so `POST /recovery/generate` answered 403 `step_up_required` every time. It now forwards the token, and `RecoveryCodesView` runs the passkey/OTP ceremony that mints it — the same `StepUpDialog` flow `PasskeysView` uses.

  Binds the generate gate to a purpose (S-M1). `POST /recovery/generate` now requires a step-up token minted with `purpose: "recovery_generate"`, so a token from another ceremony — an email change, a passkey delete — cannot be replayed against the one action that destroys an account's whole existing set. `StepUpDialog` gained a `purpose` prop and `@osn/client` forwards it through both `/complete` routes; a purposeless token is refused, with no legacy fallback.

  Adds `GET /recovery/status`, which reports how many codes an account has left and when the set was minted. It carries counts only, never a code, so it needs no step-up — gating it would be circular, since the answer is what tells a user whether starting a ceremony is worth it. The view leads with it, and says outright when an account has no codes at all.

  `RecoveryCodesView` is now mounted in Settings → Security in `@osn/social` (it previously rendered nowhere).

## 0.12.3

### Patch Changes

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

## 0.12.2

### Patch Changes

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

## 0.12.1

### Patch Changes

- f951187: Dependency review: bump `@opentelemetry/exporter-{logs,metrics,trace}-otlp-http` and `@opentelemetry/sdk-logs` `^0.219.0` → `^0.220.0` (the 0.220.0 breaking change to `BatchLogRecordProcessor`/`SimpleLogRecordProcessor` constructors is not used in this codebase; stable companion packages move to 2.9.0 within the existing `^2.8.0` ranges).

## 0.12.0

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

## 0.11.2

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

## 0.11.1

### Patch Changes

- 5d6a97c: Dependency security sweep — clears all 8 `bun audit` findings (2 high, 5
  moderate, 1 low) and rolls compatible minors.

  - **`@shared/observability`**: bump OpenTelemetry SDKs to `2.8.0` /
    exporters to `0.219.0`, fixing the only runtime-reaching advisory
    (GHSA-8988-4f7v-96qf — unbounded memory allocation in W3C Baggage
    propagation, `@opentelemetry/core` <2.8.0).
  - **Root `overrides`** (dev/build/test toolchain, never enters the Worker
    isolate): `ws ^8.21.0` (high — GHSA-96hv DoS), `vite ^7.3.5` (high —
    `server.fs.deny` bypass, also clears the `launch-editor` moderate),
    `yaml ^2.9.0`, `js-yaml ^4.2.0`, `@babel/core ^7.29.7` (low),
    `@opentelemetry/core ^2.8.0` (forces the patched core through
    `@effect/opentelemetry`).
  - Compatible minors via `bun update`: effect 3.21.3, elysia 1.4.29,
    turbo 2.9.18, lefthook 2.1.9, wrangler/vitest/miniflare.

  Deferred (documented, not actioned): `cropperjs` 1→2 and `vite` 7→8 are
  majors — vite 8 is blocked by Astro 6 pinning vite 7. `oxlint` is held at
  1.61.0 (pinned); 1.70 tightens vitest rules and surfaces pre-existing
  test-file lint errors, so that upgrade + cleanup is a separate PR. `bun
  audit` is now clean.

## 0.11.0

### Minor Changes

- 130e6c5: Wire the OTLP exporter to read its endpoint + headers from env so error/latency
  dashboards can be turned on without a code change.

  - `makeTracingLayer` now reads `OTEL_EXPORTER_OTLP_ENDPOINT` /
    `OTEL_EXPORTER_OTLP_HEADERS` (via `loadConfig`, unchanged) and, crucially,
    returns a **true** no-op (`NoopTracingLive`) when no endpoint is set —
    previously it built the NodeSdk with an `undefined` exporter URL, which the
    OTLP/HTTP exporter silently resolves to `http://localhost:4318` and then
    spams failing export attempts. Setting the two env vars (plus optional
    `OTEL_SERVICE_NAME`) is now all that's needed to start exporting.
  - New pure `otlpExporterUrl(endpoint, signal)` helper builds the per-signal
    `<base>/v1/traces` / `<base>/v1/metrics` URL and strips a trailing slash so
    it never emits `//v1/...`.
  - Tests pin both contracts: endpoint-from-env is honoured (real exporter layer,
    auth header read from `OTEL_EXPORTER_OTLP_HEADERS`) and an unset endpoint
    stays a true no-op.

  No behaviour change for services that already leave the endpoint unset — they
  just stop attempting (and failing) localhost exports.

### Patch Changes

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

## 0.10.1

### Patch Changes

- d04dc20: Cire: optional guest → OSN/Pulse account linking (backend).

  An invitee can now optionally attach their seat to a real OSN/Pulse account so
  they can see the invitation in Pulse and — within a family group — see other
  invitees' RSVPs. New `guest_account_links` table (per invitee) and
  `/api/account/link` routes: `POST` is the one deliberate dual-credential route
  (guest `cire_session` cookie binds the household, OSN access token names the
  account), `GET`/`DELETE` are guest-only. The POST resolves the OSN profile to
  its account id server-to-server over ARC; account id is S2S-only and never
  returned to clients. Linking is additive and opt-in — when no ARC key is
  configured the endpoint answers 503.

  `@shared/crypto` gains `signArcToken`, a DB-free, metric-free ES256 ARC signer
  on the Worker-safe `/jwk` subpath, so cire/api (Cloudflare Workers) can mint ARC
  tokens without bundling `@osn/db`/`bun:sqlite` or the node OpenTelemetry SDK.
  `createArcToken` now wraps it plus the issuance metric for bun/node services.

  `@shared/observability` adds `osn_account_id` to the log redaction deny-list (the
  new cross-database OSN account principal cire stores).

  Frontend (the guest-site "link my Pulse account" affordance) is deferred.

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

## 0.10.0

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

## 0.9.2

### Patch Changes

- 9f6874b: Add cire_session + cire guest-PII field names to the log redaction
  deny-list. (Accompanies the cire compliance documentation: data-map,
  retention, subprocessors, DSAR, access-control rows, and a guest-data
  DPIA.)

## 0.9.1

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

## 0.9.0

### Minor Changes

- 9de67a2: Pulse: prompt for max event duration + new `maybe_finished` event status.

  Organisers creating an event now see a set of duration presets (1h / 2h / 4h /
  8h / All day) when the end time is left blank, plus a hint that an event
  without an explicit end time will be marked **maybe finished** after 8 hours
  and **automatically closed** after 12 hours. Organisers can manually close an
  event at any time.

  Schema: adds `"maybe_finished"` to the `events.status` enum (pure TS — no SQL
  migration; the column is plain text). The `EventStatus` union in
  `@shared/observability` and the service/route Effect + TypeBox schemas are
  updated in lockstep.

  Server: `deriveStatus` in `pulse/api/src/services/events.ts` now auto-
  transitions ongoing events with no `endTime` to `"maybe_finished"` at 8h past
  `startTime` and to `"finished"` at 12h. Events with an explicit `endTime`
  keep the original single-transition behaviour, and the 48h
  `MAX_EVENT_DURATION_HOURS` cap is enforced on both `POST /events` and
  `PATCH /events/:id` (including patches that change only `startTime` or only
  `endTime`) — rejections return 422 and emit
  `metricEventValidationFailure(op, "duration_exceeds_max")`.

## 0.8.1

### Patch Changes

- ac7312b: Add cross-device login: QR-code mediated session transfer allowing authentication on a new device by scanning a QR code from an already-authenticated device.

## 0.8.0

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

- 31957b4: In-range patch bumps: `drizzle-kit` 0.31.10, `vitest` + `@vitest/coverage-istanbul` 4.1.5, `@elysiajs/cors` 1.4.1, `@opentelemetry/api` 1.9.1, `solid-js` 1.9.12, `@solidjs/router` 0.16.1, `@tailwindcss/vite` + `tailwindcss` 4.2.4, `vite` 8.0.9, `vite-plugin-solid` 2.11.12, `@types/leaflet` 1.9.21. Adds `vite-plugin-solid` to `@osn/client` (the vitest 4.1.5 + vite 8.0.9 combo enforces stricter import-analysis on transitively imported `.tsx` files).

## 0.7.0

### Minor Changes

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

## 0.6.1

### Patch Changes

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

## 0.6.0

### Minor Changes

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

## 0.5.2

### Patch Changes

- 811eda4: feat(auth): out-of-band security-event audit + notification for recovery-code regeneration (M-PK1b)

  - Adds a `security_events` table and inserts an audit row inside the same transaction that regenerates recovery codes. The row captures the UA label + peppered IP hash of the request that triggered it.
  - Sends a best-effort notification email ("Your OSN recovery codes were regenerated") on success. Email failure is logged and reported via metrics but never rolls back the primary action — the audit row is the signal.
  - Exposes `GET /account/security-events` and `POST /account/security-events/:id/ack` (Bearer-authenticated, rate-limited). The list surface only returns unacknowledged rows; ack is idempotent and scoped to the owning account.
  - Adds a `SecurityEventsBanner` component (`@osn/ui/auth`) plus `createSecurityEventsClient` (`@osn/client`) so the Settings surface can render "was this you?" prompts that keep rendering until dismissed — regardless of whether the confirmation email was delivered.
  - New OTel counters + histogram on `osn.auth.security_event.*` (recorded, notified, acknowledged, notify.duration), all with bounded string-literal attributes.
  - Redaction deny-list now covers `securityEventId` / `security_event_id`.

  Unblocks the Phase 5 passkey-primary migration: a stolen access token + inbox hijack can no longer silently burn the account's recovery codes.

## 0.5.1

### Patch Changes

- 58e3e12: Cluster-safe rotated-session store for C2 reuse detection (S-H1 session / P-W1 session). Extracted `RotatedSessionStore` interface with in-memory + Redis-backed impls in `osn/api/src/lib/rotated-session-store.ts`, wired from `osn/api/src/index.ts`. Shipping with `{action, result, backend}`-dimensioned counter + duration histogram (`osn.auth.session.rotated_store.*`) and `RotatedStoreAction`/`RotatedStoreResult`/`RotatedStoreBackend` attribute unions in `@shared/observability`. Fail-open on Redis error so an outage cannot manufacture false-positive family revocations.

## 0.5.0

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

## 0.4.0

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

## 0.3.3

### Patch Changes

- 2d5cce9: HttpOnly cookie sessions (C3), Origin guard (M1), hash magic/OTP tokens (H2/H3), extract shared auth derive (S-M2)

## 0.3.2

### Patch Changes

- 2a7eb82: feat(auth): refresh token rotation (C2), session invalidation on security events (H1), profile endpoints migrated to access token auth (S-H1)

  - **C2**: Refresh token rotation on every `/token` refresh grant. New `familyId` column on `sessions` table groups all tokens in a chain. Replaying a rotated-out token revokes the entire family.
  - **H1**: `invalidateOtherAccountSessions(accountId, keepSessionHash)` revokes all sessions except the caller's on passkey registration.
  - **S-H1**: `/profiles/list`, `/profiles/switch`, `/profiles/create`, `/profiles/delete`, `/profiles/:id/default` authenticate via `Authorization: Bearer <access_token>` instead of `refresh_token` in body.
  - Observability: 4 new session metrics, 3 new spans, `familyId` added to redaction deny-list.

## 0.3.1

### Patch Changes

- 0edef32: Switch OSN access token signing from HS256 to ES256 and expose a JWKS endpoint.

  - `@shared/crypto`: add `thumbprintKid(publicKey)` helper (RFC 7638 SHA-256 thumbprint)
  - `@shared/observability`: add `JwksCacheResult` metric attribute type
  - `@osn/api`: replace `AuthConfig.jwtSecret` with `jwtPrivateKey`, `jwtPublicKey`, `jwtKid`, `jwtPublicKeyJwk`; add `GET /.well-known/jwks.json`; update OIDC discovery with `jwks_uri`; ephemeral key pair in local dev when env vars are unset
  - `@pulse/api`: replace symmetric JWT verification with JWKS-backed ES256 verification; add in-process JWKS key cache with 5-minute TTL and rotation-aware refresh; remove `OSN_JWT_SECRET` dependency

## 0.3.0

### Minor Changes

- 09a2a60: Add four-tier environment model (local/dev/staging/production). Local env gets debug log level and OTP codes printed to terminal; all other environments default to info. Disable SO_REUSEPORT on all servers so stale processes cause EADDRINUSE errors instead of silently intercepting requests. Add email validation message to registration form. Remove Vite devtools plugin.

## 0.2.10

### Patch Changes

- 42589e2: Default log level to debug in dev environment so OTP codes and magic-link URLs are visible without manual OSN_LOG_LEVEL configuration. Tighten OTP/magic-link debug guard from NODE_ENV to OSN_ENV so staging is also excluded.

## 0.2.9

### Patch Changes

- a723923: feat(core): Multi-account P6 — Privacy audit

  - Add `passkeyUserId` column to `accounts` table (random UUID, generated at account creation) to prevent WebAuthn-based profile correlation — passkey registration now uses this opaque ID instead of `accountId` as the WebAuthn `user.id`
  - Add `accountId` / `account_id` to the observability redaction deny-list as defence in depth against log-based correlation
  - Add privacy invariant test suite verifying `accountId` never leaks in API responses, token claims, or profile data
  - Audit confirmed: all route responses, span attributes, metric attributes, and rate limit keys are clean

## 0.2.8

### Patch Changes

- 8137051: feat: Profile CRUD (multi-account P3) — create, delete, set default

  Adds `createProfileService()` with three operations:

  - `createProfile`: creates a new profile under an existing account, enforces `maxProfiles` limit (fixes S-L1), validates handle against both user and org namespaces
  - `deleteProfile`: cascade-deletes all profile-owned data (connections, close friends, blocks, org memberships) in a single transaction, guards against deleting the last profile or org-owning profiles
  - `setDefaultProfile`: changes which profile is the default for token refresh

  Three new REST routes: `POST /profiles/create`, `POST /profiles/delete`, `POST /profiles/:profileId/default` with per-endpoint rate limiting (5/min create+delete, 10/min set-default).

  Observability: `ProfileCrudAction` bounded union, `osn.profile.crud.operations` counter, `osn.profile.crud.duration` histogram, `withProfileCrud` span+metric wrapper.

  Resolves S-L1 (maxProfiles enforcement) and S-L2 (email dedup confirmed clean).

## 0.2.7

### Patch Changes

- 33e6513: Multi-account P2: two-tier token model and profile switching

  Refresh tokens are now scoped to accounts (sub=accountId), access tokens remain scoped to profiles (sub=profileId). This enables profile switching without re-authentication.

  New endpoints:

  - `POST /profiles/switch` — switch to a different profile under the same account
  - `GET /profiles` — list all profiles for the authenticated account

  New service functions: `switchProfile`, `listAccountProfiles`, `verifyRefreshToken`, `findDefaultProfile`.

  New metric: `osn.auth.profile_switch.attempts` with bounded `ProfileSwitchAction` attribute union.

  Breaking: existing refresh tokens (profile-scoped) will fail on refresh — users must re-authenticate once.

## 0.2.6

### Patch Changes

- f5c1780: feat: add multi-account schema foundation (accounts table, userId → profileId rename)

  Introduces the `accounts` table as the authentication principal (login entity) and renames
  `userId` to `profileId` across all packages to establish the many-profiles-per-account model.

  Key changes:

  - New `accounts` table with `id`, `email`, `maxProfiles`
  - `users` table gains `accountId` (FK → accounts) and `isDefault` fields
  - `passkeys` re-parented from users to accounts (`accountId` FK)
  - All `userId` columns/fields renamed to `profileId` across schemas, services, routes, and tests
  - Seed data expanded: 21 accounts, 23 profiles (including 3 multi-account profiles), 2 orgs
  - Registration flow creates account + first profile atomically

## 0.2.5

### Patch Changes

- e2ef57b: Add organisation support with membership and role management

## 0.2.4

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).

## 0.2.3

### Patch Changes

- e8b4f93: Add close friends to the OSN graph properly

  - Add `isCloseFriendOf` and `getCloseFriendsOfBatch` helpers to the graph service
  - Add `GET /graph/close-friends/:handle` status check endpoint
  - Instrument close friend operations with metrics (`osn.graph.close_friend.operations`) and tracing spans
  - Fix `removeConnection` to clean up close-friend entries in both directions (consistency bug)
  - Transaction-wrap `removeConnection` and `blockUser` multi-step mutations
  - Add `close_friends_friend_idx` index on `friend_id` for reverse lookups
  - Clamp `getCloseFriendsOfBatch` input to 1000 items (SQLite variable limit)
  - Sanitize error objects in graph operation log annotations
  - Migrate Pulse graph bridge from raw SQL to service-level `getCloseFriendsOfBatch`
  - Add `GraphCloseFriendAction` attribute type to shared observability

## 0.2.2

### Patch Changes

- f87d7d2: Auth security hardening: per-IP rate limiting on all auth endpoints (S-H1), redirect URI allowlist validation (S-H3), mandatory PKCE at /token (S-H4), legacy unauth'd passkey path removed (S-H5), login OTP attempt limit + unbiased generation + timing-safe comparison (S-M7/M24/M25), dev-log NODE_ENV gating (S-M22), console.\* replaced with Effect.logError. Oxlint no-new warning fixed in @pulse/api. AuthRateLimitedEndpoint type added to @shared/observability.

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

## 0.2.0

### Minor Changes

- cab97ca: Scaffold `@shared/observability` — OSN's single source of truth for logs,
  metrics, and tracing.

  **New package `@shared/observability`** exports:

  - `initObservability(overrides)` — one-shot bootstrap that loads config
    from env vars (`OSN_SERVICE_NAME`, `OSN_ENV`, `OTEL_EXPORTER_OTLP_ENDPOINT`,
    …) and returns a combined Effect Layer wiring up the logger, OTel tracer,
    and metric exporter.
  - **Logger** — Effect `Logger.jsonLogger` in prod, `Logger.prettyLogger()` in
    dev, both wrapped with a deny-list redaction pass that scrubs ~30 known
    secret-bearing keys (`password`, `email`, `token`, `ciphertext`, `ratchetKey`,
    …) from log annotations and errors before serialization. Add new keys to
    `src/logger/redact.ts`; never remove.
  - **Metrics factory** — typed `createCounter<Attrs>`, `createHistogram<Attrs>`,
    `createUpDownCounter<Attrs>`. The `<Attrs>` generic pins allowed attribute
    keys at declaration so TypeScript rejects unbounded values (userId,
    requestId, …) at compile time. Standard latency buckets
    (`LATENCY_BUCKETS_SECONDS`) and byte buckets (`BYTE_BUCKETS`) exported
    for consistency.
  - **HTTP RED metrics** — `http.server.requests`, `http.server.request.duration`,
    `http.server.active_requests` following OTel semantic conventions. Emitted
    automatically by the Elysia plugin; handlers never call these directly.
  - **Tracing layer** — `@effect/opentelemetry` NodeSdk with OTLP trace +
    metric exporters, parent-based trace-id-ratio sampler (1.0 in dev, 0.1
    in prod by default, overridable via `OSN_TRACE_SAMPLE_RATIO`).
  - **W3C propagation helpers** — `injectTraceContext(headers)` and
    `extractTraceContext(headers)` so outbound fetches participate in the
    same trace.
  - **`instrumentedFetch`** — drop-in replacement for `globalThis.fetch` that
    creates a client span, injects `traceparent`, and records status/errors.
    Use for all S2S HTTP calls.
  - **Elysia plugin** `observabilityPlugin({ serviceName })` — wires up per-
    request spans, request ID propagation (`x-request-id`), OTel HTTP semconv
    attributes, and RED metric emission via `onRequest` / `onAfterHandle` /
    `onError` / `onAfterResponse` hooks.
  - **Health routes** — `/health` (liveness; always 200 if the process is up)
    and `/ready` (readiness; takes an optional `probe` function that runs a
    trivial dep check like `SELECT 1`).

  **Metrics conventions** (see `CLAUDE.md` "Observability" section for the
  full rules):

  - Naming: `{namespace}.{domain}.{subject}.{measurement}` (e.g.
    `pulse.events.created`, `osn.auth.login.attempts`, `arc.token.issued`).
  - Every metric declared exactly once in a co-located `metrics.ts` file
    (`pulse/api/src/metrics.ts`, `osn/crypto/src/arc-metrics.ts`, …) via
    typed helpers — raw OTel meter calls are banned.
  - Default resource attributes (`service.name`, `service.namespace`,
    `service.version`, `service.instance.id`, `deployment.environment`) are
    applied automatically by the SDK init; never set per-metric.
  - Per-metric attribute values must be bounded string-literal unions
    (`"ok" | "error" | "rate_limited"`), never `string`.

  **Wired into `@pulse/api`**:

  - Elysia plugin and health routes active in `src/index.ts`.
  - `src/metrics.ts` defines Pulse domain metrics (`pulse.events.created`,
    `pulse.events.updated`, `pulse.events.deleted`, `pulse.events.listed`,
    `pulse.events.create.duration`, `pulse.events.status_transitions`,
    `pulse.events.validation.failures`) via typed counters.
  - `src/services/events.ts` is instrumented: every service function is
    wrapped in `Effect.withSpan("events.<op>")`, and domain counters fire
    on success/error paths.

  **Wired into `@osn/crypto`**:

  - New `src/arc-metrics.ts` with typed ARC counters (`arc.token.issued`,
    `arc.token.verification`, `arc.token.cache.hits`/`misses`,
    `arc.token.public_key.cache.hits`/`misses`).
  - `createArcToken`, `verifyArcToken`, `getOrCreateArcToken`, and
    `resolvePublicKey` now emit metrics on the happy path and classify
    verification failures into the bounded `ArcVerifyResult` union
    (`ok | expired | bad_signature | unknown_issuer | scope_denied |
    audience_mismatch | malformed`).

  **Out of scope for this PR** (deliberately): wiring into `@osn/app` and
  `@osn/core` (tracked as follow-ups), WebSocket instrumentation, dashboards
  and alert rules, migration of stray `console.*` calls in auth routes
  (tracked separately as S-L8).

  30 new tests across redaction, config parsing, trace propagation, health
  routes, and the metrics factory. Full monorepo test suite passes (390+
  tests).
