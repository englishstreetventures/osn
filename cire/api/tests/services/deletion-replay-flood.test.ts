import { describe, expect, it } from "bun:test";

import { families, guests } from "@cire/db";
import { type DeletionRecord, recordKey } from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import type { TestDb } from "../../src/db/setup";
import { type CireReplayResult, replayCireRecords } from "../../src/services/deletion-replay";
import { hashGuestEmail } from "../../src/services/email-suppression";
import {
  ACCOUNT,
  at,
  bucketWith,
  codeReplaced,
  codesReminted,
  digestStopped,
  emailRemoved,
  erasure,
  linkedWedding,
  linkOf,
  linksRemoved,
  makeDb,
  notice,
  operatorEntries,
  outcome,
  P,
  Q,
  replayed,
  replayInput,
  rowsOf,
  run,
  seat,
  seatsOf,
  unlinked,
  unsubscribed,
  wedding,
} from "../test-helpers/deletion-replay";

const W = "w_flood";
const G = `gst_${W}`;
const F = `fam_${W}`;
const GUEST_ACCOUNT = "acc_flooding";
const ADDRESS = "ada@example.test";

const HASH = await hashGuestEmail(W, ADDRESS);

function restored(row: { givenAtMs?: number; linkedAtMs?: number; account?: string } = {}): TestDb {
  const db = makeDb();
  linkedWedding(db, W, row.account ?? GUEST_ACCOUNT, row.linkedAtMs);
  db.update(guests)
    .set({
      email: ADDRESS,
      emailHash: HASH,
      emailSource: "guest",
      ...(row.givenAtMs === undefined
        ? {}
        : { emailConsentAt: Temporal.Instant.fromEpochMilliseconds(row.givenAtMs) }),
    })
    .where(eq(guests.id, G))
    .run();
  return db;
}

async function untagged(records: ReadonlyArray<DeletionRecord>): Promise<DeletionRecordBucket> {
  const bucket = memoryDeletionRecordBucket();
  await bucket.put(SWEEP_STOP_KEY, "restore\n");
  for (const record of records) {
    // oxlint-disable-next-line no-await-in-loop -- in order
    await bucket.put(recordKey(record), JSON.stringify(record));
  }
  return bucket;
}

describe("one guest who repeats what a guest can do", () => {
  it("W1: 2,100 times leaves room for an account's erasure, and every record applies", async () => {
    const db = restored();
    wedding(db, "w_theirs");
    seat(db, "w_theirs", Q, "owner");
    seat(db, "w_theirs", P, "editor");
    const rounds = 525;
    const flood = Array.from({ length: rounds }, (_, i) => {
      const when = at(i / 10);
      return [
        {
          ...linksRemoved(when, when),
          accountId: GUEST_ACCOUNT,
          profileIds: ["usr_flooding"],
        } as DeletionRecord,
        unlinked(W, G, GUEST_ACCOUNT, when + 1),
        unsubscribed(W, HASH, null, when + 2),
        emailRemoved(W, G, when + 3),
      ];
    }).flat();
    const erased = erasure(
      "account_erased",
      at(30),
      outcome({ removedSeats: [{ weddingId: "w_theirs", profileId: P }] }),
    );
    const bucket = await bucketWith([...flood, erased]);

    const calls: CireReplayResult[] = [];
    let cursor: string | null = null;
    do {
      // oxlint-disable-next-line no-await-in-loop -- each call takes the last one's cursor
      calls.push(await run(db, replayCireRecords(replayInput(bucket, {}, cursor))));
      cursor = calls.at(-1)!.cursor;
    } while (cursor !== null && calls.length < 10);

    expect(cursor).toBeNull();
    expect(calls.length).toBeLessThanOrEqual(2);
    expect(calls.every(({ records }) => records === rounds * 4 + 1)).toBe(true);
    const settled = (kind: keyof CireReplayResult["counts"]) =>
      calls.reduce((sum, { counts }) => sum + counts[kind].applied + counts[kind].unchanged, 0);
    expect({
      links: settled("guest_links_removed"),
      unlinks: settled("guest_unlinked"),
      unsubscribes: settled("guest_unsubscribed"),
      removals: settled("guest_email_removed"),
      erasures: settled("account_erased"),
    }).toEqual({
      links: rounds,
      unlinks: rounds,
      unsubscribes: rounds,
      removals: rounds,
      erasures: 1,
    });
    expect(seatsOf(db, "w_theirs")).toEqual([Q]);
    expect(linkOf(db, W)).toEqual({ linked: false, mark: false });
    expect(db.select({ e: guests.email }).from(guests).where(eq(guests.id, G)).get()).toEqual({
      e: null,
    });
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  const times = [at(10), at(20), at(30)];
  const between = at(25);
  const after = at(40);
  const cases: ReadonlyArray<readonly [string, () => TestDb, (atMs: number) => DeletionRecord]> = [
    [
      "address removals, the address given again between two",
      () => restored({ givenAtMs: between }),
      (t) => emailRemoved(W, G, t),
    ],
    [
      "address removals, the address given again after the last",
      () => restored({ givenAtMs: after }),
      (t) => emailRemoved(W, G, t),
    ],
    ["address removals of a guest who is gone", makeDb, (t) => emailRemoved(W, G, t)],
    [
      "unsubscribes of an address, given again between two",
      () => restored({ givenAtMs: between }),
      (t) => unsubscribed(W, HASH, null, t),
    ],
    [
      "unsubscribes of an account",
      () => restored(),
      (t) => unsubscribed(W, HASH, GUEST_ACCOUNT, t),
    ],
    [
      "digest stops, the digest turned on again between two",
      () => {
        const db = restored();
        seat(db, W, P, "editor");
        notice(db, W, P, { updatedAtMs: between });
        return db;
      },
      (t) => digestStopped(W, P, t),
    ],
    [
      "unlinks, linked again between two",
      () => restored({ linkedAtMs: between }),
      (t) => unlinked(W, G, GUEST_ACCOUNT, t),
    ],
    [
      "unlinks, linked again after the last",
      () => restored({ linkedAtMs: after }),
      (t) => unlinked(W, G, GUEST_ACCOUNT, t),
    ],
    [
      "removals of an account's links, linked again between two",
      () => restored({ account: ACCOUNT, linkedAtMs: between }),
      (t) => linksRemoved(t, t + 1),
    ],
    [
      "removals of an account's links, linked again after the last",
      () => restored({ account: ACCOUNT, linkedAtMs: after }),
      (t) => linksRemoved(t, t + 1),
    ],
    ["new codes of one household", () => restored(), (t) => codeReplaced(W, F, t)],
    ["new codes of a household that is gone", () => restored(), (t) => codeReplaced(W, "fam_x", t)],
    ["re-mints in one style", () => restored(), (t) => codesReminted(W, "simple", t)],
    [
      "re-mints in one style, the last not done until later",
      () => restored(),
      (t) => codesReminted(W, "simple", t, t + 1_000),
    ],
    [
      "re-mints in one style, a household given a code between two",
      () => {
        const db = restored();
        db.update(families)
          .set({ codeChangedAt: Temporal.Instant.fromEpochMilliseconds(between) })
          .where(eq(families.id, F))
          .run();
        return db;
      },
      (t) => codesReminted(W, "simple", t),
    ],
  ];

  it.each(cases)("W2: %s: the same rows and counts as when each is read", async (_n, seed, of) => {
    const aside = { families: ["public_id"], email_suppressions: ["id"] };
    const results = [];
    for (const build of [bucketWith, untagged]) {
      const db = seed();
      // oxlint-disable-next-line no-await-in-loop -- one database at a time
      const bucket = await build(times.map(of));
      // oxlint-disable-next-line no-await-in-loop -- as above
      const counts = await replayed(db, bucket);
      // oxlint-disable-next-line no-await-in-loop -- as above
      const entries = await operatorEntries(bucket);
      results.push({
        counts,
        rows: rowsOf(db, aside),
        reasons: [...new Set(entries.map((entry) => JSON.stringify(entry)))],
      });
      const counted = Object.values(counts).flatMap((byOutcome) => Object.values(byOutcome));
      expect(counted.reduce((sum, n) => sum + n, 0)).toBe(times.length);
    }
    expect(results[0]).toEqual(results[1]!);
  });

  it("W2: a link made after the last removal of an account's links stays, though an older removal never said when it finished", async () => {
    const db = restored({ account: ACCOUNT, linkedAtMs: after });
    const bucket = await bucketWith([linksRemoved(at(10)), linksRemoved(at(30), at(30) + 1)]);
    expect(await replayed(db, bucket)).toEqual({ guest_links_removed: { unchanged: 2 } });
    expect(linkOf(db, W).linked).toBe(true);
  });

  it("W6: a guest the restored rows refuse is one entry for the operator, and every record is counted", async () => {
    const db = restored({ givenAtMs: after });
    const bucket = await bucketWith(times.map((t) => emailRemoved(W, G, t)));
    expect(await replayed(db, bucket)).toEqual({ guest_email_removed: { refused: 3 } });
    expect(await operatorEntries(bucket)).toEqual([{ reason: "refused", subject: G }]);
  });
});
