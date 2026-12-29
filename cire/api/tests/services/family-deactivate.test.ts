import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families, sessions } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import type { Db } from "../../src/db";
import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { claimService, InvalidCredentials } from "../../src/services/claim";
import { familyDeactivateService } from "../../src/services/family-deactivate";
import { TestDbLayer } from "../db/test-layer";
import { beforeStatement, effWith } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";

const withDb = effWith(TestDbLayer);

function aFamily(db: Db): Effect.Effect<{ id: string; publicId: string }> {
  return Effect.gen(function* () {
    const rows = yield* Effect.promise(() =>
      Promise.resolve(
        db
          .select({ id: families.id, publicId: families.publicId })
          .from(families)
          .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
          .all(),
      ),
    );
    const row = rows[0];
    if (!row) throw new Error("no bootstrap family seeded");
    return row;
  });
}

describe("familyDeactivateService.setDeactivated", () => {
  it(
    "sets deactivated_at when deactivating and clears it when reactivating",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const fam = yield* aFamily(db);

        const off = yield* familyDeactivateService.setDeactivated(
          BOOTSTRAP_WEDDING_ID,
          fam.id,
          true,
        );
        expect(off.familyId).toBe(fam.id);
        expect(off.deactivatedAt).toBeGreaterThan(0);
        const [afterOff] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ deactivatedAt: families.deactivatedAt })
              .from(families)
              .where(eq(families.id, fam.id))
              .all(),
          ),
        );
        expect(afterOff!.deactivatedAt).not.toBeNull();

        const on = yield* familyDeactivateService.setDeactivated(
          BOOTSTRAP_WEDDING_ID,
          fam.id,
          false,
        );
        expect(on.deactivatedAt).toBeNull();
        const [afterOn] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ deactivatedAt: families.deactivatedAt })
              .from(families)
              .where(eq(families.id, fam.id))
              .all(),
          ),
        );
        expect(afterOn!.deactivatedAt).toBeNull();
      }),
    ),
  );

  it(
    "revokes the family's live sessions when deactivating",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const fam = yield* aFamily(db);
        const now = Temporal.Now.instant();
        db.insert(sessions)
          .values({
            id: "s_deact",
            familyId: fam.id,
            token: "h_deact",
            expiresAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds + 60_000),
            createdAt: now,
          })
          .run();
        expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(
          1,
        );

        yield* familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, fam.id, true);
        expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(
          0,
        );
      }),
    ),
  );

  it(
    "fails FamilyNotInWedding when the family is not under the wedding",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const fam = yield* aFamily(db);
        const error = yield* Effect.flip(
          familyDeactivateService.setDeactivated("wed_other_scope", fam.id, true),
        );
        expect(error._tag).toBe("FamilyNotInWedding");
      }),
    ),
  );

  it(
    "refuses to deactivate a host-preview family (kind='host')",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        db.insert(families)
          .values({
            id: "fam_host",
            weddingId: BOOTSTRAP_WEDDING_ID,
            publicId: "HOST-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            familyName: "Wedding Host",
            kind: "host",
            createdAt: now,
            updatedAt: now,
          })
          .run();
        const error = yield* Effect.flip(
          familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, "fam_host", true),
        );
        expect(error._tag).toBe("FamilyNotInWedding");
      }),
    ),
  );
});

const toggled = (action: "deactivate" | "reactivate") =>
  Effect.promise(() => counterValue("cire.family.deactivated", { action, result: "ok" }));

describe("familyDeactivateService.setDeactivated on a household that is already there, or gone", () => {
  it(
    "keeps the first withdrawal's time when it is withdrawn again, and counts it once",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const fam = yield* aFamily(db);
        const first = Temporal.Instant.from("2026-03-01T09:00:00Z");
        db.update(families)
          .set({ deactivatedAt: first, updatedAt: first })
          .where(eq(families.id, fam.id))
          .run();
        const counted = yield* toggled("deactivate");

        const again = yield* familyDeactivateService.setDeactivated(
          BOOTSTRAP_WEDDING_ID,
          fam.id,
          true,
        );

        expect(again.deactivatedAt).toBe(first.epochMilliseconds);
        const [stored] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ deactivatedAt: families.deactivatedAt, updatedAt: families.updatedAt })
              .from(families)
              .where(eq(families.id, fam.id))
              .all(),
          ),
        );
        expect(stored).toEqual({ deactivatedAt: first, updatedAt: first });
        expect(yield* toggled("deactivate")).toBe(counted);
      }),
    ),
  );

  it(
    "counts each change of state, and not a reactivate of a household that is live",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const fam = yield* aFamily(db);
        const off = yield* toggled("deactivate");
        const on = yield* toggled("reactivate");

        yield* familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, fam.id, true);
        yield* familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, fam.id, false);
        yield* familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, fam.id, false);

        expect(yield* toggled("deactivate")).toBe(off + 1);
        expect(yield* toggled("reactivate")).toBe(on + 1);
      }),
    ),
  );

  for (const deactivate of [true, false]) {
    it(
      `answers FamilyNotInWedding when the household is removed first (${deactivate ? "withdraw" : "restore"})`,
      withDb(
        Effect.gen(function* () {
          const db = yield* DbService;
          const fam = yield* aFamily(db);
          beforeStatement(db as TestDb, /^update "families"/i, () => {
            db.delete(families).where(eq(families.id, fam.id)).run();
          });

          const error = yield* Effect.flip(
            familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, fam.id, deactivate),
          );

          expect(error._tag).toBe("FamilyNotInWedding");
        }),
      ),
    );
  }

  it(
    "leaves another wedding's household its sessions",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const fam = yield* aFamily(db);
        const now = Temporal.Now.instant();
        db.insert(sessions)
          .values({
            id: "s_kept",
            familyId: fam.id,
            token: "h_kept",
            expiresAt: now.add({ minutes: 1 }),
            createdAt: now,
          })
          .run();

        yield* Effect.flip(familyDeactivateService.setDeactivated("wed_other_scope", fam.id, true));

        expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(
          1,
        );
      }),
    ),
  );
});

describe("claimService.lookup rejects a deactivated family like an unknown code", () => {
  it(
    "fails with InvalidCredentials once deactivated, claims again once reactivated",
    withDb(
      Effect.gen(function* () {
        const before = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(before.publicId).toBe("TESTONE-IVY-AA11");

        const db = yield* DbService;
        const [fam] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ id: families.id })
              .from(families)
              .where(eq(families.publicId, "TESTONE-IVY-AA11"))
              .all(),
          ),
        );

        yield* familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, fam!.id, true);

        const error = yield* Effect.flip(claimService.lookup("TESTONE-IVY-AA11"));
        expect(error._tag).toBe("InvalidCredentials");
        expect(error).toBeInstanceOf(InvalidCredentials);

        yield* familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, fam!.id, false);
        const after = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(after.publicId).toBe("TESTONE-IVY-AA11");
        expect(after.members.length).toBeGreaterThan(0);
      }),
    ),
  );
});
