import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { createSelected } from "@cire/ui/lib/selected";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createProjection,
  createSignal,
  createUniqueId,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { graphemes } from "../../lib/graphemes";
import {
  guestName,
  type SeatingChart,
  type SeatingFeature,
  type SeatingGuest,
  type SeatingRoom,
  type SeatingTable,
} from "../../lib/seating-api";
import {
  DRAG_START_PX,
  dragTo,
  layoutDiff,
  NUDGE_BIG_CM,
  NUDGE_CM,
  NUDGE_IDLE_MS,
  nudge,
  type Snapshot,
  TABLE_DEFAULT_CAPACITY,
  TURN_DEG,
  turn,
  undoKey,
} from "../../lib/seating-arrange";
import type { ArrangeController } from "../../lib/seating-arrange-controller";
import { arrangeableDevice, FINE_POINTER, NARROW_PANEL_PX } from "../../lib/seating-device";
import {
  autoLayout,
  chairsOf,
  drawnLocal,
  featureLocal,
  FIRST_NAME_MOST,
  flaggedIds,
  flagLines,
  floorBox,
  floorScale,
  footprint,
  HEIGHT_CAP_PX,
  HEIGHT_CAP_SHARE,
  joinBox,
  LABEL_MIN_PX,
  type Local,
  MARGIN_CM,
  NAME_LABEL_CM,
  nameReach,
  roomSize,
  shorten,
  spacingFlags,
} from "../../lib/seating-floor";
import { fitsWords, householdName } from "../../lib/seating-seats";
import ArrangeBar, { type AddKind } from "./ArrangeBar";
import ChairMenu, { type ChairMenuAt } from "./ChairMenu";
import FloorFeature from "./FloorFeature";
import FloorInspector, { type InspectorSelection } from "./FloorInspector";
import FloorPanel from "./FloorPanel";
import FloorTable, {
  type ArrangeLook,
  ChairMark,
  type ChairState,
  chairState,
  FloorNames,
  HATCH_FILL,
  type PressKind,
  type TableSeat,
} from "./FloorTable";
import type { SeatFloor } from "./seat-floor";

import "./floor-arrange.css";

/** What the floor is for at the moment: seating guests, or arranging the room. */
export type FloorMode = "seat" | "arrange";

/** What Arrange room needs from Seating: offered only to an editor, on a plan. */
export interface FloorArrange {
  mode: FloorMode;
  setMode: (mode: FloorMode) => void;
  controller: ArrangeController;
  /** Asks before a table goes, as List does. */
  deleteTable: (table: SeatingTable) => void;
  /** Renames a table or changes its chairs, as List does; not undoable. */
  saveTable: (table: SeatingTable, patch: { name: string; capacity: number }) => Promise<boolean>;
  /** Renames a feature; not undoable. */
  renameFeature: (feature: SeatingFeature, name: string) => void;
  /** Says a sentence in Seating's status line. */
  say: (text: string) => void;
  /** Hands Seating what to finish before its Undo or Redo runs: a nudge
   *  still waiting to save, a settle still sliding. */
  holdSteps: (finish: (() => void) | null) => void;
}

/** What Seat guests needs from Seating: offered only to an editor, on a plan. */
export interface FloorSeating {
  floor: SeatFloor;
  chart: SeatingChart;
}

interface FloorViewProps {
  /** Changes with the event or the plan on screen; a change clears the selection. */
  planKey: string;
  planName: string;
  room: SeatingRoom;
  /** In table order. */
  tables: readonly SeatingTable[];
  guestsAt: ReadonlyMap<string, SeatingGuest[]>;
  features: readonly SeatingFeature[];
  /** Set for an editor on a plan: the floor offers Arrange room. */
  arrange?: FloorArrange;
  /** Set for an editor on a plan: guests are seated on the floor. */
  seating?: FloorSeating;
}

interface Moving {
  id: string;
  x: number;
  y: number;
  rotation: number;
}

interface Drag {
  id: string;
  pointer: number;
  sx: number;
  sy: number;
  ox: number;
  oy: number;
  x: number;
  y: number;
  rotation: number;
  moved: boolean;
}

type ItemChange = Partial<{
  x: number;
  y: number;
  rotation: number;
  widthCm: number;
  lengthCm: number;
}>;

const NOBODY: SeatingGuest[] = [];

const LEGEND: ReadonlyArray<[ChairState, string]> = [
  ["empty", "Empty chair"],
  ["attending", "Attending"],
  ["none", "No reply"],
  ["maybe", "Maybe"],
  ["declined", "Declined"],
  ["withdrawn", "Invite withdrawn"],
  ["preview", "Where they would sit"],
];

const MODES: ReadonlyArray<{ value: FloorMode; label: string }> = [
  { value: "seat", label: "Seat guests" },
  { value: "arrange", label: "Arrange room" },
];

const ARROWS = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
} satisfies Record<string, readonly [number, number]>;

const metres = (cm: number) => `${Number((cm / 100).toFixed(2))} m`;

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

const reach = (local: Local) =>
  "r" in local
    ? local.r
    : Math.hypot(
        Math.max(Math.abs(local.x0), Math.abs(local.x1)),
        Math.max(Math.abs(local.y0), Math.abs(local.y1)),
      );

const liftLast = (ids: string[], up: string | null) =>
  up && ids.includes(up) ? [...ids.filter((id) => id !== up), up] : ids;

let ruler: CanvasRenderingContext2D | null | undefined;

function textWidth(text: string, sizeCm: number, family: string): number {
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) return graphemes(text).length * sizeCm * 0.6;
  ruler.font = `600 ${sizeCm}px ${family}`;
  return ruler.measureText(text).width;
}

function transitionMs(el: Element | null | undefined): number {
  if (!el) return 0;
  return Math.max(
    0,
    ...getComputedStyle(el)
      .transitionDuration.split(",")
      .map((d) => (d.trim().endsWith("ms") ? Number.parseFloat(d) : Number.parseFloat(d) * 1000))
      .filter(Number.isFinite),
  );
}

function heightCap(box: HTMLElement): number {
  const max = Number.parseFloat(getComputedStyle(box).maxHeight);
  if (Number.isFinite(max) && max > 0) return max;
  return Math.min(HEIGHT_CAP_SHARE * window.innerHeight, HEIGHT_CAP_PX);
}

/**
 * The plan drawn as a room: every table at its stored place, or where it fits
 * when it has none, each chair marked by its guest's reply, the room's
 * features, and its spacing problems in words. A table is a button: it
 * selects the table, shows its guests' first names beside their chairs, and
 * lists them in full under the floor.
 *
 * An editor on a device that can arrange (a fine pointer, or a screen wider
 * than a phone's, whatever the zoom) also gets Arrange room: tables and features are dragged, nudged and turned, added and
 * removed, spacing problems are outlined on the floor, and a card under it
 * changes the chosen item or, with none chosen, the room. Every change goes
 * through the arrange controller, which draws it at once, saves it and keeps
 * it for undo.
 *
 * The drawing is in centimetres and scaled to the panel's width, within a
 * height cap. A real room, or any room on a phone's narrow panel, stops
 * shrinking at 30 px a metre and scrolls in its own box instead; a ratio room
 * on a wider panel always fits. While arranging, the box is fixed by the room
 * and the largest table, so a drop never rescales the floor. Nothing is drawn
 * until the box has a width.
 */
export default function FloorView(props: FloorViewProps): JSX.Element {
  const [selected, setSelected] = createSignal<string | null>(null);
  const [hovered, setHovered] = createSignal<string | null>(null);
  const [moving, setMoving] = createSignal<Moving | null>(null);
  const [lifted, setLifted] = createSignal<string | null>(null);
  const [settling, setSettling] = createSignal<string | null>(null);
  const isMoving = createSelected(() => moving()?.id ?? null);
  const isSettling = createSelected(settling);
  const [arriving, setArriving] = createSignal<ReadonlySet<string>>(new Set());
  const [dragging, setDragging] = createSignal(false);
  let shownKey: string | undefined;
  createEffect(
    () => props.planKey,
    (key) => {
      if (key === shownKey) return;
      shownKey = key;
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
      return { room, layout, flags, box: floorBox(room, outlines) };
    });
  });

  const [width, setWidth] = createSignal(0);
  const [cap, setCap] = createSignal<number>(HEIGHT_CAP_PX);
  let frame: HTMLDivElement | undefined;
  let svg: SVGSVGElement | undefined;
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

  const [device, setDevice] = createSignal(arrangeableDevice());
  onSettled(() => {
    if (typeof matchMedia !== "function") return;
    const fine = matchMedia(FINE_POINTER);
    const read = () => setDevice(arrangeableDevice());
    fine.addEventListener("change", read);
    return () => fine.removeEventListener("change", read);
  });
  const canArrange = () => props.arrange !== undefined && device();
  const arranging = () => canArrange() && props.arrange?.mode === "arrange";
  createEffect(
    () => props.arrange?.mode === "arrange" && !device(),
    (phone) => {
      if (phone) props.arrange?.setMode("seat");
    },
  );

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

  const tableIds = createMemo(
    () =>
      liftLast(
        props.tables.map((t) => t.id),
        lifted(),
      ),
    { equals: sameIds },
  );
  const featureIds = createMemo(
    () =>
      liftLast(
        props.features.map((f) => f.id),
        lifted(),
      ),
    { equals: sameIds },
  );
  const tableById = createMemo(() => new Map(props.tables.map((t) => [t.id, t])));
  const featureById = createMemo(() => new Map(props.features.map((f) => [f.id, f])));

  const guestsOf = (id: string) => props.guestsAt.get(id) ?? NOBODY;
  const storedPlace = (id: string) =>
    drawing().layout.at.get(id) ?? { x: drawing().room.w / 2, y: drawing().room.h / 2 };
  const movingNow = (id: string) => (isMoving(id) ? moving() : null);
  const placeOf = (id: string) => {
    const now = movingNow(id);
    return now ? { x: now.x, y: now.y } : storedPlace(id);
  };
  const shownTable = (table: SeatingTable): SeatingTable => {
    const now = movingNow(table.id);
    return now ? { ...table, rotation: now.rotation } : table;
  };
  const shownFeature = (feature: SeatingFeature): SeatingFeature => {
    const now = movingNow(feature.id);
    return now ? { ...feature, xCm: now.x, yCm: now.y, rotation: now.rotation } : feature;
  };

  const floor = createMemo(() => {
    const { box: base, room } = drawing();
    const seated = props.tables.map((table) => ({
      table,
      at: storedPlace(table.id),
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
        const reached = nameReach(each.table, each.at, each.names, size, (text) =>
          wide(text, size),
        );
        return reached ? joinBox(grown, reached) : grown;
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

  const arrangeFrame = createMemo(() =>
    JSON.stringify([props.room, props.tables.map((t) => [t.id, t.kind, t.capacity, t.seatsA])]),
  );
  const arrangeBox = createMemo(() => {
    arrangeFrame();
    return untrack(() => {
      const room = roomSize(props.room);
      const largest = Math.max(0, ...props.tables.map((t) => reach(drawnLocal(t))));
      const out = MARGIN_CM + largest;
      return { x0: -out, y0: -out, x1: room.w + out, y1: room.h + out };
    });
  });

  const box = () => (arranging() ? arrangeBox() : floor());
  const scale = createMemo(() => floorScale(width(), cap(), box(), drawing().room));
  const hatchStep = () => 9 / (scale() ?? 1);
  const seatOn = () => (props.seating && !arranging() ? props.seating : null);
  const previewNow = createMemo(() => seatOn()?.floor.preview() ?? null);
  const named = createMemo(() => {
    if (arranging()) return [];
    const incoming = previewNow()?.tableId;
    return props.tables.filter(
      (table) => table.id === selected() || table.id === hovered() || table.id === incoming,
    );
  });
  const selectedTable = createMemo(() => {
    const id = selected();
    return id === null ? null : (tableById().get(id) ?? null);
  });
  const selection = createMemo((): InspectorSelection | null => {
    const id = selected();
    if (id === null) return null;
    const table = tableById().get(id);
    if (table) return { type: "table", table, seated: guestsOf(id).length };
    const feature = featureById().get(id);
    return feature ? { type: "feature", feature } : null;
  });

  const arrangeFlags = createMemo(() => {
    if (!arranging()) return [];
    const rest = drawing().flags;
    const now = moving();
    if (!now) return rest;
    const room = drawing().room;
    const at = dragTo({ x: now.x, y: now.y }, room);
    const tables = props.tables.map((t) =>
      now.id === t.id ? { ...t, xCm: at.x, yCm: at.y, rotation: now.rotation } : t,
    );
    const features = props.features.map((f) =>
      now.id === f.id ? { ...f, xCm: at.x, yCm: at.y, rotation: now.rotation } : f,
    );
    return [
      ...rest.filter((flag) => !flag.ids.includes(now.id)),
      ...spacingFlags(room, tables, features, now.id),
    ];
  });
  const flagOf = createProjection<Record<string, "clash" | "walkway">>((draft) => {
    const next = flaggedIds(arrangeFlags());
    for (const id of Object.keys(draft)) if (!next.has(id)) delete draft[id];
    for (const [id, kind] of next) if (draft[id] !== kind) draft[id] = kind;
  }, {});
  const shownFlags = createMemo(() => (arranging() ? arrangeFlags() : drawing().flags));
  const flagList = createMemo(() => flagLines(shownFlags()));

  const currentPlace = (id: string): Moving => {
    const now = movingNow(id);
    if (now) return now;
    const table = tableById().get(id);
    if (table) return { id, ...storedPlace(id), rotation: table.rotation };
    const feature = featureById().get(id);
    return {
      id,
      x: feature?.xCm ?? 0,
      y: feature?.yCm ?? 0,
      rotation: feature?.rotation ?? 0,
    };
  };

  const look = (id: string): ArrangeLook | undefined => {
    if (!arranging()) return undefined;
    const place = currentPlace(id);
    return {
      flag: flagOf[id] ?? null,
      hatchStep: hatchStep(),
      rotation: place.rotation,
      transform: `translate(${place.x}px, ${place.y}px) rotate(${place.rotation}deg)`,
      settling: isSettling(id),
    };
  };

  const seatedStates = createMemo(() => {
    const states = new Set<ChairState>();
    for (const table of props.tables) {
      for (const guest of chairsOf(table.capacity, guestsOf(table.id))) {
        states.add(chairState(guest));
      }
    }
    return states;
  });
  const previewing = createMemo(() => previewNow() !== null);
  const shown = createMemo(() => {
    const states = seatedStates();
    const preview = previewing();
    return LEGEND.filter(([state]) => states.has(state) || (preview && state === "preview"));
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

  const [menu, setMenu] = createSignal<ChairMenuAt | null>(null);
  const [activeChair, setActiveChair] = createSignal(0);
  createEffect(selected, () => {
    setActiveChair(0);
  });
  const planKey = createMemo(() => props.planKey);
  createEffect(planKey, () => {
    setMenu(null);
  });
  createEffect(arranging, (on) => {
    if (!on) return;
    setMenu(null);
    props.seating?.floor.cancelPick();
  });

  const chairEl = (tableId: string, seat: number) =>
    svg?.querySelector<SVGGElement>(
      `[data-chairs="${CSS.escape(tableId)}"] [data-seat="${seat}"]`,
    ) ?? null;

  const focusChair = (tableId: string, seat: number) => {
    setActiveChair(seat);
    flush();
    chairEl(tableId, seat)?.focus({ preventScroll: true });
  };

  createEffect(
    () => props.seating?.floor.ask() ?? null,
    (asked) => {
      if (!asked || menu()) return;
      const el = chairEl(asked.tableId, asked.seat);
      if (el) setMenu({ tableId: asked.tableId, seat: asked.seat, anchor: el });
    },
  );

  function chairPressed(tableId: string, seat: number, how: PressKind, el: Element) {
    const seating = seatOn();
    if (!seating) return;
    if (seating.floor.picked()) {
      void seating.floor.place({ tableId, seat }, how);
      return;
    }
    if (selected() !== tableId) setSelected(tableId);
    setActiveChair(seat);
    setMenu({ tableId, seat, anchor: el });
  }

  function tablePressed(id: string, how: PressKind) {
    const seating = seatOn();
    if (seating?.floor.picked() && how !== "keyboard") {
      void seating.floor.place({ tableId: id, seat: null }, how);
      return;
    }
    toggle(id);
    flush();
    if (how === "keyboard" && seating && untrack(selected) === id) focusChair(id, 0);
  }

  const aimAt = (tableId: string, seat: number | null | undefined) => {
    const seating = seatOn();
    if (!seating?.floor.picked()) return;
    if (seat === undefined) seating.floor.aim(null);
    else seating.floor.aim({ tableId, seat });
  };

  const isLit = createSelected(() => seatOn()?.floor.lit() ?? null);
  const isPreviewed = createSelected(() => previewNow()?.tableId ?? null);
  const isOpen = createSelected(() => menu()?.tableId ?? null);
  const isFocusable = createSelected(selected);
  const looks = new Map<string, TableSeat>();
  const lookOf = (id: string): TableSeat => {
    const known = looks.get(id);
    if (known) return known;
    const made: TableSeat = {
      preview: () => (isPreviewed(id) ? (previewNow()?.seats ?? null) : null),
      lit: () => isLit(id),
      fit: () => seatOn()?.floor.fitOf(id),
      partySize: () => seatOn()?.floor.party()?.size ?? 0,
      focusable: () => isFocusable(id),
      active: () => (isFocusable(id) ? activeChair() : 0),
      open: () => (isOpen(id) ? (menu()?.seat ?? null) : null),
      onChair: (seat, how, el) => chairPressed(id, seat, how, el),
      onAim: (seat) => aimAt(id, seat),
      onChairFocus: (seat) => setActiveChair(seat),
      onLeaveChairs: () => focusItem(id),
    };
    looks.set(id, made);
    return made;
  };
  const seatLook = (id: string): TableSeat | undefined => (seatOn() ? lookOf(id) : undefined);

  const closeMenu = () => {
    const open = menu();
    setMenu(null);
    if (open) focusChair(open.tableId, open.seat);
  };

  const focusItem = (id: string) =>
    svg
      ?.querySelector<SVGGElement>(`[data-item="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true });

  const nameOf = (id: string) => tableById().get(id)?.name ?? featureById().get(id)?.name ?? "That";

  const snapshot = (): Snapshot => ({
    room: props.room,
    tables: [...props.tables],
    features: [...props.features],
  });

  const withItem = (base: Snapshot, id: string, change: ItemChange): Snapshot => ({
    ...base,
    tables: base.tables.map((t) =>
      t.id === id
        ? {
            ...t,
            xCm: change.x ?? t.xCm ?? storedPlace(id).x,
            yCm: change.y ?? t.yCm ?? storedPlace(id).y,
            rotation: change.rotation ?? t.rotation,
          }
        : t,
    ),
    features: base.features.map((f) =>
      f.id === id
        ? {
            ...f,
            xCm: change.x ?? f.xCm,
            yCm: change.y ?? f.yCm,
            rotation: change.rotation ?? f.rotation,
            widthCm: change.widthCm ?? f.widthCm,
            lengthCm: change.lengthCm ?? f.lengthCm,
          }
        : f,
    ),
  });

  function commitItem(id: string, change: ItemChange, label: string, key: string, words: string) {
    const arrange = props.arrange;
    if (!arrange) return;
    const diff = layoutDiff(snapshot(), withItem(snapshot(), id, change));
    if (!diff) return;
    void arrange.controller.commit(diff, label, key, words);
  }

  let keys: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;

  function flushKeys() {
    const pending = keys;
    if (!pending) return;
    keys = null;
    clearTimeout(pending.timer);
    untrack(() => {
      const now = moving();
      if (!now || now.id !== pending.id) return;
      const table = tableById().get(now.id);
      const feature = featureById().get(now.id);
      const before = table
        ? storedPlace(now.id)
        : { x: feature?.xCm ?? now.x, y: feature?.yCm ?? now.y };
      const moved = before.x !== now.x || before.y !== now.y;
      const name = nameOf(now.id);
      commitItem(
        now.id,
        { x: now.x, y: now.y, rotation: now.rotation },
        moved ? `Moved ${name}` : `Turned ${name}`,
        moved ? `move:${now.id}` : `turn:${now.id}`,
        moved ? `Moved ${name}.` : `Turned ${name} to ${now.rotation}°.`,
      );
    });
    setMoving(null);
  }

  function keyMove(next: Moving) {
    unsettle();
    if (keys && keys.id !== next.id) flushKeys();
    if (keys) clearTimeout(keys.timer);
    setMoving(next);
    keys = { id: next.id, timer: setTimeout(flushKeys, NUDGE_IDLE_MS) };
  }

  let drag: Drag | null = null;
  let frameAsk = 0;
  let dropped = false;
  const swallowDropClick = (event: MouseEvent) => {
    if (!dropped) return;
    dropped = false;
    event.stopPropagation();
    event.preventDefault();
  };

  const toCm = (event: PointerEvent) => {
    const ctm = svg?.getScreenCTM();
    if (!ctm) return null;
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
  };

  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const settled = (id: string) => setSettling((now) => (now === id ? null : now));
  function settle(id: string) {
    clearTimeout(settleTimer);
    setSettling(id);
    flush();
    const el = svg?.querySelector(`[data-item="${CSS.escape(id)}"]`);
    settleTimer = setTimeout(() => settled(id), transitionMs(el));
  }
  function unsettle() {
    clearTimeout(settleTimer);
    setSettling(null);
  }

  function endDrag(cancel: boolean) {
    const d = drag;
    drag = null;
    if (!d) return;
    cancelAnimationFrame(frameAsk);
    if (svg?.hasPointerCapture?.(d.pointer)) svg.releasePointerCapture(d.pointer);
    if (!d.moved) return;
    dropped = true;
    setDragging(false);
    setLifted(null);
    settle(d.id);
    const name = nameOf(d.id);
    if (cancel) {
      setMoving(null);
      props.arrange?.say(`Put ${name} back.`);
      return;
    }
    const to = dragTo({ x: d.x, y: d.y }, drawing().room);
    commitItem(d.id, { x: to.x, y: to.y }, `Moved ${name}`, `move:${d.id}`, `Moved ${name}.`);
    setMoving(null);
  }

  const onPointerDown: JSX.EventHandler<SVGSVGElement, PointerEvent> = (event) => {
    dropped = false;
    if (!arranging() || event.button !== 0 || drag) return;
    const el = (event.target as Element).closest<SVGGElement>("[data-item]");
    flushKeys();
    unsettle();
    if (!el) {
      setSelected(null);
      return;
    }
    const id = el.dataset.item!;
    const point = toCm(event);
    if (!point) return;
    event.preventDefault();
    el.focus({ preventScroll: true });
    const at = currentPlace(id);
    drag = {
      id,
      pointer: event.pointerId,
      sx: event.clientX,
      sy: event.clientY,
      ox: point.x - at.x,
      oy: point.y - at.y,
      x: at.x,
      y: at.y,
      rotation: at.rotation,
      moved: false,
    };
  };

  const onPointerMove: JSX.EventHandler<SVGSVGElement, PointerEvent> = (event) => {
    const d = drag;
    if (!d || event.pointerId !== d.pointer) return;
    if (!d.moved) {
      if (Math.hypot(event.clientX - d.sx, event.clientY - d.sy) < DRAG_START_PX) return;
      d.moved = true;
      svg?.setPointerCapture?.(event.pointerId);
      setSelected(d.id);
      setLifted(d.id);
      setDragging(true);
      setSettling(null);
      flush();
      focusItem(d.id);
    }
    const point = toCm(event);
    if (!point) return;
    const room = drawing().room;
    d.x = Math.min(room.w, Math.max(0, point.x - d.ox));
    d.y = Math.min(room.h, Math.max(0, point.y - d.oy));
    cancelAnimationFrame(frameAsk);
    frameAsk = requestAnimationFrame(() => {
      if (drag === d) setMoving({ id: d.id, x: d.x, y: d.y, rotation: d.rotation });
    });
  };

  function remove(id: string) {
    const arrange = props.arrange;
    if (!arrange) return;
    const table = tableById().get(id);
    if (table) {
      setSelected(id);
      arrange.deleteTable(table);
      return;
    }
    setSelected(null);
    svg?.focus({ preventScroll: true });
    void arrange.controller.deleteFeature(id);
  }

  const onSvgKeyDown: JSX.EventHandler<SVGSVGElement, KeyboardEvent> = (event) => {
    if (!arranging() || event.metaKey || event.ctrlKey || event.altKey) return;
    const el = (event.target as Element).closest<SVGGElement>("[data-item]");
    if (!el) return;
    const id = el.dataset.item!;
    const arrow = ARROWS[event.key as keyof typeof ARROWS] as
      | (typeof ARROWS)[keyof typeof ARROWS]
      | undefined;
    if (arrow) {
      event.preventDefault();
      const step = event.shiftKey ? NUDGE_BIG_CM : NUDGE_CM;
      const at = currentPlace(id);
      const to = nudge(at, arrow[0] * step, arrow[1] * step, drawing().room);
      setSelected(id);
      keyMove({ ...at, x: to.x, y: to.y });
      return;
    }
    if (event.key === "r" || event.key === "R") {
      event.preventDefault();
      const at = currentPlace(id);
      setSelected(id);
      keyMove({ ...at, rotation: turn(at.rotation, event.shiftKey ? -TURN_DEG : TURN_DEG) });
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      flushKeys();
      remove(id);
    }
  };

  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!arranging()) return;
      if (event.key === "Escape" && drag?.moved) {
        event.preventDefault();
        event.stopPropagation();
        endDrag(true);
        return;
      }
      const target = event.target as Element | null;
      if (target?.closest?.("dialog")) return;
      const which = undoKey(event);
      const arrange = props.arrange;
      if (!which || !arrange) return;
      event.preventDefault();
      flushKeys();
      unsettle();
      void (which === "undo" ? arrange.controller.undo() : arrange.controller.redo());
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  });

  createEffect(arranging, (on) => {
    if (on) return;
    flushKeys();
    endDrag(true);
    setSelected((now) => (now !== null && untrack(featureById).has(now) ? null : now));
  });

  createEffect(
    () => props.arrange,
    (arrange) =>
      arrange?.holdSteps(() => {
        flushKeys();
        unsettle();
      }),
  );

  onCleanup(() => {
    untrack(() => props.arrange)?.holdSteps(null);
    flushKeys();
    clearTimeout(settleTimer);
    cancelAnimationFrame(frameAsk);
  });

  const allIds = () => [...props.tables.map((t) => t.id), ...props.features.map((f) => f.id)];

  let known: { key: string; ids: Set<string> } | null = null;
  createEffect(
    () => ({ key: props.planKey, ids: allIds() }),
    ({ key, ids }) => {
      const before = known;
      known = { key, ids: new Set(ids) };
      if (!before || before.key !== key || !untrack(arranging)) return;
      const fresh = ids.filter((id) => !before.ids.has(id));
      if (fresh.length > 0) setArriving((now) => new Set([...now, ...fresh]));
    },
  );
  const arrived = (id: string) =>
    setArriving((now) => {
      if (!now.has(id)) return now;
      const next = new Set(now);
      next.delete(id);
      return next;
    });

  async function addThen(run: () => Promise<void>) {
    const before = new Set(allIds());
    await run();
    flush();
    const fresh = allIds().filter((id) => !before.has(id));
    if (fresh.length === 1) {
      setSelected(fresh[0]!);
      flush();
      focusItem(fresh[0]!);
    }
  }

  const add = (kind: AddKind) => {
    const arrange = props.arrange;
    if (!arrange) return;
    flushKeys();
    void addThen(() =>
      kind === "round" || kind === "long" || kind === "top"
        ? arrange.controller.addTables(kind, 1, TABLE_DEFAULT_CAPACITY[kind])
        : arrange.controller.addFeature(kind),
    );
  };

  const addMany = (count: number, capacity: number) => {
    const arrange = props.arrange;
    if (!arrange) return;
    flushKeys();
    setSelected(null);
    void arrange.controller.addTables("round", count, capacity);
  };

  const turnSelected = (by: number) => {
    const id = selected();
    if (!id) return;
    flushKeys();
    const rotation = turn(currentPlace(id).rotation, by);
    const name = nameOf(id);
    commitItem(id, { rotation }, `Turned ${name}`, `turn:${id}`, `Turned ${name} to ${rotation}°.`);
  };

  const resizeSelected = (size: { widthCm: number; lengthCm: number }) => {
    const id = selected();
    if (!id) return;
    flushKeys();
    const name = nameOf(id);
    commitItem(
      id,
      size,
      `Resized ${name}`,
      `feature-size:${id}`,
      `${name} is ${metres(size.widthCm)} × ${metres(size.lengthCm)}.`,
    );
  };

  const changeRoom = (to: SeatingRoom) => {
    const arrange = props.arrange;
    if (!arrange) return;
    flushKeys();
    const next = roomSize(to);
    const words = next.real
      ? `The room is ${metres(next.w)} × ${metres(next.h)}.`
      : `The room is ${to.ratio}, not to scale.`;
    void arrange.controller.changeRoom(to, words.slice(0, -1), words);
  };

  const onKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent> = (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const seat = seatOn()?.floor;
    if (seat?.picked()) {
      event.preventDefault();
      seat.cancelPick();
      return;
    }
    if (seat?.offer()) {
      event.preventDefault();
      seat.dismissOffer();
      return;
    }
    if (selected() !== null) {
      event.preventDefault();
      setSelected(null);
    }
  };

  const hint = () => {
    if (arranging()) {
      return `Drag a table or anything in the room to move it. Arrow keys nudge ${NUDGE_CM} cm, Shift ${NUDGE_BIG_CM / 100} m; R turns ${TURN_DEG}°.`;
    }
    if (props.tables.length === 0) {
      return canArrange()
        ? "No tables yet. Choose Arrange room to add some."
        : "No tables yet. Add tables in List, and they show here in the room.";
    }
    if (seatOn()?.floor.picked()) return "";
    if (selected() === null) {
      return seatOn()
        ? "Choose a table to see who sits where, or drag a guest onto a chair."
        : "Choose a table to see who sits where.";
    }
    return seatOn() ? "Enter moves into its chairs; arrow keys go round the table." : "";
  };

  return (
    <div class="flex min-w-0 flex-col gap-4" onKeyDown={onKeyDown} data-floor>
      <Show when={canArrange() && props.arrange}>
        {(arrange) => (
          <SegmentedTabs
            semantics="radio"
            label="Floor mode"
            items={MODES}
            value={arrange().mode}
            onChange={(mode) => arrange().setMode(mode)}
            class="self-start"
          />
        )}
      </Show>
      <div class={`${cardClass({ padding: "sm" })} relative`}>
        <Show when={arranging() && props.arrange}>
          <ArrangeBar tableCount={props.tables.length} onAdd={add} onAddMany={addMany} />
        </Show>
        <Show when={seatOn()?.floor.picked() ? seatOn() : null}>
          {(seating) => <PickBanner floor={seating().floor} chart={seating().chart} />}
        </Show>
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
              const view = () => box();
              const font = (cm: number) => Math.max(cm, LABEL_MIN_PX / pxPerCm());
              const gridLines = createMemo(() => {
                const room = drawing().room;
                const xs: number[] = [];
                const ys: number[] = [];
                for (let x = 100; x < room.w; x += 100) xs.push(x);
                for (let y = 100; y < room.h; y += 100) ys.push(y);
                return { xs, ys, w: room.w, h: room.h };
              });
              return (
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the drawing hands pointer and key events to the item buttons inside it
                <svg
                  ref={(el) => {
                    svg = el;
                    el.addEventListener("click", swallowDropClick, true);
                  }}
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an SVG root has no HTML grouping element; ARIA names the drawing
                  role="group"
                  aria-label={`Floor plan, ${props.planName}`}
                  tabindex={arranging() ? "-1" : undefined}
                  overflow={arranging() ? "visible" : undefined}
                  class={[
                    "mx-auto block max-w-none outline-none select-none",
                    arranging() ? "" : "touch-pan-x touch-pan-y",
                    dragging() ? "cursor-grabbing [&_*]:cursor-grabbing" : "",
                  ].join(" ")}
                  width={(view().x1 - view().x0) * pxPerCm()}
                  height={(view().y1 - view().y0) * pxPerCm()}
                  viewBox={`${view().x0} ${view().y0} ${view().x1 - view().x0} ${view().y1 - view().y0}`}
                  data-scale={pxPerCm()}
                  data-arrange={arranging() ? "" : undefined}
                  data-dragging={dragging() ? "" : undefined}
                  style={{
                    "--lift-y": `${10 / pxPerCm()}px`,
                    "--lift-b": `${12 / pxPerCm()}px`,
                  }}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={() => endDrag(false)}
                  onPointerCancel={() => endDrag(true)}
                  onLostPointerCapture={() => {
                    if (drag?.moved) endDrag(true);
                  }}
                  onKeyDown={onSvgKeyDown}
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
                  <Show when={arranging()}>
                    <g class="pointer-events-none" aria-hidden="true" data-floor-grid>
                      <For each={gridLines().xs}>
                        {(x) => (
                          <line
                            x1={x}
                            y1="0"
                            x2={x}
                            y2={gridLines().h}
                            class="stroke-border-strong"
                            stroke-width="1"
                            vector-effect="non-scaling-stroke"
                          />
                        )}
                      </For>
                      <For each={gridLines().ys}>
                        {(y) => (
                          <line
                            x1="0"
                            y1={y}
                            x2={gridLines().w}
                            y2={y}
                            class="stroke-border-strong"
                            stroke-width="1"
                            vector-effect="non-scaling-stroke"
                          />
                        )}
                      </For>
                    </g>
                  </Show>
                  <For each={featureIds()}>
                    {(id) => (
                      <Show when={featureById().get(id)}>
                        {(feature) => (
                          <g
                            data-floor-lift
                            data-lifted={lifted() === id ? "" : undefined}
                            data-arriving={arriving().has(id) ? "" : undefined}
                            onAnimationEnd={() => arrived(id)}
                            onTransitionEnd={(event) => {
                              if (event.propertyName === "transform") settled(id);
                            }}
                          >
                            <FloorFeature
                              feature={shownFeature(feature())}
                              font={font}
                              arrange={look(id)}
                              selected={selected() === id}
                              scale={pxPerCm()}
                              onToggle={() => toggle(id)}
                            />
                          </g>
                        )}
                      </Show>
                    )}
                  </For>
                  <For each={tableIds()}>
                    {(id) => (
                      <Show when={tableById().get(id)}>
                        {(table) => (
                          <g
                            data-floor-lift
                            data-lifted={lifted() === id ? "" : undefined}
                            data-arriving={arriving().has(id) ? "" : undefined}
                            onAnimationEnd={() => arrived(id)}
                            onTransitionEnd={(event) => {
                              if (event.propertyName === "transform") settled(id);
                            }}
                          >
                            <FloorTable
                              id={id}
                              table={shownTable(table())}
                              at={placeOf(id)}
                              guests={guestsOf(id)}
                              scale={pxPerCm()}
                              selected={selected() === id}
                              font={font}
                              measure={measure}
                              arrange={look(id)}
                              seat={seatLook(id)}
                              onToggle={(how) => tablePressed(id, how)}
                              onHover={(on) => {
                                if (arranging()) return;
                                setHovered((now) => (on ? id : now === id ? null : now));
                              }}
                            />
                          </g>
                        )}
                      </Show>
                    )}
                  </For>
                  <For each={named()}>
                    {(table) => (
                      <FloorNames
                        table={table}
                        at={placeOf(table.id)}
                        guests={guestsOf(table.id)}
                        font={font}
                        sitters={table.id === selected() || table.id === hovered()}
                        preview={previewNow()?.tableId === table.id ? previewNow()?.seats : null}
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
        <Show when={arranging()}>
          <SpacingKey real={drawing().room.real} />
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
        <Show when={hint()}>
          <p class="font-body text-text-muted text-ui-sm" data-floor-hint>
            {hint()}
          </p>
        </Show>
      </div>

      <Show when={shownFlags().length > 0}>
        <Notice tone="warn" size="sm">
          <section class="flex flex-col gap-1" data-spacing-problems>
            <h3 class="font-medium" data-numeric>
              {`${shownFlags().length} spacing ${plural(shownFlags().length, "problem", "problems")}`}
            </h3>
            <ul class="flex flex-col gap-0.5">
              <For each={flagList().lines}>{(line) => <li>{line}</li>}</For>
              <Show when={flagList().more > 0}>
                <li data-numeric>{`and ${flagList().more} more`}</li>
              </Show>
            </ul>
          </section>
        </Notice>
      </Show>

      <Show
        when={arranging() && props.arrange}
        fallback={
          <Show when={selectedTable()}>
            {(table) => <FloorPanel table={table()} guests={guestsOf(table().id)} />}
          </Show>
        }
      >
        {(arrange) => (
          <FloorInspector
            selection={selection()}
            room={props.room}
            onDone={() => {
              const id = selected();
              setSelected(null);
              if (id) focusItem(id);
            }}
            onTurn={turnSelected}
            onDuplicate={() => {
              const chosen = selection();
              if (chosen?.type !== "table") return;
              void addThen(() =>
                arrange().controller.addTables(chosen.table.kind, 1, chosen.table.capacity),
              );
            }}
            onDelete={() => {
              const id = selected();
              if (id) remove(id);
            }}
            onSaveTable={(patch) => {
              const chosen = selection();
              return chosen?.type === "table"
                ? arrange().saveTable(chosen.table, patch)
                : Promise.resolve(false);
            }}
            onRenameFeature={(name) => {
              const chosen = selection();
              if (chosen?.type === "feature") arrange().renameFeature(chosen.feature, name);
            }}
            onResize={resizeSelected}
            onRoom={changeRoom}
          />
        )}
      </Show>

      <Show when={props.seating}>
        {(seating) => (
          <ChairMenu
            at={menu()}
            chart={seating().chart}
            sheet={!device() || (width() > 0 && width() < NARROW_PANEL_PX)}
            asking={(() => {
              const asked = seating().floor.ask();
              const open = menu();
              return asked && open && asked.tableId === open.tableId && asked.seat === open.seat
                ? asked.guestId
                : null;
            })()}
            onClose={closeMenu}
            onMove={(guestId) => {
              seating().floor.pick({ guestId });
              closeMenu();
            }}
            onTakeOff={(guestId) => {
              closeMenu();
              void seating().floor.unseat(guestId);
            }}
            onSeat={(guestId) => {
              const open = menu();
              closeMenu();
              if (open) void seating().floor.seatAt(guestId, open.tableId, open.seat);
            }}
            onReplace={(guestId) => {
              const open = menu();
              if (open) seating().floor.askReplace(guestId, open.tableId, open.seat);
            }}
            onAnswer={(yes) => {
              closeMenu();
              void seating().floor.answer(yes);
            }}
          />
        )}
      </Show>
    </div>
  );
}

function PickBanner(props: { floor: SeatFloor; chart: SeatingChart }): JSX.Element {
  const suggestedId = createUniqueId();
  const party = () => props.floor.party();
  const household = () => {
    const id = props.floor.pickedParty();
    return id ? householdName(props.chart, id) : null;
  };
  const tableName = (id: string) => props.chart.tables.find((t) => t.id === id)?.name ?? "Table";
  const armedWords = () => {
    const armed = props.floor.armed();
    const preview = props.floor.preview();
    if (!armed || !preview) return null;
    const seats = [...preview.seats.keys()].map((s) => s + 1);
    const names = [...preview.seats.values()];
    const chairs =
      seats.length === 1
        ? `seat ${seats[0]}`
        : `seats ${seats.slice(0, -1).join(", ")} and ${seats[seats.length - 1]}`;
    return {
      where: `${tableName(preview.tableId)}, ${chairs}: `,
      who:
        names.length === 1
          ? names[0]!
          : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`,
      button: seats.length === 1 ? "Seat here" : `Seat ${seats.length} here`,
    };
  };
  const pickedGuest = () => {
    const pick = props.floor.picked();
    if (!pick || !("guestId" in pick)) return null;
    const guest = props.chart.guests.find((g) => g.id === pick.guestId);
    return guest ? guestName(guest) : null;
  };
  return (
    <div
      class="bg-surface-raised font-body text-text text-ui-sm absolute inset-x-4 top-4 z-10 flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-md py-1.5 pr-1.5 pl-3 shadow-(--elev-2)"
      data-pick-banner
    >
      <output class="min-w-0 flex-1 wrap-break-word">
        <Show
          when={armedWords()}
          fallback={
            <Show
              when={household()}
              fallback={
                <>
                  {"Choose a seat for "}
                  <b class="text-brand-ink font-semibold">{pickedGuest()}</b>
                </>
              }
            >
              {(name) => (
                <>
                  {"Seating "}
                  <b class="text-brand-ink font-semibold">{name()}</b>
                  {": "}
                  <b class="text-brand-ink font-semibold" data-numeric>
                    {party()?.size ?? 0}
                  </b>
                  {" together. Point at a seat to see where they land."}
                </>
              )}
            </Show>
          }
        >
          {(words) => (
            <>
              {words().where}
              <b class="text-brand-ink font-semibold">{words().who}</b>
              {"."}
            </>
          )}
        </Show>
      </output>
      <Show when={armedWords()}>
        {(words) => (
          <Button variant="primary" size="sm" onClick={() => void props.floor.placeArmed()}>
            {words().button}
          </Button>
        )}
      </Show>
      <Button variant="outline" size="sm" onClick={() => props.floor.cancelPick()}>
        Cancel
      </Button>
      <Show when={props.floor.suggestions().length > 0}>
        <div
          class="flex min-w-0 basis-full flex-wrap items-center gap-1.5 py-0.5"
          data-suggested-tables
        >
          <span class="text-text-muted text-ui-xs" id={suggestedId}>
            Suggested:
          </span>
          <For each={props.floor.suggestions()}>
            {(choice) => (
              <Button
                variant="outline"
                size="sm"
                class="max-w-full min-w-0"
                aria-describedby={suggestedId}
                onClick={() =>
                  void props.floor.place({ tableId: choice.table.id, seat: null }, "keyboard")
                }
                onPointerEnter={() => props.floor.aim({ tableId: choice.table.id, seat: null })}
                onPointerLeave={() => props.floor.aim(null)}
                onFocus={() => props.floor.aim({ tableId: choice.table.id, seat: null })}
                onBlur={() => props.floor.aim(null)}
              >
                <span class="min-w-0 truncate">{choice.table.name}</span>
                <span
                  class={`shrink-0 ${choice.together ? "text-brand-ink" : "text-text-muted"}`}
                  data-numeric
                >
                  {fitsWords(choice)}
                </span>
              </Button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function SpacingKey(props: { real: boolean }): JSX.Element {
  const keyHatch = createUniqueId();
  return (
    <ul
      class="font-body text-text-muted text-ui-xs flex flex-wrap gap-x-4 gap-y-1"
      aria-label="Spacing key"
    >
      <li class="flex items-center gap-1.5">
        <svg viewBox="0 0 16 16" class="size-4 shrink-0 overflow-visible" aria-hidden="true">
          <defs>
            <pattern
              id={keyHatch}
              width="3.5"
              height="3.5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="3.5" height="3.5" class={HATCH_FILL} />
              <line x1="0" y1="0" x2="0" y2="3.5" class="stroke-(--floor-flag)" stroke-width="1" />
            </pattern>
          </defs>
          <rect
            x="1"
            y="3"
            width="14"
            height="10"
            rx="2"
            fill={`url(#${keyHatch})`}
            class="stroke-(--floor-flag)"
            stroke-width="1.5"
          />
        </svg>
        Overlap or past the wall
      </li>
      <Show when={props.real}>
        <li class="flex items-center gap-1.5">
          <svg viewBox="0 0 16 16" class="size-4 shrink-0 overflow-visible" aria-hidden="true">
            <rect
              x="1"
              y="3"
              width="14"
              height="10"
              rx="2"
              class="fill-none stroke-(--floor-flag)"
              stroke-width="1.5"
              stroke-dasharray="3 2"
            />
          </svg>
          Under 1 m to walk
        </li>
      </Show>
    </ul>
  );
}
