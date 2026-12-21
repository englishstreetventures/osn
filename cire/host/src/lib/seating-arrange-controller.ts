import {
  guestName,
  LAYOUT_BUDGET_WORDS,
  nameList as listNames,
  refusalMessage,
  type RestoreSpec,
  SeatingRequestError,
  type SeatingChart,
  type SeatingFeature,
  type SeatingRoom,
  type SeatingTable,
  type SeatingTableKind,
  TOO_MANY_WORDS,
} from "./seating-api";
import {
  applyChange,
  BULK_MOST,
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
import {
  applyMoves,
  type GuestChair,
  hasRoom,
  invertMoves,
  movesLabel,
  nextFreeChair,
  type Place,
  placeOf,
  type SeatMove,
} from "./seating-seats";

/** The writes Seating sends, bound to the wedding. */
export interface ArrangeApi {
  saveLayout(planId: string, change: LayoutChange): Promise<void>;
  createTable(planId: string, spec: TableSpec): Promise<SeatingTable>;
  deleteTable(tableId: string, options: { ifEmpty: boolean; expect?: GuestChair[] }): Promise<void>;
  createFeature(planId: string, spec: FeatureSpec): Promise<SeatingFeature>;
  deleteFeature(featureId: string): Promise<void>;
  createTables(planId: string, specs: TableSpec[]): Promise<SeatingTable[]>;
  deleteTables(planId: string, ids: string[]): Promise<BulkRemoved>;
  seat(
    planId: string,
    guestId: string,
    tableId: string | null,
    seat?: number,
  ): Promise<{ seat: number | null }>;
  seats(planId: string, moves: SeatMove[]): Promise<Placed[]>;
  reorder(planId: string, ids: string[]): Promise<void>;
  restoreTable(planId: string, spec: RestoreSpec, seats: GuestChair[]): Promise<Restored>;
}

/** Where a guest sits after a seat write. */
export interface Placed extends Place {
  guestId: string;
}

/** What putting a table back answers: the table under its new id, and the
 *  guests it could not seat again, `null` from an API that seated none. */
export interface Restored {
  table: SeatingTable;
  notReseated: string[] | null;
}

/** What a seat, table or order write from the page came to. */
export type WriteOutcome = { ok: true } | { ok: false; code: string | null };

/** What a bulk delete answers: the tables it removed, and those it kept
 *  because someone sits there. */
export interface BulkRemoved {
  removed: string[];
  kept: string[];
}

class Refused {
  constructor(public error: SeatingRequestError) {}
}

type Answer =
  | void
  | SeatingTable
  | SeatingFeature
  | SeatingTable[]
  | BulkRemoved
  | { seat: number | null }
  | Placed[]
  | Restored
  | Refused;

interface Deps {
  api: ArrangeApi;
  chart: () => SeatingChart | null;
  setChart: (next: (chart: SeatingChart) => SeatingChart) => void;
  say: (text: string) => void;
  reload: () => Promise<void> | void;
}

interface Journal {
  drawn: LayoutChange[];
  undo: Array<() => void>;
  landed: number;
}

interface Widened {
  change: LayoutChange;
  extra: LayoutChange | null;
}

const journal = (): Journal => ({ drawn: [], undo: [], landed: 0 });

const NO_LAYOUT: Layout = {
  at: new Map(),
  auto: new Set(),
  noSpot: [],
  evaluated: 0,
  tries: new Map(),
};

const UP_TO_DATE = "The floor is up to date again.";
const NEEDS_LATEST = "This needs the latest version of Cire: reload the page.";
const NOT_SAVED = "That change could not be saved; the seating chart is up to date again.";
const CHANGED = "Something changed elsewhere; the chart is up to date again.";
const TABLE_LIMIT = "This plan already has as many tables as it can hold.";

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

const codeOf = (error: unknown) => (error instanceof SeatingRequestError ? error.code : null);

const REFUSED_STATUS = new Set([404, 409, 429]);

const refusable = (op: ArrangeOp) =>
  op.type === "seats" ||
  op.type === "seatOne" ||
  op.type === "addTable" ||
  op.type === "order" ||
  op.type === "restoreTable" ||
  (op.type === "deleteTable" && op.expect !== undefined);

const restoreSpecOf = (table: SeatingTable): RestoreSpec => ({
  name: table.name,
  capacity: table.capacity,
  kind: table.kind,
  xCm: table.xCm,
  yCm: table.yCm,
  rotation: table.rotation,
  seatsA: table.seatsA,
  sortOrder: table.sortOrder,
});

class SeatRefused extends Error {
  constructor(public error: SeatingRequestError) {
    super("refused");
  }
}

class HalfDone extends Error {
  constructor(public error: unknown) {
    super("half done");
  }
}

class StepKept extends Error {
  constructor(
    public kept: string[],
    public removed: number,
  ) {
    super("kept");
  }
}

/**
 * Seating's writes, from the floor and the list alike: each change drawn at
 * once, sent through one queue, and kept in one history for undo. Before any
 * floor change, tables auto-layout placed are saved where they are drawn, in
 * the same undo step, so nothing jumps after. A write the API refuses as
 * stale, or one that fails, reloads the chart and forgets every step, since
 * each was built on what the page believed; so does any refusal that dropped
 * writes waiting behind it. A write refused for the wedding's daily limit
 * changed nothing, so its drawing and its step are taken back and the rest
 * of the history stays.
 *
 * `seatOne` seats a guest at `seat` or the chair the API picks (their own
 * at that table, else its lowest free one), or nowhere with `null`; `seat`
 * moves several guests in one guarded write (a swap, a replace, a party);
 * `deleteTable` names who sits there, so a change elsewhere stops it, and
 * its undo puts the table back with them; `addTable` adds a table from the
 * list, with no place yet; `order` sets the tables' order; `dropNaming`
 * forgets the steps naming a table renamed or resized outside the history.
 *
 * Those writes come back refused as a value rather than failing the queue,
 * so writes waiting behind one still go: a seat refused for a full table, a
 * taken chair or too many writes at once puts the guests back and says why,
 * keeping history. Table ids are read through every remap when a write is
 * sent, so a write queued before a table was put back under a new id still
 * names it.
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

  const idMap = new Map<string, string>();
  const resolve = (id: string): string => {
    let at = id;
    for (let hops = 0; hops < 1000 && idMap.has(at); hops += 1) at = idMap.get(at)!;
    return at;
  };
  const resolveOrNull = (id: string | null) => (id === null ? null : resolve(id));
  const resolveMoves = (moves: readonly SeatMove[]): SeatMove[] =>
    moves.map((m) => ({
      guestId: m.guestId,
      tableId: resolveOrNull(m.tableId),
      seat: m.seat,
      was: { tableId: resolveOrNull(m.was.tableId), seat: m.was.seat },
    }));
  function resolveChange(change: LayoutChange): LayoutChange {
    const moved = (id: string) => resolve(id) !== id;
    if (!change.tables.some((t) => moved(t.id)) && !change.features.some((f) => moved(f.id))) {
      return change;
    }
    return {
      ...change,
      tables: change.tables.map((t) => Object.assign({}, t, { id: resolve(t.id) })),
      features: change.features.map((f) => Object.assign({}, f, { id: resolve(f.id) })),
    };
  }
  function remapId(from: string, to: string) {
    if (from === to) return;
    idMap.set(from, to);
    history.remapId(from, to);
  }

  const held = new Map<string, { at: Place; writes: number }>();
  function hold(guestIds: readonly string[]) {
    for (const id of guestIds) {
      const known = held.get(id);
      if (known) {
        known.writes += 1;
        continue;
      }
      const guest = deps.chart()?.guests.find((g) => g.id === id);
      held.set(id, { at: guest ? placeOf(guest) : { tableId: null, seat: null }, writes: 1 });
    }
  }
  function release(guestIds: readonly string[], landed: readonly Placed[] = []) {
    for (const place of landed) {
      const known = held.get(place.guestId);
      if (known) known.at = { tableId: place.tableId, seat: place.seat };
    }
    for (const id of guestIds) {
      const known = held.get(id);
      if (!known) continue;
      known.writes -= 1;
      if (known.writes <= 0) held.delete(id);
    }
  }
  async function guestWrite(
    guestIds: readonly string[],
    op: ArrangeOp,
    landed: (answer: Answer) => readonly Placed[],
  ): Promise<Answer> {
    hold(guestIds);
    let places: readonly Placed[] = [];
    try {
      const answer = await queue.run(op);
      if (!(answer instanceof Refused)) places = landed(answer);
      return answer;
    } finally {
      release(guestIds, places);
    }
  }
  const seatsLanded = (answer: Answer) => answer as Placed[];

  function patchGuests(moves: readonly Placed[]) {
    if (moves.length === 0) return;
    deps.setChart((chart) => ({ ...chart, guests: applyMoves(chart.guests, moves) }));
  }

  function placesOf(guestIds: readonly string[]): Placed[] {
    const wanted = new Set(guestIds);
    return (deps.chart()?.guests ?? [])
      .filter((g) => wanted.has(g.id))
      .map((g) => Object.assign({ guestId: g.id }, placeOf(g)));
  }

  function setOrder(order: ReadonlyMap<string, number>) {
    deps.setChart((chart) => ({
      ...chart,
      tables: chart.tables.map((t) =>
        order.has(t.id) ? Object.assign({}, t, { sortOrder: order.get(t.id)! }) : t,
      ),
    }));
  }

  function orderNow(): Map<string, number> {
    return new Map((deps.chart()?.tables ?? []).map((t) => [t.id, t.sortOrder]));
  }

  function dropTable(tableId: string) {
    deps.setChart((chart) => ({
      ...chart,
      tables: chart.tables.filter((t) => t.id !== tableId),
      guests: chart.guests
        .filter((g) => g.tableId !== tableId || !g.withdrawn)
        .map((g) =>
          g.tableId === tableId ? Object.assign({}, g, { tableId: null, seat: null }) : g,
        ),
    }));
  }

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
    try {
      return await sendTo(plan, op);
    } catch (error) {
      if (
        refusable(op) &&
        error instanceof SeatingRequestError &&
        REFUSED_STATUS.has(error.status)
      ) {
        return new Refused(error);
      }
      throw error;
    }
  }

  async function sendTo(plan: string, op: ArrangeOp): Promise<Answer> {
    switch (op.type) {
      case "seats":
        return deps.api.seats(plan, resolveMoves(op.moves));
      case "seatOne":
        return deps.api.seat(plan, op.guestId, resolveOrNull(op.tableId), op.seat);
      case "addTable":
        return deps.api.createTable(plan, op.spec);
      case "order":
        return deps.api.reorder(plan, op.ids.map(resolve));
      case "restoreTable":
        return deps.api.restoreTable(plan, op.spec, op.seats);
      case "removeTable":
        throw new Error("a table removal is run a step at a time");
      case "layout": {
        const { change, extra } = widen(resolveChange(op.change));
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
        return deps.api.deleteFeature(resolve(op.ref));
      case "deleteTable":
        return deps.api.deleteTable(
          resolve(op.ref),
          op.expect ? { ifEmpty: false, expect: op.expect } : { ifEmpty: true },
        );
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
    idMap.clear();
    history.clear();
    changed();
    deps.say(words);
    void deps.reload();
  }

  function refused(words: string) {
    if (dropped) resync(`${words} ${UP_TO_DATE}`);
    else deps.say(words);
  }

  let undoing: { error: unknown; words: string; restores: Array<() => void> } | null = null;

  function takeBack(error: unknown, restore: () => void, words = LAYOUT_BUDGET_WORDS) {
    if (undoing && undoing.error === error) {
      undoing.restores.push(restore);
      return;
    }
    undoing = { error, words, restores: [restore] };
    setTimeout(() => {
      const pending = undoing;
      undoing = null;
      if (!pending) return;
      if (dropped) {
        resync(`${pending.words} ${UP_TO_DATE}`);
        return;
      }
      for (const back of pending.restores.toReversed()) back();
      changed();
      deps.say(pending.words);
    }, 0);
  }

  function refusedForward(
    error: SeatingRequestError,
    words: string,
    stale: readonly string[] = [],
  ): WriteOutcome {
    const code = error.code;
    if (error.status === 404 && code === null) resync(NEEDS_LATEST);
    else if (
      code === "seating_changed" ||
      code === "plan_not_found" ||
      stale.includes(code ?? "")
    ) {
      resync(CHANGED);
    } else {
      changed();
      deps.say(
        error.status === 429
          ? TOO_MANY_WORDS
          : code === "layout_budget"
            ? LAYOUT_BUDGET_WORDS
            : words,
      );
    }
    return { ok: false, code };
  }

  function stepRefused(
    entry: HistoryEntry,
    error: SeatingRequestError,
    log: Journal,
    saved: HistoryState,
    verb: string,
  ) {
    const code = error.code;
    if (code === "layout_budget" || error.status === 429) {
      const words = error.status === 429 ? TOO_MANY_WORDS : LAYOUT_BUDGET_WORDS;
      const restore = undraw(log, saved);
      if (restore) takeBack(error, restore, words);
      else resync(`${words} ${UP_TO_DATE}`);
      return;
    }
    if (code === "table_limit") {
      undraw(log)?.();
      history.drop(entry);
      changed();
      deps.say(`Couldn't ${verb}: a plan holds ${MAX_TABLES_PER_PLAN} tables at most.`);
      return;
    }
    if (error.status === 404 && code === null) {
      resync(NEEDS_LATEST);
      return;
    }
    resync(`Couldn't ${verb}: ${entry.label}. ${CHANGED}`);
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
      resync(NEEDS_LATEST);
    } else if (
      error instanceof SeatingRequestError &&
      (error.status === 409 || error.status === 404)
    ) {
      resync("Something on this floor changed elsewhere; it is up to date again.");
    } else {
      resync(NOT_SAVED);
    }
  }

  const undraw = (log: Journal, saved?: HistoryState) =>
    log.landed > 0
      ? undefined
      : () => {
          for (const back of log.undo.toReversed()) back();
          for (const change of log.drawn.toReversed()) apply(invert(change));
          if (saved) history.restore(saved);
        };

  async function runLayout(change: LayoutChange, log: Journal) {
    apply(change);
    log.drawn.push(change);
    await queue.run({ type: "layout", change });
    log.landed += 1;
    const resolved = resolveChange(change);
    if (resolved !== change) apply(resolved);
  }

  async function createTable(spec: TableSpec, log: Journal, ref = ""): Promise<SeatingTable> {
    const made = (await queue.run({ type: "createTable", ref, spec })) as SeatingTable;
    log.landed += 1;
    if (ref) remapId(ref, made.id);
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
    refs.forEach((ref, i) => {
      const id = made[i]?.id;
      if (id !== undefined) remapId(ref, id);
    });
    deps.setChart((chart) => ({ ...chart, tables: [...chart.tables, ...made] }));
    return made;
  }

  async function createFeature(spec: FeatureSpec, log: Journal, ref = ""): Promise<SeatingFeature> {
    const made = (await queue.run({ type: "createFeature", ref, spec })) as SeatingFeature;
    log.landed += 1;
    if (ref) remapId(ref, made.id);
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

  async function runSeats(moves: SeatMove[], log: Journal) {
    const ids = moves.map((m) => m.guestId);
    const before = placesOf(ids);
    const writing = guestWrite(ids, { type: "seats", moves }, seatsLanded);
    patchGuests(moves);
    log.undo.push(() => patchGuests(before));
    const answer = await writing;
    if (answer instanceof Refused) throw new SeatRefused(answer.error);
    log.landed += 1;
    patchGuests(answer as Placed[]);
  }

  async function restoreTable(
    op: Extract<ArrangeOp, { type: "restoreTable" }>,
    log: Journal,
  ): Promise<string | undefined> {
    const ids = op.seats.map((s) => s.guestId);
    hold(ids);
    let answer: Answer;
    try {
      answer = await queue.run(op);
    } catch (error) {
      release(ids);
      throw error;
    }
    if (answer instanceof Refused) {
      release(ids);
      throw new SeatRefused(answer.error);
    }
    log.landed += 1;
    const { table, notReseated } = answer as Restored;
    deps.setChart((chart) => ({ ...chart, tables: [...chart.tables, table] }));
    remapId(op.ref, table.id);
    const out = new Set(notReseated ?? ids);
    const landed = op.seats.filter((s) => !out.has(s.guestId));
    const seated = landed.map((s) => ({ guestId: s.guestId, tableId: table.id, seat: s.seat }));
    release(ids, seated);
    patchGuests(seated);
    history.rewrite((e) =>
      e.forward.type === "removeTable" && e.forward.ref === table.id
        ? { ...e, forward: { ...e.forward, expect: landed } }
        : e,
    );
    if (op.seats.length === 0) return undefined;
    if (notReseated === null) {
      return `${table.name} is back; its guests stay in Not seated (reload to update Cire)`;
    }
    if (notReseated.length === 0) return undefined;
    const names = (deps.chart()?.guests ?? []).filter((g) => out.has(g.id)).map(guestName);
    return `${table.name} is back; ${listNames(names)} ${names.length === 1 ? "stays" : "stay"} in Not seated`;
  }

  async function seatBack(back: SeatMove[], log: Journal) {
    let answer: Answer;
    try {
      answer = await guestWrite(
        back.map((m) => m.guestId),
        { type: "seats", moves: back },
        seatsLanded,
      );
    } catch (error) {
      throw new HalfDone(error);
    }
    if (answer instanceof Refused) throw new HalfDone(answer.error);
    patchGuests(answer as Placed[]);
    log.landed -= 1;
  }

  async function removeWithGuests(
    op: Extract<ArrangeOp, { type: "removeTable" }>,
    log: Journal,
  ): Promise<void> {
    const ref = resolve(op.ref);
    if (op.expect.length === 0) return removeTables([ref], log);
    const name = nameOf(ref);
    const unseat: SeatMove[] = op.expect.map((g) => ({
      guestId: g.guestId,
      tableId: null,
      seat: null,
      was: { tableId: ref, seat: g.seat },
    }));
    await runSeats(unseat, log);
    try {
      await queue.run({ type: "deleteTable", ref });
    } catch (error) {
      if (error instanceof QueueReset) throw error;
      await seatBack(invertMoves(unseat), log);
      if (refusedWith(error, "table_not_empty")) throw new StepKept([name], 0);
      if (
        error instanceof SeatingRequestError &&
        (error.status === 429 || refusedWith(error, "layout_budget"))
      ) {
        throw new SeatRefused(error);
      }
      throw error;
    }
    dropTable(ref);
  }

  async function run(op: ArrangeOp, log: Journal): Promise<string | void> {
    switch (op.type) {
      case "layout":
        return runLayout(op.change, log);
      case "batch": {
        let kept: StepKept | null = null;
        const keep = async (work: Promise<unknown>) => {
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
      case "createTable":
        await createTable(op.spec, log, op.ref);
        return;
      case "createTables":
        await createTables(op.specs, log, op.refs);
        return;
      case "createFeature":
        await createFeature(op.spec, log, op.ref);
        return;
      case "deleteTable":
        return removeTables([resolve(op.ref)], log);
      case "seats": {
        const moves = resolveMoves(op.moves);
        await runSeats(moves, log);
        return;
      }
      case "seatOne":
        throw new Error("a single seat is never kept for undo");
      case "addTable": {
        const answer = await queue.run(op);
        if (answer instanceof Refused) throw new SeatRefused(answer.error);
        log.landed += 1;
        const made = answer as SeatingTable;
        deps.setChart((chart) => ({ ...chart, tables: [...chart.tables, made] }));
        remapId(op.ref, made.id);
        return;
      }
      case "order": {
        const order = op.ids.map(resolve);
        const before = orderNow();
        setOrder(new Map(order.map((id, i) => [id, i])));
        log.undo.push(() => setOrder(before));
        const answer = await queue.run({ type: "order", ids: order, was: op.was.map(resolve) });
        if (answer instanceof Refused) throw new SeatRefused(answer.error);
        log.landed += 1;
        return;
      }
      case "restoreTable":
        return restoreTable(op, log);
      case "removeTable":
        return removeWithGuests(op, log);
      case "deleteTables":
        return removeTablesAtOnce(op.refs, log);
      case "deleteFeature": {
        await queue.run(op);
        log.landed += 1;
        const gone = resolve(op.ref);
        deps.setChart((chart) => ({
          ...chart,
          features: chart.features.filter((f) => f.id !== gone),
        }));
        return;
      }
    }
  }

  async function step(
    entry: HistoryEntry,
    op: ArrangeOp,
    words: string,
    saved: HistoryState,
    verb: "undo" | "redo",
  ) {
    const log = journal();
    try {
      const own = await run(op, log);
      const quiet = op.type === "seats" || op.type === "order" || typeof own === "string";
      deps.say(`${typeof own === "string" ? own : words}.${quiet ? "" : spacing()}`);
    } catch (error) {
      if (error instanceof StepKept) {
        history.drop(entry);
        changed();
        refused(
          error.removed === 0
            ? `Couldn't ${verb}: ${keptWords(error.kept)}${spacing()}`
            : `Removed ${error.removed} ${error.removed === 1 ? "table" : "tables"}. ${keptWords(error.kept)}${spacing()}`,
        );
        return;
      }
      if (error instanceof SeatRefused) {
        stepRefused(entry, error.error, log, saved, verb);
        return;
      }
      if (error instanceof HalfDone) {
        if (!(error.error instanceof QueueReset)) {
          resync(`Couldn't ${verb}: ${entry.label}; the seating chart is up to date again.`);
        }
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
      const asked = Math.min(Math.floor(count), BULK_MOST);
      const want = bulkCount(asked, snapshot.tables.length);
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
      const full = `a plan holds ${MAX_TABLES_PER_PLAN} at most`;
      const pinned = pins();
      const log = journal();
      let made: SeatingTable[] = [];
      try {
        if (pinned) await runLayout(pinned, log);
        made = want === 1 ? [await createTable(specs[0]!, log)] : await createTables(specs, log);
      } catch (error) {
        if (refusedWith(error, "table_limit")) {
          refused(`No table added: ${full}.`);
          return;
        }
        failed(error, undraw(log) ?? (() => {}));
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
        made.length > 1
          ? [{ type: "createTables", refs: ids, specs: made.map(specOf) }]
          : [{ type: "createTable", ref: ids[0]!, spec: specOf(made[0]!) }];
      const deletes: ArrangeOp[] =
        made.length > 1
          ? [{ type: "deleteTables", refs: ids }]
          : [{ type: "deleteTable", ref: ids[0]! }];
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
      if (made.length < asked)
        refused(`Added ${made.length} of ${asked} tables: ${full}.${spacing()}`);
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
      await step(entry, entry.inverse, `Undone: ${entry.label}`, saved, "undo");
    },

    async redo() {
      const saved = history.save();
      const entry = history.redo();
      if (!entry) return;
      changed();
      await step(entry, entry.forward, `Redone: ${entry.label}`, saved, "redo");
    },

    dropNaming(tableId: string) {
      history.dropNaming(tableId);
      changed();
    },

    async seatOne(guestId: string, tableId: string | null, seat?: number): Promise<WriteOutcome> {
      const chart = deps.chart();
      const guest = chart?.guests.find((g) => g.id === guestId);
      if (!chart?.planId || !guest) return { ok: false, code: null };
      const table = tableId === null ? null : chart.tables.find((t) => t.id === tableId);
      if (table === undefined) return { ok: false, code: null };
      const was = placeOf(guest);
      const name = guestName(guest);
      const same =
        was.tableId === tableId &&
        (tableId === null || (seat === undefined ? was.seat !== null : was.seat === seat));
      if (same) return { ok: true };
      if (table && was.tableId !== table.id && !hasRoom(table, chart)) {
        deps.say(refusalMessage("table_full", name, table.name));
        return { ok: false, code: "table_full" };
      }
      const drawn = table ? (seat ?? nextFreeChair(table, chart, guestId)) : null;
      let heldAt: Place = was;
      const writing = guestWrite(
        [guestId],
        { type: "seatOne", guestId, tableId, seat },
        (seated) => {
          heldAt = held.get(guestId)?.at ?? was;
          const at = (seated as { seat: number | null }).seat;
          return [{ guestId, tableId: resolveOrNull(tableId), seat: at }];
        },
      );
      patchGuests([{ guestId, tableId, seat: drawn }]);
      const putBack = () => patchGuests([{ guestId, ...was }]);
      let answer: Answer;
      try {
        answer = await writing;
      } catch (error) {
        failed(error, putBack);
        return { ok: false, code: codeOf(error) };
      }
      if (answer instanceof Refused) {
        putBack();
        return refusedForward(
          answer.error,
          refusalMessage(answer.error.code, name, table?.name ?? null),
        );
      }
      const at = (answer as { seat: number | null }).seat;
      const landed: SeatMove = {
        guestId,
        tableId: resolveOrNull(tableId),
        seat: at,
        was: { tableId: resolveOrNull(heldAt.tableId), seat: heldAt.seat },
      };
      patchGuests([landed]);
      const label = movesLabel(deps.chart() ?? chart, [landed]);
      history.push({
        label,
        forward: { type: "seats", moves: [landed] },
        inverse: { type: "seats", moves: invertMoves([landed]) },
      });
      changed();
      deps.say(`${label}.`);
      return { ok: true };
    },

    async seat(moves: SeatMove[], label?: string): Promise<WriteOutcome> {
      const chart = deps.chart();
      const first = moves[0];
      if (!chart?.planId || !first) return { ok: false, code: null };
      const name = label ?? movesLabel(chart, moves);
      const ids = moves.map((m) => m.guestId);
      const before = placesOf(ids);
      const putBack = () => patchGuests(before);
      const writing = guestWrite(ids, { type: "seats", moves }, seatsLanded);
      patchGuests(moves);
      let answer: Answer;
      try {
        answer = await writing;
      } catch (error) {
        failed(error, putBack);
        return { ok: false, code: codeOf(error) };
      }
      if (answer instanceof Refused) {
        putBack();
        const who = chart.guests.find((g) => g.id === first.guestId);
        const where = chart.tables.find((t) => t.id === first.tableId)?.name ?? null;
        return refusedForward(
          answer.error,
          refusalMessage(answer.error.code, who ? guestName(who) : "That guest", where),
        );
      }
      patchGuests(answer as Placed[]);
      const landed = resolveMoves(moves);
      history.push({
        label: name,
        forward: { type: "seats", moves: landed },
        inverse: { type: "seats", moves: invertMoves(landed) },
      });
      changed();
      deps.say(`${name}.`);
      return { ok: true };
    },

    async deleteTable(tableId: string): Promise<WriteOutcome> {
      const chart = deps.chart();
      const table = chart?.tables.find((t) => t.id === tableId);
      if (!chart?.planId || !table) return { ok: false, code: null };
      const at = chart.guests.filter((g) => g.tableId === tableId);
      const expect: GuestChair[] = at.map((g) => ({ guestId: g.id, seat: g.seat }));
      let answer: Answer;
      try {
        answer = await guestWrite(
          at.map((g) => g.id),
          { type: "deleteTable", ref: tableId, expect },
          () => at.map((g) => ({ guestId: g.id, tableId: null, seat: null })),
        );
      } catch (error) {
        failed(error);
        return { ok: false, code: codeOf(error) };
      }
      if (answer instanceof Refused) {
        return refusedForward(answer.error, `Could not delete ${table.name}.`, ["table_not_found"]);
      }
      const kept = at
        .filter((g) => !g.withdrawn)
        .map((g): GuestChair => ({ guestId: g.id, seat: g.seat }));
      dropTable(tableId);
      history.push({
        label: `Deleted ${table.name}`,
        forward: { type: "removeTable", ref: tableId, expect: kept },
        inverse: { type: "restoreTable", ref: tableId, spec: restoreSpecOf(table), seats: kept },
      });
      changed();
      deps.say(`Deleted ${table.name}.${spacing()}`);
      return { ok: true };
    },

    async addTable(name: string, capacity: number): Promise<WriteOutcome> {
      if (!deps.chart()?.planId) return { ok: false, code: null };
      const spec: TableSpec = { name, capacity, kind: "round", xCm: null, yCm: null, rotation: 0 };
      let answer: Answer;
      try {
        answer = await queue.run({ type: "addTable", ref: "", spec });
      } catch (error) {
        failed(error);
        return { ok: false, code: codeOf(error) };
      }
      if (answer instanceof Refused) {
        return refusedForward(
          answer.error,
          answer.error.code === "table_limit" ? TABLE_LIMIT : `Could not add ${name}.`,
        );
      }
      const made = answer as SeatingTable;
      deps.setChart((chart) => ({ ...chart, tables: [...chart.tables, made] }));
      history.push({
        label: `Added ${made.name}`,
        forward: { type: "addTable", ref: made.id, spec: { ...spec, name: made.name } },
        inverse: { type: "deleteTable", ref: made.id },
      });
      changed();
      deps.say(`Added ${made.name}.${spacing()}`);
      return { ok: true };
    },

    async order(order: string[]): Promise<WriteOutcome> {
      const chart = deps.chart();
      if (!chart?.planId) return { ok: false, code: null };
      const was = chart.tables.toSorted((a, b) => a.sortOrder - b.sortOrder).map((t) => t.id);
      if (was.length === order.length && was.every((id, i) => id === order[i])) {
        return { ok: true };
      }
      const before = orderNow();
      const putBack = () => setOrder(before);
      setOrder(new Map(order.map((id, i) => [id, i])));
      let answer: Answer;
      try {
        answer = await queue.run({ type: "order", ids: order, was });
      } catch (error) {
        failed(error, putBack);
        return { ok: false, code: codeOf(error) };
      }
      if (answer instanceof Refused) {
        putBack();
        return refusedForward(answer.error, "Could not save the new order.");
      }
      history.push({
        label: "Reordered tables",
        forward: { type: "order", ids: order, was },
        inverse: { type: "order", ids: was, was: order },
      });
      changed();
      deps.say("Reordered tables.");
      return { ok: true };
    },

    reset() {
      queue.reset();
      history.clear();
      idMap.clear();
      dropped = false;
      changed();
    },
  };
}

export type ArrangeController = ReturnType<typeof createArrangeController>;
