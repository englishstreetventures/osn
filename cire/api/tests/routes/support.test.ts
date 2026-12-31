import { beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import { directoryVendors, organiserSessions, weddingHosts } from "@cire/db";
import { createRateLimiter, type RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";

import { type AppOptions, createApp, organiserAuthOptions } from "../../src/app";
import { createDb, type TestDb } from "../../src/db/setup";
import type { SupportConfig } from "../../src/lib/support-worker";
import { CIRE_METRICS } from "../../src/metrics";
import { RateLimiterUnbound } from "../../src/middleware/rate-limit";
import { createSupportRoutes } from "../../src/routes/support";
import type { OsnOrgMembershipResolver } from "../../src/services/osn-bridge";
import { appRequest, failStatements, jsonBody, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { fakeSupportWorker, type SupportMethod } from "../test-helpers/support-worker";
import { insertWedding, ownerSeat } from "../test-helpers/wedding";

const ASKER = "usr_asker";
const COHOST = "usr_cohost";
const HELPER = "usr_helper";
const STRANGER = "usr_stranger";
const WED = "wed_mine";
const WED_GONE = "wed_gone";
const WED_NAME = "Ana and Ben";
const ORG = "org_flowers";
const ORG_UNLISTED = "org_unlisted";
const ORG_ELSEWHERE = "org_elsewhere";
const LISTING = "dv_flowers";
const LISTING_NAME = "Hillside Blooms";
const WORDS = "The guest list will not load";
const ANSWER = "Try it again now";
const ADDRESS = "ana@example.test";
const MAX_BODY = 32 * 1024;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const memberOf: OsnOrgMembershipResolver = async (orgId, profileId) =>
  profileId === ASKER && (orgId === ORG || orgId === ORG_UNLISTED) ? "member" : null;

function seeded(): TestDb {
  const db = createDb(":memory:");
  insertWedding(db, { id: WED, slug: "mine", displayName: WED_NAME, owners: [ASKER, COHOST] });
  db.insert(weddingHosts)
    .values({ ...ownerSeat(WED, HELPER), role: "helper" })
    .run();
  insertWedding(db, {
    id: WED_GONE,
    slug: "gone",
    displayName: "A deleted wedding",
    owners: [ASKER],
    deletedAt: Temporal.Now.instant(),
  });
  const now = Temporal.Now.instant();
  db.insert(directoryVendors)
    .values({ id: LISTING, ownerOrgId: ORG, name: LISTING_NAME, createdAt: now, updatedAt: now })
    .run();
  return db;
}

const plenty = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });

type Worker = ReturnType<typeof fakeSupportWorker>;
type Answers = Parameters<typeof fakeSupportWorker>[0];

function setUp({
  worker = fakeSupportWorker(),
  support,
  ...options
}: { worker?: Worker; support?: Partial<SupportConfig> } & Omit<AppOptions, "support"> = {}) {
  const db = seeded();
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: memberOf,
    supportLimiter: plenty(),
    support: { binding: worker.binding, expected: true, open: true, ...support },
    ...options,
  });
  const send = async (
    method: string,
    path: string,
    { headers = {}, body }: { headers?: Record<string, string>; body?: unknown } = {},
  ) =>
    appRequest(app, path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
  const cookies = new Map<string, string>();
  const cookieOf = async (profile: string): Promise<string> => {
    const held = cookies.get(profile);
    if (held !== undefined) return held;
    const cookie = `cire_org_session=${await seedOrganiserSession(db, profile)}`;
    cookies.set(profile, cookie);
    return cookie;
  };
  const as = async (profile: string, method: string, path: string, body?: unknown) =>
    send(method, path, {
      headers: { cookie: await cookieOf(profile) },
      body:
        method === "POST" && typeof body !== "string"
          ? { ...(body as object | undefined), expectedProfile: profile }
          : body,
    });
  return { db, app, worker, send, as, cookieOf };
}

type SetUp = ReturnType<typeof setUp>;

const TICKETS = "/api/support/tickets";
const FROM_HOST = { as: "host", sendKey: "key_host", text: WORDS, page: "guests" };
const FROM_VENDOR = { as: "vendor", sendKey: "key_vendor", text: WORDS, page: "listing" };
const MORE = { sendKey: "key_more", text: WORDS };
const MINE = { expectedProfile: ASKER };

const SUMMARY = ["GET", "/api/support?as=host", undefined] as const;
const OTHERS = [
  ["GET", `${TICKETS}?as=host`, undefined],
  ["POST", TICKETS, { ...FROM_HOST, ...MINE }],
  ["GET", `${TICKETS}/ticket_1`, undefined],
  ["POST", `${TICKETS}/ticket_1/messages`, { ...MORE, ...MINE }],
  ["POST", `${TICKETS}/ticket_1/close`, MINE],
] as const;
const ROUTES = [SUMMARY, ...OTHERS] as const;

const whole = async (res: Response) => ({
  status: res.status,
  headers: Object.fromEntries(res.headers),
  body: await res.text(),
});

const answered = async (res: Response) => ({ status: res.status, body: await jsonBody(res) });

const opened = (calls: Worker["calls"]) =>
  calls.filter(({ method }) => method === "open").map(({ input }) => input);

describe("who may reach /api/support", () => {
  it.each(ROUTES)("%s %s is 401 with no credential, open or shut", async (method, path, body) => {
    for (const open of [true, false]) {
      const { worker, send } = setUp({ support: { open } });
      // oxlint-disable-next-line no-await-in-loop -- one app at a time
      const res = await send(method, path, { body });
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await answered(res)).toEqual({ status: 401, body: { error: "unauthorised" } });
      expect(worker.calls).toEqual([]);
    }
  });

  it("is 401 on every route for a cookie of no live session, an expired token and one that is no token", async () => {
    const { worker, send } = setUp();
    const expired = await auth.sign(ASKER, { expiresIn: "-120s" });
    const wrong: readonly Record<string, string>[] = [
      { cookie: "cire_org_session=not-a-live-session-token" },
      { authorization: `Bearer ${expired}` },
      { authorization: "Bearer not-a-jwt" },
    ];
    for (const headers of wrong) {
      for (const [method, path, body] of ROUTES) {
        // oxlint-disable-next-line no-await-in-loop -- one request at a time
        const res = await send(method, path, { headers, body });
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await answered(res)).toEqual({ status: 401, body: { error: "unauthorised" } });
      }
    }
    expect(worker.calls).toEqual([]);
  });

  it("refuses each write from a foreign Origin, and calls no Worker", async () => {
    const { worker, send, cookieOf } = setUp();
    const cookie = await cookieOf(ASKER);
    for (const [method, path, body] of OTHERS.filter(([verb]) => verb === "POST")) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const res = await send(method, path, {
        headers: { cookie, origin: "https://elsewhere.example" },
        body,
      });
      expect(res.status).toBe(403);
    }
    expect(worker.calls).toEqual([]);
  });

  it("answers a caller with an access token everywhere but where a ticket is opened", async () => {
    const { worker, send } = setUp();
    const headers = { authorization: `Bearer ${await auth.sign(ASKER)}` };
    const open = await send("POST", TICKETS, { headers, body: FROM_HOST });
    expect(await answered(open)).toEqual({ status: 403, body: { error: "session_required" } });
    expect(worker.calls).toEqual([]);

    const list = await send("GET", `${TICKETS}?as=host`, { headers });
    expect(await answered(list)).toEqual({ status: 200, body: { tickets: [] } });
    expect(worker.calls).toEqual([{ method: "list", input: { profile: ASKER, sender: "host" } }]);
  });

  it("is no-store on every route, answered or refused", async () => {
    const { send, as } = setUp();
    for (const [method, path, body] of ROUTES) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const kept = [await send(method, path, { body }), await as(ASKER, method, path, body)];
      expect(kept.map((res) => res.headers.get("cache-control"))).toEqual(["no-store", "no-store"]);
    }
  });
});

describe("a write from a page opened for someone else", () => {
  const WRITES = OTHERS.filter(([method]) => method === "POST");

  it.each(WRITES)(
    "%s %s is 401 other_profile, writes nothing and calls no Worker, the removals' queue included",
    async (method, path, body) => {
      const { db, worker, send, cookieOf } = setUp();
      const theirs = await send("POST", TICKETS, {
        headers: { cookie: await cookieOf(COHOST) },
        body: { ...FROM_HOST, expectedProfile: COHOST },
      });
      expect(theirs.status).toBe(201);
      worker.calls.length = 0;
      db.run(
        sql`INSERT INTO support_forgets (kind, id, asked_at) VALUES ('person', ${COHOST}, 1500)`,
      );
      const res = await send(method, path, { headers: { cookie: await cookieOf(COHOST) }, body });
      expect(await answered(res)).toEqual({ status: 401, body: { error: "other_profile" } });
      expect(worker.calls).toEqual([]);
    },
  );

  it.each(
    WRITES.flatMap(([method, path, body]) =>
      [undefined, "", 7, null, "u".repeat(257)].map(
        (named) =>
          [method, path, typeof named === "string" ? named.length : named, named, body] as const,
      ),
    ),
  )(
    "%s %s that names no one it knows (%s) is a bad request",
    async (method, path, _what, named, body) => {
      const { worker, send, cookieOf } = setUp();
      const res = await send(method, path, {
        headers: { cookie: await cookieOf(ASKER) },
        body: { ...body, expectedProfile: named },
      });
      expect(await answered(res)).toEqual({ status: 400, body: { error: "bad_request" } });
      expect(worker.calls).toEqual([]);
    },
  );

  it("is refused before its wedding or organisation is looked at", async () => {
    const { send, cookieOf } = setUp({
      orgMembership: () => Promise.reject(new Error("not to be asked")),
    });
    const cookie = await cookieOf(STRANGER);
    for (const about of [
      { ...FROM_HOST, weddingId: "wed_nowhere" },
      { ...FROM_VENDOR, orgId: ORG },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const res = await send("POST", TICKETS, { headers: { cookie }, body: { ...about, ...MINE } });
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await answered(res)).toEqual({ status: 401, body: { error: "other_profile" } });
    }
  });
});

describe("the support routes on their own, with no header another route's plugin sets", () => {
  it("are no-store, answered or refused", async () => {
    const db = seeded();
    const options = { osnTestKey: auth.key };
    const app = createSupportRoutes(db, organiserAuthOptions(db, options), {
      support: { binding: fakeSupportWorker().binding, expected: true, open: true },
      orgMembership: memberOf,
      limiter: plenty(),
    });
    const cookie = `cire_org_session=${await seedOrganiserSession(db, ASKER)}`;
    for (const [method, path, body] of ROUTES) {
      for (const [headers, refused] of [
        [{}, true],
        [{ cookie }, false],
      ] as const) {
        // oxlint-disable-next-line no-await-in-loop -- one request at a time
        const res = await appRequest(app, path, {
          method,
          headers: { "content-type": "application/json", ...headers },
          ...(body && { body: JSON.stringify(body) }),
        });
        expect({ path, refused: res.status === 401 }).toEqual({ path, refused });
        expect(res.headers.get("cache-control")).toBe("no-store");
      }
    }
  });
});

describe("while support is off", () => {
  const shut: readonly [string, Partial<SupportConfig>][] = [
    ["SUPPORT_OPEN is not true", { open: false }],
    ["nothing is bound where nothing is expected", { binding: null, expected: false }],
  ];

  it.each(shut)(
    "when %s, the summary says so and every other route is 404 support_off, with no Worker called and no limiter asked",
    async (_when, support) => {
      const asked: string[] = [];
      const limiter: RateLimiterBackend = {
        check: async (key) => {
          asked.push(key);
          return true;
        },
      };
      const { worker, as } = setUp({ support, supportLimiter: limiter });
      expect(await answered(await as(ASKER, ...SUMMARY))).toEqual({
        status: 200,
        body: { on: false, unread: 0 },
      });
      for (const [method, path, body] of OTHERS) {
        // oxlint-disable-next-line no-await-in-loop -- one request at a time
        const res = await as(ASKER, method, path, body);
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await answered(res)).toEqual({ status: 404, body: { error: "support_off" } });
      }
      expect(asked).toEqual([]);
      expect(worker.calls).toEqual([]);
    },
  );

  it("is on where a Worker is bound, though none is said to be expected", async () => {
    const { as } = setUp({ support: { expected: false } });
    expect(await answered(await as(ASKER, ...SUMMARY))).toEqual({
      status: 200,
      body: { on: true, unread: 0 },
    });
    expect((await as(ASKER, "GET", `${TICKETS}?as=host`)).status).toBe(200);
  });

  it("is off in an app given no support config", async () => {
    const db = seeded();
    const app = createApp(db);
    const headers = { cookie: `cire_org_session=${await seedOrganiserSession(db, ASKER)}` };
    const [summary, list] = [
      await appRequest(app, "/api/support?as=host", { headers }),
      await appRequest(app, `${TICKETS}?as=host`, { headers }),
    ];
    expect(await jsonBody(summary)).toEqual({ on: false, unread: 0 });
    expect(list.status).toBe(404);
  });
});

describe("the limiter", () => {
  it("charges the person who asks, and refuses with 429 before a body is read or a Worker is called", async () => {
    const asked: string[] = [];
    const { worker, as } = setUp({
      supportLimiter: {
        check: async (key) => {
          asked.push(key);
          return false;
        },
      },
    });
    for (const [method, path] of ROUTES) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const res = await as(ASKER, method, path, method === "POST" ? "not json" : undefined);
      expect(res.headers.get("retry-after")).toBe("60");
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await answered(res)).toEqual({ status: 429, body: { error: "Too many requests" } });
    }
    expect(asked).toEqual(ROUTES.map(() => ASKER));
    expect(worker.calls).toEqual([]);
  });

  it("with no counter to ask, says off on the summary and 503 everywhere else", async () => {
    const { worker, as } = setUp({
      supportLimiter: {
        check: async () => {
          throw new RateLimiterUnbound("SUPPORT_RATE_LIMITER");
        },
      },
    });
    expect(await answered(await as(ASKER, ...SUMMARY))).toEqual({
      status: 200,
      body: { on: false, unread: 0, failed: true },
    });
    for (const [method, path, body] of OTHERS) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect(await answered(await as(ASKER, method, path, body))).toEqual({
        status: 503,
        body: { error: "rate_limiter_unavailable" },
      });
    }
    expect(worker.calls).toEqual([]);
  });

  it("lets one person make 60 requests a minute where nothing native is bound, and another person their own", async () => {
    const db = seeded();
    const { binding } = fakeSupportWorker();
    const app = createApp(db, { support: { binding, expected: true, open: true } });
    const ask = async (cookie: string) =>
      (await appRequest(app, `${TICKETS}?as=host`, { headers: { cookie } })).status;
    const sixty = `cire_org_session=${await seedOrganiserSession(db, "usr_sixty")}`;
    const statuses: number[] = [];
    for (let sent = 0; sent < 61; sent += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the limiter counts them in order
      statuses.push(await ask(sixty));
    }
    expect(statuses).toEqual([...Array.from({ length: 60 }, () => 200), 429]);
    expect(await ask(`cire_org_session=${await seedOrganiserSession(db, "usr_other")}`)).toBe(200);
  });
});

const WAYS_TO_FAIL: readonly [string, () => unknown][] = [
  [
    "throws",
    () => {
      throw new Error(`${ASKER} wrote ${WORDS}`);
    },
  ],
  ["answers nothing", () => null],
  ["answers outside its contract", () => ({ ok: "yes", words: WORDS })],
  ["refuses in words of its own", () => ({ ok: false, error: `${ASKER} may not` })],
  ["says it is unavailable", () => ({ ok: false, error: "unavailable" })],
];

describe("GET /api/support", () => {
  it("says support is on, with how many answers wait unread in the portal asked about", async () => {
    const { worker, as } = setUp();
    for (const body of [FROM_HOST, { ...FROM_HOST, sendKey: "key_second" }, FROM_VENDOR]) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      await as(ASKER, "POST", TICKETS, body);
    }
    worker.reply("ticket_1", ANSWER, 9_000);
    worker.calls.length = 0;
    const [host, vendor] = [
      await as(ASKER, "GET", "/api/support?as=host"),
      await as(ASKER, "GET", "/api/support?as=vendor"),
    ];
    expect(await answered(host)).toEqual({ status: 200, body: { on: true, unread: 1 } });
    expect(await answered(vendor)).toEqual({ status: 200, body: { on: true, unread: 0 } });
    expect(worker.calls).toEqual([
      { method: "unread", input: { profile: ASKER, sender: "host" } },
      { method: "unread", input: { profile: ASKER, sender: "vendor" } },
    ]);
  });

  it.each(WAYS_TO_FAIL)(
    "says off and that it failed, never a 5xx, when the Worker %s",
    async (_what, unread) => {
      const { as } = setUp({ worker: fakeSupportWorker({ unread }) });
      expect(await answered(await as(ASKER, ...SUMMARY))).toEqual({
        status: 200,
        body: { on: false, unread: 0, failed: true },
      });
    },
  );

  it("says off alone when the Worker is switched off", async () => {
    const unread = () => ({ ok: false, error: "off" });
    const { as } = setUp({ worker: fakeSupportWorker({ unread }) });
    expect(await answered(await as(ASKER, ...SUMMARY))).toEqual({
      status: 200,
      body: { on: false, unread: 0 },
    });
  });

  it("says off and that it failed when a Worker is expected and none is bound", async () => {
    const { as } = setUp({ support: { binding: null } });
    expect(await answered(await as(ASKER, ...SUMMARY))).toEqual({
      status: 200,
      body: { on: false, unread: 0, failed: true },
    });
  });

  it.each(["/api/support", "/api/support?as=guest", TICKETS, `${TICKETS}?as=account`])(
    "%s is 400 without a portal it knows",
    async (path) => {
      const { worker, as } = setUp();
      expect(await answered(await as(ASKER, "GET", path))).toEqual({
        status: 400,
        body: { error: "bad_request" },
      });
      expect(worker.calls).toEqual([]);
    },
  );
});

describe("POST /api/support/tickets", () => {
  it.each([ASKER, HELPER])(
    "opens a ticket about a wedding %s holds a seat on, with its name from the database and the database's clock",
    async (profile) => {
      const { worker, as } = setUp();
      const before = Temporal.Now.instant().epochMilliseconds;
      const res = await as(profile, "POST", TICKETS, {
        ...FROM_HOST,
        weddingId: WED,
        weddingName: "A name from the browser",
        name: "Another",
        subject: { id: WED_GONE, name: "A third" },
        profile: STRANGER,
        begunAt: 1,
      });
      const after = Temporal.Now.instant().epochMilliseconds;
      expect(await answered(res)).toEqual({
        status: 201,
        body: { id: "ticket_1", reference: "CS-222222" },
      });
      expect(worker.calls).toEqual([
        {
          method: "open",
          input: {
            profile,
            sender: "host",
            sendKey: expect.stringMatching(/^[0-9a-f]{64}$/),
            text: WORDS,
            about: { page: "guests", subject: { id: WED, name: WED_NAME } },
            begunAt: expect.any(Number),
          },
        },
      ]);
      const [{ begunAt }] = opened(worker.calls) as [{ begunAt: number }];
      expect(Number.isInteger(begunAt)).toBe(true);
      expect(begunAt).toBeGreaterThanOrEqual(before);
      expect(begunAt).toBeLessThanOrEqual(after);
    },
  );

  it.each([-30_000, 30_000])(
    "is begun by the database's clock and not cire-api's own, %d ms away",
    async (apart) => {
      const { worker, as, cookieOf } = setUp();
      await cookieOf(ASKER);
      const before = Temporal.Now.instant().epochMilliseconds;
      setSystemTime(before + apart);
      try {
        expect((await as(ASKER, "POST", TICKETS, FROM_HOST)).status).toBe(201);
      } finally {
        setSystemTime();
      }
      const [{ begunAt }] = opened(worker.calls) as [{ begunAt: number }];
      expect(begunAt).toBeGreaterThanOrEqual(before);
      expect(begunAt).toBeLessThanOrEqual(Temporal.Now.instant().epochMilliseconds);
    },
  );

  it("passes on why and where to answer when they are given", async () => {
    const { worker, as } = setUp();
    const body = { ...FROM_HOST, reason: "plan_full", replyTo: ADDRESS };
    expect((await as(ASKER, "POST", TICKETS, body)).status).toBe(201);
    expect(opened(worker.calls)).toEqual([
      expect.objectContaining({
        about: { page: "guests", reason: "plan_full" },
        replyTo: ADDRESS,
      }),
    ]);
  });

  it("names a vendor's listing for any member of its organisation, and no subject where it has none", async () => {
    const { worker, as } = setUp();
    for (const orgId of [ORG, ORG_UNLISTED, undefined]) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const res = await as(ASKER, "POST", TICKETS, { ...FROM_VENDOR, orgId });
      expect(res.status).toBe(201);
    }
    expect(opened(worker.calls)).toEqual([
      expect.objectContaining({
        sender: "vendor",
        about: { page: "listing", subject: { id: LISTING, name: LISTING_NAME } },
      }),
      expect.objectContaining({ sender: "vendor", about: { page: "listing" } }),
      expect.objectContaining({ sender: "vendor", about: { page: "listing" } }),
    ]);
  });

  it("names no subject for an organisation whose claim to a listing no operator has confirmed", async () => {
    const { db, worker, as } = setUp();
    db.update(directoryVendors)
      .set({ ownerOrgId: null, reviewOrgId: ORG })
      .where(eq(directoryVendors.id, LISTING))
      .run();
    expect((await as(ASKER, "POST", TICKETS, { ...FROM_VENDOR, orgId: ORG })).status).toBe(201);
    expect(opened(worker.calls)).toEqual([
      expect.objectContaining({ sender: "vendor", about: { page: "listing" } }),
    ]);
  });

  it("sends a listing's name as one line, and no subject for a name that shows nothing", async () => {
    const { db, worker, as } = setUp();
    for (const name of ["Hillside\nBlooms", "\u200B\n"]) {
      db.update(directoryVendors).set({ name }).where(eq(directoryVendors.id, LISTING)).run();
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect((await as(ASKER, "POST", TICKETS, { ...FROM_VENDOR, orgId: ORG })).status).toBe(201);
    }
    expect(opened(worker.calls)).toEqual([
      expect.objectContaining({
        about: { page: "listing", subject: { id: LISTING, name: "Hillside Blooms" } },
      }),
      expect.objectContaining({ about: { page: "listing" } }),
    ]);
  });

  it.each([
    ["an unknown wedding", { ...FROM_HOST, weddingId: "wed_nowhere" }, 404, "wedding_not_found"],
    ["a deleted wedding", { ...FROM_HOST, weddingId: WED_GONE }, 404, "wedding_not_found"],
    ["an organisation not theirs", { ...FROM_VENDOR, orgId: ORG_ELSEWHERE }, 403, "not_org_member"],
    ["a host with an organisation", { ...FROM_HOST, orgId: ORG }, 400, "bad_request"],
    ["a vendor with a wedding", { ...FROM_VENDOR, weddingId: WED }, 400, "bad_request"],
    ["no portal", { ...FROM_HOST, as: undefined }, 400, "bad_request"],
    ["no key", { ...FROM_HOST, sendKey: undefined }, 400, "bad_request"],
    ["an empty key", { ...FROM_HOST, sendKey: "" }, 400, "bad_request"],
    ["a key of 257 characters", { ...FROM_HOST, sendKey: "k".repeat(257) }, 400, "bad_request"],
    ["no text", { ...FROM_HOST, text: undefined }, 400, "bad_request"],
    ["no page", { ...FROM_HOST, page: undefined }, 400, "bad_request"],
    ["a reason nobody knows", { ...FROM_HOST, reason: "bored" }, 400, "bad_request"],
    ["an address that is no text", { ...FROM_HOST, replyTo: [ADDRESS] }, 400, "bad_request"],
    ["no JSON", "not json", 400, "bad_request"],
  ])("refuses %s, and calls no Worker", async (_what, body, status, error) => {
    const { worker, as } = setUp();
    expect(await answered(await as(ASKER, "POST", TICKETS, body))).toEqual({
      status,
      body: { error },
    });
    expect(worker.calls).toEqual([]);
  });

  it("refuses a wedding the caller holds no seat on, and calls no Worker", async () => {
    const { worker, as } = setUp();
    const res = await as(STRANGER, "POST", TICKETS, { ...FROM_HOST, weddingId: WED });
    expect(await answered(res)).toEqual({ status: 403, body: { error: "forbidden" } });
    expect(worker.calls).toEqual([]);
  });

  it("is 401 and calls no Worker when this cookie's session has gone by the last check, whatever other session the person holds", async () => {
    let endSession = () => {};
    const { db, worker, as, cookieOf } = setUp({
      orgMembership: async () => {
        endSession();
        return "member";
      },
    });
    await cookieOf(ASKER);
    const [here] = db.select().from(organiserSessions).all();
    await seedOrganiserSession(db, ASKER);
    endSession = () =>
      void db.delete(organiserSessions).where(eq(organiserSessions.id, here!.id)).run();
    const res = await as(ASKER, "POST", TICKETS, { ...FROM_VENDOR, orgId: ORG });
    expect(await answered(res)).toEqual({ status: 401, body: { error: "unauthorised" } });
    expect(db.select().from(organiserSessions).all()).toHaveLength(1);
    expect(worker.calls).toEqual([]);
  });

  it("checks the session, the wedding and the seat in one statement on the primary, and says nothing of the wedding once the session has gone", async () => {
    const reads: string[][] = [];
    let endSession = () => {};
    const { db, worker, send } = setUp({
      fromPrimary: async (read) => {
        endSession();
        const statements = recordStatements(db);
        const rows = await read();
        reads.push(statements.map((statement) => statement.sql));
        return rows;
      },
    });
    const ask = async (profile: string, weddingId: string) =>
      send("POST", TICKETS, {
        headers: { cookie: `cire_org_session=${await seedOrganiserSession(db, profile)}` },
        body: { ...FROM_HOST, weddingId, expectedProfile: profile },
      });
    expect((await ask(ASKER, WED)).status).toBe(201);
    expect(reads).toHaveLength(1);
    expect(reads[0]).toHaveLength(1);
    for (const table of ["organiser_sessions", "weddings", "wedding_hosts"]) {
      expect(reads[0]?.[0]).toContain(`"${table}"`);
    }
    worker.calls.length = 0;
    endSession = () => void db.delete(organiserSessions).run();
    for (const weddingId of [WED, WED_GONE, "wed_nowhere"]) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect(await answered(await ask(STRANGER, weddingId))).toEqual({
        status: 401,
        body: { error: "unauthorised" },
      });
    }
    expect(worker.calls).toEqual([]);
  });

  it("sends the Worker a key of the session's own: one for each key of the browser's, another in another session, and never the browser's", async () => {
    const { db, worker, as, send } = setUp();
    const keysOf = () =>
      (opened(worker.calls) as { readonly sendKey: string }[]).map(({ sendKey }) => sendKey);
    for (const body of [FROM_HOST, FROM_HOST, { ...FROM_HOST, sendKey: "key_other" }]) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect((await as(ASKER, "POST", TICKETS, body)).status).toBe(201);
    }
    const cookie = `cire_org_session=${await seedOrganiserSession(db, ASKER)}`;
    const elsewhere = await send("POST", TICKETS, {
      headers: { cookie },
      body: { ...FROM_HOST, ...MINE },
    });
    expect(elsewhere.status).toBe(201);
    const [first, again, other, later] = keysOf();
    expect(again).toBe(first!);
    expect(new Set([first, other, later, "key_host", "key_other"]).size).toBe(5);
  });

  it("asks the primary once, by keys no wedding or listing has where none is named", async () => {
    const reads: unknown[] = [];
    const { db, as, cookieOf } = setUp({
      fromPrimary: async (read) => {
        const statements = recordStatements(db);
        const rows = await read();
        reads.push(...statements.map(({ params }) => params));
        return rows;
      },
    });
    await cookieOf(ASKER);
    const [session] = db.select().from(organiserSessions).all();
    expect((await as(ASKER, "POST", TICKETS, FROM_HOST)).status).toBe(201);
    expect(reads).toEqual([["", "", session!.id]]);
  });

  it("takes a key of 256 characters", async () => {
    const { as } = setUp();
    const body = { ...FROM_HOST, sendKey: "k".repeat(256) };
    expect((await as(ASKER, "POST", TICKETS, body)).status).toBe(201);
  });

  it("takes a body of 32 KiB and refuses a longer one with 413, as a message does", async () => {
    const { worker, as } = setUp();
    const padded = (body: object, bytes: number) => {
      const bare = JSON.stringify({ ...body, ...MINE, pad: "" });
      return JSON.stringify({ ...body, ...MINE, pad: "a".repeat(bytes - bare.length) });
    };
    expect((await as(ASKER, "POST", TICKETS, padded(FROM_HOST, MAX_BODY))).status).toBe(201);
    const messages = `${TICKETS}/ticket_1/messages`;
    expect((await as(ASKER, "POST", messages, padded(MORE, MAX_BODY))).status).toBe(200);
    worker.calls.length = 0;
    for (const [path, body] of [
      [TICKETS, FROM_HOST],
      [messages, MORE],
      [`${TICKETS}/ticket_1/close`, {}],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      const res = await as(ASKER, "POST", path, padded(body, MAX_BODY + 1));
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await answered(res)).toEqual({ status: 413, body: { error: "Payload too large" } });
    }
    expect(worker.calls).toEqual([]);
  });
});

const METHODS: readonly [SupportMethod, string, string, unknown, string][] = [
  ["list", "GET", `${TICKETS}?as=host`, undefined, "list"],
  ["open", "POST", TICKETS, FROM_HOST, "open"],
  ["read", "GET", `${TICKETS}/ticket_1`, undefined, "read"],
  ["writeAgain", "POST", `${TICKETS}/ticket_1/messages`, MORE, "write_again"],
  ["close", "POST", `${TICKETS}/ticket_1/close`, {}, "close"],
];

describe("what a refusal of the Worker's answers", () => {
  const REFUSALS = [
    ["bad_request", 400, "bad_request"],
    ["not_found", 404, "not_found"],
    ["too_many", 429, "too_many"],
    ["ticket_full", 409, "ticket_full"],
    ["off", 404, "support_off"],
    ["unavailable", 503, "support_unavailable"],
  ] as const;

  it.each(METHODS)("%s", async (method, verb, path, body, operation) => {
    for (const [error, status, word] of REFUSALS) {
      const { as } = setUp({
        worker: fakeSupportWorker({ [method]: () => ({ ok: false, error }) }),
      });
      // oxlint-disable-next-line no-await-in-loop -- one counter, read before and after
      const before = await counterValue(CIRE_METRICS.supportCalls, { operation, outcome: error });
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await answered(await as(ASKER, verb, path, body))).toEqual({
        status,
        body: { error: word },
      });
      expect(
        // oxlint-disable-next-line no-await-in-loop -- as above
        await counterValue(CIRE_METRICS.supportCalls, { operation, outcome: error }),
      ).toBe(before + 1);
    }
  });

  it.each(METHODS)("%s is 503 for each way it can fail", async (method, verb, path, body) => {
    const apps: SetUp[] = [
      ...WAYS_TO_FAIL.map(([, answer]) =>
        setUp({ worker: fakeSupportWorker({ [method]: answer }) }),
      ),
      setUp({ support: { binding: null } }),
    ];
    for (const { as } of apps) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect(await answered(await as(ASKER, verb, path, body))).toEqual({
        status: 503,
        body: { error: "support_unavailable" },
      });
    }
  });
});

describe("a person's own tickets", () => {
  const ABOUT = { page: "guests", subject: { id: WED, name: WED_NAME }, reason: "plan_full" };

  async function withTickets() {
    const set = setUp();
    await set.as(ASKER, "POST", TICKETS, { ...FROM_HOST, weddingId: WED, reason: "plan_full" });
    await set.as(ASKER, "POST", TICKETS, FROM_VENDOR);
    const [host] = opened(set.worker.calls) as [{ begunAt: number }];
    set.worker.calls.length = 0;
    return { ...set, begunAt: host.begunAt };
  }

  it("are listed in the portal they were sent from, with what the person wrote and when, and nothing else", async () => {
    const { as, begunAt } = await withTickets();
    const [host, vendor] = [
      await as(ASKER, "GET", `${TICKETS}?as=host`),
      await as(ASKER, "GET", `${TICKETS}?as=vendor`),
    ];
    expect(await answered(host)).toEqual({
      status: 200,
      body: {
        tickets: [
          {
            id: "ticket_1",
            reference: "CS-222222",
            status: "new",
            about: ABOUT,
            createdAt: begunAt,
            lastMessageAt: begunAt + 5,
            unread: false,
          },
        ],
      },
    });
    expect(await jsonBody(vendor)).toMatchObject({ tickets: [{ id: "ticket_2" }] });
  });

  it("are listed as answered and unread until their answer is read", async () => {
    const { worker, as } = await withTickets();
    worker.reply("ticket_1", ANSWER, 9_000);
    const list = async () => jsonBody(await as(ASKER, "GET", `${TICKETS}?as=host`));
    const ticket = { id: "ticket_1", status: "answered", lastMessageAt: 9_000 };
    expect(await list()).toMatchObject({ tickets: [{ ...ticket, unread: true }] });
    expect(await jsonBody(await as(ASKER, "GET", `${TICKETS}/ticket_1`))).toMatchObject({
      ticket,
      messages: [
        { author: "customer" },
        { id: "msg_reply_ticket_1", author: "support", text: ANSWER, createdAt: 9_000 },
      ],
    });
    expect(await list()).toMatchObject({ tickets: [{ ...ticket, unread: false }] });
  });

  it("are read whole, with every message in order", async () => {
    const { as, begunAt } = await withTickets();
    expect(await answered(await as(ASKER, "GET", `${TICKETS}/ticket_1`))).toEqual({
      status: 200,
      body: {
        ticket: {
          id: "ticket_1",
          reference: "CS-222222",
          status: "new",
          about: ABOUT,
          createdAt: begunAt,
          lastMessageAt: begunAt + 5,
        },
        messages: [{ id: "msg_ticket_1", author: "customer", text: WORDS, createdAt: begunAt + 5 }],
      },
    });
  });

  it("take another message and are closed, as the person who asks", async () => {
    const { worker, as } = await withTickets();
    const more = await as(ASKER, "POST", `${TICKETS}/ticket_1/messages`, {
      ...MORE,
      profile: STRANGER,
      ticket: "ticket_2",
    });
    const close = await as(ASKER, "POST", `${TICKETS}/ticket_1/close`);
    expect(await answered(more)).toEqual({ status: 200, body: { ok: true } });
    expect(await answered(close)).toEqual({ status: 200, body: { ok: true } });
    expect(worker.calls).toEqual([
      { method: "writeAgain", input: { profile: ASKER, ticket: "ticket_1", ...MORE } },
      { method: "close", input: { profile: ASKER, ticket: "ticket_1" } },
    ]);
  });

  it.each([
    ["without its key", { text: WORDS }],
    ["without its text", { sendKey: "key_more" }],
    ["whose text is a number", { ...MORE, text: 4 }],
    ["that is a list", "[]"],
    ["that is no JSON", "not json"],
  ])("take no message %s", async (_what, body) => {
    const { worker, as } = await withTickets();
    const res = await as(ASKER, "POST", `${TICKETS}/ticket_1/messages`, body);
    expect(await answered(res)).toEqual({ status: 400, body: { error: "bad_request" } });
    expect(worker.calls).toEqual([]);
  });

  it("are not in a co-host's list, nor in their count", async () => {
    const { as } = await withTickets();
    expect(await jsonBody(await as(COHOST, "GET", `${TICKETS}?as=host`))).toEqual({ tickets: [] });
    expect(await jsonBody(await as(COHOST, ...SUMMARY))).toEqual({ on: true, unread: 0 });
  });

  it.each([
    ["GET", "", undefined],
    ["POST", "/messages", MORE],
    ["POST", "/close", undefined],
  ])(
    "answer anyone else %s /:id%s as a ticket that does not exist does, byte for byte",
    async (method, path, body) => {
      const { as } = await withTickets();
      const theirs = await whole(await as(COHOST, method, `${TICKETS}/ticket_1${path}`, body));
      const nobodys = await whole(await as(COHOST, method, `${TICKETS}/ticket_9${path}`, body));
      expect(theirs).toEqual(nobodys);
      expect({ status: theirs.status, body: theirs.body }).toEqual({
        status: 404,
        body: '{"error":"not_found"}',
      });
    },
  );
});

describe("someone signed in again whose removal the queue still holds", () => {
  const BEFORE = 1_500;
  const OLD = `${TICKETS}/ticket_1`;
  const NEW = `${TICKETS}/ticket_2`;
  const NOT_FOUND = { status: 404, body: { error: "not_found" } };
  const DONE = { status: 200, body: { ok: true } };
  const FORGET = {
    method: "forgetPeople" as const,
    input: { people: [{ profile: ASKER, before: BEFORE }] },
  };

  const SERVED: readonly [SupportMethod, string, string, unknown, object][] = [
    ["unread", ...SUMMARY, { status: 200, body: { on: true, unread: 1 } }],
    ["list", "GET", `${TICKETS}?as=host`, undefined, { body: { tickets: [{ id: "ticket_2" }] } }],
    ["read", "GET", OLD, undefined, NOT_FOUND],
    ["read", "GET", NEW, undefined, { status: 200, body: { ticket: { id: "ticket_2" } } }],
    ["writeAgain", "POST", `${OLD}/messages`, MORE, NOT_FOUND],
    ["writeAgain", "POST", `${NEW}/messages`, MORE, DONE],
    ["close", "POST", `${OLD}/close`, undefined, NOT_FOUND],
    ["close", "POST", `${NEW}/close`, undefined, DONE],
  ];

  const queue = (db: TestDb, kind: string, id: string, answeredAt: number | null = null) =>
    void db.run(
      sql`INSERT INTO support_forgets (kind, id, asked_at, answered_at) VALUES (${kind}, ${id}, ${BEFORE}, ${answeredAt})`,
    );

  const withTwo = async ({
    answers,
    support,
  }: { answers?: Answers; support?: Partial<SupportConfig> } = {}) => {
    const set = setUp({ worker: fakeSupportWorker(answers), ...(support && { support }) });
    for (const begunAt of [1_000, 2_000]) {
      // oxlint-disable-next-line no-await-in-loop -- one ticket at a time
      await set.worker.binding.open({
        profile: ASKER,
        sender: "host",
        sendKey: `key_${begunAt}`,
        text: WORDS,
        about: { page: "guests" },
        begunAt,
      });
    }
    for (const id of ["ticket_1", "ticket_2"]) set.worker.reply(id, ANSWER, 9_000);
    set.worker.calls.length = 0;
    return set;
  };

  const rows = (db: TestDb) => db.all(sql`SELECT * FROM support_forgets`);

  it.each(SERVED)(
    "%s by %s %s: the Worker deletes what the removal took first, then answers, and the row is left to the queue",
    async (method, verb, path, body, answer) => {
      for (const answeredAt of [null, 5]) {
        // oxlint-disable no-await-in-loop -- one app at a time
        const { db, worker, as } = await withTwo();
        queue(db, "person", ASKER, answeredAt);
        const before = rows(db);
        expect(await answered(await as(ASKER, verb, path, body))).toMatchObject(answer);
        // oxlint-enable no-await-in-loop
        expect(worker.calls).toEqual([FORGET, { method, input: expect.any(Object) }]);
        expect(rows(db)).toEqual(before);
      }
    },
  );

  it.each(WAYS_TO_FAIL)(
    "is told that support is unavailable where that ask %s, and nothing is served or written",
    async (_what, forgetPeople) => {
      for (const [, verb, path, body] of SERVED) {
        // oxlint-disable no-await-in-loop -- one app at a time
        const { db, worker, as } = await withTwo({ answers: { forgetPeople } });
        queue(db, "person", ASKER);
        let res: Response | undefined;
        const logs = await captureLogs(async () => {
          res = await as(ASKER, verb, path, body);
        });
        expect(await answered(res!)).toEqual(
          path === SUMMARY[1]
            ? { status: 200, body: { on: false, unread: 0, failed: true } }
            : { status: 503, body: { error: "support_unavailable" } },
        );
        // oxlint-enable no-await-in-loop
        expect(worker.calls).toEqual([FORGET]);
        expect(logs.match(/ERROR/g)).toHaveLength(1);
        expect(logs).toContain("Musubi support forget failed");
        expect(logs).toContain('{"operation":"forget_people","reason":"');
        expect(logs).not.toContain(ASKER);
      }
    },
  );

  it("costs no call where the row is another person's, or a wedding's", async () => {
    for (const [method, verb, path, body] of SERVED) {
      // oxlint-disable no-await-in-loop -- one app at a time
      const { db, worker, as } = await withTwo();
      queue(db, "person", COHOST);
      queue(db, "wedding", ASKER);
      expect((await as(ASKER, verb, path, body)).status).toBe(200);
      // oxlint-enable no-await-in-loop
      expect(worker.calls.map((call) => call.method)).toEqual([method]);
    }
  });

  it("is looked for only where a support Worker is expected", async () => {
    for (const expected of [true, false]) {
      // oxlint-disable no-await-in-loop -- one app at a time
      const { db, worker, as, cookieOf } = await withTwo({ support: { expected } });
      queue(db, "person", ASKER);
      await cookieOf(ASKER);
      const statements = recordStatements(db);
      expect((await as(ASKER, "GET", NEW)).status).toBe(200);
      // oxlint-enable no-await-in-loop
      const reads = statements.filter(({ sql: text }) => text.includes("support_forgets"));
      expect([reads.length, worker.calls.length]).toEqual(expected ? [1, 2] : [0, 1]);
    }
  });

  it("is not looked for where a ticket is opened, which begins after any removal", async () => {
    const { db, worker, as } = await withTwo();
    queue(db, "person", ASKER);
    expect((await as(ASKER, "POST", TICKETS, FROM_HOST)).status).toBe(201);
    expect(worker.calls.map(({ method }) => method)).toEqual(["open"]);
  });

  it("is served nothing where the queue cannot be read", async () => {
    const { db, worker, as } = await withTwo();
    const failing = failStatements(db, (text) => text.includes("support_forgets"));
    for (const [, verb, path, body] of SERVED) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect((await as(ASKER, verb, path, body)).status).toBe(500);
    }
    expect(failing.failed()).toBe(SERVED.length);
    expect(worker.calls).toEqual([]);
  });
});

describe("what leaves the process", () => {
  it("counts each call the Worker answers, and names its span, with the outcome", async () => {
    const { as } = setUp();
    const calls: readonly (readonly [string, string, string, unknown])[] = [
      ["open", "POST", TICKETS, FROM_HOST],
      ["unread", "GET", "/api/support?as=host", undefined],
      ["list", "GET", `${TICKETS}?as=host`, undefined],
      ["read", "GET", `${TICKETS}/ticket_1`, undefined],
      ["write_again", "POST", `${TICKETS}/ticket_1/messages`, MORE],
      ["close", "POST", `${TICKETS}/ticket_1/close`, undefined],
    ];
    for (const [operation, method, path, body] of calls) {
      const attributes = { operation, outcome: "ok" };
      // oxlint-disable-next-line no-await-in-loop -- one counter, read before and after
      const before = await counterValue(CIRE_METRICS.supportCalls, attributes);
      // oxlint-disable-next-line no-await-in-loop -- as above
      const spans = await captureSpans(() => as(ASKER, method, path, body));
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await counterValue(CIRE_METRICS.supportCalls, attributes)).toBe(before + 1);
      const own = spans.filter(({ name }) => name === `cire.support.${operation}`);
      expect(own.map((span) => span.attributes.outcome)).toEqual(["ok"]);
    }
  });

  it("holds no text, address, name, reference or id in a log line, a span or an error, whatever fails", async () => {
    const failing = Object.fromEntries(
      METHODS.map(([method]) => [
        method,
        () => {
          throw new Error(`${ASKER} ${WED} ${LISTING} CS-222222 ${WORDS} ${ADDRESS}`);
        },
      ]),
    );
    const unread = setUp();
    const apps = [
      setUp(),
      setUp({ worker: fakeSupportWorker(failing) }),
      setUp({ support: { binding: null } }),
      unread,
    ];
    const check = failStatements(unread.db, (text) => text.includes("subsec"));
    const bodies: string[] = [];
    const failed: number[] = [];
    let spans: unknown;
    const logs = await captureLogs(async () => {
      spans = await captureSpans(async () => {
        for (const { db, as } of apps) {
          for (const [method, path, body] of [
            ...ROUTES,
            ["POST", TICKETS, { ...FROM_HOST, weddingId: WED, replyTo: ADDRESS }],
            ["POST", TICKETS, { ...FROM_VENDOR, orgId: ORG, replyTo: ADDRESS }],
            ["POST", TICKETS, { ...FROM_HOST, weddingId: "wed_nowhere" }],
          ] as const) {
            // oxlint-disable-next-line no-await-in-loop -- one request at a time
            const res = await as(ASKER, method, path, body);
            if (db === unread.db && path === TICKETS && method === "POST") failed.push(res.status);
            // oxlint-disable-next-line no-await-in-loop -- as above
            if (res.status >= 400) bodies.push(await res.text());
          }
        }
      });
    });
    expect(check.failed()).toBe(4);
    expect(failed).toEqual([500, 500, 500, 500]);
    expect(logs).toContain("Musubi support call failed");
    for (const [, , , , operation] of METHODS) {
      expect(logs).toContain(`{"operation":"${operation}","reason":"threw"}`);
      expect(logs).toContain(`{"operation":"${operation}","reason":"not_bound"}`);
    }
    const out = [logs, JSON.stringify(spans), ...bodies].join("\n");
    for (const kept of [
      ASKER,
      WED,
      WED_NAME,
      LISTING,
      LISTING_NAME,
      ORG,
      "CS-222222",
      WORDS,
      ADDRESS,
      "ticket_1",
    ]) {
      expect(out).not.toContain(kept);
    }
  });
});
