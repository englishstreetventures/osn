import { describe, it, expect } from "bun:test";

import { families, guestAccountLinks, guests, organiserSessions, rsvps } from "@cire/db";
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

const now = new Date();

/** Bare two-family fixture across two weddings — no JSON seed needed. */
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

/** The household's linked seats, as the claim payload reports them. */
async function linkedIds(db: Db, familyId: string): Promise<string[]> {
  const state = await run(db, accountLinkService.householdState(familyId, null));
  return state.linkedGuestIds.toSorted();
}

function linkSeat(db: Db, familyId: string, guestId: string, osnAccountId: string) {
  return run(
    db,
    accountLinkService.link({ familyId, guestId, osnAccountId, osnProfileId: `usr_${guestId}` }),
  );
}

describe("accountLinkService.link", () => {
  it("fails with the GuestNotInFamily tag when the guest is in a different family", async () => {
    const db = fixture();
    // Assert the exact error channel — the route's 403 mapping keys off
    // this tag, so a swap to a different tagged error must fail the test.
    const err = await run(
      db,
      accountLinkService
        .link({
          familyId: "fam_a",
          guestId: "gst_b1",
          osnAccountId: "acc_1",
          osnProfileId: "usr_1",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("GuestNotInFamily");
  });

  /**
   * A plus-one never holds the household's code: their row was typed in by the
   * member who brought them. Linking it would bind someone else's seat to the
   * account of whoever is signed in, so it is refused whichever client asks.
   */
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
          familyId: "fam_a",
          guestId,
          osnAccountId,
          osnProfileId: "usr_1",
        }),
      );
    await link("gst_a1", "acc_1");

    // Same invitee linked again → guest_id unique violation.
    const dup = await run(
      db,
      accountLinkService
        .link({
          familyId: "fam_a",
          guestId: "gst_a1",
          osnAccountId: "acc_2",
          osnProfileId: "usr_2",
        })
        .pipe(Effect.flip),
    );
    expect(dup._tag).toBe("AccountLinkConflict");
    // Both conflicting indexes collapse to a single opaque reason.
    expect((dup as { reason: string }).reason).toBe("already_linked");

    // Same account, different seat in the same family → (family_id, account)
    // violation. This is INDISTINGUISHABLE from the guest_id conflict
    // above — same opaque reason — so a caller can't probe sibling-seat
    // membership of their own household.
    const seated = await run(
      db,
      accountLinkService
        .link({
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

  it("surfaces a non-conflict insert failure as AccountLinkWriteError (op: insert)", async () => {
    // Drop the table so the insert fails for a NON-unique reason
    // (`conflictReason` returns null) — exercises the 500 path, not the 409 one.
    const db = fixture();
    db.run(sql`DROP TABLE guest_account_links`);
    const err = await run(
      db,
      accountLinkService
        .link({
          familyId: "fam_a",
          guestId: "gst_a1",
          osnAccountId: "acc_1",
          osnProfileId: "usr_1",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("AccountLinkWriteError");
    expect((err as { op: string }).op).toBe("insert");
  });

  it("logs a failed insert by its statement, never the database's text", async () => {
    // Failed as D1 fails it. The database's text here stands in for one that
    // quotes a bound value, as D1's own refusal to bind a value does.
    const db = fixture();
    failLikeD1(db);
    db.$client.exec(
      "CREATE TRIGGER gal_fail BEFORE INSERT ON guest_account_links BEGIN SELECT RAISE(ABORT, 'value Annabelle not supported'); END",
    );
    const err = await run(
      db,
      accountLinkService
        .link({
          familyId: "fam_a",
          guestId: "gst_a1",
          osnAccountId: "acc_1",
          osnProfileId: "usr_1",
        })
        .pipe(Effect.flip),
    );

    expect(err._tag).toBe("AccountLinkWriteError");
    const { reason } = err as { reason: string };
    expect(reason).toContain('Failed query: insert into "guest_account_links"');
    expect(reason).not.toContain("Annabelle");
  });
});

// Pin the SQLite-message → reason mapping directly, independent of the
// driver's exact wording (the integration 409s depend on it).
//
// BOTH UNIQUE indexes map to the same opaque `already_linked` reason —
// the two cases must be indistinguishable (membership-oracle defence).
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
    // On D1 the text read through `driverErrorText` opens with drizzle's
    // `Failed query: <statement>`, and the INSERT names `guest_id` and
    // `osn_account_id` whatever the conflict was on. A clash on the row id is
    // no link conflict.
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
        familyId: "fam_a",
        guestId: "gst_a1",
        osnAccountId: "acc_shared",
        osnProfileId: "usr_1",
      }),
    );
    await run(
      db,
      accountLinkService.link({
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
        familyId: "fam_a",
        guestId: "gst_a1",
        osnAccountId: "acc_1",
        osnProfileId: "usr_1",
      }),
    );
    // Wrong family can't remove it.
    await run(
      db,
      accountLinkService.unlink({ familyId: "fam_b", guestId: "gst_a1", osnAccountId: "acc_1" }),
    );
    expect(await linkedIds(db, "fam_a")).toEqual(["gst_a1"]);

    // Correct family removes it; a second removal still succeeds.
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
    // Drop the table so the delete throws — exercises the unlink 500 path.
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
    // The account and profile ids stay server-side.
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

    // Expired: the row is still there, but past its end.
    db.update(organiserSessions)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .run();
    const expired = await run(db, accountLinkService.householdState("fam_a", token));
    expect(expired.signedIn).toBe(false);
  });

  it("refreshes the profile beside the account match, so the box waits one second, not two", async () => {
    const db = fixture();
    await linkSeat(db, "fam_a", "gst_a1", "acc_a1");
    const token = await seedOrganiserSession(db, "usr_guest");
    db.update(organiserSessions)
      .set({ profileCheckedAt: new Date(Date.now() - 6 * 60_000) })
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
      .set({ profileCheckedAt: new Date(Date.now() - 6 * 60_000) })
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

// Removing a link also clears the "signed in" mark on the replies its seat
// sent: once the link is gone, `rsvps.submitted_via_link` would claim a
// sign-in nothing backs. Each case seeds a second account whose link and
// marks must come through untouched.
describe("accountLinkService: the signed-in mark goes with the link", () => {
  /** Weddings from the full fixture: each has one household, one seat, one reply and one link. */
  function linkedWeddings(...ids: string[]): TestDb {
    const db = createDb(":memory:");
    for (const id of ids) {
      for (const statement of fullWeddingStatements(id, { owner: "usr_owner", now })) {
        db.run(statement);
      }
      // The seat sent its own reply, signed in.
      db.run(
        sql.raw(
          `UPDATE rsvps SET submitted_by_guest_id = 'gst_${id}', submitted_via_link = 1 WHERE id = 'rsvp_${id}'`,
        ),
      );
    }
    return db;
  }

  /** A second seat in `weddingId`'s household, with a reply to its event. */
  function seatWithReply(
    db: TestDb,
    weddingId: string,
    guestId: string,
    reply: { submittedBy: string | null; viaLink: boolean },
  ) {
    const s = Math.floor(now.getTime() / 1000);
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
    // A second member of the same household, linked to another account, who
    // sent their own reply signed in.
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
    // Linked by the account; linked by a profile of the account under an
    // account id that no longer matches; linked by the account alone, under a
    // profile it no longer lists; someone else's.
    relink(db, "gal_wed_a", "acc_x", "usr_x1");
    relink(db, "gal_wed_d", "acc_x", "usr_gone");
    relink(db, "gal_wed_b", "acc_stale", "usr_x2");
    relink(db, "gal_wed_c", "acc_y", "usr_y");
    // A seat never linked, whose reply still carries the mark: not this
    // removal's to clear.
    seatWithReply(db, "wed_a", "gst_never_linked", {
      submittedBy: "gst_never_linked",
      viaLink: true,
    });
    // A reply the linked seat sent for someone else without the mark: not
    // counted as cleared.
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
