import { expect, setDefaultTimeout, test } from "bun:test";

import type { SpanAttribute, SpanName, SpanOutcome } from "@musubi/ai/contract";

import { captureSpans } from "./support/capture-spans";
import { runHere } from "./support/in-process";
import { REPLY, scenario, USAGE } from "./support/scenario";

setDefaultTimeout(120_000);

const NAMES: readonly SpanName[] = ["musubi_ai.hold", "musubi_ai.provider", "musubi_ai.settle"];
const NAMED: readonly SpanAttribute[] = ["feature", "model", "outcome", "product"];
const OUTCOMES: readonly string[] = Object.keys({
  open: true,
  ok: true,
  no_payer: true,
  limit_reached: true,
  too_large: true,
  rate_limited: true,
  ai_off: true,
  duplicate: true,
  declined: true,
  unavailable: true,
  bad_request: true,
} satisfies Record<SpanOutcome, true>);
const ATTRIBUTES: ReadonlySet<string> = new Set(["error.type", ...NAMED]);

test("T8: the spans of a call name its product, feature, model and outcome, and hold no id, prompt or answer", () =>
  scenario("T8 spans", async (s) => {
    await s.given(
      "included AI",
      s.cire.call("setIncluded", {
        group: "group_marked",
        amount: 100_000,
        owner: "profile_marked",
        free: true,
      }),
    );
    const call = (callId: string) => ({
      callId,
      profile: "profile_marked",
      group: "group_marked",
      feature: "probe",
      input: { text: "PROMPT-MARKER plan a wedding" },
      asked: true,
    });

    s.provider.next({
      kind: "answer",
      text: JSON.stringify({ reply: "ANSWER-MARKER hello" }),
      usage: USAGE,
    });
    const answered = await captureSpans(() => runHere(s.ai, call("call_marked_1")));
    s.provider.next({
      kind: "error",
      status: 400,
      type: "invalid_request_error",
      message: "ERROR-MARKER PROMPT-MARKER",
    });
    const failed = await captureSpans(() => runHere(s.ai, call("call_marked_2")));
    s.provider.next({
      kind: "refusal",
      category: "bio",
      partial: "ANSWER-MARKER",
      explanation: "ERROR-MARKER",
      usage: USAGE,
    });
    const declined = await captureSpans(() => runHere(s.ai, call("call_marked_3")));
    s.note("the spans of a call answered, failed and declined", [answered, failed, declined]);

    for (const spans of [answered, failed, declined]) {
      const names = spans.map(({ name }) => name);
      expect(names).toEqual(expect.arrayContaining([...NAMES]));
      expect(names.filter((name) => !name.startsWith("musubi_ai."))).toEqual([]);
    }
    const all = [...answered, ...failed, ...declined];
    const keys = [...new Set(all.flatMap(({ attributes }) => Object.keys(attributes)))];
    expect(keys.filter((key) => !ATTRIBUTES.has(key))).toEqual([]);
    const valuesOf = (key: string) =>
      [...new Set(all.map(({ attributes }) => attributes[key]).filter((held) => held))].toSorted();
    expect(valuesOf("product")).toEqual(["cire"]);
    expect(valuesOf("feature")).toEqual(["probe"]);
    expect(valuesOf("model")).toEqual(["claude-haiku-5-5"]);
    expect(valuesOf("outcome").filter((held) => !OUTCOMES.includes(String(held)))).toEqual([]);
    const settled = [answered, failed, declined].map((spans) =>
      spans
        .filter(({ name }) => name === "musubi_ai.settle")
        .map(({ attributes }) => attributes.outcome),
    );
    expect(settled).toEqual([["ok"], ["unavailable"], ["declined"]]);
    expect(s.provider.refused).toEqual([]);

    const rows = await s.rows("calls");
    expect(rows).toHaveLength(3);
    const written = JSON.stringify(all);
    const ids = rows.flatMap(({ attempt, fund_id }) => [String(attempt), String(fund_id)]);
    expect(
      ["marked", "MARKER", REPLY.reply, ...ids].filter((hidden) => written.includes(hidden)),
    ).toEqual([]);
  }));
