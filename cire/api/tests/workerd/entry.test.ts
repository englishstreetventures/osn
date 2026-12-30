import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { D1Database } from "@cloudflare/workers-types";
import type { HubStub } from "@shared/realtime/server";
import { Temporal } from "@shared/temporal";

import { createD1Db } from "../../src/db";
import { DDL } from "../../src/db/setup";
import {
  deriveGuestLinkKeys,
  type GuestLinkTarget,
  sealGuestLink,
} from "../../src/lib/guest-comms-links";
import { hashGuestEmail, mailboxKey } from "../../src/services/email-suppression";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { fullWeddingKeys, fullWeddingStatements } from "../test-helpers/full-wedding";
import { Miniflare } from "../test-helpers/miniflare";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { readZip } from "../test-helpers/zip";
import { BUNDLE_DIR, cireApiBundle } from "./cire-api-bundle";

const HOOK_TIMEOUT_MS = 120_000;

let built: ReturnType<typeof cireApiBundle>;
let mf: Miniflare;

beforeAll(async () => {
  built = cireApiBundle();
  mf = new Miniflare({
    modules: [{ type: "ESModule", path: `${BUNDLE_DIR}/${built.main}` }],
    modulesRoot: BUNDLE_DIR,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    d1Databases: { DB: "cire-test-entry" },
    durableObjects: { REALTIME_HUB: { className: "TopicHub", useSQLite: true } },
    bindings: {
      OSN_ENV: "local",
      WEB_ORIGIN: "https://invite.example.test,https://host.example.test",
      OSN_JWKS_URL: "https://id.example.test/.well-known/jwks.json",
      OSN_ISSUER_URL: "https://id.example.test",
      OSN_AUDIENCE: "osn-access",
    },
  });
}, HOOK_TIMEOUT_MS);

afterAll(async () => {
  await mf?.dispose();
});

describe("src/entry.ts on workerd", () => {
  it("evaluates, and answers /realtime before the app", async () => {
    const res = await mf.dispatchFetch(
      `https://api.example.test/realtime/${encodeURIComponent("cire:wedding:wed_1")}`,
      { headers: { Upgrade: "websocket", Origin: "https://host.example.test" } },
    );
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("");
  });

  it.each([
    ["the not-found answer", "/nope", 404],
    ["a Response a handler builds", "/api/auth/oidc/start", 302],
  ])("sends nosniff on %s", async (_name, path, status) => {
    const res = await mf.dispatchFetch(`https://api.example.test${path}`, { redirect: "manual" });
    expect(res.status).toBe(status);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("runs the hub class it exports, with the whole module evaluated in its isolate", async () => {
    const hub = await mf.getDurableObjectNamespace("REALTIME_HUB");
    const stub = hub.get(hub.idFromName("cire:wedding:wed_1")) as unknown as HubStub;
    expect(
      await stub.publish(
        { topic: "cire:wedding:wed_1", kind: "members-changed", at: 1 },
        { evict: [], revoke: [] },
      ),
    ).toBe(0);
  });
});

describe("the wedding archive on workerd", () => {
  const W = "wed_workerd";
  const OWNER = "usr_workerd_owner";
  let archiveMf: Miniflare;
  let cookie: string;

  beforeAll(async () => {
    archiveMf = new Miniflare({
      modules: [{ type: "ESModule", path: `${BUNDLE_DIR}/${built.main}` }],
      modulesRoot: BUNDLE_DIR,
      compatibilityDate: built.compatibility.date,
      compatibilityFlags: [...built.compatibility.flags],
      d1Databases: { DB: "cire-test-archive" },
      r2Buckets: ["ASSETS", "SHEETS", "DELETION_RECORDS"],
      durableObjects: { REALTIME_HUB: { className: "TopicHub", useSQLite: true } },
      bindings: {
        OSN_ENV: "local",
        WEB_ORIGIN: "https://invite.example.test,https://host.example.test",
        OSN_JWKS_URL: "https://id.example.test/.well-known/jwks.json",
        OSN_ISSUER_URL: "https://id.example.test",
        OSN_AUDIENCE: "osn-access",
      },
    });
    const d1 = (await archiveMf.getD1Database("DB")) as unknown as D1Database;
    for (const statement of ddlStatements(DDL)) await d1.prepare(statement).run();
    const db = createD1Db(d1);
    for (const statement of fullWeddingStatements(W, { owner: OWNER })) await db.run(statement);
    cookie = `__Host-cire_org_session=${await seedOrganiserSession(db, OWNER)}`;
    const assets = await archiveMf.getR2Bucket("ASSETS");
    for (const key of fullWeddingKeys(W).assets) {
      await assets.put(key, new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), {
        httpMetadata: { contentType: "image/jpeg" },
      });
    }
    const sheets = await archiveMf.getR2Bucket("SHEETS");
    for (const key of fullWeddingKeys(W).sheets) await sheets.put(key, `Sheet,${key}\n`);
  }, HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await archiveMf?.dispose();
  });

  it("streams an owner's archive whose every entry checks", async () => {
    const res = await archiveMf.dispatchFetch(
      `https://api.example.test/api/organiser/weddings/${W}/archive`,
      { method: "POST", headers: { cookie, Origin: "https://host.example.test" } },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    const entries = readZip(new Uint8Array(await res.arrayBuffer()));
    const names = entries.map((entry) => entry.name);
    expect(names).toContain(`cire-wedding-slug-${W}/manifest.json`);
    expect(names.filter((name) => name.includes("/files/"))).toHaveLength(7);
    expect(entries.every((entry) => entry.crcMatches)).toBe(true);
  });

  describe.each(["Factory", "SystemV/PST8PDT"])("the zone name %s", (zone) => {
    const call = (method: string, path: string, body?: unknown) =>
      archiveMf.dispatchFetch(`https://api.example.test/api/organiser/weddings/${W}${path}`, {
        method,
        headers: {
          cookie,
          Origin: "https://host.example.test",
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    it.each([
      [
        "an RSVP deadline",
        "PUT",
        "/settings",
        { rsvpDeadline: "2099-06-20", rsvpDeadlineTimezone: zone },
      ],
      [
        "a task's run time",
        "PATCH",
        `/tasks/task_${W}`,
        { runTime: { kind: "fixed", at: "2099-06-20T12:00", timezone: zone } },
      ],
    ])("is refused on %s", async (_name, method, path, body) => {
      expect((await call(method, path, body)).status).toBe(400);
      const good = JSON.parse(JSON.stringify(body).replace(zone, "Australia/Sydney"));
      expect((await call(method, path, good)).status).toBe(200);
    });

    it("reads as no zone on a row that holds it", async () => {
      const d1 = await archiveMf.getD1Database("DB");
      await d1.batch([
        d1
          .prepare("UPDATE events SET start_at = ?, timezone = ? WHERE wedding_id = ?")
          .bind("2099-06-20T15:00:00+10:00", zone, W),
        d1
          .prepare(
            "UPDATE tasks SET run_at = NULL, run_timezone = NULL, run_offset_minutes = 30, event_id = (SELECT id FROM events WHERE wedding_id = ?1) WHERE wedding_id = ?1",
          )
          .bind(W),
      ]);
      const read = async (method: string, path: string) => {
        const res = await call(method, path);
        await res.arrayBuffer();
        return res.status;
      };
      expect({
        tasks: await read("GET", "/tasks"),
        sheet: await read("GET", "/run-sheet"),
        csv: await read("GET", "/run-sheet.csv"),
        archive: await read("POST", "/archive"),
      }).toEqual({ tasks: 200, sheet: 200, csv: 200, archive: 200 });
    });
  });

  it("records an owner's wedding delete in the bucket bound as DELETION_RECORDS", async () => {
    const res = await archiveMf.dispatchFetch(
      `https://api.example.test/api/organiser/weddings/${W}`,
      {
        method: "DELETE",
        headers: {
          cookie,
          Origin: "https://host.example.test",
          "content-type": "application/json",
        },
        body: JSON.stringify({ confirmSlug: `slug-${W}` }),
      },
    );
    expect(res.status).toBe(200);
    const bucket = await archiveMf.getR2Bucket("DELETION_RECORDS");
    const listed = await bucket.list({ prefix: "records/" });
    expect(listed.objects).toHaveLength(1);
    const stored = await bucket.get(listed.objects[0]!.key);
    expect(JSON.parse((await stored?.text()) ?? "null")).toEqual({
      v: 1,
      kind: "wedding_deleted",
      at: expect.any(Number),
      weddingId: W,
      profileId: OWNER,
    });
  });
});

describe("the guest email links on workerd", () => {
  const W = "wed_links";
  const SECRET = "guest-link-secret-for-workerd-0123456789";
  const ORIGINS = "https://invite.example.test,https://host.example.test";
  let linksMf: Miniflare;
  let d1: D1Database;

  beforeAll(async () => {
    linksMf = new Miniflare({
      modules: [{ type: "ESModule", path: `${BUNDLE_DIR}/${built.main}` }],
      modulesRoot: BUNDLE_DIR,
      compatibilityDate: built.compatibility.date,
      compatibilityFlags: [...built.compatibility.flags],
      d1Databases: { DB: "cire-test-links" },
      durableObjects: { REALTIME_HUB: { className: "TopicHub", useSQLite: true } },
      bindings: {
        OSN_ENV: "local",
        WEB_ORIGIN: ORIGINS,
        OSN_JWKS_URL: "https://id.example.test/.well-known/jwks.json",
        OSN_ISSUER_URL: "https://id.example.test",
        OSN_AUDIENCE: "osn-access",
        CIRE_GUEST_LINK_SECRET: SECRET,
      },
    });
    d1 = (await linksMf.getD1Database("DB")) as unknown as D1Database;
    for (const statement of ddlStatements(DDL)) await d1.prepare(statement).run();
    const db = createD1Db(d1);
    for (const statement of fullWeddingStatements(W)) await db.run(statement);
    await d1.prepare("DELETE FROM email_suppressions").run();
  }, HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await linksMf?.dispose();
  });

  const tokenFor = async (
    link: "unsubscribe" | "confirm",
    target: Partial<GuestLinkTarget> = {},
  ): Promise<string> =>
    sealGuestLink((await deriveGuestLinkKeys(SECRET))[link], {
      weddingId: W,
      guestId: `gst_${W}`,
      emailHash: await hashGuestEmail(W, "ada@example.test"),
      osnAccountId: null,
      sentAt: Temporal.Now.instant(),
      ...target,
    });

  async function open(
    method: "GET" | "POST",
    link: "unsubscribe" | "confirm",
    token: string,
    ip = "198.51.100.20",
  ) {
    const res = await linksMf.dispatchFetch(
      `https://api.example.test/api/guest-comms/${link}?t=${encodeURIComponent(token)}`,
      method === "GET"
        ? { headers: { "cf-connecting-ip": ip } }
        : {
            method,
            headers: {
              "cf-connecting-ip": ip,
              "content-type": "application/x-www-form-urlencoded",
            },
            body: "List-Unsubscribe=One-Click",
          },
    );
    return { status: res.status, headers: res.headers, title: titleOf(await res.text()) };
  }

  const titleOf = (page: string): string => /<title>(.*?)<\/title>/.exec(page)?.[1] ?? page;

  const stops = async () =>
    (await d1.prepare("SELECT email_hash, reason FROM email_suppressions").all()).results;

  it("compiles every route the links use", () => {
    expect(built.routes).toEqual(
      expect.arrayContaining([
        "GET /api/guest-comms/unsubscribe",
        "POST /api/guest-comms/unsubscribe",
        "GET /api/guest-comms/confirm",
        "POST /api/guest-comms/confirm",
      ]),
    );
  });

  it("takes a mail client's one-click POST, with a form body, no Origin and no cookie", async () => {
    const token = await tokenFor("unsubscribe");
    expect(await open("GET", "unsubscribe", token)).toMatchObject({
      status: 200,
      title: "Stop emails about this wedding",
    });
    expect(await stops()).toEqual([]);

    const stopped = await open("POST", "unsubscribe", token);
    expect(stopped).toMatchObject({ status: 200, title: "Emails stopped" });
    expect(Object.fromEntries(stopped.headers)).toMatchObject({
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    expect(await stops()).toEqual([
      {
        email_hash: mailboxKey(await hashGuestEmail(W, "ada@example.test")),
        reason: "unsubscribed",
      },
    ]);
  });

  it("answers each link with its own pages, and opens neither with the other's token", async () => {
    const other = { emailHash: "a".repeat(128) };
    expect(await open("GET", "confirm", await tokenFor("confirm", other))).toMatchObject({
      status: 200,
      title: "Confirm your email",
    });
    expect(await open("POST", "confirm", await tokenFor("confirm", other))).toMatchObject({
      status: 200,
      title: "Email confirmed",
    });
    for (const [link, token] of [
      ["confirm", await tokenFor("unsubscribe")],
      ["unsubscribe", await tokenFor("confirm")],
    ] as const) {
      for (const method of ["GET", "POST"] as const) {
        expect(await open(method, link, token)).toMatchObject({
          status: 400,
          title: "Link not recognised",
        });
      }
    }
  });

  it("answers a page, with Retry-After, past 30 opens a minute from one address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 30; i++) {
      statuses.push((await open("GET", "unsubscribe", "x", "198.51.100.21")).status);
    }
    expect(new Set(statuses)).toEqual(new Set([400]));
    for (const method of ["GET", "POST"] as const) {
      const refused = await open(method, "confirm", "x", "198.51.100.21");
      expect(refused).toMatchObject({ status: 429, title: "Too many tries" });
      expect(refused.headers.get("retry-after")).toBe("60");
      expect(refused.headers.get("content-type")).toBe("text/html; charset=utf-8");
    }
  });
});
