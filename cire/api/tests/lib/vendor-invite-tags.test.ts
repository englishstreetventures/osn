import { describe, expect, it } from "bun:test";
import { createHmac, hkdfSync } from "node:crypto";

import { deriveGuestLinkKeys, mailboxTag } from "../../src/lib/guest-comms-links";
import { vendorInviteTagsFor } from "../../src/lib/vendor-invite-tags";
import { VENDOR_INVITE_SECRET as SECRET } from "../test-helpers/vendor-invite-tags";

const documented = (info: string, value: string) =>
  createHmac("sha256", Buffer.from(hkdfSync("sha256", SECRET, "", info, 32)))
    .update(value)
    .digest("hex");

describe("vendorInviteTagsFor", () => {
  it("tags the mailbox and the organiser by the documented keys, the same on every call", async () => {
    const tagsOf = vendorInviteTagsFor(SECRET)!;
    const expected = {
      mailbox: documented("cire-vendor-invite-mailbox-v1", "vic@gmail.com"),
      organiser: documented("cire-vendor-invite-organiser-v1", "usr_a"),
    };
    expect(await tagsOf("usr_a", "vic@gmail.com")).toEqual(expected);
    expect(await tagsOf("usr_a", "v.i.c+flowers@googlemail.com")).toEqual(expected);
  });

  it("gives another tag to another mailbox, organiser and secret, and to a guest's", async () => {
    const tagsOf = vendorInviteTagsFor(SECRET)!;
    const { mailbox, organiser } = await tagsOf("usr_a", "vic@example.com");
    const other = await tagsOf("usr_b", "vi@example.com");
    const elsewhere = await vendorInviteTagsFor(`${SECRET}-other`)!("usr_a", "vic@example.com");
    const guest = await mailboxTag((await deriveGuestLinkKeys(SECRET)).mailbox, "vic@example.com");
    expect(
      new Set([
        mailbox,
        organiser,
        other.mailbox,
        other.organiser,
        elsewhere.mailbox,
        elsewhere.organiser,
        guest,
      ]).size,
    ).toBe(7);
  });

  it.each([[undefined], [null], [""], ["x".repeat(31)]])("is null for the secret %p", (secret) => {
    expect(vendorInviteTagsFor(secret)).toBeNull();
  });

  it("takes a secret of 32 characters", () => {
    expect(vendorInviteTagsFor("x".repeat(32))).not.toBeNull();
  });
});
