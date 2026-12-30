import { describe, it, expect, spyOn } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families, sessions, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

import { WORDLIST } from "../../src/data/pleasant-wordlist";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CLAIM_TTL_MS } from "../../src/services/changes";
import { remintCodesService } from "../../src/services/remint-codes";
import { beforeStatement } from "../test-helpers";

function run<A, E>(db: TestDb, eff: Effect.Effect<A, E, DbService>): Promise<A> {
  return Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
}

function guestFamilies(db: TestDb, weddingId: string) {
  return db
    .select({
      id: families.id,
      publicId: families.publicId,
      codeSharedAt: families.codeSharedAt,
      firstOpenedAt: families.firstOpenedAt,
    })
    .from(families)
    .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
    .all();
}

describe("remintCodesService.remint", () => {
  it("switches the wedding's code_style and rotates every guest family's code", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const before = guestFamilies(db, BOOTSTRAP_WEDDING_ID);
    expect(before.length).toBeGreaterThan(0);

    const result = await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    expect(result.codeStyle).toBe("simple");
    expect(result.reminted).toBe(before.length);

    const [w] = db
      .select({ codeStyle: weddings.codeStyle })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(w!.codeStyle).toBe("simple");

    const after = guestFamilies(db, BOOTSTRAP_WEDDING_ID);
    const beforeById = new Map(before.map((f) => [f.id, f.publicId]));
    for (const f of after) {
      expect(f.publicId).not.toBe(beforeById.get(f.id));
      expect(f.publicId.split("-")).toHaveLength(3);
    }
  });

  it("leaves the host's preview household alone, and gives no household a code another has", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    db.delete(families).run();
    const now = Temporal.Now.instant();
    const code = (n: 0 | 1) => `SMITH-${WORDLIST[n]!.toUpperCase()}-${String(n).repeat(6)}`;
    const row = (id: string, publicId: string, kind: "guest" | "host") => ({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId,
      familyName: "Smith",
      kind,
      createdAt: now,
      updatedAt: now,
    });
    db.insert(families)
      .values([
        row("fam_host", code(0), "host"),
        row("fam_one", "OLD-ONE", "guest"),
        row("fam_two", "OLD-TWO", "guest"),
      ])
      .run();
    const host = () => db.select().from(families).where(eq(families.id, "fam_host")).get();
    const before = host();
    const real = crypto.getRandomValues.bind(crypto);
    const draws = [0, 1, 1].flatMap((n) => Array.from({ length: 7 }, () => n));
    const spy = spyOn(crypto, "getRandomValues").mockImplementation((buffer) => {
      if (!(buffer instanceof Uint16Array) || draws.length === 0) return real(buffer);
      buffer[0] = draws.shift()!;
      return buffer;
    });
    try {
      const { reminted } = await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
      expect(reminted).toBe(2);
    } finally {
      spy.mockRestore();
    }
    expect(host()).toEqual(before);
    const given = guestFamilies(db, BOOTSTRAP_WEDDING_ID).map((f) => f.publicId);
    expect(given).toContain(code(1));
    expect(new Set([...given, code(0), "OLD-ONE", "OLD-TWO"]).size).toBe(5);
  });

  it("clears code_shared_at for rotated families", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = guestFamilies(db, BOOTSTRAP_WEDDING_ID)[0]!;
    db.update(families)
      .set({ codeSharedAt: Temporal.Now.instant() })
      .where(eq(families.id, fam.id))
      .run();
    expect(
      guestFamilies(db, BOOTSTRAP_WEDDING_ID).find((f) => f.id === fam.id)!.codeSharedAt,
    ).not.toBeNull();

    await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "secure"));

    const after = guestFamilies(db, BOOTSTRAP_WEDDING_ID).find((f) => f.id === fam.id)!;
    expect(after.codeSharedAt).toBeNull();
  });

  it("clears first_opened_at for rotated families (the rotated code is unopened)", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = guestFamilies(db, BOOTSTRAP_WEDDING_ID)[0]!;
    db.update(families)
      .set({ firstOpenedAt: Temporal.Now.instant() })
      .where(eq(families.id, fam.id))
      .run();
    expect(
      guestFamilies(db, BOOTSTRAP_WEDDING_ID).find((f) => f.id === fam.id)!.firstOpenedAt,
    ).not.toBeNull();

    await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "secure"));

    const after = guestFamilies(db, BOOTSTRAP_WEDDING_ID).find((f) => f.id === fam.id)!;
    expect(after.firstOpenedAt).toBeNull();
  });

  it("revokes every session of the rotated families", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = guestFamilies(db, BOOTSTRAP_WEDDING_ID)[0]!;
    const now = Temporal.Now.instant();
    db.insert(sessions)
      .values({
        id: "s1",
        familyId: fam.id,
        token: "h1",
        expiresAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds + 60_000),
        createdAt: now,
      })
      .run();
    expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(1);

    await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "secure"));

    expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(0);
  });

  it("fails WeddingNotFound for an unknown wedding", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const error = await Effect.runPromise(
      Effect.flip(
        remintCodesService.remint("wed_nope", "simple").pipe(Effect.provideService(DbService, db)),
      ),
    );
    expect(error._tag).toBe("WeddingNotFound");
  });
});

function thirtyHouseholds(db: TestDb): void {
  const now = Temporal.Now.instant();
  for (let i = guestFamilies(db, BOOTSTRAP_WEDDING_ID).length; i < 30; i += 1) {
    db.insert(families)
      .values({
        id: `fam_overlap_${i}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: `OVERLAP-OLD-${i}`,
        familyName: `Overlap ${i}`,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
}

function beforeBatch(db: TestDb, nth: number, meanwhile: () => Promise<unknown>): void {
  let calls = 0;
  (db as unknown as { batch: (stmts: unknown[]) => Promise<unknown[]> }).batch = async (stmts) => {
    calls += 1;
    if (calls === nth) await meanwhile();
    const results: unknown[] = [];
    // oxlint-disable-next-line no-await-in-loop -- a batch runs in order
    for (const statement of stmts) results.push(await (statement as PromiseLike<unknown>));
    return results;
  };
}

const styleOf = (db: TestDb) =>
  db
    .select({ codeStyle: weddings.codeStyle })
    .from(weddings)
    .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
    .get()!.codeStyle;
const claimOf = (db: TestDb) =>
  db
    .select({
      rev: weddings.changeRev,
      claim: weddings.changeClaim,
      at: weddings.changeClaimedAt,
    })
    .from(weddings)
    .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
    .get();
const parts = (db: TestDb) =>
  new Set(guestFamilies(db, BOOTSTRAP_WEDDING_ID).map((f) => f.publicId.split("-").length));

describe("remintCodesService.remint, beside another change of the same codes", () => {
  it.each([
    ["between its batches", 2],
    ["before its first batch", 1],
  ])("refuses a second re-mint until it is done: %s", async (_name, nth) => {
    const db = createDb(":memory:");
    seedDb(db);
    thirtyHouseholds(db);
    let second: { _tag: string } | undefined;
    beforeBatch(db, nth, async () => {
      second = await run(
        db,
        Effect.flip(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple")),
      );
    });
    const { reminted } = await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "secure"));

    expect(second).toMatchObject({ _tag: "ChangeConflict", reason: "in_progress" });
    expect({ reminted, style: styleOf(db), parts: [...parts(db)] }).toEqual({
      reminted: 30,
      style: "secure",
      parts: [4],
    });
    expect(claimOf(db)).toEqual({ rev: 1, claim: null, at: null });
  });

  it("writes nothing while a change is being saved", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const claimed = {
      changeClaim: "chg",
      changeClaimedAt: Temporal.Now.instant().epochMilliseconds,
    };
    db.update(weddings).set(claimed).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    const before = [db.select().from(families).all(), db.select().from(weddings).all()];
    const refused = await run(
      db,
      Effect.flip(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple")),
    );
    expect(refused).toMatchObject({ _tag: "ChangeConflict", reason: "in_progress" });
    expect([db.select().from(families).all(), db.select().from(weddings).all()]).toEqual(before);
  });

  it("goes through when the change that held the wedding never finished", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    db.update(weddings)
      .set({
        changeClaim: "lost",
        changeClaimedAt: Temporal.Now.instant().epochMilliseconds - CLAIM_TTL_MS - 1_000,
      })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    expect(styleOf(db)).toBe("simple");
    expect(claimOf(db)).toEqual({ rev: 2, claim: null, at: null });
  });

  it("frees the wedding and moves its revision when a batch fails part way", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    thirtyHouseholds(db);
    beforeBatch(db, 2, () => Promise.reject(new Error("injected")));
    const failed = await run(
      db,
      Effect.flip(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple")),
    );
    expect(failed._tag).toBe("RemintWriteError");
    expect(
      guestFamilies(db, BOOTSTRAP_WEDDING_ID).some((f) => f.publicId.startsWith("OVERLAP")),
    ).toBe(true);
    expect(claimOf(db)).toEqual({ rev: 1, claim: null, at: null });
  });

  it("moves the style when one household was given a code of its own meanwhile, and keeps that code", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const [first] = guestFamilies(db, BOOTSTRAP_WEDDING_ID);
    beforeBatch(db, 1, async () => {
      db.update(families)
        .set({
          publicId: "OWN-NEW-CODE",
          codeChangedAt: Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds + 5_000,
          ),
        })
        .where(eq(families.id, first!.id))
        .run();
      const now = Temporal.Now.instant();
      db.insert(sessions)
        .values({
          id: "ses_own",
          familyId: first!.id,
          token: "own",
          expiresAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds + 60_000),
          createdAt: now,
        })
        .run();
    });
    const count = guestFamilies(db, BOOTSTRAP_WEDDING_ID).length;
    const { reminted } = await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    expect({ reminted, style: styleOf(db) }).toEqual({ reminted: count - 1, style: "simple" });
    expect(guestFamilies(db, BOOTSTRAP_WEDDING_ID).map((f) => f.publicId)).toContain(
      "OWN-NEW-CODE",
    );
    const kept = db.select().from(sessions).all();
    expect(kept.map(({ id }) => id)).toContain("ses_own");
  });

  it("moves the style before it reads the households, so a code given meanwhile is in it", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    let style: string | undefined;
    beforeStatement(db, /^select .* from "families"/i, () => {
      style = styleOf(db);
    });
    await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    expect(style).toBe("simple");
  });

  it("stores its own style with its last write, when a replay moved it meanwhile", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    beforeStatement(db, /^update "families"/i, () => {
      db.update(weddings).set({ codeStyle: "secure" }).run();
    });
    await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    expect(styleOf(db)).toBe("simple");
  });

  it("writes nothing when another change has the wedding before its first write", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const before = { style: styleOf(db), households: guestFamilies(db, BOOTSTRAP_WEDDING_ID) };
    beforeStatement(db, /^update "weddings" set "code_style"/i, () => {
      db.update(weddings).set({ changeClaim: "another" }).run();
    });
    const refused = await run(
      db,
      Effect.flip(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple")),
    );
    expect(refused).toMatchObject({ _tag: "ChangeConflict", reason: "in_progress" });
    expect({ style: styleOf(db), households: guestFamilies(db, BOOTSTRAP_WEDDING_ID) }).toEqual(
      before,
    );
    expect(claimOf(db)?.claim).toBe("another");
  });

  it("says to try again when the revision moves before each of its two tries", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const claims = /^update "weddings" set "change_claim"/i;
    const move = () =>
      void db
        .update(weddings)
        .set({ changeRev: sql`${weddings.changeRev} + 1` })
        .run();
    beforeStatement(db, claims, () => {
      move();
      beforeStatement(db, claims, move);
    });
    const refused = await run(
      db,
      Effect.flip(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple")),
    );
    expect(refused).toMatchObject({ _tag: "ChangeConflict", reason: "in_progress" });
  });

  it("moves the style of a wedding that has no household yet", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    db.delete(families).run();
    const { reminted } = await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    expect({ reminted, style: styleOf(db) }).toEqual({ reminted: 0, style: "simple" });
  });
});

describe("remintCodesService.remint — chunking contract (>24 families)", () => {
  it("chunks under D1's 50-statement cap without ever splitting a family's rotate+revoke pair", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const now = Temporal.Now.instant();
    const existing = guestFamilies(db, BOOTSTRAP_WEDDING_ID).length;
    for (let i = existing; i < 30; i++) {
      const fid = `fam_chunk_${i}`;
      db.insert(families)
        .values({
          id: fid,
          weddingId: BOOTSTRAP_WEDDING_ID,
          publicId: `CHUNK-OLD-${i}`,
          familyName: `Chunk ${i}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(sessions)
        .values({
          id: `ses_chunk_${i}`,
          familyId: fid,
          token: `tok_chunk_${i}`,
          expiresAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds + 86_400_000),
          createdAt: now,
        })
        .run();
    }
    expect(guestFamilies(db, BOOTSTRAP_WEDDING_ID)).toHaveLength(30);

    const batchSizes: number[] = [];
    (db as unknown as { batch: (stmts: unknown[]) => Promise<unknown[]> }).batch = async (
      stmts: unknown[],
    ) => {
      batchSizes.push(stmts.length);
      const results: unknown[] = [];
      for (const s of stmts) results.push(await (s as PromiseLike<unknown>));
      return results;
    };

    const result = await run(db, remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "secure"));
    expect(result.reminted).toBe(30);

    expect(batchSizes).toEqual([49, 14]);

    const after = guestFamilies(db, BOOTSTRAP_WEDDING_ID);
    expect(after.every((f) => !f.publicId.startsWith("CHUNK-OLD-"))).toBe(true);
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });
});
