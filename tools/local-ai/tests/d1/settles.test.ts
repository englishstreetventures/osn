import { expect, setDefaultTimeout, test } from "bun:test";

import { MUSUBI_AI_METRICS } from "@musubi/ai/metrics";

import { captureLogs } from "./support/capture-logs";
import { runHere } from "./support/in-process";
import { batchesOf, measuredD1 } from "./support/measured-d1";
import { counterGains } from "./support/metrics";
import { ANSWER, answered, COST, refused, scenario, TEXT, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

const NOT_OPEN = "musubi_ai: a settle found no open call, and its cost was not charged";

const MARKED = {
  callId: "call_marked",
  profile: "profile_marked",
  group: "group_marked",
  feature: "probe",
  input: { text: TEXT },
  asked: true,
};

const givenMarked = (s: Scenario) =>
  s.givenWallet({ wallet: "wallet_marked", profile: "profile_marked", credits: 100_000 });

test("a call's row keeps what the day's limit counts for it, so a day's calls add up to its total", () =>
  scenario("settles: what a call counts", async (s) => {
    await s.given(
      "free included AI",
      s.cire.call("setIncluded", {
        group: "group_a",
        amount: 100_000,
        owner: "profile_owner",
        free: true,
      }),
    );
    await s.runAnswered({ callId: "call_answered" });
    s.provider.next({ kind: "error", status: 529, type: "overloaded_error", message: "no" });
    expect(await s.run({ callId: "call_529" })).toEqual(refused("unavailable"));
    s.provider.next({ kind: "unreadable" });
    expect(await s.run({ callId: "call_unreadable" })).toEqual(refused("unavailable"));
    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = s.run({ callId: "call_running" });
    expect(await s.provider.arrived(4)).toBe(true);

    const counted = async () =>
      Object.fromEntries((await s.rows("calls")).map((row) => [row.call_id, row.counted]));
    const settled = { call_answered: COST, call_529: 0, call_unreadable: s.hold };
    expect(await counted()).toEqual({ ...settled, call_running: s.hold });
    expect((await s.totals()).spent).toBe(COST + 2 * s.hold);

    answerTheCall();
    expect((await running).ok).toBe(true);
    expect(await counted()).toEqual({ ...settled, call_running: COST });
    expect((await s.totals()).spent).toBe(2 * COST + s.hold);
  }));

test("a settle that finds its call no longer open charges nothing, counts no spend and logs the cost with no id", () =>
  scenario("settles: a call no longer open", async (s) => {
    await givenMarked(s);
    const spend = await counterGains(MUSUBI_AI_METRICS.spend);
    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = captureLogs(() => runHere(s.ai, MARKED));
    expect(await s.provider.arrived(1)).toBe(true);
    await s.execute("UPDATE calls SET outcome = 'expired'");
    answerTheCall();
    const { answer, logs } = await running;

    expect(answer).toEqual(answered("own"));
    expect(await s.callRow("call_marked")).toMatchObject({ outcome: "expired", charged: 0 });
    expect(await spend()).toEqual([]);
    expect(logs.split(NOT_OPEN)).toHaveLength(2);
    expect(logs).toMatch(/\berror\b/i);
    expect(logs).toContain("outcome: ok");
    expect(logs).toContain(`charged: ${COST}`);
    const row = await s.callRow("call_marked");
    const ids = [row.attempt, row.fund_id, row.permission_id].map(String);
    expect(ids).not.toContain("undefined");
    expect(["marked", TEXT, ...ids].filter((hidden) => logs.includes(hidden))).toEqual([]);
  }));

test("a settle at no charge that finds its call expired is logged too, though the row holds the same amounts", () =>
  scenario("settles: a lost call no longer open", async (s) => {
    await givenMarked(s);
    const answerTheCall = s.provider.nextWhenTold({ kind: "unreadable" });
    const running = captureLogs(() => runHere(s.ai, MARKED));
    expect(await s.provider.arrived(1)).toBe(true);
    await s.execute("UPDATE calls SET outcome = 'expired'");
    answerTheCall();
    const { answer, logs } = await running;
    expect(answer).toEqual(refused("unavailable"));
    const amounts = { charged: 0, counted: s.hold };
    expect(await s.callRow("call_marked")).toMatchObject({ outcome: "expired", ...amounts });
    expect(logs).toContain(NOT_OPEN);
    expect(logs).toContain("outcome: unavailable");
    expect(logs).toContain(`counted: ${s.hold}`);
  }));

test("a settle whose first write landed though its answer was lost counts its spend once and logs no error", () =>
  scenario("settles: a write whose answer was lost", async (s) => {
    await givenMarked(s);
    const spend = await counterGains(MUSUBI_AI_METRICS.spend);
    const { db, batches } = measuredD1(s.ai.db, { on: "settle", when: "after", times: 1 });
    s.provider.next(ANSWER);
    const { answer, logs } = await captureLogs(() => runHere(s.ai, MARKED, db));
    expect(answer).toEqual(answered("own"));
    expect(batchesOf(batches, "settle")).toHaveLength(2);
    expect((await spend()).map(({ value }) => value)).toEqual([COST]);
    expect(logs).not.toMatch(/\berror\b/i);
  }));

test("clearing up after a hold that wrote no row logs no settle", () =>
  scenario("settles: nothing to clear up", async (s) => {
    await givenMarked(s);
    const { db, batches } = measuredD1(s.ai.db, { on: "hold", when: "before", times: 1 });
    const { answer, logs } = await captureLogs(() => runHere(s.ai, MARKED, db));
    expect(answer).toEqual(refused("unavailable"));
    expect(batchesOf(batches, "settle")).toHaveLength(1);
    expect(logs).toContain("musubi_ai: the database failed");
    expect(logs).not.toContain("a settle");
  }));
