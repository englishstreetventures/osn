import { describe, expect, it } from "vitest";

import { customerRef, InvalidCustomerRef, parseCustomerRef } from "../src/refs";

const ISSUER = "https://id.musubi.social";

describe("customer references", () => {
  it("round-trip an issuer and an organisation id", () => {
    const ref = customerRef(ISSUER, "org_1");
    expect(ref).toBe("https://id.musubi.social:org_1");
    expect(parseCustomerRef(ref)).toEqual({ issuer: ISSUER, orgId: "org_1" });
  });

  it("keep an issuer's port", () => {
    expect(parseCustomerRef(customerRef("http://localhost:4000", "org_1"))).toEqual({
      issuer: "http://localhost:4000",
      orgId: "org_1",
    });
  });

  it.each([
    ["an empty string", ""],
    ["no issuer", "org_1"],
    ["an issuer that is no origin", "id.musubi.social:org_1"],
    ["an issuer with a path", "https://id.musubi.social/x:org_1"],
    ["an issuer with a trailing slash", "https://id.musubi.social/:org_1"],
    ["an empty organisation id", "https://id.musubi.social:"],
    ["an extra colon", "https://id.musubi.social:org:1"],
    ["a non-web scheme", "ftp://id.musubi.social:org_1"],
    ["a padded organisation id", "https://id.musubi.social: org_1"],
  ])("refuse %s", (_name, ref) => {
    expect(() => parseCustomerRef(ref)).toThrow(InvalidCustomerRef);
  });

  it.each([
    ["an empty issuer", "", "org_1"],
    ["an empty organisation id", ISSUER, ""],
    ["an organisation id holding a colon", ISSUER, "org:1"],
  ])("are never built from %s", (_name, issuer, orgId) => {
    expect(() => customerRef(issuer, orgId)).toThrow(InvalidCustomerRef);
  });
});
