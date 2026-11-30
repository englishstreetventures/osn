import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { LOCKED_EXPORTS } from "../../src/lib/locked-exports";

/**
 * The locked Seating card's ceiling against the API's.
 *
 * `@cire/host` does not depend on `@cire/api`, so `LOCKED_EXPORTS.seating.cap`
 * holds a hand-kept copy of `MAX_SEATING_EXPORT_ROWS`. If the two drift, the
 * card stays silent while the file drops rows, or says the file was cut when
 * it was not. This reads the API's source and fails when they differ — a text
 * pin, like `tests/lib/tiers.contract.test.ts`.
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("the locked Seating card's ceiling matches the API's", () => {
  it("names the row ceiling in cire/api/src/services/seating-export.ts", () => {
    const api = read("../../../api/src/services/seating-export.ts");
    const ceiling = api.match(/export const MAX_SEATING_EXPORT_ROWS = (\d+);/)?.[1];
    // A miss means the declaration changed shape, which is the drift this
    // file exists to catch.
    expect(ceiling, "could not read MAX_SEATING_EXPORT_ROWS").toBeTruthy();
    expect(LOCKED_EXPORTS.seating.cap.rows).toBe(Number(ceiling));
  });
});
