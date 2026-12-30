# Host portal — design system

The visual system for `@cire/host` (`host.cireweddings.com`). Everything here
is implemented in `src/styles/global.css`; this file records the decisions and
the contracts, so a change to a colour can be checked against what the colour was
for.

The guest site (`@cire/invites`) and the marketing site (`@cire/landing`) have
their own type and colour and do not share this look. **The invite is a printed
thing; the portal is the desk it was made on.** All four cire apps — those two,
this portal and the vendor portal — share one corner scale and one motion ladder
(§4).

---

## 1. The one design law

> **The container is continuous; only its contents change.**

When a host moves between modules, sub-tabs, or steps of the invite builder, the
panel does not unmount and remount. It keeps its box and animates its height to
the new content. A view that a module or sub-tab change mounts fades in over the
held frame, and the view it replaces goes at once; the invite builder, one view
across its four steps, does not fade between them (§4, "A view arrives by fading
in"). Nothing in the chrome may jump: the module's view bar animates its height
with the panel's (§The stuck stack).

Every motion decision below follows from this. Where a transition would need the
frame to disappear and come back, the transition is wrong, not the frame.

---

## 2. Colour

### Two ramps, one mechanism

Every colour in the portal is a custom property on `:root`. Tailwind's colour
utilities are `@theme` aliases onto those properties. Switching theme re-points
the properties; no component knows a theme exists.

```
:root                                       → dark (the house look, the default)
@media (prefers-color-scheme: light)
  :root:not([data-theme])                   → light, for a first visit with no stored choice
:root[data-theme="light"]                   → light, explicitly chosen
```

The attribute selectors come last, so an explicit choice always beats the system
preference. `data-theme="dark"` needs no block of its own — it falls through to
the base `:root`.

Authored in **OKLCH**, because the ramps are built by moving lightness at a fixed
hue. The same moves in sRGB hex shift hue, and the greens drift blue.

### `@theme`, never `@theme inline`

`@theme inline` pastes the value straight into each utility and stops emitting
`--color-*` as a real custom property. Two things in this app depend on those
properties existing:

- the invite preview — `previews.tsx` and `PaletteField.tsx` write
  `style={{ color: "var(--color-gold)" }}` and rely on the _nearest_ scope
  defining it (the invite's own palette inside a preview, the portal's ramp
  outside one);
- anything reading a token from JavaScript through `getComputedStyle`.

A non-inline `@theme` whose values are `var()` still re-themes live, because the
resolution happens where the utility is used, not where it is declared.

The block is also `@theme static`. Tailwind emits only the theme variables it can
see a utility using, and it reads source as text — a token spelled only inside a
`style={{ … }}` object is invisible to it. Every such token currently happens to
be used as a class somewhere too, which means the invite preview works by luck;
`static` emits the whole block and takes the luck out.

### The tokens

| Token                                           | Role                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--bg`                                          | the page                                                                                                                                                                                                                                                                                                                                              |
| `--bg-deep`                                     | what the page recedes to behind a sticky bar or under a scrim                                                                                                                                                                                                                                                                                         |
| `--surface`                                     | a card                                                                                                                                                                                                                                                                                                                                                |
| `--surface-raised`                              | a menu or popover above a card                                                                                                                                                                                                                                                                                                                        |
| `--surface-sunk`                                | a well — an input, a code block                                                                                                                                                                                                                                                                                                                       |
| `--border`                                      | a hairline; decoration only, **no contrast contract**                                                                                                                                                                                                                                                                                                 |
| `--border-strong`                               | the visible boundary of an unfilled control; **≥ 3:1**                                                                                                                                                                                                                                                                                                |
| `--text`                                        | body ink; **≥ 4.5:1**                                                                                                                                                                                                                                                                                                                                 |
| `--text-muted`                                  | secondary ink; **≥ 4.5:1**                                                                                                                                                                                                                                                                                                                            |
| `--text-faint`                                  | large text, ornament, disabled; **≥ 3:1**                                                                                                                                                                                                                                                                                                             |
| `--brand`                                       | a _fill_ — an attending chair's                                                                                                                                                                                                                                                                                                                       |
| `--brand-hi`                                    | the hover fill                                                                                                                                                                                                                                                                                                                                        |
| `--brand-ink`                                   | the brand as readable ink on a ground; the reader's row bar                                                                                                                                                                                                                                                                                           |
| `--brand-wash`                                  | the brand at low alpha behind an active row                                                                                                                                                                                                                                                                                                           |
| `--on-brand`                                    | what sits on top of a brand fill                                                                                                                                                                                                                                                                                                                      |
| `--gold`                                        | metal — rules, ornament, the seal                                                                                                                                                                                                                                                                                                                     |
| `--gold-dim`                                    | the same metal, fading out                                                                                                                                                                                                                                                                                                                            |
| `--gold-ink`                                    | gold as readable ink; **≥ 4.5:1**                                                                                                                                                                                                                                                                                                                     |
| `--gold-mark`                                   | gold as a mark a host must see, never a word: the open module's icon and bar, a chosen answer's or card's edge and ring and, mixed with the hairline, the edge an unchosen one takes under the pointer, a switch that is on, a drop target; **≥ 3:1**, held as `--ui-accent-mark`. Dark takes `--gold`; light `oklch(50% 0.068 76)`, 4.52:1 on `--bg` |
| `--success` / `--warn` / `--error`              | status; separate from the accent, as status colour always should be                                                                                                                                                                                                                                                                                   |
| `--status-yes`, `--status-no`, `--status-maybe` | the fills of a status mark's circle (§Status marks); opaque                                                                                                                                                                                                                                                                                           |
| `--status-no-ink`, `--status-maybe-ink`         | the glyph on the red and bronze circles; **≥ 4.5:1** on its circle                                                                                                                                                                                                                                                                                    |
| `--warn-mark`, `--warn-mark-ink`                | the warning toast's triangle and its "!": the fill **≥ 3:1** on `--surface-raised`, the "!" **≥ 4.5:1** on the fill. Dark takes `--warn`; light an amber, `oklch(63% 0.135 70)` (3.26:1), since `--warn` reads brown as a fill that small (the owner's call, englishstreetventures/osn#2644), with `--on-gold`'s ink for the "!" (5.30:1)             |
| `--focus`                                       | the focus ring                                                                                                                                                                                                                                                                                                                                        |
| `--inner-lip`, `--elev-1`, `--elev-2`           | depth                                                                                                                                                                                                                                                                                                                                                 |
| `--lift-ink`                                    | `--elev-2`'s shadow colour alone, for the seating floor's SVG drop shadow while an item is dragged (§The floor plan)                                                                                                                                                                                                                                  |
| `--floor-flag`                                  | the seating floor's spacing outlines in Arrange room: `--warn-mark` in dark, `--warn` in light (10.87:1 and 5.28:1 on `--surface-sunk`; the owner's choice, 2026-12-20)                                                                                                                                                                               |
| `--glass-edge`, `--glass-ring`                  | the chosen glass's lit inner edge and its outer ring: the ring is the hairline at 0.5px in dark and `--gold-ink` at 80% and 1px in light (the owner's choice on #2371), **≥ 3:1** on the track there (§7, `SegmentedTabs`)                                                                                                                            |
| `--pill-ground`                                 | the ground a non-primary pill sits on: the surface at 30%, the glass track's own (§4, One pill language)                                                                                                                                                                                                                                              |
| `--card-ground`                                 | the same surface at 30% with the page under it, opaque: a bar stuck to the foot of a card, which the card's rows pass behind (§The Events page)                                                                                                                                                                                                       |
| `--pill-sm-height`                              | a small pill's height, 28px (§4, One form-field height)                                                                                                                                                                                                                                                                                               |

Four of these are worth stating outright, because they are the ones that get
misused:

**Only two border tokens.** `--border` is a hairline and is held to no contrast
floor, because a card is told apart by its surface, not by its edge.
`--border-strong` is the boundary of a control that has no fill, and clears 3:1
on both grounds. A third "control border" token was considered and rejected: two
is the number a reviewer can hold in their head.

**Gold is metal; `gold-ink` is ink.** `--gold` is for rules, ornament and the
seal, and must never carry readable text. On the light ivory ground it measures
1.55:1. Anything a host has to read that wants to be gold uses `--gold-ink`,
and a mark that says something by itself uses `--gold-mark`.

**`--focus` is its own token, not an alias of gold.** `--gold` is too pale on the
light ground for a focus indicator, which has a 3:1 floor. So focus is gold in
dark and the readable gold, `--gold-ink`'s value, in light.

**The light red is held on its darkest grounds.** `--error` in light is L 46%,
which keeps a `danger` `Notice`, its 5% box under the words, at 4.92:1 in a
card's well and 4.74:1 on `--bg-deep`.
`tests/styles/notice-contrast.browser.test.tsx` holds it at 4.5:1 on every ground
a notice sits on. The dark red is not tied to it.

### The contrast contract

`tests/styles/tokens.node.test.ts` parses the stylesheet — not a duplicated table — and
asserts every pair. It does two things a naive check does not:

- **Composites alpha.** Half the ink tokens are translucent, and `contrastOklch`
  ignores alpha by design. Each translucent token is blended over its actual
  ground in sRGB before it is measured, which is what a browser does.
- **Only asserts what has a contract.** `--gold` is absent by design.
  `--brand-hi` is a hover fill, so what is asserted is `--on-brand` on it, not it
  on the page.

It also asserts the two light blocks — the media-query copy and the attribute
copy — have not drifted apart, since they are hand-duplicated.

Tokens with a contract are only half of it: a word drawn in a token without
one breaks the contract as surely. `tests/styles/readable-ink.test.ts` keeps
every word and number in both portals and `@cire/ui` off `--gold`,
`--gold-dim`, `--gold-hi` and `--text-faint` (and their `ui-*` names), under
any variant, hover included: each line still naming one is listed there with
the ornament it paints — a hidden glyph, an icon beside its words, a graphic
held to 3:1. `tests/styles/readable-gold.browser.test.tsx` measures the words
the 2026-11-04 consistency audit found at 2.4:1 and under — the RSVP tally's
"Attending", a design card's "Current", the overview's figures, the guide's
count and step numbers, the palette's group label and Esc, a locked module's
name — at 4.5:1 on what they sit on, in both themes.

**What an open row or card holds is read on `--brand-wash`**, so each ink that
stands there has a contract with it. `tokens.node.test.ts` holds the words, and
`tests/styles/notice-contrast.browser.test.tsx` every `Notice` on it. As painted
on an open event:

| On the tint                                 | Dark | Light |
| ------------------------------------------- | ---- | ----- |
| A link, `--gold-ink`                        | 7.32 | 4.93  |
| The focus ring, `--focus`                   | 5.69 | 4.93  |
| `--text-muted`                              | 5.91 | 5.70  |
| An outlined pill's words, on its own ground | 8.21 | 5.33  |
| ✕ under the pointer, the narrowest pair     | 4.87 | 5.07  |

### Why these colours

They are the brand sheet's (the owner's choice, englishstreetventures/osn#2996,
picked from renders of the portal). `cire/vendor` keeps the same values.

| On the sheet                | Hex       | In the portal                                     |
| --------------------------- | --------- | ------------------------------------------------- |
| Near-black green, top right | `#091208` | dark `--bg`; the ink on every gold fill           |
| Deep green, the large panel | `#092109` | the hue of light's hairlines, borders and shadows |
| Gold                        | `#B49361` | dark `--gold`                                     |
| Ivory ground                | `#E5DED0` | light `--bg`                                      |
| Ivory of the marks          | `#F1ECE2` | dark `--text`; light `--surface`                  |

The other steps of each ramp move lightness from these. Light's `--gold` is
champagne, `oklch(77% 0.066 83)`, paler and softer than the sheet's, so the filled
button does not outweigh an ivory page (the owner's choice,
englishstreetventures/osn#3084, from renders of the portal). It is a fill under a
dark label, not an edge: at 1.55:1 on the page it cannot mark a state by itself.
`--gold-mark` does that.

**Light has one accent, and it is gold.** In light the `--brand` family and
`--focus` take gold values, so an attending chair, a picked household, a pressed
button, the reader's row bar and the focus ring all read
as the accent, and an attending chair matches the "Attending" mark
(`--status-yes`). Green in light is ink — words, icons, hairlines and field
outlines — or `--success`, which says a thing worked. In dark the `--brand`
family is green, on a green page. The components name the tokens and do not know
which theme they are in.

**The primary button is gold, not green.** `Button`'s `primary` fills with
`--ui-accent`, which this portal maps to `--gold`, and writes its label in
`--ui-on-accent`, `--on-gold` (6.61:1 dark, 9.18:1 light); the focus ring is
`--focus`. Gold is the commit in both portals and on the guest site, so a
pressed answer, a chosen glass pill and the button that saves them share one
accent (the owner's choice). In dark, green stays
a second, quieter mark: an attending chair (`--brand`) and the reader's row
bar (`--brand-ink`).

---

## 3. Type

Two families, both self-hosted at build time by Astro's Fonts API
(`astro.config.mjs`). The portal used to link `fonts.googleapis.com`, which cost
a DNS lookup, a TLS handshake and a render-blocking round trip to a third party
before a signed-in dashboard could paint — and told Google about every host who
opened it.

| Family             | Variable       | Tailwind       | Used for                                                                                  |
| ------------------ | -------------- | -------------- | ----------------------------------------------------------------------------------------- |
| Schibsted Grotesk  | `--font-ui`    | `font-body`    | everything else                                                                           |
| Cormorant Garamond | `--font-flair` | `font-display` | headings and dialog titles, the name of a thing, an account's initial, the invite preview |

Cormorant is for **headings and names**: the heading of a screen, a panel or a
card, a dialog's title and an empty state's, the name of a wedding, an event or a
household, and an account's initial. The invite preview draws the couple's own
faces. A portal is read as data — guest tables, budget columns, RSVP counts — so
the working face is a grotesque with real tabular numerals, not the invite's
stationery serif. The Budget's amounts and the plan's counts in Settings are the exceptions (§7). A small caps label that heads a group is `Eyebrow`, in the
working face. This is a deliberate divergence from `cire/invites` and
`cire/landing`, which are Cormorant + Lato throughout; the portal has no Lato.

**A figure is never Cormorant.** Its numerals are old-style: a 0 sits at
x-height and reads as the letter O, and a 3 drops below the line. The
overview's briefing figures — the days to go and the guests attending — are
`@shared/ui`'s `Stat` at its `lg` step: the working face at `text-ui-2xl`,
light, in tabular numerals. The words around them — the event's name, a month,
"No month yet", "Today!" and "Tomorrow!" — are the working face too, so the
briefing card reads in one face (the owner's choice, englishstreetventures/osn#2584).

**The Overview counts to whatever comes next** (the owner's choice,
englishstreetventures/osn#1305): the first event of any kind that has not
passed, an engagement party included. `weddingCountdown`
(`src/lib/wedding-month.ts`) decides what shows, here and on the rail's card
(§5, The rail's wedding card):

- **An event ahead:** the figure, or "Tomorrow!" or "Today!", with the event's
  name under it in `text-ui-sm`, `leading-ui-snug`, `--text-muted`. The name
  wraps and is never cut.
- **No event ahead:** the wedding's month, "June 2027", at `text-ui-xl`, light,
  and no number.
- **Neither:** "No month yet" in the same type. An owner has the button "Set your
  wedding month" under it, which opens Settings › Profile; the month is the
  owner's alone to save, so anyone else has the words and no button. "No month
  yet" shows only when the settings were read, so a failed read never says the
  couple has no month.
- **Settings that could not be read, and no event ahead:** "Couldn't load your
  wedding month. Refresh to try again." in a `danger` `Notice` at `sm`, the look
  of Getting started's failed read. It has no button, and no `alert`, since the
  line is there when the page first draws.

The eyebrow over the block is "Countdown" when a count stands under it, and
"Wedding month" over the rest.

**In a small panel the briefing is one line.** Under 56rem of panel, and on a
phone held sideways, a strip takes the briefing card's place, so what is late
stands on the first screen (§5, The Overview in a small window). It says the
same facts as sentences: "135 days to Ceremony", "Ceremony is tomorrow",
"Ceremony is today", "Wedding month: June 2027", "No wedding month yet" with an
owner's "Set the month" link, or "Couldn't load your wedding month. Refresh to
try again." Its figures are the working face at `text-ui-lg`, light, in
`--gold-ink`; the words `text-ui-sm`, `--text-muted`; "160 of 240 replied" is
`text-ui-xs` and opens the replies. The bar stands beside it where 48px is left
for one, and never on a phone held sideways. An event's name is the one thing that
is cut short: the count, "tomorrow" and the replies always show whole. From 28rem
of strip a hairline parts the facts, and none starts a line. The name asks for
12rem there; where the rest does not fit beside that, the replies take a second
line, except on a phone held sideways that has those 28rem, where the name gives
way and the strip stays one line (`Overview.window.browser.test.tsx`).

**An event's name reads from its own side.** A couple writes it, so it takes
`dir="auto"` wherever the Overview or the rail's card draws it: a name in Arabic
or Hebrew then loses its end to an ellipsis, not its first words, and keeps its
closing mark at its end. On the page and in the card it stays at the left
(`text-left`), under the count or in its column; in the card's tooltips it
stands at its own side. A new line that shows a couple's own words does
the same.

`tests/components/Overview.countdown.browser.test.tsx` holds a long name and the
words inside their column at 390px and 1280px, and the first word of an Arabic
name in What's next and Attending by event.

Two rules in `@layer base`:

- `table`, `time` and `[data-numeric]` get `font-variant-numeric: tabular-nums`.
  Cheaper and more reliable than a second numeric family.
- `h1`–`h4` are always roman. Cormorant's italic is lovely in running copy and
  wrong as a heading face — it reads as decoration rather than hierarchy, and it
  clips descenders at the leading these headings use. Emphasis is carried by
  weight, gold and rules instead.

**An account's initial** (`PersonAvatar`'s `initial`, the account trigger and
the guest site's account card) is the one display line not set on a step: the
semibold display face at half the circle's inside width (`text-[50cqi]` on a
root that is its own container), so 17px in the 36px trigger and 19px in a
40px circle, in readable gold inside a hairline, on the trigger's pill ground.
Semibold because Cormorant's
thin strokes go faint at that size on the light ramp.

**The steps.** Size, tracking and line height come from the contract's steps —
`text-ui-*`, `tracking-ui-*` and `leading-ui-*`, set in `global.css` — never
from Tailwind's own. A paragraph of prose takes `leading-ui-normal` (1.6) and a
hint or a tight stack of lines `leading-ui-snug` (1.4); `leading-ui-relaxed`
(1.75) is the `md` `Notice` body's (its `sm` box takes 1.6, its `inline` line
1.4). Words or figures in Cormorant are never set at a line height of 1, because
its descenders need the room. A display line that keeps to one line — the
wedding switcher's name — takes `leading-ui-none` (1.1); a title
that can wrap — a section heading, a popover's title, a wedding's name in the
list — takes `leading-ui-tight` (1.2). Where a display line is clipped, as the
switcher's name is by `truncate`, 1.1 is still short of Cormorant's g, j, p and
y, so the line keeps 2px of padding inside the clip. Tailwind's `leading-none`
stays only on a glyph or a short label — a ✦, an avatar's initial, a status
word, a run sheet flag — which is where `@shared/design-tokens` keeps it. The
invite preview is the exception: it draws the guest site's lines at the guest
site's own line heights. Text in a code face — an id or a claim code, a file
name, the counts in the overview's and the RSVP page's summaries, and the module
rail's counts — takes `font-ui-mono`, the platform's monospace; the portal loads
no mono family.

**A line earns its place.** A heading, an eyebrow or a label names a control, a
region a reader moves to, or data; a line that only decorates is not drawn
(the owner's choice). The RSVPs view draws no
intro: the chosen sub-tab says "RSVPs" on screen, and a hidden `<h2>` gives a
reader moving by headings the name the intros of Households and Edit give
theirs. Below a 47rem panel Households hides its heading the same way, and its
intro is the count beside the download. The RSVPs download ends the bar's first row, after the event strip,
and on a phone the search row (§4, One pill language, A page's download).
A module draws no title, no rule and no hint over its content (the owner's
choice, englishstreetventures/osn#3069: "the sidebar already tells you where you
are"). The rail marks the open module; on a phone the bottom bar does, and More
wears the module's icon and name when it is not one of the bar's four. Its
sub-tabs, or its first card, start at the top of the panel
(`tests/components/Overview.header.dom.test.tsx`,
`Overview.look.browser.test.tsx`). The label stays as an `sr-only` `<h2>`: a
reader moving by headings needs it, and an in-app link that opens a module puts
focus on it. The panel then wears the focus ring for it
(`GuestsStack.browser.test.tsx`). The hint stays where it tells a reader
what is behind a module before they open it: the rail's tooltip and collapsed
label, and the command palette. A helper's page follows the same rule: its rail
and its bottom bar hold the one tab a helper may open, Run sheet
(`tools/e2e/tests/flows/cire-helper-scope.flow.ts`).

**A word a card's label already says is not repeated on its rows** (the
owner's choice, englishstreetventures/osn#2359). The Overview's "Attending by
event" card lists each event and its figure alone, not "200 attending". The
list carries the label as its name (`aria-label`), since a name read from the
small-caps label can come out in capitals. A figure keeps its line
(`shrink-0`, `whitespace-nowrap`) and a long event name is cut short instead
(`min-w-0`, `truncate`); the narrow body's one column is `minmax(0, 1fr)`
(`overview-body`), so the name cannot widen the column past the screen.
`tests/components/Overview.look.browser.test.tsx` holds both at 390px and
1280px. **A date on the Overview reads as What's next prints it** ("25 Oct",
`fmtAgendaDate`), the Budget card's next payment included.

**What's next is grouped by urgency** (the owner's choice of three layouts,
2026-12-22): Overdue, This week (the seven days from today), then Later, and an
empty group draws nothing. Overdue alone has a ground, `--error` at 10% on the
`md` corner, reaching 12px past the rows on each side; its heading is
`--error`, the others muted, all at `text-ui-sm` medium. The word is said once,
by the heading, never on a row. A row's name has the first line and wraps once,
the date sits under it at `text-ui-xs`, and a payment's amount ends the row. A
name keeps at least 8rem: an amount that would take it below that drops under
the date. `Overview.look.browser.test.tsx` holds the
groups, the names and the amounts at 320px, 390px and 1280px, and the contrast
on the Overdue ground in both themes. Each group's list also sets `grid-cols-1`
for its narrow column, for the reason `overview-body` does.

A Checklist, Vendors or Budget card on the Overview that is still loading draws
its own lines hollow under its eyebrow (§4, Skeletons). Each card is a button,
and three statuses would announce themselves side by side, so one hidden status
over the three speaks for them all and none sits inside a button. Once the
reads end, a card whose read failed says so in one muted `text-ui-sm` line,
"Couldn't load your tasks. Open it to try again.", and still opens its module;
Budget says it as soon as its own read fails. A skeleton never pulses for
something that is not coming.

**An eyebrow over a heading says what the screen does not** (the owner's
choice, englishstreetventures/osn#1991). Where the rail, the open
sub-tab, the top bar, the button that opened a dialog or the heading itself
already names the thing, the heading stands alone: no "Settings" over "Wedding
profile", no "Guest list" over the Households tab's heading, no "Crop" over the
crop dialog's. `SectionIntro` draws a heading, an optional line and its
actions, and no eyebrow. An eyebrow stays over a heading only when it carries
something the screen lacks — a count, a date, a step, a state, the tier: the
upgrade dialog's "Upgrade from Gold" over the feature's name, a locked module's
"Included with Gold", the sign-in page's "Cire · Host portal", the only words
telling the two portals' sign-in pages apart. A detail that is not a label
goes under the name it belongs to, not over it: a wedding tile prints the
wedding's slug, the guest link's path and what tells two weddings of one name
apart, under the name in muted small caps, as the wedding switcher does.
Removing an eyebrow never removes the heading element under it. A label that
stands alone — a card's, a fieldset's legend, a group's head — names its block
and is not a pair, so this rule leaves it be. The guest invitation's section eyebrows are the
couple's copy in the invite's own design, not the portal's (`wiki/cire/cire-invite-designs.md`).

---

## 4. Shape, depth, motion

**Radius.** Soft shapes, by the owner's choice (2026-10-28): smoother and less
rigid, with pills for actions, 14px for fields and tiles and 16px for cards. A
part paints a _role_, not a size, so the stylesheet decides once how round each
role is. Two sets of names carry it:

- the steps in `@theme` that the app's own `rounded-*` utilities read —
  `--radius-hair`, `--radius-sm`, `--radius-md`, `--radius-pill`;
- the contract's `--ui-radius-*` roles, which the `rounded-ui-*` utilities and
  every `@shared/ui` and `@cire/ui` part read. `field` and `lg` exist only as
  roles, so `rounded-ui-field` and `rounded-ui-lg` are the one way to paint them.

| Role      | Written as                        | Value              | Paints                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------- | --------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `control` | `rounded-ui-control`              | 999px, a pill      | every action `Button` (§7); a file input's button (`@cire/ui`'s `FileInput`); the invite preview's mock Respond and Event details                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `field`   | `rounded-ui-field`                | 14px               | `Input`, `Select` and `Textarea`; `Button`'s `tile` and `field` variants and its `swatch` size; a trigger shaped like a field (the date and colour pickers); a read-only value box and the copyable invite message; a framed picture or crop box; a block pressed to choose (the code-style and remint radio cards, an enquiry inbox row)                                                                                                                                                                                                                         |
| `lg`      | `rounded-ui-lg`                   | 16px               | `Card` and `cardClass`; the centred `Modal`; any bordered, padded block set on the page rather than inside another box — a form, a filter bar, a summary band, a panel, a list card with `py-3` or more, the guest editor's household card, the import's diff preview, the danger zone, the getting-started guide, a disclosure on the page (`Disclosure`'s card tone — change history, the import guide, "Arrange tables"), a message bubble, the login card, the command palette; and the invite preview's hero title panel, gala code card and mock event card |
| `md`      | `rounded-md`                      | 10px               | popovers, menus, tooltips and toasts: every UI SDK popover and dropdown menu, the rail tooltip and `ActionTip`'s panel, the module card, the co-host suggestion list, a task's time popover, the notes field's `@` list; What's next's Overdue block and Payments due's; `--toast-radius`. `@shared/ui`'s `Popover` and `DropdownMenu` write it `rounded-ui-md`, the same 10px                                                                                                                                                                                    |
| `sm`      | `rounded-sm`                      | 6px                | the small steps, below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `hair`    | `rounded-hair`                    | 2px                | colour swatch dots, an inline code mark, the run sheet's event diamond, the reader's own mention, the import guide's sample table                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| (none)    | `rounded-[4px]`, outline only     | 4px                | a hollow row's bars and glyphs, in `SkeletonOutline` (§Hollow rows, below): a step of its own, for a bar of letters, never a role                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pill`    | `rounded-full`, `rounded-ui-pill` | a pill or a circle | every `Chip` — status words, outlined badges (the top bar's and a co-host's role, a locked rail row's plan, "Connected", "New" on an unsaved household, a seated guest's reply, an invite section's state), "Enquired" on a listing the couple has written to, tags (a vendor's or a gift's category) and the run sheet's flags; `Button`'s `chip` variant; `Meter`'s track; and the round marks — avatars, status circles, the dotted circle of a task nobody holds, switches                                                                                    |

**The small steps.** A box keeps a small corner where a soft one would make it
read as something else: a 14px checkbox looks like a mistake. (A checkbox or
radio is the browser's own box at its 2px corner, §Checkboxes and radios.)
`sm`, 6px, paints:

- notices (`Notice`'s `md` and `sm` boxes — its `inline` line draws no box)
  and empty states (`EmptyState` and a hand-written empty panel);
- a badge with text that is not a pill — a dress code, a key hint (`kbd`);
- a bordered box nested in a card, a modal or a frame — the change preview
  inside the centred `Modal`, the reply form in its guest's block on RSVPs or
  under their line on Answers, the colour area in its popover, a step card inside the import guide, a
  `Disclosure` set inside another box (`nested`);
- a compact row (`px-3 py-2`) of text and glyphs — a registry item, a seat, an FAQ entry, a couple's question
  (`py-3`, §The couple's questions), a vendor's photo or package in the vendor
  portal (`p-3`) — and the run sheet's
  bands and rows, whose coming-up wash is a table highlight;
- a menu row's or a nav row's highlight — the command palette, every portal
  menu's rows (the shared menu's accent look, `@shared/ui` `menu-classes.ts`,
  through `rounded-ui-menu-row`, which cire leaves to `sm`), the co-host
  suggestion list's rows (the palette's 10% gold wash, fading only under the
  pointer, with the menus' 2px inset ring in the focus colour while the arrow
  keys move it, since focus stays in the handle field; its panel and label are
  the accent menu's, `menuPanelClass` and `menuLabelClass`),
  the rows of the notes field's `@` list (`PersonOption.tsx`, fading only under
  the pointer), the module rail's rows, its sliding pill and its collapse
  toggle, the top bar's wordmark wash (`Wordmark`, whose box pulls 4px left
  and none right, so its focus ring clears the divider beside it by 4px), a
  date picker's day cell, a sortable column head;
- a vendor's photo and the letter's plate, inside a card or a dialog
  (`PhotoBox`), and the strip an opened listing's photos turn in;
- table frames, to match `Table`'s own frame (`base:rounded-ui-sm` in
  `shared/ui/src/ui/table.tsx`): the guest list, the RSVP table, the phone's
  stacked reply list and their skeletons. A 16px frame would need a corner role
  for `Table`, since the shared `Table` also draws musubi's and pulse's tables;
- the invite preview's frames (`PaletteField`, `PreviewPane`, `previews.tsx`).

**Where the table does not decide a corner:**

- **Nested boxes.** A box set inside another takes the outer corner less the
  padding between them, to the nearest step. So a box in a 16px card or modal
  is 6px, and the registry swatch's picture is `rounded-md` inside its 14px
  frame with `p-1`.
- **Skeletons** are `@cire/ui`'s `Skeleton` (§7), in the corner and fill of
  what they stand in for (the owner's choice): a card or a list card at 16px and a
  table's rows at 6px, both at the full surface; a filter field at 14px and a
  chip strip or a tab track as a pill, both at 60% of it; no edge on any. They
  hold the view bar's pieces in every view, and the rows of the views that do
  not draw hollow rows yet: the guests editor and the co-hosts. Each takes the height of the item it stands for and
  the spacing of its list, measured in the browser tier at 1280px for a wedding
  the size weddings reach — the first item's, where the items differ — and
  keeps it on a phone. A section intro's actions, which arrive with the list,
  keep their room unseen while it loads (`SectionIntro`'s `holdActions`), so
  the first placeholder stands where the first item lands, at 1280px and at
  390px. `tests/components/skeletons.browser.test.tsx` holds each to 2px.
  `tests/styles/skeleton.test.ts` fails on a hand-drawn `animate-pulse`.
  Pending the owner's answer on englishstreetventures/osn#1944: whether the
  guests editor draws hollow rows too, as the replies, the
  households and the overview do; whether the RSVP event strip's placeholder
  takes the glass track's 30% surface and hairline or keeps the pill's
  edgeless 60%; and whether an intro's actions keep empty room or show
  disabled while the list loads (englishstreetventures/osn#1943).
- **Hollow rows** are `@cire/ui`'s `SkeletonOutline` (§7): the view's own
  row rendered from a typed sample and drawn hollow, the owner's choice on
  englishstreetventures/osn#1955 (Q6 C, Q7 C). Each run of words or digits is
  a bar the height of its letters, one per wrapped line, with a **4px** corner
  at both ends of every line; a dot or a dash between words draws nothing; a
  boxed control (a button, a field, a switch's track, a meter) or a part
  marked `data-skeleton="block"` (a status disc, a chip) is one block in its
  own corner, and so is a picture (`img`, `video`, `canvas`), its pixels
  hidden; a glyph is a small 4px block; a button marked
  `data-skeleton="text"` (a sortable head, a card's call to action, a whole
  agenda row) draws its words and its glyph. Bars, blocks and glyphs are
  the **ink at 10%** — not the surface, which vanishes on a household bar or a
  card — and pulse on the loaders' pulse; the frame, the head strip, the
  household bars, the hairlines and every ground stay as they are, and still.
  The 4px corner is a step of its own, not a radius role: it belongs to a bar
  of letters, about 11–16px tall, and to nothing else.
  Five views draw their first load with them: the RSVP replies (three replies, as
  the table or the stacked list, with the side column beside them or its folded
  line over them), the households (the head strip and three
  households, with the count line over them, in the view bar from a 61rem
  panel, or beside the download below 47rem), the couple's questions (two rows, with the grip and the
  actions of a page that may change them), their answers (the meal, two dishes
  and one name) and the overview (the briefing, the
  agenda and the cards beside it). Each renders its own markup from typed samples kept beside the view
  — never shown, since every word in an outline is transparent (the owner's
  call on #1955) — so the outline takes the loaded rows' layout at every
  width, and a count or legend line is drawn as its bars, not held empty.
  `tests/components/skeletons.browser.test.tsx` holds each outline's box, and
  its first bar, to 2px of the content and the first line that land, at
  1280px and 390px, and checks that nothing in a busy region can be reached.
  **The whole portal draws hollow too** while the session and the weddings are
  read (`PortalOutline`): the rail's rows (`RailSample`) beside
  the Overview's own sample or, for another module, three card `Skeleton`s; the
  wedding list is one tile and the dashed one; Security, "Your Cire data"
  and setup's pages are the three blocks alone. A visually hidden status names
  the wait. The
  rail's counts, plan pills and wedding card are not known yet and are left
  out, the card's room held. The Overview's cards beside What's next wait for the
  plan, which decides how many there are and so where each stands: they are drawn
  hollow once the weddings answer. Nor is the seat known, so two addresses
  draw a page that does not come: a helper's, whose rail holds the run sheet
  alone, and a module the plan locks, which lands on the Overview.
  `tests/components/OrganiserApp.outline.browser.test.tsx` holds the panel,
  the agenda and the tile to 2px of what lands at 1280px and 390px, and the
  rail, on the Overview and on Guests, at 1280px.
- **A panel on its way shows no words** (the owner's choice, 2026-12-24: "turn
  the short loading into a skeleton view as well"). `PanelLoading` stands for a
  module's panel while its chunk is fetched, and for a view that can draw
  nothing before its first read: the run sheet, Seating's event list, the
  invite builder, Browse, Enquiries and setup's saved answers. It draws the
  three card `Skeleton`s the portal's outline draws, whatever the module, so one
  takes the other's place without changing shape. A visually hidden `<output>` says what is loading,
  and beside it, never around it, the box of blocks carries `aria-busy` and
  holds 20rem, so the panel does not fall and rise again. Seating's chart draws a bar for the count line and card
  blocks in the chart's own two columns.
- **No wait for content shows words** (the owner's choice, 2026-12-24: "yes it
  should replace all the loading lines"). A part of a view still on its way is
  `HollowWait`: the part's own markup, filled from a sample and drawn hollow,
  with the same hidden status, `aria-busy` and 300ms hold as a panel. It draws
  two of the weddings in "Your Cire data", three
  rows of the change history, a month in a vendor's calendar, the event field
  in the time editor, one question in the reply form, the notes field, the vendor field on a budget line, the
  price in the upgrade dialog, the line that names who money gifts go to and
  the two paid plans on setup's plan page.
  A task's details draw two people's names the same way. The
  Overview's three cards are hollow the same way under one status between them
  (§3). A new wait takes `HollowWait`'s shape.
  Words stay for what failed, for a button that has been pressed
  ("Checking…", "Opening checkout…"), and for work the person started: a
  download, a removal in rounds, a page read for its pictures. An enquiry's
  messages are drawn hollow by `MessageThread` itself, in both portals (§7, An
  enquiry thread), which `EnquiryThread.wait.browser.test.tsx` holds.
  `tests/components/ContentWaits.browser.test.tsx` holds the rest, and holds the
  cards, the price, the hand-over line, a task's people and the event, notes and
  vendor fields to 2px of what lands.
- **One wait, held once.** Every one of these, and the portal's outline, stays
  unseen for the first 300ms (`@cire/ui`'s `LateIn` and `late-in.css`, §4 Motion), its
  room held, so a quick load draws nothing. Placeholders that follow each other
  count as one wait from the first one's start (`joinWait`,
  `@cire/ui/lib/one-wait`): after the portal's outline, or between a chunk and
  the view's own read, the next one shows at once and the panel is never blank
  between them. A frame drawn with no placeholder ends the wait.
  `tests/components/PanelLoading.browser.test.tsx` holds all of this.
- **The invite preview** gives an element it mirrors the guest element's corner.
- **A card holding a stuck head** clips with `overflow-clip`, never
  `overflow-hidden` — the guest editor's household card. `hidden` makes the card
  a scroll container, so its head would stick inside the card and scroll away
  with it; `clip` cuts the corners and leaves the page as the scroller.
  `GuestsStack.browser.test.tsx` fails "card header holds" with `hidden`.
- **Fields** take the 14px field corner at one of two heights, below (One
  form-field height).
- **The phone's module menu** is `@shared/ui`'s `Dialog` with
  `presentation="bottom"`: the `sheet` corner on its top edge and none at its
  foot, over the house scrim (§5, The bar at the foot, on a phone).
- Tailwind's other default steps (`rounded-xs`, `rounded-lg`, `rounded-xl`,
  `rounded-2xl`) still generate and belong to no role. None is written in
  `src/`; a corner that wants one takes a role utility instead.

The scale is the same in all four cire apps, and so is `--toast-radius`
(`md`, in the three that load `@shared/toast`). `cire/vendor`'s
`tests/styles/tokens.node.test.ts` reads all four stylesheets and fails if a role or
a step differs. The guest site and the marketing site add one role, `sheet`, at
1.75rem, for their bottom sheets; this portal's one sheet, the phone's module
menu, reads the same role, which it leaves at the contract's fallback, the
`lg` corner. They give the steps the
same kinds as here, and two more: a small panel the size of a notice at 6px (the
gift page's "Send gifts to" box) and a legal page's inline placeholder at 2px.
Their pages list every corner they paint
([cire-invite-designs](../../wiki/cire/cire-invite-designs.md) §Corners, labels
and motion; [cire-landing](../../wiki/cire/cire-landing.md) §Corners, labels and
motion).

**One form-field height: a form field is 34px, a filter is a 28px pill.** Two
heights, chosen by what the field does (the owner's choice):

- **A form field is 34px** — any `Input` or `Select` that enters or edits a
  value takes `@shared/ui`'s `size="form"` (12px sides, the base type step),
  or `size="form-compact"` (8px sides, the small step) in a narrow cell or an
  inline editor — so the 14px corner leaves a straight side. That is
  every field in a form or a modal, the guest editor's household name and cells,
  the budget's add form, total, amounts, payment form, notes and price per head, the
  registry's add form and inline editor, a vendor's edit form, a task's details, a
  co-host's handle, role and run-sheet scope, a vendor's status and listing
  email, a budget line's vendor, a vendor's budget line and its name, the event
  drawer, the run-time popover and the colour picker's hex value. The compact box
  is the guest editor's household name and cells, the
  registry's inline editor, a vendor's edit form, a task's details, the
  budget's price per head, the vendor's budget line and its name, the colour's hex
  value, a co-host's role and run-sheet scope selects, a vendor's status select, a
  vendor's listing email and the registry picture's shop link. `@shared/ui`'s
  `ProfileHandleInput` hands its
  `size` to its box, which holds the "@" and the input, so a co-host's handle
  field takes a form field's height, corner, edge and focus ring. The "@" sits
  inside the box, right against the handle, in the placeholder's ink while the
  field is empty and the text's once it holds a character, a colour fade on
  `--dur-fast` with `--ease-out`; under reduced motion it turns at once. The
  date picker's read-only box and the invite link's are a `readOnly` `Input`
  at `form`, in full ink; the date picker's trigger takes
  `controlClass("form", …)`, so its edge, fill and focus are a form field's, and
  so are the colour picker's and a task's time, both at `CONTROL_HEIGHT.form`.
  The date picker's height is one rule, 34px at least with 4px above and below
  its words, so a long date that takes two lines grows it and is never cut. With
  no date set it says "Pick a date…" in the placeholder's ink, at full strength.
  Under forced colours, where `controlClass`'s ring, a box shadow, is dropped,
  the colour picker's and the time's draw a 2px outline, 2px off. The dietary picker's trigger is `Button`'s
  `field` at `form`, 34px. A
  `Textarea` takes the size's sides and type, and no height: `base:min-h-15`
  holds it at its rows. `tests/styles/form-field.test.ts` reads every `Input`
  and `Select` in `src/` and fails on one without a form size but the two
  filter parts, a filter not on one, or a field carrying a height class.
- **A boxed button in a row with a form field is 34px too** —
  `Button`'s `form` size, with md's type — so the row lines up: Add
  payment, Add to budget, the budget total's Save and Cancel and those of a
  budget item's vendor, Add table and a
  table's Save and Cancel, a seating plan's rename Save and Cancel, Add
  vendor, List + invite, Send invite and their Cancel, Add host, Find pictures, and on a
  household card Delete household (beside the name,
  or under it on a narrow panel) and Add guest at the card's foot. A
  borderless button (`link`, `subtle`, `bare`) draws no box and keeps its
  size; so does a button stacked under the fields rather than beside them. The
  Budget's Add item is the same 34px beside its list's heading, and so is the
  Checklist's Add task.
- **A filter is 28px, and grows with its bar on a wide window** (§5, The bars, a
  size up on a wide window) — `FilterSearch` or `FilterSelect`
  (`src/components/FilterField.tsx`), the shared `sm` field, 28px of its own —
  so the 14px corner is half its height and rounds its ends: the guest-list
  and RSVP search boxes, the RSVP sort select, the vendor directory's
  Category, Keyword and Location, and the seating chart's Event and Plan
  selects (which chart, and which of its plans, to show). The Checklist's Whose
  tasks is one too, drawn by `PeoplePicker` with the same edge and ground
  (`FILTER_EDGE`) and the same steps (`--strip-h`). At rest a filter
  takes the glass track's look beside it, the hairline on the pill ground, so
  it is not the heaviest thing in its bar; what says "a field" at 3:1 (WCAG 1.4.11) is its glyph in the secondary
  ink — a 14px magnifier leading a search box (Location's too), a select's own
  chevron at its end, and, while a search box (`type="search"`, so the
  guest-list and RSVP ones, not the directory's) holds text under focus or
  the pointer, the browser's clear "×" at its end, `@shared/ui`'s
  (`controlSearchClearClass`), at the box's type size in the same secondary
  ink, turning to the body ink under the pointer on `--dur-fast` (the owner's
  choice, englishstreetventures/osn#2930). Under the pointer and with focus its edge turns to
  `--border-strong`, on `--dur-fast`, and the focus ring is the field's own
  (the owner's choice). The strips and the reply
  key beside them are 28px too, and in a bar all of them take the steps in §5.
  A bar's action is the same
  height: `Button`'s `sm` is 28px in the portals (`--pill-sm-height`), so
  Add household, Clear filters, Print, Download seating CSV and the seating
  plan actions (Use this plan, Duplicate, New plan, Rename, Delete plan) need
  no height class, and its `icon` is a 28px circle.

Why: a pill reads as a search box. That is right for a filter, which is one,
and wrong for a field that holds a value, which should look like the form field
it is; one height for every form field keeps a form's rows level wherever it
sits. The owner chose from the heights side by side.

The rule is the portals' — this one and `cire/vendor`. The guest site is not a
portal: its fields are `@shared/ui`'s ink fill at the `touch` size, 46px on a
phone and 44px from 640px (46.75px on its 17px desk root), so a guest's tap
target never drops under 44px (the owner's choice). The dietary picker's trigger in the reply editor,
`@cire/ui`'s `field`-variant button, is 34px too. Not on the rule, and why: the
command palette's search box draws no box of its own.

**A setting that saves as it is pressed is a switch, not a box**
(`@shared/ui`'s `Switch`): a guest's "may bring a plus-one", the floor's "Real
size", and the Overview's "Email me a daily summary" (the owner's choice). Where
a press must wait for its save, the switch takes `busy`, never `disabled`, which
drops keyboard focus. A box is for a choice saved with a form, or an item marked
off a list: a task done, a payment paid.

**Checkboxes and radios: the checked box is the browser's, the unchecked one
sits on its surface.** A checked or indeterminate native box keeps the
browser's own fill and tick on purpose: it reads as a form control. An
unchecked one is drawn, in `global.css`'s base layer, with no fill and a 1px
`--ui-hairline-strong` edge (`--ui-ink-secondary` on hover), at the native
box's 13px and 2px corner (a radio round), so ticking moves nothing; disabled,
it fades to 0.4. Only the edge fades, on `--dur-fast`. Why: the browser's white
unchecked box stood out from every ground, and the browser's blue fill makes a
ticked one look like a form (the owner's choice). So no checkbox or radio carries
an `accent-*` class: every ticked box is the browser's blue. The one exception is
the radio on setup's plan cards, gold for a reason of its own (§7, The plan
cards).

Every checkbox and radio but five sets of radios — the code-style and remint
cards, and setup's plan cards, month tiles and "We haven’t decided", each a bare
native input in a block pressed to choose (§7) — is `@shared/ui`'s `Checkbox` or `RadioGroup` with `box="native"`, which draws this
box (by default the parts draw pulse's own). Its label is body ink — a consent
statement too, which reads more easily than the secondary ink did — at
`text-ui-sm`, or `text-ui-base` where the row is a form's own line (the
starter list, the gift list's visibility and "Let guests give money"),
8px from the box, at prose leading, the box on its first line whatever the
label's length (`@shared/ui`'s one rule, `wiki/shared/component-library.md`
§Choice controls). Radios sit 16px apart in a row, so each reads with
its own word, and 8px apart in a column (the owner's choice). A line under a
box that says what ticking does is the box's `description`, inside the label
in the secondary ink; a line about the box that holds a link — the notice an
attestation asks the organiser to pass on — is its `note`, outside the label,
indented to the label's words, and it describes the box. A radio group is
named by the label over it (`aria-labelledby`) or by `aria-label`.
`tests/styles/checkboxes.browser.test.tsx` holds the unchecked look, the
checked box's `appearance: auto`, the same size both ways and a tick that
moves nothing, in light and dark, and that the part draws exactly what the
rule draws on a bare input, and its label, description and note at 4.5:1 on
the page and a card; `tests/styles/checkbox-accent.test.ts` reads every
native box in `src/` and fails on an `accent-*` class, and every part in the
four cire apps and fails on one without `box="native"`.

`soft-shapes.browser.test.tsx` renders the RSVP page, the budget, the registry,
the co-host form, the vendor directory and the seating chart in Chromium at 390
and 1280px, and measures the computed shapes: the search box, and on a phone the
sort select, 28px with round ends; the directory's three filters and the
seating chart's Event select 28px pills, with Clear filters, Print and Download
seating CSV 28px; every filter 28px again under a font with a 2em line, so no
filter's height comes from the platform's font;
the reply editor's status select 34px, and it and the textarea at 14px and
short of a pill; the editor, nested in the list's frame, at 6px; "Save reply" a
pill; the budget's total, add form, money cell, payment fields and price per
head, the registry's add form, inline editor and shop link, and the co-host
handle 34px at 14px, short of a pill; and Add item, Add payment, the total's
Save and Cancel, Find pictures and Add host 34px.

**One pill language**, the owner's choice. Every pill in the two portals is
drawn from one set of looks, so a bar of strips, filters and actions reads as
one row:

- **Heights.** 28px for a bar's pills — a strip, a filter, `Button`'s `sm`
  (`--pill-sm-height`) and an icon button (`icon`), up to 40px in the page's own
  bars on a wide window (§5, The bars, a size up on a wide window); 34px beside a
  form field (`Button`'s `form`); 36px in the top bar, 40px from 155rem; 38px for
  a free-standing `md` action. A call site writes no height class on a `Button`,
  but an icon button in the view bar takes `size-(--strip-h)` to match its strip.
- **Ground.** Every pill but the filled `primary` sits on the glass track's
  ground, the surface at 30% (`--pill-ground`): `cta`, `outline`, `quiet`,
  `bar`, `quietDanger`, `dashed`, `danger`, `choice`, `glass`, `FileInput`'s
  button and the account trigger. The guest site and the marketing site set no
  ground, so an invite's outlined pills stay clear.
- **One of several** is glass: a strip's choice, or `Button`'s `glass` for a
  loose pill (a scheme preset, the preview's Desktop and Phone, a crop's
  shape), its chosen word at medium weight and the rest at normal, as a
  strip's are. A swatch whose own fill is what is chosen — a section's tone, a
  registry picture — keeps `choice`'s gold edge and ring, which the glass
  would hide.
- **A bar's icon button** is `bar` at `icon`: a 28px circle, with the steps in
  §5, on the ground in a hairline. Under the pointer the ground lifts to the surface at 60% and
  the ink turns the body ink, with a gold edge; while what it opens is open it
  stands on the raised surface in the body ink and its hairline, whatever the
  pointer does (the owner's choice). It is an icon button that
  stands alone in a page's chrome — the reply key, the RSVP page's download on
  a phone, Add household on a narrow panel and the getting-started guide's
  Dismiss. A row's icon action, repeated once per
  row — a household's four actions and its "⋯" — is `quiet` at `icon`: the
  same circle, its hover a gold edge and readable gold, held while what it
  opens is open. `round` stays the guest sheet's × and the buttons that turn a vendor's
  photos. A dialog's or a drawer's
  own × — the module drawer's Close modules —
  stays `bare`: it belongs to the frame it closes, not to a bar of the page's pills, and a
  hairline circle in a panel's head would read as one more of its actions.
- **A page's download** is one button wherever it is drawn
  (`DownloadButton`, `src/components/CsvExportButton.tsx`): `outline` at
  `sm`, the 28px pill, led by the `download` glyph at 14px, stroke 1.75, and
  its words, "Download <what> CSV" — events, guests, RSVPs, gifts, seating,
  run sheet. The Answers page's is one "Download" that opens a menu
  (`AnswersDownloads`), each of its three files named in its row (the owner's
  choice); while one is on its way the button says "Exporting…".
  Every one is an owner's but the run sheet's, which everyone who can read the
  run sheet may take, holding what they see on it (the owner's choice).
  The owner chose the icon with its words for every download, and the guest
  list alone on the Households tab, the RSVP sheet being the RSVPs tab's
  (englishstreetventures/osn#2357: "Button should have both icon and
  'Download events CSV'"). It sits beside Back to events on the Events page's
  spreadsheet view, beside the intro on Households, beside Print on the seating chart and the run sheet, and on the
  registry above the gift log, under its totals. While the file is fetched its words read
  "Exporting <what>…" and it is `aria-disabled`, so a second press spends
  nothing from the reader's export limit and the focus a keyboard press left
  on it stays; a toast says how it went, where the seating chart says only a
  failure, in its own live region. On the seating chart one line in muted ink
  at the `sm` step sits 8px under the bar and describes the button: "The file
  includes meals and dietary needs." It ends under the button on a wide panel
  and starts under Print on a phone. Settings' per-module downloads
  (`LockedExport`) and the import panel's template and round-trip downloads
  keep their own look (§The whole wedding as one download).
  Two places are the builder's choice, which the owner has not ruled on
  (englishstreetventures/osn#2357). On RSVPs it ends the view bar's first
  row, after the event strip, which scrolls when the row runs short: the
  second row, beside the search box, the reply filter and the key, has no
  room for its words at 1280px with the sidebar open. On a phone it ends the
  search row as the bar's icon button, its words hidden text, its name and
  its tooltip, as the reply key beside it is drawn: that row has about 358px
  for the search box, the sort select, the key and the download.
- **A copy action** leads its words with lucide's `copy` glyph at 14px,
  stroke 1.75, 8px before them, in the words' own ink — the shape every
  product's copy action draws (`@shared/ui`'s `CopyGlyph` outside the
  portal, `wiki/shared/component-library.md` §`CopyGlyph`). The invite
  builder's "Copy message" / "Copy template" is `quiet` at `sm`, the 28px
  pill, led by it (`invite/InviteMessageCopy.tsx`), as a download leads with
  its own. Alone in a household bar's icon button, the glyph is 16px, as
  every row icon action's is. A menu row that copies leads the same way, the
  glyph and its words in one `span` (§7, Households).
- **A block pressed to choose** — the code-style and re-mint radio cards
  (14px), a design or an envelope card (16px, both `invite/picker-card.ts`) — is marked as `choice` marks an answer, at
  its own corner: a `--gold-mark` edge and a 2px ring at 60%, no wash; under the
  pointer an unchosen one goes halfway (`src/lib/chosen-block.ts`). A
  code-style card is a whole `<label>`, so it goes halfway anywhere over it, and
  so does a plan card in setup, whose label covers it (§7, The plan cards).
  A month's tile in setup takes `--gold-ink` for both, since it lies on the
  light of its month and not on the page (§7, The month).
  A design or an envelope card holds its radio beside padding and, on a
  design, a "Preview live" link, none of which chooses: it goes halfway only
  while the pointer is on a radio a press would choose, never on a locked one
  (§7, Card: a hover promises a click). A row — the module rail, a menu —
  keeps its 10% gold wash.
- **A secondary action** is `outline`: the top bar's Preview invite and the
  builder's Preview, the same job, and Security's "Manage on musubi". `cta`
  is the guest site's call to action, not a portal's.
- **The top bar's ⌘K** is a 36px `bar` pill — the pill ground and hairline
  at rest, the bar's lift under the pointer — with a 16px magnifier and the
  shortcut, 12px in from each end; on a narrow bar the magnifier alone in a
  36px circle, so it reads as the search it opens, between the Preview pill
  and the account circle.
- **The empty slot** in the wedding list is `dashed` drawn as a tile: the
  14px field corner, in the grid's next cell at a wedding tile's size (every
  row the tallest tile's height), a plus over "Plan another wedding" in the
  secondary ink, readable gold with the edge under the pointer.

`@cire/ui`'s `tests/portal-pills.browser.test.tsx` measures each with the
portals' tokens and without them.

**Depth.** `--inner-lip` is a single inner highlight along the top edge of a
raised surface. It is the one trick that makes a flat card read as a lit object
rather than a rectangle. `--elev-1` and `--elev-2` are the two drop shadows.
`--elev-2` is what floats over the page, and it carries the inner lip with its
shadow (`var(--inner-lip), 0 12px 32px -8px …`), so **every floating panel is
one depth**: the raised surface, lit by the lip, on the floating shadow, at the
10px corner (the owner's choice). That is every
popover the portal draws itself (all `@shared/ui`'s `Popover`, on UI SDK: the
module card, the reply key's panel, the date and colour pickers, the droplet
popover, the notes field's `@` list, the guest editor's cut-short event name and an RSVP's dietary
picker), every portal menu (the shared menu's accent
look reads `--elev-2`), the co-host suggestion list and a row lifted by a
drag;
the command palette takes the same raised surface and depth at its 16px modal
corner. `Modal` and the phone's module menu, `@shared/ui`'s `Dialog` as a
bottom sheet, are the exceptions: each casts the shared contract shadow
(`--ui-elev-2`), which cire does not map, on `--surface` (§5, The bar at the
foot, on a phone). A tooltip — `ActionTip`'s panel and the rail's tips — keeps
`shadow-md`, the shadow `@shared/ui`'s `Tooltip` paints, so a tooltip here
matches the shared one beside it. A pill stays flat but for the glass's own
lift. Nothing else writes Tailwind's other shadow steps.

Behind a `Modal` the page sits under the contract's scrim, `--ui-scrim`, which
each cire stylesheet's contract block maps to the deep ground at 72%,
`color-mix(in srgb, var(--ui-ground-deep) 72%, transparent)`: a black veil
would read as a hole in the light theme and vanish in the dark one. Unmapped,
the contract paints black at 50%. `tests/styles/modal-scrim.browser.test.tsx`
holds it in both themes, and `cire/vendor`'s `tests/styles/tokens.node.test.ts`
holds the four stylesheets to the one line.

**Motion.** Four durations and four easings, and **no animation library in
this package by design**.

```css
--dur-fast: calc(120ms * var(--motion-scale)); /* a hover, a press */
--dur-base: calc(200ms * var(--motion-scale)); /* a panel's height, a pill slide */
--dur-slow: calc(
  320ms * var(--motion-scale)
); /* a sheet, a modal, a disclosure opening, a strip's glass */
--dur-count: calc(455ms * var(--motion-scale)); /* a count changing in place */
--ease-out: cubic-bezier(0.23, 1, 0.32, 1); /* something arriving */
--ease-in-out: cubic-bezier(0.65, 0, 0.35, 1); /* something moving between two places */
--ease-spring: linear(0, 0.055, …, 1.083, …, 1); /* something landing with a little give */
--ease-glide: linear(0, 0.053, …, 1.028, …, 1); /* a strip's glass, travelling with barely any */
--default-transition-timing-function: var(--ease-out); /* a transition that names no easing */
```

`--ease-out` is the strong ease-out the motion skills name (`emil-design-eng`,
`animate`), the owner's choice of 2026-11-11 for all four cire apps, and
cire's one curve for something arriving: "consolidate to one arriving
curve … Use our default curve not tailwind's" (the owner, 2026-11-11). Each
cire stylesheet's `@theme` sets Tailwind's `--default-transition-timing-function`
to it, so a transition that names no easing runs cire's curve, never
Tailwind's `cubic-bezier(0.4, 0, 0.2, 1)`: a bare `transition-colors` or
`transition-ui-colors`, and the `@shared/ui` parts cire renders that write
one — `Checkbox`'s and `RadioGroupItem`'s drawn box, `Switch`'s track and
thumb, `Meter`'s fill. Tailwind's `ease-out` class reads it, and so does every
shared part that reads `var(--ease-out, var(--ui-ease-out))`: the fields, the
native checkbox and radio classes, the accent `DropdownMenu`'s pop and its
rows, `SegmentedTabs`.

The shared overlays arrive on it too. Each cire stylesheet's contract mapping
sets `--ui-ease-out: var(--ease-out)` (the owner's choice of 2026-11-12, once
the contract gave exits a token of their own, englishstreetventures/osn#2228),
so `Modal`'s rise and every entry run by `@shared/design-tokens`' `animate-in`
— `Tooltip` and `Popover` opening, the default `DropdownMenu`'s pop — follow
cire's curve rather than the contract's `cubic-bezier(0.22, 1, 0.36, 1)`.
`cire/vendor`'s `tests/styles/tokens.node.test.ts` fails if one app drops the
mapping or maps an exit; `tests/styles/overlay-curves.browser.test.tsx` reads a
`Popover`'s and a `Modal`'s curves back as they run. `@shared/toast` alone
arrives on CSS's own `ease-out`, a keyword in its own stylesheet.

Exits keep their own curves. `Popover`'s exit, like every `animate-out`, runs
the contract's `--ui-ease-exit`, `cubic-bezier(0.22, 1, 0.36, 1)`, which no
cire stylesheet maps; `Modal`'s and the toast's run `ease-in`, the phone's
module menu's, a shared `Dialog` sheet, `--ui-ease-sheet`, and the droplet's
`--ease-out`. A `Switch`'s
thumb and a `Meter`'s fill move between two places, which would take
`--ease-in-out`, but they name no easing, so they run `--ease-out`; naming one
is a change to `@shared/ui`.

`--ease-spring` is a damped spring (damping ratio 0.62) sampled into `linear()`:
it overshoots by 8% at about 40% of the run and settles. The browser floor
(Chrome 111, Safari 16.4) has no `linear()`, and an easing it cannot parse voids
the whole `animation` declaration, so `@theme` declares a one-overshoot
`cubic-bezier` and an unlayered `@supports` block swaps the spring in. It is for
small things arriving — a tick, a send button — never for a sheet, a page or
a panel, which should not bounce: a task's time popover grew on it until
the owner found the overshoot jittery (the droplet, below).

`--ease-glide` is the same spring damped harder (ratio 0.75, the same natural
frequency per run): it goes 3% past at about half the run and settles, against
`--ease-spring`'s 8%. Its `@theme` fallback is `cubic-bezier(0.36, 1.3, 0.3, 1)`,
3% past, swapped out by the same `@supports` block. It moves one thing: the
glass of a segmented strip (§7, `SegmentedTabs`), whose place glides on it while
its width and height ease out, all on `--dur-slow` — 320ms on touch, 200ms at a
desk. The move is the owner's choice from a rendered comparison (#2164): the
house spring grew the glass past its own tab and threw it 8% past a far one,
and a host taps these strips many times a session, so the move is a little
slower than a pill slide, to be felt, and lands without a bounce. The glide is
a token of its own rather than a firmer `--ease-spring`, so the
thread's send button keeps the house spring. A second tap
mid-move starts from where the glass is on screen, never from where it was
going; a CSS transition carries the place over but not the speed, so the glass
starts the new move at the curve's own pace. `@cire/ui`'s
`tests/lib/sliding-pill.browser.test.tsx` samples it frame by frame.

**A count changing in place** — the rail's counts — takes transitions.dev's
"number subtle change", the owner's standing choice for an effect that list
names (`design-system` §3): only the characters that changed cross-fade, the
new one rising 0.14em into place with a 0.042em blur and the old one leaving
the other way, falling instead when the number fell, on `--dur-count` (455ms
on touch, 340ms at a desk) and `--ease-out` (`rail-count-in`, `rail-count-out`
in `global.css`). A count that arrives once the rail is drawn fades in the same
way; one already there when the rail first draws does not move, and a count
that returns with an expanding rail fades with its label (`rail-label`).
Under reduced motion the base layer's switch cuts both to 0.01ms and the old
character is never drawn. `--dur-count` sits in all four cire stylesheets beside the
ladder, as every cire duration does.

**The ladder follows the input, not the screen.** With a fine pointer — a mouse
or a trackpad, at a desk — an organiser waits on every popover and panel before
the next click, so `@media (pointer: fine)` shortens the ladder to 90 / 150 /
200ms, and `--dur-count` to 340ms. On touch the ladder above stays: a phone is held, not worked at. The
query reads the _primary_ pointer, so a touch laptop driven by its trackpad
gets the desk pace. `Modal` (`@shared/ui`) takes its two durations from the same
ladder through `--ui-modal-enter` and `--ui-modal-exit`, set under the same
query. On touch it runs its own fallbacks: a 350ms rise, and a 150ms exit
that matches the desk rather than a touch `--dur-*` rung. A new motion
reaches for a `--dur-*` token, never a literal or Tailwind's bare 150ms
`transition`, so it follows the input with everything else. The one kind
written as its own duration is a pulse far longer than `--dur-slow`, and
there are two: the attention glow,
`calc(2.6s * var(--motion-scale))`, and the loaders' pulse, which `Loading`
and `Skeleton` share (`@cire/ui`'s `lib/pulse.ts`), and `SkeletonOutline`'s
bars, blocks and glyphs run on the same values: Tailwind's `pulse`
keyframes over `calc(2s * var(--motion-scale))` on `--ease-in-out`. `late-in`'s
300ms are a wait before a skeleton appears, not motion, so no token sets
them.

**One motion rule: choosing on base, hovering on fast** (the owner's
choice). A choice being made — a strip's choice, a reply
filter's — moves its colours on `--dur-base` with `--ease-in-out`; a hover
comes and goes on `--dur-fast` with `--ease-out`, halfway hovers included. A
browser takes a transition from the state an element moves to, so the choice
giving the mark up runs on the rest state's clock, the fast one: no marker is kept on the old choice for it. So the owner's "a chosen or
unchosen change runs on base" holds only for the choice arriving; whether the
one leaving should hold the base clock too is the owner's call (#1959). The
glass under a strip's choice moves on its own, slower clock (`--dur-slow` with
`--ease-glide`, above), so the chosen word's colour lands first: at 200ms on
touch against the glass's 320ms, at 150ms at a desk against its 200ms.

**A press: 0.97 while held, on fast** (the owner's choice, 2026-12-02, from
three looks rendered in the component lab, englishstreetventures/osn#2178:
"candidate A, scale only. The button scales to 0.97 while held, on every
variant, on `--dur-fast` and `--ease-out`"). Every `@cire/ui` `Button`, in all
four cire apps, scales to 0.97 while a pointer, a held Space or a held Enter
presses it, and eases back the same way when let go: `--dur-fast` with
`--ease-out` both ways, 90ms at a desk and 120ms on touch. Whether a tap on
iOS Safari shows it is unverified: iOS sets `:active` on a tap only when a
touch listener sits on the element or an ancestor, and no cire app adds one.
It is the look `@shared/ui`'s `Button` takes. A chosen `choice` or `glass`
keeps its colours on the choosing clock above and presses on the fast one.
Nothing presses while `disabled`, `aria-disabled` or `aria-busy`, and nothing
presses under `prefers-reduced-motion: reduce`, with no tone or other
stand-in: the kill switch below zeroes durations only and would let the scale
land at once, so the rule sits behind `motion-safe:`. It writes `scale`, never
`transform`, so a transform a call site sets composes with it. Chromium sets
no `:active` for Enter (Firefox and WebKit are unchecked), so the button marks
itself (`data-enter-press`) while Enter is held and lets go on Enter's keyup,
its own blur, the window's or its leaving the page
(`wiki/shared/component-library.md` §cire's `Button`, The press). A wide
`tile` comes in by 1.5% a side, about 6px on a 384px block.

**One ladder in all four cire apps.** The vendor portal, the guest site and the
marketing site carry this ladder, its `pointer: fine` block, the two easings
`--ease-out` and `--ease-in-out`, and the default curve set to `--ease-out`;
`cire/vendor`'s `tests/styles/tokens.node.test.ts` fails if any copy differs or
drops the default curve. The same test holds the two copies outside the apps
to this file: `@cire/ui`'s test stylesheet (`tests/test-support/tailwind.css`,
the desk ladder, both easings, the default curve and the springs' `@theme`
fallbacks) and every
`--dur-*` or `--ease-*` a cire story in the component lab sets inline. The two
springs are the two portals' alone, because only their animations read them —
the glass strips glide on `--ease-glide` in both, the thread's send button
grows on `--ease-spring` in both: the guest site and the
marketing site declare neither token nor the `@supports` block, and the test
fails if one gains a copy. The vendor portal
renders no `Modal`, so it alone
sets no `--ui-modal-*` timing. The guest site and the marketing site keep their
own timing only for choreography longer than `--dur-slow`: an unlock reveal, a
scroll reveal, a hero fade.

**The invite builder's preview waves: the named exceptions** (the owner's
choice, 2026-11-18, englishstreetventures/osn#2415). Below the composed pane's
width the builder's Preview button opens the preview with a wave from
`@cire/waves`: Gilded by default, Distortion by the page's `?preview-wave=`
(§7 The invite builder's two tiers; the owner keeps both, 2026-11-18). Both break four rules
above, by name: they come from an animation package (one of them vendored,
Distortion Waves); they run far longer than `--dur-slow`; they take their
timing from the wave, not from a `--dur-*` rung; and `--motion-scale` does not
slow them.

|                                             | Gilded (default)                                                                                                                                                                                                                                                                                                                                                      | Distortion                                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Run                                         | 2.47 s, the front's ease `cubic-bezier(0.22, 1, 0.36, 1)`                                                                                                                                                                                                                                                                                                             | upstream's: about 4.2 s forward and 2.9 s back for its `center` type |
| The page while it runs                      | a View Transition holds the frame's picture until its mask has uncovered the whole frame — about 0.85 s of the run on a 390×844 phone — and in that time the page takes no input and the frame and its canvas paint above top-layer toasts and dialogs; the gold then fades on the live page                                                                          | live throughout; the canvas takes no clicks                          |
| Reduced motion, or what it needs is missing | an opacity fade on `--dur-slow` and `--ease-out`                                                                                                                                                                                                                                                                                                                      | upstream's 300 ms crossfade                                          |
| Colour                                      | its own band, the same in both themes, since it is light laid over either ground: gold `#EDC26B`, champagne `#FAE6B2`, antique gold `#9E7033`, blush `#EBA894` and ivory `#FFF2D6`, mixed in OKLab; the light on the band `#FFF5D6`; the rim left on the edges turns to antique gold `#805C26` on a light ground. The dust takes the theme's `--gold` and `--gold-hi` | upstream's palette for its `center` type                             |

_Measured 2026-11-18 — `handoverAt` (`cire/waves/src/gilded/wave.ts`) for the
builder's frame at 390×844, source at the Preview button; `duration(defaultStyle("center"))`
and its `returnSpeed` in `cire/waves/vendor/model.ts`_

Gilded's colours are the owner-approved prototype's, held as sRGB in
`cire/waves/src/gilded/colours.ts` (`BAND`) and `overlay.ts` (`SHINE`, `DEEP`)
and written above in hex: they are pinned on purpose, so a change to the
theme's golds moves the dust and not the band. A key press runs the same wave
as a pointer — Enter or Space on Preview, Escape in the preview or on "Back to
editing" — with no shorter path for the keyboard: the exception covers the
motion, whatever starts it, and reduced motion is the way to the fade.

The View Transition rules are scoped to `:root.cire-gilded`, which the wave sets
only while its own transition runs, so the theme cross-fade below never meets
them. A wave that has changed the frame and shows no frame of its own half a
second later (`STALL_MS` in `cire/waves/src/gilded/gilded.ts`) ends on the frame
asked for, for the reason the theme fade does below; `cire/waves`'
`tests/gilded-stall.browser.test.ts` stops one and reads its end.

**Setup's motion: named exceptions, in setup alone.** Making the invitation is
played once for each wedding, so setup (§7, Setup) takes its time where the rest
of the portal does not. Everything here is scoped to `[data-setup]`, lives in
`src/components/setup/`, and goes on no other screen. A control in setup still
runs on the ladder: its hovers on `--dur-fast`, the choice of a plan or a month on
`--dur-base`.

| What moves                                                                                                          | Time                                                                                                                                                                                             | Curve                                                                                  |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| The card, the envelope, the seal, the stamp and the desk, from one page's place to the next (`--sc-move`)           | 620ms                                                                                                                                                                                            | `--ease-glide`                                                                         |
| The page's ground, as a month changes its light (`--sc-light`)                                                      | 900ms                                                                                                                                                                                            | `--ease-out`                                                                           |
| The dye on the cloth, one laid over the last                                                                        | 760ms                                                                                                                                                                                            | `--ease-out`                                                                           |
| The shade of the leaves: one tree into another, and the sun's place                                                 | 900ms, 1.1s                                                                                                                                                                                      | `cubic-bezier(0.42, 0, 0.58, 1)`, so two pictures always add up to one; `--ease-glide` |
| What falls on the cloth, 140ms after the choice comes to rest: a petal drifts down, a sprig is laid                 | 1.05s each, 55ms apart; 760ms each, 120ms apart                                                                                                                                                  | `cubic-bezier(0.22, 0.8, 0.3, 1)`                                                      |
| A letter of the names: the ink darkens, and its wet edge dries                                                      | 320ms, 760ms                                                                                                                                                                                     | `--ease-out`                                                                           |
| The month set on the card                                                                                           | 500ms                                                                                                                                                                                            | `--ease-out`                                                                           |
| The stamp coming down, 260ms late when its page has just opened, and the old one leaving                            | 460ms, 260ms                                                                                                                                                                                     | `--ease-spring`, `--ease-out`                                                          |
| An envelope landing on its pile, 9ms after the one before it, each pile 24ms after the last, and 260ms late at most | 380ms                                                                                                                                                                                            | `--ease-out`                                                                           |
| One question giving way to the next                                                                                 | a copy of the old one fades off in 170ms; the new one's heading, fields and foot fade in on `--dur-slow` and rise 6px in 1.2 times that, 20ms, 70ms and 120ms late                               | `cubic-bezier(0.42, 0, 0.58, 1)`, `--ease-out`                                         |
| The dark opening, on the names page of a wedding not made yet and nowhere else                                      | 1.5s: the dark lifts in 520ms, the light opens from the card, and the names are inked from 860ms. It waits for the fonts for half a second at most, and any key, press or typing ends it at once | `--ease-out`                                                                           |

**The last press.** The button that finishes setup shuts the envelope while the
save is out, seals it, and leaves the dashboard by a wave.

1. The card goes in, in 380ms on `--ease-in-out`, and the stamp crosses to the
   envelope. The flap folds over from 190ms to 530ms, with the seal held above it.
   The whole takes 540ms.
2. The seal falls in 105ms and has settled by 300ms; the desk gives under it. A
   phone's `commit` tick comes at 105ms. There is no sound.
3. The wave leaves from behind the button. With a quick save that is about 850ms
   after the press; it waits up to 1.5s for its code and for the Overview to be
   drawn beneath. The dashboard takes the page over 1.67s later.

A refused save opens the envelope again: the flap is up before the card rises
(`data-reopened`, 1.2s), and the page says what was wrong. A save with no answer
after 15s counts as refused. A refusal on the plan page stays until the next
press, even when the page has changed under it.

From the press until the save is refused or setup has gone, nothing else is
taken. "Back" and "Finish later" are `aria-disabled` at 40% and keep their focus,
no field changes by typing, pasting, arrow keys or a list, and the plan page does
not change; Tab still moves the focus. "Finish later" goes to the dashboard at
once, with no wave.

**Setup's wave and the preview's.** Both are Gilded, in the same colours, and
break the same four rules. Setup's leaves from behind its button (`fromBehind`),
as one slow fold of cloth running out over a bed: the owner's choice, 2026-12-24
("it should feel like when you dust your blanket … and it ripples across", "the
one main ripple is enough", "it can be slower as well to emphasise the reveal",
englishstreetventures/osn#1306). Setup does not ask for Distortion.

|                                  | The invite preview's                                   | Setup's                                                                                                                                                                                                                          |
| -------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whole run                        | 2.47s                                                  | 2.92s                                                                                                                                                                                                                            |
| Before it leaves, 0.42s          | the gold gathers in a circle round the source, over it | the gold gathers round the button's outline, the same all the way round, drawing in from 8.4px, as strong and reaching 30% as far. The button stays whole above it. Near an edge of the window it fades, so that no edge cuts it |
| The front                        | a bright band with a rim and a hairline                | a soft gradient with no rim and no hairline: lit from the upper left on one flank, shaded on the other, 4.9% of the way to the farthest corner broad as it leaves and 13% later                                                  |
| Its pace                         | `cubic-bezier(0.22, 1, 0.36, 1)` over 1.9s             | `cubic-bezier(0.12, 0.42, 0.52, 1)` over 2.9s                                                                                                                                                                                    |
| The page beneath is all in sight | 0.43s after the front leaves                           | 1.25s after the front leaves                                                                                                                                                                                                     |
| Dust                             | 64 points, 1.9s                                        | 104 points, 2.5s                                                                                                                                                                                                                 |
| The button                       | under the gold                                         | above it, and gone 0.11s after the front leaves                                                                                                                                                                                  |

_Measured 2026-12-24 — `durationOf` and `handoverAt` in
`cire/waves/src/gilded/wave.ts`, for a 1280×800, a 1440×900 and a 390×844 frame
with the source near the foot_

One fold only, with none following it: the light on any place rises and falls
once. The pace is `CLOTH` in `cire/waves/src/gilded/behind.ts`, and the cloth is an
entry of its own, `@cire/waves/cloth`, which setup alone loads. Setup makes the wave's canvas and shader
ready on its last page, while the page is idle; each kind of wave compiles only
its own. Where the shader fails, the wave runs without gold.

**Less motion in setup.** Under `prefers-reduced-motion: reduce` nothing travels.
The scene as it was fades off the scene as it is in 240ms, the cloth and the
leaves cross in 260ms, the dark lifts in 320ms, the envelope is shut with no wait
for it, and the wave is its own fade on `--dur-slow`. These fades run from script,
so each asks `matchMedia` itself.

`Setup.scene.browser.test.tsx` and `Setup.finish.browser.test.tsx` hold the order,
the refusals and the reduced-motion forms; `cire/waves`' `wave.test.ts` and
`gilded.browser.test.ts` hold the waves.

Every duration is scaled by `--motion-scale`, so a reference behaviour can be
slowed to 0.1× and judged frame by frame, but for the waves' and the beats of
setup's scene that are timed to one press, one letter or the opening. Nothing in the app itself writes it.

`prefers-reduced-motion: reduce` is a global kill switch in `@layer base`, not a
per-component branch. It sets `transition-duration` and `animation-duration` with
`!important`, which beats an inline style — so a hook that writes a duration
inline still stops, and no hook needs a `matchMedia` check of its own. A `Modal`
panel is left out (`*:not(.ui-modal)`): under reduced motion `Modal` keeps its
own fade, on its usual times, with no rise or sink, the owner's choice on #2804
(2026-12-15). A view
transition is the exception: the switch reaches none of its pseudo-elements, so
the script that starts one checks `matchMedia` itself (the theme cross-fade and
the seating switch, below, and the Gilded wave above). So does a script that
fades by `Element.animate`, as setup's scene does.

Two hooks carry the design law of §1, both from `@cire/ui` and shared with the
vendor portal:

- **`createAutoSize`** (`@cire/ui/lib/auto-size`) — animates a frame between its own heights, then hands the
  height back to the content. It holds **nothing at rest**: no pixel height
  survives the transition, so a resized window, a changed font size or a late
  image never fights a stale number. The measured wrapper is a `flow-root`, so a
  child's top margin cannot escape it and change the answer depending on whether
  the frame was clipped at the time. It reads the size the content is laid out
  at, not the painted one, so a frame inside a dialog that scales as it opens
  still knows its height. While a disclosure inside it grows open,
  the frame follows the content with no transition of its own, and so for the
  growth's last step: one growth has one clock, and a frame animating each
  frame of it would trail the growth and cut the panel's foot.
- **`createSlidingPill`** (`@cire/ui/sliding-pill`, shared with the vendor
  portal) — moves one highlight between tabs instead of cross-fading one
  highlight per tab. That is what makes a strip read as a single control rather
  than a row of them. `SegmentedTabs` (§7) moves its glass with it, the place
  on `--ease-glide` and the size on `--ease-out`, on `--dur-slow`; the module
  rail's marker keeps `--ease-out` on `--dur-base` for both. The pill's row
  must be `relative`: an absolutely positioned element paints above
  non-positioned siblings in the same stacking context, and without it the
  underlay covers its own labels.

The phone's module menu deliberately gets no pill. A pill measures a strip the
eye can see all of at once, and the menu is a grid; its open tile is washed
instead. The bottom bar gets none either: its open tab's icon sits on a fixed
gold wash, which comes and goes in place rather than travelling.

**A view arrives by fading in** (the owner's choice, 2026-11-10, from a
rendered comparison, englishstreetventures/osn#2164: "the arriving view fades in
(opacity, `--dur-base`, `--ease-out`, never on first paint)", and "several of
these should run a little slower than the compare page's defaults so people can
feel them. Choose the rung per child, by eye"). `ModuleShell`'s measured box
carries `view-arrive`, and the first change of module or sub-tab sets
`data-swapped` on it. From then on each child the box gains fades from opacity 0
to 1 on `--dur-base` with `--ease-out`: a view a change mounts, and a view
taking over from its `Suspense` fallback. Each view is one element in the box,
so the states a view swaps inside itself — its own loading row giving way to
its rows — arrive at once; the shell holds the run sheet, whose root is a
`Switch`, in one plain element for this. The owner chose the rung on
2026-11-11: `--dur-base` (150ms at a desk, 200ms on touch), one rung below
`--dur-slow`. Opacity only, so nothing fights the
height; the view it replaces goes at once, because a fading view keeps its
controls focusable in a box that is going away. The panel the page opens on
never fades, because `data-swapped` is not set until the first change. The fade
is a transition from `@starting-style`, not keyframes: a starting style applies
only to an element's first style, so a child that stays mounted across a change
— the invite builder across its four views — is never re-faded. None of these
is a new child of the box, so each arrives at once: the builder's own steps and
Content's sections, which show their cards by `hidden`; the re-mint panel the
owner sees on Codes, which mounts inside the builder's column; a `Suspense`
nested inside a view (the guests editor in `EditWorkspace`, the builder in its
column); and the controls a view lends the view bar. Seating's List and Floor
are one view that stays mounted, so the fade never runs between them; they
swap through the view transition below (§4, Two views of one module). Under
`prefers-reduced-motion: reduce` the view arrives at once: the transition is
declared only under `no-preference`, because the kill switch's
0.01ms still paints a starting style's opacity 0 for a frame or more. An engine
without `@starting-style` (before Chrome 117, Safari 17.5, Firefox 129) swaps
at once. A fading view is a stacking context, and the z-20 view bar stays
painted over it; the guests editor's save bar portals to `<body>` and never fades
with it. `tests/components/ModuleShell.view-arrive.browser.test.tsx` checks the
first paint, a sub-tab press under the stuck bar, a module change to a view with
no `Suspense`, the `Suspense` hand-off, the run sheet's day arriving at once,
reduced motion, the builder not re-faded, and the guests editor's save bar. The
builder's hidden cards, the re-mint panel, a nested `Suspense`, the view bar's
controls and an engine without `@starting-style` are read from the code, not
tested.

**The droplet.** A task's time popover grows out of the button that opened it
(`droplet-popover`, `droplet-popover-body`): from 40% of the panel's size, with corners at `50%`
so it starts round, the panel grows to full size while its corners square to
the popover's 10px, both on `--ease-out` over `--dur-slow` (200ms at a desk,
320ms on touch), with no overshoot. It is opaque by 30% of the run, and the
contents fade in from 20% of it, while the panel is still growing, so the
growth, the corners and the contents arrive as one movement.
`transform-origin` is the panel's corner at the trigger whichever side it
opened on, from the `data-side` and `data-align` UI SDK sets as it places the
panel. It hangs from the trigger's end, or from its start where the end would
push it past the window's start edge further than the start would push it past
the other, and grows from that
corner (`@shared/ui`'s `Popover` flips it). The exit shrinks
to 60% and fades, its corners going on to 10px, on `--dur-fast` and
`--ease-out`. Opened from the keyboard (Enter or Space on the trigger, which
sets `data-instant`), the popover neither grows nor fades: it is there at
once and goes at once, as a tooltip the keyboard opens is.

The owner's choice, 2026-11-17, on #2373. From a pressable prototype: "The
animation is a little jittery, not so smooth. It jumps from scaling up to fully
grown. Don't like that. I do like the no bounce better in those options but
yeah could be better I think." Measured frame by frame at a desk, a drop from
12% on `--ease-spring` grows about 90px a frame for three frames, overshoots by
7%, and squares its corners only once it is full size, from a pill's 999px that
changes nothing visible until the last eighth of the run, with its contents
fading in after that: three movements in a fifth of a second. The owner then
picked "Bigger drop" from a second prototype (2026-11-17, on #2373), over a
start at 60% ("Smooth") and one at 85% ("Fuller"): from 40% on `--ease-out`
the panel grows about 58px in its first frame at a desk and less each frame
after, so more of its growth out of the trigger shows, and corners at `50%`
change visibly on every frame.

The panel moves on transitions, never keyframes, so it can be caught: closed
while it is still growing it goes on from the size it reached, and opened again
while it is closing it grows from there, where keyframes would jump to their
own first frame. It starts from `[data-starting-style]`, which UI SDK holds on
the panel for its first frame: UI SDK finishes at once any transition a panel
starts as it mounts, so a growth from `@starting-style` would never show. UI
SDK sets that attribute again when the popover opens while it is still closing,
so a panel caught that way carries `data-caught` and takes no starting style.
The exit runs on `[data-ending-style]`, and UI SDK keeps a closing popover
drawn while those transitions run, so opened from the keyboard or under reduced
motion, with no transition, it goes in the frame it closes. The transitions are
declared only under `prefers-reduced-motion: no-preference`: the global switch
shortens a transition rather than removing it, and a starting style would still
paint the drop for a frame. The starting style's selector outranks the
panel's `rounded-ui-md`, so its round corners show. The contents' fade is timed
by keyframe percentage, never by `animation-delay`: the switch zeroes durations
and leaves delays alone, so a delay would hold the list back from a reader who
asked for no motion. A true "goo" — an SVG filter melting the panel out of the
trigger — is not done: the panel draws in the top layer, apart from the
trigger, and the filter would blur its border and shadow.
`tests/components/ChecklistView.popovers.browser.test.tsx` catches the panel
mid-growth and mid-close at a twentieth of the speed, reads the growth at full
speed frame by frame (larger every frame, never past full size, at most 62/288
of its width a frame, the corners as far along as the growth), follows a close from full size
down towards 60% while the panel is still drawn, checks the hang from the
trigger's start and its corner, and checks a keyboard opening is whole on its
first frame.

**A task's time popover opens with the focus on its panel.** The `role="dialog"`
element takes the focus (UI SDK's `initialFocus="content"`), with no ring of
its own, so no field wears the focus ring until a key moves there. In a contrast theme
(`forced-colors`), where its border no longer stands out, a panel the
keyboard opened draws a 2px outline, as the colour picker's trigger does. Left to its default, UI SDK would
focus the first field or the list, and Chromium draws the ring on that even
after a mouse click. A screen reader hears the popover's name;
Tab moves into the form. The RSVP table's reply key opens its
panel the same way, contrast-theme outline included.

**Every other menu and picker pops.** Every portal menu — the account menu,
the wedding switcher, the seat menu, the household menu, the invite builder's
phone menu, an enquiry message's info — is the shared `DropdownMenu` on its
accent look, whose panel pops at this file's `--dur-fast` and `--ease-out`;
the date and colour pickers, the module card and the reply key's panel carry
`menu-pop`. Both are the same short scale-and-fade from the corner at the
trigger they opened on, with no overshoot: the panel's edge that faces the
trigger, at the end it lines up with, or that edge's middle when it is
centred (from the `data-side` and `data-align` UI SDK sets as it places the
panel; its own `--transform-origin` is a point on the trigger, the gap away).
Neither has an exit: both close at once. UI SDK keeps a closing panel mounted
while any animation inside it runs, so both pops run on `[data-open]`, which
closing removes, and stop every transition inside the panel on
`[data-ending-style]`. A new menu is the shared `DropdownMenu` on its accent
look; a new popover is `@shared/ui`'s `Popover` on its accent look,
`variant="accent"`, with `motion="menu-pop"`, or `motion="droplet-popover"` for
a task's time.

**An icon's tooltip scales in after its wait, and only then.** When a mouse
has rested on a control for the 300ms delay, `ActionTip`'s panel fades in and
scales up from 0.96 (`tip-pop`, on the menus' `menu-pop-in` keyframes) from the
middle of its edge nearest the control it opened on (from the `data-side` UI
SDK sets as it places the panel), as `@shared/ui`'s `Tooltip` beside it does
from its badge. Keyboard focus, and the next tip in a
run (one already showing, or one closed less than 300ms before), show the panel
at once: a tooltip the keyboard opens is never animated, and icons read one
after another show each name in place. No exit: the panel leaves as it closes.
UI SDK keeps a closing panel mounted while any animation inside it runs, so
`tip-pop` stops every transition inside on `[data-ending-style]`. It runs on `--dur-base` with `--ease-out`, 150ms at a desk; a touch
never opens one. That is one rung above the menus' `--dur-fast`. The owner
asked that "several of these should run a little slower than the compare
page's defaults so people can feel them" and that the rung be chosen "per
child, by eye" (2026-11-10, englishstreetventures/osn#2164); it was picked on
2026-11-11 from frames of both rungs: on `--dur-fast` the panel is 87% opaque
30ms in, so no fade is seen. So it arrives a little slower than the shared
`Tooltip` (120ms) and the collapsed rail's tooltip (`rail-tip`, `--dur-fast`).
Under reduced motion the global switch cuts it to nothing. `ActionTip.browser.test.tsx`
holds it: a delayed open runs `menu-pop-in` from the panel's bottom edge (its
top edge when it flips below the control), a keyboard open and the next tip in a run run nothing, under reduced motion
no frame is partway, and a panel closed with a transition running inside it
leaves in one frame.

**The command palette fades up.** ⌘K's centred dialog (UI SDK's `Dialog`) rises through the page:
from transparent, 10px below its place and at 98.5% of its size, scaled from
its own centre, while its scrim fades in (`palette-rise` and `palette-scrim` in
`global.css`). Both run on `--dur-base` with `--ease-out` — 150ms at a desk,
200ms on touch — one rung slower than a hover, so the arrival can be seen. The
owner asked for "a little slower than the compare page's fast rung"
(englishstreetventures/osn#2164, 2026-11-10), and chose `--dur-base` for the
entry (2026-11-11: "keep --dur-base for cmd palette entry"). It has no exit: a box
holding live controls closes at once, so the palette and its scrim leave in
one frame. Both run on `[data-open]`, which closing removes, and the panel
stops every transition inside it on `[data-ending-style]`, so UI SDK, which
holds a closing dialog while any animation inside it runs, has none to wait on. Under reduced motion the global switch zeroes both, and it appears
at once. `tests/components/CommandPalette.browser.test.tsx` holds the first
frame (below its place, no sideways offset, opacity under 1), the clock, the
one-frame exit at rest, mid-arrival and with a transition running inside it,
and the reduced-motion case.

**A disclosure grows open and closes at once.** As a `<details>` opens, its box
grows from the summary row to its full height while the body drops 4px and
fades in, all on `::details-content`; it closes instantly, because a fading
body leaves its controls focusable in a box that is going away. The growth, the
drop and the fade share `--dur-slow` and `--ease-out`, so on no frame is the box
full while the text is still faint, or the text full in a box still short. The
owner chose the slow step over the issue's `--dur-base` (2026-11-10: "just a
tad slower to allow people to feel the animation"), one step for all three so
the text does not finish before the box. A disclosure opening inside an open
one grows both boxes on the same frames, since the outer one's height is
`auto`.

The height moves from 0 to `auto` through `interpolate-size: allow-keywords`,
which only Chrome and Edge have (Safari and Firefox have none as of
2026-11-10). The height, the clip and `interpolate-size` sit inside
`@supports (interpolate-size: allow-keywords)`: elsewhere the box opens at once
and the body fades and drops in it on the same `--dur-slow`, and without the gate the transition's
`allow-discrete` would step the height to `auto` partway through. The body is
clipped only while it grows, so no line spills past the box: `overflow` steps
from `clip` to `visible` on a zero-length transition delayed by `--dur-slow`.
Open and at rest nothing is cut — a focus ring at the body's edge, a row lifted
by a drag in "Arrange tables" — the same rule as `createAutoSize`, which holds
nothing at rest. The module panel's `createAutoSize` frame stands aside while a
disclosure in it grows, so only the disclosure moves.
`tests/components/ModuleShell.disclosure.browser.test.tsx` holds it: on no
frame of an opening does the frame cut the panel, in a panel under the
frame's 480px cap and in the seating screen's real panel, and the frame still
moves between two views when one holds a disclosure open.

It sits inside `prefers-reduced-motion: no-preference`: the global switch
selects `*`, which reaches no pseudo-element, so under `reduce` a disclosure
opens at once. `Disclosure` (§7) carries it as a transition declared only on
the open state, so closing has none to run and a disclosure that is open when
it first paints runs nothing. Every `<details>` in the portal is `Disclosure`,
so the stylesheet keeps no opening of its own.
`tests/styles/disclosure.browser.test.tsx` reads every frame of an opening: the
card between its two heights on several frames, the body's opacity within 0.05
of the card's share of its growth on each, the clip while it grows and none at
rest, a nested card and its parent growing by the same amount, and under
emulated reduced motion the full height on the first frame.

**A panel that opens inside a row grows through `Reveal`** (`@cire/ui/reveal`),
the owner's choice (2026-11-10, englishstreetventures/osn#2164). Its height
grows from nothing as it fades in, on `--dur-base` with `--ease-out`, so the
rows below move down with it rather than jump; it closes at once, because it
holds fields. Where the portal draws it: a budget item's details under its row,
its price per head, the budget's add form and its later payments, a message's
time on a phone (§7, `MessageThread`), the name offered for a gift from its link
(§7), the form that edits a vendor (§7, Changing a row in place), a row's details
under it on the Budget, the Checklist, My vendors and the Events page, a later month's tasks, a
vendor's budget panel, the question an enquiry asks about an older budget line
(§7, A vendor's budget), and the form that
lists a vendor in the directory or sends its invite again (§7, A vendor's
invite). A closed `Reveal` still takes the `gap` of the flex column it is in, so
space above a panel goes inside it as padding, never as a gap beside it.
The owner chose `--dur-base` for the budget panels on 2026-11-11: one rung
above `--dur-fast` (200ms on touch, 150ms at a desk), a little slower than the
comparison page's fast defaults. `Reveal` opens on `--dur-base` unless its
caller passes `pace="slow"`, which only the guest site does; the portal passes
none. `Reveal` clips what it holds, inside 4px of room that keeps a focus ring
at the content's edge whole, and a matching negative margin hands that room
back to the layout, so a closed panel takes no height
([frontend-patterns](../../wiki/shared/frontend-patterns.md) §A reveal needs a
wrapper that outlives the content it reveals). At a card's or a page's edge that
4px runs past it, so a `Reveal` there sits inside the edge's own padding, or in
an `overflow-x-clip` box: without one the page gains 4px of sideways scroll. The
clip would also cut text that runs past the edge, so a payment's label and an
event's name inside a panel wrap anywhere (`wrap-anywhere`): either can be one
80-character word. A control inside the
panel that closes it — Cancel, Save, "Use a fixed amount" — hands focus back to
the toggle that opened it, and a payment's ✕ hands it to the next payment's
box, or to the "Payment" field when none follows, so focus never falls to the page.
`BudgetView.reveal.browser.test.tsx` samples the opening frame by frame and
measures the room and the wrapping; `BudgetView.dom.test.tsx` holds
the focus.

**A toggled box that is not in the top layer fades out in CSS alone.**
`transition-behavior: allow-discrete` holds `display` until an opacity fade has
run, and `@starting-style` gives the opening its from-state. A dialog or popover in
the top layer cannot do this in Safari or Firefox: leaving the top layer needs
`overlay`, which is Chrome only, so `Modal` defers `close()` in script instead.

**The guest-data warning shrinks away when a save clears it** (the owner's
choice, 2026-11-19, englishstreetventures/osn#2416, from a rendered
comparison against going at once). The one `Notice` that does not go at once:
the save that fixes the wedding is made in the editor below it, and the
editor would jump up as it went. Its wrapper (`GuestDataBoundBanner`) takes
`hidden` and `inert` together, so nothing in it can be focused or pressed
from the first frame, and `bound-leave` moves its rows from `1fr` to `0fr`
and its opacity to 0 on `--dur-base` with `--ease-out`, `display` held by
`allow-discrete` until the shrink has run. The 32px the page sets under it is
its own padding inside the part that shrinks, given back with `-mb-8`, so the
space closes with it and nothing jumps at the end. Declared only under
`no-preference`, so it goes at once under reduced motion; an engine before
Chrome 117, Safari 17.4 or Firefox 129 drops the declaration and it goes at
once there too. `GuestDataBoundNotice.browser.test.tsx` holds the shrink, the
closed space and the reduced-motion path.

**The unsaved-changes bar rises from the window's foot and goes at once.** The
bar of a WithJoy file's preview does the same (the owner's choice, 2026-12-29;
§A WithJoy file's preview). The
guests editor's bar, fixed to the foot of the window, mounts with
whichever edit first makes the draft differ from the saved one — a keystroke
in a field as often as a press — and rises from that edge by its own height
(`bar-rise`: `translate: 0 100%` in `@starting-style`, with `translate`
transitioned) on `--dur-slow` with `--ease-out`, 200ms at a desk and 320ms on
touch. It leaves at once — on Save, Discard or an undo back to no changes —
because it holds Undo, Discard and Save, and a bar sliding away would leave
them focusable in a box that is going; the next edit after an undo back to no
changes raises it again. The rung is one above `--dur-base`, for the reason
and by the owner's leave given for the tooltip above
(englishstreetventures/osn#2164), picked by eye on 2026-11-11: on `--dur-base`
the curve covers 92% of the rise in its first 60ms at a desk, and the bar reads
as appearing rather than rising. The `translate` is on the fixed bar itself,
never an ancestor, so the window stays its containing block. An engine without
`@starting-style` (before Chrome 117, Safari 17.5, Firefox 129) shows the bar
at rest at once. Under reduced motion the global switch puts it straight at
rest: it may show its start until the engine ends the switch's 0.01ms
transition, a frame or two and more on a loaded machine, then rest, on no
frame partway. `tests/components/unsaved-bar.browser.test.tsx` reads the
editor's bar frame by frame, and `ImportPanel.withjoy.browser.test.tsx` the
preview's: drawn first below its place by no more than its height, rising over
several frames and never sinking, at rest at the end, gone on the frame Discard
runs or the pick is taken back, and under reduced motion on no frame partway, its
transition under a millisecond with its delay, and at rest by the first frame
after the engine ends it.

**A dropped row settles into its slot** (the owner's choice). Let go with a
pointer, a sortable row eases from where it was released into its new slot; a
cancelled drag eases it back. It runs on `--dur-base` with `--ease-out`: 150ms
at a desk and 200ms on touch, a rung the owner chose over `--dur-slow`. The row
keeps the look it was dragged in
until it lands (on most lists the gold edge, the 80% surface fill and
`--elev-2`; Depth, above), so it crosses its neighbours above them rather than
as a see-through box. The rows that shift aside to open its slot do not move
again at the drop. A keyboard move does not animate, and reduced motion lands
the row at once. A drag that catches a settling row picks it up where it is.
`@shared/sortable` does it for every list
([drag-and-drop](../../wiki/shared/drag-and-drop.md) §A dropped row settles
into its slot).

**A one-click delete can be taken back.** A gift's ✕, Delete in the details of a budget
item, a task or a vendor, and Delete enquiry in an enquiry's thread, takes the row off at once,
since it holds live controls, and
raises a `@shared/toast` toast that offers Undo for five seconds (`lib/undo-delete.ts`,
the owner's choice of a toast over an in-place strip, englishstreetventures/osn#2164).
The toast's own clock is the window, so it pauses while the pointer or focus
is on the toast. A ✕ pressed from the keyboard or by a screen reader moves
focus to its Undo, so the window waits for as long as focus stays there, and
Undo hands focus back to the restored row's ✕, or to the row itself where the
row opens. Each Undo is named after its
row for a screen reader ("Undo deleting “Book the venue”"), and is drawn like
every portal action: its label as written, on a pill (§7 Labels). Nothing is
sent until the toast has gone (adding a vendor whose line is being deleted to
the budget takes that toast down and sends at once, as does an add from Browse
to a vendor being deleted, and an enquiry to a vendor who is being deleted or
whose enquiry is; an enquiry the API would refuse leaves the toast and its Undo
where they are), so Undo puts back the very
row, where it stood
unless the list was reordered while the toast was up (then it can land one
place later, after the row it ties with), and a second toast says so in its
own live region. Several deletes stack, oldest at the bottom edge, and each
Undo restores its own row. The undo toast arrives on `--dur-base` and
`--ease-out` (`.undo-toast` maps `--toast-enter-duration` and
`--toast-enter-easing`): 150ms at a desk and 200ms on touch, against the
package's 160ms. That makes it faster than the default at a desk and slower
on touch. The owner chose `--dur-base` over `--dur-slow` after watching both
rendered. Every other
portal toast keeps the package's 160ms arrival, as the vendor portal's do. An
undo toast leaves at once (`.undo-toast.ui-toast--leaving`), because it holds
Undo. A couple's question and one of its choices go the same way, from a
borderless "Delete", muted at rest and in the danger ink under the pointer,
rather than a ✕; a question comes back to its own place even when the others
were put in another order meanwhile. The row Undo puts back fades in where it stood (`row-return`: opacity
alone, so the box a drag measures does not move, on `--dur-slow` and
`--ease-out`). A vendor added in My vendors fades in the same way; a row read from the server, another session's
included, and one that moves to another group, by a new date or a booking,
arrive at once. Under reduced motion the global switch
makes all of it immediate. `tests/lib/undo-delete.browser.test.tsx` and the
three `*.undo.browser.test.tsx` files hold it, with
`row-editor.browser.test.tsx` for a vendor's, and picture the stack at 390
and 1280px in both ramps in `e2e-artifacts/cire-host/undo-delete/`.

**A line the couple adds to a list opens a gap there and is uncovered in it**
(`RowEnter.tsx`, `row-open`; a budget item, a checklist task). The line above
stays still and the one below moves down off the new row, on `--dur-slow` with
`--ease-out`, so the words stand where they will stay and are uncovered from the
top: nothing fades and nothing slides in from the side. On the first frame there
is one line, at the place it opens. The row grows from `0fr` to `1fr` inside a
box that clips, in keyframes, so no script measures it. Where nothing follows the
new row its box draws the lower line itself, and lets it go as it comes to rest.

- A budget item under a service with none yet opens the whole service, heading
  and row together. The first item of all, and the first task, takes the empty
  page's place with no motion.
- A row that lands outside the window is brought to the middle of it at once,
  before it opens. One that lands inside leaves the window where it is.
- One thing opens at a time. A task that lands in a closed month opens the
  month, and one that brings the first column back opens the column (§7, The
  Checklist); the row inside is then whole from the first frame.
- Only what this person has just added opens. A row another session added is
  whole at once, and one Undo puts back fades.
- Under reduced motion the row is whole on its first frame.

`RowEnter.browser.test.tsx` reads it frame by frame on both pages.

**A theme change cross-fades the page.** A theme chosen in the account menu
(§6) is applied inside `document.startViewTransition` (`@cire/ui/lib/theme`),
so the whole page, the open menu included, fades from one ramp to the other as
one snapshot: nothing moves, only colour changes. The fade runs on `--dur-base`
with `--ease-in-out`, 150ms at a desk and 200ms on touch. The owner chose this
step, and the curve, for a fade that is brief and does not hold the page
(2026-11-11). The in-out curve
passes quickly through the halfway frame, where the two ramps meet in a flat
grey. `::view-transition-group(root)` is timed with the two snapshots, so the
transition ends with the fade, not on the browser's own 0.25s. The vendor
portal carries the same rules, since it shares the script.

While the fade runs the browser hit-tests the snapshot, not the page: a press
lands on `<html>` whatever is under it. The theme choices keep the menu open,
so a second try would read as a press outside it and close it. Until the fade
ends the script drops a `pointerdown` on `<html>`: no `pointerdown` listener
after it sees the press, so the menu, which dismisses on `pointerdown`, stays
open and focus stays put. The press is not replayed; the host makes it again
once the fade ends, so the pointer waits no longer than the fade. The `click`
that follows still reaches `<html>`. A choice made from the keyboard is never
dropped. `pointer-events: none` on `::view-transition` does not help: the
captured root takes no press either
([frontend-patterns](../../wiki/shared/frontend-patterns.md) §A view transition
takes every press until it ends).

A second choice mid-fade, which only the keyboard can make, or a change of
viewport size once the fade is on screen, such as a phone turned, skips the
running fade. The skipped fade still applies its choice, the last choice lands,
and the script handles the skipped fade's rejected `ready`, so nothing is
logged.

A change of viewport size just before the fade, or before its first frame, can
leave Chromium drawing nothing until it gives up, four seconds later. The script
skips a fade that shows no frame half a second after the theme changed
(`endIfStalled` in `@cire/ui/lib/view-transition`), so the new theme shows
without its fade and the page takes presses again. The time runs from the change,
so a slow change is never cut short.

Under reduced motion, and in a browser without `startViewTransition`, the
theme changes at once: the rules sit inside
`prefers-reduced-motion: no-preference`, because the global switch selects `*`
and reaches no pseudo-element, and the script checks `matchMedia` and starts no
transition. `tests/components/ProfileMenu.crossfade.browser.test.tsx` reads the
two snapshots' duration and curve and the transition's end, keeps the open
menu through a press mid-fade and frees the pointer after it, lands two quick
choices and a choice cut short by a resize with no rejection, and changes the
theme at once under reduced motion and with no `startViewTransition`;
`tests/components/CommandPalette.browser.test.tsx` checks that the palette's
theme row starts no fade; `cire/ui`'s `tests/lib/theme-stall.dom.test.ts` skips a
fade that stalls. `cire/vendor`'s `tests/styles/tokens.node.test.ts` fails
if the two portals' rules differ, or if the guest or marketing site carries
them.

**Two views of one module swap through a view transition when they share
parts** (the owner's rule, 2026-12-18, on the seating floor view,
englishstreetventures/osn#2906: "If there's any same components then we
should do view transitions"). Seating's List and Floor are the first pair: the
switch runs inside `document.startViewTransition` (`lib/seating-swap.ts`), and
each part both views show — the event picker, the plan picker, the summary,
the status line, Needs review, the Not seated column and the column beside it —
carries a `view-transition-name` of its own (`cire-seating-*`), so it holds its
place, or slides to its new one when the add-table form above it comes or goes.
The column beside Not seated holds what differs, the table cards or the room:
it moves with Not seated as one row, and the cards and the room cross-fade
inside it (the owner's choice, 2026-12-18: "Move together"). A part
moves on `--dur-base` with `--ease-in-out`, something moving between two
places; the two pictures fade on `--dur-base` with `--ease-out`, the curve a
view arrives on (above), so the whole switch takes 150ms at a desk and 200ms on
touch and ends with its fade. The view bar and the phone's tab bar are named
too: their old picture is dropped and the live one shows at once, lifted above
every moving part, so the tab glass glides as it always does and no part
slides over a bar.

The names and the timing rules sit under `:root.cire-seating-swap`, which the
script sets only while its own switch runs, in a stylesheet the seating chunk
loads (`components/seating/seating-swap.css`), so the theme cross-fade and the
Gilded wave never meet them, and their rules never meet the switch's. The
floor's chunk is loaded before the switch starts, so the new picture is the
room, never the loading row, and however often the views are asked for before it
loads, one switch starts; a switch asked for while one runs skips it, and the
view asked for last is the one that lands. Back, Forward and a changed address
switch the view the same way as a press on its tab, in one transition. The
exception is a swipe back or forward that the browser has already animated
(`hasUAVisualTransition` on its `popstate`, which `OrganiserApp` notes before it
changes the route): the view changes at once, so the host never sees it move
twice. A switch that shows no frame half a second after its change is skipped,
as a theme fade is (above), and the new view shows at once. A press made during
the switch lands on `<html>` and does nothing; the host presses again once it
ends. Under reduced motion, and where the browser has no `startViewTransition`,
the switch lands at once: the timing sits inside `no-preference`, and the script
checks `matchMedia` and starts no transition.
`tests/components/seating/SeatingPage.browser.test.tsx` reads each name while
the switch runs and `none` outside it, the timing of every group and picture,
the Not seated column sliding while the event picker holds, the column beside it
moving the same distance, the bars' live picture on top, the room in the new
picture, two quick switches, the views asked for in turn before the room has
loaded, reduced motion and a browser with no `startViewTransition`;
`tests/lib/seating-swap.dom.test.ts` holds the class to the switch's life, and
`tests/lib/seating-swap-stall.dom.test.ts` skips a switch that stalls. The
end-to-end flow `cire-window-sizes` counts one transition for a changed address,
one for Back and none for a swipe the browser has animated, and folds the window
while a switch is stopped.

**Focus.** One ring for the whole dashboard: 2px solid `--focus`, 2px offset,
never animated, never removed — the shell is keyboard-driven. It deliberately
sets no `border-radius`: the outline already follows whatever radius the element
has, and setting one would square off pill-shaped controls for as long as they
hold focus. A `@shared/ui` field's ring is a box shadow of the same size and
colour, which a contrast theme drops; there it draws a 2px outline in a system
colour. A
region that takes focus from a script and spans the window —
the invite builder's narrow preview, once it has taken over — draws the same
ring inside its edge (`focus-visible:-outline-offset-2`), since the window would clip it outside. A badge inside `@shared/ui`'s
`Tooltip` draws the ring inside its own edge too, on the badge itself, since
the RSVP meta line that holds most of them clips what passes its box: on a
14px icon or a word with no padding the ring covers the badge's outer 2px,
which the owner kept (2026-12-15, englishstreetventures/osn#2803). A
`TipNote` draws its ring the same way. The crop editor's box can sit over any
photo and fill its stage, which clips, so its ring is drawn inside the box
between two 1px bands of `--bg`: whatever the photo, the ring reads against its
own bands, 8.48:1 in the dark theme and 5.61:1 in the light. In a contrast theme
the ring is `CanvasText` and the bands `Canvas`, and the crop stage keeps its
own colours (`forced-color-adjust: none`), because the theme would paint the
shade round the box solid over the photo. A press on the stage gives the box the
focus without the ring, which comes with the first key. `Button`'s `round` can
stand on a photo too, so its ring is drawn on its own disc, 1px inside the edge:
7.89:1 in the dark theme and 6.38:1 in the light, and the button's own system
colours in a contrast theme. A colour hover on anything
that takes focus takes `transition-ui-colors`, which names `color`,
`background-color`, `border-color` and `text-decoration-color` and is defined in
each cire app's stylesheet, never `transition-colors`: that one also fades
`outline-color`, so the ring would arrive over the hover's duration.

---

## 5. Layout

The portal has two jobs to do with width, and they want different tools.

**Container queries** decide _shape_ — rail or sheet, one column or two, agenda
above the stats or beside them. Named containers: `@container/frame`, `/page`,
`/shell`, `/panel`, `/list`, `/side`, `/form`, `/builder`, `/columns`, `/menu`,
`/questions`, `/enquiries`, `/run-sheet`, Browse's `/listings` (the grid of
cards) and `/listing` (the opened listing), and the Overview's `/brief`, `/replies` and `/agenda`. Each surface measures the
box it was actually given, so a 600px-wide panel behaves like a phone even on a
2560px monitor. The shell asks the window two things: its height, which no
container can tell (A phone held sideways, below), and, for enlarged text,
whether it is narrower than 20rem (The narrow frame, below).

**Intrinsic values** decide _scale_, through two utilities:

- `page-frame` — the window's width inside a gutter of 1.25 to 1.75rem, which
  grows with the frame's inline size. The top bar and everything under it both
  wear it, so the logo and the sidebar stand on the window's left edge.
  `--page-max` narrows it for the sign-in card.
- `auto-grid` — as many whole columns of at least `--auto-grid-min` as fit, then
  equal shares of the remainder. Two invariants are load-bearing and documented at
  the utility: **no `col-span-*` on a child**, and **the track minimum must stay a
  fixed length**. `auto-grid-fill` is the same for a list that may hold one or
  two cards: columns with nothing in them keep their place, so a card is no wider
  for being alone.

**A list with a side column** (`Bench.tsx`, the `bench` utilities). Where the
panel is 48rem or wider, a planning page, Guests → RSVPs and the gift list put
one column beside their list, for what is open and, while nothing is, for what
the page rests on. Narrower, what is open stands under its row and what rests
stands above the list. Two rules:

- **One place at a time.** An item is never open in the list and in the column,
  and two items are never open at once.
- **The column holds a card** and is stuck under the bars. Its heading is the
  open item's name in Cormorant, with Close at its right, and a key press that
  opens an item takes focus there. A pointer's press leaves focus on the row,
  which wears the `bg-brand-wash` of a chosen thing.

**RSVPs rests on the replies in figures and "For the caterer"**
(`RsvpGlance.tsx`): a bar of the replies at their share with a line for each, in
the reply filter's order, then how many of those coming have each dietary need, and
under a hairline every note in the guest's own words. No need and no note is left
out for room.

- **The bar** is the Budget's kind: a 12px track with a `--border-strong` edge, a
  line after each part and a coloured part never under 6px. Yes is solid (`split-yes`), no
  is solid (`split-no`), maybe is hatched (`split-maybe`), and a guest with no reply
  is the track left empty. The golds of yes and maybe are too close to tell apart
  by fill alone (1.46:1 in dark, 1.32:1 in light). In a contrast theme yes is
  solid, no dotted and maybe hatched.
- **The caterer's part lists what `catering.csv` would print**, by the API's own
  word for each reply (`toldToCaterer`): a guest who is coming, whose consent is on
  record and who is still invited. A guest coming with a need the caterer may not be
  told is left out and counted in a `warn` line under the list, since a need that
  goes missing without a word is a guest with nothing to eat.
- **On paper** the caterer's part is printed with the whole list, and left off while
  a search or a reply filter is on: a list of people to ring has no use for what
  they cannot eat.

Without the column the figures are a line of counts above the guests, left out on a
phone held sideways, where the reply filter shows the same counts. The caterer's part is folded to its name in a `Disclosure`, one line until
it is opened (the owner's choice, englishstreetventures/osn#3125).

The widths, and how a half-filled form crosses from one place to the other, are
in [cire-host-portal-layout](../../wiki/cire/cire-host-portal-layout.md) §A list
with a side column.

**The gift list rests on the form that adds a gift.** The gifts run two across
from 22rem each, so a wide window shows twice as many. Without the column the
form waits behind "Add a gift" in the view bar and opens above the list, where
Close puts it away and keeps what was typed. Both forms say what went wrong
inside themselves, under the button that was pressed. Neither is printed.

- **A gift's row** has its grip at the start and Edit and ✕ at the end, level with the
  middle of what stands between them: the name first, then its kind, price, count and
  link, which wrap under it where they do not fit beside it. The description and an
  open form go under all three. In a window under 20rem Edit and ✕ may wrap to the end
  of a line of their own, and a move button the keyboard shows pushes the rest down.
- **Both forms open at once**, not through `Reveal` (§4). Folding a phone moves a
  half-typed form from the column to its gift, and the page is scrolled to the field
  in hand as soon as the form has landed, so it has to have its full height by then.

**A page that is a form or a card** (`BenchPage`: Settings › Profile, Co-hosts
and Export) takes the same column for what is read beside it, and opens nothing
in it. Narrower, the column stands under the page, since the page is what the
host came for, and a control in it that takes focus stops clear of the bars, as
one in the page does. From 92rem the two share the panel nearly evenly: a form gains
nothing past its measure.

- **A card's heading** in the column is Cormorant at `text-ui-md` (`sideHeadingClass`),
  as §3 has it. A part of the form, or of a card, is headed in the working face at
  `text-ui-base`, medium.
- **Profile** is read beside "What your guests see" (the names, the address, the
  reply date and the currency, from the form as it is typed), the wedding's
  people, the style of the household codes, the plan and, for an owner, the
  downloads and then the danger zone (§7, The plan in Settings). Six people are named,
  owners first, and the rest counted; two who go by one name are told apart by their
  handles. An owner's link under them says "Manage co-hosts", anyone else's "See
  co-hosts".
- **Co-hosts** is read beside "What each role can do", all four roles, for
  everyone.
- **Export** is read beside "What's in it".
- **The names under "What your guests see"** take `text-ui-2xl`, and `text-ui-xl`
  in a column under 22rem, where the larger one would break a long surname in two.
- **On paper** the column prints after the page, and no card is cut by the edge of
  a sheet that has room for it on the next.

**The sidebar stands on the window's edge, and the page in its middle** (the
owner's choice, englishstreetventures/osn#3125: "the capped content should sit
mostly in the middle"). The page is at most 116rem wide, which a guest table can
still be read across in one sweep. On a wider window what is left over falls
either side of it, never all on one side, and the sidebar never moves off the
edge. Seating has no cap: a floor plan uses any width. The wedding list, Security
and the notices above the shell take the same 116rem in the same place.

**The bars, a size up on a wide window** (the owner's choice, same issue: "things
like nav in terms of glass tracks could definitely scale up a little on bigger
screens"). Three steps of the frame, for the bars alone:

|                                   | under 90rem | 90rem | 115rem | 155rem |
| --------------------------------- | ----------- | ----- | ------ | ------ |
| A strip, field or button in a bar | 28px        | 32px  | 36px   | 40px   |
| Its words                         | 0.72rem     | 0.78  | 0.84   | 0.9    |
| A bar's search box or select      | 0.82rem     | 0.82  | 0.88   | 0.94   |
| The top bar, hairline included    | 65px        | 65px  | 69px   | 73px   |
| The open sidebar                  | 224px       | 224px | 240px  | 256px  |
| The collapsed sidebar             | 42px        | 42px  | 43px   | 44px   |
| Its rows' words                   | 0.82rem     | 0.82  | 0.88   | 0.94   |

Cards, tables and forms keep one size. They are read up close and hold more as
the page widens; only the bars stand far from the eye on a wide screen, and a
28px strip in a 3440px window is a thin line to aim at. A strip inside a view
keeps 28px, since it stands beside form fields that do not grow. A search box or
select in a bar keeps round ends: its corner is half its height at every step.
The role badge in the top bar keeps 0.72rem, since nobody presses it and the name
beside it does not grow. The box round the sidebar's toggle is a strip, 0.5rem
above and below it, and the hairline, as the view bar's is, so at the top of the
page, over a bar of one row, the two hairlines are one line at every step.

**The Overview in a small window** (the owner: "the overview shouldn't take the
entire viewport"). Under 56rem of panel the briefing is a strip of two lines at
most, about 80px, the agenda and the module cards draw closer (14px sides, 10px above and
below), and three late items show before any scroll on a folded phone. Under
30rem of panel, and on a phone held sideways, "Later" folds to a button, "4 more
later", when a more urgent group stands above it; pressing it shows the rows and
moves focus to the first. The module cards stand two across where each gets 9rem,
one under another where it does not, and an odd last one takes the whole row.

The agenda, the module cards and the side cards take `cardClass({ padding: "snug" })`
(§7, `Card`): the `md` card, and 14px sides, 10px above and below and a 6px gap in
a panel under 56rem. A phone held sideways whose panel is 56rem or wider gets `md`.

**The Overview's columns.** The briefing, what is next, the module cards and the
side cards keep that order at every width, for the eye down a column and for the
Tab key (the owner's call): Checklist, Vendors and Budget stand above Attending by
event.

| Panel                 | Columns                                                                       |
| --------------------- | ----------------------------------------------------------------------------- |
| Under 30rem           | one, in that order                                                            |
| 30rem to 48rem        | the strip over both; what is next on the left, the rest on the right          |
| 48rem to 56rem        | the strip, the module cards and the side cards; what is next on the right     |
| 56rem to 92rem        | the briefing and what is next; the rest on the right, as one stack            |
| 92rem and up          | the briefing over what is next and the module cards; the side cards beside it |
| A phone held sideways | as 30rem to 48rem, the left column 1.3 times the right                        |

A plan with no module cards leaves them no row and no column: from 92rem what is
next takes the width they would have.

Up to 56rem the gap between the columns holds the middle of the window, so nothing
crosses the fold of a phone unfolded like a book. A phone held upright and
unfolded has its fold across the page, where the strip runs over both columns, and
a phone held sideways has none.

**A phone held sideways** (the owner: "for sideways phone yes allow the layout to
check screen height"): landscape, under 448px high, 30 to 64rem wide. The sidebar
is icons beside the page with no toggle, card or plan; there is no bar at the
foot, which would take 64px of 368; and the top bar is 48px and scrolls away. The
width bounds matter as much as the height: a page zoomed to 400% is short too,
and keeps the bar at the foot, and a low window on a desktop keeps its sidebar
and its stuck bars.

**The page's width does not move.** In a browser that keeps a scrollbar gutter
(all of the support floor but Safari before 18.2), the root keeps a classic
scrollbar's width whether or not the page scrolls (`scrollbar-gutter: stable`),
so a short view and a long one are the same width and nothing in the bar shifts
between them, and an open menu or dialog does not narrow the page (the scroll
lock's padding is cancelled wherever the scrollbar gutter holds). Nothing paints
in the scrollbar gutter: on a short
view a veil or a right-edge drawer stops at an empty scrollbar track, as it does
beside the scrollbar of a long page. See [cire-host-portal-layout](../../wiki/cire/cire-host-portal-layout.md) §The root's scrollbar gutter.

`tests/styles/layout-utilities.test.ts` guards both utility names and every custom
property they read. Tailwind ignores an unknown class and CSS ignores a custom
property nobody reads, so the failure mode is 17 grids quietly collapsing to one
column with the suite green.

**Ornament.** The host portal has none: no gold touches a full-width element.
The vendor portal has one, `gilt-rule`, a rule that is a gradient rather than a
flat line, brightest in the middle where the eye lands. Its stylesheet defines
it, and its claim page draws it once (`cire/vendor/src/pages/claim.astro`).

**Print sheet.** A view with a paper form — the seating chart, for the venue,
and the run sheet, for whoever runs the day — renders it into a
`[data-print-sheet]` child of `<body>` through a portal, and marks `<html>` with
the same attribute, both from `beforeprint` to `afterprint` only
(`lib/print-sheet.ts`); the sheet is hidden on screen for the moment it exists
there. Printing then prints the sheet alone: the stylesheet hides every other
child of `<body>`. While the view has nothing to put on paper, the page prints
as it looks. The switch is on `<html>`, not `body:has(…)`, which the Firefox
floor does not support, and the screen rule names `body > [data-print-sheet]`,
never the bare attribute, which `<html>` also carries.

Paper is black ink on white in the working face whatever the screen theme is —
the one place the portal writes literal colours rather than tokens, since a ramp
means nothing on paper. `<html>`, its `color-scheme` and `<body>` all turn light
while a sheet prints: with background graphics on, a browser paints the page's
margins in the scheme's ground and the end of the last page in the root's. Type,
rules and the space above and below a table row's words are in points, and every
other length is in millimetres, so nothing on paper hangs on the screen's rem.
Nothing on paper rests on a fill or a grey: a browser leaves fills out unless
asked, and a photocopier loses greys. Rules, weight, size and shape tell things
apart. A sheet's name (18pt), the line under it (10pt) and its groups' heads
(12pt) are set once for every sheet. The run sheet has two exceptions: its days'
heads are 14pt, over events at 13pt, and the line under its name closes up to
2mm, since how old the sheet is follows it.

- **The seating chart.** Each guest is listed under their table in chair order
  as "Seat 2 · Name", the chair from 1, a guest with no chair last and
  unnumbered; the list itself draws no numbers. Each table is kept whole on a
  page where it fits. `SeatingView.browser.test.tsx` checks it under print
  media.
- **The run sheet** is a table a day, below (§The run sheet on paper).

### The narrow frame: enlarged text on a phone

The type, the spacing and the containers are in rem, and the root is the
browser's own text size, so a reader who enlarges text gets fewer rems across
the same screen. **One step covers it: a frame narrower than 20rem.** No phone
meets it at the default 16px (a 320px screen is 20rem exactly, a 390px one
24.4rem). A 390px screen is under it from 20px text, and a 320px one from
anything above 16px. Inside it nothing a host reads or presses may leave the
screen, be cut to a letter or two, or lie under something else. The rules:

- **How it is asked.** Inside the frame, `@max-[20rem]/frame:`. Where a part
  has no frame above it, because it is portalled to `<body>` (a dialog, a menu,
  a save bar) or comes from `@cire/ui`, the same step asks the window:
  `max-[20rem]:`. That is the one viewport width the shell asks for, and the two
  agree, since the frame is the window's width. Script asks `isNarrowFrame()`
  (`src/lib/root-font.ts`).
- **A row wraps; a word does not get cut.** A row of controls takes
  `flex-wrap`, a button's label wraps inside a button that grows
  (`@cire/ui`'s `Button`), a field is never wider than its column, and a name
  that ends in "…" at the default size takes a second line. A least width in
  rem is capped by its box: `min-w-56 max-[20rem]:min-w-[min(100%,14rem)]`.
- **Gutters close** to half a rem (`page-frame`), and a card's padding to 1rem.
  A dialog keeps `Modal`'s own padding. The one exception is a listing's dialog
  in Browse, whose blocks reach half a rem into that padding
  (`max-[20rem]:-mx-2`), because a day's mark and the calendar's seven columns
  need the width; the composer it opens keeps the padding whole.
- **A toast's action takes its own line**, so the message has the row beside its
  mark and the name of what was deleted breaks between words.
- **"Applies immediately" is a `tag` chip under 12rem** (`InstantBadge`): in
  small caps its second word is wider than the card.
- **The top bar keeps Preview and gives up Search** (the owner's choice,
  2026-12-24) while a wedding is open; the More menu then starts with a Search
  row that opens the same palette. The divider goes too, and under 12rem (a
  320px screen at 32px text) the wordmark: the switcher beside it lists "All
  weddings". What they free is the wedding's name, on up to two lines at
  `text-ui-sm`, and three in a frame under 14rem. **At least eight letters of it show**, on a 390 or 320px screen
  at up to 32px text, and a name as long as "Rosa & Viktor" shows whole.
- **A tall bar scrolls with the page.** The view bar, a household's bar and the
  invite builder's save bar are `static` here: stuck, they would hold most of the
  screen. A layer that does not stick covers nothing, so it writes `0px` for
  its height (`--bar-h`, `--save-bar-h`; `sticks()` in
  `src/lib/scroll-to-results.ts`), and an event form's foot is in the page's
  flow too, as it is on any window under 448px high (`shallow:`). The guests
  editor's save bar and the bar of a WithJoy file's preview stay fixed, take 40% of the screen at most and
  scroll inside themselves, Save or Update preview first of the buttons.
- **A reply's guest has the row's first line alone**, on a phone: the status
  and Edit stand under the name.
- **A planning row's end drops under its name** (`PickRow`): an amount, a date or
  Book takes the next line, at the right, once the name would have under 10rem.
  A shut fold keeps its name and count, and leaves out the names inside.
- **A guessed row height scales with the root** (`scaledGuess`), so a long list's
  scrollbar is near true before its rows are measured.
- **The tab bar's words shrink before they are cut**, to 5% of the screen's width
  at most, and each tab is at least as wide as its word.

`TopBar.text-size`, `ModuleShell.text-size`, `ViewBar.text-size`,
`invite/SectionCard.text-size`, `VendorsView.bench` and `InviteBuilder.save-bar`
(`tests/components/*.browser.test.tsx`) hold these in Chromium at 390 and
320px, with the browser's text at 16, 20, 24 and 32px.

### The rail's sections and footer

The rail groups its modules, and ends on a footer. Each choice, and what it
was weighed against:

- **Three groups and a footer.** Overview and Events open the rail with no
  heading, where a host lands. **Planning** holds Checklist, Run sheet, Budget
  and Vendors; **People** holds Guests, Seating, Invite and Registry. Settings
  sits in the footer. No group runs past four rows, so the eye jumps to a
  group and reads at most four labels, where one run of eleven made it read
  them all (englishstreetventures/osn#2940). The head is "Planning", not
  "Plan", so it does not share its word with the footer's "Gold plan" (the
  owner's choice, on the same issue). `MODULE_NAV` carries each module's
  `section` and `MODULE_SECTIONS` the groups in order, so the command palette
  and the Overview read the rail's order.
- **A group's head is an `Eyebrow`**: `muted`, as a group's head inside a
  module is (§7), so gold stays the mark of the open module. It is an `h2`, so
  a reader moving by headings reaches each group. Nothing above the rail is a
  heading and the module's unseen title is an `h2`, so the rail's groups
  and the module are peers in the outline; an `h3` would follow no `h2` and
  skip a level. In the phone's sheet the same heads are `h3`s, under the
  dialog's title, and each names its list of tiles (`aria-labelledby`). Its
  slot is 2rem tall, the word on its foot (`pb-1.5`), so the space above it
  parts the groups.
- **Collapsed, a head is a hairline.** The word goes to `sr-only`, still read,
  and a 1px `--border` rule the width of the icon column (`left-3 w-4.5`,
  18px) takes the middle of the same 2rem slot, so no icon below it moves
  (§1). A rule as wide as the rail would read as the toggle's and the footer's
  separators, which are. Its width is its own, not the rail's less its
  padding, so it is 18px from the first frame of the collapse slide, while the
  rail is still wide.
- **The footer: the plan, then Settings, under a hairline.** The plan line is
  a row's shape — the `gem` icon, then "Ivory plan", "Gold plan" or "Crimson
  plan" in `--text-muted` — so its icon keeps the rows' column. An owner
  (`canManage`) on Ivory or Gold also sees "· Upgrade", a `<button>` in
  `proseLinkClass`'s `accent` tone: `--gold-ink`, underlined at rest, so the
  underline and not only its colour tells it from the plan's words beside it
  (WCAG 1.4.1). It is named "Upgrade to the Gold plan" (or Crimson); it opens
  the same `UpgradeDialog` a locked row's card opens, for the next plan up —
  Gold by the rows it opens, Crimson by what it adds, since it opens no row —
  and Stripe brings the host back to the module that was open. A co-host sees
  the plan's name alone, and a locked row's card gives a co-host its
  explanation with no "Upgrade to <Tier>" button, on the rail and in the
  sheet: only an owner can buy a plan. With no control in it, the card takes
  the focus itself, as a row's popover does, and keeps the popover's focus
  ring, so a contrast theme outlines it as it does every focused panel; Escape
  gives the focus back to the row. The line is not a control: the plan is a
  fact, and the one action on it is its own button. The footer holds no
  avatar, name or role: the top bar shows the role and the account menu
  (englishstreetventures/osn#2943).
- **The rail is never taller than the window, its footer stays in view, and so
  does the open row.** A window too low for every row scrolls the list only as
  far as the open module's row needs to stand clear of the band.
  The rail is as tall as what it holds and sticks under the top bar, up to the
  window less the bar and 1.5rem above and below, 0.75rem on a phone unfolded
  sideways (`low`), and on one held sideways 0.5rem above
  (`max-h-[calc(100svh-var(--chrome-h)-2*var(--rail-air))]`, on the small
  viewport height as the invite builder's sticky preview is). Where the groups
  do not fit, as on a 1366×657 or 1280×600 laptop window, they scroll inside
  the rail (`overscroll-contain`, so the page does not take over at either
  end) and the footer stays at the rail's foot, under a 16px band of the
  page's ground fading upwards over the rows that pass behind it: the modals'
  stuck header edge, mirrored (`scroll-edge-fade-end`,
  `wiki/shared/design-tokens.md`; the owner's choice,
  englishstreetventures/osn#2943). The band is whole while there is more than
  16px of rows below, fades out over the last 16px, and is gone at the end.
  Where the groups fit, as at 1280×800, nothing scrolls and there is neither
  band nor scrollbar. A browser that cannot read a scroll timeline keeps the
  footer's hairline alone. The scrolling box reaches 4px past the rows on
  every side (`-m-1 p-1`), and a row that Tab scrolls into view stops 4px
  inside the top and 4px above the band (`scroll-pt-1
  scroll-pb-[calc(var(--ui-scroll-edge-size,1rem)+0.25rem)]`), as a modal's
  body stops clear of its stuck header, so a focused row's ring is never
  clipped and never under the band. The box shows no scrollbar
  (`[scrollbar-width:none]`, and `::-webkit-scrollbar` hidden for Safari
  before 18.2), so the list's rows keep the footer's width, and a collapsed
  row its icon, wherever scrollbars take room; the band says there is more
  below, and the wheel, a touch and the keyboard still scroll it (the owner's
  choice, englishstreetventures/osn#2943). A locked row's card stays in the
  rail right after its row and opens in the top layer, so opening it scrolls
  nothing: the rail holds still and the card lines up with its row.
- **Collapsed, the footer is two icons.** The plan's `gem` names the plan in
  its tooltip ("Gold plan") on a 300ms hover, its words still in the row at no
  width for a screen reader; the "Upgrade" button goes, since a word cannot
  fit. The plan line is not a control, so it takes no tab stop; the Settings
  row's tooltip, which opens on keyboard focus, names the plan on a line under
  its hint, so a keyboard reaches the plan's name too. Settings keeps its
  pill, its bar and `aria-current` in the footer. The footer has a pill of
  its own, since it does not scroll with the rows: the mark slides between
  rows of the list, and lands on Settings, or leaves it, without sliding.
- **Sentence case.** A row's label shows as written, at normal tracking: with
  small-caps heads over the groups, rows in small caps too left neither
  standing out (the owner's choice, englishstreetventures/osn#2944). Small
  caps stay on the heads and the tooltips' titles.

`ModuleSidebar.dom.test.tsx` checks the order of heads and rows, the footer,
who sees "Upgrade" and what it opens, and the sheet's groups;
`ModuleSidebar.collapse.browser.test.tsx` checks the type of heads and rows,
the hairlines and where they sit, the footer collapsed and its tooltip, the
footer in the window at 1366×657 and 1280×600 with the band over the rows
and gone at the end, no band and no scrollbar at 1280×800, and shoots each
state; `ModuleSidebar.keyboard.browser.test.tsx` checks that a locked card
opened from the scrolled rail scrolls nothing and lines up with its row.

### The rail's wedding card

A card stands above the rail's first row. On the Overview it greets the host;
on every other module it gives the days to the next event and its name, and how
many invitations are answered, as a bar and its count
(englishstreetventures/osn#2939). It counts by the Overview's rule (§3, The
Overview counts to whatever comes next), so the two always agree; with no event
ahead it shows the wedding's month and no number. It names no wedding and shows no
photo: the top bar's switcher already does. Each choice, and what it was
weighed against:

- **On the Overview the same card greets the host**: "Welcome back," in
  `text-ui-sm`, `--text-muted`; their display name in `text-ui-md`, `--text`,
  on a line of its own; and the day, "Thursday 24 December", in `text-ui-xs`,
  `--text-muted`. The briefing beside it already gives the countdown and the
  replies (the owner's choice, englishstreetventures/osn#3129). The name is
  whole, never a first name cut out of it, and ends in an ellipsis where it
  does not fit; it takes `dir="auto"`. A host with no display name is greeted
  by their handle, "@priya", and one with neither by "Welcome back" alone, with
  no comma. It waits on no read, so it draws with the rail, and the shell's day
  clock turns the date over at midnight. Collapsed, the tile is the day over
  the month, "24" in the mono face over "Dec", with the rest in its tooltip.
- **Its room is held from the first paint, at one height.** The room is 100px,
  a 92px card and the 8px under it, on every module, whatever the wedding
  holds, so no row moves when the reads land or the module changes. Off the
  Overview, while they are out the room is blank: no spinner, no outline. That
  card draws once, when the
  settings, the replies and the events have each answered or failed, and fades
  in where it stands (`rail-card-arrive`, `--dur-base`, `--ease-out`); drawn a
  half at a time, the first half would move as the second came. Replies that
  could not be read leave the bar and its count out. Events that could not be
  read count as none, so the month shows. Settings that could not be read leave
  the countdown to an event, and with no event ahead leave it out, so "Set a
  month" shows only for a wedding known to have no month. That holds whichever
  view made the read. Three pages read for themselves, and the rail asks for
  nothing they read: the RSVP table the replies, Settings › Profile the
  settings, and the guests editor the events. The cache each of
  them fills also keeps whether its last read failed, and the card draws from
  that. Off the Overview, with no countdown and no
  replies, the room stays blank. With nobody invited the bar and its count are left out and the
  rest sits in the middle of the card.
- **Between the Overview and the rest the box holds still** while the other card
  has something to show, and only its words change, the new ones fading in with
  `rail-card-arrive`. With the reads still out, or nothing to show, the room
  empties and keeps its height. Either way no row moves, open or collapsed: a
  host reaches for a row as the page changes.
- **Where the rail is icons in a low window, the card gives its room up**:
  landscape, under 640px high and 64rem wide, an unfolded phone. The room is 8px
  there and the tile is gone, since it would cost two modules their place on
  screen for a date the Overview shows.
- **It scrolls with the rows**, inside the rail's scrolling box and above the
  box the sliding pill is measured in. Fixed above the rows it would take
  three of ten from a 657px window for good; in the box it goes with the first
  scroll. Inside the pill's own box, on a window too short for the rows, it
  would move them with no change of size to measure again, and leave the mark
  off its row.
- **The look.** `cardBoxClass()`: the 16px corner, the hairline, the surface at
  30%. The day count is `text-ui-md` in the mono face, `--text`; its words
  `text-ui-sm`, `--text-muted`; "Today" is a word, so it is the working face.
  The event's name is `text-ui-xs`, `--text-muted`, on one line cut by an
  ellipsis. The bar is `Meter`, gold as the Overview's is, and the one gold in
  the rail besides the open row and a link. The count under it is the Guests
  row's own, in the same mono `text-ui-xs`, from the same sum, and changes with
  the same cross-fade. "1 day to go" is singular. A month, and "No month
  yet", are the working face at `text-ui-md`, `--text`.
- **The full name and the day are in a tooltip**, "Saturday 19 June 2027" under
  the name, 8px beside the card. The name is `--text`, open or collapsed, and
  the lines under it `--text-muted`. It is beside the card, not above, so it is
  clear of the toggle. A pointer opens it after 300ms, keyboard focus at once,
  and a tap too, since a cut name has no other way to be read on a touch screen. Pressing
  the count opens and closes it. The count, the name and the day are one image
  to a screen reader, named once by all three, so an open card that counts to
  an event is one tab stop before Overview.
- **The card's tooltips hold the pointer, clear of the sub-tabs.** A pointer can
  move from the card onto the panel and rest there, as on the rail's other
  tooltips, so a long name can be read at leisure. The panel's top is 54px
  under the card's (`CARD_TIP_DROP`), past the page's sub-tabs and the hairline
  under them, so both tabs stay free to press, with the card's last 38px still
  beside it. It is placed from the card, not from the count inside it, whose
  place turns on whether anyone is invited; where the rail has scrolled on a
  short window, from the part of the card still in view.
- **"Set a month" is for whoever can set one.** With no event ahead and no month
  chosen, an owner's card shows the link, in `proseLinkClass`, to Settings ›
  Profile. The month there is the owner's alone, so anyone else reads "No month
  yet", the Overview's words, and is offered nothing to press.
- **Collapsed, it is a tile of the same height**, so no icon below it moves
  (§The rail, collapsed). It shows the count over "days" or "day"; "Today"
  alone; the month over its year, "Jun" in `text-ui-sm`, `--text`, over "2027"
  in `text-ui-xs`, `--text-muted`; or, with neither, a `calendar-plus` in
  `--gold-ink` that is the same link, or a `calendar-off` in `--text-muted` for
  anyone else. Four digits fit at `text-ui-sm`; five take `text-ui-xs`. The
  rest is in its tooltip: the event's name and day, the bar and its count. A
  tile that is no link still takes a tab stop, so keyboard focus opens the
  tooltip as the pointer does: it is an image named with the whole card, and
  pressing it opens and closes the tooltip. A press on the link follows it. A
  screen reader hears the whole card either way. With only the replies known
  there is no tile: the Guests row already carries them.
- **The phone has none.** Its bar holds five tabs and its menu one screen of
  tiles; the Overview is one tap away.

`ModuleSidebar.card.browser.test.tsx` checks the ink, the fit on the narrow
rail, the tile, the held room, the rows still on every frame of a move to and
from the Overview, the greeting, the mark on its row at 1280×800 and
1280×600, the focus ring, both tooltips by pointer, keyboard and tap, the
tooltip's place beside the card and under the tabs at 1280×800, 1280×600 and
1440×900, a pointer moved onto it and resting there, and its
absence at 390px, and shoots each state in both themes;
`ModuleSidebar.dom.test.tsx` the words and names; `ModuleShell.dom.test.tsx`
the reads and what each failure shows.

### The rail's right edge: a plan, or a count

A row's right edge says what the row holds before it is opened
(englishstreetventures/osn#2941, englishstreetventures/osn#2942). Each choice, and what it was weighed
against:

- **A locked row names its plan.** On the expanded rail a pill at the row's
  right says which plan opens it, "Gold" on all five (`TIER_LABEL`). Vendors
  is no locked row on any plan; what Crimson adds is inside it (§Vendors on a
  plan without the list). It is a badge, so it is `@shared/ui`'s `Chip` in small caps,
  outlined, `neutral` (§3, the badges, and §7 `Chip`): gold stays the mark of
  the open module, and five gold pills on an Ivory rail would outshout it. Its
  word is not in the row's name, which already says "— locked. Included with
  Gold."; the dwell card and the upgrade behave as before. The pill would make
  the row 1.6px taller than its label's line, so it sits in `-my-0.5` and
  every row keeps one height. Collapsed, the pill goes and the tooltip still
  names the plan; a phone's tile keeps its lock and no pill.
- **A locked row keeps its inks.** Its name is `--text-muted`, as an open
  row's is, 4.5:1 since it is a word on a control; its icon stays
  `--text-faint`, 3:1, so the row still reads dimmer than an open one and has
  no hover. With the pill there is no fainter word left to lift.
- **Guests, Checklist and Vendors carry a count** at the same edge, in
  `text-ui-xs`, `--text-muted`, in the mono face, as the RSVP strip's and the
  Overview's counts are (the owner's choice, englishstreetventures/osn#2941):
  Guests the replies over the invitations summed across events ("84/120", the
  Overview's RSVP meter), once anyone is invited, "0/120" included (the
  owner's choice, englishstreetventures/osn#2941);
  Checklist the open tasks due within 14 days, overdue ones included
  ("6 due"); Vendors the services still to book ("3 to book"), on Crimson
  alone, the plan with a list to count. Checklist and Vendors show nothing at
  zero; a locked row never shows a count. The
  count stays muted on the open row: the gold-ink name is the mark, the count
  a fact. The name truncates before the count does.
- **The count is in the row's name**: "Guests, 84 of 120 replied",
  "Checklist, 6 tasks due within 14 days", "Vendors, 3 services to book", an
  `aria-label` that starts with the word on screen (WCAG 2.5.3), in both rail
  states. The drawn count is `aria-hidden`.
- **Collapsed, a dot.** A counted row shows a 6px `--text` dot on its icon's
  top-right corner, 2px outside it, and its tooltip's last line is the count's
  words. Not gold, for the same reason as the pill. The dot is
  `aria-hidden`; the name already says the count.
- **The rail never waits for a count**, and a count follows its data live
  (`wiki/cire/cire-host-portal-layout.md` §Layout switches worth knowing,
  Module rail).

`ModuleSidebar.dom.test.tsx` checks the names, the pills and where none
shows; `ModuleSidebar.collapse.browser.test.tsx` the count's and the pill's
place, one row height, the dot and the tooltip, and the count's motion, and
shoots each in both themes; `ModuleSidebar.contrast.browser.test.tsx` the
count at rest, under the pointer and on the open row's pill, a locked name and
its pill at 4.5:1, and the dot at 3:1, in both themes.

### The rail, collapsed

The module rail collapses to its icons from a toggle at its top, and back.
Each choice, and what it was weighed against:

- **An icon rail, not a hidden or off-canvas one.** Collapsed, the rail is
  2.625rem: the row's own `px-3` around the 1.125rem icon, so no icon moves as
  it narrows (§1). Both grow with the bars (§5).
  The active row keeps its icon, pill and bar, and locked rows
  stay dimmer than the rest, so the organiser still sees where they are and
  still reaches any module in one click. A rail hidden outright makes every
  move two clicks and drops the "you are here" mark; an off-canvas menu at
  desktop is the phone's, a modal per move.
- **A collapsed icon reads at 3:1.** Collapsed, the icon is the only mark a row
  shows, so it is held to the 3:1 WCAG asks of a graphic that identifies a
  control: it drops the `opacity-80` fade it wears beside a label, and the
  active one is `--gold-ink`, since `--gold` has no contrast contract (§2) and
  falls short of 3:1 on the pill's wash in the light theme. A locked icon stays
  in `--text-faint`, which clears 3:1 at full strength and still reads dimmer
  than an idle one; a locked row's name, a word on a control that opens the
  module's offer, is `--text-muted` at 4.5:1.
- **Every row keeps its place.** A collapsed label stays in the row's flow at
  no width, with the gap before it gone. `sr-only` would take the label's line
  box, which is taller than the icon, out of the row, and every row below would
  rise — Settings, the last, by about 17px. A group's head keeps its 2rem slot
  in both states for the same reason.
- **The toggle sits at the rail's top** — the owner's choice — above the first
  module and a hairline, in the icons' column and outside the `<nav>`, which
  holds the modules and the wedding card above them (§The rail's
  wedding card). It stays in that one place in both states, so after
  a click it is still under the pointer and a second click undoes the first.
  It is icon-only in both states (`panel-left-close`, `panel-left-open`), so it
  never reads as one more module. At the top of the page, over a view whose bar
  is one row, its hairline is level with the one under the sub-tabs, so the two
  read as one line (`ModuleSidebar.card.browser.test.tsx`).
- **The toggle comes first in the tab order.** Focus follows what is on screen
  (WCAG 2.4.3 focus order, 1.3.2 meaningful sequence): a toggle drawn above the
  modules but reached after them, by CSS `order` or a `tabindex`, would send
  keyboard focus back up the rail. It is also the order a reader meets the
  controls in — the control that changes the list, then the list. The cost is
  one Tab stop before Overview on every keyboard pass through the rail; a
  keyboard user who never collapses it pays that stop and nothing more. The
  wedding card adds a second before Overview where it has one: an event's count,
  an owner's "Set a month" link, or, collapsed, its tile, the Overview's date
  included. The open greeting takes no stop.
- **Its name changes with the state, and it keeps `aria-expanded`.** "Collapse
  sidebar" and "Expand sidebar" are also the words its tooltip shows, so voice
  control can say what it sees; `aria-expanded` is there because a screen
  reader announces a changed state on a focused button where it often skips a
  changed name. The cost: a screen reader hears both ("Expand sidebar,
  collapsed").
- **Labels move into a tooltip.** On the collapsed rail a row shows a UI SDK
  tooltip 8px to the right of the rail: the label, then the module's hint in
  `--text-muted`, or for a locked row "Included with <Tier>" in `--gold-ink`,
  and for a counted row the count's words last, in `--text-muted`.
  It is `--surface-raised` with a `--border` hairline, radius `md`,
  `shadow-md`, and `z-50`, which keeps it over the top bar in a browser with no
  top layer. It opens after 300ms of hover, so a pointer crossing the rail
  opens nothing, and at once on keyboard focus, Escape's return to a locked
  row included; never on touch, the wedding card's apart (§The rail's wedding
  card). It is for the eye only:
  `aria-hidden`, and nothing points at it. A collapsed row's name is still its
  label and its description still its hint — a hidden copy it points at, where
  the expanded row uses `title` — so a screen reader hears the same in both
  states. `@shared/ui`'s `Tooltip` does not fit: it draws its own button
  around the label and describes it with one string, where a rail row is
  already a button with its name and hint (inside it, the row would be a
  second tab stop and be heard twice), and its panel goes above the label with
  one line of text, not right of the rail with a label and a hint, on its own
  300ms timing and `rail-tip` motion.
- **On the collapsed rail a locked card opens on a press and closes on the
  next** — the owner's choice. On the expanded rail, a pointer resting three
  seconds on a locked row also opens its card. Collapsed, the tooltip names the
  tier after 300ms, and a card in the same place three seconds later would say
  it again, so there is no dwell: a click, Enter or Space opens the card, a
  second click on the same row closes it, and Escape closes it and puts focus
  back on the row. No tooltip shows while any card is open.
- **Under 72rem of shell it starts collapsed** (the owner's choice,
  englishstreetventures/osn#3125), a window of about 1208px. An open rail there
  leaves the page too narrow for its second column. The toggle still opens it,
  and the browser remembers.
- **Motion.** On a press, the rail's `width` transitions over `--dur-base`
  with `--ease-in-out`, something moving between two places. Only on a press:
  the width also steps with the window (a resize, zoom, a scrollbar
  arriving in a browser without `scrollbar-gutter`), and that lands at once,
  as everything else in the shell does, so the transition is on the rail only
  while a press's slide runs. The labels, the groups' heads and the plan's
  words fade back in as it widens (`rail-label`, held for the first 40% by
  keyframe percentage), and a tooltip arrives with a `--dur-fast` fade and a
  4px slide out of the rail (`rail-tip`) and leaves at once. The
  reduced-motion switch stops all three. The panel reflows on every frame of
  the slide. Holding the panel's width through the slide was rejected:
  expanding would push the held content under the frame's edge and then snap,
  which §1 forbids.

  Over 300 guests on RSVPs, stacked beside the open rail and a table beside the
  closed one, the slide takes 10–11 frames each way, the longest 20.0–22.5ms and
  the median 16.5–17.9ms.

  _Measured 2026-12-29 — `VITE_RAIL_SLIDE_BENCH=1 bunx --bun vitest run --project browser tests/components/ModuleSidebar.collapse.browser.test.tsx -t "frame by frame" --reporter=verbose` in `cire/host`, headless Chromium drawing 60 frames a second on a busy Mac (load 20–26), two runs_

- **Remembered per browser.** `localStorage` key `cire.host.rail`, value
  `collapsed` or `expanded` (`src/lib/rail-preference.ts`). A press that gives
  what the window's width gives anyway removes the key, so pressing twice hands
  the rail back to the width. It is read as the sidebar is created and the width
  is read before the first paint, so a collapsed page paints collapsed and never
  slides on load, and every storage failure reads as no choice. Per browser, not
  per wedding: the choice is about the screen.
- **The phone ignores it.** Below `@2xl/shell` the bottom bar and its menu
  stand in for the rail and show every label; the toggle lives inside the rail,
  which is not laid out there.
- **No keyboard shortcut and no palette entry.** A single key or a chord risks
  clashing with the browser and with screen readers, and the palette does not
  know whether the rail or the bottom bar is showing.
- **The rail sticks under the top bar**, at
  `top-[calc(var(--chrome-h)+var(--rail-air))]`: the bar's height and hairline
  (`--chrome-h`), plus 1.5rem of air, or less in a low window (`--rail-air`,
  set on the rail, which its height cap below the window reads too). A smaller offset slides the
  rail's first rows under the bar once the page scrolls.

`ModuleSidebar.collapse.browser.test.tsx` checks the places, the icon and
tooltip ink, the tooltip, the names and the motion in Chromium; the
`cire-checklist-starter` end-to-end flow checks the toggle, the stored choice
across a reload, a locked card opened and closed from the narrow rail and the rail
sticking below the real top bar.

### The bar at the foot, on a phone

Below `@2xl/shell` the rail gives way to a bar fixed to the foot of the screen,
where a thumb rests, and a menu that rises from it. A phone held sideways has the
icon rail instead. A helper's bar holds the one
tab a helper may open and no More (§7, The run sheet). Each choice, and what it
was weighed against:

- **Four modules and More, not all eleven.** Overview, Guests, Events and
  Invite: none has a tier lock (Settings, the fifth with none, opens less
  often), so the bar never holds an offer, and the
  four a host opens week to week. A fifth of a 390px screen is 78px, room for
  an icon over one short word and nothing more; eleven would be a strip that
  scrolls, which is the treatment the bar replaced.
- **More names where the host is.** When the open module is not one of the
  four, More wears that module's icon and name in `--gold-ink`, so the bar
  still says where the host is without opening anything. Its accessible name
  starts with the word it shows: "More, open wedding navigation", or
  "Budget, open wedding navigation" (WCAG 2.5.3). The open tab's word is
  semibold as well as `--gold-ink`, so the mark is not colour alone (WCAG
  1.4.1); the open tile's is too.
- **The menu is a grid that fits one screen.** Every module, the bar's four
  included, as a tile: icon over name, four to a row, at the field corner,
  with the menus' 10% gold wash behind the open one. The tiles fall into the
  rail's groups, each one row under its head (`Eyebrow`, `muted`, an `h3`
  under the menu's title): Overview, Events and Settings, then Plan, then
  People. Settings joins the first row rather than taking a row of its own
  under a rule, as it does on the rail: a fourth row ran the menu past a
  320×568 screen. At 320px "Run sheet" breaks onto two lines and its row
  grows; `ModuleSidebar.collapse.browser.test.tsx` holds one row to a group
  and every tile on screen at 320×568 and 375×667. The
  hint each rail row carries is left out: with it, eleven rows ran past a
  phone's height and the list scrolled. A locked tile is dimmer, carries a lock
  in its corner, and opens its card above it, as a locked rail row does.
- **It rises from the bar, and drags back down.** `@shared/ui`'s `Dialog`
  with `presentation="bottom"`, the shared sheet at every width: this menu
  mounts only below the shell's rail breakpoint, a container the window's `md`
  cannot see, so it takes the sheet that does not ask the window (the owner's
  choice, englishstreetventures/osn#2584). It slides on the shared sheet's
  pace and curve, `--ui-ease-sheet`, and its title row is the handle a drag
  closes it by, past a quarter of its height or on a flick. Focus trap,
  Escape and scroll lock come from the library; focus goes back to More on
  close, or to the rail's open module when the shell has widened past the
  breakpoint with the menu open and More has gone with the bar.
- **It wears the shared dialog's own look, three places where that differs
  from the portal's** (each the default taken on
  englishstreetventures/osn#2584, open to the owner):
  - its title is `DialogTitle`'s: the working face at the contract's title
    weight, not the portal's Cormorant light heading, since a class on it
    would restyle a shared part;
  - it moves on the shared sheet's clock, `--ui-dur-slow` (320ms) up and
    `--ui-dur-base` (200ms) down on `--ui-ease-sheet`, not on cire's input
    ladder, which the portal does not map onto those tokens;
  - its ground is `--surface` with the contract's shadow, as `Modal`'s is
    when flush with an edge, not the raised surface §2 gives a menu, so an
    idle tile is the raised surface, to stand off it by its fill as well as
    its hairline.
- **Its code is a chunk of its own.** `MenuSheet` is a dynamic import the bar
  renders only once its probe has reported, so a phone fetches it as the bar
  mounts and a desk never does.
- **The bar is portalled to `<body>`.** A `fixed` element inside a
  `container-type` box pins to that box, not the screen. A 1px probe that the
  shell's container query hides tells the sidebar which side of the breakpoint
  it is on; the bar mounts only below it, and widening the shell past it closes
  an open menu.
- **What else stands at the foot stands on the bar.** While the bar shows, the
  sidebar sets `data-tab-bar` on `<html>`, and `--foot-h` becomes the bar's
  height plus the safe-area inset under it (0 otherwise). The inset is 0
  today: `index.astro`'s viewport meta has no `viewport-fit=cover`, so the
  browser keeps the page clear of the home indicator itself. The guests
  editor's save bar, the bar of a WithJoy file's preview, an open event's Save
  under its card, the invite builder's save bar (the owner's choice, 2026-12-24)
  and narrow preview, and the toasts sit at `bottom: var(--foot-h)`; the shell
  pads its own foot by the same amount, so a view's last row scrolls clear of
  it.
- **A bar fixed to the foot starts where the sidebar ends** (the owner's
  choice, 2026-12-30: "Start at the sidebar's edge"). The guests editor's save
  bar and the bar of a WithJoy file's preview run from the sidebar's edge to the
  window's, and follow the sidebar as it folds and opens. No row of the sidebar
  lies under them, and the sidebar does not move as they come and go. Where
  there is no sidebar they run the whole width of the window.
- **Toasts stand above a save bar.** While a save bar sticks, `saveBarHeight`
  writes `--toast-lift` on the root, the distance from the foot up to the bar's
  top edge, and the toasts add it to `--foot-h`. In a side column the distance
  counts the gap under the column too. So a toast never covers a Save button
  (`unsaved-bar.toast.browser.test.tsx`).
- **Sentence case.** The bar's words show as written, as the rail's rows and
  the menu's tiles do; at `text-ui-xs` in a 78px cell a tracked uppercase word
  would not fit.

`ModuleSidebar.dom.test.tsx` checks the bar's four and More, and More naming an
open module the bar lacks; `ModuleSidebar.collapse.browser.test.tsx` and
`ModuleSidebar.contrast.browser.test.tsx` check the menu's tiles, their words
and their ink on a phone in Chromium.

---

## 6. Theme preference

Three states, not two: `system`, `dark`, `light` (`@cire/ui/lib/theme`'s
`createPreferences`, made once under this portal's keys in
`src/lib/preferences.ts`).

Collapsing "system" into "dark" would silently convert a host who follows their
OS into a host pinned to dark, the moment they opened the menu to look at it.

A theme chosen in the account menu cross-fades the page (§4): the menu passes
`{ fade: true }` to `setThemePreference`, and nothing else does. Every other
change of theme applies at once: the command palette's theme row, a keyboard
action that should not wait on a fade; the boot script's, before first paint;
and the OS's while a host is on "system", which nobody in the page chose.

`src/lib/preference-keys.ts` holds the storage keys and the boot script
(`@cire/ui/lib/theme-boot`'s `themeBootScript`, over `cire.host.theme`),
inlined in `<head>` before the stylesheet on every page. It has to run before first paint — a host
who chose light and gets one frame of dark has been flashbanged in the other
direction, which is the whole thing the light ramp was tuned to avoid. It is its
own module, importing only the import-free `theme-boot`, so that `.astro`
frontmatter can import it without dragging SolidJS and a module-scope signal
graph into Astro's server bundle.

Every failure in it resolves to a theme rather than an exception: `localStorage`
throws outright in some private-browsing modes, and a browser with no `matchMedia`
is given the house dark.

---

## 7. Components

The parts every module is built from come from two packages: `@shared/ui`
(`shared/ui/src/ui/`) and, for `AvailabilityCalendar`, `AvailabilityMark`, `Button`, `Card`, `Combobox`, `Disclosure`, `EnquiryDetails`, `Eyebrow`, `FileInput`, `InstantBadge`, `LateIn`, `Loading`, `MessageThread`, `Note`, `PersonAvatar`, `PhotoBox`, `ReorderControls`, `RequireAuth`, `SegmentedTabs`, `SessionOutage`, `SignInCard`, `SignInPanel`, `Skeleton`, `SkeletonOutline` and `Wordmark`, `@cire/ui`
(`cire/ui/src/`).
This package holds no copy of either. They are class-mapping components: they
own a look and its variants, and almost no behaviour. A part that grows real
behaviour takes its own file with it.

There is no `clsx`, no `tailwind-merge` and no `cva` in this package or in
`@cire/ui`. Classes are plain template literals, because Tailwind's scanner reads
source as text and a class that is computed at runtime emits no CSS at all —
silently. Composition is by variant map, and the caller's own `class` is
appended last. A part's own classes are `base:`-prefixed, which gives them no
specificity, so a caller's plain utility — `w-full`, `self-start`, a `rounded-*`
— wins over the part's.

| Part                                                            | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`, `buttonClass`, `proseLinkClass`                       | Twenty variants in four groups. **Boxed actions**, eleven: `primary` (filled — the commit, gold: `--ui-accent` with `--on-gold`), `cta` (outlined, filled on hover — the guest site's call to action), `outline` (a gold word in a 40% gold edge; under the pointer the edge turns full gold and nothing fills, so the word keeps its 4.5:1 on the page and every card — `@cire/ui` `tests/outline.browser.test.tsx`), `quiet` (a hairline and the secondary ink; it holds its hover look while what it opens is open, `aria-expanded`; at `icon`, a row's icon action), `bar` (the portals' bar icon button and the top bar's ⌘K: `quiet`'s rest; under the pointer the ground lifts to the surface at 60%, the body ink and a gold edge; open, `aria-expanded`, the raised surface in the body ink and its hairline, which the pointer does not move; hover and open on `--dur-fast` with `ease-out`, the outline never transitioned; §4 One pill language), `quietDanger` (red only on hover), `choice` (one of several, marked by `aria-pressed` or `aria-checked` with a `--gold-mark` edge, accent ink and a 2px 60% ring of the same gold, so the mark is more than colour; under the pointer an unchosen one goes halfway, its edge and ink a mix of rest and chosen and a 1px 30% ring, so chosen and hovered differ by the ring's width and not by gold alone; its hover moves on `--dur-fast` and its choosing on `--dur-base`, §4 One motion rule; locked with `aria-disabled` it keeps its look and stops answering the pointer, while `disabled` still fades it; the guest site's one of several, and a swatch's in the portals — a section's tone, a registry picture — whose own fill is what is chosen), `toggle` (a pill that is on or off, `aria-pressed`, alone rather than one of several: `quiet`'s rest; pressed, the `--brand-wash` ground over the pill ground (drawn as an inset shadow, so it moves with the rest), a `--brand-ink` edge and the body ink, a mark that is more than colour for the ground and the edge change together, and a pressed one does not move under the pointer; where an app sets no brand tokens the edge is the accent ink and there is no wash; the household's "Seat 2 together" in Not seated, §Seat guests; its colours and its wash move together on `--dur-fast`), `glass` (the portals' one of several: the glass track's look at rest, a strip choice's halfway hover, chosen the strip's glass in readable gold at medium weight, the rest at normal weight with each word's width held at medium (`GLASS_WORD`, the strip's own) — the cue that is not colour, as a strip's; on `choice`'s two clocks; `lib/glass.ts`'s `GLASS_CHOICE`), `dashed` (an empty slot), `danger` (the confirm that destroys). **The ground:** every boxed pill but `primary` sits on `--pill-ground`, the glass track's ground (§4, One pill language). **Blocks**, two: `tile` (the whole block is the control) and `field` (a trigger shaped like the field it stands in for). **Sheet chrome**, two: `chip`, and `round`, a glyph on the opaque surface disc with no edge, muted ink brightening on hover, its focus ring on the disc, 1px inside the edge, at 28px (`sm`), 32px (`md`, `icon`), 44px (`lg`, its × on the `lg` text step) or `touch`: 32px, and a fixed 44px in a window under 40rem or under a finger. **Borderless**, five: `link`, `subtle`, `touchLink`, `bare`, `bareDanger`. Seven sizes, one of them (`touch`) `round`'s alone: `sm` (28px here, `--pill-sm-height`), `md` (38px), `lg`, `form` (34px, beside a form field, md's type), `swatch` (a frame round a picture) and `icon` (a 28px circle on a boxed variant, at least 24px square on a borderless one). **Corners:** the actions take `rounded-ui-control`, a pill; `tile`, `field` and the `swatch` size take `rounded-ui-field`, 14px; `chip` and `round` take the `pill` step, so they stay round side by side whatever `control` is. The borderless five take `control` as well, which only their focus ring shows. **Press:** every variant scales to 0.97 while a pointer, Space or Enter holds it, and none while `disabled`, `aria-disabled`, `aria-busy` or under reduced motion (§4, A press). **Labels** show as written — sentence case, normal tracking, `font-medium` on a boxed size (below). `type="button"` is set **before** the spread, so a toolbar control inside a settings form does not submit it, and a caller who means `submit` can still say so; `aria-disabled` swallows the click as well as announcing it. `buttonClass` gives an `<a>`, or the `<button>` a menu's trigger draws, the same classes. A `tile` that holds a sentence or a name rather than a label — a getting-started step, a wedding in the wedding list — adds `whitespace-normal`, and `justify-start` where it is a row, since the base holds a label to one centred line. **A link inside a sentence** is not a `Button`: `proseLinkClass({ tone })` gives its `<a>` an underline at rest at 2px, no type size or weight of its own (the sentence's), wrapping with the words round it, `Button`'s focus ring, and one of three inks — `accent`, readable gold, the default and the tone inside a tinted `Notice` too, and the rail footer's "Upgrade" (a `<button type="button">` ending the plan's line, §The rail's sections and footer); `muted`, the secondary ink, brightening to the body ink on hover; `danger`, the error ink, for the one action that ends a line of error words (the guest editor's "Fix N errors", a `<button type="button">`; "The stuck stack" below). A link that stands alone is a pill, not this (`wiki/shared/component-library.md` §cire's `Button`): in the portal it is `LinkPill` (`src/components/LinkPill.tsx`), `outline` at `sm`, 28px, the pill height of the actions and filters beside it. A link that takes the place of a button in a row of `md` actions — "Open your Stripe Dashboard" beside "Check again" in the registry settings — is an `<a>` with `buttonClass({ variant: "outline" })` at the row's size instead, new tab and hidden "(opens in a new tab)" as a `LinkPill`'s, so it matches the buttons it stands among. A destination a host knows by its mark — a vendor's Website and Instagram, an event's Maps and Pinterest — leads with that mark at 14px; in a row narrower than 14rem (`LINK_PILL_ROW`, a container query) its word becomes hidden text and the pill a 28px circle, so the name stays whole, and the word is the pill's `title`, so the circle names itself under the pointer too. "Link" and "Preview live" keep their words at every width. Every portal pill leads away from the portal — a vendor's site, a map, a shop, the live invite — so it opens a new tab and says so in hidden text, "(opens in a new tab)"; an address that is not `http:` or `https:` draws no pill at all. Hidden words after a visible word name what it leads to ("Link to the shop page for Napkins", "Maps for Reception"), so the name starts with the word on the pill and a page with several of one word tells them apart. The portal's only `round` buttons turn a vendor's photos (§7, A vendor's photos and packages); its bar's icon buttons are `bar` at `icon` (§4, One pill language), the reply key among them (§A badge that explains itself). |
| `Card`, `cardClass`, `cardBoxClass`, `CardCta`, `CardCtaButton` | The raised surface at the 16px card corner, plus its furnishings: the "go to the module" line at the foot, and that line as a button for a card that is not itself the control. A card's label is `Eyebrow`. `cardClass` is exported so a surface that has to be an `<a>` or a `<button>` gets the same look without wrapping. `cardBoxClass` is the box alone — corner, border and fill, no padding or layout — for a part that pads its own pieces, as `Disclosure` does; its `nested` option takes the 6px step. Three options, each defaulting to the card every module drew before the others existed (`md`, `wash`, `default`): **`padding`** `sm` 16px (a filter bar, a small card in a list), `md` 20px, `snug` (`md` that closes up, padding and gap, in a panel under 56rem: the Overview's cards), `lg` 24px (a panel that holds a whole form), `xl` 32px (the sign-in card); **`fill`** `wash` (the surface at 30%, so a grid of cards reads as one layer), `well` (the sunk surface, for a box holding something already on the page — on the guest and marketing sites the sunk surface is the page ground, so there a well shows its border alone), `opaque` (the surface, for a card nothing behind may show through) and `none` (for a card set on something that already has a ground); **`tone`**, the border alone: `default` the hairline, `accent` the gold rule, `danger` the red one, for the card that holds an action nobody can undo. The steps are `@shared/ui` `Card`'s plus `snug` and `xl`, and its `muted` is the `well` here. The `interactive` option adds the hover treatment — which is a promise that the whole rectangle is clickable, so a card that is not a control must not wear it. It is `cardClass`'s alone, since `Card` is a `<div>`, and it goes only with the wash fill and a tone other than `danger`: the hover lifts the wash and turns the border gold, which no other fill has a step for, and a danger card holds a control rather than being one. The type refuses the rest, whether `interactive` is written `true` or passed as a `boolean`. **Every bordered, padded block on the page draws its box from these**, at a step: the full-width panels (settings, the gift-list settings, the code style, a new wedding, the invite builder) `lg`; the filter bars, a table's add form (`FIELD_BAR_CLASS` in `src/lib/form-field.ts`) and the small cards in a list `sm`; the import's diff preview `sm` on the `well`; a row with no ground of its own (a deleted wedding, a design or an envelope to choose) `sm` on `none`; the getting-started guide `lg` with the `accent` tone; the danger zone the `danger` tone on `none`; the sign-in card `xl` on `opaque`. A state that recolours a card keeps its own plain class beside the card's — a design that is chosen, a co-host who owns the wedding, a table a guest is dragged over — and wins over the card's `base:` default. One card is drawn by hand: the guest editor's household card, whose stuck head sits flush with its top edge, which no padding step leaves.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Disclosure`                                                    | A native `<details>`: a summary row, a marker that turns as it opens, and the opening, a growth and a fade (§4). Two tones. **`card`**, the default: `cardBoxClass({ fill: "well" })` — Card's border, the 16px corner and the sunk fill — with the padding on the summary row (`px-4 py-3`, so the whole row is the click target) and the body (`px-4 pb-4`), not on the box; `nested` gives the 6px step for one set inside another box. Its summary is the body face at the `base` step, and its marker a leading `›` that turns 90°. **`rule`**: a hairline under the row, no fill and no corner, the summary in the display face at the `lg` step with `leading-ui-tight`, and a trailing `+` that turns 45° into ×; the body is `pb-5`. The owner chose the fill, both markers and their ink (englishstreetventures/osn#1834): the marker is `--ui-accent-ink` in both, `aria-hidden`, at the summary's own size, and turns on `--dur-fast` with the house easing, keyed to its own `<details>` (`details[open] > summary > marker`) so a closed disclosure inside an open one stays closed. The summary has no hover colour and no corner of its own; its focus ring is the square one. The body is a column with Card's 12px gap. `open` sets whether it starts open; `onToggle` reports every new state, a script's change and the mount included, so a count of whether the reader touched it listens to `onSummaryClick`. A caller's `class` places it and does not restyle it; a treatment one app owns, such as `attention-glow`, goes on a wrapper. An Astro page renders it to static HTML.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `Eyebrow`, `eyebrowClass`                                       | The small-caps label that leads a section, a card or a group of fields: one size (`xs`), one letter-spacing (`widest`, 0.16em) and two tones — `accent` in readable gold (`--ui-accent-ink`), the default, and `muted` in the secondary ink. The owner chose the spacing and both inks (englishstreetventures/osn#1833). It sets no weight, so on a guest's invite it follows the couple's body weight. `as` renders it as `p` (the default), `span`, `h2`, `h3`, `legend` or `dt`; `eyebrowClass` gives the same classes to anything else. A table head is not an eyebrow — it is `Th` — and the invite preview, which re-declares the couple's palette on a wrapper below the root, draws its own. Every label that leads a section, a card, a fieldset or a group of fields in the portal is `Eyebrow`, and an `.astro` page's (the sign-in page) is `eyebrowClass`. A quiet label — a budget figure's, a checklist bucket's, a command palette group's — takes `muted`, and so does a group's head inside a module: the run sheet's day (`as="h3"`) and each seating group, "Not seated" and every table (the owner's choice; a table's name a host typed shows in its small caps). A heading over a section is the display face light, `SectionIntro`'s, Security's included, and no eyebrow repeats it (§3, "An eyebrow over a heading says what the screen does not").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `FileInput`                                                     | A native file input whose button is `Button`'s `quiet` pill at `form`, the 34px form-field height, on the portals' pill ground (`FILE_BUTTON`, held to `quiet` and `form` by a test), the file name beside it in body ink at the small step, the house focus outline on the input and the whole picker at 40% when disabled. A picker with no visible label takes an `aria-label`. Its button's word is the browser's own ("Choose File" in Chromium). The portal's four pickers are `FileInput`: the guest-list spreadsheet, invite pictures (named by `aria-label`, its row's Crop, Phone crop and Remove at 34px), gift pictures and event pictures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `InstantBadge`                                                  | "Applies immediately", an outlined `Chip` beside the name of a control whose change is saved as it is made, on a page whose other changes wait for a save: the invite builder's photos and questions, and the vendor portal's Photos. A `tag` under 12rem (§5, The narrow frame).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `Loading`                                                       | "This is on its way": one pulsing small-caps line with `role="status"`, for work the person started: a download in flight (Settings → Export) or a removal in rounds. Content on its way is `PanelLoading` or `HollowWait` instead, with no visible words (§4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `PhotoBox`, `StillPhotoBox`                                     | A vendor's photo in a 4:3 box at 6px that holds its room, the ink at 5% until the photo is in; with no photo, the letter's plate (§7, A vendor's photos and packages).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ReorderControls`, `StillGrip`, `reorderRowClass`               | The start of a row that can be moved: a grip to drag or move with the arrow keys, and two hidden move buttons a screen reader finds. `reorderRowClass` is the row's look, 6px, the surface at 10% in a hairline: at rest, lifted, and gliding aside (§4, `--dur-base`). Seating's "Arrange tables" draws the grip on a row of its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Skeleton`                                                      | A loading placeholder: one `aria-hidden` block with no role and no words, pulsing with `Loading`. `standsFor` picks the corner and the fill (§4, Skeletons): `card`, the default, `row`, `field` or `pill`; the caller's `class` carries the height, the width and the place, and no other prop reaches it. The region that holds the placeholders and the content that replaces them carries `aria-busy` while it loads, never one that holds a heading, a form, a live region or a control a reader can reach (an outline's are `inert` and `aria-hidden`), and is hidden when a failed read leaves it empty (`empty:hidden`), so it adds no gap. In the RSVP view bar, a divider stands before the event strip's placeholder, where the loaded strip's does.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `SkeletonOutline`                                               | A loading placeholder that is the real row drawn hollow (§4, Hollow rows): the view renders its own markup from a typed sample inside it. `aria-hidden` and `inert`, so nothing inside is read, focused or pressed; the region that holds it and what replaces it carries `aria-busy`, and an outline lent to the view bar, outside that region, needs none. It renders in the browser only (`client:only`). It takes no `class`: its children bring their own layout. A part of the row that is a disc or a chip takes `data-skeleton="block"`, a button drawn as words `data-skeleton="text"`. Its children are a still picture: a part that changes inside them after it mounts is not redrawn, so a layout that changes renders a new outline.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `EnquiryDetails`, `EnquiryDetailsBox`                           | What a couple chose to send with an enquiry, the same in the composer, in both threads and, as words, in the email: a `dl` with a muted `Eyebrow` for each label in the first column and its values in body ink at the base step in the second, wrapping anywhere. It draws nothing for a detail left out, and nothing at all when there are none. `EnquiryDetailsBox` sets it in the sunk box (`cardBoxClass({ fill: "well", nested })`, `px-4 py-3`), at 16px on a page and the nested 6px inside a sheet or a dialog, under a gold `Eyebrow` `h3`, with room for a line beneath (§An enquiry thread).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `MessageThread`                                                 | An enquiry thread, the same in both portals: the messages oldest first in segments, each opened by a centred time line, and the reply box under them (§An enquiry thread). Your words on a 20% gold wash, theirs on half the surface inside a hairline, both at the 16px corner, `px-4 py-2.5`, the base step in full ink, 3/4 of the column wide.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `Note`                                                          | Cire's standing note: `Notice`'s `accent` tone led by a ✦, drawn as `Notice`'s circled icons are (inline, `aria-hidden`, in the tone's readable gold, sized from the text step) with "Note" read in its place; `sm` unless a size is asked for. **Placed only where the owner asks for one** (englishstreetventures/osn#1868: "I'll let you know when to use a cire note"); a standing note anywhere else is `Notice`'s unmarked `accent`. Not on the marketing site, whose readable gold is its metal gold, and not inside the invite preview, which re-declares the couple's palette below the root; `tests/styles/notice-contrast.browser.test.tsx` holds it and every `Notice` tone at 4.5:1 on the page, the card's three fills, the raised surface and the run sheet's coming-up row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `SegmentedTabs`, `GLASS_FILL`                                   | Every segmented control in the portals: one 28px glass track (`h-7`; in a bar, the steps in §5; the surface at 30% inside a 1px hairline, 2px padding) holding 22px choices, and one frosted highlight — the raised surface at 55% under the accent at 14%, a lit inner edge (`--glass-edge`, white 10% dark and 70% light), an outer ring (`--glass-ring`: the hairline at 0.5px in dark; in light `--gold-ink` at 80% and 1px, the owner's choice on #2371 ("C: gold-ink at 80%"), which sets the glass 3.81:1 apart from its track on the page and a little more on a card, where the pale glass under a gold word could not differ from a pale track by more than about 1.2:1 — englishstreetventures/osn#2356, `tests/styles/glass-contrast.browser.test.tsx`), `--inner-lip` and `--elev-1` — that glides to the chosen one on `--dur-slow`, its place on `--ease-glide` and its size on `--ease-out` so it never grows past the choice (`createSlidingPill`, §4; the move is the owner's choice, #2164), and jumps for a reader who turned motion down. Labels in sentence case at normal tracking, `text-ui-xs`, idle in the secondary ink, chosen in the readable gold at medium weight (the cue that is not colour, the owner's choice on #1845); under the pointer an unchosen one goes halfway. A hover's colours move on `--dur-fast` with `--ease-out`, a choice being made on `--dur-base` with `--ease-in-out` (§4, One motion rule). A choice may lead with its icon, carry a count or a "New" after its word, and go icon-only below its call site's width, its label then its name and its `data-tip` — the whole strip, or one choice beside others that keep their words. Three meanings: `tabs` (a tablist, manual activation: the arrows, Home and End move focus and Enter or Space chooses), `radio` (a radiogroup with one tab stop, the checked radio, whose arrows move and choose, wrapping, and whose choice the call site may refuse) and `current` (buttons, `aria-current="page"`). `scroll` lets a strip scroll sideways inside 4px of room for the ring, revealing a choice without moving the page. Where the portal draws it: a module's views (`ModuleShell`), the Edit modes (`EditWorkspace`), the events of the RSVPs, Questions and Answers pages (`EventStrip`, `scroll`), the RSVP page's reply filter (`radio`, `scroll`, §Chips), the invite builder's sections under Content, and the vendor portal's two views. `GLASS_FILL` (`@cire/ui/lib/glass`) is the glass without its place, for a lone glass pill: the invite builder's place on a phone, and the round chevron beside it, which wears the same ring in light because the two are one button.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Wordmark`, `WordmarkPlaceholder`                               | The top bar's way home: the brand's monogram, and beside it from a 42rem frame up the "CIRE / WEDDINGS" lettering. Below that width, where the bar drops to 56px, the monogram stands alone. A button named by its label alone ("Cire — all weddings"). Both drawings are `--ui-ink`, at rest and under the pointer: the monogram 40px high, the lettering 24px, 5px apart as the brand sheet spaces them, in a 6px box that takes the surface at 60% under the pointer. The lettering is 0.6 of the monogram's height where the brand sheet has 0.5, since at half "WEDDINGS" stands 5px tall. The box is 44px high, so its ring stays inside the phone's 56px bar. `Button`'s own ring; the box pulls 4px left and none right, so the ring clears the divider by 4px. Only the wash fades, on `--dur-fast`. `WordmarkPlaceholder` is the same box and drawings with nothing to press, which `index.astro`'s boot bar renders to HTML, so the island's swap moves nothing. The artwork is outlines, never a font, in `cire/ui/src/brand/`: the designer's final Icon and lettering, which its README says how to replace.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `SignInCard`, `SignInPanel`, `signInCardClass`                  | The login page, the same on both portals but for the portal's name: "Cire · Host portal" over a roman "Sign in", and the opaque `xl` card with its top edge lit by `--inner-lip`, at a 30rem measure set at the top of the page so the header never moves while the island fills the card. The panel: copy at the small step, one large pill, a danger `Notice` for a declined, failed or unavailable sign-in; after the press "Connecting to musubi…" at full strength, a second press ignored and announced, and the button back after a back-forward restore or ten seconds. It resumes on `?returnTo` only when it is a same-origin path. The card, the measure, the type, the label and the pending state are the owner's choices.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `RequireAuth`, `SessionOutage`                                  | What stands in for a portal until its session is known, the same on both portals but for the frame and what waits in it: the page the address names, drawn hollow, while it asks (`PortalOutline` here, §4, Hollow rows), and `SessionOutage` when the session could not be read. That is never a trip to sign-in, since the person may well be signed in. It is one `Notice` at `md` and the prose measure: a line saying why, ending in "Try again", a `NoticeAction`, one press from the sentence it answers. No connection and a server fault are `danger`; a rate limit is `warn`, "Too many tries for now. Wait a minute, then try again." While it checks, the notice and its words stay and the action reads "Checking…" at full strength; a second press does nothing. **Nothing moves**: the action holds the width of "Checking…" at rest, so the longer word never drops to the next line, and it keeps its focus. A check that fails draws the words afresh in the same live region, so the same failure twice is read out twice. It arrives at once, as every `Notice` does. **This portal never says it is loading** (the owner's rule): `PortalOutline` draws the page the address names hollow, unseen for the first 300ms of a load (`late-in`, `@cire/ui/late-in.css`), and goes on until the weddings answer too, on one clock. An outage is never held back. Each portal passes its own `<main>` (`page-frame py-10` here; in the vendor portal the dashboard's own, and `py-16` for an outage) and its own redirect. `@cire/ui` `tests/session-outage.browser.test.tsx` holds the action's place at 43 widths, every word at 4.5:1 and the focus ring at 3:1; `tests/components/session-outage.browser.test.tsx` draws each reason in the portal at 320 and 1280px, light and dark, at rest, hovered, focused and checking, in `e2e-artifacts/cire-session-outage/host/`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `PersonAvatar`, `avatarTriggerClass`                            | A person's photo, drawn only from an https URL with no `Referer`, with a page-wide set of URLs that failed. `blank`, a face in a stack or a list: the empty avatar (§Who holds a task), with `ring` for the stack's 2px band in the page's colour outside the circle. `initial`, an account's circle: a hairline with no fill of its own, photo or letter, the letter as §3 sets it. `avatarTriggerClass` is the 36px button the account menu opens from: the portals' pill ground (`--pill-ground`) and `Button`'s ring; the avatar's edge turns `--gold-dim` under its pointer. The fill is the trigger's because the guest site's account card lays no ground under a gold word.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `Chip`                                                          | A state in a pill, in one of five tones — `neutral`, `success`, `pending`, `accent`, `danger`. Two variants: **`filled`**, a light tint (8% of the tone, 10% for `danger`, the surface at 60% for `neutral`) so a word clears 4.5:1 on the light ramp, and **`outline`**, a 1px border at 40% of the tone (the hairline for `neutral`) with no ground, at the filled chip's height (the owner's choice). Two treatments: **`caps`**, a status word in small caps at `tracking-ui-wider`, and **`tag`**, a label as written — sentence case, normal tracking, `px-2`. Every chip is a pill. An outline or a tag may lead with a dot or an icon, 6px from its word. It takes an `id`, `aria-describedby`, `data-*` and `role="status"` and nothing else: no handler, no `title` (a chip that needs explaining sits in `Tooltip`), nothing that hides its word. A `danger` chip with no `variant` is outlined, the owner's look for an ended state; filled, it reads 4.94:1 on the light page. `tests/styles/chip-contrast.browser.test.tsx` holds every tone and variant at 4.5:1 on the page and a card, and the flags' tones on the run sheet's coming-up row, in both themes. An enquiry's status wears the vendor portal's tones — open `pending`, quoted `accent`, closed `neutral` — so an enquiry reads alike from both ends. Where the portal draws it: outlined small caps for a badge — the top bar's role (in a `Tooltip`), the module rail's plan on a locked row (`neutral`), a co-host's role (filled for the owner, outlined for the rest, in a `TipNote`), "Connected", "New" on an unsaved household, an invite section's state (`role="status"`, with a dot) and "Applies immediately", a seated guest's reply (Declined and Invite withdrawn `danger`, Maybe `accent`, No reply `neutral`), a change's status in the change history (Applied `accent`; Preview only, Reverted and one a later revert undid `neutral`); filled small caps in `neutral` for "Enquired" on a listing in Browse; tags for a vendor's or a gift's category, "Cash fund" and a gift's status (one that has ended — "No longer coming", "Refunded", "Payment disputed", "Didn't go through" — outlined in `danger`); the run sheet's flags (§The run sheet).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Notice`                                                        | Five tones at three sizes. `danger`, `warn` and `success` each lead with a circled icon of a different shape — a cross, an exclamation mark, a tick — in the tone's ink, sized from the text step and held to the first line, plus a hidden word ("Error", "Warning", "Success"); the owner chose the icons over text glyphs (englishstreetventures/osn#1835). `info` is unmarked, because nothing has happened; so is `accent`, the gold standing note (`Note` is the same note led by a ✦) — its border at 40% of the gold, a 5% tint, readable gold ink (`--gold-ink`). **`md`**, the default, is the box at the 6px step (`p-4`, `text-ui-base`); **`sm`** the same box compact (`px-3 py-2`, `text-ui-sm`), for a note beside a control or in a sidebar; **`inline`** no box at all — the icon, the word and the text at `text-ui-sm` in the tone's ink — for the error line under a field. A box takes `fill="none"` to keep its border and ink and drop its tint, so the words sit on the ground beneath; the inline line has no box and takes no `fill`. Every size is a `<div>`, so a notice never sits inside a `<p>` or a `<label>`, and an inline line about a field is named by the field's `aria-describedby`. It takes an `id`, `aria-describedby`, `data-*` and a layout `class` and nothing else, so no call site can hide its words or pass it a handler. `alert` opts into `role="alert"` and is for a note that appeared **in answer to something** — a standing note that was on screen before the host arrived has nothing to interrupt anyone about.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `EmptyState`                                                    | A title, an optional line of prose, and the one thing to do about it, in a dashed box at the 6px step.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Combobox`                                                      | One choice from a list that narrows as you type: the shared field, over the accent menu (§7, A city; The country, and the currency). Rows are 44px on a phone or under a coarse pointer, and in a contrast theme the lit row has an outline.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Field`, `Fieldset`, `Input`, `Select`, `Textarea`              | A small-caps label, the control, a hint and the errors, wired together by id. The controls take the 14px field corner. An `Input` and a `Select` are 36px at `md` and 28px at `sm`; the shared control also has `form` and `form-compact` at 34px and `touch` for a guest's field, and a `Select` draws its own chevron, 12px in on a wide box and 10px on a narrow one. A form field is `form` or `form-compact`, 34px; a filter is `sm`, 28px (§4, One form-field height).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Meter`, `meterPct`                                             | A thin bar. Scaled by transform rather than resized — see the file. `meterPct` clamps at both ends and reads a zero or missing maximum as empty, not as a division by zero.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `Stat`                                                          | A figure, then what it is, then an optional hint. Its figure is the working face, light, tabular (a figure is never Cormorant, §3), at `md` (`text-ui-xl`) or `lg` (`text-ui-2xl`). The overview's briefing draws its two figures with it at `lg`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `Table`, `Th`, `Td`                                             | Every table in the portal as one set of parts, in a hairline frame at the 6px step. By default the wrapper scrolls so the page never does, and it is a named, focusable `<section>` so the columns past the right edge are reachable without a mouse; `label` is required. `scroll="page"` clips instead and lets the page scroll, for a table whose head row sticks under the stuck stack (§A table that scrolls with the page). `frame="none"` drops the border for a table inside something that draws its edge. `Th` and `Td` take `pin` for a head row or first column held in view; `Th srOnly` keeps a head for assistive technology under a visible copy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `DropdownMenu` (`variant="accent"`)                             | Every portal menu: the account menu, the wedding switcher, a guest's seat menu, the narrow household list's one menu (`DropdownMenuHandle`), the Answers page's downloads, the invite builder's phone menu and an enquiry message's info (`@cire/ui`'s `MessageThread`). The panel on `--surface-raised` at the 10px corner, `p-1.5`, `--elev-2`, popping open from the corner facing its trigger at `--dur-fast` with no exit; rows `px-3 py-2 text-ui-sm` at the 6px corner in full ink, the highlighted one a 10% gold wash with readable gold; a 2px inset keyboard ring (inset because a scrolling panel clips one drawn outside); a group's label an eyebrow in the secondary ink (gold marks state only); a chosen radio or a checked row a trailing check in readable gold; the haptics row the shared `Switch`'s track and thumb (`indicator="switch"`); a link row a real `<a>` (`as="a"`) that adds `noopener noreferrer` to a new tab; the account menu ends on the build's version ("Version 0123456", or "Version local"), a line, not a row, in the secondary ink at the `xs` step, under a rule. A trigger with a look of its own — the avatar, the wedding's name, a seat's "Seat" or "Move", the phone's place pill — is a plain button the trigger draws through `render`, since the trigger takes layout classes only. The guest site's `LinkMenu` draws no house menu and takes its panel and 44px rows from `MENU_TOUCH`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `Popover` (`variant="accent"`)                                  | Every portal popover: the date and colour pickers, a task's time popover and the notes field's `@` list, the rail's locked-module card, the RSVP table's reply key, the guest editor's cut-short event name, an RSVP's dietary picker and a seating chair's menu (§Seat guests). The panel on `--surface-raised` at the 10px corner inside a hairline, on `--elev-2`, in the text of where it is written (the two panels that read at the `sm` step, the event name and the dietary picker, set `text-ui-sm wrap-break-word` themselves); `p-3` (`padding="loose"`), or flush (`padding="none"`) for a task's time popover, which pads its own sections. Each brings its own motion: `motion="menu-pop"`, `motion="droplet-popover"` on a task's time, or none (`motion=""`) for the `@` list, which opens on a keystroke. A trigger or a title with a look of its own is a small local component the part draws through `render`, since the part takes layout classes only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

**Labels.** A button's or a link's label is written in sentence case in the
source — "Preview invite", "Save reply", "Open the guest list" — and shows as
written: no `uppercase`, normal tracking, `font-medium` on a boxed `Button` and
regular weight on a borderless one. A label that is a name keeps its capitals.
Small caps, `uppercase` with wide tracking, stay on what is not a button or link
label: eyebrows (`Eyebrow`, the module rail's group heads among them), field
labels and legends, table heads, badges, status words, key hints, and the rail
tooltip's title. The module rail's rows are nav labels, so they show as
written, in sentence case (englishstreetventures/osn#2944). A segmented control's
choices are labels on a control, so they show as written (`SegmentedTabs`,
sentence case). The eyebrows share a
part, and so do the badges, which are `Chip` in small caps (the `Chip` row above). The others keep their own small caps, because each is another
kind with its own size and ink: the table heads (`Th`, and the guest editor's
`STRIP_HEAD`), the "New" reply mark
(§A badge that explains itself), the status words ("Current" and "Locked" on
a design, the RSVP tally's terms) and the getting-started count.

**Switches** are `@shared/ui`'s `Switch` as it is drawn, with no class of the
call site's on it; §4 says when a setting is one.

**Checkboxes and radios** are `@shared/ui`'s `Checkbox` and `RadioGroup` with
`box="native"` (§4): native inputs inside their labels, named by the label or
by `aria-label`, with `disabled`, the `aria-*` wiring and a JSX label on the
input. The code-style and remint radio cards, and setup's plan cards, month tiles
and "We haven’t decided" (§7, Setup), stay bare native inputs, a block pressed to
choose, drawn by the same base rule.

**The colour picker and the command palette** are this package's own parts on
UI SDK (`@ui-sdk/solid`), a pilot recorded in `wiki/decisions/ui-sdk-pilot.md`.
The date picker, a task's time popover, the notes field's `@` list, the rail's module
card and the RSVP table's reply key are `@shared/ui`'s `Popover`, and the
RSVP badges, the run sheet's "Event removed" flag and the top bar's role chip
`@shared/ui`'s `Tooltip`, both of which run on UI SDK's popover; `ActionTip`'s panel and the rail's tooltips are on UI SDK's
popover and tooltip directly. The menus and the phone's module menu (`Dialog`) are `@shared/ui`'s on UI SDK too. The colour picker's panel holds a saturation and
brightness square and a hue track, each with a round white thumb that takes
the house focus ring. The square paints UI SDK's own gradient for the hue. The
hue track is `hue-track` in `global.css`: every hue at full saturation, from
red back to red. UI SDK's own track paints each hue at the chosen saturation and
brightness, so for a grey or near-black swatch it is one flat band and the
thumb shows no hue; the full spectrum says which hue the thumb sits on at any
colour. The square's thumb sits on the chosen colour's exact point.

### Vendors on a plan without the list

Vendors is open on every plan. Below Crimson it opens on Browse, from the rail,
the phone's menu and the command palette alike, and its three views are the same
three tabs, so an address means one place whatever the plan.

- **"My vendors" shows the rail's locked card, standing in the page**
  (`LockedVendorList`): a `Card` at `md` padding, no wider than `max-w-md`, at
  the panel's top left, never a dialog and never a blurred copy of the list. The
  words are the dwell card's own parts (`LockWords`): the accent `Eyebrow`
  "Included with Crimson", the title in the display face, one sentence in
  `--text-muted`, and for an owner a `primary` `sm` "Upgrade to Crimson", gold as
  the other locked pages' is (the owner's choice), that opens `UpgradeDialog`.
  The title is an `h3` here, since the page's outline reads it. A co-host sees
  "An owner can upgrade this wedding." in the button's place. The tab loads none
  of the list's code, and asks for no settings of its own. When the plan rises or
  falls and takes away what held the focus, the panel takes it
  (`keepFocusThrough`) and shows the ring, and focus that was elsewhere stays
  there. An open composer goes with the list.
- **Browse offers Enquire where it offers "Add to wedding" on Crimson**
  (`ListingEnquiry`), as the card's one `primary` button, `sm` on the card and
  `md` in the listing's dialog. A listing the wedding has written to shows a
  `neutral` `Chip`, "Enquired", and a `link`, "See your enquiry", to Enquiries;
  the module's heading, "Vendors", takes the focus. The chip is neutral because
  the listing does not know whether the enquiry is open, quoted or closed. A
  listing that is on the stored list but was never written to still offers
  Enquire. A co-host who can only look sees "Enquired" and the link, and no
  Enquire.
- **A quote in a thread shows its figure and no "Add to budget"**, and nothing
  about the budget is read or said.

`vendor-tiers.browser.test.tsx` measures the words' contrast, the places and the
focus, and shoots the card, Browse, the listing's dialog with its contact
details loading, there and failed, a send that must wait, each answer of the
move, a thread whose sender may not read enquiries, and an enquiry's delete with
its toast, at 390px and 1280px in both themes. At 320px with 32px text it checks
that each shows its words and controls whole.

### The plan in Settings

Settings › Profile holds two cards in the column beside its form (§5, A page that
is a form or a card): "Household codes", then "Plan". Every role reads both. An
owner's column goes on with "Downloads" and the danger zone. Each is a card of
its own with the column's heading (`sideHeadingClass`), so one region is named
"Plan" and it holds no download.

- **Household codes** (`HouseholdCodes`) is one sentence, the style new codes are
  made in and what they are like: "Style for new codes: Secure. Longer codes that
  are harder to guess." An owner's card ends with "Change the codes' style", a link
  on a line of its own as every card in the column has it (`sideLinkClass`), to
  Invite › Codes, since a change replaces every code and
  that page holds the warning, a `danger` `Notice`. The page's heading there is
  the link's words.
- **The plan** (`WeddingPlan`) names itself as the rail's footer does, the `gem`
  icon and "This wedding is on Gold.", in `--text` at `base`; the icon keeps to the
  first line when the sentence wraps. Under it the two
  counts, "62 of 500 guests" and "4 of 15 people", in `--text` at `sm`: figures to
  read, so no bar or ring stands for them. They are the face's ordinary figures,
  as the Budget's amounts are: the tabular ones would set "1,000" as "1 , 000".
  Who does not count as a person is said in the secondary ink.
- **Over a limit** is an `inline` `warn` `Notice` for each count, at the prose
  measure: "This wedding is over its plan's guest limit. Everyone keeps their
  place, but you can't add more." It names the limit and no number, since the
  counts stand just above it. It raises no alert: it is a state the page opens in.
- **The plans above it**, an owner's alone, lowest first: the name as an `h4`
  in the working face at `base`, `font-medium`, a level under "Plan", its limits, what it adds as a list, and a `quiet` `sm` "Upgrade to Gold" that
  opens `UpgradeDialog`. None is marked as recommended, and none carries a price:
  the dialog reads it. The card is its own container (`@container/plan`): the
  plans stand one above another below 28rem of room inside it, as they do in a
  column at its narrowest, and side by side from there, their buttons on one line. "Have a code?" comes last. A co-host on Ivory or
  Gold reads "An owner can upgrade this wedding." in their place.
- **Downloads**, an owner's, leads with "Download the whole wedding", the link to
  Settings › Export, which works on every plan. Under it, headed in the working
  face as a part of a card is, come the rows held in the modules the plan locks,
  when there are any. Their buttons are as wide as their words, as the plan's are:
  the same button fills a locked row's narrow card in the rail.
- **Two across.** Where the column is 42rem or wider the people and the codes
  share a row, and the plan, the downloads and the danger zone each take the whole
  width: the plan needs it for its offers, and a short card beside a long one
  would leave a hole.
- **The price dialog** (`UpgradeDialog`) says a price as setup's plan cards do,
  "paid once" after it at `sm` in the secondary ink. A price that does not load
  is a `danger` `inline` `alert` `Notice` with "Try again" in its line, which
  reads it again in place; the focus goes to Cancel, since the line goes.
- **Nothing moves.** Each dialog brings its own opening, and the focus goes back
  to the button that opened it. A code that takes the wedding to Crimson leaves
  nothing to offer: "Plan" takes the focus and shows the ring.

`WeddingPlan.browser.test.tsx` holds the focus, both layouts on each side of 28rem
in both themes, and the card at 320px and 390px with the browser's text at 32px.
It shoots an owner on Ivory and on Gold, a co-host on Gold, a wedding over its limits
and a price that did not load, at 390px and 1280px; the plan on Crimson is shot by
`cire-checklist-holders`.

### An enquiry thread

`MessageThread` (`cire/ui/src/message-thread.tsx`) is the thread between a
couple and a vendor, and both portals draw it the same way (the owner's
choice):

- **Order and segments.** Oldest first, whatever order the list arrives in. No
  message carries its own time. A new segment opens when more than an hour has
  passed since the message before it, or the date has changed, and one centred
  line opens it in the secondary ink at the `xs` step: "Today 10:05 am",
  "Yesterday 6:20 pm", the weekday from two to six days back ("Tue 11:30 am"),
  then the date ("Wed 14 Oct, 9:12 am", the year added for another year). Days
  are counted on the calendar, so a day the clocks change on is still one day.
- **Runs.** One sender's messages in a row sit 4px apart; a change of sender
  adds 12px; the first message sits 8px under its time line; segments are 20px
  apart. Two people on one side are two senders. A run by a named person opens
  with the name at the `xs` step in the secondary ink, 4px over the bubble and
  in line with the "Sent" line's words, cut with an ellipsis at the 3/4 width.
  The couple's thread names each person who wrote for the vendor; the vendor's
  names the reader's colleagues, on the reader's own side. Someone on the
  reader's side whose name isn't known is "Your co-host" here and "A colleague"
  in the vendor portal, drawn as a name is. The reader's own run opens with
  "You", drawn the same way, when it comes straight after someone else's on
  their side under the same time line, and is unmarked everywhere else.
- **Who can be told apart.** A run belongs to whoever wrote it, never to the
  words of a name: the reader is told from everyone else, even from a colleague
  whose name is "You", a named person from one with no name, and two names from
  each other. The API sends no id for a writer, so two people on one side who
  share a name, or who both have none, read as one run.
- **The bubble.** Your own words on a 20% gold wash with a transparent edge,
  theirs on the surface at 50% inside a hairline, so each reads on the bare page
  and inside a card; both at the 16px corner, `px-4 py-2.5`, the base step in
  full ink, no wider than 3/4 of the column, line breaks kept and a long link
  broken anywhere. A screen reader hears "You wrote at 10:12 am:", "They wrote
  at …:" or, for a named person, "Priya Raman wrote at …:" before the words of
  each message, and "Your co-host wrote at …:" or "A colleague wrote at …:"
  where that stands for a name; the drawn line, "You" too, is hidden from it. A
  message still waiting for the vendor's account adds "not delivered yet",
  unless it went to the vendor by email.
- **A tap on a phone** shows "Sent 10:12 am" under the message through
  `Reveal` (`--dur-base`); a second tap, or a tap on another, hides it. A mouse
  click shows nothing.
- **A right-click** opens the message's info in the shared menu's `accent`
  look: "You sent", "They sent" or "Priya Raman sent" over the whole date and
  time, a rule, "Copy text", led by the copy glyph (`@shared/ui`'s `CopyGlyph`,
  14px, 8px before its words in one `span`, in the row's ink). It is as wide as
  its words up to 20rem, and always 8px inside each side of the screen; a
  longer name wraps, anywhere if it must. When the clipboard refuses, the words
  are selected instead. Words that were already selected keep the browser's own
  menu, and a finger never opens it, so a long press keeps the phone's text
  callout. It opens at the pressed point, or slides along to stay on the
  screen, and its code ships with the thread's, so the first right-click opens
  it. It shows the message as it reads now and closes when the message is
  deleted. Focus goes back to the message, or, once that has gone, to the
  thread's newest message, else the reply box, else the line standing in for
  the messages: "No messages yet", the failed read or the hollow thread.
- **The keyboard.** The messages are one tab stop, the newest by default; the
  arrow keys, Home and End move between them, Enter or Space shows the time,
  Escape hides it, Shift+F10 or the menu key opens the info at the message.
  The focused message wears the 2px focus ring, 2px off, at its 16px corner.
- **No messages.** "No messages yet" at the `sm` step and the side's next step
  under it at `xs` ("Your reply will start the thread."), centred in the
  secondary ink, the voice of the time lines. A failed
  read is a `Notice` alert. Each of the three lines takes focus only when the
  info closes on the last message and there is no reply box, and then wears a
  message's focus ring at the corner of what it draws: "No messages yet" and
  the hollow thread, which draw no box of their own, at a message's 16px
  corner; the failed read at its notice's corner. When the line holding focus
  gives way, focus moves on in the same order, without scrolling the page, so
  the message that arrives takes it.
- **Messages on their way.** Until the first answer the thread is its own
  time line and one message on each side, drawn hollow (§4, Hollow rows) and
  unseen for 300ms, the side that opened the thread first: the couple's, so
  the right here and the left in the vendor portal (`openedBy`). A visually
  hidden `<output>` says "Loading messages…" beside the `aria-busy` box. The
  hollow thread cannot know how long the real one is, so the reply box under it
  moves when the messages land. An empty thread read again keeps "No messages
  yet", with the same hidden status, so nothing under it moves.
  `cire/ui/tests/message-thread-wait.browser.test.tsx` holds this, and
  `EnquiryThread.wait.browser.test.tsx` and
  `VendorEnquiryThread.wait.browser.test.tsx` hold it in each portal.
- **The reply box.** One 34px line with the 14px field corner, the shared
  control's look at the `form` size, growing with the words to five lines and
  then scrolling. There is no send button while the box is empty; the round
  `primary` send button (34px, an arrow) springs in once there is something to
  send, and the box gives way from its right edge: width, left margin and scale
  on `--dur-slow` and `--ease-spring`, opacity on `--dur-base`, never the focus
  ring. The button is clipped only while hidden; shown, its clip sits 4px
  outside it, so the focus ring shows whole. A failed send keeps the words; a
  caller's error shows under the box. A send refused because the session has
  ended goes to sign-in with no toast, and sign-in loads the page afresh, so the
  box starts empty. It takes 8,000 characters, as the API does.
- **One message, one key.** The box makes a key for its draft
  (`@cire/ui/lib/draft-key`) and sends the same words again after a failure
  under the same key, so a message the API already took is not posted twice.
  Changed words, or a send that worked, start a new key. The key lives as long
  as the box, as the words do, and is stored nowhere. The message the API
  answers with joins the thread; one the thread already holds is replaced.
- **An email enquiry has no reply box.** The vendor answers by email, so
  `EnquiryThread` leaves out `MessageThread`'s `reply` and sets a `Notice` at
  `sm` in its place, under the messages: `info` while the email is sending or
  sent, `warn` once Cire has given it up, never `alert`, since it stands
  rather than answers anything. Its words, one sentence per state, are in
  [cire-vendor-billing](../../wiki/cire/cire-vendor-billing.md) §What the
  couple sees; they hold the vendor's name, so they wrap anywhere, as the
  thread header's name does.
- **An email enquiry can move to a conversation** once its vendor takes
  enquiries in Cire. A second `info` `Notice` at `sm`, under the first
  (`EnquiryMove`), says "Rosewood Barn now takes enquiries in Cire." and ends in
  one `primary` `sm` button, "Move to a conversation", its `action`, on a line
  of its own as the co-host limit's upgrade is. While it stands, the note above
  keeps to what was sent and drops its advice on how the vendor answers. It is
  on every plan, for an owner or editor, on an open enquiry. The button reads
  "Moving…" while the move is out and stays focusable (`aria-disabled`). After
  it, a toast says the enquiry is now a conversation and the reply box takes the
  focus the button held. Where the conversation is still to open, the toast says
  "Your enquiry moves to a conversation in Cire, usually within a day" and the
  waiting note below stands in the box's place. Or the same notice says why
  nothing changed, as an `alert` only as the answer lands on the open thread,
  takes the focus itself and has no button. There are two reasons: "Nothing
  changed: this enquiry is still an email.", and, where whoever wrote the
  enquiry has left the wedding or is a helper, "Nothing changed: the person who
  wrote this enquiry can't read this wedding's enquiries any more. To talk to
  this vendor in Cire, delete it and send a new one." Where the API says so as
  the thread opens, that second reason stands from the start, from "The person
  who wrote this enquiry", with no button and never as an `alert`. When nobody
  can say yet, the offer stays as it was, the button keeps the focus, and a
  toast says "We couldn't move your enquiry just now. Please try again shortly."
  An enquiry the wedding no longer has, as a move, a reply, the opening of its
  thread or the read of it on return to the tab may find, closes, a toast says
  so, focus goes to the list, which shows the ring, and Browse offers Enquire on
  its listing again.
- **An enquiry is deleted from its thread**, on every plan, by an owner or
  editor. "Delete enquiry" ends the thread's header row: borderless, muted at
  rest and in the danger ink under the pointer, as a question's Delete is, and
  named "Delete enquiry with Rosewood Barn". It goes by the one-click delete's
  rules (§4): the thread closes, the row leaves the list, and the toast says
  "Deleted your enquiry with “Rosewood Barn” and what you shared with it. The
  vendor keeps any email they already got." Focus goes to the list, or to
  Undo from the keyboard; Undo brings the row back to the list with the focus on
  it, and leaves the thread closed. A delete the API refuses brings it back too,
  and a `danger` notice over the list says so, or a toast once the view has been
  left. The vendor stays in My vendors, and Browse offers Enquire on the listing
  again. In the narrow frame Back and Delete enquiry share the header's first
  line, and the vendor's name has the next one whole.
- **A first message still waiting for its vendor** has an `info` `Notice` at
  `sm` in place of the reply box, never `alert`: "Your message hasn't reached
  Rosewood Barn yet. You can write again once it has." Where the message went by
  email to a listing nobody has claimed (`emailedUnclaimed`), it reads "We've
  emailed your message to Rosewood Barn. You can write again here once they join
  Cire." instead. Where the message went by email and its conversation is still
  to open, as after a move, the second sentence is "You can write again here
  once the conversation opens, usually within a day." Neither message is called
  undelivered. Where whoever wrote the enquiry has left the wedding or is a
  helper, no conversation can open, so the second sentence gives way to "The
  person who wrote this enquiry can't read this wedding's enquiries any more. To
  talk to this vendor in Cire, delete it and send a new one." A co-host who can
  only look sees the first sentence alone. The box is back once the conversation
  opens. When a send finds out that the vendor is still to get the first
  message, the same notice is an `alert` under the box, with no toast, and the
  box keeps the words.
- **A conversation that has ended** has no messages, no reply box and no "No
  messages yet". An `info` `Notice` at `sm` stands in their place and says why;
  the couple's adds that the vendor's contact details are still on the listing.
  When a send finds out that it has ended, that notice is an `alert` with no
  toast beside it, and it takes the focus the box held.
- **An enquiry whose vendor has left Cire** keeps its messages and has no reply
  box, no offer to move and no other note. The same `info` `Notice` at `sm`
  stands under the messages and says one thing, chosen by the enquiry's
  `closedAfter` alone (`closedWords`): the vendor has left; it can still reply to
  the email; the message was emailed, or may have been; or the vendor left before
  it arrived. It wins over the ended line, so a lost conversation blames nobody's
  account. Delete stays. A reply refused because of it shows the line as an
  `alert`, as above, and the box goes with what was typed in it, whether or not
  the messages loaded. So does "Move to a conversation" once the vendor has left:
  the line is all that is said, with no toast.
- **The composer says how a vendor replies before the couple sends.**
  `EnquireDialog` draws at most one standing `Notice` about it, at `sm`, `info`,
  above Send and Cancel, and under it one more for what a send finds out. The
  read that decides it answers after the dialog opens, and
  a line there moves only the buttons, never the box being typed in. "This
  vendor replies by email and will receive your email address." names the
  vendor as "This vendor", since the title names it; the box names
  each notice shown in its `aria-describedby`. What a send finds out is an `alert`, with no toast
  beside it, and always a new element, because a notice whose words change in
  place may not be read out. A vendor that now replies by email puts the email
  line there with "Send again to go ahead.", and an enquiry a co-host sent first
  puts a line there that points to Enquiries and keeps the couple's words in the
  box. Events that changed, and an offer to choose the details, have a `Notice`
  of their own under the email line, which stays as it was. So does a send that
  must wait, there only while the refusal stands. It says why and when the next
  can go, on the reader's own clock and rounded up to the minute: "This wedding
  has sent 20 enquiries in the last 24 hours. You can send the next one today at
  4:20 pm.", "It's too soon to write to this vendor again. You can send your
  enquiry tomorrow at 9:05 am." A limit that holds across the weddings the
  sender made and still has a seat on says so: "Your weddings have sent 40
  enquiries in the last 24 hours. You can send the next one today at 4:20 pm.",
  "Another of your weddings wrote to this vendor in the last 24 hours. You can
  send this enquiry today at 4:20 pm." It is `info`: nothing broke. Under all
  three, the words stay in the box, Send stays on and holds the focus, and the
  dialog scrolls so that the notice and Send both show. A vendor that can't take an
  enquiry turns off the box and Send, and the notice says why. So does a vendor
  who has left Cire: "This vendor is no longer on Cire." as the composer opens, or
  "Nothing was sent: this vendor is no longer on Cire." when Send finds out,
  which is a toast once the composer is shut. While a delete of
  this vendor or its enquiry waits on its toast, Send finds out about a wait,
  the vendor's email replies and a vendor that can't take an enquiry before the
  delete goes, and says each in these places, with Undo still there.
- **A wait is said as the composer opens**, where the API already knows of one:
  the same words in an `info` `Notice` directly under the message box and its
  hint, never an `alert`. It stands there and not above Send because on a phone Send is below
  the fold, and the couple should know before they write. It comes in the same
  read as the details, so nothing moves twice, and the box stays where it was.
  Send stays on, since the time may pass while they write. A send refused after
  that takes this notice away and says the words above Send instead, once. An
  enquiry that is already stored is never held back by a wait, and shows none.
- **The composer says who can read a message before it is written**, in two
  lines, neither a `Notice`, so the notices about the vendor and the send stay
  the only boxed ones. The thread's standing words, "Enquiries aren't end-to-end
  encrypted. Cire can read these messages to keep the marketplace safe — please
  don't share passwords or card details.", stand over the message box as a muted
  `text-ui-sm` line at `leading-ui-normal`, there from the moment the dialog
  opens. "Everyone at this vendor can read your message, and we may email them a
  copy." is the box's `Field` hint, under it, whenever the box can be written
  in. The box names both in its `aria-describedby`, the line over it last, so a
  wait or a refusal is read first.
- **A vendor the couple has already written to takes no details.** Where
  nothing would change, the box and Send are off and the notice points to
  Enquiries. Where Send can move an emailed enquiry into a conversation, both
  stay on and the notice says that what is typed isn't sent.
- **The composer starts with nothing chosen.** Under the message, in this
  order: Area, Guests, Event dates, and, once an event that can be named is
  ticked, "Send the event name too" (or "names"), unticked. No value is filled in. The
  number in Settings is a `link` button under Guests that says where it comes
  from ("Use 140, the number in Settings"). An event's row is a native
  `Checkbox` with the name over the date; when the name cannot go, the date
  line says why. The dialog is pinned at 7.5vh from the top rather than
  centred, so the details, which arrive after it opens, grow downwards and the
  message box stays where it was.
- **What the couple reads is what the vendor reads.** `EnquiryDetailsBox`
  (`@cire/ui/enquiry-details`) draws the chosen details as labelled rows in the
  sunk box, under a gold `Eyebrow` `h3`: "What this vendor will get" in the
  composer, "Sent with your enquiry" over the couple's thread, "From the
  couple" over the vendor's. A detail left out has no row and no words about
  it. The composer's box ends with a line on what always goes. The box takes
  the nested 6px corner in the composer and the vendor's thread, and the 16px
  one on the couple's thread, which stands on the bare page.
  `EnquireDialog.details.browser.test.tsx` draws the composer and the thread in
  Chromium at 320, 390, 768, 1024 and 1280px, light and dark, and writes each
  picture to `e2e-artifacts/cire-enquiry-details/host/`.
- **The reply box stays a 34px field, and the pill is one line away.** The
  owner kept §4's form-field height for the box and its button (2026-11-04),
  over the round-three demo's 36px pill. `message-composer.tsx` holds both
  looks: `COMPOSER_SIZE = "field"` is what both portals draw, and setting it
  to `"pill"` moves both to 36px with the box a pill at one line (an 18px
  corner it keeps as it grows). `tests/message-thread.browser.test.tsx` holds
  each look's height, corner, growth and whole focus ring.

### Who holds a task: faces, not names

A checklist row shows its holders as an overlapping stack of faces
(`TaskHolders.tsx`, `@cire/ui`'s `PersonAvatar`). `FaceStack.tsx` draws the stack
here and in the button that says who holds a task. The decisions it settles, for
any later stack of people:

- **Faces are 28px on a row and 32px in a list**, overlapping by 8px, each with
  a 2px ring in the page's colour standing in for the gap. Every layer is
  positioned, so they paint in document order and each covers the edge of the
  one before it; a layer left static paints under all of them.
- **Three faces, then a count.** "+N" is a disc of `--surface-raised` with a
  `--border-strong` edge and `--text` figures, last in the stack, so nothing
  covers a figure. It is a disc until its figures need more room.
- **The reader comes first** when they are among the people shown.
- **A person with no photo, or one that will not load, gets the empty avatar** —
  their outline in `--bg`, cut out of a disc of `--text-faint` laid over `--bg`
  so it is opaque (`@cire/ui`'s `PersonAvatar`, `fallback="blank"`, from the
  contract's `--ui-ink-tertiary` and `--ui-ground`). A light figure on a mid disc in
  light, a dark one in dark: nobody's photo in either ramp. **Never initials**:
  on a stack, letters read as a list of codes. The photo itself is drawn only
  from an https URL, checked at the `<img>`.
- **The faces are pictures; the names are text.** Screen-reader text beside the
  stack reads "Held by Sam Lee and @jo"; each face's name shows on hover from
  an `aria-hidden` element, so it is not heard twice.
- **An open task nobody holds shows an empty dotted circle**, "Nobody assigned
  yet", for every role; a done one shows nothing.

The stack is not a control. People are chosen with `PeoplePicker.tsx`, one
control for both jobs: whose tasks the page lists, and who holds a task.

- **Who holds a task is a form field, 34px and one line**, labelled by `Field`.
  It shows the faces of the people chosen, 24px and overlapping, three and then
  "+N", and their names. A long list of names is cut with an ellipsis; it never
  widens its row. "Nobody yet" has no face. A press on its label opens the list
  and a second one closes it, as a date's label does its calendar.
- **Whose tasks is a filter, a 28px pill with the bars' steps** (§4, One
  form-field height; §5, The bars, a size up on a wide window): one 20px face,
  the name and the count of open tasks. "Mine" shows the reader's own face;
  "Everyone" and "Nobody yet" have none. On a phone its target runs 9px past it
  above and below, 46px in all, short of what stands under it.
- **Its menu is the portal's** (`menuPanelClass("accent")`) on UI SDK's
  `Select`: a 28px face, the name, the count of open tasks where it filters,
  and a check on who is chosen. A row is 40px with a mouse and 44px on touch.
  Where it says who holds a task, everyone on the wedding is listed, the reader
  first and marked "(you)", and a helper shows their handle and "(helper)". The
  filter lists Everyone, the reader as "Mine", each other person who holds a
  task, and Nobody yet, and marks no helper. In both, two people whose names
  read the same show their handles. In the menu a long name wraps, so it is read
  whole.
- **From eight people the menu opens on a search field**, "Find a person". No
  match says "Nobody by that name".
- **A filter closes as it is chosen. Who holds a task stays open**, so several
  people are put on in one visit. A press shows at once and is saved on its own;
  while one is out the button says `aria-busy` and stays usable.
- **It outlives a turned or unfolded phone.** The list and the date picker's
  calendar are drawn in `<body>` (in the dialog, inside one) and not beside
  their button, whose column can move under them: they stay open, follow the
  button and keep the focus. In a window too short for a whole month the
  calendar scrolls inside itself, so "Clear date" is always in reach.

### A list inside a form: an event's run of show

An event's form holds one list a host builds item by item: the run of show
(`RunOfShowField.tsx`). What it settles, for any later list of short rows
inside a form:

- **One row per item, in the house reorder pattern.** The grip, Arrow keys from
  it and the `sr-only` move buttons come from `createSortableList`, as every
  list a host orders does. The
  grip leads the row; Remove (`bareDanger`, a ✕ with an `aria-label` naming the
  item) ends it. All four visible controls clear 24px. An item with no name yet
  is "item N" everywhere it is named: the grip's label, the move announcement
  and Remove.
- **The row wraps, and the fields keep a floor.** The time is a native
  `type="time"` input at a fixed 8.5rem; the name takes the rest with an 8rem
  floor, and drops under the time when there is no room for both. The fields
  together never shrink below 8.5rem, and the row itself wraps, so a move
  button revealed on focus, wider than the room beside the grip on a phone,
  pushes the fields and Remove onto the next line instead of sitting over
  them. At 390px a row at rest stays on one line; nothing scrolls sideways.
- **The labels are hidden, the fieldset is not.** Each control's label is
  "Time of item N" / "Item N", visually hidden, under a visible "Run of show
  (optional)" legend and one muted line naming the zone the times are in.
- **A consequence the host cannot see is said on the row.** The guest reads the
  list in time order from the event's start, so an item earlier on the clock
  than the start gets a muted line under it — it reads as after midnight — and
  the line is in its time input's `aria-describedby`. Muted ink, not warn: it
  is a fact about the list, and often the intended one.
- **Focus goes somewhere on purpose.** Add item is an `outline` button under
  the list, never inside it; a new item starts at the last item's time and
  focus moves to its name. Remove takes its own button with it, so focus moves
  to the next item's grip, else the previous item's, else Add item. The dress
  code's swatch Remove does the same with the swatch names and Add swatch.
- **An item's errors are said under it, once it is left.** "Item 4 needs a
  name." goes under that item's field, which `Field` marks `aria-invalid` and
  describes by it, not in the list of errors above the form. A new item's
  errors wait until focus leaves its row, so a row is not called wrong while it
  is being filled in; Save stays blocked meanwhile.
- **Two presets side by side, then a note.** The guest policy is two native
  `Select`s at 9rem minimum each: they share a row where both fit and stack
  where they do not, then a note. "Not stated" is the first option of each, not
  a blank one, because saying nothing is a choice the host makes.
- **The list's changes merge by item key.** Each edit patches the whole list;
  the draft reconciles it by key, so the row being typed in keeps its node and
  its focus.
- **Shown only to an API that stores it.** When the events read carries no run
  of show (an API older than it), the form leaves out the run of show,
  getting there and guest policy, rather than take what a save would drop.

A viewer (`EventDetails`) reads the run of show as guests do, by time from the
start, an item after midnight last and marked "(after midnight)"; the form keeps
the host's own order. What a viewer reads wraps anywhere, so a link in a host's
words stays inside the card.

`EventForm.browser.test.tsx` measures the row in the side column at 1280px and
under its card at 390px: every control inside the form and at least 24px, no two
controls overlapping while a move button is focused, the after-midnight line on
the right item and describing its time, focus after Add and Remove, an item's
error under it, and the selects apart. `RunOfShowField.grip.browser.test.tsx`
drags an item by its grip.

### The run sheet: the day on one thread

`RunSheetView.tsx` is the Run sheet module and the whole of a helper's seat.
It is read-only for every role. The decisions it settles:

- **Every time is on its own clock.** An event reads in its own zone, a task
  in `runTimezone` (its event's, when linked); the browser's zone never enters,
  so a helper abroad reads the times the day runs on. Rows are grouped under
  the local date each falls on there, in the API's order (by instant), with
  untimed tasks last under "Any time on the day". A day in one zone says so
  once beside its heading ("Times in AEST"); a day that mixes zones says "Each
  time on its own clock" and puts the zone under every time.
- **Day headings** are `h3`s drawn as muted eyebrows (`Eyebrow as="h3"
  tone="muted"`), the small caps every group's head in a module takes (the
  owner's choice), so not Cormorant (§3).
  The words are written in sentence case and only drawn in capitals, so the
  text a screen reader is given is the date as written in the source; Chrome
  hands it the transform as well, which the owner's answer accepts.
- **The thread.** A day hangs on one vertical hairline of `--gold-dim` — metal,
  a rule, no contrast floor — down the middle of the gap between the time
  column and the words. Every row is a grid on three lengths (`--rs-pad`,
  `--rs-time`, `--rs-gap`, in `global.css`'s `run-sheet-*` utilities), so its
  marker sits on the thread whatever the row holds, level with the title's
  first line. Items align on their first baselines, so a `text-ui-sm` time
  reads on the line of a `text-ui-base` title. The time column is end-aligned:
  4.5rem, 5.5rem once the view is 36rem wide.
- **Events are bands, tasks are rows.** An event is a raised band
  (`--surface`, the hairline, the lip) marked by a gold diamond; it paints over
  the thread. A task is a transparent row marked by a bead: a hollow
  `--border-strong` ring when open, filled `--text-faint` when done, filled
  gold while coming up. An event's name carries a hidden "Event:".
- **An event's run of show rides inside its band**, under its name and place,
  so it moves with the event and is never mistaken for a task: no marker on
  the thread, no flags, nobody holding it, nothing to press. It is a list
  named "Run of show for <event>" on a `--border` hairline of its own, each
  item a `text-ui-sm` label after its time in a fixed 3.5rem column of muted
  `text-ui-xs`, end-aligned like the sheet's own times. The order and the
  marking are the guest's (`guestOrder`, as an event's details read it): from the
  event's start on its own clock, an item earlier on the clock than the start
  last and marked "(after midnight)" in muted ink. Each time is the item's own
  `HH:MM` as the organiser wrote it, on the event's clock, never converted.
- **Flags are a word and a shape.** `Chip` tags, sentence case, never colour
  alone (the owner's choice): "You" filled in the accent,
  "Coming up" filled in `pending`, "Done" a neutral outline with a tick, "Event
  removed" a `pending` outline with a broken link, explained on hover by
  `Tooltip`. The two that are about the reader and about now are filled; the two
  that are states are outlined — "Coming up" and "Event removed" are both warm,
  and the fill is what tells them apart at a glance. Each word clears 4.5:1 on a
  coming-up row's wash in both ramps (`RunSheetView.browser.test.tsx`).
- **The reader's rows** also carry a 3px `--brand-ink` bar at the row's
  inline start (3:1 or more on the row in both ramps), and `data-own`.
- **A coming-up row** sits on a `bg-gold/8` wash. **A done row** stays in its
  slot, its title struck through in `--text-muted`, its time muted.
- **Who holds a task** is the read-only avatar stack (above), in a third
  column once the view is 36rem wide and on a line under the words before.
  The view measures its own box (`@container/run-sheet`): in a helper's seat
  there is no panel to measure.
- **States.** Below Gold, and on a 402, an `info` `Notice` — "The run sheet
  isn't available for this wedding." — that names no plan: a helper cannot buy
  one. Any other refusal is a `warn` `Notice` with "Try again". Empty is an
  `EmptyState` worded by scope, with "Set times on the checklist" for an owner
  or editor. Loading is `PanelLoading`.
- **One row of actions above the days**, while there is something on the sheet.
  At its start is what the view says or does about itself: "Your tasks for the
  day" for a helper who sees only their own, "Change times on the checklist"
  (`quiet`, small) for an owner or editor. At its end are the two that take the
  day away, for every role: Print, drawn as the seating chart's (`outline`,
  small), then "Download run sheet CSV". They keep to the row's end when nothing
  is at its start, as for a viewer. On a phone the pair drops to a line of its
  own and starts at the same edge as the first.
- **A helper's seat** has the portal's rail with one tab in it, Run sheet, lit
  as the open page (the owner's choice: "run sheet should have its own sidebar
  tab"). Where the page is under 42rem wide the bottom bar stands in for the
  rail, as it does everywhere, and holds the same one tab in its middle (the
  owner's choice too: "the one tab bar at the bottom is ok"). The rail keeps its
  collapse button. Neither draws what a helper has no use for: group heads, the
  wedding card, the plan, Settings, More. The tab is never locked: below Gold
  the page says so itself, above. Pressing it does nothing but clear the note
  that only an owner can download the wedding.
- **The clock never moves the focus.** "Coming up" is re-read on a timer set
  for the next flag change and when the tab becomes visible; nothing else
  changes on screen when it fires.
- **Nothing moves.** Print opens the browser's own dialog at once, and the two
  buttons have only the press every `Button` has.

### The run sheet on paper

`RunSheetPrint.tsx`, for a coordinator who carries it on a clipboard, reads it
standing up and marks it with a pen. It holds what the screen shows, grouped by
the same code (`lib/run-sheet-days.ts`), under the rules of a print sheet (§5).

- **How old it is comes before the day.** Under the wedding's name and "Run
  sheet": "As it stood at 10:05 am AEST on Sat 20 Jun 2026.", at 600, then when
  it was printed and that later changes are not on it. A page for a helper's own
  tasks says so first, at 600: "Only the tasks given to Sam Lee and their
  events, not the whole day." The times are on the day's own clock when all of
  it shares one, else the reader's, and always name their zone.
- **Each page's foot** says the wedding, the time it stood at, "not the whole
  day" where that is so, and "Page 2 of 3", at 8pt: a page that comes loose from
  the first still says what it is. The longest wedding name takes the foot to two
  lines, and the page number stays on one. A browser that does not draw a page's
  margin boxes prints no foot, and the page loses nothing else.
- **A day is a table**, Time, What and Who (26mm, the rest, 27%). Its date at
  14pt and its zone line are the first row of the table's head, over the columns'
  names at 9pt and a 1.5pt rule, so every page a day runs to says which day it is
  and what its columns are; the date in the foot is when the sheet was read. No
  row splits across two pages unless it is taller than one, and a date never
  ends one. A day does not start a new page. Text is 10pt and a title 11pt;
  times start at the page's edge, with the page's name and the date. Untimed
  tasks keep the Time column, empty, for a time to be written in.
- **An event is a heavy row**: a 1.5pt rule above and below, its name and start
  at 13pt, and the thread's diamond. Each row draws the rule under it, and the
  row before an event draws it heavy, so an event that ends a page keeps its own.
  It takes the Who column's width too, since nobody holds it. Its run of show is
  a list under its place, on a 0.5pt rule at its start edge, each time in a 19mm
  column of its own.
- **A task has a box to tick**, on a 0.5pt rule. Done, the box is ticked, the
  word "Done" is under the title, and the title and time drop from 600 to 400,
  so what is left to do is what stands out. It is not struck through, as it is
  on screen: a line through 11pt type is hard to read on a photocopy, and a line
  through a title is what a pen adds.
- **Who** is names, as text, in the order they were put on the task. "Nobody
  yet" is at 600, because a gap is what a coordinator looks for. A done task
  nobody held leaves it empty: there is no gap to fill. A name in the notes is at
  600 too.
- **Marks are drawn, not filled in**: the diamond, the box and its tick are SVG,
  which prints with background graphics off. Saved as a PDF, the page is also
  heard, so the diamond is named "Event" and an empty box "To do", as pictures
  with a text alternative; a ticked box has none, beside the word "Done".
- **Digits are tabular in the times alone.** Schibsted Grotesk's tabular figures
  widen the comma and the full stop, and would space out every note.
- **Nobody is "you" and nothing is "Coming up"**: a page is handed on, and is
  read later than it was printed.
- **Margins** are 14mm above, 12mm at each side and 16mm below, for a clip, a
  hole punch and a printer that cannot reach the edge.

Chromium and Firefox draw all of this but the foot, which Firefox leaves out.
Safari's engine repeats no table head and can break a row between two of its
lines, whatever the stylesheet asks, so a later page there names no day. Its
margins and foot are not known: the view it was printed from sets margins of its
own.

_Measured 2026-12-22 — one two-day sheet printed to PDF by Chromium (Playwright
1.64.1), Firefox 157 and a `WKWebView` on macOS 27.2.1._

`RunSheetView.print.browser.test.tsx` holds it to black on white, the width
inside A4's and Letter's margins from both ramps, and to repeated heads, whole
rows, an event's rules and the foot from one.

### The Checklist

The page answers one question, what is due next, and lists each task once
([cire-checklist-tasks](../../wiki/cire/cire-checklist-tasks.md) §The page).

- **The groups are by date, nearest first**: Overdue, Next 30 days, No date yet,
  then a Later card with one closed line per month and one for what is done.
  Overdue goes when nothing is late, and No date yet when every task has a
  place; Next 30 days stays, and says "Nothing due in the next 30 days." A
  month's line names its tasks until it opens, and counts what is open. Its
  mark is a muted chevron that turns on `--dur-base`, not `Disclosure`'s gold
  one, since the months beside the list open it too. From 80rem of panel, Later
  stands in a second column.
- **Later takes the full width while the first column would be empty**: nothing
  overdue, due soon or undated. Its heading then ends in "Nothing due in the
  next 30 days", and the first column is not drawn. A task added, moved or
  deleted slides the column open or shut on `--dur-slow` with `--ease-in-out`,
  over rows already laid out at their final width, so no words rewrap on the
  way (`later-columns` in `global.css`). Under 80rem it opens downwards on
  `--dur-base` with `--ease-out`. Choosing another person changes it at once.
- **A date is said in the fewest words**: "20 days late" in `--error`, "today",
  "tomorrow", "30 Dec", with the year when it is not this one; a month takes its
  year from twelve months ahead. Late rows sit on
  an 8% `--error` wash, lighter than the Budget's 10%, so that the words hold
  4.5:1 on an open row's tint too. Colour is never the only sign: the words and
  the heading say it as well.
- **A row is a box to tick, a name, one line under it and the holders' faces.**
  The line runs the date, the time on the run sheet and the notes, cut at two
  lines; the details show the notes whole. The row is one press, through its
  name's button, and the box is not part of it: the row's whole start edge, 41px
  wide and as tall as the row, ticks it, so a near miss never opens the task.
- **A ticked row stays where it is**, its name struck through, until the page is
  next opened or the filter changes, so the next task does not slide under the
  pointer and the focus stays on the box. The late mark and the counts drop at
  once.
- **Whose tasks** is the people picker (Who holds a task, above), beside Add
  task: Everyone, Mine, each person who holds one, and Nobody yet, each with its
  count of open tasks. It shows once somebody holds a task, and the months
  beside the list count what it leaves.
- **The side column rests on "Tasks by month"**: a line per month
  that holds something, a 14px square per task — `--gold-mark` when done, an `--error`
  edge when late, else an outline, each edge at 3:1 or more, and in forced colours a
  full square, a thick edge and a thin one — the month's events in `--gold-ink`, and how
  many are left to do. The squares are `aria-hidden`; the count says it. A press
  opens the month's tasks in the list and a second press closes them. Such a
  month leads with the arrow of the list's own lines (`FoldArrow` in
  `Fold.tsx`), which points along the line while it is shut and down while it is
  open, so the two sides read alike; an open one also stands on `--brand-wash`.
  The arrow is 3:1 or more on the card and on the wash, and takes the button's
  own colour in forced colours. A month with nothing left to do opens Done and
  goes to its own tasks there. A month whose tasks stand in the open, overdue or
  due soon, is gone to and has no open or closed state: it has no arrow, nor has
  one with only an event, and the arrow's place stays empty so that every name
  starts on one line. Under 48rem of panel there is no such list, since the
  groups say the same.
- **There is nothing to drag** (the owner's choice, 2026-12-24): the date is the
  order. An open row is marked by the tint alone, as the Budget's is.
- **A task's details** run title, who, due, run sheet, notes, Delete task. Each
  is saved alone as it is left, with no Save. The title is a text area one line
  high that grows, so a long one is never cut; Enter saves it. The date is the
  portal's `DatePicker`, as every date in the portal is, and never the browser's
  own field: a day picked is saved at once, and so is "Clear date", in the
  calendar. A refusal stands under its field and keeps what was typed.
- **Beside the list, a task whose date moves goes to its new group at once.
  Under its row it stays put** until it is closed, so the form never leaves from
  under a hand.
- **Adding asks for a name and a date**, or a rough time where there is no date
  yet, and opens the new task.
- **The starter list is offered in the Add task form**, as "Start from a list"
  under its button, so the page has one way in to new tasks. The form reads the
  list as it opens, and the dialog opens only once the list is read: it has one
  size from its first frame to its last. A press that comes before the read is
  in says "Opening…" in place of its words, and a read that fails says so under
  the link.
- **A viewer reads the same page**: every task, and the details as words. No box,
  no field and no button that writes.

`ChecklistView.dates.browser.test.tsx` holds the focus on a ticked box in every
frame, `ChecklistView.columns.browser.test.tsx` the first column as it opens and
shuts, `ChecklistRun.browser.test.tsx` the months, `PeoplePicker.browser.test.tsx`
the picker, pictured with 3 and with 20 people, `ChecklistStarter.list.browser.test.tsx` the
starter list's one size, `ChecklistView.assign.browser.test.tsx` the stack inside
the row at 390 and 1280px, and `ChecklistView.side.dom.test.tsx` the details in
both places.

### A task's time

`RunTimeEditor.tsx`, in a task's details for an owner or editor. The row says
the same time in words, "runs at 2:30 pm":

- **The trigger is one node** whatever it shows, so a save keeps the focus on
  it. It is a button shaped as a field: a clock and "Set a time", or the time on
  the task's own clock, with the zone after it in muted ink when that is not the
  reader's. A task whose event was removed shows its time in `--warn` with a
  broken link. Its name says the time and the task: "1:30 pm, time for Greet the
  celebrant".
- **The popover is a form**, so it is `modal`: Tab
  moves between its fields and stays inside, Escape closes it, and the focus
  goes back to the trigger (UI SDK's `modal="trap-focus"`). It does not lock
  the page's scroll, and a press outside it closes it and still reaches what
  it lands on. It grows as the droplet (§4),
  `w-80`, on `--surface-raised`, and opens with the focus on its panel, so no
  field wears the ring until Tab reaches it.
- **Its heading is "Set task time"**, the eyebrow step, and nothing sits
  between it and the first field: the task's title is the dialog's
  description for a screen reader (`sr-only`), never painted, since the details
  it grew from show it. Each select in it is `min-w-0`, so a long zone or event
  name keeps to the panel's padding rather than widening its field.
- **It never leaves the screen.** The panel is at most as tall as the room on
  its side of the trigger (`max-h-(--available-height)`); past that its fields
  scroll, and Save, Cancel and a refusal stay in view below them.
- **Its fields**: Event (`No event — a fixed time`, then the events by start,
  each with its day and time); linked, a choice of "Before or after the start"
  (minutes, and before or after, with where that lands on the event's clock
  beneath) or "At a clock time" (date and time, with the event's zone named
  beneath and no zone field); unlinked, date, time and a time zone defaulting
  to the zone every event shares, else the browser's. "Clear time" shows only
  when there is a time to clear.
- **Saving** is never `disabled`: a disabled button drops the focus it holds.
  Save reads "Saving…" and is `aria-disabled` while the write is out. A refusal
  is a `danger` `Notice` in the popover, worded by cause.

### Notes on a task, and who they mention

`NotesField.tsx` is the last field of a task's details, for an owner or editor.
`MentionText.tsx` draws notes as words, on the row, in a viewer's details and on
the run sheet. The decisions they settle:

- **A mention is a name in `--text`**: the display name, else the @handle, else
  "a co-host". Never an id, never a photo, and it is not a link.
- **The reader's own mention never rests on colour alone**: it says so in words,
  "Ana Okafor (you)" or "you" when no name is known; it is heavier, at 500; and
  it sits on a tint, `--gold` at 15% with `--radius-hair` corners. Its ink is
  `--text`, as the note's other words are.
- **The field grows with its words** to 240px, then scrolls. It
  saves as it is left, as every other field of the details does.
- **Typing `@` lists the wedding's people in a popover**, as wide as the field:
  over it, or under it when there is more room there. The list never covers the
  field: it is 14.75rem high at most, or the room there is, so a cut row says it
  scrolls; and it has no motion, since it opens on a keystroke. The focus stays
  in the field. After a bare `@` no row is lit, so Enter still breaks the line; a
  letter lights the first match. Arrows move, Enter or a press picks, and Escape
  puts the list away. No match shows no list.
- **A person's row** (`PersonOption.tsx`) has 8px of padding above and below, a
  32px face, the name, and a line under it, "You · @handle · Role", the reader
  first. The lit row, the one Enter picks, has a 3px `--focus` bar at its inline
  start, at 3:1 or more on the panel in both ramps, the palette's `bg-gold/10`
  wash and a `--gold-ink` name, and in a contrast theme a 2px outline inside its
  edge. The light fades only under the pointer (§4, The small steps); the arrow
  keys move it at once. The list follows it by setting its own `scrollTop`,
  never with `scrollIntoView`, which scrolls the page as well.
- **The line under the field is always there**: "Type @ to mention a co-host.",
  then "Mentions Sam Lee and Ana Okafor (you)." It is how someone sees that a
  handle they typed and did not pick is only text.
- **Waiting and failing.** Notes that mention someone wait for the people, drawn
  hollow. If the people cannot be read, mentions show as `@co-host 1` and a save
  keeps them; the line that offers `@` goes, and the names above the date say
  "Couldn't load your co-hosts. Close this and open it again."
- **Words are not lost.** Past 2,000 characters nothing is sent: "These notes
  are 12 characters too long. Shorten them to save." A refusal keeps the draft
  for the visit, in the field when the task is opened again. The last save wins;
  no screen says someone else saved.

### Changing a row in place

`RowEditor.tsx` is the form that changes a vendor's details, for an owner or
editor. It opens inside the vendor's open details, under their buttons:

- **What opens it.** "Edit", the first of those buttons. Pressing it again closes
  the form without saving.
- **The form is set in by a hairline** (`ROW_FORM_CLASS`, the gift editor's too)
  and takes `form-compact` fields, wrapping as they need. On a phone each
  field fills the row, or shares it with one other. Service fills its row in a
  narrow pane (`@lg/panel`), whatever the window's width. Fields line up on their
  labels, since Notes grows with its text.
- **It grows open through `Reveal`**, on `--dur-base`, and closes at once (§4).
  Opening leaves the focus on the control that opened it, so no phone keyboard
  jumps up. Save and Cancel hand the focus back to that control.
- **It stays open while the save is out**: the fields are held, and Save says
  "Saving…". Cancel and the control that opened the form wait too, so a refusal
  always has a form to show in. The gift editor closes first, so a refused save loses what was typed. This one
  waits, because a quote is checked against the wedding's currency before it is
  sent and a refusal must not lose what was typed. A refusal is a `Notice`
  inside the form, above Save.
- **Only what changed is sent**, counted from the row as it stood when the form
  opened, and Save with nothing changed closes it. A field nobody touched cannot
  put an old value back over a co-host's.
- **Words are not lost to the list.** A row that moves group, is deleted and
  taken back, or goes while the list is read keeps its open form
  (`lib/row-edits.ts`).
- **Nothing is filled in.** An empty field opens empty, with no example in it: a
  grey "Jane Smith" would read as the vendor's own contact. The add form keeps
  one, on its name, and it is a name: "Bower & Bloom". A quote waits, disabled, until
  the wedding's currency is known; the other fields do not.
- **A vendor's notes stand in their details**, `text-ui-base` in `--text-muted`,
  whole and with their line breaks, after the word "Notes": they are the couple's
  words, beside a quote that is the vendor's. A tile shows their first three
  lines.
- **Deleting a vendor says what goes with it.** With an enquiry in the inbox
  already read: "Deleted “Bower & Bloom” and its enquiry". Otherwise the portal
  cannot tell, and says so: "Deleted “Bower & Bloom”. Any enquiry with them goes
  too." The enquiry leaves the inbox with the row, and Undo brings back both.
  A refused delete says so above the list, or, once My vendors has been left, in
  a toast that names the vendor and says it is back. On all four lists a row a
  co-host has already deleted counts as deleted, and nothing is said.

`row-editor.browser.test.tsx` holds the form inside its row at 320, 390,
768, 1024 and 1280px in both ramps, and Category in a narrow pane; its pictures
go to
`e2e-artifacts/cire-host/row-editor/`.

### The Budget

The page answers three questions, in the order a couple asks them: what is left,
what is due next, and where it goes
([cire-budget](../../wiki/cire/cire-budget.md) §The page).

- **One card says how it stands.** "A$5,959.50 left of your A$60,000", or
  "A$350 over your A$1,000" in `--error`, then a bar, then Paid, Agreed and
  Estimated, each a word over its amount and nothing under it. With no total it
  says "No total set" and draws no bar. On a phone the three share one row in
  the middle type step, so the card is no taller than a third of a 580px screen.
  Three amounts of six figures
  with cents do not fit one row there, and the last wraps to a second.
- **The bar is three solid parts** (the owner's choice, 2026-12-29: "Both go
  clean"), one gold getting less certain. Paid is `--gold-mark`; Agreed is 60%
  of it and Estimated 30%, each mixed in oklab into the bar's own
  `--surface-sunk` (`split-*` in `global.css`). A 2px gap in the track's colour
  ends each part, but not one that ends the bar, so a spent budget's bar is
  full. On the track they hold 6.9, 2.8 and 1.5:1 in dark, and 4.2,
  2.2 and 1.5:1 in light. Only Paid is held to 3:1, since the shades carry
  nothing alone: a swatch stands beside each word, inside a `--border-strong`
  edge at 3:1 on the card, and the figures say all the bar shows, which is
  `aria-hidden`. In forced colours, where every shade would be the canvas, the
  parts are solid, hatched and dotted in system colours. The parts slide to
  their share on `--dur-slow` with `--ease-in-out`.
- **The word under an amount says how firm it is**: "final", "agreed", "quote",
  "estimate", "payments" or "no price yet". An amount not yet agreed is
  `--text-muted`; an agreed one is the body ink.
- **Payments due** is a card of three groups, each under its sum. Overdue sits on
  a 10% `--error` wash, with its words in `--error`. Only a payment that is due,
  or has no date, has a Mark paid button; under a list a phone folds the later
  ones behind "Show 2 more". Marking one raises a toast with Undo, and focus
  goes to the next button, or to the heading after the last. "Show 2 more" hands
  it to the Later heading.
- **A payment's name keeps at least 8rem**, as on the Overview: an amount that
  would take it below that drops under the date, and the date never breaks.
- **A row is a name, one line under it, and an amount.** The line holds the
  vendor and the next payment: "Bower & Bloom · A$1,000 due 5 Jan 2027". The row
  is one press, through its name's button. Rows are at least 52px tall.
- **The services stand beside their items** where a list column is 32rem or
  wider, and above them where it is not. A service with two items or more
  carries its sum.
- **An item's details** run amounts, price per head, vendor, payments, notes,
  Delete item. An amount or a note saves as its field is left, with no Save. An
  amount the field refuses, or a note the server does, stays as typed beside the
  reason. The vendor has a Save and a Cancel, shown only once the choice has
  changed, under the field where they would cut the name in it. The amounts stand
  three, two or one to a row, each at least 7rem, so "120000.50" is never cut.
- **Cormorant names what the side column holds**, the open item or Payments due.
  The list ("Where it goes"), its services and an item's Payments are headed in
  the working face, medium: they label rows.
- **Amounts are in the face's ordinary figures, not its tabular ones** (the
  owner's choice, 2026-12-24, from both rendered). The tabular figures widen the
  comma and the point, so "A$18,300" reads "A$18 , 300", and since cents show only
  where there are some, the digits would not line up by place anyway.
- **An open row is marked by the tint alone** (the owner's choice, 2026-12-24,
  over the tint and edge of Seating's picked guest). The column beside it is
  headed with the item's name. A contrast theme paints the tint over, so there
  `open-mark` (`global.css`) draws a 2px edge in the theme's highlight, inside
  the row and clear of its focus ring. The Budget, the Checklist, My vendors,
  Events and RSVPs share it; `--open-mark-offset` moves it, as on an event's card, whose
  photo would cover it.
- **A figure waits rather than being wrong.** Whether a quote is agreed hangs on
  its vendor, so the three amounts are bars until the vendors are read. The bars
  are held for 300ms and said once out of sight, as every wait is (§4, Skeletons).

`BudgetView.bench.browser.test.tsx` holds the widths, the move and the bar's
shares, and `BudgetFigures.bar.browser.test.tsx` its shades, gaps and patterns.

### The Vendors page

My vendors answers what is still to book, and who with
([cire-vendors](../../wiki/cire/cire-vendors.md) §In the portal). It copies the
Budget: a list, a side column, and one vendor open at a time.

- **It is headed by the count**, "2 of 7 services booked", with Find vendors
  (`outline`, as every link drawn as a pill) and Add vendor (the page's one gold
  button) beside it. A viewer gets neither.
- **Still to book stands above Booked**, and beside it from 92rem of panel, each a
  card of services. A service names
  itself beside its vendors where the list is 32rem or wider and above them where
  it is not, with what it holds under the name: "3 quotes, A$3,000 to A$4,800", "No
  quotes yet" or "Nobody yet". Services with a quote come first, then those with a
  candidate, then those with nobody.
- **A candidate is a tile**: name, quote in the middle type step, how far that is
  from the couple's estimate, three lines of notes under the word "Notes", and
  Book. Tiles stand side by
  side, cheapest first, and share the row's width; under 11rem each they wrap.
  Hairlines part them. A vendor with no quote has "Add quote" in Book's place and
  no figure, never a dash or a zero.
- **Book is `outline` and Add quote `quiet`**, on a tile and in the column, so the page keeps one gold button
  however many vendors are on it. The tile is one press, through its name's
  button, and Book stands above that press.
- **A service with nobody** says what the budget sets aside for it, with Find one
  and Add your own.
- **Nobody is left out.** Declined vendors, and the others of a booked service,
  fold behind "Declined" or "Others" with their names in one line and a count
  (`Fold.tsx`). A shut fold turns its chevron to the side and opens through
  `Reveal`.
- **A booked vendor is a row**: "A$1,000 of A$4,800 paid" under the name, or "Not
  in your budget yet", and the next payment at the end, its date in `--error` once
  it is late.
- **Details** run quote and status, contact, notes, budget items, then the
  buttons, 28px and `quiet`, with Delete `quietDanger`: Edit, Budget, the invite,
  Enquire, Delete. Each form
  opens under the buttons. Under a tile, the details repeat the vendor's name in
  Cormorant when the service has more than one candidate, since the row above
  holds several.
- **An open tile is marked by the tint alone**, as the Budget's open row is.
- **Coming up** is what the column rests on: the next four payments to vendors,
  then those asked for a quote who have not sent one. It is not drawn where there
  is no column, since each row there says the same. A late payment has its date in
  `--error` and no tinted ground: the list is not split into late and later, as
  Payments due is.
- **An open vendor stays put** where there is no column. One booked or declined
  while open keeps their place until they are closed, so nothing typed is lost;
  the words and counts change at once. Closing opens the fold they now belong in
  and hands focus to their name.
- **Add vendor opens in the details' place** and asks for a name, a service and a
  quote. The rest is asked in the details, which open on the new vendor.
- **Booking says what it did, once.** "Booked Rosewood Hall. Added to your budget
  at A$9,000, and ticked “Visit and book your venues”." with Undo, in the undo
  toast a delete raises (§4). While it is out the button says "Booking…" and a second press does
  nothing. Pressed from the keyboard, focus goes to Undo; with a pointer, to the
  vendor's name. A refusal says which lists did not change: "Couldn't book Luna
  Photo. Nothing changed in your vendors, budget or checklist."

`VendorsView.bench.browser.test.tsx` holds the page at 320, 390, 768, 1024, 1280
and 1800px in both ramps with the longest names and amounts, the move between
lists, right to left and forced colours; its pictures go to
`e2e-artifacts/cire-host/vendors/`.

### The Events page

The page answers what is on, when, and what guests still cannot read about it.
It copies the Budget and Vendors: a list, a side column, one event open at a
time (`EventsView.tsx`).

- **It is headed by the count**, "3 events over 2 days", in the working face at
  `text-ui-md`, with Spreadsheet (`quiet`) and Add event (the page's one gold
  button at rest) beside it. A viewer gets neither.
- **Events stand in date order, grouped by day**, and a host never sorts them.
  The day stands beside its cards where the list is 48rem or wider and above
  them where it is not. An event with no date is last, under "No date yet".
- **A card is a photo, a name, hours and venue, address and city, replies and
  links.** The city follows the address after a dot, "9 Harbour Street · Sydney,
  Australia", and stands alone where there is none. The name is in
  Cormorant. The photo is 11rem wide beside the words where the list is 36rem or
  wider and 8rem tall above them where it is not, cut around the crop the host
  saved. Beside the words it is as tall as they are, so it moves nothing as it
  loads. An event with no photo has "Add photo" (`dashed`) in the photo's place,
  for an editor only.
- **A card whose stored details need fixing says so** in an inline `warn` Notice,
  to those who can fix them; its form says which.
- **The whole card is one press**, through its name's button. Add photo and the
  links stand above that press.
- **Two across from 92rem of panel.** The day headings go, and each card says its
  own day, since a day of one event would leave half a row empty. The two of a row
  are one height, their links along the foot.
- **Replies are a bar and its words**: coming, maybe, can't come, no reply. The
  bar is `aria-hidden`, since the words hold all it shows, and each part keeps
  its colour in forced colours. The parts stand 1px apart on the card's own
  ground, so two of like lightness still read as two; a part with nobody in it is
  left out, and one with somebody is 2px at least. Replies still on their way
  leave the bar and its words hollow (`SkeletonOutline`), so a card with guests
  keeps its height as they arrive; one with nobody invited gives some back.
  Replies that could not be read leave nothing. "Nobody invited yet" shows only
  once that is known.
- **Links go to pages the plan includes**: Replies, Run sheet, Seating.
- **An open card is marked by the tint alone**, as the Budget's open row is, the
  form under it included. The form's foot keeps the ground of a shut card.
- **The column rests on "Still to fill in"**: each event short of an address, a
  dress code, a photo or an end time, with a `dashed` button for each that opens
  the form at that field. With nothing missing it says "Every detail is in".
  Where there is no column it stands above the list and folds after three
  events, behind "Show 2 more"; with nothing missing it is not drawn there. A viewer's column rests on one line saying to
  pick an event.
- **The form asks in the order a host knows the answers**: name, when, where, what
  to wear, what guests read, photo, run of show, guest policy. Each link follows
  the words it belongs to, so Maps comes after Address and City, and Pinterest
  under the dress code. A time waits for its date and says "Pick the date first."
  Only a field a host might take for required says "(optional)".
- **Examples stand in a new event alone.** In a stored one an example in an empty
  field reads as something saved. They name invented places.
- **Save stays in reach.** The form's foot sticks to the foot of the column, or
  of the window under a card, and holds Save (gold), Cancel (`quiet`) and Delete
  (`quietDanger`, at the far end), on one line down to a 320px screen. What went
  wrong is said there, above Save, and so is what a reload could not keep. In the
  narrow frame, and on a window under 448px high, it does not stick: with a
  refusal on it, it is up to 188px tall.
- **What the page says is on the screen.** A message that outlives its form, as
  when someone else deletes the open event, stands above the list and is scrolled
  to, with focus on the count. A control that takes focus stops clear of the top
  bar and the tab bar, and a form's field leaves room for its label (`inView` in
  `EventsView.tsx`).
- **Errors wait for Save**, then stand under each field, and focus goes to the
  first. From then on each clears as its field is put right. A run-of-show item
  says its own as it is left. Where one line speaks for a group, as for the dress
  code's colours, each wrong control in it names the line as its description.
- **Save stores at once unless something would be lost.** Then a dialog names the
  event and lists what goes, as invitations and replies do with a delete. Delete
  always asks, has no Undo, and says where the event can be brought back from:
  Change history, under Spreadsheet. No toast follows either; a line out of sight says
  "Ceremony saved", the card shows the change, and focus goes back to it.
- **A photo is held until Save** like every other field, and a line under the
  picker says so with the file's name. A crop is stored as its
  own dialog is saved, since that dialog has its own Save.
- **A form under its card opens through `Reveal`** (§4) and closes at once. A
  press that asks for one field scrolls to it once the card has grown. Nothing
  else on the page moves but the colours of a card and its buttons: the replies'
  bar and the counts are read, so they stand still.
- **Spreadsheet takes the page's place** (`EventsSheet`): the import, Change
  history under it, and the owner's download, with "Back to events". Its one title
  is "Events from a spreadsheet". Focus goes there, and to Spreadsheet on the way
  back. Two buttons there download events: "Download events CSV" is a list to
  read, with guest counts, and "Download events to edit", beside the template, is
  the sheet that goes back in. The line under them says which is which.
- **Change history** says at its head which changes can be reverted. A row's word
  is Applied, Reverted or, where a revert of another change took it too, "Undone
  by a later revert"; "Partly undone by a later revert" where it wrote events and
  guests and one half stands.
- **The first load is `PanelLoading`**, as on Vendors, with no outline of cards.
- **A dress code colour is one line**: its name, its picker and ✕, as an item of
  the run of show ends. The picker has no "Use default", since a swatch has no
  default to go back to.

`FieldErrors` (`src/components/FieldErrors.tsx`) draws what is wrong with a
control `Field` cannot wrap, as `Field` draws its own. Two house fields take props
for this page. `DatePicker`: `errors`, said under the button
as `Field` says them; `opensOn`, the day the calendar opens on while no date is
set, which for a new event is the first event's; and `required`, which leaves out
Clear. `ColorPicker`: `required`, which leaves out "Use default", and
`labelHidden`.

`EventsView.in-view.browser.test.tsx` holds what is on the screen after a
reload, a delete, a save and a Tab, the foot on a short window, a card's height as
its replies arrive, and the open card in forced colours; `open-mark.browser.test.tsx`
holds the other lists'. `EventsView.bench.browser.test.tsx` holds the page at 320, 390, 768, 1024, 1280
and 1800px with the longest names and links, the move of a half-filled form
between the column and the card, right to left, forced colours and enlarged text.
`EventsView.pictures.browser.test.tsx` draws it in both ramps; its pictures go to
`e2e-artifacts/cire-host/events/`.

### A vendor's invite

A vendor's details have one button for the directory, in one place between
Budget and Enquire, and what it says follows the listing:

- **No listing:** "List in directory", with the vendor's name after it for a
  screen reader ("List in directory: Bower & Bloom").
- **Listed, and nobody has claimed it:** "Send invite again".
- **Its listing was deleted:** no button here and no Enquire. "No longer on Cire"
  stands over the buttons in `--text-muted` at the `base` step, and a co-host who
  can only look reads it too.
- **Any other listing:** no button. The details do not say why.

Both open the same panel through `Reveal`, set in by the row form's hairline: the
address, which is required, then the gold button and Cancel beside it, 34px. To
list, the address starts from the vendor's own and the button says "List +
invite". To send again, it starts from the address last used, the button says
"Send invite", and a line of `text-ui-sm` in `--text-muted` under them says "If
you change the address, the link sent to the old one stops working."

- **One place for what went wrong.** An `sm` `Notice` above the address says
  whatever stopped it, in words, with the form still open and filled. It is
  `danger`, but for a listing that was made and whose email did not send, which
  is `warn`. When the day's invites are used up and the address was changed, the
  notice adds "The link sent to the old address has stopped working.", and the
  panel opens on the new address from then on. When no answer came, it says the
  invite may have gone. The button follows the listing: once the vendor is listed,
  by this send, a co-host or another view, it turns to "Send invite", so one
  press sends the invite alone.
- **What went right** takes the form's place: one line that names the address,
  and "Done", which takes the focus the form's button held. Focus the organiser
  has moved elsewhere stays there. A long address breaks anywhere, here and in
  the notice.
- **An answer after the panel has closed**, or the view has gone, says what went
  wrong in a toast that starts with the vendor's name, as the budget panel does.
  One that went right says nothing.
- **While a send is out** the button says "Sending…" (or "Listing…") and a second
  press does nothing, in a panel closed and opened again too, or after leaving My
  vendors and coming back.
- **Closing hands the focus back** to the button that opened it, or to Edit when
  that button has gone.

`vendor-invite.browser.test.tsx` holds every state inside its service at 320, 390 and
1280px in both ramps; its pictures go to `e2e-artifacts/cire-host/vendor-invite/`.

### A vendor's budget

A budget line and a vendor can be linked from either side
([cire-budget](../../wiki/cire/cire-budget.md) §A line's vendor). Each side says
what the other holds, in the same figures:

- **In the vendor's details**, one line of `text-ui-sm` in `--text-muted` for each
  budget line: "In the budget: Flowers · quote $4,800 · $1,000 paid of
  $3,000". A vendor with none says nothing.
- **On the budget item**, the vendor's name leads the line under the item's own,
  and its details hold the choice of vendor. Someone who cannot change it reads
  "With Bower & Bloom" there.
- **Two quotes that differ are both said**: "Their quote is $5,000. This
  line's is $4,200." and a `link` button, "Use $5,000". The figure is on
  the button, because the press overwrites the line's own. Several lines are
  compared by their total, once, with no button: on the Budget, in the details of
  the first of them. It is a fact and not a fault, so it takes no colour and no `Notice`.
- **The details' Budget button** opens a panel set in by a hairline
  (`ROW_FORM_CLASS`), through `Reveal`.
- **The panel offers the shortest honest thing.** With no line this vendor could
  have, "Add to budget" is there at once. With an unlinked line in their
  category, a `Select` asks which line is theirs and starts on "Choose…"; "A new
  line" is one of its answers. A further line needs a name, and its hint says "It
  starts with no quote." Lines and vendors of the same category come first,
  under the category's name, and this panel never chooses one for the couple. Save with
  nothing changed sends nothing. Its Save is `outline` where "Add to budget"
  stands above it, since a panel has one primary button, and `primary`
  otherwise.
- **The reason stands above its field**, on its own line at every width, and
  describes the `Select` for a screen reader. A refusal is a `danger` `Notice`
  above Save while that panel is open, and a toast once it is not.
- **An add or a link closes the panel** and hands focus to the button that opened
  it; an add also says "Added to budget at $4,800" in a toast. On the
  vendor, Unlink keeps the panel open, with focus on the "Budget line" select, since
  linking another is the likely next press. On the budget item, a saved choice
  stays in the field, its Save goes, and focus moves to the field.
- **In an enquiry**, Add to budget gives way to "In your budget at $4,800",
  which takes the focus. When it has to ask about an older line the question
  stands in the button's place, with focus on its select.
- **A budget that cannot be read** is a `warn` `Notice` above the vendors, and no
  row claims to have no line.

`vendor-budget.browser.test.tsx` holds the panels inside their row at 320, 390,
768, 1024 and 1280px in both ramps; its pictures go to
`e2e-artifacts/cire-host/vendor-budget/`.

### The whole wedding as one download: Settings → Export

`WeddingExport.tsx`, at `#/w/<weddingId>/settings/export`, is how an owner takes
the wedding away as one ZIP, at every tier. The address is handed out beyond
the portal (a Musubi account's export, the flows that delete an account or a
person's Cire data), so the decisions below start from someone arriving on it:

- **A third Settings view, every seat's.** "Export", with lucide's
  `folder-down`, after Profile and Co-hosts, shown to every role. A view hidden
  from non-owners would send anyone else who opens the address to Profile
  without a word; shown, it tells them why there is no download. Settings' hint
  names it ("Profile, budget, co-hosts, and export"), so ⌘K finds it by
  "export".
- **One panel, the Profile panel's shape.** The `lg` card: `SectionIntro`
  ("Download the whole wedding", one line saying what the file is and that it
  works on every plan) and the action. "What's in it" is a card of its own in
  the side column (§5, A page that is a form or a card). The list is the archive's own
  `README.txt` in nine lines, at the prose measure in the secondary ink, then
  one line naming `manifest.json` in the code face, what is not included, and
  that the file holds guests' details.
- **One button that keeps its name.** "Download wedding", `primary` at `md`:
  the page's one commit. It is named the same in every state, so the press that
  starts a download and the one that takes another are the same control, and an
  end-to-end flow finds it by that name. While a download runs it stays in
  place, `aria-disabled` (never `disabled`, which drops the focus it holds),
  and nothing retries for the owner: after a failure the button is the retry.
- **Preparing.** Beside the button, what has arrived so far ("4.2 MB so far",
  decimal units, `data-numeric` so the figures hold their width), for the eye
  only: in a live region it would be read at every chunk. Under it, `Loading`'s
  line, "Preparing your download…", pulsing on the loaders' pulse until the
  archive ends, and one line saying many pictures can take a minute. The
  answer has no length, so the count is the only progress there is.
  This is not the look of Profile's per-module CSV downloads (`LockedExport`:
  the label becomes "Downloading…", the button is `disabled`, a toast reports):
  that pattern stays the look for short downloads, while the archive has no
  known length and can take a minute, so it keeps the button's name with
  `aria-disabled` (focus stays), shows `Loading` and the count, and reports in
  a `Notice`.
- **Saved.** A `success` `Notice` at `sm`: "Downloaded
  cire-wedding-<slug>.zip (4.2 MB).", the file name in the code face, which may break anywhere
  (a slug can be 60 letters with no hyphen). It sits in
  a `role="status"` region mounted with the page and named "Wedding downloaded"
  only while it holds the notice: a live region inserted with its words is read
  unreliably (`PaletteField` does the same).
- **Failed.** A `danger` `Notice` at `sm` with `alert`, worded by cause: not an
  owner (reload to see your access), no such wedding (restore it first), the
  download limit ("Too many downloads for now. Try again later."), the API
  failing, no connection, and an archive cut short ("…so nothing was saved").
- **Every notice at the prose measure,** sized to its words, so the saved line,
  a failure and the non-owner's note read as one column under the button
  rather than bands across a wide panel.
- **Anyone but an owner** sees the same page with an `info` `Notice` where the
  action would be: only an owner can download the whole wedding; ask one of its
  owners, and a prose link to Co-hosts, where they are listed. A helper's seat
  has no Settings: at this address it shows the same note, with no link, over
  the run sheet.
- **The delete dialog points here.** Its "Want a copy?" line links "Download
  the whole wedding" (`proseLinkClass`, accent) to this view, through the
  dashboard's own navigation, which puts focus on the module's heading; a
  modified click opens the address in a new tab.
- **No motion of its own.** The view fades in as every view does (§4, A view
  arrives by fading in), the line pulses as every loader does, and the saved
  and failed notices arrive at once, as every `Notice` in the portal does. The
  panel is taller than `createAutoSize`'s cap, so the few pixels the state adds
  under the button move the list below at once.
- **The other way to keep the wedding.** An owner reads, under the button, that
  deleting their Musubi account or removing their Cire data deletes a wedding
  only they own, with "add another owner" a prose link to Co-hosts in the
  sentence: the two things an owner on the way out can do, on one page.

### Leaving Cire: Remove my Cire data

`RemoveCireData.tsx`, at `#/remove-data`, is how a host leaves Cire and keeps
their Musubi account. The account menu opens it with "Remove my Cire data",
between "Security & passkeys" and "Sign out": a row like its neighbours,
because the page explains before it asks anything. The top bar names the
section "Your Cire data". The portal cannot run a step-up, so the screen has
two steps and a trip to Musubi between them; the decisions:

- **One column at 48rem** (`max-w-3xl`), on the page's left edge as Security
  sits, so the rows read as a list and not as bands across a 1280px page.
- **The step is the eyebrow.** "Step 1 of 2" or "Step 2 of 2", in readable
  gold as every eyebrow over a heading is, over the display heading "Remove
  your Cire data", then one muted line saying what to do on this step (§3: an
  eyebrow carries what the heading does not).
- **What happens, first and on both steps.** An `lg` card, "What happens", in
  body ink at the prose measure: every promise the removal makes, so the person
  reads them again on the step that removes. It is drawn once both lists have
  answered, so the guest part never lands above it; until then the loader
  stands alone under the header.
- **A guest's part comes first**, only when the account is linked to guest
  seats (or has just removed them): "Your guest invitations", a display `h3`
  with one muted line saying whose links the list holds, the promises as a
  plain list in body ink (the link goes, so Musubi no longer shows the
  invitation; replies lose the "signed in" note; the household's replies,
  names and notes stay with the wedding, ask the couple; you stay signed in
  and keep what you host), then one `sm` card per wedding, its name in the
  display face and "Linked to N guests here" under it, and a muted line for
  any past 200. Its own buttons sit under it: step 1's `primary` "Confirm on
  Musubi" (named "…to remove your guest links", since the host's has the same
  words), which asks no host answer, and step 2's `danger` "Remove my guest
  links". Done, a `success` `Notice` takes the list's place, read out as an
  alert, and focus goes to the part's heading; the person stays on the screen, signed in, and the
  5-minute Musubi confirmation stays valid so they can remove their host data
  in the same ceremony without confirming a second time. A hairline
  under the part divides it from the host's, whose card then reads "What
  happens as a host" and whose last promise points at the guest part. With a
  guest part, the muted line under the heading speaks for both parts. The
  host part never hides: a person with no seat can still remove the rest of
  their host data.
- **Weddings grouped by what happens to them**, each group under a muted
  `Eyebrow` with its count: "Deleted with your data" (the weddings they alone
  own), "You leave these" (another owner, or a lower seat), "Already deleted".
  Past 100 weddings they alone own, the list cannot tell which owned weddings
  have another owner, so owned rows sit under "You own these" and say "If no
  one else does, it's deleted". Each wedding is an `sm` card, on `none` when
  already deleted, as the wedding list's deleted rows are; its name in the
  display face, breaking anywhere, since a host wrote it; one line under it.
- **A wedding they alone own** carries, under its line, "Download wedding to
  keep a copy. Add another owner to keep it on Cire." — two prose links to its
  Settings views through the dashboard's own navigation — then the answer, the
  native box "Delete this wedding" (its name adds the wedding's). A wedding
  another profile of the account owns cannot be opened from this session, so
  in place of the links it says why and what to do: "Another of your Musubi
  profiles owns this wedding, and Cire opens with your main profile alone. To
  download it or add another owner, write to us at" the support address
  "before you remove your data, and we'll move it to your main profile." The
  address is a prose link that breaks anywhere, so it stays in its card with
  text at 200%; the screen's own `primary` and `danger` buttons wrap there
  too.
- **The list that says which weddings open here** is the dashboard's own, read
  apart from this screen's. Only once it has loaded without a wedding is that
  wedding called another profile's. While it loads, the rows draw their usual
  links. When it failed, the rows draw no links and no word of another
  profile, and over the groups stands the pattern this screen's own failed
  read uses, a `danger` `Notice` at `sm` and an `outline` `sm` "Try again":
  "Cire couldn't check which of these weddings you can open, so their links
  are missing. Try again." The button reads "Checking…", `aria-disabled`,
  until the read answers. A second failure is read out again and focus stays
  on the button; a read that answers takes both away, the links return, and
  focus goes to "Your weddings". With no wedding a link would open, it is not
  drawn.
- **"Delete every wedding only you own"** is a box on an `sm` card with the
  `accent` tone, first in its group, when there are two or more such weddings,
  one the list leaves out, or more than 100. Ticked, it disables each box
  below it. It answers only a list that draws it: when a later list hides it
  (the rounds already taken left one such wedding, or the weddings changed
  between visits), the answer is dropped, so no box shows ticked where it
  cannot be unticked.
- **A wedding whose Stripe account the person holds**, beside another owner,
  carries under its line, from the first step, "You connected the Stripe
  account money gifts are paid into. Hand money gifts to another owner or
  disconnect it in Money gifts before you remove your data." — "Money gifts"
  a prose link to that wedding's registry settings where its tier includes
  the registry, the words alone otherwise. A seat another profile of the
  account holds, which this session cannot open, says instead "To hand it
  over, write to us at" the support address "before you remove your data."
  Step 1
  refuses nothing for it: its list holds the signed-in profile alone, and
  another profile of the account may be the other owner. Step 2 refuses
  nothing on the screen either: the list was read before the press and can
  be stale, so the removal is sent and the API's 409 `holds_payout_account`
  decides. That 409 shows the refusal's own words as a `danger` line, after
  "Part of your data is removed already." past a round, reads the list again,
  then puts an inline `danger` `Notice` on each such row ("Hand this over
  before you remove your data.") and focus on the first one's link. Nothing
  here promises a step beyond Money gifts and Musubi's own confirmation.
- **One line about the whole screen**, a `Notice` at `sm`, under the list and
  over the buttons the person pressed: an answer missing (`danger`), the list
  changed under them (`warn`), the confirmation run out (`warn`), a failure
  (`danger`), a payout account to hand over first (`danger`), and on step 2
  with nothing else to say, "Confirmed on Musubi…" (`success`). A press with answers missing also marks each unanswered box:
  `aria-invalid`, an inline `danger` `Notice` as the box's note ("Tick this to
  go on, or add another owner first.", or "…or write to us first." on a
  wedding another profile owns), and focus on the first.
- **The buttons**, after a hairline: step 1's `primary` "Confirm on Musubi",
  step 2's `danger` "Remove my Cire data", each with a `quiet` "Cancel" after
  it. A pressed one keeps its place and its focus, `aria-disabled`, its words
  "Going to Musubi…" or "Removing…", and the list above is `inert` until it
  answers. A removal of more than three weddings the person owns takes
  several rounds; `Loading`'s line says so under the buttons.
- **Done** is not the dashboard: the person is signed out, so the page takes
  the sign-in page's shape, from the frame, header and heading classes
  `@cire/ui` exports beside the card's (`sign-in-card-class.ts`) — "Cire · Host
  portal" over a display heading, "Your Cire data is removed" at
  `leading-ui-tight`, since it wraps on a phone, and one opaque `xl` card with
  two lines and two `outline` pills, "Sign in again" and "Go to Musubi". Focus
  goes to the heading, which shows the house ring after keyboard use. "Go to
  Musubi" opens in the same tab, where every other portal pill that leaves the
  portal opens a new one (§7, `Button`): the person has just been signed out
  of Cire, and the page has nothing left to keep open.
- **The code Musubi sends back** is kept in the tab and taken out of the
  address before the portal checks the session, so a sign-in bounce carries
  `#/remove-data` and never the code (`lib/removal-code.ts`).
- **A chunk of its own.** The screen is a `lazy()` view behind `PanelLoading`,
  as the portal's other occasional screens are; the done page is a small module
  of its own (`RemovalDone.tsx`).
- **No motion of its own.** Every state arrives at once, as every `Notice`
  does; the loaders pulse as every loader does.

`tests/components/RemoveCireData.browser.test.tsx` paints every state at 390
and 1280px in both ramps and fails if anything runs past the page or the
column, a 90-letter wedding name with no space included. It also holds the
support address inside its card at 320 and 390px with text at 200%, and focus
on that address after a payout refusal on a seat another profile holds.
`tests/components/RemoveCireData.dom.test.tsx` holds the removal's rounds (a 429
between them waited out, a failure after one), the dropped answer, the
payout account refusals, the words for another profile's seat, the retry of a
wedding list that failed, and the guest part (shown only with links, its own
confirmation and removal, and the confirmation kept for the host part);
`tests/components/OrganiserApp.removal-code.dom.test.tsx` holds the code out of a
sign-in bounce.

### Whose account money gifts are paid into

A wedding's money gifts are paid into one Stripe account, which carries one
person's identity and bank, so handing it from one partner to the other is a
new account and the old one retired
(`docs/superpowers/specs/2026-11-17-cire-gift-payout-design.md`). The
portal's side is the Money gifts panel's row of actions
(`PayoutAccountActions.tsx`), the hosts panel's note on the holder's seat
(`PayoutHolderNote.tsx`), a line in the gift log, and the removal screen's
held rows (above). The decisions:

- **The actions join the panel's row of `md` pills**, after the onboarding
  control and before "Check again": the holder gets `outline` "Hand money
  gifts to another owner" and `quiet` "Disconnect"; another owner gets `quiet`
  "Replace with my own account". Each opens a centred `Modal` at `max-w-md`
  in the portal's dialog shape: the question in the display face at the `md`
  step, muted words, a `quiet` Cancel then the commit, right-aligned. The
  commit is `primary` ("Hand over", "Replace it") or `danger` for the one that
  disconnects. Each dialog says guests cannot give money until the next account
  can take payments, and that gifts already given, and any refund or dispute
  on them, stay with the account they were paid into.
- **The hand-over names who.** One other owner is named; several are a native
  radio group with nothing chosen, the commit `aria-disabled` and described by
  "Choose an owner first."; none says to make someone an owner first or
  disconnect, and draws no commit. A name breaks anywhere: a handle is one
  word. The names come from the seats, read as the dialog opens, with
  the one-owner line drawn hollow meanwhile.
- **An account no current owner holds** draws its status line as a `warn`
  `Notice` — the one money state that closed gifts without anyone here doing
  anything, and only an owner can act on it — standing, so no alert: "Guests
  can't give money right now. This Stripe account isn't held by a current
  owner of this wedding, so gifts would be paid to someone who no longer runs
  it. Use your own account to take gifts again, or leave money gifts off."
  Beside it, `outline` "Use your own account" and "Check again"; no onboarding
  control and no connector note, since the account is no one's to continue.
  The switch says "Available once an owner connects an account of their own."
  "Use your own account" has no dialog: gifts are already closed, and a
  confirmation belongs to what can still be lost.
- **A switch saved on is always usable**, so anyone who can edit can turn
  money gifts off, which the API never refuses; one saved off is locked while
  Stripe cannot charge, the site takes no money, or no current owner holds the
  account. Its line then says when guests get the option — "Guests are offered
  money once Stripe can take payments.", or "…once an owner connects an
  account of their own." — where a switch saved off says when it can be used
  ("Available once…"), since one saved on already can, to turn it off.
- **Whatever takes focus from a script shows the house ring**: the status line
  and the account question, as everywhere (§4, Focus).
- **What follows a retire waits for the dialog's close**: focus moves to
  "Connect an account" after a hand-over or a disconnect, and a replace opens
  the Connect choice, whose question takes focus. The native dialog keeps the
  page inert until it has closed, and hands focus back to the button that
  opened it, which the retire removed.
- **The holder's seat** in the hosts panel (an owner reading only): its role
  select and Remove are described by a note on a line of its own under the
  row, muted at the `sm` step, with "Money gifts" a prose link where the tier
  includes the registry. Neither is disabled: the mark comes from the list's
  read and can be stale, so a press is sent and the API's 409
  `holds_payout_account` decides; that refusal toasts the note's sentence and
  puts the select back on owner. The holder's own step-down and "Leave this
  wedding" take the same treatment, the leave's note under its button, and
  the leave still asks first. A handle in a row breaks anywhere rather than
  run past it.
- **The gift log** says under a gift paid into an earlier account, in the
  muted ink at the `sm` step, as the refunded line beside it: "Paid into an
  earlier Stripe account. Any refund comes from that account."
- **An editor is told nothing** about whose account it is: no note on any
  seat, no retire control, and an absent holder's account reads as one Stripe
  has not finished with.
- **No motion of its own.** The dialogs are `Modal`'s own rise and exit (§4);
  the notes and lines arrive at once, as every `Notice` does.

`tests/components/RegistrySettingsView.money.browser.test.tsx` paints the
absent and holder views, the hand-over dialog with a 55-letter handle and the
holder's seat at 390 and 1280px in both ramps; `RegistrySettingsView.dom.test.tsx`,
`HostsPanel.dom.test.tsx` and `RegistryView.dom.test.tsx` hold the rest. The
`cire-registry-money` end-to-end flow follows the holder's note to Money
gifts, checks that focus lands on "Connect an account" after a hand-over, and
shoots the holder's seat, the holder's own seat, the panel after a hand-over
and the panel after replacing an absent holder's account.

### A wedding's guest list close to its three years

`GuestDataBoundNotice.tsx` warns a wedding's owners and editors when Cire's
guest-data sweep is within 90 days of deleting its guest list three years after
the wedding was created, or past that day: the wedding has an event whose date
and time Cire cannot read, or no events (the owner's choice on
englishstreetventures/osn#2416). The decisions:

- **One banner over the whole dashboard,** above the module shell and on every
  module, so a host who opens straight onto Guests reads it too. Not sticky: it
  scrolls away with the page. A helper's run-sheet seat has none.
- **Only a seat that can fix it.** The API sends the bound to owners and
  editors alone, and the notice checks `surfacesFor(role).canEdit` as well, so
  a viewer, who cannot set a date, never sees it.
- **A `Notice` at `md`, at the prose measure** (`max-w-prose`), `warn` from 90
  days before and `danger` once the day has passed, so the mark changes shape
  as well as colour. One there when the dashboard first paints is a standing
  note. One that appears, or changes state, after that does so in answer to a
  save the host made with focus in the editor below it, so it mounts afresh as
  an `alert` and is read out.
- **Three parts:** a first line in medium weight saying what happens and from
  when ("From 30 November 2026, Cire will delete this wedding's guest list.",
  or "Cire is deleting this wedding's guest list."); a sentence saying what the
  guest list holds, why the three years apply (naming up to three events Cire
  cannot date, then "and N more"; "Untitled event" for one with no name), and
  what ends it, breaking anywhere (`wrap-anywhere`), since an event's name can
  be one long word; and an `outline` `sm` button, "Edit events" or "Add an event",
  that opens the Events page through the dashboard's own navigation, so the
  unsaved-changes guard still asks. The fix is never worded as a reprieve: once
  every event reads, the guest list is kept until a year after the wedding's
  last event, "which may be sooner".
- **The day is the reader's.** The API sends the first instant the sweep may
  delete; the notice prints its date in the reader's own zone, `en-AU` long
  form, and does no date sums of its own (`lib/guest-data-bound.ts`).
- **It goes as the fix lands.** A save that adds, removes or moves an event reads
  the wedding list again (`onEventTimesChanged`), so the banner leaves on the save
  that dates the last event, with no reload. Another tab clears at its next
  read of the list.
- **It arrives at once and shrinks away** (the owner's choice, 2026-11-19,
  englishstreetventures/osn#2416, for this one banner). It arrives with the
  dashboard, or with the save that brings it, at once, as every `Notice` does.
  When the save that fixes the wedding clears it, it does not go at once: the
  editor the host is looking at sits below it, and would jump. It takes
  `hidden` and `inert` together, so its button can be neither focused nor
  pressed from the first frame, and shrinks to nothing and fades on
  `--dur-base` with `--ease-out` (150ms at a desk, 200ms on touch) while the
  space under it closes with it (`bound-leave`, §4). Under reduced motion it
  goes at once.

`tests/lib/guest-data-bound.test.ts` holds the words (the names, the reader's
zone, an unknown state); `tests/components/GuestDataBoundNotice.dom.test.tsx` holds
who sees it, when it is an alert, and that a cleared one is hidden and inert
while it leaves; `GuestDataBoundNotice.browser.test.tsx` keeps a 200-letter
name inside the banner at 390 and 1280px and holds the shrink and the
reduced-motion path;
`tests/styles/pill-contrast.browser.test.tsx` holds the `outline` pill's word
at 4.5:1 on both tints; `OrganiserApp.dom.test.tsx` holds the announce on a save,
and a save's re-read against an older read. The `cire-event-details`
end-to-end flow shoots the `warn` banner, for each reason, at 390 and 1280px in
both ramps and the `danger` one at 1280px, and clears the banner by saving a
fix.

### A month: `MonthField`

A month and a year for a day nobody has to know yet (`MonthField.tsx`): the
wedding's month in Settings › Profile.

- **A `Fieldset` with the visible label as its legend**, holding two `Select`s at
  `size="form"`, 34px, on one line at every width, 3 to 2 with an 8px gap. No
  `<input type="month">`: Firefox and Safari on a computer draw it as a plain
  text box.
- **The selects show no labels of their own.** A screen reader hears "Month" and
  "Year" inside the group the legend names, and the hint as the month's
  description.
- **"Not decided" is an answer, not a placeholder.** It is the month's first
  option, in full ink, and is never an error.
- **No half answer.** With no month the year is disabled and shows "Year". A
  month chosen then takes the year it next comes round in, or the year last
  shown. "Not decided" empties the year.
- **The years** run from this one to ten ahead. A stored year outside them is on
  offer in its place.
- **A month that has passed is not offered**, unless it is the one saved.
- **Read-only it is one `readOnly` `Input`**, "June 2027" or "Not decided", with
  no hint.
- **The hint** is `text-ui-sm`, `--text-muted`, under the pair.
- **Nothing moves** when a month is chosen or cleared.

`MonthField.dom.test.tsx` holds the answers and the names;
`SettingsPanel.month.browser.test.tsx` the line and the heights at 390px and
1280px, the keyboard, and the read-only and saving states, with pictures.

### A city: `CityField`

A town found by typing (`CityField.tsx`), and the country it brings: an event's,
under Address in its form (§7, The Events page). It is the shared `Combobox` with
`chosenOnly`, the `Notice` of a list that did not load, and in an event's form
(`EventCityField.tsx`) one line about its clock.

- **A row names the town, its region and its country**, "Richmond, Victoria,
  Australia". Once chosen, the field shows the town and the country alone. Two
  rows that would read the same add their zone's name.
- **The hint** is "The nearest town will do. City names from GeoNames.", and stays:
  the list's licence asks for the credit.
- **The list says what it needs.** "Type the first letters of a town." with too few
  letters, "No town of that name. Try the nearest one." for none, and nothing about
  loading.
- **Text that means no town is refused, and stays**: "Choose the town from the list,
  or clear the field.", with the focus in the field, when Save is pressed. Nothing is
  sent and the form stays open; an error higher in the form takes the focus first.
  Over a list that did not load it is "Try again, or clear the field." Typing clears
  either.
- **A list that did not load** is an inline `danger` `Notice` under the hint, "Could
  not load the list of towns.", with a "Try again" that puts the focus back in the
  field. The list draws no panel then, so the sentence shows once and nothing covers
  the action.
- **A line says which clock the event is on**, `text-ui-xs` in `--text-muted` under
  the hint, in a polite live region. A town moves a new event's: "This event is now in
  India time (GMT+5:30), set under Time zone." A saved event keeps its own: "This event
  stays in Sydney time (GMT+11). Change it under Time zone.", and nothing is said when
  the town's clock shows the same hour. A zone is named in words, "France time", and
  one that is always on GMT is "GMT" alone. While the field has focus the line is
  scrolled clear of the form's foot, at once and only if it is hidden.
- **Escape after the field is emptied puts back the city and the clock with it.**
- **Nothing is animated** but the list, which opens as every menu does.

`CityField.browser.test.tsx` and `EventForm.city.browser.test.tsx` hold the
answers, the focus and the words, with pictures at 390px and 1280px in both ramps.

### Setup: one question to a page

A new wedding is set up in six pages: the names, the partner, the country, the
month, the size and budget, and the plan (`src/components/setup/`). Beside the
question, the invitation is made on a linen desk from the answers. What each page
saves, its address and how it ends are in
[cire-organiser](../../wiki/cire/cire-organiser.md); this section is the look.
Its motion is §4, Setup's motion.

#### The window

- **It covers the whole window**, over the dashboard, as one scroller
  (`[data-setup]`, z-40), and is drawn into `<body>`: inside the page's own
  container, some browsers pin a fixed box to that container and not to the
  window. What it covers is `inert`.
- **While it shows, `<html>` carries `data-setup-open`.** The page beneath does not
  scroll, the root gives up its scrollbar gutter (§5) so the picture reaches the
  window's edge, and the phone's tab bar is hidden. All three come back as it
  goes.
- **The ground takes the month's colour.** Once the desk is lit, the page is half
  `--bg` and half `--air`, a pale tint of the month's cloth, in both themes. The
  fields have no fill, so they turn with it. The foot, where it is stuck, is
  painted in it.
- **The bar** holds the wordmark, "Back", and "Finish later" at its end; on the
  names page "Not now" stands alone. The wordmark is not a link here. It draws
  no rule and no fill, for the picture runs under it, on a quiet patch of
  the ground behind its words. Its two buttons are `bare` and take the full ink,
  `--text`, from `scene.css`: a named exception to a variant's own ink, since the picture
  runs under them. Their height is `Button`'s own and the touch
  sizes' (below), with none set here. The bar never leaves the window.
- **From a 56rem frame up** the picture has the left of the window and the question
  the right, centred in the height. **Under it** the picture is the bar and
  a band beneath it, 30% of the window's height between 8.5rem and 17rem, across
  the top, and it stays there while the page scrolls beneath. The width is
  written once, in `scene.css`, which says the layout in `--layout`; script asks
  for it there (`setup/layout.ts`).

**In a short window the picture gives way first.** `follow-keyboard.ts` watches
the height in sight, a phone's keyboard taken off:

| In sight                                 | What changes                                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| under 500px, in a frame under 56rem wide | `data-tight`: the picture is a strip behind the bar, 22% of the height between 4.75rem and 7rem     |
| 320px or less, at any width              | `data-low`: the foot scrolls with the page, for one stuck in sight would leave the question no room |

Both go by the height alone. A picture that changed with the focus would move a
button from under the press that took the focus.

**The page queries the viewport in five places**, where the rest of the shell
queries its container (§5): the pointer and the 40rem width for touch sizes
(below), a hover, less motion, a contrast theme, and a height of 43rem or less,
where a desk's foot sticks. Each asks about the device or the window and not about a box.

#### The step, the question and the foot

- **The step line** stands over the question in the muted ink at `text-ui-sm`, with
  tabular numerals: "Step 3 of 6". The total waits for the catalogue, since the
  plan page is there only when plans are for sale; until then it says "Step 3".
- **The question** is the page's one `<h1>`, in the display face at `text-ui-xl`.
  It takes the focus as the page is drawn and shows no ring, being nothing to
  press. Its description is the step line.
- **A page is 30rem wide**, the plan page 60rem.
- **The foot** holds the way on, `primary`, and beside it "Skip for now", `subtle`,
  on the pages that may be skipped. Under them come a line about the payment and
  what was wrong with the last press. In a narrow window it is stuck to the
  window's foot and clears a phone's home indicator; on the plan page it draws a
  hairline there, since the cards run under it. At a desk it stands under the
  fields, and sticks on the plan page and in a window 43rem tall or less.
- **What has been answered** is a list named "Your wedding so far": under the
  picture at a desk, beside the step on a phone. What the picture shows already
  is there for a screen reader only. On a phone that is all but a co-owner's
  line: the guests, the budget and the plan are read out and not printed.
- **Touch sizes.** In a window 40rem wide or less, or with a coarse pointer, a
  field is 46px, a button at least 44px, and a field's type 16px, under which iOS
  zooms the page. These are setup's alone; the portal's other fields keep §4's
  34px. A row in the country's list or under the partner's handle is at least
  44px there too, wherever the field stands. Only the link inside a refusal's
  words keeps its own height.

#### The scene

The invitation being made (`setup/scene/`). It is a picture: hidden from assistive
technology, holding nothing that takes focus, and saying nothing that is not
also in words on the page. Nothing waits for its files; one that does not arrive
leaves the plain cloth.

- **One drawing at any size.** Every length in it is in `--u`, a hundredth of the
  card's width.
- **What is on the desk.** The names are inked on the card as they are typed. The
  seal is blank until the partner page is behind, and then carries their
  initials. The country is a stamp. The month is set under the names, with the
  time to go. Guests are envelopes: one each up to ten, then fewer as the number
  climbs. The plan is the envelope's paper and its lining.
- **The month lights it.** Each month has a cloth dyed for its season, a sun, a
  tree whose shade falls across the desk, and most have something fallen on
  the cloth. The month pointed at shows before the one chosen. With a
  country and no month, it is the month it is now; with neither, the cloth is
  plain linen.
- **Seasons are the country's own** (`calendar.ts`): one row of twelve letters for
  each kind of year. A capital is a season somebody has checked the name of,
  so the page says "Winter in Australia". A small letter only colours the desk,
  and the page names no season. Checking a country's names means moving it to a
  row of capitals.
- **Its own colours.** The paper, the wax, the cloths and the shade are literal
  colours, as the paper sheet's are (§5): they are things, not parts of the
  interface. Each has a light and a dark form, which a contrast theme keeps, as
  it keeps a photograph's; there the picture's edges run out into the system's
  own ground.
- **Contrast.** Every word over the picture is held at 4.5:1 in both themes, in the
  light of every month a test opens. The foil "&" between the names is the one
  exception, at 3.2 to 3.7 on the card: it is ornament, 3:1 its floor, and the
  owner kept the gold.
- **The pictures** are 253 files, 1.5 MB together. A month's are fetched when
  its light first shows, and of what falls on the cloth only the pieces this
  width shows; none is in the portal's first load. Nobody edits one by hand:
  [`scripts/setup-scene`](scripts/setup-scene/README.md) draws them.

_Measured 2026-12-24 — `ls` and `stat` over `src/components/setup/scene/pictures`_

#### The month: `LightPicker`

Setup asks for the month with twelve tiles; Settings asks with two lists
(`MonthField`, above). The two offer the same months.

- **Six tiles across**, 3.25rem tall, 8px apart, at the 14px field corner, each in
  its month's light where the couple live. Each is a radio in a label, so the
  arrow keys move through them and the desk follows.
- **The chosen tile** has a `--gold-ink` edge and a 2px ring of it. In a contrast
  theme it is a 3px outline in the system's highlight.
- **Pointing at a tile lights the desk** after 110ms, and leaving the tiles gives
  the chosen month back after 60ms, for a mouse only.
- **A month that has passed** keeps its place with a dashed edge and no light, is
  disabled, and says so in its name and its `title`. The one saved stays open.
- **"We haven’t decided"** is a wide pill-ground row under them, and is what stands
  chosen until a month is.
- **The year** is a list on the legend's own line, from this year to ten ahead. It
  opens on this year until July and on the next from August.
- **One line under them** says the season and the time to go, or that the month can
  wait. It is announced.

#### The country, and the currency: `Combobox`, `CurrencySelect`

`Combobox` (`@cire/ui/combobox`) is one choice from a list that narrows as
you type: a form field over the portals' menu, the likeliest row first and lit.
Two fields use it: the city (§7, A city) and the country
(`CountryField`), found by its name or another name for it, with its currency's code
at the row's end for the eye alone.

- **Text that names no country is refused, and stays.** The field turns to its
  error, "Choose a country from the list.", keeps the text and takes the focus,
  and nothing is sent. Typing clears the error; leaving the field does not, or
  the button would move under the press that left it. Text that can mean only
  one country is taken.
- **Clearing the text clears the choice.** Escape closes the list and puts the last
  choice back.
- **The line under it keeps its height** (`[data-country-line]`), so no choice moves
  the button: three lines, four in a page under 20rem and two from 32rem. A
  guess whose currency cannot be shown takes five, or three from 32rem.
- **A guess says it is one**: "We guessed from your device’s time zone, so change it
  if it is wrong."

The currency is a plain `Select`, by name, the couple's own first under "Where you
are based". A name too long for the box ends in an ellipsis, clear of the arrow.

**In Settings › Profile** the two stand beside each other and neither changes the
other. An owner changes both. Everyone else sees them as `readOnly` `Input`s, and an
owner sees the same two boxes until the lists arrive, so nothing moves.

#### The plan cards

One card a plan, in the order Ivory, Gold, Crimson. Only plans with a price are
drawn; those whose prices are being read are drawn hollow (§4).

- **A press anywhere on a card chooses it.** It is a block pressed to choose (§4):
  a `Card` at the `wash` fill, a `--gold-mark` edge and ring on the chosen one, a halfway
  edge under the pointer. The name's label covers the card, and the radio lies
  above it.
- **The radio is gold.** Its `accent-color` is `--gold-mark`, 4.6:1 or better on its
  card in light and 6.4:1 in dark, in every month's light. It is the only box in
  the portal that is not the browser's blue (§4): the card round it is already
  marked in that gold, and a blue dot inside it would be a second mark.
- **The ring for the keyboard is the card's**, 4px off, since the card is what a
  press takes.
- **On a card**: the name in the display face, the price, "paid once" where there is
  one, how many guests, and under a hairline what it adds. When the couple expect
  more guests than it holds, a `warn` line says so.
- **Three shapes, by the cards' own box** (`setup-plans`): one above another; from
  28rem still so, with what a plan adds beside its price; and from 38rem three
  across, sharing their rows, so prices and lists stand level.
- **No plan is recommended**, by a badge or otherwise. Ivory is chosen at first.

_Measured 2026-12-24 — `Setup.contrast.browser.test.tsx`, the chosen plan's radio
over the card and the page, for every row of years, month and theme_

#### The way back in

**"Setup is not finished."** and the link "Finish setting up" (`FinishSetupLink`)
stand over every module of the dashboard, for an owner, until setup is finished.
The words are muted at `text-ui-sm`, the link an `outline` at `sm`, 16px apart, the
link under the words where both do not fit.

#### What holds it

`Setup.browser.test.tsx` holds the layout, the cards and the touch sizes;
`Setup.pictures.browser.test.tsx` that nothing is cut off, and with
`VITE_SETUP_PICTURES=1` it draws every page;
`Setup.contrast.browser.test.tsx` the words and the radio;
`Setup.scene.browser.test.tsx` and `Setup.scene-loading.browser.test.tsx` the desk;
`Setup.finish.browser.test.tsx` the last press; `MonthPage.dom.test.tsx` the months
offered; `scene/seasons.test.ts` the season table. `@cire/ui`'s
`combobox.browser.test.tsx` holds the field.

### An optional field, and an empty list

**An optional field says so in lower case.** A field's label is spaced small
caps; "(optional)" after it is `optionalLabel` (`src/lib/optional-label.tsx`):
the same words at the body's tracking, in lower case. Written into the caps,
"PRICE (OPTIONAL)" doubled a short label and wrapped in an add form's narrow
column, setting that field's label a line above its neighbours'. The label's
accessible name is unchanged.

**An empty list is an `EmptyState`, not an italic line.** The budget's items,
the gift list, the gift log, the vendors, the enquiries and a checklist with no
task at all draw `@shared/ui`'s `EmptyState`: a title, one sentence on how to
fill it, a dashed box. The vendors, the enquiries and the checklist draw it only
once the list is read, so a failed read never says there is nothing. A
checklist with no tasks draws one, not one per group; its next 30 days, empty
beside groups that are not, say "Nothing due in the next 30 days." in the
muted ink, upright.

### The couple's questions

Guests → Questions (`QuestionsView.tsx`) takes the FAQ editor's pattern: rows
with a grip, and a form that opens in a row's place.

- **A row** is a compact row at `p-3`. The prompt is ink at the base step. Under
  it, muted at the small step, one line says the kind, who answers and how many
  have ("Meal choice · each guest · 12 answers"). The choices on offer follow in
  ink, as one wrapping list. Prompts and choices wrap anywhere and take their
  own direction (`dir="auto"`).
- **Its actions are words**: Edit, Retire (or Restore) and Delete, borderless
  `sm` buttons, `subtle` and `bareDanger`, at the row's top right and under its
  words below a 36rem panel. An action the API would refuse is not drawn: no
  Delete on an answered question, and no Edit on one with no choices. One
  sentence under the list says why and what to do instead.
- **With nothing asked** the `EmptyState` says "No questions yet", with "Add a
  question" as an `outline` `sm`; under a list the same button is `dashed`.
  Someone who may not add one reads who can instead of what to ask.
- **An open question or a new one** is the nested form box, `border-gold/30` on
  the surface at 60%, 6px, `p-4`, as the reply editor's. The kind and who
  answers come first, as vertical native radios, under the sentence that neither
  can change later. A radio that cannot be chosen is disabled, with its reason
  as its description. A field's own button ("Add choice", a choice's ✕) sits
  centred on the field, inside its `Field`, so an error under it moves neither.
- **"Save question" and "Cancel" show once a word has changed**; until then one
  "Done" closes the form. Retiring, restoring and deleting are sent at once.
- **At a limit a muted sentence stands where the control was**, never a disabled
  control with no reason.
- **Retired questions** sit under their own `h3`, "No longer asked", in the
  display face at `md`, with a sentence on what guests still see. Their rows are
  the same, with no grip and no Edit.
- **Below Gold** an `info` `Notice` stands over the list, which is read only. An
  owner's holds "Upgrade to Gold", a `primary` `sm`, as its `action`, which
  opens `UpgradeDialog`. A viewer gets no notice.
- **An answer that comes back late** touches only what sent it. A save that
  lands once another question is open, or the same one again, updates its own
  row and leaves the open form alone. The focus moves only from the form that
  closes, or from nowhere. A refusal is said on the row, or in the form, it is
  about; when its event is no longer on screen, in an error toast that begins
  with the event's name.

Nothing new moves here. A form opens at once in its row's place, and a new
question's under the list, as the FAQ editor's do: neither is a panel growing
inside a row, so neither takes `Reveal` (§4). A row settles after a drag and fades back after Undo,
both as §4 has them; a question that is added, retired or restored changes
place at once, and a toast says so.

### The couple's answers

Guests → Answers (`AnswersView.tsx`) reads one event at a time: the meal first,
because a caterer's count is what most couples come for, then the other
questions in the order guests are asked them.

- **A question** is its prompt as an `h3` in the display face at `md`, with a
  muted line under it: "Meal choice · 73 coming", "12 people", "4 households".
- **A choice** is a `Disclosure` on the page, so at the 16px corner (§4): its
  words, and its count muted at the right in tabular figures. Opened, it lists
  who chose it. A choice nobody made is the same box with no chevron, its words
  on the same line as the others'.
- **A person** is their name on one line, cut short where it runs out, and under
  it one muted `text-ui-xs` line with the household and, under "Choose again",
  the dish they had.
- **Who the meal waits on is never folded.** "Choose again" (their dish is off
  the menu) and "No choice yet" are plain lists under the dishes, each with its
  count and a sentence. For an editor each line ends in "Edit reply", a
  borderless word, which opens the reply's form under that line.
- **The page knows only a name**, so the form is drawn hollow on a sample yes
  (`ReplyFormSample`) while the reply is read. A read that fails is a `warn`
  `Notice` with "Try again" and "Cancel".
- **Sixty names, then "Show all 70".** The person whose form is open is drawn
  wherever they stand in the list.
- **Search narrows names, never counts**, and opens each choice holding a match
  once the typing pauses. A choice with no match says "Nobody here matches."
  While a search is on, the page's opening line says "Counts are for everyone."
  and how many it found, so nothing below it moves.
- **Downloads are one `Download` menu**, an icon alone on a phone. Each item says
  what it holds and, where the file is cut, at how many rows.
- **Retired questions** follow a rule and "No longer asked", in the questions'
  own heading, with each prompt a step down.
- **Below Gold** a notice says guests are not asked, and gives an owner "Upgrade
  to Gold", as on Questions.

Nothing new moves here: a `Disclosure` opens as it does elsewhere (§4), and the
form opens at once in its place, as the reply form does on RSVPs.

### The form a reply is recorded in

`RecordReplyForm.tsx`, in the side column on RSVPs, inside the guest's block
where there is no column, or under their line on the Answers page. In the column
the card is its frame and the heading says whose reply it is, so it draws neither
of its own. On RSVPs its dietary needs are pills in both places; on Answers, from a
wide panel, a popover. Its parts come in the order a host asks them on the phone:
status, dietary requirements, the guest's questions, the household's under a
muted eyebrow, and then the one box for consent beside the button that saves.

- **A question** is its prompt in ink at the base step with "(optional)" muted
  after it, then native radios, or one field for text. "Clear" is a borderless
  word beside the prompt while there is an answer to clear. Yes and No sit in one
  line; choices stack.
- **An answer that can only be cleared** is shown in words, muted, with "Clear"
  beside it. Cleared, it says "Cleared when you save", with "Undo".
- **A note about what is on file** is plain muted text. A `warn` `Notice` is for
  what needs the host: a choice no longer on offer, or questions that could not
  be loaded.
- **A refusal sits above the buttons**, inline in the danger tone, and the field
  it is about takes `aria-invalid` and points at it.
- **Opening another guest's form closes this one, and a save still out goes on.**
  Landed, it changes its own row and nothing else. Refused, it has no form to say
  so in, so an error toast does: "Ada Sharma's reply was not saved.", then the
  reason, or "Open it and record it again." When the connection goes before the
  answer: "Ada Sharma's reply may not have been saved. Open it to check."
- **The confirmation before a deletion** is the centred `Modal` at `max-w-md`:
  "Record a no for Ada?", one sentence that names what goes, "Cancel" with the
  focus, and "Record the no" in `danger`.

**A text button's touch size.** A borderless word in a row (Edit, Retire, Clear)
is 24px tall and, below `md`, takes a 44px target from a pseudo-element over the
row's own padding (`TOUCH_TARGET`, `src/lib/touch-target.ts`). The row needs
10px of padding or gap above and below it, so two targets never meet. Beside a
`touch` group of radios it needs 11.5px more, since the group's own targets
reach that far past its words: below `md` the reply form puts 22px between a
prompt and its radios, 10px between a prompt and a text field, 32px between one
question and the next, and 12px more under the last of them, before the consent
box.

### A name offered from a link

`GiftNameField` (`src/components/GiftNameField.tsx`) draws the name of a gift to
reserve in the gift list's add form, and any gift's or fund's in the form that
edits it. While the name is empty and the gift's link leads to a page whose title
is known, the title is offered under the name: a `sm` `tile`, "Use the page's
title" in the muted ink over the title in the body ink. The field stays empty
until the tile is pressed, because a page's title is often wrong as a gift's
name and an empty field shows what is missing.

- **The whole title, wrapped anywhere, never cut.** What is read on the tile is
  what the press puts in the field, 200 characters at most.
- **Under the field it fills**, in the name's own column. The other fields of
  the row hold still: both forms line their fields up on the labels
  (`items-start`), not on the foot as `FIELD_BAR_CLASS` does. The column is
  at least `min-w-60`, so on a phone the name has a row to itself.
- **It grows in through `Reveal`** (§4), since nobody pressed for it and the
  fields below move down; it goes at once.
- **Nothing is said when there is nothing to offer.** A page with no title, a
  refused link and a failed read show no notice and no wait. A title that
  arrives is spoken politely, with where its button is, as text only a screen
  reader hears.
- **The press moves focus to the name**, caret at the end, where a shop's own
  words usually are.

`tests/components/GiftNameField.browser.test.tsx` measures both forms at 390 and
1280px in both ramps and leaves screenshots in `__screenshots__/`.

### Two rules that apply to all of them

**Anything spread onto an element takes `SafeProps`.** Solid's `HTMLAttributes`
includes `innerHTML`, `innerText` and `textContent`, and dom-expressions assigns
`innerHTML` unescaped. `SafeProps<E>` (`shared/ui/src/ui/props.ts`) is
`ComponentProps<E>` with those three removed, so a call site cannot pass
unsanitised markup through a primitive without noticing.

**Colour never carries a meaning on its own.** The error and warn tones are the
closest pair in the palette, and about one host in twelve cannot tell them apart.
Every state that reports an outcome pairs its hue with a shape and a word.

### Testing them

`RunSheetView.browser.test.tsx` and `RunTimeEditor.browser.test.tsx` measure
the two screens above at 390 and 1280px in both ramps — every marker on the
thread, the holders' column, an event's run of show inside its band and past
the thread, every word at 4.5:1 on what it is painted over,
the popover inside the screen, Tab inside the popover — and leave screenshots
in `__screenshots__/`. `NotesField.browser.test.tsx` holds the notes field to
the same, with its list open and closed, and on a 375 by 667px phone at five
heights down the screen: the field holds still while the list opens and
filters, and the list never covers it.

`shared/ui/tests/` asserts what a call site can rely on — that the variants differ
from each other, that props reach the DOM, that the accessibility wiring is
there, and that the one piece of arithmetic in the set is right. It does not
assert class strings: that pins the current answer rather than the contract, and
turns every move of the design into a test edit.

### A badge that explains itself

A badge whose meaning is not obvious sits inside `@shared/ui`'s `Tooltip`. The
badge becomes a button, a tab stop, and a screen reader hears the explanation
once, as its description; a mouse user sees it on hover and a keyboard user on
focus, in a panel on `--surface-raised` at `text-ui-xs`, the focused badge
ringed inside its own edge (§4, Focus). Pressing it does nothing but close the
panel. The owner chose the tab stop for every `Tooltip` badge (2026-12-14,
englishstreetventures/osn#2803). An explanation a host needs in order to act
goes in visible text instead. Never a `title`: Chrome would hand a screen reader the words a
second time. `wiki/shared/component-library.md` §`Tooltip` has the rest.

Where a badge repeats once per household or row inside the module shell — a
household's Opened, Sent or Deactivated, a co-host's role — it is a `TipNote`
(`ActionTip.tsx`) instead, which shows the shell's one panel rather than a
panel of its own. It takes `Tooltip`'s label classes (`tooltipLabelClass`, from
`@shared/ui/ui/tooltip-classes`) and
behaves as `Tooltip` does: a button and a tab stop,
described once by its explanation, the panel at once on keyboard focus, the
ring inside the badge's own edge, a press that only closes the panel, and an
Escape that closes the panel alone when the keyboard opened it or a dialog or
popover holds it (the owner, 2026-12-15, englishstreetventures/osn#2803).

A host on a phone cannot hover a badge, and a host at the keyboard has to
reach each one. Where the badges are icons with nothing written beside them —
the RSVP meta line's provenance — one button in the view bar opens a key that
names every one, with what it says: "What the reply icons mean", a 28px
`info` glyph on the bar's icon button (`bar` at `icon`), the last control in
the bar's second row (on a phone, in the search row, the owner's download
after it), on the raised surface while the key is open, its panel the marks' own words on the floating depth (§4,
Depth). One stop for the page that names them all.

On a guest's meta line (§Names and meta lines) a provenance badge is an icon
with nothing written beside it, at `--text-muted`, 14px, stroke 1.75: its name
is hidden text inside it, its explanation the tooltip, which a Tab onto it
shows. Host-entered is
`user-round-pen`, Host-updated `pencil-line`, Household-entered `users-round`,
a linked musubi `link-2`. "New" stays a word — gold-ink, tiny caps, no box —
because it says what to look at, and a dot would leave colour alone to say it.

### Status marks

Iconography carries the state (the owner's lead: Flighty). A state is a filled
circle with a glyph, then its word in tiny caps — `text-ui-xs`, medium,
`tracking-ui-wider` — with no outline, no box and no border round the word
(`StatusMark.tsx`). The four tones:

| Tone    | Circle                              | Glyph                | Word           | Used for                              |
| ------- | ----------------------------------- | -------------------- | -------------- | ------------------------------------- |
| `yes`   | solid `--status-yes` (gold)         | `--on-gold`          | `--gold-ink`   | Attending; Opened (an open envelope)  |
| `no`    | deep muted red `--status-no`        | `--status-no-ink`    | `--error`      | Declined (`x`); Deactivated (`ban`)   |
| `maybe` | bronze `--status-maybe`             | `--status-maybe-ink` | `--text-muted` | Maybe (`?`); Sent (a closed envelope) |
| `none`  | an empty 2px ring in `--text-faint` | —                    | `--text-muted` | No reply                              |

Contrast, measured from the ramps (`GuestsMarks.browser.test.tsx` holds each
glyph at 4.5:1 on its painted circle, in both themes, though a glyph owes 3:1;
the words are contract inks):

| Pair                                        | Dark    | Light  |
| ------------------------------------------- | ------- | ------ |
| `--on-gold` on `--status-yes`               | 6.61:1  | 9.18:1 |
| `--status-no-ink` on `--status-no`          | 7.66:1  | 6.71:1 |
| `--status-maybe-ink` on `--status-maybe`    | 4.68:1  | 6.67:1 |
| The `yes` circle's edge on `--bg`           | 10.17:1 | 4.21:1 |
| The `no` circle's edge on `--bg`            | 5.88:1  | 8.74:1 |
| The `maybe` circle's edge on `--bg`         | 8.45:1  | 5.02:1 |
| `--gold-ink` on `--bg` (the Attending word) | 10.87:1 | 5.61:1 |
| `--error` on `--bg` (the Declined word)     | 7.26:1  | 5.75:1 |

_Computed 2026-12-30 with `contrastOklch` (`@cire/theme`) from the values in `src/styles/global.css`; `GuestsMarks.browser.test.tsx` checks the painted words and glyphs in both themes, and `StatusMark.edge.browser.test.tsx` the painted edges at 3:1._

**The three filled circles have one thin edge**, 1px inside the circle: the fill
at 55% mixed in oklab with `--text` (the owner's choice: "If there's an edge then
they should all have edges"). It is a shadow, `MARK_EDGE` in
`@cire/ui/lib/status-mark`, so a loading outline's `shadow-none!` clears it. A
forced-colours theme drops the fill and the shadow, so there it is a 1px border.
The empty ring has no second edge.

Maybe's bronze is a little darker than Attending's gold and far from the page in
both themes (the fill on `--bg` is 4.52:1 in dark, 2.04:1 in light), so its
circle reads as the same size; a tint near the page's own colour reads as
smaller.

The circle is 16px beside its word in a table cell, and 20px over it
(`stacked`) in the fixed column that starts a phone row. Each glyph sits in the
middle of its circle by its outline: halfway between its first and last painted
column, and its first and last row, whatever the weight of its ink (the owner's
choice). So the tick is Lucide's half a unit lower, and the question mark is
drawn for the circle: 13.4 units wide and 17.8 tall with its stroke, beside the
tick's 19 by 14 and the cross's 15 by 15.
`StatusMark.browser.test.tsx` paints each reply at its three sizes at four
sub-pixel places and finds the glyph's middle within 0.3px of the circle's.

A household's Sent and Opened are one envelope, closed and then open (the
owner's choice), drawn solid in `InviteGlyphs.tsx`: an outline with that much
detail fills in at 10px. Declined is never a red
border: at 1px a red edge on either ground was the poorest contrast on the page.
The circle alone (`StatusDot`, 14px) stands for its word on a chip that names
it.

A guest invited to no event, in the guest editor, takes the `maybe` tone with a
`minus` glyph and the words "No event" (§The stuck stack, Edit).

The seating floor plan draws chair marks of its own, not `StatusMark`: a chair
is drawn in the room's centimetres, attending is the plain brand chair, and
only the other replies are marked (§7, The floor plan). Its
question mark is the path `StatusMark` draws (`@cire/ui/lib/status-mark`), its
cross and ban are the same Lucide nodes (`lib/reply-glyph-paths.ts`), so no
glyph can drift. A marked chair's ring repeats the edge's mix as a stroke
(`MARK_RING` in `seating/FloorTable.tsx`): change it with `MARK_EDGE`, and
`ChairMark.browser.test.tsx` fails while the two differ.

### A vendor's photos and packages

`ListingShowcase.tsx` draws them, each photo in `@cire/ui`'s `PhotoBox`: 4:3, the
ink at 5% until the photo is in and if it never is, and with an edge in a
contrast theme. A vendor's plate is the same part with no photo. A photo that does not load keeps its words for a screen reader.

**On a card** the cover stands at the top, inside the card's padding, as wide as
the words under it. Pressing it opens the listing as View does, and closing hands
the focus to View; it is not a tab stop. Covers load as they come near the
screen, and each box holds its room, so a list does not move as they land.

- **A vendor with no photo gets a plate** in a grid of two columns or more: the
  same box, with the first letter of its name in the display face at `2xl`,
  hidden from a screen reader. The names in a row stay level, and the page reads
  as one grid. A cover that does not load gets the letter too, at every width,
  since its card already has the room.
- **One column has no plates**, so a phone gives no room to a vendor with nothing
  to show. The line is 39rem of the list's own width, where the second column
  starts.
- **A page with no covers has no plates** and is the cards alone. When a later
  page brings the first cover, plates start with that page, so the cards already
  read stay as they were.
- **A long word breaks inside the card**: a name, a place and a description are a
  vendor's own words.
- **Columns keep their width** when few vendors match (`auto-grid-fill`), or one
  vendor's cover would fill the page.

**In the opened listing** the photos come first, one at a time in a strip that
scrolls sideways and stops on each, so twelve take the room of one. The card's
cover is there as the dialog opens; the others join its end when the listing's
read lands, and when the vendor has moved the cover since, the count follows the
photo in view. With two or more, the count ("3 of 12") stands on the photo's
lower corner on an opaque pill, with an edge in a contrast theme, read out whole as it changes, and two `round`
buttons at `touch`, Previous photo and Next photo, on the other: 32px, and in a
window under 40rem or under a finger a fixed 44px, which large text does not grow
over the photo. At an end the
button is `aria-disabled` and keeps the focus. They turn the strip at once, as
the calendar turns its month; only a finger or a wheel slides it. At large text
the count goes under the buttons.

Each photo is read at 800 or 1,600 pixels wide, as the browser chooses from
`sizes`, which says how wide the dialog draws it (`OPENED` in
`DirectoryBrowseView.tsx`): change the dialog's width, its padding or the
calendar's column and `sizes` changes with it. The card's cover is always the 800.

**Packages** follow Enquire or "Add to wedding", so on a phone the contact
details and that button show with the photo, before any scroll. A heading as
Availability's, then a row for each with a hairline between: its name, its price
at the end of the line (under the name where both do not fit) and what it holds
in `--text-muted` at `sm`, in the lines and the direction the vendor wrote it.
The price is `priceWords`' own: "From A$1,200.00",
"A$95.00 per person" or "A$2,400.00", in the face's ordinary figures, as every
amount is (§The Budget). A package with no price has no price line. The price
guide over the listing's words is held in whole dollars with no currency, so it
keeps a plain "$" and takes the thousands mark: "from $1,200 – to $4,800"
(`guideAmount`, `src/lib/price-guide.ts`).

A vendor with neither gets no heading and no empty space. Photos, packages and
the contact details are one read, so one "Try again" brings all three.

**A vendor who has left Cire since the page was read** is found out by opening
the listing, by "Add to wedding" or by the composer. "This vendor is no longer on
Cire." then stands as an inline `info` notice, an `alert`, in place of the
contact details in the opened listing and over the buttons on the card. Neither
offers Enquire, "Add to wedding" or "Try again" any more, the opened listing
shows no packages and no days, and View and the way to an enquiry already sent
stay. Only the API's `listing_not_found` says this; any other answer is a failed
read. My vendors marks the vendor at once, and both lists are read again when
they next open (`noteVendorLeftCire`).

`vendor-photos.browser.test.tsx` holds the layout at 390, 834 and 1440px, and
draws it, the closed threads, "No longer on Cire" and the locked card in both
ramps to `e2e-artifacts/evidence-host-vendors/`. `vendor-photos.marks` holds the
contrast of the arrows and the plate's letter, `vendor-photos.touch` the buttons'
size, and `listing-photo-size` which copy of a photo is read.

### A vendor's days

A vendor in the directory shows whether it is free on the couple's event days.
The three words are the owner's: Available, Tentative and Unavailable. They are
status marks (§Status marks), drawn by `@cire/ui`'s `AvailabilityMark`:

| Word        | Tone    | Glyph |
| ----------- | ------- | ----- |
| Available   | `yes`   | `✓`   |
| Tentative   | `maybe` | `?`   |
| Unavailable | `no`    | `✕`   |

They are marks, not chips: a listing's categories are tag chips a few lines
above, and a chip here would read as one more category.

**On a card** each event the vendor has marked takes two short lines, its name
over its day ("Sun, 14 Feb 2027"), with the mark at the end. Three events at
most, then "and 2 more". An event on a day with no mark takes no line, and a
vendor who has marked none of the couple's days shows nothing: silence means
the vendor hasn't said, never that it is free. In the narrow frame (§The narrow
frame) every mark takes a line of its own under the day, whatever room is left
beside it, here and in the opened listing, so the marks stand in one column at
every text size. A word too wide to stand beside its disc goes under it, whole. A
long name wraps.

**How to reach the vendor** (`ListingContact`) stands over the listing's button:
its email over its phone. A page of the directory holds neither, so the listing
asks for them as it opens, once while the page is fresh, and draws them hollow
until they come (`HollowWait`). The block holds two lines from the start,
whatever the answer, so the button and the days under it do not move. A read
that failed says "The rest of this listing didn't load." in an inline `danger`
notice with "Try again", which hands the block the focus it held. A vendor who
gave neither gets "This vendor hasn't given an email or phone
number."

**In the opened listing** an Availability section holds the same lines for
every marked event, then the vendor's calendar. Each line is a `sm` `tile`
button that turns the calendar to its month and brings it into
view. From 42rem of the dialog's own width the section sits beside the
listing's details, 26rem wide, in a dialog up to 56rem; under that it follows
them, after "Add to wedding" or Enquire. The calendar opens on the month of the first
event to come, marked or not, else on this month. It is a lazy chunk
(`ListingAvailability`) fetched once the directory has listings, and it reads
the vendor's days as the listing opens. A failed read says so with "Try again",
and an event's line then reads the calendar again as well, so a press never does
nothing.

A vendor who has marked nothing gets the line "Acme Venue hasn't marked any
days yet." and no calendar: an empty one reads as a vendor free every day.

The dialog's top edge stays 5% of the window down, held as the enquiry's is, so
packages that arrive, or a shorter calendar, move its lower edge alone. It is at
most 90% of the window tall and scrolls inside. The loading
state draws this month hollow and holds 432px, the calendar's own height in its
26rem column and on a phone, so a calendar that arrives moves nothing. A shorter answer, that line or the
failure, closes the space in a `createAutoSize` frame (§4), and the dialog
follows it. A vendor's words, an email address above all, break inside their
column (`wrap-anywhere`): beside the calendar it is 224px at its narrowest.

**The calendar** (`@cire/ui`'s `AvailabilityCalendar`, shared with the vendor
portal) is a month with weeks from Sunday, as `DatePicker`'s are:

- The month's name is medium at the `base` step, no larger than the
  "Availability" over it, and a heading one level under that one (`headingLevel`).
  Previous and Next are `quiet` `icon` buttons with `DatePicker`'s chevrons.
- The weekdays are small caps, as every table head is (Labels, above).
- A day is a 6px cell, 48px tall, with 4px between cells: its number over its
  mark's disc. From 56rem of its own width it is 64px tall and writes the
  mark's word.
- A marked day has no edge and a wash of its tone, gold at 16% for Available,
  bronze at 16% for Tentative (the owner's choice), red at 10% for Unavailable;
  a day with no mark has the hairline and no fill. The wash only helps the eye:
  the disc's glyph and the day's name ("Sunday 14 February 2027, Unavailable,
  your Ceremony and Reception") say it.
- The couple's event days have a 2px edge in `--gold-ink`, because `--gold` is
  1.55:1 on the light ground and an edge that means something owes 3:1. The name
  says the event.
- Today's number is medium, underlined and in `--gold-ink`.
- A legend over the grid names every disc and the ring, and says that a day
  with no mark hasn't been filled in.
- Every month holds six rows, so the dialog does not change height when the
  month turns.
- Nothing moves. A month turns at once, since a reader turns several in a row,
  and a hover's colours take `--dur-fast`.

`tests/components/vendor-tiers.browser.test.tsx` measures the marks' lines in the
narrow frame, on the card and in the opened listing, at 390px with 20px text, at
320px with 20px and 32px text and at 280px with 16px.
`tests/components/DirectoryBrowseView.browser.test.tsx` draws the cards, the
opened listing and an unmarked vendor in Chromium at 390 and 1280px, light and
dark, measures every day's number and every mark's word at 4.5:1 and an event
day's edge at 3:1, and writes each picture to
`e2e-artifacts/cire-availability/host/`. It also holds a long email to its
column at 768px, and the dialog still when the calendar arrives and when the
contact details do.

### The floor plan

Seating's Floor view draws the plan in use as a room beside the same Not
seated column as List (`components/seating/`). It opens on Seat guests, where
an editor seats guests on the chairs (below) and no table moves; an editor can
switch it to Arrange room (below). It replaces List's
add-table form, Arrange tables and table cards; the event picker, plan picker,
summary, status line and Needs review stay above it, and Print still prints the
list sheet.

Seating opens on Floor from the module nav when the device can arrange (as
Arrange room's gate reads it) and the window is at least 720px wide; anywhere
else it opens on List (the owner's choice, 2026-12-21: "Mouse and ≥720 px").
An address that names its view keeps it, and a bare `#/w/:id/seating` opens
on List.

- **Room.** A `--surface-sunk` fill with a 2px `--border-strong` edge, drawn at
  screen width whatever the scale. The floor fits the panel's width and is
  capped at `min(70svh, 720px)` tall. A ratio room fits on any floor at least
  480px wide, a laptop's or a tablet's, however small that makes it (the
  owner's choice, 2026-12-18: "Fit ratio rooms to width"). A real-size room,
  and any room on a narrower floor (a phone's), never drops below 30px a
  metre, and past that scrolls both ways in its own box, never the page
  sideways. The window's height is read again when it grows, since a floor
  shorter than its cap does not change size then.
- **Room line.** Muted, above the room: "3 : 2 room · not to scale", or
  "12 m × 8 m room" when the plan has real sizes.
- **Tables.** A `--surface-raised` top with a 1px `--border-strong` edge; the
  selected table's edge is 2px `--gold-ink`, a shape cue as well as a colour.
  The name is semibold, on a halo of the top's own `--surface-raised` (as the
  first names have theirs), and it stays inside the top. On a lit table (§Seat
  guests, Preview) the name and its "fits N" tag drop the halo and sit on the
  lit top's wash, at 4.5:1 or more (the table below). On a round table it
  is upright. On a long or top table it runs along the long side, turned with
  the table but never upside down: at the table's turn mod 180, between −90°
  and 90° (the owner's choice, 2026-12-18: "Run along the long side"). It is
  measured in its face and cut, a whole character at a time, to the width the
  top holds along that line, with an ellipsis. Where not even one character
  fits, the table shows no name; its button's label and the panel still name
  it.
- **Focus ring.** The table's outline, chairs included, grown 3px, drawn as a
  2px `--focus` stroke that does not scale, shown on `focus-visible` only: the
  SVG form of §4's ring, since an outline on an SVG group draws nothing
  reliable.
- **Chairs.** Each state is a shape as well as a colour: no two states share
  their fill (solid or hollow), their ring (solid or dashed) and their glyph,
  so a chair never reads by colour alone. Every chair has a ring, and its
  ring or its fill reads 3:1 on the floor.
  - Empty: a hollow 1.5px dashed `--brand-ink` ring (dashes 3, gaps 2.5).
  - Attending: solid `--brand` with a 1px solid `--brand-ink` ring, no glyph
    (the owner's choice, 2026-12-18: "Add a solid brand-ink ring"). The fill
    alone reads 2.43:1 on the dark floor and 1.43:1 on the light one; the ring
    carries the chair's edge, and being solid it cannot be taken for the dashed
    empty chair.
  - No reply: a hollow circle with a 1.5px solid `--text` ring, no glyph: the
    shape of `StatusMark`'s no-reply mark (the owner's choice, 2026-12-18:
    "Hollow ring"). Hollow, it cannot be taken for the filled attending chair;
    solid, not for the dashed empty one.
  - Maybe: `--status-maybe` with a 1px ring and a `?`.
  - Declined: `--status-no` with a 1px ring and an `x`. Invite withdrawn: the
    same, with the ban glyph.
  - The ring on those three is the edge of the reply's circle (§Status marks),
    the fill at 55% mixed with `--text` (the owner's choice). It reads 3:1 on
    either floor by itself; the glyph's ink as a ring does not, 1.01:1 for
    Maybe on the dark floor and 1.33:1 for Declined on the light one.
  - Glyphs stay upright on a turned table, each centred by its outline, as
    `StatusMark`'s are.
- **First names.** On hover or selection, each chair's first name, cut at 16
  characters, 8cm out from the chair, with a `--surface-sunk` halo, in a layer
  drawn after every table, so a neighbour never covers them. A name beside a
  round table's chair starts a full 8cm clear of the chair's side, so its box
  never crosses its chair; one above or below it is centred on it. The
  drawing's margin grows by the first names of tables near a wall, measured
  at the scale it is drawn at, so no name is cut at the drawing's edge; it
  counts every seated guest, not only the table shown, so nothing moves on
  hover or selection (the owner's choice, 2026-12-18: "Widen the margin"). A
  character is what reads as one: every cut on the floor (table, first and
  feature names) keeps an emoji or a letter with its accents whole.
- **Features.** Dance floor, stage, bar and doors are muted labels in
  uppercase at `tracking-ui-wider`; the dance floor has a 60cm parquet and
  doors a swing arc.
- **Chair key.** Under the room, naming only the chair states present, and
  "Where they would sit" while a preview chair is drawn.
- **Spacing problems.** A warn `Notice` at `sm`, headed by the count, listing
  them in words, at most 20 lines, then "and N more". Outlines on the floor in
  Arrange room only (the owner's choice); in Arrange the list follows a drag
  as the outlines do.
- **FloorPanel.** Under the floor, the selected table's card, headed as List's
  table card is: its name as a muted `Eyebrow` heading, then "n of m seated" in
  `--text-muted`. Then a row per chair, on List's guest row
  (`seating/row-class.ts`): "Seat n", then the guest's full name and, unless
  they are attending, their reply as an outline chip, or "Empty chair" in
  `--text-muted`. Guests at the table with no chair follow under "At the
  table, no chair yet". The panel is where the floor's names, seats and
  replies are words.
- **Motion.** In Seat guests nothing on the floor moves: selection, the names,
  the panel, the preview chairs, the lit table, a dimmed table and the "fits
  N" tags arrive at once, with no fade (the owner's choice, 2026-12-21: "At
  once"). Arrange room moves four things, on §4's tokens
  (the owner's choice, 2026-12-20: "Scale in", and the rest "as rendered"):
  - a dragged item follows the pointer 1:1, lifted on `--elev-2`'s shadow (an
    SVG drop shadow in `--lift-ink`, 10px down and 12px soft at any scale),
    which comes and goes on `--dur-fast`;
  - the 1 m grid fades in to half strength on `--dur-fast` while an item is
    dragged, and out when it drops; it is not drawn at rest;
  - a dropped item settles on the 25 cm grid, and one put back (Escape, a
    cancelled pointer) slides home, on `--dur-base` with `--ease-out`; the
    settle ends when its transition does, and a nudge, a turn, an undo, a redo
    or a new drag stops it at once, so a change made just after a drop jumps;
  - a new table or feature scales in from 0.96 with a fade, on `--dur-base`
    with `--ease-out`.

  A keyboard nudge or turn, undo and redo do not animate. Under reduced motion
  the settle and the scale-in are off; the lift and the grid stay, as they
  move nothing. The List ↔ Floor switch follows §4's view transition rule.

#### Seat guests

Editors seat guests on the floor in Seat guests, on any device. Every seat,
table add, delete and reorder, from List or the floor, goes through one
history (`lib/seating-arrange-controller.ts`), so one Undo takes back the last
change of any kind; a rename or a chair count is not undoable, and after one
only the steps naming that table drop out.

- **History.** One Undo and Redo pair for the whole page, at the right of the
  status row (the summary's line), for editors on a plan in List, Seat guests
  and Arrange room alike (the owner's choice, 2026-12-21: "One pair, status
  row"): `bar` icon buttons named "Undo" and "Redo", with tooltips that add
  the key, "Undo (Ctrl+Z)" / "Undo (⌘Z)" and "Redo (Ctrl+Shift+Z)" /
  "Redo (⌘⇧Z)", each disabled while it has no step, in a "History" group. Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z work anywhere on the page except in
  a text field, inside a dialog, or in Arrange room, whose own keys hold
  them; a held key does not repeat. Every change and every undo is said in
  the status line in the past tense ("Seated Ada Alpha at Table 3, seat 2.",
  "Took Bo Alpha off Table 1, seat 1.", "Undone: …").
- **Chairs.** Drawn in a group of their own after each table, so a chair is
  never inside the table's button. On the selected table only, each chair is
  a button in the tab order by a roving tabindex: Enter or Space on the table
  moves focus to seat 1, the arrow keys go round clockwise (Right and Down)
  or back, Enter opens the chair's menu, and Escape returns to the table.
  Its label says the seat, the guest and their reply unless they are
  attending: "Seat 3, Ada Alpha, Declined", or "Seat 3, empty". Its focus
  ring is the chair grown 3px, a 2px `--focus` stroke that does not scale,
  on `focus-visible` only, as the table's ring is.
- **Chair menu.** A taken chair: the guest's reply mark and full name,
  "Reply · Household" (the household's name as Not seated heads it), "Table,
  seat N", a rule, then Move (focused
  first), Replace with…, Take off seat, a rule, Close (the owner's choice,
  2026-12-21: "Add Replace with…"). An empty chair: its table and seat,
  "Empty chair", a "Find a guest" field and the Not seated guests (not
  withdrawn), each with their reply when it is not yes. Replace with… opens
  the same picker; choosing someone asks "Replace Ada Alpha?", "Cy Charlie
  takes Table 3, seat 2. Ada Alpha goes back to Not seated.", Replace and
  Cancel. The rows are `@shared/ui`'s accent menu rows, arrow keys move
  between them (the owner's choice, 2026-12-21: "Accent menu rows"). On a
  device that can arrange it is the accent `Popover` (`menu-pop`, 240px wide)
  beside the chair; on a touch phone, and wherever the floor's frame is
  narrower than 480px, a `Dialog` bottom sheet whose rows are `@shared/ui`'s
  44px touch rows (`MENU_TOUCH.row`): the secondary ink at `text-ui-sm`,
  filled with the accent and its on-accent ink under a finger, for the
  keyboard and while pressed, a reply word in the row's own ink; its titles
  step up to `text-ui-md`. Every line in it wraps a long unbroken name rather
  than run past the panel; the guest's name alone is cut with an ellipsis.
  While the menu is open its chair has a 2px `--gold-ink` ring (the owner's
  choice, 2026-12-21: "Gold-ink ring").
- **Not seated by household.** Not seated groups its guests by household,
  each under a muted `text-ui-xs` heading that is the household's name as
  typed, "Charlie" or "The Smiths", with nothing added; a household with no
  name, and a guest in none, is headed by the first guest's full name (the
  owner's choice, 2026-12-21: "Name alone"). A long unbroken name breaks
  inside the column, and the toggle drops under it rather than out of the
  column. On the floor a household with two or more still to seat has a
  `toggle` `Button` at `sm`, "Seat 2 together", named "Seat 2 together:
  Charlie" for a screen reader; pressed, it has a `--brand-wash` ground and a
  `--brand-ink` edge, and the household's rows are washed the same, with a
  1px `--brand-ink` inset edge (the owner's choice, 2026-12-21: "Brand wash +
  edge"). The toggle's wash, edge and ink and the rows' wash arrive
  together, on `--dur-fast` with `--ease-out`. A guest's row keeps "No reply" and "Seat" on the name's
  line in the narrow column: the name gives way down to 5rem first, and only a
  wider chip, "Invite withdrawn", wraps the row. A guest's menu on the floor adds "Choose a chair on the floor".
- **Picking.** A household pressed, a guest chosen, or Move picks them; a
  banner floats over the top of the floor's card: `--surface-raised`, 10px
  corners, `--elev-2`'s shadow (the owner's choice, 2026-12-21: "Floating"),
  laid over the card 16px in from its top and sides, above the room line and
  the floor's top, so the floor never moves when a pick starts or ends (the
  owner's choice, 2026-12-21: "Overlay the floor"). It says "Seating
  **Charlie**: **2** together. Point at a seat to see where they land." (or
  "Choose a seat for **Ada Alpha**."), has an outline Cancel, and for a
  household up to three Suggested tables as outline `sm` pills, "Table 4 fits
  2", best first (the owner's choice, 2026-12-21: "Pick banner"). A pill's
  count is `--brand-ink` for "fits 2" and `--text-muted` for "2 free, apart",
  as on the floor (the owner's choice, 2026-12-21: "Muted in pills too"); a
  table name too long for the banner is cut with an ellipsis inside its pill,
  the count kept whole, and the pill's name stays the whole name. Pointing
  at or focusing a pill previews that table; pressing it seats them there.
  Escape, or Cancel, ends the pick. So does leaving the floor view, or a
  change of plan or event.
- **Dragging.** A guest's row drags onto a chair or a table; chairs win over
  the table they ring. Only tables on screen take a drop.
- **Preview.** While a guest or household is picked or dragged, the chairs
  they would take are preview chairs: a `--brand-wash` fill, a 2.5px
  `--brand-ink` ring and a plus glyph, with the incoming first name beside
  each in semibold `--brand-ink` (the owner's choice, 2026-12-21: "Wash, ring
  and +"). The table pointed at is lit: a 3px `--brand-ink` edge on a
  `--brand-wash` top (the owner's choice: "Brand edge + wash"). A selected table's
  edge is 2px, and in light both edges are gold, so the width tells them apart. On a table
  body a household takes the best run of neighbouring free chairs there.
- **Fits.** While a household of two or more is picked or dragged, a table
  with a run of free neighbouring chairs for all of them says "fits 2" in
  `--brand-ink` under its name; one with enough free chairs but none
  neighbouring says "2 free, apart" in `--text-muted` and is not dimmed (a
  drop there seats them apart); one that cannot hold them dims to 0.5 and
  its label adds "cannot seat 2 together" (the owner's choices, 2026-12-21:
  "0.5", "'2 free, apart'"). A tag is cut like the table's name, a whole
  character at a time with an ellipsis, to the width the top holds at its
  height; where not even one character fits it shows none (the button's label
  says it). One guest shows no tags and dims nothing (the
  owner's choice: "No tags").
- **Touch.** The first tap on a chair, a table or a Suggested pill previews;
  the banner then offers "Seat 2 here" (primary), and a second tap or the
  button saves (the owner's choice, 2026-12-19: "Tap twice").
- **Aside offer.** After one guest of a household is seated and others are
  still to seat, a quiet offer follows the status words on the same line:
  "· Seat Di beside Cy" as a `touchLink` button, then a ✕ (the owner's
  choice, 2026-12-21: "it should be an aside offer that someone can opt in
  to"). Words too long for the row are cut with an ellipsis; the button's
  name keeps them whole. Its question ("Seat Di beside Cy?") is in the status output as text
  only a screen reader hears (the owner's choice: "Question spoken only").
  Pointing at or focusing it previews the chairs. Any later change, an undo,
  a reload, a plan or event switch, Escape or its ✕ takes it away.

#### Arrange room

Editors only, on a plan, and only on a device that can arrange: one with a
fine pointer (`(any-pointer: fine)`), or a screen whose short side is at least
480px (the owner's choices, 2026-12-19: "Seat / Arrange switch", and
2026-12-21: "Gate on device"). Browser zoom changes neither, so a zoomed
desktop keeps Arrange room and its floor scrolls both ways in its frame at
30px a metre or more. On a touch-first phone, or for a viewer, the floor is
Seat guests alone and the switch is not drawn.

- **Switch.** `SegmentedTabs` with radio semantics, "Seat guests" and
  "Arrange room", above the floor's card, left-aligned. Seat guests after a
  reload; the choice holds across a plan or event change. First names on
  hover and selection, and FloorPanel, are Seat guests only.
- **Arrange bar.** First row of the card: an outline `sm` "Add" button with a
  chevron opening the accent `Popover` (`menu-pop`): Tables (round, long,
  top), Room (dance floor, stage, bar, doors), each a row with a 20px line
  glyph, then "Several at once": "[N] rounds of [C]" in two `form-compact`
  number fields (each named by a hidden label) and an outline button, "Add N
  rounds of C", which reads "The plan is full" at 100 tables. The rows,
  captions and rules are `@shared/ui`'s accent menu classes (`menuRowClass`,
  `menuLabelClass` eyebrow, `menuSeparatorClass`): a row lights while the
  pointer is over it or it has focus, as the shared menus' do, and each
  caption is its group's `legend`, so a screen reader names the group. Arrow
  keys move between rows. Undo and Redo are the page's pair in the status
  row (Seat guests, above). Every change, an undo
  and a redo included, is said in the status line with the spacing problems
  it leaves ("Moved Table 4. 2 spacing problems.", "Undone: Moved Table 4. No
  spacing problems."); no toast. A change the wedding's daily arranging limit
  refuses is taken back on the floor, keeps the undo steps, and says "This
  wedding has made as many seating changes as it can today, so that one was
  not saved. Try again tomorrow." (the owner's choice, 2026-12-21: "seating
  changes"); any other refusal reads the floor again and
  clears undo. List's Add table and Delete say the same words for it.
- **Items.** Every table and feature is a button in Arrange: the grab cursor,
  `touch-action: none` (in Arrange only, so Seat guests still pans on touch),
  the focus ring on `focus-visible`. A drag starts 6px from the press; a tap
  selects. Arrow keys move the focused item 25 cm, Shift 1 m; R and Shift+R
  turn it 15° either way, saved as one step once the keys rest. Delete or
  Backspace asks before a table goes and removes a feature at once (undoable).
  The centre stays inside the room (the owner's choice: "Prototype rules").
- **Outlines.** Drawn round each flagged item's footprint (chairs included):
  under a table, whose top and chairs sit on it, and over a feature's face,
  so a clash's hatch shows across a dance floor or bar (the owner's choice,
  2026-12-21: "Outline above face"). 1.5px wide at any scale, in `--floor-flag`: `--warn-mark` on the dark floor,
  `--warn` on the light one, where `--warn-mark` reads 2.48:1 (the owner's
  choice, 2026-12-20: "--warn in light"). An overlap or a wall crossing is a
  45° hatch, 9px apart, over a 12% wash, with a solid edge (each item's hatch
  is turned against the item, so every hatch on the floor runs at 45°); a walkway under 1
  m is a dashed edge, 6 on 4 (the owner's choice: "A Hatched"). The selected
  item's footprint, when it has no problem, is a faint dashed `--text-faint`
  edge, 4 on 3. A key under the room names both outlines, the walkway one
  only in a real room.
- **Scale.** The drawing's box in Arrange is the room, the margin and the
  widest table's reach, so it changes only when the room or the tables'
  number or size does; a drop never rescales the floor. A feature wider than
  that reach may draw past the box at a wall.
- **Inspector.** In FloorPanel's place, under the floor, a `sm` card (the
  owner's choice: "Under the floor"):
  - a table: a muted kind heading with Done, then Name, a Chairs stepper (a
    pill on the hairline edge, "−" and "+" 36 × 32px, the count between; each
    button presses to 0.97 under §4's rule and fades to 40% while disabled;
    the caption is the stepper's `Fieldset` legend, as Turn's and the room's
    Shape are) with "n of m chairs
    taken", the Turn stepper in degrees, then Duplicate (outline) and Delete
    (quiet danger). Name and chairs save as List's do and are not undoable;
    "−" is disabled while every chair is taken.
  - a feature: its kind heading with Done, Name (saved on change, not
    undoable), Width and Length in metres (at least 0.5 m; one undo step per
    feature), Turn, Delete.
  - nothing chosen: "Room", a Real size switch, then Width and Length in
    metres (4–120 m), or, with Real size off, the ratio strip (a radio
    `SegmentedTabs`) and "Not to scale". Each room change is one undo step,
    and tables keep their place in proportion.
- **Delete a table.** One `Modal` for List and Floor alike: "Delete
  Table 4?", what happens to its guests ("Its 3 guests go back to Not
  seated.", or "Nobody sits at it."), and "Undo brings the table back, with them in their
  seats." ("Undo brings it back." when nobody sits there; the owner's choice,
  2026-12-21: "Keep the dialog"); Keep (quiet, focused first) and Delete
  (danger, "Deleting…" while it runs). The delete names who sits where, so
  if anyone has moved since, the table stays, the chart is read again, and
  the status line says so.
- **Empty plan.** An editor on a plan with no tables still gets the floor, so
  Arrange room can add them; the hint says "No tables yet. Choose Arrange
  room to add some." With no plan at all the empty state stays.

Contrast, measured with `contrastRatio` (`@shared/color`) from the values in
`src/styles/global.css`; `tests/components/seating/FloorView.browser.test.tsx`
holds each chair's edge, its ring or its fill, at 3:1 on the floor, every
glyph at 4.5:1 on its chair, no two chair states to one shape, the Arrange
outline's row below and 3:1 on its own hatch wash, in both themes, and each
table's name inside its top on its halo. The same file measures the preview
chair, its plus, the incoming name and the fits tags (`seat-party-contrast.json`
in its attachments), and `SeatGuests.look.browser.test.tsx` a lit table's name
and tags on its wash (`lit-table-contrast.json`):

| Pair                                                               | Dark  | Light |
| ------------------------------------------------------------------ | ----- | ----- |
| Empty chair ring, `--brand-ink` on `--surface-sunk`                | 12.14 | 5.40  |
| Attending ring, `--brand-ink` on `--surface-sunk`                  | 12.14 | 5.40  |
| No-reply ring, `--text` on `--surface-sunk`                        | 16.88 | 12.36 |
| Maybe ring, its circle's edge on `--surface-sunk`                  | 8.81  | 4.63  |
| Declined and withdrawn ring, the same, on `--surface-sunk`         | 6.13  | 8.06  |
| Declined and withdrawn fill, `--status-no` on `--surface-sunk`     | 2.23  | 5.05  |
| Maybe glyph, `--status-maybe-ink` on `--status-maybe`              | 4.68  | 6.67  |
| Declined glyph, `--status-no-ink` on `--status-no`                 | 7.66  | 6.71  |
| Table name, `--text` on its `--surface-raised` halo                | 13.51 | 16.28 |
| Selection, `--gold-ink` on `--surface-sunk`                        | 11.33 | 5.17  |
| Focus, `--focus` on `--surface-sunk`                               | 8.87  | 5.17  |
| Arrange outline, `--floor-flag` on `--surface-sunk`                | 10.87 | 5.28  |
| Preview ring, `--brand-ink` on `--surface-sunk`                    | 12.14 | 5.40  |
| Preview plus, `--brand-ink` on `--brand-wash` over the floor       | 8.09  | 4.86  |
| Incoming first name, `--brand-ink` on `--surface-sunk`             | 12.14 | 5.40  |
| "fits N", `--brand-ink` on `--surface-raised`                      | 9.72  | 7.11  |
| "N free, apart", `--text-muted` on `--surface-raised`              | 6.96  | 7.90  |
| Lit table name, `--text` on `--brand-wash` over `--surface-raised` | 9.54  | 13.65 |
| Lit "fits N", `--brand-ink` on the same lit top                    | 6.87  | 5.96  |
| Lit "N free, apart", `--text-muted` on the same lit top            | 5.37  | 6.62  |

A dimmed table is not a place the party can go, so it does not hold 3:1: at
0.5 its edges and chairs fall below it in light (measured from the ramp: an
empty ring 2.10:1, the name 3.60:1), and in dark so do the rings of a Maybe
chair (2.92:1) and a Declined or withdrawn one (2.31:1). Its label says why in
words.

### Names and meta lines

A guest's name is one line: it ends in an ellipsis, never breaks mid-word, and
never shares its line with a badge. The seating chart's guest row is the one
exception: a dense row, it keeps the name, the "Seat 3" chair label in muted
`text-ui-xs`, the reply chip and Move on one line, and wraps them under a name
that would fall below 8rem (`min-w-32`), so nothing scrolls sideways at 390px. Under it, a muted meta line at
`text-ui-xs` holds what else there is — whose plus-one they are, what changed,
who answered, how — each piece whole, the line itself cut short at its end
(Luma's name and meta line; Airbnb's dot-separated meta).

A plus-one is "+1" on screen, never "Plus-one": "+1 · Kai" on the meta line, the
inviter's first name after the dot, in `--gold-ink`. The full words ("Plus-one
of Kai Wolfeschlegelsteinhausenbergerdorff") are hidden text, so a screen reader
and the search still have them. The households' column head is "+1", its
hidden head "Plus-one"; a guest's switch on a phone is labelled "+1"; a
household's count is "+1 1/2", its hidden words "Plus-ones: 1 of 2".

A stacked RSVP row, which a phone has and an editor has below a 64.5rem panel, is
three columns (Flighty): the reply's mark stacked over its
word in a fixed 4.25rem column at the start, so the marks read down the list;
the name, the household, the meta line and the dietary answer (a `utensils`
icon, then the words, free to wrap at words) in the middle; the button at the
end. A household's events are a quiet line of names with a dot between, not a
row of boxes.

### Chips

The RSVP page's reply filter is not a row of chips but one more glass strip
(`SegmentedTabs`, `semantics="radio"`), the owner's choice of the three looks
rendered on 2026-11-04 over loose chips that toggle: one 28px track of radios —
All, then each reply — with the strips' type, inks, hover, glass and slide. A
choice reads as its reply's `StatusDot`, its word and its count in the mono
face after it, muted at rest and in the readable gold on the glass; its name
says the count ("No reply, 4 guests"). So the strip is filter, legend and
counter at once (Partiful). A reply stays chosen until All or another reply is:
a second press changes nothing, and All is what clears. One tab stop, the
checked radio; the arrows move and choose, as in any radio group. The strip
never wraps; it scrolls sideways (Wise), inside 4px of room for the ring. Below a
58.5rem panel each reply shows as its dot and count, its word hidden text, its name
and its `data-tip`, and All keeps its word: with their words the search, the sort,
the strip and the key fill the bar's second row at 58rem. So a 1280px window has the
words, also where the browser keeps 15px for a scrollbar (a 59.56rem panel). Below
45rem (37rem for a viewer) it takes a row of its own under the search and the sort.

**Grouping.** The RSVP list is not grouped under status headings (Apple
Invites). The host sorts it by reply, guest or household and searches it; a heading
per status would split a household's replies across the page and fight the
sort, and would be one more stuck layer. The reply filter already answers "who
still owes a reply" in one tap, with the count on the choice, and the column of
marks scans down the page.

### A choice the plan does not include

The invite builder's pickers (`invite/FramePicker.tsx`,
`invite/EnvelopePicker.tsx`) show every option, including the ones the
wedding's plan leaves locked, as cards in one radiogroup. Both draw their cards
from `pickerCardClass` (`invite/picker-card.ts`), so they match: the card at
`sm` on `none`, chosen and half-chosen as a block pressed to choose (§4), half
only while the pointer is on a radio a press would choose. The
envelope group sits inside the Frame card under the frames, headed by a
muted `Eyebrow` (`as="h3"`), the ink of the card's own "Design" legend.

- **A locked card stays in reach.** It is `aria-disabled`, never `disabled`, so
  focus and the arrows land on it and a screen reader hears it; clicking or
  arriving on it chooses nothing, and the pointer over it lights nothing. It
  shows at half opacity and says "Locked" in tiny caps. The server refuses it
  anyway.
- **A stored choice the plan does not allow stays checked.** The organiser
  chose it, so the card keeps the gold border and says "Switched off" where a
  current card says "Current", and a note under the cards says what guests get
  instead and which tier brings it back.
- **State words and notes are ink, not metal.** "Current", "Locked" and
  "Switched off" are `--gold-ink`, the notes `--text-muted`, never `--gold` or
  `--gold-dim` (§2): a host reads them. Inside a locked card the half opacity
  lowers them below the contract, which WCAG allows for a control that cannot
  be used.
- **A card's picture is a sketch**, 120 by 84 in `currentColor` on
  `--text-muted`, `aria-hidden`, never a screenshot or art.

### A tab strip inside a view

A view that shows one of several things at a time — the events of the RSVPs,
Questions and Answers pages (`EventStrip`), the invite builder's sections under Content —
picks it from a glass strip
(`SegmentedTabs`, `tabs`) with the keys of the module's views: the arrows,
Home and End move focus and Enter or Space chooses, because a panel that draws
hundreds of rows is not instant, and choosing what you only passed over would
draw it anyway.

The strip scrolls sideways rather than wrapping (`scroll`), and brings a choice
into view by scrolling itself, never the page. Anything a choice needs to say
about what it holds — the RSVP page's "New", a hidden section's eye-off — is a
word or an icon its name spells out, never a dot: colour does not carry a
meaning alone. A choice whose name is a phrase (the event and its count, the
section and its state) gets an `aria-label` in sentence case
([frontend-patterns](../../wiki/shared/frontend-patterns.md) §Chrome exposes a
`title` as a description).

A view lends its strip to the module's view bar (§The stuck stack), after a
divider beside the module's own views, outside the module's tab panel; in Edit,
the editor's own controls (Add household) come before that divider (§The stuck
stack, What each Guests tab lends it). The RSVP page's ids carry a per-view
prefix, so they never meet the shell's `subtab-*` and `subpanel-*`, and its tabs
keep `aria-controls` on the view's own panel; the builder's section tabs are
`${section}-tab` and control their section's card.

### The invite builder's two tiers

Template, Style, Content and Codes are the Invite module's views, in the
module's own strip with their icons (`palette`, `type`, `rows-3`,
`key-round`). One builder stays mounted across the four, so a move between
them keeps the draft and its unsaved-changes guard lets the move through
(`registerUnsavedGuard`'s `keeps`). Content's six sections — Hero, Our story,
Welcome, Events, FAQ, Closing — are a second strip in the bar: on the views'
row from a 58rem panel (measured: four labelled views, six sections and the
Preview button), where they fade and slide 6px in and out on `--dur-base` and
`--ease-out` (`section-track`); on a row of their own below it, which the bar's
height animation brings in. Below a 30rem panel both
strips give way to one glass pill naming the place, in the chosen choice's
glass and readable gold, with the eye-off on a hidden section, beside a round
glass chevron: one button, which opens the accent menu of every place, in the
strips' two tiers — the four views, then Content's sections under their
eyebrow, each tier one radio group. The module's
strip hides, kept in the page, only once the pill has mounted
(`ViewBar.replaceTabs`), so a builder still loading can always be left. Below
the composed pane's width the Preview button joins the bar at the pill height,
and opens the composed preview with a wave (§4, The invite builder's preview
waves): by default a frame fixed under the bar, on the page's ground, scrolling
inside itself, with the builder inert beneath; its words turn to "Back to
editing" once the preview has taken over, with no `aria-pressed`, and focus
moves to the preview itself, a region named "Live preview". It draws no
heading over the pane, whose first line, "Live invite preview", already names
it (§3, An eyebrow over a heading).
Codes holds the invite message and no guest-page preview, since nothing there
edits the page; an owner sees the code style's re-mint above it, an editor the
message alone.

### The stuck stack

A long view keeps what it is about on screen while its rows scroll by. Under
the top bar, layers hold at the top of the window, each one's top at the foot
of the one above. On a laptop the whole stack, top bar included, is at most
220px; on a phone, 200px (both asserted in `GuestsStack.browser.test.tsx`). From
155rem of frame the bars are a size up and it is 222px.

| Layer                              | `top`                   | z   | Ground                                                |
| ---------------------------------- | ----------------------- | --- | ----------------------------------------------------- |
| 0 Top bar                          | 0                       | 30  | `--bg` at 95%, blurred                                |
| 1 View bar                         | `var(--chrome-h)`       | 20  | `--bg`, hairline below                                |
| 2 Column heads, or a card's header | `+ var(--bar-h, 0px)`   | 10  | `--bg`; a card header paints the card's ground opaque |
| 3 Household bar                    | `+ var(--heads-h, 0px)` | 5   | `--surface`, hairline below                           |

The top bar stops at 95% because every word in it must read 4.5:1 (ornament in
`--text-faint`, 3:1) over the darkest and the lightest thing that can scroll
beneath it: at 85% the readable-gold star and words read 4.00:1 on the light
ramp over black. `TopBar.contrast.browser.test.tsx` composites each word over
black and white in both themes, the glass under a chosen tab included; the
vendor's bar takes the same ground, held by its `TopBar.browser.test.tsx`.

Every offset is a sum of heights the page already knows, never a guess:

- `--chrome-h` — how much of the top bar stays stuck, its hairline included:
  all of it (`--top-bar-h`, 3.5rem and 1px, 4rem and 1px from 42rem of frame, and
  the steps in §5), or `0px` on a phone held sideways, where the bar scrolls
  away. It lives on `.chrome-scope` — a `display: contents` wrapper round
  the top bar and `<main>`, and the boot bar — so it follows the frame, not the
  viewport. The top bar takes its height from `--top-bar-h`.
- `--bar-h` — measured: `ModuleShell` writes the view bar's height on the shell
  from a `ResizeObserver` and removes it with the bar, so every use carries a
  `0px` fallback and a layer holds at the top bar's foot before the first
  measure.
- `--hh-bar-h`, `--card-head-h` (2.75rem), `--head-strip-h` (2.125rem) and
  `--rsvp-head-h` (2.75rem, the RSVP table's head row with its hairline) —
  the fixed rows. Each is one line, `whitespace-nowrap`, at that height.
- `--heads-h` — set by a view that has a head strip (the strip and its
  hairline), `0px` where it has none.

A control that takes focus inside a view carries the stack's height above it
as its `scroll-margin-top`, so the browser never leaves focus under a layer. A
switch adds a rem: its focusable input sits inside its label, below the
track's top edge.

The same holds at the foot. The invite builder's save bar sticks to the foot
of the window, on the phone's tab bar where there is one, and the guests
editor's unsaved-changes bar and the bar of a WithJoy file's preview are fixed
there, so each writes its measured height as `--save-bar-h` on a box round
what it can cover: the builder's form, the editor's list and the whole import
panel, which the last two name
because they are portalled to `<body>` (`saveBarHeight`,
`src/lib/save-bar.ts`). A `ResizeObserver` rewrites it when an error row joins
the bar or the line wraps, and it goes with the bar. A control that takes focus
in the builder's section cards, the editor's list or the import panel carries
`scroll-margin-bottom: calc(var(--foot-h, 0px) + var(--save-bar-h, 0px) + 0.5rem)`
(`CLEAR_OF_SAVE_BAR`): a browser counts a control behind the bar as in view,
and without the margin Tab would leave focus under it. The bars' own buttons,
the builder's tab row, the drawers, the editors' preview modals and the
builder's narrow preview (its Gilded frame covers the bar) carry no margin. The bottom offset is the measured bar, never a guess.
`InviteBuilder.save-bar.browser.test.tsx`, `unsaved-bar.browser.test.tsx` and
`ImportPanel.withjoy.browser.test.tsx` hold it. The builder's bar gives up its
long line, and keeps the button and what is unsaved, on a phone and on one
unfolded on its side (`tight`, `low`). It is not printed.

**The field in hand stays on screen when the window changes size**
(`keepFieldInView`, `src/lib/keep-field-in-view.ts`). A phone unfolded or turned
over lays the page out again, so a field half filled can end up past the foot or
under the bars. Four frames later, once the bars and the forms have found their
places, the shell brings it back by the shortest way, clear of whatever is stuck.
A field the host had scrolled away from stays where it is, and so does the page
if they scroll, press or type in those four frames (`claimFocus`).

A stuck layer is the same box stuck or not: nothing in it changes size when it
sticks, because Safari has no scroll anchoring to hide the jump. A shadow on
`@container scroll-state(stuck: top)` would be an enhancement only; none is
drawn. In a frame under 42rem, and on a phone held sideways, the view bar keeps
4px above its strip when it is stuck, room for a focus ring under the top bar or
the edge of the glass; the page gives the same 4px back, so nothing moves at rest.

**The view bar.** One compact bar per module that has sub-tabs (Vendors, Registry, Guests, Seating, Invite, Settings), at the top of the panel
and outside its animated frame. A `role="region"` named "<Module>
controls" — one landmark, outside the module's tab panel, whose sub-tabs still
control it. First row: the sub-tabs, icon and label, then whatever the open
view lends the row (`<ViewBar slot="end">`); a second row draws only when a
view fills it (`slot="row2"`). Below a 36rem panel, and below 50rem on Guests,
whose five are 462px wide, the sub-tabs show their icons alone, their label each
one's name and tooltip. Guests' five icons have 8px at each side, where the other
bars' have 12px, so they take the 158px four take; in a frame under 17rem, a phone
with its text at twice the size, they have 4px. The bar's height moves
with the panel's, through `createAutoSize` on its own frame, so a change of
view that adds or drops a row never jumps; a view that loads holds its rows'
height with a placeholder the size of each (§4, Skeletons), so the bar is the
same height while the RSVP replies load as after, at both widths. A module
with one view has no bar.

**What each Guests tab lends it.** RSVPs: a divider, the event strip and an
owner's download in the first row; the slim search, the reply filter and the
reply key in the second, the sort select after the search where the guests are
stacked, since no column head is there to press; below a 45rem panel (37rem for a
viewer) the search, the sort, the key and the download in the second and the reply
filter in a third.
Households: the count and the search in the first row; below a 61rem panel the
count stands over the list, whole, and the search has the bar to itself; below
47rem the count is in the intro, beside the download, and wraps to keep it there
while it has 8rem to wrap in. Edit:
the count of guests with no event, when there are any and the panel is at least
67rem; Add household, an icon alone below 39rem; a divider; and the mode switch,
icons alone below 56rem. Those are the narrowest panels the words fit in beside
the five sub-tabs:
nothing in the bar may meet them, whatever the count. Below 19rem (a 320px
window) the icons do not fit beside the sub-tabs' either, and take the second
row. `GuestsEditor.no-events.browser.test.tsx` checks each side of each width.
A sixth sub-tab, or a longer word, sets every one of them again. The count and Add
household come first in the document as on screen, so Tab meets them where the
eye does. The count is leftmost, so nothing else moves when it goes; choosing
Spreadsheet import takes both away, and the right-aligned switch stays where it
was rather than sliding over by their width.
Questions: a divider and the event strip, in the first row, its tabs the events'
names alone, with no count.
Answers: the same divider and strip, and an owner's Download menu in the first
row; the search and the choice of question in the second. Below 36rem the menu is
an icon beside the search, and the choice of question has a third row.
The strip keeps at least 8rem beside the five sub-tabs on all three pages, from a
390px phone up. A narrower phone leaves it what is left, 150px at 375px and 95px
at 320px, and it scrolls. `AnswersView.browser.test.tsx` checks each width.
"Showing n of m" and the tallies stay in the panel, under the bar.
Measured with the third phone row, the phone RSVP stack is 185px of its 200.

**One variant, chosen by the panel.** A view names the narrowest panel its wide
layout fits and draws its narrow layout below it, coming back only a rem above it
(`createCompact` in `ViewBar.tsx`). The households' tables need 47rem (41rem
without the Plus-one column). The RSVP table needs 42rem beside the column for an
editor and 35.5rem for a viewer, its columns and 7rem of Dietary, so a panel of
64.5rem and of 58rem. An editor's guests are never a table without the column, since
a form cannot open inside one; a viewer's are, from 35.5rem of panel. One variant is
drawn, never both hidden by CSS. Narrow, guest rows stack as blocks and nothing
scrolls sideways.

**Households two across.** From twice a household table's narrowest, 94rem of
panel (82rem without the Plus-one column), the list stands two across under two
head strips, a hairline between them. It reads across and then down (the owner's
choice, englishstreetventures/osn#3125): the first household left, the second
right, the third under the first, so one pass down the page reads it all and Tab
follows. The shorter of a pair leaves its room empty. A search, an open menu, the
focus and the reader's place carry across the line.

**Households.** Each household is a `group` named by its household, with a
table of its own under one head strip that sticks at layer 2. The strip is a
table with the same `<colgroup>` (Guest, Events at a third, +1 7rem, Code
11rem), hidden from assistive technology; each household table keeps its own
heads, `Th srOnly`, in its layout with no height. The household bar holds at
layer 3 while its household is on screen and lets go at its end: the name in
`--text` (`--text-muted` once deactivated), its state as a status mark, "+1
n/m", then four icon actions with their
names as tooltips — Allow everyone, Allow no one, Copy message, Deactivate (or
Reactivate). Deactivate's confirmation takes the icons' place in the same row.
Narrow, the state is one word, and the
actions sit behind a "⋯", where Copy message alone leads with its glyph (the
copy glyph at 14px, 8px before its words in one `span`, as the invite
builder's phone menu leads only a hidden section's row) and the other rows
keep their words alone; Deactivate there opens a confirmation dialog,
since a menu closes on choosing. One menu serves the list: each "⋯" is a plain
button that opens it for its own household, on its first item from the
keyboard, and closing gives focus back to that "⋯". Deactivate's dialog opens
once the menu has gone and focus is back on the "⋯", so closing the dialog
gives focus back to the "⋯" too. A "⋯" pressed while the last menu is still
fading waits for it to go.

**Edit.** A card's header — the name field, the claim code and Delete household,
then the column heads — sticks at layer 2 inside its card and lets go at its
end. It paints the card's `bg-surface/30` composited over `--bg` as one opaque
ground. The editor table is fixed layout with explicit column widths, shared by
the header's head strip, which follows the table's sideways scroll through one
capture-phase listener for the whole editor. An event name too long for its
8rem column is cut short with an ellipsis and becomes a button that opens the
whole name, by touch or keyboard, in the editor's one popover. Narrow, the header holds the name alone, its
label the field's own. Add household hands focus to the new card's name, on
screen between the stack's foot and the save bar, however far down the list it
lands. With an error on a card, the save bar's "Fix N errors" is a button —
`proseLinkClass({ tone: "danger" })` on a `<button type="button">`: underlined at
rest 2px off the words, in the line's own danger ink, at the line's own regular
weight, with the 2px `--focus` ring at a 2px offset (§4, Focus); "before saving."
after it as words — that takes focus to the first error in list order: the household's
name, or the guest's Email field when the address is all that is wrong,
otherwise the guest's first field marked invalid. The field lands on screen
below its card's header and above the bar, not the card's top, when the card
is taller than the window. When every error is on an event, which the editor
does not show, the line is words alone.

A guest with no event ticked carries the status mark "No event" (tone `maybe`,
the `minus` glyph) on a line of its own under their row. A guest's row and the
lines under it are one `<tbody>`, so they share one hairline and one hover
ground. The mark holds at the panel's left edge while the table scrolls
sideways, and below 36rem the guest's name follows it, since the name has
scrolled away by the time the ticks show. It is information: never the danger
ink, never `aria-invalid`, and Save stays open. The guest's first tick box is
described by it, and the mark goes with the first tick.

The count says how many there are and goes to the next: a `quiet` `sm` button
in the bar from 67rem, holding the mark's circle and "12 with no event"; below
that a sentence under the editor's heading with a "Show next" button beside it,
since a bare number in the bar next to Add household's plus reads as a stepper.
Each press takes focus to the first tick box of the next such guest in list
order and round to the top, in the middle of the window, with the focus ring
drawn after a mouse press too. The row it went to carries its own "Show next"
while another is left, before and after the tick, so the next step is where
focus already is. When that guest is removed, or the list is loaded again, it
goes on from the same place in the list. The sentence shows once anyone has
been without an event since the editor opened, and then says "Every guest is
invited to an event." at none, so the list does not jump up at the last tick.
When it first shows above a host who has scrolled down the list, the editor
scrolls the page by the room it takes, so the card they are in stays put. A
wedding with no events shows none of this. Nothing here moves: ticking is too
frequent, and a focus jump is never animated.

**Moving within the stack.** A search, a reply filter, a sort or an event change
made deep in a list brings the list's top back to the stack's foot (in the RSVP
table, its first row to the foot of the head row), focus left in the field; made with the list already in view, it moves nothing
(`lib/scroll-to-results.ts`). A sub-tab or module change made with the bar
stuck puts the new panel's top at the foot, once, and holds the panel at least
a screen tall until its view's data lands, so the page cannot clamp meanwhile.

**Icon-only controls.** Every control that shows an icon instead of its words
keeps its words as its accessible name and shows them in a tooltip on hover
and on keyboard focus (`ActionTip.tsx`). The tooltip is for the eye only, and
there is one for the whole page: each control carries its words as `data-tip`,
and the shell's `TipLayer` draws a single panel beside whichever one the
pointer rests on (after 300ms, at once within 300ms of the last) or the
keyboard reaches (at once). A word longer than the panel breaks inside it. It
stays open while the pointer moves onto the panel and rests there. A touch, a press, Escape, activating the control or
its leaving the page closes it. A list of 300 households, four icons each,
mounts no tooltip machinery until someone hovers.

### A table of counts

The diff counts in a change's preview (`PlanCounts`) are four short columns, and
Delete, the last, is the one the preview is for. The table never scrolls
sideways to show it: in a box under 26rem each record type is a line of its own
instead ("guests: 1 added, 0 changed, 5 deleted"), its name in `--text` and the
counts in `--text-muted`. The box is measured, not the panel, since the editors
draw the preview in a dialog, and one variant is drawn at a time. Guests who
move to another household have a line of their own under the counts, in both
layouts, in `--text-muted` at `text-ui-sm` ("2 guests move to another
household."), drawn only when someone moves.

### A WithJoy file's preview

The import's preview of a WithJoy file opens with a report above the counts
(`WithJoyReport.tsx`): what the file holds, the picker for its main event, its
other events, the questions, what to know, and the columns that stay behind. It
is drawn on the preview's own box with no box of its own, each part headed by an
`Eyebrow`, and prose kept to `max-w-prose`. A file may ask about fifty guests,
on a phone, so:

- **One question is one row between hairlines**: a sentence in the body ink with
  the guest's name at medium weight, then its two answers as native radios, side
  by side where they fit, 44px tall on a phone. What the questions have in
  common — "Same guest, or someone new?" and what someone new goes without — is
  said once, over the list. Each radio group is named by its own sentence and
  that question, and the answer that costs something is described by the cost.
- **Questions are grouped by why Cire asks**: another name, the same name,
  another household. Three or more of the last two can be answered at once from
  a small pill beside the heading, its target 44px tall on a phone as the
  answers' are.
- **A question the keyboard reaches is shown whole.** The focus lands on an
  answer, and a sentence can name ten people, so the row scrolls to stand
  between the view bar and the foot bar.
- **Who a guest is starts with no answer; where they go starts on Keep.**
- **The open count stays in view.** While a question is open or a pick differs
  from the preview, a bar stands at the foot of the window, on the phone's tab
  bar. It is the guests editor's save bar (`FIXED_BAR`): `fixed` in a `Portal`,
  `--surface` at 95% under one hairline, `py-3`, from the sidebar's edge to the
  window's (§5, A bar fixed to the foot), what it holds in line with the
  report's own text (`save-bar-column`). Its words are in `--text`, where the
  editor's are muted: they count what the host still has to answer. It says how
  many questions are open and, after a pick, that the counts are from before it,
  and holds "Next open question" and Update preview. The words take the row beside the buttons where 12rem is left for
  them, and a row of their own where it is not; the buttons stay together. "Next
  open question" brings the next one to the middle of the window with the focus
  in it, going on from the question the focus was last in and round to the
  first, as the guest editor's "Show next" does. Below `md`, where the two
  pills' targets grow to 44px, stacked pills stand 16px apart, so their targets
  do not meet.
- **The bar rises, and nothing on the page moves** (the owner's choice,
  2026-12-29: "it causes CLS which is not good"). It rises as the editor's bar
  does and goes at once (§4, The unsaved-changes bar). It stands over the page,
  so the page keeps room for it at its end for as long as a WithJoy preview is
  on screen, whether the bar shows or not: 9rem, 6rem from `md`, and 40% of the
  screen under 20rem of window, which is the most the bar takes there. The bar's
  tallest is 8.9rem at 20rem of window, 6.1rem at 24rem and 3.9rem at 48rem; one
  made taller still, by a reader's own text spacing, gets its own height of room
  instead. The import of a Cire sheet has no such bar and
  gets no room.
- **A line that changes with a pick keeps the room of its longest words**
  (`holds-longest`): the line beside Apply, which stands empty when Apply is
  ready, and the picker's hint, which loses a sentence once an event is picked.
  The words that hold the room are unseen generated text, in no accessible name
  or description.
- **Apply names the first thing it waits for**: the open questions, then the
  update, then the ticks. With nothing to wait for and no main event picked, the
  same place says what applying now goes without: "No main event picked, so new
  guests aren't invited to one yet." Apply stays open. The picker's hint says the
  same while nothing is picked, and so does the line that stands in for the
  picker when the schedule is empty.
- **Guests who leave are a `warn` `Notice`**, the one block of the report with a
  ground, since their replies go with them.
- **A couple's own words wrap anywhere and read from their own side**
  (`dir="auto"` on each name). A column is the import guide's outlined code mark
  (`ImportColumn`).

An update keeps the old preview on screen, `aria-busy`, its answers held still,
and then puts the focus on the report's heading; a failed one puts it on
Preview. `ImportPanel.withjoy.dom.test.tsx` holds the states, and
`ImportPanel.withjoy.browser.test.tsx` the words inside the box at 390 and
1280px, every question clear of the bar and the view bar as Tab and "Next
open question" reach it, each control after the report clear of the bar, the
bar's words at 4.5:1 over black and white, its targets apart, and its rise. It
also reads the place of the counts, Apply and Change history before and after
the bar comes and goes, and at the page's end with text at 16 to 32px.

### A table that scrolls with the page

A long table whose head row must stay on screen — the RSVP table, each
household's table — scrolls with the page, `Table scroll="page"`: its box
clips sideways instead of scrolling, so the document stays the scroller and
the pinned head row sticks to the page under the call site's offset
(`top-[calc(var(--chrome-h)+var(--bar-h,0px))]`, which wins over `pin`'s
`top-0`). A clipped column is gone, so such a table is never drawn narrower
than its columns: below that width the view draws its narrow layout instead.
Page mode is no tab stop and no region; the table is named by its caption or
`aria-labelledby`.

`@shared/ui`'s `pin` variant on `Th` pins the cells; classes at the call site
cannot, because a pinned cell paints the page ground so the rows passing under
it never show through. That only reads right on a table set straight on the
ground, not on a tinted card.

The box-scrolling table (the default) stays for a table that must scroll
sideways at any width — the guest editor, which grows a column per event —
with `pin` on `Th` and `Td` (`top`, `top-start`, `start`) where its box also
scrolls down. Pin a column only where the box can scroll sideways: each pinned
cell costs every scrolled frame.

### Long lists draw near the screen

A list that can run to hundreds of rows — the households, the guest editor's
household cards, and the RSVP replies — draws only the rows near the screen: a
box as tall as the whole list, with those rows drawn at their places in it, and
the rest drawn as the page reaches them (`lib/window-list.ts`, on
`@tanstack/solid-virtual`). A table's rows cannot leave its columns, so the
RSVP table, and its stacked replies with it, draw their rows in flow, between a
spacer row as tall as the rows above not drawn and one as tall as those below. The page still scrolls the window, the scrollbar
is the whole list's, and each row's own sticky bar still holds under the stuck
stack while its row is on screen. What it keeps:

- **No row jumps.** The row across the foot of the stuck stack is where the
  reader is, and stays put as rows above it are drawn and measured, as the
  page scrolls up, and as the panel crosses its narrow line.
- **Focus is never dropped.** The row holding focus stays drawn wherever the
  page goes, with one row either side, so Tab and Shift+Tab always have a next
  row to go to and a dialog gives focus back to a control still in the page. A
  row whose menu is open stays drawn too, until its menu has given focus back
  to its "⋯", and a control blurred as the rows around it are reordered gets
  focus back. A card whose event-name popover is open stays drawn, and Escape
  gives focus back to its head.
- **An edit does not move the page.** On Edit, a card on screen that gains or
  loses a guest grows or shrinks at its foot, the page still; Undo, Discard or
  "Reload and keep my edits" putting a household back far above leaves the card
  at the stack's foot where it was; a card deleted from under the stack is
  closed over by the next. A card drawn again keeps where its table was
  scrolled sideways. On RSVPs, a reply opens beside the list, which does not
  move; with no column it opens in its guest's block and grows at its foot, the
  page still. One closing, or moving to another guest, or a save or a read that
  changes the rows above the reader, leaves the guest at the stack's foot where it
  was.
- **Focus goes back where it came from.** Cancel and Save give focus back to
  the guest's reply button: at once when the guest is on screen, otherwise in
  one move of the page that puts the guest at the stack's foot. A guest the
  reply filter no longer shows hands it to the guest now in its place. The
  host scrolling, touching or typing before then keeps focus where they put it.
- **The order is the list's.** Rows sit in the document in list order, placed
  with `top` or in flow between spacers, never a transform: Tab follows the
  screen, and a row is never a stacking context for the bar that sticks inside
  it.
- **Print draws every row**, in the page's flow. A side column prints above the
  list, whole and not scrolled, since paper has the width of one column. On a
  page that is a form or a card it prints after the page, and the gift list
  prints alone, since what stands beside it is a form.
- **A screen reader is told there is more.** A line before the list, read in
  place and not announced as the page scrolls, names the rows drawn and the
  total: "Showing households 1–12 of 300; scroll or Tab for more", the same
  words on Edit and RSVPs ("Showing guests …"). A list two across counts what it
  holds, not its rows of two. A search says how many match, once. The RSVP table
  also numbers its rows (`aria-rowcount` on the table, `aria-rowindex` on each
  row, the head row counted), and each stacked reply says where it is in the
  set (`aria-posinset`, `aria-setsize`).

The cost, the owner's choice on englishstreetventures/osn#2602 ("Virtualise the
lists", and for RSVPs "Virtualise"): the browser's find in page no longer
finds a row that is not drawn. On Households and RSVPs the list's own search
does. Edit has no search; "Fix N errors" takes
the host to an error wherever its card is.

### A column head that sorts

A sortable head holds a button, and the `th` around it carries `aria-sort` — on
the sorted column only. The button sets `uppercase` itself, because a button
does not inherit a text transform. Beside the label, at 14px and stroke 1.75:
`arrow-up` or `arrow-down` on the sorted head, a faint `chevrons-up-down` on
one that could be. A click sorts ascending, a second click reverses. The sort
belongs to the view, not the address.
