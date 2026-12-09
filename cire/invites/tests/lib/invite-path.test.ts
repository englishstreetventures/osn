import { describe, expect, it } from "vitest";

import { invitePath } from "../../src/lib/invite";

describe("invitePath", () => {
  it("encodes a slug that would otherwise change the URL's shape", () => {
    expect(invitePath("a b")).toBe("/cire/invite?slug=a%20b");
    expect(invitePath("../other")).toBe("/cire/invite?slug=..%2Fother");
    expect(invitePath("a?b#c")).toBe("/cire/invite?slug=a%3Fb%23c");
  });
});
