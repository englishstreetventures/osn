import { installWorkersTracing } from "@shared/observability/tracing";
import { afterEach, expect, test } from "vitest";

import { AiAccount, CireAi } from "../src/entry";

afterEach(() => installWorkersTracing(undefined));

const recording = () => {
  const opened: string[] = [];
  const pending: Promise<unknown>[] = [];
  const span = { isTraced: true, setAttribute: () => undefined, end: () => undefined };
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
    tracing: {
      startSpan: (name: string) => {
        opened.push(name);
        return span;
      },
    },
  } as unknown as ExecutionContext;
  return { ctx, opened, pending };
};

test("a call to either class sends its spans to the Workers tracer it was given", async () => {
  const cire = recording();
  const call = {
    callId: "call_1",
    profile: "profile_a",
    group: "group_a",
    feature: "probe",
    input: {},
    asked: true,
  };
  expect(await new CireAi(cire.ctx, {}).run(call)).toEqual({ ok: false, error: "ai_off" });
  expect(cire.opened).toEqual(["musubi_ai.run"]);
  expect(cire.pending).toHaveLength(1);

  const account = recording();
  expect(await new AiAccount(account.ctx, {}).health()).toEqual({
    ok: false,
    error: "unavailable",
  });
  expect(account.opened).toEqual(["musubi_ai.health"]);
  expect(cire.opened).toHaveLength(1);
});
