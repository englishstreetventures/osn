import type { FrameId } from "@cire/invite-frames";
import { cleanup, render } from "@tools/solid-testing";
import type { Component } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import AtelierInviteHeader from "../../src/frames/atelier/InviteHeader";
import ClassicInviteHeader from "../../src/frames/classic/InviteHeader";
import GalaInviteHeader from "../../src/frames/gala/InviteHeader";
import type { InviteCustomisation } from "../../src/frames/types";
import { wearFrame } from "../test-support/frame-sheet";

type Header = Component<{
  apiUrl: string;
  slug: string;
  initial?: InviteCustomisation | null;
  imageCrossOrigin?: "anonymous";
}>;

const FRAMES: readonly (readonly [FrameId, Header])[] = [
  ["classic", ClassicInviteHeader],
  ["gala", GalaInviteHeader],
  ["atelier", AtelierInviteHeader],
];

const WIDE = { x: 0, y: 0.1, w: 1, h: 0.7 };
const PHONE = { x: 0.3, y: 0, w: 0.45, h: 1 };

type Layer = "photo" | "wide crop" | "phone crop";
interface Shape {
  readonly name: string;
  readonly crops: Pick<InviteCustomisation["hero"], "imageCrop" | "imageCropMobile">;
  readonly shows: { readonly phone: Layer; readonly desktop: Layer };
}
const SHAPES: readonly Shape[] = [
  { name: "no crop", crops: {}, shows: { phone: "photo", desktop: "photo" } },
  {
    name: "a crop for each width",
    crops: { imageCrop: WIDE, imageCropMobile: PHONE },
    shows: { phone: "phone crop", desktop: "wide crop" },
  },
  {
    name: "a phone crop alone",
    crops: { imageCropMobile: PHONE },
    shows: { phone: "phone crop", desktop: "photo" },
  },
];

interface Width {
  readonly width: "phone" | "desktop";
  readonly size: readonly [width: number, height: number];
}
const DEFAULT = [414, 896] as const;

function invite(crops: Shape["crops"]): InviteCustomisation {
  return {
    hero: { title: "Ada & Kit", subtitle: null, imageUrl: "/photo.svg", ...crops },
    story: { eyebrow: null, heading: null, body: null, imageUrl: null },
    heroDisplay: { blur: 0, titleBackdrop: { opacity: 0, blur: 0 } },
    theme: { headingFont: null, bodyFont: null, palette: null, tones: null },
  };
}

function layersOf(hero: HTMLElement): Partial<Record<Layer, Element>> {
  const photo = hero.querySelector("img:not([aria-hidden])");
  const crops = [...hero.querySelectorAll("[aria-hidden].object-cover, [aria-hidden].bg-cover")];
  return {
    ...(photo && { photo }),
    ...Object.fromEntries(
      crops.map((crop) => [crop.matches(".md\\:hidden") ? "phone crop" : "wide crop", crop]),
    ),
  };
}

function seen(hero: HTMLElement): string[] {
  return Object.entries(layersOf(hero))
    .filter(([, el]) => el.checkVisibility() && Number(getComputedStyle(el).opacity) > 0)
    .map(([name]) => name);
}

const fadesOf = (hero: HTMLElement) =>
  Object.values(layersOf(hero))
    .flatMap((el) => el.getAnimations())
    .filter((a): a is CSSTransition => a instanceof CSSTransition);

const LOAD_LIMIT_MS = 10_000;

function fadesAsTheyStart(hero: HTMLElement): Promise<CSSTransition[]> {
  return new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error("the hero photo never loaded")), LOAD_LIMIT_MS);
    new MutationObserver((_, observer) => {
      if (hero.dataset.heroBackdrop !== "loaded") return;
      observer.disconnect();
      clearTimeout(limit);
      const photo = layersOf(hero).photo as HTMLImageElement;
      if (!photo.complete || photo.naturalWidth === 0) {
        reject(new Error("the hero was marked loaded before its photo had arrived"));
        return;
      }
      const fades = fadesOf(hero);
      for (const fade of fades) fade.pause();
      resolve(fades);
    }).observe(hero, { attributes: true, attributeFilter: ["data-hero-backdrop"] });
  });
}

beforeAll(() => (commands as unknown as { serveImages: () => Promise<void> }).serveImages());

afterEach(async () => {
  cleanup();
  await page.viewport(...DEFAULT);
});

describe.each(FRAMES)("%s hero photo", (frame, InviteHeader) => {
  beforeAll(() => wearFrame(frame));

  describe.each([
    { width: "phone", size: [390, 844] },
    { width: "desktop", size: [1280, 800] },
  ] satisfies Width[])("at $width width", ({ width, size }) => {
    it.each(
      SHAPES.flatMap((shape) => [
        { ...shape, page: "a page with no envelope", crossOrigin: undefined },
        { ...shape, page: "a page with an envelope", crossOrigin: "anonymous" as const },
      ]),
    )("with $name on $page, is unseen until it loads, then fades in", async (shape) => {
      await page.viewport(...size);
      const { container } = render(() => (
        <InviteHeader
          apiUrl="https://images.test"
          slug="ada-and-kit"
          initial={invite(shape.crops)}
          imageCrossOrigin={shape.crossOrigin}
        />
      ));
      const hero = container.querySelector<HTMLElement>("[data-edge-hero]")!;
      expect(hero.dataset.heroBackdrop).toBe("pending");
      expect(seen(hero)).toEqual([]);

      const fades = await fadesAsTheyStart(hero);
      await vi.waitFor(() => expect(hero.dataset.heroBackdrop).toBe("loaded"));
      expect(fades.length).toBeGreaterThan(0);
      for (const fade of fades) {
        expect(fade.transitionProperty).toBe("opacity");
        const { duration, easing } = fade.effect!.getTiming();
        expect(Number(duration)).toBeCloseTo(700, 3);
        expect(easing).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
        fade.finish();
      }
      expect(seen(hero)).toEqual([shape.shows[width]]);
      expect(getComputedStyle(layersOf(hero)[shape.shows[width]]!).opacity).toBe("1");
    });
  });

  it("starts its fade at opacity 0", async () => {
    const plain = invite({});
    const { container } = render(() => (
      <InviteHeader
        apiUrl="https://images.test"
        slug="ada-and-kit"
        initial={{ ...plain, hero: { ...plain.hero, imageUrl: `/start-${frame}.svg` } }}
      />
    ));
    const hero = container.querySelector<HTMLElement>("[data-edge-hero]")!;
    expect(hero.dataset.heroBackdrop).toBe("pending");
    expect(getComputedStyle(layersOf(hero).photo!).opacity).toBe("0");

    const [fade] = await fadesAsTheyStart(hero);
    expect((fade!.effect as KeyframeEffect).getKeyframes().map(({ opacity }) => opacity)).toEqual([
      "0",
      "1",
    ]);
  });

  it("places a crop the same on a page with an envelope as on one without", async () => {
    await page.viewport(390, 844);
    const cropped = invite({ imageCrop: WIDE, imageCropMobile: PHONE });
    const initial = { ...cropped, hero: { ...cropped.hero, imageUrl: "/placed.svg" } };
    const cropOn = (crossOrigin?: "anonymous") => {
      const { container } = render(() => (
        <InviteHeader
          apiUrl="https://images.test"
          slug="ada-and-kit"
          initial={initial}
          imageCrossOrigin={crossOrigin}
        />
      ));
      const hero = container.querySelector<HTMLElement>("[data-edge-hero]")!;
      return getComputedStyle(layersOf(hero)["phone crop"]!);
    };
    const position = cropOn().backgroundPosition;
    expect(position).not.toBe("50% 50%");
    expect(cropOn("anonymous").objectPosition).toBe(position);
  });
});
