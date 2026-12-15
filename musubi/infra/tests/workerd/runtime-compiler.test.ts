import { join, resolve } from "node:path";

import { afterAll, beforeAll, expect, test } from "vitest";

import { bootOsnApi, type Booted } from "./boot";
import { buildMusubiWorker, type BuiltWorker } from "./build";

const ARTIFACTS = join(resolve(import.meta.dirname, "../.."), "e2e-artifacts");

let built: BuiltWorker;
let booted: Booted;
const outdir = join(ARTIFACTS, "osn-api-dev-no-aot");

beforeAll(async () => {
  built = buildMusubiWorker("OsnApi", "dev", outdir, { aot: false });
  booted = await bootOsnApi(outdir, built, "dev");
}, 300_000);

afterAll(async () => {
  await booted?.mf.dispose();
});

test("K12: the same Worker built without the AOT plugin refuses a validated route on workerd, so K11 can fail", async () => {
  const refused = await booted.mf.dispatchFetch("https://id.example.test/profiles/create", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.1" },
    body: "{}",
  });
  const body = await refused.text();
  expect(refused.status).toBe(500);
  expect(body).toContain("Code generation from strings disallowed");
});
