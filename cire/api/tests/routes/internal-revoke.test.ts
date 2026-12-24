import { afterEach, describe, it, expect, setSystemTime } from "bun:test";

import { events, guestAccountLinks, guests, rsvps } from "@cire/db";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import type { Db } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { organiserSessionService } from "../../src/services/organiser-session";
import { appRequest, jsonBody } from "../test-helpers";
import { accountEmails, insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";

const SECRET = "test-internal-revoke-secret-0123456789abcdef";
const REVOKE_PATH = "/internal/revoke-organiser-sessions";

const freshDb = (): Db => {
  const db = createDb(":memory:");
  seedDb(db);
  return db;
};

function isLive(db: Db, token: string): Promise<boolean> {
  return Effect.runPromise(
    organiserSessionService.validate(token).pipe(
      Effect.provideService(DbService, db),
      Effect.map(() => true),
      Effect.catchTag("OrganiserSessionInvalid", () => Effect.succeed(false)),
    ),
  );
}

const post = (
  app: ReturnType<typeof createApp>,
  bearer: string | null,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  appRequest(app, REVOKE_PATH, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });

function exhaustedLimiter(): RateLimiterBackend & { readonly checks: string[] } {
  const checks: string[] = [];
  return {
    checks,
    check: async (key: string) => {
      checks.push(key);
      return false;
    },
  };
}

describe("POST /internal/revoke-organiser-sessions", () => {
  it("answers 503 when no revoke secret is configured — disabled, never open", async () => {
    const app = createApp(freshDb());
    const res = await post(app, SECRET, { osnProfileId: "usr_x" });
    expect(res.status).toBe(503);
  });

  it("rejects a missing bearer token", async () => {
    const app = createApp(freshDb(), { internalRevokeSecret: SECRET });
    const res = await post(app, null, { osnProfileId: "usr_x" });
    expect(res.status).toBe(401);
  });

  it("rejects a wrong bearer token", async () => {
    const app = createApp(freshDb(), { internalRevokeSecret: SECRET });
    const res = await post(app, "not-the-secret", { osnProfileId: "usr_x" });
    expect(res.status).toBe(401);
  });

  it("rejects a body with no osnProfileId", async () => {
    const app = createApp(freshDb(), { internalRevokeSecret: SECRET });
    const res = await post(app, SECRET, {});
    expect(res.status).toBe(400);
  });

  it("revokes every live session for the profile on a valid call", async () => {
    const db = freshDb();
    const browser = await seedOrganiserSession(db, "usr_target");
    const phone = await seedOrganiserSession(db, "usr_target");
    const other = await seedOrganiserSession(db, "usr_bystander");
    const app = createApp(db, { internalRevokeSecret: SECRET });

    const res = await post(app, SECRET, { osnProfileId: "usr_target" });
    expect(res.status).toBe(200);

    expect(await isLive(db, browser)).toBe(false);
    expect(await isLive(db, phone)).toBe(false);
    expect(await isLive(db, other)).toBe(true);
  });

  it("drops the address kept for every guest seat the profile's account linked, and no other", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const [ada, bo, cleo] = ["Ada", "Bo", "Cleo"].map(
      (name) =>
        db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, name)).all()[0]!.id,
    );
    insertGuestAccountLink(db, {
      guestId: ada!,
      osnAccountId: "acc_target",
      osnProfileId: "usr_target",
      accountEmail: "target@example.test",
    });
    insertGuestAccountLink(db, {
      guestId: bo!,
      osnAccountId: "acc_target",
      osnProfileId: "usr_target_other_profile",
      accountEmail: "target@example.test",
    });
    insertGuestAccountLink(db, {
      guestId: cleo!,
      osnAccountId: "acc_bystander",
      osnProfileId: "usr_bystander",
      accountEmail: "bystander@example.test",
    });
    const app = createApp(db, { internalRevokeSecret: SECRET });

    expect((await post(app, SECRET, { osnProfileId: "usr_target" })).status).toBe(200);
    expect(accountEmails(db)).toEqual({
      [ada!]: null,
      [bo!]: null,
      [cleo!]: "bystander@example.test",
    });
  });

  it("drops the address kept for every guest seat of the named account, whichever profile made the link", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const [ada, bo] = ["Ada", "Bo"].map(
      (name) =>
        db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, name)).all()[0]!.id,
    );
    insertGuestAccountLink(db, {
      guestId: ada!,
      osnAccountId: "acc_target",
      osnProfileId: "usr_target_gone",
      accountEmail: "target@example.test",
    });
    insertGuestAccountLink(db, {
      guestId: bo!,
      osnAccountId: "acc_bystander",
      osnProfileId: "usr_bystander",
      accountEmail: "bystander@example.test",
    });
    const app = createApp(db, { internalRevokeSecret: SECRET });

    const body = { osnProfileId: "usr_target", osnAccountId: "acc_target" };
    expect((await post(app, SECRET, body)).status).toBe(200);
    expect(accountEmails(db)).toEqual({ [ada!]: null, [bo!]: "bystander@example.test" });
  });

  describe("a request that says what becomes of the profile's guest links", () => {
    const [PROFILE, OTHER, ACCOUNT] = ["usr_target", "usr_target_other", "acc_target"] as const;
    const ADDRESS = "target@example.test";

    const setup = async () => {
      const db = createDb(":memory:");
      seedDb(db);
      const guestNamed = (name: string) =>
        db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, name)).all()[0]!.id;
      const event = db.select({ id: events.id }).from(events).all()[0]!.id;
      for (const [name, osnProfileId] of [
        ["Ada", PROFILE],
        ["Bo", OTHER],
      ] as const) {
        const guestId = guestNamed(name);
        insertGuestAccountLink(db, {
          guestId,
          osnAccountId: ACCOUNT,
          osnProfileId,
          accountEmail: ADDRESS,
        });
        db.run(
          sql`INSERT INTO rsvps (id, guest_id, event_id, status, created_at, submitted_by_guest_id, submitted_via_link) VALUES (${`rsvp_${name}`}, ${guestId}, ${event}, 'attending', 0, ${guestId}, 1)`,
        );
      }
      const session = await seedOrganiserSession(db, PROFILE);
      const otherSession = await seedOrganiserSession(db, OTHER);
      db.run(sql`UPDATE guest_account_links SET account_email = ${ADDRESS}`);
      const app = createApp(db, { internalRevokeSecret: SECRET });
      const state = async () => ({
        links: Object.fromEntries(
          db
            .select({
              profile: guestAccountLinks.osnProfileId,
              email: guestAccountLinks.accountEmail,
            })
            .from(guestAccountLinks)
            .all()
            .map(({ profile, email }) => [profile, email]),
        ),
        signedInReplies: db
          .select({ id: rsvps.id })
          .from(rsvps)
          .where(eq(rsvps.submittedViaLink, true))
          .all()
          .map((row) => row.id)
          .toSorted(),
        live: [await isLive(db, session), await isLive(db, otherSession)],
      });
      const ask = (body: Record<string, unknown>) =>
        post(app, SECRET, {
          osnProfileId: PROFILE,
          requestId: "0f0e0d0c-0b0a-4908-8706-050403020100",
          ...body,
        });
      return { ask, state };
    };

    it.each([
      ["links: delete", { links: "delete" }],
      ["another profile's id, as the release before asks", { linksProfileId: OTHER }],
    ])(
      "deletes the profile's links and the mark on their replies, and leaves the account's others, given %s",
      async (_, body) => {
        const { ask, state } = await setup();
        expect(await state()).toEqual({
          links: { [PROFILE]: ADDRESS, [OTHER]: ADDRESS },
          signedInReplies: ["rsvp_Ada", "rsvp_Bo"],
          live: [true, true],
        });

        for (let sent = 1; sent <= 2; sent += 1) {
          // oxlint-disable-next-line no-await-in-loop -- one try after the other
          expect((await ask(body)).status).toBe(200);
          // oxlint-disable-next-line no-await-in-loop -- one try after the other
          expect(await state()).toEqual({
            links: { [OTHER]: ADDRESS },
            signedInReplies: ["rsvp_Bo"],
            live: [false, true],
          });
        }
      },
    );

    it.each([
      ["links: keep", { links: "keep" }],
      ["the profile's own id, as the release before asks", { linksProfileId: PROFILE }],
    ])(
      "ends the profile's sessions alone, and leaves its links and their address, given %s",
      async (_, body) => {
        const { ask, state } = await setup();
        expect((await ask(body)).status).toBe(200);
        expect(await state()).toEqual({
          links: { [PROFILE]: ADDRESS, [OTHER]: ADDRESS },
          signedInReplies: ["rsvp_Ada", "rsvp_Bo"],
          live: [false, true],
        });
      },
    );
  });

  it.each([
    ["the deleted profile first", ["gone", "account"]],
    ["the account first", ["account", "gone"]],
  ] as const)(
    "leaves the same state for the two requests of one deletion, %s",
    async (_, order) => {
      const [GONE, OTHER, BYSTANDER] = ["usr_gone", "usr_other", "usr_bystander"] as const;
      const ADDRESS = "kept@example.test";
      const db = createDb(":memory:");
      seedDb(db);
      for (const [name, osnProfileId, osnAccountId] of [
        ["Ada", GONE, "acc_target"],
        ["Bo", OTHER, "acc_target"],
        ["Cleo", BYSTANDER, "acc_bystander"],
      ] as const) {
        const [guest] = db
          .select({ id: guests.id })
          .from(guests)
          .where(eq(guests.firstName, name))
          .all();
        insertGuestAccountLink(db, { guestId: guest!.id, osnAccountId, osnProfileId });
      }
      const sessions = [
        await seedOrganiserSession(db, GONE),
        await seedOrganiserSession(db, OTHER),
        await seedOrganiserSession(db, BYSTANDER),
      ];
      db.run(sql`UPDATE guest_account_links SET account_email = ${ADDRESS}`);
      const app = createApp(db, { internalRevokeSecret: SECRET });
      const bodies = {
        gone: { osnProfileId: GONE, links: "delete", requestId: crypto.randomUUID() },
        account: {
          osnProfileId: OTHER,
          osnAccountId: "acc_target",
          requestId: crypto.randomUUID(),
        },
      };

      for (const which of order) {
        // oxlint-disable-next-line no-await-in-loop -- the order is the case
        expect((await post(app, SECRET, bodies[which])).status).toBe(200);
      }

      const links = db
        .select({ profile: guestAccountLinks.osnProfileId, email: guestAccountLinks.accountEmail })
        .from(guestAccountLinks)
        .all();
      expect(Object.fromEntries(links.map((link) => [link.profile, link.email]))).toEqual({
        [OTHER]: null,
        [BYSTANDER]: ADDRESS,
      });
      expect(await Promise.all(sessions.map((session) => isLive(db, session)))).toEqual([
        false,
        false,
        true,
      ]);
    },
  );

  describe("a request with an id", () => {
    const REQUEST = "0f0e0d0c-0b0a-4908-8706-050403020100";
    const body = { osnProfileId: "usr_target", requestId: REQUEST };

    afterEach(() => {
      setSystemTime();
    });

    it("ends nothing when it comes again, and ends a sign-in made since under another id", async () => {
      const start = Temporal.Now.instant().epochMilliseconds;
      const at = (second: number) => setSystemTime(start + second * 1000);
      const db = freshDb();
      const before = await seedOrganiserSession(db, "usr_target");
      const app = createApp(db, { internalRevokeSecret: SECRET });

      at(1);
      expect((await post(app, SECRET, body)).status).toBe(200);
      expect(await isLive(db, before)).toBe(false);
      at(3);
      const since = await seedOrganiserSession(db, "usr_target");
      at(5);
      const repeated = await post(app, SECRET, body);
      expect(repeated.status).toBe(200);
      expect(await jsonBody(repeated)).toEqual({ ok: true });
      expect(await isLive(db, since)).toBe(true);

      const other = { ...body, requestId: REQUEST.replace("0f", "ff") };
      expect((await post(app, SECRET, other)).status).toBe(200);
      expect(await isLive(db, since)).toBe(false);
    });
  });

  it("answers 500, which osn-api asks again on, when its write fails", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    db.run(
      sql`CREATE TRIGGER fail_mark BEFORE INSERT ON organiser_sessions BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    const app = createApp(db, { internalRevokeSecret: SECRET });
    const res = await post(app, SECRET, { osnProfileId: "usr_target" });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "revoke_failed" });
  });

  it("ignores a field it does not know", async () => {
    const db = freshDb();
    const session = await seedOrganiserSession(db, "usr_target");
    const app = createApp(db, { internalRevokeSecret: SECRET });
    const res = await post(app, SECRET, { osnProfileId: "usr_target", added_later: "x" });
    expect(res.status).toBe(200);
    expect(await isLive(db, session)).toBe(false);
  });

  it("is idempotent — a profile with no sessions still succeeds", async () => {
    const app = createApp(freshDb(), { internalRevokeSecret: SECRET });
    const res = await post(app, SECRET, { osnProfileId: "usr_nobody" });
    expect(res.status).toBe(200);
  });

  it("answers 503 when the configured secret is shorter than 32 characters", async () => {
    const short = SECRET.slice(0, 31);
    const app = createApp(freshDb(), { internalRevokeSecret: short });
    const res = await post(app, short, { osnProfileId: "usr_x" });
    expect(res.status).toBe(503);
  });

  it("accepts a configured secret of exactly 32 characters", async () => {
    const exact = SECRET.slice(0, 32);
    const app = createApp(freshDb(), { internalRevokeSecret: exact });
    const res = await post(app, exact, { osnProfileId: "usr_x" });
    expect(res.status).toBe(200);
  });

  it("never rate-limits a caller holding the secret", async () => {
    const db = freshDb();
    const session = await seedOrganiserSession(db, "usr_target");
    const limiter = exhaustedLimiter();
    const app = createApp(db, { internalRevokeSecret: SECRET, internalRevokeLimiter: limiter });

    const res = await post(app, SECRET, { osnProfileId: "usr_target" });

    expect(res.status).toBe(200);
    expect(limiter.checks).toEqual([]);
    expect(await isLive(db, session)).toBe(false);
  });

  it.each([
    ["a wrong secret", "not-the-secret"],
    ["no secret", null],
  ] as const)("spends the per-IP limiter on %s, and answers 429 past it", async (_, bearer) => {
    const limiter = exhaustedLimiter();
    const app = createApp(freshDb(), {
      internalRevokeSecret: SECRET,
      internalRevokeLimiter: limiter,
    });

    const res = await post(app, bearer, { osnProfileId: "usr_x" });

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(await jsonBody(res)).toEqual({ error: "Too many requests" });
    expect(limiter.checks).toHaveLength(1);
  });

  it("answers 429 to a wrong secret from an address it cannot resolve", async () => {
    const app = createApp(freshDb(), { internalRevokeSecret: SECRET });
    const res = await post(
      app,
      "not-the-secret",
      { osnProfileId: "usr_x" },
      { "cf-connecting-ip": "not-an-address" },
    );
    expect(res.status).toBe(429);
  });

  it.each([
    ["not a usr_ id", { osnProfileId: "acc_x" }],
    ["an empty id", { osnProfileId: "" }],
    ["the bare prefix", { osnProfileId: "usr_" }],
    ["text before the prefix", { osnProfileId: "xusr_abc" }],
    ["a character past the id", { osnProfileId: "usr_abc;" }],
    ["an id over 64 characters", { osnProfileId: `usr_${"a".repeat(61)}` }],
    ["an id that is not a string", { osnProfileId: 42 }],
    ["an account id of another kind", { osnProfileId: "usr_abc", osnAccountId: "usr_abc" }],
    ["a character past the account id", { osnProfileId: "usr_abc", osnAccountId: "acc_abc;" }],
    ["text before an account id", { osnProfileId: "usr_abc", osnAccountId: "x acc_abc" }],
    [
      "an account id over 64 characters",
      { osnProfileId: "usr_abc", osnAccountId: `acc_${"a".repeat(61)}` },
    ],
    ["a links profile of another kind", { osnProfileId: "usr_abc", linksProfileId: "acc_abc" }],
    ["a character past the links profile", { osnProfileId: "usr_abc", linksProfileId: "usr_b;" }],
    [
      "a links profile over 64 characters",
      { osnProfileId: "usr_abc", linksProfileId: `usr_${"a".repeat(61)}` },
    ],
    ["an unknown word for the links", { osnProfileId: "usr_abc", links: "move" }],
    ["a request id that is no UUID", { osnProfileId: "usr_abc", requestId: "a" }],
    [
      "a character past the request id",
      { osnProfileId: "usr_abc", requestId: "0f0e0d0c-0b0a-4908-8706-0504030201000" },
    ],
    [
      "text before the request id",
      { osnProfileId: "usr_abc", requestId: "x0f0e0d0c-0b0a-4908-8706-050403020100" },
    ],
    [
      "a request id with a character out of place",
      { osnProfileId: "usr_abc", requestId: "0f0e0d0c-0b0a-4908-8706-05040302010%" },
    ],
  ] as const)("answers 400 to a body with %s", async (_, body) => {
    const app = createApp(freshDb(), { internalRevokeSecret: SECRET });
    const res = await post(app, SECRET, body);
    expect(res.status).toBe(400);
  });

  it.each([
    ["links: delete", { links: "delete" }],
    ["links: keep", { links: "keep" }],
    ["a links profile", { linksProfileId: "usr_other" }],
  ] as const)("answers 400, and changes nothing, to an account id beside %s", async (_, beside) => {
    const db = createDb(":memory:");
    seedDb(db);
    const [ada] = db
      .select({ id: guests.id })
      .from(guests)
      .where(eq(guests.firstName, "Ada"))
      .all();
    insertGuestAccountLink(db, {
      guestId: ada!.id,
      osnAccountId: "acc_target",
      osnProfileId: "usr_target",
      accountEmail: "target@example.test",
    });
    const session = await seedOrganiserSession(db, "usr_target");
    const kept = accountEmails(db);
    const app = createApp(db, { internalRevokeSecret: SECRET });
    const errors = () => counterValue(CIRE_METRICS.organiserSessionRevoked, { result: "error" });
    const before = await errors();

    const res = await post(app, SECRET, {
      osnProfileId: "usr_target",
      osnAccountId: "acc_target",
      ...beside,
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(await errors()).toBe(before + 1);
    expect(await isLive(db, session)).toBe(true);
    expect(kept[ada!.id]).toBeTruthy();
    expect(accountEmails(db)).toEqual(kept);
  });

  it("accepts an id of exactly 64 characters", async () => {
    const app = createApp(freshDb(), { internalRevokeSecret: SECRET });
    const res = await post(app, SECRET, { osnProfileId: `usr_${"a".repeat(60)}` });
    expect(res.status).toBe(200);
  });
});
