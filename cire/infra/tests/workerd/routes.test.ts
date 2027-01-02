import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import { epochMilliseconds } from "@shared/temporal/now";
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { bootCireApi, cireApiOf, secretNamesOf, type Booted, type Stage } from "./boot";
import { buildCireApi, type BuiltWorker } from "./build";

const INFRA = resolve(import.meta.dirname, "../..");
const ARTIFACTS = join(INFRA, "e2e-artifacts");
const HOST = "https://api.example.test";
const RUNTIME_COMPILER = [
  "Code generation from strings disallowed",
  "EvalError",
  "exactMirror",
  "[elysia-aot]",
];
const FOREIGN_ORIGIN = "https://k11-foreign.example";

const PUBLIC: Readonly<Record<string, readonly string[]>> = {
  dev: [
    "GET /api/auth/session",
    "GET /api/organiser/stripe/oauth/callback",
    "GET /api/support/open",
    "OPTIONS /",
    "OPTIONS /*",
    "POST /api/csp-report/",
  ],
  production: [
    "GET /api/auth/session",
    "GET /api/support/open",
    "OPTIONS /",
    "OPTIONS /*",
    "POST /api/csp-report/",
  ],
  "production, every secret": [
    "GET /api/auth/oidc/callback",
    "GET /api/auth/session",
    "GET /api/organiser/stripe/oauth/callback",
    "GET /api/support/open",
    "OPTIONS /",
    "OPTIONS /*",
    "POST /api/csp-report/",
  ],
};

const UNMOUNTED: Readonly<Record<string, readonly string[]>> = {
  production: [
    "GET /api/organiser/stripe/oauth/callback",
    "GET /api/organiser/weddings/:weddingId/registry/stripe/accounts",
    "POST /api/organiser/weddings/:weddingId/registry/stripe/oauth",
    "POST /api/organiser/weddings/:weddingId/registry/stripe/refresh",
    "POST /api/organiser/weddings/:weddingId/registry/stripe/reuse",
    "POST /api/organiser/weddings/:weddingId/registry/stripe/session",
  ],
};

const UPGRADE_ROUTES = [
  "GET /api/organiser/weddings/:weddingId/upgrade/catalogue",
  "GET /api/organiser/weddings/:weddingId/upgrade/purchases/:purchaseId",
  "POST /api/organiser/weddings/:weddingId/upgrade/session",
] as const;

const notRefused = (organiser: readonly Outcome[]) =>
  organiser.filter((outcome) => outcome.status !== 401);

const unmounted = (boot: string): Outcome[] =>
  (UNMOUNTED[boot] ?? []).map((route) => ({ route, status: 404 }));

const pathOf = (route: string): string =>
  (route.split(" ")[1] ?? "/").replace(/:[A-Za-z_]+/g, "k11").replace(/\*$/, "k11");

let ip = 0;
const nextIp = (): string => {
  ip += 1;
  return `198.51.${Math.floor(ip / 250)}.${(ip % 250) + 1}`;
};

interface Sent {
  readonly status: number;
  readonly body: string;
}

const dispatch = async (
  mf: Miniflare,
  method: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Sent> => {
  const response = await mf.dispatchFetch(`${HOST}${path}`, {
    method,
    redirect: "manual",
    headers: { "cf-connecting-ip": "198.51.100.7", ...headers },
  });
  return { status: response.status, body: await response.text() };
};

const send = async (mf: Miniflare, method: string, path: string): Promise<number> =>
  (await dispatch(mf, method, path)).status;

interface Outcome {
  readonly route: string;
  readonly status: number;
}

async function runRoutes(mf: Miniflare, built: BuiltWorker): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const route of built.routes) {
    const method = route.split(" ")[0] ?? "GET";
    outcomes.push({ route, status: await send(mf, method, pathOf(route)) });
  }
  return outcomes;
}

const serverErrors = (outcomes: readonly Outcome[]) =>
  outcomes.filter((outcome) => outcome.status === 500);

const answered = (outcomes: readonly Outcome[]) =>
  outcomes
    .filter((outcome) => outcome.status >= 200 && outcome.status < 400)
    .map((outcome) => outcome.route)
    .toSorted();

const compiledAtRuntime = (logs: readonly string[]) =>
  RUNTIME_COMPILER.filter((line) => logs.join("").includes(line));

const allowedOrigin = (stage: Stage): string => {
  const origin = String(cireApiOf(stage).vars.WEB_ORIGIN).split(",")[0];
  if (origin === undefined || origin === "") throw new Error("cire-api declares no WEB_ORIGIN");
  return origin;
};

async function organiserWithoutSession(
  mf: Miniflare,
  built: BuiltWorker,
  stage: Stage,
  open: readonly string[],
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const route of built.routes) {
    const [method = "GET", path = "/"] = route.split(" ");
    if (!path.startsWith("/api/organiser/") || open.includes(route)) continue;
    const { status } = await dispatch(mf, method, pathOf(route), {
      origin: allowedOrigin(stage),
      "cf-connecting-ip": nextIp(),
    });
    outcomes.push({ route, status });
  }
  return outcomes;
}

async function cookieWrites(mf: Miniflare, stage: Stage): Promise<Record<string, Sent>> {
  const write = (origin: string | undefined) =>
    dispatch(mf, "POST", "/api/organiser/weddings", {
      cookie: "__Host-cire_org_session=k11-not-a-session",
      "cf-connecting-ip": nextIp(),
      ...(origin === undefined ? {} : { origin }),
    });
  return {
    allowed: await write(allowedOrigin(stage)),
    foreign: await write(FOREIGN_ORIGIN),
    none: await write(undefined),
  };
}

async function organiserSession(mf: Miniflare, osnProfileId: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const now = Math.floor(epochMilliseconds() / 1000);
  const db = await mf.getD1Database("DB");
  await db
    .prepare(
      "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, profile_checked_at, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      `oss_${osnProfileId}`,
      createHash("sha256").update(token).digest("hex"),
      osnProfileId,
      `pw_${osnProfileId}`,
      now,
      now + 3600,
      now,
    )
    .run();
  return token;
}

async function seatGate(mf: Miniflare, stage: Stage): Promise<Record<string, Sent>> {
  const now = Math.floor(epochMilliseconds() / 1000);
  const db = await mf.getD1Database("DB");
  await db
    .prepare(
      "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind("wed_k11", "k11-wedding", "K11 wedding", now, now)
    .run();
  await db
    .prepare(
      "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES (?, ?, ?, ?, 'owner', ?)",
    )
    .bind("whost_k11", "wed_k11", "usr_k11_owner", "usr_k11_owner", now)
    .run();
  const ask = async (osnProfileId: string) =>
    dispatch(mf, "GET", "/api/organiser/weddings/wed_k11/changes/head", {
      cookie: `__Host-cire_org_session=${await organiserSession(mf, osnProfileId)}`,
      origin: allowedOrigin(stage),
      "cf-connecting-ip": nextIp(),
    });
  return { owner: await ask("usr_k11_owner"), stranger: await ask("usr_k11_stranger") };
}

const builds = new Map<Stage, BuiltWorker>();

function builtOnce(stage: Stage): { readonly outdir: string; readonly built: BuiltWorker } {
  const outdir = join(ARTIFACTS, `cire-api-${stage}`);
  const done = builds.get(stage);
  if (done !== undefined) return { outdir, built: done };
  const built = buildCireApi(stage, outdir);
  builds.set(stage, built);
  return { outdir, built };
}

const report: Record<string, unknown> = {};

afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, "k11.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe.each(["dev", "production"] as const)(
  "cire-api's AOT bundle on workerd (%s)",
  (stage: Stage) => {
    let outdir: string;
    let built: BuiltWorker;
    let booted: Booted;
    let cold: number[];
    let outcomes: Outcome[];
    let unknown: { readonly status: number; readonly body: unknown };
    let organiser: Outcome[];
    let writes: Record<string, Sent>;
    let seats: Record<string, Sent>;

    beforeAll(async () => {
      ({ outdir, built } = builtOnce(stage));
      booted = await bootCireApi(outdir, built, stage);
      const first = built.routes.find((route) => route.startsWith("GET "));
      if (first === undefined) throw new Error("cire-api captured no GET route");
      cold = await Promise.all(
        Array.from({ length: 20 }, () => send(booted.mf, "GET", pathOf(first))),
      );
      outcomes = await runRoutes(booted.mf, built);
      const missing = await booted.mf.dispatchFetch(`${HOST}/k11-no-such-route`);
      unknown = { status: missing.status, body: await missing.json() };
      organiser = await organiserWithoutSession(booted.mf, built, stage, PUBLIC[stage] ?? []);
      writes = await cookieWrites(booted.mf, stage);
      seats = await seatGate(booted.mf, stage);
      const code = readFileSync(join(outdir, built.main));
      report[`cire-api ${stage}`] = {
        buildMs: built.buildMs,
        cold,
        outcomes,
        unknown,
        organiserWithoutSession: organiser,
        cookieWrites: Object.fromEntries(
          Object.entries(writes).map(([origin, sent]) => [origin, sent.status]),
        ),
        seatGate: Object.fromEntries(
          Object.entries(seats).map(([caller, sent]) => [caller, sent.status]),
        ),
        bundleBytes: code.byteLength,
        bundleGzipBytes: gzipSync(code).byteLength,
      };
    }, 600_000);

    afterAll(async () => {
      await booted?.mf.dispose();
    });

    test("K11: the Worker is booted with every name the stack binds", () => {
      expect(Object.keys(built.bindings).filter((name) => !booted.served.includes(name))).toEqual(
        [],
      );
    });

    test("K11: the bundle is the one the provider's own diff built, the one a deploy uploads", () => {
      expect(built.built).toBe("diff");
    });

    test("K11: the AOT bundle is one module, so rolldown's own execution order splits no chunk", () => {
      expect(built.modules.filter((module) => !module.endsWith(".map"))).toEqual([built.main]);
    });

    test("K11: twenty cold requests at once each reach a compiled route, so one isolate builds one app", () => {
      expect(cold.filter((status) => status === 500)).toEqual([]);
    });

    test("K11: every captured route answers without an internal error (a 503 for a secret the tier never holds is the route's own answer), and nothing reached the runtime compiler", () => {
      expect(built.routes.length).toBeGreaterThan(100);
      expect(serverErrors(outcomes)).toEqual([]);
      expect(compiledAtRuntime(booted.logs)).toEqual([]);
    });

    test("K11: the routes that answer a caller with no credential are exactly the public ones", () => {
      expect(answered(outcomes)).toEqual(PUBLIC[stage]);
    });

    test("K11: every organiser route the tier mounts answers a caller with no session 401, from an allowed origin", () => {
      expect(organiser.length).toBeGreaterThan(100);
      expect(notRefused(organiser)).toEqual(unmounted(stage));
    });

    test("K11: a cookie-bearing write from a foreign origin, or from none, is refused by the origin guard", () => {
      expect(writes.allowed?.status).toBe(401);
      expect({
        status: writes.foreign?.status,
        body: JSON.parse(writes.foreign?.body ?? ""),
      }).toEqual({ status: 403, body: { error: "forbidden", message: "Origin not allowed" } });
      expect({ status: writes.none?.status, body: JSON.parse(writes.none?.body ?? "") }).toEqual({
        status: 403,
        body: { error: "forbidden", message: "Missing Origin header" },
      });
    });

    test("K11: an organiser with no seat on a wedding is refused 403, and its owner is let in", () => {
      expect({ owner: seats.owner?.status, stranger: seats.stranger?.status }).toEqual({
        owner: 200,
        stranger: 403,
      });
    });

    test("K11: no route validates a body or query with a schema, so none needs a 422 row here", () => {
      expect(built.validated).toEqual({});
    });

    test("K11: an unknown path answers cire's own 404 body", () => {
      expect(unknown).toEqual({ status: 404, body: { error: "Not found" } });
    });

    test("K11: the upgrade routes are built only where the billing Worker is bound, so production cannot sell", () => {
      expect(UPGRADE_ROUTES.filter((route) => built.routes.includes(route))).toEqual(
        stage === "production" ? [] : UPGRADE_ROUTES,
      );
    });
  },
);

describe("cire-api's production bundle with every secret any tier may hold", () => {
  let built: BuiltWorker;
  let booted: Booted;
  let outcomes: Outcome[];
  let organiser: Outcome[];

  beforeAll(async () => {
    const production = builtOnce("production");
    built = production.built;
    booted = await bootCireApi(
      production.outdir,
      built,
      "production",
      secretNamesOf("production", true),
    );
    outcomes = await runRoutes(booted.mf, built);
    organiser = await organiserWithoutSession(
      booted.mf,
      built,
      "production",
      PUBLIC["production, every secret"] ?? [],
    );
    report["cire-api production, every secret"] = {
      outcomes,
      organiserWithoutSession: organiser,
    };
  }, 600_000);

  afterAll(async () => {
    await booted?.mf.dispose();
  });

  test("K11: a secret set by hand on production that another tier lists mounts only routes the capture compiled", () => {
    expect(secretNamesOf("production", true)).toContain("STRIPE_SECRET_KEY");
    expect(built.routes).toContain("POST /api/stripe/webhook");
    expect(serverErrors(outcomes)).toEqual([]);
    expect(compiledAtRuntime(booted.logs)).toEqual([]);
  });

  test("K11: the routes that answer a caller with no credential are exactly the public ones", () => {
    expect(answered(outcomes)).toEqual(PUBLIC["production, every secret"]);
  });

  test("K11: every organiser route answers a caller with no session 401, from an allowed origin, the Stripe ones included", () => {
    expect(organiser.length).toBeGreaterThan(100);
    expect(notRefused(organiser)).toEqual(unmounted("production, every secret"));
  });
});

describe("cire-api's production bundle during a deletion replay's run", () => {
  let booted: Booted;
  let refused: { readonly status: number; readonly cache: string | null; readonly body: unknown };
  let accepted: typeof refused;

  beforeAll(async () => {
    const { outdir, built } = builtOnce("production");
    booted = await bootCireApi(outdir, built, "production", [
      ...secretNamesOf("production"),
      "CIRE_DELETION_REPLAY_SECRET",
    ]);
    const now = epochMilliseconds();
    const call = async (bearer: string | undefined) => {
      const response = await booted.mf.dispatchFetch(`${HOST}/internal/deletion-records/replay`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": nextIp(),
          authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify({
          since: now - 7_200_000,
          restoredAt: now - 60_000,
          run: now,
          dryRun: true,
        }),
      });
      return {
        status: response.status,
        cache: response.headers.get("cache-control"),
        body: await response.json(),
      };
    };
    refused = await call("k11-not-the-secret".repeat(3));
    accepted = await call(booted.secrets.CIRE_DELETION_REPLAY_SECRET);
    report["cire-api production, a deletion replay's run"] = {
      refused,
      accepted: { status: accepted.status, cache: accepted.cache },
    };
  }, 600_000);

  afterAll(async () => {
    await booted?.mf.dispose();
  });

  test("K11: the compiled replay route refuses a wrong bearer and runs a dry call for the right one with no Origin, neither answer stored", () => {
    expect(refused).toEqual({ status: 401, cache: "no-store", body: { error: "Unauthorized" } });
    expect({ status: accepted.status, cache: accepted.cache }).toEqual({
      status: 200,
      cache: "no-store",
    });
    expect(accepted.body).toMatchObject({ ok: true, dryRun: true, done: true, records: 0 });
    expect(compiledAtRuntime(booted.logs)).toEqual([]);
  });
});
