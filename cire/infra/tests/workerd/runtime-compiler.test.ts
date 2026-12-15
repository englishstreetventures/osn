import { join, resolve } from "node:path";

import { afterAll, beforeAll, expect, test } from "vitest";

import { bootCireApi, type Booted } from "./boot";
import { buildCireApi, type BuiltWorker } from "./build";

const ARTIFACTS = join(resolve(import.meta.dirname, "../.."), "e2e-artifacts");

let built: BuiltWorker;
let booted: Booted;
const outdir = join(ARTIFACTS, "cire-api-dev-no-aot");

beforeAll(async () => {
  built = buildCireApi("dev", outdir, { aot: false });
  booted = await bootCireApi(outdir, built, "dev");
}, 300_000);

afterAll(async () => {
  await booted?.mf.dispose();
});

test("K12: the same Worker built without the AOT plugin answers 500 on a route K11 sees answer, so K11 can fail", async () => {
  const refused = await booted.mf.dispatchFetch("https://api.example.test/api/auth/oidc/start", {
    redirect: "manual",
    headers: { "cf-connecting-ip": "198.51.100.1" },
  });
  expect(refused.status).toBe(500);
  expect(await refused.json()).toEqual({ error: "Internal error" });
  expect(booted.logs.join("")).toContain("unhandled request error");
});
