import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll } from "vitest";

import { bootOsnApi, type Booted } from "./boot";
import { buildMusubiWorker } from "./build";

/** The operator's secret the booted osn-api takes. */
export const OPERATOR_SECRET = "operator-".repeat(4);

/** The public origin the cases call osn-api at. */
export const ORIGIN = "https://id.example.test";

/** Dev's osn-api with the Musubi AI and support Workers behind it, booted once for every case that imports it. */
export let booted: Booted;

let work: string;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "musubi-bindings-"));
  const outdir = (name: string) => join(work, name);
  const osnApi = buildMusubiWorker("OsnApi", "dev", outdir("osn-api"));
  const [ai, support] = [outdir("musubi-ai"), outdir("musubi-support")];
  booted = await bootOsnApi(
    outdir("osn-api"),
    osnApi,
    "dev",
    { outdir: ai, built: buildMusubiWorker("MusubiAi", "dev", ai) },
    { OSN_AI_OPERATOR_SECRET: OPERATOR_SECRET },
    { outdir: support, built: buildMusubiWorker("MusubiSupport", "dev", support) },
  );
}, 600_000);

afterAll(async () => {
  await booted?.mf.dispose();
  rmSync(work, { recursive: true, force: true });
});
