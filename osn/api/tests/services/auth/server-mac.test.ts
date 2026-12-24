import { createHash } from "node:crypto";

import { Temporal } from "@shared/temporal";
import { describe, expect, it } from "vitest";

import { duration, now } from "../../../src/lib/clock";
import { createServerMac } from "../../../src/services/auth/server-mac";

const SECRET = "s".repeat(32);

describe("createServerMac().probeKey", () => {
  it("is the same for the same identifier under the same secret, and account-id shaped", () => {
    const mac = createServerMac(SECRET);
    const key = mac.probeKey("someone@example.com");
    expect(key).toBe(createServerMac(SECRET).probeKey("someone@example.com"));
    expect(key).toMatch(/^prb_[0-9a-f]{12}$/);
    expect(key).toHaveLength("acc_0123456789ab".length);
    expect(mac.probeKey("someone-else@example.com")).not.toBe(key);
  });

  it("depends on the secret, so a list of addresses does not reverse it", () => {
    const identifier = "someone@example.com";
    const key = createServerMac(SECRET).probeKey(identifier);
    expect(createServerMac("t".repeat(32)).probeKey(identifier)).not.toBe(key);
    const unkeyed = createHash("sha256").update(`recovery-probe:${identifier}`).digest("hex");
    expect(key).not.toBe(`prb_${unkeyed.slice(0, 12)}`);
  });

  it("with no secret, keys under one made for this process, never a fixed one", () => {
    const a = createServerMac(undefined).probeKey("someone@example.com");
    const b = createServerMac(undefined).probeKey("someone@example.com");
    expect(a).toMatch(/^prb_[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe("createServerMac() discoverable challenges", () => {
  const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

  it("opens what it minted, with its nonce and expiry", () => {
    const mac = createServerMac(SECRET);
    const expiresAt = now().add(duration({ minutes: 1 }));
    const challenge = encode(mac.mintChallenge(expiresAt));
    const opened = mac.openChallenge(challenge);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(opened.expiresAt.epochMilliseconds).toBe(expiresAt.epochMilliseconds);
    const again = mac.openChallenge(encode(mac.mintChallenge(expiresAt)));
    expect(again.ok && opened.ok && again.nonce !== opened.nonce).toBe(true);
  });

  it.each([
    ["the nonce", 0],
    ["the expiry", 20],
    ["the MAC", 40],
  ])("refuses one changed byte in %s", (_part, index) => {
    const mac = createServerMac(SECRET);
    const bytes = mac.mintChallenge(now().add(duration({ minutes: 1 })));
    bytes[index] = bytes[index]! ^ 0x01;
    expect(mac.openChallenge(encode(bytes))).toEqual({ ok: false, reason: "forged" });
  });

  it("refuses a later expiry written over a real one", () => {
    const mac = createServerMac(SECRET);
    const bytes = mac.mintChallenge(now().subtract(duration({ seconds: 1 })));
    new DataView(bytes.buffer, bytes.byteOffset).setBigUint64(
      16,
      BigInt(now().add(duration({ minutes: 10 })).epochMilliseconds),
    );
    expect(mac.openChallenge(encode(bytes))).toEqual({ ok: false, reason: "forged" });
  });

  it("refuses a challenge minted under another secret", () => {
    const challenge = encode(
      createServerMac("t".repeat(32)).mintChallenge(now().add(duration({ minutes: 1 }))),
    );
    expect(createServerMac(SECRET).openChallenge(challenge)).toEqual({
      ok: false,
      reason: "forged",
    });
  });

  it.each([
    ["empty", ""],
    ["too short", encode(new Uint8Array(55))],
    ["too long", encode(new Uint8Array(57))],
    ["not base64url", "!".repeat(75)],
  ])("refuses a malformed challenge (%s)", (_what, challenge) => {
    expect(createServerMac(SECRET).openChallenge(challenge)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("answers an expired challenge as expired, not forged", () => {
    const mac = createServerMac(SECRET);
    const challenge = encode(mac.mintChallenge(now().subtract(duration({ milliseconds: 1 }))));
    expect(mac.openChallenge(challenge)).toEqual({ ok: false, reason: "expired" });
  });

  it("writes the expiry into bytes 16 to 24 as epoch milliseconds, so challenges outlive a deploy", () => {
    const mac = createServerMac(SECRET);
    const expiresAt = Temporal.Instant.fromEpochMilliseconds(1_767_225_720_789);
    const bytes = mac.mintChallenge(expiresAt);
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    expect(view.getBigUint64(16)).toBe(1_767_225_720_789n);
    const opened = mac.openChallenge(
      encode(bytes),
      Temporal.Instant.fromEpochMilliseconds(1_767_225_600_789),
    );
    expect(opened.ok && opened.expiresAt.epochMilliseconds).toBe(1_767_225_720_789);
  });

  it("opens a challenge until the millisecond before its expiry", () => {
    const mac = createServerMac(SECRET);
    const expiresAt = Temporal.Instant.fromEpochMilliseconds(1_767_225_720_789);
    const challenge = encode(mac.mintChallenge(expiresAt));
    const before = expiresAt.subtract(duration({ milliseconds: 1 }));
    expect(mac.openChallenge(challenge, before).ok).toBe(true);
    expect(mac.openChallenge(challenge, expiresAt)).toEqual({ ok: false, reason: "expired" });
  });
});
