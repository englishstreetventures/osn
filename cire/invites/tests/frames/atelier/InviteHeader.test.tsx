import { cleanup, render, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setReturningHousehold } from "../../../src/components/returning-household";
import InviteHeader from "../../../src/frames/atelier/InviteHeader";
import type { InviteCustomisation } from "../../../src/frames/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const EMPTY_THEME = {
  headingFont: null,
  bodyFont: null,
  palette: null,
  tones: null,
} as const;

const DEFAULT_HERO_DISPLAY = { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } } as const;

describe("atelier InviteHeader render", () => {
  const offline = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

  it("frames the hero inside an architectural arch portal", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "Ada & Kit", subtitle: "25 November 2026 · Sydney", imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    offline();

    const { container, getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => expect(getByText("Ada & Kit")).toBeTruthy());
    const arch = container.querySelector("[data-atelier-arch]");
    expect(arch).not.toBeNull();
    expect(arch!.className).toContain("rounded-t-ui-pill");
  });

  it("renders the story portrait inside an arch visible at every width", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "Ada & Kit", subtitle: null, imageUrl: null },
      story: {
        eyebrow: null,
        heading: null,
        body: "We met in a queue for coffee.",
        imageUrl: "/api/invite/s/image/story?v=1",
      },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    offline();

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    let img!: HTMLImageElement;
    await waitFor(() => {
      img = container.querySelector('img[loading="lazy"]') as HTMLImageElement;
      expect(img).not.toBeNull();
    });
    expect(img.classList.contains("hidden")).toBe(false);
    expect(img.className).toContain("rounded-t-ui-pill");
  });

  it("applies the title legibility panel when opacity > 0, with frosted blur", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: { blur: 28, titleBackdrop: { opacity: 60, blur: 8 } },
      theme: EMPTY_THEME,
    };
    offline();

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    const panel = (await waitFor(() => getByText("A & B"))).parentElement as HTMLElement;
    expect(panel.style.getPropertyValue("background-color")).toContain("60%");
    expect(panel.style.getPropertyValue("backdrop-filter")).toBe("blur(8px)");
  });

  it("renders NO title panel by default (titleBackdrop opacity 0)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    offline();

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    const panel = (await waitFor(() => getByText("A & B"))).parentElement as HTMLElement;
    expect(panel.style.getPropertyValue("background-color")).toBe("");
    expect(panel.style.getPropertyValue("backdrop-filter")).toBe("");
  });

  it("pins an over-range opacity to 100% and an over-range blur to 20px", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: { blur: 28, titleBackdrop: { opacity: 500, blur: 99 } },
      theme: EMPTY_THEME,
    };
    offline();

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    const panel = (await waitFor(() => getByText("A & B"))).parentElement as HTMLElement;
    expect(panel.style.getPropertyValue("background-color")).toContain("100%");
    expect(panel.style.getPropertyValue("backdrop-filter")).toBe("blur(20px)");
  });

  it("switches the fallback title for a returning household", async () => {
    const initial: InviteCustomisation = {
      hero: { title: null, subtitle: "Sydney", imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    offline();
    const readable = { ignore: "[aria-hidden='true']" };

    try {
      const { getByText, queryByText } = render(() => (
        <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
      ));
      expect(getByText("You're Invited", readable)).toBeTruthy();

      setReturningHousehold(true);
      await waitFor(() => expect(getByText("Welcome back to your invite", readable)).toBeTruthy());
      expect(queryByText("You're Invited", readable)).toBeNull();
    } finally {
      setReturningHousehold(false);
    }
  });
});
