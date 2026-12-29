import { createD1Db, type Db } from "@shared/db-utils";
import { Effect, Option, Schema } from "effect";

import { UNAVAILABLE, type AiError, type Refused } from "./contract";
import { configOf, type AiConfig, type Env } from "./env";
import type { StorageFailed } from "./storage";

/** The answer that refuses a call with `error`. */
export const refused = (error: AiError): Refused => ({ ok: false, error });

/** An id a caller sends: a wallet, profile, group, permission, fund, call or purchase. */
export const Id = Schema.NonEmptyString.check(Schema.isMaxLength(256));

/** An amount, a limit or a time a caller sends: whole, and not below zero. */
export const WholeNumber = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

/**
 * Decodes `input` for `body`, and refuses with `bad_request` when it does not
 * decode. A key the schema does not name is ignored, unless `options` refuse it.
 */
export const decoding = <I, A, E>(
  schema: Schema.Codec<I>,
  input: unknown,
  body: (input: I) => Effect.Effect<A, E>,
  options: { readonly onExcessProperty: "ignore" | "error" } = { onExcessProperty: "ignore" },
): Effect.Effect<A | Refused, E> =>
  Effect.suspend((): Effect.Effect<A | Refused, E> => {
    const decoded = Schema.decodeUnknownOption(schema, options)(input);
    return Option.isSome(decoded) ? body(decoded.value) : Effect.succeed(refused("bad_request"));
  });

/** Runs `body` with the Worker's limits and key, and refuses with `ai_off` while AI is off. */
export const whileOn = <A, E>(
  env: Env,
  body: (config: Extract<AiConfig, { readonly on: true }>) => Effect.Effect<A, E>,
): Effect.Effect<A | Refused, E> =>
  Effect.suspend((): Effect.Effect<A | Refused, E> => {
    const config = configOf(env);
    if (config.on) return body(config);
    const off = Effect.succeed(refused("ai_off"));
    if (config.missing.length === 0) return off;
    return Effect.logError("musubi_ai: configuration missing or malformed; AI is off").pipe(
      Effect.annotateLogs({ missing: config.missing.join(",") }),
      Effect.andThen(off),
    );
  });

/** Runs `body` on the Worker's database, and refuses with `unavailable` when none is bound. */
export const withDatabase = <A, E>(
  { DB }: Env,
  body: (db: Db) => Effect.Effect<A, E>,
): Effect.Effect<A | Refused, E> =>
  Effect.suspend((): Effect.Effect<A | Refused, E> =>
    DB === undefined
      ? Effect.logError("musubi_ai: no database is bound").pipe(Effect.as(UNAVAILABLE))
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
        : Effect.logInfo("musubi_ai: call refused").pipe(
            Effect.annotateLogs({ method, reason: answer.error }),
          ),
    ),
    Effect.catchTag("StorageFailed", ({ code }) =>
      Effect.logError("musubi_ai: the database failed").pipe(
        Effect.annotateLogs({ method, code }),
        Effect.as(UNAVAILABLE),
      ),
    ),
    Effect.catchDefect(() =>
      Effect.logError("musubi_ai: call failed unexpectedly").pipe(
        Effect.annotateLogs({ method }),
        Effect.as(UNAVAILABLE),
      ),
    ),
    Effect.tap((answer) =>
      Effect.annotateCurrentSpan({ outcome: answer.ok ? "ok" : answer.error }),
    ),
  );
