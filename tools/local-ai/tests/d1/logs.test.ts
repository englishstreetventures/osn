import { expect, setDefaultTimeout, test } from "bun:test";

import type { Env } from "@musubi/ai/env";

import { captureLogs } from "./support/capture-logs";
import { runHere } from "./support/in-process";
import { measuredD1 } from "./support/measured-d1";
import { ANSWER, answered, COST, refused, scenario, TEXT, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

const CALL = {
  callId: "call_marked",
  profile: "profile_marked",
  group: "group_marked",
  feature: "probe",
  input: { text: TEXT },
  asked: true,
};

const givenMarked = (s: Scenario) =>
  s.givenWallet({ wallet: "wallet_marked", profile: "profile_marked", credits: 100_000 });

const databaseError = () =>
  new Error("D1_ERROR: failed with params: profile_marked, group_marked", {
    cause: new Error(
      "UNIQUE constraint failed for call_marked and wallet_marked: SQLITE_CONSTRAINT",
    ),
  });

test("a database error in a batch is logged by its code, and never by its text", () =>
  scenario("logs: a batch that fails", async (s) => {
    await givenMarked(s);
    const fault = { on: "settle", when: "before", times: 2, error: databaseError() } as const;
    s.provider.next(ANSWER);
    const { answer, logs } = await captureLogs(() =>
      runHere(s.ai, CALL, measuredD1(s.ai.db, fault).db),
    );
    expect(answer).toEqual(answered("own"));
    expect(logs).toContain("musubi_ai: a settle was given up, and its cost may not be charged");
    expect(logs).toContain("code: SQLITE_CONSTRAINT");
    expect(logs).not.toContain("marked");
  }));

test("a database error in a statement sent alone is logged by its code, and never by its text", () =>
  scenario("logs: a statement that fails", async (s) => {
    const fault = { on: "lone", error: databaseError() } as const;
    const { answer, logs } = await captureLogs(() =>
      runHere(s.ai, CALL, measuredD1(s.ai.db, fault).db),
    );
    expect(answer).toEqual(refused("unavailable"));
    expect(logs).toContain("musubi_ai: the database failed");
    expect(logs).toContain("code: SQLITE_CONSTRAINT");
    expect(logs).not.toContain("marked");
  }));

const CAPPED = "musubi_ai: the day's spending cap is reached";
const MISSING = "musubi_ai: configuration missing or malformed; AI is off";

test("a call the day's cap refuses is logged as that, and one the flag refuses is not logged as an error", () =>
  scenario("logs: the day's cap", async (s) => {
    await givenMarked(s);
    const off = (bindings: Partial<Env>) =>
      captureLogs(() => runHere(s.ai, CALL, s.ai.db, bindings));
    const capped = await off({ AI_DAILY_CAP: String(COST) });
    expect(capped.answer).toEqual(refused("ai_off"));
    expect(capped.logs).toContain(CAPPED);
    expect(capped.logs).not.toContain(MISSING);

    const flagged = await off({ AI_ENABLED: "false", AI_DAILY_CAP: undefined });
    expect(flagged.answer).toEqual(refused("ai_off"));
    expect(flagged.logs).not.toMatch(/\berror\b/i);
    expect(s.provider.requests).toEqual([]);
  }));

test("a limit or a key that is missing is logged by its name alone", () =>
  scenario("logs: a missing setting", async (s) => {
    await givenMarked(s);
    const named: Record<string, readonly string[]> = {};
    const settings = [
      "AI_DAILY_CAP",
      "AI_FREE_DAILY_CAP",
      "AI_FREE_OWNER_CAP",
      "MUSUBI_AI_ANTHROPIC_KEY",
    ] as const;
    for (const setting of settings) {
      const { answer, logs } = await captureLogs(() =>
        runHere(s.ai, CALL, s.ai.db, { [setting]: undefined }),
      );
      expect(answer).toEqual(refused("ai_off"));
      expect(logs).toContain(MISSING);
      expect(logs).not.toContain(CAPPED);
      named[setting] = [...logs.matchAll(/missing: (\S+)/g)].map(([, name = ""]) => name);
    }
    expect(named).toEqual(Object.fromEntries(settings.map((setting) => [setting, [setting]])));
  }));

test("a call that costs more than its hold logs what it cost and what it held", () =>
  scenario("logs: a cost above its hold", async (s) => {
    await givenMarked(s);
    s.provider.next({ ...ANSWER, usage: { input: 20_000, output: 1_024 } });
    const { answer, logs } = await captureLogs(() => runHere(s.ai, CALL));
    expect(answer).toEqual(answered("own"));
    expect(logs).toContain("musubi_ai: a call cost more than its hold");
    expect(logs).toContain("charged: 2512");
    expect(logs).toContain(`held: ${s.hold}`);
    s.provider.next(ANSWER);
    const usual = await captureLogs(() => runHere(s.ai, { ...CALL, callId: "call_usual" }));
    expect(usual.logs).not.toContain("cost more than its hold");
  }));
