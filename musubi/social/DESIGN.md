# Design — Musubi Social

A locked design system for the `@musubi/social` app. Every screen reads this file
before it changes visual style. Do not regenerate per page — extend or amend
this file when the system needs to grow.

The system is deliberately near-monochrome and typographic: SF Pro, a tight
grey ink hierarchy, two corner radii plus a pill, and nothing else competing
for attention. It is scoped to `@musubi/social` only — it lives in
`src/App.css` and per-screen class overrides, and never edits the shared
`@shared/ui` primitives (those are used by cire and pulse too).

Each section states its rules. Where the code does not meet one yet, a "Where
the app does not follow this yet" list says so, with the issue that fixes it
where one exists. Those lists name known breaks; they do not claim to name
every one.

## The one design law

Ink carries the hierarchy; colour only marks status. A screen tells its parts
apart by grey, size and weight, never by a hue. The only hues are the status
colours in §Colour, each held to the uses named there.

## Genre

modern-minimal (utility app · left-rail workbench on desktop · bottom-tab
shell on mobile)

No glass (translucent) surfaces yet: with near-monochrome screens and little
imagery behind an overlay, glass shows nothing. Propose it, with a tappable
prototype, once screens carry colour, imagery or richer icons behind overlays
(englishstreetventures/osn#2268). Pulse takes glass first.

## Colour

### Ink hierarchy

Three greys carry all hierarchy. Values are in `src/App.css` (`:root` for
light, `.dark` for dark).

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `--foreground` (`text-foreground`) | `#292929` | `#f2f2f2` | primary text; also `--primary`, the filled-CTA background |
| `--muted-foreground` (`text-muted-foreground`) | `#5d5d5d` | `#a3a3a3` | secondary text (subtitles, descriptions) |
| `--subtle` (`text-subtle`) | `#8d8d8d` | `#7a7a7a` | resting icons and ornaments, and an unchosen choice's edge (§Choices); never text a reader needs |
| `--background` | `#ffffff` | `#1c1c1c` | the page |
| `--card`, `--popover` | `#ffffff` | `#242424` | cards, dialogs, menus |
| `--muted` (and `--secondary`, `--accent`) | `#f4f4f4` | `#2b2b2b` | hover and fill surfaces |
| `--border` | `#ececec` | `#333333` | hairline rule |
| `--input` | `#e2e2e2` | `#3a3a3a` | control borders |
| `--ring` | `#5d5d5d` | `#a3a3a3` | focus ring |

Text a reader needs — a handle, a status, a hint, a "Searching…" line — takes
`text-muted-foreground`, never `text-subtle`. `--subtle` is for resting icons
and ornaments, and clears 3:1 (WCAG 1.4.11's floor for an icon) on every
ground it rests on:

| `--subtle` | on `--background` | on `--card`, `--popover` | on `--muted`, `--secondary`, `--accent` | on `muted/60` over the page |
| --- | --- | --- | --- | --- |
| Light `#8d8d8d` | 3.32:1 | 3.32:1 | 3.02:1 | 3.13:1 |
| Dark `#7a7a7a` | 3.97:1 | 3.62:1 | 3.30:1 | 3.57:1 |

*Measured 2026-11-07 — `contrastRatio` from `@shared/color` over the `App.css`
values; `muted/60` composited first, each sRGB channel `0.6 × muted + 0.4 ×
--background`. `tests/styles/design-token-contract.test.ts` re-checks 3:1 on
the five contract grounds in both themes.*

`text-subtle` rests in six places: the rail's small-caps "Social" tag, part of
the wordmark, which WCAG 1.4.3 exempts as a logotype (`RailHead` in
`ShellFrame.tsx`, drawn by the rail and its loading frame); the
rail's and the bottom bar's resting nav icons (`Sidebar.tsx`, `MobileNav.tsx`);
the theme menu's option icons (`ThemeToggle.tsx`); the account menu's plus
beside "Add a profile" (`AccountMenu.tsx`); and the organisation list's
row chevron (`OrganisationsPage.tsx`).

### Borders

- A bare `border` (any side) draws the hairline, `--border`. `App.css` sets
  `border-color` in its base layer; Tailwind's preflight leaves it at
  `currentColor`, which would draw ink.
- A bare-bordered text field (`input`, `textarea`, `select`) keeps the ink
  edge, `currentColor`. Its fill is the ground's, so the edge alone shows where
  it is, and `--input`, the edge `@shared/ui`'s `Input` draws, sits under the
  3:1 a control's boundary needs (§The contrast contract).
- `@shared/ui`'s `OtpInput` draws an empty box's edge in ink at 55%, which
  holds 3:1 against the box's fill and the sheet around it in both themes.
- A class that names a colour (`border-border`, `border-input`,
  `border-foreground`) wins over both, since utilities outrank the base layer.
- A menu's separator (`@shared/ui`'s `DropdownMenuSeparator`, in the account
  menu) is a 1px fill in `--ui-hairline`, which Musubi maps to `--border`, and
  draws no border of its own: the hairline in both themes, not the panel's
  ink. `AccountMenu.tsx` passes it no class.

### Status colours

Three hues, each held to its uses:

- **Success** — `text-success` in app code, `text-ui-success` in shared parts
  (`--toast-accent-success`: `oklch(48% 0.13 150)` light, `oklch(78% 0.13 150)`
  dark). Ink for a confirmed good state. Uses today: "Verified by Musubi" on
  `/authorize` (`AuthorizePage.tsx`), "@handle is available" in `@shared/ui`'s
  `UsernameInput`, and the accepted border of `OtpInput`.
- **Warn** — `--toast-accent-warn` (`oklch(52% 0.12 75)` light,
  `oklch(80% 0.12 75)` dark). Ink inside `@shared/ui`'s `Notice`
  (`tone="warn"`) and only there: its words and its circled "!" mark, on the
  notice's own wash (`ui-warn/5`, edged `ui-warn/20`). Everywhere else warn
  is a border and a wash, never ink. Uses today: the legal pages' draft
  notice (`Notice tone="warn" size="sm"`, `LegalDocument.tsx`);
  `RecoveryCodesView`'s "You don't have any recovery codes yet.", its
  running-low line and its used-every-code line, and `PasskeysView`'s
  "You don't have any passkeys yet." (all `Notice tone="warn" size="sm"`); and the security-events banner (`border-ui-warn/40 bg-ui-warn/10`, in
  `@osn/auth-ui`'s `SecurityEventsBanner`), a wash with no warn ink.
  One fill is warn's too: the warning toast's triangle (`@shared/toast`),
  `--toast-mark-warn`. In light it is amber, `oklch(66% 0.14 70)`, not the
  warn ink, which reads brown as a fill that small (the owner's call,
  englishstreetventures/osn#2644: "The light mode warning could be more
  orange/yellow it's quite dull"), at 3.20:1 on `--popover`, with its "!"
  painted in `--popover-foreground`, 4.54:1 on the amber. In dark it is the
  warn ink, and its "!" the surface. `tests/styles/design-token-contract.test.ts`
  holds both pairs, 3:1 and 4.5:1, in both themes.
- **Red** — `--destructive`. Remove and delete: the `destructive` Button (red
  fill, at rest) and `ghostDanger` (red ink on hover only, with no hover fill — red text never
  sits on `--muted` — for a Remove repeated
  down a list). One more `destructive` Button: "Sign out everywhere else" in
  Settings → Security's confirm sheet, which ends every other device's
  session at once (the dispatch brief for #2055: "Destructive confirm uses
  destructive variant"). A single device's Sign out stays `outline`.

Red text also renders as the error line: `@shared/ui`'s `Notice`
(`tone="danger"`, which paints `--ui-danger` through the contract) in the
failed-load lines, on `/authorize`, in the shell's notices and in the auth
views (§Empty states and failed loads, §Auth surfaces); and as the shell
frame's failed-load line, a `text-destructive text-meta` line
(`ShellFrame.tsx`, §Layout). It sits on the page, a card or a popover, never
on `--muted`, `--secondary` or the warn wash, where light danger ink falls
under 4.5:1 (the table below).

Success as ink, on each of the contract's five grounds, ink on the warn
wash, and warn ink on a warn `Notice`'s wash:

| | Light: `--background`, `--card`, `--popover` | Light: `--muted`, `--secondary` | Dark: `--background` | Dark: `--card`, `--popover` | Dark: `--muted`, `--secondary` |
| --- | --- | --- | --- | --- | --- |
| Success ink | 6.16:1 | 5.60:1 | 8.95:1 | 8.15:1 | 7.44:1 |
| Danger ink (`--destructive`) | 4.77:1 | **4.34:1** | 5.90:1 | 5.37:1 | 4.90:1 |

| On the warn wash (`warn/10` over `--background`) | Light | Dark |
| --- | --- | --- |
| `--foreground` | 12.69:1 | 12.50:1 |
| `--muted-foreground` | 5.75:1 | 5.55:1 |
| `--destructive` | **4.16:1** | 4.85:1 |

| On a warn `Notice`'s wash (`warn/5` over `--background`) | Light | Dark |
| --- | --- | --- |
| Warn ink (`--toast-accent-warn`) | 5.25:1 | 8.20:1 |

*Measured 2026-11-06 (danger 2026-11-09, warn ink on the `Notice`'s wash
2026-11-10) — `contrastRatio` from `@shared/color` over the `App.css` values
above; a wash is composited first, each sRGB channel `0.1 × warn + 0.9 ×
--background` (`0.05` and `0.95` for the `Notice`'s).
`tests/styles/design-token-contract.test.ts` re-checks the 4.5:1 floor for
success and warn on all five grounds in both themes, for danger ink on the
five grounds, expecting it to fall short only on light `--muted` and
`--secondary`, and for warn ink on the `Notice`'s wash in both themes, with
the wash's strength read from `notice.tsx`.*

### The contrast contract

`tests/styles/design-token-contract.test.ts` parses `App.css` and checks every
role in the `@shared/design-tokens` contract in both themes: body ink, success
and warn at 4.5:1 on every ground and surface, the focus ring at 3:1, and ink
on a fill against that fill. It also checks danger ink, which the contract
holds only as a fill, at 4.5:1 on the grounds an error line sits on, and warn
ink at 4.5:1 on a warn `Notice`'s wash, the one place warn is ink. One role
carries a waiver, with its reason in the test: `--ui-hairline-strong`, which
takes `--input` (1.30:1 on the page in light, against a 3:1 floor). No base
rule draws it on an element that does not name it (§Borders). The edge of a
drawn choice is a role of its own, `--ui-choice-edge`, measured with the
rest at 3:1 and unwaived (§Choices).

## Typography

- **Face** — SF Pro, via the system stack `-apple-system, BlinkMacSystemFont,
  "SF Pro Text", "SF Pro Display", …`. No web-font download; real SF Pro on
  Apple devices, graceful fallback elsewhere. (Apple's own optical split —
  SF Pro Text ≤19px, SF Pro Display ≥20px — happens automatically.)
- **Weights** — 400 (regular) and 500 (medium) only. No semibold/bold.
- **Tracking** — `-0.15px` everywhere (set on `body`, baked into each type token).
- **Scale — four sizes only.** Use the semantic utilities, never raw `text-lg`,
  `text-xl`, `text-base`, or arbitrary `text-[Npx]`.

  | Utility | Size / line-height | Role |
  | --- | --- | --- |
  | `text-display` | 24 / 30 | page titles (`h1`) in the shell, `/authorize`'s client name (the `h1` on every screen that decides: sign-in, account, chooser, consent, and the deletion window), large avatar initials, a number the person carries to another screen (`CheckEmailView`'s, and the numbers `ConfirmLinkPage` offers to pick from, in tabular figures; larger than the heading above them on purpose) |
  | `text-title`   | 14 / 20 | person & org names, section headers, default Button labels; card and dialog titles at the size and 500, on their own leading (Dialog and card titles, below); the `h1` of a bare route whose page is one card (`/authorize`'s dead end and its load-error card; the emailed-link confirm page; `/recovery/disown`) |
  | `text-body`    | 13 / 18 | nav, tabs, `size="sm"` Button labels, body copy, subtitles |
  | `text-meta`    | 12 / 16 | handles, timestamps, captions, helper text |

- **Names and section heads** — a person's or an organisation's name, wherever
  it stands for them in a row or a card, is `text-title` at 500: the
  organisations list, the roster, search results (the page and the rail's
  panel), Settings' profile card, and `/authorize`'s account screen, profile
  chooser and consent screen, and the headings over Settings' connected apps.
  The handle under it is `text-meta` in `text-muted-foreground`. A heading that
  opens a section inside a page ("Members", "Signed in as", `/search`'s
  "People" and "Organisations") takes the same step and weight, in
  `text-foreground`. A shell page's `h1` is `text-display` (§Layout).
  `/authorize`, which has no shell, leads with the
  app's name on its client card at `text-display` and 500, so the app the
  reader is signing in to is the screen's first word ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2034#issuecomment-6680062893), 2026-11-06), breaking anywhere since the app chose the words; the screen's own heading under it
  is an `h2` at `text-title` and 500 (the sign-in panel's title, "Signed in
  as", "Choose a profile", the deletion window's heading), each but the last
  drawn by `@osn/auth-ui`'s `AuthHeader` with `host="page"`, so the `h1` is
  the screen's largest heading on every screen
  (`tests/pages/AuthorizeScreens.browser.test.tsx`). The rail's account
  trigger is shell chrome and keeps its own size.
- **Words someone else wrote break anywhere** (`wrap-anywhere`), so a name
  with no space in it, or a pasted address, stays in its column: `/authorize`'s
  client name; an organisation's name in its page's `h1`, which its admins
  write; in the deletion flow, an app's words for an open action and for
  each of its choices (`OpenActionCard.tsx`); and the app's name in the line
  the deletion window adds on `/authorize`. A button's label never wraps, so
  an app's name in one ends in an ellipsis instead, where the whole name is
  on screen elsewhere (Back to <app> under the client card, §Layout).
- **Dialog and card titles** — `@shared/ui`'s `DialogTitle` and `CardTitle`
  are `text-title`'s 14px at 500. Both set their size with `--ui-text-md` and
  their weight with `--ui-weight-title`, which the contract block in `App.css`
  maps to `--text-title` and 500 (§Token contract); a call site sets neither,
  and `shadcn/no-restyle` refuses a type class on either. `--ui-text-md`
  carries the size and not the step's 20px leading: `DialogTitle` inherits the
  body's 18px, and `CardTitle` keeps the shared part's `leading-none`, 14px.
- **Consent marks** — `/authorize`'s "Verified by Musubi" and its "Third-party
  app" chip (§Chips) are `text-meta` at 500, so neither reads quieter than the
  other.
- **Buttons** — `@shared/ui`'s Button sets its label at `--ui-text-base`,
  which Musubi maps to `text-title` (14px), weight 500; `size="sm"` steps down
  to `--ui-text-sm`, `text-body` (13px).
  `tests/styles/token-contract.browser.test.tsx` holds the default size.
- **Text fields** — `@shared/ui`'s `Input` sets 14px (`--ui-text-base`) at its
  default size; below 768px Musubi's mobile input exception raises it to 16px.
  `OtpInput`'s digits read `--ui-text-md`, which is also `--text-title`, so
  they are 14px from 768px and 16px below, as `Input` is.
- **Mobile input exception** — form controls (`input`, `select`, `textarea`)
  render at **16px** below 768px (app-scoped rule in `App.css`), and so does
  the box `@shared/ui`'s `ProfileHandleInput` draws, so its "@" stays the
  typed text's size on a phone. Mobile Safari zooms the page when a focused
  control is under 16px; this is the one sanctioned deviation from the
  four-size scale. Never fix the zoom with `maximum-scale` — that breaks
  accessibility zoom.
- **Shared parts** — the contract has seven steps where the app has four.
  Musubi maps the four where they belong, puts `--ui-text-md` on the title
  step beside `--ui-text-base` (the size shared titles ask for), and fills the
  steps above by continuing its own progression (§Token contract), so a shared
  part that asks for `lg` or `2xl` gets 20px or 32px. No shared part in
  Musubi draws at 16px except a form control below 768px.
- **Legal prose** — the body of `/privacy` and `/terms` sits in `.prose-legal`
  (`App.css`, components layer), which `LegalDocument.tsx` puts round the body
  alone, not the title, draft notice or "Last updated" line above it. `h2` is
  `text-title` at 500 with 32px above and 8px below; `h3` `text-body` at 500,
  20px above and 4px below; paragraphs and list items `text-body` at a 1.65
  line height (`leading-ui-relaxed`, 21.45px), paragraphs 12px apart; lists
  take discs or numbers, indented 20px; `strong` is 500. The line height is
  the one place the scale's own leading gives way: a page of 13px text at 18px
  reads as a wall. The head above the body is a page head (§Layout): the
  title `text-display` at 500, "Last updated" a `text-body` subtitle in
  `text-muted-foreground`, and the draft notice a warn `Notice` at `sm`
  (§Status colours): 13px on a 1.5 line height, "Draft" at 500.

Where the app does not follow this yet — known breaks include:

- `@shared/ui`'s `AvatarFallback`: weight 600.

## Radii — two families + pill

- **8px** (`--radius`, `rounded-lg`/`rounded-md`) — nav items, list rows
  (`/authorize`'s bordered profile rows among them), dropdown triggers, small
  controls; text fields (`@shared/ui`'s `Input`, `Textarea` and `Select`, and
  `OtpInput`'s boxes, through the contract's `--ui-radius-field`, which Musubi
  maps to `--radius-md`); through `--ui-radius-md`, `@shared/ui`'s Popover and
  menu panels; the rows inside those menus (the account menu's and the theme
  menu's), through the contract's `--ui-radius-menu-row`, which Musubi maps to
  `--radius-md` ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2103#issuecomment-7164167974),
  2026-11-26), so the rows take 8px while the drawn Checkbox's box, which
  reads `--ui-radius-sm`, stays at 6px; and the rail search's results panel
  (`GlobalSearch`), a floating panel drawn as the menus are: `rounded-md`,
  `bg-popover`, `shadow-md`. A bordered row nested inside a card takes 8px
  too, the card's own corner already spent; a row standing alone takes 16px ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2034#issuecomment-6680062893), 2026-11-06): `@osn/auth-ui`'s Settings rows, Settings'
  connected apps and Settings' profiles, each a `Card radius="md" padding="sm"`
  inside Settings' card, and the new recovery codes' well.
- **16px** (`rounded-card`; the contract's `--ui-radius-lg`) — card surfaces
  (`@shared/ui`'s `Card`: Settings' sections, Discover's suggestions, the
  organisations list's rows, `/authorize`'s scope rows and its dead-end and
  error boxes), dialogs, empty
  states. No card takes a hover wash: one that is a link says so with its
  chevron (below). A row that is a link or a button, and not a `Card`, does
  take one.
- **A card that is a link** — the organisations list — is a `Card`
  (`padding="sm"`) inside its `<A>`. `Card` owns its fill and padding (the
  `shadcn(no-restyle)` lint refuses a colour or padding class on it), so it
  takes no wash: its chevron turns from `--subtle` to full ink on hover and
  press (`group-hover:`, `group-active:` from the link), and the link's focus
  outline follows its 16px corner. Never a hand-drawn bordered box to win the
  wash back: that box has no fill, so in dark it loses the card's raised
  ground.
- **pill** (`rounded-pill`; the contract's `--ui-radius-control` and
  `--ui-radius-pill`) — every Button variant, `ghost`, `ghostDanger` and
  `link` included (the radius sits on Button's base class,
  `shared/ui/src/ui/button.tsx`); chips (§Chips); a person's avatar
  (§Avatars). An organisation's avatar takes 8px (§Avatars).
- **6px** (`--ui-radius-sm`) — not a family: the corner of a small mark,
  `@shared/ui`'s drawn Checkbox box, 16px, which at 8px would read as a radio
  button. The owner kept it at 6px when menu rows moved to 8px ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2103#issuecomment-7164167974),
  2026-11-26). No row, card or control takes it.
- **Sheets** — below `md`, dialogs render as bottom sheets: 16px top corners
  (the contract's `--ui-radius-sheet`, which Musubi leaves to fall back to
  `--ui-radius-lg`) with square bottom corners at every width up to 767px,
  pinned to the bottom edge (see Responsive layout).

`tools/e2e` reads a theme-menu row at 8px (`musubi-surfaces.ts`) and the
drawn "Delete everything" box at 6px (`musubi-account-deletion`).

Where the app does not follow this yet — known breaks include:

- `Notice`'s `sm` and `md` boxes (the shell's "You've been signed out." and
  the legal pages' draft notice) take `--ui-radius-sm`, 6px. The token stays
  6px because `@shared/ui`'s drawn Checkbox, a 16px box, reads it too, and
  would turn round at 8px.

## Chips

A word that names a role or a kind is `@shared/ui`'s `Chip`,
`variant="outline" treatment="tag"` in the neutral tone: a hairline edge,
secondary ink, 12px (`--ui-text-xs`, which Musubi maps to `text-meta`), set as
written in sentence case, on the pill corner. Uses today: the roster's role
("Admin", "Member", from `ROLE_LABEL` in `OrgDetailPage.tsx`, never the API's
raw value), "Member" on an organisation the searcher belongs to (`/search`
and the rail's results panel, `SearchResultRows.tsx`), `/authorize`'s
"Third-party app", "Main profile" on the account's main profile and "Active"
on the profile in use in Settings' profiles (`ProfilesSection.tsx`), "Main
profile" on the main one's heading in Settings → Connected apps
(`ProfileApps.tsx`), and "This
device" on the current device's row in Settings → Security's session list
(`@osn/auth-ui`'s `SessionsView`, which draws it as this tag in
place of a Sign out, the owner's D20 A).

- **Not filled.** The filled neutral chip paints `--ui-surface` at 60%, which
  Musubi maps to `--card`: white on a white page, so its shape vanishes in
  light.
- **Not small caps.** The rail's "Social" tag is the only small-caps label,
  and a chip's word reads as written.
- **Never `@shared/ui`'s `Badge`.** Three of its four variants fill the pill,
  the default with the accent, which in Musubi is ink: a black pill holding a
  white word, the look of a primary Button. `outline` fills nothing, but sets
  its word in full ink at 13px (`--ui-text-sm`) and the title weight, 500,
  where a chip's word is secondary ink at 12px and 400. A word that names a
  role is the outline chip above.
- **Weight.** A chip's word is 400, except "Third-party app": a trust mark
  beside a name the app chose for itself, it keeps 500, the weight of the
  consent screen's other mark (§Typography, Consent marks). The weight comes
  from a `font-medium` span inside the chip; `Chip`'s `class` is for layout
  only.
- **Not in a menu row.** The account menu says "Main profile" in plain words,
  `text-meta` in `text-muted-foreground`: a chip's 22px stands taller than the
  row's 20px line, and its edge and padding take 18px from a name and a handle
  that have about 90px between them (§Layout, The account menu).
- **Nor in a row of `/authorize`.** The main profile's row in the chooser and
  on consent says "Main profile" in the same plain words, on the handle's
  line, 8px after it (`ProfileIdentity`). A chip there would make the row
  taller than the others, and beside Change at 320px it would leave the name
  no room. The words are never cut: a long handle gives way to them and ends
  in an ellipsis, since the name and the avatar still tell the rows apart. On
  a profile with no display name they stand alone on that line. They come last
  in the row, so they end the radio's name ("Ada Lovelace @ada Main profile").

## Icons

- **14px** (`h-3.5 w-3.5`) — sidebar navigation icons, and the copy glyph
  that leads a Copy button's word in Settings → Security (the recovery codes'
  and the setup key's, `@osn/auth-ui`'s), `@shared/ui`'s `CopyGlyph` at
  `tone="tertiary"`: the resting icon's `--subtle`, 8px before the word,
  which keeps the button's ink
- **20px** (`h-5 w-5`) — card / content icons (row chevrons, etc.) and the
  mobile bottom-tab-bar icons
- Inline SVG, `stroke="currentColor"`. A resting icon takes `text-subtle`; the
  label beside it takes `text-muted-foreground` (the rail's links, the bottom
  bar's tabs). An active nav item draws icon and label in `text-foreground`,
  and marks itself with a shape as well: the rail's with the `bg-muted` fill,
  the bottom bar's with a 2px bar along its top edge (§Responsive layout).
- **Never a font glyph.** A "✕", "✓" or "›" takes the font's shape, size and
  baseline, which differ from face to face and from the icon boxes above, and
  a screen reader may read its name. A close is `@osn/auth-ui`'s
  `DismissButton`, a 14px cross in a `ghost` icon Button 28px square from `md`
  and 40px below, which the recovery-codes prompt and the add-a-profile card
  both draw; an add is a 14px plus in a 20px box (the account menu's "Add a
  profile").
  `tests/styles/no-glyph-icons.test.ts` fails on a glyph or a character
  reference for one anywhere in `src/` outside comments. `@shared/toast`
  draws its tone marks and its close cross as SVG too. `@osn/auth-ui` reads
  its own `src/` the same way.

## Avatars

A person's avatar is a circle and an organisation's a square with 8px
corners, so the two never read as one kind (the owner's D5 B, [#2034's first
comment](https://github.com/englishstreetventures/osn/issues/2034#issuecomment-6680062893),
2026-11-06). Two parts draw every avatar in the app, both in
`src/components/Avatars.tsx`:

- **`ProfileAvatar`** — a person: `@shared/ui`'s round `Avatar`.
- **`OrgAvatar`** — an organisation: its own square frame (`rounded-md`,
  8px), since `Avatar` draws circles only and owns its shape
  (`shadcn/no-restyle` refuses a corner class on it); the picture and the
  initials inside are `@shared/ui`'s `AvatarImage` and `AvatarFallback`.

Both draw the picture when there is one and it loads, and the initials
otherwise — one or the other, never both. The initials are one rule,
`profileInitials` (`src/lib/utils.ts`): the first two characters of the name a
reader sees (the display name, else the handle; an organisation's name),
upper-cased, a character being what a reader counts as one, so a joined emoji
or a letter with a combining mark stays whole (`tests/lib/initials.test.ts`).
An avatar beside the name it stands for is hidden from a screen reader
(`decorative`), which hears the name once: the rows that name a profile, the
rail's account trigger and Settings' profile card. The top bar's avatar is a
trigger with no words beside it, so the trigger carries its own name
("Account menu, @handle") and its avatar is hidden too. The call site sets
the size alone, never a margin (a gap beside the avatar is its wrapper's):
36px in a list row, 32px in the roster and the rail's search, 40px on an
organisation's or a suggestion's card and the top bar, 56px heading an
organisation's page, 64px heading Settings' profile card (initials at
`lg`), 20px in the account menu. The account menu's 20px circle takes the
first character alone (`letters={1}`): two at the smallest type step, 12px,
overflow it ("MW" is 22.4px wide and "WW" 23.6px, and "山田" and two joined
emoji wrap onto two lines), and `tests/components/AccountMenu.browser.test.tsx`
holds one line inside the circle for "MW", "WW", "山田" and a joined emoji.
`tools/e2e` reads an organisation's 8px corners on the list, its page and a
search result, and a person's circle in the roster (`musubi-surfaces.ts`).

*Measured 2026-11-26 — a `Range` over the initials in the account menu's
20px circle, Chromium (Vitest browser tier, `AccountMenu` at 390px, Musubi's
`App.css`), with two characters: "MW" one line 22.4px, "WW" 23.6px, "山田"
two lines of 11.4px, two joined emoji two lines of 14.9px.*

## Theme (light / dark)

Follow the system theme by default; the fallback is **dark**. Light is shown
only when the OS explicitly asks for light, or the user opts into light.
`prefers-color-scheme: dark` and "no preference" both resolve to dark.

- Preference (`system` / `light` / `dark`) persists in `localStorage` (`osn-theme`);
  default is `system`. Resolution lives in `src/lib/theme.ts` (`resolveTheme`).
- A synchronous mirror in `index.html` sets `.dark` before first paint (no flash).
  Keep the two in sync.
- The three-grey ink hierarchy inverts in `.dark` (paper `#1C1C1C`, ink `#F2F2F2`,
  etc.) in `App.css`; type/radii/spacing are theme-agnostic.
- Opt-in control: the `ThemeToggle` (System / Light / Dark) in the sidebar
  header and in the mobile top bar: a ghost icon Button opening `@shared/ui`'s
  `DropdownMenu`, one radio row per choice (`DropdownMenuRadioGroup`), so it
  draws the account menu's rows, focus and trailing check, and a screen reader
  hears which theme is on (`menuitemradio`, `aria-checked`), as it hears which
  profile is (§Layout, The account menu).
- `resolvedTheme()` (`src/lib/theme.ts`) is the scheme on screen, as a signal.
  A third party's widget that takes a theme (Turnstile) is given it, never
  `themePref()` or the device's.

## Focus

Every element the keyboard reaches shows a focus mark on `:focus-visible`,
drawn in `--ring` (the contract's `--ui-focus`), which the contrast contract
holds at 3:1. A focus mark appears at once, never animated.

- **The base rule.** `App.css` outlines every `:focus-visible` element from
  its base layer: 2px solid `--ui-focus`, 2px off (`--ui-focus-width`,
  `--ui-focus-offset`). It reaches the elements the browser outlines anyway —
  links, buttons, form fields, a `<summary>` — so a control drawn by hand needs
  no focus class to show one. The account-menu triggers in the rail and the
  phone top bar take it this way.
- **Inset where a box clips.** Where an outline 2px outside the element would
  be cut off, the call site adds `focus-visible:-outline-offset-2`, which draws
  the same ring just inside the element. Today: the bottom bar's tabs, whose
  cells run to the screen's edges (`MobileNav`); and `SectionTabs`, whose row
  scrolls sideways.
- **Parts that draw their own.** `@shared/ui`'s parts draw focus from the
  utilities layer, which outranks the base rule, so each shows one mark, not
  two: Button a ring (`ring-2 ring-ui-focus`) with its outline hidden
  (`outline-hidden`), the text fields a ring 2px off, and a menu row (the
  account and theme menus) the sunk fill, its outline hidden while it has
  focus. A hand-drawn control that wants the ring instead writes
  `focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden`.
  A profile choice's radio draws the house outline round its circle, as every
  drawn radio does (§Choices).
- **Where focus goes when a dialog opens.** To its first control, the
  dialog's default, which a footer's Cancel never is unless the dialog has nothing
  before it ("Generate a new set?", the remove-friend dialog, the roster's
  removal): a form dialog
  opens on its first field. The
  step-up sheet puts it on "Use passkey" itself (`initialFocus`), since its
  other factors come first in the page. The sign-in and create-account dialogs open
  with focus on the dialog itself (`AuthDialogs`, `initialFocus="content"`): their
  first control is a text field, which would raise a phone's keyboard over
  the sheet, or the "i" beside Email. A screen reader hears the dialog's
  name, and Tab reaches the first field. A view change inside the sign-in
  dialog moves focus as `osn/auth-ui/DESIGN.md` §9 says: to the new view's
  first field, or to Continue when the identifier comes back filled in
  ([the owner's call](https://github.com/englishstreetventures/osn/issues/2050#issuecomment-7267301999),
  2026-11-30).
- **Where focus goes when a dialog closes.** Back to the element that had it
  when the dialog opened, if it is still in the page: `@shared/ui`'s `Dialog`
  does this for every app dialog, none of which has a `DialogTrigger`. A
  shell dialog whose opener has
  gone — the shell switched while the dialog was open — gives focus to the
  current shell's control for the same dialog, which carries
  `data-dialog-return="sign-in" | "register"` (the shells' Sign in and Create
  account buttons). After a sign-in succeeds, or a removal takes the row that
  opened it, neither exists, and focus stays on the page.
- **Where focus goes when a menu closes.** Back to its trigger
  (`DropdownMenuTrigger`), after Escape, a chosen row or a press outside,
  choosing a profile in the account menu included: the trigger stays while
  the switch runs. A menu open as the window crosses 768px goes with its
  shell, and focus falls to the page. "Add a profile" opens its sheet only
  after the menu has closed and handed focus back to the trigger, so the
  sheet, as it closes, gives focus back to the trigger; if the shell switched
  while the sheet was open, to the account trigger of the shell now drawn.
  Opening the menu again before it has left drops the sheet.
- **Contrast themes.** Windows forced colours drop the ring and the fill, and
  `outline-hidden` there is a 2px system-colour outline, so a `Button` or a menu
  row still shows focus, and a drawn radio's outline is an outline already. `outline-none` removes that outline
  too: never pass it to an element that draws a ring.

## Motion

The app adds colour and opacity transitions only, and no spatial motion of its
own, with four exceptions: three are `@shared/ui`'s, the orb, drawn by a busy
button and one splash (§The orb), the press (below), and a dialog below `md`,
which slides up and down as a sheet and follows a finger dragged down it
(below); one is `@osn/auth-ui`'s, the fill that empties behind an emailed
link's Resend as it waits (below). The app draws no `Switch`, whose thumb slides
on a timing of its own, off the contract's `--ui-dur-*` and `--ui-ease-*`: an
on/off is a `Checkbox` (§Choices). Rows, tabs and controls fade their colours
with `transition-ui-colors`
(`App.css`): Tailwind's `transition-colors` with `outline-color` left out, the
same utility each cire app defines. Never `transition-colors` or
`transition-all` on anything that takes focus: both fade the outline, so the
focus mark arrives late. `@shared/ui`'s `ProfileHandleInput` — every handle
field (§Form fields) and both search fields — fades its "@" from the
placeholder ink to the text ink as the first character lands, and back when
the field empties, over `--ui-dur-fast` (120ms) on `--ui-ease-out`; under
reduced motion it turns at once. The clear "×" in a search field takes the
text ink under the pointer on the same 120ms fade on `--ui-ease-out`, and at
once under reduced motion: the owner's choice, so the "×" moves as the "@"
does (#2930, comment 7904280877). A loading placeholder is `@shared/ui`'s
`Skeleton` (§Empty states and failed loads), which pulses in opacity and
stands still under reduced motion. What replaces it arrives at once, with no
fade, and so do an error line and a step that replaces another (a sign-in
step, the authenticator's setup, a step-up's code, a step of the account's
deletion): a fade would only hold back what the reader is waiting for, and the
jump in height it leaves could be bridged only by spatial motion.

On the emailed-link page (`/verify/:requestId`) the loaded shape is the whole
card, so the placeholder is one `Skeleton` standing for a card
(`ResponsiveSkeleton`), at the ready card's height with five numbers on a
360–430px phone and on desktop: 590px below `md` and 560px from it (147.5 and
140 spacing steps). The product name above it stays put when the card arrives.
Meanwhile the page's live region says "Checking this link…".

*Measured 2026-11-14 — the ready card's `getBoundingClientRect().height` in
Chromium (Vitest browser tier, `VerifyEmailLinkPage` on `/verify/:requestId`
with five two-digit numbers, Musubi's `App.css`): 608.5px at 320px wide;
590.3px at 360, 375, 390, 414 and 430px; 572.1px at 600 and 767px; 560.1px at
768 and 1280px. At 320×640 the column is taller
than the screen either way, so the name does not move;
`tests/pages/VerifyEmailLinkPage.layout.browser.test.tsx` holds it at 320×640,
390×844 and 1280×800.*

**Sheets slide; cards and menus fade, with no scale.** Below `md` every
dialog is a sheet (`ResponsiveDialogContent`, and `@osn/auth-ui`'s four,
§Responsive layout), and it slides up from the bottom edge as it opens and
back down as it closes, as an iOS sheet does: the owner's choice ("B: slide
up"), recorded on #2045 on 2026-11-13. It rises from its own height below the
edge over `--ui-dur-slow` (320ms) and falls over `--ui-dur-base` (200ms),
both on `--ui-ease-sheet` (`cubic-bezier(0.32, 0.72, 0, 1)`), at full opacity
and with no scale. The scrim fades in and out on the same pace and curve.
Closed part-way up, or reopened part-way down, the sheet turns round from
where it is. The slide is `@shared/ui`'s, on every app's sheets; Musubi adds
no class for it, and its scale tokens do not touch it.

From `md` the same dialog is a centred card, and a card, Popover (the
sign-up form's `InfoPopover`) and the default menu (the account and theme
menus) change their opacity alone as they open and close, the owner's
decision on #2034. The contract block in `App.css` maps `--ui-scale-enter`
and `--ui-scale-exit` to 1, so the shared `zoom-in` and `zoom-out` scale
nothing (`wiki/shared/design-tokens.md` §Motion); a call site adds no motion
class. The timing is the contract's: in over `--ui-dur-fast` (120ms) on
`--ui-ease-out`, out over `--ui-dur-exit` (80ms) on `--ui-ease-exit`, which
carries the same curve. The scrim fades with the panel. A sheet carried
across `md` while open (a phone turned, a window resized) does not slide:
down across it, it sits on the bottom edge at once; up across it, the card
fades in at its new place.

Under reduced motion a sheet does not slide: it fades in and out with its
scrim, in place, on the same pace and curve (320ms in, 200ms out, on
`--ui-ease-sheet`), with no transform on any frame. The owner chose it on
2026-11-14: "you can do fade in and fade out for reduced motion right?
Otherwise sure nothing moves". The card, Popover and menus show and hide at
once (`tokens.css` sets their animations to `none`, and the sheet's
transitions to `opacity` alone). Only cire's `accent` menu look closes at
once, and Musubi draws none. On a browser older
than Chrome 117, Firefox 129 or Safari 17.5, which cannot read
`@starting-style`, a sheet appears at once and still slides out, or fades out
under reduced motion.
`tools/e2e/tests/support/musubi-surfaces.ts` holds the first frame of the
account menu, the create-profile sheet and the create-organisation dialog,
and the half-way frame of the menu and the sheet closing: the menu and the
card show no transform, and the sheet, at 390px, sits its own height below
the edge as it opens and part-way down half-way out, at full opacity and
unscaled.

**A sheet drags down to close.** Below `md` a finger or a pointer pressed on
a dialog's title row moves the sheet with it, one to one from the first
pixel, and its scrim fades by the share of the sheet's height it has moved.
Pressed in the body, it moves the sheet only when the body is scrolled to its
top and the first move is down, after 8px (4px for a mouse), from where the
sheet is then: a list that is scrolled scrolls, and a press in a text field
is the field's. No grabber bar is drawn; the title row is the handle, and
below `md` it shows the grab cursor and selects no text. Up past rest the
sheet gives on iOS's rubber band (`c·x·d / (d + c·x)`, `c` = 0.55). Let go
past a quarter of its height, unless the finger's last move was a flick back
up, or after a flick down of 0.4px/ms over at least 24px, it closes through
the same path as Cancel; otherwise it goes back. Either way it leaves the
finger on a critically damped spring with a 0.3s response, started at the
sheet's speed, with no bounce. The spring is the release's alone: Cancel,
Escape and the scrim keep the 200ms close on `--ui-ease-sheet` above. A sheet
that cannot close — the step-up, "Create a new profile" and the
delete-organisation confirmation while its call runs, and the sign-in sheet
while it holds a recovery session — gives on the band both ways and comes
back; a press on it while it springs back stops it under the finger once the
finger moves, and a tap goes through. A sheet already on its way out is not
caught: a close is final once let go, the owner's default on #2288. Under
reduced motion the drag still follows the finger; let go, a close fades where
the sheet was, and a return fades out where it is, moves to rest unseen and
fades back in, over `--ui-dur-base` in all, so nothing moves by itself. From
`md` the card never drags. Cancel, Escape and the scrim stay the ways out that
need no drag; while the sign-in sheet holds a recovery session, Escape and a
press on the scrim ask "Leave without a passkey?" first
(`osn/auth-ui/DESIGN.md` §6), and focus moving outside the sheet asks
nothing. The owner chose it on #2288 (2026-11-23): "Soft spring,
300-360ms", "Follows finger, fades on release", "Title row, plus body at its
top; no grabber", and for the thresholds "Yes, those numbers". The spring has
no token, since it differs with every release; `@shared/ui` samples it into
a `linear()` easing as it lets go (`wiki/shared/design-tokens.md` §Motion). A
close ends once 3px of travel is left, since nobody watches a sheet's last
pixels leave the screen: the owner's answer on #2288 (2026-11-23) to a spring
that otherwise ran past 360ms on taller sheets. So a close from rest at a
quarter of the sheet's height runs 279ms on a 200px sheet, 302ms on a 300px
one and 355ms on an 800px one. A return runs on to rest: 30px from rest takes
250ms.

*Measured 2026-11-23 — `settleCurve(0.25 × height, height, 0, { endWithinPx: 3 }).duration` and `settleCurve(30, 0, 0).duration` from `shared/ui/src/lib/spring.ts`, run with `bun` for heights 200 to 800px.*

`shared/ui/tests/dialog-drag.browser.test.tsx` holds the drag,
`tests/components/SecurityStepUp.browser.test.tsx` the step-up refusing it
while the passkey call runs and handing over only once the sheet has left,
and `tools/e2e/tests/support/musubi-surfaces.ts` drags the create-profile
sheet (Settings' add-a-profile card) closed at 390px.

**A dialog's scroll edge follows the scroll.** Under the header of a dialog
taller than its 85% cap, the 16px fade (§Responsive layout, Dialogs) comes in
with the scroll: its opacity rises from 0 at the top to whole over the first
16px scrolled and holds to the end, so it moves only as the reader's own
scroll does and changes nothing but opacity. Under reduced motion it ramps
the same way, since it moves nothing and runs on no clock: the owner's choice
on #2391 (2026-11-18), "Ramp, same as normal". It is `@shared/ui`'s, on a
scroll timeline rather than a `--ui-dur-*` token (`wiki/shared/design-tokens.md`
§Motion).

**A button presses.** While a pointer or a held Space presses one of
`@shared/ui`'s `Button`s, it scales to 0.97 over `--ui-dur-fast` (120ms) on
`--ui-ease-out`, and eases back the same way when let go: the owner's decision
on #2034 (2026-11-14), for every app that draws `Button`. It is the button's
own, so a call site adds no class for it, and sets no `transition-*`,
`duration-*` or `ease-*` on a `Button`, which would replace the press's
timing. It sets `scale`, so a call site's `transform` stays. No press while a
button is disabled, busy or `aria-disabled`, nor at `size="inline"`, a link
inside a sentence (§Links), and under reduced motion no scale at all. The
overlay scale tokens do not reach it: `App.css` maps both to 1 and buttons
still press. The press is `Button`'s alone: the app's own rows, tabs and rail
links do not scale. `wiki/shared/component-library.md` §Press has the rest,
and `shared/ui/tests/button-press.browser.test.tsx` holds it.

**A link's wait empties.** On the "Check your email" step of sign-up,
recovery, step-up and email change, while Resend reads "Resend in {n}s", a
fill behind its label, in `--muted` (the button's own hover fill) led by a
2px edge in `--subtle` (an ornament, §Ink hierarchy), at the disabled button's
opacity, empties from full to nothing at an even pace over the whole wait,
and is gone as the label reads "Resend link". The fill alone measures 1.05:1
against the sheet there; the edge, 1.71:1 in light and 1.90:1 in dark, is
what reads at a glance. It is
`@osn/auth-ui`'s (`osn/auth-ui/DESIGN.md` §12), timed by the wait the view is
given rather than a motion token, since no token's job is a countdown. It
moves inside the button only, holds no room of its own, and says nothing to a
screen reader. Under reduced motion it is not drawn, as the orb and `Skeleton`
stand still there, and the label's seconds carry the wait; in a contrast theme
it is not drawn either. `tests/components/CheckEmailView.layout.browser.test.tsx`
holds it.

## The orb

A busy button (§Busy buttons) draws `@shared/ui`'s `Orb` before its label: a
20px sphere of dots, state `working`, in the button's own text colour, so it
reads on a filled button and on the page alike. One splash draws the 64px one,
a design of its own (below). The orb is the app's one canvas animation, and one
of the four motions §Motion lists that are not a colour or opacity change.

- **It stops.** It moves for five seconds at most, then holds one still frame,
  so it needs no pause control (WCAG 2.2.2). Under reduced motion it draws that
  still frame from the start.
- **It says nothing.** The canvas is `aria-hidden`; the button's label and its
  `aria-busy`, or the splash's words, say what is happening.
- **In a busy button, and on one splash.** `/authorize` draws it at 64px, in
  `--foreground`, 24px above the app's logo, or its name where it has none,
  while it signs someone in to one of our own apps (§Layout): the owner's
  choice, 2026-12-29, "the with the orb splash screen is the one I like". No
  other page, empty state or loading placeholder draws it. A loading placeholder
  stays the opacity pulse (§Motion).
- **It loads on demand.** The orb is a chunk of its own, fetched at idle time
  once a page holds a `Button` that takes `busy`, or as the splash mounts;
  until it lands a box of its own size holds its room, so neither the label nor
  the app's name moves (`wiki/shared/component-library.md` §The orb chunk).

## Layout

- Desktop shell (`md+`) = fixed **240px left rail** (`Sidebar.tsx`) +
  scrollable content. The rail ends with the account (its trigger, or Create
  account and Sign in), and under it, 8px down and centred, "Terms" and
  "Privacy", two links standing alone (§Links) to the legal pages, signed in
  or out. They sit in a `div`, not a `nav`: the rail's one `nav` is the app's
  own pages. The phone shell carries no legal links; a phone reaches both
  from sign-up's agreement line.
- **The shell holds still.** Each shell is a lazy chunk, so on a cold load the
  page can paint before its shell arrives. Until it does, `Layout` draws the
  shell's frame in its place: the rail's 240px `aside` with its hairline and
  wordmark row, or the top bar's 48px header with the wordmark
  (`RailFrame`, `TopBarFrame` in `ShellFrame.tsx`). The shells are built from
  the same parts, so the frame and the shell share one box and the page beside
  them does not move when the shell lands. The rule covers the shell only:
  the account banners above a signed-in page still push it down when they
  arrive. The phone's tab bar needs no frame; it is fixed to the bottom edge,
  out of the flow, and the scroll column carries `pb-nav` from the first paint.
- **A shell whose chunk fails to load** (offline, or a chunk renamed by a
  deploy since the page loaded) leaves its frame in place with the
  failed-load line (§Empty states and failed loads): "Musubi could not finish
  loading. Reload and try again." The page beside it keeps working.
- **The shell dialogs' chunk** (sign in, and the create-account dialog around its
  form) loads beside the
  shell, never in front of it: a shell draws on its own chunk, and its Sign
  in and Create account are `invisible` until the dialogs they open have
  loaded, holding their place, as a page's `SignedOutNote` does. The chunk is
  fetched once the session has settled with none, so a signed-in reader never
  downloads it. If it fails, the shell notice above the page says the same
  failed-load line, as an inline danger `Notice` with `alert`; a later load
  that succeeds (the other shell's, after a crossing) shows the buttons and
  takes the line away. `tests/App.dialogs-load-failure.browser.test.tsx`
  holds it.
- **The create-account form is a chunk of its own** (`SignUp`), so someone who
  only signs in never downloads it. It is fetched when a Create account, or
  `/authorize`'s "Create one", is pointed at or focused, and at the latest
  when the form opens. Until it is in, the dialog stands open on the form's
  title, its four fields as blocks and a Cancel that works, at the form's own
  height before the human check draws. A sign-up picked up again (an email
  wait, a passkey still to add) opens past the fields, so two line blocks stand
  there instead, and the shell fetches the form beside the dialogs. If it fails, the failed-load line stands in the fields' place.
  `/authorize` does the same with "Sign in instead" as the way out.
  `tests/components/SignUp.browser.test.tsx` holds both.
- Content column centered at `max-w-2xl`, `px-4 py-6 md:px-8 md:py-8` — every
  page's `main`, and the account banners above it at the same width and side
  padding. The legal pages use `max-w-2xl px-6 py-12`.
- Page head = `text-display` title + optional `text-body` muted subtitle.
- **Page title** = the page's `h1` text, then " · Musubi" ("Discover ·
  Musubi"), set by `usePageTitle` (`src/lib/page-title.ts`); "Musubi" alone
  while the head is unknown. An organisation's page names the organisation
  once it loads and "Organisations" until then, as its `h1` does.
  `/verify/:requestId` keeps the plain "Musubi" from `index.html`.
  `/authorize`, whose `h1` is an app's own words on most screens, names each
  screen instead ("Choose a profile · Musubi"; the list is under
  `/authorize`'s screens, below).
- Bare routes (`/authorize`, `/verify/:requestId`) = no shell; one centred
  column, `max-w-md px-6 py-10`, centred vertically in the viewport.
  `/authorize` ends its column with a foot, 40px under the screen and centred
  with it: "Terms" and "Privacy", links standing alone (§Links), `max-md:h-10`,
  each opening a tab of its own (`rel="noopener noreferrer"`) so the request
  keeps its place. Short names, so on the sign-up half they stay apart from
  the agreement line's "Terms of Service" and "Privacy Notice".
  `/verify/:requestId` sets the product name above its card, `gap-6` apart.
- **`/authorize`'s screens are one layout.** Every screen that decides —
  sign-in, account, chooser, consent — leads with the app's client card (its
  name the `h1`, §Typography), then, 24px down, the screen's own heading and
  what it asks (an `AuthHeader` `h2` and a `text-meta` line in the secondary
  ink on the chooser; the heading "Signed in as" alone on the account screen;
  the scope cards and the chosen profile's row on consent; the sign-in panel),
  then its one notice slot and its actions. The notice slot is an inline
  `Notice` with `alert`, directly above the actions and 16px from them (on the
  sign-in screen, above the panel): `info` for guidance ("Please sign in again
  to continue.", "You signed in as a different account — check this before
  continuing.", "This app needs your OK first." on the consent screen osn-api
  asked for, and on the way to another account "Sign in with the account you
  want to use."), `danger` for a failure, the copy map's sentence, which takes
  the slot over any guidance. No guidance is drawn outside the slot. The
  actions are one
  column as wide as the page's, 24px under what they act on and 8px apart,
  each `size="lg"` with `max-md:h-11`: the screen's one next step first
  (Continue, Allow), then any other way on ("Use another account",
  `secondary`), and Cancel last, `secondary`, one per screen. Every Cancel
  declines the request (`POST /authorize/decline`), which asks for no session,
  so no screen asks for a sign-in only to say no. On the sign-in screen Cancel
  sits 24px under the panel, on its sign-in half only: on the sign-up half,
  `@osn/auth-ui`'s "Sign in instead" is the way back to it, and sign-up keeps
  that way out disabled while it sends or waits, which a page button could not
  follow. It is hidden while a recovery session is held, which leaving would
  lose, and on the way to another account, whose way out is Back. While its
  decline is out the panel is `inert`. The chooser
  picks a profile with `ProfileChoice` (§Choices), and leaves
  only on Continue: an arrow key moves a radio as it chooses it. It
  starts on the profile already in force (the one chosen before Change, or
  the one the app is on for); with neither, on the main profile for one of
  our own apps, and for any other app on none, with Continue disabled until
  the person picks. The account screen shows an account's one profile in the
  same bordered row with no radio, since one is not a choice. Continue on
  either answers the app at once where nothing needs saying first, busy as
  "Continuing…" with the radios and the other actions disabled, and leads to
  consent where something does, and always after Change. A sign-in
  here, or a press of Keep my account, needs no press after it for one of our
  own apps with no profile to choose. The page holds a splash instead, with
  no button however long it takes: the 64px orb (§The orb), 24px under it the
  app's logo and name as the client card draws them, and 4px under them
  "Signing you in…", then "Taking you back…" (the owner's choice, 2026-12-29:
  "it doesn't need to be a button right, it can simply be some variance of a
  splash screen"). The orb and the first words show from the sign-in or the
  Keep on, before the page has read whether a question comes next; where it
  already knows one does, they do not show. No other wait draws the orb: a read
  says "Checking this request…", and the way back straight after Cancel, Allow
  or Continue says "Taking you back…". Another company's app gets neither the orb
  nor "Signing you in…" (`tests/pages/AuthorizeSplash*.test.tsx`).
  An answer that could not be sent shows the account screen or the chooser with
  its failure. One osn-api refuses shows what the refusal asks for: consent, a
  fresh sign-in, the deletion
  screen or the ended card. An account found kept elsewhere, or kept for an app that asked which
  account, shows the account screen or the chooser first
  (`tests/pages/AuthorizeOwnApps.dom.test.tsx`). On consent, the
  chosen profile's row carries Change (`secondary`, `sm`, `max-md:h-10`) when
  there are several, and Allow is offered only while that row is on screen.
  Where Continue led to consent, its actions take a mouse or a finger once
  consent has been on screen for half a second, so a press meant for Continue
  is not read as an answer. Nothing is dimmed for it, and a key or a screen
  reader's press works from the first frame.
  Each screen names its tab ("<title> · Musubi"): "Checking this request",
  "Signing you in", "Could not load this request", "Sign in" (or "Create your
  account" while the panel shows sign-up), "Choose an account", "Choose a
  profile", "Review access", "Your account is set to be deleted", "Taking you
  back", "Request ended". No title names the app: the app chose those words, and
  the `h1`
  carries them. The E2E flows `musubi-authorize`, `musubi-passkey`,
  `cire-helper-scope` and `musubi-account-deletion` read each screen's title they reach, and every
  screen they reach is shot at 320, 768 and 1440px in both schemes
  (`screenshots/musubi-surfaces/authorize-*`).
  `tests/pages/AuthorizeScreens.browser.test.tsx` holds each screen's slot,
  its one Cancel and its `h1` at 390 and 1440px in both schemes, and, read
  off the rendered page at both widths, the slot's 16px, the actions' 24px
  and 8px, their width and height, and the `ProfileChoice` rows' padding,
  gap and height.
- **The account menu** (`AccountMenu.tsx`, from the rail's account trigger
  and the top bar's avatar) is also the profile switcher (the owner's choice
  on #2046, 2026-11-26: "Menu of menuitemradio"): under the identity label,
  one `DropdownMenuRadioItem` per profile — a 20px avatar, the display name
  (or the handle), the handle after it in the secondary ink — the
  active one checked. The account's main profile, the `mainProfileId` osn-api
  sends with the list, says "Main profile" at the end of its row, at least 8px
  after the handle and 6px before the check (`text-meta` in the secondary ink,
  §Chips), so the words are part of the row's accessible name ("Alice @alice
  Main profile"); while the list names none, no row says it. Every row is one
  line in the 240px panel: where it runs short the handle gives way first,
  down to 48px, then the name, each ending in an ellipsis, and the mark never
  shrinks (`tests/components/AccountMenu.browser.test.tsx`). Then "Add a
  profile", a plain row led by a 14px plus in a 20px box so its words line up
  with the names above; then Sign out (`src/lib/sign-out.ts`), which says
  "Signed out" in a toast once osn-api has cleared its cookies. Otherwise the
  shell's line says so (§Empty states and failed loads, A failed action): "We
  couldn't reach Musubi, so this browser may still be signed in. Reload and
  sign out again." when it could not be reached, since a reload can then sign
  the browser back in;
  "Couldn't sign out." and the copy map's sentence when the page could not
  forget the session. One toast or one line, whichever shell's menu ran it.
  Choosing another switches to it and
  closes the menu; the check moves once the switch has landed, and while it
  runs every profile row is disabled, in either shell's menu
  (`src/lib/profile-switch.ts`). A refused switch is the shell's line,
  "Couldn't switch to @handle." and the copy map's sentence. An account of one profile shows no profile
  rows, and "Add a profile" follows the identity label.
  An account at its cap has no "Add a profile". The cap is the
  `maxProfiles` osn-api sends with the list, the account's own, never a
  number of the app's (`src/lib/profile-cap.ts`). In the row's place a row
  that cannot be chosen (`DropdownMenuItem disabled`, the shared disabled
  look) says "You've reached this account's limit of 5 profiles." with the
  account's own number, and "profile" for a cap of one (the owner's choice
  on #2595, 2026-12-01: "B Disabled row"). It stays in the accessibility
  tree as a `menuitem` marked `aria-disabled`, but arrow keys and Tab pass
  over it, as over every disabled row, so a screen reader moving through
  the menu does not land on it; Settings' profiles say the same words as
  plain text. Its words are the disabled look's half-strength ink: 3.03:1
  on the light panel and 4.56:1 on the dark, so in light it falls below
  the 4.5:1 that §Ink hierarchy's text a reader needs takes. WCAG 1.4.3
  does not ask it of an inactive control's text, and the owner chose this
  look from rendered options. An account
  past its cap reads the same. While the cap is unknown (no list yet, or an
  answer that names none) the row shows, and osn-api refuses past the cap.

  *Computed 2026-12-01 — `--foreground` at 50% over `--popover` (`#292929`
  on `#ffffff` light, `#f2f2f2` on `#242424` dark, `src/App.css`), WCAG
  relative luminance.*

  "Add a profile" opens "Create a new profile", the app's sheet around
  `@osn/auth-ui`'s form (`CreateProfileSheet.tsx`), once the menu has closed
  (§Focus). The sheet is one for the page, drawn above the shell switch, and
  a chunk of its own, fetched as the menu opens; a press before it is in
  waits for it, and a load that fails says "Musubi could not finish loading.
  Reload and try again." in the shell's line and opens nothing. It closes when the
  session ends. Settings' profiles and `@osn/auth-ui`'s add-a-profile card
  (through its `onCreate`) open the same sheet; at the account's cap
  Settings draws neither (§Settings' profiles). A page whose list was read
  before the account reached its cap, in another tab or on another device,
  still offers the sheet; osn-api refuses the create, and the sheet keeps
  what was typed and says the copy map's "You've reached this account's
  limit of profiles." above its buttons, the handle not marked invalid. Its
  "@handle is available" line stays: the handle is fine, the account is
  full. The refusal reads the list again before its line shows, so behind the
  open sheet Settings' button and the add-a-profile card give way to the
  limit's line, and the menu's row does when the menu next opens.
  A profile made there is said
  in a toast, "Profile @handle created", whose action "Switch to @handle"
  switches to it as the menu's rows do. `tests/App.signed-in.browser.test.tsx` holds the rows, their
  `aria-checked`, the hold and its end after a failure;
  `tests/App.profiles.browser.test.tsx` the add row in both shells, the sheet
  and the profile it adds, Sign out's toast and lines, and the cap: its row
  in both shells at a cap of 3, "Add a profile" below it (4 of 5, 5 of 8)
  and, in Settings, with it unknown or at a cap of 1, one over, and the add
  that reaches it;
  `musubi-passkey` refuses a create past a cap of one from a stale page,
  then reaches a cap of two, on the real stack;
  `tests/App.profile-sheet-load-failure.browser.test.tsx` the failed load.
- **Settings' profile head** (`ProfileHead.tsx`), the first row of Settings →
  Profile's card: the profile in use's 64px avatar, its name at
  `text-title` and 500 and its handle under it in `text-meta`, each breaking
  anywhere (`wrap-anywhere`, §Typography) so a 100-character name and a
  30-character handle stay in the card, and at the row's end
  "Edit name" (`outline`, `sm`, `max-md:h-10`, named by its own words, so a
  voice-control user can say what they see: the owner's answer on #2624,
  2026-12-04, "Drop the aria-label"),
  which changes the display name where it is shown, as a passkey's rename
  does on the Security tab. The owner chose this ("A In place") over a
  Display name field above the handle and over a sheet, on #2624
  (2026-12-02). "Edit name" shows only while the account's list holds the
  profile in use, since a field opened with no name to start from would clear
  it on Save, and is disabled while a profile switch runs. Pressed, the name
  and handle give way to a form: an `Input` at `size="sm"` (named "Display
  name", `maxlength` 100) holding the name, focused and selected, with Save
  (`outline`) and Cancel (`ghost`), both `sm` and `max-md:h-10`, beside it
  from `md` and under the handle below it; the avatar stays, at the top of
  the row. Save submits the form, so an Enter that ends an input method's
  composition only commits it; Escape and Cancel close the field, and focus
  goes back to "Edit name". The name goes trimmed. One unchanged closes the
  field and sends nothing; one still over 100 characters (a name saved before
  the limit) says "Use 100 characters or fewer." under the field, tied to it
  and marked invalid, and sends nothing. While the change runs Save is busy
  ("Saving…"), Cancel disabled and the field read-only. It lands as the toast
  "Display name updated", the field closed and the new name in the head, the
  rail's account trigger, both shells' menus and Settings' profiles at once.
  A refusal keeps the field and what was typed, and puts its line under the
  field (§Empty states and failed loads, A failed action): "Couldn't save
  your display name." then the copy map's sentence for a form of details. A
  switch to another profile closes the field, and a change that answers after
  one says nothing here. The copy is the owner's ("Keep all", #2624). No hint
  line: an empty name clears it, and the head then shows the handle.
  `tests/App.profiles.browser.test.tsx` holds the longest name and handle
  inside the card, the field's 40px buttons below `md` and the refusal's line
  8px under the field (from `md`, under the row it shares with Save and
  Cancel) at 320, 390 and 1440px, and shoots the field and the
  saved name in both schemes; `tests/components/ProfileHead.dom.test.tsx` the
  refusals, the field's focus and selection, the busy Save, Cancel and
  Escape, and the hold during a switch; `musubi-passkey` the change on the
  real stack.
- **Settings' profiles** (`ProfilesSection.tsx`), in Settings → Profile's card
  under the handle, as a section of its own (a hairline above, 16px, a
  `text-title` heading at 500, a `text-body` line in the secondary ink): every
  profile of the account as a nested row (`Card radius="md" padding="sm"`,
  §Radii) with its 36px avatar, its name at `text-title` and 500 and its
  handle under it; then "Add a profile" (`secondary`, `sm`, `max-md:h-10`),
  which opens the same sheet. An account at its cap (as the account menu
  reads it) has no button: in its place, 12px under the list, the
  section's own `text-body` line in the secondary ink says the menu's words,
  "You've reached this account's limit of 5 profiles." with its own number,
  and the add-a-profile card above the tabs, which shows for an account of
  one profile, is not drawn either. `tests/App.profiles.browser.test.tsx`
  reads the line's ink, size, leading and weight against the section's
  intro line and its 12px gap under the list, at 390 and 1440px in both
  schemes, and the card's absence at a cap of one. The account's main profile
  carries the outline tag "Main profile" and the profile in use the outline tag
  "Active" (§Chips), in that order, 4px apart, where one row carries both;
  below `md` that row stacks them, "Main profile" on top, since side by side
  at 320px they leave the name 29px. With no main profile named in the list no
  row carries the first, and with no way to tell which profile is in use (no
  active profile and no `sub` in the token) none carries the second. No row
  offers Delete: osn-api refuses to delete a profile. While the list loads,
  one row's placeholder holds its place (§Empty states and failed loads).
  `tests/App.profiles.browser.test.tsx` holds the rows and both tags inside
  the card at 320, 390 and 1440px, and shoots the tab, the menu and the create
  sheet in both schemes.
- **An organisation's page offers what the reader may do**, by the standing
  osn-api sends with the organisation (`caller`): Edit for an admin, Delete
  for the owner, Leave for every member but the owner (in Delete's place, so
  the head's last action is always its way out), and on the roster Remove on
  a member's row for an admin and on an admin's row too for the owner, and
  Hand over on every other member's row for the owner, never on the reader's
  own row. A reader who is not in it, or whose standing has not landed, is
  offered none. Edit, Delete and Leave come with the organisation's own read,
  so nothing moves when the roster lands. Remove (`ghostDanger`) asks first in a
  confirmation sheet, since osn-api asks for no step-up to remove a member
  (the owner's D16 B): "Remove {name} from {organisation}?", the name the row
  shows (display name, else @handle) and the organisation's as the press
  found them, then "They'll no longer be a member or see who belongs to
  it.", then Cancel and Remove (`destructive`). Its Remove closes the sheet
  and the row's Remove shows the wait ("Removing…", §Busy buttons), as the
  remove-friend dialog does. Edit, Delete and Remove each take their
  organisation as they open, and close when the page moves to another
  organisation (Back, Forward, a link), so none acts on the next one; a
  press on a sheet already closing does nothing, and Edit's and Delete's
  stay while their call runs. A refusal is a line above the action it
  follows (§Empty states and failed loads, A failed action): Edit's and
  Delete's in their sheets, which stay open; Decline's in its card, above
  the button; a removal's under the "Members" heading, above the roster. A
  write that answers once the page shows another organisation says nothing
  there, and its sheet closes.
  `tests/pages/OrgDetailPage.roles.dom.test.tsx` holds each standing and the
  close on a move, `tests/pages/OrgDetailPage.decline.browser.test.tsx` the
  sheet at 320px and 768px, and `musubi-org-detail` the owner removing an
  admin through the sheet (Cancel first, removing nobody), deleting the
  organisation through its own, with no browser dialog on the way, and a
  non-member offered nothing.

  **Leave** (`ghostDanger`, `sm`, `max-md:h-10`, as Delete) asks first in a
  confirmation sheet: "Leave {organisation}?", then "An admin will need to
  invite you again.", then Cancel and Leave (`destructive`, busy
  "Leaving…"). Its call runs inside the sheet, which stays open, as Delete's
  does, and a refusal is its line above the buttons ("Couldn't leave
  @handle." and the copy map's sentence). Left, it says "Left
  {organisation}" in a toast and goes to `/organisations`.

  **Hand over** (`ghost`, `sm`, `h-7 max-md:h-10`, named "Hand over to
  @handle") sits before Remove on the row. From `md` the row keeps one line;
  below it, a row with Hand over puts its actions on a line of their own,
  right-aligned, 8px under the name and role (104px tall, where a row with
  Remove alone is 60px), since a 390px row cannot hold the name, the role and
  two 40px actions. Hand over asks first in a sheet: "Offer @organisation to
  @handle?", then "They become owner when they accept. You stay an admin.",
  then Cancel and "Send offer" (`default`, busy "Sending…"); its call runs
  inside the sheet and answers with the offer, which the page draws at once,
  and a refusal is its line above the buttons ("Couldn't send the offer to
  @handle." and the copy map's sentence). Sent, it says "Offer sent to
  @handle" in a toast.

  **The standing offer** is the owner's alone to see: the organisation's own
  read carries it for its owner (`offer`), and the page draws it as a card
  where the decline card stands (`Card padding="md"`, 32px above "Members"):
  "Offer sent to @handle" at `text-title` and 500, then "They become owner
  if they accept by {day}. You stay an admin." in the secondary ink, the day
  in the reader's locale (`formatDay`), then "Withdraw offer" (`secondary`,
  `sm`, `self-start`, `max-md:h-10`, busy "Withdrawing…"), its refusal line
  in the card above it ("Couldn't withdraw the offer to @handle." and the
  copy map's sentence). Withdrawn, it says "Withdrew the offer to @handle"
  in a toast and the card goes; an offer already gone (404) takes the card
  off with no line, and the page reads its organisation and roster again,
  since the recipient may have taken it.
  While an offer stands no row offers Hand over. The offer comes with the
  organisation's read, which the roster draws under, so Hand over never
  appears under rows already drawn. The owner's roster placeholder is 104px
  below `md` for each row, a row with Hand over, unless an offer stands, and
  56px for one row, the owner's own, which carries no action. Once the
  recipient accepts, the old owner's standing reads admin, and Leave takes
  Delete's place.

- **The organisations list's invites**: when the profile has invites or
  ownership offers waiting, `/organisations` draws an "Invites" section above
  its list: a `text-title` heading at 500, 12px over the cards, 8px apart,
  and 32px over the list. Each is a `Card padding="sm"`: the organisation's
  40px avatar, its name at `text-title` and 500, and under it, in place of
  the handle, the invite's sentence at `text-body` in the secondary ink,
  breaking anywhere and with no closing full stop, as the owner worded it
  ("@alice invited you to join @club as a member", "… as an admin",
  "@owner offers you ownership of @club"); then Join, or Accept for an offer
  (`default`), and Decline (`ghost`), 6px apart, as a connection request's
  Accept and Decline are, both `sm` at `h-7 max-md:h-10`, each named with
  the organisation ("Join @club"). From
  `md` the actions end the card's one row, which is 74px tall, as a list
  card is; below it they take a line of their own, right-aligned, 12px under
  the words (142px with a two-line sentence at 390px). Join is busy
  "Joining…", Accept "Accepting…", Decline "Declining…", and the card's other
  action is disabled meanwhile. Joined, the card goes, "Joined
  {organisation}" (or "You now own {organisation}") says so in a toast, and
  the list reads again; declined, the card goes with no toast, as a
  declined connection request does. An invite gone by the time Join or
  Accept is pressed (osn-api answers 404) takes its card off and says "This
  invite is no longer open." as an `info` `Notice` at `sm` under the
  heading, as the decline card's closed line does; a Decline that finds it
  gone takes the card off and says nothing; any other refusal is the danger line
  there ("Couldn't join @club.", "Couldn't take ownership of @club.",
  "Couldn't decline the invite to @club.", "Couldn't decline the offer of
  @club." and the copy map's sentence). The
  section stays while its line shows, so the line has a place after its last
  card goes. It has no placeholder of its own: a first load draws the list's,
  and the invites arrive with it.
- **A flow of several steps is a page, not a dialog**: the account's deletion,
  `/settings/delete-account` (`DeleteAccountPage.tsx`), which Settings →
  Account's "Delete account…" opens. Its steps hold long, wrapping choices
  and open the step-up sheet over themselves, which a 384px card, and a sheet
  over a sheet, would not hold well. The page head's subtitle says where the
  person is ("Step 2 of 3"). Each step, and each section inside one (an app's
  name over its actions), leads with a `text-title` heading at 500 over its
  cards, 12px apart; a step's sections stand 24px apart, step 2's "Delete
  everything" card among them, above the first app's. Step 2's heading has a
  `text-body` subtitle in the secondary ink 4px under it ("We asked Musubi
  and each app…"), and the 12px run from that. The step's heading takes focus
  as the step opens, and draws no focus mark, since Tab never reaches it. The step's buttons come
  last, right-aligned, Cancel or Back first and then the step's one action,
  `sm` with `max-md:h-10`, as a dialog footer's are, with no hairline. A step
  that replaces another arrives at once (§Motion). A line about the whole
  step sits under its heading, above its cards, on both steps that can
  refuse: a refusal as the danger line (step 3's "For your security, sign in
  again…" and the copy map's sentence among them), "Something changed since
  you last looked" as an `info` `Notice` at `sm`. When the preview counts
  open organisation invites or ownership offers to or from the account's
  profiles (`pending_invites`), step 3's card says, in full ink after its
  first line, that asking cancels them now and that keeping the account
  won't bring them back, with the count ("We also cancel 3 open organisation
  invites and ownership offers to or from your profiles now. Keeping your
  account won't bring them back."; one reads "invite or ownership offer" and
  "it").
- **The deletion window screen**: for a session whose account is pending
  deletion, `AppShell` (`App.tsx`) draws `DeletionWindow` in place of the
  shell, its dialogs, `ShellNotices`, the account banners and the page, on
  every route but the bare ones, so nothing that would send a request the
  pending session is refused mounts. It is drawn as a bare route's card: the
  product name over one `Card` at `padding="lg"` in the `max-w-md` column,
  centred both ways; its `h1` at `text-title` and 500; its date a `<time>`,
  the day the window ends on in the reader's locale and zone with no clock
  time ("We delete it on or shortly after …", `localDay`), and the keep
  offered "Before that day"; its buttons as wide as the card at
  `size="lg"` with `max-md:h-11`: Keep my account (`default`), Download my
  data (`secondary`), Sign out (`ghost`). Too late to keep it, the card says
  so and offers Sign out alone. Kept from another device, or kept here, while
  the session has not turned ordinary, it says "Your account is back" and
  offers Reload. Its code is a chunk of its own; until it lands `App.tsx`
  draws the screen's frame (`DeletionWindowFrame.tsx`, in the entry chunk),
  the loading screen's shape with a block for each button, so nothing moves
  when it lands; a chunk that fails leaves the frame with its heading and the
  shell's failed-load line ("Musubi could not finish loading. Reload and try
  again.", an inline danger `Notice` with `alert`).
  `tests/components/DeletionWindow.browser.test.tsx` holds it.
- **The deletion window on `/authorize`**: when an app's sign-in meets an
  account pending deletion, `/authorize` draws the same card under the app's
  client card, 24px down, as the sign-in panel and the consent screen sit
  there. The card stands alone in the bare route's column: no product name,
  and its heading is an `h2`, since the app's name above it is the page's
  `h1`. Its words keep the order above (heading, date, the keep offer) and add
  one line last, just above the buttons it explains, in the secondary ink:
  "You're not signed in to <app>. Keep your account to carry on signing in."
  The app's name in it breaks anywhere and is `translate="no"`. Four buttons,
  as wide as the card at `size="lg"` with `max-md:h-11`: Keep my account
  (`default`), Download my data (`secondary`), Back to <app> (`secondary`),
  Sign out (`ghost`). The first two act on the account and keep the places
  they have on the shell's screen; the last two leave it, one to the app and
  one to the sign-in panel, where another account can sign in. Back to <app>
  is busy "Taking you back…", the words the page shows once it leaves, and a
  failure is the danger line above the buttons ("Couldn't go back to <app>."
  and the copy map's sentence, the name breaking anywhere). Its label is one line: a long name ends in an
  ellipsis (`truncate`), since the whole name heads the page, and a screen
  reader hears it whole. Too late to keep the account, the card offers Back to
  <app> (`default`) over Sign out (`ghost`). While the screen's code loads,
  the page draws `WindowLoading` with the app's name: the line in words, which
  wrap where the card's do, and four blocks, so neither the client card nor
  the card moves when the screen lands, nor when the date does. If that code
  fails to load, the card keeps its heading and the failed-load line and adds
  Back to <app> (`default`), which needs none of it, so the app still hears
  the refusal. After a keep whose request has expired, or still reads as
  pending, the page's ending card names the app in the same way: it breaks
  anywhere and is `translate="no"`, as in the danger line.
  `tests/components/AuthorizeDeletion.browser.test.tsx` holds it at 320, 390
  and 1280px.
- **An app's step-up request**: `/confirm/:requestId`
  (`ConfirmRequestPage.tsx`), where an app that cannot run a step-up itself
  (cire's organiser portal) sends the person in the same tab. A shell page, not
  a bare route, so a signed-out reader gets `SignedOutNote` and the shell's own
  sign-in, and a session pending deletion gets the window screen as on every
  shell route. Its head is "Confirm a request" over "An app asked you to
  confirm it's you on Musubi."; then one `Card` at `padding="md"`: the
  purpose's heading at `text-title` and 500 ("Remove your Cire data"), what the
  app asks in full ink, what the app will do in the secondary ink, then always
  one more line in the secondary ink for a person with no passkey they can use
  ("Confirming needs a passkey you added at least 3 days ago, or one you made
  when you signed up. If you have none, add one in Settings, then start again
  from Cire in 3 days.", "Settings" a link inside the sentence to
  `/settings#security`; the owner's choice, 2026-11-25, "One line in the card"),
  the host it sends the person back to at 500, breaking anywhere, and one
  right-aligned "Confirm it's you" (`default`, `sm`, `max-md:h-10`), which
  opens the step-up sheet and is busy "Confirming…" then "Taking you back…". The
  sheet offers the passkey alone: removing an app's data takes one. A refused
  step-up is the danger line under the card's heading; a passkey still inside
  its 72-hour hold has its own: "That passkey is less than 3 days old. Use an
  older one, or start again from Cire after <day and time>.", the moment a
  `<time>` in the reader's locale and zone with its clock time, since the hold
  ends at an instant. A request used, run out or another account's is one
  card, "This request has ended", saying to start again from the app; a read
  that failed is the failed-load line with Try again. While it reads, one
  `ResponsiveSkeleton` card stands at the ready card's height: 378px below
  `md`, 280px from it.

  *Measured 2026-11-25 — the ready card's `getBoundingClientRect().height` in
  Chromium (Vitest browser tier, the return host `host.cireweddings.com`): 378px
  at 390px, 280px at 1280px. `tests/pages/ConfirmRequestPage.browser.test.tsx`
  holds the placeholder to 2px of it at both widths.*

## Responsive layout

One breakpoint: **`md` (768px)**. Below it the app is a mobile shell; at and
above it, the desktop rail. Never introduce additional breakpoints without
amending this file. `tests/styles/one-breakpoint.test.ts` fails on any other
breakpoint in `src/`, naming the file and line: a variant (`sm:`, `lg:`,
`xl:`, `2xl:`, their `max-*:` forms, an arbitrary `min-[…]:` or `max-[…]:`)
in a `.ts`, `.tsx` or `.css` file, and an `@media`, `@custom-variant` or
`@variant` in a `.css` file at any width but 767px or 768px.

- **One shell at a time** — `Layout` (`App.tsx`) mounts either the rail or the
  mobile shell, chosen by an `md` media-query signal. The shell's dialogs —
  sign in and create account — are mounted once, above that
  switch (`ShellDialogs.tsx`), so a dialog open when the window crosses 768px
  stays open, with what was typed in it. A control in either shell, or a page,
  opens one through `useShellDialogs()`.
- **Mobile shell** = `MobileTopBar` (wordmark · theme toggle · account
  control, in a 48px row, `--topbar-h` in `App.css`; every control 40px tall,
  the theme toggle a 40px square, `TOGGLE_BOX` in `ShellFrame.tsx`) above the
  scroll column + `MobileNav` (fixed bottom tab bar, the
  five primary destinations, 20px icons + `text-meta` labels). The tabs share
  the width equally, but no cell is narrower than its own label, so below
  about 355px "Connections" takes the room it needs and the others share the
  rest. Organisations' label reads "Orgs" in the bar, the owner's choice on
  [#2057](https://github.com/englishstreetventures/osn/issues/2057#issuecomment-7266167830)
  (2026-11-30): "Organisations" is wider than a fifth of a 320px screen. The
  tab keeps "Organisations" as its name, and the rail shows the whole word.
  `tests/components/MobileNav.browser.test.tsx` holds every label clear of
  its neighbours and on screen at 320, 360, 390 and 767px. The current tab
  draws a 2px `--foreground` bar along its top edge as well as full ink, as
  `SectionTabs` underlines its current tab, so ink is not its only mark. Nav
  items are
  defined once in `nav.tsx` and shared by both shells. The mobile wordmark is
  the product name alone: the desktop rail's small-caps "Social" tag is left
  out, because at 320px the signed-out bar has no room for it beside "Sign in"
  and "Create account".
- **Search** is the one asymmetric surface, because the reachable spot
  differs by shell. The desktop rail carries a live combobox (`GlobalSearch`)
  under the wordmark; mobile gets a **Search tab** in the bottom bar routing
  to `/search`, which is thumb-reachable in a way a header field is not — so
  the top bar keeps its three-item composition and costs no vertical space.
  The nav item is marked `mobileOnly` and filtered out of the rail
  (`DESKTOP_NAV_ITEMS`) so the same destination never has two doors on one
  shell. `MobileNav`'s column count is derived from the item count against a
  static Tailwind allow-list (`GRID_COLS`) — adding a sixth destination means
  adding `6: "grid-cols-[repeat(6,minmax(min-content,1fr))]"` there, so no tab
  is narrower than its label.
- **Viewport** = `h-dvh` (never `h-screen`/`100vh` — iOS toolbars),
  `viewport-fit=cover` with `pt-safe`/`pb-safe`/`px-safe` utilities padding
  the fixed chrome out of the notch and home-indicator regions. The scroll
  column pads with `pb-nav` so content clears the tab bar.
- **Dialogs** = `ResponsiveDialogContent`, which is `@shared/ui`'s
  `DialogContent` with `presentation="sheet"`: a bottom sheet below `md`
  (16px top corners, square bottom corners, padded clear of the home
  indicator), the shared centred card at `md+`, each at most 85% of the
  window tall (`85dvh`) and scrolling past that. All app
  dialogs go through it; never mount a raw `DialogContent` in a screen. Below
  `md` the sheet is as wide as the screen; the card at `md+` is capped at
  384px. The component takes no `class`, `classList` or
  `style`: the sheet's rules sit behind `base:`, so a call-site `max-w-*` would
  cap the sheet too and pin a narrow sheet to a phone's left edge. A dialog's
  padding and layout go on the children it wraps. Every dialog has a name: its
  title, a `DialogTitle`, drawn by `@osn/auth-ui`'s `AuthHeader` in the app's
  dialogs and the auth views' alike; `ResponsiveDialogContent` takes no
  `aria-label`.
- **Every dialog has one shape**, the app's and `@osn/auth-ui`'s alike ([the
  owner's
  call](https://github.com/englishstreetventures/osn/issues/2045#issuecomment-6843934504),
  2026-11-13: "cancel in footer", "consistent across the board"): a header
  holding the title alone, centred, its lines centred as it wraps and
  breaking anywhere (`AuthHeader` with `host="dialog"`, from
  `@osn/auth-ui`), with no line under it; the body, padded 16px; then `DialogActions`, also from
  `@osn/auth-ui`: a `DialogFooter` (16px padding, a hairline above,
  right-aligned, `gap-2`, wrapping rather than scrolling sideways) holding
  Cancel (`secondary`) first, then the commit, both `size="sm"` and 40px tall
  below `md` (`max-md:h-10`): 32px from `md`. One part draws each, so the
  app's dialogs and the auth views' cannot drift apart. No dialog puts a button in its header. At `sm` every footer pair the
  app and the auth views draw fits a 320px sheet's 288px on one line
  (`osn/auth-ui/DESIGN.md` §4 has the measure). A dialog taller than its 85% cap, sheet or
  card, scrolls, footer included, while the header stays at the top on the
  sheet's colour; the scrim above the sheet and Escape stay as ways out. Once
  the body has passed under the header, a 16px fade from `--card` to clear
  sits under it in place of a line, and nothing is drawn there at the top or
  in a dialog that fits: the owner's choice on #2034 (2026-11-14, "Take it":
  sticky header, 16px fade, desktop card capped at 85% of the window).
  A field reached with Shift+Tab arrives with its label clear of the header
  and the fade (the panel's scroll padding follows the header's height), and
  a title row taller than a third of the sheet, such as a very long name,
  scrolls away with the body rather than cover it. A browser that cannot read a scroll
  timeline (below Chrome 115 or Safari 26) keeps a hairline under the header
  instead, as every dialog drew before. `@shared/ui` draws all of it
  (`wiki/shared/component-library.md` §Overlay components), so a dialog adds
  no class for it. `tests/components/AuthDialogs.browser.test.tsx` holds the
  create-account sheet scrolled on a 390×480 phone, in light and dark.
  `tools/e2e` holds the shape (`musubi-surfaces.ts`): `dialogTitle` and
  `formDialog` read the create and edit organisation dialogs' centred title
  and footer order, `signInLinkSurfaces` the sign-in dialog's,
  `removalSheetSurfaces` the step-up sheet's, and `profileSheet` the create-profile
  sheet's centred title and Cancel, then its commit.
- **A form dialog** (create and edit organisation) = `AuthHeader`, then the
  `<form>`: its fields in a body `div` padded 16px (`flex flex-col gap-4
  p-4`), its actions in `DialogActions`. The footer sits inside the form, so
  Enter in a field submits. A confirmation dialog has the same shape with its
  words in the body: `ConnectionsPage`'s remove dialog, and an organisation's
  "Delete this organisation?", its roster's "Remove {name} from
  {organisation}?" and its "Leave {organisation}?", whose commits are
  `destructive`, and its "Offer @organisation to @handle?", whose "Send
  offer" is `default`, since nothing is lost until the offer is accepted. Nothing in the app asks
  through the browser's `confirm()`.
- **Touch targets** = ≥40px visual / 44px effective on mobile. The mechanism
  is `max-md:` call-site utilities (e.g. `h-7 max-md:h-10` on row actions,
  `max-md:min-h-11` on tabs); rows keep `hover:` classes and add matching
  `active:` classes for touch feedback. A full-width pill that is a page's
  one next step, such as Try again on a bare route's card (`/authorize`, the
  emailed-link page), draws it at `size="lg"` with `max-md:h-11`: 40px from
  `md`, 44px below it. The
  numbers that page offers to pick from are full-width `outline` Buttons 48px
  tall at every width (`h-12`), and its "I didn't ask for this" a full-width
  `ghost` `sm` Button, 44px below `md`. Tab rows scroll (`overflow-x-auto`)
  rather than wrap or shrink. Buttons keep these call-site heights: no
  `Button` size draws 40px at `sm`'s padding, and `default` would widen the
  top bar's pair past what 320px holds. A link inside a sentence is set in
  its line and takes no touch height (§Links). `tools/e2e`
  (`musubi-surfaces.ts`, `phoneTargets`) reads every other button and link in
  the shell and each Settings tab at 390px, and `tests/App.profiles.browser.test.tsx`
  the top bar, the bottom bar and Settings → Profile. `@osn/auth-ui`'s
  controls there take the same heights (`osn/auth-ui/DESIGN.md` §4).

  *Measured 2026-11-26 — `getBoundingClientRect().height` of every visible
  `a[href]`, `button` and `summary` not set inline, Chromium at 390×844
  (`tools/e2e` `musubi-passkey`, `phoneTargets`).*
- **Text fields** take `Input`'s own sizes, with no height class: the rail's
  search is `md`, a 36px box (`ProfileHandleInput`, whose input fills the box
  inside its edge). One exception: `/search`'s box keeps `h-11`, 44px at every
  width. `Input`'s `touch` size, the only one that tall, steps from
  46px to 44px at 640px, a width this file's one breakpoint does not use.
  Where the emailed-link confirm page asks for the number to be typed, its
  field is `Input` at `size="touch"`: 46px with 16px type below 640px, 44px
  above.
- **Code boxes** = `OtpInput`'s six boxes share their column and are 40px wide
  at a 260px column, so a screen that hosts one gives the row at least 260px
  on a phone (drop an inner card's padding below `md` rather than squeeze the
  boxes). `TotpView`'s enrolment step drops its frame below `md`, so in
  Settings → Security its code row takes the card's whole column. Every
  Settings tab's card is `Card padding="section"`, 12px inside below `md` and
  20px from it ([the owner's
  call](https://github.com/englishstreetventures/osn/issues/2629#issuecomment-7299766737),
  2026-12-01, over trimming `main`'s `px-4`), so at a 320px viewport the
  column is 262px and each box 40.3px; at 390px, 332px and 48px. The
  step-up's code row is in its sheet, inside the sheet's 16px padding: 288px
  at a 320px viewport. `tools/e2e` records the setup row at 320 and 390px
  (`totpSetupSurfaces` in `musubi-surfaces.ts`).
- **Toasts** = top-center below `md`, one spacing step under the top bar
  (`--topbar-h` plus the notch inset), clear of the keyboard and the tab bar;
  bottom-right at `md+`.
- The bare routes, `/authorize`, `/verify/:requestId` and `/recovery/disown`, render with **no
  shell at any width**.

Every dialog `@osn/auth-ui`'s views open themselves is a sheet below `md`:
the step-up sheet, "Generate a new set?", "Leave without saving your codes?" and "Create a new profile".

## Empty states and failed loads

- **Loading** = `@shared/ui`'s `Skeleton`, one block in place of each row,
  card, line, field or button, in the loaded thing's corner (`standsFor`) and
  height in spacing steps, so nothing jumps when the content lands: a list
  row is `row`, a card `card`, a heading or a status line `line`. It fills
  with the sunk well (`--muted`), pulses in opacity, and stands still under
  reduced motion. Never a "Loading…" line and never a block drawn by hand.
  A row that is taller below `md`, because its buttons grow to the touch height
  (§Responsive layout) or its tags stack, has for its placeholder
  `src/components/ResponsiveSkeleton.tsx`: one block per width, each hidden at
  the other, since `Skeleton` takes one height. Rows: a connection or a
  member with Remove 56px and 60px below `md` (a roster's placeholder takes
  the Remove height only for a reader who is an admin or the owner, the only
  readers Remove shows to; a member's is 56px at both; the owner's is 104px
  below `md`, a row with Hand over, unless an offer stands, but for one row
  of 56px, the owner's own), a Discover card 114px and
  126px, a connected app 70px and 74px, 110px and 126px with its app's
  removal link (§Links); an organisation card is 74px at both; Settings'
  profiles stand one row for the profile in use while the list loads, 70px and
  82px, with both tags on it (an account of one profile has no other row),
  with `aria-busy` on the list. Settings'
  Security fallback stands for `@osn/auth-ui`'s passkey
  head, 32px and 40px below `md`, and one of its rows, 92px and 144px,
  copying the package's own placeholder, which it keeps internal; `/authorize`'s
  "Sign in instead" is 32px and 40px. A placeholder list takes the gap of the list it stands for. Words
  that do not load stay on screen: Connected apps' lead paragraph is the
  page's, outside the section's `Suspense`, so only its list is a
  placeholder. The region that holds the placeholders and the content that replaces them
  carries `aria-busy` while it loads; a `Suspense` fallback, which no element
  outlives, carries it on its own wrapper and takes it away with it
  (Settings' Security and Connected apps tabs, `/authorize`'s sign-in frame).
  `/authorize`'s takes the shape of the half of the panel that leads:
  sign-up's heading beside Cancel and its four fields for `reason=create`;
  sign-in's heading, one field, Continue, "Lost your passkey?" and the
  "Create one" line otherwise, at the page column's width. Words that wrap
  stay words there, so they wrap where the panel's do: the heading, and the
  date of birth's hint; labels, fields and buttons are blocks. Two browser
  tests hold every placeholder's height against what lands, at 320 and
  1440px, and `/authorize`'s at 390 too
  (`tests/components/LoadingShapes.browser.test.tsx`,
  `tests/components/AuthorizeLoading.browser.test.tsx`). A list a person
  acts on keeps its rows on screen while it is read again (Connected apps
  after a revoke), and a row that may be gone is not one anyone can act on:
  its action stays busy or disabled until the read lands. Settings → Security
  never shows a row a write may have changed: a passkey renamed or removed
  shows its new name, or is gone, at once; after an add, an authenticator
  added or removed, or a new set of recovery codes, that panel draws its
  placeholder (the passkey list as many rows as it last held) until the read
  lands. A state whose words are the content stays
  words: `/authorize`'s "Checking this request…", "Signing you in…" and "Taking
  you back…" (under the app's name for one of our own apps, §Layout),
  search's "Searching…", and a busy button's label (§Busy buttons).
- **A page seen before draws no placeholder.** Connections (each tab),
  Discover, Organisations, an organisation's page, and Settings' Connected
  apps and Security read through one page cache (`src/lib/page-cache.ts`). Shown again,
  a page draws the rows it last had at once and reads them again behind
  them, with no busy mark: the rows on screen are whole, and a screen reader
  may pass over a region marked `aria-busy`. Rows that come back unchanged
  keep their elements, so focus stays where it was. A row action pressed meanwhile is busy from the
  press with its own label ("Accepting…", "Declining…", "Removing…",
  "Cancelling…", "Unblocking…", "Sending…", "Revoking…"), waits for the read,
  and acts only if its row is still there. On Settings → Security the action
  that waits reads "Checking…", since what it starts is the step-up sheet,
  and the panel's other actions are disabled with it, as an open step-up
  disables them. The session list's Sign out is the one row action that does
  not wait: it sends the handle its row was drawn with at once, busy
  "Signing out…", since a session's id changes each time its device renews
  and osn-api finds a device by a handle it has moved on from; signing out a
  device already gone does nothing. A first load draws as many
  placeholders as that page last landed, one when nothing is known; the
  count goes with the session that saw it
  (`tests/components/PlaceholderRows.browser.test.tsx`). Connected apps'
  rows differ in height, since a row with its app's removal link is taller,
  so the cache keeps each row's kind with the count and each placeholder
  takes its own row's height, in order (`AppRowsLoading`), in the section and
  in the fallback Settings draws while the section's code loads. For an
  account with several profiles the placeholder is each profile's own heading
  (§Links, Connected apps) over one plain row's block: the profiles are known
  before their apps are, so what is known is drawn and does not move. The page
  can still move once, on the first visit, by the number of apps under each.
  Rows wait for the profiles as well as for the list, so none is drawn under
  no one and then moved. The session
  list keeps its rows' kinds the same way: this device's row ends in its tag,
  22px below `md` where the others' Sign out is 40px, so its placeholder is
  the shorter one (`RowPlaceholder`'s `tagged`), and the first when nothing
  is known, since this device is on every list.
- **Empty states** = `EmptyNote` (`src/components/EmptyNote.tsx`): the dashed
  `rounded-card` block, 16px at the sides, `size="page"` (`py-16`) for a
  page's whole content, `size="section"` (`py-12`) for one list. Its words sit
  centred in an `<output>`, so a state that replaces a skeleton is read out.
  An optional `action` sits 16px under the words, outside the `<output>`, so
  what is read out is the message and not a button's name too. A sentence
  that holds a link (Connections' "Discover", Discover's "Search for
  someone") puts its first words in the `<output>` and the rest, link
  included, in `after`, on the same line and outside it: a live region holds
  words only, since an open dialog leaves it operable. Never draw the block
  by hand.
- **A signed-out page** = `SignedOutNote` (`src/components/SignedOutNote.tsx`):
  the page's `EmptyNote`, whose words say what signing in gives, with one
  Sign in under them that opens the shell's sign-in dialog. It is `secondary`
  and `sm`, as the shell's own Sign in is, so the page never shows a second
  filled button beside the shell's Create account. Create account stays in
  the shell. Until the shell's dialogs have loaded the button is `invisible`
  — not painted, not focusable, out of the accessibility tree — so it never
  offers a dialog that cannot open, and the note keeps its height when they
  land (§Layout, a shell that fails to load).
- **A load that failed** for any reason the screen does not name is one
  line, `@shared/ui`'s `Notice` (`tone="danger"`, `size="inline"`, `alert`):
  the danger mark and the sentence at the body size, announced as it appears.
  Never the empty-state block, which means "nothing here". Where the screen
  offers no retry it ends "Reload and try again." (`ConnectedAppsSection`,
  `OrgDetailPage`). A screen whose head comes from what failed to load keeps
  its section's head above the line (`OrgDetailPage` falls back to
  "Organisations"). A shell that failed to load says so inside its frame
  (§Layout), the one failed-load line not drawn by `Notice`: a
  `text-destructive text-meta` line with `role="alert"` (`ShellFrame.tsx`),
  sized so the phone top bar's 48px row holds it at 320px.
- **A failed load with a retry** is the same line with a lead that names what
  did not load, then an underlined "Try again" that loads it again in place,
  drawn by `@osn/auth-ui`'s `LoadFailed`; the button is gone while the retry
  is out, so clicks never stack, and focus waits on the line meanwhile when
  Try again had it. The copy map's sentence (`describeAuthError`) follows the
  lead only when it adds something — a `429` says to wait, a lost connection
  to check it, an ended session to sign in, with Try again left out — never a
  "something went wrong, try again" beside the button. Uses: the
  profile list ("Your profiles didn't load.", `ShellNotices`), and the
  Security views' lists (§Auth surfaces).
- **On a bare route**, whose one card is what failed to load (`/authorize`,
  `/verify/:requestId`), the card offers its own Try again, so the line does
  not say "Reload". The card is `Card` at `padding="lg"`, left-aligned: its
  `h1`, then the line as an inline danger `Notice` with `alert`, the copy
  map's sentence (`describeAuthError`), then Try again, full width at
  `size="lg"` with `max-md:h-11`. On `/verify/:requestId`, Try again is busy
  ("Checking…") while the read runs, the card stays up, and the page's live
  region says the try and, when it fails again, the line.
- **`/authorize`'s ended card** takes the same shape for a request that
  cannot go on: its `h1` says which ending, then, 8px down, "Go back to
  <app> and start again." in the secondary ink (the app you came from, when
  none was ever named), then 24px to "Go to Musubi", an `<A href="/">` in
  `secondary` at `size="lg"`, full width with `max-md:h-11` (§Links). No
  retry: nothing revives the request. A request used, expired or another
  browser's has one heading wherever the page meets it, "This request has
  already been used or has expired." (`USED_OR_EXPIRED`), and after a keep
  on the deletion screen its line opens "Your account is back.".
- **The deletion flow** asks each app what the account holds there. While it
  does, step 2 draws the loaded list's shape: a card-cornered block for
  "Delete everything" at its height (104.5px from `md`, 124px below it, a
  `ResponsiveSkeleton`), then 24px to a 20px line for an app's name and two
  cards for its actions, 12px apart. An action's card is as tall as its app's
  words, so those two blocks are a guess. Nothing to answer is a
  section `EmptyNote`, "Nothing else needs an answer." An app that did not
  answer is the failed-load line naming each one ("Pulse and Zap didn't
  answer, so we can't check what you have there. Your account can't be
  deleted until they do.") with Try again, and Continue is disabled until
  they answer. The window screen's date keeps two lines' room at every width
  (`min-h-9`), since the year's longest date takes two from `md` as well, and
  its placeholder is one 36px line block. `tests/components/LoadingShapes.browser.test.tsx`
  holds step 2's block, gap and name line at 390px and 1440px, and
  `tests/components/DeletionWindow.browser.test.tsx` the window's date and
  frame at 320, 390, 768 and 1280px.

  *Measured 2026-11-16 — `getBoundingClientRect()` in Chromium (Vitest browser
  tier, Musubi's `App.css`): the "Delete everything" card 143.5px at 320px,
  124px at 360–430px, 104.5px at 600px and up. At 320px step 2's placeholder
  is 19.5px shorter than the card.*

  *Measured 2026-11-19 — the distinct tops of a `Range`'s line boxes over the
  sentence, logged once from a scratch copy of the "holds its place" case in
  `tests/components/DeletionWindow.browser.test.tsx` (Chromium; the kept test
  checks the height alone, which `min-h-9` holds at one line too): "We delete
  it on or shortly after Wednesday, September 30, 2026." two lines (36px) at
  320, 390, 768 and 1280px.*
- **A failed action** — a write the person pressed for that the server, the
  network or the page refused — is one line, the same inline danger
  `Notice` with `alert`, never a toast: a lead that names what failed and
  whom it was for ("Couldn't accept @bob's request."), then the copy map's
  sentence (`describeAuthError`), never the error's own text. Toasts say
  only what went through. The line sits above the action it follows, the
  rule `@osn/auth-ui` keeps (`osn/auth-ui/DESIGN.md` §7, The line):
  - a row action's (Connections' Accept, Decline, Cancel, Remove and
    Unblock; Discover's and `/search`'s Connect and Accept; a roster's
    Remove; an invite card's Join, Accept and Decline) above its list, 16px
    over it (a roster's and the invites' 12px under their heading and 12px
    over the rows), since the row may be read away while the call
    is out; in the rail's search panel, first in the panel and outside the
    listbox, which may hold only options, with a long handle breaking
    anywhere so the line stays inside the 215px panel;
  - a dialog's whose call runs inside it (the organisation dialogs' Create
    and Save, an organisation's Delete, Leave and Hand over sheets) inside the
    dialog above its buttons, 16px under the last field or 12px under the
    sheet's words, and the dialog stays open, keeping what was typed; the
    organisation forms read the map's sentence for a form of details
    ("Check the details you entered and try again.");
  - a change made in place (Settings' profile head's name) under its field,
    8px down (from `md`, under the row the field shares with Save and
    Cancel) and tied to it, the field kept open with what was typed, as
    `@osn/auth-ui`'s passkey rename does (`osn/auth-ui/DESIGN.md` §7); it
    reads the map's sentence for a form of details;
  - Decline's and Withdraw offer's in their cards, above the button, and Download my data's and
    Send me a link's above the pair, 12px from each;
  - the account menu's (a profile switch, Sign out, the create-profile
    sheet's load), whose menu has closed, in the shell's line: first in
    `ShellNotices`' stack above the page (`src/lib/shell-error.ts`), one for
    the page whichever shell's menu ran it.

  Each press clears its line before it runs, so a second refusal mounts it
  again and is announced again; opening a dialog clears its line too. A line
  about one view does not follow the person to another: Connections' goes
  when its tab changes, an organisation page's when it moves to another
  organisation, the rail's search line when its panel closes, the shell's
  when the path changes or a session arrives after none. A refusal that
  answers once the view has changed (another tab, another organisation, the
  rail's panel closed) says nothing there,
  as `@osn/auth-ui`'s `PasskeysView` says nothing for a write that answers
  after the account changed. It arrives at once, with no fade (§Motion). The
  happy-dom tests under `tests/components/` and `tests/pages/` hold each
  page's refusals at a server error and at `429`, with text the server sent
  that never shows and no toast; the browser tests hold the shell's lines (a
  switch at an ended session and at `429`, Sign out's throw at `500`, the
  sheet's load) and the profile sheet's (`429` and `400`), and
  `tests/components/FailedActionLines.browser.test.tsx` holds where the lines
  sit at 390 and 1440px.
- **A page that throws while it renders** shows "This page didn't load." with
  "Try again" in the content column, inside the shell: `PageErrorBoundary`
  wraps each route, so the rail, the tab bar and the account banners stay
  drawn and lead elsewhere. It resets on its own when the path changes, and
  never shows the error's text.

## Links

Two kinds, both `@shared/ui`'s `Button` `link` variant, in the accent ink
(`--ui-accent-ink`, which Musubi maps to `--primary`, the same value as
`--foreground`). Since the ink matches the words around it, a link is told
apart by its underline or by standing alone at 500.

- **A link inside a sentence** is `variant="link" size="inline"`: no box,
  underlined at rest 2px under the text, in the sentence's own size, line
  height and weight. An action that goes nowhere is the `Button`; a way to
  another address is an `<A>` or `<a>` wearing
  `buttonVariants({ variant: "link", size: "inline" })`. Uses:
  `/authorize`'s "No account yet? Create one" (a button: it swaps the panel to
  sign-up), Discover's empty note "Search for someone" (an `<A>`),
  Connections' empty note "Discover" (an `<A>` to `/discover`), the
  confirm card's "Settings" on `/confirm/:requestId` (an `<A>` to
  `/settings#security`), the security-event banner's "your security settings"
  (`@osn/auth-ui`'s `SecurityEventsBanner`, an `<a>` to `/settings#security`
  through its `securityHref`, in the same tab), the contact address on
  `/privacy` ("email …") and
  `/terms`, and sign-up's "Terms
  of Service" and "Privacy Notice" (`@osn/auth-ui`'s `Register`, in the
  create-account dialog and on `/authorize`: two `<a>`s to `/terms` and
  `/privacy`, each opening a tab of its own so the form keeps what was typed).
- **A link in a legal document's prose takes the inline treatment too**, even
  where it fills its paragraph alone, as the address under the Terms'
  "Contact" heading does. It is part of the text, not an action, and an ink
  link with no underline reads as plain words. The legal pages' words change
  only with the date at their top, so a link's look never rewrites them.
  `.prose-legal` sets no rule on `a`: the link classes decide the look, and
  since `Button`'s classes carry no specificity, a `.prose-legal a` rule would
  beat them without a warning. The `/privacy` and `/terms` surface checks read
  the address.
- **A link standing alone** is `variant="link" size="sm"`: 13px at 500 in a
  32px box with 12px sides, underlined only under the pointer. It sits centred
  (`self-center`), so no column edge sits 12px off its words: under the
  action it follows on a page, and at the foot of a dialog's body, above the
  footer, 40px tall below `md`, since a dialog's action is its footer's. Uses:
  `@osn/auth-ui`'s "Lost your passkey?", under the field in the sign-in
  dialog and under Continue on `/authorize`; its recovery steps' "Back";
  the step-up sheet's "Use another method"; and "Terms" and "Privacy" side
  by side, centred, at the foot of the rail (router `<A>`s, same tab) and of
  every `/authorize` screen (`<a>`s with `max-md:h-10`, each in a tab of its
  own), §Layout.
- **A way to an app's own screen** is an `<a>` wearing
  `buttonVariants({ variant: "secondary", size: "sm" })` with `max-md:h-10`,
  at the start of its card (`self-start`), so its fill, not its words, meets
  the column edge. It opens in a new tab, so the screen it leaves keeps what
  was answered there. Where its words do not name what it is about, it is
  described by the words that do (`aria-describedby`), so a list of them is
  told apart; words that name it, as "Remove my data from Cire" does, need no
  description, which a screen reader would only repeat. Only an address
  `followableLink` (`src/lib/account-deletion.ts`) follows is drawn: `https:`,
  or `http:` to this machine (`localhost`, `127.0.0.1`, `[::1]`), where the
  local and E2E stacks run. Uses: the deletion flow's "Open in Cire" and the
  like (`OpenActionCard.tsx`), and Settings → Connected apps' "Remove my data
  from Cire" (`ConnectedAppsSection.tsx`), both of whose addresses osn-api
  sends. On a Connected apps row it takes a line of its own, 12px under the
  row's name and Revoke, at a row action's height (`h-7 max-md:h-10`, as
  Revoke, §Responsive layout), and only on a row whose app has a name. Its words are cut short with an ellipsis rather than wrapped
  (`max-w-full`, the label `truncate`), so a long registered name (up to 64
  characters) keeps the row at one height.
  A Connected apps row names its app and what it can see, shortened on a
  narrow screen ("Access: identity, profile", the names `src/lib/scopes.ts`
  gives each scope), and never a profile. An account with several profiles
  gets a group for each (`ProfileApps.tsx`), in the account's order with the
  main one first: an `h3` over its rows, 12px apart, the rows 8px apart and
  the groups 24px, the deletion flow's rhythm (§Layout). The heading is one
  line where it fits: the display name at `text-title` and 500, cut short at
  the card's width; the handle 8px after it, `text-meta` in the secondary ink,
  breaking anywhere and never cut, since it alone tells two profiles of one
  name apart; and on the main one the outline tag "Main profile" (§Chips), the
  mark Settings' Profile tab uses. With no display name the handle takes the
  name's type. Every heading is at least 22px tall, the tag's height, so one
  with the tag and one without start their rows at the same distance. No
  avatar: the cards under it carry the apps' logos, and a second column of
  pictures would compete with them. A profile with no app on says "No apps
  yet." in `text-body` and the secondary ink; the dashed empty note
  (§Empty states and failed loads) stands alone, with no headings, when no
  profile has one. Apps whose profile the account's list lacks come last
  under "Another of your profiles". When that list failed to load, the apps of
  several profiles stand under one heading, "Your profiles". An account whose
  apps are all one profile's, with no other profile listed, gets its rows and
  no heading.
  Revoke keeps its one word; its accessible name adds the app and, where the
  groups have headings, the profile: "Revoke Kite for @mira_studio",
  "Revoking Kite for @mira_studio…" while busy, "Revoke Kite for another of
  your profiles" with no handle to name. Each row is busy with its own revoke
  alone, so several can be out at once. A revoke that fails names the same
  two over the list. One that lands takes the pressed button away with its
  row, so focus, if the button still held it, goes to the group's heading, or
  to the empty note when that was the last app, or else to the list. When the
  headings go with it, focus on another row's Revoke stays on that Revoke. None
  of the three draws a focus mark, since Tab never reaches them (§Layout, the
  deletion flow's step headings).
  `tests/components/ConnectedAppsRows.browser.test.tsx` holds the rows'
  heights at 390 and 1440px, the link's place, a 64-character name at 320px,
  the links the page refuses, a heading's 64-character name at 320 and 390px,
  and three profiles' groups, one with a 30-character handle: each handle whole
  at 320, 390 and 1440px, with text at twice its size, and beside "Revoking…";
  the spacing; and the placeholder at the place and height of what lands, for
  one profile and for two.
- **A way back, or to a flow, in a button's look** is an `<A>` wearing that
  button's `buttonVariants`, since it goes to another address: Settings →
  Account's "Delete account…" (`ghostDanger`, `sm`, as the organisation
  page's Delete is), the deletion flow's first Cancel (`secondary`, `sm`), and
  `/authorize`'s ended card's "Go to Musubi" (`secondary`, `lg`, full width,
  `max-md:h-11`, §Empty states and failed loads).
- **The action that ends an error line is neither.** It keeps the line's ink
  and is underlined at rest: `@shared/ui`'s `NoticeAction`
  (`@shared/ui/ui/notice`), passed as the `Notice`'s `action`, so it sits
  after the words and outside the line's alert. It draws "Try again" in `ShellNotices` (through
  `@osn/auth-ui/LoadFailed`), `PageErrorBoundary`, the deletion flow, its
  window screen and `/confirm/:requestId`, and the flow's "Sign in again".
  `PageErrorBoundary` can draw it because `@shared/ui/ui/notice` is already
  in the entry chunk, which names nothing from `@osn/auth-ui`
  (`tests/webauthn-chunks.node.test.ts`). `link` would paint it the accent ink,
  and a call site may not recolour a `Button` (`shadcn/no-restyle`).

## Busy buttons

A button that starts a wait shows it: `Button`'s `busy`, in place of
`disabled`, with a label that names the wait and ends in "…" ("Creating…",
never "Creating..."). While busy it keeps focus, is announced busy and
unavailable (`aria-busy`, `aria-disabled`), refuses a press and the Enter that
would submit its form, dims to 50% except under keyboard focus, and draws the
orb (§The orb).

- **Only the button that started the wait.** Every other action in the same
  form or dialog is `disabled` while it runs, its Cancel, Back and links among
  them, so nothing leaves it mid-call: the organisation dialogs' Cancel while
  Create or Save runs, `@osn/auth-ui`'s sign-up Cancel while its link is
  sent or resent. While a profile switch runs, the account menu's profile
  rows are disabled in both shells' menus (§Layout, The account menu).
  A row's action leaves the other rows alone, but on Settings → Security,
  where a press opens the step-up sheet and the panel's other actions are
  disabled with it, as an open sheet disables them.
- **The other reasons stay in `disabled`, and apply only while idle**
  (`disabled={!busy() && …}`). `disabled` wins over `busy` and drops focus to
  the page, so a reason that turns true mid-wait — the verification challenge
  dropping a spent token — would take focus away.
- **The handler checks too.** Each one returns early while its own wait runs,
  so no second request goes out whatever reaches it.
- **Not for a wait the button did not start.** Settings → Security's
  "Checking…", while the recovery-code count is not yet known, stays
  `disabled`. Pressed while a count already shown is read again, Generate is
  busy with the same words: that wait it started.
- **As it stands.** `/authorize`'s sign-in Cancel cannot see the panel's
  own waits: `@osn/auth-ui`'s `SignIn` reports no busy state, so while its
  Continue or a recovery send is out, Cancel stays live, and pressed then it
  leaves without waiting for that call. Its own decline it does follow: the
  panel is `inert` while it runs.

Uses in the app: the create-organisation dialog's Create ("Creating…"), the
edit dialog's Save ("Saving…"), Discover's Connect ("Sending…"), Connected
apps' Revoke ("Revoking…"), `/search`'s Connect ("Sending…") and Accept
("Accepting…"), Connections' Accept ("Accepting…"), Decline ("Declining…"),
Remove ("Removing…"), Cancel ("Cancelling…") and Unblock ("Unblocking…"), a
roster's Remove ("Removing…"), Try again on a bare route's failed card
("Checking…"), `/authorize`'s Allow ("Allowing…") and every Cancel there
("Cancelling…"), Settings → Security's Remove, Save, "Add an
authenticator app" and Generate while the read they act on is out
("Checking…"), a session row's Sign out and the confirm sheet's "Sign out
everywhere else" ("Signing out…"), Download my data ("Downloading…"), Send me a link
("Sending…"), Delete my account ("Deleting…"), an app's request's "Confirm
it's you" ("Confirming…", then "Taking you back…" while the tab leaves), Keep my account
("Restoring…"), `/authorize`'s Back to <app> on the deletion window ("Taking you
back…"), an organisation's Decline ("Declining…") and the Delete in
its confirmation dialog ("Deleting…"), its Leave sheet's Leave ("Leaving…"),
its Hand over sheet's "Send offer" ("Sending…") and the standing offer's
"Withdraw offer" ("Withdrawing…"), an invite card's Join ("Joining…"),
Accept ("Accepting…") and Decline ("Declining…"), and Save on Settings'
profile head ("Saving…"). The
rail's results panel shows the same words as text, since
a listbox option holds no button (`SearchResultRows.tsx`). The auth views' are
in `osn/auth-ui/DESIGN.md` §6.

## Form fields

A form field is `@shared/ui`'s `Field` with `labelTreatment="plain"`: `Label`'s
default look (the control step, 14px, at 500, full ink, the words as written)
6px above the control, then a hint at `text-meta`'s 12px in the secondary ink.
`Field` mints the control's id and names the hint in its `aria-describedby`.

- **An error about what was typed** goes in `Field`'s `errors`, announced and
  turning the edge red: the deletion flow's handle that does not match, and
  its "New owner" with no member chosen. A refusal from the server that names
  no field is not a field error: the organisation dialogs draw it above their
  buttons (§Empty states and failed loads, A failed action). The auth views draw their own `Notice` line
  and tie it to the field themselves (`osn/auth-ui/DESIGN.md` §7).
- **What stays a bare `Label`.** A field with an `InfoPopover` beside its
  label, since a label cannot hold a button (`@osn/auth-ui`'s Register Email),
  wired by hand and 6px above its control all the same; and the label of a
  label/value pair (Settings' Profile and Account cards, a muted `sm` `Label`
  over a disabled value). The code boxes (`OtpInput`) take a span in the label's
  look 6px above them, its id the boxes' `aria-labelledby`: `Field`'s
  `<label for>` names one control, and the boxes are a group
  (`osn/auth-ui/DESIGN.md` §4).

A field that asks for a handle is `@shared/ui`'s `UsernameInput` in the
`Field`, which draws `ProfileHandleInput`: an `aria-hidden` "@" inside the
field's box at its left padding, right against the typed text, in the
placeholder's secondary ink while the field is empty and the text ink once it
holds a character (a colour fade, §Motion). One part draws every handle field
— the create-organisation dialog's Handle, the deletion flow's "Your handle",
and the auth views' Handle — so the "@" cannot drift between them. The value
never carries the "@". The create-organisation Handle keeps its placeholder
"my_org" (shown beside the muted "@"), lowercases what is typed and drops
every character a handle cannot hold, and passes no `status`, since the
dialog checks nothing before Create; it sets `autocomplete="off"`, because the
handle names an organisation, not the reader's own account.

The two search fields take a name or a handle, so they draw the same "@":
the rail's combobox (`GlobalSearch`) and `/search`'s field (`SearchPage`) are
`ProfileHandleInput` with `type="search"`, the placeholder "name or handle",
and the visually hidden label "Search people and organisations". Each drops a
typed or pasted leading "@" (or several) from its value as it lands
(`stripLeadingAt` in `lib/search.ts`), keeping the caret on the same
character, so "@alice" shows as "alice" beside the one drawn "@" and searches
as "alice".

A search field's clear "×" is the one `@shared/ui` draws for
`type="search"` (`controlSearchClearClass`), not the browser's: at the field's
type size, in the placeholder's secondary ink at rest and the text ink with
the pointer on it (§Motion), `CanvasText` in a forced-colours theme. The
browser decides when it shows — in Chromium, on a focused or hovered field
that holds text; in Safari, whenever it holds text; Firefox draws none. A
press clears the field, which closes the rail's panel; Escape still clears
from the keyboard.

Uses in the app: the create-organisation dialog (Handle, `UsernameInput`
with its hint; Name; Description) and the edit dialog (Name, Description); the deletion flow's
"Your handle" (`UsernameInput`, with its hint "Type alice to confirm.") and
"New owner" (a `Select`); in the auth views, every form field but those
above.

## Choices

A choice among several is `@shared/ui`'s `RadioGroup` (`orientation="vertical"`,
`size="sm"`); one choice to accept is a `Checkbox` (`size="sm"`). Both draw the
drawn box, never `box="native"`, whose ticked state is the platform's blue.
Both follow `@shared/ui`'s one rule for choice controls
(`wiki/shared/component-library.md` §Choice controls), and no call site
passes a class that moves a circle, a box or a row: the circle or box sits on
its words' first line, 8px from them, the chosen dot is 8px in the centre of
its 16px circle, and keyboard focus is the house outline 2px off (§Focus).
Their words are `text-body`. Below `md` each choice is a 44px target
(`touch`): one-line and wrapped choices sit the same distance apart, and the
group sits where it would at `md`. A
day a choice keeps something until is a `text-meta` line in the secondary ink
under its words ("Deleted on 7 December 2026", `formatDay`, in the reader's
locale and zone), drawn by one part (`ChoiceWords` in `OpenActionCard.tsx`)
under a radio, a box and a choice with nothing to pick alike. Choosing a
person from a list is `@shared/ui`'s `Select` in a
`Field`; each option marks itself `selected`, since the list can be read again
(`wiki/shared/frontend-patterns.md`, the `<select>` note). An on/off is a
`Checkbox` too, its line under its words as the box's `description`: the
deletion flow's "Delete everything", collected with the answers and sent
only on step 3, as a box's choice is. Musubi draws no `Switch` (§Motion).
Ticked, what it takes out of play dims to 50% at once and only once: each
circle and box dims itself as it is disabled, each choice's words dim with
it, and the action's own words above them stay. A choice with nothing to
pick, one choice that is the action's default, happens whatever is answered,
so it is not out of play and its words stay at full strength (cire's line
for a wedding whose payout account the person holds).

An unchosen circle's and box's edge is `--ui-choice-edge`, which Musubi maps
to `--subtle`: 3.32:1 on a card in light and 3.62:1 in dark, over the 3:1 a
control's boundary needs (§The contrast contract). Chosen, they fill with
ink. A text field keeps `--input`'s lighter edge (§Borders): it has a label
above it and words inside it, while an unchosen circle has only its edge.

*Measured 2026-11-16 — the circle's and box's painted `border-color`
composited over the card's background on a 1px canvas, `contrastRatio` from
`@shared/color` (Chromium, `tests/pages/DeleteAccountPage.browser.test.tsx`,
which holds 3:1 in both themes).*

The owner's open alternative: map `--ui-hairline-strong` to `--subtle`
instead, which darkens every `Input`, `Select` and `Textarea` edge in Musubi
to the same 3.32:1 and ends the contract test's waiver. Not done; the choice
is the owner's.

Uses: the deletion flow's open actions (`OpenActionCard.tsx`) and its "Delete
everything" (`DeleteAccountPage.tsx`); `@osn/auth-ui`'s "I've saved these
codes" box; and `ProfileChoice` (below).

**Choosing a profile** is `ProfileChoice` (`src/components/ProfileChoice.tsx`),
on `/authorize`'s chooser: `RadioGroup` at `size="sm"`,
named by `aria-label` ("Profiles"), each profile a radio in a bordered row
whose edge turns ink when it is the one chosen (the owner's D3 A, [#2034's
first comment](https://github.com/englishstreetventures/osn/issues/2034#issuecomment-6680062893),
2026-11-06). The row is a hairline `border` on the 8px corner, padded 12px by
10px, 8px apart, 58px tall (the 36px avatar, or the name's 20px line over the
handle's 16px, inside the padding and the hairline). Under the pointer and
while pressed it washes at `bg-muted/50`, as the people rows on `/connections`
and `/search` do: the avatar's own circle is `--muted`, and at the full step it
would vanish into the row. The chosen row's edge is `--foreground`. Its words
are the profile's avatar (36px, hidden from a screen reader), its name at
`text-title` and 500, and its handle under it at `text-meta` in the secondary
ink when it has a display name; the account's main one says "Main profile"
after it (§Chips). The circle keeps the shared rule: on the name's line, 8px
from the avatar, not centred on it.
The frame is the app's own around the shared radio, which owns its look
(`shadcn/no-restyle` refuses a border or padding on it): the radio's label
stretches over the frame (`after:absolute after:inset-0`), so a press
anywhere in the row chooses it, and the frame is the containing block of the
radio's hidden input. The ink edge follows the value the part is given, not
`:has(:checked)`, which Firefox before 121 lacks.
`tests/components/ProfileChoice.browser.test.tsx` holds the roles, a press in
a row's padding, the arrow keys, the edges and the corner, at 390 and 1440px
in both schemes, and the main profile's row as tall as the others with a
30-character handle at 320px; and the wash under the pointer, apart from the
avatar's circle in both schemes.

**"Show other profiles"** stands under the rows when the app is on for two or
more of the profiles and not for all: only the ones it is on for are listed,
the main one first. It is `secondary`, `sm`, `max-md:h-10`, 12px under the
last row at its start edge, so it reads as the list's own and not as one of
the screen's actions, which run the column's width. Pressed, it puts the other
profiles under the rows already there and goes, chooses nothing, and gives
focus to the first one added, since the button that held it is gone. The rows
arrive at once, with no fade (§Motion): focus is on one of them, and a focus
mark never waits. The page is centred on the screen (§Layout), so it centres
again on its new height: the rows already there move up, by half of what was
added while the column still fits the screen. The caption under the list then
adds "Picking one it doesn't know adds another.", which it says only while
there is one to pick.
`tests/pages/AuthorizeScreens.browser.test.tsx` holds it before and after, at
390 and 1440px in both schemes.

## Auth surfaces

Sign-in, registration, step-up and the Security settings are `@osn/auth-ui`
views. `osn/auth-ui/DESIGN.md` governs them; this section says how Musubi
hosts them.

**How they render here.** `@shared/design-tokens/tokens.css`, which `App.css`
imports, carries the `@source` for `osn/auth-ui/src`, so the views' classes
compile in this app. The views write only the `ui-*` contract, which the
contract block in `App.css` maps onto this file's scale (§Token contract): a
panel heading is `text-title` at 500, body lines `text-body` in the secondary
ink, meta lines `text-meta`, names in a row 14px at 500. Their form fields,
links and busy buttons follow this file too: §Form fields, §Links and §Busy
buttons. A view's title in a dialog is the dialog's `DialogTitle`, centred, so
the sign-in and create-account dialogs are named "Sign in to Musubi" and
"Create your Musubi account" by the view; `ResponsiveDialogContent` takes no
`aria-label` there. Their Cancel is the footer's, as every dialog's is
(§Responsive layout, Dialogs).

Every control the views draw by hand takes Button's focus ring, not the base
outline (§Focus). Every text field in the views is `@shared/ui`'s `Input` or
`UsernameInput` (which draws `ProfileHandleInput`), so each draws `Input`'s
`--input` edge.

**Where each view mounts:**

| View | Where | Host file |
| --- | --- | --- |
| `SignIn`, `Register` | The sign-in and create-account dialogs (`Register` through `components/SignUp.tsx`, §Layout): a sheet as wide as the screen below `md`, a centred card capped at 384px above | `components/AuthDialogs.tsx`, mounted once above the shell switch by `ShellDialogs.tsx` |
| `SignIn`, `Register` | `/authorize`, unframed (`host="page"`), 24px under the client card, at the column's width with no side padding, the screen's notice slot above it (§Layout); "No account yet? Create one" sits 24px under `SignIn` and swaps to `Register`, whose Cancel reads "Sign in instead". The page's own Cancel, which declines, sits 24px under the panel on `SignIn`'s half. While a recovery session is held, "Create one", the title row's Cancel and the page's Cancel are hidden, since leaving the view would lose it. `AuthorizeSignIn` reports the half on screen and the hold to the page. While the panel's code loads, its placeholder takes the same shape (`SignInLoading`) | `components/AuthorizeSignIn.tsx`, in `pages/AuthorizePage.tsx` |
| `CheckEmailView` | Inside `Register` once its link is sent, inside `RecoveryLoginForm` once a recovery link is, and inside `ChangeEmailForm` once the link to the new address is | — |
| `ConfirmLinkPage` | `/verify/:requestId`, a bare route with no app shell: the wordmark above the card, in `AuthorizePage`'s `<main>` column. A sign-up link's page offers the numbers to pick; a recovery link's asks for the number typed (`typeNumber`). Its expired card also answers a link whose id names no flow | `pages/VerifyEmailLinkPage.tsx` |
| `DisownRecoveryPage` | `/recovery/disown`, a bare route with no app shell: the wordmark above one `Card padding="lg"` in `AuthorizePage`'s `<main>` column, `text-title` `h1` (taking focus on each state change) and `text-body` muted copy. The token is read from `#token=` on boot into memory and stripped from the URL; confirming spends it and clears memory. A polite `<output>` announces the busy state; the confirm and done cards take the default primary CTA, while the invalid/missing-link dead end takes `secondary` | `pages/DisownRecoveryPage.tsx`, `lib/disown.ts` |
| `RecoveryLoginForm` | Inside `SignIn`, from "Lost your passkey?" | — |
| `TurnstileWidget` | Inside `SignIn`, `Register`, and all three `RecoveryLoginForm` factor steps (emailed link, recovery code, authenticator app), when a site key is set | — |
| `PasskeysView`, `TotpView`, `RecoveryCodesView`, `SessionsView` | Settings → Security, in that order (the sessions after Recovery codes, the owner's D19 A), inside Settings' card, so their rows are nested 8px cards; each draws its own heading, and an intro where it has one (`PasskeysView` and `SessionsView` draw the heading alone), and each after the first is a section of its own under a hairline (`border-t pt-8`). The session list's current device carries the "This device" tag (§Chips) and no Sign out; "Sign out everywhere else" asks first in a sheet, "Sign out every other device?" (the owner's D16 B), whose action is `destructive` (§Status colours); a device signed out there that turns out to be this one (its row was not marked) signs the page out as the account menu's Sign out does, with its toast or its line. While the section's code loads, `SecurityLoading` draws the passkeys' head and one row, a block for each width as the view's own placeholder does | `components/SecuritySection.tsx` (lazy), in `pages/SettingsPage.tsx` |
| `ChangeEmailForm` | Settings → Security, last, after the sessions, a section of its own under a hairline (`border-t pt-8`). It draws its heading, "Change email", and no intro; its step-up is `StepUpDialog`'s sheet, which it opens itself for `email_change` with the passkey ceremony (a passkey, or a link to the current address). A change reads the sessions and the passkeys again behind the rows on screen (every other device is signed out; a passkey step-up moves its "Last used"), and hands the new address to the page: Settings → Account shows it for the session the change was made under, since that session's token names the old one. Under Account's Email, "Change it in Security.", a meta line tied to the field | `components/SecuritySection.tsx` (lazy), in `pages/SettingsPage.tsx` |
| `SecurityEventsBanner` | The account banner stack, above every signed-in page; its footer's link, "your security settings", goes to `/settings#security` in the same tab (`securityHref`) | `components/SecurityEventsBannerMount.tsx`, via `AccountBannerStack.tsx` |
| `ProfileOnboarding` | Settings, above the tabs, dismissible; its Create profile opens the app's create-profile sheet (`onCreate`, §Layout), which holds `CreateProfileForm` | `pages/SettingsPage.tsx` |
| `SettingsPage`'s guard on `RecoveryCodesView` | `SettingsPage` holds `RecoveryCodesView`'s `UnsavedCodes` and asks through `useBeforeLeave` before a link, a Settings tab, Back or Forward, including while new codes are still on their way | `pages/SettingsPage.tsx` |
| `RecoveryCodesPrompt` | The shell's recovery-code prompt keeps quiet on every Settings tab | `components/RecoveryCodesPrompt.tsx` |
| `StepUpDialog` | A sheet over the view that opened it — `PasskeysView`, `TotpView`, `RecoveryCodesView` or `SecurityEventsBanner`, or the data download, the account's deletion and its undo, or an app's request on `/confirm/:requestId` (`components/StepUpSheet.tsx`, through `createStepUp` in `lib/step-up.tsx`, which loads the sheet with the passkey ceremony on the first ask) — when an action needs it: as wide as the screen below `md`, a centred card capped at 384px above, as Musubi's dialogs are by default. Each caller gives the line under its title (`osn/auth-ui/DESIGN.md` §8): "To download your data, confirm it's you.", "To keep your account, confirm it's you.", the deletion's warning, the app's reason; `StepUpRequest` requires it. `tests/components/StepUpCallers.browser.test.tsx` and the deletion window's, deletion's and app request's browser tests walk each caller's sheet at 320px and 768px | — |

**osn-api's own page for `/authorize`.** A request osn-api cannot park
(an unknown client or redirect URI, a rate limit) never reaches Musubi:
osn-api renders a page on its own origin (`renderAuthorizeErrorPage`,
`osn/api/src/routes/auth/oidc.ts`). It copies `/authorize`'s ended card,
heading and line, without its link: no "Go to Musubi" and no legal foot. Its
look is inline CSS, since it cannot load this app's stylesheet: `--background`,
`--foreground`, `--card`, `--muted-foreground` and `--border` copied from
`App.css`'s `:root` and `.dark`, the SF Pro stack at 13/18 and -0.15px, the
`h1` at 14/20 and 500, a 16px-cornered card padded 24px on the hairline, in a
`28rem` column padded 40px and 24px and centred in the dynamic viewport's
height (`100dvh`, `100vh` where that is unknown), with `text-size-adjust`
held at 100% as Tailwind's base holds it here. Dark unless the system asks for light,
as `index.html` resolves no preference; a theme chosen here cannot reach that
origin. Its words name the trouble and never print the error code. A change
to these colours fails the E2E flow `musubi-authorize`, which compares the
page's values with `App.css` and what it paints with them.

**When the session ends.** The runtime ends a session when the issuer refuses
to renew it, and when another tab signs out or signs in to another account.
The shell then shows "You've been signed out." with a Sign in button, above
the account banners: `Notice`, `tone="info"`, `size="sm"`, `alert`, at the
banners' width (`ShellNotices`). One notice however many requests failed,
cleared by the next session. A sign-out in this tab and a cold load with no
session show none: the runtime reports no end for either, and the account
menu's Sign out says so itself. So a person who signs out in one
tab sees the notice in every other open tab, which is true.

The notice's Sign in opens the shell's sign-in dialog through
`useShellDialogs()`, as the shells' own buttons do (§Responsive layout).

A profile switch, a connection request, accept, decline, cancel, remove or
unblock, or an organisation's create, save, delete, decline or removal that
fails says so in a line, never a toast (§Empty states and failed loads,
A failed action); a session that ended reads the copy map's
"Your session has ended. Sign in again." after the lead, as any other failure
reads its sentence.

Download my data and Send me a link (Settings → Account's "Your data", the
deletion flow's first step, and Download on the window screen) say they went
in a toast: "Downloaded <file name>" or "Check your email for a link to
download your data.". A refusal is a line above the buttons: a limit reached
says when to try again ("You can download your data once a day. Try again
tomorrow.", "You can ask for three links a day. Try again tomorrow."); any
other failure leads with what failed and follows with the copy map's
sentence. On the window screen it shares Keep's place above the buttons, and
either press takes the other's line away. Keeping the account toasts "Your
account is back", and declining an organisation "Organisation passed on" or
"Organisation deleted".

**What Musubi supplies:**

- `productName` — `PRODUCT_NAME`, "Musubi" (`src/lib/auth.ts`).
- The API clients, built once in `src/lib/authClients.ts`; the authenticated
  ones send through `osnAuth.authFetch`, the page's one auth runtime
  (`src/lib/auth.ts`), so no view is handed a token.
- Ceremony runners: `runPasskeyCeremony` (`src/lib/webauthn-ceremony.ts`) to
  the Security views and the banner; `runPasskeyRegistration`
  (`src/lib/webauthn-registration.ts`) to `PasskeysView`;
  `runPasskeyRegistrationDeferred` (`src/lib/webauthn-registration-deferred.ts`)
  to `SignIn`.
- The Turnstile site key, `TURNSTILE_SITEKEY` (`src/lib/auth.ts`), and the
  challenge's theme, `resolvedTheme()` (`src/lib/theme.ts`).
- `AuthProvider` around the shell, and on `/authorize` one inside
  `AuthorizeSignIn` and one inside `AuthorizeDeletionWindow`, all on the same
  `osnAuth` runtime; the `Toaster` in `App.tsx`; and the
  `Dialog` that frames `SignIn` and `Register`, which draw none of their own.

## Token contract

`@shared/ui` parts paint only `ui-*` utilities, and the `:root` block under
"Design-token contract" in `src/App.css` says which of Musubi's colours, radii
and type steps plays each role. That block is the whole integration; the app's
own vocabulary (`bg-card`, `text-muted-foreground`) stays as written.

- **Colour.** Each `--ui-*` colour aliases a shadcn name, so `.dark` carries the
  mapping with it. Two mappings read wrong at first sight, and the comment
  above the block explains both: `--ui-accent-soft` takes `--muted` (a tint of
  the ink accent), not shadcn's neutral `--accent`; `--ui-ground-deep` takes
  `--secondary`, which in dark mode is lighter than the page. `--ui-accent-strong`
  takes `--primary-hover` (`#000000` light, `#ffffff` dark).
  `--ui-hairline-strong` takes `--input`, and `--ui-choice-edge` takes
  `--subtle` (§Choices); `--ui-success` and `--ui-warn` take
  the toast accents; `--ui-danger` takes `--destructive`; `--ui-focus` takes
  `--ring`.
- **Radius.** `--ui-radius-sm` 6px, `-md` 8px, `-lg` 16px (`--radius-card`),
  `-pill` and `-control` a pill, `-field` and `-menu-row` 8px (`--radius-md`).
  No `--ui-radius-sheet` is set, so sheets take the large radius.
- **Base rules.** The bare-border and focus rules (§Borders, §Focus) read the
  contract's `--ui-hairline` and `--ui-focus`, so a subtree that maps its own —
  the lab's cire column — draws its own colours.
- **Type.**

  | Contract step | Musubi value |
  | --- | --- |
  | `--ui-text-xs` | `--text-meta`, 12px |
  | `--ui-text-sm` | `--text-body`, 13px |
  | `--ui-text-base` | `--text-title`, 14px |
  | `--ui-text-md` | `--text-title`, 14px |
  | `--ui-text-lg` | 20px |
  | `--ui-text-xl` | `--text-display`, 24px |
  | `--ui-text-2xl` | 32px |

- **Tracking.** `--ui-tracking-tight` and `-normal` are `-0.15px`; `-wide` is
  `0em`, which the rail's small-caps "Social" tag uses.
- **Weight.** `--ui-weight-title` is 500, the weight `DialogTitle` and
  `CardTitle` read (§Typography, Dialog and card titles).
- **Elevation and scrim.** Musubi maps neither `--ui-elev-2` nor `--ui-scrim`,
  so a dialog casts the contract's `0 8px 24px rgb(0 0 0 / 0.12)` over the
  contract's scrim, black at 50% (`wiki/shared/design-tokens.md` §The tokens).
- **Motion.** `--ui-scale-enter` and `--ui-scale-exit` are 1: overlays fade
  with no scale (§Motion). Durations and easings are the contract's own;
  Musubi maps none.
- **Overrides.** Every `@shared/ui` class sits behind the `base:` variant, which
  has zero specificity, so a class passed at a Musubi call site wins without
  touching the library. `Card`, `Button` and `DialogContent` already take the
  contract's radii (16px, pill, 16px), so a call site adds no radius class to
  them.

## What screens MUST share

The SF Pro stack, the `-0.15px` tracking, the three-grey ink hierarchy, the
four-size scale, the two-radius + pill system, pill buttons in every variant,
and colour for status only: success, warn and red within the uses §Colour
names.
