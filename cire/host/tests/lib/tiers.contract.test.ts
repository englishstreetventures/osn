import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { TIERS } from "../../src/lib/tiers";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

function listIn(source: string, pattern: RegExp, file: string): string[] {
  const declaration = source.match(pattern)?.[1];
  expect(declaration, `could not read the tier list from ${file}`).toBeTruthy();
  return [...(declaration ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
}

describe("the portal's tiers match the API's and the column's", () => {
  it("ranks the same tiers in the same order as cire/api/src/services/tiers.ts", () => {
    const file = "cire/api/src/services/tiers.ts";
    const api = read("../../../api/src/services/tiers.ts");
    expect([...TIERS]).toEqual(listIn(api, /export const TIERS = \[([^\]]+)\] as const;/, file));
  });

  it("names every value weddings.tier can hold", () => {
    const file = "cire/db/src/schema.ts";
    const schema = read("../../../db/src/schema.ts");
    expect([...TIERS]).toEqual(
      listIn(schema, /tier: text\("tier", \{ enum: \[([^\]]+)\] \}\)/, file),
    );
  });
});
