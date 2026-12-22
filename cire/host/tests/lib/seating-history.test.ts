import { describe, expect, it } from "vitest";

import type { LayoutChange } from "../../src/lib/seating-arrange";
import {
  type ArrangeOp,
  COALESCE_MS,
  createArrangeQueue,
  createHistory,
  MAX_HISTORY,
  QueueDropped,
  QueueReset,
} from "../../src/lib/seating-history";

const move = (id: string, from: number, to: number): LayoutChange => ({
  tables: [{ id, xCm: to, yCm: 100, rotation: 0, was: { xCm: from, yCm: 100, rotation: 0 } }],
  features: [],
});
const layout = (change: LayoutChange): ArrangeOp => ({ type: "layout", change });
const back = (change: LayoutChange): LayoutChange => ({
  tables: change.tables.map((t) => ({
    id: t.id,
    xCm: t.was.xCm,
    yCm: t.was.yCm,
    rotation: t.was.rotation,
    was: { xCm: t.xCm, yCm: t.yCm, rotation: t.rotation },
  })),
  features: [],
});
const entry = (label: string, change: LayoutChange, key?: string) => ({
  label,
  key,
  forward: layout(change),
  inverse: layout(back(change)),
});

function clock() {
  let t = 0;
  return { now: () => t, tick: (ms: number) => (t += ms) };
}

describe("history", () => {
  it("H1 drops the redo stack when a new change follows an undo", () => {
    const h = createHistory();
    h.push(entry("one", move("a", 0, 100)));
    h.undo();
    expect(h.canRedo()).toBe(true);
    h.push(entry("two", move("a", 0, 200)));
    expect(h.canRedo()).toBe(false);
  });

  it("H2 merges repeats of one key inside the window, keeping the first old place", () => {
    const c = clock();
    const h = createHistory({ now: c.now });
    h.push(entry("nudge", move("a", 0, 25), "move:a"));
    c.tick(COALESCE_MS - 1);
    h.push(entry("nudge", move("a", 25, 50), "move:a"));
    expect(h.size()).toBe(1);
    const top = h.undo()!;
    expect(top.forward).toEqual(layout(move("a", 0, 50)));
    expect(top.inverse).toEqual(layout(back(move("a", 0, 50))));

    const k = createHistory({ now: c.now });
    k.push(entry("nudge", move("a", 0, 25), "move:a"));
    k.push(entry("turn", move("a", 25, 50), "turn:a"));
    expect(k.size()).toBe(2);
    const late = createHistory({ now: c.now });
    late.push(entry("nudge", move("a", 0, 25), "move:a"));
    c.tick(COALESCE_MS + 1);
    late.push(entry("nudge", move("a", 25, 50), "move:a"));
    expect(late.size()).toBe(2);
  });

  it("H3 keeps the newest entries when it passes its limit", () => {
    const h = createHistory();
    for (let i = 0; i <= MAX_HISTORY; i++) h.push(entry(`e${i}`, move("a", i, i + 1)));
    expect(h.size()).toBe(MAX_HISTORY);
    let last = null;
    while (h.canUndo()) last = h.undo();
    expect(last?.label).toBe("e1");
  });

  it("H4 drops one entry and leaves the others in order", () => {
    const h = createHistory();
    for (const label of ["a", "b", "c"]) h.push(entry(label, move("t", 0, 1)));
    const c = h.undo()!;
    h.redo();
    const all = () => {
      const out: string[] = [];
      while (h.canUndo()) out.push(h.undo()!.label);
      return out;
    };
    h.drop(c);
    expect(all()).toEqual(["b", "a"]);
  });

  it("H5 H8 renames a re-created table or feature in every entry that names it", () => {
    const h = createHistory();
    h.push({
      label: "add",
      forward: {
        type: "createTable",
        ref: "stb_old",
        spec: { name: "T", capacity: 8, kind: "round", xCm: 1, yCm: 1, rotation: 0 },
      },
      inverse: { type: "deleteTable", ref: "stb_old" },
    });
    h.push(entry("move", move("stb_old", 1, 2)));
    h.push({
      label: "bar",
      forward: {
        type: "createFeature",
        ref: "sft_old",
        spec: {
          kind: "bar",
          name: "Bar",
          xCm: 1,
          yCm: 1,
          rotation: 0,
          widthCm: 350,
          lengthCm: 100,
        },
      },
      inverse: { type: "deleteFeature", ref: "sft_old" },
    });
    const bar = h.undo()!;
    h.remapId("stb_old", "stb_new");
    h.remapId("sft_old", "sft_new");
    expect(h.redo()?.forward).toMatchObject({ ref: "sft_new" });
    expect(bar.label).toBe("bar");
    h.undo();
    const moved = h.undo()!;
    expect(moved.forward).toEqual(layout(move("stb_new", 1, 2)));
    expect(h.undo()?.inverse).toEqual({ type: "deleteTable", ref: "stb_new" });
  });

  it("H6 forgets everything when cleared", () => {
    const h = createHistory();
    h.push(entry("a", move("t", 0, 1)));
    h.push(entry("b", move("t", 1, 2)));
    h.undo();
    h.clear();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
  });

  it("H7 a refused undo, dropped, does not come back as a redo", () => {
    const h = createHistory();
    h.push(entry("a", move("t", 0, 1)));
    h.push(entry("b", move("t", 1, 2)));
    const refused = h.undo()!;
    h.drop(refused);
    expect(h.canRedo()).toBe(false);
    expect(h.undo()?.label).toBe("a");
  });

  it("H9 drops every entry that names a table once it is deleted", () => {
    const h = createHistory();
    h.push(entry("a", move("gone", 0, 1)));
    h.push(entry("b", move("kept", 0, 1)));
    h.push({
      label: "both",
      forward: { type: "batch", ops: [layout(move("kept", 1, 2)), layout(move("gone", 1, 2))] },
      inverse: { type: "batch", ops: [layout(move("gone", 2, 1)), layout(move("kept", 2, 1))] },
    });
    h.dropNaming("gone");
    expect(h.size()).toBe(1);
    expect(h.undo()?.label).toBe("b");
  });
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("the write queue", () => {
  it("W1 sends one write at a time", async () => {
    const first = deferred<string>();
    const sent: ArrangeOp[] = [];
    const q = createArrangeQueue((op) => {
      sent.push(op);
      return sent.length === 1 ? first.promise : Promise.resolve("two");
    });
    const one = q.run({ type: "deleteFeature", ref: "a" });
    const two = q.run({ type: "deleteFeature", ref: "b" });
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    first.resolve("one");
    expect(await one).toBe("one");
    expect(await two).toBe("two");
    expect(sent).toHaveLength(2);
  });

  it("W2 W4 drops what waits once a write fails, and sends nothing stale", async () => {
    const first = deferred<string>();
    const sent: ArrangeOp[] = [];
    const q = createArrangeQueue((op) => {
      sent.push(op);
      return first.promise;
    });
    const one = q.run({ type: "deleteFeature", ref: "a" });
    const two = q.run({ type: "deleteFeature", ref: "b" });
    first.reject(new Error("429"));
    await expect(one).rejects.toThrow("429");
    await expect(two).rejects.toBeInstanceOf(QueueDropped);
    expect(sent).toHaveLength(1);
  });

  it("W3 refuses an answer that arrives after the plan changed", async () => {
    const first = deferred<string>();
    const q = createArrangeQueue(() => first.promise);
    const one = q.run({ type: "deleteFeature", ref: "a" });
    const waiting = q.run({ type: "deleteFeature", ref: "b" });
    q.reset();
    first.resolve("late");
    await expect(one).rejects.toBeInstanceOf(QueueReset);
    await expect(waiting).rejects.toBeInstanceOf(QueueReset);
  });

  it("W5 merges layout writes that wait together, first old place to last target", async () => {
    const first = deferred<string>();
    const sent: ArrangeOp[] = [];
    const q = createArrangeQueue((op) => {
      sent.push(op);
      return sent.length === 1 ? first.promise : Promise.resolve("merged");
    });
    const busy = q.run({ type: "deleteFeature", ref: "x" });
    const a = q.run(layout(move("t", 0, 25)));
    const b = q.run(layout(move("t", 25, 50)));
    first.resolve("busy");
    await busy;
    expect(await a).toBe("merged");
    expect(await b).toBe("merged");
    expect(sent).toEqual([{ type: "deleteFeature", ref: "x" }, layout(move("t", 0, 50))]);
  });
});

describe("M4 history edges", () => {
  const featureMove = (id: string): LayoutChange => ({
    tables: [],
    features: [
      {
        id,
        xCm: 200,
        yCm: 100,
        rotation: 0,
        widthCm: 350,
        lengthCm: 100,
        was: { xCm: 100, yCm: 100, rotation: 0, widthCm: 350, lengthCm: 100 },
      },
    ],
  });

  it("starts empty, answers null from an empty stack, and merges at the window's edge only for layouts", () => {
    const c = clock();
    const h = createHistory({ now: c.now });
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
    h.push(entry("nudge", move("a", 0, 25), "move:a"));
    c.tick(COALESCE_MS);
    h.push(entry("nudge", move("a", 25, 50), "move:a"));
    expect(h.size()).toBe(1);
    const k = createHistory({ now: c.now });
    const del = { type: "deleteFeature", ref: "f" } as const;
    k.push({ label: "x", key: "same", forward: del, inverse: del });
    k.push({ label: "y", key: "same", forward: del, inverse: del });
    expect(k.size()).toBe(2);
    const real = createHistory();
    real.push(entry("nudge", move("a", 0, 25), "move:a"));
    real.push(entry("nudge", move("a", 25, 50), "move:a"));
    expect(real.size()).toBe(1);
  });

  it("renames ids inside features and batches, and forgets entries naming a feature", () => {
    const h = createHistory();
    h.push({
      label: "both",
      forward: {
        type: "batch",
        ops: [layout(featureMove("sft_old")), { type: "deleteTable", ref: "stb_old" }],
      },
      inverse: { type: "batch", ops: [{ type: "deleteTable", ref: "stb_old" }] },
    });
    h.remapId("sft_old", "sft_new");
    h.remapId("stb_old", "stb_new");
    const top = h.undo()!;
    expect(top.forward).toEqual({
      type: "batch",
      ops: [layout(featureMove("sft_new")), { type: "deleteTable", ref: "stb_new" }],
    });
    h.redo();
    h.push(
      entry("two", {
        tables: [...move("a", 0, 1).tables, ...move("b", 0, 1).tables],
        features: [],
      }),
    );
    h.dropNaming("b");
    expect(h.size()).toBe(1);
    h.dropNaming("sft_new");
    expect(h.canUndo()).toBe(false);
  });

  it("drops an entry from the redo stack, and forgets redo steps naming a gone row", () => {
    const h = createHistory();
    h.push(entry("a", move("t", 0, 1)));
    h.push(entry("b", move("u", 0, 1)));
    const b = h.undo()!;
    const a = h.undo()!;
    h.drop(b);
    expect(h.redo()?.label).toBe("a");
    expect(h.canRedo()).toBe(false);
    h.undo();
    h.dropNaming("t");
    expect(h.canRedo()).toBe(false);
    expect(a.label).toBe("a");
    const g = createHistory();
    g.push(entry("only inverse", { tables: [], features: [] }));
    g.push({
      label: "inv",
      forward: layout(move("p", 0, 1)),
      inverse: { type: "deleteTable", ref: "q" },
    });
    g.dropNaming("q");
    expect(g.size()).toBe(1);
  });
});

describe("M5 the queue's edges", () => {
  it("rejects the write in flight with QueueReset on reset, and keeps serving after", async () => {
    const first = deferred<string>();
    let calls = 0;
    const q = createArrangeQueue(() => (++calls === 1 ? first.promise : Promise.resolve("later")));
    const one = q.run({ type: "deleteFeature", ref: "a" });
    expect(q.idle()).toBe(false);
    q.reset();
    first.resolve("late");
    await expect(one).rejects.toBeInstanceOf(QueueReset);
    expect(await q.run({ type: "deleteFeature", ref: "b" })).toBe("later");
    expect(q.idle()).toBe(true);
  });

  it("does not drop the next plan's writes when a reset write fails late", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    let calls = 0;
    const q = createArrangeQueue(() => (++calls === 1 ? first.promise : second.promise));
    const one = q.run({ type: "deleteFeature", ref: "a" });
    q.reset();
    const two = q.run({ type: "deleteFeature", ref: "b" });
    first.reject(new Error("boom"));
    await expect(one).rejects.toBeInstanceOf(QueueReset);
    second.resolve("kept");
    expect(await two).toBe("kept");
  });

  it("merges only layout writes that wait together", async () => {
    const first = deferred<string>();
    const sent: ArrangeOp[] = [];
    const q = createArrangeQueue((op) => {
      sent.push(op);
      return sent.length === 1 ? first.promise : Promise.resolve("ok");
    });
    const held = q.run({ type: "deleteFeature", ref: "z" });
    const a = q.run(layout(move("a", 0, 1)));
    const del = q.run({ type: "deleteFeature", ref: "y" });
    const b = q.run(layout(move("a", 1, 2)));
    first.resolve("ok");
    await Promise.all([held, a, del, b]);
    expect(sent.map((op) => op.type)).toEqual([
      "deleteFeature",
      "layout",
      "deleteFeature",
      "layout",
    ]);
  });
});
