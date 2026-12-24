import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { importKeyFromJwk } from "@shared/crypto/jwk";
import { afterAll, beforeAll, expect, expectTypeOf, test } from "vitest";

import { now, toEpochSeconds } from "../../../../osn/api/src/lib/clock";
import type { AiAccountBinding } from "../../../../osn/api/src/services/ai-account";
import { hashSessionToken, signJwt } from "../../../../osn/api/src/services/auth/helpers";
import { scrubbed, traceOf, writeProof } from "../../../../shared/infra/tests/support/ai-proof";
import type { AiAccountCalls } from "../../../ai/src/contract";
import { AI_WORKER } from "./ai-worker";
import { bootOsnApi, osnApiOf, type Booted } from "./boot";
import { buildMusubiWorker } from "./build";

const OPERATOR_SECRET = "operator-".repeat(4);
const CRON = "0 */6 * * *";
const ORIGIN = "https://id.example.test";

let work: string;
let booted: Booted;
const proof: Record<string, unknown> = {};
const profileIds = new Set<string>();
const walletIds = new Set<string>();

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "musubi-ai-binding-"));
  const [osnApi, ai] = [join(work, "osn-api"), join(work, "musubi-ai")];
  const built = buildMusubiWorker("OsnApi", "dev", osnApi);
  booted = await bootOsnApi(
    osnApi,
    built,
    "dev",
    { outdir: ai, built: buildMusubiWorker("MusubiAi", "dev", ai) },
    { OSN_AI_OPERATOR_SECRET: OPERATOR_SECRET },
  );
}, 600_000);

afterAll(async () => {
  writeProof("osn.json", proof);
  await booted?.mf.dispose();
  rmSync(work, { recursive: true, force: true });
});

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
  const worker = await booted.mf.getWorker();
  await worker.scheduled({ cron: CRON });
  await expect
    .poll(async () => await db.prepare("SELECT outcome FROM calls").first<string>("outcome"), {
      timeout: 10_000,
    })
    .toBe("expired");
});

interface Person {
  readonly account: string;
  readonly profiles: readonly [string, string];
}

const nowSeconds = () => toEpochSeconds(now());

const osnDb = () => booted.mf.getD1Database("DB", "osn-api");

async function insert(
  db: Awaited<ReturnType<typeof osnDb>>,
  table: string,
  row: Readonly<Record<string, string | number | null>>,
): Promise<void> {
  const names = Object.keys(row);
  await db
    .prepare(`INSERT INTO ${table} (${names}) VALUES (${names.map(() => "?")})`)
    .bind(...Object.values(row))
    .run();
}

async function signUp({ account, profiles }: Person): Promise<void> {
  const db = await osnDb();
  const [created_at, updated_at] = [nowSeconds(), nowSeconds()];
  await insert(db, "accounts", {
    id: account,
    email: `${account}@example.test`,
    passkey_user_id: `pku_${account}`,
    created_at,
    updated_at,
  });
  for (const [index, id] of profiles.entries()) {
    profileIds.add(id);
    // oxlint-disable-next-line no-await-in-loop -- the default profile goes in first
    await insert(db, "users", {
      id,
      account_id: account,
      handle: id.replace("usr_", ""),
      is_default: index === 0 ? 1 : 0,
      created_at,
      updated_at,
    });
  }
}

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

async function exported({ account, profiles }: Person): Promise<readonly unknown[]> {
  const session = "ses_the_test_signs_in_with";
  const family = "sfam_ai_proof";
  const signedInAt = nowSeconds();
  await insert(await osnDb(), "sessions", {
    id: hashSessionToken(session),
    account_id: account,
    family_id: family,
    expires_at: signedInAt + 3_600,
    created_at: signedInAt,
    authenticated_at: signedInAt,
    last_used_at: signedInAt,
  });
  const key = await importKeyFromJwk(
    JSON.parse(atob(booted.secrets.OSN_JWT_PRIVATE_KEY ?? "")) as Record<string, unknown>,
  );
  const issuer = String(osnApiOf("dev").vars.OSN_ISSUER_URL);
  const access = { sub: profiles[0], aud: "osn-access", email: "", handle: "", scope: "" };
  const stepUp = {
    sub: account,
    aud: "osn-step-up",
    amr: ["otp"],
    jti: crypto.randomUUID(),
    purpose: "account_export",
    osn_fam: family,
  };
  const response = await booted.mf.dispatchFetch(`${ORIGIN}/account/export`, {
    headers: {
      authorization: `Bearer ${await signJwt(access, key, "test", 300, issuer)}`,
      "x-step-up-token": await signJwt(stepUp, key, "test", 300, issuer),
      cookie: `__Host-osn_session=${session}`,
      "cf-connecting-ip": "198.51.100.9",
    },
  });
  const text = await response.text();
  expect({ status: response.status, refusal: response.ok ? null : text }).toEqual({
    status: 200,
    refusal: null,
  });
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { readonly section?: string })
    .filter(({ section }) => section?.startsWith("musubi_ai") ?? false);
}

async function endGrace({ account }: Person): Promise<void> {
  const db = await osnDb();
  const past = nowSeconds() - 60;
  await db.prepare("UPDATE accounts SET deleted_at = ? WHERE id = ?").bind(past, account).run();
  await insert(db, "deletion_jobs", {
    account_id: account,
    soft_deleted_at: past,
    hard_delete_at: past,
    pulse_done_at: past,
    zap_done_at: past,
    cire_done_at: past,
    job_id: `job_${account}`,
  });
}

const runCron = async () => {
  const worker = await booted.mf.getWorker("osn-api");
  await worker.scheduled({ cron: CRON });
};

const waiting = async () => {
  const db = await osnDb();
  const { results } = await db
    .prepare("SELECT kind, id, failed_at FROM ai_forgets ORDER BY kind, id")
    .all<{ kind: string; id: string; failed_at: number | null }>();
  return results.map(({ kind, id, failed_at }) => ({ kind, id, failed: failed_at !== null }));
};

const accountsLeft = async ({ account }: Person) => {
  const db = await osnDb();
  return await db
    .prepare("SELECT count(*) AS held FROM accounts WHERE id = ?")
    .bind(account)
    .first<number>("held");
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

  const rows = scrubbed(await exported(person), names);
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

test("what osn-api and the Musubi AI Worker logged holds no wallet, profile, wedding or call id", () => {
  const logs = booted.logs.join("");
  expect(logs).toContain("Musubi AI forget failed");
  expect(logs).toContain("musubi_ai: the database failed");
  expect({ wallets: walletIds.size, profiles: profileIds.size }).toEqual({
    wallets: 2,
    profiles: 4,
  });
  const ids = [...walletIds, ...profileIds, "wed_of_somebody", "call_1", "call_ai_proof"];
  expect(ids.filter((id) => logs.includes(id))).toEqual([]);
});
