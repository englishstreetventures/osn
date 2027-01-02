# @osn/client

## 5.7.3

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 5.7.2

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0

## 5.7.1

### Patch Changes

- 7de8190: Signing in to one of our own apps through Musubi goes straight to the app when there is no profile to choose. The passkey, the sign-up or "Keep my account" is the last thing to press. The app's name stays on screen until it opens. Other companies' apps still show "Allow". The Privacy Notice and the terms say which apps ask, what our own receive and what turning one off does. Once a person refuses an app, nothing is approved without a new press.

## 5.7.0

### Minor Changes

- a0d8ccf: Signing in to an app with several profiles asks which one to use. `/authorize` lists the profiles, with the main one marked and, when the app is already on for two or more, "Show other profiles" for the rest; Continue goes straight to the app when it needs no consent. `GET /authorize/context` answers with `mainProfileId`, `chooseProfile` and `readyProfileIds`, and `POST /authorize/decision` takes `consentShown` and refuses with `consent_required` when a consent screen is needed after all. Settings' Connected apps lists each profile's apps under that profile.

## 5.6.0

### Minor Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

## 5.5.0

### Minor Changes

- 2c307d0: An account's oldest profile is its main profile, for good. Musubi marks it "Main profile" in Settings and in the account menu, and lists it first. No one can change which profile is main, and no one can delete a single profile for now: the Delete button is gone, `POST /profiles/:profileId/default` is removed, and `POST /profiles/delete` answers 409 `profile_delete_unavailable`. `GET /profiles/list` names the main profile as `mainProfileId`, and `@osn/client` exposes it. When an operator's replay after a database restore deletes a profile again, the profile's app consents and authorization codes go with it, and Cire deletes the guest links it made. If the account's consent to Cire named that profile, Cire also signs out the account's other profiles. A new profile is always younger than every other on its account, and creates sent together never take an account past its profile cap. When a profile is deleted while an app signs in as it, `GET /authorize` answers as for the account's current consent, or for none, and `POST /authorize/decision` answers 400 `invalid_request`. Cire refuses a revoke that names both an account and what becomes of a profile's guest links with 400 `invalid_request`.

## 5.4.3

### Patch Changes

- 44e82bf: The OSN client, the auth UI and Musubi read time through `@shared/temporal` instead of `Date`. Every label, stored value and expiry reads the same as before. The sign-up form, now a chunk of its own that signing in does not download, the security settings and the account deletion window load the Temporal polyfill, about 19 KB gzip; no other screen does. `@shared/temporal` gains `localTimeZone()`, which answers `UTC` where a browser cannot name its zone, and `@shared/temporal/iso`, which turns ISO text into epoch milliseconds and back without the polyfill.
- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0

## 5.4.2

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.

## 5.4.1

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.

## 5.4.0

### Minor Changes

- 9c5eccf: Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.

## 5.3.1

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.

## 5.3.0

### Minor Changes

- 914df0d: The organisation client drops `addMember` and gains `invite`, `listInvites`, `withdrawInvite`, `acceptInvite`, `declineInvite`, `leave` and `offerOwnership`. `listMyOrgs` answers `{ organisations, invites }`, `getOrg` carries the standing ownership offer for its owner as `offer`, `offerOwnership` answers `{ ok, offer }`, and `AccountDeletionPreview` carries `pending_invites`.

## 5.2.0

### Minor Changes

- d2a9e58: On Solid 2. `AuthProvider`'s `session` is an accessor, not a resource: `undefined` until the first load answers (it never suspends, so a page outside any `<Loading>` draws signed out meanwhile), `null` signed out, and a read after a failed load throws that failure. The new `sessionError` accessor says why the last load failed without throwing. `profiles` is an accessor too, and `isPending(profiles)` is true while `refetchProfiles` is out. `AuthContext` defaults to `null`.

## 5.1.4

### Patch Changes

- df6ab6c: Delete prose comments under landmines-style/no-comments; test environments come from file names.

## 5.1.3

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 5.1.2

### Patch Changes

- 27c165c: `createProfile` in `@osn/client/solid` lists the account's profiles again when osn-api refuses the create at the account's cap (`profile_limit_reached`), then rejects with the same error. A page whose list was read before the account reached its cap, in another tab or on another device, stops offering "Add a profile" while the create sheet is still open. Any other refusal lists nothing. Musubi's `DESIGN.md` says the refusal reads the list again.

## 5.1.1

### Patch Changes

- 16d3b12: A profile create past the account's cap says so. `POST /profiles/create` answers an account at its cap with `400 { error: "profile_limit_reached" }`, for any well-formed, unreserved handle and valid display name; every other `400` from the route stays `invalid_request`. `@osn/client` adds the code to `OsnApiErrorCode` with the sentence "You've reached this account's limit of profiles.". `@osn/auth-ui`'s `CreateProfileForm` shows the sentence without marking the handle invalid. Musubi's `DESIGN.md` describes the sheet's refusal.

## 5.1.0

### Minor Changes

- 1619320: A profile's display name can be changed from Musubi's Settings, and every route that takes one holds it to one rule.

  - `@osn/api`: `PATCH /profiles/:profileId` with `{ display_name }` changes the display name of a profile of the caller's account and answers `{ profile }` as it now stands. Another account's profile and one that does not exist both get `400 invalid_request`, as does one whose account's deletion begins while the request runs; a token of an account whose deletion is already pending gets `401`. It is rate limited per IP, ten a minute. Profile create, the new route and sign-up's `/register/begin` refuse a display name over 100 characters with `422`, and one that holds a hidden or control character, stacks eight or more marks on a letter or shows nothing with `400`, and store it trimmed, with none for a name of spaces.
  - `@osn/client`: `updateProfile(profileId, { displayName })` on the auth service, and on `useAuth()`, which writes the answer into `profiles()` in place, keeping the cap; a list that was out when a rename landed is listed again rather than shown. `DISPLAY_NAME_MAX_LENGTH` is the bound.
  - `@musubi/social`: "Edit name" on Settings' Profile tab changes the display name in place; the new name shows at once in the card, the account menu and the profile list.
  - `@shared/observability`: `ProfileCrudAction` gains `"update"` and `AuthRateLimitedEndpoint` gains `"profile_update"`.
  - `@tools/lab`: the auth-ui stories' auth values carry `updateProfile`.

## 5.0.0

### Major Changes

- a701bf3: An account at its profile cap is no longer offered "Add a profile".

  - `@osn/api`: `GET /profiles/list` answers `maxProfiles`, the most profiles the account may hold (`accounts.maxProfiles`), beside `profiles`.
  - `@osn/client`: `listProfiles()` now resolves to a `ProfileList`, `{ profiles, maxProfiles }`, where it resolved to the array; `maxProfiles` is `null` when the answer names none. `useAuth()` gains `maxProfiles()`, the cap the list on screen came with.
  - `@musubi/social`: at the cap, the account menu's "Add a profile" gives way to a row that cannot be chosen, and Settings' button to a line, both saying "You've reached this account's limit of N profiles."
  - `@tools/lab`: the auth-ui stories' auth values carry `maxProfiles`.

## 4.11.1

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

## 4.11.0

### Minor Changes

- cb59a35: The Security tab of Settings dates each session by when its device signed in and when it was last used: "Signed in 3 days ago at 9:12 AM", "Last used yesterday at 10:47 PM". The time, in the reader's own clock and without seconds, follows the day words while they name one day; from a week back the day words stand alone ("2 weeks ago"). A session with no recorded use reads "Never used".

  `GET /sessions` returns `signedInAt` in place of `createdAt`: when the device signed in, kept across every renewal (`coalesce(authenticated_at, created_at)`), and lists only unexpired sessions. `@osn/client`'s `SessionSummary` carries the same field. A list without it draws the row's "Last used" line alone. The account export's `sessions` records gain the same `signedInAt`.

## 4.10.0

### Minor Changes

- bb0450c: The Security tab of Settings lists the account's sessions after Recovery codes. This device's row is tagged "This device" and has no Sign out; another device's Sign out acts at once on the handle its row was drawn with; "Sign out everywhere else" asks first in a confirm sheet instead of the browser's dialog. The list reads through Musubi's page cache, and a passkey added or removed on the tab reads it again.

  The security-event banner gives every kind of event osn-api records a headline of its own, in plain words, links to the host's security settings (`securityHref`), and keeps on show any event an acknowledgement left. `@osn/client` lists every security-event kind (`SECURITY_EVENT_KIND_VALUES`), held equal to `@shared/observability`'s by a contract test, and `logout()` resolves whether osn-api cleared the session.

  The account menu says "Sign out", and signing out says how it went in one toast. The recovery-codes notice email points at Settings, under Security.

## 4.9.1

### Patch Changes

- df4fda0: `/authorize` is finished. Every Cancel declines the request through `POST /authorize/decline`, so a person signed out can say no from the sign-in screen and nobody is asked to sign in only to refuse. Allow reads "Allowing…" and Cancel "Cancelling…" while they wait. A request that has been used or has expired ends on one sentence, "This request has already been used or has expired.", on a card with a way to Musubi and no retry. Each screen names its browser tab. "Terms" and "Privacy" sit at the foot of every `/authorize` screen and of the rail.

  osn-api's page for an `/authorize` it cannot hand over now wears Musubi's colours and type, says what went wrong without printing the error code, and is served with a policy that allows only its own inline style.

## 4.9.0

### Minor Changes

- a4ca4f7: `POST /login/recovery/end` ends a restricted session by its own access token: it deletes the restricted sessions of the family the token's `osn_sid` names, live or renewed since, and clears the session cookie and its marker only when the cookie names that family. It answers 204 whatever it finds, and has its own per-IP limit of 10 a minute. `@osn/client`'s `RecoveryClient` gains `endRecoverySession({ accessToken })`. `RecoveryLoginForm` sends it whenever it lets a held session go without a passkey: Leave, Start again, the timed-out screen, the form unmounting, and a recovery answer that lands after the form has gone. `@shared/observability` adds the `recovery_end` rate-limited endpoint, the `end_recovery` session action and `RecoverySessionEndResult`, counted as `osn.auth.recovery.session_end`. The lab's recovery stubs carry the new method.

## 4.8.1

### Patch Changes

- 92a3716: An ordinary session counts only on an account that holds a passkey or has a deletion job. On any other account, `POST /token` refuses to renew it (`400 invalid_grant`, marker retracted), `GET /authorize`, its context and its decision read it as signed out, and `POST /profiles/switch` and a cross-device approval refuse it with `409 session_stale`, minting nothing. The check reads in the statement that already reads the session, and the `/token` grant's compare-and-swap holds it again, so a deletion cancelled mid-grant fails the grant as a rotation race; it never deletes the row. An ordinary session enrols the account's first passkey behind a `passkey_register` step-up, stamped by it, except within 72 hours of a recovery, when it needs none and is stamped `recovery`; a sign-up's or a recovery's restricted session is unchanged. The dev sign-in gives its principal a passkey that no authenticator holds, and answers 500 `provisioning_failed` when it cannot. New counter `osn.auth.session.passkeyless_refused{reader}`. `@osn/client`'s `registerBegin` doc says every passkey from a signed-in session takes a step-up.

## 4.8.0

### Minor Changes

- e393eb0: A sign-up's session is restricted until the new account has its first passkey. The completing status poll now issues a session whose access tokens carry `osn-recovery`, so only `/passkey/register/*` accepts them; its cookie is no signed-in session to `/authorize` or to a `/token` grant for anything but its own rotation, and it lives 15 minutes. Its row records `signup`, which takes nobody past the step-up gate and stamps the first passkey `webauthn`. Enrolling lifts the restriction in the batch that inserts the passkey, so the two commit together, and the sign-up funnel counts the first passkey as its `passkey_enroll` step. `/passkey/register/begin` and `/complete` answer 401 to a restricted token whose session a passkey has already lifted, so a tab that missed the answer renews into the ordinary session. Migration `20261126014432_end_passkeyless_sessions` ends the ordinary sessions of accounts made before this that never added a passkey, sparing restricted sessions and any account with a deletion job; those people come back through the emailed recovery link. Migration `20261126022912_sessions_restriction_known` adds two triggers that refuse a session row whose `restricted_amr` is not `webauthn`, `otp`, `totp` or `signup`, or is set while `restricted_until` is NULL. `@osn/client` exports `isRestrictedToken`, and its cold start publishes no session for a restricted cookie.

## 4.7.0

### Minor Changes

- b8fc725: Musubi chooses profiles, draws avatars and offers organisation actions in one way each.

  - `/authorize` is one layout. Every screen that decides leads with the app's client card, the picker included. Its heading is an `AuthHeader` `h2`. One notice slot sits directly above the actions. The actions are one full-width column, with Cancel `secondary` and last. The account screen and the picker choose a profile with the new `ProfileChoice`: radios in bordered rows, the chosen one edged in ink. The picker leaves only on Continue. Allow is offered only while the profile it would post is on screen, and a choice made for one account never stands for another.
  - The account menu is the profile switcher. Each profile is a `menuitemradio` row, the active one checked. Choosing another switches to it, and every row is held while the switch runs. The "Switch profile" dialog is gone, and so is `ResponsiveDialogContent`'s `width` prop.
  - `ProfileAvatar` and `OrgAvatar` draw every avatar. A person's is a circle and an organisation's a square with 8px corners. Each shows the picture or the initials, never both, and one rule makes the initials. The account menu's 20px circle shows the first initial alone, since two at 12px overflow it.
  - `GET /organisations/:handle` answers the caller's own standing, `caller: { role, owner } | null`, and `@osn/client`'s `getOrg` types it. An organisation's page offers Edit to an admin and Delete to the owner. It offers Remove on a member's row to an admin, and on an admin's row too to the owner, never on the reader's own row. A reader whose standing is unknown is offered nothing. A read of the standing that fails, a defect included, is logged and answers `null`.
  - `@osn/auth-ui`: comments and `DESIGN.md` name the account menu as Musubi's switcher, and `AuthHeader`'s comment gives what `/authorize` loads for its dialog module, measured from `vite build`.

## 4.6.0

### Minor Changes

- c266b7f: Removing an app's data takes a passkey. `pulse_app_delete` and `zap_app_delete` at `/internal/step-up/verify`, and `cire_app_delete` at `POST /step-up/requests/:id/confirm`, now admit a passkey step-up alone (`appDeleteAllowedAmr`, fixed in `context.ts`), and a passkey added by an emailed link, an authenticator code or recovery only once it is 72 hours old. The confirm route answers a passkey inside that hold `403 { error: "passkey_held", hold_ends_at }`; `createAppStepUpClient().confirm` resolves it as `{ status: "held", holdEndsAt }`.

  `StepUpDialog` offers the passkey alone for the three purposes. Musubi's confirm page always tells a person with no such passkey to add one in Settings and start again from the app in 3 days, and names the day and time a held passkey's hold ends.

  Every passkey enrolled from a restricted recovery session is stamped `recovery`, and so is an account's first passkey enrolled within 72 hours of any recovery, so it waits out the same hold; a first passkey from sign-up stays `webauthn`.

  `osn.auth.step_up.verified` gains a bounded `purpose` attribute, and `osn.auth.recovery.cooldown` an `app_delete_refused` outcome.

  The lab's `osn/auth-ui/StepUpDialog/AppDataRemoval` story shows the sheet for removing an app's data, and the playground offers `cire_app_delete`.

## 4.5.0

### Minor Changes

- 91b32ae: Musubi's Settings › Connected apps links an app's own screen for removing a person's data from it, as "Remove my data from <app>". `oauth_clients` gains a nullable `manage_data_url` that only an operator sets (migration `20261119150713_oauth_clients_manage_data_url`). `GET /oidc/connections` answers it as `manageDataUrl` only while it passes a read rule in `osn/api/src/services/auth/client-links.ts`: at most 512 characters, canonical, no user name or password, `https:` (or `http:` to localhost), on the origin of a registered redirect URI or of the app origin osn-api's deployment pins to the client (`CIRE_ORGANISER_ORIGIN` for `CIRE_OIDC_CLIENT_ID`), and never for a disabled client; a refused value counts on the new `osn.oidc.manage_data_link.refused`, and a client whose stored `redirect_uris` is no JSON list refuses only its own link. `@osn/client`'s `OidcConnection` carries `manageDataUrl`. Musubi draws the link on its own line in the app's row, through `followableLink`, in a new tab; the page cache records each Connected apps row's kind so the placeholder keeps each row's height. The musubi stack's dev seed sets cire's link to the organiser portal's `/#/remove-data`. Account erasure keeps the time an owner disabled their client, where it had one.

## 4.4.1

### Patch Changes

- 80aa052: Tests only: 56 cases go that another `@osn/client` case was seen to fail for under a hand break of the source line each guarded, reached through the same method. The token grant's retry pauses run on a faked clock, so the suite takes about 0.65 s instead of 2.1 s, and the cases whose names claimed a check they could not make now make it. No source changes.

## 4.4.0

### Minor Changes

- 9c94043: `/authorize` parks a sign-in from an app by an account whose deletion is pending for Musubi's page, and `GET /authorize/context` says `pendingDeletion: true`, so the page can show the deletion screen. The app hears nothing until the person acts: going back sends the refusal a Cancel sends, and keeping the account lets them approve the same request. `prompt=none` answers as for a browser with no session. An approval from such an account is refused with `access_denied` before the request is spent. `@osn/client`'s authorize client reads `pendingDeletion`, names `access_denied`, and gains `decline(requestId)`; its Solid `AuthProvider` takes `listProfiles={false}` for a screen that shows no profile.

  Musubi's `/authorize` shows such an account the deletion screen under the app's card: the day the account is deleted, Keep my account, Download my data, Back to the app and Sign out, with a line saying the person is not signed in to the app. After a keep the page goes on to consent for the same request; if the request has expired by then, it says the account is back and to start again from the app. If the screen's code fails to load, the page still offers Back to the app.

## 4.3.0

### Minor Changes

- 5742a4e: An app whose own pages cannot run a step-up asks for one through Musubi: an app step-up request. osn-api adds the purpose `cire_app_delete` (spent by `cire-api` alone), `POST /internal/step-up/requests` to begin a request bound to the hash of a secret the app's cookie holds in the asking browser, `GET /step-up/requests/:id` and `POST /step-up/requests/:id/confirm` for Musubi's confirm page, and a request form of `/internal/step-up/verify` that spends nothing and answers the account and every profile of it. The return address is pinned to `CIRE_ORGANISER_ORIGIN`, which the musubi stack sets. `@osn/client` adds `createAppStepUpClient`; `@osn/auth-ui`'s step-up sheet offers its three factors for the new purpose. Musubi adds `/confirm/:requestId`, and follows an app's `http:` link to this machine, which osn-api forwards from a local run only. New counter `osn.auth.app_step_up.requests`; two step-up limiters join the rate-limit endpoint list. The musubi stack registers cire-api's dev key with `step-up:verify`.

## 4.2.0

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

## 4.1.2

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

## 4.1.1

### Patch Changes

- 4deee2c: `POST /profiles/delete` answers with `default_profile_id`, the account's default profile once the deleted one is gone; when the deleted profile was the default, or the account had none, the oldest remaining profile becomes the default. A delete removes nothing when its profile is the account's last at the moment it writes, and an account keeps exactly one default whichever profile write lands first; `POST /profiles/:profileId/default` answers `400` when the profile is gone by the time it writes. `POST /token` refuses an empty or malformed `profile_id` as it refuses a profile the account does not own, before it reads the cookie, and counts it as `validation_error` on `osn.auth.token.refresh`. The dev-tier sign-in puts its fixed profile back as a plain profile where its account already has a default. `@osn/db` adds a partial unique index, `users_one_default_per_account`; its migration first leaves each account exactly one default, its oldest. The local seed leaves a seeded default plain where its account already has another; new export `seedProfileRows`. `@osn/client` names a profile in every `POST /token` grant from a page that holds an account: deleting the active profile makes active a profile the page holds a token for, or else that default, and an answer that names none leaves the deleted profile active, whose next grant is refused. A token a renewal or a switch brings back for a profile the page has deleted is not kept. New export: `decodeDeleteProfileResponse`.

## 4.1.0

### Minor Changes

- 582649a: Account deletion reaches every app through one contract. `GET /account/deletion-preview` asks each app (`POST /internal/account-deletion-preview`) what it holds beside the organisations the account owns, and names any app it could not check; `DELETE /account` takes `delete_everything`, answers 409 `could_not_check` while an app cannot be asked and 409 `stale_choices` for an answer to an app action the fresh preview does not list, and stores app answers on the job. Once the window has passed, the fan-out sends every app (`POST /internal/account-deleted`) the person's answers to its actions and the delete-everything flag, and their email address only to an app whose entry says it receives it (neither Pulse nor Zap), for every account, a job written with the old `-1` marks included, and stores what each app kept in `deletion_jobs.app_outcomes`. The preview and the session end carry no account id. The fan-out reads each job once, marks a skipped app in its claim, counts an app done only when its own write set the mark, and stamps any job whose fan-out fails (`fanout_failed_at`), which is then read after the others. A deletion of everything stores no answers, and two triggers on `deletion_jobs` refuse the pair; the preview and erasure timeouts are part of the deletion's app settings; `OSN_DELETION_FANOUT_MAX_JOBS` caps the jobs and hard deletes per run; an app is skipped only on a local run without its URL or where `OSN_DELETION_ABSENT_APPS` declares it, a deployed tier with neither holds the deletion, and an app URL that is not `https:` (or, locally, `http:` to a loopback host) fails the boot. The soft delete ends the person's Pulse web sessions. `osn.account.deletion.fanout_oldest_age` records each app's oldest unfinished job.

  osn-api publishes each isolate's outbound ARC public key in `arc_outbound_keys` and serves the set at `GET /.well-known/arc-jwks.json`; the registration it pushed to each app is gone. Each call signs with the key it published, and concurrent first calls share one write of it. A deployed osn-api needs `INTERNAL_SERVICE_SECRET`; when it is at least 32 characters long, a key derived from it MACs the outbound key ids. `@osn/client`'s deletion preview carries each app's actions and `could_not_check`, and `deleteAccount` takes `deleteEverything`.

## 4.0.1

### Patch Changes

- 9172b9c: `POST /token` mints for a named `profile_id` only when the session's account owns it, and answers any other named profile with `400 invalid_grant` before it mints or rotates anything; the client ends the session on that answer. A grant naming no profile mints for the default profile. `@osn/client` changes only comments.

## 4.0.0

### Major Changes

- 3437d4a: `cancelAccountDeletion` now takes `{ stepUpToken }`, a step-up token for the new purpose `account_restore`, and sends it as `step_up_token`: `POST /account/restore` refuses a cancel without one. Any live session of the account may call it. `StepUpPurpose` gains `account_restore`.

  `deleteAccount` takes optional `choices` (`{ action, choice, successorProfileId? }`), the answers to the open actions the new `getAccountDeletionPreview` lists: each organisation a profile of the account owns, who would take it over, and the choices it allows. New types `AccountDeletionChoice`, `AccountDeletionOpenAction` and `AccountDeletionPreview`.

## 3.5.0

### Minor Changes

- 0d8f467: Starting a Musubi sign-up again for the same address from a new tab of the same browser, or after closing the waiting tab, mails the link at once. `@osn/api`'s `POST /register/begin` answers a `retireSecret` beside the claim secret, for a free, taken or held address alike, stored only as a SHA-256 hash. It can only end its request: no status poll, Resend, candidates read or confirm accepts it. Begin's `previous` is `{ requestId, retireSecret }`, never the claim secret, and it retires the earlier request only when that request is for the address this begin is for; a wrong secret, the claim secret, an unknown request or another address retires nothing, at the same one store read and with the same answer. `@osn/client`'s `BegunRegistration` carries `retireSecret`, `PreviousRegistration` is `{ requestId, retireSecret }`, and the status poll and Resend take a `RegistrationClaim`. `@osn/auth-ui`'s `Register` keeps the claim secret in the tab's `sessionStorage` as before, and shares the live request's id, retire secret and expiry with the browser's other tabs in `localStorage` (`osn.signup.live`), nothing about the address; a tab that begins sends it as `previous`. The tab's own left request (`osn.signup.previous`, in its `sessionStorage`) carries the retire secret and the address it was for, and is sent first for that address. The entry goes when its request ends or expires, and no tab removes another tab's entry; a begin refused with a 4xx other than 429 is not sent with the same `previous` again. Only sign-up's requests carry a retire secret. `@shared/observability` redacts `retireSecret` in logs.

## 3.4.2

### Patch Changes

- fe8f780: `describeAuthError(err, "code")` gives its own sentence for a call that got no answer (status `0`): "We couldn't connect. Check your connection, then try again with a new code." The server may have taken the code before the answer was lost, and it refuses the same code again as a replay that counts toward the lockout. `StepUpDialog` empties its code boxes on such a failure, the step-up deadline included, so a second Confirm sends nothing until a new code is typed.
- fe8f780: Every `StepUpClient` call now ends at `STEP_UP_DEADLINE_MS` (15 s, exported) while the page is in the foreground: the token renewal `authFetch` makes first, the request, its 401 retry and the body read included. A call still waiting at the deadline is aborted and rejects with a `StepUpError` at status `0`, which `describeAuthError` reads as the connection sentence, so a step-up screen that holds its ways out while a call runs gets them back. A normal answer, a refusal and a session rejection are unchanged.

## 3.4.1

### Patch Changes

- 45c409b: `@osn/api` answers the tab that began a sign-up, recovery or email change alike whatever the link's reader does: a decline, a wrong number, or a right one the account's lockout refuses ends the request (`declined` or `ended`) and keeps it until its expiry, its poll answering `pending` with the number and its Resend `sent` with nothing mailed, as for an address nobody was mailed; wrong link secrets there no longer end the request, and every one past the fifth is refused unread. A begin's first sign-up link counts against a per-mailbox restart window (ten an hour, `registration_restart`) when the begin carried `previous` or a sign-up to the mailbox was declined in the hour before; a plain first begin always mails. Step-up writes a `step_up_link_declined` security event on a decline and a `step_up_link_lockout` event when wrong numbers lock its links, with the `osn.auth.step_up.lockout` counter. Recovery's per-address link allowance keys an IPv6 client by its /64. `@shared/rate-limit` adds `clientNetwork`. `@shared/observability` adds the two event kinds. `@osn/auth-ui`'s waiting screen's way back reads "Start again" from the first moment, the link page's refusal and "Cancelled" copy sends a sign-up, recovery or email change back to it, and the security banner names a turned-down step-up request; `@osn/client` knows the kind. `@musubi/social`'s layout test and `@tools/lab`'s story name "Start again".

## 3.4.0

### Minor Changes

- f052448: Step-up and email change confirm by an emailed link in place of the six-digit code. `POST /step-up/email/begin` (Bearer, `{ purpose }`) mails a link to the account's own address for that one purpose and answers a request id, a claim secret and a number; whoever opens the link types the number, and the tab that began, signed in as the same account, polls `POST /step-up/email/:requestId/status` and gets a step-up token for that purpose, once (`amr: ["otp"]`, the emailed factor, so never accepted at `passkey_delete`). `POST /account/email/begin` mails a link to the new address and answers the same shape whether or not another account holds it; its status answers `confirmed` once the link is picked, and `POST /account/email/:requestId/complete` with a step-up token for `email_change` moves the account and revokes its other sessions. `/step-up/otp/*` and `/account/email/complete` are gone, with the code store, templates and dev log line.

  `@osn/api` counts wrong typed step-up numbers on a per-account lockout (five in 15 minutes: no step-up link mailed, a right number refused), counts wrong email-change picks on the per-address link lockout sign-up uses, caps step-up links at 10 a day per account and Resends of both at 3 a day per mailbox (`+tag` and Gmail dots folded). `@osn/client` replaces `otpBegin`/`otpComplete` with `emailBegin`, `emailStatus` and `emailResend`, and gives the account client `changeEmailStatus`, `changeEmailResend` and a request-based `changeEmailComplete`; `emailLinkPurpose` knows step-up and email-change links. `@osn/auth-ui`'s `StepUpDialog` offers "Use email instead" under the passkey and waits on the link with `CheckEmailView` (no purpose, no email factor); `ChangeEmailForm` waits on the new address's link, then steps up and completes. `@musubi/social` asks for the number typed on a step-up link's page. `@shared/email` replaces `otp-step-up` and `otp-email-change` with `link-step-up` and `link-email-change`. `@shared/observability` adds the two flows, their routes and the `resend` steps. `@osn/db` updates a schema comment.

## 3.3.0

### Minor Changes

- 0821963: Sign-up can accept a browser Email Verification API token, behind the osn-api flag `OSN_EMAIL_VERIFICATION_API` (off unless it reads true). With it on, `POST /register/email-verification-nonce` hands the sign-up form a nonce, `Register` adds the hidden `email-verification-token` field, and a begin whose token verifies confirms a free address at once: no email, no number to match, and the first status poll makes the account before the passkey step. A taken or held address, and every token that fails a check, takes the emailed link path unchanged. `@osn/client` gains `emailVerificationNonce()` and the begin fields `emailVerificationToken` and `nonceSecret`; `@shared/observability` gains `EmailVerificationTokenOutcome` and redacts both fields.

## 3.2.0

### Minor Changes

- cbd32bd: Email account recovery uses an emailed link in place of the six-digit code. `POST /login/recovery/email/begin` answers every address alike with a request id, a claim secret and a pairing number (202), and mails `<frontend origin>/verify/<request id>#<link secret>` to an account's address. Whoever opens the link types the number the waiting screen shows (a blind guess is right 1 time in 100; a wrong number ends the request) or turns it down; confirming signs nobody in. The tab that began polls `POST /login/recovery/email/:requestId/status` with its claim secret and gets the restricted recovery session (passkey enrolment only), once; `POST /login/recovery/email/:requestId/resend` sends another link for the same request. `/login/recovery/email/complete` is gone.

  `@osn/api` gives each emailed-link flow a pairing mode (sign-up picks among five candidates; recovery types the number), refuses a malformed pick like any other refusal, counts wrong typed numbers on the account's recovery lockout (five in 15 minutes) and wrong link secrets only on their request, records a `recovery_link_declined` security event, and caps recovery links at 3 a day per account and client address, 3 Resends a day per account and 20 links a day per account in all; the pending recovery-code store and its cap go. `@osn/client` replaces `emailRecoveryComplete` with `emailRecoveryStatus` and `emailRecoveryResend`, all sent through `reach` so `describeAuthError` reads what they throw, `emailRecoveryBegin` answers the request, and `emailLinkPurpose` knows recovery links. `@osn/auth-ui`'s `RecoveryLoginForm` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (never the number), and `@osn/auth-ui/pending-recovery` exports `hasPendingRecovery`, with no component in it, so a page can ask without loading `SignIn`; `SignIn` opens on its recovery view when one is pending; `createLinkPoll` is the shared poll loop; `SignIn` and `RecoveryLoginForm` ask phones not to capitalise a typed identifier (`autocapitalize="none"`); the security banner names a turned-down recovery request. `@musubi/social` reopens sign-in for a pending recovery and asks for the number typed on a recovery link's page. `@shared/email` replaces `otp-recovery` with `link-recovery`. `@shared/observability` adds the recovery flow, its routes, the `email_resend` step and the `recovery_link_declined` event kind.

- 9d193fe: Sign-up proves the address with an emailed link in place of the six-digit code. `POST /register/begin` answers a request id, a claim secret and a pairing number, and mails `<frontend origin>/verify/<request id>#<link secret>`; the link's page reads the candidates (`POST /email-link/:requestId/candidates`) and confirms (`POST /email-link/:requestId/confirm`) with the number picked, since the confirm step requires the number shown on the waiting screen; "I didn't ask for this" ends the request and answers `declined`, again when repeated. Confirming never signs anyone in: the tab that began polls `POST /register/:requestId/status` with its claim secret, which answers the number while it waits, and gets the account and session once; `POST /register/:requestId/resend` sends another link for the same request. `/register/complete` is gone.

  `@osn/api` adds the shared email-link challenge for every flow that emails a link, the `email_link` ceremony store, the `registration_link_lockout` counter, keyed on the address as typed (lowercased), and the `registrationSendCap` limiter, keyed on the address's mailbox key (`mailboxKey`: `+tag` cut, Gmail dots dropped), which feeds no stored or mailed address. `POST /register/begin` holds `previous` to the request-id and secret patterns the status and resend routes use. A begin for an address another live sign-up holds sends nothing; its Resend parks the sign-up and sends the link once that sign-up has ended, unless an account has the address or the handle by then: every sign-up link's send checks both first. `@osn/client` replaces `completeRegistration` with `registrationStatus` and `resendRegistrationLink`, and adds `createEmailLinkClient` and `emailLinkPurpose`. `@osn/auth-ui`'s `Register` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (the number is never stored; the first poll after a reload brings it back), and `@osn/auth-ui/pending-sign-up` exports `hasPendingSignUp`, with no component in it, so a page can ask without loading `Register`. `@musubi/social` serves the link's page at `/verify/:requestId` with `ConfirmLinkPage`. `@shared/email` replaces `otp-registration` with `link-registration`. `@shared/observability` adds the email-link metric attributes and redacts the link and claim secrets and the pairing values. `@osn/client`'s `EmailLinkError` is an `OsnApiError`, and the link calls and the status poll send through `reach`, so `describeAuthError` reads what they throw. `registerProfile` stores the address lower-cased. `@musubi/social`'s Try again on a failed `/authorize` or `/verify/:requestId` card is busy while it reads again.

## 3.1.1

### Patch Changes

- bc18a2b: A late answer for a session that was replaced or ended no longer changes the page's session; such calls reject with `AuthExpiredError`, and a refused `refreshSession` ends the session.

## 3.1.0

### Minor Changes

- e71aee5: Errors read as plain sentences, in the place they are about.

  - `@osn/auth-ui`: every view shows a sentence from `describeAuthError` or `describePasskeyError`, never an error's own text, in an inline danger `Notice` with `role="alert"` — under the field it is about (tied by `aria-describedby`, `aria-invalid` only when the input was refused) or above the action it follows. No error toasts. `SignIn`'s passkey error carries "Lost your passkey?"; `Register`'s age hint reads "You must be 13 or older to create an account."; `TurnstileWidget` says "Reload and try again". A failed passkey, authenticator or session list says it didn't load, with Try again, instead of throwing. Every call that spends a Turnstile token asks for a fresh one when it is refused. `Register` drops a spent token with its widget instead of running a challenge nobody uses, and its code step mounts a widget of its own for "Resend code" once the countdown ends. `ChangeEmailForm` and `StepUpDialog` group each field under a `Label`, and their raw inputs turn red when refused. `InlineAction` draws Button's focus ring. `SecurityEventsBanner`'s error line sits above its box, on the page.
  - `@osn/client`: `useAuth()` gains `profilesError` and `refetchProfiles`. A profile list that fails keeps the last list instead of throwing on read; when no session exists any longer, however it went, the list and its error go, and one that settles after that is dropped. Adopting a first session lists the profiles once, not twice; adopting one over another drops the old account's list first. The provider treats a session that failed to load as none, so reading it throws nowhere inside the provider.
  - `@musubi/social`: the shell says "You've been signed out." with Sign in when the session ends, and "Your profiles didn't load." with Try again when the list fails. A page that throws while rendering shows "This page didn't load." with Try again inside the shell instead of blanking the app. `/authorize` reads its failures from the copy map. Every failed-load and error line, on `/authorize`, Connected apps and an organisation's page included, is a danger `Notice`, apart from the shell frame's own load-failure line. Connected apps' revoke and an organisation's save, delete and member removal name what failed, then the copy map's sentence. The signed-out notice's Sign in opens the shell's sign-in dialog once its chunk has loaded.
  - `@shared/design-tokens`: `checkContractConformance` takes an optional `pairs` list to measure in place of the contract's own.

## 3.0.0

### Major Changes

- c06ee7a: A page's session now outlives its access token. `createOsnAuthRuntime({ issuerUrl })` builds the page's one auth service, and its `authFetch` sends the active profile's token and renews it: before the token expires, and once on a 401. Only a refusal ends the session: the stored account is cleared, `AuthProvider` goes to signed out, and the call rejects with `AuthExpiredError`. A grant whose body names a lost rotation race or a storage error is retried once. A renewal that cannot reach the issuer, or is rate limited, keeps the session: the request goes out with the token in hand while it is valid, otherwise the call rejects with `TokenRefreshError`, and renewal then pauses (the issuer's `Retry-After`, or 2 s doubling to 30 s) so no call in the pause sends a grant. Access tokens, the ID token and scopes stay in the page's memory: the stored account holds only whether a session is held, the active profile and a random id for the sign-in, so no script that reads storage finds a token. A reload rebuilds the session from the cookie, naming the profile the page was on; an account stored with tokens by an older client is rewritten without them on its first read, and no token is ever read from storage; a reload whose grant is refused forgets the stored account. Each tab renews for itself. The stored account carries a random id per sign-in on the device, and a tab ends its session, with no request, as soon as another tab signs out or a new sign-in replaces the stored account (`checkStoredAccount`, which the runtime runs on every `storage` event for the key, and before every `authFetch`). `authFetch` rejects a request that fails or is aborted with what `fetch` gave, and refuses a URL off the issuer's origin with a `TypeError` before anything is sent. The clients pass an abort and the session rejections (`AuthExpiredError`, `TokenRefreshError`, `ActiveProfileResetError`, `StorageError`) through unchanged, and turn a failed request into their own `OsnApiError` at status `0`.

  `POST /token` takes an optional `profile_id`, and renewal names the active profile in it: the issuer mints for that profile when the session's account owns it, and for the default profile otherwise, so renewal is one request and spends no profile switch. A grant that comes back for the default profile means the account does not own the active one: the default profile becomes active and the call rejects with `ActiveProfileResetError`. A restricted recovery session ignores the field.

  Breaking: `AuthProvider` takes `auth` (the runtime) in place of `config` and `storage`. `decodeAccountSession` is gone; `decodeStoredAccount` reads the stored account, typed `StoredAccount`; `OsnAuthService` gains `checkStoredAccount`, and `ACCOUNT_SESSION_KEY` names the storage key. Every authenticated client (`createGraphClient`, `createOrgClient`, `createRecommendationClient`, `createSessionsClient`, `createSecurityEventsClient`, `createConnectionsClient`, `createPasskeysClient`, `createTotpClient`, `createStepUpClient`, `createRecoveryClient`, `createAccountClient`) takes `{ issuerUrl, authFetch }`, and no method takes an access token. `GraphProvider` and `OrgProvider` are removed. The `@osn/auth-ui` views (`SessionsView`, `PasskeysView`, `TotpView`, `RecoveryCodesView`, `SecurityEventsBanner`, `ChangeEmailForm`, `StepUpDialog`) drop the `accessToken` prop.

  Musubi builds one runtime, `osnAuth`, hands it to both of its providers and builds every authenticated client with its `authFetch`. Settings, connections, organisations, discovery and search keep working past five minutes, and a refused renewal shows the signed-out page. Musubi's built `_headers` now carries a `script-src` (the app, its two inline scripts by hash, and Turnstile when the build has a sitekey) and a `connect-src` (the app and the issuer it was built for): scripts run only from those sources, and `fetch`, XHR, WebSocket and `sendBeacon` reach only the app and the issuer. Images, frames, styles and navigation stay unrestricted, so the policy does not stop a script sending data off the page.

## 2.20.1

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

## 2.20.0

### Minor Changes

- ff7a76f: Every `@osn/client` REST client's error now extends `OsnApiError` and carries the response's HTTP `status` (`0` when no response arrived) and the server's `error` code. A non-JSON error page, or a success whose body is not JSON, throws the client's own error instead of a `SyntaxError` or `null`; a failed `fetch` throws it at status `0`, and a caller's own abort still passes through. `ProfileManagementError`, an Effect tagged error rather than an `OsnApiError`, carries `status` and `code` as optional fields. New `describeAuthError(err, context?)` in `@osn/client`, which reads either, and `describePasskeyError(err, ceremony)` in `@osn/auth-ui`, whose caller names the WebAuthn ceremony that failed, turn a failure into one plain sentence that never shows the error's message, the code or the browser's text.

## 2.19.0

### Minor Changes

- 3f628a0: The organisations client matches osn-api's organisation routes. `OrgSummary` drops `id` and `ownerId`, and `OrgMember` is the flat roster row `{ handle, displayName, role, joinedAt }`. `getOrg` returns `{ organisation }`, and `createOrg` and `updateOrg` return `{ ok, organisation }`, as their routes send them. Every method takes an organisation handle and, for a member, a profile handle; `addMember` posts to `/organisations/:handle/members/:profileHandle` with `{ role }`. `OrgClientError` carries the response's HTTP `status`. A contract test holds the client to `shared/openapi/osn.json`.

  Musubi's organisation page opens again at `/organisations/:handle`: it reads the organisation from `getOrg`'s body, lists members by handle with initials (the roster carries no avatar), removes a member by handle, and says "Organisation not found." for a missing organisation and "Only members can see who belongs to this organisation." when the roster is refused. Any other failed load says so in a red line that asks the reader to reload. Saving the organisation and removing a member update the page from the response without reloading it, and each Remove button is named for its member. Every empty state in the app is one component, `EmptyNote`, which screen readers announce.

## 2.18.12

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.

## 2.18.11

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

## 2.18.10

### Patch Changes

- 66a7c30: `SessionSummary.isCurrent` documents the rule the server applies: it marks every session of the caller's device, the family of the session the request's cookie names, while that session is live or was rotated out within the rotation grace window. Documentation only.

## 2.18.9

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.

## 2.18.8

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.

## 2.18.7

### Patch Changes

- 9a8ef42: Musubi stops calling itself "OSN" where its users can see it. The tab title, the wordmark, the Settings and Connections subtitles, the Connected apps panel and the consent screen now say Musubi, and a first-party app's badge on the consent screen reads "Verified by Musubi". The Terms of Service and Privacy Notice govern "your Musubi account", and both pages are dated 2026-10-17.

  `@shared/email`: the twelve account emails osn-api sends (sign-up, step-up, recovery and email-change codes, and the security notices) take the identity instance's name as `instanceName` in their data and escape it in HTML, so the package names no product of its own. Every send of those templates must now pass it.

  `@osn/api`: `AuthConfig` gains `instanceName`, set to "Musubi" in `build-deps.ts` until it becomes a setting, and osn-api passes it to every account email. The account-export download is named after it (`musubi-account-export.ndjson`). The `age_restricted` response's message no longer names a product. The passkey prompt and authenticator-app label say Musubi: `OSN_RP_NAME` is "Musubi" in production and local, "Musubi (dev)" and "Musubi (staging)" on those tiers, and falls back to the instance name when unset. Existing passkeys and authenticator codes keep working, since neither is checked against the name. Dev sends account email from `Musubi <hello@musubi.social>`, which needs `musubi.social` verified in Resend before it deploys; production still sends from `hello@cireweddings.com`.

  `@osn/auth-ui`: `RecoveryCodesView` takes a required `productName` prop and saves the codes as `<product>-recovery-codes.txt`; `recoveryCodesFileName()` is exported.

  `@osn/client`: a network failure on the authorize flow reads "Could not reach the server" instead of naming OSN.

  `@musubi/landing`: the footer's "Docs" link to a source repository is gone, with the `PUBLIC_DOCS_URL` build variable that set it. The README and code comments call the site Musubi's.

## 2.18.6

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 2.18.5

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 2.18.4

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.

## 2.18.3

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.

## 2.18.2

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.

## 2.18.1

### Patch Changes

- 894a26f: Show account-health banners on every route, and offer recovery codes to accounts
  that have none.

  The security-events banner used to render from one place, the Settings page, so
  a user who never opened Settings never learned that a recovery code had been
  generated or used on their account — which is most of what that banner is for,
  since it is the channel that still works when the notice email is filtered or
  the mailbox is the attacker's. It now mounts in the application shell.

  Alongside it, a new prompt offers recovery-code setup to an account that has
  never generated a set, linking to Settings → Security. An account finishes
  signup with one passkey and nothing else, and a recovery code is the only way
  back in that needs neither the mailbox nor a second device.

  Only one of the two shows at a time and security events win: an unacknowledged
  event costs a step-up ceremony to clear, so it persists, and most event kinds
  sit happily on an account with no recovery codes. The prompt's dismissal is kept
  per profile, so a shared device does not hide it from the next person, and
  nothing caches "this account has codes" — scheduling an account deletion erases
  them and cancelling restores the account without re-minting.

  `SecurityEventsBanner` gains an optional `onVisibleCountChange`, which is how a
  host stacking its own banners underneath knows whether this one is showing, and
  now renders nothing instead of throwing when its list cannot be read: a Solid
  resource rethrows on read, and in an application shell that would blank every
  route rather than one page.

  The Settings page's tabs now follow the router's location rather than a
  `hashchange` listener. Neither `pushState` nor `replaceState` fires that event,
  so a link to `/settings#security` from a page that was already `/settings`
  changed the address bar and left the tab where it was.

  `@simplewebauthn/browser` stays out of the entry chunk: the banners sit behind a
  session check and a dynamic import, in that order, and the gate's static imports
  are pinned to an allowlist by `musubi/social/tests/webauthn-chunks.test.ts`.

## 2.18.0

### Minor Changes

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

## 2.17.0

### Minor Changes

- 46023fa: Gate passkey deletion and email change on credential provenance, not on wall clock alone

  A passkey registered a minute ago under an emailed code minted a step-up token indistinguishable from one the user had held for a year, so the narrow allow-lists on `passkey_delete` and `email_change` constrained only the direct path. Registering a credential and asserting it reached both gates in two hops.

  `passkeys.provenance_amr` now records the effective strength of the ceremony chain behind each credential, inherited so the pivot cannot be laundered by another hop, and `accounts.last_recovered_at` opens a 72-hour window after any recovery. A credential that predates the recovery acts immediately; one the recovery produced waits. Adds `POST /recovery/disown`, the single-use "this wasn't me" lever carried by the recovery notice, which revokes the credentials that recovery enrolled, every session on the account, and the window itself.

  The disown route answers the same `202` on every branch a caller without the token can reach, and a `500` on one they cannot: a database failure after the token has matched. That branch is the difference between the lever having fired and not, so it is reported rather than hidden, and the token is put back for a second attempt. A token reaches only the recovery it was minted for — a later recovery keeps its own credentials and its own window.

## 2.16.0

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

## 2.15.0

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

## 2.14.4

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

## 2.14.3

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

## 2.14.2

### Patch Changes

- b78deb7: Backtick the scoped package names that had wrapped to the start of a doc-comment line.

  A doc comment reads `@simplewebauthn/browser` at the start of a line as a tag named `@simplewebauthn`, so three comments that were describing a package were parsed as declaring an unknown tag. Backticking is the fix and was already the surrounding style — the same comments backtick `navigator.credentials.create` and `startRegistration` a few words earlier.

  Nothing about the prose changes. What changes is that `jsdoc/check-tag-names` can now run at `error` with no false positives, which is what makes the closed tag set in `wiki/conventions/code-comments.md` a gate rather than a preference: the rule denies any tag it does not recognise, so every TSDoc-only spelling and anything invented is rejected at lint time.

## 2.14.1

### Patch Changes

- e16a48a: Backtick the scoped package names that had wrapped to the start of a doc-comment line.

  A doc comment reads `@simplewebauthn/browser` at the start of a line as a tag named `@simplewebauthn`, so three comments that were describing a package were parsed as declaring an unknown tag. Backticking is the fix and was already the surrounding style — the same comments backtick `navigator.credentials.create` and `startRegistration` a few words earlier.

  Nothing about the prose changes. What changes is that `jsdoc/check-tag-names` can now run at `error` with no false positives, which is what makes the closed tag set in `wiki/conventions/code-comments.md` a gate rather than a preference: the rule denies any tag it does not recognise, so every TSDoc-only spelling and anything invented is rejected at lint time.

## 2.14.0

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

## 2.13.8

### Patch Changes

- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

## 2.13.7

### Patch Changes

- 853367f: Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Every package listed here sits on that chain. Build output is byte-identical.

## 2.13.6

### Patch Changes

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

## 2.13.5

### Patch Changes

- 70ac0f3: Drop the unused `@testing-library/jest-dom` devDependency from every package that declared it but imports no matcher, now that `vite-plugin-solid` no longer injects its setup file. Guard the suppression markers in CI, and list the marker file under turbo's `globalDependencies` so an edit to it can no longer be served from cache.

## 2.13.4

### Patch Changes

- b2cdab1: Widens `authPost`/`authPatch`/`authDelete`/`authDeleteVoid` to accept an optional `AuthFetchOptions` with an abort signal, matching `authGet`. Also marks the package `sideEffects: false` so bundlers can tree-shake it, and moves the duplicated pagination query builder into `auth-fetch.ts`.

## 2.13.3

### Patch Changes

- e18a5e1: Factor the duplicated bearer-token fetch helpers out of `graph.ts`, `organisations.ts` and `recommendations.ts` into one shared `auth-fetch.ts` module. No behaviour change.

## 2.13.2

### Patch Changes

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

- 04df26e: Type the WebAuthn challenge options through the step-up chain, and close the
  anti-slop ratchet at 12 of 15 rules.

  `StepUpClient.passkeyBegin` resolved with `{ options: unknown }` and the
  `@osn/ui` ceremony props took `unknown`, so every host had to assert its way
  back to a usable type. Three `@osn/social` call sites carried a byte-identical
  `options as Parameters<typeof startAuthentication>[0]["optionsJSON"]`, and the
  `RunPasskeyCeremony` doc comment told callers to write it.

  `passkeyBegin` now returns the standard lib.dom
  `PublicKeyCredentialRequestOptionsJSON` — the same shape
  `PasskeysClient.registerBegin` already returns for the enrolment half of the
  same flow — and `RunPasskeyCeremony` / `RunPasskeyRegistration` take the
  matching request/creation types.

  One assertion per ceremony kind has to survive: `@simplewebauthn/browser`
  re-declares both dictionaries with narrower members (`userVerification` as
  `UserVerificationRequirement` rather than lib.dom's `string`, `hints` as
  `PublicKeyCredentialHint[]` rather than `string[]`), so lib.dom is not
  assignable to it. Both now live in one documented `@osn/social` adapter,
  `src/lib/webauthn.ts`, imported by the two lazy Settings chunks — so
  `@simplewebauthn/browser` still stays out of the main bundle (P-I1).

  The three remaining anti-slop rules are marked non-adopted rather than
  deferred, with measured src/test counts and a rationale each:
  `require-safety-comment-for-type-assertion` (636/2158) would mandate 636
  hand-written comments; `no-runtime-typeof` (378/137) fires on ordinary inline
  narrowing and SSR capability probes, and its `allowInTypeGuards` option spares
  only 40; `no-unknown-parameters` (149/134) fires on type-guard predicates,
  whose parameter must be `unknown` to guard anything, and exposes no options to
  say so.

## 2.13.1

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

## 2.13.0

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

## 2.12.2

### Patch Changes

- 25ee66c: Remove the Tauri desktop/mobile shell from Pulse. `@pulse/app` stays exactly where it is, keeps its package name, and stays a browser SPA — Pulse is going native in Swift instead, and no Tauri build ever shipped.

  Deleted `pulse/app/src-tauri/` outright (Rust crate, `gen/apple/` Xcode project, capabilities, build guard scripts) along with the `@tauri-apps/*` dependencies, the `tauri://localhost` CORS/origin-guard allowance in `@osn/api` and `@pulse/api`, and the `@tauri-apps/plugin-opener` usage in `MapPreview.tsx` / `AddToCalendarButton.tsx` (replaced with plain browser APIs). `@osn/client`'s `session-fetch.ts` keeps its `setSessionFetch`/`sessionFetch` seam — only the Tauri-specific doc comments referencing it were dropped.

  Dev ports (1420 for `@pulse/app`, 1422 for `@osn/social`) and `strictPort` are untouched; `@osn/social`'s dev server drops its `TAURI_DEV_HOST` host/HMR override and its `src-tauri` watch-ignore, which changes nothing about the shipped build. CI, docs, and wiki pages updated to match; historical changelog entries are left as-is.

## 2.12.1

### Patch Changes

- d5443a0: Fix registration leaving the browser with no session, which sent a
  `prompt=create` sign-in back to the create-account screen.

  `@osn/client`'s registration calls ran on `fetch`'s default `same-origin`
  credentials mode. The issuer is a different origin from every app that calls it
  (`musubi.social` → `id.musubi.social`), and a cross-origin fetch in that mode
  does not process the response's `Set-Cookie` at all — so the browser silently
  discarded the refresh cookie that `POST /register/complete` sets. That cookie is
  the only place the refresh token exists (the body carries the access token and
  nothing else), so a brand-new account finished registration holding an in-memory
  access token and no session: a reload signed it straight back out, and a relying
  party's `prompt=create` journey landed back on the consent screen's sign-up
  panel, because `/authorize/context` still reported a signed-out browser. Adds
  `credentials: "include"`, which every other cookie-setting route in the package
  (`login`, `recovery`, `/token`) already sent, and pins it with a test.

  `AuthorizePage` also stops leading with sign-up on re-entry. `reason=create`
  stays in the URL after the account exists, so anything that returns the user to
  the sign-in screen — a `login_required` replay, a refused decision — reopened
  "Create your OSN account" at someone who had just made one. `initialMode` is now
  gated on whether a ceremony has already happened on the page.

## 2.12.0

### Minor Changes

- 73c3c89: Keep the auth session out of `localStorage` on iOS.

  `@osn/client` promotes its in-memory `Storage` layer to a real export,
  `createEphemeralStorage()` (was test-only `createMemoryStorage`), and
  `AuthProvider` (`osn/client/src/solid/context.tsx`) gains an optional `storage`
  prop that defaults to `StorageLive`. `@pulse/app` passes
  `createEphemeralStorage()` on an iOS Tauri webview (`App.tsx`), so no access
  token or account metadata ever reaches `localStorage` there — the session
  still survives a cold start through the Keychain-backed refresh cookie
  (`bootstrapFromCookie`). Browser and desktop Tauri behaviour is unchanged.

  The `isIosWebview()` platform check moves out of `nativeSession.ts` into its
  own module, `pulse/app/src/lib/platform.ts`, so both `nativeSession.ts` and
  `App.tsx` can use it.

## 2.11.1

### Patch Changes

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

## 2.11.0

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

## 2.10.0

### Minor Changes

- 60c58c0: N3 (pulse iOS) — the session cookie cannot survive a Tauri webview, so the
  transport moves into Rust.

  Pulse serves its document from `tauri://localhost`. A custom-scheme document is
  cross-site to every real host, so WebKit refuses to _store_ the session cookie —
  measured on an iOS 26 simulator against `SameSite=Lax`, `SameSite=None` and no
  attribute, checked on the page (`document.cookie` empty, no `Cookie` header on
  the next request), on the wire, and in `WKHTTPCookieStore`, which came back
  empty. That last one matters: it rules out the obvious workaround of injecting
  the cookie from Swift, because the jar itself is unusable, not just the send
  path.

  osn-api reads the refresh token only from that cookie, so on iOS sign-in appears
  to work and the session then dies with the first access token with no way back.

  `@osn/client` gains one seam, `sessionFetch`, used by the five routes that
  establish or consume the cookie (`/login/passkey/complete`, `/register/complete`,
  `/login/recovery/complete`, `/token`, `/logout`). It is plain `fetch` everywhere
  except iOS. Nothing else changes: the retry classification, the backoff and the
  single-flight guards stay in `service.ts`, which is where they are tested — a
  second copy behind a native implementation is how the two drift apart.

  Pulse adds a `pulse-session` Tauri plugin that fills that seam on iOS. Rust holds
  the policy and the Keychain-backed jar; Swift is pure transport over a
  cookie-less `URLSession`. Because a JS-callable "send my credentials" command is
  ambient authority, three things fence it in: the caller supplies a path and never
  a URL, the path must match a five-entry allowlist exactly, and `Set-Cookie` never
  crosses back into JS. The issuer origin comes from `tauri.conf.json` and a bad
  one fails app startup rather than the first sign-in.

  The allowlist is five routes rather than everything because osn-api already falls
  back to the access token's `osn_sid` binding for a native client on every other
  cookie-reading route.

## 2.9.0

### Minor Changes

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

## 2.8.1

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

## 2.8.0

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

## 2.7.0

### Minor Changes

- 40100ad: OIDC consent screen. `@osn/client` gains `createAuthorizeClient` — two credentialed calls (`getContext`, `submitDecision`) against the parked authorize request, with an `AuthorizeError` that says whether the request is dead or whether signing in again fixes it. `@osn/social` gains the `/authorize` page it drives: client card, humanised scopes, profile picker when there is a real choice, and a `login_required` loop that holds the user's answer, re-authenticates and replays it against the same request id — but only after checking that the same account came back; a different sign-in drops the held answer and says so. `prompt=login` puts the ceremony before the decision, and a failed context read (a 429, a dropped connection) offers a retry instead of an endless spinner.

  The page runs on a bare layout with no navigation out of the flow, and ships `frame-ancestors 'none'` so a consent screen can never be framed. Bare routes also run outside `AuthProvider`: mounting it bootstraps a session, which rotates the refresh token, and lists profiles the consent screen never reads. The provider now sits inside the sign-in island, which loads only when a ceremony is needed.

## 2.6.0

### Minor Changes

- 0953024: Wire recovery codes into the settings UI, and fix the generate call that could never succeed.

  `generateRecoveryCodes` in `@osn/client` posted an empty body and no step-up token, so `POST /recovery/generate` answered 403 `step_up_required` every time. It now forwards the token, and `RecoveryCodesView` runs the passkey/OTP ceremony that mints it — the same `StepUpDialog` flow `PasskeysView` uses.

  Binds the generate gate to a purpose (S-M1). `POST /recovery/generate` now requires a step-up token minted with `purpose: "recovery_generate"`, so a token from another ceremony — an email change, a passkey delete — cannot be replayed against the one action that destroys an account's whole existing set. `StepUpDialog` gained a `purpose` prop and `@osn/client` forwards it through both `/complete` routes; a purposeless token is refused, with no legacy fallback.

  Adds `GET /recovery/status`, which reports how many codes an account has left and when the set was minted. It carries counts only, never a code, so it needs no step-up — gating it would be circular, since the answer is what tells a user whether starting a ceremony is worth it. The view leads with it, and says outright when an account has no codes at all.

  `RecoveryCodesView` is now mounted in Settings → Security in `@osn/social` (it previously rendered nowhere).

## 2.5.1

### Patch Changes

- e01206c: fix(auth): stop refresh-token rotation from logging users out on concurrent grants

  Refresh-token rotation revoked the entire session family whenever two grants of the same current token raced — multiple tabs bootstrapping on reload, a cold-start bootstrap racing a 401-refresh, or a retried grant after a lost response. That is a false positive (a replay of an already-rotated token can't reach the CAS branch; only concurrent use of the live token does), and it logged legitimate users out across every device well before the 30-day session TTL.

  Server (`@osn/api`): a 0-rows rotation CAS is now treated as benign concurrency (family preserved, `rotation_race` metric) instead of reuse, and `detectReuse` applies a short `ROTATION_GRACE_MS` (10 s) window — a rotated-out token replayed within the window is benign, outside it is still genuine reuse and still revokes the family. `RotatedSessionStore.check` now returns the rotation timestamp.

  Client (`@osn/client`): the bootstrap and refresh paths share one `/token` single-flight so a bootstrap racing a refresh in one tab fires the grant once.

## 2.5.0

### Minor Changes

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

## 2.4.0

### Minor Changes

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

## 2.3.4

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

## 2.3.3

### Patch Changes

- f4b9c6b: Upgrade oxlint to 1.70; satisfy tightened vitest rules — add toThrow messages and fix standalone-expect in test suites

## 2.3.2

### Patch Changes

- 0a297de: Keep the organiser signed in across page reloads via the refresh cookie. On
  reload the cached access token in `localStorage` is almost always expired (5-min
  TTL), so `loadSession` previously reported the user as logged out and bounced
  them to sign-in even though the 30-day HttpOnly refresh cookie was alive. It now
  rehydrates an expired-but-`hasSession` account from the cookie via `POST /token`,
  and the shared cookie grant retries transient failures (network / 429 / 5xx)
  with bounded backoff while still failing fast on a terminal `invalid_grant`.

## 2.3.1

### Patch Changes

- 1dd9f6d: Fix organiser login loop: bootstrap a session from the HttpOnly refresh cookie on cold start.

  After a successful passkey sign-in the organiser dashboard performed a full-page navigation, recreating a fresh `AuthProvider`. On that cold start the client had no stored account, so the session resource resolved `null` and `RequireAuth` bounced back to `/login` — even though the refresh cookie set by `/login/passkey/complete` was alive.

  `OsnAuthService` now exposes `loadSession()`: when no account is stored it replays the cookie against `POST /token` (`grant_type=refresh_token`, `credentials: "include"`) exactly once (single-flighted), reconstructs and persists the account from the token response, and returns the session. If no/expired cookie is present it resolves to `null` (logged out, fail-safe — never throws). The SolidJS session resource now calls `loadSession()` on mount. The authenticated 401-refresh path and its single-flight guard are unchanged.

## 2.3.0

### Minor Changes

- d81383d: Add Cloudflare Turnstile bot protection to the OSN auth surface (key-optional, fail-closed).

  New `@shared/turnstile` package exposes `createTurnstileVerifier(secret?)` — a key-optional, fail-closed siteverify helper. When the `TURNSTILE_SECRET_KEY` secret is **unset** the verifier is `null` and every gate is skipped (flows behave exactly as before — safe to merge before the widget exists). When **set**, it POSTs the token to Cloudflare's managed `siteverify` endpoint via `instrumentedFetch`, passing the caller's `cf-connecting-ip` as `remoteip`, and rejects on any missing / invalid / expired / duplicate (single-use) token or unreachable endpoint. The secret is never logged or returned to the client.

  - **`@osn/api`**: `/register/begin` and `/login/passkey/begin` are gated. The verifier is built once per isolate in `build-deps.ts` from `env.TURNSTILE_SECRET_KEY` and threaded through `createAuthRoutes`; a configured gate fails closed with `400 turnstile_failed`. New bounded metric `osn.auth.turnstile.rejected{endpoint}`.
  - **`@osn/client`**: `RegistrationClient.beginRegistration` and `LoginClient.passkeyBegin` accept an optional `turnstileToken`, sent on the begin call (omitted cleanly when absent — the no-Turnstile call shape is unchanged, and the silent conditional-UI passkey ceremony carries no token).
  - **`@osn/ui`**: new `TurnstileWidget` (Solid) renders Cloudflare's widget only when a `siteKey` prop is provided (lazy-loads `api.js`, `data-action="turnstile-spin-v1"`); `Register` + `SignIn` take an optional `turnstileSiteKey` prop and gate submit on a solved challenge. Omitted ⇒ no widget, no gate.

  The sitekey is public (embedded in client HTML at build time via `PUBLIC_TURNSTILE_SITEKEY`); the secret is a `wrangler secret` on osn-api. Both halves are optional and graceful, mirroring the maps-embed key and `OSN_EMAIL_OPTIONAL` precedents.

## 2.2.1

### Patch Changes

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

## 2.2.0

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

## 2.1.1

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

## 2.1.0

### Minor Changes

- 1d68593: Let users add additional biometrics (passkeys) after registration. Registration already required enrolling a first passkey; Settings now exposes a Security tab with an "Add passkey" button that runs the step-up-gated WebAuthn registration ceremony, plus the existing list / rename / delete surface. `PasskeysClient` gains `registerBegin` / `registerComplete` so the Settings surface can call `/passkey/register/begin` + `/complete` directly.

## 2.0.1

### Patch Changes

- 31957b4: Fix oxlint warnings: hoist helpers that don't capture parent scope, replace `Array#sort()` with `Array#toSorted()` in tests, parallelise independent session evictions, route pulse-api boot error through the observability layer, and de-shadow `token` in `OrgDetailPage`.
- 31957b4: In-range patch bumps: `drizzle-kit` 0.31.10, `vitest` + `@vitest/coverage-istanbul` 4.1.5, `@elysiajs/cors` 1.4.1, `@opentelemetry/api` 1.9.1, `solid-js` 1.9.12, `@solidjs/router` 0.16.1, `@tailwindcss/vite` + `tailwindcss` 4.2.4, `vite` 8.0.9, `vite-plugin-solid` 2.11.12, `@types/leaflet` 1.9.21. Adds `vite-plugin-solid` to `@osn/client` (the vitest 4.1.5 + vite 8.0.9 combo enforces stricter import-analysis on transitively imported `.tsx` files).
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

## 2.0.0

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

## 1.1.0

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

## 1.0.0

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

## 0.10.0

### Minor Changes

- 811eda4: feat(auth): out-of-band security-event audit + notification for recovery-code regeneration (M-PK1b)

  - Adds a `security_events` table and inserts an audit row inside the same transaction that regenerates recovery codes. The row captures the UA label + peppered IP hash of the request that triggered it.
  - Sends a best-effort notification email ("Your OSN recovery codes were regenerated") on success. Email failure is logged and reported via metrics but never rolls back the primary action — the audit row is the signal.
  - Exposes `GET /account/security-events` and `POST /account/security-events/:id/ack` (Bearer-authenticated, rate-limited). The list surface only returns unacknowledged rows; ack is idempotent and scoped to the owning account.
  - Adds a `SecurityEventsBanner` component (`@osn/ui/auth`) plus `createSecurityEventsClient` (`@osn/client`) so the Settings surface can render "was this you?" prompts that keep rendering until dismissed — regardless of whether the confirmation email was delivered.
  - New OTel counters + histogram on `osn.auth.security_event.*` (recorded, notified, acknowledged, notify.duration), all with bounded string-literal attributes.
  - Redaction deny-list now covers `securityEventId` / `security_event_id`.

  Unblocks the Phase 5 passkey-primary migration: a stolen access token + inbox hijack can no longer silently burn the account's recovery codes.

## 0.9.0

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

## 0.8.0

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

## 0.7.0

### Minor Changes

- 2d5cce9: HttpOnly cookie sessions (C3), Origin guard (M1), hash magic/OTP tokens (H2/H3), extract shared auth derive (S-M2)

## 0.6.0

### Minor Changes

- 2a7eb82: feat(auth): refresh token rotation (C2), session invalidation on security events (H1), profile endpoints migrated to access token auth (S-H1)

  - **C2**: Refresh token rotation on every `/token` refresh grant. New `familyId` column on `sessions` table groups all tokens in a chain. Replaying a rotated-out token revokes the entire family.
  - **H1**: `invalidateOtherAccountSessions(accountId, keepSessionHash)` revokes all sessions except the caller's on passkey registration.
  - **S-H1**: `/profiles/list`, `/profiles/switch`, `/profiles/create`, `/profiles/delete`, `/profiles/:id/default` authenticate via `Authorization: Bearer <access_token>` instead of `refresh_token` in body.
  - Observability: 4 new session metrics, 3 new spans, `familyId` added to redaction deny-list.

## 0.5.1

### Patch Changes

- ac6a86c: feat(auth): server-side sessions with revocation (Copenhagen Book C1)

  Replace stateless JWT refresh tokens with opaque server-side session tokens.
  Session tokens use 160-bit entropy, stored as SHA-256 hashes in the new `sessions` table.
  Sliding-window expiry, single-session and account-wide revocation, `POST /logout` endpoint.
  Removes deprecated `User`/`NewUser` type aliases and legacy client session migration.

## 0.5.0

### Minor Changes

- e2e010e: Add `@osn/social` app — identity and social graph management UI. Add
  `recommendations` service and route to `@osn/core`. Add `graph` and
  `organisations` client modules with Solid `GraphProvider` and `OrgProvider`.
  Fix dropdown menu not opening by wrapping `DropdownMenuLabel` in
  `DropdownMenuGroup` (required by Kobalte).

## 0.4.0

### Minor Changes

- fcd8e8f: Multi-account P4: Client SDK profile management — multi-session storage model with per-profile access tokens, profile list/switch/create/delete methods, SolidJS context integration, and legacy session migration.

## 0.3.2

### Patch Changes

- f2fbc2a: Replace valibot with Effect Schema for token response validation, consolidating all non-HTTP-boundary validation on Effect Schema

## 0.3.1

### Patch Changes

- 5520d90: Rename all "user" data structure references to "profile" terminology — User→Profile, PublicUser→PublicProfile, LoginUser→LoginProfile, PulseUser→PulseProfile. Login wire format key renamed from `user` to `profile`. "User" now exclusively means the actual person, never a data structure.

## 0.3.0

### Minor Changes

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

## 0.2.1

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).

## 0.2.0

### Minor Changes

- 97f35e5: Add shared in-app sign-in and registration across the OSN stack.

  **`@osn/core`** — new first-party `/login/*` endpoints that return a
  `Session + PublicUser` directly, mirroring the existing `/register/*`
  flow with no PKCE round-trip:

  - `POST /login/passkey/{begin,complete}`
  - `POST /login/otp/{begin,complete}` (enumeration-safe: `begin` always
    returns `{ sent: true }`)
  - `POST /login/magic/{begin}` + `GET /login/magic/verify?token=…`

  Service layer refactored to extract `verifyPasskeyAssertion`,
  `verifyOtpCode`, and `consumeMagicToken` helpers so the direct-session
  variants (`completePasskeyLoginDirect`, `completeOtpDirect`,
  `verifyMagicDirect`) share verification logic with the existing
  code-issuing variants. The hosted `/authorize` HTML + PKCE path is
  unchanged and remains the third-party OAuth entry point.

  **`@osn/client`** — new `createLoginClient({ issuerUrl })` factory
  mirroring `createRegistrationClient`, with `passkeyBegin/Complete`,
  `otpBegin/Complete`, `magicBegin/Verify` methods. Throws `LoginError`
  on non-2xx. Returned sessions are already parsed via `parseTokenResponse`
  and ready to pass to `AuthProvider.adoptSession`.

  **`@osn/ui`** — new shared SolidJS components under `@osn/ui/auth`:

  - `<Register />` — migrated from `@pulse/app` with a new `client` prop
    so it's decoupled from any specific app's env config.
  - `<SignIn />` — new three-tab sign-in (passkey / OTP / magic) driving
    the new `/login/*` endpoints through an injected `LoginClient`. Auto-
    falls-back to OTP when WebAuthn is unsupported.
  - `<MagicLinkHandler />` — invisible root-level component that exchanges
    a `?token=…` query param for a session and clears the URL.

  Package now pulls in the SolidJS + Vitest + @simplewebauthn/browser
  devDeps it needs to actually host these components.

  **`@pulse/app`** — replaces the old `useAuth().login()` redirect to
  `/authorize` with an in-app `<SignIn />` modal. Imports `<Register>`,
  `<SignIn>`, and `<MagicLinkHandler>` from `@osn/ui/auth/*`; shared
  `RegistrationClient` and `LoginClient` instances live in
  `src/lib/authClients.ts` and are injected as props.

### Patch Changes

- 97f35e5: Restructure the monorepo by domain. Top-level directories are now `osn/`, `pulse/`, and `shared/`, with matching workspace prefixes (`@osn/*`, `@pulse/*`, `@shared/*`). Key renames:

  - `@osn/osn` (apps/osn) → `@osn/app` (osn/app)
  - `@osn/pulse` (apps/pulse) → `@pulse/app` (pulse/app)
  - `@osn/api` (packages/api) → `@pulse/api` (pulse/api) — this package has always been Pulse's events server, the `@osn/` prefix was misleading
  - `@utils/db` → `@shared/db-utils`
  - `@osn/typescript-config` → `@shared/typescript-config`

  `@osn/core` remains unchanged as the OSN identity library consumed by `@osn/app`. The prefix rule going forward: `@osn/*` = identity stack, `@pulse/*` = events stack, `@shared/*` = cross-cutting utilities.

## 0.1.0

### Minor Changes

- cf57969: Add an email-verified registration flow end-to-end with passkey enrolment, plus a security redesign that addresses the critical findings raised during review.

  **`@osn/core` — new endpoints + service work**

  - `POST /register/begin` — validates email + handle, normalises email to lowercase, generates an unbiased 6-digit OTP via rejection sampling, stores a pending registration in a bounded (10k cap), swept-on-insert in-memory map, and emails the OTP. Always returns `{ sent: true }` regardless of conflict to remove the user-enumeration oracle (S-M1/S-M26). Refuses to overwrite a non-expired pending entry to prevent griefing of in-progress registrations (S-M2/S-M23).
  - `POST /register/complete` — verifies the OTP using a constant-time comparison (S-M4/S-M25), enforces a 5-attempts-then-wipe brute-force cap (S-H1 partial), inserts the user using the DB unique constraint as the source of truth (no TOCTOU; the pending entry is only deleted after a successful insert — S-H4/S-H10), and returns access + refresh tokens **directly** alongside a single-use enrollment token. The registration code path no longer touches `/token` so it does not depend on the pre-existing PKCE bypass at `/token` (tracked separately as S-H4/S-H9).
  - New `issueEnrollmentToken` / `verifyEnrollmentToken` service helpers — short-lived (5 min) JWTs of `type: "passkey-enroll"`, single-use via an in-memory consumed-jti set with opportunistic sweep.
  - `POST /passkey/register/{begin,complete}` now accept an `Authorization: Bearer <token>` header where the token is either an enrollment token or a normal access token; the token's `sub` is compared against the body `userId` and a mismatch returns `401` (S-C1/S-H5 partial). The legacy unauth'd path is preserved with a deprecation warning so the hosted `/authorize` HTML page still works; removing it is tracked in the security backlog.
  - New `publicError()` route helper maps Effect-tagged errors to opaque public payloads (`invalid_request`, `internal_error`) and logs the underlying cause server-side (S-H5/S-M6/S-M4).
  - Dev-only `console.log` of OTP codes is now gated on `NODE_ENV !== "production"` (S-M3/S-M22).

  **`@osn/client` — RegistrationClient redesign**

  - `createRegistrationClient` exposes `checkHandle`, `beginRegistration`, `completeRegistration`, `passkeyRegisterBegin`, `passkeyRegisterComplete`. **`exchangeAuthCode` is gone** — `completeRegistration` now returns a parsed `Session` ready for `AuthProvider.adoptSession` plus an `enrollmentToken`. Both passkey calls accept the enrollment token and send it as `Authorization: Bearer <token>`.
  - New `OsnAuth.setSession` + Solid `AuthProvider.adoptSession` for installing a session obtained out-of-band by the registration flow.

  **`@osn/pulse` — Register component**

  - Multi-step UI: details (email + handle + display name with debounced live availability check) → 6-digit OTP → optional passkey enrolment → done.
  - `adoptSession` is called immediately after OTP verification, **before** any passkey work — the user is signed in regardless of whether they go on to set up a passkey, so a flaky WebAuthn ceremony or an unsupported environment can no longer leave them stranded.
  - WebAuthn feature-detection via `browserSupportsWebAuthn()`; the passkey step is skipped entirely (and the UI jumps straight to "done") on environments without WebAuthn — currently Tauri's iOS webview, until we ship the native plugin.
  - Imperative skip path replacing the previous `createEffect` (P-I10), inlined `detailsValid` accessor (P-I11), module-scope `RegistrationClient` (P-I12).
  - Wired into `EventList` as a "Create account" button next to "Sign in with OSN".

  **Test coverage** (277 tests total, +58 from the previous PR baseline)

  - Service-level: happy path, lowercase normalisation, no-row-before-verify, ValidationError on bad inputs, enumeration-resistant begin, refuse-to-overwrite pending entry, wrong OTP, no-pending error, single-use replay, brute-force attempt cap, TOCTOU loss against legacy `/register`, enrollment token issue/verify/consume, replay rejection, type-claim discrimination.
  - Route-level: complete shape assertions, enumeration-resistant 200 responses, complete-without-begin, replay attack, reserved handle availability, Authorization gating with valid enrollment token / valid access token / mismatched sub / invalid bearer / legacy unauth'd path, enrollment-token consumption on `/complete`.
  - Client unit tests: URL composition, body shapes, Authorization header propagation, RegistrationError on non-OK, trailing-slash issuerUrl normalisation.
  - Solid `AuthProvider.adoptSession` round-trip test (real provider, harness component, asserts both `useAuth().session()` reactivity and `localStorage` persistence).
  - Pulse Register component test: input sanitisation, debounced availability with stale-result guard, `detailsValid` gating during `checking`, OTP digit-only clamp, immediate `adoptSession` after OTP, happy passkey enrolment with enrollment token propagation, "Skip for now" → done, WebAuthn-unsupported jump-to-done, Cancel.

## 0.0.3

### Patch Changes

- 75f801b: Implement OSN Core auth system.

  - `@osn/core`: new auth implementation — passkey (WebAuthn via @simplewebauthn/server), OTP, and magic-link sign-in flows; PKCE authorization endpoint; JWT-based token issuance and refresh; OIDC discovery; Elysia route factory; sign-in HTML page with three-tab UI; 25 service tests + route integration tests
  - `@osn/osn`: new Bun/Elysia auth server entrypoint at port 4000; imports `@osn/core` routes; dev JWT secret fallback
  - `@osn/db`: schema updated with `users` and `passkeys` tables; migration generated
  - `@osn/client`: `getSession()` now checks `expiresAt` and clears expired sessions; `handleCallback` exposed from `AuthProvider` context
  - `@osn/pulse`: `CallbackHandler` handles OAuth redirect on page load; fix events resource to load without waiting for auth; fix location autocomplete re-triggering search after selection
  - `@osn/api`: HTTP-level route tests for category filter and invalid startTime/endTime

## 0.0.2

### Patch Changes

- 880e762: Add @osn/client package with OAuth 2.0 + PKCE auth core, SolidJS and React adapters. Wire AuthProvider into Pulse.
