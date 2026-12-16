import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../../src/config";
import type { OutboxEntry } from "../../src/local";
import type { LocalBilling } from "../../src/runner";
import {
  bootLocalBilling,
  HOST_ORIGIN,
  pollUntil,
  removeStateDirs,
  testEnv,
  VENDOR_ORIGIN,
} from "./support/boot";

setDefaultTimeout(60_000);

const ARTIFACT_DIR = join(REPO_ROOT, "e2e-artifacts/billing-local");

let billing: LocalBilling;

beforeAll(async () => {
  billing = await bootLocalBilling();
});

afterAll(async () => {
  await billing?.stop();
  removeStateDirs();
});

type Answer = Record<string, unknown>;

const call = async (method: string, ...args: unknown[]): Promise<Answer> => {
  const answer = await fetch(`${billing.url}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  expect(answer.status).toBe(200);
  return (await answer.json()) as Answer;
};

const adminAnswer = async (path: string) => {
  const answer = await fetch(`${billing.url}/__local/${path}`, { method: "POST" });
  return { status: answer.status, body: (await answer.json()) as Answer };
};

const admin = async (path: string): Promise<Answer> => {
  const { status, body } = await adminAnswer(path);
  expect(status).toBe(200);
  return body;
};

const writeArtifact = (name: string, content: unknown) => {
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  writeFileSync(join(ARTIFACT_DIR, name), `${JSON.stringify(content, null, 2)}\n`);
};

const outbox = async () =>
  (await (await fetch(`${billing.url}/__local/events`)).json()) as readonly OutboxEntry[];

const holds = (reference: string, status: string) => (entries: readonly OutboxEntry[]) =>
  entries.some((entry) => entry.reference === reference && entry.status === status);

const purchase = async (reference: string) => {
  const started = await call("purchase", {
    reference,
    product: "wedding_gold",
    successUrl: `${HOST_ORIGIN}/upgrade/done`,
    cancelUrl: `${HOST_ORIGIN}/upgrade`,
  });
  expect(started).toMatchObject({ ok: true, reused: false });
  const session = String(started.url).split("/").at(-1) ?? "";
  expect(session).toMatch(/^cs_local_/);
  return { started, session };
};

describe("a wedding purchase through the local billing Worker", () => {
  const steps: { step: string; answer: unknown }[] = [];
  const names = new Map<string, string>();
  const record = (step: string, answer: unknown) => steps.push({ step, answer });
  let changes: readonly { reference: string; status: string }[] | null = null;

  afterAll(() => {
    const scrubbed = JSON.parse(
      JSON.stringify(
        { complete: changes !== null, steps, outbox: changes },
        (key, value: unknown) => {
          if (key === "expiresAt") return "<expires at: run time plus the session lifetime>";
          if (typeof value !== "string") return value;
          let out = value;
          for (const [id, name] of names) out = out.replaceAll(id, name);
          return out;
        },
      ),
    ) as unknown;
    writeArtifact("purchase.json", scrubbed);
  });

  test("is opened, paid, refunded, and expired by its webhook and by the cron", async () => {
    const catalogue = await call("catalogue");
    expect(catalogue).toMatchObject({ ok: true });
    expect(
      (catalogue.plans as { planId: string; available: boolean }[]).map(
        ({ planId, available }) => ({ planId, available }),
      ),
    ).toEqual([
      { planId: "vendor_pro_monthly", available: true },
      { planId: "vendor_pro_annual", available: true },
    ]);
    record("catalogue", catalogue);

    const paid = await purchase("upg_local_paid");
    names.set(paid.session, "<session: paid>");
    record("purchase, to pay", paid.started);
    const completed = await admin(`stripe/sessions/${paid.session}/complete`);
    expect(completed).toMatchObject({
      ok: true,
      deliveries: [{ type: "checkout.session.completed", delivered: true }],
    });
    record("Stripe: the buyer pays", completed);
    const status = await call("purchaseStatus", { reference: "upg_local_paid" });
    expect(status).toMatchObject({ ok: true, status: "paid", amountTotal: 7900, currency: "AUD" });
    record("purchaseStatus, paid", status);
    await pollUntil(outbox, holds("upg_local_paid", "paid"));
    const refunded = await call("refundPurchase", { reference: "upg_local_paid" });
    expect(refunded).toEqual({ ok: true, status: "refunded" });
    record("refundPurchase", refunded);
    await pollUntil(outbox, holds("upg_local_paid", "refunded"));

    const expired = await purchase("upg_local_expired");
    names.set(expired.session, "<session: expired by its webhook>");
    record("purchase, to expire by webhook", expired.started);
    const expiredAnswer = await admin(`stripe/sessions/${expired.session}/expire`);
    expect(expiredAnswer).toMatchObject({
      ok: true,
      deliveries: [{ type: "checkout.session.expired", delivered: true }],
    });
    record("Stripe: the session runs out", expiredAnswer);
    await pollUntil(outbox, holds("upg_local_expired", "expired"));

    const cron = await purchase("upg_local_cron");
    names.set(cron.session, "<session: expired, found by the cron>");
    record("purchase, to expire unannounced", cron.started);
    const quiet = await admin(`stripe/sessions/${cron.session}/expire-quietly`);
    expect(quiet).toEqual({ ok: true, deliveries: [] });
    record("Stripe: the session runs out, its event lost", quiet);
    const unannounced = await call("purchaseStatus", { reference: "upg_local_cron" });
    expect(unannounced).toMatchObject({ ok: true, status: "open" });
    record("purchaseStatus, still open", unannounced);
    const past = Date.now() - 60_000;
    const db = await billing.miniflare.getD1Database("DB", "billing");
    const rewritten = await db
      .prepare(
        "UPDATE billing_purchases SET expires_at = ?, next_check_at = ? WHERE consumer = 'cire' AND reference = ?",
      )
      .bind(past, past, "upg_local_cron")
      .run();
    expect(rewritten.meta.changes).toBe(1);
    const scheduled = await admin("scheduled");
    expect(scheduled).toEqual({ outcome: "ok" });
    record("the cron runs", scheduled);
    await pollUntil(outbox, holds("upg_local_cron", "expired"), { stepMs: 2000, capMs: 20_000 });

    const raw = await outbox();
    expect(raw.filter((entry) => entry.attempt !== 1 || entry.answer !== null)).toEqual([]);
    const seen = new Set<string>();
    const deduped = raw.flatMap((entry) => {
      const key = `${entry.reference} ${entry.status}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ reference: entry.reference, status: entry.status }];
    });
    expect(deduped).toEqual([
      { reference: "upg_local_paid", status: "paid" },
      { reference: "upg_local_paid", status: "refunded" },
      { reference: "upg_local_expired", status: "expired" },
      { reference: "upg_local_cron", status: "expired" },
    ]);
    changes = deduped;
  });
});

describe("a vendor subscription through the local billing Worker", () => {
  const REF = "https://id.cire.example.test:org_local_vendor";
  const steps: { step: string; answer: unknown }[] = [];
  let complete = false;
  const record = (step: string, answer: unknown) => steps.push({ step, answer });

  afterAll(() => {
    writeArtifact("subscription.json", { complete, steps });
  });

  const delivered = (answer: Answer) =>
    (answer.deliveries as { type: string; delivered: boolean }[]).map((delivery) => ({
      type: delivery.type,
      delivered: delivery.delivered,
    }));

  const checkout = async (step: string) => {
    const answer = await call("checkout", {
      ref: REF,
      plan: "vendor_pro_monthly",
      currency: "AUD",
      successUrl: `${VENDOR_ORIGIN}/billing/done`,
      cancelUrl: `${VENDOR_ORIGIN}/billing`,
    });
    expect(answer).toMatchObject({ ok: true, reused: false });
    record(step, { ok: answer.ok, reused: answer.reused });
    const session = String(answer.url).split("/").at(-1) ?? "";
    expect(session).toMatch(/^cs_local_/);
    return session;
  };

  const check = async (step: string) => {
    const answer = await call("check", REF, "vendor_pro");
    record(step, { ok: answer.ok, allowed: answer.allowed, reason: answer.reason });
    return answer;
  };

  const status = async (step: string) => {
    const answer = await call("status", REF);
    expect(answer).toMatchObject({ ok: true });
    const subscriptions = answer.subscriptions as {
      subscriptionId: string;
      planId: string;
      status: string;
      currentPeriodPaid: boolean;
    }[];
    record(
      step,
      subscriptions.map(({ planId, status: state, currentPeriodPaid }) => ({
        planId,
        status: state,
        currentPeriodPaid,
      })),
    );
    return subscriptions;
  };

  test("is checked out on a trial, cancelled, checked out again and paid, and cancelled once", async () => {
    const trial = await checkout("checkout, with the plan's trial");
    const trialPaid = await admin(`stripe/sessions/${trial}/complete`);
    expect(delivered(trialPaid)).toEqual([
      { type: "checkout.session.completed", delivered: true },
      { type: "customer.subscription.created", delivered: true },
    ]);
    record("Stripe: the vendor starts the trial", delivered(trialPaid));
    expect(await check("check, on the trial")).toMatchObject({ allowed: true, reason: "trial" });
    const onTrial = await status("status, on the trial");
    expect(onTrial).toMatchObject([
      { planId: "vendor_pro_monthly", status: "trialing", currentPeriodPaid: false },
    ]);
    const first = onTrial[0]?.subscriptionId ?? "";
    record(
      "Stripe: the trial is cancelled",
      delivered(await admin(`stripe/subscriptions/${first}/cancel`)),
    );
    expect(await check("check, after the trial is cancelled")).toMatchObject({ allowed: false });

    const paid = await checkout("checkout, with no trial left");
    const subscribed = await admin(`stripe/sessions/${paid}/complete`);
    expect(delivered(subscribed)).toEqual([
      { type: "checkout.session.completed", delivered: true },
      { type: "customer.subscription.created", delivered: true },
      { type: "invoice.paid", delivered: true },
    ]);
    record("Stripe: the vendor subscribes and pays", delivered(subscribed));
    const onPaid = await status("status, paid");
    const second = onPaid.find((subscription) => subscription.subscriptionId !== first);
    expect(second).toMatchObject({
      planId: "vendor_pro_monthly",
      status: "active",
      currentPeriodPaid: true,
    });
    expect(await check("check, paid")).toMatchObject({ allowed: true, reason: "subscription" });
    record(
      "Stripe: the subscription is cancelled",
      delivered(await admin(`stripe/subscriptions/${second?.subscriptionId}/cancel`)),
    );
    expect(await check("check, after the subscription is cancelled")).toMatchObject({
      allowed: false,
    });
    const again = await adminAnswer(`stripe/subscriptions/${second?.subscriptionId}/cancel`);
    expect(again).toEqual({ status: 409, body: { ok: false, error: "subscription_canceled" } });
    record("Stripe: the subscription is cancelled again", again);
    complete = true;
  });
});

describe("bun run start", () => {
  test("on saved state it cannot read, says which directory to remove and exits 1", async () => {
    const env = await testEnv();
    const state = env.BILLING_LOCAL_STATE ?? "";
    writeFileSync(join(state, "stripe.json"), JSON.stringify({ version: 0 }));
    const child = Bun.spawn(["bun", "run", "start"], {
      cwd: join(REPO_ROOT, "tools/local-billing"),
      env: { ...process.env, ...env },
      stdout: "ignore",
      stderr: "pipe",
    });
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    expect(code).toBe(1);
    expect(stderr).toContain("local-billing: failed to start: local Stripe's saved state");
    expect(stderr).toContain(`remove ${state}`);
  });

  test("boots the Worker from the command line and serves a call", async () => {
    const env = await testEnv();
    const child = Bun.spawn(["bun", "run", "start"], {
      cwd: join(REPO_ROOT, "tools/local-billing"),
      env: { ...process.env, ...env },
      stdout: "ignore",
      stderr: "pipe",
    });
    try {
      const reader = child.stderr.getReader();
      const decoder = new TextDecoder();
      let seen = "";
      let url: string | undefined;
      const deadline = Date.now() + 50_000;
      while (url === undefined && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        seen += decoder.decode(value);
        url = /local billing Worker on (http:\/\/\S+)/.exec(seen)?.[1];
      }
      reader.releaseLock();
      expect(url, seen).toBeDefined();
      const answer = await fetch(`${url}/catalogue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "[]",
      });
      expect(await answer.json()).toMatchObject({ ok: true });
    } finally {
      child.kill("SIGINT");
      await child.exited;
    }
  });
});
