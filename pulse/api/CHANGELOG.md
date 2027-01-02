# @osn/api

## 0.31.28

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @osn/db@0.38.1
  - @pulse/db@0.20.48
  - @shared/crypto@0.20.13
  - @shared/db-utils@0.16.6
  - @shared/observability@0.30.11
  - @shared/osn-auth-client@0.10.15
  - @zap/db@0.9.3

## 0.31.27

### Patch Changes

- Updated dependencies [f3a09a5]
  - @osn/db@0.38.0
  - @shared/crypto@0.20.12
  - @shared/osn-auth-client@0.10.14

## 0.31.26

### Patch Changes

- fa7d111: The `cire-soft-shapes`, `cire-window-sizes` and `guests-speed` flows wait for a recorded reply to land, by the focus it gives back, before they go on. `cire-soft-shapes` records its reply on a seeded event and reads the badge in that guest's own row. `guests-speed` times a reply that no question stops. The local API servers and the suite's stand-ins hold an idle connection for 255 seconds, up from Bun's ten, so a request that reuses one after a short pause no longer meets `ECONNRESET`.

## 0.31.25

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/observability@0.30.10
  - @shared/crypto@0.20.11
  - @shared/osn-auth-client@0.10.13

## 0.31.24

### Patch Changes

- Updated dependencies [2af6a19]
  - @shared/osn-auth-client@0.10.12

## 0.31.23

### Patch Changes

- @shared/crypto@0.20.10
  - @shared/db-utils@0.16.5
  - @shared/observability@0.30.9
  - @shared/osn-auth-client@0.10.11
  - @shared/rate-limit@0.4.8
  - @osn/db@0.37.2
  - @pulse/db@0.20.47
  - @zap/db@0.9.2

## 0.31.22

### Patch Changes

- 1146287: Signing out everywhere else, changing the account's email and disowning a recovery end the account's sessions in each app that keeps its own, through one helper. Pulse's leave sweeps delete expired web sessions.
- Updated dependencies [1146287]
  - @pulse/db@0.20.46

## 0.31.21

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4
  - @osn/db@0.37.1
  - @pulse/db@0.20.45
  - @zap/db@0.9.1
  - @shared/crypto@0.20.9
  - @shared/osn-auth-client@0.10.10

## 0.31.20

### Patch Changes

- Updated dependencies [55103a1]
  - @osn/db@0.37.0
  - @shared/crypto@0.20.8
  - @shared/osn-auth-client@0.10.9

## 0.31.19

### Patch Changes

- Updated dependencies [7de8190]
  - @shared/osn-auth-client@0.10.8

## 0.31.18

### Patch Changes

- Updated dependencies [5d624f4]
  - @zap/db@0.9.0

## 0.31.17

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @osn/db@0.36.0
  - @shared/observability@0.30.9
  - @shared/crypto@0.20.7
  - @shared/osn-auth-client@0.10.7

## 0.31.16

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8
  - @shared/crypto@0.20.6
  - @shared/osn-auth-client@0.10.6

## 0.31.15

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @shared/observability@0.30.7
  - @shared/crypto@0.20.5
  - @shared/osn-auth-client@0.10.5

## 0.31.14

### Patch Changes

- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @shared/db-utils@0.16.3
  - @osn/db@0.35.2
  - @pulse/db@0.20.44
  - @zap/db@0.8.6
  - @shared/crypto@0.20.4
  - @shared/osn-auth-client@0.10.4

## 0.31.13

### Patch Changes

- Updated dependencies [341325e]
  - @osn/db@0.35.1
  - @pulse/db@0.20.43
  - @shared/db-utils@0.16.2
  - @shared/observability@0.30.6
  - @shared/openapi-tools@0.2.1
  - @shared/osn-auth-client@0.10.3
  - @shared/rate-limit@0.4.7
  - @zap/db@0.8.5
  - @shared/crypto@0.20.3

## 0.31.12

### Patch Changes

- Updated dependencies [2c307d0]
  - @osn/db@0.35.0
  - @shared/observability@0.30.5
  - @shared/crypto@0.20.2
  - @shared/osn-auth-client@0.10.2

## 0.31.11

### Patch Changes

- @shared/crypto@0.20.1
  - @shared/db-utils@0.16.1
  - @shared/observability@0.30.4
  - @shared/osn-auth-client@0.10.1
  - @shared/rate-limit@0.4.6
  - @osn/db@0.34.8
  - @pulse/db@0.20.42
  - @zap/db@0.8.4

## 0.31.10

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.

## 0.31.9

### Patch Changes

- Updated dependencies [d5258a4]
  - @shared/crypto@0.20.0
  - @shared/osn-auth-client@0.10.0

## 0.31.8

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @osn/db@0.34.7
  - @shared/crypto@0.19.2
  - @shared/observability@0.30.4
  - @shared/osn-auth-client@0.9.5

## 0.31.7

### Patch Changes

- Updated dependencies [805e158]
  - @osn/db@0.34.6
  - @shared/crypto@0.19.1
  - @shared/osn-auth-client@0.9.4

## 0.31.6

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/crypto@0.19.0
  - @shared/db-utils@0.16.0
  - @shared/osn-auth-client@0.9.3
  - @shared/rate-limit@0.4.5
  - @shared/observability@0.30.3
  - @osn/db@0.34.5
  - @pulse/db@0.20.41
  - @zap/db@0.8.3

## 0.31.5

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @osn/db@0.34.4
  - @pulse/db@0.20.40
  - @shared/db-utils@0.15.4
  - @shared/observability@0.30.2
  - @shared/osn-auth-client@0.9.2
  - @zap/db@0.8.2
  - @shared/crypto@0.18.12

## 0.31.4

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.

## 0.31.3

### Patch Changes

- Updated dependencies [6437210]
  - @shared/db-utils@0.15.3
  - @osn/db@0.34.3
  - @pulse/db@0.20.39
  - @zap/db@0.8.1
  - @shared/crypto@0.18.11
  - @shared/osn-auth-client@0.9.1

## 0.31.2

### Patch Changes

- Updated dependencies [29ffbe2]
  - @shared/osn-auth-client@0.9.0

## 0.31.1

### Patch Changes

- Updated dependencies [cf828a6]
  - @shared/observability@0.30.1
  - @shared/crypto@0.18.10
  - @shared/osn-auth-client@0.8.28

## 0.31.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- Updated dependencies [8890164]
- Updated dependencies [8890164]
  - @shared/observability@0.30.0
  - @shared/openapi-tools@0.2.0
  - @shared/crypto@0.18.9
  - @shared/osn-auth-client@0.8.27

## 0.30.34

### Patch Changes

- Updated dependencies [9c5eccf]
  - @zap/db@0.8.0

## 0.30.33

### Patch Changes

- Updated dependencies [cb2ff53]
  - @shared/crypto@0.18.8
  - @shared/osn-auth-client@0.8.26
  - @shared/observability@0.29.1
  - @osn/db@0.34.2

## 0.30.32

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @osn/db@0.34.1
  - @pulse/db@0.20.38
  - @shared/crypto@0.18.7
  - @shared/db-utils@0.15.2
  - @zap/db@0.7.16
  - @shared/osn-auth-client@0.8.25

## 0.30.31

### Patch Changes

- Updated dependencies [914df0d]
- Updated dependencies [914df0d]
  - @osn/db@0.34.0
  - @shared/observability@0.29.0
  - @shared/crypto@0.18.6
  - @shared/osn-auth-client@0.8.24

## 0.30.30

### Patch Changes

- 417840d: Pulse: while another profile of the account still uses Pulse, one profile's leave keeps the account's Pulse enrolment at osn-api and the account's onboarding. Only the account's last profile to leave asks `left`, and only its hard delete removes the onboarding row. A leave records its profile's account mapping; a profile Pulse maps while the last ask is `left` asks `joined`; a `left` ask still standing at the last leave's hard delete becomes a `joined` ask when another profile uses Pulse. The web onboarding flag now holds the profile id it was set for.
- Updated dependencies [417840d]
  - @pulse/db@0.20.37

## 0.30.29

### Patch Changes

- Updated dependencies [0c23f92]
  - @osn/db@0.33.7
  - @shared/crypto@0.18.5
  - @shared/osn-auth-client@0.8.23

## 0.30.28

### Patch Changes

- Updated dependencies [fe07abc]
  - @osn/db@0.33.6
  - @shared/crypto@0.18.4
  - @shared/osn-auth-client@0.8.22

## 0.30.27

### Patch Changes

- 358527e: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [358527e]
- Updated dependencies [b7848e3]
  - @pulse/db@0.20.36
  - @zap/db@0.7.15
  - @shared/crypto@0.18.3
  - @shared/db-utils@0.15.1
  - @shared/observability@0.28.4
  - @shared/openapi-tools@0.1.12
  - @shared/osn-auth-client@0.8.21
  - @shared/rate-limit@0.4.4
  - @osn/db@0.33.5

## 0.30.26

### Patch Changes

- Updated dependencies [df6ab6c]
  - @osn/db@0.33.4
  - @shared/crypto@0.18.2
  - @shared/osn-auth-client@0.8.20

## 0.30.25

### Patch Changes

- d312452: pulse-api's Worker keeps both of its outbound ARC keys, the graph bridge's and the leave-app key, registered with osn-api from the requests each isolate serves. A new isolate holds each request until both keys register or 3 seconds pass; each registration runs under the starting request's `waitUntil` to its 10-second timeout; a failed one is logged and sent again on the next request; and a key that still signs is replaced after the answer. `wrangler.toml` sets `nodejs_compat_populate_process_env`, so the Worker can read `INTERNAL_SERVICE_SECRET`. Both keys share one key-life rule, and local development now also needs `NODE_ENV` other than `production`. Calls to osn-api go only to an `https:` origin, or to `http:` on `localhost`, `127.0.0.1` or `[::1]` in local development. `@pulse/db` reads its bun:sqlite path only when the layer is built, so the Worker bundle starts on workerd.
- Updated dependencies [d312452]
  - @pulse/db@0.20.35

## 0.30.24

### Patch Changes

- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0
  - @osn/db@0.33.3
  - @pulse/db@0.20.34
  - @zap/db@0.7.14
  - @shared/crypto@0.18.1
  - @shared/osn-auth-client@0.8.19

## 0.30.23

### Patch Changes

- b8fc677: osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.
- Updated dependencies [b8fc677]
  - @shared/crypto@0.18.0
  - @shared/osn-auth-client@0.8.18
  - @osn/db@0.33.2

## 0.30.22

### Patch Changes

- bffe977: Restoring a Pulse leave now tells osn-api the account is back, so its Pulse enrolment opens again. Leaves, restores and onboarding write the account's one row in the new `pulse_enrollment_notices` table, in the batch of the change; the latest ask replaces the last, so a stale leave can no longer land after a restore's join. Each ask is sent at once, and every send reads the row just before calling osn-api; the enrolment calls abort their request after 10 seconds. An ask settles only when osn-api answers a call made 15 minutes or more after it, which the six-hourly sweep makes, so onboarding's join now gets retries too. When the row turns to the other state during a call, its ask is sent once more after that ask's own call has had its timeout. A leave ask goes with the account's last leave job, and one the hard delete's own statement deleted before it settled counts as `abandoned` on the new `pulse.enrollment.notice.outcome` counter, which replaces `pulse.account.deletion.enrollment_notify` and `pulse.onboarding.enrollment_notify`. A notice sweep that cannot read its asks is logged, and the hard delete runs anyway. `pulse_deletion_jobs.enrollment_notify_done_at` is dropped. `POST /account/restore` still answers only `{ cancelled }`, and answers `cancelled: false` when the hard delete or the deadline took the job first. Completing onboarding for an account Pulse has erased stores nothing and answers 401. The account export carries the account's notice as a `pulse.enrolment` section (`state`, `requestedAt`, `sentAt`, no id), which osn-api's export header now lists. `@shared/db-utils` adds `commitBatchResults`, which commits like `commitBatch` and answers each statement's result. The `pulse-event-rsvp` E2E flow checks that onboarding and a restore each open the account's enrolment at osn-api.
- Updated dependencies [bffe977]
  - @pulse/db@0.20.33
  - @shared/db-utils@0.14.1
  - @osn/db@0.33.1
  - @zap/db@0.7.13
  - @shared/crypto@0.17.17
  - @shared/osn-auth-client@0.8.17

## 0.30.21

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0
  - @osn/db@0.33.0
  - @pulse/db@0.20.32
  - @zap/db@0.7.12
  - @shared/crypto@0.17.16
  - @shared/osn-auth-client@0.8.16

## 0.30.20

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0
  - @osn/db@0.32.4
  - @pulse/db@0.20.31
  - @zap/db@0.7.11
  - @shared/crypto@0.17.15
  - @shared/osn-auth-client@0.8.15

## 0.30.19

### Patch Changes

- 8197309: pulse-api's leave-app ARC key (step-up verify, app-enrollment join and leave) is replaced before it expires: the Bun host registers each new key with osn-api, with the full pulse-api scope string, before it signs anything. A registration that fails, at boot or at a rotation, is retried in the background, 5 seconds then doubling up to 5 minutes, with a fresh key each time, while the current key keeps signing; a registration with no answer in 10 seconds counts as failed, and each failure logs a warning. `PULSE_LEAVE_ARC_KEY_TTL_HOURS` is read when each key is made and kept between 2 hours and about 24.8 days. The E2E launcher's comment says pulse-api retries a failed leave-app registration.

## 0.30.18

### Patch Changes

- 895adb0: Leaving Pulse: the leave job records that osn-api has the leave only once osn-api answers 2xx, and each pass of `runLeaveSweeps` sends the notice again for jobs not yet recorded, each call bounded to 10 seconds, before the hard delete runs. The hard delete purges a job only while it still stands as read, and counts a job purged before osn-api confirmed it as `abandoned` on `pulse.account.deletion.enrollment_notify`. A restore is refused from the job's hard-delete date on. A second leave request that loses the insert to another answers that the leave is already pending. `pulse_deletion_jobs` doc comments state what each column and step does. An event or series whose creator has no display name and no handle records no creator name; the name never comes from the email address.
- Updated dependencies [895adb0]
  - @pulse/db@0.20.30

## 0.30.17

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @osn/db@0.32.3
  - @pulse/db@0.20.29
  - @shared/crypto@0.17.14
  - @shared/db-utils@0.12.1
  - @shared/observability@0.28.3
  - @shared/openapi-tools@0.1.11
  - @shared/osn-auth-client@0.8.14
  - @shared/rate-limit@0.4.3
  - @zap/db@0.7.10

## 0.30.16

### Patch Changes

- 20d219a: pulse-api calls osn-api through one function, `osnFetch()` (`lib/osn-api-url.ts`), from the graph bridge, the leave-Pulse bridge and both key registrations, the rotation included. It sets `redirect: "manual"` over whatever its caller passes: each request goes to `OSN_API_URL` alone, and a 3xx answer fails the call. Its comment and `wiki/pulse/pulse.md` state how a Worker bundle and the Bun host each meet the deployed-tier test.

## 0.30.15

### Patch Changes

- c621f31: A new Pulse event or series stores its creator's name only after the display-name rule from `@osn/db/display-name` accepts it, the rule osn-api applies to its own column. Whether the name comes from osn-api or, when osn-api does not answer, from the caller's token, a refused name gives way to the next one the caller has (osn-api's display name, then `@handle`; or the token's display name, `@handle`, then the email's local part), the stored name is trimmed, and a row holds no name when none is left. `@pulse/api` now depends on `@osn/db` for that one module, which imports nothing; an oxlint override refuses every other `@osn/api` or `@osn/db` import in `pulse/api/src`.

  pulse-api reads `OSN_API_URL` at each call through `osnApiUrl()` (`lib/osn-api-url.ts`), in the graph bridge, the leave-Pulse bridge and the leave-app key registration, instead of once at module load, where workerd's `process.env` is empty. Outside local development — `OSN_ENV` set to anything but `local`, or `NODE_ENV=production` — an origin that is not `https:` fails the call. `@shared/crypto/testing`'s `makeAccessTokenSigner` takes optional `handle` and `displayName` claims, as osn-api mints them.

- Updated dependencies [c621f31]
  - @osn/db@0.32.2
  - @shared/crypto@0.17.13
  - @shared/osn-auth-client@0.8.13

## 0.30.14

### Patch Changes

- Updated dependencies [3615bbc]
  - @shared/db-utils@0.12.0
  - @pulse/db@0.20.28
  - @zap/db@0.7.9
  - @shared/crypto@0.17.12
  - @shared/osn-auth-client@0.8.12

## 0.30.13

### Patch Changes

- @shared/crypto@0.17.11
  - @shared/osn-auth-client@0.8.11

## 0.30.12

### Patch Changes

- Updated dependencies [164012f]
  - @shared/db-utils@0.11.2
  - @pulse/db@0.20.27
  - @zap/db@0.7.8
  - @shared/crypto@0.17.10
  - @shared/osn-auth-client@0.8.10

## 0.30.11

### Patch Changes

- Updated dependencies [1619320]
  - @shared/observability@0.28.2
  - @shared/crypto@0.17.9
  - @shared/osn-auth-client@0.8.9

## 0.30.10

### Patch Changes

- da2ce98: Pulse records an event's or series' creator name from osn-api at creation, and a web session's claims carry no display name. The session probe asks osn-api for the profile's handle, name and avatar again once the stored ones are five minutes old (`pulse_web_sessions.profile_checked_at`, a new nullable column). Pulse's profile-display lookup keeps only the entries of osn-api's answer that carry a string id and handle, and aborts its request on a timeout. osn-api's example env sets `OSN_ACCESS_TOKEN_TTL=300`, the value every deployed tier already uses.
- Updated dependencies [da2ce98]
  - @pulse/db@0.20.26

## 0.30.9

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
  - @pulse/db@0.20.25
  - @shared/crypto@0.17.8
  - @shared/db-utils@0.11.1
  - @shared/observability@0.28.1
  - @shared/openapi-tools@0.1.10
  - @shared/osn-auth-client@0.8.8
  - @shared/rate-limit@0.4.2
  - @zap/db@0.7.7

## 0.30.8

### Patch Changes

- Updated dependencies [bb0450c]
  - @shared/observability@0.28.0
  - @shared/crypto@0.17.7
  - @shared/osn-auth-client@0.8.7

## 0.30.7

### Patch Changes

- Updated dependencies [6854ddf]
  - @shared/observability@0.27.1
  - @shared/crypto@0.17.6
  - @shared/osn-auth-client@0.8.6

## 0.30.6

### Patch Changes

- Updated dependencies [a4ca4f7]
  - @shared/observability@0.27.0
  - @shared/crypto@0.17.5
  - @shared/osn-auth-client@0.8.5

## 0.30.5

### Patch Changes

- Updated dependencies [4b6fa55]
  - @shared/db-utils@0.11.0
  - @pulse/db@0.20.24
  - @zap/db@0.7.6
  - @shared/crypto@0.17.4
  - @shared/osn-auth-client@0.8.4

## 0.30.4

### Patch Changes

- Updated dependencies [a7432cd]
  - @shared/db-utils@0.10.1
  - @pulse/db@0.20.23
  - @zap/db@0.7.5
  - @shared/crypto@0.17.3
  - @shared/osn-auth-client@0.8.3

## 0.30.3

### Patch Changes

- @shared/crypto@0.17.2
  - @shared/osn-auth-client@0.8.2

## 0.30.2

### Patch Changes

- @shared/crypto@0.17.1
  - @shared/osn-auth-client@0.8.1

## 0.30.1

### Patch Changes

- 8235ebd: Apps ask osn-api for the one ARC key a token names instead of the whole key list. `verifyOsnArcToken` (`@shared/osn-auth-client/arc`) fetches `<issuer>/.well-known/arc-jwks.json?kid=<ask>` and keeps an osn-api key four minutes from when its fetch started; it reads a whole-list answer the same way, so an osn-api on the earlier code still verifies. `resolvePublicKeyForKid`'s third argument is now a `KeyLookup` (`names`, the `from` URL, `ttlMs`), whose fetches share one flight per cache key apart from access-token fetches; two-argument calls are unchanged. `@shared/crypto/arc-kid` adds `ask` to `checkArcKid`'s lookup (the `<uuid>.<expiry>` and the parts shaped as MACs), `readArcKeyAsk`, which osn-api reads an ask with, and `holdsArcKidKey`.

  osn-api answers `?kid=`: an ask no osn-api could have minted a kid for gets no key and no read; a kid one of whose MACs verifies under a secret it holds is answered from the isolate's memory (a key found held a minute from its read's start, one not found 30 seconds; at most 1,024 keys and, apart, 128 absences; asks share a read for five seconds), with one primary-key read when not held; a kid it cannot verify is answered from memory when its key is held, and otherwise read under 30 a minute per app zone or address (per Cloudflare location), holding a key found and never an absence. An app's ask spends no other budget and calls no coordination store. The whole list keeps its minute budgets and per-zone hour budget; every address now shares one hour budget of 60. A failed key read answers 500. New counter `osn.arc.jwks.key_lookups`; `osn.arc.jwks.refused` gains reason `probe`. Zap's and Pulse's test stand-ins answer by kid.

- Updated dependencies [8235ebd]
  - @shared/crypto@0.17.0
  - @shared/osn-auth-client@0.8.0

## 0.30.0

### Minor Changes

- 1bf7502: osn-api's outbound ARC key ids can carry a MAC under `OSN_ARC_KID_SECRET`, a secret held for that alone, beside the one under `INTERNAL_SERVICE_SECRET`. `@shared/crypto/arc-kid` takes both secrets (`ArcKidSecrets`): `mintArcKid` puts one MAC in the kid for each secret of at least 32 characters, and `checkArcKid` admits a kid one of whose MACs verifies under a secret the app holds, answering what to look the key up by (`ArcKidLookup`), or `null`. A checked kid is looked up and cached by the `<uuid>.<expiry>` its verified MAC covers, through the new `names` argument of `resolvePublicKeyForKid` (`@shared/osn-auth-client/jwks-cache`), never by a part the app did not verify. `OsnArcVerification` takes `kidSecret` and `serviceSecret`. osn-api, Zap and Pulse read `OSN_ARC_KID_SECRET`; unset, each behaves as before. osn-api warns once per key, naming the secret, when either is too short to key a MAC. Every Worker ignores a kid secret equal to the service secret, and osn-api warns of it. The inventory lists the secret as optional for osn-api, zap-api and cire-api on dev and production, one value per tier; dev refuses one under 32 characters, or equal to `INTERNAL_SERVICE_SECRET` on a Worker holding both.

### Patch Changes

- Updated dependencies [1bf7502]
  - @shared/crypto@0.16.0
  - @shared/osn-auth-client@0.7.0

## 0.29.16

### Patch Changes

- Updated dependencies [c266b7f]
  - @shared/observability@0.26.6
  - @shared/crypto@0.15.14
  - @shared/osn-auth-client@0.6.1

## 0.29.15

### Patch Changes

- Updated dependencies [89d6af2]
  - @shared/db-utils@0.10.0
  - @shared/osn-auth-client@0.6.0
  - @pulse/db@0.20.22
  - @zap/db@0.7.4
  - @shared/crypto@0.15.13

## 0.29.14

### Patch Changes

- @shared/crypto@0.15.12
  - @shared/osn-auth-client@0.5.12

## 0.29.13

### Patch Changes

- @shared/crypto@0.15.11
  - @shared/osn-auth-client@0.5.11

## 0.29.12

### Patch Changes

- Updated dependencies [9b7ecdc]
  - @shared/observability@0.26.5
  - @shared/crypto@0.15.10
  - @shared/osn-auth-client@0.5.10

## 0.29.11

### Patch Changes

- 358e73f: Cut 90 test cases that another pulse-api test was seen to catch when the source line each one guards was broken, repair six cases that could not fail, test that a private series stays hidden from a stranger and that another guest's RSVP never opens a private event, and pin the clock in two cases that failed just after local midnight.

## 0.29.10

### Patch Changes

- Updated dependencies [41c1a77]
  - @shared/crypto@0.15.9
  - @shared/osn-auth-client@0.5.9

## 0.29.9

### Patch Changes

- @shared/crypto@0.15.8
  - @shared/osn-auth-client@0.5.8

## 0.29.8

### Patch Changes

- Updated dependencies [5742a4e]
  - @shared/observability@0.26.4
  - @shared/crypto@0.15.7
  - @shared/osn-auth-client@0.5.7

## 0.29.7

### Patch Changes

- 2aca4d6: The local Bun servers listen on the address their own variable names: `OSN_LOCAL_HOSTNAME` for `@osn/api`, `PULSE_LOCAL_HOSTNAME` for `@pulse/api`. Unset, as under `bun run dev`, each listens on every interface. `@musubi/infra`'s check of what osn-api reads on dev lists `OSN_LOCAL_HOSTNAME` among the names the dev stack leaves unset.

## 0.29.6

### Patch Changes

- Updated dependencies [db8c428]
  - @shared/observability@0.26.3
  - @shared/crypto@0.15.6
  - @shared/osn-auth-client@0.5.6

## 0.29.5

### Patch Changes

- Updated dependencies [adec70d]
  - @shared/crypto@0.15.5
  - @shared/observability@0.26.2
  - @shared/db-utils@0.9.5
  - @shared/osn-auth-client@0.5.5
  - @pulse/db@0.20.21
  - @zap/db@0.7.3

## 0.29.4

### Patch Changes

- Updated dependencies [f040da3]
  - @pulse/db@0.20.20
  - @zap/db@0.7.2
  - @shared/openapi-tools@0.1.9
  - @shared/rate-limit@0.4.1
  - @shared/crypto@0.15.4
  - @shared/osn-auth-client@0.5.4

## 0.29.3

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
  - @pulse/db@0.20.19
  - @shared/crypto@0.15.3
  - @shared/db-utils@0.9.4
  - @shared/observability@0.26.1
  - @shared/osn-auth-client@0.5.3
  - @zap/db@0.7.1

## 0.29.2

### Patch Changes

- Updated dependencies [05ca2d8]
  - @shared/observability@0.26.0
  - @shared/crypto@0.15.2
  - @shared/osn-auth-client@0.5.2

## 0.29.1

### Patch Changes

- @shared/crypto@0.15.1
  - @shared/osn-auth-client@0.5.1

## 0.29.0

### Minor Changes

- 582649a: Pulse and Zap take part in account deletion. Pulse's preview lists the upcoming events a person hosts, one action per series and per other event (one for all past 100), with the 14-day cancellation as the default; its erasure takes the answers and `deleteEverything`, keeps a cancelled event 14 days for its guests or deletes it, deletes the person's series and web sessions, and answers what it kept. `POST /internal/account-sessions/revoke` ends a person's Pulse web sessions. Zap's preview lists nothing; its erasure removes the person's memberships, deletes a chat left with no one, replaces their sender id on what stays with a deletion sentinel and wipes the body of a plain-text message they wrote, recording each account in `zap_account_purges`. Each erasure checks state as each write runs and answers a call that overlaps another with the same kept list; the preview and session-end bodies carry no account id, and the erasure body no email address. Both verify osn-api's ARC tokens against the keys osn-api publishes, treating an `INTERNAL_SERVICE_SECRET` under 32 characters as absent; Pulse's key registry and register-service routes are gone, and Zap's registry refuses keys for osn-api.

### Patch Changes

- Updated dependencies [582649a]
- Updated dependencies [582649a]
  - @zap/db@0.7.0
  - @shared/osn-auth-client@0.5.0
  - @shared/crypto@0.15.0
  - @shared/observability@0.25.1

## 0.28.25

### Patch Changes

- Updated dependencies [3437d4a]
  - @shared/observability@0.25.0
  - @shared/crypto@0.14.35
  - @shared/osn-auth-client@0.4.73

## 0.28.24

### Patch Changes

- @shared/crypto@0.14.34
  - @shared/osn-auth-client@0.4.72

## 0.28.23

### Patch Changes

- c34015f: A step-up token is now bound to the session that minted it. `POST /step-up/passkey/complete`, `POST /step-up/email/:requestId/status` and `POST /step-up/totp/complete` stamp the family of the caller's live session into the token as `osn_fam`, and every gate that spends a token, `POST /internal/step-up/verify` included, refuses one whose family has no live, unrestricted, unexpired session of the account left, or that carries no `osn_fam`, before it claims the token's single-use id. A token minted on a device that has since signed out, been revoked or been swept is refused at every gate, whoever presents it, another live session of the account and Pulse included; a renewal keeps the family, so the minting session's silent refresh does not end it. The refusal counts as `osn.auth.step_up.verified{result="session_ended"}`, a new label on `StepUpVerifyResult`.

  `POST /internal/step-up/verify` takes a required `profile_id`, the profile the calling service verified its own caller as, and refuses a token that is not of the account owning it; it spends `pulse_app_delete` only for `pulse-api` and `zap_app_delete` only for `zap-api`, and accepts no `account_delete`. Pulse's `DELETE /account` sends its caller's profile id. `issueStepUpToken`, `completeStepUpPasskey`, `completeStepUpTotp` and `stepUpEmailStatus` take a `MintingSession` (`{ accountId, familyId }`) in place of the account id; `verifyStepUpForExternalPurpose` takes the profile id; `verifyStepUpToken` always takes the expected account; and every step-up verifier now needs `Db` and can fail with `DatabaseError`, which `DELETE /account`, `GET /account/export` and `POST /internal/step-up/verify` answer as a 500.

- Updated dependencies [c34015f]
  - @shared/observability@0.24.2
  - @shared/crypto@0.14.33
  - @shared/osn-auth-client@0.4.71

## 0.28.22

### Patch Changes

- Updated dependencies [0d8f467]
  - @shared/observability@0.24.1
  - @shared/crypto@0.14.32
  - @shared/osn-auth-client@0.4.70

## 0.28.21

### Patch Changes

- Updated dependencies [6e75a5f]
  - @zap/db@0.6.19
  - @shared/crypto@0.14.31
  - @shared/osn-auth-client@0.4.69

## 0.28.20

### Patch Changes

- Updated dependencies [45c409b]
  - @shared/observability@0.24.0
  - @shared/rate-limit@0.4.0
  - @shared/crypto@0.14.30
  - @shared/osn-auth-client@0.4.68

## 0.28.19

### Patch Changes

- Updated dependencies [f052448]
  - @shared/observability@0.23.0
  - @shared/crypto@0.14.29
  - @shared/osn-auth-client@0.4.67

## 0.28.18

### Patch Changes

- Updated dependencies [0821963]
  - @shared/observability@0.22.0
  - @shared/crypto@0.14.28
  - @shared/osn-auth-client@0.4.66

## 0.28.17

### Patch Changes

- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @shared/observability@0.21.0
  - @shared/crypto@0.14.27
  - @shared/osn-auth-client@0.4.65

## 0.28.16

### Patch Changes

- Updated dependencies [64cb5fa]
  - @shared/observability@0.20.3
  - @shared/crypto@0.14.26
  - @shared/osn-auth-client@0.4.64

## 0.28.15

### Patch Changes

- @shared/crypto@0.14.25
  - @shared/osn-auth-client@0.4.63

## 0.28.14

### Patch Changes

- Updated dependencies [73043c4]
  - @pulse/db@0.20.18
  - @zap/db@0.6.18
  - @shared/crypto@0.14.24
  - @shared/osn-auth-client@0.4.62

## 0.28.13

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
  - @pulse/db@0.20.17
  - @shared/crypto@0.14.23
  - @shared/db-utils@0.9.3
  - @shared/observability@0.20.2
  - @zap/db@0.6.17
  - @shared/osn-auth-client@0.4.61

## 0.28.12

### Patch Changes

- f860728: Stop exporting symbols used only inside their own file, drop re-exports nothing imports, and delete declarations nothing reads. No behaviour changes.

## 0.28.11

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.
- Updated dependencies [6dbdb99]
  - @pulse/db@0.20.16
  - @shared/observability@0.20.1
  - @zap/db@0.6.16
  - @shared/crypto@0.14.22
  - @shared/osn-auth-client@0.4.60

## 0.28.10

### Patch Changes

- 08d9eaf: Workers tracing and logging move to Cloudflare's own observability. `@shared/observability/tracing` exports `WorkersTracingLive` and `installWorkersTracing`: a Worker installs its handler's `ctx.tracing`, and every sampled `Effect.withSpan` then joins the invocation's Workers trace as a custom span, beside Cloudflare's own handler, D1 and `fetch` spans. A mirrored span carries string, number and boolean attributes (a deny-listed key as `[REDACTED]`), marks a failure with `error.type` and error status, never an error message, and records no exception. On workerd the redacting logger now hands Workers Logs each entry as an object, through the console method of its level, so its keys are indexed, and lists no tracer logger there; elsewhere the tracer logger sees redacted input. Every logger scrubs a logged cause's failures and defects before rendering it, the mirror matches a deny-listed key on its last dotted segment too, and `loadConfig` parses `OTEL_EXPORTER_OTLP_HEADERS` only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

  Removed, since nothing registered the global OpenTelemetry provider or propagator they needed: `instrumentedFetch` and the `./fetch` subpath (callers use `fetch`, which Cloudflare traces on a Worker), the workerd OTLP exporter `makeOtlpTracing`, the `traceparent` helpers, and the Elysia plugin's server span. `observabilityPlugin()` takes no options. No call between services carries trace context. osn-api installs `ctx.tracing` in `fetch` and `scheduled`, no longer flushes spans, and runs its cron sweeps on `runOsn`. `@shared/feature-flags` and `@shared/turnstile` drop their `@shared/observability` dependency.

- Updated dependencies [08d9eaf]
  - @shared/observability@0.20.0
  - @shared/crypto@0.14.21
  - @shared/osn-auth-client@0.4.59

## 0.28.9

### Patch Changes

- Updated dependencies [e6b19ae]
  - @shared/observability@0.19.5
  - @shared/crypto@0.14.20
  - @shared/osn-auth-client@0.4.58

## 0.28.8

### Patch Changes

- Updated dependencies [a56d73d]
  - @shared/observability@0.19.4
  - @shared/crypto@0.14.19
  - @shared/osn-auth-client@0.4.57

## 0.28.7

### Patch Changes

- b204d58: Every event status write states the state it expects. Automatic transitions leave a cancelled or finished event as it is. Organiser cancels stamp `cancelledAt` and `cancellationReason`, and a series cancel sends its two guarded statements as one D1 batch. The organiser cannot change an event the host-left flow owns, set `maybe_finished`, or edit a cancelled series, and a series edit takes a `this_and_following` cutoff only from its own instances. Hosted events that are already cancelled join the same 14-day hard delete when the host leaves Pulse, and cancelling the leave clears every hard-delete date it set. Concurrent RSVPs keep the first share source and both succeed. RSVPs and invites close on a cancelled event; replies given before the cancel are kept. An RSVP reads its event and the caller's reply in one statement.

## 0.28.6

### Patch Changes

- Updated dependencies [ad20023]
  - @shared/observability@0.19.3
  - @shared/crypto@0.14.18
  - @shared/osn-auth-client@0.4.56

## 0.28.5

### Patch Changes

- Updated dependencies [432200d]
  - @shared/observability@0.19.2
  - @shared/crypto@0.14.17
  - @shared/osn-auth-client@0.4.55

## 0.28.4

### Patch Changes

- 1eda358: Run independent awaits concurrently on hot paths: OIDC consent context, event status transitions and coordination store clear.
- 1eda358: Event status transitions now write only while the row still has the status they were derived from, so a cancel or early close committed between a read and its transition write is no longer overwritten.

## 0.28.3

### Patch Changes

- dfae4a2: Run most test files with `isolate: false`, so a Vitest worker loads the app once instead of once per file. Files that call `vi.mock`, `vi.doMock` or `vi.resetModules` keep their own module cache in a separate project, and a setup file restores timers, mocks, stubs and `process.env` after each file.

## 0.28.2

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
  - @pulse/db@0.20.15
  - @shared/crypto@0.14.16
  - @shared/db-utils@0.9.2
  - @shared/observability@0.19.1
  - @shared/openapi-tools@0.1.8
  - @shared/osn-auth-client@0.4.54
  - @shared/rate-limit@0.3.10
  - @zap/db@0.6.15

## 0.28.1

### Patch Changes

- @shared/crypto@0.14.15
  - @shared/osn-auth-client@0.4.53

## 0.28.0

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

- Updated dependencies [403cd83]
  - @shared/crypto@0.14.14
  - @shared/observability@0.19.0
  - @shared/rate-limit@0.3.9
  - @shared/osn-auth-client@0.4.52

## 0.27.33

### Patch Changes

- Updated dependencies [e54a834]
  - @shared/db-utils@0.9.1
  - @pulse/db@0.20.14
  - @zap/db@0.6.14
  - @shared/crypto@0.14.13
  - @shared/osn-auth-client@0.4.51

## 0.27.32

### Patch Changes

- Updated dependencies [5bf9d31]
  - @shared/db-utils@0.9.0
  - @pulse/db@0.20.13
  - @zap/db@0.6.13
  - @shared/crypto@0.14.12
  - @shared/osn-auth-client@0.4.50

## 0.27.31

### Patch Changes

- 75ebdfb: Move the monorepo's drizzle-orm from 1.0.0-rc.4 to 1.0.0-rc.5 and drizzle-kit to
  1.0.0-rc.5 in the db packages. The repository patch that keeps bound values out
  of drizzle's errors and logs is ported to rc.5 and now also drops `params` from
  the Effect query error's JSON.
- Updated dependencies [75ebdfb]
  - @shared/db-utils@0.8.3
  - @shared/crypto@0.14.11
  - @pulse/db@0.20.12
  - @zap/db@0.6.12
  - @shared/osn-auth-client@0.4.49

## 0.27.30

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @pulse/db@0.20.11
  - @shared/crypto@0.14.10
  - @shared/db-utils@0.8.2
  - @shared/observability@0.18.12
  - @shared/openapi-tools@0.1.7
  - @shared/osn-auth-client@0.4.48
  - @shared/rate-limit@0.3.8
  - @shared/redis@0.8.7
  - @zap/db@0.6.11

## 0.27.29

### Patch Changes

- Updated dependencies [a3364fb]
  - @shared/observability@0.18.11
  - @shared/crypto@0.14.9
  - @shared/osn-auth-client@0.4.47

## 0.27.28

### Patch Changes

- Updated dependencies [961a09e]
  - @zap/db@0.6.10
  - @shared/crypto@0.14.8
  - @shared/osn-auth-client@0.4.46

## 0.27.27

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.
- Updated dependencies [569c73b]
  - @pulse/db@0.20.10
  - @shared/crypto@0.14.7
  - @shared/db-utils@0.8.1
  - @shared/observability@0.18.10
  - @shared/redis@0.8.6
  - @zap/db@0.6.9
  - @shared/osn-auth-client@0.4.45

## 0.27.26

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
  - @pulse/db@0.20.9
  - @zap/db@0.6.8
  - @shared/osn-auth-client@0.4.44

## 0.27.25

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @pulse/db@0.20.8
  - @shared/crypto@0.14.5
  - @shared/db-utils@0.7.6
  - @shared/observability@0.18.9
  - @shared/openapi-tools@0.1.6
  - @shared/osn-auth-client@0.4.43
  - @shared/rate-limit@0.3.7
  - @shared/redis@0.8.5
  - @zap/db@0.6.7

## 0.27.24

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- a1c5be8: `@pulse/api`: the local Bun server compiles routes ahead of time, so per-IP
  rate limits see the client's address and no longer answer every session check,
  discovery request and sign-in leg with 429. Workers keep AOT off.

  `@pulse/web`: "Skip for now" on the welcome screen lands on the home feed
  instead of bouncing back to `/welcome`.

- Updated dependencies [ddece0f]
  - @pulse/db@0.20.7
  - @shared/crypto@0.14.4
  - @shared/db-utils@0.7.5
  - @shared/observability@0.18.8
  - @shared/rate-limit@0.3.6
  - @shared/redis@0.8.4
  - @zap/db@0.6.6
  - @shared/osn-auth-client@0.4.42

## 0.27.23

### Patch Changes

- 7dc62af: Update Wrangler across Worker and D1 workspaces. Enable unredacted native traces in local and dev Worker tiers, and configure query-string redaction while production and staging trace rollout is gated on live URL checks.
- Updated dependencies [7dc62af]
  - @pulse/db@0.20.6
  - @zap/db@0.6.5
  - @shared/crypto@0.14.3
  - @shared/osn-auth-client@0.4.41

## 0.27.22

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @pulse/db@0.20.5
  - @shared/crypto@0.14.2
  - @shared/db-utils@0.7.4
  - @shared/observability@0.18.7
  - @shared/openapi-tools@0.1.5
  - @shared/osn-auth-client@0.4.40
  - @shared/rate-limit@0.3.5
  - @shared/redis@0.8.3
  - @zap/db@0.6.4

## 0.27.21

### Patch Changes

- Updated dependencies [02e80c7]
  - @shared/observability@0.18.6
  - @shared/crypto@0.14.1
  - @shared/osn-auth-client@0.4.39

## 0.27.20

### Patch Changes

- 0da7ae1: Queries that filter by a list of ids now bind the list as one JSON parameter (`jsonEachIn`) instead of one parameter per id, so their parameter count no longer grows with the list and cannot pass D1's limit of 100: in `@osn/api` the profile and organisation search probes, the graph list hydrations, the profile-display batch read, the account-email lookup and the erasure, export and passkey reads; in `@pulse/api` the data-subject export and the erasure batch; in `@zap/api` the export reads.

  `@pulse/api`: `/internal/account-export` accepts at most 50 profile ids, the same cap as `/internal/account-deleted`, and answers 422 above it.

## 0.27.19

### Patch Changes

- Updated dependencies [f2f244d]
  - @shared/crypto@0.14.0
  - @shared/observability@0.18.5
  - @shared/osn-auth-client@0.4.38

## 0.27.18

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @pulse/db@0.20.4
  - @shared/crypto@0.13.11
  - @shared/db-utils@0.7.3
  - @shared/observability@0.18.4
  - @shared/openapi-tools@0.1.4
  - @shared/osn-auth-client@0.4.37
  - @shared/rate-limit@0.3.4
  - @shared/redis@0.8.2
  - @zap/db@0.6.3

## 0.27.17

### Patch Changes

- Updated dependencies [b02b9be]
  - @shared/osn-auth-client@0.4.36

## 0.27.16

### Patch Changes

- a575226: `drizzle-orm` is patched so a failed query's error message carries only the SQL
  text, and its bound values sit on a non-enumerable `params` field. A failed
  write no longer puts personal data into log lines, `String(e)` reasons or
  exported span exceptions. `@shared/dev-urls`: its test mirroring the cire
  `WEB_ORIGIN` rule follows the stricter exact-origin check.

## 0.27.15

### Patch Changes

- Updated dependencies [0a37a96]
  - @shared/db-utils@0.7.2
  - @pulse/db@0.20.3
  - @zap/db@0.6.2
  - @shared/crypto@0.13.10
  - @shared/osn-auth-client@0.4.35

## 0.27.14

### Patch Changes

- b229bf5: Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner.
  Comments and test strings only; no behaviour changes.
- Updated dependencies [b229bf5]
  - @shared/crypto@0.13.9
  - @shared/osn-auth-client@0.4.34

## 0.27.13

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.
- Updated dependencies [76aa4f6]
  - @shared/observability@0.18.3
  - @shared/crypto@0.13.8
  - @shared/osn-auth-client@0.4.33

## 0.27.12

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/observability@0.18.2
  - @shared/crypto@0.13.7
  - @shared/osn-auth-client@0.4.32

## 0.27.11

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
  - @shared/osn-auth-client@0.4.31
  - @shared/redis@0.8.1

## 0.27.10

### Patch Changes

- Updated dependencies [73a8454]
  - @shared/observability@0.18.1
  - @shared/crypto@0.13.5
  - @shared/osn-auth-client@0.4.30

## 0.27.9

### Patch Changes

- Updated dependencies [f756993]
  - @shared/observability@0.18.0
  - @shared/crypto@0.13.4
  - @shared/osn-auth-client@0.4.29

## 0.27.8

### Patch Changes

- Updated dependencies [46023fa]
  - @shared/observability@0.17.0
  - @shared/redis@0.8.0
  - @shared/crypto@0.13.3
  - @shared/osn-auth-client@0.4.28

## 0.27.7

### Patch Changes

- Updated dependencies [5e47301]
  - @shared/observability@0.16.0
  - @shared/redis@0.7.0
  - @shared/crypto@0.13.2
  - @shared/osn-auth-client@0.4.27

## 0.27.6

### Patch Changes

- @shared/crypto@0.13.1
  - @shared/osn-auth-client@0.4.26

## 0.27.5

### Patch Changes

- Updated dependencies [d287d72]
  - @shared/crypto@0.13.0
  - @shared/observability@0.15.0
  - @shared/redis@0.6.0
  - @shared/osn-auth-client@0.4.25

## 0.27.4

### Patch Changes

- Updated dependencies [3447d5b]
  - @shared/crypto@0.12.0
  - @shared/osn-auth-client@0.4.24

## 0.27.3

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @pulse/db@0.20.2
  - @shared/crypto@0.11.3
  - @shared/observability@0.14.3
  - @shared/osn-auth-client@0.4.23
  - @shared/redis@0.5.1

## 0.27.2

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
  - @shared/osn-auth-client@0.4.22

## 0.27.1

### Patch Changes

- 6474854: Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  A declaration with two or more leading doc blocks only has its last block attached — the earlier one silently documents nothing, and an editor hovering the declaration never shows it. Two shapes accounted for all 26 sites across these packages: a genuine module doc that had been placed after the file's `import` line rather than at line 1, which the rule's module-block exemption checks literally, and so read as stacked in front of whatever the doc block happened to precede — moved to line 1, restoring both blocks to their correct attachment; and two doc blocks that were both actually describing the same declaration, split apart for no good reason — merged into one, with content preserved and no duplication.

  No prose was rewritten and no behavior changed. Every fix was spot-checked by an independent adversarial pass against the real diff before being applied, confirming no content was lost and every surviving block attaches to the declaration it actually describes.

- Updated dependencies [6474854]
  - @shared/crypto@0.11.1
  - @shared/db-utils@0.7.1
  - @shared/observability@0.14.1
  - @shared/osn-auth-client@0.4.21
  - @pulse/db@0.20.1
  - @zap/db@0.6.1

## 0.27.0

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

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @pulse/db@0.20.0
  - @zap/db@0.6.0
  - @shared/crypto@0.11.0
  - @shared/db-utils@0.7.0
  - @shared/observability@0.14.0
  - @shared/redis@0.5.0
  - @shared/osn-auth-client@0.4.20

## 0.26.28

### Patch Changes

- Updated dependencies [8fca0c0]
  - @shared/observability@0.13.8
  - @shared/crypto@0.10.18
  - @shared/osn-auth-client@0.4.19

## 0.26.27

### Patch Changes

- 613c916: Stop six pulse queries binding one parameter per element against D1's cap.

  D1 allows 100 bound parameters per query. A `SELECT` binding an id list broke
  past 50-100 items; a multi-row `INSERT`, which binds one parameter per column
  per row, broke an order of magnitude sooner. Six sites were affected, and three
  were live: recurring series failed to materialise past three instances, the RSVP
  list broke for every viewer of a well-attended event, and a GDPR erasure could
  never complete for an account that had hosted more than a hundred events.

  `@shared/db-utils` gains `jsonEachIn` and `insertManyViaJsonEach`, which bind the
  whole array as one JSON parameter and unpack it inside SQLite with `json_each`.
  Both are verified against real Miniflare-backed D1 rather than bun:sqlite, which
  enforces no such cap and so passes against every one of these bugs.

- Updated dependencies [613c916]
  - @shared/db-utils@0.6.6
  - @pulse/db@0.19.6
  - @zap/db@0.5.14
  - @shared/crypto@0.10.17
  - @shared/osn-auth-client@0.4.18

## 0.26.26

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
  - @pulse/db@0.19.5
  - @shared/db-utils@0.6.5
  - @zap/db@0.5.13
  - @shared/redis@0.4.7
  - @shared/crypto@0.10.16
  - @shared/observability@0.13.7
  - @shared/openapi-tools@0.1.2
  - @shared/osn-auth-client@0.4.17
  - @shared/rate-limit@0.3.3

## 0.26.25

### Patch Changes

- 853367f: Take jose 6.2.10 (from 6.2.4). Releases 6.2.5 through 6.2.10 are all JOSE and JWT input-validation hardening: reject characters outside the Base64URL alphabet, reject invalid UTF-8 in JOSE headers and JWT claims sets, reject truncated ASN.1 key data, reject duplicate `crit` values, reject an unencoded payload in the JWS Compact Serialization, compare claim values correctly for falsy validation options, and enforce verification key metadata from a JWKS. jose sits under both the ARC service-to-service tokens and the five-minute osn-access JWTs, so this is parser hardening on the two token types where it matters most. No API change; the tightening only narrows what parses.
- Updated dependencies [853367f]
  - @shared/crypto@0.10.15
  - @shared/osn-auth-client@0.4.16

## 0.26.24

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

  - @shared/crypto@0.10.14
  - @shared/osn-auth-client@0.4.15

## 0.26.23

### Patch Changes

- d7c8e5c: Cover the `/account` routes' session-cookie credential, and stop the auth-gate cases building a database they never touch.

  `makeCallerResolver` accepts two credentials — a bearer access token and the `pulse_web_session` cookie — and every `/account` test used the bearer. Those are the DSAR-critical handlers (delete, restore, deletion-status) and the web app cannot present a bearer token, so if the routes stopped forwarding `headers["cookie"]`, or a handler read `headers.authorization` directly instead of going through `resolveCaller`, every web client would lose them with the suite still green. Three cases now exercise the cookie path, including a cookie that names no live session — without that negative, the positives would pass just as happily against a handler that authenticated nobody.

  The auth-gate block also built a fresh schema-applied in-memory database and a `ManagedRuntime` per case, for requests rejected inside `resolveCaller` before any handler runs. Those share one app now; the one case in the block that does reach a handler keeps its own.

- Updated dependencies [e9ba055]
  - @shared/redis@0.4.6
  - @shared/crypto@0.10.13
  - @shared/osn-auth-client@0.4.14

## 0.26.22

### Patch Changes

- Updated dependencies [5c51a23]
  - @shared/db-utils@0.6.4
  - @pulse/db@0.19.4
  - @zap/db@0.5.12
  - @shared/crypto@0.10.12
  - @shared/osn-auth-client@0.4.13

## 0.26.21

### Patch Changes

- Updated dependencies [965c2ee]
  - @shared/observability@0.13.6
  - @shared/crypto@0.10.11
  - @shared/osn-auth-client@0.4.12

## 0.26.20

### Patch Changes

- Updated dependencies [673ca2b]
  - @zap/db@0.5.11

## 0.26.19

### Patch Changes

- e382c40: Enforce the access-token `issuer` claim in every downstream verifier.

  `@shared/osn-auth-client` has always accepted an expected `iss`, but every consumer left it unset — deliberately, because a verifier that pins the issuer rejects every token minted before osn-api started stamping one, and the rollout had to be verifier-first. Access tokens live five minutes, so that window closed long ago: every live token carries `iss`, and leaving the check off means a token from any other OSN deployment verifies here as long as it is signed by a key that deployment's JWKS vouches for.

  `cire/api`, `pulse/api` and `zap/api` now pass the expected issuer on every `extractClaims` call. In pulse and zap the JWKS URL and the issuer travel as one `OsnTokenVerification` value rather than two loose strings, so a call site cannot supply one and silently forget the other — which is the failure mode that left this unenforced, since an unset expected issuer is not an error, it is simply no check.

  `OSN_ISSUER_URL` is now required in a deployed tier and must equal osn-api's own value byte for byte; a mismatch 401s every authenticated request, so the two flip in the same deploy. `zap/api` gains the var, which it did not read before. `@shared/crypto/testing`'s signer stamps the local issuer by default, so a suite that injects a test key mints tokens its routes accept; pass a different origin, or `null`, to exercise the rejection paths.

  Three things fell out of reviewing it. `extractClaims` now treats an expected issuer that is present but **empty** as a configuration failure rather than as "no issuer check" — an unset env var reaching the verifier was the one way this could look configured while checking nothing. The comparison normalises a trailing slash on both sides, since six hand-maintained `wrangler.toml` values feed it and `jose` compares byte for byte. And `zap/api` gains `OSN_ISSUER_URL`/`OSN_JWKS_URL` in the portless devloop, which it never had — every bearer-authenticated zap route was 401ing locally, and pinning the issuer is what made that visible.

- Updated dependencies [e382c40]
  - @shared/crypto@0.10.10
  - @shared/osn-auth-client@0.4.11

## 0.26.18

### Patch Changes

- Updated dependencies [5d8417f]
  - @zap/db@0.5.10

## 0.26.17

### Patch Changes

- Updated dependencies [518bc7d]
  - @shared/db-utils@0.6.3
  - @pulse/db@0.19.3
  - @zap/db@0.5.9
  - @shared/crypto@0.10.9
  - @shared/osn-auth-client@0.4.10

## 0.26.16

### Patch Changes

- Updated dependencies [c6d023b]
  - @shared/redis@0.4.5

## 0.26.15

### Patch Changes

- Updated dependencies [8fac137]
  - @shared/crypto@0.10.8
  - @shared/osn-auth-client@0.4.9

## 0.26.14

### Patch Changes

- Updated dependencies [ee304e6]
  - @shared/osn-auth-client@0.4.8

## 0.26.13

### Patch Changes

- Updated dependencies [15fe22c]
  - @shared/redis@0.4.4

## 0.26.12

### Patch Changes

- ee195a3: Add missing test coverage: the UNIQUE-constraint conflict branch in
  `completeEmailChange`, and route-level 401 coverage for an expired bearer
  access token on a protected Pulse and Zap route.

## 0.26.11

### Patch Changes

- b219759: Dependency review: drop unused `better-sqlite3`, align stale peer ranges, bump oxfmt

  - `@shared/db-utils` no longer declares `better-sqlite3` or `@types/better-sqlite3`.
    Neither was imported by `src/` or `tests/` — the package has no drizzle-kit and no
    `db:*` scripts, so nothing there ever loaded the native module. The three `*/db`
    workspaces that do run drizzle-kit against a local SQLite file — `osn/db`,
    `pulse/db`, `zap/db` — keep theirs.
  - `@shared/osn-auth-client` peer `elysia` `^1.4.28` → `^1.4.29`, matching the range
    every other workspace declares.
  - `@shared/rp-auth` peer `solid-js` `^1.9.13` → `^1.9.14`, likewise. Both peers already
    resolved to the same version; this only stops the ranges drifting further apart.
  - Root `oxfmt` `^0.59.0` → `^0.62.0`. 0.62.0 changes how a type-annotated arrow return
    is wrapped, which reformats one file in `@pulse/api`
    (`src/services/events.ts`) — whitespace only, no behaviour change.
  - `fast-uri` dropped from `minimumReleaseAgeExcludes` in `bunfig.toml`. It was added
    for the GHSA-v2hh-gcrm-f6hx fix in 3.1.4, which shipped inside the 3-day install
    gate. The override now pins `^3.1.5` and 3.1.5 shipped 2026-07-31, so the entry
    had stopped protecting anything and was exempting every future 3.x publish.

- Updated dependencies [b219759]
  - @shared/db-utils@0.6.2
  - @shared/osn-auth-client@0.4.7
  - @pulse/db@0.19.2
  - @zap/db@0.5.8
  - @shared/crypto@0.10.7

## 0.26.10

### Patch Changes

- Updated dependencies [7a75d6c]
  - @shared/crypto@0.10.6
  - @shared/osn-auth-client@0.4.6

## 0.26.9

### Patch Changes

- fe3ee5d: Run the devloop behind portless: named HTTPS hosts instead of ports, and one stack per worktree.

  Every app's `dev` script is now `portless`, which reads that package's own `"portless"` key and runs its real command (`dev:app`) behind the proxy. `@osn/api` answers on `https://id.musubi.localhost`, `@pulse/web` on `https://pulse.localhost`, and so on — twelve port numbers nobody has to remember, and no clash when two things want 4321. The names mirror production hostnames.

  The nesting under a shared parent is load-bearing rather than cosmetic. A WebAuthn RP ID has to be the origin's host or a registrable suffix of it, so passkeys created on `@osn/social` are only verifiable by `@osn/api` if both sit under one parent: `musubi.localhost` and `id.musubi.localhost`, RP ID `musubi.localhost`. Flat names would have put every local passkey out of reach of the API that checks it.

  In a linked worktree portless prepends the branch, so `bun run dev` in two worktrees gives two complete, independent stacks. That is also why no app can be told where its siblings live from a committed `.env` — the answer differs per worktree. The new `@shared/dev-urls` package derives it instead: its `dev-env` launcher fronts each `dev:app`, reads the app's own `PORTLESS_URL`, splits off the shared worktree prefix and TLD, and rebuilds every sibling's origin from them. It exports the same env vars the deployed tiers set (`OSN_ISSUER_URL`, `OSN_RP_ID`, `OSN_ORIGIN`, `PULSE_CORS_ORIGIN`, `PUBLIC_API_URL`, …), so no app source knows portless exists.

  Two posture changes worth naming. `OSN_RP_ID` was the bare `localhost`, which every app on the machine shares; it is now `musubi.localhost`, so a local passkey is scoped to the account family — existing `localhost` passkeys will not resolve and need re-enrolling. And `DEV_LOGIN_RETURN_ORIGINS`, which the Bun devloop left unset (closed: every `return_to` a 400), now carries the same four frontend origins `wrangler.toml` already set for `wrangler dev`. The route still only mounts when `DEV_LOGIN_SECRET` is set.

  `PORTLESS=0 bun run dev` still gives the old fixed-port devloop. The ports the frontends lost from their `dev` scripts moved into their configs behind `devPort()`, which prefers the `PORT` portless assigns and falls back to the old literal, so the bypass keeps working and the four Astro apps do not all land on 4321.

## 0.26.8

### Patch Changes

- 2943b46: Give the map surfaces a bounded, viewport-aware bbox contract.

  `listAllVenues` was `db.select().from(venues)` — an unbounded scan feeding `GET /venues`. Both `GET /venues` and `GET /events` now accept an optional `(minLat, maxLat, minLng, maxLng)` viewport plus `limit`, validated at the route (all four corners or none; inverted or out-of-range boxes reject 400). Venues gets a hard server ceiling (100), applied as the default too so the no-bbox path is bounded without returning fewer pins than it did yesterday, and a deterministic `ORDER BY id` so the bounded page is the same one on every call, so the scan is bounded whatever the client sends; `listEvents` keeps its existing ceiling unchanged.

  `GET /venues` now returns a new `VenuePin` model (`id, orgHandle, handle, name, kind, capacity, latitude, longitude`) instead of the full `Venue` shape, so the map list stays cheap. The existing `Venue` model and every other venue route are untouched.

  Antimeridian-crossing boxes (`minLng > maxLng`) are out of scope and rejected the same as any other inverted box. A bbox query drops NULL-lat/lng rows (`gte`/`lte` never match NULL); the no-bbox path still returns them for venues.

## 0.26.7

### Patch Changes

- Updated dependencies [2440ea9]
  - @shared/crypto@0.10.5
  - @shared/osn-auth-client@0.4.5

## 0.26.6

### Patch Changes

- Updated dependencies [60e9c51]
  - @shared/observability@0.13.5
  - @shared/crypto@0.10.4
  - @shared/osn-auth-client@0.4.4

## 0.26.5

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

- Updated dependencies [d4553ed]
- Updated dependencies [587f561]
- Updated dependencies [c87ea88]
- Updated dependencies [9f1b272]
- Updated dependencies [1ddf9bb]
  - @shared/db-utils@0.6.1
  - @shared/observability@0.13.4
  - @shared/osn-auth-client@0.4.3
  - @shared/redis@0.4.3
  - @shared/crypto@0.10.3
  - @shared/openapi-tools@0.1.1
  - @pulse/db@0.19.1
  - @zap/db@0.5.7

## 0.26.4

### Patch Changes

- d50c68e: Comments only: repoint every "tracked in wiki/TODO.md" reference at GitHub
  Issues. Findings keep their IDs and now name the private `englishstreetventures/osn-tracker`;
  planned work points at open issues in `englishstreetventures/osn`. No behaviour change.
- Updated dependencies [d50c68e]
  - @shared/crypto@0.10.2
  - @shared/observability@0.13.3
  - @shared/rate-limit@0.3.2
  - @shared/osn-auth-client@0.4.2

## 0.26.3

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

## 0.26.2

### Patch Changes

- Updated dependencies [2e8e8ba]
  - @shared/observability@0.13.2
  - @shared/crypto@0.10.1
  - @shared/osn-auth-client@0.4.1

## 0.26.1

### Patch Changes

- 87bd5f8: Generate an OpenAPI document for `@osn/api`, and share the post-processing with `@pulse/api`.

  `@osn/api` now mounts `@elysiajs/openapi` and gains an `openapi:generate` script that boots the real app, fetches its own `/openapi/json`, and writes `shared/openapi/osn.json` — the same pipeline Pulse already used, so the committed spec cannot drift from what the app serves. CI regenerates both documents and fails on a diff.

  The ~290 lines of document post-processing that lived in Pulse's generator script moved to a new `@shared/openapi-tools` package, now covered by tests. `shared/openapi/pulse.json` regenerates byte-identical.

  The ARC-gated internal routes (`/graph/internal/*`, `/organisations/internal/*`, `/internal/*`) are excluded from the OSN document: only other OSN services call them, and they authenticate with signed ES256 tokens rather than a user session.

- Updated dependencies [87bd5f8]
  - @shared/openapi-tools@0.1.0

## 0.26.0

### Minor Changes

- 5dd47f8: Sign a browser in to Pulse with an OSN account, over OIDC.

  Pulse web could not sign anyone in. A passkey ceremony only runs on an origin
  same-site with the WebAuthn RP ID, which is now `musubi.social`, so no Pulse
  origin can mint an OSN credential. Pulse becomes a plain OIDC relying party
  instead: the browser bounces to the issuer, comes back with a code, and leaves
  with a Pulse session of its own.

  - `pulse_web_sessions`: opaque tokens, SHA-256 hashed at rest, seven-day TTL,
    keyed on the `usr_*` profile id rather than the pairwise `sub`.
  - `GET /api/auth/oidc/start` and `/oidc/callback` for the two legs, plus
    `GET /api/auth/session` (200 `{ signedIn: false }` for a visitor, never a 401)
    and `POST /api/auth/signout` (idempotent; `?all=1` clears every browser).
  - Every authenticated route now accepts either credential. A bearer token is
    checked first and decides the request outright — present-but-invalid is a
    rejection, never a fall back to whoever the cookie names. The iOS app is
    untouched and never pays for the cookie lookup.
  - `GET /api/close-friends/candidates` returns the caller's OSN connections
    with handle, name and avatar. The picker used to read the graph straight
    from the issuer with a bearer token; a browser has no OSN token to do that
    with, so Pulse fans the two S2S bridge calls out server-side instead.
  - The session cookie is host-scoped, `HttpOnly`, `SameSite=Lax`, with no
    `Domain=`. Cookie credentials make Pulse writes CSRF-eligible for the first
    time, so an origin guard covers state-changing requests — it fires only when
    the session cookie is present, because the native app sends no `Origin`.

  Deploy note: the API must be served from a host same-site with the web origin
  (`api.<pulse-domain>`), or the browser will not send the session cookie back.

### Patch Changes

- 30b4e72: Sign Pulse web in through the OSN OIDC redirect flow, with the browser holding a Pulse session cookie instead of an access token.

  The WebAuthn RP ID is `musubi.social`, so a Pulse origin can no longer run a passkey ceremony. Pulse web now sends people to the OSN authorize endpoint and the Pulse API completes the code exchange, then sets its own host-scoped HttpOnly session cookie. The browser never sees an OSN token.

  - `useAuth()` comes from `@shared/rp-auth/solid` and returns `{ session, activeProfileId, authFetch, signIn, logout, refresh }`. `RpSession` carries identity fields only — no `accessToken`.
  - Every `pulse/web/src/lib` call drops its token argument; the cookie authorises the request. Resources that keyed on the token now key on the viewer's profile id.
  - Close friends: the browser can't read the OSN graph, so Pulse serves the candidate list. `listCloseFriendCandidates()` returns `null` when the graph is unreachable, which the page reports as a failure rather than an empty list.
  - Settings drops the handle-setup card. Name, handle and email belong to the musubi account and are edited there.
  - `AuthErrorToast` surfaces a failed or declined sign-in from the `?auth_error=` marker the callback leaves behind.
  - Removes `src/lib/authClients.ts` and the `@simplewebauthn/browser` dependency from the web app.
  - `createClient` in `@pulse/api` takes an optional Eden treaty config, so a browser caller can set `credentials: "include"`.

  Deploy note: the Pulse API must be same-site with the web origin (`api.<pulse-domain>`), or the `SameSite=Lax` session cookie is never sent.

- Updated dependencies [5dd47f8]
- Updated dependencies [1c19bae]
  - @pulse/db@0.19.0
  - @shared/osn-auth-client@0.4.0
  - @shared/crypto@0.10.0

## 0.25.3

### Patch Changes

- 8f67a05: Stop the calendar export inventing an end time, and fold its lines by octet.

  `buildIcs` gave every event with no `endTime` a `DTEND` two hours after the
  start, so a guest's calendar showed a finish time the host never set. RFC 5545
  §3.6.1 allows a `VEVENT` with `DTSTART` and no `DTEND`, which is what the row
  actually says.

  Folding also counted UTF-16 code units rather than octets, so a title with an
  emoji both overran the 75-octet limit and could be sliced through a surrogate
  pair, emitting invalid UTF-8. The export now carries `STATUS` and `CATEGORIES`
  as well, and its `UID` matches the iOS client's so the same event saved from
  web and from iOS is one calendar entry rather than two.

- 6016423: Fix a private-event leak in `GET /events/today`. The feed ran no visibility predicate and the route extracted no claims, so every private event starting today was readable by an unauthenticated caller. `listTodayEvents` now takes the viewer's profile id (required, not defaulted) and filters through `buildVisibilityFilter`, the same predicate `listEvents` and `discoverEvents` already use; the route reads an optional bearer token so an organiser or an RSVP'd guest still sees their own private events.

## 0.25.2

### Patch Changes

- cb37c4e: Name the shared response schemas (`Event`, `Rsvp`, `Series`, `Venue`) with Elysia's `.model()` and reference them with `t.Ref`, so the OpenAPI document hoists each into `components/schemas` once instead of inlining it at every route. The spec generator resolves the bare `$ref` names TypeBox emits for nested refs, and fails the build on a name that matches no component.

## 0.25.1

### Patch Changes

- eb32230: Emit nullable fields in the OpenAPI document as a JSON Schema type array rather than an `anyOf` with a `null` member.

  `anyOf: [X, { type: "null" }]` is correct for OpenAPI 3.1, but swift-openapi-generator has no representation for it: it warns `Schema "null" is not supported` and drops the property from the generated client entirely. That was 254 occurrences — around half of every event field, including `latitude` and `longitude`. `type: ["number", "null"]` is equivalent and generates `Swift.Double?` with no warning, so `generate-openapi.ts` now rewrites one into the other. Unions of string constants collapse to an `enum` at the same time, which is the only spelling a type array can carry.

  The served routes and their runtime validation are unchanged — this only affects how the committed document describes them.

## 0.25.0

### Minor Changes

- d80831a: Add OpenAPI 3.1.0 `response:` schemas to every public route (37 operations
  across events, series, closeFriends, venues, account, onboarding, settings),
  pin JSON-body routes to `parse: "application/json"` so the document no
  longer over-declares `multipart/form-data`/urlencoded support, and commit a
  deterministically-regenerated `shared/openapi/pulse.json` (via
  `bun run openapi:generate`) for the downstream Swift client generator. A new
  CI job regenerates the document and fails on drift.

## 0.24.18

### Patch Changes

- 25ee66c: Remove the Tauri desktop/mobile shell from Pulse. `@pulse/app` stays exactly where it is, keeps its package name, and stays a browser SPA — Pulse is going native in Swift instead, and no Tauri build ever shipped.

  Deleted `pulse/app/src-tauri/` outright (Rust crate, `gen/apple/` Xcode project, capabilities, build guard scripts) along with the `@tauri-apps/*` dependencies, the `tauri://localhost` CORS/origin-guard allowance in `@osn/api` and `@pulse/api`, and the `@tauri-apps/plugin-opener` usage in `MapPreview.tsx` / `AddToCalendarButton.tsx` (replaced with plain browser APIs). `@osn/client`'s `session-fetch.ts` keeps its `setSessionFetch`/`sessionFetch` seam — only the Tauri-specific doc comments referencing it were dropped.

  Dev ports (1420 for `@pulse/app`, 1422 for `@osn/social`) and `strictPort` are untouched; `@osn/social`'s dev server drops its `TAURI_DEV_HOST` host/HMR override and its `src-tauri` watch-ignore, which changes nothing about the shipped build. CI, docs, and wiki pages updated to match; historical changelog entries are left as-is.

## 0.24.17

### Patch Changes

- Updated dependencies [dea594b]
  - @shared/db-utils@0.6.0
  - @pulse/db@0.18.8
  - @zap/db@0.5.6
  - @shared/crypto@0.9.5
  - @shared/osn-auth-client@0.3.5

## 0.24.16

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
- Updated dependencies [4d5f815]
  - @shared/crypto@0.9.4
  - @pulse/db@0.18.7
  - @zap/db@0.5.5
  - @shared/osn-auth-client@0.3.4

## 0.24.15

### Patch Changes

- Updated dependencies [2a98413]
  - @shared/db-utils@0.5.0
  - @pulse/db@0.18.6
  - @zap/db@0.5.4
  - @shared/crypto@0.9.3
  - @shared/osn-auth-client@0.3.3

## 0.24.14

### Patch Changes

- 9c3a48a: Allow the Pulse iOS webview origin (`tauri://localhost`) through CORS and the
  Origin guard in local and dev environments. A literal `null` origin stays
  rejected.

## 0.24.13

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

## 0.24.12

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
  - @pulse/db@0.18.5
  - @shared/crypto@0.9.2
  - @shared/db-utils@0.4.1
  - @shared/observability@0.13.1
  - @shared/osn-auth-client@0.3.2
  - @shared/rate-limit@0.3.1
  - @shared/redis@0.4.2
  - @zap/db@0.5.3

## 0.24.11

### Patch Changes

- @shared/crypto@0.9.1
- @shared/osn-auth-client@0.3.1

## 0.24.10

### Patch Changes

- Updated dependencies [2b7a7f1]
  - @shared/osn-auth-client@0.3.0
  - @shared/crypto@0.9.0

## 0.24.9

### Patch Changes

- Updated dependencies [43a88ae]
  - @shared/db-utils@0.4.0
  - @pulse/db@0.18.4
  - @zap/db@0.5.2
  - @shared/crypto@0.8.11
  - @shared/osn-auth-client@0.2.11

## 0.24.8

### Patch Changes

- Updated dependencies [0953024]
  - @shared/observability@0.13.0
  - @shared/crypto@0.8.10
  - @shared/osn-auth-client@0.2.10

## 0.24.7

### Patch Changes

- Updated dependencies [307a2c1]
  - @shared/observability@0.12.3
  - @shared/crypto@0.8.9
  - @shared/osn-auth-client@0.2.9

## 0.24.6

### Patch Changes

- Updated dependencies [f57a201]
  - @shared/observability@0.12.2
  - @shared/redis@0.4.1
  - @shared/crypto@0.8.8
  - @shared/osn-auth-client@0.2.8

## 0.24.5

### Patch Changes

- Updated dependencies [f951187]
  - @shared/observability@0.12.1
  - @shared/crypto@0.8.7
  - @shared/osn-auth-client@0.2.7

## 0.24.4

### Patch Changes

- Updated dependencies [a10d4bb]
  - @zap/db@0.5.1

## 0.24.3

### Patch Changes

- 98320d5: Fix pulse zapBridge test: mirror the new zap `chats.class` + `messages.body` columns (and nullable ciphertext/nonce) into the test's hand-rolled DDL, so it matches the c2b-chats schema change (Vendors S4 PR A / #286). Test-only; unblocks CI Build & Test.

## 0.24.2

### Patch Changes

- Updated dependencies [bce0fe4]
  - @zap/db@0.5.0

## 0.24.1

### Patch Changes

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

- Updated dependencies [f569c7c]
- Updated dependencies [f569c7c]
  - @shared/crypto@0.8.6
  - @shared/osn-auth-client@0.2.6

## 0.24.0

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

- 6b14961: Wire the `notifyAppJoined` enrollment bridge and split `createSettingsRoutes`
  out of `routes/events.ts`.

  `completeOnboarding` now fires `notifyAppJoined(accountId)` on the
  first-completion branch as a best-effort `forkDaemon` (new
  `pulse.onboarding.enrollment_notify{result}` counter). This inserts the
  `app_enrollments` row that osn-api's full-account-delete fan-out reads to know
  it must reach Pulse — previously that row was never created for real users, so
  deleting an OSN account silently skipped the user's Pulse data. `joinApp` is
  idempotent, so a repeat or stray fire is harmless. (Residual gap: no join-side
  retry sweeper yet, unlike the leave side — a transient osn-api outage during
  onboarding leaves the row uncreated until the next completion.)

  `createSettingsRoutes` (`PATCH /me/settings`) moved verbatim to
  `routes/settings.ts`; it was already a distinct `/me`-prefixed factory. No
  behaviour change. The discovery/share/exposure extraction remains open (those
  routes share closures mid-chain with the events builder).

### Patch Changes

- Updated dependencies [6b14961]
  - @shared/observability@0.12.0
  - @shared/crypto@0.8.5
  - @shared/osn-auth-client@0.2.5

## 0.23.6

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
  - @shared/crypto@0.8.4
  - @shared/observability@0.11.2
  - @shared/osn-auth-client@0.2.4

## 0.23.5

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

## 0.23.4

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

- Updated dependencies [368e3e8]
  - @pulse/db@0.18.3

## 0.23.3

### Patch Changes

- Updated dependencies [f4b9c6b]
  - @pulse/db@0.18.2
  - @zap/db@0.4.2
  - @shared/crypto@0.8.3
  - @shared/osn-auth-client@0.2.3

## 0.23.2

### Patch Changes

- Updated dependencies [5d6a97c]
  - @shared/observability@0.11.1
  - @shared/crypto@0.8.2
  - @shared/osn-auth-client@0.2.2

## 0.23.1

### Patch Changes

- @shared/crypto@0.8.1
- @shared/osn-auth-client@0.2.1

## 0.23.0

### Minor Changes

- 5055e1a: Harden the Pulse API write + share surface (W4):

  - **Per-user write rate limiting** on every authenticated write endpoint —
    event create (20/5min), update (60/min), RSVP (30/min), bulk invite (10/min),
    comms blast (5/min), series create (10/hr) + patch (60/hr), and close-friend
    mutations (60/min). Keyed on `claims.profileId` (not IP) and fail-closed: a
    backend error is treated as rate-limited. Rejections record the new
    `pulse.write.rate_limited` counter.
  - **Redis composition root** (`src/redis.ts` + `src/lib/redis-rate-limiters.ts`)
    mirroring osn/api: Redis-backed limiters when `REDIS_URL` is set, in-memory
    fallback for local/test. Same env-driven selection + fail-closed-on-required
    behaviour. Covers the per-user write limiters plus the per-IP discover /
    share / exposure limiters.
  - **CORS allowlist** replaces the bare `cors()` wildcard. Origins come from
    `PULSE_CORS_ORIGIN`; non-local envs fail closed if it is unset, local dev
    falls back to the Tauri dev port (1420).
  - **Hardened per-IP limiting on the share-attribution surface**
    (`POST /events/:id/share` + `/exposure`) and `/events/discover`: the keying
    IP is now resolved via the spoofing-resistant `getClientIp(headers, options)`
    trust policy (`PULSE_TRUSTED_PROXY_COUNT`, or `trustCloudflare` behind CF).
    An unresolved IP fails closed (429) instead of sharing a single `unknown`
    bucket. (An HMAC-signed share token to bind the share/exposure ping to a
    real share event remains a deferred follow-up.)
  - **Attendee visibility flag**: a new `canViewAttendees` policy
    (`services/eventAccess.ts`) is surfaced as an additive, non-breaking boolean
    on the `GET /events/:id/rsvps` and `/rsvps/latest` responses (organiser-only
    today; the organiser-only payload cutover is deferred).

  Minor (not patch): the additive `canViewAttendees` response field is a new
  wire surface that Eden-treaty clients pick up.

### Patch Changes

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
- Updated dependencies [dbed689]
- Updated dependencies [5aa1594]
- Updated dependencies [aed9d98]
- Updated dependencies [130e6c5]
- Updated dependencies [5055e1a]
- Updated dependencies [5e4c560]
- Updated dependencies [5055e1a]
  - @shared/redis@0.4.0
  - @shared/observability@0.11.0
  - @shared/rate-limit@0.3.0
  - @shared/db-utils@0.3.1
  - @shared/osn-auth-client@0.2.0
  - @shared/crypto@0.8.0
  - @pulse/db@0.18.1
  - @zap/db@0.4.1

## 0.22.0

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
  - @zap/db@0.4.0
  - @pulse/db@0.18.0
  - @shared/crypto@0.7.1
  - @shared/osn-auth-client@0.1.3

## 0.21.1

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

- Updated dependencies [d04dc20]
- Updated dependencies [77f91a4]
- Updated dependencies [04e0bf2]
- Updated dependencies [940561f]
  - @shared/crypto@0.7.0
  - @shared/observability@0.10.1
  - @pulse/db@0.17.1
  - @zap/db@0.3.2
  - @shared/osn-auth-client@0.1.2
  - @shared/rate-limit@0.2.2

## 0.21.0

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
  - @pulse/db@0.17.0
  - @shared/observability@0.10.0
  - @shared/crypto@0.6.12
  - @shared/osn-auth-client@0.1.1

## 0.20.0

### Minor Changes

- 5d2e145: Add a Share button to event detail with source attribution. The picker
  covers Instagram, Facebook, TikTok, X, WhatsApp, copy link, and a system
  share-sheet fallback. Shared URLs carry a `?source=…` param so when the
  recipient lands on the event we can record both first-touch (sticky) and
  last-touch attribution on the RSVP row, plus per-platform share-invoked
  and exposure metrics. Organisers' own self-RSVPs and self-views skip
  attribution. Share and exposure endpoints are unauthenticated and
  rate-limited per IP.

### Patch Changes

- Updated dependencies [5d2e145]
  - @pulse/db@0.16.0

## 0.19.0

### Minor Changes

- 34a912f: Pulse calendar page: a vertical-timeline agenda (`/calendar`) listing the events you're hosting or have RSVP'd Going / Maybe to, grouped by day with a continuous timeline axis on the left. Maybe RSVPs surface an inline reminder to confirm (I'm going) or drop (Can't make it). Backed by a new auth-gated `GET /events/calendar` endpoint + `listMyCalendarEvents` service (instrumented with the `pulse.calendar.events.fetched` metric and a `pulse.calendar.list_mine` span). The Calendar tab in the Explore nav now routes here.

  Also renames the RSVP "interested" status to "maybe" end-to-end (DB enum value, API wire value, metrics, and UI) — no legacy alias, as nothing is deployed yet. The per-event `allowInterested` toggle column keeps its name.

### Patch Changes

- Updated dependencies [34a912f]
  - @pulse/db@0.15.0

## 0.18.0

### Minor Changes

- 1f61fc4: Add a venue detail page (initially scoped to clubs) plus a clickable
  venue layer on the Explore map. Venues are namespaced under OSN
  organisations so the same handle (and name) can recur across orgs.

  - DB: new `venues` and `event_lineup` tables and a nullable
    `events.venue_id` FK. `venues` rows carry `org_handle` + `handle`
    with a unique `(org_handle, handle)` index; `id` is opaque (`ven_*`)
    and not URL-addressable.
  - API: routes nest under `/venues/:orgHandle/:venueHandle` —
    `GET /venues` (index, feeds the map; tracked for bbox-aware
    replacement), `GET /venues/:orgHandle/:venueHandle`, `/events`, and
    `/events/:eventId/lineup`. Effect services with `pulse.venue.*`
    spans and bounded-cardinality metrics for the detail, events list,
    and lineup surfaces.
  - Frontend page at `/venues/:orgHandle/:venueHandle` with a vertical
    mono-time lineup timeline, a snap-scroll event carousel, a real-time
    open/closed badge (computed in the venue's timezone, handles slots
    crossing midnight), an "Open in Maps" button, and icon links to
    website + Instagram. Discovery routes linking _into_ the page are
    intentionally deferred — the Explore map is the first such surface.
  - Explore map: new venue pin layer wrapped in `<A>` to the venue page.
    When a visible event pin sits at the same venue, the diamond is
    hidden and the event-pin popover gains a "See venue →" CTA. Popover
    is now pointer-event aware with a hover-grace timer so the button is
    reachable. `Icon` component promoted from `explore/` to `components/`
    with `globe` + `instagram` glyphs added.

### Patch Changes

- Updated dependencies [1f61fc4]
  - @pulse/db@0.14.0

## 0.17.1

### Patch Changes

- 1a4e9d5: Harden the shared OSN access-token verifier: treat expired/invalid
  tokens as terminal (no JWKS refetch), negative-cache unknown kids,
  coalesce concurrent JWKS fetches, and add a fetch timeout — removing a
  per-request upstream-fetch amplifier on every consumer. Fold the
  audience check into the single jwtVerify pass. Pulse routes now enforce
  aud=osn-access (previously any OSN-issued token authenticated).
- 051daa8: Extract OSN access-token verification + JWKS cache into a new shared
  package, `@shared/osn-auth-client`, with per-framework middleware
  adapters (Hono + Elysia). Pulse switches to consuming the shared
  verifier; cire will follow in a later phase.
- Updated dependencies [9f6874b]
- Updated dependencies [1a4e9d5]
- Updated dependencies [051daa8]
  - @shared/observability@0.9.2
  - @shared/osn-auth-client@0.1.0
  - @shared/crypto@0.6.11

## 0.17.0

### Minor Changes

- dd742dd: Pulse first-run onboarding: six-step `/welcome` flow with themed coral illustrations (welcome rings, editorial map, interest constellation, location pin drop, notifications ember, finish date stamp). Captures interests, location/notifications permissions, and reminder opt-in. Account-keyed server-side via a new `pulse_account_onboarding` table + `pulse_profile_accounts` mapping cache + new `GET /graph/internal/profile-account` ARC endpoint on `osn/api` — preserves the multi-account privacy invariant (accountId never on the wire). Server-side first-run gate redirects new users to `/welcome` and is idempotent on the completion POST. See `wiki/systems/pulse-onboarding.md`.

### Patch Changes

- Updated dependencies [dd742dd]
  - @pulse/db@0.13.0

## 0.16.1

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
  - @pulse/db@0.12.3
  - @shared/observability@0.9.1
  - @shared/crypto@0.6.10

## 0.16.0

### Minor Changes

- dd52579: Event discovery — unified "What's on" feed.

  **Feature**

  - New `GET /events/discover` route: filters on category, time window, bbox + haversine radius, price range (with currency), and friends-only. Cursor pagination on `(startTime, id)` with infinite scroll on both web + mobile. Per-IP rate limit (60 req/min) — same posture as the OSN graph routes.
  - Friends filter is the union of events hosted by a connection and events RSVPed to by a connection. The RSVP branch LEFT-JOINs `pulse_users` and respects `attendance_visibility = "no_one"` (a user who hid their RSVPs never surfaces events via the friends signal; the viewer's own RSVP is excluded). Restricted to `going` / `interested` — `invited` (organiser-only marker) and `not_going` (explicit decline) are excluded.
  - Series-aware: discovery returns individual event occurrences only; the response includes a `series: Record<seriesId, { id, title }>` map so the Explore card can render a "Part of …" banner that links through to the event detail page.
  - Visibility predicate extracted into a shared `buildVisibilityFilter` helper (`services/eventVisibility.ts`). `listEvents` and `discoverEvents` both consume it — one source of truth keeps the S-H12..S-H16 regression class closed. As a side-effect, `listEvents` now also returns private events the viewer has an RSVP row on (was previously owner-only).

  **Schema**

  - New indexes: `(visibility, start_time)` (replaces single-column `events_visibility_idx`), `category`, and `(latitude, longitude)` to support discovery seeks + bbox prefilter. Plus `event_rsvps (profile_id, event_id)` so the visibility EXISTS lookup keys on the constant `viewerId` first (the existing `(event_id, profile_id)` index has the wrong leading column for that shape).

  **App**

  - Explore page is now the unified discovery view (`from = now` default), with a `DiscoveryFilters` drawer for time/radius/price/friends. Existing chip rail translates into query params (e.g. "Tonight" → `to = endOfDay`, "Free" → `priceMax = 0`).
  - Geolocation: explicit "Use my location" button in the drawer. Coords are resolved once on consent and stored in the filter signal — never on every refetch. Inline explainer makes the requirement clear; if the user enters a radius without consent the filter is silently dropped.

  **Observability**

  - `pulse.discovery.search` span + nested `pulse.discovery.friends_lookup`. New metrics in `pulse/api/src/metrics.ts` — `pulse.discovery.searched` (counter, bounded attrs), `pulse.discovery.search.duration` (histogram, seconds), `pulse.discovery.filters.applied` (counter per engaged dimension).

  **Follow-ups** tracked in TODO.md: Pulse interest profile onboarding (unblocks the "interests" dimension), per-user preferred currency on `pulse_users`, server-side free-text search, and the AI prompt filter after extended scrolling. Forward-compatibility note in `wiki/systems/event-access.md` calls out the assumption that the social graph stays symmetric — if asymmetric follows / blocks land, the friends predicate must additionally verify `viewerId ∈ RSVPer.connections`.

### Patch Changes

- Updated dependencies [dd52579]
  - @pulse/db@0.12.2

## 0.15.2

### Patch Changes

- f071cd9: Extract `@pulse/db/testing` helper so adding a column is a one-file change.

  - New `@pulse/db/testing` export: `createSchemaSql()` derives `CREATE TABLE` + `CREATE INDEX` statements directly from the live Drizzle schema (FK-respecting topological order), and `applySchema(sqlite)` applies them to an in-memory SQLite handle.
  - Replaces four hand-rolled DDL blocks in `pulse/db/tests/schema.test.ts`, `pulse/db/tests/seed.test.ts`, `pulse/api/tests/helpers/db.ts`, and `pulse/api/tests/services/zapBridge.test.ts` (pulse side) with `applySchema(sqlite)`.
  - Drift-guard regression test asserts every schema table appears in the emitted SQL and that all declared indexes exist in the materialised in-memory database.

  No runtime behaviour change — test infrastructure only.

- Updated dependencies [f071cd9]
  - @pulse/db@0.12.1

## 0.15.1

### Patch Changes

- 878e6c4: Fix `pulse-api` crashing at boot when `osn/api` is not yet reachable. `startKeyRotation()` now distinguishes network failures (explicit allowlist of Bun/Node codes: `ConnectionRefused`, `ECONNREFUSED`, `ECONNRESET`, `ENOTFOUND`, `ETIMEDOUT`, `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`, `UND_ERR_CONNECT_TIMEOUT`, `UND_ERR_SOCKET`) from configuration errors: in local dev it logs a warning and schedules a background retry with exponential backoff (5 s → 5 min, ±1 s symmetric jitter) instead of exiting, so `bun run dev:pulse` tolerates either service starting first. Non-local envs and HTTP 4xx/5xx responses still fail fast so misconfiguration is surfaced immediately.

## 0.15.0

### Minor Changes

- 3b763e9: Add optional `price` to Pulse events.

  - `events.price_amount` (integer, nullable, minor units) + `events.price_currency` (text, nullable, ISO 4217) columns.
  - API accepts `priceAmount` in major units (decimal, cap 99999.99) + `priceCurrency` from a curated allowlist (USD, EUR, GBP, CAD, AUD, JPY). Enforced "both set or both null" invariant at the service layer.
  - Create-event form gets a price + currency input; badge shows "Free" when unset or 0, otherwise `Intl.NumberFormat`-formatted value.

### Patch Changes

- Updated dependencies [3b763e9]
  - @pulse/db@0.12.0

## 0.14.0

### Minor Changes

- a326b65: Introduce recurring event series.

  - New `event_series` table + `series_id`/`instance_override` columns on `events`, with migration `0001_recurring_events.sql`.
  - New `/series` API surface: `POST /series`, `GET /series/:id`, `GET /series/:id/instances`, `PATCH /series/:id` (scope: `this_and_following` | `all_future`), `DELETE /series/:id`.
  - Reduced-grammar RRULE expander (`FREQ=WEEKLY|MONTHLY`, `INTERVAL`, `BYDAY`, `COUNT`, `UNTIL`) capped at `MAX_SERIES_INSTANCES = 260`.
  - Series-level edits propagate to non-override future instances; patching a single instance flips `instanceOverride=true` so subsequent bulk edits skip it.
  - `pulse.series.*` metrics (created / updated / cancelled / instances_materialized / rrule.rejected) with bounded string-literal attribute unions.
  - Seed fixtures now include a weekly yoga series (with an overridden + cancelled instance) and a monthly book club.
  - Frontend: "Part of a series" badge on event detail, repeat icon on event cards, new `/series/:id` page with Upcoming / Past tabs — all anchored on `pulse/DESIGN.md` tokens.

### Patch Changes

- Updated dependencies [a326b65]
  - @pulse/db@0.11.0

## 0.13.0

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

### Patch Changes

- Updated dependencies [9de67a2]
  - @pulse/db@0.10.0
  - @shared/observability@0.9.0
  - @shared/crypto@0.6.9

## 0.12.2

### Patch Changes

- Updated dependencies [ac7312b]
  - @shared/observability@0.8.1
  - @shared/crypto@0.6.8

## 0.12.1

### Patch Changes

- b57f0f6: Allow `pulse-api` to boot in local dev when `INTERNAL_SERVICE_SECRET` is unset. Registration is skipped with a warning log; S2S calls to `osn/api` will fail until the secret is configured. Non-local environments (`OSN_ENV != "local"`) still throw on startup as before.

## 0.12.0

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
  - @pulse/db@0.9.2
  - @shared/crypto@0.6.7
  - @zap/db@0.3.1
  - @shared/observability@0.8.0

## 0.11.10

### Patch Changes

- Updated dependencies [6387b98]
  - @shared/observability@0.7.0
  - @shared/crypto@0.6.6

## 0.11.9

### Patch Changes

- Updated dependencies [b1d5980]
  - @shared/observability@0.6.1
  - @shared/crypto@0.6.5

## 0.11.8

### Patch Changes

- Updated dependencies [c04163d]
  - @shared/observability@0.6.0
  - @shared/crypto@0.6.4

## 0.11.7

### Patch Changes

- Updated dependencies [811eda4]
  - @shared/observability@0.5.2
  - @shared/crypto@0.6.3

## 0.11.6

### Patch Changes

- Updated dependencies [58e3e12]
  - @shared/observability@0.5.1
  - @shared/crypto@0.6.2

## 0.11.5

### Patch Changes

- Updated dependencies [dc8c384]
  - @shared/observability@0.5.0
  - @shared/crypto@0.6.1

## 0.11.4

### Patch Changes

- Updated dependencies [9459f5e]
  - @shared/crypto@0.6.0
  - @shared/observability@0.4.0

## 0.11.3

### Patch Changes

- Updated dependencies [2d5cce9]
  - @shared/observability@0.3.3
  - @shared/crypto@0.5.3

## 0.11.2

### Patch Changes

- Updated dependencies [2a7eb82]
  - @shared/observability@0.3.2
  - @shared/crypto@0.5.2

## 0.11.1

### Patch Changes

- @shared/crypto@0.5.1

## 0.11.0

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

## 0.10.2

### Patch Changes

- Updated dependencies [1f14c6a]
  - @shared/crypto@0.4.1

## 0.10.1

### Patch Changes

- 177eeea: Merge `@osn/core` into `@osn/api` and move `@osn/crypto` to `@shared/crypto`.

  - `@osn/api` now owns all auth, graph, org, profile, and recommendations routes and services directly — no longer delegates to `@osn/core`
  - `@shared/crypto` is the new home for ARC token crypto (was `@osn/crypto`); available to all workspace packages
  - ARC audience claim updated from `"osn-core"` to `"osn-api"` for consistency with the merged service identity
  - `@pulse/api` updated to import from `@shared/crypto` and target `aud: "osn-api"` on outbound ARC tokens

- Updated dependencies [177eeea]
  - @shared/crypto@0.4.0

## 0.10.0

### Minor Changes

- fe55da8: Implement kid-based ARC key auto-rotation. Adds service_account_keys table (per-key rows, zero-downtime rotation). ArcTokenClaims now requires a kid field (JWT header). resolvePublicKey now takes (kid, issuer, scopes). pulse/api auto-rotates ephemeral keys via startKeyRotation(). Migrates pulse/api graph bridge from in-process imports to ARC-token authenticated HTTP calls against /graph/internal/\* endpoints.

### Patch Changes

- Updated dependencies [fe55da8]
  - @osn/crypto@0.3.0

## 0.9.10

### Patch Changes

- Updated dependencies [f594a46]
  - @osn/core@0.17.2

## 0.9.9

### Patch Changes

- Updated dependencies [1d9be5a]
  - @osn/core@0.17.1

## 0.9.8

### Patch Changes

- Updated dependencies [e2e010e]
  - @osn/core@0.17.0

## 0.9.7

### Patch Changes

- Updated dependencies [d691034]
  - @osn/core@0.16.4

## 0.9.6

### Patch Changes

- 09a2a60: Add four-tier environment model (local/dev/staging/production). Local env gets debug log level and OTP codes printed to terminal; all other environments default to info. Disable SO_REUSEPORT on all servers so stale processes cause EADDRINUSE errors instead of silently intercepting requests. Add email validation message to registration form. Remove Vite devtools plugin.
- Updated dependencies [09a2a60]
  - @shared/observability@0.3.0
  - @osn/core@0.16.3

## 0.9.5

### Patch Changes

- Updated dependencies [42589e2]
  - @shared/observability@0.2.10
  - @osn/core@0.16.2

## 0.9.4

### Patch Changes

- Updated dependencies [a723923]
  - @osn/core@0.16.1
  - @osn/db@0.7.2
  - @shared/observability@0.2.9

## 0.9.3

### Patch Changes

- Updated dependencies [8137051]
  - @osn/core@0.16.0
  - @shared/observability@0.2.8

## 0.9.2

### Patch Changes

- Updated dependencies [33e6513]
  - @osn/core@0.15.0
  - @shared/observability@0.2.7

## 0.9.1

### Patch Changes

- 5520d90: Rename all "user" data structure references to "profile" terminology — User→Profile, PublicUser→PublicProfile, LoginUser→LoginProfile, PulseUser→PulseProfile. Login wire format key renamed from `user` to `profile`. "User" now exclusively means the actual person, never a data structure.
- Updated dependencies [5520d90]
  - @osn/db@0.7.1
  - @osn/core@0.14.1
  - @pulse/db@0.9.1

## 0.9.0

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

### Patch Changes

- Updated dependencies [f5c1780]
  - @osn/db@0.7.0
  - @osn/core@0.14.0
  - @pulse/db@0.9.0
  - @zap/db@0.3.0
  - @shared/observability@0.2.6

## 0.8.2

### Patch Changes

- Updated dependencies [e2ef57b]
  - @osn/db@0.6.0
  - @osn/core@0.13.0
  - @shared/observability@0.2.5

## 0.8.1

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).
- Updated dependencies [8732b5a]
  - @osn/core@0.12.1
  - @osn/db@0.5.3
  - @pulse/db@0.8.1
  - @shared/observability@0.2.4
  - @zap/db@0.2.1

## 0.8.0

### Minor Changes

- 7349512: Add Zap messaging backend with chat and message services for event chat integration

  - Create `@zap/db` package with chats, chat_members, and messages schema (Drizzle + SQLite)
  - Create `@zap/api` package with Elysia server (port 3002), chat/message REST routes, Effect services, and observability metrics
  - Add `chatId` column to Pulse events schema for event-chat linking
  - Add `zapBridge` service in Pulse for provisioning event chats and managing membership

### Patch Changes

- Updated dependencies [7349512]
  - @zap/db@0.2.0
  - @pulse/db@0.8.0

## 0.7.6

### Patch Changes

- Updated dependencies [b48d68e]
  - @osn/core@0.12.0

## 0.7.5

### Patch Changes

- Updated dependencies [19c39ba]
  - @osn/core@0.11.0

## 0.7.4

### Patch Changes

- Updated dependencies [77ce7ad]
  - @osn/core@0.10.0

## 0.7.3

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

- Updated dependencies [e8b4f93]
  - @osn/core@0.9.0
  - @osn/db@0.5.2
  - @shared/observability@0.2.3

## 0.7.2

### Patch Changes

- f87d7d2: Auth security hardening: per-IP rate limiting on all auth endpoints (S-H1), redirect URI allowlist validation (S-H3), mandatory PKCE at /token (S-H4), legacy unauth'd passkey path removed (S-H5), login OTP attempt limit + unbiased generation + timing-safe comparison (S-M7/M24/M25), dev-log NODE_ENV gating (S-M22), console.\* replaced with Effect.logError. Oxlint no-new warning fixed in @pulse/api. AuthRateLimitedEndpoint type added to @shared/observability.
- Updated dependencies [f87d7d2]
  - @osn/core@0.8.0
  - @shared/observability@0.2.2

## 0.7.1

### Patch Changes

- Updated dependencies [1cc3aa5]
  - @osn/core@0.7.0
  - @shared/observability@0.2.1

## 0.7.0

### Minor Changes

- ebaf56a: Event attendance visibility is `connections | no_one`. Close-friendship
  is a one-way graph edge, so using it as an access gate would leak your
  attendance to anyone you'd marked as a close friend regardless of
  whether they reciprocated. Close-friends are a display signal only:
  friendly attendees are surfaced first in `listRsvps` (via the
  `isCloseFriend` row flag) and get the green ring affordance in
  `RsvpAvatar`.

  - `pulse_users.attendance_visibility` enum is `"connections" | "no_one"`.
  - `filterByAttendeePrivacy` gates on the two buckets above.
  - `listRsvps` fetches up to 200 rows, sorts close-friend rows to the top
    (stable sort preserves createdAt DESC within each bucket), then
    slices to the caller's requested limit — so even the 5-row inline
    strip reliably surfaces close friends when any exist.

### Patch Changes

- Updated dependencies [ebaf56a]
  - @pulse/db@0.7.0

## 0.6.0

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

### Patch Changes

- Updated dependencies [cab97ca]
- Updated dependencies [cab97ca]
  - @osn/core@0.6.0
  - @shared/observability@0.2.0

## 0.5.0

### Minor Changes

- e82d793: Add full event view: shareable `/events/:id` route with map preview, find-directions, RSVP section + modal (going / maybe / not going / invited), add-to-calendar (ICS), comms summary, and a Zap-bound chat placeholder.

  New event configuration: `visibility` (public/private — controls discovery), `guestListVisibility` (public/connections/private), `joinPolicy` (open/guest_list), `allowInterested` (toggles "Maybe"), and `commsChannels` (sms/email). Each option in the create flow has an info popover.

  New API surface on `@pulse/api`:

  - `GET /events/:id/rsvps` / `/rsvps/latest` / `/rsvps/counts` — server-side visibility filtering using OSN's social graph (connections + close friends), with per-attendee privacy honoured (`attendanceVisibility` in `pulse_users`). Public-guest-list events override per-row privacy.
  - `POST /events/:id/rsvps` (upsert own RSVP, enforces `joinPolicy` and `allowInterested`)
  - `POST /events/:id/invite` (organiser-only, bulk invite)
  - `GET /events/:id/ics` (RFC 5545 calendar export)
  - `GET /events/:id/comms` and `POST /events/:id/comms/blasts` (organiser-only blast log; SMS/email send is stubbed pending real providers)
  - `PATCH /me/settings` (Pulse-side `attendanceVisibility`: `connections` | `close_friends` | `no_one`)

  New `@pulse/db` tables: `pulse_users` (Pulse-side user settings, keyed by OSN user id) and `event_comms` (append-only blast log). `events` gains `visibility`, `guestListVisibility`, `joinPolicy`, `allowInterested`, `commsChannels`. `event_rsvps` gains `"invited"` status and `invitedByUserId`.

  `listEvents` now hides `visibility = "private"` events from non-owners — a behaviour change for the discovery feed.

  `@pulse/api` now imports `@osn/core` + `@osn/db` directly (the first cross-package consumer of OSN's social graph). The bridge is isolated in `services/graphBridge.ts` so the eventual ARC-token HTTP migration is local to that file.

  **Platform limit:** events can hold up to **1000 guests** (`MAX_EVENT_GUESTS` in `pulse/api/src/lib/limits.ts`). The cap also bounds the bulk-invite endpoint and the visibility-filter graph membership sets. Beyond 1000, events belong to a future verified-organisation tier with bespoke infrastructure — see `pulse/api/README.md`.

  **Post-review hardening (S-H12 through S-H16, S-M27/S-M28/S-M29, S-L20/S-L21, P-C1, P-W12/W13/W14):**

  - All direct event-fetch routes (`GET /events/:id`, `/ics`, `/comms`, `/rsvps[/counts/latest]`) now share a `loadVisibleEvent` gate so private events are only visible to the organiser or to invited / RSVP'd users (404 to anyone else). Closes the discovery / direct-fetch desync.
  - `GET /events/:id/rsvps?status=invited` is now organiser-only — invitee lists are not exposed to other viewers.
  - `serializeRsvp` hides `invitedByUserId` from non-organiser viewers.
  - Close-friends visibility is now directionally correct: the filter checks the **attendee's** close-friends list (not the viewer's), via a new `getCloseFriendsOf(viewer, attendees[])` bridge query.
  - N+1 attendance lookup in the visibility filter is now a single batched `getAttendanceVisibilityBatch` query.
  - `listEvents` private filter is pushed into the SQL `WHERE` clause so page sizes are stable and `events_visibility_idx` is used.
  - Event text fields have explicit `maxLength` caps (title 200, description 5000, location/venue 500, category 100) to bound storage abuse.
  - `EventDetailPage`, `SettingsPage`, and Leaflet itself are now lazy-loaded so the home feed doesn't ship the map bundle.
  - Removed the `console.log` in `sendBlast` that leaked partial blast bodies to stdout.

  **Avatars on the event detail page** show a centralised green ring (`CLOSE_FRIEND_RING_CLASS` in `pulse/app/src/lib/ui.ts`) when the attendee has marked the viewer as a close friend. The ring is rendered by a shared `RsvpAvatar` component used by both `RsvpSection` and `RsvpModal` — change the constant in one place and every close-friend affordance updates.

### Patch Changes

- Updated dependencies [e82d793]
  - @pulse/db@0.6.0

## 0.4.4

### Patch Changes

- 97f35e5: Restructure the monorepo by domain. Top-level directories are now `osn/`, `pulse/`, and `shared/`, with matching workspace prefixes (`@osn/*`, `@pulse/*`, `@shared/*`). Key renames:

  - `@osn/osn` (apps/osn) → `@osn/app` (osn/app)
  - `@osn/pulse` (apps/pulse) → `@pulse/app` (pulse/app)
  - `@osn/api` (packages/api) → `@pulse/api` (pulse/api) — this package has always been Pulse's events server, the `@osn/` prefix was misleading
  - `@utils/db` → `@shared/db-utils`
  - `@osn/typescript-config` → `@shared/typescript-config`

  `@osn/core` remains unchanged as the OSN identity library consumed by `@osn/app`. The prefix rule going forward: `@osn/*` = identity stack, `@pulse/*` = events stack, `@shared/*` = cross-cutting utilities.

- Updated dependencies [97f35e5]
  - @pulse/db@0.5.1

## 0.4.3

### Patch Changes

- d8e3559: Reject event creation when `startTime` is not strictly in the future. The events service now returns a `ValidationError` (HTTP 422) if the supplied `startTime` is at or before the current moment, preventing past-dated events from being created.

## 0.4.2

### Patch Changes

- Updated dependencies [45248b2]
  - @pulse/db@0.5.0

## 0.4.1

### Patch Changes

- 9caa8c7: Add user handle system

  Each OSN user now has a unique `@handle` (immutable, required at registration) alongside a mutable `displayName`. Key changes:

  - **`@osn/db`**: New `handle` column (`NOT NULL UNIQUE`) on the `users` table with migration `0002_add_user_handle.sql`
  - **`@osn/core`**: Registration is now an explicit step (`POST /register { email, handle, displayName? }`); OTP, magic link, and passkey login all accept an `identifier` that can be either an email or a handle; JWT access tokens now include `handle` and `displayName` claims; new `GET /handle/:handle` endpoint for availability checks; `verifyAccessToken` returns `handle` and `displayName`
  - **`@osn/api`**: `createdByName` on events now uses `displayName` → `@handle` → email local-part (in that priority order)
  - **`@osn/pulse`**: `getDisplayNameFromToken` updated to prefer `displayName` then `@handle`; new `getHandleFromToken` utility

## 0.4.0

### Minor Changes

- 05a9022: Add event ownership enforcement: `createdByUserId NOT NULL` on events, auth required for POST/PATCH/DELETE, ownership check (403) on mutating operations, `createdByName` derived server-side from JWT email claim, index on `created_by_user_id`, `updateEvent` eliminates extra DB round-trip.

### Patch Changes

- Updated dependencies [05a9022]
  - @pulse/db@0.4.0

## 0.3.0

### Minor Changes

- 89b104c: Add latitude/longitude columns to the events schema, store geocoordinates from Photon autocomplete in the create form, and display an "Open in Maps" link on each EventCard using coordinates when available or text-based search as a fallback.

### Patch Changes

- Updated dependencies [89b104c]
  - @pulse/db@0.3.0

## 0.2.3

### Patch Changes

- Updated dependencies [caafe67]
  - @pulse/db@0.2.1

## 0.2.2

### Patch Changes

- 75f801b: Implement OSN Core auth system.

  - `@osn/core`: new auth implementation — passkey (WebAuthn via @simplewebauthn/server), OTP, and magic-link sign-in flows; PKCE authorization endpoint; JWT-based token issuance and refresh; OIDC discovery; Elysia route factory; sign-in HTML page with three-tab UI; 25 service tests + route integration tests
  - `@osn/osn`: new Bun/Elysia auth server entrypoint at port 4000; imports `@osn/core` routes; dev JWT secret fallback
  - `@osn/db`: schema updated with `users` and `passkeys` tables; migration generated
  - `@osn/client`: `getSession()` now checks `expiresAt` and clears expired sessions; `handleCallback` exposed from `AuthProvider` context
  - `@osn/pulse`: `CallbackHandler` handles OAuth redirect on page load; fix events resource to load without waiting for auth; fix location autocomplete re-triggering search after selection
  - `@osn/api`: HTTP-level route tests for category filter and invalid startTime/endTime

## 0.2.1

### Patch Changes

- 7d3f9dd: Add events CRUD UI to Pulse: create-event form with validation, location autocomplete via Photon (Komoot), delete support, Eden typed API client replacing raw fetch, shadcn design tokens, and fix for newly created events not appearing in the list due to datetime truncation.

## 0.2.0

### Minor Changes

- 880e762: Split `packages/db` into `packages/osn-db` (`@osn/db`) and `packages/pulse-db` (`@pulse/db`). Each app now owns its database layer: OSN Core owns user/session/passkey schema, Pulse owns events schema. Replace Valibot with Effect Schema in the events service — `effect/Schema` is used for service-layer domain validation and transforms (e.g. ISO string → Date), while Elysia TypeBox remains at the HTTP boundary for route validation and Eden type inference.

### Patch Changes

- Updated dependencies [880e762]
- Updated dependencies [880e762]
  - @pulse/db@0.2.0

## 0.1.1

### Patch Changes

- 51abbcc: Add events CRUD UI to Pulse: create-event form with validation, location autocomplete via Photon (Komoot), delete support, Eden typed API client replacing raw fetch, shadcn design tokens, and fix for newly created events not appearing in the list due to datetime truncation.
- Updated dependencies [51abbcc]
  - @osn/db@0.1.1

## 0.1.0

### Minor Changes

- efcf464: Apply auto transition for event lifecycle
- 96c406d: Added testing framework

### Patch Changes

- Updated dependencies [96c406d]
  - @osn/db@0.1.0
