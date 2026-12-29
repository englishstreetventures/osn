import { weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService } from "../db";
import { metricOnboardingStateSaved } from "../metrics";
import { ONBOARDING_STEPS } from "../schemas/onboarding";
import type { OnboardingBody, OnboardingStep } from "../schemas/onboarding";

class OnboardingWriteError extends Data.TaggedError("OnboardingWriteError")<{
  readonly cause: unknown;
}> {}

/** How far a wedding's setup has got; `null` when it is not in setup. */
type SetupState = { setup: { step: OnboardingStep } | null };

const storedStepRank = (): SQL => {
  const ranks = ONBOARDING_STEPS.map((step, rank) => sql`WHEN ${step} THEN ${rank}`);
  return sql`(CASE ${weddings.onboardingStep} ${sql.join(ranks, sql` `)} END)`;
};

export const onboardingService = {
  /**
   * Save how far a couple is through setup, and answer where setup stands
   * afterwards. A step only moves forward, so of two owners saving at once the
   * further page wins, and the answer may be a later page than the one sent. A
   * wedding whose setup is finished, or never began, is left alone and answers
   * `null`. Both rules sit in the write's own `WHERE`.
   *
   * Records progress and not an edit, so it stamps neither `updated_at` nor
   * `updated_by_osn_profile_id`.
   */
  save(
    weddingId: string,
    input: OnboardingBody,
  ): Effect.Effect<SetupState, OnboardingWriteError, DbService> {
    const kind = "step" in input ? "step" : "completed";
    return Effect.gen(function* () {
      const db = yield* DbService;
      const inSetup = and(
        eq(weddings.id, weddingId),
        isNotNull(weddings.onboardingStep),
        isNull(weddings.onboardingCompletedAt),
      );
      const write =
        "step" in input
          ? db
              .update(weddings)
              .set({ onboardingStep: input.step })
              .where(
                and(inSetup, sql`${ONBOARDING_STEPS.indexOf(input.step)} > ${storedStepRank()}`),
              )
          : db
              .update(weddings)
              .set({ onboardingCompletedAt: Temporal.Now.instant() })
              .where(inSetup);

      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            write,
            db.select({ step: weddings.onboardingStep }).from(weddings).where(inSetup),
          ]),
        catch: (cause) => new OnboardingWriteError({ cause }),
      });
      const [setup] = results[1] as { step: OnboardingStep }[];
      return { setup: setup ?? null };
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricOnboardingStateSaved("ok", kind))),
      Effect.tapError(() =>
        Effect.logError("onboarding save failed", { weddingId }).pipe(
          Effect.andThen(Effect.sync(() => metricOnboardingStateSaved("error", kind))),
        ),
      ),
      Effect.withSpan("cire.onboarding.save"),
    );
  },
};
