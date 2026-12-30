import { Data, Effect, Exit, Logger, References } from "effect";
import { describe, expect, it } from "vitest";

import {
  type DeletionRecord,
  type R2BucketLike,
  r2DeletionRecordStore,
  recordKey,
  recordSubjectTag,
  withDeletionRecord,
} from "../src/deletion-records";
import { type DeletionRecordBucket, memoryDeletionRecordBucket } from "../src/deletion-replay";

const AT = 1_764_000_000_000;

const removed = (at: number, guestId = "gst_a"): DeletionRecord => ({
  v: 1,
  kind: "guest_email_removed",
  at,
  weddingId: "wed_a",
  guestId,
});
const stopped = (at: number): DeletionRecord => ({
  v: 1,
  kind: "rsvp_digest_stopped",
  at,
  weddingId: "wed_a",
  profileId: "gst_a",
});
const deleted = (at: number): DeletionRecord => ({
  v: 1,
  kind: "wedding_deleted",
  at,
  weddingId: "wed_a",
  profileId: "usr_a",
});

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const held = async (bucket: DeletionRecordBucket): Promise<string[]> =>
  (await bucket.list({ prefix: "records/" })).objects.map(({ key }) => {
    const [, at, kind] = /^records\/(\d{13})-([a-z_]+)-/.exec(key)!;
    return `${kind}@${Number(at) - AT}`;
  });

class Refused extends Data.TaggedError("Refused")<{}> {}
class Failed extends Data.TaggedError("Failed")<{}> {}

const request = (
  store: ReturnType<typeof r2DeletionRecordStore>,
  record: DeletionRecord,
  end: Effect.Effect<boolean, Refused | Failed> = Effect.succeed(true),
) =>
  withDeletionRecord(store, {
    build: (of: DeletionRecord) => of,
    perform: (write) => write(record).pipe(Effect.andThen(end)),
    accepted: (took) => took,
    refused: (error) => error._tag === "Refused",
  });

describe("a repeat of one person's request", () => {
  it("P1: leaves one record, the newest, however often it is repeated", async () => {
    const bucket = memoryDeletionRecordBucket();
    const store = r2DeletionRecordStore(bucket);
    for (let i = 0; i < 50; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      await run(request(store, removed(AT + i)));
    }
    expect(await held(bucket)).toEqual(["guest_email_removed@49"]);
  });

  it.each([
    ["the database refused", Effect.fail(new Refused()), ["guest_email_removed@0"]],
    ["was not accepted", Effect.succeed(false), ["guest_email_removed@0"]],
    [
      "failed, so may have landed,",
      Effect.fail(new Failed()),
      ["guest_email_removed@0", "guest_email_removed@1"],
    ],
    [
      "died, so may have landed,",
      Effect.die(new Error("the database broke")),
      ["guest_email_removed@0", "guest_email_removed@1"],
    ],
  ])("P2: that %s leaves the older record, until one is accepted", async (_name, end, left) => {
    const bucket = memoryDeletionRecordBucket();
    const store = r2DeletionRecordStore(bucket);
    await run(request(store, removed(AT)));
    await Effect.runPromiseExit(request(store, removed(AT + 1), end));
    expect(await held(bucket)).toEqual(left);
    await run(request(store, removed(AT + 2)));
    expect(await held(bucket)).toEqual(["guest_email_removed@2"]);
  });

  it("P2: whose record could not be written leaves the older one", async () => {
    const bucket = memoryDeletionRecordBucket();
    let down = false;
    const store = r2DeletionRecordStore({
      ...bucket,
      put: (key, value) => (down ? Promise.reject(new Error("down")) : bucket.put(key, value)),
    });
    await run(request(store, removed(AT)));
    down = true;
    expect(Exit.isFailure(await Effect.runPromiseExit(request(store, removed(AT + 1))))).toBe(true);
    expect(await held(bucket)).toEqual(["guest_email_removed@0"]);
  });

  it("P2: whose record went with the refusal is deleted once, not again by a later request", async () => {
    const bucket = memoryDeletionRecordBucket();
    const tried: string[] = [];
    const store = r2DeletionRecordStore({
      ...bucket,
      delete: (key) => {
        tried.push(key);
        return bucket.delete(key);
      },
    });
    for (let i = 0; i < 5; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      await Effect.runPromiseExit(request(store, removed(AT + i), Effect.fail(new Refused())));
    }
    await run(request(store, removed(AT + 5)));
    expect({ tried: tried.length, distinct: new Set(tried).size }).toEqual({
      tried: 5,
      distinct: 5,
    });
    expect(await held(bucket)).toEqual(["guest_email_removed@5"]);
  });

  it("P3: takes no record of another person, another kind, a kind with no tag, or another instance", async () => {
    const bucket = memoryDeletionRecordBucket();
    await run(request(r2DeletionRecordStore(bucket), removed(AT)));
    const store = r2DeletionRecordStore(bucket);
    for (const one of [
      removed(AT + 1),
      removed(AT + 2, "gst_b"),
      stopped(AT + 3),
      deleted(AT + 4),
      deleted(AT + 5),
      removed(AT + 6),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      await run(request(store, one));
    }
    expect(await held(bucket)).toEqual([
      "guest_email_removed@0",
      "guest_email_removed@2",
      "rsvp_digest_stopped@3",
      "wedding_deleted@4",
      "wedding_deleted@5",
      "guest_email_removed@6",
    ]);
  });

  it.each([
    ["the older one last", [1, 0]],
    ["the newer one last", [0, 1]],
  ])("P4: of two at once, accepted with %s, leaves the newer alone", async (_name, order) => {
    const bucket = memoryDeletionRecordBucket();
    const store = r2DeletionRecordStore(bucket);
    const written = [
      await run(store.write(removed(AT))),
      await run(store.write(removed(AT + 1))),
    ] as const;
    // oxlint-disable-next-line no-await-in-loop -- the order is what is tested
    for (const at of order) await run(store.accepted!(written[at]!));
    expect(await held(bucket)).toEqual(["guest_email_removed@1"]);
  });

  it("P4: an older one written and accepted after the newer one was goes too", async () => {
    const bucket = memoryDeletionRecordBucket();
    const store = r2DeletionRecordStore(bucket);
    await run(request(store, removed(AT + 1)));
    await run(request(store, removed(AT)));
    expect(await held(bucket)).toEqual(["guest_email_removed@1"]);
  });

  it.each([
    ["fails", () => Promise.reject(new Error("down"))],
    [
      "throws",
      () => {
        throw new Error("down");
      },
    ],
    ["never answers", () => new Promise<void>(() => undefined)],
  ] as ReadonlyArray<readonly [string, R2BucketLike["delete"]]>)(
    "P5: is accepted when the older record's delete %s, and soon",
    async (_name, broken) => {
      const bucket = memoryDeletionRecordBucket();
      const tried: string[] = [];
      const store = r2DeletionRecordStore(
        {
          ...bucket,
          delete: (key) => {
            tried.push(key);
            return broken(key);
          },
        },
        { timeoutMs: 30 },
      );
      await run(request(store, removed(AT)));
      const began = performance.now();
      expect(await run(request(store, removed(AT + 1)))).toBe(true);
      expect(performance.now() - began).toBeLessThan(2_000);
      expect(tried).toHaveLength(1);
      expect(await held(bucket)).toEqual(["guest_email_removed@0", "guest_email_removed@1"]);
    },
  );

  it("P5: an older record that could not be deleted is logged by kind and reason, never by its key", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const sink = Logger.make((options) => {
      lines.push({
        message: options.message,
        ...options.fiber.getRef(References.CurrentLogAnnotations),
      });
    });
    const store = r2DeletionRecordStore({
      ...memoryDeletionRecordBucket(),
      delete: () => Promise.reject(new Error("down")),
    });
    await run(request(store, removed(AT)));
    await run(request(store, removed(AT + 1)).pipe(Effect.provide(Logger.layer([sink]))));
    expect(lines).toEqual([
      { message: ["deletion record left behind"], kind: "guest_email_removed", reason: "failed" },
    ]);
  });

  it("P6: is told from every other person's by 24 hex digits of the hash of whole ids", async () => {
    const store = r2DeletionRecordStore(memoryDeletionRecordBucket());
    const written = await run(
      store.write({
        ...removed(AT, `${"g".repeat(63)}a`),
        weddingId: `${"w".repeat(63)}a`,
      } as DeletionRecord),
    );
    expect(recordSubjectTag(written.key)).toBe("guest_email_removed-10e11b6b8fa9b99f24600483");
  });

  it("P6: is remembered for the 10,000 people the instance last wrote for, and no more", async () => {
    const bucket = memoryDeletionRecordBucket();
    const store = r2DeletionRecordStore(bucket);
    await run(request(store, removed(AT, "gst_0")));
    await run(request(store, removed(AT, "gst_1")));
    await run(request(store, removed(AT, "gst_2")));
    for (let i = 3; i < 10_000; i += 1) {
      const tag = i.toString(16).padStart(8, "0").padEnd(32, "0");
      const key = recordKey(removed(AT, `gst_${i}`), tag);
      Effect.runSync(store.accepted!({ key, kind: "guest_email_removed" }));
    }
    for (const [ms, guest] of [
      [1, "gst_0"],
      [2, "gst_10000"],
      [3, "gst_0"],
      [4, "gst_2"],
      [5, "gst_1"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- the order is what is tested
      await run(request(store, removed(AT + ms, guest)));
    }
    const left = await Promise.all(
      (await bucket.list({ prefix: "records/" })).objects.map(async ({ key }) => {
        const { at, guestId } = JSON.parse(await (await bucket.get(key))!.text());
        return `${guestId}@${at - AT}`;
      }),
    );
    expect(left).toEqual(["gst_1@0", "gst_10000@2", "gst_0@3", "gst_2@4", "gst_1@5"]);
  });

  it("P6: that keeps failing leaves at most fifty deletes to the one accepted", async () => {
    const bucket = memoryDeletionRecordBucket();
    let tried = 0;
    const store = r2DeletionRecordStore({
      ...bucket,
      delete: (key) => {
        tried += 1;
        return bucket.delete(key);
      },
    });
    for (let i = 0; i < 60; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      await Effect.runPromiseExit(request(store, removed(AT + i), Effect.fail(new Failed())));
    }
    await run(request(store, removed(AT + 60)));
    expect(tried).toBe(49);
    expect(await held(bucket)).toHaveLength(12);
  });
});
