import { describe, it, expect, beforeAll } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpChanges,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  weddings,
} from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import {
  GUEST_DIETARY_CONSENT,
  GUEST_RSVP_CONSENT,
  MAX_ANSWERS_PER_SUBMIT,
  MAX_TEXT_ANSWER_CHARS,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq, isNotNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { CIRE_METRICS } from "../../src/metrics";
import { MAX_RSVP_BYTES } from "../../src/schemas/rsvp";
import { hostCodeService } from "../../src/services/host-code";
import { appRequest, beforeStatement, eff, recordStatements, setTier } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { OLD_CONSENT } from "../test-helpers/old-consent";
import { guestNamed, seedPlusOne } from "../test-helpers/plus-one";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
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
              createdAt: Temporal.Now.instant(),
              updatedAt: Temporal.Now.instant(),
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
    "stores no dietary need on a no, ticked or not, and counts the presets of the attending reply alone",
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
                dietary: "Glatt only",
                dietaryPresets: ["kosher"],
              },
              {
                guestId: sampletonCleoGuestId,
                eventId: RECEPTION_ID,
                status: "declined",
                dietary: "Glatt only",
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

        const noes = db.select().from(rsvps).where(eq(rsvps.guestId, sampletonCleoGuestId)).all();
        expect(noes).toHaveLength(2);
        for (const no of noes) {
          expect(no).toMatchObject({
            status: "declined",
            dietary: "",
            dietaryPresets: "",
            dietaryConsentAt: null,
            dietaryConsentVersion: null,
          });
        }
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
        expect(row?.at).toBeInstanceOf(Temporal.Instant);
        expect(row?.version).toBe(GUEST_DIETARY_CONSENT.version);
      }),
    ),
  );

  it(
    "returns 413 for an oversized payload of no declared length, without reading it whole",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const { body, seen } = countedStream(new Uint8Array(8 * 1024).fill(0x20), 1_000);
        const res = yield* Effect.promise(() =>
          Promise.resolve(
            app.fetch(
              new Request(
                "http://localhost/api/rsvp",
                streamedInit(body, {
                  "Content-Type": "application/json",
                  Cookie: cookie,
                  Origin: "http://localhost:4321",
                  "cf-connecting-ip": "203.0.113.7",
                }),
              ),
            ),
          ),
        );
        expect(res.status).toBe(413);
        expect(seen.cancelled).toBe(true);
        expect(seen.pulled).toBeLessThan(40);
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

  it(
    "takes a body that declares exactly the bound, refuses one byte more with 413, and one that is not JSON with 400",
    eff(
      Effect.gen(function* () {
        const cookie = yield* claimAndCookie("TESTONE-IVY-AA11");
        const declaring = (body: string) =>
          Effect.promise(() =>
            appRequest(app, "/api/rsvp", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Cookie: cookie,
                Origin: "http://localhost:4321",
                "Content-Length": String(body.length),
              },
              body,
            }),
          );
        const stored = () => db.select().from(rsvps).where(eq(rsvps.guestId, sharmaGuestId)).all();
        const before = stored();
        const body = JSON.stringify({
          rsvps: [
            {
              guestId: sharmaGuestId,
              eventId: HINDU_ID,
              status: "declined",
              dietary: "",
              dietaryConsent: false,
            },
          ],
        });
        expect((yield* declaring(body.padEnd(MAX_RSVP_BYTES + 1))).status).toBe(413);
        expect((yield* declaring(body.slice(0, -1))).status).toBe(400);
        expect(stored()).toEqual(before);
        expect((yield* declaring(body.padEnd(MAX_RSVP_BYTES))).status).toBe(200);
        expect(stored().find((r) => r.eventId === HINDU_ID)?.status).toBe("declined");
      }),
    ),
  );
});

describe("POST /api/rsvp — RSVP deadline", () => {
  const setDeadline = (date: string | null, timezone: string | null) =>
    Effect.sync(() => {
      db.update(weddings)
        .set({
          rsvpDeadline: date,
          rsvpDeadlineTimezone: timezone,
          updatedAt: Temporal.Now.instant(),
        })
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
            createdAt: Temporal.Now.instant(),
            updatedAt: Temporal.Now.instant(),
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
        dietaryAttestation: GUEST_DIETARY_CONSENT.version,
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

  const seedOldReply = (plusDb: TestDb, guestId: string, plusOne: boolean) =>
    plusDb
      .insert(rsvps)
      .values({
        id: `rsvp_old_${guestId}`,
        guestId,
        eventId: HINDU_ID,
        status: "attending",
        dietary: "Coeliac",
        dietaryPresets: "gluten,other",
        dietaryConsentAt: Temporal.Instant.from("2026-10-20T10:00:00Z"),
        dietaryConsentVersion: plusOne ? OLD_CONSENT.plusOne : OLD_CONSENT.guest,
        consentSource: plusOne ? "inviter_attested" : "guest",
        createdAt: Temporal.Instant.from("2026-10-20T10:00:00Z"),
      })
      .run();
  const stored = (plusDb: TestDb) => plusDb.select().from(rsvps).orderBy(rsvps.id).all();

  it("refuses a member's dietary needs under any wording but the current one, and writes nothing", async () => {
    for (const held of [false, true]) {
      const { plusDb, bo, samId, send } = await setUp();
      if (held) seedOldReply(plusDb, bo.id, false);
      const before = stored(plusDb);
      const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "consent_required" });
      const versions = [
        undefined,
        "",
        OLD_CONSENT.firstGuest,
        OLD_CONSENT.guest,
        PLUS_ONE_RSVP_ATTESTATION.version,
        ORGANISER_RSVP_ATTESTATION.version,
      ];
      for (const consentVersion of versions) {
        const res = await send({
          rsvps: [
            { guestId: samId, eventId: HINDU_ID, status: "attending" },
            {
              guestId: bo.id,
              eventId: HINDU_ID,
              status: "attending",
              dietaryPresets: ["halal"],
              dietaryConsent: true,
              dietaryAttestation: GUEST_RSVP_CONSENT.version,
            },
          ],
          consentVersion,
        });
        expect([consentVersion, res.status, await res.json()]).toEqual([
          consentVersion,
          422,
          {
            error:
              consentVersion === undefined ? "plus_one_dietary_unavailable" : "consent_required",
          },
        ]);
      }
      expect(stored(plusDb)).toEqual(before);
      expect(
        (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "consent_required" })) - blocked,
      ).toBe(versions.length);
    }
  });

  it("refuses a plus-one's dietary needs under any wording but the household's current one, and writes nothing", async () => {
    for (const held of [false, true]) {
      const { plusDb, bo, samId, send } = await setUp();
      if (held) seedOldReply(plusDb, samId, true);
      const before = stored(plusDb);
      const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" });
      const versions = [
        undefined,
        OLD_CONSENT.plusOne,
        OLD_CONSENT.guest,
        GUEST_RSVP_CONSENT.version,
        "inviter-2000-01-01",
      ];
      for (const dietaryAttestation of versions) {
        const res = await send({
          rsvps: [
            { guestId: bo.id, eventId: HINDU_ID, status: "attending" },
            {
              guestId: samId,
              eventId: HINDU_ID,
              status: "attending",
              dietary: "No sesame",
              dietaryConsent: true,
              dietaryAttestation,
              dietaryAttestedName: "Sam",
            },
          ],
          consentVersion: GUEST_RSVP_CONSENT.version,
        });
        expect([dietaryAttestation, res.status, await res.json()]).toEqual([
          dietaryAttestation,
          422,
          { error: "plus_one_dietary_unavailable" },
        ]);
      }
      expect(stored(plusDb)).toEqual(before);
      expect(
        (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" })) - blocked,
      ).toBe(versions.length);
    }
  });

  it("takes a yes, a maybe or a no that holds no dietary needs under no wording or an old one, and drops the needs a no carries", async () => {
    for (const consentVersion of [undefined, OLD_CONSENT.guest]) {
      const { plusDb, bo, samId, send } = await setUp();
      for (const status of ["attending", "maybe", "declined"]) {
        const needs = status === "declined" ? { dietary: "Halal", dietaryPresets: ["halal"] } : {};
        const res = await send({
          rsvps: [
            { guestId: bo.id, eventId: HINDU_ID, status, dietaryConsent: true, ...needs },
            {
              guestId: samId,
              eventId: HINDU_ID,
              status,
              dietaryConsent: true,
              dietaryAttestation: OLD_CONSENT.plusOne,
              dietaryAttestedName: "Sam",
              ...needs,
            },
          ],
          consentVersion,
        });
        expect([status, res.status]).toEqual([status, 200]);
        const nothing = {
          status,
          dietary: "",
          dietaryPresets: "",
          dietaryConsentVersion: null,
          dietaryConsentAt: null,
        };
        expect(stored(plusDb)).toEqual([
          expect.objectContaining(nothing),
          expect.objectContaining(nothing),
        ]);
      }
    }
  });

  it("records dietary needs ticked in the current wording over a reply stored under an old one, and leaves the others stored so", async () => {
    const { plusDb, bo, samId, send } = await setUp();
    seedOldReply(plusDb, bo.id, false);
    seedOldReply(plusDb, samId, true);
    const rowOf = (guestId: string) => stored(plusDb).find((row) => row.guestId === guestId);
    const sams = rowOf(samId);
    const bos = await send({
      rsvps: [
        {
          guestId: bo.id,
          eventId: HINDU_ID,
          status: "attending",
          dietaryPresets: ["halal"],
          dietaryConsent: true,
        },
      ],
      consentVersion: GUEST_RSVP_CONSENT.version,
    });
    expect(bos.status).toBe(200);
    expect(rowOf(bo.id)).toMatchObject({
      dietaryPresets: "halal",
      dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
    });
    expect(rowOf(samId)).toEqual(sams);
    const boRow = rowOf(bo.id);
    const samSaved = await send({
      rsvps: [
        {
          guestId: samId,
          eventId: HINDU_ID,
          status: "attending",
          dietaryPresets: ["halal"],
          dietaryConsent: true,
          dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
          dietaryAttestedName: "Sam",
        },
      ],
    });
    expect(samSaved.status).toBe(200);
    expect(rowOf(samId)).toMatchObject({
      dietaryPresets: "halal",
      dietaryConsentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
    });
    expect(rowOf(bo.id)).toEqual(boRow);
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
    expect(sam?.at).toBeInstanceOf(Temporal.Instant);
    expect(boRow).toMatchObject({ source: "guest", version: GUEST_DIETARY_CONSENT.version });

    const body = (await res.json()) as {
      rsvps: Array<Record<string, unknown> & { guestId: string }>;
    };
    const samBack = body.rsvps.find((r) => r.guestId === samId);
    expect(samBack?.consentCurrent).toBe(false);
    expect(body.rsvps.find((r) => r.guestId === bo.id)?.consentCurrent).toBe(false);
    expect(Object.keys(samBack ?? {}).toSorted()).toEqual(
      [
        "consentCurrent",
        "dietary",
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

describe("POST /api/rsvp — answers to the couple's questions", () => {
  const MEAL = "rq_meal";
  const BUS = "rq_bus";
  const SONG = "rq_song";
  const HENNA = "rq_henna";
  const BEEF = "rqo_beef";
  const FISH = "rqo_fish";
  const GONE = "rqo_gone";

  const setUp = async (
    tier: "ivory" | "gold" = "gold",
    memberStepExcludedWeddings?: ReadonlySet<string>,
  ) => {
    const qDb = createDb(":memory:");
    seedDb(qDb);
    setTier(qDb, BOOTSTRAP_WEDDING_ID, tier);
    const now = Temporal.Now.instant();
    const question = (
      id: string,
      eventId: string,
      kind: "text" | "yes_no" | "meal",
      scope: "person" | "household",
    ) => ({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId,
      kind,
      scope,
      prompt: id,
      rev: 1,
      createdAt: now,
      updatedAt: now,
    });
    qDb
      .insert(rsvpQuestions)
      .values([
        question(MEAL, RECEPTION_ID, "meal", "person"),
        question(BUS, RECEPTION_ID, "yes_no", "household"),
        question(SONG, RECEPTION_ID, "text", "person"),
        question(HENNA, MEHENDI_ID, "text", "person"),
      ])
      .run();
    qDb
      .insert(rsvpQuestionOptions)
      .values([
        { id: BEEF, questionId: MEAL, label: "Beef", sortOrder: 0, createdAt: now },
        { id: FISH, questionId: MEAL, label: "Fish", sortOrder: 1, createdAt: now },
        {
          id: GONE,
          questionId: MEAL,
          label: "Lamb",
          sortOrder: 2,
          retiredAt: now,
          createdAt: now,
        },
      ])
      .run();
    const qApp = createApp(qDb, {
      memberStepExcludedWeddings,
      claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
      claimSessionLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
      rsvpLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    });
    const bo = guestNamed(qDb, "Bo");
    const cleo = guestNamed(qDb, "Cleo");
    const ada = guestNamed(qDb, "Ada");
    const sessionFor = async (publicId: string, memberId: string | null) => {
      const claimRes = await qApp.fetch(
        new Request("http://localhost/api/claim", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "cf-connecting-ip": "203.0.113.7",
            Origin: "http://localhost:4321",
          },
          body: JSON.stringify({ publicId }),
        }),
      );
      expect(claimRes.status).toBe(200);
      const cookie = `cire_session=${parseSessionToken(claimRes.headers.get("Set-Cookie"), false)}`;
      if (memberId !== null) await chooseMember(qApp, cookie, memberId);
      return cookie;
    };
    const asked = !memberStepExcludedWeddings?.has(BOOTSTRAP_WEDDING_ID);
    const cookie = await sessionFor("TESTTWO-OAK-BB22", asked ? bo.id : null);
    const sendAs = (sessionCookie: string, rsvpBody: unknown) =>
      qApp.fetch(
        new Request("http://localhost/api/rsvp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:4321",
            "cf-connecting-ip": "203.0.113.7",
            Cookie: sessionCookie,
          },
          body: JSON.stringify(rsvpBody),
        }),
      );
    const send = (rsvpBody: unknown) => sendAs(cookie, rsvpBody);
    const stored = () => ({
      person: qDb.select().from(rsvpAnswers).all(),
      household: qDb.select().from(rsvpHouseholdAnswers).all(),
      replies: qDb.select().from(rsvps).all(),
    });
    const recordOf = (
      guestId: string,
    ): { version?: string | null; source?: string; at: boolean } => {
      const row = stored().replies.find((r) => r.guestId === guestId);
      return {
        version: row?.dietaryConsentVersion,
        source: row?.consentSource,
        at: row?.dietaryConsentAt instanceof Temporal.Instant,
      };
    };
    return { qDb, qApp, bo, cleo, ada, send, sendAs, sessionFor, stored, recordOf };
  };

  const consented = { dietaryConsent: true } as const;
  const reply = (guestId: string, status = "attending", extra: object = consented) => ({
    guestId,
    eventId: RECEPTION_ID,
    status,
    ...extra,
  });
  const meal = (guestId: string, optionId = BEEF, rev = 1) => ({
    questionId: MEAL,
    guestId,
    rev,
    optionId,
  });

  const expectRefused = async (res: Response, status: number, error: string) => {
    expect(res.status).toBe(status);
    expect(((await res.json()) as { error: string }).error).toBe(error);
  };

  const nothingWritten = (stored: {
    person: unknown[];
    household: unknown[];
    replies: unknown[];
  }) => {
    expect(stored.person).toEqual([]);
    expect(stored.household).toEqual([]);
    expect(stored.replies).toEqual([]);
  };

  it("refuses a preview session's answers with 403 and writes nothing", async () => {
    const { qDb, sendAs, sessionFor, stored } = await setUp();
    const { publicId } = await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
        .pipe(Effect.provideService(DbService, qDb)),
    );
    const hostCookie = await sessionFor(publicId, null);
    const hostGuestId = guestNamed(qDb, "Wedding").id;
    const res = await sendAs(hostCookie, {
      rsvps: [reply(hostGuestId)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(hostGuestId), { questionId: BUS, rev: 1, boolValue: true }],
    });
    await expectRefused(res, 403, "Preview sessions cannot submit RSVPs");
    nothingWritten(stored());
  });

  it("refuses answers after the RSVP deadline with 403 rsvp_closed and writes nothing", async () => {
    const { qDb, bo, send, stored } = await setUp();
    qDb
      .update(weddings)
      .set({ rsvpDeadline: "2020-01-01", rsvpDeadlineTimezone: "UTC" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const res = await send({
      rsvps: [reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id)],
    });
    await expectRefused(res, 403, "rsvp_closed");
    nothingWritten(stored());
  });

  it("refuses with 422 answer_invalid, writing nothing, each answer the household may not give", async () => {
    const { bo, cleo, ada, send, stored } = await setUp();
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "answer_invalid" });
    const cases: Array<{ rsvps: unknown[]; answers: unknown[] }> = [
      {
        rsvps: [reply(bo.id)],
        answers: [{ questionId: HENNA, guestId: bo.id, rev: 1, textValue: "hi" }],
      },
      { rsvps: [reply(bo.id, "declined")], answers: [meal(bo.id)] },
      { rsvps: [reply(bo.id, "maybe")], answers: [meal(bo.id)] },
      { rsvps: [reply(bo.id)], answers: [meal(ada.id)] },
      { rsvps: [reply(bo.id)], answers: [meal(cleo.id)] },
      {
        rsvps: [{ ...reply(bo.id), eventId: HINDU_ID }],
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      },
      {
        rsvps: [reply(bo.id, "declined"), reply(cleo.id, "declined")],
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      },
      { rsvps: [reply(bo.id)], answers: [{ questionId: MEAL, rev: 1, optionId: BEEF }] },
      {
        rsvps: [reply(bo.id)],
        answers: [{ questionId: BUS, guestId: bo.id, rev: 1, boolValue: true }],
      },
      {
        rsvps: [reply(bo.id)],
        answers: [{ questionId: MEAL, guestId: bo.id, rev: 1, textValue: "Beef" }],
      },
      {
        rsvps: [reply(bo.id)],
        answers: [{ questionId: SONG, guestId: bo.id, rev: 1, boolValue: true }],
      },
      { rsvps: [reply(bo.id)], answers: [{ questionId: BUS, rev: 1, optionId: BEEF }] },
      { rsvps: [reply(bo.id)], answers: [meal(bo.id, "rqo_nope")] },
      { rsvps: [reply(bo.id)], answers: [{ ...meal(bo.id), questionId: "rq_nope" }] },
    ];
    for (const body of cases) {
      const res = await send({ ...body, consentVersion: GUEST_RSVP_CONSENT.version });
      await expectRefused(res, 422, "answer_invalid");
    }
    nothingWritten(stored());
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "answer_invalid" })) - blocked,
    ).toBe(cases.length);
  });

  it("refuses with 422 answer_invalid the answer already stored for a guest the save declines, keeping it", async () => {
    const { bo, send, stored } = await setUp();
    const body = { consentVersion: GUEST_RSVP_CONSENT.version, answers: [meal(bo.id)] };
    expect((await send({ ...body, rsvps: [reply(bo.id)] })).status).toBe(200);
    const before = stored();
    await expectRefused(
      await send({ ...body, rsvps: [reply(bo.id, "declined")] }),
      422,
      "answer_invalid",
    );
    expect(stored()).toEqual(before);
  });

  it("refuses with 409 question_changed, writing nothing, an answer given to wording that has moved on", async () => {
    const { qDb, bo, send, stored } = await setUp();
    qDb
      .update(rsvpQuestions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestions.id, SONG))
      .run();
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "question_changed" });
    const cases: unknown[][] = [
      [meal(bo.id, GONE)],
      [meal(bo.id, BEEF, 0)],
      [meal(bo.id, BEEF, 2)],
      [{ questionId: SONG, guestId: bo.id, rev: 1, textValue: "Dancing Queen" }],
      [{ questionId: BUS, rev: 0, boolValue: true }],
    ];
    for (const answers of cases) {
      const res = await send({
        rsvps: [reply(bo.id)],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers,
      });
      await expectRefused(res, 409, "question_changed");
    }
    nothingWritten(stored());
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "question_changed" })) - blocked,
    ).toBe(cases.length);
  });

  it("does not refuse a stored choice sent back unchanged once its option or its question has moved on", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const body = {
      rsvps: [reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id), { questionId: BUS, rev: 1, boolValue: true }],
    };
    expect((await send(body)).status).toBe(200);
    const before = stored();
    qDb
      .update(rsvpQuestionOptions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestionOptions.id, BEEF))
      .run();
    qDb.update(rsvpQuestions).set({ rev: 2 }).run();
    expect((await send(body)).status).toBe(200);
    expect(stored().person).toEqual(before.person);
    expect(stored().household).toEqual(before.household);
    await expectRefused(
      await send({ ...body, answers: [{ questionId: BUS, rev: 1, boolValue: false }] }),
      409,
      "question_changed",
    );
    expect(stored().household).toEqual(before.household);
  });

  it("refuses answers on a wedding below gold with 409 question_changed and writes nothing", async () => {
    const { bo, send, stored } = await setUp("ivory");
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "question_changed" });
    const res = await send({
      rsvps: [reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id)],
    });
    await expectRefused(res, 409, "question_changed");
    nothingWritten(stored());
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "question_changed" })) - blocked,
    ).toBe(1);
  });

  it("clears answers on a wedding below gold, and refuses a value beside them with 409 question_changed", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const bus = { questionId: BUS, rev: 1, boolValue: true };
    const song = { questionId: SONG, guestId: bo.id, rev: 1, textValue: "Dancing Queen" };
    const saved = await send({
      rsvps: [reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id), bus, song],
    });
    expect(saved.status).toBe(200);
    setTier(qDb, BOOTSTRAP_WEDDING_ID, "ivory");
    qDb
      .update(rsvpQuestions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestions.id, SONG))
      .run();
    const before = stored();
    const unticked = [reply(bo.id, "attending", {})];
    const clearMeal = { questionId: MEAL, guestId: bo.id, clear: true };
    await expectRefused(
      await send({
        rsvps: [reply(bo.id)],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: [clearMeal, { ...bus, boolValue: false }],
      }),
      409,
      "question_changed",
    );
    expect(stored()).toEqual(before);

    const cleared = await send({
      rsvps: unticked,
      answers: [clearMeal, { questionId: SONG, guestId: bo.id, clear: true }],
    });
    expect(cleared.status).toBe(200);
    expect(stored().person).toEqual([]);
    expect(((await cleared.json()) as { answers?: unknown[] }).answers).toEqual([
      expect.objectContaining({ questionId: BUS, boolValue: true, asked: false, prompt: BUS }),
    ]);
    const last = await send({ rsvps: unticked, answers: [{ questionId: BUS, clear: true }] });
    expect(last.status).toBe(200);
    expect(stored().household).toEqual([]);
    expect(await last.json()).not.toHaveProperty("answers");
  });

  it("refuses with 409 question_changed, and counts, an answer whose question changes during the write", async () => {
    const { qDb, bo, send, stored } = await setUp();
    qDb.run(
      sql`CREATE TRIGGER reworded AFTER INSERT ON rsvps BEGIN UPDATE rsvp_questions SET rev = rev + 1; END`,
    );
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "question_changed" });
    const res = await send({
      rsvps: [reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id)],
    });
    await expectRefused(res, 409, "question_changed");
    expect(stored().person).toEqual([]);
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "question_changed" })) - blocked,
    ).toBe(1);
  });

  it("records consent only where a ticked reply carries an answer or a dietary need, in the wording ticked", async () => {
    const guestRecord = { version: GUEST_RSVP_CONSENT.version, source: "guest", at: true };
    const samRecord = {
      version: PLUS_ONE_RSVP_ATTESTATION.version,
      source: "inviter_attested",
      at: true,
    };
    const none = (source: string) => ({ version: null, source, at: false });
    const attested = {
      dietaryConsent: true,
      dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
      dietaryAttestedName: "Sam",
    };
    const bus = { questionId: BUS, rev: 1, boolValue: false };
    const cases = [
      {
        of: "nothing",
        answers: () => [],
        sam: {},
        expected: [none("guest"), none("inviter_attested")],
      },
      {
        of: "Bo's meal",
        answers: (bo: string) => [meal(bo)],
        sam: {},
        expected: [guestRecord, none("inviter_attested")],
      },
      {
        of: "the household's answer",
        answers: () => [bus],
        sam: {},
        expected: [guestRecord, none("inviter_attested")],
      },
      {
        of: "Sam's meal",
        answers: (_bo: string, sam: string) => [meal(sam)],
        sam: {},
        expected: [none("guest"), samRecord],
      },
      {
        of: "Sam's dietary need",
        answers: () => [],
        sam: { dietary: "Halal" },
        expected: [none("guest"), samRecord],
      },
    ];
    for (const { of, answers, sam, expected } of cases) {
      const { qDb, bo, cleo, send, recordOf } = await setUp();
      const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
      const res = await send({
        rsvps: [
          reply(bo.id),
          reply(cleo.id, "attending", {}),
          reply(samId, "attending", { ...attested, ...sam }),
        ],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: answers(bo.id, samId),
      });
      expect(res.status).toBe(200);
      expect([of, recordOf(bo.id), recordOf(samId)]).toEqual([of, ...expected]);
      expect([of, recordOf(cleo.id)]).toEqual([of, none("guest")]);
    }
  });

  it("replaces the record behind a stored answer only when its own person's box is ticked again in the RSVP wording", async () => {
    const { qDb, bo, send, recordOf } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    const attestedAs = (dietaryAttestedName: string) => ({
      dietaryConsent: true,
      dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
      dietaryAttestedName,
    });
    const saved = await send({
      rsvps: [reply(bo.id), reply(samId, "attending", attestedAs("Sam"))],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id), meal(samId)],
    });
    expect(saved.status).toBe(200);
    qDb
      .update(rsvps)
      .set({
        consentSource: "organiser_attested",
        dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
      })
      .run();
    const organisers = {
      version: ORGANISER_RSVP_ATTESTATION.version,
      source: "organiser_attested",
      at: true,
    };
    const keeping: unknown[] = [
      {
        rsvps: [
          reply(bo.id, "attending", {}),
          reply(samId, "attending", { dietaryAttestedName: "Sam" }),
        ],
        consentVersion: GUEST_RSVP_CONSENT.version,
      },
      {
        rsvps: [
          reply(bo.id),
          reply(samId, "attending", {
            ...attestedAs("Sam"),
            dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
          }),
        ],
      },
    ];
    for (const body of keeping) {
      expect((await send(body)).status).toBe(200);
      expect([recordOf(bo.id), recordOf(samId)]).toEqual([organisers, organisers]);
    }
    await expectRefused(
      await send({ rsvps: [reply(samId, "attending", attestedAs("Alex"))] }),
      409,
      "plus_one_changed",
    );
    expect(recordOf(samId)).toEqual(organisers);
    const ticked = await send({
      rsvps: [reply(bo.id), reply(samId, "attending", attestedAs("Sam"))],
      consentVersion: GUEST_RSVP_CONSENT.version,
    });
    expect(ticked.status).toBe(200);
    expect([recordOf(bo.id), recordOf(samId)]).toEqual([
      { version: GUEST_RSVP_CONSENT.version, source: "guest", at: true },
      { version: PLUS_ONE_RSVP_ATTESTATION.version, source: "inviter_attested", at: true },
    ]);
  });

  it("saves a changed answer over the stored one, and logs it on the guest it is for or the member who sent it", async () => {
    const { qDb, bo, cleo, send, stored } = await setUp();
    const song = (textValue: string) => ({ questionId: SONG, guestId: cleo.id, rev: 1, textValue });
    const bus = (boolValue: boolean) => ({ questionId: BUS, rev: 1, boolValue });
    const body = {
      rsvps: [reply(cleo.id), reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
    };
    const first = await send({ ...body, answers: [meal(cleo.id), song("Waterloo"), bus(true)] });
    expect(first.status).toBe(200);
    const edits: { answers: unknown[]; loggedOn: string[] }[] = [
      { answers: [meal(cleo.id), song("Waterloo"), bus(true)], loggedOn: [] },
      { answers: [meal(cleo.id, FISH)], loggedOn: [cleo.id] },
      { answers: [song("Fernando")], loggedOn: [cleo.id] },
      { answers: [bus(false)], loggedOn: [bo.id] },
    ];
    for (const { answers, loggedOn } of edits) {
      qDb.delete(rsvpChanges).run();
      expect((await send({ ...body, answers })).status).toBe(200);
      const logged = qDb.select().from(rsvpChanges).all();
      expect(logged.map((c) => [c.kind, c.guestId])).toEqual(
        loggedOn.map((guestId) => ["reply_edited", guestId]),
      );
    }
    const person = new Map(stored().person.map((a) => [a.questionId, a]));
    expect(person.get(MEAL)?.optionId).toBe(FISH);
    expect(person.get(SONG)?.textValue).toBe("Fernando");
    expect(stored().household.map((a) => a.boolValue)).toEqual([false]);
  });

  it("logs no edit for clearing an answer nobody gave, and one for clearing an answer that stood", async () => {
    const { qDb, bo, cleo, send, stored } = await setUp();
    const body = {
      rsvps: [reply(cleo.id), reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
    };
    expect((await send({ ...body, answers: [meal(cleo.id)] })).status).toBe(200);
    const clears: { answer: object; loggedOn: string[] }[] = [
      { answer: { questionId: SONG, guestId: cleo.id }, loggedOn: [] },
      { answer: { questionId: BUS }, loggedOn: [] },
      { answer: { questionId: MEAL, guestId: cleo.id }, loggedOn: [cleo.id] },
    ];
    for (const { answer, loggedOn } of clears) {
      qDb.delete(rsvpChanges).run();
      const res = await send({ ...body, answers: [{ ...answer, clear: true }] });
      expect(res.status).toBe(200);
      const logged = qDb.select().from(rsvpChanges).all();
      expect(logged.map((c) => [c.kind, c.guestId])).toEqual(
        loggedOn.map((guestId) => ["reply_edited", guestId]),
      );
    }
    expect(stored().person).toEqual([]);
  });

  it("labels every answer the household's on a wedding whose guests never say who is replying", async () => {
    const { bo, send, stored } = await setUp("gold", new Set([BOOTSTRAP_WEDDING_ID]));
    const res = await send({
      rsvps: [reply(bo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id), { questionId: BUS, rev: 1, boolValue: true }],
    });
    expect(res.status).toBe(200);
    expect(stored().replies.map((r) => r.submittedByGuestId)).toEqual([null]);
    expect(stored().household.map((a) => a.answeredBy)).toEqual(["household"]);
    expect(stored().person.map((a) => a.answeredBy)).toEqual(["household"]);
  });

  it("takes a household answer from a member who declines while another is stored as attending", async () => {
    const { bo, cleo, send, stored } = await setUp();
    expect((await send({ rsvps: [reply(cleo.id)] })).status).toBe(200);
    const res = await send({
      rsvps: [reply(bo.id, "declined")],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [{ questionId: BUS, rev: 1, boolValue: true }],
    });
    expect(res.status).toBe(200);
    expect(stored().household.map((a) => a.boolValue)).toEqual([true]);
  });

  it("clears the answers named and no one else's, and returns what is left", async () => {
    const { qDb, bo, cleo, ada, send, stored } = await setUp();
    const song = { questionId: SONG, guestId: bo.id, rev: 1, textValue: "Waterloo" };
    const body = {
      rsvps: [reply(bo.id), reply(cleo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
    };
    const bus = { questionId: BUS, rev: 1, boolValue: false };
    const saved = await send({ ...body, answers: [meal(bo.id), meal(cleo.id, FISH), song, bus] });
    expect(saved.status).toBe(200);
    const now = Temporal.Now.instant();
    qDb
      .insert(guestEvents)
      .values({ guestId: ada.id, eventId: RECEPTION_ID })
      .onConflictDoNothing()
      .run();
    qDb
      .insert(rsvpAnswers)
      .values({
        questionId: MEAL,
        eventId: RECEPTION_ID,
        guestId: ada.id,
        optionId: BEEF,
        answeredBy: "guest",
        updatedAt: now,
      })
      .run();
    qDb
      .insert(rsvpHouseholdAnswers)
      .values({
        questionId: BUS,
        eventId: RECEPTION_ID,
        familyId: ada.familyId,
        boolValue: true,
        answeredBy: "household",
        updatedAt: now,
      })
      .run();

    const cleared = await send({
      ...body,
      answers: [{ questionId: MEAL, guestId: bo.id, clear: true }],
    });
    expect(cleared.status).toBe(200);
    const { answers } = (await cleared.json()) as {
      answers: { questionId: string; guestId: string | null; boolValue: boolean | null }[];
    };
    const left = answers
      .map((a) => `${a.questionId} ${a.guestId} ${a.boolValue}`)
      .toSorted((a, b) => a.localeCompare(b));
    expect(left).toEqual(
      [`${BUS} null false`, `${MEAL} ${cleo.id} null`, `${SONG} ${bo.id} null`].toSorted((a, b) =>
        a.localeCompare(b),
      ),
    );
    expect(stored().household).toHaveLength(2);

    expect((await send({ ...body, answers: [{ questionId: BUS, clear: true }] })).status).toBe(200);
    expect(stored().household.map((a) => a.familyId)).toEqual([ada.familyId]);
    expect(
      stored()
        .person.map((a) => `${a.questionId} ${a.guestId}`)
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(
      [`${MEAL} ${ada.id}`, `${MEAL} ${cleo.id}`, `${SONG} ${bo.id}`].toSorted((a, b) =>
        a.localeCompare(b),
      ),
    );
  });

  it("clears an answer with no box ticked, and drops the consent behind the last one", async () => {
    const { bo, send, stored, recordOf } = await setUp();
    const consentVersion = GUEST_RSVP_CONSENT.version;
    const bus = { questionId: BUS, rev: 1, boolValue: true };
    const saved = await send({
      rsvps: [reply(bo.id)],
      consentVersion,
      answers: [meal(bo.id), bus],
    });
    expect(saved.status).toBe(200);
    const unticked = [reply(bo.id, "attending", {})];
    const clears = [
      { answer: { questionId: MEAL, guestId: bo.id, clear: true }, version: consentVersion },
      { answer: { questionId: BUS, clear: true }, version: null },
    ];
    for (const { answer, version } of clears) {
      expect((await send({ rsvps: unticked, answers: [answer] })).status).toBe(200);
      expect(recordOf(bo.id).version).toBe(version);
    }
    expect([...stored().person, ...stored().household]).toEqual([]);
  });

  it("counts each answer it saves by kind and writer, and no unchanged answer or clear", async () => {
    const { bo, cleo, send, stored } = await setUp();
    const counts = () =>
      Promise.all(
        [
          { kind: "meal", writer: "guest" },
          { kind: "meal", writer: "household" },
          { kind: "yes_no", writer: "household" },
          { kind: "yes_no", writer: "guest" },
        ].map((attrs) => counterValue(CIRE_METRICS.rsvpAnswerSaved, attrs)),
      );
    const since = async (before: number[]) => (await counts()).map((n, i) => n - before[i]!);
    const body = {
      rsvps: [reply(bo.id), reply(cleo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
    };
    const answers = [meal(bo.id), meal(cleo.id), { questionId: BUS, rev: 1, boolValue: true }];
    const atStart = await counts();
    expect((await send({ ...body, answers })).status).toBe(200);
    expect(await since(atStart)).toEqual([1, 1, 1, 0]);
    const writers = new Map(stored().person.map((a) => [a.guestId, a.answeredBy]));
    expect([writers.get(bo.id), writers.get(cleo.id)]).toEqual(["guest", "household"]);

    const afterSave = await counts();
    expect((await send({ ...body, answers })).status).toBe(200);
    expect((await send({ ...body, answers: [{ questionId: BUS, clear: true }] })).status).toBe(200);
    expect(await since(afterSave)).toEqual([0, 0, 0, 0]);
  });

  it("refuses answers without consent to the RSVP wording with 422 consent_required and writes nothing", async () => {
    const { qDb, bo, cleo, send, stored } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "consent_required" });
    const attested = {
      dietaryConsent: true,
      dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
      dietaryAttestedName: "Sam",
    };
    const cases: unknown[] = [
      {
        rsvps: [reply(bo.id, "attending", {})],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: [meal(bo.id)],
      },
      { rsvps: [reply(bo.id)], answers: [meal(bo.id)] },
      {
        rsvps: [reply(bo.id)],
        consentVersion: GUEST_DIETARY_CONSENT.version,
        answers: [meal(bo.id)],
      },
      {
        rsvps: [reply(bo.id, "attending", {}), reply(cleo.id, "attending", {})],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      },
      {
        rsvps: [
          reply(samId, "attending", {
            ...attested,
            dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
          }),
        ],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: [meal(samId)],
      },
      {
        rsvps: [reply(bo.id, "attending", {}), { ...reply(bo.id), eventId: HINDU_ID }],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      },
      {
        rsvps: [reply(bo.id, "attending", {}), reply(samId, "attending", attested)],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      },
    ];
    for (const body of cases) {
      await expectRefused(await send(body), 422, "consent_required");
    }
    nothingWritten(stored());
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "consent_required" })) - blocked,
    ).toBe(cases.length);
  });

  const organisersRecord = (plusOne: boolean) => ({
    consentSource: "organiser_attested" as const,
    dietaryConsentVersion: plusOne
      ? ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version
      : ORGANISER_RSVP_ATTESTATION.version,
    dietaryConsentAt: Temporal.Instant.from("2026-12-01T10:00:00Z"),
  });
  const ticks = { dietary: "Halal", dietaryConsent: true };
  const samTicks = {
    ...ticks,
    dietaryAttestation: PLUS_ONE_DIETARY_ATTESTATION.version,
    dietaryAttestedName: "Sam",
  };

  it("takes dietary needs ticked under the dietary-only copy over an answer on the household's own record, and refuses them over the organiser's, writing nothing", async () => {
    const { qDb, bo, cleo, send, stored, recordOf } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    const saved = await send({
      rsvps: [
        reply(bo.id),
        reply(samId, "attending", {
          dietaryConsent: true,
          dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
          dietaryAttestedName: "Sam",
        }),
      ],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id), meal(samId)],
    });
    expect(saved.status).toBe(200);
    const own = await send({
      rsvps: [reply(bo.id, "attending", ticks), reply(samId, "attending", samTicks)],
    });
    expect(own.status).toBe(200);
    expect([recordOf(bo.id), recordOf(samId)]).toEqual([
      { version: GUEST_RSVP_CONSENT.version, source: "guest", at: true },
      { version: PLUS_ONE_RSVP_ATTESTATION.version, source: "inviter_attested", at: true },
    ]);
    for (const id of [bo.id, samId]) {
      qDb
        .update(rsvps)
        .set(organisersRecord(id === samId))
        .where(eq(rsvps.guestId, id))
        .run();
    }
    const before = stored();
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "consent_outdated" });
    const beside = reply(cleo.id, "attending", {});
    await expectRefused(
      await send({ rsvps: [beside, reply(bo.id, "attending", ticks)] }),
      422,
      "dietary_consent_outdated",
    );
    await expectRefused(
      await send({ rsvps: [beside, reply(samId, "attending", samTicks)] }),
      422,
      "plus_one_dietary_unavailable",
    );
    expect(stored()).toEqual(before);
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "consent_outdated" })) - blocked,
    ).toBe(2);

    const reloaded = await send({
      rsvps: [reply(bo.id, "attending", ticks)],
      consentVersion: GUEST_RSVP_CONSENT.version,
    });
    expect(reloaded.status).toBe(200);
    expect(recordOf(bo.id)).toMatchObject({ version: GUEST_RSVP_CONSENT.version, source: "guest" });
  });

  it("refuses those dietary needs inside the write when the organiser's record lands after the read", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const body = { rsvps: [reply(bo.id)], consentVersion: GUEST_RSVP_CONSENT.version };
    expect((await send({ ...body, answers: [meal(bo.id)] })).status).toBe(200);
    beforeStatement(qDb, /^insert into "rsvps"/, () => {
      qDb.update(rsvps).set(organisersRecord(false)).run();
    });
    await expectRefused(
      await send({ rsvps: [reply(bo.id, "attending", ticks)] }),
      422,
      "dietary_consent_outdated",
    );
    expect(stored().replies).toEqual([
      expect.objectContaining({ dietary: "", ...organisersRecord(false) }),
    ]);
  });

  it("takes dietary needs under the dietary-only copy over the organiser's record while the reply holds no answer", async () => {
    const { qDb, bo, send, recordOf } = await setUp();
    expect((await send({ rsvps: [reply(bo.id)] })).status).toBe(200);
    qDb.update(rsvps).set(organisersRecord(false)).run();
    expect((await send({ rsvps: [reply(bo.id, "attending", ticks)] })).status).toBe(200);
    expect(recordOf(bo.id)).toEqual({
      version: GUEST_DIETARY_CONSENT.version,
      source: "guest",
      at: true,
    });
  });

  it("drops the record behind a cleared household answer from every member's reply, and keeps one that stands for a dietary need", async () => {
    const { bo, cleo, send, recordOf } = await setUp();
    const consentVersion = GUEST_RSVP_CONSENT.version;
    for (const dietary of ["", "Halal"]) {
      const saved = await send({
        rsvps: [reply(bo.id), reply(cleo.id, "attending", { ...consented, dietary })],
        consentVersion,
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      });
      expect(saved.status).toBe(200);
      expect(recordOf(cleo.id).version).toBe(consentVersion);
      const cleared = await send({
        rsvps: [reply(bo.id, "attending", {})],
        answers: [{ questionId: BUS, clear: true }],
      });
      expect(cleared.status).toBe(200);
      expect(recordOf(bo.id).version).toBeNull();
      expect(recordOf(cleo.id)).toMatchObject(
        dietary === "" ? { version: null, at: false } : { version: consentVersion, at: true },
      );
    }
  });

  it("refuses to clear a plus-one's answer under a name they no longer have with 409, keeping it", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    const attested = (dietaryAttestedName: string) => ({
      dietaryConsent: true,
      dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
      dietaryAttestedName,
    });
    const saved = await send({
      rsvps: [reply(samId, "attending", attested("Sam"))],
      answers: [meal(samId)],
    });
    expect(saved.status).toBe(200);
    const before = stored();
    const clear = (name: object) =>
      send({
        rsvps: [reply(samId, "attending", name)],
        answers: [{ questionId: MEAL, guestId: samId, clear: true }],
      });
    for (const name of [{ dietaryAttestedName: "Alex" }, {}]) {
      await expectRefused(await clear(name), 409, "plus_one_changed");
      expect(stored()).toEqual(before);
    }
    expect((await clear({ dietaryAttestedName: "Sam" })).status).toBe(200);
    expect(stored().person).toEqual([]);
    expect((await clear({})).status).toBe(200);
  });

  it("refuses a plus-one's answers attested for a name they no longer have with 409, writing nothing", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    const res = await send({
      rsvps: [
        reply(samId, "attending", {
          dietaryConsent: true,
          dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
          dietaryAttestedName: "Alex",
        }),
      ],
      answers: [meal(samId)],
    });
    await expectRefused(res, 409, "plus_one_changed");
    nothingWritten(stored());
  });

  it("400s a part left alone that no reply can hold, writing nothing", async () => {
    const { bo, send, stored } = await setUp();
    for (const unchanged of [{ status: "perhaps" }, { dietary: 1 }, { dietaryPresets: ["soup"] }]) {
      expect((await send({ rsvps: [{ ...reply(bo.id), unchanged }] })).status).toBe(400);
    }
    nothingWritten(stored());
  });

  it("400s an over-long text answer, a body of too many answers, and an answer of two values, writing nothing", async () => {
    const { bo, send, stored } = await setUp();
    const song = (textValue: string) => ({ questionId: SONG, guestId: bo.id, rev: 1, textValue });
    const bodies: unknown[] = [
      { answers: [song("x".repeat(MAX_TEXT_ANSWER_CHARS + 1))] },
      { answers: Array.from({ length: MAX_ANSWERS_PER_SUBMIT + 1 }, () => song("hi")) },
      { answers: [{ ...meal(bo.id), textValue: "Beef" }] },
      { answers: [{ ...meal(bo.id), clear: true }] },
      { answers: [{ questionId: MEAL, guestId: bo.id, optionId: BEEF }] },
      { answers: [{ questionId: MEAL, guestId: bo.id, rev: 1 }] },
      { answers: [song("   ")] },
      { answers: [song("line\nbreak")] },
      { answers: [song("\u200D\uFE0F")] },
      { answers: [{ questionId: SONG, guestId: bo.id, rev: 1, clear: false }] },
    ];
    for (const body of bodies) {
      const res = await send({
        rsvps: [reply(bo.id)],
        consentVersion: GUEST_RSVP_CONSENT.version,
        ...(body as object),
      });
      expect(res.status).toBe(400);
    }
    nothingWritten(stored());
  });

  it("takes a text answer and a list of answers each as long as the form allows", async () => {
    const { bo, send, stored } = await setUp();
    const song = (textValue: string) => ({ questionId: SONG, guestId: bo.id, rev: 1, textValue });
    const longest = "x".repeat(MAX_TEXT_ANSWER_CHARS);
    for (const answers of [
      [song(longest)],
      Array.from({ length: MAX_ANSWERS_PER_SUBMIT }, () => song("hi")),
    ]) {
      const res = await send({
        rsvps: [reply(bo.id)],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers,
      });
      expect(res.status).toBe(200);
      expect(stored().person.map((a) => a.textValue)).toEqual([answers[0]!.textValue]);
    }
  });

  it("keeps the last of two entries for one answer, a clear or a choice", async () => {
    const { bo, send, stored } = await setUp();
    const clear = { questionId: MEAL, guestId: bo.id, clear: true };
    const save = async (answers: object[]) => {
      const res = await send({
        rsvps: [reply(bo.id)],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers,
      });
      expect(res.status).toBe(200);
      return stored().person.map((a) => a.optionId);
    };
    expect(await save([meal(bo.id), clear])).toEqual([]);
    expect(await save([clear, meal(bo.id)])).toEqual([BEEF]);
    expect(await save([meal(bo.id, FISH), clear])).toEqual([]);
  });

  it("400s too_many_answers when a save's answers cannot commit in one D1 batch, writing nothing, and takes one that just fits", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const now = Temporal.Now.instant();
    const eventIds = Array.from({ length: 50 }, (_, i) => `evt_many_${i}`);
    for (const [i, id] of eventIds.entries()) {
      qDb
        .insert(events)
        .values({
          id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: `many-${i}`,
          name: `Many ${i}`,
          description: "",
          startAt: "",
          endAt: "",
          timezone: "",
          sortOrder: 40 + i,
        })
        .run();
      qDb.insert(guestEvents).values({ guestId: bo.id, eventId: id }).run();
      qDb
        .insert(rsvpQuestions)
        .values({
          id: `rq_many_${i}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: id,
          kind: "yes_no",
          scope: "person",
          prompt: "Coming by bus?",
          rev: 1,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "too_many_answers" });
    const answering = (n: number) =>
      send({
        rsvps: eventIds.slice(0, n).map((eventId) => Object.assign(reply(bo.id), { eventId })),
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: eventIds.slice(0, n).map((_, i) => ({
          questionId: `rq_many_${i}`,
          guestId: bo.id,
          rev: 1,
          boolValue: true,
        })),
      });
    await expectRefused(await answering(50), 400, "too_many_answers");
    nothingWritten(stored());
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "too_many_answers" })) - blocked,
    ).toBe(1);
    expect((await answering(49)).status).toBe(200);
    expect(stored().person).toHaveLength(49);
  });

  type StoredStatus = "attending" | "declined" | "maybe";
  const covering = {
    dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
    dietaryConsentAt: Temporal.Instant.from("2026-12-01T10:00:00Z"),
    consentSource: "guest",
  } as const;
  const coveringSam = {
    ...covering,
    dietaryConsentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
    consentSource: "inviter_attested",
  } as const;
  const storeReply = (
    qDb: TestDb,
    guestId: string,
    status: StoredStatus,
    set: Partial<typeof rsvps.$inferInsert> = {},
  ) =>
    qDb
      .insert(rsvps)
      .values({
        id: `rsvp_${guestId}`,
        guestId,
        eventId: RECEPTION_ID,
        status,
        createdAt: Temporal.Instant.from("2026-12-01T10:00:00Z"),
        ...set,
      })
      .run();
  const storeMeal = (qDb: TestDb, guestId: string) =>
    qDb
      .insert(rsvpAnswers)
      .values({
        questionId: MEAL,
        eventId: RECEPTION_ID,
        guestId,
        optionId: BEEF,
        answeredBy: "household",
        updatedAt: Temporal.Now.instant(),
      })
      .run();
  const storeBus = (qDb: TestDb, familyId: string) =>
    qDb
      .insert(rsvpHouseholdAnswers)
      .values({
        questionId: BUS,
        eventId: RECEPTION_ID,
        familyId,
        boolValue: true,
        answeredBy: "household",
        updatedAt: Temporal.Now.instant(),
      })
      .run();

  it("a no removes that guest's answers at that event and no one else's, and counts once as the status change it is", async () => {
    const { qDb, bo, cleo, send, stored } = await setUp();
    qDb.insert(guestEvents).values({ guestId: bo.id, eventId: MEHENDI_ID }).run();
    const song = (guestId: string) => ({
      questionId: SONG,
      guestId,
      rev: 1,
      textValue: "Waterloo",
    });
    const saved = await send({
      rsvps: [
        reply(bo.id),
        reply(cleo.id),
        { ...reply(bo.id), eventId: MEHENDI_ID },
        { ...reply(bo.id), eventId: HINDU_ID },
      ],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [
        meal(bo.id),
        song(bo.id),
        meal(cleo.id),
        { ...song(bo.id), questionId: HENNA },
        { questionId: BUS, rev: 1, boolValue: true },
      ],
    });
    expect(saved.status).toBe(200);
    qDb.delete(rsvpChanges).run();

    const res = await send({ rsvps: [reply(bo.id, "declined", {})] });
    expect(res.status).toBe(200);
    const left = (rows: { questionId: string; guestId?: string | null }[]) =>
      rows.map((a) => `${a.questionId} ${a.guestId ?? null}`).toSorted();
    const kept = [`${HENNA} ${bo.id}`, `${MEAL} ${cleo.id}`].toSorted();
    expect(left(stored().person)).toEqual(kept);
    expect(stored().household).toHaveLength(1);
    const { answers } = (await res.json()) as {
      answers: { questionId: string; guestId: string | null }[];
    };
    expect(left(answers)).toEqual([...kept, `${BUS} null`].toSorted());
    expect(
      qDb
        .select()
        .from(rsvpChanges)
        .all()
        .map((c) => [c.kind, c.guestId, c.eventId]),
    ).toEqual([["reply_edited", bo.id, RECEPTION_ID]]);
  });

  it("a no leaves no consent record with nothing under it, and keeps one the household's answer still stands on", async () => {
    const { bo, cleo, send, stored, recordOf } = await setUp();
    const guestRecord = { version: GUEST_RSVP_CONSENT.version, source: "guest", at: true };
    const none = { version: null, source: "guest", at: false };
    const saved = await send({
      rsvps: [reply(bo.id), reply(cleo.id)],
      consentVersion: GUEST_RSVP_CONSENT.version,
      answers: [meal(bo.id), meal(cleo.id), { questionId: BUS, rev: 1, boolValue: true }],
    });
    expect(saved.status).toBe(200);

    expect((await send({ rsvps: [reply(bo.id, "declined", {})] })).status).toBe(200);
    expect(stored().household).toHaveLength(1);
    expect([recordOf(bo.id), recordOf(cleo.id)]).toEqual([guestRecord, guestRecord]);

    expect((await send({ rsvps: [reply(cleo.id, "declined", {})] })).status).toBe(200);
    expect([...stored().person, ...stored().household]).toEqual([]);
    expect([recordOf(bo.id), recordOf(cleo.id)]).toEqual([none, none]);
  });

  it("the household's answers go once every member invited has said no and no plus-one is coming, counting this save's own replies, and not before", async () => {
    const no = (guestId: string) => reply(guestId, "declined", {});
    const cases: {
      of: string;
      cleo?: StoredStatus;
      sam?: StoredStatus | "unanswered";
      also?: (ids: { cleo: string; sam: string }) => unknown[];
      kept: boolean;
    }[] = [
      { of: "Cleo is coming", cleo: "attending", kept: true },
      { of: "Cleo is undecided", cleo: "maybe", kept: true },
      { of: "Cleo has not answered", kept: true },
      { of: "Cleo has said no", cleo: "declined", kept: false },
      { of: "Cleo says no here", cleo: "attending", also: ({ cleo }) => [no(cleo)], kept: false },
      { of: "Cleo says no here first", also: ({ cleo }) => [no(cleo)], kept: false },
      {
        of: "Cleo turns a no into a yes here",
        cleo: "declined",
        also: ({ cleo }) => [reply(cleo, "attending", {})],
        kept: true,
      },
      { of: "the plus-one is coming", cleo: "declined", sam: "attending", kept: true },
      { of: "the plus-one is undecided", cleo: "declined", sam: "maybe", kept: false },
      { of: "the plus-one has not answered", cleo: "declined", sam: "unanswered", kept: false },
      { of: "the plus-one has said no", cleo: "declined", sam: "declined", kept: false },
      {
        of: "the plus-one says yes here",
        cleo: "declined",
        sam: "unanswered",
        also: ({ sam }) => [reply(sam, "attending", {})],
        kept: true,
      },
      {
        of: "the plus-one says no here",
        cleo: "declined",
        sam: "attending",
        also: ({ sam }) => [reply(sam, "declined", { dietaryAttestedName: "Sam" })],
        kept: false,
      },
    ];
    for (const { of, cleo: cleoStatus, sam, also, kept } of cases) {
      const { qDb, bo, cleo, ada, send, stored } = await setUp();
      const samId = sam === undefined ? "nobody" : seedPlusOne(qDb, bo.id, { firstName: "Sam" });
      storeReply(qDb, bo.id, "attending", covering);
      if (cleoStatus !== undefined) storeReply(qDb, cleo.id, cleoStatus, covering);
      if (sam !== undefined && sam !== "unanswered") storeReply(qDb, samId, sam);
      for (const familyId of [bo.familyId, ada.familyId]) storeBus(qDb, familyId);
      const res = await send({
        rsvps: [no(bo.id), ...(also?.({ cleo: cleo.id, sam: samId }) ?? [])],
      });
      expect([of, res.status]).toEqual([of, 200]);
      const families = stored()
        .household.map((a) => a.familyId)
        .toSorted();
      expect([of, families]).toEqual([
        of,
        kept ? [bo.familyId, ada.familyId].toSorted() : [ada.familyId],
      ]);
    }
  });

  it("a no sent with a dietary need goes through over any record, and sent again logs no change", async () => {
    const { qDb, bo, cleo, send, recordOf } = await setUp();
    storeReply(qDb, cleo.id, "attending", covering);
    storeReply(qDb, bo.id, "attending", {
      ...covering,
      dietary: "Halal",
      dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
      consentSource: "organiser_attested",
    });
    storeMeal(qDb, bo.id);
    const no = { ...reply(bo.id, "declined", {}), dietary: "Halal", dietaryConsent: true };
    expect((await send({ rsvps: [no] })).status).toBe(200);
    expect(recordOf(bo.id)).toEqual({ version: null, source: "guest", at: false });
    expect(qDb.select().from(rsvpChanges).all()).toHaveLength(1);
    expect((await send({ rsvps: [no] })).status).toBe(200);
    expect(qDb.select().from(rsvpChanges).all()).toHaveLength(1);
  });

  it("a no leaves a record only where it covers an answer still held, on the reply sent and on any no of the household", async () => {
    const dietaryOnly = { ...covering, dietaryConsentVersion: GUEST_DIETARY_CONSENT.version };
    const hosts = {
      ...covering,
      dietaryConsentVersion: ORGANISER_DIETARY_ATTESTATION.version,
      consentSource: "organiser_attested",
    } as const;
    for (const [record, kept] of [
      [covering, true],
      [dietaryOnly, false],
      [hosts, false],
    ] as const) {
      const { qDb, bo, cleo, ada, send, stored, recordOf } = await setUp();
      const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
      const aloneId = seedPlusOne(qDb, cleo.id, { firstName: "Al" });
      storeReply(qDb, bo.id, "declined", record);
      storeReply(qDb, samId, "declined", coveringSam);
      storeReply(qDb, cleo.id, "attending", record);
      storeReply(qDb, aloneId, "attending");
      storeBus(qDb, bo.familyId);
      storeBus(qDb, ada.familyId);
      expect((await send({ rsvps: [reply(cleo.id, "declined", {})] })).status).toBe(200);
      expect(stored().household).toHaveLength(2);
      expect([recordOf(bo.id).at, recordOf(cleo.id).at]).toEqual([kept, kept]);
      expect(recordOf(cleo.id).source).toBe("guest");
      expect(recordOf(samId).at).toBe(false);
    }
  });

  it("a plus-one's no takes the household's answers when they were the last one coming", async () => {
    const { qDb, bo, cleo, send, stored, recordOf } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    for (const id of [bo.id, cleo.id]) storeReply(qDb, id, "declined", covering);
    storeReply(qDb, samId, "attending", coveringSam);
    storeMeal(qDb, samId);
    storeBus(qDb, bo.familyId);
    const res = await send({
      rsvps: [reply(samId, "declined", { dietaryAttestedName: "Sam" })],
    });
    expect(res.status).toBe(200);
    expect([...stored().person, ...stored().household]).toEqual([]);
    for (const id of [bo.id, cleo.id, samId]) expect(recordOf(id).version).toBeNull();
  });

  it("a no written over an organiser's record names the household as the reply's writer", async () => {
    const { qDb, bo, cleo, send, recordOf } = await setUp();
    storeReply(qDb, cleo.id, "declined");
    storeReply(qDb, bo.id, "attending", {
      ...covering,
      dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
      consentSource: "organiser_attested",
    });
    storeMeal(qDb, bo.id);
    storeBus(qDb, bo.familyId);
    expect((await send({ rsvps: [reply(bo.id, "declined", {})] })).status).toBe(200);
    expect(recordOf(bo.id)).toEqual({ version: null, source: "guest", at: false });
  });

  it("a save with no no runs the statements it ran before, none of them a delete, and a no runs three more", async () => {
    const { qDb, bo, cleo, send } = await setUp();
    const recorded = recordStatements(qDb);
    const statements = async (body: object) => {
      recorded.length = 0;
      const res = await send({ consentVersion: GUEST_RSVP_CONSENT.version, ...body });
      expect(res.status).toBe(200);
      return {
        all: recorded.length,
        deletes: recorded.filter((r) => /^delete/i.test(r.sql)).length,
      };
    };
    const bus = { questionId: BUS, rev: 1, boolValue: true };
    expect(await statements({ rsvps: [reply(bo.id)] })).toEqual({ all: 6, deletes: 0 });
    expect(await statements({ rsvps: [reply(bo.id)], answers: [meal(bo.id), bus] })).toEqual({
      all: 8,
      deletes: 0,
    });
    expect(await statements({ rsvps: [reply(bo.id), reply(cleo.id, "maybe")] })).toEqual({
      all: 7,
      deletes: 0,
    });
    expect(await statements({ rsvps: [reply(bo.id, "declined", {})] })).toEqual({
      all: 9,
      deletes: 2,
    });
    expect(
      await statements({
        rsvps: [
          reply(bo.id, "declined", {}),
          reply(cleo.id, "declined", {}),
          { ...reply(bo.id, "declined", {}), eventId: HINDU_ID },
        ],
      }),
    ).toEqual({ all: 11, deletes: 2 });
    expect(
      await statements({
        rsvps: [reply(bo.id), reply(cleo.id, "declined", {})],
        answers: [meal(bo.id, FISH)],
      }),
    ).toEqual({ all: 11, deletes: 2 });
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    expect(
      await statements({
        rsvps: [
          reply(bo.id, "declined", {}),
          reply(cleo.id, "declined", {}),
          reply(samId, "declined", { dietaryAttestedName: "Sam" }),
        ],
      }),
    ).toEqual({ all: 11, deletes: 2 });
  });

  it("splits the noes one batch cannot hold, settling their event with the last of them only", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    const ids = Array.from({ length: 47 }, (_, i) => `guest_many_${i}`);
    const noes = ids.map((id) => reply(id, "declined", {}));
    const samNo = reply(samId, "declined", { dietaryAttestedName: "Sam" });
    const now = Temporal.Now.instant();
    const invited = { familyId: bo.familyId, lastName: "Many", createdAt: now, updatedAt: now };
    qDb
      .insert(guests)
      .values(ids.map((id) => Object.assign({ id, firstName: id }, invited)))
      .run();
    qDb
      .insert(guestEvents)
      .values(ids.map((guestId) => ({ guestId, eventId: RECEPTION_ID })))
      .run();
    const recorded = recordStatements(qDb);
    const settling = ['delete from "rsvp_household_answers"', 'update "rsvps"'];
    const person = 'delete from "rsvp_answers"';
    for (const { sent, around } of [
      { sent: noes, around: [person, ...settling] },
      { sent: [...noes, samNo], around: [person, person, ...settling] },
    ]) {
      recorded.length = 0;
      expect((await send({ rsvps: sent })).status).toBe(200);
      const ran = recorded.map((r) => /^(?:delete from|update) "rsvp\w*"/.exec(r.sql)?.[0]);
      expect(ran.filter((text) => text !== undefined)).toEqual(around);
    }
    expect(stored().replies).toHaveLength(48);
  });

  it("refuses a plus-one's no under a name they no longer have, or under none while they hold answers, with 409, deleting nothing", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Alex", lastName: "Lee" });
    storeReply(qDb, samId, "attending", coveringSam);
    storeMeal(qDb, samId);
    const before = stored();
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" });
    const no = (name: object) => send({ rsvps: [reply(samId, "declined", name)] });
    for (const name of [{ dietaryAttestedName: "Sam Lee" }, {}]) {
      await expectRefused(await no(name), 409, "plus_one_changed");
      expect(stored()).toEqual(before);
    }
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "plus_one_dietary" })) - blocked,
    ).toBe(2);

    expect((await no({ dietaryAttestedName: " Alex Lee " })).status).toBe(200);
    expect(stored().person).toEqual([]);
    await expectRefused(await no({ dietaryAttestedName: "Sam Lee" }), 409, "plus_one_changed");
    expect((await no({})).status).toBe(200);
  });

  it("holds a plus-one's plain yes to the name it was sent under, and refuses it under none over what they hold, keeping all of it", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Alex", lastName: "Lee" });
    const yes = (name: object) => send({ rsvps: [reply(samId, "attending", name)] });
    expect((await yes({})).status).toBe(200);
    const held = [
      () => storeReply(qDb, samId, "attending", { ...coveringSam, dietary: "Coeliac" }),
      () => storeReply(qDb, samId, "attending", { ...coveringSam, dietaryPresets: "gluten" }),
      () => {
        storeReply(qDb, samId, "attending", coveringSam);
        storeMeal(qDb, samId);
      },
    ];
    for (const hold of held) {
      qDb.delete(rsvps).run();
      qDb.delete(rsvpAnswers).run();
      hold();
      const before = stored();
      for (const name of [{ dietaryAttestedName: "Sam Lee" }, {}]) {
        await expectRefused(await yes(name), 409, "plus_one_changed");
        expect(stored()).toEqual(before);
      }
    }
    expect((await yes({ dietaryAttestedName: "Alex Lee" })).status).toBe(200);
  });

  it("refuses with 409 reply_changed, writing nothing, a reply a part of which the page left alone and somebody has changed", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const onFile = { ...covering, dietary: "No garlic", dietaryPresets: "nuts,other" };
    const left = {
      status: "attending",
      dietary: "No garlic",
      dietaryPresets: ["other", "nuts"],
    } as const;
    const yes = (unchanged: object) =>
      send({
        rsvps: [
          {
            ...reply(bo.id),
            dietary: "No garlic",
            dietaryPresets: ["nuts", "other"],
            unchanged,
          },
        ],
        consentVersion: GUEST_RSVP_CONSENT.version,
      });
    const blocked = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "reply_changed" });
    await expectRefused(await yes({ status: "attending" }), 409, "reply_changed");
    await expectRefused(await yes({ dietary: "No garlic" }), 409, "reply_changed");
    nothingWritten(stored());
    expect((await yes({ dietary: "", dietaryPresets: [] })).status).toBe(200);

    qDb.delete(rsvps).run();
    storeReply(qDb, bo.id, "attending", onFile);
    const before = stored();
    const moved = [{ status: "declined" }, { dietary: "" }, { dietaryPresets: ["nuts"] }];
    for (const part of moved) {
      await expectRefused(await yes({ ...left, ...part }), 409, "reply_changed");
      await expectRefused(await yes(part), 409, "reply_changed");
      expect(stored()).toEqual(before);
    }
    expect(
      (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "reply_changed" })) - blocked,
    ).toBe(8);
    expect((await yes(left)).status).toBe(200);
    expect((await yes({})).status).toBe(200);
  });

  it("refuses the same inside the write when the change lands after the read, and only over a part left alone", async () => {
    const changes = [
      [{ status: "declined" }, { status: "attending" }],
      [{ dietary: "Coeliac" }, { dietary: "" }],
      [{ dietaryPresets: "gluten" }, { dietaryPresets: [] }],
    ] as const;
    for (const [change, part] of changes) {
      for (const unchanged of [part, {}]) {
        const { qDb, bo, send, stored } = await setUp();
        storeReply(qDb, bo.id, "attending", covering);
        beforeStatement(qDb, /^insert into "rsvps"/, () => {
          qDb.update(rsvps).set(change).where(eq(rsvps.guestId, bo.id)).run();
        });
        const before = await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "reply_changed" });
        const res = await send({
          rsvps: [{ ...reply(bo.id), unchanged }],
          consentVersion: GUEST_RSVP_CONSENT.version,
          answers: [meal(bo.id)],
        });
        const blocked =
          (await counterValue(CIRE_METRICS.rsvpBlocked, { reason: "reply_changed" })) - before;
        expect(blocked).toBe(unchanged === part ? 1 : 0);
        if (unchanged === part) {
          await expectRefused(res, 409, "reply_changed");
          expect(stored().person).toEqual([]);
          expect(stored().replies).toMatchObject([change]);
        } else {
          expect(res.status).toBe(200);
        }
      }
    }
  });

  it("the last plus-one coming turned to undecided takes the household's answers and the records they stood on", async () => {
    const { qDb, bo, cleo, send, stored, recordOf } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    for (const id of [bo.id, cleo.id]) storeReply(qDb, id, "declined", covering);
    storeReply(qDb, samId, "attending", coveringSam);
    storeMeal(qDb, samId);
    storeBus(qDb, bo.familyId);
    const maybe = reply(samId, "maybe", { dietaryAttestedName: "Sam" });
    expect((await send({ rsvps: [maybe] })).status).toBe(200);
    expect(stored().household).toEqual([]);
    expect(stored().person.map((a) => a.guestId)).toEqual([samId]);
    for (const id of [bo.id, cleo.id]) expect(recordOf(id).version).toBeNull();
    expect(recordOf(samId).version).toBe(PLUS_ONE_RSVP_ATTESTATION.version);
  });

  it("a no that takes the household's answers takes the record they stood on from a member no longer invited", async () => {
    const { qDb, bo, cleo, send, stored, recordOf } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    storeReply(qDb, samId, "declined", {
      ...coveringSam,
      dietaryConsentVersion: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
      consentSource: "organiser_attested",
    });
    storeReply(qDb, bo.id, "attending", covering);
    storeBus(qDb, bo.familyId);
    qDb
      .delete(guestEvents)
      .where(sql`${guestEvents.guestId} = ${bo.id} AND ${guestEvents.eventId} = ${RECEPTION_ID}`)
      .run();
    expect((await send({ rsvps: [reply(cleo.id, "declined", {})] })).status).toBe(200);
    expect(stored().household).toEqual([]);
    expect(recordOf(bo.id)).toEqual({ version: null, source: "guest", at: false });
    expect(recordOf(samId)).toEqual({ version: null, source: "inviter_attested", at: false });
  });

  it("a record that goes leaves each reply under the name of who wrote it, whichever no comes last", async () => {
    const organisers = {
      ...covering,
      dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
      consentSource: "organiser_attested",
    } as const;
    const cases = [
      { of: "the guest's no", consent: organisers, recordedBy: null, writer: "guest" },
      {
        of: "a host's no",
        consent: covering,
        recordedBy: "usr_host",
        writer: "organiser_attested",
      },
    ] as const;
    for (const { of, consent, recordedBy, writer } of cases) {
      const { qDb, bo, cleo, send, recordOf } = await setUp();
      storeReply(qDb, bo.id, "declined", { ...consent, recordedByOsnProfileId: recordedBy });
      storeReply(qDb, cleo.id, "attending", covering);
      storeBus(qDb, bo.familyId);
      expect((await send({ rsvps: [reply(cleo.id, "declined", {})] })).status).toBe(200);
      expect([of, recordOf(bo.id), recordOf(cleo.id)]).toEqual([
        of,
        { version: null, source: writer, at: false },
        { version: null, source: "guest", at: false },
      ]);
    }

    const { qDb, bo, cleo, send, recordOf } = await setUp();
    storeReply(qDb, bo.id, "declined", {
      dietaryConsentVersion: "organiser-2026-10-01",
      dietaryConsentAt: Temporal.Now.instant(),
      consentSource: "organiser_attested",
    });
    storeReply(qDb, cleo.id, "attending");
    expect((await send({ rsvps: [reply(cleo.id, "declined", {})] })).status).toBe(200);
    expect(recordOf(bo.id)).toEqual({ version: null, source: "organiser_attested", at: false });
  });

  it("refuses a plus-one's reply, named or not, when they are renamed between the read and the write", async () => {
    for (const [status, name] of [
      ["declined", { dietaryAttestedName: "Sam" }],
      ["declined", {}],
      ["attending", { dietaryAttestedName: "Sam" }],
      ["maybe", {}],
    ] as const) {
      const { qDb, bo, send, stored } = await setUp();
      const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
      storeReply(qDb, samId, "attending", coveringSam);
      beforeStatement(qDb, /^insert into "rsvps"/, () => {
        qDb.update(guests).set({ firstName: "Alex" }).where(eq(guests.id, samId)).run();
      });
      const res = await send({ rsvps: [reply(samId, status, name)] });
      await expectRefused(res, 409, "plus_one_changed");
      expect(stored().replies.map((r) => r.status)).toEqual(["attending"]);
    }
  });

  it("a no replaced by a yes in the same body deletes nothing, and a yes replaced by a no deletes", async () => {
    const { qDb, bo, send, stored } = await setUp();
    const samId = seedPlusOne(qDb, bo.id, { firstName: "Sam" });
    storeReply(qDb, bo.id, "attending", covering);
    storeReply(qDb, samId, "attending", coveringSam);
    for (const id of [bo.id, samId]) storeMeal(qDb, id);
    storeBus(qDb, bo.familyId);
    const twice = async (first: string, last: string) =>
      (
        await send({
          rsvps: [bo.id, samId].flatMap((id) => [
            reply(id, first, {}),
            reply(id, last, id === samId ? { dietaryAttestedName: "Sam" } : {}),
          ]),
        })
      ).status;
    expect(await twice("declined", "attending")).toBe(200);
    expect(stored().person).toHaveLength(2);
    expect(stored().household).toHaveLength(1);
    expect(await twice("attending", "declined")).toBe(200);
    expect(stored().person).toEqual([]);
  });
});
