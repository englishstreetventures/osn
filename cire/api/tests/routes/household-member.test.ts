import { describe, it, expect } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  guestAccountLinks,
  guestEvents,
  guests,
  organiserSessions,
  rsvpChanges,
  rsvps,
  sessions,
} from "@cire/db";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { CIRE_METRICS } from "../../src/metrics";
import { organiserSessionService } from "../../src/services/organiser-session";
import type { OsnAccountResolver, OsnProfileDisplayResolver } from "../../src/services/osn-bridge";
import { rsvpService } from "../../src/services/rsvp";
import { beforeStatement, jsonBody } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedPlusOne } from "../test-helpers/plus-one";

const TESTFAMILY = "TESTONE-IVY-AA11";
const SAMPLETON = "TESTTWO-OAK-BB22";
const SLUG = "cire-wedding";
const IP = "203.0.113.7";
const ORIGIN = "http://localhost:4321";

const ownAccount: OsnAccountResolver = async (profileId) => ({
  ok: true,
  accountId: `acc_${profileId}`,
});

function buildApp(
  flagOn = true,
  resolver: OsnAccountResolver = ownAccount,
  memberStepExcludedWeddings?: ReadonlySet<string>,
  resolveOsnProfileDisplays?: OsnProfileDisplayResolver,
) {
  const db = createDb(":memory:");
  seedDb(db);
  const limiter = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    claimLimiter: limiter(),
    claimSessionLimiter: limiter(),
    rsvpLimiter: limiter(),
    plusOneLimiter: limiter(),
    accountLinkLimiter: limiter(),
    resolveOsnAccountId: resolver,
    osnIssuerUrl: "https://id.musubi.test",
    flags: createStaticFlags({ "cire.account-linking": flagOn }),
    memberStepExcludedWeddings,
    resolveOsnProfileDisplays,
  });
  return { db, app };
}

const EXCLUDED = new Set(["wed_not_seeded", BOOTSTRAP_WEDDING_ID]);

type App = ReturnType<typeof createApp>;

function guestId(db: TestDb, firstName: string): string {
  const row = db
    .select({ id: guests.id })
    .from(guests)
    .where(eq(guests.firstName, firstName))
    .get();
  if (!row) throw new Error(`no seeded guest named ${firstName}`);
  return row.id;
}

function familyOf(db: TestDb, id: string): string {
  const row = db.select({ familyId: guests.familyId }).from(guests).where(eq(guests.id, id)).get();
  if (!row) throw new Error("no such guest");
  return row.familyId;
}

function firstEventOf(db: TestDb, id: string): string {
  const row = db
    .select({ eventId: guestEvents.eventId })
    .from(guestEvents)
    .where(eq(guestEvents.guestId, id))
    .get();
  if (!row) throw new Error("guest has no invitation");
  return row.eventId;
}

async function claim(app: App, publicId: string): Promise<{ cookie: string; body: unknown }> {
  const res = await app.fetch(
    new Request("http://localhost/api/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": IP, Origin: ORIGIN },
      body: JSON.stringify({ publicId }),
    }),
  );
  expect(res.status).toBe(200);
  const token = parseSessionToken(res.headers.get("Set-Cookie"), false);
  return { cookie: `cire_session=${token}`, body: await jsonBody(res) };
}

function call(app: App, method: string, path: string, cookie: string | null, body?: unknown) {
  const headers: Record<string, string> = { "cf-connecting-ip": IP, Origin: ORIGIN };
  if (cookie) headers["Cookie"] = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const restore = (app: App, cookie: string) =>
  call(app, "GET", `/api/claim/session?slug=${SLUG}`, cookie);

async function signIn(
  db: TestDb,
  profileId: string,
  avatarUrl = "https://id.musubi.test/avatars/alice.png",
): Promise<string> {
  const { token } = await Effect.runPromise(
    organiserSessionService
      .create(
        {
          osnProfileId: profileId,
          osnSub: `sub_${profileId}`,
          email: null,
          handle: "alice",
          displayName: "Alice A",
          avatarUrl,
        },
        Temporal.Now.instant(),
      )
      .pipe(Effect.provideService(DbService, db)),
  );
  return `cire_org_session=${token}`;
}

function linkRow(db: TestDb, guest: string, profileId: string) {
  const now = Temporal.Now.instant();
  const family = db
    .select({ familyId: guests.familyId, weddingId: families.weddingId })
    .from(guests)
    .innerJoin(families, eq(families.id, guests.familyId))
    .where(eq(guests.id, guest))
    .get()!;
  db.insert(guestAccountLinks)
    .values({
      id: `gal_${crypto.randomUUID()}`,
      guestId: guest,
      familyId: family.familyId,
      weddingId: family.weddingId,
      osnAccountId: `acc_${profileId}`,
      osnProfileId: profileId,
      linkedAt: now,
      updatedAt: now,
    })
    .run();
}

describe("claim payload", () => {
  it.each([
    ["on", true],
    ["off", false],
  ])(
    "names no member for a household of several, and the one member of a household of one, with the flag %s",
    async (_, flagOn) => {
      const { db, app } = buildApp(flagOn);
      const several = await claim(app, SAMPLETON);
      const body = several.body as { member: unknown; accountLink: { enabled: boolean } };
      expect(body.member).toBeNull();
      expect(body.accountLink.enabled).toBe(flagOn);
      const one = await claim(app, TESTFAMILY);
      expect((one.body as { member: unknown }).member).toEqual({ guestId: guestId(db, "Ada") });
      const rows = db.select({ member: sessions.memberGuestId }).from(sessions).all();
      expect(rows.map((r) => r.member)).toContain(guestId(db, "Ada"));
    },
  );

  it("chooses the one member on restore when the session has none", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, TESTFAMILY);
    db.update(sessions).set({ memberGuestId: null }).run();
    const res = await restore(app, cookie);
    expect(((await jsonBody(res)) as { member: unknown }).member).toEqual({
      guestId: guestId(db, "Ada"),
    });
    expect(db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member).toBe(
      guestId(db, "Ada"),
    );
  });
});

const autoChosen = () =>
  counterValue(CIRE_METRICS.householdMemberChosen, { source: "auto_single" });
const storedMember = (db: TestDb) =>
  db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member;

function addAnn(db: TestDb, familyId: string): void {
  const at = Temporal.Now.instant();
  db.insert(guests)
    .values({ id: "g_ann", familyId, firstName: "Ann", createdAt: at, updatedAt: at })
    .run();
}

describe("a claim's choice for a household of one", () => {
  it("is neither made, shown nor counted when they move to another household before the session opens", async () => {
    const { db, app } = buildApp();
    const ada = guestId(db, "Ada");
    beforeStatement(db, /^insert into "sessions"/, () => {
      db.update(guests)
        .set({ familyId: familyOf(db, guestId(db, "Bo")) })
        .where(eq(guests.id, ada))
        .run();
    });
    const chosen = await autoChosen();
    const { cookie, body } = await claim(app, TESTFAMILY);
    expect(body).toMatchObject({ publicId: TESTFAMILY, member: null, members: [] });
    expect(storedMember(db)).toBeNull();
    expect((await autoChosen()) - chosen).toBe(0);
    expect((await restore(app, cookie)).status).toBe(200);
  });

  it("does not fall on a guest who has taken their place before the session opens", async () => {
    const { db, app } = buildApp();
    const ada = guestId(db, "Ada");
    const home = familyOf(db, ada);
    beforeStatement(db, /^insert into "sessions"/, () => {
      db.update(guests)
        .set({ familyId: familyOf(db, guestId(db, "Bo")) })
        .where(eq(guests.id, ada))
        .run();
      addAnn(db, home);
    });
    const { body } = await claim(app, TESTFAMILY);
    expect(body).toMatchObject({ member: null, members: [{ firstName: "Ann" }] });
    expect(storedMember(db)).toBeNull();
  });
});

describe("the restore's choice for a household of one", () => {
  async function withNoMember() {
    const { db, app } = buildApp(false);
    const { cookie } = await claim(app, TESTFAMILY);
    db.update(sessions).set({ memberGuestId: null }).run();
    const chosen = await autoChosen();
    const answer = async () => {
      const res = await restore(app, cookie);
      const { member } = (await jsonBody(res)) as { member?: { guestId: string } | null };
      return {
        status: res.status,
        shown: member?.guestId ?? null,
        clearsCookie: res.headers.get("Set-Cookie")?.includes("Max-Age=0") ?? false,
        stored: storedMember(db),
        counted: (await autoChosen()) - chosen,
      };
    };
    return { db, app, cookie, ada: guestId(db, "Ada"), answer };
  }

  it("is written and counted before a Worker's response shows it", async () => {
    const { db, app, cookie, ada } = await withNoMember();
    const request = new Request(`http://localhost/api/claim/session?slug=${SLUG}`, {
      headers: { Cookie: cookie, "cf-connecting-ip": IP, Origin: ORIGIN },
    });
    setExecutionCtx(request, { waitUntil: () => {} });
    const chosen = await autoChosen();
    const res = await app.fetch(request);
    expect(((await jsonBody(res)) as { member: unknown }).member).toEqual({ guestId: ada });
    expect(storedMember(db)).toBe(ada);
    expect((await autoChosen()) - chosen).toBe(1);
  });

  it("gives way to the member the guest picked meanwhile", async () => {
    const { db, ada, answer } = await withNoMember();
    beforeStatement(db, /^update "sessions"/, () => {
      addAnn(db, familyOf(db, ada));
      db.run(sql`UPDATE sessions SET member_guest_id = 'g_ann'`);
    });
    expect(await answer()).toEqual({
      status: 200,
      shown: "g_ann",
      clearsCookie: false,
      stored: "g_ann",
      counted: 0,
    });
  });

  it("names nobody when they move to another household meanwhile", async () => {
    const { db, ada, answer } = await withNoMember();
    beforeStatement(db, /^update "sessions"/, () => {
      db.update(guests)
        .set({ familyId: familyOf(db, guestId(db, "Bo")) })
        .where(eq(guests.id, ada))
        .run();
    });
    expect(await answer()).toEqual({
      status: 200,
      shown: null,
      clearsCookie: false,
      stored: null,
      counted: 0,
    });
  });

  it("names nobody when the write fails, and still answers the invite", async () => {
    const { db, answer } = await withNoMember();
    db.run(
      sql`CREATE TRIGGER refuse_session_update BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    expect(await answer()).toEqual({
      status: 200,
      shown: null,
      clearsCookie: false,
      stored: null,
      counted: 0,
    });
  });

  it("answers 401 and clears the cookie when the session ends meanwhile", async () => {
    const { db, answer } = await withNoMember();
    beforeStatement(db, /^update "sessions"/, () => {
      db.delete(sessions).run();
    });
    expect(await answer()).toEqual({
      status: 401,
      shown: null,
      clearsCookie: true,
      stored: undefined,
      counted: 0,
    });
  });
});

describe("POST / DELETE /api/claim/member", () => {
  it("records the household's own member and answers with the link state", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    const res = await call(app, "POST", "/api/claim/member", cookie, {
      guestId: guestId(db, "Bo"),
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      member: { guestId: guestId(db, "Bo") },
      accountLink: { enabled: true, signedIn: false, linkedGuestIds: [] },
    });
    const restored = (await jsonBody(await restore(app, cookie))) as { member: unknown };
    expect(restored.member).toEqual({ guestId: guestId(db, "Bo") });
  });

  it("refuses another household's guest, a plus-one, and no session", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    const other = await call(app, "POST", "/api/claim/member", cookie, {
      guestId: guestId(db, "Ada"),
    });
    expect(other.status).toBe(403);
    expect(await jsonBody(other)).toEqual({ error: "not_household_member" });

    const sam = seedPlusOne(db, guestId(db, "Bo"), { firstName: "Sam" });
    const plusOne = await call(app, "POST", "/api/claim/member", cookie, { guestId: sam });
    expect(plusOne.status).toBe(403);
    expect(await jsonBody(plusOne)).toEqual({ error: "plus_one_seat" });
    expect(db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member).toBeNull();

    const none = await call(app, "POST", "/api/claim/member", null, { guestId: guestId(db, "Bo") });
    expect(none.status).toBe(401);
  });

  it("answers 400 to a missing, mistyped or non-JSON body", async () => {
    const { app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    for (const body of [{}, { guestId: 123 }, { guestId: "" }]) {
      const res = await call(app, "POST", "/api/claim/member", cookie, body);
      expect(res.status).toBe(400);
    }
    const raw = await app.fetch(
      new Request("http://localhost/api/claim/member", {
        method: "POST",
        headers: { Cookie: cookie, "cf-connecting-ip": IP, Origin: ORIGIN },
        body: "not json",
      }),
    );
    expect(raw.status).toBe(400);
  });

  it("answers 401 to a cookie naming no live session, and DELETE clears nothing else", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    const bad = "cire_session=not-a-real-token";
    const post = await call(app, "POST", "/api/claim/member", bad, { guestId: guestId(db, "Bo") });
    expect(post.status).toBe(401);
    expect((await call(app, "DELETE", "/api/claim/member", bad)).status).toBe(401);
    expect(db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member).toBe(
      guestId(db, "Bo"),
    );
  });

  it("records the member with the flag off, and names no musubi account while the box is off", async () => {
    const { db, app } = buildApp(false);
    const { cookie } = await claim(app, SAMPLETON);
    const org = await signIn(db, "usr_alice");
    const res = await call(app, "POST", "/api/claim/member", `${cookie}; ${org}`, {
      guestId: guestId(db, "Bo"),
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      member: { guestId: guestId(db, "Bo") },
      accountLink: { enabled: false },
    });
    const restored = (await jsonBody(await restore(app, `${cookie}; ${org}`))) as {
      member: unknown;
      accountLink: unknown;
    };
    expect(restored.member).toEqual({ guestId: guestId(db, "Bo") });
    expect(restored.accountLink).toEqual({ enabled: false });
  });

  it("clears the choice, idempotently, and keeps the household claimed", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    expect((await call(app, "DELETE", "/api/claim/member", cookie)).status).toBe(204);
    expect((await call(app, "DELETE", "/api/claim/member", cookie)).status).toBe(204);
    const res = await restore(app, cookie);
    expect(res.status).toBe(200);
    expect(((await jsonBody(res)) as { member: unknown }).member).toBeNull();
  });
});

describe("POST /api/claim/member when the write does not land", () => {
  it("answers 500 when the write fails, and records no member", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    db.run(
      sql`CREATE TRIGGER refuse_session_update BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    const res = await call(app, "POST", "/api/claim/member", cookie, {
      guestId: guestId(db, "Bo"),
    });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Could not save your choice" });
    expect(db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member).toBeNull();
  });

  it("answers 401 when the session is gone by the time of the write", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    db.run(
      sql`CREATE TRIGGER skip_session_update BEFORE UPDATE ON sessions BEGIN SELECT RAISE(IGNORE); END`,
    );
    const res = await call(app, "POST", "/api/claim/member", cookie, {
      guestId: guestId(db, "Bo"),
    });
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "Unauthorized" });
  });
});

describe("DELETE /api/claim/member when the write fails", () => {
  it("answers 500, so the page does not show a member it did not clear", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    db.run(
      sql`CREATE TRIGGER refuse_session_update BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    const res = await call(app, "DELETE", "/api/claim/member", cookie);
    expect(res.status).toBe(500);
    expect(db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member).toBe(
      guestId(db, "Bo"),
    );
  });
});

describe("return visit: the account the box may show", () => {
  type Link = { signedIn: boolean; account?: Record<string, unknown> };

  async function linkState(app: App, cookie: string): Promise<Link> {
    const body = (await jsonBody(await restore(app, cookie))) as { accountLink: Link };
    return body.accountLink;
  }

  it("shows this browser's account for an unlinked member", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    const org = await signIn(db, "usr_alice");
    const state = await linkState(app, `${cookie}; ${org}`);
    expect(state.account).toEqual({
      displayName: "Alice A",
      handle: "alice",
      avatarUrl: "https://id.musubi.test/avatars/alice.png",
      matchesMember: false,
    });
  });

  it("shows it in the answer to the choice, and for the member a household of one is chosen for", async () => {
    const { db, app } = buildApp();
    const org = await signIn(db, "usr_alice");
    const alice = {
      displayName: "Alice A",
      handle: "alice",
      avatarUrl: "https://id.musubi.test/avatars/alice.png",
      matchesMember: false,
    };
    const several = await claim(app, SAMPLETON);
    const chosen = await call(app, "POST", "/api/claim/member", `${several.cookie}; ${org}`, {
      guestId: guestId(db, "Bo"),
    });
    expect(((await jsonBody(chosen)) as { accountLink: Link }).accountLink.account).toEqual(alice);
    const one = await claim(app, TESTFAMILY);
    db.update(sessions)
      .set({ memberGuestId: null })
      .where(eq(sessions.familyId, familyOf(db, guestId(db, "Ada"))))
      .run();
    expect((await linkState(app, `${one.cookie}; ${org}`)).account).toEqual(alice);
  });

  it("shows the account as OSN has it once the sign-in's profile is five minutes old, on every path", async () => {
    const renamed = {
      displayName: "Alice Renamed",
      handle: "alice",
      avatarUrl: "https://id.musubi.test/avatars/alice2.png",
      matchesMember: false,
    };
    const { db, app } = buildApp(true, ownAccount, undefined, async (ids) => {
      return new Map(
        ids.map((id) => [
          id,
          {
            displayName: renamed.displayName,
            handle: renamed.handle,
            avatarUrl: renamed.avatarUrl,
          },
        ]),
      );
    });
    const org = await signIn(db, "usr_alice");
    const age = () =>
      db
        .update(organiserSessions)
        .set({
          profileCheckedAt: Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds - 6 * 60_000,
          ),
        })
        .run();

    const several = await claim(app, SAMPLETON);
    age();
    const chosen = await call(app, "POST", "/api/claim/member", `${several.cookie}; ${org}`, {
      guestId: guestId(db, "Bo"),
    });
    expect(((await jsonBody(chosen)) as { accountLink: Link }).accountLink.account).toEqual(
      renamed,
    );
    age();
    expect((await linkState(app, `${several.cookie}; ${org}`)).account).toEqual(renamed);
    const one = await claim(app, TESTFAMILY);
    db.update(sessions)
      .set({ memberGuestId: null })
      .where(eq(sessions.familyId, familyOf(db, guestId(db, "Ada"))))
      .run();
    age();
    expect((await linkState(app, `${one.cookie}; ${org}`)).account).toEqual(renamed);
  });

  it("drops a picture from any host but musubi's own", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    const org = await signIn(db, "usr_alice", "https://tracker.example/pixel.png");
    const state = await linkState(app, `${cookie}; ${org}`);
    expect(state.account?.["avatarUrl"]).toBeNull();
    expect(state.account?.["handle"]).toBe("alice");
  });

  it("shows it, matched, for a member linked to this account", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    linkRow(db, guestId(db, "Bo"), "usr_alice");
    const org = await signIn(db, "usr_alice");
    const state = await linkState(app, `${cookie}; ${org}`);
    expect(state.account?.["matchesMember"]).toBe(true);
  });

  it("shows no account for a member linked to a different one", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    linkRow(db, guestId(db, "Bo"), "usr_bob");
    const org = await signIn(db, "usr_alice");
    const state = await linkState(app, `${cookie}; ${org}`);
    expect(state.signedIn).toBe(true);
    expect(state).not.toHaveProperty("account");
  });

  it("matches across profiles of one account, and reads an ARC failure as a mismatch", async () => {
    const sameAccount: OsnAccountResolver = async () => ({ ok: true, accountId: "acc_usr_bob" });
    const shared = buildApp(true, sameAccount);
    const a = await claim(shared.app, SAMPLETON);
    await call(shared.app, "POST", "/api/claim/member", a.cookie, {
      guestId: guestId(shared.db, "Bo"),
    });
    linkRow(shared.db, guestId(shared.db, "Bo"), "usr_bob");
    const org = await signIn(shared.db, "usr_alice");
    expect((await linkState(shared.app, `${a.cookie}; ${org}`)).account?.["matchesMember"]).toBe(
      true,
    );

    const down = buildApp(true, async () => {
      throw new Error("ECONNREFUSED");
    });
    const b = await claim(down.app, SAMPLETON);
    await call(down.app, "POST", "/api/claim/member", b.cookie, {
      guestId: guestId(down.db, "Bo"),
    });
    linkRow(down.db, guestId(down.db, "Bo"), "usr_bob");
    const org2 = await signIn(down.db, "usr_alice");
    const state = await linkState(down.app, `${b.cookie}; ${org2}`);
    expect(state.signedIn).toBe(true);
    expect(state).not.toHaveProperty("account");
  });

  it("reads a resolver that never answers as a mismatch within the wait, and aborts its request", async () => {
    const seen: { signal?: AbortSignal } = {};
    const stalled = buildApp(true, (_profileId, options) => {
      seen.signal = options?.signal;
      return new Promise(() => {});
    });
    const a = await claim(stalled.app, SAMPLETON);
    await call(stalled.app, "POST", "/api/claim/member", a.cookie, {
      guestId: guestId(stalled.db, "Bo"),
    });
    linkRow(stalled.db, guestId(stalled.db, "Bo"), "usr_bob");
    const org = await signIn(stalled.db, "usr_alice");
    const started = Temporal.Now.instant().epochMilliseconds;
    const state = await linkState(stalled.app, `${a.cookie}; ${org}`);
    expect(Temporal.Now.instant().epochMilliseconds - started).toBeLessThan(3000);
    expect(state).not.toHaveProperty("account");
    expect(seen.signal?.aborted).toBe(true);
  });

  it("asks osn-api once for a profile across repeat restores", async () => {
    const asked: string[] = [];
    const counted: OsnAccountResolver = async (profileId) => {
      asked.push(profileId);
      return { ok: true, accountId: "acc_usr_bob" };
    };
    const { db, app } = buildApp(true, counted);
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    linkRow(db, guestId(db, "Bo"), "usr_bob");
    const org = await signIn(db, "usr_alice");
    asked.length = 0;
    expect((await linkState(app, `${cookie}; ${org}`)).account?.["matchesMember"]).toBe(true);
    expect((await linkState(app, `${cookie}; ${org}`)).account?.["matchesMember"]).toBe(true);
    expect(asked).toEqual(["usr_alice"]);
  });

  it("shows no account when signed out", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    await call(app, "POST", "/api/claim/member", cookie, { guestId: guestId(db, "Bo") });
    linkRow(db, guestId(db, "Bo"), "usr_alice");
    const state = await linkState(app, cookie);
    expect(state.signedIn).toBe(false);
    expect(state).not.toHaveProperty("account");
  });
});

describe("POST /api/rsvp and the member step", () => {
  const reply = (guest: string, eventId: string) => ({
    rsvps: [
      {
        guestId: guest,
        eventId,
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        dietaryConsent: false,
      },
    ],
  });

  it.each([
    ["on", true],
    ["off", false],
  ])(
    "refuses a household of several that has chosen no one (409 member_required), with the flag %s",
    async (_, flagOn) => {
      const { db, app } = buildApp(flagOn);
      const { cookie } = await claim(app, SAMPLETON);
      const bo = guestId(db, "Bo");
      const res = await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo)));
      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "member_required" });
      expect(db.select().from(rsvps).all()).toHaveLength(0);
    },
  );

  it("asks no choice of one member who brought a plus-one", async () => {
    const { db, app } = buildApp();
    const ada = guestId(db, "Ada");
    seedPlusOne(db, ada, { firstName: "Sam" });
    const { cookie, body } = await claim(app, TESTFAMILY);
    expect((body as { member: unknown }).member).toEqual({ guestId: ada });
    const res = await call(app, "POST", "/api/rsvp", cookie, reply(ada, firstEventOf(db, ada)));
    expect(res.status).toBe(200);
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBe(ada);
  });

  it("stamps the sender on the reply, its change row and the read-back", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    const cleo = guestId(db, "Cleo");
    await call(app, "POST", "/api/claim/member", cookie, { guestId: cleo });
    const res = await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo)));
    expect(res.status).toBe(200);
    const body = (await jsonBody(res)) as { rsvps: { submittedBy: unknown }[] };
    expect(body.rsvps[0]?.submittedBy).toEqual({ guestId: cleo, firstName: "Cleo" });
    const row = db.select().from(rsvps).get();
    expect(row?.submittedByGuestId).toBe(cleo);
    expect(row?.submittedViaLink).toBe(false);
    expect(db.select().from(rsvpChanges).get()?.actorGuestId).toBe(cleo);
  });

  it("marks a reply sent while signed in as the member's linked account", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    linkRow(db, bo, "usr_alice");
    const org = await signIn(db, "usr_alice");
    const res = await call(
      app,
      "POST",
      "/api/rsvp",
      `${cookie}; ${org}`,
      reply(bo, firstEventOf(db, bo)),
    );
    expect(res.status).toBe(200);
    expect(db.select().from(rsvps).get()?.submittedViaLink).toBe(true);
  });

  it.each([
    ["is removed", (db: TestDb) => db.delete(guestAccountLinks).run()],
    [
      "moves to another account",
      (db: TestDb) => db.update(guestAccountLinks).set({ osnAccountId: "acc_usr_other" }).run(),
    ],
  ])(
    "does not mark a reply whose member's link %s before it is written, a second reply included",
    async (_n, change) => {
      const { db, app } = buildApp();
      const { cookie } = await claim(app, SAMPLETON);
      const bo = guestId(db, "Bo");
      await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
      const org = await signIn(db, "usr_alice");
      const send = () =>
        call(app, "POST", "/api/rsvp", `${cookie}; ${org}`, reply(bo, firstEventOf(db, bo)));
      const mark = () => db.select().from(rsvps).get()?.submittedViaLink;

      linkRow(db, bo, "usr_alice");
      beforeStatement(db, /^insert into "rsvps"/i, () => change(db));
      expect((await send()).status).toBe(200);
      expect(mark()).toBe(false);

      db.delete(guestAccountLinks).run();
      linkRow(db, bo, "usr_alice");
      expect((await send()).status).toBe(200);
      expect(mark()).toBe(true);

      beforeStatement(db, /^insert into "rsvps"/i, () => change(db));
      expect((await send()).status).toBe(200);
      expect(mark()).toBe(false);
    },
  );

  it("asks osn-api afresh for the stamp, so an erased profile stops matching at once", async () => {
    let known = true;
    const resolver: OsnAccountResolver = async () =>
      known ? { ok: true, accountId: "acc_usr_bob" } : { ok: false, reason: "profile_not_found" };
    const { db, app } = buildApp(true, resolver);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    linkRow(db, bo, "usr_bob");
    const org = await signIn(db, "usr_alice");
    await restore(app, `${cookie}; ${org}`);
    known = false;
    const res = await call(
      app,
      "POST",
      "/api/rsvp",
      `${cookie}; ${org}`,
      reply(bo, firstEventOf(db, bo)),
    );
    expect(res.status).toBe(200);
    expect(db.select().from(rsvps).get()?.submittedViaLink).toBe(false);
  });

  it("lets no link vouch for a reply with the flag off, though it stamps the sender", async () => {
    const { db, app } = buildApp(false);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    linkRow(db, bo, "usr_alice");
    const org = await signIn(db, "usr_alice");
    const res = await call(
      app,
      "POST",
      "/api/rsvp",
      `${cookie}; ${org}`,
      reply(bo, firstEventOf(db, bo)),
    );
    expect(res.status).toBe(200);
    const row = db.select().from(rsvps).get();
    expect(row?.submittedByGuestId).toBe(bo);
    expect(row?.submittedViaLink).toBe(false);
  });

  it("lets an organiser's write replace a member's stamp", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    const eventId = firstEventOf(db, bo);
    await call(app, "POST", "/api/rsvp", cookie, reply(bo, eventId));
    await Effect.runPromise(
      rsvpService
        .recordStatus({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: familyOf(db, bo),
          guestId: bo,
          eventId,
          status: "declined",
          recordedByOsnProfileId: "usr_organiser",
          plusOne: false,
        })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBeNull();
    await call(app, "POST", "/api/rsvp", cookie, reply(bo, eventId));
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBe(bo);
    await Effect.runPromise(
      rsvpService
        .recordReply({
          guestId: bo,
          eventId,
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
          consentSource: "organiser_attested",
        })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBeNull();
  });

  it("keeps a member's replies for others when that member is deleted", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    const dot = guestId(db, "Dot");
    await call(app, "POST", "/api/claim/member", cookie, { guestId: dot });
    await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo)));
    db.delete(guests).where(eq(guests.id, dot)).run();
    const row = db.select().from(rsvps).get();
    expect(row?.guestId).toBe(bo);
    expect(row?.submittedByGuestId).toBeNull();
    expect(db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member).toBeNull();
  });
});

describe("plus-one changes record their actor", () => {
  it("writes the session's member on the change row", async () => {
    const { db, app } = buildApp();
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, bo)).run();
    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    const res = await call(app, "PUT", `/api/plus-one/${bo}`, cookie, {
      firstName: "Sam",
      lastName: "Guest",
    });
    expect(res.status).toBe(200);
    expect(db.select().from(rsvpChanges).get()?.actorGuestId).toBe(bo);
  });
});

describe("a wedding excluded from the member step", () => {
  const reply = (guest: string, eventId: string) => ({
    rsvps: [
      {
        guestId: guest,
        eventId,
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        dietaryConsent: false,
      },
    ],
  });

  it("keeps the step off while the flag is off, and a list without the wedding does not", async () => {
    const { app } = buildApp(false, ownAccount, EXCLUDED);
    expect((await claim(app, SAMPLETON)).body).not.toHaveProperty("member");
    expect((await claim(app, TESTFAMILY)).body).not.toHaveProperty("member");

    const other = buildApp(false, ownAccount, new Set(["wed_not_seeded"]));
    expect((await claim(other.app, SAMPLETON)).body).toHaveProperty("member", null);
  });

  it("refuses a member choice while the flag is off, and records none", async () => {
    const { db, app } = buildApp(false, ownAccount, EXCLUDED);
    const { cookie } = await claim(app, SAMPLETON);
    const res = await call(app, "POST", "/api/claim/member", cookie, {
      guestId: guestId(db, "Bo"),
    });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "Not found" });
    expect(db.select({ member: sessions.memberGuestId }).from(sessions).get()?.member).toBeNull();
  });

  it("takes a household's reply with no member while the flag is off, and stamps no sender", async () => {
    const { db, app } = buildApp(false, ownAccount, EXCLUDED);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    const res = await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo)));
    expect(res.status).toBe(200);
    const body = (await jsonBody(res)) as { rsvps: object[] };
    expect(body.rsvps[0]).not.toHaveProperty("submittedBy");
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBeNull();
    const restored = (await jsonBody(await restore(app, cookie))) as { rsvps: object[] };
    expect(restored).not.toHaveProperty("member");
    expect(restored.rsvps[0]).not.toHaveProperty("submittedBy");
  });

  it("stamps no sender even for a session that chose a member while the flag was on", async () => {
    const { db, app } = buildApp(false, ownAccount, EXCLUDED);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    db.update(sessions).set({ memberGuestId: bo }).run();
    const res = await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo)));
    expect(res.status).toBe(200);
    const body = (await jsonBody(res)) as { rsvps: object[] };
    expect(body.rsvps[0]).not.toHaveProperty("submittedBy");
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBeNull();
    expect(db.select().from(rsvpChanges).get()?.actorGuestId).toBeNull();
    expect((await jsonBody(await restore(app, cookie))) as object).not.toHaveProperty("member");
  });

  it("records no actor on a plus-one change from a session that chose a member earlier", async () => {
    const { db, app } = buildApp(false, ownAccount, EXCLUDED);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, bo)).run();
    db.update(sessions).set({ memberGuestId: bo }).run();
    const res = await call(app, "PUT", `/api/plus-one/${bo}`, cookie, {
      firstName: "Sam",
      lastName: "Guest",
    });
    expect(res.status).toBe(200);
    expect(db.select().from(rsvpChanges).get()?.actorGuestId).toBeNull();
    const removed = await call(app, "DELETE", `/api/plus-one/${bo}`, cookie);
    expect(removed.status).toBe(200);
    expect(
      db
        .select({ actor: rsvpChanges.actorGuestId })
        .from(rsvpChanges)
        .all()
        .map((r) => r.actor),
    ).toEqual([null, null]);
  });

  it("gets the step while the flag is on, as every household does", async () => {
    const { db, app } = buildApp(true, ownAccount, EXCLUDED);
    const { cookie, body } = await claim(app, SAMPLETON);
    expect(body).toHaveProperty("member", null);
    const bo = guestId(db, "Bo");
    const refused = await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo)));
    expect(refused.status).toBe(409);
    const chosen = await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    expect(chosen.status).toBe(200);
    const res = await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo)));
    expect(res.status).toBe(200);
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBe(bo);
    db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, bo)).run();
    const named = await call(app, "PUT", `/api/plus-one/${bo}`, cookie, {
      firstName: "Sam",
      lastName: "Guest",
    });
    expect(named.status).toBe(200);
    expect(
      db
        .select({ actor: rsvpChanges.actorGuestId })
        .from(rsvpChanges)
        .where(eq(rsvpChanges.kind, "plus_one_added"))
        .get()?.actor,
    ).toBe(bo);
  });
});

describe("the member a reply is recorded under", () => {
  const reply = (guest: string, eventId: string, memberGuestId?: string) => ({
    rsvps: [
      {
        guestId: guest,
        eventId,
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        dietaryConsent: false,
      },
    ],
    ...(memberGuestId === undefined ? {} : { memberGuestId }),
  });

  it("refuses a reply from a page showing a member the session no longer holds", async () => {
    const { db, app } = buildApp(false);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    const cleo = guestId(db, "Cleo");
    const unchosen = await call(
      app,
      "POST",
      "/api/rsvp",
      cookie,
      reply(bo, firstEventOf(db, bo), cleo),
    );
    expect(await jsonBody(unchosen)).toEqual({ error: "member_required" });
    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    const before = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "member_changed" });
    const refused = await call(
      app,
      "POST",
      "/api/rsvp",
      cookie,
      reply(bo, firstEventOf(db, bo), cleo),
    );
    expect(refused.status).toBe(409);
    expect(await jsonBody(refused)).toEqual({ error: "member_changed" });
    expect(await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "member_changed" })).toBe(
      before + 1,
    );
    expect(db.select().from(rsvps).all()).toHaveLength(0);

    const taken = await call(app, "POST", "/api/rsvp", cookie, reply(bo, firstEventOf(db, bo), bo));
    expect(taken.status).toBe(200);
    expect(db.select().from(rsvps).get()?.submittedByGuestId).toBe(bo);
  });
});

describe("unlinking with the flag off", () => {
  let asked = 0;
  const counting: OsnAccountResolver = async (profileId) => {
    asked += 1;
    return { ok: true, accountId: `acc_${profileId}` };
  };

  const unlink = (app: App, guest: string, cookie: string) =>
    call(app, "DELETE", `/api/account/link/${guest}`, cookie);

  it("answers one refusal for a linked and an unlinked seat, and asks osn-api nothing", async () => {
    asked = 0;
    const { db, app } = buildApp(false, counting);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    const cleo = guestId(db, "Cleo");
    linkRow(db, bo, "usr_alice");
    const other = await signIn(db, "usr_bob");

    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    const before = await counterValue(CIRE_METRICS.accountLinkUnlinks, { result: "error" });
    for (const as of [cookie, `${cookie}; ${other}`]) {
      const res = await unlink(app, bo, as);
      expect(res.status).toBe(403);
      expect(await jsonBody(res)).toEqual({ error: "not_your_seat" });
    }
    await call(app, "POST", "/api/claim/member", cookie, { guestId: cleo });
    const unlinked = await unlink(app, cleo, `${cookie}; ${other}`);
    expect(unlinked.status).toBe(403);
    expect(await jsonBody(unlinked)).toEqual({ error: "not_your_seat" });

    expect(db.select().from(guestAccountLinks).all()).toHaveLength(1);
    expect(asked).toBe(0);
    expect(await counterValue(CIRE_METRICS.accountLinkUnlinks, { result: "error" })).toBe(
      before + 3,
    );
  });

  it("still lets the linked account withdraw its own link", async () => {
    const { db, app } = buildApp(false, counting);
    const { cookie } = await claim(app, SAMPLETON);
    const bo = guestId(db, "Bo");
    linkRow(db, bo, "usr_alice");
    const alice = await signIn(db, "usr_alice");
    await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    const res = await unlink(app, bo, `${cookie}; ${alice}`);
    expect(res.status).toBe(200);
    expect(db.select().from(guestAccountLinks).all()).toHaveLength(0);
  });
});
