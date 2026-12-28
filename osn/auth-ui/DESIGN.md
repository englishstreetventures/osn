# Design — @osn/auth-ui

The design rules for `@osn/auth-ui`, the sign-in, registration, step-up and
account-security views of OSN. Read this file before changing how any of
these views looks. Rules are written in the `ui-*` contract of
`@shared/design-tokens`, never in one host's utilities, because the package
belongs to OSN-the-system and not to any one app
([osn-and-musubi](../../wiki/shared/osn-and-musubi.md)).

Each section gives the rule, then what the code does where the two differ,
with the issue that brings the code to the rule.

## 1. Scope and hosts

**What the package exports.** One subpath per view in `package.json`
(`ChangeEmailForm`, `CheckEmailView`, `ConfirmLinkPage`, `CreateProfileForm`, `PasskeysView`, `ProfileOnboarding`,
`RecoveryCodesView`, `Register`, `SecurityEventsBanner`,
`SessionsView`, `SignIn`, `StepUpDialog`, `TotpView`, `TurnstileWidget`), one for `AuthHeader`,
the title row every dialog shares, one for `DialogActions`, every dialog's
footer (§4: Musubi draws its own dialogs with these two), one for
`DismissButton`, the control that puts a prompt away (§5), and a barrel,
`src/index.ts`, which also carries `RecoveryLoginForm`, `TurnstileWidget`,
`turnstileEnabled` and the `RunPasskeyCeremony` / `RunPasskeyRegistration`
types.

**Hosts today.** `@musubi/social` is the one workspace that depends on the
package. Its `DESIGN.md` §Auth surfaces says where each view mounts and what
the app supplies ([musubi/social/DESIGN.md](../../musubi/social/DESIGN.md)).
Musubi mounts `SessionsView` in Settings → Security, after Recovery codes,
and `ChangeEmailForm` after it, last on that tab. Musubi's profile
switcher is its own, the account menu's radio rows; the package draws none.
Musubi's own dialogs take their header and footer from it (`AuthHeader`,
`DialogActions`), so every dialog in the product has one shape, and
`/authorize`'s account and chooser screens take their heading from
`AuthHeader`'s page host.

**What a host supplies.**

- The stylesheet: `@shared/design-tokens/tokens.css`, which carries the
  `@source` for `osn/auth-ui/src`, so the views' classes compile in the host;
  and a `:root` block mapping every `--ui-*` role (§2). Nothing else: no view
  names a host's own vocabulary.
- A `Toaster` from `@shared/toast`, for the views that call `toast`.
- `AuthProvider` from `@osn/client/solid`, for the views that call `useAuth`.
- The `Dialog` that frames `SignIn` and `Register` (with `host="dialog"`);
  neither draws one, and each names it through its `AuthHeader`, so the
  host's `DialogContent` takes no `aria-label`. Where focus goes as that
  dialog opens is the host's (Musubi: the dialog itself, §9). On a page
  (`host="page"`) the view draws no frame and no side padding. `StepUpDialog`
  draws its own (§8): a host mounts it when an action needs it and removes it
  on `onToken` or `onCancel`.
- Per view:

| View                   | Props a host passes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Context it reads                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `SignIn`               | `client` (`LoginClient`), `recoveryClient`, `productName`, `host`: `"dialog"` with `onCancel`, or `"page"` with an optional `onCancel` and `cancelLabel`; `registrationClient` and `runPasskeyRegistration` (both, or recovery offers the recovery code only); `turnstileSiteKey`, `turnstileTheme` (the host's resolved theme; absent, the challenge follows the device); `onSuccess`; `onCreateAccount` (the host's create-account view; given, the passkey form ends with "No account yet? Create one"); `onHoldChange` (told when the recovery view starts and stops holding a recovery session, §6 Cancel: a dialog host passes `dismissible={hold === null}` and runs `hold.cancel` on Escape and a press outside; a page host takes away its own ways off the view) | `AuthProvider`, `Toaster`; the `Dialog`'s context with `host="dialog"`                                        |
| `Register`             | `client` (`RegistrationClient`), `productName`, `legal` (`termsHref` and `privacyHref`, the host's own terms of service and privacy notice), `onCancel`, `host`: `"dialog"`, or `"page"` with an optional `cancelLabel`; `turnstileSiteKey`, `turnstileTheme` (the host's resolved theme; absent, the challenge follows the device); `onSuccess`; `onSignIn` (the host's sign-in; given, the details step ends with "Already have an account? Sign in", and the two signed-out ends' Sign in goes there rather than to `onCancel`)                                                                                                                                                                                                                                         | `AuthProvider` (`adoptSession`, `refreshHeldSession`), `Toaster`; the `Dialog`'s context with `host="dialog"` |
| `RecoveryLoginForm`    | `client` (`RecoveryClient`), `host`: `"dialog"` with `onDismiss` (the dialog's Cancel), or `"page"`; `registrationClient` and `runPasskeyRegistration`; `turnstileSiteKey`, `turnstileTheme` (the host's resolved theme; absent, the challenge follows the device), `productName`; `onSuccess`, `onCancel` (back to sign-in; once a passkey is added, called with the identifier the recovery was granted for), `onHoldChange`                                                                                                                                                                                                                                                                                                                                             | `AuthProvider` (`adoptSession`, `refreshHeldSession`)                                                         |
| `PasskeysView`         | `client`, `stepUpClient`; `profileId` and `runPasskeyRegistration` (both, or "Add a passkey" is hidden); `runPasskeyCeremony`, `totpClient`, `passkeyOnly`; `read` (a `SettingsRead` of the list, or the view reads `client.list()` itself)                                                                                                                                                                                                                                                                                                                                                                                                                                        | `Toaster`                                                                                                     |
| `TotpView`             | `client` (`TotpClient`), `stepUpClient`; `profileId`, `runPasskeyCeremony`, `passkeyOnly`; `read` (of the status)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `Toaster`                                                                                                     |
| `RecoveryCodesView`    | `client`, `stepUpClient`, `productName`; `profileId`, `runPasskeyCeremony`, `totpClient`, `passkeyOnly`, `onSaved`; `read` (of the count); `onUnsavedChange` (told when new codes are on their way or on screen unsaved, with `UnsavedCodes.askToLeave`, the view's question before leaving them, and `null` once saved, ticked, none came, or gone: a host with a router runs it before any in-app move that would unmount the view, and goes on only on `true`; §6)                                                                                                                                                                                                                           | —                                                                                                             |
| `SecurityEventsBanner` | `client`, `stepUpClient`, `productName`; `profileId`, `runPasskeyCeremony`, `totpClient`, `securityHref`, `onVisibleCountChange`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | —                                                                                                             |
| `SessionsView`         | `client`; `read` (a `SettingsRead` of the list, which may carry `rowKinds`); `onSignedOutHere`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | —                                                                                                             |
| `ChangeEmailForm`      | `accountClient`, `stepUpClient`; `profileId`, `runPasskeyCeremony`, `onChanged`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | —                                                                                                             |
| `CheckEmailView`       | `purpose`, `status`, `onResend`; `email`, `addressLabel`, `errorMessage`, `onChangeEmail`, `onSignIn`, `resendWaitSeconds`, `pairingCode`, `productName`, `linkLimit` (the host's rules for each are in [component-library §CheckEmailView](../../wiki/shared/component-library.md))                                                                                                                                                                                                                                                                                                                                                                                                           | —                                                                                                             |
| `ConfirmLinkPage`      | `purpose`, `onConfirm`, and one of `candidates`, `typeNumber` (recovery, step-up) or `initialOutcome`; `email`, `onContinue`, `showLockoutRule` (the host's rules for each are in [component-library §ConfirmLinkPage](../../wiki/shared/component-library.md))                                                                                                                                                                                                                                                                                                                                                                                                                    | —                                                                                                             |
| `StepUpDialog`         | `client`, `onToken`, `onCancel`; `runPasskeyCeremony`, `totpClient`, `passkeyOnly`, `title`, `reason`, `warning`, `purpose`, `profileId`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | —                                                                                                             |
| `AuthHeader`           | `title`, `host`: `"dialog"`, or `"page"` with optional `onCancel`, `cancelLabel`, `cancelDisabled`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | the `Dialog`'s context, with `host="dialog"`                                                                  |
| `CreateProfileForm`    | `checkHandle`, `onSuccess`, `onCancel`, `onBusyChange`, `successAction` (the success toast's one action, built from the profile made; Musubi's is "Switch to @handle")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `AuthProvider`, `Toaster`                                                                                     |
| `ProfileOnboarding`    | `onCreate` (opens the host's create-profile sheet, which holds `CreateProfileForm`; the card draws none of its own), `dismissible`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `AuthProvider`                                                                                                |
| `DismissButton`        | `onClick`; `label` ("Dismiss")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | —                                                                                                             |
| `TurnstileWidget`      | `siteKey`, `onToken`; `onReady`, `alternative`, `theme`, `class`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | —                                                                                                             |

The clients come from `@osn/client`. A view takes no access token: the host
builds each authenticated client with its auth runtime's `authFetch`
(`createOsnAuthRuntime`), which sends the token and renews it. A ceremony runner is the host's own
wrapper round `@simplewebauthn/browser`: the settings views and `StepUpDialog`
take one and import no WebAuthn runtime. `SignIn` and `Register` import
`startAuthentication` and `startRegistration` themselves, and
`RecoveryLoginForm` imports `browserSupportsWebAuthn`.

## 2. Token contract

**The rule.** Inside the package, colour, radius, type, tracking and leading
come only from `ui-*` utilities — `text-ui-ink`, `bg-ui-surface-sunk`,
`rounded-ui-md`, `text-ui-sm` and the rest — as
[design-tokens](../../wiki/shared/design-tokens.md) rule 1 requires. A view
never names a host's own vocabulary, a raw palette colour or an arbitrary
value.

**As built.** Every view follows the rule: the `@shared/ui` parts render
through the contract, and the views' own classes are `ui-*` utilities alone —
`text-ui-ink`, `text-ui-ink-secondary`,
`bg-ui-surface-sunk`, `border-ui-ink-tertiary` (the leading edge of
`CheckEmailView`'s wait fill, an ornament in the faintest ink),
`border-ui-hairline`, `rounded-ui-sm`, `rounded-ui-md`,
`font-ui-mono`, `font-ui-title`, the `text-ui-*` steps and `leading-ui-snug`
— with weights no heavier than `font-medium`. `tests/token-contract.test.ts`
holds it: it fails on any class in a view that names a host's colour (the
shadcn names on every colour prefix, with variants and opacity), a Tailwind
palette colour, a Tailwind type step, a weight above 500, a Tailwind radius,
an arbitrary value, or a checkbox the view draws itself.

**Status roles in use.**

- `ui-success` — ink for a confirmed good state: the shared parts' own success
  states (`UsernameInput`, `OtpInput`).
- `ui-warn` — a border and a wash: the `SecurityEventsBanner` box, with the
  ink left alone, since Musubi puts warn ink inside `Notice` only
  (`musubi/social/DESIGN.md` §Status colours); and `Notice tone="warn"`, ink included, for
  `RecoveryCodesView`'s line when an account has no recovery codes, and when
  three or fewer of a set are left.
- `ui-info` — `Notice tone="info"` for a blocker that stops a flow here: the
  lead of `NoPasskeyHelp`, where the browser cannot use passkeys, in `SignIn`,
  `Register` and `RecoveryLoginForm`'s chooser.
- `ui-danger` — ink for a failure: every view's error line, drawn by
  `Notice` (`tone="danger"`).

## 3. Type

**The rule.** Sizes come from the contract's `text-ui-*` steps (`xs`, `sm`,
`base`, `md`, `lg`, `xl`, `2xl`); a host maps those to its own scale.

**As built** (in Musubi's map: `xs` 12px, `sm` 13px, `base` and `md` 14px,
the title weight 500):

| Role                                      | Classes                                                                                         | Where                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Title of a sign-in or create-account view | `AuthHeader`: `DialogTitle` in a dialog, an `h2` in its classes on a page                       | `SignIn`, `Register`                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Heading of a panel                        | `text-ui-ink text-ui-md font-ui-title`, `DialogTitle`'s and `CardTitle`'s look                  | `PasskeysView`, `TotpView`, `SessionsView`, `RecoveryCodesView`, `ChangeEmailForm`                                                                                                                                                                                                                                                                                                                                                               |
| Heading of a step inside a view           | `text-ui-ink text-ui-base font-medium` (with `focus:outline-none` where focus is put on it, §9) | `RecoveryLoginForm`'s `enrol`, `enrolled` and `expired` steps and its question before leaving a held session; `Register`'s ran-out and added ends; `TotpView`'s "Scan this with your authenticator app"; `CheckEmailView`, `ConfirmLinkPage`                                                                                                                                                                                                     |
| Body copy                                 | `text-ui-sm leading-ui-snug text-ui-ink-secondary`                                              | the views' own paragraphs and lines, `Register`'s agreement line and its two ends' lines among them, and `SwitchLine`'s sentence; a done line ("Your email is now …") in `text-ui-ink`                                                                                                                                                                                                                                                           |
| Meta lines (dates, "(synced)")            | `text-ui-xs text-ui-ink-secondary`                                                              | the list rows, the banner                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Field hints                               | `Field`'s hint, `text-ui-xs` in the secondary ink                                               | the handle in `Register` and `CreateProfileForm` (one `HANDLE_HINT`, `src/handle-copy.ts`), `Register`'s date of birth, `SignIn`'s identifier and `RecoveryLoginForm`'s two "Email or @handle" fields ("Account scheduled for deletion? Sign in with its email address.", one `IDENTIFIER_HINT`, the same file) |
| Names in a row                            | `text-ui-ink text-ui-base font-medium`; the banner's headlines `text-ui-sm`                     | `PasskeysView`, `TotpView`, `SessionsView`, `SecurityEventsBanner`                                                                                                                                                                                                                                                                                                                                                                               |
| Codes                                     | `font-ui-mono text-ui-sm`                                                                       | `RecoveryCodesView`'s list, `TotpView`'s setup key (in groups of four, a space between, §4). Every six-digit code is typed into `OtpInput`'s boxes, at the contract's `text-ui-md`, which Musubi maps to its title step (14px from 768px; its mobile input rule keeps 16px below). `RecoveryLoginForm`'s recovery code, 32 hex characters in eight groups of four (128 bits), is an `Input` in a `Field` with `Input`'s `code` face (mono), checked character by character as `ConfirmLinkPage`'s typed number is |

The `@shared/ui` parts inside the views (Button, Field, Input, Label,
OtpInput, Card and Dialog titles) take the contract steps.

`Register`'s agreement line ("By creating an account you agree to the Terms
of Service and acknowledge the Privacy Notice.") is body copy, not a meta line
or a hint. It belongs to no field, so it is not `Field`'s hint, and it is no
date or status. It states what pressing the send agrees to, so it reads at the
step's own size, 13px in Musubi, and not as small print: at the hint's 12px it
reads as one more hint under the date of birth's. Its two links are inline
(§5, Links) and take the line's size.

`StepUpDialog` follows the rule. Its title is `DialogTitle` (`text-ui-md` at
the contract's title weight), through `AuthHeader`; its one line, the warning
or else the reason, is `DialogDescription`, `text-ui-base` in the secondary
ink. A call site may not restyle `DialogDescription` (`shadcn/no-restyle`).

`AuthHeader` follows the rule. In a dialog its title is the dialog's
`DialogTitle`, centred; on a page it is an `h2` with `DialogTitle`'s classes,
`text-ui-ink text-ui-md font-ui-title`, so the title reads the same in both
hosts: 14px at 500 in Musubi. The page's own heading above it leads. Both
hosts' titles break anywhere (`wrap-anywhere`) rather than widen the row, since the title
carries the host's product name. `DialogTitle`
(`shared/ui/src/ui/dialog.tsx`) is the one source of those classes; a change
there is copied to the page's `h2`.
`musubi/social/tests/components/AuthHeader.browser.test.tsx` fails when the
two titles' computed font, size, weight, line height, letter spacing or colour
differ, in light and dark (§11), and the lab's `BothHosts` story draws the two
on one sheet.

`CheckEmailView` follows the rule. Its heading is `text-ui-base font-medium`,
its lines `text-ui-sm` with `leading-ui-snug`, and the number a host passes as
`pairingCode` is `text-ui-xl font-medium leading-ui-tight tabular-nums`. The
number is the largest text in the view, larger than its heading, because it is
the one thing the person carries to another screen. It takes tabular figures,
not the Codes row's `font-mono`: it is digits only, which tabular figures
already set at one width, and it is read here, never typed or copied here.

`ConfirmLinkPage` follows the rule too. Its `h1` is `text-ui-base font-medium`,
the step `CheckEmailView`'s heading takes, because the card is the page's whole
content; its lines `text-ui-sm` with `leading-ui-snug`. The lockout rule under
the instruction is a Field hint, `text-ui-xs` in the secondary ink, whether
`Field` draws it (the typed field) or the page does (the numbers); on the
expired page it is a line like the others. Each number it offers is
`text-ui-xl font-medium leading-ui-tight tabular-nums` inside its Button, the
size and figures the waiting screen draws the number in, so the person matches
like with like. The number picked, repeated in "You picked {n}.", is
`font-medium tabular-nums` at the line's size. Where recovery asks for the
number to be typed, the field takes `Input`'s `code` face, mono with wide
tracking, as the Codes row does: the person checks a typed value character by
character. Its label is a plain one, as every form field's is (§4). The field
is one `Input`, not `OtpInput`'s boxes: the boxes are a fixed six, and the
number runs from one digit to six, a length the page is not told.

## 4. Layout

As built:

- **Sign-in views** (`SignIn`, `Register`, and `RecoveryLoginForm` inside
  `SignIn`) take the host's width and draw no frame: their `AuthHeader`
  (below), then one step at a time, each laid out by `ViewStep`
  (`src/ViewParts.tsx`, internal) for its host:
  - **In a dialog**: the step's body, a `flex-col gap-4` stack padded 16px
    (`p-4`) under the header, with its ways back as links at its
    foot; then `DialogActions` (`src/DialogActions.tsx`, exported): a
    `DialogFooter` (a hairline above, 16px in, right-aligned, `gap-2`)
    holding Cancel (`secondary`) first and the step's one action after it,
    both `sm`, 32px tall from `md` and 40px below (`max-md:h-10`).
    At `sm` every pair the package draws fits a 320px sheet's 288px on one
    line; the widest, Cancel beside a busy "Waiting for your passkey…", is
    284px in Musubi's type (measured below). The footer wraps
    rather than scroll sideways should a wider font push a pair past it. A
    step that commits nothing of its own (an emailed link's wait, `Register`'s
    no-WebAuthn blocker) has Cancel alone; a done line ("You're all set.")
    has no footer, since the host closes the dialog; a body in which nothing
    shows (a step-up sheet given no line and offering no other factor) draws
    no empty padded band. A step with a `<form>`
    wraps its footer too, so Enter in a field submits. A step taller than
    the dialog's 85% cap scrolls inside it, sheet or card, footer included,
    under a header that stays at the top (`musubi/social/DESIGN.md`
    §Responsive layout, Dialogs).
  - **On a page**: the same stack with no side padding, 24px under the
    header (`pt-6`), so `/authorize`'s column sets the width; the step's
    action spans the column under the body, at Button's own size, and its
    ways back sit centred under the action. No footer and no Cancel: the
    page's way back is the title row's.

  `RecoveryLoginForm` draws no title of its own, so the dialog keeps one
  name. Its chooser's "Email me a link" is the step's action, and
  "Use your authenticator app" and "Use a recovery code" sit above it as
  `outline` Buttons, 40px tall below `md` in a dialog, as the step-up sheet's
  other factors are ([the owner's call](https://github.com/englishstreetventures/osn/issues/2050#issuecomment-7267301999), 2026-11-30:
  "Email me a link", since the owner's D22 on #2034, "Email me a code", was
  written when recovery emailed a code, and recovery now emails a link). A new
  account has no recovery codes.
  Where the link cannot be finished (a browser that cannot add a passkey, or
  a host that passes no enrolment props), "Use a recovery code" is the action
  and nothing sits above it but, in such a browser, `NoPasskeyHelp`.
  The question asked before a held session is left takes the enrolment step's
  place, with the same footer: Cancel where Cancel was, "Leave" where "Add a
  passkey" was, so a second press on the same spot stays, and "Leave" in the
  default fill, as "Generate new set" is: "As built", a step inside the same
  sheet rather than a second one ([the owner's call](https://github.com/englishstreetventures/osn/issues/2050#issuecomment-7267301999), 2026-11-30).
  `SignIn`'s "Use a recovery code instead" is the footer's default commit in
  a dialog and the `secondary` fallback on a page.

  _Measured 2026-11-14 — Button widths in Chromium with Musubi's `App.css`
  (the SF stack), Vitest browser tier: at `sm`, Cancel 65.6px, "Waiting for
  your passkey…" 182.5px plus the 20px orb and its 8px gap, "Sign in with
  your new passkey" 205px, "Use a recovery code instead" 195.2px; at the
  default size the same three pairs come to 313.8, 309.8 and 299.3px with
  the 8px gap, past 288px._

  Each field is `@shared/ui`'s `Field` with a
  plain label (`labelTreatment="plain"`), 6px above the control. The two
  labels `Field` does not draw sit 6px above their controls too: `Register`'s
  Email, a bare `Label` beside its "i", and the span over a row of code boxes
  (`RecoveryLoginForm`, `TotpView`, `StepUpDialog`), which
  takes the plain label's classes from `labelVariants()`
  (`@shared/ui/ui/label`) because six boxes have no one id for a
  `<label for>`. The span carries an id from `createUniqueId()`, and the boxes
  name their group by it (`aria-labelledby`), so box N reads "<label> Digit
  N". `TotpView`'s "Or enter this setup key by
  hand" takes the same classes and 6px gap over its key as the caption
  (`figcaption`) of a `figure` that holds the key and its copy row, the code
  listing it is; the caption names the figure (`aria-labelledby`), since ARIA
  lets no name sit on `code` itself.

- **Settings panels** (`PasskeysView`, `TotpView`, `SessionsView`) are a
  `flex-col gap-3` section: a header row with the heading and, on the right,
  the panel's action (a `size="sm"` Button in `PasskeysView` and `TotpView`,
  an `outline` Button at the default size in `SessionsView`, each 40px tall
  below `md`, `max-md:h-10`), which wraps under the heading, 8px below it,
  when the two do not fit on one line; then the list. `TotpView`, whose
  header holds its intro too, lays out by width instead ([#2054](https://github.com/englishstreetventures/osn/issues/2054):
  "On a phone, the action button sits under the description, not beside the
  heading"): below `md` the heading, the intro, then "Add an authenticator
  app" at its own width at the column's start, 12px under the intro; from
  `md` the action sits beside the heading at the row's end, the intro under
  both, and the action still wraps under the heading, 12px below it, in a
  column too narrow for the two. The page holds them in that order (heading,
  intro, action), a phone's, so a screen reader reads the intro before the
  action at every width; the action is the panel's first stop for Tab either
  way, since the heading takes focus only from code.
  Each row is `SettingsRow` (internal), one markup for all three panels:
  `@shared/ui`'s `Card` with `radius="md"` and `padding="sm"` inside its
  `li`, the card's fill, the hairline edge, 8px corners and 16px inside. A
  panel is drawn for a host card (Settings' section), so its rows are nested
  and take the nested corner; a row standing alone on a page would take
  `Card`'s own 16px: a nested row's corner sits inside the card's, so it is
  the smaller ([the owner's call](https://github.com/englishstreetventures/osn/issues/2034#issuecomment-6680062893), 2026-11-06). A row holds a name,
  two meta lines ("Added …" or "Signed in …", then "Last used …" or "Never
  used", one each, so
  a long date never wraps into a third; the last alone for an authenticator
  whose status gives no day, which the server never sends for one set up, and
  for a session from an osn-api that sends no sign-in time). A row ends in its actions, `outline`
  `sm` buttons, or in a tag: `SessionsView`'s "This device" is an outline
  neutral `Chip` (`treatment="tag"`) in the actions slot, on the row nothing
  can be done to here. From `md` the actions, or the tag, sit at the row's
  end beside the words; below `md` the actions sit under them, 12px down, at
  the start, 40px tall (`max-md:h-10`), and the tag sits 12px under the
  words, so the words get the card's whole width on a phone. The words give way (`min-w-0
  flex-1`) and the name breaks inside a word (`wrap-break-word`), so
  `PasskeysView`'s 64-character name, or `SessionsView`'s device line, wraps
  and keeps the actions inside the card at 320px. A row in rename swaps its
  name for `Input` at `size="sm"`, as wide as the words' column, and its
  actions for Save and Cancel (`SettingsRow`'s `editorActions`), which sit
  where Rename and Remove sat: at the row's end from `md`, 12px under the
  meta lines below it. So a name the length of "Chrome on Windows" shows
  whole at 320px, and the row keeps its order while it changes.
  Under `PasskeysView`'s list, 12px down as the column's next child, a line
  in the meta lines' type (`text-ui-xs`, the secondary ink) says "You can't
  remove your last passkey."; with one passkey its Remove is disabled and
  described by it (`aria-describedby`). The line stands while the list
  loads and once it lands, and goes only for an account known to have none
  and under a failed load, so it sits outside the list's busy place: the
  placeholder stands for rows alone, and nothing below the list moves when
  one passkey lands. An account with none shows a `Notice tone="warn"
  size="sm"`, "You don't have any passkeys yet.", in the list's place, as
  `RecoveryCodesView` shows "You don't have any recovery codes yet."; the
  header's "Add a passkey" is its way to add one, the panel's one action, as
  `TotpView`'s "Add an authenticator app" is when none is set up.
  `RecoveryCodesView` is the same `flex-col gap-3` column, and draws its own
  heading, "Recovery codes", and one intro line, as `TotpView` does
  (`PasskeysView` draws its heading alone), so its host draws neither. Its actions sit at their own
  width at the column's start (`self-start`), never stretched, as every
  action in the Security panels does: Generate, and the new codes' Done.
  Generate is `secondary` once codes exist, at its own width ([the owner's
  call D23](https://github.com/englishstreetventures/osn/issues/2034#issuecomment-6680062893),
  2026-11-06). From the view's own rule that an unknown count may hide a set
  (`mayHaveCodes`, as before it warns), it is `secondary` too while the count
  is unread or not yet in, and `default` only when the count says the
  account has no codes, the one state where generating is what the panel
  asks for. Its new codes sit in a well, `Card variant="muted" radius="md"
  padding="sm"`, of `font-ui-mono` with `leading-ui-tight` and `gap-3`: one
  column at every width, the list `translate="no"`, each item `text-balance`. A
  128-bit code is 39 characters in eight groups of four
  (`xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx`), about 304px at Musubi's 13px, so
  each code sits on one line at `md` and up and wraps cleanly into two balanced
  four-group lines on narrower phones, with zero horizontal overflow and clear
  row separation. Under the well, Copy, led by the copy glyph, and
  "Download .txt" (`outline`) sit in a wrapping row, and under the row the copy's live region holds a
  line of its own (`min-h-lh`), empty until "Copied" arrives in the
  secondary ink at the body size, so nothing under it moves as the word
  comes and goes; the "I've saved these
  codes" `Checkbox` is the drawn 16px box at `size="sm"`, a 44px target
  below `md` (`touch`) on `@shared/ui`'s one rule for choice controls. `TotpView`'s enrolment step is a
  `rounded-ui-md` box with the hairline edge and 16px inside at `md` and up,
  and drops the edge and padding below `md`, so its code boxes take the
  panel's whole column on a phone (`musubi/social/DESIGN.md` §Responsive
  layout). It is a step, not a row, so it is no `Card`: `Card` cannot drop
  its edge below `md`. Its setup key sits on `bg-ui-surface-sunk` at
  `rounded-ui-md`, `translate="no"`, in groups of four characters with a
  space between, so a screen reader pauses between groups, moving by word
  steps a group at a time, and a line breaks only between groups; its lines
  are balanced (`text-balance`), so a phone's two hold four groups each. A
  copy of it, by Copy or of a selection inside it, has no spaces. Copy
  (`outline`, Button's default size, 40px below `md`) sits 12px under the
  key, at its own width, named "Copy setup key"; "Copied" lands in a live
  region on Copy's own row, 12px after it, in the secondary ink at the body
  size, so the step needs no held line under it and nothing moves as the
  word comes and goes. A refused copy's line sits between the key and Copy,
  12px from each, as `RecoveryCodesView`'s does between its well and its
  buttons (§7). "Download .txt" keeps its words alone: no shared part draws
  a download glyph. Both views' Copy leads its word with the copy glyph every
  product's copy action draws, `@shared/ui`'s `CopyGlyph`: 14px, 8px before
  the word (Button's own gap), hidden from assistive technology, in Musubi's
  resting-icon ink (`tone="tertiary"`, the host's `--subtle`;
  `musubi/social/DESIGN.md` §Icons) while the word keeps the button's
  (`wiki/shared/component-library.md` §`CopyGlyph`). Confirm and Cancel,
  under the code boxes, are Button's default size, 40px tall below `md`
  (`max-md:h-10`).
- **A first load's placeholder** stands for one row whose words take one
  line each (`RowPlaceholder`, internal): 92px from `md` (three 18px lines
  in Musubi) and 144px below it, where the 40px actions sit under the words.
  A `tagged` row, which ends in a tag (`SessionsView`'s "This device"), is 126px
  below `md`, where the 22px tag sits under the words.
  `Skeleton` takes its height inline, so each width draws its own block. A
  row whose name wraps is taller than its placeholder. The heights hold in
  Musubi's type mapping only: a host whose `--ui-text-*` steps carry other
  leading draws rows of another height, and its placeholder would jump.
  Musubi's own `ResponsiveSkeleton` draws a block per width the same way;
  #2261 gives `Skeleton` a phone height so neither has to.
- **`ChangeEmailForm`** is the same `flex-col gap-3` column: its heading, then
  one phase at a time. The email phase is a `Field` over a full-width
  Button, 40px tall below `md` (`max-md:h-10`); the wait is `CheckEmailView`;
  the step-up phase opens `StepUpDialog`'s sheet; finishing and done are a
  single line each in the secondary ink, the done line naming the address as
  the wait does (full ink at 500, `wrap-anywhere`, `translate="no"`).
- **`CheckEmailView`** is a `flex-col gap-4` column for a step inside a dialog:
  its `h3`; the sentence in its live region, with any error line 8px under
  it (`flex-col gap-2`); the line about opening the link; when there is one, the number over its caption
  (`flex-col gap-1`), unboxed; where the host passes `linkLimit`, the
  request's limit, from the first moment; for sign-up and recovery, once the
  first wait ends, the junk-mail line; then Resend and "Start again" as
  full-width `ghost` `sm` Buttons, 40px tall below `md` (`max-md:h-10`).
  While Resend counts down, its label holds the wait's fill (§12): the
  button's whole box (`inset-0`) in `bg-ui-surface-sunk`, the ghost button's
  own hover fill, its leading edge a 2px line in `border-ui-ink-tertiary`,
  under the label (`-z-10` in the button's own stacking context, `isolate`)
  and clipped to its corners (`overflow-clip`), placed against the button
  (`relative`). It sits inside the label, out of the row's flow, so the
  button keeps one child, its height and the label's one line; the label's
  words are drawn over it.
  The junk-mail line arrives above the buttons, not under them: in a sheet
  anchored to the bottom the buttons stay put, and in a frame that grows
  downward a tap aimed at Resend as it unlocks lands on the line, never on
  "Start again".
- **`ConfirmLinkPage`** is a shared `Card` (`padding="lg"`) holding a
  `flex-col gap-6` column for a bare route; the host draws the `<main>` around
  it. Its `h1` and sentences (`gap-2`); then, while it asks, a `<fieldset>`
  whose `<legend>` is the instruction, then the lockout rule as the
  fieldset's description (`aria-describedby`), 6px under the legend and 8px
  over the numbers, as a Field's hint sits nearer what it names, and above
  them so it is read before a pick (with no rule, the legend sits 8px over
  the numbers), then the numbers in one column at every width
  as full-width `outline` Buttons 48px tall (`h-12`), and under them "I didn't
  ask for this" as a full-width `ghost` `sm` Button, 44px below `md`
  (`max-md:h-11`); then the line about the number picked, the slow line and
  the error `Notice`; then Try again or Continue, full-width default `lg`
  Buttons, 44px below `md`. With `typeNumber`, the numbers give way to a
  `Field` with a plain label 6px above one `Input` (`size="touch"`,
  `face="code"`, `fill="ink"`) and the lockout rule as its hint under it,
  then a full-width default `lg` Confirm, 44px
  below `md`, above the decline.
  Left-aligned.
- **The banner** (`SecurityEventsBanner`) is one `rounded-ui-md` box with
  the warn border and wash and 12px inside: each event as a headline and a
  meta line, a footer line, and Acknowledge (`outline`, `sm`, 40px tall below
  `md`, `max-md:h-10`) at the right. The footer is two lines in the meta
  lines' type (`text-ui-xs`, the secondary ink); a link in the first is
  `buttonVariants` `link` at `inline`, in the same tab.
  It is the one message box the package draws by hand: `Notice tone="warn"`
  would paint the words warn too, and Musubi keeps them in its ink
  (`musubi/social/DESIGN.md` §Status colours).
- **Step-up** (`StepUpDialog`) is `@shared/ui`'s `Dialog` with
  `DialogContent presentation="sheet"` (§8): a bottom sheet as wide as the
  screen below `md`, a centred card capped at 384px (`md:max-w-sm`) from `md`,
  the default cap of Musubi's dialogs (`ResponsiveDialogContent`'s
  `width="sm"`). Its `AuthHeader` holds the title alone, centred, breaking
  anywhere (`wrap-anywhere`), since it may carry a passkey's name of up to 64
  characters with no space. Under it, a `ViewStep` as the sign-in views'
  dialog steps are: the body holds the one line (the warning, or else the
  reason), the error line, then the other factors as a `flex-col gap-2`
  column of full-width `outline` Buttons, or the step (the emailed link's
  wait, the code boxes), then "Use another method", a standalone link
  centred at the body's foot (§5); the footer holds Cancel and the step's
  one action. Its code boxes take the body's column: 288px at a 320px
  viewport, so each box is at least 40px (`musubi/social/DESIGN.md`
  §Responsive layout, Code boxes). Every button is 40px tall below `md`
  (`max-md:h-10`).
- **`AuthHeader`** is the title row of a sign-in or create-account view,
  and of every dialog the package draws; `SignIn` and `Register` each draw
  exactly one. In a dialog (`host="dialog"`) it is a `DialogHeader` — 16px
  padding, stuck to the top of the dialog as its body scrolls, with no line
  under it and a 16px fade there once the body has passed under it (a
  hairline in a browser that cannot read a scroll timeline) — holding the
  `DialogTitle` alone, centred
  (`justify-center`, `text-center`), its lines centred as it wraps; the
  dialog's Cancel is its footer's, never the header's ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2045#issuecomment-6843934504),
  2026-11-13: "cancel in footer", "consistent across the board"). On a page
  (`host="page"`, `/authorize`) it is a row with no padding or rule (`flex
  items-center justify-between gap-3`), and the view sets the space below
  it. The title comes first and wraps; Cancel, when the page gives one, sits
  at the row's end, `ghost`, `sm`, 40px tall below `md` (`max-md:h-10`), and
  never shrinks. A
  dialog holds one `AuthHeader` at a time: the dialog gives every `DialogTitle`
  in it the same id, so with two mounted, the dialog loses its name
  when either goes. A view whose title changes (`SignIn`'s "Recover your
  account") passes the new `title` to the header it has, and a step inside a
  view mounts no second one.
- **A dialog a view opens itself** — `RecoveryCodesView`'s "Generate a new
  set?" and "Leave without saving your codes?" — uses `@shared/ui`'s
  `DialogContent` with `presentation="sheet"`, capped at 384px from `md`
  (`md:max-w-sm`) as the step-up sheet is: a bottom sheet below `md`, a
  centred card from it. It has an `AuthHeader`, its title centred, then a
  dialog `ViewStep`: the body and a footer with Cancel first, then the commit
  ("Generate new set", "Leave"). Cancel is described by the body's line
  (`cancelDescribedBy`), since the sheet opens on it.
- **`CreateProfileForm`** is drawn in its host's sheet, never in one of this
  package's: Musubi's "Create a new profile" (`CreateProfileSheet`), which
  the account menu, Settings' profiles and `ProfileOnboarding`'s card all
  open. The form draws its own dialog step, Cancel first and then "Create
  profile". While its create request runs it tells the host through
  `onBusyChange`, and the host's sheet refuses Escape, a press outside and a
  drag down, as the form's Cancel is disabled then. Success closes it all the
  same.
  Every dismiss button in a dialog is `secondary`, so it reads as a way out
  beside the commit and not as a second commit ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2034#issuecomment-6680062893), 2026-11-06).
  A Cancel inside a view that closes no dialog (rename, `TotpView`'s
  enrolment) stays `ghost`.
- **`ProfileOnboarding`** is a `Card` titled "Add another profile". Its
  dismiss is `DismissButton`; "Create profile" is `sm`, 40px tall below `md`
  (`max-md:h-10`), and calls the host's `onCreate`.
- **`DismissButton`** is a `ghost` icon Button drawing a 14px cross, an
  inline SVG and never a font glyph, 28px square from `md` and 40px below,
  named "Dismiss". `ProfileOnboarding` draws it, and so does Musubi's
  recovery-codes prompt, so the two prompts keep one cross and one target.
  `tests/no-glyph-icons.test.ts` fails on a glyph used as an icon anywhere in
  `src/`.

## 5. Parts

The `@shared/ui` parts each view imports, and the Button variants it uses
besides the default:

| View                                                                                  | Parts                                                                                                                                     | Button variants                                                                                                               |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `SignIn`                                                                              | Button, Field, Input, Notice, NoticeAction; `AuthHeader`, `ViewStep`, `NoPasskeyHelp`                                                     | `secondary` (a dialog's Cancel; "Use a recovery code instead" on a page), `link`, `link` at `inline` (`SwitchLine`)           |
| `Register`                                                                            | Button, Field, InfoPopover, Input, Label, Notice, UsernameInput; `AuthHeader`, `ViewStep`, `NoPasskeyHelp`; `CheckEmailView` for the wait | `secondary` (a dialog's Cancel), `link` at `inline` (the agreement line's two `<a>`s, through `buttonVariants`; `SwitchLine`) |
| `RecoveryLoginForm`                                                                   | Button, Field, Input, Notice, OtpInput; `ViewStep`, `NoPasskeyHelp`; `CheckEmailView` for the emailed link's wait                         | `outline`, `secondary` (a dialog's Cancel), `link`                                                                            |
| `StepUpDialog`                                                                        | Button, Dialog, Notice, OtpInput; `AuthHeader`, `ViewStep`; `CheckEmailView` for the emailed link's wait                                  | `outline`, `secondary`, `link`                                                                                                |
| `AuthHeader`                                                                          | Button, Dialog (`DialogHeader`, `DialogTitle`)                                                                                            | `ghost` (Cancel on a page, where it switches views and dismisses nothing)                                                     |
| `ViewStep`, `StepLink`, `SwitchLine`, `NoPasskeyHelp` (`src/ViewParts.tsx`, internal) | Button, Notice; `DialogActions`                                                                                                           | `link`; `link` at `inline` (`SwitchLine`)                                                                                     |
| `DialogActions` (`src/DialogActions.tsx`, exported for the host's own dialogs)        | Button, Dialog (`DialogFooter`)                                                                                                           | `secondary` (a dialog's Cancel, as every dialog's dismiss button)                                                             |
| `PasskeysView`                                                                        | Button, Card, Input, Notice, NoticeAction (through `LoadFailed`), Skeleton                                                                                                     | `outline`, `ghost`                                                                                                            |
| `TotpView`                                                                            | Button, Card, CopyGlyph, Field, Input, Notice, NoticeAction (through `LoadFailed`), OtpInput, QrCode, Skeleton                                                                 | `outline`, `ghost`                                                                                                            |
| `RecoveryCodesView`                                                                   | Button, Card, Checkbox, CopyGlyph, Dialog (two sheets), Notice, NoticeAction (through `LoadFailed`), Skeleton; `AuthHeader`, `ViewStep`, `LoadFailed`                          | `outline` (Copy, "Download .txt"), `secondary` (Generate once a set may exist; a dialog's Cancel)                             |
| `SessionsView`                                                                        | Button, Card, Chip, Dialog, `DialogDescription`, Notice, NoticeAction (through `LoadFailed`), Skeleton; `AuthHeader`, `ViewStep`, `LoadFailed`                                                                                                            | `outline`, `destructive` (the sheet's "Sign out everywhere else"), `secondary` (the sheet's Cancel) |
| `SecurityEventsBanner`                                                                | Button, Notice                                                                                                                            | `outline`; `link` at `inline` (through `buttonVariants`, the footer's link) |
| `ChangeEmailForm`                                                                     | Button, Field, Input, Notice; `CheckEmailView` for the new address's link, `StepUpDialog`                                                 | —                                                                                                                             |
| `CheckEmailView`                                                                      | Button, Notice                                                                                                                            | `ghost`                                                                                                                       |
| `ConfirmLinkPage`                                                                     | Button, Card, Field, Input, Notice                                                                                                        | `outline`, `ghost`                                                                                                            |
| `CreateProfileForm`                                                                   | Button, Field, Input, Notice, UsernameInput; `ViewStep`                                                                                   | `secondary`                                                                                                                   |
| `ProfileOnboarding`                                                                   | Button, Card; `DismissButton`                                                                                                             | —                                                                                                                             |
| `DismissButton`                                                                       | Button                                                                                                                                    | `ghost`                                                                                                                       |
| `TurnstileWidget`                                                                     | Notice, NoticeAction (through `LoadFailed`)                                                                                                            | —                                                                                                                             |

**Drawn by hand.** Besides those parts, the views draw these controls
themselves:

- `LoadFailed` (`src/LoadFailed.tsx`, exported as `./LoadFailed`, which
  Musubi's shell draws for its profile list) is the failed-load line (§7).
  Its Try again, and `SignIn`'s "Lost your passkey?", are `@shared/ui`'s
  `NoticeAction`: the line's ink, underlined at rest, 500, Button's focus ring
  (§9). `retrying` takes Try again away while a retry is out; a Try again
  pressed with focus on it leaves focus on the line meanwhile and gets it back
  if the retry fails.
- A `<details>` disclosure, "Signing in somewhere new?", under the list in
  `PasskeysView`; its `<summary>` takes Button's ring (§9), and below `md`
  12px above and below its words make it a 42px target (`max-md:py-3`). `@cire/ui`'s
  `Disclosure` would draw it once it moves into `@shared/ui` (#2262).
- The `SecurityEventsBanner` box (§4).
- `CheckEmailView`'s wait fill behind Resend's label (§4, §12). No shared
  part draws a countdown inside a `Button`; `@shared/ui`'s `Meter` is a
  `progressbar` with a track and a name, which a screen reader would read
  beside the label's own seconds.

**Links.** A link standing alone is Button's `link` at `sm` (`StepLink`):
`text-ui-sm` (13px in Musubi) at 500 in the accent ink, a 32px box with 12px
sides, underlined only under the pointer, centred (`self-center`) so no
column edge sits 12px off its words. Each is a way back inside a view, never
the dialog's Cancel. In a dialog it sits at the foot of the step's body,
above the footer, 40px tall below `md` as every button in a sheet is; on a
page, centred under the step's action. They are "Lost your passkey?" (under
`SignIn`'s field in a dialog, under Continue on a page), "Use another method"
on the step-up's emailed-link wait and code step, and `RecoveryLoginForm`'s
"Back to sign in", "Back" and, after a failed enrolment, "Start again".
`@shared/ui`'s `NoticeAction` is the action that ends an error line, passed
as the `Notice`'s `action` so it sits outside the line's alert, which an open
dialog leaves operable (`wiki/shared/component-library.md` §Notice). A link inside a sentence is an `<a>` wearing
`buttonVariants({ variant: "link", size: "inline" })`: `Register`'s "Terms of
Service" and "Privacy Notice", in the agreement line on its details step, each
to the address the host passes in `legal`, each opening a tab of its own
(`target="_blank"`, `rel="noopener noreferrer"`) so the form keeps what was
typed. `SecurityEventsBanner`'s "your security settings" is the same-tab case
of it: it goes to the host's `securityHref`, a page of the host's own, so it
opens no tab. Musubi's rules for all three are `musubi/social/DESIGN.md`
§Links.

**The way across.** The sentence that leads from one view of the pair to the
other — `SignIn`'s "No account yet? Create one", `Register`'s "Already have an
account? Sign in" — is `SwitchLine` (`src/ViewParts.tsx`, internal): body copy
(§3) centred at the foot of the step's body, below "Lost your passkey?" in
`SignIn`, its last words Button's `link` at `inline`, underlined at rest as a
link inside a sentence is, and a `<button>`, since it changes the view rather
than the page. Each shows only where the host passes the prop that goes there
(`onCreateAccount`, `onSignIn`); `/authorize` already crosses through its own
"Create one" line and `Register`'s "Sign in instead", so it passes neither.

**Where passkeys cannot be used.** `NoPasskeyHelp` (`src/ViewParts.tsx`,
internal) is what a browser that cannot use passkeys is told, in each of the
three places it would meet one: `SignIn`, `Register` and `RecoveryLoginForm`'s
chooser. The view's own lead sits in an info `Notice` (§2), then "You can:"
and three ways forward as body copy (§3): "If this page opened inside another
app, open it in your browser instead.", "Update this browser, then reload this
page." and "Try again on another phone or computer.", each wrapped line
hanging under its text (`list-disc pl-5`). Plain words, no API name, and
nothing that needs the support the browser lacks: a
phone's QR code and a plugged-in security key both run through the same
WebAuthn API, so neither is offered.

## 6. States per view

Each state is named from the view's own code, with the copy it shows.

**A wait.** A button that starts a call shows the wait as Button's `busy`: the
label in brackets below, ending in "…", the 20px orb before it, focus kept,
every press and Enter refused (`musubi/social/DESIGN.md` §Busy buttons). Only
the button that started the call is busy; the view's other actions, its
Cancel, Back and links among them, are `disabled` meanwhile, so nothing leaves
the view while a call it started is in flight. Each button's other reasons to be `disabled` apply
only while it is not busy. Each handler also returns early while its own call
runs. Buttons named here with no label in brackets show no wait.

**Cancel.** In a dialog Cancel is the footer's, first, on every step but a
done line; on a page it is `AuthHeader`'s, at the title row's end, when the
host passes `onCancel`. Either way it is `disabled` while a call the view
started runs, as above, and calls `onCancel` (the dialog's `onDismiss` in
`RecoveryLoginForm`) and closes nothing itself; in a dialog, Escape and a
press outside reach the host's `onOpenChange` instead, which runs the same
handler only if the host routes it there. A Resend is not such a call: on an
emailed link's wait, in `RecoveryLoginForm` as on the step-up sheet (§8), every
way out stays open while it runs, since leaving ends the wait on this side.
`Register`'s wait holds Cancel while its Resend runs. However
`RecoveryLoginForm` goes while it waits on an emailed link (Cancel, or the
host's Escape, press outside or drag closing the dialog), the wait goes with
it, here and in the tab's storage, so the next sign-in in that tab never
shows someone's address and number again; a reload runs no cleanup, so its
wait still resumes.

**Cancel with a recovery session held.** From the moment `RecoveryLoginForm`
holds a restricted recovery session (the enrolment step) until it lets go,
leaving would lose a session the person has just proved they own, and the
emailed link or authenticator code that got it. So Cancel asks first: the
step gives way to the question "Leave without a passkey?", with the line
"To get back in, you'll need to prove it's you again.", and the footer
Cancel, "Leave". Cancel there goes back to the enrolment step; "Leave" lets
the session go, stops its renewals and calls `onDismiss`, the question still
on screen as the sheet leaves, so its height does not jump mid-slide. "Start
again" after a failed enrolment lets it go the same way. Each, like the timed-out step and the form unmounting, also ends the session on the server by its own token (`POST /login/recovery/end`, `RecoveryClient.endRecoverySession`), never by the cookie; a call that fails leaves it to lapse at its deadline. Neither posts
`/logout`, which ends whatever session the browser's one cookie names, by then
possibly another tab's sign-in (`@osn/client`'s `endSession` refuses it for
the same reason).
The view tells its host through `onHoldChange` (§1), once as the session is
held and once as it goes, never on a renewal: a dialog host refuses Escape, a
press outside and a drag (`dismissible={false}`) and runs `hold.cancel`, the
footer's Cancel, from Escape and a press outside, so they ask as Cancel does
and, on the question, go back; a drag gives on the sheet's rubber band, since
it cannot ask mid-gesture. A focus moving outside asks nothing. On a page,
`SignIn`'s title-row Cancel hides meanwhile, and Musubi's `/authorize` hides
its "No account yet? Create one" (`musubi/social/src/components/AuthorizeSignIn.tsx`).
Cancel and its handler do nothing while the passkey call runs.

**`AuthHeader`** — the title the view passes; on a page, Cancel when the host
passes `onCancel` and none otherwise.

**`SignIn`** — title "Sign in to {productName}", or "Recover your account"
in the recovery view, through its one `AuthHeader`; Cancel in a dialog's
footer, or on a page when the host passes `onCancel` (disabled while the
passkey call runs).

| State        | What shows                                                                                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Passkey form | "Email or @handle" (with the hint "Account scheduled for deletion? Sign in with its email address."), the Turnstile challenge when a site key is set, "Lost your passkey?", "No account yet? Create one" when the host passes `onCreateAccount`, Continue ("Verifying…" while busy) — in a dialog the links sit in the body and Continue in the footer; on a page the links sit under Continue |
| No WebAuthn  | `NoPasskeyHelp` (§5) with the lead "You sign in to {productName} with a passkey, and this browser can't use one."; "Use a recovery code instead" (the footer's commit in a dialog, `secondary` on a page)                                                                                                    |
| Recovery     | `RecoveryLoginForm`                                                                                                                                                                                                                                                                                          |
| Signed in    | "You're all set."                                                                                                                                                                                                                                                                                            |

While the passkey form shows, a discoverable-credential sign-in runs in the
background where the browser offers passkey autofill. Passive dismissal
(`AbortError`, `NotAllowedError`) stays silent; any failure after the person
chooses a credential surfaces as the sign-in error alert.

**`Register`** — heading "Create your {productName} account".

| State       | What shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No WebAuthn | `NoPasskeyHelp` (§5) with the lead "You need a passkey to create a {productName} account, and this browser can't use one."; Cancel alone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Details     | Email (with an "i" popover, "What this address is used for"; "Please enter a valid email address" once the field is left with an address that is not one), Handle (`UsernameInput`: checking, available, taken, "Use 30 characters or fewer." past 30; with the standing hint "Up to 30 lowercase letters, numbers and underscores. Capitals become lowercase as you type, and anything else is left out.", so the lowercasing and the characters left out are never silent), Date of birth with the hint "You must be 13 or older to create an account." (or, once a date is in, "That date is in the future. Enter your date of birth.", "Check the year. That date is more than 120 years ago." or "{productName} is for users 13 and older"; the field's own `min` and `max` are the same range, today back to 120 years ago, on the person's calendar), Display name (optional), the Turnstile challenge, the agreement line "By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice." (both linked, §5; body copy, §3; the send's description, so a screen reader hears it on the button), the error line, "Send verification link" ("Sending…"), and "Already have an account? Sign in" when the host passes `onSignIn`. After a rate limit Send is disabled for a minute, its label "Try again in {n}s" in tabular figures counting down beside the map's "Too many attempts. Wait a while, then try again." (§7, §9). The two links stay live while the send runs: each opens its own tab, so neither leaves the view. When a wait ended because someone took the handle, "That handle was taken while you waited. Choose another." under the handle, which takes focus. What was typed is kept in the tab as it is typed (`osn.signup.draft`; the date only once it is accepted), so a closed dialog or a reload comes back to it, the handle checked again |
| Verify      | `CheckEmailView` for sign-up: the address, the request's number, the junk-mail line naming `productName` once Resend unlocks, Resend ("Sending…") and "Start again" (back to Details with the fields kept, from the first moment). After the link's reader declines or picks a wrong number the view keeps waiting, as for an address nobody was mailed, and the link's page sends the person back here to "Start again". Its error line is the copy map's sentence for a failed Resend, or "We've sent all the links we can for this sign-up. Use the newest one, or go back and start again." once the request has sent every link it may; once the link expires, "Send a new link" goes back to Details with the fields kept                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Passkey     | "Add a passkey or security key so you can sign back in as @{handle}. This is required to finish creating your account.", the handle the server made the account under, at the ink's 500 (a poll already out when "Start again" was pressed can still make the account under the first handle, and this is where the person learns which); the enrolment's error line; "Add a passkey" ("Waiting for your passkey…"). Once the passkey is in and signing in failed in a way a retry may mend, the line "Your passkey is added, but we couldn't sign you in. Try again." and the action "Try again" ("Signing in…"), which only signs in. The step comes back after a closed dialog, a reload or a closed tab while the account's 15-minute session lasts (`osn.signup.enrolling`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Ran out     | A step heading, "This sign-up ran out of time" (§3), over the line "Your account is saved, but it has no passkey yet. Sign in, choose “Lost your passkey?”, and confirm your email to add one."; "Sign in", the step's one action. The heading takes focus as the end appears. Shown when the session behind the passkey step has ended, or the browser's cookie answers for another account. Never the details again: their address has an account                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Added       | A step heading, "Passkey added", over the line "You're not signed in yet. Sign in with your new passkey to finish." (`PASSKEY_ADDED_HEADING` and `PASSKEY_ADDED_LINE` in `src/ViewParts.tsx`, `RecoveryLoginForm`'s words for the same moment); "Sign in with your new passkey", the action `RecoveryLoginForm`'s `enrolled` step uses for the same meaning. The heading takes focus as the end appears. Shown when the passkey is in and the browser holds no session for the account (it lapsed, or another tab renewed it away)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Done        | "You're all set. Loading {productName}…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**`RecoveryLoginForm`**

| State           | What shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose          | "Pick how you'd like to prove this account is yours."; where the browser can add a passkey and the host passed both enrolment props, "Use your authenticator app" and "Use a recovery code" (`outline`) over "Email me a link", the step's action; otherwise "Use a recovery code" is the action, with, in a browser that cannot use passkeys, `NoPasskeyHelp` (§5) leading "Getting back in by email or authenticator app ends with adding a passkey, and this browser can't add one."; "Back to sign in"                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Recovery code   | "Email or @handle", "Recovery code" (the `code` face, `autocapitalize="none"`, `spellcheck="false"`), the Turnstile challenge; "Sign in with recovery code" ("Signing in…"); Back. A refused code (§7) empties the code field and puts focus there; the identifier stays                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Email, identify | "We'll send a link to the address on the account. Open it on any device to get back in here."; "Email address on the account", the Turnstile challenge; "Send the link" ("Sending…"); Back                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Email, waiting  | `CheckEmailView` for recovery: "If {address} has an account, a link is on its way.", the request's number, the junk-mail line naming the `productName` `SignIn` passes, once Resend unlocks, Resend after 120 seconds, "Start again" (back to the address, kept, from the first moment; after a decline or a wrong number the view keeps waiting, as for an address with no account); Back. Its error line says "We've sent all the links we can for this request. Use the newest one, or go back and start again." or "We couldn't send a new link just now. Try again in a moment."; and from the first moment the standing line "We can send up to 3 links for this request." (`linkLimit`, `LINK_SENDS_PER_REQUEST` in `src/link-lockout.ts`, osn-api's `EMAIL_LINK_MAX_SENDS`, the same for every address); once the link expires, "Send a new link" goes back to the address. A reload of the tab returns here, and `SignIn` opens on its recovery view |
| Authenticator   | "Email or @handle", "Code from your authenticator app" and the code boxes, the Turnstile challenge; Continue ("Checking…"); Back. A refused code, or one that got no answer, empties the boxes and puts focus in box 1; the identifier stays                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Enrol           | "Add a passkey to get back in", what a recovery session is; "Add a passkey" ("Waiting for your passkey…", "Try again" after an error), "Start again" after an error; Cancel asks first (above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Leave?          | "Leave without a passkey?", "To get back in, you'll need to prove it's you again."; Cancel (back to Enrol, its line kept), "Leave"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Enrolled        | "Passkey added", "You're not signed in yet. Sign in with your new passkey to finish." (`Register`'s words for the same moment); "Sign in with your new passkey", which opens sign-in with the identifier the session was granted for filled in (the address on the emailed link, or the "Email or @handle" sent with the authenticator code, as sent)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Expired         | "That recovery session timed out"; "Start again"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

**`StepUpDialog`** — §8.

**A first load.** Each Settings panel shows `@shared/ui`'s `Skeleton` in place
of what it loads, never a "Loading…" line: one row's block for each row its
host's read last landed in `PasskeysView` and `SessionsView` (one when none
is known; every account has a passkey and a session), one for
`TotpView`'s set-up row, a line's for `RecoveryCodesView`'s count. The region
that holds the block and what replaces it carries `aria-busy` while the read
is out: the list's place in `PasskeysView` and `SessionsView`, the count's in
`RecoveryCodesView`, the status row's in `TotpView` (drawn only while it
holds something, so an account with no app set up gets no empty slot).
`PasskeysView` and `SessionsView` draw one block for each row the host's read last landed
(`SettingsRead.rows`), one when none is known. `SessionsView` draws each by
kind (`SettingsRead.rowKinds`): this device's row ends in a tag, so its block
is the tagged one (§4), and with no kinds known the first is tagged, since
this device is on every list.

`PasskeysView`, `TotpView`, `RecoveryCodesView` and `SessionsView` read through a
`SettingsRead` (`src/settings-read.ts`): the host's, when it passes `read`
(Musubi's page cache, which draws what it last had at once and reads it again
behind it), or their own. It is plain signals, so a read never suspends to a host's
`<Loading>` boundary (an async read still out, read in a component, suspends
to its nearest boundary; Musubi's Settings would show its own fallback for the
whole tab) and never throws a failed read. A read behind rows already shown changes
nothing on screen. After a write, no view shows a row the write may have
changed: a rename or a removal writes its outcome at once (the new name, the
row gone); a write the server refused keeps what was shown; anything else —
an added passkey, an authenticator added or removed, a new set of recovery
codes, a write with no answer — forgets what was shown and draws the
first-load block until the read again lands, so the old set's count, for one,
is never shown again. An action that acts on what a read shows — Remove and
Save in `PasskeysView`, Add and Remove in `TotpView`, Generate in
`RecoveryCodesView` — is busy from its press ("Checking…") while a read is
out, every other action in the view disabled with it, as a step-up disables
them; it then acts only on what the read answers, or does nothing when the
row is gone. While it waits a busy Remove is named "Checking {name}", its
visible words in its name, and a rename's field and Cancel are held with
Save. When the read has taken away what the press was for, the panel says so
in its error line ("That passkey is no longer on your account.", "An
authenticator app is already set up.", "That authenticator app is no longer
set up.") and its heading takes focus, so focus never falls to `<body>` with
the button. A Remove whose read finds its passkey still there and the only
one opens nothing: its Remove is disabled now, and focus goes to the line
under the list that says why. `PasskeysView` keeps each row's element across a read, by id, so
a pressed action keeps focus. `SessionsView` keeps each row's element across a
read, by id, as `PasskeysView` does, and a device's Sign out acts at once,
busy "Signing out…", on the handle the row was drawn with, even while the list
is read again: a session's id changes each time its device renews, and a
Sign out already pressed must still reach it. `StepUpDialog` reads its `GET /totp/status` by `state`, so opening a
step-up never swaps its host for the host's fallback.

**`PasskeysView`** — heading "Passkeys" with "Add a passkey". States:

- **Loading** — a row's placeholder for each passkey last landed, one when
  none is known.
- **Failed to load** — "Your passkeys didn't load." (§7).
- **None** — "You don't have any passkeys yet." (§4).
- **The list** — each row the passkey's name ("(synced)" after it when backed
  up), "Added {day}", then "Last used {when}" or "Never used", and Rename and
  Remove, named for a screen reader by the passkey ("Rename Work laptop",
  "Remove Work laptop"). A passkey added before the server named new ones
  reads "Synced passkey" or "Device passkey". The day is in the reader's
  locale ("Nov 14, 2023", "14 Nov 2023"); "{when}" is "today", "yesterday",
  "3 days ago", "2 weeks ago", "5 months ago" or "1 year ago", in English as
  the line around it is, counted in the reader's calendar days, a time ahead
  of the reader's clock read as today. No date shows a time of day.
- **One passkey** — its Remove disabled and described by "You can't remove
  your last passkey." (§4).
- **A row being renamed** — a field filled with the name the row shows (an
  unnamed passkey's "Synced passkey" too), Save and Cancel where Rename and
  Remove sit. Enter saves and Escape cancels, neither while Save waits on a
  read; an Enter that ends an input method's composition only commits it; a
  save with the name unchanged closes the field with no step-up.
- **A removal** — opens the step-up sheet titled "Remove {name}?" (§8).
- **A step-up in progress** — every row's actions disabled.

An add, a rename and a removal each end in a success toast (§7). Under the
list, the line about the last passkey, then a "Signing in somewhere new?"
disclosure.

A new passkey's name is the server's until its owner renames it
(`defaultPasskeyLabel`, `@osn/api`): the kind of an authenticator off the
device ("Security key", or "Phone or tablet" for a phone used over QR), else
the browser and system that added it ("Safari on iOS"), else "Passkey", with
the account's next free number when it already holds that name ("Chrome on
Windows #2"). So two passkeys never share a name the server gave them.

**`TotpView`** — heading "Authenticator app", then "A six-digit code from an
app on your phone. …". States: loading (a row's placeholder); failed to load ("Your authenticator
app didn't load.", §7); none set up ("Add an authenticator
app" under the intro below `md`, in the header from it, §4); set up (the
app's name, or "Authenticator app" when unnamed, "Added {day}" and "Last used
{when}" or "Never used", in the passkey rows' words, and no "Added" line when
the status gives no day, which the server never sends for an app set up;
Remove, named "Remove {name}"); a removal,
which opens the step-up sheet titled "Remove {name}?" (§8); setting up ("Scan this with your authenticator app", the QR code,
"Or enter this setup key by hand", the key in fours, Copy, "Name this device
(optional)", "Code from the app", Confirm ("Checking…"), Cancel); copied
("Copied" beside Copy for two seconds, `COPIED_MS`, then gone; Copy stays
enabled, and a second press says it again); copy refused (the line, §7, and
no "Copied"); a name that holds the key (the line under the name field, §7,
and nothing sent); a step-up in progress. "Copied" and a refused line go with
the setup panel: none of either shows on the next one.

**`RecoveryCodesView`** — heading "Recovery codes", then the intro "A
recovery code gets you back in without your passkey, your email or another
device. Each code works once, and a new set replaces the old one." States:
first load (a line's placeholder, and the button reads "Checking…"); status
unread (`LoadFailed`: "Your recovery codes didn't load.", the map's sentence
where it adds one, and Try again; generating still works, and asks first,
since an unread count may hide codes); no codes (a warn `Notice`, "You don't
have any recovery codes yet."); codes held ("{active} of {total} codes unused
· created {date}"); running low, one to three left (the count, then a warn
`Notice`, "You're running low on recovery codes. Generate a new set before
they run out."); every code used, none of a set left (the count, then "You've
used every recovery code. Generate a new set to keep this way back in."); the
button "Generate recovery codes" or "Generate new codes" ("Generating…"); new
codes on screen ("Save these codes somewhere safe. You will not see them
again.", the codes, Copy, "Download .txt", "I've saved these codes somewhere
safe.", Done); copied ("Copied" in the live region under the copy row for two
seconds, `COPIED_MS`, then gone; Copy stays enabled, and a second press says
it again); copy refused (the line below, §7, and no "Copied"); the confirm
dialog before a new set replaces the old ("Generate a new set?", Cancel,
"Generate new set"); the question before leaving new codes unsaved ("Leave
without saving your codes?", "You won't see these codes again, and any codes
you had before have stopped working. To have codes you can use, you'd need to
generate a new set.", Cancel, "Leave"); a step-up in progress. Its buttons —
Generate, Copy, "Download .txt", Done — are 40px tall below `md`
(`max-md:h-10`). The threshold, three, is `LOW_CODES`.

**Leaving new codes unsaved.** New codes on screen are the only copy anywhere,
and the set they replaced is already revoked. Unsaved means on screen with
"I've saved these" unticked, or on their way: from the moment Generate's
request leaves, since the server may mint the set and revoke the old one
whether or not the page is still there to show it. The view guards a
reload or a closed tab itself (`beforeunload`, the browser's own prompt,
listened for only while codes are unsaved, so the page stays fit for the
back/forward cache the rest of the time). Every in-app move is the host's,
since only the host has the router: the view reports `UnsavedCodes` through
`onUnsavedChange`, on a change only (never as it mounts), and `null` as it
goes only when its own report stands. `askToLeave()` with the codes on their
way waits for them, and resolves `true` without asking if none come; then it
opens the question, and resolves `true` on Leave once the sheet has left
(§12) and `false` on Cancel, Escape, a press outside or a drag down. Asked
again while it waits, while the question is open or while the sheet leaves,
it resolves `false` at once, so the host refuses the second move rather than
running two; the view going while it asks answers `false`. Musubi's
`SettingsPage` runs it from the router's `useBeforeLeave` for a link, a
Settings tab, Back and Forward, and on `true` runs the move again
(`musubi/social/src/pages/SettingsPage.tsx`). Signing out,
or the session ending, unmounts the view with no move, so nothing asks; the
codes stay valid on the server.

**`SecurityEventsBanner`** — renders nothing until there is an unacknowledged
event, and nothing if the list cannot be read. With events: one headline per
event, with a headline of its own for each of the 22 kinds the client lists
("A request to get back into your {productName} account was turned down" for
a declined recovery link, "A request to confirm a sensitive action on your
{productName} account was turned down" for a declined step-up link) and
"Something changed on your {productName} account" for any other kind, and its
time and device; a footer of two lines, "If this wasn't you, sign out the
devices you don't know and remove anything you didn't add, in [your security
settings]." (the link, to the host's `securityHref`, opens in the same tab;
with no `securityHref` the sentence ends after "didn't add" and links
nowhere) and "To put these away, choose Acknowledge and confirm it's you.";
Acknowledge, then a step-up. After an acknowledgement the list is read again:
what it holds stays on screen, and if that read fails, what was shown stays,
with the reason.

**`SessionsView`** — heading "Active sessions" with "Sign out everywhere else".
It reads its list through a `SettingsRead` (the host's, or its own).
States: loading (one placeholder per row the list last held, one when none is
known, each by kind, so this device's row holds a tagged one); failed to load
("Your sessions didn't load.", §7); the list, this device first with the tag
"This device" and no Sign out, then the rest in the server's order, each row
the device ("Unknown device" when unnamed), "Signed in {when}" then "Last
used {when}" or "Never used", Sign out, named "Sign out {device}" so it is
never one more "Sign out" beside the app's own. Unlike a factor's row, a
session's row keeps the time of day, since when a device was last used
matters more than when a passkey was ([the owner's call](https://github.com/englishstreetventures/osn/issues/2630#issuecomment-7299767015), 2026-12-01).
"{when}" is the passkey rows' days, then "at" and the time while they name
one day ("today at 3:04 PM", "yesterday at 9:12 AM", "6 days ago at 6:30
PM"), and the days alone from a week back ("2 weeks ago"), where a time would
name no day. The time is the reader's own clock ("15:04" in en-GB), never its
seconds; the words around it stay English. "Signed in" is when the device
signed in, which osn-api keeps across every renewal (`signedInAt`, [the
owner's call](https://github.com/englishstreetventures/osn/issues/2630#issuecomment-7300444539)); a list from an osn-api that sends none draws
"Last used" alone. A device's Sign out acts at once and asks nothing, busy "Signing
out…"; every other action is disabled while it runs. "Sign out everywhere
else" opens a confirm sheet, "Sign out every other device?", with the line
"Every other phone, computer and browser signed in to your account is signed
out, and has to sign in again. This device stays signed in."; Cancel, then a
`destructive` "Sign out everywhere else", busy "Signing out…", while which
Escape, a press outside and a drag down do not close the sheet. If the device
a Sign out ended turns out to be this one, the view calls `onSignedOutHere`.

**`ChangeEmailForm`** — heading "Change email". Phases: new email ("New email",
"Send a link" ("Sending…")); the wait (`CheckEmailView` for email change: "We
sent a link to {email}.", the request's number, Resend after 120 seconds,
"Start again" back to the address (after a decline or a wrong pick the view
keeps waiting, as for a taken address); its error line says "We've sent all
the links we can for this request. Use the newest one, or start again." or "We couldn't send a new link just now. Try again in a moment.";
once the link expires, "Send a new link" sends a new request to the same
address); step-up ("To change your email, confirm it's you."), once the link is
confirmed; finishing ("Changing your email…"); done ("Your email is now
{email}."). A failed complete goes back to the wait with the error line, and
its poll says whether to step up again or send a new link. Stepping up again
opens a new sheet, so the next complete carries a new step-up token, never
the one the failed complete spent. A tab that reloads comes back to the phase
it was in: the wait; or, once the new address is confirmed, the line "We've
confirmed {email}. Confirm it's you to finish changing your email." and its
"Confirm it's you", with the step-up sheet open over it when that sheet was
waiting on an emailed link (§8).

**`CheckEmailView`** — the wait after a flow emails a link. Where the host
gives no `email`, "your email address" stands for the address; sign-up says
"If that address isn't already registered, …" and recovery says "If that
address has an account, …".

| State                               | What shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Waiting                             | "Check your email"; "We sent a link to {email}." (sign-up: "If {email} isn't already registered, a link is on its way.", plus "Already have an account? Sign in" (`SwitchLine`) above Resend, outside the live region, when the host passes `onSignIn`, as `Register` does; without it, "Try signing in if you already have an account.", a line with no action; recovery: "If {email} has an account, a link is on its way."); the flow's line ("Open it on any device to finish signing up.", "… to get back into your account.", "… to confirm it's you.", "… to confirm your new address.") and "This page will update when you do."; the number and "Pick this number on the page the link opens." (recovery and step-up, whose pages ask the person to type it: "Type this number on the page the link opens.") when the host passes one; "We can send up to {linkLimit} links for this request." ("1 link" for one) when the host passes `linkLimit` (recovery), outside the live region, until the link expires; "Resend in {n}s", disabled, with the wait's fill behind the label emptying as the seconds fall (§12), then "Resend link"; "Start again" when the host passes `onChangeEmail`, from the first moment |
| Resend unlocked (sign-up, recovery) | As Waiting, and above Resend, from the moment the first wait ends and through every Resend after it: "Can't find it? Look in your junk or spam folder for an email about {productName}." ("Can't find it? Look in your junk or spam folder." with no `productName`). The same words whether or not the address has an account. Outside the live region, so it is never read out, and it moves no focus. It names what the email is about, not its sender: production mails from an address with no display name, and every link email's subject carries the product's name                                                                                                                                                                                                                                                                                                                                    |
| Sending                             | "Sending a new link…"; Resend busy, reading "Sending…"; "Start again" disabled; no error line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Sent again                          | "We sent a new link to {email}." (sign-up: "If {email} isn't already registered, a new link is on its way."; recovery: "If {email} has an account, a new link is on its way."), ending "Check the number again." when a number shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Error                               | The waiting copy, the number kept, and the host's `errorMessage` (or "Something went wrong. Try again in a moment.") under the sentence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Expired                             | "Your link has expired"; "Ask for a new link to {email}."; no flow line, no number and no junk-mail line; "Send a new link" as the default Button, at once                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

**`ConfirmLinkPage`** — the page an emailed link opens. "{address}" is the
host's `email`, or "this address". Each flow's sentence: sign-up "Confirming
lets the device that asked finish signing up with {address}."; recovery "…
back into your account. It also signs out every other device."; step-up "… go
ahead with something sensitive, such as adding a passkey or deleting the
account."; email change "Confirming sets {address} as the email of the account
that asked." Each flow's lockout rule, built from `LINK_LOCKOUT`
(`src/link-lockout.ts`, the numbers osn-api enforces): sign-up and email change
"After 3 wrong numbers in a day, links to this address stop for up to a day.";
recovery and step-up "After 5 wrong numbers in 15 minutes, links like this one
for this account stop for up to 15 minutes." Fixed copy, the same whatever
happened: it states the rule, never whether a number was wrong or a lockout
holds, so the waiting screen can keep answering as for an address nobody was
mailed. A host that cannot tell the flow — Musubi's card for a link whose id
names none — passes `showLockoutRule={false}`, and the page states no rule,
since each flow's differs.

| State                       | What shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ready                       | "Confirm this email"; the flow's sentence; "Only confirm if you asked for this. If you didn't, choose “I didn't ask for this” below." (step-up: "If you didn't, someone else may be signed in to your account. Choose … below, then sign out your other sessions."); "Pick the number shown on the screen where you started.", the flow's lockout rule under it, and the numbers; "I didn't ask for this"                                                                                                                                                                                                                                                                                                     |
| Ready, typed (`typeNumber`) | As Ready, but "Type the number shown on the screen where you started." labels one field for up to six digits, the flow's lockout rule its hint, and Confirm, disabled until the field holds one to six digits, comes before "I didn't ask for this"; Enter in the field does what Confirm does                                                                                                                                                                                                                                                                                                                                                                                                                |
| Confirming                  | The same; the control that started the call busy — the number tapped (its digits kept), Confirm ("Confirming…"), "I didn't ask for this" ("Cancelling…") or Try again ("Confirming…" or "Cancelling…", the same attempt again) — and every other one disabled (typed: the field too, still holding the entry); "You picked {n}. Confirming…" or "You typed {n}. Confirming…" after a number; after 10 seconds "This is taking longer than usual. Keep this page open."                                                                                                                                                                                                                                        |
| Error                       | The same, the numbers (typed: the field) disabled and Confirm gone, "I didn't ask for this" still open; "You picked {n}." or "You typed {n}." after a number; "We couldn't confirm this email just now." or "We couldn't cancel this just now."; Try again, which sends the same attempt, while the decline sends `null` as a new one                                                                                                                                                                                                                                                                                                                                                                         |
| Confirmed                   | "Confirmed"; "Go back to where you started to {finish}. You can close this page.", or "Continue to {finish}." and Continue when the host passes `onContinue`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Cancelled                   | "Cancelled"; "Nothing was confirmed. You can close this page. If you did ask for it, go back to where you started and choose Start again." (step-up: "Nothing was confirmed. Someone else may be signed in to your account, so sign out your other sessions.")                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Expired                     | "This link no longer works"; "It has expired or was already used. If you confirmed it already, go back to where you started and carry on. If not, go back to where you started and choose Start again." (step-up's ends "If not, go back and ask for a new link.", since its waiting screen learns of the refusal and offers one, and adds "If you didn't ask for this link, someone else may be signed in to your account, so sign out your other sessions." after the rule below). Then "A wrong number ends a link too." and the flow's lockout rule (none with `showLockoutRule={false}`), in the card and in what the page says aloud. The same for every refusal, a list the page cannot offer included |

**`CreateProfileForm`** — Handle (`UsernameInput`, with `Register`'s standing hint and its
"Use 30 characters or fewer." past 30, both from `src/handle-copy.ts`), "Display name (optional)",
"Create profile" ("Creating…"), Cancel when the host gives `onCancel`. A refusal reads the map's
sentence for a form of details, except a create past the account's cap, which reads "You've
reached this account's limit of profiles." with the handle not marked invalid.

**`ProfileOnboarding`** — shows only with a session, exactly one profile and
no earlier dismissal: the card "Add another profile", "Create profile", which
opens the host's sheet, and `DismissButton` when `dismissible`.

**`TurnstileWidget`** — renders nothing without a site key; with one, the
challenge in the host's theme (`theme`; `"auto"`, the device's, when the host
gives none). Turnstile fixes the theme when it draws, so a change of theme
draws an unsolved challenge again; a solved one keeps its theme and its token
until its next draw. When it cannot load — the script refused, a load still unfinished
after 15 seconds, or the challenge's own error — `LoadFailed`'s line: "Couldn't
load the verification challenge. A content blocker, a browser extension or a
network that blocks challenges.cloudflare.com can stop it. Turn the blocker
off for this site, or use another network.", then an optional host `alternative`
when a flow offers an unchallenged fallback (`SignIn`, `Register`, and all three
`RecoveryLoginForm` factor steps require the challenge and pass none), then
"Try again". Try again loads the script afresh where it failed and
renders the challenge again, with no wait of its own to show: the line goes,
and comes back, read out again, if the next attempt fails too. The host's
submit stays disabled until a token arrives.

## 7. Errors

**The sentence.** Every error a view shows comes from one of two helpers, and
never from the error itself: no `message`, no code, none of the browser's own
text (which in Chrome carries a URL).

- `describeAuthError(err, context?)` (`@osn/client`) — one sentence for a
  server answer or an ended session, read from the error's `status` and
  `code` and the form the person submitted: `code` (an emailed or app code),
  `recovery`, `details` (email, handle, date of birth), `passkey` or
  `new-passkey`. A `429` names the wait without a time ("Too many attempts.
  Wait a while, then try again."). A `code` call that got no answer asks for
  a new code ("We couldn't connect. Check your connection, then try again
  with a new code."), since the server may have taken the one sent and
  refuses it again as a replay. Two failures the server answers alike read
  alike, so no line says whether an account exists or which of two inputs was
  wrong: `Register`'s send never says an email or handle is taken, and
  `RecoveryLoginForm` names the handle or email and the code together.
- `describePasskeyError(err, ceremony)` and `describeSignInPasskeyError(err)`
  (this package) — one sentence for each way a WebAuthn ceremony fails, read
  from the error's `name` (or `code: "ERROR_CEREMONY_ABORTED"`) and the
  ceremony, `authentication` or `registration`; a server error in the same flow
  goes on to `describeAuthError` as `passkey` or `new-passkey`. A closed or
  timed-out prompt reads "That passkey didn't work. Try again." in
  `StepUpDialog` (`authentication`), "The passkey wasn't added. Try again."
  adding one (`registration`), and in `SignIn` (`describeSignInPasskeyError`,
  where a mistyped identifier receives a synthetic challenge with no matching
  credential on the device): "Sign-in was cancelled. Check your email or handle
  and try again." for `AbortError` / `ERROR_CEREMONY_ABORTED`, and "That
  passkey didn't work, or the prompt was cancelled. Check your email or handle
  and try again." for `NotAllowedError`. `PasskeysView`, `Register` and
  `RecoveryLoginForm` (whose last step adds a passkey) pass `registration`.

The views add only sentences about their own checks: "Please complete the
verification challenge below." (in `SignIn` and `Register`, where the line sits
above the challenge) and "Please complete the verification challenge above."
(in `RecoveryLoginForm`, where the challenge sits above the line), "Please enter a valid email address",
"{productName} is for users 13 and older", `Register`'s "That date is in the
future. Enter your date of birth.", "Check the year. That date is more than
120 years ago." and "Use 30 characters or fewer.", "Enter the 6-digit code." in
`StepUpDialog`, "A passkey can't be used here." when `StepUpDialog` has no
ceremony runner — which offers no retry, since none can work — and
`RecoveryCodesView`'s "Couldn't copy the codes. Copy them by hand or download
the .txt." and `TotpView`'s "Couldn't copy the setup key. Copy it by hand."
when the browser refuses the clipboard write or has no clipboard, never the
browser's own words, and `TotpView`'s "That's your setup key. Name the device,
or leave this blank." for a device name holding eight or more of the key's
characters in a row, however spaced, separated, cased or cut short, so a
pasted key does not become a name stored and shown in plain text.

**The line.** Each error is a `@shared/ui` `Notice`, `tone="danger"`,
`size="inline"`, `alert`, so it is announced the moment it appears. Each
action clears its line before it runs, so a second failure mounts it again
and is announced again. Never inside a `<p>` or a `<label>`: `Notice` is a
`<div>`.

**When the line goes.** In `SignIn` and `RecoveryLoginForm`, besides the next
action: as the person types in a field the line is about, whatever the cause,
a rate limit included; and at every change of view or step, so no
step shows another's line. The clearing lives in each field's input handler,
never in an effect on the value, so the view's own writes to a field (a
refused code emptied, an identifier filled in) leave the line standing.

**A refused code goes.** In `RecoveryLoginForm`, a recovery code the server
refused (the line marked `invalid`) is emptied, with focus in its field for
the next one; the authenticator's boxes are emptied for a refusal and for a
check that got no answer, since the server may have taken the code and
refuses it again as a replay, as the step-up sheet does (§8), with focus in
box 1. The identifier stays, though the server answers a wrong
identifier and a wrong code alike. A rate limit or an outage keeps what was
typed.

- **Under the field it is about**, tied to it: the line has an id and the
  field names it in `aria-describedby`, whatever the cause, so the field reads
  the same words for every one. The field is `aria-invalid` only when the
  input was the problem — a check this side ran, or a `400` or `422` refusal
  other than the verification check and the account's profile cap — never for
  a rate limit, an outage, a closed passkey prompt or an unfinished challenge
  (`src/error-lines.ts`). A
  field with a hint names both (`Register`'s date of birth: the hint, then the
  under-13 line). Fields tied this way: `SignIn`'s identifier; `Register`'s
  email, handle (the handle-taken line) and date of birth; `RecoveryLoginForm`'s handle or email and recovery
  code, its email address, and its authenticator step's handle or email;
  `PasskeysView`'s rename field; `ChangeEmailForm`'s email; `CreateProfileForm`'s
  handle; `TotpView`'s device name (the line goes as the name changes, and
  Confirm puts focus there); and every row of code boxes (below).
- **Above the action it follows** when no field owns it: `Register`'s send and
  enrolment, `RecoveryLoginForm`'s recovery-code, send, authenticator (below
  the challenge) and enrolment steps,
  `RecoveryCodesView`'s generate and, under the codes, its copy (a line of
  its own, cleared by each Copy, by Done and by a new set, so it never shows
  above Generate), `TotpView`'s copy, between the key and Copy (cleared by
  each Copy and by the panel's end), `CreateProfileForm`'s submit, and the factor buttons in
  `StepUpDialog`.
- **Under the heading** in `PasskeysView` (add, remove) and `TotpView` (start,
  remove), and in `SessionsView`; above the `SecurityEventsBanner` box, on
  the page's ground. Never on the warn wash: danger ink there measures 4.16:1
  in light, under the 4.5:1 text floor (`musubi/social/DESIGN.md` §Status
  colours).
- **Under the code boxes** for a refused code in `TotpView` and `StepUpDialog` (its
  authenticator step), and below the Turnstile challenge in `RecoveryLoginForm`'s
  authenticator step, tied to the row the same way: the line's id
  goes to `OtpInput`'s `aria-describedby`, which sets it on every box. The
  boxes' `aria-invalid` comes from `OtpInput`'s `status`: each view passes
  `error` only when the line's `FieldError` is `invalid`, so a wait or an
  outage ties the line without marking the code or painting the boxes' edge
  red. `RecoveryLoginForm`'s authenticator line is tied to its handle or email
  as well, since either may be what was refused.
- **Under its sentence** in `CheckEmailView`, which has no field: the host's
  `errorMessage`, a sentence from `describeAuthError`, as an alert of its own
  beside the view's status region. The one exception is an answer, not a
  failure: `Register` passes its own line when the request has sent every
  link it may. Resend is the action, and the line goes
  while it sends, so a second failure mounts it again.
- **Directly above Try again** in `ConfirmLinkPage`: a fixed line, never the
  thrown error's text. The page's polite `<output>`, which says its other
  changes, leaves the line to its own alert. It never says a number was wrong:
  a refused number shows the expired state, and the typed field is never
  marked invalid.

**How the tie meets `Field`.** Each field sits in a `Field`, which mints its id
and draws its label and any hint; the view passes it no `errors`. The control's
`aria-describedby` joins what `Field` hands it (the hint) with the line's id
(`describedBy`), and its `aria-invalid` comes from the line's `FieldError`.
`Field`'s own errors would mark every message invalid, a rate limit and an
outage included, and draw it as plain red text without the `Notice` mark.

`SignIn`'s passkey error (other than an explicit `AbortError` /
`ERROR_CEREMONY_ABORTED` cancel) ends with a "Lost your passkey?" button: the
signing-in sentence names no cause, and recovery is the way in without one. The
standalone link below Continue stays. Switching to the recovery form leaves
the sign-in error behind, and so does coming back.

The handle field's own lines in `Register` and `CreateProfileForm` ("@x is
taken", the format rule, "Couldn't check availability") come from
`@shared/ui`'s `UsernameInput`, which draws them as plain `ui-danger` text
with no mark. They differ from the `Notice` lines beside them in that one
respect; `UsernameInput` is shared with Musubi's deletion flow, so it keeps its
own look.

**A failed load.** A list or status a settings view reads — `PasskeysView`,
`TotpView`, `SessionsView`, `RecoveryCodesView` — that fails to load shows
`LoadFailed` (§5) in its place instead of throwing: a lead in the view's words ("Your passkeys didn't
load."), the map's sentence only when it adds something (a `429` says to
wait, status `0` to check the connection, an ended session to sign in), and a
"Try again" that loads it again, left out once the session has ended. The
heading stays. `RecoveryCodesView`'s read never throws at all: it carries the
failure beside the count, so nothing reaches the host's error boundary, the
generate button stays, and a rotation still asks first. `SecurityEventsBanner`
fails soft, showing nothing (§6). `TurnstileWidget` draws the same line
under its challenge, with its own sentences for the lead (§6).

**Toasts are for success only** ("Signed in", "Welcome, @{handle}",
"Profile @{handle} created", "Authenticator app added", "Passkey added",
"Passkey renamed", "Passkey removed", …). No view raises
an error toast. `PasskeysView` raises none for a write that answers after
the host's `profileId` changed (an account switched while it was out): the
screen it would land on is another account's. A sign-up raises one, the welcome: the passkey step that
replaces the wait for the emailed link raises none. `CreateProfileForm`'s
carries the host's `successAction` when it gives one.

**The verification challenge.** Every call that spends a Turnstile token —
`SignIn`'s Continue, `Register`'s send, and `RecoveryLoginForm`'s emailed-link
send, recovery-code submit, and authenticator-code check — asks the widget for a
fresh token when it fails: the server checks the token before it answers, so a
refusal has spent it too. Once the call is over the submit stays disabled until
the widget hands over a fresh one; in `SignIn` and `RecoveryLoginForm`, focus
is held on the challenge group while it waits so focus never drops to `<body>`
(whereas `Register` moves focus to its error line on a 429 rate limit). While
the call runs the submit stays busy,
not disabled, though the widget has already dropped the spent token. `SignIn`
and `RecoveryLoginForm`'s emailed-link and recovery-code steps reset after a
success as well (`RecoveryLoginForm`'s authenticator step transitions straight
to passkey enrolment, unmounting the widget). `Register` drops the spent
token after a success instead, since its widget goes with the details step.
The waiting view's Resend spends no token, so a sign-up runs one challenge
unless it comes back to the details, which mount a new widget.

A recovery session that runs out is its own state in `RecoveryLoginForm`
("That recovery session timed out"), not an error line.

## 8. Step-up

`StepUpDialog` asks for a fresh factor before a gated action and hands the
host a short-lived token through `onToken`.

- **Structure.** A sheet: `@shared/ui`'s `Dialog`, open while mounted, with
  `DialogContent presentation="sheet"` (§4). The title ("Confirm it's you",
  or `title`), centred, then one line naming the cause, as the host gives it:
  the `warning` when there is one, else the `reason` ("To generate recovery
  codes, confirm it's you."). Nothing else stands between the title and the
  step but the error line ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2045#issuecomment-6843934504),
  2026-11-13: "one cause line"). The sheet prints `reason` as given, so a
  host passes the whole sentence. It is named by its title and described by
  its one line, so a screen reader hears what the action costs, or why it is
  asked, as the sheet opens. Every host gives one or the other, as a whole
  sentence: the props' type (`StepUpCause`) refuses a sheet with neither,
  though not an empty string, so each Musubi caller's line is held by its
  browser walk (`musubi/social/DESIGN.md` §Auth surfaces). An empty `warning`
  leaves the `reason` as the line. The line stays through every step, the code step and the emailed
  link's wait included; nothing else tells the person how to choose.
- **A destructive action** that leads here: the title
  names the action ("Remove Device passkey?"), `warning` says what it costs
  ("You'll need another credential to sign in. Confirm it's you to remove
  it."), and the factor the person picks commits it. No red button.
- **Factors.** A passkey always ("Use passkey"), the one primary Button. A link
  to the account's own address ("Email me a link", or "Email a link to my current address" for `email_change`, `outline`, the recovery
  chooser's words for the same factor) where the
  ceremony's `purpose` admits it and `passkeyOnly` is not set; with no
  `purpose` it is not offered, since the link is fixed to one purpose when it
  is sent. An authenticator app ("Use your authenticator app", `outline`) where the `purpose`
  admits it, the host passes `totpClient`, and the account has one
  (`GET /totp/status`; a failed read hides the factor, and so does one still
  out: an async memo with `loadingValue: undefined`, so the sheet never
  suspends to its host's `<Loading>`). By `purpose`:
  `passkey_delete`, `cross_device_approve` and the three purposes that remove an app's data
  (`pulse_app_delete`, `zap_app_delete`, `cire_app_delete`) admit the passkey
  only; `email_change` the passkey and the emailed link; every other purpose
  all three; no purpose, the passkey and the authenticator. The sheet cannot
  tell a passkey still inside its 72-hour hold from another, so the host's page
  says what removing an app's data needs (`musubi/social/DESIGN.md` §Layout,
  An app's step-up request). "Use passkey" is the footer's action, beside Cancel
  (`secondary`, as every dialog's dismiss button), which comes first; the
  other factors sit above the footer as `outline` Buttons.
- **`passkeyOnly`** means the host cannot deliver mail: it removes the emailed
  link and nothing else, and starts the passkey ceremony as the sheet opens —
  except when a `warning` is given, where the sheet shows its factors and
  waits for a press, so the warning is read before the browser's prompt
  covers it.
  Its full meaning is in
  [passkey-primary §What `passkeyOnly` means](../../wiki/osn/passkey-primary.md).
- **States.** Choosing a factor ("Use passkey" ("Waiting for your passkey…"),
  "Email me a link" ("Sending…")); waiting for the passkey with
  `passkeyOnly`, the same busy passkey button, then "Try again" after an
  error; waiting on the emailed link (`CheckEmailView` for step-up, mounted
  in the open sheet: "We sent a link to your email address.", or "your current
  email address" via `addressLabel` for `email_change`, the number to
  type on the link's page, "Resend in {n}s", disabled for 120 seconds, then
  "Resend link"; then "Use another method", and Cancel alone in the footer,
  since the wait commits nothing; a link that cannot be sent leaves the
  factors up with the error's plain sentence); entering an authenticator code
  ("Code from your authenticator app" and its code boxes, "Use another
  method", then the footer's Cancel and Confirm ("Checking…")). The
  authenticator step puts focus in its first box as it
  opens. Confirm is not disabled for a short code: it answers "Enter the
  6-digit code.", marked invalid. A check that gets no answer, the client's
  deadline included, empties the boxes under the map's `code` sentence for no
  answer, so a second Confirm cannot send a code the server may have spent.
- **Resend keeps the server's limit.** The 120-second wait is the client's,
  set because a mailbox gets three resent step-up links a day
  (`LINK_RESENDS_PER_MAILBOX_MAX`, `osn/api/src/services/auth/constants.ts`)
  and an account ten step-up links a day. The sheet changes neither.
- **"Use another method"** goes back to the factor list (with `passkeyOnly`,
  to the passkey step, without starting the ceremony again), with focus on
  the factor just left. On the emailed-link wait it ends the request on this
  side: the poll stops, the claim secret and the number go, and any answer
  still in flight is dropped; choosing the link again sends a new one, which
  the server counts. On the code step it clears the code and its error line.
  It is `disabled` while the code is checked.
- **Closing.** Cancel, Escape, a press outside the sheet and, below `md`, a
  drag down it (`@shared/ui`'s sheet drag, `musubi/social/DESIGN.md`
  §Motion) are one action. It is refused while a call the sheet started runs
  — the passkey, the email send, the code check — as Cancel is `disabled`
  then (§6): the sheet passes `dismissible={!busy()}`, so Escape and a press
  outside do nothing at the panel and a drag gives on a rubber band and comes
  back, and `cancel()` refuses again when `onOpenChange(false)` reaches it.
  On the emailed link's wait every way out stays open while a Resend runs:
  leaving ends the request on this side, and the late answer is dropped.
- **One outcome, after the exit.** The sheet closes itself and hands the host
  its one outcome, `onToken` or `onCancel`, once its exit has ended, so it
  leaves as every Musubi dialog does before the host removes it: below `md` it
  slides down (under reduced motion it fades, on the same pace), from `md` the
  card fades, and dragged down and let go it leaves on the release's spring,
  about 280 to 360ms on a phone. If the exit has not ended after the longer
  of 300ms and the exit's own run plus 100ms (the longest delay plus duration
  of an animation or transition the panel computes once the close has
  landed, taken as 2s at most, the longest a drag's spring runs; a drag's
  release writes the spring's length as its `transition-duration`), because
  a tab the browser has hidden runs no animation, the outcome goes then, so
  no stylesheet can hold a token back past 2.1s, and a host that lengthens
  `--ui-dur-base` or `--ui-dur-exit` lengthens the wait with them. While it
  closes, its body is `inert` and every action returns early. A host that removes the sheet itself gets neither
  callback. The cost is the exit: the host's next request starts
  `--ui-dur-base` (200ms) after the token below `md`, `--ui-dur-exit` (80ms
  in Musubi) from it, or, in a hidden tab, that fallback, rather than at
  once. That is the price of the host's
  `<Show>` not cutting the exit short and of focus going back only once the
  sheet has gone.
- **A reloaded tab comes back to the wait.** A phone may drop the tab while
  the person reads their mail, so the request and its claim secret are kept in
  the tab's `sessionStorage` (`osn.step_up.pending`; `ChangeEmailForm`'s in
  `osn.email_change.pending`), with the purpose and the host's `profileId`.
  The number never is: a resumed wait shows without it until its first poll,
  sent as it opens, answers. `PasskeysView` (to add), `TotpView`,
  `RecoveryCodesView` and `SecurityEventsBanner` open the sheet on it as they
  mount, and Musubi's data download, "Keep my account" and account deletion do
  through `createStepUp`'s `resume` (`musubi/social/src/lib/step-up.tsx`). A
  host names the active profile, and a wait kept under another profile, or
  under none, is dropped. The wait ends on Cancel, "Use another method",
  completion or expiry, when the host takes the sheet off the page, moving to
  another page included, and when the session ends. A reload runs no cleanup,
  so only a reload or a dropped tab leaves one to come back to.
- **A resumed wait needs a press.** The person may come back to a sheet whose
  link is already confirmed, with no memory of what it was for. So it hands
  nothing over by itself, whatever the purpose: once the link is confirmed, the
  sheet keeps its title and its line and says "You've confirmed it's you.
  Choose Continue to go on.", with Cancel and Continue in the footer. Continue
  hands the token over; Cancel drops it. If the token has run out by then, the
  sheet goes back to the factors under "That took too long. Confirm it's you
  again.", with focus on "Use passkey". A link sent after the tab came back is
  handed over at once, as in any sheet.
- **Late answers.** Every answer about the emailed link is checked against the
  wait it was for, so nothing reaches `onToken` after the person closed the
  sheet or went back. A
  status poll still out when the person goes back neither stops nor delays the
  poll of the wait that follows (`link-poll.ts`).
- **Who opens it.** `PasskeysView` (`passkey_register` to add,
  `passkey_delete` to rename or delete), `TotpView` (`totp_enroll`,
  `totp_disable`), `RecoveryCodesView` (`recovery_generate`), `SecurityEventsBanner` (`security_event_ack`) and
  `ChangeEmailForm` (`email_change`). Each passes its one line: "To add a
  passkey, confirm it's you.", "To rename {name}, confirm it's you." (the
  passkey's name before the rename), "To add an authenticator app, confirm
  it's you.", "To generate recovery codes, confirm it's you.", "To
  acknowledge these alerts, confirm it's you." and "To change your email,
  confirm it's you.". `PasskeysView`'s and `TotpView`'s removals take the
  title-and-warning form above ("Remove {name}?"; "You'll need another
  credential to sign in. Confirm it's you to remove it." and "You'll lose it
  as a way back into your account. Confirm it's you to remove it."), and ask
  nothing before it: no `window.confirm`. No host passes `passkeyOnly`; the
  three Settings views hand it on to the sheet.

## 9. Focus

Every focusable element in a view shows a visible focus indicator on
`:focus-visible`, drawn from `--ui-focus`. The `@shared/ui` parts supply it;
a control the package draws itself takes the same treatment as `@shared/ui`'s
Button, `focus-visible:ring-2 focus-visible:ring-ui-focus`. A focus indicator
appears at once, never animated.

**As built.** The `@shared/ui` parts draw their own ring, and the one
control the views draw by hand, the "Signing in somewhere new?" `<summary>`
in `PasskeysView`, draws Button's (`focus-visible:ring-2
focus-visible:ring-ui-focus focus-visible:outline-hidden`), on a
`rounded-ui-sm` corner; `@shared/ui`'s `NoticeAction` draws the same ring.

**The step-up sheet.** As it opens, focus moves to "Use passkey", the
footer's action, which the sheet puts it on itself (`initialFocus`), since
the other factors and Cancel come before it in the page; with `passkeyOnly` it
is the busy passkey button, which keeps focus through the wait. A sheet that
opens on a wait the tab came back to puts it on the wait's heading, "Check
your email", and once that link is confirmed on the line that says so
(`tabindex="-1"`, no mark). Focus stays inside it while it is open. As it closes, focus
goes back to the control that had it when the sheet mounted, read before the
host disables that control, if it is still in the page and focus has not
already moved to something the host put it on (its next step). After a
removal in `PasskeysView`, whose row and Remove go at once, focus goes to the
view's heading ("Passkeys", `tabindex="-1"`, no mark) once the removal lands
and the buttons are enabled again; after a rename that lands, to the row's
Rename. Neither moves for a write that answers after the host's `profileId`
changed. `TotpView`'s removal does not move focus yet: its Remove goes with
its row, so focus falls to the page.

**`PasskeysView`'s rename.** Rename puts focus in the field it opens, the
name selected, so typing replaces it. Cancel, Escape and a save with the name
unchanged close the field and put focus back on the row's Rename. A Remove
whose read again finds its passkey the last puts focus on the line under the
list that says why (`tabindex="-1"`, no mark), since its Remove is disabled
now; a disabled control takes no focus, which is also why the keyboard passes
the last passkey's Remove by.

In `RecoveryCodesView` the
new codes replace the panel Generate sat in, so once they draw, focus goes to
the view's heading ("Recovery codes", `tabindex="-1"`, no mark), and again
after Done, which goes with the codes: focus never falls to `<body>`.

**`SessionsView`.** The confirm sheet, "Sign out every other device?", opens
on Cancel, the first control in its footer, which reads the sheet's line as
its description (`aria-describedby`). As it closes, however it closes, focus
goes back to "Sign out everywhere else", which the sheet has no trigger to
return it to. After a device's Sign out, whose row and button go at once,
focus goes to the view's heading ("Active sessions", `tabindex="-1"`, no
mark).

**A view change.** Each change of view in `SignIn`, and of step in
`RecoveryLoginForm`, puts focus in the new one, so it never stays on a button
that has gone and falls to `<body>`. It goes to the control
the step marks (`data-step-focus`): its first field ("Email or @handle", "Email
address on the account"); where it has none, its action (the recovery chooser's
"Email me a link", or "Use a recovery code" where that is the action, as the
step-up sheet opens on "Use passkey"; `SignIn`'s "Use a recovery code
instead"), or its heading (`tabindex="-1"`, no mark: the enrolment, "Passkey
added" and timed-out steps, as `Register`'s ends do). Back from a factor's step
returns focus to that factor's button on the chooser, as the step-up sheet's
"Use another method" does. The passkey form coming back with the identifier
already in its field (after "Sign in with your new passkey", or Back with an
identifier typed earlier) puts focus on Continue instead, so a phone's
keyboard does not rise for a field with nothing left to type; an empty field
still takes focus ("Continue when filled", [the owner's call](https://github.com/englishstreetventures/osn/issues/2050#issuecomment-7267301999), 2026-11-30). While
Continue waits on the verification challenge's token it is disabled and takes
no focus, so the challenge, what it waits on, holds focus (`TurnstileWidget`'s
group, read as "Human verification challenge"), and Continue takes it once the
token arrives, unless focus has left the challenge meanwhile (to the field, or
to the challenge's own Try again, which ends on the challenge as on a first
view). A token that expires, or one a reset drops, while Continue (in `SignIn`) or a
factor submit (in `RecoveryLoginForm`, while its fields remain ready) has focus
hands focus to the challenge before the button is disabled, and the next token
hands it back, so it never falls to the page. The passkey form's token goes
with the form: back from recovery, the new challenge hands over its own, and
each recovery factor view drops any prior token when switching views. The emailed link's
wait leaves it to `CheckEmailView`'s heading. The question before leaving a held session puts
focus on its Cancel, the safe choice, where the step's Cancel was, as "Generate
a new set?" opens on Cancel; that Cancel is described by the question and its
line (`aria-describedby`, through `ViewStep`'s `cancelDescribedBy`), so a
screen reader hears what it answers. Its Cancel puts focus on the enrolment
step's heading. A dialog's opening is no view change: the host decides where
focus goes then (Musubi: the dialog itself), and a wait resumed after a
reload is drawn as the view mounts, with focus left to `CheckEmailView`. Focus
is moved from handlers and after an `await` only, never from an effect, where
the step is not drawn yet; the exceptions are `SignIn`'s Continue and
`RecoveryLoginForm`'s factor submit taking focus from the
challenge, from an effect on the token once the button is drawn enabled, and the
challenge taking it from the button as the token goes, from a computation that
runs before the button is redrawn disabled.

`AuthHeader` and `ViewStep` draw no control by hand: Cancel, the actions and
the links are `@shared/ui` Buttons, with Button's ring. In a dialog the
header holds no control, so a sign-in or create-account view's first control
is its first field (`Register`'s "i" beside Email). Where focus goes as that
dialog opens is the host's: Musubi puts it on the dialog itself, so no
phone's keyboard rises over the sheet and no "i" takes first focus, and Tab
reaches the first field (`musubi/social/DESIGN.md` §Focus). "Create a new
profile" opens on its Handle field; "Generate a new set?" and "Leave without
saving your codes?" on their Cancel, the first control in the footer, which
reads the sheet's line as its description. As the leave question closes,
focus goes back to what had it: the link or tab pressed, or the page if that
move went.

`CheckEmailView` draws no control by hand. Its heading takes focus from code
when the view appears, and when a send ends with Resend holding focus and the
wait disabling it (`tabindex="-1"`, so never by Tab); it draws no indicator
(`focus:outline-none`): it is where focus is put, not a control.

`Register`'s ran-out and added ends take focus the same way: the heading
(`tabindex="-1"`, no mark) takes it as the end appears, since the passkey
step's button that held it is gone.

`TurnstileWidget`'s challenge is a group named "Human verification challenge"
with `tabindex="-1"` and no focus mark; Try again puts focus there as the line
holding it goes, so focus never falls to the page.

`Register` puts focus on the handle field when a wait ends because the handle
was taken: the waiting view that held focus is gone, and the handle field is
where the alert asks the person to act. When a rate limit disables the Send
that kept focus through its call, focus goes to the error line above it,
which says why (a wrapper with `tabindex="-1"` and no mark, never reached by
Tab), so it never falls to the page.

`ConfirmLinkPage` draws no control by hand either: its numbers, the decline,
Try again, Confirm and Continue are `@shared/ui` Buttons, which draw their own
ring, and its typed field is `@shared/ui`'s `Input`, whose ink fill draws a 2px
outline 2px off. Its
`h1` takes focus the same way, on mount and on every change, except that the
control that started a call keeps focus while it is busy; focus left on a
choice that disables, or in the typed field after Enter, goes to the `h1`, so
it never falls to `<body>`.

**Code boxes.** Every row of code boxes that opens its step takes `OtpInput`'s
`autofocus`, so focus is in box 1 as the step opens. `RecoveryLoginForm`'s
authenticator step does not, since its handle or email field comes first,
and takes focus there; after a refused code, or one with no answer, it empties
the boxes and puts focus in box 1 once they are enabled again. A
refused code (`status` `error`) puts focus back in box 1 in every row. A refusal that says nothing about the code leaves focus where it
was: on the busy button that sent it, which kept focus through the wait (or, on `RecoveryLoginForm`'s Turnstile-gated authenticator step where a reset disables Continue while the inputs stay valid, on the challenge group until the fresh token hands focus back to Continue).
`ChangeEmailForm` has no code boxes. Once its step-up sheet closes, the
wait's heading that opened it is gone, so the line that follows takes focus
as it appears (`tabindex="-1"`, no mark): "Changing your email…", then the
done line; if the person cancels step-up or the change is refused, the form
moves to its confirmed state ("We've confirmed {newEmail}…", with "Confirm
it's you" / "Try again" and "Start again") and puts focus on that confirmed
line rather than looping back to the wait; pressing "Start again" returns
focus to the "New email" input.

## 10. Words

**The rule.** The product's name comes from the host through `productName`
(the prop's TSDoc says so on each view that takes it); the package hard-codes
no product. One action reads the same in every view, from this glossary; a
new view takes its words from here, and a new action adds its row here.

| Action                              | Words                                                                                                                                  | Where                                                                                                                                                                                         |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The identifier                      | "Email or @handle"                                                                                                                     | `SignIn`, `RecoveryLoginForm`'s recovery-code and authenticator steps; "Email address on the account" where only an address works (`RecoveryLoginForm`'s emailed link), "Email" in `Register` |
| Add a passkey                       | "Add a passkey"; its wait "Waiting for your passkey…"                                                                                  | `PasskeysView`'s header, `Register`'s last step, `RecoveryLoginForm`'s enrolment; "passkey or security key" in the copy around it                                                             |
| Use a passkey                       | "Use passkey"                                                                                                                          | `StepUpDialog`                                                                                                                                                                                |
| Choose the emailed link             | "Email me a link" ("Email a link to my current address" in `email_change` step-up)                                                     | `RecoveryLoginForm`, `StepUpDialog`                                                                                                                                                           |
| Choose the authenticator            | "Use your authenticator app"                                                                                                           | `RecoveryLoginForm`, `StepUpDialog`                                                                                                                                                           |
| Choose a recovery code              | "Use a recovery code"                                                                                                                  | `RecoveryLoginForm`; "Use a recovery code instead" on `SignIn`'s no-WebAuthn view                                                                                                             |
| A limit stated before it is met     | "We can send up to {n} links for this request."                                                                                        | `CheckEmailView` with `linkLimit` (recovery); the line once it is met says "We've sent all the links we can for this request."                                                                |
| Send a link to a typed address      | "Send verification link" (sign-up), "Send the link" (recovery), "Send a link" (email change)                                           | Three actions with three server limits; the end-to-end suite's rate-limit audits (`tools/e2e/tests/flows.test.ts`) tell them apart by these words                                             |
| Rename a factor                     | "Rename", named "Rename {name}"; its field "Passkey name"; "Passkey renamed" once it lands                                             | `PasskeysView`                                                                                                                                                                                |
| Say a passkey went in or out        | "Passkey added", "Passkey removed" (toasts)                                                                                            | `PasskeysView`                                                                                                                                                                                |
| Say the last passkey stays          | "You can't remove your last passkey."                                                                                                  | `PasskeysView`, under the list                                                                                                                                                                |
| Say there is none                   | "You don't have any passkeys yet."; "You don't have any recovery codes yet."                                                           | `PasskeysView`, `RecoveryCodesView`                                                                                                                                                           |
| When a factor was added and used    | "Added {day}"; "Last used today", "yesterday", "{n} days ago", "{n} weeks ago", "{n} months ago", "{n} years ago"; "Never used"        | `PasskeysView`, `TotpView` (`dayDate` in `src/time-labels.ts`, `lastUsedLine` in `src/dates.ts`)                                                                                                                      |
| When a device signed in and was used | "Signed in {when}"; "Last used {when}"; "Never used", where "{when}" is "today at 3:04 PM", "yesterday at …", "{n} days ago at …", then "{n} weeks ago" and on with no time | `SessionsView` (`daysAgoAt` in `src/dates.ts`)                                                                                                                                                  |
| Take a factor off                   | "Remove", named "Remove {name}"; the step-up sheet titled "Remove {name}?"                                                             | `PasskeysView`, `TotpView`                                                                                                                                                                    |
| End one session                     | "Sign out", named "Sign out {device}"; all others "Sign out everywhere else"                                                           | `SessionsView`                                                                                                                                                                                |
| Ask before signing out the rest     | "Sign out every other device?", answered by "Sign out everywhere else"; "Cancel" answers no                                            | `SessionsView`'s sheet                                                                                                                                                                        |
| Mark this device                    | "This device", a tag with no action                                                                                                    | `SessionsView`'s row                                                                                                                                                                          |
| Leave a dialog or view              | "Cancel"; on a page, a host's `cancelLabel` where leaving means something else ("Sign in instead"); on a question, "Cancel" answers no | `DialogActions`, every dialog's footer; `AuthHeader` on a page (`cancelLabel` there only)                                                                                                     |
| Go back a step                      | "Back"; to sign-in "Back to sign in"; to the factors "Use another method"; redo "Start again"                                          | `RecoveryLoginForm`, `StepUpDialog`, `CheckEmailView`                                                                                                                                         |
| Say no to a link                    | "I didn't ask for this", answered by "Cancelled"                                                                                       | `ConfirmLinkPage`                                                                                                                                                                             |
| Try a failed load again             | "Try again", never "Retry"                                                                                                             | `LoadFailed` in the settings panels, `TurnstileWidget`; `Register`'s passkey step once the passkey is in                                                                                      |
| Go across to the other view         | "No account yet? Create one"; "Already have an account? Sign in"                                                                       | `SignIn`'s passkey form, `Register`'s details step and its wait on the emailed link (`SwitchLine`); "Sign in" alone as the action of `Register`'s ran-out end                                                                  |
| Sign in with the passkey just added | "Sign in with your new passkey", under "Passkey added" and "You're not signed in yet. Sign in with your new passkey to finish."        | `RecoveryLoginForm`'s `enrolled` step, `Register`'s added end. `Register`'s ran-out end says "Sign in": no passkey was added there, and the sign-in leads to "Lost your passkey?"             |
| Go on after a wait the tab came back to | "You've confirmed it's you. Choose Continue to go on.", answered by "Continue"; "That took too long. Confirm it's you again." once the confirmation has run out | `StepUpDialog` |
| Leave a held recovery session       | "Leave", answering "Leave without a passkey?"                                                                                          | `RecoveryLoginForm`                                                                                                                                                                           |
| Leave new recovery codes unsaved    | "Leave", answering "Leave without saving your codes?"                                                                                  | `RecoveryCodesView`                                                                                                                                                                           |
| Copy recovery codes                 | "Copy", answered under its row by "Copied"                                                                                             | `RecoveryCodesView`                                                                                                                                                                           |
| Copy the setup key                  | "Copy", named "Copy setup key", answered beside it by "Copied"                                                                         | `TotpView`                                                                                                                                                                                    |
| Wait out a rate limit               | "Try again in {n}s", the button's own label while it waits                                                                             | `Register`'s Send                                                                                                                                                                             |

A row's action names its item for a screen reader (`aria-label`), so two rows
never offer two buttons of one name and the words seen stay the words heard
first. A wait ends in "…". No error line names a product: each is a sentence
from §7's helpers or a view's own check.

## 11. Tests

As built:

- **Package tests** — `osn/auth-ui/tests/`, one file per view, each named
  `<View>.dom.test.tsx` so the `unit-dom` project runs it under happy-dom, plus
  `webauthn-browser.test.ts`, which runs the real `@simplewebauthn/browser`
  against a stubbed `navigator.credentials` for registration, authentication
  and conditional autofill. `passkey-errors.test.ts` drives the same library
  into each failure and checks the sentence `describePasskeyError` gives. Run
  `bun run --cwd osn/auth-ui test:run`.
- **No real-browser tier** in the package. **Lab stories** for
  `CheckEmailView`, `osn/auth-ui/CheckEmailView` in
  `tools/lab/src/stories/osn-auth-ui/check-email-view.story.tsx`: one per
  state (Resend ready with the junk-mail line), every flow, a 320px phone, and the number at rest, on recovery and
  step-up, across a resend and on a phone; and for `ConfirmLinkPage`,
  `osn/auth-ui/ConfirmLinkPage` in `confirm-link-page.story.tsx`: one per
  state, three and five numbers, the decline, step-up's expired page, an
  opening answer, every flow, a 320px phone, and the typed field ready, confirming, after an error,
  refused and on a 320px phone; and for `SignIn`, `osn/auth-ui/SignIn` in
  `sign-in.story.tsx`: the signed-out passkey form in musubi's 384px dialog
  and in its 320px phone sheet, its "Verifying…" wait and the recovery
  chooser; and for `StepUpDialog`, `osn/auth-ui/StepUpDialog` in
  `step-up-dialog.story.tsx`: the real sheet, one story per state (the
  factors, a reason, a destructive action's warning, the passkey wait and
  failure, no ceremony runner, `passkeyOnly` waiting and after a failure, with
  and without an authenticator, the emailed link sending, refused, waiting,
  expired, replaced, not replaced and at the server's limit, the code step,
  checking, refused and rate-limited, and a title naming a 64-character
  passkey), a `Phone` story that frames four of them at 320px, and a
  playground. A story that cannot find a button it presses says so on the
  page. And for `AuthHeader`, `osn/auth-ui/AuthHeader` in
  `auth-header.story.tsx`: in the real sheet, the sign-in and create-account
  titles alone and centred and a long title, each with a line reading the
  dialog's accessible name from the page; on a page, the sign-in and
  create-account headers under a stand-in for the app's name, and Cancel
  disabled;
  `BothHosts`, the two hosts' titles on one sheet; four of them at 320px; and
  a playground. `SignIn` (`sign-in.story.tsx`) and `Register`
  (`register.story.tsx`) each open in the real sheet, named by their title,
  and on `/authorize`'s column (`OnAuthorize`), `SignIn` also at 320px. The
  Settings panels each have a file, drawn in a stand-in for Settings' card
  (`settings-bench.tsx`, which also holds the shared stubs): `PasskeysView`
  (two rows, one, none, loading, failed, 320px), `TotpView` (none, set up, loading,
  failed, 320px), `RecoveryCodesView` (codes held, running low, every code
  used, none, checking, status unread, 320px; new codes follow a step-up, so
  Musubi's browser test draws them), `SessionsView` (`List`, `Phone`, `Loading`) and
  `SecurityEventsBanner` (`Events`, `SeveralKinds`, `NoLink`, `Phone`). And for `TurnstileWidget`,
  `osn/auth-ui/TurnstileWidget` in `turnstile-widget.story.tsx`: a failed
  load with Try again, with and without a host's `alternative`, against a
  stand-in `window.turnstile`.
- **The lockout rule against osn-api.** `tests/link-lockout.contract.test.ts`
  imports osn-api's `REGISTRATION_LINK_LOCKOUT_*`, `RECOVERY_LOCKOUT_*` and
  `EMAIL_LINK_MAX_SENDS`, and fails when `LINK_LOCKOUT` or
  `LINK_SENDS_PER_REQUEST` differs. It runs as the `repo` vitest project
  (`test:repo`), whose turbo inputs name those two files.
- **In the host.** `musubi/social/tests/styles/design-token-contract.test.ts`
  and `token-contract.browser.test.tsx` hold the mapping the shared parts
  inside the views render through. Musubi's component tests mock the views
  (`vi.mock("@osn/auth-ui/…")`) and check how the app wires them. Its browser
  tests render the real views where layout or paint is the claim:
  `SecurityStepUp.browser.test.tsx` (the step-up sheet, the rows, the codes
  and "Generate a new set?"), `LoadingShapes.browser.test.tsx` (Settings'
  Security fallback against the passkey panel's head and placeholder, and
  that placeholder against the row that lands, at 320 and 1440px),
  `ProfileOnboarding.browser.test.tsx` ("Create a new profile", opened from
  the card, a bottom sheet at 390px and a 384px card at 1440px, its Cancel
  `secondary`), `App.profiles.browser.test.tsx` (the sheet refusing Escape, a
  press outside and Cancel while its create runs),
  `CheckEmailView.layout.browser.test.tsx`,
  `AuthorizeLoading.browser.test.tsx` and `SignUpFlow.browser.test.tsx`
  (`Register` and `SignIn` walked through `AuthDialogs`: details locked
  while a link is pending and the welcome naming the server's handle, the
  draft across a close and a remount, the date of birth's range lines, Send's
  60-second wait after a rate limit, the passkey step reopened and finished
  from the cookie, the ran-out and added ends, the cross-links and the focus
  they leave, and every screen at 320 and 768px in both themes). The suites
  that run the real views end to end are the flows
  `tools/e2e/tests/flows/musubi-passkey.flow.ts` and
  `tools/e2e/tests/flows/musubi-register-retry.flow.ts`, which take `Register`
  through `CheckEmailView` and open the link on `ConfirmLinkPage` (a wrong
  pick, the decline, a failed read and its Try again, and the expired card for
  a link cut short and for one with an unknown id), reload the tab with a
  draft typed, and reload on the passkey step and finish there, and
  `tools/e2e/tests/flows/musubi-recovery.flow.ts`, which takes
  `RecoveryLoginForm` through its emailed link, its wait across a reload, the
  typed number and enrolment, to "Passkey added" and a sign-in field that
  already holds the recovered address. `musubi-passkey`
  finds the sign-in and create-account dialogs by their titles, "Sign in to
  Musubi" and "Create your Musubi account". It reads Settings → Security
  against probes (`securityPanelSurfaces`): each panel heading at
  `DialogTitle`'s type, a passkey row as a nested `Card` (8px corner, 16px
  inside, the card's fill), its meta line, its actions 40px tall at 390px,
  and the `<summary>` taking Button's ring from the keyboard. It takes the
  step-up's emailed link as far as its wait and back with "Use another
  method", focus landing on "Email me a link", and removes the
  authenticator app through the sheet titled "Remove Authenticator app?",
  described by its warning, with no browser dialog, shot at 390px
  (`removalSheetSurfaces`). It also
  checks the error lines in Chromium: a rate-limited sign-in reads the wait sentence, with
  "Lost your passkey?" inside the line, as the identifier field's accessible
  description, and with no toast. It also reads the shared parts the views
  draw, through `tools/e2e/tests/support/musubi-surfaces.ts`, each shot at 390
  and 1440px in both schemes: on opening the create-account dialog
  (`registerFieldSurfaces`), "Date of birth" a plain label 6px above its
  field and described by its hint, and Email's label row 6px above its field;
  on opening the sign-in dialog (`signInLinkSurfaces`), its title alone and
  centred, "Email or @handle" a plain label, "Lost your passkey?" a 32px link
  at 500 in the accent ink, centred under the field and above the footer,
  underlined only under the pointer, and the footer reading Cancel, then
  Continue; on the authenticator's removal sheet (`removalSheetSurfaces`), its
  title alone and centred, one line under it and the footer reading Cancel,
  then "Use passkey"; with
  `/login/passkey/begin` held after Continue (`busyButtonSurfaces`), Continue
  reading "Verifying…", `aria-busy` and `aria-disabled` but not `disabled`,
  keeping focus, at 50% opacity, with one 20px orb, shot under reduced motion;
  on `/authorize` before signing in to Pulse (`authorizeSignInSurfaces`),
  the app's name at the display step over the panel's 14px heading at 500,
  the panel with no frame, and "Create one" with no padding and one line tall, underlined 2px under, in its sentence's size and
  weight, then "Create one" pressed, `Register`'s Cancel read as "Sign in
  instead" and pressed, and sign-in back; with `GET /passkeys` held on Settings → Security
  (`securityLoadingSurfaces`), the passkey list's own `Skeleton` in a busy
  region, not Settings' fallback: the sunk well, an 8px corner, the pulse,
  still under reduced motion, and as tall as the passkey row that replaces
  it; and on the authenticator setup
  (`totpSetupSurfaces`), the spans over the setup key and the code boxes in
  the plain label's look, 6px above them, the boxes a group named "Code from
  the app" with box 1 focused after the step-up, and the row's width and each
  box's at 320 and 390px, shot at 320. It holds Register's send and enrol calls, the step-up's
  passkey begin and the authenticator's confirm (`busyButtonHeld`): "Sending…",
  "Waiting for your passkey…" (enrolment and step-up) and "Checking…" each busy, not
  disabled, with focus kept, and Cancel disabled beside them.
- **Waits in the package tests.** `SignIn.dom.test.tsx` holds Continue busy and
  not disabled while the passkey prompt is open, though the verification
  challenge has dropped its spent token. `Register.dom.test.tsx` holds "Send
  verification link" busy, not disabled, with Cancel disabled and the form's
  submit sending nothing, and Cancel disabled while the waiting view's Resend
  sends. Where no
  flow holds a view's wait, its test holds it the same way, a second press
  sending nothing: `RecoveryLoginForm.dom.test.tsx` (four, with Back disabled),
  `RecoveryCodesView.dom.test.tsx`, `CreateProfileForm.dom.test.tsx` (Cancel
  disabled), `ChangeEmailForm.dom.test.tsx` ("Send a link"), `StepUpDialog.dom.test.tsx`
  ("Email me a link" and the authenticator's Confirm), `CheckEmailView.dom.test.tsx`
  (Resend, with "Start again" disabled) and
  `ConfirmLinkPage.dom.test.tsx` (a number, Confirm, the decline and Try again,
  each with the other choices disabled).
- **A held recovery session in the package tests**
  (`RecoveryLoginForm.dom.test.tsx`, one case per way it can fail): the host
  told once as a session is held, with the footer's Cancel, and not again on
  a renewal; told it is gone when the passkey is added, on Leave, on
  unmount, on "Start again" after a failed passkey and when it times out;
  Cancel asking, and Cancel and the host's handler going back from the
  question; nothing asked or left while the passkey call runs; Leave leaving
  the dialog with the question still on screen and no `/logout` sent, on
  Leave or on Start again; the session ended by its own token on Leave (even when that call fails), on the timed-out step, and for a grant landing after unmount; a grant landing after Leave holding nothing; a
  timeout under the question showing the timed-out step with focus on it; a
  late authenticator refusal drawing nothing once an emailed link's poll has
  moved the form on; and the identifier handed to sign-in being the one
  sent, not the field's later value. `SignIn.dom.test.tsx` hides a page's Cancel while one is held, and puts focus on
  Continue when sign-in comes back with the identifier filled in, in the
  field when it comes back empty.
  happy-dom drops a click inside a dialog once timers are faked, so
  the cases in a dialog run on real time with short sessions.
- **Error lines in the package tests.** Each view's tests plant text in a
  thrown error's `message` and check it never reaches the screen, check a
  `429` reads the wait sentence, and check the line is an alert, tied to its
  field where it has one, with no error toast (`tests/helpers/errors.ts`).
  Each row of code boxes is found as a group named by its label
  (`tests/helpers/code.ts`), and a `400` and a `429` for each code check the
  line is in every box's `aria-describedby`, with every box `aria-invalid` for
  the `400` alone. `StepUpDialog.dom.test.tsx` checks focus lands in box 1 as the
  authenticator step opens, and on the wait's heading as the emailed link's
  wait opens.
- **`AuthHeader` in the package tests** (`AuthHeader.dom.test.tsx`, one case per
  way it can fail): in a dialog, the dialog named by the title, renamed when
  the title changes, and still named, by exactly one element, when one header
  replaces another; the header holding the title alone, and refusing
  `onCancel` in its type; on a page, a level-2 heading with no dialog; no
  Cancel without `onCancel`; the host's words for Cancel, and "Cancel" without
  them or with blank ones; Cancel refused while `cancelDisabled`; and Cancel
  never submitting a form it sits in.
- **The dialog footer in the package tests** (`SignIn.dom.test.tsx`,
  `Register.dom.test.tsx`, `RecoveryLoginForm.dom.test.tsx`, `StepUpDialog.dom.test.tsx`,
  `RecoveryCodesView.dom.test.tsx`): no button in a
  dialog's header; the footer reading Cancel, then the step's action, on every
  step (Cancel alone on a wait); Cancel calling `onCancel` once and never
  asking the dialog to close; the action still the form's submit, so Enter
  sends it; Cancel held while a call the view started runs (`SignIn`'s
  passkey call, `Register`'s send, a recovery code's check), and, in the
  recovery view, still leaving the dialog; Cancel on the emailed recovery
  wait ending the wait in this tab's storage; a dialog host refusing
  `cancelLabel` in its type; and, on a page, "Lost your passkey?" under
  Continue. `ViewParts.dom.test.tsx` holds that a dialog step with neither
  Cancel nor an action draws no footer, and one whose body shows nothing
  draws no body. `RecoveryLoginForm.dom.test.tsx` holds that a recovery answering
  after the form unmounts starts no session refresh.
- **The step-up sheet in the package tests** (`StepUpDialog.dom.test.tsx`, one
  case per way it can fail): named by its title and described by its one
  line, the warning when there is one, else the reason as given, with none
  of the old lines; focus on "Use passkey" as it opens; the
  `passkeyOnly` wait a busy button; Escape refused while the
  passkey or the code check runs, and Escape on the emailed link's wait
  dropping a later confirmation; "Use another method" dropping a later
  confirmation, a late Resend answer and a late new link for an expired one,
  clearing a refused code, held while the code is checked, and not starting
  the passkey again with `passkeyOnly`; focus left where the host put it after
  the token; and, with an exit that never ends, the token handed over within
  300ms, no second outcome while it closes, and nothing for a host that
  removed it. happy-dom runs no animation, so a closed sheet leaves at once
  there; `exitThatNeverEnds` (`tests/helpers/motion.ts`) gives the sheet an
  exit that never finishes, which UI SDK lets go after its declared 250ms and
  a 50ms margin.
  `RecoveryCodesView.dom.test.tsx` opens the sheet from its closing rotation
  dialog and closes it with Escape. Each view that opens the sheet has a case
  for its one line (`PasskeysView`, `TotpView`, `RecoveryCodesView`,
  `SecurityEventsBanner`, `ChangeEmailForm`).
- **Loading in the package tests.** `PasskeysView`, `TotpView`,
  `RecoveryCodesView` and `SessionsView` mounted under a `<Loading>` whose
  fallback is the host's show their own placeholder, never the host's, while a
  read is out, and `StepUpDialog` its factors while `GET /totp/status` is out.
  `RecoveryCodesView` and `SessionsView` hold the placeholder in a busy region
  until the first read lands, and `RecoveryCodesView` never shows the old
  set's count after a new set. `PasskeysView` takes a deleted row off at once
  and holds a Remove pressed while the list is read again, and opens nothing
  for one whose read leaves its passkey the only one.
  Musubi's `tests/components/SecurityCache.dom.test.tsx` holds the views through
  its page cache, one case for each way a write could leave a row it may have
  changed.
- **The contract and the hosts in the package tests.**
  `token-contract.test.ts` (§2). `SignIn.dom.test.tsx` and `Register.dom.test.tsx`
  mount each view in a real `Dialog` with `host="dialog"`: the dialog named
  by its title through exactly one element, `SignIn`'s renamed "Recover your
  account" and back; `Register` on a page takes the host's `cancelLabel`
  ("Sign in instead"), and in a dialog its type refuses one.
  `PasskeysView.dom.test.tsx` and `TotpView.dom.test.tsx` press Remove: no
  `window.confirm`, the sheet named "Remove {name}?" and described by its
  warning, and Cancel removing nothing; each row's actions named by their
  item. `PasskeysView.dom.test.tsx` also holds the last passkey's Remove disabled
  and described by the line under the list, and every Remove enabled with
  two; the rename field found by its name, focused, filled with the name shown
  (an unnamed passkey's too) and selected, Enter opening the step-up, Escape
  and an unchanged save closing it with focus on Rename, neither key while
  Save waits, and an Enter that ends a composition saving nothing; the toasts
  for an add, a rename and a removal, none for a refusal, none and no focus
  move for an add, a rename or a removal that answers after `profileId`
  changed or after the view unmounted, and focus on the heading after a
  removal; each date the day only, each "Last used" in days or never, no time
  of day anywhere; the line about the last passkey standing while the list
  loads, and not drawn under a failed load or a list last known to be empty;
  and the none state with no such line. `dates.test.ts` holds `daysAgo`'s
  boundaries on both sides (6 and 7 days, 29 and 30, 359 and 360, 365),
  calendar days across midnight, and a time ahead of the clock as today.
  `dates-polyfill.test.ts` holds the same count in three time zones, on native
  Temporal and on the polyfill. `time-labels.test.ts` holds "Invalid Date" for
  a time that is missing or out of range, and `Register.polyfill.dom.test.tsx`
  the sign-up form's date bounds and age check on the polyfill.
  `SessionsView.dom.test.tsx` holds a session row's words: "Signed in" and "Last
  used" in days with the time while the days name one day ("6 days ago at
  …"), the days alone from a week back ("1 week ago"), "Never used", never
  "Last used never", "Created" or a time's seconds, and "Last used" alone from
  a list with no sign-in time. The names the server gives, and the transports it keeps, are
  `osn/api/tests/routes/passkey-default-name.test.ts`'s.
  `RecoveryCodesView.dom.test.tsx` fails a status read under a host's
  `<Loading>`: the panel's own line with Try again, no fallback, the generate
  button kept, and Try again reading the count. `ProfileOnboarding.dom.test.tsx`
  holds when the card shows, its dismiss and the dismissal it keeps, and that
  "Create profile" calls the host's `onCreate`.
- **Layout in Musubi's browser tests.**
  `musubi/social/tests/components/PasskeysPanel.browser.test.tsx` walks the
  passkey panel's screens in Settings → Security at 320 and 768px, light and
  dark — two passkeys, the last one, a rename open, a removal's sheet, none,
  and a rename saved with its toast — and holds the line about the last
  passkey under the list and outside its busy place, 12px under the one row,
  the rename field as wide as the words' column with Save and Cancel where
  Rename and Remove sat (12px under the meta lines below `md`, 12px after the
  field from it) and inside the card, a removal's title inside its sheet,
  the toast inside the window, and nothing scrolling sideways. Every date is
  fixed but the "3 days ago", so the shots read the same on any day. Shots in
  `e2e-artifacts/musubi-passkeys/`.
  `musubi/social/tests/components/SessionsPanel.browser.test.tsx` draws the
  session list in Settings → Security at 320 and 1440px, light and dark, with
  the clock pinned at the longest dates ("Signed in 6 days ago at 12:59 PM",
  "Last used 6 days ago at 12:59 PM"), and holds each date one line tall, so a
  row keeps its placeholder's height, with nothing scrolling sideways. Shots in
  `e2e-artifacts/musubi-sessions/`.
  `musubi/social/tests/components/TotpPanel.browser.test.tsx` walks the
  authenticator panel's setup screens the same way — none set up, the add's
  sheet, the setup panel, the key copied, a copy refused, a refused code, set
  up, a status that failed to load — and holds "Add an authenticator app"
  12px under the intro at its own width below `md` (320 and 390px) and in
  the heading's row at the column's end from it; each group of the key on one
  line, a phone's two lines four groups each, inside the well's padding;
  Confirm and Cancel 40px tall below `md`; Copy 12px under the key and 40px
  tall below `md`, "Copied" 12px after it on its row with nothing under it
  moving, and a refused copy's line 12px from the key and from Copy; a copy of a selection inside the key, made and
  pasted by Chromium itself, with no spaces; the row's "Added {day}" and
  "Last used 3 days ago"; Try again reading the status again; nothing
  scrolling sideways. This tier's Chromium refuses the clipboard write, which
  is the refused copy's shot; the copied one spies the write. Shots of the
  panel's section (the sheet's of the page) in `e2e-artifacts/musubi-totp/`.
  `TotpView.dom.test.tsx` holds the key in fours inside the figure its caption
  names; Copy writing the key without spaces, "Copied" beside it, and no
  accessible name holding the key in any spacing; the refused line with no
  "Copied"; nothing of a copy, landed or refused, before or after Cancel, on
  the next setup panel; a device name holding the key refused under the
  field with nothing sent; and the row's dates, "Never used", and no "Added"
  line without a day. `musubi-passkey` reads the key from that group and
  checks it reads in fours.
  `musubi/social/tests/components/SecurityStepUp.browser.test.tsx` opens the
  step-up sheet from "Add a passkey" in Settings → Security: at 390px a bottom
  sheet as wide as the screen with 16px top corners and square bottom ones,
  focus on "Use passkey", its title alone and centred, its one line "To add
  a passkey, confirm it's you.", its footer reading Cancel then "Use passkey"
  on one 40px row, and Escape closing it with focus back on "Add
  passkey"; at 320px the footer still one row while "Waiting for your
  passkey…" runs; at 1440px the same footer 32px tall; Resend disabled while
  the emailed link's wait runs; at 320px the
  authenticator step's row of code boxes 288px wide with no box under 40px,
  and every button inside the sheet's padding and at least 40px tall; at
  1440px a centred 384px card with the row inside its padding, closed by a
  press on the scrim with focus back on "Add a passkey", and kept open by the
  same press while the passkey call runs. A sheet whose title names a
  64-character passkey scrolls nothing sideways at 320 and 1440px. A
  passkey row reads as a nested `Card` against a probe, at 390 and 1440px in
  both schemes, its actions 40px tall and under its words at 390 and 32px at
  1440; with the list held, its placeholder is as tall as the row that
  replaces it at both widths. New recovery codes sit in a well read against a
  `Card variant="muted"` probe, with a 16px box in a row at least 44px tall at
  390px; "Generate a new set?" is a bottom sheet at 390px and a centred 384px
  card at 1440px, its Cancel painted as a `secondary` Button. Shots at
  320, 390 and 1440px, light and dark, in `e2e-artifacts/musubi-settings/`.
  `musubi/social/tests/components/CheckEmailView.layout.browser.test.tsx`
  renders `CheckEmailView` in Musubi's auth sheet
  and holds its layout at 320px and 1280px (the long address, the countdown on
  one line, the 40px and 32px buttons, and the six-digit number at 24px in
  tabular figures with its label read first), and the wait's fill (§12):
  inside the label, the button's whole box behind its words, with a 2px
  leading edge, at both widths, a linear run as long as the wait, half out
  halfway, empty as the label reads "Resend link", the whole wait again after a
  Resend from where the wait stands once the send ends, painted in light and
  dark, and not drawn under reduced motion or forced colours. Its frames, one
  per second of a 4-second wait in each theme at 320 and 1280px, are written
  beside the file.
  `musubi/social/tests/components/ConfirmLinkPage.layout.browser.test.tsx`
  renders `ConfirmLinkPage` on a bare route and holds, at 320px, five six-digit
  numbers and a long address with nothing to scroll sideways, and at 320px and
  1280px the numbers one under another, at least 44px tall in 24px tabular
  figures, the decline and Try again at 44px below `md`, the error notice above
  Try again, and the typed field, Confirm and the decline inside the card at
  44px or more, the field at 16px with an edge of at least 3:1 and a plain
  label 6px above it.
  `musubi/social/tests/pages/VerifyEmailLinkPage.layout.browser.test.tsx`
  renders Musubi's `/verify/:requestId` page itself, and holds its own failed
  card, its busy Try again and its `Skeleton` placeholder against
  `ConfirmLinkPage`'s card.
  `musubi/social/tests/components/AuthHeader.browser.test.tsx` renders
  `AuthHeader` in Musubi's sheet and in `/authorize`'s column, light and dark:
  at 320px a long title with no space in its product name, alone in the
  sheet's header, wraps inside its padding with its lines centred and nothing
  scrolling sideways, and on the page wraps beside "Sign in instead", which
  stays 40px tall, unsqueezed and inside the padding; both hosts' titles in
  the same computed type and colour, 14px at 500; and the page's Cancel drawn
  as a `ghost` Button, compared with one. Shots at 320px in
  `e2e-artifacts/musubi-auth-header/`.
  `musubi/social/tests/components/AuthDialogs.browser.test.tsx` opens Musubi's
  sign-in and create-account dialogs with the real views at 320, 390 and
  1440px, light and dark: the title alone in the header and centred in the
  sheet; the footer reading Cancel, then Continue or "Send verification
  link", on one row inside the sheet's padding, 40px tall below `md` and 32px
  from it, Cancel painted as a `secondary` Button; "Lost your passkey?"
  centred under the field; the recovery chooser's footer at 320px, Cancel
  then "Email me a link"; and each dialog opening with focus on itself, Tab
  then reaching the first field. Shots in `e2e-artifacts/musubi-dialogs/`.
  `musubi/social/tests/components/SignInFlow.browser.test.tsx` walks
  Musubi's sign-in dialog with the real `SignIn` and `RecoveryLoginForm`,
  against clients it answers for: a refused passkey's line going as the
  person types and not carried into recovery or back; a refused recovery
  code emptied, the identifier kept, focus in the code field and the line
  going as either field is typed in; a refused authenticator code's boxes
  emptied with focus in box 1; focus at every view change, on the new field,
  the chooser's action and, after Back, the factor left; with a session held,
  Cancel, Escape and a press on the scrim each asking, Escape on the question
  going back, focus moving outside asking nothing, and Leave closing the
  dialog with no `/logout` sent and the session ended once by its own token, the renewed one after a renewal; Start again after a failed passkey and the dialog closing under a held session ending it the same way; nothing ended after a passkey is added or on Back from a view holding none; "Passkey added" and sign-in opening with
  "@ada" filled in and Continue focused; with a stand-in challenge, focus
  held on it while Continue waits on its token and handed to Continue as it
  arrives, left where the person moved it, kept in an empty field, moved to
  the challenge as the token expires under Continue and back with the next,
  and left on the challenge after Try again; on `RecoveryLoginForm`'s recovery-code
  and authenticator steps, Turnstile gating, token forwarding, refusal focus-hold
  on the challenge group and focus return on fresh token, and no sideways scroll;
  the address for an emailed link clearing its
  line as it is typed in; Escape or a press on the scrim during the emailed
  link's wait closing the dialog and leaving no wait in the tab's storage; the recovery code in the code face with
  `autocapitalize="none"` and `spellcheck="false"`; a browser that cannot use
  passkeys told so with no jargon on sign-in and the chooser, focus on each
  view's action; and each screen at 320 and 768px, light and dark, nothing
  scrolling sideways and each footer pair one row. Shots in
  `e2e-artifacts/musubi-signin/`. Verified against the bug: every case fails
  on the code before #2050. The chooser's footer, Cancel then "Email me a
  link", is `AuthDialogs.browser.test.tsx`'s.
  `musubi/social/tests/pages/SettingsPage.recovery-codes.browser.test.tsx`
  walks Settings → Security's recovery codes with the real `SettingsPage`,
  `SecuritySection` and `RecoveryCodesView`, the shell's prompt and an in-app
  link in the root layout, under the in-memory router `renderAt` builds: new codes left unsaved are
  asked about before a link, a Settings tab, and a move the router is asked
  for while the question is open, which is refused; a link pressed while
  Generate's request is out waits for the codes and asks; Cancel and Escape
  keep them on screen and the address where it was, Leave goes to the first
  move only, once the sheet's exit has run, the question opens on Cancel,
  which reads its line, and the session ending under it leaves nothing;
  nothing asks once ticked or Done, and unticked it asks again; focus on the
  heading as the codes draw and after Done; Done narrower than its column;
  at 320, 390 and 768px each code fits inside the list in one column, touching
  no other (at most two lines below `md` and one line from it); Copy's region in the page
  and empty before the press, "Copied" in it after and "Copied" with a
  no-break space on a second press, the checkbox under it unmoved at 320px,
  and a refused write's line with no "Copied", gone after Done; the
  running-low and used-up notices at 3, 1 and 0 left, none at 4, and the
  no-codes notice for no set; Generate painted as a `default` Button probe
  for no set and `secondary` for a set held, every code used and a count
  unread, and narrower than its column; the prompt quiet on every Settings
  tab, the tabs unmoved by a switch, standing after a set left unsaved and
  gone after one saved; and a cold load reading nothing before the session,
  then holding the count's place, busy, with its placeholder while the read
  is out. Shots at 320 and 768px, light and dark, in
  `e2e-artifacts/musubi-recovery-codes/`. Back and Forward are the browser
  router's; `musubi-passkey` presses Back, Cancels, presses it again and
  Leaves, then Forward, on the real app. `RecoveryCodesView.dom.test.tsx` holds
  "Copied" for `COPIED_MS` and no longer, a write that lands after its codes
  went saying nothing, a browser with no clipboard API getting the refused
  line, the rotation sheet's line read on Cancel, and Leave answering once
  the sheet has gone, or after the fallback where its exit never ends.

## 12. Motion

The package has one motion of its own, `CheckEmailView`'s wait fill, below.
`Register`'s Send counts its rate-limit minute in its label alone, with no
fill: Musubi's §Motion lists the fill as `CheckEmailView`'s, and a second
place for it is the host's `DESIGN.md` to grant first.
Otherwise a view takes its host's: in Musubi, colour and opacity transitions
only, beside the two `Button` draws, the orb and the press
(`musubi/social/DESIGN.md` §Motion). Musubi's §Motion lists the wait fill
among its exceptions. The host's
`transition-ui-colors` utility fades colours and leaves the outline out, so a
control's focus mark lands at once (§9). A view draws seven motions from
`@shared/ui` parts: the press, which scales a `Button` to 0.97 while it is
held (not while disabled or busy, nor a link inside a sentence); a busy
button's `Orb`; `Skeleton`, the loading
placeholder in `PasskeysView`, `TotpView`, `SessionsView` and
`RecoveryCodesView`, which pulses in opacity; the open and close of `Dialog`,
in `RecoveryCodesView` (two), `StepUpDialog` and `SessionsView`, all sheets; the open and close of a
popover, `Register`'s `InfoPopover` beside the email field; the fade
under a dialog's header as its body scrolls (below); and the drag that
closes a sheet. Below `md` the
four sheets slide up from the bottom edge and back down, as every
`@shared/ui` sheet does (`musubi/social/DESIGN.md` §Motion, the owner's
"B: slide up" on #2045), and follow a finger dragged down their title row,
closing on a spring once let go far or fast enough (`musubi/social/DESIGN.md`
§Motion, "A sheet drags down to close", the owner's choices on #2288); the
step-up and "Create a new profile" give on a rubber band and come back while
a call they started runs (§8, §4). From `md` they are cards, which never drag, and the cards and the
popover fade with no scale in Musubi, which maps both scale tokens to 1
(`musubi/social/DESIGN.md` §Motion); the press does not read those tokens and
scales in Musubi too. Under reduced motion no button scales, the `Orb` and
`Skeleton` stand still, a sheet fades in and out with its scrim and does not
slide, a dragged sheet still follows the finger and fades rather than slides
once let go, and the cards and the popover show and hide at once. Musubi's sign-in sheet
gives on the same rubber band while `RecoveryLoginForm` holds a recovery
session (§6, Cancel with a recovery session held), and its question before
leaving arrives at once, as any step that replaces another. `StepUpDialog`
hands its host the outcome once its exit has ended (§8), so the host's
removal never cuts the slide or the fade short. `AuthHeader` adds no motion: a title it
is given arrives at once, and it shows and hides with the dialog around it.
In a sheet below `md` its row is the drag's handle, as every
`DialogHeader` is, with no grabber bar.
In a dialog its `DialogHeader` draws `@shared/ui`'s scroll edge: the fade
under it comes in with the reader's own scroll over the first 16px and
holds, changing only opacity, and it ramps the same way under reduced motion
(`musubi/social/DESIGN.md` §Motion, the owner's "Ramp, same as normal" on
#2391). What a skeleton
stands for, a refused code's line and a step that replaces another arrive at
once, with no fade (`musubi/social/DESIGN.md` §Motion), and so do a list
that lands in place of its placeholder, `PasskeysView`'s rename field as it
opens and closes (from a key as from a button), its row that a removal or a
rename changes, the line about the last passkey and the none notice, `CheckEmailView`'s junk-mail line,
`TurnstileWidget`'s failed-load line, `RecoveryCodesView`'s "Copied", its
warnings and its new codes, and `TotpView`'s "Copied" and its two lines: feedback lands at once, and "Copied" leaves at once
two seconds later, on a line held for it (`TotpView`'s, Copy's own row), so nothing else moves. Leave on its
question hands the answer over once the sheet's exit has ended, as the step-up
does (the dialog's `onOpenChangeComplete`): the sheet slides down, as every sheet does as it
closes (`musubi/social/DESIGN.md` §Motion), and only then does the move it
lets run take the page away. The wait is the exit's declared length and 50ms
more, at most: a tab the browser has hidden, which runs no animation, still
hands over, and a host that retimes the exit longer delays the hand-over by
as much. Beyond the shared sheet's slide and drag, a view
never moves a panel, a field or an error across the screen, and never loads an
animation library. A motion a view needs that the host does not have goes into
the host's `DESIGN.md` first.

**The wait fill.** While `CheckEmailView`'s Resend counts down, the fill
behind its label (§4) empties from full to nothing towards the button's
start, its 2px edge leading, and is gone the moment the label reads "Resend
link". It tells how far the wait has gone at a glance, where the seconds have
to be read. A full-height fill, not a bar under the label, is the owner's
choice for #2289 (2026-11-16).

- **Its timing is the wait's, not a token's.** It runs as long as the wait the
  host passes (`resendWaitSeconds`, 30 seconds unless the host passes another;
  `RecoveryLoginForm`, `StepUpDialog` and `ChangeEmailForm` pass 120), and at
  an even pace (`linear`), so it agrees with the seconds in the label all the
  way down. No
  `--ui-dur-*` or `--ui-ease-*` token's job is a countdown, so the curve is
  the one literal the package keeps, with its reason beside it
  (`house/no-literal-motion`).
- **It is timed from the wait's own deadline.** It is a `translate`
  transition that starts from `@starting-style` (`-translate-x-full`, from
  `starting:translate-x-0`) each time the label is built: as a wait starts,
  and again as a send ends, since the busy "Sending…" draws no fill. It
  slides out rather than scales, so its edge stays 2px wide all the way. Its
  delay is negative by the part of the wait already gone, so a fill drawn
  after a send starts part-empty and still empties as Resend unlocks. Each
  wait after an accepted Resend runs the whole length again.
- **It says nothing about the address or the server.** It reads only
  `resendWaitSeconds` and the view's clock, the same for every address,
  whatever the server did with the link.
- **It runs past five seconds with no pause control.** WCAG 2.2.2 asks for
  one on motion that starts by itself, lasts over five seconds and sits beside
  other content, unless the motion is essential; the `Orb` stops at five
  seconds for that reason (`musubi/social/DESIGN.md` §The orb). The fill is
  the wait itself, as the label's seconds are, which change through the whole
  wait too: it moves only while Resend cannot be pressed, and ends as it can.
  It takes the exception for essential motion on that ground, the owner's
  choice for #2289 (2026-11-16).
- **It is silent and holds no place.** `aria-hidden`, with no text, and out of
  the row's flow, so the button's accessible name, the live region, focus,
  the button's height and the label's one line are as they were.
- **Under reduced motion it is not drawn** (`motion-reduce:hidden`): the
  seconds in the label carry the wait, as the `Orb` and `Skeleton` stand
  still there. **In a contrast theme (forced colours) it is not drawn**
  either (`forced-colors:hidden`): the theme would paint its fill in the
  page's own colour. Not drawn under reduced motion is the owner's choice for
  #2289 (2026-11-16), over a still or fading cue.
- **In an older browser it is not drawn.** Below `@starting-style` (Chrome
  117, Safari 17.5, Firefox 129; the floor is Chrome 111, Safari 16.4,
  Firefox 114) the transition never starts and the fill rests at its end,
  out of the button, which draws nothing. The label still counts.

**Why it has an edge.** At the disabled button's 50% opacity no fill Musubi
maps reads at a glance: `--ui-surface-sunk` (with `--ui-accent-soft` and
`--ui-ground-deep`, which Musubi maps to the same `--muted`) measures 1.05:1
against the sheet in both themes, and the edge tokens, which are not fills,
reach 1.13:1 (`--ui-hairline-strong`). So the fill keeps the surface it is
for, the ghost button's hover fill, and its leading edge is a 2px line in
`--ui-ink-tertiary`, which Musubi gives to ornaments
(`musubi/social/DESIGN.md` §Ink hierarchy): 1.71:1 against the light sheet
and 1.90:1 against the dark one, and 1.63:1 and 1.81:1 against the fill
behind it. The label's seconds carry the wait, and WCAG 1.4.11 asks nothing
of a disabled control.

| At 50% over the sheet                                 | Light (`#ffffff`) | Dark (`#242424`) |
| ----------------------------------------------------- | ----------------- | ---------------- |
| `--ui-surface-sunk` (`#f4f4f4` / `#2b2b2b`)           | 1.05:1            | 1.05:1           |
| `--ui-hairline` (`#ececec` / `#333333`)               | 1.09:1            | 1.10:1           |
| `--ui-hairline-strong` (`#e2e2e2` / `#3a3a3a`)        | 1.13:1            | 1.16:1           |
| `--ui-ink-tertiary`, the edge (`#8d8d8d` / `#7a7a7a`) | 1.71:1            | 1.90:1           |

_Measured 2026-11-16 — Musubi's `App.css` values (`:root` and `.dark`),
composited at 0.5 over the sheet's `--card`, contrast by the WCAG 2 formula;
`CheckEmailView.layout.browser.test.tsx` reads the fill and the edge back from
Chromium as the painted `--ui-surface-sunk` and `--ui-ink-tertiary`._
