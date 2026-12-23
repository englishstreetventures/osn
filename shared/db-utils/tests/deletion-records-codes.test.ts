import { Effect, Exit, Logger, References, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  DeletionRecord,
  DeletionRecordRefused,
  DeletionRecordWriteError,
  instrumentDeletionRecords,
  memoryDeletionRecordStore,
  r2DeletionRecordStore,
} from "../src/deletion-records";
import {
  decodeReplayCursor,
  encodeReplayCursor,
  memoryDeletionRecordBucket,
} from "../src/deletion-replay";

const AT = 1_764_000_000_000;
const WEDDING = "wed_0123456789ab";
const HOUSEHOLD = "fam_0123456789ab";

type Loose = Record<string, unknown>;
const record = (fields: Loose): DeletionRecord =>
  ({ v: 1, at: AT, ...fields }) as unknown as DeletionRecord;

const replaced = (over: Loose = {}) =>
  record({ kind: "household_code_replaced", weddingId: WEDDING, familyId: HOUSEHOLD, ...over });
const reminted = (over: Loose = {}) =>
  record({
    kind: "household_codes_reminted",
    weddingId: WEDDING,
    codeStyle: "simple",
    doneAt: AT + 900,
    ...over,
  });

const failureOf = async <A, E>(effect: Effect.Effect<A, E>): Promise<E | undefined> => {
  const exit = await Effect.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) return undefined;
  const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  return failure?._tag === "Fail" ? failure.error : undefined;
};

async function hexOf(of: DeletionRecord): Promise<string> {
  const { key } = await Effect.runPromise(
    r2DeletionRecordStore(memoryDeletionRecordBucket()).write(of),
  );
  const found = /-([0-9a-f]{32})\.json$/.exec(key);
  if (found === null) throw new Error(`no hex in ${key}`);
  return found[1]!;
}
const tagOf = async (of: DeletionRecord): Promise<string> => (await hexOf(of)).slice(0, 24);

describe("the records of a replaced household code", () => {
  it("K1: keep ids, a style and times, and read back as written", async () => {
    const store = memoryDeletionRecordStore();
    const all = [
      replaced(),
      reminted(),
      reminted({ codeStyle: "secure" }),
      reminted({ codeStyle: null }),
    ];
    for (const one of all) {
      // oxlint-disable-next-line no-await-in-loop -- one kind at a time
      await Effect.runPromise(store.write(one));
    }
    expect(store.records()).toEqual(all);
    expect(store.records().map((r) => Schema.decodeUnknownSync(DeletionRecord)(r))).toEqual(all);
  });

  it.each([
    ["a replaced code that holds the code", replaced({ publicId: "SMITH-IVY-AB12CD" })],
    ["a replaced code whose household is a name", replaced({ familyId: "The Smiths" })],
    ["a replaced code with no wedding", replaced({ weddingId: undefined })],
    ["a re-mint that holds codes", reminted({ codes: ["SMITH-IVY-AB12CD"] })],
    ["a re-mint in a style there is none of", reminted({ codeStyle: "plain" })],
    ["a re-mint that says nothing of its style", reminted({ codeStyle: undefined })],
    ["a re-mint with no finish", reminted({ doneAt: undefined })],
  ])("K1: refuses %s, and keeps nothing", async (_name, one) => {
    const store = memoryDeletionRecordStore();
    expect(await failureOf(store.write(one))).toBeInstanceOf(DeletionRecordRefused);
    expect(store.records()).toEqual([]);
  });

  it.each([
    ["a replaced code", replaced()],
    ["a re-mint", reminted()],
  ])("K2: %s whose put answered too late stays once it lands", async (_name, one) => {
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
    const failure = await failureOf(store.write(one));
    expect(failure).toBeInstanceOf(DeletionRecordWriteError);
    const { landing } = failure as DeletionRecordWriteError;
    expect(landing).toBeInstanceOf(Promise);
    land();
    await landing;
    expect(objects.size).toBe(1);
  });
});

const MAILBOX = "a".repeat(64);
const later = { at: AT + 86_400_000 };

const TAGGED: ReadonlyArray<readonly [string, Loose, ReadonlyArray<Loose>]> = [
  [
    "guest_email_removed",
    { weddingId: WEDDING, guestId: "gst_a" },
    [{ guestId: "gst_b" }, { weddingId: "wed_b" }],
  ],
  [
    "guest_unsubscribed",
    { weddingId: WEDDING, mailbox: MAILBOX, osnAccountId: null },
    [{ mailbox: "b".repeat(64) }, { weddingId: "wed_b" }, { osnAccountId: "acc_a" }],
  ],
  [
    "rsvp_digest_stopped",
    { weddingId: WEDDING, profileId: "usr_a" },
    [{ profileId: "usr_b" }, { weddingId: "wed_b" }],
  ],
  [
    "guest_unlinked",
    { weddingId: WEDDING, guestId: "gst_a", osnAccountId: "acc_a" },
    [{ guestId: "gst_b" }, { osnAccountId: "acc_b" }, { weddingId: "wed_b" }],
  ],
  [
    "guest_links_removed",
    { accountId: "acc_a", profileIds: ["usr_a", "usr_b"] },
    [{ accountId: "acc_b" }, { profileIds: ["usr_a"] }, { profileIds: ["usr_a", "usr_b", "c"] }],
  ],
  [
    "household_code_replaced",
    { weddingId: WEDDING, familyId: HOUSEHOLD },
    [{ familyId: "fam_b" }, { weddingId: "wed_b" }],
  ],
  [
    "household_codes_reminted",
    { weddingId: WEDDING, codeStyle: "simple", doneAt: AT + 900 },
    [{ weddingId: "wed_b" }, { codeStyle: "secure" }],
  ],
];

describe("the tag in a record's key", () => {
  it.each(TAGGED)(
    "T1: two %s records of one subject share it, and another subject's does not",
    async (kind, fields, others) => {
      const first = await hexOf(record({ kind, ...fields }));
      const again = await hexOf(record({ kind, ...fields, ...later }));
      expect(again.slice(0, 24)).toBe(first.slice(0, 24));
      expect(again).not.toBe(first);
      const tags = [first.slice(0, 24)];
      for (const over of others) {
        // oxlint-disable-next-line no-await-in-loop -- one subject at a time
        tags.push(await tagOf(record({ kind, ...fields, ...over })));
      }
      expect(new Set(tags).size).toBe(others.length + 1);
    },
  );

  it("T1: a time a record finished, or the order of its profiles, does not change it", async () => {
    const links = { kind: "guest_links_removed", accountId: "acc_a" };
    const tag = await tagOf(record({ ...links, profileIds: ["usr_a", "usr_b"] }));
    expect(await tagOf(record({ ...links, profileIds: ["usr_b", "usr_a"], doneAt: AT + 5 }))).toBe(
      tag,
    );
    expect(await tagOf(reminted({ doneAt: AT + 5_000 }))).toBe(await tagOf(reminted()));
  });

  it("T1: two kinds that name the same ids do not share it", async () => {
    const tags = await Promise.all([
      tagOf(record({ kind: "guest_email_removed", weddingId: WEDDING, guestId: "x" })),
      tagOf(record({ kind: "rsvp_digest_stopped", weddingId: WEDDING, profileId: "x" })),
      tagOf(record({ kind: "household_code_replaced", weddingId: WEDDING, familyId: "x" })),
    ]);
    expect(new Set(tags).size).toBe(3);
  });

  it.each([
    ["an erased account", { kind: "account_erased", accountId: "acc_a", profileIds: ["usr_a"] }],
    ["a deleted wedding", { kind: "wedding_deleted", weddingId: WEDDING, profileId: "usr_a" }],
    ["a restored wedding", { kind: "wedding_restored", weddingId: WEDDING, profileId: "usr_a" }],
    ["a deleted profile", { kind: "profile_deleted", accountId: "acc_a", profileId: "usr_a" }],
    [
      "a re-mint that failed",
      { kind: "household_codes_reminted", weddingId: WEDDING, codeStyle: null, doneAt: AT },
    ],
  ])("T1: %s has none: every record of it is read", async (_name, fields) => {
    expect(await tagOf(record(fields))).not.toBe(await tagOf(record(fields)));
  });

  it.each(TAGGED)(
    "T2: a %s key is one a cursor can name, and holds no id",
    async (kind, fields) => {
      const { key } = await Effect.runPromise(
        r2DeletionRecordStore(memoryDeletionRecordBucket()).write(record({ kind, ...fields })),
      );
      expect(decodeReplayCursor(encodeReplayCursor(key))).toBe(key);
      const ids = Object.values(fields)
        .flat()
        .filter((value) => typeof value === "string" && value.length > 6);
      for (const id of ids) expect(key).not.toContain(id);
    },
  );
});

describe("the log line of a record that could not be written", () => {
  const annotationsOf = async (one: DeletionRecord) => {
    const lines: Array<Record<string, unknown>> = [];
    const sink = Logger.make((options) => {
      lines.push({
        message: options.message,
        ...options.fiber.getRef(References.CurrentLogAnnotations),
      });
    });
    const store = instrumentDeletionRecords(
      r2DeletionRecordStore({
        put: async () => {
          throw new Error("the bucket is down");
        },
        delete: async () => undefined,
      }),
      { spanName: "test.deletion_record.write", count: () => undefined },
    );
    await Effect.runPromiseExit(
      store.write(one).pipe(Effect.provide(Logger.layer([sink]))) as Effect.Effect<unknown>,
    );
    return lines;
  };

  it.each([
    [
      "an unsubscribe",
      record({
        kind: "guest_unsubscribed",
        weddingId: WEDDING,
        mailbox: MAILBOX,
        osnAccountId: null,
      }),
    ],
    [
      "a stopped digest",
      record({ kind: "rsvp_digest_stopped", weddingId: WEDDING, profileId: "u" }),
    ],
    ["a replaced code", replaced()],
    ["a re-mint", reminted()],
  ])("T3: %s leaves its key out: its tag can be worked out from the ids", async (_name, one) => {
    const lines = await annotationsOf(one);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: one.kind, tag: "DeletionRecordWriteError" });
    expect(lines[0]).not.toHaveProperty("key");
  });

  it.each([
    [
      "an address removal",
      record({ kind: "guest_email_removed", weddingId: WEDDING, guestId: "g" }),
    ],
    ["an erasure", record({ kind: "account_erased", accountId: "acc_a", profileIds: ["usr_a"] })],
  ])("T3: %s keeps its key, which the operator deletes a stray record by", async (_name, one) => {
    const [line] = await annotationsOf(one);
    expect(line?.key).toMatch(new RegExp(`^records/${AT}-${one.kind}-[0-9a-f]{32}\\.json$`));
  });
});
