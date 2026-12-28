import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  vendorEnquiries,
  vendorEnquirySends,
  vendors,
  weddingHosts,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, getTableColumns, inArray } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb, type TestDb } from "../../src/db/setup";
import {
  checkEnquiryLimit,
  ENQUIRIES_PER_DAY,
  EnquiryRefused,
  lateEmailRecord,
  openingStatements,
  SENDER_ENQUIRIES_PER_DAY,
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

const EDITOR = "usr_editor_elsewhere";

const checkFor = (
  db: TestDb,
  weddingId: string,
  createdBy: string,
  { now = NOW, listing = LISTING }: { now?: Temporal.Instant; listing?: string } = {},
) =>
  Effect.runPromise(
    checkEnquiryLimit({ weddingId, directoryVendorId: listing, createdBy }, now).pipe(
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

const check = (db: TestDb, now = NOW, listing = LISTING) =>
  checkFor(db, BOOTSTRAP_WEDDING_ID, EDITOR, { now, listing });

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

describe("whether an enquiry may open across the weddings its sender made", () => {
  const SENDER = "usr_sender";
  const PARTNER = "usr_partner";
  const [W1, W2, W3, GIVEN] = ["wed_one", "wed_two", "wed_three", "wed_given"] as const;

  const seat = (
    db: TestDb,
    weddingId: string,
    osnProfileId: string,
    addedByOsnProfileId: string,
    role: typeof weddingHosts.$inferInsert.role = "owner",
  ) =>
    db
      .insert(weddingHosts)
      .values({
        id: `whost_${weddingId}_${osnProfileId}`,
        weddingId,
        osnProfileId,
        addedByOsnProfileId,
        role,
        createdAt: NOW,
      })
      .run();

  function weddingsWith(rows: readonly Sent[]): TestDb {
    const db = dbWith([]);
    for (const id of [W1, W2, W3]) {
      insertWedding(db, { id, slug: id, displayName: id, owners: [SENDER] });
    }
    insertWedding(db, { id: GIVEN, slug: GIVEN, displayName: GIVEN, owners: [PARTNER] });
    seat(db, W3, PARTNER, SENDER);
    seat(db, GIVEN, SENDER, PARTNER);
    for (const { listing, opened, emailed, weddingId = W1 } of rows) {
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

  const across = (count: number, weddingIds: readonly string[] = [W1, W2]): Sent[] =>
    Array.from({ length: count }, (_, n) => ({
      listing: `dv_${n}`,
      opened: { hours: 1, minutes: n },
      weddingId: weddingIds[n % weddingIds.length]!,
    }));
  const from = (db: TestDb, weddingId: string, createdBy = SENDER, now = NOW) =>
    checkFor(db, weddingId, createdBy, { now });

  it("allows 40 in 24 hours across them, and names the moment the 40th newest is 24 hours old", async () => {
    expect(SENDER_ENQUIRIES_PER_DAY).toBe(40);
    expect(await from(weddingsWith(across(39)), W3)).toBe("may open");
    const db = weddingsWith(across(40));
    const nextAt = ago({ hours: 1, minutes: 39 }).add({ hours: 24 });
    expect(await from(db, W3)).toEqual(["sender_limit", nextAt.toString()]);
    expect(await from(db, W3, SENDER, nextAt.subtract({ milliseconds: 1 }))).toEqual([
      "sender_limit",
      nextAt.toString(),
    ]);
    expect(await from(db, W3, SENDER, nextAt)).toBe("may open");
  });

  it("holds nobody else who sends from one of them", async () => {
    const db = weddingsWith([
      ...across(40),
      { listing: LISTING, opened: { hours: 1 }, weddingId: W1 },
    ]);
    seat(db, W3, EDITOR, SENDER, "editor");
    expect(await from(db, W3, PARTNER)).toBe("may open");
    expect(await from(db, W3, EDITOR)).toBe("may open");
  });

  it("neither holds nor counts a wedding whose seat somebody else gave", async () => {
    const db = weddingsWith([
      ...across(39),
      ...across(20, [GIVEN]),
      { listing: LISTING, opened: { hours: 2 }, weddingId: GIVEN },
    ]);
    expect(await from(db, W3)).toBe("may open");
    const full = weddingsWith([
      ...across(40),
      { listing: LISTING, opened: { hours: 1 }, weddingId: W1 },
    ]);
    expect(await from(full, GIVEN)).toBe("may open");
  });

  const seatOf = (weddingId: string) =>
    and(eq(weddingHosts.weddingId, weddingId), eq(weddingHosts.osnProfileId, SENDER));

  it.each(["editor", "viewer", "helper"] as const)(
    "holds a wedding whose maker is now its %s, sent from or counted",
    async (role) => {
      const nowOn = (weddingId: string, rows: readonly Sent[]) => {
        const db = weddingsWith(rows);
        db.update(weddingHosts).set({ role }).where(seatOf(weddingId)).run();
        return db;
      };
      const wait = ["sender_limit", hence({ hours: 22, minutes: 21 })] as const;
      expect(await from(nowOn(W3, across(40)), W3)).toEqual(wait);
      expect(await from(nowOn(W1, across(40)), W3)).toEqual(wait);
      const wrote = [{ listing: LISTING, opened: { hours: 1 }, weddingId: W1 }];
      expect(await from(nowOn(W1, wrote), W2)).toEqual(["sender_recent", hence({ hours: 23 })]);
      expect(await from(nowOn(W2, wrote), W2)).toEqual(["sender_recent", hence({ hours: 23 })]);
    },
  );

  it("leaves out a wedding its maker has left, whoever seats them there again", async () => {
    const wrote = { listing: LISTING, opened: { hours: 1 } };
    const db = weddingsWith([...across(40), { ...wrote, weddingId: W1 }]);
    db.delete(weddingHosts).where(seatOf(W1)).run();
    expect(await from(db, W3)).toBe("may open");
    seat(db, W1, SENDER, PARTNER);
    expect(await from(db, W3)).toBe("may open");

    const from1 = weddingsWith([...across(40, [W2, W3]), { ...wrote, weddingId: W2 }]);
    from1.delete(weddingHosts).where(seatOf(W1)).run();
    seat(from1, W1, SENDER, PARTNER);
    expect(await from(from1, W1)).toBe("may open");
  });

  it.each(["owner", "editor", "viewer", "helper"] as const)(
    "never counts a wedding where somebody else made them its %s",
    async (role) => {
      const db = weddingsWith([
        ...across(39),
        ...across(20, [GIVEN]),
        { listing: LISTING, opened: { hours: 1 }, weddingId: GIVEN },
      ]);
      db.update(weddingHosts).set({ role }).where(seatOf(GIVEN)).run();
      expect(await from(db, W3)).toBe("may open");
    },
  );

  it.each<[string, number, Ago, "sender_limit" | "limit", Ago]>([
    ["the 40 across them, whose 40th is newer", 40, { hours: 1 }, "sender_limit", { hours: 23 }],
    ["the wedding's 20, whose 20th is newer", 20, { hours: 3 }, "limit", { hours: 22 }],
    ["the wedding's 20, when both free up in one second", 20, { hours: 2 }, "limit", { hours: 22 }],
  ])("names %s", async (_, elsewhere, opened, reason, wait) => {
    const db = weddingsWith([
      ...Array.from({ length: 20 }, (_row, n) => ({
        listing: `dv_here_${n}`,
        opened: { hours: 2 },
        weddingId: W3,
      })),
      ...Array.from({ length: elsewhere }, (_row, n) => ({
        listing: `dv_there_${n}`,
        opened,
        weddingId: [W1, W2][n % 2]!,
      })),
    ]);
    expect(await from(db, W3)).toEqual([reason, hence(wait)]);
  });

  it("counts one sent for a wedding deleted since", async () => {
    const db = weddingsWith(across(40));
    db.update(weddings)
      .set({ deletedAt: ago({ minutes: 5 }) })
      .where(eq(weddings.id, W1))
      .run();
    expect((await from(db, W3))[0]).toBe("sender_limit");
  });

  it.each<[string, Sent, Ago]>([
    ["opened", { listing: LISTING, opened: { hours: 1 } }, { hours: 23 }],
    [
      "emailed, though its enquiry is older",
      { listing: LISTING, opened: { hours: 72 }, emailed: { hours: 2 } },
      { hours: 22 },
    ],
  ])("refuses a listing another of them wrote to: %s", async (_, row, wait) => {
    const db = weddingsWith([row]);
    expect(await from(db, W2)).toEqual(["sender_recent", hence(wait)]);
    expect(await from(db, W2, SENDER, NOW.add(wait))).toBe("may open");
  });

  it("names the wedding's own write to the listing, unless another wrote to it later", async () => {
    const own = { listing: LISTING, opened: { hours: 5 }, weddingId: W2 };
    expect(await from(weddingsWith([own]), W2)).toEqual(["recent", hence({ hours: 19 })]);
    expect(await from(weddingsWith([own, { ...own, weddingId: W1 }]), W2)).toEqual([
      "recent",
      hence({ hours: 19 }),
    ]);
    const later = { ...own, opened: { hours: 2 }, weddingId: W1 };
    expect(await from(weddingsWith([own, later]), W2)).toEqual([
      "sender_recent",
      hence({ hours: 22 }),
    ]);
  });

  it("lets an editor, or an owner somebody else seated, write to a listing another of their weddings wrote to", async () => {
    const db = weddingsWith([{ listing: LISTING, opened: { hours: 1 } }]);
    expect(await from(db, GIVEN)).toBe("may open");
    const elsewhere = weddingsWith([{ listing: LISTING, opened: { hours: 1 }, weddingId: GIVEN }]);
    expect(await from(elsewhere, W2)).toBe("may open");
    elsewhere
      .update(weddingHosts)
      .set({ role: "editor" })
      .where(and(eq(weddingHosts.weddingId, GIVEN), eq(weddingHosts.osnProfileId, SENDER)))
      .run();
    expect(await from(elsewhere, W2)).toBe("may open");
    expect(await from(elsewhere, GIVEN, SENDER)).toEqual(["recent", hence({ hours: 23 })]);
  });

  it.each<[string, Ago, "sender_limit" | "sender_recent", Ago]>([
    ["the listing", { minutes: 5 }, "sender_recent", { hours: 23, minutes: 55 }],
    ["the 40", { hours: 20 }, "sender_limit", { hours: 22, minutes: 21 }],
    [
      "the 40, when both do at once",
      { hours: 1, minutes: 39 },
      "sender_limit",
      { hours: 22, minutes: 21 },
    ],
  ])("names %s, when it frees up last", async (_, emailed, reason, wait) => {
    const db = weddingsWith([
      ...across(40),
      { listing: LISTING, opened: { hours: 72 }, emailed, weddingId: W1 },
    ]);
    expect(await from(db, W3)).toEqual([reason, hence(wait)]);
  });

  it("finds each record and each seat by an index, in the check and in the write", async () => {
    const db = weddingsWith(across(40));
    const plans = (text: string, params: readonly unknown[]) =>
      (
        db.$client.query(`EXPLAIN QUERY PLAN ${text}`).all(...(params as never[])) as Array<{
          detail: string;
        }>
      ).map((row) => row.detail);
    const recorded = recordStatements(db);
    await from(db, W3);
    const at = { createdAt: NOW, updatedAt: NOW, lastMessageAt: NOW };
    const row = {
      ...Object.fromEntries(
        Object.keys(getTableColumns(vendorEnquiries)).map((key) => [key, null]),
      ),
      id: "enq_new",
      weddingId: W3,
      directoryVendorId: LISTING,
      vendorId: "ven_new",
      createdBy: SENDER,
      ...at,
    } as typeof vendorEnquiries.$inferSelect;
    const [, insert] = openingStatements(db, row, true);
    const written = insert.toSQL();
    for (const { sql: text, params } of [recorded[0]!, written]) {
      const plan = plans(text, params);
      const reads = plan.filter((line) => /vendor_enquiry_sends|wedding_hosts/.test(line));
      expect(reads.some((line) => line.includes("vendor_enquiry_sends"))).toBe(true);
      expect(reads.some((line) => line.includes("wedding_hosts"))).toBe(true);
      expect(reads.filter((line) => !line.startsWith("SEARCH"))).toEqual([]);
    }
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
