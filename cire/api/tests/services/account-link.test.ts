import { describe, it, expect } from "bun:test";

import { families, guestAccountLinks, guests, organiserSessions, rsvps } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { DbService, driverErrorText, type Db } from "../../src/db";
import { createDb, type TestDb } from "../../src/db/setup";
import { accountLinkService, conflictReason } from "../../src/services/account-link";
import { failLikeD1 } from "../test-helpers";
import { fullWeddingStatements } from "../test-helpers/full-wedding";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { insertWedding } from "../test-helpers/wedding";

const now = Temporal.Now.instant();
const CONFIRMED = { signIn: null, confirmed: true, emailNoticeVersion: null } as const;

function fixture(): TestDb {
  const db = createDb(":memory:");
  const seedWedding = (id: string, slug: string) =>
    insertWedding(db, {
      id,
      slug,
      displayName: id,
      createdAt: now,
      updatedAt: now,
      owners: ["usr_owner"],
    });
  const seedFamily = (id: string, weddingId: string, publicId: string) =>
    db
      .insert(families)
      .values({ id, weddingId, publicId, familyName: id, createdAt: now, updatedAt: now })
      .run();
  const seedGuest = (id: string, familyId: string) =>
    db
      .insert(guests)
      .values({
        id,
        familyId,
        firstName: id,
        lastName: "X",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

  seedWedding("wed_a", "wed-a");
  seedWedding("wed_b", "wed-b");
  seedFamily("fam_a", "wed_a", "AAA-AAA-0001");
  seedFamily("fam_b", "wed_b", "BBB-BBB-0002");
  seedGuest("gst_a1", "fam_a");
  seedGuest("gst_a2", "fam_a");
  seedGuest("gst_b1", "fam_b");
  return db;
}

const run = <A, E>(db: Db, eff: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

async function linkedIds(db: Db, familyId: string): Promise<string[]> {
  const state = await run(db, accountLinkService.householdState(familyId, null));
  return state.linkedGuestIds.toSorted();
}

function linkSeat(db: Db, familyId: string, guestId: string, osnAccountId: string) {
  return run(
    db,
    accountLinkService.link({
      ...CONFIRMED,
      familyId,
      guestId,
      osnAccountId,
      osnProfileId: `usr_${guestId}`,
    }),
  );
}

describe("accountLinkService.link", () => {
  it("fails with the GuestNotInFamily tag when the guest is in a different family", async () => {
    const db = fixture();
    const err = await run(
      db,
      accountLinkService
        .link({
          ...CONFIRMED,
          familyId: "fam_a",
          guestId: "gst_b1",
          osnAccountId: "acc_1",
          osnProfileId: "usr_1",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("GuestNotInFamily");
  });

  it("refuses to link a plus-one's seat, and writes no link", async () => {
    const db = fixture();
    db.insert(guests)
      .values({
        id: "gst_plus",
        familyId: "fam_a",
        firstName: "Sam",
        lastName: "",
        sortOrder: 0,
        plusOneOfGuestId: "gst_a1",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const err = await run(
      db,
      accountLinkService
        .link({
          ...CONFIRMED,
          familyId: "fam_a",
          guestId: "gst_plus",
          osnAccountId: "acc_1",
          osnProfileId: "usr_1",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("PlusOneSeatNotLinkable");
    expect(await run(db, accountLinkService.listByAccount("acc_1"))).toEqual([]);
  });

  it("maps the two UNIQUE violations to the right AccountLinkConflict reason", async () => {
    const db = fixture();
    const link = (guestId: string, osnAccountId: string) =>
      run(
        db,
        accountLinkService.link({
          ...CONFIRMED,
          familyId: "fam_a",
          guestId,
          osnAccountId,
          osnProfileId: "usr_1",
        }),
      );
    await link("gst_a1", "acc_1");

    const dup = await run(
      db,
      accountLinkService
        .link({
          ...CONFIRMED,
          familyId: "fam_a",
          guestId: "gst_a1",
          osnAccountId: "acc_2",
          osnProfileId: "usr_2",
        })
        .pipe(Effect.flip),
    );
    expect(dup._tag).toBe("AccountLinkConflict");
    expect((dup as { reason: string }).reason).toBe("already_linked");

    const seated = await run(
      db,
      accountLinkService
        .link({
          ...CONFIRMED,
          familyId: "fam_a",
          guestId: "gst_a2",
          osnAccountId: "acc_1",
          osnProfileId: "usr_3",
        })
        .pipe(Effect.flip),
    );
    expect(seated._tag).toBe("AccountLinkConflict");
    expect((seated as { reason: string }).reason).toBe("already_linked");
  });

  it("logs a failed insert by its statement, never the database's text", async () => {
    const db = fixture();
    failLikeD1(db);
    db.$client.exec(
      "CREATE TRIGGER gal_fail BEFORE INSERT ON guest_account_links BEGIN SELECT RAISE(ABORT, 'value Annabelle not supported'); END",
    );
    const err = await run(
      db,
      accountLinkService
        .link({
          ...CONFIRMED,
          familyId: "fam_a",
          guestId: "gst_a1",
          osnAccountId: "acc_1",
          osnProfileId: "usr_1",
        })
        .pipe(Effect.flip),
    );

    expect(err._tag).toBe("AccountLinkWriteError");
    const { op, reason } = err as { op: string; reason: string };
    expect(op).toBe("insert");
    expect(reason).toContain('Failed query: insert into "guest_account_links"');
    expect(reason).not.toContain("Annabelle");
  });
});

describe("conflictReason", () => {
  it("classifies the family+account UNIQUE index as the opaque reason", () => {
    expect(
      conflictReason(
        "UNIQUE constraint failed: guest_account_links.family_id, guest_account_links.osn_account_id",
      ),
    ).toBe("already_linked");
  });
  it("classifies the guest_id UNIQUE index as the SAME opaque reason", () => {
    expect(conflictReason("UNIQUE constraint failed: guest_account_links.guest_id")).toBe(
      "already_linked",
    );
  });
  it("returns null for a non-UNIQUE failure (→ 500, not 409)", () => {
    expect(conflictReason("SQLiteError: no such table: guest_account_links")).toBeNull();
    expect(conflictReason("FOREIGN KEY constraint failed")).toBeNull();
  });
  it("reads the database's wording, not the columns the statement names", () => {
    const db = fixture();
    const row = {
      id: "gal_1",
      guestId: "gst_a1",
      familyId: "fam_a",
      weddingId: "wed_a",
      osnAccountId: "acc_1",
      osnProfileId: "usr_1",
      linkedAt: now,
      updatedAt: now,
    };
    db.insert(guestAccountLinks).values(row).run();
    failLikeD1(db);
    let text = "";
    try {
      db.insert(guestAccountLinks)
        .values({ ...row, guestId: "gst_a2", osnAccountId: "acc_2" })
        .run();
    } catch (e) {
      text = driverErrorText(e);
    }

    expect(text).toContain('"guest_id"');
    expect(text).toContain("UNIQUE constraint failed: guest_account_links.id");
    expect(conflictReason(text)).toBeNull();
  });
});

describe("accountLinkService.listByAccount", () => {
  it("returns every linked invitee for an account across weddings", async () => {
    const db = fixture();
    await run(
      db,
      accountLinkService.link({
        ...CONFIRMED,
        familyId: "fam_a",
        guestId: "gst_a1",
        osnAccountId: "acc_shared",
        osnProfileId: "usr_1",
      }),
    );
    await run(
      db,
      accountLinkService.link({
        ...CONFIRMED,
        familyId: "fam_b",
        guestId: "gst_b1",
        osnAccountId: "acc_shared",
        osnProfileId: "usr_1",
      }),
    );

    const links = await run(db, accountLinkService.listByAccount("acc_shared"));
    expect(links.map((l) => l.weddingId).toSorted()).toEqual(["wed_a", "wed_b"]);
    expect(await run(db, accountLinkService.listByAccount("acc_none"))).toHaveLength(0);
  });
});

describe("accountLinkService.unlink", () => {
  it("is idempotent and household-scoped", async () => {
    const db = fixture();
    await run(
      db,
      accountLinkService.link({
        ...CONFIRMED,
        familyId: "fam_a",
        guestId: "gst_a1",
        osnAccountId: "acc_1",
        osnProfileId: "usr_1",
      }),
    );
    await run(
      db,
      accountLinkService.unlink({ familyId: "fam_b", guestId: "gst_a1", osnAccountId: "acc_1" }),
    );
    expect(await linkedIds(db, "fam_a")).toEqual(["gst_a1"]);

    await run(
      db,
      accountLinkService.unlink({ familyId: "fam_a", guestId: "gst_a1", osnAccountId: "acc_1" }),
    );
    await run(
      db,
      accountLinkService.unlink({ familyId: "fam_a", guestId: "gst_a1", osnAccountId: "acc_1" }),
    );
    expect(await linkedIds(db, "fam_a")).toEqual([]);
  });

  it("surfaces a delete failure as AccountLinkWriteError (op: delete)", async () => {
    const db = fixture();
    db.run(sql`DROP TABLE guest_account_links`);
    const err = await run(
      db,
      accountLinkService
        .unlink({ familyId: "fam_a", guestId: "gst_a1", osnAccountId: "acc_1" })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("AccountLinkWriteError");
    expect((err as { op: string }).op).toBe("delete");
  });
});

describe("accountLinkService.householdState", () => {
  it("lists only this household's linked seats, and nothing about the accounts", async () => {
    const db = fixture();
    await linkSeat(db, "fam_a", "gst_a2", "acc_a2");
    await linkSeat(db, "fam_b", "gst_b1", "acc_b1");

    const state = await run(db, accountLinkService.householdState("fam_a", null));
    expect(state).toEqual({ enabled: true, signedIn: false, linkedGuestIds: ["gst_a2"] });
    expect(JSON.stringify(state)).not.toContain("acc_");
    expect(JSON.stringify(state)).not.toContain("usr_");
  });

  it("reports signed in only for a live OSN session", async () => {
    const db = fixture();
    const token = await seedOrganiserSession(db, "usr_guest");

    const live = await run(db, accountLinkService.householdState("fam_a", token));
    expect(live.signedIn).toBe(true);

    const unknown = await run(db, accountLinkService.householdState("fam_a", "not-a-session"));
    expect(unknown.signedIn).toBe(false);

    db.update(organiserSessions)
      .set({
        expiresAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 1_000,
        ),
      })
      .run();
    const expired = await run(db, accountLinkService.householdState("fam_a", token));
    expect(expired.signedIn).toBe(false);
  });

  it("refreshes the profile beside the account match, so the box waits one second, not two", async () => {
    const db = fixture();
    await linkSeat(db, "fam_a", "gst_a1", "acc_a1");
    const token = await seedOrganiserSession(db, "usr_guest");
    db.update(organiserSessions)
      .set({
        profileCheckedAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 6 * 60_000,
        ),
      })
      .run();
    const never = () => new Promise<never>(() => {});
    await Effect.runPromise(
      Effect.gen(function* () {
        const reading = yield* Effect.forkChild(
          accountLinkService.householdState("fam_a", token, {
            guestId: "gst_a1",
            resolveAccountId: never,
            resolveProfileDisplays: never,
          }),
        );
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust("1 second");
        const state = yield* TestClock.withLive(
          Fiber.join(reading).pipe(Effect.timeout("1 second")),
        );
        expect(state.match).toBe("mismatch");
        expect(state).not.toHaveProperty("account");
      }).pipe(Effect.provideService(DbService, db), Effect.provide(TestClock.layer())),
    );
  });

  it("shows the signed-in account as OSN has it once the session's profile is five minutes old", async () => {
    const db = fixture();
    const token = await seedOrganiserSession(db, "usr_guest");
    db.update(organiserSessions)
      .set({
        profileCheckedAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 6 * 60_000,
        ),
      })
      .run();
    const asked: (readonly string[])[] = [];
    const state = await run(
      db,
      accountLinkService.householdState("fam_a", token, {
        guestId: "gst_a1",
        resolveProfileDisplays: async (ids) => {
          asked.push(ids);
          return new Map([
            ["usr_guest", { handle: "guest", displayName: "Guest Renamed", avatarUrl: null }],
          ]);
        },
      }),
    );
    expect(asked).toEqual([["usr_guest"]]);
    expect(state.account).toMatchObject({ displayName: "Guest Renamed", handle: "guest" });
  });
});

describe("accountLinkService: the signed-in mark goes with the link", () => {
  function linkedWeddings(...ids: string[]): TestDb {
    const db = createDb(":memory:");
    for (const id of ids) {
      for (const statement of fullWeddingStatements(id, { owner: "usr_owner", now })) {
        db.run(statement);
      }
      db.run(
        sql.raw(
          `UPDATE rsvps SET submitted_by_guest_id = 'gst_${id}', submitted_via_link = 1 WHERE id = 'rsvp_${id}'`,
        ),
      );
    }
    return db;
  }

  function seatWithReply(
    db: TestDb,
    weddingId: string,
    guestId: string,
    reply: { submittedBy: string | null; viaLink: boolean },
  ) {
    const s = Math.floor(now.epochMilliseconds / 1000);
    db.run(
      sql.raw(
        `INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('${guestId}', 'fam_${weddingId}', 'Bo', ${s}, ${s})`,
      ),
    );
    db.run(
      sql.raw(
        `INSERT INTO rsvps (id, guest_id, event_id, status, created_at, submitted_by_guest_id, submitted_via_link) VALUES ('rsvp_${guestId}', '${guestId}', 'evt_${weddingId}', 'attending', ${s}, ${reply.submittedBy === null ? "NULL" : `'${reply.submittedBy}'`}, ${reply.viaLink ? 1 : 0})`,
      ),
    );
  }

  function relink(db: TestDb, linkId: string, accountId: string, profileId: string) {
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${accountId}', osn_profile_id = '${profileId}' WHERE id = '${linkId}'`,
      ),
    );
  }

  const viaLink = (db: TestDb, rsvpId: string) =>
    db.select({ viaLink: rsvps.submittedViaLink }).from(rsvps).where(eq(rsvps.id, rsvpId)).get()
      ?.viaLink;

  const linkIds = (db: TestDb) =>
    db
      .select({ id: guestAccountLinks.id })
      .from(guestAccountLinks)
      .all()
      .map((row) => row.id)
      .toSorted();

  it("unlink clears submitted_via_link on the unlinked seat's replies only", async () => {
    const db = linkedWeddings("wed_a");
    seatWithReply(db, "wed_a", "gst_a_other", { submittedBy: "gst_a_other", viaLink: true });
    db.run(
      sql.raw(
        `INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, linked_at, updated_at) VALUES ('gal_other', 'gst_a_other', 'fam_wed_a', 'wed_a', 'acc_other', 'usr_other', 0, 0)`,
      ),
    );

    await run(
      db,
      accountLinkService.unlink({
        familyId: "fam_wed_a",
        guestId: "gst_wed_a",
        osnAccountId: "acc_1",
      }),
    );

    expect(viaLink(db, "rsvp_wed_a")).toBe(false);
    expect(viaLink(db, "rsvp_gst_a_other")).toBe(true);
    expect(linkIds(db)).toEqual(["gal_other"]);
  });

  it("removeForAccount deletes links by account id or profile id and returns counts", async () => {
    const db = linkedWeddings("wed_a", "wed_b", "wed_c", "wed_d");
    relink(db, "gal_wed_a", "acc_x", "usr_x1");
    relink(db, "gal_wed_d", "acc_x", "usr_gone");
    relink(db, "gal_wed_b", "acc_stale", "usr_x2");
    relink(db, "gal_wed_c", "acc_y", "usr_y");
    seatWithReply(db, "wed_a", "gst_never_linked", {
      submittedBy: "gst_never_linked",
      viaLink: true,
    });
    seatWithReply(db, "wed_b", "gst_b_member", { submittedBy: "gst_wed_b", viaLink: false });

    const removed = await run(
      db,
      accountLinkService.removeForAccount({ accountId: "acc_x", profileIds: ["usr_x1", "usr_x2"] }),
    );

    expect(removed).toEqual({ removedLinks: 3, clearedReplies: 3 });
    expect(linkIds(db)).toEqual(["gal_wed_c"]);
    expect(viaLink(db, "rsvp_wed_a")).toBe(false);
    expect(viaLink(db, "rsvp_wed_d")).toBe(false);
    expect(viaLink(db, "rsvp_wed_b")).toBe(false);
    expect(viaLink(db, "rsvp_gst_b_member")).toBe(false);
    expect(viaLink(db, "rsvp_gst_never_linked")).toBe(true);
    expect(viaLink(db, "rsvp_wed_c")).toBe(true);
  });

  it("removeForAccount with no links returns zeros", async () => {
    const db = linkedWeddings("wed_a");
    const removed = await run(
      db,
      accountLinkService.removeForAccount({ accountId: "acc_none", profileIds: ["usr_none"] }),
    );
    expect(removed).toEqual({ removedLinks: 0, clearedReplies: 0 });
    expect(linkIds(db)).toEqual(["gal_wed_a"]);
    expect(viaLink(db, "rsvp_wed_a")).toBe(true);
  });
});
