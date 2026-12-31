---
title: Component Lab
description: The in-repo Storybook replacement for prototyping components, three.js scenes and canvas work
tags: [convention, frontend, tooling]
related:
  - "[[component-library]]"
  - "[[design-tokens]]"
  - "[[frontend-patterns]]"
  - "[[commands]]"
  - "[[devloop-urls]]"
last-reviewed: 2027-01-01
---

# Component Lab

`@tools/lab` — a bench for building a component before it has anywhere to live.
Storybook's shape (sidebar of stories, live preview, args panel) in roughly 600
lines, on the stack the repo already runs.

```bash
bun run dev:lab          # https://lab.localhost
```

The lab is in the portless map like any other dev server, so it answers on a
name and a branch worktree gets its own copy of it — see [[devloop-urls]]. Its
`DEV_ENV` entry is empty: it renders components, not screens, so it has no
sibling to address.

Nothing here ships. Full usage is in `tools/lab/README.md`; this page records
the decisions behind it.

## The catalogue

`shared/ui` → **Everything** is every component `@shared/ui` exports on one page, each
with its import path — the "what do we already have" view. Seven sibling groups
carry the variants and states, and all eight story files live together in
`tools/lab/src/stories/shared-ui/`:

| Sidebar title | File | Covers |
| --- | --- | --- |
| `shared/ui` | `overview.story.tsx` | Everything, one state each |
| `shared/ui/Button` | `button.story.tsx` | `Variants`; `Inline` (a link inside a sentence at two type sizes, beside a standalone link, and a narrow paragraph whose `<a>` wraps, to Tab onto); `Busy` (every labelled variant and size busy, and a button that starts a two-second wait when pressed: from the keyboard it stays at full strength, ring and all, while it waits); `Press` (hold the mouse or Space on a button: every variant, `sm`, `lg`, `icon` and a link wearing `buttonVariants` scale to 0.97, while disabled, busy, `aria-disabled` and a link inside a sentence do not); `Playground` (label, variant, size, disabled, busy — busy only at a size that takes it) |
| `shared/ui/display` | `display.story.tsx` | Badge (`Badges`, every variant in both treatments, with a playground; `BadgeWeights`, every badge with `--ui-weight-title: initial` on its column, the contract default whatever the lab's stylesheet maps, and under `--ui-weight-title: 500`, each column captioned with the weight the browser computed), Avatar, Card (`CardTitleWeights`: a card with `--ui-weight-title: initial` on its wrapper, the contract default whatever the lab's stylesheet maps, beside one at 500, each captioned with the weight the browser computed; `CardPaddings`: a bare card at `sm`, `md`, `lg` and `section`, each captioned with the padding the browser painted, `section`'s read again as the window crosses 768px), CopyGlyph (`CopyGlyphs`: the glyph alone in each tone, `current` and `tertiary`, then leading an outline `Button`'s words, enabled and disabled; the light · dark toggle shows both inks) |
| `shared/ui/forms` | `forms.story.tsx` | Input, Label, Textarea, Select (every size, the ink fill on three guest palettes, the chevron), Field (`Fields` in the default label; `PlainLabels`, the sign-up form in the plain label beside the default; `FieldPlayground`, every combination of treatment, hint, errors and hidden label), Fieldset, Checkbox and RadioGroup (each state, drawn under the lab's mapping and native under cire's), UsernameInput (`Username`: an empty field and a filled one on the ground and ink fills, each at the default field corner and as a pill, with the availability status to set), ProfileHandleInput (`ProfileHandle`: empty beside a placeholder, filled, invalid, disabled and as a combobox, on the ground and ink fills, each at the default field corner and as a pill), OtpInput (`Otp` with a column, label and autofocus to set; `OtpStates`, each state named by its label, the error described by an inline alert; `OtpNarrow`, 212, 260, 300 and 400px columns) |
| `shared/ui/feedback` | `feedback.story.tsx` | Notice, NoticeAction (`NoticeActions`: the action ending a line in each tone, under a field, in a `warn` box and on a 240px line that wraps, with a press count to try the keyboard), Chip, EmptyState, Stat, Skeleton (`Skeletons`, each `standsFor` value at its sizes; `SkeletonGrounds`, each one on the page and inside a `Card`, to judge in both themes; `SkeletonInPlace`, Musubi's placeholders inside `aria-busy` regions; `SkeletonPlayground`) |
| `shared/ui/data` | `data.story.tsx` | Table, Meter |
| `shared/ui/Orb` | `orb.story.tsx` | `States` (the nine states at 64 and 20px on the page's ground, ink in the text colour, so it follows the light · dark toggle), `InButtons` (the 20px orb inside a `Button` of each variant at full strength, to judge its ink, and the nine states in the default one; a busy `Button` draws it dimmed, in `shared/ui/Button` → `Busy`), `Playground` (state, size) |
| `shared/ui/overlays` | `overlays.story.tsx` | Dialog (`DialogStory` lends `initial` for the title's size and weight and both scale tokens, so it draws the contract default whatever the lab's stylesheet maps; `DialogTitleWeight` sets `--ui-weight-title` from a control, `unmapped` lending `initial`; `DialogFadeOnly` sets both scale tokens to 1, as card or, at `md` and up, sheet; `DialogSheetSlide` opens the sheet, which slides up and down below `md`, or fades in place under reduced motion; `DialogSheetDrag` opens a sheet to drag down by its title row below `md` — short, tall and scrolling, or with a field — with `dismissible` to untick for a sheet that gives and comes back; `DialogScrollEdge` opens a dialog taller than its 85% cap, as sheet or centred card, whose title row stays put with a 16px fade under it once the fields scroll under it; each lends its tokens to `<body>`, where the panel portals), Modal, DropdownMenu (the default look; `MenuItems` and `MenuItemsCireDark`/`MenuItemsCireLight` open on load with every row kind — radio, check, switch, link, disabled — in the default and the accent variant under cire's mapping; `MenuRowCorner` opens a default menu above a drawn `Checkbox`, its `corner` control lending the menu-row role 8px, Musubi's mapping, or `initial`, the app's small corner, with both corners read back from the page), Popover, InfoPopover, Tooltip, Tabs |

A second group, `design-system/*`, is the token contract ([[design-tokens]]) as
something to look at. Five files in `tools/lab/src/stories/design-system/`, plus
three helpers beside them that the registry ignores because they are not
`*.story.tsx` (`utilities.ts`, `measure.ts`, `chrome.tsx`):

| Sidebar title | File | Covers |
| --- | --- | --- |
| `design-system/colour` | `colour.story.tsx` | Every colour role in use, with the rule from `tokens.css` beside it; the same tokens by contrast obligation |
| `design-system/contrast` | `contrast.story.tsx` | Every pair `contrastPairs()` hands the conformance harness, measured from the painted cell |
| `design-system/type` | `type.story.tsx` | The type, tracking, leading and measure scales, stacked; contract value beside painted value |
| `design-system/shape-motion` | `shape.story.tsx` | Radius and its four roles (`control`, `field`, `sheet`, `menu-row`), elevation, the focus ring, durations × easings |
| `design-system/theming` | `theming.story.tsx` | The same `@shared/ui` components under three mappings — musubi's, cire's, none |

Three decisions carry the group. **The lists are derived, not typed**: every
iteration runs over the contract's exports, and the literal utility a token needs
(Tailwind emits nothing for a class assembled at runtime) sits in a table that is
`satisfies`-checked against the same export, so a token added to the contract
without a spelling is a type error. **The captions are measured, not quoted**:
each swatch reads its own `getComputedStyle`, re-run on a `MutationObserver` of
`<html class>` rather than on the lab's `theme()` signal, because `setTheme`
writes the signal before it toggles the class. Headless, every caption reads
`unmeasured` and the story still mounts, which is what the smoke test checks.
**The theming story is the contract's central claim made visible**: cire's ramp
is a `div` with inline `--ui-*` custom properties, and a third column sets every
token to `initial` to show the package's fallbacks. It only works because the
contract is `@theme inline` — see [[design-tokens]] §`@theme inline`.

The sidebar title comes from each file's `meta.title`, not from its path, so
moving a story does not move its row. The other two component layers —
`@osn/auth-ui` and `@cire/ui`, see [[component-library]] — get stories as each
component is added or changed, under [[#Stories for auth and cire components]].
So far, in `tools/lab/src/stories/osn-auth-ui/`:

| Sidebar title | File | Covers |
| --- | --- | --- |
| `osn/auth-ui/AuthHeader` | `auth-header.story.tsx` | The title row of the sign-in and create-account views, and of every dialog the package draws, in both hosts, with no view mounted. Dialog stories open the real sheet (`DialogContent presentation="sheet"`, 384px from `md`) over a button that opens it again, the title alone and centred, and the sheet's body reads the dialog's accessible name from the page: `InDialog` ("Sign in to Musubi"), `InDialogRegister`, `LongTitle` (a long product name wrapping, each line centred). Page stories draw the header in `/authorize`'s column under a stand-in for the app's name: `OnPage` (no Cancel), `OnPageWithCancel` (`cancelLabel` "Sign in instead", `ghost`), `CancelDisabled` (the view's call under way). `BothHosts`: the dialog host's title in the sheet's header and the page host's in its body, so a drift between `DialogTitle`'s classes and the page `h2`'s shows on one screen; `Phone` (`InDialog`, `LongTitle`, `OnPage` and `OnPageWithCancel`, each the lab bare in a 320 × 640 frame, loaded on a press); `Playground` (host, title; on a page, Cancel, its words, disabled; a dialog header renders only inside its sheet, a page header only outside one). Light and dark through the lab's toggle |
| `osn/auth-ui/CheckEmailView` | `check-email-view.story.tsx` | One story per state in a `Card` the width of musubi's auth dialog, which paints the dialog's own `ui-surface`, with a stub Resend that settles after 600 ms: `WaitingBeforeResend` (the 30-second countdown), `WaitingResendReady` (the junk-mail line naming "Musubi"; press Resend for "Sending a new link…", then "We sent a new link"), `Expired`, `ErrorShown`; `EveryFlow` (sign-up, recovery's hedged sentence, step-up with no address and no "Use a different email", email change); `Phone` (two 320px frames with a long address); `WithPairingCode` (the number "47" under the line about the link, with "Pick this number…"); `TypedPairingCode` (recovery's and step-up's caption, "Type this number…"); `WithPairingCodeResendReady` (a host whose Resend begins a new request each time, settling with the next number from a fixed run, so the old number shows while sending and the new one after, with "Check the number again."); `PhoneWithPairingCode` (the six-digit number beside a long address, and recovery's error state keeping its number, in 320px frames); `Playground` (flow, status, address, wait, error, the change button, the number). Light and dark through the lab's own toggle, since musubi's mapping is the lab's |
| `osn/auth-ui/ConfirmLinkPage` | `confirm-link-page.story.tsx` | One story per state in the host route's column, padded as `AuthorizePage`'s `<main>` is (`max-w-md px-6`, a 400px card), with fixed example numbers. The page keeps its own state, so each story past `Ready` taps the first number, or presses "I didn't ask for this", once after mount through an unexported wrapper; the confirm calls are stubs. `Ready` (three numbers; tap one for "You picked … Confirming…", then "Confirmed" after 600 ms), `ReadyFiveNumbers` (five of six digits), `Confirming` (never answers; every choice disabled, the slow line after 10 seconds), `Confirmed`, `ConfirmedWithContinue`, `Expired`, `ExpiredStepUp` (step-up's expired page with its warning to sign out the other sessions), `ErrorRetry` (the first call throws; Try again sends the same number and confirms, and "I didn't ask for this", still open, cancels instead), `Declined` (sign-up and step-up), `OpensConfirmed` (`initialOutcome` confirmed and expired, no numbers); `TypedNumber`, `TypedNumberConfirming`, `TypedNumberErrorRetry`, `TypedNumberExpired` and `TypedNumberPhone` (the `typeNumber` field recovery and step-up use, ready, while a call runs, after a throw with Try again, refused, and on a 320px phone; the states past ready type a number and press Confirm after mount); `EveryPurpose` (each flow before and after the tap); `Phone` (full screen: three cards in a 320px column padded as the host pads, five six-digit numbers beside a long address); `Playground` (flow, address, the list of numbers, typing instead of picking, what the call answers, continue here — only the last four start a fresh page). Light and dark through the lab's toggle |
| `osn/auth-ui/PasskeysView` | `passkeys-view.story.tsx` | The passkey panel in a stand-in for Settings' card (`settings-bench.tsx`, which also holds the stubs the Settings stories share): `List` (a named passkey and an unnamed synced one; Remove opens the step-up sheet titled with the name, which holds; Rename opens the field focused on the name), `OnePasskey` (its Remove disabled, described by the line under the list), `Empty` (the none notice, with the header's Add), `Loading`, `LoadFailed`, `Phone` (the card's column on a 320px screen). Light and dark through the lab's toggle |
| `osn/auth-ui/RecoveryCodesView` | `recovery-codes-view.story.tsx` | In the Settings card, with the view's own heading: `CodesHeld` (Generate new codes, `secondary` at its own width, asks first, in a sheet), `RunningLow` (3 of 10: the warn notice under the count), `UsedUp` (0 of 10), `NoCodes` (the warn notice, Generate filled), `Checking`, `StatusUnread` (the failed-load line with Try again), `Phone`. New codes follow a step-up, so `musubi/social`'s `SettingsPage.recovery-codes.browser.test.tsx` draws them |
| `osn/auth-ui/Register` | `register.story.tsx` | `Default`: the details step in the real sheet, named by its title; `OnAuthorize`: the page host in `/authorize`'s column, Cancel reading "Sign in instead". The registration client's every call but the handle check never answers |
| `osn/auth-ui/SecurityEventsBanner` | `security-events-banner.story.tsx` | `Events` (a declined recovery link and the footer's link to the host's security settings; Acknowledge opens the step-up sheet, which holds), `SeveralKinds` (a passkey added, the authenticator removed, the email changed: a headline each), `NoLink` (no `securityHref`, so the footer names no place) and `Phone` (the three kinds at 288px) |
| `osn/auth-ui/SessionsView` | `sessions-view.story.tsx` | In the Settings card: `List` (this device, tagged "This device" with no Sign out, and one other; "Sign out everywhere else" opens the confirm sheet, whose call holds), `Phone` (the card's column on a 320px screen, each row's tag or Sign out under its words) and `Loading` |
| `osn/auth-ui/SignIn` | `sign-in.story.tsx` | `SignIn` with the props musubi passes it, bar `turnstileSiteKey` and `onSuccess`. The session is `<AuthContext value>` with a fixed signed-out value, and the login, recovery and registration clients and `runPasskeyRegistration` are stubs whose every call never answers. `Default`: the real sheet (a bottom sheet below `md`; narrow the window to see it), named "Sign in to Musubi" by the view's centred title — the `Email or @handle` field with "Lost your passkey?" under it, then the footer's Cancel and Continue. Continue holds at "Verifying…"; "Lost your passkey?" renames the sheet "Recover your account" and opens the recovery chooser. `OnAuthorize`: the page host in `/authorize`'s column, unframed, with no Cancel. `Phone`: the page host in a 320px screen's 272px column. Headless, with no WebAuthn, each renders the view that says the browser lacks it. Light and dark through the lab's toggle |
| `osn/auth-ui/StepUpDialog` | `step-up-dialog.story.tsx` | The real sheet, which portals to `<body>` and covers the lab; each story opens it over a button that opens it again. The clients are stubs: a call a story waits on never answers, one it shows the answer to answers with a placeholder, and a story past the first step presses the sheet's buttons once after it opens. Every story gives the sheet its line, as every host must: the reason its purpose's caller passes ("To add a passkey, confirm it's you.", "To generate recovery codes, confirm it's you."), or a warning. `Factors` (all three, "Use passkey" the footer's action beside Cancel; it closes with a token), `WithReason` (the one line under the title), `DestructiveWarning` (a destructive action: "Remove Device passkey?" and its warning, the passkey only), `LongPasskeyName` (the same title naming a passkey of 64 characters with no space, which breaks inside the word), `PasskeyWaiting`, `PasskeyFailed`, `NoCeremony`, `PasskeyOnlyWaiting`, `PasskeyOnlyRetry`, `PasskeyOnlyWithAuthenticator`, `EmailSending`, `EmailSendFailed`, `EmailWaiting` (the number, "Resend in 120s", "Use another method"), `EmailExpired`, `EmailResent` (the expired link replaced: a new number and "a new link"), `EmailResendFailed` (the new link not sent), `EmailLimit` (the live wait's Resend refused at the server's limit, which shows only after the 120 seconds Resend waits), `Code`, `CodeChecking`, `CodeRefused`, `CodeRateLimited`; `Phone` (`Factors`, `EmailWaiting`, `Code` and `LongPasskeyName`, each the lab itself bare in a 320 × 640 frame, loaded on a press, since the sheet face needs a screen under 768px); `Playground` (purpose, `passkeyOnly`, an authenticator, what the passkey prompt does, title, reason, warning; with both lines blank it says the line the purpose's caller gives). A driven story that cannot find a button it presses says so in a line under the opener, so a renamed label never leaves a story showing an earlier state under its title. Light and dark through the lab's toggle |
| `osn/auth-ui/TotpView` | `totp-view.story.tsx` | In the Settings card: `NoneSetUp`, `SetUp` (one app as a nested row; Remove opens the sheet titled "Remove iPhone?"), `Loading`, `LoadFailed`, `Phone` |
| `osn/auth-ui/TurnstileWidget` | `turnstile-widget.story.tsx` | The challenge that cannot load, in a `Card` the width of musubi's auth dialog, against a stand-in `window.turnstile` whose challenge reports an error (the lab loads nothing from Cloudflare) and is put back when the story goes: `FailedToLoad` (the line SignIn, Register, and RecoveryLoginForm show: the causes and Try again, which passes on the next attempt), `FailedWithAlternative` (the optional `alternative` prop for a flow with an unchallenged fallback; fails twice, so the line comes back and is read out again). Each shows the token a host would hold. Light and dark through the lab's toggle |

And in `tools/lab/src/stories/cire-ui/`:

| Sidebar title | File | Covers |
| --- | --- | --- |
| `cire/Brand` | `brand.story.tsx` | Cire's brand in one place. `Marks`: the monogram and the lettering, together and apart, on the landing and guest sites' green and on both portal ramps. `TabIcon`: the shipped `favicon.svg` at 16, 32, 48 and 180px. `Colours`: each site's ground, surface, gold and ink, captioned with the painted hex, and the mark's contrast. The landing and guest sites' values are in `cire-brand.ts`, which `tests/cire-brand.node.test.ts` holds to both stylesheets. The lab draws Musubi's typefaces, so the page sets nothing in Cire's |
| `cire/ui/Button` | `button.story.tsx` | Every variant at every size; `disabled`, `aria-disabled` and the chosen `choice`; each shape claim measured from the painted button (the 28px icon circle, the 14px field corner, `round`'s pill at swatch size, a caller's corner winning); `round` at its three sizes and disabled at each, captioned with its painted box and fill; the answer pair unchosen, chosen and chosen while locked (`aria-disabled`), where pointing at an unchosen answer shows the halfway hover; the press, one story per state, on the desk or touch step, each button captioned with its computed `scale` as you press it: `Press — at rest` (every variant, live: hold the mouse, Space or Enter), `Press — held` (every variant and a chosen `choice` and `glass` beside itself held at 0.97), `Press — disabled`, `Press — aria-disabled` and `Press — busy` (none scales), `Press — reduced motion` (none scales; says which preference the browser reports); live playground |
| `cire/ui/Card` | `card.story.tsx` | The plain, accent, eyebrow and interactive cards; each padding step, each fill and each tone, captioned with the padding, fill or border colour the browser painted |
| `cire/ui/Disclosure` | `disclosure.story.tsx` | Each tone closed beside open, a card disclosure holding rows, and a closed `nested` disclosure inside an open one, each captioned with the turn the browser painted on its marker |
| `cire/ui/Eyebrow` | `eyebrow.story.tsx` | Both tones in a card and over a heading, captioned with the painted letter-spacing and colour; the label as each element `as` renders |
| `cire/ui/MessageThread` | `message-thread.story.tsx` | One story per state, with the portals' motion tokens on the panel: `Thread` (the couple's side on the page: segments across a week, runs on each side, the reply box), `InCard` (the vendor's side in a card), `NamedPeople` (runs that open with their writer's name), `Ended` (a conversation that has ended, its notice in place of the messages and the reply box), `LongMessages` (typed line breaks and a long link), `TimeShown` (the newest message tapped), `InfoMenu` (a message right-clicked, with cire's mapping lent to `<body>` because the menu portals there), `Undelivered`, `Empty`, `OnItsWay` (the hollow thread, unseen for 300ms; the `card` ground draws the vendor's sides), `Failed`, `Reply` (type to bring the send button in; a failed send's error) |
| `cire/ui/Combobox` | `combobox.story.tsx` | `Empty`, `Chosen`, `Invalid` and `Disabled`, live, in cire's light and dark mapping |
| `cire/ui/FileInput` | `file-input.story.tsx` | One story per state: `Empty`, `FileChosen`, `Focused` (rendered focused, one theme at a time) and `Disabled`, in cire's light and dark mapping |
| `cire/ui/SegmentedTabs` | `segmented-tabs.story.tsx` | Each meaning in cire's dark and light mapping, with the host portal's glide, lip, lift and glass edge set on the panel: `TwoItems` (`current`, the vendor's views), `FiveItems` (`tabs`, a hidden section's eye), `Icons` (with icons, and icon-only), `Radio` (one choice refused), `Counts` (counts and a "New" mark, scrolling sideways in a narrow box), `Marks` (an RSVP reply filter as radios with counts, then as a phone draws it: the replies as their dots, "All" keeping its word); each strip works, so the glass can be watched gliding |
| `cire/ui/PersonAvatar` | `person-avatar.story.tsx` | `Photo` (a drawn fixture in `tools/lab/public/fixtures/`, shown when the lab is served over https), `FailedBlank`, `FailedInitial` (captioned with each letter's painted size and weight), `Ring` (three faces and a count), `Trigger` (live: point at it and Tab to it), each in cire's dark and light mapping |
| `cire/ui/Prose link` | `prose-link.story.tsx` | `proseLinkClass` in each tone inside a sentence, captioned with the painted colour and underline; each tone wrapping in a 10rem paragraph; the accent tone inside a warn and an accent `Notice`; the focus ring by Tab |
| `cire/ui/SessionOutage` | `session-outage.story.tsx` | One story per reason: `Network` and `Server` (danger) and `RateLimit` (warn). "Try again" shows "Checking…" for 1.2 s and nothing moves; the stub then fails again |
| `cire/ui/HelpForm` | `help-form.story.tsx` | One story per state, each on cire's dark and light mapping, the later ones typed in and sent by the story: `SignedIn` (optional address), `SignedOut` (required), `AboutNothing` (no box saying what it is about), `NearTheLimit` (the count), `PastTheLimit`, `Sending`, `Failed`, `TooMany`, `SignedOutMidway`, `BadAddress`, `Sent` and `SentSignedOut` |
| `cire/ui/TicketList` | `ticket-list.story.tsx` | `Requests` (each status, one with an unread answer), `Empty`, and `LongWords` (names with no space to break at, and one written right to left) |
| `cire/ui/TicketEntry` | `ticket-entry.story.tsx` | `Answered` (live: "Write again" adds a message and reads Sent, "That fixed it" closes it), `Waiting`, `Closed`, `WritingAgain`, `WriteFailed` (a full request), `CloseFailed` and `LongWords` |
| `cire/ui/UnreadDot` | `unread-dot.story.tsx` | `InAMenuRow`: beside "Help" at a count of 0, 1 and 3 |
| `cire/ui/AvatarDot` | `avatar-dot.story.tsx` | `OnTheAccountMenu`: on the account button at a count of 0, 1 and 3, with the button's name beside it |
| `cire/ui/HelpPage` | `help-page.story.tsx` | `Requests` (live: open a request and leave it), `Empty`, `Waiting` and `WaitingForOne` (each drawn hollow), `CodeOnItsWay` (`HelpOutline`), `ListFailed` and `NotFound` |
| `cire/ui/SignInPanel` | `sign-in-panel.story.tsx` | The sign-in page's body in its card on both ramps, with a stub sign-in that never leaves the page: `Idle`, `Connecting` (press it to see "Connecting to Musubi…" hold), `Declined`, `Failed`, `Unavailable` and `UnknownMarker` |
| `cire/ui/Skeleton` | `skeleton.story.tsx` | `Card`, `Row`, `Field` and `Pill`, each in cire's dark and light mapping with the apps' `--motion-scale` and `--ease-in-out` on the panel, captioned with the painted corner and fill; `InPlace`, the RSVP page's view bar (divider, then the pill), its filter row and its rows, and a grid of cards; `Playground` (`standsFor`, a height from a fixed list of `h-*` classes, the pulse at 1× or 4× slower) |
| `cire/ui/SkeletonOutline` | `skeleton-outline.story.tsx` | Each beside the same markup loaded, in cire's dark and light mapping with the apps' motion tokens: `Bars` (a legend line, a sentence that wraps), `TableInPlace` (a framed table's rows: blocks for a pill and a status disc, a sortable head drawn as words and a glyph), `PhoneInPlace` (a stacked row with a switch's track as one block); `Playground` (theme, width, the pulse at 1× or 4× slower, loaded or loading) |
| `cire/ui/Handle field` | `handle-field.story.tsx` | The add-host field, `@shared/ui`'s `ProfileHandleInput` in cire's light and dark mapping, one story per state at the `form` size: `Empty` (the "alice" placeholder beside the muted "@"; type to see the "@" take the text's ink), `Filled` ("@flora212" in one ink), `Invalid` (the danger edge on the box) and `Disabled` (the box at half strength) |
| `cire/ui/Wordmark` | `wordmark.story.tsx` | `AtRest` in two mock top bars, a 42rem frame with the monogram and the lettering and a 20rem one with the monogram alone, captioned with the painted ink and the corner; `States`, live: point at it for the wash and Tab to it for the ring, captioned with the ring's gap to the divider; `Placeholder`, the boot bar's still copy laid over the real mark in red, captioned with both left edges |

`shared/toast` and `shared/sortable` are benches rather than catalogues: they
exist for the behaviour no test tier can reach. Their unit suites assert the
toast queue and DOM contract, and the sortable's drop semantics against stubbed
rects — happy-dom computes no layout, so a drag test can only check numbers.
What is left over is exactly what a bench is for: whether a drag tracks the
pointer, whether the rows between it and the target shift aside to preview the
drop, whether the grip is findable on hover and visible on focus, and whether a
toast reads on the surface it lands on. The **light · dark** toggle is part of
the toast bench, not chrome around it — the lab borrows `@musubi/social`'s
stylesheet, which is what maps the shadcn ramp onto the `--toast-*` contract, so
the toggle re-themes toasts exactly as the app does. See [[toast]] and
[[drag-and-drop]].

> [!note]
> The shift-aside is the case in point. It shipped broken: `transform` returned
> `null` for every non-dragged row, so the "rows shifting aside" styling
> animated nothing while every drop-semantics test stayed green. A bench shows
> that in a second; no assertion we had could.

App-level components — `pulse/web/src/components`, `cire/invites`,
`musubi/social` — are **not** catalogued. They read from an API client, a router
and an auth session; standing those up in a story means fixtures the repo
deliberately keeps out of app source — see [[component-library]]. The path is
open where a component needs no such context: `pulse/Icon` is catalogued from
a story sitting in `pulse/web/src/components/Icon.story.tsx`, which imports
nothing from the lab and so stays an ordinary file in its own package, and
`cire/host/src/components/ModuleSidebar.story.tsx` does the same for a component
that supplies its own fixtures. The two `shared/*` benches are the same shape —
bare component exports, no lab imports, typechecked and linted in their own
package like any other file.

**A story never imports an app stylesheet.** The lab imports every story module
to build its sidebar, so a stylesheet that declares a global `:root` lands on
the page whatever story is open, and the last one loaded re-themes the whole lab.
`ModuleSidebar.story.tsx` says so in its header, and gives up cire's colours
here for that reason.

### Stories for auth and cire components

Every new or changed component in `@osn/auth-ui` or `@cire/ui` gets stories
under `tools/lab/src/stories/osn-auth-ui/` or `tools/lab/src/stories/cire-ui/`:
one per state. They live in the lab, not beside the component, for two reasons.
Their fixtures stay out of app source, and cire's mutation run, which mutates
every file under a cire package's `src/`, never sees them. `stories/cire-ui/`
also holds a `@shared/ui` component a cire surface draws, in cire's mapping:
`handle-field.story.tsx` is the add-host field's `ProfileHandleInput`.

- **Packages.** `tools/lab` depends on the workspace packages its stories
  import: `@shared/ui`, `@cire/ui`, `@osn/auth-ui`, `@osn/client`,
  `@shared/color` and `@shared/design-tokens` today. Add each new one a story
  imports with `bun add '<package>@workspace:*' --cwd tools/lab`. The quotes keep
  zsh from reading `*` as a file glob. `bun add` also rewrites any workspace
  `version` line in `bun.lock` that lags its `package.json`; keep only the line
  for the package you added.
- **cire's colours.** Wrap the component in an element whose `style` is
  `cireStyle("dark")` or `cireStyle("light")`, from
  `tools/lab/src/stories/cire-ui/cire-mapping.ts`: one wrapper per ramp. That
  gives the `ui-*` utilities cire's light and dark colours, type steps,
  tracking, leading and radius roles. `design-system/theming.story.tsx` reads
  the same file, so the mapping is written once. Anything outside the contract,
  such as cire's `font-body`, renders in the lab's defaults: judge it in the
  app.
- **A session.** Pass stub client objects as props where the component takes
  them: objects in the story file, or in a non-story module beside it that
  several stories share (as `osn-auth-ui/settings-bench.tsx` does), never a
  real client. A stub returns fixed
  data where the story shows what comes after the answer, and a promise that
  never settles where it shows the wait, or where the story never answers
  that call at all.
  Every token a fixture carries is an obvious placeholder, such as
  `"fixture-access-token"`, never one copied from a real session: a story
  file is public, and nothing scans it for secrets.
  Where it calls `useAuth`, wrap it in `<AuthContext value={…}>` from
  `@osn/client/solid` (a Solid 2 context is its own provider) with a fixed
  value, typed as `ComponentProps<typeof AuthContext>["value"]`. Never use
  `AuthProvider`, which loads a session from the issuer on mount; the story
  test (`tools/lab/tests/stories.dom.test.tsx`) mounts every story headless and
  cannot answer it.

## Why not Storybook

Storybook's Solid support (`storybook-solidjs-vite`) is community-maintained and
trails the Vite major line, and this repo is on Vite 8 with Tailwind v4. Adopting
it means a second build config, a second set of version constraints on every
Vite/Tailwind bump, and a `.storybook/` directory that has to be taught about the
token stylesheet anyway.

The parts actually wanted — discovery, a preview, live args, backdrops, a
viewport — are a few hundred lines against `import.meta.glob` and a Solid store.
The parts not wanted (a docs site, an addon API, a test runner, a static build
for publishing) are most of what Storybook is. Revisit if the lab starts growing
addons, or if the design system needs published docs for people outside the repo.

## Shape

| Piece | File | Notes |
| --- | --- | --- |
| Discovery | `src/lab/registry.ts` | `import.meta.glob` over `*.story.tsx`. Globs are literal — a new workspace root means a new line. |
| Story contract | `src/lab/types.ts` | Args are `string \| number \| boolean` — exactly what a control can edit. |
| Args panel | `src/lab/controls.tsx` | The panel itself. |
| Control inference | `src/lab/infer-control.ts` | Editor inferred from the initial value; `controls` overrides. Kept JSX-free so it can be tested. |
| three / canvas | `src/lab/three.tsx` | `ThreeCanvas`, `Canvas2D`, `htmlToCanvas`, `htmlToTexture`, CSS3D layer. |
| Shell | `src/Lab.tsx` | Sidebar, backdrops, viewports, theme, remount, `?bare`. |

Stories live either under `tools/lab/src/stories/` — the `shared/ui` catalogue
in `stories/shared-ui/`, auth and cire components in `stories/osn-auth-ui/` and
`stories/cire-ui/`, the token contract in `stories/design-system/`, spikes at
the top level; the glob is recursive — or next to a real app component under any
workspace's `src/` (permanent bench). Both are found.

## Decisions worth keeping

**The lab imports `musubi/social/src/App.css` rather than copying tokens.** That
file is the source of truth for `--background`, the `.dark` block and the `base:`
variant every `@shared/ui` class is written against. A second copy drifts. The cost
is that Musubi's look is the lab's default, base rules included: every story
inherits Musubi's hairline on a bare `border`, its 2px `--ui-focus` outline on
`:focus-visible`, and its `transition-ui-colors` utility, which `tools/lab/src/lab.css`
does not define again. Its contract block reaches every story too: shared
dialog and card titles draw at 14px and 500, and every overlay drawn with the
shared entry and exit fades with no scale, as in Musubi. A story that shows the contract's default lends
`initial` for the tokens it needs, as `DialogStory` does. A story with its own
design language sets the `--ui-*` contract inline on a wrapper instead of
importing its own CSS ([[#Stories for auth and cire components]]); cire's
`cireStyle()` also lends `initial` for the title weight and both scale tokens,
which cire leaves unmapped, so a cire subtree draws cire's 600 and 0.96 and
not Musubi's.

**No iframe.** Stories render in the same document as the chrome. Hot reload
stays instant and the code stays small; the trade is isolation — a story that
sets global CSS affects the chrome, and Dialog, DropdownMenu and Popover content
portals into `document.body`, so an open one covers the whole lab window. For the same reason, `--ui-*` tokens set on a story's wrapper never reach an open panel: `overlays.story.tsx` sets them on `<body>`.
`?bare` is the escape hatch, and is also what a screenshot tool should be
pointed at; `?theme=dark` forces a theme, since a screenshot tool cannot click
the toggle. Even bare, a story scrolls inside the lab's own box, so a
full-page shot stops at the window: grow the window to the story's scroll
height before the shot. A story file created while the dev server runs gets
no CSS for classes no other file uses until the server restarts.

**Solid is deduped in the lab's Vite config.** Bun installs `solid-js` into each
workspace's own `node_modules` rather than hoisting it, so a story imported from
`pulse/web` resolves a second copy of the runtime. Two Solid instances do not
share a reactive graph — context reads come back undefined and effects silently
never fire. `resolve.dedupe` pins every import to one copy. Any new cross-package
import into the lab depends on this.

**Every export except `meta` is a story.** That is what makes
`export const Thing = () => <div />` work with no config. It also means an
exported helper shows up in the sidebar — keep helpers unexported.

**Stories are not tests, but they do carry a gate.** `tools/lab/tests/stories.dom.test.tsx`
imports every file the registry globs match and renders every story that can run
headless, asserting only that nothing throws and `loadRegistry()` reports no
failures. It says nothing about how a story looks — that is the thing a bench
exists for and the thing no assertion can reach. A component whose *behaviour*
matters still needs a real test — see [[testing-patterns]].

The gate exists because a bench that has silently stopped mounting is worse than
no bench: you reach for it precisely when you are changing what it exercises,
and a story that throws on import becomes a `LoadFailure` row in the sidebar
rather than a red build. `@shared/toast` and `@shared/sortable` are the case
that made it necessary — their co-located benches are the only coverage of drag
feel, the shift/settle animation and toast enter/leave.

**Each story renders in a test of its own**, named by its id, under Vitest's
default five-second limit; the file loads the registry with a top-level `await`
so it can list them. Do not fold them back into one test that loops. On a laptop
the whole set renders in about half a second, but in CI's Build & Test job, on
four cores beside every other package's suite, the same set took 6.6 to 39
seconds as one test, so a single limit over all of them fails on a slow runner
whatever the branch, `main` included. Split, the slowest story is
`cire/host/ModuleSidebar/Rail`, under a second on a heavily loaded laptop, and a
story that throws, runs slow or logs a warning is named in the output.

*Measured 2026-12-16 — `bunx --bun vitest run --reporter=verbose` in `tools/lab`
on a ten-core Mac: 286 stories in 0.45–0.48 s, `ModuleSidebar/Rail` 35–40 ms;
with 300 `yes` processes running, 9.7–11.4 s as one test, and at most 862 ms
for one story when split. CI: the one test's line in the Build & Test logs of
38 `ci.yml` runs on 2026-12-15 and 2026-12-16, 6,559–38,724 ms; the slowest,
over its 30-second limit, was a push to `main`.*

**A story that cannot run headless opts out**, in its own `meta`:

```tsx
export const meta = { layout: "fullscreen" as const, headless: false };
```

The smoke test then imports the file and stops there. `headless` defaults to
`true`, so a new story is gated unless its author says why it cannot be, and
opting out is a statement about the story's dependencies — a `WebGLRenderer`
needs a GPU context no headless DOM provides — not about how finished it is.
Both three.js stories in `src/stories/` carry it.

The `test` script also covers two pure helpers, `titleFromPath` and
`inferControl`, because both fail quietly: a wrong title still renders a row, a
wrong control still accepts input.

Rendering `.tsx` needs `@solidjs/vite-plugin`, as in every Solid package
here. The plugin prepends a `@testing-library/jest-dom` setup file to any
DOM test run unless an existing `setupFiles` entry already has `jest-dom` in
its path; `shared/test-config/no-jest-dom.ts` is that entry — the same marker
every other Solid package uses, see [[testing-patterns]]. The lab's projects
follow the Solid default ([[testing-patterns#Test environments]]): `unit`
runs `registry.test.ts` under happy-dom, `unit-dom` runs
`stories.dom.test.tsx`, and `unit-node` runs `cire-mapping.node.test.ts` and
`cire-brand.node.test.ts`, which read files, under Node.

## HTML in canvas

Three routes, demonstrated in `src/stories/html-in-canvas.story.tsx`:

- `htmlToCanvas` — DOM-authored artwork rasterised for canvas compositing.
- `htmlToTexture` — the same raster as a `CanvasTexture` in a 3D scene.
- `css3d` + `CSS3DObject` — live, clickable DOM transformed by the scene camera.
  Real hit-testing, but it composites *over* the WebGL layer: geometry cannot
  occlude it and it takes no lighting.

The first two go through an SVG `foreignObject`, which loads nothing external
(no web fonts, no remote images) and parses its markup as XML (every tag closed).
Both limits belong to the technique, not the helper. No stylesheet from the page reaches the markup either, so its styles are inline. Rasters are async and can finish out of order, so the story counts its requests and lets only the newest land; an older one would otherwise dispose the texture in use and show stale content.

## WebGPU and TSL

The WebGPU half of three.js is a different API from the WebGL half: `three/webgpu`
for the renderer and the node materials, `three/tsl` for shaders written as
JavaScript nodes rather than GLSL strings. The installed three (0.185.1) exports
both.

A third-party skill covers that API — `dgreenheck/webgpu-claude-skill`, installed
here as `webgpu-threejs-tsl` and invoked by an agent as `/webgpu-threejs-tsl`. It
holds renderer setup, TSL syntax, node materials, compute shaders,
post-processing, custom WGSL, device loss and feature limits, with runnable
examples and two templates.

`ThreeCanvas` is no help to a story that follows it. It builds a `WebGLRenderer`
(`src/lab/three.tsx:135`), and a `WebGPURenderer` needs an `await renderer.init()`
before its first frame, so a WebGPU story owns its own renderer and canvas. It
needs `headless: false` too, for the same reason the two existing three.js
stories do.

Owning the renderer means owning everything `ThreeCanvas` did for you, and the
skill's examples are written as standalone pages rather than as lab stories, so
none of it is in the code they hand you. Four things to put back, all of them
worked out in `src/lab/three.tsx`:

| Put back | Why | Worked version |
|---|---|---|
| Teardown in `onCleanup` — `setAnimationLoop(null)`, dispose the scene, `renderer.dispose()`, `forceContextLoss()`, remove the canvas | A browser keeps about sixteen GPU contexts and drops the oldest to make room, which may be the story on screen. Hot reload runs this path on every save. `Material.dispose()` leaves the material's textures alone, so the teardown disposes each texture as well | `three.tsx:211-225` |
| `setPixelRatio(Math.min(window.devicePixelRatio, 2))` | The examples pass the raw ratio. On a 3× display that is nine device pixels per CSS pixel against four, so 2.25× the fragment work every frame | `three.tsx:136` |
| A `ResizeObserver` on the host element, not a `window` resize listener | A story is a panel inside the lab, not the window, and an unthrottled listener reallocates the swapchain and every full-screen target through a drag-resize | `three.tsx:166-181` |
| Objects held in variables the frame callback closes over | `templates/webgpu-project.js:243` finds its mesh with `scene.children.find(…)` inside the animation callback — a linear scan per frame | — |

> [!warning] The skill is not ours to edit
> The text lives in `.agents/skills/webgpu-threejs-tsl/`,
> `.claude/skills/webgpu-threejs-tsl` is only a symlink to it, and the root
> `skills-lock.json` pins the upstream commit it came from and a hash of the
> folder, which `scripts/check-skills-lock.ts` recomputes on every pull
> request. Fixing something in place fails that check, and the next install
> throws the fix away. A fix goes upstream and comes back as a new pin. bun fmt
> and oxlint leave the tree alone for that reason — see
> [[agent-tooling#Third-party skills]].

## Gates

`tools/lab` is a workspace, and the root `workspaces` array names each one in
`tools/` by path (`tools/lab`, `tools/oxlint/house`) rather than globbing
`tools/*`. The glob would sweep in `tools/oxlint/anti-slop`, which is vendored
upstream source with no package.json of its own.
`scripts/validate-changesets.sh` reads the root `workspaces` entries, so a
changeset naming `@tools/lab` validates and one naming the unlisted
`@tools/bend` fails; `fmt` and `fmt:check` list the two
workspace paths explicitly, for the same reason, so the vendored tree is never
reformatted.
