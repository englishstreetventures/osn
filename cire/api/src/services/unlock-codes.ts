import { unlockCodeRedemptions, unlockCodes, weddings } from "@cire/db";
import { hashRecoveryCode } from "@shared/crypto/recovery";
import { toEpochSeconds } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";
import { and, eq, gt, inArray, isNull, lt, not, notExists, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { bound, commitBatchResults, DbService, outerColumn } from "../db";
import type { Db } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { metricUnlockCodeRedemption } from "../metrics";
import { isPaidTier, normaliseTier, tierRankSql } from "./tiers";
import type { PaidTier, Tier } from "./tiers";
import { purchaseInFlight } from "./wedding-lifecycle";

class UnlockCodeRefused extends Data.TaggedError("UnlockCodeRefused") {}

class UnlockCodeTierHeld extends Data.TaggedError("UnlockCodeTierHeld")<{
  readonly tier: Tier;
}> {}

class UnlockCodePurchaseInFlight extends Data.TaggedError("UnlockCodePurchaseInFlight") {}

class UnlockCodeWriteError extends Data.TaggedError("UnlockCodeWriteError")<{
  readonly reason: string;
}> {}

interface RedeemUnlockCode {
  readonly weddingId: string;
  /** The owner redeeming, already admitted by `weddingOwner()`. */
  readonly osnProfileId: string;
  /** What the owner typed. */
  readonly unlockCode: string;
  readonly now?: Temporal.Instant;
}

function codeUsable(db: Db, hash: string, weddingId: string, now: Temporal.Instant): SQL {
  return and(
    eq(unlockCodes.codeHash, hash),
    or(isNull(unlockCodes.expiresAt), gt(unlockCodes.expiresAt, now)),
    lt(unlockCodes.redeemedCount, unlockCodes.maxRedemptions),
    notExists(
      db
        .select({ one: sql`1` })
        .from(unlockCodeRedemptions)
        .where(
          and(
            eq(unlockCodeRedemptions.codeId, outerColumn(unlockCodes.id)),
            eq(unlockCodeRedemptions.weddingId, weddingId),
          ),
        ),
    ),
  )!;
}

const spentCodeId = (db: Db, redemptionId: string) =>
  db
    .select({ codeId: unlockCodeRedemptions.codeId })
    .from(unlockCodeRedemptions)
    .where(eq(unlockCodeRedemptions.id, redemptionId));

interface Outcome {
  tier: string | null;
  codeId: string | null;
  codeLive: number;
  purchase: number;
}

export const unlockCodeService = {
  redeem(
    input: RedeemUnlockCode,
  ): Effect.Effect<
    { tier: PaidTier },
    UnlockCodeRefused | UnlockCodeTierHeld | UnlockCodePurchaseInFlight | UnlockCodeWriteError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = input.now ?? Temporal.Now.instant();
      const nowS = toEpochSeconds(now);
      const { weddingId, osnProfileId } = input;
      const hash = hashRecoveryCode(input.unlockCode);
      const redemptionId = `ulr_${crypto.randomUUID()}`;

      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            db.insert(unlockCodeRedemptions).select(
              db
                .select({
                  id: bound(redemptionId, unlockCodeRedemptions.id),
                  codeId: unlockCodes.id,
                  weddingId: bound(weddingId, unlockCodeRedemptions.weddingId),
                  redeemedByOsnProfileId: bound(
                    osnProfileId,
                    unlockCodeRedemptions.redeemedByOsnProfileId,
                  ),
                  redeemedAt: bound(now, unlockCodeRedemptions.redeemedAt),
                })
                .from(unlockCodes)
                .where(
                  and(
                    codeUsable(db, hash, weddingId, now),
                    sql`EXISTS (SELECT 1 FROM ${weddings} WHERE ${weddings.id} = ${weddingId} AND ${weddings.deletedAt} IS NULL AND ${tierRankSql(weddings.tier)} < ${tierRankSql(outerColumn(unlockCodes.tier))})`,
                    not(purchaseInFlight(weddingId, nowS)),
                  ),
                ),
            ),
            db
              .update(unlockCodes)
              .set({ redeemedCount: sql`${unlockCodes.redeemedCount} + 1` })
              .where(inArray(unlockCodes.id, spentCodeId(db, redemptionId))),
            db
              .update(weddings)
              .set({
                tier: sql`(SELECT ${unlockCodes.tier} FROM ${unlockCodes} WHERE ${unlockCodes.id} = (${spentCodeId(db, redemptionId)}))`,
                tierSource: "code",
                tierGrantedBy: sql`'code:' || (${spentCodeId(db, redemptionId)})`,
              })
              .where(
                and(
                  eq(weddings.id, weddingId),
                  inArray(
                    weddings.id,
                    db
                      .select({ weddingId: unlockCodeRedemptions.weddingId })
                      .from(unlockCodeRedemptions)
                      .where(eq(unlockCodeRedemptions.id, redemptionId)),
                  ),
                ),
              ),
            db
              .select({
                tier: weddings.tier,
                codeId: sql<string | null>`(${spentCodeId(db, redemptionId)})`,
                codeLive:
                  sql<number>`EXISTS (SELECT 1 FROM ${unlockCodes} WHERE ${codeUsable(db, hash, weddingId, now)})`.mapWith(
                    Number,
                  ),
                purchase: sql<number>`${purchaseInFlight(weddingId, nowS)}`.mapWith(Number),
              })
              .from(weddings)
              .where(and(eq(weddings.id, weddingId), weddingIsLive)),
          ]),
        catch: (e) => new UnlockCodeWriteError({ reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("unlock code redemption failed").pipe(
            Effect.annotateLogs({ weddingId, reason: err.reason }),
          ),
        ),
      );

      const [row] = results[3] as readonly Outcome[];
      const tier = normaliseTier(row?.tier);

      if (row?.codeId && isPaidTier(tier)) {
        metricUnlockCodeRedemption("redeemed");
        yield* Effect.logInfo("unlock code redeemed").pipe(
          Effect.annotateLogs({ weddingId, profileId: osnProfileId, codeId: row.codeId, tier }),
        );
        return { tier };
      }
      if (row && Boolean(row.codeLive) && Boolean(row.purchase)) {
        metricUnlockCodeRedemption("purchase_in_flight");
        yield* Effect.logInfo("unlock code held back by an open checkout").pipe(
          Effect.annotateLogs({ weddingId, profileId: osnProfileId }),
        );
        return yield* new UnlockCodePurchaseInFlight();
      }
      if (row && Boolean(row.codeLive)) {
        metricUnlockCodeRedemption("already_held");
        yield* Effect.logInfo("unlock code not needed: tier already held").pipe(
          Effect.annotateLogs({ weddingId, profileId: osnProfileId, tier }),
        );
        return yield* new UnlockCodeTierHeld({ tier });
      }
      metricUnlockCodeRedemption("refused");
      yield* Effect.logWarning("unlock code refused").pipe(
        Effect.annotateLogs({ weddingId, profileId: osnProfileId }),
      );
      return yield* new UnlockCodeRefused();
    }).pipe(Effect.withSpan("cire.tier.redeemUnlockCode"));
  },
};
