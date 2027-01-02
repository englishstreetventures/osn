import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { createSchemaSql } from "@pulse/db/testing";
import { exportKeyToJwk } from "@shared/crypto/jwk";
import { makeAccessTokenSigner, type AccessTokenSigner } from "@shared/crypto/testing";
import {
  Miniflare,
  Response as MiniflareResponse,
  type Request as MiniflareRequest,
} from "miniflare";

import { buildPulseApi, modulesOf, sharedPulseApi, type BuiltWorker } from "./build";

setDefaultTimeout(60_000);

const REPO = join(import.meta.dirname, "../../../..");
const ARTIFACTS = join(REPO, "e2e-artifacts", "pulse-api-workerd");
const OSN = "https://osn.example";
const HOST = "https://api.pulse.example";
const RUNTIME_COMPILER = [
  "Code generation from strings disallowed",
  "EvalError",
  "exactMirror",
  "[elysia-aot]",
];
const PULSE_ORIGIN = "https://pulse.example";
const FOREIGN_ORIGIN = "https://k11-foreign.example";

type Stage = "dev" | "production";

const PUBLIC: Readonly<Record<Stage, readonly string[]>> = {
  dev: [
    "GET /",
    "GET /api/auth/oidc/callback",
    "GET /api/auth/session",
    "GET /events/",
    "GET /events/discover",
    "GET /events/today",
    "GET /health",
    "GET /openapi",
    "GET /openapi/json",
    "GET /ready",
    "GET /venues/",
    "OPTIONS /",
    "OPTIONS /*",
    "POST /api/auth/signout",
  ],
  production: [
    "GET /",
    "GET /api/auth/oidc/callback",
    "GET /api/auth/session",
    "GET /events/",
    "GET /events/discover",
    "GET /events/today",
    "GET /health",
    "GET /ready",
    "GET /venues/",
    "OPTIONS /",
    "OPTIONS /*",
    "POST /api/auth/signout",
  ],
};

const pathOf = (route: string): string =>
  (route.split(" ")[1] ?? "/").replace(/:[A-Za-z_]+/g, "k11").replace(/\*$/, "k11");

let ip = 0;
const nextIp = (): string => {
  ip += 1;
  return `198.51.${Math.floor(ip / 250)}.${(ip % 250) + 1}`;
};

interface Booted {
  readonly mf: Miniflare;
  readonly logs: string[];
  readonly served: readonly string[];
}

async function boot(outdir: string, built: BuiltWorker, stage: Stage, signer: AccessTokenSigner) {
  const logs: string[] = [];
  const jwk = JSON.parse(await exportKeyToJwk(signer.publicKey)) as Record<string, unknown>;
  const bindings: Record<string, string> = {
    OSN_ENV: stage,
    OSN_JWKS_URL: `${OSN}/.well-known/jwks.json`,
    OSN_ISSUER_URL: OSN,
    OSN_API_URL: OSN,
    PULSE_API_ORIGIN: HOST,
    PULSE_LOGIN_URL: "https://pulse.example/",
    PULSE_CORS_ORIGIN: PULSE_ORIGIN,
    PULSE_TRUSTED_PROXY_COUNT: "1",
    OSN_OIDC_CLIENT_ID: "pulse-k11",
    OSN_OIDC_CLIENT_SECRET: "pulse-k11-oidc-client-secret",
    INTERNAL_SERVICE_SECRET: "pulse-k11-internal-service-secret",
  };
  const mf = new Miniflare({
    modulesRoot: outdir,
    modules: modulesOf(outdir, built),
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    bindings,
    d1Databases: { DB: `pulse-k11-${stage}` },
    outboundService: (request: MiniflareRequest) => {
      const url = new URL(request.url);
      if (`${url.origin}${url.pathname}` === `${OSN}/.well-known/jwks.json`) {
        return MiniflareResponse.json({
          keys: [{ ...jwk, kid: "test-kid", alg: "ES256", use: "sig" }],
        });
      }
      if (request.method === "POST" && url.pathname === "/graph/internal/register-service") {
        return MiniflareResponse.json({ ok: true });
      }
      if (url.pathname === "/graph/internal/connections") {
        return MiniflareResponse.json({ connectionIds: [] });
      }
      return new MiniflareResponse("not found", { status: 404 });
    },
    handleStructuredLogs: ({ message }: { message: string }) => {
      logs.push(message);
    },
  });
  await mf.ready;
  const db = await mf.getD1Database("DB");
  for (const statement of createSchemaSql()) {
    // eslint-disable-next-line no-await-in-loop -- the schema's statements run in order
    await db.prepare(statement).run();
  }
  return { mf, logs, served: ["DB", ...Object.keys(bindings)] } satisfies Booted;
}

interface Sent {
  readonly status: number;
  readonly body: string;
}

const send = async (
  mf: Miniflare,
  method: string,
  path: string,
  options: {
    readonly body?: string;
    readonly token?: string;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Promise<Sent> => {
  const response = await mf.dispatchFetch(`${HOST}${path}`, {
    method,
    redirect: "manual",
    headers: {
      "x-forwarded-for": nextIp(),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      ...(options.token === undefined ? {} : { authorization: `Bearer ${options.token}` }),
      ...options.headers,
    },
    body: options.body,
  });
  return { status: response.status, body: await response.text() };
};

async function cookieWrites(mf: Miniflare): Promise<Record<string, Sent>> {
  const write = (origin: string | undefined) =>
    send(mf, "DELETE", "/events/k11", {
      headers: {
        cookie: "__Host-pulse_web_session=k11-not-a-session",
        ...(origin === undefined ? {} : { origin }),
      },
    });
  return {
    allowed: await write(PULSE_ORIGIN),
    foreign: await write(FOREIGN_ORIGIN),
    none: await write(undefined),
  };
}

const answered = (outcomes: readonly Outcome[]) =>
  outcomes
    .filter((outcome) => outcome.status >= 200 && outcome.status < 400)
    .map((outcome) => outcome.route)
    .toSorted();

interface Outcome {
  readonly route: string;
  readonly status: number;
  readonly signedIn?: number;
  readonly bad?: number;
}

async function runRoutes(mf: Miniflare, built: BuiltWorker, token: string): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const route of built.routes) {
    const method = route.split(" ")[0] ?? "GET";
    const path = pathOf(route);
    const hasBody = built.validated[route]?.includes("body") ?? false;
    // eslint-disable-next-line no-await-in-loop -- one Miniflare, one request at a time
    const plain = await send(mf, method, path, hasBody ? { body: "{}" } : {});
    // eslint-disable-next-line no-await-in-loop -- one Miniflare, one request at a time
    const signedIn = await send(mf, method, path, hasBody ? { body: "{}", token } : { token });
    // eslint-disable-next-line no-await-in-loop -- one Miniflare, one request at a time
    const bad = hasBody ? (await send(mf, method, path, { body: "[]", token })).status : undefined;
    outcomes.push({
      route,
      status: plain.status,
      signedIn: signedIn.status,
      ...(bad === undefined ? {} : { bad }),
    });
  }
  return outcomes;
}

const report: Record<string, unknown> = {};

afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, "k11.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe.each(["dev", "production"] as const)("pulse-api's AOT bundle on workerd (%s)", (stage) => {
  let outdir: string;
  let built: BuiltWorker;
  let booted: Booted;
  let cold: number[];
  let outcomes: Outcome[];
  let unknown: number;
  let created: Sent;
  let read: Sent;
  let listed: Sent;
  let writes: Record<string, Sent>;

  beforeAll(async () => {
    const signer = await makeAccessTokenSigner();
    const token = await signer.sign("usr_pulse_k11", { issuer: OSN });
    ({ outdir, built } = sharedPulseApi(stage));
    booted = await boot(outdir, built, stage, signer);
    cold = await Promise.all(
      Array.from(
        { length: 20 },
        async () => (await send(booted.mf, "POST", "/events/", { body: "[]", token })).status,
      ),
    );
    const startTime = new Date(Date.now() + 86_400_000).toISOString();
    created = await send(booted.mf, "POST", "/events/", {
      body: JSON.stringify({ title: "K11 event", startTime, category: "music" }),
      token,
    });
    const id = (JSON.parse(created.body) as { event?: { id?: string } }).event?.id ?? "missing";
    read = await send(booted.mf, "GET", `/events/${id}`, { token });
    listed = await send(booted.mf, "GET", "/events/?status=upcoming", { token });
    outcomes = await runRoutes(booted.mf, built, token);
    unknown = (await send(booted.mf, "GET", "/k11-no-such-route")).status;
    writes = await cookieWrites(booted.mf);
    const code = readFileSync(join(outdir, built.main));
    report[`pulse-api ${stage}`] = {
      cold,
      cookieWrites: Object.fromEntries(
        Object.entries(writes).map(([origin, sent]) => [origin, sent.status]),
      ),
      created: created.status,
      read: read.status,
      listed: listed.status,
      outcomes,
      unknown,
      errorLogs: booted.logs.filter((line) => /error/i.test(line)),
      bundleBytes: code.byteLength,
      bundleGzipBytes: gzipSync(code).byteLength,
    };
  }, 300_000);

  afterAll(async () => {
    await booted?.mf.dispose();
  });

  test("K11: the Worker is booted with every name its bundle source binds", () => {
    expect(Object.keys(built.bindings).filter((name) => !booted.served.includes(name))).toEqual([]);
  });

  test("K11: the AOT bundle is one module, so rolldown's own execution order splits no chunk", () => {
    expect(built.modules.filter((module) => !module.endsWith(".map"))).toEqual([built.main]);
  });

  test("K11: twenty cold requests at once each reach a compiled route, so one isolate builds one app", () => {
    expect(cold).toEqual(Array.from({ length: 20 }, () => 422));
  });

  test("K11: a signed-in caller creates an event, reads it and lists it, so the Event model's response validators run", () => {
    expect([created.status, read.status, listed.status], created.body).toEqual([201, 200, 200]);
    expect(JSON.parse(read.body)).toMatchObject({ event: { title: "K11 event" } });
    expect((JSON.parse(listed.body) as { events: unknown[] }).events).toHaveLength(1);
  });

  test("K11: every captured route answers without a server error, signed in or not, and nothing reached the runtime compiler", () => {
    expect(
      outcomes.filter((outcome) => outcome.status >= 500 || (outcome.signedIn ?? 0) >= 500),
    ).toEqual([]);
    const log = booted.logs.join("\n");
    for (const line of RUNTIME_COMPILER) expect(log).not.toContain(line);
  });

  test("K11: the routes that answer a caller with no credential are exactly the public ones", () => {
    expect(answered(outcomes)).toEqual([...PUBLIC[stage]]);
  });

  test("K11: a cookie-bearing write from a foreign origin, or from none, is refused by the origin guard", () => {
    expect({
      status: writes.allowed?.status,
      body: JSON.parse(writes.allowed?.body ?? ""),
    }).toEqual({
      status: 401,
      body: { message: "Unauthorized" },
    });
    const refusal = (sent: Sent | undefined) => ({
      status: sent?.status,
      message: (JSON.parse(sent?.body ?? "{}") as { message?: unknown }).message,
    });
    expect(refusal(writes.foreign)).toEqual({ status: 403, message: "Origin not allowed" });
    expect(refusal(writes.none)).toEqual({ status: 403, message: "Missing Origin header" });
  });

  test("K11: every route with a body schema refuses a bad one with 422", () => {
    const refusals = outcomes.filter((outcome) => outcome.bad !== undefined);
    expect(refusals.filter((outcome) => outcome.bad !== 422)).toEqual([]);
    expect(refusals.length).toBe(Object.keys(built.validated).length);
    expect(refusals.length).toBeGreaterThan(0);
  });

  test("K11: an unknown path answers 404", () => {
    expect(unknown).toBe(404);
  });

  test("K11: the OpenAPI page and document are served on dev and absent on production", () => {
    const docs = built.routes.filter((route) => route.startsWith("GET /openapi"));
    expect(docs.toSorted()).toEqual(stage === "dev" ? ["GET /openapi", "GET /openapi/json"] : []);
    for (const route of docs)
      expect(outcomes.find((outcome) => outcome.route === route)?.status).toBe(200);
  });
});

describe("pulse-api built without the AOT plugin", () => {
  const outdir = join(ARTIFACTS, "bundle-dev-no-aot");
  let booted: Booted;

  beforeAll(async () => {
    const signer = await makeAccessTokenSigner();
    const built = buildPulseApi("dev", outdir, { aot: false });
    booted = await boot(outdir, built, "dev", signer);
  }, 300_000);

  afterAll(async () => {
    await booted?.mf.dispose();
  });

  test("K12: the same Worker refuses a validated route on workerd, so K11 can fail", async () => {
    const refused = await send(booted.mf, "POST", "/events/", { body: "{}" });
    expect(refused.status).toBe(500);
    expect(booted.logs.join("\n") + refused.body).toContain(RUNTIME_COMPILER[0]);
  });
});
