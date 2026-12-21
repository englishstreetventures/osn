import type { SeatingFeature, SeatingGuest, SeatingRoom, SeatingTable } from "./seating-api";

/** A ratio room is drawn this wide; its length follows from the ratio. */
export const NOMINAL_ROOM_CM = 2800;
/** A chair's back sits this far out from the table's edge. */
export const CHAIR_CM = 45;
/** Half the walkway a real room keeps between a table and its neighbour. */
export const WALKWAY_HALF_CM = 50;
/** A drawn chair's radius. */
export const SEAT_R_CM = 30;
/** A drawn chair's centre sits this far out from the table's edge. */
export const CHAIR_RING_CM = 34;
/** Most places auto-layout tries for one table. */
export const MAX_LAYOUT_CANDIDATES = 4096;
/** Room left round the drawing, past the room and everything in it. */
export const MARGIN_CM = 140;
/** The smallest a label is drawn, in pixels. */
export const LABEL_MIN_PX = 11.5;
/** A first name's size on the floor before {@link LABEL_MIN_PX} raises it. */
export const NAME_LABEL_CM = 24;
/** The gap between a chair and its first name. */
export const NAME_GAP_CM = 8;
/** The most characters a first name shows on the floor. */
export const FIRST_NAME_MOST = 16;
/** A name's halo on the floor, as a share of its size. */
export const NAME_HALO_EM = 0.28;
/** The height a name takes, as a share of its size: the face's ascent and
 *  descent. */
export const NAME_BAND_EM = 1.2;
/** The smallest scale the floor is drawn at; below it the floor scrolls. */
export const MIN_PX_PER_M = 30;
/** Most spacing problems listed in words; the rest are counted. */
export const MAX_FLAG_LINES = 20;
/** How far a straight table runs past its end chairs. */
export const END_OVERHANG_CM = 10;
/** The room a top table leaves behind it, where no chair is. */
export const TOP_BACK_CM = 10;
/** A straight table's width. */
export const TABLE_WIDTH_CM = 80;
/** A straight table is never shorter than this. */
export const MIN_TABLE_LENGTH_CM = 120;
/** The length a chair takes along a straight table. */
export const CHAIR_PITCH_CM = 65;
/** The finest grid auto-layout tries places on. */
export const MIN_GRID_STEP_CM = 50;
/** The floor's box is never taller than this many pixels. */
export const HEIGHT_CAP_PX = 720;
/** The floor's box is never taller than this share of the window's height. */
export const HEIGHT_CAP_SHARE = 0.7;
/** A floor frame narrower than this is a phone's: there a ratio room keeps
 *  {@link MIN_PX_PER_M} and scrolls; on a wider one it fits the width. */
export const NARROW_PANEL_PX = 480;

const TOLERANCE_CM = 0.5;
const ROUND_MIN_DIAMETER_CM = 80;
const ROUND_CM_PER_CHAIR = 10;
const DEFAULT_RATIO: [number, number] = [3, 2];

/** The room as drawn: its size in centimetres, and whether that is real. */
export interface Room {
  w: number;
  h: number;
  /** The plan stores a real size; otherwise the room is drawn by its ratio. */
  real: boolean;
  ratio: [number, number];
}

/** A ratio as width to length, `"3:2"`; anything that is not two positive
 *  numbers reads as 3:2. */
export function parseRatio(ratio: string): [number, number] {
  const parts = ratio.split(":");
  if (parts.length !== 2) return [...DEFAULT_RATIO];
  const [w, l] = parts.map((part) => (part.trim() === "" ? Number.NaN : Number(part)));
  if (!Number.isFinite(w) || !Number.isFinite(l) || w! <= 0 || l! <= 0) return [...DEFAULT_RATIO];
  return [w!, l!];
}

/** The room a plan is drawn in: its real size when both sides are stored,
 *  otherwise 28 m wide at its ratio, the length in whole centimetres. */
export function roomSize(room: SeatingRoom): Room {
  const ratio = parseRatio(room.ratio);
  if (room.widthCm !== null && room.lengthCm !== null) {
    return { w: room.widthCm, h: room.lengthCm, real: true, ratio };
  }
  return {
    w: NOMINAL_ROOM_CM,
    h: Math.round((NOMINAL_ROOM_CM * ratio[1]) / ratio[0]),
    real: false,
    ratio,
  };
}

/** What a table's top and chairs depend on. */
export type TableForm = Pick<SeatingTable, "kind" | "capacity" | "seatsA">;

/** How many chairs each side of a table holds. */
export interface Sides {
  a: number;
  b: number;
}

/** The chairs on each side of a straight table; a round table's are all side A. */
export function sides(table: TableForm): Sides {
  if (table.kind !== "long") return { a: table.capacity, b: 0 };
  const a = Math.max(0, Math.min(table.seatsA ?? Math.ceil(table.capacity / 2), table.capacity));
  return { a, b: table.capacity - a };
}

/** A table's top, from its centre. */
export type Body = { round: true; r: number } | { round: false; w: number; h: number };

const roundRadius = (n: number): number => {
  const byCount = (ROUND_MIN_DIAMETER_CM + ROUND_CM_PER_CHAIR * n) / 2;
  if (n < 3) return byCount;
  return Math.max(byCount, Math.ceil(SEAT_R_CM / Math.sin(Math.PI / n)) - CHAIR_RING_CM);
};

/** The table's top: a round table grows so its chairs never touch; a straight
 *  one is long enough for its longer side. */
export function tableBody(table: TableForm): Body {
  if (table.kind === "round") return { round: true, r: roundRadius(table.capacity) };
  const { a, b } = sides(table);
  const along = table.kind === "top" ? table.capacity : Math.max(a, b);
  return {
    round: false,
    w: Math.max(MIN_TABLE_LENGTH_CM, CHAIR_PITCH_CM * along),
    h: TABLE_WIDTH_CM,
  };
}

/** A chair's centre from its table's centre before the table turns, and the
 *  way out from the table there. */
export interface Chair {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/**
 * Every chair of a table in seat order, from 0. A round table's start at 12
 * o'clock and run clockwise; a long table's run along side A left to right,
 * then back along side B right to left; a top table's along its one side.
 */
export function chairPositions(table: TableForm): Chair[] {
  const body = tableBody(table);
  if (body.round) {
    const ring = body.r + CHAIR_RING_CM;
    return Array.from({ length: table.capacity }, (_, i) => {
      const angle = (i / table.capacity) * 2 * Math.PI - Math.PI / 2;
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      return { x: nx * ring, y: ny * ring, nx, ny };
    });
  }
  const edge = body.h / 2 + CHAIR_RING_CM;
  const along = (i: number, count: number) => -body.w / 2 + ((i + 0.5) * body.w) / count;
  const { a, b } = sides(table);
  const sideA = Array.from({ length: a }, (_, i) => ({ x: along(i, a), y: -edge, nx: 0, ny: -1 }));
  const sideB = Array.from({ length: b }, (_, i) => ({
    x: along(b - 1 - i, b),
    y: edge,
    nx: 0,
    ny: 1,
  }));
  return [...sideA, ...sideB];
}

/** A footprint from its own centre before it turns: a circle, or a box. */
export type Local = { r: number } | { x0: number; x1: number; y0: number; y1: number };

/** A table's footprint, to its chair backs: what spacing is measured from. */
export function tableLocal(table: TableForm): Local {
  const body = tableBody(table);
  if (body.round) return { r: body.r + CHAIR_CM };
  const half = body.w / 2 + END_OVERHANG_CM;
  const front = -body.h / 2 - CHAIR_CM;
  const back = table.kind === "top" ? body.h / 2 + TOP_BACK_CM : body.h / 2 + CHAIR_CM;
  return { x0: -half, x1: half, y0: front, y1: back };
}

/** All a table draws, its chairs whole: what its focus ring goes round. */
export function drawnLocal(table: TableForm): Local {
  const body = tableBody(table);
  const reach = CHAIR_RING_CM + SEAT_R_CM;
  if (body.round) return { r: body.r + reach };
  const half = body.w / 2 + END_OVERHANG_CM;
  const back = table.kind === "top" ? body.h / 2 + TOP_BACK_CM : body.h / 2 + reach;
  return { x0: -half, x1: half, y0: -body.h / 2 - reach, y1: back };
}

/** A feature's footprint: its width across and its length down. */
export function featureLocal(feature: Pick<SeatingFeature, "widthCm" | "lengthCm">): Local {
  return {
    x0: -feature.widthCm / 2,
    x1: feature.widthCm / 2,
    y0: -feature.lengthCm / 2,
    y1: feature.lengthCm / 2,
  };
}

/** Where something stands: its centre, and its turn in degrees clockwise. */
export interface Place {
  x: number;
  y: number;
  rotation: number;
}

type Point = readonly [number, number];

/** A footprint in the room: a circle, or a polygon. */
export type Outline = { c: Point; r: number } | { p: readonly Point[] };

/** `local` stood at `at` and grown by `pad` all round. */
export function footprint(local: Local, at: Place, pad = 0): Outline {
  if ("r" in local) return { c: [at.x, at.y], r: local.r + pad };
  const angle = (at.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners: Point[] = [
    [local.x0 - pad, local.y0 - pad],
    [local.x1 + pad, local.y0 - pad],
    [local.x1 + pad, local.y1 + pad],
    [local.x0 - pad, local.y1 + pad],
  ];
  return {
    p: corners.map(([x, y]): Point => [at.x + x * cos - y * sin, at.y + x * sin + y * cos]),
  };
}

function axes(points: readonly Point[]): Point[] {
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const length = Math.hypot(ex, ey) || 1;
    return [-ey / length, ex / length];
  });
}

function project(points: readonly Point[], axis: Point): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const [x, y] of points) {
    const d = x * axis[0] + y * axis[1];
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

const apart = (a: [number, number], b: [number, number]) =>
  a[1] <= b[0] + TOLERANCE_CM || b[1] <= a[0] + TOLERANCE_CM;

function circleMeetsPolygon(circle: { c: Point; r: number }, points: readonly Point[]): boolean {
  let nearest = points[0]!;
  let best = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const d = Math.hypot(point[0] - circle.c[0], point[1] - circle.c[1]);
    if (d < best) {
      best = d;
      nearest = point;
    }
  }
  const toCorner: Point = [
    (nearest[0] - circle.c[0]) / (best || 1),
    (nearest[1] - circle.c[1]) / (best || 1),
  ];
  for (const axis of [...axes(points), toCorner]) {
    const centre = circle.c[0] * axis[0] + circle.c[1] * axis[1];
    if (apart(project(points, axis), [centre - circle.r, centre + circle.r])) return false;
  }
  return true;
}

/** Two footprints overlap by more than half a centimetre. */
export function overlaps(a: Outline, b: Outline): boolean {
  if ("r" in a && "r" in b) {
    return Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < a.r + b.r - TOLERANCE_CM;
  }
  if ("r" in a) return circleMeetsPolygon(a, (b as { p: readonly Point[] }).p);
  if ("r" in b) return circleMeetsPolygon(b, a.p);
  for (const axis of [...axes(a.p), ...axes(b.p)]) {
    if (apart(project(a.p, axis), project(b.p, axis))) return false;
  }
  return true;
}

/** A box, from its top-left to its bottom-right. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The box a footprint fills. */
export function bbox(outline: Outline): Box {
  if ("r" in outline) {
    return {
      x0: outline.c[0] - outline.r,
      x1: outline.c[0] + outline.r,
      y0: outline.c[1] - outline.r,
      y1: outline.c[1] + outline.r,
    };
  }
  const xs = outline.p.map((v) => v[0]);
  const ys = outline.p.map((v) => v[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

const boxesMeet = (a: Box, b: Box) =>
  a.x0 < b.x1 - TOLERANCE_CM &&
  b.x0 < a.x1 - TOLERANCE_CM &&
  a.y0 < b.y1 - TOLERANCE_CM &&
  b.y0 < a.y1 - TOLERANCE_CM;

const placed = (table: SeatingTable): table is SeatingTable & { xCm: number; yCm: number } =>
  table.xCm !== null && table.yCm !== null;

const bySortOrder = (tables: readonly SeatingTable[]) =>
  tables.toSorted((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Where auto-layout put each table. */
export interface Layout {
  /** Every table's centre: its stored place, or one auto-layout found. */
  at: Map<string, { x: number; y: number }>;
  /** The tables drawn where auto-layout put them, not where they are stored. */
  auto: Set<string>;
  /** The tables no clear spot was found for, drawn in the middle, in order. */
  noSpot: string[];
  /** The most places tried for any one table. */
  evaluated: number;
  /** The places tried for each table auto-layout placed, 0 for one it did
   *  not search for. */
  tries: Map<string, number>;
}

/** Something a new place must keep clear of: its footprint and that
 *  footprint's box. */
export interface Obstacle {
  outline: Outline;
  box: Box;
}

/** A centre in the room, in centimetres. */
export interface Spot {
  x: number;
  y: number;
}

/** What {@link findSpot} found: a clear spot and its footprint, or none, and
 *  how many grid places it tried. */
export interface FoundSpot {
  spot: (Spot & { obstacle: Obstacle }) | null;
  tried: number;
}

/** `outline` as an {@link Obstacle}. */
export const obstacleOf = (outline: Outline): Obstacle => ({ outline, box: bbox(outline) });

/**
 * The first spot on the room's grid, reading across then down, where `local`
 * turned `rotation` fits inside the walls and, grown by `pad`, clear of every
 * obstacle; and how many grid places it tried.
 */
export function findSpot(
  room: Room,
  local: Local,
  rotation: number,
  obstacles: readonly Obstacle[],
  pad: number,
  step = gridStep(room),
): FoundSpot {
  const size = bbox(footprint(local, { x: 0, y: 0, rotation }));
  let tried = 0;
  for (let y = step; y < room.h; y += step) {
    if (y + size.y0 < -TOLERANCE_CM || y + size.y1 > room.h + TOLERANCE_CM) continue;
    for (let x = step; x < room.w; x += step) {
      tried += 1;
      if (x + size.x0 < -TOLERANCE_CM || x + size.x1 > room.w + TOLERANCE_CM) continue;
      const outline = footprint(local, { x, y, rotation }, pad);
      const box = bbox(outline);
      if (obstacles.some((o) => boxesMeet(box, o.box) && overlaps(outline, o.outline))) continue;
      return { spot: { x, y, obstacle: { outline, box } }, tried };
    }
  }
  return { spot: null, tried };
}

/** The grid auto-layout and a new table's place are searched on. */
export function gridStep(room: Room): number {
  const count = (step: number) => (Math.ceil(room.w / step) - 1) * (Math.ceil(room.h / step) - 1);
  let step = Math.max(
    MIN_GRID_STEP_CM,
    Math.ceil(Math.sqrt((room.w * room.h) / MAX_LAYOUT_CANDIDATES)),
  );
  while (count(step) > MAX_LAYOUT_CANDIDATES) step += 1;
  return step;
}

/**
 * Places for the tables not placed yet, for drawing only: nothing is saved.
 * Placed tables and features stay where they are and are kept clear of; the
 * rest go in table order to the first spot on a grid, inside the room, clear
 * of everything before them, and a walkway clear in a real room. A table that
 * finds no spot sits in the middle; any later one at least as large both ways
 * does not search.
 */
export function autoLayout(
  room: Room,
  tables: readonly SeatingTable[],
  features: readonly SeatingFeature[],
): Layout {
  const pad = room.real ? WALKWAY_HALF_CM : 0;
  const at = new Map<string, { x: number; y: number }>();
  const auto = new Set<string>();
  const noSpot: string[] = [];
  const obstacles: Obstacle[] = [];
  const block = (outline: Outline) => obstacles.push(obstacleOf(outline));

  const ordered = bySortOrder(tables);
  for (const table of ordered) {
    if (!placed(table)) continue;
    at.set(table.id, { x: table.xCm, y: table.yCm });
    block(
      footprint(tableLocal(table), { x: table.xCm, y: table.yCm, rotation: table.rotation }, pad),
    );
  }
  for (const feature of features) {
    block(
      footprint(
        featureLocal(feature),
        { x: feature.xCm, y: feature.yCm, rotation: feature.rotation },
        pad,
      ),
    );
  }

  const step = gridStep(room);
  const failed: Array<{ w: number; h: number }> = [];
  const tries = new Map<string, number>();
  let evaluated = 0;
  for (const table of ordered) {
    if (placed(table)) continue;
    auto.add(table.id);
    const local = tableLocal(table);
    const size = bbox(footprint(local, { x: 0, y: 0, rotation: table.rotation }));
    const w = size.x1 - size.x0;
    const h = size.y1 - size.y0;
    let spot: { x: number; y: number } | null = null;
    let tried = 0;
    if (!failed.some((f) => w >= f.w && h >= f.h)) {
      const found = findSpot(room, local, table.rotation, obstacles, pad, step);
      tried = found.tried;
      if (found.spot) {
        spot = found.spot;
        obstacles.push(found.spot.obstacle);
      }
    }
    evaluated = Math.max(evaluated, tried);
    tries.set(table.id, tried);
    if (spot) {
      at.set(table.id, { x: spot.x, y: spot.y });
    } else {
      failed.push({ w, h });
      noSpot.push(table.id);
      at.set(table.id, { x: Math.round(room.w / 2), y: Math.round(room.h / 2) });
    }
  }
  return { at, auto, noSpot, evaluated, tries };
}

/** What a spacing problem is. */
export type FlagKind = "overlap" | "wall" | "walkway";

/** One spacing problem, in words. */
export interface SpacingFlag {
  ids: string[];
  kind: FlagKind;
  text: string;
}

interface Item {
  id: string;
  name: string;
  table: boolean;
  doors: boolean;
  local: Local;
  at: Place;
}

/**
 * Spacing problems between stored places only, so a table auto-layout put
 * somewhere never raises one. Any room: two footprints that overlap, and a
 * table or feature that runs past the wall (doors may: they are in it). A
 * real room also flags under a metre between chair backs where one of the
 * two is a table. Doors never flag against another feature. With `only`,
 * just the problems that item is part of, as a drag needs on every frame.
 */
export function spacingFlags(
  room: Room,
  tables: readonly SeatingTable[],
  features: readonly SeatingFeature[],
  only?: string,
): SpacingFlag[] {
  const items: Item[] = [
    ...bySortOrder(tables)
      .filter(placed)
      .map((table): Item => ({
        id: table.id,
        name: table.name,
        table: true,
        doors: false,
        local: tableLocal(table),
        at: { x: table.xCm, y: table.yCm, rotation: table.rotation },
      })),
    ...features.map((feature): Item => ({
      id: feature.id,
      name: feature.name,
      table: false,
      doors: feature.kind === "doors",
      local: featureLocal(feature),
      at: { x: feature.xCm, y: feature.yCm, rotation: feature.rotation },
    })),
  ];
  const flags: SpacingFlag[] = [];
  const outlines = items.map((item) => footprint(item.local, item.at));
  const walkways = room.real
    ? items.map((item) => footprint(item.local, item.at, WALKWAY_HALF_CM))
    : [];
  const reach = (room.real ? walkways : outlines).map(bbox);
  items.forEach((a, i) => {
    const box = bbox(outlines[i]!);
    if (
      (only === undefined || a.id === only) &&
      !a.doors &&
      (box.x0 < -TOLERANCE_CM ||
        box.y0 < -TOLERANCE_CM ||
        box.x1 > room.w + TOLERANCE_CM ||
        box.y1 > room.h + TOLERANCE_CM)
    ) {
      flags.push({ ids: [a.id], kind: "wall", text: `${a.name} runs past the wall` });
    }
    for (let j = i + 1; j < items.length; j += 1) {
      const b = items[j]!;
      if (only !== undefined && a.id !== only && b.id !== only) continue;
      if (!a.table && !b.table && (a.doors || b.doors)) continue;
      if (!boxesMeet(reach[i]!, reach[j]!)) continue;
      if (overlaps(outlines[i]!, outlines[j]!)) {
        flags.push({
          ids: [a.id, b.id],
          kind: "overlap",
          text:
            a.table && b.table
              ? `${a.name} and ${b.name}: chairs collide`
              : `${a.name} and ${b.name} overlap`,
        });
      } else if (room.real && (a.table || b.table) && overlaps(walkways[i]!, walkways[j]!)) {
        const door = a.doors ? a : b.doors ? b : null;
        flags.push({
          ids: [a.id, b.id],
          kind: "walkway",
          text: door
            ? `${(door === a ? b : a).name} is under 1 m from ${door.name}`
            : `Under 1 m to walk between ${a.name} and ${b.name}`,
        });
      }
    }
  });
  return flags;
}

/** Each flagged item's worst problem: an overlap or a wall before a walkway. */
export function flaggedIds(flags: readonly SpacingFlag[]): Map<string, "clash" | "walkway"> {
  const worst = new Map<string, "clash" | "walkway">();
  for (const flag of flags) {
    for (const id of flag.ids) {
      if (flag.kind !== "walkway") worst.set(id, "clash");
      else if (!worst.has(id)) worst.set(id, "walkway");
    }
  }
  return worst;
}

/** The spacing problems a view lists in words, and how many more it counts. */
export interface FlagList {
  lines: string[];
  more: number;
}

/** The problems listed in words, at most {@link MAX_FLAG_LINES}, and how
 *  many more there are. */
export function flagLines(flags: readonly SpacingFlag[]): FlagList {
  return {
    lines: flags.slice(0, MAX_FLAG_LINES).map((flag) => flag.text),
    more: Math.max(0, flags.length - MAX_FLAG_LINES),
  };
}

/** What the floor draws: the room and every footprint, with a margin round. */
export function floorBox(room: Room, outlines: readonly Outline[]): Box {
  const box = { x0: 0, y0: 0, x1: room.w, y1: room.h };
  for (const outline of outlines) {
    const b = bbox(outline);
    box.x0 = Math.min(box.x0, b.x0);
    box.y0 = Math.min(box.y0, b.y0);
    box.x1 = Math.max(box.x1, b.x1);
    box.y1 = Math.max(box.y1, b.y1);
  }
  return {
    x0: box.x0 - MARGIN_CM,
    y0: box.y0 - MARGIN_CM,
    x1: box.x1 + MARGIN_CM,
    y1: box.y1 + MARGIN_CM,
  };
}

/**
 * Pixels a centimetre, so `box` fills `widthPx` and stays inside
 * `heightCapPx`. A real room, or any room in a frame narrower than
 * {@link NARROW_PANEL_PX}, is never drawn under {@link MIN_PX_PER_M}: below it
 * the floor scrolls in its box. A ratio room in a wider frame always fits.
 * `null` until the panel has a width.
 */
export function floorScale(
  widthPx: number,
  heightCapPx: number,
  box: Box,
  room: Pick<Room, "real">,
): number | null {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return null;
  const metresWide = (box.x1 - box.x0) / 100;
  const metresLong = (box.y1 - box.y0) / 100;
  const fit = Math.min(
    widthPx / metresWide,
    heightCapPx > 0 ? heightCapPx / metresLong : Number.POSITIVE_INFINITY,
  );
  const least = !room.real && widthPx >= NARROW_PANEL_PX ? 0 : MIN_PX_PER_M;
  return Math.max(least, fit) / 100;
}

let graphemeSegmenter: Intl.Segmenter | undefined;

/** `text` as what reads as one character each: an emoji, a joined family, a
 *  letter and its accents. By code point where there is no `Intl.Segmenter`. */
export function graphemes(text: string): string[] {
  if (typeof Intl.Segmenter !== "function") return Array.from(text);
  graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
}

/** `text` cut to at most `most` characters, the last an ellipsis when cut;
 *  a cut never splits a character. */
export function shorten(text: string, most: number): string {
  const parts = graphemes(text);
  if (parts.length <= most) return text;
  return `${parts
    .slice(0, most - 1)
    .join("")
    .trimEnd()}…`;
}

/**
 * The width of the widest band `bandCm` tall, centred and upright, that fits
 * inside a table's top turned `turnDeg` degrees: the room its name has. 0 when
 * the top is too narrow for the band.
 */
export function nameRoom(body: Body, turnDeg: number, bandCm: number): number {
  const half = bandCm / 2;
  if (body.round) return half > body.r ? 0 : 2 * Math.sqrt(body.r ** 2 - half ** 2);
  const angle = (turnDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const along = (edge: number, across: number, run: number) => {
    const left = edge - half * across;
    if (left < 0) return 0;
    return run < 1e-9 ? Number.POSITIVE_INFINITY : left / run;
  };
  return 2 * Math.min(along(body.w / 2, sin, cos), along(body.h / 2, cos, sin));
}

/**
 * `text` as it fits `roomCm`, measured by `width`: whole when it fits,
 * otherwise the most characters that fit with an ellipsis after them, and
 * nothing when not even one does.
 */
export function fitName(text: string, roomCm: number, width: (text: string) => number): string {
  if (width(text) <= roomCm) return text;
  const parts = graphemes(text);
  const cut = (count: number) => `${parts.slice(0, count).join("").trimEnd()}…`;
  let fits = 0;
  let low = 1;
  let high = parts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (width(cut(middle)) <= roomCm) {
      fits = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return fits > 0 ? cut(fits) : "";
}

/** Where a first name beside a chair is drawn, in its table's own frame: the
 *  point its text is anchored at, the turn of its text, and the anchor. */
export interface NameSpot {
  x: number;
  y: number;
  angle: number;
  anchor: "start" | "middle" | "end";
}

/**
 * Where the first name beside `chair` goes, `sizeCm` tall, on a table turned
 * `turnDeg`. Beside a straight table it runs away from the table, across it.
 * Beside a round one it stays upright: a name left or right of its chair
 * starts {@link NAME_GAP_CM} clear of the chair's side, and one above or below
 * it is centred on it.
 */
export function nameSpot(chair: Chair, round: boolean, turnDeg: number, sizeCm: number): NameSpot {
  const out = SEAT_R_CM + NAME_GAP_CM;
  if (!round) {
    return {
      x: chair.x + chair.nx * out,
      y: chair.y + chair.ny * out,
      angle: -90,
      anchor: chair.ny < 0 ? "start" : "end",
    };
  }
  const angle = (turnDeg * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const way = { x: chair.nx * cos - chair.ny * sin, y: chair.nx * sin + chair.ny * cos };
  const anchor = way.x > 0.35 ? "start" : way.x < -0.35 ? "end" : "middle";
  const across = anchor === "middle" ? way.x * out : Math.sign(way.x) * out;
  const down = way.y * out + (anchor === "middle" ? way.y * sizeCm * 0.7 : 0);
  return {
    x: chair.x + across * cos + down * sin,
    y: chair.y - across * sin + down * cos,
    angle: -turnDeg,
    anchor,
  };
}

/**
 * The box on the floor that the first names in `names`, one a chair and
 * `null` for an empty one, take beside `table` at `at`, `sizeCm` tall with
 * their halo, each as wide as `width` says. `null` when no chair is named.
 */
export function nameReach(
  table: TableForm & Pick<SeatingTable, "rotation">,
  at: { x: number; y: number },
  names: ReadonlyArray<string | null>,
  sizeCm: number,
  width: (text: string) => number,
): Box | null {
  const round = tableBody(table).round;
  const turn = (table.rotation * Math.PI) / 180;
  const halo = (sizeCm * NAME_HALO_EM) / 2;
  const half = (sizeCm * NAME_BAND_EM) / 2 + halo;
  let reach: Box | null = null;
  for (const [index, chair] of chairPositions(table).entries()) {
    const name = names[index];
    if (!name) continue;
    const spot = nameSpot(chair, round, table.rotation, sizeCm);
    const wide = width(name);
    const from = spot.anchor === "start" ? 0 : spot.anchor === "end" ? -wide : -wide / 2;
    const x = at.x + spot.x * Math.cos(turn) - spot.y * Math.sin(turn);
    const y = at.y + spot.x * Math.sin(turn) + spot.y * Math.cos(turn);
    const run = turn + (spot.angle * Math.PI) / 180;
    for (const along of [from - halo, from + wide + halo]) {
      for (const side of [-half, half]) {
        const px = x + along * Math.cos(run) - side * Math.sin(run);
        const py = y + along * Math.sin(run) + side * Math.cos(run);
        const point = { x0: px, x1: px, y0: py, y1: py };
        reach = reach ? joinBox(reach, point) : point;
      }
    }
  }
  return reach;
}

/** The smallest box holding both `a` and `b`. */
export function joinBox(a: Box, b: Box): Box {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

/** The guest in each chair of a table, `null` for an empty one. A guest with
 *  no chair, one past the last, or one an earlier guest holds is in none. */
export function chairsOf(
  capacity: number,
  guests: readonly SeatingGuest[],
): Array<SeatingGuest | null> {
  const chairs: Array<SeatingGuest | null> = Array.from({ length: capacity }, () => null);
  for (const guest of guests) {
    const seat = guest.seat;
    if (seat === null || !Number.isInteger(seat) || seat < 0 || seat >= capacity) continue;
    if (chairs[seat] === null) chairs[seat] = guest;
  }
  return chairs;
}
