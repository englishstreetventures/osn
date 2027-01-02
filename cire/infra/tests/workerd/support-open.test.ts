import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { epochMilliseconds } from "@shared/temporal/now";
import { Response as MiniflareResponse } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildMusubiWorker } from "../../../../musubi/infra/tests/workerd/build";
import {
  SUPPORT_WORKER,
  type BuiltSupport,
} from "../../../../musubi/infra/tests/workerd/support-worker";
import { scrubbed } from "../../../../shared/infra/tests/support/ai-proof";
import { bootCireApi, cireApiOf, secretNamesOf, type Booted } from "./boot";
import { buildCireApi, type BuiltWorker } from "./build";

const ARTIFACTS = resolve(import.meta.dirname, "../../../../e2e-artifacts/support-connect");
const OPEN = "https://api.example.test/api/support/open";
const SECRET = "SUPPORT_TURNSTILE_SECRET_KEY";
const IP = "198.51.100.23";
const OTHER_IP = "198.51.100.24";
const BUSY_NETWORK = "198.51.100.10";
const WED = "wed_support_open";
const WED_NAME = "Ana and Ben";
const SLUG = "ana-and-ben-spring";
const GONE_SLUG = "a-deleted-wedding";
const WORDS = "My code does not work";
const GUEST_ADDRESS = "guest@support.example";
const OTHER_ADDRESS = "someone@support.example";
const GUEST_KEY = "00000000-0000-4000-8000-000000000011";
const OTHER_KEY = "00000000-0000-4000-8000-000000000012";
const NO_ADDRESS_KEY = "00000000-0000-4000-8000-000000000013";
const TESTING_KEY = "00000000-0000-4000-8000-000000000014";
const NO_ADDRESS = "no-address-at-all";
const SOLVED = "solved-token-";
const TESTING = "testing-token-";

const proof: Record<string, unknown> = {};
const names: Record<string, string> = {};

let work: string;
let cireApi: { readonly outdir: string; readonly built: BuiltWorker };
let support: BuiltSupport;

const vars = cireApiOf("dev").vars;
const INVITE = String(vars.WEB_ORIGIN).split(",")[0] ?? "";
const LANDING = String(vars.MARKETING_ORIGIN);

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "cire-support-open-"));
  const outdir = join(work, "cire-api");
  cireApi = { outdir, built: buildCireApi("dev", outdir) };
  const supportOut = join(work, "musubi-support");
  support = { outdir: supportOut, built: buildMusubiWorker("MusubiSupport", "dev", supportOut) };
}, 600_000);

afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(
    join(ARTIFACTS, "cire-open.json"),
    `${JSON.stringify(scrubbed(proof, names), null, 2)}\n`,
  );
  rmSync(work, { recursive: true, force: true });
});

const fromGuest = {
  from: "guest",
  slug: SLUG,
  page: "invite",
  sendKey: GUEST_KEY,
  text: WORDS,
  replyTo: GUEST_ADDRESS,
  turnstileToken: `${SOLVED}1`,
};
const fromSignedOut = {
  from: "signed_out",
  page: "sign-in-host",
  sendKey: OTHER_KEY,
  text: WORDS,
  replyTo: OTHER_ADDRESS,
  turnstileToken: `${SOLVED}2`,
};

const ask = async (booted: Booted, origin: string, body?: unknown, ip: string = IP) => {
  const response = await booted.mf.dispatchFetch(OPEN, {
    method: body === undefined ? "GET" : "POST",
    headers: { origin, "cf-connecting-ip": ip, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    admits: response.headers.get("access-control-allow-origin") === origin,
    body: (await response.json()) as unknown,
  };
};

describe.each([
  ["SUPPORT_OPEN is true", { SUPPORT_OPEN: "true" }],
  ["SUPPORT_OPEN is unset", {}],
] as const)(
  "a deployed cire-api with no Turnstile secret for support, where %s",
  (when, extraVars) => {
    let booted: Booted;

    beforeAll(async () => {
      const secrets = secretNamesOf("dev").filter((name) => name !== SECRET);
      booted = await bootCireApi(cireApi.outdir, cireApi.built, "dev", secrets, {
        support,
        extraVars,
      });
    }, 600_000);

    afterAll(async () => {
      await booted?.mf.dispose();
    });

    test("offers no form and takes no send", async () => {
      expect(booted.served).not.toContain(SECRET);
      const seen = {
        read: await ask(booted, LANDING),
        guest: await ask(booted, INVITE, fromGuest),
        "signed out": await ask(booted, LANDING, fromSignedOut),
      };
      Object.assign(proof, { [`no secret, ${when}`]: seen });
      const off = { status: 404, admits: true, body: { error: "support_off" } };
      expect(seen).toEqual({
        read: { status: 200, admits: true, body: { on: false } },
        guest: off,
        "signed out": off,
      });
    });
  },
);

describe("with the secret, through both real bundles", () => {
  let booted: Booted;
  const verified: { readonly secret: string | null; readonly remoteip: string | null }[] = [];

  beforeAll(async () => {
    const spent = new Set<string>();
    booted = await bootCireApi(cireApi.outdir, cireApi.built, "dev", secretNamesOf("dev"), {
      support,
      extraVars: { SUPPORT_OPEN: "true" },
      outbound: async (request) => {
        if (new URL(request.url).hostname !== "challenges.cloudflare.com") return undefined;
        const form = new URLSearchParams(await request.text());
        verified.push({ secret: form.get("secret"), remoteip: form.get("remoteip") });
        const token = form.get("response") ?? "";
        if (token.startsWith(TESTING)) {
          return MiniflareResponse.json({
            success: true,
            metadata: { result_with_testing_key: true },
          });
        }
        const isGood = token.startsWith(SOLVED) && !spent.has(token);
        spent.add(token);
        return MiniflareResponse.json({ success: isGood });
      },
    });
    const now = Math.floor(epochMilliseconds() / 1_000);
    const db = await booted.mf.getD1Database("DB", "cire-api");
    for (const [id, slug, name, deletedAt] of [
      [WED, SLUG, WED_NAME, null],
      ["wed_support_gone", GONE_SLUG, "A deleted wedding", now],
    ] as const) {
      await db
        .prepare(
          "INSERT INTO weddings (id, slug, display_name, created_at, updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?4, ?5)",
        )
        .bind(id, slug, name, now, deletedAt)
        .run();
    }
  }, 600_000);

  afterAll(async () => {
    await booted?.mf.dispose();
  });

  const held = async () => {
    const db = await booted.mf.getD1Database("DB", SUPPORT_WORKER);
    const { results } = await db
      .prepare(
        `SELECT t.reference, t.product, t.sender, t.profile_id, t.reply_to, t.page, t.subject_kind, t.subject_id, t.subject_name, t.status, m.author, m.body
         FROM tickets t JOIN messages m ON m.ticket_id = t.id ORDER BY m.seq`,
      )
      .all<Readonly<Record<string, string | null>>>();
    return results;
  };

  test("a guest's and a signed-out person's tickets reach the Musubi support Worker's database with no profile, the guest's with the wedding cire holds; a token spent twice opens nothing, and a new one gets the first reference", async () => {
    const read = await ask(booted, INVITE);
    const guest = await ask(booted, INVITE, fromGuest);
    const spentToken = await ask(booted, INVITE, fromGuest);
    const again = await ask(booted, INVITE, { ...fromGuest, turnstileToken: `${SOLVED}3` });
    const signedOut = await ask(booted, LANDING, fromSignedOut);
    for (const [who, { body }] of Object.entries({ guest, signedOut })) {
      names[(body as { readonly reference: string }).reference] = `reference of ${who}`;
    }
    const rows = await held();
    Object.assign(proof, {
      "with the secret": { read, guest, "a spent token": spentToken, again, signedOut, rows },
    });

    const taken = {
      status: 201,
      admits: true,
      body: { reference: expect.stringMatching(/^CS-/) },
    };
    expect({ read, guest, signedOut }).toEqual({
      read: { status: 200, admits: true, body: { on: true } },
      guest: taken,
      signedOut: taken,
    });
    expect(spentToken).toEqual({
      status: 403,
      admits: true,
      body: { error: "turnstile_failed" },
    });
    expect(again).toEqual(guest);
    const row = {
      product: "cire",
      profile_id: null,
      status: "new",
      author: "customer",
      body: WORDS,
    };
    expect(rows).toEqual([
      {
        ...row,
        reference: (guest.body as { readonly reference: string }).reference,
        sender: "guest",
        reply_to: GUEST_ADDRESS,
        page: "invite",
        subject_kind: "wedding",
        subject_id: WED,
        subject_name: WED_NAME,
      },
      {
        ...row,
        reference: (signedOut.body as { readonly reference: string }).reference,
        sender: "signed_out",
        reply_to: OTHER_ADDRESS,
        page: "sign-in-host",
        subject_kind: null,
        subject_id: null,
        subject_name: null,
      },
    ]);
    expect(verified).toEqual(
      Array.from({ length: 4 }, () => ({ secret: booted.secrets[SECRET], remoteip: IP })),
    );
  });

  test("a deleted wedding's invite, and an address the Worker will not take, open nothing", async () => {
    const before = await held();
    const gone = await ask(booted, INVITE, {
      ...fromGuest,
      slug: GONE_SLUG,
      turnstileToken: `${SOLVED}4`,
    });
    const noAddress = await ask(
      booted,
      LANDING,
      {
        ...fromSignedOut,
        sendKey: NO_ADDRESS_KEY,
        replyTo: NO_ADDRESS,
        turnstileToken: `${SOLVED}5`,
      },
      OTHER_IP,
    );
    Object.assign(proof, { "a deleted wedding": gone, "no address": noAddress });
    expect(gone).toEqual({ status: 404, admits: true, body: { error: "wedding_not_found" } });
    expect(noAddress).toEqual({ status: 400, admits: true, body: { error: "bad_request" } });
    expect(await held()).toEqual(before);
  });

  test("a token Cloudflare passes under one of its test secrets opens nothing, and the log says our secret is refused", async () => {
    const before = await held();
    const tested = await ask(
      booted,
      LANDING,
      { ...fromSignedOut, sendKey: TESTING_KEY, turnstileToken: `${TESTING}1` },
      OTHER_IP,
    );
    Object.assign(proof, { "a test secret": tested });
    expect(tested).toEqual({ status: 403, admits: true, body: { error: "turnstile_failed" } });
    expect(await held()).toEqual(before);
    expect(stripVTControlCharacters(booted.logs.join(""))).toContain(
      "Turnstile refused our secret",
    );
  });

  test("one address sends five times in a minute, and its sixth is 429", async () => {
    const minute = () => Math.floor(epochMilliseconds() / 60_000);
    const sixFrom = async (ip: string) => {
      const began = minute();
      const sent: Awaited<ReturnType<typeof ask>>[] = [];
      for (let count = 0; count < 6; count += 1) sent.push(await ask(booted, LANDING, {}, ip));
      return { sent, inOneMinute: minute() === began };
    };
    const first = await sixFrom(`${BUSY_NETWORK}1`);
    const { sent, inOneMinute } = first.inOneMinute ? first : await sixFrom(`${BUSY_NETWORK}2`);
    Object.assign(proof, { "six sends from one address": sent });
    expect(inOneMinute).toBe(true);
    const unread = { status: 400, admits: true, body: { error: "bad_request" } };
    expect(sent).toEqual([
      ...Array.from({ length: 5 }, () => unread),
      { status: 429, admits: true, body: { error: "Too many requests" } },
    ]);
  });

  test("neither Worker logged an address, slug, name, word, key, token, reference or secret", () => {
    const logs = stripVTControlCharacters(booted.logs.join(""));
    expect(logs).toContain("musubi_support: call refused");
    const kept = [
      GUEST_ADDRESS,
      OTHER_ADDRESS,
      NO_ADDRESS,
      IP,
      OTHER_IP,
      BUSY_NETWORK,
      SLUG,
      GONE_SLUG,
      WED,
      WED_NAME,
      WORDS,
      GUEST_KEY,
      OTHER_KEY,
      NO_ADDRESS_KEY,
      TESTING_KEY,
      SOLVED,
      TESTING,
      ...Object.keys(names),
      booted.secrets[SECRET] ?? SECRET,
    ];
    expect(kept.length).toBe(20);
    expect(kept.filter((value) => logs.includes(value))).toEqual([]);
  });
});
