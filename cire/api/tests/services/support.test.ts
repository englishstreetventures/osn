import { describe, expect, it } from "bun:test";

import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { SupportBinding } from "../../src/lib/support-worker";
import { beginTicket, createSupportClient } from "../../src/services/support";
import { recordStatements } from "../test-helpers";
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
  [
    "openSignedOut",
    10_000,
    (client) =>
      client.openSignedOut({
        sendKey: "key",
        sender: "guest",
        text: "Help",
        about: { page: "invite" },
        replyTo: "guest@example.test",
      }),
  ],
  ["status", 2_000, (client) => client.status()],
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

describe("the check before a ticket is opened", () => {
  it.each([
    ["nothing", {}],
    ["a wedding", { weddingId: "wed_asked" }],
    ["an organisation's listing", { orgId: "org_asked" }],
  ])("is one statement that reads no table whole, for a ticket about %s", async (_, about) => {
    const db = createDb(":memory:");
    const statements = recordStatements(db);
    const refused = await Effect.runPromise(
      beginTicket({ sessionId: "oss_none", ...about }).pipe(
        Effect.flip,
        Effect.provideService(DbService, db),
      ),
    );
    expect(refused.reason).toBe("signed_out");
    expect(statements).toHaveLength(1);
    const { sql, params } = statements[0]!;
    const plan = (
      db.$client.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as {
        detail: string;
      }[]
    ).map(({ detail }) => detail);
    expect(plan.filter((step) => step.startsWith("SEARCH")).length).toBeGreaterThan(1);
    expect(plan.filter((step) => step.includes("SCAN"))).toEqual([]);
  });
});

const TICKET = {
  id: "ticket_1",
  reference: "CS-222222",
  sender: "host",
  status: "new",
  about: { page: "guests" },
  createdAt: 1,
  lastMessageAt: 1,
};
const DONE = {
  ok: true,
  count: 0,
  id: "ticket_1",
  reference: "CS-222222",
  tickets: [],
  ticket: TICKET,
  messages: [],
  signedOutFull: false,
};
const OPERATIONS: Readonly<Record<string, string>> = {
  writeAgain: "write_again",
  openSignedOut: "open_signed_out",
};

describe("what a call to the Musubi support Worker logs", () => {
  it.each(CALLS)(
    "%s: nothing for an answer or a refusal of the Worker's, and one error for a call that got no answer",
    async (method, _limitMs, call) => {
      const logged = (answer: () => unknown) => {
        const binding = { [method]: async () => answer() } as unknown as SupportBinding;
        return captureLogs(() =>
          Effect.runPromise(call(createSupportClient(binding)).pipe(Effect.result)),
        );
      };
      for (const answer of [
        DONE,
        { ok: false, error: "not_found" },
        { ok: false, error: "unavailable" },
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one capture at a time
        expect([answer, await logged(() => answer)]).toEqual([answer, ""]);
      }
      const operation = OPERATIONS[method] ?? method;
      const failed = await logged(() => ({ ok: "yes" }));
      expect(failed.match(/ERROR/g)).toHaveLength(1);
      expect(failed).toContain("Musubi support call failed");
      expect(failed).toContain(`{"operation":"${operation}","reason":"answer_outside_contract"}`);
    },
  );
});
