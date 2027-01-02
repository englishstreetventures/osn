# @shared/ui

## 0.31.11

### Patch Changes

- 54917ce: Tests: the popover curve test no longer fails on a slow frame, new cases hold that an overlay plays its exit when its start time reads slightly late, and the checklist popover test no longer retries its close.

## 0.31.10

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.31.9

### Patch Changes

- 803c518: `Checkbox`, `Switch`, `RadioGroup`, `Button`, `OtpInput` and `Orb` no longer throw in Solid's development build, which the dev server and tests use, when a value prop is written as a condition, such as `checked={isOpen() && isMine()}`. The production build has no such check.

## 0.31.8

### Patch Changes

- b27eb5c: The popover, the dialog and the dropdown menu read a caller's `ref` as the element arrives, not in the component's body, so Solid's dev build no longer reports an untracked read for each one drawn.

## 0.31.7

### Patch Changes

- e6d806f: While Musubi signs someone in to one of our own apps, the page draws the moving orb above the app's name and says "Signing you in…", then "Taking you back…". Other companies' apps, and every other wait on the page, keep the words they had. `@shared/ui` and `@osn/auth-ui` change only what they say about where the orb goes.

## 0.31.6

### Patch Changes

- 26a64c5: The `Select` chevron takes the system colour in a forced-colours theme: `CanvasText`, or `GrayText` when disabled. It was nearly invisible on a dark-themed page under a light contrast theme.

## 0.31.5

### Patch Changes

- c0655ac: - **`Modal`**: a dialog opened again as its last close finishes stays open, and that close calls neither `onClose` nor `afterClose`.
  - **`AvailabilityMark`**: in a box too narrow for its disc and its word side by side, the word stands under the disc, whole.

## 0.31.4

### Patch Changes

- ddb81e3: The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

  The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

  `cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.

## 0.31.3

### Patch Changes

- 6a0b785: A focused `Input`, `Select` or `Textarea` on the ground fill draws an outline in a Windows contrast theme, which drops the ring.

## 0.31.2

### Patch Changes

- 7722c87: Cire host and vendor portals: the new brand's colours. Dark mode takes the brand sheet's near-black green and its gold. Light mode takes its ivory, with near-black green ink, and gold replaces the greens that acted as accents: attending chairs, picked households, pressed buttons, holder ticks, the run sheet's own-row bar and the focus ring.

## 0.31.1

### Patch Changes

- 771bcbd: `@cire/ui` drops its `UsernameInput` and the `./username-input` export; use `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input`. `@cire/host`'s add-host field renders `ProfileHandleInput`, which looks as before; its suggestion list now draws the portal menu's panel and eyebrow label, and the active suggestion takes the command palette's gold wash at the 6px corner, fading only under the pointer, with a 2px inset focus ring while the arrow keys move it or once the pointer leaves the list. The arrow keys scroll the active suggestion into view. `@shared/ui`'s `ProfileHandleInput` browser tests also check the ink fill's type floor, the claim face's type size and a press on either side of the box firing `onFocus` once each.
- 9e24c6c: `Input` and `ProfileHandleInput` with `type="search"` draw the browser's clear "×" in the design's own colours: the placeholder colour at rest and the text colour under the pointer, at the field's type size, and the system text colour in a forced-colours theme. The browser still decides when it shows, so a disabled or read-only field shows none. A search field drawn with `controlClass` by hand takes the same look from the new `controlSearchClearClass(fill)`; `controlClass` and `controlInnerClass` return what they did before, so other fields carry none of these classes.

## 0.31.0

### Minor Changes

- 8a3ddd1: Add `ProfileHandleInput` (`@shared/ui/ui/profile-handle-input`): a text field with its "@" inside the box, muted until a character is typed, taking `Input`'s props so a caller's `ref`, `role` and `aria-*` reach the input. `UsernameInput` now renders it; its props and look do not change.

## 0.30.0

### Minor Changes

- 97ef377: UsernameInput shows its @ inside the field, muted until the person types. Its wrapper is now the control box (`controlBoxClass`, new in `control.ts` with `controlInnerClass`), so the @ and the handle read as one word on a rounded field or a pill, and `class` now reaches that box. `Input` exports `FACE_ATTRIBUTES`; its own classes do not change. The lab's `Username` story shows empty and filled fields on the ground and ink fills, rounded and as a pill.

## 0.29.2

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.

## 0.29.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.

## 0.29.0

### Minor Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.
- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.

## 0.28.0

### Minor Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.

## 0.27.0

### Minor Changes

- 841861e: `@shared/ui`'s `Popover` takes `modal`, and `PopoverContent` takes `variant="accent"` (cire's portal look, on the app's `--elev-2`), `padding="loose"`, `motion` (a caller's own entry, exit and corner in place of the house's), `flipAlign={false}` (keep the alignment asked for), `focusRing={false}` (no focus ring or contrast-theme outline) and `container={null}` (render where it is written, as UI SDK does). `PopoverTitle` and `PopoverDescription` join it. The panel's start/end flip is worked out each time UI SDK places it, so a prop change on an open panel can flip it. `cire/host`'s date and colour pickers, the checklist row's assign and time popovers, the rail's module card and the RSVP table's reply key move onto it from UI SDK's popover, with the same look, motion, placement and focus; `lib/droplet.ts` drops its own flip. `shadcn/no-restyle` lets a call site set `gap-*` on `PopoverContent`, whose children are the caller's. The lab shows the accent panel with a title and description under cire's mapping, in both themes.
- e45c9b2: `@shared/ui`'s `Tooltip` runs on UI SDK's popover instead of Kobalte's tooltip, and its label becomes a keyboard stop: a `<button>` described by the explanation, which shows its panel at once on keyboard focus and draws the house focus ring inside the label's own edge. The panel mounts only while it is open, renders into an open modal dialog, and lets Escape go on when the pointer opened it, except inside a dialog or a popover, which keep open. cire's RSVP badges, run-sheet flag and top-bar role chip gain the tab stop, and so do cire's `TipNote` badges (a household's Opened, Sent or Deactivated mark, a co-host's role), which stay on the page's one tooltip panel and take the label's classes, now exported as `tooltipLabelClass` from `@shared/ui/ui/tooltip-classes`; the end-to-end suite Tabs onto an RSVP badge; the lab's Tooltip story says so.

## 0.26.0

### Minor Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.

## 0.25.1

### Patch Changes

- 973346b: A dragged `Dialog` sheet no longer writes `animation-duration` on its panel or scrim; the spring's length goes only into `transition-duration`, which the exit hold waits on. The exit hold's TSDoc says it counts CSS transitions as well as CSS animations. Tests catch the sheet's moves by `transitionrun`, and hold that a closing sheet stays on the page until its slide or fade has ended.

## 0.25.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same props and markup. `@shared/ui`'s `Dialog` and `Popover` are components rather than Kobalte's namespaces, and they, `DropdownMenu` and their panels keep their exit animations through the new `ui/exit-hold` module, which waits on the panels' own animations, not on one running inside them such as a countdown, and keeps a closed panel that still holds focus on the page until Kobalte gives focus back, so it never falls to `<body>`. `@osn/auth-ui`'s step-up sheet gives focus back to a button its host disabled while the sheet was open, once the host enables it again. `@shared/rp-auth`'s `session` is an accessor, not a resource: `undefined` until the probe answers, and it never suspends. `@cire/ui`'s sign-in press flushes its pending state before it starts the sign-in leg, so the button and its status line say "Connecting to musubi…" before the page leaves.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`.

## 0.24.3

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.

## 0.24.2

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 0.24.1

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

## 0.24.0

### Minor Changes

- 943535d: `Card` takes `padding="section"`: 12px inside below the `md` breakpoint (768px) and 20px from it, for a card that holds a whole section of a page, so a phone gives that width to the rows inside.

## 0.23.0

### Minor Changes

- bbff448: Every copy action leads its words with one copy glyph. `@shared/ui` adds `CopyGlyph` (`@shared/ui/ui/copy-glyph`): lucide's `copy` at 14px and a 1.75 stroke, hidden from assistive technology, in the control's own ink or, with `tone="tertiary"`, the resting-icon ink. `@osn/auth-ui`'s two Copy buttons (recovery codes, setup key) lead with it in Musubi's resting-icon ink; pulse's share sheet leads Copy link with it, and its destinations fade their colours without their focus outline. Musubi's browser tests hold the glyph on both Copy buttons; the lab shows it under `shared/ui/display`.

## 0.22.0

### Minor Changes

- 7bf6464: `DialogContent` takes `presentation="bottom"`: a bottom sheet at every width, with the same place, corners, safe-area inset, slide, scrim and drag-to-close as `presentation="sheet"` below `md`, for a caller that decides for itself when a sheet is wanted.
- 9abc079: `Stat` draws its figure in the working face (`--ui-font-body`), light and tabular, rather than the display face, whose old-style 0 reads as the letter O; and takes `size="lg"` for the figure a page leads with.

## 0.21.0

### Minor Changes

- db00a32: - `@shared/ui`: `NoticeAction`, from `@shared/ui/ui/notice`, is the underlined button that ends a notice's line ("Try again", "Lost your passkey?"). It keeps the line's ink, is underlined at rest and set at 500, draws `Button`'s focus ring, and is `type="button"`.
  - `@osn/auth-ui`: `InlineAction` and its `./InlineAction` export are gone; `SignIn` and `LoadFailed` draw `NoticeAction`. `LoadFailed` is exported as `./LoadFailed` and takes `retrying`, which takes Try again away while a retry is out; a Try again pressed with focus on it leaves focus on the line meanwhile, and gets it back if the retry fails.
  - `@musubi/social`: the profile list's failed-load line is `@osn/auth-ui`'s `LoadFailed`, the Security views' line; what it says does not change. `PageErrorBoundary`, the account-deletion screens and `/confirm/:requestId` draw `NoticeAction`; nothing changes on screen.
  - `@tools/lab`: the `NoticeActions` story in `shared/ui/feedback`, and `NoticeAction` on the overview.

## 0.20.2

### Patch Changes

- b378067: A fourth radius role, `--ui-radius-menu-row` (`rounded-ui-menu-row`): the corner of a row inside a menu panel. `DropdownMenu`'s rows in both looks and `MENU_TOUCH`'s rows read it. It falls back to `--ui-radius-sm`, so an app that maps none draws its rows where they were: pulse's and cire's stay at 6px. An app can now round its menu rows like its list rows without raising `--ui-radius-sm`, which the drawn `Checkbox`'s 16px box reads too and would turn round. The default menu's frozen test reads the new class name and holds a row's corner at `--ui-radius-sm` while no menu-row corner is mapped, a case that also passes on the code before the change.

## 0.20.1

### Patch Changes

- 9aab460: Every browser test now starts on a clean page. One setup file, named in the browser project's `setupFiles`, runs after each test: it unmounts every render, closes any dialog or popover left open, waits until the `aria-hidden` writes Kobalte queues as a menu unmounts have landed, puts back the attributes `<html>` and `<body>` had when the file loaded, scrolls to the top and turns media emulation off. A test that followed one which left a menu open could start while `<body>` was still hidden, so a `getByRole` straight after `render` found nothing. Each file's own copies of these steps are gone, and `button.browser.test.tsx` turns forced colours on before each test rather than once per file. No component changes.

## 0.20.0

### Minor Changes

- ca94e62: A `Dialog` sheet below `md` can be dragged down by its title row, or by its body once scrolled to the top, to close it. It follows the finger, its scrim fading with it; let go past a quarter of its height or after a flick it closes through `onOpenChange(false)` on a no-bounce spring started at the finger's speed, and otherwise springs back. Under reduced motion it still follows the finger and fades once let go. `DialogContent` takes `dismissible`, which refuses the drag, Escape and a press outside while false; the step-up sheet, the profile switcher and the delete-organisation confirmation pass it while their call runs. The rubber band and the spring move to `@shared/ui/lib/spring`. The lab gains a `DialogSheetDrag` story.

## 0.19.1

### Patch Changes

- c4bd23e: Tests only: 32 cases go that another `@shared/ui` case was seen to fail for under a hand break of the source line each guarded, and the primitives, form and modal browser tests unmount between cases. No component changes.

## 0.19.0

### Minor Changes

- 057f124: A long `Dialog` keeps its title in view. The panel, sheet or card, is capped at 85% of the window at every width and scrolls; `DialogHeader` sticks to its top with no line under it, and a 16px fade from `--ui-surface` comes in under it over the first 16px of scroll on a CSS scroll timeline, the same under reduced motion, since it moves nothing. A browser without scroll timelines keeps the hairline. The panel's scroll padding follows the header's height, so a field reached with Shift+Tab arrives with its label clear of the header and the fade; a header taller than a third of the panel stops sticking; and focus the trap wraps onto a control out of view scrolls the panel to show it. Pulse's guest list takes the shared cap in place of its own. `tokens.css` adds `scroll-edge-timeline` and `scroll-edge-fade`. Musubi, `@osn/auth-ui` and pulse record it in their `DESIGN.md`; the lab adds a `DialogScrollEdge` story.

## 0.18.0

### Minor Changes

- db8c428: `Checkbox`, `RadioGroup` and `Switch` draw on one rule: the control sits on its words' first line whatever their length, 8px from them, at prose leading; a chosen radio's 8px dot sits in the centre of its 16px circle; options are 8px apart in a column and 16px in a row; keyboard focus is the house outline, 2px off. `align` is gone (every control sits on the first line). `RadioGroup` and `Checkbox` take `touch`: below `md` each row is a 44px target and the space between options stays even, with nothing around it moving. `RadioGroupItem` takes a `description`. Musubi's deletion flow and the recovery-codes box use `touch` in place of their own row classes; Pulse's attendance setting puts each option's line under its words, and Pulse maps `--ui-choice-edge` to its `--subtle`, so an unchosen radio's edge clears 3:1 (it was 1.10–1.31:1 on `--input`, an edge nobody could see on a dark card); Pulse's and Musubi's contract tests hold the choice edge at 3:1 on every ground in both themes.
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

## 0.17.1

### Patch Changes

- 7b90b0c: `Button`'s `ghostDanger` takes no fill on hover, so its red ink stays at 4.5:1 or better against the page or card behind it in Musubi's light and dark themes.

## 0.17.0

### Minor Changes

- da04fab: A `Dialog` sheet slides. Below `md`, `DialogContent presentation="sheet"` rises from its own height below the bottom edge over `--ui-dur-slow` and falls back over `--ui-dur-base`, both on the new `--ui-ease-sheet` token (`cubic-bezier(0.32, 0.72, 0, 1)`), at full opacity and unscaled, with its scrim fading on the same pace; closed part-way up or reopened part-way down it turns round from where it is. It moves by CSS transitions through two new utilities, `animate-sheet-in` and `animate-sheet-out`, beside two keyframes that move nothing and tell Kobalte how long to keep a closing sheet mounted. Under reduced motion it does not slide: it fades in and out with its scrim, in place, on the same pace and curve, with no transform on any frame; a new `sheet-hidden` utility holds where a sheet starts and ends, its own height below the edge or, under reduced motion, in place and transparent. At `md` and up, and with `presentation="centred"`, nothing changes. `DialogOverlay` takes the same optional `presentation`. Every sheet changes with it: Musubi's dialogs below `md`, `@osn/auth-ui`'s step-up, "Generate a new set?" and "Create a new profile", and pulse's share sheet. Musubi's, pulse's and `@osn/auth-ui`'s design documents say so; the lab adds a `DialogSheetSlide` story and lists the new curve.

## 0.16.0

### Minor Changes

- ed7813d: `Button` presses: while a pointer or a held Space presses it, it scales to 0.97 over `--ui-dur-fast` on `--ui-ease-out` and eases back when let go, in every app that draws it (Musubi, `@osn/auth-ui`'s views, pulse). It sets `scale`, so a call site's `transform` stays. No press while disabled, busy or `aria-disabled`, at `size="inline"`, or under `prefers-reduced-motion: reduce`. The colour fade keeps Tailwind's 150ms and curve. Musubi's and `@osn/auth-ui`'s `DESIGN.md` name the press beside the orb, and the lab's `shared/ui/Button` gains a `Press` story.

## 0.15.3

### Patch Changes

- 90c891b: `Dialog` takes its shadow, its scrim and its sheet corners from the design-token contract.

  - `@shared/design-tokens` adds a scrim role, `--ui-scrim` (`bg-ui-scrim`), in its own `scrim` group of `CONTRACT_COLOR_TOKENS`. It sits in no contrast pair, so no app has to map it; unmapped it is black at 50%.
  - `DialogContent` casts `--ui-elev-2`, as `Modal` and a raised `Card` do, instead of Tailwind's `shadow-xl`. Musubi and pulse map no elevation, so their dialogs now cast `0 8px 24px rgb(0 0 0 / 0.12)`.
  - `DialogOverlay` and `Modal`'s `::backdrop` both paint `--ui-scrim`. Musubi's and pulse's dialog scrims paint the same pixels as before (black at 50%).
  - The sheet presentation keeps square bottom corners at every width below `md`; between 640px and 767px they were round.
  - The lab's colour story shows the new role, and its cire mapping carries cire's scrim.
  - Musubi's `DESIGN.md` records the elevation and scrim it leaves unmapped.

## 0.15.2

### Patch Changes

- 6dd5ff4: Three browser test files pass when Vitest runs each test again in the same page (`--repeats`). `data.browser.test.tsx` clears the page and scrolls back to the top after each test. A page keeps the orb's module once it arrives, so in the two busy-button files a repeat checks that a busy button draws the orb at once; the room the orb waits in, when its fetch starts, and the fetch after a failed one are checked on the first run only, which each test reads from Vitest's repeat index. The test of a failed fetch waits for its own run's fetch, not one an earlier run made. Neither file sleeps for a fixed time: the failed-fetch test waits for an idle callback queued after the button's and then for its own import of the orb to fail, and the load test waits for an idle callback queued after the button's, then checks that the one fetch started after the button turned busy. No component changes.

## 0.15.1

### Patch Changes

- 2035748: `Modal`'s comment on its keyword curves says why its exit does not read the new `--ui-ease-exit`: its `ease-in` speeds up as the dialog goes, and the Kobalte overlays' exit curve slows down. Its stylesheet is unchanged. `overlay-motion.browser.test.tsx` holds `Dialog`, `Popover` and the default menu closing on `--ui-ease-exit`, apart from `--ui-ease-out`, and `dialog-default.browser.test.tsx` holds an unmapped `Dialog`'s entry and exit on `cubic-bezier(0.22, 1, 0.36, 1)`.

## 0.15.0

### Minor Changes

- 9a86d64: `CardTitle` reads its weight from the design-token contract's title weight, `--ui-weight-title`, through `font-ui-title`, and falls back to 600, the `font-semibold` it carried before, as `DialogTitle` does. No app maps the token, so every card title draws exactly as before: a snapshot of the title's computed style written before the change still passes. Pulse imports `Card` but draws no `CardTitle`. An app whose house style stops at 500 maps the token once instead of passing a class to each title.

### Patch Changes

- e275448: `card-default.browser.test.tsx` says which apps draw the unmapped card title it holds: pulse and cire, which map no title weight. Musubi maps 500, and the metrics dashboard and the lab draw its 500. The test and its snapshot are unchanged.

## 0.14.0

### Minor Changes

- 5bc7db4: `DialogTitle` reads its weight from the design-token contract's title-weight role, `--ui-weight-title`, through the utility `font-ui-title`, as `Badge` does, and falls back to 600, the `font-semibold` it carried before. The token's comments in `tokens.css` and `index.ts` name both parts that read it. No app maps the token, so pulse's three dialogs, Musubi's and the auth views draw their titles exactly as before; a snapshot of the title's computed style written before the change still passes, and pulse's browser tests check 600 under pulse's own stylesheet. An app whose house style stops at 500 maps the token once instead of passing a class to each title.

  An app that wants its overlays to fade without scaling sets `--ui-scale-enter` and `--ui-scale-exit` to 1. Every Kobalte overlay then changes only its opacity; `Modal`'s exit scale stops too, while its rise and sink stay, and its entry keeps its own `scale(0.98)`, so it still grows as it opens. No component changed for this: the browser tests now prove it, and the design-token wiki page describes it. Default motion is unchanged.

### Patch Changes

- 5684587: `DropdownMenu`'s default separator draws only its 1px hairline. It renders as an `<hr>`, which kept preflight's 1px top border in the panel's ink, and that border covered the hairline in pulse's menus; Musubi's menus look the same as before, because its base styles already painted that border in the hairline colour. In a contrast theme, which replaces the fill with the page colour, the separator draws its top border, so the line still shows there. The accent separator cire's menus draw now does the same in a contrast theme, where it showed no line before; outside one it is unchanged.

## 0.13.0

### Minor Changes

- 2c2906f: A title weight in the token contract, and `Badge` reads it.

  - `@shared/design-tokens`: new role token `--ui-weight-title`, the weight a shared part sets a short title or a tag in, read through the utility `font-ui-title` (`--font-weight-ui-title` in `@theme inline`). It falls back to 600. `CONTRACT_SCALAR_TOKENS.fontWeight` lists it, and the agrees test fails if `tokens.css` does not alias it. The README's contract table gains it, with the `field` and `sheet` radius roles it was missing.
  - `@shared/ui`: `Badge`'s label reads `font-ui-title` in place of `font-semibold`, so an app sets its weight once with `--ui-weight-title`. No app maps it, so every badge still draws at 600. `Badge`'s props refuse `innerHTML`, `innerText` and `textContent` (`SafeProps`). `Badge` carries no focus classes: a label takes no focus, so it draws no ring and removes no outline. A frozen snapshot of the unmapped badge's computed style, written before the change, holds pulse's look.
  - `@tools/lab`: `Badges` shows both treatments and gains a treatment control; new `BadgeWeights` shows every badge unmapped and under `--ui-weight-title: 500`, captioned with the computed weight. The theming story's unmapped column also clears the weight token.
  - `@pulse/web`: the token-contract browser test checks pulse's three badges compute 600 under its own stylesheet.

- 3424e05: `OtpInput` fits a phone, names its boxes from a label, and puts focus where it says.

  - The boxes share the column's width, up to 48px each and 48px tall; from a 328px column up the row is the same six 48px squares, 8px apart. Narrower, the gaps close to 4px before the boxes shrink, so the boxes are 40px wide in a 260px column, and the row still fits a 212px one.
  - An empty box's edge is the ink at 55%, which reads at 3:1 on a light and a dark ground, and the boxes take the text fields' `field` corner.
  - New optional `aria-labelledby` (the visible label's id): the group takes the label's name and box N is named "<label> Digit N". Without it the names stay "Verification code" and "Digit N".
  - New optional `aria-describedby`, set on every box; every box is `aria-invalid` while `status` is `error`.
  - `autofocus` and the refocus after an error focus box 1 one task later, once it is enabled, so they land when the caller re-enables the boxes in the same run and inside a Kobalte dialog.
  - Focus draws the text field's 2px `--ui-focus` ring 2px off the ground, with an outline a contrast theme paints on the focused box only; colours fade on the contract's fast step.
  - The value has no gaps: focus past the first empty box moves to it, typing over a digit replaces it, Backspace, Delete and a cut remove one, and an autofill of the whole code is taken whole (no box has `maxlength`).

  The lab's `shared/ui/forms` group draws it as `Otp`, `OtpStates` and `OtpNarrow`. Musubi's `DESIGN.md` records the boxes' edge and corner, and that a screen gives the code row at least 260px on a phone.

- ae53236: New `Skeleton` (`@shared/ui/ui/skeleton`): the block a list or panel shows in place of each line, row, field, button, card or chip while it loads.

  - `standsFor` names what the block stands in for and sets its corner: `line` (`rounded-ui-sm`), `row` (`rounded-ui-md`, the default and the fallback for an unknown value), `field` (`rounded-ui-field`, the role `Input` and `Select` read), `control` (`rounded-ui-control`, the role `Button` reads), `card` (`rounded-ui-lg`) or `pill` (`rounded-ui-pill`).
  - `width` and `height` are spacing steps (`48` is 12rem); no width fills the container. Both are always inline, so a caller's `w-*` or `h-*` cannot resize the block. It never runs wider than its container, a numeric width does not shrink in a flex row, and a size that is not a finite number of at least 0 is refused (full width, or a 1rem height).
  - Every block fills with `--ui-surface-sunk`, with no edge. In a forced-colours theme, which repaints that fill as the page's `Canvas`, it draws a 1px edge the theme paints in its text colour. It pulses on Tailwind's `--animate-pulse` behind `motion-safe:`, so it stands still for a reader who asked for reduced motion.
  - One `aria-hidden` div with no role and no children; `class` carries placement only, and no other prop reaches it.

  Nothing imports it yet. The lab's `shared/ui/feedback` group draws it as `Skeletons`, `SkeletonGrounds`, `SkeletonInPlace` and `SkeletonPlayground`, and the overview has an entry. The package README's list of primitives names `Skeleton`, `Switch`, `Textarea`, `Label` and `Fieldset`.

## 0.12.0

### Minor Changes

- 3abdb2b: `Button` gains two opt-in props; a button that uses neither draws as before.

  `variant="link" size="inline"` is a link set inside a sentence: underlined at
  rest, in the sentence's own size, line height and weight, adding no height to
  the line. An `<a>` wearing `buttonVariants({ variant: "link", size: "inline" })`
  wraps with the text, and its focus ring closes round each line. A standalone
  `link` still underlines on hover only.

  `busy` marks a wait the button started. While busy it keeps keyboard focus, sets
  `aria-busy` and `aria-disabled`, refuses activation (a click, Enter, Space, and
  the form submission they would make, with or without an `onClick`), dims as a
  disabled button does except while focused from the keyboard, where it stays at
  full strength so its focus ring keeps its contrast, and draws the 20px `Orb`
  before the label the caller passes. The orb loads as a chunk of its own,
  fetched only by a page holding a `Button` that carries a `busy` prop.

  `ButtonProps` is now a union: `inline` goes with `link` only, and `busy` is not
  accepted at `icon` or `inline`. A caller holding a variant and a size in
  variables narrows them per member. The box classes (`inline-flex`, gap, no
  wrap, type step, weight) move from the base string into each box size; every
  existing variant and size keeps the same class set, except that `sm` drops the
  `text-ui-base` its own `text-ui-sm` overrode. No computed style changes.

  The lab's `shared/ui/Button` gains `Inline` and `Busy` stories, and its
  Playground a `busy` control.

- bceeafe: `Field` takes `labelTreatment`, `"caps"` by default or `"plain"`. A field that
  does not pass it draws exactly as before, so cire's forms do not change.

  `plain` draws the label as `Label` draws it by default: the words as written,
  full ink, weight 500, the control type step. The hint, the errors, the gaps and
  the wiring (`id`, `aria-describedby`, `aria-invalid`) are the same in both, and
  `labelHidden` wins over either. `Label` and the plain label take their classes
  from one file, `label-classes.ts`, so the two cannot drift; `Label` draws as
  before.

  `Field` now reads its `hint` once and holds it, so a hint written as JSX is
  built once rather than on every read. It still follows a hint that changes or
  goes away, and the DOM it draws is unchanged.

  The lab's `shared/ui/forms` gains `PlainLabels` and `FieldPlayground`.

- 4ce452e: Add `Orb` (`@shared/ui/ui/orb`): a dotted sphere drawn into a canvas that moves
  while something is in progress, in one of nine states at 20 or 64px. Its ink
  is the text colour it inherits, so it reads on whatever ground that text is set
  for. It moves for five seconds at most, then holds one still frame; it holds
  that frame from the start under `prefers-reduced-motion: reduce` and follows a
  change of that preference. It stops drawing off screen and in a hidden tab,
  keeps every orb on one animation loop and one clock, sizes its bitmap from the
  box it measures, and caps it at two device pixels per CSS pixel. The canvas is `aria-hidden`; it
  belongs inside a control whose own label says what is happening. `Button`'s
  `busy` draws it.

  The drawing engine is upstream's thinking-orbs engine (MIT), vendored byte for
  byte into `shared/ui/vendor/thinking-orbs/` at a pinned commit. The export
  points TypeScript at a types-only `src/ui/orb-api.ts`, so a consumer's type
  check never reads the engine.

  The lab gains `shared/ui/Orb` (`States`, `InButtons`, `Playground`) and an
  `Orb` row on the `shared/ui` overview.

  `scripts/verify-vendored-anti-slop.sh` becomes `scripts/verify-vendored.sh
  <tree> [base-ref] [repo-root]`, which checks any vendored tree; CI's
  `script-tests` job runs it on every tree `scripts/vendored-trees.txt` lists.

## 0.11.1

### Patch Changes

- f2c7a76: Every written motion value left in these packages states its reason, so `house/no-literal-motion` and `scripts/check-motion-literals.ts` pass: `Modal`'s keyword easings, the toast's curves and spinner, pulse's onboarding rings, pin and their staggers, its live and brand pulses, and the landing sites' hovers and reveals, which have no motion tokens. Pulse's own motion now reads the token of its job: the calendar's reminder buttons, the onboarding chips and the explore card lift on `--ui-dur-fast` (120ms), the onboarding step and the header's "Create new event" button and label on `--ui-dur-base` (200ms), and the onboarding progress fill on `--ui-dur-slow`, all on `--ui-ease-out`. The explore card animates `border-color`, `translate` and `box-shadow` by name rather than `transition-all`.

## 0.11.0

### Minor Changes

- d3fe597: Overlays leave faster and smaller than they arrive, and each motion token says what it is for. `tokens.css` adds `--ui-dur-exit` (80ms), `--ui-scale-enter` (0.96), `--ui-scale-exit` (0.98), `--ui-distance-enter` (24px) and `--ui-distance-exit` (8px), each with a one-line job comment, and `CONTRACT_SCALAR_TOKENS.motion` lists them. `animate-out` runs `--ui-dur-exit`; `zoom-in` and `zoom-out` replace `zoom-in-95` and `zoom-out-95` and read the scale tokens. Under `prefers-reduced-motion: reduce`, `animate-in` and `animate-out` run nothing: the old reduced-motion rule matched no overlay, so `Dialog`, `Popover` and the default `DropdownMenu` still moved.

  In `@shared/ui`, `Dialog`, `Popover` and both `DropdownMenu` looks take their scale from the tokens; `Popover`, `Tooltip` and the default menu grow from their trigger. `Tooltip` opens after 400ms, goes at once with no exit (the pointer can still cross onto it), and a neighbour opened within 300ms of another closing carries `data-instant` and does not animate. `Modal` exits in 150ms by default (was 200ms), sinking 8px to 0.98 rather than 24px, and its backdrop fades out with it. Musubi's `DESIGN.md` names the shared overlay motion; the lab's motion story reads the new duration.

## 0.10.3

### Patch Changes

- 6c81633: `Button`, and anything wearing `buttonVariants`, hides its focus outline instead of removing it, so in a Windows contrast theme (forced colours), which drops the focus ring, keyboard focus draws a 2px outline. Outside a contrast theme nothing changes.

## 0.10.2

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.

## 0.10.1

### Patch Changes

- 5be7d49: `Textarea`'s note on the resize prop names `@cire/ui/lib/auto-size` as the auto-sized frame it guards against. A comment only; nothing renders differently.

## 0.10.0

### Minor Changes

- 770d7c8: `Input`, `Textarea` and `Select` gain three sizes and a fill. `form` and `form-compact` are 34px, with `md`'s and `sm`'s sides and type; `touch` is a guest's field, 46px with 16px type on a phone and 44px from 640px. `fill="ink"` draws the edge and fill from the text colour at 55% and 4.5%, its placeholder in the secondary ink taken 15% toward the text colour so it holds 4.5:1 inside the well, focuses with the house outline and keeps 16px type below 640px, for a field on a surface the page does not choose. `Input` gains the `claim` face (an invitation's code: centred capitals, with the browser's spelling help off and a phone's keyboard in capitals) and the `amount` face (centred). The `code` face sets no attribute, so musubi's profile-ID field keeps its markup.

  `Input` and `Select` take a fixed height at every size, so no field's height comes from the platform's font: a `Select` is now 28px at `sm` and 36px at `md`. `Select` draws its own chevron, 12px or 10px in from the right edge, with the value clear of it; its `class`, `classList`, `style` and `hidden` go on a box round it that places and sizes the field. With no fill, every class string at `sm` and `md` is unchanged.

- 3507ec6: `DropdownMenu` gains checkbox, radio and link rows and an `accent` look. `DropdownMenuCheckboxItem` (a trailing check, or `Switch`'s own track and thumb with `indicator="switch"`), `DropdownMenuRadioGroup` and `DropdownMenuRadioItem` (a check on the chosen row), and `DropdownMenuItem as="a"`, a real anchor that the browser follows on a click, a tap, Enter or Space, closes its menu after its own click, keeps only a web, path, `mailto:` or `tel:` address, and adds `noopener noreferrer` to its caller's `rel` whenever it opens another tab or window. `DropdownMenuTrigger` and `DropdownMenuGroup` refuse `innerHTML`, `innerText` and `textContent`, as the other parts do. `DropdownMenuContent` takes `variant="accent"`, cire's portal menu: the raised panel with the floating shadow, rows in full ink, a 10% accent wash in readable accent ink when highlighted, an inset keyboard ring, and a pop open at the app's own `--dur-fast` and `--ease-out`, with no exit. `DropdownMenuLabel` takes `tone="eyebrow"`. `DropdownMenuHandle` hands a list the menu its root holds, so the one-menu-for-a-list pattern imports nothing from Kobalte. With a modal dialog open, the panel portals into it, as `PopoverContent` does. The default look, and where it portals with no modal open, are unchanged, except in a contrast theme (forced colours): there a focused default row and a focused `treatment="pill"` trigger now draw an outline, so focus stays visible in that theme. Two new subpaths with no Kobalte in them: `@shared/ui/ui/menu-classes` holds every class the menu renders, and `@shared/ui/ui/menu-touch-classes` holds `MENU_TOUCH`, the 44px rows a surface without Kobalte's menu draws.

## 0.9.0

### Minor Changes

- d158559: `Checkbox`, `RadioGroup` and `RadioGroupItem` are native inputs inside their labels, with nothing from Kobalte. `aria-label`, `aria-labelledby`, `aria-describedby`, `aria-invalid`, `disabled`, `name`, `value`, `id` and `required` land on the input, and a label is JSX, so it can hold a link or a second line. Both stay controlled: a change the caller refuses never shows as made, and a `RadioGroup`'s `value` is now required (`""` for none chosen).

  New props: `box` (`drawn`, the default and pulse's look, unchanged; or `native`, the browser's own box when ticked and a hairline edge when not, at 13px either way), `size` (`md` or `sm` label), `align` (`start` centres the box on a wrapped label's first line, and a drawn label there takes prose leading), and on `RadioGroup` `orientation` (`native` puts 16px between radios in a row, 8px in a column). `Checkbox` gains `description`, inside the label, and `note`, under the row and outside the label. A disabled drawn box fades to 50%; pulse passes `disabled` nowhere today, so nothing it draws moves.

  `Checkbox`, `RadioGroup` and `Switch` put the caller's value back once mounted, so a form state the browser restored before hydration never shows; and in a Windows contrast theme their drawn box, circle and track draw keyboard focus as an outline, and a chosen drawn radio keeps its dot and a switch its thumb, so pulse's forms read in a contrast theme where they did not.

## 0.8.0

### Minor Changes

- db781eb: `Chip` gains `variant="outline"` (a 1px border at 40% of the tone, no ground, at the filled chip's height), `treatment="tag"` (a label in sentence case at normal spacing, drawn as cire's hand-written tags were) and a `danger` tone. Filled `success`, `pending` and `accent` chips now tint at 8%, so their words clear 4.5:1 on a pale theme; the neutral chip renders the classes it did before. `Chip` spreads the rest of a span's safe props and takes a layout class, and drops a `title`.
- f6a7516: `Notice` gains a `size` — `md`, the default box; `sm`, the same box compact; `inline`, no box at all, for the error line under a field — and an `accent` tone, a standing note in the accent's readable ink. `danger`, `warn` and `success` now lead with a circled icon (a cross, an exclamation mark, a tick) drawn inline in the tone's ink and sized from the text step, in place of a text glyph; the read words are unchanged. A new `mark` prop draws an app's own icon and read word in the same slot. A new `fill` prop lets an `sm` or `md` box drop its tint (`fill="none"`) and keep its border and ink; the type refuses `fill` on the `inline` line, which has no box. With no `size` and no `tone`, a notice renders the classes it did before.

### Patch Changes

- 7dc0fd8: `Chip`'s note on why `danger` is outlined by default gives the reason that still holds and cire's measured figure. The lab's cire mapping draws cire's darker light-theme error red.

## 0.7.5

### Patch Changes

- 94a7824: The token contract gains a `field` radius role for text inputs: `rounded-ui-field`, mapped through `--ui-radius-field`. `Input`, `Textarea` and `Select` take their corner from it rather than from `control`, so an app can give its buttons pill ends without making its fields pills. It falls back to `--ui-radius-control`, then `--ui-radius-md`, so an app that maps no field radius renders as before.

## 0.7.4

### Patch Changes

- cca20c1: Move `playwright` from 1.62.1 to 1.64.1. The browser-test tier now runs on
  Chromium 156.0.8078.4 (revision 1248), the same build the E2E suite drives.

## 0.7.3

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.

## 0.7.2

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

## 0.7.1

### Patch Changes

- 1b2c026: `Modal` lays out nothing while closed, whatever classes it carries. A `frame` panel's `flex`, or a caller's own `flex`, beat the browser's rule that hides a closed `<dialog>`, so a modal kept mounted while closed drew as a bordered, shadowed strip at the top of whatever positioned it. A modal that was laid out while closed also opened with no entry transition; it now enters on its `opacity` and `transform` transitions.

## 0.7.0

### Minor Changes

- f8b31e1: `Table` takes `scroll="page"`: the frame clips sideways instead of scrolling, so a pinned head row sticks to the page under the call site's offset; page mode has no tab stop and no region, and the table names itself. `label` is required in box mode only. `Table` also takes `frame="none"`, `Th` takes `srOnly` for a head kept for assistive technology under a visible copy, and `DropdownMenuItem` types `disabled`. The dropdown menu's content, item, label and separator, and `PopoverContent`, take `SafeProps`, so none accepts `innerHTML`, `innerText` or `textContent`; `DropdownMenuContent` types `onCloseAutoFocus`, and `PopoverContent` `onCloseAutoFocus` and `onInteractOutside`, for a menu or popover opened from a plain button. The lab shows a table scrolling with the page.

## 0.6.2

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.

## 0.6.1

### Patch Changes

- 18b1291: Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.

## 0.6.0

### Minor Changes

- 5c0c03e: `Th` and `Td` take a `pin` variant for a table whose head row or first column
  must stay in view while it scrolls: `Th pin="top"` holds a head at the top of
  the table's box, `Th pin="top-start"` the corner head, and `Td pin="start"` a
  first-column cell at the start edge. A pinned cell is sticky, paints the page
  ground so rows passing under it never show through, and the start column
  carries a full hairline on its end edge. To hold a head row as rows scroll by,
  give `Table` a height to scroll within (`max-h-*`, `overflow-y-auto`),
  `isolate`, `relative`, and scroll padding a little larger than the head row
  and the pinned column (`scroll-pt-*`, `scroll-ps-*`) so focus is never left
  under a pinned cell. Nothing changes for a cell without `pin`.

## 0.5.1

### Patch Changes

- 5ab88f0: Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.

## 0.5.0

### Minor Changes

- 745c4ea: `@shared/ui` gains `Tooltip` (`@shared/ui/ui/tooltip`): a short label that
  explains itself on hover. One `text` string feeds both copies — hidden text
  inside the trigger, which a screen reader reads once, and a panel a mouse user
  sees on hover, which is `aria-hidden` and which the trigger does not point at.
  The trigger is a plain inline-block `<span>`, so it adds no tab stop. The lab
  shows it under shared/ui/overlays.

## 0.4.4

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.4.3

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.4.2

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.

## 0.4.1

### Patch Changes

- 4aaec17: Type-check shipped source at the guest invite site's browser floor. Each package
  states `lib` ES2022 in its own `tsconfig.json` (with DOM for `@shared/rp-auth`,
  `@shared/toast` and `@shared/ui`), and `@shared/color`, `@shared/design-tokens`
  and `@shared/legal` extend `base.json` with no ambient types instead of the Node
  preset, whose `bun-types` declare built-ins newer than the floor. An ES2023 or
  later library method, such as `toSorted`, now fails `check`. The tests of `@shared/color`, `@shared/design-tokens` and `@shared/ui`
  move to `tests/tsconfig.json`, which `check` also runs, so the shipped-source
  program loads no `@types/node`; `@shared/color` and `@shared/design-tokens` tests
  are type-checked for the first time. No runtime change.

## 0.4.0

### Minor Changes

- e3a0858: Remove `cn()` from `@shared/ui/lib/utils`, and the `tailwind-merge` dependency it was the only reason for. Nothing called it. `clsx()` stays and is the one way to join classes: a component writes its defaults with the `base:` variant, so a caller's unprefixed utility wins through the cascade and no conflict needs settling at runtime.

### Patch Changes

- 891cf37: `Checkbox` and `RadioGroupItem` now show a focus ring when they take keyboard focus. Keyboard focus lands on the hidden input, so the visible box and circle now draw the ring from the input's focus.

## 0.3.2

### Patch Changes

- 6ae0a17: `Modal` closes past an endless animation inside it, such as a loading spinner. It used to wait on every running animation before calling `close()`, and an endless one never finishes, so the dialog stayed invisible but modal, with the page behind it inert.

## 0.3.1

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.

## 0.3.0

### Minor Changes

- 14b3f56: Add `Switch` (`@shared/ui/ui/switch`), an on/off control for a change that
  takes effect at once: a native `<input type="checkbox" role="switch">` inside
  its label. It is controlled, so it shows only the
  value it is given; `readOnly` keeps it focusable and at full contrast for
  someone who may read a setting but not change it, and `busy` holds it
  read-only and announced as busy while a change saves. The lab's form stories show each state.

## 0.2.4

### Patch Changes

- b229bf5: Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner.
  Comments and test strings only; no behaviour changes.

## 0.2.3

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.

## 0.2.2

### Patch Changes

- 82a106a: `Modal`'s `frame` panel now clips instead of hiding.

  `overflow: hidden` refuses the user a scrollbar and grants everything else: `scrollIntoView`, and the scroll the platform performs when focus lands on a descendant it believes sits outside the box. A dialog that accepts that slides sideways and never slides back. `overflow: clip` is not a scroll container and has no scroll offset to move.

  Both axes have to say `clip` — beside an `auto` axis, `clip` computes to `hidden` (CSS Overflow 3 §3.1) and buys nothing. A browser-tier test asserts the computed pair and that a `scrollIntoView` on an out-of-panel descendant leaves the dialog where it was.

## 0.2.1

### Patch Changes

- f3b4cd1: Wait on the condition, not on one macrotask, in the `Modal` browser tests.

  `tells the caller when the element closes itself` awaited a single
  `setTimeout(0)` before asserting that `open` had cleared. The dialog's `close`
  event is queued rather than synchronous — the test's own comment says so — but
  one `setTimeout(0)` yields exactly one macrotask, and on a loaded CI runner the
  handler had sometimes not run by then. It failed as `expected true to be false`:
  a scheduling race wearing the costume of the desync the test exists to catch,
  reddening a pull request that touched nothing in this package.

  Both that test and the reduced-motion exit case now use `vi.waitFor`, which
  polls until the assertion holds. A slow runner costs milliseconds instead of a
  false failure, and a genuine desync still fails — verified by removing the
  component's `close` listener and watching it go red.

  The two remaining fixed waits in the file are deliberate and now say so: each
  asserts that something does **not** happen over an interval, where a condition
  wait would return on its first tick and prove nothing.

## 0.2.0

### Minor Changes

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

- 21f3cff: `Modal` animates, and its exit works in every engine rather than only in Chrome

  Entry is `@starting-style` — pure CSS, no JavaScript, from-state taken by the
  browser when the element first renders.

  Exit could not be, and the reason is worth stating because the CSS-only answer
  looks like it should work. `close()` removes a dialog from the top layer
  _immediately_, so an exit transition has nothing left to paint. The platform's
  fix is the `overlay` property with `transition-behavior: allow-discrete`, which
  defers that removal — and `overlay` is **Chrome and Edge only**, unsupported in
  Safari and Firefox. On the surface this component was built for, cire's guest
  site, most traffic is mobile Safari, so a CSS-only exit would mean the dialog
  blinking away for nearly everyone who sees it.

  So `Modal` defers the `close()` call instead: it sets `data-closing`, lets its
  stylesheet run the exit, and closes once the element's animations have finished.
  It waits on `getAnimations({ subtree: true })` rather than a named transition,
  so an app animating the panel with Motion One or the Web Animations API is
  waited out the same way — the hook is animation-library-agnostic without naming
  a library. A reopen mid-exit is tracked by a token, so a stale close cannot land
  on a dialog somebody has just reopened.

  Timing is `--ui-modal-enter` and `--ui-modal-exit`, so an app retimes rather
  than restyles. `prefers-reduced-motion` drops both to 1ms rather than `none`:
  the exit is awaited, and a transition that never started is one there is nothing
  to wait for.

  **Callers must keep the modal mounted across the close** — `Modal` can only
  animate an element that is still in the document. `<Show when={x}>{() => <Modal
  open …>}</Show>` unmounts it the instant `x` goes null and the exit silently does
  not play. The docblock and `wiki/architecture/component-library.md` both say so,
  and the fix is to put the `Show` inside the modal.

  Eight new browser tests cover it, including that the dialog stays in the top
  layer while the exit runs, that something is genuinely animating rather than the
  attribute merely being set, that a reopen beats a stale close, and that an
  unmount mid-exit leaves nothing inert.

- 21f3cff: `Modal` mounts its children only while it is open, and exports `heldWhileClosing`

  Both came out of converting real overlays.

  **The children are gated.** `Modal` stays mounted so it can animate its exit,
  and that meant a modal which was merely _available_ rendered its body into every
  page offering it. In `cire/host` a live invite preview was rendering twice —
  once in the sticky side pane, once inside a closed dialog — competing for the
  same accessible name. Children mount when `open` goes true and unmount once the
  exit has finished, so an expensive body costs nothing until it is asked for and
  is still there to be animated away.

  **`heldWhileClosing`** is for the other shape: a body that cannot render without
  a value which closing sets to null. Confirming a plan closes the modal
  correctly and unmounts the body on the same tick, so what fades away is an empty
  bordered box. The helper keeps the last non-null value for exactly as long as
  the exit needs it, and is a no-op for a modal whose contents stand on their own.

- 21f3cff: `Modal` gains `frame`, and stops leaking the user agent's dialog padding

  `frame` is for a panel that must not scroll: it drops the panel's own padding
  and overflow and makes it a column flex container, so a child can own the
  scrollport while a close button or a sticky action bar stays put beside it. The
  default shape — the panel scrolls, the panel is padded — cannot express that,
  because anything inside a scrollport scrolls away with the content.

  `base:p-0` rather than simply omitting the padding, and that is the part worth
  knowing: the user-agent stylesheet gives every `<dialog>` `padding: 1em`, so a
  component that writes no padding rule ships a 16px band the caller cannot see in
  its own markup. It put cire's sticky action bar 16px above the bottom edge it is
  supposed to sit on.

  Two fixes on the way out of a dialog, both found by the same conversion.
  `close()` now dispatches the `close` event where the environment has no
  `HTMLDialogElement.close` — without it the fallback shut silently and `open`
  desynced, which is the one failure the component's close listener exists to
  prevent. And `getAnimations` is guarded the way `showModal` already was, since
  jsdom has no Web Animations API and the unguarded call was a `TypeError` on
  every close.

- 21f3cff: Lift cire's `Field`, `Select`, `Meter` and `Table` into `@shared/ui`, on the token contract

  The last of the primitives that existed twice in cire's two portals and nowhere
  shared. `Field` is the label-hint-error scaffolding — it hands the caller `id`,
  `aria-describedby` and `aria-invalid` through a function rather than rendering
  the control itself, which is what keeps a hint a _description_ instead of
  silently becoming part of the input's accessible name. `Fieldset`, `Select`,
  `Meter`, `meterPct`, `Table`, `Th` and `Td` come with it.

  `Input` and `Textarea` now share one control box with `Select` (`ui/control`),
  so the three line up in a column instead of being three near-misses, and all
  three take `size` — `md` for a form, `sm` for a control inside a table row. The
  prop omits the native `size` attribute rather than shadowing it, so passing a
  character count is a compile error. `Textarea` gains `resize`, which a passed
  `class="resize-none"` could not do reliably: both classes land on the element
  and Tailwind resolves the conflict by stylesheet order, not attribute order.

  Two off-contract values fixed along the way. `Input` and `Textarea` set a ring
  offset from `--color-background`, which is not a contract token and resolves to
  nothing outside the two apps that happen to declare it; `UsernameInput`'s
  "available" message was a fixed `text-green-600` that does not follow the theme.
  Both now read the contract. `UsernameInput` also extends `InputProps` rather
  than the raw element props, so the `size` it forwards reaches the box it names.

  Covered by 30 new tests in the real-Chromium tier — sizes that are genuinely
  different sizes, an `aria-invalid` border a person can see, a label that reaches
  its control, a rejected save that does not take the caret with it, a table that
  scrolls under the keyboard, and a meter whose fill is transformed rather than
  resized. Each primitive has a bench in `@tools/lab`.

- 21f3cff: New `Modal`, built on the platform's `<dialog>` + `showModal()` rather than on
  Kobalte.

  **The choice was a measurement, not a preference.** `@cire/invites` and
  `@cire/landing` carry no Kobalte, and importing `@kobalte/core/dialog` costs
  **15.3 KB gzip** on top of a bare Solid bundle (2,270 → 17,564 bytes) against
  **~11.7 KB of headroom** in each — so a Kobalte-backed shared Modal does not
  fit in either, and adopting it would mean re-baselining the guest site's budget
  by roughly 9% on the surface people load on mobile data at a wedding.

  Most of that 15 KB buys behaviour the browser now does natively: `showModal()`
  gives a focus trap, Escape-to-close, background inertness and a `::backdrop`
  pseudo-element. What remains is reactive open/close, a backdrop-click that does
  not misfire, and the accessible name.

  **The top layer is the substantive win.** A `showModal()` dialog renders outside
  the normal flow, so it is immune to the trap that already cost this repository a
  bug: a `transform` on any ancestor becomes the containing block for
  `position: fixed` descendants _and_ a stacking context no `z-index` escapes.
  Motion One leaves its final inline `transform` on everything it animates, which
  is what put cire's RSVP toast under the sheet it fired beneath. All nine
  hand-rolled overlays here are `position: fixed` in a portal, each one an animated
  ancestor away from that. A browser test renders the Modal inside a transformed,
  `z-index: 2147483647` ancestor and asserts it is still the topmost element at its
  own centre — the bug class stops being possible rather than being avoided by
  convention.

  `@musubi/social` and `@pulse/web` keep the existing Kobalte-backed `Dialog`;
  nothing about it changes.

  Also adds a browser test project to `@shared/ui`. Almost everything worth having
  about `<dialog>` is unobservable in a DOM shim — the top layer, the focus trap,
  inertness, `::backdrop` — so a shim assertion that the element exists would pass
  just as happily against a `<div>` wearing the same classes.

- 21f3cff: Lift `EmptyState`, `Notice`, `Stat`, `Chip` and `SafeProps` out of the two cire
  portals, re-keyed onto the design-token contract.

  All four existed twice — `cire/host` and `cire/vendor` — with **identical code
  and different docblocks**, each recording its own app's history of the drift
  that produced it. Both histories are worth keeping, so the merged docblocks
  carry both lessons: `EmptyState` says why it centres (seven copies set
  `items-start` _and_ `text-center`, two rules fighting visibly) **and** why it
  has a border at all (a copy without one reads as a list that failed to load,
  not one with nothing in it yet).

  **`Chip`'s tones are renamed to roles.** `live`/`active`/`quoted` became
  `success`/`pending`/`accent`: a shared component cannot know that "quoted" is a
  state a vendor puts an enquiry in, and an app maps its own word onto the role at
  the call site. That is also what stops a second product needing a second set of
  tones. The original values were raw Tailwind palette (`bg-green-500/15`), which
  are fixed sRGB and do not move when the theme flips — a blue chip that reads on
  a dark ground is a bright smear on a light one.

  **`SafeProps` is no longer cire-local.** It omits `innerHTML`, `innerText` and
  `textContent` from an element's props, because dom-expressions assigns
  `innerHTML` as unescaped markup — so any primitive that spreads rest props
  type-checks `<Notice innerHTML={vendorName} />`, which reads like ordinary prop
  passing and is a script tag.

  Adds a Tailwind build and a token mapping to `@shared/ui`'s browser project. The
  package ships no CSS, which is right for the package and useless for a test: an
  unresolvable contract utility emits nothing at all, so without a real build
  every colour assertion compares two empty strings and the suite goes green
  having measured an unstyled document. The mapping is deliberately synthetic —
  it exists so roles can be told apart, since under the contract's neutral
  fallbacks an unmapped library has no brand and `accent-ink` and `ink` are the
  same greyscale.

- 21f3cff: Re-key every `@shared/ui` primitive onto the `@shared/design-tokens` contract.
  Fifteen components; `grep -rE '(bg|text|border|ring)-(background|foreground|card|popover|primary|secondary|muted|accent|destructive|input|ring)' shared/ui/src/ui` now returns nothing.

  The `base:` mechanism is unchanged — the built CSS is still
  `:where(.base\:bg-ui-ground){background-color:var(--ui-ground,#fff)}`, so
  component defaults keep zero specificity and a consumer's own class still wins.

  **This fixes a live defect as a side effect.** The destructive `Button` and
  `Badge` hard-coded `base:text-white`, so they never read
  `--destructive-foreground` at all — meaning the dark-mode contrast fix in
  `@musubi/social` and `@pulse/web` was inert for the two components it was
  meant to protect. Both now use `text-ui-on-danger` and pick it up.

  Two mappings worth recording, because the obvious reading is wrong. shadcn's
  `--accent` is a **neutral** in both consuming apps, so `bg-accent` and
  `focus:bg-accent` map to `bg-ui-surface-sunk`, not to `--ui-accent-soft`,
  which means a tint of the accent. And `hover:bg-primary/90` keeps its opacity
  as `hover:bg-ui-accent/90` rather than moving to `--ui-accent-strong`: the
  named token is a different colour from a 90%-opacity primary, and this change
  is not allowed to alter how anything renders. `--ui-accent-strong` stays part
  of the contract for product components that want a real hover colour.

  `bg-black/50` on the dialog scrim stays a literal. A scrim is black in both
  themes; it is not a theme colour and the contract has no role for it.

  One test moved with it: `ProfileSwitcher` picks the confirm button out of two
  "Delete" buttons by variant, so its class check is now `ui-danger`. The
  assertion is unchanged in substance.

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

- 21f3cff: Table cells get `align`, `tone` and `valign`, and stop colliding with the native attribute

  `Th` and `Td` take alignment, a muted tone and vertical alignment as props. A
  class override was never really an override: two Tailwind utilities on one CSS
  property resolve by stylesheet order rather than by their order in `class`, so
  `<Td class="text-right">` against the component's own `text-left` was a coin
  flip. 21 such overrides in `cire/host` are props now.

  Both types `Omit` the native `align` attribute rather than intersecting it.
  `<td align>` is a deprecated attribute typed `"left" | "center" | "right"`, and
  intersecting narrows the prop to the one value both unions share — so
  `align="end"` failed with `Type '"end"' is not assignable to type '"center"'`,
  which points nowhere near the cause. The same collision `Input`'s `size` has.

  `Table` sets `font-ui-body` itself, which three call sites were adding by hand.

### Patch Changes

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

- 21f3cff: `Modal` guards `close()` the same way it already guarded `showModal()`

  jsdom gives `<dialog>` an `open` property that reflects the attribute, so
  `dialog.open` reads true there — while `close()` is missing entirely. The unmount
  handler's bare `ref.close()` was therefore a `TypeError`, and because it threw
  from a cleanup it took down the whole test file it was tidying up after rather
  than just the modal: eighteen failures in a suite where two were real.

  Both directions now go through a guarded helper — `showModal()` or the `open`
  attribute on the way in, `close()` or removing it on the way out.

- 21f3cff: `Modal` degrades instead of throwing where `<dialog>` is unimplemented

  jsdom implements no part of `<dialog>` — `showModal` is `undefined` there, not
  merely inert — so calling it unguarded is a `TypeError` that takes the whole
  render down. `Modal` now falls back to the `open` attribute: a non-modal dialog,
  visible and with its contents reachable, without the top layer, focus trap or
  Escape that the method is what provides.

  That is a test environment rather than a browser, but the same is true of any
  server render, and a component that throws where it cannot do its best work is
  worse than one that degrades.

- 21f3cff: `Modal`'s reduced-motion behaviour gets a browser test, and a `prefers-reduced-motion` command to write it with

  The 1ms clamp is load-bearing rather than cosmetic: the exit is _awaited_, so a
  transition that was never started is one there is nothing to wait for. `none`
  would leave `getAnimations()` empty — which happens to work, but takes the close
  down a different path from the one every other engine uses.

  The only assertion that existed for it went with the hand-rolled overlay the
  component replaced, and nothing put it back. Two cases now cover the duration
  and, more usefully, that the awaited exit still resolves — a modal that never
  finished closing under reduced motion would be a dialog nobody could dismiss.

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

- 21f3cff: Adopt `@shadcn/lint`'s `no-unknown-classes` at `error`, and fix the dead
  animation classes it found.

  `Dialog`, `DropdownMenu` and `Popover` spelled their transitions the way
  shadcn/ui does — `data-[expanded]:animate-in`, `fade-out-0`, `zoom-in-95`. Those
  class names come from the `tailwindcss-animate` plugin, which this repository
  has never installed, and no stylesheet here defines them. **The three overlays
  did not animate at all**, in four apps, and nothing could see it: every gate
  reads class strings or types, and a class that generates no CSS is invisible to
  both.

  The utilities are now defined in `@shared/design-tokens`, built on the motion
  tokens already there, so there is one mechanism and no dependency to install.
  `Modal` is unaffected — it is the platform `<dialog>` and animates through
  `@starting-style`.

  `DialogContent` also carried `slide-out-to-left-1/2` and
  `slide-in-from-top-[48%]`, a Tailwind v3-era workaround for `transform`
  clobbering the centring translate during an animation. v4 compiles
  `translate-x-*` to the standalone `translate` property, so the keyframes cannot
  clobber it and the four utilities are deleted rather than reimplemented.

  _Verified 2026-09-17 — `@tailwindcss/cli` on `translate-x-[-50%]` emits
  `--tw-translate-x: -50%; translate: var(--tw-translate-x) var(--tw-translate-y)`._

  The rule needs two pieces of configuration to be honest, and both are in
  `oxlintrc.json` with the reason beside them. An `allow` list covers plain CSS
  class names (`cal-*`, `onb-*`, `ui-toast*`, …) that a stylesheet defines and a
  Tailwind build cannot know about. An override turns the rule off in `cire/ui`,
  `osn/auth-ui`, `shared/toast` and `shared/sortable` — the plugin finds a
  package's theme by walking up to a stylesheet that imports tailwindcss, those
  four have none, and without one it reports real contract utilities like
  `tracking-ui-wider` as unknown. `shared/ui` and `tools/lab` are deliberately not
  in that list: each carries a stylesheet the plugin can find, so the theme
  resolves and the rule tells the truth there.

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

- 21f3cff: Take `shadcn/no-restyle` and `shadcn/no-arbitrary-values` to `error`.

  Both were at zero across every surface before the severity moved, so this locks
  in the migration rather than announcing one. `no-restyle` carries
  `allow: ["layout"]` — where a component sits is the caller's business, its
  colour, shape, typography and elevation are not — plus a contract letting
  `gap-*` through on the nine containers whose children are the caller's, since a
  Card or a Modal cannot know how far apart the things put inside it should be.
  That is the same configuration `.oxlintrc.restyle.json` was measuring against,
  now promoted into the real config; the measuring file is no longer needed.

  Both rules were proved to fire on a deliberate violation before their zero was
  trusted, as `no-unknown-classes` was: a probe component carrying `bg-red-500`,
  `rounded-full` and `text-lg` on a `<Button>` plus `p-[13px]` and
  `text-[0.9rem]` on a `<span>` produced five errors and a non-zero exit, and was
  then removed.

- 21f3cff: Give the shared primitives variants for the treatments call sites were spelling out by hand.

  `Modal` and `DialogContent` take a `presentation`, so a bottom sheet is one
  choice rather than an anchor, a radius, a pair of squared corners and a
  safe-area inset that five call sites across three products had each spelled out
  differently. The sheet's top radius reads a new `--ui-radius-sheet` token, which
  defaults to `--ui-radius-lg` so an app can make that grip pronounced without
  touching its cards.

  Also: `Badge` gains an `eyebrow` treatment, `Label` a `tone` and `size`,
  `Avatar` a `ring` for overlapping stacks, `Card` a `variant`/`elevation`/`radius`,
  `PopoverContent` a `padding`, `DialogClose` a `glyph` treatment,
  `DropdownMenuLabel` an `identity` tone, `TabsTrigger` a `size`, `Td` `code` and
  `indent`, and `Input` a `face` for identifier fields.

## 0.1.1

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

## 0.1.0

### Minor Changes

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

- ac41e37: `Modal` animates, and its exit works in every engine rather than only in Chrome

  Entry is `@starting-style` — pure CSS, no JavaScript, from-state taken by the
  browser when the element first renders.

  Exit could not be, and the reason is worth stating because the CSS-only answer
  looks like it should work. `close()` removes a dialog from the top layer
  _immediately_, so an exit transition has nothing left to paint. The platform's
  fix is the `overlay` property with `transition-behavior: allow-discrete`, which
  defers that removal — and `overlay` is **Chrome and Edge only**, unsupported in
  Safari and Firefox. On the surface this component was built for, cire's guest
  site, most traffic is mobile Safari, so a CSS-only exit would mean the dialog
  blinking away for nearly everyone who sees it.

  So `Modal` defers the `close()` call instead: it sets `data-closing`, lets its
  stylesheet run the exit, and closes once the element's animations have finished.
  It waits on `getAnimations({ subtree: true })` rather than a named transition,
  so an app animating the panel with Motion One or the Web Animations API is
  waited out the same way — the hook is animation-library-agnostic without naming
  a library. A reopen mid-exit is tracked by a token, so a stale close cannot land
  on a dialog somebody has just reopened.

  Timing is `--ui-modal-enter` and `--ui-modal-exit`, so an app retimes rather
  than restyles. `prefers-reduced-motion` drops both to 1ms rather than `none`:
  the exit is awaited, and a transition that never started is one there is nothing
  to wait for.

  **Callers must keep the modal mounted across the close** — `Modal` can only
  animate an element that is still in the document. `<Show when={x}>{() => <Modal
  open …>}</Show>` unmounts it the instant `x` goes null and the exit silently does
  not play. The docblock and `wiki/architecture/component-library.md` both say so,
  and the fix is to put the `Show` inside the modal.

  Eight new browser tests cover it, including that the dialog stays in the top
  layer while the exit runs, that something is genuinely animating rather than the
  attribute merely being set, that a reopen beats a stale close, and that an
  unmount mid-exit leaves nothing inert.

- ac41e37: `Modal` mounts its children only while it is open, and exports `heldWhileClosing`

  Both came out of converting real overlays.

  **The children are gated.** `Modal` stays mounted so it can animate its exit,
  and that meant a modal which was merely _available_ rendered its body into every
  page offering it. In `cire/host` a live invite preview was rendering twice —
  once in the sticky side pane, once inside a closed dialog — competing for the
  same accessible name. Children mount when `open` goes true and unmount once the
  exit has finished, so an expensive body costs nothing until it is asked for and
  is still there to be animated away.

  **`heldWhileClosing`** is for the other shape: a body that cannot render without
  a value which closing sets to null. Confirming a plan closes the modal
  correctly and unmounts the body on the same tick, so what fades away is an empty
  bordered box. The helper keeps the last non-null value for exactly as long as
  the exit needs it, and is a no-op for a modal whose contents stand on their own.

- ac41e37: `Modal` gains `frame`, and stops leaking the user agent's dialog padding

  `frame` is for a panel that must not scroll: it drops the panel's own padding
  and overflow and makes it a column flex container, so a child can own the
  scrollport while a close button or a sticky action bar stays put beside it. The
  default shape — the panel scrolls, the panel is padded — cannot express that,
  because anything inside a scrollport scrolls away with the content.

  `base:p-0` rather than simply omitting the padding, and that is the part worth
  knowing: the user-agent stylesheet gives every `<dialog>` `padding: 1em`, so a
  component that writes no padding rule ships a 16px band the caller cannot see in
  its own markup. It put cire's sticky action bar 16px above the bottom edge it is
  supposed to sit on.

  Two fixes on the way out of a dialog, both found by the same conversion.
  `close()` now dispatches the `close` event where the environment has no
  `HTMLDialogElement.close` — without it the fallback shut silently and `open`
  desynced, which is the one failure the component's close listener exists to
  prevent. And `getAnimations` is guarded the way `showModal` already was, since
  jsdom has no Web Animations API and the unguarded call was a `TypeError` on
  every close.

- ac41e37: Lift cire's `Field`, `Select`, `Meter` and `Table` into `@shared/ui`, on the token contract

  The last of the primitives that existed twice in cire's two portals and nowhere
  shared. `Field` is the label-hint-error scaffolding — it hands the caller `id`,
  `aria-describedby` and `aria-invalid` through a function rather than rendering
  the control itself, which is what keeps a hint a _description_ instead of
  silently becoming part of the input's accessible name. `Fieldset`, `Select`,
  `Meter`, `meterPct`, `Table`, `Th` and `Td` come with it.

  `Input` and `Textarea` now share one control box with `Select` (`ui/control`),
  so the three line up in a column instead of being three near-misses, and all
  three take `size` — `md` for a form, `sm` for a control inside a table row. The
  prop omits the native `size` attribute rather than shadowing it, so passing a
  character count is a compile error. `Textarea` gains `resize`, which a passed
  `class="resize-none"` could not do reliably: both classes land on the element
  and Tailwind resolves the conflict by stylesheet order, not attribute order.

  Two off-contract values fixed along the way. `Input` and `Textarea` set a ring
  offset from `--color-background`, which is not a contract token and resolves to
  nothing outside the two apps that happen to declare it; `UsernameInput`'s
  "available" message was a fixed `text-green-600` that does not follow the theme.
  Both now read the contract. `UsernameInput` also extends `InputProps` rather
  than the raw element props, so the `size` it forwards reaches the box it names.

  Covered by 30 new tests in the real-Chromium tier — sizes that are genuinely
  different sizes, an `aria-invalid` border a person can see, a label that reaches
  its control, a rejected save that does not take the caret with it, a table that
  scrolls under the keyboard, and a meter whose fill is transformed rather than
  resized. Each primitive has a bench in `@tools/lab`.

- ac41e37: New `Modal`, built on the platform's `<dialog>` + `showModal()` rather than on
  Kobalte.

  **The choice was a measurement, not a preference.** `@cire/invites` and
  `@cire/landing` carry no Kobalte, and importing `@kobalte/core/dialog` costs
  **15.3 KB gzip** on top of a bare Solid bundle (2,270 → 17,564 bytes) against
  **~11.7 KB of headroom** in each — so a Kobalte-backed shared Modal does not
  fit in either, and adopting it would mean re-baselining the guest site's budget
  by roughly 9% on the surface people load on mobile data at a wedding.

  Most of that 15 KB buys behaviour the browser now does natively: `showModal()`
  gives a focus trap, Escape-to-close, background inertness and a `::backdrop`
  pseudo-element. What remains is reactive open/close, a backdrop-click that does
  not misfire, and the accessible name.

  **The top layer is the substantive win.** A `showModal()` dialog renders outside
  the normal flow, so it is immune to the trap that already cost this repository a
  bug: a `transform` on any ancestor becomes the containing block for
  `position: fixed` descendants _and_ a stacking context no `z-index` escapes.
  Motion One leaves its final inline `transform` on everything it animates, which
  is what put cire's RSVP toast under the sheet it fired beneath. All nine
  hand-rolled overlays here are `position: fixed` in a portal, each one an animated
  ancestor away from that. A browser test renders the Modal inside a transformed,
  `z-index: 2147483647` ancestor and asserts it is still the topmost element at its
  own centre — the bug class stops being possible rather than being avoided by
  convention.

  `@musubi/social` and `@pulse/web` keep the existing Kobalte-backed `Dialog`;
  nothing about it changes.

  Also adds a browser test project to `@shared/ui`. Almost everything worth having
  about `<dialog>` is unobservable in a DOM shim — the top layer, the focus trap,
  inertness, `::backdrop` — so a shim assertion that the element exists would pass
  just as happily against a `<div>` wearing the same classes.

- ac41e37: Lift `EmptyState`, `Notice`, `Stat`, `Chip` and `SafeProps` out of the two cire
  portals, re-keyed onto the design-token contract.

  All four existed twice — `cire/host` and `cire/vendor` — with **identical code
  and different docblocks**, each recording its own app's history of the drift
  that produced it. Both histories are worth keeping, so the merged docblocks
  carry both lessons: `EmptyState` says why it centres (seven copies set
  `items-start` _and_ `text-center`, two rules fighting visibly) **and** why it
  has a border at all (a copy without one reads as a list that failed to load,
  not one with nothing in it yet).

  **`Chip`'s tones are renamed to roles.** `live`/`active`/`quoted` became
  `success`/`pending`/`accent`: a shared component cannot know that "quoted" is a
  state a vendor puts an enquiry in, and an app maps its own word onto the role at
  the call site. That is also what stops a second product needing a second set of
  tones. The original values were raw Tailwind palette (`bg-green-500/15`), which
  are fixed sRGB and do not move when the theme flips — a blue chip that reads on
  a dark ground is a bright smear on a light one.

  **`SafeProps` is no longer cire-local.** It omits `innerHTML`, `innerText` and
  `textContent` from an element's props, because dom-expressions assigns
  `innerHTML` as unescaped markup — so any primitive that spreads rest props
  type-checks `<Notice innerHTML={vendorName} />`, which reads like ordinary prop
  passing and is a script tag.

  Adds a Tailwind build and a token mapping to `@shared/ui`'s browser project. The
  package ships no CSS, which is right for the package and useless for a test: an
  unresolvable contract utility emits nothing at all, so without a real build
  every colour assertion compares two empty strings and the suite goes green
  having measured an unstyled document. The mapping is deliberately synthetic —
  it exists so roles can be told apart, since under the contract's neutral
  fallbacks an unmapped library has no brand and `accent-ink` and `ink` are the
  same greyscale.

- ac41e37: Re-key every `@shared/ui` primitive onto the `@shared/design-tokens` contract.
  Fifteen components; `grep -rE '(bg|text|border|ring)-(background|foreground|card|popover|primary|secondary|muted|accent|destructive|input|ring)' shared/ui/src/ui` now returns nothing.

  The `base:` mechanism is unchanged — the built CSS is still
  `:where(.base\:bg-ui-ground){background-color:var(--ui-ground,#fff)}`, so
  component defaults keep zero specificity and a consumer's own class still wins.

  **This fixes a live defect as a side effect.** The destructive `Button` and
  `Badge` hard-coded `base:text-white`, so they never read
  `--destructive-foreground` at all — meaning the dark-mode contrast fix in
  `@musubi/social` and `@pulse/web` was inert for the two components it was
  meant to protect. Both now use `text-ui-on-danger` and pick it up.

  Two mappings worth recording, because the obvious reading is wrong. shadcn's
  `--accent` is a **neutral** in both consuming apps, so `bg-accent` and
  `focus:bg-accent` map to `bg-ui-surface-sunk`, not to `--ui-accent-soft`,
  which means a tint of the accent. And `hover:bg-primary/90` keeps its opacity
  as `hover:bg-ui-accent/90` rather than moving to `--ui-accent-strong`: the
  named token is a different colour from a 90%-opacity primary, and this change
  is not allowed to alter how anything renders. `--ui-accent-strong` stays part
  of the contract for product components that want a real hover colour.

  `bg-black/50` on the dialog scrim stays a literal. A scrim is black in both
  themes; it is not a theme colour and the contract has no role for it.

  One test moved with it: `ProfileSwitcher` picks the confirm button out of two
  "Delete" buttons by variant, so its class check is now `ui-danger`. The
  assertion is unchanged in substance.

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

- ac41e37: Table cells get `align`, `tone` and `valign`, and stop colliding with the native attribute

  `Th` and `Td` take alignment, a muted tone and vertical alignment as props. A
  class override was never really an override: two Tailwind utilities on one CSS
  property resolve by stylesheet order rather than by their order in `class`, so
  `<Td class="text-right">` against the component's own `text-left` was a coin
  flip. 21 such overrides in `cire/host` are props now.

  Both types `Omit` the native `align` attribute rather than intersecting it.
  `<td align>` is a deprecated attribute typed `"left" | "center" | "right"`, and
  intersecting narrows the prop to the one value both unions share — so
  `align="end"` failed with `Type '"end"' is not assignable to type '"center"'`,
  which points nowhere near the cause. The same collision `Input`'s `size` has.

  `Table` sets `font-ui-body` itself, which three call sites were adding by hand.

### Patch Changes

- ac41e37: `Modal` guards `close()` the same way it already guarded `showModal()`

  jsdom gives `<dialog>` an `open` property that reflects the attribute, so
  `dialog.open` reads true there — while `close()` is missing entirely. The unmount
  handler's bare `ref.close()` was therefore a `TypeError`, and because it threw
  from a cleanup it took down the whole test file it was tidying up after rather
  than just the modal: eighteen failures in a suite where two were real.

  Both directions now go through a guarded helper — `showModal()` or the `open`
  attribute on the way in, `close()` or removing it on the way out.

- ac41e37: `Modal` degrades instead of throwing where `<dialog>` is unimplemented

  jsdom implements no part of `<dialog>` — `showModal` is `undefined` there, not
  merely inert — so calling it unguarded is a `TypeError` that takes the whole
  render down. `Modal` now falls back to the `open` attribute: a non-modal dialog,
  visible and with its contents reachable, without the top layer, focus trap or
  Escape that the method is what provides.

  That is a test environment rather than a browser, but the same is true of any
  server render, and a component that throws where it cannot do its best work is
  worse than one that degrades.

- ac41e37: `Modal`'s reduced-motion behaviour gets a browser test, and a `prefers-reduced-motion` command to write it with

  The 1ms clamp is load-bearing rather than cosmetic: the exit is _awaited_, so a
  transition that was never started is one there is nothing to wait for. `none`
  would leave `getAnimations()` empty — which happens to work, but takes the close
  down a different path from the one every other engine uses.

  The only assertion that existed for it went with the hand-rolled overlay the
  component replaced, and nothing put it back. Two cases now cover the duration
  and, more usefully, that the awaited exit still resolves — a modal that never
  finished closing under reduced motion would be a dialog nobody could dismiss.
