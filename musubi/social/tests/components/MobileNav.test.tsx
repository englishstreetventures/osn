import { describe, expect, it } from "vitest";

import { isNavActive } from "../../src/components/nav";

describe("isNavActive", () => {
  it("marks the exact path and sub-paths active", () => {
    expect(isNavActive("/organisations", "/organisations")).toBe(true);
    expect(isNavActive("/organisations/org_1", "/organisations")).toBe(true);
    expect(isNavActive("/discover", "/organisations")).toBe(false);
  });

  it("treats the root path as Connections", () => {
    expect(isNavActive("/", "/connections")).toBe(true);
    expect(isNavActive("/", "/discover")).toBe(false);
  });
});
