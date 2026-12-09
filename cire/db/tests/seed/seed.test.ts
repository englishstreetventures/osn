import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import { generateSeedSql } from "../../seed/generate";

describe("dev-seed.sql", () => {
  it("is in sync with the canonical seed data", () => {
    const committed = readFileSync(new URL("../../seed/dev-seed.sql", import.meta.url), "utf8");
    expect(committed).toBe(generateSeedSql());
  });
});
