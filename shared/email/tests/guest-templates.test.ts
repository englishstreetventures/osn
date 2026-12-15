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
