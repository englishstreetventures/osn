import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";

import { type DeletionRecord, r2DeletionRecordStore, recordKey } from "../src/deletion-records";
import {
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
  type OperatorEntry,
  operatorListKey,
  readReplayWindow,
  REPLAY_MAX_LISTS,
  REPLAY_MAX_RECORDS,
} from "../src/deletion-replay";
import { type ReplayProduct, runReplayCall } from "../src/replay-engine";

const SINCE = 1_790_000_000_000;
const UNTIL = SINCE + 3_600_000;
const RUN = SINCE + 7_200_000;
const BOUNDS = { sinceMs: SINCE, untilMs: UNTIL };

type Removed = Extract<DeletionRecord, { readonly kind: "guest_email_removed" }>;

const removed = (at: number, guestId = "gst_a"): Removed => ({
  v: 1,
  kind: "guest_email_removed",
  at,
  weddingId: "wed_a",
  guestId,
});
const erased = (at: number): DeletionRecord => ({
  v: 1,
  kind: "account_erased",
  at,
  accountId: "acc_a",
  profileIds: ["usr_a"],
});
const weddingRecord = (kind: "wedding_deleted" | "wedding_restored", at: number) =>
  ({ v: 1, kind, at, weddingId: "wed_a", profileId: "usr_a" }) satisfies DeletionRecord;

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

async function holding(records: ReadonlyArray<DeletionRecord>) {
  const raw = memoryDeletionRecordBucket();
  const store = r2DeletionRecordStore(raw);
  const keys: string[] = [];
  // oxlint-disable-next-line no-await-in-loop -- in order
  for (const record of records) keys.push((await run(store.write(record))).key);
  const calls = { lists: 0, gets: [] as string[] };
  const bucket: DeletionRecordBucket = {
    ...raw,
    list: (options) => {
      calls.lists += 1;
      return raw.list(options);
    },
    get: (key) => {
      calls.gets.push(key);
      return raw.get(key);
    },
  };
  return { raw, bucket, keys, calls };
}

const times = (n: number, of: (at: number) => DeletionRecord) =>
  Array.from({ length: n }, (_, i) => of(SINCE + i));

describe("a window that holds one person's records many times over", () => {
  it("W7: lists once a page and reads one body for each subject", async () => {
    const { bucket, keys, calls } = await holding([
      ...times(2_400, (at) => removed(at)),
      erased(SINCE + 5_000),
    ]);
    const window = await run(readReplayWindow(bucket, BOUNDS));
    expect(window.map(({ key, older }) => [key, older])).toEqual([
      [keys[2_399], 2_399],
      [keys[2_400], 0],
    ]);
    expect({ lists: calls.lists, gets: calls.gets.toSorted() }).toEqual({
      lists: 3,
      gets: [keys[2_399], keys[2_400]].toSorted(),
    });
  });

  it("W3: reads every record of an account and of a wedding, whose older ones decide too", async () => {
    const records = [
      erased(SINCE),
      erased(SINCE + 1),
      weddingRecord("wedding_deleted", SINCE + 2),
      weddingRecord("wedding_restored", SINCE + 3),
      weddingRecord("wedding_deleted", SINCE + 4),
      weddingRecord("wedding_restored", SINCE + 5),
    ];
    const { bucket } = await holding(records);
    const window = await run(readReplayWindow(bucket, BOUNDS));
    expect(window.map(({ record }) => record)).toEqual(records);
    expect(window.every(({ older }) => older === 0)).toBe(true);
  });

  it("W4: keeps a newest record it cannot read, and reads the one before it in its place", async () => {
    const { raw, bucket, keys, calls } = await holding(times(4, (at) => removed(at)));
    await raw.put(keys[3]!, "not json");
    const window = await run(readReplayWindow(bucket, BOUNDS));
    expect(window.map(({ key, record, older }) => [key, record?.at ?? null, older])).toEqual([
      [keys[2], SINCE + 2, 2],
      [keys[3], null, 0],
    ]);
    expect(calls.gets).toHaveLength(2);
  });

  it("W4: goes back one record, not through every one, when none can be read", async () => {
    const { raw, bucket, keys, calls } = await holding(times(60, (at) => removed(at)));
    // oxlint-disable-next-line no-await-in-loop -- in order
    for (const key of keys) await raw.put(key, "{}");
    const window = await run(readReplayWindow(bucket, BOUNDS));
    expect(window.map(({ key, record, older }) => [key, record, older])).toEqual([
      [keys[58], null, 58],
      [keys[59], null, 0],
    ]);
    expect(calls.gets).toHaveLength(2);
  });

  it("W4: reads no more than the cap when it goes back", async () => {
    const { raw, bucket, keys, calls } = await holding([
      ...times(3, (at) => removed(at, "gst_a")),
      ...times(3, (at) => removed(at + 10, "gst_b")),
    ]);
    await raw.put(keys[2]!, "{}");
    await raw.put(keys[5]!, "{}");
    const window = await run(readReplayWindow(bucket, BOUNDS, { maxRecords: 3 }));
    expect(calls.gets).toHaveLength(3);
    expect(window.reduce((sum, { older }) => sum + 1 + older, 0)).toBe(6);
    expect(window.filter(({ record }) => record !== null)).toHaveLength(1);
  });

  it("W5: refuses more subjects than the cap, reading no body", async () => {
    const guests = REPLAY_MAX_RECORDS + 1;
    const { bucket, calls } = await holding(
      times(guests * 2, (at) => removed(at, `gst_${(at - SINCE) % guests}`)),
    );
    const exit = await Effect.runPromiseExit(readReplayWindow(bucket, BOUNDS));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("ReplayWindowTooLarge");
    expect(calls.gets).toEqual([]);
    const within = await run(
      readReplayWindow(bucket, BOUNDS, { maxRecords: REPLAY_MAX_RECORDS + 1 }),
    );
    expect(within).toHaveLength(guests);
  });

  it("W5: refuses a listing past its bound, reading no body, and takes one that ends on it", async () => {
    const { bucket, calls } = await holding(times(40, (at) => removed(at)));
    const pages = { pageSize: 2 };
    const exit = await Effect.runPromiseExit(
      readReplayWindow(bucket, BOUNDS, { ...pages, maxLists: 19 }),
    );
    expect(JSON.stringify(exit)).toContain("ReplayWindowTooLarge");
    expect({ lists: calls.lists, gets: calls.gets }).toEqual({ lists: 19, gets: [] });
    const window = await run(readReplayWindow(bucket, BOUNDS, { ...pages, maxLists: 20 }));
    expect(window.map(({ older }) => older)).toEqual([39]);
    expect(REPLAY_MAX_LISTS).toBe(20);
  });

  it("reads each of the records written before keys had a tag", async () => {
    const raw = memoryDeletionRecordBucket();
    for (let i = 0; i < 5; i += 1) {
      const record = removed(SINCE + i);
      // oxlint-disable-next-line no-await-in-loop -- in order
      await raw.put(recordKey(record), JSON.stringify(record));
    }
    const window = await run(readReplayWindow(raw, BOUNDS));
    expect(window.map(({ record, older }) => [record?.at, older])).toEqual(
      [0, 1, 2, 3, 4].map((i) => [SINCE + i, 0]),
    );
  });
});

describe("what a call answers for the records it did not read", () => {
  const counted: Array<readonly [string, string, number]> = [];
  const refusing: ReplayProduct<Removed, "guest_email_removed", null> = {
    kinds: ["guest_email_removed"],
    isRecord: (record): record is Removed => record.kind === "guest_email_removed",
    subjectOf: (record) => record.guestId,
    budget: 40,
    metric: (kind, outcome, _dryRun, n) => {
      counted.push([kind, outcome, n]);
    },
    context: () => Effect.succeed(null),
    apply: ({ subject, record }) =>
      Effect.sync(() => {
        for (const { key } of subject.records) {
          record(
            subject.id === "gst_gone"
              ? { key, kind: "guest_email_removed", outcome: "refused", reason: "refused" }
              : { key, kind: "guest_email_removed", outcome: "applied" },
          );
        }
        return { spent: 1, stoppedAt: null };
      }),
  };

  it("W6: counts them with the one that decided, and lists that one alone", async () => {
    const { raw, bucket, keys } = await holding([
      ...times(30, (at) => removed(at)),
      ...times(20, (at) => removed(at + 100, "gst_gone")),
      ...times(5, (at) => removed(at + 200, "gst_garbled")),
    ]);
    await raw.put(keys[53]!, "{}");
    await raw.put(keys[54]!, "{}");
    counted.length = 0;
    const result = await run(
      runReplayCall(refusing, {
        bucket,
        sinceMs: SINCE,
        untilMs: UNTIL,
        run: RUN,
        dryRun: false,
        cursor: null,
      }),
    );
    expect({
      records: result.records,
      unreadable: result.unreadable,
      counts: result.counts,
      operatorList: result.operatorList,
    }).toEqual({
      records: 55,
      unreadable: 5,
      counts: {
        guest_email_removed: { applied: 30, unchanged: 0, refused: 20, needs_operator: 0 },
      },
      operatorList: 3,
    });
    expect(counted.toSorted()).toEqual(
      [
        ["guest_email_removed", "applied", 30],
        ["guest_email_removed", "refused", 20],
        ["guest_email_removed", "unreadable", 1],
        ["guest_email_removed", "unreadable", 4],
      ].toSorted(),
    );
    const list = await raw.get(operatorListKey(SINCE, RUN));
    const { entries } = JSON.parse(await list!.text()) as { entries: OperatorEntry[] };
    expect(entries.map(({ key, reason }) => [key, reason])).toEqual([
      [keys[49], "refused"],
      [keys[53], "unreadable"],
      [keys[54], "unreadable"],
    ]);
  });
});
