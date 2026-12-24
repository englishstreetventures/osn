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
  "guest-address-saved": {
    ...frame,
    invitationUrl: "https://invite.example.test/cire/invite?slug=ama-jonah",
  },
  "guest-invite": {
    ...frame,
    message: "Come and dance with us.",
    invitationUrl: "https://invite.example.test/cire/invite?slug=ama-jonah",
    familyCode: "SHARMA-WIDGET-AB3K9-X7QPM",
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
    const line = "The hosts added this address.";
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
    ["a phone number in Han numerals", "Call evil 一二三四五六七八九"],
    ["a phone number in formal Han numerals", "Call evil 壹貳參肆伍"],
    ["a phone number in Han numerals with spaces", "Call evil 四 九 一 五 七"],
    ["a phone number in Han numerals and digits in turn", "Call evil 4九1五7"],
    ["Han numerals split by a kana length mark", "evil 四ー九ー一ー五ー七"],
    ["Han numerals split by a half-width length mark", "evil 四ｰ九ｰ一ｰ五ｰ七"],
    ["Han numerals split by an apostrophe letter", "evil 四ʼ九ʼ一ʼ五ʼ七"],
    ["Han numerals split by accents", "evil 四\u0301九\u0301一\u0301五\u0301七"],
    ["Han numerals split by another Han letter", "evil 四山九山一山五山七"],
    ["Han numerals split by a kana letter", "evil 四ノ九ノ一ノ五ノ七"],
    ["a Lisu letter among Latin ones", "evil\ua4f8com"],
    ["a Lisu tone among Latin letters", "evil\ua4fdcom"],
    ["a syllabics letter among Latin ones", "evil\u1427com"],
    ["a Hangul letter that is no syllable", "evil\u318dcom"],
    ["a Latin letter shaped as a dot", "evil\ua78fcom"],
    ["a Han stroke shaped as a dot", "evil\u4e36com"],
    ["a sign outside the list", "Ama ¦ evil"],
    ["a name one character over the cap", `evil ${"a".repeat(56)}`],
    ["no letter", "2027"],
    ["nothing once its emoji go", "💍💍"],
  ])("shows none of a wedding name with %s", (_, weddingName) => {
    const out = confirmation(weddingName);
    expect(out.subject).toBe("Confirm your email for a wedding on Cire");
    for (const body of [out.text, out.html]) {
      expect(body).toContain("This address was unsubscribed from the emails of a wedding on Cire.");
      expect(body).toContain("This email is for a guest of a wedding on Cire.");
      expect(body).not.toMatch(/evil|2027|💍/iu);
    }
  });

  it.each([
    "\u0887",
    "\u0971",
    "\u119e",
    "\u11a2",
    "\u1427",
    "\u18df",
    "\u302e",
    "\u302f",
    "\u318d",
    "\u4e36",
    "\ua4f8",
    "\ua4f9",
    "\ua4fa",
    "\ua4fb",
    "\ua4fc",
    "\ua4fd",
    "\ua78f",
    "\u{1bc84}",
    "\u{1bc94}",
    "\u{1d16d}",
  ])(
    "shows no wedding name with %j, a letter shaped as a full stop, in a word of any script",
    (dot) => {
      for (const [before, after] of [
        ["\ua4e0\ua4f2", "\ua4db\ua4f3"],
        ["Иван", "Анна"],
        ["山田", "花子"],
        ["지훈", "수진"],
        ["ᐊᓂ", "ᓴᒥ"],
        ["Ama", "Jonah"],
      ]) {
        const out = confirmation(`${before}${dot}${after}`);
        expect(out.subject).toBe("Confirm your email for a wedding on Cire");
        for (const body of [out.text, out.html]) {
          expect(body).not.toContain(before);
          expect(body).not.toContain(after);
        }
      }
    },
  );

  it.each(["\u0660", "\u06f0", "\u07c0", "\u0966", "\u0e50"])(
    "shows no wedding name with %j, a digit outside 0-9, in a word that is not all digits",
    (digit) => {
      for (const [before, after] of [
        ["Иван", "Анна"],
        ["علي", "سارة"],
        ["山田", "花子"],
        ["Ama", "Jonah"],
      ]) {
        const out = confirmation(`${before}${digit}${after}`);
        expect(out.subject).toBe("Confirm your email for a wedding on Cire");
        for (const body of [out.text, out.html]) {
          expect(body).not.toContain(before);
          expect(body).not.toContain(after);
        }
      }
    },
  );

  it.each([
    ["Priya & Sam", "Priya & Sam"],
    ["\ua4e0\ua4f2 & \ua4db\ua4f3", "\ua4e0\ua4f2 & \ua4db\ua4f3"],
    ["ᐊᓂ & ᓴᒥ", "ᐊᓂ & ᓴᒥ"],
    ["علي & سارة", "علي & سارة"],
    ["நிலா & கவின்", "நிலா & கவின்"],
    ["Zoë and José", "Zoë and José"],
    ["प्रिया & सैम", "प्रिया & सैम"],
    ["O’Brien–Smith", "O’Brien–Smith"],
    ["Priya & Sam 2027", "Priya & Sam 2027"],
    ["Priya & Sam 💍", "Priya & Sam"],
    ["👩🏽‍❤️‍👨🏾 Priya ❤️ Sam 🇦🇺", "Priya Sam"],
    [" Priya \r\n &\u00a0\u2003Sam ", "Priya & Sam"],
    ["Zoe\u0308 + Ｓａｍ, Jr. (St. Ives)", "Zoë + Sam, Jr. (St. Ives)"],
    ["Kaʻiulani & Sam", "Kaʻiulani & Sam"],
    ["AとB", "AとB"],
    ["Ama & 지훈", "Ama & 지훈"],
    ["Mia & 山田ケンジ 2027", "Mia & 山田ケンジ 2027"],
    ["Ama & Иван", "Ama & Иван"],
    ["一郎 & 花子 2027", "一郎 & 花子 2027"],
    ["三浦 & 五十嵐 2027", "三浦 & 五十嵐 2027"],
    ["陆伟 & 伍芳 2027", "陆伟 & 伍芳 2027"],
    ["七海 & 千九郎 2027", "七海 & 千九郎 2027"],
    ["三ツ矢 & 花子 2027", "三ツ矢 & 花子 2027"],
    ["一ノ瀬 & ゆう一 2027", "一ノ瀬 & ゆう一 2027"],
    ["一郎 & 二郎 & 三郎 & 四郎", "一郎 & 二郎 & 三郎 & 四郎"],
    ["Sa\u02bfīd & Nūr", "Sa\u02bfīd & Nūr"],
    ["\u02beIbrāhīm & Zaynab", "\u02beIbrāhīm & Zaynab"],
    ["علي & سارة ٢٠٢٧", "علي & سارة ٢٠٢٧"],
    ["प्रिया & सैम २०२७", "प्रिया & सैम २०२७"],
    ["a".repeat(60), "a".repeat(60)],
  ])("shows %s as %s in every place it names the wedding", (weddingName, shown) => {
    const out = confirmation(weddingName);
    expect(out.subject).toBe(`Confirm your email for ${shown}`);
    for (const [body, name] of [
      [out.text, shown],
      [out.html, shown.replaceAll("&", "&amp;")],
    ] as const) {
      expect(body).toContain(
        `This address was unsubscribed from the wedding emails for ${name}. Someone has asked`,
      );
      expect(body).toContain(`This email is for a guest of ${name}, which`);
    }
  });

  it("leaves every other guest email the name as the couple typed it", () => {
    const typed = "Ama & Jonah 💍 at ama.example";
    expect(guestFooter({ ...frame, weddingName: typed }).text.join("\n")).toContain(
      `This email is for a guest of ${typed}, which`,
    );
  });

  it("uses the couple's own label, so a name that says wedding says it once", () => {
    const label = "The Haddad Wedding";
    const out = confirmation(label);
    const later = guestFooter({ ...frame, weddingName: label });
    for (const part of [out.subject, out.text, out.html, later.text.join("\n"), later.html]) {
      expect(part).toContain(label);
      expect(part).not.toMatch(/wedding(?:'|’|&#39;)s wedding/iu);
    }
  });

  it("tells whoever opens an email nothing about them, only about the address", () => {
    const out = confirmation("Ama & Jonah");
    const { text, html } = guestFooter(frame);
    for (const body of [out.text, out.html, text.join("\n"), html]) {
      expect(body).not.toMatch(/you are (?:invited|on the guest list)/u);
    }
    for (const body of [out.text, out.html]) {
      expect(body).toContain(
        "If you do not want them, ignore this email. Unless you confirm, we send nothing about this wedding here but requests like this one.",
      );
    }
  });

  it.each(GUEST_TEMPLATES)("%s gives its stop link a line of its own, before the notice", (t) => {
    const out = renderTemplate(t, fixtures[t]);
    const paragraphs = out.html.split("<p").filter((p) => p.includes(frame.unsubscribeUrl));
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]).not.toContain(frame.privacyNoticeUrl);
    for (const body of [out.text, out.html]) {
      expect(body.indexOf(frame.unsubscribeUrl)).toBeLessThan(body.indexOf(frame.privacyNoticeUrl));
    }
  });

  it.each(GUEST_TEMPLATES)("%s breaks a name too long for the screen", (t) => {
    expect(renderTemplate(t, fixtures[t]).html).toMatch(
      /<body style="[^"]*overflow-wrap:anywhere/u,
    );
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
