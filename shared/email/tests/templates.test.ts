import { describe, it, expect } from "vitest";

import {
  renderTemplate,
  type AccountEmailTemplate,
  type EmailTemplate,
  type EmailTemplateData,
} from "../src/templates";

describe("renderTemplate", () => {
  it("renders the sign-up link with the handle it creates and how long it works", () => {
    const url = "https://musubi.social/verify/signup_0123456789ab#" + "a".repeat(64);
    const out = renderTemplate("link-registration", {
      url,
      ttlMinutes: 10,
      instanceName: "Musubi",
      handle: "ada",
    });
    expect(out.subject).toMatchInlineSnapshot(`"Confirm your Musubi email"`);
    expect(out.text).toContain(url);
    expect(out.text).toContain("@ada");
    expect(out.text).toContain("10 minutes");
    expect(out.html).toContain(`href="${url}"`);
    expect(out.html).toContain("@ada");
    expect(out.html.startsWith("<!doctype html>")).toBe(true);
  });

  it("escapes the link in the href and the text of the HTML", () => {
    const out = renderTemplate("link-registration", {
      url: 'https://x.test/verify/a"><script>#s',
      ttlMinutes: 10,
      instanceName: "Musubi",
      handle: "ada",
    });
    expect(out.html).not.toContain("<script>");
    expect(out.html).not.toContain('a"><');
    expect(out.html).toContain("&lt;script&gt;");
  });

  it("escapes the recovery link and the device that asked, and carries no code", () => {
    const url = 'https://x.test/verify/recovery_0123456789ab#"><script>';
    const out = renderTemplate("link-recovery", {
      url,
      ttlMinutes: 10,
      instanceName: "Musubi",
      device: "<b>Chrome</b> on macOS",
    });
    expect(out.subject).toBe("Recover your Musubi account");
    expect(out.html).not.toContain("<script>");
    expect(out.html).not.toContain("<b>");
    expect(out.html).toContain("&lt;b&gt;Chrome&lt;/b&gt; on macOS");
    expect(out.text).toContain(url);
    expect(out.text).not.toMatch(/\b\d{6}\b/);
  });

  it("renders the email-change link with somebody-asked framing and no code", () => {
    const url = "https://musubi.social/verify/emailchange_0123456789ab#" + "a".repeat(64);
    const out = renderTemplate("link-email-change", {
      url,
      ttlMinutes: 10,
      instanceName: "Musubi",
    });
    expect(out.subject).toBe("Confirm your new Musubi email");
    expect(out.text).toContain("If that wasn't you");
    expect(out.text).toContain(url);
    expect(out.html).toContain(`href="${url}"`);
    expect(out.text).not.toMatch(/\b\d{6}\b/);
  });

  it("names the action a step-up link confirms, and escapes it", () => {
    const url = 'https://x.test/verify/stepup_0123456789ab#"><script>';
    const out = renderTemplate("link-step-up", {
      url,
      ttlMinutes: 10,
      instanceName: "Musubi",
      action: "download a copy of the account's <data>",
      device: null,
    });
    expect(out.subject).toBe("Confirm it's you on Musubi");
    expect(out.text).toContain("asked to download a copy of the account's <data>");
    expect(out.text).toContain("type the number");
    expect(out.html).not.toContain("<script>");
    expect(out.html).not.toContain("<data>");
    expect(out.text).not.toMatch(/\b\d{6}\b/);
  });

  it("recovery templates never include codes", () => {
    const gen = renderTemplate("recovery-generated", { instanceName: "Musubi" });
    const used = renderTemplate("recovery-consumed", { instanceName: "Musubi" });
    for (const out of [gen, used]) {
      expect(out.text).not.toMatch(/\b\d{4,}\b/);
      expect(out.html).not.toMatch(/\b\d{4,}\b/);
    }
  });

  it("passkey templates never include codes", () => {
    const added = renderTemplate("passkey-added", { instanceName: "Musubi" });
    const removed = renderTemplate("passkey-removed", { instanceName: "Musubi" });
    for (const out of [added, removed]) {
      expect(out.text).not.toMatch(/\b\d{4,}\b/);
      expect(out.html).not.toMatch(/\b\d{4,}\b/);
    }
  });

  it("email-changed masks the new address and keeps it out of the subject", () => {
    const out = renderTemplate("email-changed", {
      newEmail: "alice@example.com",
      instanceName: "Musubi",
    });
    expect(out.text).toContain("a•••@example.com");
    expect(out.html).toContain("a&bull;&bull;&bull;@example.com");
    for (const part of [out.subject, out.text, out.html]) {
      expect(part).not.toContain("alice");
    }
    expect(out.subject).not.toContain("@");
    expect(out.subject).not.toContain("example.com");
  });

  it("email-changed escapes markup in the new address's domain", () => {
    const out = renderTemplate("email-changed", {
      newEmail: "x@<img/src=y>.com",
      instanceName: "Musubi",
    });
    expect(out.html).toContain("&lt;img/src=y&gt;.com");
    expect(out.html).not.toContain("<img");
  });

  it("email-changed drops control and format characters from the new address", () => {
    const out = renderTemplate("email-changed", {
      newEmail: "\u202Eab@exa\u200Bmple.com",
      instanceName: "Musubi",
    });
    for (const part of [out.subject, out.text, out.html]) {
      expect(part).not.toMatch(/[\u202E\u200B]/);
    }
    expect(out.text).toContain("a•••@example.com");
  });

  it("email-changed keeps a first character outside the BMP whole", () => {
    const out = renderTemplate("email-changed", {
      newEmail: "\u{1F600}x@example.com",
      instanceName: "Musubi",
    });
    expect(out.text).toContain("\u{1F600}•••@example.com");
  });

  const fixtures = {
    "enquiry-new": {
      vendorName: "Bloom & Co",
      weddingName: "Ama & Jonah",
      message: "Are you free on the 10th?",
      threadUrl: "https://example.test/thread/1",
      unclaimed: false,
    },
    "enquiry-reply": {
      recipientName: "Ama",
      senderName: "Bloom & Co",
      message: "We are.",
      threadUrl: "https://example.test/thread/1",
    },
    "enquiry-quote": {
      vendorName: "Bloom & Co",
      amountFormatted: "A$1,200.00",
      threadUrl: "https://example.test/thread/1",
    },
    "account-data-link": { instanceName: "Musubi", url: "https://example.test/settings#account" },
    "account-deleted": {
      instanceName: "Musubi",
      handles: ["ada"],
      handlesHeldUntil: 1_800_000_000,
      kept: [{ app: "Pulse", what: "An event", erasedOn: null, requestUrl: null }],
      organisations: [{ handle: "adaco", newOwnerHandle: null }],
    },
    "account-deletion-cancelled": { instanceName: "Musubi", appUrl: "https://example.test" },
    "change-notice": {
      instanceName: "Musubi",
      document: "privacy notice",
      changes: ["We now keep sign-in records for 12 months."],
      takesEffect: 1_798_761_600,
      url: "https://example.test/privacy",
    },
    "account-deletion-scheduled": {
      instanceName: "Musubi",
      deletesAt: 1_800_000_000,
      appUrl: "https://example.test",
      deleteEverything: false,
      plan: [{ label: "You own Ada Co.", outcome: "It is deleted.", keptUntil: null }],
    },
    "organisation-invite": {
      instanceName: "Musubi",
      organisationHandle: "adaco",
      invitedHandle: "grace",
      inviterHandle: "ada",
      role: "member",
      joinUrl: "https://example.test/organisations",
      expiresAt: 1_800_000_000,
    },
    "organisation-ownership-offer": {
      instanceName: "Musubi",
      organisationHandle: "adaco",
      offeredHandle: "grace",
      ownerHandle: "ada",
      acceptUrl: "https://example.test/organisations",
      expiresAt: 1_800_000_000,
    },
    "organisation-ownership-received": {
      instanceName: "Musubi",
      organisationHandle: "adaco",
      declineUrl: "https://example.test/organisations/adaco?decline=1",
      declineUntil: 1_800_000_000,
      cause: "owner_deleted",
    },
    "link-registration": {
      url: "https://example.test/verify/signup_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName: "Musubi",
      handle: "ada",
    },
    "link-step-up": {
      url: "https://example.test/verify/stepup_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName: "Musubi",
      action: "add a passkey",
      device: null,
    },
    "link-email-change": {
      url: "https://example.test/verify/emailchange_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName: "Musubi",
    },
    "recovery-generated": { instanceName: "Musubi" },
    "recovery-consumed": { instanceName: "Musubi" },
    "link-recovery": {
      url: "https://example.test/verify/recovery_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName: "Musubi",
      device: null,
    },
    "recovery-used": { disownUrl: "https://example.test/disown/abc", instanceName: "Musubi" },
    "totp-enrolled": { instanceName: "Musubi" },
    "totp-disabled": { instanceName: "Musubi" },
    "passkey-added": { instanceName: "Musubi" },
    "passkey-removed": { instanceName: "Musubi" },
    "cross-device-login": { instanceName: "Musubi" },
    "email-changed": { newEmail: "alice@example.com", instanceName: "Musubi" },
    "registry-gift-summary": {
      weddingName: "Ama & Jonah",
      retainedFrom: { rule: "final-event", on: "2025-05-10" },
      sweptOn: "2026-05-11",
      giftCount: 3,
      giftCurrency: "AUD",
      giftTotals: [{ currency: "AUD", total: "A$300.00", count: 3 }],
      gifts: [{ on: "2025-05-11", amount: "A$100.00", otherCurrency: null }],
      giftsUnlisted: 2,
      listPurchased: 1,
      listReserved: 2,
    },
    "registry-payout-holder-erased": {
      weddingName: "Ama & Jonah",
      moneyGiftsUrl: "https://host.example.test/#/w/wed_1/registry/settings",
    },
    "registry-payout-retired": {
      weddingName: "Ama & Jonah",
      actorName: "Ama Mensah (@ama)",
      namedName: "@jonah",
      holderName: null,
      reason: "handed_over",
      audience: "owner",
      moneyGiftsUrl: "https://host.example.test/#/w/wed_1/registry/settings",
    },
    "guest-address-confirmation": {
      weddingName: "Ama & Jonah",
      unsubscribeUrl: "https://api.example.test/api/guest-comms/unsubscribe?t=abc",
      privacyNoticeUrl: "https://invite.example.test/privacy",
      hostAdded: true,
      confirmUrl: "https://api.example.test/api/guest-comms/confirm?t=def",
    },
    "guest-address-saved": {
      weddingName: "Ama & Jonah",
      unsubscribeUrl: "https://api.example.test/api/guest-comms/unsubscribe?t=abc",
      privacyNoticeUrl: "https://invite.example.test/privacy",
      hostAdded: false,
      invitationUrl: "https://invite.example.test/cire/invite?slug=ama-jonah",
    },
    "guest-mail-failing": { env: "dev", reason: "daily_quota" },
    "rsvp-change-digest": {
      weddingName: "Ama & Jonah",
      households: 2,
      counts: { reply_new: 2 },
      rsvpUrl: "https://example.test/#/w/wed_1/guests/rsvps",
    },
    "vendor-claim-invite": {
      claimUrl: "https://example.test/claim/abc",
      noticeUrl: "https://example.test/privacy/vendors/",
      contactEmail: "privacy@example.test",
    },
    "vendor-claim-review-pending": { pending: 2, oldestWaitingDays: 3, env: "production" },
    "support-answer": {
      productName: "Cire",
      reference: "CS-7K4M2Q",
      askedAt: 1_798_617_600,
      answer: "It works again.",
    },
    "support-answer-waiting": { productName: "Cire", url: "https://host.example.test" },
    "support-owner-tickets": { env: "dev", inboxUrl: "https://support.example.test" },
    "support-owner-limit": {
      env: "dev",
      limitName: "Cire's emails for the day",
      day: 1_798_588_800,
      advice: "Buy a larger plan.",
      inboxUrl: "https://support.example.test/limits/cire_mail/2026-12-30",
    },
    "r2-reconcile-alert": {
      kind: "held",
      env: "production",
      bucket: "cire-sheets",
      referencingRows: 40,
      previousRows: 100,
      heldRuns: 1,
      runsLeft: 6,
    },
    "upgrade-refund": {
      weddingName: "Ama & Jonah",
      tierName: "Gold",
      amount: "A$79.00",
      contactEmail: "help@cire.example.test",
      portalUrl: "https://host.example.test",
    },
    "wedding-delete-started": {
      weddingName: "Ama & Jonah",
      actorName: "Ama Mensah (@ama)",
      audience: "owner",
      restoreUntil: "9 October 2026, 14:05 UTC",
      restoreDays: 7,
      portalUrl: "https://host.example.test",
    },
    "wedding-owner-change": {
      weddingName: "Ama & Jonah",
      actorName: "Ama Mensah (@ama)",
      subjectName: "@jonah",
      change: "removed",
      audience: "owner",
      self: false,
      portalUrl: "https://host.example.test",
    },
  } satisfies { [K in EmailTemplate]: EmailTemplateData<K> };

  it("renders every declared template without throwing", () => {
    const templates = Object.keys(fixtures) as readonly EmailTemplate[];
    expect(templates.length).toBeGreaterThan(0);
    for (const template of templates) {
      const out = renderTemplate(template, fixtures[template]);
      expect(out.subject.length).toBeGreaterThan(0);
      expect(out.text.length).toBeGreaterThan(0);
      expect(out.html.length).toBeGreaterThan(0);
    }
  });

  it("says what language every email is in", () => {
    const unnamed = (Object.keys(fixtures) as readonly EmailTemplate[]).filter(
      (template) =>
        !renderTemplate(template, fixtures[template]).html.startsWith(
          '<!doctype html><html lang="en">',
        ),
    );
    expect(unnamed).toEqual([]);
  });

  it("draws every button as the email page's one button", () => {
    const button =
      "display:inline-block;padding:12px 24px;background:#0a0a0a;color:#fff;text-decoration:none;border-radius:6px";
    const drawn = (Object.keys(fixtures) as readonly EmailTemplate[]).flatMap((template) =>
      [...renderTemplate(template, fixtures[template]).html.matchAll(/<a [^>]*style="([^"]*)"/g)]
        .map((match) => match[1]!)
        .filter((style) => style.includes("inline-block"))
        .map((style) => ({ template, style })),
    );
    expect(drawn.length).toBeGreaterThan(5);
    expect(drawn.filter((b) => b.style !== button)).toEqual([]);
  });
});

describe("account emails name the instance passed in", () => {
  const instanceName = "Acme & <Co>";
  const accountEmails = {
    "account-data-link": { instanceName, url: "https://example.test/settings#account" },
    "account-deleted": {
      instanceName,
      handles: ["ada"],
      handlesHeldUntil: 1_800_000_000,
      kept: [],
      organisations: [],
    },
    "account-deletion-cancelled": { instanceName, appUrl: "https://example.test" },
    "change-notice": {
      instanceName,
      document: "privacy notice",
      changes: ["We now keep sign-in records for 12 months."],
      takesEffect: 1_798_761_600,
      url: "https://example.test/privacy",
    },
    "account-deletion-scheduled": {
      instanceName,
      deletesAt: 1_800_000_000,
      appUrl: "https://example.test",
      deleteEverything: false,
      plan: [],
    },
    "organisation-invite": {
      instanceName,
      organisationHandle: "adaco",
      invitedHandle: "grace",
      inviterHandle: "ada",
      role: "admin",
      joinUrl: "https://example.test/organisations",
      expiresAt: 1_800_000_000,
    },
    "organisation-ownership-offer": {
      instanceName,
      organisationHandle: "adaco",
      offeredHandle: "grace",
      ownerHandle: "ada",
      acceptUrl: "https://example.test/organisations",
      expiresAt: 1_800_000_000,
    },
    "organisation-ownership-received": {
      instanceName,
      organisationHandle: "adaco",
      declineUrl: "https://example.test/organisations/adaco?decline=1",
      declineUntil: 1_800_000_000,
      cause: "owner_deleted",
    },
    "link-registration": {
      url: "https://example.test/verify/signup_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName,
      handle: "ada",
    },
    "link-step-up": {
      url: "https://example.test/verify/stepup_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName,
      action: "add a passkey",
      device: "Chrome on macOS",
    },
    "link-email-change": {
      url: "https://example.test/verify/emailchange_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName,
    },
    "link-recovery": {
      url: "https://example.test/verify/recovery_0123456789ab#secret",
      ttlMinutes: 10,
      instanceName,
      device: "Chrome on macOS",
    },
    "recovery-generated": { instanceName },
    "recovery-consumed": { instanceName },
    "recovery-used": { disownUrl: "https://example.test/disown/abc", instanceName },
    "passkey-added": { instanceName },
    "passkey-removed": { instanceName },
    "totp-enrolled": { instanceName },
    "totp-disabled": { instanceName },
    "cross-device-login": { instanceName },
    "email-changed": { newEmail: "alice@example.com", instanceName },
  } satisfies { [K in AccountEmailTemplate]: EmailTemplateData<K> };

  for (const template of Object.keys(accountEmails) as AccountEmailTemplate[]) {
    it(`${template} names the instance and no fixed product`, () => {
      const out = renderTemplate(template, accountEmails[template]);
      expect(`${out.subject}\n${out.text}`).toContain(instanceName);
      for (const part of [out.subject, out.text, out.html]) {
        expect(part).not.toMatch(/\bOSN\b|Musubi/);
      }
    });

    it(`${template} escapes the instance name in its HTML`, () => {
      const out = renderTemplate(template, accountEmails[template]);
      expect(out.html).toContain("Acme &amp; &lt;Co&gt;");
      expect(out.html).not.toContain(instanceName);
    });
  }
});

describe("the support emails", () => {
  const INBOX = "https://support.example.test/";

  it("sends a signed-out person the answer, its reference and the day they wrote, with its lines kept and its markup shown", () => {
    const out = renderTemplate("support-answer", {
      productName: "Cire",
      reference: "CS-7K4M2Q",
      askedAt: 1_798_617_600,
      answer: "Open <b>Guests</b> & try again.\n\nIt's fixed.",
    });
    expect(out.subject).toBe("Answer from Cire support (CS-7K4M2Q)");
    expect(out.text).toContain("Open <b>Guests</b> & try again.\n\nIt's fixed.");
    expect(out.html).toContain(
      "Open &lt;b&gt;Guests&lt;/b&gt; &amp; try again.<br><br>It&#39;s fixed.",
    );
    expect(out.html).not.toContain("<b>");
    for (const part of [out.text, out.html]) {
      expect(part).toContain("CS-7K4M2Q");
      expect(part).toContain("30 December 2026 (UTC)");
    }
  });

  it("tells a signed-in person that an answer waits, with a link, and gives no reference to look it up by", () => {
    const url = "https://host.example.test/?a=1&b=2";
    const out = renderTemplate("support-answer-waiting", { productName: "Cire", url });
    expect(out.subject).toBe("Cire support has answered you");
    expect(out.text).toContain(url);
    expect(out.html).toContain('href="https://host.example.test/?a=1&amp;b=2"');
    expect(`${out.subject}${out.text}${out.html}`).not.toContain("CS-");
  });

  it.each([
    ["dev", "Support (dev): new tickets are waiting"],
    ["production", "Support: new tickets are waiting"],
  ])("names the tier to the owner unless it is production: %s", (env, subject) => {
    const out = renderTemplate("support-owner-tickets", { env, inboxUrl: INBOX });
    expect(out.subject).toBe(subject);
    expect(out.text).toContain(INBOX);
    expect(out.html).toContain(`href="${INBOX}"`);
  });

  it("tells the owner which limit was reached, on which UTC day and what to do", () => {
    const out = renderTemplate("support-owner-limit", {
      env: "dev",
      limitName: "Cire's emails for the day",
      day: 1_798_588_800,
      advice: "Buy a larger plan, then raise the cap.",
      inboxUrl: INBOX,
    });
    expect(out.subject).toBe("Support (dev): limit reached, Cire's emails for the day");
    expect(out.html).toContain("Cire&#39;s emails for the day");
    for (const part of [out.text, out.html]) {
      expect(part).toContain("30 December 2026 (UTC)");
      expect(part).toContain("Buy a larger plan, then raise the cap.");
      expect(part).toContain(INBOX);
    }
  });
});
