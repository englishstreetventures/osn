import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { readBundle } from "../../src/bundle";
import { REPO_ROOT } from "../../src/config";
import { sharedBundle } from "./support/boot";

setDefaultTimeout(120_000);

const ROOT = "$TURBO_ROOT$/";

const inputs = (): readonly string[] => {
  const turbo = Bun.JSONC.parse(
    readFileSync(join(REPO_ROOT, "tools/local-billing/turbo.json"), "utf8"),
  ) as { readonly tasks: { readonly "test:d1": { readonly inputs: readonly string[] } } };
  return turbo.tasks["test:d1"].inputs;
};

describe("test:d1's turbo inputs", () => {
  test("match every repository file the billing bundle is built from, and each package.json those files sit under", async () => {
    const bundle = readBundle(await sharedBundle());
    const sources = bundle?.sources ?? [];
    expect(sources).toContain("cire/billing/src/entry.ts");
    expect(sources.filter((source) => source.startsWith("shared/")).length).toBeGreaterThan(0);
    const listed = inputs()
      .filter((input) => input.startsWith(ROOT))
      .map((input) => input.slice(ROOT.length));
    const globs = listed.map((input) => new Bun.Glob(input));
    expect(sources.filter((source) => !globs.some((glob) => glob.match(source)))).toEqual([]);
    const packages = [...new Set(sources.map((source) => source.split("/").slice(0, 2).join("/")))];
    expect(packages.filter((dir) => !listed.includes(`${dir}/package.json`))).toEqual([]);
  });
});
