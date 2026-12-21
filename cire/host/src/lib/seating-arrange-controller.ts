import {
  LAYOUT_BUDGET_WORDS,
  SeatingRequestError,
  type SeatingChart,
  type SeatingFeature,
  type SeatingRoom,
  type SeatingTable,
  type SeatingTableKind,
} from "./seating-api";
import {
  applyChange,
  bulkCount,
  invert,
  isEmptyChange,
  type LayoutChange,
  MAX_TABLES_PER_PLAN,
  mergeChanges,
  nextTableNames,
  pinAuto,
  placeFeature,
  placeMany,
  problemWords,
  roomChange,
  type Snapshot,
  FEATURE_DEFAULTS,
  type FeatureKind,
} from "./seating-arrange";
import { autoLayout, type Layout, roomSize, spacingFlags } from "./seating-floor";
import {
  type ArrangeOp,
  createArrangeQueue,
  createHistory,
  type FeatureSpec,
  type HistoryEntry,
  type HistoryState,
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
  createTables?(planId: string, specs: TableSpec[]): Promise<SeatingTable[]>;
  deleteTables?(planId: string, ids: string[]): Promise<BulkRemoved>;
}

/** What a bulk delete answers: the tables it removed, and those it kept
 *  because someone sits there. */
export interface BulkRemoved {
  removed: string[];
  kept: string[];
}

type Answer = void | SeatingTable | SeatingFeature | SeatingTable[] | BulkRemoved;

interface Deps {
  api: ArrangeApi;
  chart: () => SeatingChart | null;
  setChart: (next: (chart: SeatingChart) => SeatingChart) => void;
  say: (text: string) => void;
  reload: () => Promise<void> | void;
}

interface Journal {
  drawn: LayoutChange[];
  landed: number;
}

interface Widened {
  change: LayoutChange;
  extra: LayoutChange | null;
}

const journal = (): Journal => ({ drawn: [], landed: 0 });

const NO_LAYOUT: Layout = {
  at: new Map(),
  auto: new Set(),
  noSpot: [],
  evaluated: 0,
  tries: new Map(),
};

const UP_TO_DATE = "The floor is up to date again.";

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

const refusedWith = (error: unknown, code: string) =>
  error instanceof SeatingRequestError && error.status === 409 && error.code === code;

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
 * forgets every step, since each was built on what the page believed; so
 * does any refusal that dropped writes waiting behind it. A write refused
 * for the wedding's daily arranging limit changed nothing, so its drawing
 * and its step are taken back and the rest of the history stays.
 */
export function createArrangeController(deps: Deps) {
  const history = createHistory();
  let dropped = false;
  const queue = createArrangeQueue<Answer>((op: ArrangeOp) => send(op), {
    onDrop: () => {
      dropped = true;
    },
  });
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

  function spacing(): string {
    const chart = deps.chart();
    if (!chart) return "";
    return problemWords(spacingFlags(roomSize(roomOf(chart)), chart.tables, chart.features));
  }

  function widen(change: LayoutChange): Widened {
    const chart = deps.chart();
    if (!change.room || !chart) return { change, extra: null };
    const tables = new Set(change.tables.map((t) => t.id));
    const features = new Set(change.features.map((f) => f.id));
    const { was, ...to } = change.room;
    const missed = roomChange(
      {
        room: was,
        tables: chart.tables.filter((t) => !tables.has(t.id) && t.xCm !== null),
        features: chart.features.filter((f) => !features.has(f.id)),
      },
      NO_LAYOUT,
      to,
    );
    const extra: LayoutChange = { tables: missed.tables, features: missed.features };
    if (isEmptyChange(extra)) return { change, extra: null };
    apply(extra);
    const at = new Map<string, { xCm: number; yCm: number }>();
    for (const t of extra.tables) at.set(t.id, { xCm: t.xCm!, yCm: t.yCm! });
    for (const f of extra.features) at.set(f.id, { xCm: f.xCm, yCm: f.yCm });
    const respec = (op: ArrangeOp): ArrangeOp => {
      switch (op.type) {
        case "batch":
          return { type: "batch", ops: op.ops.map(respec) };
        case "createTable":
        case "createFeature":
          return at.has(op.ref)
            ? ({ ...op, spec: { ...op.spec, ...at.get(op.ref) } } as ArrangeOp)
            : op;
        case "createTables":
          return op.refs.some((ref) => at.has(ref))
            ? { ...op, specs: op.specs.map((spec, i) => ({ ...spec, ...at.get(op.refs[i]!) })) }
            : op;
        default:
          return op;
      }
    };
    history.rewrite((entry) => ({
      ...entry,
      forward: respec(entry.forward),
      inverse: respec(entry.inverse),
    }));
    return { change: mergeChanges(change, extra), extra };
  }

  async function send(op: ArrangeOp): Promise<Answer> {
    const plan = planId();
    if (!plan) throw new QueueReset();
    switch (op.type) {
      case "layout": {
        const { change, extra } = widen(op.change);
        if (isEmptyChange(change)) return;
        try {
          return await deps.api.saveLayout(plan, change);
        } catch (error) {
          if (extra) apply(invert(extra));
          throw error;
        }
      }
      case "createTable":
        return deps.api.createTable(plan, op.spec);
      case "createTables":
        return deps.api.createTables!(plan, op.specs);
      case "createFeature":
        return deps.api.createFeature(plan, op.spec);
      case "deleteFeature":
        return deps.api.deleteFeature(op.ref);
      case "deleteTable":
        return deps.api.deleteTable(op.ref, { ifEmpty: true });
      case "deleteTables":
        return deps.api.deleteTables!(plan, op.refs);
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

  function resync(words: string) {
    dropped = false;
    history.clear();
    changed();
    deps.say(words);
    void deps.reload();
  }

  function refused(words: string) {
    if (dropped) resync(`${words} ${UP_TO_DATE}`);
    else deps.say(words);
  }

  let undoing: { error: unknown; restores: Array<() => void> } | null = null;

  function takeBack(error: unknown, restore: () => void) {
    if (undoing && undoing.error === error) {
      undoing.restores.push(restore);
      return;
    }
    undoing = { error, restores: [restore] };
    setTimeout(() => {
      const pending = undoing;
      undoing = null;
      if (!pending) return;
      if (dropped) {
        resync(`${LAYOUT_BUDGET_WORDS} ${UP_TO_DATE}`);
        return;
      }
      for (const back of pending.restores.toReversed()) back();
      changed();
      deps.say(LAYOUT_BUDGET_WORDS);
    }, 0);
  }

  function failed(error: unknown, restore?: () => void) {
    if (error instanceof QueueReset || error instanceof QueueDropped) return;
    if (refusedWith(error, "layout_budget")) {
      if (restore) takeBack(error, restore);
      else resync(`${LAYOUT_BUDGET_WORDS} ${UP_TO_DATE}`);
      return;
    }
    if (error instanceof SeatingRequestError && error.status === 429) {
      resync("Too many changes at once; the floor is up to date again.");
    } else if (
      error instanceof SeatingRequestError &&
      error.status === 404 &&
      error.code === null
    ) {
      resync("This needs the latest version of Cire: reload the page.");
    } else if (
      error instanceof SeatingRequestError &&
      (error.status === 409 || error.status === 404)
    ) {
      resync("Something on this floor changed elsewhere; it is up to date again.");
    } else {
      resync("That change could not be saved; the floor is up to date again.");
    }
  }

  const undraw = (log: Journal, saved?: HistoryState) =>
    log.landed > 0
      ? undefined
      : () => {
          for (const change of log.drawn.toReversed()) apply(invert(change));
          if (saved) history.restore(saved);
        };

  async function runLayout(change: LayoutChange, log: Journal) {
    apply(change);
    log.drawn.push(change);
    await queue.run({ type: "layout", change });
    log.landed += 1;
  }

  async function createTable(spec: TableSpec, log: Journal, ref = ""): Promise<SeatingTable> {
    const made = (await queue.run({ type: "createTable", ref, spec })) as SeatingTable;
    log.landed += 1;
    deps.setChart((chart) => ({ ...chart, tables: [...chart.tables, made] }));
    return made;
  }

  async function createTables(
    specs: TableSpec[],
    log: Journal,
    refs: string[] = [],
  ): Promise<SeatingTable[]> {
    const made = (await queue.run({ type: "createTables", refs, specs })) as SeatingTable[];
    log.landed += 1;
    deps.setChart((chart) => ({ ...chart, tables: [...chart.tables, ...made] }));
    return made;
  }

  async function createFeature(spec: FeatureSpec, log: Journal, ref = ""): Promise<SeatingFeature> {
    const made = (await queue.run({ type: "createFeature", ref, spec })) as SeatingFeature;
    log.landed += 1;
    deps.setChart((chart) => ({ ...chart, features: [...chart.features, made] }));
    return made;
  }

  const nameOf = (id: string) => deps.chart()?.tables.find((t) => t.id === id)?.name ?? "A table";

  async function removeTables(ids: readonly string[], log: Journal) {
    const kept: string[] = [];
    let removed = 0;
    for (const id of ids) {
      const name = nameOf(id);
      try {
        // oxlint-disable-next-line no-await-in-loop -- the queue sends one write at a time, in order
        await queue.run({ type: "deleteTable", ref: id });
        log.landed += 1;
        deps.setChart((chart) => ({ ...chart, tables: chart.tables.filter((t) => t.id !== id) }));
        removed += 1;
      } catch (error) {
        if (refusedWith(error, "table_not_empty")) kept.push(name);
        else throw error;
      }
    }
    if (kept.length > 0) throw new StepKept(kept, removed);
  }

  async function removeTablesAtOnce(ids: string[], log: Journal) {
    const names = new Map(ids.map((id) => [id, nameOf(id)]));
    const answer = (await queue.run({ type: "deleteTables", refs: ids })) as BulkRemoved;
    log.landed += 1;
    const stays = new Set(answer.kept);
    deps.setChart((chart) => ({
      ...chart,
      tables: chart.tables.filter((t) => stays.has(t.id) || !names.has(t.id)),
    }));
    if (answer.kept.length > 0) {
      throw new StepKept(
        answer.kept.map((id) => names.get(id) ?? "A table"),
        answer.removed.length,
      );
    }
  }

  async function run(op: ArrangeOp, log: Journal): Promise<void> {
    switch (op.type) {
      case "layout":
        return runLayout(op.change, log);
      case "batch": {
        let kept: StepKept | null = null;
        const keep = async (work: Promise<void>) => {
          try {
            await work;
          } catch (error) {
            if (!(error instanceof StepKept)) throw error;
            kept = kept
              ? new StepKept([...kept.kept, ...error.kept], kept.removed + error.removed)
              : error;
          }
        };
        const deletes = op.ops.filter((o) => o.type === "deleteTable").map((o) => o.ref);
        if (deletes.length > 0) await keep(removeTables(deletes, log));
        for (const inner of op.ops) {
          if (inner.type === "deleteTable") continue;
          // oxlint-disable-next-line no-await-in-loop -- a step's writes go in order through the one queue
          await (inner.type === "deleteTables" ? keep(run(inner, log)) : run(inner, log));
        }
        if (kept) throw kept;
        return;
      }
      case "createTable": {
        const made = await createTable(op.spec, log, op.ref);
        if (made.id !== op.ref) history.remapId(op.ref, made.id);
        return;
      }
      case "createTables": {
        const made = await createTables(op.specs, log, op.refs);
        op.refs.forEach((ref, i) => {
          const id = made[i]?.id;
          if (id !== undefined && id !== ref) history.remapId(ref, id);
        });
        return;
      }
      case "createFeature": {
        const made = await createFeature(op.spec, log, op.ref);
        if (made.id !== op.ref) history.remapId(op.ref, made.id);
        return;
      }
      case "deleteTable":
        return removeTables([op.ref], log);
      case "deleteTables":
        return removeTablesAtOnce(op.refs, log);
      case "deleteFeature":
        await queue.run(op);
        log.landed += 1;
        deps.setChart((chart) => ({
          ...chart,
          features: chart.features.filter((f) => f.id !== op.ref),
        }));
        return;
    }
  }

  async function step(entry: HistoryEntry, op: ArrangeOp, words: string, saved: HistoryState) {
    const log = journal();
    try {
      await run(op, log);
      deps.say(`${words}.${spacing()}`);
    } catch (error) {
      if (error instanceof StepKept) {
        history.drop(entry);
        changed();
        refused(
          error.removed === 0
            ? `Couldn't undo: ${keptWords(error.kept)}`
            : `Removed ${error.removed} ${error.removed === 1 ? "table" : "tables"}. ${keptWords(error.kept)}`,
        );
        return;
      }
      failed(error, undraw(log, saved));
    }
  }

  async function commit(change: LayoutChange, label: string, key?: string, words?: string) {
    const pinned = pins();
    const full = pinned ? mergeChanges(pinned, change) : change;
    const saved = history.save();
    history.push({
      label,
      key,
      forward: { type: "layout", change: full },
      inverse: { type: "layout", change: invert(full) },
    });
    changed();
    const log = journal();
    const running = runLayout(full, log);
    if (words !== undefined) deps.say(`${words}${spacing()}`);
    try {
      await running;
    } catch (error) {
      failed(error, undraw(log, saved));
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

    commit,

    async changeRoom(to: SeatingRoom, label: string, words: string) {
      const chart = deps.chart();
      if (!chart) return;
      const snapshot = snapshotOf(chart);
      const layout = autoLayout(roomSize(snapshot.room), snapshot.tables, snapshot.features);
      await commit(roomChange(snapshot, layout, to), label, "room", words);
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
      const spots = placeMany(
        room,
        layout,
        snapshot.tables,
        snapshot.features,
        Array.from({ length: want }, () => ({ kind, capacity })),
      );
      const specs: TableSpec[] = nextTableNames(snapshot.tables, want).map((name, i) => {
        const spot = spots[i] ?? { x: Math.round(room.w / 2), y: Math.round(room.h / 2) };
        return { name, capacity, kind, xCm: spot.x, yCm: spot.y, rotation: 0 };
      });
      const atOnce = want > 1 && deps.api.createTables !== undefined;
      const full = `a plan holds ${MAX_TABLES_PER_PLAN} at most`;
      const pinned = pins();
      const log = journal();
      let made: SeatingTable[] = [];
      let stopped = false;
      try {
        if (pinned) await runLayout(pinned, log);
        if (atOnce) {
          try {
            made = await createTables(specs, log);
          } catch (error) {
            if (!refusedWith(error, "table_limit")) throw error;
            stopped = true;
          }
        } else {
          for (const spec of specs) {
            try {
              // oxlint-disable-next-line no-await-in-loop -- the queue sends one write at a time, in order
              made.push(await createTable(spec, log));
            } catch (error) {
              if (!refusedWith(error, "table_limit")) throw error;
              stopped = true;
              break;
            }
          }
        }
      } catch (error) {
        failed(error, undraw(log) ?? (() => {}));
        return;
      }
      if (made.length === 0) {
        if (stopped) refused(`No table added: ${full}.`);
        return;
      }
      const now = new Map(deps.chart()?.tables.map((t) => [t.id, t]));
      const specOf = (answered: SeatingTable): TableSpec => {
        const t = now.get(answered.id) ?? answered;
        return {
          name: t.name,
          capacity: t.capacity,
          kind: t.kind,
          xCm: t.xCm!,
          yCm: t.yCm!,
          rotation: t.rotation,
        };
      };
      const ids = made.map((t) => t.id);
      const creates: ArrangeOp[] =
        atOnce && made.length > 1
          ? [{ type: "createTables", refs: ids, specs: made.map(specOf) }]
          : made.map((t) => ({ type: "createTable", ref: t.id, spec: specOf(t) }));
      const deletes: ArrangeOp[] =
        made.length > 1 && deps.api.deleteTables !== undefined
          ? [{ type: "deleteTables", refs: ids }]
          : ids.toReversed().map((ref) => ({ type: "deleteTable", ref }));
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
      if (stopped) refused(`Added ${made.length} of ${want} tables: ${full}.`);
      else deps.say(`${label}.${spacing()}`);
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
      const log = journal();
      try {
        if (pinned) await runLayout(pinned, log);
        const made = await createFeature(
          {
            kind,
            name: d.name,
            xCm: spot.x,
            yCm: spot.y,
            rotation: 0,
            widthCm: d.widthCm,
            lengthCm: d.lengthCm,
          },
          log,
        );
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
        deps.say(`Added ${made.name}.${spacing()}`);
      } catch (error) {
        failed(error, undraw(log) ?? (() => {}));
      }
    },

    async deleteFeature(featureId: string) {
      const feature = deps.chart()?.features.find((f) => f.id === featureId);
      if (!feature) return;
      const { id: _id, ...spec } = feature;
      try {
        await run({ type: "deleteFeature", ref: featureId }, journal());
        history.push({
          label: `Deleted ${feature.name}`,
          forward: { type: "deleteFeature", ref: featureId, spec },
          inverse: { type: "createFeature", ref: featureId, spec },
        });
        changed();
        deps.say(`Deleted ${feature.name}.${spacing()}`);
      } catch (error) {
        failed(error, () => {});
      }
    },

    async undo() {
      const saved = history.save();
      const entry = history.undo();
      if (!entry) return;
      changed();
      await step(entry, entry.inverse, `Undone: ${entry.label}`, saved);
    },

    async redo() {
      const saved = history.save();
      const entry = history.redo();
      if (!entry) return;
      changed();
      await step(entry, entry.forward, `Redone: ${entry.label}`, saved);
    },

    tableDeleted(tableId: string) {
      history.dropNaming(tableId);
      changed();
    },

    reset() {
      queue.reset();
      history.clear();
      dropped = false;
      changed();
    },
  };
}

export type ArrangeController = ReturnType<typeof createArrangeController>;
