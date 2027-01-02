# @osn/ui

## 7.8.34

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11

## 7.8.33

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @osn/client@5.7.3
  - @shared/toast@0.4.5
  - @shared/ui@0.31.10

## 7.8.32

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9

## 7.8.31

### Patch Changes

- Updated dependencies [b27eb5c]
  - @shared/ui@0.31.8

## 7.8.30

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @osn/client@5.7.2
  - @shared/ui@0.31.7

## 7.8.29

### Patch Changes

- e6d806f: While Musubi signs someone in to one of our own apps, the page draws the moving orb above the app's name and says "Signing you in…", then "Taking you back…". Other companies' apps, and every other wait on the page, keep the words they had. `@shared/ui` and `@osn/auth-ui` change only what they say about where the orb goes.
- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7

## 7.8.28

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6

## 7.8.27

### Patch Changes

- Updated dependencies [c0655ac]
  - @shared/ui@0.31.5

## 7.8.26

### Patch Changes

- Updated dependencies [7de8190]
  - @osn/client@5.7.1

## 7.8.25

### Patch Changes

- Updated dependencies [a0d8ccf]
  - @osn/client@5.7.0

## 7.8.24

### Patch Changes

- Updated dependencies [4e8dda3]
  - @shared/toast@0.4.4

## 7.8.23

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @osn/client@5.6.0

## 7.8.22

### Patch Changes

- Updated dependencies [ddb81e3]
  - @shared/ui@0.31.4

## 7.8.21

### Patch Changes

- Updated dependencies [2c307d0]
  - @osn/client@5.5.0

## 7.8.20

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3

## 7.8.19

### Patch Changes

- Updated dependencies [7722c87]
  - @shared/ui@0.31.2

## 7.8.18

### Patch Changes

- 0f4c2f2: Make StepUpDialog's pairing-code sessionStorage assertion check parsed values rather than raw JSON substrings (which collided with matching digits in `expiresAt`), and give VendorApp's cold-import `beforeAll` hook a 30s timeout on busy CI runners.

## 7.8.17

### Patch Changes

- 44e82bf: The OSN client, the auth UI and Musubi read time through `@shared/temporal` instead of `Date`. Every label, stored value and expiry reads the same as before. The sign-up form, now a chunk of its own that signing in does not download, the security settings and the account deletion window load the Temporal polyfill, about 19 KB gzip; no other screen does. `@shared/temporal` gains `localTimeZone()`, which answers `UTC` where a browser cannot name its zone, and `@shared/temporal/iso`, which turns ISO text into epoch milliseconds and back without the polyfill.
- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0
  - @osn/client@5.4.3
  - @shared/ui@0.31.1

## 7.8.16

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @osn/client@5.4.2

## 7.8.15

### Patch Changes

- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @shared/ui@0.31.1

## 7.8.14

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0

## 7.8.13

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.

## 7.8.12

### Patch Changes

- 805e158: The identity API and its database package read time through `Temporal` from `@shared/temporal` instead of `Date`. In `@osn/api` every moment is a `Temporal.Instant` and every length a `Temporal.Duration`, built by `src/lib/clock.ts`; length constants drop their unit suffix (`ROTATION_GRACE`, `RECOVERY_COOLDOWN`). Columns, JSON bodies, JWT claims, cookies and coordination-store values keep the same bytes. A set `OSN_ACCESS_TOKEN_TTL` that is not a whole number of seconds above 0 stops osn-api's boot with an error naming it, as `OSN_REFRESH_TOKEN_TTL` already did; unset or blank still means 300 seconds. `@osn/auth-ui`'s link-lockout contract test reads the renamed constants.

## 7.8.11

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0

## 7.8.10

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/ui@0.29.2
  - @osn/client@5.4.1

## 7.8.9

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/toast@0.4.3
  - @shared/ui@0.29.1

## 7.8.8

### Patch Changes

- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0

## 7.8.7

### Patch Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @shared/toast@0.4.2

## 7.8.6

### Patch Changes

- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @shared/ui@0.27.0

## 7.8.5

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.
- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/toast@0.4.1

## 7.8.4

### Patch Changes

- 9c5eccf: Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.
- Updated dependencies [9c5eccf]
  - @osn/client@5.4.0

## 7.8.3

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @osn/client@5.3.1

## 7.8.2

### Patch Changes

- Updated dependencies [914df0d]
  - @osn/client@5.3.0

## 7.8.1

### Patch Changes

- 973346b: The step-up sheet and the recovery-codes leave question read their exit's length after the close has landed, and count each transition and animation as its delay plus its duration, so the fallback that hands the outcome over waits on the sheet's slide out, not on its entry's length. At rest the fallback now fires at 300ms; a drag's spring, or a longer exit the host sets, lengthens it, up to 2.1s.
- Updated dependencies [973346b]
  - @shared/ui@0.25.1

## 7.8.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same props and markup. `@shared/ui`'s `Dialog` and `Popover` are components rather than Kobalte's namespaces, and they, `DropdownMenu` and their panels keep their exit animations through the new `ui/exit-hold` module, which waits on the panels' own animations, not on one running inside them such as a countdown, and keeps a closed panel that still holds focus on the page until Kobalte gives focus back, so it never falls to `<body>`. `@osn/auth-ui`'s step-up sheet gives focus back to a button its host disabled while the sheet was open, once the host enables it again. `@shared/rp-auth`'s `session` is an accessor, not a resource: `undefined` until the probe answers, and it never suspends. `@cire/ui`'s sign-in press flushes its pending state before it starts the sign-in leg, so the button and its status line say "Connecting to musubi…" before the page leaves.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @osn/client@5.2.0
  - @shared/ui@0.25.0
  - @shared/toast@0.4.0

## 7.7.12

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/toast@0.3.20
  - @shared/ui@0.24.3

## 7.7.11

### Patch Changes

- df6ab6c: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [df6ab6c]
  - @osn/client@5.1.4

## 7.7.10

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @osn/client@5.1.3
  - @shared/toast@0.3.19
  - @shared/ui@0.24.2

## 7.7.9

### Patch Changes

- Updated dependencies [27c165c]
  - @osn/client@5.1.2

## 7.7.8

### Patch Changes

- 16d3b12: A profile create past the account's cap says so. `POST /profiles/create` answers an account at its cap with `400 { error: "profile_limit_reached" }`, for any well-formed, unreserved handle and valid display name; every other `400` from the route stays `invalid_request`. `@osn/client` adds the code to `OsnApiErrorCode` with the sentence "You've reached this account's limit of profiles.". `@osn/auth-ui`'s `CreateProfileForm` shows the sentence without marking the handle invalid. Musubi's `DESIGN.md` describes the sheet's refusal.
- Updated dependencies [16d3b12]
  - @osn/client@5.1.1

## 7.7.7

### Patch Changes

- Updated dependencies [1619320]
  - @osn/client@5.1.0

## 7.7.6

### Patch Changes

- Updated dependencies [a701bf3]
  - @osn/client@5.0.0

## 7.7.5

### Patch Changes

- Updated dependencies [52aafb0]
  - @shared/toast@0.3.18

## 7.7.4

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
  - @osn/client@4.11.1
  - @shared/toast@0.3.17
  - @shared/ui@0.24.1

## 7.7.3

### Patch Changes

- cb59a35: The Security tab of Settings dates each session by when its device signed in and when it was last used: "Signed in 3 days ago at 9:12 AM", "Last used yesterday at 10:47 PM". The time, in the reader's own clock and without seconds, follows the day words while they name one day; from a week back the day words stand alone ("2 weeks ago"). A session with no recorded use reads "Never used".

  `GET /sessions` returns `signedInAt` in place of `createdAt`: when the device signed in, kept across every renewal (`coalesce(authenticated_at, created_at)`), and lists only unexpired sessions. `@osn/client`'s `SessionSummary` carries the same field. A list without it draws the row's "Last used" line alone. The account export's `sessions` records gain the same `signedInAt`.

- Updated dependencies [cb59a35]
  - @osn/client@4.11.0

## 7.7.2

### Patch Changes

- Updated dependencies [943535d]
  - @shared/ui@0.24.0

## 7.7.1

### Patch Changes

- bbff448: Every copy action leads its words with one copy glyph. `@shared/ui` adds `CopyGlyph` (`@shared/ui/ui/copy-glyph`): lucide's `copy` at 14px and a 1.75 stroke, hidden from assistive technology, in the control's own ink or, with `tone="tertiary"`, the resting-icon ink. `@osn/auth-ui`'s two Copy buttons (recovery codes, setup key) lead with it in Musubi's resting-icon ink; pulse's share sheet leads Copy link with it, and its destinations fade their colours without their focus outline. Musubi's browser tests hold the glyph on both Copy buttons; the lab shows it under `shared/ui/display`.
- Updated dependencies [bbff448]
  - @shared/ui@0.23.0

## 7.7.0

### Minor Changes

- 61cb663: The authenticator app's setup key shows in groups of four, with Copy beside it: Copy, or a copy of a selection inside the key, puts the key on the clipboard without spaces, "Copied" lands beside the button, and a refused write says so. On a phone the panel's "Add an authenticator app" sits under its intro. Confirm refuses a device name that holds the key. The set-up row reads "Added {day}" and "Last used {when}" or "Never used", as the passkey rows do. `RecoveryCodesView` and `TotpView` share one copy helper.

## 7.6.2

### Patch Changes

- Updated dependencies [7bf6464]
- Updated dependencies [9abc079]
  - @shared/ui@0.22.0

## 7.6.1

### Patch Changes

- 5955efb: The Security tab of Musubi's Settings changes the account's email: `ChangeEmailForm` mounts last, after the sessions. A change reads the sessions and passkeys again, and the Account tab shows the new address, with "Change it in Security." under the field; Handle, Email and Profile ID are named by their labels, and the tab's sign-in note speaks of security, not only passkeys. In `@osn/auth-ui`, `ChangeEmailForm`'s "Send a link" is 40px tall below `md`, its address field takes no spellcheck or capitals, the finishing and done lines take focus as they appear, and the done line draws the address as the wait does, so a long one breaks inside a phone's column. The lab has a story for each state of the form, a long address among them.

## 7.6.0

### Minor Changes

- ea8ff23: Every step-up sheet says why it asks: `StepUpDialog`'s props now require a `reason` or a `warning` (`StepUpCause`), so a host that gives neither does not compile, and an empty `warning` leaves the `reason` as the line. In Musubi, removing a member from an organisation asks first in a confirmation sheet, "Remove {name} from {organisation}?", with a red Remove, and the organisation page's Edit, Delete and Remove each act on the organisation they opened on. The lab's step-up stories each give the sheet its line.

## 7.5.1

### Patch Changes

- 9ea027f: The design documents of `@osn/auth-ui` and Musubi now state the Turnstile theme, the sessions sheet and tag, the security banner's headlines and link, and `NoticeAction`.

## 7.5.0

### Minor Changes

- db00a32: - `@shared/ui`: `NoticeAction`, from `@shared/ui/ui/notice`, is the underlined button that ends a notice's line ("Try again", "Lost your passkey?"). It keeps the line's ink, is underlined at rest and set at 500, draws `Button`'s focus ring, and is `type="button"`.
  - `@osn/auth-ui`: `InlineAction` and its `./InlineAction` export are gone; `SignIn` and `LoadFailed` draw `NoticeAction`. `LoadFailed` is exported as `./LoadFailed` and takes `retrying`, which takes Try again away while a retry is out; a Try again pressed with focus on it leaves focus on the line meanwhile, and gets it back if the retry fails.
  - `@musubi/social`: the profile list's failed-load line is `@osn/auth-ui`'s `LoadFailed`, the Security views' line; what it says does not change. `PageErrorBoundary`, the account-deletion screens and `/confirm/:requestId` draw `NoticeAction`; nothing changes on screen.
  - `@tools/lab`: the `NoticeActions` story in `shared/ui/feedback`, and `NoticeAction` on the overview.

### Patch Changes

- Updated dependencies [db00a32]
  - @shared/ui@0.21.0

## 7.4.0

### Minor Changes

- bb0450c: The Security tab of Settings lists the account's sessions after Recovery codes. This device's row is tagged "This device" and has no Sign out; another device's Sign out acts at once on the handle its row was drawn with; "Sign out everywhere else" asks first in a confirm sheet instead of the browser's dialog. The list reads through Musubi's page cache, and a passkey added or removed on the tab reads it again.

  The security-event banner gives every kind of event osn-api records a headline of its own, in plain words, links to the host's security settings (`securityHref`), and keeps on show any event an acknowledgement left. `@osn/client` lists every security-event kind (`SECURITY_EVENT_KIND_VALUES`), held equal to `@shared/observability`'s by a contract test, and `logout()` resolves whether osn-api cleared the session.

  The account menu says "Sign out", and signing out says how it went in one toast. The recovery-codes notice email points at Settings, under Security.

### Patch Changes

- Updated dependencies [bb0450c]
  - @osn/client@4.10.0

## 7.3.1

### Patch Changes

- 9103e4a: Tests that polled a spy with `vi.waitFor` now await a promise the mock resolves when it is called, then check the call count once: `RecoveryCodesPrompt` (whose two quiet cases now settle the status answer before checking the prompt is absent), `OnboardingGate` and `RecoveryLoginForm`. No shipped code changes.

## 7.3.0

### Minor Changes

- 6854ddf: Passkeys in Settings: the last passkey's Remove is disabled and described by "You can't remove your last passkey." under the list; Rename opens a field focused on the name, selected, where Enter saves and Escape cancels; adding, renaming and removing a passkey each end in a success toast; dates show the day, and "Last used" is relative ("3 days ago", "Never used"); an account with none says so. A new passkey's default name comes from the device that added it ("Safari on iOS", "Security key", "Phone or tablet"), numbered when the account already holds it ("Chrome on Windows #2"). A passkey's transports are stored and read back only as a list of strings.

## 7.2.0

### Minor Changes

- 549793f: The sign-up and sign-in bot challenge follows the theme the host passes in `turnstileTheme` (`SignIn`, `Register`, `RecoveryLoginForm`), and draws again when it changes. Musubi passes the theme it shows: the person's choice, or the device's under System.

## 7.1.0

### Minor Changes

- 2d39e84: Recovery codes in Musubi's Settings ask before they are lost. While new codes are on their way or on screen and not ticked as saved, a link, a Settings tab, Back and Forward each ask "Leave without saving your codes?" first, in a sheet that says the old codes have already stopped working; Cancel, Escape and a press outside keep the codes and the address, and Leave goes on once the sheet has slid away. A move made while Generate's request is out waits for the codes, then asks. `RecoveryCodesView` takes `onUnsavedChange`, handing its host the question (`UnsavedCodes.askToLeave`, exported), which Musubi's `SettingsPage` asks from the router's `useBeforeLeave`; the view guards a reload or a closed tab itself, listening for `beforeunload` only while codes are unsaved, and listens for neither `hashchange` nor `popstate`. Codes sit one to a line, in one column below `md` and two from it, and are not offered for translation. Copy says "Copied" in a live region on a line held under it, so nothing moves, and a refused clipboard write says so in a line of its own that goes with the codes. A warning shows when three or fewer codes are left, and again when none are. The view draws its own "Recovery codes" heading and one intro, so Musubi draws neither; Generate and Done sit at their own width, Generate filled only when the count says the account has no codes and `secondary` otherwise; focus goes to the heading as new codes draw and after Done; "Generate a new set?" says the step-up confirms it's you, not your passkey, and reads its line on Cancel. Musubi's recovery-code prompt keeps quiet on every Settings tab and goes for the page once a set is saved there. The lab adds the running-low and used-up stories.

## 7.0.2

### Patch Changes

- Updated dependencies [df4fda0]
  - @osn/client@4.9.1

## 7.0.1

### Patch Changes

- a4ca4f7: `POST /login/recovery/end` ends a restricted session by its own access token: it deletes the restricted sessions of the family the token's `osn_sid` names, live or renewed since, and clears the session cookie and its marker only when the cookie names that family. It answers 204 whatever it finds, and has its own per-IP limit of 10 a minute. `@osn/client`'s `RecoveryClient` gains `endRecoverySession({ accessToken })`. `RecoveryLoginForm` sends it whenever it lets a held session go without a passkey: Leave, Start again, the timed-out screen, the form unmounting, and a recovery answer that lands after the form has gone. `@shared/observability` adds the `recovery_end` rate-limited endpoint, the `end_recovery` session action and `RecoverySessionEndResult`, counted as `osn.auth.recovery.session_end`. The lab's recovery stubs carry the new method.
- Updated dependencies [a4ca4f7]
  - @osn/client@4.9.0

## 7.0.0

### Major Changes

- 0e4f0ca: `CreateProfileForm` takes an optional `successAction(profile)`, the success toast's one action. Breaking: `ProfileOnboarding` is the "Add another profile" card alone. It takes a required `onCreate`, which "Create profile" calls to open the host's create-profile sheet, and takes no `checkHandle` and draws no sheet of its own; Musubi is its one host. A new `DismissButton` export draws the 14px SVG cross a prompt is put away with, 40px square below `md`; the card's dismiss is one. `SecurityEventsBanner`'s Acknowledge, `PasskeysView`'s "Signing in somewhere new?" disclosure and `RecoveryCodesView`'s buttons are 40px tall below `md`. A sign-up raises one toast, the welcome: it raises no "Email verified".

## 6.7.0

### Minor Changes

- d78c16f: Musubi's sign-in and recovery sign-in clear an error line as the person types and at every change of view, and put focus in each new view's first field, its action where it has none, or its heading. Back on the recovery chooser returns focus to the way that was left. The chooser makes "Email me a link" its action, with the authenticator and the recovery code above it. The recovery-code field takes the code face and asks phones not to capitalise it. A refused recovery code is emptied, and so are the authenticator's boxes after a refusal or a check that got no answer; a refusal that lands after an emailed link's poll has moved the form on draws nothing. While `RecoveryLoginForm` holds a recovery session, Cancel asks "Leave without a passkey?" first, and Leave lets the session go without posting `/logout`, which ends whatever session the browser's cookie names. However the form goes while it waits on an emailed link, the wait goes with it, in the tab's storage too; a reload still resumes it. `SignIn` and `RecoveryLoginForm` take `onHoldChange` (its `RecoveryHold` type is exported), which Musubi uses to refuse Escape, a press outside and a drag meanwhile, running the same Cancel on Escape and a press. `/authorize` hides "No account yet? Create one" meanwhile. Once a passkey is added, recovery and `Register` both read "Passkey added", "You're not signed in yet. Sign in with your new passkey to finish.", and sign-in opens with the identifier the recovery was granted for, focus on Continue. Whenever the passkey form comes back with the identifier filled in, Continue takes focus, or the verification challenge holds it until Continue can; a token that expires under Continue hands focus to the challenge and back, and the form's token goes when the form does. `SignIn`, `Register` and the recovery chooser say in plain words when a browser cannot use passkeys. `CheckEmailView` takes `linkLimit`, and recovery's wait states "We can send up to 3 links for this request." from the first moment; the lab's recovery stories show it. `DialogActions` and `ViewStep` take `cancelDescribedBy`.

## 6.6.2

### Patch Changes

- Updated dependencies [92a3716]
  - @osn/client@4.8.1

## 6.6.1

### Patch Changes

- Updated dependencies [b378067]
  - @shared/ui@0.20.2

## 6.6.0

### Minor Changes

- e393eb0: Musubi's sign-up keeps what was typed across a closed dialog or a reload, says under the handle what typing does to it, refuses a date of birth in the future or more than 120 years ago with a line saying so, and holds Send for a minute after a rate limit, counting down. The passkey step names the handle the account was made under, comes back after a reload or a closed tab while the account's session lasts, and ends on a screen with a heading, a line and one action when that session has gone: Sign in, or Sign in with your new passkey once the passkey is in. `Register` takes `onSignIn` and `SignIn` takes `onCreateAccount`, and Musubi's dialogs link to each other with them, the second opening once the first has closed. `CreateProfileForm`'s handle field shows the same hint and too-long line as `Register`'s, from `@osn/auth-ui/handle-copy`. `SignIn` removes the sign-up draft and the passkey-step marker once its session is published, on every host, and `forgetEnrolling(profileId)` removes the marker only when it names that account.

### Patch Changes

- Updated dependencies [e393eb0]
  - @osn/client@4.8.0

## 6.5.11

### Patch Changes

- cd4349b: `ProfileOnboarding`'s "Create a new profile" sheet no longer closes on Escape, a press outside or a drag down while its create request runs; once the request ends, they close it as before. `CreateProfileForm` takes an optional `onBusyChange(busy)`, called with `true` when the request starts and `false` once it ends. Musubi's `DESIGN.md` lists the sheet among those that give on the rubber band while their call runs.

## 6.5.10

### Patch Changes

- b8fc725: Musubi chooses profiles, draws avatars and offers organisation actions in one way each.

  - `/authorize` is one layout. Every screen that decides leads with the app's client card, the picker included. Its heading is an `AuthHeader` `h2`. One notice slot sits directly above the actions. The actions are one full-width column, with Cancel `secondary` and last. The account screen and the picker choose a profile with the new `ProfileChoice`: radios in bordered rows, the chosen one edged in ink. The picker leaves only on Continue. Allow is offered only while the profile it would post is on screen, and a choice made for one account never stands for another.
  - The account menu is the profile switcher. Each profile is a `menuitemradio` row, the active one checked. Choosing another switches to it, and every row is held while the switch runs. The "Switch profile" dialog is gone, and so is `ResponsiveDialogContent`'s `width` prop.
  - `ProfileAvatar` and `OrgAvatar` draw every avatar. A person's is a circle and an organisation's a square with 8px corners. Each shows the picture or the initials, never both, and one rule makes the initials. The account menu's 20px circle shows the first initial alone, since two at 12px overflow it.
  - `GET /organisations/:handle` answers the caller's own standing, `caller: { role, owner } | null`, and `@osn/client`'s `getOrg` types it. An organisation's page offers Edit to an admin and Delete to the owner. It offers Remove on a member's row to an admin, and on an admin's row too to the owner, never on the reader's own row. A reader whose standing is unknown is offered nothing. A read of the standing that fails, a defect included, is logged and answers `null`.
  - `@osn/auth-ui`: comments and `DESIGN.md` name the account menu as Musubi's switcher, and `AuthHeader`'s comment gives what `/authorize` loads for its dialog module, measured from `vite build`.

- Updated dependencies [b8fc725]
  - @osn/client@4.7.0

## 6.5.9

### Patch Changes

- Updated dependencies [9aab460]
  - @shared/ui@0.20.1

## 6.5.8

### Patch Changes

- ca94e62: A `Dialog` sheet below `md` can be dragged down by its title row, or by its body once scrolled to the top, to close it. It follows the finger, its scrim fading with it; let go past a quarter of its height or after a flick it closes through `onOpenChange(false)` on a no-bounce spring started at the finger's speed, and otherwise springs back. Under reduced motion it still follows the finger and fades once let go. `DialogContent` takes `dismissible`, which refuses the drag, Escape and a press outside while false; the step-up sheet, the profile switcher and the delete-organisation confirmation pass it while their call runs. The rubber band and the spring move to `@shared/ui/lib/spring`. The lab gains a `DialogSheetDrag` story.
- Updated dependencies [ca94e62]
  - @shared/ui@0.20.0

## 6.5.7

### Patch Changes

- c266b7f: Removing an app's data takes a passkey. `pulse_app_delete` and `zap_app_delete` at `/internal/step-up/verify`, and `cire_app_delete` at `POST /step-up/requests/:id/confirm`, now admit a passkey step-up alone (`appDeleteAllowedAmr`, fixed in `context.ts`), and a passkey added by an emailed link, an authenticator code or recovery only once it is 72 hours old. The confirm route answers a passkey inside that hold `403 { error: "passkey_held", hold_ends_at }`; `createAppStepUpClient().confirm` resolves it as `{ status: "held", holdEndsAt }`.

  `StepUpDialog` offers the passkey alone for the three purposes. Musubi's confirm page always tells a person with no such passkey to add one in Settings and start again from the app in 3 days, and names the day and time a held passkey's hold ends.

  Every passkey enrolled from a restricted recovery session is stamped `recovery`, and so is an account's first passkey enrolled within 72 hours of any recovery, so it waits out the same hold; a first passkey from sign-up stays `webauthn`.

  `osn.auth.step_up.verified` gains a bounded `purpose` attribute, and `osn.auth.recovery.cooldown` an `app_delete_refused` outcome.

  The lab's `osn/auth-ui/StepUpDialog/AppDataRemoval` story shows the sheet for removing an app's data, and the playground offers `cire_app_delete`.

- Updated dependencies [c266b7f]
  - @osn/client@4.6.0

## 6.5.6

### Patch Changes

- Updated dependencies [91b32ae]
  - @osn/client@4.5.0

## 6.5.5

### Patch Changes

- Updated dependencies [80aa052]
  - @osn/client@4.4.1

## 6.5.4

### Patch Changes

- 0edd50f: Tests only: 17 cases go that another `@osn/auth-ui` case was seen to fail for under a hand break of the source line each guarded. Twelve cases that could not fail for what they name, or waited on the real clock, are repaired, and StepUpDialog's Resend cases stop leaking a testing-library poll onto the fake clock. No component changes.

## 6.5.3

### Patch Changes

- Updated dependencies [c4bd23e]
  - @shared/ui@0.19.1

## 6.5.2

### Patch Changes

- 057f124: A long `Dialog` keeps its title in view. The panel, sheet or card, is capped at 85% of the window at every width and scrolls; `DialogHeader` sticks to its top with no line under it, and a 16px fade from `--ui-surface` comes in under it over the first 16px of scroll on a CSS scroll timeline, the same under reduced motion, since it moves nothing. A browser without scroll timelines keeps the hairline. The panel's scroll padding follows the header's height, so a field reached with Shift+Tab arrives with its label clear of the header and the fade; a header taller than a third of the panel stops sticking; and focus the trap wraps onto a control out of view scrolls the panel to show it. Pulse's guest list takes the shared cap in place of its own. `tokens.css` adds `scroll-edge-timeline` and `scroll-edge-fade`. Musubi, `@osn/auth-ui` and pulse record it in their `DESIGN.md`; the lab adds a `DialogScrollEdge` story.
- Updated dependencies [057f124]
  - @shared/ui@0.19.0

## 6.5.1

### Patch Changes

- Updated dependencies [9c94043]
  - @osn/client@4.4.0

## 6.5.0

### Minor Changes

- 6612006: The operator record has two mailboxes, `privacyEmail` and `supportEmail`, in place of `contactEmail`, names New South Wales as the governing law, and drops `merchantOfRecord` and `accountDataRetention`. `IDENTITY_FIELD_NAMES` lists the fields every page's draft banner covers. Musubi's and Pulse's terms add a minimum age of 13 (or the higher age a country sets), an AUD 100 liability cap and New South Wales courts, and point at the account terms without saying when a reader accepted them. Musubi's privacy notice says what the sign-up date-of-birth check and the email-verification lookup send, and who sends it. Pulse's pages call the reader's account a Musubi account. The Musubi site's notice says the site serves its own fonts, and its terms say the source code is ours. `Register` takes a required `legal` prop (`termsHref`, `privacyHref`), and its details step says "By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice.", each linked to the host's page in a tab of its own; Musubi passes `/terms` and `/privacy`.

## 6.4.1

### Patch Changes

- 5742a4e: An app whose own pages cannot run a step-up asks for one through Musubi: an app step-up request. osn-api adds the purpose `cire_app_delete` (spent by `cire-api` alone), `POST /internal/step-up/requests` to begin a request bound to the hash of a secret the app's cookie holds in the asking browser, `GET /step-up/requests/:id` and `POST /step-up/requests/:id/confirm` for Musubi's confirm page, and a request form of `/internal/step-up/verify` that spends nothing and answers the account and every profile of it. The return address is pinned to `CIRE_ORGANISER_ORIGIN`, which the musubi stack sets. `@osn/client` adds `createAppStepUpClient`; `@osn/auth-ui`'s step-up sheet offers its three factors for the new purpose. Musubi adds `/confirm/:requestId`, and follows an app's `http:` link to this machine, which osn-api forwards from a local run only. New counter `osn.auth.app_step_up.requests`; two step-up limiters join the rate-limit endpoint list. The musubi stack registers cire-api's dev key with `step-up:verify`.
- Updated dependencies [5742a4e]
  - @osn/client@4.3.0

## 6.4.0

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

- db8c428: `Checkbox`, `RadioGroup` and `Switch` draw on one rule: the control sits on its words' first line whatever their length, 8px from them, at prose leading; a chosen radio's 8px dot sits in the centre of its 16px circle; options are 8px apart in a column and 16px in a row; keyboard focus is the house outline, 2px off. `align` is gone (every control sits on the first line). `RadioGroup` and `Checkbox` take `touch`: below `md` each row is a 44px target and the space between options stays even, with nothing around it moving. `RadioGroupItem` takes a `description`. Musubi's deletion flow and the recovery-codes box use `touch` in place of their own row classes; Pulse's attendance setting puts each option's line under its words, and Pulse maps `--ui-choice-edge` to its `--subtle`, so an unchosen radio's edge clears 3:1 (it was 1.10–1.31:1 on `--input`, an edge nobody could see on a dark card); Pulse's and Musubi's contract tests hold the choice edge at 3:1 on every ground in both themes.
- Updated dependencies [db8c428]
- Updated dependencies [db8c428]
  - @shared/ui@0.18.0
  - @osn/client@4.2.0

## 6.3.0

### Minor Changes

- d0e0687: Settings' Security tab reads through Musubi's page cache. Coming back to the tab draws the passkeys, the authenticator app and the recovery-code count it last had at once, and reads them again behind them; the cache goes with the session that read it, as every page's does. After a write on the tab no row it may have changed is shown again: a rename or a removal shows its outcome at once, a refused write keeps the rows, and anything else draws the panel's placeholder until the read lands — the old set's recovery count included. Remove, Save, "Add an authenticator app" and Generate, pressed while a read is out, are busy ("Checking…") until it lands and act only on what it answers. `PasskeysView`, `TotpView` and `RecoveryCodesView` take an optional `read` (`SettingsRead`, exported from `@osn/auth-ui/settings-read` with `ownRead` and `writeEnd`); without one they read for themselves.

## 6.2.4

### Patch Changes

- Updated dependencies [f040da3]
  - @shared/toast@0.3.16
  - @shared/ui@0.17.1

## 6.2.3

### Patch Changes

- 3ba8aa7: Chrome fills the email verification token on dev Musubi: the dev trial token names `musubi.esv.tools` itself, and the sign-up form sets the hidden field's nonce after the field is in the page.

## 6.2.2

### Patch Changes

- Updated dependencies [5347e06]
  - @osn/client@4.1.2

## 6.2.1

### Patch Changes

- Updated dependencies [7b90b0c]
  - @shared/ui@0.17.1

## 6.2.0

### Minor Changes

- 721b0f7: `CheckEmailView`'s Resend shows how far its wait has gone: while it reads "Resend in {n}s", a fill behind the label, the ghost button's own hover fill led by a 2px edge in the faintest ink, at the disabled button's opacity, empties at an even pace over the whole wait and is gone as the label reads "Resend link". It is a CSS transition timed from the wait's own deadline, so a fill drawn after a send starts part-empty and still empties as Resend unlocks, and every wait after an accepted Resend runs the whole length again. It reads only `resendWaitSeconds`, the same for every address. It says nothing to a screen reader, holds no room in the button, and is not drawn under reduced motion, in a contrast theme or in a browser without `@starting-style`, where the label's seconds carry the wait alone. Musubi's `DESIGN.md` lists it among the app's motions, and its `CheckEmailView` layout browser test holds the fill's place, timing, colours in both themes, and absence under reduced motion and forced colours.

## 6.1.5

### Patch Changes

- Updated dependencies [4deee2c]
  - @osn/client@4.1.1

## 6.1.4

### Patch Changes

- da04fab: A `Dialog` sheet slides. Below `md`, `DialogContent presentation="sheet"` rises from its own height below the bottom edge over `--ui-dur-slow` and falls back over `--ui-dur-base`, both on the new `--ui-ease-sheet` token (`cubic-bezier(0.32, 0.72, 0, 1)`), at full opacity and unscaled, with its scrim fading on the same pace; closed part-way up or reopened part-way down it turns round from where it is. It moves by CSS transitions through two new utilities, `animate-sheet-in` and `animate-sheet-out`, beside two keyframes that move nothing and tell Kobalte how long to keep a closing sheet mounted. Under reduced motion it does not slide: it fades in and out with its scrim, in place, on the same pace and curve, with no transform on any frame; a new `sheet-hidden` utility holds where a sheet starts and ends, its own height below the edge or, under reduced motion, in place and transparent. At `md` and up, and with `presentation="centred"`, nothing changes. `DialogOverlay` takes the same optional `presentation`. Every sheet changes with it: Musubi's dialogs below `md`, `@osn/auth-ui`'s step-up, "Generate a new set?" and "Create a new profile", and pulse's share sheet. Musubi's, pulse's and `@osn/auth-ui`'s design documents say so; the lab adds a `DialogSheetSlide` story and lists the new curve.
- Updated dependencies [da04fab]
  - @shared/ui@0.17.0

## 6.1.3

### Patch Changes

- Updated dependencies [582649a]
  - @osn/client@4.1.0

## 6.1.2

### Patch Changes

- Updated dependencies [9172b9c]
  - @osn/client@4.0.1

## 6.1.1

### Patch Changes

- 3437d4a: `StepUpDialog` offers a passkey, the emailed link and an authenticator code for the new `account_restore` purpose, the factors `POST /account/restore` accepts.
- Updated dependencies [3437d4a]
  - @osn/client@4.0.0

## 6.1.0

### Minor Changes

- 0d8f467: Starting a Musubi sign-up again for the same address from a new tab of the same browser, or after closing the waiting tab, mails the link at once. `@osn/api`'s `POST /register/begin` answers a `retireSecret` beside the claim secret, for a free, taken or held address alike, stored only as a SHA-256 hash. It can only end its request: no status poll, Resend, candidates read or confirm accepts it. Begin's `previous` is `{ requestId, retireSecret }`, never the claim secret, and it retires the earlier request only when that request is for the address this begin is for; a wrong secret, the claim secret, an unknown request or another address retires nothing, at the same one store read and with the same answer. `@osn/client`'s `BegunRegistration` carries `retireSecret`, `PreviousRegistration` is `{ requestId, retireSecret }`, and the status poll and Resend take a `RegistrationClaim`. `@osn/auth-ui`'s `Register` keeps the claim secret in the tab's `sessionStorage` as before, and shares the live request's id, retire secret and expiry with the browser's other tabs in `localStorage` (`osn.signup.live`), nothing about the address; a tab that begins sends it as `previous`. The tab's own left request (`osn.signup.previous`, in its `sessionStorage`) carries the retire secret and the address it was for, and is sent first for that address. The entry goes when its request ends or expires, and no tab removes another tab's entry; a begin refused with a 4xx other than 429 is not sent with the same `previous` again. Only sign-up's requests carry a retire secret. `@shared/observability` redacts `retireSecret` in logs.

### Patch Changes

- Updated dependencies [0d8f467]
  - @osn/client@3.5.0

## 6.0.2

### Patch Changes

- fe8f780: `describeAuthError(err, "code")` gives its own sentence for a call that got no answer (status `0`): "We couldn't connect. Check your connection, then try again with a new code." The server may have taken the code before the answer was lost, and it refuses the same code again as a replay that counts toward the lockout. `StepUpDialog` empties its code boxes on such a failure, the step-up deadline included, so a second Confirm sends nothing until a new code is typed.
- Updated dependencies [fe8f780]
- Updated dependencies [fe8f780]
  - @osn/client@3.4.2

## 6.0.1

### Patch Changes

- ed7813d: `Button` presses: while a pointer or a held Space presses it, it scales to 0.97 over `--ui-dur-fast` on `--ui-ease-out` and eases back when let go, in every app that draws it (Musubi, `@osn/auth-ui`'s views, pulse). It sets `scale`, so a call site's `transform` stays. No press while disabled, busy or `aria-disabled`, at `size="inline"`, or under `prefers-reduced-motion: reduce`. The colour fade keeps Tailwind's 150ms and curve. Musubi's and `@osn/auth-ui`'s `DESIGN.md` name the press beside the orb, and the lab's `shared/ui/Button` gains a `Press` story.
- Updated dependencies [ed7813d]
  - @shared/ui@0.16.0

## 6.0.0

### Major Changes

- 123bb37: Every dialog `@osn/auth-ui` and Musubi draw has one shape: the title alone in the header, centred; the body; then a footer with Cancel (`secondary`) first, beside the step's one action, both `sm` and 40px tall below `md`. The step-up sheet says one line under its title naming the cause ("To generate recovery codes, confirm it's you."), and drops "Re-authenticate…" and "This action needs a fresh authentication. Choose a method below."

  Breaking, in `@osn/auth-ui`: `AuthHeader` with `host="dialog"` takes no `onCancel`, `cancelLabel` or `cancelDisabled` (a page header still does). `SignIn` with `host="dialog"` requires `onCancel` and takes no `cancelLabel`; `Register` with `host="dialog"` takes no `cancelLabel`. `RecoveryLoginForm` takes a required `host`, and `onDismiss` (the dialog's Cancel) with `host="dialog"`. `StepUpDialog`'s `reason` is the whole line it prints ("To change your email, confirm it's you."); with a `warning`, the warning is the one line. `CreateProfileForm` draws its own padded body and a dialog footer (Cancel, then Create profile): mount it straight inside a `DialogContent`, with no padding of your own.

  New: `DialogActions` (`@osn/auth-ui/DialogActions` and the barrel), every dialog's footer — Cancel first, then the step's one action, both `sm`, wrapping rather than scrolling sideways — for a host's own dialogs.

  - `SignIn`, `Register` and `RecoveryLoginForm` lay out each step through an internal `ViewStep`: in a dialog, the body with its ways back as centred links at its foot ("Lost your passkey?" under the field, recovery's "Back"), then the footer (none on a done line); on a page, the action spans the column with its links under it, so `/authorize`'s sign-in and create-account views look as they did. Recovery's "Back" buttons are links, and its chooser lists "Use a recovery code" after the factors that end in a passkey.
  - The step-up sheet opens with focus on "Use passkey", now the footer's action; the other factors sit above it. "Generate a new set?" and "Create a new profile" take the same header and footer.
  - Every view that opens the step-up sheet passes its line: adding a passkey, renaming one (by its current name), adding an authenticator app, generating recovery codes, acknowledging alerts and changing the email.

  - The recovery form's Cancel on the emailed link's wait ends the wait in this tab, as Back does, and a recovery that answers after the form has gone starts no session refresh.

  Musubi: the profile switcher, the remove-friend dialog and the create and edit organisation dialogs take `AuthHeader` and `DialogActions`, so their titles are centred and their footers match the auth views'; the switcher gains a footer Cancel after its rows, held with Escape and a press outside while a switch runs. The sign-in and create-account dialogs open with focus on the dialog itself, so no phone keyboard rises over the sheet. The lab's `AuthHeader`, `SignIn` and step-up stories show the new layout.

## 5.0.1

### Patch Changes

- 12bb72c: `@osn/auth-ui`: three states where a person signing up could get stuck now have a way forward. `CheckEmailView` takes `productName` and, for sign-up and recovery, says above Resend once its first wait ends to look in the junk or spam folder for an email about the product; `Register` passes its `productName`, and `RecoveryLoginForm` takes one, which `SignIn` passes. `ConfirmLinkPage` states each flow's wrong-number lockout as fixed copy under its instruction and on every expired page, from `LINK_LOCKOUT` (`src/link-lockout.ts`), which a new `repo` test project (`test:repo`) holds to osn-api's constants; `showLockoutRule={false}` leaves it out where the host cannot tell the flow. `TurnstileWidget` names the causes of a challenge that cannot load and offers Try again, which loads the script afresh where it failed and renders the challenge again; a load unfinished 15 seconds after it started counts as failed; a host may add an `alternative` sentence (`SignIn` and `RecoveryLoginForm` name the recovery code); the package exports a `./TurnstileWidget` subpath. `@musubi/social`'s `/verify/:requestId` placeholder holds the taller ready card (590px below `md`, 560px from it), and a link whose id names no flow states no lockout rule. `@tools/lab` adds the TurnstileWidget stories and shows the new copy in the CheckEmailView and ConfirmLinkPage stories.

## 5.0.0

### Major Changes

- cae963a: Every `@osn/auth-ui` view now paints with the `ui-*` contract alone, so it renders the same in any app that maps the contract: colours, type steps, weights up to 500 and radii, held by a new `token-contract.test.ts`. Breaking: `ProfileSwitcher` and its export are gone (no app used it; Musubi has its own switcher), `SignIn` and `Register` take a required `host` (`"dialog"` or `"page"`) and an optional `cancelLabel`. With `passkeyOnly`, a step-up sheet that carries a `warning` now waits for a factor press instead of starting the passkey prompt.

  - `SignIn` and `Register` head themselves with `AuthHeader`, so a dialog is named by the view's title ("Sign in to Musubi", "Create your Musubi account"); on a page they draw no frame and no side padding.
  - Settings rows are nested `Card`s (8px corners, 16px inside), drawn by one internal `SettingsRow` in all three panels, with the dates on two lines and the actions under the words below `md`, 40px tall; each action is named by its item ("Remove Work laptop", "Sign out Safari on iOS"). Each panel's own action ("Add a passkey", "Add an authenticator app", "Sign out everywhere else") is 40px tall below `md` too. Each list's placeholder is as tall as the row that replaces it at every width.
  - Removing a passkey or the authenticator app asks in the step-up sheet, titled "Remove {name}?" with its warning, instead of the browser's `confirm()`.
  - "Generate a new set?" and "Create a new profile" open as bottom sheets on phones, dismissed by a `secondary` Cancel. The codes sit in a muted well, and "I've saved these codes" is the drawn checkbox in a 44px row.
  - A failed recovery-code status read shows the failed-load line with Try again, and still asks before a rotation; an account with no codes gets a warn notice instead of red text. Blockers (no WebAuthn) are info notices.
  - One set of words for each action: "Add a passkey", "Remove", "Sign out" for one session, "Email me a link" in the step-up sheet, "Use your authenticator app", "Email or @handle", "Waiting for your passkey…". The glossary is `osn/auth-ui/DESIGN.md` §10.

  Musubi: the sign-in and create-account dialogs are named by their views. `/authorize` drops the frame around the sign-in panel, sets the app's name at the display step over the panel's 14px heading, and calls the create-account view's Cancel "Sign in instead"; its loading placeholder takes the new shape. `ResponsiveSkeleton` takes a width and a placement class, and both that placeholder and Settings' Security fallback draw with it; the fallback's head is 40px tall below `md`, as the panel's is. Settings → Security's "Recovery codes" heading is at the title step. The lab gets stories for `SignIn` and `Register` in both hosts and for each Settings panel.

### Minor Changes

- cb7cf9a: `AuthHeader`, a new export (`@osn/auth-ui/AuthHeader` and the barrel): the title row of a sign-in or create-account view. With `host="dialog"` its title is the dialog's `DialogTitle` in a `DialogHeader`, so the dialog takes its name from it. With `host="page"` it is a plain `h2` in the same type with no padding or rule, for `/authorize`, where the page's own heading leads. An optional Cancel sits at the row's end, `secondary` in a dialog and `ghost` on a page, 40px tall below `md`; `cancelLabel` changes its words (a blank one reads "Cancel") and `cancelDisabled` holds it while the view's call runs. No view uses it yet.
- 008ca7c: `StepUpDialog` is a sheet: `@shared/ui`'s `Dialog` with `presentation="sheet"`, a bottom sheet below `md` and a centred 384px card above, named by its title. Focus moves into it as it opens and goes back to the control that opened it on Escape or Cancel. "Use another method" goes back from the emailed link's wait or the code step to the factors, ending the wait on this side. The `passkeyOnly` wait is the busy passkey button. A new `warning` prop puts a destructive action's cost in the sheet as its description, and the title breaks inside a word, so a passkey's 64-character name never widens the sheet. The sheet hands the host its one outcome after its fade out, or within 300ms if the fade never ends. Resend's 120-second wait and the server's limits are unchanged.

### Patch Changes

- 8097327: `DESIGN.md` §11 lists the `osn/auth-ui/SignIn` lab story beside those for `CheckEmailView` and `ConfirmLinkPage`.

## 4.6.1

### Patch Changes

- Updated dependencies [90c891b]
  - @shared/ui@0.15.3

## 4.6.0

### Minor Changes

- 45c409b: `@osn/api` answers the tab that began a sign-up, recovery or email change alike whatever the link's reader does: a decline, a wrong number, or a right one the account's lockout refuses ends the request (`declined` or `ended`) and keeps it until its expiry, its poll answering `pending` with the number and its Resend `sent` with nothing mailed, as for an address nobody was mailed; wrong link secrets there no longer end the request, and every one past the fifth is refused unread. A begin's first sign-up link counts against a per-mailbox restart window (ten an hour, `registration_restart`) when the begin carried `previous` or a sign-up to the mailbox was declined in the hour before; a plain first begin always mails. Step-up writes a `step_up_link_declined` security event on a decline and a `step_up_link_lockout` event when wrong numbers lock its links, with the `osn.auth.step_up.lockout` counter. Recovery's per-address link allowance keys an IPv6 client by its /64. `@shared/rate-limit` adds `clientNetwork`. `@shared/observability` adds the two event kinds. `@osn/auth-ui`'s waiting screen's way back reads "Start again" from the first moment, the link page's refusal and "Cancelled" copy sends a sign-up, recovery or email change back to it, and the security banner names a turned-down step-up request; `@osn/client` knows the kind. `@musubi/social`'s layout test and `@tools/lab`'s story name "Start again".

### Patch Changes

- Updated dependencies [45c409b]
  - @osn/client@3.4.1

## 4.5.6

### Patch Changes

- Updated dependencies [d60b6ce]
  - @shared/toast@0.3.15

## 4.5.5

### Patch Changes

- Updated dependencies [6dd5ff4]
  - @shared/ui@0.15.2

## 4.5.4

### Patch Changes

- Updated dependencies [8397b84]
  - @shared/toast@0.3.14

## 4.5.3

### Patch Changes

- Updated dependencies [2035748]
  - @shared/ui@0.15.1

## 4.5.2

### Patch Changes

- e275448: Musubi's dialog and card titles draw at 14px and weight 500, its title step, and its overlays fade with no scale. The contract block in `App.css` maps `--ui-text-md` to `--text-title`, `--ui-weight-title` to 500, and `--ui-scale-enter` and `--ui-scale-exit` to 1, so `DialogTitle`, `CardTitle` and every Kobalte overlay (dialog as card and as sheet, popover, menus) follow with no class at a call site. `OtpInput`'s digits read `--ui-text-md` too: 14px from 768px, as `Input` is, and still 16px below through the mobile input rule. The account menu's separator is the shared hairline fill, and the account menu, the rail's account trigger and Settings' profile card hold an ellipsis character while the handle loads, never three dots, a bare `@` or `@undefined`; `@osn/auth-ui`'s `ProfileSwitcher` trigger holds the same character. `DESIGN.md` records the titles and their leading, the separator and the fade under §Typography, §Borders, §Chips, §Motion and §Token contract, and gives a reason for never drawing `Badge` that holds for each of its variants; `@osn/auth-ui`'s `DESIGN.md` says its dialogs and its sign-up form's popover fade in Musubi and what size its code boxes take there.
- Updated dependencies [9a86d64]
- Updated dependencies [e275448]
  - @shared/ui@0.15.0

## 4.5.1

### Patch Changes

- Updated dependencies [5bc7db4]
- Updated dependencies [5684587]
  - @shared/ui@0.14.0

## 4.5.0

### Minor Changes

- f052448: Step-up and email change confirm by an emailed link in place of the six-digit code. `POST /step-up/email/begin` (Bearer, `{ purpose }`) mails a link to the account's own address for that one purpose and answers a request id, a claim secret and a number; whoever opens the link types the number, and the tab that began, signed in as the same account, polls `POST /step-up/email/:requestId/status` and gets a step-up token for that purpose, once (`amr: ["otp"]`, the emailed factor, so never accepted at `passkey_delete`). `POST /account/email/begin` mails a link to the new address and answers the same shape whether or not another account holds it; its status answers `confirmed` once the link is picked, and `POST /account/email/:requestId/complete` with a step-up token for `email_change` moves the account and revokes its other sessions. `/step-up/otp/*` and `/account/email/complete` are gone, with the code store, templates and dev log line.

  `@osn/api` counts wrong typed step-up numbers on a per-account lockout (five in 15 minutes: no step-up link mailed, a right number refused), counts wrong email-change picks on the per-address link lockout sign-up uses, caps step-up links at 10 a day per account and Resends of both at 3 a day per mailbox (`+tag` and Gmail dots folded). `@osn/client` replaces `otpBegin`/`otpComplete` with `emailBegin`, `emailStatus` and `emailResend`, and gives the account client `changeEmailStatus`, `changeEmailResend` and a request-based `changeEmailComplete`; `emailLinkPurpose` knows step-up and email-change links. `@osn/auth-ui`'s `StepUpDialog` offers "Use email instead" under the passkey and waits on the link with `CheckEmailView` (no purpose, no email factor); `ChangeEmailForm` waits on the new address's link, then steps up and completes. `@musubi/social` asks for the number typed on a step-up link's page. `@shared/email` replaces `otp-step-up` and `otp-email-change` with `link-step-up` and `link-email-change`. `@shared/observability` adds the two flows, their routes and the `resend` steps. `@osn/db` updates a schema comment.

### Patch Changes

- Updated dependencies [f052448]
  - @osn/client@3.4.0

## 4.4.0

### Minor Changes

- 0821963: Sign-up can accept a browser Email Verification API token, behind the osn-api flag `OSN_EMAIL_VERIFICATION_API` (off unless it reads true). With it on, `POST /register/email-verification-nonce` hands the sign-up form a nonce, `Register` adds the hidden `email-verification-token` field, and a begin whose token verifies confirms a free address at once: no email, no number to match, and the first status poll makes the account before the passkey step. A taken or held address, and every token that fails a check, takes the emailed link path unchanged. `@osn/client` gains `emailVerificationNonce()` and the begin fields `emailVerificationToken` and `nonceSecret`; `@shared/observability` gains `EmailVerificationTokenOutcome` and redacts both fields.

### Patch Changes

- Updated dependencies [0821963]
  - @osn/client@3.3.0

## 4.3.0

### Minor Changes

- ff81047: `@osn/auth-ui` gains `CheckEmailView` (`@osn/auth-ui/CheckEmailView`, and from the barrel): the "Check your email" screen a flow shows after it emails a link, for sign-up, recovery, step-up and email change. It shows the address, kept from page translation, and what opening the link does, unlocks Resend after a wait read from the clock (30 seconds by default), and offers "Use a different email" when the host passes a handler. Where the host passes `pairingCode`, it draws that number large, in tabular figures, with a caption: the page the link opens asks the person to type it on recovery and step-up, and to pick it on sign-up and email change. Only one to six digits are drawn; the number sits outside the live region behind a hidden "Your number:" label and is hidden while the link is expired, and after a resend the announced sentence ends "Check the number again." Both buttons are 40px tall below `md`, the touch height `musubi/social/DESIGN.md` sets for phones. The sentence sits in a polite live region and an error under it as an alert of its own, cleared while Resend sends; the countdown stays out of both. Resend is busy while it sends, keeping focus, with "Use a different email" disabled. Focus moves to the heading when the view appears and when a send ends with the wait disabling Resend. Recovery's wording promises no send, since recovery answers every address alike. Nothing renders it yet.
- f4c9fea: `@osn/auth-ui` gains `ConfirmLinkPage` (`@osn/auth-ui/ConfirmLinkPage`, and from the barrel): the page an emailed link opens for sign-up, recovery, step-up and email change. It asks the person to pick the number shown on the waiting screen from the host's `candidates` (three to five, all different, each one to six digits, passed as osn-api sends them), drawn in the order given in tabular figures and kept from page translation; any other list draws the expired page. Tapping a number is the confirm: `onConfirm` receives exactly that number, never on a mount, a prop change or a timer; the number turns busy, keeping focus, and every other choice disables itself, so one tap is one call. Confirm, the decline and Try again show their wait the same way, reading "Confirming…" or "Cancelling…". "I didn't ask for this" sends `null` and a `declined` answer shows "Cancelled". An answer must fit what was sent; every refusal shows the same expired page; a thrown error shows a fixed line and Try again, which sends the same number, or the same decline, again, and "I didn't ask for this" stays open, sending `null` as a new attempt. Step-up's expired page keeps its warning to sign out the other sessions. With `typeNumber`, which recovery's and step-up's hosts pass, the page asks the person to type the number instead: one field with a plain label for up to six digits that refuses any other insertion and never rewrites what was typed, Confirm (or Enter) once it holds one to six digits, and the entry sent exactly as typed. `initialOutcome` opens the page on `confirmed` or `expired` with no numbers, and the props type requires one of `candidates`, `typeNumber` and `initialOutcome`, never `candidates` with `typeNumber`. One polite output says each change aloud, the error line is an alert of its own, the heading takes focus on every answer, and a call still running after 10 seconds says so. Nothing renders it yet.
- cbd32bd: Email account recovery uses an emailed link in place of the six-digit code. `POST /login/recovery/email/begin` answers every address alike with a request id, a claim secret and a pairing number (202), and mails `<frontend origin>/verify/<request id>#<link secret>` to an account's address. Whoever opens the link types the number the waiting screen shows (a blind guess is right 1 time in 100; a wrong number ends the request) or turns it down; confirming signs nobody in. The tab that began polls `POST /login/recovery/email/:requestId/status` with its claim secret and gets the restricted recovery session (passkey enrolment only), once; `POST /login/recovery/email/:requestId/resend` sends another link for the same request. `/login/recovery/email/complete` is gone.

  `@osn/api` gives each emailed-link flow a pairing mode (sign-up picks among five candidates; recovery types the number), refuses a malformed pick like any other refusal, counts wrong typed numbers on the account's recovery lockout (five in 15 minutes) and wrong link secrets only on their request, records a `recovery_link_declined` security event, and caps recovery links at 3 a day per account and client address, 3 Resends a day per account and 20 links a day per account in all; the pending recovery-code store and its cap go. `@osn/client` replaces `emailRecoveryComplete` with `emailRecoveryStatus` and `emailRecoveryResend`, all sent through `reach` so `describeAuthError` reads what they throw, `emailRecoveryBegin` answers the request, and `emailLinkPurpose` knows recovery links. `@osn/auth-ui`'s `RecoveryLoginForm` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (never the number), and `@osn/auth-ui/pending-recovery` exports `hasPendingRecovery`, with no component in it, so a page can ask without loading `SignIn`; `SignIn` opens on its recovery view when one is pending; `createLinkPoll` is the shared poll loop; `SignIn` and `RecoveryLoginForm` ask phones not to capitalise a typed identifier (`autocapitalize="none"`); the security banner names a turned-down recovery request. `@musubi/social` reopens sign-in for a pending recovery and asks for the number typed on a recovery link's page. `@shared/email` replaces `otp-recovery` with `link-recovery`. `@shared/observability` adds the recovery flow, its routes, the `email_resend` step and the `recovery_link_declined` event kind.

- 9d193fe: Sign-up proves the address with an emailed link in place of the six-digit code. `POST /register/begin` answers a request id, a claim secret and a pairing number, and mails `<frontend origin>/verify/<request id>#<link secret>`; the link's page reads the candidates (`POST /email-link/:requestId/candidates`) and confirms (`POST /email-link/:requestId/confirm`) with the number picked, since the confirm step requires the number shown on the waiting screen; "I didn't ask for this" ends the request and answers `declined`, again when repeated. Confirming never signs anyone in: the tab that began polls `POST /register/:requestId/status` with its claim secret, which answers the number while it waits, and gets the account and session once; `POST /register/:requestId/resend` sends another link for the same request. `/register/complete` is gone.

  `@osn/api` adds the shared email-link challenge for every flow that emails a link, the `email_link` ceremony store, the `registration_link_lockout` counter, keyed on the address as typed (lowercased), and the `registrationSendCap` limiter, keyed on the address's mailbox key (`mailboxKey`: `+tag` cut, Gmail dots dropped), which feeds no stored or mailed address. `POST /register/begin` holds `previous` to the request-id and secret patterns the status and resend routes use. A begin for an address another live sign-up holds sends nothing; its Resend parks the sign-up and sends the link once that sign-up has ended, unless an account has the address or the handle by then: every sign-up link's send checks both first. `@osn/client` replaces `completeRegistration` with `registrationStatus` and `resendRegistrationLink`, and adds `createEmailLinkClient` and `emailLinkPurpose`. `@osn/auth-ui`'s `Register` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (the number is never stored; the first poll after a reload brings it back), and `@osn/auth-ui/pending-sign-up` exports `hasPendingSignUp`, with no component in it, so a page can ask without loading `Register`. `@musubi/social` serves the link's page at `/verify/:requestId` with `ConfirmLinkPage`. `@shared/email` replaces `otp-registration` with `link-registration`. `@shared/observability` adds the email-link metric attributes and redacts the link and claim secrets and the pairing values. `@osn/client`'s `EmailLinkError` is an `OsnApiError`, and the link calls and the status poll send through `reach`, so `describeAuthError` reads what they throw. `registerProfile` stores the address lower-cased. `@musubi/social`'s Try again on a failed `/authorize` or `/verify/:requestId` card is busy while it reads again.

### Patch Changes

- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @osn/client@3.2.0

## 4.2.1

### Patch Changes

- Updated dependencies [bc18a2b]
  - @osn/client@3.1.1

## 4.2.0

### Minor Changes

- 452ec7b: Every six-digit code is typed into `OtpInput`'s boxes, tied to its error line, and every loading placeholder is `Skeleton`.

  - `@osn/auth-ui`: `StepUpDialog`'s two code steps and `ChangeEmailForm`'s code are a row of `OtpInput` boxes under a span label, in place of a single `Input`; each code step puts focus in box 1 as it opens. Every row of code boxes (`Register`, `RecoveryLoginForm`'s two, `TotpView`, `StepUpDialog`'s two, `ChangeEmailForm`) names its group by its label (`aria-labelledby`; `Register`'s keeps "Verification code") and its error line by `aria-describedby`, on every box. The boxes are marked invalid, with the danger edge, only for a `400` or `422` refusal other than the verification check, so a wait or an outage ties the line without calling the code wrong. After such a refusal sent with Enter, `Register` puts focus back in box 1 when focus is on the page or still in the row, as WebKit can leave it on the disabled box. `PasskeysView`, `SessionsView`, `TotpView` and `RecoveryCodesView` show `Skeleton` while they load, in a region marked `aria-busy`, in place of "Loading…" and a hand-drawn pulse; each reads its resource's `state` before its value, so it never joins a host's `Suspense` boundary or throws a failed read, and `StepUpDialog` reads `GET /totp/status` the same way, so opening a step-up never swaps its host for the host's fallback. `PasskeysView` and `SessionsView` disable their actions while a list they have shown is read again, so a passkey just deleted or a session just revoked cannot be acted on. A passkey's or a session's name wraps inside a word, so a long one keeps the row's actions inside the card on a phone. `TotpView`'s enrolment step drops its border and padding below `md`, and `StepUpDialog` its side padding, so a code row takes the panel's whole column on a phone; a panel's header action wraps under its heading when the two do not fit.
  - `@musubi/social`: Connections, Discover, Organisations, an organisation's head and members, Connected apps, and the fallbacks of Settings' Security and Connected apps tabs and `/authorize`'s sign-in frame draw `Skeleton` in place of "Loading…" lines and `bg-muted/50 animate-pulse` blocks, each in a region marked `aria-busy`, at the height of what replaces it at each width: a row whose buttons grow to the touch height below `md` takes one block per width (`ResponsiveSkeleton`), and each placeholder list takes its list's gap. `/authorize`'s placeholder takes the shape of the half that leads, at the panel's width: sign-up's heading, Cancel and four fields for `reason=create`, sign-in's heading, field, buttons and "Create one" line otherwise, with the heading and the birth date's hint drawn as words so they wrap as the panel's do. Connected apps' lead paragraph moves to the page, so it shows while the section loads, and its empty list is an `EmptyNote`. Connected apps says a failed list in its own line instead of throwing to the page's error boundary, and keeps its rows on screen while it reads them again after a revoke. The Settings Security tab shows each panel's own placeholder rather than its fallback for the whole tab. `DESIGN.md` gains the loading rule, that what replaces a placeholder, an error line and a step that replaces another arrive with no fade, and the code boxes' widths at 320px, and lists no `Badge`, which Musubi does not draw; the token-contract browser test drops its `Badge` case. A new browser test opens the step-up's code step in Settings' Security tab at 320 and 1440px and checks the code row's width and that no button runs past the card, nor with a 64-character passkey name at 320px. Two more hold every loading placeholder's height against what lands at 320 and 1440px (`/authorize`'s at 390 too), with its region the only busy one until then.
  - `@tools/lab`: `SkeletonGrounds` drops the half-strength placeholder Musubi drew by hand.

### Patch Changes

- Updated dependencies [2c2906f]
- Updated dependencies [3424e05]
- Updated dependencies [ae53236]
  - @shared/ui@0.13.0

## 4.1.2

### Patch Changes

- 6f1cacc: Install sixteen third-party motion and interface skills from `emilkowalski/skill`, pinned to their upstream commit, and keep their example source out of the lint run. State the package's motion rules in its `DESIGN.md`.

## 4.1.1

### Patch Changes

- d526209: The auth views and Musubi's forms use the shared parts. A button that starts a wait shows it with `Button`'s `busy` ("Verifying…", "Creating…", "Saving…", "Sending…"): it keeps focus, draws the orb and refuses a second press, and only the button that started the wait is busy, so a resend in `Register` leaves "Verify email" alone. While a call runs, the view's other actions wait with it: Cancel, Back, "← Use a different email" and "Lost your passkey?" are disabled until it settles. The change-email form's and the step-up's buttons show their wait the same way ("Sending…", "Checking…", "Waiting for your passkey…"). A Turnstile-gated submit stays busy, not disabled, after its spent token is dropped. Discover's Connect and `/search`'s Connect and Accept name their wait, and a second press for the same person sends nothing; below `md` those and Revoke are 40px tall. Each form field is a `Field` with a plain label, 6px above its control; the views keep their own `Notice` error lines and tie them to the field. The step-up and change-email fields are the shared `Input`, the recovery codes' "I've saved these codes" is the shared `Checkbox`, and `ProfileSwitcher`'s delete sits beside its row's button instead of inside it, 40px below `md`, with the row's hover wash on the row's button alone. The labels over the code boxes and the setup key take `Label`'s classes from `labelVariants()`. "Lost your passkey?" and "Resend code" are `Button` links centred under their action; `/authorize`'s "Create one", Discover's "Search for someone" and the legal pages' contact address are inline links, underlined at rest. Working labels end in "…".
- Updated dependencies [3abdb2b]
- Updated dependencies [bceeafe]
- Updated dependencies [4ce452e]
  - @shared/ui@0.12.0

## 4.1.0

### Minor Changes

- e71aee5: Errors read as plain sentences, in the place they are about.

  - `@osn/auth-ui`: every view shows a sentence from `describeAuthError` or `describePasskeyError`, never an error's own text, in an inline danger `Notice` with `role="alert"` — under the field it is about (tied by `aria-describedby`, `aria-invalid` only when the input was refused) or above the action it follows. No error toasts. `SignIn`'s passkey error carries "Lost your passkey?"; `Register`'s age hint reads "You must be 13 or older to create an account."; `TurnstileWidget` says "Reload and try again". A failed passkey, authenticator or session list says it didn't load, with Try again, instead of throwing. Every call that spends a Turnstile token asks for a fresh one when it is refused. `Register` drops a spent token with its widget instead of running a challenge nobody uses, and its code step mounts a widget of its own for "Resend code" once the countdown ends. `ChangeEmailForm` and `StepUpDialog` group each field under a `Label`, and their raw inputs turn red when refused. `InlineAction` draws Button's focus ring. `SecurityEventsBanner`'s error line sits above its box, on the page.
  - `@osn/client`: `useAuth()` gains `profilesError` and `refetchProfiles`. A profile list that fails keeps the last list instead of throwing on read; when no session exists any longer, however it went, the list and its error go, and one that settles after that is dropped. Adopting a first session lists the profiles once, not twice; adopting one over another drops the old account's list first. The provider treats a session that failed to load as none, so reading it throws nowhere inside the provider.
  - `@musubi/social`: the shell says "You've been signed out." with Sign in when the session ends, and "Your profiles didn't load." with Try again when the list fails. A page that throws while rendering shows "This page didn't load." with Try again inside the shell instead of blanking the app. `/authorize` reads its failures from the copy map. Every failed-load and error line, on `/authorize`, Connected apps and an organisation's page included, is a danger `Notice`, apart from the shell frame's own load-failure line. Connected apps' revoke and an organisation's save, delete and member removal name what failed, then the copy map's sentence. The signed-out notice's Sign in opens the shell's sign-in dialog once its chunk has loaded.
  - `@shared/design-tokens`: `checkContractConformance` takes an optional `pairs` list to measure in place of the contract's own.

### Patch Changes

- Updated dependencies [e71aee5]
  - @osn/client@3.1.0
  - @shared/ui@0.11.1

## 4.0.2

### Patch Changes

- Updated dependencies [f2c7a76]
  - @shared/ui@0.11.1
  - @shared/toast@0.3.13

## 4.0.1

### Patch Changes

- Updated dependencies [d3fe597]
  - @shared/ui@0.11.0

## 4.0.0

### Major Changes

- c06ee7a: A page's session now outlives its access token. `createOsnAuthRuntime({ issuerUrl })` builds the page's one auth service, and its `authFetch` sends the active profile's token and renews it: before the token expires, and once on a 401. Only a refusal ends the session: the stored account is cleared, `AuthProvider` goes to signed out, and the call rejects with `AuthExpiredError`. A grant whose body names a lost rotation race or a storage error is retried once. A renewal that cannot reach the issuer, or is rate limited, keeps the session: the request goes out with the token in hand while it is valid, otherwise the call rejects with `TokenRefreshError`, and renewal then pauses (the issuer's `Retry-After`, or 2 s doubling to 30 s) so no call in the pause sends a grant. Access tokens, the ID token and scopes stay in the page's memory: the stored account holds only whether a session is held, the active profile and a random id for the sign-in, so no script that reads storage finds a token. A reload rebuilds the session from the cookie, naming the profile the page was on; an account stored with tokens by an older client is rewritten without them on its first read, and no token is ever read from storage; a reload whose grant is refused forgets the stored account. Each tab renews for itself. The stored account carries a random id per sign-in on the device, and a tab ends its session, with no request, as soon as another tab signs out or a new sign-in replaces the stored account (`checkStoredAccount`, which the runtime runs on every `storage` event for the key, and before every `authFetch`). `authFetch` rejects a request that fails or is aborted with what `fetch` gave, and refuses a URL off the issuer's origin with a `TypeError` before anything is sent. The clients pass an abort and the session rejections (`AuthExpiredError`, `TokenRefreshError`, `ActiveProfileResetError`, `StorageError`) through unchanged, and turn a failed request into their own `OsnApiError` at status `0`.

  `POST /token` takes an optional `profile_id`, and renewal names the active profile in it: the issuer mints for that profile when the session's account owns it, and for the default profile otherwise, so renewal is one request and spends no profile switch. A grant that comes back for the default profile means the account does not own the active one: the default profile becomes active and the call rejects with `ActiveProfileResetError`. A restricted recovery session ignores the field.

  Breaking: `AuthProvider` takes `auth` (the runtime) in place of `config` and `storage`. `decodeAccountSession` is gone; `decodeStoredAccount` reads the stored account, typed `StoredAccount`; `OsnAuthService` gains `checkStoredAccount`, and `ACCOUNT_SESSION_KEY` names the storage key. Every authenticated client (`createGraphClient`, `createOrgClient`, `createRecommendationClient`, `createSessionsClient`, `createSecurityEventsClient`, `createConnectionsClient`, `createPasskeysClient`, `createTotpClient`, `createStepUpClient`, `createRecoveryClient`, `createAccountClient`) takes `{ issuerUrl, authFetch }`, and no method takes an access token. `GraphProvider` and `OrgProvider` are removed. The `@osn/auth-ui` views (`SessionsView`, `PasskeysView`, `TotpView`, `RecoveryCodesView`, `SecurityEventsBanner`, `ChangeEmailForm`, `StepUpDialog`) drop the `accessToken` prop.

  Musubi builds one runtime, `osnAuth`, hands it to both of its providers and builds every authenticated client with its `authFetch`. Settings, connections, organisations, discovery and search keep working past five minutes, and a refused renewal shows the signed-out page. Musubi's built `_headers` now carries a `script-src` (the app, its two inline scripts by hash, and Turnstile when the build has a sitekey) and a `connect-src` (the app and the issuer it was built for): scripts run only from those sources, and `fetch`, XHR, WebSocket and `sendBeacon` reach only the app and the issuer. Images, frames, styles and navigation stay unrestricted, so the policy does not stop a script sending data off the page.

### Patch Changes

- Updated dependencies [c06ee7a]
  - @osn/client@3.0.0

## 3.1.1

### Patch Changes

- Updated dependencies [c687234]
  - @osn/client@2.20.1

## 3.1.0

### Minor Changes

- ff7a76f: Every `@osn/client` REST client's error now extends `OsnApiError` and carries the response's HTTP `status` (`0` when no response arrived) and the server's `error` code. A non-JSON error page, or a success whose body is not JSON, throws the client's own error instead of a `SyntaxError` or `null`; a failed `fetch` throws it at status `0`, and a caller's own abort still passes through. `ProfileManagementError`, an Effect tagged error rather than an `OsnApiError`, carries `status` and `code` as optional fields. New `describeAuthError(err, context?)` in `@osn/client`, which reads either, and `describePasskeyError(err, ceremony)` in `@osn/auth-ui`, whose caller names the WebAuthn ceremony that failed, turn a failure into one plain sentence that never shows the error's message, the code or the browser's text.

### Patch Changes

- 11685a5: Musubi's stylesheet takes on the base rules its screens were missing. Readable small text (handles, statuses, hints, "Loading…" lines) moves from `text-subtle` to `text-muted-foreground`, and `--subtle` darkens to `#8d8d8d` in light so the icons and ornaments that keep it clear 3:1 on every ground; the contrast contract now holds `--ui-ink-tertiary` without a waiver. Text fields take an 8px corner (`--ui-radius-field`) while buttons stay pills. A bare `border` draws the hairline instead of ink; a bare-bordered field keeps its ink edge. Every element reached from the keyboard gets the house focus outline, the account-menu triggers included, drawn inside the box where a row would clip it (the bottom bar, section tabs, the profile switcher). `transition-ui-colors` replaces `transition-colors`, so the outline lands at once. The theme menu is now `@shared/ui`'s `DropdownMenu` with radio rows, so it matches the account menu and a screen reader hears which theme is on. The current bottom-bar tab draws a bar along its top edge as well as full ink. The legal pages sit on Musubi's type scale: the body through `.prose-legal`, the title, date and draft notice through the scale's own steps. Discover's suggestions are `Card`s; the organisation page's loading blocks and the search fields' "@" sit on the scale. `@osn/auth-ui`'s `DESIGN.md` records how those base rules reach its views in Musubi. The lab drops its copy of `transition-ui-colors`, which it now takes from Musubi's stylesheet, and its radius stories say Musubi's fields are 8px.
- Updated dependencies [ff7a76f]
  - @osn/client@2.20.0

## 3.0.35

### Patch Changes

- 3a4615b: Docs now describe the code as it stands. `musubi/social/DESIGN.md` says ghost and link buttons are pills, default button labels are 14px, and success and warn are allowed within named uses with their contrast measured; it adds focus, motion, the token contract and how Musubi hosts `@osn/auth-ui`, and lists where the code does not meet a rule yet. A new `osn/auth-ui/DESIGN.md` states the `ui-*` contract the package is held to and how its views stand against it, focus included. The `@pulse/web` README names its one backend, the two ways the app reaches it, the third parties the browser calls, and its OIDC sign-in. No source changes; Musubi's token-contract browser test now holds the default Button label at 14px.

## 3.0.34

### Patch Changes

- Updated dependencies [6c81633]
  - @shared/ui@0.10.3

## 3.0.33

### Patch Changes

- Updated dependencies [3f628a0]
  - @osn/client@2.19.0

## 3.0.32

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.
- Updated dependencies [6dbdb99]
  - @shared/toast@0.3.12
  - @shared/ui@0.10.2

## 3.0.31

### Patch Changes

- Updated dependencies [5be7d49]
  - @shared/ui@0.10.1

## 3.0.30

### Patch Changes

- Updated dependencies [770d7c8]
- Updated dependencies [3507ec6]
  - @shared/ui@0.10.0

## 3.0.29

### Patch Changes

- Updated dependencies [d158559]
  - @shared/ui@0.9.0

## 3.0.28

### Patch Changes

- Updated dependencies [7dc0fd8]
- Updated dependencies [db781eb]
- Updated dependencies [f6a7516]
  - @shared/ui@0.8.0

## 3.0.27

### Patch Changes

- Updated dependencies [94a7824]
  - @shared/ui@0.7.5

## 3.0.26

### Patch Changes

- Updated dependencies [cca20c1]
  - @shared/ui@0.7.4

## 3.0.25

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.
- Updated dependencies [a471666]
  - @osn/client@2.18.12
  - @shared/toast@0.3.11
  - @shared/ui@0.7.3

## 3.0.24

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
  - @osn/client@2.18.11
  - @shared/toast@0.3.10
  - @shared/ui@0.7.2

## 3.0.23

### Patch Changes

- Updated dependencies [66a7c30]
  - @osn/client@2.18.10

## 3.0.22

### Patch Changes

- Updated dependencies [1b2c026]
  - @shared/ui@0.7.1

## 3.0.21

### Patch Changes

- Updated dependencies [f8b31e1]
  - @shared/ui@0.7.0

## 3.0.20

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @osn/client@2.18.9
  - @shared/toast@0.3.9
  - @shared/ui@0.6.2

## 3.0.19

### Patch Changes

- 18b1291: Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.
- Updated dependencies [18b1291]
  - @shared/toast@0.3.8
  - @shared/ui@0.6.1

## 3.0.18

### Patch Changes

- Updated dependencies [569c73b]
  - @osn/client@2.18.8

## 3.0.17

### Patch Changes

- Updated dependencies [5c0c03e]
  - @shared/ui@0.6.0

## 3.0.16

### Patch Changes

- 9a8ef42: Musubi stops calling itself "OSN" where its users can see it. The tab title, the wordmark, the Settings and Connections subtitles, the Connected apps panel and the consent screen now say Musubi, and a first-party app's badge on the consent screen reads "Verified by Musubi". The Terms of Service and Privacy Notice govern "your Musubi account", and both pages are dated 2026-10-17.

  `@shared/email`: the twelve account emails osn-api sends (sign-up, step-up, recovery and email-change codes, and the security notices) take the identity instance's name as `instanceName` in their data and escape it in HTML, so the package names no product of its own. Every send of those templates must now pass it.

  `@osn/api`: `AuthConfig` gains `instanceName`, set to "Musubi" in `build-deps.ts` until it becomes a setting, and osn-api passes it to every account email. The account-export download is named after it (`musubi-account-export.ndjson`). The `age_restricted` response's message no longer names a product. The passkey prompt and authenticator-app label say Musubi: `OSN_RP_NAME` is "Musubi" in production and local, "Musubi (dev)" and "Musubi (staging)" on those tiers, and falls back to the instance name when unset. Existing passkeys and authenticator codes keep working, since neither is checked against the name. Dev sends account email from `Musubi <hello@musubi.social>`, which needs `musubi.social` verified in Resend before it deploys; production still sends from `hello@cireweddings.com`.

  `@osn/auth-ui`: `RecoveryCodesView` takes a required `productName` prop and saves the codes as `<product>-recovery-codes.txt`; `recoveryCodesFileName()` is exported.

  `@osn/client`: a network failure on the authorize flow reads "Could not reach the server" instead of naming OSN.

  `@musubi/landing`: the footer's "Docs" link to a source repository is gone, with the `PUBLIC_DOCS_URL` build variable that set it. The README and code comments call the site Musubi's.

- Updated dependencies [9a8ef42]
  - @osn/client@2.18.7

## 3.0.15

### Patch Changes

- Updated dependencies [e5fc2a7]
  - @shared/toast@0.3.7

## 3.0.14

### Patch Changes

- 5ab88f0: Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.
- Updated dependencies [5ab88f0]
  - @shared/ui@0.5.1
  - @shared/toast@0.3.6

## 3.0.13

### Patch Changes

- Updated dependencies [745c4ea]
  - @shared/ui@0.5.0

## 3.0.12

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @osn/client@2.18.6
  - @shared/toast@0.3.5
  - @shared/ui@0.4.4

## 3.0.11

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- Updated dependencies [ddece0f]
  - @osn/client@2.18.5
  - @shared/ui@0.4.3

## 3.0.10

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @osn/client@2.18.4
  - @shared/toast@0.3.4
  - @shared/ui@0.4.2

## 3.0.9

### Patch Changes

- Updated dependencies [4aaec17]
  - @shared/toast@0.3.3
  - @shared/ui@0.4.1

## 3.0.8

### Patch Changes

- Updated dependencies [e3a0858]
- Updated dependencies [891cf37]
  - @shared/ui@0.4.0

## 3.0.7

### Patch Changes

- Updated dependencies [6ae0a17]
  - @shared/ui@0.3.2

## 3.0.6

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @osn/client@2.18.3
  - @shared/toast@0.3.2
  - @shared/ui@0.3.1

## 3.0.5

### Patch Changes

- Updated dependencies [14b3f56]
  - @shared/ui@0.3.0

## 3.0.4

### Patch Changes

- Updated dependencies [b229bf5]
  - @shared/ui@0.2.4

## 3.0.3

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.
- Updated dependencies [76aa4f6]
  - @osn/client@2.18.2
  - @shared/toast@0.3.1
  - @shared/ui@0.2.3

## 3.0.2

### Patch Changes

- Updated dependencies [82a106a]
  - @shared/ui@0.2.2

## 3.0.1

### Patch Changes

- Updated dependencies [f3b4cd1]
  - @shared/ui@0.2.1

## 3.0.0

### Major Changes

- 21f3cff: Split `@osn/ui` into `@shared/ui` and `@osn/auth-ui`, and re-key the design-token
  contract from `--osn-*` to `--ui-*`.

  `wiki/architecture/osn-and-musubi.md` states the discriminator: if an independent
  implementation must use the same string to interoperate, it is OSN; otherwise it
  is not. A `Button` fails that test — nobody has to spell it the way we do — so
  the primitives were never OSN's, and the old page carved them out by hand
  ("it keeps its name because `@pulse/web` and `tools/lab` consume it as well")
  rather than applying the rule. The carve-out is gone.

  | Was                                 | Is                                        | Holds                                                                   |
  | ----------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
  | `@osn/ui/ui/*`, `@osn/ui/lib/utils` | `@shared/ui/ui/*`, `@shared/ui/lib/utils` | The primitives: `Button`, `Card`, `Modal`, `Field`, `Table`, `cn()`     |
  | `@osn/ui/auth`, `@osn/ui/auth/*`    | `@osn/auth-ui`, `@osn/auth-ui/*`          | The auth views: `SignIn`, `Register`, `PasskeysView`, `StepUpDialog`, … |

  `@osn/auth-ui` stays under `osn/` because every view in it is the client half of
  a named ceremony in the spec — its shape is fixed by the protocol, not by our
  styling — and it now depends on `@shared/ui` like any other consumer. Its
  subpaths flatten (`@osn/ui/auth/SignIn` → `@osn/auth-ui/SignIn`), and the
  package's bare specifier is the barrel that `@osn/ui/auth` used to be.

  The token prefix moves with it. `--ui-surface` becomes `--ui-surface`,
  `bg-ui-ground` becomes `bg-ui-ground`, `.ui-toast` becomes `.ui-toast`, and
  `--ui-modal-enter` becomes `--ui-modal-enter`. A prefix naming the system a
  component is _not_ part of was the last thing asserting the old shape. Apps map
  the new names in exactly one place each, the contract block in their global
  stylesheet.

  The rename was driven by an explicit allowlist of the contract's own token
  suffixes rather than a blanket `osn-` → `ui-` substitution, because the same
  compound shape carries protocol identifiers that must not move: `osn-access`,
  `osn-step-up`, `osn-kid`, `osn-pairwise-salt`, the `osn-api`/`osn-social`
  Cloudflare project names. A missed token fails safe by staying `osn-`; a
  mangled audience string would not.

  One string is deliberately left spelled the old way: `ProfileOnboarding`'s
  `localStorage` key. Every browser that has already dismissed that prompt holds
  it under `@osn/ui:profile_onboarding_dismissed`, and renaming the key would show
  the prompt again to exactly the people who said no.

### Patch Changes

- 21f3cff: Final `@shadcn/lint` pass over the musubi surfaces: `no-restyle` and
  `no-arbitrary-values` both reach zero there.

  `ResponsiveDialogContent` is now `<DialogContent presentation="sheet">` rather
  than a hand-spelled anchor, radius and safe-area inset. Collapsing it onto the
  shared variant made the plugin recognise it as a forwarding wrapper and start
  tracking its own call sites, which surfaced two more: `p-0` on
  `<ResponsiveDialogContent>` in `AuthDialogs`, a no-op on desktop that below `md`
  was cancelling the sheet's `env(safe-area-inset-bottom)` padding.

  **Two gaps in `@shared/ui` that the migration found by hitting them.** Both were
  first met by dropping the call-site class, and both turned out to be real
  regressions rather than surplus styling:

  - `AvatarFallback` takes a `size`. The circle is sized by the caller and the
    image inside it is `h-full w-full`, so it follows for free — initials are
    type, and type does not. Left at one size, the 64px avatar on musubi's
    settings page rendered its initials at 12px. Two steps, `sm` and `lg`,
    because two is what the call sites actually distinguish.
  - `Button` takes a `ghostDanger`. Four quiet destructive actions in list rows
    had been carrying `variant="ghost"` plus a `text-destructive`; folding them
    into `destructive` made them filled red at rest, which reads as an error
    state down a column of rows. `cire/ui`'s own `bareDanger` documents having
    already made and reverted this exact mistake.

  `@musubi/landing` gains `--tracking-eyebrow` and `--leading-display` in its own
  theme block. The eyebrow letter-spacing was written out at six sites and only
  the one `.tsx` is linted, so all six moved or the token would have prevented no
  drift. Verified against the built CSS, not assumed: the emitted rules carry the
  same computed values, and renaming the utility makes `no-unknown-classes` fire.

- 21f3cff: First pass of the `@shadcn/lint` migration: 183 of 530 call sites cleared.

  `no-arbitrary-values` sites move onto the contract's scales, and `no-restyle`
  sites either drop a class the component already applies or switch to a variant
  that already exists. Neither rule is at `error` yet — the remaining 347 sites
  are in a second pass, and a rule goes to `error` only when its count is zero.

  Where a `no-restyle` site genuinely needs a variant that does not exist, the
  call site is left alone and the proposal recorded rather than guessed at. Those
  land with the variant, not before.

  One test changed. `ResponsiveDialogContent` was overriding `DialogContent`'s
  radius with `rounded-card`, and `musubi/social/src/App.css` maps
  `--ui-radius-lg: var(--radius-card)` — so the component's own default already
  resolved to musubi's 16px and the override restated it. The wrapper drops it and
  the test now asserts `rounded-ui-lg`, which is the class that has to keep
  resolving to 16px for the two to stay equivalent.

- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
  - @shared/ui@0.2.0
  - @shared/toast@0.3.0

## 2.0.1

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/ui@0.1.1

## 2.0.0

### Major Changes

- ac41e37: Split `@osn/ui` into `@shared/ui` and `@osn/auth-ui`, and re-key the design-token
  contract from `--osn-*` to `--ui-*`.

  `wiki/architecture/osn-and-musubi.md` states the discriminator: if an independent
  implementation must use the same string to interoperate, it is OSN; otherwise it
  is not. A `Button` fails that test — nobody has to spell it the way we do — so
  the primitives were never OSN's, and the old page carved them out by hand
  ("it keeps its name because `@pulse/web` and `tools/lab` consume it as well")
  rather than applying the rule. The carve-out is gone.

  | Was                                 | Is                                        | Holds                                                                   |
  | ----------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
  | `@osn/ui/ui/*`, `@osn/ui/lib/utils` | `@shared/ui/ui/*`, `@shared/ui/lib/utils` | The primitives: `Button`, `Card`, `Modal`, `Field`, `Table`, `cn()`     |
  | `@osn/ui/auth`, `@osn/ui/auth/*`    | `@osn/auth-ui`, `@osn/auth-ui/*`          | The auth views: `SignIn`, `Register`, `PasskeysView`, `StepUpDialog`, … |

  `@osn/auth-ui` stays under `osn/` because every view in it is the client half of
  a named ceremony in the spec — its shape is fixed by the protocol, not by our
  styling — and it now depends on `@shared/ui` like any other consumer. Its
  subpaths flatten (`@osn/ui/auth/SignIn` → `@osn/auth-ui/SignIn`), and the
  package's bare specifier is the barrel that `@osn/ui/auth` used to be.

  The token prefix moves with it. `--osn-surface` becomes `--ui-surface`,
  `bg-osn-ground` becomes `bg-ui-ground`, `.osn-toast` becomes `.ui-toast`, and
  `--osn-modal-enter` becomes `--ui-modal-enter`. A prefix naming the system a
  component is _not_ part of was the last thing asserting the old shape. Apps map
  the new names in exactly one place each, the contract block in their global
  stylesheet.

  The rename was driven by an explicit allowlist of the contract's own token
  suffixes rather than a blanket `osn-` → `ui-` substitution, because the same
  compound shape carries protocol identifiers that must not move: `osn-access`,
  `osn-step-up`, `osn-kid`, `osn-pairwise-salt`, the `osn-api`/`osn-social`
  Cloudflare project names. A missed token fails safe by staying `osn-`; a
  mangled audience string would not.

  One string is deliberately left spelled the old way: `ProfileOnboarding`'s
  `localStorage` key. Every browser that has already dismissed that prompt holds
  it under `@osn/ui:profile_onboarding_dismissed`, and renaming the key would show
  the prompt again to exactly the people who said no.

### Patch Changes

- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
  - @shared/ui@0.1.0
  - @shared/toast@0.2.0

## 1.13.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [894a26f]
  - @osn/client@2.18.1

## 1.12.0

### Minor Changes

- a12d743: Say what the sign-up email address is for, beside the Email field.

  The address does three jobs and the form named none of them: it verifies the
  account by six-digit code (no account row exists until the code is accepted), it
  is the emailed-code way back into an account whose passkeys are all gone, and it
  receives security notices. The second is the one that should steer which address
  a person types, and it was the least visible.

  `InfoPopover` — the circled-glyph button that was already doing this job on
  `@pulse/web`'s create-event form — moves to `@osn/ui` as
  `@osn/ui/ui/info-popover`, so `Register` can use it too. Two new props: `glyph`
  picks the character (`?` still the default, so the seven `@pulse/web` call sites
  are unchanged) and `placement` picks the side. `Register`'s Email label gets an
  `i` that opens above the label, because Kobalte's default `"bottom"` would open
  the panel over the input the reader is about to type into.

  `@pulse/web` keeps both call sites and behaviour; its copy of the component and
  that copy's test both move to `@osn/ui`, so the coverage travels with the file
  rather than disappearing.

  `PopoverContent` now carries `data-kb-top-layer`, which fixes a bug for every
  popover rather than only this one. A Kobalte `Dialog` is modal by default and
  sets `aria-hidden="true"` on everything outside itself, reaching nodes portalled
  to `<body>` afterwards through a `MutationObserver`. `PopoverContent` portals to
  `<body>`, so any popover opened from inside a dialog was visible on screen and
  missing from the accessibility tree. That attribute is the exemption Kobalte
  itself uses for `ToastRegion`. It sits on the component rather than behind a
  prop, so no call site has to remember it. Dismissal is unchanged — the toggle
  and Escape tests pass with it in place, and each still fails when its dismiss
  action is removed.

  Two of the five moved tests asserted nothing and were rewritten rather than
  carried over. The toggle test ended in `expect(!content || closedParent ||
  expandedParent).toBeTruthy()`, where `expandedParent` matches while the popover
  is still open — it passed either way; and the Escape test fired the key and then
  ended in a comment. Both now read Kobalte's disclosure state directly
  (`aria-expanded`, plus `data-closed`/`data-expanded` on the panel), which is what
  the exit animation keeping the panel mounted had made awkward to assert. Four
  more tests cover the chosen glyph, `type="button"`, keyboard reachability, and a
  click that does not submit the surrounding form — that last one with a positive
  control, so it cannot pass in an environment that dispatches no submit at all.

## 1.11.4

### Patch Changes

- 2c2f120: Thread the product name shown in `@osn/ui`'s shared auth components as a
  required `productName` prop instead of hardcoding it. `Register`, `SignIn` and
  `SecurityEventsBanner` no longer say "OSN" or, in one spot, the wrong product
  ("Loading Pulse…") — every call site in `@musubi/social` now passes
  `"Musubi"`.

## 1.11.3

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

## 1.11.2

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

- Updated dependencies [f9cffd9]
  - @osn/client@2.18.0

## 1.11.1

### Patch Changes

- Updated dependencies [46023fa]
  - @osn/client@2.17.0

## 1.11.0

### Minor Changes

- 4b73ff4: Screens for the authenticator app and the two new ways back into an account.

  `<TotpView>` is a new Settings → Security surface: it enrols an authenticator
  app behind a step-up, shows the `otpauth://` URI as a QR code beside the base32
  key as selectable text, and removes the credential behind a second step-up. The
  key is the QR's text alternative, so it is real text rather than part of the
  picture, and the secret is never rendered again once enrolment completes.

  `<StepUpDialog>` gains that authenticator as a third factor, and now decides
  which factors to offer from the ceremony rather than offering all of them. That
  also closes an existing dead end: it used to offer "Email me a code" for passkey
  rename and delete, whose gate accepts a passkey alone, so the code arrived and
  the action still failed. `passkeyOnly` keeps its name and now means "this host
  cannot deliver mail" — it suppresses the emailed code only, because an
  authenticator code has no delivery to fail.

  `<RecoveryLoginForm>` gains an emailed code and an authenticator code beside the
  recovery code it already had. Both mint a restricted recovery session whose only
  permitted action is enrolling a passkey, so both route straight into enrolment,
  say plainly what the session is, and give a timed-out session its own screen
  instead of a bare error. Neither is offered where a WebAuthn ceremony cannot
  run, since there the session could do nothing at all.

  The QR code is generated in-repo (`@osn/ui/ui/qr-code`) rather than by a new
  dependency.

## 1.10.12

### Patch Changes

- Updated dependencies [5e47301]
  - @osn/client@2.16.0

## 1.10.11

### Patch Changes

- Updated dependencies [d287d72]
  - @osn/client@2.15.0

## 1.10.10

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

- Updated dependencies [13d8ee3]
  - @shared/toast@0.1.4
  - @osn/client@2.14.4

## 1.10.9

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @osn/client@2.14.3

## 1.10.8

### Patch Changes

- b78deb7: Backtick the scoped package names that had wrapped to the start of a doc-comment line.

  A doc comment reads `@simplewebauthn/browser` at the start of a line as a tag named `@simplewebauthn`, so three comments that were describing a package were parsed as declaring an unknown tag. Backticking is the fix and was already the surrounding style — the same comments backtick `navigator.credentials.create` and `startRegistration` a few words earlier.

  Nothing about the prose changes. What changes is that `jsdoc/check-tag-names` can now run at `error` with no false positives, which is what makes the closed tag set in `wiki/conventions/code-comments.md` a gate rather than a preference: the rule denies any tag it does not recognise, so every TSDoc-only spelling and anything invented is rejected at lint time.

- Updated dependencies [b78deb7]
  - @osn/client@2.14.2

## 1.10.7

### Patch Changes

- e16a48a: Backtick the scoped package names that had wrapped to the start of a doc-comment line.

  A doc comment reads `@simplewebauthn/browser` at the start of a line as a tag named `@simplewebauthn`, so three comments that were describing a package were parsed as declaring an unknown tag. Backticking is the fix and was already the surrounding style — the same comments backtick `navigator.credentials.create` and `startRegistration` a few words earlier.

  Nothing about the prose changes. What changes is that `jsdoc/check-tag-names` can now run at `error` with no false positives, which is what makes the closed tag set in `wiki/conventions/code-comments.md` a gate rather than a preference: the rule denies any tag it does not recognise, so every TSDoc-only spelling and anything invented is rejected at lint time.

- Updated dependencies [e16a48a]
  - @osn/client@2.14.1

## 1.10.6

### Patch Changes

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @osn/client@2.14.0

## 1.10.5

### Patch Changes

- d96da64: Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges.

  `fast-uri` 3.1.5 → 3.1.7. Four high advisories against 3.1.5 landed on 2026-09-02 (GHSA-5jgf-p345-68v8, GHSA-f65p-4m7j-42xc, GHSA-fph4-wmhf-6fwf, GHSA-jqff-g426-hqxp — two SSRF, two host confusion) and the pre-push `bun audit` gate went red. Taking 3.1.6, which is what those four advisories name as fixed, would have left two more: 3.1.7 also fixes GHSA-qw65-cvwx-89v3 (authority injection via an unvalidated port in `serialize()`) and GHSA-58mr-gqgx-xq4g (host confusion via unbalanced IP-literal brackets), neither of which is in the public advisory database yet, so no audit tool reports them. Reachability is the Astro language server only — `ajv` appears once in the lockfile, under `@astrojs/check`, and no deployed Worker or shipped bundle contains it. `smol-toml` 1.6.1 → 1.8.0 is the same shape: 1.7.1 carries the fix for GHSA-7w5x-hrqm-74c2, also absent from the database.

  The rest is lockfile lag. The dependency sweep in this stack raised every declared range, but `bun.lock` stayed behind versions those ranges already admitted: `esbuild` 0.28.2, `postcss` 8.5.26, `picomatch` 4.0.7, `sharp` 0.35.4 (libvips 1.3.3), `js-yaml` 4.3.2, `ws` 8.21.3, `devalue` 5.9.2, `happy-dom` 20.12.2, `@cloudflare/workers-types` 5.20260903.1. Two are worth knowing about rather than just taking: `ws` 8.21.1 **lowers the `maxBufferedChunks` and `maxFragments` defaults** and counts empty fragments toward the limit, which is a behaviour change inside a patch and touches Zap's WebSocket surface; `picomatch` 4.0.5–4.0.7 are all matching-semantics fixes, so glob-driven config can shift.

  `astro` 7.2.9 → 7.2.10 is the one with deployed consequences. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. It is pinned to 7.2.10 rather than left to float: 7.3.0 and 7.3.1 clear the three-day soak but not the fourteen-day rule for a minor, so they wait.

  Two overrides were correcting themselves in the wrong direction and are fixed here. `undici` was pinned `^7.29.0` while `jsdom` 30 declares `undici ^8.9.0` and `unifont` 0.7.5 declares `^8.0.0` — a floor being used as a ceiling, holding both consumers a whole major below what they were written for and cutting the tree off from undici 8 security fixes. Raised to `^8.9.0` (resolves 8.10.1). Because top-level `miniflare` 4 pins undici at exactly 7.28.0 and the wrangler-nested miniflare 5 alpha pins 7.29.0, this was verified rather than assumed: type check, the full test suite, the Miniflare D1 tier, all four Worker builds, and a real `wrangler dev --local` boot of `osn-api` on workerd, which serves 200 on `/health`, `/.well-known/jwks.json` and `/` with no errors. `postcss` and `picomatch` were likewise below what `vite` 8.2.2 asks for (`^8.5.26` and `^4.0.5`), a floor gap opened by raising vite earlier in this stack.

  Also: the `protobufjs` override matched nothing in the lockfile and is removed, and `bunfig.toml`'s note on the removed `fast-uri` soak exclusion claimed the package "parses URIs on the request path via ajv", which is not true of this tree and would have mispriced exactly the decision this changeset had to make.

  One source change, in `cire/api/tests/index.test.ts`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` a required member of `Span`, so the test's `StubSpan` gains it, typed off the interface rather than restated so the next daily types release cannot drift it.

- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

- Updated dependencies [d96da64]
- Updated dependencies [00ed19f]
  - @shared/toast@0.1.3
  - @osn/client@2.13.8

## 1.10.4

### Patch Changes

- 853367f: Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Every package listed here sits on that chain. Build output is byte-identical.
- Updated dependencies [853367f]
  - @osn/client@2.13.7
  - @shared/toast@0.1.2

## 1.10.3

### Patch Changes

- Updated dependencies [423dbd5]
  - @osn/client@2.13.6

## 1.10.2

### Patch Changes

- 70ac0f3: Drop the unused `@testing-library/jest-dom` devDependency from every package that declared it but imports no matcher, now that `vite-plugin-solid` no longer injects its setup file. Guard the suppression markers in CI, and list the marker file under turbo's `globalDependencies` so an edit to it can no longer be served from cache.
- Updated dependencies [70ac0f3]
  - @osn/client@2.13.5
  - @shared/toast@0.1.1

## 1.10.1

### Patch Changes

- Updated dependencies [b2cdab1]
  - @osn/client@2.13.4

## 1.10.0

### Minor Changes

- 5159096: Remove the deprecated `bx()` identity function. Write `base:`-prefixed classes directly in source strings instead.

## 1.9.1

### Patch Changes

- Updated dependencies [e18a5e1]
  - @osn/client@2.13.3

## 1.9.0

### Minor Changes

- 3dfde85: Move `@osn/*` and `@pulse/web` off `solid-toast` and onto `@shared/toast`, and
  drop the dependency from the workspace.

  Call sites are unchanged — `toast.success(message)` / `toast.error(message)` —
  but each app now maps its own design tokens onto the package's `--toast-*`
  contract, so toasts are the surface of the app they appear in rather than the
  library's white pill. `@osn/ui` drops its `solid-toast` peer dependency for a
  workspace one, so consumers no longer have to supply the implementation
  themselves.

  Both apps alias the shadcn ramp (`--popover`, `--destructive`, `--border`,
  `--ring`) and add a success green and a warning amber per ramp, since neither had
  either token; every value clears 4.5:1 on its own ramp's `--popover`. Warning is a
  real amber rather than the muted ink it started as — a lab bench showed `warning`
  and `info` rendering identically, which leaned the whole distinction on the glyph
  shape alone.

  With this, `solid-toast` is gone from every `package.json` and from the lockfile.

### Patch Changes

- Updated dependencies [3ce5044]
  - @shared/toast@0.1.0

## 1.8.4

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

- Updated dependencies [587f561]
- Updated dependencies [c87ea88]
- Updated dependencies [9f1b272]
- Updated dependencies [1ddf9bb]
- Updated dependencies [04df26e]
  - @osn/client@2.13.2

## 1.8.3

### Patch Changes

- a45c14a: Restore passkey enrollment during registration, and stop the create-account
  dialog reappearing after sign-out.

  `Register` used to adopt the new session the moment the OTP was accepted, one
  step before the passkey ceremony. Adopting publishes a signed-in user to the
  whole app, and `@osn/social` acts on that: `AuthDialogs` renders each dialog
  with `open={props.showRegister && !session()}`, so the session arriving
  unmounted the registration dialog mid-flow. The passkey step never appeared and
  accounts were created with zero WebAuthn credentials — the exact thing the
  "every account has at least one passkey" invariant exists to prevent.

  The session is now parked in a local signal and adopted only after
  `passkeyRegisterComplete` succeeds. Nothing in the flow needed a published
  session anyway: enrollment authenticates with the access token returned by
  `/register/complete`, passed explicitly. A cancelled or failed ceremony now
  leaves the user signed out on the passkey step, able to try again, rather than
  signed in to a half-made account.

  Second fix, same area: a controlled `Dialog` never fires `onOpenChange` when its
  `open` prop flips on its own, so the `!session()` guard hid the sheet without
  ever clearing the shell's `showRegister` flag. Left set, that flag re-opened the
  create-account modal the next time the session went away — sign out, and there
  it was. `AuthDialogs` now clears both flags from `Register`'s `onSuccess` and
  from an effect on any arriving session, whatever its source (this flow, another
  tab, a cookie bootstrap).

## 1.8.2

### Patch Changes

- Updated dependencies [fd4c2f1]
  - @osn/client@2.13.1

## 1.8.1

### Patch Changes

- Updated dependencies [4e0509f]
  - @osn/client@2.13.0

## 1.8.0

### Minor Changes

- 6f743e7: Add a shared `UsernameInput` component (`@osn/ui/ui/username-input`) — a text
  field with a fixed "@" ahead of the box, wired to an optional debounced
  availability `status` (`checking | available | taken | invalid | error`). This
  replaces the near-identical hand-rolled "@" + status-message block that had
  been duplicated between `Register.tsx` and `CreateProfileForm.tsx`; both now
  consume the shared component.

## 1.7.8

### Patch Changes

- Updated dependencies [25ee66c]
  - @osn/client@2.12.2

## 1.7.7

### Patch Changes

- Updated dependencies [d5443a0]
  - @osn/client@2.12.1

## 1.7.6

### Patch Changes

- Updated dependencies [73c3c89]
  - @osn/client@2.12.0

## 1.7.5

### Patch Changes

- Updated dependencies [dea594b]
  - @osn/client@2.11.1

## 1.7.4

### Patch Changes

- Updated dependencies [94ab93e]
  - @osn/client@2.11.0

## 1.7.3

### Patch Changes

- Updated dependencies [60c58c0]
  - @osn/client@2.10.0

## 1.7.2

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

- Updated dependencies [46a301d]
  - @osn/client@2.9.0

## 1.7.1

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
  - @osn/client@2.8.1

## 1.7.0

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
  - @osn/client@2.8.0

## 1.6.1

### Patch Changes

- Updated dependencies [40100ad]
  - @osn/client@2.7.0

## 1.6.0

### Minor Changes

- 0953024: Wire recovery codes into the settings UI, and fix the generate call that could never succeed.

  `generateRecoveryCodes` in `@osn/client` posted an empty body and no step-up token, so `POST /recovery/generate` answered 403 `step_up_required` every time. It now forwards the token, and `RecoveryCodesView` runs the passkey/OTP ceremony that mints it — the same `StepUpDialog` flow `PasskeysView` uses.

  Binds the generate gate to a purpose (S-M1). `POST /recovery/generate` now requires a step-up token minted with `purpose: "recovery_generate"`, so a token from another ceremony — an email change, a passkey delete — cannot be replayed against the one action that destroys an account's whole existing set. `StepUpDialog` gained a `purpose` prop and `@osn/client` forwards it through both `/complete` routes; a purposeless token is refused, with no legacy fallback.

  Adds `GET /recovery/status`, which reports how many codes an account has left and when the set was minted. It carries counts only, never a code, so it needs no step-up — gating it would be circular, since the answer is what tells a user whether starting a ceremony is worth it. The view leads with it, and says outright when an account has no codes at all.

  `RecoveryCodesView` is now mounted in Settings → Security in `@osn/social` (it previously rendered nowhere).

### Patch Changes

- Updated dependencies [0953024]
  - @osn/client@2.6.0

## 1.5.2

### Patch Changes

- f951187: Astro 7 + vite 8 migration: `astro ^6.4.6 → ^7.1.1`, `@astrojs/solid-js ^6.0.1 → ^7.0.1` (all astro sites), `@astrojs/cloudflare ^13.7.0 → ^14.1.3` (guest site). Clears the three astro XSS advisories (GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2). Root `vite` override raised `^7.3.5 → ^8.0.13` (astro 7 requires vite 8) with workspace devDeps restored to `^8.0.13`, and the `esbuild` override floor raised `^0.25.0 → ^0.27.0`. `compressHTML: true` pinned in all astro configs to preserve Astro 6 whitespace output.

## 1.5.1

### Patch Changes

- Updated dependencies [e01206c]
  - @osn/client@2.5.1

## 1.5.0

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

### Patch Changes

- Updated dependencies [6b14961]
  - @osn/client@2.5.0

## 1.4.6

### Patch Changes

- Updated dependencies [f62784d]
  - @osn/client@2.4.0

## 1.4.5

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
  - @osn/client@2.3.4

## 1.4.4

### Patch Changes

- Updated dependencies [f4b9c6b]
  - @osn/client@2.3.3

## 1.4.3

### Patch Changes

- Updated dependencies [0a297de]
  - @osn/client@2.3.2

## 1.4.2

### Patch Changes

- c981dee: Fix organiser login loop: reset the Turnstile widget after every token-consuming
  auth call so a single-use token is never replayed.

  Once the production Turnstile sitekey + secret went live, `@osn/ui`'s `SignIn`
  identifier-bound passkey form gated `/login/passkey/begin` on a Turnstile token.
  Cloudflare tokens are **single-use**, and the component never retired the token
  after `/begin` redeemed it — Cloudflare only auto-refreshes on the ~300s expiry,
  not on consumption. So any retry (a cancelled WebAuthn ceremony, the wrong
  passkey, a transient network error) re-submitted the already-redeemed token, the
  server rejected it `timeout-or-duplicate` → `turnstile_failed`, and the user
  bounced back to the login screen. Loop.

  - `TurnstileWidget` now accepts an `onReady({ reset })` callback that hands the
    parent a bound `reset()` — it drops the stale token (`onToken(null)`) and asks
    Cloudflare for a fresh challenge.
  - `SignIn` and `Register` call `reset()` immediately after each begin/register
    call that redeems the token, so the next submit always carries a fresh,
    unconsumed token. Removes the stale "the widget auto-refreshes" assumption in
    `Register.resendCode` that had the same latent single-use bug.

  Regression tests: `SignIn` retries with a fresh token after a failed ceremony
  (never replays the redeemed one); `TurnstileWidget.onReady` reset drops the token
  and resets the widget instance.

## 1.4.1

### Patch Changes

- Updated dependencies [1dd9f6d]
  - @osn/client@2.3.1

## 1.4.0

### Minor Changes

- 47c83a6: `<PasskeysView>` / `<StepUpDialog>`: add a `passkeyOnly` mode and new-device help.

  - `<StepUpDialog>` gains a `passkeyOnly` prop. When set, the OTP ("email me a
    code") factor is suppressed entirely and the passkey ceremony auto-starts on
    mount, with a retry affordance on failure. This is for hosts where
    transactional email is degraded (e.g. an osn-api running with
    `OSN_EMAIL_OPTIONAL=true`) so the user is never offered a code that will never
    arrive. Every passkey-management gate accepts a passkey step-up, so the flow
    stays fully functional without email.
  - `<PasskeysView>` forwards `passkeyOnly` to its step-up dialog and now renders a
    collapsible **"Signing in somewhere new?"** help disclosure that explains the
    three real ways onto a device with no passkey yet (backed-up/synced passkey,
    password-manager cross-device QR, recovery code) — surfacing the existing
    cross-device path without building a new system.

  No server changes; the add/rename/delete passkey endpoints already accept a
  passkey step-up token.

## 1.3.0

### Minor Changes

- d81383d: Add Cloudflare Turnstile bot protection to the OSN auth surface (key-optional, fail-closed).

  New `@shared/turnstile` package exposes `createTurnstileVerifier(secret?)` — a key-optional, fail-closed siteverify helper. When the `TURNSTILE_SECRET_KEY` secret is **unset** the verifier is `null` and every gate is skipped (flows behave exactly as before — safe to merge before the widget exists). When **set**, it POSTs the token to Cloudflare's managed `siteverify` endpoint via `instrumentedFetch`, passing the caller's `cf-connecting-ip` as `remoteip`, and rejects on any missing / invalid / expired / duplicate (single-use) token or unreachable endpoint. The secret is never logged or returned to the client.

  - **`@osn/api`**: `/register/begin` and `/login/passkey/begin` are gated. The verifier is built once per isolate in `build-deps.ts` from `env.TURNSTILE_SECRET_KEY` and threaded through `createAuthRoutes`; a configured gate fails closed with `400 turnstile_failed`. New bounded metric `osn.auth.turnstile.rejected{endpoint}`.
  - **`@osn/client`**: `RegistrationClient.beginRegistration` and `LoginClient.passkeyBegin` accept an optional `turnstileToken`, sent on the begin call (omitted cleanly when absent — the no-Turnstile call shape is unchanged, and the silent conditional-UI passkey ceremony carries no token).
  - **`@osn/ui`**: new `TurnstileWidget` (Solid) renders Cloudflare's widget only when a `siteKey` prop is provided (lazy-loads `api.js`, `data-action="turnstile-spin-v1"`); `Register` + `SignIn` take an optional `turnstileSiteKey` prop and gate submit on a solved challenge. Omitted ⇒ no widget, no gate.

  The sitekey is public (embedded in client HTML at build time via `PUBLIC_TURNSTILE_SITEKEY`); the secret is a `wrangler secret` on osn-api. Both halves are optional and graceful, mirroring the maps-embed key and `OSN_EMAIL_OPTIONAL` precedents.

### Patch Changes

- Updated dependencies [d81383d]
  - @osn/client@2.3.0

## 1.2.0

### Minor Changes

- 8aeddf1: Organisers can now create a new OSN account directly from the cire login
  page, not just sign in. `SignInPanel` toggles between the `SignIn` and
  `Register` flows from `@osn/ui/auth`; a freshly-created account is signed
  in immediately and lands on the dashboard. `Register` gains an optional
  `onSuccess` callback (fired once the account exists and its first passkey
  is enrolled) so standalone login pages can own the post-signup redirect.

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

- Updated dependencies [04e0bf2]
  - @osn/client@2.2.1

## 1.1.2

### Patch Changes

- Updated dependencies [c3cca40]
  - @osn/client@2.2.0

## 1.1.1

### Patch Changes

- Updated dependencies [073238d]
  - @osn/client@2.1.1

## 1.1.0

### Minor Changes

- 1d68593: Let users add additional biometrics (passkeys) after registration. Registration already required enrolling a first passkey; Settings now exposes a Security tab with an "Add passkey" button that runs the step-up-gated WebAuthn registration ceremony, plus the existing list / rename / delete surface. `PasskeysClient` gains `registerBegin` / `registerComplete` so the Settings surface can call `/passkey/register/begin` + `/complete` directly.

### Patch Changes

- Updated dependencies [1d68593]
  - @osn/client@2.1.0

## 1.0.1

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

- Updated dependencies [31957b4]
- Updated dependencies [31957b4]
- Updated dependencies [31957b4]
  - @osn/client@2.0.1

## 1.0.0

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
  - @osn/client@2.0.0

## 0.11.0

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
  - @osn/client@1.1.0

## 0.10.1

### Patch Changes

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

- Updated dependencies [c04163d]
  - @osn/client@1.0.0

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

### Patch Changes

- Updated dependencies [811eda4]
  - @osn/client@0.10.0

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

### Patch Changes

- Updated dependencies [dc8c384]
  - @osn/client@0.9.0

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

### Patch Changes

- Updated dependencies [9459f5e]
  - @osn/client@0.8.0

## 0.7.4

### Patch Changes

- Updated dependencies [2d5cce9]
  - @osn/client@0.7.0

## 0.7.3

### Patch Changes

- Updated dependencies [2a7eb82]
  - @osn/client@0.6.0

## 0.7.2

### Patch Changes

- Updated dependencies [ac6a86c]
  - @osn/client@0.5.1

## 0.7.1

### Patch Changes

- Updated dependencies [e2e010e]
  - @osn/client@0.5.0

## 0.7.0

### Minor Changes

- e2f4c25: Add DropdownMenu component to @osn/ui; redesign Pulse header with full-width layout, expanding create-event button, and avatar dropdown menu

## 0.6.0

### Minor Changes

- d691034: Add 6-digit OTP input component with visual status states and fix login endpoints to return snake_case OAuth token format.

## 0.5.2

### Patch Changes

- 09a2a60: Add four-tier environment model (local/dev/staging/production). Local env gets debug log level and OTP codes printed to terminal; all other environments default to info. Disable SO_REUSEPORT on all servers so stale processes cause EADDRINUSE errors instead of silently intercepting requests. Add email validation message to registration form. Remove Vite devtools plugin.

## 0.5.1

### Patch Changes

- aa256af: Inline base: variant prefixes for Tailwind v4 JIT compatibility; add cursor-pointer to Button; deprecate bx(). Add @source directive for UI library scanning; wrap auth forms in Dialog modals with mutual exclusion.

## 0.5.0

### Minor Changes

- 33c6ba6: Multi-account P5: Profile UI components

  Add ProfileSwitcher (popover with profile list, switch, delete, create), CreateProfileForm, and ProfileOnboarding components to @osn/ui. Integrate ProfileSwitcher into Pulse event list header and ProfileOnboarding into Pulse settings page.

## 0.4.2

### Patch Changes

- Updated dependencies [fcd8e8f]
  - @osn/client@0.4.0

## 0.4.1

### Patch Changes

- Updated dependencies [f2fbc2a]
  - @osn/client@0.3.2

## 0.4.0

### Minor Changes

- 7030545: Migrate UI components to Zaidan (shadcn-style component library for SolidJS)

  Adds Kobalte-backed headless UI primitives (Button, Input, Label, Card, Badge, Dialog, Popover, Tabs, RadioGroup, Checkbox, Textarea, Avatar) to @osn/ui as the shared design system. Replaces inline Tailwind class patterns across both @osn/ui auth components and @pulse/app with these reusable primitives.

## 0.3.1

### Patch Changes

- 5520d90: Rename all "user" data structure references to "profile" terminology — User→Profile, PublicUser→PublicProfile, LoginUser→LoginProfile, PulseUser→PulseProfile. Login wire format key renamed from `user` to `profile`. "User" now exclusively means the actual person, never a data structure.
- Updated dependencies [5520d90]
  - @osn/client@0.3.1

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

### Patch Changes

- Updated dependencies [f5c1780]
  - @osn/client@0.3.0

## 0.2.2

### Patch Changes

- 098fd01: Upgrade vite from v6 to v8 with devtools, bump astro to 6.1.5

## 0.2.1

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).
- Updated dependencies [8732b5a]
  - @osn/client@0.2.1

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

- 97f35e5: Fix Register form showing "1–30 chars…" format error when the OSN handle availability check fails for network/server reasons. The local regex check already runs before the fetch, so any thrown error from `checkHandle` is by definition not a format problem; it now surfaces as a distinct "Couldn't check availability — try again" message instead of misleadingly blaming the user's input.
- 97f35e5: Restructure the monorepo by domain. Top-level directories are now `osn/`, `pulse/`, and `shared/`, with matching workspace prefixes (`@osn/*`, `@pulse/*`, `@shared/*`). Key renames:

  - `@osn/osn` (apps/osn) → `@osn/app` (osn/app)
  - `@osn/pulse` (apps/pulse) → `@pulse/app` (pulse/app)
  - `@osn/api` (packages/api) → `@pulse/api` (pulse/api) — this package has always been Pulse's events server, the `@osn/` prefix was misleading
  - `@utils/db` → `@shared/db-utils`
  - `@osn/typescript-config` → `@shared/typescript-config`

  `@osn/core` remains unchanged as the OSN identity library consumed by `@osn/app`. The prefix rule going forward: `@osn/*` = identity stack, `@pulse/*` = events stack, `@shared/*` = cross-cutting utilities.

- Updated dependencies [97f35e5]
- Updated dependencies [97f35e5]
  - @osn/client@0.2.0
