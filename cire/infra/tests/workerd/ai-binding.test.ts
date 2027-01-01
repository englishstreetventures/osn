import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { Temporal } from "@shared/temporal";
import { afterAll, beforeAll, expect, test } from "vitest";

import type { AiAccountCalls, CireAiCalls } from "../../../../musubi/ai/src/contract";
import { AI_WORKER } from "../../../../musubi/infra/tests/workerd/ai-worker";
import { buildMusubiWorker } from "../../../../musubi/infra/tests/workerd/build";
import { scrubbed, traceOf, writeProof } from "../../../../shared/infra/tests/support/ai-proof";
import { createStandIn, PROBE_REPLY } from "../../../../tools/local-ai/src/outbound";
import { AI_CALLER_WORKER, bootCireApi, cireApiOf, secretNamesOf, type Booted } from "./boot";
import { buildCireApi } from "./build";

const PROBE_SECRET = "ai-probe-".repeat(4);
const PROVIDER_KEY = "stand-in-key";
const PAYER = "usr_ai_payer";
const STRANGER = "usr_ai_stranger";
const LEAVER = "usr_ai_leaver";
const OWNER = "usr_ai_owner";
const LEFT = "wed_ai_left";
const PURGED = "wed_ai_purged";
const DAY_S = 86_400;
const PROBE_TEXT = "Say in one sentence that this test call worked.";
const CIRE_OWN_PURGE_AUDIT_ENTRY = /^\{\n  message: \[\n    'wedding purged',\n[\s\S]*?^\}\n/gm;

const provider = createStandIn(PROVIDER_KEY, { answersProbes: true });

let work: string;
let booted: Booted;
const proof: Record<string, unknown> = {};
const walletIds = new Set<string>();
const probeIds = new Set<string>();

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "cire-ai-binding-"));
  const [cireApi, ai] = [join(work, "cire-api"), join(work, "musubi-ai")];
  const built = buildCireApi("dev", cireApi);
  booted = await bootCireApi(cireApi, built, "dev", secretNamesOf("dev"), {
    ai: {
      outdir: ai,
      built: buildMusubiWorker("MusubiAi", "dev", ai),
      provider: { key: PROVIDER_KEY, handle: provider.handle },
    },
    extraSecrets: { CIRE_AI_PROBE_SECRET: PROBE_SECRET },
  });
}, 600_000);

afterAll(async () => {
  writeProof("cire.json", proof);
  await booted?.mf.dispose();
  rmSync(work, { recursive: true, force: true });
});

const nowSeconds = () => Math.floor(Temporal.Now.instant().epochMilliseconds / 1_000);

const aiDb = () => booted.mf.getD1Database("DB", AI_WORKER);

const cireDb = () => booted.mf.getD1Database("DB", "cire-api");

type Row = Readonly<Record<string, string | number | null>>;

async function insert(
  db: Awaited<ReturnType<typeof cireDb>>,
  table: string,
  row: Row,
): Promise<void> {
  const names = Object.keys(row);
  await db
    .prepare(`INSERT INTO ${table} (${names}) VALUES (${names.map(() => "?")})`)
    .bind(...Object.values(row))
    .run();
}

async function rowsOf(
  db: Awaited<ReturnType<typeof cireDb>>,
  query: string,
): Promise<readonly Row[]> {
  return (await db.prepare(query).all<Row>()).results;
}

async function callAi(
  binding: "CIRE" | "ACCOUNT",
  method: keyof CireAiCalls | keyof AiAccountCalls,
  input: Readonly<Record<string, unknown>>,
): Promise<void> {
  const caller = await booted.mf.getWorker(AI_CALLER_WORKER);
  const response = await caller.fetch("http://localhost/", {
    method: "POST",
    body: JSON.stringify({ binding, method, input }),
  });
  expect(await response.json()).toMatchObject({ ok: true });
}

async function openWallet(wallet: string, profile: string): Promise<void> {
  walletIds.add(wallet);
  await callAi("ACCOUNT", "openWallet", { wallet });
  await insert(await aiDb(), "funds", {
    id: `fund_of_${wallet}`,
    kind: "credits",
    wallet_id: wallet,
    amount: 5_000_000,
    free: 0,
    created_at: nowSeconds() * 1_000,
  });
  await callAi("ACCOUNT", "approve", {
    wallet,
    product: "cire",
    profile,
    monthlyLimit: 1_000_000,
  });
}

const lend = (wallet: string, profile: string, group: string) =>
  callAi("ACCOUNT", "lend", { wallet, product: "cire", profile, group, monthlyLimit: 1_000_000 });

async function wedding(
  id: string,
  seats: Readonly<Record<string, "owner" | "editor">>,
  deletedAt: number | null = null,
): Promise<void> {
  const db = await cireDb();
  const created_at = nowSeconds();
  await insert(db, "weddings", {
    id,
    slug: id.replaceAll("_", "-"),
    display_name: "A wedding",
    created_at,
    updated_at: created_at,
    deleted_at: deletedAt,
  });
  await Promise.all(
    Object.entries(seats).map(([profile, role]) =>
      insert(db, "wedding_hosts", {
        id: `whost_${id}_${profile}`,
        wedding_id: id,
        osn_profile_id: profile,
        added_by_osn_profile_id: OWNER,
        role,
        created_at,
      }),
    ),
  );
}

async function probe(profileId: string) {
  const response = await booted.mf.dispatchFetch("https://api.example.test/internal/ai/probe", {
    method: "POST",
    headers: {
      authorization: `Bearer ${PROBE_SECRET}`,
      "cf-connecting-ip": "198.51.100.7",
      "content-type": "application/json",
    },
    body: JSON.stringify({ profileId }),
  });
  return { status: response.status, body: (await response.json()) as { readonly callId: string } };
}

async function leave(profile: string, id: string): Promise<number> {
  const token = "org_the_test_signs_in_with";
  const now = nowSeconds();
  await insert(await cireDb(), "organiser_sessions", {
    id: "oss_ai_proof",
    token: createHash("sha256").update(token).digest("hex"),
    osn_profile_id: profile,
    osn_sub: "pw_ai_proof",
    profile_checked_at: now,
    expires_at: now + 3_600,
    created_at: now,
  });
  const response = await booted.mf.dispatchFetch(
    `https://api.example.test/api/organiser/weddings/${id}/hosts/me`,
    {
      method: "DELETE",
      headers: {
        cookie: `__Host-cire_org_session=${token}`,
        origin: String(cireApiOf("dev").vars.WEB_ORIGIN).split(",")[0] ?? "",
        "cf-connecting-ip": "198.51.100.8",
      },
    },
  );
  return response.status;
}

const runCron = async (cron: string) => {
  const worker = await booted.mf.getWorker("cire-api");
  await worker.scheduled({ cron });
};

const permissionsOf = async (profile: string) => {
  const rows = await rowsOf(
    await aiDb(),
    `SELECT loan, group_id, ended_at FROM permissions WHERE profile_id = '${profile}' ORDER BY loan`,
  );
  return rows.map(({ loan, group_id, ended_at }) => ({
    loan: loan === 1,
    group: group_id,
    live: ended_at === null,
  }));
};

const endings = async () =>
  rowsOf(await cireDb(), "SELECT wedding_id, profile_id FROM ai_endings ORDER BY wedding_id");

test("a probe is answered and charged to the profile's own credits, and one for a profile with no approval never leaves for the model", async () => {
  await openWallet("wallet_ai_payer", PAYER);
  const answered = await probe(PAYER);
  const refused = await probe(STRANGER);
  const calls = await rowsOf(
    await aiDb(),
    "SELECT profile_id, group_id, paid_by, feature, model, input_tokens, output_tokens, charged, outcome, call_id FROM calls",
  );
  for (const id of [answered.body.callId, refused.body.callId, String(calls[0]?.group_id)])
    probeIds.add(id);
  const names = {
    [answered.body.callId]: "call 1",
    [refused.body.callId]: "call 2",
    [String(calls[0]?.group_id)]: "group of call 1",
  };
  const seen = {
    "a probe the profile can pay for": answered,
    "a probe nobody can pay for": refused,
    "requests that reached the stand-in": provider.requests.length,
    "calls the Worker holds": calls,
  };
  Object.assign(proof, scrubbed(seen, names));
  expect(seen).toEqual({
    "a probe the profile can pay for": {
      status: 200,
      body: { callId: expect.any(String), paidBy: "own" },
    },
    "a probe nobody can pay for": {
      status: 502,
      body: { error: "no_payer", callId: expect.any(String) },
    },
    "requests that reached the stand-in": 1,
    "calls the Worker holds": [
      {
        profile_id: PAYER,
        group_id: expect.stringMatching(/^probe_/),
        paid_by: "own",
        feature: "probe",
        model: "claude-haiku-5-5",
        input_tokens: 20,
        output_tokens: 10,
        charged: 7,
        outcome: "ok",
        call_id: answered.body.callId,
      },
    ],
  });
  expect(provider.refused).toEqual([]);
  expect(JSON.stringify(answered.body)).not.toContain(PROBE_REPLY);
});

test("a host who leaves a wedding has the loan they made it ended, and keeps their own approval", async () => {
  await openWallet("wallet_ai_leaver", LEAVER);
  await lend("wallet_ai_leaver", LEAVER, LEFT);
  await wedding(LEFT, { [OWNER]: "owner", [LEAVER]: "editor" });
  const before = await permissionsOf(LEAVER);
  const status = await leave(LEAVER, LEFT);
  await expect.poll(endings, { timeout: 15_000 }).toEqual([]);
  const after = await permissionsOf(LEAVER);
  Object.assign(proof, { "a host leaves": { status, before, after, queued: await endings() } });
  const approval = { loan: false, group: null, live: true };
  expect({ status, before, after }).toEqual({
    status: 200,
    before: [approval, { loan: true, group: LEFT, live: true }],
    after: [approval, { loan: true, group: LEFT, live: false }],
  });
});

test("a wedding past its restore window is purged, and its id is then in no table of the Worker's database", async () => {
  await openWallet("wallet_ai_owner", OWNER);
  await lend("wallet_ai_owner", OWNER, PURGED);
  await callAi("CIRE", "setIncluded", {
    group: PURGED,
    amount: 1_000_000,
    owner: OWNER,
    free: true,
  });
  await insert(await aiDb(), "calls", {
    product: "cire",
    call_id: "call_ai_purged",
    attempt: "attempt_ai_purged",
    paid_by: "included",
    feature: "probe",
    model: "claude-haiku-5-5",
    profile_id: OWNER,
    group_id: PURGED,
    fund_id: "fund_ai_purged",
    free: 1,
    free_owner: OWNER,
    held: 700,
    charged: 300,
    counted: 300,
    outcome: "ok",
    created_at: nowSeconds() * 1_000,
  });
  await wedding(PURGED, { [OWNER]: "owner" }, nowSeconds() - 100 * DAY_S);
  const before = await traceOf(await aiDb(), PURGED);

  await runCron("0 4 * * *");
  await expect.poll(endings, { timeout: 15_000 }).toEqual([{ wedding_id: PURGED, profile_id: "" }]);
  const weddingsLeft = await rowsOf(
    await cireDb(),
    `SELECT id FROM weddings WHERE id = '${PURGED}'`,
  );
  await runCron("30 4 * * *");
  await expect.poll(endings, { timeout: 15_000 }).toEqual([]);
  const after = await traceOf(await aiDb(), PURGED);

  Object.assign(proof, {
    "a wedding is purged": {
      "weddings left in Cire": weddingsLeft.length,
      "in the AI database before": before.found,
      "in the AI database after": after,
    },
  });
  expect(weddingsLeft).toEqual([]);
  expect(before.found).toEqual({ calls: 1, funds: 1, permissions: 1 });
  expect(after).toEqual({
    searched: ["calls", "day_spend", "free_use", "fund_changes", "funds", "permissions", "wallets"],
    found: {},
  });
});

test("what cire-api and the Musubi AI Worker logged holds no wallet, profile, wedding or call id, and no probe text or reply", () => {
  const logs = stripVTControlCharacters(booted.logs.join(""));
  expect(logs).toContain("wedding purge sweep complete");
  expect(logs).toContain("musubi_ai: call refused");
  expect(JSON.stringify(provider.requests)).toContain(PROBE_TEXT);
  expect({ wallets: walletIds.size, probe: probeIds.size }).toEqual({ wallets: 3, probe: 3 });
  const kept = [
    ...walletIds,
    ...probeIds,
    PAYER,
    STRANGER,
    LEAVER,
    OWNER,
    LEFT,
    PURGED,
    "call_ai_purged",
    PROBE_TEXT,
    PROBE_REPLY,
  ];
  const audit = logs.match(CIRE_OWN_PURGE_AUDIT_ENTRY) ?? [];
  expect(audit).toHaveLength(1);
  const rest = logs.replace(CIRE_OWN_PURGE_AUDIT_ENTRY, "");
  expect(kept.filter((value) => rest.includes(value))).toEqual([]);
});
