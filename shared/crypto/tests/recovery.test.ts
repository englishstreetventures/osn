import { createHmac } from "node:crypto";

import { describe, it, expect, vi } from "vitest";

const fixedBytes = vi.hoisted(() => ({ next: null as number[] | null }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    randomBytes: (size: number) => {
      const bytes = fixedBytes.next;
      fixedBytes.next = null;
      return bytes ? Buffer.from(bytes) : actual.randomBytes(size);
    },
  };
});

import {
  RECOVERY_CODE_COUNT,
  generateRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  hashRecoveryCodeCandidates,
  normaliseRecoveryCode,
  verifyRecoveryCode,
} from "../src/recovery";

describe("generateRecoveryCode", () => {
  it("produces 128-bit dashed hex in 8 groups of 4", () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[0-9a-f]{4}(-[0-9a-f]{4}){7}$/);
  });

  it("produces fresh codes on each call", () => {
    const codes = new Set(Array.from({ length: 100 }, () => generateRecoveryCode()));
    expect(codes.size).toBe(100);
  });

  it("writes every byte as two hex digits, the small ones padded", () => {
    fixedBytes.next = [
      0x00, 0x0f, 0x10, 0xff, 0x01, 0x02, 0xab, 0xcd, 0x03, 0x04, 0x56, 0x78, 0x9a, 0xbc, 0xde,
      0xf0,
    ];
    expect(generateRecoveryCode()).toBe("000f-10ff-0102-abcd-0304-5678-9abc-def0");
  });
});

describe("generateRecoveryCodes", () => {
  it("defaults to RECOVERY_CODE_COUNT codes", () => {
    const batch = generateRecoveryCodes();
    expect(batch).toHaveLength(RECOVERY_CODE_COUNT);
  });

  it("honours a custom count", () => {
    expect(generateRecoveryCodes(3)).toHaveLength(3);
  });
});

describe("normaliseRecoveryCode", () => {
  it("strips separators and lowercases hex characters", () => {
    expect(normaliseRecoveryCode("ABCD-1234 5678-EF00")).toBe("abcd12345678ef00");
  });
});

describe("hashRecoveryCode", () => {
  it("produces the same hash for dashed and undashed input", () => {
    const code = "abcd-1234-5678-ef00-0123-4567-89ab-cdef";
    expect(hashRecoveryCode(code)).toBe(hashRecoveryCode("abcd12345678ef000123456789abcdef"));
  });

  it("is case-insensitive", () => {
    expect(hashRecoveryCode("ABCD-1234-5678-EF00-0123-4567-89AB-CDEF")).toBe(
      hashRecoveryCode("abcd-1234-5678-ef00-0123-4567-89ab-cdef"),
    );
  });

  it("ignores whitespace", () => {
    expect(hashRecoveryCode("abcd 1234 5678 ef00 0123 4567 89ab cdef")).toBe(
      hashRecoveryCode("abcd-1234-5678-ef00-0123-4567-89ab-cdef"),
    );
  });

  it("produces a domain-separated peppered HMAC distinct from unpeppered SHA-256, raw HMAC, and other peppers", () => {
    const code = "abcd-1234-5678-ef00-0123-4567-89ab-cdef";
    const pepperA = "a".repeat(32);
    const pepperB = "b".repeat(32);
    const unpeppered = hashRecoveryCode(code);
    const withA = hashRecoveryCode(code, pepperA);
    const withB = hashRecoveryCode(code, pepperB);
    const rawHmac = createHmac("sha256", pepperA).update(normaliseRecoveryCode(code)).digest("hex");
    const expectedDomainSeparated = createHmac("sha256", pepperA)
      .update("osn-recovery-code\0")
      .update(normaliseRecoveryCode(code))
      .digest("hex");
    expect(withA).toMatch(/^[0-9a-f]{64}$/);
    expect(withA).not.toBe(unpeppered);
    expect(withA).not.toBe(rawHmac);
    expect(withA).toBe(expectedDomainSeparated);
    expect(withA).not.toBe(withB);
    expect(hashRecoveryCode("ABCD 1234 5678 EF00 0123 4567 89AB CDEF", pepperA)).toBe(withA);
  });

  it("throws TypeError when given an empty string pepper", () => {
    expect(() => hashRecoveryCode("abcd-1234-5678-ef00", "")).toThrow(TypeError);
  });

  it("computes deduplicated candidate digests in one normalisation pass", () => {
    const code = "ABCD 1234 5678 EF00 0123 4567 89AB CDEF";
    const pepperA = "a".repeat(32);
    const pepperB = "b".repeat(32);
    expect(hashRecoveryCodeCandidates(code, [undefined, ""])).toEqual([hashRecoveryCode(code)]);
    expect(hashRecoveryCodeCandidates(code, [pepperA, pepperA])).toEqual([
      hashRecoveryCode(code, pepperA),
      hashRecoveryCode(code),
    ]);
    expect(hashRecoveryCodeCandidates(code, [pepperA, pepperB])).toEqual([
      hashRecoveryCode(code, pepperA),
      hashRecoveryCode(code, pepperB),
      hashRecoveryCode(code),
    ]);
  });
});

describe("verifyRecoveryCode", () => {
  it("accepts a matching code against its hash", () => {
    const code = generateRecoveryCode();
    expect(verifyRecoveryCode(code, hashRecoveryCode(code))).toBe(true);
  });

  it("rejects a different code", () => {
    const code = generateRecoveryCode();
    const other = generateRecoveryCode();
    expect(verifyRecoveryCode(other, hashRecoveryCode(code))).toBe(false);
  });

  it("accepts a matching peppered hash and rejects unpeppered or wrong-pepper hashes", () => {
    const code = generateRecoveryCode();
    const pepper = "p".repeat(32);
    const stored = hashRecoveryCode(code, pepper);
    expect(verifyRecoveryCode(code, stored, pepper)).toBe(true);
    expect(verifyRecoveryCode(code, stored)).toBe(false);
    expect(verifyRecoveryCode(code, hashRecoveryCode(code), pepper)).toBe(false);
    expect(verifyRecoveryCode(code, stored, "q".repeat(32))).toBe(false);
  });

  it("rejects a malformed stored hash without throwing", () => {
    expect(verifyRecoveryCode("abcd-1234-5678-ef00", "too short")).toBe(false);
  });
});
