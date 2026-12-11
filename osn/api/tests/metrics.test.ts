import { Data, Effect, Logger } from "effect";
import { describe, expect, it } from "vitest";

import { classifyError, OSN_METRICS, withOrgMemberOp } from "../src/metrics";

class RateLimited extends Data.TaggedError("RateLimited")<{ message?: string }> {}
class NotFoundError extends Data.TaggedError("NotFoundError")<{ message?: string }> {}
class ValidationError extends Data.TaggedError("ValidationError")<{ cause?: unknown }> {}
class EventNotFound extends Data.TaggedError("EventNotFound")<{ id: string }> {}
class RandomTag extends Data.TaggedError("SomeUnknownTag")<{ message: string }> {}
class AuthErrorLike extends Data.TaggedError("AuthError")<{
  message: string;
  metricResult?: string;
}> {}

describe("classifyError", () => {
  describe("effect tagged errors", () => {
    it.each([
      [new RateLimited({ message: "slow down" }), "rate_limited"],
      [new NotFoundError({ message: "missing" }), "not_found"],
      [new EventNotFound({ id: "evt_1" }), "not_found"],
      [new ValidationError({ cause: "bad shape" }), "validation_error"],
    ])("maps %o → %s", (err, expected) => {
      expect(classifyError(err)).toBe(expected);
    });
  });

  describe("plain Error messages", () => {
    it.each([
      [new Error("rate limit exceeded"), "rate_limited"],
      [new Error("user not found"), "not_found"],
      [new Error("no such row"), "not_found"],
      [new Error("forbidden"), "forbidden"],
      [new Error("not authorised"), "forbidden"],
      [new Error("unauthorised access"), "unauthorized"],
      [new Error("invalid input"), "validation_error"],
      [new Error("validation failed"), "validation_error"],
      [new Error("email must be lowercase"), "validation_error"],
      [new Error("already exists"), "conflict"],
      [new Error("conflict detected"), "conflict"],
      [new Error("handle taken"), "conflict"],
    ])("maps %o → %s", (err, expected) => {
      expect(classifyError(err)).toBe(expected);
    });
  });

  describe("metricResult override", () => {
    it("an explicit metricResult beats the message-keyword match", () => {
      const err = new AuthErrorLike({
        message: "Invalid or expired code",
        metricResult: "conflict",
      });
      expect(classifyError(err)).toBe("conflict");
    });

    it("falls through to message classification when metricResult is absent", () => {
      const err = new AuthErrorLike({ message: "Invalid or expired code" });
      expect(classifyError(err)).toBe("validation_error");
    });

    it("ignores metricResult on an error this repo did not tag", () => {
      const foreign = { _tag: "UpstreamFailure", message: "gateway blew up", metricResult: "ok" };
      expect(classifyError(foreign)).toBe("error");
      const untagged = { message: "gateway blew up", metricResult: "ok" };
      expect(classifyError(untagged)).toBe("error");
    });

    it("ignores a metricResult that is not a member of RESULT_VALUES", () => {
      const err = new AuthErrorLike({ message: "Invalid or expired code", metricResult: "banana" });
      expect(classifyError(err)).toBe("validation_error");
    });
  });

  describe("fallback", () => {
    it("returns 'error' for an unknown tag", () => {
      expect(classifyError(new RandomTag({ message: "eh" }))).toBe("error");
    });

    it("returns 'error' for an Error with no matching keyword", () => {
      expect(classifyError(new Error("something vaguely weird happened"))).toBe("error");
    });

    it("returns 'error' for non-object values", () => {
      expect(classifyError("a string")).toBe("error");
      expect(classifyError(42)).toBe("error");
      expect(classifyError(null)).toBe("error");
      expect(classifyError(undefined)).toBe("error");
    });

    it("returns 'error' for an empty object", () => {
      expect(classifyError({})).toBe("error");
    });
  });
});

describe("OSN_METRICS naming", () => {
  it("all names follow the osn.* lowercase dotted convention", () => {
    const nameRe = /^osn\.[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
    for (const name of Object.values(OSN_METRICS)) {
      expect(name, `${name} does not match ${nameRe}`).toMatch(nameRe);
    }
  });

  it("every metric name in OSN_METRICS is unique", () => {
    const values = Object.values(OSN_METRICS);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe("withOrgMemberOp", () => {
  class OrgError extends Data.TaggedError("OrgError")<{ message: string }> {}
  class DatabaseError extends Data.TaggedError("DatabaseError")<{ cause: unknown }> {}

  const errorLines = async (failure: unknown) => {
    const lines: { level: string; message: unknown }[] = [];
    await Effect.runPromise(
      Effect.fail(failure).pipe(
        withOrgMemberOp("invite"),
        Effect.ignore,
        Effect.provide(
          Logger.layer([
            Logger.map(Logger.formatStructured, (line) => {
              lines.push(line);
            }),
          ]),
        ),
      ),
    );
    return lines.filter((line) => line.level === "ERROR");
  };

  it("logs no error for a refusal the caller can act on", async () => {
    expect(await errorLines(new OrgError({ message: "Only admins can invite members" }))).toEqual(
      [],
    );
    expect(await errorLines(new NotFoundError({ message: "Invite not found" }))).toEqual([]);
  });

  it("logs a database failure at error, without its cause", async () => {
    const lines = await errorLines(new DatabaseError({ cause: "secret row text" }));
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toContain("secret row text");
  });
});
