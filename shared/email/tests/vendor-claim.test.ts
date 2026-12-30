import { describe, expect, it } from "vitest";

import { renderTemplate } from "../src/templates";

const render = (vendorName = "Bloom & Co") =>
  renderTemplate("vendor-claim-invite", {
    claimUrl: "https://vendor.example.test/claim/?token=abc",
    vendorName,
    noticeUrl: "https://example.test/privacy/vendors/?from=invite&lang=en",
    contactEmail: "privacy@example.test",
  });

describe("vendor-claim-invite", () => {
  it("links the privacy notice and gives the address to write to, in both parts", () => {
    const { text, html } = render();
    expect(text).toContain("https://example.test/privacy/vendors/?from=invite&lang=en");
    expect(text).toContain("privacy@example.test");
    expect(html).toContain('href="https://example.test/privacy/vendors/?from=invite&amp;lang=en"');
    expect(html).toContain('href="mailto:privacy@example.test"');
  });

  it("keeps the claim link ahead of the notice", () => {
    const { text, html } = render();
    for (const part of [text, html]) {
      expect(part).toContain("https://vendor.example.test/claim/?token=abc");
      expect(part.indexOf("/claim/")).toBeLessThan(part.indexOf("/privacy/vendors/"));
    }
  });

  it.each([
    ["Bloom & Co", "Bloom & Co", "Bloom &amp; Co"],
    ["  Zoë’s   Café, No. 4 ", "Zoë’s Café, No. 4", "Zoë’s Café, No. 4"],
  ])("greets %j by its plain name", (name, inText, inHtml) => {
    const { text, html } = render(name);
    expect(text.split("\n")[0]).toBe(`Hi ${inText},`);
    expect(html).toContain(`<p>Hi ${inHtml},</p>`);
  });

  it.each([
    [""],
    ["prize.example"],
    ["https://prize.example/claim"],
    ["Write to win@prize.example"],
    ["Ring 0400 000 000 now"],
    ['<a href="//prize">Bloom</a>'],
    ["Bloom\u2024example"],
    ["B".repeat(61)],
  ])("greets nobody by name for %j, and shows it nowhere", (name) => {
    const { text, html, subject } = render(name);
    expect(text.split("\n")[0]).toBe("Hi,");
    expect(html).toContain("<p>Hi,</p>");
    if (name === "") return;
    for (const part of [text, html, subject]) expect(part).not.toContain(name);
  });
});
