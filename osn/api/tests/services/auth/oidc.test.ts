import { afterEach, describe, expect, it } from "vitest";

import { clientNameSkeleton } from "../../../src/services/auth/oidc";

afterEach(() => {
  delete (Object.prototype as Record<string, unknown>).δ;
});

describe("clientNameSkeleton", () => {
  it("does not fold a character that is only an inherited property", () => {
    const proto = Object.prototype as Record<string, string>;
    expect(Object.hasOwn(proto, "δ")).toBe(false);
    expect(clientNameSkeleton("aδb")).toBe("ab");
    Object.defineProperty(proto, "δ", {
      value: "z",
      configurable: true,
      enumerable: false,
      writable: true,
    });
    try {
      expect(clientNameSkeleton("aδb")).toBe("ab");
    } finally {
      delete proto.δ;
    }
  });
});
