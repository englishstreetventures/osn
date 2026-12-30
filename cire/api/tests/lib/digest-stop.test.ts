import { describe, expect, it } from "bun:test";

import {
  deriveDigestStopKey,
  digestStopUrl,
  signDigestStopToken,
  verifyDigestStopToken,
} from "../../src/lib/digest-stop";

const target = { weddingId: "wed_1", osnProfileId: "usr_ama", seatId: "whost_1", generation: 7 };

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

async function signed(key: CryptoKey, payload: string): Promise<string> {
  const bytes = new TextEncoder().encode(payload);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes));
  return `${b64url(bytes)}.${b64url(mac)}`;
}

describe("digest stop tokens", () => {
  it("refuse a payload changed to name someone else", async () => {
    const key = await deriveDigestStopKey("client-secret");
    const [, mac] = (await signDigestStopToken(key, target)).split(".");
    const forged = btoa("v1\nwed_1\nusr_jonah")
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    expect(await verifyDigestStopToken(key, `${forged}.${mac}`)).toBeNull();
  });

  it("refuse a generation changed under the old signature", async () => {
    const key = await deriveDigestStopKey("client-secret");
    const [, mac] = (await signDigestStopToken(key, target)).split(".");
    const [payload] = (await signDigestStopToken(key, { ...target, generation: 8 })).split(".");
    expect(await verifyDigestStopToken(key, `${payload}.${mac}`)).toBeNull();
  });

  it("read a v1 payload as generation 0 of any seat", async () => {
    const key = await deriveDigestStopKey("client-secret");
    expect(await verifyDigestStopToken(key, await signed(key, "v1\nwed_1\nusr_ama"))).toEqual({
      weddingId: "wed_1",
      osnProfileId: "usr_ama",
      seatId: null,
      generation: 0,
    });
  });

  it.each(["", "abc", "a.b.c", "!!!.???", "x".repeat(600)])(
    "refuse a malformed token (%#)",
    async (token) => {
      const key = await deriveDigestStopKey("client-secret");
      expect(await verifyDigestStopToken(key, token)).toBeNull();
    },
  );

  it("build a link on the API origin that carries the token intact", async () => {
    const key = await deriveDigestStopKey("client-secret");
    const url = new URL(await digestStopUrl("https://api.example.test/", key, target));
    expect(url.origin + url.pathname).toBe("https://api.example.test/api/rsvp-digest/stop");
    expect(await verifyDigestStopToken(key, url.searchParams.get("t") ?? "")).toEqual(target);
  });

  it.each([
    ["another version", "v2\nwed_1\nusr_ama"],
    ["a missing profile id", "v1\nwed_1\n"],
    ["an extra field", "v1\nwed_1\nusr_ama\nextra"],
    ["a version not known here", "v3\nwed_1\nusr_ama\nwhost_1\n0"],
    ["a v1 label on v2's fields", "v1\nwed_1\nusr_ama\nwhost_1\n0"],
    ["no generation", "v2\nwed_1\nusr_ama\nwhost_1"],
    ["an empty generation", "v2\nwed_1\nusr_ama\nwhost_1\n"],
    ["an empty seat id", "v2\nwed_1\nusr_ama\n\n0"],
    ["a v2 field too many", "v2\nwed_1\nusr_ama\nwhost_1\n0\nextra"],
    ["a generation below zero", "v2\nwed_1\nusr_ama\nwhost_1\n-1"],
    ["a generation that is not a whole number", "v2\nwed_1\nusr_ama\nwhost_1\n1.5"],
    ["a generation written another way", "v2\nwed_1\nusr_ama\nwhost_1\n01"],
  ])("refuse a correctly signed payload with %s", async (_label, payload) => {
    const key = await deriveDigestStopKey("client-secret");
    expect(await verifyDigestStopToken(key, await signed(key, payload))).toBeNull();
  });

  it("never verify an id that holds a line break as someone else", async () => {
    const key = await deriveDigestStopKey("client-secret");
    const token = await signDigestStopToken(key, { ...target, osnProfileId: "usr_a\nx" });
    expect(await verifyDigestStopToken(key, token)).toBeNull();
  });
});
