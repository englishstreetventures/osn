import { splitProps, type ComponentProps } from "solid-js";

import type { SafeProps } from "./props";

interface TableBase {
  frame?: "hairline" | "none";
  class?: string;
  children: ComponentProps<"table">["children"];
}

/** The default: the table scrolls sideways in its own focusable, named box. */
interface BoxTableProps extends TableBase {
  scroll?: "box";
  /** Names the scroll region: "Guests", "Replies", "Changes". */
  label: string;
}

/** The page scrolls; the table is clipped to its box and named on itself. */
interface PageTableProps extends TableBase {
  scroll: "page";
  label?: never;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

export type TableProps = BoxTableProps | PageTableProps;

const TABLE_CLASS =
  "base:font-ui-body base:w-full base:border-separate base:border-spacing-0 base:text-left";
const FRAME = {
  hairline: "base:border-ui-hairline base:rounded-ui-sm base:border",
  none: "",
} satisfies Readonly<Record<"hairline" | "none", string>>;

export function Table(props: TableProps) {
  const frame = () => FRAME[props.frame ?? "hairline"];
  const extra = () => props.class ?? "";
  if (props.scroll === "page") {
    const page = props;
    return (
      <div class={`${frame()} base:overflow-x-clip ${extra()}`}>
        <table
          aria-label={page["aria-label"]}
          aria-labelledby={page["aria-labelledby"]}
          class={TABLE_CLASS}
        >
          {page.children}
        </table>
      </div>
    );
  }
  // oxlint-disable no-noninteractive-tabindex -- the rule is about static
  return (
    <section
      aria-label={props.label}
      tabindex="0"
      class={`${frame()} base:overflow-x-auto ${extra()}`}
    >
      <table class={TABLE_CLASS}>{props.children}</table>
    </section>
  );
  // oxlint-enable no-noninteractive-tabindex
}

/**
 * Where a cell's contents sit across the column.
 *
 * A prop rather than a passed `text-center`, because that would fight the
 * component's own `text-left` on the same property — and two Tailwind utilities
 * on one property resolve by stylesheet order, not by the order they appear in
 * `class`, so the call site's does not reliably win.
 */
export type CellAlign = "start" | "center" | "end";

const ALIGN = {
  start: "base:text-left",
  center: "base:text-center",
  end: "base:text-right",
} satisfies Readonly<Record<CellAlign, string>>;

/**
 * A cell held in view while its table scrolls: the head row at the top of the
 * box, the first column at its start edge, and the one cell that is both at
 * the corner.
 *
 * Sticky cells only stick inside a box that scrolls. `Table`'s box scrolls
 * sideways, so it holds a pinned column without help; to hold a pinned head
 * row as the rows go by, the call site also gives the box a height it scrolls
 * within (`max-h-*` and `overflow-y-auto` on `Table`'s `class`), `isolate`,
 * so the layers below stay inside the box, and `relative`, so `sr-only` text
 * in its cells belongs to it. It also gives the box
 * scroll padding a little larger than the head row's height (`scroll-pt-*`)
 * and the pinned column's width (`scroll-ps-*`): a control that takes focus
 * is then scrolled clear of the pinned cells, rather than left beneath them
 * where nobody can see it.
 *
 * A pinned cell paints the page's ground, so the rows passing under it never
 * show through. That is only invisible on a table set straight on the ground —
 * on a tinted card it would read as a band. Layers: corner over the head row
 * over the first column over the rest. The start column and the corner carry a
 * full-strength hairline on their end edge, which is what says where the held
 * column stops once the others slide beneath it.
 */
export type ThPin = "top" | "top-start";
export type TdPin = "start";

const TH_PIN = {
  top: "base:sticky base:top-0 base:z-2 base:bg-ui-ground",
  "top-start":
    "base:sticky base:top-0 base:start-0 base:z-3 base:bg-ui-ground base:border-e base:border-e-ui-hairline",
} satisfies Readonly<Record<ThPin, string>>;

const TD_PIN = {
  start:
    "base:sticky base:start-0 base:z-1 base:bg-ui-ground base:border-e base:border-e-ui-hairline",
} satisfies Readonly<Record<TdPin, string>>;

/**
 * `Omit<…, "align">` because `<th>` and `<td>` both carry a deprecated native
 * `align` attribute typed `"left" | "center" | "right" | …`. Intersecting
 * rather than omitting it silently narrows the prop to the one value the two
 * unions share — `"center"` — so `align="end"` becomes a type error with a
 * baffling message. The same collision `Input`'s `size` has.
 */
export type ThProps = Omit<SafeProps<"th">, "align"> & {
  /** {@link CellAlign}. `end` for a column of figures, `center` for checkboxes or icons. */
  align?: CellAlign;
  /** {@link ThPin}: `top` for a head held at the top of the box, `top-start`
   *  for the head of a held first column. */
  pin?: ThPin;
  /**
   * A head for assistive technology only, where the eye reads a copy of the
   * heads elsewhere — a strip held above several tables that share their
   * columns. The cell stays in the table, so the header still governs its
   * column; its words are hidden and it gives its row no height.
   */
  srOnly?: boolean;
};

/**
 * A column head. `scope="col"` by default — without it a screen reader has to
 * guess which cells a header governs, and in a wide table it guesses wrong.
 */
export function Th(props: ThProps) {
  const [own, rest] = splitProps(props, ["align", "pin", "srOnly", "class", "children"]);
  return (
    <th
      scope="col"
      {...rest}
      class={`base:font-ui-body base:text-ui-accent-ink ${
        own.srOnly
          ? "base:border-0 base:p-0"
          : "base:border-ui-hairline base:border-b base:px-4 base:py-3"
      } ${
        ALIGN[own.align ?? "start"]
      } base:text-ui-xs base:font-normal base:tracking-ui-wider base:whitespace-nowrap base:uppercase${
        own.pin ? ` ${TH_PIN[own.pin]}` : ""
      }${own.class ? ` ${own.class}` : ""}`}
    >
      {own.srOnly ? (
        <span class="base:sr-only base:normal-case">{own.children}</span>
      ) : (
        own.children
      )}
    </th>
  );
}

export type TdProps = Omit<SafeProps<"td">, "align"> & {
  /**
   * Figures: right-aligned, tabular, so the digits line up down the column.
   * Shorthand for `align="end"` plus the mono face, because those three always
   * travel together on a number.
   */
  numeric?: boolean;
  /** {@link CellAlign}. Ignored when `numeric` is set, which already means `end`. */
  align?: CellAlign;
  /**
   * An opaque identifier — a public ID, a hash, a reference code. Mono face and
   * wide tracking, which is what makes a run of look-alike characters readable
   * without turning it into a number: unlike {@link TdProps.numeric} it does
   * not right-align, because an identifier is not a quantity and lining its
   * last character up with the one above says nothing.
   */
  code?: boolean;
  /**
   * A row nested under the one above it — a household member under the
   * household. The indent is the cell's rather than a wrapper's so it applies
   * to the cell's whole box, including its hover and selection fill.
   */
  indent?: boolean;
  /** `muted` for a cell that is context rather than content — a timestamp, a note. */
  tone?: "default" | "muted";
  /**
   * `middle` for a row whose cells differ in height — one holding a control,
   * its neighbour a single word. The default is the browser's, which is
   * baseline, and that is right for a row of plain text.
   */
  valign?: "baseline" | "middle";
  /** {@link TdPin}: `start` for the first cell of a column held at the start
   *  edge while the table scrolls sideways. */
  pin?: TdPin;
};

const TD_TONE = {
  default: "base:text-ui-ink",
  muted: "base:text-ui-ink-secondary",
} as const;

export function Td(props: TdProps) {
  const [own, rest] = splitProps(props, [
    "numeric",
    "code",
    "indent",
    "align",
    "tone",
    "valign",
    "pin",
    "class",
  ]);
  return (
    <td
      {...rest}
      class={`base:border-ui-hairline/40 base:border-b base:px-4 base:py-3 base:text-ui-base ${
        TD_TONE[own.tone ?? "default"]
      } ${own.valign === "middle" ? "base:align-middle" : ""} ${
        own.indent ? "base:pl-8" : ""
      } ${own.code ? "base:font-ui-mono base:tracking-ui-wide" : ""} ${
        own.numeric
          ? "base:text-right base:font-ui-mono base:tabular-nums"
          : ALIGN[own.align ?? "start"]
      }${own.pin ? ` ${TD_PIN[own.pin]}` : ""}${own.class ? ` ${own.class}` : ""}`}
    />
  );
}
