import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { AuthExpiredError, isAuthExpiredError, TokenRefreshError } from "../src/errors";

describe("isAuthExpiredError", () => {
  it("accepts a structurally-equal error from another copy of the package", () => {
    expect(isAuthExpiredError({ _tag: "AuthExpiredError" })).toBe(true);
  });

  it("accepts the error as it escapes an Effect", async () => {
    const escaped = await Effect.runPromise(Effect.fail(new AuthExpiredError({}))).then(
      () => null,
      (err: unknown) => err,
    );
    expect(escaped).toBeInstanceOf(AuthExpiredError);
    expect(isAuthExpiredError(escaped)).toBe(true);
  });

  it("still accepts a v3 FiberFailure printout", () => {
    expect(
      isAuthExpiredError({
        toString: () => "(FiberFailure) AuthExpiredError: Your session has expired.",
      }),
    ).toBe(true);
  });

  it("rejects a sibling client error", () => {
    expect(isAuthExpiredError(new TokenRefreshError({ cause: "boom" }))).toBe(false);
  });

  it("rejects an error that merely quotes the tag in its message", () => {
    expect(isAuthExpiredError(new Error("ApiError: AuthExpiredError"))).toBe(false);
    expect(isAuthExpiredError("the server said AuthExpiredError")).toBe(false);
    expect(isAuthExpiredError({ error: "AuthExpiredError" })).toBe(false);
  });

  it("returns false rather than throwing on values with no string form", () => {
    expect(isAuthExpiredError(Object.create(null))).toBe(false);
    expect(isAuthExpiredError(null)).toBe(false);
    expect(isAuthExpiredError(undefined)).toBe(false);
  });
});
