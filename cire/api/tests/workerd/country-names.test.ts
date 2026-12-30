import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { Miniflare } from "../test-helpers/miniflare";
import type { CountryNamesAnswer } from "./fixtures/country-names.worker";

const HOOK_TIMEOUT_MS = 120_000;
const API = `${import.meta.dirname}/../..`;

let mf: Miniflare;

beforeAll(async () => {
  const { compatibility_date: compatibilityDate, compatibility_flags: compatibilityFlags } =
    Bun.TOML.parse(await Bun.file(`${API}/wrangler.toml`).text()) as {
      compatibility_date: string;
      compatibility_flags: string[];
    };
  const built = await Bun.build({
    entrypoints: [`${import.meta.dirname}/fixtures/country-names.worker.ts`],
    format: "esm",
    target: "browser",
  });
  mf = new Miniflare({
    modules: true,
    script: await built.outputs[0]!.text(),
    compatibilityDate,
    compatibilityFlags,
  });
}, HOOK_TIMEOUT_MS);

afterAll(async () => {
  await mf?.dispose();
});

describe("the country names a download writes, on workerd", () => {
  it("are each read back as the country they name", async () => {
    const res = await mf.dispatchFetch("https://names.example.test/");
    const { countries, lost } = (await res.json()) as CountryNamesAnswer;
    expect(countries).toBeGreaterThan(200);
    expect(lost).toEqual([]);
  });

  it("are read by their short names too", async () => {
    const res = await mf.dispatchFetch("https://names.example.test/");
    const { called } = (await res.json()) as CountryNamesAnswer;
    expect(called).toEqual(["HK", "MO", "MM", "MM"]);
  });
});
