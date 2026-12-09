import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { LOCKED_EXPORTS } from "../../src/lib/locked-exports";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("the locked Seating card's ceiling matches the API's", () => {
  it("names the row ceiling in cire/api/src/services/seating-export.ts", () => {
    const api = read("../../../api/src/services/seating-export.ts");
    const ceiling = api.match(/export const MAX_SEATING_EXPORT_ROWS = (\d+);/)?.[1];
    expect(ceiling, "could not read MAX_SEATING_EXPORT_ROWS").toBeTruthy();
    expect(LOCKED_EXPORTS.seating.cap.rows).toBe(Number(ceiling));
  });
});
