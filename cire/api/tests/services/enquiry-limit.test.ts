import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  vendorEnquiries,
  vendorEnquirySends,
  vendors,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq, inArray } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb, type TestDb } from "../../src/db/setup";
import {
  checkEnquiryLimit,
  ENQUIRIES_PER_DAY,
  EnquiryRefused,
  lateEmailRecord,
} from "../../src/services/enquiry-limit";
import { recordStatements } from "../test-helpers";
import { insertWedding } from "../test-helpers/wedding";

const NOW = Temporal.Instant.from("2027-03-01T04:00:00Z");
const LISTING = "dv_new";
const OTHER_WEDDING = "wed_other";

type Ago = Temporal.DurationLike;
const ago = (duration: Ago) => NOW.subtract(duration);

interface Sent {
  listing: string;
  opened: Ago;
  emailed?: Ago;
  weddingId?: string;
}

function dbWith(rows: readonly Sent[]): TestDb {
  const db = createDb(":memory:");
  seedDb(db);
  insertWedding(db, { id: OTHER_WEDDING, slug: "other", displayName: "Other" });
  for (const { listing, opened, emailed, weddingId = BOOTSTRAP_WEDDING_ID } of rows) {
    db.insert(vendorEnquirySends)
      .values({
        weddingId,
        directoryVendorId: listing,
        openedAt: ago(opened),
        emailAt: emailed ? ago(emailed) : null,
      })
      .run();
  }
  return db;
}

const openingsAMinuteApart = (count: number, weddingId = BOOTSTRAP_WEDDING_ID): Sent[] =>
  Array.from({ length: count }, (_, n) => ({
    listing: `dv_${n}`,
    opened: { hours: 1, minutes: n },
    weddingId,
  }));

const check = (db: TestDb, now = NOW, listing = LISTING) =>
  Effect.runPromise(
    checkEnquiryLimit(BOOTSTRAP_WEDDING_ID, listing, now).pipe(
      Effect.match({
        onSuccess: () => "may open" as const,
        onFailure: (refused) => {
          expect(refused).toBeInstanceOf(EnquiryRefused);
          return [refused.reason, refused.nextAt.toString()] as const;
        },
      }),
      Effect.provideService(DbService, db),
    ),
  );

const hence = (duration: Ago, from = NOW) => from.add(duration).toString();

describe("whether an enquiry may open", () => {
  it("allows 20 new enquiries in 24 hours", async () => {
    expect(ENQUIRIES_PER_DAY).toBe(20);
    expect(await check(dbWith(openingsAMinuteApart(19)))).toBe("may open");
    expect((await check(dbWith(openingsAMinuteApart(20))))[0]).toBe("limit");
  });

  it("names the moment the 20th newest is 24 hours old, however many there are", async () => {
    const expected = ["limit", hence({ hours: 24 }, ago({ hours: 1, minutes: 19 }))] as const;
    expect(await check(dbWith(openingsAMinuteApart(20)))).toEqual(expected);
    expect(await check(dbWith(openingsAMinuteApart(25)))).toEqual(expected);
  });

  it("allows one at the moment it named, and refuses one a millisecond before", async () => {
    const db = dbWith(openingsAMinuteApart(20));
    const nextAt = ago({ hours: 1, minutes: 19 }).add({ hours: 24 });
    expect(await check(db, nextAt.subtract({ milliseconds: 1 }))).toEqual([
      "limit",
      nextAt.toString(),
    ]);
    expect(await check(db, nextAt)).toBe("may open");
  });

  it("allows one at the moment it named for the listing itself, and refuses one a millisecond before", async () => {
    const db = dbWith([{ listing: LISTING, opened: { hours: 3 } }]);
    const nextAt = NOW.add({ hours: 21 });
    expect(await check(db, nextAt.subtract({ milliseconds: 1 }))).toEqual([
      "recent",
      nextAt.toString(),
    ]);
    expect(await check(db, nextAt)).toBe("may open");
  });

  it.each<[string, Sent, Ago]>([
    ["opened", { listing: LISTING, opened: { hours: 5 } }, { hours: 19 }],
    [
      "emailed, though its enquiry is older",
      { listing: LISTING, opened: { hours: 72 }, emailed: { hours: 2 } },
      { hours: 22 },
    ],
    [
      "emailed after it was opened",
      { listing: LISTING, opened: { hours: 5 }, emailed: { hours: 2 } },
      { hours: 22 },
    ],
    [
      "opened, though its last email is older",
      { listing: LISTING, opened: { hours: 5 }, emailed: { hours: 30 } },
      { hours: 19 },
    ],
  ])("refuses a listing written to in the last 24 hours: %s", async (_, row, wait) => {
    expect(await check(dbWith([row]))).toEqual(["recent", hence(wait)]);
  });

  it("allows a listing last opened and last emailed 24 hours ago", async () => {
    const row = { listing: LISTING, opened: { hours: 24 }, emailed: { hours: 24 } };
    expect(await check(dbWith([row]))).toBe("may open");
  });

  it.each<[string, Sent, ["limit" | "recent", Ago]]>([
    [
      "the listing, when it frees up last",
      { listing: LISTING, opened: { hours: 72 }, emailed: { minutes: 5 } },
      ["recent", { hours: 23, minutes: 55 }],
    ],
    [
      "the 20, when a place frees up last",
      { listing: LISTING, opened: { hours: 72 }, emailed: { hours: 20 } },
      ["limit", { hours: 22, minutes: 41 }],
    ],
    [
      "the 20, when both free up at once",
      { listing: LISTING, opened: { hours: 72 }, emailed: { hours: 1, minutes: 19 } },
      ["limit", { hours: 22, minutes: 41 }],
    ],
  ])("names %s", async (_, row, [reason, wait]) => {
    expect(await check(dbWith([...openingsAMinuteApart(20), row]))).toEqual([reason, hence(wait)]);
  });

  it("counts an enquiry when it was opened, never when a late email about it went", async () => {
    const late = Array.from({ length: 5 }, (_, n): Sent => ({
      listing: `dv_late_${n}`,
      opened: { hours: 48 },
      emailed: { minutes: 1 },
    }));
    expect(await check(dbWith([...openingsAMinuteApart(19), ...late]))).toBe("may open");
  });

  it("counts the wedding's own enquiries, and holds a listing for the wedding that wrote to it", async () => {
    const db = dbWith([
      ...openingsAMinuteApart(20, OTHER_WEDDING),
      { listing: LISTING, opened: { hours: 1 }, weddingId: OTHER_WEDDING },
      { listing: "dv_elsewhere", opened: { hours: 1 } },
    ]);
    expect(await check(db)).toBe("may open");
  });

  it("asks one question of the database", async () => {
    const db = dbWith(openingsAMinuteApart(20));
    const statements = recordStatements(db);
    await check(db);
    expect(statements).toHaveLength(1);
  });
});

describe("the record of a late email", () => {
  const OPENED = ago({ hours: 60 });

  function storedEnquiries(db: TestDb, listings: readonly string[]) {
    for (const listing of listings) {
      const at = { createdAt: OPENED, updatedAt: OPENED };
      db.insert(directoryVendors)
        .values({ id: listing, name: listing, ...at })
        .run();
      db.insert(vendors)
        .values({
          id: `ven_${listing}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          directoryVendorId: listing,
          name: listing,
          category: "florist",
          ...at,
        })
        .run();
      db.insert(vendorEnquiries)
        .values({
          id: `enq_${listing}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          directoryVendorId: listing,
          vendorId: `ven_${listing}`,
          status: "open",
          createdBy: "usr_a",
          lastMessageAt: OPENED,
          ...at,
        })
        .run();
    }
  }

  const sends = (db: TestDb) =>
    db
      .select()
      .from(vendorEnquirySends)
      .orderBy(vendorEnquirySends.directoryVendorId)
      .all()
      .map((row) => [row.directoryVendorId, row.openedAt.toString(), row.emailAt?.toString()]);

  it("is the enquiry's own opening and the email's time, for each enquiry named and no other", async () => {
    const db = dbWith([
      { listing: "dv_b", opened: { hours: 10 }, emailed: { hours: 50 } },
      { listing: "dv_c", opened: { hours: 10 } },
    ]);
    storedEnquiries(db, ["dv_a", "dv_b", "dv_c"]);
    await lateEmailRecord(db, inArray(vendorEnquiries.id, ["enq_dv_a", "enq_dv_b"]), NOW);
    expect(sends(db)).toEqual([
      ["dv_a", OPENED.toString(), NOW.toString()],
      ["dv_b", ago({ hours: 10 }).toString(), NOW.toString()],
      ["dv_c", ago({ hours: 10 }).toString(), undefined],
    ]);
  });

  it("is nothing for an enquiry that is gone", async () => {
    const db = dbWith([]);
    await lateEmailRecord(db, eq(vendorEnquiries.id, "enq_gone"), NOW);
    expect(sends(db)).toEqual([]);
  });
});
