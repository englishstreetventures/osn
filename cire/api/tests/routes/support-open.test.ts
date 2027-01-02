import { describe, expect, it, setSystemTime } from "bun:test";

import { families } from "@cire/db";
import { createRateLimiter, type RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import type { TurnstileVerifier } from "@shared/turnstile";
import { Effect } from "effect";

import { type AppOptions, createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { SupportConfig } from "../../src/lib/support-worker";
import { CIRE_METRICS } from "../../src/metrics";
import { RateLimiterUnbound } from "../../src/middleware/rate-limit";
import { createSupportOpenRoutes } from "../../src/routes/support-open";
import {
  appRequest,
  failStatements,
  jsonBody,
  mintSession,
  recordStatements,
  TEST_CF_IP,
  TEST_ORIGIN,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { counterValue } from "../test-helpers/metrics-harness";
import { fakeSupportWorker } from "../test-helpers/support-worker";
import { insertWedding } from "../test-helpers/wedding";

const INVITE = TEST_ORIGIN;
const LANDING = "http://localhost:4320";
const FOREIGN = "https://elsewhere.example";
const OPEN = "/api/support/open";
const ALLOWED = "Access-Control-Allow-Origin";
const MAX_BODY = 32 * 1024;

const WED = "wed_mine";
const WED_NAME = "Ana and Ben";
const SLUG = "mine-and-yours";
const SLUG_GONE = "gone-for-good";
const SEND_KEY = "00000000-0000-4000-8000-000000000001";
const WORDS = "The page will not load";
const ADDRESS = "guest@example.test";
const TOKEN = "token-solved-once";

const COMMON = { sendKey: SEND_KEY, text: WORDS, replyTo: ADDRESS, turnstileToken: TOKEN };
const FROM_GUEST = { ...COMMON, from: "guest", slug: SLUG, page: "invite" };
const FROM_SIGNED_OUT = { ...COMMON, from: "signed_out", page: "help" };

const KINDS = [
  ["a guest's", INVITE, FROM_GUEST],
  ["a signed-out person's", LANDING, FROM_SIGNED_OUT],
] as const;

type Worker = ReturnType<typeof fakeSupportWorker>;

const UNBOUND: RateLimiterBackend = {
  check: async () => {
    throw new RateLimiterUnbound("SUPPORT_OPEN_RATE_LIMITER");
  },
};

interface Spent {
  readonly reads: string[];
  readonly sends: string[];
  readonly tokens: (string | null | undefined)[][];
}

const NOTHING: Spent = { reads: [], sends: [], tokens: [] };

const counting = (keys: string[], allowed: boolean): RateLimiterBackend => ({
  check: async (key) => {
    keys.push(key);
    return allowed;
  },
});

const verifying = (tokens: Spent["tokens"]): TurnstileVerifier => ({
  verify: async (token, remoteip) => {
    tokens.push([token, remoteip]);
    return token === TOKEN
      ? { ok: true, errorCodes: [] }
      : { ok: false, errorCodes: ["invalid-input-response"] };
  },
});

function setUp({
  worker = fakeSupportWorker(),
  support,
  allowed = true,
  ...options
}: {
  worker?: Worker;
  support?: Partial<SupportConfig>;
  allowed?: boolean;
} & Omit<AppOptions, "support"> = {}) {
  const db = createDb(":memory:");
  insertWedding(db, { id: WED, slug: SLUG, displayName: WED_NAME, owners: ["usr_host"] });
  insertWedding(db, {
    id: "wed_gone",
    slug: SLUG_GONE,
    displayName: "A deleted wedding",
    deletedAt: Temporal.Now.instant(),
  });
  const spent: Spent = { reads: [], sends: [], tokens: [] };
  const app = createApp(db, {
    marketingOrigin: LANDING,
    support: { binding: worker.binding, expected: true, open: true, ...support },
    supportLimiter: counting(spent.reads, allowed),
    supportOpenLimiter: counting(spent.sends, allowed),
    supportTurnstileVerifier: verifying(spent.tokens),
    ...options,
  });
  const ask = (headers: Record<string, string> = {}) => appRequest(app, OPEN, { headers });
  const send = (origin: string | null, body: unknown, headers?: Record<string, string>) =>
    Promise.resolve(app.fetch(post(origin, body, headers)));
  return { db, app, worker, spent, ask, send };
}

const post = (origin: string | null, body: unknown, more: Record<string, string> = {}): Request => {
  const headers = new Headers({
    "content-type": "application/json",
    "cf-connecting-ip": TEST_CF_IP,
    ...more,
  });
  if (origin !== null) headers.set("origin", origin);
  return new Request(`http://localhost${OPEN}`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
};

const answered = async (res: Response) => ({ status: res.status, body: await jsonBody(res) });

const opened = ({ calls }: Worker) =>
  calls.filter(({ method }) => method === "openSignedOut").map(({ input }) => input);

const statusCalls = ({ calls }: Worker) => calls.filter(({ method }) => method === "status").length;

const preflight = (path: string, origin: string, method = "POST") => ({
  path,
  init: {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": method,
      "Access-Control-Request-Headers": "content-type",
    },
  },
});

describe("the landing's origin in a browser", () => {
  it("may preflight, read and post to the open form", async () => {
    const { app } = setUp();
    const { path, init } = preflight(OPEN, LANDING);
    const asked = await appRequest(app, path, init);
    const read = await appRequest(app, `${OPEN}?from=help`, { headers: { Origin: LANDING } });
    const posted = await app.fetch(post(LANDING, FROM_SIGNED_OUT));
    expect(asked.status).toBe(204);
    expect([asked, read, posted].map((res) => res.headers.get(ALLOWED))).toEqual([
      LANDING,
      LANDING,
      LANDING,
    ]);
    expect(posted.status).toBe(201);
  });

  it("is the one origin the open form admits besides the apps' own", async () => {
    const { app } = setUp();
    const { path, init } = preflight(OPEN, FOREIGN);
    const asked = await appRequest(app, path, init);
    const read = await appRequest(app, OPEN, { headers: { Origin: FOREIGN } });
    const posted = await app.fetch(post(FOREIGN, FROM_SIGNED_OUT));
    expect([asked, read, posted].map((res) => res.headers.get(ALLOWED))).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("may call no other route of cire-api", async () => {
    const { app } = setUp();
    const mounted = app.routes.map((route) => ({
      path: route.path.replace(/:[^/]+/g, "x").replace("*", "x"),
      method: route.method,
    }));
    expect(mounted.length).toBeGreaterThan(100);
    const near = ["/x", "/", "x"].map((more) => ({ path: `${OPEN}${more}`, method: "POST" }));
    for (const { path, method } of [...mounted, ...near]) {
      if (path === OPEN) continue;
      const res = await appRequest(app, path, preflight(path, LANDING, method).init);
      expect([path, res.headers.get(ALLOWED)]).toEqual([path, null]);
    }
    const sent = await appRequest(app, "/api/support/tickets", {
      method: "POST",
      headers: { Origin: LANDING },
      body: "{}",
    });
    expect([sent.status, sent.headers.get(ALLOWED)]).toEqual([403, null]);
  });
});

describe("a send from the wrong place", () => {
  it.each([
    ["no Origin", null, "missing"],
    ["a foreign one", FOREIGN, "mismatch"],
    ["the landing's with a slash", `${LANDING}/`, "mismatch"],
    ["an opaque one", "null", "mismatch"],
  ] as const)("with %s is 403, counted, and asks nothing", async (_, origin, reason) => {
    const { send, spent, worker } = setUp();
    const before = await counterValue(CIRE_METRICS.originGuardRejections, { reason });
    for (const body of [FROM_GUEST, FROM_SIGNED_OUT]) {
      expect(await answered(await send(origin, body))).toEqual({
        status: 403,
        body: { error: "forbidden" },
      });
    }
    const after = await counterValue(CIRE_METRICS.originGuardRejections, { reason });
    expect(after - before).toBe(2);
    expect(spent).toEqual(NOTHING);
    expect(worker.calls).toEqual([]);
  });

  it.each([
    ["a guest's from the landing", LANDING, FROM_GUEST],
    ["a signed-out person's from the invite", INVITE, FROM_SIGNED_OUT],
  ] as const)(
    "%s is 403, counted, and asks neither Turnstile nor the Worker",
    async (_, origin, body) => {
      const { send, spent, worker } = setUp();
      const reason = "mismatch";
      const before = await counterValue(CIRE_METRICS.originGuardRejections, { reason });
      expect(await answered(await send(origin, body))).toEqual({
        status: 403,
        body: { error: "forbidden" },
      });
      expect((await counterValue(CIRE_METRICS.originGuardRejections, { reason })) - before).toBe(1);
      expect(spent).toEqual({ ...NOTHING, sends: [TEST_CF_IP] });
      expect(worker.calls).toEqual([]);
    },
  );
});

describe("an origin this tier does not name", () => {
  const routesFor = (
    origins: Parameters<typeof createSupportOpenRoutes>[1]["origins"],
  ): ReturnType<typeof createSupportOpenRoutes> => {
    const limiter = createRateLimiter({ maxRequests: 100, windowMs: 60_000 });
    return createSupportOpenRoutes(createDb(":memory:"), {
      origins,
      support: { binding: fakeSupportWorker().binding, expected: true, open: true },
      botCheck: "not-needed",
      turnstileVerifier: null,
      limiters: { read: limiter, send: limiter },
    });
  };
  const isRefused = async (origins: Parameters<typeof routesFor>[0]) => {
    const app = routesFor(origins);
    const [guest, signedOut] = await Promise.all([
      app.handle(post(INVITE, FROM_GUEST)),
      app.handle(post(LANDING, FROM_SIGNED_OUT)),
    ]);
    return { guest: guest.status === 403, signedOut: signedOut.status === 403 };
  };

  it.each([undefined, ""])("refuses its own kind of send alone when it is %p", async (missing) => {
    expect(await isRefused({ guest: missing, signed_out: LANDING })).toEqual({
      guest: true,
      signedOut: false,
    });
    expect(await isRefused({ guest: INVITE, signed_out: missing })).toEqual({
      guest: false,
      signedOut: true,
    });
  });

  it("refuses a send with an empty Origin, even where none is named", async () => {
    const app = routesFor({ guest: "", signed_out: "" });
    expect((await app.handle(post("", FROM_GUEST))).status).toBe(403);
    expect((await app.handle(post(null, FROM_GUEST))).status).toBe(403);
  });

  it("names no origin in any answer where the landing's is set to nothing, to a request with no Origin or an empty one", async () => {
    const { app } = setUp({ marketingOrigin: "" });
    const read = await app.fetch(
      new Request(`http://localhost${OPEN}`, { headers: { "cf-connecting-ip": TEST_CF_IP } }),
    );
    const sent = await app.fetch(post(null, FROM_SIGNED_OUT));
    const empty = await app.fetch(post("", FROM_SIGNED_OUT));
    expect([read, sent, empty].map((res) => res.status)).toEqual([200, 403, 403]);
    expect([read, sent, empty].map((res) => res.headers.get(ALLOWED))).toEqual([null, null, null]);
  });
});

const WAYS_TO_FAIL: readonly [string, () => unknown][] = [
  [
    "throws",
    () => {
      throw new Error(`${ADDRESS} wrote ${WORDS}`);
    },
  ],
  ["answers outside its contract", () => ({ ok: "yes", words: WORDS })],
  ["refuses in words of its own", () => ({ ok: false, error: `${ADDRESS} may not` })],
  ["says it is unavailable", () => ({ ok: false, error: "unavailable" })],
  ["says it is off", () => ({ ok: false, error: "off" })],
];

const SHUT: readonly (readonly [string, Partial<Parameters<typeof setUp>[0]>])[] = [
  ["SUPPORT_OPEN is not true", { support: { open: false } }],
  ["no Worker is bound, though one is expected", { support: { binding: null } }],
  ["it has no Turnstile secret", { supportTurnstileVerifier: null }],
  [
    "it has no Turnstile secret and says the check is required",
    { supportTurnstileVerifier: null, supportBotCheck: "required" },
  ],
];

describe("while the form is off", () => {
  it.each(SHUT)(
    "because %s, the read says so and a send is 404, asking nothing",
    async (_, off) => {
      const { ask, send, spent, worker } = setUp(off);
      expect(await answered(await ask())).toEqual({ status: 200, body: { on: false } });
      for (const [, origin, body] of KINDS) {
        expect(await answered(await send(origin, body))).toEqual({
          status: 404,
          body: { error: "support_off" },
        });
      }
      expect(spent).toEqual(NOTHING);
      expect(worker.calls).toEqual([]);
    },
  );

  it("is off in an app told nothing of support", async () => {
    const app = createApp(createDb(":memory:"));
    expect(await answered(await appRequest(app, OPEN))).toEqual({
      status: 200,
      body: { on: false },
    });
    expect((await app.fetch(post(INVITE, FROM_GUEST))).status).toBe(404);
  });
});

describe("a tier where no check for a bot is needed", () => {
  it("is open with no Turnstile secret, and takes a send with no token", async () => {
    const { ask, send, worker } = setUp({
      supportTurnstileVerifier: null,
      supportBotCheck: "not-needed",
    });
    expect(await jsonBody(await ask())).toEqual({ on: true });
    const { turnstileToken: _, ...body } = FROM_GUEST;
    expect((await send(INVITE, body)).status).toBe(201);
    expect(opened(worker)).toHaveLength(1);
  });

  it("still checks the token where it holds a secret", async () => {
    const { send, worker } = setUp({ supportBotCheck: "not-needed" });
    const res = await send(INVITE, { ...FROM_GUEST, turnstileToken: "token-spent" });
    expect(await answered(res)).toEqual({ status: 403, body: { error: "turnstile_failed" } });
    expect(worker.calls).toEqual([]);
  });
});

describe("GET /api/support/open", () => {
  it("says the form may be offered, stores nothing in the browser, and is charged to the address under a key of its own", async () => {
    const { ask, spent, worker } = setUp();
    const res = await ask({ cookie: "cire_session=anything" });
    expect(await answered(res)).toEqual({ status: 200, body: { on: true } });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(spent).toEqual({ ...NOTHING, reads: [`open:${TEST_CF_IP}`] });
    expect(worker.calls).toEqual([{ method: "status", input: undefined }]);
  });

  it.each([
    ...WAYS_TO_FAIL,
    ["says the day is full", () => ({ ok: true, signedOutFull: true })],
    ["is older, and does not say whether the day is full", () => ({ ok: true })],
  ] as const)("says off, never an error, when the Worker %s", async (_, status) => {
    const { ask } = setUp({ worker: fakeSupportWorker({ status }) });
    expect(await answered(await ask())).toEqual({ status: 200, body: { on: false } });
  });

  it("is 429 past the limit, and 503 where there is no counter to ask, with no Worker asked", async () => {
    const over = setUp({ allowed: false });
    const refused = await over.ask();
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(await answered(refused)).toEqual({ status: 429, body: { error: "Too many requests" } });
    expect(over.worker.calls).toEqual([]);

    const unbound = setUp({ supportLimiter: UNBOUND });
    expect(await answered(await unbound.ask())).toEqual({
      status: 503,
      body: { error: "rate_limiter_unavailable" },
    });
    expect(unbound.worker.calls).toEqual([]);
  });

  it("is 429 for an address that cannot be read, which no limiter is asked about", async () => {
    const { ask, spent, worker } = setUp();
    expect((await ask({ "cf-connecting-ip": "nowhere" })).status).toBe(429);
    expect(spent).toEqual(NOTHING);
    expect(worker.calls).toEqual([]);
  });

  it("counts an IPv6 address by its /64, for a read and for a send", async () => {
    const { ask, send, spent } = setUp();
    for (const address of ["2001:db8:1:2::1", "2001:DB8:1:2:ffff:ffff:ffff:ffff"]) {
      const from = { "cf-connecting-ip": address };
      expect((await ask(from)).status).toBe(200);
      expect((await send(INVITE, FROM_GUEST, from)).status).toBe(201);
    }
    expect(spent.reads).toEqual(["open:2001:db8:1:2::/64", "open:2001:db8:1:2::/64"]);
    expect(spent.sends).toEqual(["2001:db8:1:2::/64", "2001:db8:1:2::/64"]);
  });

  it("holds up no one on another's call to the Worker", async () => {
    const waiting = Promise.withResolvers<unknown>();
    const answers = [waiting.promise, { ok: true, signedOutFull: false }];
    const worker = fakeSupportWorker({ status: () => answers.shift() });
    const { ask } = setUp({ worker });
    const first = ask();
    expect(await jsonBody(await ask())).toEqual({ on: true });
    waiting.resolve({ ok: true, signedOutFull: false });
    expect(await jsonBody(await first)).toEqual({ on: true });
    expect(statusCalls(worker)).toBe(2);
  });
});

describe("how long the Worker's status is kept", () => {
  const START = 1_900_000_000_000;

  it.each([
    ["a day with room", { ok: true, signedOutFull: false }, 60_000],
    ["a full day", { ok: true, signedOutFull: true }, 60_000],
    ["a refusal", { ok: false, error: "off" }, 10_000],
    ["an answer outside the contract", { ok: true }, 10_000],
  ] as const)("%s: %j for %d ms, and no longer", async (_, first, keptMs) => {
    const isOn = "signedOutFull" in first && !first.signedOutFull;
    const answers: unknown[] = [first, { ok: true, signedOutFull: isOn }];
    const worker = fakeSupportWorker({ status: () => answers.shift() });
    const { ask, spent } = setUp({ worker });
    const said: unknown[] = [];
    try {
      for (const after of [0, 1, keptMs - 1, keptMs]) {
        setSystemTime(START + after);
        said.push(await jsonBody(await ask()));
        said.push(statusCalls(worker));
      }
    } finally {
      setSystemTime();
    }
    expect(said).toEqual([{ on: isOn }, 1, { on: isOn }, 1, { on: isOn }, 1, { on: !isOn }, 2]);
    expect(spent.reads).toHaveLength(4);
  });

  it.each([
    [
      "room, after a newer call found the day full",
      { ok: true, signedOutFull: false },
      { ok: true, signedOutFull: true },
    ],
    [
      "a failure, after a newer call found room",
      { ok: false, error: "unavailable" },
      { ok: true, signedOutFull: false },
    ],
  ] as const)("keeps nothing of an older call that ends late with %s", async (_, older, newer) => {
    const waiting = Promise.withResolvers<unknown>();
    const answers: unknown[] = [waiting.promise, newer];
    const worker = fakeSupportWorker({ status: () => answers.shift() });
    const { ask } = setUp({ worker });
    const first = ask();
    const kept = { on: !newer.signedOutFull };
    expect(await jsonBody(await ask())).toEqual(kept);
    waiting.resolve(older);
    expect(await jsonBody(await first)).toEqual({ on: older.ok });
    expect(await jsonBody(await ask())).toEqual(kept);
    expect(statusCalls(worker)).toBe(2);
  });
});

describe("POST /api/support/open", () => {
  it("opens a guest's ticket with the wedding's id and name from the database, and answers with the reference alone", async () => {
    const { send, spent, worker } = setUp();
    const res = await send(INVITE, FROM_GUEST);
    expect(await answered(res)).toEqual({ status: 201, body: { reference: "CS-222222" } });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(spent).toEqual({ ...NOTHING, sends: [TEST_CF_IP], tokens: [[TOKEN, TEST_CF_IP]] });
    expect(worker.calls).toEqual([
      {
        method: "openSignedOut",
        input: {
          sendKey: SEND_KEY,
          sender: "guest",
          text: WORDS,
          about: { page: "invite", subject: { id: WED, name: WED_NAME } },
          replyTo: ADDRESS,
        },
      },
    ]);
  });

  it("opens a signed-out person's ticket with no subject", async () => {
    const { send, worker } = setUp();
    expect((await send(LANDING, FROM_SIGNED_OUT)).status).toBe(201);
    expect(worker.calls).toEqual([
      {
        method: "openSignedOut",
        input: {
          sendKey: SEND_KEY,
          sender: "signed_out",
          text: WORDS,
          about: { page: "help" },
          replyTo: ADDRESS,
        },
      },
    ]);
  });

  it("takes each page the two sites send from", async () => {
    const { send, worker } = setUp();
    for (const page of ["invite", "gifts"]) {
      expect((await send(INVITE, { ...FROM_GUEST, page })).status).toBe(201);
    }
    for (const page of ["help", "sign-in-host", "sign-in-vendor"]) {
      expect((await send(LANDING, { ...FROM_SIGNED_OUT, page })).status).toBe(201);
    }
    expect(opened(worker)).toEqual(
      ["invite", "gifts", "help", "sign-in-host", "sign-in-vendor"].map((page) =>
        expect.objectContaining({ about: expect.objectContaining({ page }) }),
      ),
    );
  });

  it("sends the Worker the same for a guest who holds a session as for one who does not", async () => {
    const { db, send, worker } = setUp();
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_mine",
        weddingId: WED,
        publicId: "ANA-2345",
        familyName: "The Household",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const { token } = await Effect.runPromise(
      mintSession("fam_mine", 3_600).pipe(Effect.provideService(DbService, db)),
    );
    expect((await send(INVITE, FROM_GUEST)).status).toBe(201);
    const statements = recordStatements(db);
    const res = await send(INVITE, FROM_GUEST, { cookie: `cire_session=${token}` });
    expect(res.status).toBe(201);
    const [without, withSession] = opened(worker);
    expect(withSession).toEqual(without);
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).not.toContain("families");
  });

  it("names no subject for a wedding whose name shows nothing", async () => {
    const { db, send, worker } = setUp();
    insertWedding(db, { id: "wed_blank", slug: "blank", displayName: "\u200B\n" });
    expect((await send(INVITE, { ...FROM_GUEST, slug: "blank" })).status).toBe(201);
    expect(opened(worker)).toEqual([expect.objectContaining({ about: { page: "invite" } })]);
  });

  it.each(["nobody-has-this", SLUG_GONE, SLUG.toUpperCase(), ` ${SLUG}`])(
    "is 404 for a guest whose invite is %j, unknown or deleted, and calls no Worker",
    async (slug) => {
      const { send, worker } = setUp();
      expect(await answered(await send(INVITE, { ...FROM_GUEST, slug }))).toEqual({
        status: 404,
        body: { error: "wedding_not_found" },
      });
      expect(worker.calls).toEqual([]);
    },
  );

  const without = (key: string, body: object) =>
    Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));

  it.each(KINDS)("is 400 for %s body of the wrong shape, and spends no token", async (...kind) => {
    const [, origin, body] = kind;
    const { send, spent, worker } = setUp();
    const wrong: readonly unknown[] = [
      "not json",
      "null",
      without("from", body),
      without("sendKey", body),
      without("text", body),
      without("replyTo", body),
      without("page", body),
      { ...body, name: "Ana" },
      { ...body, subject: { id: WED, name: "A name from the browser" } },
      { ...body, from: "host" },
      { ...body, page: "guests" },
      { ...body, page: body.from === "guest" ? "help" : "invite" },
      { ...body, text: 1 },
      { ...body, replyTo: [ADDRESS] },
      { ...body, turnstileToken: 1 },
      { ...body, sendKey: "" },
      { ...body, sendKey: "key_short" },
      { ...body, sendKey: `${SEND_KEY}0` },
      { ...body, sendKey: "00000000-0000-1000-8000-000000000001" },
      { ...body, sendKey: "00000000-0000-7000-8000-000000000001" },
      { ...body, sendKey: "00000000-0000-0000-0000-000000000000" },
      ...(body.from === "guest"
        ? [without("slug", body), { ...body, slug: "" }, { ...body, slug: 1 }]
        : [{ ...body, slug: SLUG }]),
    ];
    for (const sent of wrong) {
      expect([sent, await answered(await send(origin, sent))]).toEqual([
        sent,
        { status: 400, body: { error: "bad_request" } },
      ]);
    }
    expect(spent.tokens).toEqual([]);
    expect(worker.calls).toEqual([]);
  });

  it("takes the key a browser makes", async () => {
    const { send, worker } = setUp();
    const sendKey = crypto.randomUUID();
    expect((await send(INVITE, { ...FROM_GUEST, sendKey })).status).toBe(201);
    expect(opened(worker)).toEqual([expect.objectContaining({ sendKey })]);
  });

  it("takes a body of 32 KiB and refuses a longer one with 413", async () => {
    const { send, spent } = setUp();
    const padded = (bytes: number) => {
      const bare = JSON.stringify({ ...FROM_GUEST, text: "" });
      return JSON.stringify({ ...FROM_GUEST, text: "a".repeat(bytes - bare.length) });
    };
    expect((await send(INVITE, padded(MAX_BODY))).status).toBe(201);
    expect(await answered(await send(INVITE, padded(MAX_BODY + 1)))).toEqual({
      status: 413,
      body: { error: "Payload too large" },
    });
    expect(spent.tokens).toHaveLength(1);
  });

  it("is 403 turnstile_failed for a token that is missing or refused, counted, with no Worker asked", async () => {
    const { send, spent, worker } = setUp();
    const endpoint = "support";
    const before = await counterValue(CIRE_METRICS.turnstileRejected, { endpoint });
    for (const turnstileToken of [undefined, "token-spent"]) {
      const res = await send(INVITE, { ...FROM_GUEST, turnstileToken });
      expect(await answered(res)).toEqual({ status: 403, body: { error: "turnstile_failed" } });
    }
    const after = await counterValue(CIRE_METRICS.turnstileRejected, { endpoint });
    expect(after - before).toBe(2);
    expect(spent.tokens.map(([token]) => token)).toEqual([undefined, "token-spent"]);
    expect(worker.calls).toEqual([]);
  });

  it("is 500 where cire's own database fails, with the token spent and no Worker asked", async () => {
    const { db, send, spent, worker } = setUp();
    failStatements(db, (sql) => sql.includes('"weddings"'));
    expect(await answered(await send(INVITE, FROM_GUEST))).toEqual({
      status: 500,
      body: { error: "Internal error" },
    });
    expect(spent.tokens).toHaveLength(1);
    expect(worker.calls).toEqual([]);
  });

  it("is 503 where there is no counter to ask, before a body is read, with nothing else asked", async () => {
    const { send, spent, worker } = setUp({ supportOpenLimiter: UNBOUND });
    expect(await answered(await send(INVITE, "not json"))).toEqual({
      status: 503,
      body: { error: "rate_limiter_unavailable" },
    });
    expect(spent).toEqual(NOTHING);
    expect(worker.calls).toEqual([]);
  });

  it("is 429 for an address that cannot be read, which no limiter is asked about", async () => {
    const { send, spent, worker } = setUp();
    const res = await send(INVITE, FROM_GUEST, { "cf-connecting-ip": "nowhere" });
    expect(res.status).toBe(429);
    expect(spent).toEqual(NOTHING);
    expect(worker.calls).toEqual([]);
  });

  it("lets one address send 5 a minute where nothing native is bound, and another its own", async () => {
    const { send } = setUp({ supportOpenLimiter: undefined });
    const from = async (address: string) =>
      (await send(INVITE, FROM_GUEST, { "cf-connecting-ip": address })).status;
    const statuses: number[] = [];
    for (let sent = 0; sent < 6; sent += 1) statuses.push(await from("203.0.113.91"));
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
    expect(await from("203.0.113.92")).toBe(201);
  });
});

describe("what a send is refused for first", () => {
  const LONG = "x".repeat(MAX_BODY + 1);
  const GONE = { ...FROM_GUEST, slug: SLUG_GONE, turnstileToken: "token-spent" };
  const OFF = { support: { open: false }, allowed: false };
  const OVER = { allowed: false };

  it.each([
    ["the origin", OFF, FOREIGN, LONG, 403, "forbidden", [0, 0, 0, 0]],
    ["support being off", OFF, INVITE, LONG, 404, "support_off", [0, 0, 0, 0]],
    ["the limit", OVER, INVITE, LONG, 429, "Too many requests", [1, 0, 0, 0]],
    ["the length", {}, INVITE, LONG, 413, "Payload too large", [1, 0, 0, 0]],
    ["the shape", {}, LANDING, { ...GONE, name: "Ana" }, 400, "bad_request", [1, 0, 0, 0]],
    ["the other kind's origin", {}, LANDING, GONE, 403, "forbidden", [1, 0, 0, 0]],
    ["the token", {}, INVITE, GONE, 403, "turnstile_failed", [1, 1, 0, 0]],
    [
      "the wedding",
      {},
      INVITE,
      { ...GONE, turnstileToken: TOKEN },
      404,
      "wedding_not_found",
      [1, 1, 1, 0],
    ],
    ["the Worker", {}, INVITE, FROM_GUEST, 429, "too_many", [1, 1, 1, 1]],
  ] as const)(
    "is %s, with every later fault in it too",
    async (_, options, origin, body, status, error, asks) => {
      const worker = fakeSupportWorker({ openSignedOut: () => ({ ok: false, error: "too_many" }) });
      const { db, send, spent } = setUp({ worker, ...options });
      const statements = recordStatements(db);
      expect(await answered(await send(origin, body))).toEqual({ status, body: { error } });
      expect([
        spent.sends.length,
        spent.tokens.length,
        statements.length,
        worker.calls.length,
      ]).toEqual([...asks]);
    },
  );
});

describe("what a refusal of the Worker's answers", () => {
  const unavailable = [503, "support_unavailable"] as const;

  it.each([
    ["bad_request", 400, "bad_request"],
    ["too_many", 429, "too_many"],
    ["off", ...unavailable],
    ["not_found", ...unavailable],
    ["ticket_full", ...unavailable],
    ["unavailable", ...unavailable],
  ] as const)("%s is %d %s, and counted", async (error, status, word) => {
    const worker = fakeSupportWorker({ openSignedOut: () => ({ ok: false, error }) });
    const { send } = setUp({ worker });
    const labels = { operation: "open_signed_out", outcome: error };
    const before = await counterValue(CIRE_METRICS.supportCalls, labels);
    for (const [, origin, body] of KINDS) {
      expect(await answered(await send(origin, body))).toEqual({ status, body: { error: word } });
    }
    expect((await counterValue(CIRE_METRICS.supportCalls, labels)) - before).toBe(2);
  });

  it.each(WAYS_TO_FAIL)("is 503 when it %s", async (_, openSignedOut) => {
    const { send } = setUp({ worker: fakeSupportWorker({ openSignedOut }) });
    expect(await answered(await send(INVITE, FROM_GUEST))).toEqual({
      status: 503,
      body: { error: "support_unavailable" },
    });
  });
});

describe("what leaves the process", () => {
  it("names a span and counts a call for each thing asked of the Worker, with the outcome alone", async () => {
    const { ask, send } = setUp();
    const operations = ["status", "open_signed_out"].map((operation) => ({
      operation,
      outcome: "ok",
    }));
    const counted = () =>
      Promise.all(operations.map((labels) => counterValue(CIRE_METRICS.supportCalls, labels)));
    const before = await counted();
    const spans = await captureSpans(async () => {
      await ask();
      await send(INVITE, FROM_GUEST);
    });
    expect(await counted()).toEqual(before.map((count) => count + 1));
    expect(spans.filter(({ name }) => name.startsWith("cire.support."))).toEqual([
      { name: "cire.support.status", attributes: { outcome: "ok" } },
      { name: "cire.support.guest_wedding", attributes: {} },
      { name: "cire.support.open_signed_out", attributes: { outcome: "ok" } },
    ]);
  });

  it("holds no word, address, slug, name, key or token, whether a send is taken, refused or fails", async () => {
    let logs = "";
    const statuses: number[] = [];
    const spans = await captureSpans(async () => {
      logs = await captureLogs(async () => {
        const taken = setUp();
        statuses.push((await taken.send(INVITE, FROM_GUEST)).status);
        const gone = { ...FROM_GUEST, slug: SLUG_GONE };
        statuses.push((await taken.send(INVITE, gone)).status);
        for (const [, openSignedOut] of WAYS_TO_FAIL) {
          const { send } = setUp({ worker: fakeSupportWorker({ openSignedOut }) });
          statuses.push((await send(INVITE, FROM_GUEST)).status);
        }
        const broken = setUp();
        const failing = failStatements(broken.db, (sql) => sql.includes('"weddings"'));
        statuses.push((await broken.send(INVITE, FROM_GUEST)).status);
        expect(failing.failed()).toBe(1);
      });
    });
    expect(statuses).toEqual([201, 404, 503, 503, 503, 503, 503, 500]);
    expect(logs).toContain("Musubi support call failed");
    expect(spans.length).toBeGreaterThan(statuses.length);
    const left = `${logs}\n${JSON.stringify(spans)}`;
    const kept = [WORDS, ADDRESS, SLUG, SLUG_GONE, WED, WED_NAME, SEND_KEY, TOKEN, TEST_CF_IP];
    expect(kept.filter((value) => left.includes(value))).toEqual([]);
  });
});
