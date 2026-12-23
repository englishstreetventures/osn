import { FRAMES } from "@cire/invite-frames";
import { cleanup, render } from "@tools/solid-testing";
import type { Component } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page } from "vitest/browser";

import {
  EDGE_BOTTOM_CLASS,
  EDGE_STRIP_CLASS,
  EDGE_TOP_CLASS,
} from "../../src/components/edge-boot";
import type { InviteCustomisation } from "../../src/frames/types";
import { Z_CLASS } from "../../src/lib/z-index";

type Header = Component<{
  apiUrl: string;
  slug: string;
  initial?: InviteCustomisation | null;
  imageCrossOrigin?: "anonymous";
}>;

const HEADERS = import.meta.glob<{ default: Header }>("../../src/*/*/InviteHeader.tsx", {
  eager: true,
});
const CRITICAL = import.meta.glob<string>("../../src/*/*/critical.css", {
  eager: true,
  query: "?inline",
  import: "default",
});
const PAGE = import.meta.glob<string>("../../src/frames/*/page.css", {
  eager: true,
  query: "?inline",
  import: "default",
});

const packs = Object.keys(HEADERS).map((path) => {
  const dir = path.slice(0, path.lastIndexOf("/"));
  return { name: dir.slice(dir.lastIndexOf("/") + 1), dir, Header: HEADERS[path]!.default };
});

const PHOTO = "/photo.svg";
const CROP = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
const STORY = {
  eyebrow: "Our Story",
  heading: "How we got here",
  body: "We met in a queue for terrible coffee.\nTen years later, here we are.",
  imageUrl: null,
};
const PLAIN: InviteCustomisation = {
  hero: { title: "Ada & Kit", subtitle: null, imageUrl: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null },
  heroDisplay: { blur: 0, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: { headingFont: null, bodyFont: null, palette: null, tones: null },
};

const themed = (theme: Partial<InviteCustomisation["theme"]>): InviteCustomisation => ({
  ...PLAIN,
  hero: { title: "Ada & Kit", subtitle: "25 November 2026", imageUrl: null },
  story: STORY,
  theme: { ...PLAIN.theme, ...theme },
});

const CROPPED: InviteCustomisation = {
  ...PLAIN,
  hero: {
    title: "Ada & Kit",
    subtitle: "25 November 2026",
    imageUrl: PHOTO,
    imageCrop: { x: 0, y: 0.08, w: 1, h: 0.62 },
    imageCropMobile: { x: 0.22, y: 0, w: 0.56, h: 1 },
  },
  story: STORY,
  heroDisplay: { blur: 5, titleBackdrop: { opacity: 22, blur: 6 } },
};
const NOTCHED: InviteCustomisation = { ...CROPPED };

const SHAPES: readonly (readonly [string, InviteCustomisation])[] = [
  ["a title and nothing else", PLAIN],
  [
    "a subtitle and no title of its own",
    { ...PLAIN, hero: { title: null, subtitle: "25 November 2026", imageUrl: null } },
  ],
  ["a cropped photo, a title panel, a subtitle and a story", CROPPED],
  [
    "a photo cropped for phones alone",
    {
      ...PLAIN,
      hero: {
        title: "Ada & Kit",
        subtitle: null,
        imageUrl: PHOTO,
        imageCropMobile: { x: 0.22, y: 0, w: 0.56, h: 1 },
      },
    },
  ],
  [
    "whole photos in the hero and the story",
    {
      ...PLAIN,
      hero: { title: "Ada & Kit", subtitle: "25 November 2026", imageUrl: PHOTO },
      story: { ...STORY, imageUrl: PHOTO },
    },
  ],
  [
    "the hero off and a cropped story photo",
    {
      ...PLAIN,
      story: { ...STORY, imageUrl: PHOTO, imageCrop: CROP },
      visibility: { hero: false, story: true },
    } as InviteCustomisation,
  ],
  [
    "a photo with no title, and a story with no words of its own",
    {
      ...PLAIN,
      hero: { title: null, subtitle: null, imageUrl: PHOTO },
      story: { ...STORY, body: null, imageUrl: PHOTO },
    },
  ],
  ["a cropped photo behind an envelope", { ...CROPPED, envelopeId: "wax-seal" }],
  ["both edge strips, as on a phone with a notch", NOTCHED],
  ["bold headings", themed({ headingWeight: "bold" })],
  ["italic headings", themed({ headingStyle: "italic" })],
  ["bold italic headings", themed({ headingWeight: "bold", headingStyle: "italic" })],
  ["bold italic body text", themed({ bodyWeight: "bold", bodyStyle: "italic" })],
  ["the two typefaces swapped", themed({ headingFont: "lato", bodyFont: "cormorant" })],
];

const latinFaces = (css: string) =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)]
    .map(([, rule = ""]) => rule)
    .filter((rule) => /unicode-range:\s*U\+0{1,4}-0{0,2}FF/i.test(rule))
    .map((rule) =>
      ["font-family", "font-style", "font-weight"]
        .map((name) => new RegExp(`${name}:\\s*([^;]+)`).exec(rule)?.[1]?.trim())
        .join(" "),
    )
    .toSorted();

const WIDTHS = [
  [390, 844],
  [1280, 800],
] as const;

const serveImages = () =>
  (commands as unknown as { serveImages: () => Promise<void> }).serveImages();

const emulate = (options: { reducedMotion: "reduce" | "no-preference" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

const added: HTMLStyleElement[] = [];
function addSheet(css: string): void {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  added.push(style);
}

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

async function settle(): Promise<void> {
  await vi.waitFor(() => expect([...document.images].every(({ complete }) => complete)).toBe(true));
  await document.fonts.ready;
  await frame();
  await frame();
  for (const animation of document.getAnimations()) {
    if (animation instanceof CSSTransition) animation.finish();
    else {
      animation.pause();
      animation.currentTime = 0;
    }
  }
}

type Styles = Map<string, string>;

function read(container: Element): Styles {
  const styles: Styles = new Map();
  const elements = [document.documentElement, document.body, ...container.querySelectorAll("*")];
  elements.forEach((element, index) => {
    for (const pseudo of [null, "::before", "::after"] as const) {
      const computed = getComputedStyle(element, pseudo);
      for (const property of computed) {
        if (property.startsWith("--")) continue;
        const key = `${index} <${element.localName}>${pseudo ?? ""} ${property}`;
        styles.set(key, computed.getPropertyValue(property));
      }
    }
  });
  return styles;
}

function differences(before: Styles, after: Styles): string[] {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((key) => before.get(key) !== after.get(key))
    .map((key) => `${key}: ${before.get(key)} -> ${after.get(key)}`);
}

beforeAll(async () => {
  await serveImages();
});

afterEach(() => {
  cleanup();
  document.body.className = "";
  document.documentElement.classList.remove(EDGE_TOP_CLASS, EDGE_BOTTOM_CLASS);
  for (const style of added.splice(0)) style.remove();
});

it("finds the packs", () => {
  expect(packs.length).toBeGreaterThan(1);
});

it("finds every frame the catalog names", () => {
  expect(packs.map(({ name }) => name).toSorted()).toEqual(FRAMES.map(({ id }) => id).toSorted());
});

describe.each(packs)("$name first paint", ({ dir, Header }) => {
  const critical = () => CRITICAL[`${dir}/critical.css`] ?? "";
  const pageCss = () => PAGE[`${dir}/page.css`] ?? "";

  it("carries only part of the page's stylesheet", () => {
    expect(critical().length).toBeGreaterThan(0);
    expect(pageCss()).toContain("tick-draw");
    expect(critical()).not.toContain("@keyframes tick-draw");
    expect(critical().length).toBeLessThan(pageCss().length / 2);
  });

  it("declares every latin face the page's stylesheet does", () => {
    expect(latinFaces(pageCss()).length).toBeGreaterThan(0);
    expect(latinFaces(critical())).toEqual(latinFaces(pageCss()));
  });

  it("moves nothing for a guest who asks for less motion, before the page's stylesheet", async () => {
    await emulate({ reducedMotion: "reduce" });
    onTestFinished(() => emulate({ reducedMotion: "no-preference" }));
    addSheet(critical());
    document.body.className = "invite-page";
    const { container } = render(() => (
      <Header apiUrl="https://images.test" slug="ada-and-kit" initial={CROPPED} />
    ));
    const hero = container.querySelector<HTMLElement>("[data-hero-backdrop]")!;
    await vi.waitFor(() => expect(hero.dataset.heroBackdrop).toBe("loaded"), { timeout: 10_000 });

    const crop = [...hero.querySelectorAll<HTMLElement>("[aria-hidden].bg-cover")].find((layer) =>
      layer.checkVisibility(),
    )!;
    const cue = container.querySelector("[data-scroll-cue] svg")!;
    const seconds = (list: string) => list.split(", ").map(Number.parseFloat);
    expect(seconds(getComputedStyle(crop).transitionDuration)).toEqual([0.00001]);
    expect(seconds(getComputedStyle(cue).animationDuration)).toEqual([0.00001]);
    expect(getComputedStyle(cue).animationIterationCount).toBe("1");
    await vi.waitFor(() => expect(getComputedStyle(crop).opacity).toBe("1"));
    await vi.waitFor(() =>
      expect(container.getAnimations({ subtree: true }).map(({ playState }) => playState)).toEqual(
        [],
      ),
    );
  });

  describe.each(WIDTHS)("at %i by %i", (width, height) => {
    it.each(SHAPES)("needs nothing from the page's stylesheet with %s", async (_name, initial) => {
      expect(critical()).not.toBe("");
      expect(pageCss()).not.toBe("");
      await page.viewport(width, height);
      document.documentElement.classList.toggle(EDGE_TOP_CLASS, initial === NOTCHED);
      document.documentElement.classList.toggle(EDGE_BOTTOM_CLASS, initial === NOTCHED);
      addSheet(critical());
      document.body.className = "invite-page";
      const { container } = render(() => (
        <>
          <div class={`${EDGE_STRIP_CLASS} edge-top ${Z_CLASS.EDGE}`} />
          <Header
            apiUrl="https://images.test"
            slug="ada-and-kit"
            initial={initial}
            imageCrossOrigin={initial.envelopeId ? "anonymous" : undefined}
          />
          <div class={`${EDGE_STRIP_CLASS} edge-bottom ${Z_CLASS.EDGE}`} />
        </>
      ));
      const backdrop = () =>
        container.querySelector<HTMLElement>("[data-hero-backdrop]")?.dataset.heroBackdrop;
      await vi.waitFor(() =>
        expect(backdrop() ?? "none").toBe(initial.hero.imageUrl ? "loaded" : "none"),
      );
      await settle();
      const cue = container.querySelector("[data-scroll-cue] svg");
      const running = () =>
        (cue?.getAnimations() ?? []).map((animation) => (animation as CSSAnimation).animationName);
      const cueBefore = running();
      expect(cueBefore).toEqual(cue ? ["scroll-cue-in", "scroll-cue-drift"] : []);
      const before = read(container);

      addSheet(pageCss());
      await settle();
      expect(running()).toEqual(cueBefore);
      expect(differences(before, read(container))).toEqual([]);
    });
  });
});
