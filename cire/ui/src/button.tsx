import type { SafeProps } from "@shared/ui/ui/props";
import type { JSX } from "@solidjs/web";
import { children, createSignal, onCleanup, omit } from "solid-js";

import { GLASS_CHOICE, GLASS_WORD } from "./lib/glass";

/**
 * cire's button.
 *
 * Nineteen variants, each named for the job a control does, so a call site
 * names the job rather than writing out its classes. Fourteen draw a box:
 * `primary`, `cta`, `outline`, `quiet`, `bar`, `quietDanger`, `choice`,
 * `glass`, `tile`, `dashed`, `field`, `danger`, `chip` and `round`. Five draw
 * none: `link`, `subtle`, `touchLink`, `bare` and `bareDanger` (see
 * {@link BORDERLESS}).
 *
 * ## Why this is not `@shared/ui`'s Button
 *
 * The vocabulary is the house's, not a general one: nineteen variants named for
 * the jobs cire's screens do — a guest site's outlined call to action, a tile,
 * a field-shaped trigger, a sheet's chrome — and a *gold* primary rather than a
 * neutral one. `@shared/ui`'s Button is the shadcn set, six variants, and an
 * app that wanted cire's would be overriding almost every class. Two
 * components is the honest answer; one component carrying both vocabularies
 * is not.
 *
 * ## Shape and case
 *
 * Actions take the `control` corner role, which cire's design draws as a pill
 * once an app maps it so. Labels show as written, at normal tracking, with a
 * medium weight on a boxed label so it stands apart from the text around it.
 * Nothing here transforms the label. The corner comes from a contract role
 * rather than a size step, so each app sets how round its buttons are once, in
 * its stylesheet: see {@link cornerFor}.
 *
 * ## The portals' two tokens
 *
 * Two app tokens the host and vendor portals set and the guest site and the
 * marketing site leave unset, so one `Button` draws both products:
 *
 * - `--pill-ground`, the ground a non-primary pill sits on: in the portals the
 *   surface at 30%, the glass track's own, so a pill beside a strip sits on
 *   the same ground; unset, transparent, as an invite's outlined pills are.
 * - `--pill-sm-height`, the `sm` pill's height: 28px in the portals, the
 *   height of the tracks and filters beside it; unset, the padding's own
 *   height (31px), which the guest site's small buttons keep.
 *
 * ## No haptic here
 *
 * Tempting, and wrong. The vocabulary in `lib/haptics.ts` is deliberately five
 * names, fired at the moment a change *takes* — not at the moment a button is
 * pressed. A press that opens a dialog, switches a tab or starts a request that
 * then fails has nothing to confirm yet. Buzzing on every press is exactly the
 * "phone in a pocket buzzing through a seating chart" that module warns about.
 *
 * ## About `class`
 *
 * Appended, and there is no `tailwind-merge` here, so it is for what the
 * variant does not decide — `self-start`, `w-full`, a grid placement. The
 * defaults are all `base:`-prefixed and therefore zero-specificity, so a
 * caller's plain utility does win; what it cannot do is beat another `base:`
 * utility on the same property, since those resolve by stylesheet order.
 * Anything that needs a different colour or padding wants a new variant.
 */

export type ButtonVariant =
  | "primary"
  | "cta"
  | "outline"
  | "quiet"
  | "bar"
  | "quietDanger"
  | "choice"
  | "glass"
  | "tile"
  | "dashed"
  | "field"
  | "danger"
  | "chip"
  | "round"
  | "link"
  | "subtle"
  | "touchLink"
  | "bare"
  | "bareDanger";
export type ButtonSize = "sm" | "md" | "lg" | "form" | "swatch" | "icon";

/**
 * The press: while a pointer or a held Space presses the button (`:active`),
 * or a held Enter does (`data-enter-press`, which {@link Button} sets, since
 * Chromium gives Enter no `:active`), it scales to 0.97, and eases back
 * when let go, both on `--dur-fast` and `--ease-out` ({@link MOTION},
 * {@link CHOICE_MOTION}). Every variant presses.
 *
 * Not while it is `disabled`, nor while it says it is unavailable
 * (`aria-disabled`) or busy (`aria-busy`): both keep keyboard focus, so Space
 * still reaches `:active` on them. And not at all under
 * `prefers-reduced-motion: reduce`: the apps' reduced-motion switch zeroes
 * durations only, which would still let the scale land at once, so the rule
 * sits behind `motion-safe:`.
 *
 * It sets `scale`, not `transform`, so a transform a call site sets is never
 * overwritten: the two compose. The guards sit inside `base:`, so the whole
 * selector has zero specificity and a caller's plain class still wins, as with
 * every other default here. Not `data-pressed`: Kobalte's toggle button sets
 * that while it is on, and a trigger dressed with {@link buttonClass} would
 * stay pressed.
 */
const PRESS =
  "motion-safe:active:not-disabled:not-aria-disabled:not-aria-busy:base:scale-97 " +
  "motion-safe:data-enter-press:not-disabled:not-aria-disabled:not-aria-busy:base:scale-97";

const BASE =
  "base:font-ui-body base:inline-flex base:items-center base:justify-center base:gap-2 " +
  "base:border base:whitespace-nowrap " +
  // Its own focus ring, from the contract's own token. A library component
  // cannot assume its host declares a blanket `:focus-visible` rule: the two
  // portals and `@cire/invites` do, `@cire/landing` does not, and the nine
  // guest-site call sites this replaces each wrote one out by hand. The values
  // match what the portals' global rule already draws, so nothing moves there.
  "base:focus-visible:outline-2 base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus " +
  "base:disabled:pointer-events-none base:disabled:opacity-40 " +
  // `aria-disabled` is the other way to say it: the control stays in the tab
  // order and keeps its description reachable, and the click is swallowed below
  // rather than left to each caller. Used where the point is that someone READS
  // why they cannot press it — a `disabled` button is skipped by the keyboard
  // and by a screen reader in forms mode, which hides the explanation from
  // exactly the person asking. How it looks while unavailable is the
  // variant's: see {@link LOCKED}.
  "base:aria-disabled:cursor-not-allowed " +
  PRESS;

/**
 * Only what a hover or a press changes. Tailwind's `transition-colors` also
 * fades `outline-color`, which would bring the focus ring in over the hover's
 * duration rather than the moment focus lands. The duration is the app's
 * `--dur-fast`, so it follows the app's motion ladder; the fallback is for an
 * app that declares no ladder. `scale` is {@link PRESS}'s, on the same clock.
 *
 * `choice` and `glass` run on two clocks instead ({@link CHOICE_MOTION}).
 */
const MOTION =
  "base:transition-[color,background-color,border-color,text-decoration-color,scale] " +
  "base:duration-(--dur-fast,100ms) base:ease-out";

/**
 * `choice`'s and `glass`'s two clocks, the house's one motion rule: a hover
 * comes and goes on `--dur-fast` with the arriving curve, and a choice being
 * made — the state `aria-pressed` or `aria-checked` marks — arrives on
 * `--dur-base` with `ease-in-out`, the glass's step, so the gold can be seen
 * coming up. A browser takes a transition from the state it moves to, so the
 * answer giving the mark up runs on the rest clock. `box-shadow` is listed
 * because the ring and the glass's edges are shadows; the outline still is
 * not, so the focus ring lands at once.
 *
 * The press ({@link PRESS}) stays on the fast clock and the arriving curve
 * whether or not the option is chosen. A transition takes one list per
 * longhand, matched by position, so the chosen states spell their durations
 * and curves out, one per property, with `scale`'s last.
 */
const CHOICE_MOTION =
  "base:transition-[color,background-color,border-color,box-shadow,scale] " +
  "base:duration-(--dur-fast,100ms) base:ease-out " +
  "base:aria-pressed:[transition-duration:var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-fast,100ms)] " +
  "base:aria-pressed:[transition-timing-function:var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-out)] " +
  "base:aria-checked:[transition-duration:var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-fast,100ms)] " +
  "base:aria-checked:[transition-timing-function:var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-out)]";

/**
 * How an `aria-disabled` control looks: faded to 40%, for every variant but
 * `choice`.
 *
 * A `choice` is locked with `aria-disabled` while the answer it carries is
 * being saved — the guest sheet's Attending and Not attending through the save
 * and the "Saved" pause — and faded, the answer just given would be the
 * hardest thing on the sheet to read. So a locked choice keeps its look and
 * only stops answering the pointer (its hover is gated on `not-aria-disabled`).
 * A `disabled` choice still fades through {@link BASE}, which is what the
 * host's busy crop presets and registry pictures rely on.
 */
const LOCKED = "base:aria-disabled:opacity-40";

const VARIANT = {
  primary:
    "base:border-ui-accent base:bg-ui-accent base:text-ui-on-accent base:hover:bg-ui-accent-strong",
  /**
   * Outline at rest, primary on hover — the guest site's call to action, at
   * nine call sites across `@cire/invites` and `@cire/landing`: the claim-code
   * submit, the RSVP commit, both gift-registry actions, the consent prompt's
   * "Accept necessary".
   *
   * Not a second `outline`. An invite is restrained enough that a solid gold
   * fill at rest would be the loudest thing on a page whose job is a
   * photograph and a date, so the *primary* action is drawn as an outline and
   * promotes on hover. The portals have the opposite problem — a dashboard
   * needs its commit to be findable — so there `primary` is filled from the
   * start and `outline` never fills. Both products need both.
   */
  cta: "base:border-ui-accent base:text-ui-accent-ink base:bg-[color:var(--pill-ground,transparent)] base:hover:bg-ui-accent base:hover:text-ui-on-accent",
  /**
   * The portals' secondary action, and a link that stands alone drawn as a
   * pill: a gold word inside a 40% gold edge.
   *
   * Under the pointer the edge turns full gold and nothing else moves — no
   * wash. A gold wash behind the gold word would draw the two together: on
   * the light ramp it takes the word to 3.90:1 on the page. With the ground left alone the word
   * keeps its rest contrast wherever the button sits, and the edge is the
   * hover's one sign.
   */
  outline:
    "base:border-ui-accent/40 base:bg-[color:var(--pill-ground,transparent)] base:text-ui-accent-ink base:hover:border-ui-accent",
  /**
   * The quiet action, and in the portals a row's icon action — a household's
   * Copy message or its "⋯" — a glyph in a 28px circle on the track's ground
   * and hairline (`size="icon"`). A bar's icon button is `bar`.
   *
   * While what it opens is open — a popover, a menu — it holds its hover look
   * (Kobalte and the call sites set `aria-expanded`), so the button reads as
   * the thing that is open.
   */
  quiet:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary base:hover:border-ui-accent base:hover:text-ui-accent-ink " +
    "base:aria-expanded:border-ui-accent base:aria-expanded:text-ui-accent-ink",
  /**
   * The portals' icon button that stands alone in a page's chrome — the RSVP
   * page's reply key and, on a phone, its download, Add household on a narrow
   * panel, the getting-started guide's Dismiss — and the top bar's ⌘K pill.
   *
   * At rest `quiet`'s look: a hairline on the portals' ground, the secondary
   * ink. Under the pointer the ground lifts to the surface at 60%, as a
   * tile's does, the ink turns the body ink and the edge gold. While what it
   * opens is open (`aria-expanded`, which Kobalte and the call sites set) it
   * stands on the raised surface, the floating panel's own, in the body ink
   * and its hairline. The hover is gated on the button not being open, so the
   * pointer never moves an open one and open is one look; the gate sits inside
   * `base:` (`…:hover:base:…`), so the hover keeps zero specificity.
   */
  bar:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary " +
    "not-aria-expanded:hover:base:border-ui-accent not-aria-expanded:hover:base:bg-ui-surface/60 " +
    "not-aria-expanded:hover:base:text-ui-ink " +
    "base:aria-expanded:bg-ui-surface-raised base:aria-expanded:text-ui-ink",
  /**
   * Destroys something, and says so only when you reach for it — the
   * "Deactivate" beside a household in the guest table, where the rows above
   * and below carry the same control.
   *
   * `bareDanger`'s reasoning for an action that needs a box: a column of
   * red-outlined buttons down a table reads as an error state rather than as a
   * column of controls, so the warning waits for the pointer. Distinct from
   * `danger`, which is red at rest and belongs on the button that finally
   * commits the destruction — the confirm, not the control that offers it.
   */
  quietDanger:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary base:hover:border-ui-danger base:hover:text-ui-danger",
  /**
   * One option among several, with the chosen one marked — the guest sheet's
   * Attending and Not attending, the desktop/phone preview toggle, the palette
   * presets, the section-background picker, the registry's candidate pictures.
   *
   * `quiet`'s body plus the thing they all need and no two would spell the
   * same way: an accent border, and a 2px ring outside it so the mark survives
   * on a swatch whose own colour is already sitting against that border. The
   * ring makes the chosen answer differ from the rest by more than colour, and
   * its width keeps it apart from an unchosen option under the pointer, which
   * wears a fainter 1px ring of its own (below), so the two differ by shape and
   * not by gold strength alone. It reads
   * `aria-pressed` and `aria-checked` together because some are toggle groups
   * and some radio groups — which ARIA property carries the state is a
   * question about the group's semantics, not about how the chosen member
   * should look.
   *
   * Under the pointer an unchosen option goes halfway to chosen: its edge and
   * ink a mix of rest and chosen, and a 1px ring at half the chosen ring's
   * strength, so a hover never looks like a choice already made. The hover is gated on the
   * option being neither chosen nor locked, and the gate sits inside `base:`
   * (`…:hover:base:…`), so the rule keeps zero specificity and a caller's
   * plain class still wins. A locked choice (`aria-disabled`) keeps its look:
   * see {@link LOCKED}.
   *
   * No focus treatment of its own. {@link BASE} already draws one from
   * `--ui-focus`, the app's contrast-checked focus token, which is what the
   * hand-rolled gold rings at these call sites were approximating.
   */
  choice:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:border-[color:color-mix(in_oklab,var(--ui-hairline),var(--ui-accent))] " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:text-[color:color-mix(in_oklab,var(--ui-ink-secondary),var(--ui-accent-ink))] " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:ring-1 " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:ring-ui-accent/30 " +
    "base:aria-pressed:border-ui-accent base:aria-pressed:text-ui-accent-ink " +
    "base:aria-pressed:ring-2 base:aria-pressed:ring-ui-accent/60 " +
    "base:aria-checked:border-ui-accent base:aria-checked:text-ui-accent-ink " +
    "base:aria-checked:ring-2 base:aria-checked:ring-ui-accent/60",
  /**
   * One of several in the portals: the scheme presets, the preview's Desktop
   * and Phone, a crop's shape. At rest the glass track's look — a hairline on
   * the portals' ground, the secondary ink; under the pointer an unchosen one
   * goes halfway as a strip's choice does; chosen (`aria-pressed` or
   * `aria-checked`) it wears the strip's glass in readable gold, so a pill that
   * picks one of several reads as a choice in a strip does. A contrast theme
   * drops the glass, and the chosen pill keeps a 1px outline.
   *
   * The guest site keeps `choice`: an invite draws no glass. A swatch whose
   * own fill is what is chosen (a section's tone, a registry picture) keeps
   * `choice` too, since the glass would hide it. Its classes live in
   * `lib/glass.ts`, which the guest site and the marketing site leave out of
   * their CSS.
   */
  glass: GLASS_CHOICE,
  /**
   * The whole block is the control — a wedding in the portal's list, a step in
   * the getting-started guide, the collapsed section menu in the invite
   * builder, the command-palette chip in the top bar.
   *
   * Filled rather than outlined, and that is the distinction rather than a
   * preference: past a certain size a hairline stops describing the control,
   * because the eye reads the empty middle rather than the edge. Lifting the
   * surface off the page is what makes a card-sized target read as pressable.
   *
   * It carries `ink` rather than `ink-secondary` because a tile's interior is
   * composed content — a name, a description, a marker — and muting all of it
   * is not the same thing as muting a label.
   *
   * One wash and one hover for all four, rather than a value per call site:
   * left to themselves they reach for `surface/30`, `surface/40` and `bg/30`,
   * which is three answers to a question with one.
   */
  tile: "base:border-ui-hairline base:bg-ui-surface/30 base:text-ui-ink base:hover:border-ui-accent base:hover:bg-ui-surface/60",
  /**
   * The empty slot — "+ Create a wedding", standing where a wedding would be.
   *
   * A dashed outline is this house's mark for a box with nothing in it yet: the
   * empty enquiries pane and the events table's pending row both draw one. It
   * is not `quiet` with a different border, because the two promise different
   * things — a solid box promises that something happens, a dashed one promises
   * that something appears.
   */
  dashed:
    "base:border-ui-hairline base:border-dashed base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary " +
    "base:hover:border-ui-accent base:hover:text-ui-accent-ink",
  /**
   * A control shaped like the field it stands in for — the dietary picker's
   * collapsed trigger, which sits in a column of text inputs and says what is
   * currently selected.
   *
   * Not `quiet` with different padding. The other variants are all *actions*
   * and read as actions: a pill, a medium-weight label, centred. This one holds
   * a value a guest typed the meaning of — "Vegetarian, no nuts" — and drawing
   * it as a pill with a weighted label beside the text box below makes the pair
   * look like two different kinds of thing when they are one. So it takes
   * {@link FIELD_SIZE}, an input's padding and weight rather than a button's,
   * and the text field's corner rather than the action's.
   *
   * Transparent rather than washed, for the same reason — it has to sit level
   * with the inputs around it, which are transparent over the form's own
   * surface.
   */
  field:
    "base:border-ui-hairline base:bg-transparent base:text-ui-ink " +
    "base:hover:border-ui-accent-soft",
  danger:
    "base:border-ui-danger/40 base:bg-[color:var(--pill-ground,transparent)] base:text-ui-danger base:hover:border-ui-danger base:hover:bg-ui-danger/10",
  /**
   * A control in a sheet's own chrome rather than in its content — the guest
   * site's "Give RSVP →" and "← See details" beside the event sheet's close
   * cross, which move between the sheet's two panels.
   *
   * A pill on the surface fill, because it is drawn as a sibling of that round
   * close button and has to read as one row with it; and filled rather than
   * transparent, because the sheet's content scrolls underneath it. Accent ink
   * and an accent hairline, because it leads somewhere — `quiet`'s neutral ink
   * would make the way to the RSVP form the dimmest thing on the details.
   *
   * Its pill is the `pill` step rather than the `control` role, which
   * {@link cornerFor} picks for it: it must match the round close button
   * beside it whatever an app decides its buttons look like.
   */
  chip:
    "base:border-ui-accent/40 base:bg-ui-surface base:text-ui-accent-ink " +
    "base:hover:border-ui-accent",
  /**
   * A glyph on an opaque disc — the guest event sheet's close × beside `chip`.
   *
   * Filled rather than transparent, because the close × sits over a sheet
   * whose content scrolls underneath it and must hide it, and no edge, because
   * the disc is the shape. Muted ink, brightening to the body ink under the
   * pointer; the fill does not move.
   *
   * Its own sizes ({@link ROUND_SIZE}), and the `pill` step at every one of
   * them, which {@link cornerFor} picks for it: a round button stays a circle
   * whatever an app maps `control` to.
   */
  round:
    "base:border-transparent base:bg-ui-surface base:text-ui-ink-secondary base:hover:text-ui-ink",

  /*
   * The borderless ones: these four, and `bareDanger` after them.
   *
   * Counted across `cire/host`: 9 accent text links, 17 muted ones and 25 glyph
   * buttons — 51 of that app's 98 raw `<button>` elements, each written out by
   * hand, plus 5 more on the guest site. Four variants rather than one, because
   * the differences are not decoration:
   *
   * `link` is the affirmative text action — "View listing", "Today", "Back".
   * Accent ink, so it reads as the thing to do.
   *
   * `subtle` is its opposite number — "Cancel", "Clear", "Dismiss". Muted ink
   * that brightens on hover, and it keeps the underline: it is still a link,
   * and dropping the underline on 17 cancel actions is a redesign, not a
   * refactor.
   *
   * `touchLink` is `subtle` with its underline at rest rather than on hover,
   * and the difference is the surface rather than the taste: `@cire/invites` is
   * opened on a phone, where there is no hover at all, so a hover-revealed
   * underline is one that never appears. Five of the guest site's secondary
   * actions take it — the two sign-outs, the consent gate's "Privacy choices",
   * and a gift's "Release" and "Cancel".
   *
   * `bare` is a glyph — a move-up arrow, a close cross, a disclosure caret. No
   * underline, because there is no word to underline.
   */
  link: "base:border-transparent base:bg-transparent base:text-ui-accent-ink base:underline-offset-4 base:hover:underline",
  subtle:
    "base:border-transparent base:bg-transparent base:text-ui-ink-secondary base:underline-offset-4 base:hover:text-ui-ink base:hover:underline",
  touchLink:
    "base:border-transparent base:bg-transparent base:text-ui-ink-secondary " +
    "base:underline base:underline-offset-4 base:hover:text-ui-ink",
  bare: "base:border-transparent base:bg-transparent base:text-ui-ink-secondary base:hover:text-ui-ink",
  /**
   * A glyph that destroys something — the bin beside a budget line, a
   * checklist task, a colour swatch. Muted at rest like `bare`, because a row
   * of red crosses down a table reads as an error state rather than as a
   * column of controls, and danger only on hover, where it is a warning
   * arriving exactly when it is useful.
   *
   * It exists because dropping it was a real regression: five of these were
   * `text-text-muted hover:text-error`, and folding them into `bare` left a
   * delete action that no longer signals anything.
   */
  bareDanger:
    "base:border-transparent base:bg-transparent base:text-ui-ink-secondary base:hover:text-ui-danger",
} satisfies Readonly<Record<ButtonVariant, string>>;

/**
 * The variants that draw no box.
 *
 * They take the type size from {@link SIZE}'s twin below and none of its
 * padding: a bordered control needs `px-5 py-2` to BE a control, and a text
 * link with the same padding is a word floating in a gap. Nor the medium
 * weight — a link reads as part of the sentence around it, and weighting it
 * makes it a button wearing a link's clothes.
 */
const BORDERLESS = new Set<ButtonVariant>(["link", "subtle", "touchLink", "bare", "bareDanger"]);

// A pill's round ends eat into the room beside its label, so each step's side
// padding is a step wider than a rectangle of the same height would need.
//
// The tracking is set rather than left to inherit: letter-spacing passes down
// to a button where a text transform does not, so a button set inside a
// tracked eyebrow would otherwise spread its sentence-case label to match.
const SIZE = {
  // The portals' pill height where they set one, so a small action stands
  // level with the 28px tracks and filters beside it; the padding's own
  // height (31px) where nobody does.
  sm: "base:h-[var(--pill-sm-height,auto)] base:px-4 base:py-1.5 base:text-ui-xs base:font-medium base:tracking-ui-normal",
  md: "base:px-5 base:py-2 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  // For a control that is the only thing to do on the screen it is on — a
  // claim-code submit, an RSVP commit. Also the minimum comfortable touch
  // target on a phone, which is where most invites are opened.
  lg: "base:px-7 base:py-3.5 base:text-ui-base base:font-medium base:tracking-ui-normal",
  // Beside a form field: the portals' 34px field height (`@shared/ui`'s
  // `CONTROL_HEIGHT.form`), so a row of fields and its button line up, with
  // md's sides and type.
  form: "base:h-8.5 base:px-5 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  // The control's content is the thing itself — a colour swatch, a product
  // thumbnail, a design preview. One hairline of padding, so the border reads
  // as a frame around the picture rather than a box around a label, and the
  // picture's own dimensions are what size the control. No type treatment,
  // because there is no type.
  swatch: "base:p-1",
  // Square, for a single glyph, so the pill corner makes it a circle: 28px,
  // the bar's height. No weight or tracking: a glyph is not a label.
  icon: "base:h-7 base:w-7 base:shrink-0 base:p-0 base:text-ui-base",
} satisfies Readonly<Record<ButtonSize, string>>;

/** {@link SIZE} for the borderless variants: type only, plus what a glyph needs to stay hittable. */
const BORDERLESS_SIZE = {
  sm: "base:text-ui-xs",
  md: "base:text-ui-sm",
  lg: "base:text-ui-base",
  form: "base:text-ui-sm",
  // Nothing at all: an unframed picture is flush with its own hit area.
  swatch: "base:p-0",
  // `min-h-6 min-w-6` is the WCAG 2.2 SC 2.5.8 floor (24 CSS px), and it is
  // load-bearing rather than decoration: without it the box is whatever the
  // glyph's line box gives, which `leading-none` makes as tight as possible —
  // measured at 22.3 x 18.8 px, under the minimum in both axes. A floor rather
  // than a fixed `size-6`, because a call site that wants a larger target
  // (`h-7 w-7`, `h-11 w-11`) must still win, and a `min-*` yields to it while a
  // fixed height would have to be overridden.
  icon: "base:min-h-6 base:min-w-6 base:shrink-0 base:px-1 base:text-ui-md base:leading-none",
} satisfies Readonly<Record<ButtonSize, string>>;

/**
 * {@link SIZE} for `tile`.
 *
 * Square padding and a wider gap, because a tile's interior is a small layout —
 * a numbered marker beside two lines of text, a label opposite a counter —
 * rather than a word. `px-4 py-2` around that reads as a paragraph that has
 * been squeezed into a button.
 *
 * The type steps and weight are {@link SIZE}'s own, so a tile and an ordinary
 * button in the same row are the same size of thing; only the room inside
 * differs.
 */
const TILE_SIZE = {
  sm: "base:gap-3 base:p-3 base:text-ui-xs base:font-medium base:tracking-ui-normal",
  md: "base:gap-3 base:p-4 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  lg: "base:gap-3 base:p-6 base:text-ui-base base:font-medium base:tracking-ui-normal",
  form: "base:h-8.5 base:gap-3 base:px-4 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  swatch: "base:p-1",
  icon: "base:h-7 base:w-7 base:shrink-0 base:p-0 base:text-ui-base",
} satisfies Readonly<Record<ButtonSize, string>>;

/**
 * {@link SIZE} for `field`.
 *
 * An input's padding and an input's weight — the two things that make a
 * control read as a form field rather than as a button. The type steps are
 * {@link SIZE}'s own, so a field and the text box under it are the same size of
 * thing.
 */
const FIELD_SIZE = {
  sm: "base:px-3 base:py-2 base:text-ui-sm",
  md: "base:px-3 base:py-2.5 base:text-ui-base",
  lg: "base:px-4 base:py-3 base:text-ui-md",
  // md's sides and type at the 34px field height: the dietary picker's
  // trigger in a column of form fields.
  form: "base:h-8.5 base:px-3 base:text-ui-base",
  swatch: "base:p-1",
  icon: "base:h-7 base:w-7 base:shrink-0 base:p-0 base:text-ui-base",
} satisfies Readonly<Record<ButtonSize, string>>;

/**
 * {@link SIZE} for `round`: a square box the pill corner makes a circle.
 *
 * Its own steps: 28px (`sm`), 32px (`md`, and `icon` and `swatch`, which have
 * nothing else to mean here) and 44px (`lg`) for the guest event sheet's
 * close ×, the guest site's touch floor, and `form` at the 34px field height.
 * The portals' icon buttons are `bar` and `quiet` at `icon`, not this. The glyph sits on
 * the base step, and the close × on the large one, so it reads at the size of
 * the sheet's heading rather than a label's.
 */
const ROUND_SIZE = {
  sm: "base:size-7 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  // `h-8 w-8` rather than `size-8`: the `icon` size already emits those two.
  md: "base:h-8 base:w-8 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  lg: "base:size-11 base:shrink-0 base:p-0 base:text-ui-lg base:leading-none",
  form: "base:size-8.5 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  swatch: "base:h-8 base:w-8 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  icon: "base:h-8 base:w-8 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
} satisfies Readonly<Record<ButtonSize, string>>;

/** Which of the five tables a variant sizes from. */
function sizingFor(variant: ButtonVariant, size: ButtonSize): string {
  if (variant === "round") return ROUND_SIZE[size];
  if (variant === "tile") return TILE_SIZE[size];
  if (variant === "field") return FIELD_SIZE[size];
  return BORDERLESS.has(variant) ? BORDERLESS_SIZE[size] : SIZE[size];
}

/**
 * The one corner a variant and size take, always `base:`-prefixed.
 *
 * Actions take the `control` role, which decides how round an app's buttons
 * are. A `tile`, a `field` and anything at the `swatch` size take the `field`
 * role instead — the text field's corner: a tile is a block, a field holds a
 * value, and a swatch frames a picture, so a pill would read as a lozenge
 * around each. `chip` takes the `pill` step, since it is drawn as a sibling of a
 * round close button and stays round whatever `control` is, and so does
 * `round`, at every size, `swatch` included. The borderless variants take
 * `control` too; with no border and no fill, only their focus ring shows it.
 *
 * Exactly one corner class, and never a plain one, so a caller's plain
 * `rounded-*` in `class` outranks it rather than tying with it.
 */
function cornerFor(variant: ButtonVariant, size: ButtonSize): string {
  if (variant === "round") return "base:rounded-ui-pill";
  if (size === "swatch" || variant === "tile" || variant === "field") {
    return "base:rounded-ui-field";
  }
  if (variant === "chip") return "base:rounded-ui-pill";
  return "base:rounded-ui-control";
}

/** A variant's own classes and a size's own, from {@link buttonLook}. */
export interface ButtonLook {
  readonly variant: string;
  readonly size: string;
}

/**
 * A variant's own classes and a size's own, without the base every `Button`
 * shares — for a part that draws a button's look on something that is not a
 * button, such as a file input's button: `file-input.tsx`'s `FILE_BUTTON` is
 * held to `quiet` at `form` through this.
 */
export function buttonLook(options: { variant: ButtonVariant; size: ButtonSize }): ButtonLook {
  return { variant: VARIANT[options.variant], size: SIZE[options.size] };
}

/**
 * The classes on their own, for a call site that needs a different element — an
 * `<a>` that looks like a button, a Kobalte trigger rendered `as`. Reaching for
 * this instead of `<button role="link">` is the right trade every time.
 */
export function buttonClass(options: { variant?: ButtonVariant; size?: ButtonSize } = {}): string {
  const variant = options.variant ?? "quiet";
  const size = options.size ?? "md";
  const motion =
    variant === "choice"
      ? CHOICE_MOTION
      : variant === "glass"
        ? `${CHOICE_MOTION} ${LOCKED}`
        : `${MOTION} ${LOCKED}`;
  return `${BASE} ${motion} ${cornerFor(variant, size)} ${VARIANT[variant]} ${sizingFor(variant, size)}`;
}

export type ProseLinkTone = "accent" | "muted" | "danger";

/**
 * A link's ink, by tone. `accent` is readable gold, for a link the sentence is
 * about. `muted` is the secondary ink, for a way round to somewhere else, and
 * brightens to the body ink under the pointer as `touchLink` does. `danger` is
 * the error ink, for the one action a line of error words ends with ("Fix 2
 * errors before saving."), so it reads as part of them. An accent link changes
 * nothing on hover: its underline already says what it is.
 *
 * Three tones and none that inherits: a link inside a tinted notice keeps
 * the readable gold rather than taking the notice's own ink.
 */
const PROSE_LINK_TONE = {
  accent: "base:text-ui-accent-ink",
  muted: "base:text-ui-ink-secondary base:hover:text-ui-ink",
  danger: "base:text-ui-danger",
} satisfies Readonly<Record<ProseLinkTone, string>>;

/**
 * The classes for a link set inside a sentence — "See our privacy notice",
 * "or edit Bloom & Co's listing".
 *
 * Not a `buttonClass` variant, because every `buttonClass` output starts
 * `inline-flex … whitespace-nowrap`, which holds a long link to one line where
 * a link in running text has to break with the words around it. So: inline,
 * no type size and no weight, both of which it takes from its sentence, and
 * underlined at rest at a 2px offset, because inside a sentence the underline
 * is what marks the words as a link without colour (WCAG 1.4.1), and a phone
 * has no hover to reveal one.
 *
 * For an `<a href>` that goes somewhere. A `<button>` lays out as an inline
 * block even at `display: inline`, so its words never wrap with the sentence.
 * A way to another screen written into a sentence is still a link with a real
 * address, whose click handler may take over the plain click to do the
 * navigating (leaving a modifier or middle click to the browser). An action
 * that goes nowhere is not a link: it stays a `<button>`, outside the
 * sentence. The one `<button>` this dresses is the `danger` tone's: a short
 * action ending a line of error words, which never needs to wrap.
 *
 * Its own focus ring, with `Button`'s values, since `@cire/landing` declares
 * no blanket `:focus-visible` rule. The corner is the `control` role, as on the
 * borderless buttons, and only the ring shows it. The transition names the
 * colours alone, so the ring lands the moment focus does.
 *
 * A link that stands alone rather than inside a sentence is not this: it is a
 * pill, `buttonClass({ variant: "outline" })`.
 */
export function proseLinkClass(options: { tone?: ProseLinkTone } = {}): string {
  const tone = options.tone ?? "accent";
  return (
    "base:underline base:underline-offset-2 base:rounded-ui-control " +
    "base:transition-[color,text-decoration-color] base:duration-(--dur-fast,100ms) base:ease-out " +
    "base:focus-visible:outline-2 base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus " +
    PROSE_LINK_TONE[tone]
  );
}

/** A name for a control whose content is hidden from assistive tech. */
type Named = { "aria-label": string } | { "aria-labelledby": string };

/**
 * A `round` button, and any button at the `icon` size, is a glyph and nothing
 * else, and the glyph is hidden from assistive tech, so it must be named:
 * written `variant="round"` or `size="icon"`, the type refuses one with neither
 * `aria-label` nor `aria-labelledby`. A variant or size held in a variable of
 * the whole union is not narrowed, so the lab's specimen grid still
 * type-checks; it names every specimen anyway.
 */
export type ButtonProps<
  V extends ButtonVariant = ButtonVariant,
  S extends ButtonSize = ButtonSize,
> = SafeProps<"button"> & {
  variant?: V;
  size?: S;
} & (V extends "round" ? Named : S extends "icon" ? Named : unknown);

export default function Button<
  V extends ButtonVariant = ButtonVariant,
  S extends ButtonSize = ButtonSize,
>(props: ButtonProps<V, S>) {
  const rest = omit(props, "variant", "size", "class", "onClick", "onKeyDown", "children");
  // Solid builds JSX children afresh on every read of the prop, so they are
  // resolved once and read from here: the name below and the content both.
  const content = children(() => props.children);

  /**
   * Enter's half of the press ({@link PRESS}). A held Space is `:active`, but
   * Enter activates the button on the way down and Chromium sets no `:active`
   * for it, so the button marks itself `data-enter-press` while Enter is held;
   * an engine that did set one would land the same scale from both rules.
   * Only when the key's default runs: a handler that takes Enter over, as a
   * menu trigger does to open its menu, stops this press as it stops Space's.
   *
   * Never left pressed. Enter's activation can move focus, disable the button
   * or remove it, so its keyup can land anywhere: it is heard on the whole
   * document, and the button losing focus, the window losing it (the keyup
   * then goes to another window) and the button leaving the page each let go
   * as well.
   */
  // Its own state, which the button's cleanup also lets go of.
  const [enterHeld, setEnterHeld] = createSignal(false, { ownedWrite: true });
  let letGo: (() => void) | undefined;
  onCleanup(() => letGo?.());

  function holdEnter(button: HTMLButtonElement) {
    if (letGo) return;
    const release = () => letGo?.();
    const keyUp = (event: KeyboardEvent) => {
      if (event.key === "Enter") release();
    };
    document.addEventListener("keyup", keyUp, true);
    button.addEventListener("blur", release);
    window.addEventListener("blur", release);
    letGo = () => {
      document.removeEventListener("keyup", keyUp, true);
      button.removeEventListener("blur", release);
      window.removeEventListener("blur", release);
      letGo = undefined;
      setEnterHeld(false);
    };
    setEnterHeld(true);
  }

  /**
   * `aria-disabled` has to mean it.
   *
   * The attribute only tells assistive technology the control is unavailable —
   * the browser still fires the click, because that is the whole reason to
   * choose it over `disabled` (the control keeps its tab stop, so its reason
   * stays reachable). Swallowing the click here is what makes the announcement
   * true; leaving it to every caller makes the styling a promise the component
   * does not keep.
   */
  const inert = () => props["aria-disabled"] === "true";

  return (
    // `type` sits before the spread so a caller can still pass `type="submit"`.
    // A button with no type submits the form it is in, which is never what a
    // toolbar control in a settings form means to do.
    <button
      type="button"
      // A `glass` word's held width is generated content, which some name
      // computations read; the word alone names it. A caller's own name wins.
      aria-label={
        props.variant === "glass" && typeof content() === "string"
          ? (content() as string)
          : undefined
      }
      {...rest}
      class={`${buttonClass({ variant: props.variant, size: props.size })}${
        props.class ? ` ${props.class}` : ""
      }`}
      onClick={(event) => {
        if (inert()) {
          // `preventDefault` as well as the early return: a `type="submit"`
          // button inside a form would otherwise still submit it.
          event.preventDefault();
          return;
        }
        const handler = props.onClick;
        if (typeof handler === "function") handler(event);
        // Solid's bound form: `onClick={[fn, data]}`.
        else if (Array.isArray(handler)) handler[0](handler[1], event);
      }}
      onKeyDown={(event) => {
        const handler = props.onKeyDown;
        if (typeof handler === "function") handler(event);
        else if (Array.isArray(handler)) handler[0](handler[1], event);
        if (event.key === "Enter" && !event.defaultPrevented) holdEnter(event.currentTarget);
      }}
      data-enter-press={enterHeld() ? "" : undefined}
    >
      {props.variant === "glass" ? glassContent(content()) : content()}
    </button>
  );
}

/**
 * A `glass` pill's word, its width held at the medium weight.
 *
 * A chosen `glass` pill sets its word at medium weight and the rest at normal,
 * so the choice is marked by more than colour; a word that changed weight would
 * change width and push the pills after it along. So a word given as text is
 * laid in {@link GLASS_WORD}, with an unseen copy at medium weight drawn as
 * generated content, which holds the width and is in no text a reader or a
 * query finds. A call site whose content is more than a word wears
 * `GLASS_WORD` on its word itself, with the word as `data-label`, and names
 * the pill with `aria-label`, as `Button` does for a word.
 */
function glassContent(content: JSX.Element): JSX.Element {
  return typeof content === "string" ? (
    <span data-glass-word data-label={content} class={GLASS_WORD}>
      {content}
    </span>
  ) : (
    content
  );
}
