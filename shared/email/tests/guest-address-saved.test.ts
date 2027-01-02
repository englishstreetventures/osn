import { describe, expect, it } from "vitest";

import { renderTemplate } from "../src/index";

const frame = {
  weddingName: "Ama & Jonah",
  unsubscribeUrl: "https://api.example.test/u/token",
  privacyNoticeUrl: "https://invite.example.test/privacy",
  hostAdded: false,
};
const invitationUrl = "https://invite.example.test/cire/invite?slug=ama-jonah&x=1";
const partsOf = (data: Partial<typeof frame> & { invitationUrl?: string | null } = {}) => {
  const { subject, text, html, headers } = renderTemplate("guest-address-saved", {
    ...frame,
    invitationUrl,
    ...data,
  });
  return { subject, text, html, headers: JSON.stringify(headers) };
};

describe("guest-address-saved", () => {
  it("names the wedding, links the invitation page and carries the stop link in the body and headers", () => {
    const { subject, text, html, headers } = partsOf();
    expect(subject).toBe("Your email is saved for Ama & Jonah");
    expect(text).toContain(`Open the invitation: ${invitationUrl}`);
    expect(html).toContain('href="https://invite.example.test/cire/invite?slug=ama-jonah&amp;x=1"');
    for (const part of [text, html, headers]) expect(part).toContain(frame.unsubscribeUrl);
  });

  it.each([
    "Win £500 at www.prize.example",
    "Call 020 7946 0958",
    "Ama\r\nBcc: someone@example.test",
    "a".repeat(61),
    "Pay@me now",
    "12",
  ])("shows a stranger nothing of a wedding name that is not a plain one: %s", (weddingName) => {
    const parts = Object.values(partsOf({ weddingName }));
    const said = weddingName.split(/[\r\n]+/).filter((line) => line.length > 3);
    for (const part of parts) {
      for (const line of said) expect(part).not.toContain(line);
    }
    expect(parts[0]).toBe("Your email is saved for a wedding on Cire");
  });

  it("leaves out the link and its words when it is given none", () => {
    const { text, html } = partsOf({ invitationUrl: null });
    expect(text).not.toContain("invitation:");
    expect(html).not.toContain("Open the invitation");
    expect(text).not.toContain("null");
    expect(html).not.toContain("null");
  });
});
