import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families } from "@cire/db";
import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { markSharedService } from "../../src/services/mark-shared";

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

  it("fails FamilyNotInWedding for a family under another wedding", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const error = await Effect.runPromise(
      Effect.flip(
        markSharedService
          .markShared("wed_nope", aFamily(db).id, aFamily(db).publicId)
          .pipe(Effect.provideService(DbService, db)),
      ),
    );
    expect(error._tag).toBe("FamilyNotInWedding");
  });

  it("fails CodeReplaced, and marks nothing, for a code the household no longer has", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const fam = aFamily(db);
    db.update(families).set({ publicId: "NEW-CODE" }).where(eq(families.id, fam.id)).run();
    const error = await Effect.runPromise(
      Effect.flip(
        markSharedService
          .markShared(BOOTSTRAP_WEDDING_ID, fam.id, fam.publicId)
          .pipe(Effect.provideService(DbService, db)),
      ),
    );
    expect(error._tag).toBe("CodeReplaced");
    expect(aFamily(db).codeSharedAt).toBeNull();
  });
});
