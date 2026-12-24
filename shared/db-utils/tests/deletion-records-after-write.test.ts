import { Effect, Exit, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  DeletionRecord,
  DeletionRecordRefused,
  DeletionRecordWriteError,
  memoryDeletionRecordStore,
  r2DeletionRecordStore,
} from "../src/deletion-records";

const AT = 1_764_000_000_000;

const digestStopped = (over: Record<string, unknown> = {}): DeletionRecord =>
  ({
    v: 1,
    kind: "rsvp_digest_stopped",
    at: AT,
    weddingId: "wed_0123456789ab",
    profileId: "usr_0123456789ab",
    ...over,
  }) as unknown as DeletionRecord;

const unlinked = (over: Record<string, unknown> = {}): DeletionRecord =>
  ({
    v: 1,
    kind: "guest_unlinked",
    at: AT,
    weddingId: "wed_0123456789ab",
    guestId: "gst_0123456789ab",
    osnAccountId: "acc_0123456789ab",
    ...over,
  }) as unknown as DeletionRecord;

const outcome = {
  deletedWeddings: ["wed_a"],
  removedSeats: [{ weddingId: "wed_b", profileId: "usr_0123456789ab" }],
  unsettledWeddings: [],
  cleanUp: "done" as const,
  finished: true,
};

const erasure = (kind: string, over: Record<string, unknown> = {}) => ({
  v: 1,
  kind,
  at: AT,
  accountId: "acc_0123456789ab",
  profileIds: ["usr_0123456789ab"],
  ...(kind === "account_erased" ? {} : { deleteEverything: false, deleteActions: [] }),
  ...over,
});

const linksRemoved = (over: Record<string, unknown> = {}) => ({
  v: 1,
  kind: "guest_links_removed",
  at: AT,
  accountId: "acc_0123456789ab",
  profileIds: ["usr_0123456789ab"],
  ...over,
});

const failureOf = async <A, E>(effect: Effect.Effect<A, E>): Promise<E | undefined> => {
  const exit = await Effect.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) return undefined;
  const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  return failure?._tag === "Fail" ? failure.error : undefined;
};

describe("the records of a stopped RSVP digest and a guest's unlink", () => {
  it("keep the wedding and who it was for, by id, and read back as written", async () => {
    const store = memoryDeletionRecordStore();
    for (const record of [digestStopped(), unlinked()]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind at a time
      await Effect.runPromise(store.write(record));
    }
    expect(store.records()).toEqual([digestStopped(), unlinked()]);
    expect(store.records().map((r) => Schema.decodeUnknownSync(DeletionRecord)(r))).toEqual([
      digestStopped(),
      unlinked(),
    ]);
  });

  it.each([
    ["a digest stop with a handle", digestStopped({ handle: "ann" })],
    ["a digest stop whose profile is an address", digestStopped({ profileId: "ann@example.com" })],
    ["a digest stop with no wedding", digestStopped({ weddingId: undefined })],
    ["an unlink with an address", unlinked({ accountEmail: "ann@example.com" })],
    ["an unlink whose guest is a name", unlinked({ guestId: "Ann Lee" })],
    ["an unlink with no account", unlinked({ osnAccountId: null })],
  ])("refuses %s, and keeps nothing", async (_name, record) => {
    const store = memoryDeletionRecordStore();
    expect(await failureOf(store.write(record))).toBeInstanceOf(DeletionRecordRefused);
    expect(store.records()).toEqual([]);
  });

  it.each([
    ["a digest stop", digestStopped()],
    ["an unlink", unlinked()],
  ])("%s whose put answered too late stays once it lands: the change went ahead", async (_n, r) => {
    const objects = new Map<string, string>();
    let land: () => void = () => undefined;
    const store = r2DeletionRecordStore(
      {
        put: (key, value) =>
          new Promise<null>((resolve) => {
            land = () => {
              objects.set(key, value);
              resolve(null);
            };
          }),
        delete: async (key) => {
          objects.delete(key);
        },
      },
      { timeoutMs: 20 },
    );

    const failure = await failureOf(store.write(r));
    expect(failure).toBeInstanceOf(DeletionRecordWriteError);
    const { landing } = failure as DeletionRecordWriteError;
    expect(landing).toBeInstanceOf(Promise);
    land();
    await landing;
    expect(objects.size).toBe(1);
  });
});

describe("the time a record's call finished", () => {
  it.each(["organiser_data_removed", "cire_data_erased", "account_erased"])(
    "%s takes it in its outcome, and an outcome without it still reads",
    async (kind) => {
      const store = memoryDeletionRecordStore();
      const dated = erasure(kind, { outcome: { ...outcome, doneAt: AT + 1_500 } });
      const undated = erasure(kind, { outcome });
      await Effect.runPromise(store.write(dated as unknown as DeletionRecord));
      await Effect.runPromise(store.write(undated as unknown as DeletionRecord));
      expect(store.records()).toEqual([dated, undated] as unknown as DeletionRecord[]);
    },
  );

  it("a guest's removal of their links takes it, and one without it still reads", async () => {
    const store = memoryDeletionRecordStore();
    const dated = linksRemoved({ doneAt: AT + 1_500 });
    await Effect.runPromise(store.write(dated as unknown as DeletionRecord));
    await Effect.runPromise(store.write(linksRemoved() as unknown as DeletionRecord));
    expect(store.records()).toEqual([dated, linksRemoved()] as unknown as DeletionRecord[]);
  });

  it.each([
    ["a date in words", "2026-12-01"],
    ["a fraction of a millisecond", AT + 0.5],
  ])("refuses %s", async (_name, doneAt) => {
    const store = memoryDeletionRecordStore();
    for (const record of [
      erasure("account_erased", { outcome: { ...outcome, doneAt } }),
      linksRemoved({ doneAt }),
    ]) {
      expect(
        // oxlint-disable-next-line no-await-in-loop -- one kind at a time
        await failureOf(store.write(record as unknown as DeletionRecord)),
      ).toBeInstanceOf(DeletionRecordRefused);
    }
    expect(store.records()).toEqual([]);
  });
});
