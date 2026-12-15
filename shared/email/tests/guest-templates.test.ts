import { describe, expect, it } from "vitest";

import {
  GUEST_TEMPLATES,
  renderTemplate,
  type EmailTemplateData,
  type GuestTemplate,
} from "../src/templates";
import { guestFooter } from "../src/templates/guest-frame";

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
    const { html } = guestFooter({ ...frame, weddingName: `<script>"x"</script>` });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  const confirmation = (weddingName: string) =>
    renderTemplate("guest-address-confirmation", {
      ...fixtures["guest-address-confirmation"],
      weddingName,
    });

  it.each([
    ["a domain", "Claim your refund at evil.example"],
    ["a domain in capitals, with a path", "Pay at EVIL.EXAMPLE/now"],
    ["a domain with a variation selector before its dot", "Pay at evil\ufe0f.example"],
    ["a domain with a variation selector after its dot", "Pay at evil.\ufe0fexample"],
    ["a domain with a grapheme joiner in it", "Pay at evil.\u034fexample"],
    ["a domain with a zero-width space in it", "Pay at evil.\u200bexample"],
    ["a domain with a Hangul filler in it", "Pay at evil.\u3164example"],
    ["a domain with an emoji in it", "Pay at evil.💍example"],
    ["an emoji domain", "evil 💍.ws"],
    ["a domain with a wide dot", "Pay at evil．example"],
    ["a domain with an ideographic dot", "Pay at evil。example"],
    ["a domain in another script", "evil пример.рф"],
    ["a URL", "Claim it at https://evil"],
    ["a URL broken on purpose", "hxxp://evil"],
    ["a bare www", "www.evil"],
    ["an email address", "claims@evil"],
    ["a phone number with spaces", "Call evil +61 491 570 156"],
    ["a phone number with dots", "Call evil 491.570.156"],
    ["a phone number with stops and spaces", "Call evil 491. 570. 156"],
    ["a phone number with hyphens", "Call evil 0491-570-156"],
    ["a phone number in Devanagari digits", "Call evil ०४९१ ५७० १५६"],
    ["a phone number in wide digits", "Call evil ０４９１ ５７０ １５６"],
    ["a phone number in circled and keycap digits", "Call evil ①②③ 4\ufe0f\u20e35\ufe0f\u20e3"],
    ["a sign outside the list", "Ama ¦ evil"],
    ["a name one character over the cap", `evil ${"a".repeat(56)}`],
    ["no letter", "2027"],
    ["nothing once its emoji go", "💍💍"],
  ])("shows none of a wedding name with %s", (_, weddingName) => {
    const out = confirmation(weddingName);
    expect(out.subject).toBe("Confirm your email for a wedding on Cire");
    for (const body of [out.text, out.html]) {
      expect(body).toContain("A wedding on Cire sends its news by email");
      expect(body).toContain("you are invited to a wedding on Cire, which");
      expect(body).not.toMatch(/evil|2027|💍/iu);
    }
  });

  it.each([
    ["Priya & Sam", "Priya & Sam"],
    ["Zoë and José", "Zoë and José"],
    ["प्रिया & सैम", "प्रिया & सैम"],
    ["O’Brien–Smith", "O’Brien–Smith"],
    ["Priya & Sam 2027", "Priya & Sam 2027"],
    ["Priya & Sam 💍", "Priya & Sam"],
    ["👩🏽‍❤️‍👨🏾 Priya ❤️ Sam 🇦🇺", "Priya Sam"],
    [" Priya \r\n &\u00a0\u2003Sam ", "Priya & Sam"],
    ["Zoe\u0308 + Ｓａｍ, Jr. (St. Ives)", "Zoë + Sam, Jr. (St. Ives)"],
    ["a".repeat(60), "a".repeat(60)],
  ])("shows %s as %s in every place it names the wedding", (weddingName, shown) => {
    const out = confirmation(weddingName);
    expect(out.subject).toBe(`Confirm your email for ${shown}'s wedding`);
    expect(out.text).toContain(`you are invited to ${shown}'s wedding, which`);
    expect(out.text).toContain(`\n${shown}'s wedding sends its news by email`);
    expect(out.html).toContain(
      `<p>${shown.replaceAll("&", "&amp;")}&#39;s wedding sends its news by email`,
    );
  });

  it("leaves every other guest email the name as the couple typed it", () => {
    const typed = "Ama & Jonah 💍 at ama.example";
    expect(guestFooter({ ...frame, weddingName: typed }).text.join("\n")).toContain(
      `you are invited to ${typed}'s wedding, which`,
    );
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
