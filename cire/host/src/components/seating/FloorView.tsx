import { cardClass } from "@cire/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";

import type {
  SeatingFeature,
  SeatingGuest,
  SeatingRoom,
  SeatingTable,
} from "../../lib/seating-api";
import {
  autoLayout,
  chairsOf,
  drawnLocal,
  featureLocal,
  FIRST_NAME_MOST,
  flagLines,
  floorBox,
  floorScale,
  footprint,
  graphemes,
  HEIGHT_CAP_PX,
  HEIGHT_CAP_SHARE,
  joinBox,
  LABEL_MIN_PX,
  NAME_LABEL_CM,
  nameReach,
  roomSize,
  shorten,
  spacingFlags,
} from "../../lib/seating-floor";
import FloorFeature from "./FloorFeature";
import FloorPanel from "./FloorPanel";
import FloorTable, { ChairMark, type ChairState, chairState, FloorNames } from "./FloorTable";

interface FloorViewProps {
  /** Changes with the event or the plan on screen; a change clears the selection. */
  planKey: string;
  planName: string;
  room: SeatingRoom;
  /** In table order. */
  tables: readonly SeatingTable[];
  guestsAt: ReadonlyMap<string, SeatingGuest[]>;
  features: readonly SeatingFeature[];
}

const NOBODY: SeatingGuest[] = [];

const LEGEND: ReadonlyArray<[ChairState, string]> = [
  ["empty", "Empty chair"],
  ["attending", "Attending"],
  ["none", "No reply"],
  ["maybe", "Maybe"],
  ["declined", "Declined"],
  ["withdrawn", "Invite withdrawn"],
];

const metres = (cm: number) => `${Number((cm / 100).toFixed(2))} m`;

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

let ruler: CanvasRenderingContext2D | null | undefined;

function textWidth(text: string, sizeCm: number, family: string): number {
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) return graphemes(text).length * sizeCm * 0.6;
  ruler.font = `600 ${sizeCm}px ${family}`;
  return ruler.measureText(text).width;
}

function heightCap(box: HTMLElement): number {
  const max = Number.parseFloat(getComputedStyle(box).maxHeight);
  if (Number.isFinite(max) && max > 0) return max;
  return Math.min(HEIGHT_CAP_SHARE * window.innerHeight, HEIGHT_CAP_PX);
}

/**
 * The plan drawn as a room, read-only: every table at its stored place, or
 * where it fits when it has none, each chair marked by its guest's reply, the
 * room's features, and its spacing problems in words. A table is a button: it
 * selects the table, shows its guests' first names beside their chairs, and
 * lists them in full under the floor.
 *
 * The drawing is in centimetres and scaled to the panel's width, within a
 * height cap. A real room, or any room on a phone's narrow panel, stops
 * shrinking at 30 px a metre and scrolls in its own box instead; a ratio room
 * on a wider panel always fits. Nothing is drawn until the box has a width.
 */
export default function FloorView(props: FloorViewProps): JSX.Element {
  const [selected, setSelected] = createSignal<string | null>(null);
  const [hovered, setHovered] = createSignal<string | null>(null);
  createEffect(
    () => props.planKey,
    () => {
      setSelected(null);
      setHovered(null);
    },
  );

  const structure = createMemo(() =>
    JSON.stringify([
      props.room,
      props.tables.map((t) => [
        t.id,
        t.name,
        t.kind,
        t.capacity,
        t.seatsA,
        t.xCm,
        t.yCm,
        t.rotation,
        t.sortOrder,
      ]),
      props.features.map((f) => [
        f.id,
        f.name,
        f.kind,
        f.xCm,
        f.yCm,
        f.rotation,
        f.widthCm,
        f.lengthCm,
      ]),
    ]),
  );

  const drawing = createMemo(() => {
    structure();
    return untrack(() => {
      const room = roomSize(props.room);
      const layout = autoLayout(room, props.tables, props.features);
      const flags = spacingFlags(room, props.tables, props.features);
      const outlines = [
        ...props.tables.map((table) => {
          const at = layout.at.get(table.id) ?? { x: room.w / 2, y: room.h / 2 };
          return footprint(drawnLocal(table), { ...at, rotation: table.rotation });
        }),
        ...props.features.map((feature) =>
          footprint(featureLocal(feature), {
            x: feature.xCm,
            y: feature.yCm,
            rotation: feature.rotation,
          }),
        ),
      ];
      return {
        room,
        layout,
        flags: flagLines(flags),
        flagCount: flags.length,
        box: floorBox(room, outlines),
      };
    });
  });

  const [width, setWidth] = createSignal(0);
  const [cap, setCap] = createSignal<number>(HEIGHT_CAP_PX);
  let frame: HTMLDivElement | undefined;
  onSettled(() => {
    if (!frame) return;
    const measure = (next: number) => {
      setWidth(next);
      if (frame) setCap(heightCap(frame));
    };
    measure(frame.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measure(entry.contentRect.width);
    });
    observer.observe(frame);
    const onResize = () => {
      if (frame) measure(frame.clientWidth);
    };
    window.addEventListener("resize", onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
    };
  });

  const [typeset, setTypeset] = createSignal(0);
  onSettled(() => {
    const fonts = document.fonts as FontFaceSet | undefined;
    if (!fonts) return;
    const again = () => setTypeset((count) => count + 1);
    fonts.addEventListener("loadingdone", again);
    void fonts.ready.then(again);
    return () => fonts.removeEventListener("loadingdone", again);
  });
  const family = createMemo(() => {
    typeset();
    return getComputedStyle(document.body).fontFamily;
  });
  const measure = (text: string, sizeCm: number) => textWidth(text, sizeCm, family());

  const guestsOf = (id: string) => props.guestsAt.get(id) ?? NOBODY;
  const placeOf = (id: string) =>
    drawing().layout.at.get(id) ?? { x: drawing().room.w / 2, y: drawing().room.h / 2 };
  const floor = createMemo(() => {
    const { box: base, room } = drawing();
    const seated = props.tables.map((table) => ({
      table,
      at: placeOf(table.id),
      names: chairsOf(table.capacity, guestsOf(table.id)).map((guest) =>
        guest ? shorten(guest.firstName, FIRST_NAME_MOST) : null,
      ),
    }));
    const unit = new Map<string, number>();
    const wide = (text: string, sizeCm: number) => {
      let known = unit.get(text);
      if (known === undefined) {
        known = measure(text, 100) / 100;
        unit.set(text, known);
      }
      return known * sizeCm;
    };
    let box = base;
    for (let pass = 0; pass < 8; pass += 1) {
      const perCm = floorScale(width(), cap(), box, room);
      if (perCm === null) return box;
      const size = Math.max(NAME_LABEL_CM, LABEL_MIN_PX / perCm);
      const next = seated.reduce((grown, each) => {
        const reach = nameReach(each.table, each.at, each.names, size, (text) => wide(text, size));
        return reach ? joinBox(grown, reach) : grown;
      }, base);
      const moved =
        Math.abs(next.x0 - box.x0) +
        Math.abs(next.x1 - box.x1) +
        Math.abs(next.y0 - box.y0) +
        Math.abs(next.y1 - box.y1);
      box = next;
      if (moved < 0.5) break;
    }
    return box;
  });
  const scale = createMemo(() => floorScale(width(), cap(), floor(), drawing().room));
  const named = createMemo(() =>
    props.tables.filter((table) => table.id === selected() || table.id === hovered()),
  );
  const selectedTable = createMemo(() => {
    const id = selected();
    return id === null ? null : (props.tables.find((t) => t.id === id) ?? null);
  });

  const shown = createMemo(() => {
    const states = new Set<ChairState>();
    for (const table of props.tables) {
      for (const guest of chairsOf(table.capacity, guestsOf(table.id))) {
        states.add(chairState(guest));
      }
    }
    return LEGEND.filter(([state]) => states.has(state));
  });

  const roomLine = () => {
    const room = drawing().room;
    return room.real
      ? `${metres(room.w)} × ${metres(room.h)} room`
      : `${room.ratio[0]} : ${room.ratio[1]} room · not to scale`;
  };
  const unplaced = () => drawing().layout.auto.size - drawing().layout.noSpot.length;
  const noSpot = () => drawing().layout.noSpot.length;

  const toggle = (id: string) => setSelected((now) => (now === id ? null : id));

  const onKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent> = (event) => {
    if (event.key === "Escape" && selected() !== null) {
      event.preventDefault();
      setSelected(null);
    }
  };

  return (
    <div class="flex min-w-0 flex-col gap-4" onKeyDown={onKeyDown} data-floor>
      <div class={cardClass({ padding: "sm" })}>
        <p class="font-body text-text-muted text-ui-sm" data-room-line>
          {roomLine()}
        </p>
        <div
          ref={frame}
          class="[scrollbar-gutter:stable] overflow-auto overscroll-contain"
          style={{ "max-height": `min(${HEIGHT_CAP_SHARE * 100}svh, ${HEIGHT_CAP_PX}px)` }}
          data-floor-frame
        >
          <Show when={scale()}>
            {(pxPerCm) => {
              const box = () => floor();
              const font = (cm: number) => Math.max(cm, LABEL_MIN_PX / pxPerCm());
              return (
                <svg
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an SVG root has no HTML grouping element; ARIA names the drawing
                  role="group"
                  aria-label={`Floor plan, ${props.planName}`}
                  class="mx-auto block max-w-none touch-pan-x touch-pan-y select-none"
                  width={(box().x1 - box().x0) * pxPerCm()}
                  height={(box().y1 - box().y0) * pxPerCm()}
                  viewBox={`${box().x0} ${box().y0} ${box().x1 - box().x0} ${box().y1 - box().y0}`}
                  data-scale={pxPerCm()}
                >
                  <rect
                    x="0"
                    y="0"
                    width={drawing().room.w}
                    height={drawing().room.h}
                    class="fill-surface-sunk stroke-border-strong"
                    stroke-width="2"
                    vector-effect="non-scaling-stroke"
                    data-room
                  />
                  <For each={props.features}>
                    {(feature) => <FloorFeature feature={feature} font={font} />}
                  </For>
                  <For each={props.tables}>
                    {(table) => (
                      <FloorTable
                        table={table}
                        at={placeOf(table.id)}
                        guests={guestsOf(table.id)}
                        scale={pxPerCm()}
                        selected={selected() === table.id}
                        font={font}
                        measure={measure}
                        onToggle={() => toggle(table.id)}
                        onHover={(on) =>
                          setHovered((now) => (on ? table.id : now === table.id ? null : now))
                        }
                      />
                    )}
                  </For>
                  <For each={named()}>
                    {(table) => (
                      <FloorNames
                        table={table}
                        at={placeOf(table.id)}
                        guests={guestsOf(table.id)}
                        font={font}
                      />
                    )}
                  </For>
                </svg>
              );
            }}
          </Show>
        </div>
        <Show when={shown().length > 0}>
          <ul
            class="font-body text-text-muted text-ui-xs flex flex-wrap gap-x-4 gap-y-1"
            aria-label="Chair key"
          >
            <For each={shown()}>
              {([state, word]) => (
                <li class="flex items-center gap-1.5">
                  <svg viewBox="-34 -34 68 68" class="size-4 shrink-0" aria-hidden="true">
                    <ChairMark state={state} turn={0} />
                  </svg>
                  {word}
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={unplaced() > 0}>
          <p class="font-body text-text-muted text-ui-sm" data-unplaced-line>
            {`${unplaced()} ${plural(unplaced(), "table is", "tables are")} not placed yet: shown where ${plural(unplaced(), "it fits", "they fit")}. List shows every table and who sits at it.`}
          </p>
        </Show>
        <Show when={noSpot() > 0}>
          <p class="font-body text-text-muted text-ui-sm" data-no-spot-line>
            {`${noSpot()} ${plural(noSpot(), "table has", "tables have")} no clear spot: shown in the middle.`}
          </p>
        </Show>
        <Show when={selected() === null}>
          <p class="font-body text-text-muted text-ui-sm">Choose a table to see who sits where.</p>
        </Show>
      </div>

      <Show when={drawing().flagCount > 0}>
        <Notice tone="warn" size="sm">
          <section class="flex flex-col gap-1" data-spacing-problems>
            <h3 class="font-medium" data-numeric>
              {`${drawing().flagCount} spacing ${plural(drawing().flagCount, "problem", "problems")}`}
            </h3>
            <ul class="flex flex-col gap-0.5">
              <For each={drawing().flags.lines}>{(line) => <li>{line}</li>}</For>
              <Show when={drawing().flags.more > 0}>
                <li data-numeric>{`and ${drawing().flags.more} more`}</li>
              </Show>
            </ul>
          </section>
        </Notice>
      </Show>

      <Show when={selectedTable()}>
        {(table) => <FloorPanel table={table()} guests={guestsOf(table().id)} />}
      </Show>
    </div>
  );
}
