import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, expect, expectTypeOf, test } from "vitest";

import { now } from "../../../../osn/api/src/lib/clock";
import type { SupportBinding } from "../../../../osn/api/src/services/support-account";
import { scrubbed, traceOf } from "../../../../shared/infra/tests/support/ai-proof";
import type { MusubiSupportCalls } from "../../../support/src/contract";
import { booted, ORIGIN } from "./bound";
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
import { SUPPORT_WORKER } from "./support-worker";

const ARTIFACTS = resolve(import.meta.dirname, "../../../../e2e-artifacts/support-connect");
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
  await runCron();
  await expect
    .poll(held, { timeout: 10_000 })
    .toEqual({ tickets: ["recent"], messages: ["message_recent"] });
  Object.assign(proof, { "a scheduled run": { before, after: await held() } });
  expect(before).toEqual({
    tickets: ["old", "recent"],
    messages: ["message_old", "message_recent"],
  });
});

const LEAVER: Person = {
  account: "acc_support_leaver",
  profiles: ["usr_support_leaver_a", "usr_support_leaver_b"],
};
const STAYER = "usr_support_stayer";
const ADDRESS = "leaver@support.example";
const COUPLE = "Ana and Ben";
const WEDDING = "wed_support_leaver";
const MORE_TICKETS = 200;

const NAMES = {
  [LEAVER.profiles[0]]: "profile a",
  [LEAVER.profiles[1]]: "profile b",
  [WEDDING]: "wedding",
};

interface Seeded {
  readonly id: string;
  readonly product: "cire" | "musubi";
  readonly sender: "host" | "account";
  readonly profile: string;
}

const openTicket = async (
  { id, product, sender, profile }: Seeded,
  about: Readonly<Record<string, string | number>> = {},
) => {
  const db = await supportDb();
  const at = now().epochMilliseconds;
  await insert(db, "tickets", {
    id,
    reference: `CS-${id}`,
    product,
    sender,
    profile_id: profile,
    send_key: `key_${id}`,
    page: "guests",
    status: "new",
    created_at: at,
    last_message_at: at,
    waiting_since: at,
    ...about,
  });
  await insert(db, "messages", {
    id: `message_${id}`,
    ticket_id: id,
    author: "customer",
    body: `words_${id}`,
    created_at: at,
  });
};

const asked = async () => {
  const db = await osnDb();
  const { results } = await db
    .prepare(
      "SELECT profile_id, answered_at IS NOT NULL AS answered, failed_at IS NOT NULL AS failed FROM support_forgets WHERE profile_id IN (?1, ?2) ORDER BY profile_id",
    )
    .bind(...LEAVER.profiles)
    .all<{ profile_id: string; answered: number; failed: number }>();
  return results.map(({ profile_id, answered, failed }) => ({
    profile: profile_id,
    answered: answered === 1,
    failed: failed === 1,
  }));
};

const aiWaiting = async () => {
  const db = await osnDb();
  return await db.prepare("SELECT count(*) AS held FROM ai_forgets").first<number>("held");
};

const ticketsOf = async (profile: string) => {
  const db = await supportDb();
  const { results } = await db
    .prepare("SELECT product, count(*) AS held FROM tickets WHERE profile_id = ?1 GROUP BY product")
    .bind(profile)
    .all<{ product: string; held: number }>();
  return Object.fromEntries(results.map(({ product, held: many }) => [product, many]));
};

const bothProfiles = async () => ({
  a: await ticketsOf(LEAVER.profiles[0]),
  b: await ticketsOf(LEAVER.profiles[1]),
  "someone else": await ticketsOf(STAYER),
});

const rowsFor = (answered: boolean, failed: boolean) =>
  LEAVER.profiles.map((profile) => ({ profile, answered, failed }));

const deletion = async () => ({
  account: await accountsLeft(LEAVER),
  "Musubi AI's queue": await aiWaiting(),
  "support's queue": await asked(),
});

const TICKET = { product: "cire", sender: "host", profile: LEAVER.profiles[0] } as const;

test("an account's export holds its profiles' tickets in both products, from every page", async () => {
  await signUp(LEAVER);
  await openTicket(
    { ...TICKET, id: "a_host" },
    {
      reply_to: ADDRESS,
      subject_kind: "wedding",
      subject_id: WEDDING,
      subject_name: COUPLE,
      reason: "plan_full",
      limit_kind: "cire_mail",
      limit_day: "2026-12-30",
      status: "answered",
      read_at: now().epochMilliseconds,
    },
  );
  await insert(await supportDb(), "messages", {
    id: "message_a_host_answer",
    ticket_id: "a_host",
    author: "support",
    body: "words_from_support",
    created_at: now().epochMilliseconds,
  });
  const theirs = { product: "musubi", sender: "account" } as const;
  await openTicket({ ...theirs, id: "b_account", profile: LEAVER.profiles[1] });
  await openTicket({ ...theirs, id: "c_stayer", profile: STAYER });
  const db = await supportDb();
  const many = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MORE_TICKETS})`;
  await db.batch([
    db
      .prepare(
        `${many} INSERT INTO tickets (id, reference, product, sender, profile_id, send_key, page, status, created_at, last_message_at, waiting_since)
          SELECT 'z_' || i, 'CS-z_' || i, 'cire', 'host', ?1, 'key_z_' || i, 'guests', 'new', ?2, ?2, ?2 FROM n`,
      )
      .bind(LEAVER.profiles[0], now().epochMilliseconds),
    db.prepare(
      `${many} INSERT INTO messages (id, ticket_id, author, body, created_at) SELECT 'message_z_' || i, 'z_' || i, 'customer', 'words_z_' || i, 1 FROM n`,
    ),
  ]);

  const lines = await exported(LEAVER, "musubi_support");
  const rows = scrubbed(lines.slice(0, 2), NAMES);
  Object.assign(proof, {
    "an export": { "the first two": rows, tickets: lines.length },
  });
  const record = {
    status: "new",
    replyTo: null,
    about: { page: "guests" },
    createdAt: "<time>",
    lastMessageAt: "<time>",
    readAt: null,
  };
  const wrote = (text: string) => ({ author: "customer", text, createdAt: "<time>" });
  expect(rows).toEqual([
    {
      section: "musubi_support.tickets",
      record: {
        ...record,
        reference: "CS-a_host",
        product: "cire",
        sender: "host",
        profile: "<profile a>",
        replyTo: ADDRESS,
        status: "answered",
        about: {
          page: "guests",
          subject: { id: "<wedding>", name: COUPLE },
          reason: "plan_full",
          limit: { kind: "cire_mail", day: "2026-12-30" },
        },
        readAt: "<time>",
        messages: [
          wrote("words_a_host"),
          { author: "support", text: "words_from_support", createdAt: "<time>" },
        ],
      },
    },
    {
      section: "musubi_support.tickets",
      record: {
        ...record,
        reference: "CS-b_account",
        product: "musubi",
        sender: "account",
        profile: "<profile b>",
        messages: [wrote("words_b_account")],
      },
    },
  ]);
  expect(new Set(lines.map((line) => JSON.stringify(line))).size).toBe(2 + MORE_TICKETS);
  expect(JSON.stringify(lines)).not.toContain(STAYER);
});

test("the account's hard delete takes its tickets in both products, once the support Worker can, and a later one at the second ask", async () => {
  const db = await supportDb();
  const before = await bothProfiles();
  await endGrace(LEAVER);
  await db.prepare("ALTER TABLE tickets RENAME TO tickets_away").run();
  await runCron();
  await expect.poll(deletion, { timeout: 15_000 }).toEqual({
    account: 0,
    "Musubi AI's queue": 0,
    "support's queue": rowsFor(false, true),
  });
  await db.prepare("ALTER TABLE tickets_away RENAME TO tickets").run();
  const refused = { osn: await deletion(), support: await bothProfiles() };

  await runCron();
  await expect.poll(asked, { timeout: 15_000 }).toEqual(rowsFor(true, false));
  const first = { osn: await deletion(), support: await bothProfiles() };
  const traces = await Promise.all(
    [...LEAVER.profiles, "words_a_host", "words_z_1", ADDRESS, WEDDING].map((id) =>
      traceOf(db, id),
    ),
  );

  await openTicket({ ...TICKET, id: "d_late" });
  const osn = await osnDb();
  await osn.prepare("UPDATE support_forgets SET answered_at = answered_at - 3600000").run();
  await runCron();
  await expect.poll(asked, { timeout: 15_000 }).toEqual([]);
  const second = { osn: await deletion(), support: await bothProfiles() };

  Object.assign(proof, {
    "a hard delete": scrubbed(
      {
        before,
        "a run the support Worker could not take": refused,
        "the run after it": first,
        "the second ask, with a ticket written since the first": second,
      },
      NAMES,
    ),
  });
  const kept = { "someone else": { musubi: 1 } };
  const all = { a: { cire: 1 + MORE_TICKETS }, b: { musubi: 1 }, ...kept };
  expect([before, refused.support]).toEqual([all, all]);
  expect(first.support).toEqual({ a: {}, b: {}, ...kept });
  expect(traces.map(({ found }) => found)).toEqual(traces.map(() => ({})));
  expect(second.support).toEqual({ a: {}, b: {}, ...kept });
});

/** The reference, profile and words of each ticket these cases seeded by name, and the address, wedding and couple on them. */
export const supportMarks = (): readonly string[] => [
  ...["old", "recent"].map((id) => `usr_${id}`),
  ...["old", "recent", "a_host", "b_account", "c_stayer", "d_late"].flatMap((id) => [
    `CS-${id}`,
    `words_${id}`,
  ]),
  ...LEAVER.profiles,
  STAYER,
  ADDRESS,
  WEDDING,
  COUPLE,
];
