import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { bootOsnApi, osnApiOf, type Booted, type Stage } from "./boot";
import { buildMusubiWorker, type BuiltWorker } from "./build";

const INFRA = resolve(import.meta.dirname, "../..");
const ARTIFACTS = join(INFRA, "e2e-artifacts");
const HOST = "https://id.example.test";
const RUNTIME_COMPILER = [
  "Code generation from strings disallowed",
  "EvalError",
  "exactMirror",
  "[elysia-aot]",
];
const FOREIGN_ORIGIN = "https://k11-foreign.example";

const PUBLIC: Readonly<Record<Stage, readonly string[]>> = {
  dev: [
    "GET /",
    "GET /.well-known/jwks.json",
    "GET /.well-known/openid-configuration",
    "GET /dev/login",
    "GET /handle/:handle",
    "GET /health",
    "GET /openapi",
    "GET /openapi/json",
    "GET /ready",
    "OPTIONS /",
    "OPTIONS /*",
  ],
  production: [
    "GET /",
    "GET /.well-known/jwks.json",
    "GET /.well-known/openid-configuration",
    "GET /handle/:handle",
    "GET /health",
    "GET /ready",
    "OPTIONS /",
    "OPTIONS /*",
  ],
};

const pathOf = (route: string): string =>
  (route.split(" ")[1] ?? "/").replace(/:[A-Za-z_]+/g, "k11").replace(/\*$/, "k11");

let ip = 0;
const nextIp = (): string => {
  ip += 1;
  return `198.51.${Math.floor(ip / 250)}.${(ip % 250) + 1}`;
};

const send = async (
  mf: Miniflare,
  method: string,
  path: string,
  body?: string,
): Promise<number> => {
  const response = await mf.dispatchFetch(`${HOST}${path}`, {
    method,
    headers: {
      "cf-connecting-ip": nextIp(),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body,
  });
  await response.arrayBuffer();
  return response.status;
};

interface Sent {
  readonly status: number;
  readonly body: string;
}

async function cookieWrites(mf: Miniflare, stage: Stage): Promise<Record<string, Sent>> {
  const allowed = String(osnApiOf(stage).vars.OSN_CORS_ORIGIN).split(",")[0] ?? "";
  const write = async (origin: string | undefined): Promise<Sent> => {
    const response = await mf.dispatchFetch(`${HOST}/logout`, {
      method: "POST",
      headers: {
        "cf-connecting-ip": nextIp(),
        cookie: "__Host-osn_session=k11-not-a-session",
        ...(origin === undefined ? {} : { origin }),
      },
    });
    return { status: response.status, body: await response.text() };
  };
  return {
    allowed: await write(allowed),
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
  readonly bad?: Readonly<Record<string, number>>;
}

async function runRoutes(mf: Miniflare, built: BuiltWorker): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const route of built.routes) {
    const method = route.split(" ")[0] ?? "GET";
    const path = pathOf(route);
    const failable = built.validated[route] ?? [];
    const status = await send(mf, method, path, failable.includes("body") ? "{}" : undefined);
    const bad: Record<string, number> = {};
    if (failable.includes("body")) bad["body"] = await send(mf, method, path, "[]");
    if (failable.includes("query")) bad["query"] = await send(mf, method, path);
    outcomes.push({ route, status, ...(failable.length > 0 ? { bad } : {}) });
  }
  return outcomes;
}

const report: Record<string, unknown> = {};

afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, "k11.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe.each(["dev", "production"] as const)(
  "osn-api's AOT bundle on workerd (%s)",
  (stage: Stage) => {
    const outdir = join(ARTIFACTS, `osn-api-${stage}`);
    let built: BuiltWorker;
    let booted: Booted;
    let cold: number[];
    let outcomes: Outcome[];
    let unknown: number;
    let writes: Record<string, Sent>;

    beforeAll(async () => {
      built = buildMusubiWorker("OsnApi", stage, outdir);
      booted = await bootOsnApi(outdir, built, stage);
      const first = Object.keys(built.validated).find((route) =>
        built.validated[route]?.includes("body"),
      );
      if (first === undefined) throw new Error("osn-api captured no route with a body schema");
      const method = first.split(" ")[0] ?? "POST";
      cold = await Promise.all(
        Array.from({ length: 20 }, () => send(booted.mf, method, pathOf(first), "[]")),
      );
      outcomes = await runRoutes(booted.mf, built);
      unknown = await send(booted.mf, "GET", "/k11-no-such-route");
      writes = await cookieWrites(booted.mf, stage);
      const code = readFileSync(join(outdir, built.main));
      report[`osn-api ${stage}`] = {
        cold,
        outcomes,
        unknown,
        cookieWrites: Object.fromEntries(
          Object.entries(writes).map(([origin, sent]) => [origin, sent.status]),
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
      expect(cold).toEqual(Array.from({ length: 20 }, () => 422));
    });

    test("K11: every captured route answers without a server error, and nothing reached the runtime compiler", () => {
      expect(outcomes.filter((outcome) => outcome.status >= 500)).toEqual([]);
      const log = booted.logs.join("");
      expect(RUNTIME_COMPILER.filter((line) => log.includes(line))).toEqual([]);
    });

    test("K11: the routes that answer a caller with no credential are exactly the public ones", () => {
      expect(answered(outcomes)).toEqual(PUBLIC[stage]);
    });

    test("K11: a cookie-bearing write from a foreign origin, or from none, is refused by the origin guard", () => {
      expect({
        status: writes.allowed?.status,
        body: JSON.parse(writes.allowed?.body ?? ""),
      }).toEqual({
        status: 200,
        body: { success: true },
      });
      expect({
        status: writes.foreign?.status,
        body: JSON.parse(writes.foreign?.body ?? ""),
      }).toEqual({
        status: 403,
        body: { error: "forbidden", message: "Origin not allowed" },
      });
      expect({ status: writes.none?.status, body: JSON.parse(writes.none?.body ?? "") }).toEqual({
        status: 403,
        body: { error: "forbidden", message: "Missing Origin header" },
      });
    });

    test("K11: every route with a body or a required query refuses a bad one with 422", () => {
      const refusals = outcomes.flatMap((outcome) =>
        Object.entries(outcome.bad ?? {}).map(([part, status]) => ({
          route: outcome.route,
          part,
          status,
        })),
      );
      expect(refusals.filter((refusal) => refusal.status !== 422)).toEqual([]);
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
  },
);
