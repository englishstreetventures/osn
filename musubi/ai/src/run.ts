import type { Db } from "@shared/db-utils";
import { createWorkersRateLimiter } from "@shared/rate-limit";
import { Effect, Schema } from "effect";

import { answering, decoding, Id, refused, whileOn, withDatabase } from "./answer";
import {
  CIRE,
  type PaidBy,
  type Refused,
  type RunAnswer,
  type RunInput,
  type SettleInput,
} from "./contract";
import type { Env } from "./env";
import { featureOf, type AnyFeature } from "./features";
import { hold, settle, type HoldAnswer, type HoldInput } from "./ledger";
import { metricCall, metricSpend, type FeatureLabel, type PayerLabel } from "./metrics";
import { costOf, highestCost, type ModelId } from "./price";
import { ask, bytesOf, requestOf, type Billed, type ProviderRequest } from "./provider";
import type { StorageFailed } from "./storage";

const Run = Schema.Struct({
  callId: Id,
  profile: Id,
  group: Id,
  feature: Schema.String,
  input: Schema.Unknown,
  asked: Schema.Boolean,
}) satisfies Schema.Codec<RunInput>;

interface Labels {
  feature: FeatureLabel;
  paidBy: PayerLabel;
}

const rateLimited = (env: Env, profile: string): Effect.Effect<Refused | null> => {
  const binding = env.RL_AI_PROFILE_20_60;
  if (binding === undefined) {
    return Effect.logError("musubi_ai: no rate limiter is bound").pipe(
      Effect.as(refused("unavailable")),
    );
  }
  return Effect.promise(async () => createWorkersRateLimiter(binding).check(profile)).pipe(
    Effect.map((allowed) => (allowed ? null : refused("rate_limited"))),
  );
};

const holding = (db: Db, held: HoldInput): Effect.Effect<HoldAnswer, StorageFailed> =>
  hold(db, held).pipe(
    Effect.onError(() =>
      settle(db, {
        product: held.product,
        callId: held.callId,
        attempt: held.attempt,
        outcome: "unavailable",
        charged: 0,
        counted: 0,
        usage: null,
      }),
    ),
  );

const chargeFor = (
  model: ModelId,
  billed: Billed,
  held: number,
): Pick<SettleInput, "charged" | "counted" | "usage"> => {
  if (billed === "nothing") return { charged: 0, counted: 0, usage: null };
  if (billed === "unknown") return { charged: 0, counted: held, usage: null };
  const cost = costOf(model, billed);
  return { charged: cost, counted: cost, usage: billed };
};

/** A call whose money is held: what to ask, and who pays. */
export interface HeldCall {
  readonly feature: AnyFeature;
  readonly request: ProviderRequest;
  readonly held: HoldInput;
  readonly paidBy: PaidBy;
}

/** Asks the model once for a call already held, and settles it at what the provider bills. */
export const askHeld = (
  db: Db,
  key: string,
  { feature, request, held, paidBy }: HeldCall,
): Effect.Effect<RunAnswer> =>
  Effect.gen(function* () {
    const answer = yield* ask(key, feature, request);
    const { charged, counted, usage } = chargeFor(held.model, answer.billed, held.cost);
    const settlement = yield* settle(db, {
      product: held.product,
      callId: held.callId,
      attempt: held.attempt,
      outcome: answer.outcome,
      charged,
      counted,
      usage,
    });
    if (settlement === "settled" && charged > 0) {
      metricSpend(feature.name, feature.model, paidBy, charged);
    }
    if (settlement === "not_open") {
      yield* Effect.logError(
        "musubi_ai: a settle found no open call, and its cost was not charged",
      ).pipe(Effect.annotateLogs({ outcome: answer.outcome, charged, counted }));
    }
    if (charged > held.cost) {
      yield* Effect.logError("musubi_ai: a call cost more than its hold").pipe(
        Effect.annotateLogs({
          feature: feature.name,
          model: feature.model,
          charged,
          held: held.cost,
        }),
      );
    }
    return answer.outcome === "ok"
      ? { ok: true, output: answer.output, paidBy }
      : refused(answer.outcome);
  });

const calling = (
  env: Env,
  db: Db,
  { key, limits }: { readonly key: string; readonly limits: HoldInput["limits"] },
  call: RunInput,
  feature: AnyFeature,
  input: unknown,
  labels: Labels,
): Effect.Effect<RunAnswer, StorageFailed> =>
  Effect.gen(function* () {
    const request = requestOf(feature, input);
    const bytes = bytesOf(request);
    if (bytes > feature.maxInputBytes) return refused("too_large");
    const limited = yield* rateLimited(env, call.profile);
    if (limited !== null) return limited;
    const held: HoldInput = {
      product: feature.product,
      callId: call.callId,
      attempt: crypto.randomUUID(),
      profile: call.profile,
      group: call.group,
      asked: call.asked,
      feature: feature.name,
      model: feature.model,
      cost: highestCost(feature.model, bytes, feature.maxOutputTokens),
      limits,
    };
    const payer = yield* holding(db, held);
    if (!payer.ok) return payer;
    labels.paidBy = payer.paidBy;
    return yield* askHeld(db, key, { feature, request, held, paidBy: payer.paidBy });
  });

/**
 * Runs one call of a feature: finds its payer, holds the most it can cost,
 * calls the model once and charges the real cost. Every refusal before the
 * hold costs nothing, and it never fails.
 */
export const run = (env: Env, input: RunInput): Effect.Effect<RunAnswer> =>
  Effect.suspend(() => {
    const labels: Labels = { feature: "unknown", paidBy: "none" };
    return answering(
      "run",
      whileOn(env, (config) =>
        withDatabase(env, (db) =>
          decoding(Run, input, (call): Effect.Effect<RunAnswer, StorageFailed> => {
            const feature = featureOf(env, CIRE, call.feature);
            if (feature === null) return Effect.succeed(refused("bad_request"));
            labels.feature = feature.name;
            return Effect.annotateCurrentSpan({ feature: feature.name, model: feature.model }).pipe(
              Effect.andThen(
                decoding(feature.input, call.input, (decoded) =>
                  calling(env, db, config, call, feature, decoded, labels),
                ),
              ),
            );
          }),
        ),
      ),
    ).pipe(
      Effect.tap((answer) =>
        Effect.sync(() =>
          metricCall(labels.feature, answer.ok ? "ok" : answer.error, labels.paidBy),
        ),
      ),
    );
  }).pipe(Effect.withSpan("musubi_ai.run", { attributes: { product: CIRE } }));
