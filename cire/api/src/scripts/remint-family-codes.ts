import { families, weddings } from "@cire/db";
import { eq } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitGroupedBatches, DbService, dbQuery } from "../db";
import { generateFamilyCode } from "../services/family-code";
import type { CodeStyle } from "../services/family-code";

class RemintError extends Data.TaggedError("RemintError")<{
  reason: string;
}> {}

/**
 * A `public_id` is "legacy" iff it is NOT in the new `SURNAME-WORD-HASH` shape.
 * The new format always has ≥2 `-` separators (surname, word, hash[, hash]);
 * the old `NAME-XXXXXXXX` format has exactly one.
 */
export function isLegacyCode(publicId: string): boolean {
  return (publicId.match(/-/g) ?? []).length < 2;
}

interface RemintResult {
  /** Families whose code was rotated to the new format. */
  reminted: number;
  /** Families skipped because they were already on the new format. */
  skipped: number;
}

/**
 * Re-mint every legacy-format family code in `weddingId` onto the wedding's
 * `code_style` tier, in chunked batches. Already-new codes are left untouched.
 */
export function remintFamilyCodes(
  weddingId: string,
): Effect.Effect<RemintResult, RemintError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;

    const [wedding] = yield* dbQuery(() =>
      db
        .select({ codeStyle: weddings.codeStyle })
        .from(weddings)
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    if (!wedding) {
      return yield* Effect.fail(new RemintError({ reason: "wedding_not_found" }));
    }
    const style: CodeStyle = wedding.codeStyle;

    const rows = yield* dbQuery(() =>
      db
        .select({ id: families.id, publicId: families.publicId, familyName: families.familyName })
        .from(families)
        .where(eq(families.weddingId, weddingId))
        .all(),
    );

    const legacy = rows.filter((r) => isLegacyCode(r.publicId));
    const skipped = rows.length - legacy.length;

    const used = new Set(rows.map((r) => r.publicId));
    const updates = legacy.map((r) => {
      let code = generateFamilyCode(r.familyName, style);
      while (used.has(code)) code = generateFamilyCode(r.familyName, style);
      used.add(code);
      return db.update(families).set({ publicId: code }).where(eq(families.id, r.id));
    });

    if (updates.length > 0) {
      yield* Effect.tryPromise({
        try: () =>
          commitGroupedBatches(
            db,
            updates.map((u) => [u]),
          ),
        catch: (cause) => new RemintError({ reason: String(cause) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("family-code re-mint failed", { reason: err.reason }),
        ),
      );
    }

    yield* Effect.logInfo("family-code re-mint complete", {
      weddingId,
      reminted: updates.length,
      skipped,
    });

    return { reminted: updates.length, skipped };
  }).pipe(Effect.withSpan("cire.familyCode.remint"));
}
