import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/**
 * A block that says something went wrong, or right, or is about to.
 *
 * Written longhand at every call site before this, which is how one portal
 * ended up with three error blocks at three different paddings and two
 * different border opacities, and a fourth that was not tinted at all and so
 * did not read as an error. Five tones, all built the same way: a faint tinted
 * ground, a border of the same hue, and the text in it.
 *
 * ## Three sizes
 *
 * `md`, the default, is the box every app drew before the others existed.
 * `sm` is the same box, compact, for a note beside a control or inside a
 * sidebar. `inline` is no box at all — no border, no fill, no padding — for
 * the error line under a field: the mark, the read word and the text, in the
 * tone's ink. All three are a `<div>`, so none may sit inside a `<p>` or a
 * `<label>`; a call site there moves the line out of the paragraph. An inline
 * line about a field takes an `id` the field names in `aria-describedby`, so a
 * screen reader hears it with the field and not only when it appears.
 *
 * ## The mark, not just the hue
 *
 * Three of the tones lead with a circled icon, and the three icons are
 * different *shapes* — a cross, an exclamation mark, a tick — rather than
 * three colours of the same shape. Tone carried by hue alone puts "saved" and
 * "failed to save" in the same place in the same rectangle, and `danger` and
 * `warn` are the closest pair in most palettes — exactly the pair red-green
 * colour blindness collapses. The icon is drawn here, inline, in
 * `currentColor`, so it takes the tone's ink and needs no icon package. Its
 * `width` and `height` are SVG attributes in `em`, so it follows the text step
 * — the token scale has no step for "a little over the text's size" — and its
 * slot is one line tall (`h-lh`), so a wrapped message keeps it centred on its
 * first line. It is `aria-hidden` and a word is read in its place, because a
 * drawn cross is not a thing to hear.
 *
 * `info` and `accent` get no mark. They are the standing-note tones: nothing
 * has happened. `accent` is the same note in the app's accent, for a note an
 * app wants to stand out; it paints `--ui-accent-ink`, the accent as readable
 * ink, never the accent itself, which carries no contrast promise.
 *
 * `mark` lets an app draw its own mark in the same slot — an icon and the word
 * read in its place — for a part of its own built on a tone that has none.
 * It adds a mark to `info` or `accent`; a tone with a mark of its own keeps
 * it, so an app can never swap "Error" for a softer word. A mark with no word
 * is not drawn, since the icon would say what nothing reads, and its slot is
 * `inert` as well as `aria-hidden`, so nothing in it can take focus.
 *
 * ## A box with no fill
 *
 * `fill="none"` keeps a box's border and ink and drops its tint, so the words
 * sit on the ground beneath — for a note whose ink is held to a contrast floor
 * against that ground and not against the ground plus a tint. `tint`, the
 * default, is the box as every app already draws it. The inline line has no
 * box, so it takes no `fill`: the type refuses one beside `size="inline"`. Any
 * value other than `"none"` — a cast one from data — draws the tint.
 *
 * ## What reaches the element
 *
 * A notice's words are what it is for, so it takes an allow-list rather than a
 * `<div>`'s props: an `id` (for a field's `aria-describedby` to name), its own
 * `aria-describedby`, `data-*` attributes and a layout `class`, appended last.
 * The role follows `alert`. Nothing else reaches the element, typed or spread
 * from an untyped object: no markup, no handler, and nothing — `aria-hidden`,
 * `hidden`, `inert`, `popover`, `aria-label`, a `title` — that would hide the
 * words or "Error" from a screen reader, rename them, read them twice or turn
 * an alert into a status. A tone or size outside the named sets — a cast value
 * from data — draws `info` at `md` rather than failing to render.
 *
 * ## `alert`
 *
 * Off by default. The role is a live region: assistive tech interrupts to read
 * it, which is right for a save that just failed and wrong for a standing note
 * that was on screen before the reader arrived. Set it where the notice
 * *appears* in response to something the reader did.
 *
 * ## `action`
 *
 * The control that ends the line — a `NoticeAction`, a `Button`, a link —
 * goes in `action`, never in the children. It is drawn after the words, on
 * their line, and outside the live region: with `action` passed, the role
 * sits on the words alone, "Error" included, and not on the box. Pass it as
 * `undefined` when the control comes and goes, so the line keeps one shape
 * and its words are not drawn again when the control appears. An open `Dialog`
 * leaves every live region on the page readable and operable, so a control
 * inside one would stay pressable behind it. The action is drawn in an element
 * of its own beside the words, there whenever `action` is passed even while it
 * holds nothing, so a dialog that opens makes it inert, and a control that
 * appears in it while the dialog is open is inert too.
 * `house/no-control-in-live-region` refuses a control written inside a live
 * region.
 */

export type NoticeTone = "danger" | "warn" | "success" | "info" | "accent";

export type NoticeSize = "inline" | "sm" | "md";

const SIZE = {
  inline:
    "base:font-ui-body base:flex base:items-start base:gap-1.5 base:text-ui-sm base:leading-ui-snug",
  sm:
    "base:font-ui-body base:flex base:items-start base:gap-2 base:rounded-ui-sm " +
    "base:border base:px-3 base:py-2 base:text-ui-sm base:leading-ui-normal",
  md:
    "base:font-ui-body base:flex base:items-start base:gap-2.5 base:rounded-ui-sm " +
    "base:border base:p-4 base:text-ui-base base:leading-ui-relaxed",
} satisfies Readonly<Record<NoticeSize, string>>;

const BORDER = {
  danger: "base:border-ui-danger/20",
  warn: "base:border-ui-warn/20",
  success: "base:border-ui-success/20",
  info: "base:border-ui-hairline",
  accent: "base:border-ui-accent/40",
} satisfies Readonly<Record<NoticeTone, string>>;

const FILL = {
  danger: "base:bg-ui-danger/5",
  warn: "base:bg-ui-warn/5",
  success: "base:bg-ui-success/5",
  info: "base:bg-ui-surface/30",
  accent: "base:bg-ui-accent/5",
} satisfies Readonly<Record<NoticeTone, string>>;

const INK = {
  danger: "base:text-ui-danger",
  warn: "base:text-ui-warn",
  success: "base:text-ui-success",
  info: "base:text-ui-ink-secondary",
  accent: "base:text-ui-accent-ink",
} satisfies Readonly<Record<NoticeTone, string>>;

export interface NoticeMark {
  /** Seen, never read. Drawn in `currentColor`, sized in `em`. */
  icon: JSX.Element;
  /** Read, never seen. */
  word: string;
}

function Circled(props: { children: JSX.Element }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="1.15em"
      height="1.15em"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      {props.children}
    </svg>
  );
}

const MARK = {
  danger: () => ({
    icon: (
      <Circled>
        <path d="m15 9-6 6M9 9l6 6" />
      </Circled>
    ),
    word: "Error",
  }),
  warn: () => ({
    icon: (
      <Circled>
        <path d="M12 7.5v5M12 16.5h.01" />
      </Circled>
    ),
    word: "Warning",
  }),
  success: () => ({
    icon: (
      <Circled>
        <path d="m8 12.5 2.75 2.75L16 9.5" />
      </Circled>
    ),
    word: "Success",
  }),
  info: undefined,
  accent: undefined,
} satisfies Readonly<Record<NoticeTone, (() => NoticeMark) | undefined>>;

export type NoticeFill = "tint" | "none";

/** A size and the fill that goes with it: a box takes one, the inline line none. */
type NoticeBox =
  | { size: "inline"; fill?: never }
  | {
      size?: Exclude<NoticeSize, "inline">;
      /** `none` drops the box's tint. See the note above. */
      fill?: NoticeFill;
    };

export type NoticeProps = NoticeBox & {
  tone?: NoticeTone;
  /** Announce it the moment it appears. See the note above. */
  alert?: boolean;
  /** An app's own mark, for a tone that has none. See the note above. */
  mark?: NoticeMark;
  /** The control that ends the line, drawn outside the live region. See the note above. */
  action?: JSX.Element;
  /** Layout only: where the notice sits, never how it looks. */
  class?: string;
  id?: string;
  "aria-describedby"?: string;
  children?: JSX.Element;
} & { [attribute: `data-${string}`]: string | boolean | undefined };

type DataAttribute = `data-${string}`;

function isDataAttribute(key: string): key is DataAttribute {
  return /^data-[a-z0-9-]+$/.test(key);
}

export function Notice(props: NoticeProps) {
  const data = () => {
    const out: Partial<Record<DataAttribute, string | boolean>> = {};
    for (const key of Object.keys(props)) {
      if (!isDataAttribute(key)) continue;
      const value = props[key];
      if (typeof value === "string" || typeof value === "boolean") out[key] = value;
    }
    return out;
  };
  const tone = (): NoticeTone =>
    props.tone && Object.hasOwn(INK, props.tone) ? props.tone : "info";
  const size = (): NoticeSize =>
    props.size && Object.hasOwn(SIZE, props.size) ? props.size : "md";
  const mark = () => {
    const m = MARK[tone()]?.() ?? props.mark;
    return m?.word.trim() ? m : undefined;
  };
  const box = () => (props.fill === "none" ? BORDER[tone()] : `${BORDER[tone()]} ${FILL[tone()]}`);
  const look = () =>
    size() === "inline"
      ? `${SIZE.inline} ${INK[tone()]}`
      : `${SIZE[size()]} ${box()} ${INK[tone()]}`;
  const role = () => (props.alert ? "alert" : undefined);
  const withAction = "action" in props;
  const word = () => (
    <Show when={mark()}>{(m) => <span class="base:sr-only">{m().word}: </span>}</Show>
  );
  return (
    <div
      {...data()}
      id={props.id}
      aria-describedby={props["aria-describedby"]}
      role={withAction ? undefined : role()}
      class={`${look()}${props.class ? ` ${props.class}` : ""}`}
    >
      <Show when={mark()}>
        {(m) => (
          <span
            aria-hidden="true"
            inert
            class="base:flex base:h-lh base:shrink-0 base:items-center"
          >
            {m().icon}
          </span>
        )}
      </Show>
      {withAction ? (
        <div class="base:min-w-0 base:flex-1">
          <span role={role()}>
            {word()}
            {props.children}
          </span>{" "}
          <span class="base:contents">{props.action}</span>
        </div>
      ) : (
        <>
          {word()}
          <div class="base:min-w-0 base:flex-1">{props.children}</div>
        </>
      )}
    </div>
  );
}

/**
 * The button that ends a notice's line and does something about it — "Try
 * again" after "Your profiles didn't load.", "Lost your passkey?" after a
 * failed sign-in. It goes in `Notice`'s `action`, which draws it after the
 * words and outside the notice's live region.
 *
 * It sets no colour, so it keeps the line's ink, whatever the tone: the line
 * stays one tone, and the action is told apart by its underline, drawn at
 * rest, and its weight, 500, so it never relies on colour alone. `Button`'s
 * `link` is not this: it paints the accent ink, and at `size="inline"` it
 * takes the sentence's weight. Keyboard focus draws `Button`'s ring and, for
 * a contrast theme, its hidden outline.
 *
 * It does not press. A word inside its sentence never shrinks, as `Button`'s
 * inline link does not.
 *
 * `type="button"`, so a line inside a form never submits it. It takes the
 * handler and the words and nothing else, as `Notice` takes an allow-list:
 * no class, so no call site recolours it, and the handler is called with no
 * arguments, never the click event.
 */
export function NoticeAction(props: { onClick: () => void; children: JSX.Element }) {
  return (
    <button
      type="button"
      class="base:cursor-pointer base:font-medium base:underline base:underline-offset-4 base:focus-visible:outline-hidden base:focus-visible:ring-2 base:focus-visible:ring-ui-focus"
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  );
}
