# @shared/design-tokens

## 0.14.1

### Patch Changes

- Updated dependencies [8bdc74e]
  - @shared/color@0.3.12

## 0.14.0

### Minor Changes

- ddb81e3: The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

  The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

  `cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.

## 0.13.1

### Patch Changes

- 341325e: Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.
- Updated dependencies [341325e]
  - @shared/color@0.3.11

## 0.13.0

### Minor Changes

- 7b60479: `scroll-edge-fade-end`: the scroll edge at a box's foot, a 16px band that fades upwards over content scrolling on below a part stuck to the bottom, whole while there is more below and gone at the end.

## 0.12.7

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.

## 0.12.6

### Patch Changes

- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.

## 0.12.5

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.

## 0.12.4

### Patch Changes

- 973346b: A `Dialog` sheet below `md` no longer runs the `ui-sheet-enter` and `ui-sheet-exit` keyframes: `animate-sheet-in` and `animate-sheet-out` set only its transitions. Kobalte 2.1 unmounts a closed panel at once, and `@shared/ui`'s exit hold keeps a closing sheet drawn while its slide or fade runs, so the keyframes kept nothing on the page. The overlay comments in `tokens.css` now say how a closing panel stays drawn on Kobalte 2.1.

## 0.12.3

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.
- Updated dependencies [b7848e3]
  - @shared/color@0.3.10

## 0.12.2

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/color@0.3.9

## 0.12.1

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
  - @shared/color@0.3.8

## 0.12.0

### Minor Changes

- b378067: A fourth radius role, `--ui-radius-menu-row` (`rounded-ui-menu-row`): the corner of a row inside a menu panel. `DropdownMenu`'s rows in both looks and `MENU_TOUCH`'s rows read it. It falls back to `--ui-radius-sm`, so an app that maps none draws its rows where they were: pulse's and cire's stay at 6px. An app can now round its menu rows like its list rows without raising `--ui-radius-sm`, which the drawn `Checkbox`'s 16px box reads too and would turn round. The default menu's frozen test reads the new class name and holds a row's corner at `--ui-radius-sm` while no menu-row corner is mapped, a case that also passes on the code before the change.

## 0.11.0

### Minor Changes

- 057f124: A long `Dialog` keeps its title in view. The panel, sheet or card, is capped at 85% of the window at every width and scrolls; `DialogHeader` sticks to its top with no line under it, and a 16px fade from `--ui-surface` comes in under it over the first 16px of scroll on a CSS scroll timeline, the same under reduced motion, since it moves nothing. A browser without scroll timelines keeps the hairline. The panel's scroll padding follows the header's height, so a field reached with Shift+Tab arrives with its label clear of the header and the fade; a header taller than a third of the panel stops sticking; and focus the trap wraps onto a control out of view scrolls the panel to show it. Pulse's guest list takes the shared cap in place of its own. `tokens.css` adds `scroll-edge-timeline` and `scroll-edge-fade`. Musubi, `@osn/auth-ui` and pulse record it in their `DESIGN.md`; the lab adds a `DialogScrollEdge` story.

## 0.10.0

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

## 0.9.1

### Patch Changes

- f040da3: Tests only: cases that a kept sibling already fails on are removed, each checked by breaking the source and watching both fail. Toast and dev-urls gain one case each, and four Toaster cases move to fake timers so they can fail on what they name.
- Updated dependencies [f040da3]
  - @shared/color@0.3.7

## 0.9.0

### Minor Changes

- da04fab: A `Dialog` sheet slides. Below `md`, `DialogContent presentation="sheet"` rises from its own height below the bottom edge over `--ui-dur-slow` and falls back over `--ui-dur-base`, both on the new `--ui-ease-sheet` token (`cubic-bezier(0.32, 0.72, 0, 1)`), at full opacity and unscaled, with its scrim fading on the same pace; closed part-way up or reopened part-way down it turns round from where it is. It moves by CSS transitions through two new utilities, `animate-sheet-in` and `animate-sheet-out`, beside two keyframes that move nothing and tell Kobalte how long to keep a closing sheet mounted. Under reduced motion it does not slide: it fades in and out with its scrim, in place, on the same pace and curve, with no transform on any frame; a new `sheet-hidden` utility holds where a sheet starts and ends, its own height below the edge or, under reduced motion, in place and transparent. At `md` and up, and with `presentation="centred"`, nothing changes. `DialogOverlay` takes the same optional `presentation`. Every sheet changes with it: Musubi's dialogs below `md`, `@osn/auth-ui`'s step-up, "Generate a new set?" and "Create a new profile", and pulse's share sheet. Musubi's, pulse's and `@osn/auth-ui`'s design documents say so; the lab adds a `DialogSheetSlide` story and lists the new curve.

## 0.8.0

### Minor Changes

- 90c891b: `Dialog` takes its shadow, its scrim and its sheet corners from the design-token contract.

  - `@shared/design-tokens` adds a scrim role, `--ui-scrim` (`bg-ui-scrim`), in its own `scrim` group of `CONTRACT_COLOR_TOKENS`. It sits in no contrast pair, so no app has to map it; unmapped it is black at 50%.
  - `DialogContent` casts `--ui-elev-2`, as `Modal` and a raised `Card` do, instead of Tailwind's `shadow-xl`. Musubi and pulse map no elevation, so their dialogs now cast `0 8px 24px rgb(0 0 0 / 0.12)`.
  - `DialogOverlay` and `Modal`'s `::backdrop` both paint `--ui-scrim`. Musubi's and pulse's dialog scrims paint the same pixels as before (black at 50%).
  - The sheet presentation keeps square bottom corners at every width below `md`; between 640px and 767px they were round.
  - The lab's colour story shows the new role, and its cire mapping carries cire's scrim.
  - Musubi's `DESIGN.md` records the elevation and scrim it leaves unmapped.

## 0.7.0

### Minor Changes

- 2035748: A contract token for the curve an overlay leaves on, `--ui-ease-exit`, and `animate-out` reads it. `Dialog`, `Popover` and the default `DropdownMenu` close on it; `animate-in` still reads `--ui-ease-out`. Its value is `cubic-bezier(0.22, 1, 0.36, 1)`, the same as `--ui-ease-out`, and no app sets either, so no overlay in any app changes how it moves. An app can now map `--ui-ease-out` onto its own arriving curve and its overlays still leave as before. `CONTRACT_SCALAR_TOKENS.motion` lists the new token, and the agreement test now also fails when `tokens.css` declares a root token the list leaves out.

## 0.6.1

### Patch Changes

- 5bc7db4: `DialogTitle` reads its weight from the design-token contract's title-weight role, `--ui-weight-title`, through the utility `font-ui-title`, as `Badge` does, and falls back to 600, the `font-semibold` it carried before. The token's comments in `tokens.css` and `index.ts` name both parts that read it. No app maps the token, so pulse's three dialogs, Musubi's and the auth views draw their titles exactly as before; a snapshot of the title's computed style written before the change still passes, and pulse's browser tests check 600 under pulse's own stylesheet. An app whose house style stops at 500 maps the token once instead of passing a class to each title.

  An app that wants its overlays to fade without scaling sets `--ui-scale-enter` and `--ui-scale-exit` to 1. Every Kobalte overlay then changes only its opacity; `Modal`'s exit scale stops too, while its rise and sink stay, and its entry keeps its own `scale(0.98)`, so it still grows as it opens. No component changed for this: the browser tests now prove it, and the design-token wiki page describes it. Default motion is unchanged.

## 0.6.0

### Minor Changes

- 2c2906f: A title weight in the token contract, and `Badge` reads it.

  - `@shared/design-tokens`: new role token `--ui-weight-title`, the weight a shared part sets a short title or a tag in, read through the utility `font-ui-title` (`--font-weight-ui-title` in `@theme inline`). It falls back to 600. `CONTRACT_SCALAR_TOKENS.fontWeight` lists it, and the agrees test fails if `tokens.css` does not alias it. The README's contract table gains it, with the `field` and `sheet` radius roles it was missing.
  - `@shared/ui`: `Badge`'s label reads `font-ui-title` in place of `font-semibold`, so an app sets its weight once with `--ui-weight-title`. No app maps it, so every badge still draws at 600. `Badge`'s props refuse `innerHTML`, `innerText` and `textContent` (`SafeProps`). `Badge` carries no focus classes: a label takes no focus, so it draws no ring and removes no outline. A frozen snapshot of the unmapped badge's computed style, written before the change, holds pulse's look.
  - `@tools/lab`: `Badges` shows both treatments and gains a treatment control; new `BadgeWeights` shows every badge unmapped and under `--ui-weight-title: 500`, captioned with the computed weight. The theming story's unmapped column also clears the weight token.
  - `@pulse/web`: the token-contract browser test checks pulse's three badges compute 600 under its own stylesheet.

## 0.5.0

### Minor Changes

- e71aee5: Errors read as plain sentences, in the place they are about.

  - `@osn/auth-ui`: every view shows a sentence from `describeAuthError` or `describePasskeyError`, never an error's own text, in an inline danger `Notice` with `role="alert"` — under the field it is about (tied by `aria-describedby`, `aria-invalid` only when the input was refused) or above the action it follows. No error toasts. `SignIn`'s passkey error carries "Lost your passkey?"; `Register`'s age hint reads "You must be 13 or older to create an account."; `TurnstileWidget` says "Reload and try again". A failed passkey, authenticator or session list says it didn't load, with Try again, instead of throwing. Every call that spends a Turnstile token asks for a fresh one when it is refused. `Register` drops a spent token with its widget instead of running a challenge nobody uses, and its code step mounts a widget of its own for "Resend code" once the countdown ends. `ChangeEmailForm` and `StepUpDialog` group each field under a `Label`, and their raw inputs turn red when refused. `InlineAction` draws Button's focus ring. `SecurityEventsBanner`'s error line sits above its box, on the page.
  - `@osn/client`: `useAuth()` gains `profilesError` and `refetchProfiles`. A profile list that fails keeps the last list instead of throwing on read; when no session exists any longer, however it went, the list and its error go, and one that settles after that is dropped. Adopting a first session lists the profiles once, not twice; adopting one over another drops the old account's list first. The provider treats a session that failed to load as none, so reading it throws nowhere inside the provider.
  - `@musubi/social`: the shell says "You've been signed out." with Sign in when the session ends, and "Your profiles didn't load." with Try again when the list fails. A page that throws while rendering shows "This page didn't load." with Try again inside the shell instead of blanking the app. `/authorize` reads its failures from the copy map. Every failed-load and error line, on `/authorize`, Connected apps and an organisation's page included, is a danger `Notice`, apart from the shell frame's own load-failure line. Connected apps' revoke and an organisation's save, delete and member removal name what failed, then the copy map's sentence. The signed-out notice's Sign in opens the shell's sign-in dialog once its chunk has loaded.
  - `@shared/design-tokens`: `checkContractConformance` takes an optional `pairs` list to measure in place of the contract's own.

## 0.4.0

### Minor Changes

- d3fe597: Overlays leave faster and smaller than they arrive, and each motion token says what it is for. `tokens.css` adds `--ui-dur-exit` (80ms), `--ui-scale-enter` (0.96), `--ui-scale-exit` (0.98), `--ui-distance-enter` (24px) and `--ui-distance-exit` (8px), each with a one-line job comment, and `CONTRACT_SCALAR_TOKENS.motion` lists them. `animate-out` runs `--ui-dur-exit`; `zoom-in` and `zoom-out` replace `zoom-in-95` and `zoom-out-95` and read the scale tokens. Under `prefers-reduced-motion: reduce`, `animate-in` and `animate-out` run nothing: the old reduced-motion rule matched no overlay, so `Dialog`, `Popover` and the default `DropdownMenu` still moved.

  In `@shared/ui`, `Dialog`, `Popover` and both `DropdownMenu` looks take their scale from the tokens; `Popover`, `Tooltip` and the default menu grow from their trigger. `Tooltip` opens after 400ms, goes at once with no exit (the pointer can still cross onto it), and a neighbour opened within 300ms of another closing carries `data-instant` and does not animate. `Modal` exits in 150ms by default (was 200ms), sinking 8px to 0.98 rather than 24px, and its backdrop fades out with it. Musubi's `DESIGN.md` names the shared overlay motion; the lab's motion story reads the new duration.

## 0.3.9

### Patch Changes

- 94a7824: The token contract gains a `field` radius role for text inputs: `rounded-ui-field`, mapped through `--ui-radius-field`. `Input`, `Textarea` and `Select` take their corner from it rather than from `control`, so an app can give its buttons pill ends without making its fields pills. It falls back to `--ui-radius-control`, then `--ui-radius-md`, so an app that maps no field radius renders as before.

## 0.3.8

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
  - @shared/color@0.3.6

## 0.3.7

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/color@0.3.5

## 0.3.6

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @shared/color@0.3.4

## 0.3.5

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @shared/color@0.3.3

## 0.3.4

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
- Updated dependencies [4aaec17]
  - @shared/color@0.3.2

## 0.3.3

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @shared/color@0.3.1

## 0.3.2

### Patch Changes

- b229bf5: Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner.
  Comments and test strings only; no behaviour changes.

## 0.3.1

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.

## 0.3.0

### Minor Changes

- 21f3cff: Add the four size scales and the migration table that carries the tree onto
  them.

  **Type — 7 steps** (`xs` 0.7 · `sm` 0.8 · `base` 0.9 · `md` 1.05 · `lg` 1.3 ·
  `xl` 1.75 · `2xl` 2.5rem), clustered from 956 sites carrying **93 distinct
  font sizes**, nine of them between 0.7rem and 0.95rem. Seven and not eleven
  because a scale nobody can hold in their head is another way of having no
  scale. 749 of 853 mappable sites move by a pixel or less.

  **Tracking** 6 steps from 18 values (nothing moves more than 0.04em),
  **leading** 5 from 12 (nothing more than 0.05), **measure** 7 content widths,
  one unit — `max-w-[640px]` and `max-w-[40rem]` were the same number written
  twice.

  `SCALE_MIGRATION` is derived, not hand-written: every value goes to its nearest
  step, an exact tie resolving up. The test re-derives it and fails if the table
  and the rule disagree, which caught two hand-entered errors (`16.5px` and
  `0.98rem` were both filed a step too low).

  Documented exclusions the codemod must respect: computed values
  (`calc`/`clamp`/`var` — cire's organiser-chosen heading scale is one),
  `data-[…]`/`aria-[…]` variants that merely share the bracket syntax, and
  one-off layout constants, which are not measures. Six sites at 8–9.5px sit
  below the smallest step and move 2–3px; those want a designer rather than a
  substitution.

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

- 21f3cff: New `@shared/design-tokens`: the token contract every shared component reads,
  and the conformance harness that makes it a contract rather than a naming
  convention.

  `tokens.css` declares the `--ui-*` names as `@theme inline` aliases with
  inline fallbacks, plus the `@source` and `@custom-variant base` directives
  consumers would otherwise each have to remember. `inline` is what lets a
  subtree redefine a token and have shared components follow it — a theme story
  showing both themes at once, or cire's invite preview rendering a wedding's
  palette inside the organiser's chrome. There is deliberately no `:root` block:
  a package-level one is unlayered, lands at the import site, and would beat an
  app mapping written inside `@layer base`.

  `conformance.ts` is a rewrite of `cire/host/tests/styles/tokens.test.ts`, not
  a move. That harness finds tokens by regex over literal `--name: oklch(…)`
  declarations, which a contract mapping never is — it is `--ui-ink:
  var(--text)`, two or three hops from a literal. Against a mapping the old
  approach matches nothing and asserts about an empty set, so the substance
  here is a `var()` resolver that follows the chain across theme scopes, plus
  cycle detection. Alpha is composited over the ground before measuring, in
  sRGB, because half the ink tokens in this monorepo are translucent and a
  naive ratio overstates every one.

  Contrast obligations are derived from the token grouping rather than listed
  by hand: every body ink is measured against all five grounds and surfaces
  (ink that clears 4.5:1 on the page and fails it on a raised menu is a real
  defect the one-ground version cannot see), decorative tokens are held to no
  floor, and on-fill ink is measured against its fill rather than the page.

  28 tests, 14 of which assert the harness produces a failure — a contrast
  guard that only ever goes green is indistinguishable from one that measures
  nothing.

  Colour half only. The type, tracking, leading and measure scales are a
  separate decision and land next.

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

- 21f3cff: Make the design system explorable in the lab.

  A new `design-system/` story group under `tools/lab/src/stories/`, five files,
  fourteen stories: the colour roles, the type/tracking/leading/measure scales,
  radius, elevation, the focus ring, motion, and the theming demonstration.

  Two things separate these from a token table rendered in HTML.

  **They measure what the browser painted, not what the stylesheet claims.**
  `measure.ts` reads computed style and re-reads it on a `MutationObserver` for
  `<html>`'s `class` — so the numbers beside every swatch are the current theme's
  real values, and the contrast story puts a live ratio and a pass/fail beside all
  43 pairs `contrastPairs()` generates. The conformance harness reads the
  stylesheet and cannot see a token an app set at runtime, a subtree that
  redefined one, or which theme the toggle is on. This can. It shows musubi's two
  waived pairs failing in red, because a waiver suppresses an assertion rather
  than the defect.

  **The theming story renders the same components under three mappings at once** —
  musubi's, cire's, and every token set to `initial` so the package fallbacks show
  — side by side, with only the musubi column following the light·dark toggle.
  That is the whole claim `@theme inline` makes: `bg-ui-surface` resolves at the
  element, so a subtree that redefines a token is followed. It is the property the
  contract rests on and the one thing no static table can show.

  Groups and membership are derived from `CONTRACT_COLOR_TOKENS` and
  `CONTRACT_SCALES` rather than typed out, so a token added to the contract lands
  in a group — or in a visible `unsorted` row, never silently nowhere.

  Also corrects the last of the `--osn-*` → `--ui-*` rename: the glob form
  `--osn-*`, which the suffix allowlist could not match, survived in twelve prose
  sites including `tokens.css`'s own integration example.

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

- Updated dependencies [21f3cff]
  - @shared/color@0.3.0

## 0.2.0

### Minor Changes

- ac41e37: Add the four size scales and the migration table that carries the tree onto
  them.

  **Type — 7 steps** (`xs` 0.7 · `sm` 0.8 · `base` 0.9 · `md` 1.05 · `lg` 1.3 ·
  `xl` 1.75 · `2xl` 2.5rem), clustered from 956 sites carrying **93 distinct
  font sizes**, nine of them between 0.7rem and 0.95rem. Seven and not eleven
  because a scale nobody can hold in their head is another way of having no
  scale. 749 of 853 mappable sites move by a pixel or less.

  **Tracking** 6 steps from 18 values (nothing moves more than 0.04em),
  **leading** 5 from 12 (nothing more than 0.05), **measure** 7 content widths,
  one unit — `max-w-[640px]` and `max-w-[40rem]` were the same number written
  twice.

  `SCALE_MIGRATION` is derived, not hand-written: every value goes to its nearest
  step, an exact tie resolving up. The test re-derives it and fails if the table
  and the rule disagree, which caught two hand-entered errors (`16.5px` and
  `0.98rem` were both filed a step too low).

  Documented exclusions the codemod must respect: computed values
  (`calc`/`clamp`/`var` — cire's organiser-chosen heading scale is one),
  `data-[…]`/`aria-[…]` variants that merely share the bracket syntax, and
  one-off layout constants, which are not measures. Six sites at 8–9.5px sit
  below the smallest step and move 2–3px; those want a designer rather than a
  substitution.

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

- ac41e37: New `@shared/design-tokens`: the token contract every shared component reads,
  and the conformance harness that makes it a contract rather than a naming
  convention.

  `tokens.css` declares the `--ui-*` names as `@theme inline` aliases with
  inline fallbacks, plus the `@source` and `@custom-variant base` directives
  consumers would otherwise each have to remember. `inline` is what lets a
  subtree redefine a token and have shared components follow it — a theme story
  showing both themes at once, or cire's invite preview rendering a wedding's
  palette inside the organiser's chrome. There is deliberately no `:root` block:
  a package-level one is unlayered, lands at the import site, and would beat an
  app mapping written inside `@layer base`.

  `conformance.ts` is a rewrite of `cire/host/tests/styles/tokens.test.ts`, not
  a move. That harness finds tokens by regex over literal `--name: oklch(…)`
  declarations, which a contract mapping never is — it is `--ui-ink:
  var(--text)`, two or three hops from a literal. Against a mapping the old
  approach matches nothing and asserts about an empty set, so the substance
  here is a `var()` resolver that follows the chain across theme scopes, plus
  cycle detection. Alpha is composited over the ground before measuring, in
  sRGB, because half the ink tokens in this monorepo are translucent and a
  naive ratio overstates every one.

  Contrast obligations are derived from the token grouping rather than listed
  by hand: every body ink is measured against all five grounds and surfaces
  (ink that clears 4.5:1 on the page and fails it on a raised menu is a real
  defect the one-ground version cannot see), decorative tokens are held to no
  floor, and on-fill ink is measured against its fill rather than the page.

  28 tests, 14 of which assert the harness produces a failure — a contrast
  guard that only ever goes green is indistinguishable from one that measures
  nothing.

  Colour half only. The type, tracking, leading and measure scales are a
  separate decision and land next.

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

- ac41e37: Make the design system explorable in the lab.

  A new `design-system/` story group under `tools/lab/src/stories/`, five files,
  fourteen stories: the colour roles, the type/tracking/leading/measure scales,
  radius, elevation, the focus ring, motion, and the theming demonstration.

  Two things separate these from a token table rendered in HTML.

  **They measure what the browser painted, not what the stylesheet claims.**
  `measure.ts` reads computed style and re-reads it on a `MutationObserver` for
  `<html>`'s `class` — so the numbers beside every swatch are the current theme's
  real values, and the contrast story puts a live ratio and a pass/fail beside all
  43 pairs `contrastPairs()` generates. The conformance harness reads the
  stylesheet and cannot see a token an app set at runtime, a subtree that
  redefined one, or which theme the toggle is on. This can. It shows musubi's two
  waived pairs failing in red, because a waiver suppresses an assertion rather
  than the defect.

  **The theming story renders the same components under three mappings at once** —
  musubi's, cire's, and every token set to `initial` so the package fallbacks show
  — side by side, with only the musubi column following the light·dark toggle.
  That is the whole claim `@theme inline` makes: `bg-ui-surface` resolves at the
  element, so a subtree that redefines a token is followed. It is the property the
  contract rests on and the one thing no static table can show.

  Groups and membership are derived from `CONTRACT_COLOR_TOKENS` and
  `CONTRACT_SCALES` rather than typed out, so a token added to the contract lands
  in a group — or in a visible `unsorted` row, never silently nowhere.

  Also corrects the last of the `--osn-*` → `--ui-*` rename: the glob form
  `--osn-*`, which the suffix allowlist could not match, survived in twelve prose
  sites including `tokens.css`'s own integration example.

- Updated dependencies [ac41e37]
  - @shared/color@0.2.0
