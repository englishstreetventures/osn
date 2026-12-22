import { cleanup, render } from "@tools/solid-testing";
import type { Component } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import { EDGE_STRIP_CLASS } from "../../src/components/edge-boot";
import type { InviteCustomisation } from "../../src/designs/types";
import { Z_CLASS } from "../../src/lib/z-index";

type Header = Component<{ apiUrl: string; slug: string; initial?: InviteCustomisation | null }>;

const HEADERS = import.meta.glob<{ default: Header }>("../../src/*/*/InviteHeader.tsx", {
  eager: true,
});
const CRITICAL = import.meta.glob<string>("../../src/*/*/critical.css", {
  eager: true,
  query: "?inline",
  import: "default",
});
const PAGE = import.meta.glob<string>("../../src/styles/page.css", {
  eager: true,
  query: "?inline",
  import: "default",
});

const packs = Object.keys(HEADERS).map((path) => {
  const dir = path.slice(0, path.lastIndexOf("/"));
  return { name: dir.slice(dir.lastIndexOf("/") + 1), dir, Header: HEADERS[path]!.default };
});
const pageCss = () => Object.values(PAGE)[0] ?? "";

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

const SHAPES: readonly (readonly [string, InviteCustomisation])[] = [
  ["a title and nothing else", PLAIN],
  [
    "a subtitle and no title of its own",
    { ...PLAIN, hero: { title: null, subtitle: "25 November 2026", imageUrl: null } },
  ],
  [
    "a cropped photo, a title panel, a subtitle and a story",
    {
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
    },
  ],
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
];

const WIDTHS = [
  [390, 844],
  [1280, 800],
] as const;

const serveImages = () =>
  (commands as unknown as { serveImages: () => Promise<void> }).serveImages();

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
  for (const style of added.splice(0)) style.remove();
});

it("finds the packs", () => {
  expect(packs.length).toBeGreaterThan(1);
});

describe.each(packs)("$name first paint", ({ dir, Header }) => {
  const critical = () => CRITICAL[`${dir}/critical.css`] ?? "";

  it("carries only part of the page's stylesheet", () => {
    expect(critical().length).toBeGreaterThan(0);
    expect(pageCss()).toContain("tick-draw");
    expect(critical()).not.toContain("@keyframes tick-draw");
    expect(critical().length).toBeLessThan(pageCss().length / 2);
  });

  describe.each(WIDTHS)("at %i by %i", (width, height) => {
    it.each(SHAPES)("needs nothing from the page's stylesheet with %s", async (_name, initial) => {
      expect(critical()).not.toBe("");
      expect(pageCss()).not.toBe("");
      await page.viewport(width, height);
      addSheet(critical());
      document.body.className = "invite-page";
      const { container } = render(() => (
        <>
          <div class={`${EDGE_STRIP_CLASS} edge-top ${Z_CLASS.EDGE}`} />
          <Header apiUrl="https://images.test" slug="ada-and-kit" initial={initial} />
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
