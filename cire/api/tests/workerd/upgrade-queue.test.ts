import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";
import { Temporal } from "@shared/temporal";

import { DDL } from "../../src/db/setup";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { Miniflare } from "../test-helpers/miniflare";
import { BUNDLE_DIR, cireApiBundle } from "./cire-api-bundle";

setDefaultTimeout(120_000);

const API = join(import.meta.dirname, "../..");
const REPO = join(API, "../..");
const ARTIFACT = join(REPO, "e2e-artifacts/cire-settle/settle.json");
const HOST_ORIGIN = "https://host.cire.example.test";

const FORWARDED = [
  "products",
  "purchase",
  "purchaseStatus",
  "completePurchase",
  "refundPurchase",
  "acknowledgePurchase",
] as const;

const FORWARDER = `
import { WorkerEntrypoint } from "cloudflare:workers";
export class BillingService extends WorkerEntrypoint {
  async #pass(method, args) {
    const answer = await fetch(this.env.BILLING_URL + "/" + method, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!answer.ok) throw new Error(method + " answered " + answer.status);
    return answer.json();
  }
  ${FORWARDED.map((method) => `${method}(...args) { return this.#pass("${method}", args); }`).join("\n  ")}
}
export default { fetch: () => new Response(null, { status: 404 }) };
`;

async function startBilling(stateDir: string) {
  const child = Bun.spawn(["bun", "run", "start"], {
    cwd: join(dirname(Bun.resolveSync("@tools/local-billing", API)), ".."),
    env: {
      ...process.env,
      BILLING_LOCAL_PORT: "0",
      BILLING_LOCAL_CRON: "off",
      BILLING_LOCAL_STATE: stateDir,
      BILLING_PURCHASE_RETURN_ORIGINS: HOST_ORIGIN,
    },
    stdout: "ignore",
    stderr: "pipe",
  });
  const stop = async () => {
    child.kill("SIGINT");
    await child.exited;
  };
  const reader = child.stderr.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- each read waits for the next line the child prints
    const { value, done } = await reader.read();
    if (done) break;
    seen += decoder.decode(value, { stream: true });
    const url = /local billing Worker on (http:\/\/\S+)/.exec(seen)?.[1];
    if (url === undefined) continue;
    reader.releaseLock();
    return { url, stop };
  }
  throw new Error(`the local billing Worker did not start: ${seen}`);
}

type Answer = Record<string, unknown>;

let billing: Awaited<ReturnType<typeof startBilling>>;
let stateDir: string;
let mf: Miniflare;
let d1: D1Database;

beforeAll(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "cire-settle-"));
  billing = await startBilling(stateDir);
  const built = cireApiBundle();
  mf = new Miniflare({
    workers: [
      {
        name: "cire-api",
        modules: [{ type: "ESModule", path: join(BUNDLE_DIR, built.main) }],
        modulesRoot: BUNDLE_DIR,
        compatibilityDate: built.compatibility.date,
        compatibilityFlags: [...built.compatibility.flags],
        d1Databases: { DB: "cire-test-upgrade-queue" },
        durableObjects: { REALTIME_HUB: { className: "TopicHub", useSQLite: true } },
        serviceBindings: { BILLING: { name: "billing", entrypoint: "BillingService" } },
        bindings: {
          OSN_ENV: "local",
          WEB_ORIGIN: `https://invite.example.test,${HOST_ORIGIN}`,
          OSN_JWKS_URL: "https://id.example.test/.well-known/jwks.json",
          OSN_ISSUER_URL: "https://id.example.test",
          OSN_AUDIENCE: "osn-access",
          WEDDING_UPGRADES_ENABLED: "true",
        },
      },
      {
        name: "billing",
        modules: true,
        script: FORWARDER,
        compatibilityDate: built.compatibility.date,
        bindings: { BILLING_URL: billing.url },
      },
    ],
  });
  d1 = (await mf.getD1Database("DB", "cire-api")) as unknown as D1Database;
  for (const statement of ddlStatements(DDL)) await d1.prepare(statement).run();
});

afterAll(async () => {
  await mf?.dispose();
  await billing?.stop();
  if (stateDir !== undefined) rmSync(stateDir, { recursive: true, force: true });
});

const post = async (path: string, args?: readonly unknown[]): Promise<Answer> => {
  const answer = await fetch(`${billing.url}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: args === undefined ? null : JSON.stringify(args),
  });
  expect(answer.status).toBe(200);
  return (await answer.json()) as Answer;
};

async function purchase(reference: string): Promise<string> {
  const started = await post("purchase", [
    {
      reference,
      product: "wedding_gold",
      successUrl: `${HOST_ORIGIN}/?upgrade=${reference}`,
      cancelUrl: `${HOST_ORIGIN}/`,
    },
  ]);
  expect(started).toMatchObject({ ok: true, reused: false });
  return String(started.sessionId);
}

async function seed(reference: string, sessionId: string, tier: "ivory" | "gold") {
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO weddings (id, slug, display_name, code_style, currency, tier, created_at, updated_at)
         VALUES (?, ?, 'Settle', 'secure', 'AUD', ?, 1, 1)`,
      )
      .bind(`wed_${reference}`, reference.replaceAll("_", "-"), tier),
    d1
      .prepare(
        `INSERT INTO wedding_upgrade_purchases
           (id, wedding_id, entitlement, from_tier, status, checkout_session_id,
            created_by_osn_profile_id, created_at, updated_at, billing_shape)
         VALUES (?, ?, 'gold', 'ivory', 'pending', ?, 'usr_settle', 1, 1, 'billing_worker')`,
      )
      .bind(reference, `wed_${reference}`, sessionId),
  ]);
}

async function changeFor(reference: string, status: string) {
  const deadline = Temporal.Now.instant().epochMilliseconds + 20_000;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- polls the local Worker's outbox until the queue has run
    const sent = (await (await fetch(`${billing.url}/__local/events`)).json()) as Answer[];
    const found = sent.find((entry) => entry.reference === reference && entry.status === status);
    if (found !== undefined) return { reference, status };
    if (Temporal.Now.instant().epochMilliseconds >= deadline)
      throw new Error(`no ${status} change for ${reference}`);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Bun.sleep(200);
  }
}

async function deliver(...bodies: readonly unknown[]) {
  const worker = await mf.getWorker("cire-api");
  const result = await worker.queue(
    "billing-events-cire-dev",
    bodies.map((body, index) => ({
      id: `msg_${index}`,
      // oxlint-disable-next-line house/no-date -- workerd hands a Date
      timestamp: new Date(),
      attempts: 1,
      body,
    })),
  );
  return {
    outcome: result.outcome,
    acked: result.explicitAcks.length,
    retried: result.retryMessages.length,
    batchRetried: result.retryBatch.retry,
  };
}

async function held(reference: string) {
  const rows = async (query: string) =>
    (await d1.prepare(query).bind(reference).all<Answer>()).results;
  const status = await post("purchaseStatus", [{ reference }]);
  return {
    cire: {
      row: await rows(
        "SELECT status, amount_minor, currency FROM wedding_upgrade_purchases WHERE id = ?",
      ),
      wedding: await rows(
        "SELECT tier, tier_source, tier_granted_by FROM weddings WHERE id = 'wed_' || ?",
      ),
      sale: await rows(
        "SELECT entitlement, amount_minor, currency FROM platform_sales WHERE purchase_id = ?",
      ),
      refund: await rows(
        `SELECT entitlement, amount_minor, currency, reason, status, billing_shape
         FROM platform_refunds WHERE purchase_id = ?`,
      ),
    },
    worker: { status: status.status, acknowledgedStatus: status.acknowledgedStatus },
  };
}

const ACKED = { outcome: "ok", acked: 1, retried: 0, batchRetried: false };

describe("cire-api's bundle settling the local billing Worker's purchases off the queue", () => {
  const steps: { case: string; step: string; answer: unknown }[] = [];
  const delivered: { reference: string; status: string }[] = [];
  let complete = false;

  afterAll(() => {
    mkdirSync(join(ARTIFACT, ".."), { recursive: true });
    writeFileSync(ARTIFACT, `${JSON.stringify({ complete, steps }, null, 2)}\n`);
  });

  async function settle(name: string, reference: string, status: string) {
    const change = await changeFor(reference, status);
    delivered.push(change);
    const delivery = await deliver(change);
    const now = await held(reference);
    steps.push({ case: name, step: `the ${status} change`, answer: { delivery, ...now } });
    expect(delivery).toEqual(ACKED);
    return now;
  }

  test("a paid upgrade raises the tier, and the Worker is told it is delivered", async () => {
    const reference = "upg_settle_grant";
    const session = await purchase(reference);
    await seed(reference, session, "ivory");
    await post(`__local/stripe/sessions/${session}/complete`);
    expect(await settle("grant", reference, "paid")).toEqual({
      cire: {
        row: [{ status: "succeeded", amount_minor: 9900, currency: "AUD" }],
        wedding: [
          { tier: "gold", tier_source: "purchase", tier_granted_by: "stripe:upg_settle_grant" },
        ],
        sale: [{ entitlement: "gold", amount_minor: 9900, currency: "AUD" }],
        refund: [],
      },
      worker: { status: "completed", acknowledgedStatus: "paid" },
    });
  });

  test("a payment for a tier the wedding already holds is refunded through the Worker", async () => {
    const reference = "upg_settle_held";
    const session = await purchase(reference);
    await seed(reference, session, "gold");
    await post(`__local/stripe/sessions/${session}/complete`);
    const record = {
      entitlement: "gold",
      amount_minor: 9900,
      currency: "AUD",
      reason: "already_held",
      billing_shape: "billing_worker",
    };
    expect(await settle("tier already held", reference, "paid")).toMatchObject({
      cire: {
        row: [{ status: "refunding" }],
        wedding: [{ tier: "gold", tier_granted_by: null }],
        sale: [],
        refund: [{ ...record, status: "refunding" }],
      },
      worker: { status: "refunded", acknowledgedStatus: null },
    });
    expect(await settle("tier already held", reference, "refunded")).toMatchObject({
      cire: {
        row: [{ status: "auto_refunded" }],
        sale: [],
        refund: [{ ...record, status: "auto_refunded" }],
      },
      worker: { status: "refunded", acknowledgedStatus: "refunded" },
    });
  });

  test("a page that closes unpaid closes the purchase, and changes no tier", async () => {
    const reference = "upg_settle_expired";
    const session = await purchase(reference);
    await seed(reference, session, "ivory");
    await post(`__local/stripe/sessions/${session}/expire`);
    expect(await settle("expiry", reference, "expired")).toMatchObject({
      cire: { row: [{ status: "expired" }], wedding: [{ tier: "ivory" }], sale: [], refund: [] },
      worker: { status: "expired", acknowledgedStatus: null },
    });
  });

  test("a payment that lands after its wedding is purged is refunded, on the record alone", async () => {
    const reference = "upg_settle_purged";
    const session = await purchase(reference);
    await post(`__local/stripe/sessions/${session}/complete`);
    expect(await settle("purged wedding", reference, "paid")).toMatchObject({
      cire: {
        row: [],
        wedding: [],
        sale: [],
        refund: [{ reason: "wedding_not_live", status: "refunding" }],
      },
      worker: { status: "refunded", acknowledgedStatus: null },
    });
    expect(await settle("purged wedding", reference, "refunded")).toMatchObject({
      cire: { row: [], refund: [{ status: "auto_refunded" }] },
      worker: { status: "refunded", acknowledgedStatus: "refunded" },
    });
  });

  test("every change delivered again, late and out of order, moves nothing", async () => {
    const references = [...new Set(delivered.map((change) => change.reference))];
    const before = await Promise.all(references.map(held));
    const late = delivered.toReversed();
    const deliveries = [await deliver(...late.slice(0, 4)), await deliver(...late.slice(4))];
    steps.push({ case: "every change again", step: "redelivered", answer: deliveries });
    expect(deliveries).toEqual([
      { outcome: "ok", acked: 4, retried: 0, batchRetried: false },
      { outcome: "ok", acked: late.length - 4, retried: 0, batchRetried: false },
    ]);
    expect(await Promise.all(references.map(held))).toEqual(before);
    complete = true;
  });
});

async function organiserCookie(weddingId: string, osnProfileId: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO weddings (id, slug, display_name, code_style, currency, tier, created_at, updated_at)
         VALUES (?, ?, 'Bought here', 'secure', 'AUD', 'ivory', ?, ?)`,
      )
      .bind(weddingId, weddingId.replaceAll("_", "-"), now, now),
    d1
      .prepare(
        `INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at)
         VALUES (?, ?, ?, ?, 'owner', ?)`,
      )
      .bind(`whost_${weddingId}`, weddingId, osnProfileId, osnProfileId, now),
    d1
      .prepare(
        `INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, profile_checked_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `oss_${osnProfileId}`,
        createHash("sha256").update(token).digest("hex"),
        osnProfileId,
        `pw_${osnProfileId}`,
        now,
        now + 3600,
        now,
      ),
  ]);
  return `__Host-cire_org_session=${token}`;
}

describe("cire-api's bundle selling an upgrade through the local billing Worker", () => {
  const weddingId = "wed_sell_here";
  let cookie: string;

  beforeAll(async () => {
    cookie = await organiserCookie(weddingId, "usr_sell_owner");
  });

  const ask = async (method: "GET" | "POST", path: string, body?: unknown) => {
    const response = await mf.dispatchFetch(
      `https://api.example.test/api/organiser/weddings/${weddingId}${path}`,
      {
        method,
        headers: {
          cookie,
          origin: HOST_ORIGIN,
          "cf-connecting-ip": "203.0.113.90",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
    return { status: response.status, body: (await response.json()) as Answer };
  };

  const rows = async () =>
    (
      await d1
        .prepare(
          `SELECT id, entitlement, from_tier, status, checkout_session_id, billing_shape
             FROM wedding_upgrade_purchases WHERE wedding_id = ? ORDER BY entitlement DESC`,
        )
        .bind(weddingId)
        .all<Answer>()
    ).results;

  test("starts Gold, replaces it with Crimson through local Stripe, and the poll after payment grants Crimson", async () => {
    const catalogue = await ask("GET", "/upgrade/catalogue");
    expect(catalogue).toMatchObject({
      status: 200,
      body: {
        upgrades: [
          { tier: "gold", amountMinor: 9900, currency: "AUD" },
          { tier: "crimson", amountMinor: 14900, currency: "AUD" },
        ],
      },
    });

    const gold = await ask("POST", "/upgrade/session", { tier: "gold" });
    expect(gold).toMatchObject({ status: 200, body: { reused: false } });
    const goldId = String(gold.body.purchaseId);
    const goldSession = String(new URL(String(gold.body.url)).pathname.split("/").at(-1));

    const crimson = await ask("POST", "/upgrade/session", { tier: "crimson" });
    expect(crimson).toMatchObject({ status: 200, body: { reused: false } });
    const crimsonId = String(crimson.body.purchaseId);
    const crimsonSession = String(new URL(String(crimson.body.url)).pathname.split("/").at(-1));
    expect(crimsonSession).not.toBe(goldSession);
    expect(await rows()).toEqual([
      {
        id: goldId,
        entitlement: "gold",
        from_tier: "ivory",
        status: "expired",
        checkout_session_id: goldSession,
        billing_shape: "billing_worker",
      },
      {
        id: crimsonId,
        entitlement: "crimson",
        from_tier: "ivory",
        status: "pending",
        checkout_session_id: crimsonSession,
        billing_shape: "billing_worker",
      },
    ]);
    expect(await post("purchaseStatus", [{ reference: goldId }])).toMatchObject({
      status: "expired",
    });

    await post(`__local/stripe/sessions/${crimsonSession}/complete`);
    const polled = await ask("GET", `/upgrade/purchases/${crimsonId}`);
    expect(polled).toEqual({
      status: 200,
      body: { purchase: { status: "succeeded", tier: "crimson" } },
    });
    const wedding = await d1
      .prepare("SELECT tier FROM weddings WHERE id = ?")
      .bind(weddingId)
      .first<Answer>();
    expect(wedding).toEqual({ tier: "crimson" });
  });
});
