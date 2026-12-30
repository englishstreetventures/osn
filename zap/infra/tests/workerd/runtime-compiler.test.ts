import { join, resolve } from "node:path";
import type { Readable } from "node:stream";

import { Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";

import { buildZapApi, modulesOf, type BuiltWorker } from "./build";

const ARTIFACTS = join(resolve(import.meta.dirname, "../.."), "e2e-artifacts");

let built: BuiltWorker;
let mf: Miniflare;
const logs: string[] = [];
const outdir = join(ARTIFACTS, "bundle-dev-no-aot");

beforeAll(() => {
  built = buildZapApi("dev", outdir, { aot: false });
  mf = new Miniflare({
    modules: modulesOf(outdir, built),
    modulesRoot: outdir,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    d1Databases: { DB: ":memory:" },
    r2Buckets: ["DELETION_RECORDS"],
    bindings: {
      OSN_ENV: "dev",
      ZAP_CORS_ORIGIN: "https://app.example.test",
      OSN_JWKS_URL: "https://osn.example.test/.well-known/jwks.json",
      OSN_ISSUER_URL: "https://osn.example.test",
    },
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      for (const stream of [stdout, stderr])
        stream.on("data", (chunk: Buffer) => logs.push(String(chunk)));
    },
  });
}, 180_000);

afterAll(async () => {
  await mf?.dispose();
});

test("K12: the same Worker built without the AOT plugin refuses a validated route on workerd, so K11 can fail", async () => {
  const refused = await mf.dispatchFetch(
    "https://zap.example.test/internal/deletion-records/replay",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    },
  );
  const body = await refused.text();
  expect(refused.status).toBe(500);
  expect(logs.join("") + body).toContain("Code generation from strings disallowed");
});
