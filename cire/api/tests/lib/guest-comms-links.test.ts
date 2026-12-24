import { describe, expect, it } from "bun:test";
import { createHmac, hkdfSync } from "node:crypto";

import { Temporal } from "@shared/temporal";

import {
  deriveGuestLinkKeys,
  guestLinkKeysFor,
  guestLinkUrl,
  mailboxTag,
  openGuestLink,
  sealGuestLink,
} from "../../src/lib/guest-comms-links";

const SECRET = "guest-link-secret-for-tests-0123456789";
const HASH = "a".repeat(128);
const SENT_AT_S = 1_766_000_000;
const target = {
  weddingId: "wed_abc",
  guestId: "gst_123",
  emailHash: HASH,
  osnAccountId: null,
  sentAt: Temporal.Instant.fromEpochMilliseconds(SENT_AT_S * 1000),
};
const accountTarget = { ...target, osnAccountId: "acc_456" };

const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const bytesOf = (token: string): Uint8Array =>
  Uint8Array.from(atob(token.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

const INFO = { unsubscribe: "cire-guest-unsubscribe-v1", confirm: "cire-guest-confirm-v1" };

async function sealAsDocumented(
  kind: keyof typeof INFO,
  payload: string | Uint8Array,
): Promise<string> {
  const encoder = new TextEncoder();
  const ikm = await crypto.subtle.importKey("raw", encoder.encode(SECRET), "HKDF", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode(INFO[kind]) },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = new Uint8Array(12).fill(7);
  const plain = typeof payload === "string" ? encoder.encode(payload) : payload;
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv);
  out.set(sealed, iv.length);
  return b64url(out);
}

const documented = (
  guestId: string,
  { hash = HASH, sentAt = String(SENT_AT_S), account = "" } = {},
): string => ["v1", "wed_abc", guestId, hash, sentAt, account].join("\n");

describe("guest comms links", () => {
  it("opens what it sealed, with the same kind of key, for a seat's own address and an account's, to the second", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    for (const t of [target, accountTarget]) {
      for (const guestId of ["g", "gs", "gst"]) {
        const sentAt = t.sentAt.add({ milliseconds: 999 });
        const token = await sealGuestLink(keys.unsubscribe, { ...t, guestId, sentAt });
        expect(await openGuestLink(keys.unsubscribe, token)).toEqual({ ...t, guestId });
      }
    }
  });

  it("opens a token made to the documented format, so links already sent keep working", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    for (const kind of ["unsubscribe", "confirm"] as const) {
      expect(
        await openGuestLink(keys[kind], await sealAsDocumented(kind, documented("gst_123"))),
      ).toEqual(target);
      expect(
        await openGuestLink(
          keys[kind],
          await sealAsDocumented(kind, documented("gst_123", { account: "acc_456" })),
        ),
      ).toEqual(accountTarget);
    }
  });

  it.each([
    ["another version", documented("gst_123").replace("v1", "v2")],
    ["an extra field", `${documented("gst_123")}\nextra`],
    ["no account field", documented("gst_123").slice(0, -1)],
    ["a hash with a character before it", documented("gst_123", { hash: `0${HASH}` })],
    ["a hash with a character after it", documented("gst_123", { hash: `${HASH}0` })],
    ["no time", documented("gst_123", { sentAt: "" })],
    ["a time that is not one", documented("gst_123", { sentAt: "1766000000x" })],
    ["a time with a character before it", documented("gst_123", { sentAt: "x1766000000" })],
    ["a time of 13 digits", documented("gst_123", { sentAt: "1".repeat(13) })],
    ["a byte-order mark before it", `\uFEFF${documented("gst_123")}`],
    [
      "bytes that are not UTF-8",
      Uint8Array.from([
        ...new TextEncoder().encode(documented("gst_123", { account: "acc" })),
        0xff,
      ]),
    ],
  ])("refuses a sealed payload with %s", async (_, payload) => {
    const keys = await deriveGuestLinkKeys(SECRET);
    expect(
      await openGuestLink(keys.unsubscribe, await sealAsDocumented("unsubscribe", payload)),
    ).toBeNull();
  });

  it("takes a token of 512 characters and refuses a longer one", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    const fixed = documented("").length;
    const at512 = await sealAsDocumented("unsubscribe", documented("g".repeat(356 - fixed)));
    expect(at512).toHaveLength(512);
    expect(await openGuestLink(keys.unsubscribe, at512)).not.toBeNull();
    const over = await sealAsDocumented("unsubscribe", documented("g".repeat(357 - fixed)));
    expect(over.length).toBeGreaterThan(512);
    expect(await openGuestLink(keys.unsubscribe, over)).toBeNull();
  });

  it("refuses a token with a space or padding added", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    const token = await sealGuestLink(keys.unsubscribe, target);
    const middle = Math.floor(token.length / 2);
    for (const changed of [
      `${token.slice(0, middle)} ${token.slice(middle)}`,
      ` ${token}`,
      `${token} `,
    ]) {
      expect(await openGuestLink(keys.unsubscribe, changed)).toBeNull();
    }
  });

  it("refuses a token with any byte changed", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    const bytes = bytesOf(await sealGuestLink(keys.confirm, target));
    for (const at of [0, 12, bytes.length - 1]) {
      const changed = bytes.slice();
      changed[at] = changed[at]! ^ 1;
      expect(await openGuestLink(keys.confirm, b64url(changed))).toBeNull();
    }
  });

  it("refuses a token sealed for the other link, or under another secret", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    const other = await deriveGuestLinkKeys(`${SECRET}-other`);
    const unsubscribe = await sealGuestLink(keys.unsubscribe, target);
    expect(await openGuestLink(keys.confirm, unsubscribe)).toBeNull();
    expect(await openGuestLink(other.unsubscribe, unsubscribe)).toBeNull();
  });

  it.each([
    ["empty", ""],
    ["too long", "A".repeat(513)],
    ["not base64url", "abc+/def"],
    ["too short for an IV and a tag", b64url(new Uint8Array(20))],
  ])("refuses a %s token", async (_, token) => {
    const keys = await deriveGuestLinkKeys(SECRET);
    expect(await openGuestLink(keys.unsubscribe, token)).toBeNull();
  });

  it("refuses a sealed payload that does not name a hash of 128 lower-case hex", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    for (const emailHash of [
      "A".repeat(128),
      "a".repeat(64),
      "a".repeat(127),
      "a".repeat(129),
      "g".repeat(128),
    ]) {
      const token = await sealGuestLink(keys.unsubscribe, { ...target, emailHash });
      expect(await openGuestLink(keys.unsubscribe, token)).toBeNull();
    }
    for (const id of ["", "a\nb"]) {
      const token = await sealGuestLink(keys.unsubscribe, { ...target, guestId: id });
      expect(await openGuestLink(keys.unsubscribe, token)).toBeNull();
    }
  });

  it("seals the same target differently each time and shows none of it", async () => {
    const keys = await deriveGuestLinkKeys(SECRET);
    const a = await sealGuestLink(keys.unsubscribe, target);
    const b = await sealGuestLink(keys.unsubscribe, target);
    expect(a).not.toBe(b);
    const decoded = new TextDecoder().decode(bytesOf(a));
    for (const part of [target.weddingId, target.guestId, HASH]) {
      expect(a).not.toContain(part);
      expect(decoded).not.toContain(part);
    }
    expect(a.length).toBeLessThanOrEqual(512);
  });

  it("tags a mailbox by the documented key, the same for every spelling of it and under no other secret", async () => {
    const { mailbox } = await deriveGuestLinkKeys(SECRET);
    const key = hkdfSync("sha256", SECRET, "", "cire-guest-mailbox-v1", 32);
    const documentedTag = createHmac("sha256", Buffer.from(key))
      .update("vic@gmail.com")
      .digest("hex");
    for (const email of ["vic@gmail.com", "v.i.c+wedding@googlemail.com"]) {
      expect(await mailboxTag(mailbox, email)).toBe(documentedTag);
    }
    const elsewhere = await mailboxTag(mailbox, "vic@icloud.com");
    expect(await mailboxTag(mailbox, "vic+a+b@icloud.com")).toBe(elsewhere);
    for (const email of ["v.ic@icloud.com", "vic@me.com"]) {
      expect(await mailboxTag(mailbox, email)).not.toBe(elsewhere);
    }
    expect(await mailboxTag(mailbox, "+a@icloud.com")).not.toBe(
      await mailboxTag(mailbox, "+b@icloud.com"),
    );
    expect(await mailboxTag(mailbox, "vi@gmail.com")).not.toBe(documentedTag);
    const other = await deriveGuestLinkKeys(`${SECRET}-other`);
    expect(await mailboxTag(other.mailbox, "vic@gmail.com")).not.toBe(documentedTag);
    expect(mailbox.extractable).toBe(false);
    expect(mailbox.usages).toEqual(["sign"]);
  });

  it("builds each link on the API's own origin", () => {
    expect(guestLinkUrl("https://api.example.test//", "unsubscribe", "t0k")).toBe(
      "https://api.example.test/api/guest-comms/unsubscribe?t=t0k",
    );
    expect(guestLinkUrl("https://api.example.test/", "unsubscribe", "t0k")).toBe(
      "https://api.example.test/api/guest-comms/unsubscribe?t=t0k",
    );
    expect(guestLinkUrl("https://api.example.test", "confirm", "a+b")).toBe(
      "https://api.example.test/api/guest-comms/confirm?t=a%2Bb",
    );
  });

  it("treats a secret under 32 characters as none", () => {
    expect(guestLinkKeysFor(undefined)).toBeNull();
    expect(guestLinkKeysFor("x".repeat(31))).toBeNull();
    expect(guestLinkKeysFor("x".repeat(32))).not.toBeNull();
  });
});
