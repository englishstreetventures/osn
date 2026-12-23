import { expect, setDefaultTimeout, test } from "bun:test";

import { ANSWER, COST, refused, scenario } from "./support/scenario";

setDefaultTimeout(120_000);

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
