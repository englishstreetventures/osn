const GENERIC_MESSAGE = "Request failed";

interface TaggedServiceError extends Error {
  readonly _tag: string;
}

function isTaggedServiceError(value: unknown): value is TaggedServiceError {
  return (
    value instanceof Error &&
    "_tag" in value &&
    typeof value._tag === "string" &&
    typeof value.message === "string"
  );
}

function taggedFailure(e: unknown): TaggedServiceError | null {
  return isTaggedServiceError(e) ? e : null;
}

/**
 * Build a `safeError` that surfaces only the message of allow-listed tagged
 * service errors.
 *
 * Takes `unknown` and is total, so it is equally safe on a value thrown outside
 * an effect — but the containment it is part of is only whole when the effect
 * was run through `makeAppRunner`'s `run`. Reaching for a raw
 * `runtime.runPromise` and passing its rejection here re-opens the defect hole
 * described above.
 */
export function makeSafeError(allowedTags: readonly string[]): (e: unknown) => string {
  const tags = new Set(allowedTags);
  return (e: unknown): string => {
    const failure = taggedFailure(e);
    return failure && tags.has(failure._tag) ? failure.message : GENERIC_MESSAGE;
  };
}
