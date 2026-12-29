import { describe, expect, it } from "bun:test";

import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import type { AiBinding } from "../../src/lib/ai-worker";
import { CIRE_METRICS } from "../../src/metrics";
import { runCire } from "../../src/observability";
import { type AiRefused, createAiClient } from "../../src/services/ai";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { counterValue } from "../test-helpers/metrics-harness";

const ASK = {
  profile: "usr_asks",
  group: "wed_asked",
  feature: "probe",
  input: { text: "Private words" },
  asked: true,
};
const WHO = { profile: "usr_asks", group: "wed_asked", feature: "probe", asked: false };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Method = "run" | "whoPays";

function worker(answer: () => unknown) {
  const calls: { method: Method; input: unknown }[] = [];
  const asked = (method: Method) => async (input: unknown) => {
    calls.push({ method, input });
    return answer();
  };
  const binding = { run: asked("run"), whoPays: asked("whoPays") } as unknown as AiBinding;
  return { binding, calls };
}

const call = (method: Method, binding: AiBinding | null, timeoutMs?: number) => {
  const client = createAiClient(binding, timeoutMs);
  const asked: Effect.Effect<unknown, AiRefused> =
    method === "run" ? client.run(ASK) : client.whoPays(WHO);
  return runCire(
    asked.pipe(
      Effect.match({
        onFailure: ({ _tag, reason, callId }) => ({ _tag, reason, callId }),
        onSuccess: (answered) => ({ answered }),
      }),
    ),
  );
};

const refusedWith = (method: Method, reason: AiRefused["reason"]) => ({
  _tag: "AiRefused" as const,
  reason,
  callId: method === "run" ? expect.stringMatching(UUID) : null,
});

const flushed = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

const outcomes = (method: Method, outcome: string) =>
  counterValue(CIRE_METRICS.aiCalls, { method, outcome });

describe("createAiClient", () => {
  it("runs a feature under a call id it makes, a new one each time, and answers it with the output", async () => {
    const ai = worker(() => ({ ok: true, output: { reply: "Hello." }, paidBy: "own" }));
    const before = await outcomes("run", "ok");
    const client = createAiClient(ai.binding);
    const first = await runCire(client.run(ASK));
    const second = await runCire(client.run(ASK));
    expect(first).toEqual({
      callId: expect.stringMatching(UUID),
      output: { reply: "Hello." },
      paidBy: "own",
    });
    expect(second.callId).not.toBe(first.callId);
    expect(ai.calls).toEqual(
      [first, second].map(({ callId }) => ({ method: "run", input: { ...ASK, callId } })),
    );
    expect(await outcomes("run", "ok")).toBe(before + 2);
  });

  it.each(["included", "own", "shared"] as const)("answers that %s would pay", async (paidBy) => {
    const ai = worker(() => ({ ok: true, paidBy }));
    const before = await outcomes("whoPays", "ok");
    expect(await runCire(createAiClient(ai.binding).whoPays(WHO))).toEqual({ paidBy });
    expect(ai.calls).toEqual([{ method: "whoPays", input: WHO }]);
    expect(await outcomes("whoPays", "ok")).toBe(before + 1);
  });

  it.each(["run", "whoPays"] as const)(
    "%s fails with each reason the Worker may give, and logs nothing for it",
    async (method) => {
      for (const reason of [
        "no_payer",
        "limit_reached",
        "too_large",
        "rate_limited",
        "ai_off",
        "duplicate",
        "declined",
        "unavailable",
        "bad_request",
      ] as const) {
        const ai = worker(() => ({ ok: false, error: reason }));
        // oxlint-disable-next-line no-await-in-loop -- one counter, read before and after
        const before = await outcomes(method, reason);
        // oxlint-disable-next-line no-await-in-loop -- as above
        const logs = await captureLogs(async () => {
          expect(await call(method, ai.binding)).toEqual(refusedWith(method, reason));
        });
        expect(logs).toBe("");
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await outcomes(method, reason)).toBe(before + 1);
      }
    },
  );

  const nobody: readonly [string, () => AiBinding | null, string][] = [
    ["no Worker is bound", () => null, "not_bound"],
    [
      "the Worker throws",
      () =>
        worker(() => {
          throw new Error("usr_asks said Private words");
        }).binding,
      "threw",
    ],
    ["the Worker never answers", () => worker(() => new Promise(() => {})).binding, "timed_out"],
    [
      "the Worker answers nothing",
      () => worker(() => undefined).binding,
      "answer_outside_contract",
    ],
    [
      "the Worker names a payer nobody knows",
      () => worker(() => ({ ok: true, output: {}, paidBy: "nobody" })).binding,
      "answer_outside_contract",
    ],
    [
      "the Worker refuses in words of its own",
      () => worker(() => ({ ok: false, error: "usr_asks is out of money" })).binding,
      "answer_outside_contract",
    ],
  ];

  it.each(
    nobody.flatMap(([what, binding, reason]) =>
      (["run", "whoPays"] as const).map((method) => [what, method, binding, reason] as const),
    ),
  )(
    "when %s, %s is unavailable, and logs why with no id and no text",
    async (_what, method, binding, reason) => {
      const before = await outcomes(method, "unavailable");
      const logs = await captureLogs(async () => {
        expect(await call(method, binding(), 20)).toEqual(refusedWith(method, "unavailable"));
      });
      expect(await outcomes(method, "unavailable")).toBe(before + 1);
      expect(logs).toContain("ERROR");
      expect(logs).toContain("Musubi AI call failed");
      expect(logs).toContain(`{"method":"${method}","reason":"${reason}"}`);
      for (const kept of ["usr_asks", "wed_asked", "Private words"])
        expect(logs).not.toContain(kept);
    },
  );

  it("fails a run that got no answer with the id it sent, and puts that id in no log and no span", async () => {
    const ai = worker(() => new Promise(() => {}));
    let refused: unknown;
    let spans: unknown;
    const logs = await captureLogs(async () => {
      spans = await captureSpans(async () => {
        refused = await call("run", ai.binding, 20);
      });
    });
    const [{ input }] = ai.calls as unknown as [{ input: { callId: string } }];
    expect(refused).toEqual({ _tag: "AiRefused", reason: "unavailable", callId: input.callId });
    expect(logs).toContain("timed_out");
    expect(logs + JSON.stringify(spans)).not.toContain(input.callId);
  });

  it.each(["run", "whoPays"] as const)(
    "with no limit passed in, %s waits past the 25 seconds the Worker gives the model and gives up at 30",
    async (method) => {
      await captureLogs(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            const asked = yield* Deferred.make<void>();
            const ai = worker(() => {
              Deferred.doneUnsafe(asked, Effect.void);
              return new Promise(() => {});
            });
            const client = createAiClient(ai.binding);
            const answer: Effect.Effect<unknown, AiRefused> =
              method === "run" ? client.run(ASK) : client.whoPays(WHO);
            const waiting = yield* Effect.forkChild(Effect.flip(answer));
            yield* Deferred.await(asked);

            yield* TestClock.adjust("29999 millis");
            yield* flushed;
            expect(waiting.pollUnsafe()).toBeUndefined();

            yield* TestClock.adjust("1 millis");
            yield* flushed;
            expect(waiting.pollUnsafe()).toBeDefined();
            expect((yield* Fiber.join(waiting)).reason).toBe("unavailable");
          }).pipe(Effect.provide(TestClock.layer())),
        ),
      );
    },
  );

  it("opens cire.ai.run with the outcome and no id, group or text", async () => {
    const spans = await captureSpans(() =>
      call("run", worker(() => ({ ok: false, error: "no_payer" })).binding),
    );
    const span = spans.find(({ name }) => name === "cire.ai.run");
    expect(span?.attributes).toMatchObject({ feature: "probe", outcome: "no_payer" });
    const text = JSON.stringify(spans);
    for (const kept of ["usr_asks", "wed_asked", "Private words"]) expect(text).not.toContain(kept);
  });
});
