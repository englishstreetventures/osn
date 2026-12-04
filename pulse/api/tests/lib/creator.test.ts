import { it, expect } from "@effect/vitest";
import type { Claims } from "@shared/osn-auth-client/verify";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

vi.mock("../../src/services/graphBridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/services/graphBridge")>()),
  getProfileDisplays: vi.fn(),
}));

import { creatorFor } from "../../src/lib/creator";
import { getProfileDisplays } from "../../src/services/graphBridge";

const claims: Claims = {
  profileId: "usr_alice",
  email: "alice@example.com",
  handle: "alice",
  displayName: null,
};

it.effect("waits one second for OSN, then aborts the lookup and records the claims' name", () =>
  Effect.gen(function* () {
    let signal: AbortSignal | undefined;
    vi.mocked(getProfileDisplays).mockReturnValue(
      Effect.promise((s) => {
        signal = s;
        return new Promise<never>(() => {});
      }),
    );
    const resolving = yield* Effect.forkChild(creatorFor(claims));
    yield* TestClock.withLive(Effect.sleep("20 millis"));
    yield* TestClock.adjust("999 millis");
    expect(resolving.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust("1 millis");
    const creator = yield* TestClock.withLive(
      Fiber.join(resolving).pipe(Effect.timeout("1 second")),
    );
    expect(creator).toEqual({
      createdByProfileId: "usr_alice",
      createdByName: "@alice",
      createdByAvatar: null,
    });
    expect(signal?.aborted).toBe(true);
  }).pipe(Effect.provide(TestClock.layer())),
);

it.effect("records @handle as OSN has it when the profile has no display name", () =>
  Effect.gen(function* () {
    vi.mocked(getProfileDisplays).mockReturnValue(
      Effect.succeed(
        new Map([
          ["usr_alice", { id: "usr_alice", handle: "alice2", displayName: null, avatarUrl: null }],
        ]),
      ),
    );
    const creator = yield* creatorFor({ ...claims, displayName: "Alice From The Token" });
    expect(creator.createdByName).toBe("@alice2");
  }),
);
