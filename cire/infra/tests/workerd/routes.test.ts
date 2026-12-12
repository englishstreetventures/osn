import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { bootCireApi, secretNamesOf, type Booted, type Stage } from "./boot";
import { buildCireApi, type BuiltWorker } from "./build";

const INFRA = resolve(import.meta.dirname, "../..");
const ARTIFACTS = join(INFRA, "e2e-artifacts");
const HOST = "https://api.example.test";
const RUNTIME_COMPILER = ["Code generation from strings disallowed", "EvalError", "exactMirror"];

const pathOf = (route: string): string =>
  (route.split(" ")[1] ?? "/").replace(/:[A-Za-z_]+/g, "k11").replace(/\*$/, "k11");

const send = async (mf: Miniflare, method: string, path: string): Promise<number> => {
  const response = await mf.dispatchFetch(`${HOST}${path}`, {
    method,
    redirect: "manual",
    headers: { "cf-connecting-ip": "198.51.100.7" },
  });
  await response.arrayBuffer();
  return response.status;
};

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

const compiledAtRuntime = (logs: readonly string[]) =>
  RUNTIME_COMPILER.filter((line) => logs.join("").includes(line));

const report: Record<string, unknown> = {};

afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, "k11.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe.each(["dev", "production"] as const)(
  "cire-api's AOT bundle on workerd (%s)",
  (stage: Stage) => {
    const outdir = join(ARTIFACTS, `cire-api-${stage}`);
    let built: BuiltWorker;
    let booted: Booted;
    let cold: number[];
    let outcomes: Outcome[];
    let unknown: { readonly status: number; readonly body: unknown };

    beforeAll(async () => {
      built = buildCireApi(stage, outdir);
      booted = await bootCireApi(outdir, built, stage);
      const first = built.routes.find((route) => route.startsWith("GET "));
      if (first === undefined) throw new Error("cire-api captured no GET route");
      cold = await Promise.all(
        Array.from({ length: 20 }, () => send(booted.mf, "GET", pathOf(first))),
      );
      outcomes = await runRoutes(booted.mf, built);
      const missing = await booted.mf.dispatchFetch(`${HOST}/k11-no-such-route`);
      unknown = { status: missing.status, body: await missing.json() };
      const code = readFileSync(join(outdir, built.main));
      report[`cire-api ${stage}`] = {
        buildMs: built.buildMs,
        cold,
        outcomes,
        unknown,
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

    test("K11: no route validates a body or query with a schema, so none needs a 422 row here", () => {
      expect(built.validated).toEqual({});
    });

    test("K11: an unknown path answers cire's own 404 body", () => {
      expect(unknown).toEqual({ status: 404, body: { error: "Not found" } });
    });
  },
);

describe("cire-api's production bundle with every secret any tier may hold", () => {
  const outdir = join(ARTIFACTS, "cire-api-production-every-secret");
  let built: BuiltWorker;
  let booted: Booted;
  let outcomes: Outcome[];

  beforeAll(async () => {
    built = buildCireApi("production", outdir);
    booted = await bootCireApi(outdir, built, "production", secretNamesOf("production", true));
    outcomes = await runRoutes(booted.mf, built);
    report["cire-api production, every secret"] = { buildMs: built.buildMs, outcomes };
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
});
