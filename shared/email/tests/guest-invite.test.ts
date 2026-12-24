import { describe, expect, it } from "vitest";

import { renderTemplate, type EmailTemplateData } from "../src/index";

const data: EmailTemplateData<"guest-invite"> = {
  weddingName: "Ama & Jonah",
  unsubscribeUrl: "https://api.example.test/u/token",
  privacyNoticeUrl: "https://invite.example.test/privacy",
  hostAdded: true,
  message: "You're invited to Ama & Jonah! View your invitation and RSVP below.",
  invitationUrl: "https://invite.example.test/cire/invite?slug=ama-jonah&x=1",
  familyCode: "SHARMA-WIDGET-AB3K9-X7QPM",
};
const render = (over: Partial<typeof data> = {}) =>
  renderTemplate("guest-invite", { ...data, ...over });

describe("guest-invite", () => {
  it("T1 names the wedding and holds the hosts' line, the link and the household's code in both bodies", () => {
    const { subject, text, html } = render();
    expect(subject).toBe("You're invited to Ama & Jonah");
    expect(text.split("\n").slice(0, 3)).toEqual([
      data.message,
      data.invitationUrl,
      `Your invitation code: ${data.familyCode}`,
    ]);
    expect(html).toContain("You&#39;re invited to Ama &amp; Jonah! View your invitation");
    expect(html).toContain('href="https://invite.example.test/cire/invite?slug=ama-jonah&amp;x=1"');
    expect(html).toContain("Open the invitation");
    expect(html).toContain(`Your invitation code: <strong>${data.familyCode}</strong>`);
  });

  it("T1b says what to do with an invitation that is somebody else's", () => {
    const { text, html } = render();
    for (const body of [text, html]) {
      expect(body).toContain("If this is not your wedding invitation");
      expect(body).toContain("The link below stops these emails.");
    }
  });

  it("T2 puts no markup of the hosts' line, the wedding's name, the code or the link in the HTML", () => {
    const markup = `<img src=x onerror="a('b')">`;
    const { html } = render({
      weddingName: markup,
      message: markup,
      familyCode: markup,
      invitationUrl: `https://invite.example.test/"><script>`,
    });
    expect(html).not.toMatch(/<img|<script|onerror="/);
    expect(html.match(/&lt;img src=x onerror=&quot;a\(&#39;b&#39;\)&quot;&gt;/g)).toHaveLength(3);
  });

  it("T3 keeps the line breaks of the hosts' message in both bodies", () => {
    const { text, html } = render({ message: "Dear friends,\r\nplease come\n\nJonah" });
    expect(text).toContain("Dear friends,\nplease come\n\nJonah\nhttps://");
    expect(html).toContain("Dear friends,<br>please come<br><br>Jonah</p>");
  });

  it("T4 puts no line break of the wedding's name in the subject, nor of the link in the text", () => {
    const { subject, text } = render({
      weddingName: "Ama\r\nBcc: x@example.test",
      invitationUrl: "https://invite.example.test/a\r\nb",
    });
    expect(subject).toBe("You're invited to Ama Bcc: x@example.test");
    expect(text).toContain("\nhttps://invite.example.test/ab\nYour invitation code:");
  });
});
