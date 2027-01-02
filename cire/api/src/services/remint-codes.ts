import { families, sessions, weddings as weddingsTable } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, exists, isNull, lte, or } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitGroupedBatchResults, DbService, dbQuery } from "../db";
import { metricWeddingReminted } from "../metrics";
import { ChangeConflict, claimAtHead, commitClaimStatement, underClaim } from "./changes";
import type { ChangeClaim } from "./changes";
import { codeChangeTime, generateFamilyCode } from "./family-code";
import type { CodeStyle } from "./family-code";
import { forgetRemovedStatement } from "./removed-households";

class WeddingNotFound extends Data.TaggedError("WeddingNotFound") {}

class RemintWriteError extends Data.TaggedError("RemintWriteError")<{
  reason: string;
  changedAt?: number;
}> {}

const logFailure = <A, R>(write: Effect.Effect<A, RemintWriteError, R>) =>
  Effect.tapError(write, ({ reason }) => Effect.logError("wedding-code remint failed", { reason }));

interface RemintResult {
  /** The style every guest family now sits on. */
  codeStyle: CodeStyle;
  /** How many guest families had their code rotated: not one that a later change took first. */
  reminted: number;
  changedAt: number;
}

const rotate = (
  claim: ChangeClaim,
  codeStyle: CodeStyle,
): Effect.Effect<RemintResult, ChangeConflict | RemintWriteError, DbService> =>
  Effect.gen(function* () {
    const { weddingId } = claim;
    const db = yield* DbService;

    const moveStyle = () =>
      db
        .update(weddingsTable)
        .set({ codeStyle, updatedAt: Temporal.Now.instant() })
        .where(and(eq(weddingsTable.id, weddingId), eq(weddingsTable.changeClaim, claim.token)));
    const moved = yield* Effect.tryPromise({
      try: () => Promise.resolve(moveStyle().returning({ id: weddingsTable.id }).all()),
      catch: (cause) => new RemintWriteError({ reason: String(cause) }),
    }).pipe(logFailure);
    if (moved.length === 0) {
      return yield* Effect.fail(new ChangeConflict({ reason: "in_progress" }));
    }
    const households = yield* dbQuery(() =>
      db
        .select({
          id: families.id,
          kind: families.kind,
          familyName: families.familyName,
          publicId: families.publicId,
          codeChangedAt: families.codeChangedAt,
          createdAt: families.createdAt,
        })
        .from(families)
        .where(eq(families.weddingId, weddingId))
        .all(),
    );
    const guestFamilies = households.filter(({ kind }) => kind !== "host");
    const used = new Set(households.map(({ publicId }) => publicId));

    const now = codeChangeTime(guestFamilies);
    const changedAt = now.epochMilliseconds;
    const groups: BatchItem<"sqlite">[][] = [];
    for (const fam of guestFamilies) {
      let code = generateFamilyCode(fam.familyName, codeStyle);
      while (used.has(code)) code = generateFamilyCode(fam.familyName, codeStyle);
      used.add(code);
      groups.push([
        db
          .update(families)
          .set({
            publicId: code,
            codeChangedAt: now,
            codeSharedAt: null,
            firstOpenedAt: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(families.id, fam.id),
              or(isNull(families.codeChangedAt), lte(families.codeChangedAt, now)),
            ),
          )
          .returning({ id: families.id }),
        db.delete(sessions).where(
          and(
            eq(sessions.familyId, fam.id),
            exists(
              db
                .select({ id: families.id })
                .from(families)
                .where(and(eq(families.id, fam.id), eq(families.publicId, code))),
            ),
          ),
        ),
      ]);
    }
    const forget = forgetRemovedStatement(db, weddingId);
    const commit = commitClaimStatement(db, claim, null);
    const last = groups.at(-1);
    if (last === undefined) groups.push([forget, moveStyle(), commit]);
    else {
      groups[0]!.push(forget);
      last.push(moveStyle(), commit);
    }

    const results = yield* Effect.tryPromise({
      try: () => commitGroupedBatchResults(db, groups),
      catch: (cause) => new RemintWriteError({ reason: String(cause), changedAt }),
    }).pipe(logFailure);

    const reminted = results.filter(Array.isArray).flat().length;
    yield* Effect.logInfo("wedding-code remint complete", { weddingId, codeStyle, reminted });

    return { codeStyle, reminted, changedAt };
  });

export const remintCodesService = {
  /**
   * Move `weddingId` to `codeStyle`, then give every guest family a code in it,
   * clearing each family's marks of a sent and an opened code and revoking its
   * sessions. Each family's writes are atomic; a wedding of more than 23 takes
   * several batches, so one that fails may have rotated some. Every code kept
   * for a deleted household goes with the first. Fails `WeddingNotFound` when
   * the wedding doesn't exist, and `ChangeConflict`, having written nothing,
   * while an import, a save, a revert or another re-mint is writing.
   *
   * It holds the wedding's change claim, so no import adds a household in the
   * old style beside it, and moves the change revision, so a preview made
   * before it is stale. One household's new code takes no claim: one written
   * after the style moved is in the new style, so a family is rotated only
   * while its stamp is no later than this run's ({@link codeChangeTime}), and
   * keeps a code it was given since. `changedAt` is this run's stamp, in unix
   * milliseconds; a failed write of the codes carries it too, since some rows
   * may have landed. The style is written again with the last codes, since the
   * replay after a restore moves it without the claim.
   */
  remint(
    weddingId: string,
    codeStyle: CodeStyle,
  ): Effect.Effect<RemintResult, WeddingNotFound | ChangeConflict | RemintWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [wedding] = yield* dbQuery(() =>
        db
          .select({ rev: weddingsTable.changeRev })
          .from(weddingsTable)
          .where(eq(weddingsTable.id, weddingId))
          .all(),
      );
      if (!wedding) {
        return yield* Effect.fail(new WeddingNotFound());
      }

      const claim = yield* claimAtHead(weddingId, String(wedding.rev));
      return yield* underClaim(claim, rotate(claim, codeStyle), () => false);
    }).pipe(
      Effect.tap((r) => Effect.sync(() => metricWeddingReminted("ok", r.codeStyle))),
      Effect.tapError((e) =>
        e._tag === "RemintWriteError"
          ? Effect.sync(() => metricWeddingReminted("error", codeStyle))
          : Effect.void,
      ),
      Effect.withSpan("cire.wedding.remint"),
    );
  },
};
