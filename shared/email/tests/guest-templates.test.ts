import { describe, expect, it } from "vitest";

import {
  GUEST_TEMPLATES,
  renderTemplate,
  type EmailTemplateData,
  type GuestTemplate,
} from "../src/templates";

const frame = {
  weddingName: "Ama & Jonah",
  unsubscribeUrl: "https://api.example.test/api/guest-comms/unsubscribe?t=abc",
  privacyNoticeUrl: "https://invite.example.test/privacy",
  hostAdded: false,
};

const fixtures = {
  "guest-address-confirmation": {
    ...frame,
    confirmUrl: "https://api.example.test/api/guest-comms/confirm?t=def",
  },
} satisfies { [K in GuestTemplate]: EmailTemplateData<K> };

describe("guest emails", () => {
  it("lists every guest template", () => {
    expect([...GUEST_TEMPLATES].toSorted()).toEqual(Object.keys(fixtures).toSorted());
  });

  it.each(GUEST_TEMPLATES)(
    "%s carries its unsubscribe link in both bodies and the headers",
    (t) => {
      const out = renderTemplate(t, fixtures[t]);
      expect(out.text).toContain(frame.unsubscribeUrl);
      expect(out.html).toContain(`href="${frame.unsubscribeUrl}"`);
      expect(out.headers).toEqual({
        "List-Unsubscribe": `<${frame.unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      });
      expect(out.text).toContain(frame.privacyNoticeUrl);
      expect(out.html).toContain(`href="${frame.privacyNoticeUrl}"`);
    },
  );

  it.each(GUEST_TEMPLATES)("%s says the hosts gave the address only when they did", (t) => {
    const own = renderTemplate(t, fixtures[t]);
    const added = renderTemplate(t, { ...fixtures[t], hostAdded: true });
    const line = "added this address for you";
    expect(own.text).not.toContain(line);
    expect(own.html).not.toContain(line);
    expect(added.text).toContain(line);
    expect(added.html).toContain(line);
  });

  it("strips line breaks from the header and the subject", () => {
    const out = renderTemplate("guest-address-confirmation", {
      ...fixtures["guest-address-confirmation"],
      weddingName: "Ama\r\n& Jonah",
      unsubscribeUrl: "https://api.example.test/u?t=a\r\nBcc: x@example.test",
    });
    expect(out.headers?.["List-Unsubscribe"]).toBe(
      "<https://api.example.test/u?t=aBcc: x@example.test>",
    );
    expect(out.subject).not.toMatch(/[\r\n]/);
  });

  it("escapes the wedding name in the HTML", () => {
    const out = renderTemplate("guest-address-confirmation", {
      ...fixtures["guest-address-confirmation"],
      weddingName: `<script>"x"</script>`,
    });
    expect(out.html).not.toContain("<script>");
    expect(out.html).toContain("&lt;script&gt;");
  });

  const confirmation = (weddingName: string) =>
    renderTemplate("guest-address-confirmation", {
      ...fixtures["guest-address-confirmation"],
      weddingName,
    });

  it.each([
    "Claim your refund at evil.example",
    "Claim it at https://evil",
    "hxxp://evil",
    "www.evil",
    "claims@evil",
    "Pay at EVIL.EXAMPLE/now",
    "Pay at evil．example",
    "Pay at evil。example",
    "Pay at evil.\u200bexample",
    "Pay at пример.рф",
    "Pay at 192.0.2.7",
  ])("shows none of a wedding name that reads as a link: %s", (weddingName) => {
    const out = confirmation(weddingName);
    expect(out.subject).toBe("Confirm your email for a wedding on Cire");
    for (const body of [out.text, out.html]) {
      expect(body).toContain("A wedding on Cire sends its news by email");
      expect(body).toContain("you are invited to a wedding on Cire, which");
      expect(body).not.toMatch(/evil|пример|192\.0\.2\.7/iu);
    }
  });

  it.each([
    "Ama & Jonah",
    "J.R. & Mia",
    "Ama + Jonah, 12.12.26",
    "अनिकेत और ज़ोया",
    "Ama & Jonah (No. 1)",
  ])("shows a wedding name that reads as a name: %s", (weddingName) => {
    const out = confirmation(weddingName);
    expect(out.subject).toBe(`Confirm your email for ${weddingName}'s wedding`);
    expect(out.text).toContain(`you are invited to ${weddingName}'s wedding, which`);
    expect(out.text).toContain(`${weddingName}'s wedding sends its news by email`);
  });

  it("cuts a long wedding name in the subject and nowhere else", () => {
    const fits = "🎉".repeat(60);
    expect(confirmation(fits).subject).toBe(`Confirm your email for ${fits}'s wedding`);
    const long = confirmation(`${fits}!`);
    expect(long.subject).toBe(`Confirm your email for ${"🎉".repeat(59)}…'s wedding`);
    expect(long.text).toContain(`${fits}!'s wedding sends its news`);
  });

  it("says how often it asks, and what starts the count again", () => {
    const out = confirmation("Ama & Jonah");
    const asks =
      "We ask three times at most, at least a week apart. Only someone saving this address on the invitation starts that count again.";
    expect(out.text).toContain(asks);
    expect(out.html).toContain(asks);
  });

  it("asks the guest to confirm with the confirm link as its one button", () => {
    const out = renderTemplate(
      "guest-address-confirmation",
      fixtures["guest-address-confirmation"],
    );
    expect(out.text).toContain(fixtures["guest-address-confirmation"].confirmUrl);
    expect(out.html).toContain(`href="${fixtures["guest-address-confirmation"].confirmUrl}"`);
    expect(out.html).not.toMatch(/<img/i);
  });
});
