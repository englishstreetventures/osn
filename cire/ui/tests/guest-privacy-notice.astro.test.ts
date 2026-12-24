import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import GuestPrivacyNotice from "../src/guest-privacy-notice.astro";

const window = new Window();
let section: Element[];

const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();

beforeAll(async () => {
  const container = await AstroContainer.create();
  const html = await container.renderToString(GuestPrivacyNotice);
  const doc = new window.DOMParser().parseFromString(html, "text/html") as unknown as Document;
  const headings = [...doc.querySelectorAll("h2")];
  const at = headings.findIndex((h) => textOf(h) === "Cookies and content from other companies");
  const all = [...doc.body.querySelectorAll("*")];
  section = all.slice(all.indexOf(headings[at]!) + 1, all.indexOf(headings[at + 1]!));
});
afterAll(() => window.happyDOM.close());

describe("the notice's section on cookies and other companies, as a guest reads it", () => {
  it("lists the map and the moodboard as off until allowed, and not the visit count", () => {
    const list = section.find(
      (element) => element.tagName === "UL" && textOf(element).includes("Google Maps"),
    );
    expect(list).toBeDefined();
    expect(textOf(list!)).toContain("Pinterest");
    expect(textOf(list!)).not.toContain("Visit counts");
    expect(list!.querySelectorAll("li")).toHaveLength(2);
  });

  it("says who gets the visit counts, with their privacy policy, right after how to switch them off", () => {
    const paragraphs = section.filter((element) => element.tagName === "P");
    const off = paragraphs.findIndex((p) => textOf(p).startsWith("We count visits with"));
    expect(textOf(paragraphs[off]!)).toMatch(
      /other sites\. To switch it off, open Privacy choices in the footer of any page of the site and turn off Visit counts\.$/,
    );
    const next = paragraphs[off + 1]!;
    expect(textOf(next)).toContain("The counts go to Cloudflare, Inc. (US)");
    expect(textOf(next)).toContain("your IP address and browser details");
    expect(next.querySelector("a")?.getAttribute("href")).toMatch(
      /^https:\/\/www\.cloudflare\.com\//,
    );
  });

  it("lists the marker that keeps the count off, with its lifetime", () => {
    const row = section.find((element) => textOf(element).startsWith("Your privacy choices"));
    expect(textOf(row!)).toContain("a second cookie keeps that for up to 400 days");
  });
});
