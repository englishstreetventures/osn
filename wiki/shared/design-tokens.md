---
title: Design tokens — @shared/design-tokens and the ui-* contract
tags:
  - architecture
  - design-system
  - tokens
related:
  - "[[component-library]]"
  - "[[component-lab]]"
  - "[[frontend-patterns]]"
  - "[[browser-tests]]"
  - "[[toast]]"
  - "[[osn-and-musubi]]"
  - "[[house-lint-rules]]"
last-reviewed: 2026-12-24
---

# Design tokens — `@shared/design-tokens` and the `ui-*` contract

One neutral vocabulary that the shared component packages write and every app
maps onto once. Colour roles, plus type, tracking, leading, radius and measure
scales, and a title weight.

## The problem it solves

Two token vocabularies were in use across ten frontends: shadcn's semantic names
(`--card`, `--primary`, `--muted-foreground`) in `@musubi/social` and
`@pulse/web`, and cire's house ramp (`--gold`, `--bg`, `--text-muted`) in every
`@cire/*` app. A component cannot be shared across that split, because it has to
name a colour to paint one.

Without a shared vocabulary there are only three ways out, and a codebase that
lacks one ends up using all of them: write the component in plain CSS keyed off
its own custom properties, beat the library's defaults with `!important` at
every call site, or keep a duplicate component per app. The contract exists so
that none of the three is ever the answer.

## The shape

```
  app vocabulary          contract              component
  ──────────────          ────────              ─────────
  --card         ──map──▶ --ui-surface  ──────▶ bg-ui-surface
  --gold         ──map──▶ --ui-accent   ──────▶ bg-ui-accent
```

Three rules, and they are the whole design:

1. **The contract is library-facing.** `@shared/ui`, `@cire/ui` and
   `@osn/auth-ui` are held to `ui-*` utilities, each package's own class
   attributes included (`@osn/auth-ui`'s `tests/token-contract.test.ts`
   holds its). Application code is not held to them — every
   `bg-card` in pulse and `text-gold` in cire stays exactly as written. An
   app may still write one where it wants the contract's step or role:
   pulse and cire take their type and tracking steps from the contract
   (`text-ui-sm`, `tracking-ui-wider`), and cire its leading and radius
   steps too.
   `@shared/toast` reaches the same end by a different route: it compiles no
   utilities at all and reads its own `--toast-*` properties from plain CSS
   ([[toast]]).
2. **An app maps once.** A `:root` block naming each `--ui-*` in the app's own
   vocabulary. That is the entire integration; the package carries the
   `@source` and `@custom-variant base` the components need, so no app declares
   either.
3. **The namespace is what makes it real.** Nothing an app writes can collide
   with a contract utility, and nothing a contract utility reads depends on an
   app's naming.

Adopting it is two lines:

```css
@import "tailwindcss";
@import "@shared/design-tokens/tokens.css";

:root {
  --ui-surface: var(--card);
  --ui-ink: var(--foreground);
  --ui-accent: var(--primary);
  /* … */
}
```

### Why the prefix is `ui-`

A prefix has one job here: keep a library's vocabulary from colliding with an
app's. What it needs to be is short, unclaimed by Tailwind, and descriptive of
what the names are for — and what these names are for is user interface.

It also gets read as a claim about ownership, which is the part worth getting
right. Nothing in `tokens.css` belongs to the identity system: no
implementation has to spell `--ui-surface` to interoperate with anything, and
the surfaces reading these tokens include cire's guest site and the marketing
pages, which never touch an OSN ceremony. An `osn-` prefix therefore asserted a
relationship the components do not have. [[osn-and-musubi]] is what decides
which name a new package, token or identifier takes.

## The tokens

| Group    | Names                                                               |
| -------- | ------------------------------------------------------------------- |
| Grounds  | `ground`, `ground-deep`                                             |
| Scrim    | `scrim`                                                             |
| Surfaces | `surface`, `surface-raised`, `surface-sunk`                         |
| Edges    | `hairline`, `hairline-strong`, `choice-edge`                        |
| Ink      | `ink`, `ink-secondary`, `ink-tertiary`                              |
| Accent   | `accent`, `accent-strong`, `accent-soft`, `accent-ink`, `accent-mark`, `on-accent` |
| Status   | `success`, `warn`, `danger`, `on-danger`                            |
| Focus    | `focus`                                                             |

Scales, each spelled as a Tailwind utility: `text-ui-xs` … `2xl`,
`tracking-ui-tight` … `ultra`, `leading-ui-none` … `relaxed`,
`rounded-ui-hair` … `pill` plus the four role radii `rounded-ui-control`,
`rounded-ui-field`, `rounded-ui-sheet` and `rounded-ui-menu-row`, `font-ui-body` /
`-display` / `-mono`, the weight role `font-ui-title`, and the measure scale
`max-w-ui-xs` … `3xl` — declared as `--container-ui-*`, which is the namespace
Tailwind reads a `max-w-*` from.

Three groups sit outside `@theme` as plain custom properties, because a
component consumes them inside its own rule rather than as a utility:
`--ui-focus-width` / `--ui-focus-offset`, the motion tokens (§Motion, below)
and `--ui-elev-1|2`.
Aliasing those would generate utilities nobody spells. No `@shared/ui`
primitive reads the two focus tokens: it draws focus with Tailwind's fixed
2px utilities (`ring-2`, `outline-2`, `outline-hidden` and their offsets), so
a surface that sets them moves only the rules it writes itself, such as the
lab's focus story. `CONTRACT_COLOR_TOKENS`
and `CONTRACT_SCALAR_TOKENS` in `src/index.ts` are the enumerable form of both
lists, and `tests/tokens-css-agrees.test.ts` fails if they and `tokens.css`
drift apart.

**`control`, `field`, `sheet` and `menu-row` are roles, not sizes**, the same
way `focus` is its own colour rather than an alias of the accent. How round a
_button_ is turns out to be independent of how round a card is, and so is how
round a _text field_ is: `Button` reads `control`, while `Input`, `Textarea`
and `Select` read `field` (`shared/ui/src/ui/control.ts`), so an app can give
its buttons pill ends without making its fields pills, which read as search
boxes. The top edge of a _bottom sheet_ is a third: a sheet's grip is measured
against the screen edge it is pulled from, not against a card. A _row inside a
menu panel_ is the fourth: `DropdownMenu`'s rows in both looks and `MENU_TOUCH`'s
rows read `menu-row` (`menu-classes.ts`, `menu-touch-classes.ts`). It is apart
from `sm` because `sm` is also the corner of small marks: `@shared/ui`'s drawn
`Checkbox`, a 16px box, reads it, and an app that raised `sm` to round its menu
rows like its list rows would turn its checkboxes into circles, which read as
radio buttons.

Each role falls back to a sized step, so an app with no opinion gets its own
value rather than one from the package: `control` to `md`, `sheet` to `lg`,
`menu-row` to `sm`. `field` falls back to `control` first and only then to
`md`, so an app that maps `control` alone keeps its fields and its buttons
alike.

| Role       | musubi                    | pulse                            | cire                                     |
| ---------- | ------------------------- | -------------------------------- | ---------------------------------------- |
| `control`  | pill                      | `--radius`, the same as its `md` | pill                                     |
| `field`    | `--radius-md`, 8px        | not mapped: `--radius`           | 14px                                     |
| `sheet`    | not mapped: its `lg`      | not mapped: its `lg`             | 1.75rem on the guest and marketing sites |
| `menu-row` | `--radius-md`, 8px        | not mapped: its `sm`, 6px        | not mapped: its `sm`, 6px                |

`shared/ui/tests/dropdown-menu-default.browser.test.tsx` holds a default row at
`--ui-radius-sm`'s corner while no menu-row corner is mapped, and at the role's
once one is; `dropdown-menu.browser.test.tsx` holds the accent and touch rows
the same way. The E2E suite reads a row of each of pulse's avatar menus at 6px
under pulse's own stylesheet (`tools/e2e/tests/support/pulse-menus.ts`), a row
of Musubi's theme menu at 8px (`musubi-surfaces.ts`), and Musubi's drawn
"Delete everything" box at 6px (`musubi-account-deletion`), so Musubi's menu
rows take its 8px row corner while its checkboxes keep the small one.

cire's sized steps are 2px `hair`, 6px `sm`, 10px `md`, 16px `lg` and 999px
`pill`, and its `--toast-radius` is `md`. All four cire stylesheets carry the
same values: `cire/vendor/tests/styles/tokens.test.ts` reads each one and fails
if a role or a step differs, bar `sheet`, which host and vendor do not map, and
fails if any of the four maps `menu-row`. What each step paints in cire is
`cire/host/DESIGN.md` §4.

**`title` is a weight role**, not a step on a weight scale: the weight a shared
part sets a short title or a tag in, one step over body text. An app maps
`--ui-weight-title`; parts read it through `font-ui-title`, which `tokens.css`
declares as `--font-weight-ui-title: var(--ui-weight-title, 600)` in its
`@theme inline` block. Tailwind tells it apart from the `font-ui-*` families by
the key: `--font-weight-*` builds a weight utility, `--font-*` a family. The
fallback is 600, Tailwind's `font-semibold`, so an app that maps nothing sets
those parts semibold. `@shared/ui`'s `Badge`, `DialogTitle` and `CardTitle`
read it ([[component-library]], §Variant components, §Overlay components and
§Simple styled components). Musubi maps it to 500 in the contract block of
`musubi/social/src/App.css`, and the lab and the metrics dashboard, which
import that stylesheet, draw its 500. Pulse and cire map nothing: pulse draws
a badge and a dialog title at 600 and no `CardTitle`. Musubi draws dialog and
card titles at 500 and no badge. In the lab, `DialogStory`, the unmapped
columns of `CardTitleWeights` and `BadgeWeights`, and every cire subtree
(`cireStyle()`) lend `initial`, so they draw 600 whatever the lab maps. `shared/ui/tests/badge-default.browser.test.tsx`,
`dialog-default.browser.test.tsx` and `card-default.browser.test.tsx` each hold
an unmapped badge's or title's whole computed style, and pulse's
`tests/styles/token-contract.browser.test.tsx` holds 600 for its badges and the
dialog title under pulse's own stylesheet.

**`scrim` is the veil a modal lays over the page.** `Dialog`'s overlay
(`bg-ui-scrim`) and `Modal`'s `::backdrop` both read it, so an app has one
backdrop for one kind of interruption, and one line to change it. It is a
translucent colour measured against nothing, so it sits in no contrast pair and
no app has to map it: its own group, `scrim`, in `CONTRACT_COLOR_TOKENS`. The
fallback is black at 50%. `::backdrop` inherits from its dialog, so a mapping on
`:root` reaches it.

| App    | `--ui-scrim`                                                                            |
| ------ | --------------------------------------------------------------------------------------- |
| musubi | not mapped: black at 50%                                                                |
| pulse  | not mapped: black at 50%                                                                |
| cire   | `color-mix(in srgb, var(--ui-ground-deep) 72%, transparent)`, in all four stylesheets |

cire's line sits in the `:root` contract block beside `--ui-ground-deep`, where
`data-theme` and an invite's palette also land, so the backdrop follows both.
`cire/host/tests/styles/modal-scrim.browser.test.tsx` and
`cire/invites/tests/styles/modal-scrim.browser.test.tsx` compare the painted
backdrop with that expression in each theme and palette; `cire/vendor`'s
`tests/styles/tokens.test.ts` holds the four stylesheets to the one line.

**Raised panels cast `--ui-elev-2`.** `Modal`, `Dialog` and a `Card` with
`elevation="raised"` read it, and the accent `DropdownMenu` reads it after an
app's own `--elev-2`. So an app that maps it once themes its dialogs, modals
and raised cards, and the accent menu where the app sets no `--elev-2`.
`Popover`, `Tooltip` and the default and touch menus cast Tailwind's
`shadow-md` or `shadow-lg` and do not follow it. No app maps it, so musubi's
and pulse's dialogs cast the fallback, `0 8px 24px rgb(0 0 0 / 0.12)`.

`@cire/ui` also reads a few of cire's own app tokens, outside the contract,
with a fallback at each use: the glass's `--glass-edge`, `--glass-ring`,
`--inner-lip` and `--elev-1`, the motion ladder's `--dur-*` and `--ease-*`, and
the portals' two pill tokens, `--pill-ground` and `--pill-sm-height`, which
only the host and vendor portals set, so one `Button` draws grounded 28px pills
there and clear 31px ones on the guest site ([[component-library]], §cire's
`Button`). They are not contract tokens because nothing outside cire reads
them.

Two names are worth reading twice. **`ground-deep` is not "darker"** — it is
what the page recedes _to_, behind a sticky bar or under a scrim, and on a dark
theme it is lighter. **`accent-ink` is not `on-accent`**: `accent-ink` is accent
text on the page, `on-accent` is the label on a filled accent ground, and the
two have opposite contrast requirements.

## Motion

Each motion token is named for its job. **Choose one by its job, never by the
nearest number**: a hover timed on `--ui-dur-exit` because 80ms looked right
would change pace the day exits do, and a sheet on `--ui-dur-fast` would stop
following an app that slows its panels. `tokens.css` carries the same job as
a one-line comment beside each value, and `CONTRACT_SCALAR_TOKENS.motion`
lists them. A duration, delay or easing written out where a token belongs
fails `house/no-literal-motion` in TypeScript and
`scripts/check-motion-literals.ts` in `.css` and `.astro` files; a fallback
inside `var()` passes. A literal moves to the token of its job even when the
value changes. Tailwind's `ease-out` class reads the app's `--ease-out`:
Tailwind's own curve outside cire, cire's own curve inside it (below). It is
never `--ui-ease-out`: for the contract's curve write `ease-(--ui-ease-out)`
([[house-lint-rules]] §Literal motion).

| Token | Value | Used for |
| --- | --- | --- |
| `--ui-dur-fast` | 120ms | A hover, a press, a small panel arriving |
| `--ui-dur-base` | 200ms | A panel swap, a pill sliding, a `Dialog` sheet leaving |
| `--ui-dur-slow` | 320ms | Something crossing the screen: a `Dialog` sheet rising |
| `--ui-dur-exit` | 80ms | An overlay closing: a menu, a popover, `Dialog` as a card. `Modal` exits on its own `--ui-modal-exit` ([[component-library]], §Overlays: `Modal`); a `Dialog` sheet below `md` on `--ui-dur-base` |
| `--ui-ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Something arriving |
| `--ui-ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Something moving between two places |
| `--ui-ease-exit` | `cubic-bezier(0.22, 1, 0.36, 1)` | An overlay closing: a menu, a popover, `Dialog` as a card. `Modal`'s exit runs `ease-in`; a `Dialog` sheet below `md` leaves on `--ui-ease-sheet` |
| `--ui-ease-sheet` | `cubic-bezier(0.32, 0.72, 0, 1)` | A `Dialog` sheet rising and leaving below `md`: quick off the mark, long to settle, as iOS sheets move |
| `--ui-scale-enter` | 0.96 | How small a floating panel starts as it arrives: a menu, a popover, a tooltip, `Dialog` as a card (a sheet below `md` slides instead) |
| `--ui-scale-exit` | 0.98 | How small an overlay ends as it leaves, `Modal` included |
| `--ui-distance-enter` | 24px | How far `Modal` rises into place |
| `--ui-distance-exit` | 8px | How far `Modal` sinks as it leaves |

**An exit is shorter and smaller than its entry.** A panel leaving has nothing
more to tell the reader, so it gets out of the way: 80ms against 120ms, and it
ends at 0.98 where it started at 0.96. `Modal` keeps its entry's own 0.98, so
its exit is softer by distance and time alone (8px in 150ms against 24px in
350ms). Musubi sets the two scale tokens to 1 (below); no app sets the
durations or distances, so every app runs those, and pulse and cire run the
scales too.

**An exit has its own curve.** `--ui-ease-exit` carries the same curve as
`--ui-ease-out`, so an overlay leaves on the curve it arrives on. They
are two tokens so that an app can map `--ui-ease-out` onto its own arriving
curve without moving its overlays' exits, which `animate-out` times. Cire
maps `--ui-ease-out` (below); no app sets `--ui-ease-exit`.
`overlay-motion.browser.test.tsx` holds each overlay that exits
on `--ui-ease-exit`, unmoved by `--ui-ease-out`, and
`dialog-default.browser.test.tsx` holds an unmapped `Dialog`'s entry and exit
on the one curve ([[browser-tests]]).

Cire's own `--ease-out` is a different curve, `cubic-bezier(0.23, 1, 0.32, 1)`,
the owner's choice of 2026-11-11 for all four cire apps and their one curve
for something arriving ([`cire/host/DESIGN.md`](../../cire/host/DESIGN.md) §4).
The shared parts that read `var(--ease-out, var(--ui-ease-out))` follow it
there, and so does every transition that names no easing: each cire stylesheet
sets Tailwind's `--default-transition-timing-function` to `var(--ease-out)`,
which outside cire stays Tailwind's `cubic-bezier(0.4, 0, 0.2, 1)`. Each cire
stylesheet's contract mapping also sets `--ui-ease-out: var(--ease-out)` (the
owner's choice of 2026-11-12), so `Modal`'s rise and every `animate-in` entry
(`Tooltip`, `Popover`, the default `DropdownMenu`) arrive on cire's curve too.
The exits stay where they were: `animate-out` reads `--ui-ease-exit`, which no
cire stylesheet maps, and `Modal` leaves on `ease-in`.
`cire/vendor/tests/styles/tokens.test.ts` fails if one cire app drops the
mapping or maps an exit, and cire host's
`tests/styles/overlay-curves.browser.test.tsx` reads a `Popover`'s and a
`Modal`'s curves back as they run.

**A `Dialog` sheet slides.** Below `md`, `Dialog`'s `sheet` presentation
rises from its own height below the bottom edge over `--ui-dur-slow` and
falls back over `--ui-dur-base`, both on `--ui-ease-sheet`, at full opacity
and with no scale, whatever the scale tokens hold; its scrim fades in and out
on the same pace and curve. The owner chose it for every sheet ("B: slide
up", #2045, 2026-11-13). It moves by CSS transitions, not the keyframes the
other overlays run, so a sheet closed part-way up or reopened part-way down
turns round from where it is: `transform` on the panel and `opacity` on the
scrim, from `@starting-style` in and to the closed state out, through
`animate-sheet-in` and `animate-sheet-out` in `tokens.css`. The slide is on
`transform`, never `translate`, because the card's centring and the sheet's
reset of it are both on `translate`: listed, it would fly a sheet in from the
middle of the screen when a phone turns with it open. UI SDK keeps a
closing panel drawn while the CSS animations and transitions its close starts
run ([[component-library#Overlay components (Dialog, Popover, Tooltip, Tabs)]]),
so the slide out is what keeps a closing sheet on the page, and the two
utilities run no keyframes. At `md` and up the sheet is
the centred card and runs the card's keyframes. Carried across `md` while
open, it does not slide: down across it, it sits on the bottom edge at once;
up across it, the card's entry runs again. `@starting-style` needs Chrome 117,
Firefox 129 and Safari 17.5, above the floor in [[frontend-patterns]]
§Supported browsers; on a browser between the floor and those versions a
sheet appears at once and still slides out (or fades out, under reduced
motion, below).
`Modal`, on the same rule, has the same gap. `overlay-motion.browser.test.tsx` holds the slide, its
pace and curve, the scrim, the turn-rounds, the `md` crossing, the
reduced-motion fade, and a closing sheet staying on the page until its slide
or fade has ended ([[browser-tests]]); `musubi-surfaces.ts` holds Musubi's
create-profile sheet sliding on a real page, and pulse's
`share-sheet-motion.browser.test.tsx` holds its share sheet's first frame,
sliding and fading.

**A `Dialog` sheet dragged and let go settles on a spring, not a token.**
Below `md` a sheet follows a finger dragged down its title row
([[component-library#Overlay components (Dialog, Popover, Tooltip, Tabs)]] has the gesture), and once let go it closes
or goes back on a critically damped spring with a 0.3s response, started at
the speed the sheet had: the owner's "Soft spring, 300-360ms" on #2288
(2026-11-23). Its length and curve differ with every release, so no token
holds them. At release `settleCurve` (`@shared/ui/lib/spring`, the one cire's
guest-site event sheet settles its swipe on) samples the spring into a
`linear()` easing, or a `cubic-bezier()` with the same first slope where the
engine has none, and the drag writes that easing and its length inline as the
panel's and the scrim's `transition-duration` and `transition-timing-function`.
A close ends once 3px of travel is left (`endWithinPx`, the owner's answer
on #2288), since nobody watches a sheet's last pixels leave the screen; a
return runs on to rest. UI SDK waits on those transitions, so it keeps
both drawn until the panel has left. Only the release takes the spring: a
sheet closed by Cancel, Escape or the scrim still leaves over `--ui-dur-base` on
`--ui-ease-sheet`. Under reduced motion (the sheet's transitions are
`opacity` alone) a close fades where the sheet was let go on the sheet's own
exit, and a return fades out and back in over half of `--ui-dur-base` each,
on `--ui-ease-sheet`. The drag writes `transform` on the panel itself, never a
custom property a subtree inherits, and uses no `will-change`, which in
Chromium shifts a panel scrolled to its top by a pixel as the drag begins.

**A dialog's scroll edge follows the scroll.** Under a `DialogHeader` or a
`ModalHeader` stuck to the top of a scrolling panel, a 16px band of the
header's own fill fading to clear comes in over the first 16px of scroll and holds to the end, in place
of the hairline (the owner's choice on #2034, 2026-11-14;
[[component-library]] §Overlay components). It is the one animation here
that runs on a scroll timeline, not on time, so no duration or easing token
applies: `scroll-edge-timeline` on the panel names its block scroll
`--ui-scroll-edge` and declares the band's length, `--ui-scroll-edge-size`
(1rem), once; `scroll-edge-fade` on the header's `::after` is that tall,
inherits the header's background (`background-color: inherit`) under a
`mask-image` from opaque to clear, so it matches a `raised`, `surface` or
`ground` panel and a theme switch without a token of its own, and runs `ui-scroll-edge` (opacity 0 to 1) on the timeline, `linear` so
the band keeps level with the distance scrolled, over the same length.
Both headers' scroll padding reads the length too. Its 1ms
duration only scales to the scroll range; MDN's scroll-driven examples set
one for Firefox, which runs nothing at `auto` or 0s. The band's own
`opacity: 0` is what shows at rest in a panel whose body fits: such a panel
has no scroll range, its timeline is inactive and no keyframe applies.
Both headers write the fade class behind
`supports-[animation-timeline:scroll()]:`, and as `base:after:`, since the
other order puts the declarations inside `:where(…::after)`, which no browser
reads. A browser below Chrome 115 or Safari 26 therefore never runs the
keyframes, which it would fill at their end and so hold the band whole at
rest; it keeps the header's hairline. The reduced-motion block leaves the
band alone, so it ramps over the same 16px there: it moves nothing and runs
on no clock (the owner's "Ramp, same as normal" on #2391, 2026-11-18). A test or a script that finishes every animation on
the page holds the band whole at rest: finish only those on the
`DocumentTimeline`, as `dialog.browser.test.tsx` and the E2E suite's
`animationsSettled` do, and as `Modal`'s exit wait does. Playwright's `animations: "disabled"` cancels a
scroll-driven run for the shot, so an E2E shot of a scrolled dialog shows no
fade; `dialog-scroll-edge.browser.test.tsx` and Musubi's and pulse's browser
tests take the scrolled shots.

**The same edge at a box's foot is `scroll-edge-fade-end`.** Over the rows
that scroll on below a part stuck to the bottom of a scrolling box, a 16px band
of the fill it hangs from fades to clear upwards: put `scroll-edge-timeline` on
the box and `scroll-edge-fade-end` on the part's `::after` (or on the `::after`
of a zero-height element stuck to the box's foot), behind the same
`supports-[animation-timeline:scroll()]:` variant. It hangs above its element
(`bottom: 100%`), runs `ui-scroll-edge-end` (opacity 1 to 0) over the last
`--ui-scroll-edge-size` of the scroll range (`animation-range:
calc(100% - size) 100%`), so it is whole while more than 16px is left below and
gone at the end, and keeps its own `opacity: 0` in a box whose content fits.
Timing, the 1ms duration, `linear` and the pass through reduced motion are the
top edge's. The cire host's module rail draws it above its footer
(`cire/host/DESIGN.md`, "The rail's sections and footer").

**A fade with no scale is the two scale tokens at 1.** An app whose overlays
should fade without moving sets `--ui-scale-enter` and `--ui-scale-exit` to 1
on its root. Every shared overlay — `Dialog` as a card (and as a sheet at
`md` and up), `Popover`, both `DropdownMenu` looks and `Tooltip` — then
changes only its opacity, since
`zoom-in` and `zoom-out` read those tokens and nothing else in the keyframes
moves a panel. `--ui-scale-exit` at 1 also stops `Modal`'s exit scale. Its
entry keeps its own `scale(0.98)` (`modal.tsx`), which no token reaches, so it
still grows as it opens; its rise and sink (`--ui-distance-enter`,
`--ui-distance-exit`) stay too. No component takes a prop for it: a prop would
give a panel's scale a second home, and leave the menus and popovers of the
same app zooming. A held frame's computed `transform` is the identity matrix
rather than `none`, because the shared keyframes always declare one.
`overlay-motion.browser.test.tsx` holds the fade for all five overlays
against a control that scales, and the lab's `DialogFadeOnly` story shows it
([[component-lab]]). Musubi sets both to 1 in its contract block, so the lab
and the metrics dashboard fade too. On real pages `tools/e2e` holds Musubi's
account menu and create-organisation dialog on the fade, and pulse's avatar
menus and "More filters" dialog on the contract's 0.96 (`musubi-surfaces.ts`,
`pulse-menus.ts`).

The overlays reach them through utilities in `tokens.css`, not by reading
the tokens in their own classes. `animate-in` runs `--ui-dur-fast` on
`--ui-ease-out` and `animate-out` runs `--ui-dur-exit` on `--ui-ease-exit`;
`animate-sheet-in` and `animate-sheet-out` time a sheet's transitions on
`--ui-dur-slow` and `--ui-dur-base`, both on `--ui-ease-sheet`;
`zoom-in` and `zoom-out` set the scale an element enters from and leaves to
from `--ui-scale-enter` and `--ui-scale-exit`. Two pairs of names sit close:
`--ui-scale-enter` is the token an app sets, `--ui-enter-scale` is what
`zoom-in` writes on one element for the keyframes to read.

**Reduced motion has one home for the overlays.** Under
`prefers-reduced-motion: reduce`, a flat block in `tokens.css` sets
`--ui-enter-animation` and `--ui-exit-animation` to `none` on the root, and
`animate-in` and `animate-out` read their `animation-name` from them. Every
overlay drawn with those utilities stops moving, and a new one needs nothing
on its class string. A `Dialog` sheet below `md` is the one that still moves,
and only in opacity: it fades in and out with its scrim, in place, on its
usual pace and curve, with no transform on any frame. The owner chose the fade
on 2026-11-14 ("you can do fade in and fade out for reduced motion right?
Otherwise sure nothing moves"). The same block sets three more variables:
`--ui-sheet-transition: opacity`, which `animate-sheet-in` and
`animate-sheet-out` read as their `transition-property`, so the panel's
`transform` no longer transitions; and `--ui-sheet-hidden-transform: none` and
`--ui-sheet-hidden-opacity: 0`, which `sheet-hidden`, the state a sheet comes
from and goes to, reads in place of its own height below the edge at full
opacity. The scrim's fade is unchanged. The fade out, a transition like the
slide, keeps a closing sheet drawn until it has ended. The accent menu's pop
is its own `animation` shorthand, so it keeps its `motion-safe:` prefix. `Modal` is a transition, not these
utilities: its own stylesheet keeps the fade and drops the movement, as a sheet
does here ([[component-library]] §Overlays: `Modal`).
`overlay-motion.browser.test.tsx` holds each of these in Chromium
([[browser-tests]]).

**A press is `--ui-dur-fast` on `--ui-ease-out`.** `Button` scales to 0.97
while a pointer or a held Space presses it, and eases there and back on these
two tokens; its colour fade keeps Tailwind's own 150ms and curve
([[component-library]] §Press). The 0.97 has no token: the owner chose one
press for every app that draws `Button` (2026-11-14, #2034), so no app has a
value to set. The two scale tokens above do not reach it, so Musubi, which maps
both to 1, still presses. Under `prefers-reduced-motion: reduce` the button
does not scale at all: the rule sits behind `motion-safe:`, not in the
`tokens.css` block above. `button-press.browser.test.tsx` holds it in
Chromium.

## A `max-w-*` outside the built-in steps needs naming in the linter

Every step of the measure scale is **rem**, the contract's `max-w-ui-*` included.
That is right for a measure, which should track the type it bounds. It is wrong
for a cap that bounds a column against the _viewport_, in the one app that moves
its root font-size: `@cire/invites` steps 16px → 17px at 1024px, so a rem cap is
6.25% wider on every desktop viewport than the number it was written as.

Such an app declares its own px scale — `--container-column-*` in
`cire/invites/src/styles/global.css` — and that is ordinary app-token work. What
is not obvious is that `shadcn/no-restyle` then rejects the resulting class on a
library component:

```
"max-w-column-md" is not allowed on <Modal>: the grammar does not recognize it.
Fix the spelling, or use a class Tailwind generates.
```

Three facts settle it, and none of them is the one the message suggests.

**The rule classifies a class with `cn`'s grammar, and that grammar models
`max-w-*` only on Tailwind's built-in steps.** A `max-w-*` built from _any_
custom `--container-*` entry gets no class group, so it lands in the
`unclassified` category — and the `layout` bucket only admits a token that _has_
a group. So `allow: ["layout"]` can never reach one, however plainly a width cap
is layout. The class itself is fine: `shadcn/no-unknown-classes` reads the same
Tailwind build and is silent on it.

**This is not only about app tokens — the contract's own measure scale hits the
same wall.** `max-w-ui-sm` and `max-w-ui-2xl` on a `<Modal>` are rejected with
exactly the message above, while every built-in step (`max-w-md`) classifies
cleanly. So "use the contract instead" is not an escape from this, and the
rejected set is _everything off Tailwind's built-in scale_.

**An explicit glob does reach it.** The allow list is consulted _after_
classification, not before, so `"max-w-ui-*"` and `"max-w-column-*"` match the
token by name and return it allowed. The catch is where to put the entry: a
`contracts` entry's `allow` **replaces** the top-level one rather than extending
it, and `Modal` is inside the contract that covers `Card`, `Modal` and the menu
triggers. Named only at the top level, the entry is discarded for exactly the
components that need it, with no diagnostic saying so — which reads as "the
allow list has no effect". It also goes live everywhere else, including the four
packages where `no-unknown-classes` is turned off, where a `max-w-*` with no CSS
behind it would then pass both rules. So the entry belongs on the contract and
nowhere else, which is where `oxlintrc.json` puts it.

_Verified 2026-09-18 — `max-w-column-md`, `max-w-ui-sm`, `max-w-ui-2xl` and
`max-w-md` each put on `AnimatedModal`'s `class` in turn, with
`bunx --bun oxlint -c oxlintrc.json cire/invites/src/components/AnimatedModal.tsx`
run against each; and `max-w-column-*` tried on the top-level `allow` (no effect)
before the contract's (clean)._

## Four decisions that are easy to get wrong

### `@theme inline`, not plain `@theme`

`inline` makes `bg-ui-surface` compile to `var(--ui-surface, …)` resolved **at
the element**, not at `:root`. A subtree that redefines a token is then followed
correctly — a theme story showing light and dark side by side, a themed section
on a landing page, cire's invite preview rendering a wedding's palette inside
the organiser's own chrome. Without `inline` the alias resolves once at `:root`
and every one of those silently shows the page theme instead.

The reason `cire/host` gives for keeping _its own_ theme block non-inline does
not transfer: there the JS-read name is `--color-gold`. Here nothing reads
`--color-ui-*` from JavaScript — an app that wants a value in JS reads its own
`--ui-*`, or its own token, with `getComputedStyle`.

The lab shows the property directly. `design-system/theming` in `@tools/lab`
renders the same `@shared/ui` components three times: under musubi's mapping,
inside a `div` carrying cire's ramp as inline `--ui-*` custom properties, and
inside one that sets every token to `initial` so the fallbacks show. Only
`inline` makes the second and third columns differ from the first — see
[[component-lab]].

### Fallbacks inline, and no `:root` in the package

Every read is `var(--ui-x, <fallback>)` written at the use site. There is
deliberately **no `:root` block in `tokens.css`**: a package-level `:root` is
unlayered and lands at the import site, so it would beat an app mapping written
inside `@layer base` or a later `@theme` — the app would set a token and
silently get the library's value.

The fallbacks are a neutral greyscale, never a brand. An unmapped app renders
**legibly rather than correctly**, which is the intended failure.

### `base:` belongs to a component, not to a caller

`@custom-variant base (:where(&))` gives a component zero-specificity defaults,
so a caller's plain utility beats them. A caller who writes `base:` too **ties**,
and a tie resolves by Tailwind's stylesheet order — not by class-attribute
order, and not by anything visible at the call site. See
[[component-library]] §Overriding a `Modal` default, which is
where that cost nine call sites.

### What `@source` names, and what it leaves out

`tokens.css` declares four paths — `../../ui/src`, `../../../osn/auth-ui/src`,
`../../toast/src`, `../../sortable/src` — so importing the contract is enough
to scan every shared package that renders inside an app. They resolve against
the file's own real path rather than through the `node_modules` symlink, which
is what lets one of them reach out of `shared/` into `osn/`. `@shared/toast`
and `@shared/sortable` spell no contract utility today; the entries cost a
directory walk and mean neither has to edit five apps' CSS the first time one
does.

`@cire/ui` is not among them. It is one product's house layer, and the four
cire apps each declare `@source "../../../ui/src"` for it in their own global
CSS. A path to it in the shared contract would instead make musubi and pulse
scan cire's components on every build.

`choice-edge` is the edge of a drawn choice at rest, unchosen: `@shared/ui`'s
radio circle, checkbox box, switch track and unticked native box. It owes
3:1, as `hairline-strong` does, and falls back to it, so an app that maps only
the boundary draws its choices as it draws its fields. Musubi and pulse map it
apart (each to its own `--subtle`), since their field edge is lighter than a
choice's may be: a field has a label above it and words inside it, while an
unchosen circle has only its edge (`musubi/social/DESIGN.md` §Choices,
`pulse/DESIGN.md` §Choice controls). Both apps waive `hairline-strong`, so
each contract test holds `choice-edge` at 3:1 on every ground in a case of its
own, with no waiver. Cire's apps map neither and need not: their
`hairline-strong` clears 3:1 unwaived, and the guest site's is walked to 3:1
on every surface of every palette (`@cire/theme`'s `derivePalette`).

`accent-mark` is the accent drawn as an edge or a glyph that says something by
itself: a chosen `choice`'s edge and ring in `@cire/ui`, a switch that is on, a
drawn radio's or checkbox's chosen edge, a focused field's border. It owes 3:1
and falls back to `accent`, so an app maps it only when its accent is a fill too
pale to be an edge. The cire portals do: their light gold is a champagne at
1.55:1 on the page (`cire/host/DESIGN.md` §2). Musubi, pulse, the guest site and
the marketing site map none, and each one's contract test holds its `accent` at
3:1 in this role.

## The conformance harness

`@shared/design-tokens` exports `contrastPairs()` and
`assertContractConformance()`. Every app calls it from its own suite: the
harness resolves the app's mapping and checks each foreground/background pair
against WCAG 2.2 — 4.5:1 for text (SC 1.4.3), 3:1 for non-text and focus
indicators (SC 1.4.11). A token an app need not map (`COLOR_FALLBACKS`:
`--ui-choice-edge`, `--ui-accent-mark`) is measured, unmapped, as the token it
falls back to, under that token's waiver.

The harness ([conformance.ts](../../shared/design-tokens/src/conformance.ts)) follows `var()` chains, with cycle detection, because a contract mapping is never a literal (`--ui-ink: var(--text)`). It composites a translucent ink over its ground in sRGB, as a browser does, before it takes the ratio. It reads CSS only, so it catches drift in the mapping; it does not check what a page renders.

This is not ceremony. Deriving the first four mappings surfaced **13 pre-existing
contrast defects**, including cire's primary button at 2.42:1 with a light label
and 1.80:1 on dark hover, and pulse's focus ring at 2.38:1 — a ring nobody can
see removes the feature outright for a keyboard user.

> [!warning]
> The harness checks the **tokens**. It cannot see a component that hard-codes a
> colour, an app utility used inside a library package, or a class Tailwind
> never compiled. Those need the browser tier
> ([[browser-tests]]), and in the case of raw palette colours,
> `@shadcn/lint`'s `no-raw-colors`.

The same pairs can be _looked at_: `design-system/contrast` in the lab lays them
out as a matrix and measures each ratio from the painted cell in whichever theme
is on, which is the reading the harness — working from the stylesheet — cannot
take. See [[component-lab]].

## Where the pieces live

| Package                 | What                                                                                                                                                                                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@shared/design-tokens` | `tokens.css` (the contract), the conformance harness, and `CONTRACT_SCALES` / `SCALE_MIGRATION` which the scale codemod reads                                                                                                                                         |
| `@shared/color`         | The OKLCH maths — parsing, conversion, contrast, `ensureContrast`. Lifted out of `@cire/theme` so no `@shared/*` package depends on a `@cire/*` one                                                                                                                   |
| `@shared/ui`            | The primitives — `Button`, `Card`, `Modal`, `Field`, the rest — painted entirely in `ui-*` utilities                                                                                                                                                                  |
| `@osn/auth-ui`          | The OSN auth views. Built out of `@shared/ui` primitives, and its own class attributes are `ui-*` utilities alone, so it renders in any app that maps the contract. `@musubi/social` is the one consumer today. Its rules: [`osn/auth-ui/DESIGN.md`](../../osn/auth-ui/DESIGN.md) |
| `@cire/ui`              | cire's house components — see [[component-library]] for why two layers rather than one                                                                                                                                                                                |
| `@shared/toast`         | Its own `--toast-*` properties in plain CSS, mapped once per app — the arrangement this contract generalises. See [[toast]]                                                                                                                                           |

`scripts/codemod-scale.ts` is the migration tool: it rewrites static arbitrary
values (`text-[13px]`) onto the nearest scale step and **skips computed ones**
(`var`, `calc`, `clamp`, `min`, `max`, gradients), printing every skip by name.
It ran once across all six apps, moving 1,021 values.

_Measured 2026-09-16 — `bun run scripts/codemod-scale.ts`, whose own report
prints the counts._
