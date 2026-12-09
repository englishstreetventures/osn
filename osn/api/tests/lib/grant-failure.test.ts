import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";

import { ROTATION_RACE_MESSAGE, sessionStatusUnknown } from "../../src/lib/grant-failure";
import { makeAppRunner } from "../../src/lib/route-runtime";
import { AuthError, DatabaseError } from "../../src/services/auth/errors";

const { run } = makeAppRunner(undefined, Layer.empty);

async function asRouteCatches(error: unknown): Promise<unknown> {
  try {
    await run(Effect.fail(error) as Effect.Effect<never, unknown>);
  } catch (e) {
    return e;
  }
  throw new Error("expected the effect to fail");
}

async function asRouteCatchesDefect(error: unknown): Promise<unknown> {
  try {
    await run(Effect.die(error));
  } catch (e) {
    return e;
  }
  throw new Error("expected the effect to die");
}

describe("sessionStatusUnknown", () => {
  it("keeps the marker when the DB failed", async () => {
    expect(sessionStatusUnknown(await asRouteCatches(new DatabaseError({ cause: "down" })))).toBe(
      true,
    );
  });

  it("keeps the marker on the benign concurrent-rotation race", async () => {
    const failure = await asRouteCatches(new AuthError({ message: ROTATION_RACE_MESSAGE }));

    expect(sessionStatusUnknown(failure)).toBe(true);
  });

  it("retracts the marker when the token genuinely did not verify", async () => {
    const failure = await asRouteCatches(new AuthError({ message: "Invalid or expired session" }));

    expect(sessionStatusUnknown(failure)).toBe(false);
  });

  it("retracts on an unrecognised failure", async () => {
    expect(sessionStatusUnknown(await asRouteCatches(new Error("boom")))).toBe(false);
    expect(sessionStatusUnknown("not an error at all")).toBe(false);
  });

  it("reads a bare tagged error too, not only one that came through the runner", async () => {
    expect(sessionStatusUnknown(new DatabaseError({ cause: "down" }))).toBe(true);
    expect(sessionStatusUnknown(new AuthError({ message: ROTATION_RACE_MESSAGE }))).toBe(true);
    expect(sessionStatusUnknown(new AuthError({ message: "Invalid or expired session" }))).toBe(
      false,
    );
  });

  describe("a DEFECT is not evidence, whatever tag it carries", () => {
    it("a died DatabaseError does not keep the marker", async () => {
      expect(
        sessionStatusUnknown(await asRouteCatchesDefect(new DatabaseError({ cause: "down" }))),
      ).toBe(false);
    });

    it("a died rotation-race AuthError does not keep the marker", async () => {
      expect(
        sessionStatusUnknown(
          await asRouteCatchesDefect(new AuthError({ message: ROTATION_RACE_MESSAGE })),
        ),
      ).toBe(false);
    });

    it("but the SAME errors raised as typed failures still keep it", async () => {
      expect(sessionStatusUnknown(await asRouteCatches(new DatabaseError({ cause: "down" })))).toBe(
        true,
      );
      expect(
        sessionStatusUnknown(
          await asRouteCatches(new AuthError({ message: ROTATION_RACE_MESSAGE })),
        ),
      ).toBe(true);
    });
  });
});
