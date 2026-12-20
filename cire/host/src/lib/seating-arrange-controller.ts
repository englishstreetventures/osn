import {
  SeatingRequestError,
  type SeatingChart,
  type SeatingFeature,
  type SeatingTable,
  type SeatingTableKind,
} from "./seating-api";
import {
  applyChange,
  bulkCount,
  invert,
  type LayoutChange,
  MAX_TABLES_PER_PLAN,
  mergeChanges,
  nextTableNames,
  pinAuto,
  placeFeature,
  placeMany,
  type Snapshot,
  FEATURE_DEFAULTS,
  type FeatureKind,
} from "./seating-arrange";
import { autoLayout, roomSize } from "./seating-floor";
import {
  type ArrangeOp,
  createArrangeQueue,
  createHistory,
  type FeatureSpec,
  type HistoryEntry,
  QueueDropped,
  QueueReset,
  type TableSpec,
} from "./seating-history";

/** The writes Arrange sends, bound to the wedding. */
export interface ArrangeApi {
  saveLayout(planId: string, change: LayoutChange): Promise<void>;
  createTable(planId: string, spec: TableSpec): Promise<SeatingTable>;
  deleteTable(tableId: string, options: { ifEmpty: boolean }): Promise<void>;
  createFeature(planId: string, spec: FeatureSpec): Promise<SeatingFeature>;
  deleteFeature(featureId: string): Promise<void>;
}

type Answer = void | SeatingTable | SeatingFeature;

interface Deps {
  api: ArrangeApi;
  chart: () => SeatingChart | null;
  setChart: (next: (chart: SeatingChart) => SeatingChart) => void;
  /** Says a sentence in Seating's status line. */
  say: (text: string) => void;
  /** Reads the chart again from the API. */
  reload: () => Promise<void> | void;
}

const roomOf = (chart: SeatingChart) =>
  chart.plans.find((plan) => plan.id === chart.planId)?.room ?? {
    ratio: "3:2",
    widthCm: null,
    lengthCm: null,
  };

const snapshotOf = (chart: SeatingChart): Snapshot => ({
  room: roomOf(chart),
  tables: chart.tables,
  features: chart.features,
});

const withSnapshot = (chart: SeatingChart, next: Snapshot): SeatingChart => ({
  ...chart,
  plans: chart.plans.map((plan) =>
    plan.id === chart.planId ? { ...plan, room: next.room } : plan,
  ),
  tables: next.tables,
  features: next.features,
});

const nameList = (names: readonly string[]) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const keptWords = (names: readonly string[]) =>
  `${nameList(names)} ${names.length === 1 ? "has guests now, so it stays" : "have guests now, so they stay"}.`;

class StepKept extends Error {
  constructor(
    public kept: string[],
    public removed: number,
  ) {
    super("kept");
  }
}

/**
 * Arrange mode's writes: each change drawn at once, sent through one queue,
 * and kept for undo. Before any change, tables auto-layout placed are saved
 * where they are drawn, in the same undo step, so nothing jumps after. A
 * write the API refuses as stale, or one that fails, reloads the floor and
 * forgets every step, since each was built on what the page believed.
 */
export function createArrangeController(deps: Deps) {
  const history = createHistory();
  const queue = createArrangeQueue<Answer>((op: ArrangeOp) => send(op));
  let version = 0;
  const listeners = new Set<() => void>();
  const changed = () => {
    version += 1;
    for (const listener of listeners) listener();
  };

  const planId = () => deps.chart()?.planId ?? null;

  function apply(change: LayoutChange) {
    deps.setChart((chart) => withSnapshot(chart, applyChange(snapshotOf(chart), change)));
  }

  async function send(op: ArrangeOp): Promise<Answer> {
    const plan = planId();
    if (!plan) throw new QueueReset();
    switch (op.type) {
      case "layout":
        return deps.api.saveLayout(plan, op.change);
      case "createTable":
        return deps.api.createTable(plan, op.spec);
      case "createFeature":
        return deps.api.createFeature(plan, op.spec);
      case "deleteFeature":
        return deps.api.deleteFeature(op.ref);
      case "deleteTable":
        return deps.api.deleteTable(op.ref, { ifEmpty: true });
      case "batch":
        throw new Error("a batch is run a step at a time");
    }
  }

  function pins(): LayoutChange | null {
    const chart = deps.chart();
    if (!chart) return null;
    const snapshot = snapshotOf(chart);
    const layout = autoLayout(roomSize(snapshot.room), snapshot.tables, snapshot.features);
    const tables = pinAuto(layout, snapshot.tables);
    return tables.length > 0 ? { tables, features: [] } : null;
  }

  function failed(error: unknown) {
    if (error instanceof QueueReset || error instanceof QueueDropped) return;
    history.clear();
    changed();
    if (error instanceof SeatingRequestError && error.status === 429) {
      deps.say("Too many changes at once; the floor is up to date again.");
    } else if (
      error instanceof SeatingRequestError &&
      error.status === 404 &&
      error.code === null
    ) {
      deps.say("This needs the latest version of Cire: reload the page.");
    } else if (
      error instanceof SeatingRequestError &&
      (error.status === 409 || error.status === 404)
    ) {
      deps.say("Something on this floor changed elsewhere; it is up to date again.");
    } else {
      deps.say("That change could not be saved; the floor is up to date again.");
    }
    void deps.reload();
  }

  async function runLayout(change: LayoutChange) {
    apply(change);
    await queue.run({ type: "layout", change });
  }

  async function createTable(spec: TableSpec, ref = ""): Promise<SeatingTable> {
    const made = (await queue.run({ type: "createTable", ref, spec })) as SeatingTable;
    deps.setChart((chart) => ({ ...chart, tables: [...chart.tables, made] }));
    return made;
  }

  async function createFeature(spec: FeatureSpec, ref = ""): Promise<SeatingFeature> {
    const made = (await queue.run({ type: "createFeature", ref, spec })) as SeatingFeature;
    deps.setChart((chart) => ({ ...chart, features: [...chart.features, made] }));
    return made;
  }

  async function removeTables(ids: readonly string[]) {
    const kept: string[] = [];
    let removed = 0;
    for (const id of ids) {
      const name = deps.chart()?.tables.find((t) => t.id === id)?.name ?? "A table";
      try {
        // eslint-disable-next-line no-await-in-loop
        await queue.run({ type: "deleteTable", ref: id });
        deps.setChart((chart) => ({ ...chart, tables: chart.tables.filter((t) => t.id !== id) }));
        removed += 1;
      } catch (error) {
        if (error instanceof SeatingRequestError && error.code === "table_not_empty")
          kept.push(name);
        else throw error;
      }
    }
    if (kept.length > 0) throw new StepKept(kept, removed);
  }

  async function run(op: ArrangeOp): Promise<void> {
    switch (op.type) {
      case "layout":
        return runLayout(op.change);
      case "batch": {
        const deletes = op.ops.filter((o) => o.type === "deleteTable").map((o) => o.ref);
        let kept: StepKept | null = null;
        if (deletes.length > 0) {
          try {
            await removeTables(deletes);
          } catch (error) {
            if (error instanceof StepKept) kept = error;
            else throw error;
          }
        }
        // eslint-disable-next-line no-await-in-loop
        for (const inner of op.ops) if (inner.type !== "deleteTable") await run(inner);
        if (kept) throw kept;
        return;
      }
      case "createTable": {
        const made = await createTable(op.spec, op.ref);
        if (made.id !== op.ref) history.remapId(op.ref, made.id);
        return;
      }
      case "createFeature": {
        const made = await createFeature(op.spec, op.ref);
        if (made.id !== op.ref) history.remapId(op.ref, made.id);
        return;
      }
      case "deleteTable":
        return removeTables([op.ref]);
      case "deleteFeature":
        await queue.run(op);
        deps.setChart((chart) => ({
          ...chart,
          features: chart.features.filter((f) => f.id !== op.ref),
        }));
        return;
    }
  }

  async function step(entry: HistoryEntry, op: ArrangeOp, words: string) {
    try {
      await run(op);
      deps.say(words);
    } catch (error) {
      if (error instanceof StepKept) {
        history.drop(entry);
        changed();
        deps.say(
          error.removed === 0
            ? `Couldn't undo: ${keptWords(error.kept)}`
            : `Removed ${error.removed} ${error.removed === 1 ? "table" : "tables"}. ${keptWords(error.kept)}`,
        );
        return;
      }
      failed(error);
    }
  }

  return {
    history,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
    canUndo: () => history.canUndo(),
    canRedo: () => history.canRedo(),

    async commit(change: LayoutChange, label: string, key?: string) {
      const pinned = pins();
      const full = pinned ? mergeChanges(pinned, change) : change;
      history.push({
        label,
        key,
        forward: { type: "layout", change: full },
        inverse: { type: "layout", change: invert(full) },
      });
      changed();
      try {
        await runLayout(full);
      } catch (error) {
        failed(error);
      }
    },

    async addTables(kind: SeatingTableKind, count: number, capacity: number) {
      const chart = deps.chart();
      if (!chart?.planId) return;
      const snapshot = snapshotOf(chart);
      const want = bulkCount(Math.floor(count), snapshot.tables.length);
      if (want === 0) {
        deps.say(`No table added: a plan holds ${MAX_TABLES_PER_PLAN} at most.`);
        return;
      }
      const room = roomSize(snapshot.room);
      const layout = autoLayout(room, snapshot.tables, snapshot.features);
      const specs = Array.from({ length: want }, () => ({ kind, capacity }));
      const spots = placeMany(room, layout, snapshot.tables, snapshot.features, specs);
      const names = nextTableNames(snapshot.tables, want);
      const pinned = pins();
      const made: SeatingTable[] = [];
      let stopped: string | null = null;
      try {
        if (pinned) await runLayout(pinned);
        for (let i = 0; i < want; i += 1) {
          const spot = spots[i] ?? { x: Math.round(room.w / 2), y: Math.round(room.h / 2) };
          try {
            made.push(
              // eslint-disable-next-line no-await-in-loop
              await createTable({
                name: names[i]!,
                capacity,
                kind,
                xCm: spot.x,
                yCm: spot.y,
                rotation: 0,
              }),
            );
          } catch (error) {
            if (error instanceof SeatingRequestError && error.code === "table_limit") {
              stopped = `a plan holds ${MAX_TABLES_PER_PLAN} at most`;
              break;
            }
            throw error;
          }
        }
      } catch (error) {
        failed(error);
        return;
      }
      if (made.length === 0 && !pinned) {
        if (stopped) deps.say(`No table added: ${stopped}.`);
        return;
      }
      const creates: ArrangeOp[] = made.map((t) => ({
        type: "createTable",
        ref: t.id,
        spec: {
          name: t.name,
          capacity: t.capacity,
          kind: t.kind,
          xCm: t.xCm!,
          yCm: t.yCm!,
          rotation: t.rotation,
        },
      }));
      const deletes: ArrangeOp[] = made
        .toReversed()
        .map((t) => ({ type: "deleteTable", ref: t.id }));
      const label = made.length === 1 ? `Added ${made[0]!.name}` : `Added ${made.length} tables`;
      history.push({
        label,
        forward: {
          type: "batch",
          ops: [...(pinned ? [{ type: "layout", change: pinned } as const] : []), ...creates],
        },
        inverse: {
          type: "batch",
          ops: [
            ...deletes,
            ...(pinned ? [{ type: "layout", change: invert(pinned) } as const] : []),
          ],
        },
      });
      changed();
      deps.say(
        stopped
          ? `Added ${made.length} of ${want} tables: ${stopped}.`
          : made.length === 1
            ? `Added ${made[0]!.name}.`
            : `Added ${made.length} tables.`,
      );
    },

    async addFeature(kind: FeatureKind) {
      const chart = deps.chart();
      if (!chart?.planId) return;
      const snapshot = snapshotOf(chart);
      const room = roomSize(snapshot.room);
      const layout = autoLayout(room, snapshot.tables, snapshot.features);
      const d = FEATURE_DEFAULTS[kind];
      const spot = placeFeature(room, layout, snapshot.tables, snapshot.features, d);
      const pinned = pins();
      try {
        if (pinned) await runLayout(pinned);
        const made = await createFeature({
          kind,
          name: d.name,
          xCm: spot.x,
          yCm: spot.y,
          rotation: 0,
          widthCm: d.widthCm,
          lengthCm: d.lengthCm,
        });
        const spec = {
          kind,
          name: made.name,
          xCm: made.xCm,
          yCm: made.yCm,
          rotation: made.rotation,
          widthCm: made.widthCm,
          lengthCm: made.lengthCm,
        };
        history.push({
          label: `Added ${made.name}`,
          forward: {
            type: "batch",
            ops: [
              ...(pinned ? [{ type: "layout", change: pinned } as const] : []),
              { type: "createFeature", ref: made.id, spec },
            ],
          },
          inverse: {
            type: "batch",
            ops: [
              { type: "deleteFeature", ref: made.id, spec },
              ...(pinned ? [{ type: "layout", change: invert(pinned) } as const] : []),
            ],
          },
        });
        changed();
        deps.say(`Added ${made.name}.`);
      } catch (error) {
        failed(error);
      }
    },

    async deleteFeature(featureId: string) {
      const feature = deps.chart()?.features.find((f) => f.id === featureId);
      if (!feature) return;
      const { id: _id, ...spec } = feature;
      try {
        await run({ type: "deleteFeature", ref: featureId });
        history.push({
          label: `Deleted ${feature.name}`,
          forward: { type: "deleteFeature", ref: featureId, spec },
          inverse: { type: "createFeature", ref: featureId, spec },
        });
        changed();
        deps.say(`Deleted ${feature.name}.`);
      } catch (error) {
        failed(error);
      }
    },

    async undo() {
      const entry = history.undo();
      if (!entry) return;
      changed();
      await step(entry, entry.inverse, `Undone: ${entry.label}`);
    },

    async redo() {
      const entry = history.redo();
      if (!entry) return;
      changed();
      await step(entry, entry.forward, `Redone: ${entry.label}`);
    },

    tableDeleted(tableId: string) {
      history.dropNaming(tableId);
      changed();
    },

    reset() {
      queue.reset();
      history.clear();
      changed();
    },
  };
}

export type ArrangeController = ReturnType<typeof createArrangeController>;
