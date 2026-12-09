import { describe, expect, it } from "vitest";

import hero from "../../../src/components/sections/Hero.astro?raw";

describe("Hero", () => {
  it('protects the external demo link with rel="noopener noreferrer"', () => {
    expect(hero).toContain("noopener noreferrer");
  });
});
