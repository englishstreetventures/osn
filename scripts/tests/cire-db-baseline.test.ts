import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { BASELINE_PATH, baselineSql } from "../cire-db-baseline";

test("the committed baseline is what cire-db-baseline.ts generates from the long-lived chain", () => {
  expect(readFileSync(BASELINE_PATH, "utf8")).toBe(baselineSql());
});
