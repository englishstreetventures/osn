import { DeletionRecordRefused, DeletionRecordWriteError } from "@shared/db-utils/deletion-records";
import { Data, Effect, Layer } from "effect";
import { describe, it, expect } from "vitest";

import { publicError } from "../../src/lib/public-error";
import { makeAppRunner } from "../../src/lib/route-runtime";
import { CoordinationError } from "../../src/services/auth/errors";

describe("publicError", () => {
  it("answers a coordination-store failure with a 503 naming nothing", () => {
    const err = new CoordinationError({ store: "email_link", op: "set" });
    expect(publicError(err)).toEqual({
      status: 503,
      body: { error: "temporarily_unavailable" },
    });
  });

  it("answers a deletion record the store could not write with 503, and one it refused with 500", () => {
    expect(
      publicError(new DeletionRecordWriteError({ kind: "profile_deleted", reason: "failed" })),
    ).toEqual({ status: 503, body: { error: "temporarily_unavailable" } });
    expect(publicError(new DeletionRecordRefused({ kind: "profile_deleted" }))).toEqual({
      status: 500,
      body: { error: "internal_error" },
    });
  });

  it("maps a tagged error to its dedicated status", () => {
    const err = { _tag: "AgeRestrictionError" };
    expect(publicError(err)).toEqual({
      status: 422,
      body: { error: "age_restricted", message: "You must be 13 or older to create an account" },
    });
  });

  it("falls through to the generic default for an untagged error", () => {
    const err = new Error("boom");
    expect(publicError(err)).toEqual({ status: 400, body: { error: "invalid_request" } });
  });

  it("skips a throwing getter instead of propagating the throw", () => {
    const err = {
      _tag: "Fail",
      get poison(): never {
        throw new Error("do not read me");
      },
      error: { _tag: "DatabaseError" },
    };
    expect(() => publicError(err)).not.toThrow();
    expect(publicError(err)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("invokes an own accessor with `this` bound to the node it sits on", () => {
    const proto = { _inner: { _tag: "DatabaseError" } };
    const err = Object.create(proto) as object;
    Object.defineProperty(err, "cause", {
      enumerable: true,
      get(this: { _inner: unknown }) {
        return this._inner;
      },
    });
    expect(publicError(err)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("finds a tag stored under a symbol key", () => {
    const err = { [Symbol("Cause")]: { _tag: "DatabaseError" } };
    expect(publicError(err)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("finds a tag behind a NON-enumerable own key", () => {
    const err = new Error("opaque", { cause: { _tag: "DatabaseError" } });
    expect(publicError(err)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("steps over an Effect Cause tag and keeps descending", () => {
    const err = { [Symbol("Cause")]: { _tag: "Fail", error: { _tag: "DatabaseError" } } };
    expect(publicError(err)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("walks a null-prototype object without throwing", () => {
    const err = Object.assign(Object.create(null), { _tag: "DatabaseError" }) as {
      _tag: string;
    };
    expect(publicError(err)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("visits each node once, so self-references do not use up the walk", () => {
    const err: Record<string, unknown> = { note: "no tag here" };
    err.self = err;
    expect(publicError(err)).toEqual({ status: 400, body: { error: "invalid_request" } });

    let node: Record<string, unknown> = { _tag: "DatabaseError" };
    for (let level = 0; level < 5; level++) {
      const wrapper: Record<string, unknown> = { cause: node };
      for (let k = 0; k < 10; k++) wrapper[`self${k}`] = wrapper;
      node = wrapper;
    }
    expect(publicError(node)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("truncates past the 512-node budget instead of walking a large graph", () => {
    let node: Record<string, unknown> = { _tag: "DatabaseError" };
    for (let i = 0; i < 600; i++) node = { next: node };
    expect(publicError(node)).toEqual({ status: 400, body: { error: "invalid_request" } });
  });

  it("reaches a tagged error past a wide chain of primitive fields", () => {
    let node: Record<string, unknown> = { _tag: "DatabaseError" };
    for (let hop = 0; hop < 10; hop++) {
      const wide: Record<string, unknown> = { cause: node };
      for (let f = 0; f < 60; f++) wide[`field${f}`] = `value${f}`;
      node = wide;
    }
    expect(publicError(node)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it.each([["a string error"], [null]])(
    "falls through for a primitive %p without throwing",
    (e) => {
      expect(() => publicError(e)).not.toThrow();
      expect(publicError(e)).toEqual({ status: 400, body: { error: "invalid_request" } });
    },
  );
});

describe("publicError on what makeAppRunner's run rejects with", () => {
  class DatabaseError extends Data.TaggedError("DatabaseError")<{ readonly cause: unknown }> {}
  class GraphError extends Data.TaggedError("GraphError")<{ readonly message: string }> {}

  const SECRET = "SECRET internal invariant: shard 7 lock table corrupt";

  async function rejectionOf(effect: Effect.Effect<never, unknown>): Promise<unknown> {
    const { runtime, run } = makeAppRunner(undefined, Layer.empty);
    try {
      await run(effect);
    } catch (e) {
      return e;
    } finally {
      await runtime.dispose();
    }
    throw new Error("expected the effect to reject");
  }

  it("maps a typed DatabaseError failure to 500 internal_error", async () => {
    const e = await rejectionOf(Effect.fail(new DatabaseError({ cause: SECRET })));
    expect(publicError(e)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("maps a DIED DatabaseError to 500 internal_error too", async () => {
    const e = await rejectionOf(Effect.die(new DatabaseError({ cause: SECRET })));
    expect(publicError(e)).toEqual({ status: 500, body: { error: "internal_error" } });
  });

  it("never puts a defect's message on the wire", async () => {
    for (const eff of [
      Effect.die(new GraphError({ message: SECRET })),
      Effect.orDie(Effect.fail(new GraphError({ message: SECRET }))),
      Effect.die(new DatabaseError({ cause: SECRET })),
      Effect.fail(new GraphError({ message: SECRET })),
    ] as Effect.Effect<never, unknown>[]) {
      const body = JSON.stringify(publicError(await rejectionOf(eff)));
      expect(body).not.toContain("SECRET");
    }
  });

  it("falls through to the 400 default for an untagged defect", async () => {
    const e = await rejectionOf(Effect.die(new Error("boom")));
    expect(publicError(e)).toEqual({ status: 400, body: { error: "invalid_request" } });
  });
});
