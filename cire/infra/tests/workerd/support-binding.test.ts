import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { epochMilliseconds } from "@shared/temporal/now";
import { afterAll, beforeAll, expect, expectTypeOf, test } from "vitest";

import type { SupportBinding } from "../../../../cire/api/src/lib/support-worker";
import { buildMusubiWorker } from "../../../../musubi/infra/tests/workerd/build";
import { SUPPORT_WORKER } from "../../../../musubi/infra/tests/workerd/support-worker";
import type { CireSupportCalls } from "../../../../musubi/support/src/contract";
import { scrubbed } from "../../../../shared/infra/tests/support/ai-proof";
import { bootCireApi, cireApiOf, secretNamesOf, type Booted } from "./boot";
import { buildCireApi } from "./build";

const ARTIFACTS = resolve(import.meta.dirname, "../../../../e2e-artifacts/support-connect");
const API = "https://api.example.test/api/support";
const HOST = "usr_support_host";
const COHOST = "usr_support_cohost";
const WED = "wed_support";
const WED_NAME = "Ana and Ben";
const WORDS = "The guest list will not load";
const MORE = "It still will not load";
const ADDRESS = "ana@support.example";
const NOWHERE = "ticket_nowhere";

const proof: Record<string, unknown> = {};
const names: Record<string, string> = {};

let work: string;
let booted: Booted;
let cookies: Readonly<Record<string, string>>;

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
      `oss_${profile}`,
      createHash("sha256").update(token).digest("hex"),
      profile,
      `pw_${profile}`,
      now,
      now + 3_600,
    )
    .run();
  return `__Host-cire_org_session=${token}`;
}

async function seedWedding(): Promise<void> {
  const now = Math.floor(epochMilliseconds() / 1_000);
  const db = await cireDb();
  await db
    .prepare(
      "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?1, 'support', ?2, ?3, ?3)",
    )
    .bind(WED, WED_NAME, now)
    .run();
  for (const [profile, role] of [
    [HOST, "owner"],
    [COHOST, "editor"],
  ]) {
    await db
      .prepare(
        "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      )
      .bind(`whost_${profile}`, WED, profile, HOST, role, now)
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
  });
  await seedWedding();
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

async function ask(profile: string, method: string, path: string, body?: unknown) {
  const response = await booted.mf.dispatchFetch(`${API}${path}`, {
    method,
    headers: {
      cookie: cookies[profile] ?? "",
      origin: String(cireApiOf("dev").vars.WEB_ORIGIN).split(",")[0] ?? "",
      "cf-connecting-ip": "198.51.100.9",
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    text: await response.text(),
  };
}

const told = async (profile: string, method: string, path: string, body?: unknown) => {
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

test("a ticket a host opens through cire-api is in the Musubi support Worker's database, with the wedding's name from cire's", async () => {
  expectTypeOf<CireSupportCalls>().toExtend<Pick<SupportBinding, "list" | "read" | "open">>();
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
  const [begun, written] = [Number(rows[0]?.created_at), Number(rows[0]?.last_message_at)];
  expect(before).toBeLessThanOrEqual(begun);
  expect(begun).toBeLessThanOrEqual(written);
  expect(written).toBeLessThanOrEqual(after);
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
    createdAt: expect.any(Number),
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

test("what cire-api and the Musubi support Worker logged holds no words, address, name, reference or id", () => {
  const logs = stripVTControlCharacters(booted.logs.join(""));
  expect(logs).toContain("musubi_support: call refused");
  const kept = [...Object.keys(names), HOST, COHOST, WED, WED_NAME, WORDS, MORE, ADDRESS];
  expect(kept.length).toBeGreaterThan(9);
  expect(kept.filter((value) => logs.includes(value))).toEqual([]);
});
