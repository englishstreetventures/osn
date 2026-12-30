import { createEffect, createRoot, flush } from "solid-js";
import { describe, expect, it, beforeEach } from "vitest";

import {
  __resetTasksCache,
  beginTaskWrite,
  dropTasks,
  ensureTasksLoaded,
  hasCachedTasks,
  invalidateTasks,
  markTasksStale,
  openTaskCount,
  peekCachedTasks,
  readTaskList,
  rereadTasks,
  setCachedTasks,
  setFreshTasks,
  taskCounts,
  type TaskRow,
  tasksAccessor,
  viewerHostIdOf,
} from "../../src/lib/tasks-store";
import { __resetWeddingScope, closeWeddingScope } from "../../src/lib/wedding-scope";

const row = (over: Partial<TaskRow>): TaskRow => ({
  id: "tsk_1",
  weddingId: "wed_1",
  title: "T",
  notes: null,
  timeframeBucket: "6m",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  ...over,
});

beforeEach(() => {
  __resetTasksCache();
  __resetWeddingScope();
});

describe("tasks-store", () => {
  it("loads once and reuses the cache", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return [row({})];
    };
    await ensureTasksLoaded("wed_1", fetcher);
    await ensureTasksLoaded("wed_1", fetcher);
    expect(calls).toBe(1);
    expect(tasksAccessor("wed_1")()?.length).toBe(1);
  });

  it("openTaskCount counts only open tasks, null before load", async () => {
    expect(openTaskCount("wed_1")).toBeNull();
    await ensureTasksLoaded("wed_1", async () => [
      row({ id: "a", status: "open" }),
      row({ id: "b", status: "done" }),
      row({ id: "c", status: "open" }),
    ]);
    expect(openTaskCount("wed_1")).toBe(2);
  });

  it("taskCounts returns open/done/total, null before load", async () => {
    expect(taskCounts("wed_none")).toBeNull();
    await ensureTasksLoaded("wed_1", async () => [
      row({ id: "a", status: "open" }),
      row({ id: "b", status: "done" }),
      row({ id: "c", status: "open" }),
    ]);
    expect(taskCounts("wed_1")).toEqual({ open: 2, done: 1, total: 3 });
  });

  it("a tracking computation reading only openTaskCount re-runs once the cold load resolves", async () => {
    const seen: (number | null)[] = [];
    const dispose = createRoot((d) => {
      createEffect(
        () => openTaskCount("wed_1"),
        (count) => {
          seen.push(count);
        },
      );
      return d;
    });
    flush();
    await ensureTasksLoaded("wed_1", async () => [
      row({ id: "a", status: "open" }),
      row({ id: "b", status: "done" }),
      row({ id: "c", status: "open" }),
    ]);
    await Promise.resolve();
    await Promise.resolve();
    dispose();
    expect(seen).toEqual([null, 2]);
  });

  it("a tracking computation reading only taskCounts re-runs once the cold load resolves", async () => {
    const seen: ({ open: number; done: number; total: number } | null)[] = [];
    const dispose = createRoot((d) => {
      createEffect(
        () => taskCounts("wed_1"),
        (counts) => {
          seen.push(counts);
        },
      );
      return d;
    });
    flush();
    await ensureTasksLoaded("wed_1", async () => [
      row({ id: "a", status: "open" }),
      row({ id: "b", status: "done" }),
      row({ id: "c", status: "open" }),
    ]);
    await Promise.resolve();
    await Promise.resolve();
    dispose();
    expect(seen).toEqual([null, { open: 2, done: 1, total: 3 }]);
  });

  it("a mounted consumer's captured accessor keeps the previous tasks after invalidate", async () => {
    await ensureTasksLoaded("wed_1", async () => [row({})]);
    const mounted = tasksAccessor("wed_1");
    expect(mounted()).not.toBeNull();
    invalidateTasks("wed_1");
    expect(mounted()).not.toBeNull();
    expect(hasCachedTasks("wed_1")).toBe(false);
  });

  it("ensureTasksLoaded resolves true after a normal load, and true again on a cache hit without refetching", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return [row({})];
    };
    await expect(ensureTasksLoaded("wed_1", fetcher)).resolves.toBe(true);
    await expect(ensureTasksLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(calls).toBe(1);
  });

  it("hasCachedTasks is false after invalidate, so the next load refetches", async () => {
    await ensureTasksLoaded("wed_1", async () => [row({})]);
    expect(hasCachedTasks("wed_1")).toBe(true);
    invalidateTasks("wed_1");
    expect(hasCachedTasks("wed_1")).toBe(false);
    let calls = 0;
    await ensureTasksLoaded("wed_1", async () => {
      calls += 1;
      return [row({})];
    });
    expect(calls).toBe(1);
  });

  it("does not adopt a fetch that was in flight when the cache was invalidated", async () => {
    let resolveStale!: (rows: TaskRow[]) => void;
    const stale = new Promise<TaskRow[]>((r) => {
      resolveStale = r;
    });
    const pending = ensureTasksLoaded("wed_1", () => stale);

    invalidateTasks("wed_1");
    resolveStale([row({ id: "stale" })]);
    await pending;

    const fresh = async () => [row({ id: "fresh" })];
    await ensureTasksLoaded("wed_1", fresh);

    expect(tasksAccessor("wed_1")()?.map((t) => t.id)).toEqual(["fresh"]);
    expect(hasCachedTasks("wed_1")).toBe(true);
  });

  it("setFreshTasks keeps a write's whole list over a read already in flight, and asks for no other", async () => {
    let resolveStale!: (rows: TaskRow[]) => void;
    const stale = new Promise<TaskRow[]>((r) => {
      resolveStale = r;
    });
    invalidateTasks("wed_1");
    const pending = ensureTasksLoaded("wed_1", () => stale);

    setFreshTasks("wed_1", [row({ id: "applied" })]);
    resolveStale([row({ id: "stale" })]);
    await pending;

    expect(tasksAccessor("wed_1")()?.map((t) => t.id)).toEqual(["applied"]);
    expect(hasCachedTasks("wed_1")).toBe(true);
    let fetched = false;
    await ensureTasksLoaded("wed_1", async () => {
      fetched = true;
      return [];
    });
    expect(fetched).toBe(false);
  });

  it("setFreshTasks writes nothing for a wedding the organiser has left", () => {
    setCachedTasks("wed_1", [row({ id: "before" })]);
    closeWeddingScope("wed_1");
    setFreshTasks("wed_1", [row({ id: "late answer" })]);
    expect(peekCachedTasks("wed_1")?.map((t) => t.id)).toEqual(["before"]);
  });

  it("peekCachedTasks reflects fresh rows after an invalidate/reload cycle", async () => {
    await ensureTasksLoaded("wed_1", async () => [row({ id: "a" })]);
    invalidateTasks("wed_1");
    await ensureTasksLoaded("wed_1", async () => [row({ id: "b" })]);
    expect(peekCachedTasks("wed_1")?.map((t) => t.id)).toEqual(["b"]);
  });

  it("rejects every waiter on failure, caches nothing, and retries next call", async () => {
    let calls = 0;
    const failing = async () => {
      calls += 1;
      throw new Error("network down");
    };
    const [a, b] = await Promise.allSettled([
      ensureTasksLoaded("wed_1", failing),
      ensureTasksLoaded("wed_1", failing),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("rejected");
    expect(calls).toBe(1);
    expect(hasCachedTasks("wed_1")).toBe(false);

    let recoveringCalls = 0;
    await ensureTasksLoaded("wed_1", async () => {
      recoveringCalls += 1;
      return [row({})];
    });
    expect(recoveringCalls).toBe(1);
  });

  it("ensureTasksLoaded refetches after invalidate and replaces the stale rows on success", async () => {
    await ensureTasksLoaded("wed_1", async () => [row({ id: "a" })]);
    invalidateTasks("wed_1");
    await expect(ensureTasksLoaded("wed_1", async () => [row({ id: "b" })])).resolves.toBe(true);
    expect(tasksAccessor("wed_1")()?.map((t) => t.id)).toEqual(["b"]);
    expect(hasCachedTasks("wed_1")).toBe(true);
  });

  it("ensureTasksLoaded blanks the signal and rethrows when the refetch is refused", async () => {
    await ensureTasksLoaded("wed_1", async () => [row({})]);
    invalidateTasks("wed_1");
    const refusal = new Error("403");
    await expect(
      ensureTasksLoaded("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(tasksAccessor("wed_1")()).toBeNull();
  });

  it("__resetTasksCache clears the stale flag along with the cache", async () => {
    await ensureTasksLoaded("wed_1", async () => [row({ id: "a" })]);
    invalidateTasks("wed_1");
    __resetTasksCache();
    setCachedTasks("wed_1", [row({ id: "b" })]);
    expect(hasCachedTasks("wed_1")).toBe(true);
  });
  it("a generation-stale success writes no rows and leaves the wedding stale", async () => {
    await ensureTasksLoaded("wed_1", async () => [row({ id: "seed" })]);
    invalidateTasks("wed_1");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pending = ensureTasksLoaded("wed_1", async () => {
      await gate;
      return [row({ id: "abandoned" })];
    });

    invalidateTasks("wed_1");
    release();
    await expect(pending).resolves.toBe(false);

    expect(tasksAccessor("wed_1")()?.map((t) => t.id)).toEqual(["seed"]);
    expect(hasCachedTasks("wed_1")).toBe(false);
  });

  describe("the portal's own writes", () => {
    function heldRead(rows: TaskRow[]) {
      let release!: () => void;
      const gate = new Promise<void>((r) => {
        release = r;
      });
      return {
        release,
        fetcher: async () => {
          await gate;
          return rows;
        },
      };
    }

    it("drops a read that lands while a write is out, and leaves the wedding stale", async () => {
      setCachedTasks("wed_1", [row({ id: "a", status: "open" })]);
      const end = beginTaskWrite("wed_1");
      setCachedTasks("wed_1", [row({ id: "a", status: "done" })]);

      invalidateTasks("wed_1");
      let committed = false;
      const read = heldRead([row({ id: "a", status: "open" })]);
      const pending = ensureTasksLoaded("wed_1", () =>
        committed ? Promise.resolve([row({ id: "a", status: "done" })]) : read.fetcher(),
      );
      read.release();

      await expect(pending).resolves.toBe(false);
      expect(peekCachedTasks("wed_1")?.[0]?.status).toBe("done");
      expect(hasCachedTasks("wed_1")).toBe(false);

      committed = true;
      end();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(peekCachedTasks("wed_1")?.[0]?.status).toBe("done");
      expect(hasCachedTasks("wed_1")).toBe(true);
    });

    it("drops a read sent while a write was out that answers after it ends, and reads again", async () => {
      setCachedTasks("wed_1", [row({ id: "a", status: "done" })]);
      const end = beginTaskWrite("wed_1");
      invalidateTasks("wed_1");
      let committed = false;
      let reads = 0;
      const read = heldRead([row({ id: "a", status: "open" })]);
      const pending = ensureTasksLoaded("wed_1", async () => {
        reads += 1;
        return committed ? [row({ id: "a", status: "done" }), row({ id: "b" })] : read.fetcher();
      });

      end();
      committed = true;
      read.release();

      await expect(pending).resolves.toBe(false);
      expect(peekCachedTasks("wed_1")?.[0]?.status).toBe("done");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(reads).toBe(2);
      expect(peekCachedTasks("wed_1")?.map((t) => t.id)).toEqual(["a", "b"]);
      expect(hasCachedTasks("wed_1")).toBe(true);
    });

    it("loads a wedding dropped while a write was out as soon as it is opened again", async () => {
      const end = beginTaskWrite("wed_1");
      dropTasks("wed_1");
      await expect(ensureTasksLoaded("wed_1", async () => [row({ id: "b" })])).resolves.toBe(true);
      expect(peekCachedTasks("wed_1")?.map((t) => t.id)).toEqual(["b"]);
      end();
      expect(hasCachedTasks("wed_1")).toBe(true);
    });

    it("takes a read sent after every write has ended", async () => {
      setCachedTasks("wed_1", [row({ id: "a", status: "done" })]);
      const first = beginTaskWrite("wed_1");
      const second = beginTaskWrite("wed_1");
      first();
      first();
      invalidateTasks("wed_1");
      await expect(ensureTasksLoaded("wed_1", async () => [row({ id: "x" })])).resolves.toBe(false);
      second();

      invalidateTasks("wed_1");
      await expect(ensureTasksLoaded("wed_1", async () => [row({ id: "b" })])).resolves.toBe(true);
      expect(peekCachedTasks("wed_1")?.map((t) => t.id)).toEqual(["b"]);
      expect(hasCachedTasks("wed_1")).toBe(true);
    });
  });

  describe("a signal's re-read", () => {
    function server(initial: TaskRow[]) {
      let rows = initial;
      const gates: (() => void)[] = [];
      let holding = false;
      let reads = 0;
      return {
        set: (next: TaskRow[]) => {
          rows = next;
        },
        hold: () => {
          holding = true;
        },
        release: () => {
          holding = false;
          for (const open of gates.splice(0)) open();
        },
        reads: () => reads,
        fetcher: async () => {
          reads += 1;
          if (holding) await new Promise<void>((open) => gates.push(open));
          return rows;
        },
      };
    }
    const ids = (weddingId = "wed_1") => peekCachedTasks(weddingId)?.map((t) => t.id);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("sends one more read, not one per signal, for a burst that arrives while a read is out", async () => {
      setCachedTasks("wed_1", [row({ id: "a" })]);
      const api = server([row({ id: "a" }), row({ id: "b" })]);
      api.hold();
      const first = rereadTasks("wed_1", api.fetcher);
      await settle();
      expect(api.reads()).toBe(1);

      api.set([row({ id: "a" }), row({ id: "b" }), row({ id: "c" })]);
      const later = [1, 2, 3, 4].map(() => rereadTasks("wed_1", api.fetcher));
      await settle();
      expect(api.reads()).toBe(1);

      api.release();
      await first;
      await Promise.all(later);
      expect(api.reads()).toBe(2);
      expect(ids()).toEqual(["a", "b", "c"]);
      expect(hasCachedTasks("wed_1")).toBe(true);
    });

    it("sends no read while one of the portal's own writes is out, and one once it ends", async () => {
      setCachedTasks("wed_1", [row({ id: "a", status: "open" })]);
      const end = beginTaskWrite("wed_1");
      setCachedTasks("wed_1", [row({ id: "a", status: "done" })]);
      const api = server([row({ id: "a", status: "open" })]);
      const pending = rereadTasks("wed_1", api.fetcher);
      await settle();
      expect(api.reads()).toBe(0);
      expect(peekCachedTasks("wed_1")?.[0]?.status).toBe("done");

      api.set([row({ id: "a", status: "done" }), row({ id: "b" })]);
      end();
      await expect(pending).resolves.toBe(true);
      expect(api.reads()).toBe(1);
      expect(ids()).toEqual(["a", "b"]);
      expect(peekCachedTasks("wed_1")?.[0]?.status).toBe("done");
    });

    it("sends a read the portal's own write made it drop again once the write ends", async () => {
      setCachedTasks("wed_1", [row({ id: "a", status: "open" })]);
      const api = server([row({ id: "a", status: "open" }), row({ id: "b" })]);
      api.hold();
      const pending = rereadTasks("wed_1", api.fetcher);
      await settle();
      const end = beginTaskWrite("wed_1");
      setCachedTasks("wed_1", [row({ id: "a", status: "done" })]);

      api.release();
      await settle();
      expect(peekCachedTasks("wed_1")?.map((t) => t.status)).toEqual(["done"]);
      expect(api.reads()).toBe(1);

      api.set([row({ id: "a", status: "done" }), row({ id: "b" })]);
      end();
      await pending;
      await settle();
      expect(api.reads()).toBe(2);
      expect(ids()).toEqual(["a", "b"]);
      expect(peekCachedTasks("wed_1")?.[0]?.status).toBe("done");
    });

    it("drops a read sent before a write that answers after it ended, and reads again", async () => {
      setCachedTasks("wed_1", [row({ id: "a", status: "open" })]);
      const api = server([row({ id: "a", status: "open" })]);
      api.hold();
      const pending = rereadTasks("wed_1", api.fetcher);
      await settle();
      const end = beginTaskWrite("wed_1");
      setCachedTasks("wed_1", [row({ id: "a", status: "done" })]);
      end();
      api.set([row({ id: "a", status: "done" })]);
      api.release();
      await pending;
      await settle();
      expect(api.reads()).toBe(2);
      expect(peekCachedTasks("wed_1")?.[0]?.status).toBe("done");
      expect(hasCachedTasks("wed_1")).toBe(true);
    });

    it("blanks the rows when a read sent again after a write fails, and leaves nothing unhandled", async () => {
      setCachedTasks("wed_1", [row({ id: "a" })]);
      invalidateTasks("wed_1");
      let reads = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pending = ensureTasksLoaded("wed_1", async () => {
        reads += 1;
        if (reads === 1) {
          await gate;
          return [row({ id: "a" })];
        }
        throw new Error("refused");
      });
      const end = beginTaskWrite("wed_1");
      release();
      await expect(pending).resolves.toBe(false);
      end();
      await settle();
      await settle();
      expect(reads).toBe(2);
      expect(peekCachedTasks("wed_1")).toBeNull();
    });

    it("waits for every write that is out, and then reads once", async () => {
      setCachedTasks("wed_1", [row({ id: "a" })]);
      const first = beginTaskWrite("wed_1");
      const second = beginTaskWrite("wed_1");
      const api = server([row({ id: "b" })]);
      const pending = rereadTasks("wed_1", api.fetcher);
      void rereadTasks("wed_1", api.fetcher);

      first();
      await settle();
      expect(api.reads()).toBe(0);
      second();
      await expect(pending).resolves.toBe(true);
      await settle();
      expect(api.reads()).toBe(1);
      expect(ids()).toEqual(["b"]);
    });

    it("marks the wedding stale without dropping the read in flight", async () => {
      setCachedTasks("wed_1", [row({ id: "a" })]);
      invalidateTasks("wed_1");
      const api = server([row({ id: "b" })]);
      api.hold();
      const pending = ensureTasksLoaded("wed_1", api.fetcher);

      markTasksStale("wed_1");
      api.release();
      await expect(pending).resolves.toBe(true);
      expect(api.reads()).toBe(1);
      expect(ids()).toEqual(["b"]);
      expect(hasCachedTasks("wed_1")).toBe(false);
      await ensureTasksLoaded("wed_1", api.fetcher);
      expect(api.reads()).toBe(2);
    });

    it("sends no queued read for a wedding forgotten while it waited", async () => {
      setCachedTasks("wed_1", [row({ id: "a" })]);
      const end = beginTaskWrite("wed_1");
      const api = server([row({ id: "b" })]);
      const pending = rereadTasks("wed_1", api.fetcher);

      dropTasks("wed_1");
      await expect(pending).resolves.toBe(false);
      end();
      await settle();
      expect(api.reads()).toBe(0);
    });

    it("sends no read for a wedding the organiser has left", async () => {
      closeWeddingScope("wed_1");
      const api = server([row({ id: "b" })]);
      await expect(rereadTasks("wed_1", api.fetcher)).resolves.toBe(false);
      expect(api.reads()).toBe(0);
    });

    it("hands the view that asked the error of a re-read that failed", async () => {
      setCachedTasks("wed_1", [row({ id: "a" })]);
      const end = beginTaskWrite("wed_1");
      const pending = rereadTasks("wed_1", async () => {
        throw new Error("refused");
      });
      end();
      await expect(pending).rejects.toThrow("refused");
    });
  });

  describe("the reader's own seat", () => {
    it("keeps the seat a task read names, for any view of the wedding, and hands back the rows", () => {
      const seen: (string | null)[] = [];
      const dispose = createRoot((d) => {
        createEffect(
          () => viewerHostIdOf("wed_1"),
          (seat) => {
            seen.push(seat);
          },
        );
        return d;
      });
      flush();
      const rows = readTaskList("wed_1", { tasks: [row({ id: "a" })], viewerHostId: "whost_me" });
      flush();
      expect(rows.map((t) => t.id)).toEqual(["a"]);
      expect(seen).toEqual([null, "whost_me"]);
      dispose();
      expect(viewerHostIdOf("wed_2")).toBeNull();
    });

    it("takes the seat the latest answer names", () => {
      readTaskList("wed_1", { tasks: [], viewerHostId: "whost_me" });
      readTaskList("wed_1", { tasks: [], viewerHostId: "whost_new" });
      expect(viewerHostIdOf("wed_1")).toBe("whost_new");
    });

    it("forgets the seat with the wedding", () => {
      readTaskList("wed_1", { tasks: [], viewerHostId: "whost_me" });
      dropTasks("wed_1");
      expect(viewerHostIdOf("wed_1")).toBeNull();
    });

    it("keeps no seat for a wedding the organiser has left", () => {
      closeWeddingScope("wed_1");
      const rows = readTaskList("wed_1", { tasks: [row({ id: "a" })], viewerHostId: "whost_me" });
      expect(rows.map((t) => t.id)).toEqual(["a"]);
      expect(viewerHostIdOf("wed_1")).toBeNull();
    });
  });
});
