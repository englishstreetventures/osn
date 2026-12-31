---
title: Component Library (Zaidan)
aliases:
  - zaidan
  - shadcn
  - UI components
  - design system
tags:
  - architecture
  - frontend
  - solidjs
  - tailwind
  - design-system
status: current
related:
  - "[[osn-and-musubi]]"
  - "[[design-tokens]]"
  - "[[frontend-patterns]]"
  - "[[monorepo-structure]]"
  - "[[testing-patterns]]"
  - "[[native-dialog-over-kobalte]]"
  - "[[ui-sdk-pilot]]"
packages:
  - "@shared/ui"
  - "@osn/auth-ui"
  - "@cire/ui"
last-reviewed: 2027-01-01
---

# Component Library (Zaidan)

Components are **Zaidan**-style — the SolidJS equivalent of shadcn/ui: owned
source files in the repo rather than a versioned dependency, backed by
**UI SDK** headless primitives, styled with **Tailwind CSS** + **CVA**
(class-variance-authority), and coloured through the `--ui-*` token contract in
`@shared/design-tokens` ([[design-tokens]]).

## The three layers

There is no single component package. There are two shared layers and one
product layer, and which one a component belongs in is decided by
[[osn-and-musubi]]'s discriminator rather than by taste:

| Package        | On disk                                   | Holds                                                                                                                                                                           | Depends on                                                              |
| -------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `@shared/ui`   | `shared/ui/src/ui/`, `shared/ui/src/lib/` | The primitives — `Button`, `Card`, `Modal`, `Field`, `Table`, `Input`, `Select`, the rest — plus `clsx()`                                                                       | `@ui-sdk/solid`, `@ui-sdk/core`, `clsx`, CVA                           |
| `@osn/auth-ui` | `osn/auth-ui/src/`                        | The auth views — `SignIn`, `Register`, `AuthHeader` (the title row of the sign-in views and of every dialog, the host's own included), `DialogActions` (every dialog's footer), `PasskeysView`, `StepUpDialog`, `TotpView`, `SessionsView`, `RecoveryCodesView`, `ChangeEmailForm`, `CheckEmailView`, `ConfirmLinkPage`, the profile forms, `TurnstileWidget` | `@shared/ui`, `@osn/client`, `@shared/toast`, `@simplewebauthn/browser` |
| `@cire/ui`     | `cire/ui/src/`                            | cire's house style — `AvailabilityCalendar`, `AvailabilityMark`, `Button`, `Card`, `Combobox`, `Disclosure`, `EnquiryDetails`, `Eyebrow`, `FileInput`, `HelpForm`, `HelpPage`, `LateIn`, `Loading`, `MessageThread`, `Note`, `PersonAvatar`, `RequireAuth`, `SegmentedTabs`, `SessionOutage`, `SignInPanel`, `SignInCard`, `Skeleton`, `SkeletonOutline`, `TicketEntry`, `TicketList`, `UnreadDot`, `AvatarDot`, `Wordmark`, `DietaryPresets`, `DietaryPresetsPopover`, `Reveal` — and the guest-facing content both cire sites publish: the guest privacy notice (`guest-privacy-notice.astro`) and the consent registry it is built from, the footer (`site-footer.astro`) and the legal pages' document (`legal-layout.astro`) | `@cire/dietary`, `@shared/ui`, `@shared/design-tokens`, `@shared/legal`, `@ui-sdk/solid` |

[[osn-and-musubi]] §Where the UI packages landed is the canonical statement of
_why_ the line falls there, and is not re-argued here. The short version is that
nobody has to spell `Button` our way to interoperate, so the primitives are
neither OSN nor Musubi and live under `shared/`; every auth view is paired with
a named ceremony in the spec, so those stay in `osn/`.

Who consumes what today: `@shared/ui` is a dependency of `musubi/social`,
`pulse/web`, all four cire surfaces, `@cire/ui`, `@osn/auth-ui`, `tools/lab` and
`tools/metrics`. `@osn/auth-ui` is consumed by `musubi/social`, the only surface
that runs the ceremonies, and by `tools/lab` for its stories. `@cire/ui` is
consumed by the four cire surfaces.

> [!warning] A primitive never imports upward
> `@shared/ui` knows nothing of `@osn/client`, of a session, or of an app's
> colour names. A component that needs any of those is an auth view or product
> chrome, not a primitive, and belongs in one of the other two packages.

Every element a branch draws by hand that one of these packages already draws
is a finding of the `review-design` skill
(`.claude/skills/review-design/SKILL.md`), which `prep-pr` runs on any diff that
changes how a screen looks and which names the component that replaces it. Its
findings take the `U-` prefix in [[review-findings]].

## Why Zaidan / shadcn-style?

- **Owned source** — components live in the repo, not behind a version pin. Customise freely without forking a library.
- **UI SDK underneath** — headless primitives give proper ARIA semantics, focus trapping, portal rendering, and keyboard navigation by default.
- **CVA variants** — type-safe variant props (`variant="secondary"`, `size="sm"`) with consistent class composition.
- **Tailwind-native** — the styling is utilities against the token contract, so there is no second runtime theme system to keep alive.

## Where components live

```
shared/ui/src/
├── lib/
│   ├── utils.ts            ← clsx re-export
│   └── qr.ts               ← the byte-mode QR encoder behind <QrCode>
└── ui/
    ├── avatar.tsx          ← Avatar, AvatarImage, AvatarFallback
    ├── badge.tsx           ← Badge (variant-based)
    ├── button.tsx          ← Button + buttonVariants (CVA)
    ├── card.tsx            ← Card, CardHeader, CardTitle, …
    ├── checkbox.tsx        ← Checkbox — a box ticked to say yes, saved with a form (native)
    ├── choice.ts           ← the boxes, the row rule and the note slot Checkbox, RadioGroupItem and Switch share
    ├── chip.tsx            ← Chip
    ├── control.ts          ← controlClass, sizes, fills, faces, heights — the box Input, Textarea and Select share; controlBoxClass and controlInnerClass, the same box around a bare input, which ProfileHandleInput draws
    ├── copy-glyph.tsx      ← CopyGlyph — the mark that leads every copy action's words
    ├── dialog.tsx          ← Dialog, DialogContent, … (UI SDK)
    ├── dropdown-menu.tsx   ← DropdownMenu, its items, checkbox, radio and link rows, DropdownMenuHandle (UI SDK)
    ├── empty-state.tsx     ← EmptyState
    ├── field.tsx           ← Field, Fieldset
    ├── info-popover.tsx    ← InfoPopover (circled glyph beside a form label)
    ├── input.tsx           ← Input
    ├── label.tsx           ← Label
    ├── label-classes.ts    ← Label's default classes, which Field's plain label shares — no class-variance-authority
    ├── menu-classes.ts     ← the menu's panel, row, label and separator classes — no UI SDK
    ├── menu-touch-classes.ts ← MENU_TOUCH, the guest site's 44px link-menu rows — imports nothing
    ├── meter.tsx           ← Meter
    ├── modal.tsx           ← Modal — the platform <dialog>, top layer
    ├── notice.tsx          ← Notice, NoticeAction
    ├── orb.tsx             ← Orb — a dotted sphere that moves while something is in progress; its own export
    ├── orb-api.ts          ← the types the `./ui/orb` export gives a consumer; no code
    ├── otp-input.tsx       ← OtpInput (6-digit code verification)
    ├── panel-placement.ts  ← PANEL_CORNER and flippedAlign: the corner a panel grows from and the end it lines up with, for the popover and the menu
    ├── popover.tsx         ← Popover, PopoverTrigger, PopoverContent (UI SDK)
    ├── portal-mount.ts     ← where a popover's or a menu's panel portals: the open modal dialog, else <body>
    ├── profile-handle-input.tsx ← ProfileHandleInput ("@" inside the box, raw input props)
    ├── props.ts            ← SafeProps — element props minus innerHTML/innerText/textContent
    ├── qr-code.tsx         ← QrCode
    ├── radio-group.tsx     ← RadioGroup, RadioGroupItem (native)
    ├── select.tsx          ← Select (native <select>, Input's box)
    ├── skeleton.tsx        ← Skeleton — a loading placeholder in the corner of what it stands in for
    ├── stat.tsx            ← Stat
    ├── switch.tsx          ← Switch — an on/off change that takes effect at once (native)
    ├── switch-classes.ts   ← the switch's track and thumb classes, which the menu's switch row draws too
    ├── table.tsx           ← Table and its parts
    ├── tabs.tsx            ← Tabs, TabsList, TabsTrigger, TabsContent (UI SDK)
    ├── textarea.tsx        ← Textarea
    ├── tooltip.tsx         ← Tooltip — a label that explains itself on hover and keyboard focus (UI SDK)
    ├── tooltip-classes.ts  ← tooltipLabelClass, Tooltip's label, which cire's TipNote draws too — no UI SDK
    └── username-input.tsx  ← UsernameInput (ProfileHandleInput + availability status)

shared/ui/vendor/
└── thinking-orbs/          ← the orb's drawing engine, upstream source kept byte for byte (see §Orb)

osn/auth-ui/src/
├── index.ts                ← the barrel; most views also have their own subpath
│                             (RecoveryLoginForm and TurnstileWidget are barrel-only)
├── AuthHeader.tsx          ← Button, DialogHeader, DialogTitle — a sign-in or create-account view's title row,
│                             and every package dialog's: the title alone, centred
├── ViewParts.tsx           ← Button, Notice, DialogActions — ViewStep, a step's body and its footer in a dialog,
│                             or its action and links on a page; NoPasskeyHelp, what a browser that cannot
│                             use passkeys is told; the "Passkey added" words (not exported)
├── SignIn.tsx              ← AuthHeader, ViewStep, NoPasskeyHelp, Button, Field, Input, Notice
├── Register.tsx            ← AuthHeader, ViewStep, NoPasskeyHelp, Button, Field, InfoPopover, Input, Label, Notice, UsernameInput
├── CheckEmailView.tsx      ← Button, Notice — the wait after a flow emails a link
├── ConfirmLinkPage.tsx     ← Button, Card, Notice — the page an emailed link opens
├── pairing-code.ts         ← isPairingCode: the number's format, for every view that draws one (not exported)
├── CreateProfileForm.tsx   ← UsernameInput, ViewStep
├── StepUpDialog.tsx  RecoveryLoginForm.tsx  ← OtpInput, ViewStep; StepUpDialog AuthHeader,
│                             RecoveryLoginForm NoPasskeyHelp
├── ChangeEmailForm.tsx     ← Button, Field, Input, Notice; CheckEmailView, StepUpDialog
├── TotpView.tsx            ← OtpInput, RowPlaceholder, SettingsRow
├── PasskeysView.tsx  SessionsView.tsx  ← RowPlaceholder, SettingsRow
├── RecoveryCodesView.tsx   ← Card (the codes' well), Notice, Skeleton, createCopy; AuthHeader and ViewStep for "Generate a new set?" and "Leave without saving your codes?"
├── clipboard.ts            ← createCopy: a Copy's "Copied" and its refused line, for TotpView and
│                             RecoveryCodesView (not exported)
├── SettingsRow.tsx         ← Card: a Settings panel's row, nested in the host's card (not exported)
├── RowPlaceholder.tsx      ← one SettingsRow's Skeleton, a block for each width (not exported)
├── DialogActions.tsx       ← Button, DialogFooter — every dialog's footer: Cancel, then the action
├── ProfileOnboarding.tsx   ← AuthHeader for "Create a new profile"
└── SecurityEventsBanner.tsx  TurnstileWidget.tsx

cire/ui/src/
├── button.tsx  card.tsx  disclosure.tsx  eyebrow.tsx  loading.tsx  note.tsx
├── file-input.tsx          ← a file input whose button is the quiet pill (FILE_BUTTON)
├── combobox.tsx            ← Combobox: one choice from a list that narrows as you type
├── dietary-presets.tsx     dietary-presets-popover.tsx
├── plans.ts                ← PLANS: each plan's name, guest limit and what it adds, with no price
├── reveal.tsx              ← opens a block to its own height; the wrapper outlives the content
├── enquiry-details.tsx     ← EnquiryDetails, EnquiryDetailsBox: what a couple sent with an enquiry, as labelled rows
├── message-thread.tsx      ← MessageThread: an enquiry's messages in timed segments, and the reply box
├── message-bubble.tsx      message-composer.tsx  message-info-menu.tsx  ← its parts, not exported
├── help/help-form.tsx      ← HelpForm: a request for help: what it is about, a message and an address
├── help/ticket-list.tsx    ← TicketList: a person's requests, one press each, and the empty state
├── help/ticket-entry.tsx   ← TicketEntry: one request as an entry, "Write again" and "That fixed it"
├── help/unread-dot.tsx     ← UnreadDot: the mark beside "Help" while an answer is unread
├── help/avatar-dot.tsx     ← AvatarDot: the same mark on an account menu's avatar
├── help/help-page.tsx      ← HelpPage: a portal's Help page, the list and one request in its place
├── help/help-outline.tsx   ← HelpWait, HelpOutline, HelpFormOutline: Help on its way, drawn hollow
├── lazy-part.tsx           ← lazyPart, lazyDialog: a part or a dialog with a chunk of its own, and what to do when it does not load
├── lib/panel-focus.ts      ← where focus goes when a part of a page is replaced
├── lib/when-idle.ts        ← whenIdle: runs a task once the browser is idle
├── lib/support-requests.ts ← createSupportRequests: what a portal knows of support, and its calls to cire-api
├── help/rules.ts           ← the message and address limits, copied from the support Worker (not exported)
├── help/about.tsx  failure.tsx  focus.ts  message-field.tsx  status-chip.tsx  two-words.tsx  write-to-us.tsx  ← their parts, not exported
├── late-in.tsx  late-in.css  ← LateIn: keeps a placeholder unseen for the first 300ms of a wait; the app imports the CSS
├── lib/draft-key.ts        ← createDraftKey: the key a message is sent under, kept while its words are
├── lib/one-wait.ts         ← joinWait: placeholders that follow each other count as one wait
├── lib/optional-label.tsx  ← optionalLabel: a field's name with "(optional)" after it, in lower case
├── lib/message-time.ts     ← the thread's order, segments and time words
├── person-avatar.tsx       ← PersonAvatar: a photo, the empty avatar or an initial
├── avatar-trigger-class.ts ← avatarTriggerClass: the round button an account menu opens from
├── segmented-tabs.tsx      ← SegmentedTabs: a glass track of choices with one sliding highlight
├── sign-in-panel.tsx       ← SignInPanel: the portals' one button to musubi and its error lines
├── require-auth.tsx        ← RequireAuth: what stands in for a portal until its session is known
├── session-outage.tsx      ← SessionOutage: why the session could not be read, and "Try again"
├── sign-in-card-class.ts   ← signInCardClass: the sign-in card's opaque fill and lit edge
├── sign-in-card.astro      ← SignInCard: the sign-in page's label, heading and card around the panel
├── site-footer.astro       ← SiteFooter: both guest-facing sites' footer — sign-off, rule, links, version
├── legal-layout.astro      ← LegalLayout: the legal pages' document, its four slots and the .legal type
├── sign-in-press.ts        ← createSignInPress: what a "Continue with Musubi" button does once pressed
├── skeleton.tsx            ← Skeleton: a loading placeholder, in the corner and fill of what it stands in for
├── skeleton-outline.tsx    ← SkeletonOutline: a loading placeholder that is the real row, drawn hollow
├── lib/pulse.ts            ← PULSE: the loaders' pulse on the motion tokens, for Loading and Skeleton (SkeletonOutline writes the same values out); not exported
├── lib/sliding-pill.ts     ← createSlidingPill: one highlight that moves between items
├── lib/auto-size.ts        ← createAutoSize: a box animated between two content heights
├── lib/theme.ts            ← createPreferences: a portal's theme and haptics switch, under its own keys
├── lib/theme-boot.ts       ← themeBootScript: the inline script that sets the theme before first paint
├── lib/view-transition.ts  ← endIfStalled: skips a view transition the browser has stopped before its first frame
├── lib/haptics.ts          ← createHaptics: touch feedback by event name, limited to a portal's names
├── brand/                  ← the brand's two SVG drawings, and how to replace them (README.md)
└── wordmark.tsx            ← Wordmark: the portals' way home, the brand's marks; WordmarkPlaceholder, its still copy

cire/waves/                 ← the invite builder's two preview waves (see §cire's waves)
├── src/gilded/             ← GildedWave: a frame handed over through a View Transition, the gold on WebGL 2
├── src/distortion/         ← DistortionWave: the Solid wrapper round the vendored core
└── vendor/                 ← Distortion Waves' framework-free core, upstream source kept byte for byte
```

### `SafeProps` — why the primitives do not accept `innerHTML`

Solid's `HTMLAttributes` includes `innerHTML`, `innerText` and `textContent`,
and dom-expressions assigns `innerHTML` as markup, unescaped. A primitive that
spreads its rest props onto an element therefore type-checks
`<Td innerHTML={vendorName} />`, which reads at the call site like ordinary
prop passing and is a script tag. `shared/ui/src/ui/props.ts` omits the three,
so the mistake is a compile error. Anything that genuinely needs to write markup
reaches for a bare element and says why. `Badge`, `Checkbox`, `Input`, the
menu's parts, `PopoverTrigger`, `PopoverContent`, `RadioGroup`, `Select`, `Switch`, the table's
parts and `Textarea` are typed with it, and `Tooltip` takes only its `text` and one child; `Notice` and `Chip` go
further and take an allow-list of props. `shared/ui/tests/ui/markup-props.test.tsx`
fails the type check if the menu's parts, the popover's parts, `Chip` or `Badge`
takes markup again, and `shared/ui/tests/ui/notice.dom.test.tsx` does the same for `Notice`.

### `InfoPopover` — the form-field explainer

A circled glyph beside a form label, opening a `Popover` panel that says what the
field is for. `glyph` chooses the character (`?` by default, `i` where the panel
states a fact rather than answering a question), and `side` chooses the side —
the default `"bottom"` opens the panel over whatever sits below the trigger,
which for a field label is the input itself, so a form field usually wants `"top"`.

The trigger is a native `<button type="button">`: UI SDK's popover trigger
renders one, so it never submits the form it sits inside. `@shared/ui`'s own tests
hold that guarantee rather than trusting it. A press focuses the glyph, so its
ring shows on `:focus-visible` only: a keyboard user sees it, a press leaves the
glyph as it was.

### `Popover` — a house wrapper over UI SDK's

`Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverTitle` and
`PopoverDescription` wrap `@ui-sdk/solid`'s popover
(`shared/ui/src/ui/popover.tsx`). It is not modal unless `modal` says so:
`modal="trap-focus"` keeps Tab inside the open panel and leaves the page free
to scroll, as a small form wants (`cire/host`'s time editor). `Popover` takes
`open`, `defaultOpen` and `onOpenChange(open, details)`; `details.reason` says why it
closes (`"escape-key"`, `"outside-press"`, `"focus-out"`, …) and
`details.event` holds the press, so a controlled caller refuses a close by not
passing it on. `PopoverTrigger` is a `<button type="button">`; `render` draws it
as something else, such as a `Button`, by spreading the attributes it is given:
`render={(attrs) => <Button {...attrs} variant="ghost" />}`. `PopoverTitle` (an
`<h2>`) names the panel and `PopoverDescription` (a `<p>`) describes it; each
takes `render` to draw another element, and neither takes markup or text props.
None of the three has a look of its own, and `shadcn/no-restyle` refuses a
class on them, a class on a plain element drawn through `render` included: a
trigger or title with a look of its own is a small component of the caller's,
passed through `render` (`cire/host`'s `KeyButton`, `TimeTrigger`, `LockTitle`).

`PopoverContent` decides where the panel goes and how it moves:

- **Placement.** `side` (default `"bottom"`), `align` (default `"center"`),
  `sideOffset` (default 0, flush, where UI SDK's own default is 4). UI SDK flips
  the side when there is no room; the wrapper also flips `start` to `end` and back
  when the panel would pass the window's 8px margin and the other end passes it
  by less (`cire/ui`'s dietary picker opens at `start`). It works
  that out each time UI SDK places the panel: as it opens, and again when one of
  its props changes while it is open, not when the panel merely grows.
  `flipAlign={false}` keeps the alignment asked for, and UI SDK slides the panel
  inside the window instead (`cire/host`'s date and colour pickers). `anchor`
  places it against an element with no trigger (`GuestsEditor`'s cut-short heads).
- **Where it renders.** Into the last open modal `<dialog>` (`portal-mount.ts`),
  else `<body>`, read as it appears; `container` overrides that.
  `container={null}` renders it where it is written, as UI SDK does by default:
  it stays in that element's form and inherits whatever the house panel does
  not set, and it takes the clipping of what it is written in where the browser
  has no top layer, where it goes to `<body>`. Inside another UI SDK popup it
  goes to that popup's container. `undefined` is the house default, so an
  expression that can be `undefined` ends in `?? null` (`cire/host`'s module
  card). Where the browser has the Popover API it paints in the top layer, so a
  `frame` `Modal` does not clip it.
- **Focus.** It stays where it is as the panel opens; `initialFocus="content"`
  moves it in, and `finalFocus` names where it goes on a close from inside. A
  press on a spot that takes no focus gives it back to the trigger. Tab from
  the open trigger moves into the panel: to its first control, or to a panel
  with none, which then draws `ring-ui-focus`. In a contrast theme the panel
  draws a 2px solid outline instead. `focusRing={false}` draws neither, for a
  caller that shows focus its own way.
- **Motion.** It grows from the corner facing its anchor — twelve
  `data-side`/`data-align` keyword corners, left-to-right only — on the shared
  `ui-enter` and leaves on `ui-exit` while UI SDK holds it in
  `data-ending-style`. UI SDK waits on every animation and transition that
  starts inside the panel at the close, so the panel stops its descendants'
  transitions then, and leaves on its own exit alone. `motion` names a class
  with the caller's own entry, exit and corner instead (`cire/host`'s
  `menu-pop` and `droplet-popover`): the house's motion and corner go, and
  transitions inside the panel at the close run as the caller's styles say.
  It takes motion classes only: `shadcn/no-restyle` reads `class` and not
  `motion`, so a colour or shape class put there passes the lint and breaks
  the rule all the same.
- **Size.** 240px wide (`w-60`) unless the caller's `class` sets a width; a
  long word with no break in it, such as a pasted address, wraps inside it
  (`wrap-break-word`). `padding` is `"none"`, `"tight"` (4px), `"default"`
  (8px) or `"loose"` (12px).
- **Look.** `variant="accent"` is cire's portal look, as the menu's `accent`
  (`menu-classes.ts`): the same raised panel on the app's own `--elev-2`
  shadow, else the contract's `--ui-elev-2`, with no text size or wrapping of
  its own, so it keeps the text of where it is written (`cire/host`'s pickers,
  module card, reply key, a task's time and `@` list, the guest editor's cut-short event
  name and an RSVP's dietary picker, the last two setting `text-ui-sm
  wrap-break-word` themselves). The default look sets the small text step,
  wrapping and `shadow-md`.

> [!important] A popover opened inside a `Dialog`
> `Dialog` makes everything outside itself `inert` while it is open, and
> UI SDK keeps a popup opened from the dialog's layer out of that walk. So a
> `PopoverContent`, an `InfoPopover` or a `Tooltip` opened from inside a
> dialog draws above it in `<body>`, stays in the accessibility tree and takes
> presses, and a press on it is not a press outside the dialog. Nothing on the
> panel or at the call site asks for it.
>
> `shared/ui/tests/dialog.browser.test.tsx` ("panels opened from inside it")
> and `shared/ui/tests/popover.browser.test.tsx` hold the guarantee in real
> Chrome, rendering each panel inside a real `Dialog`;
> `shared/ui/tests/ui/info-popover.dom.test.tsx` holds it under happy-dom, and
> first checks that the walk did make the page behind the dialog `inert`.

### `Notice` — five tones, three sizes, a mark that is a shape

`<Notice tone size fill alert action>` says something went wrong, went right, or is worth
knowing. Five tones: `danger`, `warn` and `success` each lead with a circled
icon of a different shape (a cross, an exclamation mark, a tick), drawn inline
in [notice.tsx](../../shared/ui/src/ui/notice.tsx) in the tone's ink, sized in
`em` from the text step, `aria-hidden`, with a word read in its place
("Error:", "Warning:", "Success:"). `info` and `accent` carry no mark: they
are standing notes. `accent` paints `--ui-accent-ink`, never `--ui-accent`.

| Size | What it draws | For |
| --- | --- | --- |
| `md`, the default | the box every app drew before the others: `p-4`, `text-ui-base`, the `sm` corner | a block on a page or in a modal |
| `sm` | the same box, compact: `px-3 py-2`, `text-ui-sm` | a note beside a control or in a sidebar |
| `inline` | no border, fill, padding or corner — the mark, the word and the text, in the tone's ink | the error line under a field |

A box takes `fill`: `tint`, the default, or `none`, which keeps the border and
the ink and drops the tint, so the words sit on the ground beneath — for a note
whose ink must clear its contrast floor on that ground alone. The inline line
has no box, and the type refuses `fill` beside `size="inline"`.

All three render a `<div>`, so none sits inside a `<p>` or a `<label>`: a call
site there moves the line out of the paragraph. An inline line about a field
takes an `id` the field names in `aria-describedby`. A notice takes an
allow-list rather than a `<div>`'s props — `id`, `aria-describedby`, `data-*`
and a layout `class` — and the role follows `alert`: nothing else reaches the
element, typed or spread, so no call site can pass markup or a handler, hide
"Error", rename the words or turn an alert into a status. A call site that needs
a status region wraps the notice in one and puts no control inside it. `mark` draws an app's own icon
and read word in the same slot, for a part built on a tone that has none —
`@cire/ui`'s `Note`, the accent tone led by a ✦. With
no `size` and no `tone`, `Notice` renders the classes it rendered before it had
either: `shared/ui/tests/ui/notice.dom.test.tsx` pins that string and an unfilled
box's as the same less its one fill class, and `primitives.browser.test.tsx`
holds the inline line boxless, an unfilled box's ground transparent, `accent`
off `info`, the icon on the first line and sized from the text step.

The control a line ends with goes in `action`, never in the children. `Notice`
draws it after the words, on their line, and outside the live region: with
`action` passed, the role sits on the words alone, "Error:" included, not on the
box. A line whose control comes and goes passes `action={undefined}` while it is
absent, so its shape stays one and its words are not drawn again. An open
`Dialog` leaves every live region on the page readable and operable ([[#Overlay components (Dialog, Popover, Tooltip, Tabs)]]
below), so a control inside one would stay pressable behind the dialog. The
action sits in an element of its own beside the words, there whenever `action`
is passed even while it holds nothing, so the dialog makes it `inert` as it
opens, and a control that appears in it while the dialog is open is `inert` too.
`house/no-control-in-live-region` refuses a control written inside any live
region ([[house-lint-rules#Controls in live regions]]), and
`musubi/social/tests/components/LoadFailedBehindDialog.browser.test.tsx` checks
the sessions view's failed list behind its own sheet, and a Try again that
appears while a dialog is open.

#### `NoticeAction` — the button that ends a notice's line

```tsx
<Notice tone="danger" size="inline" alert action={<NoticeAction onClick={retry}>Try again</NoticeAction>}>
  Your profiles didn't load.
</Notice>
```

`NoticeAction`, from the same module, is the action a notice's line ends with:
"Try again" after a failed load, "Lost your passkey?" after a failed sign-in,
"Sign in again" when a step needs a fresh session. It is a
`<button type="button">`, so a line inside a form never submits it, and it sets
no colour: it keeps the line's ink in every tone, and is told from the words by
its underline, drawn at rest 4px under the text, and its weight, 500. Keyboard
focus draws `Button`'s ring and its contrast-theme outline ([[#Focus]]); a
pointer press draws neither, and it does not press (scale), as `Button`'s inline
link does not ([[#Press]]). It takes `onClick`, called with no arguments, and
its words, and nothing else: no `class`, so no call site recolours it.

It is not `Button`'s `variant="link" size="inline"`, which paints the accent
ink and takes the sentence's weight: that is a link inside a sentence, and this
is the action after one. A call site may not recolour a `Button`
(`shadcn/no-restyle`), so the action could not be built from it.

Uses: `@osn/auth-ui`'s `LoadFailed` (exported as `@osn/auth-ui/LoadFailed`,
which Musubi's shell draws for its profile list) and `SignIn`'s passkey line;
Musubi's `PageErrorBoundary`, in the entry chunk, which names nothing from
`@osn/auth-ui` or `@osn/client` (`musubi/social/tests/webauthn-chunks.node.test.ts`);
the account-deletion screens; and `/confirm/:requestId`.
`shared/ui/tests/notice-action.browser.test.tsx` holds the ink in three tones,
the underline and weight, a click that submits no form, the focus mark from
the keyboard only, in a contrast theme too, and an action passed as `action`
drawn where the same control sat as a child, at 240px and 480px and below a
paragraph, outside the alert that reads "Error:" and the words. The lab's `NoticeActions` story, in
`shared/ui/feedback`, shows it in each tone, under a field, in a box and on a
line that wraps.

### `Chip` — a state in a pill: two variants, two treatments

`<Chip tone variant treatment>` names a state in a pill, in one of five
tones — `neutral`, `success`, `pending`, `accent`, `danger` — named for their
role, never a domain word. In [chip.tsx](../../shared/ui/src/ui/chip.tsx):

| Option | Values | What each draws |
| --- | --- | --- |
| `variant` | `filled`, the default; `outline` | a tinted ground and no border; a 1px border at 40% of the tone (the hairline for `neutral`) and no ground, at the filled chip's height |
| `treatment` | `caps`, the default; `tag` | a status word in small caps, held to one line; a label as written — sentence case, normal spacing, `px-2` — free to wrap |

The filled tints are light on purpose: `success`, `pending` and `accent` at 8%,
`danger` at 10%, `neutral` the surface at 60%. A chip's word is small text,
held to 4.5:1 on what it sits on, and a stronger wash darkens the ground under a
coloured word on a pale theme. `cire/host/tests/styles/chip-contrast.browser.test.tsx`
holds every tone, variant and treatment to 4.5:1 on cire's page and a card's
wash, and the flags' tones on the run sheet's coming-up row, in both themes;
filled `danger` reads 4.65:1 on cire's light page. Musubi draws only the
outline neutral tag, whose word is `--ui-ink-secondary` on the page or a card
with no ground of its own: `musubi/social/tests/styles/design-token-contract.test.ts`
holds that ink at 4.5:1 on every ground and surface, in both themes.

*Measured 2026-10-30 — the composite `cire/host/tests/styles/chip-contrast.browser.test.tsx` paints, read for a filled `danger` tag on the light page (headless Chromium)*

An outline or a tag may lead with a mark — a dot, an icon — held 6px from its
word; a filled small-caps chip holds its word alone. A `danger` chip with no
`variant` is outlined.

A chip is a label, and its word is the state, so it takes an allow-list rather
than a span's props: an `id`, `aria-describedby`, `data-*` attributes, a layout
`class` (appended last), and `role="status"` for a chip whose word changes under
the reader. Nothing else reaches the `<span>`, typed or spread — no handler, no
markup, no `aria-hidden`, `hidden` or `aria-label`, and no `title`: a badge that
needs explaining sits in `Tooltip` (below). A chip that has to be pressed is a
`Button`.

### `CopyGlyph` — the mark every copy action leads with

`<CopyGlyph tone class>` is the copy glyph — two overlapping rounded squares,
lucide's `copy` at a 1.75 stroke — in
[copy-glyph.tsx](../../shared/ui/src/ui/copy-glyph.tsx). Every button or menu
row that copies to the clipboard, in every product, leads its words with it:

| Where | Control | Drawn by | Ink |
| --- | --- | --- | --- |
| `@osn/auth-ui` (in Musubi's Settings) | `RecoveryCodesView`'s Copy, `TotpView`'s Copy ("Copy setup key") | `CopyGlyph tone="tertiary"` | Musubi's resting icon, `--subtle` |
| `@cire/ui` (both portals' threads) | the message info menu's "Copy text" | `CopyGlyph` | the row's own |
| `@pulse/web` | the share sheet's "Copy link" | `CopyGlyph` | the button's own |
| `@cire/host` | the invite builder's "Copy message" / "Copy template", the narrow household menu's "Copy message" | lucide's `Copy` itself, the portal's icon set | the control's own |

It is 14px, the size each product draws a glyph beside its words at (cire's
download pill, Musubi's rail, pulse's explore bar), 8px before them: a
`Button`'s own gap, or a menu row's `span` of glyph and words with
`flex items-center gap-2`, as cire's invite-builder menu leads a hidden
section. A glyph alone in an icon button, as the cire household bar's Copy
message, is 16px and drawn by its own icon set. `tone` is `current`, the
default, the control's own ink, so the glyph fades with a disabled control and
turns with a highlighted row; or `tertiary`, the contract's resting-icon ink,
for a host whose icons rest lighter than their words. It takes `width` and
`height` 14 as a floor where no stylesheet reaches it, and is always
`aria-hidden`: the words, or the control's `aria-label`, name it. It takes a
layout `class` and `tone` and nothing else, unlike the `SafeProps` spread of
§Adding a new component: nothing else about the glyph is the caller's.

Two kinds of test hold it. `cire/host/tests/components/copy-glyph.dom.test.tsx`
renders it beside the host portal's own `Copy`, drawn from the `lucide`
package's icon node through `src/components/icons.ts`, and fails when their shapes, frame, stroke or hidden state differ, as a lucide
upgrade that redraws `copy` would. Each control's own browser test holds the
glyph where it is drawn: its first `svg`, hidden, 14px at stroke 1.75, 8px
before its words and centred on their line, through `expectCopyGlyph` (one
file, `tests/test-support/copy-glyph.ts`, in each of `musubi/social`,
`cire/host`, `cire/ui` and `pulse/web`), and shoots it in both themes:
`TotpPanel.browser.test.tsx` and `SettingsPage.recovery-codes.browser.test.tsx`
in Musubi, `InviteMessageCopy.browser.test.tsx` and
`GuestTable.compact.browser.test.tsx` in cire's host,
`message-thread.browser.test.tsx` in `@cire/ui`, and
`share-sheet-copy-link.browser.test.tsx` in pulse. The controls' accessible
names are held by the tests that already find them by name.

### `Tooltip` — a label that explains itself on hover and keyboard focus

`<Tooltip text="…">{label}</Tooltip>` gives a short label, such as a table
badge, its explanation from one string: as the description of the label, which
a screen reader reads once, and in a panel shown on hover and on keyboard
focus, which no screen reader reads. Its callers are cire's RSVP table badges,
the run sheet's "Event removed" flag and the top bar's role chip
(`cire/host`). It takes no `class`; the label's look stays on the caller's own
element inside it, which must be one element, never a control and never inside
one, since the label is a button. The label's classes are exported as
`tooltipLabelClass` from `@shared/ui/ui/tooltip-classes`, for a component that draws the same label for another
panel: cire's `TipNote` takes them, so the two cannot drift apart.

What a screen reader gets — the label once as a button, the words once as its
description. Taking any one of these out turns a browser test red:

- **The trigger is a `<button type="button">`** around the label, so it is a tab
  stop named by the label's own words (in capitals where the label is
  `uppercase`, as its text read before). A focusable `<span>` gets an empty
  name in Chrome, and `role="button"` on a span is what
  `jsx-a11y/prefer-tag-over-role` warns against. Pressing it does nothing but
  close the panel.
- **The description is a `hidden` copy inside the button**, which the
  button's `aria-describedby` names, so the words reach a screen reader as
  written, open or closed, even inside an `uppercase` run, and with no race
  against the panel mounting.
- **The panel is `aria-hidden`**, with `role="tooltip"` and no `tabindex`, so
  it neither repeats the words nor takes focus.

What a mouse, a keyboard and a touch screen get:

- **Keyboard focus opens it at once and still**, and blur closes it; a focus
  that comes with a pointer press opens nothing. Keyboard focus also draws the
  house ring on the label: 2px solid `--ui-focus`, inside the label's own edge
  (`focus-visible:*:-outline-offset-2`), so it follows the label's radius and a
  line that clips its overflow, as the RSVP table's meta line does, cannot cut
  it off. A label of bare text, with no element of its own, gets the ring on
  the button instead. An outline stays drawn in a contrast theme, in the
  system's colour.
- **Escape** on a panel the keyboard opened closes it and nothing else, and
  the focus stays on the label: the panel is the top UI SDK layer, which
  prevents the key's default, so an enclosing popover, a `Dialog` or a
  modal `<dialog>` stays open until a second Escape. On a panel the pointer
  opened, Escape closes it in a capture listener and goes on to wherever the
  focus is, as `ActionTip`'s does: a search field still clears. Inside a
  dialog or a popover it stops there, so the same press does not close that
  too (WCAG 2.1 SC 1.4.13: dismissed without moving the focus).
- **A pointer opens it after 400ms** and grows it from the label with a fade
  and the shared entry scale (§Motion in [[design-tokens]]); a reader who
  asked for reduced motion sees none. A label reached while another panel is
  open, or within 300ms of one closing, opens at once and still: the panel
  carries `data-instant`, which the entry class excludes. One panel is open at
  a time. A press closes it, so a touch, which presses as it arrives, never
  opens one.
- **The panel can be hovered** (WCAG 2.1 SC 1.4.13): it stays while the
  pointer heads from the label onto it inside the triangle from the last point
  on the label to the panel's near edge, as UI SDK's safe areas do, and while
  it rests on either. It goes the moment the pointer leaves that
  path, or 100ms after it stops on the way, with no exit.
- **The trigger is `inline-block`** and inherits the text's case, alignment,
  indent and cursor, so the label looks as it did inside a span. An inline
  box's rect is its last line box only, and a badge that wraps to two lines
  would have its first line covered.
- **The panel** is the raised surface at `text-ui-xs`, at most `max-w-ui-xs`
  wide, 4px above the label, flipped below where there is no room, and it
  grows from the middle of the edge facing the label (`data-side` keyword
  corners). It renders into the last open modal `<dialog>` (`portalMount`),
  else `<body>`, so it works inside a `Modal`. Inside a `Dialog` a press on the
  panel lands and does not close the dialog (§`Popover`, A popover opened
  inside a `Dialog`); it takes no `container`, since no caller needs another
  place.

The panel is UI SDK's popover, one root per label, mounted only while its panel
is open; a closed label is a button and a hidden span. Of the bases measured
for this, UI SDK's `tooltip` keeps every closed panel in `<body>` (its content
is always present, to name or describe its trigger) and shares one 400ms warm
window across every UI SDK tooltip on the page, so the 300ms skip cannot be
kept; UI SDK's popover with `openOnHover` needs its `PopoverTrigger`, which
marks the label as opening a dialog and opens one on a press; and one panel
for the page, as `ActionTip`'s `TipLayer` draws, costs the same as a lazy root
per label but needs a layer every app mounts once.

| badges inside (120 rows, each with one badged icon) | ms over the bare rows | closed panels left in `<body>` |
|---|---:|---:|
| Kobalte, one root per label | +5.4 | 0 |
| UI SDK `tooltip`, one per label | +9.3 | 120 |
| UI SDK popover, one per label, mounted always | +2.7 | 0 |
| UI SDK popover, one per label, mounted while open (this) | +1.0 | 0 |
| one panel for the page | +1.0 to +4 | 0 |

*Measured 2026-12-15 — a one-off browser test in `shared/ui`: 120 rows, each a
name and an `overflow-hidden whitespace-nowrap` meta line holding one badged
icon; mount and forced layout, median of 12, three runs; Chromium, dev build.*

The RSVP list draws only the replies near the screen, so on the real view the
difference is lost in the noise: redrawing the list after a search costs
15.1–15.6ms with the badges bare, 15.7–16.6ms inside the Kobalte `Tooltip`, and
15.0–16.0ms inside this one. Opening a panel from keyboard focus costs about
2ms.

*Measured 2026-12-15 — a one-off script over the fixture of
`cire/host/tests/components/RsvpView.layout.browser.test.tsx` (three events,
900, 300 and 300 guests) at 1280×900: a search that matches no row, then a
timed `search("")` and forced layout, 14 times, the first two dropped, median;
three runs of each. The keyboard open: focus, flush and the panel's layout,
median of 9.*

Test files hold the guarantees, in real Chrome.
`shared/ui/tests/tooltip.browser.test.tsx` holds the button, the description
once and as written, the panel taking no focus, keyboard open and close,
Escape inside a `Popover`, a `Dialog` and a `Modal`, Escape going on
from a pointer's panel, a press on the panel inside a `Dialog`, the
panel wrapping under a line that does not wrap,
the leave in one frame, and the ring.
`shared/ui/tests/tooltip-timing.browser.test.tsx` holds the timing and the
crossing with Playwright's real pointer, above the label and flipped below it,
and
`overlay-motion.browser.test.tsx` the motion and grow corner beside the other
overlays'. `cire/host/tests/components/RsvpView.badges.browser.test.tsx` holds
them where the component is used: every badge reached by Tab in row order with
its panel shown at once; its ring drawn on all four sides inside the meta line
that clips it, by pixels, in light and dark; each panel on hover in view, on
top, clear of the badge, on an opaque ground that clears 4.5:1; each
explanation once as the badge's description and never as text, with the panel
closed and open. `RsvpView.badges.touch.browser.test.tsx` holds that a real tap
opens nothing.

### `Orb` — a wait you can see, and a still frame for reduced motion

`Orb` draws one of the nine animations of
[thinking-orbs](https://libraries.dev/orbs) into a canvas: a dotted sphere,
in the text colour it inherits, that moves while something is in progress.
It is decoration. The
canvas is `aria-hidden` with no role, no name and no tab stop, so it belongs
beside words that say what is happening: inside a control with its own label,
or on `/authorize`'s splash, the one page that draws it
(`musubi/social/DESIGN.md` §The orb).

```tsx
import { Orb } from "@shared/ui/ui/orb";

<Orb size={20} state="working" />
```

| Prop | Values | Default |
|---|---|---|
| `size` | `20` or `64`, required: two designs upstream tuned by hand, each with its own dot count, dot size and speed | — |
| `state` | `working`, `searching`, `solving`, `listening`, `connecting`, `weaving`, `composing`, `breathing`, `shaping` | `working` |
| `class` | composed after the defaults | — |

Nothing else is a prop: no speed, pause, colour or rest spread, since a
spread could undo `aria-hidden`. The canvas is `base:inline-block
base:align-middle base:shrink-0`, so the 20px orb sits in a line of text, or
beside a label in a flex row, without breaking it.

**The engine is vendored, not a dependency.** `shared/ui/vendor/thinking-orbs/`
holds upstream's `src/engine/` and `presets.ts` verbatim, its MIT `LICENSE`,
a `README.md` with the pinned commit, and a `types.ts` of ours holding the two
aliases the engine imports (upstream's own file imports React). It sits outside
`src/` so the Tailwind scan `tokens.css` points at `shared/ui/src` does not read
it. `oxlintrc.json` and `.oxfmtrc.json` ignore it, `scripts/verify-vendored.sh`
checks it in CI, and the tree's README has the re-vendor recipe and a command
that checks the files against upstream. The rules for vendored trees are in
[[agent-tooling#Vendored trees]].

**Its export carries a types-only module.** The engine declares a parameter it
never reads, which fails the type check of every consumer that sets
`noUnusedParameters` (`tools/lab`, `musubi/social`, `pulse/web`,
`tools/metrics`). So `package.json` gives `./ui/orb` two conditions: `types`
points at `src/ui/orb-api.ts`, which a consumer's TypeScript reads and stops at,
and `default` at `src/ui/orb.tsx`, which only the bundler follows into the
engine. `orb-api.ts` is a `.ts` and not a `.d.ts` because `skipLibCheck` would
leave a declaration file unchecked. `orb.tsx` declares its `Orb` as the type
`orb-api.ts` declares, so the package's own check fails if the two disagree.
**Nothing under `src/` imports `orb.tsx` by a relative path** (the package's
own tests may): a consumer's type check would follow that import into the
engine and fail. `Button` imports it through the export instead, dynamically,
so the orb is a chunk of its own, fetched by a page that holds a `Button` with a
`busy` prop or draws the orb itself ([[#The orb chunk]]).

**One loop draws every orb.** While at least one orb is mounted, the module
holds one `requestAnimationFrame` loop, one `IntersectionObserver`, one
`ResizeObserver`, one `MutationObserver` on the root element, one
`visibilitychange` listener and the media queries for reduced motion, colour
scheme, forced colours and resolution; they go when the last orb unmounts.
Each frame paints every moving orb from the frame's timestamp, so two orbs of
one state and size stay in phase, and builds each state-and-size frame once
however many orbs draw it. The loop asks for no frame while no orb is moving
on screen, the tab is hidden or motion is reduced. Each orb paints once at
mount and on any prop change, so an orb off screen still shows a frame. Each
paint clears the canvas first.

**It moves for five seconds at most**, then holds one still frame, at the
time upstream's own component uses. Moving content that starts by itself and
runs past five seconds beside other content needs a way to pause it (WCAG
2.2.2); an orb that stops at five needs none, whatever else the page lets the
reader do. The five seconds run from the orb's first moving frame on screen.
**Reduced motion** draws the same still frame from the start, and follows a
change of the preference in either direction. Chromium sends no `change`
event when `matches` is read between the preference changing and the event,
and the loop reads it every frame, so the loop also checks for itself.

**The bitmap** is the box the canvas takes times the device pixel ratio,
capped at 2. The box is `base:size-5` or `base:size-16`, so it follows the
root font size; the `ResizeObserver` measures it after layout, so no orb forces
one, and until it has, the nominal size stands in. A change of ratio (a zoom,
a move to another screen) refits every orb. Callers do not resize the box: the
drawing is tuned for 20 and 64.

**The ink is the colour the canvas inherits** (`currentColor`), read from its
computed style and resolved to sRGB by painting it into a one-pixel canvas, so
an `oklch()` token or a forced-colours system colour reads as the browser
draws it. The near dots take the colour; the far ones fade toward white, or
toward black when the colour's luminance is above 0.179, the point where it
has as much contrast with black as with white, which marks it as ink for a
dark ground. So the orb reads on whatever ground its text is set for: `text-foreground`
on the page, `text-ui-on-accent` in a filled button, `CanvasText` under forced
colours. A moving orb re-reads the colour every frame; a still one when its
props change, when the root element's `class`, `style` or `data-theme`
changes, and when the colour-scheme or forced-colours preference changes. A
still orb whose ancestor below the root changes colour keeps its ink until one
of those.

`cire/invites`, `cire/landing`, `cire/vendor` and `cire/host` leave `orb.tsx`
out of their Tailwind scan (`@source not`), since none draws it. A page there
that starts drawing `Orb` needs its line gone, or the orb renders unsized.

`shared/ui/tests/orb.browser.test.tsx` holds the guarantees in real Chrome,
read back from the canvas's pixels: the still frame under reduced motion, and a
change of preference both ways; motion otherwise, and the still frame with no
frame requested once an orb has moved for five seconds; no painting off screen
or in a hidden tab; two orbs in phase, and orbs of different states drawing
their own frames at once; one frame request per frame for three orbs; no frame
left after the last unmounts, and the shared listeners kept while one of two
stays; the backing store capped at 2×, taken from the measured box, and refit
when the size changes; a line of text left unbroken; ink in the inherited
colour, a light colour mirrored, a coloured one tinting the dots, and a still
orb following a colour change on the root; nine distinct still frames; a clear
before each paint; nothing in the accessibility tree. It also
writes the nine still frames at both sizes on a light and a dark ground to
`e2e-artifacts/shared-ui-orb/`. The lab story is `shared/ui/Orb`
([[component-lab]]).

### Button — a link inside a sentence, and a wait

`Button` is a CVA component ([[#Variant components (Button, Badge)]]): seven
variants, five sizes, `busy`, the press, and the focus every one of them
draws. `buttonVariants` carries every class but `busy`'s, so a link styled as
a button looks and presses the same.

#### Sizes

`default`, `sm`, `lg` and `icon` draw a box: one centred row, glyph and label,
weight 500, no wrapping, at the control type step (`text-ui-base`; `sm` takes
`text-ui-sm` instead). That box group, and the type step, live in each of the
four sizes rather than in the base string, because `inline` must draw none,
and two `base:` utilities for one property tie: the winner would be whichever
Tailwind emits last. `link` takes `underline-offset-4` through a compound
variant on those four sizes for the same reason. Every existing (variant, size)
pair carries the class set it carried before `inline` existed, less one class:
`sm` no longer carries the base string's `text-ui-base`, which its own
`text-ui-sm` overrode. `shared/ui/tests/ui/button-classes.test.ts` holds the
class sets, and the snapshot in `button-default.browser.test.tsx` holds what
they compute to, `sm`'s 13px included.

#### `size="inline"`

A `link` standing alone underlines on hover. A link set inside a sentence
underlines at rest, since its colour alone would not tell it from the words
around it (WCAG 1.4.1), and that is `variant="link" size="inline"`:

```tsx
<p>
  By continuing you accept the{" "}
  <Button variant="link" size="inline" onClick={openTerms}>terms</Button>.
</p>
<p>
  Use a <A href="/recovery" class={buttonVariants({ variant: "link", size: "inline" })}>recovery code</A>.
</p>
```

It draws no box: `display: inline`, no height or padding, underlined with a
2px offset, start-aligned. Size, line height and **weight come from the
sentence**, not from `Button`: a link in a 400 sentence is 400, marked by its
colour and its underline, and adds no height to the line. An `<a>` wearing the
classes wraps with the text, and its focus ring closes round each line it spans
(`box-decoration-clone`). The ring is the base `--ui-focus` ring at
`--ui-radius-control`, flush with the glyphs, and the contrast-theme outline is
the one every size draws ([[#Focus]]).

**A `<button>` stays one box**, as HTML lays out every button, even at
`display: inline`: its words never break with the sentence, and at a phone's
width a label too long for what is left of the line drops whole to the next.
So keep an inline `Button`'s label to a word or two, and give a way to another
screen an `<a href>` wearing `buttonVariants`. `@shared/ui` takes the
`<button>` where `@cire/ui` does not (its `proseLinkClass` is for an `<a href>`,
or a short action ending a line of words, and an action that goes nowhere
otherwise stays a button outside the sentence),
because Musubi writes such actions into a sentence: "No account yet? Create
one" on `/authorize` switches the panel to sign-up, has no address of its own,
and is one of the links inside a sentence `musubi/social/DESIGN.md` names.
`shared/ui/tests/button-inline.browser.test.tsx` holds each of these in Chrome.

#### `busy`

```tsx
<Button type="submit" busy={pending()} disabled={!pending() && !valid()}>
  {pending() ? "Creating…" : "Create profile"}
</Button>
```

While `busy` is true the button:

- keeps keyboard focus — it is not `disabled`, which drops focus to the page;
- is announced as busy and unavailable: `aria-busy="true"` and
  `aria-disabled="true"` (the caller's own `aria-busy` and `aria-disabled` pass
  through when it is not busy);
- refuses activation by any route that reaches its own click handler:
  `Button` always attaches one and, while busy, cancels the click and calls no
  `onClick`. A key press on a focused button and a form's implicit submission
  (Enter in a text field) both reach it as a click, so a `type="submit"`
  button with no `onClick` submits nothing either. A native `on:click`
  listener, another submit button and `form.requestSubmit()` are not refused,
  as `disabled` does not refuse them either, so work that must not run twice
  stays idempotent on the server;
- dims as a disabled button does: `opacity-50`, and `pointer-events-none`, so a
  pointer passes through to what is behind it. **Except while focused from the
  keyboard**: the focus ring is a box shadow, which the button's opacity fades
  with the rest, to between 1.86:1 and 2.69:1 on Musubi's and pulse's grounds.
  So a busy button with keyboard focus stays at full strength
  (`focus-visible:opacity-100`), its ring as strong as when it is not busy, and
  its orb and label still say it is busy;
- draws the 20px `Orb`, state `working`, before its label, in the button's text
  colour (§`Orb`, above). It sets no ink of its own.

*Computed 2026-11-07 — each app's `--ring` blended at 50% over its `--background` in sRGB, as the browser composites opacity, then `contrastRatio` from `@shared/color`: Musubi 2.22:1 light, 2.69:1 dark (2.60:1 on the dark `--card`); pulse 1.86:1 light, 2.18:1 dark. `button-busy.browser.test.tsx` flattens the ring the same way under the package's test stylesheet (2.36:1 at 50%) and holds it at 3:1.*

The caller owns the label: pass the words the wait wants ("Creating…"). Use
`busy` in place of `disabled={pending()}`, and keep `disabled` for the other
reasons a button cannot act; when both are true, `disabled` wins and focus
drops, as it does for any disabled button. So guard those reasons with the
busy signal (`disabled={!pending() && …}`): a reason that turns true mid-wait,
such as a verification widget dropping a spent token, then cannot take focus
away. `busy` is not accepted at `icon`
(no label for the orb to sit beside) or `inline` (no room in a line of text).
It is for plain buttons, not a menu trigger: `DropdownMenu`'s trigger opens
on a mouse press's pointer-down and on the arrow keys' key-down, which the
click refusal does not see.

#### The orb chunk

`button.tsx` imports `@shared/ui/ui/orb` dynamically, through the package's own
export, so the bundler puts the orb and its engine in a chunk of their own and
a consumer's type check stops at `orb-api.ts`. The chunk is fetched once a page
holds a `Button` that passes a `busy` prop (`busy={false}` counts): the first
such button to mount queues one fetch for idle time, or for a timer where the
browser has no `requestIdleCallback`, and a button that turns busy before then
fetches at once. A `Button` with no `busy` prop never fetches it: pulse, which
passes none, emits the chunk and never requests it. Until the module arrives a
20px `aria-hidden` box holds the orb's room, so the label does not move when it
lands. If the fetch fails the box stays and the label and ARIA still say busy;
the next button to turn busy asks for the module again, and Chromium fetches it
anew. `/authorize`'s splash (`musubi/social/src/components/SplashOrb.tsx`)
imports the module the same way, with a 64px box; `Button`'s loaded copy is its
own, so the splash asks again and gets the module the page already has. No
`lazy()` or `<Loading>`: a lazy component suspends to the nearest
`<Loading>` above it, which in musubi is the route's, and blanks the page while
the chunk loads.

*Measured 2026-11-07 — `vite build` of a page holding one busy `Button`: the orb chunk is 16.99 kB, 7.03 kB gzip, as in musubi's build. Served by `vite preview`, the 20px box shows before the orb for 7–11 ms unthrottled, 77–79 ms at 9 Mbps / 60 ms, 193–195 ms at 1.6 Mbps / 150 ms and 539–570 ms at 400 kbps / 400 ms (Chrome network emulation, Playwright, 3 runs each), for a button busy from its first render. A button that mounts first and turns busy after idle time draws the orb at once (`button-busy-preload.browser.test.tsx`).*

#### The props union

`inline` goes with `variant="link"` only, and `busy` with `default`, `sm` and
`lg` only; anything else is a type error where `Button` is used directly.
Through a wrapper whose props `Omit` keys from the union the rules do not
hold: `Omit` keeps the shared keys and widens each to the union of its types.
Every member names `variant`, `size` and `busy`, so none of them drops out
there. A trigger drawn through `render`
(`render={(attrs) => <Button {...attrs} />}`) uses `Button` directly, so the
rules hold there. A caller holding a variant and a size in variables narrows
them per member, as the lab's Playground, `button.browser.test.tsx` and
`button-default.browser.test.tsx` do.

#### Focus

Keyboard focus draws a 2px `--ui-focus` ring, which is a box shadow, and hides the outline only while focused (`focus-visible:outline-hidden`) rather than removing it. A Windows contrast theme (forced colours) drops box shadows and paints that hidden outline in a system colour, 2px wide and 2px off, so focus stays visible there; outside the theme it computes as no outline at all. A pointer press draws neither. `buttonVariants` carries the classes, so a link styled as a button gets the same. The drawn `Checkbox` box, the drawn radio circle and the switch track draw the house outline itself on focus, in every theme ([[#Choice controls — Checkbox, RadioGroup and Switch]]): the same style, width and offset as `Button`'s contrast-theme mark, but the theme paints the box's and `Button`'s in different system colours — under Chromium's emulation on macOS, `rgb(0, 0, 0)` for the box and `rgba(5, 0, 73, 0.8)` for `Button`. `Button`'s ring and outline are fixed at 2px and do not follow `--ui-focus-width` or `--ui-focus-offset`. The defaults are `base:` and so lose to any call site: an `outline-*` class passed to `Button`, or an unlayered app rule that sets `outline` on `:focus-visible`, takes the theme's only focus mark away. `shared/ui/tests/button.browser.test.tsx` holds the contrast theme; `shared/ui/tests/button-default.browser.test.tsx` holds every computed style outside it as a snapshot; and the `token-contract` browser tests in `@musubi/social` and `@pulse/web` check the outline under each app's own stylesheet. See [[browser-tests#Current coverage]].

*Measured 2026-11-17 — a probe in `shared/ui`'s browser tier on macOS: under `emulateMedia({ forcedColors: "active" })`, Tab to a drawn `Checkbox` and to a `Button` and read `getComputedStyle(el).outlineColor` on the box and on the button*

#### Press

While a pointer or a held Space presses a `Button`, it scales to 0.97 on the
press tokens, `--ui-dur-fast` (120ms) on `--ui-ease-out` ([[design-tokens]]
§Motion), and eases back the same way when let go. Every app that draws this
`Button` presses: Musubi, `@osn/auth-ui`'s views and pulse, the owner's choice
of 2026-11-14 on #2034. Cire draws `@cire/ui`'s own `Button`, which presses the
same way on cire's own tokens, and from Enter too (§cire's `Button`, as a
vocabulary, The press).

- **`scale`, not `transform`.** A transform a call site sets stays, and the
  two compose.
- **Not while it cannot act.** Not while `disabled`, even where a caller's
  `pointer-events-auto` lets the pointer reach it, and not while it says it is
  unavailable (`aria-disabled`). `busy` sets `aria-disabled`, so a busy button,
  which keeps keyboard focus and so still reaches `:active` while Space is held,
  does not press.
- **Not at `size="inline"`.** An `<a>` at `display: inline` cannot be
  transformed, so the `<button>` spelling of the same link does not press
  either, and a word never shrinks inside its sentence. Every other size draws
  a box and presses, and so does a link wearing `buttonVariants` at one of them.
- **Not under `prefers-reduced-motion: reduce`.** The rule sits behind
  `motion-safe:`, so the button does not scale at all.
- **The colours fade as before.** `transition-colors` fades ten colour
  properties over Tailwind's 150ms on its own curve, and a transition takes one
  list per longhand, matched by position. So the base string spells the three
  longhands out (`transition-property`, `transition-duration`,
  `transition-timing-function`): the same ten properties and `scale`, with the
  press's duration and curve as the eleventh entry of each. A call site that
  sets `transition-*` on a `Button` replaces the property list, so `scale`
  drops out and the press jumps; a `duration-*` or `ease-*` class moves the
  press off its tokens. Leave all three to the component.

`shared/ui/tests/button-press.browser.test.tsx` holds each of these in
Chromium, with real input, since a dispatched event sets no `:active`; the
snapshot in `button-default.browser.test.tsx` holds the three lists. The lab's
`shared/ui/Button` → `Press` story shows every case ([[component-lab]]).

*Unverified — iOS Safari sets `:active` on a tap only when a touch listener sits on the element or an ancestor, and none of Musubi, pulse, `@osn/auth-ui` or `@shared/ui` adds one; whether a tap shows the press on an iPhone has not been tried.*

### `Field` — a label, a hint and errors, wired to the control

`Field` draws the label, the hint and the errors around a control it does not
draw. It mints the control's id and hands the caller a function argument
holding `id`, `aria-describedby` and `aria-invalid`, to spread onto whatever
control the field holds — an `Input`, a `Select`, a `UsernameInput`:

```tsx
<Field labelTreatment="plain" label="Date of birth" hint={dobHint()} errors={dobErrors()}>
  {(field) => <Input {...field} type="date" value={dob()} onInput={…} />}
</Field>
```

- **Order.** Label, control, hint, errors: siblings in one column, 6px apart
  (`gap-1.5`). The hint is a description, never part of the label, so it never
  joins the control's accessible name. With a hint and an error both showing,
  the error sits under the hint.
- **Wiring.** `aria-describedby` names the errors first, then the hint, so a
  screen reader hears what is wrong before the format note it broke.
  `aria-invalid` is `"true"` while there is an error, and `Input`, `Select` and
  `Textarea` turn their edge to `--ui-danger` on it, through the
  `aria-[invalid=true]:` variant in `control.ts`: Tailwind's built-in `aria-*`
  variants include no `invalid`. The function runs once, so
  an error arriving does not rebuild the control and the caret stays put.
- **Hint.** The secondary ink at `text-ui-xs`, snug. Held, so a hint written as
  JSX is built once, and still tracked: a hint that changes redraws, and one that
  goes takes its `aria-describedby` entry with it.
- **Errors.** Each a line at `text-ui-sm` in `--ui-danger`, 2px apart, inside one
  `role="alert"` group: a screen reader announces a message the moment it
  appears.

Because errors are announced at once, `errors` is for a message after a submit
or when focus leaves the box — a save the server refused, a date that turns out
to be under age. A check that runs as the person types (an email address that
is not yet whole) would interrupt every keystroke and mark a half-typed value
invalid: hold its message until blur or submit before passing it.

#### `labelTreatment`

| Value | Looks like | For |
|---|---|---|
| `caps` (default) | `font-ui-body`, the secondary ink, `text-ui-xs`, `tracking-ui-wider`, upper case | cire's portals and `@cire/ui`, every `Field` cire draws (`cire/host/DESIGN.md`) |
| `plain` | `Label`'s default: weight 500, the full ink, `text-ui-base`, line height 1; family and tracking inherited; the words as written | Musubi and `@osn/auth-ui`: every form field in both but those `Field` cannot hold (an `InfoPopover` beside the label, the `OtpInput` code boxes) (`musubi/social/DESIGN.md` §Form fields) |

Only the label changes; the hint, the errors, the gaps and the wiring are the
same code in both. `labelHidden` wins over either: the label becomes `sr-only`,
a 1px clipped box a screen reader still reads. `field.tsx` and `label.tsx` take
these classes from `label-classes.ts`, which holds no variant helper, so cire's
bundles carry none for a look they never draw; a browser test holds that the two
paint alike. A plain label that wraps sets its lines 1em apart, as `Label` does
everywhere.

Under Musubi's stylesheet a plain label computes to 14px, weight 500,
`--foreground`, no transform, -0.15px tracking and Musubi's system font stack;
its box sits 6px above the control, and an error 6px under it at 13px in
`--destructive`.

*Measured 2026-11-07 — Playwright over `vite build` + `vite preview` of `tools/lab`, story `shared/ui/forms` → `PlainLabels`, 390 and 1440px, light and dark; `getComputedStyle` on the Email label and its first error, `getBoundingClientRect` for the gaps*

**A caller that draws its own error line** passes no `errors` and ties the line
itself. `@osn/auth-ui` does: its line is a `Notice` with the danger mark, and
it marks the control `aria-invalid` only when the input was the problem, not for
a rate limit or an outage, where `errors` always marks it. So the control takes
`field.id`, an `aria-describedby` that joins `field["aria-describedby"]` (the
hint) with the line's id, and its own `aria-invalid`; the line goes in the
child function after the control, so it sits above the hint
(`osn/auth-ui/DESIGN.md` §7).

The label holds only its words. A `<button>` inside a `<label>` is invalid
HTML and its name would join the control's, so `Field` has no place beside the
label: a form that puts an `InfoPopover` there wires that field by hand with
`Label`, as `@osn/auth-ui`'s `Register` does for Email.

`Fieldset` groups controls that answer one question; its legend is the `caps`
label with 6px under it, and it takes no `labelTreatment`.

A call site sets the field's `class` (its width and place in a row), the label's
words (JSX, for a lower-case qualifier inside a `caps` label), and nothing about
how the label, hint or errors look. `shared/ui/tests/field-default.browser.test.tsx`
holds the default exactly — class strings, order and painted values — and runs on
the code before `labelTreatment` existed; `field-plain.browser.test.tsx` holds the
plain label against `Label` and the rest against the default;
`form.browser.test.tsx` holds the wiring, the caret on a rejected save and the
hidden label under both treatments; `tests/ui/field.dom.test.tsx` holds the hint built
once and still following a hint that changes, goes and comes back. The lab stories are `shared/ui/forms` → `Fields`, `PlainLabels` and
`FieldPlayground` ([[component-lab]]).

### `DropdownMenu` — two looks, and rows that are checked, chosen or followed

`DropdownMenu` wraps UI SDK's menu (`@ui-sdk/solid/menu`), presented as a
popover at every width. `DropdownMenuContent` takes `variant`, set once on the
panel and read by every row, label and separator inside it, so one menu cannot
mix two looks:

- **`default`** — the shared look musubi's account menu, pulse's header and
  explore menus, and the lab draw. Its classes are frozen:
  `shared/ui/tests/dropdown-menu-default.browser.test.tsx` reads them back as
  literal strings and checks what they paint, and imports only what the menu
  exported before the accent variant, so it runs on either side of a change.
  Its docblock lists each deliberate change to those strings.
  The panel grows from the corner facing its trigger and shrinks a little as
  it leaves, on the shared motion tokens (§Motion in [[design-tokens]]). UI SDK
  keeps it drawn while that exit runs, and lets it go at the exit's declared
  length plus 50ms if the animation never ends.
  A focused row is marked by its sunk fill and a `pill` trigger by its ring,
  both of which a contrast theme (forced colours) drops, so each hides its
  outline only while focused and the theme paints it there. A hidden outline
  at rest would ring every row in that theme.
- **`accent`** — cire's portal menus: the raised surface at the `md` corner
  with `--elev-2` (an app's own, else `--ui-elev-2`), 6px of padding; rows at
  the small type step in full ink, `px-3 py-2` at the menu-row corner; a
  highlighted row a 10% accent wash with the readable accent ink; a 2px focus
  ring inset by 2px for the keyboard, because the menu scrolls a row flush to
  the edge of a scrolling panel and the panel would clip a ring drawn outside
  it. The panel pops from the corner facing its trigger — the shared
  `--ui-scale-enter` and a fade on the app's `--dur-fast` and `--ease-out`,
  under `motion-safe:` — and has no exit: no transition on it or inside it
  runs once it starts to leave (`data-ending-style`), so it closes at once,
  even while a row's colour is still fading. The colour fade names its
  properties, so the ring never fades in.

`DropdownMenuSeparator` draws its line as the 1px `--ui-hairline` fill in both
looks, across the whole panel in the default one and inset in the accent one.
It is UI SDK's `div` with `role="separator"`, with `border-0`. A contrast
theme replaces the fill with the page colour, so both separators draw their
top border there instead (`forced-colors:border-t`), for the theme to paint.

The rows:

- `DropdownMenuItem` — one choice. With `as="a"` it is a real anchor taking
  `href`, `target`, `rel` and `download`. It keeps only an address a menu may
  lead to — a web page, a path or fragment on the site, `mailto:` or `tel:` —
  and drops any other (`javascript:`, `data:`), whatever its caller checked.
  Opening another tab or window (any `target` but `_self`, `_parent`, `_top`),
  it adds `noopener noreferrer` to the caller's `rel` and drops an `opener`.
  The browser follows the link, never script: choosing the row does not close
  the menu, which closes a task after the link's own click, because an anchor
  taken out of the document during its click goes nowhere, and a tap's click
  can arrive well after the finger lifts. Space clicks it, as Enter does.
  Disabled, it keeps no `href`.
- `DropdownMenuCheckboxItem` — on or off (`checked`, `onChange`), open after
  choosing unless `closeOnSelect`. `indicator="check"` (the default) shows a
  trailing check while on; `indicator="switch"` draws `Switch`'s own track and
  thumb (`switch-classes.ts`), hidden from assistive technology — the row
  carries `menuitemcheckbox` and `aria-checked`.
- `DropdownMenuRadioGroup` (`value`, `onChange`) and `DropdownMenuRadioItem`
  (`value`) — one of several; the chosen row shows the trailing check, so the
  choice never rests on colour alone.
- `DropdownMenuLabel` — a `span` that names its group, in one of three tones:
  `heading`, `identity`, or `eyebrow`, small caps at the widest tracking in the
  secondary ink, for a group label. In a menu the accent marks state — the
  highlighted row, the check, a switch that is on — so a label that cannot be
  chosen does not wear it.

The trailing check and the switch take the readable accent ink and the accent.

**A row's corner** in both looks, and in `MENU_TOUCH` below, is the contract's
menu-row role, `rounded-ui-menu-row`, which falls back to the app's
`--ui-radius-sm` ([[design-tokens#The tokens]]). It is a role of its own so an
app can round its menu rows like its list rows without raising `sm`, which the
drawn `Checkbox`'s 16px box reads too.

**The trigger.** `DropdownMenuTrigger` is a native `<button type="button">`;
`render` draws it as another element, such as a `Button`, by spreading the
attributes it is given: `render={(attrs) => <Button {...attrs} variant="ghost"
size="icon" />}`. A mouse press opens the menu on pointer-down, with focus on
the panel; Enter, Space and a tap open it through the button's click, onto
the first row; the down and up arrows open it onto the first or the last row.

**Opening one in a test.** Send the trigger a whole press: `pointerDown`,
`pointerUp`, then `click`. After a pointer-down on the trigger, the menu waits
for the next pointer-up anywhere on the page. One that comes at least 200 ms
later and has moved picks the row it lands on, or closes the menu off it
(`@ui-sdk/core`'s `menu-api.js`, press-and-release). A test that sends the
pointer-down alone leaves that wait armed, so its next pointer-up — later on a
slow runner — picks a row or closes the menu.
`cire/vendor/tests/components/ProfileMenu.dom.test.tsx`'s `openMenu()` is the
shape to copy.

**Keys.** The arrow keys, Home and End move between the rows that are not
disabled, wrapping from the last to the first and back, and a menu that opens
onto its first or last row lands on the first or last that is not disabled.
Typing a row's first letters moves to the next row that is not disabled and
starts with them, and stays put when only a disabled row does. Letters that
match no row, typed before any has matched, reach the page.

**Placement.** `placement` is a side, or a side and the end the panel lines
up with (default `"bottom-start"`); `gutter` is the gap (default 0, flush) and
`shift` a slide along the anchor. `anchor` places the panel against an
element, a point `{ x, y }` or anything with `getBoundingClientRect()`,
instead of the trigger, and is read again each time the panel is placed. The
panel lines up with the other end of its anchor where its own end would pass
the window's 8px margin and the other passes it by less, worked out again on
each open (`panel-placement.ts`, shared with `PopoverContent`). `modal` is
`"pointer"` by default: a press outside only closes the menu, and the page
neither locks its scroll nor goes inert.

**Where focus goes on a close.** To the first still on the page of a list
that starts with `DropdownMenuContent`'s `finalFocus` (an element, a function
returning one, or a selector). After Escape or a chosen row UI SDK walks the
list: for a menu its trigger opened, the trigger, what had focus before it
opened, where a popup it opened from would send focus, then a nearby control;
for one a handle opened, what had focus before, that popup's target, the
trigger, then a nearby control. After a press outside, where UI SDK moves no
focus, the house menu walks a shorter list once the close has finished —
`finalFocus`, then the trigger and what had focus before, in the same order —
and with none left focus stays on the page. Tab on a menu with a trigger moves on from the
trigger, `finalFocus` or not; on one with no trigger it moves on from where
the shorter list lands. Focus that another control took, such as a
field a touch outside focused, stays there, and `finalFocus="none"` leaves
focus where it falls.

**The close callback.** `onOpenChangeComplete(false)` runs on every close that
finishes, whatever closed the menu, two microtasks after UI SDK's own: focus
is back by then, so focus moved there stays, and a caller that waits a frame
for the panel to leave and then opens the menu again hears the close first. A
close that an open cuts short, before its panel has left, never finishes and
runs nothing, so a caller that keys work to the close drops that work in
`onOpenChange(true)`: musubi's `AccountMenu` drops a pending "Add a profile"
there.

**Where cire draws it.** Every portal menu is the accent look: host's account
menu, wedding switcher, a guest's seat menu (radio rows, each table's count in
the secondary ink), the narrow household list's one menu (§One popup for a
list) and the invite builder's phone menu; the vendor portal's account menu,
its account row a link row; and the message info in both portals' enquiry
threads (`@cire/ui`'s `MessageThread`). A trigger with a look of its own — an
avatar, a wedding's name, a seat's "Seat", the builder's place pill — is a
plain button the trigger draws through `render`, as it would a `Button`:
`shadcn/no-restyle` lets a `DropdownMenuTrigger` take layout classes only. The
guest site's `LinkMenu` draws no house menu and takes `MENU_TOUCH` (below).

**Inside a `Modal`** the panel portals into the last open modal dialog in
document order (with two open, the top layer stacks them in the order they
opened, so the last is on top; `portal-mount.ts`, shared with
`PopoverContent`), so a click on a row lands. With no modal open it portals
to `<body>`. Where the browser has the Popover API the panel paints in the top
layer, so neither a dialog's scroll box nor a `frame` modal clips it. No test
holds a `DropdownMenu` inside a `Dialog`, or a `Popover` or `Tooltip` opened
from one of its rows, and no call site draws either.

**`menu-classes.ts`** holds every class the menu renders. **`menu-touch-classes.ts`**
holds `MENU_TOUCH`, the rows of a menu drawn without the house menu: the guest
site's link menu, which paints in the top layer inside the guest sheet and
loads no menu library. Its panel is `min-w-56`, `p-2` with a 4px gap, on
`shadow-lg`; its rows are 44px, a guest's touch floor, at the menu-row
corner, in the secondary ink, filled with the accent under the pointer, for
the keyboard (`focus-visible`) and while pressed — never on focus alone, since a tap focuses the link it
lands on and a filled row then reads as chosen. Its outline is hidden, not
removed, so a contrast theme, which drops the fill, paints the outline
instead. `menu-touch-classes.ts` imports nothing, and `menu-classes.ts` only
the corner classes in `panel-placement.ts`, which `PopoverContent` draws as
well. They are two files so a stylesheet can leave out the menu it
does not draw: `cire/invites` excludes `dropdown-menu.tsx` and
`menu-classes.ts` with `@source not`, and `cire/landing` all three. A page
there that starts drawing a menu needs its line gone, or the menu renders
unstyled.

`shared/ui/tests/dropdown-menu.browser.test.tsx` holds the rows' keys and
pointer, disabled rows under the keys and typeahead, the link rules, the
modal mount, placement and `anchor`, both looks' exits, where focus goes
after each kind of close, the close callback, the accent look's focus ring,
motion and its contrast on cire's two ramps, its separator with and without a
contrast theme, the touch row, the accent and touch rows' corner, and the
handle.

### Table and its pinned cells

`Table` is the table's frame, `Th` a column head, `Td` a cell. It has two
scroll modes.

- **`scroll="box"`, the default** — the box scrolls sideways so a wide table
  never takes the page with it, and it is a named, focusable region so its far
  columns are reachable from the keyboard. `label` is required: WebKit does not
  make an overflow container focusable on its own, so the box carries
  `tabindex="0"`, and a focusable region needs a name.
- **`scroll="page"`** — the box clips sideways (`overflow-x: clip`), so the page
  stays the scroller and a pinned head row sticks to the page under the call
  site's offset. No tab stop and no region: the call site names the `<table>`
  by its caption or `aria-label` / `aria-labelledby`, and must never draw it
  narrower than its columns, since a clipped column is gone. Cire's RSVP and
  household tables use it under the host portal's stuck stack
  (`cire/host/DESIGN.md` §The stuck stack). A union type: `label` belongs to
  box mode only. Page mode passes no other attribute to its `<table>`: a table
  that draws only some of its rows sets `aria-rowcount` on it from its body
  (`tbody.closest("table")`), as the RSVP table does, and removes it when its
  body unmounts.

`frame="none"` drops the box's border and radius, for a table inside something
that already draws its edge. `Th srOnly` keeps a head in the table for
assistive technology — its words hidden, in sentence case, its row given no
height — for a table whose visible heads are a copy held elsewhere.

A sticky cell sticks to the nearest box that scrolls ([[frontend-patterns]]
§`position: sticky` resolves its offsets against the scrollport). In page mode
that is the document: pin the head row and give it the offset of whatever is
stuck above it.

```tsx
<Table scroll="page" class="[&>table]:table-fixed">
  <caption class="sr-only">RSVPs for Reception</caption>
  <thead>
    <tr>
      <Th pin="top" class="top-[calc(var(--chrome-h)+var(--bar-h,0px))]">Guest</Th>
      <Th pin="top" class="top-[calc(var(--chrome-h)+var(--bar-h,0px))]">Status</Th>
    </tr>
  </thead>
  <tbody>…</tbody>
</Table>
```

In box mode, for a long table whose head row and first column must stay on
screen, the call site gives the box a height to scroll within and pins the
cells:

```tsx
<Table
  label="Replies"
  class="relative isolate max-h-[calc(100svh-<top bar and a margin>)] scroll-pt-<head row> scroll-ps-<pinned column> overflow-y-auto"
>
  <thead>
    <tr>
      <Th pin="top-start">Guest</Th>
      <Th pin="top">Status</Th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <Td pin="start">Ada Sharma</Td>
      <Td>Attending</Td>
    </tr>
  </tbody>
</Table>
```

| `pin` | On | Holds the cell | Layer |
|---|---|---|---|
| `top` | `Th` | at the top of the box | 2 |
| `top-start` | `Th` | at the corner: top and start edge | 3 |
| `start` | `Td` | at the start edge | 1 |

A pinned cell paints `--ui-ground`, so the rows passing under it never show
through. That is only invisible on a table set straight on the page ground; on
a tinted card it reads as a band. The start column and the corner carry a
full-strength hairline on their end edge, which says where the held column
stops once the others slide beneath it; the row rules stay at 40%. On the box,
`isolate` keeps the layers inside it; `relative` makes it the containing block
for any `sr-only` text in its cells ([[frontend-patterns]] §`sr-only` is
`position: absolute`); and scroll padding a little larger than the head row and
the pinned column keeps a focused control clear of the pinned cells. Pin a
column only where the box can scroll sideways: each pinned cell costs every
scrolled frame.

`pin` is a variant because `shadcn/no-restyle` refuses a cell's colour and
border from a call site (§What a call site may set, below). The position
classes alone would leave a transparent cell the rows show through.
`shared/ui/tests/data.browser.test.tsx` holds it in real Chrome: the head row
at the top and the first column at the start of a box scrolled both ways, each
painted over what passes beneath, opaque over white and over black alike, with
the full hairline at its end edge, and a plain cell left transparent and in
flow; and in page mode, the head row held to the page at the call site's
offset rather than at 0, with no tab stop and no region. Its users are cire's
RSVP table ([[cire-rsvp-table]]) and household tables, in page mode.

## Importing

Each layer has its own specifier shape, and they do not agree on default versus
named. `@shared/ui` exports a **named** binding per component. `@osn/auth-ui`
exports a barrel _and_ a subpath per view. `@cire/ui` is mixed: its thirty
components — `availability-calendar`, `availability-mark`, `button`, `card`, `combobox`, `dietary-presets`, `dietary-presets-popover`,
`disclosure`, `enquiry-details`, `eyebrow`, `file-input`, `help/avatar-dot`, `help/help-form`, `help/help-page`, `help/ticket-entry`, `help/ticket-list`, `help/unread-dot`, `late-in`, `loading`, `message-thread`, `note`, `person-avatar`, `require-auth`, `reveal`, `segmented-tabs`, `session-outage`, `sign-in-panel`, `skeleton`, `skeleton-outline`, `wordmark` — are **default** exports, while `sign-in-card-class`, `sign-in-press` and `avatar-trigger-class` are named,
`card` carries named `cardClass` / `cardBoxClass` / `CardCta` / `CardCtaButton` beside its
default, `availability-mark` a named `AvailabilityDisc` and `AVAILABILITY_WORD`, `combobox` the `ComboboxOption` type, `enquiry-details` a named `EnquiryDetailsBox`, `help/help-form` the `HelpFormProps` and `SendOutcome` types, `help/help-page` the `HelpPageProps` type, `help/ticket-list` the `HelpTicket` type, `help/ticket-entry` the `HelpMessage`, `TicketEntryProps`, `WriteAgainOutcome` and `CloseOutcome` types, `message-thread` the `MessageThreadItem` and `MessageThreadReply` types, `session-outage` a named `RetryAction`, `eyebrow` a named `eyebrowClass`, `lib/glass` a named `GLASS_FILL`, `lib/optional-label` a named `optionalLabel`, `lib/status-mark` named `TICK_PATH`, `QUESTION_PATH` and `MARK_EDGE`,
`sign-in-panel` the `SignInAuth` type, `skeleton` the `SkeletonStandIn` type, `skeleton-outline` the `SkeletonOutlineProps` type, `sign-in-press` `createSignInPress` and `SIGN_IN_PENDING_RESET_MS`, and
`wordmark` a named `WordmarkPlaceholder`. `sign-in-card.astro`, `site-footer.astro` and `legal-layout.astro` are Astro components, imported by default. So a named `Button` import from `@cire/ui/button` resolves to nothing:

```typescript
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { clsx } from "@shared/ui/lib/utils"; // conditional class joining

import { SignIn } from "@osn/auth-ui/SignIn"; // or: import { SignIn } from "@osn/auth-ui";

import CireButton from "@cire/ui/button";
```

## Dependency stack

| Package                    | Role                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `@ui-sdk/solid`, `@ui-sdk/core` | Headless UI primitives (Calendar, Dialog, DropdownMenu, Popover, Tooltip, Tabs); each app that renders one imports `@ui-sdk/core/layer.css` above Tailwind and excludes `@ui-sdk/core` from Vite's `optimizeDeps` |
| `class-variance-authority` | Type-safe variant definitions for Button, Badge                                             |
| `clsx`                     | Conditional class string joining                                                            |

These are dependencies of `@shared/ui`. Consuming apps get them transitively — no extra installs needed.

The orb's drawing engine is not a dependency: it is upstream source vendored into
`shared/ui/vendor/thinking-orbs/`, with no entry in `package.json` or
`bun.lock` (§`Orb` above).

> [!note] UI SDK is not free everywhere
> `cire/invites` and `cire/landing` ship no UI SDK: they draw `Modal`, the
> platform `<dialog>`, which imports nothing from it
> (`shared/ui/tests/ui/modal-imports.test.ts`). UI SDK's popup code alone is
> about 48 KB gzip ([[ui-sdk-pilot]]). Which of `Modal` and `Dialog` to reach
> for is in [[native-dialog-over-kobalte]]; the budgets are in
> `scripts/bundle-size-budgets.txt`, and the rules they obey in
> [[bundle-size-guards]].

> [!note] UI SDK under `cire/host`
> `cire/host`'s `ColorPicker` sits on UI SDK's colour picker inside this
> package's `Popover`, and its `CommandPalette` on UI SDK's dialog
> (`@ui-sdk/solid`, pinned to a beta). [[ui-sdk-pilot]] says what the pilot
> measured, why every primitive here moved to UI SDK, and what `cire/host`
> ships with Kobalte gone.

## Class composition: the `base:` prefix and `clsx()`

Two tools handle class composition: one source convention and one function. There is no runtime class merger. A component's defaults lose to a caller's classes through the cascade, so nothing has to settle Tailwind conflicts in JavaScript.

### `base:` prefix — component defaults (zero-specificity via CSS)

Component files write `base:` prefixed classes directly in source strings. These compile to `:where()` selectors with zero CSS specificity, so any consumer class automatically wins via cascade — no runtime JS needed:

```typescript
import { clsx } from "clsx";

// In a component file:
<div class={clsx("base:bg-ui-surface base:rounded-ui-lg base:border", local.class)} />

// base:bg-ui-surface compiles to :where(.base\:bg-ui-surface) { … } — zero specificity
// Consumer passes class="bg-card/50 rounded-md" → wins via CSS cascade
```

> **Note:** The `base:` prefix must be written literally in source strings. Tailwind v4's scanner does static analysis and cannot resolve runtime transforms.

### `clsx()` — conditional class joining (no conflict resolution)

Use for composing class sets, conditional classes, and signal-driven toggles:

```typescript
import { clsx } from "@shared/ui/lib/utils";

clsx("px-4 py-2", isActive && "font-bold", props.class);
```

`clsx()` keeps every class it is given. When two of them set the same property, both reach the DOM and the stylesheet decides, whatever order they were joined in. So never join two unprefixed utilities that conflict; make one the other's alternative instead (`isActive ? "bg-ui-accent" : "bg-ui-ground"`). The one conflict that has to resolve, a component default against a caller's class, is the `base:` prefix's job. What a caller may pass a shared component at all is narrower; see §What a call site may set, and what it may not, below.

**Rule**: component files use `base:` prefixed strings + `clsx()`. Consumer code uses `clsx()`. Do not add a runtime merger such as `tailwind-merge`: `base:` already settles the conflict a merger would, at no runtime cost.

## Performance guidelines

### Prefer a `class` object for reactive class toggles

Solid 2's `class` takes a string, an object or an array. Given an object, or an array of strings and objects, Solid adds and removes each class on its own as its key's value changes, without touching the rest; a key or string with spaces names each class in it. Given a string, as a `clsx()` call returns, every signal change recomputes the whole string and writes the whole `class` attribute.

For static or low-cardinality elements (a few buttons, a card header), `clsx()` is fine. But inside `<For>` loops or any hot path that renders many items, prefer an array of the fixed classes and a toggle object:

```tsx
// Prefer this in <For> loops:
<button
  class={[
    "rounded-ui-md px-3 py-1.5 text-ui-sm font-medium",
    {
      "bg-ui-accent text-ui-on-accent": isActive(),
      "bg-ui-ground text-ui-ink": !isActive(),
    },
  ]}
>

// Avoid this in <For> loops:
<button class={clsx("rounded-ui-md px-3 py-1.5 text-ui-sm", isActive() ? "bg-ui-accent" : "bg-ui-ground")}>
```

### Use `createMemo` for filtered/mapped arrays

When passing a derived array to `<For>`, wrap it in `createMemo` so the array reference is stable unless the actual contents change:

```tsx
// Good — stable reference, <For> only diffs when filter result changes
const visibleTabs = createMemo(() => tabs.filter((t) => t.show()));
<For each={visibleTabs()}>{...}</For>

// Avoid — new array on every render, <For> diffs all items every time
<For each={tabs.filter((t) => t.show())}>{...}</For>
```

### One popup for a list, not one per row

Each `Popover` or `DropdownMenu` root builds its state, ids and positioning
context when it mounts, opened or not. One per row of a long list — a menu on
each household's "⋯" — is hundreds of roots of which the reader can open one.
`Tooltip` mounts its root only while its panel is open, so a badge in every
row costs a button and a hidden span (§`Tooltip` above). Draw the rows'
controls as plain buttons and mount the popup once:

- **A menu**: one `DropdownMenu` with no `DropdownMenuTrigger`, its `anchor`
  an object whose `getBoundingClientRect()` finds the pressed button again each
  time the panel is placed. `DropdownMenuHandle`, a child of the root, hands
  the root's menu to a `ref`, and the buttons call its `open("first")` (Enter,
  Space, the down arrow), `open("last")` (the up arrow) or `open(true)` (a
  click), as the menu's own trigger does, so focus lands where a keyboard user
  expects. `DropdownMenuContent` takes `finalFocus` naming that button, so
  every close gives focus back to it, and an `aria-label` to name the menu.
  Work keyed to the close (`onOpenChangeComplete(false)`) is reset on every
  open, since a close an open cuts short reports nothing. The household
  list's "⋯" (`cire/host/src/components/GuestTable.tsx`).
- **A popover**: one controlled `Popover` with no trigger, `PopoverContent`'s
  `anchor` set to the pressed button, `initialFocus="content"`, and
  `finalFocus` naming the button. Its `onOpenChange` ignores a close whose
  `details.event` lands on the open button (`"outside-press"` for the press,
  `"focus-out"` for the focus it takes), so the button's own click toggles it.
  UI SDK neither closes nor moves a panel whose anchor leaves the page, so the
  button's `onCleanup` closes it. The editor's cut-short event heads
  (`GuestsEditor.tsx`).
- **A tooltip on an icon button**: cire's host portal draws one panel for the
  page from `data-tip` attributes (`cire/host/src/components/ActionTip.tsx`).

A list of a few rows needs none of this.

### Bundle size: the `base:` variant instead of a runtime merger

Component files write `base:` prefixed classes directly in source strings (e.g. `"base:bg-ui-surface base:rounded-ui-lg"`) and compose with `clsx()`. The `base:` custom variant (`shared/design-tokens/src/tokens.css`) compiles to `:where()` selectors with zero specificity, so any unprefixed consumer class wins via CSS cascade. No merge step runs in the browser, and no app ships a class-merging library. A runtime merger would add weight to every app that called it, to settle a conflict `base:` already settles.

> **Important:** `base:` prefixes must be written directly in source strings, not generated at runtime via a function. Tailwind v4's JIT scanner does static analysis of source files — it cannot see classes produced by a runtime transform.

## Tokens: what an app has to declare

Components are written against the `--ui-*` contract — `bg-ui-surface`,
`text-ui-ink-secondary`, `text-ui-sm`, `rounded-ui-md`, `border-ui-hairline`.
The full vocabulary, its contrast floors and the conformance harness are in
[[design-tokens]]; what a _consuming app_ owes the components is two things in
its root stylesheet:

1. **`@import "@shared/design-tokens/tokens.css"`.** That file carries the
   `@custom-variant base (:where(&))` the primitives need, and the `@source`
   lines for every shared package that writes contract classes —
   `shared/ui/src`, `osn/auth-ui/src`, `shared/toast/src` and
   `shared/sortable/src`. No app declares any of those itself; the paths in that
   file resolve against its own real location rather than through the
   `node_modules` symlink.
2. **A `--ui-*` mapping block**, anywhere in the cascade above the components,
   pointing the contract at the app's own colour names. The app keeps its own
   vocabulary — `bg-card` in pulse, `text-gold` in cire — and maps once.

```css
/* pulse/web/src/app.css */
@import "tailwindcss";
@import "@shared/design-tokens/tokens.css";

:root {
  --ui-ground: var(--background);
  --ui-surface: var(--card);
  --ui-ink: var(--foreground);
  --ui-accent: var(--primary);
  --ui-on-accent: var(--primary-foreground);
  /* … */
}
```

`pulse/web/src/app.css` and `cire/host/src/styles/global.css` are the two worked
examples — one mapping a shadcn ramp, one mapping cire's two OKLCH ramps.

> [!important] A product package's `@source` goes in the app, never in the contract
> `@cire/ui` lives outside every app that renders it, so each cire surface adds
> `@source "../../../ui/src";` to its own `global.css`. That line must **not**
> move into `@shared/design-tokens`: a shared file pointing at a product package
> inverts the layering and would scan cire's classes into every musubi, pulse,
> lab and metrics build.


_Measured 2026-09-17 — `grep -o 'base:bg-border\|base:border-border' shared/ui/src/ui/*.tsx | cut -d: -f1 | sort | uniq -c`_

## Component patterns

### Variant components (Button, Badge)

Use CVA for components with discrete visual variants:

```tsx
import { Button } from "@shared/ui/ui/button";

<Button variant="default">Primary action</Button>
<Button variant="secondary" size="sm">Secondary</Button>
<Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
<Button variant="destructive">Delete</Button>
```

For links that need button styling, use the exported `buttonVariants` function:

```tsx
import { buttonVariants } from "@shared/ui/ui/button";

<A href="/settings" class={buttonVariants({ variant: "secondary", size: "sm" })}>
  Settings
</A>;
```

Every size, the link inside a sentence, the `busy` wait, the press and
keyboard focus are in [[#Button — a link inside a sentence, and a wait]].

`ghostDanger` is muted ink at rest and `--ui-danger` ink on hover, with no
hover fill: red text on `--ui-surface-sunk` measures 4.34:1 in Musubi's light
theme, under the 4.5:1 floor, so the ink alone marks hover and the red sits on
the page or card the button already stands on. `ghost` keeps its fill, since
its ink stays `--ui-ink`.

**`Badge`'s weight.** The label reads the contract's title weight through `font-ui-title`, so an app sets it once with `--ui-weight-title`, for every shared part that reads it, rather than per badge with a class. Where no app maps it the weight is 600, which is what pulse draws; Musubi maps 500 and draws no `Badge`, and the lab draws Musubi's 500 except in `BadgeWeights`' unmapped column, which lends `initial` ([[design-tokens]], §The tokens). The `eyebrow` treatment sets size, case and tracking and leaves the weight alone. A badge is a label, not a control: it carries no focus classes, so a caller never inherits a ring drawn on `focus` with the outline removed, which §Focus above rules out. `shared/ui/tests/badge.browser.test.tsx` checks 600 unmapped and 500 under a wrapper that sets the token, for every variant in both treatments; `shared/ui/tests/badge-default.browser.test.tsx` holds every computed style of the unmapped badge as a snapshot, which a change that moves pulse's badges must rewrite in the open.

### Overlay components (Dialog, Popover, Tooltip, Tabs)

These wrap UI SDK's primitives with styling. They provide proper accessibility by default:

```tsx
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@shared/ui/ui/dialog";

<Dialog
  open
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>Modal Title</DialogTitle>
    </DialogHeader>
    {/* content */}
  </DialogContent>
</Dialog>;
```

Key behaviours you get by default:

- **Dialog** — UI SDK's, portaled to `<body>`, overlay click dismisses, Escape key dismisses, focus trapped, and the page behind it `inert` but for the app's toaster (`persistentElements`) and every live region on the page as it opens (`aria-live`, `status`, `alert`, `log`, `<output>`), which UI SDK keeps readable with whatever is inside it, so a toast or a status line stays announced and a live region holds no control (§`Notice` above); a node added to `<body>` after it opens is not made inert. Its entry starts a frame after it mounts, and any CSS transition that starts inside the panel in that first frame is finished at once, so a child that runs its own transition from its first frame (an `@starting-style` entry) starts it a task after it mounts, as `CheckEmailView`'s Resend fill does, so a view drawn with the dialog, such as a sign-up wait the sheet reopens on, still drains. Under happy-dom a closed panel leaves the page in the same flush; a test of what happens while its exit runs makes one that never ends, as `osn/auth-ui/tests/helpers/motion.ts`'s `exitThatNeverEnds()` does ([[testing-patterns#Writes queued past a test's end]])
- **Popover** — UI SDK's, portaled, auto-positioned, outside press and Escape dismiss; focus moves in only with `initialFocus` (§`Popover` above)
- **DropdownMenu** — UI SDK's, portaled, roving focus by arrow keys, typeahead, both passing over disabled rows; §`DropdownMenu` above for its looks, rows and where focus goes
- **Tabs** — UI SDK's, drawn in place: `role="tablist"` / `role="tab"` / `role="tabpanel"`. The arrow keys move along the list and choose the tab they land on, wrapping at either end, and Home and End go to the first and last; a disabled tab takes the focus and is never chosen. The root reports a choice through `onValueChange`, and a held `value` moves only when its caller sets it. A tab points `aria-controls` at its `TabsContent` only while that panel is on the page, so pulse's guest list, which draws no panels, points at nothing. Name the list with `aria-label` or `aria-labelledby`. The chosen tab sits on the accent, and in a forced-colours theme, which drops that fill, it is underlined; a disabled tab is dimmed to half and takes no hover fill. A tab fades only its colour and background, on `--ui-dur-fast`, so its focus ring arrives at once. A tab and a text-only panel, which UI SDK makes focusable, both show the browser's own focus ring (`tests/tabs.browser.test.tsx`, inside a `Modal`)
- **Tooltip** — hover and keyboard focus, the words as the label's description, the panel hidden from assistive technology; §`Tooltip` above says why
- **Switch** — not UI SDK's: a native `<input type="checkbox" role="switch">`, visually hidden inside its label beside a painted track, so Space toggles it and it is announced as a switch. The element carries everything a switch needs, so a form-control layer would add bytes for nothing. Controlled: it shows `checked` and nothing else. Use it where flipping it *is* the action, and a `Checkbox` for a choice saved later with a form. `readOnly` is for someone who may read the setting but not change it — it stays in the tab order, announced as read-only, at full contrast — and `busy` holds it read-only and announced as busy while a change saves, so it keeps focus. `disabled` removes it from the tab order; prefer `readOnly` whenever the state is worth reading

**A closing panel stays drawn through its exit.** `Dialog`, `DropdownMenu`,
`Popover` and `Tooltip` sit on UI SDK, which keeps a closing popup drawn, in
`data-ending-style`, while the animations and transitions its exit starts in
the same turn run, and lets it go at the longest declared run plus 50ms if
one never ends; `cire/host`'s droplet popovers rely on it. A `Dialog` sheet
below `md` leaves on transitions alone. Nothing inside a closing `Dialog`
panel transitions (`[&[data-ending-style]_*]:transition-none`), so a child's
hover fade cannot hold the exit. From the close until the panel has gone, a
clear shield over the page (`data-dialog-shield`) takes any press, so a press
on the fading scrim reaches nothing beneath it. The accent `DropdownMenu`
stops every transition on and inside its panel at the close, so it leaves at
once (§`DropdownMenu`).

**`DialogTitle`'s weight is the contract's title weight.** It reads
`--ui-weight-title` through `font-ui-title`, which falls back to 600, so an app
that maps nothing draws a semibold title, and an app whose
house style stops at 500 maps the token once ([[design-tokens#The tokens]]).
No call site sets it with a class: `shadcn/no-restyle` refuses typography on
`DialogTitle` ([[#What a call site may set, and what it may not]]).
`shared/ui/tests/dialog-default.browser.test.tsx` holds what pulse draws today —
the unmapped title's whole computed style as a snapshot written before the title
read the token, and the panel entering from 0.96 over 120ms and leaving to 0.98
over 80ms for its cards; its share sheet slides below `md` ("A sheet slides; a
card fades", below) — so a `-u` that rewrites it changes pulse and needs the owner's
approval. `dialog.browser.test.tsx` checks the title follows the token set on an
ancestor. Musubi maps the token to 500 and `--ui-text-md` to its 14px title
step, so its dialog titles draw 14px at 500. Overlays that fade without
scaling are an app's choice too, made with the two scale tokens rather than a
prop; Musubi makes it ([[design-tokens#Motion]]).

**`Dialog`'s shadow, scrim and sheet corners are the contract's.** The panel
casts `--ui-elev-2`, as `Modal` and a raised `Card` do, and the overlay paints
`--ui-scrim`, the role `Modal`'s `::backdrop` reads too
([[design-tokens#The tokens]]). Neither musubi nor pulse maps either, so their
dialogs cast `0 8px 24px rgb(0 0 0 / 0.12)` over black at 50%. With
`presentation="sheet"` the bottom corners are square at every width below `md`
(767px and under) and the top corners read `--ui-radius-sheet`; from `md` the
sheet is the centred card, round on all four at `--ui-radius-lg`. No class on
the panel rounds it at a breakpoint under `md`: Tailwind emits a min-width
query after the `max-md` ones, so it would round the sheet's bottom corners.
`shared/ui/tests/dialog.browser.test.tsx` holds the shadow and the scrim,
mapped and unmapped, and the sheet's corners at 390, 700, 767, 768 and 1440px.

**`presentation="bottom"` is the sheet at every width.** The same place,
corners, inset, slide, scrim and drag-to-close as `sheet` below `md`, with no
`max-md:` gate, for a caller that decides for itself when a sheet is wanted:
cire's host portal mounts its phone module menu only while its shell's
container is narrow, which a window breakpoint cannot see. A `bottom` panel
never takes the centred card's place or shape, so nothing in it fights the
card's centring. `shared/ui/tests/dialog-drag.browser.test.tsx` holds it flush
at the foot and full width at 1280px, its title row the handle, and a drag
closing it; the lab's `shared/ui/overlays/DialogBottomSheet` shows it.

**A sheet slides; a card fades.** Below `md`, `presentation="sheet"` rises
from its own height below the bottom edge over `--ui-dur-slow` (320ms) and
falls back over `--ui-dur-base` (200ms), both on `--ui-ease-sheet`, at full
opacity and unscaled, and its scrim fades on the same pace: the owner's
choice for every sheet ("B: slide up", #2045, 2026-11-13). It runs on CSS
transitions, so a sheet closed part-way up, or reopened part-way down, turns
round from where it is; focus goes back to the trigger only once it has
slid out. Under reduced motion it does not slide: it fades in and out with
its scrim, in place, on the same pace and curve, with no transform on any
frame, the owner's choice of 2026-11-14 ("you can do fade in and fade out
for reduced motion right?"); the card shows and hides at once. From `md` the
sheet is the card again and runs the card's motion,
and `presentation="centred"` is unchanged at every width. `DialogContent`
draws its own backdrop with the same `presentation`, so the scrim fades on
the sheet's pace. A call site adds no motion class, and none may set `transform` or
`opacity` on a sheet below `md`: the slide is on `transform`, and the
reduced-motion fade on `opacity`. How it is built, and why the
slide is not on `translate`, is in [[design-tokens#Motion]];
`shared/ui/tests/overlay-motion.browser.test.tsx` ("a sheet's slide") holds
it, and the lab's `DialogSheetSlide` story shows it ([[component-lab]]).

**A sheet drags down to close.** Below `md` a finger or a pointer pressed on
a sheet's `DialogHeader` moves the panel with it, one to one from the first
pixel, and the scrim fades by the share of the panel's height it has moved.
Pressed in the body, it moves the panel only when its first move is down and
the body, with every box between the press and the panel, is scrolled to its
top, after a slop of 8px for a finger or 4px for a mouse, from where the
panel is then; a scrolled list scrolls, and a press in a text field, a
`select` or `contenteditable` is the field's. `DialogHeader` is the handle:
inside a sheet below `md` it takes no touch scroll or text selection and
shows the grab cursor, and no grabber bar is drawn. Up past rest the panel
gives on iOS's rubber band. Let go past a quarter of its height, unless the
finger's last move was a flick back up, or after a flick down of 0.4px/ms
over at least 24px of travel, it closes through the dialog's controller with
the reason `"swipe"`, so the host's `onOpenChange(false)` decides; otherwise, or when
the host keeps it open, it goes back. Both ride a spring started at the
panel's speed ([[design-tokens#Motion]]), a close ending once 3px are left;
Cancel, Escape and the scrim keep the 200ms exit. A press on a sheet springing back, or rising as it opens,
stops it under the finger once the finger moves; a tap goes through, and the
one click a drag past its slop would make is swallowed. A sheet already
closing is not caught. Under reduced motion the drag still follows the
finger, a close fades where the sheet was let go, and a return fades out,
moves to rest unseen and fades back in. From `md` the card never drags. The
owner chose it on #2288 (2026-11-23: "Soft spring, 300-360ms", "Follows
finger, fades on release", "Title row, plus body at its top; no grabber",
"Yes, those numbers"). UI SDK's own sheet presentation is never loaded: the
drag is `DialogContent`'s (`sheetDrag` in `dialog.tsx`, its numbers in
`sheet-drag.ts`). As the sheet is let go to close, the drag sets the
speed-matched exit and asks to close; when the open state turns false, in the
same turn and before UI SDK reads the exit, it hands its inline hold back, so
the sheet slides out from where the finger left it. A host that refuses
finds the hold still in place and the sheet springs back. A host that closes
it while a finger holds it ends the drag, and the sheet slides out from where
it was.

`Dialog` takes `dismissible`: `false` while the host refuses to close,
as `StepUpDialog` does while a call it started runs, as `ProfileOnboarding`'s
"Create a new profile" sheet does while its create request runs (the form
tells it through `CreateProfileForm`'s `onBusyChange`), and as Musubi's
delete-organisation confirmation does while its own runs. The drag
then gives on the rubber band both ways and comes back, and Escape and a
press outside do nothing; a close button inside the dialog is the host's to
disable, as it disables Cancel. `onDismissAttempt` hears each refused
Escape, outside press and back, which is how Musubi's sign-in asks
before it drops a recovery code. A host that refuses only in `onOpenChange`
is safe too — the sheet, still open, springs back — but does not resist. A
host that refuses and closes later springs back first and then slides out
from where it is. The drag owns only the panel's and the scrim's inline
`transform`, `transition`, `opacity` and `box-shadow`
(a copy of the panel in its own colour under it while it is above rest), and
never clears a whole `style`, since `DialogHeader` writes its height there. `shared/ui/tests/dialog-drag.browser.test.tsx`
holds it, with real touches over the DevTools protocol at 390px, and the
lab's `DialogSheetDrag` story shows it.

**A long dialog keeps its title in view.** The panel, sheet or card, is at
most 85% of the window tall at every width and scrolls past that as one box,
footer included. `DialogHeader` sticks to the top of the panel on the
panel's own surface, and draws no line under it: its 1px edge stays,
transparent, so the header is as tall as it was. Once the body has passed
under it, a 16px fade from `--ui-surface` to clear sits there instead, coming
in over the first 16px of scroll on a scroll timeline the panel names. At the
top, and in a dialog whose body fits, nothing is drawn under the header. The
owner chose it on #2034 (2026-11-14: "Take it" — sticky header, 16px fade,
desktop card capped at 85% of the window, hairline fallback where scroll
timelines are unsupported). The fade takes no pointer. The header measures
itself with a `ResizeObserver` and writes `--ui-dialog-header-height` on the
panel, whose `scroll-padding-top` is that height, the 16px fade and 1.5rem for
a field's label and focus mark, so a field reached with Shift+Tab arrives with
its label clear of the header and the fade, a wrapped title included
([[frontend-patterns]] §`position: sticky`). A header taller than a third of
the panel — a long name someone else chose — stops sticking and scrolls away
with the body, so no title can cover the dialog's words or its buttons. UI SDK
wraps focus from one end of the panel to the other without scrolling
(Shift+Tab off the first control lands on the footer's action), so a control
that takes keyboard focus scrolls the panel itself, never the page, the
nearest way into view.
A browser that cannot read `animation-timeline: scroll()` (below Chrome 115
and Safari 26, under this repository's floor of Chrome 111 and Safari 16.4)
keeps the hairline and draws no fade. Under reduced motion the fade ramps the
same way, since it moves nothing and follows only the reader's scroll: the
owner's choice on #2391 (2026-11-18), "Ramp, same as normal". UI SDK puts no
focus-trap element in the panel, so nothing hangs under the footer. A call
site sets no `position`, `overflow` or `max-height` on the panel or the
header. On cire only `cire/host`'s phone menu (`MenuSheet`) draws `Dialog`;
cire's other dialogs are `Modal`. The CSS is
in [[design-tokens#Motion]];
`shared/ui/tests/dialog-scroll-edge.browser.test.tsx` holds it, and the
lab's `DialogScrollEdge` story shows it.

### Choice controls — Checkbox, RadioGroup and Switch

`Checkbox`, `RadioGroup` and `RadioGroupItem` are native `<input>`s inside their `<label>`, like `Switch`, with nothing from UI SDK: Space ticks a box, the arrow keys move between radios of one `name`, a click anywhere on the label ticks or chooses, and `aria-label`, `aria-labelledby`, `aria-describedby`, `aria-invalid`, `disabled`, `name`, `value`, `id` and `required` land on the input itself. Both are controlled, as `Switch` is: the element is put back to the value it was given and `onChange` asks for the new one, so a change the caller refuses never shows as made. A `RadioGroup`'s `value` is required (`""` for none chosen yet); its `name` defaults to a fresh id, since native radios only exclude each other within one name.

**One rule for all three.** Every box, radio and switch in every app is drawn by it; a call site passes no class that moves the control, its gap or its row's height.

| What | The rule |
|---|---|
| Control | The drawn box and circle 16px, the switch's track 20×36, the native box and radio 13px. None shrinks beside long words |
| Resting edge | An unchosen control's edge is `--ui-choice-edge`, at 3:1 or more on every ground and surface, light and dark, in every app that draws one: Musubi and pulse map it to their `--subtle`, cire's apps draw their `--ui-hairline-strong` ([[design-tokens]]). Each app's contract test holds it |
| Dot | A chosen drawn radio's dot is 8px, the one cell of the circle's grid, so layout centres it: 3px of ground between it and the 1px edge. A chosen box's edge takes `--ui-accent-mark`, as a chosen circle's edge and dot do |
| Alignment | The control sits on the words' first line, whatever their length: a slot one line tall (`FIRST_LINE`, `h-lh`) centres it, and the row aligns to the start. Words are set at prose leading (`leading-ui-normal`), drawn and native alike. A box with no words, as in a table cell, is the row on its own |
| Gap to the words | 8px, all three, both boxes |
| Between options | 8px in a column, 16px in a row (twice the gap to the words, so each control reads with its own), both boxes |
| Touch | `touch` on `RadioGroup` or `Checkbox`: below `md` each row is padded above and below by half of what one line falls short of 44px (`max(0px, (44px − 1lh) / 2)`), so a one-line row is a 44px target and a longer one grows by its lines. A group's rows abut, so the space between options is the same whatever their length, and no two targets overlap; the group, or a lone box's row, is pulled back by the same amount, so it sits where it would without `touch` and only what answers a tap grows. `Switch` takes no `touch`: on a phone what answers a tap is its own row, the track and the words |
| Focus | The house outline from the hidden input's `:focus-visible` on the drawn box, circle and track: 2px of `--ui-focus`, 2px off, at once (the drawn parts fade `color`, `background-color` and `border-color` only). The native box draws the same outline on itself. An outline, so a contrast theme keeps it |
| Hover | An unchosen, enabled control's edge turns `--ui-ink-secondary` while its row is under the pointer: the native box's own `:hover`, the drawn box's and circle's through the row (`group/choice`) |
| Disabled | The drawn box, circle and track 50%, the unticked native box 40%; the words stay at full ink, and a caller that dims them (Musubi's deletion flow) dims them itself |

`shared/ui/tests/choice-geometry.browser.test.tsx` holds the rule in Chromium: the dot's centre on the circle's within 0.5px as painted at device pixel ratios 1 and 2, light and dark, beside one line and three; every control on its first line within 0.5px beside one, two and three lines; 8px to the words for all five; a column's options evenly apart, and with `touch` below `md`, 44px rows that abut with the group unmoved; the focus outline on the drawn circle, box and track. `musubi/social/tests/pages/DeleteAccountPage.browser.test.tsx` holds it on the deletion flow's step 2 at 390px and 1280px in both themes.

*Measured 2026-11-17 — `bun run --cwd shared/ui test:browser` (`choice-geometry.browser.test.tsx`): dot off centre ≤ 0.04px; every control ≤ 0.02px off its first line; a `touch` column of one-, three-, one- and two-line options 44, 84.94, 44 and 64.47px tall, abutting, 29px between their words.*

| Prop | Values | What it does |
|---|---|---|
| `box` | `drawn` (default), `native` | `drawn` hides the input and paints a 16px box beside it: small corner (round for a radio), ground fill, a `--ui-choice-edge` edge, the accent and a tick (a dot for a radio) when chosen. Musubi and pulse draw this. `native` shows the browser's own input: ticked, the platform's blue and tick; unticked, no fill, a 1px `--ui-choice-edge` edge, a 2px corner (a radio round), `--ui-ink-secondary` under the pointer, 40% when disabled, only the edge fading. Both states 13px, so ticking moves nothing. Cire draws every box this way |
| `size` | `md` (default), `sm` | The words' step: `text-ui-base` or `text-ui-sm`. On `RadioGroup` for every item |
| `orientation` (`RadioGroup`) | `horizontal` (default), `vertical` | 16px between radios in a row, 8px in a column. Layout only, so no `aria-orientation` |
| `touch` (`RadioGroup`, `Checkbox`) | boolean | Below `md`, 44px targets that move nothing (the rule above) |
| `label` | JSX | Inside the `<label>`, so a link or a second line is the caller's. Native labels are body ink (`--ui-ink`); drawn labels take the ink they sit in |
| `description` (`Checkbox`, `RadioGroupItem`) | JSX | Inside the label under the words, `text-ui-sm` secondary ink. The input is then named by `label` alone (`aria-labelledby`) and described by this, joined with the caller's own `aria-describedby` |
| `note` (`Checkbox`) | JSX | Under the row, outside the label, indented by the box and its gap so its first word sits under the label's. A click on it ticks nothing; the box is described by it. A note that resolves to nothing draws nothing and is not referenced |

The outer element of a `Checkbox` is a `<div>` holding the label and the note, each at its own width, so a note that comes and goes never remounts the input, and only the box and its words answer a click. A cire app also draws every bare native box with the same values in a base-layer rule (`cire/host/DESIGN.md` §4, Checkboxes and radios), for the native inputs that sit outside the parts.

Two guarantees hold beyond a plain client render, for `Switch` too. A page the browser restores (a reload, a back navigation the cache missed) can tick an input before it hydrates, and hydration writes no property, so each part puts the caller's value back once mounted: a box never shows a state the caller does not hold, which matters most for a consent box. And a Windows contrast theme drops `box-shadow` and repaints backgrounds, so the focus mark is an outline, which the theme keeps, and the chosen dot and the switch's thumb keep the text colour. `tests/choice-restore.browser.test.tsx` holds both.

The drawn box is a clipped input, then the painted box, inside the first-line slot. The vendor portal's listing editor draws the native box (`box="native"`), and its soft-shapes test reads the 13px box with a 2px corner. `tests/checkbox.browser.test.tsx` and `tests/radio-group.browser.test.tsx` hold both boxes in Chromium.

### Simple styled components (Input, Label, Card, Textarea, Select)

Thin wrappers that apply consistent base styling and accept a `class` prop for placement: layout, and `gap-*` on `Card`, `CardHeader`, `CardContent` and `CardFooter`. `shadcn/no-restyle` refuses the rest, so a card's room comes from its `padding` prop, not a `p-*` class ([[#What a call site may set, and what it may not]]). `Input`, `Textarea` and `Select` share one box, defined once in `shared/ui/src/ui/control.ts`, so a date and a currency line up in a column:

| Prop | Values | What it does |
|---|---|---|
| `size` | `md` (default, 36px), `sm` (28px), `form` and `form-compact` (34px), `touch` | `md` is a form, `sm` a table row or a filter bar. `form` (12px sides, the base type step) and `form-compact` (8px sides, the small step) are cire's portal fields. `touch` is a guest's field: 46px with 16px type below 640px, 44px from there, so iOS never zooms and the tap target never drops under 44px. Heights are rem, so on the guest site's 17px desktop root a touch field is 46.75px. `Input` and `Select` take a fixed height at every size, so no field's height comes from the platform's font; `Textarea` takes the size's sides and type and grows with its rows |
| `fill` | `ground` (default), `ink` | On `ground`, keyboard focus draws a 2px `--ui-focus` ring 2px off; a Windows contrast theme drops its box shadow, so there `Input`, `Select` and `Textarea` draw a 2px outline instead (`tests/control.browser.test.tsx`). `ink` draws the edge and fill from the text colour at 55% and 4.5%, for a field on a surface the page does not choose (a guest site's section in the couple's colour): focus turns the edge to the accent and draws the 2px `--ui-focus` outline 2px off, with no ring offset to paint a halo; 16px type below 640px; normal letter-spacing, whatever the label above sets. The placeholder is the secondary ink taken 15% toward the text colour, because the well alone takes the secondary ink under 4.5:1 on a light palette such as garden's |
| `face` (`Input`) | `text` (default), `code`, `claim`, `amount` | `code`: mono with wide tracking, for an identifier. `claim`: an invitation's code, centred capitals at `tracking-ui-wider`, 1rem at every width, 16px sides, with the browser's spelling help off and a phone's keyboard in capitals. `amount`: centred |

`controlClass` picks one padding, one type size and at most one letter-spacing for each size, face and fill, because two zero-specificity `base:` classes on one property are decided by the stylesheet's order. With no fill, every string it returns for `sm` and `md` is the one it returned before the fills existed, and `tests/ui/control.dom.test.tsx` pins them with the rendered classes of `Input` and `Textarea`.

**A search field's clear button.** Chromium and Safari draw a clear button inside an `<input type="search">` (Firefox draws none). `controlSearchClearClass(fill)` restyles it, and only a search field takes it: `Input` and the inner input of `ProfileHandleInput` add it when their `type` is `search`, and a field drawn with `controlClass` by hand adds it at its call site, as cire's `FilterSearch` does when its `type` is `search`. `controlClass`, `controlInnerClass` and `composeControl` leave it out, so a text, email or password field, a `Textarea`, a `Select` and a button drawn with `controlClass` carry none of it. The look: `appearance: none`, a 1em square — the field's own type size, no smaller than the 10px Chromium draws at the base step — and an "×" cut by a mask from an inline SVG, filled by `background-color`. At rest the fill is the field's placeholder colour (`--ui-ink-secondary` on `ground`, the 15% mix on `ink`), so it reads at the placeholder's contrast; with the pointer on the button itself, not elsewhere on the field, it takes `--ui-ink`, fading over `--ui-dur-fast` (cire's `--dur-fast` where it has one) on `--ui-ease-out`, as the "@" of `ProfileHandleInput` does, and with no fade under reduced motion. In a forced-colours theme it is `CanvasText` at rest and under the pointer, with `forced-color-adjust: none`, because the theme would otherwise paint the fill the field's own colour and the "×" would vanish. Nothing sets its `opacity`, `visibility` or `pointer-events`: the browser's own rules decide when it shows (Chromium: on an enabled, writable field under focus or hover; Safari: whenever the field holds a value), so a disabled or read-only field shows none. Clearing from the keyboard stays Escape. A production build's Tailwind pass writes `-webkit-mask` beside `mask`, which Chromium before 120 needs. `tests/control.browser.test.tsx` measures it through the DevTools protocol, since `getComputedStyle` cannot reach a user-agent shadow node: Chromium's native box pinned at 10px; then on both fills in a light and a dark ramp the restyle, the rest fill against a plain `Input`'s placeholder, 3:1 against the well, the box against the native one and the type size, and a screenshot of the box whose centre and four arms carry the rest colour and whose corners stay bare; the rest colour with the pointer on the field away from the button and the ink with it on the button; the fade and its reduced-motion cut; nothing on a disabled or read-only field; and, in a forced-colours theme, `forced-color-adjust: none` and a fill equal to a `CanvasText` probe at rest and under the pointer. `tests/profile-handle-input.browser.test.tsx` checks the handle field's button against a plain search `Input`'s, and `cire/host`'s `tests/components/chosen-blocks.browser.test.tsx` holds `FilterSearch`'s on both of cire's ramps: `--text-muted` at 3:1 or more on the pill, `--text` under the pointer, the fade on cire's `--dur-fast`.

**A box around a bare input.** A field that draws something inside its edge beside the input, as `ProfileHandleInput` draws its "@", puts the box on a wrapper: `controlBoxClass(size, class, face, fill)` gives it the height `Input` takes (`CONTROL_HEIGHT`) and the fill, edge, `field` corner, sides, type and letter-spacing `controlClass` gives at the same arguments, as a flex row, and `controlInnerClass(fill, face)` gives the `<input>` inside no edge, fill, padding or outline, the box's full height and font, the fill's placeholder colour and the face's classes. The box reads its states off the input with `has-[…]`: the ground fill's ring on `:focus-visible` (with an outline in a forced-colours theme, which drops the ring's shadow), the ink fill's accent edge on any focus and its outline on `:focus-visible`, the danger edge on `aria-invalid="true"`, which wins over the accent edge, and the dimming on `:disabled`. The fill's body, placeholder colour, edge and fade are the parts `controlClass` uses; the states are written again as `has-[…]` classes, and `tests/profile-handle-input.browser.test.tsx` compares each with a plain `Input`'s. `tests/ui/control.dom.test.tsx` pins every `controlClass` string and rendered `Input` class in a snapshot. `:has()` arrives in Firefox 121, above the floor's Firefox 114 ([[frontend-patterns#Supported browsers]]), so the input draws the house focus outline itself under `@supports not selector(:has(*))`; there the box shows no danger edge or dimming, the "@" stays in the text colour, and the error line under the field still shows.

**`ProfileHandleInput`** draws its "@" inside that box, right against the typed text, so `@flora212` reads as one word on a rounded field and on a pill alike: the corner is the surface's `--ui-radius-field`. The `claim` and `amount` faces centre the text, so the "@" no longer sits against it; handle fields use `text` or `code`. The "@" is `aria-hidden` and never in the value. It takes the fill's placeholder colour while the input is `:placeholder-shown` (the component passes a one-space placeholder when the caller passes none) and the text colour otherwise, fading over `--ui-dur-fast` (cire's `--dur-fast` where it has one) on `--ui-ease-out`, with no fade under reduced motion. A value set before mount shows the text colour at once, and one the browser fills in turns it too. A press on the box outside the input focuses the input without blurring it, the caret at the start from the "@" and at the end from the far side. `class`, `size`, `fill` and `face` reach the box; every other prop, the caller's `ref`, `role` and `aria-*` included, lands on the `<input>`, so the input can be a combobox. Its props are `Input`'s, with no status of its own. `tests/profile-handle-input.browser.test.tsx` measures both colours on both fills against a plain `Input`'s, the "@" against the input's left edge and centred with it at each size, the focus ring, the danger and accent edges, the height at each size, the corner at the default token and a pill, a 40-character handle in a 200px field, the box's edge, well and type size against a plain ink `Input`'s at 390px, where the ink fill's 16px floor applies, the box's edge, fill, sides, type size and tracking and the input's typing hints against a plain `Input`'s on both fills in the claim face, and the press, a real click on the "@" and then one on the far side firing `onFocus` once each, a click on an email field's "@" throwing nothing, and a disabled field refusing one; `tests/ui/profile-handle-input.dom.test.tsx` holds the wiring: the label alone names the input, `Field`'s `id` and `aria-*` land on it, and the combobox attributes, handlers and `ref` reach it. `cire/host`'s add-host field (`HostsPanel`) renders `ProfileHandleInput` at `form` as its combobox, and `cire/host`'s `tests/components/HostsPanel.handle.browser.test.tsx` measures it there under cire's stylesheet: on both of cire's ramps, the "@" in cire's secondary and text inks and the danger edge once an add finds no account with the handle; on the dark ramp, the fade on cire's `--dur-fast` and `--ease-out`, and the focus ring a plain form `Input` takes, with no outline on the input; and, on both ramps, the suggestion list under it, the accent menu's panel and eyebrow label, its active row in the command palette's gold wash with a keyboard ring of 3:1 or more and text of 4.5:1 or more on it; and on one ramp each, that the wash fades only under the pointer, the ring returns when the pointer leaves, and the arrow keys scroll the active row into view. `tests/components/soft-shapes.browser.test.tsx` holds its 34px height and 14px corner.

**`UsernameInput`** renders `ProfileHandleInput` with `type="text"` and `autocomplete="username"`, takes a controlled `value` and `onInput(value)`, and shows the availability `status` lines under the box; every other prop passes through to it. `tests/ui/username-input.dom.test.tsx` holds the status lines and the forwarding: the box and input draw as `ProfileHandleInput`'s at the same `class`, `size`, `fill` and `face`, and a caller's `autocomplete` wins over `username`.

`Select` draws its own chevron: the browser's arrow is off (`appearance: none`) and a 10×6 chevron in the secondary ink sits 12px in from the right on the wide boxes and 10px on the narrow ones, with right padding that keeps a long value clear of it; the select has no top or bottom padding, so the engine centres the value. In a forced-colours theme the chevron is `CanvasText`, and `GrayText` on a disabled select, as the select's own words are: Chromium leaves an SVG's own `color` as written (`forced-color-adjust: preserve-parent-color`), so the secondary ink of a dark page would stay pale on the theme's light field. The select and the chevron share the one cell of a grid, so the caller's `class` (with `classList`, `style` and `hidden`) lands on that box: it places, sizes and shows the field — `w-40`, `w-auto`, `h-8.5` — and cannot restyle it. Every other prop goes on the `<select>`. `tests/control.browser.test.tsx` measures the heights under a 2em line, the touch switch, the ink edge at 3:1 over three guest palettes, the chevron's inset, a content-sized select in a squeezed row, and the chevron's colour against the select's in a forced-colours theme.

A file picker in cire is `@cire/ui`'s `FileInput`, whose button is cire's `quiet` pill; `Input type="file"` keeps `@shared/ui`'s plain `file:` base for the other apps.

Cire, Musubi and `@osn/auth-ui` put each labelled form control in a `Field`
(§`Field`, above), which names it, describes it and marks it wrong; Musubi and
`@osn/auth-ui` with the `plain` label. Pulse does not use `Field` yet: its forms
put a bare `Label` over each control. A bare `Label` is also the label half of
a label/value pair (`tone="muted"`, as on Musubi's Settings cards), and the
label of a field `Field` cannot hold, such as one with an `InfoPopover` beside
it.

```tsx
import { Card } from "@shared/ui/ui/card";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";

<Card padding="sm">
  <Field labelTreatment="plain" label="Email" errors={emailErrors()}>
    {(field) => <Input {...field} type="email" />}
  </Field>
</Card>;
```

**`Card`'s `padding`** is `none` by default, for a card built from
`CardHeader`, `CardContent` and `CardFooter`, which pad themselves. A card
whose children are plain content takes a step: `sm` 16px, `md` 20px, `lg`
24px, or `section`, 12px below `md` (768px) and 20px from it. `section` is a
card that holds a whole section of a page across its column, so a phone gives
the width to the rows inside: Musubi's Settings cards take it, which leaves a
262px column on a 320px screen for `OtpInput`'s six boxes (§`OtpInput`,
below; [musubi/social/DESIGN.md](../../musubi/social/DESIGN.md) §Responsive
layout). It steps with the window, not the card, at the one breakpoint Musubi
uses. `tests/card.browser.test.tsx` reads all four sides at 320, 767, 768 and
1440px.

**`CardTitle`'s weight is the contract's title weight**, as `DialogTitle`'s is.
It reads `--ui-weight-title` through `font-ui-title`, which falls back to 600,
so an app that maps nothing draws a semibold title, and an app
whose house style stops at 500 maps the token once
([[design-tokens#The tokens]]). No call site sets it with a class:
`shadcn/no-restyle` refuses typography on `CardTitle`
([[#What a call site may set, and what it may not]]). Musubi maps the token to
500 and `--ui-text-md` to 14px, so `@osn/auth-ui`'s profile onboarding card in
Musubi's settings draws its title at 14px and 500, and the metrics dashboard
and the lab, through Musubi's stylesheet, draw 500. Pulse imports `Card` but
draws no `CardTitle`. `shared/ui/tests/card-default.browser.test.tsx` holds the unmapped
title's whole computed style as a snapshot written before the title read the
token, so a `-u` that rewrites it changes every app that draws a card title and
needs the owner's approval. `card.browser.test.tsx` checks the title draws 600
with no token and follows the token set on an ancestor.

### `OtpInput` — six boxes, one value with no gaps

`<OtpInput value onChange status disabled autofocus aria-labelledby aria-describedby>`
takes a six-digit code, one digit per box, in
[otp-input.tsx](../../shared/ui/src/ui/otp-input.tsx). `@osn/auth-ui` is its
only caller, for every six-digit code it asks for: sign-up (`Register`),
recovery sign-in (`RecoveryLoginForm`), authenticator enrolment (`TotpView`)
and step-up (`StepUpDialog`). Each ties its
error line to the boxes and passes `error` only for a refused code
(`osn/auth-ui/DESIGN.md` §7).

| Prop | What it does |
|---|---|
| `value`, `onChange` | Controlled: a digit string of up to six, with no gaps. The caller's value follows `onChange` in the same tick |
| `status` | `idle` (default), `error`, `verifying`, `accepted`. `verifying` and `accepted` disable the boxes. `error` paints every border `--ui-danger`, sets `aria-invalid` on every box and refocuses box 1; `accepted` paints `--ui-success`; otherwise `--ui-ink` at 55% (below) |
| `disabled` | Disables every box |
| `autofocus` | Focuses box 1 once it is mounted and enabled (below) |
| `aria-labelledby` | `id` of the visible label. The group is named by it and box N is `<label> Digit N`. Without it the group is "Verification code" and box N "Digit N" |
| `aria-describedby` | `id`s of the lines that describe the code (its error, a hint), set on every box |

**Geometry.** The group is a `<fieldset>` with its browser box cleared; it
fills its column and the boxes share it, each growing to 48px and no further,
48px tall at every width. From a 328px column up the row is six 48px squares
8px apart from the left edge. Narrower, the gaps close first, to 4px at a
308px column, while the boxes stay 48px (the gap is
`clamp(4px, 20% - 57.6px, 8px)`, a percentage of the column); then the boxes
shrink. They are 40px wide, Musubi's touch floor
([musubi/social/DESIGN.md](../../musubi/social/DESIGN.md) §Responsive layout),
at a 260px column, so a host gives the row at least 260px on a phone. Narrower
still the row fits but breaks that floor: 32px boxes in a 212px column. Height
stays 48px rather than following the width (`aspect-square`), which would make
narrow boxes as short as they are wide.

*Measured 2026-11-09 — `bun run --cwd shared/ui test:browser -- tests/otp-input.browser.test.tsx`, OtpInput geometry*

The digit is `text-ui-md` (1.05rem unless the app maps `--ui-text-md`). iOS
zooms a focused field set under 16px, so an app that maps `md` below 16px
raises its form controls to 16px on a phone. Musubi maps 14px, its title step,
and its mobile input rule sets every `input`, `select` and `textarea` to 16px
below 768px, as it does for `Input`
([DESIGN.md](../../musubi/social/DESIGN.md) §Typography, Mobile input
exception).

The corner is the contract's `field` radius, the one `Input`, `Textarea` and
`Select` take, so the boxes round like the text fields beside them. An empty
box's edge is `--ui-ink` at 55%, the ink fill's edge in `control.ts`: the box
is filled with the ground, so the edge alone shows where it is, and the
browser test holds it at 3:1 or more against the fill and the sheet around it
on Musubi's light and dark grounds. Disabled boxes (`disabled`, `verifying`,
`accepted`) dim to 70%, not the 50% the text fields take, so a code being
checked stays readable: Musubi's ink at 70% over white is 5.5:1, at 50% 3:1,
under the 4.5:1 text floor.

*Computed 2026-11-09 — `--foreground` #292929 flattened at 0.7 and 0.5 over #ffffff (`musubi/social/src/App.css`), WCAG contrast*

**The value has no gaps.** The boxes show the value from box 1, with no state
of their own:

- Focus that lands past the first empty box (a click, an arrow key, a script)
  moves to it, and the boxes past it carry `tabindex="-1"`, so Tab leaves the
  group rather than bouncing back.
- Typing into a box that holds a digit replaces it and moves on; typing into
  the first empty box appends.
- Backspace, Delete, a cut or a phone keyboard's delete on a box that holds a
  digit removes it, and the later digits move one box left, as in a text
  field. Backspace on the empty box removes the digit before it and moves
  there.
- A paste, or an insert of more than one digit (a one-time-code autofill, a
  keyboard's suggestion, a password manager setting the value), becomes the
  whole value from its first six digits, wherever it lands, and focus goes to
  the first empty box, or to box 6 when all six hold a digit. No box has
  `maxlength`, which would cut such a fill to one digit.

**Focus.** `autofocus`, and `status` being `error` (on mount, or when it
changes to `error`), focus box 1 one task later (`setTimeout(0)`), and only if box 1 is connected and enabled then. Every
caller sets the state that disables the boxes and the state that asks for focus
in one synchronous run and clears its busy flag in a `finally`, so a focus
call in `onSettled` or in the effect lands on a disabled box and does nothing.
Inside `DialogContent` the dialog's own first focus comes after the boxes'
timer and leaves focus on box 1. If box 1 is still disabled when the timer
runs, focus does not move.

The focus mark matches the ground-fill text field's ring (`GROUND_HEAD` and
`GROUND_TAIL` in `control.ts`), written out again in `otp-input.tsx`; a unit
test fails when a ring class on `Input` is missing from the boxes, so a change
to one reaches the other. It is 2px of `--ui-focus` 2px off a `--ui-ground`
offset, drawn at once because the boxes fade only their colours, on the
contract's `--ui-dur-fast`. `focus-visible:outline-hidden`, which the text
field takes too, adds a transparent 2px outline that only a Windows contrast
theme paints, because the theme drops the ring's box shadow. Among the code
boxes only the focused one draws it.

**Errors.** `OtpInput` renders no text. The caller's error line takes an `id`
the boxes name in `aria-describedby` — an inline `Notice` with `alert`, or any
line with an id. Make it a live region (`role="alert"`, as `Notice alert` and
`Field`'s error are): otherwise a screen reader hears the error only when the
refocus lands on box 1 and reads the description.

**What a call site sets.** `Field` cannot host it: its `<label for>` names one
control, and a group needs the label's `id`. Put a `Label` (or a `<span>`)
with an `id` above the boxes and pass that id as `aria-labelledby`.
testing-library's `getByLabelText("Digit 1")` still finds a labelled box (it
also matches `aria-label`); Playwright's `getByLabel("Digit 1")` does not,
since it reads only the `aria-labelledby` text, so an E2E flow finds a
labelled box with `getByRole("textbox", { name: /Digit 1$/ })`.

`tests/otp-input.browser.test.tsx` holds the geometry, the empty box's edge
contrast, the names and error as Chrome exposes them, each focus case (a
disabled mount, a `Dialog`, a `Modal`, a step switch inside an open
dialog, the error refocus), the input rules (Backspace, Delete, cut, arrow
keys, an input that changes nothing, a whole-code fill) and the focus mark in
and out of a contrast theme; `tests/ui/otp-input.dom.test.tsx` holds the
attributes, the unlabelled names, a paste into a later box and the ring shared
with `Input`. The
lab draws it in `shared/ui/forms` as `Otp`, `OtpStates` and `OtpNarrow`
([[component-lab]]).

### `Skeleton` — a loading placeholder in the corner of what it stands in for

`Skeleton` (`shared/ui/src/ui/skeleton.tsx`) is the block a list or a panel
shows in place of each line, row, field, button, card or chip while it loads,
so the page holds its shape and nothing jumps when the content lands.

```tsx
<Skeleton standsFor="line" width={48} height={8} />   // a heading's line, 12rem × 2rem
<Skeleton height={14} />                               // a row, full width × 3.5rem
<Skeleton standsFor="pill" width={10} height={10} />  // an avatar, 2.5rem square
```

`standsFor` names what the block stands in for, and sets its corner:

| `standsFor` | Stands in for | Corner | Musubi |
|---|---|---|---|
| `line` | a line of text | `rounded-ui-sm` | 6px |
| `row` | a list row. The default, and the corner for any value it does not know | `rounded-ui-md` | 8px |
| `field` | a text field or a select | `rounded-ui-field` | 8px |
| `control` | a button | `rounded-ui-control` | pill |
| `card` | a card | `rounded-ui-lg` | 16px |
| `pill` | a chip; an avatar when `width` equals `height` | `rounded-ui-pill` | pill |

`field` and `control` read the contract's role corners, the ones `Input`,
`Select` and `Button` read, not a size ([[design-tokens#The tokens]]). So a
placeholder takes the corner of the field or button that replaces it in every
app: pulse's buttons are a rounded rectangle, not a pill, and cire's fields are
14px against its 10px `md`.

**Fill.** Every block paints the contract's sunk well, `bg-ui-surface-sunk`,
at full strength, with no edge. Not `--ui-surface`: Musubi maps that to
`--card`, which is its page white, and the block would vanish. Full strength
because the pulse halves it: a half-strength `bg-muted/50` would reach about
`#fcfcfc` on white at the pulse's low point. In Musubi's dark theme the well
(`--muted`, `#2b2b2b`) sits close to a card (`--card`, `#242424`), so a
skeleton inside a card is faint there; the lab's `SkeletonGrounds` shows it.
A placeholder is `aria-hidden` and has no contrast floor to meet.

**Contrast themes.** A forced-colours theme repaints every background as
`Canvas`, the page's own colour, which would erase the block. So under
`forced-colors: active` the block draws a 1px edge (`forced-colors:border`),
which the theme paints in its own text colour, `CanvasText`; the pulse runs on
it as it does anywhere else. The block does not opt out of the repaint
(`forced-color-adjust: none`) to fill with `currentColor`, as the switch's
thumb does: with the repaint off, `currentColor` is the page's own text colour,
and where the page is dark and the theme light, or the reverse, that is the
theme's `Canvas` and the block vanishes again.

**Motion.** It pulses on `base:motion-safe:animate-pulse`: Tailwind's own theme
token `--animate-pulse` (`pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite`, down
to half strength and back), which is the token whose job is this pulse. No
`--ui-*` motion token's job is a loop ([[design-tokens]]), so the component
reads Tailwind's rather than writing a period of its own. Tailwind emits the
`pulse` keyframes with the utility, so they never depend on another file using
`animate-pulse`. An app that wants its own pace redefines `--animate-pulse` in
its `@theme`; cire's would be `pulse calc(2s * var(--motion-scale))
var(--ease-in-out) infinite`. Under `prefers-reduced-motion: reduce` the
`motion-safe:` class does not apply, and the block stands still at full
strength: neither Musubi nor pulse has a page-wide reduced-motion rule, so the
prefix is the only thing that stops it there.

**Size.** `width` and `height` are spacing steps, written inline as
`calc(var(--spacing, 0.25rem) * n)`, which is what Tailwind's `w-n` and `h-n`
compute (`48` is 12rem), so the size follows an app's `--spacing`. `height` is
required. With no `width`, or `width="full"`, the block fills its container.
It never runs wider than its container (`max-w-full`), so a 24rem line stops at
a phone column's edge. A numeric width does not shrink in a flex row
(`shrink-0`), so a square pill stays round beside a full-width line; two fixed
widths in one row can still add up past it, so give one of them
`width="full"`. A size that is not a finite number of at least 0 is refused:
the width fills the container and the height falls to 4 steps (1rem, one line
of body text), so a bad number from data still shows that something loads
rather than an invalid `calc()` that draws nothing.

**What reaches it.** One `<div aria-hidden="true">`, with no role and no
children: it stands for nothing a screen reader should read. The region that
holds the skeletons and the content that replaces them carries `aria-busy`
while it loads; that is the caller's. Its `class` carries the block's place
only — a margin, a flex or grid placement. Width and height are always inline,
the full width included, so a `w-*` or `h-*` passed there never resizes the
block. A row that is taller at one width takes one block per width, each
hidden at the other (`md:hidden`, `max-md:hidden`): whether a block takes a
place is placement, and Musubi's `ResponsiveSkeleton` draws the pair. No other
prop reaches the block. That is a
deliberate exception to step 2 of §Adding a new component (`omit`,
`...others`, `SafeProps<"div">`), as `Meter` is: no role, handler, title or
child should be able to turn a placeholder into something a reader reaches.

**cire keeps its own.** cire's `Skeleton` (`cire/ui/src/skeleton.tsx`) paints
`--ui-surface`, at full and 60%, with corners for cire's own stand-ins, and
pulses on `--motion-scale` and the app's `--ease-in-out` through `PULSE`;
`cire/ui/README.md` says why both exist. Neither cire nor pulse imports this
one. The two share the prop `standsFor` and four of its words. `field`, `card`
and `pill` take the same corner in both. `row` does not: cire's stands in for a
row of a table, inside `Table`'s frame, and takes that frame's
`rounded-ui-sm`; this one's stands in for a list row drawn as a block of its
own, as Musubi's connections and members lists and `@osn/auth-ui`'s settings
panels draw theirs, and takes `rounded-ui-md`. The defaults differ too: cire's is `card`, this one's is
`row`. So `<Skeleton standsFor="row">` and a bare `<Skeleton>` draw different
corners in the two packages.

`tests/skeleton.browser.test.tsx` holds the pulse (the theme's token, the fade
to half at 1s, an app's own `--animate-pulse`, and the stop under reduced
motion), the fill and the absent edge for every stand-in, the edge in the
theme's text colour in a contrast theme, each one's corner (a role's for `field` and `control`) and
a row's for an unknown or missing value, the size in spacing steps under an
app's `--spacing`, a size of 0, the refused sizes (a refused width fills what
its flex row leaves), the phone column, the square pill in a crowded row,
Chrome's accessibility tree hiding it for `aria-hidden`, a caller's margin, and
a caller's `w-*` and `h-*` leaving its size alone ([[browser-tests]]). The lab draws it in `shared/ui/feedback`
as `Skeletons`, `SkeletonGrounds`, `SkeletonInPlace` and `SkeletonPlayground`
([[component-lab]]).

### Overlays: `Modal`, and why its exit is deferred

`@shared/ui`'s `Modal` is the platform's `<dialog>` with `showModal()`. The focus
trap, background inertness and `::backdrop` come from the browser, and the
element renders in the **top layer** — above every stacking
context in the document by definition, which is what makes it immune to the
`transform`-traps-`position: fixed` bug documented in [[frontend-patterns]]. It
therefore needs **no `z-index` and no portal**.

A `Modal` mounted open takes its first focus from the browser: the descendant
marked `autofocus`, or else the first one that can take focus. Opened from
closed, its content mounts just after `showModal()`, so the browser finds
nothing and focuses the `<dialog>` itself; `Modal` then moves the focus to a
descendant marked `autofocus`, if one is there. A caller that wants a field or
a button focused on every opening marks it `autofocus` (pulse's More filters
marks From, its guest list the ×).

`@shared/ui` ships a `Dialog` on UI SDK too. Which to reach for, and why
`Modal` exists at all, is [[native-dialog-over-kobalte]] — not re-argued here.

Its motion is split, and the split is not arbitrary:

|           | How                         | Why there                                                                                                                                                                                              |
| --------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Entry** | `@starting-style`, pure CSS | The browser takes the from-state when the element is first rendered, or shown again after `display: none`, as a closed modal is. No JavaScript at all. Safari has had it since 17.5; older engines show the dialog immediately, which degrades rather than breaks. |
| **Exit**  | JavaScript defers `close()` | `close()` drops a dialog out of the top layer _immediately_, so an exit transition has nothing left to paint.                                                                                          |

**A CSS-only exit from the top layer does not work cross-browser, and this is
the thing to know before reaching for it.** The platform's own answer is the
`overlay` property with `transition-behavior: allow-discrete`, which defers that
removal so the transition can run. `overlay` is **Chrome and Edge only** —
unsupported in Safari and Firefox. On cire's guest site, where most traffic is
mobile Safari, a CSS-only exit means the dialog blinking away for nearly
everyone who sees it. The limit is `overlay`, not `allow-discrete`: a box that
is not in the top layer fades out of `display: none` in CSS alone in every
current engine — [[frontend-patterns#Motion follows the input]].

So `Modal` sets `data-closing`, lets its own stylesheet run the exit, and calls
`close()` once the element's animations have finished. It waits on
`getAnimations({ subtree: true })` rather than a named transition, so an app
animating the panel with Motion One or the Web Animations API is waited out the
same way — the hook is animation-library-agnostic without naming a library.
It waits only on animations that run on the document's clock and end: a
loading spinner loops until whatever it waits on arrives, and a header's
scroll-edge fade runs on the panel's scroll timeline, which no amount of time
finishes. Waiting on either would hold the dialog invisible but still modal,
with the page behind it inert. The wait is also capped at the longest
remaining animation plus 50ms, so a `finished` that never settles cannot hold
the page either.

Timing is two custom properties, so an app retimes rather than restyles:

```css
:root {
  --ui-modal-enter: 350ms;
  --ui-modal-exit: 150ms;
}
```

Unset, the entry fades in over 250ms and rises `--ui-distance-enter` (24px)
from a 0.98 scale over 350ms; the exit sinks the shorter `--ui-distance-exit`
(8px) to `--ui-scale-exit` (0.98) in 150ms, and the backdrop fades out with it
rather than vanishing when `close()` runs. Cire sets both durations on a desk
only, from its own ladder (`cire/host/DESIGN.md` §Motion); on touch it runs
these. The motion tokens are in [[design-tokens]] §Motion.

Under `prefers-reduced-motion` the panel and its backdrop still fade, on the
same times, but the panel neither rises nor sinks: its `transform` stays `none`
and only `opacity` transitions (the owner's choice on #2804, 2026-12-15). The
exit is still a transition, so `Modal` still waits for it. cire's three apps
leave `.ui-modal` out of their reduced-motion clamp, so it reaches them too.

`Modal`'s backdrop paints `--ui-scrim`, the contract's scrim role, which `Dialog`'s
overlay reads too; unmapped it is black at 50%, and cire maps it onto its deep
ground at 72% ([[design-tokens#The tokens]]). `::backdrop` inherits from the
dialog, so a mapping on `:root` reaches it.

> [!important]
> **Keep the modal mounted across the close.** `Modal` can only animate its exit
> while the element is still in the document, so drive `open` and leave the
> component where it is. `<Show when={sheet()}>{() => <Modal open …>}</Show>`
> unmounts the dialog the instant the value goes null, and the exit silently
> does not play. Put the `Show` _inside_ the modal instead, or hold the last
> value in a signal.

#### Escape, the backdrop and `onClose`

`Modal` handles Escape itself rather than leaving it to the browser, because
the browser's Escape calls `close()` at once and the exit never plays. Escape
and a backdrop press **ask**: `Modal` calls `onClose`, and the exit plays when
the caller sets `open` to false in that handler. A caller that ignores the
request — busy saving — keeps the dialog open, with nothing stale left behind.

| Close | What `Modal` calls |
| --- | --- |
| Escape, a backdrop press, `ModalClose` or `useModalClose()` | `onClose` once, at the press; `afterClose` once the exit has finished |
| The caller sets `open` to false | `onClose` once, after the exit; then `afterClose` |
| The element closes itself (`<form method="dialog">`, an outside `.close()`, a `cancel` the browser would not let a page refuse) | `onClose` once, at once; then `afterClose` |
| The component unmounts while open | Nothing |
| The caller sets `open` true again once the element has closed, before its `close` event fires | Nothing for that close: the dialog stays open |

A second Escape during the exit is swallowed, so holding the key does not cut
the exit short or call `onClose` twice. From the start of its exit to `close()`
the dialog takes no key or press, whichever way the close began: it stops
`keydown`, `pointerdown` and `click` in the capture phase, so a focused button
inside the fading panel, the caller's own key handlers and a second press do
nothing. The focus stays where it was inside the panel until `close()` returns
it to the opener, as `cire/invites/DESIGN.md` §What must not move asks; `inert`
would drop it to the page for the exit. A reopen mid-exit lets go. A caller whose own button calls the
same function `onClose` does gets the post-exit call as well; guard that
function on `open` (`cire/host`'s `EnquireDialog`, `UpgradeDialog` and
`DirectoryBrowseView` do).

**Where the Escape listener sits.** Every popup inside a dialog — UI SDK's
layers, Solid's delegated handlers, cire's `LinkMenu` — takes its own Escape and calls `preventDefault()`. `Modal` must
decide after all of them, or one press closes the menu and the dialog. So it
listens on `window` in the capture phase and, on an Escape, adds a one-shot
`window` listener in the bubble phase during that same dispatch: the browser
runs it after every keydown listener registered before the press. It acts
only on an Escape nobody prevented, not mid-composition, aimed inside this
dialog, or aimed at the page (focus on `<body>`) while this `Modal` is the
topmost open one. It then calls `preventDefault()`, refuses for
`closedby="none"`, and dispatches a cancelable `cancel` a caller can refuse.
A trusted `cancel` from another close request, such as Android's back gesture,
is refused and asked the same way where the browser lets it be.

**A dialog mounted only while open** — the parent unmounts it from `onClose` —
cannot play the exit. Hold a local `open`, set it false from `onClose`, and
leave the parent from **`afterClose`**, which runs once the dialog has closed
and its exit has finished, for every close in the table above that calls it,
and never on an unmount.
`cire/invites`' `AnimatedModal` and `ConsentPreferences` and `cire/host`'s
`ImageCropModal` work this way.

The tests are `shared/ui/tests/modal-escape.browser.test.tsx`, beside the
`DropdownMenu`-in-`Modal` case in `dropdown-menu.browser.test.tsx`.

#### `ModalHeader`, `ModalTitle`, `ModalClose`, `ModalFooter`

`@shared/ui/ui/modal-parts` holds the parts a `Modal` with a title row uses.
They import `Modal` and nothing from `dialog.tsx` or UI SDK, so a page that
draws a `Modal` ships no UI SDK (`shared/ui/tests/ui/modal-imports.test.ts`
walks the imports).

| Part | What it draws |
| --- | --- |
| `ModalHeader` | The title row. Put it first in a `frame` `Modal`: as the frame's own child above a sibling that scrolls, or as the first child of the box that scrolls. It sticks to the top of that box, fills with the panel's own background (`raised`, `surface`, `ground` or a caller's `bg-*`), and fades the content scrolling under it with the scroll-edge band. While mounted it sets its parent's scroll timeline and a `scroll-padding-top` that keeps a field reached by Tab clear of it, and gives that parent the panel's fill by `inherit` when it has none of its own. A header taller than a third of the panel stops sticking |
| `ModalTitle` | `DialogTitle`'s look on a plain `h2`; give it an `id` and pass that as `labelledBy` |
| `ModalClose` | `DialogClose`'s glyph on a plain `button`. A press asks `Modal` to close, as Escape does; an `onClick` that calls `preventDefault()` keeps it open |
| `ModalFooter` | `DialogFooter`'s row |

`useModalClose()` from `@shared/ui/ui/modal` returns the same request for
any other control inside the panel, such as Apply in pulse's More filters.
`Dialog`'s `DialogHeader` uses the same sticking code. The band's fill and
mask are the `scroll-edge-fade` utility in [[design-tokens]]. A header that
is the `frame` panel's own child gets no band, since the frame does not
scroll; pulse's More filters puts its header inside the scrolling child, and
the lab's `ModalWithHeader` story shows the same shape. cire's landing and
vendor portal exclude `modal-parts.tsx` from their CSS scan, as they exclude
`dialog.tsx`.

#### Overriding a `Modal` default: plain utilities, never `base:` ones

`Modal`'s defaults are `base:`-prefixed, which compiles to `:where(…)` and
therefore **zero specificity** — the whole point being that a caller's utility
wins. That only holds when the caller's utility is _plain_.

A `base:` one on the same property ties, and a tie is resolved by **Tailwind's
stylesheet order**, which is neither the order of the `class` attribute nor
anything the call site can see. Measured in `cire/invites`' built CSS,
`.base\:max-w-ui-sm` is emitted after `.base\:max-w-lg`, so the component beat
its own caller — silently, with every string assertion still passing.

```tsx
// Right: a plain utility beats `:where(…)` every time.
<Modal class="max-w-lg bg-bg" …>

// Wrong: ties with Modal's own, resolved by stylesheet order.
<Modal class="base:max-w-lg base:bg-bg" …>
```

Where a dialog's rendered size or surface is load-bearing, pin it in the browser
tier: the defect is invisible to anything that reads a class attribute, and
`cire/invites/tests/components/consent/consent-dialog-surface.browser.test.tsx`
is the worked example.

Same rule for any `base:`-styled component, not just `Modal`. The prefix belongs
to a component's own defaults; a caller writes plain utilities.

#### `frame`, for a panel that must not scroll

The default shape is the simple one: the panel scrolls and the panel is padded.
That breaks the moment something has to stay put while the body moves under it —
a close button in the corner, a sticky action bar at the foot — because a child
of the scrollport scrolls away with the content, and a `position: sticky` bottom
bar resolves its offset against the scrollport rather than against its parent.

`frame` drops the panel's own padding and overflow and makes it a column flex
container, so a child owns the scrollport and the furniture sits beside it. The
child needs its own `min-h-0`, or it cannot shrink under the panel's
`max-height` and nothing scrolls.

Three details worth carrying.

`frame` sets `p-0` rather than merely omitting the padding. **The user-agent
stylesheet gives every `<dialog>` `padding: 1em`**, so a component that writes
no padding rule ships a 16px band its caller cannot see in its own markup.

The column is drawn only while the dialog is open. **A closed `<dialog>` is
hidden by one user-agent rule, `dialog:not([open]) { display: none }`, and any
author `display` beats it**, so the frame's `flex` — or a caller's own `flex`
in `class` — would lay a modal kept mounted while closed out as a bordered,
shadowed strip at the top of whatever positions it. `Modal`'s injected
stylesheet puts the rule back for every `.ui-modal`, unlayered so no utility
outranks it; see [[frontend-patterns#A closed dialog with a display class is still drawn]].

And the panel **clips rather than hides**. `overflow: hidden` refuses the user a
scrollbar and grants everything else — `scrollIntoView`, and the scroll the
platform performs when focus lands on a descendant it believes sits outside the
box — so a `hidden` panel can be slid sideways with no affordance to slide back.
`overflow: clip` is not a scroll container and has no scroll offset to move.
Both axes have to say it: beside an `auto` axis, `clip` computes to `hidden`
(CSS Overflow 3 §3.1). A `PopoverContent` or a `DropdownMenuContent` inside
the frame paints in the top layer where the browser has the Popover API, and
is not clipped.

#### `presentation`, for where the panel sits

`centred` (the default), `sheet` and `drawer`. It is one prop rather than a
handful of utilities because the classes only mean anything together: a sheet is
not "a centred dialog with `rounded-b-none`" — it is bottom-anchored, which is
what makes its bottom corners square, which is what makes its top corners the
thing the eye reads as a grip. Set one without the others and the result is a
centred card with a corner missing.

Five call sites across three products had each spelled the combination out, and
they disagreed on the radius (28px against 8px), on the breakpoint (`sm` against
`md`) and on whether `env(safe-area-inset-bottom)` was accounted for at all.

|           | Anchor                                   | Radius                                  | Surface it defaults to |
| --------- | ---------------------------------------- | --------------------------------------- | ---------------------- |
| `centred` | centred, `85vh` cap                      | `rounded-ui-lg`                         | `raised`               |
| `sheet`   | bottom edge below `md`, centred at `md`+ | `rounded-ui-sheet` on top, square below | `surface`              |
| `drawer`  | right edge, full height                  | none                                    | `surface`              |

In the non-`frame` shape, `sheet` also carries the padding a sheet needs — room
at the top for a close button, and a bottom `max()`-ed against the home
indicator's inset.

The plane is its own prop, `surface`, because it varies independently of the
anchor. A sheet and a drawer default to `surface` rather than `surface-raised`
on purpose — a panel flush with an edge reads as part of the page, while a
centred dialog floats above it — but an app can want either at either anchor.
The third value, `ground`, is for the case where the panel's own contents are
cards: cire's consent sheet holds raised category rows, so the sheet behind them
has to sit _below_ them or the rows stop reading as rows, and
`cire/invites/tests/components/consent/consent-dialog-surface.browser.test.tsx`
is what holds that.

`DialogContent`, the dialog on UI SDK, takes the same `presentation="sheet"`.
The two move differently: `Modal`'s sheet rises `--ui-distance-enter` as it fades
in and sinks `--ui-distance-exit` as it fades out, like its card, while
`Dialog`'s sheet slides its whole height up and back down at full opacity,
and under reduced motion fades in place instead
([[#Overlay components (Dialog, Popover, Tooltip, Tabs)]]).

#### A dialog that only an answer closes

`Modal` closes on Escape and on a backdrop click by default, and that is right
for nearly every dialog. A dialog the user must answer — cire's first-visit
consent prompt, in
[`ConsentBanner.tsx`](../../cire/invites/src/components/consent/ConsentBanner.tsx),
is the one call site — takes four things together, because no one of them
covers every browser:

| Prop on `Modal` | What it stops |
| --- | --- |
| `dismissable={false}` | The backdrop click, which `Modal` handles itself |
| `closedby="none"` | Escape in every browser (`Modal` reads the attribute before it acts), and the back gesture in browsers that support the attribute; there the request never reaches the dialog, so the back gesture goes back a page instead |
| `onCancel={(e) => e.preventDefault()}` | The back gesture where `closedby` is unsupported, by refusing the `cancel` it fires; Escape's `cancel` too |
| `onClose` that mounts a fresh `Modal` | The case a browser will not let a page refuse: it allows a refused `cancel` only after the user has interacted, and otherwise closes the dialog regardless. Where `closedby` is unsupported, the back gesture therefore does nothing until the dialog is answered |

An unmount never fires `onClose` (the listener is removed first), so closing
the dialog by answering it cannot trigger the reopen.

`Modal` attaches its `close` listener by hand, not through JSX: `close` does not bubble and is not in Solid's delegated-event list, so whether a JSX handler attaches at all depends on framework internals, and without the listener Escape left `open` true.

**`onClose` may refuse Escape and the backdrop, never a close the element made
itself.** For a request, a guard that returns early — "not while saving" —
keeps the dialog open. A close the browser forced, or a `<form method="dialog">`,
reaches `onClose` after the element has closed; a guard there leaves `open`
true against a closed dialog, and the next `open={true}` changes nothing: the
dialog cannot be opened again until a reload. A dialog that must stay up takes
the four props above; work that ends after its dialog closed reports through
a toast (`cire/host/src/components/ChecklistStarter.tsx` does both halves).

#### What has to sit above a modal — and why a `z-index` will not do it

The top layer is the reason to use `Modal`, and it is also the trap. It paints
above every stacking context **by definition**, so nothing outside it can be
raised over an open dialog at any number. Anything that must appear over a sheet
has to join the top layer, and there are exactly two doors:

| Element       | Enters the top layer by                | Painting order                           |
| ------------- | -------------------------------------- | ---------------------------------------- |
| A dialog      | `showModal()`                          | Entry order — later entries paint on top |
| Anything else | `showPopover()` on a `popover` element | Same                                     |

So a menu or a toast raised _after_ a dialog opened paints above it. That is the
whole mechanism, and it is enough for paint.

> [!warning]
> **The top layer is no exemption from `inert`.** A modal dialog makes every
> node outside it inert — not hit-testable, not reachable by assistive
> technology — however it is painted. A popover shown outside the dialog is
> therefore _visible and dead_.
>
> Only a descendant of the dialog escapes that. A menu opened from inside a
> sheet must render **in place**, with `popover` doing the job a `<Portal>` used
> to: out of every ancestor stacking context, without leaving the dialog. A
> container mounted once at the page root — a toaster — cannot be a descendant
> of anything, so a toast raised over a modal is seen and nothing more, and has
> to be a confirmation the dialog itself also states.

Both of these are live in `cire/invites`: `LinkMenu` (Add to calendar, Open in
maps) renders in place as a popover, and `@shared/toast`'s `Toaster` takes a `topLayer` flag that shows the
container as a popover while it has something to show ([[toast]] §`topLayer`).
`cire/invites/src/lib/z-index.ts` documents what is left for numbers to decide,
which is everything that is not a dialog.

Three consequences for tests, each of which fails in a way that reads as a
component bug:

- **jsdom implements no part of `<dialog>`.** `showModal` is `undefined`, not
  inert; `Modal` degrades to a non-modal dialog, and Escape, the backdrop,
  modality and the focus restore cannot be asserted at all. Assert the wiring by
  dispatching the `close` event the platform would have fired, and put the
  gestures in the browser tier ([[browser-tests]]).
- **A dialog left open outlives its test.** `document.querySelector("dialog")`
  then finds the previous test's sheet rather than this one's, so a browser file
  rendering dialogs needs `afterEach(cleanup)`. In `@shared/ui` the browser
  tier's setup file runs it, and closes any dialog left open, after every test
  ([[browser-tests#Putting the page back]]); a file there adds no hook of its
  own.
- **`getBoundingClientRect()` is post-transform**, and `Modal` animates in from
  `translateY(24px) scale(0.98)`. A rect read before the entry transition
  finishes is the layout box moved and scaled, and every comparison against
  `clientWidth` or `offsetLeft` is wrong by that much. Wait it out —
  `await Promise.allSettled(panel.getAnimations({ subtree: true }).map((a) => a.finished))`
  — after one frame, so the transition has actually started.

The motion itself is benched in `@tools/lab` under **shared/ui/overlays →
ModalMotion**, with the two durations on sliders ([[component-lab]]). Whether a
curve looks right is not a question a test can answer; whether the exit _runs_,
and whether the dialog stays in the top layer until it finishes, are — and
`shared/ui/tests/modal.browser.test.tsx` asserts both.

## What a call site may set, and what it may not

`shadcn/no-restyle` is at `error` in `oxlintrc.json`. It reports a call site that
changes a shared component's **colour, shape, spacing, typography or effects**
from outside. Two things stay the caller's, and the rule is configured to allow
both:

- **Layout** — `mt-*`, `w-full`, `flex-1`, `self-start`, `col-span-*`,
  `max-w-*`, `absolute`, `order-*`. Where a component sits is the page's
  business, not the component's.
- **`gap-*` on a container whose children are the caller's** — `Card`,
  `CardContent`, `CardFooter`, `CardHeader`, `Modal`, `DialogFooter`,
  `DialogHeader`, `PopoverContent`, `PopoverTrigger`, `DropdownMenuTrigger`. The rhythm between a
  caller's own children belongs to the caller. `gap-*` on `Button` does not: the
  space between a button's icon and its label is the button's.

Everything else has four legitimate answers, in order of preference: use a
variant that exists; add one, named and documented, when the treatment appears
more than once or is a real design concept; delete the class when it restates
the component's own default; move it onto a wrapper when it is really page
layout. Suppressing the rule is not one of them, and neither is picking a class
that happens to slip past it.

The reason the rule can be trusted at `error` is that it reads the component's
own variants and names them in the diagnostic — `Use a variant: default,
destructive, outline, secondary, ghost, link` — so the fix arrives with the
error rather than needing a trip to the source.

### cire's `SegmentedTabs` — one glass track, three meanings

The portals' segmented controls are one part (`cire/ui/src/segmented-tabs.tsx`,
owner's choice on englishstreetventures/osn#1845): a 28px track — a 1px
hairline on the surface at 30%, 2px inside — and 22px choices in sentence case
at the extra-small step, the secondary ink at normal weight at rest and the
readable accent ink at medium weight when chosen. The weight is the cue that is
not colour, since the inks read under 3:1 between the chosen choice and the
rest, and in the dark theme the glass does too; a hidden copy of each word at
medium weight holds its width, so a choice moving shifts nothing, and each
choice names itself with `aria-label` so that copy is never read. The chosen
one sits on glass: the raised surface at 55% under the accent at 14%
(composited into one colour, so a test can read what the label sits on), an
inner lip, a light inner edge (`--glass-edge`, an app token; white at 10% when
unset), an outer ring (`--glass-ring`, an app token; the hairline at 0.5px when
unset), the first lift and a 12px frosted backdrop. In the portals' light theme
the ring is readable gold at 80% and 1px, and it is what sets the glass 3:1
apart from its track: the gold word needs a pale glass to read at 4.5:1, so on
a pale track the fill alone cannot (host `DESIGN.md` §7,
`cire/host/tests/styles/glass-contrast.browser.test.tsx`). The glass glides at
`--dur-slow`: its place on `--ease-glide`, a spring that goes 3% past (falling
back to the app's ease-out, never to the bouncier `--ease-spring`), its size on
`--ease-out`, so it never grows past the choice (host `DESIGN.md` §4). It moves
inside its own layer clipped to the track's shape, so an overshoot is cut by
the track and no focus ring is. Under the pointer an unchosen choice goes
halfway: half the tint, an ink between the two. A hover's colours come and go
on `--dur-fast` with `--ease-out`; a choice being made arrives on `--dur-base`
with `--ease-in-out` (the one motion rule, host `DESIGN.md` §4; a browser takes
a transition from the state it moves to, so the choice giving the mark up runs
on the fast clock). Colours fade on named properties, so the 2px ring at 2px
never fades in; a reader who turned motion down gets no slide and no fade. The
frosted backdrop is filtered again on every frame of a slide: a cost on low-end
phones that the owner's frosted look accepts. In a contrast theme the chosen
choice keeps a 1px outline in the theme's text colour, since the theme drops
the glass. With focus on it the outline is a 5px double at -1px, whose inner
line is that edge and whose outer line stands where the 2px focus ring does, so
both read at once (`cire/ui/tests/contrast-marks.browser.test.tsx`).

`semantics` keeps each strip's meaning: `tabs` (a named tablist, one tab stop,
arrows, Home and End moving focus, Enter or a click choosing), `radio` (a
named radiogroup with one tab stop, the checked radio; the arrows move to the
next or previous radio, wrapping, and ask to choose it, as the ARIA radio group
does; a refused choice is never shown as made) and `current` (a named group of
buttons, the chosen one `aria-current="page"`). Items are keyed by `value`, so a
call site may rebuild them on every keystroke; `icon`, `name` (a fuller
accessible name), `describedBy`, `after` (a count, a mark) and `iconOnly` are
read as they change. `iconOnly` on the strip hides every label for assistive
technology alone and hands each to `tipAttribute`, the attribute the app's
tooltip layer reads (`data-tip` in the host portal); on an item it does the same
for that item alone, so some choices can show as their marks beside a word that
stays. `scroll` keeps the strip
on one row and scrolls it sideways inside its box, the chosen choice and one
the arrows reach kept in view without moving the page; a choice wider than the
strip shows its start. `class` sets the
strip's place in its row only.

`GLASS_FILL` (`@cire/ui/lib/glass`) is the glass's look without its place, for
a lone glass pill that is no strip's choice: the invite builder's place on a
phone. A contrast theme drops its fill, so such a pill draws its own edge
there. The guest site and the marketing site leave `lib/glass.ts` out of their
Tailwind scan beside `segmented-tabs.tsx`, so no glass rule reaches their CSS.

Where the portals draw it: a module's views (`ModuleShell`, `tabs`, icon-only
below 36rem with `data-tip`), the Edit modes (`EditWorkspace`, `radio`), the
RSVP page's events (`RsvpView`, `tabs` with `scroll`, a count and "New" after
each word) and its reply filter (`radio` with `scroll`, each reply's dot before
its word and its count after it, the replies icon-only on a phone beside an
"All" that keeps its word), the invite builder's sections under Content (`tabs`, `scroll`) and
the vendor portal's two views (`current`). Host `DESIGN.md` §7 has the look and
§A tab strip inside a view, §The invite builder's two tiers the layouts.

`createSlidingPill` (`cire/ui/src/lib/sliding-pill.ts`) is the highlight under
it, and the module rail's marker: `ease: "out"` (the default; place and size
on `--dur-base` and `--ease-out`) or `"spring"` (the glide above).
`cire/ui/tests/lib/sliding-pill.browser.test.tsx` samples the glide frame by frame: under
4% past, a size that never passes the choice's, a second tap that starts
from where the glass is, and no move for a reader who turned motion down.
`cire/ui/tests/segmented-tabs.dom.test.tsx` holds the roles and keys,
`segmented-tabs.browser.test.tsx` where the glass lands, the 28px and 22px
heights, each label's 4.5:1 on both ramps, the ring and the scrolling strip.

### cire's `Wordmark` — the way home, and its still copy

Both portals' top bars open with the same mark (`cire/ui/src/wordmark.tsx`): the
brand's monogram, 40px high, and 5px beside it, as the brand sheet spaces them,
the "CIRE / WEDDINGS" lettering, 24px high, both in `--ui-ink`, in a 6px box
(`rounded-ui-sm`, `px-1.5 py-0.5`) that takes the surface at 60% under the
pointer — the nav-row highlight the portal menus and the module rail draw. The
lettering shows from `@2xl/frame` (42rem) up, the width at which both bars go
from 56px to 64px, so the page that draws a `Wordmark` needs a
`@container/frame` round it; below that width, or with no such container, the
monogram stands alone. The box is 44px high, so its focus ring stays inside the
56px bar.

It is a button named by `label` alone ("Cire — all weddings", "Cire — your
listings"), which its type holds to open with "Cire — ", the first word of the
lettering, so a voice user who says "click Cire" reaches it (WCAG 2.5.3); both
drawings are `aria-hidden`. The hover changes only the wash, and that fade names
its one property on `--dur-fast` and `--ease-out`. The focus ring is `Button`'s
own, 2px at a 2px offset from `--ui-focus`, because a library part cannot count
on its app's blanket `:focus-visible` rule. The box pulls 4px left (`-ml-1`) and
never right: with a pull on both sides the ring lands on the divider (or
vendor's tabs) 8px along the bar's `gap-2` row, and left only it clears them by
4px. It takes no `class`, `size` or `variant`.

`WordmarkPlaceholder` is the same box and drawings with no role, no tab stop, no
hover and `aria-hidden`, for the static bar a portal's `index.astro` paints
until the island mounts, rendered to HTML with no client directive. The two
share one box string and one marks component, so the swap moves nothing. An SVG
counts as a first contentful paint and never as a largest one, so the island's
own text is the page's LCP.

**The artwork** is two SVG files in `cire/ui/src/brand/`, and nowhere else:
`monogram.svg`, which every Cire favicon draws whole as well, and `lockup.svg`
(the lettering, as outlines). They are the designer's final Icon, and the
lettering of the designer's Alternative Logo. To replace one, save the new
drawing over the same name and run `bun run --cwd cire/invites favicon`, which
draws every favicon again; no component changes, since each sets a height and
takes the width from the drawing. `cire/ui/src/brand/README.md` holds the steps,
and `cire/ui/tests/brand.node.test.ts` refuses a file that is not a plain
`currentColor` drawing: it matches the whole text against the few tags and
attributes a drawing needs, so a comment or an XML line is refused too, and it
holds each file to a byte ceiling, since the marks ship in every page.
`brand.browser.test.ts` refuses one whose artwork does not fill its `viewBox`.
The files are imported with `?raw` and set as markup (`innerHTML`, or Astro's
`set:html`), so they carry no id, style or script. An app draws them through
`@cire/ui/brand/monogram.svg?raw` and gives the SVG `overflow: visible`: an SVG
clips to whole device pixels, and a height that lands between two, as browser
zoom makes any height do, loses the foot of the lettering. cire's landing nav
does this in its own gold ([[cire-landing]]).

`cire/ui/tests/wordmark.dom.test.tsx` holds the click, the form, the
placeholder's inertness, the left-only pull and the ring's classes;
`wordmark.browser.test.tsx` both drawings in `--ui-ink` at 4.5:1 on the bar and
on the wash in both ramps, their heights, ratios and spacing, the breakpoint,
the 44px box, the ring inside the bar and its gap to the divider, and the copy's
drawings landing where the button's do.

### cire's `SignInPanel` and `SignInCard` — one sign-in for both portals

The host and vendor portals sign in through the same page. `SignInCard`
(`cire/ui/src/sign-in-card.astro`, props `portal` and `apiBase`) is its body:
a 30rem measure through the portal's `page-frame`, set at the top (`py-24`) so
the header never moves while the card below it grows; an `Eyebrow` naming the
product and the portal ("Cire · Host portal", "Cire · Vendor portal"); a roman
"Sign in" in the display face, sized from the page's container
(`text-[clamp(1.9rem,5cqi,2.6rem)]`, so the page's `<body>` carries
`@container/frame`); and the card, `signInCardClass` — the opaque card at the
largest padding with its top edge lit by the app's `--inner-lip`, kept in
its own module (`sign-in-card-class.ts`) so the island ships no card code —
holding the panel as a `client:only` island. The card, the measure and the
labels are the owner's choices.

`SignInPanel` (`cire/ui/src/sign-in-panel.tsx`, props `apiBase` and an
optional `auth`) is the island: copy at the small step, one large primary
pill, "Continue with Musubi", and a danger `Notice` read out as an alert when
the address carries `?auth_error=` — a line each for `sign_in_declined`,
`sign_in_failed` and `sign_in_unavailable`, the failed line for any other —
after which the marker is wiped from the address. It never leaves on its
own: it asks `resumeSession`, behind the page, whether this browser is
signed in already. Both that and the button return to `?returnTo` only when
it is a same-origin path with no `//`, no backslash and not `/login`, else to
`/`. After the press the label reads "Connecting to Musubi…" at full
strength and a hidden status line says the same; a second press does
nothing; a `pageshow` from the back-forward cache, or ten seconds
(`SIGN_IN_PENDING_RESET_MS`) with the browser still on the page, puts the
button back. That press is `createSignInPress` (`sign-in-press.ts`), which
holds no markup, so any other "Continue with Musubi" — the vendor's claim
page's — shares it and renders its own status line. `auth` is the four `@shared/rp-auth` calls, so a story or a test
can show every state without navigating; the portals pass nothing.

`cire/ui/tests/sign-in-panel.dom.test.tsx` holds the flow, each marker, the
`returnTo` refusals and the pending state's three ways back;
`sign-in-card.test.ts` reads the template for the island, the labels, the
roman heading and the top-set measure; `sign-in-panel.browser.test.tsx` the
copy, the button and the notice at 4.5:1 on the opaque card in both ramps,
and a press that keeps the 284px button's box at a phone's width.

### cire's `RequireAuth` and `SessionOutage` — before the session is known

`RequireAuth` (`cire/ui/src/require-auth.tsx`, props `frame` and
`onSignedOut`) stands in for a portal until its session is known. Each portal
passes its own frame. When the session cannot be read it draws
`SessionOutage`, never the sign-in page, since the person may be signed in.

`SessionOutage` (`cire/ui/src/session-outage.tsx`, props `reason` and
`onRetry`) is one `Notice` that ends in a `NoticeAction`, "Try again". Its
tone is `warn` for a rate limit and `danger` for the rest. It stays in place
while the session is checked again, and its words are redrawn on each failure.
`cire/ui/tests/session-outage.browser.test.tsx` holds the button's place
across phone and desktop widths.

### cire's Help parts — a request for help, and its answers

Four parts in `cire/ui/src/help/` draw Help. They take props and call back: none
fetches, routes, keeps a store or names a product. The caller turns the API's
page keys into words, sets each part in its own card under its own page heading,
and passes the support address. The portals add `AvatarDot`, `HelpPage` and
`HelpWait`, over one store.

| Part | Draws | Asks its caller |
|---|---|---|
| `HelpForm` | What the request is about, with "Remove", or no such box where `about` is left out; the message; the address for the answer, `optional` or `required`; then the reference in the form's place. "Remove" holds until `about` has another page, reason or `subjectId`, whatever the subject's name reads | `onSend` |
| `TicketList` | A row for each request, in the order given: its first line, status, date, and "New answer" beside a dot; or the empty state | `onOpen(id)` |
| `TicketEntry` | One request: what it was about, its status and reference, and each message under its date, with "Answer from support" over the answers | `onWriteAgain`, `onClose` |
| `UnreadDot` | An 8px dot, and "2 unread answers" for a screen reader; nothing at zero | nothing |
| `AvatarDot` | The same dot on an avatar's edge, cut out of `--ui-ground`; nothing at zero. The button around it stands `relative` and takes its name from `accountMenuName(count)`, since that name hides what is inside | nothing |
| `HelpPage` | A portal's Help page: the heading, the list, and the request the address names in the list's place, with each wait and failure. It reads the list again once `support.sent()` counts a request more. It puts focus on a request as it opens, and back on its row as it is left. An address that names the request on screen again changes nothing: what is being written stays | `support`, `onOpen(id)`, `onBack`, `ask` |
| `HelpWait` | An outline of what is on its way, unseen for the first 300ms, and `says` for a screen reader. `HelpOutline` (`one` for a single request) and `HelpFormOutline` go in it while a chunk is fetched | nothing |

- **An entry, not a chat.** Messages are split by hairlines, never drawn as
  bubbles, and nothing says someone is typing, is present or will answer by a
  time. `MessageThread` is for a couple and a vendor.
- **Statuses.** `new` reads **Sent** in `pending`, `answered` **Answered** in
  `success`, `closed` **Closed** in `neutral`. "Write again" shows in every
  status, "That fixed it" on an answered request alone.
- **The address starts empty, always.** A guess there would send a person's
  answer to someone else.
- **A failure keeps every word.** Its line takes focus, is read out each time,
  and ends on the support address. `too_many` and `ticket_full` are `warn`, the
  rest `danger`. A rejected promise reads as `failed`. A mistyped address is
  marked on its own field instead, and focus goes there. An answer moves focus
  only for someone still in the form; anyone who has gone on to another control
  keeps their place, and hears the outcome.
- **The caller owns the request.** `TicketEntry` holds no status or messages of
  its own: `onWriteAgain` and `onClose` answer once the new props are in.
- **One entry is one request.** `TicketEntry` keeps the draft, the open box and
  the failures under its `reference`. Hand it another and it starts afresh, and
  an answer still to come for the first shows nothing on the second, so a caller
  needs no `keyed` of its own.
- **A list read again keeps its place.** Rows and messages are matched by `id`,
  so new objects for the same ones keep their elements, and focus.
- **Nothing moves while it waits.** `TwoWords` holds the width of the word a
  button is not showing, so "Sending…" leaves Cancel where it is. "Write again"
  scrolls the box it opened into view once the box has grown.
- **The store is `createSupportRequests({ as, apiBase, authFetch, profile, onOtherPerson })`**
  (`cire/ui/src/lib/support-requests.ts`), one for each portal, `as` a `host` or
  a `vendor`. It says whether support is `on` (`null` until known: draw Help on
  `true` alone), counts what is unread, reads and sends, and turns each refusal
  into a word the parts know: the ones it does not name are `failed`. It keeps
  one `sendKey` for one message and makes a new one when anything in it changes.
  Every write names `profile`. An answer of `other_profile` empties the store
  and calls `onOtherPerson`. After a write refused for want of a session,
  `signedOut()` is true and it reads no summary by itself; a page that shows
  typed words holds back its own reads too, so it is not taken away under them.
  It throws nothing, and logs nothing of a request.
- **The limits are copies.** `rules.ts` repeats the support Worker's 4,000
  characters, counted after trimming, and its address rule, so a browser loads
  none of the Worker's code. `tools/local-support/tests/d1/help-rules.test.ts`
  holds both to the Worker, and the address rule to `replyToProblem`
  (`@shared/email`) for each character up to U+FFFF. The comparison is there and
  not in `@cire/ui`, so an edit to an email template does not run cire's tests.

`cire/ui/tests/help/help.browser.test.tsx` holds each state with no word outside
its box at 320, 390 and 1440px, and at 200% text on both phones, its ink at 4.5:1 and the dot at
3:1, on both ramps. The guest and marketing sites draw no Help part, so their
stylesheets leave `cire/ui/src/help` out of the scan; a page there that draws one
needs that line gone.

### cire's `PersonAvatar` — a face, or an account's circle

One part draws a person's photo everywhere cire shows one
(`cire/ui/src/person-avatar.tsx`): a face on a task, the portals' account
triggers and the guest site's account card. It is built on `@shared/ui`
`Avatar` and `AvatarImage`, which take layout classes only, so its frame, ring
and colours sit on its own root span. The photo is drawn only from an absolute
`https:` URL, with `referrerpolicy="no-referrer"` and `alt=""`; the whole part
is `aria-hidden`, and the caller names the person in text. A URL that fails to
load joins one set for the page: the face that failed falls back at once, and
no face that has not drawn that URL asks for it again, so vendor's placeholder
trigger and the real one agree. One that already drew it keeps it, and a new
URL gets its own try.

`fallback` picks the stand-in, by what the face is for:

- **`blank`**, a face in a stack or a list: the empty avatar, a figure in the
  page's colour cut from a disc of faint ink (`--ui-ink-tertiary`) laid over
  the page's colour, so it is opaque where faces overlap. Never initials. No
  frame.
- **`initial`**, an account's circle (it needs `name`): a hairline circle with
  no fill of its own, round the photo too, and the name's first grapheme in
  readable gold in the display face at weight 600, at half the circle's inside
  width (`50cqi`, with `@container` on the root: 17px in a 36px circle, 19px in
  a 40px one), upper-cased only when that keeps it one letter. The letter's
  size and weight are the owner's choices.

`ring` draws the stack's 2px band in the page's colour outside the circle, a
box-shadow on the root, so the photo keeps its size; `Avatar`'s
`ring="surface"` paints a border inside the circle instead. `class` is required
and sets the size and the place: the root measures its letter from its own
width, so it takes none from its contents.

`avatarTriggerClass` (`avatar-trigger-class.ts`, a module of its own so the guest
site, which draws no trigger, leaves its classes out) is the 36px round button an
account menu opens from: the
portals' pill ground (`--pill-ground`, the surface at 30%) and `Button`'s ring; the `initial` avatar inside it
(`class="size-full"`) draws the hairline, and its edge turns `--ui-accent-soft`
under the trigger's pointer (`group/avatar-trigger`). The fill is the
trigger's, not the avatar's, because the guest site lays no ground of its own
under a gold word. Neither imports any menu code,
so a trigger can draw before a menu's code has loaded.

`cire/ui/tests/person-avatar.dom.test.tsx` holds the URL guards, the failed-URL
set, both stand-ins and the initial's graphemes, the ring classes and the
trigger's ring; `person-avatar-source.test.ts` that neither file imports a menu
library; `person-avatar.browser.test.tsx` the initial at 4.5:1 on its disc in
both ramps, the letter's size and weight, the ring outside the photo, the
opaque blank disc, the trigger's edge and ring, and the edge's fade.

### cire's `SkeletonOutline` — the real row, drawn hollow

A view that loads renders its own rows from a typed sample inside
`SkeletonOutline` (`cire/ui/src/skeleton-outline.tsx`), and the outline paints
them as a placeholder: the placeholder is the loaded row's height at every
width because it is the loaded row's markup, with no height written down. The
look is the owner's (englishstreetventures/osn#1955):

| Part | Drawn as |
|---|---|
| A run of words or digits | A bar the height of its letters, one per wrapped line, 4px corner at both ends of each (`box-decoration-break: clone`) |
| Text with no letter or digit (a dot, a dash) | Nothing |
| A `button`, `input`, `select`, `textarea`, a switch's track, a meter (`progressbar`, `meter`), anything marked `data-skeleton="block"` | One block, its border, shadow and gradient cleared, what it holds hidden |
| A picture (`img`, `video`, `canvas`) | One block in its own corner, its pixels moved out of its box (`object-position`) |
| A `button` marked `data-skeleton="text"` (a sortable column head; `CardCtaButton` carries it) | Its words and glyph, as above, no block |
| A glyph (`svg`) | A small block, 4px corner |
| Frames, hairlines, grounds | As they are, still |

Bars, blocks and glyphs are the ink at 10% and pulse on `PULSE`'s timing (2s ×
`--motion-scale` on `--ease-in-out`), written out as literal classes, which
`skeleton-outline.browser.test.tsx` holds to what `Skeleton` computes; frames
do not pulse. The outline is `aria-hidden` and `inert`; the region that holds
it and what replaces it carries `aria-busy`, and an outline lent to a bar
outside that region (the households' count line in the view bar) needs none.
A text query still finds the sample's words in it, since `getByText` and
`findByText` read hidden text: a test that waits for such words goes on before
the page has loaded, so it waits for `[data-skeleton-outline]` to go as well.
It builds its runs with `document` as it renders, so it renders in the browser
only: in a `client:only` island, never in a server render.

How it draws a bar: as its children arrive it moves each run of words, once,
into an inline `<span data-skeleton-run>`, and CSS does the rest — wrapping,
resizing and font loads move each bar with its text. Nothing is measured. An
inline background is the only way to round each line's ends, and most text in
a row sits bare in a block (`td`, `dt`, `p`), where no selector reaches it; a
struck-through line instead has square ends, draws a nested run differently in
Chromium and WebKit, and darkens once per decorating box under a translucent
fill. Text in an `svg`, `option`, `textarea`, `script`, `style` or `title` is
left where it is. It uses no `@scope` and no `:has()`, which are past cire's
floor (Chrome/Edge 111, Firefox 114, Safari/iOS 16.4).

It takes no `class`: its children bring their own layout, in the wrapper the
loaded content has. A call site may set `data-skeleton="block"` on a part of
the real row that is a disc or a chip, and `data-skeleton="text"` on a button
drawn as words. Both are plain attributes on the loaded markup and do nothing
outside an outline.

The children are a still picture, rendered once from constant samples: a run
that appears later inside them, under a `Show` that flips after the outline
mounts, is not drawn, and a reactive text moved into a run may stop updating. A layout that changes renders a new outline, by a `Show`
around it or a top-level child that changes, which the outline marks again.
Samples are typed against the real row's type and live beside the component
that renders them; they are never shown, since everything in the outline is
transparent (the owner's call on #1955).

The guest site and the marketing site leave the file out of their Tailwind scan
(`@source not`), since neither draws it. Both portals scan it: `MessageThread`
draws one in each.

`cire/ui/tests/skeleton-outline.dom.test.tsx` holds which text becomes a run, what
stays alone and the wrapper's attributes; `skeleton-outline.browser.test.tsx`
holds the bars per line, their fill and corner in both ramps, the blocks and
glyphs, the hints, the untouched frame, hairlines and ground, the outline's
size against the loaded markup's at two widths, that nothing inside takes
focus or a click, and the pulse on the pieces alone. Stories:
`tools/lab/src/stories/cire-ui/skeleton-outline.story.tsx`.

### cire's `AvailabilityCalendar` — a vendor's days, marked or read

`AvailabilityCalendar` (`cire/ui/src/availability-calendar.tsx`) is a month of
a vendor's days on UI SDK's headless calendar. The vendor portal marks days on
it and the host portal reads them in an opened listing; how it looks is
`cire/host/DESIGN.md` §7, A vendor's days. `AvailabilityMark`
(`availability-mark.tsx`) is one day's state, a disc with a glyph and its word,
and exports the disc alone as `AvailabilityDisc`.

- **The mark is its own file so a page can draw it without the calendar.** The
  host's directory card imports the mark; both portals import the calendar from
  a lazy chunk only.
- **`paint` turns reading into marking.** Without it the days can be reached
  and not pressed, `events` are ringed and named, and a legend shows. With it a
  press reports the days it changes through `onChange`, and the caller draws
  them by passing a new `days`; the component holds no marks.
- **The weekday heading's rule lives in the component**, so no caller can get it
  wrong: it marks only the shown month's days with no mark, never one that
  holds another status, and clears the picked status once none is unmarked.
  Its changes carry `from`, what each day showed; a press on one day carries
  none. The caller passes on what it last read as saved, so the server can
  leave alone a day marked since ([[cire-vendors#Availability]]).
- **The headings take `quiet`'s colours through `buttonLook`**, and fade to 40%
  when a press would do nothing. Without `paint` the weekdays are plain table
  heads in small caps.
- **`headingLevel` places the month in the page's outline**: `h3` by default,
  `h4` in the host's opened listing, under its "Availability" `h3`.
- **A day is a plain `YYYY-MM-DD` string.** Format one with `formatDate` from
  `@ui-sdk/solid/date`, never through a local-time `Date`, which names the day
  before for a reader west of UTC.
- **`first` and `last` bound it.** A day outside them has no mark, cannot be
  pressed or focused, and stops Previous and Next.
- **The guest and marketing sites leave both files, and `lib/status-mark.ts`,
  out of their Tailwind scan** (`@source not` in each stylesheet), as they do the
  glass.
- **A filled disc's shape and edge come from `@cire/ui/lib/status-mark`**, which
  the host's reply circles draw from too. Change a tick, a question mark or the
  edge there. The host's seating chairs take the question mark from it and
  repeat the edge's mix as a stroke, `MARK_RING` in `seating/FloorTable.tsx`:
  change that with it, or `ChairMark.browser.test.tsx` fails.

A headless test of a page that draws it needs UI SDK transformed with the app
rather than loaded by Node (`server.deps.inline`, set in the `unit-dom` project of
`cire/ui`, `cire/vendor` and `cire/host`, and in `tools/lab/vitest.config.ts`):
loaded by Node, its plain modules bring a second Solid and a part cannot find
its root's context.

### cire's `Combobox` — one choice, found by typing

`Combobox` (`cire/ui/src/combobox.tsx`) is UI SDK's combobox as a form-height
field over the accent menu's panel and rows. The host portal's country field
(`cire/host/src/components/CountryField.tsx`) is it with the places, and its city
field (`cire/host/src/components/CityField.tsx`) is it with `chosenOnly`.

- **The caller searches.** `search` answers the rows for the text typed, the
  likeliest first, and every row for none; `labelOf` names a value, so the
  field can show one no row holds, and shows it for a row just chosen, whose own
  `label` may say more. A row's `detail` is seen and not read out.
- **Clearing the text clears the choice**, and `onChange` answers null. With
  nothing typed no row is highlighted but the chosen one, so Enter chooses
  nothing until an arrow or the pointer moves to a row.
- **`onChange` says how the value changed**, as its second argument: `chosen`,
  `settled` for text left in the field, which with late rows can be long after it was
  typed, and `put-back` when Escape brings back a choice that clearing the text took
  away. A caller that changes something beside the value reads it, as the event form
  does with an event's zone.
- **Text left in the field is taken when it means one value.** When focus
  leaves, a press lands outside or the form is sent, the component takes the
  value `meantBy` answers, or the one row left.
- **`chosenOnly` takes only what `meantBy` answers**, never the one row left. Set
  it when the one row left can be a value nobody meant, as the one town a
  half-typed name still finds. It also asks `meantBy` again when rows arrive after the
  field was left, so a slow list settles by itself.
- **Other text stays in the field, and the caller refuses it.** `onUnmatched`
  is told the text no choice has been made for, and null once there is none or
  the field goes. `value` is still the earlier choice, so a form must send
  nothing while there is such text: say so with the `Field`'s `errors` and focus
  the input by its `name`, as `CountryPage` and `SettingsPanel` do.
- **Escape closes the list and puts the choice back**, and with the list closed
  over text left in the field it still puts the choice back. It closes nothing
  else, inside a `Modal` too: the list is drawn in the top layer, beside the
  field in the document.
- **It says each choice aloud** in a polite live region of its own, the same
  row chosen again included. UI SDK says how many rows are left.
- **A row is 44px tall** in a window 40rem wide or less or under a coarse
  pointer, and in a contrast theme the lit row has an outline.
- **It takes listed values only.** `search` answers at once with the rows it has. A
  `search` that reads a signal is asked again when that changes, so a caller may
  fetch the rows and say in `empty` why there are none, as `CityField` does. With
  `empty` blank and no row, no panel is drawn, for a caller that says why beside the
  field. A
  field that also takes what no row holds is not it: the host portal's
  handle search (`cire/host/src/components/HandleSearch.tsx`) draws its own list.
- **Import it from a lazy chunk** where the page's first load is watched. The
  portal's Settings does ([[#Adding a new component]]).

### cire's waves — the builder's narrow preview, opened by a wave

`@cire/waves` holds the two waves the invite builder's narrow preview opens
with (englishstreetventures/osn#2415), kept for use elsewhere in cire as well;
the builder picks by `?preview-wave=` ([[cire-invite-builder]] §Organiser UI,
"The narrow preview: opened with a wave"). It is not a general part: one surface uses it, so it lives under
`cire/`, where a change redeploys the cire sites alone, not under `shared/`:
`scripts/deploy-surfaces.ts` redeploys cire/host, the one surface that bundles
it, and `scripts/tests/deploy-surface-map.test.ts` fails if that filter drops it.

| Export | What it is | Fallbacks |
|---|---|---|
| `@cire/waves/gilded` — `GildedWave` | Ours. Takes a frame the caller positions and owns its `hidden`. A change of `revealed` runs a same-document View Transition: the frame's picture is held and cut by a feathered circle on the wave's front (`--cire-gilded-mask`, rules scoped to `:root.cire-gilded`), and a WebGL 2 canvas draws the gold band, its crest, the colour left on the frame's edges and the dust. Front, mask and gold come from one function of progress (`src/gilded/wave.ts`). It never pictures the page. With `fromBehind` set to the cloth (below) the gold gathers round the source's outline and leaves as one fold of cloth, the source whole above it, as setup's last press does; `prepare` makes either kind's canvas and shader ready while the page is idle. `onSwap` comes in the turn the frame shows or hides: as a wave or a fade in starts, and as a fade out ends; `onHandover` comes when the new side is live, later in the run; `onFinish` when the gold is gone | no WebGL 2, or shaders that will not build: the transition alone. No View Transitions, or reduced motion: an opacity fade on `--dur-slow` |
| `@cire/waves/cloth` — `CLOTH` | The second kind of Gilded wave, handed to `GildedWave` as `fromBehind`: its path, its shader and its dust. An entry of its own, so a caller that only wants the band, as the invite preview does, loads none of it (`cire/waves/tests/hooks.test.ts`) | as `GildedWave` |
| `@cire/waves/distortion` — `DistortionWave` | A Solid port of the React wrapper of Jakub Antalik's Distortion Waves round its core, vendored unedited in `cire/waves/vendor/` (MIT). Upstream's defaults: it pictures the element for its lens, takes the first picture at idle, uses the type's own palette. No `overlay` slot; the handle carries `reset`, the element and the controller. The MIT notice ships in the bundle as `DistortionWave.licence`, since a minified Vite 8 build keeps no comment | reduced motion or no WebGL 2: the controller's 300 ms crossfade. A controller call that throws: the crossfade from then on |

Both are dynamic imports in the builder, so neither is in the portal's first
load. Both are exceptions to the motion ladder (`cire/host/DESIGN.md` §4):
an animation library, a run longer than `--dur-slow`, and timings that do not
follow `--motion-scale`. In a development build `window.__cireWaves` holds the
E2E flow's hooks; `tests/hooks.test.ts` fails a production bundle that carries
them, or that lacks upstream's notice. The browser tests (`cire/waves/tests/*.browser.test.*`) take one failure
mode each; `cire/waves/README.md` has the rest.

### cire's `Button`, as a vocabulary

`@cire/ui`'s `Button` is the house style rather than the shadcn set — pill
actions, sentence-case labels at normal tracking in a medium weight, a gold
primary — and on a cire surface it is where a call site's colour, shape and
padding have to come from. Twenty variants, grouped by the job rather than
by the look:

| Group          | Variants                              | What each is for                                                                                                                                                                                                                              |
| -------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit         | `primary`, `cta`                      | The one thing to do on the screen. `cta` is the guest site's: outlined at rest and filled on hover, because an invite is restrained enough that a gold fill at rest would be the loudest thing on a page whose job is a photograph and a date |
| Secondary      | `outline`, `quiet`, `bar`, `dashed`   | A gold edge, a neutral action, the portals' bar icon button, and the empty slot — a dashed box promises that something _appears_, a solid one that something _happens_. `outline`'s 40% edge turns full gold under the pointer and nothing fills, so its gold word keeps its rest contrast wherever it sits (`cire/ui/tests/outline.browser.test.tsx`). `quiet` holds its hover look (gold edge, readable gold) while what it opens is open (`aria-expanded`); at `icon` it is a portal row's icon action. `bar` rests as `quiet` does; under the pointer its ground lifts to the surface at 60% with the body ink and a gold edge, and while what it opens is open (`aria-expanded`) it stands on the raised surface in the body ink and its hairline, which the pointer does not move — the hover is gated on `not-aria-expanded` (`cire/ui/tests/portal-pills.browser.test.tsx`) |
| Destructive    | `danger`, `quietDanger`, `bareDanger` | Red at rest for the button that commits it; muted at rest and red on hover for the control that merely offers it, boxed (`quietDanger`) or as a glyph (`bareDanger`). A column of red-outlined buttons down a table reads as an error state   |
| Text           | `link`, `subtle`, `touchLink`         | Accent ink, muted ink, and muted ink carrying its underline at rest. The last is for a link whose underline must show without hover: on `@cire/invites`, read on a phone where there is no hover to reveal one. A link set inside a sentence is not a `Button` at all: it takes `proseLinkClass`, below |
| Glyph          | `bare`                                | An arrow, a cross, a disclosure caret. No underline, because there is no word to underline                                                                                                                                                    |
| Field          | `field`                               | A control shaped like the field it stands in for — the dietary picker's collapsed trigger, in a column of text inputs: an input's padding and weight, the text field's corner, transparent like the inputs around it |
| Chrome         | `chip`, `round`                       | A control in a sheet's own chrome rather than its content. `chip`: the guest event sheet's badge, "Give RSVP →" and "← See details", in its bar beside the round close button — a pill on the surface fill, opaque because content scrolls under it, in accent ink because it leads somewhere. `round`: a glyph on that same opaque disc with no edge — the sheet's close × — muted ink that brightens on hover while the fill stays |
| State and fill | `choice`, `toggle`, `glass`, `tile`   | `toggle`: one pill that is on or off by itself, `aria-pressed` — `quiet`'s rest and hover; pressed, a `--brand-wash` ground (an inset shadow, so it moves on `--dur-fast` with the edge and ink), a `--brand-ink` edge and the body ink, and no hover change (the portals' "Seat 2 together"). One option among several, marked through `aria-pressed` **or** `aria-checked` so a toggle group and a radio group look the same — an accent edge, accent ink and a 2px 60% ring, the edge and ring, chosen and under the pointer, in `--ui-accent-mark` ([[design-tokens]]); and the control that _is_ a block — a card, a row — where a hairline stops describing the target. Under the pointer an unchosen `choice` goes halfway to chosen (edge and ink a `color-mix` of rest and chosen, a 1px 30% ring, so chosen and hovered differ by the ring's width and not by gold alone), its hover on `--dur-fast` with the arriving curve and its choosing on `--dur-base` with `ease-in-out`. Locked with `aria-disabled`, no variant answers the pointer, and they differ in look alone: a `choice` keeps its look, so the answer just given stays legible while it saves, and every other variant fades to 40%. `disabled` fades a `choice` too. `glass` is the portals' one of several (a scheme preset, the preview's Desktop and Phone, a crop's shape): the glass track's look at rest, a strip choice's halfway hover, and chosen the strip's glass in readable gold at medium weight, the rest at normal — the cue that is not colour, as a strip's, with each word's width held by an unseen medium copy drawn as generated content (`GLASS_WORD`, the strip's own) and the pill named by its word — on the same two clocks; its classes are `GLASS_CHOICE` in `lib/glass.ts`, held to the strip's by `cire/ui/tests/glass.test.ts`, and the guest site keeps `choice`, as does a swatch whose own fill is what is chosen |

Six sizes, and they are not one scale:

| Size             | What it gives                                     | For                                                                                                              |
| ---------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `sm`, `md`, `lg` | three steps of label padding and type; `sm` takes `--pill-sm-height` where an app sets it (the portals: 28px) and its padding's own 31px elsewhere | An ordinary control                                       |
| `form`           | md's sides and type at the 34px form-field height (`field`: its own padding and type at 34px) | A button beside a portal form field                                  |
| `swatch`         | one hairline of padding, no type at all           | A control whose content is the thing itself — a colour swatch, a product thumbnail. The picture is what sizes it |
| `icon`           | square, sized to the glyph rather than to a label; boxed, a 28px circle | A single glyph                                                                                     |

**The portals' tokens.** `Button` reads app tokens the host and vendor
portals set and the guest site and the marketing site leave unset (`toggle`'s pressed look also reads `--brand-wash` and `--brand-ink`, which only the portals define; unset, its edge falls back to the accent ink and it draws no wash, and `cire/ui/tests/toggle.browser.test.tsx` holds both):
`--pill-ground`, the ground every non-primary boxed pill sits on (`cta`,
`outline`, `quiet`, `bar`, `quietDanger`, `dashed`, `danger`, `choice`, `toggle`, `glass`; in
the portals the surface at 30%, the glass track's ground; unset, transparent),
and `--pill-sm-height` (above). `avatarTriggerClass` and `FileInput`'s button
read the ground too. `cire/ui/tests/portal-pills.browser.test.tsx` measures
both with the portals' values and without.

**In a contrast theme** (forced colours) every fill, tint and ring is dropped,
so a `Button` that is `aria-pressed` or `aria-checked`, whatever its variant,
has a 1px outline on its edge in the theme's text colour. With keyboard focus
the outline is a 5px double at -1px: the inner line is the chosen edge, the
outer one stands where the focus ring does on any other button. An outline
takes no room, so nothing moves (`cire/ui/tests/contrast-marks.browser.test.tsx`).
`Button` adds the classes when a call site passes `aria-pressed` or
`aria-checked`, whatever its value, and to no other button: they are long, and
each button on a guest page is in the HTML of its first paint, which has a limit
(`scripts/first-load-budgets.txt`). `buttonClass` alone never adds them, so a
control that can be chosen is a `Button`, not a `<button>` wearing the classes.

Five sizing tables, picked by the variant. The borderless ones take the type
step and none of the box padding or weight, because `px-5 py-2` around a text
link is a word floating in a gap. `tile` takes square block padding, because its
interior is a small layout — a numbered marker beside two lines of text — rather
than a word. `field` takes an input's padding and weight. `round` takes a square per step — 28px at `sm`, 32px at
`md`, `icon` and `swatch`, 34px at `form`, 44px at `lg` (the close ×, the guest site's touch floor) — its glyph on the
`base` text step, and the close × on `lg`. A `round` button, and any `Button` at the `icon` size, holds one glyph hidden
from assistive tech, so its type requires `aria-label` or `aria-labelledby`
when the variant or size is written as a literal. Everything else takes
the ordinary one, whose side padding is a step wider than a rectangle's because
a pill's round ends eat into the room beside the label.

**In a window narrower than 20rem**, which on cire's sites is a phone with the
browser's text enlarged, a `Button` is never wider than its box, its label
wraps, and the fixed heights (`sm` in the portals, `form`) become least heights,
so it grows with its words. `Card`'s `md`, `lg` and `xl` paddings are 1rem
there, `FileInput` never runs past its column, and a `SegmentedTabs` choice has
0.5rem of padding at each side. No phone meets the step at 16px text.

Three more `Button` rules (`cire/ui/src/button.tsx`). `bare` keeps `min-h-6 min-w-6`, the 24px target floor of WCAG 2.2 SC 2.5.8; without it the glyph's box measures 22.3 × 18.8px. The transition names its properties rather than using `transition-colors`, which also fades `outline-color` and would ease the focus ring in over the hover's duration. And `aria-disabled` holds: the browser still fires a click on an `aria-disabled` button, so `Button` swallows it. Nor does a locked button answer the pointer: every variant's hover is gated on `not-aria-disabled`, so under it the button looks as it does at rest (`cire/ui/tests/locked.browser.test.tsx`).

*Unverified — no command or date recorded for the 22.3 × 18.8px glyph box.*

Other `@cire/ui` rules that are easy to break:

- **The dietary picker's popover form is its own entry point** (`dietary-presets-popover.tsx`). It pulls in UI SDK's popup engine, about 47 KB gzip, which would push the guest invite past its size guard ([[bundle-size-guards]]).

  *Measured 2026-12-14 — `bun run --cwd cire/host build` on 905acefd8, then Node's `gzipSync` (default level) of `cire/host/dist/_astro/popup.*.js`, UI SDK's popup chunk: 47272 B*
- **The picker names its `<fieldset>` with `aria-label`, not a `<legend>`** (`dietary-presets.tsx`). Callers wrap it in a fieldset whose legend names the household member; a second, inner legend makes screen readers announce only that one and drop the member's name from every checkbox.
- **`createSlidingPill` stops observing each item when its element goes**, not only when the component unmounts: a tab strip inside `<For>` rebuilds its rows on every switch, and a kept observation holds a dead subtree.
- **`themeBootScript` accepts only a plain dotted storage key** (`lib/theme-boot.ts`). The script is inlined in `<head>`, so a key that could close the element or the string would write markup there; any other key fails the build.
- **`Eyebrow` checks its `as` at run time.** `Dynamic` writes the tag name into the page as given, so a value cast to `EyebrowElement` from stored data must not reach it unchecked.

The corner is not in the sizing tables. Each class string carries exactly one,
`base:`-prefixed, from a contract role rather than a size step, so each cire app
sets how round its buttons are once, in its stylesheet ([[design-tokens]]):

| Variant or size                         | Corner                 |
| --------------------------------------- | ---------------------- |
| size `swatch`, whatever the variant      | `base:rounded-ui-field` |
| variant `tile` or `field`               | `base:rounded-ui-field` |
| variant `chip`                          | `base:rounded-ui-pill` |
| variant `round`, at every size           | `base:rounded-ui-pill` |
| every other variant and size             | `base:rounded-ui-control` |

A tile is a block, a field holds a value and a swatch frames a picture, so a
pill would read as a lozenge around each. `chip` and `round` take the `pill` step rather
than the `control` role: it sits beside a round close button and stays round
whatever an app maps `control` to. The borderless variants take `control` too;
with no border and no fill, only their focus ring shows it.
Because no default corner is a plain utility, a caller's plain `rounded-*` in
`class` wins rather than tying with it (§Class composition above).

`choice`'s hover is gated on the option being neither chosen nor locked, and the
gate is written inside `base:` — `not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:…` —
because Tailwind applies stacked variants left to right: `base:hover:x` compiles to
`:where(.x):hover`, which keeps the hover's own pseudo-class weight, and a gate
of three `:not()` before `base:` would outrank a caller's plain `hover:` class.
Written the other way the whole selector sits in `:where()` and a caller still
wins (`cire/ui/tests/choice.browser.test.tsx`). A hover gated on nothing but the lock is written `not-aria-disabled:base:hover:…`, which compiles to `:where(…):hover`, the weight `base:hover:` has.

**The press.** While a pointer or a held Space presses a cire `Button`
(`:active`), or a held Enter does, it scales to 0.97 on `--dur-fast` and
`--ease-out`, and eases back the same way when let go. Every variant presses:
the owner's choice of 2026-12-02 on englishstreetventures/osn#2178 ("candidate
A, scale only"), from three looks rendered in the lab, and the look
`@shared/ui`'s `Button` takes (§Press above).

- **Enter.** Enter activates a button on the way down and, in Chromium, gives
  no `:active` (Firefox and WebKit are unchecked), so `Button` sets
  `data-enter-press` on itself while Enter is held. It lets go on Enter's keyup
  wherever that lands, and when the button loses focus, the window loses it or
  the button leaves the page, so a press whose click moves focus or disables
  the button is never left pressed. It presses only when the key's default
  runs: a handler that takes Enter over stops this press as it stops
  Space's. Not `data-pressed`,
  which UI SDK's toggle sets while it is on.
- **`buttonClass` alone has no Enter.** An `<a>` or a trigger dressed with
  `buttonClass` presses under the pointer, and under Space where it is a
  `<button>`; Enter needs `Button`'s script.
- **Not while it cannot act.** Not while `disabled`, `aria-disabled` or
  `aria-busy`. The last two keep focus, so Space still reaches `:active` on
  them. A `choice` locked with `aria-disabled` keeps its look and does not
  press.
- **Not under `prefers-reduced-motion: reduce`.** The rule sits behind
  `motion-safe:`: the apps' reduced-motion switch zeroes durations only, and
  would let the scale land at once.
- **`scale`, not `transform`, and `none` at rest.** A transform a call site
  sets composes with it, and only a held button is a stacking context.
- **One clock for the press.** `scale` joins every variant's transition list
  on `--dur-fast`. A chosen `choice` or `glass` moves its colours on
  `--dur-base` with `--ease-in-out`, so its chosen states spell their
  durations and curves out one per property, `scale` last, on the fast step
  and the arriving curve.
- **The guards sit inside `base:`**
  (`motion-safe:active:not-disabled:…:base:scale-97`), so a caller's plain class
  wins over the press as over every default here. A call site that sets
  `transition-*` on a `Button` replaces the list, and the press then jumps.

`cire/ui/tests/press.browser.test.tsx` runs in Chromium with real mouse and
keyboard input, since a dispatched event sets no `:active`. It holds the press
under a pointer, Space and Enter, on its clock and at every variant, and an
`<a>` wearing `buttonClass` under a pointer; each way Enter lets go, and that a repeated Enter or a
button removed mid-hold leaves no listener behind; a caller's handler that
takes Enter over; each refusal and reduced motion; a caller's plain
`scale-100` winning over the press; and a caller's `translate` or `transform`
staying while it scales. `cire/ui/tests/portal-pills.browser.test.tsx` holds a
chosen pill's clock per property. Read from the code, not tested: that
`buttonClass` alone has no Enter, that only a held button is a stacking context,
and that a call site's `transition-*` makes the press jump. The lab's
`cire/ui/Button` → `Press — …` stories show each state ([[component-lab]]).

*Unverified — iOS Safari sets `:active` on a tap only when a touch listener sits on the element or an ancestor, and no cire app adds one; whether a tap shows the press on an iPhone has not been tried.*

`cire/ui/src/button.tsx` carries the reason for each in its own doc comment, and
that is the bar for adding one: a variant is a design concept somebody can name,
not a colour somebody wanted. `custom`, `alt` and `variant2` are not names.

**A link inside a sentence is not a `Button`.** Every `buttonClass` output
starts `inline-flex … whitespace-nowrap`, which holds a long link to one line.
`proseLinkClass({ tone })`, from the same file, gives an `<a>` set in running
text its classes instead: inline, so it wraps with its sentence; underlined at
rest at a 2px offset, so colour is not the only thing marking it (WCAG 1.4.1);
no type size and no weight, so it takes the sentence's. Three tones: `accent`
(the default), readable gold, unchanged on hover; `muted`, the secondary ink,
brightening to the body ink on hover as `touchLink` does; `danger`, the error
ink (`--ui-danger`), for the one action that ends a line of error words, such as
the guest editor's "Fix 2 errors" in "Fix 2 errors before saving."
(`cire/host/DESIGN.md`, "The stuck stack"). A `<button type="button">` wears it only as a
short action ending a line of words, which never has to wrap: the `danger`
tone's "Fix 2 errors", and the `accent` "Upgrade" that ends the plan's line in
cire's rail footer (`cire/host/DESIGN.md`, "The rail's sections and footer"). A link inside a
tinted `Notice` takes `accent` too, not the notice's ink (owner,
englishstreetventures/osn#1838). It draws `Button`'s focus ring itself, since
`@cire/landing` has no blanket `:focus-visible` rule, and its transition names
its colours only. It is for an `<a href>` that goes somewhere: a `<button>`
lays out as an inline block even at `display: inline`, so its words never wrap
with the sentence. A way to another screen written into a sentence is still a
link with a real address, whose click handler may take over the plain click to
do the navigating and leaves a modifier or middle click to the browser; an
action that goes nowhere stays a `<button>`, outside the sentence. A link that stands alone is not this either: it is a pill,
`buttonClass({ variant: "outline" })`. The organiser portal draws its pills through `LinkPill`
(`cire/host/src/components/LinkPill.tsx`): `sm` at 28px, a destination's 14px mark before the word, and a 28px circle
with the word in its name, and in the shell's tooltip on hover and keyboard
focus, in a row under 14rem (`cire/host/DESIGN.md` §7). The guest site's pills
are `md` at its 44px floor.

### `@osn/auth-ui`'s `CheckEmailView` — the wait after a flow emails a link

[CheckEmailView.tsx](../../osn/auth-ui/src/CheckEmailView.tsx) is the screen
sign-up, recovery, step-up and email change show once they have emailed a link:
"Check your email". It is presentational. The parent sends the link, polls for
the confirmation and passes `status`; the view decides what the person sees and
hears while they wait, and when Resend may be pressed. Its design rules — type,
layout, states, errors, focus — are in
[`osn/auth-ui/DESIGN.md`](../../osn/auth-ui/DESIGN.md); this section holds its
props, the decisions behind them, the host's rules and the tests. Its sizes
resolve through `musubi/social/DESIGN.md`'s mapping, the one app that renders
it.

| Prop | What it does |
| --- | --- |
| `email` | The address the link went to, in the body ink, with `translate="no"` so a browser's page translation cannot rewrite it. Absent, the view says "your email address": step-up mails the account's own address, which its tab does not hold |
| `purpose` | `sign-up`, `recovery`, `step-up` or `email-change`. Picks the line saying what opening the link does, and recovery's wording below |
| `status` | `waiting`; `expired`, which unlocks a new link at once; `error`, beside `errorMessage` (a generic line when it is empty) |
| `onResend` | Called once per accepted press. A rejection is the parent's to report, through `status` |
| `onChangeEmail` | "Start again": back to the address, kept, from the first moment. Absent, no button |
| `resendWaitSeconds` | Seconds before Resend unlocks, after the view appears and after each press. 30 by default; anything not a positive number means no wait |
| `pairingCode` | The number the page the link opens asks the person to type (recovery, step-up) or pick (sign-up, email change), from the host; the view never makes one. Drawn only when it is one to six digits, 0-9 (`isPairingCode` in `osn/auth-ui/src/pairing-code.ts`); anything else draws nothing. Absent, the view is as it was without one |
| `productName` | The product the email is about. Sign-up and recovery show, above Resend once the first wait ends, "Can't find it? Look in your junk or spam folder for an email about {productName}."; absent, the line names no product. Every link email's subject carries the instance's name, so the line holds on every tier; it names no sender, since production's has no display name |

What it draws, in musubi's sizes through the contract: an `h3` at
`text-ui-base` medium ("Check your email", or "Your link has expired"); one
sentence at `text-ui-sm` in the secondary ink; the line saying what opening the
link does, which an expired link drops; the number, when there is one, at
`text-ui-xl` (musubi's `text-display`, 24px on a 30px line through
`leading-ui-tight`), medium, in the body ink and tabular figures, with "Pick
this number on the page the link opens." under it in the secondary ink ("Type
this number…" on recovery and step-up, whose pages ask the person to type it), which an
expired link also drops; for sign-up and recovery, once the first wait ends,
the junk-mail line at `text-ui-sm` in the secondary ink, outside the live
region; then Resend and "Start again"
as small ghost buttons, 40px tall below `md` (musubi's phone touch height,
through `max-md:h-10` at the call site) and `Button`'s own 32px from `md` up. An
expired link's Resend becomes the filled pill, "Send a new link". No code box
and no other factor: the dialog around the view draws any way back. The number
is not boxed either, because nothing is typed here; its size alone sets it
apart, and it is the largest text in the view on purpose, larger than the
heading, as the one thing the person carries to another screen
(`musubi/social/DESIGN.md` §Typography gives `text-display` that role). The
countdown is the disabled Resend button's own label, at `Button`'s disabled
opacity like every other disabled `Button`: 3.03:1 on musubi's light surface and
4.56:1 on its dark one, which WCAG 1.4.3 exempts for a disabled control.

*Measured 2026-11-06 — the lab's `osn/auth-ui/CheckEmailView/WaitingBeforeResend` story at 360 and 1280px in Playwright's Chromium, the label's ink composited at its opacity over the painted card on a canvas*

The number measures 14.55:1 on the light surface and 13.87:1 on the dark one,
and its caption 6.58:1 and 6.15:1. Six digits, the most the format allows, are
89px wide.

*Measured 2026-11-06 — the lab's `WithPairingCode` and `PhoneWithPairingCode` stories at 320 and 1280px, light and dark, in Playwright's Chromium, each ink composited over the painted card on a canvas*

A long address breaks where it must (`wrap-anywhere`), so a 320px
column never scrolls sideways.

- **The wait is read from the clock.** Each wait sets a deadline, and every tick
  works out the seconds left from it, so a tab the browser held in the
  background shows the true time on its next tick. Starting a wait stops the one
  before, so one interval runs at a time, and the view stops it when it unmounts.
- **What is read out.** The sentence sits in a `role="status"` region, so a
  press ("Sending a new link…", then "We sent a new link") and an expiry are
  announced. An error is an inline danger `Notice` with `alert`, 8px under the
  region and outside it, so it is read once as it appears; it goes while
  Resend sends, so a second failure is read out again. The countdown sits in
  the disabled Resend button, outside the region, so it is never read out.
- **The wait for a send.** Resend is `Button`'s `busy` while `onResend` runs:
  "Sending…" with the orb, focus kept, a press refused. "Start again"
  is `disabled` meanwhile, so nothing leaves the view mid-call
  (`osn/auth-ui/DESIGN.md` §6).
- **The number.** It sits outside the region, so it is read once in the page's
  order and not again each time the region changes. A visually hidden "Your
  number:" comes before the digits in the same paragraph, so the line reads
  "Your number: 47"; Chromium exposes the two as text runs of one paragraph, in
  that order. The digits alone carry `translate="no"`. The number is in no
  attribute and no `title`. After a resend with a number shown, the announced
  sentence ends "Check the number again.", because a number that changes outside
  the region is not read out; it never says the number is new, since two
  requests can draw the same one. It stays in `error` and while a resend is
  sending: the link already sent still stands. The caption's verb follows the
  flow's pairing mode (`PAIRING_MODE`): recovery's and step-up's pages have the
  person type the number, sign-up's and email change's have them pick it from
  a few, so the caption says "Type" or "Pick" to match.
- **Focus.** The heading (`tabindex="-1"`) takes focus when the view appears,
  because the form that sent the link has just gone, and again when a send
  ends with Resend holding focus and the wait disabling it. Focus never falls
  to `<body>`.
- **Recovery and sign-up promise nothing.** Both answer every address alike, so
  recovery's sentence reads "If ada@example.com has an account, a link is on its
  way" and sign-up's "If ada@example.com isn't already registered, a link is on
  its way". Step-up and email change say "We sent a link to …".
- **A way across for someone who has an account.** Pass `onSignIn` on sign-up's
  wait, and the view draws "Already have an account? Sign in" above Resend; the
  host leaves the request and opens sign-in. Without it the view says "Try
  signing in if you already have an account.", with no action.
- **The wait drains.** While Resend counts down, a fill behind its label
  empties from full to nothing at an even pace towards the button's start,
  ending as the label reads "Resend link": the button's whole box in the
  ghost button's hover fill (`bg-ui-surface-sunk`), its leading edge a 2px
  line in the faintest ink (`border-ui-ink-tertiary`), at the disabled
  button's opacity, under the label and clipped to the button's corners
  (`relative isolate overflow-clip` on the button, `-z-10` on the fill). The
  fill alone measures 1.05:1 against Musubi's sheet, so the edge (1.71:1
  light, 1.90:1 dark) is what reads ([osn/auth-ui/DESIGN.md](../../osn/auth-ui/DESIGN.md)
  §12 has the measures). It is a child of the label, out of the row's flow,
  so the button still holds one child and its height and the label's one
  line do not change. It is the view's one motion beside `Button`'s colour
  fade and its press ([[#Press]]): a `translate` transition from
  `@starting-style`, linear, timed from the wait's own deadline with a
  negative delay, so a fill drawn after a send starts part-empty and still
  empties as Resend unlocks. It reads only `resendWaitSeconds`, the same for
  every address. `aria-hidden`, with no text; under reduced motion and in a
  contrast theme (forced colours) it is not drawn, and the label's seconds
  carry the wait alone. A browser below `@starting-style` (Chrome 117,
  Safari 17.5, Firefox 129) draws it at its end, out of the button.

For a host:

- Mount it inside a dialog that is already open, as `Register` swaps its steps,
  so the focus a dialog moves as it opens cannot take the heading's away.
- Both buttons are `type="button"`, so the view may sit inside a `<form>`.
- For sign-up and recovery, pass the same `status` and `errorMessage` whether
  or not the address has an account. A request for an address with no account
  stays `waiting` and expires on the same timer as any other. An error that
  depends on the caller, such as a rate limit or a failed Turnstile check, may
  set `error`.
- Set `status` back to `waiting` once a new link has been sent. While it stays
  `expired`, Resend ignores the wait.
- Pass `errorMessage` for a failed call as a sentence from `describeAuthError`
  (`@osn/client`), never the error's own `message` (`osn/auth-ui/DESIGN.md`
  §7). An answer that is not a failure takes the host's own line: `Register`
  says when the request has sent every link it may.
- Pass `linkLimit`, the links one request may send in all, to state the
  request's limit from the first moment: "We can send up to 3 links for this
  request." It is the rule osn-api keeps on every request
  (`EMAIL_LINK_MAX_SENDS`), the same whatever the address, so it never says
  whether an account exists. `RecoveryLoginForm` passes
  `LINK_SENDS_PER_REQUEST` (`osn/auth-ui/src/link-lockout.ts`), which
  `tests/link-lockout.contract.test.ts` holds to osn-api's value. The line sits
  above the junk-mail line, outside the live region, and goes once the link
  expires.
- Recovery allows three links a day per account from one client address, and
  three Resends a day per account (`osn/api/src/services/auth/constants.ts`),
  so its host passes a longer `resendWaitSeconds` than the default:
  `RecoveryLoginForm` passes 120. At 30 seconds, a person spends the day's
  sends in under two minutes.
- Pass `pairingCode`: the number the request was given, for the page the link
  opens to ask for. For sign-up and recovery, every request gets one, whether
  or not the address has an account, so a number on screen says nothing about
  the account.
- Resend on a live request sends another link for the same request, and the
  request keeps its number, so `pairingCode` does not change. An `onResend`
  that begins a new request instead, as after an expiry, passes the new
  request's number before it resolves, and before or with `status` going back
  to `waiting`, so the new number is on screen when "Check the number again."
  is read out.
- Show the number only on this tab. Never log it, and never put it in a URL,
  the email, storage or an attribute.
- A value that is not one to six digits draws nothing, so a host that passes the
  wrong thing shows no number. The host's E2E reads the number off this screen
  and picks it on the page the link opens, or types it there on recovery and
  step-up, which catches that.

`osn/auth-ui/tests/CheckEmailView.dom.test.tsx` holds the wait, the one call per
press, Resend busy with "Start again" disabled, the region's words,
the error as an alert of its own that goes while Resend sends, the focus moves
and the timer's end, the address's
`translate="no"`, and the number: drawn or not, outside the region, its hidden
label first, kept from translation, refused unless it is one to six digits
(and then written nowhere, text or attribute), hidden while expired, kept in
`error` and while sending, replaced when the host passes a new one, in no
attribute, the caption's "Type" on recovery and step-up and "Pick" on
sign-up and email change,
and "Check the number again." after a resend. `@osn/auth-ui` has no
browser tier, so
[`CheckEmailView.layout.browser.test.tsx`](../../musubi/social/tests/components/CheckEmailView.layout.browser.test.tsx)
in `@musubi/social` holds the layout in musubi's auth sheet under musubi's
stylesheet: the long address that leaves a 320px phone's 288px column with
nothing to scroll sideways, "Resend in 30s" as one run of text on one line,
both buttons at 40px below `md` and 32px from it, the six-digit number
inside that column at 24px on a 30px line in tabular figures, its label a 1px
box and the paragraph's accessible text "Your number: 123456", and the wait's
fill: inside the label, the button's whole box behind its words, clipped to
its corners, with a 2px leading edge, on a 30-second linear run whose edge
sits 29/30 of the way across a second in, mid-button halfway and 1/30 of the
way a second from the end, at 40px and 32px; within a tenth of the wait of
empty as the label reads "Resend link", and gone with it; after a Resend
whose send takes half a second, the whole 2-second wait again from a quarter
in, empty again as the label unlocks; painted in `--ui-surface-sunk` with an `--ui-ink-tertiary` edge in light and
dark at 320 and 1280px, with a frame for each second of a 4-second wait; and
not drawn under reduced motion or forced colours, the label still on one line
([[browser-tests]]). The lab's `osn/auth-ui/CheckEmailView` stories show each
state, every flow, a 320px phone, and the number at rest, on recovery and
step-up, across a resend and on a phone ([[component-lab]]).

### `@osn/auth-ui`'s `ConfirmLinkPage` — the page an emailed link opens

[ConfirmLinkPage.tsx](../../osn/auth-ui/src/ConfirmLinkPage.tsx) is what a
sign-up, recovery, step-up or email-change link opens: "Confirm this email",
the numbers to pick from, and "I didn't ask for this". The page asks the person
to pick the number shown on the waiting screen, which `CheckEmailView` draws
from its `pairingCode`; with `typeNumber`, which recovery's and step-up's hosts pass, it asks
them to type that number instead. It is presentational. The host route reads the link,
clears its secret from the address bar before anything else on the route can
read the URL, reads the numbers with that secret, and passes `onConfirm`, which
makes the confirm `POST`; the page decides when that call may run and what the
person sees and hears around it. Its look follows `musubi/social/DESIGN.md` and
[osn/auth-ui/DESIGN.md](../../osn/auth-ui/DESIGN.md), as `CheckEmailView`'s does.

| Prop | What it does |
| --- | --- |
| `purpose` | `sign-up`, `recovery`, `step-up` or `email-change` — the type is `CheckEmailView`'s, so a new flow is a type error in both copy tables. Picks what confirming is said to do |
| `email` | The address the link went to, in the body ink. Absent, the page says "this address", which is the usual case: the link carries no address. Where a host may get one is below |
| `candidates` | The numbers to pick from, one of them the waiting screen's: three to five, all different, each one to six digits, 0-9 (`isPairingCode`). Drawn in the order given — osn-api's, sorted ascending — exactly as written. Any other list draws the expired page |
| `onConfirm` | Called with the number tapped, or `null` for "I didn't ask for this"; once per tap or Try again, never otherwise. Resolves `"confirmed"` for a number, `"declined"` for `null`, or `"expired"` for either; a throw, or any other answer, is an error the person can try again |
| `onContinue` | Continue, after a confirm, where the host knows the person can carry on in this tab. Absent, the page sends them back to where they started |
| `initialOutcome` | `"confirmed"` or `"expired"`: opens the page on that answer, with nothing to pick and no call. `candidates` may then be left out |
| `typeNumber` | `true`: one field to type the number in, in place of the numbers to pick. `onConfirm` receives the entry exactly as typed. Never with `candidates`. The props type requires one of `candidates`, `initialOutcome` and `typeNumber` |

The page states each flow's lockout rule as fixed copy, from `LINK_LOCKOUT`
in [link-lockout.ts](../../osn/auth-ui/src/link-lockout.ts), a copy of the
numbers osn-api enforces that `tests/link-lockout.contract.test.ts` holds to
them: sign-up and email change "After 3 wrong numbers in a day, links to this
address stop for up to a day.", recovery and step-up "After 5 wrong numbers in
15 minutes, links like this one for this account stop for up to 15 minutes." It
says the rule, never whether a number was wrong or a lockout holds, so the
waiting screen in the tab that began can go on answering as for an address
nobody was mailed ([[email-links]]). A host that cannot tell the flow passes
`showLockoutRule={false}`, and the page states none: Musubi's `/verify` page
does for a link whose id names no flow.

What it draws, in musubi's sizes through the contract: the shared `Card`
(`padding="lg"`: the surface, the hairline, the 16px corner); an `h1` at
`text-ui-base` medium; the sentences at `text-ui-sm` in the secondary ink; the
numbers in a `<fieldset>` whose `<legend>` is "Pick the number shown on the
screen where you started.", with the lockout rule 6px under it in a Field
hint's look (`text-ui-xs`, secondary ink) as the fieldset's description, then,
8px under the rule, one
column of full-width `outline` Buttons 48px
tall, each number at `text-ui-xl` medium in tabular figures, the size the
waiting screen draws it; under them "I didn't ask for this", a full-width
`ghost` `sm` Button, 44px below `md` and 32px from it. Try again and Continue are
full-width filled pills, 40px on a desktop and 44px on a phone. With
`typeNumber`, in place of the numbers: a shared `Field` whose plain label, "Type
the number shown on the screen where you started.", sits 6px over one shared
`Input` (`size="touch"`: 46px
with 16px type below 640px, so a phone does not zoom, 44px above; `face="code"`:
mono with wide tracking, for a value checked character by character;
`fill="ink"`, because it sits on the card rather than the page's ground), the
lockout rule as the field's hint, then a
full-width Confirm, 40px and 44px like Try again, then the decline.

| State | Heading | Body | Buttons |
| --- | --- | --- | --- |
| ready | Confirm this email | What confirming lets the device that asked do; "Only confirm if you asked for this", and that "I didn't ask for this" is below; the lockout rule under the instruction | the numbers, or the field and Confirm (disabled until it holds one to six digits); I didn't ask for this |
| confirming | Confirm this email | The same; "You picked {n}. Confirming…" or "You typed {n}. Confirming…" after a number; after 10 seconds, "This is taking longer than usual. Keep this page open." | the one that started the call busy — the number tapped, Confirm ("Confirming…"), I didn't ask for this ("Cancelling…") or Try again — and every other one disabled, the field still holding the entry |
| error | Confirm this email | The same, "You picked {n}." or "You typed {n}.", then a danger `Notice` with `alert` — "We couldn't confirm this email just now.", or "We couldn't cancel this just now." — directly above Try again, the action it follows (`osn/auth-ui/DESIGN.md` §7) | the numbers, or the field, disabled; I didn't ask for this, still open; Try again |
| confirmed | Confirmed | "Go back to where you started to …" and "You can close this page", or "Continue to …" with `onContinue` | none, or Continue |
| declined | Cancelled | "Nothing was confirmed. You can close this page." and, for sign-up, recovery and email change, "If you did ask for it, go back to where you started and choose Start again." (step-up: someone else may be signed in, so sign out the other sessions) | none |
| expired | This link no longer works | It has expired or was used; if you confirmed it already, carry on where you started; if not, choose Start again there (step-up: ask for a new link there), since a sign-up, recovery or email-change waiting screen keeps waiting after a refusal, as for an address nobody was mailed. Then "A wrong number ends a link too." and the flow's lockout rule. The same words for every refusal; step-up adds that if you didn't ask for this link, someone else may be signed in, so sign out the other sessions | none |

- **Only a tap confirms.** Mail scanners open links before people do, so
  nothing on mount, on a prop change or on a timer calls `onConfirm`. Tapping a
  number is the confirm, with no second button: it sends that number. The
  control pressed turns `Button`'s `busy` and every other choice disables
  itself the moment one is pressed; neither a busy nor a disabled button takes
  a click, so one tap is one call. A busy number keeps its digits, with the
  orb before them, since "You picked {n}. Confirming…" under the choices names
  the wait; Confirm, the decline and Try again read "Confirming…" or
  "Cancelling…" (`osn/auth-ui/DESIGN.md` §6).
- **The person picks the number the waiting screen shows.** The page does not
  know which number is right, never reorders the list, and draws each as
  written: no `Intl`, no padding, no grouping. The digits carry
  `translate="no"`, so page translation cannot rewrite them. One column at every
  width: a number runs to six digits, and five of them do not fit a row of the
  400px card; a row whose last line held fewer would make the buttons unequal.
- **A refusal looks like every other refusal.** A number that is not the one
  shown ends the request on the server, and the host answers `"expired"`, so the
  page shows the same expired page as a used or out-of-date link, or a list it
  cannot offer. No state says a pick was wrong, and nothing offers the same
  numbers again.
- **Or types it.** With `typeNumber` the page draws no numbers. The field takes
  a numeric keyboard (`inputmode="numeric"`), no autocomplete and no spelling
  help, at most six characters, and `translate="no"`. An insertion that would
  leave anything but digits — a letter, a space, a dash in a paste, a seventh
  digit — is refused at `beforeinput`, so the keystroke or paste does nothing;
  what is already typed is never changed or stripped, so the page sends
  exactly what the person typed. Nothing says the entry is wrong: Confirm, and
  Enter in the field, stay inert until it holds one to six digits. Enter never
  submits a form around the page. A number that is not the one shown is a
  refusal like any other: the expired page.
- **"I didn't ask for this"** sends `null` at once, with no second step, and a
  `"declined"` answer shows "Cancelled". It is the person's own act, so it reads
  differently from a refusal. It stays open in the error state: a person who
  did not ask must still be able to say so when the last call failed, whatever
  that call was. There it sends `null` as a new attempt, while Try again
  repeats the last one.
- **An answer must fit what was sent.** A number can come back `confirmed` or
  `expired`, a decline `declined` or `expired`. Anything else is the error
  state, so a host's mistake never shows "Confirmed" after a decline.
- **Try again sends the same attempt.** A throw means no answer about the link
  came back. Try again sends the number already picked, or the decline, again,
  never a new pick; the numbers stay on screen, disabled, with "You picked
  {n}.". The decline is the one other way out (above). If the first call reached the server and was accepted, the repeat must
  come back as that answer; if it was refused, the request is gone and the
  repeat comes back expired. The pick lives in the page's memory only.
- **It says who gets what.** The link is often opened on another device than
  the one that asked, so each flow says what confirming lets _the device that
  asked_ do: finish signing up; get into the account, signing out every other
  device (recovery's completion revokes every session,
  `osn/api/src/services/auth/recovery-factors.ts`); something sensitive such as
  adding a passkey (step-up); set this address as the account's email. Every
  flow points at "I didn't ask for this". For step-up that is not the end: an
  unasked step-up means someone may be signed in, so it says to sign out the
  other sessions, on the cancelled page and on the expired page too
  (`EXPIRED_WARNING`), since a link that no longer works says nothing about who
  asked for it.
- **The page keeps its own state.** The guarantees above then hold in one
  tested place rather than in four hosts, and the answer to the call is the
  only source of truth. `initialOutcome` is the one way in from outside: a host
  that already knows the answer opens the page on it.
- **What is said aloud.** One `sr-only` `<output>` with `aria-live="polite"`
  and `aria-atomic="true"`, mounted from the start and empty until something
  changes, as `AuthorizePage`'s is ([[authorize-ui]]). It says "Confirming…" or
  "Cancelling…", the slow line and each answer with its heading word
  ("Confirmed. Go back to …"). The error line is a `Notice` with `alert`, so
  the output says nothing for it rather than say it twice. An opening answer or a list the page cannot
  offer is drawn from the start and says nothing. The heading sits outside it.
- **Focus.** The heading (`tabindex="-1"`) takes focus on mount and on every
  answer. While a call runs, the busy control that started it keeps focus;
  focus left anywhere else, on a choice that has just disabled or in the typed
  field after Enter, goes to the heading, so focus never falls to `<body>`.
  When the answer comes the busy control goes or disables, and focus moves to
  the heading, which is why the output carries the heading word.
- **The error text is fixed.** A thrown error's own message ("Failed to fetch",
  or whatever detail a host's error carries) never reaches the page.
- **No deadline.** Confirming is a write. Abandoning it could offer "Try again"
  over an approval that went through, which `AuthorizePage`'s decision call
  avoids for the same reason. After 10 seconds the page only says it is still
  working.
- **Left-aligned**, unlike `AuthorizePage`'s centred terminal cards, which hold
  one sentence each. This card holds two or three sentences and sometimes a
  `Notice` with its mark; centred, both edges go ragged and the mark floats.
- **No motion of its own.** `Button`'s colour fade and its press ([[#Press]])
  are the only motion.

On the light surface the numbers measure 14.55:1, 13.23:1 hovered; the legend
6.58:1; "I didn't ask for this" 14.55:1; the focus ring 6.58:1. On the dark one:
15.22:1, 12.65:1, 6.15:1, 13.87:1 and 6.15:1. A disabled number is 3.03:1 and
4.78:1, which WCAG 1.4.3 exempts. Each number's 1px border is `Button`'s
`outline` border, 1.3:1 and 1.36:1 against the card, as on every outline
Button: the digits, not the border, say it is a target. In a contrast theme a
number reached from the keyboard draws a solid 2px outline 2px off.

*Measured 2026-11-07 — the lab's `Ready` and `Confirming` stories at 1280px, light and dark, in Playwright's Chromium (`vite preview` of the built lab), each colour composited over the painted card on a one-pixel canvas; the contrast theme through `forcedColors: "active"`*

The typed field's edge measures 3.45:1 on the light card and 5.18:1 on the dark
one, and its entry 13.46:1 and 12.47:1; focus from the keyboard draws a solid
2px outline 2px off, 6.58:1 and 6.15:1, and the same in a contrast theme.
Pressing "a" leaves "4821" as it was, and typing "12-3 4567" key by key leaves
"123456". The label was measured at 6.58:1 and 6.15:1 in the secondary ink; it
now takes the heading's full ink, as a plain label does, and was not measured
again.

*Measured 2026-11-07 — the lab's `TypedNumber` story at 1280px and `TypedNumberPhone` at 320px, light and dark, in Playwright's Chromium (`vite preview` of the built lab), each colour composited over the painted card on a one-pixel canvas; the keystrokes through Playwright's keyboard*

For a host:

- For recovery and step-up, pass `typeNumber` and no `candidates`: the page
  asks the person to type the number shown on the waiting screen. Never read
  the numbers for those flows, and never show one. Send the entry as given; a number that is not
  the one shown is refused like any other and resolves `"expired"`.
- Read the numbers with the link's secret before the page renders, from a call
  that presents it; never keep, log or store them, and never put them in a URL
  or an attribute. Pass the list exactly as osn-api sends it, sorted
  ascending; the page keeps that order. The waiting screen's number is drawn
  uniformly from the list, so its place in it says nothing about which is
  right, and no host reorders it.
- Pass `pick` to the confirm call as given, and `null` as the decline. Resolve
  `"confirmed"` only for an accepted number and `"declined"` only for an
  accepted `null`; map nothing else to either.
- Resolve `"expired"` for every answer that refuses the link — unknown, wrong
  secret, a number that is not the one shown, a refused decline, used or
  expired; over HTTP, every 4xx but 429. Throw only when no answer about the
  link came back: a network failure, a rate limit, a server error. Try again
  has no cap and sends the same attempt, so a refused secret or number thrown
  instead would offer a retry the server has already ended.
- A repeat of an accepted attempt must come back as that answer, so the server
  must answer a correct secret and number sent again to a request it approved
  as confirmed, and a decline sent again to a request it ended as declined.
- Pass `initialOutcome` instead of `candidates` when the answer is already
  known: `"confirmed"` for a link opened again after it was confirmed,
  `"expired"` when the read of the numbers was refused.
- The link's secret is a one-use credential. Read it from the fragment and
  clear it with `history.replaceState` before the page renders, so nothing else
  on the route reads it from the URL. Hold it in memory, and in this tab's
  `sessionStorage` if a reload should keep the page working, as Musubi does
  ([email-link.ts](../../musubi/social/src/lib/email-link.ts), 15 minutes at
  most); never in `localStorage` or a cookie. Drop it once the link has a final
  answer and when the page goes, and keep it through a confirm that got no
  answer, which Try again sends once more. Send it in the JSON body of the
  confirm `POST`, never in its path or query, as the cross-device routes do
  ([cross-device.ts](../../osn/api/src/routes/auth/cross-device.ts)). Keep it
  out of anything the host throws or logs.
- Pass `email` only from the answer to a call that presented the secret, or
  pass none. Never take it from the link's URL, which mail scanners, history
  and request logs keep, nor from a read keyed by the request id alone: the id
  sits in the path and is not secret.
- The page is the card alone. Draw the page around it — `<main>`, the column,
  centring, the safe areas — as `AuthorizePage` draws its own, with no app
  shell around it.
- Its buttons are `type="button"`, so the page may sit inside a `<form>`.

`osn/auth-ui/tests/ConfirmLinkPage.dom.test.tsx` holds the no-tap guarantee, one
call per tap with exactly the number tapped, the numbers in order as written
and kept from translation, every number's button the same apart from its
digits, no number or pick in an attribute, the title or the URL, each list the
page refuses, a refusal identical to every other, no word that a pick was
wrong, the decline and its answer, the decline still open after an error and
sending `null` as a new attempt, an answer that does not fit what was sent,
Try again with the same attempt every time, the opening answer (and, through
`typecheck`, a page given neither numbers nor an opening answer, or both
numbers and `typeNumber`), the typed field — Confirm inert until one to six
digits, each insertion it refuses, Enter once and Enter then Confirm once, the
entry sent as typed and again on Try again, the decline with nothing typed,
after an error, and blocked while a confirm runs with the slow line still
shown, the field's attributes, never `aria-invalid` or `aria-errormessage`, the
entry in no attribute, an opening answer with no field — each flow's words,
step-up's warning on the expired page, the untranslated address, the focus
moves, what the output says, the slow timer's end, no touch of the address bar
or the history, and a silent console in both modes. `@osn/auth-ui` has no browser
tier, so
[`ConfirmLinkPage.layout.browser.test.tsx`](../../musubi/social/tests/components/ConfirmLinkPage.layout.browser.test.tsx)
in `@musubi/social` holds the layout on a bare route under musubi's stylesheet,
inside `AuthorizePage`'s `<main>`: at a 320px viewport five six-digit numbers
and a long address fit a 272px card with nothing to scroll sideways; the
numbers stand one under another at 320 and 1280px, each at least 44px tall
with its digits 24px in tabular figures; "I didn't ask for this" sits under them
at 44px below `md` and 32px from it; Try again and Continue are 44px below `md`
and 40px from it; typed, the field, Confirm and the decline fit the 272px card,
each at least 44px tall, the field at 16px with an edge of at least 3:1, and
Confirm 40px at 1280px; the number picked and the notice sit between the numbers and
Try again ([[browser-tests]]). The lab's `osn/auth-ui/ConfirmLinkPage` stories
show each state, every flow, the decline, step-up's expired page, an opening
answer, the typed field and two 320px phones ([[component-lab]]).

## Adding a new component

A primitive, in `@shared/ui`:

1. Create the file at `shared/ui/src/ui/<name>.tsx`.
2. Follow the existing pattern: `const others = omit(props, "class")`, write `base:` prefixed defaults literally in the class string, use `clsx()` to compose them with `props.class`, spread `...others`. Type the rest props as `SafeProps<"div">` (from `./props`) rather than Solid's own attributes.
3. Colour it with contract tokens — `bg-ui-surface`, `text-ui-ink`, `border-ui-hairline` — never an app's own name. See [[design-tokens]].
4. For interactive components, wrap UI SDK's primitive from `@ui-sdk/solid/<name>`, as `Dialog`, `DropdownMenu`, `Popover` and `Tooltip` do ([[ui-sdk-pilot]]). Weigh the bundle cost first if the component has to render on a cire surface — and if only _some_ callers need the heavy dependency, **give them a separate file to import**, not a prop. A `<Show>`, a `createMemo` or a `shell` prop does not help: a bundler follows the static import, so every caller pays for the branch none of them took. The house menu's chunk in `cire/vendor`, UI SDK's menu inside it, is about 54 KB gzip, several times `@cire/invites`' headroom in [[bundle-size-guards]] (measured 2026-12-16: `bun run --cwd cire/vendor build`, then `gzip -nc` on `dist/_astro/dropdown-menu.*.js`). `cire/ui/src/dietary-presets.tsx` (fields, no popup library) and `dietary-presets-popover.tsx` (the same fields behind a `Popover`) are the worked pair.
5. For a text control, reach for `controlClass` in `./control` instead of writing a box.
6. For variant components, use CVA with a literal `base:` prefixed string for each variant, and export both the component and the `variants` function.
7. For internal child elements that don't accept consumer `class` overrides, write the `base:` prefixed string directly (no `clsx` needed).
8. Add a subpath export in `shared/ui/package.json`:
   ```json
   "./ui/<name>": "./src/ui/<name>.tsx"
   ```
9. Add a test under `shared/ui/tests/` — `tests/ui/<name>.test.tsx` for DOM shape and wiring, `tests/<area>.browser.test.tsx` for anything that needs real CSS or layout — for each guarantee no caller's test already holds. Where a caller's test does hold one, name that test in the component's section, as §`Tooltip` does.
10. Add it to the lab's catalogue story for its group, under `tools/lab/src/stories/shared-ui/` ([[component-lab]]).
11. No barrel file — consumers import individual components by path.

An auth view goes to `osn/auth-ui/src/<Name>.tsx` instead, with both a subpath
export and a line in `osn/auth-ui/src/index.ts`, and a test in
`osn/auth-ui/tests/`. cire chrome goes to `cire/ui/src/<name>.tsx`. If it is not
obvious which of the three, [[osn-and-musubi]] decides it. Either gets lab
stories under `tools/lab/src/stories/osn-auth-ui/` or `cire-ui/`, never beside
the component ([[component-lab#Stories for auth and cire components]]).

A new component in any of the three that one feature uses ships inside that
feature's pull request; a change to one another app already uses, or a new one
several features will use, ships in a pull request of its own under them:
[[stacked-prs#Frontend: when a component gets its own pull request]].

## Testing considerations

`@shared/ui` runs two projects out of one `vitest.config.ts`, split by filename:
`tests/**/*.test.tsx` is the `unit` project on happy-dom, and
`tests/**/*.browser.test.tsx` is the `browser` project on real Chromium. Every
file lands in exactly one. `bun run --cwd shared/ui test:run` runs the first,
`test:browser` the second. `@cire/ui` splits the same way, and its browser
project loads `cire/ui/tests/test-support/tailwind.css`, which maps cire's own
two ramps (the literals the lab's `cire-mapping.ts` resolves) rather than a
synthetic palette, so a contrast assertion there is a claim about cire's
colours. `@osn/auth-ui` has a unit tier only; `@musubi/social`'s browser tier,
where the views render, holds `CheckEmailView`'s layout (its section above
names the file).

The split exists because the unit project parses no stylesheet and computes no
layout: it can assert a class list and a DOM shape, but not that a class emitted
CSS, won the cascade, or painted anything. The browser project loads
`shared/ui/tests/test-support/tailwind.css`, which stands in for an app by
mapping the whole `--ui-*` contract to a deliberately garish synthetic palette —
the neutral fallbacks collapse several roles onto one value, which is exactly
what a "tone is not carried by hue alone" assertion needs to tell apart. See
[[browser-tests]].

- Components render standard HTML — tests use `@tools/solid-testing` with role/label queries ([[testing-patterns#Solid component tests]])
- **Portals**: `DialogContent` (to `<body>`) and `PopoverContent`, `DropdownMenuContent` and `Tooltip`'s panel (to `<body>`, or an open modal `<dialog>`), all UI SDK's, render outside the render container. Use `screen.queryByText()` (searches full document) instead of `container.querySelector()` (searches render container only); find a popover's panel by `[data-slot="popover-content"]`. A test that deletes `HTMLElement.prototype.showPopover` to stand for a browser without the Popover API also adds `[popover]:not(:popover-open) { display: block }`: UI SDK still sets `popover="manual"`, and Chromium's own stylesheet hides a closed `[popover]`
- **`Tooltip`'s panel is `aria-hidden`**, so `getByRole("tooltip")` skips it: find it with `document.querySelector('[role="tooltip"]')`, and the label with `getByRole("button", { name, description })`. While it is open its words are in the document twice, the hidden copy and the panel, so `getByText(<its text>)` throws
- **`base:` prefixed class selectors**: Component default classes are prefixed with `base:` in the DOM (e.g. `base:relative` instead of `relative`). CSS selectors must escape the colon: `span.base\\:relative`. Consumer-provided classes (via `class` prop) are NOT prefixed and can be selected normally
- **Avatar DOM structure**: The `Avatar` wrapper has `base:relative` class. The fallback text is inside a nested `<span>`. Tests that find avatars should use `span.base\\:relative`
- **Close-friend ring**: Applied to the outer `Avatar` wrapper via `clsx()` (not prefixed — it's a consumer class), not to the inner `<img>` or fallback `<span>`

## Source files

| File                                        | What it is                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| `shared/ui/src/ui/`                         | Every primitive's source                                                     |
| `shared/ui/src/lib/utils.ts`                | `clsx`                                                                       |
| `shared/ui/src/ui/control.ts`               | The shared text-control box                                                  |
| `shared/ui/src/ui/props.ts`                 | `SafeProps`                                                                  |
| `shared/ui/package.json`                    | The subpath exports                                                          |
| `shared/ui/src/ui/orb-api.ts`               | The types the `./ui/orb` export gives a consumer                             |
| `shared/ui/vendor/thinking-orbs/README.md`  | The orb engine's pin, re-vendor recipe and upstream check                    |
| `shared/ui/vitest.config.ts`                | The unit / browser project split                                             |
| `shared/ui/tests/test-support/tailwind.css` | The stylesheet the browser tier renders against                              |
| `osn/auth-ui/src/index.ts`                  | The auth-view barrel                                                         |
| `osn/auth-ui/package.json`                  | Per-view subpath exports                                                     |
| `cire/ui/README.md`                         | Why those components are cire's and not shared                               |
| `shared/design-tokens/src/tokens.css`       | The `--ui-*` contract, the `base:` variant and the `@source` lines           |
| `pulse/web/src/app.css`                     | An app's mapping block — shadcn ramp                                         |
| `cire/host/src/styles/global.css`           | An app's mapping block — cire's two OKLCH ramps, plus `@cire/ui`'s `@source` |
