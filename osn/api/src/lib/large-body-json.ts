import type { Static, TSchema } from "typebox";

/**
 * Answers `body` as JSON past Elysia's response check and normalisation, whose
 * `Value.Clean` walk grows with the body. Only for a large body built field by
 * field to `schema`; the route keeps declaring `schema`, which documents it.
 * Typed as the body too, so the route's response types still check it.
 */
export const largeBodyJson = <S extends TSchema>(
  _schema: S,
  body: Static<S>,
  status: number,
): Response & Static<S> => Response.json(body, { status }) as Response & Static<S>;
