import {
  eventComms,
  eventLineup,
  eventRsvps,
  events,
  eventSeries,
  pulseUsers,
  venues,
} from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { makeAccessTokenSigner, type AccessTokenSigner } from "@shared/crypto/testing";
import { Effect } from "effect";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/services/graphBridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/services/graphBridge")>()),
  getProfileDisplays: vi.fn(() => Effect.succeed(new Map())),
  getAccountIdForProfile: vi.fn(() => Effect.succeed("acc_wire")),
}));

vi.mock("../../src/lib/osn-bridge", () => ({
  notifyAppJoined: vi.fn(() => Effect.succeed({ enrolled: true } as const)),
  notifyAppLeft: vi.fn(() => Effect.succeed({ closed: true } as const)),
}));

import { createEventsRoutes } from "../../src/routes/events";
import { createOnboardingRoutes } from "../../src/routes/onboarding";
import { createSeriesRoutes } from "../../src/routes/series";
import { createVenuesRoutes } from "../../src/routes/venues";
import { createTestLayer } from "../helpers/db";
import { moment } from "../helpers/time";
import { TEST_VERIFICATION } from "../helpers/verification";

const HOST = "usr_host";
const WROTE = moment("2030-05-01T09:00:00Z");
const START = moment("2030-06-01T18:00:00Z");
const END = moment("2030-06-01T22:30:00Z");
const WROTE_TEXT = "2030-05-01T09:00:00.000Z";
const START_TEXT = "2030-06-01T18:00:00.000Z";
const END_TEXT = "2030-06-01T22:30:00.000Z";
const TIME_KEY = /(?:At|Time|Start|End|until|dtstart|Through)$/;

let signer: AccessTokenSigner;
let answer: (path: string, init?: RequestInit) => Promise<Response>;

function times(value: unknown, path = ""): string[] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) =>
    TIME_KEY.test(key) && inner !== null
      ? [`${path}${key}=${JSON.stringify(inner)}`]
      : times(inner, `${path}${key}.`),
  );
}

const read = async (path: string, init?: RequestInit): Promise<string[]> => {
  const res = await answer(path, init);
  expect(res.status).toBeLessThan(300);
  return times(await res.json()).toSorted();
};

const eventTimes = (at: string) => [
  `${at}createdAt="${WROTE_TEXT}"`,
  `${at}endTime="${END_TEXT}"`,
  `${at}startTime="${START_TEXT}"`,
  `${at}updatedAt="${WROTE_TEXT}"`,
];
const seriesTimes = [
  `series.createdAt="${WROTE_TEXT}"`,
  `series.dtstart="${START_TEXT}"`,
  `series.materializedThrough="${START_TEXT}"`,
  `series.until="${END_TEXT}"`,
  `series.updatedAt="${WROTE_TEXT}"`,
];

beforeAll(async () => {
  signer = await makeAccessTokenSigner();
  const layer = createTestLayer();
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const wrote = { createdAt: WROTE, updatedAt: WROTE };
      yield* Effect.promise(async () => {
        await db
          .insert(venues)
          .values({ id: "v", orgHandle: "o", handle: "v", name: "V", ...wrote });
        await db.insert(eventSeries).values({
          id: "srs",
          title: "S",
          rrule: "FREQ=WEEKLY;COUNT=1",
          dtstart: START,
          until: END,
          materializedThrough: START,
          createdByProfileId: HOST,
          ...wrote,
        });
        await db.insert(events).values({
          id: "evt",
          title: "E",
          venueId: "v",
          seriesId: "srs",
          startTime: START,
          endTime: END,
          createdByProfileId: HOST,
          ...wrote,
        });
        await db.insert(eventLineup).values({
          id: "lnp",
          eventId: "evt",
          artistName: "A",
          slotStart: START,
          slotEnd: END,
          createdAt: WROTE,
        });
        await db.insert(pulseUsers).values({ profileId: "usr_guest", ...wrote });
        await db.insert(eventRsvps).values({
          id: "rsvp",
          eventId: "evt",
          profileId: "usr_guest",
          status: "going",
          shareSourceFirst: "instagram",
          shareSourceFirstSeenAt: WROTE,
          shareSourceLast: "instagram",
          shareSourceLastSeenAt: WROTE,
          createdAt: WROTE,
        });
        await db.insert(eventComms).values({
          id: "blast",
          eventId: "evt",
          channel: "email",
          body: "hi",
          sentByProfileId: HOST,
          sentAt: START,
          createdAt: WROTE,
        });
      });
    }).pipe(Effect.provide(layer)),
  );
  const apps = [
    createEventsRoutes(
      layer,
      TEST_VERIFICATION,
      signer.publicKey,
      undefined,
      undefined,
      undefined,
      undefined,
      { trustedProxyCount: 1 },
    ),
    createSeriesRoutes(layer, TEST_VERIFICATION, signer.publicKey),
    createVenuesRoutes(layer),
    createOnboardingRoutes(layer, TEST_VERIFICATION, signer.publicKey),
  ] as const;
  const route = { events: 0, series: 1, venues: 2, me: 3 } as const;
  const tokens = {
    host: await signer.sign(HOST, { expiresIn: "20y" }),
    guest: await signer.sign("usr_guest", { expiresIn: "20y" }),
  };
  answer = async (path, init) => {
    const [, first] = path.split("/");
    const { who = "host", ...headers } = (init?.headers ?? {}) as Record<string, string>;
    return apps[route[first as keyof typeof route]]!.handle(
      new Request(`http://localhost${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.7",
          Authorization: `Bearer ${tokens[who as keyof typeof tokens]}`,
          ...headers,
        },
      }),
    );
  };
});

describe("the times in Pulse's answers are ISO text with three digits of milliseconds", () => {
  it.each([
    ["/events/evt", eventTimes("event.")],
    ["/events/", eventTimes("events.0.")],
    ["/events/calendar", eventTimes("entries.0.event.")],
    [
      "/events/discover?from=2030-06-01T00:00:00.000Z",
      [...eventTimes("events.0."), `nextCursor.startTime="${START_TEXT}"`].toSorted(),
    ],
    ["/events/evt/rsvps", [`rsvps.0.createdAt="${WROTE_TEXT}"`]],
    ["/events/evt/rsvps/latest", [`rsvps.0.createdAt="${WROTE_TEXT}"`]],
    [
      "/events/evt/comms",
      [`blasts.0.createdAt="${WROTE_TEXT}"`, `blasts.0.sentAt="${START_TEXT}"`],
    ],
    ["/series/srs", seriesTimes],
    ["/series/srs/instances?scope=all", eventTimes("instances.0.")],
    ["/venues/o/v", [`venue.createdAt="${WROTE_TEXT}"`, `venue.updatedAt="${WROTE_TEXT}"`]],
    [
      "/venues/o/v/events",
      [`events.0.endTime="${END_TEXT}"`, `events.0.startTime="${START_TEXT}"`],
    ],
    [
      "/venues/o/v/events/evt/lineup",
      [
        `slots.0.createdAt="${WROTE_TEXT}"`,
        `slots.0.slotEnd="${END_TEXT}"`,
        `slots.0.slotStart="${START_TEXT}"`,
      ],
    ],
  ])("GET %s", async (path, expected) => {
    expect(await read(path)).toEqual(expected);
  });

  describe("POST, at a quarter of a second past the hour", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(moment("2030-05-02T10:00:00.250Z").epochMilliseconds);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("an RSVP keeps the times it was first stored with", async () => {
      expect(
        await read("/events/evt/rsvps", {
          method: "POST",
          headers: { who: "guest" },
          body: JSON.stringify({ status: "going" }),
        }),
      ).toEqual([
        `rsvp.createdAt="${WROTE_TEXT}"`,
        `rsvp.shareSourceFirstSeenAt="${WROTE_TEXT}"`,
        `rsvp.shareSourceLastSeenAt="${WROTE_TEXT}"`,
      ]);
    });

    it("a blast answers the time it was sent", async () => {
      expect(
        await read("/events/evt/comms/blasts", {
          method: "POST",
          body: JSON.stringify({ channels: ["email"], body: "Doors at six" }),
        }),
      ).toEqual([`blasts.0.sentAt="2030-05-02T10:00:00.250Z"`]);
    });

    it("the end of onboarding answers the stored second", async () => {
      expect(
        await read("/me/onboarding/complete", {
          method: "POST",
          body: JSON.stringify({
            interests: [],
            notificationsOptIn: false,
            eventRemindersOptIn: false,
            notificationsPerm: "prompt",
            locationPerm: "prompt",
          }),
        }),
      ).toEqual([`completedAt="2030-05-02T10:00:00.000Z"`]);
    });
  });

  it("GET the calendar file: whole seconds, and an ETag that holds the time as a number", async () => {
    const res = await answer("/events/evt/ics");
    expect(res.headers.get("etag")).toBe(`W/"evt-${WROTE.epochMilliseconds}"`);
    const text = await res.text();
    expect(text).toContain("\r\nDTSTART:20300601T180000Z\r\nDTEND:20300601T223000Z\r\n");
    expect(text).toMatch(/\r\nDTSTAMP:\d{8}T\d{6}Z\r\n/);
  });
});
