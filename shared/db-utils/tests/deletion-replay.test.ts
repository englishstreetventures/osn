import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";

import { type DeletionRecord, r2DeletionRecordStore, recordKey } from "../src/deletion-records";
import {
  decodeReplayCursor,
  encodeReplayCursor,
  groupSubjects,
  HOLDS_LIST_KEY,
  memoryDeletionRecordBucket,
  operatorListKey,
  readReplayWindow,
  REPLAY_CURSOR_PATTERN,
  REPLAY_MAX_RECORDS,
  subjectsFrom,
  SWEEP_STOP_KEY,
  sweepStopState,
  updateOperatorList,
  writeHoldsList,
} from "../src/deletion-replay";

// What a replay of deletion records reads after a database restore: the
// records accepted from a minute before the restore point to the minute the
// restore finished, each body checked,
// grouped by the subject they name, and paged by a cursor that names no one.
// Each case is one way that read can go wrong: a record outside the window
// taken, one inside it missed, a body nobody can read applied as if it were
// fine, a window too large to read in one call read in part, a cursor that
// skips or repeats a subject, or the list the operator reads losing an entry.

const SINCE = 1_790_000_000_000;
/** When the restore finished: the window's end. */
const UNTIL = SINCE + 3_600_000;
const BOUNDS = { sinceMs: SINCE, untilMs: UNTIL };
const RUN = SINCE + 7_200_000;

const erased = (at: number, accountId: string): DeletionRecord => ({
  v: 1,
  kind: "account_erased",
  at,
  accountId,
  profileIds: [`usr_${accountId}`],
});

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

/** The account a record names, where it names one. */
const accountOf = (record: DeletionRecord | null): string | undefined =>
  record !== null && "accountId" in record ? record.accountId : undefined;

async function withRecords(records: ReadonlyArray<DeletionRecord>) {
  const bucket = memoryDeletionRecordBucket();
  const store = r2DeletionRecordStore(bucket);
  const keys: string[] = [];
  for (const record of records) {
    // oxlint-disable-next-line no-await-in-loop -- written in order, as a run would
    keys.push((await run(store.write(record))).key);
  }
  return { bucket, keys };
}

describe("the window", () => {
  it("runs from a minute before the restore point to just before the restore finished", async () => {
    const { bucket } = await withRecords([
      erased(SINCE - 61_000, "acc_before"),
      erased(SINCE - 60_000, "acc_edge"),
      erased(SINCE - 30_000, "acc_lookback"),
      erased(SINCE, "acc_at"),
      erased(UNTIL - 1, "acc_last"),
      // A live request after the restore: its database write is in the
      // restored database already, and it is no evidence of anything.
      erased(UNTIL, "acc_live"),
      erased(UNTIL + 86_400_000, "acc_later"),
    ]);
    const window = await run(readReplayWindow(bucket, BOUNDS));
    expect(window.map((entry) => accountOf(entry.record))).toEqual([
      "acc_edge",
      "acc_lookback",
      "acc_at",
      "acc_last",
    ]);
  });

  it("reads only records, never the operator's lists or the sweep stop", async () => {
    const { bucket } = await withRecords([erased(SINCE + 1, "acc_a")]);
    await bucket.put(operatorListKey(SINCE, RUN), JSON.stringify({ v: 1, entries: [] }));
    await bucket.put(HOLDS_LIST_KEY, JSON.stringify({ v: 1, entries: [] }));
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const read: string[] = [];
    const spying = { ...bucket, get: (key: string) => (read.push(key), bucket.get(key)) };
    const window = await run(readReplayWindow(spying, BOUNDS));
    expect(window).toHaveLength(1);
    expect(read.every((key) => key.startsWith("records/"))).toBe(true);
  });

  it("pages the listing, so a window larger than one page is read whole, and stops at its end", async () => {
    const records = Array.from({ length: 7 }, (_, i) => erased(SINCE + i, `acc_${i}`));
    const { bucket } = await withRecords([...records, erased(UNTIL + 5, "acc_live")]);
    let lists = 0;
    const counting = {
      ...bucket,
      list: (o: Parameters<typeof bucket.list>[0]) => ((lists += 1), bucket.list(o)),
    };
    const window = await run(readReplayWindow(counting, BOUNDS, { pageSize: 2 }));
    expect(window.map((entry) => accountOf(entry.record))).toEqual(
      records.map((record) => accountOf(record)),
    );
    expect(lists).toBe(4);
  });

  it("refuses a window over the cap before reading any body, counting only keys inside it", async () => {
    const bucket = memoryDeletionRecordBucket();
    for (let i = 0; i <= REPLAY_MAX_RECORDS; i += 1) {
      // A key alone: the cap is counted from the listing.
      // oxlint-disable-next-line no-await-in-loop -- seeding
      await bucket.put(recordKey(erased(SINCE + i, "acc_x")), "{}");
    }
    let gets = 0;
    const counting = { ...bucket, get: (key: string) => ((gets += 1), bucket.get(key)) };
    const exit = await Effect.runPromiseExit(readReplayWindow(counting, BOUNDS));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("ReplayWindowTooLarge");
    expect(JSON.stringify(exit)).toContain(String(REPLAY_MAX_RECORDS + 1));
    expect(gets).toBe(0);
    // The same keys with the restore finished before the last one: inside the cap.
    const window = await run(
      readReplayWindow(counting, { sinceMs: SINCE, untilMs: SINCE + REPLAY_MAX_RECORDS }),
    );
    expect(window).toHaveLength(REPLAY_MAX_RECORDS);
  });

  it("keeps a record it cannot read as unreadable, with the kind and time its key names", async () => {
    const { bucket, keys } = await withRecords([erased(SINCE + 1, "acc_ok")]);
    const at = SINCE + 2;
    const garbage = `records/${String(at)}-account_deletion_withdrawn-${"a".repeat(32)}.json`;
    await bucket.put(garbage, "not json");
    const wrongKind = recordKey(erased(SINCE + 3, "acc_y")).replace(
      "account_erased",
      "profile_deleted",
    );
    await bucket.put(wrongKind, JSON.stringify(erased(SINCE + 3, "acc_y")));
    const extra = recordKey(erased(SINCE + 4, "acc_z"));
    await bucket.put(extra, JSON.stringify({ ...erased(SINCE + 4, "acc_z"), name: "Alice" }));
    const window = await run(readReplayWindow(bucket, BOUNDS));
    expect(window.map((entry) => [entry.kind, entry.record === null])).toEqual([
      ["account_erased", false],
      ["account_deletion_withdrawn", true],
      ["profile_deleted", true],
      ["account_erased", true],
    ]);
    expect(window[0]?.key).toBe(keys[0]);
    expect(window[1]?.at).toBe(at);
  });

  it("answers a store that fails as a store error, not as an empty window", async () => {
    const { bucket } = await withRecords([erased(SINCE + 1, "acc_a")]);
    const listing = {
      ...bucket,
      list: () => Promise.reject(new Error("r2 down")),
    };
    const getting = { ...bucket, get: () => Promise.reject(new Error("r2 down")) };
    for (const broken of [listing, getting]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      const exit = await Effect.runPromiseExit(readReplayWindow(broken, BOUNDS));
      expect(JSON.stringify(exit)).toContain("ReplayStoreError");
    }
  });
});

describe("subjects and the cursor", () => {
  const subjectsIn = async (bucket: ReturnType<typeof memoryDeletionRecordBucket>) =>
    groupSubjects(
      (await run(readReplayWindow(bucket, BOUNDS))).flatMap((entry) =>
        entry.record === null ? [] : [{ ...entry, record: entry.record }],
      ),
      (record) => accountOf(record) ?? "",
    );

  it("groups records by subject, each in key order, subjects by their latest record", async () => {
    const { bucket } = await withRecords([
      erased(SINCE + 1, "acc_a"),
      erased(SINCE + 2, "acc_b"),
      erased(SINCE + 3, "acc_a"),
      erased(SINCE + 4, "acc_c"),
    ]);
    const subjects = await subjectsIn(bucket);
    expect(subjects.map((s) => [s.id, s.records.map((r) => r.record.at - SINCE)])).toEqual([
      ["acc_b", [2]],
      ["acc_a", [1, 3]],
      ["acc_c", [4]],
    ]);
  });

  it("round-trips a cursor, a record key that names no one, and refuses anything else", () => {
    const key = recordKey(erased(SINCE, "acc_a"));
    const cursor = encodeReplayCursor(key);
    expect(new RegExp(REPLAY_CURSOR_PATTERN).test(cursor)).toBe(true);
    expect(cursor).not.toContain("acc_a");
    expect(decodeReplayCursor(cursor)).toBe(key);
    for (const bad of ["", "acc_a", `${cursor}x`, `${cursor}.1`, "records/x.json", key]) {
      expect(decodeReplayCursor(bad)).toBeNull();
    }
  });

  it("resumes at the cursor's record inside its subject, and answers null for a record no longer there", async () => {
    const { bucket, keys } = await withRecords([
      erased(SINCE + 1, "acc_a"),
      erased(SINCE + 2, "acc_b"),
      erased(SINCE + 3, "acc_a"),
      erased(SINCE + 4, "acc_c"),
    ]);
    const subjects = await subjectsIn(bucket);
    // Subjects in order: acc_b, acc_a (records 1 and 3), acc_c. The cursor
    // names acc_a's second record: acc_a from it, then acc_c.
    expect(subjectsFrom(subjects, keys[2]!)!.map((s) => [s.subject.id, s.fromIndex])).toEqual([
      ["acc_a", 1],
      ["acc_c", 0],
    ]);
    expect(subjectsFrom(subjects, null)!.map((s) => s.fromIndex)).toEqual([0, 0, 0]);
    await bucket.delete(keys[2]!);
    expect(subjectsFrom(await subjectsIn(bucket), keys[2]!)).toBeNull();
  });
});

describe("the operator's lists", () => {
  const entry = (key: string, reason = "purge_started") => ({
    key,
    kind: "account_deletion_withdrawn",
    reason,
    subject: "acc_a",
  });
  const listed = async (bucket: ReturnType<typeof memoryDeletionRecordBucket>, key: string) =>
    (
      JSON.parse(await (await bucket.get(key))!.text()) as { entries: { key: string }[] }
    ).entries.map((e) => e.key);

  it("writes a run's list whole on its first call and merges later calls by record key", async () => {
    const bucket = memoryDeletionRecordBucket();
    const key = operatorListKey(SINCE, RUN);
    expect(
      await run(
        updateOperatorList(bucket, key, { fresh: true, evaluated: ["k1"], entries: [entry("k1")] }),
      ),
    ).toEqual({ written: true, count: 1 });
    // A later call evaluated k1 again (now settled) and k2.
    expect(
      await run(
        updateOperatorList(bucket, key, {
          fresh: false,
          evaluated: ["k1", "k2"],
          entries: [entry("k2", "other_job")],
        }),
      ),
    ).toEqual({ written: true, count: 1 });
    // A call that evaluated k3 alone keeps k2.
    await run(
      updateOperatorList(bucket, key, { fresh: false, evaluated: ["k3"], entries: [entry("k3")] }),
    );
    expect(await listed(bucket, key)).toEqual(["k2", "k3"]);
  });

  it("keeps another run's list, and writes an empty list rather than deleting one", async () => {
    const bucket = memoryDeletionRecordBucket();
    const first = operatorListKey(SINCE, RUN);
    const second = operatorListKey(SINCE, RUN + 1);
    await run(
      updateOperatorList(bucket, first, { fresh: true, evaluated: ["k1"], entries: [entry("k1")] }),
    );
    expect(
      await run(
        updateOperatorList(bucket, second, { fresh: true, evaluated: ["k1"], entries: [] }),
      ),
    ).toEqual({ written: true, count: 0 });
    expect(await listed(bucket, first)).toEqual(["k1"]);
    expect(await listed(bucket, second)).toEqual([]);
  });

  it("writes nothing when a later call finds no list, its read fails, or it does not parse", async () => {
    const bucket = memoryDeletionRecordBucket();
    const key = operatorListKey(SINCE, RUN);
    let puts = 0;
    const counting = {
      ...bucket,
      put: (...args: Parameters<typeof bucket.put>) => ((puts += 1), bucket.put(...args)),
    };
    const later = { fresh: false, evaluated: ["k2"], entries: [entry("k2")] };
    expect(await run(updateOperatorList(counting, key, later))).toEqual({
      written: false,
      count: 0,
    });
    await bucket.put(key, JSON.stringify({ v: 1, entries: [entry("k1")] }));
    puts = 0;
    const failingRead = { ...counting, get: () => Promise.reject(new Error("r2 down")) };
    expect(await run(updateOperatorList(failingRead, key, later))).toEqual({
      written: false,
      count: 0,
    });
    await bucket.put(key, "not json");
    puts = 0;
    expect((await run(updateOperatorList(counting, key, later))).written).toBe(false);
    expect(puts).toBe(0);
  });

  it("answers not written when a run's first write fails", async () => {
    const bucket = memoryDeletionRecordBucket();
    const failing = { ...bucket, put: () => Promise.reject(new Error("r2 down")) };
    expect(
      await run(
        updateOperatorList(failing, operatorListKey(SINCE, RUN), {
          fresh: true,
          evaluated: ["k1"],
          entries: [entry("k1")],
        }),
      ),
    ).toEqual({ written: false, count: 0 });
  });

  it("writes the holds list whole, and answers false when the bucket fails", async () => {
    const bucket = memoryDeletionRecordBucket();
    const held = { key: "a".repeat(32), kind: "held_job", reason: "logs_cover", subject: "acc_a" };
    expect(await run(writeHoldsList(bucket, [held]))).toBe(true);
    expect(await listed(bucket, HOLDS_LIST_KEY)).toEqual([held.key]);
    expect(await run(writeHoldsList(bucket, []))).toBe(true);
    expect(await listed(bucket, HOLDS_LIST_KEY)).toEqual([]);
    const failing = { ...bucket, put: () => Promise.reject(new Error("r2 down")) };
    expect(await run(writeHoldsList(failing, [held]))).toBe(false);
  });
});

describe("the sweep stop", () => {
  it("is off with no object, on with one, and on when the store fails or does not answer in time", async () => {
    const bucket = memoryDeletionRecordBucket();
    expect(await run(sweepStopState(bucket, Date.now()))).toEqual({ stopped: false });
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const now = Date.now() + 3 * 86_400_000;
    expect(await run(sweepStopState(bucket, now))).toEqual({ stopped: true, ageDays: 3 });
    const broken = { ...bucket, head: () => Promise.reject(new Error("r2 down")) };
    expect(await run(sweepStopState(broken, now))).toEqual({ stopped: true, ageDays: null });
    const hanging = { ...bucket, head: () => new Promise<null>(() => {}) };
    expect(await run(sweepStopState(hanging, now, 20))).toEqual({ stopped: true, ageDays: null });
    expect(await run(sweepStopState(undefined, now))).toEqual({ stopped: false });
  });
});

describe("the memory bucket lists as R2 does", () => {
  it("filters by prefix, starts after a key, pages by limit and cursor", async () => {
    const bucket = memoryDeletionRecordBucket();
    for (const key of ["a/1", "a/2", "a/3", "b/1", "a/0"]) {
      // oxlint-disable-next-line no-await-in-loop -- seeding
      await bucket.put(key, "x");
    }
    const first = await bucket.list({ prefix: "a/", startAfter: "a/0", limit: 2 });
    expect(first.objects.map((o) => o.key)).toEqual(["a/1", "a/2"]);
    expect(first.truncated).toBe(true);
    const second = await bucket.list({
      prefix: "a/",
      startAfter: "a/0",
      limit: 2,
      cursor: first.cursor,
    });
    expect(second.objects.map((o) => o.key)).toEqual(["a/3"]);
    expect(second.truncated).toBe(false);
  });
});
