import { describe, expect, it } from "vitest";

import { GUEST_MAIL_TROUBLES, renderTemplate } from "../src/index";

describe("guest-mail-failing", () => {
  it("says which tier, why, and that emails wait, in different words for each reason", () => {
    const said = GUEST_MAIL_TROUBLES.map((reason) => {
      const { subject, text, html } = renderTemplate("guest-mail-failing", { env: "dev", reason });
      expect(subject).toBe("Cire (dev): guest email is failing");
      expect(text).toContain("up to 3 days");
      expect(html).toContain("up to 3 days");
      for (const body of [text, html]) expect(body).toContain("wiki/cire/cire-guest-comms.md");
      return text;
    });
    expect(new Set(said).size).toBe(4);
    expect(said[GUEST_MAIL_TROUBLES.indexOf("daily_quota")]).toMatch(/daily/i);
    expect(said[GUEST_MAIL_TROUBLES.indexOf("monthly_quota")]).toMatch(/monthly/i);
    expect(
      renderTemplate("guest-mail-failing", { env: "production", reason: "refused" }).subject,
    ).toBe("Cire: guest email is failing");
  });
});
