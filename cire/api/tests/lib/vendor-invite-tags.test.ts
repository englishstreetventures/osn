import { describe, expect, it } from "bun:test";
import { createHmac, hkdfSync } from "node:crypto";

import { deriveGuestLinkKeys, mailboxTag } from "../../src/lib/guest-comms-links";
import { vendorInviteTagsFor } from "../../src/lib/vendor-invite-tags";
import { VENDOR_INVITE_SECRET as SECRET } from "../test-helpers/vendor-invite-tags";

const documented = (info: string, value: string) =>
  createHmac("sha256", Buffer.from(hkdfSync("sha256", SECRET, "", info, 32)))
    .update(value)
    .digest("hex");

const INVITE = { osnProfileId: "usr_a", weddingId: "wed_a", email: "vic-flowers@example.com" };

describe("vendorInviteTagsFor", () => {
  it("tags each count by its documented key, the same on every call", async () => {
    const tagsOf = vendorInviteTagsFor(SECRET)!;
    const expected = {
      mailbox: documented("cire-vendor-invite-mailbox-v1", "vic-flowers@example.com"),
      pair: documented("cire-vendor-invite-pair-v1", '["usr_a","vic-flowers@example.com"]'),
      organiser: documented("cire-vendor-invite-organiser-v1", "usr_a"),
      wedding: documented("cire-vendor-invite-wedding-v1", "wed_a"),
    };
    expect(await tagsOf(INVITE)).toEqual(expected);
    expect(await tagsOf({ ...INVITE, email: "vic-flowers+one@example.com" })).toEqual(expected);
  });

  it.each([
    ["vic.flowers@proton.me", "vicflowers@proton.me"],
    ["vic-flowers@protonmail.com", "vicflowers@proton.me"],
    ["vic_flowers@pm.me", "vicflowers@proton.me"],
    ["v.i-c_flowers+one@pm.me", "vicflowers@proton.me"],
    ["-_-@proton.me", "-_-@proton.me"],
    ["-_-+one@pm.me", "-_-@proton.me"],
  ])("counts %s under the mailbox %s", async (email, mailbox) => {
    const tags = await vendorInviteTagsFor(SECRET)!({ ...INVITE, email });
    expect(tags.mailbox).toBe(documented("cire-vendor-invite-mailbox-v1", mailbox));
    expect(tags.pair).toBe(
      documented("cire-vendor-invite-pair-v1", JSON.stringify(["usr_a", mailbox])),
    );
  });

  it("gives no tag twice over other people, weddings, secrets and guests", async () => {
    const tagsOf = vendorInviteTagsFor(SECRET)!;
    const one = await tagsOf(INVITE);
    const other = await tagsOf({
      osnProfileId: "usr_b",
      weddingId: "wed_b",
      email: "b@example.com",
    });
    const elsewhere = await vendorInviteTagsFor(`${SECRET}-other`)!(INVITE);
    const guest = await mailboxTag((await deriveGuestLinkKeys(SECRET)).mailbox, INVITE.email);
    const all = [one, other, elsewhere].flatMap((tags) => Object.values(tags));
    expect(new Set([...all, guest]).size).toBe(13);
  });

  it.each([[undefined], [null], [""], ["x".repeat(31)]])("is null for the secret %p", (secret) => {
    expect(vendorInviteTagsFor(secret)).toBeNull();
  });

  it("takes a secret of 32 characters", () => {
    expect(vendorInviteTagsFor("x".repeat(32))).not.toBeNull();
  });
});
