import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, expectTypeOf, test } from "vitest";

import type { AiAccountBinding } from "../../../../osn/api/src/services/ai-account";
import type { AiAccountCalls } from "../../../ai/src/contract";
import { AI_WORKER, bootOsnApi, type Booted } from "./boot";
import { buildMusubiWorker } from "./build";

let work: string;
let booted: Booted;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "musubi-ai-binding-"));
  const [osnApi, ai] = [join(work, "osn-api"), join(work, "musubi-ai")];
  const built = buildMusubiWorker("OsnApi", "dev", osnApi);
  booted = await bootOsnApi(osnApi, built, "dev", {
    outdir: ai,
    built: buildMusubiWorker("MusubiAi", "dev", ai),
  });
}, 600_000);

afterAll(async () => {
  await booted?.mf.dispose();
  rmSync(work, { recursive: true, force: true });
});

const aiDb = () => booted.mf.getD1Database("DB", AI_WORKER);

const health = async () => {
  const response = await booted.mf.dispatchFetch("https://id.example.test/health/ai", {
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
  await worker.scheduled({ cron: "0 */6 * * *" });
  await expect
    .poll(async () => await db.prepare("SELECT outcome FROM calls").first<string>("outcome"), {
      timeout: 10_000,
    })
    .toBe("expired");
});
