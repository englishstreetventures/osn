import { Effect, Layer } from "effect";

/** The wire shape every route error collapses to: a status plus an opaque body. */
export interface PublicErrorResponse {
  status: number;
  body: { error: string; message?: string };
}

/**
 * Maps a thrown Effect-tagged error (or anything else) to a stable, public,
 * non-leaky error payload. The full cause is logged server-side for diagnosis,
 * but only opaque codes and sanitised messages cross the wire, so no internal
 * detail of a failure reaches a caller.
 *
 * Nothing here ever forwards `e.message`: every arm returns a fixed code and,
 * at most, a fixed public string. So unlike `makeSafeError` this function is
 * free to keep looking for a tag inside a defect — finding one refines the
 * STATUS (a died `DatabaseError` is a 500 `internal_error`, not a 400) and
 * names the tag in the server-side log, without putting anything the defect
 * carried on the wire.
 */
export function publicError(
  e: unknown,
  loggerLayer: Layer.Layer<never> = Layer.empty,
): PublicErrorResponse {
  const CAUSE_TAGS = new Set(["Fail", "Die", "Interrupt", "Sequential", "Parallel", "Empty"]);
  const tag = (() => {
    const seen = new Set<unknown>();
    const queue: object[] = e && typeof e === "object" ? [e] : [];
    let budget = 512;
    let head = 0;
    while (head < queue.length && budget-- > 0) {
      const node = queue[head++];
      if (seen.has(node)) continue;
      seen.add(node);
      const tag_value = (node as { _tag?: unknown })._tag;
      if (typeof tag_value === "string" && !CAUSE_TAGS.has(tag_value)) return tag_value;
      for (const key of Reflect.ownKeys(node)) {
        let v: unknown;
        try {
          ({ [key]: v } = node as never);
        } catch {
          continue;
        }
        if (v && typeof v === "object") queue.push(v);
      }
    }
    return null;
  })();

  void Effect.runPromise(
    Effect.logError("route error").pipe(
      Effect.annotateLogs({ tag: tag ?? "unknown" }),
      Effect.provide(loggerLayer),
    ),
  );

  switch (tag) {
    case "AgeRestrictionError":
      return {
        status: 422,
        body: { error: "age_restricted", message: "You must be 13 or older to create an account" },
      };
    case "ValidationError":
      return { status: 400, body: { error: "invalid_request" } };
    case "AuthError":
      return { status: 400, body: { error: "invalid_request" } };
    case "ProfileLimitError":
      return { status: 400, body: { error: "profile_limit_reached" } };
    case "DatabaseError":
      return { status: 500, body: { error: "internal_error" } };
    case "CoordinationError":
      return { status: 503, body: { error: "temporarily_unavailable" } };
    case "DeletionRecordWriteError":
      return { status: 503, body: { error: "temporarily_unavailable" } };
    case "DeletionRecordRefused":
      return { status: 500, body: { error: "internal_error" } };
    default:
      return { status: 400, body: { error: "invalid_request" } };
  }
}
