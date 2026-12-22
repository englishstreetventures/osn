import { expect, setDefaultTimeout, test } from "bun:test";

import { captureLogs } from "./support/capture-logs";
import { runHere } from "./support/in-process";
import { batchesOf, measuredD1 } from "./support/measured-d1";
import { ANSWER, answered, COST, refused, scenario, TEXT, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

const PROFILE = "profile_marked";
const GROUP = "group_marked";

const CLOCK_OR_FIBER = /\d{2}:\d{2}:\d{2}[.,]\d+|#\d+/g;

const call = (callId: string) => ({
  callId,
  profile: PROFILE,
  group: GROUP,
  feature: "probe",
  input: { text: TEXT },
  asked: true,
});

const givenFreeAi = (s: Scenario) =>
  s.given(
    "free included AI",
    s.cire.call("setIncluded", { group: GROUP, amount: 100_000, owner: PROFILE, free: true }),
  );

const kept = async (s: Scenario) => {
  const { spent, freeSpent, freeUse } = await s.totals();
  return { spent, freeSpent, freeUse: freeUse[PROFILE] ?? 0 };
};

test("T7: a hold whose write throws, before it is made or after, is not tried again and leaves nothing held", () =>
  scenario("T7 lost hold", async (s) => {
    await givenFreeAi(s);
    for (const when of ["before", "after"] as const) {
      const { db, batches } = measuredD1(s.ai.db, { on: "hold", when, times: 1 });
      const answer = await runHere(s.ai, call(`call_${when}`), db);
      s.note(`a call whose hold throws ${when} its write`, answer);
      expect(batchesOf(batches, "hold"), `holds sent, ${when}`).toHaveLength(1);
      expect(answer).toEqual(refused("unavailable"));
      expect(await kept(s)).toEqual({ spent: 0, freeSpent: 0, freeUse: 0 });
      expect((await s.rows("calls")).filter(({ outcome }) => outcome === "open")).toEqual([]);
    }
    expect((await s.rows("calls")).map(({ call_id, charged }) => [call_id, charged])).toEqual([
      ["call_after", 0],
    ]);
    expect(s.provider.requests).toEqual([]);
    expect(s.provider.refused).toEqual([]);
  }));

test("T7: a settle that throws once, before its write or after, is tried again and charges the real cost once", () =>
  scenario("T7 lost settle", async (s) => {
    await givenFreeAi(s);
    for (const [index, when] of (["before", "after"] as const).entries()) {
      const { db, batches } = measuredD1(s.ai.db, { on: "settle", when, times: 1 });
      s.provider.next(ANSWER);
      const answer = await runHere(s.ai, call(`call_${when}`), db);
      s.note(`a call whose settle throws once ${when} its write`, answer);
      expect(batchesOf(batches, "settle"), `settles sent, ${when}`).toHaveLength(2);
      expect(answer).toEqual(answered("included"));
      expect(await s.callRow(`call_${when}`)).toMatchObject({ outcome: "ok", charged: COST });
      const total = (index + 1) * COST;
      expect(await kept(s)).toEqual({ spent: total, freeSpent: total, freeUse: total });
    }
  }));

test("T7: a settle that throws twice is given up and logged as an error, with the outcome and the cost and no id", () =>
  scenario("T7 settle given up", async (s) => {
    await s.givenWallet({ wallet: "wallet_marked", profile: PROFILE, credits: 100_000 });
    const { db, batches } = measuredD1(s.ai.db, { on: "settle", when: "before", times: 2 });
    s.provider.next(ANSWER);
    const { logs } = await captureLogs(() => runHere(s.ai, call("call_marked"), db));

    expect(batchesOf(batches, "settle")).toHaveLength(2);
    expect(s.provider.requests).toHaveLength(1);
    const lines = logs.split("\n");
    const from = lines.findIndex((line) => /\berror\b/i.test(line));
    const error = from < 0 ? "" : lines.slice(from).join("\n").replaceAll(CLOCK_OR_FIBER, "");
    expect(error, "an error was logged with the outcome").toMatch(/\bok\b/);
    expect(error, "an error was logged with the cost").toMatch(new RegExp(`\\b${COST}\\b`));

    const row = await s.callRow("call_marked");
    const ids = [row.attempt, row.fund_id, row.permission_id].map(String);
    expect(ids.filter((id) => id === "null" || id === "undefined")).toEqual([]);
    expect(["marked", TEXT, ...ids].filter((hidden) => logs.includes(hidden))).toEqual([]);
  }));
