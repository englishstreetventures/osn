import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const CIRE = join(import.meta.dir, "../../../cire");

test("S2: every package caps Stryker at four workers, cire/api at three, and gives a mutant 30 seconds or more", async () => {
  process.env.STRYKER_TESTS ??= "tests/lib/money.test.ts";
  const packages = [...new Bun.Glob("*/stryker/config.mjs").scanSync(CIRE)].toSorted();
  expect(packages.length).toBeGreaterThan(10);
  expect(readdirSync(CIRE)).toContain("api");
  for (const path of packages) {
    const { default: config } = (await import(join(CIRE, path))) as {
      default: { concurrency?: number; timeoutMS?: number };
    };
    expect(config.concurrency, path).toBe(path.startsWith("api/") ? 3 : 4);
    expect(config.timeoutMS ?? 0, path).toBeGreaterThanOrEqual(30_000);
  }
});
