import { describe, expect, it } from "bun:test";

import { buildInviteMessage, inviteOpeningLine, invitationPageUrl } from "../src/index";

const nadia = {
  weddingName: "Nadia & Sam",
  familyCode: "SHARMA-WIDGET-AB3K9-X7QPM",
  weddingSlug: "nadia-sam-abc123",
  webOrigin: "https://guests.test",
};
const short = { ...nadia, weddingName: "X", familyCode: "CODE-1", weddingSlug: "slug" };

describe("buildInviteMessage", () => {
  it("produces the 3-line default shape (default prose, then URL, then labelled code)", () => {
    const message = buildInviteMessage(nadia);
    expect(message).toBe(
      "You're invited to Nadia & Sam! View your invitation and RSVP below.\n" +
        "https://guests.test/cire/invite?slug=nadia-sam-abc123\n" +
        "Your invitation code: SHARMA-WIDGET-AB3K9-X7QPM",
    );
    expect(message.split("\n")).toHaveLength(3);
  });

  it("links to the wedding through the fixed guest route of the origin it is given", () => {
    const lines = buildInviteMessage({ ...nadia, webOrigin: "http://localhost:4321" }).split("\n");
    expect(lines[1]).toBe("http://localhost:4321/cire/invite?slug=nadia-sam-abc123");
    expect(lines[2]).toBe("Your invitation code: SHARMA-WIDGET-AB3K9-X7QPM");
  });

  it("replaces line 1 with the host's custom message, keeping the URL + code", () => {
    const message = buildInviteMessage({
      ...nadia,
      customMessage: "  Come celebrate with us in Goa! ",
    });
    const lines = message.split("\n");
    expect(lines[0]).toBe("Come celebrate with us in Goa!");
    expect(lines[1]).toBe("https://guests.test/cire/invite?slug=nadia-sam-abc123");
    expect(lines[2]).toBe("Your invitation code: SHARMA-WIDGET-AB3K9-X7QPM");
    expect(message).not.toContain("View your invitation and RSVP below");
  });

  it("falls back to the default prose for a blank/whitespace custom message", () => {
    for (const customMessage of ["   \n  ", "", null, undefined]) {
      expect(buildInviteMessage({ ...short, customMessage }).split("\n")[0]).toBe(
        "You're invited to X! View your invitation and RSVP below.",
      );
    }
  });

  it("URL-encodes a slug with unusual characters", () => {
    const message = buildInviteMessage({ ...short, weddingSlug: "a b/c" });
    expect(message.split("\n")[1]).toBe("https://guests.test/cire/invite?slug=a%20b%2Fc");
  });

  it("is made of the two parts an email shows on their own", () => {
    const [line, url] = buildInviteMessage(nadia).split("\n");
    expect(inviteOpeningLine(nadia.weddingName)).toBe(line!);
    expect(invitationPageUrl(nadia.webOrigin, nadia.weddingSlug)).toBe(url!);
  });
});
