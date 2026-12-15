import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { guestLinkKeysFor, openGuestLink } from "../../src/lib/guest-comms-links";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { bootGuestCommsSend, LINK_SECRET } from "./guest-comms-send";

const HOOK_TIMEOUT_MS = 60_000;

let booted: Awaited<ReturnType<typeof bootGuestCommsSend>>;
beforeAll(async () => {
  booted = await bootGuestCommsSend();
}, HOOK_TIMEOUT_MS);
afterAll(async () => {
  await booted?.mf.dispose();
});

describe("a guest email send on workerd", () => {
  it("seals links this service opens, and posts each address to Resend once", async () => {
    await booted.seed("wed_small", 3, false);
    const report = await booted.send("wed_small");
    expect(report.results).toEqual({
      "save_the_date/skipped": 3,
      "address_confirmation/asked": 3,
    });
    expect(booted.posted).toHaveLength(1);
    const emails = booted.posted[0]!;
    expect(emails.map((e) => e.to[0]).toSorted()).toEqual([
      "guest0.wed_small@example.test",
      "guest1.wed_small@example.test",
      "guest2.wed_small@example.test",
    ]);
    const keys = await guestLinkKeysFor(LINK_SECRET)!();
    for (const email of emails) {
      const [link] = /https:\/\/api\.example\.test\/api\/guest-comms\/confirm\?t=\S+/.exec(
        email.text,
      )!;
      const target = await openGuestLink(keys.confirm, new URL(link).searchParams.get("t")!);
      expect(target).toMatchObject({
        weddingId: "wed_small",
        to: { address: await hashGuestEmail("wed_small", email.to[0]!) },
      });
    }
  });
});
