import { describe, expect, it } from "bun:test";

import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import type { SupportBinding } from "../../src/lib/support-worker";
import { createSupportClient } from "../../src/services/support";
import { captureLogs } from "../test-helpers/capture-logs";

type Client = ReturnType<typeof createSupportClient>;

const MINE = { profile: "usr_asks", ticket: "ticket_1" };
const ASKER = { profile: "usr_asks", sender: "host" } as const;

const CALLS: readonly [
  string,
  number,
  (client: Client) => Effect.Effect<unknown, { readonly reason: string }>,
][] = [
  ["unread", 2_000, (client) => client.unread(ASKER)],
  ["list", 10_000, (client) => client.list(ASKER)],
  [
    "open",
    10_000,
    (client) =>
      client.open({
        ...ASKER,
        sendKey: "key",
        text: "Help",
        about: { page: "guests" },
        begunAt: 1,
      }),
  ],
  ["read", 10_000, (client) => client.read(MINE)],
  ["writeAgain", 10_000, (client) => client.writeAgain({ ...MINE, sendKey: "key", text: "Help" })],
  ["close", 10_000, (client) => client.close(MINE)],
];

const flushed = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

describe("how long cire-api waits for the Musubi support Worker", () => {
  it.each(CALLS)("%s gives up at %d ms, and not before", async (method, limitMs, call) => {
    let reason = "";
    const logs = await captureLogs(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          const asked = yield* Deferred.make<void>();
          const binding = {
            [method]: () => {
              Deferred.doneUnsafe(asked, Effect.void);
              return new Promise(() => {});
            },
          } as unknown as SupportBinding;
          const waiting = yield* Effect.forkChild(Effect.flip(call(createSupportClient(binding))));
          yield* Deferred.await(asked);

          yield* TestClock.adjust(`${limitMs - 1} millis`);
          yield* flushed;
          expect(waiting.pollUnsafe()).toBeUndefined();

          yield* TestClock.adjust("1 millis");
          yield* flushed;
          expect(waiting.pollUnsafe()).toBeDefined();
          ({ reason } = yield* Fiber.join(waiting));
        }).pipe(Effect.provide(TestClock.layer())),
      ),
    );
    expect(reason).toBe("unavailable");
    expect(logs).toContain("timed_out");
  });
});
