import { createD1Db, type Db } from "@shared/db-utils";
import { Effect, Option, Schema } from "effect";

import { UNAVAILABLE, type Refused, type SupportError } from "./contract";
import type { Env } from "./env";
import type { StorageFailed } from "./storage";

/** The answer that refuses a call with `error`. */
export const refused = (error: SupportError): Refused => ({ ok: false, error });

/** An id a caller sends: a profile, a ticket, a wedding, a listing or a send key. */
export const Id = Schema.NonEmptyString.check(Schema.isMaxLength(256));

/** An amount a caller sends: whole, and not below zero. */
export const WholeNumber = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

/** What a customer or the owner writes: 1 to 4,000 characters once trimmed. */
export const Words = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(4000));

/** What a write answers, and whether it left an email to send. */
export interface Written<A> {
  readonly answer: A;
  readonly mails: boolean;
}

/**
 * Decodes `input` for `body`, and refuses with `bad_request` when it does not
 * decode. A key the schema does not name is ignored.
 */
export const decoding = <I, A, E>(
  schema: Schema.Codec<I>,
  input: unknown,
  body: (input: I) => Effect.Effect<A, E>,
): Effect.Effect<A | Refused, E> =>
  Effect.suspend((): Effect.Effect<A | Refused, E> => {
    const decoded = Schema.decodeUnknownOption(schema)(input);
    return Option.isSome(decoded) ? body(decoded.value) : Effect.succeed(refused("bad_request"));
  });

/**
 * Runs what a customer asked for, and refuses with `off` while support is not
 * switched on. The inbox, `raiseLimit`, `forgetPeople`, `forgetSubjects`,
 * `forget`, `exportRows`, `tidy` and `health` never pass through here, so the
 * owner hears of a limit, and a ticket can be answered or deleted, either way.
 */
export const whileOn = <A, E>(
  { SUPPORT_ENABLED }: Env,
  body: Effect.Effect<A, E>,
): Effect.Effect<A | Refused, E> =>
  SUPPORT_ENABLED === "true" ? body : Effect.succeed(refused("off"));

/** Runs `body` on the Worker's database, and refuses with `unavailable` when none is bound. */
export const withDatabase = <A, E>(
  { DB }: Env,
  body: (db: Db) => Effect.Effect<A, E>,
): Effect.Effect<A | Refused, E> =>
  Effect.suspend((): Effect.Effect<A | Refused, E> =>
    DB === undefined
      ? Effect.logError("musubi_support: no database is bound").pipe(Effect.as(UNAVAILABLE))
      : body(createD1Db(DB)),
  );

/**
 * What `method` answers: `body`'s own answer, or `unavailable` when it fails.
 * A refusal is logged with its reason and a failure as an error, neither with
 * an id, and the outcome goes on the current span.
 */
export const answering = <A extends { readonly ok: true } | Refused>(
  method: string,
  body: Effect.Effect<A, StorageFailed>,
): Effect.Effect<A | Refused> =>
  body.pipe(
    Effect.tap((answer) =>
      answer.ok
        ? Effect.void
        : Effect.logInfo("musubi_support: call refused").pipe(
            Effect.annotateLogs({ method, reason: answer.error }),
          ),
    ),
    Effect.catchTag("StorageFailed", ({ code }) =>
      Effect.logError("musubi_support: the database failed").pipe(
        Effect.annotateLogs({ method, code }),
        Effect.as(UNAVAILABLE),
      ),
    ),
    Effect.catchDefect(() =>
      Effect.logError("musubi_support: call failed unexpectedly").pipe(
        Effect.annotateLogs({ method }),
        Effect.as(UNAVAILABLE),
      ),
    ),
    Effect.tap((answer) =>
      Effect.annotateCurrentSpan({ outcome: answer.ok ? "ok" : answer.error }),
    ),
  );
