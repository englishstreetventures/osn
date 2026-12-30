import { describe, expect, it } from "vitest";

import { renderTemplate } from "../src/templates";

const render = () =>
  renderTemplate("vendor-claim-invite", {
    claimUrl: "https://vendor.example.test/claim/?token=abc",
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

  it("opens with no name", () => {
    const { text, html } = render();
    expect(text.split("\n")[0]).toBe("Hi,");
    expect(html).toContain("<p>Hi,</p>");
  });
});
