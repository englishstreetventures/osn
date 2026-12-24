import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, hostRsvpNotices, weddingHosts } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { deriveDigestStopKey, signDigestStopToken } from "../../src/lib/digest-stop";
import { TEST_CF_IP } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";

const SECRET = "test-oidc-client-secret";
const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";

function build(options: { secret?: string | null; maxRequests?: number } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  for (const [osnProfileId, role] of [
    [EDITOR, "editor"],
    [VIEWER, "viewer"],
  ] as const) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${role}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: now,
      })
      .run();
  }
  const app = createApp(db, {
    allowedOrigins: ["https://cireweddings.test"],
    digestStopSecret: options.secret === undefined ? SECRET : options.secret,
    digestStopLimiter: createRateLimiter({
      maxRequests: options.maxRequests ?? 1_000,
      windowMs: 60_000,
    }),
  });
  return { db, app };
}

async function tokenFor(osnProfileId: string, secret = SECRET): Promise<string> {
  const key = await deriveDigestStopKey(secret);
  return signDigestStopToken(key, { weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId });
}

function call(
  app: ReturnType<typeof build>["app"],
  method: "GET" | "POST",
  token: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const url = `http://localhost/api/rsvp-digest/stop?t=${encodeURIComponent(token)}`;
  const allHeaders = { "cf-connecting-ip": TEST_CF_IP, ...headers };
  return Promise.resolve(
    app.fetch(
      method === "GET"
        ? new Request(url, { headers: allHeaders })
        : new Request(url, {
            method: "POST",
            headers: allHeaders,
            body: "List-Unsubscribe=One-Click",
          }),
    ),
  );
}

function digestSetting(db: TestDb, osnProfileId: string) {
  return db
    .select({ enabled: hostRsvpNotices.digestEnabled })
    .from(hostRsvpNotices)
    .where(
      and(
        eq(hostRsvpNotices.weddingId, BOOTSTRAP_WEDDING_ID),
        eq(hostRsvpNotices.osnProfileId, osnProfileId),
      ),
    )
    .get();
}

describe("GET /api/rsvp-digest/stop", () => {
  it("asks to confirm and changes nothing — link scanners fetch every link", async () => {
    const { db, app } = build();
    const res = await call(app, "GET", await tokenFor(OWNER));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("form-action 'self'");
    const body = await res.text();
    expect(body).toContain('<form method="post">');
    expect(digestSetting(db, OWNER)).toBeUndefined();
  });

  it("answers 400 for a token signed with another secret", async () => {
    const { app } = build();
    const res = await call(app, "GET", await tokenFor(OWNER, "another-secret"));
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain("not recognised");
    expect(body).toContain('turn off "Email me a daily summary"');
  });
});

describe("POST /api/rsvp-digest/stop", () => {
  it.each([
    ["the owner", OWNER],
    ["an editor co-host", EDITOR],
  ])("turns the digest off for %s", async (_label, who) => {
    const { db, app } = build();
    const res = await call(app, "POST", await tokenFor(who), {
      "Content-Type": "application/x-www-form-urlencoded",
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("not get the daily RSVP summary");
    expect(body).toContain('turn on "Email me a daily summary"');
    expect(digestSetting(db, who)?.enabled).toBe(false);
  });

  it.each([
    ["a viewer, who is never mailed", VIEWER],
    ["someone with no seat", STRANGER],
  ])("writes nothing for %s, and answers as if it did", async (_label, who) => {
    const { db, app } = build();
    const res = await call(app, "POST", await tokenFor(who));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("not get the daily RSVP summary");
    expect(digestSetting(db, who)).toBeUndefined();
  });

  it("is reached with no Origin or a foreign one while the origin guard is live", async () => {
    const { db, app } = build();
    const token = await tokenFor(OWNER);
    expect((await call(app, "POST", token)).status).toBe(200);
    expect((await call(app, "POST", token, { Origin: "https://api.cire.test" })).status).toBe(200);
    expect(digestSetting(db, OWNER)?.enabled).toBe(false);
  });

  it("refuses a bad token before touching anything", async () => {
    const { db, app } = build();
    const res = await call(app, "POST", "not-a-token");
    expect(res.status).toBe(400);
    expect(digestSetting(db, OWNER)).toBeUndefined();
  });

  it.each(["GET", "POST"] as const)("answers %s with 503 when stop links are off", async (m) => {
    const { db, app } = build({ secret: null });
    const res = await call(app, m, await tokenFor(OWNER));
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('turn off "Email me a daily summary"');
    expect(digestSetting(db, OWNER)).toBeUndefined();
  });

  it.each([
    ["stopped", EDITOR],
    ["no_seat", VIEWER],
    ["no_seat", STRANGER],
  ])("logs %s for %s, and no id", async (outcome, who) => {
    const { app } = build();
    const token = await tokenFor(who);
    const logs = await captureLogs(async () => {
      await call(app, "POST", token);
    });
    expect(logs).toMatch(new RegExp(`rsvp digest stop\\s*\\{"outcome":"${outcome}"\\}`));
    expect(logs).not.toContain(who);
  });

  it("stops it whatever body a mail client sends", async () => {
    const { db, app } = build();
    const res = await call(app, "POST", await tokenFor(OWNER), {
      "Content-Type": "application/json",
    });
    expect(res.status).toBe(200);
    expect(digestSetting(db, OWNER)?.enabled).toBe(false);
  });

  it("says it did not stop anything when the write fails", async () => {
    const { db, app } = build();
    db.run(sql`DROP TABLE host_rsvp_notices`);
    const res = await call(app, "POST", await tokenFor(OWNER));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain("was not stopped");
  });

  it("is rate-limited per IP", async () => {
    const { app } = build({ maxRequests: 1 });
    const token = await tokenFor(OWNER);
    expect((await call(app, "POST", token)).status).toBe(200);
    expect((await call(app, "POST", token)).status).toBe(429);
  });
});
