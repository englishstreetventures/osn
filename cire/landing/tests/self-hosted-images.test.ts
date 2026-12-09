import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const csp = readFileSync(join(import.meta.dirname, "..", "public", "_headers"), "utf8")
  .split("\n")
  .find((line) => line.trim().startsWith("Content-Security-Policy:"));

describe("self-hosted images", () => {
  it("allows images from our own origin and data: URLs only", () => {
    const imgSrc = csp
      ?.split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("img-src "));
    expect(imgSrc).toBe("img-src 'self' data:");
  });
});
