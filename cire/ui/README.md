# @cire/ui

cire's own component layer: the chrome `@shared/ui` should not carry, because it is
this product's house style rather than anything a second product would want.

Twenty-seven components: `AvailabilityCalendar`, `AvailabilityMark`, `Button`, `Card`, `Combobox`, `Disclosure`, `EnquiryDetails`, `Eyebrow`, `FileInput`, `InstantBadge`, `LateIn`, `Loading`, `MessageThread`, `Note`, `PersonAvatar`, `PhotoBox`,
`ReorderControls`, `RequireAuth`, `SegmentedTabs`, `SessionOutage`, `SignInPanel`, `Skeleton`, `SkeletonOutline`, `Wordmark`, `DietaryPresets`, `DietaryPresetsPopover` and `Reveal`. Everything a cire surface needs that is not house style —
`Field`, `Notice`, `EmptyState`, `Chip`, `Stat`, `Meter`, `Table`, `Modal`,
`SafeProps` — is in `@shared/ui`, because none of it is cire-specific; it was
only cire-_located_.

It also holds content two cire sites publish word for word, which belongs to
neither app: the guest privacy notice (`src/guest-privacy-notice.astro`), which
the guest site renders as its `/privacy` page and cireweddings.com as
`/privacy/guests`, and the consent vendor registry the notice's cookie list is built
from (`src/consent-categories.ts`, `src/consent-vendors.ts`). The notice is one
of four Astro components here, with the portals' sign-in page (`src/sign-in-card.astro`,
which holds `SignInPanel` as an island), and the two guest-facing sites' footer
(`src/site-footer.astro`) and legal pages' document (`src/legal-layout.astro`);
each app's Astro build compiles them. The notice's and the sign-in page's tests read
their source (`tests/guest-privacy-notice.test.ts`, `tests/sign-in-card.test.ts`);
the footer's and the layout's render them with Astro's container API, in the
`astro` test project (`vitest.astro.config.ts`, `tests/*.astro.test.ts`). Any
change under `src/` redeploys all four cire frontends.

`src/plans.ts` holds each plan's name, guest limit and what it adds, for the marketing
site's price list and setup's plan cards in the host portal. It holds no price.

`src/lib/` holds the helpers both portals use and neither renders:
`createAutoSize` (a box animated between two content heights),
`createPreferences` and `themeBootScript` (the theme and haptics switch, and
the inline script that sets the theme before first paint, under each portal's
own storage keys), `createHaptics` (touch feedback by event name) and
`createDraftKey` (the key a message is sent under, kept while its words are).
`status-mark` holds the tick, the question mark and the thin edge that the host's
reply circles and `AvailabilityMark` share; the host's seating chairs take the
question mark. The guest and marketing sites import none of them. `setThemePreference(next,
{ fade: true })` cross-fades the page through a view transition, which each
portal's stylesheet times (`cire/host/DESIGN.md` §4); without `fade` the theme
changes at once.

`AvailabilityCalendar` is a vendor's month of days, marked or read, and
`AvailabilityMark` the disc and word for one of them. They are two files so a
page that draws a mark alone, such as the host's directory card, does not load
UI SDK's calendar: import the calendar only from a lazy chunk. The guest and
marketing sites draw neither, and leave both files and `lib/status-mark.ts` out
of their Tailwind scan.
`wiki/shared/component-library.md` §cire's `AvailabilityCalendar` has the
rules.

`Combobox` is one choice from a list that narrows as you type, on UI SDK. It is
large, so import it from a lazy chunk where the first load is watched.
`wiki/shared/component-library.md` §cire's `Combobox` has the rules.

`ReorderControls` is the start of a row that can be dragged into another order:
the grip, and the "move up" and "move down" buttons a screen reader and a
keyboard use, over `@shared/sortable`. `StillGrip` is the grip alone, for a row
a loading outline draws. `reorderRowClass` is the look of the whole row: at rest,
lifted while it is dragged, and gliding aside while another is. It sets the
corner, border and ground, never the room inside, and a class of the caller's
wins over it. Both portals draw these. The guest and marketing sites do not, and
leave the file out of their Tailwind scan.

`PhotoBox` is one of a vendor's photos in a 4:3 box that holds its room before
the photo is in, and stays plain, or draws its children, if it never is or there
is none (`src={null}`). The caller sets its width,
and may offer wider copies of the photo with `srcset` and `sizes`.
Where the photo has no description, its alt text is "Photo from" and the
business. `StillPhotoBox` is the box alone, for a loading outline. The guest and
marketing sites leave this file out of their scan too.

`InstantBadge` is "Applies immediately", beside a control whose change is saved
as it is made on a page whose other changes wait for a save. Both portals draw
it, and the guest and marketing sites leave its file out of their scan.

Three names here are also `@shared/ui` parts: `Button`, `Card` and `Skeleton`.
`Button` and `Card` are the house style above.

`Skeleton` differs in its look: cire's paints `--ui-surface`, at full strength
for a card or a row and at 60% for a field or a pill, with the corners of
cire's own stand-ins, and pulses on `PULSE`, which follows `--motion-scale`.
`@shared/ui`'s paints the sunk well, because an app such as Musubi maps
`--ui-surface` to its page colour, and pulses on Tailwind's `--animate-pulse`.
The two share the words `row` and `card` but not the default or the corner
of a row; `wiki/shared/component-library.md` §`Skeleton` sets them side by
side.

`LateIn` keeps a placeholder unseen for the first 300ms of a wait, its room
held, and `lib/one-wait` (`joinWait`) counts placeholders that follow each other
as one wait. Its `late-in` utility is the one class here that is not a `ui-*`
utility: it ships in `src/late-in.css`, and an app that draws `LateIn`, or
`MessageThread`, which draws it, imports `@cire/ui/late-in.css` in its
stylesheet. Without that import the placeholder shows at once. `joinWait` keeps its
clock in the module, so both belong in a `client:only` island, never in a server
render.

`src/brand/` holds the brand's two SVG drawings, the monogram and its lettering,
and its own README, with the steps for replacing them. `Wordmark` draws both in
the portals' top bars, cire/landing's nav draws them itself, and every Cire
favicon draws the monogram.

## It is written against the token contract

Every class here is a `ui-*` utility, `base:`-prefixed. **"House-specific"
describes which components live here, not a separate vocabulary** — a library
that wrote `bg-gold` would be a library that only renders in the two apps that
happen to declare `--gold`, which is exactly the bug this package exists to fix.
The same trap catches motion, so a duration here names its fallback:
`duration-(--dur-fast,100ms)` takes the app's own `--dur-*` step, which all four
cire apps declare and which follows their `--motion-scale` and pointer ladder,
and the fallback only where no app declares one, as in the component lab. A
bare `duration-(--dur-fast)` would sit untimed wherever the token is missing.
The loaders' pulse (`src/lib/pulse.ts`, shared by `Loading` and `Skeleton`,
and written out again on `SkeletonOutline`'s bars, blocks and glyphs) is
the same: 2s scaled by the app's `--motion-scale`, on its `--ease-in-out`,
never Tailwind's fixed `animate-pulse`. The curve is the app's own, which all
four cire apps declare: Tailwind's theme supplies an `--ease-in-out` of its
own (a different curve) wherever an app declares none, so the contract's
`--ui-ease-in-out` written behind it is never reached in a Tailwind app.
The reduced-motion kill switch is a global rule in each app's `global.css`. It
selects `*`, which reaches no pseudo-element, so a part that animates one —
`Disclosure`'s opening on `::details-content` — carries its own `motion-safe:`
gate.

## Adding an app

An app needs three things, two of which it almost certainly already has:

```css
@import "tailwindcss";
@import "@shared/design-tokens/tokens.css"; /* ships the `base:` variant */
@import "@cire/ui/late-in.css"; /* only where it draws `LateIn` or `MessageThread` */
@source "../../../ui/src"; /* relative to the app's global.css */
```

and the `--ui-*` mapping block. The `@source` line goes in the **app's own**
stylesheet, never in `@shared/design-tokens`: a shared file pointing at a
product package inverts the layering and would scan cire's classes into every
musubi, pulse, lab and metrics build.

## Version field

Every workspace package carries a `version`, this one included, so
`changeset version` writes its `CHANGELOG.md` and deletes the changesets that
name it. A new package starts at `0.0.0`.
