import { derivePalette, PALETTE_PRESETS } from "@cire/theme";
import { render, cleanup, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { describe, it, expect, vi, afterEach } from "vitest";

import { setReturningHousehold } from "../../../src/components/returning-household";
import InviteHeader from "../../../src/frames/classic/InviteHeader";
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

const photoShown = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-edge-hero]")?.style.getPropertyValue("--hero-photo");

describe("InviteHeader render", () => {
  it("requests the blurred hero-bg backdrop variant for the hero image (T-M2)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: null, subtitle: null, imageUrl: "/api/invite/s/image/hero?v=123" },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => {
      const img = container.querySelector("section img");
      expect(img).not.toBeNull();
    });
    const img = container.querySelector("section img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(
      "https://api.test/api/invite/s/image/hero?v=123&variant=hero-bg",
    );
    expect(img.getAttribute("sizes")).toBe("100vw");
  });

  it("renders per-breakpoint crop layers: desktop from md: up, the phone crop below (0046)", async () => {
    const initial: InviteCustomisation = {
      hero: {
        title: "A & B",
        subtitle: null,
        imageUrl: "/api/invite/s/image/hero?v=1",
        imageCrop: { x: 0.25, y: 0.1, w: 0.5, h: 0.4 },
        imageCropMobile: { x: 0.6, y: 0, w: 0.3, h: 0.9 },
      },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    let img!: HTMLImageElement;
    await waitFor(() => {
      img = container.querySelector("section img") as HTMLImageElement;
      expect(img).not.toBeNull();
    });

    const wide = container.querySelector("section div.md\\:block") as HTMLDivElement;
    const narrow = container.querySelector("section div.md\\:hidden") as HTMLDivElement;
    expect(wide).not.toBeNull();
    expect(narrow).not.toBeNull();
    expect(wide.className).toContain("hidden");
    expect(wide.style.backgroundPosition).toBe("50% 30%");
    expect(narrow.style.backgroundPosition).toBe("75% 45%");
    expect(wide.style.backgroundImage).toContain("variant=hero-bg");
    expect(narrow.style.backgroundImage).toContain("variant=hero-bg");
  });

  it("drops the hero backdrop on a failed load so the gradient shows (T-M3)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: "/api/invite/s/image/hero?v=404" },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    let img!: HTMLImageElement;
    await waitFor(() => {
      img = container.querySelector("section img") as HTMLImageElement;
      expect(img).not.toBeNull();
    });

    img.dispatchEvent(new Event("error"));

    await waitFor(() => expect(container.querySelector("section img")).toBeNull());
    expect(container.querySelector("section")).not.toBeNull();
  });

  it("applies a validated theme accent as a CSS variable on the hero section", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: { ...EMPTY_THEME, palette: { gilt: "#d4af37" }, tones: { hero: "card" } },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => {
      const section = container.querySelector("section") as HTMLElement;
      expect(section.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-surface)");
    });
    expect(document.documentElement.style.getPropertyValue("--color-gold")).toBe(
      derivePalette({ gilt: "#d4af37" })["--color-gold"],
    );
  });

  it("hero title consumes the typography variables with pack-literal fallbacks (T-S1)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => {
      const title = Array.from(container.querySelectorAll("span")).find(
        (el) => el.textContent === "A & B",
      );
      expect(title).toBeDefined();
      expect(title!.className).toContain("[font-weight:var(--invite-heading-weight,300)]");
      expect(title!.className).toContain("[font-style:var(--invite-heading-style,normal)]");
      expect(title!.className).toContain("*var(--invite-heading-scale,1))]");
    });
  });

  it("renders NOTHING for the hero when it has no image, title or subtitle", async () => {
    const initial: InviteCustomisation = {
      hero: { title: null, subtitle: "   ", imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => expect(container.querySelector(".animate-pulse")).toBeNull());
    expect(container.querySelector("section")).toBeNull();
  });

  it("falls back to the neutral 'You're Invited' hero title (never a bespoke monogram)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: null, subtitle: null, imageUrl: "/api/invite/s/image/hero?v=1" },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { getByText, queryByText, container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() =>
      expect(getByText("You're Invited", { ignore: "[aria-hidden='true']" })).toBeTruthy(),
    );
    expect(queryByText("V")).toBeNull();
    expect(queryByText("R")).toBeNull();
    expect(container.querySelectorAll("section")).toHaveLength(1);
  });

  it("falls back to neutral story copy (never the bespoke couple's story)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: "How It Began", body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { getByText, queryByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => expect(getByText(/Every love story is beautiful/)).toBeTruthy());
    expect(getByText("Our Story")).toBeTruthy();
    expect(queryByText(/three and a half years/)).toBeNull();
    expect(queryByText(/Alex/)).toBeNull();
  });

  it("hides the Our Story section when heading, body and image are all empty", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: "Our Story", heading: "  ", body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container, queryByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => expect(container.querySelector("section")).not.toBeNull());
    expect(container.querySelectorAll("section")).toHaveLength(1);
    expect(queryByText("How It All Began")).toBeNull();
  });

  it("shows the Our Story section when it has a body", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: "We met long ago.", imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container, getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => expect(getByText("We met long ago.")).toBeTruthy());
    expect(container.querySelectorAll("section")).toHaveLength(2);
  });

  it("ignores a malicious theme colour (never reaches the DOM)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: {
        ...EMPTY_THEME,
        palette: { gilt: "red;background:url(https://evil.example)" },
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => {
      expect(container.querySelector("section")).not.toBeNull();
    });
    const section = container.querySelector("section") as HTMLElement;
    expect(section.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-bg)");
    expect(document.documentElement.style.getPropertyValue("--color-gold")).toBe(
      derivePalette(PALETTE_PRESETS.evergreen)["--color-gold"],
    );
  });

  it("reveals the hero when the image is ALREADY complete on hydrate (SSR race)", async () => {
    const completeSpy = vi
      .spyOn(HTMLImageElement.prototype, "complete", "get")
      .mockReturnValue(true);
    const widthSpy = vi
      .spyOn(HTMLImageElement.prototype, "naturalWidth", "get")
      .mockReturnValue(1600);

    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: "/api/invite/s/image/hero?v=1" },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { container } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    await waitFor(() => {
      expect(photoShown(container)).toBe("1");
    });

    completeSpy.mockRestore();
    widthSpy.mockRestore();
  });

  it("does NOT hide an already-shown hero when new data carries the same url", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: "/api/invite/s/image/hero?v=1" },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    const [current, setCurrent] = createSignal(initial);

    const { container, getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={current()} />
    ));

    let img!: HTMLImageElement;
    await waitFor(() => {
      img = container.querySelector("section img") as HTMLImageElement;
      expect(img).not.toBeNull();
    });
    img.dispatchEvent(new Event("load"));
    await waitFor(() => expect(photoShown(container)).toBe("1"));

    setCurrent({ ...initial, hero: { ...initial.hero, title: "C & D" } });
    await waitFor(() => expect(getByText("C & D")).toBeTruthy());
    expect(photoShown(container)).toBe("1");
  });

  it("fetches nothing when the route's payload is in `initial`", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(initial)));
    vi.stubGlobal("fetch", fetchMock);

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    expect(getByText("A & B")).toBeTruthy();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retries once from the browser, no-store, and paints the result when the route had no payload", async () => {
    const live: InviteCustomisation = {
      hero: { title: "New Name", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(live), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="my-slug" initial={null} />
    ));

    await waitFor(() => expect(getByText("New Name")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.test/api/invite/my-slug",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("renders the title legibility panel when opacity > 0, with a frosted blur (Feature 2)", async () => {
    const initial: InviteCustomisation = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: { blur: 28, titleBackdrop: { opacity: 60, blur: 8 } },
      theme: EMPTY_THEME,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    const title = await waitFor(() => getByText("A & B"));
    const panel = title.parentElement as HTMLElement;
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
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    const title = await waitFor(() => getByText("A & B"));
    const panel = title.parentElement as HTMLElement;
    expect(panel.style.getPropertyValue("background-color")).toBe("");
    expect(panel.style.getPropertyValue("backdrop-filter")).toBe("");
  });

  const offline = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );

  const panelFor = (title: HTMLElement) => title.parentElement as HTMLElement;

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

    const panel = panelFor(await waitFor(() => getByText("A & B")));
    expect(panel.style.getPropertyValue("background-color")).toContain("100%");
    expect(panel.style.getPropertyValue("backdrop-filter")).toBe("blur(20px)");
  });

  it("drops a non-numeric opacity to the default, so no panel renders", async () => {
    const initial = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: { blur: 28, titleBackdrop: { opacity: "60", blur: 0 } },
      theme: EMPTY_THEME,
    } as unknown as InviteCustomisation;
    offline();

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    const panel = panelFor(await waitFor(() => getByText("A & B")));
    expect(panel.style.getPropertyValue("background-color")).toBe("");
    expect(panel.style.getPropertyValue("backdrop-filter")).toBe("");
  });

  it("drops a non-numeric blur to the default, keeping the panel unfrosted", async () => {
    const initial = {
      hero: { title: "A & B", subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: { blur: 28, titleBackdrop: { opacity: 60, blur: "8" } },
      theme: EMPTY_THEME,
    } as unknown as InviteCustomisation;
    offline();

    const { getByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />
    ));

    const panel = panelFor(await waitFor(() => getByText("A & B")));
    expect(panel.style.getPropertyValue("background-color")).toContain("60%");
    expect(panel.style.getPropertyValue("backdrop-filter")).toBe("blur(0px)");
  });
});

describe("classic InviteHeader visibility switches (migration 0063)", () => {
  const FILLED: InviteCustomisation = {
    hero: { title: "A & B", subtitle: "Save the date", imageUrl: null },
    story: { eyebrow: null, heading: "How It Began", body: "We met long ago.", imageUrl: null },
    heroDisplay: DEFAULT_HERO_DISPLAY,
    theme: EMPTY_THEME,
  };

  function renderHeader(initial: InviteCustomisation) {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );
    return render(() => <InviteHeader apiUrl="https://api.test" slug="s" initial={initial} />);
  }

  it("shows both sections when switched on and filled", async () => {
    const { container, getByText } = renderHeader({
      ...FILLED,
      visibility: { hero: true, story: true },
    });
    await waitFor(() => expect(getByText("We met long ago.")).toBeTruthy());
    expect(container.querySelectorAll("section")).toHaveLength(2);
  });

  it("hides a switched-off hero that has content, and keeps the story", async () => {
    const { container, getByText, queryByText } = renderHeader({
      ...FILLED,
      visibility: { hero: false, story: true },
    });
    await waitFor(() => expect(getByText("We met long ago.")).toBeTruthy());
    expect(queryByText("Save the date")).toBeNull();
    expect(container.querySelectorAll("section")).toHaveLength(1);
  });

  it("hides a switched-off story that has content, and keeps the hero", async () => {
    const { container, getByText, queryByText } = renderHeader({
      ...FILLED,
      visibility: { hero: true, story: false },
    });
    await waitFor(() => expect(getByText("Save the date")).toBeTruthy());
    expect(queryByText("We met long ago.")).toBeNull();
    expect(container.querySelectorAll("section")).toHaveLength(1);
  });
});

describe("classic InviteHeader fallback title for a returning household", () => {
  afterEach(() => {
    setReturningHousehold(false);
  });

  function hero(title: string | null): InviteCustomisation {
    return {
      hero: { title, subtitle: "Lisbon · 12 June", imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      heroDisplay: DEFAULT_HERO_DISPLAY,
      theme: EMPTY_THEME,
    };
  }

  const READABLE = { ignore: "[aria-hidden='true']" };

  it("welcomes back the household the panel found, and goes back once it signs out", async () => {
    const { getByText, queryByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={hero(null)} />
    ));
    expect(getByText("You're Invited", READABLE)).toBeTruthy();
    expect(getByText("Welcome back to your invite").getAttribute("aria-hidden")).toBe("true");

    setReturningHousehold(true);
    await waitFor(() => expect(getByText("Welcome back to your invite", READABLE)).toBeTruthy());
    expect(queryByText("You're Invited", READABLE)).toBeNull();
    expect(getByText("You're Invited").getAttribute("aria-hidden")).toBe("true");

    setReturningHousehold(false);
    await waitFor(() => expect(getByText("You're Invited", READABLE)).toBeTruthy());
    expect(queryByText("Welcome back to your invite", READABLE)).toBeNull();
  });

  it("never replaces the couple's own title", () => {
    setReturningHousehold(true);
    const { getByText, queryByText } = render(() => (
      <InviteHeader apiUrl="https://api.test" slug="s" initial={hero("Anita & Ben")} />
    ));
    expect(getByText("Anita & Ben")).toBeTruthy();
    expect(queryByText("Welcome back to your invite")).toBeNull();
    expect(queryByText("You're Invited")).toBeNull();
  });
});
