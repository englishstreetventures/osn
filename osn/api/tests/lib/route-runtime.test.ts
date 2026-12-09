import { Db } from "@osn/db/service";
import { Effect, Layer, ManagedRuntime } from "effect";
import { describe, it, expect } from "vitest";

import { makeAppRunner } from "../../src/lib/route-runtime";
import { createTestLayer } from "../helpers/db";

describe("makeAppRunner", () => {
  const touchesDb = Effect.gen(function* () {
    const { db } = yield* Db;
    return typeof db;
  });

  describe("fallback path (no injected runtime)", () => {
    it("builds the layer ONCE and reuses it across run calls", async () => {
      let builds = 0;
      const countingLayer = Layer.effect(
        Db,
        Effect.sync(() => {
          builds++;
          return { db: {} as never };
        }),
      );

      const { runtime, run } = makeAppRunner(undefined, countingLayer);
      expect(runtime).toBeDefined();

      await expect(run(touchesDb)).resolves.toBe("object");
      await expect(run(touchesDb)).resolves.toBe("object");
      await expect(run(touchesDb)).resolves.toBe("object");

      expect(builds).toBe(1);
      await runtime.dispose();
    });
  });

  describe("injected path (shared runtime supplied)", () => {
    it("returns the injected runtime verbatim and runs effects through it", async () => {
      const injected = ManagedRuntime.make(createTestLayer());
      const { runtime, run } = makeAppRunner(injected, createTestLayer());

      expect(runtime).toBe(injected);
      await expect(run(touchesDb)).resolves.toBe("object");
      await injected.dispose();
    });
  });
});
