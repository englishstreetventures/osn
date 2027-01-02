# @osn/pulse

## 0.26.47

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11

## 0.26.46

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @pulse/api@0.31.28
  - @shared/rp-auth@0.3.9
  - @shared/toast@0.4.5
  - @shared/ui@0.31.10

## 0.26.45

### Patch Changes

- @pulse/api@0.31.27

## 0.26.44

### Patch Changes

- Updated dependencies [fa7d111]
  - @pulse/api@0.31.26

## 0.26.43

### Patch Changes

- @pulse/api@0.31.25

## 0.26.42

### Patch Changes

- @pulse/api@0.31.24

## 0.26.41

### Patch Changes

- Updated dependencies [0a38e98]
  - @shared/rp-auth@0.3.8

## 0.26.40

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9

## 0.26.39

### Patch Changes

- Updated dependencies [b27eb5c]
  - @shared/ui@0.31.8

## 0.26.38

### Patch Changes

- @shared/rp-auth@0.3.7
  - @shared/ui@0.31.7
  - @pulse/api@0.31.23

## 0.26.37

### Patch Changes

- Updated dependencies [1146287]
  - @pulse/api@0.31.22

## 0.26.36

### Patch Changes

- @pulse/api@0.31.21

## 0.26.35

### Patch Changes

- @pulse/api@0.31.20

## 0.26.34

### Patch Changes

- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7

## 0.26.33

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6

## 0.26.32

### Patch Changes

- Updated dependencies [c0655ac]
  - @shared/ui@0.31.5

## 0.26.31

### Patch Changes

- Updated dependencies [7de8190]
  - @shared/rp-auth@0.3.6
  - @pulse/api@0.31.19

## 0.26.30

### Patch Changes

- Updated dependencies [4e8dda3]
  - @shared/toast@0.4.4

## 0.26.29

### Patch Changes

- @pulse/api@0.31.18

## 0.26.28

### Patch Changes

- @pulse/api@0.31.17

## 0.26.27

### Patch Changes

- @shared/design-tokens@0.14.1
  - @shared/ui@0.31.4

## 0.26.26

### Patch Changes

- @pulse/api@0.31.16

## 0.26.25

### Patch Changes

- Updated dependencies [ddb81e3]
  - @shared/design-tokens@0.14.0
  - @shared/ui@0.31.4

## 0.26.24

### Patch Changes

- @pulse/api@0.31.15

## 0.26.23

### Patch Changes

- @pulse/api@0.31.14

## 0.26.22

### Patch Changes

- Updated dependencies [9acb191]
  - @shared/rp-auth@0.3.5

## 0.26.21

### Patch Changes

- Updated dependencies [341325e]
  - @shared/design-tokens@0.13.1
  - @pulse/api@0.31.13
  - @shared/ui@0.31.3

## 0.26.20

### Patch Changes

- @pulse/api@0.31.12

## 0.26.19

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3

## 0.26.18

### Patch Changes

- Updated dependencies [7722c87]
  - @shared/ui@0.31.2

## 0.26.17

### Patch Changes

- @shared/rp-auth@0.3.4
  - @shared/ui@0.31.1
  - @pulse/api@0.31.11

## 0.26.16

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @pulse/api@0.31.10
  - @shared/rp-auth@0.3.3

## 0.26.15

### Patch Changes

- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @shared/ui@0.31.1

## 0.26.14

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0

## 0.26.13

### Patch Changes

- @pulse/api@0.31.9

## 0.26.12

### Patch Changes

- Updated dependencies [7b60479]
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.26.11

### Patch Changes

- Updated dependencies [c231d41]
  - @pulse/api@0.31.8

## 0.26.10

### Patch Changes

- @pulse/api@0.31.7

## 0.26.9

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0

## 0.26.8

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/rp-auth@0.3.2
  - @shared/ui@0.29.2
  - @pulse/api@0.31.6

## 0.26.7

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @pulse/api@0.31.5
  - @shared/rp-auth@0.3.1
  - @shared/toast@0.4.3
  - @shared/ui@0.29.1

## 0.26.6

### Patch Changes

- Updated dependencies [bf774ad]
  - @pulse/api@0.31.4

## 0.26.5

### Patch Changes

- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7

## 0.26.4

### Patch Changes

- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @shared/toast@0.4.2
  - @shared/design-tokens@0.12.6

## 0.26.3

### Patch Changes

- @pulse/api@0.31.3

## 0.26.2

### Patch Changes

- @pulse/api@0.31.2

## 0.26.1

### Patch Changes

- @pulse/api@0.31.1

## 0.26.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- Updated dependencies [8890164]
  - @pulse/api@0.31.0

## 0.25.7

### Patch Changes

- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @shared/ui@0.27.0

## 0.25.6

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.
- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5
  - @shared/toast@0.4.1

## 0.25.5

### Patch Changes

- @pulse/api@0.30.34

## 0.25.4

### Patch Changes

- @pulse/api@0.30.33

## 0.25.3

### Patch Changes

- Updated dependencies [4924f5b]
  - @pulse/api@0.30.32

## 0.25.2

### Patch Changes

- @pulse/api@0.30.31

## 0.25.1

### Patch Changes

- 973346b: The share sheet's motion test holds its first frame on the first `transform` or `opacity` transition it starts as it opens, since the sheet runs no keyframes.
- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @shared/ui@0.25.1

## 0.25.0

### Minor Changes

- d2a9e58: Pulse's web app runs on Solid 2 and `@solidjs/router` 2, built by `@solidjs/vite-plugin` in start mode with no server render, in place of SolidStart. The routes are the same ten pages, as one `createRouter` table with intent preloading; links are plain `<a>` elements the router claims, and every path still serves the app shell. Each page loads inside its own `Loading`, so the header draws while a page's code arrives. Reads that were `createResource` go through a small `createRead` helper, which reads nothing when its source re-runs to the same value and never serves one source's value after a failed read for another. Each page draws one state from its read: Explore and the calendar keep their list on screen while they reread after a change, and no shared `Suspense` blanks the page; Explore's "Failed to load events." line now shows when the feed cannot be read; the event, series and venue pages draw a "Couldn't load this …" line when their read fails, and the loading line rather than the last record while another one is read; the series tabs and the guest list never show another tab's rows while a tab is read. The E2E support for the Explore screenshots hides no dev toolbar: start mode draws none.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`. Routed tests mount their pages with `renderAt` from `@tools/solid-testing/router` in place of a hand-built `MemoryRouter`. The `/welcome` page's comment now says what the page does for a visitor who is not signed in: it asks them to sign in.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @shared/ui@0.25.0
  - @shared/toast@0.4.0
  - @shared/rp-auth@0.3.0
  - @pulse/api@0.30.30
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3

## 0.24.154

### Patch Changes

- 417840d: Pulse: while another profile of the account still uses Pulse, one profile's leave keeps the account's Pulse enrolment at osn-api and the account's onboarding. Only the account's last profile to leave asks `left`, and only its hard delete removes the onboarding row. A leave records its profile's account mapping; a profile Pulse maps while the last ask is `left` asks `joined`; a `left` ask still standing at the last leave's hard delete becomes a `joined` ask when another profile uses Pulse. The web onboarding flag now holds the profile id it was set for.
- Updated dependencies [417840d]
  - @pulse/api@0.30.30

## 0.24.153

### Patch Changes

- @pulse/api@0.30.29

## 0.24.152

### Patch Changes

- @pulse/api@0.30.28

## 0.24.151

### Patch Changes

- 358527e: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [358527e]
- Updated dependencies [b7848e3]
  - @pulse/api@0.30.27
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3
  - @shared/rp-auth@0.2.19
  - @shared/toast@0.3.20
  - @shared/ui@0.24.3

## 0.24.150

### Patch Changes

- @pulse/api@0.30.26

## 0.24.149

### Patch Changes

- Updated dependencies [d312452]
  - @pulse/api@0.30.25

## 0.24.148

### Patch Changes

- @pulse/api@0.30.24

## 0.24.147

### Patch Changes

- Updated dependencies [b8fc677]
  - @pulse/api@0.30.23

## 0.24.146

### Patch Changes

- Updated dependencies [bffe977]
  - @pulse/api@0.30.22

## 0.24.145

### Patch Changes

- @pulse/api@0.30.21

## 0.24.144

### Patch Changes

- @pulse/api@0.30.20

## 0.24.143

### Patch Changes

- 71ab7b9: Drop `@vitest/coverage-istanbul` and the unit project's `coverage` block. Vitest reads `coverage` only from the root `test` block, so the provider never loaded and no script or CI step asked for coverage. In `@pulse/web`, also delete the unit project's `dangerouslyIgnoreUnhandledErrors`, which Vitest likewise reads only from the root config.

## 0.24.142

### Patch Changes

- Updated dependencies [8197309]
  - @pulse/api@0.30.19

## 0.24.141

### Patch Changes

- Updated dependencies [895adb0]
  - @pulse/api@0.30.18

## 0.24.140

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @pulse/api@0.30.17
  - @shared/design-tokens@0.12.2
  - @shared/legal@0.2.2
  - @shared/rp-auth@0.2.18
  - @shared/toast@0.3.19
  - @shared/ui@0.24.2

## 0.24.139

### Patch Changes

- Updated dependencies [20d219a]
  - @pulse/api@0.30.16

## 0.24.138

### Patch Changes

- Updated dependencies [c621f31]
  - @pulse/api@0.30.15

## 0.24.137

### Patch Changes

- @pulse/api@0.30.14

## 0.24.136

### Patch Changes

- @pulse/api@0.30.13

## 0.24.135

### Patch Changes

- @pulse/api@0.30.12

## 0.24.134

### Patch Changes

- @pulse/api@0.30.11

## 0.24.133

### Patch Changes

- Updated dependencies [da2ce98]
  - @pulse/api@0.30.10

## 0.24.132

### Patch Changes

- 52aafb0: Toasts draw their tone marks and close cross as inline SVG, not font characters. Success, error and info stand on a filled disc in the tone's colour with a check, a cross or an "i" cut out of it; warning on a filled triangle with an "!"; loading is a faint ring with an arc turning about its own centre. Each mark is 1.15em and sits centred on the message's first line. Two new names, `--toast-mark-warn` and `--toast-mark-warn-ink`, let an app give warning's triangle its own fill and paint its "!": Musubi and Pulse set an amber fill with a dark "!" in their light themes.
- Updated dependencies [52aafb0]
  - @shared/toast@0.3.18

## 0.24.131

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
  - @pulse/api@0.30.9
  - @shared/design-tokens@0.12.1
  - @shared/legal@0.2.1
  - @shared/rp-auth@0.2.17
  - @shared/toast@0.3.17
  - @shared/ui@0.24.1

## 0.24.130

### Patch Changes

- Updated dependencies [943535d]
  - @shared/ui@0.24.0

## 0.24.129

### Patch Changes

- bbff448: Every copy action leads its words with one copy glyph. `@shared/ui` adds `CopyGlyph` (`@shared/ui/ui/copy-glyph`): lucide's `copy` at 14px and a 1.75 stroke, hidden from assistive technology, in the control's own ink or, with `tone="tertiary"`, the resting-icon ink. `@osn/auth-ui`'s two Copy buttons (recovery codes, setup key) lead with it in Musubi's resting-icon ink; pulse's share sheet leads Copy link with it, and its destinations fade their colours without their focus outline. Musubi's browser tests hold the glyph on both Copy buttons; the lab shows it under `shared/ui/display`.
- Updated dependencies [bbff448]
  - @shared/ui@0.23.0

## 0.24.128

### Patch Changes

- Updated dependencies [7bf6464]
- Updated dependencies [9abc079]
  - @shared/ui@0.22.0

## 0.24.127

### Patch Changes

- Updated dependencies [db00a32]
  - @shared/ui@0.21.0

## 0.24.126

### Patch Changes

- @pulse/api@0.30.8

## 0.24.125

### Patch Changes

- 9103e4a: Tests that polled a spy with `vi.waitFor` now await a promise the mock resolves when it is called, then check the call count once: `RecoveryCodesPrompt` (whose two quiet cases now settle the status answer before checking the prompt is absent), `OnboardingGate` and `RecoveryLoginForm`. No shipped code changes.

## 0.24.124

### Patch Changes

- @pulse/api@0.30.7

## 0.24.123

### Patch Changes

- @pulse/api@0.30.6

## 0.24.122

### Patch Changes

- Updated dependencies [e265f5d]
  - @shared/legal@0.2.0

## 0.24.121

### Patch Changes

- @pulse/api@0.30.5

## 0.24.120

### Patch Changes

- @pulse/api@0.30.4

## 0.24.119

### Patch Changes

- ce260f9: Pulse's terms say that a change that matters is emailed, before it takes effect, to the address of the Musubi account a person uses Pulse with.

## 0.24.118

### Patch Changes

- @pulse/api@0.30.3

## 0.24.117

### Patch Changes

- Updated dependencies [b378067]
  - @shared/design-tokens@0.12.0
  - @shared/ui@0.20.2

## 0.24.116

### Patch Changes

- @pulse/api@0.30.2

## 0.24.115

### Patch Changes

- Updated dependencies [9aab460]
  - @shared/ui@0.20.1

## 0.24.114

### Patch Changes

- Updated dependencies [8235ebd]
  - @pulse/api@0.30.1

## 0.24.113

### Patch Changes

- Updated dependencies [1bf7502]
  - @pulse/api@0.30.0

## 0.24.112

### Patch Changes

- Updated dependencies [ca94e62]
  - @shared/ui@0.20.0

## 0.24.111

### Patch Changes

- @pulse/api@0.29.16

## 0.24.110

### Patch Changes

- @pulse/api@0.29.15

## 0.24.109

### Patch Changes

- @pulse/api@0.29.14

## 0.24.108

### Patch Changes

- @pulse/api@0.29.13

## 0.24.107

### Patch Changes

- @pulse/api@0.29.12

## 0.24.106

### Patch Changes

- Updated dependencies [c4bd23e]
  - @shared/ui@0.19.1

## 0.24.105

### Patch Changes

- Updated dependencies [358e73f]
  - @pulse/api@0.29.11

## 0.24.104

### Patch Changes

- 057f124: A long `Dialog` keeps its title in view. The panel, sheet or card, is capped at 85% of the window at every width and scrolls; `DialogHeader` sticks to its top with no line under it, and a 16px fade from `--ui-surface` comes in under it over the first 16px of scroll on a CSS scroll timeline, the same under reduced motion, since it moves nothing. A browser without scroll timelines keeps the hairline. The panel's scroll padding follows the header's height, so a field reached with Shift+Tab arrives with its label clear of the header and the fade; a header taller than a third of the panel stops sticking; and focus the trap wraps onto a control out of view scrolls the panel to show it. Pulse's guest list takes the shared cap in place of its own. `tokens.css` adds `scroll-edge-timeline` and `scroll-edge-fade`. Musubi, `@osn/auth-ui` and pulse record it in their `DESIGN.md`; the lab adds a `DialogScrollEdge` story.
- Updated dependencies [057f124]
  - @shared/ui@0.19.0
  - @shared/design-tokens@0.11.0

## 0.24.103

### Patch Changes

- @pulse/api@0.29.10

## 0.24.102

### Patch Changes

- @pulse/api@0.29.9

## 0.24.101

### Patch Changes

- 6612006: The operator record has two mailboxes, `privacyEmail` and `supportEmail`, in place of `contactEmail`, names New South Wales as the governing law, and drops `merchantOfRecord` and `accountDataRetention`. `IDENTITY_FIELD_NAMES` lists the fields every page's draft banner covers. Musubi's and Pulse's terms add a minimum age of 13 (or the higher age a country sets), an AUD 100 liability cap and New South Wales courts, and point at the account terms without saying when a reader accepted them. Musubi's privacy notice says what the sign-up date-of-birth check and the email-verification lookup send, and who sends it. Pulse's pages call the reader's account a Musubi account. The Musubi site's notice says the site serves its own fonts, and its terms say the source code is ours. `Register` takes a required `legal` prop (`termsHref`, `privacyHref`), and its details step says "By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice.", each linked to the host's page in a tab of its own; Musubi passes `/terms` and `/privacy`.
- Updated dependencies [6612006]
  - @shared/legal@0.1.0

## 0.24.100

### Patch Changes

- @pulse/api@0.29.8

## 0.24.99

### Patch Changes

- Updated dependencies [2aca4d6]
  - @pulse/api@0.29.7

## 0.24.98

### Patch Changes

- 9ea44d7: The privacy notices and terms say what deleting a Musubi account does: it is deleted once 7 days have passed, usually within a day of the date shown, and can be kept until then by signing in and choosing Keep my account; its handles are held for 30 days by a keyed hash; each app deletes what it holds except what others still rely on. Musubi's notice and terms name only what Settings can do (download your data, disconnect an app, delete your account), and a test fails when either names an action Settings has no control for. A Cire wedding deleted with the account is said to wait for any payment still settling. Pulse's notice says what happens to RSVPs and hosted events. The two marketing sites say where an account is deleted, and links inside the Musubi marketing site's legal text are underlined.

## 0.24.97

### Patch Changes

- 1806e46: Cut unit tests whose behaviour a named E2E step or another test was seen to catch under a mutation, and delete the unused `EventList` and `EventCard` components and the unused tab helpers.

## 0.24.96

### Patch Changes

- db8c428: `Checkbox`, `RadioGroup` and `Switch` draw on one rule: the control sits on its words' first line whatever their length, 8px from them, at prose leading; a chosen radio's 8px dot sits in the centre of its 16px circle; options are 8px apart in a column and 16px in a row; keyboard focus is the house outline, 2px off. `align` is gone (every control sits on the first line). `RadioGroup` and `Checkbox` take `touch`: below `md` each row is a 44px target and the space between options stays even, with nothing around it moving. `RadioGroupItem` takes a `description`. Musubi's deletion flow and the recovery-codes box use `touch` in place of their own row classes; Pulse's attendance setting puts each option's line under its words, and Pulse maps `--ui-choice-edge` to its `--subtle`, so an unchosen radio's edge clears 3:1 (it was 1.10–1.31:1 on `--input`, an edge nobody could see on a dark card); Pulse's and Musubi's contract tests hold the choice edge at 3:1 on every ground in both themes.
- Updated dependencies [db8c428]
- Updated dependencies [db8c428]
  - @shared/ui@0.18.0
  - @shared/design-tokens@0.10.0
  - @pulse/api@0.29.6

## 0.24.95

### Patch Changes

- @pulse/api@0.29.5

## 0.24.94

### Patch Changes

- Updated dependencies [f040da3]
  - @shared/design-tokens@0.9.1
  - @shared/rp-auth@0.2.16
  - @shared/toast@0.3.16
  - @pulse/api@0.29.4
  - @shared/ui@0.17.1

## 0.24.93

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
  - @pulse/api@0.29.3

## 0.24.92

### Patch Changes

- Updated dependencies [7b90b0c]
  - @shared/ui@0.17.1

## 0.24.91

### Patch Changes

- @pulse/api@0.29.2

## 0.24.90

### Patch Changes

- @pulse/api@0.29.1

## 0.24.89

### Patch Changes

- da04fab: A `Dialog` sheet slides. Below `md`, `DialogContent presentation="sheet"` rises from its own height below the bottom edge over `--ui-dur-slow` and falls back over `--ui-dur-base`, both on the new `--ui-ease-sheet` token (`cubic-bezier(0.32, 0.72, 0, 1)`), at full opacity and unscaled, with its scrim fading on the same pace; closed part-way up or reopened part-way down it turns round from where it is. It moves by CSS transitions through two new utilities, `animate-sheet-in` and `animate-sheet-out`, beside two keyframes that move nothing and tell Kobalte how long to keep a closing sheet mounted. Under reduced motion it does not slide: it fades in and out with its scrim, in place, on the same pace and curve, with no transform on any frame; a new `sheet-hidden` utility holds where a sheet starts and ends, its own height below the edge or, under reduced motion, in place and transparent. At `md` and up, and with `presentation="centred"`, nothing changes. `DialogOverlay` takes the same optional `presentation`. Every sheet changes with it: Musubi's dialogs below `md`, `@osn/auth-ui`'s step-up, "Generate a new set?" and "Create a new profile", and pulse's share sheet. Musubi's, pulse's and `@osn/auth-ui`'s design documents say so; the lab adds a `DialogSheetSlide` story and lists the new curve.
- Updated dependencies [da04fab]
  - @shared/design-tokens@0.9.0
  - @shared/ui@0.17.0

## 0.24.88

### Patch Changes

- Updated dependencies [582649a]
  - @pulse/api@0.29.0

## 0.24.87

### Patch Changes

- @pulse/api@0.28.25

## 0.24.86

### Patch Changes

- @pulse/api@0.28.24

## 0.24.85

### Patch Changes

- Updated dependencies [c34015f]
  - @pulse/api@0.28.23

## 0.24.84

### Patch Changes

- @pulse/api@0.28.22

## 0.24.83

### Patch Changes

- Updated dependencies [ed7813d]
  - @shared/ui@0.16.0

## 0.24.82

### Patch Changes

- @pulse/api@0.28.21

## 0.24.81

### Patch Changes

- Updated dependencies [90c891b]
  - @shared/design-tokens@0.8.0
  - @shared/ui@0.15.3

## 0.24.80

### Patch Changes

- @pulse/api@0.28.20

## 0.24.79

### Patch Changes

- Updated dependencies [d60b6ce]
  - @shared/toast@0.3.15

## 0.24.78

### Patch Changes

- Updated dependencies [6dd5ff4]
  - @shared/ui@0.15.2

## 0.24.77

### Patch Changes

- Updated dependencies [8397b84]
  - @shared/toast@0.3.14

## 0.24.76

### Patch Changes

- Updated dependencies [2035748]
- Updated dependencies [2035748]
  - @shared/design-tokens@0.7.0
  - @shared/ui@0.15.1

## 0.24.75

### Patch Changes

- Updated dependencies [9a86d64]
- Updated dependencies [e275448]
  - @shared/ui@0.15.0

## 0.24.74

### Patch Changes

- 5bc7db4: `DialogTitle` reads its weight from the design-token contract's title-weight role, `--ui-weight-title`, through the utility `font-ui-title`, as `Badge` does, and falls back to 600, the `font-semibold` it carried before. The token's comments in `tokens.css` and `index.ts` name both parts that read it. No app maps the token, so pulse's three dialogs, Musubi's and the auth views draw their titles exactly as before; a snapshot of the title's computed style written before the change still passes, and pulse's browser tests check 600 under pulse's own stylesheet. An app whose house style stops at 500 maps the token once instead of passing a class to each title.

  An app that wants its overlays to fade without scaling sets `--ui-scale-enter` and `--ui-scale-exit` to 1. Every Kobalte overlay then changes only its opacity; `Modal`'s exit scale stops too, while its rise and sink stay, and its entry keeps its own `scale(0.98)`, so it still grows as it opens. No component changed for this: the browser tests now prove it, and the design-token wiki page describes it. Default motion is unchanged.

- Updated dependencies [5bc7db4]
- Updated dependencies [5684587]
  - @shared/design-tokens@0.6.1
  - @shared/ui@0.14.0

## 0.24.73

### Patch Changes

- @pulse/api@0.28.19

## 0.24.72

### Patch Changes

- @pulse/api@0.28.18

## 0.24.71

### Patch Changes

- @pulse/api@0.28.17

## 0.24.70

### Patch Changes

- 3c0e6f5: An explore event card that is not featured shows its time, title, venue, host and footer whole on a phone. Below 768px its media column is 112px instead of 180px, and the live tag inside it reads "Live"; from 768px up the media column and the live tag are as before. At every width the time, venue and host lines wrap instead of running past the card, the time keeps its AM or PM on the same line, the venue and neighbourhood read as one line of text with a `·` between them in place of the drawn dot, each `·` stays with the word before it so no line starts with one, the clock, pin and avatar sit on their line's first line, and the footer wraps with the status kept flush right. The title still stops at two lines with an ellipsis.

## 0.24.69

### Patch Changes

- @pulse/api@0.28.16

## 0.24.68

### Patch Changes

- @pulse/api@0.28.15

## 0.24.67

### Patch Changes

- 2c2906f: A title weight in the token contract, and `Badge` reads it.

  - `@shared/design-tokens`: new role token `--ui-weight-title`, the weight a shared part sets a short title or a tag in, read through the utility `font-ui-title` (`--font-weight-ui-title` in `@theme inline`). It falls back to 600. `CONTRACT_SCALAR_TOKENS.fontWeight` lists it, and the agrees test fails if `tokens.css` does not alias it. The README's contract table gains it, with the `field` and `sheet` radius roles it was missing.
  - `@shared/ui`: `Badge`'s label reads `font-ui-title` in place of `font-semibold`, so an app sets its weight once with `--ui-weight-title`. No app maps it, so every badge still draws at 600. `Badge`'s props refuse `innerHTML`, `innerText` and `textContent` (`SafeProps`). `Badge` carries no focus classes: a label takes no focus, so it draws no ring and removes no outline. A frozen snapshot of the unmapped badge's computed style, written before the change, holds pulse's look.
  - `@tools/lab`: `Badges` shows both treatments and gains a treatment control; new `BadgeWeights` shows every badge unmapped and under `--ui-weight-title: 500`, captioned with the computed weight. The theming story's unmapped column also clears the weight token.
  - `@pulse/web`: the token-contract browser test checks pulse's three badges compute 600 under its own stylesheet.

- Updated dependencies [2c2906f]
- Updated dependencies [3424e05]
- Updated dependencies [ae53236]
  - @shared/design-tokens@0.6.0
  - @shared/ui@0.13.0

## 0.24.66

### Patch Changes

- b0971b3: The explore page fits a phone with no sideways scroll. Below 768px the header's brand row wraps to three lines (brand and actions, the search from gutter to gutter, then the tabs) and scrolls with the page instead of pinning; the hero's stats sit under the headline; the gutters are 16px; and the create form's start and end times stack. From 768px up the row stays one line, and the search grows to its 360px cap, gives way first when the row is short, and ends a cut placeholder in an ellipsis. The search field gains an accessible name and shows focus with a 2px outline in `--ui-focus`, which forced-colours mode keeps; its unbound ⌘K hint is gone. The active tab carries `aria-current="page"`, and its underline is the ember (`--pulse-accent-strong`), which clears 3:1 on the light background. The greeting's date wraps on a narrow phone with its separator, and "View all" keeps its chevron on its line. The header's tabs and search box fade only their colours, so the focus mark shows at once, and the brand mark's and live dots' pulses hold still under reduced motion.

## 0.24.65

### Patch Changes

- Updated dependencies [3abdb2b]
- Updated dependencies [bceeafe]
- Updated dependencies [4ce452e]
  - @shared/ui@0.12.0

## 0.24.64

### Patch Changes

- Updated dependencies [e71aee5]
  - @shared/design-tokens@0.5.0
  - @shared/ui@0.11.1

## 0.24.63

### Patch Changes

- f2c7a76: Every written motion value left in these packages states its reason, so `house/no-literal-motion` and `scripts/check-motion-literals.ts` pass: `Modal`'s keyword easings, the toast's curves and spinner, pulse's onboarding rings, pin and their staggers, its live and brand pulses, and the landing sites' hovers and reveals, which have no motion tokens. Pulse's own motion now reads the token of its job: the calendar's reminder buttons, the onboarding chips and the explore card lift on `--ui-dur-fast` (120ms), the onboarding step and the header's "Create new event" button and label on `--ui-dur-base` (200ms), and the onboarding progress fill on `--ui-dur-slow`, all on `--ui-ease-out`. The explore card animates `border-color`, `translate` and `box-shadow` by name rather than `transition-all`.
- Updated dependencies [f2c7a76]
  - @shared/ui@0.11.1
  - @shared/toast@0.3.13

## 0.24.62

### Patch Changes

- Updated dependencies [d3fe597]
  - @shared/design-tokens@0.4.0
  - @shared/ui@0.11.0

## 0.24.61

### Patch Changes

- @pulse/api@0.28.14

## 0.24.60

### Patch Changes

- Updated dependencies [c687234]
  - @pulse/api@0.28.13

## 0.24.59

### Patch Changes

- 3a4615b: Docs now describe the code as it stands. `musubi/social/DESIGN.md` says ghost and link buttons are pills, default button labels are 14px, and success and warn are allowed within named uses with their contrast measured; it adds focus, motion, the token contract and how Musubi hosts `@osn/auth-ui`, and lists where the code does not meet a rule yet. A new `osn/auth-ui/DESIGN.md` states the `ui-*` contract the package is held to and how its views stand against it, focus included. The `@pulse/web` README names its one backend, the two ways the app reaches it, the third parties the browser calls, and its OIDC sign-in. No source changes; Musubi's token-contract browser test now holds the default Button label at 14px.

## 0.24.58

### Patch Changes

- 6c81633: A browser test checks that the app's stylesheet keeps `Button`'s keyboard-focus outline in a contrast theme (forced colours). `@musubi/social`'s `typecheck` also checks its tests. No runtime change.
- Updated dependencies [6c81633]
  - @shared/ui@0.10.3

## 0.24.57

### Patch Changes

- f860728: Stop exporting symbols used only inside their own file, drop re-exports nothing imports, and delete declarations nothing reads. No behaviour changes.
- Updated dependencies [f860728]
  - @pulse/api@0.28.12

## 0.24.56

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.
- Updated dependencies [6dbdb99]
  - @pulse/api@0.28.11
  - @shared/toast@0.3.12
  - @shared/ui@0.10.2

## 0.24.55

### Patch Changes

- Updated dependencies [08d9eaf]
  - @pulse/api@0.28.10

## 0.24.54

### Patch Changes

- @pulse/api@0.28.9

## 0.24.53

### Patch Changes

- @pulse/api@0.28.8

## 0.24.52

### Patch Changes

- Updated dependencies [5be7d49]
  - @shared/ui@0.10.1

## 0.24.51

### Patch Changes

- Updated dependencies [770d7c8]
- Updated dependencies [3507ec6]
  - @shared/ui@0.10.0

## 0.24.50

### Patch Changes

- Updated dependencies [d158559]
  - @shared/ui@0.9.0

## 0.24.49

### Patch Changes

- Updated dependencies [7dc0fd8]
- Updated dependencies [db781eb]
- Updated dependencies [f6a7516]
  - @shared/ui@0.8.0

## 0.24.48

### Patch Changes

- Updated dependencies [94a7824]
  - @shared/design-tokens@0.3.9
  - @shared/ui@0.7.5

## 0.24.47

### Patch Changes

- b204d58: The event page shows no RSVP buttons on a cancelled event, and says RSVPs are closed instead.
- Updated dependencies [b204d58]
  - @pulse/api@0.28.7

## 0.24.46

### Patch Changes

- @pulse/api@0.28.6

## 0.24.45

### Patch Changes

- @pulse/api@0.28.5

## 0.24.44

### Patch Changes

- Updated dependencies [1eda358]
- Updated dependencies [1eda358]
  - @pulse/api@0.28.4

## 0.24.43

### Patch Changes

- Updated dependencies [dfae4a2]
  - @pulse/api@0.28.3

## 0.24.42

### Patch Changes

- cca20c1: Move `playwright` from 1.62.1 to 1.64.1. The browser-test tier now runs on
  Chromium 156.0.8078.4 (revision 1248), the same build the E2E suite drives.
- Updated dependencies [cca20c1]
  - @shared/ui@0.7.4

## 0.24.41

### Patch Changes

- a9123b5: Move `@solidjs/router` from 1.0.0 to 1.0.1, now past the install's minimum
  release age.

## 0.24.40

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.
- Updated dependencies [a471666]
  - @shared/rp-auth@0.2.15
  - @shared/toast@0.3.11
  - @shared/ui@0.7.3

## 0.24.39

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
  - @pulse/api@0.28.2
  - @shared/design-tokens@0.3.8
  - @shared/legal@0.0.9
  - @shared/rp-auth@0.2.14
  - @shared/toast@0.3.10
  - @shared/ui@0.7.2

## 0.24.38

### Patch Changes

- @pulse/api@0.28.1

## 0.24.37

### Patch Changes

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

- Updated dependencies [403cd83]
  - @pulse/api@0.28.0

## 0.24.36

### Patch Changes

- Updated dependencies [1b2c026]
  - @shared/ui@0.7.1

## 0.24.35

### Patch Changes

- Updated dependencies [f8b31e1]
  - @shared/ui@0.7.0

## 0.24.34

### Patch Changes

- @pulse/api@0.27.33

## 0.24.33

### Patch Changes

- @pulse/api@0.27.32

## 0.24.32

### Patch Changes

- Updated dependencies [75ebdfb]
  - @pulse/api@0.27.31

## 0.24.31

### Patch Changes

- 9e9801c: Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The Astro landing sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which checks every `.astro` page and component; `astro` moves to 7.4.2.

## 0.24.30

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @pulse/api@0.27.30
  - @shared/design-tokens@0.3.7
  - @shared/legal@0.0.8
  - @shared/rp-auth@0.2.13
  - @shared/toast@0.3.9
  - @shared/ui@0.6.2

## 0.24.29

### Patch Changes

- 18b1291: Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.
- Updated dependencies [18b1291]
  - @shared/rp-auth@0.2.12
  - @shared/toast@0.3.8
  - @shared/ui@0.6.1

## 0.24.28

### Patch Changes

- @pulse/api@0.27.29

## 0.24.27

### Patch Changes

- @pulse/api@0.27.28

## 0.24.26

### Patch Changes

- Updated dependencies [569c73b]
  - @pulse/api@0.27.27

## 0.24.25

### Patch Changes

- Updated dependencies [5c0c03e]
  - @shared/ui@0.6.0

## 0.24.24

### Patch Changes

- Updated dependencies [130d873]
  - @pulse/api@0.27.26

## 0.24.23

### Patch Changes

- Updated dependencies [e5fc2a7]
  - @shared/toast@0.3.7

## 0.24.22

### Patch Changes

- 5ab88f0: Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.
- Updated dependencies [5ab88f0]
  - @shared/ui@0.5.1
  - @shared/rp-auth@0.2.11
  - @shared/toast@0.3.6

## 0.24.21

### Patch Changes

- Updated dependencies [745c4ea]
  - @shared/ui@0.5.0

## 0.24.20

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @pulse/api@0.27.25
  - @shared/design-tokens@0.3.6
  - @shared/legal@0.0.7
  - @shared/rp-auth@0.2.10
  - @shared/toast@0.3.5
  - @shared/ui@0.4.4

## 0.24.19

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- a1c5be8: `@pulse/api`: the local Bun server compiles routes ahead of time, so per-IP
  rate limits see the client's address and no longer answer every session check,
  discovery request and sign-in leg with 429. Workers keep AOT off.

  `@pulse/web`: "Skip for now" on the welcome screen lands on the home feed
  instead of bouncing back to `/welcome`.

- Updated dependencies [ddece0f]
- Updated dependencies [a1c5be8]
  - @pulse/api@0.27.24
  - @shared/legal@0.0.6
  - @shared/ui@0.4.3

## 0.24.18

### Patch Changes

- Updated dependencies [7dc62af]
  - @pulse/api@0.27.23

## 0.24.17

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @pulse/api@0.27.22
  - @shared/design-tokens@0.3.5
  - @shared/legal@0.0.5
  - @shared/rp-auth@0.2.9
  - @shared/toast@0.3.4
  - @shared/ui@0.4.2

## 0.24.16

### Patch Changes

- Updated dependencies [4aaec17]
  - @shared/design-tokens@0.3.4
  - @shared/legal@0.0.4
  - @shared/rp-auth@0.2.8
  - @shared/toast@0.3.3
  - @shared/ui@0.4.1

## 0.24.15

### Patch Changes

- @pulse/api@0.27.21

## 0.24.14

### Patch Changes

- Updated dependencies [0da7ae1]
  - @pulse/api@0.27.20

## 0.24.13

### Patch Changes

- Updated dependencies [e3a0858]
- Updated dependencies [891cf37]
  - @shared/ui@0.4.0

## 0.24.12

### Patch Changes

- Updated dependencies [6ae0a17]
  - @shared/ui@0.3.2
  - @pulse/api@0.27.19

## 0.24.11

### Patch Changes

- 006de56: Raise the root `overrides` for `seroval` (`^1.6.8`), `sharp` (`^0.35.5`),
  `shell-quote` (`^1.11.0`), `source-map-js` (`^1.2.2`) and `tinypool` (`^2.1.2`)
  past five advisories that `bun audit --audit-level=high` reports. `seroval` is
  the one that ships to browsers, through `solid-js` and `@solidjs/start`.
  Lockfile and root `package.json` only; no source change.

## 0.24.10

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @pulse/api@0.27.18
  - @shared/design-tokens@0.3.3
  - @shared/legal@0.0.3
  - @shared/rp-auth@0.2.7
  - @shared/toast@0.3.2
  - @shared/ui@0.3.1

## 0.24.9

### Patch Changes

- Updated dependencies [7fee8dc]
  - @shared/rp-auth@0.2.6

## 0.24.8

### Patch Changes

- Updated dependencies [b02b9be]
  - @shared/rp-auth@0.2.5
  - @pulse/api@0.27.17

## 0.24.7

### Patch Changes

- Updated dependencies [a575226]
  - @pulse/api@0.27.16

## 0.24.6

### Patch Changes

- Updated dependencies [14b3f56]
  - @shared/ui@0.3.0

## 0.24.5

### Patch Changes

- @pulse/api@0.27.15

## 0.24.4

### Patch Changes

- Updated dependencies [b229bf5]
  - @pulse/api@0.27.14
  - @shared/design-tokens@0.3.2
  - @shared/ui@0.2.4

## 0.24.3

### Patch Changes

- Updated dependencies [76aa4f6]
  - @pulse/api@0.27.13
  - @shared/design-tokens@0.3.1
  - @shared/toast@0.3.1
  - @shared/ui@0.2.3

## 0.24.2

### Patch Changes

- Updated dependencies [82a106a]
  - @shared/ui@0.2.2

## 0.24.1

### Patch Changes

- Updated dependencies [f3b4cd1]
  - @shared/ui@0.2.1

## 0.24.0

### Minor Changes

- 21f3cff: Give `@musubi/social` and `@pulse/web` the browser test tier neither had, and
  use it to prove the token contract reaches the pixel.

  Until now `test:browser` was declared in exactly two packages, both cire, so
  the root `turbo test:browser` covered cire alone and the two apps that consume
  `@shared/ui` had no way to see rendered CSS at all. Their fast tier computes no
  styles: it can assert a component carries `base:bg-ui-accent` as a string, but
  not that the class emitted any CSS, that it won the cascade, or what colour was
  painted. A Tailwind utility the scanner cannot resolve emits **nothing** — no
  error, no rule — and every string assertion still passes.

  Each app's `vitest.config.ts` splits into `unit` and `browser` projects on the
  `cire/host` model, including the `VITEST_BROWSER_EXECUTABLE_PATH` escape hatch
  for environments shipping a prebuilt Chromium whose build number does not match
  the pinned Playwright.

  The tests check the whole chain as colour rather than as text:
  `bg-ui-accent` → `--color-ui-accent` → `--ui-accent` → the app's own
  `--primary`, compared against that token resolved through the browser. They
  also pin the two things a stylesheet-level test cannot see — that `base:` still
  compiles to `:where(…)`, so a call-site `class` beats a component default; and,
  in pulse, that `--ui-accent` paints the neutral `--primary` and **not** the
  coral `--pulse-accent`, so nobody can "fix" the mapping to the brand colour and
  silently repaint every shared button.

  One trap is documented in `wiki/conventions/browser-tests.md`: every primitive
  carries `transition-colors`, so `getComputedStyle` read immediately after
  toggling `.dark` returns the value part-way through the transition — at t=0,
  the old colour. A theme-switching test must kill transitions first, or it fails
  while the token chain underneath it is entirely correct.

- 21f3cff: Map `@pulse/web` onto the `@shared/design-tokens` contract, and fix two
  contrast failures the conformance test found.

  **`--ring` was below the focus-indicator floor in both themes** — 2.38:1 light
  and 2.66:1 dark, against 3:1 (WCAG 2.2 SC 1.4.11). A focus ring is the one
  component where failing contrast removes the feature outright: a keyboard user
  has no other way to tell where they are. Now L=0.58 light (3.82:1 on the worst
  ground) and L=0.62 dark (4.39:1), still reading as a ring rather than a border.

  **`--destructive-foreground` in dark mode** was near-white on a lightened red
  at 2.77:1, against 4.5:1 — the same defect and the same remedy as
  `@musubi/social`'s. Now near-black at 6.62:1.

  The mapping itself sends `--ui-accent` to the neutral `--primary`, **not** to
  `--pulse-accent`. Pulse carries two accents; the contract means "the ground of
  a primary button", which here is the near-black. Mapping the coral would
  repaint every shared `<Button>` in the app — a redesign wearing the costume of
  a refactor. The coral keeps its own names and stays app-level, which is where
  it is used from. For the same reason `--ui-accent-soft` takes `--muted`
  rather than `--pulse-accent-soft`: it is a tint of whatever the accent is, and
  the accent is ink. A test pins both.

  Two tokens shadcn's ramp has no name for are added: `--primary-hover` (shadcn
  writes the pressed state as `bg-primary/90` at each call site, so a named role
  has nothing to point at) and `--subtle` (pulse had no tertiary ink at all —
  `--muted-foreground` is its faintest and carries the 4.5:1 body contract).

  `--ui-hairline-strong` is mapped but waived: `--input` measures 1.10–1.31:1
  against pulse's own grounds. Same class as `@musubi/social`'s and the same
  design decision, tracked.

### Patch Changes

- 21f3cff: `Card` gains a `padding` prop, and the libraries themselves go on the scale

  15 call sites across `@pulse/web` and `@musubi/social` were spelling a card's
  padding as `class="p-4"`, `"p-5"` or `"p-6"`. It is `padding="sm" | "md" |
  "lg"` now.

  `none` stays the default, and that is not an oversight: a card built from
  `CardHeader` / `CardContent` / `CardFooter` takes its padding from those, and a
  default here would double it. The two shapes are genuinely different cards, and
  a test asserts the composed one picks up no padding of its own.

  The scale codemod had only been run over the six apps, never over `@shared/ui`,
  `@cire/ui`, `@shared/toast` or `@shared/sortable` — so the libraries still
  carried four arbitrary type values of their own, including
  `AvatarFallback`'s `text-[10px]`. They are on the contract's steps now.

- 21f3cff: A house lint rule for the `base:` tie, and the forty sites it found

  `base:` compiles to `:where(&)` — zero specificity — so a component's defaults
  lose to a caller's **plain** utility by design. A caller who writes `base:` too
  ties with them, and the tie is resolved by the order Tailwind emitted the rules
  in: not the class-attribute order, and nothing visible at the call site.

  `house/no-base-variant-at-call-site` reports it, at `error`, with the count
  already cleared to zero rather than tolerated.

  The rule has two conditions and needs both. The tag must start upper-case — a
  `base:` on a plain `<div>` is a component styling its own markup, which is the
  entire point of the variant. And the component must be **ours**, resolved
  through its import: `@shared/ui`, `@osn/auth-ui`, `@cire/ui`, or a relative path. A wrapper handing
  `base:fixed` down to Kobalte's `Dialog.Overlay` is not a tie at all, because
  Kobalte sets no `base:` defaults — that wrapper is declaring the zero-specificity
  default its own consumer will override. Without the second condition the rule
  reports 199 sites, essentially every component in the shared layers, and says nothing true about any
  of them.

  Forty real sites, all fixed here: `ShareEventButton` in pulse (23, including a
  share dialog that was not the width it asked for), `InfoPopover`'s trigger, and
  both `UsernameInput`s passing `base:flex-1` to an `Input` that has `base:`
  defaults of its own.

- 21f3cff: The primitives move onto the contract's size scales, and controls get a radius of their own

  The #1045 re-key moved every primitive's **colours** onto the contract and left
  its **sizes and radii** on Tailwind's defaults — 14 of 23 components still wrote
  `text-sm`, `rounded-md`, `rounded-full`. That is what the apps had been
  overriding: 82 component-override sites between `@musubi/social` and
  `@pulse/web`, and the commonest shapes were all "your default size is not our
  size". 36 utilities are now contract steps, mapped by value through
  `SCALE_MIGRATION` rather than by name.

  **`--ui-radius-control` is new**, and it is a role rather than a size — the
  same way `--ui-focus` is its own colour rather than an alias of the accent.
  How round a _control_ is turns out to be an app-level decision independent of
  how round a card is: musubi's house style is pill CTAs, cire's is a sharp 4px,
  pulse sits between. A shared control picking one of the sized steps gets
  overridden at every call site in at least one app, which is exactly what
  `<Button class="rounded-pill">` ×18 in musubi was. Those 18 are deleted.

  **`@pulse/web` had no type scale mapped at all.** It maps colours and radii, so
  every `text-ui-*` in a shared component was resolving to the contract package's
  neutral fallback — a different type system showing through in the middle of that
  one, and invisible, because a fallback renders legibly. Its seven steps are now
  written down, taken from `pulse/DESIGN.md` and from what the tree actually uses,
  and they land within half a pixel of the contract's own steps. Two tests hold
  them: all seven present, and the list ascending.

  `leading-none` stays Tailwind's in four single-line labels. The contract's
  `none` is 1.1 — a tight line, not literally none — so the two mean different
  things, and the contract now says so where the step is declared.

- 21f3cff: The explore nav's three pills, the filter rail's two chips and the carousel's two arrows each become one component

  Seven hand-written buttons, three shapes. Every pair had drifted in the way
  copies do: the sign-in pill had no hover state and the Host pill did, while the
  filter rail's two chips differed only in a label colour.

  `--pulse-accent` is now in the Tailwind theme (`--color-pulse-accent` and
  friends), which is what made `NavPill` possible at all. The coral was previously
  reachable only through an inline `style={{ background: "var(--pulse-accent)" }}`
  plus a `text-[var(--pulse-accent-fg)]` arbitrary value, because no utility
  existed. A browser test asserts the new utility actually paints the coral — an
  inline style cannot silently fail, and a utility Tailwind never compiled emits
  no rule at all.

  `FilterChip` adds `aria-pressed`, which neither call site had. The rail marked
  its selected chip by inverting its colours and nothing else, so every chip read
  the same in both states to anyone not looking at it.

- 21f3cff: Raw Tailwind palette colours become theme tokens, and two of them were failing contrast

  `@shadcn/lint`'s `no-raw-colors` is the rule that makes the token contract
  enforceable rather than aspirational, and it cannot go to `error` while these
  exist. Fixing them first is the prerequisite, not the cleanup.

  `musubi/social` and `pulse/web` gain `--color-success` and `--color-warn`. Both
  values already existed as `--toast-accent-*`, contrast-checked and dark-mode
  aware; what was missing was a _utility_, which is why nine call sites reached
  for `text-green-600`, `bg-emerald-500` and `border-amber-500/40` instead. A raw
  palette colour is fixed sRGB and does not move when the theme flips.

  Two of them were live defects rather than only inconsistencies. Against pulse's
  background, `text-green-600` measures **3.08:1** — below the 4.5:1 floor WCAG 2.2
  SC 1.4.3 sets for text — and the `bg-emerald-500` "open now" dot measures
  **2.36:1**, below the 3:1 floor SC 1.4.11 sets for a non-text indicator. The
  tokens read 5.38:1 to 10.09:1.

  _Measured 2026-09-17 — `contrastRatio` from `@shared/color`, each value against
  `--background` in both themes._

  In `@shared/ui`, `OtpInput`'s red/green/blue borders and two auth views become
  contract tokens, and ten `border-border` / `bg-border` in the primitives become
  `border-ui-hairline`. An app-vocabulary name inside a library package is the
  thing the contract exists to stop; every app happens to define `--color-border`
  today, so this was a latent break rather than a live one.

- 21f3cff: Arbitrary type values move onto the contract's scales

  `scripts/codemod-scale.ts` rewrote 64 values across the two Solid apps — 62 in
  `@pulse/web`, 2 in `@musubi/social` — from `text-[…]`, `tracking-[…]` and
  `leading-[…]` onto the contract's steps, driven by `SCALE_MIGRATION` in
  `@shared/design-tokens`.

  `FilterRail`'s drift guard named the old `text-[13px]` and now names
  `text-ui-sm`, which is the same size on the scale; the glyphs it counts are
  unchanged.

- 21f3cff: Final `@shadcn/lint` pass over the Pulse surfaces and the lab: `no-restyle` and
  `no-arbitrary-values` both reach zero there.

  **Two `shared/ui` defects the migration found by being blocked on them.**

  `DropdownMenuTrigger` was a bare Kobalte re-export with no styling and no focus
  treatment at all, so an avatar-as-trigger — the account menu in both the Pulse
  header and the explore nav — had no focus ring a call site was allowed to give
  it. It now takes a `treatment`, `bare` by default so the `as={Button}` spelling is
  untouched, and `pill` for the trigger that is itself the control. The ring and
  the radius are one choice because they cannot disagree: a rectangular focus ring
  around a circular avatar is the defect, not a variation on it. Both call sites
  render identically — Pulse maps `--ui-focus` to its own `--ring` and
  `--ui-radius-pill` to `9999px`.

  `DialogClose` had been given a concrete `ComponentProps<"button">`, which
  dropped Kobalte's polymorphic `as` from the type while leaving it working at
  runtime. Its own doc comment names `<DialogClose as={Button}>Cancel</DialogClose>`
  as the pattern the `bare` treatment exists to serve, and `tools/lab` is the only
  consumer of it repo-wide, so the type regression broke that package's typecheck
  and nothing else. Both are polymorphic again.

  Pulse's arbitrary values become named entries in each app's own theme block
  rather than the library-facing contract: `@pulse/landing` gains `--text-tag`,
  `--text-meta`, three `--tracking-mono-*` steps and `--leading-display`;
  `@pulse/web` gains `--container-hero` and `--spacing-accent-word`. The two hero
  font sizes are named rather than snapped — 9.6px and 10.4px both sit below the
  scale's smallest step, so rounding them up would change the eyebrow rather than
  tidy it. Verified against the built CSS, since a wrong `@theme` entry emits no
  rule at all rather than an error.

  `tools/lab`'s radius maps gain `--ui-radius-sheet`, which the contract had
  added without them catching up.

- 21f3cff: Second migration pass over the Pulse surfaces: 64 more `@shadcn/lint` sites
  cleared, and two real defects with them.

  **`CreateEventForm` painted its validation errors and announced nothing.** Two
  inputs set `border-destructive` by hand and no `aria-invalid` at all, so the
  error was visible to a sighted user and invisible to a screen reader. They set
  `aria-invalid` now and the border comes from `controlClass`'s own
  `base:aria-[invalid=true]:border-ui-danger`, which was already there and unused.

  **`ShareEventButton` drew two different Share buttons depending on viewport.**
  The desktop branch hand-wrote `bg-secondary … rounded-md px-3 text-xs` onto a
  `PopoverTrigger`; the mobile branch eleven lines below already rendered
  `<Button variant="secondary" size="sm">`. Every class matched except the radius
  — 8px against the component's 10px. The trigger is now
  `<PopoverTrigger as={Button} variant="secondary" size="sm">`.

  The arbitrary values move onto the scales value-for-value where one exists
  (`w-[46px]` → `w-11.5`, `min-w-[180px]` → `min-w-45`, `rounded-[10px]` →
  `rounded-lg`, which is pulse's own `--radius`). One value moved: `rounded-[5px]`
  → `rounded-sm`, 5px to 6px.

  `pulse/web/src/lib/ui.ts` was considered for the repeated call-site classes and
  deliberately not used. Replacing a flagged literal with `class={SOME_CONST}`
  makes the rule report nothing, because the attribute stops being a string
  literal — measured, not assumed. That would silence the rule without changing
  one byte of what lands on the shared component, and hide the backlog from the
  ratchet. `lib/ui.ts` stays right for an app treatment on an app element, which
  is what `CLOSE_FRIEND_RING_CLASS` is; none of these are that.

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
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
  - @shared/ui@0.2.0
  - @shared/design-tokens@0.3.0
  - @shared/toast@0.3.0

## 0.23.1

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/ui@0.1.1
  - @pulse/api@0.27.12

## 0.23.0

### Minor Changes

- ac41e37: Give `@musubi/social` and `@pulse/web` the browser test tier neither had, and
  use it to prove the token contract reaches the pixel.

  Until now `test:browser` was declared in exactly two packages, both cire, so
  the root `turbo test:browser` covered cire alone and the two apps that consume
  `@shared/ui` had no way to see rendered CSS at all. Their fast tier computes no
  styles: it can assert a component carries `base:bg-ui-accent` as a string, but
  not that the class emitted any CSS, that it won the cascade, or what colour was
  painted. A Tailwind utility the scanner cannot resolve emits **nothing** — no
  error, no rule — and every string assertion still passes.

  Each app's `vitest.config.ts` splits into `unit` and `browser` projects on the
  `cire/host` model, including the `VITEST_BROWSER_EXECUTABLE_PATH` escape hatch
  for environments shipping a prebuilt Chromium whose build number does not match
  the pinned Playwright.

  The tests check the whole chain as colour rather than as text:
  `bg-ui-accent` → `--color-ui-accent` → `--ui-accent` → the app's own
  `--primary`, compared against that token resolved through the browser. They
  also pin the two things a stylesheet-level test cannot see — that `base:` still
  compiles to `:where(…)`, so a call-site `class` beats a component default; and,
  in pulse, that `--ui-accent` paints the neutral `--primary` and **not** the
  coral `--pulse-accent`, so nobody can "fix" the mapping to the brand colour and
  silently repaint every shared button.

  One trap is documented in `wiki/conventions/browser-tests.md`: every primitive
  carries `transition-colors`, so `getComputedStyle` read immediately after
  toggling `.dark` returns the value part-way through the transition — at t=0,
  the old colour. A theme-switching test must kill transitions first, or it fails
  while the token chain underneath it is entirely correct.

- ac41e37: Map `@pulse/web` onto the `@shared/design-tokens` contract, and fix two
  contrast failures the conformance test found.

  **`--ring` was below the focus-indicator floor in both themes** — 2.38:1 light
  and 2.66:1 dark, against 3:1 (WCAG 2.2 SC 1.4.11). A focus ring is the one
  component where failing contrast removes the feature outright: a keyboard user
  has no other way to tell where they are. Now L=0.58 light (3.82:1 on the worst
  ground) and L=0.62 dark (4.39:1), still reading as a ring rather than a border.

  **`--destructive-foreground` in dark mode** was near-white on a lightened red
  at 2.77:1, against 4.5:1 — the same defect and the same remedy as
  `@musubi/social`'s. Now near-black at 6.62:1.

  The mapping itself sends `--ui-accent` to the neutral `--primary`, **not** to
  `--pulse-accent`. Pulse carries two accents; the contract means "the ground of
  a primary button", which here is the near-black. Mapping the coral would
  repaint every shared `<Button>` in the app — a redesign wearing the costume of
  a refactor. The coral keeps its own names and stays app-level, which is where
  it is used from. For the same reason `--ui-accent-soft` takes `--muted`
  rather than `--pulse-accent-soft`: it is a tint of whatever the accent is, and
  the accent is ink. A test pins both.

  Two tokens shadcn's ramp has no name for are added: `--primary-hover` (shadcn
  writes the pressed state as `bg-primary/90` at each call site, so a named role
  has nothing to point at) and `--subtle` (pulse had no tertiary ink at all —
  `--muted-foreground` is its faintest and carries the 4.5:1 body contract).

  `--ui-hairline-strong` is mapped but waived: `--input` measures 1.10–1.31:1
  against pulse's own grounds. Same class as `@musubi/social`'s and the same
  design decision, tracked.

### Patch Changes

- ac41e37: `Card` gains a `padding` prop, and the libraries themselves go on the scale

  15 call sites across `@pulse/web` and `@musubi/social` were spelling a card's
  padding as `class="p-4"`, `"p-5"` or `"p-6"`. It is `padding="sm" | "md" |
  "lg"` now.

  `none` stays the default, and that is not an oversight: a card built from
  `CardHeader` / `CardContent` / `CardFooter` takes its padding from those, and a
  default here would double it. The two shapes are genuinely different cards, and
  a test asserts the composed one picks up no padding of its own.

  The scale codemod had only been run over the six apps, never over `@shared/ui`,
  `@cire/ui`, `@shared/toast` or `@shared/sortable` — so the libraries still
  carried four arbitrary type values of their own, including
  `AvatarFallback`'s `text-[10px]`. They are on the contract's steps now.

- ac41e37: The primitives move onto the contract's size scales, and controls get a radius of their own

  The #1045 re-key moved every primitive's **colours** onto the contract and left
  its **sizes and radii** on Tailwind's defaults — 14 of 23 components still wrote
  `text-sm`, `rounded-md`, `rounded-full`. That is what the apps had been
  overriding: 82 component-override sites between `@musubi/social` and
  `@pulse/web`, and the commonest shapes were all "your default size is not our
  size". 36 utilities are now contract steps, mapped by value through
  `SCALE_MIGRATION` rather than by name.

  **`--ui-radius-control` is new**, and it is a role rather than a size — the
  same way `--ui-focus` is its own colour rather than an alias of the accent.
  How round a _control_ is turns out to be an app-level decision independent of
  how round a card is: musubi's house style is pill CTAs, cire's is a sharp 4px,
  pulse sits between. A shared control picking one of the sized steps gets
  overridden at every call site in at least one app, which is exactly what
  `<Button class="rounded-pill">` ×18 in musubi was. Those 18 are deleted.

  **`@pulse/web` had no type scale mapped at all.** It maps colours and radii, so
  every `text-ui-*` in a shared component was resolving to the contract package's
  neutral fallback — a different type system showing through in the middle of that
  one, and invisible, because a fallback renders legibly. Its seven steps are now
  written down, taken from `pulse/DESIGN.md` and from what the tree actually uses,
  and they land within half a pixel of the contract's own steps. Two tests hold
  them: all seven present, and the list ascending.

  `leading-none` stays Tailwind's in four single-line labels. The contract's
  `none` is 1.1 — a tight line, not literally none — so the two mean different
  things, and the contract now says so where the step is declared.

- ac41e37: The explore nav's three pills, the filter rail's two chips and the carousel's two arrows each become one component

  Seven hand-written buttons, three shapes. Every pair had drifted in the way
  copies do: the sign-in pill had no hover state and the Host pill did, while the
  filter rail's two chips differed only in a label colour.

  `--pulse-accent` is now in the Tailwind theme (`--color-pulse-accent` and
  friends), which is what made `NavPill` possible at all. The coral was previously
  reachable only through an inline `style={{ background: "var(--pulse-accent)" }}`
  plus a `text-[var(--pulse-accent-fg)]` arbitrary value, because no utility
  existed. A browser test asserts the new utility actually paints the coral — an
  inline style cannot silently fail, and a utility Tailwind never compiled emits
  no rule at all.

  `FilterChip` adds `aria-pressed`, which neither call site had. The rail marked
  its selected chip by inverting its colours and nothing else, so every chip read
  the same in both states to anyone not looking at it.

- ac41e37: Arbitrary type values move onto the contract's scales

  `scripts/codemod-scale.ts` rewrote 64 values across the two Solid apps — 62 in
  `@pulse/web`, 2 in `@musubi/social` — from `text-[…]`, `tracking-[…]` and
  `leading-[…]` onto the contract's steps, driven by `SCALE_MIGRATION` in
  `@shared/design-tokens`.

  `FilterRail`'s drift guard named the old `text-[13px]` and now names
  `text-ui-sm`, which is the same size on the scale; the glyphs it counts are
  unchanged.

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
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
  - @shared/ui@0.1.0
  - @shared/design-tokens@0.2.0
  - @shared/toast@0.2.0

## 0.22.58

### Patch Changes

- Updated dependencies [894a26f]
  - @osn/ui@1.13.0

## 0.22.57

### Patch Changes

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

- Updated dependencies [a12d743]
  - @osn/ui@1.12.0

## 0.22.56

### Patch Changes

- Updated dependencies [2c2f120]
  - @osn/ui@1.11.4

## 0.22.55

### Patch Changes

- Updated dependencies [98fd9ee]
  - @osn/ui@1.11.3
  - @pulse/api@0.27.11

## 0.22.54

### Patch Changes

- @pulse/api@0.27.10

## 0.22.53

### Patch Changes

- Updated dependencies [f9cffd9]
  - @osn/ui@1.11.2

## 0.22.52

### Patch Changes

- @pulse/api@0.27.9

## 0.22.51

### Patch Changes

- @osn/ui@1.11.1
  - @pulse/api@0.27.8

## 0.22.50

### Patch Changes

- Updated dependencies [4b73ff4]
  - @osn/ui@1.11.0

## 0.22.49

### Patch Changes

- @pulse/api@0.27.7
  - @osn/ui@1.10.12

## 0.22.48

### Patch Changes

- @pulse/api@0.27.6

## 0.22.47

### Patch Changes

- @pulse/api@0.27.5
  - @osn/ui@1.10.11

## 0.22.46

### Patch Changes

- Updated dependencies [13d8ee3]
  - @shared/toast@0.1.4
  - @osn/ui@1.10.10
  - @pulse/api@0.27.4

## 0.22.45

### Patch Changes

- @pulse/api@0.27.4

## 0.22.44

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @osn/ui@1.10.9
  - @pulse/api@0.27.3

## 0.22.43

### Patch Changes

- Updated dependencies [b78deb7]
- Updated dependencies [b78deb7]
- Updated dependencies [b78deb7]
  - @pulse/api@0.27.2
  - @osn/ui@1.10.8

## 0.22.42

### Patch Changes

- Updated dependencies [6474854]
- Updated dependencies [e16a48a]
  - @pulse/api@0.27.1
  - @osn/ui@1.10.7

## 0.22.41

### Patch Changes

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @pulse/api@0.27.0
  - @osn/ui@1.10.6

## 0.22.40

### Patch Changes

- @pulse/api@0.26.28

## 0.22.39

### Patch Changes

- Updated dependencies [613c916]
  - @pulse/api@0.26.27

## 0.22.38

### Patch Changes

- 2b5c151: Take @testing-library/jest-dom 7.0.1. The pinned `^6.10.0` could only ever resolve 6.10.0, and npm marks that release **deprecated** — the maintainers shipped breaking changes (Node >= 22, a required `@testing-library/dom` peer) in a minor by mistake and their notice says to use 6.9.1 or move to 7.0.0. Since this repo already runs Node 24 and already has `@testing-library/dom` 10.4.1 in the tree via `@solidjs/testing-library`, 7.0.1 is the un-deprecated equivalent of what was already installed. No matcher changed; no test edit needed.
- 4e84711: Take @solidjs/router 1.0.0 (from 0.16.3). The 1.0 release is the stability promise on an API that had already settled; the eight symbols this repo uses — `Router`, `Route`, `A`, `useNavigate`, `useLocation`, `useParams`, `useSearchParams` and the `RouteSectionProps` type — are unchanged. No source edit was needed.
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

- Updated dependencies [0312c9e]
- Updated dependencies [d96da64]
- Updated dependencies [afa5920]
- Updated dependencies [00ed19f]
  - @pulse/api@0.26.26
  - @osn/ui@1.10.5
  - @shared/rp-auth@0.2.4
  - @shared/toast@0.1.3
  - @shared/legal@0.0.2

## 0.22.37

### Patch Changes

- 853367f: Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Every package listed here sits on that chain. Build output is byte-identical.
- Updated dependencies [853367f]
- Updated dependencies [853367f]
  - @osn/ui@1.10.4
  - @shared/rp-auth@0.2.3
  - @shared/toast@0.1.2
  - @pulse/api@0.26.25

## 0.22.36

### Patch Changes

- Updated dependencies [981ea54]
  - @pulse/api@0.26.24

## 0.22.35

### Patch Changes

- @osn/ui@1.10.3

## 0.22.34

### Patch Changes

- Updated dependencies [d7c8e5c]
  - @pulse/api@0.26.23

## 0.22.33

### Patch Changes

- @pulse/api@0.26.22

## 0.22.32

### Patch Changes

- @pulse/api@0.26.21

## 0.22.31

### Patch Changes

- @pulse/api@0.26.20

## 0.22.30

### Patch Changes

- Updated dependencies [e382c40]
  - @pulse/api@0.26.19

## 0.22.29

### Patch Changes

- @pulse/api@0.26.18

## 0.22.28

### Patch Changes

- @pulse/api@0.26.17

## 0.22.27

### Patch Changes

- Updated dependencies [70ac0f3]
  - @osn/ui@1.10.2
  - @shared/rp-auth@0.2.2
  - @shared/toast@0.1.1

## 0.22.26

### Patch Changes

- @pulse/api@0.26.16

## 0.22.25

### Patch Changes

- @osn/ui@1.10.1

## 0.22.24

### Patch Changes

- @pulse/api@0.26.15

## 0.22.23

### Patch Changes

- @pulse/api@0.26.14

## 0.22.22

### Patch Changes

- @pulse/api@0.26.13

## 0.22.21

### Patch Changes

- Updated dependencies [5159096]
  - @osn/ui@1.10.0

## 0.22.20

### Patch Changes

- b4b9d04: Drop the redundant jest-dom setup file. `vite-plugin-solid` already adds
  `@testing-library/jest-dom/vitest` to `setupFiles` for a node- or jsdom-tier
  project, and skips doing so only when one of your own setup paths matches
  `/jest-dom/`. `./tests/setup.ts` does not match, so the plugin added the module
  and the package asked for it a second time — Vitest then ran both entries once per test
  file, 41 times over, to serve three matcher calls in one file.

  This is a tidiness fix, not a speed one. Measured over three runs each way, the
  suite takes the same time with the setup file as without it (2.7–3.0s for 41
  files and 471 tests, the difference inside the noise) — the module is resolved
  from cache after the first hit. What the change buys is one less file to
  maintain and no second answer to the question of where the matchers come from.

- Updated dependencies [ee195a3]
  - @pulse/api@0.26.12

## 0.22.19

### Patch Changes

- @osn/ui@1.9.1

## 0.22.18

### Patch Changes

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

- Updated dependencies [3dfde85]
- Updated dependencies [3ce5044]
  - @osn/ui@1.9.0
  - @shared/toast@0.1.0

## 0.22.17

### Patch Changes

- 7d3bdbf: Stop the draft banner from going out from under a field that is still a token.

  `LEGAL_DETAILS_PENDING` is derived from three identity fields — the entity name,
  the postal address and the contact email. Every page gated its draft banner on
  that flag alone, including the three `@cire/landing` pages that also publish the
  merchant of record, and the privacy notice that also publishes the retention
  sentence. Both of those are still `{{PLACEHOLDER}}`.

  So filling in the operator's name would have taken the banner off all three
  pages while they went on printing a live `{{MERCHANT_OF_RECORD}}` to the reader,
  highlighted in gold and no longer labelled a draft. Filling in the first field
  was enough to publish the unfilled ones. This is the failure `pendingAny` was
  written for, and nothing ever called it.

  `pendingAny` is now `draftPending`, which checks the identity half itself and
  takes the extra fields the page publishes on top:

  ```ts
  const draft = draftPending(LEGAL_ENTITY.merchantOfRecord, LEGAL_ENTITY.accountDataRetention);
  ```

  All thirteen pages pass every field they name, so no page can go un-flagged for
  a detail it has not filled in.

  Also on the app frontends: the dotted underline marking an unfilled detail read
  the page-wide flag, so it would have marked a filled entity name as pending
  while some other field was outstanding. It now checks the field it underlines.

- Updated dependencies [b219759]
- Updated dependencies [7d3bdbf]
  - @shared/rp-auth@0.2.1
  - @pulse/api@0.26.11
  - @shared/legal@0.0.1

## 0.22.16

### Patch Changes

- @pulse/api@0.26.10

## 0.22.15

### Patch Changes

- fe3ee5d: Run the devloop behind portless: named HTTPS hosts instead of ports, and one stack per worktree.

  Every app's `dev` script is now `portless`, which reads that package's own `"portless"` key and runs its real command (`dev:app`) behind the proxy. `@osn/api` answers on `https://id.musubi.localhost`, `@pulse/web` on `https://pulse.localhost`, and so on — twelve port numbers nobody has to remember, and no clash when two things want 4321. The names mirror production hostnames.

  The nesting under a shared parent is load-bearing rather than cosmetic. A WebAuthn RP ID has to be the origin's host or a registrable suffix of it, so passkeys created on `@osn/social` are only verifiable by `@osn/api` if both sit under one parent: `musubi.localhost` and `id.musubi.localhost`, RP ID `musubi.localhost`. Flat names would have put every local passkey out of reach of the API that checks it.

  In a linked worktree portless prepends the branch, so `bun run dev` in two worktrees gives two complete, independent stacks. That is also why no app can be told where its siblings live from a committed `.env` — the answer differs per worktree. The new `@shared/dev-urls` package derives it instead: its `dev-env` launcher fronts each `dev:app`, reads the app's own `PORTLESS_URL`, splits off the shared worktree prefix and TLD, and rebuilds every sibling's origin from them. It exports the same env vars the deployed tiers set (`OSN_ISSUER_URL`, `OSN_RP_ID`, `OSN_ORIGIN`, `PULSE_CORS_ORIGIN`, `PUBLIC_API_URL`, …), so no app source knows portless exists.

  Two posture changes worth naming. `OSN_RP_ID` was the bare `localhost`, which every app on the machine shares; it is now `musubi.localhost`, so a local passkey is scoped to the account family — existing `localhost` passkeys will not resolve and need re-enrolling. And `DEV_LOGIN_RETURN_ORIGINS`, which the Bun devloop left unset (closed: every `return_to` a 400), now carries the same four frontend origins `wrangler.toml` already set for `wrangler dev`. The route still only mounts when `DEV_LOGIN_SECRET` is set.

  `PORTLESS=0 bun run dev` still gives the old fixed-port devloop. The ports the frontends lost from their `dev` scripts moved into their configs behind `devPort()`, which prefers the `PORT` portless assigns and falls back to the old literal, so the bypass keeps working and the four Astro apps do not all land on 4321.

- Updated dependencies [fe3ee5d]
  - @pulse/api@0.26.9

## 0.22.14

### Patch Changes

- 5343575: Give the identity app and Pulse the privacy notices and terms they were already
  promising.

  `@osn/landing`'s notice says it "covers visitors to this site only" and that "the
  OSN identity service and each connected app publish their own, separate privacy
  notices". `@pulse/landing`'s says using the app "is governed by the OSN privacy
  notice shown when you sign in". None of those notices existed, and neither app
  carried a legal page or so much as a link to one — while holding accounts,
  passkeys, sessions, the social graph, OIDC grants, events, RSVPs and location.

  Both apps now serve `/privacy` and `/terms`, reachable without signing in, with
  every claim taken from `wiki/compliance/data-map.md` — the lawful basis per
  purpose, the real retention windows, and where the data is stored.

  Two things the notices say that were not said anywhere before: Pulse's share
  attribution records a platform name and nothing else, visible only to that event's
  organiser, and it rests on legitimate interest you can object to; and attending an
  event can reveal something protected about you even when the host published it
  freely, so that is treated as needing consent rather than as manifestly public.

## 0.22.13

### Patch Changes

- aaeec93: Self-host the typefaces instead of linking `fonts.googleapis.com`.

  `@osn/landing` (Inter, Space Grotesk) and `@pulse/landing` (Geist, Geist Mono,
  Instrument Serif) use Astro's font pipeline: `fontProviders.google()` downloads
  each face at build time, serves it from our own origin, emits the preload links,
  and generates the metric-matched fallback so the swap does not shift layout.
  Both drop the Google origins from `style-src` and `font-src` in
  `public/_headers`, and both gain a test asserting they stay gone.

  `@pulse/web` is SolidStart, which has no equivalent pipeline, so its faces are
  written out in `src/app.css` over `@fontsource` — latin and latin-ext only, and
  `.woff2` only. Importing fontsource's whole-family entrypoints instead would
  have put every published subset on the critical path (Geist Mono ships six) and
  let Vite base64-inline the sub-4 KB legacy `.woff` files straight into the
  stylesheet.

  This removes the last render-blocking third-party request from all three, and
  with it the transmission of every visitor's IP and user-agent to Google LLC (US)
  — which no consent gate covered, because the `<link>` sat in the server-rendered
  `<head>`.

## 0.22.12

### Patch Changes

- 86b3602: The Explore map now asks the server for the venues in its box.

  `GET /venues` takes a viewport and returns a slim eight-field pin, so
  `fetchAllVenues` is replaced by `fetchVenuePins(bounds)`, which sends
  `minLat`/`maxLat`/`minLng`/`maxLng`. The client-side bbox filter in
  `ExploreMap` is gone with it — what stays is dropping a venue that already
  has an event pin at the same spot, which the server knows nothing about.

  Also ends a type lie: `fetchAllVenues` cast the response to `VenueSummary[]`,
  an 18-field row, while nine of those fields had stopped arriving. The new
  `VenuePin` interface matches what the endpoint actually returns. `VenueSummary`
  is untouched — the venue detail endpoint still returns the full row.

  `BBOX` moves to an export on `ExploreMap` so the map's projection and the
  venue query read one literal box.

## 0.22.11

### Patch Changes

- Updated dependencies [2943b46]
  - @pulse/api@0.26.8

## 0.22.10

### Patch Changes

- @pulse/api@0.26.7

## 0.22.9

### Patch Changes

- @pulse/api@0.26.6

## 0.22.8

### Patch Changes

- cbe5c67: Type-check `pulse/web/tests/` and fix the 85 errors it had been hiding.

  `tsconfig.json` had `"include": ["src"]`, so `tsc --noEmit` never read a line
  of the test suite — matching the `osn/ui` and `osn/client` precedent, it is now
  `["src/**/*", "tests/**/*"]`.

  What that surfaced:

  - Every event fixture was a partial literal. `EventItem` is derived from the
    Eden treaty response type and carries all 31 columns of the events table, so
    each fixture was missing about 25 fields. Replaced with one shared
    `tests/helpers/events.ts` exporting `makeEvent(overrides)` over a complete
    base, so a test names only the fields it asserts on.
  - `@testing-library/jest-dom` was a declared devDep that nothing imported. The
    matchers worked at runtime but had no types, so `toHaveAttribute` was a
    `TS2339`. Added `tests/setup.ts` importing
    `@testing-library/jest-dom/vitest`, wired through `setupFiles`.
  - Two files wrote `render(() => wrapRouter(factory))`. `wrapRouter` already
    returns `() => JSX.Element`, so this built `() => () => JSX.Element` and only
    worked because Solid's insert calls a function child as an accessor. The
    other eleven call sites already had it right.
  - Three `vi.fn(() => X)` mocks were re-exposed through
    `(...args: unknown[]) => mock(...args)` wrappers. Under vitest 4 a bare
    `vi.fn()` accepts any args but `vi.fn(() => X)` infers a zero-parameter
    signature, so the spread was a `TS2556`. Widened each implementation to
    `(..._args: unknown[])`.
  - Exported bare `vi.fn()` consts tripped `TS2883` — their inferred type cannot
    be named without referencing `Procedure` from `@vitest/spy`. Annotated as
    `Mock`.
  - `createdByName: undefined` / `location: undefined` in `ExploreCard.test.tsx`:
    both fields are `string | null`, not optional.
  - An `as const` onboarding fixture typed `interests` as `readonly ["music"]`,
    which is not an `InterestCategory[]`. Annotated with
    `CompleteOnboardingPayload` instead.

  462 tests across 40 files still pass; `tsc --noEmit` is clean.

  Closes #706.

## 0.22.7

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
- Updated dependencies [04df26e]
  - @osn/ui@1.8.4
  - @pulse/api@0.26.5

## 0.22.6

### Patch Changes

- d50c68e: Comments only: repoint every "tracked in wiki/TODO.md" reference at GitHub
  Issues. Findings keep their IDs and now name the private `englishstreetventures/osn-tracker`;
  planned work points at open issues in `englishstreetventures/osn`. No behaviour change.
- Updated dependencies [d50c68e]
  - @pulse/api@0.26.4

## 0.22.5

### Patch Changes

- Updated dependencies [a45c14a]
  - @osn/ui@1.8.3

## 0.22.4

### Patch Changes

- Updated dependencies [b0bb1ee]
  - @pulse/api@0.26.3

## 0.22.3

### Patch Changes

- @osn/ui@1.8.2

## 0.22.2

### Patch Changes

- @pulse/api@0.26.2

## 0.22.1

### Patch Changes

- Updated dependencies [87bd5f8]
  - @pulse/api@0.26.1

## 0.22.0

### Minor Changes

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

- b5a60f0: Move the Pulse web app from a plain Vite SPA to SolidStart. Routes are now
  file-based under `src/routes/`, the app entry is `src/app.tsx` with
  `src/entry-client.tsx` / `src/entry-server.tsx`, and the build emits a
  deployable server bundle through nitro. Rendering stays client-side
  (`ssr: false`) until the issuer session cookie is forwarded server-side.

  The package is also renamed `@pulse/app` → `@pulse/web` and its directory
  `pulse/app` → `pulse/web`, matching `@pulse/api` / `@pulse/db` /
  `@pulse/landing` and leaving `@pulse/ios` unambiguous. References across the
  repo, docs, and wiki follow; historical changelog entries are left as-is.

### Patch Changes

- Updated dependencies [5dd47f8]
- Updated dependencies [30b4e72]
  - @pulse/api@0.26.0
  - @shared/rp-auth@0.2.0

## 0.21.6

### Patch Changes

- Updated dependencies [8f67a05]
- Updated dependencies [6016423]
  - @pulse/api@0.25.3

## 0.21.5

### Patch Changes

- Updated dependencies [cb37c4e]
  - @pulse/api@0.25.2

## 0.21.4

### Patch Changes

- Updated dependencies [eb32230]
  - @pulse/api@0.25.1

## 0.21.3

### Patch Changes

- Updated dependencies [d80831a]
  - @pulse/api@0.25.0

## 0.21.2

### Patch Changes

- Updated dependencies [4e0509f]
  - @osn/client@2.13.0
  - @osn/ui@1.8.1

## 0.21.1

### Patch Changes

- Updated dependencies [6f743e7]
  - @osn/ui@1.8.0

## 0.21.0

### Minor Changes

- 25ee66c: Remove the Tauri desktop/mobile shell from Pulse. `@pulse/app` stays exactly where it is, keeps its package name, and stays a browser SPA — Pulse is going native in Swift instead, and no Tauri build ever shipped.

  Deleted `pulse/app/src-tauri/` outright (Rust crate, `gen/apple/` Xcode project, capabilities, build guard scripts) along with the `@tauri-apps/*` dependencies, the `tauri://localhost` CORS/origin-guard allowance in `@osn/api` and `@pulse/api`, and the `@tauri-apps/plugin-opener` usage in `MapPreview.tsx` / `AddToCalendarButton.tsx` (replaced with plain browser APIs). `@osn/client`'s `session-fetch.ts` keeps its `setSessionFetch`/`sessionFetch` seam — only the Tauri-specific doc comments referencing it were dropped.

  Dev ports (1420 for `@pulse/app`, 1422 for `@osn/social`) and `strictPort` are untouched; `@osn/social`'s dev server drops its `TAURI_DEV_HOST` host/HMR override and its `src-tauri` watch-ignore, which changes nothing about the shipped build. CI, docs, and wiki pages updated to match; historical changelog entries are left as-is.

### Patch Changes

- Updated dependencies [25ee66c]
  - @pulse/api@0.24.18
  - @osn/client@2.12.2
  - @osn/ui@1.7.8

## 0.20.4

### Patch Changes

- Updated dependencies [d5443a0]
  - @osn/client@2.12.1
  - @osn/ui@1.7.7

## 0.20.3

### Patch Changes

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

- Updated dependencies [73c3c89]
  - @osn/client@2.12.0
  - @osn/ui@1.7.6

## 0.20.2

### Patch Changes

- Updated dependencies [dea594b]
  - @osn/client@2.11.1
  - @pulse/api@0.24.17
  - @osn/ui@1.7.5

## 0.20.1

### Patch Changes

- Updated dependencies [4d5f815]
  - @pulse/api@0.24.16

## 0.20.0

### Minor Changes

- 2999232: Native glass for the Explore map's floating controls on iOS.

  A native subview of `WKWebView` composites above the whole rendered page (one
  layer tree), so glass placed above the webview blurs the map but eats any DOM
  content in its own rect — there's no z-order or opacity fix for that. So on
  iOS, `ExploreMap`'s time scrubber and zoom-control cluster are now built
  entirely in UIKit, inside the `contentView` of a `pulse-bridge` native
  `UIGlassEffect` (iOS 26+; `UIBlurEffect` below), which composites above the
  glass effect and so stays crisp while the effect blurs the map beneath it.
  The two panels nest in one `UIGlassContainerEffect` so they merge/morph per
  `UIGlassEffect.h`. Native interaction — the +/− zoom buttons and the hour
  slider — fires plugin events (`zoomIn`, `zoomOut`, `hourChanged`) that
  `ExploreMap.tsx` subscribes to and uses to drive the same map state the DOM
  controls would: a new `zoom` signal (1–2.5, 0.25 per tap) scales the map
  layer, and the hour drives the existing heatmap.

  The DOM scrubber and zoom cluster are unmounted outright on iOS once native
  panels are live — not hidden, not transparent, absent from the render tree —
  since anything left in the DOM behind the glass would draw underneath it and
  never be seen anyway. Desktop and browser keep the original DOM controls with
  CSS `backdrop-filter`, untouched. `updateGlassPanels` still rejects on
  desktop/in-browser, so `nativeGlass` (and the DOM/native split it gates)
  never flips there. The rect push to `update_glass_panels` continues
  unchanged — native still needs the frame, now also draws into it.

  Verified on an iPhone 17 Pro simulator (iOS 26.4) by screenshot only: both
  panels render as translucent frosted glass with the map blurring through
  underneath, and every label and glyph in the native content stays sharp.
  **On-device tap-through was NOT performed** — installing simulator-automation
  tooling to script taps was ruled out of scope. Instead, the `zoomIn` /
  `zoomOut` / `hourChanged` plugin-event wiring (zoom stepping 0.25 and
  clamping to 1–2.5; hour driving the heatmap) is covered by a unit test in
  `tests/explore/ExploreMap.test.tsx` that mocks the plugin event source —
  not by an on-device tap.

  **Follow-up.** `.explore-map-pane` has been `display: none` below 1180px since
  the original Explore page (#81), pre-dating this change and untouched by it.
  No iOS phone viewport clears that width, so today the map — and every glass
  panel this ships — never reaches an iOS phone; the on-device verification
  above only exists because the breakpoint was overridden locally for the
  screenshot, then reverted. This needs a separate mobile map layout task before
  it is user-visible.

- ade8850: Native iOS tab bar, replacing the DOM tabs on device.

  A new `tauri-plugin-pulse-tabbar` crate installs a real `UITabBar` as a
  subview of the `WKWebView` and keeps it in sync with the router both ways.
  The bar's appearance is left untouched, so iOS 26 gives it Liquid Glass by
  default — public API only, no `NSGlassEffectView` or other private surface.

  The webview keeps its full frame; the bar is accounted for with
  `scrollView.contentInset.bottom`, not frame surgery, so nothing is clipped
  and rotation is handled by UIKit's own layout pass. The inset is measured as
  `height - (adjustedContentInset.bottom - contentInset.bottom)` — a plain
  `contentInset.bottom = height` would double-count the safe-area padding that
  `contentInsetAdjustmentBehavior` already adds, and that the bar's intrinsic
  size already includes.

  Selection travels JS→native as a `set_selected_tab` command and native→JS
  over a typed Tauri `Channel<TabSelected>`, taken as a top-level command
  argument because `Channel` needs the `Webview` to deserialize and cannot be
  nested inside a payload struct. The loop does not feed back on itself:
  assigning `UITabBar.selectedItem` in code does not call the delegate.

  `src/lib/tabs.ts` is now the single source of truth for both sets of tabs, so
  the native bar and `ExploreNav` can never drift. `ExploreNav` hides its own
  tab row once the native bar reports itself installed. Off iOS the plugin
  returns `Unsupported`, the install call rejects, and the DOM tabs stay — no
  user-agent sniffing anywhere.

  The list is capped at five items: a sixth would make UIKit collapse the
  overflow into a "More" tab, which has no route of its own and would break the
  two-way sync.

  ## Verification

  Run on an iPhone 17 Pro simulator (iOS 26.4) under `tauri ios dev`, rotated
  portrait → landscape-left → portrait, with a screenshot at each stop.

  **Verified.** The bar installs and draws. It stays pinned to the bottom edge
  and horizontally centred in both orientations, unclipped, with its glyph and
  label intact, and it survives rotation in both directions without any manual
  re-layout. Page content reflows to the new width around it — header, hero
  copy and the whole filter-pill row — with nothing cut off. iOS 26 draws
  `UITabBar` as a floating capsule rather than a full-width bar; that is the
  system's own rendering of a bar whose view is still constrained
  leading-to-trailing, and it is what Liquid Glass looks like here. Only one
  item shows in these shots because the session is signed out and
  `NativeTabBar` filters the list down to `home` — see `src/lib/tabs.ts`.

  **Not verified on device: the `contentInset` behaviour under a real scroll.**
  The event list never loaded in the simulator (an unrelated data-path problem,
  not this change), so the only thing near the bar was a centred empty-state
  string. The inset arithmetic is covered by unit tests and by inspection —
  `safeAreaInsetsDidChange` → `invalidateIntrinsicContentSize` → `layoutSubviews`
  re-drives it on every rotation — but no populated, scrolling list has been
  seen clearing the bar.

## 0.19.3

### Patch Changes

- @pulse/api@0.24.15

## 0.19.2

### Patch Changes

- Updated dependencies [94ab93e]
  - @osn/client@2.11.0
  - @osn/ui@1.7.4

## 0.19.1

### Patch Changes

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

- Updated dependencies [60c58c0]
  - @osn/client@2.10.0
  - @osn/ui@1.7.3

## 0.19.0

### Minor Changes

- 4dc6d84: Read the API and OIDC issuer hosts from `VITE_API_URL` / `VITE_OSN_ISSUER_URL`
  per build mode, and add a production Tauri config that narrows `connect-src` to
  the hosts that environment actually talks to.

## 0.18.0

### Minor Changes

- 49aee73: Add an iOS Keychain plugin exposing device-only, non-syncing get/set/delete to
  Rust, for holding session material outside the webview.

## 0.17.3

### Patch Changes

- 9b5e69d: Guard the committed, hand-edited iOS Xcode project against regeneration. A CI
  script fails if anything under `src-tauri/gen/apple/` is uncommitted, and the
  app README records why `tauri ios init` must never run on this repo.

## 0.17.2

### Patch Changes

- Updated dependencies [9c3a48a]
  - @pulse/api@0.24.14

## 0.17.1

### Patch Changes

- 11ed5a5: Set the iOS development team ID so simulator and device builds resolve signing.

## 0.17.0

### Minor Changes

- 019899f: Add the `pulse-bridge` Tauri mobile plugin: `UIImpactFeedbackGenerator` haptics and iOS safe-area insets pushed into `--safe-area-inset-*` CSS custom properties.

## 0.16.20

### Patch Changes

- 9768d00: Make the Hosting tab in the explore nav an explicit disabled state instead of a tab that points nowhere.

## 0.16.19

### Patch Changes

- 34281dc: Raise the iOS deployment target from 14.0 to 17.0 across the generated Xcode project, `project.yml` and the Podfile.

## 0.16.18

### Patch Changes

- bc453cc: Drop the `greet` command left over from the Tauri template.

## 0.16.17

### Patch Changes

- Updated dependencies [46a301d]
  - @osn/client@2.9.0
  - @osn/ui@1.7.2
  - @pulse/api@0.24.13

## 0.16.16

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
  - @osn/ui@1.7.1
  - @pulse/api@0.24.12

## 0.16.15

### Patch Changes

- Updated dependencies [55a8ea8]
  - @osn/client@2.8.0
  - @osn/ui@1.7.0
  - @pulse/api@0.24.11

## 0.16.14

### Patch Changes

- @pulse/api@0.24.10

## 0.16.13

### Patch Changes

- @pulse/api@0.24.9

## 0.16.12

### Patch Changes

- Updated dependencies [40100ad]
  - @osn/client@2.7.0
  - @osn/ui@1.6.1

## 0.16.11

### Patch Changes

- Updated dependencies [0953024]
  - @osn/client@2.6.0
  - @osn/ui@1.6.0
  - @pulse/api@0.24.8

## 0.16.10

### Patch Changes

- @pulse/api@0.24.7

## 0.16.9

### Patch Changes

- @pulse/api@0.24.6

## 0.16.8

### Patch Changes

- f951187: Astro 7 + vite 8 migration: `astro ^6.4.6 → ^7.1.1`, `@astrojs/solid-js ^6.0.1 → ^7.0.1` (all astro sites), `@astrojs/cloudflare ^13.7.0 → ^14.1.3` (guest site). Clears the three astro XSS advisories (GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2). Root `vite` override raised `^7.3.5 → ^8.0.13` (astro 7 requires vite 8) with workspace devDeps restored to `^8.0.13`, and the `esbuild` override floor raised `^0.25.0 → ^0.27.0`. `compressHTML: true` pinned in all astro configs to preserve Astro 6 whitespace output.
- Updated dependencies [f951187]
  - @osn/ui@1.5.2
  - @pulse/api@0.24.5

## 0.16.7

### Patch Changes

- Updated dependencies [e01206c]
  - @osn/client@2.5.1
  - @osn/ui@1.5.1

## 0.16.6

### Patch Changes

- @pulse/api@0.24.4

## 0.16.5

### Patch Changes

- Updated dependencies [98320d5]
  - @pulse/api@0.24.3

## 0.16.4

### Patch Changes

- @pulse/api@0.24.2

## 0.16.3

### Patch Changes

- Updated dependencies [f569c7c]
  - @pulse/api@0.24.1

## 0.16.2

### Patch Changes

- Updated dependencies [6b14961]
- Updated dependencies [6b14961]
- Updated dependencies [6b14961]
  - @pulse/api@0.24.0
  - @osn/client@2.5.0
  - @osn/ui@1.5.0

## 0.16.1

### Patch Changes

- Updated dependencies [630e98f]
  - @pulse/api@0.23.6

## 0.16.0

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

### Patch Changes

- Updated dependencies [f62784d]
  - @osn/client@2.4.0
  - @pulse/api@0.23.5
  - @osn/ui@1.4.6

## 0.15.12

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
  - @osn/ui@1.4.5
  - @pulse/api@0.23.4

## 0.15.11

### Patch Changes

- Updated dependencies [f4b9c6b]
  - @osn/client@2.3.3
  - @pulse/api@0.23.3
  - @osn/ui@1.4.4

## 0.15.10

### Patch Changes

- @pulse/api@0.23.2

## 0.15.9

### Patch Changes

- @pulse/api@0.23.1

## 0.15.8

### Patch Changes

- Updated dependencies [0a297de]
  - @osn/client@2.3.2
  - @osn/ui@1.4.3

## 0.15.7

### Patch Changes

- Updated dependencies [c981dee]
  - @osn/ui@1.4.2

## 0.15.6

### Patch Changes

- Updated dependencies [1dd9f6d]
  - @osn/client@2.3.1
  - @osn/ui@1.4.1

## 0.15.5

### Patch Changes

- Updated dependencies [47c83a6]
  - @osn/ui@1.4.0

## 0.15.4

### Patch Changes

- Updated dependencies [aed9d98]
- Updated dependencies [5055e1a]
- Updated dependencies [5055e1a]
- Updated dependencies [d81383d]
  - @pulse/api@0.23.0
  - @osn/ui@1.3.0
  - @osn/client@2.3.0

## 0.15.3

### Patch Changes

- Updated dependencies [f466a65]
  - @pulse/api@0.22.0

## 0.15.2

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

- Updated dependencies [8aeddf1]
- Updated dependencies [af2cf69]
- Updated dependencies [04e0bf2]
  - @osn/ui@1.2.0
  - @pulse/api@0.21.1
  - @osn/client@2.2.1

## 0.15.1

### Patch Changes

- Updated dependencies [c3cca40]
  - @osn/client@2.2.0
  - @pulse/api@0.21.0
  - @osn/ui@1.1.2

## 0.15.0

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
  - @pulse/api@0.20.0

## 0.14.0

### Minor Changes

- 34a912f: Pulse calendar page: a vertical-timeline agenda (`/calendar`) listing the events you're hosting or have RSVP'd Going / Maybe to, grouped by day with a continuous timeline axis on the left. Maybe RSVPs surface an inline reminder to confirm (I'm going) or drop (Can't make it). Backed by a new auth-gated `GET /events/calendar` endpoint + `listMyCalendarEvents` service (instrumented with the `pulse.calendar.events.fetched` metric and a `pulse.calendar.list_mine` span). The Calendar tab in the Explore nav now routes here.

  Also renames the RSVP "interested" status to "maybe" end-to-end (DB enum value, API wire value, metrics, and UI) — no legacy alias, as nothing is deployed yet. The per-event `allowInterested` toggle column keeps its name.

### Patch Changes

- Updated dependencies [34a912f]
  - @pulse/api@0.19.0

## 0.13.0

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
  - @pulse/api@0.18.0

## 0.12.1

### Patch Changes

- Updated dependencies [1a4e9d5]
- Updated dependencies [051daa8]
  - @pulse/api@0.17.1

## 0.12.0

### Minor Changes

- dd742dd: Pulse first-run onboarding: six-step `/welcome` flow with themed coral illustrations (welcome rings, editorial map, interest constellation, location pin drop, notifications ember, finish date stamp). Captures interests, location/notifications permissions, and reminder opt-in. Account-keyed server-side via a new `pulse_account_onboarding` table + `pulse_profile_accounts` mapping cache + new `GET /graph/internal/profile-account` ARC endpoint on `osn/api` — preserves the multi-account privacy invariant (accountId never on the wire). Server-side first-run gate redirects new users to `/welcome` and is idempotent on the completion POST. See `wiki/systems/pulse-onboarding.md`.

### Patch Changes

- Updated dependencies [dd742dd]
  - @pulse/api@0.17.0

## 0.11.1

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
  - @pulse/api@0.16.1
  - @osn/client@2.1.1
  - @osn/ui@1.1.1

## 0.11.0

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
  - @pulse/api@0.16.0

## 0.10.4

### Patch Changes

- Updated dependencies [f071cd9]
  - @pulse/api@0.15.2

## 0.10.3

### Patch Changes

- 7a075c7: Pulse: replace `csp: null` in `tauri.conf.json` with a strict Content-Security-Policy allowlist. `connect-src` permits Tauri IPC, `photon.komoot.io` (geocoding) and the local OSN/Pulse API ports; `img-src` permits `*.tile.openstreetmap.org` for Leaflet tiles. Closes S-L3.

## 0.10.2

### Patch Changes

- Updated dependencies [878e6c4]
  - @pulse/api@0.15.1

## 0.10.1

### Patch Changes

- 3b763e9: Add optional `price` to Pulse events.

  - `events.price_amount` (integer, nullable, minor units) + `events.price_currency` (text, nullable, ISO 4217) columns.
  - API accepts `priceAmount` in major units (decimal, cap 99999.99) + `priceCurrency` from a curated allowlist (USD, EUR, GBP, CAD, AUD, JPY). Enforced "both set or both null" invariant at the service layer.
  - Create-event form gets a price + currency input; badge shows "Free" when unset or 0, otherwise `Intl.NumberFormat`-formatted value.

- Updated dependencies [3b763e9]
  - @pulse/api@0.15.0

## 0.10.0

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
  - @pulse/api@0.14.0

## 0.9.2

### Patch Changes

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

- Updated dependencies [9de67a2]
  - @pulse/api@0.13.0

## 0.9.1

### Patch Changes

- @pulse/api@0.12.2

## 0.9.0

### Minor Changes

- 516c579: Add Explore page with editorial nav, category-filtered event cards, and heatmap map pane. Replaces EventList as home route. Extends design tokens with warm oklch accents and Instrument Serif typography.

## 0.8.20

### Patch Changes

- Updated dependencies [b57f0f6]
  - @pulse/api@0.12.1

## 0.8.19

### Patch Changes

- Updated dependencies [1d68593]
  - @osn/client@2.1.0
  - @osn/ui@1.1.0

## 0.8.18

### Patch Changes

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
- Updated dependencies [31957b4]
  - @osn/client@2.0.1
  - @osn/ui@1.0.1
  - @pulse/api@0.12.0

## 0.8.17

### Patch Changes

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

- Updated dependencies [6387b98]
  - @osn/client@2.0.0
  - @osn/ui@1.0.0
  - @pulse/api@0.11.10

## 0.8.16

### Patch Changes

- Updated dependencies [b1d5980]
  - @osn/client@1.1.0
  - @osn/ui@0.11.0
  - @pulse/api@0.11.9

## 0.8.15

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
  - @osn/ui@0.10.1
  - @pulse/api@0.11.8

## 0.8.14

### Patch Changes

- Updated dependencies [811eda4]
  - @osn/client@0.10.0
  - @osn/ui@0.10.0
  - @pulse/api@0.11.7

## 0.8.13

### Patch Changes

- @pulse/api@0.11.6

## 0.8.12

### Patch Changes

- Updated dependencies [dc8c384]
  - @osn/client@0.9.0
  - @osn/ui@0.9.0
  - @pulse/api@0.11.5

## 0.8.11

### Patch Changes

- Updated dependencies [9459f5e]
  - @osn/client@0.8.0
  - @osn/ui@0.8.0
  - @pulse/api@0.11.4

## 0.8.10

### Patch Changes

- Updated dependencies [2d5cce9]
  - @osn/client@0.7.0
  - @osn/ui@0.7.4
  - @pulse/api@0.11.3

## 0.8.9

### Patch Changes

- Updated dependencies [2a7eb82]
  - @osn/client@0.6.0
  - @osn/ui@0.7.3
  - @pulse/api@0.11.2

## 0.8.8

### Patch Changes

- Updated dependencies [ac6a86c]
  - @osn/client@0.5.1
  - @osn/ui@0.7.2
  - @pulse/api@0.11.1

## 0.8.7

### Patch Changes

- Updated dependencies [0edef32]
  - @pulse/api@0.11.0

## 0.8.6

### Patch Changes

- @pulse/api@0.10.2

## 0.8.5

### Patch Changes

- Updated dependencies [177eeea]
  - @pulse/api@0.10.1

## 0.8.4

### Patch Changes

- Updated dependencies [fe55da8]
  - @pulse/api@0.10.0

## 0.8.3

### Patch Changes

- @pulse/api@0.9.10

## 0.8.2

### Patch Changes

- @pulse/api@0.9.9

## 0.8.1

### Patch Changes

- Updated dependencies [e2e010e]
  - @osn/client@0.5.0
  - @pulse/api@0.9.8
  - @osn/ui@0.7.1

## 0.8.0

### Minor Changes

- e2f4c25: Add DropdownMenu component to @osn/ui; redesign Pulse header with full-width layout, expanding create-event button, and avatar dropdown menu

### Patch Changes

- Updated dependencies [e2f4c25]
  - @osn/ui@0.7.0

## 0.7.12

### Patch Changes

- Updated dependencies [d691034]
  - @osn/ui@0.6.0
  - @pulse/api@0.9.7

## 0.7.11

### Patch Changes

- 09a2a60: Add four-tier environment model (local/dev/staging/production). Local env gets debug log level and OTP codes printed to terminal; all other environments default to info. Disable SO_REUSEPORT on all servers so stale processes cause EADDRINUSE errors instead of silently intercepting requests. Add email validation message to registration form. Remove Vite devtools plugin.
- Updated dependencies [09a2a60]
  - @osn/ui@0.5.2
  - @pulse/api@0.9.6

## 0.7.10

### Patch Changes

- @pulse/api@0.9.5

## 0.7.9

### Patch Changes

- aa256af: Inline base: variant prefixes for Tailwind v4 JIT compatibility; add cursor-pointer to Button; deprecate bx(). Add @source directive for UI library scanning; wrap auth forms in Dialog modals with mutual exclusion.
- Updated dependencies [aa256af]
  - @osn/ui@0.5.1

## 0.7.8

### Patch Changes

- @pulse/api@0.9.4

## 0.7.7

### Patch Changes

- 33c6ba6: Multi-account P5: Profile UI components

  Add ProfileSwitcher (popover with profile list, switch, delete, create), CreateProfileForm, and ProfileOnboarding components to @osn/ui. Integrate ProfileSwitcher into Pulse event list header and ProfileOnboarding into Pulse settings page.

- Updated dependencies [33c6ba6]
  - @osn/ui@0.5.0

## 0.7.6

### Patch Changes

- Updated dependencies [fcd8e8f]
  - @osn/client@0.4.0
  - @osn/ui@0.4.2

## 0.7.5

### Patch Changes

- @pulse/api@0.9.3

## 0.7.4

### Patch Changes

- @pulse/api@0.9.2

## 0.7.3

### Patch Changes

- Updated dependencies [f2fbc2a]
  - @osn/client@0.3.2
  - @osn/ui@0.4.1

## 0.7.2

### Patch Changes

- 7030545: Migrate UI components to Zaidan (shadcn-style component library for SolidJS)

  Adds Kobalte-backed headless UI primitives (Button, Input, Label, Card, Badge, Dialog, Popover, Tabs, RadioGroup, Checkbox, Textarea, Avatar) to @osn/ui as the shared design system. Replaces inline Tailwind class patterns across both @osn/ui auth components and @pulse/app with these reusable primitives.

- Updated dependencies [7030545]
  - @osn/ui@0.4.0

## 0.7.1

### Patch Changes

- 5520d90: Rename all "user" data structure references to "profile" terminology — User→Profile, PublicUser→PublicProfile, LoginUser→LoginProfile, PulseUser→PulseProfile. Login wire format key renamed from `user` to `profile`. "User" now exclusively means the actual person, never a data structure.
- Updated dependencies [5520d90]
  - @osn/client@0.3.1
  - @osn/ui@0.3.1
  - @pulse/api@0.9.1

## 0.7.0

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
  - @osn/ui@0.3.0
  - @pulse/api@0.9.0

## 0.6.11

### Patch Changes

- 098fd01: Upgrade vite from v6 to v8 with devtools, bump astro to 6.1.5
- Updated dependencies [098fd01]
  - @osn/ui@0.2.2

## 0.6.10

### Patch Changes

- @pulse/api@0.8.2

## 0.6.9

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).
- Updated dependencies [8732b5a]
  - @osn/client@0.2.1
  - @osn/ui@0.2.1
  - @pulse/api@0.8.1

## 0.6.8

### Patch Changes

- 3df372a: Upgrade oxlint (0.16 -> 1.59) and oxfmt (0.20 -> 0.44) with improved configuration: add vitest, node, jsx-a11y plugins; enable perf category; add import sorting and Tailwind class sorting; fix lefthook pre-commit auto-fix

## 0.6.7

### Patch Changes

- Updated dependencies [7349512]
  - @pulse/api@0.8.0

## 0.6.6

### Patch Changes

- @pulse/api@0.7.6

## 0.6.5

### Patch Changes

- @pulse/api@0.7.5

## 0.6.4

### Patch Changes

- @pulse/api@0.7.4

## 0.6.3

### Patch Changes

- Updated dependencies [e8b4f93]
  - @pulse/api@0.7.3

## 0.6.2

### Patch Changes

- Updated dependencies [f87d7d2]
  - @pulse/api@0.7.2

## 0.6.1

### Patch Changes

- @pulse/api@0.7.1

## 0.6.0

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
  - @pulse/api@0.7.0

## 0.5.1

### Patch Changes

- Updated dependencies [cab97ca]
  - @pulse/api@0.6.0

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
  - @pulse/api@0.5.0

## 0.4.0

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

- Updated dependencies [97f35e5]
- Updated dependencies [97f35e5]
- Updated dependencies [97f35e5]
  - @osn/ui@0.2.0
  - @osn/client@0.2.0
  - @pulse/api@0.4.4

## 0.3.0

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

### Patch Changes

- Updated dependencies [cf57969]
  - @osn/core@0.4.0
  - @osn/client@0.1.0

## 0.2.11

### Patch Changes

- Updated dependencies [d8e3559]
  - @osn/api@0.4.3

## 0.2.10

### Patch Changes

- Updated dependencies [3a0196b]
  - @osn/core@0.3.2

## 0.2.9

### Patch Changes

- @osn/core@0.3.1
- @osn/api@0.4.2

## 0.2.8

### Patch Changes

- Updated dependencies [623ad9f]
  - @osn/core@0.3.0

## 0.2.7

### Patch Changes

- 9caa8c7: Add user handle system

  Each OSN user now has a unique `@handle` (immutable, required at registration) alongside a mutable `displayName`. Key changes:

  - **`@osn/db`**: New `handle` column (`NOT NULL UNIQUE`) on the `users` table with migration `0002_add_user_handle.sql`
  - **`@osn/core`**: Registration is now an explicit step (`POST /register { email, handle, displayName? }`); OTP, magic link, and passkey login all accept an `identifier` that can be either an email or a handle; JWT access tokens now include `handle` and `displayName` claims; new `GET /handle/:handle` endpoint for availability checks; `verifyAccessToken` returns `handle` and `displayName`
  - **`@osn/api`**: `createdByName` on events now uses `displayName` → `@handle` → email local-part (in that priority order)
  - **`@osn/pulse`**: `getDisplayNameFromToken` updated to prefer `displayName` then `@handle`; new `getHandleFromToken` utility

- Updated dependencies [9caa8c7]
  - @osn/core@0.2.0
  - @osn/api@0.4.1

## 0.2.6

### Patch Changes

- Updated dependencies [05a9022]
  - @osn/api@0.4.0
  - @osn/core@0.1.1

## 0.2.5

### Patch Changes

- 89b104c: Add latitude/longitude columns to the events schema, store geocoordinates from Photon autocomplete in the create form, and display an "Open in Maps" link on each EventCard using coordinates when available or text-based search as a fallback.
- Updated dependencies [89b104c]
  - @osn/api@0.3.0

## 0.2.4

### Patch Changes

- @osn/api@0.2.3

## 0.2.3

### Patch Changes

- b8a40bc: Add toast notifications for event create, delete, and error states using solid-toast

## 0.2.2

### Patch Changes

- a9329a6: Refactor App.tsx into focused modules: lib/types.ts, lib/auth.ts, components/CallbackHandler.tsx, components/CreateEventForm.tsx, components/EventCard.tsx, components/EventList.tsx

## 0.2.1

### Patch Changes

- 75f801b: Implement OSN Core auth system.

  - `@osn/core`: new auth implementation — passkey (WebAuthn via @simplewebauthn/server), OTP, and magic-link sign-in flows; PKCE authorization endpoint; JWT-based token issuance and refresh; OIDC discovery; Elysia route factory; sign-in HTML page with three-tab UI; 25 service tests + route integration tests
  - `@osn/osn`: new Bun/Elysia auth server entrypoint at port 4000; imports `@osn/core` routes; dev JWT secret fallback
  - `@osn/db`: schema updated with `users` and `passkeys` tables; migration generated
  - `@osn/client`: `getSession()` now checks `expiresAt` and clears expired sessions; `handleCallback` exposed from `AuthProvider` context
  - `@osn/pulse`: `CallbackHandler` handles OAuth redirect on page load; fix events resource to load without waiting for auth; fix location autocomplete re-triggering search after selection
  - `@osn/api`: HTTP-level route tests for category filter and invalid startTime/endTime

- Updated dependencies [75f801b]
  - @osn/core@0.1.0
  - @osn/client@0.0.3
  - @osn/api@0.2.2

## 0.2.0

### Minor Changes

- 7d3f9dd: Add events CRUD UI to Pulse: create-event form with validation, location autocomplete via Photon (Komoot), delete support, Eden typed API client replacing raw fetch, shadcn design tokens, and fix for newly created events not appearing in the list due to datetime truncation.

### Patch Changes

- Updated dependencies [7d3f9dd]
  - @osn/api@0.2.1

## 0.1.1

### Patch Changes

- 880e762: Add @osn/client package with OAuth 2.0 + PKCE auth core, SolidJS and React adapters. Wire AuthProvider into Pulse.
- Updated dependencies [880e762]
- Updated dependencies [880e762]
  - @osn/client@0.0.2
  - @osn/api@0.2.0

## 0.1.0

### Minor Changes

- 51abbcc: Add events CRUD UI to Pulse: create-event form with validation, location autocomplete via Photon (Komoot), delete support, Eden typed API client replacing raw fetch, shadcn design tokens, and fix for newly created events not appearing in the list due to datetime truncation.

### Patch Changes

- Updated dependencies [51abbcc]
  - @osn/api@0.1.1

## 0.0.2

### Patch Changes

- ade0a12: Remnant @solidjs/start bugs
