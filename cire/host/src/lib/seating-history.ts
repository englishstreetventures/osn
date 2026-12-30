import { epochMilliseconds } from "@shared/temporal/now";

import type { RestoreSpec, SeatingTableKind } from "./seating-api";
import { type FeatureKind, type LayoutChange, mergeChanges } from "./seating-arrange";
import type { GuestChair, SeatMove } from "./seating-seats";

/** A new table, as the API creates it; one added from the list has no place. */
export interface TableSpec {
  name: string;
  capacity: number;
  kind: SeatingTableKind;
  xCm: number | null;
  yCm: number | null;
  rotation: number;
}

/** A new feature, as the API creates it. */
export interface FeatureSpec {
  kind: FeatureKind;
  name: string;
  xCm: number;
  yCm: number;
  rotation: number;
  widthCm: number;
  lengthCm: number;
}

/**
 * One write Seating sends. `ref` names the row a create made, or the row a
 * delete removes; when a redo makes it again under a new id, every entry is
 * told through {@link History.remapId}. `seats` moves guests, guarded by
 * where each was; `seatOne` seats one guest at a table's chair the API
 * picks, and is never kept for undo; `removeTable` deletes a table and the
 * guests it expects there, `restoreTable` puts it back with them; `addTable`
 * is a table added from the list; `order` is the tables' order, from `was`.
 * A `deleteTable` with `expect` deletes only while exactly those guests sit
 * there.
 */
export type ArrangeOp =
  | { type: "layout"; change: LayoutChange }
  | { type: "createTable"; ref: string; spec: TableSpec }
  | { type: "deleteTable"; ref: string; expect?: GuestChair[] }
  | { type: "createTables"; refs: string[]; specs: TableSpec[] }
  | { type: "deleteTables"; refs: string[] }
  | { type: "createFeature"; ref: string; spec: FeatureSpec }
  | { type: "deleteFeature"; ref: string; spec?: FeatureSpec }
  | { type: "batch"; ops: ArrangeOp[] }
  | { type: "seats"; moves: SeatMove[] }
  | { type: "seatOne"; guestId: string; tableId: string | null; seat?: number }
  | { type: "addTable"; ref: string; spec: TableSpec }
  | { type: "removeTable"; ref: string; expect: GuestChair[] }
  | { type: "restoreTable"; ref: string; spec: RestoreSpec; seats: GuestChair[] }
  | { type: "order"; ids: string[]; was: string[] };

/** One undoable change: what it did, and what undoes it. */
export interface HistoryEntry {
  label: string;
  /** Changes with one key inside {@link COALESCE_MS} undo as one. */
  key?: string;
  forward: ArrangeOp;
  inverse: ArrangeOp;
}

/** Most changes kept for undo. */
export const MAX_HISTORY = 100;
/** Repeats of one change this close together undo as one. */
export const COALESCE_MS = 1200;

const swapId = (id: string | null, from: string, to: string) => (id === from ? to : id);

/** `moves` with every table id `from` read as `to`. */
export const remapMoves = (moves: readonly SeatMove[], from: string, to: string): SeatMove[] =>
  moves.map((m) => ({
    ...m,
    tableId: swapId(m.tableId, from, to),
    was: { ...m.was, tableId: swapId(m.was.tableId, from, to) },
  }));

function remap(op: ArrangeOp, from: string, to: string): ArrangeOp {
  switch (op.type) {
    case "seats":
      return { type: "seats", moves: remapMoves(op.moves, from, to) };
    case "seatOne":
      return { ...op, tableId: swapId(op.tableId, from, to) };
    case "order":
      return {
        type: "order",
        ids: op.ids.map((id) => (id === from ? to : id)),
        was: op.was.map((id) => (id === from ? to : id)),
      };
    case "layout":
      return {
        type: "layout",
        change: {
          ...op.change,
          tables: op.change.tables.map((t) => (t.id === from ? { ...t, id: to } : t)),
          features: op.change.features.map((f) => (f.id === from ? { ...f, id: to } : f)),
        },
      };
    case "batch":
      return { type: "batch", ops: op.ops.map((inner) => remap(inner, from, to)) };
    case "createTables":
    case "deleteTables":
      return op.refs.includes(from)
        ? { ...op, refs: op.refs.map((ref) => (ref === from ? to : ref)) }
        : op;
    default:
      return op.ref === from ? { ...op, ref: to } : op;
  }
}

function names(op: ArrangeOp, id: string): boolean {
  switch (op.type) {
    case "seats":
      return op.moves.some((m) => m.tableId === id || m.was.tableId === id);
    case "seatOne":
      return op.tableId === id;
    case "order":
      return op.ids.indexOf(id) !== op.was.indexOf(id);
    case "layout":
      return (
        op.change.tables.some((t) => t.id === id) || op.change.features.some((f) => f.id === id)
      );
    case "batch":
      return op.ops.some((inner) => names(inner, id));
    case "createTables":
    case "deleteTables":
      return op.refs.includes(id);
    default:
      return op.ref === id;
  }
}

/** Undo and redo for Seating's floor and seat changes, held in the page: it
 *  is forgotten on reload, and on any change of plan or event. */
export function createHistory(
  options: { max?: number; coalesceMs?: number; now?: () => number } = {},
) {
  const max = options.max ?? MAX_HISTORY;
  const coalesceMs = options.coalesceMs ?? COALESCE_MS;
  const now = options.now ?? epochMilliseconds;
  let past: Array<HistoryEntry & { at: number }> = [];
  let future: HistoryEntry[] = [];

  return {
    push(entry: HistoryEntry) {
      future = [];
      const top = past[past.length - 1];
      const t = now();
      if (
        top &&
        entry.key !== undefined &&
        top.key === entry.key &&
        t - top.at <= coalesceMs &&
        top.forward.type === "layout" &&
        entry.forward.type === "layout" &&
        top.inverse.type === "layout" &&
        entry.inverse.type === "layout"
      ) {
        past[past.length - 1] = {
          ...entry,
          forward: {
            type: "layout",
            change: mergeChanges(top.forward.change, entry.forward.change),
          },
          inverse: {
            type: "layout",
            change: mergeChanges(entry.inverse.change, top.inverse.change),
          },
          at: t,
        };
        return;
      }
      past.push({ ...entry, at: t });
      if (past.length > max) past = past.slice(past.length - max);
    },
    undo(): HistoryEntry | null {
      const top = past.pop();
      if (!top) return null;
      const { at: _at, ...entry } = top;
      future.push(entry);
      return entry;
    },
    redo(): HistoryEntry | null {
      const top = future.pop();
      if (!top) return null;
      past.push({ ...top, at: Number.NEGATIVE_INFINITY });
      return top;
    },
    drop(entry: HistoryEntry) {
      past = past.filter((e) => e.label !== entry.label || e.forward !== entry.forward);
      future = future.filter(
        (e) => e !== entry && (e.label !== entry.label || e.forward !== entry.forward),
      );
    },
    remapId(from: string, to: string) {
      past = past.map((e) => ({
        ...e,
        forward: remap(e.forward, from, to),
        inverse: remap(e.inverse, from, to),
      }));
      future = future.map((e) => ({
        ...e,
        forward: remap(e.forward, from, to),
        inverse: remap(e.inverse, from, to),
      }));
    },
    dropNaming(id: string) {
      past = past.filter((e) => !names(e.forward, id) && !names(e.inverse, id));
      future = future.filter((e) => !names(e.forward, id) && !names(e.inverse, id));
    },
    clear() {
      past = [];
      future = [];
    },
    save(): HistoryState {
      return { past: [...past], future: [...future] };
    },
    restore(state: HistoryState) {
      past = [...state.past];
      future = [...state.future];
    },
    rewrite(fn: (entry: HistoryEntry) => HistoryEntry) {
      past = past.map((e) => ({ ...fn(e), at: e.at }));
      future = future.map(fn);
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    size: () => past.length,
  };
}

export type History = ReturnType<typeof createHistory>;

/** What {@link History.save} hands back. */
export interface HistoryState {
  past: ReadonlyArray<HistoryEntry & { at: number }>;
  future: readonly HistoryEntry[];
}

/** A write the queue dropped because one before it failed. */
export class QueueDropped extends Error {
  constructor() {
    super("dropped after an earlier write failed");
  }
}

/** A write whose plan is no longer on screen. */
export class QueueReset extends Error {
  constructor() {
    super("the plan changed");
  }
}

interface Waiting<R> {
  op: ArrangeOp;
  settle: Array<{ resolve: (value: R) => void; reject: (error: unknown) => void }>;
}

/**
 * Arrange's writes, one at a time, in order. Layout writes that wait
 * together go as one. A failure drops everything waiting behind it, since
 * each was built on the one that failed, and calls `onDrop` when it dropped
 * anything, so the page can read the floor again; {@link reset} drops
 * everything for a plan no longer on screen, the write in flight included.
 * The next write goes once the last one's caller has drawn its answer, so a
 * write built when it is sent sees it.
 */
export function createArrangeQueue<R>(
  send: (op: ArrangeOp) => Promise<R>,
  options: { onDrop?: () => void } = {},
) {
  let waiting: Array<Waiting<R>> = [];
  let busy = false;
  let generation = 0;

  const dropAll = (error: () => Error) => {
    const dropped = waiting;
    waiting = [];
    for (const w of dropped) for (const s of w.settle) s.reject(error());
  };

  const pump = async () => {
    if (busy) return;
    const next = waiting.shift();
    if (!next) return;
    busy = true;
    const mine = generation;
    try {
      const result = await send(next.op);
      if (mine !== generation) throw new QueueReset();
      for (const s of next.settle) s.resolve(result);
    } catch (error) {
      for (const s of next.settle) s.reject(mine !== generation ? new QueueReset() : error);
      if (mine === generation && waiting.length > 0) {
        dropAll(() => new QueueDropped());
        options.onDrop?.();
      }
    } finally {
      busy = false;
      queueMicrotask(() => void pump());
    }
  };

  return {
    run(op: ArrangeOp): Promise<R> {
      return new Promise<R>((resolve, reject) => {
        const last = waiting[waiting.length - 1];
        if (last && last.op.type === "layout" && op.type === "layout") {
          last.op = { type: "layout", change: mergeChanges(last.op.change, op.change) };
          last.settle.push({ resolve, reject });
        } else {
          waiting.push({ op, settle: [{ resolve, reject }] });
        }
        void pump();
      });
    },
    reset() {
      generation += 1;
      dropAll(() => new QueueReset());
    },
    idle: () => !busy && waiting.length === 0,
  };
}

export type ArrangeQueue<R> = ReturnType<typeof createArrangeQueue<R>>;
