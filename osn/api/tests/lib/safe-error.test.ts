import { Data, Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";

import { makeAppRunner } from "../../src/lib/route-runtime";
import { makeSafeError } from "../../src/lib/safe-error";

class GraphError extends Data.TaggedError("GraphError")<{ readonly message: string }> {}
class DatabaseError extends Data.TaggedError("DatabaseError")<{ readonly cause: unknown }> {}

const safeError = makeSafeError(["GraphError", "NotFoundError"]);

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

describe("makeSafeError", () => {
  it("surfaces an allow-listed tagged error thrown directly", () => {
    expect(safeError(new GraphError({ message: "Cannot connect to yourself" }))).toBe(
      "Cannot connect to yourself",
    );
  });

  it("surfaces an allow-listed tagged error raised as a typed failure", async () => {
    const e = await rejectionOf(
      Effect.fail(new GraphError({ message: "Connection already exists" })),
    );
    expect(safeError(e)).toBe("Connection already exists");
  });

  it("collapses non-allow-listed tagged errors to the generic message", async () => {
    const e = await rejectionOf(
      Effect.fail(new DatabaseError({ cause: new Error("SQLITE_CONSTRAINT: unique index") })),
    );
    expect(safeError(e)).toBe("Request failed");
  });

  it("collapses defects (thrown non-failures) to the generic message", async () => {
    const e = await rejectionOf(Effect.die(new Error("boom: internal detail")));
    expect(safeError(e)).toBe("Request failed");
  });

  it("collapses arbitrary values to the generic message", () => {
    expect(safeError(undefined)).toBe("Request failed");
    expect(safeError("string error")).toBe("Request failed");
    expect(safeError(new Error("plain error"))).toBe("Request failed");
  });

  describe("a DEFECT carrying an allow-listed tag never reaches the allowlist", () => {
    const secret = "SECRET internal invariant: shard 7 lock table corrupt";

    it("Effect.die", async () => {
      const e = await rejectionOf(Effect.die(new GraphError({ message: secret })));
      expect(safeError(e)).toBe("Request failed");
      expect(safeError(e)).not.toContain("SECRET");
    });

    it("Effect.orDie over a typed failure (the pattern in routes/graph.ts)", async () => {
      const e = await rejectionOf(Effect.orDie(Effect.fail(new GraphError({ message: secret }))));
      expect(safeError(e)).toBe("Request failed");
      expect(safeError(e)).not.toContain("SECRET");
    });

    it("a bare throw inside Effect.sync", async () => {
      const e = await rejectionOf(
        Effect.sync((): never => {
          throw new GraphError({ message: secret });
        }),
      );
      expect(safeError(e)).toBe("Request failed");
      expect(safeError(e)).not.toContain("SECRET");
    });

    it("but the SAME class raised as a typed failure still surfaces its message", async () => {
      const e = await rejectionOf(Effect.fail(new GraphError({ message: "Already connected" })));
      expect(safeError(e)).toBe("Already connected");
    });
  });
});
