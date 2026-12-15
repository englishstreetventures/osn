import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { EffectDbService, type EffectD1Db } from "../db/effect-handle";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import {
  CreateQuestionBody,
  OptionBody,
  QuestionsQuery,
  ReorderQuestionsBody,
  SetRetiredBody,
  UpdateQuestionBody,
} from "../schemas/rsvp-questions";
import { rsvpAnswersViewService } from "../services/rsvp-answers-view";
import { rsvpQuestionsService } from "../services/rsvp-questions";

const manualParse = { parse: () => ({}) };

type SetLike = { status?: number | string };

const REFUSALS = {
  SchemaError: [400, "Missing or invalid fields"],
  RsvpEventNotFound: [404, "event_not_found"],
  RsvpQuestionNotFound: [404, "question_not_found"],
  RsvpOptionNotFound: [404, "option_not_found"],
  RsvpQuestionLimit: [409, "question_limit"],
  RsvpQuestionHistoryLimit: [409, "question_history_limit"],
  RsvpOptionLimit: [409, "option_limit"],
  RsvpOptionHistoryLimit: [409, "option_history_limit"],
  RsvpMealExists: [409, "meal_exists"],
  RsvpQuestionAnswered: [409, "question_answered"],
  RsvpOptionAnswered: [409, "option_answered"],
  RsvpOptionsNotAllowed: [409, "options_not_allowed"],
} as const satisfies Record<string, readonly [number, string]>;

type Refusal = { readonly _tag: keyof typeof REFUSALS };

const noWedding = (set: SetLike) => {
  set.status = 500;
  return { error: "Internal error" };
};

const MAX_QUESTION_BYTES = 32 * 1024;

const tooLarge = (set: SetLike) => {
  set.status = 413;
  return PAYLOAD_TOO_LARGE;
};

const answer =
  (db: Db, set: SetLike, weddingId: string, operation: string) =>
  <A, E extends Refusal>(effect: Effect.Effect<A, E, DbService>) =>
    runCire(
      effect.pipe(
        Effect.provideService(DbService, db),
        Effect.catch((error: E) =>
          Effect.sync(() => {
            const [status, code] = REFUSALS[error._tag];
            set.status = status;
            return { error: code };
          }),
        ),
        Effect.catchDefect(() =>
          Effect.logError("rsvp question request failed", { weddingId, operation }).pipe(
            Effect.andThen(
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal error" };
              }),
            ),
          ),
        ),
      ),
    );

const createRsvpQuestionReadRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  effectDb: EffectD1Db | undefined,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .get("/rsvp-questions", ({ weddingId, query, set }) => {
          if (!weddingId) return noWedding(set);
          set.headers["cache-control"] = "no-store";
          return answer(
            db,
            set,
            weddingId,
            "list",
          )(
            Effect.gen(function* () {
              const { event } = yield* Schema.decodeUnknownEffect(QuestionsQuery)(query);
              return { questions: yield* rsvpQuestionsService.list(weddingId, event) };
            }),
          );
        })
        .get("/rsvp-answers", ({ weddingId, query, set }) => {
          if (!weddingId) return noWedding(set);
          set.headers["cache-control"] = "no-store";
          return answer(
            db,
            set,
            weddingId,
            "answers",
          )(
            Effect.gen(function* () {
              const { event } = yield* Schema.decodeUnknownEffect(QuestionsQuery)(query);
              if (effectDb === undefined) {
                return yield* Effect.die(
                  new Error("rsvp answers: no EffectDbService was provided"),
                );
              }
              return yield* rsvpAnswersViewService
                .view(weddingId, event)
                .pipe(Effect.provideService(EffectDbService, effectDb));
            }),
          );
        }),
    );

const createRsvpQuestionWriteRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "gold"))
        .post(
          "/rsvp-questions",
          async ({ weddingId, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_QUESTION_BYTES);
            if (raw === null) return tooLarge(set);
            return answer(
              db,
              set,
              weddingId,
              "create",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(CreateQuestionBody)(raw.value);
                const question = yield* rsvpQuestionsService.create({
                  weddingId,
                  eventId: body.eventId,
                  kind: body.kind,
                  scope: body.scope,
                  prompt: body.prompt,
                  options: body.options ?? [],
                });
                return { question };
              }),
            );
          },
          manualParse,
        )
        .put(
          "/rsvp-questions/order",
          async ({ weddingId, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_QUESTION_BYTES);
            if (raw === null) return tooLarge(set);
            return answer(
              db,
              set,
              weddingId,
              "reorder",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ReorderQuestionsBody)(raw.value);
                yield* rsvpQuestionsService.reorder({
                  weddingId,
                  eventId: body.eventId,
                  orderedIds: body.orderedIds,
                });
                return { ok: true as const };
              }),
            );
          },
          manualParse,
        )
        .patch(
          "/rsvp-questions/:questionId",
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_QUESTION_BYTES);
            if (raw === null) return tooLarge(set);
            return answer(
              db,
              set,
              weddingId,
              "update",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(UpdateQuestionBody)(raw.value);
                const question = yield* rsvpQuestionsService.update({
                  weddingId,
                  questionId: params.questionId,
                  prompt: body.prompt,
                });
                return { question };
              }),
            );
          },
          manualParse,
        )
        .put(
          "/rsvp-questions/:questionId/retired",
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_QUESTION_BYTES);
            if (raw === null) return tooLarge(set);
            return answer(
              db,
              set,
              weddingId,
              "setRetired",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(SetRetiredBody)(raw.value);
                const question = yield* rsvpQuestionsService.setRetired({
                  weddingId,
                  questionId: params.questionId,
                  retired: body.retired,
                });
                return { question };
              }),
            );
          },
          manualParse,
        )
        .delete("/rsvp-questions/:questionId", ({ weddingId, params, set }) => {
          if (!weddingId) return noWedding(set);
          return answer(
            db,
            set,
            weddingId,
            "remove",
          )(
            rsvpQuestionsService
              .remove(weddingId, params.questionId)
              .pipe(Effect.map(() => ({ ok: true as const }))),
          );
        })
        .post(
          "/rsvp-questions/:questionId/options",
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_QUESTION_BYTES);
            if (raw === null) return tooLarge(set);
            return answer(
              db,
              set,
              weddingId,
              "addOption",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(OptionBody)(raw.value);
                const question = yield* rsvpQuestionsService.addOption({
                  weddingId,
                  questionId: params.questionId,
                  label: body.label,
                });
                return { question };
              }),
            );
          },
          manualParse,
        )
        .patch(
          "/rsvp-questions/:questionId/options/:optionId",
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_QUESTION_BYTES);
            if (raw === null) return tooLarge(set);
            return answer(
              db,
              set,
              weddingId,
              "updateOption",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(OptionBody)(raw.value);
                const question = yield* rsvpQuestionsService.updateOption({
                  weddingId,
                  questionId: params.questionId,
                  optionId: params.optionId,
                  label: body.label,
                });
                return { question };
              }),
            );
          },
          manualParse,
        )
        .put(
          "/rsvp-questions/:questionId/options/:optionId/retired",
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_QUESTION_BYTES);
            if (raw === null) return tooLarge(set);
            return answer(
              db,
              set,
              weddingId,
              "setOptionRetired",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(SetRetiredBody)(raw.value);
                const question = yield* rsvpQuestionsService.setOptionRetired({
                  weddingId,
                  questionId: params.questionId,
                  optionId: params.optionId,
                  retired: body.retired,
                });
                return { question };
              }),
            );
          },
          manualParse,
        )
        .delete("/rsvp-questions/:questionId/options/:optionId", ({ weddingId, params, set }) => {
          if (!weddingId) return noWedding(set);
          return answer(
            db,
            set,
            weddingId,
            "removeOption",
          )(
            rsvpQuestionsService
              .removeOption({
                weddingId,
                questionId: params.questionId,
                optionId: params.optionId,
              })
              .pipe(Effect.map((question) => ({ question }))),
          );
        }),
    );

/**
 * The RSVP questions module router: `rsvp-questions` and the read of their
 * answers, `rsvp-answers`, under `/api/organiser/weddings/:weddingId`. Two
 * sibling instances so the read gate (`weddingMember`) and the write gate
 * (`weddingEditor`, then Gold) never apply to each other's routes, each with a
 * per-organiser limiter of its own: the answers read tests every answer of an
 * event, so any seat holder, a viewer included, gets a bounded number of them
 * a minute, and reading never spends what writing needs. Both reads answer at
 * any tier, so a wedding whose tier was
 * lowered still shows the questions and the answers it holds; every write
 * needs Gold and answers 402 `payment_required` below it.
 */
export const createRsvpQuestionRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiters: { read: RateLimiterBackend; write: RateLimiterBackend },
  effectDb: EffectD1Db | undefined,
) =>
  new Elysia()
    .use(createRsvpQuestionReadRoutes(db, osnAuthOptions, limiters.read, effectDb))
    .use(createRsvpQuestionWriteRoutes(db, osnAuthOptions, limiters.write));
