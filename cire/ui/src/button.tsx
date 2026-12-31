import type { SafeProps } from "@shared/ui/ui/props";
import type { JSX } from "@solidjs/web";
import { children, createSignal, onCleanup, omit } from "solid-js";

import { GLASS_CHOICE, GLASS_WORD } from "./lib/glass";

/**
 * cire's button.
 *
 * Twenty variants, each named for the job a control does, so a call site
 * names the job rather than writing out its classes. Fifteen draw a box:
 * `primary`, `cta`, `outline`, `quiet`, `bar`, `quietDanger`, `choice`,
 * `toggle`, `glass`, `tile`, `dashed`, `field`, `danger`, `chip` and `round`. Five draw
 * none: `link`, `subtle`, `touchLink`, `bare` and `bareDanger` (see
 * {@link BORDERLESS}).
 *
 * ## Why this is not `@shared/ui`'s Button
 *
 * The vocabulary is the house's, not a general one: twenty variants named for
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
 * ## The portals' four tokens
 *
 * Four app tokens the host and vendor portals set and the guest site and the
 * marketing site leave unset, so one `Button` draws both products:
 *
 * - `--pill-ground`, the ground a non-primary pill sits on: in the portals the
 *   surface at 30%, the glass track's own, so a pill beside a strip sits on
 *   the same ground; unset, transparent, as an invite's outlined pills are.
 * - `--pill-sm-height`, the `sm` pill's height: 28px in the portals, the
 *   height of the tracks and filters beside it; unset, the padding's own
 *   height (31px), which the guest site's small buttons keep.
 * - `--brand-ink` and `--brand-wash`, a pressed `toggle`'s edge and ground:
 *   in the portals the brand's readable ink and its wash; unset, the
 *   accent ink's edge (`--ui-accent-ink`) on no wash, so a pressed toggle
 *   still reads as pressed by its edge and ink.
 *
 * ## Locked
 *
 * A button locked with `aria-disabled` looks under the pointer as it does at
 * rest, so every variant's hover is gated on `not-aria-disabled`. A hover gated
 * on nothing else is written `not-aria-disabled:base:hover:`, which keeps the
 * weight of `base:hover:`; one already gated on a state adds the lock to that
 * gate, ahead of `hover:base:`, at no weight.
 *
 * ## Chosen, in a contrast theme
 *
 * A contrast theme drops every fill, tint and ring, so a button passed
 * `aria-pressed` or `aria-checked` carries an outline drawn there alone, while
 * it is chosen. Only those buttons carry the classes: they are long, and the
 * guest site's first page of HTML pays for each class of each button.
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
  | "toggle"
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

const PRESS =
  "motion-safe:active:not-disabled:not-aria-disabled:not-aria-busy:base:scale-97 " +
  "motion-safe:data-enter-press:not-disabled:not-aria-disabled:not-aria-busy:base:scale-97";

const CHOSEN_IN_CONTRAST =
  "base:forced-colors:[&:is([aria-pressed=true],[aria-checked=true])]:outline-1 " +
  "base:forced-colors:[&:is([aria-pressed=true],[aria-checked=true])]:focus-visible:outline-5 " +
  "base:forced-colors:[&:is([aria-pressed=true],[aria-checked=true])]:focus-visible:-outline-offset-1 " +
  "base:forced-colors:[&:is([aria-pressed=true],[aria-checked=true])]:focus-visible:outline-double";

const BASE =
  "base:font-ui-body base:inline-flex base:items-center base:justify-center base:gap-2 " +
  "base:border base:whitespace-nowrap base:max-[20rem]:max-w-full base:max-[20rem]:whitespace-normal " +
  "base:focus-visible:outline-2 base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus " +
  "base:disabled:pointer-events-none base:disabled:opacity-40 " +
  "base:aria-disabled:cursor-not-allowed " +
  PRESS;

const MOTION =
  "base:transition-[color,background-color,border-color,text-decoration-color,scale] " +
  "base:duration-(--dur-fast,100ms) base:ease-out";

const CHOICE_MOTION =
  "base:transition-[color,background-color,border-color,box-shadow,scale] " +
  "base:duration-(--dur-fast,100ms) base:ease-out " +
  "base:aria-pressed:[transition-duration:var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-fast,100ms)] " +
  "base:aria-pressed:[transition-timing-function:var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-out)] " +
  "base:aria-checked:[transition-duration:var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-base,150ms),var(--dur-fast,100ms)] " +
  "base:aria-checked:[transition-timing-function:var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-in-out),var(--ease-out)]";

const TOGGLE_MOTION =
  "base:transition-[color,background-color,border-color,box-shadow,scale] " +
  "base:duration-(--dur-fast,100ms) base:ease-out";

const LOCKED = "base:aria-disabled:opacity-40";

const VARIANT = {
  primary:
    "base:border-ui-accent base:bg-ui-accent base:text-ui-on-accent not-aria-disabled:base:hover:bg-ui-accent-strong",
  cta: "base:border-ui-accent base:text-ui-accent-ink base:bg-[color:var(--pill-ground,transparent)] not-aria-disabled:base:hover:bg-ui-accent not-aria-disabled:base:hover:text-ui-on-accent",
  outline:
    "base:border-ui-accent/40 base:bg-[color:var(--pill-ground,transparent)] base:text-ui-accent-ink not-aria-disabled:base:hover:border-ui-accent",
  quiet:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary not-aria-disabled:base:hover:border-ui-accent not-aria-disabled:base:hover:text-ui-accent-ink " +
    "base:aria-expanded:border-ui-accent base:aria-expanded:text-ui-accent-ink",
  bar:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary " +
    "not-aria-expanded:not-aria-disabled:hover:base:border-ui-accent not-aria-expanded:not-aria-disabled:hover:base:bg-ui-surface/60 " +
    "not-aria-expanded:not-aria-disabled:hover:base:text-ui-ink " +
    "base:aria-expanded:bg-ui-surface-raised base:aria-expanded:text-ui-ink",
  quietDanger:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary not-aria-disabled:base:hover:border-ui-danger not-aria-disabled:base:hover:text-ui-danger",
  choice:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:border-[color:color-mix(in_oklab,var(--ui-hairline),var(--ui-accent-mark,var(--ui-accent)))] " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:text-[color:color-mix(in_oklab,var(--ui-ink-secondary),var(--ui-accent-ink))] " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:ring-1 " +
    "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:ring-ui-accent-mark/30 " +
    "base:aria-pressed:border-ui-accent-mark base:aria-pressed:text-ui-accent-ink " +
    "base:aria-pressed:ring-2 base:aria-pressed:ring-ui-accent-mark/60 " +
    "base:aria-checked:border-ui-accent-mark base:aria-checked:text-ui-accent-ink " +
    "base:aria-checked:ring-2 base:aria-checked:ring-ui-accent-mark/60",
  toggle:
    "base:border-ui-hairline base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary " +
    "not-aria-pressed:not-aria-disabled:hover:base:border-ui-accent not-aria-pressed:not-aria-disabled:hover:base:text-ui-accent-ink " +
    "base:aria-pressed:border-[color:var(--brand-ink,var(--ui-accent-ink))] base:aria-pressed:text-ui-ink " +
    "base:aria-pressed:shadow-[inset_0_0_0_999px_var(--brand-wash,transparent)]",
  glass: GLASS_CHOICE,
  tile: "base:border-ui-hairline base:bg-ui-surface/30 base:text-ui-ink not-aria-disabled:base:hover:border-ui-accent not-aria-disabled:base:hover:bg-ui-surface/60",
  dashed:
    "base:border-ui-hairline base:border-dashed base:bg-[color:var(--pill-ground,transparent)] base:text-ui-ink-secondary " +
    "not-aria-disabled:base:hover:border-ui-accent not-aria-disabled:base:hover:text-ui-accent-ink",
  field:
    "base:border-ui-hairline base:bg-transparent base:text-ui-ink " +
    "not-aria-disabled:base:hover:border-ui-accent-soft",
  danger:
    "base:border-ui-danger/40 base:bg-[color:var(--pill-ground,transparent)] base:text-ui-danger not-aria-disabled:base:hover:border-ui-danger not-aria-disabled:base:hover:bg-ui-danger/10",
  chip:
    "base:border-ui-accent/40 base:bg-ui-surface base:text-ui-accent-ink " +
    "not-aria-disabled:base:hover:border-ui-accent",
  round:
    "base:border-transparent base:bg-ui-surface base:text-ui-ink-secondary not-aria-disabled:base:hover:text-ui-ink",

  link: "base:border-transparent base:bg-transparent base:text-ui-accent-ink base:underline-offset-4 not-aria-disabled:base:hover:underline",
  subtle:
    "base:border-transparent base:bg-transparent base:text-ui-ink-secondary base:underline-offset-4 not-aria-disabled:base:hover:text-ui-ink not-aria-disabled:base:hover:underline",
  touchLink:
    "base:border-transparent base:bg-transparent base:text-ui-ink-secondary " +
    "base:underline base:underline-offset-4 not-aria-disabled:base:hover:text-ui-ink",
  bare: "base:border-transparent base:bg-transparent base:text-ui-ink-secondary not-aria-disabled:base:hover:text-ui-ink",
  bareDanger:
    "base:border-transparent base:bg-transparent base:text-ui-ink-secondary not-aria-disabled:base:hover:text-ui-danger",
} satisfies Readonly<Record<ButtonVariant, string>>;

const BORDERLESS = new Set<ButtonVariant>(["link", "subtle", "touchLink", "bare", "bareDanger"]);

const SIZE = {
  sm: "base:h-[var(--pill-sm-height,auto)] base:px-4 base:py-1.5 base:text-ui-xs base:font-medium base:tracking-ui-normal",
  md: "base:px-5 base:py-2 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  lg: "base:px-7 base:py-3.5 base:text-ui-base base:font-medium base:tracking-ui-normal",
  form: "base:h-8.5 base:px-5 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  swatch: "base:p-1",
  icon: "base:h-7 base:w-7 base:shrink-0 base:p-0 base:text-ui-base",
} satisfies Readonly<Record<ButtonSize, string>>;

const BORDERLESS_SIZE = {
  sm: "base:text-ui-xs",
  md: "base:text-ui-sm",
  lg: "base:text-ui-base",
  form: "base:text-ui-sm",
  swatch: "base:p-0",
  icon: "base:min-h-6 base:min-w-6 base:shrink-0 base:px-1 base:text-ui-md base:leading-none",
} satisfies Readonly<Record<ButtonSize, string>>;

const TILE_SIZE = {
  sm: "base:gap-3 base:p-3 base:text-ui-xs base:font-medium base:tracking-ui-normal",
  md: "base:gap-3 base:p-4 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  lg: "base:gap-3 base:p-6 base:text-ui-base base:font-medium base:tracking-ui-normal",
  form: "base:h-8.5 base:gap-3 base:px-4 base:text-ui-sm base:font-medium base:tracking-ui-normal",
  swatch: "base:p-1",
  icon: "base:h-7 base:w-7 base:shrink-0 base:p-0 base:text-ui-base",
} satisfies Readonly<Record<ButtonSize, string>>;

const FIELD_SIZE = {
  sm: "base:px-3 base:py-2 base:text-ui-sm",
  md: "base:px-3 base:py-2.5 base:text-ui-base",
  lg: "base:px-4 base:py-3 base:text-ui-md",
  form: "base:h-8.5 base:px-3 base:text-ui-base",
  swatch: "base:p-1",
  icon: "base:h-7 base:w-7 base:shrink-0 base:p-0 base:text-ui-base",
} satisfies Readonly<Record<ButtonSize, string>>;

const ROUND_SIZE = {
  sm: "base:size-7 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  md: "base:h-8 base:w-8 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  lg: "base:size-11 base:shrink-0 base:p-0 base:text-ui-lg base:leading-none",
  form: "base:size-8.5 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  swatch: "base:h-8 base:w-8 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
  icon: "base:h-8 base:w-8 base:shrink-0 base:p-0 base:text-ui-base base:leading-none",
} satisfies Readonly<Record<ButtonSize, string>>;

const NARROW_SIZE = {
  sm: " base:max-[20rem]:h-auto base:max-[20rem]:min-h-[var(--pill-sm-height,auto)]",
  form: " base:max-[20rem]:h-auto base:max-[20rem]:min-h-8.5 base:max-[20rem]:py-1.5",
} satisfies Partial<Record<ButtonSize, string>>;

function sizingFor(variant: ButtonVariant, size: ButtonSize): string {
  if (variant === "round") return ROUND_SIZE[size];
  if (BORDERLESS.has(variant)) return BORDERLESS_SIZE[size];
  const grow = size === "form" || size === "sm" ? NARROW_SIZE[size] : "";
  if (variant === "tile") return TILE_SIZE[size] + grow;
  if (variant === "field") return FIELD_SIZE[size] + grow;
  return SIZE[size] + grow;
}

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
 * `<a>` that looks like a button, or the `<button>` a menu's trigger draws.
 * Reaching for this instead of `<button role="link">` is the right trade every
 * time. It has no mark for a chosen state in a contrast theme: a control with
 * `aria-pressed` or `aria-checked` is a `Button`.
 */
export function buttonClass(options: { variant?: ButtonVariant; size?: ButtonSize } = {}): string {
  const variant = options.variant ?? "quiet";
  const size = options.size ?? "md";
  const motion =
    variant === "choice"
      ? CHOICE_MOTION
      : variant === "glass"
        ? `${CHOICE_MOTION} ${LOCKED}`
        : variant === "toggle"
          ? `${TOGGLE_MOTION} ${LOCKED}`
          : `${MOTION} ${LOCKED}`;
  return `${BASE} ${motion} ${cornerFor(variant, size)} ${VARIANT[variant]} ${sizingFor(variant, size)}`;
}

export type ProseLinkTone = "accent" | "muted" | "danger";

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
 * sentence. The `<button>`s this dresses are short actions ending a line of
 * words, which never need to wrap: the `danger` tone's after a line of error
 * words, and the `accent` "Upgrade" after the plan's name in the host rail's
 * footer.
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
  const content = children(() => props.children);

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

  const canBeChosen = () => "aria-pressed" in props || "aria-checked" in props;

  const inert = () => props["aria-disabled"] === "true";

  return (
    <button
      type="button"
      aria-label={
        props.variant === "glass" && typeof content() === "string"
          ? (content() as string)
          : undefined
      }
      {...rest}
      class={`${buttonClass({ variant: props.variant, size: props.size })}${
        canBeChosen() ? ` ${CHOSEN_IN_CONTRAST}` : ""
      }${props.class ? ` ${props.class}` : ""}`}
      onClick={(event) => {
        if (inert()) {
          event.preventDefault();
          return;
        }
        const handler = props.onClick;
        if (typeof handler === "function") handler(event);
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

function glassContent(content: JSX.Element): JSX.Element {
  return typeof content === "string" ? (
    <span data-glass-word data-label={content} class={GLASS_WORD}>
      {content}
    </span>
  ) : (
    content
  );
}
