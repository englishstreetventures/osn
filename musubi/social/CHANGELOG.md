# @osn/social

## 0.42.5

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11
  - @osn/auth-ui@7.8.34

## 0.42.4

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @osn/auth-ui@7.8.33
  - @osn/client@5.7.3
  - @shared/toast@0.4.5
  - @shared/ui@0.31.10

## 0.42.3

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9
  - @osn/auth-ui@7.8.32

## 0.42.2

### Patch Changes

- Updated dependencies [b27eb5c]
  - @shared/ui@0.31.8
  - @osn/auth-ui@7.8.31

## 0.42.1

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @osn/auth-ui@7.8.30
  - @osn/client@5.7.2
  - @shared/ui@0.31.7

## 0.42.0

### Minor Changes

- e6d806f: While Musubi signs someone in to one of our own apps, the page draws the moving orb above the app's name and says "Signing you in…", then "Taking you back…". Other companies' apps, and every other wait on the page, keep the words they had. `@shared/ui` and `@osn/auth-ui` change only what they say about where the orb goes.

### Patch Changes

- Updated dependencies [e6d806f]
  - @osn/auth-ui@7.8.29
  - @shared/ui@0.31.7

## 0.41.2

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6
  - @osn/auth-ui@7.8.28

## 0.41.1

### Patch Changes

- Updated dependencies [c0655ac]
  - @shared/ui@0.31.5
  - @osn/auth-ui@7.8.27

## 0.41.0

### Minor Changes

- 7de8190: Signing in to one of our own apps through Musubi goes straight to the app when there is no profile to choose. The passkey, the sign-up or "Keep my account" is the last thing to press. The app's name stays on screen until it opens. Other companies' apps still show "Allow". The Privacy Notice and the terms say which apps ask, what our own receive and what turning one off does. Once a person refuses an app, nothing is approved without a new press.

### Patch Changes

- Updated dependencies [7de8190]
  - @osn/client@5.7.1
  - @osn/auth-ui@7.8.26

## 0.40.0

### Minor Changes

- a0d8ccf: Signing in to an app with several profiles asks which one to use. `/authorize` lists the profiles, with the main one marked and, when the app is already on for two or more, "Show other profiles" for the rest; Continue goes straight to the app when it needs no consent. `GET /authorize/context` answers with `mainProfileId`, `chooseProfile` and `readyProfileIds`, and `POST /authorize/decision` takes `consentShown` and refuses with `consent_required` when a consent screen is needed after all. Settings' Connected apps lists each profile's apps under that profile.

### Patch Changes

- Updated dependencies [a0d8ccf]
  - @osn/client@5.7.0
  - @osn/auth-ui@7.8.25

## 0.39.1

### Patch Changes

- Updated dependencies [4e8dda3]
  - @shared/toast@0.4.4
  - @osn/auth-ui@7.8.24

## 0.39.0

### Minor Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @osn/client@5.6.0
  - @osn/auth-ui@7.8.23

## 0.38.3

### Patch Changes

- @shared/design-tokens@0.14.1
  - @shared/ui@0.31.4

## 0.38.2

### Patch Changes

- Updated dependencies [ddb81e3]
  - @shared/design-tokens@0.14.0
  - @shared/ui@0.31.4
  - @osn/auth-ui@7.8.22

## 0.38.1

### Patch Changes

- Updated dependencies [341325e]
  - @shared/design-tokens@0.13.1
  - @shared/ui@0.31.3

## 0.38.0

### Minor Changes

- 2c307d0: An account's oldest profile is its main profile, for good. Musubi marks it "Main profile" in Settings and in the account menu, and lists it first. No one can change which profile is main, and no one can delete a single profile for now: the Delete button is gone, `POST /profiles/:profileId/default` is removed, and `POST /profiles/delete` answers 409 `profile_delete_unavailable`. `GET /profiles/list` names the main profile as `mainProfileId`, and `@osn/client` exposes it. When an operator's replay after a database restore deletes a profile again, the profile's app consents and authorization codes go with it, and Cire deletes the guest links it made. If the account's consent to Cire named that profile, Cire also signs out the account's other profiles. A new profile is always younger than every other on its account, and creates sent together never take an account past its profile cap. When a profile is deleted while an app signs in as it, `GET /authorize` answers as for the account's current consent, or for none, and `POST /authorize/decision` answers 400 `invalid_request`. Cire refuses a revoke that names both an account and what becomes of a profile's guest links with 400 `invalid_request`.

### Patch Changes

- Updated dependencies [2c307d0]
  - @osn/client@5.5.0
  - @osn/auth-ui@7.8.21

## 0.37.20

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3
  - @osn/auth-ui@7.8.20

## 0.37.19

### Patch Changes

- Updated dependencies [7722c87]
  - @shared/ui@0.31.2
  - @osn/auth-ui@7.8.19

## 0.37.18

### Patch Changes

- Updated dependencies [0f4c2f2]
  - @osn/auth-ui@7.8.18

## 0.37.17

### Patch Changes

- 44e82bf: The OSN client, the auth UI and Musubi read time through `@shared/temporal` instead of `Date`. Every label, stored value and expiry reads the same as before. The sign-up form, now a chunk of its own that signing in does not download, the security settings and the account deletion window load the Temporal polyfill, about 19 KB gzip; no other screen does. `@shared/temporal` gains `localTimeZone()`, which answers `UTC` where a browser cannot name its zone, and `@shared/temporal/iso`, which turns ISO text into epoch milliseconds and back without the polyfill.
- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0
  - @osn/auth-ui@7.8.17
  - @osn/client@5.4.3
  - @shared/ui@0.31.1

## 0.37.16

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @osn/auth-ui@7.8.16
  - @osn/client@5.4.2

## 0.37.15

### Patch Changes

- f1a90ae: The rail's search and the `/search` page draw their field with `@shared/ui`'s `ProfileHandleInput`: the "@" sits inside the box, right against the typed text, muted until a character lands, and the placeholder reads "name or handle". Both fields drop a typed or pasted leading "@" as it lands, so the field never shows two. The create-organisation dialog's Handle draws with `UsernameInput`, so its "@" sits inside the box as on every other handle field. On a phone the "@" steps up to 16px with the text. `DESIGN.md` names the parts, the "@" strip and the clear "×" a search field draws.
- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @shared/ui@0.31.1
  - @osn/auth-ui@7.8.15

## 0.37.14

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0
  - @osn/auth-ui@7.8.14

## 0.37.13

### Patch Changes

- Updated dependencies [7b60479]
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.37.12

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @osn/auth-ui@7.8.13

## 0.37.11

### Patch Changes

- Updated dependencies [805e158]
  - @osn/auth-ui@7.8.12

## 0.37.10

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0
  - @osn/auth-ui@7.8.11

## 0.37.9

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/ui@0.29.2
  - @osn/auth-ui@7.8.10
  - @osn/client@5.4.1

## 0.37.8

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @osn/auth-ui@7.8.9
  - @shared/toast@0.4.3
  - @shared/ui@0.29.1

## 0.37.7

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.
- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7
  - @osn/auth-ui@7.8.8

## 0.37.6

### Patch Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @osn/auth-ui@7.8.7
  - @shared/toast@0.4.2
  - @shared/design-tokens@0.12.6

## 0.37.5

### Patch Changes

- 085e5b2: The test for Settings' "disconnect an app" control loads the Connected apps section before it starts waiting, so a slow runner no longer fails it.

## 0.37.4

### Patch Changes

- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @shared/ui@0.27.0
  - @osn/auth-ui@7.8.6

## 0.37.3

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.
- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5
  - @osn/auth-ui@7.8.5
  - @shared/toast@0.4.1

## 0.37.2

### Patch Changes

- 9c5eccf: Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.
- Updated dependencies [9c5eccf]
  - @osn/client@5.4.0
  - @osn/auth-ui@7.8.4

## 0.37.1

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @osn/client@5.3.1
  - @osn/auth-ui@7.8.3

## 0.37.0

### Minor Changes

- 914df0d: Organisation invites and hand-over in Musubi. `/organisations` shows an "Invites" section above the list when invites or ownership offers wait: each card says who invited the profile and as what ("@alice invited you to join @club as a member", "@owner offers you ownership of @club"), with Join, or Accept for an offer, then Decline. One gone by the time of the press takes its card off with "This invite is no longer open." An organisation's page offers Leave to every member but the owner, through a "Leave {organisation}?" sheet that ends on `/organisations`. The owner gets Hand over on every other member's row, through an "Offer @organisation to @handle?" sheet, then an "Offer sent to @handle" card with the offer's expiry day and Withdraw offer. The offer comes with the organisation's own read, so it outlasts a reload, and no row offers Hand over while it stands. Step 3 of the account's deletion says when open invites or offers will be cancelled, and that keeping the account won't bring them back. The account deletion flow keeps the deletion preview's `pending_invites` count when it merges a fresh preview. A profile's delete sheet now asks for its organisations to be handed over or deleted first, in osn-api's own words.

### Patch Changes

- Updated dependencies [914df0d]
  - @osn/client@5.3.0
  - @osn/auth-ui@7.8.2

## 0.36.1

### Patch Changes

- 973346b: The step-up sheet's browser tests catch its slide out by `transitionrun` and give it a long exit through `transition-duration`, since the sheet runs no keyframes. New cases check that a step-up sheet whose exit starts after a `transition-delay` hands over its outcome only once it has left, and that Settings' leave question with a 60s exit moves within 2.1s.
- Updated dependencies [973346b]
- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @osn/auth-ui@7.8.1
  - @shared/ui@0.25.1

## 0.36.0

### Minor Changes

- d2a9e58: On Solid 2 and `@solidjs/router` 2, with the same routes, markup and first paint. Routes are one `createRouter` table with intent preloading, and links are plain `<a>` elements the router claims. Each page and the shell's notices load inside their own `Loading`, so the shell draws while a page's code arrives, as it did. Reads that were `createResource` go through a small `createRead` helper that keeps the last answer while it reads again, reads nothing when its source re-runs to the same value, drops the last answer when a read for another source fails, and never suspends. Each page's route wrapper carries the page's preload, so hovering or focusing a link starts the page's code download, as it did. `PageErrorBoundary` is built on Solid 2's `Errored`, whose reset reruns only what threw, so its Try again mounts the failed page anew and the page reads again, as it did.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`. Routed tests mount their pages with `renderAt` from `@tools/solid-testing/router` in place of a hand-built `MemoryRouter`.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @osn/client@5.2.0
  - @shared/ui@0.25.0
  - @shared/toast@0.4.0
  - @osn/auth-ui@7.8.0
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3

## 0.35.8

### Patch Changes

- 9c62288: DESIGN.md says when Musubi takes glass surfaces.

## 0.35.7

### Patch Changes

- 358527e: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [b7848e3]
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3
  - @shared/toast@0.3.20
  - @shared/ui@0.24.3
  - @osn/auth-ui@7.7.12

## 0.35.6

### Patch Changes

- Updated dependencies [df6ab6c]
  - @osn/auth-ui@7.7.11
  - @osn/client@5.1.4

## 0.35.5

### Patch Changes

- 71ab7b9: Drop `@vitest/coverage-istanbul` and the unit project's `coverage` block. Vitest reads `coverage` only from the root `test` block, so the provider never loaded and no script or CI step asked for coverage. In `@pulse/web`, also delete the unit project's `dangerouslyIgnoreUnhandledErrors`, which Vitest likewise reads only from the root config.

## 0.35.4

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @osn/auth-ui@7.7.10
  - @osn/client@5.1.3
  - @shared/design-tokens@0.12.2
  - @shared/legal@0.2.2
  - @shared/toast@0.3.19
  - @shared/ui@0.24.2

## 0.35.3

### Patch Changes

- 3615bbc: `@shared/db-utils`: a new deletion-record kind, `guest_links_removed`, for a guest's removal of the links between their account and Cire's guest seats. It holds the account id and the profile ids and nothing else; the encoder refuses a name, a count or any other field.

  `@musubi/social`: the confirm page's `cire_app_delete` copy names both removals that request now arms. Before: "On Cire, removing it takes every profile of this account off its weddings and signs you out of Cire. Your Musubi account stays." After: "On Cire, you then remove your guest links, or leave the weddings you host and sign out, or both. Your Musubi account stays."

## 0.35.2

### Patch Changes

- 27c165c: `createProfile` in `@osn/client/solid` lists the account's profiles again when osn-api refuses the create at the account's cap (`profile_limit_reached`), then rejects with the same error. A page whose list was read before the account reached its cap, in another tab or on another device, stops offering "Add a profile" while the create sheet is still open. Any other refusal lists nothing. Musubi's `DESIGN.md` says the refusal reads the list again.
- Updated dependencies [27c165c]
  - @osn/client@5.1.2
  - @osn/auth-ui@7.7.9

## 0.35.1

### Patch Changes

- 16d3b12: A profile create past the account's cap says so. `POST /profiles/create` answers an account at its cap with `400 { error: "profile_limit_reached" }`, for any well-formed, unreserved handle and valid display name; every other `400` from the route stays `invalid_request`. `@osn/client` adds the code to `OsnApiErrorCode` with the sentence "You've reached this account's limit of profiles.". `@osn/auth-ui`'s `CreateProfileForm` shows the sentence without marking the handle invalid. Musubi's `DESIGN.md` describes the sheet's refusal.
- Updated dependencies [16d3b12]
  - @osn/client@5.1.1
  - @osn/auth-ui@7.7.8

## 0.35.0

### Minor Changes

- 1619320: A profile's display name can be changed from Musubi's Settings, and every route that takes one holds it to one rule.

  - `@osn/api`: `PATCH /profiles/:profileId` with `{ display_name }` changes the display name of a profile of the caller's account and answers `{ profile }` as it now stands. Another account's profile and one that does not exist both get `400 invalid_request`, as does one whose account's deletion begins while the request runs; a token of an account whose deletion is already pending gets `401`. It is rate limited per IP, ten a minute. Profile create, the new route and sign-up's `/register/begin` refuse a display name over 100 characters with `422`, and one that holds a hidden or control character, stacks eight or more marks on a letter or shows nothing with `400`, and store it trimmed, with none for a name of spaces.
  - `@osn/client`: `updateProfile(profileId, { displayName })` on the auth service, and on `useAuth()`, which writes the answer into `profiles()` in place, keeping the cap; a list that was out when a rename landed is listed again rather than shown. `DISPLAY_NAME_MAX_LENGTH` is the bound.
  - `@musubi/social`: "Edit name" on Settings' Profile tab changes the display name in place; the new name shows at once in the card, the account menu and the profile list.
  - `@shared/observability`: `ProfileCrudAction` gains `"update"` and `AuthRateLimitedEndpoint` gains `"profile_update"`.
  - `@tools/lab`: the auth-ui stories' auth values carry `updateProfile`.

### Patch Changes

- Updated dependencies [1619320]
  - @osn/client@5.1.0
  - @osn/auth-ui@7.7.7

## 0.34.0

### Minor Changes

- a701bf3: An account at its profile cap is no longer offered "Add a profile".

  - `@osn/api`: `GET /profiles/list` answers `maxProfiles`, the most profiles the account may hold (`accounts.maxProfiles`), beside `profiles`.
  - `@osn/client`: `listProfiles()` now resolves to a `ProfileList`, `{ profiles, maxProfiles }`, where it resolved to the array; `maxProfiles` is `null` when the answer names none. `useAuth()` gains `maxProfiles()`, the cap the list on screen came with.
  - `@musubi/social`: at the cap, the account menu's "Add a profile" gives way to a row that cannot be chosen, and Settings' button to a line, both saying "You've reached this account's limit of N profiles."
  - `@tools/lab`: the auth-ui stories' auth values carry `maxProfiles`.

### Patch Changes

- Updated dependencies [a701bf3]
  - @osn/client@5.0.0
  - @osn/auth-ui@7.7.6

## 0.33.9

### Patch Changes

- 52aafb0: Toasts draw their tone marks and close cross as inline SVG, not font characters. Success, error and info stand on a filled disc in the tone's colour with a check, a cross or an "i" cut out of it; warning on a filled triangle with an "!"; loading is a faint ring with an arc turning about its own centre. Each mark is 1.15em and sits centred on the message's first line. Two new names, `--toast-mark-warn` and `--toast-mark-warn-ink`, let an app give warning's triangle its own fill and paint its "!": Musubi and Pulse set an amber fill with a dark "!" in their light themes.
- Updated dependencies [52aafb0]
  - @shared/toast@0.3.18
  - @osn/auth-ui@7.7.5

## 0.33.8

### Patch Changes

- 4a8045e: The account-menu browser test waits for its trigger to become accessible
  before clicking it. Kobalte clears the `aria-hidden` the previous test's menu
  left on `<body>` a frame later, and under Bun 1.4.5 the test read the trigger
  inside that window.

## 0.33.7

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
  - @osn/auth-ui@7.7.4
  - @osn/client@4.11.1
  - @shared/design-tokens@0.12.1
  - @shared/legal@0.2.1
  - @shared/toast@0.3.17
  - @shared/ui@0.24.1

## 0.33.6

### Patch Changes

- cb59a35: The Security tab of Settings dates each session by when its device signed in and when it was last used: "Signed in 3 days ago at 9:12 AM", "Last used yesterday at 10:47 PM". The time, in the reader's own clock and without seconds, follows the day words while they name one day; from a week back the day words stand alone ("2 weeks ago"). A session with no recorded use reads "Never used".

  `GET /sessions` returns `signedInAt` in place of `createdAt`: when the device signed in, kept across every renewal (`coalesce(authenticated_at, created_at)`), and lists only unexpired sessions. `@osn/client`'s `SessionSummary` carries the same field. A list without it draws the row's "Last used" line alone. The account export's `sessions` records gain the same `signedInAt`.

- Updated dependencies [cb59a35]
  - @osn/client@4.11.0
  - @osn/auth-ui@7.7.3

## 0.33.5

### Patch Changes

- 943535d: Every Settings tab's card is `Card padding="section"`, 12px inside on a phone, so on a 320px screen the authenticator's setup row is 262px and each of its six code boxes 40.3px, over the 40px floor. From 768px the cards keep 20px.
- Updated dependencies [943535d]
  - @shared/ui@0.24.0
  - @osn/auth-ui@7.7.2

## 0.33.4

### Patch Changes

- bbff448: Every copy action leads its words with one copy glyph. `@shared/ui` adds `CopyGlyph` (`@shared/ui/ui/copy-glyph`): lucide's `copy` at 14px and a 1.75 stroke, hidden from assistive technology, in the control's own ink or, with `tone="tertiary"`, the resting-icon ink. `@osn/auth-ui`'s two Copy buttons (recovery codes, setup key) lead with it in Musubi's resting-icon ink; pulse's share sheet leads Copy link with it, and its destinations fade their colours without their focus outline. Musubi's browser tests hold the glyph on both Copy buttons; the lab shows it under `shared/ui/display`.
- Updated dependencies [bbff448]
  - @shared/ui@0.23.0
  - @osn/auth-ui@7.7.1

## 0.33.3

### Patch Changes

- 5652a9b: Musubi's own pages say a refused action in a line beside it, in the copy map's words, and never show the error's own text. A refused connection request, accept, decline, cancel, removal or unblock, an organisation's create, save, delete, decline or member removal, a profile's delete, and Download my data or Send me a link each draw an inline danger line above the action they follow; dialogs whose write runs inside them stay open with the line above their buttons. A refused profile switch, a sign-out that fails and the create-profile sheet failing to load draw the shell's line above the page. A `429` reads the wait sentence everywhere. Toasts say only what went through, and `describeActionError` is gone.

## 0.33.2

### Patch Changes

- 61cb663: The authenticator app's setup key shows in groups of four, with Copy beside it: Copy, or a copy of a selection inside the key, puts the key on the clipboard without spaces, "Copied" lands beside the button, and a refused write says so. On a phone the panel's "Add an authenticator app" sits under its intro. Confirm refuses a device name that holds the key. The set-up row reads "Added {day}" and "Last used {when}" or "Never used", as the passkey rows do. `RecoveryCodesView` and `TotpView` share one copy helper.
- Updated dependencies [61cb663]
  - @osn/auth-ui@7.7.0

## 0.33.1

### Patch Changes

- 7bf6464: `ResponsiveDialogContent` passes its focus hooks to `DialogContent` by name, now that `DialogContent`'s type names them.
- Updated dependencies [7bf6464]
- Updated dependencies [9abc079]
  - @shared/ui@0.22.0
  - @osn/auth-ui@7.6.2

## 0.33.0

### Minor Changes

- 5955efb: The Security tab of Musubi's Settings changes the account's email: `ChangeEmailForm` mounts last, after the sessions. A change reads the sessions and passkeys again, and the Account tab shows the new address, with "Change it in Security." under the field; Handle, Email and Profile ID are named by their labels, and the tab's sign-in note speaks of security, not only passkeys. In `@osn/auth-ui`, `ChangeEmailForm`'s "Send a link" is 40px tall below `md`, its address field takes no spellcheck or capitals, the finishing and done lines take focus as they appear, and the done line draws the address as the wait does, so a long one breaks inside a phone's column. The lab has a story for each state of the form, a long address among them.

### Patch Changes

- b3287f8: The step-up caller tests find the passkey name field by its name, so they still pass once Settings also shows the change-email form.
- Updated dependencies [5955efb]
  - @osn/auth-ui@7.6.1

## 0.32.0

### Minor Changes

- ea8ff23: Every step-up sheet says why it asks: `StepUpDialog`'s props now require a `reason` or a `warning` (`StepUpCause`), so a host that gives neither does not compile, and an empty `warning` leaves the `reason` as the line. In Musubi, removing a member from an organisation asks first in a confirmation sheet, "Remove {name} from {organisation}?", with a red Remove, and the organisation page's Edit, Delete and Remove each act on the organisation they opened on. The lab's step-up stories each give the sheet its line.

### Patch Changes

- Updated dependencies [ea8ff23]
  - @osn/auth-ui@7.6.0

## 0.31.2

### Patch Changes

- 9ea027f: The design documents of `@osn/auth-ui` and Musubi now state the Turnstile theme, the sessions sheet and tag, the security banner's headlines and link, and `NoticeAction`.
- Updated dependencies [9ea027f]
  - @osn/auth-ui@7.5.1

## 0.31.1

### Patch Changes

- db00a32: - `@shared/ui`: `NoticeAction`, from `@shared/ui/ui/notice`, is the underlined button that ends a notice's line ("Try again", "Lost your passkey?"). It keeps the line's ink, is underlined at rest and set at 500, draws `Button`'s focus ring, and is `type="button"`.
  - `@osn/auth-ui`: `InlineAction` and its `./InlineAction` export are gone; `SignIn` and `LoadFailed` draw `NoticeAction`. `LoadFailed` is exported as `./LoadFailed` and takes `retrying`, which takes Try again away while a retry is out; a Try again pressed with focus on it leaves focus on the line meanwhile, and gets it back if the retry fails.
  - `@musubi/social`: the profile list's failed-load line is `@osn/auth-ui`'s `LoadFailed`, the Security views' line; what it says does not change. `PageErrorBoundary`, the account-deletion screens and `/confirm/:requestId` draw `NoticeAction`; nothing changes on screen.
  - `@tools/lab`: the `NoticeActions` story in `shared/ui/feedback`, and `NoticeAction` on the overview.
- Updated dependencies [db00a32]
  - @shared/ui@0.21.0
  - @osn/auth-ui@7.5.0

## 0.31.0

### Minor Changes

- bb0450c: The Security tab of Settings lists the account's sessions after Recovery codes. This device's row is tagged "This device" and has no Sign out; another device's Sign out acts at once on the handle its row was drawn with; "Sign out everywhere else" asks first in a confirm sheet instead of the browser's dialog. The list reads through Musubi's page cache, and a passkey added or removed on the tab reads it again.

  The security-event banner gives every kind of event osn-api records a headline of its own, in plain words, links to the host's security settings (`securityHref`), and keeps on show any event an acknowledgement left. `@osn/client` lists every security-event kind (`SECURITY_EVENT_KIND_VALUES`), held equal to `@shared/observability`'s by a contract test, and `logout()` resolves whether osn-api cleared the session.

  The account menu says "Sign out", and signing out says how it went in one toast. The recovery-codes notice email points at Settings, under Security.

### Patch Changes

- Updated dependencies [bb0450c]
  - @osn/auth-ui@7.4.0
  - @osn/client@4.10.0

## 0.30.4

### Patch Changes

- 9103e4a: Tests that polled a spy with `vi.waitFor` now await a promise the mock resolves when it is called, then check the call count once: `RecoveryCodesPrompt` (whose two quiet cases now settle the status answer before checking the prompt is absent), `OnboardingGate` and `RecoveryLoginForm`. No shipped code changes.
- Updated dependencies [9103e4a]
  - @osn/auth-ui@7.3.1

## 0.30.3

### Patch Changes

- 6854ddf: Passkeys in Settings: the last passkey's Remove is disabled and described by "You can't remove your last passkey." under the list; Rename opens a field focused on the name, selected, where Enter saves and Escape cancels; adding, renaming and removing a passkey each end in a success toast; dates show the day, and "Last used" is relative ("3 days ago", "Never used"); an account with none says so. A new passkey's default name comes from the device that added it ("Safari on iOS", "Security key", "Phone or tablet"), numbered when the account already holds it ("Chrome on Windows #2"). A passkey's transports are stored and read back only as a list of strings.
- Updated dependencies [6854ddf]
  - @osn/auth-ui@7.3.0

## 0.30.2

### Patch Changes

- 549793f: The sign-up and sign-in bot challenge follows the theme the host passes in `turnstileTheme` (`SignIn`, `Register`, `RecoveryLoginForm`), and draws again when it changes. Musubi passes the theme it shows: the person's choice, or the device's under System.
- Updated dependencies [549793f]
  - @osn/auth-ui@7.2.0

## 0.30.1

### Patch Changes

- 2d39e84: Recovery codes in Musubi's Settings ask before they are lost. While new codes are on their way or on screen and not ticked as saved, a link, a Settings tab, Back and Forward each ask "Leave without saving your codes?" first, in a sheet that says the old codes have already stopped working; Cancel, Escape and a press outside keep the codes and the address, and Leave goes on once the sheet has slid away. A move made while Generate's request is out waits for the codes, then asks. `RecoveryCodesView` takes `onUnsavedChange`, handing its host the question (`UnsavedCodes.askToLeave`, exported), which Musubi's `SettingsPage` asks from the router's `useBeforeLeave`; the view guards a reload or a closed tab itself, listening for `beforeunload` only while codes are unsaved, and listens for neither `hashchange` nor `popstate`. Codes sit one to a line, in one column below `md` and two from it, and are not offered for translation. Copy says "Copied" in a live region on a line held under it, so nothing moves, and a refused clipboard write says so in a line of its own that goes with the codes. A warning shows when three or fewer codes are left, and again when none are. The view draws its own "Recovery codes" heading and one intro, so Musubi draws neither; Generate and Done sit at their own width, Generate filled only when the count says the account has no codes and `secondary` otherwise; focus goes to the heading as new codes draw and after Done; "Generate a new set?" says the step-up confirms it's you, not your passkey, and reads its line on Cancel. Musubi's recovery-code prompt keeps quiet on every Settings tab and goes for the page once a set is saved there. The lab adds the running-low and used-up stories.
- Updated dependencies [2d39e84]
  - @osn/auth-ui@7.1.0

## 0.30.0

### Minor Changes

- df4fda0: `/authorize` is finished. Every Cancel declines the request through `POST /authorize/decline`, so a person signed out can say no from the sign-in screen and nobody is asked to sign in only to refuse. Allow reads "Allowing…" and Cancel "Cancelling…" while they wait. A request that has been used or has expired ends on one sentence, "This request has already been used or has expired.", on a card with a way to Musubi and no retry. Each screen names its browser tab. "Terms" and "Privacy" sit at the foot of every `/authorize` screen and of the rail.

  osn-api's page for an `/authorize` it cannot hand over now wears Musubi's colours and type, says what went wrong without printing the error code, and is served with a policy that allows only its own inline style.

### Patch Changes

- Updated dependencies [df4fda0]
  - @osn/client@4.9.1
  - @osn/auth-ui@7.0.2

## 0.29.1

### Patch Changes

- a4ca4f7: `POST /login/recovery/end` ends a restricted session by its own access token: it deletes the restricted sessions of the family the token's `osn_sid` names, live or renewed since, and clears the session cookie and its marker only when the cookie names that family. It answers 204 whatever it finds, and has its own per-IP limit of 10 a minute. `@osn/client`'s `RecoveryClient` gains `endRecoverySession({ accessToken })`. `RecoveryLoginForm` sends it whenever it lets a held session go without a passkey: Leave, Start again, the timed-out screen, the form unmounting, and a recovery answer that lands after the form has gone. `@shared/observability` adds the `recovery_end` rate-limited endpoint, the `end_recovery` session action and `RecoverySessionEndResult`, counted as `osn.auth.recovery.session_end`. The lab's recovery stubs carry the new method.
- Updated dependencies [a4ca4f7]
  - @osn/client@4.9.0
  - @osn/auth-ui@7.0.1

## 0.29.0

### Minor Changes

- 0e4f0ca: The account menu offers "Add a profile", which opens "Create a new profile" over the page; Settings' Profile tab's "Add a profile" and the add-a-profile card open the same sheet, and its toast offers "Switch to @handle". Settings' Profile tab lists every profile of the account: the one in use marked "Active", every other one with Delete, which asks first, and one row's placeholder while the list loads. Connections' empty note links "Discover", the "coming soon" display-name field is gone, and the recovery-codes prompt is a card whose dismiss is an SVG cross; its buttons and the signed-out notice's Sign in are 40px tall below `md`. On a phone, the bottom bar's Organisations tab reads "Orgs" (its name stays "Organisations"), and no tab is narrower than its label, so at 320px every label stays on screen and clear of the next. A test fails on any font glyph used as an icon in `src/`.

### Patch Changes

- Updated dependencies [0e4f0ca]
  - @osn/auth-ui@7.0.0

## 0.28.8

### Patch Changes

- d78c16f: Musubi's sign-in and recovery sign-in clear an error line as the person types and at every change of view, and put focus in each new view's first field, its action where it has none, or its heading. Back on the recovery chooser returns focus to the way that was left. The chooser makes "Email me a link" its action, with the authenticator and the recovery code above it. The recovery-code field takes the code face and asks phones not to capitalise it. A refused recovery code is emptied, and so are the authenticator's boxes after a refusal or a check that got no answer; a refusal that lands after an emailed link's poll has moved the form on draws nothing. While `RecoveryLoginForm` holds a recovery session, Cancel asks "Leave without a passkey?" first, and Leave lets the session go without posting `/logout`, which ends whatever session the browser's cookie names. However the form goes while it waits on an emailed link, the wait goes with it, in the tab's storage too; a reload still resumes it. `SignIn` and `RecoveryLoginForm` take `onHoldChange` (its `RecoveryHold` type is exported), which Musubi uses to refuse Escape, a press outside and a drag meanwhile, running the same Cancel on Escape and a press. `/authorize` hides "No account yet? Create one" meanwhile. Once a passkey is added, recovery and `Register` both read "Passkey added", "You're not signed in yet. Sign in with your new passkey to finish.", and sign-in opens with the identifier the recovery was granted for, focus on Continue. Whenever the passkey form comes back with the identifier filled in, Continue takes focus, or the verification challenge holds it until Continue can; a token that expires under Continue hands focus to the challenge and back, and the form's token goes when the form does. `SignIn`, `Register` and the recovery chooser say in plain words when a browser cannot use passkeys. `CheckEmailView` takes `linkLimit`, and recovery's wait states "We can send up to 3 links for this request." from the first moment; the lab's recovery stories show it. `DialogActions` and `ViewStep` take `cancelDescribedBy`.
- Updated dependencies [d78c16f]
  - @osn/auth-ui@6.7.0

## 0.28.7

### Patch Changes

- Updated dependencies [92a3716]
  - @osn/client@4.8.1
  - @osn/auth-ui@6.6.2

## 0.28.6

### Patch Changes

- Updated dependencies [e265f5d]
  - @shared/legal@0.2.0

## 0.28.5

### Patch Changes

- 440a4d8: `@shared/email` adds the `registry-payout-holder-erased` template, and it and `registry-payout-retired` wrap a wedding name with no spaces inside their frame. osn-api's scheduled deletion email gives an app action whose only choice is its default that choice's words under "Delete everything". Musubi's deletion flow leaves such an action's words at full strength when "Delete everything" is ticked.

## 0.28.4

### Patch Changes

- ce260f9: Musubi's privacy notice and terms say that a change that matters is emailed to the address on the account before it takes effect, saying what changes and from what day.

## 0.28.3

### Patch Changes

- 065e215: Musubi maps the contract's menu-row corner, `--ui-radius-menu-row`, to its 8px `--radius-md`, so the rows of the account menu and the theme menu take the 8px corner `DESIGN.md` §Radii gives list rows and nav items, while `@shared/ui`'s drawn Checkbox, which reads `--ui-radius-sm`, keeps its 6px box. `DESIGN.md` names the mapping and drops menu rows from its list of known breaks.
- Updated dependencies [b378067]
  - @shared/design-tokens@0.12.0
  - @shared/ui@0.20.2
  - @osn/auth-ui@6.6.1

## 0.28.2

### Patch Changes

- e393eb0: Musubi's sign-up keeps what was typed across a closed dialog or a reload, says under the handle what typing does to it, refuses a date of birth in the future or more than 120 years ago with a line saying so, and holds Send for a minute after a rate limit, counting down. The passkey step names the handle the account was made under, comes back after a reload or a closed tab while the account's session lasts, and ends on a screen with a heading, a line and one action when that session has gone: Sign in, or Sign in with your new passkey once the passkey is in. `Register` takes `onSignIn` and `SignIn` takes `onCreateAccount`, and Musubi's dialogs link to each other with them, the second opening once the first has closed. `CreateProfileForm`'s handle field shows the same hint and too-long line as `Register`'s, from `@osn/auth-ui/handle-copy`. `SignIn` removes the sign-up draft and the passkey-step marker once its session is published, on every host, and `forgetEnrolling(profileId)` removes the marker only when it names that account.
- Updated dependencies [e393eb0]
- Updated dependencies [e393eb0]
  - @osn/auth-ui@6.6.0
  - @osn/client@4.8.0

## 0.28.1

### Patch Changes

- cd4349b: `ProfileOnboarding`'s "Create a new profile" sheet no longer closes on Escape, a press outside or a drag down while its create request runs; once the request ends, they close it as before. `CreateProfileForm` takes an optional `onBusyChange(busy)`, called with `true` when the request starts and `false` once it ends. Musubi's `DESIGN.md` lists the sheet among those that give on the rubber band while their call runs.
- Updated dependencies [cd4349b]
  - @osn/auth-ui@6.5.11

## 0.28.0

### Minor Changes

- b8fc725: Musubi chooses profiles, draws avatars and offers organisation actions in one way each.

  - `/authorize` is one layout. Every screen that decides leads with the app's client card, the picker included. Its heading is an `AuthHeader` `h2`. One notice slot sits directly above the actions. The actions are one full-width column, with Cancel `secondary` and last. The account screen and the picker choose a profile with the new `ProfileChoice`: radios in bordered rows, the chosen one edged in ink. The picker leaves only on Continue. Allow is offered only while the profile it would post is on screen, and a choice made for one account never stands for another.
  - The account menu is the profile switcher. Each profile is a `menuitemradio` row, the active one checked. Choosing another switches to it, and every row is held while the switch runs. The "Switch profile" dialog is gone, and so is `ResponsiveDialogContent`'s `width` prop.
  - `ProfileAvatar` and `OrgAvatar` draw every avatar. A person's is a circle and an organisation's a square with 8px corners. Each shows the picture or the initials, never both, and one rule makes the initials. The account menu's 20px circle shows the first initial alone, since two at 12px overflow it.
  - `GET /organisations/:handle` answers the caller's own standing, `caller: { role, owner } | null`, and `@osn/client`'s `getOrg` types it. An organisation's page offers Edit to an admin and Delete to the owner. It offers Remove on a member's row to an admin, and on an admin's row too to the owner, never on the reader's own row. A reader whose standing is unknown is offered nothing. A read of the standing that fails, a defect included, is logged and answers `null`.
  - `@osn/auth-ui`: comments and `DESIGN.md` name the account menu as Musubi's switcher, and `AuthHeader`'s comment gives what `/authorize` loads for its dialog module, measured from `vite build`.

### Patch Changes

- Updated dependencies [b8fc725]
  - @osn/client@4.7.0
  - @osn/auth-ui@6.5.10

## 0.27.4

### Patch Changes

- Updated dependencies [9aab460]
  - @shared/ui@0.20.1
  - @osn/auth-ui@6.5.9

## 0.27.3

### Patch Changes

- 7dc3d8e: Musubi's privacy notice says deleted data can stay in the database provider's restore copies for up to 30 days, and that each security record, not each session, keeps a device label and a keyed hash of the IP address. The privacy notice and terms say a change shows as a new date at the top of the page.

## 0.27.2

### Patch Changes

- ca94e62: A `Dialog` sheet below `md` can be dragged down by its title row, or by its body once scrolled to the top, to close it. It follows the finger, its scrim fading with it; let go past a quarter of its height or after a flick it closes through `onOpenChange(false)` on a no-bounce spring started at the finger's speed, and otherwise springs back. Under reduced motion it still follows the finger and fades once let go. `DialogContent` takes `dismissible`, which refuses the drag, Escape and a press outside while false; the step-up sheet, the profile switcher and the delete-organisation confirmation pass it while their call runs. The rubber band and the spring move to `@shared/ui/lib/spring`. The lab gains a `DialogSheetDrag` story.
- Updated dependencies [ca94e62]
  - @shared/ui@0.20.0
  - @osn/auth-ui@6.5.8

## 0.27.1

### Patch Changes

- c266b7f: Removing an app's data takes a passkey. `pulse_app_delete` and `zap_app_delete` at `/internal/step-up/verify`, and `cire_app_delete` at `POST /step-up/requests/:id/confirm`, now admit a passkey step-up alone (`appDeleteAllowedAmr`, fixed in `context.ts`), and a passkey added by an emailed link, an authenticator code or recovery only once it is 72 hours old. The confirm route answers a passkey inside that hold `403 { error: "passkey_held", hold_ends_at }`; `createAppStepUpClient().confirm` resolves it as `{ status: "held", holdEndsAt }`.

  `StepUpDialog` offers the passkey alone for the three purposes. Musubi's confirm page always tells a person with no such passkey to add one in Settings and start again from the app in 3 days, and names the day and time a held passkey's hold ends.

  Every passkey enrolled from a restricted recovery session is stamped `recovery`, and so is an account's first passkey enrolled within 72 hours of any recovery, so it waits out the same hold; a first passkey from sign-up stays `webauthn`.

  `osn.auth.step_up.verified` gains a bounded `purpose` attribute, and `osn.auth.recovery.cooldown` an `app_delete_refused` outcome.

  The lab's `osn/auth-ui/StepUpDialog/AppDataRemoval` story shows the sheet for removing an app's data, and the playground offers `cire_app_delete`.

- Updated dependencies [c266b7f]
  - @osn/client@4.6.0
  - @osn/auth-ui@6.5.7

## 0.27.0

### Minor Changes

- 91b32ae: Musubi's Settings › Connected apps links an app's own screen for removing a person's data from it, as "Remove my data from <app>". `oauth_clients` gains a nullable `manage_data_url` that only an operator sets (migration `20261119150713_oauth_clients_manage_data_url`). `GET /oidc/connections` answers it as `manageDataUrl` only while it passes a read rule in `osn/api/src/services/auth/client-links.ts`: at most 512 characters, canonical, no user name or password, `https:` (or `http:` to localhost), on the origin of a registered redirect URI or of the app origin osn-api's deployment pins to the client (`CIRE_ORGANISER_ORIGIN` for `CIRE_OIDC_CLIENT_ID`), and never for a disabled client; a refused value counts on the new `osn.oidc.manage_data_link.refused`, and a client whose stored `redirect_uris` is no JSON list refuses only its own link. `@osn/client`'s `OidcConnection` carries `manageDataUrl`. Musubi draws the link on its own line in the app's row, through `followableLink`, in a new tab; the page cache records each Connected apps row's kind so the placeholder keeps each row's height. The musubi stack's dev seed sets cire's link to the organiser portal's `/#/remove-data`. Account erasure keeps the time an owner disabled their client, where it had one.

### Patch Changes

- Updated dependencies [91b32ae]
  - @osn/client@4.5.0
  - @osn/auth-ui@6.5.6

## 0.26.5

### Patch Changes

- Updated dependencies [80aa052]
  - @osn/client@4.4.1
  - @osn/auth-ui@6.5.5

## 0.26.4

### Patch Changes

- 6983b72: Tests only: drop 26 cases that another test or an E2E step already checks, and tighten those that could pass on broken code.

## 0.26.3

### Patch Changes

- Updated dependencies [0edd50f]
  - @osn/auth-ui@6.5.4

## 0.26.2

### Patch Changes

- Updated dependencies [c4bd23e]
  - @shared/ui@0.19.1
  - @osn/auth-ui@6.5.3

## 0.26.1

### Patch Changes

- 057f124: A long `Dialog` keeps its title in view. The panel, sheet or card, is capped at 85% of the window at every width and scrolls; `DialogHeader` sticks to its top with no line under it, and a 16px fade from `--ui-surface` comes in under it over the first 16px of scroll on a CSS scroll timeline, the same under reduced motion, since it moves nothing. A browser without scroll timelines keeps the hairline. The panel's scroll padding follows the header's height, so a field reached with Shift+Tab arrives with its label clear of the header and the fade; a header taller than a third of the panel stops sticking; and focus the trap wraps onto a control out of view scrolls the panel to show it. Pulse's guest list takes the shared cap in place of its own. `tokens.css` adds `scroll-edge-timeline` and `scroll-edge-fade`. Musubi, `@osn/auth-ui` and pulse record it in their `DESIGN.md`; the lab adds a `DialogScrollEdge` story.
- Updated dependencies [057f124]
  - @shared/ui@0.19.0
  - @shared/design-tokens@0.11.0
  - @osn/auth-ui@6.5.2

## 0.26.0

### Minor Changes

- 9c94043: `/authorize` parks a sign-in from an app by an account whose deletion is pending for Musubi's page, and `GET /authorize/context` says `pendingDeletion: true`, so the page can show the deletion screen. The app hears nothing until the person acts: going back sends the refusal a Cancel sends, and keeping the account lets them approve the same request. `prompt=none` answers as for a browser with no session. An approval from such an account is refused with `access_denied` before the request is spent. `@osn/client`'s authorize client reads `pendingDeletion`, names `access_denied`, and gains `decline(requestId)`; its Solid `AuthProvider` takes `listProfiles={false}` for a screen that shows no profile.

  Musubi's `/authorize` shows such an account the deletion screen under the app's card: the day the account is deleted, Keep my account, Download my data, Back to the app and Sign out, with a line saying the person is not signed in to the app. After a keep the page goes on to consent for the same request; if the request has expired by then, it says the account is back and to start again from the app. If the screen's code fails to load, the page still offers Back to the app.

### Patch Changes

- Updated dependencies [9c94043]
  - @osn/client@4.4.0
  - @osn/auth-ui@6.5.1

## 0.25.2

### Patch Changes

- af3afd7: The account-deletion screen and the scheduled email name the day the account is deleted on or shortly after, never a clock time, and offer the keep before that day. The screen prints the day in the reader's zone; the emails print UTC days and say so, and the account-deleted email gives the day the handles are released. An organisation's decline is offered before its last day, not until it. osn-api's notice test reads the new wording.

## 0.25.1

### Patch Changes

- 6612006: The operator record has two mailboxes, `privacyEmail` and `supportEmail`, in place of `contactEmail`, names New South Wales as the governing law, and drops `merchantOfRecord` and `accountDataRetention`. `IDENTITY_FIELD_NAMES` lists the fields every page's draft banner covers. Musubi's and Pulse's terms add a minimum age of 13 (or the higher age a country sets), an AUD 100 liability cap and New South Wales courts, and point at the account terms without saying when a reader accepted them. Musubi's privacy notice says what the sign-up date-of-birth check and the email-verification lookup send, and who sends it. Pulse's pages call the reader's account a Musubi account. The Musubi site's notice says the site serves its own fonts, and its terms say the source code is ours. `Register` takes a required `legal` prop (`termsHref`, `privacyHref`), and its details step says "By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice.", each linked to the host's page in a tab of its own; Musubi passes `/terms` and `/privacy`.
- Updated dependencies [6612006]
  - @shared/legal@0.1.0
  - @osn/auth-ui@6.5.0

## 0.25.0

### Minor Changes

- 5742a4e: An app whose own pages cannot run a step-up asks for one through Musubi: an app step-up request. osn-api adds the purpose `cire_app_delete` (spent by `cire-api` alone), `POST /internal/step-up/requests` to begin a request bound to the hash of a secret the app's cookie holds in the asking browser, `GET /step-up/requests/:id` and `POST /step-up/requests/:id/confirm` for Musubi's confirm page, and a request form of `/internal/step-up/verify` that spends nothing and answers the account and every profile of it. The return address is pinned to `CIRE_ORGANISER_ORIGIN`, which the musubi stack sets. `@osn/client` adds `createAppStepUpClient`; `@osn/auth-ui`'s step-up sheet offers its three factors for the new purpose. Musubi adds `/confirm/:requestId`, and follows an app's `http:` link to this machine, which osn-api forwards from a local run only. New counter `osn.auth.app_step_up.requests`; two step-up limiters join the rate-limit endpoint list. The musubi stack registers cire-api's dev key with `step-up:verify`.

### Patch Changes

- Updated dependencies [5742a4e]
  - @osn/client@4.3.0
  - @osn/auth-ui@6.4.1

## 0.24.1

### Patch Changes

- 9ea44d7: The privacy notices and terms say what deleting a Musubi account does: it is deleted once 7 days have passed, usually within a day of the date shown, and can be kept until then by signing in and choosing Keep my account; its handles are held for 30 days by a keyed hash; each app deletes what it holds except what others still rely on. Musubi's notice and terms name only what Settings can do (download your data, disconnect an app, delete your account), and a test fails when either names an action Settings has no control for. A Cire wedding deleted with the account is said to wait for any payment still settling. Pulse's notice says what happens to RSVPs and hosted events. The two marketing sites say where an account is deleted, and links inside the Musubi marketing site's legal text are underlined.

## 0.24.0

### Minor Changes

- db8c428: A person can now download their data or have a link to it emailed (Settings → Account → Your data), and delete their account from Settings → Account → "Delete account…": a page in three steps that says what happens, asks what each app's open items should become (or deletes everything), takes the handle typed and a step-up, then schedules the deletion seven days out. Until then, signing in shows one screen with the date, Keep my account, Download my data and Sign out, and nothing else of the app. An organisation that passed to someone by succession can be declined from its page, through the "you now own" email's link; the page offers it only when the API says this person may still decline it. An organisation's Delete now asks in the app's own dialog instead of the browser's.

### Patch Changes

- db8c428: `Checkbox`, `RadioGroup` and `Switch` draw on one rule: the control sits on its words' first line whatever their length, 8px from them, at prose leading; a chosen radio's 8px dot sits in the centre of its 16px circle; options are 8px apart in a column and 16px in a row; keyboard focus is the house outline, 2px off. `align` is gone (every control sits on the first line). `RadioGroup` and `Checkbox` take `touch`: below `md` each row is a 44px target and the space between options stays even, with nothing around it moving. `RadioGroupItem` takes a `description`. Musubi's deletion flow and the recovery-codes box use `touch` in place of their own row classes; Pulse's attendance setting puts each option's line under its words, and Pulse maps `--ui-choice-edge` to its `--subtle`, so an unchosen radio's edge clears 3:1 (it was 1.10–1.31:1 on `--input`, an edge nobody could see on a dark card); Pulse's and Musubi's contract tests hold the choice edge at 3:1 on every ground in both themes.
- Updated dependencies [db8c428]
- Updated dependencies [db8c428]
  - @shared/ui@0.18.0
  - @osn/auth-ui@6.4.0
  - @osn/client@4.2.0
  - @shared/design-tokens@0.10.0

## 0.23.16

### Patch Changes

- d0e0687: Settings' Security tab reads through Musubi's page cache. Coming back to the tab draws the passkeys, the authenticator app and the recovery-code count it last had at once, and reads them again behind them; the cache goes with the session that read it, as every page's does. After a write on the tab no row it may have changed is shown again: a rename or a removal shows its outcome at once, a refused write keeps the rows, and anything else draws the panel's placeholder until the read lands — the old set's recovery count included. Remove, Save, "Add an authenticator app" and Generate, pressed while a read is out, are busy ("Checking…") until it lands and act only on what it answers. `PasskeysView`, `TotpView` and `RecoveryCodesView` take an optional `read` (`SettingsRead`, exported from `@osn/auth-ui/settings-read` with `ownRead` and `writeEnd`); without one they read for themselves.
- Updated dependencies [d0e0687]
  - @osn/auth-ui@6.3.0

## 0.23.15

### Patch Changes

- Updated dependencies [f040da3]
  - @shared/design-tokens@0.9.1
  - @shared/toast@0.3.16
  - @shared/ui@0.17.1
  - @osn/auth-ui@6.2.4

## 0.23.14

### Patch Changes

- 3ba8aa7: Chrome fills the email verification token on dev Musubi: the dev trial token names `musubi.esv.tools` itself, and the sign-up form sets the hidden field's nonce after the field is in the page.
- Updated dependencies [3ba8aa7]
  - @osn/auth-ui@6.2.3

## 0.23.13

### Patch Changes

- d9a12fc: Musubi's dev tier can try the browser Email Verification API with a real Chrome: musubi social serves a second Chrome origin-trial token, for the dev zone and its subdomains, beside the production one, and the musubi stack turns `OSN_EMAIL_VERIFICATION_API` on for osn-api on stage `dev` only. Production stays off. The origin-trial test checks every token in `_headers` and fails 14 days before one expires, and the verifier sets its outcome on the `auth.email_verification.verify` span, where the dev tier's traces show it.

## 0.23.12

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
  - @osn/client@4.1.2
  - @osn/auth-ui@6.2.2

## 0.23.11

### Patch Changes

- 7b90b0c: Settings' Connected apps rows take the 8px nested-row corner, drawn as `Card radius="md" padding="sm"`, and the placeholder holds the new 70px (74px below `md`) row height.
- Updated dependencies [7b90b0c]
  - @shared/ui@0.17.1
  - @osn/auth-ui@6.2.1

## 0.23.10

### Patch Changes

- 721b0f7: `CheckEmailView`'s Resend shows how far its wait has gone: while it reads "Resend in {n}s", a fill behind the label, the ghost button's own hover fill led by a 2px edge in the faintest ink, at the disabled button's opacity, empties at an even pace over the whole wait and is gone as the label reads "Resend link". It is a CSS transition timed from the wait's own deadline, so a fill drawn after a send starts part-empty and still empties as Resend unlocks, and every wait after an accepted Resend runs the whole length again. It reads only `resendWaitSeconds`, the same for every address. It says nothing to a screen reader, holds no room in the button, and is not drawn under reduced motion, in a contrast theme or in a browser without `@starting-style`, where the label's seconds carry the wait alone. Musubi's `DESIGN.md` lists it among the app's motions, and its `CheckEmailView` layout browser test holds the fill's place, timing, colours in both themes, and absence under reduced motion and forced colours.
- Updated dependencies [721b0f7]
  - @osn/auth-ui@6.2.0

## 0.23.9

### Patch Changes

- Updated dependencies [4deee2c]
  - @osn/client@4.1.1
  - @osn/auth-ui@6.1.5

## 0.23.8

### Patch Changes

- da04fab: A `Dialog` sheet slides. Below `md`, `DialogContent presentation="sheet"` rises from its own height below the bottom edge over `--ui-dur-slow` and falls back over `--ui-dur-base`, both on the new `--ui-ease-sheet` token (`cubic-bezier(0.32, 0.72, 0, 1)`), at full opacity and unscaled, with its scrim fading on the same pace; closed part-way up or reopened part-way down it turns round from where it is. It moves by CSS transitions through two new utilities, `animate-sheet-in` and `animate-sheet-out`, beside two keyframes that move nothing and tell Kobalte how long to keep a closing sheet mounted. Under reduced motion it does not slide: it fades in and out with its scrim, in place, on the same pace and curve, with no transform on any frame; a new `sheet-hidden` utility holds where a sheet starts and ends, its own height below the edge or, under reduced motion, in place and transparent. At `md` and up, and with `presentation="centred"`, nothing changes. `DialogOverlay` takes the same optional `presentation`. Every sheet changes with it: Musubi's dialogs below `md`, `@osn/auth-ui`'s step-up, "Generate a new set?" and "Create a new profile", and pulse's share sheet. Musubi's, pulse's and `@osn/auth-ui`'s design documents say so; the lab adds a `DialogSheetSlide` story and lists the new curve.
- Updated dependencies [da04fab]
  - @shared/design-tokens@0.9.0
  - @shared/ui@0.17.0
  - @osn/auth-ui@6.1.4

## 0.23.7

### Patch Changes

- Updated dependencies [582649a]
  - @osn/client@4.1.0
  - @osn/auth-ui@6.1.3

## 0.23.6

### Patch Changes

- Updated dependencies [9172b9c]
  - @osn/client@4.0.1
  - @osn/auth-ui@6.1.2

## 0.23.5

### Patch Changes

- Updated dependencies [3437d4a]
- Updated dependencies [3437d4a]
  - @osn/auth-ui@6.1.1
  - @osn/client@4.0.0

## 0.23.4

### Patch Changes

- Updated dependencies [0d8f467]
  - @osn/client@3.5.0
  - @osn/auth-ui@6.1.0

## 0.23.3

### Patch Changes

- Updated dependencies [fe8f780]
- Updated dependencies [fe8f780]
  - @osn/client@3.4.2
  - @osn/auth-ui@6.0.2

## 0.23.2

### Patch Changes

- 6951a86: Pages read through one cache. Coming back to Connections, Discover, Organisations, an organisation or Settings' Connected apps draws the rows it last had at once and reads them again behind them, so moving between pages draws no placeholder for a page already seen. A first load draws as many placeholder rows as that page last landed, one when nothing is known. Hovering, focusing or touching a link to a page starts its first read. Every entry, row count and read in flight is cleared when the session changes — sign-in, profile switch, profile reset, sign-out or the session ending — so no account or profile sees another's rows. A row action pressed while its list is being read again is busy, waits for the read, and acts only on a row still there; Unblock now takes the row off the list.

## 0.23.1

### Patch Changes

- ed7813d: `Button` presses: while a pointer or a held Space presses it, it scales to 0.97 over `--ui-dur-fast` on `--ui-ease-out` and eases back when let go, in every app that draws it (Musubi, `@osn/auth-ui`'s views, pulse). It sets `scale`, so a call site's `transform` stays. No press while disabled, busy or `aria-disabled`, at `size="inline"`, or under `prefers-reduced-motion: reduce`. The colour fade keeps Tailwind's 150ms and curve. Musubi's and `@osn/auth-ui`'s `DESIGN.md` name the press beside the orb, and the lab's `shared/ui/Button` gains a `Press` story.
- Updated dependencies [ed7813d]
  - @shared/ui@0.16.0
  - @osn/auth-ui@6.0.1

## 0.23.0

### Minor Changes

- 123bb37: Every dialog `@osn/auth-ui` and Musubi draw has one shape: the title alone in the header, centred; the body; then a footer with Cancel (`secondary`) first, beside the step's one action, both `sm` and 40px tall below `md`. The step-up sheet says one line under its title naming the cause ("To generate recovery codes, confirm it's you."), and drops "Re-authenticate…" and "This action needs a fresh authentication. Choose a method below."

  Breaking, in `@osn/auth-ui`: `AuthHeader` with `host="dialog"` takes no `onCancel`, `cancelLabel` or `cancelDisabled` (a page header still does). `SignIn` with `host="dialog"` requires `onCancel` and takes no `cancelLabel`; `Register` with `host="dialog"` takes no `cancelLabel`. `RecoveryLoginForm` takes a required `host`, and `onDismiss` (the dialog's Cancel) with `host="dialog"`. `StepUpDialog`'s `reason` is the whole line it prints ("To change your email, confirm it's you."); with a `warning`, the warning is the one line. `CreateProfileForm` draws its own padded body and a dialog footer (Cancel, then Create profile): mount it straight inside a `DialogContent`, with no padding of your own.

  New: `DialogActions` (`@osn/auth-ui/DialogActions` and the barrel), every dialog's footer — Cancel first, then the step's one action, both `sm`, wrapping rather than scrolling sideways — for a host's own dialogs.

  - `SignIn`, `Register` and `RecoveryLoginForm` lay out each step through an internal `ViewStep`: in a dialog, the body with its ways back as centred links at its foot ("Lost your passkey?" under the field, recovery's "Back"), then the footer (none on a done line); on a page, the action spans the column with its links under it, so `/authorize`'s sign-in and create-account views look as they did. Recovery's "Back" buttons are links, and its chooser lists "Use a recovery code" after the factors that end in a passkey.
  - The step-up sheet opens with focus on "Use passkey", now the footer's action; the other factors sit above it. "Generate a new set?" and "Create a new profile" take the same header and footer.
  - Every view that opens the step-up sheet passes its line: adding a passkey, renaming one (by its current name), adding an authenticator app, generating recovery codes, acknowledging alerts and changing the email.

  - The recovery form's Cancel on the emailed link's wait ends the wait in this tab, as Back does, and a recovery that answers after the form has gone starts no session refresh.

  Musubi: the profile switcher, the remove-friend dialog and the create and edit organisation dialogs take `AuthHeader` and `DialogActions`, so their titles are centred and their footers match the auth views'; the switcher gains a footer Cancel after its rows, held with Escape and a press outside while a switch runs. The sign-in and create-account dialogs open with focus on the dialog itself, so no phone keyboard rises over the sheet. The lab's `AuthHeader`, `SignIn` and step-up stories show the new layout.

### Patch Changes

- Updated dependencies [123bb37]
  - @osn/auth-ui@6.0.0

## 0.22.2

### Patch Changes

- 12bb72c: `@osn/auth-ui`: three states where a person signing up could get stuck now have a way forward. `CheckEmailView` takes `productName` and, for sign-up and recovery, says above Resend once its first wait ends to look in the junk or spam folder for an email about the product; `Register` passes its `productName`, and `RecoveryLoginForm` takes one, which `SignIn` passes. `ConfirmLinkPage` states each flow's wrong-number lockout as fixed copy under its instruction and on every expired page, from `LINK_LOCKOUT` (`src/link-lockout.ts`), which a new `repo` test project (`test:repo`) holds to osn-api's constants; `showLockoutRule={false}` leaves it out where the host cannot tell the flow. `TurnstileWidget` names the causes of a challenge that cannot load and offers Try again, which loads the script afresh where it failed and renders the challenge again; a load unfinished 15 seconds after it started counts as failed; a host may add an `alternative` sentence (`SignIn` and `RecoveryLoginForm` name the recovery code); the package exports a `./TurnstileWidget` subpath. `@musubi/social`'s `/verify/:requestId` placeholder holds the taller ready card (590px below `md`, 560px from it), and a link whose id names no flow states no lockout rule. `@tools/lab` adds the TurnstileWidget stories and shows the new copy in the CheckEmailView and ConfirmLinkPage stories.
- Updated dependencies [12bb72c]
  - @osn/auth-ui@5.0.1

## 0.22.1

### Patch Changes

- a48ccfc: A failed profile switch, connection action or organisation create now shows plain words in its toast. A call that fails because the session ended says "Your session has ended. Sign in again."; any other failure shows the server's message, or the action's fixed sentence when there is none. The connections page's remove, accept, reject, cancel and unblock follow the same rule.

## 0.22.0

### Minor Changes

- cae963a: Every `@osn/auth-ui` view now paints with the `ui-*` contract alone, so it renders the same in any app that maps the contract: colours, type steps, weights up to 500 and radii, held by a new `token-contract.test.ts`. Breaking: `ProfileSwitcher` and its export are gone (no app used it; Musubi has its own switcher), `SignIn` and `Register` take a required `host` (`"dialog"` or `"page"`) and an optional `cancelLabel`. With `passkeyOnly`, a step-up sheet that carries a `warning` now waits for a factor press instead of starting the passkey prompt.

  - `SignIn` and `Register` head themselves with `AuthHeader`, so a dialog is named by the view's title ("Sign in to Musubi", "Create your Musubi account"); on a page they draw no frame and no side padding.
  - Settings rows are nested `Card`s (8px corners, 16px inside), drawn by one internal `SettingsRow` in all three panels, with the dates on two lines and the actions under the words below `md`, 40px tall; each action is named by its item ("Remove Work laptop", "Sign out Safari on iOS"). Each panel's own action ("Add a passkey", "Add an authenticator app", "Sign out everywhere else") is 40px tall below `md` too. Each list's placeholder is as tall as the row that replaces it at every width.
  - Removing a passkey or the authenticator app asks in the step-up sheet, titled "Remove {name}?" with its warning, instead of the browser's `confirm()`.
  - "Generate a new set?" and "Create a new profile" open as bottom sheets on phones, dismissed by a `secondary` Cancel. The codes sit in a muted well, and "I've saved these codes" is the drawn checkbox in a 44px row.
  - A failed recovery-code status read shows the failed-load line with Try again, and still asks before a rotation; an account with no codes gets a warn notice instead of red text. Blockers (no WebAuthn) are info notices.
  - One set of words for each action: "Add a passkey", "Remove", "Sign out" for one session, "Email me a link" in the step-up sheet, "Use your authenticator app", "Email or @handle", "Waiting for your passkey…". The glossary is `osn/auth-ui/DESIGN.md` §10.

  Musubi: the sign-in and create-account dialogs are named by their views. `/authorize` drops the frame around the sign-in panel, sets the app's name at the display step over the panel's 14px heading, and calls the create-account view's Cancel "Sign in instead"; its loading placeholder takes the new shape. `ResponsiveSkeleton` takes a width and a placement class, and both that placeholder and Settings' Security fallback draw with it; the fallback's head is 40px tall below `md`, as the panel's is. Settings → Security's "Recovery codes" heading is at the title step. The lab gets stories for `SignIn` and `Register` in both hosts and for each Settings panel.

### Patch Changes

- cb7cf9a: A browser test holds `@osn/auth-ui`'s `AuthHeader` in Musubi's sheet and in `/authorize`'s column, light and dark: at 320px a long title wraps beside a 40px Cancel with nothing scrolling sideways, both hosts' titles share one computed type and colour (14px at 500), and Cancel is a `secondary` Button in the dialog and a `ghost` one on the page. No app code changes.
- 008ca7c: The browser test of Settings' Security tab opens the step-up as a sheet: its shape at 320, 390 and 1440px, focus moving in and back on Escape or a press outside the card, the sheet kept open by that press while the passkey call runs, Resend held while the emailed link's wait runs, and a title naming a 64-character passkey kept inside the sheet. `DESIGN.md` says where the step-up sheet sits and how wide its code row is.
- Updated dependencies [8097327]
- Updated dependencies [cb7cf9a]
- Updated dependencies [008ca7c]
- Updated dependencies [cae963a]
  - @osn/auth-ui@5.0.0

## 0.21.10

### Patch Changes

- 90c891b: `Dialog` takes its shadow, its scrim and its sheet corners from the design-token contract.

  - `@shared/design-tokens` adds a scrim role, `--ui-scrim` (`bg-ui-scrim`), in its own `scrim` group of `CONTRACT_COLOR_TOKENS`. It sits in no contrast pair, so no app has to map it; unmapped it is black at 50%.
  - `DialogContent` casts `--ui-elev-2`, as `Modal` and a raised `Card` do, instead of Tailwind's `shadow-xl`. Musubi and pulse map no elevation, so their dialogs now cast `0 8px 24px rgb(0 0 0 / 0.12)`.
  - `DialogOverlay` and `Modal`'s `::backdrop` both paint `--ui-scrim`. Musubi's and pulse's dialog scrims paint the same pixels as before (black at 50%).
  - The sheet presentation keeps square bottom corners at every width below `md`; between 640px and 767px they were round.
  - The lab's colour story shows the new role, and its cire mapping carries cire's scrim.
  - Musubi's `DESIGN.md` records the elevation and scrim it leaves unmapped.

- Updated dependencies [90c891b]
  - @shared/design-tokens@0.8.0
  - @shared/ui@0.15.3
  - @osn/auth-ui@4.6.1

## 0.21.9

### Patch Changes

- 45c409b: `@osn/api` answers the tab that began a sign-up, recovery or email change alike whatever the link's reader does: a decline, a wrong number, or a right one the account's lockout refuses ends the request (`declined` or `ended`) and keeps it until its expiry, its poll answering `pending` with the number and its Resend `sent` with nothing mailed, as for an address nobody was mailed; wrong link secrets there no longer end the request, and every one past the fifth is refused unread. A begin's first sign-up link counts against a per-mailbox restart window (ten an hour, `registration_restart`) when the begin carried `previous` or a sign-up to the mailbox was declined in the hour before; a plain first begin always mails. Step-up writes a `step_up_link_declined` security event on a decline and a `step_up_link_lockout` event when wrong numbers lock its links, with the `osn.auth.step_up.lockout` counter. Recovery's per-address link allowance keys an IPv6 client by its /64. `@shared/rate-limit` adds `clientNetwork`. `@shared/observability` adds the two event kinds. `@osn/auth-ui`'s waiting screen's way back reads "Start again" from the first moment, the link page's refusal and "Cancelled" copy sends a sign-up, recovery or email change back to it, and the security banner names a turned-down step-up request; `@osn/client` knows the kind. `@musubi/social`'s layout test and `@tools/lab`'s story name "Start again".
- Updated dependencies [45c409b]
  - @osn/auth-ui@4.6.0
  - @osn/client@3.4.1

## 0.21.8

### Patch Changes

- Updated dependencies [d60b6ce]
  - @shared/toast@0.3.15
  - @osn/auth-ui@4.5.6

## 0.21.7

### Patch Changes

- Updated dependencies [6dd5ff4]
  - @shared/ui@0.15.2
  - @osn/auth-ui@4.5.5

## 0.21.6

### Patch Changes

- 738fbaf: The browser test of a shell whose dialogs fail to load passes when Vitest runs it again in the same page (`--repeats`). Each run fails the dialogs' requests afresh and lifts the route after itself. A page keeps the dialogs' module once a load succeeds, so a repeat checks that the rail draws its Sign in at once, with the request still failing; the alert and the note's held-back Sign in are checked on the first run only, which the test reads from Vitest's repeat index. Test files only; nothing ships.

## 0.21.5

### Patch Changes

- Updated dependencies [8397b84]
  - @shared/toast@0.3.14
  - @osn/auth-ui@4.5.4

## 0.21.4

### Patch Changes

- Updated dependencies [2035748]
- Updated dependencies [2035748]
  - @shared/design-tokens@0.7.0
  - @shared/ui@0.15.1
  - @osn/auth-ui@4.5.3

## 0.21.3

### Patch Changes

- 630cf31: A production host can be held off its site's Worker in code. `PRODUCTION_HOST_HOLDS` in `shared/infra/src/production-sites.ts` lists each held host with its site and a one-line reason; the stacks declare a held site's Worker with no custom domain, and the plan guard refuses any plan in which a site Worker would serve a held host, whether it gains the host or holds it already. The guard now reads the host each product's declaration gives its site Workers (`PRODUCTION_SITE_DOMAINS`, passed as `declared` to `runPlanGuardCli`, which no longer takes `sites` or `modes`), refuses every host a Worker would give up, and lists the stack's held hosts in its run summary. With `--scheduled`, which the production release passes when its schedule started it, the guard refuses every host a Worker would gain (`addedHostRefusals`), so only a release dispatched by hand adds a host.

  A site is `off` or `worker`: the `staged` mode goes with `PRODUCTION_STAGING_HOSTS`, `PAGES_PROJECTS`, `SiteModeError` and the spare-host allowance in `domainRefusals`. `cireProductionSites` and `musubiProductionSites` take `holds`, and `siteDomain` takes them as a third argument. `@musubi/social` drops its redirect off `osn-social.pages.dev`, which no host serving its bundle can reach, so its built CSP hashes one inline script.

## 0.21.2

### Patch Changes

- e275448: Musubi's dialog and card titles draw at 14px and weight 500, its title step, and its overlays fade with no scale. The contract block in `App.css` maps `--ui-text-md` to `--text-title`, `--ui-weight-title` to 500, and `--ui-scale-enter` and `--ui-scale-exit` to 1, so `DialogTitle`, `CardTitle` and every Kobalte overlay (dialog as card and as sheet, popover, menus) follow with no class at a call site. `OtpInput`'s digits read `--ui-text-md` too: 14px from 768px, as `Input` is, and still 16px below through the mobile input rule. The account menu's separator is the shared hairline fill, and the account menu, the rail's account trigger and Settings' profile card hold an ellipsis character while the handle loads, never three dots, a bare `@` or `@undefined`; `@osn/auth-ui`'s `ProfileSwitcher` trigger holds the same character. `DESIGN.md` records the titles and their leading, the separator and the fade under §Typography, §Borders, §Chips, §Motion and §Token contract, and gives a reason for never drawing `Badge` that holds for each of its variants; `@osn/auth-ui`'s `DESIGN.md` says its dialogs and its sign-up form's popover fade in Musubi and what size its code boxes take there.
- Updated dependencies [e275448]
- Updated dependencies [9a86d64]
- Updated dependencies [e275448]
  - @osn/auth-ui@4.5.2
  - @shared/ui@0.15.0

## 0.21.1

### Patch Changes

- Updated dependencies [5bc7db4]
- Updated dependencies [5684587]
  - @shared/design-tokens@0.6.1
  - @shared/ui@0.14.0
  - @osn/auth-ui@4.5.1

## 0.21.0

### Minor Changes

- f052448: Step-up and email change confirm by an emailed link in place of the six-digit code. `POST /step-up/email/begin` (Bearer, `{ purpose }`) mails a link to the account's own address for that one purpose and answers a request id, a claim secret and a number; whoever opens the link types the number, and the tab that began, signed in as the same account, polls `POST /step-up/email/:requestId/status` and gets a step-up token for that purpose, once (`amr: ["otp"]`, the emailed factor, so never accepted at `passkey_delete`). `POST /account/email/begin` mails a link to the new address and answers the same shape whether or not another account holds it; its status answers `confirmed` once the link is picked, and `POST /account/email/:requestId/complete` with a step-up token for `email_change` moves the account and revokes its other sessions. `/step-up/otp/*` and `/account/email/complete` are gone, with the code store, templates and dev log line.

  `@osn/api` counts wrong typed step-up numbers on a per-account lockout (five in 15 minutes: no step-up link mailed, a right number refused), counts wrong email-change picks on the per-address link lockout sign-up uses, caps step-up links at 10 a day per account and Resends of both at 3 a day per mailbox (`+tag` and Gmail dots folded). `@osn/client` replaces `otpBegin`/`otpComplete` with `emailBegin`, `emailStatus` and `emailResend`, and gives the account client `changeEmailStatus`, `changeEmailResend` and a request-based `changeEmailComplete`; `emailLinkPurpose` knows step-up and email-change links. `@osn/auth-ui`'s `StepUpDialog` offers "Use email instead" under the passkey and waits on the link with `CheckEmailView` (no purpose, no email factor); `ChangeEmailForm` waits on the new address's link, then steps up and completes. `@musubi/social` asks for the number typed on a step-up link's page. `@shared/email` replaces `otp-step-up` and `otp-email-change` with `link-step-up` and `link-email-change`. `@shared/observability` adds the two flows, their routes and the `resend` steps. `@osn/db` updates a schema comment.

### Patch Changes

- Updated dependencies [f052448]
  - @osn/client@3.4.0
  - @osn/auth-ui@4.5.0

## 0.20.1

### Patch Changes

- 0821963: Every Musubi page carries an `Origin-Trial` header that enrols `https://musubi.social` in Chrome's Email Verification Protocol trial, so Chrome can fill the sign-up form's email verification field there. The token expires on 2 March 2027, and the trial may end sooner, with the rollout of the Chrome release after 160. A test fails once the token names another origin or feature or has expired.
- Updated dependencies [0821963]
  - @osn/client@3.3.0
  - @osn/auth-ui@4.4.0

## 0.20.0

### Minor Changes

- cbd32bd: Email account recovery uses an emailed link in place of the six-digit code. `POST /login/recovery/email/begin` answers every address alike with a request id, a claim secret and a pairing number (202), and mails `<frontend origin>/verify/<request id>#<link secret>` to an account's address. Whoever opens the link types the number the waiting screen shows (a blind guess is right 1 time in 100; a wrong number ends the request) or turns it down; confirming signs nobody in. The tab that began polls `POST /login/recovery/email/:requestId/status` with its claim secret and gets the restricted recovery session (passkey enrolment only), once; `POST /login/recovery/email/:requestId/resend` sends another link for the same request. `/login/recovery/email/complete` is gone.

  `@osn/api` gives each emailed-link flow a pairing mode (sign-up picks among five candidates; recovery types the number), refuses a malformed pick like any other refusal, counts wrong typed numbers on the account's recovery lockout (five in 15 minutes) and wrong link secrets only on their request, records a `recovery_link_declined` security event, and caps recovery links at 3 a day per account and client address, 3 Resends a day per account and 20 links a day per account in all; the pending recovery-code store and its cap go. `@osn/client` replaces `emailRecoveryComplete` with `emailRecoveryStatus` and `emailRecoveryResend`, all sent through `reach` so `describeAuthError` reads what they throw, `emailRecoveryBegin` answers the request, and `emailLinkPurpose` knows recovery links. `@osn/auth-ui`'s `RecoveryLoginForm` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (never the number), and `@osn/auth-ui/pending-recovery` exports `hasPendingRecovery`, with no component in it, so a page can ask without loading `SignIn`; `SignIn` opens on its recovery view when one is pending; `createLinkPoll` is the shared poll loop; `SignIn` and `RecoveryLoginForm` ask phones not to capitalise a typed identifier (`autocapitalize="none"`); the security banner names a turned-down recovery request. `@musubi/social` reopens sign-in for a pending recovery and asks for the number typed on a recovery link's page. `@shared/email` replaces `otp-recovery` with `link-recovery`. `@shared/observability` adds the recovery flow, its routes, the `email_resend` step and the `recovery_link_declined` event kind.

- 9d193fe: Sign-up proves the address with an emailed link in place of the six-digit code. `POST /register/begin` answers a request id, a claim secret and a pairing number, and mails `<frontend origin>/verify/<request id>#<link secret>`; the link's page reads the candidates (`POST /email-link/:requestId/candidates`) and confirms (`POST /email-link/:requestId/confirm`) with the number picked, since the confirm step requires the number shown on the waiting screen; "I didn't ask for this" ends the request and answers `declined`, again when repeated. Confirming never signs anyone in: the tab that began polls `POST /register/:requestId/status` with its claim secret, which answers the number while it waits, and gets the account and session once; `POST /register/:requestId/resend` sends another link for the same request. `/register/complete` is gone.

  `@osn/api` adds the shared email-link challenge for every flow that emails a link, the `email_link` ceremony store, the `registration_link_lockout` counter, keyed on the address as typed (lowercased), and the `registrationSendCap` limiter, keyed on the address's mailbox key (`mailboxKey`: `+tag` cut, Gmail dots dropped), which feeds no stored or mailed address. `POST /register/begin` holds `previous` to the request-id and secret patterns the status and resend routes use. A begin for an address another live sign-up holds sends nothing; its Resend parks the sign-up and sends the link once that sign-up has ended, unless an account has the address or the handle by then: every sign-up link's send checks both first. `@osn/client` replaces `completeRegistration` with `registrationStatus` and `resendRegistrationLink`, and adds `createEmailLinkClient` and `emailLinkPurpose`. `@osn/auth-ui`'s `Register` waits on the link with `CheckEmailView`, survives a reload in the tab's `sessionStorage` (the number is never stored; the first poll after a reload brings it back), and `@osn/auth-ui/pending-sign-up` exports `hasPendingSignUp`, with no component in it, so a page can ask without loading `Register`. `@musubi/social` serves the link's page at `/verify/:requestId` with `ConfirmLinkPage`. `@shared/email` replaces `otp-registration` with `link-registration`. `@shared/observability` adds the email-link metric attributes and redacts the link and claim secrets and the pairing values. `@osn/client`'s `EmailLinkError` is an `OsnApiError`, and the link calls and the status poll send through `reach`, so `describeAuthError` reads what they throw. `registerProfile` stores the address lower-cased. `@musubi/social`'s Try again on a failed `/authorize` or `/verify/:requestId` card is busy while it reads again.

### Patch Changes

- ff81047: A browser test renders `@osn/auth-ui`'s `CheckEmailView` in musubi's auth sheet under musubi's stylesheet and holds its layout: a long address leaves a 320px phone with nothing to scroll sideways, "Resend in 30s" stays one run of text on one line, both buttons are 40px tall below `md` and 32px from it, and a six-digit number fits the 320px column at 24px in tabular figures, read as "Your number: 123456". `DESIGN.md` gives `text-display` the role of a number the person carries to another screen.
- f4c9fea: A browser test renders `@osn/auth-ui`'s `ConfirmLinkPage` on a bare route under musubi's stylesheet and holds its layout: five six-digit numbers and a long address leave a 320px phone with nothing to scroll sideways and a 272px card; the numbers stand one under another at least 44px tall in 24px tabular figures; "I didn't ask for this", Try again and Continue are 44px tall below `md`; the error notice sits directly above Try again; typed, the field, Confirm and the decline fit the card at 44px or more, the field at 16px with an edge of at least 3:1 and a plain label 6px above it. `DESIGN.md` gives the `h1` of a one-card bare route the title step, the offered numbers the display step, and records the confirm page's button heights.
- Updated dependencies [ff81047]
- Updated dependencies [f4c9fea]
- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @osn/auth-ui@4.3.0
  - @osn/client@3.2.0

## 0.19.8

### Patch Changes

- Updated dependencies [bc18a2b]
  - @osn/client@3.1.1
  - @osn/auth-ui@4.2.1

## 0.19.7

### Patch Changes

- 452ec7b: Every six-digit code is typed into `OtpInput`'s boxes, tied to its error line, and every loading placeholder is `Skeleton`.

  - `@osn/auth-ui`: `StepUpDialog`'s two code steps and `ChangeEmailForm`'s code are a row of `OtpInput` boxes under a span label, in place of a single `Input`; each code step puts focus in box 1 as it opens. Every row of code boxes (`Register`, `RecoveryLoginForm`'s two, `TotpView`, `StepUpDialog`'s two, `ChangeEmailForm`) names its group by its label (`aria-labelledby`; `Register`'s keeps "Verification code") and its error line by `aria-describedby`, on every box. The boxes are marked invalid, with the danger edge, only for a `400` or `422` refusal other than the verification check, so a wait or an outage ties the line without calling the code wrong. After such a refusal sent with Enter, `Register` puts focus back in box 1 when focus is on the page or still in the row, as WebKit can leave it on the disabled box. `PasskeysView`, `SessionsView`, `TotpView` and `RecoveryCodesView` show `Skeleton` while they load, in a region marked `aria-busy`, in place of "Loading…" and a hand-drawn pulse; each reads its resource's `state` before its value, so it never joins a host's `Suspense` boundary or throws a failed read, and `StepUpDialog` reads `GET /totp/status` the same way, so opening a step-up never swaps its host for the host's fallback. `PasskeysView` and `SessionsView` disable their actions while a list they have shown is read again, so a passkey just deleted or a session just revoked cannot be acted on. A passkey's or a session's name wraps inside a word, so a long one keeps the row's actions inside the card on a phone. `TotpView`'s enrolment step drops its border and padding below `md`, and `StepUpDialog` its side padding, so a code row takes the panel's whole column on a phone; a panel's header action wraps under its heading when the two do not fit.
  - `@musubi/social`: Connections, Discover, Organisations, an organisation's head and members, Connected apps, and the fallbacks of Settings' Security and Connected apps tabs and `/authorize`'s sign-in frame draw `Skeleton` in place of "Loading…" lines and `bg-muted/50 animate-pulse` blocks, each in a region marked `aria-busy`, at the height of what replaces it at each width: a row whose buttons grow to the touch height below `md` takes one block per width (`ResponsiveSkeleton`), and each placeholder list takes its list's gap. `/authorize`'s placeholder takes the shape of the half that leads, at the panel's width: sign-up's heading, Cancel and four fields for `reason=create`, sign-in's heading, field, buttons and "Create one" line otherwise, with the heading and the birth date's hint drawn as words so they wrap as the panel's do. Connected apps' lead paragraph moves to the page, so it shows while the section loads, and its empty list is an `EmptyNote`. Connected apps says a failed list in its own line instead of throwing to the page's error boundary, and keeps its rows on screen while it reads them again after a revoke. The Settings Security tab shows each panel's own placeholder rather than its fallback for the whole tab. `DESIGN.md` gains the loading rule, that what replaces a placeholder, an error line and a step that replaces another arrive with no fade, and the code boxes' widths at 320px, and lists no `Badge`, which Musubi does not draw; the token-contract browser test drops its `Badge` case. A new browser test opens the step-up's code step in Settings' Security tab at 320 and 1440px and checks the code row's width and that no button runs past the card, nor with a 64-character passkey name at 320px. Two more hold every loading placeholder's height against what lands at 320 and 1440px (`/authorize`'s at 390 too), with its region the only busy one until then.
  - `@tools/lab`: `SkeletonGrounds` drops the half-strength placeholder Musubi drew by hand.

- 3424e05: `OtpInput` fits a phone, names its boxes from a label, and puts focus where it says.

  - The boxes share the column's width, up to 48px each and 48px tall; from a 328px column up the row is the same six 48px squares, 8px apart. Narrower, the gaps close to 4px before the boxes shrink, so the boxes are 40px wide in a 260px column, and the row still fits a 212px one.
  - An empty box's edge is the ink at 55%, which reads at 3:1 on a light and a dark ground, and the boxes take the text fields' `field` corner.
  - New optional `aria-labelledby` (the visible label's id): the group takes the label's name and box N is named "<label> Digit N". Without it the names stay "Verification code" and "Digit N".
  - New optional `aria-describedby`, set on every box; every box is `aria-invalid` while `status` is `error`.
  - `autofocus` and the refocus after an error focus box 1 one task later, once it is enabled, so they land when the caller re-enables the boxes in the same run and inside a Kobalte dialog.
  - Focus draws the text field's 2px `--ui-focus` ring 2px off the ground, with an outline a contrast theme paints on the focused box only; colours fade on the contract's fast step.
  - The value has no gaps: focus past the first empty box moves to it, typing over a digit replaces it, Backspace, Delete and a cut remove one, and an autofill of the whole code is taken whole (no box has `maxlength`).

  The lab's `shared/ui/forms` group draws it as `Otp`, `OtpStates` and `OtpNarrow`. Musubi's `DESIGN.md` records the boxes' edge and corner, and that a screen gives the code row at least 260px on a phone.

- Updated dependencies [452ec7b]
- Updated dependencies [2c2906f]
- Updated dependencies [3424e05]
- Updated dependencies [ae53236]
  - @osn/auth-ui@4.2.0
  - @shared/design-tokens@0.6.0
  - @shared/ui@0.13.0

## 0.19.6

### Patch Changes

- ab6810e: The musubi stack's tests follow musubi social serving from its Worker: the production declaration puts the apex `musubi.social` on the `osn-social` Worker, and the guard tests read that Worker at the apex. The app's `_headers` comment says the static-asset layer, not Pages, would guess the Apple app-site association file's type.

## 0.19.5

### Patch Changes

- 690b197: `src/App.tsx` exports `shells`: for each shell, its component, its frame and the `load` it waits for before it draws. `Reserved` awaits a shell's `load` and nothing else, and the browser tests' `railChunks()` and `topBarChunks()` await the same `load`, so a load added to a shell reaches the tests' waits with no second edit. The app loads the same chunks in the same way as before.

## 0.19.4

### Patch Changes

- Updated dependencies [6f1cacc]
  - @osn/auth-ui@4.1.2

## 0.19.3

### Patch Changes

- 7599821: The browser tests that wait for a shell to arrive now await the shell's chunks first, through `tests/test-support/shell-chunks.ts`, and give `waitFor` only the render after them. A slow dev-server transform on a busy CI runner costs time, not a failed run, and each case passes when run on its own. The signed-in file's 10-second shell budget goes with it.

## 0.19.2

### Patch Changes

- d526209: The auth views and Musubi's forms use the shared parts. A button that starts a wait shows it with `Button`'s `busy` ("Verifying…", "Creating…", "Saving…", "Sending…"): it keeps focus, draws the orb and refuses a second press, and only the button that started the wait is busy, so a resend in `Register` leaves "Verify email" alone. While a call runs, the view's other actions wait with it: Cancel, Back, "← Use a different email" and "Lost your passkey?" are disabled until it settles. The change-email form's and the step-up's buttons show their wait the same way ("Sending…", "Checking…", "Waiting for your passkey…"). A Turnstile-gated submit stays busy, not disabled, after its spent token is dropped. Discover's Connect and `/search`'s Connect and Accept name their wait, and a second press for the same person sends nothing; below `md` those and Revoke are 40px tall. Each form field is a `Field` with a plain label, 6px above its control; the views keep their own `Notice` error lines and tie them to the field. The step-up and change-email fields are the shared `Input`, the recovery codes' "I've saved these codes" is the shared `Checkbox`, and `ProfileSwitcher`'s delete sits beside its row's button instead of inside it, 40px below `md`, with the row's hover wash on the row's button alone. The labels over the code boxes and the setup key take `Label`'s classes from `labelVariants()`. "Lost your passkey?" and "Resend code" are `Button` links centred under their action; `/authorize`'s "Create one", Discover's "Search for someone" and the legal pages' contact address are inline links, underlined at rest. Working labels end in "…".
- Updated dependencies [d526209]
- Updated dependencies [3abdb2b]
- Updated dependencies [bceeafe]
- Updated dependencies [4ce452e]
  - @osn/auth-ui@4.1.1
  - @shared/ui@0.12.0

## 0.19.1

### Patch Changes

- 65d9924: Musubi's screens draw from the shared parts they were copying. A signed-out page now offers a Sign in under its note, outside the note's live region, which opens the sign-in dialog; until the dialogs have loaded it stays hidden and keeps its place, so it never offers a dialog that cannot open. The organisation create and edit dialogs pad their fields 16px from the edge and put their buttons in `DialogFooter`. The organisations list's rows are `Card`s: they keep the card's fill in the dark theme, and their chevron turns to full ink on hover and press. A member's role is an outlined `Chip` reading "Admin" or "Member" rather than the API's raw value, and `/authorize`'s "Third-party app" mark is the same chip, its word kept at 500. Names in search results, Settings' profile card and `/authorize`'s account, picker and consent screens, and the "Signed in as", "People" and "Organisations" headings, take the title step at 500; the handle under Settings' profile name takes `text-meta`. "Member" on a search result is the same outlined `Chip` as the roster's. The organisations list truncates a long name or handle, and its loading placeholder is the 74px height of a loaded row. `/authorize`'s two consent marks take `text-meta`, which exists, in place of `text-caption`, which did not, and its dead-end and error boxes and its consent screen's scope rows are `Card`s. The rail's search field takes its height from `Input`. The draft line on `/privacy` and `/terms` is a warn `Notice`: its words and its mark in warn ink on the notice's wash, 5.25:1 in light and 8.20:1 in dark. `DESIGN.md` records each of these, with the new §Chips, the form-dialog shape, the field heights, and warn ink allowed inside a `Notice` and nowhere else.

## 0.19.0

### Minor Changes

- e71aee5: Errors read as plain sentences, in the place they are about.

  - `@osn/auth-ui`: every view shows a sentence from `describeAuthError` or `describePasskeyError`, never an error's own text, in an inline danger `Notice` with `role="alert"` — under the field it is about (tied by `aria-describedby`, `aria-invalid` only when the input was refused) or above the action it follows. No error toasts. `SignIn`'s passkey error carries "Lost your passkey?"; `Register`'s age hint reads "You must be 13 or older to create an account."; `TurnstileWidget` says "Reload and try again". A failed passkey, authenticator or session list says it didn't load, with Try again, instead of throwing. Every call that spends a Turnstile token asks for a fresh one when it is refused. `Register` drops a spent token with its widget instead of running a challenge nobody uses, and its code step mounts a widget of its own for "Resend code" once the countdown ends. `ChangeEmailForm` and `StepUpDialog` group each field under a `Label`, and their raw inputs turn red when refused. `InlineAction` draws Button's focus ring. `SecurityEventsBanner`'s error line sits above its box, on the page.
  - `@osn/client`: `useAuth()` gains `profilesError` and `refetchProfiles`. A profile list that fails keeps the last list instead of throwing on read; when no session exists any longer, however it went, the list and its error go, and one that settles after that is dropped. Adopting a first session lists the profiles once, not twice; adopting one over another drops the old account's list first. The provider treats a session that failed to load as none, so reading it throws nowhere inside the provider.
  - `@musubi/social`: the shell says "You've been signed out." with Sign in when the session ends, and "Your profiles didn't load." with Try again when the list fails. A page that throws while rendering shows "This page didn't load." with Try again inside the shell instead of blanking the app. `/authorize` reads its failures from the copy map. Every failed-load and error line, on `/authorize`, Connected apps and an organisation's page included, is a danger `Notice`, apart from the shell frame's own load-failure line. Connected apps' revoke and an organisation's save, delete and member removal name what failed, then the copy map's sentence. The signed-out notice's Sign in opens the shell's sign-in dialog once its chunk has loaded.
  - `@shared/design-tokens`: `checkContractConformance` takes an optional `pairs` list to measure in place of the contract's own.

### Patch Changes

- Updated dependencies [e71aee5]
  - @osn/auth-ui@4.1.0
  - @osn/client@3.1.0
  - @shared/design-tokens@0.5.0
  - @shared/ui@0.11.1

## 0.18.40

### Patch Changes

- Updated dependencies [f2c7a76]
  - @shared/ui@0.11.1
  - @shared/toast@0.3.13
  - @osn/auth-ui@4.0.2

## 0.18.39

### Patch Changes

- d3fe597: Overlays leave faster and smaller than they arrive, and each motion token says what it is for. `tokens.css` adds `--ui-dur-exit` (80ms), `--ui-scale-enter` (0.96), `--ui-scale-exit` (0.98), `--ui-distance-enter` (24px) and `--ui-distance-exit` (8px), each with a one-line job comment, and `CONTRACT_SCALAR_TOKENS.motion` lists them. `animate-out` runs `--ui-dur-exit`; `zoom-in` and `zoom-out` replace `zoom-in-95` and `zoom-out-95` and read the scale tokens. Under `prefers-reduced-motion: reduce`, `animate-in` and `animate-out` run nothing: the old reduced-motion rule matched no overlay, so `Dialog`, `Popover` and the default `DropdownMenu` still moved.

  In `@shared/ui`, `Dialog`, `Popover` and both `DropdownMenu` looks take their scale from the tokens; `Popover`, `Tooltip` and the default menu grow from their trigger. `Tooltip` opens after 400ms, goes at once with no exit (the pointer can still cross onto it), and a neighbour opened within 300ms of another closing carries `data-instant` and does not animate. `Modal` exits in 150ms by default (was 200ms), sinking 8px to 0.98 rather than 24px, and its backdrop fades out with it. Musubi's `DESIGN.md` names the shared overlay motion; the lab's motion story reads the new duration.

- Updated dependencies [d3fe597]
  - @shared/design-tokens@0.4.0
  - @shared/ui@0.11.0
  - @osn/auth-ui@4.0.1

## 0.18.38

### Patch Changes

- 0f3f24d: The app shell holds still and keeps its dialogs across the 768px switch. While the rail's or the top bar's chunk loads, a frame of the same box holds its place, so the page does not jump 240px sideways (or 49px down on a phone) on a cold load; if the shell's chunk or the dialogs' chunk fails to load, the frame stays and says to reload, and a later load that succeeds draws the shell with working dialogs. The sign-in, create-account and profile-switcher dialogs are mounted once, above the shell switch, so one open while the window crosses 768px stays open with what was typed. Every app dialog gives focus back to the control that opened it, and each has a name for assistive technology; the profile switcher marks the active profile with `aria-current`. On a phone a dialog's sheet is as wide as the screen; `ResponsiveDialogContent` takes a `width` prop for its desktop cap and takes no `class`. A pointer click on a rail search result opens or connects it, and the results panel is drawn as the rail's menus are (8px corners, the raised surface). The phone top bar's controls are 40px tall. Discover's two columns and the organisation list's description start at 768px, the app's one breakpoint, and a test fails on any other breakpoint in `src/`'s `.ts`, `.tsx` and `.css` files. Each page names the browser tab after its heading ("Discover · Musubi").

## 0.18.37

### Patch Changes

- c06ee7a: A page's session now outlives its access token. `createOsnAuthRuntime({ issuerUrl })` builds the page's one auth service, and its `authFetch` sends the active profile's token and renews it: before the token expires, and once on a 401. Only a refusal ends the session: the stored account is cleared, `AuthProvider` goes to signed out, and the call rejects with `AuthExpiredError`. A grant whose body names a lost rotation race or a storage error is retried once. A renewal that cannot reach the issuer, or is rate limited, keeps the session: the request goes out with the token in hand while it is valid, otherwise the call rejects with `TokenRefreshError`, and renewal then pauses (the issuer's `Retry-After`, or 2 s doubling to 30 s) so no call in the pause sends a grant. Access tokens, the ID token and scopes stay in the page's memory: the stored account holds only whether a session is held, the active profile and a random id for the sign-in, so no script that reads storage finds a token. A reload rebuilds the session from the cookie, naming the profile the page was on; an account stored with tokens by an older client is rewritten without them on its first read, and no token is ever read from storage; a reload whose grant is refused forgets the stored account. Each tab renews for itself. The stored account carries a random id per sign-in on the device, and a tab ends its session, with no request, as soon as another tab signs out or a new sign-in replaces the stored account (`checkStoredAccount`, which the runtime runs on every `storage` event for the key, and before every `authFetch`). `authFetch` rejects a request that fails or is aborted with what `fetch` gave, and refuses a URL off the issuer's origin with a `TypeError` before anything is sent. The clients pass an abort and the session rejections (`AuthExpiredError`, `TokenRefreshError`, `ActiveProfileResetError`, `StorageError`) through unchanged, and turn a failed request into their own `OsnApiError` at status `0`.

  `POST /token` takes an optional `profile_id`, and renewal names the active profile in it: the issuer mints for that profile when the session's account owns it, and for the default profile otherwise, so renewal is one request and spends no profile switch. A grant that comes back for the default profile means the account does not own the active one: the default profile becomes active and the call rejects with `ActiveProfileResetError`. A restricted recovery session ignores the field.

  Breaking: `AuthProvider` takes `auth` (the runtime) in place of `config` and `storage`. `decodeAccountSession` is gone; `decodeStoredAccount` reads the stored account, typed `StoredAccount`; `OsnAuthService` gains `checkStoredAccount`, and `ACCOUNT_SESSION_KEY` names the storage key. Every authenticated client (`createGraphClient`, `createOrgClient`, `createRecommendationClient`, `createSessionsClient`, `createSecurityEventsClient`, `createConnectionsClient`, `createPasskeysClient`, `createTotpClient`, `createStepUpClient`, `createRecoveryClient`, `createAccountClient`) takes `{ issuerUrl, authFetch }`, and no method takes an access token. `GraphProvider` and `OrgProvider` are removed. The `@osn/auth-ui` views (`SessionsView`, `PasskeysView`, `TotpView`, `RecoveryCodesView`, `SecurityEventsBanner`, `ChangeEmailForm`, `StepUpDialog`) drop the `accessToken` prop.

  Musubi builds one runtime, `osnAuth`, hands it to both of its providers and builds every authenticated client with its `authFetch`. Settings, connections, organisations, discovery and search keep working past five minutes, and a refused renewal shows the signed-out page. Musubi's built `_headers` now carries a `script-src` (the app, its two inline scripts by hash, and Turnstile when the build has a sitekey) and a `connect-src` (the app and the issuer it was built for): scripts run only from those sources, and `fetch`, XHR, WebSocket and `sendBeacon` reach only the app and the issuer. Images, frames, styles and navigation stay unrestricted, so the policy does not stop a script sending data off the page.

- Updated dependencies [c06ee7a]
  - @osn/client@3.0.0
  - @osn/auth-ui@4.0.0

## 0.18.36

### Patch Changes

- Updated dependencies [c687234]
  - @osn/client@2.20.1
  - @osn/auth-ui@3.1.1

## 0.18.35

### Patch Changes

- 11685a5: Musubi's stylesheet takes on the base rules its screens were missing. Readable small text (handles, statuses, hints, "Loading…" lines) moves from `text-subtle` to `text-muted-foreground`, and `--subtle` darkens to `#8d8d8d` in light so the icons and ornaments that keep it clear 3:1 on every ground; the contrast contract now holds `--ui-ink-tertiary` without a waiver. Text fields take an 8px corner (`--ui-radius-field`) while buttons stay pills. A bare `border` draws the hairline instead of ink; a bare-bordered field keeps its ink edge. Every element reached from the keyboard gets the house focus outline, the account-menu triggers included, drawn inside the box where a row would clip it (the bottom bar, section tabs, the profile switcher). `transition-ui-colors` replaces `transition-colors`, so the outline lands at once. The theme menu is now `@shared/ui`'s `DropdownMenu` with radio rows, so it matches the account menu and a screen reader hears which theme is on. The current bottom-bar tab draws a bar along its top edge as well as full ink. The legal pages sit on Musubi's type scale: the body through `.prose-legal`, the title, date and draft notice through the scale's own steps. Discover's suggestions are `Card`s; the organisation page's loading blocks and the search fields' "@" sit on the scale. `@osn/auth-ui`'s `DESIGN.md` records how those base rules reach its views in Musubi. The lab drops its copy of `transition-ui-colors`, which it now takes from Musubi's stylesheet, and its radius stories say Musubi's fields are 8px.
- Updated dependencies [11685a5]
- Updated dependencies [ff7a76f]
  - @osn/auth-ui@3.1.0
  - @osn/client@2.20.0

## 0.18.34

### Patch Changes

- 3a4615b: Docs now describe the code as it stands. `musubi/social/DESIGN.md` says ghost and link buttons are pills, default button labels are 14px, and success and warn are allowed within named uses with their contrast measured; it adds focus, motion, the token contract and how Musubi hosts `@osn/auth-ui`, and lists where the code does not meet a rule yet. A new `osn/auth-ui/DESIGN.md` states the `ui-*` contract the package is held to and how its views stand against it, focus included. The `@pulse/web` README names its one backend, the two ways the app reaches it, the third parties the browser calls, and its OIDC sign-in. No source changes; Musubi's token-contract browser test now holds the default Button label at 14px.
- Updated dependencies [3a4615b]
  - @osn/auth-ui@3.0.35

## 0.18.33

### Patch Changes

- 6c81633: A browser test checks that the app's stylesheet keeps `Button`'s keyboard-focus outline in a contrast theme (forced colours). `@musubi/social`'s `typecheck` also checks its tests. No runtime change.
- Updated dependencies [6c81633]
  - @shared/ui@0.10.3
  - @osn/auth-ui@3.0.34

## 0.18.32

### Patch Changes

- 3f628a0: The organisations client matches osn-api's organisation routes. `OrgSummary` drops `id` and `ownerId`, and `OrgMember` is the flat roster row `{ handle, displayName, role, joinedAt }`. `getOrg` returns `{ organisation }`, and `createOrg` and `updateOrg` return `{ ok, organisation }`, as their routes send them. Every method takes an organisation handle and, for a member, a profile handle; `addMember` posts to `/organisations/:handle/members/:profileHandle` with `{ role }`. `OrgClientError` carries the response's HTTP `status`. A contract test holds the client to `shared/openapi/osn.json`.

  Musubi's organisation page opens again at `/organisations/:handle`: it reads the organisation from `getOrg`'s body, lists members by handle with initials (the roster carries no avatar), removes a member by handle, and says "Organisation not found." for a missing organisation and "Only members can see who belongs to this organisation." when the roster is refused. Any other failed load says so in a red line that asks the reader to reload. Saving the organisation and removing a member update the page from the response without reloading it, and each Remove button is named for its member. Every empty state in the app is one component, `EmptyNote`, which screen readers announce.

- Updated dependencies [3f628a0]
  - @osn/client@2.19.0
  - @osn/auth-ui@3.0.33

## 0.18.31

### Patch Changes

- a85cca2: Stop exporting symbols used only inside their own file, drop re-exports nothing imports, and delete declarations nothing reads. No behaviour changes.

## 0.18.30

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.
- Updated dependencies [6dbdb99]
  - @osn/auth-ui@3.0.32
  - @shared/toast@0.3.12
  - @shared/ui@0.10.2

## 0.18.29

### Patch Changes

- Updated dependencies [5be7d49]
  - @shared/ui@0.10.1
  - @osn/auth-ui@3.0.31

## 0.18.28

### Patch Changes

- Updated dependencies [770d7c8]
- Updated dependencies [3507ec6]
  - @shared/ui@0.10.0
  - @osn/auth-ui@3.0.30

## 0.18.27

### Patch Changes

- Updated dependencies [d158559]
  - @shared/ui@0.9.0
  - @osn/auth-ui@3.0.29

## 0.18.26

### Patch Changes

- Updated dependencies [7dc0fd8]
- Updated dependencies [db781eb]
- Updated dependencies [f6a7516]
  - @shared/ui@0.8.0
  - @osn/auth-ui@3.0.28

## 0.18.25

### Patch Changes

- Updated dependencies [94a7824]
  - @shared/design-tokens@0.3.9
  - @shared/ui@0.7.5
  - @osn/auth-ui@3.0.27

## 0.18.24

### Patch Changes

- cca20c1: Move `playwright` from 1.62.1 to 1.64.1. The browser-test tier now runs on
  Chromium 156.0.8078.4 (revision 1248), the same build the E2E suite drives.
- Updated dependencies [cca20c1]
  - @shared/ui@0.7.4
  - @osn/auth-ui@3.0.26

## 0.18.23

### Patch Changes

- a9123b5: Move `@solidjs/router` from 1.0.0 to 1.0.1, now past the install's minimum
  release age.

## 0.18.22

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.
- Updated dependencies [a471666]
  - @osn/auth-ui@3.0.25
  - @osn/client@2.18.12
  - @shared/toast@0.3.11
  - @shared/ui@0.7.3

## 0.18.21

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
  - @osn/auth-ui@3.0.24
  - @osn/client@2.18.11
  - @shared/design-tokens@0.3.8
  - @shared/legal@0.0.9
  - @shared/toast@0.3.10
  - @shared/ui@0.7.2

## 0.18.20

### Patch Changes

- Updated dependencies [66a7c30]
  - @osn/client@2.18.10
  - @osn/auth-ui@3.0.23

## 0.18.19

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

## 0.18.18

### Patch Changes

- Updated dependencies [1b2c026]
  - @shared/ui@0.7.1
  - @osn/auth-ui@3.0.22

## 0.18.17

### Patch Changes

- Updated dependencies [f8b31e1]
  - @shared/ui@0.7.0
  - @osn/auth-ui@3.0.21

## 0.18.16

### Patch Changes

- 9e9801c: Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The Astro landing sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which checks every `.astro` page and component; `astro` moves to 7.4.2.

## 0.18.15

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @osn/auth-ui@3.0.20
  - @osn/client@2.18.9
  - @shared/design-tokens@0.3.7
  - @shared/legal@0.0.8
  - @shared/toast@0.3.9
  - @shared/ui@0.6.2

## 0.18.14

### Patch Changes

- 18b1291: Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.
- Updated dependencies [18b1291]
  - @osn/auth-ui@3.0.19
  - @shared/toast@0.3.8
  - @shared/ui@0.6.1

## 0.18.13

### Patch Changes

- Updated dependencies [569c73b]
  - @osn/client@2.18.8
  - @osn/auth-ui@3.0.18

## 0.18.12

### Patch Changes

- Updated dependencies [5c0c03e]
  - @shared/ui@0.6.0
  - @osn/auth-ui@3.0.17

## 0.18.11

### Patch Changes

- 9a8ef42: Musubi stops calling itself "OSN" where its users can see it. The tab title, the wordmark, the Settings and Connections subtitles, the Connected apps panel and the consent screen now say Musubi, and a first-party app's badge on the consent screen reads "Verified by Musubi". The Terms of Service and Privacy Notice govern "your Musubi account", and both pages are dated 2026-10-17.

  `@shared/email`: the twelve account emails osn-api sends (sign-up, step-up, recovery and email-change codes, and the security notices) take the identity instance's name as `instanceName` in their data and escape it in HTML, so the package names no product of its own. Every send of those templates must now pass it.

  `@osn/api`: `AuthConfig` gains `instanceName`, set to "Musubi" in `build-deps.ts` until it becomes a setting, and osn-api passes it to every account email. The account-export download is named after it (`musubi-account-export.ndjson`). The `age_restricted` response's message no longer names a product. The passkey prompt and authenticator-app label say Musubi: `OSN_RP_NAME` is "Musubi" in production and local, "Musubi (dev)" and "Musubi (staging)" on those tiers, and falls back to the instance name when unset. Existing passkeys and authenticator codes keep working, since neither is checked against the name. Dev sends account email from `Musubi <hello@musubi.social>`, which needs `musubi.social` verified in Resend before it deploys; production still sends from `hello@cireweddings.com`.

  `@osn/auth-ui`: `RecoveryCodesView` takes a required `productName` prop and saves the codes as `<product>-recovery-codes.txt`; `recoveryCodesFileName()` is exported.

  `@osn/client`: a network failure on the authorize flow reads "Could not reach the server" instead of naming OSN.

  `@musubi/landing`: the footer's "Docs" link to a source repository is gone, with the `PUBLIC_DOCS_URL` build variable that set it. The README and code comments call the site Musubi's.

- Updated dependencies [9a8ef42]
  - @osn/auth-ui@3.0.16
  - @osn/client@2.18.7

## 0.18.10

### Patch Changes

- Updated dependencies [e5fc2a7]
  - @shared/toast@0.3.7
  - @osn/auth-ui@3.0.15

## 0.18.9

### Patch Changes

- 5ab88f0: Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.
- Updated dependencies [5ab88f0]
  - @shared/ui@0.5.1
  - @shared/toast@0.3.6
  - @osn/auth-ui@3.0.14

## 0.18.8

### Patch Changes

- Updated dependencies [745c4ea]
  - @shared/ui@0.5.0
  - @osn/auth-ui@3.0.13

## 0.18.7

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @osn/auth-ui@3.0.12
  - @osn/client@2.18.6
  - @shared/design-tokens@0.3.6
  - @shared/legal@0.0.7
  - @shared/toast@0.3.5
  - @shared/ui@0.4.4

## 0.18.6

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- Updated dependencies [ddece0f]
  - @osn/auth-ui@3.0.11
  - @osn/client@2.18.5
  - @shared/legal@0.0.6
  - @shared/ui@0.4.3

## 0.18.5

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @osn/auth-ui@3.0.10
  - @osn/client@2.18.4
  - @shared/design-tokens@0.3.5
  - @shared/legal@0.0.5
  - @shared/toast@0.3.4
  - @shared/ui@0.4.2

## 0.18.4

### Patch Changes

- Updated dependencies [4aaec17]
  - @shared/design-tokens@0.3.4
  - @shared/legal@0.0.4
  - @shared/toast@0.3.3
  - @shared/ui@0.4.1
  - @osn/auth-ui@3.0.9

## 0.18.3

### Patch Changes

- Updated dependencies [e3a0858]
- Updated dependencies [891cf37]
  - @shared/ui@0.4.0
  - @osn/auth-ui@3.0.8

## 0.18.2

### Patch Changes

- Updated dependencies [6ae0a17]
  - @shared/ui@0.3.2
  - @osn/auth-ui@3.0.7

## 0.18.1

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @osn/auth-ui@3.0.6
  - @osn/client@2.18.3
  - @shared/design-tokens@0.3.3
  - @shared/legal@0.0.3
  - @shared/toast@0.3.2
  - @shared/ui@0.3.1

## 0.18.0

### Minor Changes

- 8063c3d: The authorize page shows the signed-in account on `prompt=select_account`, for one profile or many and for first-party apps too, with Continue, "Use another account" and Cancel. "Use another account" opens the sign-in panel with a way back; a sign-in made there counts as the choice of account.

## 0.17.6

### Patch Changes

- Updated dependencies [14b3f56]
  - @shared/ui@0.3.0
  - @osn/auth-ui@3.0.5

## 0.17.5

### Patch Changes

- 0a37a96: Add a test that fails when the repo's declared browser floor (the new root
  `.browserslistrc`: Chrome and Edge 111, Firefox 114, Safari 16.4) stops matching
  the target this app's Vite build compiles to. Test-only; the build output is
  unchanged.

## 0.17.4

### Patch Changes

- b229bf5: Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner.
  Comments and test strings only; no behaviour changes.
- Updated dependencies [b229bf5]
  - @shared/design-tokens@0.3.2
  - @shared/ui@0.2.4
  - @osn/auth-ui@3.0.4

## 0.17.3

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.
- Updated dependencies [76aa4f6]
  - @osn/auth-ui@3.0.3
  - @osn/client@2.18.2
  - @shared/design-tokens@0.3.1
  - @shared/toast@0.3.1
  - @shared/ui@0.2.3

## 0.17.2

### Patch Changes

- Updated dependencies [82a106a]
  - @shared/ui@0.2.2
  - @osn/auth-ui@3.0.2

## 0.17.1

### Patch Changes

- Updated dependencies [f3b4cd1]
  - @shared/ui@0.2.1
  - @osn/auth-ui@3.0.1

## 0.17.0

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

- 21f3cff: Map `@musubi/social` onto the `@shared/design-tokens` contract, and fix a
  dark-mode contrast failure the conformance test found on first contact.

  The mapping is aliases onto the existing shadcn ramp, so `.dark` carries the
  whole contract with it and not a single `bg-card` or `text-muted-foreground`
  in the app changes. Two mappings are deliberately not the obvious ones:
  `--ui-accent-soft` takes `--muted` rather than `--accent`, because shadcn's
  `--accent` here is a neutral grey and the contract's `accent-soft` means a tint
  of the _accent_; and `--ui-ground-deep` takes `--secondary`, the surface the
  page recedes to, which in dark mode is lighter than the page rather than
  darker.

  All seven type steps are mapped in musubi's own sizes. The app's scale is four
  steps by design (DESIGN.md), so the gaps are filled by continuing its own
  progression rather than by letting the package's neutral defaults show through
  in the middle of it.

  **`--destructive-foreground` in dark mode was white on a lightened red at
  2.89:1**, against a 4.5:1 floor — on the one control where a misread is
  destructive. It is now `#1c1c1c` at 5.89:1. Darkening the fill instead would
  have rescued white text at 4.72:1 but dulled the button against the page it
  has to stand out from, which is why shadcn lightens it in the first place.

  `@source` and `@custom-variant base` are dropped from `App.css`: the contract
  stylesheet carries both, per englishstreetventures/osn#1041.

  Two tokens are mapped but waived, each with the reason in the test: the input
  boundary at 1.30:1 and tertiary ink at 2.68:1, both predating this work and
  both a design decision rather than a patch.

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

- 21f3cff: The Connections and Settings tab bars become one `SectionTabs`

  The two pages carried the same nineteen classes written out twice, byte for
  byte, so a change to the selected-state colour had to be made in two files and
  nothing said so.

  The shared component also names the bar (`aria-label`) and marks the current tab
  with `aria-current`. It deliberately does **not** claim `role="tab"`: the full
  tab pattern is a contract — a `tablist`, a panel per tab, arrow keys moving
  selection — and a bar that takes the roles without keeping it promises a
  screen-reader user navigation that is not there. `@shared/ui`'s Kobalte `Tabs` is
  the answer when a page can own real panels; Settings is deep-linked by URL
  fragment and its sections are `<Show>` blocks.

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
  - @osn/auth-ui@3.0.0
  - @shared/toast@0.3.0

## 0.16.1

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/ui@0.1.1
  - @osn/auth-ui@2.0.1

## 0.16.0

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

- ac41e37: Map `@musubi/social` onto the `@shared/design-tokens` contract, and fix a
  dark-mode contrast failure the conformance test found on first contact.

  The mapping is aliases onto the existing shadcn ramp, so `.dark` carries the
  whole contract with it and not a single `bg-card` or `text-muted-foreground`
  in the app changes. Two mappings are deliberately not the obvious ones:
  `--ui-accent-soft` takes `--muted` rather than `--accent`, because shadcn's
  `--accent` here is a neutral grey and the contract's `accent-soft` means a tint
  of the _accent_; and `--ui-ground-deep` takes `--secondary`, the surface the
  page recedes to, which in dark mode is lighter than the page rather than
  darker.

  All seven type steps are mapped in musubi's own sizes. The app's scale is four
  steps by design (DESIGN.md), so the gaps are filled by continuing its own
  progression rather than by letting the package's neutral defaults show through
  in the middle of it.

  **`--destructive-foreground` in dark mode was white on a lightened red at
  2.89:1**, against a 4.5:1 floor — on the one control where a misread is
  destructive. It is now `#1c1c1c` at 5.89:1. Darkening the fill instead would
  have rescued white text at 4.72:1 but dulled the button against the page it
  has to stand out from, which is why shadcn lightens it in the first place.

  `@source` and `@custom-variant base` are dropped from `App.css`: the contract
  stylesheet carries both, per englishstreetventures/osn#1041.

  Two tokens are mapped but waived, each with the reason in the test: the input
  boundary at 1.30:1 and tertiary ink at 2.68:1, both predating this work and
  both a design decision rather than a patch.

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

- ac41e37: The Connections and Settings tab bars become one `SectionTabs`

  The two pages carried the same nineteen classes written out twice, byte for
  byte, so a change to the selected-state colour had to be made in two files and
  nothing said so.

  The shared component also names the bar (`aria-label`) and marks the current tab
  with `aria-current`. It deliberately does **not** claim `role="tab"`: the full
  tab pattern is a contract — a `tablist`, a panel per tab, arrow keys moving
  selection — and a bar that takes the roles without keeping it promises a
  screen-reader user navigation that is not there. `@shared/ui`'s Kobalte `Tabs` is
  the answer when a page can own real panels; Settings is deep-linked by URL
  fragment and its sections are `<Show>` blocks.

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
  - @osn/auth-ui@2.0.0
  - @shared/toast@0.2.0

## 0.15.0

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
  - @osn/ui@1.13.0
  - @osn/client@2.18.1

## 0.14.5

### Patch Changes

- Updated dependencies [a12d743]
  - @osn/ui@1.12.0

## 0.14.4

### Patch Changes

- 2c2f120: Thread the product name shown in `@osn/ui`'s shared auth components as a
  required `productName` prop instead of hardcoding it. `Register`, `SignIn` and
  `SecurityEventsBanner` no longer say "OSN" or, in one spot, the wrong product
  ("Loading Pulse…") — every call site in `@musubi/social` now passes
  `"Musubi"`.
- Updated dependencies [2c2f120]
  - @osn/ui@1.11.4

## 0.14.3

### Patch Changes

- Updated dependencies [98fd9ee]
  - @osn/ui@1.11.3

## 0.14.2

### Patch Changes

- Updated dependencies [f9cffd9]
  - @osn/client@2.18.0
  - @osn/ui@1.11.2

## 0.14.1

### Patch Changes

- Updated dependencies [46023fa]
  - @osn/client@2.17.0
  - @osn/ui@1.11.1

## 0.14.0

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

### Patch Changes

- Updated dependencies [4b73ff4]
  - @osn/ui@1.11.0

## 0.13.2

### Patch Changes

- Updated dependencies [5e47301]
  - @osn/client@2.16.0
  - @osn/ui@1.10.12

## 0.13.1

### Patch Changes

- Updated dependencies [d287d72]
  - @osn/client@2.15.0
  - @osn/ui@1.10.11

## 0.13.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [13d8ee3]
  - @shared/toast@0.1.4
  - @osn/ui@1.10.10
  - @osn/client@2.14.4

## 0.12.26

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @osn/client@2.14.3
  - @osn/ui@1.10.9

## 0.12.25

### Patch Changes

- b78deb7: Rewrite every private-tracker comment reference in these packages to state the durable constraint directly (englishstreetventures/osn#924's highest-priority batch).

  A comment citing `osn-tracker#N` (or the shorter `tracker#N` spelling, also found live and now caught by `house/no-tracker-ref-in-comment` too) means nothing to a reader who cannot open the private tracker, and stops resolving once the finding closes — this repo is public, the tracker is not, so the number was a disclosure as well as a dead end. Every citation is now the fact it stood for: which D1 bind-parameter cap a query respects and why, which cookie-scoping attack a `__Host-` prefix defeats, which reflow guard a `resize-none` textarea keeps sound, why a response is never cached. One citation (`#130`) is to a finding that is still **open** — its replacement states the constraint as a live rule rather than implying a fix that hasn't happened, and links nothing.

  Nineteen of the twenty tracker issues behind these citations are closed and fixed; none of that fix history is repeated here — only the fact that survives it. No behavior changed anywhere in this changeset: every edit is comment text.

  Every rewrite was independently adversarially verified against the real diff and the current code (not the original finding's problem description) before being accepted; two of thirty-seven were caught wrong on the first pass — one a factual overstatement carried over from the finding's language rather than the code as implemented, one a bare `#N` left behind by an earlier pass — and both were corrected.

- Updated dependencies [b78deb7]
  - @osn/client@2.14.2
  - @osn/ui@1.10.8

## 0.12.24

### Patch Changes

- 6474854: Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  A declaration with two or more leading doc blocks only has its last block attached — the earlier one silently documents nothing, and an editor hovering the declaration never shows it. Two shapes accounted for all 26 sites across these packages: a genuine module doc that had been placed after the file's `import` line rather than at line 1, which the rule's module-block exemption checks literally, and so read as stacked in front of whatever the doc block happened to precede — moved to line 1, restoring both blocks to their correct attachment; and two doc blocks that were both actually describing the same declaration, split apart for no good reason — merged into one, with content preserved and no duplication.

  No prose was rewritten and no behavior changed. Every fix was spot-checked by an independent adversarial pass against the real diff before being applied, confirming no content was lost and every surviving block attaches to the declaration it actually describes.

- Updated dependencies [e16a48a]
  - @osn/client@2.14.1
  - @osn/ui@1.10.7

## 0.12.23

### Patch Changes

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @osn/client@2.14.0
  - @osn/ui@1.10.6

## 0.12.22

### Patch Changes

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

- Updated dependencies [d96da64]
- Updated dependencies [00ed19f]
  - @osn/ui@1.10.5
  - @shared/toast@0.1.3
  - @osn/client@2.13.8
  - @shared/legal@0.0.2

## 0.12.21

### Patch Changes

- 853367f: Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Every package listed here sits on that chain. Build output is byte-identical.
- Updated dependencies [853367f]
  - @osn/client@2.13.7
  - @osn/ui@1.10.4
  - @shared/toast@0.1.2

## 0.12.20

### Patch Changes

- Updated dependencies [423dbd5]
  - @osn/client@2.13.6
  - @osn/ui@1.10.3

## 0.12.19

### Patch Changes

- 70ac0f3: Drop the unused `@testing-library/jest-dom` devDependency from every package that declared it but imports no matcher, now that `vite-plugin-solid` no longer injects its setup file. Guard the suppression markers in CI, and list the marker file under turbo's `globalDependencies` so an edit to it can no longer be served from cache.
- Updated dependencies [70ac0f3]
  - @osn/client@2.13.5
  - @osn/ui@1.10.2
  - @shared/toast@0.1.1

## 0.12.18

### Patch Changes

- de6bd22: `MobileNav`'s column-count lookup now guards `GRID_COLS` with
  `Object.hasOwn` instead of the `in` operator, so a polluted
  `Object.prototype` can no longer redirect the fallback class through an
  inherited property (tracker#491). Also adds test hygiene to `osn/api`'s OIDC
  confusable-fold prototype-pollution test (tracker#493, T-S1 and T-S2): an
  `afterEach` that clears
  the polluted key on every exit path (not just the happy one), and a
  pre-pollution baseline assertion so the post-pollution assertion is evidence
  that pollution changed nothing.

## 0.12.17

### Patch Changes

- Updated dependencies [b2cdab1]
  - @osn/client@2.13.4
  - @osn/ui@1.10.1

## 0.12.16

### Patch Changes

- 104c2da: Stop shipping the WebAuthn registration ceremony to every visitor.

  `src/lib/webauthn.ts` held both the assertion (sign-in / step-up) and
  attestation (passkey enrolment) ceremony runners in one module, and
  `@simplewebauthn/browser`'s single-entry barrel meant Rollup grouped its
  `startAuthentication` and `startRegistration` bodies into one vendor chunk
  regardless of source-level organisation. That chunk reached the entry bundle
  through the always-mounted security-events banner, so every visitor paid the
  parse cost of the enrolment flow even though it only runs from the
  rarely-opened Security settings tab.

  The runners now live in separate modules, `webauthn-ceremony.ts` (assertion)
  and `webauthn-registration.ts` (attestation), and `vite.config.ts` marks the
  `@simplewebauthn/browser` barrel side-effect-free and manually chunks its two
  method files apart so the source-level split survives bundling. The banner's
  chunk now pulls in only the assertion code; the registration code lands in
  its own chunk reached solely through the Security tab's existing lazy
  import, and no longer appears in any chunk the entry bundle loads eagerly.

## 0.12.15

### Patch Changes

- 330ebbd: Fix the three OIDC map-membership guards to use `Object.hasOwn` instead of
  `in`, so an inherited `Object.prototype` key (`constructor`, `toString`,
  `__proto__`) can no longer pass as a real map entry.

## 0.12.14

### Patch Changes

- Updated dependencies [5159096]
  - @osn/ui@1.10.0

## 0.12.13

### Patch Changes

- Updated dependencies [e18a5e1]
  - @osn/client@2.13.3
  - @osn/ui@1.9.1

## 0.12.12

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

## 0.12.11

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

- Updated dependencies [7d3bdbf]
  - @shared/legal@0.0.1

## 0.12.10

### Patch Changes

- fe3ee5d: Run the devloop behind portless: named HTTPS hosts instead of ports, and one stack per worktree.

  Every app's `dev` script is now `portless`, which reads that package's own `"portless"` key and runs its real command (`dev:app`) behind the proxy. `@osn/api` answers on `https://id.musubi.localhost`, `@pulse/web` on `https://pulse.localhost`, and so on — twelve port numbers nobody has to remember, and no clash when two things want 4321. The names mirror production hostnames.

  The nesting under a shared parent is load-bearing rather than cosmetic. A WebAuthn RP ID has to be the origin's host or a registrable suffix of it, so passkeys created on `@osn/social` are only verifiable by `@osn/api` if both sit under one parent: `musubi.localhost` and `id.musubi.localhost`, RP ID `musubi.localhost`. Flat names would have put every local passkey out of reach of the API that checks it.

  In a linked worktree portless prepends the branch, so `bun run dev` in two worktrees gives two complete, independent stacks. That is also why no app can be told where its siblings live from a committed `.env` — the answer differs per worktree. The new `@shared/dev-urls` package derives it instead: its `dev-env` launcher fronts each `dev:app`, reads the app's own `PORTLESS_URL`, splits off the shared worktree prefix and TLD, and rebuilds every sibling's origin from them. It exports the same env vars the deployed tiers set (`OSN_ISSUER_URL`, `OSN_RP_ID`, `OSN_ORIGIN`, `PULSE_CORS_ORIGIN`, `PUBLIC_API_URL`, …), so no app source knows portless exists.

  Two posture changes worth naming. `OSN_RP_ID` was the bare `localhost`, which every app on the machine shares; it is now `musubi.localhost`, so a local passkey is scoped to the account family — existing `localhost` passkeys will not resolve and need re-enrolling. And `DEV_LOGIN_RETURN_ORIGINS`, which the Bun devloop left unset (closed: every `return_to` a 400), now carries the same four frontend origins `wrangler.toml` already set for `wrangler dev`. The route still only mounts when `DEV_LOGIN_SECRET` is set.

  `PORTLESS=0 bun run dev` still gives the old fixed-port devloop. The ports the frontends lost from their `dev` scripts moved into their configs behind `devPort()`, which prefers the `PORT` portless assigns and falls back to the old literal, so the bypass keeps working and the four Astro apps do not all land on 4321.

## 0.12.9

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

## 0.12.8

### Patch Changes

- df9ab51: Declare the frontend build's environment inputs to turbo, and let the deploy jobs reuse the build cache.

  `turbo.json`'s `build` task listed no `env`, so `SITE` and every `PUBLIC_*`/`VITE_*` var not covered by turbo's framework inference were absent from the task hash — the dev and production builds of a package hashed identically. The Build & Test job builds with no environment set, so its artifacts are hashed against empty values and a deploy job restoring that cache could be handed them in place of a build carrying the tier's real values.

  `build` now declares `"env": ["PUBLIC_*", "VITE_*", "SITE"]`, and the deploy jobs restore the Build & Test cache and build through turbo (`bun run build --filter=@osn/social`) rather than around it.

## 0.12.7

### Patch Changes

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

- Updated dependencies [d4553ed]
- Updated dependencies [587f561]
- Updated dependencies [c87ea88]
- Updated dependencies [9f1b272]
- Updated dependencies [1ddf9bb]
- Updated dependencies [04df26e]
  - @osn/ui@1.8.4
  - @osn/client@2.13.2

## 0.12.6

### Patch Changes

- d50c68e: Comments only: repoint every "tracked in wiki/TODO.md" reference at GitHub
  Issues. Findings keep their IDs and now name the private `englishstreetventures/osn-tracker`;
  planned work points at open issues in `englishstreetventures/osn`. No behaviour change.

## 0.12.5

### Patch Changes

- 37ee823: Add `social.musubi.app` (the Musubi iOS app) to the `apple-app-site-association` webcredentials list, alongside Pulse, so passkey autofill associates with the new app.

## 0.12.4

### Patch Changes

- fdbd82b: Point the App Site Association file at the renamed Pulse bundle id

  `/.well-known/apple-app-site-association` named `FV59Y8RSUH.com.osn.pulse`. The
  Pulse bundle id is now `social.musubi.pulse`, so the entry is
  `FV59Y8RSUH.social.musubi.pulse`.

  The file is the domain half of the `webcredentials:musubi.social` associated
  domain: iOS reads it to decide whether an app may use passkeys saved for this
  site. A stale app id there fails silently — no error, no prompt, the
  association simply never forms and passkeys never appear in the app. The two
  values have to move together, which `pulse/ios/project.yml` now says next to
  the bundle id itself.

## 0.12.3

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

- Updated dependencies [a45c14a]
  - @osn/ui@1.8.3

## 0.12.2

### Patch Changes

- fd4c2f1: Send `osn-social.pages.dev` to `musubi.social` before the app boots. Cloudflare gives every Pages project that subdomain and offers no way to switch it off, and nothing works on it — the WebAuthn RP ID is the custom domain and the API's CORS allowlist names only the custom domain — so a crawler fleet loading it was costing tens of thousands of refused requests a day. Preview deployments (`<branch>.osn-social.pages.dev`) are untouched.
- Updated dependencies [fd4c2f1]
  - @osn/client@2.13.1
  - @osn/ui@1.8.2

## 0.12.1

### Patch Changes

- 3cbcfb0: Serve the Apple App Site Association file from the identity apex. `musubi.social` now returns `/.well-known/apple-app-site-association` with an explicit `Content-Type: application/json`, which native apps need before a `webcredentials:` associated domain will form. The file has no extension, so without the pinned type Pages guesses and the global `nosniff` turns the guess into a silent failure — the association simply never forms and passkeys never appear.

## 0.12.0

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

### Patch Changes

- Updated dependencies [4e0509f]
  - @osn/client@2.13.0
  - @osn/ui@1.8.1

## 0.11.4

### Patch Changes

- Updated dependencies [6f743e7]
  - @osn/ui@1.8.0

## 0.11.3

### Patch Changes

- 25ee66c: Remove the Tauri desktop/mobile shell from Pulse. `@pulse/app` stays exactly where it is, keeps its package name, and stays a browser SPA — Pulse is going native in Swift instead, and no Tauri build ever shipped.

  Deleted `pulse/app/src-tauri/` outright (Rust crate, `gen/apple/` Xcode project, capabilities, build guard scripts) along with the `@tauri-apps/*` dependencies, the `tauri://localhost` CORS/origin-guard allowance in `@osn/api` and `@pulse/api`, and the `@tauri-apps/plugin-opener` usage in `MapPreview.tsx` / `AddToCalendarButton.tsx` (replaced with plain browser APIs). `@osn/client`'s `session-fetch.ts` keeps its `setSessionFetch`/`sessionFetch` seam — only the Tauri-specific doc comments referencing it were dropped.

  Dev ports (1420 for `@pulse/app`, 1422 for `@osn/social`) and `strictPort` are untouched; `@osn/social`'s dev server drops its `TAURI_DEV_HOST` host/HMR override and its `src-tauri` watch-ignore, which changes nothing about the shipped build. CI, docs, and wiki pages updated to match; historical changelog entries are left as-is.

- Updated dependencies [25ee66c]
  - @osn/client@2.12.2
  - @osn/ui@1.7.8

## 0.11.2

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

- Updated dependencies [d5443a0]
  - @osn/client@2.12.1
  - @osn/ui@1.7.7

## 0.11.1

### Patch Changes

- Updated dependencies [73c3c89]
  - @osn/client@2.12.0
  - @osn/ui@1.7.6

## 0.11.0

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
  - @osn/client@2.11.1
  - @osn/ui@1.7.5

## 0.10.0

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

### Patch Changes

- Updated dependencies [94ab93e]
  - @osn/client@2.11.0
  - @osn/ui@1.7.4

## 0.9.3

### Patch Changes

- Updated dependencies [60c58c0]
  - @osn/client@2.10.0
  - @osn/ui@1.7.3

## 0.9.2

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
  - @osn/ui@1.7.2

## 0.9.1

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

## 0.9.0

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
  - @osn/ui@1.7.0

## 0.8.0

### Minor Changes

- 0d00266: Mobile UX overhaul — the app was desktop-only (fixed 240px rail at every
  viewport width, ~135px of content on a phone). Now responsive at a single
  `md` (768px) breakpoint, per the audit + plan in
  `wiki/apps/social-mobile-ux.md`:

  - **Shell** — below `md` the rail is replaced by a fixed bottom tab bar
    (`MobileNav`, four destinations, 20px icons) and a top bar
    (`MobileTopBar`: wordmark, theme toggle, account control). Nav items are
    shared via `components/nav.tsx`; the account dropdown and auth/switcher
    dialogs are extracted (`AccountMenu`, `AuthDialogs`,
    `ProfileSwitcherDialog`). Only the active shell mounts — `Layout` gates on
    a synchronously-initialised `md` matchMedia signal, so one shell chunk is
    fetched, one shell hydrates, and exactly one auth-dialog surface exists at
    any width (P-W1/P-I1/P-I2 + S-L1 from the prep-pr reviews). `/` now
    highlights Connections in both shells; nav icons are `aria-hidden`
    (C-L1). The bare `/authorize` route keeps no shell.
  - **Viewport** — `h-dvh` everywhere (`h-screen` gone), `viewport-fit=cover`
    - `pt-safe`/`pb-safe`/`px-safe`/`pb-nav` utilities, paired `theme-color`
      metas kept in sync with the resolved theme.
  - **Dialogs** — `ResponsiveDialogContent` renders every app dialog as a
    full-width bottom sheet below `md` (`rounded-t-card`,
    `max-h-[85dvh] overflow-y-auto`, `pb-safe`); the shared centered card at
    `md+`. `@osn/ui` primitives untouched.
  - **Touch** — form controls render 16px below 768px (kills iOS focus
    auto-zoom; documented type-scale exception), row actions bump `h-7 →
    max-md:h-10`, tabs get `max-md:min-h-11` + `overflow-x-auto`, rows gain
    `active:` feedback, `touch-action: manipulation`, page padding
    `px-4 py-6 md:px-8 md:py-8`, toasts top-center on mobile.
  - **Guardrails** — `DESIGN.md` gains a Responsive layout section locking the
    breakpoint policy; new tests for `MobileNav`/`isNavActive`,
    `MobileTopBar`, `ProfileSwitcherDialog` (success/failure/no-op switch
    paths), `AuthDialogs` (close-on-session invariant),
    `ResponsiveDialogContent` (sheet-class contract) and the `theme-color`
    meta sync; verified headless-Chromium at 320/390/768/1280 widths with
    zero horizontal overflow in both themes.

## 0.7.3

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

## 0.7.2

### Patch Changes

- 1ec7ef5: fix(social): send a Turnstile token from the musubi.social ceremonies

  Sign-in and registration on `musubi.social` failed with `400 turnstile_failed`.
  osn-api has held `TURNSTILE_SECRET_KEY` since #160, so `/register/begin` and the
  identifier-bound `/login/passkey/begin` fail closed unless the caller sends a
  token — and `@osn/social` was sending none.

  Both halves of the gate were individually correct; the pairing was severed when
  the form moved. Before the identity migration the only surface running the OSN
  ceremonies was cire/organiser, whose Astro build read `PUBLIC_TURNSTILE_SITEKEY`.
  The move to `musubi.social` (#321) relocated those ceremonies to `@osn/social`
  and the organiser's OIDC swap (#322) removed its ceremony forms entirely, but the
  `deploy-osn-social` job passed only `VITE_OSN_ISSUER_URL` and neither `Sidebar`
  nor `AuthorizeSignIn` passed a `turnstileSiteKey` — so no widget rendered and no
  token was sent.

  - `src/lib/auth.ts` exports `TURNSTILE_SITEKEY` from `VITE_TURNSTILE_SITEKEY`,
    normalising blank (an unset Actions variable expands to `""`) to `undefined` so
    `turnstileEnabled()` sees one shape.
  - Threaded into all three ceremony call sites: the sidebar's `SignIn` and
    `Register` dialogs, and the `/authorize` consent screen's sign-in island.
  - `deploy.yml`'s `deploy-osn-social` job passes
    `VITE_TURNSTILE_SITEKEY: ${{ vars.PUBLIC_TURNSTILE_SITEKEY }}` — the same
    widget and repo Variable as the cire builds; the prefix differs only because
    Vite exposes `VITE_*` where Astro exposes `PUBLIC_*`.
  - `vite-env.d.ts` now types both build vars.

  Guarded by `tests/components/turnstile-wiring.test.tsx`, which fails if any
  ceremony call site drops the prop.

  No dashboard step is needed: `musubi.social` is already on the widget's Domains
  list, and it is now the only hostname that builds this app.

  The `deploy-osn-social` job additionally fails fast when the variable is empty,
  so a missing repo Variable breaks the deploy instead of silently shipping a build
  that cannot sign anyone in. The wiring test proves the prop is threaded; only
  this check proves a real value reached it.

  Also removes `deploy-osn-social-preview.yml`. A `*.pages.dev` preview can
  complete neither a passkey ceremony nor an OIDC round-trip — the RP ID is
  `musubi.social` and the `__Host-` session and binding cookies are host-bound to
  `id.musubi.social` — so it could only ever be looked at, while spending a
  prod-scoped Cloudflare token on every branch push (the open S-M
  `preview-ci-prod-token` finding). Review social changes locally with
  `bun run dev:osn`.

  Note: this removes only the workflow. The `osn-social-preview` Pages project and
  its last deployment still exist in the Cloudflare account and are now orphaned —
  delete them in the dashboard (or `wrangler pages project delete
  osn-social-preview`).

## 0.7.1

### Patch Changes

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

## 0.7.0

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

## 0.6.0

### Minor Changes

- 40100ad: OIDC consent screen. `@osn/client` gains `createAuthorizeClient` — two credentialed calls (`getContext`, `submitDecision`) against the parked authorize request, with an `AuthorizeError` that says whether the request is dead or whether signing in again fixes it. `@osn/social` gains the `/authorize` page it drives: client card, humanised scopes, profile picker when there is a real choice, and a `login_required` loop that holds the user's answer, re-authenticates and replays it against the same request id — but only after checking that the same account came back; a different sign-in drops the held answer and says so. `prompt=login` puts the ceremony before the decision, and a failed context read (a 429, a dropped connection) offers a retry instead of an endless spinner.

  The page runs on a bare layout with no navigation out of the flow, and ships `frame-ancestors 'none'` so a consent screen can never be framed. Bare routes also run outside `AuthProvider`: mounting it bootstraps a session, which rotates the refresh token, and lists profiles the consent screen never reads. The provider now sits inside the sign-in island, which loads only when a ceremony is needed.

### Patch Changes

- Updated dependencies [40100ad]
  - @osn/client@2.7.0
  - @osn/ui@1.6.1

## 0.5.0

### Minor Changes

- 0953024: Wire recovery codes into the settings UI, and fix the generate call that could never succeed.

  `generateRecoveryCodes` in `@osn/client` posted an empty body and no step-up token, so `POST /recovery/generate` answered 403 `step_up_required` every time. It now forwards the token, and `RecoveryCodesView` runs the passkey/OTP ceremony that mints it — the same `StepUpDialog` flow `PasskeysView` uses.

  Binds the generate gate to a purpose (S-M1). `POST /recovery/generate` now requires a step-up token minted with `purpose: "recovery_generate"`, so a token from another ceremony — an email change, a passkey delete — cannot be replayed against the one action that destroys an account's whole existing set. `StepUpDialog` gained a `purpose` prop and `@osn/client` forwards it through both `/complete` routes; a purposeless token is refused, with no legacy fallback.

  Adds `GET /recovery/status`, which reports how many codes an account has left and when the set was minted. It carries counts only, never a code, so it needs no step-up — gating it would be circular, since the answer is what tells a user whether starting a ceremony is worth it. The view leads with it, and says outright when an account has no codes at all.

  `RecoveryCodesView` is now mounted in Settings → Security in `@osn/social` (it previously rendered nowhere).

### Patch Changes

- Updated dependencies [0953024]
  - @osn/client@2.6.0
  - @osn/ui@1.6.0

## 0.4.0

### Minor Changes

- 97a5f23: Redesign the app UI on an SF Pro + grey-ink system.

  New locked design system (recorded in `osn/social/DESIGN.md`): SF Pro via the
  system stack (regular/medium, -0.15px tracking), a four-size type scale
  (12/13/14/24, exposed as `text-meta/body/title/display`), a three-grey ink
  hierarchy (#292929 / #5D5D5D / #9E9E9E, red kept for destructive only), two
  corner radii (8px controls/nav, 16px card surfaces) plus pill CTAs, and icons
  at 14px (nav) / 20px (content). Scoped to `@osn/social` — the shared `@osn/ui`
  primitives are untouched (their `base:` zero-specificity variant lets the app
  override at call sites), so cire and pulse are unaffected.

## 0.3.14

### Patch Changes

- f951187: Astro 7 + vite 8 migration: `astro ^6.4.6 → ^7.1.1`, `@astrojs/solid-js ^6.0.1 → ^7.0.1` (all astro sites), `@astrojs/cloudflare ^13.7.0 → ^14.1.3` (guest site). Clears the three astro XSS advisories (GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-7pw4-f3q4-r2p2). Root `vite` override raised `^7.3.5 → ^8.0.13` (astro 7 requires vite 8) with workspace devDeps restored to `^8.0.13`, and the `esbuild` override floor raised `^0.25.0 → ^0.27.0`. `compressHTML: true` pinned in all astro configs to preserve Astro 6 whitespace output.
- Updated dependencies [f951187]
  - @osn/ui@1.5.2

## 0.3.13

### Patch Changes

- Updated dependencies [e01206c]
  - @osn/client@2.5.1
  - @osn/ui@1.5.1

## 0.3.12

### Patch Changes

- Updated dependencies [6b14961]
  - @osn/client@2.5.0
  - @osn/ui@1.5.0

## 0.3.11

### Patch Changes

- Updated dependencies [f62784d]
  - @osn/client@2.4.0
  - @osn/ui@1.4.6

## 0.3.10

### Patch Changes

- Updated dependencies [368e3e8]
  - @osn/client@2.3.4
  - @osn/ui@1.4.5

## 0.3.9

### Patch Changes

- Updated dependencies [f4b9c6b]
  - @osn/client@2.3.3
  - @osn/ui@1.4.4

## 0.3.8

### Patch Changes

- Updated dependencies [0a297de]
  - @osn/client@2.3.2
  - @osn/ui@1.4.3

## 0.3.7

### Patch Changes

- Updated dependencies [c981dee]
  - @osn/ui@1.4.2

## 0.3.6

### Patch Changes

- Updated dependencies [1dd9f6d]
  - @osn/client@2.3.1
  - @osn/ui@1.4.1

## 0.3.5

### Patch Changes

- Updated dependencies [47c83a6]
  - @osn/ui@1.4.0

## 0.3.4

### Patch Changes

- Updated dependencies [d81383d]
  - @osn/ui@1.3.0
  - @osn/client@2.3.0

## 0.3.3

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

- Updated dependencies [8aeddf1]
- Updated dependencies [04e0bf2]
  - @osn/ui@1.2.0
  - @osn/client@2.2.1

## 0.3.2

### Patch Changes

- Updated dependencies [c3cca40]
  - @osn/client@2.2.0
  - @osn/ui@1.1.2

## 0.3.1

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
  - @osn/client@2.1.1
  - @osn/ui@1.1.1

## 0.3.0

### Minor Changes

- 1d68593: Let users add additional biometrics (passkeys) after registration. Registration already required enrolling a first passkey; Settings now exposes a Security tab with an "Add passkey" button that runs the step-up-gated WebAuthn registration ceremony, plus the existing list / rename / delete surface. `PasskeysClient` gains `registerBegin` / `registerComplete` so the Settings surface can call `/passkey/register/begin` + `/complete` directly.

### Patch Changes

- Updated dependencies [1d68593]
  - @osn/client@2.1.0
  - @osn/ui@1.1.0

## 0.2.11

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
  - @osn/ui@1.0.1

## 0.2.10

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

## 0.2.9

### Patch Changes

- Updated dependencies [b1d5980]
  - @osn/client@1.1.0
  - @osn/ui@0.11.0

## 0.2.8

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

## 0.2.7

### Patch Changes

- Updated dependencies [811eda4]
  - @osn/client@0.10.0
  - @osn/ui@0.10.0

## 0.2.6

### Patch Changes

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

- Updated dependencies [dc8c384]
  - @osn/client@0.9.0
  - @osn/ui@0.9.0

## 0.2.5

### Patch Changes

- Updated dependencies [9459f5e]
  - @osn/client@0.8.0
  - @osn/ui@0.8.0

## 0.2.4

### Patch Changes

- Updated dependencies [2d5cce9]
  - @osn/client@0.7.0
  - @osn/ui@0.7.4

## 0.2.3

### Patch Changes

- Updated dependencies [2a7eb82]
  - @osn/client@0.6.0
  - @osn/ui@0.7.3

## 0.2.2

### Patch Changes

- Updated dependencies [ac6a86c]
  - @osn/client@0.5.1
  - @osn/ui@0.7.2

## 0.2.1

### Patch Changes

- 6d0eb83: Ask for confirmation before removing a friend to prevent accidental removals.

## 0.2.0

### Minor Changes

- e2e010e: Add `@osn/social` app — identity and social graph management UI. Add
  `recommendations` service and route to `@osn/core`. Add `graph` and
  `organisations` client modules with Solid `GraphProvider` and `OrgProvider`.
  Fix dropdown menu not opening by wrapping `DropdownMenuLabel` in
  `DropdownMenuGroup` (required by Kobalte).

### Patch Changes

- Updated dependencies [e2e010e]
  - @osn/client@0.5.0
  - @osn/ui@0.7.1
