import { describe, it, expect, beforeAll } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guestAccountLinks, guests, rsvps } from "@cire/db";
import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { hostCodeService } from "../../src/services/host-code";
import { organiserSessionService } from "../../src/services/organiser-session";
import type { OsnAccountResolver } from "../../src/services/osn-bridge";
import { beforeStatement, failLikeD1, jsonBody, recordStatements } from "../test-helpers";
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
  const token = parseSessionToken(res.headers.get("Set-Cookie"));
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
  opts: { cookie?: string; bearer?: string; guestId?: string; body?: unknown },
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
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  return app.fetch(
    new Request("http://localhost/api/account/link", {
      method: "POST",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
  );
}

function rotatedCookie(res: Response, prior: string): string {
  const token = parseSessionToken(res.headers.get("Set-Cookie"));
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
    const newToken = parseSessionToken(setCookie);
    expect(newToken).not.toBeNull();
    expect(newToken).not.toBe(oldToken);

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

    it("refuses a notice version that is not the current one, or a body it cannot read, and links nothing", async () => {
      for (const [body, error] of [
        [{ emailNoticeVersion: "account-email-2020-01-01" }, "email_notice_outdated"],
        [{ emailNoticeVersion: 7 }, "invalid_request"],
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
        body: JSON.stringify({ guestId: guestIdByName(db, "Cleo") }),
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
    const res = await postLink(app, { cookie, bearer: await auth.sign("usr_alice") });
    expect(res.status).toBe(201);
    expect(await jsonBody(res)).toEqual({ linked: true, guestId: guestIdByName(db, "Ada") });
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

  it("answers both conflicts 409 when the reason is on the error's cause, as on D1", async () => {
    const { db, app } = buildApp(async (profileId) => ({
      ok: true,
      accountId: `acc_${profileId}`,
    }));
    failLikeD1(db);
    const cookie = await claimCookie(app, SAMPLETON);
    const bo = guestIdByName(db, "Bo");
    const cleo = guestIdByName(db, "Cleo");
    const first = await postLink(app, { cookie, bearer: await auth.sign("usr_a"), guestId: bo });
    expect(first.status).toBe(201);
    const fresh = rotatedCookie(first, cookie);

    for (const [profile, guestId] of [
      ["usr_b", bo],
      ["usr_a", cleo],
    ] as const) {
      const res = await postLink(app, { cookie: fresh, bearer: await auth.sign(profile), guestId });
      expect(res.status, profile).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "already_linked" });
    }
  });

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
        .create({
          osnProfileId: profileId,
          osnSub: `sub_${profileId}`,
          email: null,
          handle: null,
          displayName: null,
          avatarUrl: null,
        })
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

  it("lets the linked account release its own seat, idempotently", async () => {
    const { db, app } = buildApp();
    const cookie = await claimCookie(app, SAMPLETON);
    const guestId = guestIdByName(db, "Bo");
    const linked = await postLink(app, { cookie, bearer: await auth.sign("usr_alice"), guestId });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
    const both = `${rotatedCookie(linked, cookie)}; ${await orgCookie(db, "usr_alice")}`;

    const res1 = await del(app, both, guestId);
    expect(res1.status).toBe(200);
    expect(await jsonBody(res1)).toEqual({ linked: false, guestId });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
    expect((await del(app, both, guestId)).status).toBe(200);
  });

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

    const signedOut = await del(app, session, bo);
    expect(signedOut.status).toBe(403);
    const eve = await del(app, `${session}; ${await orgCookie(db, "usr_eve")}`, bo);
    expect(eve.status).toBe(403);
    expect(await jsonBody(eve)).toEqual({ error: "not_linked_account" });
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
    const res = await del(app, `${testfamilyCookie}; ${org}`, bo);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "not_your_seat" });
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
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
