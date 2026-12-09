import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/osn", () => ({ CIRE_WEB_URL: "https://guests.test" }));

import { buildInviteMessage } from "../../src/lib/invite-message";

describe("buildInviteMessage", () => {
  it("produces the 3-line default shape (default prose, then URL, then labelled code)", () => {
    const message = buildInviteMessage(
      "Nadia & Sam",
      "SHARMA-WIDGET-AB3K9-X7QPM",
      "nadia-sam-abc123",
    );
    expect(message).toBe(
      "You're invited to Nadia & Sam! View your invitation and RSVP below.\n" +
        "https://guests.test/cire/invite?slug=nadia-sam-abc123\n" +
        "Your invitation code: SHARMA-WIDGET-AB3K9-X7QPM",
    );
    expect(message.split("\n")).toHaveLength(3);
  });

  it("links to the wedding through the fixed guest route", () => {
    const message = buildInviteMessage(
      "Nadia & Sam",
      "SHARMA-WIDGET-AB3K9-X7QPM",
      "nadia-sam-abc123",
    );
    const lines = message.split("\n");
    expect(lines[1]).toBe("https://guests.test/cire/invite?slug=nadia-sam-abc123");
    expect(lines[2]).toBe("Your invitation code: SHARMA-WIDGET-AB3K9-X7QPM");
  });

  it("replaces line 1 with the host's custom message, keeping the URL + code", () => {
    const message = buildInviteMessage(
      "Nadia & Sam",
      "SHARMA-WIDGET-AB3K9-X7QPM",
      "nadia-sam-abc123",
      "Come celebrate with us in Goa!",
    );
    const lines = message.split("\n");
    expect(lines[0]).toBe("Come celebrate with us in Goa!");
    expect(lines[1]).toBe("https://guests.test/cire/invite?slug=nadia-sam-abc123");
    expect(lines[2]).toBe("Your invitation code: SHARMA-WIDGET-AB3K9-X7QPM");
    expect(message).not.toContain("View your invitation and RSVP below");
  });

  it("falls back to the default prose for a blank/whitespace custom message", () => {
    const whitespace = buildInviteMessage("X", "CODE-1", "slug", "   \n  ");
    const empty = buildInviteMessage("X", "CODE-1", "slug", "");
    const nul = buildInviteMessage("X", "CODE-1", "slug", null);
    for (const message of [whitespace, empty, nul]) {
      expect(message.split("\n")[0]).toBe(
        "You're invited to X! View your invitation and RSVP below.",
      );
    }
  });

  it("URL-encodes a slug with unusual characters", () => {
    const message = buildInviteMessage("X", "CODE-1", "a b/c");
    expect(message.split("\n")[1]).toBe("https://guests.test/cire/invite?slug=a%20b%2Fc");
  });
});
