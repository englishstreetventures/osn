import { events } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { makeAccessTokenSigner, type AccessTokenSigner } from "@shared/crypto/testing";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { describe, it, expect, beforeEach, beforeAll, vi } from "vitest";

import { iso, moment, nowMs } from "../helpers/time";

vi.mock("../../src/services/graphBridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/services/graphBridge")>()),
  getProfileDisplays: vi.fn(),
}));

import { createEventsRoutes } from "../../src/routes/events";
import * as bridge from "../../src/services/graphBridge";
import { webSessionService } from "../../src/services/webSession";
import { createTestLayer, seedEvent } from "../helpers/db";
import { TEST_VERIFICATION } from "../helpers/verification";

const FUTURE = "2030-06-01T10:00:00.000Z";

let signer: AccessTokenSigner;
let testPublicKey: CryptoKey;

beforeAll(async () => {
  signer = await makeAccessTokenSigner();
  testPublicKey = signer.publicKey;
});

const makeToken = (profileId: string, email?: string) => signer.sign(profileId, { email });

const json = (body: unknown) => JSON.stringify(body);
const post = (
  app: ReturnType<typeof createEventsRoutes>,
  path: string,
  body: unknown,
  token?: string,
) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: json(body),
    }),
  );
const patch = (
  app: ReturnType<typeof createEventsRoutes>,
  path: string,
  body: unknown,
  token?: string,
) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: json(body),
    }),
  );
const del = (app: ReturnType<typeof createEventsRoutes>, path: string, token?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method: "DELETE",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }),
  );

describe("events routes", () => {
  let app: ReturnType<typeof createEventsRoutes>;
  let layer: ReturnType<typeof createTestLayer>;
  let aliceToken: string;

  beforeEach(async () => {
    vi.mocked(bridge.getProfileDisplays).mockReset();
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(Effect.succeed(new Map()));
    layer = createTestLayer();
    app = createEventsRoutes(layer, TEST_VERIFICATION, testPublicKey);
    aliceToken = await makeToken("usr_alice");
  });

  it("GET /events/today returns 200 empty list", async () => {
    const res = await app.handle(new Request("http://localhost/events/today"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: [] });
  });

  it("GET /events/:id returns 404 for missing event", async () => {
    const res = await app.handle(new Request("http://localhost/events/nonexistent"));
    expect(res.status).toBe(404);
  });

  it("POST /events returns 401 when not authenticated", async () => {
    const res = await post(app, "/events", { title: "Concert", startTime: FUTURE });
    expect(res.status).toBe(401);
  });

  it("POST /events returns 401 for a token from a different issuer", async () => {
    const foreign = await signer.sign("usr_alice", { issuer: "https://id.evil.invalid" });
    const res = await post(app, "/events", { title: "Concert", startTime: FUTURE }, foreign);
    expect(res.status).toBe(401);
  });

  it("POST /events returns 401 for a token carrying no issuer", async () => {
    const noIssuer = await signer.sign("usr_alice", { issuer: null });
    const res = await post(app, "/events", { title: "Concert", startTime: FUTURE }, noIssuer);
    expect(res.status).toBe(401);
  });

  it("POST /events returns 422 for missing title", async () => {
    const res = await post(app, "/events", { startTime: FUTURE }, aliceToken);
    expect(res.status).toBe(422);
  });

  it("POST /events returns 422 for empty title", async () => {
    const res = await post(app, "/events", { title: "", startTime: FUTURE }, aliceToken);
    expect(res.status).toBe(422);
  });

  it("POST /events returns 422 for invalid imageUrl", async () => {
    const res = await post(
      app,
      "/events",
      {
        title: "Concert",
        startTime: FUTURE,
        imageUrl: "not-a-url",
      },
      aliceToken,
    );
    expect(res.status).toBe(422);
  });

  it("POST /events accepts valid imageUrl", async () => {
    const res = await post(
      app,
      "/events",
      {
        title: "Concert",
        startTime: FUTURE,
        imageUrl: "https://example.com/image.jpg",
      },
      aliceToken,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { event: { imageUrl: string } };
    expect(body.event.imageUrl).toBe("https://example.com/image.jpg");
  });

  it("POST /events stores price as minor units", async () => {
    const res = await post(
      app,
      "/events",
      {
        title: "Paid event",
        startTime: FUTURE,
        priceAmount: 18.5,
        priceCurrency: "USD",
      },
      aliceToken,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      event: { priceAmount: number | null; priceCurrency: string | null };
    };
    expect(body.event.priceAmount).toBe(1850);
    expect(body.event.priceCurrency).toBe("USD");
  });

  it("POST /events returns null price fields when omitted", async () => {
    const res = await post(app, "/events", { title: "Free event", startTime: FUTURE }, aliceToken);
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      event: { priceAmount: number | null; priceCurrency: string | null };
    };
    expect(body.event.priceAmount).toBeNull();
    expect(body.event.priceCurrency).toBeNull();
  });

  it("POST /events returns 422 for priceAmount > 99999.99", async () => {
    const res = await post(
      app,
      "/events",
      {
        title: "Too pricey",
        startTime: FUTURE,
        priceAmount: 100000,
        priceCurrency: "USD",
      },
      aliceToken,
    );
    expect(res.status).toBe(422);
  });

  it("POST /events returns 422 for unsupported currency", async () => {
    const res = await post(
      app,
      "/events",
      {
        title: "Bad ccy",
        startTime: FUTURE,
        priceAmount: 10,
        priceCurrency: "XYZ",
      },
      aliceToken,
    );
    expect(res.status).toBe(422);
  });

  it("PATCH /events/:id clears price when both fields null", async () => {
    const createRes = await post(
      app,
      "/events",
      { title: "Paid", startTime: FUTURE, priceAmount: 10, priceCurrency: "USD" },
      aliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await patch(
      app,
      `/events/${event.id}`,
      { priceAmount: null, priceCurrency: null },
      aliceToken,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      event: { priceAmount: number | null; priceCurrency: string | null };
    };
    expect(body.event.priceAmount).toBeNull();
    expect(body.event.priceCurrency).toBeNull();
  });

  it("PATCH /events/:id updates event and returns 200", async () => {
    const createRes = await post(
      app,
      "/events",
      { title: "Original", startTime: FUTURE },
      aliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await patch(app, `/events/${event.id}`, { title: "Updated" }, aliceToken);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { event: { title: string } };
    expect(body.event.title).toBe("Updated");
  });

  it("PATCH /events/:id returns 404 for nonexistent event", async () => {
    const res = await patch(app, "/events/nonexistent", { title: "Updated" }, aliceToken);
    expect(res.status).toBe(404);
  });

  it("PATCH /events/:id returns 422 for invalid imageUrl", async () => {
    const createRes = await post(
      app,
      "/events",
      { title: "Original", startTime: FUTURE },
      aliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await patch(app, `/events/${event.id}`, { imageUrl: "not-a-url" }, aliceToken);
    expect(res.status).toBe(422);
  });

  it("DELETE /events/:id returns 204", async () => {
    const createRes = await post(
      app,
      "/events",
      { title: "To Delete", startTime: FUTURE },
      aliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await del(app, `/events/${event.id}`, aliceToken);
    expect(res.status).toBe(204);
  });

  it("DELETE /events/:id returns 204 for an event a guest answered and the host messaged", async () => {
    const event = await Effect.runPromise(
      seedEvent({ title: "Answered", startTime: FUTURE, createdByProfileId: "usr_alice" }).pipe(
        Effect.provide(layer),
      ),
    );
    const bob = await makeToken("usr_bob");
    const reply = await post(app, `/events/${event.id}/rsvps`, { status: "going" }, bob);
    expect(reply.status).toBe(200);
    const blast = { channels: ["email"], body: "Doors at eight" };
    const sent = await post(app, `/events/${event.id}/comms/blasts`, blast, aliceToken);
    expect(sent.status).toBe(201);

    expect((await del(app, `/events/${event.id}`, aliceToken)).status).toBe(204);
    expect((await del(app, `/events/${event.id}`, aliceToken)).status).toBe(404);
  });

  it("DELETE /events/:id returns 422 for an event the leave flow owns", async () => {
    const event = await Effect.runPromise(
      seedEvent({ title: "Left", startTime: FUTURE, createdByProfileId: "usr_alice" }).pipe(
        Effect.tap((seeded) =>
          Effect.gen(function* () {
            const { db } = yield* Db;
            yield* Effect.promise(async () =>
              db
                .update(events)
                .set({ status: "cancelled", cancellationReason: "host_left", hardDeleteAt: 4e9 })
                .where(eq(events.id, seeded.id)),
            );
          }),
        ),
        Effect.provide(layer),
      ),
    );
    const res = await del(app, `/events/${event.id}`, aliceToken);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "event was cancelled by the system and cannot be changed",
    });
    expect((await app.handle(new Request(`http://localhost/events/${event.id}`))).status).toBe(200);
  });

  it("DELETE /events/:id returns 404 for nonexistent event", async () => {
    const res = await del(app, "/events/nonexistent", aliceToken);
    expect(res.status).toBe(404);
  });

  it("GET /events/:id returns 200 with event body", async () => {
    const createRes = await post(
      app,
      "/events",
      { title: "My Event", startTime: FUTURE },
      aliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await app.handle(new Request(`http://localhost/events/${event.id}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { event: { title: string } };
    expect(body.event.title).toBe("My Event");
  });

  it("GET /events?status=upcoming filters results", async () => {
    const STARTED = moment(nowMs() - 60_000);
    await post(app, "/events", { title: "Upcoming Event", startTime: FUTURE }, aliceToken);
    await Effect.runPromise(
      seedEvent({ title: "Ongoing Event", startTime: STARTED, status: "ongoing" }).pipe(
        Effect.provide(layer),
      ),
    );
    const res = await app.handle(new Request("http://localhost/events?status=upcoming"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: { title: string }[] };
    expect(body.events.every((e) => e.title === "Upcoming Event")).toBe(true);
    expect(body.events.length).toBe(1);
  });

  it("POST /events returns 422 when startTime is in the past", async () => {
    const PAST = "2020-01-01T10:00:00.000Z";
    const res = await post(app, "/events", { title: "Past", startTime: PAST }, aliceToken);
    expect(res.status).toBe(422);
  });

  it("POST /events returns 422 when duration exceeds the max", async () => {
    const start = moment("2030-06-01T10:00:00.000Z");
    const end = moment(start.epochMilliseconds + 49 * 60 * 60 * 1000);
    const res = await post(
      app,
      "/events",
      { title: "Too long", startTime: iso(start), endTime: iso(end) },
      aliceToken,
    );
    expect(res.status).toBe(422);
  });

  it("GET /events?limit=1 returns at most 1 event", async () => {
    await post(app, "/events", { title: "Event A", startTime: FUTURE }, aliceToken);
    await post(app, "/events", { title: "Event B", startTime: FUTURE }, aliceToken);
    const res = await app.handle(new Request("http://localhost/events?limit=1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: unknown[] };
    expect(body.events.length).toBe(1);
  });

  it("GET /events?category=music filters by category", async () => {
    await post(
      app,
      "/events",
      { title: "Music Night", startTime: FUTURE, category: "music" },
      aliceToken,
    );
    await post(
      app,
      "/events",
      { title: "Sports Day", startTime: FUTURE, category: "sports" },
      aliceToken,
    );
    const res = await app.handle(new Request("http://localhost/events?category=music"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: { title: string }[] };
    expect(body.events.length).toBe(1);
    expect(body.events[0]!.title).toBe("Music Night");
  });

  it("GET /events rejects a partial bbox with 400", async () => {
    const res = await app.handle(new Request("http://localhost/events?minLat=51&maxLat=52"));
    expect(res.status).toBe(400);
  });

  it("GET /events rejects an inverted bbox with 400", async () => {
    const res = await app.handle(
      new Request("http://localhost/events?minLat=52&maxLat=51&minLng=-1&maxLng=1"),
    );
    expect(res.status).toBe(400);
  });

  it("GET /events?bbox filters to events inside the box", async () => {
    await seedEvent({ title: "Inside", startTime: FUTURE, latitude: 51.5, longitude: -0.1 }).pipe(
      Effect.provide(layer),
      Effect.runPromise,
    );
    await seedEvent({ title: "Outside", startTime: FUTURE, latitude: 40.7, longitude: -74.0 }).pipe(
      Effect.provide(layer),
      Effect.runPromise,
    );
    const res = await app.handle(
      new Request("http://localhost/events?minLat=51&maxLat=52&minLng=-0.5&maxLng=0.5"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: { title: string }[] };
    expect(body.events.length).toBe(1);
    expect(body.events[0]!.title).toBe("Inside");
  });

  it("PATCH /events/:id returns 422 for invalid startTime", async () => {
    const createRes = await post(
      app,
      "/events",
      { title: "Original", startTime: FUTURE },
      aliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await patch(app, `/events/${event.id}`, { startTime: "not-a-date" }, aliceToken);
    expect(res.status).toBe(422);
  });

  it("PATCH /events/:id returns 422 for invalid endTime", async () => {
    const createRes = await post(
      app,
      "/events",
      { title: "Original", startTime: FUTURE },
      aliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await patch(app, `/events/${event.id}`, { endTime: "not-a-date" }, aliceToken);
    expect(res.status).toBe(422);
  });

  it("POST /events stores createdByProfileId from JWT and no name from the email claim", async () => {
    const token = await makeToken("usr_alice", "alice@example.com");
    const res = await post(app, "/events", { title: "My Event", startTime: FUTURE }, token);
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      event: { createdByProfileId: string; createdByName: string | null };
    };
    expect(body.event.createdByProfileId).toBe("usr_alice");
    expect(body.event.createdByName).toBeNull();
  });

  const signInByCookie = async (displayName: string) => {
    const { token } = await Effect.runPromise(
      webSessionService
        .create(
          {
            osnProfileId: "usr_alice",
            osnSub: "pw_alice",
            email: "alice@example.com",
            handle: "alice",
            displayName,
            avatarUrl: null,
          },
          moment(),
        )
        .pipe(Effect.provide(layer)),
    );
    return `pulse_web_session=${token}`;
  };
  const postWithCookie = (path: string, body: unknown, cookie: string) =>
    app.handle(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: json(body),
      }),
    );

  it("POST /events through a web session records OSN's current name, not the session's", async () => {
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(
        new Map([
          [
            "usr_alice",
            { id: "usr_alice", handle: "alice", displayName: "Alice Renamed", avatarUrl: null },
          ],
        ]),
      ),
    );
    const cookie = await signInByCookie("Alice Old");
    const res = await postWithCookie("/events", { title: "Picnic", startTime: FUTURE }, cookie);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { event: { createdByName: string } };
    expect(body.event.createdByName).toBe("Alice Renamed");
    expect(bridge.getProfileDisplays).toHaveBeenCalledWith(["usr_alice"]);
  });

  it("POST /events through a web session records @handle when OSN does not answer", async () => {
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.fail(new bridge.GraphBridgeError({ cause: "down" })),
    );
    const cookie = await signInByCookie("Alice Old");
    const res = await postWithCookie("/events", { title: "Picnic", startTime: FUTURE }, cookie);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { event: { createdByName: string } };
    expect(body.event.createdByName).toBe("@alice");
  });

  const osnAnswers = (displayName: string | null) =>
    vi
      .mocked(bridge.getProfileDisplays)
      .mockReturnValue(
        Effect.succeed(
          new Map([
            ["usr_alice", { id: "usr_alice", handle: "alice_osn", displayName, avatarUrl: null }],
          ]),
        ),
      );
  const osnSilent = () =>
    vi
      .mocked(bridge.getProfileDisplays)
      .mockReturnValue(Effect.fail(new bridge.GraphBridgeError({ cause: "down" })));
  const createAs = async (token: string) => {
    const res = await post(app, "/events", { title: "Named", startTime: FUTURE }, token);
    expect(res.status).toBe(201);
    return ((await res.json()) as { event: { createdByName: string | null } }).event.createdByName;
  };

  it("POST /events records OSN's @handle, not the token's name, when OSN's name is refused", async () => {
    osnAnswers("‮Grace");
    const token = await signer.sign("usr_alice", { handle: "alice", displayName: "Bearer Alice" });
    expect(await createAs(token)).toBe("@alice_osn");
  });

  it("POST /events records OSN's @handle when OSN's name is spaces alone", async () => {
    osnAnswers("   ");
    const token = await signer.sign("usr_alice", { handle: "alice", displayName: "Bearer Alice" });
    expect(await createAs(token)).toBe("@alice_osn");
  });

  it("POST /events records the token's @handle when OSN is silent and the token's name is refused", async () => {
    osnSilent();
    const token = await signer.sign("usr_alice", {
      email: "alice@example.com",
      handle: "alice",
      displayName: "‮Grace",
    });
    expect(await createAs(token)).toBe("@alice");
  });

  it("POST /events records the token's name trimmed when OSN is silent", async () => {
    osnSilent();
    const token = await signer.sign("usr_alice", { handle: "alice", displayName: "  Grace  " });
    expect(await createAs(token)).toBe("Grace");
  });

  it("POST /events records no name when the rule refuses the token's name and it has no handle", async () => {
    osnSilent();
    const token = await signer.sign("usr_alice", {
      email: "alice@example.com",
      displayName: "\u202EGrace",
    });
    expect(await createAs(token)).toBeNull();
  });

  it("DELETE /events/:id returns 403 when requester does not own the event", async () => {
    const localAliceToken = await makeToken("usr_alice");
    const bobToken = await makeToken("usr_bob");
    const createRes = await post(
      app,
      "/events",
      { title: "Alice's Event", startTime: FUTURE },
      localAliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await del(app, `/events/${event.id}`, bobToken);
    expect(res.status).toBe(403);
  });

  it("PATCH /events/:id returns 403 when requester does not own the event", async () => {
    const localAliceToken = await makeToken("usr_alice");
    const bobToken = await makeToken("usr_bob");
    const createRes = await post(
      app,
      "/events",
      { title: "Alice's Event", startTime: FUTURE },
      localAliceToken,
    );
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await patch(app, `/events/${event.id}`, { title: "Hijacked" }, bobToken);
    expect(res.status).toBe(403);
  });

  it("PATCH /events/:id returns 401 when no auth token provided", async () => {
    const createRes = await post(app, "/events", { title: "Mine", startTime: FUTURE }, aliceToken);
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await patch(app, `/events/${event.id}`, { title: "Hijack" });
    expect(res.status).toBe(401);
  });

  it("DELETE /events/:id returns 401 when no auth token provided", async () => {
    const createRes = await post(app, "/events", { title: "Mine", startTime: FUTURE }, aliceToken);
    const { event } = (await createRes.json()) as { event: { id: string } };
    const res = await del(app, `/events/${event.id}`);
    expect(res.status).toBe(401);
  });
});
