import { dynamic, type JSX } from "@solidjs/web";
import type { IconNode } from "lucide";
import { createMemo, For, Show } from "solid-js";

import { REPLY_GLYPHS, type ReplyGlyph } from "../../lib/reply-glyph-paths";
import {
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
  fitName,
  type Local,
  nameRoom,
  SEAT_R_CM,
  shorten,
  tableBody,
} from "../../lib/seating-floor";

/** What a chair shows: nobody, or the reply of the guest in it. */
export type ChairState = "empty" | "attending" | "none" | "maybe" | "declined" | "withdrawn";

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
} as const satisfies Record<ChairState, ReplyGlyph | null>;

/** Each chair state's paint. Strokes are drawn at screen width, whatever the scale. */
export const CHAIR_PAINT = {
  empty: { class: "fill-transparent stroke-brand-ink", stroke: 1.5, dash: "3 2.5" },
  attending: { class: "fill-brand stroke-brand-ink", stroke: 1, dash: undefined },
  none: { class: "fill-transparent stroke-text", stroke: 1.5, dash: undefined },
  maybe: {
    class: "fill-status-maybe stroke-status-maybe-ink text-status-maybe-ink",
    stroke: 1,
    dash: undefined,
  },
  declined: {
    class: "fill-status-no stroke-status-no-ink text-status-no-ink",
    stroke: 1,
    dash: undefined,
  },
  withdrawn: {
    class: "fill-status-no stroke-status-no-ink text-status-no-ink",
    stroke: 1,
    dash: undefined,
  },
} as const satisfies Record<
  ChairState,
  { class: string; stroke: number; dash: string | undefined }
>;

const pieces = (node: IconNode) =>
  node.map(([tag, attrs]) => ({ Piece: dynamic(() => tag), attrs }));

const GLYPH_PIECES = {
  check: pieces(REPLY_GLYPHS.check),
  x: pieces(REPLY_GLYPHS.x),
  ban: pieces(REPLY_GLYPHS.ban),
  question: pieces(REPLY_GLYPHS.question),
} satisfies Record<ReplyGlyph, ReturnType<typeof pieces>>;

const INK_CENTRE = {
  check: [12, 12],
  x: [12, 12],
  ban: [12, 12],
  question: [12.4, 11.4],
} as const satisfies Record<ReplyGlyph, readonly [number, number]>;

/** A chair's glyph, upright whatever the table's turn: 24 units drawn 36 cm
 *  across, its ink centred on the chair, in the chair's ink. */
export function ChairGlyph(props: { glyph: ReplyGlyph; turn: number }): JSX.Element {
  const [cx, cy] = INK_CENTRE[props.glyph];
  return (
    <g
      transform={`rotate(${-props.turn}) scale(1.5) translate(${-cx} ${-cy})`}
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

function grown(local: Local, by: number): Local {
  if ("r" in local) return { r: local.r + by };
  return { x0: local.x0 - by, x1: local.x1 + by, y0: local.y0 - by, y1: local.y1 + by };
}

const radiusOf = (local: Local): number | null => ("r" in local ? local.r : null);
const boxOf = (local: Local) => ("r" in local ? null : local);

function Outline(props: { local: Local; corner: number; class: string; width: number }) {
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
              stroke-width={props.width}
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
          stroke-width={props.width}
          vector-effect="non-scaling-stroke"
        />
      )}
    </Show>
  );
}

interface FloorTableProps {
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
  onToggle: () => void;
  onHover: (on: boolean) => void;
}

const NAME_GAP_CM = 8;
const TABLE_NAME_CM = 34;
const HALO_EM = 0.28;
const NAME_BAND_EM = 1.2;

/**
 * One table on the floor: a button that selects it, its top and its chairs. A
 * table is the only thing on the floor that takes focus; its ring goes round
 * its chairs. Its guests' first names are `FloorNames`, drawn above every
 * table.
 */
export default function FloorTable(props: FloorTableProps): JSX.Element {
  const body = createMemo(() => tableBody(props.table));
  const chairs = createMemo(() => chairPositions(props.table));
  const sitting = createMemo(() => chairsOf(props.table.capacity, props.guests));
  const turn = () => props.table.rotation;
  const ring = () => grown(drawnLocal(props.table), 3 / props.scale);
  const nameSize = () => props.font(TABLE_NAME_CM);
  const name = createMemo(() => {
    const size = nameSize();
    const room = nameRoom(body(), turn(), size * NAME_BAND_EM) - size * HALO_EM;
    return fitName(props.table.name, room, (text) => props.measure(text, size));
  });

  const onKeyDown: JSX.EventHandler<SVGGElement, KeyboardEvent> = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    props.onToggle();
  };

  return (
    <g
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- SVG has no `<button>`; a table is a `<g>` in the drawing
      role="button"
      tabindex="0"
      aria-pressed={props.selected ? "true" : "false"}
      aria-label={tableLabel(props.table, props.guests)}
      data-table={props.table.id}
      class="group/table cursor-pointer outline-none"
      transform={`translate(${props.at.x} ${props.at.y}) rotate(${turn()})`}
      onClick={() => props.onToggle()}
      onKeyDown={onKeyDown}
      onPointerEnter={() => props.onHover(true)}
      onPointerLeave={() => props.onHover(false)}
    >
      <Outline
        local={ring()}
        corner={8 / props.scale}
        width={2}
        class="stroke-focus invisible fill-none group-focus-visible/table:visible"
      />
      <Outline
        local={bodyBox(body())}
        corner={8}
        width={props.selected ? 2 : 1}
        class={[
          "fill-surface-raised",
          props.selected ? "stroke-gold-ink" : "stroke-border-strong",
        ].join(" ")}
      />
      <For each={chairs()}>
        {(chair, index) => (
          <ChairMark
            state={chairState(sitting()[index()] ?? null)}
            turn={turn()}
            x={chair.x}
            y={chair.y}
          />
        )}
      </For>
      <Show when={name()}>
        {(shown) => (
          <g transform={`rotate(${-turn()})`} class="pointer-events-none">
            <text
              class="fill-text stroke-surface-raised font-body font-semibold [paint-order:stroke]"
              text-anchor="middle"
              dominant-baseline="central"
              font-size={String(nameSize())}
              stroke-width={nameSize() * HALO_EM}
              stroke-linejoin="round"
              data-table-name
            >
              {shown()}
            </text>
          </g>
        )}
      </Show>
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
}): JSX.Element {
  const round = createMemo(() => tableBody(props.table).round);
  const chairs = createMemo(() => chairPositions(props.table));
  const sitting = createMemo(() => chairsOf(props.table.capacity, props.guests));
  const turn = () => props.table.rotation;
  return (
    <g
      class="pointer-events-none"
      aria-hidden="true"
      data-names={props.table.id}
      transform={`translate(${props.at.x} ${props.at.y}) rotate(${turn()})`}
    >
      <For each={chairs()}>
        {(chair, index) => (
          <Show when={sitting()[index()]}>
            {(guest) => (
              <NameLabel
                chair={chair}
                round={round()}
                turn={turn()}
                size={props.font(24)}
                name={shorten(guest().firstName, 16)}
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

interface LabelPlacement {
  transform: string;
  anchor: "start" | "middle" | "end";
}

function NameLabel(props: {
  chair: Chair;
  round: boolean;
  turn: number;
  size: number;
  name: string;
}): JSX.Element {
  const out = SEAT_R_CM + NAME_GAP_CM;
  const x = () => props.chair.x + props.chair.nx * out;
  const y = () => props.chair.y + props.chair.ny * out;
  const screen = () => {
    const angle = (props.turn * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      x: props.chair.nx * cos - props.chair.ny * sin,
      y: props.chair.nx * sin + props.chair.ny * cos,
    };
  };
  const placement = (): LabelPlacement => {
    if (!props.round) {
      return {
        transform: `translate(${x()} ${y()}) rotate(-90)`,
        anchor: props.chair.ny < 0 ? "start" : "end",
      };
    }
    const way = screen();
    const anchor = way.x > 0.35 ? "start" : way.x < -0.35 ? "end" : "middle";
    const across = anchor === "middle" ? way.x * out : Math.sign(way.x) * out;
    const down = way.y * out + (anchor === "middle" ? way.y * props.size * 0.7 : 0);
    return {
      transform: `translate(${props.chair.x} ${props.chair.y}) rotate(${-props.turn}) translate(${across} ${down})`,
      anchor,
    };
  };
  return (
    <g transform={placement().transform}>
      <text
        class="fill-text stroke-surface-sunk font-body font-medium [paint-order:stroke]"
        text-anchor={placement().anchor}
        dominant-baseline="central"
        font-size={String(props.size)}
        stroke-width={props.size * HALO_EM}
        stroke-linejoin="round"
        data-name-label
      >
        {props.name}
      </text>
    </g>
  );
}
