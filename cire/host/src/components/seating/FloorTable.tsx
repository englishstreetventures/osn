import { createDroppable, useDragDropContext } from "@shared/sortable";
import { dynamic, type JSX } from "@solidjs/web";
import { type IconNode, Plus } from "lucide";
import { createMemo, createUniqueId, For, Show } from "solid-js";

import { REPLY_GLYPHS, type ReplyGlyph } from "../../lib/reply-glyph-paths";
import {
  guestName,
  type RsvpBadge,
  rsvpBadge,
  type SeatingGuest,
  type SeatingTable,
} from "../../lib/seating-api";
import {
  type Chair,
  chairPositions,
  chairsOf,
  drawnLocal,
  FIRST_NAME_MOST,
  fitName,
  type Local,
  NAME_BAND_EM,
  NAME_HALO_EM,
  NAME_LABEL_CM,
  nameRoom,
  nameSpot,
  SEAT_R_CM,
  shorten,
  tableBody,
  tableLocal,
} from "../../lib/seating-floor";
import { chairZoneId } from "../../lib/seating-seats";

/** What a chair shows: nobody, the reply of the guest in it, or a guest who
 *  would sit there (`preview`). */
export type ChairState =
  | "empty"
  | "attending"
  | "none"
  | "maybe"
  | "declined"
  | "withdrawn"
  | "preview";

const STATE_OF_BADGE = {
  "Invite withdrawn": "withdrawn",
  Declined: "declined",
  Maybe: "maybe",
  "No reply": "none",
} as const satisfies Record<RsvpBadge, ChairState>;

/** The state of the chair `guest` sits in, or of an empty one. */
export function chairState(guest: SeatingGuest | null): ChairState {
  if (!guest) return "empty";
  const badge = rsvpBadge(guest);
  return badge ? STATE_OF_BADGE[badge] : "attending";
}

const GLYPH_OF = {
  empty: null,
  attending: null,
  none: null,
  maybe: "question",
  declined: "x",
  withdrawn: "ban",
  preview: "plus",
} as const satisfies Record<ChairState, ChairGlyphName | null>;

const MARK_RING = "stroke-[color-mix(in_oklab,var(--mark)_55%,var(--text))]";

/** Each chair state's paint. Strokes are drawn at screen width, whatever the scale. A chair
 *  with a mark is ringed in the edge of its reply's circle (`MARK_EDGE`). */
export const CHAIR_PAINT = {
  empty: { class: "fill-transparent stroke-brand-ink", stroke: 1.5, dash: "3 2.5" },
  attending: { class: "fill-brand stroke-brand-ink", stroke: 1, dash: undefined },
  none: { class: "fill-transparent stroke-text", stroke: 1.5, dash: undefined },
  maybe: {
    class: `fill-status-maybe text-status-maybe-ink [--mark:var(--status-maybe)] ${MARK_RING}`,
    stroke: 1,
    dash: undefined,
  },
  declined: {
    class: `fill-status-no text-status-no-ink [--mark:var(--status-no)] ${MARK_RING}`,
    stroke: 1,
    dash: undefined,
  },
  withdrawn: {
    class: `fill-status-no text-status-no-ink [--mark:var(--status-no)] ${MARK_RING}`,
    stroke: 1,
    dash: undefined,
  },
  preview: {
    class: "fill-brand-wash stroke-brand-ink text-brand-ink",
    stroke: 2.5,
    dash: undefined,
  },
} as const satisfies Record<
  ChairState,
  { class: string; stroke: number; dash: string | undefined }
>;

const pieces = (node: IconNode) =>
  node.map(([tag, attrs]) => ({ Piece: dynamic(() => tag), attrs }));

/** A glyph a chair can carry: a reply's, or the plus of a chair someone
 *  would take. */
export type ChairGlyphName = ReplyGlyph | "plus";

const GLYPH_PIECES = {
  x: pieces(REPLY_GLYPHS.x),
  ban: pieces(REPLY_GLYPHS.ban),
  question: pieces(REPLY_GLYPHS.question),
  plus: pieces(Plus),
} satisfies Record<ChairGlyphName, ReturnType<typeof pieces>>;

/** A chair's glyph, upright whatever the table's turn: 24 units drawn 36 cm
 *  across, its box centred on the chair, in the chair's ink. */
export function ChairGlyph(props: { glyph: ChairGlyphName; turn: number }): JSX.Element {
  return (
    <g
      transform={`rotate(${-props.turn}) scale(1.5) translate(-12 -12)`}
      fill="none"
      stroke="currentColor"
      stroke-width="3"
      stroke-linecap="round"
      stroke-linejoin="round"
      data-glyph={props.glyph}
    >
      <For each={GLYPH_PIECES[props.glyph]}>
        {(piece) => {
          const Piece = piece.Piece;
          return <Piece {...piece.attrs} />;
        }}
      </For>
    </g>
  );
}

/** One chair, drawn at its table's centre before the table turns. */
export function ChairMark(props: {
  state: ChairState;
  turn: number;
  x?: number;
  y?: number;
}): JSX.Element {
  const paint = () => CHAIR_PAINT[props.state];
  return (
    <g transform={`translate(${props.x ?? 0} ${props.y ?? 0})`} data-chair={props.state}>
      <circle
        r={SEAT_R_CM}
        class={paint().class}
        stroke-width={paint().stroke}
        stroke-dasharray={paint().dash}
        vector-effect="non-scaling-stroke"
      />
      <Show when={GLYPH_OF[props.state]}>
        {(glyph) => (
          <g class={paint().class}>
            <ChairGlyph glyph={glyph()} turn={props.turn} />
          </g>
        )}
      </Show>
    </g>
  );
}

const KIND_WORD = { round: "round", long: "long", top: "top table" } as const;

const COUNT_WORDS: ReadonlyArray<[RsvpBadge, string]> = [
  ["Declined", "declined"],
  ["Maybe", "maybe"],
  ["No reply", "no reply"],
  ["Invite withdrawn", "invite withdrawn"],
];

/** A table's name for a screen reader: its name, its kind, how full it is,
 *  and how many of its guests have not said yes, by reply. */
export function tableLabel(table: SeatingTable, guests: readonly SeatingGuest[]): string {
  const parts = [table.name, KIND_WORD[table.kind], `${guests.length} of ${table.capacity} seated`];
  for (const [badge, word] of COUNT_WORDS) {
    const count = guests.filter((guest) => rsvpBadge(guest) === badge).length;
    if (count > 0) parts.push(`${count} ${word}`);
  }
  return parts.join(", ");
}

/** A chair button's name for a screen reader: "Seat 3, Ada Alpha, Declined",
 *  or "Seat 3, empty". Attending says no reply word. */
export function chairButtonLabel(seat: number, guest: SeatingGuest | null): string {
  if (!guest) return `Seat ${seat + 1}, empty`;
  const badge = rsvpBadge(guest);
  return [`Seat ${seat + 1}`, guestName(guest), ...(badge ? [badge] : [])].join(", ");
}

function grown(local: Local, by: number): Local {
  if ("r" in local) return { r: local.r + by };
  return { x0: local.x0 - by, x1: local.x1 + by, y0: local.y0 - by, y1: local.y1 + by };
}

const radiusOf = (local: Local): number | null => ("r" in local ? local.r : null);
const boxOf = (local: Local) => ("r" in local ? null : local);

function Outline(props: {
  local: Local;
  corner: number;
  class: string;
  width: number;
  dash?: string;
  fill?: string;
}) {
  return (
    <Show
      when={radiusOf(props.local)}
      fallback={
        <Show when={boxOf(props.local)}>
          {(box) => (
            <rect
              x={box().x0}
              y={box().y0}
              width={box().x1 - box().x0}
              height={box().y1 - box().y0}
              rx={props.corner}
              class={props.class}
              fill={props.fill}
              stroke-width={props.width}
              stroke-dasharray={props.dash}
              vector-effect="non-scaling-stroke"
            />
          )}
        </Show>
      }
    >
      {(radius) => (
        <circle
          r={radius()}
          class={props.class}
          fill={props.fill}
          stroke-width={props.width}
          stroke-dasharray={props.dash}
          vector-effect="non-scaling-stroke"
        />
      )}
    </Show>
  );
}

interface FloorTableProps {
  /** The table's id, the same for as long as it is drawn: its drop zone's name. */
  id: string;
  table: SeatingTable;
  at: { x: number; y: number };
  guests: readonly SeatingGuest[];
  /** Pixels a centimetre. */
  scale: number;
  selected: boolean;
  /** A font size in centimetres, raised to the smallest the floor may draw. */
  font: (cm: number) => number;
  /** How wide `text` is drawn in the table name's face at `sizeCm`, in centimetres. */
  measure: (text: string, sizeCm: number) => number;
  onToggle: (how: PressKind) => void;
  onHover: (on: boolean) => void;
  /** Set in Arrange room: the table can be dragged and moved by key. */
  arrange?: ArrangeLook;
  /** Set for an editor in Seat guests: chairs take a press, a drop and,
   *  on the selected table, focus. */
  seat?: TableSeat;
}

/** How a party fits a table while one is picked or dragged: the words under
 *  its name, or `null` when it cannot hold them (the table dims). */
export interface TableFit {
  words: string;
  together: boolean;
  size: number;
}

/** What a press came from. A touch previews first (DESIGN.md §Seat guests). */
export type PressKind = "pointer" | "touch" | "keyboard";

/** Seating guests at one table on the floor. Built once per table, each
 *  part read through its accessor, so a change re-runs only the tables whose
 *  answer it changes. */
export interface TableSeat {
  /** The chairs someone would take, each with the first name shown. */
  preview: () => ReadonlyMap<number, string> | null;
  /** Under a dragged or aimed guest or party. */
  lit: () => boolean;
  /** `undefined` while no party is picked; `null` when it does not fit. */
  fit: () => TableFit | null | undefined;
  /** How many the picked party seats, for the label of a table too small. */
  partySize: () => number;
  /** The chairs are buttons in the tab order: the table is selected. */
  focusable: () => boolean;
  /** The chair that holds the table's one tab stop among its chairs. */
  active: () => number;
  /** The chair whose menu is open, ringed in gold. */
  open: () => number | null;
  onChair: (seat: number, how: PressKind, el: Element) => void;
  /** The pointer is over a chair (a number), the table's top (`null`), or
   *  has left the table (`undefined`). */
  onAim: (seat: number | null | undefined) => void;
  onChairFocus: (seat: number) => void;
  /** Escape from a chair: back to the table. */
  onLeaveChairs: () => void;
}

/** How an item looks while the room is arranged. */
export interface ArrangeLook {
  /** Its worst spacing problem, drawn as its footprint's outline. */
  flag: "clash" | "walkway" | null;
  /** The hatch's spacing in centimetres: 9px at the floor's scale. */
  hatchStep: number;
  /** Its turn, which the hatch takes back so it lies at 45° on the floor. */
  rotation: number;
  /** Its place as a CSS transform, which can transition. */
  transform: string;
  /** Sliding to where it was dropped or put back. */
  settling: boolean;
}

/** The 12% wash under a clash's hatch. */
export const HATCH_FILL = "fill-[color-mix(in_oklab,var(--floor-flag)_12%,transparent)]";

/** An item's footprint outline in Arrange room, or nothing: a clash is
 *  hatched inside a solid line, a walkway problem dashed 6/4, and a selected
 *  item with neither a faint dashed 4/3 line. The hatch is the item's own,
 *  turned against the item so every clash on the floor hatches at 45°. */
export function FootprintOutline(props: {
  local: Local;
  corner: number;
  look: ArrangeLook;
  selected: boolean;
}): JSX.Element {
  const hatch = createUniqueId();
  const step = () => props.look.hatchStep;
  const paint = () => {
    if (props.look.flag === "clash") {
      return { class: "stroke-(--floor-flag)", fill: `url(#${hatch})`, dash: undefined };
    }
    if (props.look.flag === "walkway") {
      return { class: "stroke-(--floor-flag) fill-none", fill: undefined, dash: "6 4" };
    }
    if (props.selected)
      return { class: "stroke-text-faint fill-none", fill: undefined, dash: "4 3" };
    return null;
  };
  return (
    <Show when={paint()}>
      {(look) => (
        <g class="pointer-events-none" data-footprint={props.look.flag ?? "selected"}>
          <Show when={props.look.flag === "clash"}>
            <defs>
              <pattern
                id={hatch}
                width={step()}
                height={step()}
                patternUnits="userSpaceOnUse"
                patternTransform={`rotate(${45 - props.look.rotation})`}
              >
                <rect width={step()} height={step()} class={HATCH_FILL} />
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2={step()}
                  class="stroke-(--floor-flag)"
                  stroke-width={step() * (2.4 / 9)}
                />
              </pattern>
            </defs>
          </Show>
          <Outline
            local={props.local}
            corner={props.corner}
            width={1.5}
            class={look().class}
            fill={look().fill}
            dash={look().dash}
          />
        </g>
      )}
    </Show>
  );
}

/** What a screen reader hears after an item's name in Arrange room. */
export const ARRANGE_HINT = "Drag, or use arrow keys to move; R turns.";

const TABLE_NAME_CM = 34;

/**
 * One table on the floor: a button that selects it, its top, and its chairs
 * drawn beside it as a sibling group, so a chair can be a button of its own.
 * A table is the only thing on the floor in the tab order; on the selected
 * table in Seat guests its chairs hold one stop more, moved by the arrows
 * (roving). Its ring goes round its chairs. Its guests' first names are
 * `FloorNames`, drawn above every table.
 *
 * In Seat guests for an editor the top and each chair are drop zones for a
 * dragged guest (`table id`, `chair:<table>:<seat>`); while a party is picked
 * the top says whether it fits ("fits 2", "2 free, apart") or the table dims.
 */
export default function FloorTable(props: FloorTableProps): JSX.Element {
  const body = createMemo(() => tableBody(props.table));
  const chairs = createMemo(() => chairPositions(props.table));
  const sitting = createMemo(() => chairsOf(props.table.capacity, props.guests));
  const turn = () => props.table.rotation;
  const ring = () => grown(drawnLocal(props.table), 3 / props.scale);
  const nameSize = () => props.font(TABLE_NAME_CM);
  const nameTurn = createMemo(() => {
    const top = body();
    if (top.round) return 0;
    const long = top.w >= top.h ? turn() : turn() + 90;
    const upright = ((long % 180) + 180) % 180;
    return upright > 90 ? upright - 180 : upright;
  });
  const name = createMemo(() => {
    const size = nameSize();
    const room = nameRoom(body(), turn() - nameTurn(), size * NAME_BAND_EM) - size * NAME_HALO_EM;
    return fitName(props.table.name, room, (text) => props.measure(text, size));
  });
  const fit = createMemo(() => props.seat?.fit());
  const dimmed = () => fit() === null;
  const lit = () => props.seat?.lit() === true;
  const tag = createMemo(() => {
    const words = fit()?.words;
    if (!words) return null;
    const size = props.font(NAME_LABEL_CM);
    const reach = nameSize() * 0.62 + size * (NAME_BAND_EM / 2);
    const room = nameRoom(body(), turn() - nameTurn(), 2 * reach) - size * NAME_HALO_EM;
    return fitName(words, room, (text) => props.measure(text, size)) || null;
  });
  const label = () => {
    const base = tableLabel(props.table, props.guests);
    const party = fit();
    if (props.arrange) return `${base}. ${ARRANGE_HINT}`;
    if (party === null) return `${base}, cannot seat ${props.seat?.partySize() ?? 0} together`;
    return party ? `${base}, ${party.words}` : base;
  };
  const place = () => `translate(${props.at.x} ${props.at.y}) rotate(${turn()})`;
  const moved = () => (props.arrange ? { transform: props.arrange.transform } : undefined);

  const onKeyDown: JSX.EventHandler<SVGGElement, KeyboardEvent> = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    props.onToggle("keyboard");
  };

  const zones = Boolean(useDragDropContext());
  const topZone = zones
    ? createDroppable(props.id, { enabled: () => props.seat !== undefined })
    : null;
  let chairGroup: SVGGElement | undefined;
  let top: SVGGElement | undefined;
  let seen: boolean | null = null;
  const onScreen = () => {
    if (seen !== null) return seen;
    const rect = top?.getBoundingClientRect();
    seen =
      rect !== undefined &&
      rect.bottom >= 0 &&
      rect.right >= 0 &&
      rect.top <= innerHeight &&
      rect.left <= innerWidth;
    queueMicrotask(() => {
      seen = null;
    });
    return seen;
  };

  const focusChair = (seat: number) =>
    chairGroup?.querySelector<SVGGElement>(`[data-seat="${seat}"]`)?.focus({ preventScroll: true });

  const onChairKey = (seat: number, el: Element, event: KeyboardEvent) => {
    const seatProps = props.seat;
    if (!seatProps) return;
    const n = props.table.capacity;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const next = (((seat + step) % n) + n) % n;
      seatProps.onChairFocus(next);
      focusChair(next);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      seatProps.onChair(seat, "keyboard", el);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      seatProps.onLeaveChairs();
    }
  };

  return (
    <>
      <g
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- SVG has no `<button>`; a table is a `<g>` in the drawing
        role="button"
        tabindex="0"
        aria-pressed={props.selected ? "true" : "false"}
        aria-label={label()}
        data-table={props.table.id}
        data-item={props.table.id}
        data-settling={props.arrange?.settling ? "" : undefined}
        data-lit={lit() ? "" : undefined}
        data-fits={fit()?.together ? String(fit()!.size) : undefined}
        data-dimmed={dimmed() ? "" : undefined}
        ref={(el) => {
          top = el;
          topZone?.ref(el);
        }}
        opacity={dimmed() ? 0.5 : undefined}
        class={[
          "group/table outline-none",
          props.arrange ? "cursor-grab touch-none" : "cursor-pointer",
        ].join(" ")}
        transform={place()}
        style={moved()}
        onClick={(event) => props.onToggle(pressOf(event))}
        onKeyDown={onKeyDown}
        onPointerEnter={() => {
          props.onHover(true);
          props.seat?.onAim(null);
        }}
        onPointerLeave={() => {
          props.onHover(false);
          props.seat?.onAim(undefined);
        }}
      >
        <Show when={props.arrange}>
          {(look) => (
            <FootprintOutline
              local={tableLocal(props.table)}
              corner={10}
              look={look()}
              selected={props.selected}
            />
          )}
        </Show>
        <Outline
          local={ring()}
          corner={8 / props.scale}
          width={2}
          class="stroke-focus invisible fill-none group-focus-visible/table:visible"
        />
        <Outline
          local={bodyBox(body())}
          corner={8}
          width={props.selected && !lit() ? 2 : 1}
          class={[
            "fill-surface-raised",
            lit() ? "stroke-none" : props.selected ? "stroke-gold-ink" : "stroke-border-strong",
          ].join(" ")}
        />
        <Show when={lit()}>
          <Outline
            local={bodyBox(body())}
            corner={8}
            width={3}
            class="fill-brand-wash stroke-brand-ink"
          />
        </Show>
        <Show when={name()}>
          {(shown) => (
            <g transform={`rotate(${nameTurn() - turn()})`} class="pointer-events-none">
              <text
                class={[
                  "fill-text font-body font-semibold [paint-order:stroke]",
                  lit() ? "stroke-none" : "stroke-surface-raised",
                ].join(" ")}
                text-anchor="middle"
                dominant-baseline="central"
                y={tag() ? -nameSize() * 0.38 : 0}
                font-size={String(nameSize())}
                stroke-width={nameSize() * NAME_HALO_EM}
                stroke-linejoin="round"
                data-table-name
              >
                {shown()}
              </text>
              <Show when={tag()}>
                {(words) => (
                  <text
                    class={[
                      "font-body font-medium [paint-order:stroke]",
                      fit()?.together ? "fill-brand-ink" : "fill-text-muted",
                      lit() ? "stroke-none" : "stroke-surface-raised",
                    ].join(" ")}
                    text-anchor="middle"
                    dominant-baseline="central"
                    y={nameSize() * 0.62}
                    font-size={String(props.font(NAME_LABEL_CM))}
                    stroke-width={props.font(NAME_LABEL_CM) * NAME_HALO_EM}
                    stroke-linejoin="round"
                    aria-hidden="true"
                    data-fits-tag
                  >
                    {words()}
                  </text>
                )}
              </Show>
            </g>
          )}
        </Show>
      </g>
      <g
        ref={chairGroup}
        data-chairs={props.table.id}
        data-settling={props.arrange?.settling ? "" : undefined}
        data-dimmed={dimmed() ? "" : undefined}
        opacity={dimmed() ? 0.5 : undefined}
        transform={place()}
        style={moved()}
        class={props.seat ? "cursor-pointer" : "pointer-events-none"}
        onPointerEnter={() => props.onHover(true)}
        onPointerLeave={() => {
          props.onHover(false);
          props.seat?.onAim(undefined);
        }}
      >
        <For each={chairs()} keyed={false}>
          {(chair, seat) => (
            <ChairSpot
              tableId={props.id}
              seat={seat}
              chair={chair()}
              guest={sitting()[seat] ?? null}
              turn={turn()}
              scale={props.scale}
              zones={zones}
              look={props.seat}
              onScreen={onScreen}
              onKey={onChairKey}
            />
          )}
        </For>
      </g>
    </>
  );
}

const pressOf = (event: MouseEvent): PressKind =>
  event.detail === 0
    ? "keyboard"
    : (event as PointerEvent).pointerType === "touch"
      ? "touch"
      : "pointer";

function ChairSpot(props: {
  tableId: string;
  seat: number;
  chair: Chair;
  guest: SeatingGuest | null;
  turn: number;
  scale: number;
  zones: boolean;
  look: TableSeat | undefined;
  onScreen: () => boolean;
  onKey: (seat: number, el: Element, event: KeyboardEvent) => void;
}): JSX.Element {
  const zone = props.zones
    ? createDroppable(chairZoneId(props.tableId, props.seat), {
        enabled: () => props.look !== undefined && props.onScreen(),
      })
    : null;
  const previewName = () => props.look?.preview()?.get(props.seat);
  const state = (): ChairState =>
    previewName() !== undefined ? "preview" : chairState(props.guest);
  const button = () => props.look?.focusable() === true;
  const open = () => props.look?.open() === props.seat;
  const ringR = () => SEAT_R_CM + 3 / props.scale;
  return (
    <g
      ref={(el) => zone?.ref(el)}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- SVG has no `<button>`; a chair is a `<g>` in the drawing
      role={button() ? "button" : undefined}
      tabindex={button() ? (props.look?.active() === props.seat ? "0" : "-1") : undefined}
      aria-label={button() ? chairButtonLabel(props.seat, props.guest) : undefined}
      aria-haspopup={button() ? "dialog" : undefined}
      aria-expanded={button() ? (open() ? "true" : "false") : undefined}
      data-seat={props.seat}
      data-preview={state() === "preview" ? "" : undefined}
      class="group/chair outline-none"
      transform={`translate(${props.chair.x} ${props.chair.y})`}
      onClick={(event) => {
        const look = props.look;
        if (!look) return;
        event.stopPropagation();
        look.onChair(props.seat, pressOf(event), event.currentTarget);
      }}
      onKeyDown={(event) => props.onKey(props.seat, event.currentTarget, event)}
      onFocus={() => props.look?.onChairFocus(props.seat)}
      onPointerEnter={() => props.look?.onAim(props.seat)}
    >
      <ChairMark state={state()} turn={props.turn} />
      <Show when={open()}>
        <circle
          r={ringR()}
          class="stroke-gold-ink fill-none"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
          data-chair-open
        />
      </Show>
      <circle
        r={ringR()}
        class="stroke-focus invisible fill-none group-focus-visible/chair:visible"
        stroke-width="2"
        vector-effect="non-scaling-stroke"
        data-chair-focus
      />
    </g>
  );
}

/**
 * A table's guests' first names, each beside its chair, placed as the table
 * is. Drawn after every table, so a neighbour's chairs never cover them; the
 * table's own name says who sits there in words.
 */
export function FloorNames(props: {
  table: SeatingTable;
  at: { x: number; y: number };
  guests: readonly SeatingGuest[];
  font: (cm: number) => number;
  /** Whether to name who sits there now; a preview's names show either way. */
  sitters?: boolean;
  /** The chairs someone would take, and the first name each would show. */
  preview?: ReadonlyMap<number, string> | null;
}): JSX.Element {
  const round = createMemo(() => tableBody(props.table).round);
  const chairs = createMemo(() => chairPositions(props.table));
  const sitting = createMemo(() => chairsOf(props.table.capacity, props.guests));
  const turn = () => props.table.rotation;
  const shown = (seat: number): { name: string; incoming: boolean } | null => {
    const incoming = props.preview?.get(seat);
    if (incoming !== undefined) return { name: shorten(incoming, FIRST_NAME_MOST), incoming: true };
    const guest = props.sitters === false ? null : sitting()[seat];
    return guest ? { name: shorten(guest.firstName, FIRST_NAME_MOST), incoming: false } : null;
  };
  return (
    <g
      class="pointer-events-none"
      aria-hidden="true"
      data-names={props.table.id}
      transform={`translate(${props.at.x} ${props.at.y}) rotate(${turn()})`}
    >
      <For each={chairs()}>
        {(chair, index) => (
          <Show when={shown(index())}>
            {(label) => (
              <NameLabel
                chair={chair}
                round={round()}
                turn={turn()}
                size={props.font(NAME_LABEL_CM)}
                name={label().name}
                incoming={label().incoming}
              />
            )}
          </Show>
        )}
      </For>
    </g>
  );
}

function bodyBox(body: ReturnType<typeof tableBody>): Local {
  if (body.round) return { r: body.r };
  return { x0: -body.w / 2, x1: body.w / 2, y0: -body.h / 2, y1: body.h / 2 };
}

function NameLabel(props: {
  chair: Chair;
  round: boolean;
  turn: number;
  size: number;
  name: string;
  incoming?: boolean;
}): JSX.Element {
  const spot = () => nameSpot(props.chair, props.round, props.turn, props.size);
  return (
    <g transform={`translate(${spot().x} ${spot().y}) rotate(${spot().angle})`}>
      <text
        class={[
          "stroke-surface-sunk font-body [paint-order:stroke]",
          props.incoming ? "fill-brand-ink font-semibold" : "fill-text font-medium",
        ].join(" ")}
        text-anchor={spot().anchor}
        dominant-baseline="central"
        font-size={String(props.size)}
        stroke-width={props.size * NAME_HALO_EM}
        stroke-linejoin="round"
        data-name-label={props.incoming ? "incoming" : ""}
      >
        {props.name}
      </text>
    </g>
  );
}
