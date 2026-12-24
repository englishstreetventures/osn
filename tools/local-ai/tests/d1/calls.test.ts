import { expect, setDefaultTimeout, test } from "bun:test";

import type { RunAnswer } from "@musubi/ai/contract";

import type { Reply } from "../../src/outbound";
import { DEFAULTS, TEST_KEY, type AiVariables } from "../../src/runner";
import {
  ANSWER,
  answered,
  COST,
  DAY,
  HOUR,
  MINUTE,
  now,
  OK,
  refused,
  REPLY,
  scenario,
  TEXT,
  USAGE,
  type Scenario,
} from "./support/scenario";

setDefaultTimeout(180_000);

const INCLUDED = answered("included");

const givenIncluded = (s: Scenario, amount: number, free: boolean, group = "group_a") =>
  s.given(
    `included AI for ${group}`,
    s.cire.call("setIncluded", { group, amount, owner: "profile_owner", free }),
  );

const untilTrue = async (check: () => boolean | Promise<boolean>, capMs = 5_000) => {
  for (let waited = 0; waited < capMs; waited += 50) {
    if (await check()) return true;
    await Bun.sleep(50);
  }
  return check();
};

const gone = (answer: Promise<RunAnswer>): Promise<string> =>
  answer.then(
    () => "answered",
    () => "the caller got no answer",
  );

test("T7: a provider failure releases the hold, and a call whose cost is never learnt costs the payer nothing but counts towards the day until the cap stops the next", () =>
  scenario(
    "T7",
    async (s) => {
      const intoTheDay = now() % DAY;
      if (intoTheDay > DAY - MINUTE) await Bun.sleep(DAY - intoTheDay + 100);

      const H = s.hold;
      const aNewDay = () => s.execute("UPDATE day_spend SET day = day - 10");
      const kept = (counted: number) => ({
        spent: counted,
        freeSpent: counted,
        freeUse: { profile_owner: counted },
      });
      const unpaid = async (callId: string) =>
        expect(await s.callRow(callId)).toMatchObject({
          outcome: "unavailable",
          held: H,
          charged: 0,
        });
      await givenIncluded(s, 2 * H, true);

      s.provider.next({
        kind: "error",
        status: 529,
        type: "overloaded_error",
        message: "Overloaded",
      });
      expect(await s.run({ callId: "call_529" })).toEqual(refused("unavailable"));
      expect(s.provider.requests).toHaveLength(1);
      await unpaid("call_529");
      expect(await s.totals()).toEqual(kept(0));

      s.provider.next({ kind: "hang" });
      s.provider.next({ kind: "hang" });
      const hungFrom = performance.now();
      expect(
        await Promise.all([s.run({ callId: "call_late_1" }), s.run({ callId: "call_late_2" })]),
      ).toEqual([refused("unavailable"), refused("unavailable")]);
      const hung = performance.now() - hungFrom;
      expect(hung).toBeGreaterThanOrEqual(24_000);
      expect(hung).toBeLessThan(30_000);
      expect(s.provider.requests).toHaveLength(3);
      await unpaid("call_late_1");
      await unpaid("call_late_2");
      expect(await s.totals()).toEqual(kept(2 * H));
      expect(await s.run({ callId: "call_capped" })).toEqual(refused("ai_off"));
      expect(await s.run({ callId: "call_no_payer", group: "group_none" })).toEqual(
        refused("ai_off"),
      );
      expect(await s.run({ callId: "call_late_1" })).toEqual(refused("duplicate"));

      await aNewDay();
      s.provider.next({ kind: "unreadable" });
      expect(await s.run({ callId: "call_unreadable" })).toEqual(refused("unavailable"));
      s.provider.next({ kind: "cut" });
      expect(await s.run({ callId: "call_cut" })).toEqual(refused("unavailable"));
      expect(await s.totals()).toEqual(kept(4 * H));

      await aNewDay();
      s.provider.next({ ...ANSWER, usage: null });
      expect(await s.run({ callId: "call_no_usage" })).toEqual(refused("unavailable"));
      expect(await s.totals()).toEqual(kept(5 * H));
      for (const call of ["call_unreadable", "call_cut", "call_no_usage"]) await unpaid(call);
      expect(s.provider.requests).toHaveLength(6);

      await givenIncluded(s, H, true);
      expect(await s.runAnswered({ callId: "call_after" })).toEqual(INCLUDED);
      expect(await s.totals()).toEqual(kept(5 * H + COST));
    },
    (hold) => ({ AI_DAILY_CAP: String(2 * hold) }),
  ));

const MARKERS = {
  prompt: "PROMPT-MARKER",
  answer: "ANSWER-MARKER",
  provider: "PROVIDER-MARKER",
  key: TEST_KEY,
};

for (const tier of ["local", "dev"]) {
  test(`T8: no prompt, answer or provider message reaches the database or the logs, on ${tier}`, () =>
    scenario(
      `T8 ${tier}`,
      async (s) => {
        await givenIncluded(s, 1_000_000, true);
        const input = { text: `${MARKERS.prompt} plan a wedding` };
        const replies: Reply[] = [
          {
            kind: "answer",
            text: JSON.stringify({ reply: `${MARKERS.answer} hello` }),
            thinking: false,
            usage: USAGE,
          },
          {
            kind: "error",
            status: 400,
            type: "invalid_request_error",
            message: `${MARKERS.provider} ${MARKERS.prompt}`,
          },
          {
            kind: "error",
            status: 529,
            type: "overloaded_error",
            message: MARKERS.provider,
          },
          {
            kind: "refusal",
            category: "bio",
            partial: MARKERS.answer,
            explanation: MARKERS.provider,
            usage: USAGE,
          },
          { kind: "answer", text: `${MARKERS.answer} is not JSON`, usage: USAGE },
          { kind: "answer", text: JSON.stringify({ other: MARKERS.answer }), usage: USAGE },
          { kind: "stopped", reason: "max_tokens", text: MARKERS.answer, usage: USAGE },
          { kind: "answer", text: JSON.stringify({ reply: MARKERS.answer }), usage: null },
          { ...ANSWER, usage: { input: 20_000, output: 1_024 } },
        ];
        const answers: unknown[] = [];
        for (const reply of replies) {
          s.provider.next(reply);
          answers.push(await s.run({ input }));
        }
        expect(answers).toEqual([
          { ok: true, output: { reply: `${MARKERS.answer} hello` }, paidBy: "included" },
          refused("unavailable"),
          refused("unavailable"),
          refused("declined"),
          refused("unavailable"),
          refused("unavailable"),
          refused("unavailable"),
          refused("unavailable"),
          INCLUDED,
        ]);
        expect(await s.run({ input: { text: 5, note: MARKERS.prompt } })).toEqual(
          refused("bad_request"),
        );
        expect(await s.run({ input: { text: MARKERS.prompt.repeat(200) } })).toEqual(
          refused("too_large"),
        );
        expect(await s.run({ input, group: "group_none" })).toEqual(refused("no_payer"));
        expect(
          s.provider.requests.filter(({ body }) => body.includes(MARKERS.prompt)),
        ).toHaveLength(replies.length);

        const logged = ["400", "invalid_request_error", "529", "overloaded_error"];
        await untilTrue(() => logged.every((part) => s.ai.logs().includes(part)));
        expect(logged.filter((part) => !s.ai.logs().includes(part))).toEqual([]);
        await Bun.sleep(200);
        const logs = s.ai.logs();
        expect(Object.values(MARKERS).filter((marker) => logs.includes(marker))).toEqual([]);

        expect(await s.columnsHolding("group_a")).toEqual(["calls.group_id", "funds.group_id"]);
        const held = await Promise.all(
          Object.values(MARKERS).map((marker) => s.columnsHolding(marker)),
        );
        expect(held).toEqual([[], [], [], []]);
      },
      { OSN_ENV: tier },
    ));
}

test("T13: a call whose caller goes away is still charged its real cost", () =>
  scenario("T13", async (s) => {
    await givenIncluded(s, 10_000, true);
    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const started = s.ai.cire.start("run", {
      callId: "call_1",
      profile: "profile_a",
      group: "group_a",
      feature: "probe",
      input: { text: TEXT },
      asked: true,
    });
    const caller = gone(started.answer);
    expect(await s.provider.arrived(1), "the call reached the provider").toBe(true);
    started.leave();
    expect(await caller).toBe("the caller got no answer");
    await Bun.sleep(500);
    expect(await s.callRow("call_1")).toMatchObject({ outcome: "open", charged: 0 });
    answerTheCall();
    await untilTrue(async () => (await s.callRow("call_1")).outcome !== "open");
    expect(await s.callRow("call_1")).toMatchObject({ outcome: "ok", charged: COST });
    expect(await s.totals()).toEqual({
      spent: COST,
      freeSpent: COST,
      freeUse: { profile_owner: COST },
    });
  }));

test("T14: when the Worker stops mid-call, the balance and monthly limit are free after ten minutes, the day keeps the hold, and tidy gives it back to the free limit after an hour", () =>
  scenario("T14", async (s) => {
    const H = s.hold;
    await givenIncluded(s, H, true);
    await s.givenWallet({
      wallet: "wallet_b",
      profile: "profile_b",
      monthlyLimit: H,
      credits: 100_000,
    });
    const own = { profile: "profile_b", group: "group_b" };

    s.provider.nextWhenTold(ANSWER);
    s.provider.nextWhenTold(ANSWER);
    const call = (callId: string, over = {}) =>
      gone(
        s.ai.cire.call("run", {
          callId,
          profile: "profile_a",
          group: "group_a",
          feature: "probe",
          input: { text: TEXT },
          asked: true,
          ...over,
        }),
      );
    const free = call("call_free");
    expect(await s.provider.arrived(1), "the first call reached the provider").toBe(true);
    const cutOff = [free, call("call_own", own)];
    expect(await s.provider.arrived(2), "the second call reached the provider").toBe(true);
    await s.ai.restart();
    expect(await Promise.all(cutOff)).toEqual([
      "the caller got no answer",
      "the caller got no answer",
    ]);

    const open = await s.callRow("call_free");
    expect(open).toMatchObject({ outcome: "open", held: H, charged: 0 });
    const HELD = { spent: 2 * H, freeSpent: H, freeUse: { profile_owner: H } };
    expect(await s.totals()).toEqual(HELD);
    expect(await s.run({ ...own, callId: "call_own_2" })).toEqual(refused("limit_reached"));
    await s.backdate("call_free", now() - 590_000);
    expect(await s.run({ callId: "call_free_2" })).toEqual(refused("limit_reached"));

    await s.backdate("call_free", now() - 600_001);
    await s.backdate("call_own", now() - 600_001);
    expect(await s.runAnswered({ callId: "call_free_3" })).toEqual(INCLUDED);
    expect(await s.runAnswered({ ...own, callId: "call_own_3" })).toEqual(answered("own"));
    const after = { spent: 2 * H + 2 * COST, freeSpent: H + COST };
    expect(await s.totals()).toEqual({ ...after, freeUse: { profile_owner: H + COST } });

    await s.backdate("call_free", now() - HOUR + MINUTE);
    expect(await s.account.call("tidy")).toEqual(OK);
    expect((await s.callRow("call_free")).outcome).toBe("open");
    expect(await s.totals()).toEqual({ ...after, freeUse: { profile_owner: H + COST } });

    await s.backdate("call_free", now() - HOUR - 1_000);
    expect(await s.account.call("tidy")).toEqual(OK);
    const expired = await s.callRow("call_free");
    expect(expired).toMatchObject({ outcome: "expired", held: H, charged: 0 });
    const TIDIED = { ...after, freeUse: { profile_owner: COST } };
    expect(await s.totals()).toEqual(TIDIED);

    await s.settle({
      product: "cire",
      callId: "call_free",
      attempt: String(open.attempt),
      outcome: "ok",
      charged: COST,
      counted: COST,
      usage: { inputTokens: USAGE.input, outputTokens: USAGE.output },
    });
    expect(await s.callRow("call_free")).toEqual(expired);
    expect(await s.totals()).toEqual(TIDIED);
    expect(await s.account.call("tidy")).toEqual(OK);
    expect(await s.totals()).toEqual(TIDIED);
  }));

test("T14: after 90 days tidy clears a call's ids, and its charge still counts against the balance", () =>
  scenario("T14 ids", async (s) => {
    await givenIncluded(s, 10_000, true);
    await s.givenWallet({ wallet: "wallet_b", profile: "profile_b", credits: 10_000 });
    const own = { profile: "profile_b", group: "group_b" };
    for (const age of ["old", "young"]) {
      await s.given(`a free call, ${age}`, s.runAnswered({ callId: `free_${age}` }));
      await s.given(`an own call, ${age}`, s.runAnswered({ ...own, callId: `own_${age}` }));
      const at = age === "old" ? now() - 90 * DAY - HOUR : now() - 90 * DAY + HOUR;
      await s.backdate(`free_${age}`, at);
      await s.backdate(`own_${age}`, at);
    }
    const before = await s.rows("calls");

    expect(await s.account.call("tidy")).toEqual(OK);
    expect(before).toHaveLength(4);
    const cleared = { profile_id: null, group_id: null, free_owner: null, permission_id: null };
    expect(await s.rows("calls")).toEqual(
      before.map((row) => (String(row.call_id).endsWith("old") ? { ...row, ...cleared } : row)),
    );
    expect(before.map(({ charged }) => charged)).toEqual([COST, COST, COST, COST]);
    expect(await s.account.call("usage", { wallet: "wallet_b" })).toMatchObject({
      ok: true,
      funds: [{ left: 10_000 - 2 * COST }],
    });
  }));

const LIMITS = ["AI_DAILY_CAP", "AI_FREE_DAILY_CAP", "AI_FREE_OWNER_CAP"] as const;

const OFF: readonly AiVariables[] = [
  ...[null, "", "false", "1", "TRUE"].map((AI_ENABLED) => ({ AI_ENABLED })),
  ...LIMITS.flatMap((limit) =>
    [null, "", "five", "-1", "1.5"].map((value): AiVariables => ({ [limit]: value })),
  ),
  ...[null, ""].map((MUSUBI_AI_ANTHROPIC_KEY) => ({ MUSUBI_AI_ANTHROPIC_KEY })),
];

test("T16: with the flag off, a limit missing or malformed, or no key, every call is refused with ai_off and costs nothing", () =>
  scenario("T16 off", async (s) => {
    await givenIncluded(s, 100_000, false);
    expect(await s.account.call("health")).toEqual({ ok: true, on: true, keyed: true });
    await s.execute("ALTER TABLE wallets RENAME TO wallets_away");
    try {
      expect(await s.account.call("health")).toEqual(refused("unavailable"));
    } finally {
      await s.execute("ALTER TABLE wallets_away RENAME TO wallets");
    }

    const answers: unknown[] = [];
    for (const variables of OFF) {
      await s.ai.restart({ ...DEFAULTS, ...variables });
      answers.push({
        variables,
        run: await s.ai.cire.call("run", {
          callId: "call_1",
          profile: "profile_a",
          group: "group_a",
          feature: "probe",
          input: { text: TEXT },
          asked: true,
        }),
        health: await s.ai.account.call("health"),
      });
    }
    s.note("with each setting", answers);
    expect(answers).toEqual(
      OFF.map((variables) => ({
        variables,
        run: refused("ai_off"),
        health: { ok: true, on: false, keyed: !("MUSUBI_AI_ANTHROPIC_KEY" in variables) },
      })),
    );
    expect(await s.rows("calls")).toEqual([]);
    expect(s.provider.requests).toEqual([]);

    await s.ai.restart(DEFAULTS);
    expect(await s.runAnswered({ callId: "call_1" })).toEqual(INCLUDED);
  }));

test("T16: input over the size limit, an unknown feature and a malformed call are refused and cost nothing", () =>
  scenario("T16 input", async (s) => {
    await givenIncluded(s, 100_000, false);

    expect(await s.run({ input: { text: "a".repeat(2_001) } })).toEqual(refused("too_large"));
    expect(await s.run({ input: { text: "€".repeat(700) } })).toEqual(refused("too_large"));
    expect(await s.run({ feature: "a_feature_nobody_wrote" })).toEqual(refused("bad_request"));

    const good = {
      callId: "call_1",
      profile: "profile_a",
      group: "group_a",
      feature: "probe",
      input: { text: TEXT },
      asked: true,
    };
    const { callId: _callId, ...withoutCallId } = good;
    const { asked: _asked, ...withoutAsked } = good;
    const malformed: readonly unknown[] = [
      { ...good, input: { text: 5 } },
      { ...good, input: {} },
      { ...good, input: "text" },
      { ...good, input: null },
      { ...good, profile: 7 },
      { ...good, group: null },
      { ...good, asked: "yes" },
      withoutCallId,
      withoutAsked,
      null,
      "run",
    ];
    const answers: unknown[] = [];
    for (const input of malformed) answers.push(await s.ai.cire.attempt("run", input));
    s.note("malformed calls", answers);
    expect(answers).toEqual(malformed.map(() => ({ answer: refused("bad_request") })));

    const who = { profile: "profile_a", group: "group_a", asked: true };
    expect(await s.cire.call("whoPays", { ...who, feature: "a_feature_nobody_wrote" })).toEqual(
      refused("bad_request"),
    );
    for (const OSN_ENV of ["production", null]) {
      await s.ai.restart({ OSN_ENV });
      expect(await s.run()).toEqual(refused("bad_request"));
      expect(await s.cire.call("whoPays", { ...who, feature: "probe" })).toEqual(
        refused("bad_request"),
      );
    }
    expect(await s.rows("calls")).toEqual([]);
    expect(await s.totals()).toEqual({ spent: 0, freeSpent: 0, freeUse: {} });
    expect(s.provider.requests).toEqual([]);

    await s.ai.restart(DEFAULTS);
    expect(await s.runAnswered(good)).toEqual(INCLUDED);
    expect(await s.runAnswered({ input: { text: "a".repeat(1_000) } })).toEqual(INCLUDED);
  }));

test("T16: a profile's 21st call in a minute is refused with rate_limited, and another profile's is not", () =>
  scenario("T16 rate", async (s) => {
    await givenIncluded(s, 100_000, false, "group_paid");
    const intoTheMinute = now() % MINUTE;
    if (intoTheMinute > 40_000) await Bun.sleep(MINUTE - intoTheMinute + 100);

    const answers: unknown[] = [];
    for (let call = 1; call <= 20; call += 1) answers.push(await s.run());
    expect(answers).toEqual(Array.from({ length: 20 }, () => refused("no_payer")));
    expect(await s.run({ callId: "call_21", group: "group_paid" })).toEqual(
      refused("rate_limited"),
    );
    expect(await s.callRow("call_21")).toEqual({});
    expect(s.provider.requests).toEqual([]);
    expect(
      await s.runAnswered({ callId: "call_other", profile: "profile_b", group: "group_paid" }),
    ).toEqual(INCLUDED);
  }));

interface Unused {
  readonly name: string;
  readonly reply: Reply;
  readonly error: "declined" | "unavailable";
  readonly charged: number;
}

const PARTIAL = '{"reply":"Hel';
const VALID = JSON.stringify(REPLY);

const refusal = (category: string | null, partial?: string): Reply =>
  partial === undefined
    ? { kind: "refusal", category, usage: USAGE }
    : { kind: "refusal", category, partial, usage: USAGE };

const stopped = (reason: string, text: string): Reply => ({
  kind: "stopped",
  reason,
  text,
  usage: USAGE,
});

const UNUSED: readonly Unused[] = [
  ...["cyber", "cryptanalysis", "general_harms", "bio", null].map((category): Unused => ({
    name: `a refusal in ${category ?? "no category"} after some output`,
    reply: refusal(category, PARTIAL),
    error: "declined",
    charged: COST,
  })),
  ...["bio", "frontier_llm", "reasoning_extraction", "a_category_nobody_listed"].map(
    (category): Unused => ({
      name: `a refusal in ${category} before any output`,
      reply: refusal(category),
      error: "declined",
      charged: COST,
    }),
  ),
  ...["cyber", "cryptanalysis", "general_harms", null].map((category): Unused => ({
    name: `a refusal in ${category ?? "no category"} before any output`,
    reply: refusal(category),
    error: "declined",
    charged: 0,
  })),
  ...[
    ["max_tokens", PARTIAL],
    ["max_tokens", VALID],
    ["schema_enforcement_failed", PARTIAL],
    ["schema_enforcement_failed", VALID],
    ["pause_turn", VALID],
    ["a_reason_nobody_listed", VALID],
  ].map(([reason = "", text = ""]): Unused => ({
    name: `${reason} with ${text === VALID ? "output that decodes" : "output cut off"}`,
    reply: stopped(reason, text),
    error: "unavailable",
    charged: COST,
  })),
  ...["not JSON", '{"reply":5}', "{}", ""].map((text): Unused => ({
    name: `a finished answer holding ${text === "" ? "no text" : text}`,
    reply: { kind: "answer", text, usage: USAGE },
    error: "unavailable",
    charged: COST,
  })),
];

test("T17: an answer that is not used is charged what the provider bills, and a cost above its hold is charged and logged as an error", () =>
  scenario("T17", async (s) => {
    await givenIncluded(s, 1_000_000, true);

    const seen: unknown[] = [];
    let counted = 0;
    for (const [index, { name, reply }] of UNUSED.entries()) {
      s.provider.next(reply);
      const callId = `call_${index}`;
      const answer = await s.run({ callId, profile: `profile_${index}` });
      const { outcome, charged } = await s.callRow(callId);
      const { spent, freeSpent, freeUse } = await s.totals();
      seen.push({ name, answer, outcome, charged, counted: spent - counted });
      expect([freeSpent, freeUse.profile_owner ?? 0]).toEqual([spent, spent]);
      counted = spent;
    }
    expect(seen).toEqual(
      UNUSED.map(({ name, error, charged }) => ({
        name,
        answer: refused(error),
        outcome: error,
        charged,
        counted: charged,
      })),
    );

    const logged = s.ai.logs().length;
    s.provider.next({ ...ANSWER, usage: { input: 20_000, output: 1_024 } });
    expect(await s.run({ callId: "call_dear", profile: "profile_dear" })).toEqual(INCLUDED);
    const ABOVE = 2_512;
    expect(s.hold).toBeLessThan(ABOVE);
    expect(await s.callRow("call_dear")).toMatchObject({ outcome: "ok", charged: ABOVE });
    expect((await s.totals()).spent).toBe(counted + ABOVE);
    const errorLogged = () => /\berror\b/i.test(s.ai.logs().slice(logged));
    expect(await untilTrue(errorLogged), "an error was logged").toBe(true);
  }));
