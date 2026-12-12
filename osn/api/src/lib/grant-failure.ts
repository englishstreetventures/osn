interface TaggedServiceError extends Error {
  readonly _tag: string;
}

function isTaggedServiceError(value: unknown): value is TaggedServiceError {
  return value instanceof Error && "_tag" in value && typeof value._tag === "string";
}

function taggedFailure(e: unknown): TaggedServiceError | null {
  return isTaggedServiceError(e) ? e : null;
}

/**
 * True when the failure leaves the session cookie's status unknown, so the
 * marker must be left standing.
 *
 * Defaults to `false` — an unrecognised failure retracts. That is the safer
 * default for a cache: a wrongly-retracted marker costs one sign-in and heals
 * on the next successful ceremony, while a wrongly-kept marker re-arms a
 * pointless grant on every page load, which is the cost this branch removes.
 */
export function sessionStatusUnknown(e: unknown): boolean {
  const failure = taggedFailure(e);
  if (!failure) return false;
  if (failure._tag === "DatabaseError") return true;
  if (failure._tag === "AuthError") return failure.message === ROTATION_RACE_MESSAGE;
  return false;
}

/**
 * The CAS-lost failure message, shared with `refreshTokens` so the two cannot
 * drift apart. Matching on a message is not lovely, but `AuthError` carries no
 * other discriminator and widening its shape would touch every auth route;
 * the constant plus this comment is the cheaper guarantee.
 */
export const ROTATION_RACE_MESSAGE = "Session rotated by a concurrent grant";

/**
 * Safe fixed wire message for a failed `POST /token` grant. Never echoes raw
 * error text, while preserving the two static prefixes `@osn/client` uses to
 * recognise a transient database error or concurrent-rotation race.
 */
export function publicGrantErrorMessage(e: unknown): string {
  const failure = taggedFailure(e);
  if (failure?._tag === "DatabaseError") return "DatabaseError";
  if (failure?._tag === "AuthError" && failure.message === ROTATION_RACE_MESSAGE) {
    return `AuthError: ${ROTATION_RACE_MESSAGE}`;
  }
  return "AuthError: Invalid or expired session";
}
