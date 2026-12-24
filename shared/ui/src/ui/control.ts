/**
 * - `sm` — inside a table row or a filter bar, 28px.
 * - `md` — a form, 36px.
 * - `form` — a form at 34px, md's 12px sides and type: cire's portals, where a
 *   34px field under the 14px field corner keeps a straight side.
 * - `form-compact` — 34px with sm's 8px sides and smaller type, for a form field
 *   in a narrow table cell or an inline editor beside 34px fields.
 * - `touch` — a field a guest taps on a phone: 46px with 16px type below 640px,
 *   44px from there up, so iOS never zooms the page on focus and the tap target
 *   stays at or above 44px.
 */
export type ControlSize = "sm" | "md" | "form" | "form-compact" | "touch";

/**
 * - `ground` — the default: the page's ground for a fill and the strong
 *   hairline for an edge, with a ring for focus, which a Windows contrast theme
 *   drops with every box shadow: `outline-hidden` is an outline only such a theme paints.
 * - `ink` — edge and fill drawn from the text colour at an alpha, so the field
 *   reads on whatever surface it sits on: a page, a card, or a guest site's
 *   section in the couple's own colour, where a ground fill could vanish or
 *   clash. The edge is ink at 55%, the lowest that clears the 3:1 a control's
 *   edge needs on every guest palette; the fill is ink at 4.5%, enough to read
 *   as a well. The placeholder is the secondary ink taken 15% toward the text
 *   colour: the well alone takes the secondary ink under the 4.5:1 text needs
 *   on a light palette. Its type never drops under 16px below 640px.
 */
export type ControlFill = "ground" | "ink";

/**
 * The face the value inside the control is set in.
 *
 * - `code` — an identifier the reader checks character by character: a profile
 *   ID, an API key, a colour's hex. Mono and wide tracking together, for the
 *   same reason `Td`'s `code` sets both: mono alone still runs `l1I` and `0O`
 *   into each other at a control's size.
 * - `claim` — the code printed on a guest's invitation: centred, in capitals
 *   with wider tracking, 1rem at every width and 16px sides, so a code read off
 *   a card is easy to check as it is typed. The placeholder stays as written.
 * - `amount` — a sum of money under a centred label: centred, nothing else.
 */
export type ControlFace = "text" | "code" | "claim" | "amount";

const EDGE = "base:rounded-ui-field base:border";

const INK_FADE =
  "base:transition-[color,background-color,border-color] " +
  "base:duration-[var(--dur-fast,var(--ui-dur-fast))] base:ease-[var(--ease-out,var(--ui-ease-out))]";

const SHUT =
  "base:has-[input[aria-invalid=true]]:border-ui-danger " +
  "base:has-[input:disabled]:cursor-not-allowed base:has-[input:disabled]:opacity-50";

const GROUND_BODY =
  "base:border-ui-hairline-strong base:bg-ui-ground base:text-ui-ink base:ring-offset-ui-ground";

// WARNING: profile-handle-input.tsx's MUTED.ground and this file's SEARCH_CLEAR_REST.ground repeat this colour; change all three together.
const GROUND_PLACEHOLDER = "base:placeholder:text-ui-ink-secondary";

const GROUND_HEAD = `${GROUND_BODY} ${GROUND_PLACEHOLDER}`;

const GROUND_TAIL =
  `${EDGE} ` +
  "base:focus-visible:ring-ui-focus base:focus-visible:outline-hidden " +
  "base:focus-visible:ring-2 base:focus-visible:ring-offset-2 " +
  "base:aria-[invalid=true]:border-ui-danger " +
  "base:disabled:cursor-not-allowed base:disabled:opacity-50";

const GROUND_BOX =
  `${EDGE} ` +
  "base:has-[input:focus-visible]:ring-ui-focus " +
  "base:has-[input:focus-visible]:ring-2 base:has-[input:focus-visible]:ring-offset-2 " +
  "base:forced-colors:has-[input:focus-visible]:outline-2 " +
  "base:forced-colors:has-[input:focus-visible]:outline-offset-2 " +
  "base:forced-colors:has-[input:focus-visible]:outline-solid " +
  SHUT;

const INK_BODY = "base:border-ui-ink/55 base:bg-ui-ink/4.5 base:text-ui-ink";

// WARNING: profile-handle-input.tsx's MUTED.ink and this file's SEARCH_CLEAR_REST.ink repeat this colour; change all three together.
const INK_PLACEHOLDER =
  "base:placeholder:text-[color:color-mix(in_oklab,var(--ui-ink-secondary),var(--ui-ink)_15%)]";

const INK_HEAD = `${INK_BODY} ${INK_PLACEHOLDER}`;

const INK_TAIL =
  `${EDGE} ` +
  "base:focus:border-ui-accent-mark " +
  "base:focus-visible:outline-2 base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus " +
  `${INK_FADE} ` +
  "base:aria-[invalid=true]:border-ui-danger " +
  "base:disabled:cursor-not-allowed base:disabled:opacity-50";

const INK_BOX =
  `${EDGE} ` +
  "base:has-[input:focus]:border-ui-accent-mark " +
  "base:has-[input:focus-visible]:outline-2 base:has-[input:focus-visible]:outline-offset-2 " +
  "base:has-[input:focus-visible]:outline-ui-focus " +
  `${INK_FADE} ${SHUT}`;

const SEARCH_CLEAR =
  "base:[&::-webkit-search-cancel-button]:appearance-none base:[&::-webkit-search-cancel-button]:size-[1em] " +
  "base:[&::-webkit-search-cancel-button]:[mask:url(data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20viewBox=%270%200%2016%2016%27%3E%3Cpath%20d=%27M4%204l8%208M12%204l-8%208%27%20stroke=%27%23000%27%20stroke-width=%271.5%27%20stroke-linecap=%27round%27/%3E%3C/svg%3E)_center/contain_no-repeat] " +
  "base:[&::-webkit-search-cancel-button:hover]:bg-ui-ink " +
  "base:[&::-webkit-search-cancel-button]:transition-[background-color] " +
  "base:[&::-webkit-search-cancel-button]:duration-[var(--dur-fast,var(--ui-dur-fast))] " +
  "base:[&::-webkit-search-cancel-button]:ease-(--ui-ease-out) " +
  "base:motion-reduce:[&::-webkit-search-cancel-button]:transition-none " +
  "base:forced-colors:[&::-webkit-search-cancel-button]:forced-color-adjust-none " +
  "base:forced-colors:[&::-webkit-search-cancel-button]:bg-[CanvasText] " +
  "base:forced-colors:[&::-webkit-search-cancel-button:hover]:bg-[CanvasText]";

// WARNING: GROUND_PLACEHOLDER and INK_PLACEHOLDER above and profile-handle-input.tsx's MUTED hold these colours; change all three together.
const SEARCH_CLEAR_REST = {
  ground: "base:[&::-webkit-search-cancel-button]:bg-ui-ink-secondary",
  ink: "base:[&::-webkit-search-cancel-button]:bg-[color:color-mix(in_oklab,var(--ui-ink-secondary),var(--ui-ink)_15%)]",
} satisfies Readonly<Record<ControlFill, string>>;

interface FillParts {
  readonly head: string;
  readonly tail: string;
  readonly body: string;
  readonly placeholder: string;
  readonly box: string;
}

const CONTROL_FILL = {
  ground: {
    head: GROUND_HEAD,
    tail: GROUND_TAIL,
    body: GROUND_BODY,
    placeholder: GROUND_PLACEHOLDER,
    box: GROUND_BOX,
  },
  ink: {
    head: INK_HEAD,
    tail: INK_TAIL,
    body: INK_BODY,
    placeholder: INK_PLACEHOLDER,
    box: INK_BOX,
  },
} satisfies Readonly<Record<ControlFill, FillParts>>;

const TYPE_FLOOR = "base:text-base base:sm:text-ui-base";

const CONTROL_SIDES = {
  sm: "base:px-2",
  md: "base:px-3",
  form: "base:px-3",
  "form-compact": "base:px-2",
  touch: "base:px-3",
} satisfies Readonly<Record<ControlSize, string>>;

const CONTROL_PAD = {
  sm: `${CONTROL_SIDES.sm} base:py-1`,
  md: `${CONTROL_SIDES.md} base:py-2`,
  form: CONTROL_SIDES.form,
  "form-compact": CONTROL_SIDES["form-compact"],
  touch: CONTROL_SIDES.touch,
} satisfies Readonly<Record<ControlSize, string>>;

const CONTROL_TYPE = {
  sm: "base:text-ui-sm",
  md: "base:text-ui-base",
  form: "base:text-ui-base",
  "form-compact": "base:text-ui-sm",
  touch: TYPE_FLOOR,
} satisfies Readonly<Record<ControlSize, string>>;

/**
 * The height `Input` and `Select` take at each size. Rem, so on a site that
 * raises its root size a touch field grows with its type and never drops under
 * 44px. The touch field switches with the type floor, at 640px of viewport:
 * the floor is there for iOS, which zooms by the rendered font size of the
 * device, and a container query cannot see the device.
 */
export const CONTROL_HEIGHT = {
  sm: "base:h-7",
  md: "base:h-9",
  form: "base:h-8.5",
  "form-compact": "base:h-8.5",
  touch: "base:h-11.5 base:sm:h-11",
} satisfies Readonly<Record<ControlSize, string>>;

interface FaceParts {
  readonly face: string;
  readonly type?: string;
  readonly pad?: string;
  readonly tracking?: string;
}

const CONTROL_FACE = {
  text: { face: "" },
  code: { face: "base:font-ui-mono", tracking: "base:tracking-ui-wide" },
  claim: {
    face: "base:text-center base:uppercase base:placeholder:normal-case base:placeholder:tracking-ui-wide",
    type: "base:text-base",
    pad: "base:px-4",
    tracking: "base:tracking-ui-wider",
  },
  amount: { face: "base:text-center" },
} satisfies Readonly<Record<ControlFace, FaceParts>>;

/**
 * The sizes whose box is md's (12px sides, the base type step) rather than
 * sm's. `Select` places its chevron by this.
 */
export function isWideBox(size: ControlSize): boolean {
  return size !== "sm" && size !== "form-compact";
}

interface Parts {
  readonly fill: FillParts;
  readonly face: FaceParts;
  readonly size: ControlSize;
  readonly type: string;
  readonly tracking: string;
}

function partsOf(
  size: ControlSize | undefined,
  face: ControlFace | undefined,
  fill: ControlFill | undefined,
): Parts {
  const s = size ?? "md";
  const f: FaceParts = CONTROL_FACE[face ?? "text"];
  const ink = fill === "ink";
  return {
    fill: CONTROL_FILL[fill ?? "ground"],
    face: f,
    size: s,
    type: f.type ?? (ink ? TYPE_FLOOR : CONTROL_TYPE[s]),
    tracking: f.tracking ?? (ink ? "base:tracking-ui-normal" : ""),
  };
}

const joined = (...classes: readonly (string | undefined)[]) =>
  classes.filter((c) => c !== undefined && c !== "").join(" ");

/**
 * The control's classes from its parts. `pad` replaces the size's own padding
 * (`Select` and `Textarea` pass theirs); `width: false` leaves out `w-full`
 * (`Select`'s select, which fills a grid cell). One class per property.
 */
export function composeControl(
  size: ControlSize | undefined,
  face: ControlFace | undefined,
  fill: ControlFill | undefined,
  pad?: string,
  width = true,
): string {
  const p = partsOf(size, face, fill);
  const { head, tail } = p.fill;
  const box = width ? `${head} base:w-full ${tail}` : `${head} ${tail}`;
  const parts = [p.face.face, p.tracking].filter((part) => part !== "").join(" ");
  return `${box} ${p.face.pad ?? pad ?? CONTROL_PAD[p.size]} ${p.type} ${parts}`;
}

/**
 * The shared box at one size, with the caller's own classes after it.
 *
 * The caller's string goes last so a call site can still override — every class
 * above is `base:`-prefixed and therefore zero-specificity, so ordering in the
 * generated stylesheet is what decides, and later wins.
 */
export function controlClass(
  size: ControlSize | undefined,
  extra: string | undefined,
  face?: ControlFace,
  fill?: ControlFill,
): string {
  return `${composeControl(size, face, fill)}${extra ? ` ${extra}` : ""}`;
}

/**
 * The box for a wrapper that holds one bare `<input>` beside something drawn in
 * the field, as `ProfileHandleInput` holds its "@": the height `Input` takes
 * ({@link CONTROL_HEIGHT}) and the fill, edge, `field` corner, type and
 * letter-spacing `controlClass` gives at the same size, face and fill, as a
 * flex row centred on its cross axis. It takes the size's sides only, since its
 * height is fixed and the input fills it.
 *
 * Focus, invalid and disabled are read off the input inside with `has-[…]`: the
 * ground fill's ring on `:focus-visible`, with an outline in a forced-colours
 * theme, which drops the ring's shadow; the ink fill's accent edge on any focus
 * and its outline on `:focus-visible`; the danger edge on
 * `aria-invalid="true"`; dimmed on `:disabled`. No placeholder colour, which is
 * the input's ({@link controlInnerClass}), and no face classes, which set the
 * value inside it. The caller's string goes last, as in {@link controlClass}.
 */
export function controlBoxClass(
  size: ControlSize | undefined,
  extra: string | undefined,
  face?: ControlFace,
  fill?: ControlFill,
): string {
  const p = partsOf(size, face, fill);
  return joined(
    "base:flex base:items-center",
    CONTROL_HEIGHT[p.size],
    p.fill.body,
    "base:w-full",
    p.fill.box,
    p.face.pad ?? CONTROL_SIDES[p.size],
    p.type,
    p.tracking,
    extra,
  );
}

/**
 * The bare `<input>` inside a {@link controlBoxClass} box: no edge, fill,
 * padding or outline of its own, the box's full height and whatever width the
 * row leaves, its font, letter-spacing and colour taken from the box. It keeps
 * the fill's placeholder colour and the face's classes, which act on the value
 * and the placeholder inside it. A browser that cannot read `:has()`, and so
 * draws no focus on the box, draws the house outline on the input instead.
 */
export function controlInnerClass(fill?: ControlFill, face?: ControlFace): string {
  return joined(
    "base:h-full base:min-w-0 base:flex-1 base:border-0 base:bg-transparent base:p-0 base:outline-none",
    "base:supports-[not_selector(:has(*))]:focus-visible:outline-2 " +
      "base:supports-[not_selector(:has(*))]:focus-visible:outline-offset-2 " +
      "base:supports-[not_selector(:has(*))]:focus-visible:outline-ui-focus",
    "base:[font:inherit] base:[letter-spacing:inherit] base:text-inherit",
    "base:disabled:cursor-not-allowed",
    CONTROL_FILL[fill ?? "ground"].placeholder,
    CONTROL_FACE[face ?? "text"].face,
  );
}

/**
 * The browser's clear button inside an `<input type="search">`, redrawn: an
 * "×" at the field's type size, in the fill's placeholder colour at rest and the
 * text colour under the pointer, and the system text colour in a forced-colours
 * theme. The browser still decides when the button shows. Only a search input
 * has the button, so only a search input takes these classes: `Input` and
 * `ProfileHandleInput` add them when their `type` is `search`, and a field drawn
 * with {@link controlClass} by hand adds them itself.
 */
export function controlSearchClearClass(fill?: ControlFill): string {
  return `${SEARCH_CLEAR} ${SEARCH_CLEAR_REST[fill ?? "ground"]}`;
}
