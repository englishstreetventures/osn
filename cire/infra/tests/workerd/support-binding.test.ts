import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { epochMilliseconds } from "@shared/temporal/now";
import { Response as MiniflareResponse } from "miniflare";
import { afterAll, beforeAll, expect, expectTypeOf, test } from "vitest";

import type { SupportBinding } from "../../../../cire/api/src/lib/support-worker";
import { buildMusubiWorker } from "../../../../musubi/infra/tests/workerd/build";
import { SUPPORT_WORKER } from "../../../../musubi/infra/tests/workerd/support-worker";
import type { CireSupportCalls } from "../../../../musubi/support/src/contract";
import { scrubbed } from "../../../../shared/infra/tests/support/ai-proof";
import { bootCireApi, cireApiOf, secretNamesOf, SUPPORT_CALLER_WORKER, type Booted } from "./boot";
import { buildCireApi } from "./build";

const ARTIFACTS = resolve(import.meta.dirname, "../../../../e2e-artifacts/support-connect");
const ORIGIN = "https://api.example.test";
const API = `${ORIGIN}/api/support`;
const HOST = "usr_support_host";
const COHOST = "usr_support_cohost";
const WED = "wed_support";
const WED_NAME = "Ana and Ben";
const PAST_WED = "wed_support_past";
const NEW_WED = "wed_support_new";
const PAST_NAME = "Ana again";
const ACCOUNT = "acc_support";
const STEP_UP = "step_up_support_0123456789";
const CODE = "code_support_0123456789";
const WORDS = "The guest list will not load";
const MORE = "It still will not load";
const ADDRESS = "ana@support.example";
const NOWHERE = "ticket_nowhere";

const proof: Record<string, unknown> = {};
const names: Record<string, string> = {};

let work: string;
let booted: Booted;
let cookies: Record<string, string>;

const cireDb = () => booted.mf.getD1Database("DB", "cire-api");
const supportDb = () => booted.mf.getD1Database("DB", SUPPORT_WORKER);

async function signedIn(profile: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const now = Math.floor(epochMilliseconds() / 1_000);
  const db = await cireDb();
  await db
    .prepare(
      "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, profile_checked_at, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5)",
    )
    .bind(
      `oss_${randomBytes(16).toString("hex")}`,
      createHash("sha256").update(token).digest("hex"),
      profile,
      `pw_${profile}`,
      now,
      now + 3_600,
    )
    .run();
  return `__Host-cire_org_session=${token}`;
}

async function seedWedding(
  id: string,
  name: string,
  seats: Readonly<Record<string, "owner" | "editor">>,
): Promise<void> {
  const now = Math.floor(epochMilliseconds() / 1_000);
  const db = await cireDb();
  await db
    .prepare(
      "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?1, ?1, ?2, ?3, ?3)",
    )
    .bind(id, name, now)
    .run();
  for (const [profile, role] of Object.entries(seats)) {
    await db
      .prepare(
        "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      )
      .bind(`whost_${id}_${profile}`, id, profile, HOST, role, now)
      .run();
  }
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "cire-support-binding-"));
  const [cireApi, support] = [join(work, "cire-api"), join(work, "musubi-support")];
  const built = buildCireApi("dev", cireApi);
  booted = await bootCireApi(cireApi, built, "dev", secretNamesOf("dev"), {
    support: { outdir: support, built: buildMusubiWorker("MusubiSupport", "dev", support) },
    extraVars: { SUPPORT_OPEN: "true" },
    outbound: async (request) => {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === "/internal/step-up/requests")
        return MiniflareResponse.json({ request_id: STEP_UP });
      if (pathname === "/internal/step-up/verify")
        return MiniflareResponse.json({ ok: true, account_id: ACCOUNT, profile_ids: [HOST] });
      return pathname === "/graph/internal/profile-account" &&
        searchParams.get("profileId") === HOST
        ? MiniflareResponse.json({ accountId: ACCOUNT })
        : undefined;
    },
  });
  await seedWedding(WED, WED_NAME, { [HOST]: "owner", [COHOST]: "editor" });
  cookies = { [HOST]: await signedIn(HOST), [COHOST]: await signedIn(COHOST) };
}, 600_000);

afterAll(async () => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(
    join(ARTIFACTS, "cire.json"),
    `${JSON.stringify(scrubbed(proof, names), null, 2)}\n`,
  );
  await booted?.mf.dispose();
  rmSync(work, { recursive: true, force: true });
});

const portal = () => String(cireApiOf("dev").vars.WEB_ORIGIN).split(",")[0] ?? "";

async function ask(profile: string, method: string, path: string, body?: object) {
  const response = await booted.mf.dispatchFetch(`${API}${path}`, {
    method,
    headers: {
      cookie: cookies[profile] ?? "",
      origin: portal(),
      "cf-connecting-ip": "198.51.100.9",
      "content-type": "application/json",
    },
    ...(method === "GET" ? {} : { body: JSON.stringify({ ...body, expectedProfile: profile }) }),
  });
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    text: await response.text(),
  };
}

const told = async (profile: string, method: string, path: string, body?: object) => {
  const { status, text } = await ask(profile, method, path, body);
  return { status, body: JSON.parse(text) as unknown };
};

const held = async () => {
  const db = await supportDb();
  const { results } = await db
    .prepare(
      `SELECT t.id, t.reference, t.product, t.sender, t.profile_id, t.reply_to, t.page, t.subject_kind, t.subject_id, t.subject_name, t.reason, t.status,
         t.created_at, t.last_message_at, m.author, m.body
       FROM tickets t JOIN messages m ON m.ticket_id = t.id ORDER BY m.seq`,
    )
    .all<Readonly<Record<string, string | number | null>>>();
  return results;
};

let ticket = "";
let begun = 0;

test("a ticket a host opens through cire-api is in the Musubi support Worker's database, with the wedding's name from cire's", async () => {
  expectTypeOf<CireSupportCalls>().toExtend<SupportBinding>();
  const before = epochMilliseconds();
  const opening = {
    as: "host",
    sendKey: "key_support_open",
    text: WORDS,
    page: "guests",
    reason: "plan_full",
    replyTo: ADDRESS,
    weddingId: WED,
    weddingName: "A name from the browser",
  };
  const opened = await told(HOST, "POST", "/tickets", opening);
  const again = await told(HOST, "POST", "/tickets", opening);
  const after = epochMilliseconds();
  const { id, reference } = opened.body as { readonly id: string; readonly reference: string };
  ticket = id;
  Object.assign(names, { [id]: "ticket", [reference]: "reference" });

  const rows = await held();
  Object.assign(proof, { "a host opens a ticket, twice": { opened, again, rows } });
  expect(opened).toEqual({
    status: 201,
    body: { id: expect.any(String), reference: expect.stringMatching(/^CS-/) },
  });
  expect(again).toEqual(opened);
  expect(rows).toEqual([
    {
      id,
      reference,
      product: "cire",
      sender: "host",
      profile_id: HOST,
      reply_to: ADDRESS,
      page: "guests",
      subject_kind: "wedding",
      subject_id: WED,
      subject_name: WED_NAME,
      reason: "plan_full",
      status: "new",
      created_at: expect.any(Number),
      last_message_at: expect.any(Number),
      author: "customer",
      body: WORDS,
    },
  ]);
  begun = Number(rows[0]?.created_at);
  for (const at of [begun, Number(rows[0]?.last_message_at)]) {
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(after);
  }
});

test("its writer lists it, reads it, writes on it and closes it", async () => {
  const seen = {
    summary: await told(HOST, "GET", "?as=host"),
    list: await told(HOST, "GET", "/tickets?as=host"),
    "list as a vendor": await told(HOST, "GET", "/tickets?as=vendor"),
    "write again": await told(HOST, "POST", `/tickets/${ticket}/messages`, {
      sendKey: "key_support_more",
      text: MORE,
    }),
    close: await told(HOST, "POST", `/tickets/${ticket}/close`),
    read: await told(HOST, "GET", `/tickets/${ticket}`),
  };
  Object.assign(proof, { "its writer": seen });
  const about = {
    page: "guests",
    subject: { id: WED, name: WED_NAME },
    reason: "plan_full",
  };
  const written = {
    id: ticket,
    reference: expect.any(String),
    about,
    createdAt: begun,
    lastMessageAt: expect.any(Number),
  };
  const message = { id: expect.any(String), author: "customer", createdAt: expect.any(Number) };
  for (const { id } of (seen.read.body as { messages: { id: string }[] }).messages)
    names[id] = `message ${Object.keys(names).length - 1}`;
  expect(seen).toEqual({
    summary: { status: 200, body: { on: true, unread: 0 } },
    list: { status: 200, body: { tickets: [{ ...written, status: "new", unread: false }] } },
    "list as a vendor": { status: 200, body: { tickets: [] } },
    "write again": { status: 200, body: { ok: true } },
    close: { status: 200, body: { ok: true } },
    read: {
      status: 200,
      body: {
        ticket: { ...written, status: "closed" },
        messages: [
          { ...message, text: WORDS },
          { ...message, text: MORE },
        ],
      },
    },
  });
});

test("a co-host of the same wedding sees nothing of it: each call answers as for a ticket that does not exist, to the byte", async () => {
  const before = await held();
  const list = await told(COHOST, "GET", "/tickets?as=host");
  const calls = [
    ["GET", "", undefined],
    ["POST", "/messages", { sendKey: "key_support_cohost", text: MORE }],
    ["POST", "/close", undefined],
  ] as const;
  const seen = [];
  for (const [method, path, body] of calls) {
    seen.push({
      theirs: await ask(COHOST, method, `/tickets/${ticket}${path}`, body),
      nobodys: await ask(COHOST, method, `/tickets/${NOWHERE}${path}`, body),
    });
  }
  Object.assign(proof, {
    "a co-host": { list, refused: seen.map(({ theirs: { status, text } }) => ({ status, text })) },
  });
  expect(list).toEqual({ status: 200, body: { tickets: [] } });
  for (const { theirs, nobodys } of seen) {
    expect(theirs).toEqual(nobodys);
    expect(theirs).toMatchObject({ status: 404, text: '{"error":"not_found"}' });
  }
  expect(await held()).toEqual(before);
});

const tickets = async () => {
  const db = await supportDb();
  const { results } = await db
    .prepare(
      "SELECT profile_id AS profile, page, subject_id AS subject, subject_name AS name FROM tickets ORDER BY page",
    )
    .all<Readonly<Record<"profile" | "page" | "subject" | "name", string | null>>>();
  return results;
};

const forgets = async () => {
  const db = await cireDb();
  const { results } = await db
    .prepare(
      "SELECT kind, id, asked_at AS askedAt, answered_at IS NOT NULL AS answered, failed_at AS failedAt FROM support_forgets ORDER BY kind, id",
    )
    .all<Readonly<Record<string, string | number | null>>>();
  return results;
};

const anHourPasses = async () => {
  const db = await cireDb();
  await db
    .prepare("UPDATE support_forgets SET answered_at = answered_at - 3600000 WHERE answered_at > 0")
    .run();
};

const runCron = async (cron: string) => {
  const worker = await booted.mf.getWorker("cire-api");
  await worker.scheduled({ cron });
};

const openUnder = async (profile: string, page: string, sendKey: string, weddingId?: string) => {
  const opened = await told(profile, "POST", "/tickets", {
    as: "host",
    sendKey,
    text: WORDS,
    page,
    weddingId,
  });
  const { id, reference } = opened.body as { readonly id: string; readonly reference: string };
  const support = await supportDb();
  const row = await support
    .prepare("SELECT send_key AS key FROM tickets WHERE id = ?1")
    .bind(id)
    .first<{ readonly key: string }>();
  Object.assign(names, {
    [id]: `ticket of ${page}`,
    [reference]: `reference of ${page}`,
    [String(row?.key)]: `key of ${page}`,
  });
  return { status: opened.status, id };
};

const open = async (profile: string, page: string, weddingId: string) =>
  (await openUnder(profile, page, `key_support_${page}`, weddingId)).status;

async function whileTheWorkerFails<A>(act: () => Promise<A>): Promise<A> {
  const support = await supportDb();
  const failures = () => booted.logs.join("").split("Musubi support forget failed").length;
  const before = failures();
  await support.prepare("ALTER TABLE tickets RENAME TO tickets_away").run();
  try {
    const done = await act();
    await expect.poll(failures, { timeout: 15_000 }).toBeGreaterThan(before);
    return done;
  } finally {
    await support.prepare("ALTER TABLE tickets_away RENAME TO tickets").run();
  }
}

async function removeCireData(profile: string): Promise<number> {
  const headers = {
    origin: portal(),
    "cf-connecting-ip": "198.51.100.9",
    "content-type": "application/json",
  };
  const asked = await booted.mf.dispatchFetch(
    `${ORIGIN}/api/organiser/account/removal/confirmation`,
    { method: "POST", headers: { ...headers, cookie: cookies[profile] ?? "" }, body: "{}" },
  );
  expect(asked.status).toBe(200);
  const confirmation = (asked.headers.get("set-cookie") ?? "").split(";")[0];
  const removed = await booted.mf.dispatchFetch(`${ORIGIN}/api/organiser/account`, {
    method: "DELETE",
    headers: { ...headers, cookie: `${cookies[profile]}; ${confirmation}` },
    body: JSON.stringify({ code: CODE, deleteEverything: true }),
  });
  await removed.text();
  return removed.status;
}

const HAND_BACK_CRON = "30 4 * * *";
const DAILY_CRON = "0 4 * * *";

test("after 'Remove my Cire data', a ticket begun before the removal is deleted even when it was written after the first request to forget, and one the person writes after signing in again stays", async () => {
  await seedWedding(PAST_WED, PAST_NAME, { [HOST]: "owner" });
  expect(await open(COHOST, "cohost", WED)).toBe(201);
  const theirs = { profile: COHOST, page: "cohost", subject: WED, name: WED_NAME };
  const before = await tickets();
  expect(before).toEqual([theirs, { profile: HOST, page: "guests", subject: WED, name: WED_NAME }]);

  const begunAt = epochMilliseconds();
  const status = await removeCireData(HOST);
  expect(status).toBe(200);
  await expect.poll(tickets, { timeout: 15_000 }).toEqual([theirs]);
  const afterFirstAsk = await tickets();
  const queued = await forgets();
  expect(queued).toEqual([
    { kind: "person", id: HOST, askedAt: expect.any(Number), answered: 0, failedAt: null },
  ]);
  expect(Number(queued[0]?.askedAt)).toBeGreaterThanOrEqual(begunAt);

  const caller = await booted.mf.getWorker(SUPPORT_CALLER_WORKER);
  const late = await caller.fetch("http://localhost/", {
    method: "POST",
    body: JSON.stringify({
      binding: "SUPPORT",
      method: "open",
      input: {
        profile: HOST,
        sender: "host",
        sendKey: "key_support_late",
        text: WORDS,
        about: { page: "late" },
        begunAt,
      },
    }),
  });
  const written = (await late.json()) as { readonly id: string; readonly reference: string };
  expect(written).toMatchObject({ ok: true });
  Object.assign(names, { [written.id]: "ticket late", [written.reference]: "reference late" });

  cookies[HOST] = await signedIn(HOST);
  await seedWedding(NEW_WED, PAST_NAME, { [HOST]: "owner" });
  expect(await open(HOST, "new", NEW_WED)).toBe(201);
  const anew = { profile: HOST, page: "new", subject: NEW_WED, name: PAST_NAME };
  const lateHeld = await tickets();
  expect(lateHeld).toEqual([
    theirs,
    { profile: HOST, page: "late", subject: null, name: null },
    anew,
  ]);

  await runCron(HAND_BACK_CRON);
  await expect.poll(tickets, { timeout: 15_000 }).toEqual([theirs, anew]);
  await expect.poll(forgets, { timeout: 15_000 }).toEqual([{ ...queued[0], answered: 1 }]);
  await anHourPasses();
  await runCron(HAND_BACK_CRON);
  await expect.poll(forgets, { timeout: 15_000 }).toEqual([]);
  const last = await tickets();
  expect(last).toEqual([theirs, anew]);
  Object.assign(proof, {
    "a host removes their Cire data": {
      before,
      status,
      "after the first ask": afterFirstAsk,
      "a ticket begun before it lands, and one after signing in again": lateHeld,
      "after two scheduled asks": last,
    },
  });
});

test("a purged wedding is taken off each ticket that names it, which stays", async () => {
  const db = await cireDb();
  await db
    .prepare("UPDATE weddings SET deleted_at = ?1 WHERE id = ?2")
    .bind(Math.floor(epochMilliseconds() / 1_000) - 9 * 86_400, NEW_WED)
    .run();
  const before = await tickets();
  await runCron(DAILY_CRON);
  const nameless = { subject: null, name: null };
  await expect
    .poll(tickets, { timeout: 30_000 })
    .toEqual(before.map((ticketOf) => ({ ...ticketOf, ...nameless })));
  const queued = await forgets();
  expect(queued.map(({ kind, answered }) => ({ kind, answered }))).toEqual(
    [PAST_WED, WED, NEW_WED].map(() => ({ kind: "wedding", answered: 0 })),
  );
  Object.assign(proof, {
    "a wedding is purged": { before, after: await tickets(), queued: queued.length },
  });
  await runCron(HAND_BACK_CRON);
  await expect
    .poll(async () => (await forgets()).every(({ answered }) => answered === 1), {
      timeout: 15_000,
    })
    .toBe(true);
});

test("a ticket sent again under one key after a removal and a new sign-in is a new ticket, and the only one shown; it stays when the queue is answered", async () => {
  const KEY = "key_support_kept_by_the_tab";
  const first = await openUnder(HOST, "before-removal", KEY);
  expect((await openUnder(HOST, "before-removal", KEY)).id).toBe(first.id);
  expect(await whileTheWorkerFails(() => removeCireData(HOST))).toBe(200);
  const kept = await tickets();
  expect(kept.map(({ page }) => page)).toContain("before-removal");

  cookies[HOST] = await signedIn(HOST);
  const second = await openUnder(HOST, "after-removal", KEY);
  expect([first.status, second.status]).toEqual([201, 201]);
  expect(second.id).not.toBe(first.id);
  const shown = await told(HOST, "GET", "/tickets?as=host");
  const written = await told(HOST, "POST", `/tickets/${first.id}/messages`, {
    sendKey: "key_support_late_message",
    text: MORE,
  });
  expect(shown).toMatchObject({ status: 200, body: { tickets: [{ id: second.id }] } });
  expect(written).toEqual({ status: 404, body: { error: "not_found" } });
  expect(await forgets()).toContainEqual(expect.objectContaining({ id: HOST, answered: 0 }));

  await runCron(HAND_BACK_CRON);
  const pages = async () =>
    (await tickets()).filter(({ profile }) => profile === HOST).map(({ page }) => page);
  await expect.poll(pages, { timeout: 15_000 }).toEqual(["after-removal"]);
  Object.assign(proof, {
    "one key, before a removal and after a new sign-in": {
      kept,
      shown,
      written,
      after: await tickets(),
    },
  });
});

test("what cire-api and the Musubi support Worker logged holds no words, address, name, reference, key, ticket or person, and no entry about support holds a wedding", () => {
  const logs = stripVTControlCharacters(booted.logs.join(""));
  const entries = logs.match(/^\{$[\s\S]*?^\}$/gm) ?? [];
  expect(entries).toHaveLength(logs.match(/^ {2}message:/gm)?.length ?? 0);
  const aboutSupport = entries.filter((entry) => /\bsupport\b|musubi_support/i.test(entry));
  expect(aboutSupport.join("\n")).toContain("musubi_support: call refused");

  const kept = [
    ...Object.keys(names),
    "key_support_",
    WED_NAME,
    PAST_NAME,
    WORDS,
    MORE,
    ADDRESS,
    HOST,
    COHOST,
  ];
  expect(kept.length).toBeGreaterThan(20);
  expect(kept.filter((value) => logs.includes(value))).toEqual([]);
  const ids = [WED, PAST_WED, NEW_WED];
  expect(aboutSupport.filter((entry) => ids.some((id) => entry.includes(id)))).toEqual([]);
});
