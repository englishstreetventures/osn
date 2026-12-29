import { describe, it, expect, beforeAll } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestAccountLinks,
  guests,
  organiserSessions,
  rsvps,
  sessions,
} from "@cire/db";
import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { CIRE_METRICS } from "../../src/metrics";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { hostCodeService } from "../../src/services/host-code";
import { organiserSessionService } from "../../src/services/organiser-session";
import type { OsnAccountResolver } from "../../src/services/osn-bridge";
import {
  beforeStatement,
  failLikeD1,
  failStatements,
  jsonBody,
  recordStatements,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { seedPlusOne } from "../test-helpers/plus-one";

const TESTFAMILY = "TESTONE-IVY-AA11";
const SAMPLETON = "TESTTWO-OAK-BB22";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const okResolver: OsnAccountResolver = async () => ({ ok: true, accountId: "acc_default" });

function buildApp(resolver: OsnAccountResolver | "disabled" = okResolver, linkingEnabled = true) {
  const db = createDb(":memory:");
  seedDb(db);
  const app = createApp(db, {
    claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    claimSessionLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    accountLinkLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    osnTestKey: auth.key,
    resolveOsnAccountId: resolver === "disabled" ? undefined : resolver,
    flags: createStaticFlags({ "cire.account-linking": linkingEnabled }),
  });
  return { db, app };
}

function guestIdByName(db: TestDb, firstName: string): string {
  const row = db
    .select({ id: guests.id, firstName: guests.firstName })
    .from(guests)
    .all()
    .find((g) => g.firstName === firstName);
  if (!row) throw new Error(`no seeded guest named ${firstName}`);
  return row.id;
}

const TEST_CF_IP = "203.0.113.7";
const TEST_ORIGIN = "http://localhost:4321";

async function claimCookie(app: ReturnType<typeof createApp>, publicId: string): Promise<string> {
  const res = await app.fetch(
    new Request("http://localhost/api/claim", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": TEST_CF_IP,
        Origin: TEST_ORIGIN,
      },
      body: JSON.stringify({ publicId }),
    }),
  );
  expect(res.status).toBe(200);
  const token = parseSessionToken(res.headers.get("Set-Cookie"), false);
  expect(token).not.toBeNull();
  return `cire_session=${token}`;
}

function chooseMember(
  app: ReturnType<typeof createApp>,
  cookie: string | undefined,
  guestId: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "cf-connecting-ip": TEST_CF_IP,
    Origin: TEST_ORIGIN,
  };
  if (cookie) headers["Cookie"] = cookie;
  return Promise.resolve(
    app.fetch(
      new Request("http://localhost/api/claim/member", {
        method: "POST",
        headers,
        body: JSON.stringify({ guestId }),
      }),
    ),
  );
}

async function postLink(
  app: ReturnType<typeof createApp>,
  opts: {
    cookie?: string;
    bearer?: string;
    guestId?: string;
    body?: unknown;
    unconfirmed?: boolean;
  },
): Promise<Response> {
  if (opts.guestId !== undefined) {
    const chosen = await chooseMember(app, opts.cookie, opts.guestId);
    if (chosen.status !== 200) return chosen;
  }
  const headers: Record<string, string> = {
    "cf-connecting-ip": TEST_CF_IP,
    Origin: TEST_ORIGIN,
  };
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  if (opts.bearer) headers["Authorization"] = `Bearer ${opts.bearer}`;
  const body =
    opts.guestId === undefined || opts.unconfirmed || typeof opts.body === "string"
      ? opts.body
      : { confirmedGuestId: opts.guestId, ...(opts.body as object | undefined) };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return app.fetch(
    new Request("http://localhost/api/account/link", {
      method: "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const requests = (result: string) => counterValue(CIRE_METRICS.accountLinkRequests, { result });

function rotatedCookie(res: Response, prior: string): string {
  const token = parseSessionToken(res.headers.get("Set-Cookie"), false);
  return token ? `cire_session=${token}` : prior;
}

describe("POST /api/account/link", () => {
  it("links an invitee given a guest session + OSN token (201)", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const guestId = guestIdByName(db, "Bo");

    const res = await postLink(app, { cookie, bearer, guestId });
    expect(res.status).toBe(201);
    expect(await jsonBody(res)).toEqual({ linked: true, guestId });

    const rows = db.select().from(guestAccountLinks).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.osnAccountId).toBe("acc_default");
    expect(rows[0]!.osnProfileId).toBe("usr_alice");
    expect(rows[0]!.guestId).toBe(guestId);
  });

  it("rotates the guest session cookie on a successful link", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const oldToken = cookie.replace("cire_session=", "");
    const bearer = await auth.sign("usr_alice");
    const guestId = guestIdByName(db, "Bo");

    const res = await postLink(app, { cookie, bearer, guestId });
    expect(res.status).toBe(201);

    const setCookie = res.headers.get("Set-Cookie");
    expect(setCookie).not.toBeNull();
    const newToken = parseSessionToken(setCookie, false);
    expect(newToken).not.toBeNull();
    expect(newToken).not.toBe(oldToken);

    const [rotated] = db.select().from(sessions).all();
    const thirtyDays = Temporal.Now.instant().epochMilliseconds + 30 * 24 * 60 * 60 * 1000;
    expect(Math.abs(rotated!.expiresAt.epochMilliseconds - thirtyDays)).toBeLessThan(60_000);

    const restore = (householdCookie: string) =>
      app.fetch(
        new Request("http://localhost/api/claim/session?slug=cire-wedding", {
          headers: { Cookie: householdCookie, "cf-connecting-ip": TEST_CF_IP },
        }),
      );
    expect((await restore(cookie)).status).toBe(401);

    const restored = await restore(`cire_session=${newToken}`);
    expect(restored.status).toBe(200);
    expect(((await jsonBody(restored)) as { member: unknown }).member).toEqual({ guestId });
  });

  it("keeps the link and the presented session, and sends no cookie, when the rotation cannot be written", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const guestId = guestIdByName(db, "Bo");
    const failing = failStatements(db, (q) => /^insert into "sessions"/i.test(q));
    const errors = await counterValue(CIRE_METRICS.sessionCreated, { result: "error" });

    let res: Response | undefined;
    const lines = await captureLogs(async () => {
      res = await postLink(app, { cookie, bearer, guestId });
    });
    failing.restore();
    expect(failing.failed()).toBe(1);
    expect(res!.status).toBe(201);
    expect(await jsonBody(res!)).toEqual({ linked: true, guestId });
    expect(parseSessionToken(res!.headers.get("Set-Cookie"), false)).toBeNull();
    expect(lines).toContain("session rotate failed");
    expect(lines).toContain(`{"reason":"DrizzleQueryError: Failed query: insert into`);
    expect(await counterValue(CIRE_METRICS.sessionCreated, { result: "error" })).toBe(errors + 1);
    const restored = await app.fetch(
      new Request("http://localhost/api/claim/session?slug=cire-wedding", {
        headers: { Cookie: cookie, "cf-connecting-ip": TEST_CF_IP },
      }),
    );
    expect(restored.status).toBe(200);
  });

  it("mints no session when the household's session ends between its check and the rotation", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const guestId = guestIdByName(db, "Bo");
    beforeStatement(db, /^insert into "sessions"/, () => {
      db.delete(sessions).run();
    });

    const res = await postLink(app, { cookie, bearer, guestId });
    expect(res.status).toBe(201);
    expect(parseSessionToken(res.headers.get("Set-Cookie"), false)).toBeNull();
    expect(db.select().from(sessions).all()).toEqual([]);
  });

  it("mints no session when the household's session expires between its check and the rotation", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const guestId = guestIdByName(db, "Bo");
    beforeStatement(db, /^insert into "sessions"/, () => {
      db.update(sessions)
        .set({
          expiresAt: Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds - 1000,
          ),
        })
        .run();
    });

    const res = await postLink(app, { cookie, bearer, guestId });
    expect(res.status).toBe(201);
    expect(parseSessionToken(res.headers.get("Set-Cookie"), false)).toBeNull();
    expect(
      db
        .select()
        .from(sessions)
        .all()
        .filter((r) => r.expiresAt.epochMilliseconds > Temporal.Now.instant().epochMilliseconds),
    ).toEqual([]);
  });

  describe("OSN credentials", () => {
    const linkWith = async (osn: (db: TestDb) => Promise<{ cookie?: string; bearer?: string }>) => {
      const { db, app } = buildApp();
      const guestCookie = await claimCookie(app, SAMPLETON);
      const { cookie, bearer } = await osn(db);
      const res = await postLink(app, {
        cookie: cookie ? `${guestCookie}; ${cookie}` : guestCookie,
        bearer,
        guestId: guestIdByName(db, "Bo"),
      });
      return { db, res };
    };

    it("links on a live organiser session cookie alone", async () => {
      const { db, res } = await linkWith(async (appDb) => ({
        cookie: `cire_org_session=${await seedOrganiserSession(appDb, "usr_alice")}`,
      }));
      expect(res.status).toBe(201);
      expect(db.select().from(guestAccountLinks).all()[0]?.osnProfileId).toBe("usr_alice");
    });

    const noticed = { emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version };
    const linkRow = (db: TestDb) =>
      db
        .select({
          accountEmail: guestAccountLinks.accountEmail,
          version: guestAccountLinks.emailNoticeVersion,
        })
        .from(guestAccountLinks)
        .all();

    it("keeps the signed-in account's address, normalised, when the notice was shown", async () => {
      const { db, app } = buildApp();
      const guestCookie = await claimCookie(app, SAMPLETON);
      const org = await seedOrganiserSession(db, "usr_Alice");
      const res = await postLink(app, {
        cookie: `${guestCookie}; cire_org_session=${org}`,
        guestId: guestIdByName(db, "Bo"),
        body: noticed,
      });
      expect(res.status).toBe(201);
      expect(linkRow(db)).toEqual([
        { accountEmail: "usr_alice@example.test", version: ACCOUNT_EMAIL_NOTICE.version },
      ]);
    });

    it("keeps no address when the notice was not shown, or the sign-in is a bearer token", async () => {
      const shown = buildApp();
      const shownCookie = await claimCookie(shown.app, SAMPLETON);
      const org = await seedOrganiserSession(shown.db, "usr_alice");
      const unshown = await postLink(shown.app, {
        cookie: `${shownCookie}; cire_org_session=${org}`,
        guestId: guestIdByName(shown.db, "Bo"),
      });
      expect(unshown.status).toBe(201);
      expect(linkRow(shown.db)).toEqual([{ accountEmail: null, version: null }]);

      const bearer = buildApp();
      const bearerCookie = await claimCookie(bearer.app, SAMPLETON);
      const res = await postLink(bearer.app, {
        cookie: bearerCookie,
        bearer: await auth.sign("usr_alice"),
        guestId: guestIdByName(bearer.db, "Bo"),
        body: noticed,
      });
      expect(res.status).toBe(201);
      expect(linkRow(bearer.db)).toEqual([
        { accountEmail: null, version: ACCOUNT_EMAIL_NOTICE.version },
      ]);
    });

    it("takes no address when a dead organiser cookie falls through to a bearer token", async () => {
      const { db, app } = buildApp();
      const guestCookie = await claimCookie(app, SAMPLETON);
      const res = await postLink(app, {
        cookie: `${guestCookie}; cire_org_session=not-a-live-session-token`,
        bearer: await auth.sign("usr_alice"),
        guestId: guestIdByName(db, "Bo"),
        body: noticed,
      });
      expect(res.status).toBe(201);
      expect(linkRow(db)[0]?.accountEmail).toBeNull();
    });

    it("takes no address when the organiser's session expires before the link is written", async () => {
      const { db, app } = buildApp();
      const guestCookie = await claimCookie(app, SAMPLETON);
      const org = await seedOrganiserSession(db, "usr_alice");
      beforeStatement(db, /^insert into "guest_account_links"/i, () => {
        db.update(organiserSessions)
          .set({
            expiresAt: Temporal.Instant.fromEpochMilliseconds(
              Temporal.Now.instant().epochMilliseconds - 1000,
            ),
          })
          .run();
      });
      const res = await postLink(app, {
        cookie: `${guestCookie}; cire_org_session=${org}`,
        guestId: guestIdByName(db, "Bo"),
        body: noticed,
      });
      expect(res.status).toBe(201);
      expect(linkRow(db)[0]?.accountEmail).toBeNull();
    });

    it("refuses a notice version that is not the current one, or a body it cannot read, and links nothing", async () => {
      for (const [body, error] of [
        [{ emailNoticeVersion: "account-email-2020-01-01" }, "email_notice_outdated"],
        [{ emailNoticeVersion: 7 }, "invalid_request"],
        [{ confirmedGuestId: true }, "invalid_request"],
        [{ confirmedGuestId: "g".repeat(65) }, "invalid_request"],
        ["not an object", "invalid_request"],
      ] as const) {
        const { db, app } = buildApp();
        const guestCookie = await claimCookie(app, SAMPLETON);
        const org = await seedOrganiserSession(db, "usr_alice");
        const res = await postLink(app, {
          cookie: `${guestCookie}; cire_org_session=${org}`,
          guestId: guestIdByName(db, "Bo"),
          body,
        });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error });
        expect(linkRow(db)).toEqual([]);
      }
    });

    it("falls through a dead organiser cookie to a valid bearer token", async () => {
      const { db, res } = await linkWith(async () => ({
        cookie: "cire_org_session=not-a-live-session-token",
        bearer: await auth.sign("usr_alice"),
      }));
      expect(res.status).toBe(201);
      expect(db.select().from(guestAccountLinks).all()[0]?.osnProfileId).toBe("usr_alice");
    });

    it("refuses a dead organiser cookie, an expired token and a foreign audience", async () => {
      for (const osn of [
        async () => ({ cookie: "cire_org_session=not-a-live-session-token" }),
        async () => ({ bearer: await auth.sign("usr_alice", { expiresIn: "-120s" }) }),
        async () => ({ bearer: await auth.sign("usr_alice", { audience: "some-other-aud" }) }),
      ]) {
        const { db, res } = await linkWith(osn);
        expect(res.status).toBe(401);
        expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
        expect(db.select().from(guestAccountLinks).all()).toEqual([]);
      }
    });
  });

  it("returns 401 without an OSN token (guest cookie alone is not enough)", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const res = await postLink(app, { cookie, guestId: guestIdByName(db, "Bo") });
    expect(res.status).toBe(401);
  });

  it("returns 401 without a guest session cookie", async () => {
    const { db, app } = buildApp();
    const bearer = await auth.sign("usr_alice");
    const res = await postLink(app, { bearer, guestId: guestIdByName(db, "Bo") });
    expect(res.status).toBe(401);
  });

  it("returns 403 when the guest belongs to another family", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, TESTFAMILY);
    const bearer = await auth.sign("usr_alice");
    const res = await postLink(app, { cookie, bearer, guestId: guestIdByName(db, "Bo") });
    expect(res.status).toBe(403);
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
  });

  it("returns 403 for a plus-one's seat, which no account may take", async () => {
    const { db, app } = buildApp();
    const samId = seedPlusOne(db, guestIdByName(db, "Bo"), { firstName: "Sam" });
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const res = await postLink(app, { cookie, bearer, guestId: samId });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "plus_one_seat" });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
  });

  it("returns 409 member_required when the session has chosen no member", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const res = await postLink(app, { cookie, bearer });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "member_required" });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
  });

  it("links the session's member and ignores any guestId in the body", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    expect((await chooseMember(app, cookie, bo)).status).toBe(200);
    const res = await app.fetch(
      new Request("http://localhost/api/account/link", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Authorization: `Bearer ${await auth.sign("usr_alice")}`,
          "cf-connecting-ip": TEST_CF_IP,
          Origin: TEST_ORIGIN,
        },
        body: JSON.stringify({ guestId: guestIdByName(db, "Cleo"), confirmedGuestId: bo }),
      }),
    );
    expect(res.status).toBe(201);
    expect(
      db
        .select()
        .from(guestAccountLinks)
        .all()
        .map((r) => r.guestId),
    ).toEqual([bo]);
  });

  it("links a one-member household's only member with no choice made", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, TESTFAMILY);
    const ada = guestIdByName(db, "Ada");
    const res = await postLink(app, {
      cookie,
      bearer: await auth.sign("usr_alice"),
      body: { confirmedGuestId: ada },
    });
    expect(res.status).toBe(201);
    expect(await jsonBody(res)).toEqual({ linked: true, guestId: ada });
  });

  it("returns 409 when the same invitee is linked twice", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const guestId = guestIdByName(db, "Bo");
    const first = await postLink(app, { cookie, bearer, guestId });
    expect(first.status).toBe(201);
    const res = await postLink(app, { cookie: rotatedCookie(first, cookie), bearer, guestId });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "already_linked" });
  });

  it("returns the SAME opaque 409 when one OSN account claims two seats in a family", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    const cleo = guestIdByName(db, "Cleo");
    const first = await postLink(app, { cookie, bearer: await auth.sign("usr_a"), guestId: bo });
    expect(first.status).toBe(201);
    const res = await postLink(app, {
      cookie: rotatedCookie(first, cookie),
      bearer: await auth.sign("usr_b"),
      guestId: cleo,
    });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "already_linked" });
  });

  it.each([
    ["the seat", "Bo", "acc_other"],
    ["the account a seat in the household", "Cleo", "acc_usr_a"],
  ])(
    "answers the same 409 when another request links %s between the read and the insert, as D1 words it",
    async (_, taken, osnAccountId) => {
      const { db, app } = buildApp(async (profileId) => ({
        ok: true,
        accountId: `acc_${profileId}`,
      }));
      failLikeD1(db);
      const cookie = await claimCookie(app, SAMPLETON);
      const bearer = await auth.sign("usr_a");
      beforeStatement(db, /^insert into "guest_account_links"/i, () => {
        insertGuestAccountLink(db, {
          guestId: guestIdByName(db, taken),
          osnAccountId,
          osnProfileId: "usr_other",
        });
      });
      const res = await postLink(app, { cookie, bearer, guestId: guestIdByName(db, "Bo") });
      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "already_linked" });
      expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
    },
  );

  it("returns 404 when OSN reports the profile does not exist", async () => {
    const { db, app } = buildApp(async () => ({ ok: false, reason: "profile_not_found" }));
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_ghost");
    const res = await postLink(app, { cookie, bearer, guestId: guestIdByName(db, "Bo") });
    expect(res.status).toBe(404);
  });

  it("returns 502 when the OSN account lookup throws (osn unavailable)", async () => {
    const { db, app } = buildApp(async () => {
      throw new Error("ECONNREFUSED");
    });
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const res = await postLink(app, { cookie, bearer, guestId: guestIdByName(db, "Bo") });
    expect(res.status).toBe(502);
  });

  it("returns 503 when account linking is not configured", async () => {
    const { app } = buildApp("disabled");
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    const res = await postLink(app, { cookie, bearer });
    expect(res.status).toBe(503);
  });
});

describe("POST /api/account/link — whose seat", () => {
  async function signedInAs(displayName: string | null) {
    const { db, app } = buildApp();
    const bo = guestIdByName(db, "Bo");
    const cleo = guestIdByName(db, "Cleo");
    const rename = (id: string, firstName: string, lastName: string, nickname: string | null) =>
      db.update(guests).set({ firstName, lastName, nickname }).where(eq(guests.id, id)).run();
    rename(bo, "Zoë", "van der Berg", "Zed");
    rename(cleo, "José", "Núñez", null);
    const guestCookie = await claimCookie(app, SAMPLETON);
    const org = await seedOrganiserSession(db, "usr_alice", displayName);
    const cookie = `${guestCookie}; cire_org_session=${org}`;
    const link = async (guestId: string, body?: unknown) => {
      const res = await postLink(app, { cookie, guestId, body, unconfirmed: true });
      return { status: res.status, body: await jsonBody(res) };
    };
    const linked = () =>
      db
        .select({ guestId: guestAccountLinks.guestId })
        .from(guestAccountLinks)
        .all()
        .map((r) => r.guestId);
    return { db, bo, cleo, link, linked };
  }

  it.each([
    "Zoë",
    "zoe",
    "  ZOE  ",
    "Zoë van der Berg",
    "zoe vanderberg",
    "Van der Berg, Zoë",
    "Zed",
    "zed van-der-berg",
  ])("links at once when the account's name is the guest's: %p", async (displayName) => {
    const { bo, link, linked } = await signedInAs(displayName);
    expect((await link(bo)).status).toBe(201);
    expect(linked()).toEqual([bo]);
  });

  it.each([null, "", "   ", "!?", "van der Berg", "Zo", "Zoë Smith", "Alice"])(
    "asks for confirmation when the account's name is nobody's in the household: %p",
    async (displayName) => {
      const { bo, link, linked } = await signedInAs(displayName);
      const before = await requests("confirmation_required");
      expect(await link(bo)).toEqual({ status: 422, body: { error: "confirmation_required" } });
      expect((await requests("confirmation_required")) - before).toBe(1);
      expect(linked()).toEqual([]);
    },
  );

  it("names the other guest the account's name is, and links nobody", async () => {
    const { bo, cleo, link, linked } = await signedInAs("jose nunez");
    const before = await requests("other_guest_matches");
    expect(await link(bo)).toEqual({
      status: 422,
      body: {
        error: "other_guest_matches",
        guest: { guestId: cleo, firstName: "José", lastName: "Núñez", nickname: null },
      },
    });
    expect((await requests("other_guest_matches")) - before).toBe(1);
    expect(linked()).toEqual([]);
  });

  it("links the chosen guest when both share the account's name", async () => {
    const { db, bo, cleo, link, linked } = await signedInAs("Zoë");
    db.update(guests).set({ firstName: "Zoe" }).where(eq(guests.id, cleo)).run();
    expect((await link(bo)).status).toBe(201);
    expect(linked()).toEqual([bo]);
  });

  it("never names a guest no account could take: one already linked, or a plus-one", async () => {
    const taken = await signedInAs("José");
    insertGuestAccountLink(taken.db, {
      guestId: taken.cleo,
      osnAccountId: "acc_other",
      osnProfileId: "usr_other",
    });
    expect((await taken.link(taken.bo)).body).toEqual({ error: "confirmation_required" });

    const plusOne = await signedInAs("Sam");
    seedPlusOne(plusOne.db, plusOne.bo, { firstName: "Sam" });
    expect((await plusOne.link(plusOne.bo)).body).toEqual({ error: "confirmation_required" });
  });

  it("never names a guest of another household", async () => {
    const { bo, link } = await signedInAs("Ada");
    expect((await link(bo)).body).toEqual({ error: "confirmation_required" });
  });

  it.each([null, "José Núñez"])(
    "links on a confirmation that names the session's guest, and on no other: %p",
    async (displayName) => {
      const { bo, cleo, link, linked } = await signedInAs(displayName);
      expect((await link(bo, { confirmedGuestId: cleo })).status).toBe(422);
      expect(linked()).toEqual([]);
      expect((await link(bo, { confirmedGuestId: bo })).status).toBe(201);
      expect(linked()).toEqual([bo]);
    },
  );

  it("answers 409 for a linked seat before any question about names", async () => {
    const { db, bo, link } = await signedInAs("José");
    insertGuestAccountLink(db, {
      guestId: bo,
      osnAccountId: "acc_other",
      osnProfileId: "usr_other",
    });
    expect(await link(bo)).toEqual({ status: 409, body: { error: "already_linked" } });
  });

  it("answers 409 for an account already linked in the household before any question about names", async () => {
    const { db, bo, cleo, link } = await signedInAs("Alice");
    insertGuestAccountLink(db, {
      guestId: cleo,
      osnAccountId: "acc_default",
      osnProfileId: "usr_alice_other",
    });
    expect(await link(bo)).toEqual({ status: 409, body: { error: "already_linked" } });
  });

  it("asks a sign-in with no name to confirm", async () => {
    const { db, app } = buildApp();
    const res = await postLink(app, {
      cookie: await claimCookie(app, SAMPLETON),
      bearer: await auth.sign("usr_alice"),
      guestId: guestIdByName(db, "Bo"),
      unconfirmed: true,
    });
    expect(res.status).toBe(422);
    expect(await jsonBody(res)).toEqual({ error: "confirmation_required" });
  });

  it("keeps no address when the sign-in is revoked while the link is made", async () => {
    const { db, bo, link } = await signedInAs("Zoë");
    beforeStatement(db, /^insert into "guest_account_links"/i, () => {
      db.delete(organiserSessions).run();
    });
    const body = { emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version };
    expect((await link(bo, body)).status).toBe(201);
    expect(
      db.select({ accountEmail: guestAccountLinks.accountEmail }).from(guestAccountLinks).all(),
    ).toEqual([{ accountEmail: null }]);
  });
});

describe("POST /api/account/link — host preview", () => {
  it("never links the organiser's preview seat", async () => {
    const { db, app } = buildApp();
    const { publicId } = await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
        .pipe(Effect.provideService(DbService, db)),
    );
    const cookie = await claimCookie(app, publicId);
    const [hostSeat] = db
      .select({ id: guests.id })
      .from(guests)
      .innerJoin(families, eq(guests.familyId, families.id))
      .where(eq(families.publicId, publicId))
      .all();

    const res = await postLink(app, {
      cookie,
      bearer: await auth.sign("usr_owner"),
      guestId: hostSeat!.id,
    });
    expect(res.status).toBe(403);
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
  });
});

describe("DELETE /api/account/link/:guestId", () => {
  async function orgCookie(db: TestDb, profileId: string): Promise<string> {
    const { token } = await Effect.runPromise(
      organiserSessionService
        .create(
          {
            osnProfileId: profileId,
            osnSub: `sub_${profileId}`,
            email: null,
            handle: null,
            displayName: null,
            avatarUrl: null,
          },
          Temporal.Now.instant(),
        )
        .pipe(Effect.provideService(DbService, db)),
    );
    return `cire_org_session=${token}`;
  }

  const del = (app: ReturnType<typeof createApp>, cookie: string, guestId: string) =>
    app.fetch(
      new Request(`http://localhost/api/account/link/${guestId}`, {
        method: "DELETE",
        headers: { Cookie: cookie, "cf-connecting-ip": TEST_CF_IP, Origin: TEST_ORIGIN },
      }),
    );

  const unlinks = (result: "ok" | "error") =>
    counterValue(CIRE_METRICS.accountLinkUnlinks, { result });

  it("answers 500, keeps the link and counts an error when the removal fails", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const guestId = guestIdByName(db, "Bo");
    const linked = await postLink(app, { cookie, bearer: await auth.sign("usr_alice"), guestId });
    const both = `${rotatedCookie(linked, cookie)}; ${await orgCookie(db, "usr_alice")}`;
    const before = await unlinks("error");
    const failing = failStatements(db, (q) => /^delete from "guest_account_links"/i.test(q));
    const res = await del(app, both, guestId);
    failing.restore();
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Could not unlink account" });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
    expect((await unlinks("error")) - before).toBe(1);
  });

  it("lets the linked account release its own seat, idempotently", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const guestId = guestIdByName(db, "Bo");
    const linked = await postLink(app, { cookie, bearer: await auth.sign("usr_alice"), guestId });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
    const both = `${rotatedCookie(linked, cookie)}; ${await orgCookie(db, "usr_alice")}`;

    const before = await unlinks("ok");
    const res1 = await del(app, both, guestId);
    expect(res1.status).toBe(200);
    expect((await unlinks("ok")) - before).toBe(1);
    expect(await jsonBody(res1)).toEqual({ linked: false, guestId });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
    expect((await del(app, both, guestId)).status).toBe(200);
  });

  it.each([
    ["emails had been stopped from the account", true, { delivery: "unsubscribed" }],
    ["they had not", false, {}],
  ] as const)(
    "says where the seat's emails go once it is unlinked, when %s",
    async (_, stopped, expected) => {
      const { db, app } = buildApp();
      const cookie = await claimCookie(app, SAMPLETON);
      const guestId = guestIdByName(db, "Bo");
      const address = "bo@example.test";
      const { weddingId } = db
        .select({ weddingId: families.weddingId })
        .from(families)
        .where(eq(families.publicId, SAMPLETON))
        .get()!;
      db.update(guests)
        .set({
          email: address,
          emailHash: await hashGuestEmail(weddingId, address),
          emailSource: "guest",
        })
        .where(eq(guests.id, guestId))
        .run();
      insertGuestAccountLink(db, {
        guestId,
        osnAccountId: "acc_default",
        osnProfileId: "usr_alice",
        accountEmail: "account@example.test",
      });
      if (stopped) {
        const emailHash = await hashGuestEmail(weddingId, "account@example.test");
        const target = { weddingId, guestId, emailHash, osnAccountId: "acc_default" };
        await Effect.runPromise(
          guestCommsService
            .unsubscribe({ ...target, sentAt: Temporal.Now.instant() })
            .pipe(Effect.provideService(DbService, db)),
        );
      }
      expect((await chooseMember(app, cookie, guestId)).status).toBe(200);
      const both = `${cookie}; ${await orgCookie(db, "usr_alice")}`;
      for (let i = 0; i < 2; i += 1) {
        const res = await del(app, both, guestId);
        expect(res.status).toBe(200);
        expect(await jsonBody(res)).toEqual({ linked: false, guestId, ...expected });
      }
    },
  );

  it("refuses another account, or no sign-in, on the member's own seat", async () => {
    const { db, app } = buildApp(async (profileId) => ({
      ok: true,
      accountId: `acc_${profileId}`,
    }));
    const cookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    const linked = await postLink(app, {
      cookie,
      bearer: await auth.sign("usr_alice"),
      guestId: bo,
    });
    const session = rotatedCookie(linked, cookie);

    const before = await unlinks("error");
    const signedOut = await del(app, session, bo);
    expect(signedOut.status).toBe(403);
    const eve = await del(app, `${session}; ${await orgCookie(db, "usr_eve")}`, bo);
    expect(eve.status).toBe(403);
    expect(await jsonBody(eve)).toEqual({ error: "not_linked_account" });
    expect((await unlinks("error")) - before).toBe(2);
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
  });

  it("refuses a seat that is not the session's member, in or out of the household", async () => {
    const { db, app } = buildApp();
    const sampletonCookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    await postLink(app, {
      cookie: sampletonCookie,
      bearer: await auth.sign("usr_alice"),
      guestId: bo,
    });
    const org = await orgCookie(db, "usr_alice");

    const testfamilyCookie = await claimCookie(app, TESTFAMILY);
    const before = await unlinks("error");
    const res = await del(app, `${testfamilyCookie}; ${org}`, bo);
    expect((await unlinks("error")) - before).toBe(1);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "not_your_seat" });

    const mate = db
      .select({ id: guests.id })
      .from(guests)
      .innerJoin(families, eq(families.id, guests.familyId))
      .where(and(eq(families.publicId, SAMPLETON), ne(guests.id, bo)))
      .get()!.id;
    const matesCookie = await claimCookie(app, SAMPLETON);
    expect((await chooseMember(app, matesCookie, mate)).status).toBe(200);
    const byMate = await del(app, `${matesCookie}; ${org}`, bo);
    expect(byMate.status).toBe(403);
    expect(await jsonBody(byMate)).toEqual({ error: "not_your_seat" });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
  });

  it("unlinks the member who moves to another household between the check and the removal", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    const linked = await postLink(app, {
      cookie,
      bearer: await auth.sign("usr_alice"),
      guestId: bo,
    });
    const both = `${rotatedCookie(linked, cookie)}; ${await orgCookie(db, "usr_alice")}`;
    const event = db.select({ id: events.id }).from(events).get()!.id;
    db.run(
      sql`INSERT INTO rsvps (id, guest_id, event_id, status, created_at, submitted_by_guest_id, submitted_via_link) VALUES ('rsvp_bo', ${bo}, ${event}, 'attending', 0, ${bo}, 1)`,
    );
    const home = db.select().from(families).where(eq(families.publicId, TESTFAMILY)).get()!.id;
    beforeStatement(db, /^update "rsvps" set "submitted_via_link"/i, () => {
      db.update(guests).set({ familyId: home }).where(eq(guests.id, bo)).run();
      db.update(guestAccountLinks)
        .set({ familyId: home })
        .where(eq(guestAccountLinks.guestId, bo))
        .run();
    });

    const res = await del(app, both, bo);

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ linked: false, guestId: bo });
    expect(db.select().from(guestAccountLinks).all()).toEqual([]);
    expect(db.select({ viaLink: rsvps.submittedViaLink }).from(rsvps).all()).toEqual([
      { viaLink: false },
    ]);
  });

  it("F43: a link another account writes between the check and the removal stays, with its mark", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    const linked = await postLink(app, {
      cookie,
      bearer: await auth.sign("usr_alice"),
      guestId: bo,
    });
    const both = `${rotatedCookie(linked, cookie)}; ${await orgCookie(db, "usr_alice")}`;
    const event = db.select({ id: events.id }).from(events).get()!.id;
    db.run(
      sql`INSERT INTO rsvps (id, guest_id, event_id, status, created_at, submitted_by_guest_id, submitted_via_link) VALUES ('rsvp_bo', ${bo}, ${event}, 'attending', 0, ${bo}, 1)`,
    );
    beforeStatement(db, /^update "rsvps" set "submitted_via_link"/i, () => {
      db.update(guestAccountLinks)
        .set({ osnAccountId: "acc_bob", osnProfileId: "usr_bob" })
        .where(eq(guestAccountLinks.guestId, bo))
        .run();
    });

    expect((await del(app, both, bo)).status).toBe(200);

    expect(
      db
        .select({
          account: guestAccountLinks.osnAccountId,
          profile: guestAccountLinks.osnProfileId,
        })
        .from(guestAccountLinks)
        .all(),
    ).toEqual([{ account: "acc_bob", profile: "usr_bob" }]);
    expect(
      db
        .select({ viaLink: rsvps.submittedViaLink })
        .from(rsvps)
        .where(eq(rsvps.id, "rsvp_bo"))
        .get(),
    ).toEqual({ viaLink: true });
  });

  it("F43: a seat with no link answers 200 and writes nothing", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    const chosen = await chooseMember(app, cookie, bo);
    expect(chosen.status).toBe(200);
    const both = `${rotatedCookie(chosen, cookie)}; ${await orgCookie(db, "usr_alice")}`;
    const statements = recordStatements(db);

    const res = await del(app, both, bo);

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { linked: false, guestId: bo },
    });
    expect(
      statements
        .map(({ sql: text }) => text)
        .filter((text) => /^(delete from "guest_account_links"|update "rsvps")/i.test(text)),
    ).toEqual([]);
  });

  it("returns 401 without a guest session", async () => {
    const { db, app } = buildApp();
    const res = await app.fetch(
      new Request(`http://localhost/api/account/link/${guestIdByName(db, "Bo")}`, {
        method: "DELETE",
        headers: { "cf-connecting-ip": TEST_CF_IP, Origin: TEST_ORIGIN },
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe("account-linking feature flag (cire.account-linking OFF)", () => {
  it("POST returns 503 (defense in depth — a crafted request can't link)", async () => {
    const { db, app } = buildApp(okResolver, false);
    const cookie = await claimCookie(app, SAMPLETON);
    const bearer = await auth.sign("usr_alice");
    expect((await chooseMember(app, cookie, guestIdByName(db, "Bo"))).status).toBe(200);
    const res = await postLink(app, { cookie, bearer });
    expect(res.status).toBe(503);
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
  });
});

describe("account-link rate limiting", () => {
  it("returns 429 once the per-IP budget is exhausted", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const app = createApp(db, {
      claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
      accountLinkLimiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
      osnTestKey: auth.key,
      resolveOsnAccountId: okResolver,
      flags: createStaticFlags({ "cire.account-linking": true }),
    });
    const cookie = await claimCookie(app, SAMPLETON);
    const unlink = () =>
      app.fetch(
        new Request(`http://localhost/api/account/link/${guestIdByName(db, "Bo")}`, {
          method: "DELETE",
          headers: { Cookie: cookie, "cf-connecting-ip": TEST_CF_IP, Origin: TEST_ORIGIN },
        }),
      );

    expect((await unlink()).status).not.toBe(429);
    expect((await unlink()).status).not.toBe(429);
    const limited = await unlink();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
  });
});
