import { expect, setDefaultTimeout, test } from "bun:test";

import type { RunInput } from "@musubi/ai/contract";
import type { AnyFeature, Feature } from "@musubi/ai/features";
import { hold, type HoldInput } from "@musubi/ai/ledger";
import { MUSUBI_AI_METRICS } from "@musubi/ai/metrics";
import { requestOf } from "@musubi/ai/provider";
import { askHeld } from "@musubi/ai/run";
import { createD1Db } from "@shared/db-utils";
import { Effect, Schema } from "effect";

import { TEST_KEY } from "../../src/runner";
import { captureLogs } from "./support/capture-logs";
import { effectHere, runHere } from "./support/in-process";
import { measuredD1 } from "./support/measured-d1";
import { counterGains } from "./support/metrics";
import {
  ANSWER,
  answered,
  COST,
  refused,
  scenario,
  TEXT,
  USAGE,
  type Scenario,
} from "./support/scenario";

setDefaultTimeout(120_000);

const MARKER = "ODD-MARKER";

const call = (callId: string, over: Partial<RunInput> = {}): RunInput => ({
  callId,
  profile: "profile_a",
  group: "group_a",
  feature: "probe",
  input: { text: TEXT },
  asked: true,
  ...over,
});

const givenIncluded = (s: Scenario, free = false) =>
  s.given(
    "included AI",
    s.cire.call("setIncluded", { group: "group_a", amount: 100_000, owner: "profile_owner", free }),
  );

const featureWith = <O>(output: Schema.Codec<O>): AnyFeature => {
  const feature: Feature<{ readonly text: string }, O> = {
    name: "probe",
    product: "cire",
    model: "claude-haiku-5-5",
    tiers: "dev-only",
    maxInputBytes: 2_000,
    maxOutputTokens: 1_024,
    effort: "low",
    system: "Answer the message in one short sentence.",
    input: Schema.Struct({ text: Schema.String }),
    output,
  };
  return feature;
};

test("an output check that throws is output that cannot be used: the call is charged its usage and its row closes", () =>
  scenario("provider: a check that throws", async (s) => {
    await givenIncluded(s, true);
    const feature = featureWith(
      Schema.Struct({
        reply: Schema.String.check(
          Schema.makeFilter((reply): undefined => {
            throw new Error(`${MARKER} ${reply}`);
          }),
        ),
      }),
    );
    const held: HoldInput = {
      product: "cire",
      callId: "call_1",
      attempt: "attempt_1",
      profile: "profile_a",
      group: "group_a",
      asked: true,
      feature: feature.name,
      model: feature.model,
      cost: 800,
      limits: { dailyCap: 5_000_000, freeDailyCap: 1_000_000, freeOwnerCap: 200_000 },
    };
    const db = createD1Db(s.ai.db);
    expect(await Effect.runPromise(hold(db, held))).toEqual({ ok: true, paidBy: "included" });

    s.provider.next(ANSWER);
    const request = requestOf(feature, { text: TEXT });
    const { answer, logs } = await captureLogs(() =>
      effectHere(s.ai, askHeld(db, TEST_KEY, { feature, request, held, paidBy: "included" })),
    );
    s.note("a call whose output check throws", answer);
    expect(answer).toEqual(refused("unavailable"));
    expect(await s.callRow("call_1")).toMatchObject({
      outcome: "unavailable",
      charged: COST,
      input_tokens: USAGE.input,
      output_tokens: USAGE.output,
    });
    expect(await s.totals()).toEqual({
      spent: COST,
      freeSpent: COST,
      freeUse: { profile_owner: COST },
    });
    expect(logs).toMatch(/\berror\b/i);
    expect(logs).toContain("the feature's output check threw");
    expect(logs).not.toContain("the provider's answer cannot be used");
    expect(logs).not.toContain(MARKER);
  }));

test("a named schema in a feature's output keeps its definition in the request", () =>
  scenario("provider: a named schema", async (s) => {
    const Colour = Schema.Literals(["red", "blue"]).annotate({ identifier: "Colour" });
    const feature = featureWith(Schema.Struct({ first: Colour, second: Colour }));
    const schema = requestOf(feature, { text: TEXT }).output_config?.format?.schema;
    s.note("the schema sent", schema);
    const written = JSON.stringify(schema);
    const named = [...written.matchAll(/"#\/\$defs\/(\w+)"/g)].map(([, name]) => name);
    expect(named).toEqual(["Colour", "Colour"]);
    expect(schema).toMatchObject({ $defs: { Colour: expect.any(Object) } });
    expect(written).toContain('"enum":["red","blue"]');
    const plain = requestOf(featureWith(Schema.Struct({ reply: Schema.String })), { text: TEXT });
    expect(plain.output_config?.format?.schema).not.toHaveProperty("$defs");
  }));

test("an error type or a stop reason that is not one plain word is logged as unknown", () =>
  scenario("provider: odd words", async (s) => {
    await givenIncluded(s);
    const odd = [`${MARKER} ${TEXT}`, MARKER.toLowerCase(), `marker_${"a".repeat(64)}`];
    for (const [index, word] of odd.entries()) {
      s.provider.next({ kind: "error", status: 418, type: word, message: "no" });
      s.provider.next({ kind: "stopped", reason: word, text: "{}", usage: USAGE });
      for (const which of ["type", "reason"]) {
        const { answer, logs } = await captureLogs(() =>
          runHere(s.ai, call(`call_${which}_${index}`)),
        );
        expect(answer).toEqual(refused("unavailable"));
        expect(logs).toMatch(/\bunknown\b/);
        expect(logs.toLowerCase()).not.toContain("marker");
      }
    }
    s.provider.next({ kind: "stopped", reason: "max_tokens", text: "{}", usage: USAGE });
    const { logs } = await captureLogs(() => runHere(s.ai, call("call_known")));
    expect(logs).toMatch(/\bmax_tokens\b/);
  }));

test("a refusal after thinking alone is charged, in a category that costs nothing before any output", () =>
  scenario("provider: a refusal after thinking", async (s) => {
    await givenIncluded(s);
    for (const category of ["cyber", "cryptanalysis", "general_harms", null]) {
      const callId = `call_${category ?? "none"}`;
      s.provider.next({ kind: "refusal", category, thinkingOnly: true, usage: USAGE });
      expect(await s.run({ callId })).toEqual(refused("declined"));
      expect(await s.callRow(callId)).toMatchObject({ outcome: "declined", charged: COST });
    }
  }));

test("a call that never leaves the Worker costs nothing, counts for nothing and is logged as not sent", () =>
  scenario("provider: a call not sent", async (s) => {
    await givenIncluded(s, true);
    const { answer, logs } = await captureLogs(() =>
      runHere(s.ai, call("call_1"), s.ai.db, { MUSUBI_AI_ANTHROPIC_KEY: `${MARKER}\nkey` }),
    );
    expect(answer).toEqual(refused("unavailable"));
    expect(await s.callRow("call_1")).toMatchObject({ outcome: "unavailable", charged: 0 });
    expect(await s.totals()).toEqual({ spent: 0, freeSpent: 0, freeUse: { profile_owner: 0 } });
    expect(logs).toMatch(/\bnot_sent\b/);
    expect(logs).not.toContain(MARKER);
    expect([...s.provider.requests, ...s.provider.refused]).toEqual([]);
  }));

test("a call whose connection fails before any answer costs the payer nothing, keeps its hold in the limits and is logged as lost", () =>
  scenario("provider: a connection that fails", async (s) => {
    await givenIncluded(s, true);
    s.provider.next({ kind: "unreachable" });
    const { answer, logs } = await captureLogs(() => runHere(s.ai, call("call_1")));
    expect(answer).toEqual(refused("unavailable"));
    expect(s.provider.requests).toHaveLength(1);
    const row = await s.callRow("call_1");
    expect(row).toMatchObject({ outcome: "unavailable", charged: 0 });
    const held = Number(row?.["held"]);
    expect(held).toBeGreaterThan(0);
    expect(await s.totals()).toEqual({
      spent: held,
      freeSpent: held,
      freeUse: { profile_owner: held },
    });
    expect(logs).toMatch(/\bconnection_lost\b/);
  }));

test("with no rate limiter bound a call is unavailable, and with one that throws it is rate limited; neither is held or sent", () =>
  scenario("provider: no rate limiter", async (s) => {
    await givenIncluded(s);
    expect(
      await runHere(s.ai, call("call_unbound"), s.ai.db, { RL_AI_PROFILE_20_60: undefined }),
    ).toEqual(refused("unavailable"));
    const limit = () => Promise.reject(new Error("the limiter is down"));
    expect(
      await runHere(s.ai, call("call_throws"), s.ai.db, { RL_AI_PROFILE_20_60: { limit } }),
    ).toEqual(refused("rate_limited"));
    expect(await s.rows("calls")).toEqual([]);
    expect(await s.rows("day_spend")).toEqual([]);
    expect([...s.provider.requests, ...s.provider.refused]).toEqual([]);
  }));

test("with no database bound, or one that answers no rows, a call is unavailable, is logged and is not sent", () =>
  scenario("provider: no usable database", async (s) => {
    await givenIncluded(s);
    const unbound = await captureLogs(() =>
      runHere(s.ai, call("call_unbound"), s.ai.db, { DB: undefined }),
    );
    expect(unbound.answer).toEqual(refused("unavailable"));
    expect(unbound.logs).toContain("musubi_ai: no database is bound");

    const odd = new Proxy(s.ai.db, {
      get: (target, name) => {
        if (name === "batch") return () => Promise.resolve([]);
        const value: unknown = Reflect.get(target, name);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const outside = await captureLogs(() => runHere(s.ai, call("call_odd"), odd));
    expect(outside.answer).toEqual(refused("unavailable"));
    expect(outside.logs).toContain("musubi_ai: call failed unexpectedly");
    expect(await s.rows("calls")).toEqual([]);
    expect([...s.provider.requests, ...s.provider.refused]).toEqual([]);
  }));

test("an answer whose body stops part of the way through ends within 30 seconds, costs the payer nothing and keeps its hold in the limits", () =>
  scenario("provider: a body that stalls", async (s) => {
    await givenIncluded(s, true);
    s.provider.next({ kind: "stalled" });
    const from = performance.now();
    expect(await s.run({ callId: "call_1" })).toEqual(refused("unavailable"));
    expect(performance.now() - from).toBeLessThan(30_000);
    expect(s.provider.requests).toHaveLength(1);
    expect(await s.callRow("call_1")).toMatchObject({
      outcome: "unavailable",
      charged: 0,
      counted: s.hold,
    });
    expect(await s.totals()).toEqual({
      spent: s.hold,
      freeSpent: s.hold,
      freeUse: { profile_owner: s.hold },
    });
  }));

test("each call is counted once with its feature, outcome and payer, and only a charge counts as spend", () =>
  scenario("provider: counters", async (s) => {
    await givenIncluded(s);
    const calls = await counterGains(MUSUBI_AI_METRICS.calls);
    const spend = await counterGains(MUSUBI_AI_METRICS.spend);

    s.provider.next(ANSWER);
    expect(await runHere(s.ai, call("call_ok"))).toEqual(answered("included"));
    s.provider.next({ kind: "refusal", category: "bio", usage: USAGE });
    await runHere(s.ai, call("call_billed"));
    s.provider.next({ kind: "refusal", category: "cyber", usage: USAGE });
    await runHere(s.ai, call("call_unbilled"));
    s.provider.next({ kind: "error", status: 529, type: "overloaded_error", message: "no" });
    await runHere(s.ai, call("call_529"));
    s.provider.next(ANSWER);
    const { db } = measuredD1(s.ai.db, { on: "settle", when: "before", times: 2 });
    await runHere(s.ai, call("call_settle_lost"), db);
    await runHere(s.ai, call("call_ok"));
    await runHere(s.ai, call("call_no_payer", { group: "group_none" }));
    await runHere(s.ai, call("call_unknown", { feature: "a_feature_nobody_wrote" }));

    const counted = (feature: string, outcome: string, paid_by: string, value: number) => ({
      attributes: { feature, outcome, paid_by },
      value,
    });
    const gained = { calls: await calls(), spend: await spend() };
    s.note("what the counters gained", gained);
    expect(gained.calls).toHaveLength(6);
    expect(gained.calls).toEqual(
      expect.arrayContaining([
        counted("probe", "ok", "included", 2),
        counted("probe", "declined", "included", 2),
        counted("probe", "unavailable", "included", 1),
        counted("probe", "duplicate", "none", 1),
        counted("probe", "no_payer", "none", 1),
        counted("unknown", "bad_request", "none", 1),
      ]),
    );
    expect(gained.spend).toEqual([
      {
        attributes: { feature: "probe", model: "claude-haiku-5-5", paid_by: "included" },
        value: 2 * COST,
      },
    ]);
  }));

for (const status of [302, 307] as const) {
  test(`a ${status} is not followed: one request is sent, and the call is charged and counted nothing`, () =>
    scenario(`provider: a ${status}`, async (s) => {
      await givenIncluded(s, true);
      for (const [callId, location] of [
        ["call_elsewhere", "https://elsewhere.example/v1/messages"],
        ["call_back", "https://api.anthropic.com/v1/messages"],
      ] as const) {
        const sent = s.provider.requests.length;
        s.provider.next({ kind: "redirect", status, location });
        expect(await s.run({ callId })).toEqual(refused("unavailable"));
        expect(s.provider.requests.length - sent, callId).toBe(1);
        expect(s.provider.refused, callId).toEqual([]);
        expect(await s.callRow(callId)).toMatchObject({
          outcome: "unavailable",
          charged: 0,
          counted: 0,
        });
      }
      expect(await s.totals()).toEqual({ spent: 0, freeSpent: 0, freeUse: { profile_owner: 0 } });
      expect(s.ai.logs()).toContain(String(status));
    }));
}
