import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, hostRsvpNotices, weddingHosts } from "@cire/db";
import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, DEV_OWNER_SEAT_ID, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { deriveDigestStopKey, signDigestStopToken } from "../../src/lib/digest-stop";
import { rsvpChangeService } from "../../src/services/rsvp-changes";
import { failStatements, recordStatements, TEST_CF_IP } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";

const SECRET = "test-oidc-client-secret";
const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";
const SEATS: Record<string, string> = {
  [OWNER]: DEV_OWNER_SEAT_ID,
  [EDITOR]: "whost_editor",
  [VIEWER]: "whost_viewer",
};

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
  const records = memoryDeletionRecordStore();
  const app = createApp(db, {
    deletionRecords: records,
    allowedOrigins: ["https://cireweddings.test"],
    derivedKeySecret: options.secret === undefined ? SECRET : options.secret,
    digestStopLimiter: createRateLimiter({
      maxRequests: options.maxRequests ?? 1_000,
      windowMs: 60_000,
    }),
  });
  return { db, app, records };
}

async function tokenFor(
  osnProfileId: string,
  secret = SECRET,
  { generation = 0, seatId = SEATS[osnProfileId] ?? "whost_none" } = {},
): Promise<string> {
  const key = await deriveDigestStopKey(secret);
  return signDigestStopToken(key, {
    weddingId: BOOTSTRAP_WEDDING_ID,
    osnProfileId,
    seatId,
    generation,
  });
}

async function v1TokenFor(osnProfileId: string): Promise<string> {
  const payload = new TextEncoder().encode(`v1\n${BOOTSTRAP_WEDDING_ID}\n${osnProfileId}`);
  const mac = await crypto.subtle.sign("HMAC", await deriveDigestStopKey(SECRET), payload);
  return [payload, new Uint8Array(mac)]
    .map((part) => part.toBase64({ alphabet: "base64url", omitPadding: true }))
    .join(".");
}

const switchDigest = (db: TestDb, osnProfileId: string, enabled: boolean) =>
  Effect.runPromise(
    rsvpChangeService
      .setDigest(BOOTSTRAP_WEDDING_ID, osnProfileId, enabled)
      .pipe(Effect.provideService(DbService, db)),
  );

const noticeRows = (db: TestDb) => db.select().from(hostRsvpNotices).all();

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

const answerOf = async (res: Response) => ({
  status: res.status,
  headers: [...res.headers],
  body: await res.text(),
});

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

  it("asks every valid link the same, and reads nothing from the database", async () => {
    const { db, app } = build();
    const confirm = await answerOf(await call(app, "GET", await tokenFor(OWNER)));
    await switchDigest(db, OWNER, false);
    await switchDigest(db, EDITOR, false);
    await switchDigest(db, EDITOR, true);
    const links = [
      await tokenFor(VIEWER),
      await tokenFor(STRANGER),
      await tokenFor(OWNER),
      await tokenFor(EDITOR),
      await v1TokenFor(EDITOR),
    ];
    const statements = recordStatements(db);
    for (const link of links) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect(await answerOf(await call(app, "GET", link))).toEqual(confirm);
    }
    expect(statements).toEqual([]);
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

  it("answers every link that turns nothing off the same, and writes and records nothing", async () => {
    const { db, app, records } = build();
    await switchDigest(db, OWNER, false);
    await switchDigest(db, EDITOR, false);
    await switchDigest(db, EDITOR, true);
    const before = noticeRows(db);

    const answers: Awaited<ReturnType<typeof answerOf>>[] = [];
    for (const link of [
      await tokenFor(OWNER),
      await tokenFor(STRANGER),
      await tokenFor(VIEWER),
      await tokenFor(EDITOR),
      await v1TokenFor(EDITOR),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      answers.push(await answerOf(await call(app, "POST", link)));
    }

    expect(answers[0]).toMatchObject({
      status: 400,
      body: expect.stringContaining(
        "There is nothing to turn off with this link. The summary is already off, or this link is from an old email. If you still get the daily summary, sign in and turn it off, or use the link in the newest one.",
      ),
    });
    expect(answers).toEqual(answers.map(() => answers[0]!));
    expect(noticeRows(db)).toEqual(before);
    expect(records.records()).toEqual([]);
  });

  it("is reached with no Origin or a foreign one while the origin guard is live", async () => {
    const { db, app } = build();
    expect((await call(app, "POST", await tokenFor(OWNER))).status).toBe(200);
    const foreign = { Origin: "https://api.cire.test" };
    expect((await call(app, "POST", await tokenFor(EDITOR), foreign)).status).toBe(200);
    expect(digestSetting(db, OWNER)?.enabled).toBe(false);
    expect(digestSetting(db, EDITOR)?.enabled).toBe(false);
  });

  it("refuses a bad token before touching anything", async () => {
    const { db, app } = build();
    for (const token of ["not-a-token", await tokenFor(OWNER, "another-secret")]) {
      let body = "";
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const logs = await captureLogs(async () => {
        const res = await call(app, "POST", token);
        expect(res.status).toBe(400);
        body = await res.text();
      });
      expect(body).toContain("not recognised");
      expect(logs).toContain('"outcome":"invalid"');
      expect(noticeRows(db)).toEqual([]);
    }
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
    ["nothing", VIEWER],
    ["nothing", STRANGER],
  ])('logs the outcome "%s" for %s, and no id', async (outcome, who) => {
    const { app } = build();
    const token = await tokenFor(who);
    const logs = await captureLogs(async () => {
      await call(app, "POST", token);
    });
    expect(logs).toMatch(new RegExp(`rsvp digest stop\\s*\\{"outcome":"${outcome}"\\}`));
    for (const id of [who, SEATS[who] ?? "whost_none", BOOTSTRAP_WEDDING_ID]) {
      expect(logs).not.toContain(id);
    }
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
    const { db, app, records } = build();
    await switchDigest(db, OWNER, true);
    const failing = failStatements(db, (statement) =>
      /^insert into "host_rsvp_notices"/i.test(statement),
    );
    const res = await call(app, "POST", await tokenFor(OWNER));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain("was not stopped");
    expect(failing.failed()).toBe(1);
    expect(digestSetting(db, OWNER)?.enabled).toBe(true);
    expect(records.records()).toEqual([]);
  });

  it("is rate-limited per IP", async () => {
    const { app } = build({ maxRequests: 1 });
    const token = await tokenFor(OWNER);
    expect((await call(app, "POST", token)).status).toBe(200);
    expect((await call(app, "POST", token)).status).toBe(429);
  });
});

describe("a stop link and the digest's switch", () => {
  it("a v1 link stops a digest never turned on again", async () => {
    const { db, app, records } = build();
    const res = await call(app, "POST", await v1TokenFor(EDITOR));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("not get the daily RSVP summary");
    expect(digestSetting(db, EDITOR)?.enabled).toBe(false);
    expect(records.records()).toHaveLength(1);
  });

  it("a link sent after the digest was turned on again stops it", async () => {
    const { db, app, records } = build();
    await switchDigest(db, EDITOR, false);
    await switchDigest(db, EDITOR, true);
    const generation = noticeRows(db)[0]!.digestGeneration;
    const token = await tokenFor(EDITOR, SECRET, { generation });
    expect((await call(app, "POST", token)).status).toBe(200);
    expect(digestSetting(db, EDITOR)?.enabled).toBe(false);
    expect(records.records()).toHaveLength(1);
  });

  it("a link sent to an earlier seat does not stop the digest of the seat given since", async () => {
    const { db, app } = build();
    const token = await tokenFor(EDITOR);
    db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, EDITOR)).run();
    db.insert(weddingHosts)
      .values({
        id: "whost_editor_again",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: EDITOR,
        addedByOsnProfileId: OWNER,
        role: "editor",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    expect((await call(app, "POST", token)).status).toBe(400);
    expect(noticeRows(db)).toEqual([]);

    const newest = await tokenFor(EDITOR, SECRET, { seatId: "whost_editor_again" });
    expect((await call(app, "POST", newest)).status).toBe(200);
    expect(digestSetting(db, EDITOR)?.enabled).toBe(false);
  });
});
