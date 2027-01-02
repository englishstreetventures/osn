# @tools/lab

## 0.5.12

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11
  - @cire/ui@0.21.11
  - @osn/auth-ui@7.8.34

## 0.5.11

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @cire/ui@0.21.10
  - @osn/auth-ui@7.8.33
  - @osn/client@5.7.3
  - @shared/ui@0.31.10

## 0.5.10

### Patch Changes

- Updated dependencies [a1a93f8]
  - @cire/ui@0.21.9

## 0.5.9

### Patch Changes

- Updated dependencies [ebf7bb2]
  - @cire/ui@0.21.8

## 0.5.8

### Patch Changes

- @cire/ui@0.21.7

## 0.5.7

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.
- Updated dependencies [ea2e5d3]
  - @cire/ui@0.21.6

## 0.5.6

### Patch Changes

- @cire/ui@0.21.5

## 0.5.5

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9
  - @cire/ui@0.21.4
  - @osn/auth-ui@7.8.32

## 0.5.4

### Patch Changes

- Updated dependencies [29f3a9b]
  - @cire/ui@0.21.3

## 0.5.3

### Patch Changes

- Updated dependencies [278fa4e]
  - @cire/ui@0.21.2

## 0.5.2

### Patch Changes

- Updated dependencies [b27eb5c]
- Updated dependencies [b27eb5c]
  - @cire/ui@0.21.1
  - @shared/ui@0.31.8
  - @osn/auth-ui@7.8.31

## 0.5.1

### Patch Changes

- Updated dependencies [b996d41]
  - @cire/ui@0.21.0

## 0.5.0

### Minor Changes

- cbeec11: Every Cire site draws the designer's final monogram and lettering in place of the ones traced from the brand sheet: the host and vendor top bars, the landing nav, every browser tab icon and the invite site's touch icons.

  The component lab has a `cire/Brand` page with the marks, the tab icon and each site's colours.

### Patch Changes

- Updated dependencies [cbeec11]
  - @cire/ui@0.20.0

## 0.4.66

### Patch Changes

- @cire/ui@0.19.1
  - @osn/auth-ui@7.8.30
  - @osn/client@5.7.2
  - @shared/ui@0.31.7

## 0.4.65

### Patch Changes

- 3be4a10: The card's story shows its `snug` step.
- Updated dependencies [3be4a10]
  - @cire/ui@0.19.0

## 0.4.64

### Patch Changes

- 5d77b91: `Eyebrow` can be an `h4`, for a label inside a part that already has an `h3`.
- Updated dependencies [5d77b91]
  - @cire/ui@0.18.3

## 0.4.63

### Patch Changes

- Updated dependencies [c209887]
  - @cire/ui@0.18.2

## 0.4.62

### Patch Changes

- Updated dependencies [0742c8e]
  - @cire/ui@0.18.1

## 0.4.61

### Patch Changes

- 03bae99: Reply circles: Maybe, Sent and Tentative are a bronze that reads at a glance, and every filled circle has the same thin edge. The tick and the question mark sit in the middle of their circles. Sent and Opened are a closed and an open envelope. On the seating chart the Maybe, Declined and withdrawn chairs have a ring that shows on both floors, and a Tentative day on a vendor's calendar has a bronze tint.
- Updated dependencies [03bae99]
  - @cire/ui@0.18.0

## 0.4.60

### Patch Changes

- d2bee53: The `MessageThread` stories gain `OnItsWay`, the hollow thread, and `Failed`, in place of `LoadingAndError`.
- Updated dependencies [d2bee53]
  - @cire/ui@0.17.3

## 0.4.59

### Patch Changes

- Updated dependencies [e6d806f]
  - @osn/auth-ui@7.8.29
  - @shared/ui@0.31.7
  - @cire/ui@0.17.2

## 0.4.58

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6
  - @cire/ui@0.17.1
  - @osn/auth-ui@7.8.28

## 0.4.57

### Patch Changes

- Updated dependencies [c0655ac]
- Updated dependencies [c0655ac]
  - @cire/ui@0.17.0
  - @shared/ui@0.31.5
  - @osn/auth-ui@7.8.27

## 0.4.56

### Patch Changes

- Updated dependencies [7de8190]
  - @osn/client@5.7.1
  - @osn/auth-ui@7.8.26
  - @cire/ui@0.16.1

## 0.4.55

### Patch Changes

- 951d5ec: A story for `Combobox` with `chosenOnly`.
- Updated dependencies [951d5ec]
  - @cire/ui@0.16.0

## 0.4.54

### Patch Changes

- c9d6fcc: `@cire/ui/combobox` is a field that picks one row from a list that narrows as you type, with rows of 44px on a phone, and `@cire/ui/plans` holds each Cire plan's name, guest limit and what it adds, with no price.
- Updated dependencies [c9d6fcc]
  - @cire/ui@0.15.0

## 0.4.53

### Patch Changes

- Updated dependencies [a0d8ccf]
  - @osn/client@5.7.0
  - @osn/auth-ui@7.8.25

## 0.4.52

### Patch Changes

- 5adb35c: The `cire/ui/Button` stories gain `Locked`: every variant locked beside unlocked, each labelled.
- Updated dependencies [5adb35c]
  - @cire/ui@0.14.4

## 0.4.51

### Patch Changes

- Updated dependencies [17bd64c]
  - @cire/ui@0.14.3

## 0.4.50

### Patch Changes

- 5735858: `SegmentedTabs` takes `dense`, which narrows each choice so that five icons fit where four did.
- Updated dependencies [5735858]
  - @cire/ui@0.14.2

## 0.4.49

### Patch Changes

- Updated dependencies [9a59724]
  - @cire/ui@0.14.1

## 0.4.48

### Patch Changes

- @osn/auth-ui@7.8.24

## 0.4.47

### Patch Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

- Updated dependencies [5d624f4]
  - @cire/ui@0.14.0

## 0.4.46

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @osn/client@5.6.0
  - @osn/auth-ui@7.8.23

## 0.4.45

### Patch Changes

- Updated dependencies [8bdc74e]
  - @shared/color@0.3.12
  - @shared/design-tokens@0.14.1
  - @cire/ui@0.13.4
  - @shared/ui@0.31.4

## 0.4.44

### Patch Changes

- Updated dependencies [3f0b660]
  - @cire/ui@0.13.3

## 0.4.43

### Patch Changes

- Updated dependencies [e4114c0]
  - @cire/ui@0.13.2

## 0.4.42

### Patch Changes

- Updated dependencies [0b26b91]
  - @cire/ui@0.13.1

## 0.4.41

### Patch Changes

- Updated dependencies [59e9ab9]
  - @cire/ui@0.13.0

## 0.4.40

### Patch Changes

- ddb81e3: The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

  The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

  `cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.

- Updated dependencies [ddb81e3]
  - @shared/design-tokens@0.14.0
  - @cire/ui@0.12.1
  - @shared/ui@0.31.4
  - @osn/auth-ui@7.8.22

## 0.4.39

### Patch Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.
- Updated dependencies [c2b3ae5]
  - @cire/ui@0.12.0

## 0.4.38

### Patch Changes

- Updated dependencies [60a6e09]
  - @cire/ui@0.11.8

## 0.4.37

### Patch Changes

- Updated dependencies [d5ea041]
- Updated dependencies [53e845b]
- Updated dependencies [9e04756]
  - @cire/ui@0.11.7

## 0.4.36

### Patch Changes

- @cire/ui@0.11.6

## 0.4.35

### Patch Changes

- Updated dependencies [341325e]
  - @shared/color@0.3.11
  - @shared/design-tokens@0.13.1
  - @cire/ui@0.11.5
  - @shared/ui@0.31.3

## 0.4.34

### Patch Changes

- 2c307d0: An account's oldest profile is its main profile, for good. Musubi marks it "Main profile" in Settings and in the account menu, and lists it first. No one can change which profile is main, and no one can delete a single profile for now: the Delete button is gone, `POST /profiles/:profileId/default` is removed, and `POST /profiles/delete` answers 409 `profile_delete_unavailable`. `GET /profiles/list` names the main profile as `mainProfileId`, and `@osn/client` exposes it. When an operator's replay after a database restore deletes a profile again, the profile's app consents and authorization codes go with it, and Cire deletes the guest links it made. If the account's consent to Cire named that profile, Cire also signs out the account's other profiles. A new profile is always younger than every other on its account, and creates sent together never take an account past its profile cap. When a profile is deleted while an app signs in as it, `GET /authorize` answers as for the account's current consent, or for none, and `POST /authorize/decision` answers 400 `invalid_request`. Cire refuses a revoke that names both an account and what becomes of a profile's guest links with 400 `invalid_request`.
- Updated dependencies [2c307d0]
  - @osn/client@5.5.0
  - @osn/auth-ui@7.8.21

## 0.4.33

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3
  - @cire/ui@0.11.4
  - @osn/auth-ui@7.8.20

## 0.4.32

### Patch Changes

- 7722c87: Cire host and vendor portals: the new brand's colours. Dark mode takes the brand sheet's near-black green and its gold. Light mode takes its ivory, with near-black green ink, and gold replaces the greens that acted as accents: attending chairs, picked households, pressed buttons, holder ticks, the run sheet's own-row bar and the focus ring.
- Updated dependencies [7722c87]
  - @cire/ui@0.11.3
  - @shared/ui@0.31.2
  - @osn/auth-ui@7.8.19

## 0.4.31

### Patch Changes

- Updated dependencies [0f4c2f2]
  - @osn/auth-ui@7.8.18

## 0.4.30

### Patch Changes

- Updated dependencies [44e82bf]
  - @osn/auth-ui@7.8.17
  - @osn/client@5.4.3
  - @shared/ui@0.31.1
  - @cire/ui@0.11.2

## 0.4.29

### Patch Changes

- Updated dependencies [a79ea92]
  - @cire/ui@0.11.1

## 0.4.28

### Patch Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.
- Updated dependencies [d806f5a]
  - @cire/ui@0.11.0

## 0.4.27

### Patch Changes

- 4a6eccf: Cire's new brand replaces the star and the word "Cire". The host and vendor top bars draw the monogram with the "CIRE / WEDDINGS" lettering beside it, and the monogram alone on a phone. The landing nav draws both, and its link is named "Cire Weddings". The favicons on the landing and invite sites are the monogram's C and W. The artwork is three SVG files in `cire/ui/src/brand`, traced from the brand sheet until the vector files replace them. The host and landing pages preload only the font files their first screens draw. The upgrade dialog shows its price in the portal's working face with tabular numerals.
- Updated dependencies [4a6eccf]
  - @cire/ui@0.10.0

## 0.4.26

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @cire/ui@0.9.2
  - @osn/auth-ui@7.8.16
  - @osn/client@5.4.2

## 0.4.25

### Patch Changes

- Updated dependencies [2135816]
  - @cire/ui@0.9.1

## 0.4.24

### Patch Changes

- 03403db: The cire-ui Button stories show the new `toggle` variant, pressed and unpressed, in both themes.
- Updated dependencies [03403db]
  - @cire/ui@0.9.0

## 0.4.23

### Patch Changes

- 771bcbd: The `cire/ui/UsernameInput` story becomes `cire/ui/Handle field`: the same four states in cire's light and dark mapping, on `@shared/ui`'s `ProfileHandleInput`.
- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @cire/ui@0.8.0
  - @shared/ui@0.31.1
  - @osn/auth-ui@7.8.15

## 0.4.22

### Patch Changes

- 8a3ddd1: Add the `ProfileHandle` story for `ProfileHandleInput` (empty, filled, invalid, disabled and combobox, on both fills at both corners) and its entry in the shared/ui overview.
- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0
  - @cire/ui@0.7.16
  - @osn/auth-ui@7.8.14

## 0.4.21

### Patch Changes

- Updated dependencies [7b60479]
- Updated dependencies [7b60479]
  - @cire/ui@0.7.15
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.4.20

### Patch Changes

- e0a1736: Install the third-party `transitions-dev` and `transitions-polish` skills from `Jakubantalik/transitions.dev`, pinned to their upstream commit, route motion work to them from the design-system skill and the designer agent, and keep their files out of the lint run.

## 0.4.19

### Patch Changes

- Updated dependencies [c231d41]
  - @osn/auth-ui@7.8.13

## 0.4.18

### Patch Changes

- 4a7946e: UsernameInput shows its @ inside the field, muted until the person types. Its wrapper is now the field's box, so the add-host handle field reads `@flora212` as one word at the form field's 34px height and 14px corner, and the box carries the focus ring, the danger edge and the disabled look. `class`, `size`, `fill` and `face` reach the box; the combobox's `role`, `aria-*`, handlers and `ref` still land on the input. The lab gains a `cire/ui/UsernameInput` story: empty, filled, invalid and disabled on both ramps.
- Updated dependencies [4a7946e]
  - @cire/ui@0.7.14

## 0.4.17

### Patch Changes

- Updated dependencies [805e158]
  - @osn/auth-ui@7.8.12

## 0.4.16

### Patch Changes

- 97ef377: UsernameInput shows its @ inside the field, muted until the person types. Its wrapper is now the control box (`controlBoxClass`, new in `control.ts` with `controlInnerClass`), so the @ and the handle read as one word on a rounded field or a pill, and `class` now reaches that box. `Input` exports `FACE_ATTRIBUTES`; its own classes do not change. The lab's `Username` story shows empty and filled fields on the ground and ink fills, rounded and as a pill.
- Updated dependencies [97ef377]
  - @shared/ui@0.30.0
  - @cire/ui@0.7.13
  - @osn/auth-ui@7.8.11

## 0.4.15

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/ui@0.29.2
  - @osn/auth-ui@7.8.10
  - @osn/client@5.4.1
  - @cire/ui@0.7.12

## 0.4.14

### Patch Changes

- Updated dependencies [cf13059]
  - @cire/ui@0.7.11

## 0.4.13

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @cire/ui@0.7.10
  - @osn/auth-ui@7.8.9
  - @shared/ui@0.29.1

## 0.4.12

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.
- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7
  - @cire/ui@0.7.9
  - @osn/auth-ui@7.8.8

## 0.4.11

### Patch Changes

- Updated dependencies [e8692e1]
  - @cire/ui@0.7.8

## 0.4.10

### Patch Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @osn/auth-ui@7.8.7
  - @shared/design-tokens@0.12.6
  - @cire/ui@0.7.7

## 0.4.9

### Patch Changes

- Updated dependencies [29ffbe2]
  - @cire/ui@0.7.6

## 0.4.8

### Patch Changes

- Updated dependencies [50d7fc9]
  - @cire/ui@0.7.5

## 0.4.7

### Patch Changes

- @cire/ui@0.7.4

## 0.4.6

### Patch Changes

- 841861e: `@shared/ui`'s `Popover` takes `modal`, and `PopoverContent` takes `variant="accent"` (cire's portal look, on the app's `--elev-2`), `padding="loose"`, `motion` (a caller's own entry, exit and corner in place of the house's), `flipAlign={false}` (keep the alignment asked for), `focusRing={false}` (no focus ring or contrast-theme outline) and `container={null}` (render where it is written, as UI SDK does). `PopoverTitle` and `PopoverDescription` join it. The panel's start/end flip is worked out each time UI SDK places it, so a prop change on an open panel can flip it. `cire/host`'s date and colour pickers, the checklist row's assign and time popovers, the rail's module card and the RSVP table's reply key move onto it from UI SDK's popover, with the same look, motion, placement and focus; `lib/droplet.ts` drops its own flip. `shadcn/no-restyle` lets a call site set `gap-*` on `PopoverContent`, whose children are the caller's. The lab shows the accent panel with a title and description under cire's mapping, in both themes.
- e45c9b2: `@shared/ui`'s `Tooltip` runs on UI SDK's popover instead of Kobalte's tooltip, and its label becomes a keyboard stop: a `<button>` described by the explanation, which shows its panel at once on keyboard focus and draws the house focus ring inside the label's own edge. The panel mounts only while it is open, renders into an open modal dialog, and lets Escape go on when the pointer opened it, except inside a dialog or a popover, which keep open. cire's RSVP badges, run-sheet flag and top-bar role chip gain the tab stop, and so do cire's `TipNote` badges (a household's Opened, Sent or Deactivated mark, a co-host's role), which stay on the page's one tooltip panel and take the label's classes, now exported as `tooltipLabelClass` from `@shared/ui/ui/tooltip-classes`; the end-to-end suite Tabs onto an RSVP badge; the lab's Tooltip story says so.
- Updated dependencies [841861e]
- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @cire/ui@0.7.3
  - @shared/ui@0.27.0
  - @osn/auth-ui@7.8.6

## 0.4.5

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.
- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5
  - @cire/ui@0.7.2
  - @osn/auth-ui@7.8.5

## 0.4.4

### Patch Changes

- 9c5eccf: Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.
- Updated dependencies [9c5eccf]
  - @osn/client@5.4.0
  - @osn/auth-ui@7.8.4

## 0.4.3

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @osn/client@5.3.1
  - @osn/auth-ui@7.8.3

## 0.4.2

### Patch Changes

- Updated dependencies [914df0d]
  - @osn/client@5.3.0
  - @osn/auth-ui@7.8.2

## 0.4.1

### Patch Changes

- Updated dependencies [973346b]
- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @osn/auth-ui@7.8.1
  - @shared/ui@0.25.1
  - @cire/ui@0.7.1

## 0.4.0

### Minor Changes

- d2a9e58: On Solid 2, with the same markup and motion. `@pulse/landing`'s background field finds its dots on the first frame after it redraws them, since Solid 2 draws a write on its next flush. In `@tools/lab`, a canvas story's `setup` runs under the canvas component, so the effects it makes follow the story's args and stop when it unmounts, and the stories that press a button on mount press it a microtask later. `@tools/metrics` charts redraw when their width changes, as before.
- d2a9e58: Comments name `@solidjs/vite-plugin`, the Solid 2 Vite plugin, as the one that injects the jest-dom setup file.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @osn/client@5.2.0
  - @shared/ui@0.25.0
  - @osn/auth-ui@7.8.0
  - @cire/ui@0.7.0
  - @shared/color@0.3.10
  - @shared/design-tokens@0.12.3

## 0.3.126

### Patch Changes

- faa7c57: Delete prose comments. What stays: directives, one-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and licence headers. The lab story test is now `tests/stories.dom.test.tsx` in the `unit-dom` project. No behaviour change.
- Updated dependencies [b7848e3]
  - @shared/color@0.3.10
  - @shared/design-tokens@0.12.3
  - @shared/ui@0.24.3
  - @cire/ui@0.6.21
  - @osn/auth-ui@7.7.12

## 0.3.125

### Patch Changes

- Updated dependencies [5d337e7]
- Updated dependencies [df6ab6c]
  - @cire/ui@0.6.20
  - @osn/auth-ui@7.7.11
  - @osn/client@5.1.4

## 0.3.124

### Patch Changes

- Updated dependencies [be28952]
  - @cire/ui@0.6.19

## 0.3.123

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @cire/ui@0.6.18
  - @osn/auth-ui@7.7.10
  - @osn/client@5.1.3
  - @shared/color@0.3.9
  - @shared/design-tokens@0.12.2
  - @shared/ui@0.24.2

## 0.3.122

### Patch Changes

- Updated dependencies [7383fc6]
  - @cire/ui@0.6.17

## 0.3.121

### Patch Changes

- Updated dependencies [27c165c]
  - @osn/client@5.1.2
  - @osn/auth-ui@7.7.9

## 0.3.120

### Patch Changes

- Updated dependencies [16d3b12]
  - @osn/client@5.1.1
  - @osn/auth-ui@7.7.8

## 0.3.119

### Patch Changes

- 1619320: A profile's display name can be changed from Musubi's Settings, and every route that takes one holds it to one rule.

  - `@osn/api`: `PATCH /profiles/:profileId` with `{ display_name }` changes the display name of a profile of the caller's account and answers `{ profile }` as it now stands. Another account's profile and one that does not exist both get `400 invalid_request`, as does one whose account's deletion begins while the request runs; a token of an account whose deletion is already pending gets `401`. It is rate limited per IP, ten a minute. Profile create, the new route and sign-up's `/register/begin` refuse a display name over 100 characters with `422`, and one that holds a hidden or control character, stacks eight or more marks on a letter or shows nothing with `400`, and store it trimmed, with none for a name of spaces.
  - `@osn/client`: `updateProfile(profileId, { displayName })` on the auth service, and on `useAuth()`, which writes the answer into `profiles()` in place, keeping the cap; a list that was out when a rename landed is listed again rather than shown. `DISPLAY_NAME_MAX_LENGTH` is the bound.
  - `@musubi/social`: "Edit name" on Settings' Profile tab changes the display name in place; the new name shows at once in the card, the account menu and the profile list.
  - `@shared/observability`: `ProfileCrudAction` gains `"update"` and `AuthRateLimitedEndpoint` gains `"profile_update"`.
  - `@tools/lab`: the auth-ui stories' auth values carry `updateProfile`.

- Updated dependencies [1619320]
  - @osn/client@5.1.0
  - @osn/auth-ui@7.7.7

## 0.3.118

### Patch Changes

- 4ece96a: `cire/ui/Button` gains a story per press state, each button captioned with its computed `scale` as you press it, on the desk or touch step: at rest (every variant, live), held (every variant beside itself at 0.97), disabled, aria-disabled, busy and reduced motion.

## 0.3.117

### Patch Changes

- a701bf3: An account at its profile cap is no longer offered "Add a profile".

  - `@osn/api`: `GET /profiles/list` answers `maxProfiles`, the most profiles the account may hold (`accounts.maxProfiles`), beside `profiles`.
  - `@osn/client`: `listProfiles()` now resolves to a `ProfileList`, `{ profiles, maxProfiles }`, where it resolved to the array; `maxProfiles` is `null` when the answer names none. `useAuth()` gains `maxProfiles()`, the cap the list on screen came with.
  - `@musubi/social`: at the cap, the account menu's "Add a profile" gives way to a row that cannot be chosen, and Settings' button to a line, both saying "You've reached this account's limit of N profiles."
  - `@tools/lab`: the auth-ui stories' auth values carry `maxProfiles`.

- Updated dependencies [a701bf3]
  - @osn/client@5.0.0
  - @osn/auth-ui@7.7.6

## 0.3.116

### Patch Changes

- @osn/auth-ui@7.7.5

## 0.3.115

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
  - @shared/color@0.3.8
  - @shared/design-tokens@0.12.1
  - @shared/ui@0.24.1

## 0.3.114

### Patch Changes

- cb59a35: The Security tab of Settings dates each session by when its device signed in and when it was last used: "Signed in 3 days ago at 9:12 AM", "Last used yesterday at 10:47 PM". The time, in the reader's own clock and without seconds, follows the day words while they name one day; from a week back the day words stand alone ("2 weeks ago"). A session with no recorded use reads "Never used".

  `GET /sessions` returns `signedInAt` in place of `createdAt`: when the device signed in, kept across every renewal (`coalesce(authenticated_at, created_at)`), and lists only unexpired sessions. `@osn/client`'s `SessionSummary` carries the same field. A list without it draws the row's "Last used" line alone. The account export's `sessions` records gain the same `signedInAt`.

- Updated dependencies [cb59a35]
  - @osn/client@4.11.0
  - @osn/auth-ui@7.7.3

## 0.3.113

### Patch Changes

- 943535d: `shared/ui/display` adds `CardPaddings`, a bare card at each padding step captioned with what the browser painted. The Settings stand-in in `settings-bench.tsx` takes `padding="section"` as Musubi's Settings cards do, and its `phone` frame draws the phone's 12px in a window of any width, so the Settings panels' `Phone` stories show the 262px column a 320px screen gets.
- Updated dependencies [943535d]
  - @shared/ui@0.24.0
  - @osn/auth-ui@7.7.2

## 0.3.112

### Patch Changes

- a57ccaa: The prose link story shows the `danger` tone beside `accent` and `muted`.

## 0.3.111

### Patch Changes

- bbff448: Every copy action leads its words with one copy glyph. `@shared/ui` adds `CopyGlyph` (`@shared/ui/ui/copy-glyph`): lucide's `copy` at 14px and a 1.75 stroke, hidden from assistive technology, in the control's own ink or, with `tone="tertiary"`, the resting-icon ink. `@osn/auth-ui`'s two Copy buttons (recovery codes, setup key) lead with it in Musubi's resting-icon ink; pulse's share sheet leads Copy link with it, and its destinations fade their colours without their focus outline. Musubi's browser tests hold the glyph on both Copy buttons; the lab shows it under `shared/ui/display`.
- Updated dependencies [bbff448]
  - @shared/ui@0.23.0
  - @osn/auth-ui@7.7.1

## 0.3.110

### Patch Changes

- Updated dependencies [61cb663]
  - @osn/auth-ui@7.7.0

## 0.3.109

### Patch Changes

- 7bf6464: `shared/ui/overlays/DialogBottomSheet` shows a `Dialog` with `presentation="bottom"`.
- Updated dependencies [7bf6464]
- Updated dependencies [9abc079]
  - @shared/ui@0.22.0
  - @osn/auth-ui@7.6.2

## 0.3.108

### Patch Changes

- 5955efb: The Security tab of Musubi's Settings changes the account's email: `ChangeEmailForm` mounts last, after the sessions. A change reads the sessions and passkeys again, and the Account tab shows the new address, with "Change it in Security." under the field; Handle, Email and Profile ID are named by their labels, and the tab's sign-in note speaks of security, not only passkeys. In `@osn/auth-ui`, `ChangeEmailForm`'s "Send a link" is 40px tall below `md`, its address field takes no spellcheck or capitals, the finishing and done lines take focus as they appear, and the done line draws the address as the wait does, so a long one breaks inside a phone's column. The lab has a story for each state of the form, a long address among them.
- Updated dependencies [5955efb]
  - @osn/auth-ui@7.6.1

## 0.3.107

### Patch Changes

- ea8ff23: Every step-up sheet says why it asks: `StepUpDialog`'s props now require a `reason` or a `warning` (`StepUpCause`), so a host that gives neither does not compile, and an empty `warning` leaves the `reason` as the line. In Musubi, removing a member from an organisation asks first in a confirmation sheet, "Remove {name} from {organisation}?", with a red Remove, and the organisation page's Edit, Delete and Remove each act on the organisation they opened on. The lab's step-up stories each give the sheet its line.
- Updated dependencies [ea8ff23]
  - @osn/auth-ui@7.6.0

## 0.3.106

### Patch Changes

- Updated dependencies [9ea027f]
  - @osn/auth-ui@7.5.1

## 0.3.105

### Patch Changes

- db00a32: - `@shared/ui`: `NoticeAction`, from `@shared/ui/ui/notice`, is the underlined button that ends a notice's line ("Try again", "Lost your passkey?"). It keeps the line's ink, is underlined at rest and set at 500, draws `Button`'s focus ring, and is `type="button"`.
  - `@osn/auth-ui`: `InlineAction` and its `./InlineAction` export are gone; `SignIn` and `LoadFailed` draw `NoticeAction`. `LoadFailed` is exported as `./LoadFailed` and takes `retrying`, which takes Try again away while a retry is out; a Try again pressed with focus on it leaves focus on the line meanwhile, and gets it back if the retry fails.
  - `@musubi/social`: the profile list's failed-load line is `@osn/auth-ui`'s `LoadFailed`, the Security views' line; what it says does not change. `PageErrorBoundary`, the account-deletion screens and `/confirm/:requestId` draw `NoticeAction`; nothing changes on screen.
  - `@tools/lab`: the `NoticeActions` story in `shared/ui/feedback`, and `NoticeAction` on the overview.
- Updated dependencies [db00a32]
  - @shared/ui@0.21.0
  - @osn/auth-ui@7.5.0

## 0.3.104

### Patch Changes

- bb0450c: The Security tab of Settings lists the account's sessions after Recovery codes. This device's row is tagged "This device" and has no Sign out; another device's Sign out acts at once on the handle its row was drawn with; "Sign out everywhere else" asks first in a confirm sheet instead of the browser's dialog. The list reads through Musubi's page cache, and a passkey added or removed on the tab reads it again.

  The security-event banner gives every kind of event osn-api records a headline of its own, in plain words, links to the host's security settings (`securityHref`), and keeps on show any event an acknowledgement left. `@osn/client` lists every security-event kind (`SECURITY_EVENT_KIND_VALUES`), held equal to `@shared/observability`'s by a contract test, and `logout()` resolves whether osn-api cleared the session.

  The account menu says "Sign out", and signing out says how it went in one toast. The recovery-codes notice email points at Settings, under Security.

- Updated dependencies [bb0450c]
  - @osn/auth-ui@7.4.0
  - @osn/client@4.10.0

## 0.3.103

### Patch Changes

- Updated dependencies [9103e4a]
  - @osn/auth-ui@7.3.1

## 0.3.102

### Patch Changes

- 6854ddf: Passkeys in Settings: the last passkey's Remove is disabled and described by "You can't remove your last passkey." under the list; Rename opens a field focused on the name, selected, where Enter saves and Escape cancels; adding, renaming and removing a passkey each end in a success toast; dates show the day, and "Last used" is relative ("3 days ago", "Never used"); an account with none says so. A new passkey's default name comes from the device that added it ("Safari on iOS", "Security key", "Phone or tablet"), numbered when the account already holds it ("Chrome on Windows #2"). A passkey's transports are stored and read back only as a list of strings.
- Updated dependencies [6854ddf]
  - @osn/auth-ui@7.3.0

## 0.3.101

### Patch Changes

- Updated dependencies [549793f]
  - @osn/auth-ui@7.2.0

## 0.3.100

### Patch Changes

- 2d39e84: Recovery codes in Musubi's Settings ask before they are lost. While new codes are on their way or on screen and not ticked as saved, a link, a Settings tab, Back and Forward each ask "Leave without saving your codes?" first, in a sheet that says the old codes have already stopped working; Cancel, Escape and a press outside keep the codes and the address, and Leave goes on once the sheet has slid away. A move made while Generate's request is out waits for the codes, then asks. `RecoveryCodesView` takes `onUnsavedChange`, handing its host the question (`UnsavedCodes.askToLeave`, exported), which Musubi's `SettingsPage` asks from the router's `useBeforeLeave`; the view guards a reload or a closed tab itself, listening for `beforeunload` only while codes are unsaved, and listens for neither `hashchange` nor `popstate`. Codes sit one to a line, in one column below `md` and two from it, and are not offered for translation. Copy says "Copied" in a live region on a line held under it, so nothing moves, and a refused clipboard write says so in a line of its own that goes with the codes. A warning shows when three or fewer codes are left, and again when none are. The view draws its own "Recovery codes" heading and one intro, so Musubi draws neither; Generate and Done sit at their own width, Generate filled only when the count says the account has no codes and `secondary` otherwise; focus goes to the heading as new codes draw and after Done; "Generate a new set?" says the step-up confirms it's you, not your passkey, and reads its line on Cancel. Musubi's recovery-code prompt keeps quiet on every Settings tab and goes for the page once a set is saved there. The lab adds the running-low and used-up stories.
- Updated dependencies [2d39e84]
  - @osn/auth-ui@7.1.0

## 0.3.99

### Patch Changes

- Updated dependencies [df4fda0]
  - @osn/client@4.9.1
  - @osn/auth-ui@7.0.2

## 0.3.98

### Patch Changes

- a4ca4f7: `POST /login/recovery/end` ends a restricted session by its own access token: it deletes the restricted sessions of the family the token's `osn_sid` names, live or renewed since, and clears the session cookie and its marker only when the cookie names that family. It answers 204 whatever it finds, and has its own per-IP limit of 10 a minute. `@osn/client`'s `RecoveryClient` gains `endRecoverySession({ accessToken })`. `RecoveryLoginForm` sends it whenever it lets a held session go without a passkey: Leave, Start again, the timed-out screen, the form unmounting, and a recovery answer that lands after the form has gone. `@shared/observability` adds the `recovery_end` rate-limited endpoint, the `end_recovery` session action and `RecoverySessionEndResult`, counted as `osn.auth.recovery.session_end`. The lab's recovery stubs carry the new method.
- Updated dependencies [a4ca4f7]
  - @osn/client@4.9.0
  - @osn/auth-ui@7.0.1

## 0.3.97

### Patch Changes

- Updated dependencies [0e4f0ca]
  - @osn/auth-ui@7.0.0

## 0.3.96

### Patch Changes

- d78c16f: Musubi's sign-in and recovery sign-in clear an error line as the person types and at every change of view, and put focus in each new view's first field, its action where it has none, or its heading. Back on the recovery chooser returns focus to the way that was left. The chooser makes "Email me a link" its action, with the authenticator and the recovery code above it. The recovery-code field takes the code face and asks phones not to capitalise it. A refused recovery code is emptied, and so are the authenticator's boxes after a refusal or a check that got no answer; a refusal that lands after an emailed link's poll has moved the form on draws nothing. While `RecoveryLoginForm` holds a recovery session, Cancel asks "Leave without a passkey?" first, and Leave lets the session go without posting `/logout`, which ends whatever session the browser's cookie names. However the form goes while it waits on an emailed link, the wait goes with it, in the tab's storage too; a reload still resumes it. `SignIn` and `RecoveryLoginForm` take `onHoldChange` (its `RecoveryHold` type is exported), which Musubi uses to refuse Escape, a press outside and a drag meanwhile, running the same Cancel on Escape and a press. `/authorize` hides "No account yet? Create one" meanwhile. Once a passkey is added, recovery and `Register` both read "Passkey added", "You're not signed in yet. Sign in with your new passkey to finish.", and sign-in opens with the identifier the recovery was granted for, focus on Continue. Whenever the passkey form comes back with the identifier filled in, Continue takes focus, or the verification challenge holds it until Continue can; a token that expires under Continue hands focus to the challenge and back, and the form's token goes when the form does. `SignIn`, `Register` and the recovery chooser say in plain words when a browser cannot use passkeys. `CheckEmailView` takes `linkLimit`, and recovery's wait states "We can send up to 3 links for this request." from the first moment; the lab's recovery stories show it. `DialogActions` and `ViewStep` take `cancelDescribedBy`.
- Updated dependencies [d78c16f]
  - @osn/auth-ui@6.7.0

## 0.3.95

### Patch Changes

- Updated dependencies [92a3716]
  - @osn/client@4.8.1
  - @osn/auth-ui@6.6.2

## 0.3.94

### Patch Changes

- b378067: The lab lists the new menu-row radius role, `--ui-radius-menu-row`, in the radius gallery, gives cire's subtree the role's fallback, and adds `shared/ui/overlays/MenuRowCorner`: an open default menu above a drawn `Checkbox`, its control lending the role 8px or nothing, with both corners read back from the page.
- 065e215: The lab's `MenuItems` story says its rows take Musubi's 8px menu-row corner, since the lab loads Musubi's stylesheet, where pulse's rows keep its 6px small corner.
- Updated dependencies [b378067]
  - @shared/design-tokens@0.12.0
  - @shared/ui@0.20.2
  - @osn/auth-ui@6.6.1

## 0.3.93

### Patch Changes

- e393eb0: Musubi's sign-up keeps what was typed across a closed dialog or a reload, says under the handle what typing does to it, refuses a date of birth in the future or more than 120 years ago with a line saying so, and holds Send for a minute after a rate limit, counting down. The passkey step names the handle the account was made under, comes back after a reload or a closed tab while the account's session lasts, and ends on a screen with a heading, a line and one action when that session has gone: Sign in, or Sign in with your new passkey once the passkey is in. `Register` takes `onSignIn` and `SignIn` takes `onCreateAccount`, and Musubi's dialogs link to each other with them, the second opening once the first has closed. `CreateProfileForm`'s handle field shows the same hint and too-long line as `Register`'s, from `@osn/auth-ui/handle-copy`. `SignIn` removes the sign-up draft and the passkey-step marker once its session is published, on every host, and `forgetEnrolling(profileId)` removes the marker only when it names that account.
- Updated dependencies [e393eb0]
- Updated dependencies [e393eb0]
  - @osn/auth-ui@6.6.0
  - @osn/client@4.8.0

## 0.3.92

### Patch Changes

- Updated dependencies [cd4349b]
  - @osn/auth-ui@6.5.11

## 0.3.91

### Patch Changes

- Updated dependencies [b8fc725]
  - @osn/client@4.7.0
  - @osn/auth-ui@6.5.10

## 0.3.90

### Patch Changes

- Updated dependencies [9aab460]
  - @shared/ui@0.20.1
  - @osn/auth-ui@6.5.9

## 0.3.89

### Patch Changes

- ca94e62: A `Dialog` sheet below `md` can be dragged down by its title row, or by its body once scrolled to the top, to close it. It follows the finger, its scrim fading with it; let go past a quarter of its height or after a flick it closes through `onOpenChange(false)` on a no-bounce spring started at the finger's speed, and otherwise springs back. Under reduced motion it still follows the finger and fades once let go. `DialogContent` takes `dismissible`, which refuses the drag, Escape and a press outside while false; the step-up sheet, the profile switcher and the delete-organisation confirmation pass it while their call runs. The rubber band and the spring move to `@shared/ui/lib/spring`. The lab gains a `DialogSheetDrag` story.
- Updated dependencies [ca94e62]
  - @shared/ui@0.20.0
  - @osn/auth-ui@6.5.8

## 0.3.88

### Patch Changes

- c266b7f: Removing an app's data takes a passkey. `pulse_app_delete` and `zap_app_delete` at `/internal/step-up/verify`, and `cire_app_delete` at `POST /step-up/requests/:id/confirm`, now admit a passkey step-up alone (`appDeleteAllowedAmr`, fixed in `context.ts`), and a passkey added by an emailed link, an authenticator code or recovery only once it is 72 hours old. The confirm route answers a passkey inside that hold `403 { error: "passkey_held", hold_ends_at }`; `createAppStepUpClient().confirm` resolves it as `{ status: "held", holdEndsAt }`.

  `StepUpDialog` offers the passkey alone for the three purposes. Musubi's confirm page always tells a person with no such passkey to add one in Settings and start again from the app in 3 days, and names the day and time a held passkey's hold ends.

  Every passkey enrolled from a restricted recovery session is stamped `recovery`, and so is an account's first passkey enrolled within 72 hours of any recovery, so it waits out the same hold; a first passkey from sign-up stays `webauthn`.

  `osn.auth.step_up.verified` gains a bounded `purpose` attribute, and `osn.auth.recovery.cooldown` an `app_delete_refused` outcome.

  The lab's `osn/auth-ui/StepUpDialog/AppDataRemoval` story shows the sheet for removing an app's data, and the playground offers `cire_app_delete`.

- Updated dependencies [c266b7f]
  - @osn/client@4.6.0
  - @osn/auth-ui@6.5.7

## 0.3.87

### Patch Changes

- Updated dependencies [91b32ae]
  - @osn/client@4.5.0
  - @osn/auth-ui@6.5.6

## 0.3.86

### Patch Changes

- Updated dependencies [80aa052]
  - @osn/client@4.4.1
  - @osn/auth-ui@6.5.5

## 0.3.85

### Patch Changes

- Updated dependencies [0edd50f]
  - @osn/auth-ui@6.5.4

## 0.3.84

### Patch Changes

- Updated dependencies [c4bd23e]
  - @shared/ui@0.19.1
  - @osn/auth-ui@6.5.3

## 0.3.83

### Patch Changes

- 057f124: A long `Dialog` keeps its title in view. The panel, sheet or card, is capped at 85% of the window at every width and scrolls; `DialogHeader` sticks to its top with no line under it, and a 16px fade from `--ui-surface` comes in under it over the first 16px of scroll on a CSS scroll timeline, the same under reduced motion, since it moves nothing. A browser without scroll timelines keeps the hairline. The panel's scroll padding follows the header's height, so a field reached with Shift+Tab arrives with its label clear of the header and the fade; a header taller than a third of the panel stops sticking; and focus the trap wraps onto a control out of view scrolls the panel to show it. Pulse's guest list takes the shared cap in place of its own. `tokens.css` adds `scroll-edge-timeline` and `scroll-edge-fade`. Musubi, `@osn/auth-ui` and pulse record it in their `DESIGN.md`; the lab adds a `DialogScrollEdge` story.
- Updated dependencies [057f124]
  - @shared/ui@0.19.0
  - @shared/design-tokens@0.11.0
  - @osn/auth-ui@6.5.2

## 0.3.82

### Patch Changes

- Updated dependencies [9c94043]
  - @osn/client@4.4.0
  - @osn/auth-ui@6.5.1

## 0.3.81

### Patch Changes

- 6612006: The operator record has two mailboxes, `privacyEmail` and `supportEmail`, in place of `contactEmail`, names New South Wales as the governing law, and drops `merchantOfRecord` and `accountDataRetention`. `IDENTITY_FIELD_NAMES` lists the fields every page's draft banner covers. Musubi's and Pulse's terms add a minimum age of 13 (or the higher age a country sets), an AUD 100 liability cap and New South Wales courts, and point at the account terms without saying when a reader accepted them. Musubi's privacy notice says what the sign-up date-of-birth check and the email-verification lookup send, and who sends it. Pulse's pages call the reader's account a Musubi account. The Musubi site's notice says the site serves its own fonts, and its terms say the source code is ours. `Register` takes a required `legal` prop (`termsHref`, `privacyHref`), and its details step says "By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice.", each linked to the host's page in a tab of its own; Musubi passes `/terms` and `/privacy`.
- Updated dependencies [6612006]
  - @osn/auth-ui@6.5.0

## 0.3.80

### Patch Changes

- Updated dependencies [5742a4e]
  - @osn/client@4.3.0
  - @osn/auth-ui@6.4.1

## 0.3.79

### Patch Changes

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

- Updated dependencies [db8c428]
- Updated dependencies [db8c428]
  - @shared/ui@0.18.0
  - @osn/auth-ui@6.4.0
  - @osn/client@4.2.0
  - @shared/design-tokens@0.10.0

## 0.3.78

### Patch Changes

- Updated dependencies [d0e0687]
  - @osn/auth-ui@6.3.0

## 0.3.77

### Patch Changes

- 0789495: The cire button story's `bar` icon specimen is named "Add household", a
  control that still draws that look, rather than the RSVP download, which is
  now a labelled pill.
- b49154c: The `SegmentedTabs` story sets the portals' new `--glass-ring`, so its light panel shows the chosen glass's readable-gold ring at 80% as the portals draw it.

## 0.3.76

### Patch Changes

- f040da3: Tests only: cases that a kept sibling already fails on are removed, each checked by breaking the source and watching both fail. Toast and dev-urls gain one case each, and four Toaster cases move to fake timers so they can fail on what they name.
- Updated dependencies [f040da3]
  - @shared/design-tokens@0.9.1
  - @shared/color@0.3.7
  - @shared/ui@0.17.1
  - @osn/auth-ui@6.2.4

## 0.3.75

### Patch Changes

- Updated dependencies [3ba8aa7]
  - @osn/auth-ui@6.2.3

## 0.3.74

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

## 0.3.73

### Patch Changes

- 4905950: Install the third-party `modern-web-guidance` skill from `GoogleChrome/modern-web-guidance`, pinned to its upstream commit, route UI work to it from the design-system skill and the designer agent, and keep its guide text out of the lint run.

## 0.3.72

### Patch Changes

- Updated dependencies [7b90b0c]
  - @shared/ui@0.17.1
  - @osn/auth-ui@6.2.1

## 0.3.71

### Patch Changes

- Updated dependencies [721b0f7]
  - @osn/auth-ui@6.2.0

## 0.3.70

### Patch Changes

- Updated dependencies [4deee2c]
  - @osn/client@4.1.1
  - @osn/auth-ui@6.1.5

## 0.3.69

### Patch Changes

- da04fab: A `Dialog` sheet slides. Below `md`, `DialogContent presentation="sheet"` rises from its own height below the bottom edge over `--ui-dur-slow` and falls back over `--ui-dur-base`, both on the new `--ui-ease-sheet` token (`cubic-bezier(0.32, 0.72, 0, 1)`), at full opacity and unscaled, with its scrim fading on the same pace; closed part-way up or reopened part-way down it turns round from where it is. It moves by CSS transitions through two new utilities, `animate-sheet-in` and `animate-sheet-out`, beside two keyframes that move nothing and tell Kobalte how long to keep a closing sheet mounted. Under reduced motion it does not slide: it fades in and out with its scrim, in place, on the same pace and curve, with no transform on any frame; a new `sheet-hidden` utility holds where a sheet starts and ends, its own height below the edge or, under reduced motion, in place and transparent. At `md` and up, and with `presentation="centred"`, nothing changes. `DialogOverlay` takes the same optional `presentation`. Every sheet changes with it: Musubi's dialogs below `md`, `@osn/auth-ui`'s step-up, "Generate a new set?" and "Create a new profile", and pulse's share sheet. Musubi's, pulse's and `@osn/auth-ui`'s design documents say so; the lab adds a `DialogSheetSlide` story and lists the new curve.
- Updated dependencies [da04fab]
  - @shared/design-tokens@0.9.0
  - @shared/ui@0.17.0
  - @osn/auth-ui@6.1.4

## 0.3.68

### Patch Changes

- Updated dependencies [582649a]
  - @osn/client@4.1.0
  - @osn/auth-ui@6.1.3

## 0.3.67

### Patch Changes

- Updated dependencies [9172b9c]
  - @osn/client@4.0.1
  - @osn/auth-ui@6.1.2

## 0.3.66

### Patch Changes

- Updated dependencies [3437d4a]
- Updated dependencies [3437d4a]
  - @osn/auth-ui@6.1.1
  - @osn/client@4.0.0

## 0.3.65

### Patch Changes

- Updated dependencies [0d8f467]
  - @osn/client@3.5.0
  - @osn/auth-ui@6.1.0

## 0.3.64

### Patch Changes

- fe8f780: `osn/auth-ui/StepUpDialog/CodeNoAnswer` shows the step-up sheet after a code check that got no answer: empty code boxes, not marked invalid, under the line that asks for a new code.
- Updated dependencies [fe8f780]
- Updated dependencies [fe8f780]
  - @osn/client@3.4.2
  - @osn/auth-ui@6.0.2

## 0.3.63

### Patch Changes

- ed7813d: `Button` presses: while a pointer or a held Space presses it, it scales to 0.97 over `--ui-dur-fast` on `--ui-ease-out` and eases back when let go, in every app that draws it (Musubi, `@osn/auth-ui`'s views, pulse). It sets `scale`, so a call site's `transform` stays. No press while disabled, busy or `aria-disabled`, at `size="inline"`, or under `prefers-reduced-motion: reduce`. The colour fade keeps Tailwind's 150ms and curve. Musubi's and `@osn/auth-ui`'s `DESIGN.md` name the press beside the orb, and the lab's `shared/ui/Button` gains a `Press` story.
- Updated dependencies [ed7813d]
  - @shared/ui@0.16.0
  - @osn/auth-ui@6.0.1

## 0.3.62

### Patch Changes

- 123bb37: Every dialog `@osn/auth-ui` and Musubi draw has one shape: the title alone in the header, centred; the body; then a footer with Cancel (`secondary`) first, beside the step's one action, both `sm` and 40px tall below `md`. The step-up sheet says one line under its title naming the cause ("To generate recovery codes, confirm it's you."), and drops "Re-authenticate…" and "This action needs a fresh authentication. Choose a method below."

  Breaking, in `@osn/auth-ui`: `AuthHeader` with `host="dialog"` takes no `onCancel`, `cancelLabel` or `cancelDisabled` (a page header still does). `SignIn` with `host="dialog"` requires `onCancel` and takes no `cancelLabel`; `Register` with `host="dialog"` takes no `cancelLabel`. `RecoveryLoginForm` takes a required `host`, and `onDismiss` (the dialog's Cancel) with `host="dialog"`. `StepUpDialog`'s `reason` is the whole line it prints ("To change your email, confirm it's you."); with a `warning`, the warning is the one line. `CreateProfileForm` draws its own padded body and a dialog footer (Cancel, then Create profile): mount it straight inside a `DialogContent`, with no padding of your own.

  New: `DialogActions` (`@osn/auth-ui/DialogActions` and the barrel), every dialog's footer — Cancel first, then the step's one action, both `sm`, wrapping rather than scrolling sideways — for a host's own dialogs.

  - `SignIn`, `Register` and `RecoveryLoginForm` lay out each step through an internal `ViewStep`: in a dialog, the body with its ways back as centred links at its foot ("Lost your passkey?" under the field, recovery's "Back"), then the footer (none on a done line); on a page, the action spans the column with its links under it, so `/authorize`'s sign-in and create-account views look as they did. Recovery's "Back" buttons are links, and its chooser lists "Use a recovery code" after the factors that end in a passkey.
  - The step-up sheet opens with focus on "Use passkey", now the footer's action; the other factors sit above it. "Generate a new set?" and "Create a new profile" take the same header and footer.
  - Every view that opens the step-up sheet passes its line: adding a passkey, renaming one (by its current name), adding an authenticator app, generating recovery codes, acknowledging alerts and changing the email.

  - The recovery form's Cancel on the emailed link's wait ends the wait in this tab, as Back does, and a recovery that answers after the form has gone starts no session refresh.

  Musubi: the profile switcher, the remove-friend dialog and the create and edit organisation dialogs take `AuthHeader` and `DialogActions`, so their titles are centred and their footers match the auth views'; the switcher gains a footer Cancel after its rows, held with Escape and a press outside while a switch runs. The sign-in and create-account dialogs open with focus on the dialog itself, so no phone keyboard rises over the sheet. The lab's `AuthHeader`, `SignIn` and step-up stories show the new layout.

- Updated dependencies [123bb37]
  - @osn/auth-ui@6.0.0

## 0.3.61

### Patch Changes

- 12bb72c: `@osn/auth-ui`: three states where a person signing up could get stuck now have a way forward. `CheckEmailView` takes `productName` and, for sign-up and recovery, says above Resend once its first wait ends to look in the junk or spam folder for an email about the product; `Register` passes its `productName`, and `RecoveryLoginForm` takes one, which `SignIn` passes. `ConfirmLinkPage` states each flow's wrong-number lockout as fixed copy under its instruction and on every expired page, from `LINK_LOCKOUT` (`src/link-lockout.ts`), which a new `repo` test project (`test:repo`) holds to osn-api's constants; `showLockoutRule={false}` leaves it out where the host cannot tell the flow. `TurnstileWidget` names the causes of a challenge that cannot load and offers Try again, which loads the script afresh where it failed and renders the challenge again; a load unfinished 15 seconds after it started counts as failed; a host may add an `alternative` sentence (`SignIn` and `RecoveryLoginForm` name the recovery code); the package exports a `./TurnstileWidget` subpath. `@musubi/social`'s `/verify/:requestId` placeholder holds the taller ready card (590px below `md`, 560px from it), and a link whose id names no flow states no lockout rule. `@tools/lab` adds the TurnstileWidget stories and shows the new copy in the CheckEmailView and ConfirmLinkPage stories.
- Updated dependencies [12bb72c]
  - @osn/auth-ui@5.0.1

## 0.3.60

### Patch Changes

- cae963a: Every `@osn/auth-ui` view now paints with the `ui-*` contract alone, so it renders the same in any app that maps the contract: colours, type steps, weights up to 500 and radii, held by a new `token-contract.test.ts`. Breaking: `ProfileSwitcher` and its export are gone (no app used it; Musubi has its own switcher), `SignIn` and `Register` take a required `host` (`"dialog"` or `"page"`) and an optional `cancelLabel`. With `passkeyOnly`, a step-up sheet that carries a `warning` now waits for a factor press instead of starting the passkey prompt.

  - `SignIn` and `Register` head themselves with `AuthHeader`, so a dialog is named by the view's title ("Sign in to Musubi", "Create your Musubi account"); on a page they draw no frame and no side padding.
  - Settings rows are nested `Card`s (8px corners, 16px inside), drawn by one internal `SettingsRow` in all three panels, with the dates on two lines and the actions under the words below `md`, 40px tall; each action is named by its item ("Remove Work laptop", "Sign out Safari on iOS"). Each panel's own action ("Add a passkey", "Add an authenticator app", "Sign out everywhere else") is 40px tall below `md` too. Each list's placeholder is as tall as the row that replaces it at every width.
  - Removing a passkey or the authenticator app asks in the step-up sheet, titled "Remove {name}?" with its warning, instead of the browser's `confirm()`.
  - "Generate a new set?" and "Create a new profile" open as bottom sheets on phones, dismissed by a `secondary` Cancel. The codes sit in a muted well, and "I've saved these codes" is the drawn checkbox in a 44px row.
  - A failed recovery-code status read shows the failed-load line with Try again, and still asks before a rotation; an account with no codes gets a warn notice instead of red text. Blockers (no WebAuthn) are info notices.
  - One set of words for each action: "Add a passkey", "Remove", "Sign out" for one session, "Email me a link" in the step-up sheet, "Use your authenticator app", "Email or @handle", "Waiting for your passkey…". The glossary is `osn/auth-ui/DESIGN.md` §10.

  Musubi: the sign-in and create-account dialogs are named by their views. `/authorize` drops the frame around the sign-in panel, sets the app's name at the display step over the panel's 14px heading, and calls the create-account view's Cancel "Sign in instead"; its loading placeholder takes the new shape. `ResponsiveSkeleton` takes a width and a placement class, and both that placeholder and Settings' Security fallback draw with it; the fallback's head is 40px tall below `md`, as the panel's is. Settings → Security's "Recovery codes" heading is at the title step. The lab gets stories for `SignIn` and `Register` in both hosts and for each Settings panel.

- cb7cf9a: `osn/auth-ui/AuthHeader` stories: the title row in the real sheet and on `/authorize`'s column, with and without Cancel, disabled, a long title, both hosts on one sheet, a 320px `Phone` frame and a playground. Each dialog story reads the dialog's accessible name from the page.
- 8097327: The lab depends on `@osn/client` and gains `osn/auth-ui/SignIn`: `Default`, the sign-in view a signed-out person sees in musubi's "Sign in" dialog at `md` and up, and `Phone`, the same view in the 320px sheet musubi opens below `md`. Both frames are unpadded, as musubi's dialog is, and `SignIn` gets every client musubi passes it, so "Lost your passkey?" opens the same recovery chooser. It is the first `@osn/auth-ui` story that calls `useAuth`, and follows §Stories for auth and cire components: a fixed signed-out value through `AuthContext.Provider`, and stub clients whose calls never answer.
- 008ca7c: `osn/auth-ui/StepUpDialog` stories: the real step-up sheet in every state, a 320px `Phone` frame and a playground. A story that cannot find a button it presses says so on the page.
- Updated dependencies [8097327]
- Updated dependencies [cb7cf9a]
- Updated dependencies [008ca7c]
- Updated dependencies [cae963a]
  - @osn/auth-ui@5.0.0

## 0.3.59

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

## 0.3.58

### Patch Changes

- 45c409b: `@osn/api` answers the tab that began a sign-up, recovery or email change alike whatever the link's reader does: a decline, a wrong number, or a right one the account's lockout refuses ends the request (`declined` or `ended`) and keeps it until its expiry, its poll answering `pending` with the number and its Resend `sent` with nothing mailed, as for an address nobody was mailed; wrong link secrets there no longer end the request, and every one past the fifth is refused unread. A begin's first sign-up link counts against a per-mailbox restart window (ten an hour, `registration_restart`) when the begin carried `previous` or a sign-up to the mailbox was declined in the hour before; a plain first begin always mails. Step-up writes a `step_up_link_declined` security event on a decline and a `step_up_link_lockout` event when wrong numbers lock its links, with the `osn.auth.step_up.lockout` counter. Recovery's per-address link allowance keys an IPv6 client by its /64. `@shared/rate-limit` adds `clientNetwork`. `@shared/observability` adds the two event kinds. `@osn/auth-ui`'s waiting screen's way back reads "Start again" from the first moment, the link page's refusal and "Cancelled" copy sends a sign-up, recovery or email change back to it, and the security banner names a turned-down step-up request; `@osn/client` knows the kind. `@musubi/social`'s layout test and `@tools/lab`'s story name "Start again".
- Updated dependencies [45c409b]
  - @osn/auth-ui@4.6.0

## 0.3.57

### Patch Changes

- @osn/auth-ui@4.5.6

## 0.3.56

### Patch Changes

- Updated dependencies [6dd5ff4]
  - @shared/ui@0.15.2
  - @osn/auth-ui@4.5.5

## 0.3.55

### Patch Changes

- add334b: The cire stories for `MessageThread`, `PersonAvatar` and `Wordmark` set cire's
  `--ease-out` to `cubic-bezier(0.23, 1, 0.32, 1)`, the curve the cire apps run.

## 0.3.54

### Patch Changes

- @osn/auth-ui@4.5.4

## 0.3.53

### Patch Changes

- a6a57fc: The `SegmentedTabs` stories set the portals' `--ease-glide` on their panels, in the `cubic-bezier` form the portals fall back to, so the glass glides in the lab on the portals' curve. It runs at the touch pace, 320ms, even with a mouse, where the portals take 200ms.

## 0.3.52

### Patch Changes

- 2035748: The design system's `Motion` story names `ease-exit`, the curve an overlay leaves on, in its introduction; its grid shows the new token beside the other easings.
- Updated dependencies [2035748]
- Updated dependencies [2035748]
  - @shared/design-tokens@0.7.0
  - @shared/ui@0.15.1
  - @osn/auth-ui@4.5.3

## 0.3.51

### Patch Changes

- 9a86d64: A `CardTitleWeights` story in `shared/ui/display`: one card that unsets the title weight token, so it draws the 600 fallback whatever the lab's stylesheet maps, beside one with the token at 500, each captioned with the weight the browser computed.
- e275448: The lab imports Musubi's stylesheet, so its stories now draw shared titles at 14px and 500 and overlays with no scale. Stories that show the contract's default keep it: `BadgeWeights`' unmapped column lends `--ui-weight-title: initial`, `DialogStory` also lends `--ui-text-md: initial`, and `cireStyle()` lends `initial` for the title weight and both scale tokens, which cire leaves unmapped, so cire subtrees draw cire's 600 title and 96% pop. The `MenuItems` and type-scale comments say what the lab draws. `tests/cire-mapping.test.ts` fails when Musubi maps a `--ui-*` token that `cireStyle()` neither maps nor lends `initial`, so a cire column never draws Musubi's value.
- Updated dependencies [e275448]
- Updated dependencies [9a86d64]
- Updated dependencies [e275448]
  - @osn/auth-ui@4.5.2
  - @shared/ui@0.15.0

## 0.3.50

### Patch Changes

- 5bc7db4: Two `Dialog` stories in `shared/ui/overlays`: `DialogTitleWeight` sets the title weight token from a control, with an `unmapped` option that shows the 600 fallback, and `DialogFadeOnly` sets both scale tokens to 1, as a card or a sheet. The default `DialogStory` now unsets the title weight and both scale tokens, so it draws the contract's default whatever the lab's stylesheet maps.
- Updated dependencies [5bc7db4]
- Updated dependencies [5684587]
  - @shared/design-tokens@0.6.1
  - @shared/ui@0.14.0
  - @osn/auth-ui@4.5.1

## 0.3.49

### Patch Changes

- Updated dependencies [f052448]
  - @osn/auth-ui@4.5.0

## 0.3.48

### Patch Changes

- Updated dependencies [0821963]
  - @osn/auth-ui@4.4.0

## 0.3.47

### Patch Changes

- ff81047: The lab depends on `@osn/auth-ui` and gains its first stories for it, `osn/auth-ui/CheckEmailView`: waiting before and after the Resend wait, expired, error, every flow, a 320px phone with a long address, the number the page the link opens asks for (at rest, on recovery and step-up, across a resend, and on a phone), and a playground.
- f4c9fea: The lab gains stories for `@osn/auth-ui`'s `ConfirmLinkPage`, `osn/auth-ui/ConfirmLinkPage`: ready with three numbers and with five of six digits, confirming (with the slow line after 10 seconds), confirmed, confirmed with Continue, expired, an error and its retry, declined, opening on a known answer, every flow before and after the tap, three cards on a 320px phone, the typed field ready, confirming, after an error, refused and on a 320px phone, and a playground.
- Updated dependencies [ff81047]
- Updated dependencies [f4c9fea]
- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @osn/auth-ui@4.3.0

## 0.3.46

### Patch Changes

- 989666f: The cire `Disclosure` card story names the growth: a click shows the card grow open as the body fades in. It also says the lab declares neither cire's `--dur-slow` nor its `--ease-out`, so the opening runs on the part's 320ms fallback and the lab's own curve, and the pace is judged in the app.

## 0.3.45

### Patch Changes

- 452ec7b: Every six-digit code is typed into `OtpInput`'s boxes, tied to its error line, and every loading placeholder is `Skeleton`.

  - `@osn/auth-ui`: `StepUpDialog`'s two code steps and `ChangeEmailForm`'s code are a row of `OtpInput` boxes under a span label, in place of a single `Input`; each code step puts focus in box 1 as it opens. Every row of code boxes (`Register`, `RecoveryLoginForm`'s two, `TotpView`, `StepUpDialog`'s two, `ChangeEmailForm`) names its group by its label (`aria-labelledby`; `Register`'s keeps "Verification code") and its error line by `aria-describedby`, on every box. The boxes are marked invalid, with the danger edge, only for a `400` or `422` refusal other than the verification check, so a wait or an outage ties the line without calling the code wrong. After such a refusal sent with Enter, `Register` puts focus back in box 1 when focus is on the page or still in the row, as WebKit can leave it on the disabled box. `PasskeysView`, `SessionsView`, `TotpView` and `RecoveryCodesView` show `Skeleton` while they load, in a region marked `aria-busy`, in place of "Loading…" and a hand-drawn pulse; each reads its resource's `state` before its value, so it never joins a host's `Suspense` boundary or throws a failed read, and `StepUpDialog` reads `GET /totp/status` the same way, so opening a step-up never swaps its host for the host's fallback. `PasskeysView` and `SessionsView` disable their actions while a list they have shown is read again, so a passkey just deleted or a session just revoked cannot be acted on. A passkey's or a session's name wraps inside a word, so a long one keeps the row's actions inside the card on a phone. `TotpView`'s enrolment step drops its border and padding below `md`, and `StepUpDialog` its side padding, so a code row takes the panel's whole column on a phone; a panel's header action wraps under its heading when the two do not fit.
  - `@musubi/social`: Connections, Discover, Organisations, an organisation's head and members, Connected apps, and the fallbacks of Settings' Security and Connected apps tabs and `/authorize`'s sign-in frame draw `Skeleton` in place of "Loading…" lines and `bg-muted/50 animate-pulse` blocks, each in a region marked `aria-busy`, at the height of what replaces it at each width: a row whose buttons grow to the touch height below `md` takes one block per width (`ResponsiveSkeleton`), and each placeholder list takes its list's gap. `/authorize`'s placeholder takes the shape of the half that leads, at the panel's width: sign-up's heading, Cancel and four fields for `reason=create`, sign-in's heading, field, buttons and "Create one" line otherwise, with the heading and the birth date's hint drawn as words so they wrap as the panel's do. Connected apps' lead paragraph moves to the page, so it shows while the section loads, and its empty list is an `EmptyNote`. Connected apps says a failed list in its own line instead of throwing to the page's error boundary, and keeps its rows on screen while it reads them again after a revoke. The Settings Security tab shows each panel's own placeholder rather than its fallback for the whole tab. `DESIGN.md` gains the loading rule, that what replaces a placeholder, an error line and a step that replaces another arrive with no fade, and the code boxes' widths at 320px, and lists no `Badge`, which Musubi does not draw; the token-contract browser test drops its `Badge` case. A new browser test opens the step-up's code step in Settings' Security tab at 320 and 1440px and checks the code row's width and that no button runs past the card, nor with a 64-character passkey name at 320px. Two more hold every loading placeholder's height against what lands at 320 and 1440px (`/authorize`'s at 390 too), with its region the only busy one until then.
  - `@tools/lab`: `SkeletonGrounds` drops the half-strength placeholder Musubi drew by hand.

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

- Updated dependencies [2c2906f]
- Updated dependencies [3424e05]
- Updated dependencies [ae53236]
  - @shared/design-tokens@0.6.0
  - @shared/ui@0.13.0

## 0.3.44

### Patch Changes

- 6f1cacc: Install sixteen third-party motion and interface skills from `emilkowalski/skill`, pinned to their upstream commit, and keep their example source out of the lint run. State the package's motion rules in its `DESIGN.md`.

## 0.3.43

### Patch Changes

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

- Updated dependencies [3abdb2b]
- Updated dependencies [bceeafe]
- Updated dependencies [4ce452e]
  - @shared/ui@0.12.0

## 0.3.42

### Patch Changes

- Updated dependencies [e71aee5]
  - @shared/design-tokens@0.5.0
  - @shared/ui@0.11.1

## 0.3.41

### Patch Changes

- Updated dependencies [f2c7a76]
  - @shared/ui@0.11.1

## 0.3.40

### Patch Changes

- d3fe597: Overlays leave faster and smaller than they arrive, and each motion token says what it is for. `tokens.css` adds `--ui-dur-exit` (80ms), `--ui-scale-enter` (0.96), `--ui-scale-exit` (0.98), `--ui-distance-enter` (24px) and `--ui-distance-exit` (8px), each with a one-line job comment, and `CONTRACT_SCALAR_TOKENS.motion` lists them. `animate-out` runs `--ui-dur-exit`; `zoom-in` and `zoom-out` replace `zoom-in-95` and `zoom-out-95` and read the scale tokens. Under `prefers-reduced-motion: reduce`, `animate-in` and `animate-out` run nothing: the old reduced-motion rule matched no overlay, so `Dialog`, `Popover` and the default `DropdownMenu` still moved.

  In `@shared/ui`, `Dialog`, `Popover` and both `DropdownMenu` looks take their scale from the tokens; `Popover`, `Tooltip` and the default menu grow from their trigger. `Tooltip` opens after 400ms, goes at once with no exit (the pointer can still cross onto it), and a neighbour opened within 300ms of another closing carries `data-instant` and does not animate. `Modal` exits in 150ms by default (was 200ms), sinking 8px to 0.98 rather than 24px, and its backdrop fades out with it. Musubi's `DESIGN.md` names the shared overlay motion; the lab's motion story reads the new duration.

- Updated dependencies [d3fe597]
  - @shared/design-tokens@0.4.0
  - @shared/ui@0.11.0

## 0.3.39

### Patch Changes

- 11685a5: Musubi's stylesheet takes on the base rules its screens were missing. Readable small text (handles, statuses, hints, "Loading…" lines) moves from `text-subtle` to `text-muted-foreground`, and `--subtle` darkens to `#8d8d8d` in light so the icons and ornaments that keep it clear 3:1 on every ground; the contrast contract now holds `--ui-ink-tertiary` without a waiver. Text fields take an 8px corner (`--ui-radius-field`) while buttons stay pills. A bare `border` draws the hairline instead of ink; a bare-bordered field keeps its ink edge. Every element reached from the keyboard gets the house focus outline, the account-menu triggers included, drawn inside the box where a row would clip it (the bottom bar, section tabs, the profile switcher). `transition-ui-colors` replaces `transition-colors`, so the outline lands at once. The theme menu is now `@shared/ui`'s `DropdownMenu` with radio rows, so it matches the account menu and a screen reader hears which theme is on. The current bottom-bar tab draws a bar along its top edge as well as full ink. The legal pages sit on Musubi's type scale: the body through `.prose-legal`, the title, date and draft notice through the scale's own steps. Discover's suggestions are `Card`s; the organisation page's loading blocks and the search fields' "@" sit on the scale. `@osn/auth-ui`'s `DESIGN.md` records how those base rules reach its views in Musubi. The lab drops its copy of `transition-ui-colors`, which it now takes from Musubi's stylesheet, and its radius stories say Musubi's fields are 8px.

## 0.3.38

### Patch Changes

- Updated dependencies [6c81633]
  - @shared/ui@0.10.3

## 0.3.37

### Patch Changes

- Updated dependencies [6dbdb99]
  - @shared/ui@0.10.2

## 0.3.36

### Patch Changes

- 9ff12cf: `cire/ui/SkeletonOutline` stories: bars for a legend line and a sentence that wraps, a framed table's rows with blocks, a glyph and a sortable head drawn as words, a stacked phone row with a switch, each beside the same markup loaded, and a playground with width, motion scale and a loaded switch.

## 0.3.35

### Patch Changes

- 29b6067: The `cire/ui/Button` stories show the `glass` and `bar` variants and the `form` size, and a new "the portals' pills" story sets the portals' two pill tokens beside a panel without them; the corner captions read the 28px icon circle. The portals' pills story draws `bar` at rest, open and at `sm`, beside an open `quiet` row action.
- 40ded7d: A `cire/ui/DietaryPresets` story group: the wrapped pills with two ticked, the phone's scrolling track and nothing ticked, in cire's light and dark mapping.
- 122bc70: `cire/ui/Skeleton`'s in-place story draws the host portal's own sizes: the RSVP table's legend room, head row and 56px rows a hairline apart, and the overview's band over its 344px cards. The row story and the playground's heights are the host's too.

## 0.3.34

### Patch Changes

- 9d3a9a1: The lab gains `cire/ui/Skeleton`: each stand-in in cire's dark and light mapping, captioned with its painted corner and fill; the shapes in place on the RSVP page's view bar and table and in a grid of cards; and a playground with what it stands in for, a height and the pulse's pace.
- 9d2302b: The lab shows `cire/ui/MessageThread`: a thread on the host's page and in the vendor's card, long messages, a tapped time, the info menu, an undelivered message, the empty, loading and failed states, and the reply box, in cire's light and dark mappings.
- Updated dependencies [5be7d49]
  - @shared/ui@0.10.1

## 0.3.33

### Patch Changes

- 7693c74: Add `cire/ui/PersonAvatar` stories: a photo from a drawn fixture, each stand-in, a ringed stack and the account trigger, on both of cire's ramps.
- d32340d: Add `cire/ui/SignInPanel` stories: idle, connecting, each sign-in error line and an unknown marker, each in its card on both of cire's ramps.
- d7f132f: Add `cire/ui/Wordmark` stories: at rest in a mock top bar, live hover and focus with the ring's gap to the divider, and the boot bar's copy laid over the real mark.

## 0.3.32

### Patch Changes

- 770d7c8: `shared/ui/forms` shows every control size, with a disabled select; `InkFields` shows the ink fill on three guest palettes with each face and a textarea; `SelectChevron` shows the chevron at every size, beside a long value and sized to its content.
- a20eead: `cire/ui/FileInput` shows the picker in one story per state — `Empty`, `FileChosen`, `Focused` (rendered with keyboard focus, one theme at a time) and `Disabled` — in cire's light and dark mapping.
- 3507ec6: The overlays stories show one menu holding every kind of row — radio, check, switch, link and disabled — open on load, in the shared default look and in the `accent` variant under cire's mapping, dark and light.
- cb3db28: A `cire/ui/SegmentedTabs` story for each meaning of the glass strip, in cire's dark and light mapping, with icons, icon-only labels, a refused choice, a scrolling strip of counts, and a reply filter whose replies show as their dots beside "All".
- Updated dependencies [770d7c8]
- Updated dependencies [3507ec6]
  - @shared/ui@0.10.0

## 0.3.31

### Patch Changes

- 10289c8: The `cire/ui/Button` States story shows the answer pair unchosen, chosen and chosen while locked, and says the chosen one wears a 2px ring; the Variants story says how an `outline` answers the pointer.
- 9536104: A `cire/ui/Prose link` story: `proseLinkClass` in each tone inside a sentence, wrapping in a narrow paragraph, inside a warn and an accent `Notice`, and its focus ring.
- b88d319: The `cire/ui/Button` stories gain `round`: in the variant grid under Chrome, a Round story at its three sides, disabled at each side, and its pill corner at swatch size.
- d158559: `shared/ui/forms` gains `CheckboxBoxes` and `RadioBoxes`: every state of each part — checked, unchecked, disabled, named only by `aria-label`, a two-line label holding a link, a description and a note, a row and a column of radios — drawn under the lab's mapping and native under cire's, light and dark.
- Updated dependencies [d158559]
  - @shared/ui@0.9.0

## 0.3.30

### Patch Changes

- f0bb687: `cire/ui/Note` lab stories show the note at each size, and a playground, in cire's light and dark mapping.
- 466b521: The cire Card stories lead their cards with `Eyebrow`, the label every cire app now uses.
- db781eb: The feedback stories show every `Chip` tone outlined, the tag treatment, a chip leading with a mark and every combination under cire's two ramps; the playground gains the variant, the treatment and the danger tone.
- f6a7516: The feedback stories show every `Notice` tone at every size, the inline line under a field, the accent tone, the same set under cire's two ramps, and every tone's box with no fill; the playground gains a size control.
- 7dc0fd8: `Chip`'s note on why `danger` is outlined by default gives the reason that still holds and cire's measured figure. The lab's cire mapping draws cire's darker light-theme error red.
- Updated dependencies [7dc0fd8]
- Updated dependencies [db781eb]
- Updated dependencies [f6a7516]
  - @shared/ui@0.8.0

## 0.3.29

### Patch Changes

- 91cdded: The `cire/ui/Card` lab stories show each padding step, each fill and each tone in cire's light and dark mapping, captioned with what the browser painted.
- 18ab625: A `cire/ui/Card` lab story shows the plain, accent, eyebrow and interactive cards in cire's light and dark mapping.
- 80da778: `cire/ui/Disclosure` lab stories show each tone closed and open, a card disclosure holding rows, and a closed disclosure nested in an open one, in cire's light and dark mapping, each captioned with the turn the browser painted on its marker.
- 3b4d071: `cire/ui/Eyebrow` lab stories show both tones and every element the label renders as, in cire's light and dark mapping, captioned with the painted letter-spacing and colour.
- 951b8a1: The lab defines the cire apps' `transition-ui-colors` utility, so a cire app component's story fades its hover colours as the app does.

## 0.3.28

### Patch Changes

- 1b05223: A `cire/ui/Button` story group: every variant at every size inside cire's light and dark mapping, the `disabled`, `aria-disabled` and chosen states, and the corner claims measured from the painted button — the 32px icon circle, the 14px field corner, a caller's corner winning. cire's `--ui-*` mapping moves into `stories/cire-ui/cire-mapping.ts`, which the theming story now reads too.
- 94a7824: The design-system stories show the new `field` radius role: the radius gallery lists it, the role section labels the input `rounded-ui-field`, and the theming story maps cire's soft-shapes radii (pill buttons, 14px fields, 16px cards). The lab depends on `@cire/ui`, so its stories can render cire's components.
- Updated dependencies [94a7824]
  - @shared/design-tokens@0.3.9
  - @shared/ui@0.7.5

## 0.3.27

### Patch Changes

- Updated dependencies [cca20c1]
  - @shared/ui@0.7.4

## 0.3.26

### Patch Changes

- 8f9ffab: Install the third-party `stageshow` skill pinned to its upstream commit, and keep its example source out of the lint run.

## 0.3.25

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.
- Updated dependencies [a471666]
  - @shared/ui@0.7.3

## 0.3.24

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
  - @shared/design-tokens@0.3.8
  - @shared/ui@0.7.2

## 0.3.23

### Patch Changes

- Updated dependencies [1b2c026]
  - @shared/ui@0.7.1

## 0.3.22

### Patch Changes

- f8b31e1: `Table` takes `scroll="page"`: the frame clips sideways instead of scrolling, so a pinned head row sticks to the page under the call site's offset; page mode has no tab stop and no region, and the table names itself. `label` is required in box mode only. `Table` also takes `frame="none"`, `Th` takes `srOnly` for a head kept for assistive technology under a visible copy, and `DropdownMenuItem` types `disabled`. The dropdown menu's content, item, label and separator, and `PopoverContent`, take `SafeProps`, so none accepts `innerHTML`, `innerText` or `textContent`; `DropdownMenuContent` types `onCloseAutoFocus`, and `PopoverContent` `onCloseAutoFocus` and `onInteractOutside`, for a menu or popover opened from a plain button. The lab shows a table scrolling with the page.
- Updated dependencies [f8b31e1]
  - @shared/ui@0.7.0

## 0.3.21

### Patch Changes

- 1798332: The lab's story test fails when a story file imports a stylesheet, which would re-theme every story in the lab. The README and registry comment say where UI-package components' stories live (`src/stories/shared-ui/`, `osn-auth-ui/`, `cire-ui/`), and that a story with its own design language sets the `--ui-*` contract inline on a wrapper instead.

## 0.3.20

### Patch Changes

- 9e9801c: Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The Astro landing sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which checks every `.astro` page and component; `astro` moves to 7.4.2.

## 0.3.19

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/color@0.3.5
  - @shared/design-tokens@0.3.7
  - @shared/ui@0.6.2

## 0.3.18

### Patch Changes

- 18b1291: Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.
- Updated dependencies [18b1291]
  - @shared/ui@0.6.1

## 0.3.17

### Patch Changes

- Updated dependencies [5c0c03e]
  - @shared/ui@0.6.0

## 0.3.16

### Patch Changes

- 5ab88f0: Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.
- Updated dependencies [5ab88f0]
  - @shared/ui@0.5.1

## 0.3.15

### Patch Changes

- 745c4ea: `@shared/ui` gains `Tooltip` (`@shared/ui/ui/tooltip`): a short label that
  explains itself on hover. One `text` string feeds both copies — hidden text
  inside the trigger, which a screen reader reads once, and a panel a mouse user
  sees on hover, which is `aria-hidden` and which the trigger does not point at.
  The trigger is a plain inline-block `<span>`, so it adds no tab stop. The lab
  shows it under shared/ui/overlays.
- Updated dependencies [745c4ea]
  - @shared/ui@0.5.0

## 0.3.14

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @shared/color@0.3.4
  - @shared/design-tokens@0.3.6
  - @shared/ui@0.4.4

## 0.3.13

### Patch Changes

- Updated dependencies [ddece0f]
  - @shared/ui@0.4.3

## 0.3.12

### Patch Changes

- bed407f: Give the lab's headless story render test a 30 s limit, so a loaded CI runner no longer fails it at the 5 s default.

## 0.3.11

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @shared/color@0.3.3
  - @shared/design-tokens@0.3.5
  - @shared/ui@0.4.2

## 0.3.10

### Patch Changes

- Updated dependencies [4aaec17]
  - @shared/color@0.3.2
  - @shared/design-tokens@0.3.4
  - @shared/ui@0.4.1

## 0.3.9

### Patch Changes

- Updated dependencies [e3a0858]
- Updated dependencies [891cf37]
  - @shared/ui@0.4.0

## 0.3.8

### Patch Changes

- Updated dependencies [6ae0a17]
  - @shared/ui@0.3.2

## 0.3.7

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @shared/color@0.3.1
  - @shared/design-tokens@0.3.3
  - @shared/ui@0.3.1

## 0.3.6

### Patch Changes

- 14b3f56: Add `Switch` (`@shared/ui/ui/switch`), an on/off control for a change that
  takes effect at once: a native `<input type="checkbox" role="switch">` inside
  its label. It is controlled, so it shows only the
  value it is given; `readOnly` keeps it focusable and at full contrast for
  someone who may read a setting but not change it, and `busy` holds it
  read-only and announced as busy while a change saves. The lab's form stories show each state.
- Updated dependencies [14b3f56]
  - @shared/ui@0.3.0

## 0.3.5

### Patch Changes

- 4e951c1: Pin the third-party `webgpu-threejs-tsl` skill to the upstream commit it was
  installed from, and check the installed tree against its lock on every pull
  request.

  `skills-lock.json` now records `ref` — commit `af2319bd` of
  `dgreenheck/webgpu-claude-skill`, whose `skills/webgpu-threejs-tsl` folder is
  byte-identical to ours — written by the pinned CLI itself. The install recipe
  in `wiki/conventions/agent-tooling.md` names the CLI version (`skills@1.7.0`),
  a `--before` date that puts the CLI's own dependencies under the same
  three-day soak as `bun install`, and a commit SHA for the source.

  `scripts/check-skills-lock.ts` recomputes the CLI's folder hash, which the CLI
  itself never checks again, and fails on an unpinned entry, a folder edited
  after install, or a folder with no lock entry.

  No file any package ships changes. `@tools/lab` is named because it is the
  surface the skill serves, and the gate requires a changeset because the
  comments in `oxlintrc.json` and `lefthook.yml` change: both said the CLI
  checks the hash on update, which it does not.

## 0.3.4

### Patch Changes

- Updated dependencies [b229bf5]
  - @shared/design-tokens@0.3.2
  - @shared/ui@0.2.4

## 0.3.3

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.
- Updated dependencies [76aa4f6]
  - @shared/design-tokens@0.3.1
  - @shared/ui@0.2.3

## 0.3.2

### Patch Changes

- Updated dependencies [82a106a]
  - @shared/ui@0.2.2

## 0.3.1

### Patch Changes

- Updated dependencies [f3b4cd1]
  - @shared/ui@0.2.1

## 0.3.0

### Minor Changes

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

### Patch Changes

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
  - @shared/color@0.3.0

## 0.2.1

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/ui@0.1.1

## 0.2.0

### Minor Changes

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

### Patch Changes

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
  - @shared/color@0.2.0

## 0.1.24

### Patch Changes

- Updated dependencies [894a26f]
  - @osn/ui@1.13.0

## 0.1.23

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

## 0.1.22

### Patch Changes

- Updated dependencies [2c2f120]
  - @osn/ui@1.11.4

## 0.1.21

### Patch Changes

- 55a8dc6: Vendor the third-party `webgpu-threejs-tsl` skill (`dgreenheck/webgpu-claude-skill`)
  so WebGPU and TSL guidance reaches every agent session working in `@tools/lab`,
  remote and CI included. `npx skills add` puts the text in
  `.agents/skills/webgpu-threejs-tsl/` with a `.claude/skills/webgpu-threejs-tsl`
  symlink to it and a root `skills-lock.json` holding the hash the CLI wrote at
  install time and checks on update.

  No file any package ships changes, so no package is a wholly honest name for
  this; `@tools/lab` is the surface the skill exists to serve, and the gate
  requires a changeset because the commit touches `oxlintrc.json` and
  `lefthook.yml` — two of the files that decide whether a guard runs at all.

  Those two, and three more, keep our tooling out of someone else's text:
  `oxlintrc.json` ignores `.agents` and the symlink path both — oxlint walks
  through the link and reports the same file under its second name — both lefthook
  pre-commit commands exclude `.agents/**`, and `skill-eval.yml`'s quality loop now
  skips a symlinked skill, because a finding we fix in the installed folder
  either stops the next `npx skills update` or is thrown away by it. The same workflow's trigger paths gain `.agents/skills/**`
  and `skills-lock.json`, so an update — which touches nothing under `.claude/` —
  still reaches the review gate. `.github/CODEOWNERS` gains rules for both
  paths again, as it must whenever such a tree exists: it is someone else's
  instructions running with full agent permissions. The changeset allowlist in
  `scripts/changeset-required.sh` never lost its two arms — they were left in
  place and labelled retired — so the change there is to the comments that say
  why they exist, plus a test case per arm.

## 0.1.20

### Patch Changes

- Updated dependencies [98fd9ee]
  - @osn/ui@1.11.3

## 0.1.19

### Patch Changes

- Updated dependencies [f9cffd9]
  - @osn/ui@1.11.2

## 0.1.18

### Patch Changes

- @osn/ui@1.11.1

## 0.1.17

### Patch Changes

- Updated dependencies [4b73ff4]
  - @osn/ui@1.11.0

## 0.1.16

### Patch Changes

- @osn/ui@1.10.12

## 0.1.15

### Patch Changes

- @osn/ui@1.10.11

## 0.1.14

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
  - @osn/ui@1.10.10

## 0.1.13

### Patch Changes

- Updated dependencies [b2b6b70]
  - @osn/ui@1.10.9

## 0.1.12

### Patch Changes

- Updated dependencies [b78deb7]
  - @osn/ui@1.10.8

## 0.1.11

### Patch Changes

- Updated dependencies [e16a48a]
  - @osn/ui@1.10.7

## 0.1.10

### Patch Changes

- @osn/ui@1.10.6

## 0.1.9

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
  - @osn/ui@1.10.5

## 0.1.8

### Patch Changes

- 853367f: Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Every package listed here sits on that chain. Build output is byte-identical.
- Updated dependencies [853367f]
  - @osn/ui@1.10.4

## 0.1.7

### Patch Changes

- @osn/ui@1.10.3

## 0.1.6

### Patch Changes

- db8e5f9: Gate every component-lab story in CI. `tools/lab/tests/stories.test.tsx` imports
  every file the registry globs match and renders each story that can run
  headless, so a bench that has silently stopped mounting fails the build instead
  of appearing as an error row in the sidebar that nobody opens. A story that
  needs a real browser opts out with `headless: false` in its `meta`; both
  three.js stories do.

  Also scope the Turborepo `test`, `test:d1` and `test:browser` caches with a
  subtractive `inputs` list, so a markdown-only edit no longer busts a package's
  test cache.

## 0.1.5

### Patch Changes

- Updated dependencies [70ac0f3]
  - @osn/ui@1.10.2

## 0.1.4

### Patch Changes

- @osn/ui@1.10.1

## 0.1.3

### Patch Changes

- Updated dependencies [5159096]
  - @osn/ui@1.10.0

## 0.1.2

### Patch Changes

- @osn/ui@1.9.1

## 0.1.1

### Patch Changes

- 1648d97: Bench `@shared/toast` and `@shared/sortable` in the component lab, and stop the
  lab swallowing a story's arrow keys.

  Drag feel, the shift/settle animation, grip hover/focus and painted toast colour
  are invisible to every test tier we have — happy-dom computes no layout, so a
  drag test can only assert numbers against stubbed rects. `bun run dev:lab` now
  carries **shared/sortable** (drag feel, multi-container isolation, the keyboard
  path) and **shared/toast** (tones, positions, stacking, actions and promises,
  overflow). Both are co-located `*.story.tsx` with no lab imports, so they stay
  ordinary files in their own package.

  The lab's arrow-key story navigation now bails on `event.defaultPrevented`, which
  `@shared/sortable`'s grip already sets. Without that the lab stepped to the next
  story on every attempted row move, which made the keyboard half of that package —
  the half with no other way to be exercised by hand — untestable there. Any story
  that owns the arrows gets the same protection.

- Updated dependencies [3dfde85]
  - @osn/ui@1.9.0

## 0.1.0

### Minor Changes

- 7a75d6c: Run the component lab behind portless like every other dev server: `bun run dev:lab` now answers on `https://lab.localhost`, and a branch worktree gets its own copy of it. Also puts `PORTLESS` in turbo's `globalPassThroughEnv` — strict env mode was stripping it, so the documented `PORTLESS=0` fallback never reached any app.
- 7a75d6c: Add the component lab: a Vite + Solid scratchpad on port 4400 that finds every `*.story.tsx` in the monorepo, renders it with live args, and ships three.js / canvas helpers for spiking WebGL and HTML-in-canvas work. Comes with a catalogue of every `@osn/ui` component and the Pulse icon set. `bun run dev:lab`.
