import { describe, it, expect, beforeAll } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, guests, rsvpChanges, rsvps, weddings } from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import { PLUS_ONE_DIETARY_ATTESTATION } from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";
import { eq, isNotNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { CIRE_METRICS } from "../../src/metrics";
import { DIETARY_CONSENT_VERSION } from "../../src/schemas/rsvp";
import { hostCodeService } from "../../src/services/host-code";
import { eff } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { guestNamed, seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

const HINDU_ID = eventsData.hindu.id;
const RECEPTION_ID = eventsData.reception.id;
const MEHENDI_ID = eventsData.mehendi.id;
const FOREIGN_EVENT_ID = "00000000-0000-4000-8000-ffffffffffff";

interface RsvpOk {
  rsvps: Array<{
    guestId: string;
    eventId: string;
    status: string;
    dietary: string;
  }>;
}

let db: TestDb;
let app: ReturnType<typeof createApp>;
let sharmaGuestId: string;
let sampletonBoGuestId: string;
let sampletonCleoGuestId: string;

beforeAll(() => {
  db = createDb(":memory:");
  app = createApp(db, {
    claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    claimSessionLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    rsvpLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
  });
  seedDb(db);

  const allGuests = db.select({ id: guests.id, firstName: guests.firstName }).from(guests).all();

  sharmaGuestId = allGuests.find((g) => g.firstName === "Ada")!.id;
  sampletonBoGuestId = allGuests.find((g) => g.firstName === "Bo")!.id;
  sampletonCleoGuestId = allGuests.find((g) => g.firstName === "Cleo")!.id;
});

const post = (body: unknown, cookie: string | null) =>
  Effect.promise(() => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Origin: "http://localhost:4321",
      "cf-connecting-ip": "203.0.113.7",
    };
    if (cookie) headers["Cookie"] = cookie;
    return Promise.resolve(
      app.fetch(
        new Request("http://localhost/api/rsvp", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
      ),
    );
  });

const claim = (publicId: string) =>
  Effect.promise(() =>
    Promise.resolve(
      app.fetch(
        new Request("http://localhost/api/claim", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "cf-connecting-ip": "203.0.113.7",
            Origin: "http://localhost:4321",
          },
          body: JSON.stringify({ publicId }),
        }),
      ),
    ),
  );

async function chooseMember(
  target: ReturnType<typeof createApp>,
  cookie: string,
  guestId: string,
): Promise<void> {
  const res = await target.fetch(
    new Request("http://localhost/api/claim/member", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "203.0.113.7",
        Origin: "http://localhost:4321",
        Cookie: cookie,
      },
      body: JSON.stringify({ guestId }),
    }),
  );
  expect(res.status).toBe(200);
}

const claimAndCookie = (publicId: string) =>
  Effect.gen(function* () {
    const res = yield* claim(publicId);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("Set-Cookie");
    expect(setCookie).not.toBeNull();
    const token = parseSessionToken(setCookie, false);
    expect(token).not.toBeNull();
    const cookie = `cire_session=${token}`;
    const body = yield* Effect.promise(() =>
      res.json<{ member: unknown; members: { guestId: string; plusOneOf: string | null }[] }>(),
    );
    const first = body.members.find((m) => m.plusOneOf === null);
    if (body.member === null && first) {
      yield* Effect.promise(() => chooseMember(app, cookie, first.guestId));
    }
    return cookie;
  });

describe("POST /api/rsvp", () => {
  it(
    "returns 200 with valid session and RSVPs",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sharmaGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietary: "Vegetarian",
                dietaryConsent: true,
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(200);
        const data = yield* Effect.promise(() => res.json<RsvpOk>());
        expect(data.rsvps).toHaveLength(1);
        expect(data.rsvps[0]!.status).toBe("attending");
        expect(data.rsvps[0]!.dietary).toBe("Vegetarian");
      }),
    ),
  );

  it(
    "returns 401 when no cookie is sent",
    eff(
      Effect.gen(function* () {
        const res = yield* post({ rsvps: [] }, null);
        expect(res.status).toBe(401);
      }),
    ),
  );

  it(
    "returns 401 when the cookie token is unknown",
    eff(
      Effect.gen(function* () {
        const res = yield* post({ rsvps: [] }, "cire_session=not-a-real-token");
        expect(res.status).toBe(401);
      }),
    ),
  );

  it(
    "returns 403 when guestId belongs to a different family",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sampletonBoGuestId,
                eventId: HINDU_ID,
                status: "attending",
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(403);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("One or more guests do not belong to this family");
      }),
    ),
  );

  it(
    "returns 400 with missing fields",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post({}, cookie);
        expect(res.status).toBe(400);
      }),
    ),
  );

  it(
    "returns 400 for a batch with no reply in it",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post({ rsvps: [] }, cookie);
        expect(res.status).toBe(400);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("Missing or invalid fields");
      }),
    ),
  );

  it(
    "returns 400 for a status outside the closed literal set",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          { rsvps: [{ guestId: sharmaGuestId, eventId: HINDU_ID, status: "going" }] },
          cookie,
        );
        expect(res.status).toBe(400);
      }),
    ),
  );

  it(
    "returns 403 when RSVPing to a valid-but-uninvited event",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          { rsvps: [{ guestId: sharmaGuestId, eventId: MEHENDI_ID, status: "attending" }] },
          cookie,
        );
        expect(res.status).toBe(403);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("One or more guests are not invited to that event");
      }),
    ),
  );

  it(
    "returns 403 (not-invited, not not-owned) for a guest with zero guest_events rows (LEFT JOIN null case)",
    eff(
      Effect.gen(function* () {
        const noInviteGuestId = yield* Effect.sync(() => crypto.randomUUID());
        yield* Effect.sync(() => {
          const [ada] = db
            .select({ familyId: guests.familyId })
            .from(guests)
            .where(eq(guests.id, sharmaGuestId))
            .all();
          db.insert(guests)
            .values({
              id: noInviteGuestId,
              familyId: ada!.familyId,
              firstName: "NoInvite",
              lastName: "Testfamily",
              createdAt: new Date(),
              updatedAt: new Date(),
            })
            .run();
        });

        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          { rsvps: [{ guestId: noInviteGuestId, eventId: HINDU_ID, status: "attending" }] },
          cookie,
        );
        expect(res.status).toBe(403);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("One or more guests are not invited to that event");
      }),
    ),
  );

  it(
    "returns 403 when RSVPing to another wedding's event UUID",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          { rsvps: [{ guestId: sharmaGuestId, eventId: FOREIGN_EVENT_ID, status: "attending" }] },
          cookie,
        );
        expect(res.status).toBe(403);
      }),
    ),
  );

  it(
    "returns 403 for a host preview session (preview-only, no RSVP)",
    eff(
      Effect.gen(function* () {
        const { publicId } = yield* hostCodeService
          .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
          .pipe(Effect.provideService(DbService, db));
        const cookie = yield* claimAndCookie(publicId);

        const hostGuestId = db
          .select({ id: guests.id, firstName: guests.firstName })
          .from(guests)
          .all()
          .find((g) => g.firstName === "Wedding")!.id;
        const res = yield* post(
          { rsvps: [{ guestId: hostGuestId, eventId: HINDU_ID, status: "attending" }] },
          cookie,
        );
        expect(res.status).toBe(403);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("Preview sessions cannot submit RSVPs");
      }),
    ),
  );

  it(
    "returns 400 when dietary text exceeds the 500-char cap",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sharmaGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietary: "x".repeat(501),
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(400);
      }),
    ),
  );

  it(
    "returns 422 when dietary text is submitted without consent",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sharmaGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietary: "Vegetarian",
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(422);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("Dietary requirements need your consent to store");
      }),
    ),
  );

  it(
    "returns 422 when PRESETS are submitted without consent, with no free text",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const blockedBefore = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.rsvpBlocked, { reason: "dietary_consent" }),
        );
        const halalBefore = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.dietaryPreset, { preset: "halal" }),
        );
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sharmaGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietaryPresets: ["halal", "nuts"],
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(422);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("Dietary requirements need your consent to store");
        const blockedAfter = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.rsvpBlocked, { reason: "dietary_consent" }),
        );
        expect(blockedAfter).toBe(blockedBefore + 1);
        expect(
          yield* Effect.promise(() =>
            counterValue(CIRE_METRICS.dietaryPreset, { preset: "halal" }),
          ),
        ).toBe(halalBefore);
      }),
    ),
  );

  it(
    "counts a preset on an attending reply and not on a declined one",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTTWO-OAK-BB22");
        const attending = { preset: "vegetarian" } as const;
        const declinedAttrs = { preset: "kosher" } as const;
        const attendingBefore = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.dietaryPreset, attending),
        );
        const declinedBefore = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.dietaryPreset, declinedAttrs),
        );
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sampletonBoGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietaryPresets: ["vegetarian"],
                dietaryConsent: true,
              },
              {
                guestId: sampletonCleoGuestId,
                eventId: HINDU_ID,
                status: "declined",
                dietaryPresets: ["kosher"],
                dietaryConsent: true,
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(200);
        expect(
          yield* Effect.promise(() => counterValue(CIRE_METRICS.dietaryPreset, attending)),
        ).toBe(attendingBefore + 1);
        expect(
          yield* Effect.promise(() => counterValue(CIRE_METRICS.dietaryPreset, declinedAttrs)),
        ).toBe(declinedBefore);

        const data = yield* Effect.promise(() =>
          res.json<{ rsvps: { guestId: string; status: string; dietaryPresets: string[] }[] }>(),
        );
        const declined = data.rsvps.find((r) => r.guestId === sampletonCleoGuestId);
        expect(declined?.status).toBe("declined");
        expect(declined?.dietaryPresets).toEqual(["kosher"]);
      }),
    ),
  );

  it(
    "counts a preset on a `maybe` reply — only `declined` is excluded",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTTWO-OAK-BB22");
        const attrs = { preset: "jain" } as const;
        const before = yield* Effect.promise(() => counterValue(CIRE_METRICS.dietaryPreset, attrs));
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sampletonBoGuestId,
                eventId: RECEPTION_ID,
                status: "maybe",
                dietaryPresets: ["jain"],
                dietaryConsent: true,
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(200);
        const after = yield* Effect.promise(() => counterValue(CIRE_METRICS.dietaryPreset, attrs));
        expect(after).toBe(before + 1);
      }),
    ),
  );

  it(
    "counts a preset once per reply, however often the reply names it",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTTWO-OAK-BB22");
        const repeated = { preset: "nuts" } as const;
        const single = { preset: "shellfish" } as const;
        const repeatedBefore = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.dietaryPreset, repeated),
        );
        const singleBefore = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.dietaryPreset, single),
        );
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sampletonBoGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietaryPresets: ["nuts", "shellfish", "nuts"],
                dietaryConsent: true,
              },
              {
                guestId: sampletonCleoGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietaryPresets: ["nuts"],
                dietaryConsent: true,
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(200);
        expect(
          yield* Effect.promise(() => counterValue(CIRE_METRICS.dietaryPreset, repeated)),
        ).toBe(repeatedBefore + 2);
        expect(yield* Effect.promise(() => counterValue(CIRE_METRICS.dietaryPreset, single))).toBe(
          singleBefore + 1,
        );
      }),
    ),
  );

  it(
    "round-trips presets through the column, canonically ordered",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sharmaGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietaryPresets: ["nuts", "vegetarian", "nuts"],
                dietaryConsent: true,
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(200);
        const data = yield* Effect.promise(() =>
          res.json<{ rsvps: { eventId: string; dietaryPresets: string[] }[] }>(),
        );
        const row = data.rsvps.find((r) => r.eventId === HINDU_ID);
        expect(row?.dietaryPresets).toEqual(["vegetarian", "nuts"]);
      }),
    ),
  );

  it(
    "adds `other` when free text arrives with no preset naming it",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const otherBefore = yield* Effect.promise(() =>
          counterValue(CIRE_METRICS.dietaryPreset, { preset: "other" }),
        );
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sharmaGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietary: "No onion or garlic",
                dietaryConsent: true,
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(200);
        const data = yield* Effect.promise(() =>
          res.json<{ rsvps: { eventId: string; dietaryPresets: string[] }[] }>(),
        );
        expect(data.rsvps.find((r) => r.eventId === HINDU_ID)?.dietaryPresets).toEqual(["other"]);
        expect(
          yield* Effect.promise(() =>
            counterValue(CIRE_METRICS.dietaryPreset, { preset: "other" }),
          ),
        ).toBe(otherBefore + 1);
      }),
    ),
  );

  it(
    "returns 200 and persists a consent record when dietary is submitted WITH consent",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* post(
          {
            rsvps: [
              {
                guestId: sharmaGuestId,
                eventId: HINDU_ID,
                status: "attending",
                dietary: "Coeliac",
                dietaryConsent: true,
              },
            ],
          },
          cookie,
        );
        expect(res.status).toBe(200);

        const [row] = db
          .select({
            dietary: rsvps.dietary,
            at: rsvps.dietaryConsentAt,
            version: rsvps.dietaryConsentVersion,
          })
          .from(rsvps)
          .where(eq(rsvps.guestId, sharmaGuestId))
          .all();
        expect(row?.dietary).toBe("Coeliac");
        expect(row?.at).toBeInstanceOf(Date);
        expect(row?.version).toBe(DIETARY_CONSENT_VERSION);
      }),
    ),
  );

  it(
    "returns 413 when Content-Length declares an oversized payload",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* Effect.promise(() =>
          Promise.resolve(
            app.fetch(
              new Request("http://localhost/api/rsvp", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Cookie: cookie,
                  Origin: "http://localhost:4321",
                  "cf-connecting-ip": "203.0.113.7",
                  "Content-Length": String(512 * 1024),
                },
                body: JSON.stringify({ rsvps: [] }),
              }),
            ),
          ),
        );
        expect(res.status).toBe(413);
      }),
    ),
  );
});

describe("POST /api/rsvp — RSVP deadline", () => {
  const setDeadline = (date: string | null, timezone: string | null) =>
    Effect.sync(() => {
      db.update(weddings)
        .set({ rsvpDeadline: date, rsvpDeadlineTimezone: timezone, updatedAt: new Date() })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
    });

  const withDeadline = <A, E, R>(
    date: string | null,
    timezone: string | null,
    body: Effect.Effect<A, E, R>,
  ) =>
    Effect.acquireUseRelease(
      setDeadline(date, timezone),
      () => body,
      () => setDeadline(null, null),
    );

  const rsvpOnce = (cookie: string) =>
    post({ rsvps: [{ guestId: sharmaGuestId, eventId: HINDU_ID, status: "attending" }] }, cookie);

  it(
    "returns 403 rsvp_closed once the deadline has passed",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* withDeadline("2020-01-01", "UTC", rsvpOnce(cookie));
        expect(res.status).toBe(403);
        const data = yield* Effect.promise(() => res.json<{ error: string }>());
        expect(data.error).toBe("rsvp_closed");
      }),
    ),
  );

  it(
    "writes nothing when the deadline has passed",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const before = yield* post(
          { rsvps: [{ guestId: sharmaGuestId, eventId: HINDU_ID, status: "declined" }] },
          cookie,
        );
        expect(before.status).toBe(200);

        const after = yield* withDeadline(
          "2020-01-01",
          "UTC",
          post(
            { rsvps: [{ guestId: sharmaGuestId, eventId: HINDU_ID, status: "attending" }] },
            cookie,
          ),
        );
        expect(after.status).toBe(403);

        const [row] = db
          .select({ status: rsvps.status })
          .from(rsvps)
          .where(eq(rsvps.guestId, sharmaGuestId))
          .all();
        expect(row?.status).toBe("declined");
      }),
    ),
  );

  it(
    "keeps RSVPs open forever when no deadline is set",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* withDeadline(null, null, rsvpOnce(cookie));
        expect(res.status).toBe(200);
      }),
    ),
  );

  it(
    "measures the deadline in the wedding's stored zone",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* withDeadline("2020-01-01", "Australia/Sydney", rsvpOnce(cookie));
        expect(res.status).toBe(403);

        const open = yield* withDeadline("2999-01-01", "Australia/Sydney", rsvpOnce(cookie));
        expect(open.status).toBe(200);
      }),
    ),
  );

  it(
    "fails CLOSED when the family's wedding row is missing",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");

        yield* Effect.sync(() => {
          db.run(sql`PRAGMA foreign_keys = OFF`);
          db.delete(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
        });

        try {
          const res = yield* rsvpOnce(cookie);
          expect(res.status).toBe(401);
          const data = yield* Effect.promise(() => res.json<{ error: string }>());
          expect(data.error).toBe("Unauthorized");
        } finally {
          insertWedding(db, {
            id: BOOTSTRAP_WEDDING_ID,
            slug: "cire-wedding",
            displayName: "Cire Wedding",
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          db.run(sql`PRAGMA foreign_keys = ON`);
        }
      }),
    ),
  );

  it(
    "ignores an unparseable stored date (fails open, never locks guests out)",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const res = yield* withDeadline("not-a-date", "UTC", rsvpOnce(cookie));
        expect(res.status).toBe(200);
      }),
    ),
  );
});

describe("POST /api/rsvp — a plus-one's reply", () => {
  const setUp = async () => {
    const plusDb = createDb(":memory:");
    seedDb(plusDb);
    const plusApp = createApp(plusDb, {
      claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
      claimSessionLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
      rsvpLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    });
    const bo = guestNamed(plusDb, "Bo");
    const samId = seedPlusOne(plusDb, bo.id, { firstName: "Sam" });
    const claimRes = await plusApp.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.7",
          Origin: "http://localhost:4321",
        },
        body: JSON.stringify({ publicId: "TESTTWO-OAK-BB22" }),
      }),
    );
    const cookie = `cire_session=${parseSessionToken(claimRes.headers.get("Set-Cookie"), false)}`;
    await chooseMember(plusApp, cookie, bo.id);
    const send = (rsvpBody: unknown) =>
      plusApp.fetch(
        new Request("http://localhost/api/rsvp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:4321",
            "cf-connecting-ip": "203.0.113.7",
            Cookie: cookie,
          },
          body: JSON.stringify(rsvpBody),
        }),
      );
    return { plusDb, bo, samId, send };
  };

  it("stamps inviter_attested on the plus-one's row and guest on the member's", async () => {
    const { plusDb, bo, samId, send } = await setUp();
    const guestWrites = await counterValue(CIRE_METRICS.rsvpUpserted, {
      status: "attending",
      source: "guest",
      result: "ok",
    });
    const res = await send({
      rsvps: [
        { guestId: samId, eventId: HINDU_ID, status: "attending" },
        { guestId: bo.id, eventId: HINDU_ID, status: "attending" },
      ],
    });
    expect(res.status).toBe(200);
    const sources = plusDb
      .select({ guestId: rsvps.guestId, source: rsvps.consentSource })
      .from(rsvps)
      .all();
    expect(sources.find((r) => r.guestId === samId)?.source).toBe("inviter_attested");
    expect(sources.find((r) => r.guestId === bo.id)?.source).toBe("guest");
    expect(
      await counterValue(CIRE_METRICS.rsvpUpserted, {
        status: "attending",
        source: "guest",
        result: "ok",
      }),
    ).toBe(guestWrites + 2);
  });

  it("refuses dietary data on the plus-one's reply without the attestation, and writes nothing", async () => {
    const { plusDb, samId, send } = await setUp();
    for (const reply of [
      { dietary: "Vegetarian", dietaryConsent: true },
      { dietaryPresets: ["halal"], dietaryConsent: true },
      { dietaryPresets: ["halal"], dietaryConsent: true, dietaryAttestation: "inviter-2000-01-01" },
      {
        dietaryPresets: ["halal"],
        dietaryConsent: true,
        dietaryAttestation: DIETARY_CONSENT_VERSION,
      },
    ]) {
      const res = await send({
        rsvps: [{ guestId: samId, eventId: HINDU_ID, status: "attending", ...reply }],
      });
      expect(res.status).toBe(422);
      expect((await res.json()) as unknown).toEqual({ error: "plus_one_dietary_unavailable" });
    }
    expect(plusDb.select().from(rsvps).where(eq(rsvps.guestId, samId)).all()).toEqual([]);
  });

  it("refuses the whole batch when a member's consented reply rides beside it", async () => {
    const { plusDb, bo, samId, send } = await setUp();
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" });
    const res = await send({
      rsvps: [
        {
          guestId: bo.id,
          eventId: HINDU_ID,
          status: "attending",
          dietaryPresets: ["vegetarian"],
          dietaryConsent: true,
        },
        {
          guestId: samId,
          eventId: HINDU_ID,
          status: "attending",
          dietaryPresets: ["vegetarian"],
          dietaryConsent: true,
        },
      ],
    });
    expect(res.status).toBe(422);
    expect((await res.json()) as unknown).toEqual({ error: "plus_one_dietary_unavailable" });
    expect(plusDb.select().from(rsvps).all()).toEqual([]);
    expect(await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" })).toBe(
      blocked + 1,
    );
  });

  it("stores dietary data on the plus-one's reply with the attestation, stamped as the household's", async () => {
    const { plusDb, bo, samId, send } = await setUp();
    const res = await send({
      rsvps: [
        {
          guestId: samId,
          eventId: HINDU_ID,
          status: "attending",
          dietary: "No sesame",
          dietaryPresets: ["halal"],
          dietaryConsent: true,
          dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "Sam",
        },
        {
          guestId: bo.id,
          eventId: HINDU_ID,
          status: "attending",
          dietaryPresets: ["vegetarian"],
          dietaryConsent: true,
          dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
        },
      ],
    });
    expect(res.status).toBe(200);

    const stored = plusDb
      .select({
        guestId: rsvps.guestId,
        source: rsvps.consentSource,
        version: rsvps.dietaryConsentVersion,
        at: rsvps.dietaryConsentAt,
        presets: rsvps.dietaryPresets,
      })
      .from(rsvps)
      .all();
    const sam = stored.find((r) => r.guestId === samId);
    const boRow = stored.find((r) => r.guestId === bo.id);
    expect(sam).toMatchObject({
      source: "inviter_attested",
      version: PLUS_ONE_DIETARY_ATTESTATION.version,
      presets: "halal,other",
    });
    expect(sam?.at).toBeInstanceOf(Date);
    expect(boRow).toMatchObject({ source: "guest", version: DIETARY_CONSENT_VERSION });

    const body = (await res.json()) as {
      rsvps: Array<Record<string, unknown> & { guestId: string }>;
    };
    const samBack = body.rsvps.find((r) => r.guestId === samId);
    expect(samBack?.dietaryConsentCurrent).toBe(true);
    expect(body.rsvps.find((r) => r.guestId === bo.id)?.dietaryConsentCurrent).toBe(true);
    expect(Object.keys(samBack ?? {}).toSorted()).toEqual(
      [
        "dietary",
        "dietaryConsentCurrent",
        "dietaryPresets",
        "eventId",
        "guestId",
        "status",
        "submittedBy",
      ].toSorted(),
    );
  });

  it("refuses dietary data attested for a name the plus-one no longer has", async () => {
    const { plusDb, samId, send } = await setUp();
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" });
    for (const dietaryAttestedName of ["Alex", "", undefined]) {
      const res = await send({
        rsvps: [
          {
            guestId: samId,
            eventId: HINDU_ID,
            status: "attending",
            dietaryPresets: ["halal"],
            dietaryConsent: true,
            dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
            dietaryAttestedName,
          },
        ],
      });
      expect(res.status).toBe(409);
      expect((await res.json()) as unknown).toEqual({ error: "plus_one_changed" });
    }
    expect(plusDb.select().from(rsvps).all()).toEqual([]);
    expect(await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" })).toBe(
      blocked + 3,
    );
  });

  const raceWrite = async (change: "rename" | "remove") => {
    const { plusDb, bo, samId, send } = await setUp();
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" });
    const upserted = await counterValue(CIRE_METRICS.rsvpUpserted, {
      status: "attending",
      source: "guest",
      result: "ok",
    });
    const insert = plusDb.insert.bind(plusDb);
    let changed = false;
    Object.defineProperty(plusDb, "insert", {
      configurable: true,
      value: (table: Parameters<typeof insert>[0]) => {
        if (table === rsvps && !changed) {
          changed = true;
          if (change === "rename") {
            plusDb.update(guests).set({ firstName: "Alex" }).where(eq(guests.id, samId)).run();
          } else {
            plusDb.delete(guests).where(eq(guests.id, samId)).run();
          }
        }
        return insert(table);
      },
    });

    const res = await send({
      rsvps: [
        { guestId: bo.id, eventId: HINDU_ID, status: "attending" },
        {
          guestId: samId,
          eventId: HINDU_ID,
          status: "attending",
          dietaryPresets: ["halal"],
          dietaryConsent: true,
          dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "Sam",
        },
      ],
    });

    expect(changed).toBe(true);
    expect(res.status).toBe(409);
    expect((await res.json()) as unknown).toEqual({ error: "plus_one_changed" });
    expect(plusDb.select().from(rsvps).all()).toEqual([]);
    expect(plusDb.select().from(rsvpChanges).where(isNotNull(rsvpChanges.eventId)).all()).toEqual(
      [],
    );
    expect(await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" })).toBe(
      blocked + 1,
    );
    expect(
      await counterValue(CIRE_METRICS.rsvpUpserted, {
        status: "attending",
        source: "guest",
        result: "ok",
      }),
    ).toBe(upserted);
  };

  it("refuses a save whose plus-one is renamed between the read and the write", async () => {
    await raceWrite("rename");
  });

  it("refuses a save whose plus-one is removed between the read and the write", async () => {
    await raceWrite("remove");
  });

  it("matches the attested name to the plus-one's full name, trimmed", async () => {
    const { plusDb, samId, send } = await setUp();
    plusDb.update(guests).set({ lastName: "Park" }).where(eq(guests.id, samId)).run();
    const reply = (dietaryAttestedName: string) =>
      send({
        rsvps: [
          {
            guestId: samId,
            eventId: HINDU_ID,
            status: "attending",
            dietaryPresets: ["halal"],
            dietaryConsent: true,
            dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
            dietaryAttestedName,
          },
        ],
      });
    expect((await reply("Sam")).status).toBe(409);
    expect((await reply(" Sam Park ")).status).toBe(200);
  });

  it("400s an attestation that is not a short string, and writes nothing", async () => {
    const { plusDb, samId, send } = await setUp();
    for (const dietaryAttestation of ["x".repeat(65), 7, null]) {
      const res = await send({
        rsvps: [
          {
            guestId: samId,
            eventId: HINDU_ID,
            status: "attending",
            dietaryPresets: ["halal"],
            dietaryConsent: true,
            dietaryAttestation,
          },
        ],
      });
      expect(res.status).toBe(400);
    }
    expect(plusDb.select().from(rsvps).all()).toEqual([]);
  });

  it("answers the missing-consent refusal first when both apply", async () => {
    const { plusDb, samId, send } = await setUp();
    const res = await send({
      rsvps: [
        { guestId: samId, eventId: HINDU_ID, status: "attending", dietaryPresets: ["halal"] },
      ],
    });
    expect(res.status).toBe(422);
    expect((await res.json()) as unknown).toEqual({
      error: "Dietary requirements need your consent to store",
    });
    expect(plusDb.select().from(rsvps).all()).toEqual([]);
  });
});
