import type { SeatingFeature, SeatingRoom, SeatingTable, SeatingTableKind } from "./seating-api";
import {
  featureLocal,
  findSpot,
  footprint,
  gridStep,
  type Layout,
  type Obstacle,
  obstacleOf,
  type Room,
  roomSize,
  type SpacingFlag,
  type Spot,
  tableLocal,
  WALKWAY_HALF_CM,
} from "./seating-floor";

/** A dragged item settles on a grid this fine. */
export const SNAP_CM = 25;
/** An arrow key moves the focused item this far; with Shift, {@link NUDGE_BIG_CM}. */
export const NUDGE_CM = 25;
export const NUDGE_BIG_CM = 100;
/** R turns the focused item this many degrees; Shift+R the other way. */
export const TURN_DEG = 15;
/** A press moves this many pixels before it counts as a drag. */
export const DRAG_START_PX = 6;
/** Arrow and R presses are saved this long after the last one, as one change. */
export const NUDGE_IDLE_MS = 500;
/** The API's furthest centre from the room's top-left. */
export const MAX_POSITION_CM = 12_000;
/** The API's shortest feature side. */
export const MIN_FEATURE_CM = 50;
/** The API's most tables in one plan. */
export const MAX_TABLES_PER_PLAN = 100;
/** The API's most chairs at one table. */
export const MAX_TABLE_CAPACITY = 100;
/** The API's shortest and longest room side. */
export const MIN_ROOM_CM = 400;
export const MAX_ROOM_CM = 12_000;
/** The most tables one bulk add makes: the API's most in one request. */
export const BULK_MOST = 30;
/** The room shapes the API draws a room without a real size by. */
export const ROOM_RATIOS = ["1:1", "4:3", "3:2", "16:9", "2:1"] as const;

export type FeatureKind = SeatingFeature["kind"];

/** A new feature's name and size, before the couple changes them. */
export const FEATURE_DEFAULTS = {
  dance: { name: "Dance floor", widthCm: 500, lengthCm: 500 },
  stage: { name: "Stage", widthCm: 600, lengthCm: 300 },
  bar: { name: "Bar", widthCm: 350, lengthCm: 100 },
  doors: { name: "Doors", widthCm: 180, lengthCm: 50 },
} satisfies Record<FeatureKind, { name: string; widthCm: number; lengthCm: number }>;

/** A new table's chairs, by shape. */
export const TABLE_DEFAULT_CAPACITY = {
  round: 10,
  long: 10,
  top: 8,
} satisfies Record<SeatingTableKind, number>;

/** Where a table stands; a table not placed yet has no x or y. */
export interface TablePlace {
  xCm: number | null;
  yCm: number | null;
  rotation: number;
}

/** Where a feature stands, and its size. */
export interface FeaturePlace {
  xCm: number;
  yCm: number;
  rotation: number;
  widthCm: number;
  lengthCm: number;
}

/** A layout write as the API takes it: each row's target and `was`. */
export interface LayoutChange {
  room?: SeatingRoom & { was: SeatingRoom };
  tables: Array<{ id: string } & TablePlace & { was: TablePlace }>;
  features: Array<{ id: string } & FeaturePlace & { was: FeaturePlace }>;
}

/** The part of a chart the floor arranges. */
export interface Snapshot {
  room: SeatingRoom;
  tables: SeatingTable[];
  features: SeatingFeature[];
}

const UNPLACED: TablePlace = { xCm: null, yCm: null, rotation: 0 };

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** `cm` on the {@link SNAP_CM} grid. */
export const snap = (cm: number) => Math.round(cm / SNAP_CM) * SNAP_CM;

/** A centre held inside the room and the API's bounds, in whole centimetres. */
export function clampToRoom(p: Spot, room: Room): Spot {
  return {
    x: Math.round(clamp(p.x, 0, Math.min(room.w, MAX_POSITION_CM))),
    y: Math.round(clamp(p.y, 0, Math.min(room.h, MAX_POSITION_CM))),
  };
}

/** Where a drag at `p` settles: on the grid, inside the room. */
export const dragTo = (p: Spot, room: Room) => clampToRoom({ x: snap(p.x), y: snap(p.y) }, room);

/** `p` moved by an arrow key, inside the room. */
export const nudge = (p: Spot, dx: number, dy: number, room: Room) =>
  clampToRoom({ x: p.x + dx, y: p.y + dy }, room);

/** A turn of `deg` added to `rotation`, kept within 0–359. */
export const turn = (rotation: number, deg: number) => (((rotation + deg) % 360) + 360) % 360;

const samePlace = (a: TablePlace, b: TablePlace) =>
  a.xCm === b.xCm && a.yCm === b.yCm && a.rotation === b.rotation;

const sameFeature = (a: FeaturePlace, b: FeaturePlace) =>
  a.xCm === b.xCm &&
  a.yCm === b.yCm &&
  a.rotation === b.rotation &&
  a.widthCm === b.widthCm &&
  a.lengthCm === b.lengthCm;

const sameRoom = (a: SeatingRoom, b: SeatingRoom) =>
  a.ratio === b.ratio && a.widthCm === b.widthCm && a.lengthCm === b.lengthCm;

const tablePlace = (t: TablePlace): TablePlace => ({
  xCm: t.xCm,
  yCm: t.yCm,
  rotation: t.rotation,
});

const featurePlace = (f: FeaturePlace): FeaturePlace => ({
  xCm: f.xCm,
  yCm: f.yCm,
  rotation: f.rotation,
  widthCm: f.widthCm,
  lengthCm: f.lengthCm,
});

/** The write that takes `before` to `after`, or `null` when nothing moved. */
export function layoutDiff(before: Snapshot, after: Snapshot): LayoutChange | null {
  const oldTables = new Map(before.tables.map((t) => [t.id, t]));
  const oldFeatures = new Map(before.features.map((f) => [f.id, f]));
  const change: LayoutChange = { tables: [], features: [] };
  if (!sameRoom(before.room, after.room)) change.room = { ...after.room, was: before.room };
  for (const t of after.tables) {
    const was = oldTables.get(t.id);
    if (was && !samePlace(was, t))
      change.tables.push({ id: t.id, ...tablePlace(t), was: tablePlace(was) });
  }
  for (const f of after.features) {
    const was = oldFeatures.get(f.id);
    if (was && !sameFeature(was, f)) {
      change.features.push({ id: f.id, ...featurePlace(f), was: featurePlace(was) });
    }
  }
  return isEmptyChange(change) ? null : change;
}

/** Whether `change` moves nothing, so there is nothing to send. */
export const isEmptyChange = (change: LayoutChange) =>
  change.room === undefined && change.tables.length === 0 && change.features.length === 0;

/** The spacing count a change leaves, as the status line ends with it. */
export const problemWords = (flags: readonly SpacingFlag[]) =>
  flags.length === 0
    ? " No spacing problems."
    : ` ${flags.length} spacing ${flags.length === 1 ? "problem" : "problems"}.`;

/** The write that undoes `change`. */
export function invert(change: LayoutChange): LayoutChange {
  const back: LayoutChange = {
    tables: change.tables.map((t) => ({ id: t.id, ...t.was, was: tablePlace(t) })),
    features: change.features.map((f) => ({ id: f.id, ...f.was, was: featurePlace(f) })),
  };
  if (change.room) {
    back.room = {
      ratio: change.room.was.ratio,
      widthCm: change.room.was.widthCm,
      lengthCm: change.room.was.lengthCm,
      was: {
        ratio: change.room.ratio,
        widthCm: change.room.widthCm,
        lengthCm: change.room.lengthCm,
      },
    };
  }
  return back;
}

/** `first` then `second` as one write: each row from where `first` found it
 *  to where `second` left it. Rows that end where they began drop out. */
export function mergeChanges(first: LayoutChange, second: LayoutChange): LayoutChange {
  const room =
    first.room && second.room
      ? { ...second.room, was: first.room.was }
      : (second.room ?? first.room);
  const tables = new Map(first.tables.map((t) => [t.id, t]));
  for (const t of second.tables) {
    const earlier = tables.get(t.id);
    tables.set(t.id, earlier ? { ...t, was: earlier.was } : t);
  }
  const features = new Map(first.features.map((f) => [f.id, f]));
  for (const f of second.features) {
    const earlier = features.get(f.id);
    features.set(f.id, earlier ? { ...f, was: earlier.was } : f);
  }
  const merged: LayoutChange = {
    tables: [...tables.values()].filter((t) => !samePlace(t, t.was)),
    features: [...features.values()].filter((f) => !sameFeature(f, f.was)),
  };
  if (room && !sameRoom(room, room.was)) merged.room = room;
  return merged;
}

/** `snapshot` with `change` applied, as the page shows it before the API answers. */
export function applyChange(snapshot: Snapshot, change: LayoutChange): Snapshot {
  const tables = new Map(change.tables.map((t) => [t.id, t]));
  const features = new Map(change.features.map((f) => [f.id, f]));
  return {
    room: change.room
      ? { ratio: change.room.ratio, widthCm: change.room.widthCm, lengthCm: change.room.lengthCm }
      : snapshot.room,
    tables: snapshot.tables.map((t) => {
      const to = tables.get(t.id);
      return to ? { ...t, ...tablePlace(to) } : t;
    }),
    features: snapshot.features.map((f) => {
      const to = features.get(f.id);
      return to ? { ...f, ...featurePlace(to) } : f;
    }),
  };
}

/** Every table auto-layout drew at a spot, saved where it is drawn. Tables it
 *  found no spot for stay unplaced. */
export function pinAuto(layout: Layout, tables: readonly SeatingTable[]): LayoutChange["tables"] {
  const noSpot = new Set(layout.noSpot);
  return tables
    .filter((t) => layout.auto.has(t.id) && !noSpot.has(t.id))
    .map((t) => {
      const at = layout.at.get(t.id)!;
      return {
        id: t.id,
        xCm: at.x,
        yCm: at.y,
        rotation: t.rotation,
        was: { ...UNPLACED, rotation: t.rotation },
      };
    });
}

/**
 * A room change: auto-placed tables pinned first, then every placed table and
 * feature moved with the walls, each axis by its own stretch.
 */
export function roomChange(snapshot: Snapshot, layout: Layout, to: SeatingRoom): LayoutChange {
  const from = roomSize(snapshot.room);
  const next = roomSize(to);
  const sx = next.w / from.w;
  const sy = next.h / from.h;
  const scale = (p: Spot) => clampToRoom({ x: p.x * sx, y: p.y * sy }, next);
  const pins = new Map(pinAuto(layout, snapshot.tables).map((p) => [p.id, p]));
  const tables: LayoutChange["tables"] = [];
  for (const t of snapshot.tables) {
    const pin = pins.get(t.id);
    const at = pin
      ? { x: pin.xCm!, y: pin.yCm! }
      : t.xCm !== null && t.yCm !== null
        ? { x: t.xCm, y: t.yCm }
        : null;
    if (!at) continue;
    const moved = scale(at);
    const was = pin ? pin.was : tablePlace(t);
    const row = { id: t.id, xCm: moved.x, yCm: moved.y, rotation: t.rotation, was };
    if (!samePlace(row, was)) tables.push(row);
  }
  const features: LayoutChange["features"] = [];
  for (const f of snapshot.features) {
    const moved = scale({ x: f.xCm, y: f.yCm });
    const row = { id: f.id, ...featurePlace(f), xCm: moved.x, yCm: moved.y, was: featurePlace(f) };
    if (!sameFeature(row, row.was)) features.push(row);
  }
  return { room: { ...to, was: snapshot.room }, tables, features };
}

function obstacles(
  room: Room,
  layout: Layout,
  tables: readonly SeatingTable[],
  features: readonly SeatingFeature[],
) {
  const pad = room.real ? WALKWAY_HALF_CM : 0;
  const noSpot = new Set(layout.noSpot);
  const out: Obstacle[] = [];
  for (const t of tables) {
    const at = layout.at.get(t.id);
    if (!at || noSpot.has(t.id)) continue;
    out.push(obstacleOf(footprint(tableLocal(t), { x: at.x, y: at.y, rotation: t.rotation }, pad)));
  }
  for (const f of features) {
    out.push(
      obstacleOf(footprint(featureLocal(f), { x: f.xCm, y: f.yCm, rotation: f.rotation }, pad)),
    );
  }
  return out;
}

/** A new table to place. */
export interface NewTable {
  kind: SeatingTableKind;
  capacity: number;
}

/** A clear spot for each new table in turn, each kept clear of those before
 *  it; `null` where none is left. */
export function placeMany(
  room: Room,
  layout: Layout,
  tables: readonly SeatingTable[],
  features: readonly SeatingFeature[],
  specs: readonly NewTable[],
): Array<Spot | null> {
  const pad = room.real ? WALKWAY_HALF_CM : 0;
  const taken = obstacles(room, layout, tables, features);
  const step = gridStep(room);
  return specs.map((spec) => {
    const local = tableLocal({ kind: spec.kind, capacity: spec.capacity, seatsA: null });
    const { spot } = findSpot(room, local, 0, taken, pad, step);
    if (!spot) return null;
    taken.push(spot.obstacle);
    return { x: spot.x, y: spot.y };
  });
}

/** A clear spot for a new feature, or the room's middle. */
export function placeFeature(
  room: Room,
  layout: Layout,
  tables: readonly SeatingTable[],
  features: readonly SeatingFeature[],
  size: { widthCm: number; lengthCm: number },
): Spot {
  const pad = room.real ? WALKWAY_HALF_CM : 0;
  const { spot } = findSpot(
    room,
    featureLocal(size),
    0,
    obstacles(room, layout, tables, features),
    pad,
  );
  return spot ? { x: spot.x, y: spot.y } : clampToRoom({ x: room.w / 2, y: room.h / 2 }, room);
}

const TABLE_NUMBER = /^table\s+(\d+)$/i;

/** `count` names after the plan's highest "Table N". */
export function nextTableNames(tables: readonly SeatingTable[], count: number): string[] {
  const highest = tables.reduce((most, t) => {
    const n = TABLE_NUMBER.exec(t.name.trim());
    return n ? Math.max(most, Number(n[1])) : most;
  }, 0);
  return Array.from({ length: count }, (_, i) => `Table ${highest + i + 1}`);
}

/** How many tables a bulk add of `asked` makes, with `existing` in the plan. */
export const bulkCount = (asked: number, existing: number) =>
  Math.max(0, Math.min(asked, BULK_MOST, MAX_TABLES_PER_PLAN - existing));

const TEXT_FIELD = /^(INPUT|TEXTAREA|SELECT)$/;

/** Undo or redo for a key press, or `null`: a held key repeats nothing, and
 *  a text field keeps its own undo. */
export function undoKey(event: KeyboardEvent): "undo" | "redo" | null {
  if (event.repeat || !(event.ctrlKey || event.metaKey)) return null;
  const target = event.target as HTMLElement | null;
  if (target && (TEXT_FIELD.test(target.tagName) || target.isContentEditable)) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && !event.metaKey) return "redo";
  return null;
}
