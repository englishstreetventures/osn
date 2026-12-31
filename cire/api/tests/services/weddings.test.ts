import { describe, it, expect } from "bun:test";

import { weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { weddingsService } from "../../src/services/weddings";
import { failAfterRunning, failStatements, recordStatements } from "../test-helpers";
import { insertWedding } from "../test-helpers/wedding";

describe("weddingsService.createForOwner", () => {
  const run = <A, E>(db: ReturnType<typeof createDb>, eff: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

  it("inserts a row owned by the caller with a unique slug + default code style", async () => {
    const db = createDb(":memory:");
    const summary = await run(db, weddingsService.createForOwner("usr_owner", "Beach Wedding"));

    expect(summary.id).toMatch(/^wed_[0-9a-f]{32}$/);
    expect(summary.slug).toMatch(/^beach-wedding-[0-9a-f]{6}$/);
    expect(summary.displayName).toBe("Beach Wedding");

    const [row] = db.select().from(weddings).where(eq(weddings.id, summary.id)).all();
    expect(row!.codeStyle).toBe("secure");
    const seats = db
      .select()
      .from(weddingHosts)
      .where(eq(weddingHosts.weddingId, summary.id))
      .all();
    expect(seats.map((h) => [h.osnProfileId, h.role, h.addedByOsnProfileId])).toEqual([
      ["usr_owner", "owner", "usr_owner"],
    ]);
    expect(seats[0]!.id).toMatch(/^whost_/);
  });

  it("gives same-named weddings distinct slugs (random suffix)", async () => {
    const db = createDb(":memory:");
    const a = await run(db, weddingsService.createForOwner("usr_owner", "Same Name"));
    const b = await run(db, weddingsService.createForOwner("usr_owner", "Same Name"));
    expect(a.slug).not.toBe(b.slug);
    expect(a.id).not.toBe(b.id);
  });

  it("makes one wedding when the first attempt lands and its answer is lost", async () => {
    const db = createDb(":memory:");
    let lost = false;
    failAfterRunning(db, (sql) => {
      if (lost || !/^insert into "wedding_hosts"/i.test(sql)) return false;
      lost = true;
      return true;
    });

    const summary = await run(db, weddingsService.createForOwner("usr_owner", "Beach Wedding"));

    expect(lost).toBe(true);
    const made = db.select({ id: weddings.id, slug: weddings.slug }).from(weddings).all();
    expect(made).toEqual([{ id: summary.id, slug: summary.slug }]);
    expect(
      db
        .select({ weddingId: weddingHosts.weddingId, role: weddingHosts.role })
        .from(weddingHosts)
        .all(),
    ).toEqual([{ weddingId: summary.id, role: "owner" }]);
  });

  it("tries again after an attempt that wrote nothing", async () => {
    const db = createDb(":memory:");
    let refused = false;
    failStatements(db, (sql) => {
      if (refused || !/^insert into "weddings"/i.test(sql)) return false;
      refused = true;
      return true;
    });

    const summary = await run(db, weddingsService.createForOwner("usr_owner", "Beach Wedding"));

    expect(refused).toBe(true);
    expect(db.select({ id: weddings.id, slug: weddings.slug }).from(weddings).all()).toEqual([
      { id: summary.id, slug: summary.slug },
    ]);
  });

  it("fails with WeddingCreateError when the insert keeps throwing", async () => {
    const db = createDb(":memory:");
    const failing = {
      ...db,
      insert: () => ({
        values: () => {
          const failed = Promise.reject(new Error("forced insert failure"));
          failed.catch(() => {});
          return failed;
        },
      }),
    } as unknown as ReturnType<typeof createDb>;

    const error = await Effect.runPromise(
      weddingsService
        .createForOwner("usr_owner", "Doomed Wedding")
        .pipe(Effect.provideService(DbService, failing), Effect.flip),
    );
    expect(error._tag).toBe("WeddingCreateError");
    expect(error.reason).toBe("insert");
  });
});

describe("weddingsService.listForMember", () => {
  const run = <A, E>(db: ReturnType<typeof createDb>, eff: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

  it("returns the owner's weddings oldest-first and excludes other owners", async () => {
    const db = createDb(":memory:");
    const now = Temporal.Now.instant().epochMilliseconds;
    insertWedding(db, {
      id: "wed_mid",
      slug: "mid",
      displayName: "Middle",
      createdAt: Temporal.Instant.fromEpochMilliseconds(now + 2_000),
      updatedAt: Temporal.Instant.fromEpochMilliseconds(now + 2_000),
      owners: ["usr_owner"],
    });
    insertWedding(db, {
      id: "wed_first",
      slug: "first",
      displayName: "First",
      createdAt: Temporal.Instant.fromEpochMilliseconds(now + 1_000),
      updatedAt: Temporal.Instant.fromEpochMilliseconds(now + 1_000),
      owners: ["usr_owner"],
    });
    insertWedding(db, {
      id: "wed_last",
      slug: "last",
      displayName: "Last",
      createdAt: Temporal.Instant.fromEpochMilliseconds(now + 3_000),
      updatedAt: Temporal.Instant.fromEpochMilliseconds(now + 3_000),
      owners: ["usr_owner"],
    });
    insertWedding(db, {
      id: "wed_other",
      slug: "other",
      displayName: "Other",
      createdAt: Temporal.Instant.fromEpochMilliseconds(now),
      updatedAt: Temporal.Instant.fromEpochMilliseconds(now),
      owners: ["usr_someone_else"],
    });

    const list = (await run(db, weddingsService.listForMember("usr_owner"))).weddings;
    expect(list.map((w) => w.id)).toEqual(["wed_first", "wed_mid", "wed_last"]);
    expect(list.every((w) => w.role === "owner")).toBe(true);
  });

  it("includes co-hosted weddings with their seat role, oldest seat first", async () => {
    const db = createDb(":memory:");
    const now = Temporal.Now.instant().epochMilliseconds;
    insertWedding(db, {
      id: "wed_owned",
      slug: "owned",
      displayName: "Owned",
      createdAt: Temporal.Instant.fromEpochMilliseconds(now + 1_000),
      updatedAt: Temporal.Instant.fromEpochMilliseconds(now + 1_000),
      owners: ["usr_member"],
    });
    insertWedding(db, {
      id: "wed_cohosted",
      slug: "cohosted",
      displayName: "Co-hosted",
      createdAt: Temporal.Instant.fromEpochMilliseconds(now),
      updatedAt: Temporal.Instant.fromEpochMilliseconds(now),
      owners: ["usr_other_owner"],
    });
    db.insert(weddingHosts)
      .values({
        id: "whost_1",
        weddingId: "wed_cohosted",
        osnProfileId: "usr_member",
        addedByOsnProfileId: "usr_other_owner",
        role: "editor",
        createdAt: Temporal.Instant.fromEpochMilliseconds(now + 5_000),
      })
      .run();

    const list = (await run(db, weddingsService.listForMember("usr_member"))).weddings;
    expect(list.map((w) => [w.id, w.role])).toEqual([
      ["wed_owned", "owner"],
      ["wed_cohosted", "editor"],
    ]);
  });

  it("lists a wedding as owned for each of its owners, once each", async () => {
    const db = createDb(":memory:");
    insertWedding(db, {
      id: "wed_shared",
      slug: "shared",
      displayName: "Shared",
      owners: ["usr_ada", "usr_bo"],
    });
    for (const owner of ["usr_ada", "usr_bo"]) {
      const list = (await run(db, weddingsService.listForMember(owner))).weddings;
      expect(list.map((w) => [w.id, w.role])).toEqual([["wed_shared", "owner"]]);
    }
  });

  describe("a soft-deleted wedding", () => {
    const DAY_S = 24 * 60 * 60;
    const NOW = Temporal.Instant.from("2026-10-01T12:00:00Z");
    const deletedDaysAgo = (days: number) =>
      Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - days * DAY_S * 1000);

    function seed(deletedAt: Temporal.Instant) {
      const db = createDb(":memory:");
      insertWedding(db, {
        id: "wed_gone",
        slug: "gone",
        displayName: "Gone",
        owners: ["usr_owner"],
      });
      db.insert(weddingHosts)
        .values({
          id: "whost_ed",
          weddingId: "wed_gone",
          osnProfileId: "usr_editor",
          addedByOsnProfileId: "usr_owner",
          role: "editor",
          createdAt: NOW,
        })
        .run();
      db.update(weddings)
        .set({ deletedAt, deletedByOsnProfileId: "usr_owner" })
        .where(eq(weddings.id, "wed_gone"))
        .run();
      return db;
    }

    it("is never in `weddings`, and only an owner gets it back, to restore", async () => {
      const db = seed(deletedDaysAgo(2));
      const owner = await run(db, weddingsService.listForMember("usr_owner", NOW));
      expect(owner.weddings).toEqual([]);
      expect(owner.deleted).toEqual([
        {
          id: "wed_gone",
          slug: "gone",
          displayName: "Gone",
          deletedAt: Temporal.Instant.fromEpochMilliseconds(
            Math.floor(deletedDaysAgo(2).epochMilliseconds / 1000) * 1000,
          ),
          restoreUntil: Temporal.Instant.fromEpochMilliseconds(
            Math.floor(deletedDaysAgo(2).epochMilliseconds / 1000) * 1000 + 7 * DAY_S * 1000,
          ),
        },
      ]);

      const editor = await run(db, weddingsService.listForMember("usr_editor", NOW));
      expect(editor).toEqual({ weddings: [], deleted: [] });
    });

    it("drops out of the owner's list once the restore window has closed", async () => {
      const db = seed(deletedDaysAgo(8));
      expect(await run(db, weddingsService.listForMember("usr_owner", NOW))).toEqual({
        weddings: [],
        deleted: [],
      });
    });
  });
});

describe("weddingsService.listForMember cost", () => {
  it("reads owned, co-hosted and restorable weddings in one statement", async () => {
    const db = createDb(":memory:");
    const now = Temporal.Now.instant();
    insertWedding(db, {
      id: "wed_owned",
      slug: "owned",
      displayName: "Owned",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_member"],
    });
    insertWedding(db, {
      id: "wed_hosted",
      slug: "hosted",
      displayName: "Hosted",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_other_owner"],
    });
    db.insert(weddingHosts)
      .values({
        id: "whost_member",
        weddingId: "wed_hosted",
        osnProfileId: "usr_member",
        addedByOsnProfileId: "usr_other_owner",
        role: "editor",
        createdAt: now,
      })
      .run();
    insertWedding(db, {
      id: "wed_gone",
      slug: "gone",
      displayName: "Gone",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_member"],
    });
    db.update(weddings)
      .set({
        deletedAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds - 60_000),
        deletedByOsnProfileId: "usr_member",
      })
      .where(eq(weddings.id, "wed_gone"))
      .run();

    const statements = recordStatements(db);
    const list = await Effect.runPromise(
      weddingsService.listForMember("usr_member", now).pipe(Effect.provideService(DbService, db)),
    );
    expect(list.weddings.map((w) => [w.id, w.role]).toSorted()).toEqual([
      ["wed_hosted", "editor"],
      ["wed_owned", "owner"],
    ]);
    expect(list.deleted.map((w) => w.id)).toEqual(["wed_gone"]);
    expect(statements).toHaveLength(1);
  });
});
