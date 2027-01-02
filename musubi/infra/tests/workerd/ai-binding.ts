import { afterAll, expect, expectTypeOf, test } from "vitest";

import { now } from "../../../../osn/api/src/lib/clock";
import type { AiAccountBinding } from "../../../../osn/api/src/services/ai-account";
import { scrubbed, traceOf, writeProof } from "../../../../shared/infra/tests/support/ai-proof";
import type { AiAccountCalls } from "../../../ai/src/contract";
import { AI_WORKER } from "./ai-worker";
import { booted, OPERATOR_SECRET, ORIGIN } from "./bound";
import {
  accountsLeft,
  endGrace,
  exported,
  insert,
  osnDb,
  type Person,
  runCron,
  signUp,
} from "./person";

const proof: Record<string, unknown> = {};
const profileIds = new Set<string>();
const walletIds = new Set<string>();

afterAll(() => writeProof("osn.json", proof));

const aiDb = () => booted.mf.getD1Database("DB", AI_WORKER);

const health = async () => {
  const response = await booted.mf.dispatchFetch(`${ORIGIN}/health/ai`, {
    headers: {
      authorization: `Bearer ${booted.secrets.INTERNAL_SERVICE_SECRET}`,
      "cf-connecting-ip": "198.51.100.7",
    },
  });
  return { status: response.status, body: await response.json() };
};

test("osn-api's health check reads the Musubi AI Worker's database over the binding, and says so when it cannot", async () => {
  expect(await health()).toEqual({ status: 200, body: { ok: true } });
  const db = await aiDb();
  await db.prepare("ALTER TABLE wallets RENAME TO wallets_away").run();
  expect(await health()).toEqual({ status: 503, body: { ok: false } });
  await db.prepare("ALTER TABLE wallets_away RENAME TO wallets").run();
  expect(await health()).toEqual({ status: 200, body: { ok: true } });
});

test("osn-api's scheduled run expires the Musubi AI Worker's open calls over the binding", async () => {
  expectTypeOf<AiAccountCalls>().toExtend<AiAccountBinding>();
  const db = await aiDb();
  await db
    .prepare(
      `INSERT INTO calls (product, call_id, attempt, paid_by, feature, model, fund_id, free, held, outcome, created_at)
        VALUES ('cire', 'call_1', 'attempt_1', 'included', 'probe', 'claude-haiku-5-5', 'fund_1', 0, 700, 'open', (unixepoch() - 7200) * 1000)`,
    )
    .run();
  await runCron();
  await expect
    .poll(async () => await db.prepare("SELECT outcome FROM calls").first<string>("outcome"), {
      timeout: 10_000,
    })
    .toBe("expired");
});

interface Opened {
  readonly wallet: string;
  readonly permission: string;
}

async function openWallet(profileId: string): Promise<Opened> {
  const response = await booted.mf.dispatchFetch(`${ORIGIN}/internal/ai/wallet`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${OPERATOR_SECRET}`,
      "cf-connecting-ip": "198.51.100.8",
      "content-type": "application/json",
    },
    body: JSON.stringify({ profileId, monthlyLimit: 500_000 }),
  });
  const body = (await response.json()) as Opened;
  expect({ status: response.status, body }).toEqual({
    status: 200,
    body: { wallet: expect.stringMatching(/./), permission: expect.stringMatching(/./) },
  });
  walletIds.add(body.wallet);
  return body;
}

const waiting = async () => {
  const db = await osnDb();
  const { results } = await db
    .prepare("SELECT kind, id, failed_at FROM ai_forgets ORDER BY kind, id")
    .all<{ kind: string; id: string; failed_at: number | null }>();
  return results.map(({ kind, id, failed_at }) => ({ kind, id, failed: failed_at !== null }));
};

const tracesOf = async (ids: Readonly<Record<string, string>>) => {
  const db = await aiDb();
  return Object.fromEntries(
    await Promise.all(
      Object.entries(ids).map(async ([id, name]) => [name, await traceOf(db, id)] as const),
    ),
  );
};

const foundIn = (traces: Awaited<ReturnType<typeof tracesOf>>) =>
  Object.fromEntries(Object.entries(traces).map(([name, { found }]) => [name, found]));

async function openFor({ profiles: [a, b] }: Person) {
  for (const profile of [a, b]) profileIds.add(profile);
  const [first, second] = [await openWallet(a), await openWallet(b)];
  expect(second.wallet).toBe(first.wallet);
  const ids = { [first.wallet]: "wallet", [a]: "profile a", [b]: "profile b" };
  const approvals = { [first.permission]: "approval a", [second.permission]: "approval b" };
  return { wallet: first.wallet, ids, names: { ...ids, ...approvals } };
}

const TABLES = [
  "calls",
  "day_spend",
  "free_use",
  "fund_changes",
  "funds",
  "permissions",
  "wallets",
];

async function spendsAs(wallet: string, [first, second]: Person["profiles"]): Promise<void> {
  const db = await aiDb();
  const created_at = now().epochMilliseconds;
  const fund = "fund_ai_proof";
  await insert(db, "funds", {
    id: fund,
    kind: "credits",
    wallet_id: wallet,
    amount: 5_000_000,
    free: 0,
    created_at,
  });
  await insert(db, "fund_changes", {
    source: "purchase_ai_proof",
    fund_id: fund,
    amount: 5_000_000,
    created_at,
  });
  await insert(db, "free_use", { product: "cire", profile_id: first, spent: 700 });
  await insert(db, "calls", {
    product: "cire",
    call_id: "call_ai_proof",
    attempt: "attempt_ai_proof",
    paid_by: "own",
    feature: "probe",
    model: "claude-haiku-5-5",
    profile_id: second,
    group_id: "wed_of_somebody",
    fund_id: fund,
    free: 0,
    held: 700,
    charged: 300,
    counted: 300,
    input_tokens: 20,
    output_tokens: 10,
    outcome: "ok",
    created_at,
  });
}

test("an account whose wallet the operator opened exports its Musubi AI rows, and its hard delete leaves no id of it in the Worker's database", async () => {
  const person: Person = {
    account: "acc_ai_proof",
    profiles: ["usr_ai_proof_a", "usr_ai_proof_b"],
  };
  await signUp(person);
  const { wallet, ids, names } = await openFor(person);
  await spendsAs(wallet, person.profiles);

  const rows = scrubbed(await exported(person, "musubi_ai"), names);
  const before = await tracesOf(ids);
  Object.assign(proof, { export: rows, "in the AI database before the deletion": foundIn(before) });
  const approval = (of: "a" | "b") => ({
    section: "musubi_ai.permissions",
    record: {
      id: `<approval ${of}>`,
      product: "cire",
      loan: false,
      profile: `<profile ${of}>`,
      group: null,
      monthlyLimit: 500_000,
      used: 0,
      endedAt: null,
    },
  });
  expect(rows).toEqual([
    {
      section: "musubi_ai.funds",
      record: {
        kind: "credits",
        group: null,
        amount: 5_000_000,
        startsAt: null,
        endsAt: null,
        createdAt: "<time>",
      },
    },
    {
      section: "musubi_ai.fund_changes",
      record: { source: "purchase_ai_proof", amount: 5_000_000, createdAt: "<time>" },
    },
    approval("a"),
    approval("b"),
    {
      section: "musubi_ai.free_use",
      record: { product: "cire", profile: "<profile a>", spent: 700 },
    },
    {
      section: "musubi_ai.calls",
      record: {
        ranBy: "you",
        feature: "probe",
        model: "claude-haiku-5-5",
        paidBy: "own",
        group: "wed_of_somebody",
        charged: 300,
        inputTokens: 20,
        outputTokens: 10,
        outcome: "ok",
        at: "<time>",
      },
    },
  ]);
  expect(before).toEqual({
    wallet: { searched: TABLES, found: { funds: 1, permissions: 2, wallets: 1 } },
    "profile a": {
      searched: TABLES,
      found: { free_use: 1, permissions: 1 },
    },
    "profile b": { searched: TABLES, found: { calls: 1, permissions: 1 } },
  });

  await endGrace(person);
  await runCron();
  await expect
    .poll(async () => ({ left: await accountsLeft(person), waiting: await waiting() }), {
      timeout: 15_000,
    })
    .toEqual({ left: 0, waiting: [] });
  const after = await tracesOf(ids);
  Object.assign(proof, { "in the AI database after the deletion": after });
  const nowhere = { searched: TABLES, found: {} };
  expect(after).toEqual({ wallet: nowhere, "profile a": nowhere, "profile b": nowhere });
});

test("a deletion the Worker cannot take keeps its rows queued, and the next run forgets them", async () => {
  const person: Person = {
    account: "acc_ai_later",
    profiles: ["usr_ai_later_a", "usr_ai_later_b"],
  };
  await signUp(person);
  const { ids } = await openFor(person);
  const queued = (failed: boolean) => [
    { kind: "profile", id: "<profile a>", failed },
    { kind: "profile", id: "<profile b>", failed },
    { kind: "wallet", id: "<wallet>", failed },
  ];
  const state = async () =>
    scrubbed({ left: await accountsLeft(person), waiting: await waiting() }, ids);

  const db = await aiDb();
  await endGrace(person);
  await db.prepare("ALTER TABLE wallets RENAME TO wallets_away").run();
  await runCron();
  await expect.poll(state, { timeout: 15_000 }).toEqual({ left: 0, waiting: queued(true) });
  const refused = { osn: await state(), ai: foundIn(await tracesOf(ids)) };

  await db.prepare("ALTER TABLE wallets_away RENAME TO wallets").run();
  await runCron();
  await expect.poll(state, { timeout: 15_000 }).toEqual({ left: 0, waiting: [] });
  const next = { osn: await state(), ai: foundIn(await tracesOf(ids)) };
  Object.assign(proof, {
    "a run the Worker could not take": refused,
    "the run after it": next,
  });
  expect(refused.ai).toEqual({
    wallet: { permissions: 2, wallets_away: 1 },
    "profile a": { permissions: 1 },
    "profile b": { permissions: 1 },
  });
  expect(next.ai).toEqual({ wallet: {}, "profile a": {}, "profile b": {} });
});

/** Each id these cases gave the Musubi AI Worker: two wallets, four profiles, a wedding and two calls. */
export const aiMarks = (): readonly string[] => [
  ...walletIds,
  ...profileIds,
  "wed_of_somebody",
  "call_1",
  "call_ai_proof",
];
