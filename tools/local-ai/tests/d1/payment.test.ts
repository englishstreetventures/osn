import { expect, setDefaultTimeout, test } from "bun:test";

import { runHere } from "./support/in-process";
import { batchesOf, measuredD1 } from "./support/measured-d1";
import {
  ANSWER,
  answered,
  COST,
  DAY,
  errorOf,
  HOUR,
  LARGEST,
  MINUTE,
  monthStart,
  NO_MONEY,
  now,
  refused,
  scenario,
  TEXT,
  USAGE,
} from "./support/scenario";

setDefaultTimeout(120_000);

interface SentBody {
  readonly system: unknown;
  readonly messages: unknown;
  readonly output_config: { readonly format: { readonly schema: unknown } };
}

const bytesOf = (parts: readonly unknown[]) =>
  parts.reduce<number>((all, part) => all + Buffer.byteLength(JSON.stringify(part) ?? ""), 0);

test("T1: a paid call is answered and charged its real cost", () =>
  scenario("T1", async (s) => {
    await s.givenWallet({
      wallet: "wallet_a",
      profile: "profile_a",
      monthlyLimit: 5_000,
      credits: 10_000,
    });

    const text = `${TEXT} ${"€".repeat(300)}`;
    expect(await s.runAnswered({ callId: "call_1", input: { text } })).toEqual(answered("own"));

    const row = await s.callRow("call_1");
    expect(row).toMatchObject({
      product: "cire",
      paid_by: "own",
      feature: "probe",
      model: "claude-haiku-5-5",
      profile_id: "profile_a",
      group_id: "group_a",
      free: 0,
      free_owner: null,
      charged: COST,
      input_tokens: USAGE.input,
      output_tokens: USAGE.output,
      outcome: "ok",
    });
    expect(row.held).toBeLessThanOrEqual(LARGEST);

    expect(await s.totals()).toEqual({ spent: COST, freeSpent: 0, freeUse: {} });
    expect((await s.rows("day_spend")).map(({ day }) => day)).toEqual([
      Math.floor(Number(row.created_at) / DAY),
    ]);
    expect(await s.account.call("usage", { wallet: "wallet_a" })).toMatchObject({
      ok: true,
      funds: [{ id: row.fund_id, kind: "credits", left: 10_000 - COST }],
      permissions: [{ id: row.permission_id, loan: false, monthlyLimit: 5_000, used: COST }],
      calls: [{ profile: "profile_a", charged: COST, at: row.created_at }],
    });

    expect(s.provider.refused).toEqual([]);
    expect(s.provider.requests).toHaveLength(1);
    const [request] = s.provider.requests;
    const body = JSON.parse(request?.body ?? "{}") as SentBody;
    expect(body).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 1_024,
      output_config: { effort: "low", format: { type: "json_schema" } },
    });
    expect(request?.body).toContain(text);
    const bytes = bytesOf([body.system, body.messages, body.output_config.format.schema]);
    const leastHeld = Math.ceil((bytes + 2_000 + 5 * 1_024) / 10);
    expect(row.held).toBeGreaterThanOrEqual(leastHeld);
    const sent = JSON.stringify(request);
    const ids = ["wallet_a", "profile_a", "group_a", "call_1", row.fund_id, row.permission_id];
    expect(ids.filter((id) => sent.includes(String(id)))).toEqual([]);
  }));

test("T2: a call with no payer is refused before the provider is contacted", () =>
  scenario("T2", async (s) => {
    s.provider.next(ANSWER);
    expect(await s.run({ callId: "call_1" })).toEqual(refused("no_payer"));
    expect(
      await s.cire.call("whoPays", {
        profile: "profile_a",
        group: "group_a",
        feature: "probe",
        asked: true,
      }),
    ).toEqual(refused("no_payer"));

    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a" });
    expect(await s.run({ callId: "call_2" })).toEqual(refused("limit_reached"));

    expect(s.provider.requests).toEqual([]);
    expect(s.provider.refused).toEqual([]);
    expect(await s.rows("calls")).toEqual([]);
    expect(await s.totals()).toEqual({ spent: 0, freeSpent: 0, freeUse: {} });
  }));

test("T3: of two calls made at once with money for one, exactly one runs", () =>
  scenario("T3", async (s) => {
    const included = (amount: number) =>
      s.given(
        `included AI of ${amount}`,
        s.cire.call("setIncluded", {
          group: "group_a",
          amount,
          owner: "profile_a",
          free: false,
        }),
      );
    await included(5_000);
    await s.given("a first call", s.runAnswered({ callId: "call_before" }));
    await included(COST + s.hold);

    const answerTheWinner = s.provider.nextWhenTold(ANSWER);
    const twin = (callId: string) =>
      s.ai.cire.call("run", {
        callId,
        profile: "profile_a",
        group: "group_a",
        feature: "probe",
        input: { text: TEXT },
        asked: true,
      });
    const both = [twin("call_1"), twin("call_2")];
    expect(await Promise.race(both)).toEqual(refused("limit_reached"));
    answerTheWinner();
    const answers = (await Promise.all(both)).toSorted((a, b) => Number(b.ok) - Number(a.ok));
    s.note("two at once, the answered one first", answers);
    expect(answers).toEqual([answered("included"), refused("limit_reached")]);

    expect(s.provider.requests).toHaveLength(2);
    expect((await s.rows("calls")).map(({ outcome, charged }) => [outcome, charged])).toEqual([
      ["ok", COST],
      ["ok", COST],
    ]);
    expect(await s.totals()).toEqual({ spent: 2 * COST, freeSpent: 0, freeUse: {} });

    const groups = Array.from({ length: 10 }, (_, index) => `group_pair_${index}`);
    for (const group of groups) {
      await s.given(
        `included AI for ${group}`,
        s.cire.call("setIncluded", {
          group,
          amount: s.hold,
          owner: "profile_a",
          free: false,
        }),
      );
    }
    for (const _group of groups) s.provider.next(ANSWER);
    const pairs = await Promise.all(
      groups.map((group) =>
        Promise.all(
          ["first", "second"].map((which) =>
            s.ai.cire.call("run", {
              callId: `${group}_${which}`,
              profile: `profile_of_${group}`,
              group,
              feature: "probe",
              input: { text: TEXT },
              asked: true,
            }),
          ),
        ),
      ),
    );
    const sorted = pairs.map((pair) => pair.toSorted((a, b) => Number(b.ok) - Number(a.ok)));
    s.note("ten pairs at once, the answered one of each first", sorted);
    expect(sorted).toEqual(groups.map(() => [answered("included"), refused("limit_reached")]));
    expect(s.provider.requests).toHaveLength(12);
  }));

const SERIES = (count: number) =>
  `WITH RECURSIVE series(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM series WHERE i < ${count})`;

const SEEDED_CALLS = (count: number) =>
  `INSERT INTO calls (product, call_id, attempt, paid_by, feature, model, profile_id, group_id, fund_id, permission_id, free, free_owner, held, charged, input_tokens, output_tokens, outcome, created_at)
   ${SERIES(count)}
   SELECT 'cire', ? || i, 'seeded', 'included', 'probe', 'claude-haiku-5-5', 'profile_seeded_' || i, 'group_seeded_' || i, ?, NULL, 0, NULL, 700, 1, 10, 1, 'ok', ? FROM series`;

const UNRELATED = 1_000;

const UNRELATED_ROWS = [
  "INSERT INTO wallets (id, created_at) $ SELECT 'wallet_seeded_' || i, ? FROM series",
  "INSERT INTO funds (id, kind, wallet_id, amount, free, created_at) $ SELECT 'credits_seeded_' || i, 'credits', 'wallet_seeded_' || i, 5000, 0, ? FROM series",
  "INSERT INTO funds (id, kind, product, group_id, amount, free, owner_profile, created_at) $ SELECT 'included_seeded_' || i, 'included', 'cire', 'group_seeded_' || i, 5000, 1, 'profile_seeded_' || i, ? FROM series",
  "INSERT INTO fund_changes (source, fund_id, amount, created_at) $ SELECT 'source_seeded_' || i, 'credits_seeded_' || i, 5000, ? FROM series",
  "INSERT INTO permissions (id, wallet_id, product, loan, profile_id, group_id, monthly_limit, created_at) $ SELECT 'loan_seeded_' || i, 'wallet_seeded_' || i, 'cire', 1, 'profile_seeded_' || i, 'group_seeded_' || i, 5000, ? FROM series",
  "INSERT INTO permissions (id, wallet_id, product, loan, profile_id, monthly_limit, created_at) $ SELECT 'approval_seeded_' || i, 'wallet_seeded_' || i, 'cire', 0, 'profile_seeded_' || i, 5000, ? FROM series",
].map((sql) => sql.replace("$", SERIES(UNRELATED)));

test("T3: a hold binds fewer than 100 parameters, and unrelated calls, funds and loans add nothing to what it reads", () =>
  scenario("T3 rows", async (s) => {
    await s.given(
      "included AI too small to pay",
      s.cire.call("setIncluded", {
        group: "group_a",
        amount: 1,
        owner: "profile_a",
        free: false,
      }),
    );
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 5_000_000 });
    await s.givenLoan({
      wallet: "wallet_b",
      profile: "profile_b",
      group: "group_a",
      credits: 5_000_000,
    });

    const holdReads = async (callId: string) => {
      const { db, batches } = measuredD1(s.ai.db);
      s.provider.next(ANSWER);
      const answer = await runHere(
        s.ai,
        {
          callId,
          profile: "profile_a",
          group: "group_a",
          feature: "probe",
          input: { text: TEXT },
          asked: true,
        },
        db,
      );
      expect(answer).toEqual(answered("own"));
      const holds = batchesOf(batches, "hold");
      expect(holds).toHaveLength(1);
      const [hold = []] = holds;
      expect(Math.max(...hold.map(({ parameters }) => parameters))).toBeLessThan(100);
      return hold.reduce((all, { rowsRead }) => all + rowsRead, 0);
    };

    const alone = await holdReads("call_alone");
    s.note("rows a hold reads in a small database", alone);

    await s.execute(SEEDED_CALLS(1_000), "today_", "fund_elsewhere", now());
    const besideToday = await holdReads("call_beside_today");
    s.note("rows a hold reads beside 1,000 calls today", besideToday);
    expect(besideToday).toBeLessThan(alone + 100);

    for (const sql of UNRELATED_ROWS) await s.execute(sql, now());
    const besideOthers = await holdReads("call_beside_others");
    s.note("rows a hold reads beside 1,000 unrelated funds, loans and fund changes", besideOthers);
    expect(besideOthers).toBeLessThan(alone + 100);

    const { fund_id: fund } = await s.callRow("call_alone");
    await s.execute(SEEDED_CALLS(10_000), "old_", String(fund), monthStart() - 40 * DAY);
    s.note("rows a hold reads on a fund that paid 10,000 old calls", await holdReads("call_old"));
    expect(s.provider.refused).toEqual([]);
  }));

test("T4: who pays is priced at the feature's largest input", () =>
  scenario("T4 largest", async (s) => {
    const whoPaysWith = async (amount: number) => {
      await s.given(
        `included AI of ${amount}`,
        s.cire.call("setIncluded", { group: "group_a", amount, owner: "profile_a", free: false }),
      );
      return s.cire.call("whoPays", {
        profile: "profile_a",
        group: "group_a",
        feature: "probe",
        asked: true,
      });
    };
    expect(await whoPaysWith(LARGEST - 1)).toEqual(refused("limit_reached"));
    expect(await whoPaysWith(LARGEST)).toEqual({ ok: true, paidBy: "included" });
  }));

test("T4: included AI pays first, then the person's own, then a loan, and within each the plan before the credits", () =>
  scenario("T4", async (s) => {
    const H = s.hold;
    const plan = (wallet: string, source: string, startsAt: number, endsAt: number) =>
      s.given(source, s.addFunds({ wallet, kind: "plan", amount: H, source, startsAt, endsAt }));
    const fundOf = (added: Awaited<ReturnType<typeof plan>>) => (added.ok ? added.fund : "none");

    const newer = await s.givenLoan({
      wallet: "wallet_newer",
      profile: "profile_newer",
      group: "group_a",
    });
    const older = await s.givenLoan({
      wallet: "wallet_older",
      profile: "profile_older",
      group: "group_a",
    });
    const rename = "UPDATE permissions SET id = ?, created_at = ? WHERE id = ?";
    await s.execute(rename, "loan_a_newer", now() - HOUR, newer);
    await s.execute(rename, "loan_z_older", now() - 2 * HOUR, older);
    const newerCredits = await s.givenCredits("wallet_newer", H, "newer credits");
    const newerPlan = await plan("wallet_newer", "newer plan", now() - DAY, now() + 5 * DAY);
    const olderCredits = await s.givenCredits("wallet_older", H, "older credits");
    const olderPlan = await plan("wallet_older", "older plan", now() - DAY, now() + 30 * DAY);

    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a" });
    const ownCredits = await s.givenCredits("wallet_a", H, "own credits");
    await plan("wallet_a", "a plan that is over", now() - 40 * DAY, now() - 10 * DAY);
    await plan("wallet_a", "a plan to come", now() + 10 * DAY, now() + 40 * DAY);
    const endsLater = await plan("wallet_a", "ends later", now() - DAY, now() + 20 * DAY);
    const endsSooner = await plan("wallet_a", "ends sooner", now() - DAY, now() + 10 * DAY);

    await s.given(
      "included AI",
      s.cire.call("setIncluded", { group: "group_a", amount: H, owner: "profile_a", free: false }),
    );
    const included = (await s.rows("funds")).find(({ kind }) => kind === "included");

    const paidBy: unknown[] = [];
    for (let call = 1; call <= 8; call += 1) {
      const answer = await s.runAnswered({ callId: `call_${call}` });
      paidBy.push(answer.ok ? answer.paidBy : answer.error);
    }
    expect(paidBy).toEqual([
      "included",
      "own",
      "own",
      "own",
      "shared",
      "shared",
      "shared",
      "shared",
    ]);
    const paying = await s.rows("calls");
    expect(paying.map(({ fund_id }) => fund_id)).toEqual([
      included?.id,
      fundOf(endsSooner),
      fundOf(endsLater),
      ownCredits,
      fundOf(olderPlan),
      olderCredits,
      fundOf(newerPlan),
      newerCredits,
    ] as string[]);
    expect(paying.slice(4).map(({ permission_id }) => permission_id)).toEqual([
      "loan_z_older",
      "loan_z_older",
      "loan_a_newer",
      "loan_a_newer",
    ]);
    expect(await s.run({ callId: "call_9" })).toEqual(refused("limit_reached"));
    expect(s.provider.requests).toHaveLength(8);
  }));

test("T5: a loan stops at its monthly limit, pays again in a new month, and stops at once when ended", () =>
  scenario("T5", async (s) => {
    const loan = {
      wallet: "wallet_lender",
      product: "cire",
      profile: "profile_lender",
      group: "group_a",
    } as const;
    const id = await s.givenLoan({
      ...loan,
      monthlyLimit: COST + s.hold,
      credits: 100_000,
    });

    expect(await s.runAnswered({ callId: "call_1" })).toEqual(answered("shared"));
    expect(await s.runAnswered({ callId: "call_2" })).toEqual(answered("shared"));
    expect(await s.run({ callId: "call_3" })).toEqual(refused("limit_reached"));
    expect(s.provider.requests).toHaveLength(2);

    const [first, second] = [await s.callRow("call_1"), await s.callRow("call_2")];
    const usage = await s.account.call("usage", { wallet: "wallet_lender" });
    expect(usage).toMatchObject({
      ok: true,
      funds: [{ kind: "credits", left: 100_000 - 2 * COST }],
      permissions: [{ id, loan: true, group: "group_a", used: 2 * COST, endedAt: null }],
    });
    expect(usage.ok ? usage.calls.length : 0).toBe(2);
    expect(usage).toMatchObject({
      calls: expect.arrayContaining([
        expect.objectContaining({ profile: "profile_a", charged: COST, at: first.created_at }),
        expect.objectContaining({ profile: "profile_a", charged: COST, at: second.created_at }),
      ]),
    });
    const lenderSees = JSON.stringify(usage);
    expect(["call_1", "call_2", TEXT].filter((hidden) => lenderSees.includes(hidden))).toEqual([]);

    for (const call of ["call_1", "call_2"]) await s.backdate(call, monthStart());
    expect(await s.run({ callId: "call_4" })).toEqual(refused("limit_reached"));
    for (const call of ["call_1", "call_2"]) await s.backdate(call, monthStart() - 1);
    expect(await s.account.call("usage", { wallet: "wallet_lender" })).toMatchObject({
      ok: true,
      funds: [{ kind: "credits", left: 100_000 - 2 * COST }],
      permissions: [{ id, used: 0 }],
    });
    expect(await s.runAnswered({ callId: "call_5" })).toEqual(answered("shared"));

    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = s.run({ callId: "call_6" });
    expect(await s.provider.arrived(4)).toBe(true);
    expect(await s.run({ callId: "call_7" })).toEqual(refused("limit_reached"));
    expect(await s.account.call("lend", { ...loan, monthlyLimit: 100_000 })).toEqual({
      ok: true,
      permission: id,
    });
    expect(
      await s.cire.call("whoPays", {
        profile: "profile_a",
        group: "group_a",
        feature: "probe",
        asked: true,
      }),
    ).toEqual({ ok: true, paidBy: "shared" });
    expect(
      await s.account.call("endPermission", { wallet: "wallet_lender", permission: id }),
    ).toEqual({ ok: true });
    expect(NO_MONEY).toContain(errorOf(await s.run({ callId: "call_8" })));
    answerTheCall();
    expect(await running).toEqual(answered("shared"));
    expect(await s.callRow("call_6")).toMatchObject({ outcome: "ok", charged: COST });
    expect(s.provider.requests).toHaveLength(4);
  }));

test("T5: cire ends one lender's loan to a group when they leave it, or every lender's in one call", () =>
  scenario("T5 endings", async (s) => {
    const lend = (lender: string, group: string) =>
      s.givenLoan({ wallet: `wallet_${lender}`, profile: `profile_${lender}`, group });
    const older = await lend("older", "group_a");
    const newer = await lend("newer", "group_a");
    const elsewhere = await lend("older", "group_b");
    await s.givenCredits("wallet_older", 100_000, "older credits");
    await s.givenCredits("wallet_newer", 100_000, "newer credits");
    await s.execute("UPDATE permissions SET created_at = ? WHERE id = ?", now() - HOUR, older);

    expect(await s.runAnswered({ callId: "call_1" })).toEqual(answered("shared"));
    const left = { group: "group_a", profile: "profile_older" };
    expect(await s.cire.call("endAccess", { loans: [left], groups: [] })).toEqual({ ok: true });
    expect(await s.runAnswered({ callId: "call_2" })).toEqual(answered("shared"));
    expect((await s.rows("calls")).map(({ permission_id }) => permission_id)).toEqual([
      older,
      newer,
    ]);

    await s.execute("UPDATE permissions SET ended_at = ? WHERE id = ?", now() - MINUTE, older);
    const before = await s.rows("permissions");
    await s.cire.call("endAccess", { loans: [left], groups: [] });
    expect(await s.rows("permissions")).toEqual(before);
    const both = [left, { group: "group_a", profile: "profile_newer" }];
    expect(await s.cire.call("endAccess", { loans: both, groups: [] })).toEqual({ ok: true });
    expect(await s.rows("permissions")).toEqual(
      before.map((row) =>
        row.id === newer ? Object.assign({}, row, { ended_at: expect.any(Number) }) : row,
      ),
    );
    const ended = await s.rows("permissions");
    await s.account.call("endPermission", { wallet: "wallet_older", permission: older });
    expect(await s.rows("permissions")).toEqual(ended);
    expect(NO_MONEY).toContain(errorOf(await s.run({ callId: "call_3" })));
    expect(await s.runAnswered({ callId: "call_4", group: "group_b" })).toEqual(answered("shared"));
    expect((await s.callRow("call_4")).permission_id).toBe(elsewhere);
  }));

test("T5: a lender sees the last 100 calls, newest first", () =>
  scenario("T5 usage", async (s) => {
    const permission = await s.givenLoan({
      wallet: "wallet_lender",
      profile: "profile_lender",
      group: "group_a",
    });
    const fund = await s.givenCredits("wallet_lender", 100_000, "credits");
    const start = now() - HOUR;
    await s.execute(
      `INSERT INTO calls (product, call_id, attempt, paid_by, feature, model, profile_id, group_id, fund_id, permission_id, free, held, charged, input_tokens, output_tokens, outcome, created_at)
       ${SERIES(120)}
       SELECT 'cire', 'seeded_' || i, 'seeded', 'shared', 'probe', 'claude-haiku-5-5', 'profile_a', 'group_a', ?, ?, 0, 700, 1 + (i * 37) % 120, 10, 1, 'ok', ? + 1000 * (1 + (i * 37) % 120) FROM series`,
      fund,
      permission,
      start,
    );
    const usage = await s.ai.account.call("usage", { wallet: "wallet_lender" });
    const seen = usage.ok ? usage.calls.map(({ charged, at }) => [charged, at - start]) : [];
    s.note("the charges of the calls a lender sees", seen);
    expect(seen).toEqual(
      Array.from({ length: 100 }, (_, index) => [120 - index, 1_000 * (120 - index)]),
    );
  }));

test("T6: a call answered after midnight corrects the day it began on", () =>
  scenario("T6 midnight", async (s) => {
    await s.given(
      "free included AI",
      s.cire.call("setIncluded", {
        group: "group_a",
        amount: 100_000,
        owner: "profile_owner",
        free: true,
      }),
    );
    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = s.run({ callId: "call_1" });
    expect(await s.provider.arrived(1), "the call reached the provider").toBe(true);

    const began = Number((await s.callRow("call_1")).created_at);
    const day = Math.floor(began / DAY);
    await s.backdate("call_1", began - DAY);
    await s.execute("UPDATE day_spend SET day = day - 1");
    await s.execute("INSERT INTO day_spend (day, spent, free_spent) VALUES (?, 5000, 3000)", day);
    answerTheCall();
    expect(await running).toEqual(answered("included"));
    expect(await s.rows("day_spend")).toEqual([
      { day: day - 1, spent: COST, free_spent: COST },
      { day, spent: 5_000, free_spent: 3_000 },
    ]);
  }));

test("T6: a repeated callId is not charged twice, and a hold settles once", () =>
  scenario("T6", async (s) => {
    const included = (amount: number) =>
      s.cire.call("setIncluded", {
        group: "group_a",
        amount,
        owner: "profile_owner",
        free: true,
      });
    await s.given("free included AI", included(100_000));
    const HELD = { spent: s.hold, freeSpent: s.hold, freeUse: { profile_owner: s.hold } };
    const CHARGED = { spent: COST, freeSpent: COST, freeUse: { profile_owner: COST } };

    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = s.run({ callId: "call_1" });
    expect(await s.provider.arrived(1)).toBe(true);
    const open = await s.callRow("call_1");
    expect(open).toMatchObject({ outcome: "open", held: s.hold, charged: 0 });
    expect(await s.totals()).toEqual(HELD);

    expect(await s.run({ callId: "call_1" })).toEqual(refused("duplicate"));
    await s.settle({
      product: "cire",
      callId: "call_1",
      attempt: "the attempt of the repeat",
      outcome: "unavailable",
      charged: 0,
      counted: 0,
      usage: null,
    });
    expect(await s.callRow("call_1")).toEqual(open);
    expect(await s.totals()).toEqual(HELD);

    answerTheCall();
    expect(await running).toEqual(answered("included"));
    const settled = await s.callRow("call_1");
    expect(settled).toMatchObject({ outcome: "ok", charged: COST });
    expect(await s.totals()).toEqual(CHARGED);

    await s.settle({
      product: "cire",
      callId: "call_1",
      attempt: String(settled.attempt),
      outcome: "declined",
      charged: 5_000,
      counted: 5_000,
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    expect(await s.callRow("call_1")).toEqual(settled);
    expect(await s.totals()).toEqual(CHARGED);

    expect(await s.run({ callId: "call_1" })).toEqual(refused("duplicate"));
    expect(await included(0)).toEqual({ ok: true });
    expect(await s.run({ callId: "call_1" })).toEqual(refused("duplicate"));
    expect(s.provider.requests).toHaveLength(1);
    expect(await s.callRow("call_1")).toEqual(settled);
    expect(await s.totals()).toEqual(CHARGED);
  }));

test("T11: a suggestion nobody asked for is refused once included AI runs out, although the person has their own AI and a loan", () =>
  scenario("T11", async (s) => {
    await s.given(
      "included AI for one call",
      s.cire.call("setIncluded", {
        group: "group_a",
        amount: s.hold,
        owner: "profile_a",
        free: false,
      }),
    );
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 100_000 });
    await s.givenLoan({
      wallet: "wallet_lender",
      profile: "profile_lender",
      group: "group_a",
      credits: 100_000,
    });

    expect(await s.runAnswered({ callId: "call_1", asked: false })).toEqual(answered("included"));
    expect(await s.run({ callId: "call_2", asked: false })).toEqual(refused("limit_reached"));
    const who = { profile: "profile_a", group: "group_a", feature: "probe" };
    expect(await s.cire.call("whoPays", { ...who, asked: false })).toEqual(
      refused("limit_reached"),
    );
    expect(s.provider.requests).toHaveLength(1);

    expect(await s.cire.call("whoPays", { ...who, asked: true })).toEqual({
      ok: true,
      paidBy: "own",
    });
    expect(await s.runAnswered({ callId: "call_3", asked: true })).toEqual(answered("own"));
  }));

test("T12: one person's free weddings stop at the person's limit, a new one after a deletion adds nothing, and all of them stop at the daily limit while a Gold wedding runs", () =>
  scenario(
    "T12",
    async (s) => {
      const setIncluded = (group: string, amount: number, owner: string, free: boolean) =>
        s.cire.call("setIncluded", { group, amount, owner, free });
      const givenFree = (group: string, owner: string) =>
        s.given(`free AI for ${group}`, setIncluded(group, 100_000, owner, true));
      const runFor = (group: string) => s.runAnswered({ callId: `call_${group}`, group });
      const refusedFor = (group: string) => s.run({ callId: `call_${group}_refused`, group });

      for (const group of ["group_1", "group_2", "group_3"]) await givenFree(group, "owner_1");
      expect(await runFor("group_1")).toEqual(answered("included"));
      expect(await runFor("group_2")).toEqual(answered("included"));
      expect(await refusedFor("group_3")).toEqual(refused("limit_reached"));

      expect(await s.cire.call("endAccess", { loans: [], groups: ["group_1"] })).toEqual({
        ok: true,
      });
      await givenFree("group_4", "owner_1");
      expect(await refusedFor("group_4")).toEqual(refused("limit_reached"));

      await givenFree("group_5", "owner_2");
      expect(await runFor("group_5")).toEqual(answered("included"));
      await givenFree("group_6", "owner_3");
      expect(await runFor("group_6")).toEqual(answered("included"));
      await givenFree("group_7", "owner_4");
      expect(await refusedFor("group_7")).toEqual(refused("limit_reached"));
      expect(await s.totals()).toEqual({
        spent: 4 * COST,
        freeSpent: 4 * COST,
        freeUse: { owner_1: 2 * COST, owner_2: COST, owner_3: COST },
      });

      await s.given("Gold AI", setIncluded("group_gold", 100_000, "owner_4", false));
      expect(await runFor("group_gold")).toEqual(answered("included"));

      const before = await s.rows("funds");
      expect(await setIncluded("group_3", 100_000, "owner_1", true)).toEqual({ ok: true });
      expect(await s.rows("funds")).toEqual(before);

      expect(await setIncluded("group_3", 200_000, "owner_1", false)).toEqual({ ok: true });
      expect(await runFor("group_3")).toEqual(answered("included"));
      expect(await setIncluded("group_3", 100, "owner_1", false)).toEqual({ ok: true });
      expect(await s.run({ callId: "call_lowered", group: "group_3" })).toEqual(
        refused("limit_reached"),
      );
      expect(await setIncluded("group_3", COST + s.hold, "owner_1", false)).toEqual({ ok: true });
      expect(await s.runAnswered({ callId: "call_raised", group: "group_3" })).toEqual(
        answered("included"),
      );
      expect(await s.totals()).toEqual({
        spent: 7 * COST,
        freeSpent: 4 * COST,
        freeUse: { owner_1: 2 * COST, owner_2: COST, owner_3: COST },
      });
    },
    (hold) => ({
      AI_FREE_OWNER_CAP: String(COST + hold),
      AI_FREE_DAILY_CAP: String(3 * COST + hold),
    }),
  ));
