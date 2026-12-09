import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  CurrentBackgroundSink,
  currentBackgroundSink,
  forkBackground,
  withBackgroundSink,
} from "../../src/lib/background";
import { makeAppRunner } from "../../src/lib/route-runtime";
import { createTestLayer } from "../helpers/db";

const runLikeARoute = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => {
  const sink = currentBackgroundSink();
  return Effect.runPromise(sink ? Effect.provideService(eff, CurrentBackgroundSink, sink) : eff);
};

describe("withBackgroundSink", () => {
  it("runs the handler untouched and collects nothing when there is no ExecutionContext", async () => {
    let ran = false;
    const result = await withBackgroundSink(undefined, async () => {
      ran = true;
      return "ok";
    });

    expect(ran).toBe(true);
    expect(result).toBe("ok");
  });

  it("hands every registered promise to waitUntil, after the handler resolves", async () => {
    const handed: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => handed.push(p) };

    let handedAtResponse = -1;
    const result = await withBackgroundSink(ctx, async () => {
      await runLikeARoute(forkBackground(Effect.void));
      await runLikeARoute(forkBackground(Effect.void));
      handedAtResponse = handed.length;
      return "done";
    });

    expect(result).toBe("done");
    expect(handedAtResponse).toBe(0);
    expect(handed).toHaveLength(2);
    await Promise.all(handed);
  });

  it("settles the promise even when the background effect fails", async () => {
    const handed: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => handed.push(p) };

    await withBackgroundSink(ctx, async () => {
      await runLikeARoute(forkBackground(Effect.fail("nope" as const)));
    });

    expect(handed).toHaveLength(1);
    await expect(Promise.all(handed)).resolves.toBeDefined();
  });

  it("is a no-op reference outside a request, so a service call still runs", async () => {
    const { promise: ran, resolve } = Promise.withResolvers<void>();
    await Effect.runPromise(forkBackground(Effect.sync(() => resolve())));
    await expect(ran).resolves.toBeUndefined();
  });

  it("is bridged by the real route runner, not only by this test's mirror", async () => {
    const handed: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => handed.push(p) };
    const { run } = makeAppRunner(undefined, createTestLayer());

    await withBackgroundSink(ctx, async () => {
      await run(forkBackground(Effect.void));
    });

    expect(handed).toHaveLength(1);
    await Promise.all(handed);
  });
});
