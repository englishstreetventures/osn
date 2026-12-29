import { FRAMES } from "@cire/invite-frames";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  returningHousehold,
  setReturningHousehold,
} from "../../src/components/returning-household";
import AtelierInviteHeader from "../../src/frames/atelier/InviteHeader";
import ClassicInviteHeader from "../../src/frames/classic/InviteHeader";
import GalaInviteHeader from "../../src/frames/gala/InviteHeader";
import type { InviteCustomisation } from "../../src/frames/types";
import { renderIsland } from "../test-support/astro-island";

afterEach(() => {
  vi.unstubAllGlobals();
});

const initial: InviteCustomisation = {
  hero: { title: "Anita & Ben", subtitle: null, imageUrl: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null },
  heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: { headingFont: null, bodyFont: null, palette: null, tones: null },
};

function openingTagOf(html: string, text: string): string {
  const at = html.indexOf(`>${text}<`);
  expect(at, `"${text}" is in the HTML as an element's whole text`).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf("<", at), at + 1);
}

const packs = [
  ["classic", ClassicInviteHeader],
  ["gala", GalaInviteHeader],
  ["atelier", AtelierInviteHeader],
] as const;

it("covers every frame in the catalog", () => {
  expect(packs.map(([id]) => id).toSorted()).toEqual(FRAMES.map((f) => f.id).toSorted());
});

describe.each(packs)("%s InviteHeader, rendered on the server", (_pack, InviteHeader) => {
  it("paints the route's payload and fetches nothing", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(initial)));
    vi.stubGlobal("fetch", fetchMock);

    const html = await renderIsland(InviteHeader, {
      apiUrl: "https://api.test",
      slug: "anita-and-ben",
      initial,
    });

    expect(html).toContain("Anita &amp; Ben");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches nothing when the route had no payload either — the retry is the browser's", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(initial)));
    vi.stubGlobal("fetch", fetchMock);

    const html = await renderIsland(InviteHeader, {
      apiUrl: "https://api.test",
      slug: "anita-and-ben",
      initial: null,
    });

    expect(html).not.toContain("Anita &amp; Ben");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("puts the scroll cue in the HTML, shown, before any script runs", async () => {
    vi.stubGlobal("fetch", vi.fn());

    const html = await renderIsland(InviteHeader, {
      apiUrl: "https://api.test",
      slug: "anita-and-ben",
      initial,
    });

    expect(html).toContain('data-scroll-cue="shown"');
    expect(html).toContain("animate-scroll-cue");
  });

  it("serves the first-visit title even when the store says the household is returning", async () => {
    vi.stubGlobal("window", {});
    setReturningHousehold(true);
    vi.unstubAllGlobals();
    expect(returningHousehold()).toBe(true);
    vi.stubGlobal("fetch", vi.fn());

    try {
      const html = await renderIsland(InviteHeader, {
        apiUrl: "https://api.test",
        slug: "anita-and-ben",
        initial: { ...initial, hero: { title: null, subtitle: "Lisbon", imageUrl: null } },
      });

      const firstVisit = openingTagOf(html, "You're Invited");
      const welcome = openingTagOf(html, "Welcome back to your invite");
      expect(firstVisit).not.toContain("aria-hidden");
      expect(firstVisit).not.toMatch(/\binvisible\b/);
      expect(welcome).toContain('aria-hidden="true"');
      expect(welcome).toMatch(/\binvisible\b/);
    } finally {
      vi.stubGlobal("window", {});
      setReturningHousehold(false);
      vi.unstubAllGlobals();
    }
  });

  it("holds the hero photo back in the HTML until it has loaded", async () => {
    vi.stubGlobal("fetch", vi.fn());

    const html = await renderIsland(InviteHeader, {
      apiUrl: "https://api.test",
      slug: "anita-and-ben",
      initial: { ...initial, hero: { ...initial.hero, imageUrl: "/photo.jpg" } },
    });

    const hero = /<section[^>]*data-edge-hero[^>]*>/.exec(html)?.[0] ?? "";
    expect(hero).toContain('data-hero-backdrop="pending"');
    expect(hero).toMatch(/--hero-photo:\s*0\s*[;"]/);
  });

  it("frosts the title panel for Safari too, under its prefixed name", async () => {
    vi.stubGlobal("fetch", vi.fn());

    const html = await renderIsland(InviteHeader, {
      apiUrl: "https://api.test",
      slug: "anita-and-ben",
      initial: { ...initial, heroDisplay: { blur: 28, titleBackdrop: { opacity: 60, blur: 8 } } },
    });

    expect(html).toMatch(/[";]-webkit-backdrop-filter:\s*blur\(8px\)/);
  });

  it("renders no scroll cue when the hero is switched off", async () => {
    vi.stubGlobal("fetch", vi.fn());

    const html = await renderIsland(InviteHeader, {
      apiUrl: "https://api.test",
      slug: "anita-and-ben",
      initial: { ...initial, visibility: { hero: false } },
    });

    expect(html).not.toContain("data-scroll-cue");
  });
});
