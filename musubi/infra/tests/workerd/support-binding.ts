import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, expect, expectTypeOf, test } from "vitest";

import { now } from "../../../../osn/api/src/lib/clock";
import type { SupportBinding } from "../../../../osn/api/src/services/support-tidy";
import type { MusubiSupportCalls } from "../../../support/src/contract";
import { booted, ORIGIN } from "./bound";
import { SUPPORT_WORKER } from "./support-worker";

const ARTIFACTS = resolve(import.meta.dirname, "../../../../e2e-artifacts/support-connect");
const CRON = "0 */6 * * *";
const DAY = 24 * 60 * 60 * 1000;

const proof: Record<string, unknown> = {};

afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, "osn.json"), `${JSON.stringify(proof, null, 2)}\n`);
});

const supportDb = () => booted.mf.getD1Database("DB", SUPPORT_WORKER);

const health = async (bearer = booted.secrets.INTERNAL_SERVICE_SECRET) => {
  const response = await booted.mf.dispatchFetch(`${ORIGIN}/health/support`, {
    headers: { authorization: `Bearer ${bearer}`, "cf-connecting-ip": "198.51.100.7" },
  });
  return { status: response.status, body: await response.json() };
};

const seedTicket = async (id: string, lastMessageAt: number) => {
  const db = await supportDb();
  await db.batch([
    db
      .prepare(
        `INSERT INTO tickets (id, reference, product, sender, profile_id, send_key, page, status, created_at, last_message_at, waiting_since)
          VALUES (?1, ?2, 'musubi', 'account', ?3, ?4, 'account', 'answered', ?5, ?5, ?5)`,
      )
      .bind(id, `CS-${id}`, `usr_${id}`, `key_${id}`, lastMessageAt),
    db
      .prepare(
        "INSERT INTO messages (id, ticket_id, author, body, created_at) VALUES (?1, ?2, 'customer', ?3, ?4)",
      )
      .bind(`message_${id}`, id, `words_${id}`, lastMessageAt),
  ]);
};

const held = async () => {
  const db = await supportDb();
  const ids = async (sql: string) =>
    (await db.prepare(sql).all<{ readonly id: string }>()).results.map(({ id }) => id);
  return {
    tickets: await ids("SELECT id FROM tickets ORDER BY id"),
    messages: await ids("SELECT id FROM messages ORDER BY id"),
  };
};

test("osn-api's health check reads the Musubi support Worker's database over the binding, and says so when it cannot", async () => {
  const answers = [await health("not-the-secret"), await health()];
  const db = await supportDb();
  await db.prepare("ALTER TABLE tickets RENAME TO tickets_away").run();
  answers.push(await health());
  await db.prepare("ALTER TABLE tickets_away RENAME TO tickets").run();
  answers.push(await health());
  Object.assign(proof, { "GET /health/support": answers });
  expect(answers).toEqual([
    { status: 401, body: { error: "unauthorized" } },
    { status: 200, body: { ok: true } },
    { status: 503, body: { ok: false } },
    { status: 200, body: { ok: true } },
  ]);
});

test("osn-api's scheduled run has the Musubi support Worker delete a ticket past 12 months, with its messages, and keep a newer one", async () => {
  expectTypeOf<MusubiSupportCalls>().toExtend<SupportBinding>();
  const at = now().epochMilliseconds;
  await seedTicket("old", at - 370 * DAY);
  await seedTicket("recent", at - 360 * DAY);
  const before = await held();
  const worker = await booted.mf.getWorker("osn-api");
  await worker.scheduled({ cron: CRON });
  await expect
    .poll(held, { timeout: 10_000 })
    .toEqual({ tickets: ["recent"], messages: ["message_recent"] });
  Object.assign(proof, { "a scheduled run": { before, after: await held() } });
  expect(before).toEqual({
    tickets: ["old", "recent"],
    messages: ["message_old", "message_recent"],
  });
});

/** The reference, profile and words of each ticket these cases seeded. */
export const supportMarks = (): readonly string[] =>
  ["old", "recent"].flatMap((id) => [`CS-${id}`, `usr_${id}`, `words_${id}`]);
