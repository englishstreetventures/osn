import { Effect, Logger } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";
import * as metrics from "../../src/metrics";
import { endAppSessions, type DeletionAppsConfig } from "../../src/services/deletion-apps";
import { createTestLayer } from "../helpers/db";
import { realTick, settleOnFakeClock } from "../helpers/fake-clock";

const DEPLOYED: DeletionAppsConfig = {
  local: false,
  urls: { pulse: "https://pulse-api.test" },
  absent: new Set(["zap", "cire"]),
  arc: { kidSecret: "k".repeat(32) },
  previewTimeoutMs: 8_000,
  fanoutTimeoutMs: 10_000,
};

const WAIT_FOR_STEP_MS = 50;

describe("endAppSessions when an app does not answer well", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    _resetOutboundKeyForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const ids = ["usr_1", "usr_2"];

  function start(
    respond: (signal: AbortSignal | null | undefined) => Promise<Response>,
    {
      config = DEPLOYED,
      read = Effect.succeed(ids),
    }: {
      config?: DeletionAppsConfig;
      read?: Effect.Effect<ReadonlyArray<string>, unknown>;
    } = {},
  ) {
    const bodies: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return respond(init?.signal);
    });
    const counted = vi.spyOn(metrics, "metricAppSessionRevocation");
    const logs: { level: string; annotations: Record<string, unknown> }[] = [];
    const state = { reads: 0 };
    const done = Effect.runPromise(
      endAppSessions(
        config,
        Effect.suspend(() => {
          state.reads += 1;
          return read;
        }),
        "sign_out_everywhere",
      ).pipe(
        Effect.provide(createTestLayer()),
        Effect.provide(
          Logger.layer([
            Logger.map(Logger.formatStructured, (line) => {
              logs.push(line);
            }),
          ]),
        ),
      ),
    );
    return { bodies, counted, logs, state, done };
  }

  const timedOut = async (): Promise<Response> => {
    throw new DOMException("timed out", "TimeoutError");
  };

  const untilCutOff = (signal: AbortSignal | null | undefined) =>
    new Promise<Response>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    });

  it.each([
    ["answers 500", async () => Response.json({}, { status: 500 })],
    ["answers 503", async () => Response.json({}, { status: 503 })],
    [
      "cannot be reached",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    ["does not answer in time", timedOut],
  ] as const)(
    "asks again with the ids it has read, and logs nothing, when Pulse %s once",
    async (_, fail) => {
      const answers = [fail, async () => Response.json({ revoked: 1 })];
      const run = start(() => answers.shift()!());

      await settleOnFakeClock([run.done]);

      expect(run.bodies).toEqual([{ profileIds: ids }, { profileIds: ids }]);
      expect(run.state.reads).toBe(1);
      expect(run.counted.mock.calls).toEqual([["pulse", "sign_out_everywhere", "ok"]]);
      expect(run.logs).toEqual([]);
    },
  );

  it.each([400, 403])("does not ask again when Pulse answers %i", async (status) => {
    const run = start(async () => Response.json({ error: "refused" }, { status }));

    await settleOnFakeClock([run.done]);

    expect(run.bodies).toHaveLength(1);
    expect(run.counted.mock.calls).toEqual([["pulse", "sign_out_everywhere", "error"]]);
    expect(run.logs.map((l) => l.annotations)).toEqual([
      expect.objectContaining({ app: "pulse", trigger: "sign_out_everywhere" }),
    ]);
  });

  it("asks three times when Pulse answers 401, which it also does when it could not fetch the key", async () => {
    const run = start(async () => Response.json({ error: "Unauthorized" }, { status: 401 }));

    await settleOnFakeClock([run.done]);

    expect(run.bodies).toHaveLength(3);
    expect(run.counted.mock.calls).toEqual([["pulse", "sign_out_everywhere", "error"]]);
    expect(run.logs).toHaveLength(1);
  });

  it("asks three times and counts one timeout when Pulse never answers in time", async () => {
    const run = start(untilCutOff, { config: { ...DEPLOYED, fanoutTimeoutMs: 2 } });

    await settleOnFakeClock([run.done]);

    expect(run.bodies).toHaveLength(3);
    expect(run.counted.mock.calls).toEqual([["pulse", "sign_out_everywhere", "timeout"]]);
    expect(run.logs).toHaveLength(1);
  });

  it.each([
    ["the ids never come", { read: Effect.never }, 0],
    ["Pulse neither answers nor lets the call end", {}, 1],
  ] as const)("gives up 25 seconds after it began when %s", async (_, given, asked) => {
    const run = start(() => new Promise<Response>(() => {}), given);
    while (run.state.reads + run.bodies.length < 1 + asked) {
      // oxlint-disable-next-line no-await-in-loop -- `vi.waitFor` moves the fake clock a step on each look
      await realTick();
    }
    await vi.waitFor(() => expect(run.state.reads + run.bodies.length).toBe(1 + asked));

    await vi.advanceTimersByTimeAsync(24_999 - WAIT_FOR_STEP_MS);
    expect(run.counted.mock.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await run.done;

    expect(run.bodies).toHaveLength(asked);
    expect(run.counted.mock.calls).toEqual([["pulse", "sign_out_everywhere", "timeout"]]);
    expect(run.logs).toHaveLength(1);
  });

  it("reads the ids three times, asks nothing, and logs no id when the read keeps failing", async () => {
    const run = start(async () => Response.json({ revoked: 0 }), {
      read: Effect.fail(new Error("no such account: acc_secret")),
    });

    await settleOnFakeClock([run.done]);

    expect(run.state.reads).toBe(3);
    expect(run.bodies).toEqual([]);
    expect(run.counted.mock.calls).toEqual([["pulse", "sign_out_everywhere", "error"]]);
    expect(run.logs).toHaveLength(1);
    expect(JSON.stringify(run.logs)).not.toContain("acc_secret");
  });

  it.each([
    [
      "the tier declares the app absent",
      { ...DEPLOYED, urls: {}, absent: new Set(["pulse", "zap", "cire"] as const) },
    ],
    ["a local run gives it no URL", { ...DEPLOYED, local: true, urls: {} }],
  ])("reads, asks, counts and logs nothing when %s", async (_, config) => {
    const run = start(async () => Response.json({ revoked: 0 }), { config });

    await settleOnFakeClock([run.done]);

    expect(run.state.reads).toBe(0);
    expect(run.bodies).toEqual([]);
    expect(run.counted.mock.calls).toEqual([]);
    expect(run.logs).toEqual([]);
  });

  it("logs and counts an error when a deployed tier gives the app no URL", async () => {
    const run = start(async () => Response.json({ revoked: 0 }), {
      config: { ...DEPLOYED, urls: {} },
    });

    await settleOnFakeClock([run.done]);

    expect(run.bodies).toEqual([]);
    expect(run.counted.mock.calls).toEqual([["pulse", "sign_out_everywhere", "error"]]);
    expect(run.logs).toEqual([
      expect.objectContaining({
        level: expect.stringMatching(/^error$/i),
        annotations: expect.objectContaining({ app: "pulse" }),
      }),
    ]);
  });
});
