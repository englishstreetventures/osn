import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

describe("organiser API paths", () => {
  it("interpolate a wedding id only inside weddingPath", () => {
    const src = fileURLToPath(new URL("../../src", import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) =>
      /\.(ts|tsx)$/.test(f),
    );
    const offenders = files
      .filter((f) => f !== join("lib", "api.ts"))
      .filter((f) => readFileSync(join(src, f), "utf8").includes("/api/organiser/weddings/${"));
    expect(offenders).toEqual([]);
  });
});
