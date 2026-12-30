import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { markSharedService } from "../../src/services/mark-shared";
import { recordStatements } from "../test-helpers";

function aFamily(db: TestDb) {
  return db
    .select({
      id: families.id,
      publicId: families.publicId,
      codeSharedAt: families.codeSharedAt,
    })
    .from(families)
    .where(and(eq(families.weddingId, BOOTSTRAP_WEDDING_ID), ne(families.kind, "host")))
    .all()[0]!;
}

const verbs = (statements: { sql: string }[]) => statements.map(({ sql }) => sql.split(" ")[0]);

const refusalOf = (db: TestDb, weddingId: string, familyId: string, publicId: string) =>
  Effect.runPromise(
    markSharedService
      .markShared(weddingId, familyId, publicId)
      .pipe(Effect.provideService(DbService, db), Effect.flip),
  );

describe("markSharedService.markShared", () => {
  it("sets code_shared_at for a family in the wedding", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = aFamily(db);
    expect(fam.codeSharedAt).toBeNull();

    const result = await Effect.runPromise(
      markSharedService
        .markShared(BOOTSTRAP_WEDDING_ID, fam.id, fam.publicId)
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(result.familyId).toBe(fam.id);
    expect(result.codeSharedAt).toBeGreaterThan(0);

    const after = db
      .select({ codeSharedAt: families.codeSharedAt })
      .from(families)
      .where(eq(families.id, fam.id))
      .all()[0]!;
    expect(after.codeSharedAt).not.toBeNull();
  });

  it("marks in one statement, a write scoped to the household, its wedding and the code", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = aFamily(db);
    const statements = recordStatements(db);

    await Effect.runPromise(
      markSharedService
        .markShared(BOOTSTRAP_WEDDING_ID, fam.id, fam.publicId)
        .pipe(Effect.provideService(DbService, db)),
    );

    expect(verbs(statements)).toEqual(["update"]);
    const [{ sql, params }] = statements as [(typeof statements)[number]];
    const where = sql.slice(sql.indexOf(" where "), sql.indexOf(" returning "));
    expect(where.match(/"families"\."(\w+)" = \?/g)).toEqual([
      '"families"."id" = ?',
      '"families"."wedding_id" = ?',
      '"families"."public_id" = ?',
    ]);
    expect(where).not.toContain(" or ");
    expect(params.slice(-3)).toEqual([fam.id, BOOTSTRAP_WEDDING_ID, fam.publicId]);
  });

  it("fails FamilyNotInWedding for another wedding's household, whatever code is sent", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = aFamily(db);
    const now = Temporal.Now.instant();
    db.insert(weddings)
      .values({
        id: "wed_other",
        slug: "other",
        displayName: "Other",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const statements = recordStatements(db);

    for (const code of [fam.publicId, "STALE-CODE"]) {
      statements.length = 0;
      const error = await refusalOf(db, "wed_other", fam.id, code);
      expect(error._tag).toBe("FamilyNotInWedding");
      expect(verbs(statements)).toEqual(["update", "select"]);
    }
    expect(aFamily(db).codeSharedAt).toBeNull();
  });

  it("fails CodeReplaced, and marks nothing, for a code the household no longer has", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = aFamily(db);
    db.update(families).set({ publicId: "NEW-CODE" }).where(eq(families.id, fam.id)).run();
    const statements = recordStatements(db);

    const error = await refusalOf(db, BOOTSTRAP_WEDDING_ID, fam.id, fam.publicId);

    expect(error._tag).toBe("CodeReplaced");
    expect(verbs(statements)).toEqual(["update", "select"]);
    expect(statements[1]!.params).toEqual([fam.id, BOOTSTRAP_WEDDING_ID]);
    expect(aFamily(db).codeSharedAt).toBeNull();
  });
});
