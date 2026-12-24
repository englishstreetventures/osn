import type { FrameId } from "@cire/invite-frames";
import { cleanup, isInaccessible, render, within } from "@tools/solid-testing";
import type { Component } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import { ConsentBanner } from "../../src/components/consent/ConsentBanner";
import {
  HERO_FALLBACK_TITLE,
  setReturningHousehold,
  WELCOME_BACK,
} from "../../src/components/returning-household";
import AtelierInviteHeader from "../../src/frames/atelier/InviteHeader";
import ClassicInviteHeader from "../../src/frames/classic/InviteHeader";
import GalaInviteHeader from "../../src/frames/gala/InviteHeader";
import type { InviteCustomisation } from "../../src/frames/types";
import { resetConsentForTest } from "../test-support/consent";
import { wearFrame } from "../test-support/frame-sheet";

type Header = Component<{ apiUrl: string; slug: string; initial?: InviteCustomisation | null }>;

const PACKS: readonly (readonly [FrameId, Header, "center" | "end"])[] = [
  ["classic", ClassicInviteHeader, "center"],
  ["gala", GalaInviteHeader, "end"],
  ["atelier", AtelierInviteHeader, "center"],
];

type Viewport = readonly [width: number, height: number];

const PHONE: Viewport = [390, 844];
const DESKTOP: Viewport = [1440, 900];
const VIEWPORTS: readonly { name: string; size: Viewport }[] = [
  { name: "phone", size: PHONE },
  { name: "desktop", size: DESKTOP },
];

const DEFAULT: Viewport = [414, 896];

const emulate = (options: { reducedMotion?: "reduce" | "no-preference" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

function invite(hero: { title?: string; subtitle?: string } = {}): InviteCustomisation {
  return {
    hero: { title: hero.title ?? "Anita & Ben", subtitle: hero.subtitle ?? null, imageUrl: null },
    story: { eyebrow: null, heading: "How it began", body: null, imageUrl: null },
    heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
    theme: { headingFont: null, bodyFont: null, palette: null, tones: null },
  };
}

async function mount(InviteHeader: Header, initial: InviteCustomisation) {
  const { container } = render(() => (
    <>
      <InviteHeader apiUrl="https://api.test" slug="anita-and-ben" initial={initial} />
      <div style={{ height: "200vh" }} />
    </>
  ));
  await document.fonts.ready;
  const hero = container.querySelector("section") as HTMLElement;
  const cue = hero.querySelector("[data-scroll-cue]") as HTMLElement;
  const glyph = cue.querySelector("svg") as SVGSVGElement;
  const titleBlock = hero.querySelector("span.font-display")!.parentElement as HTMLElement;
  return { hero, cue, glyph, titleBlock };
}

const NARROWEST: Viewport = [320, 568];

async function mountWelcomeBack(InviteHeader: Header) {
  setReturningHousehold(true);
  const initial = invite({ subtitle: "Saturday 18 September" });
  const { hero, glyph, titleBlock } = await mount(InviteHeader, {
    ...initial,
    hero: { ...initial.hero, title: null },
  });
  const title = within(hero).getByText(WELCOME_BACK);
  await vi.waitFor(() => expect(getComputedStyle(title).visibility).toBe("visible"));
  return {
    title,
    glyphTop: glyph.getBoundingClientRect().top,
    titleBottom: titleBlock.getBoundingClientRect().bottom,
  };
}

type LayoutShift = PerformanceEntry & { value: number };

const consentPanel = () =>
  document.querySelector<HTMLElement>('section[aria-label="Privacy choices"]');

function transitionOf(cue: HTMLElement, property: string) {
  return cue
    .getAnimations()
    .find(
      (a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === property,
    );
}

function animationsOf(glyph: SVGSVGElement) {
  const all = glyph.getAnimations() as CSSAnimation[];
  return {
    all,
    entry: all.find((a) => a.animationName === "scroll-cue-in"),
    drift: all.find((a) => a.animationName === "scroll-cue-drift"),
  };
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function mountToScroll(InviteHeader: Header, [width, height]: Viewport) {
  const resized =
    innerWidth === width && innerHeight === height
      ? Promise.resolve()
      : new Promise<void>((resolve) =>
          window.addEventListener("resize", () => resolve(), { once: true }),
        );
  await page.viewport(width, height);
  await resized;
  const mounted = await mount(InviteHeader, invite());
  await nextFrame();
  await nextFrame();
  return mounted;
}

function scrollPageTo(top: number) {
  window.scrollTo({ top, behavior: "instant" });
}

const rootPx = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize);

afterEach(async () => {
  cleanup();
  setReturningHousehold(false);
  resetConsentForTest();
  scrollPageTo(0);
  await vi.waitFor(() => {
    if (window.scrollY !== 0) throw new Error(`page still scrolled to ${window.scrollY}`);
  });
  await emulate({ reducedMotion: "no-preference" });
  await page.viewport(...DEFAULT);
});

describe.each(PACKS)("%s hero scroll cue", (pack, InviteHeader, align) => {
  beforeAll(() => wearFrame(pack));

  describe.each(VIEWPORTS)("at $name width", ({ size }) => {
    it("is painted at the top of the page, on screen and inside the hero", async () => {
      await page.viewport(...size);
      const { hero, cue, glyph } = await mount(InviteHeader, invite());

      expect(document.documentElement.scrollHeight).toBeGreaterThan(window.innerHeight);
      expect(window.scrollY).toBe(0);
      expect(cue.dataset.scrollCue).toBe("shown");

      const { entry, drift } = animationsOf(glyph);
      expect(entry?.effect?.getTiming()).toMatchObject({ delay: 1000, duration: 600 });
      entry!.pause();
      entry!.currentTime = 500;
      expect(getComputedStyle(glyph).opacity).toBe("0");
      entry!.finish();

      expect(glyph.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })).toBe(true);
      expect(getComputedStyle(glyph).opacity).toBe("1");

      const box = glyph.getBoundingClientRect();
      const frame = hero.getBoundingClientRect();
      expect(box.width).toBeGreaterThan(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
      expect(box.left).toBeGreaterThanOrEqual(frame.left);
      expect(box.right).toBeLessThanOrEqual(frame.right);
      expect(box.bottom).toBeLessThanOrEqual(frame.bottom);

      const offAlign =
        align === "center"
          ? (box.left + box.right) / 2 - window.innerWidth / 2
          : window.innerWidth - box.right - 1.5 * rootPx();
      expect(Math.abs(offAlign)).toBeLessThanOrEqual(1);

      expect(drift?.playState).toBe("running");
    });

    it("fades out on the first scroll and does not come back at the top", async () => {
      const { cue, glyph } = await mountToScroll(InviteHeader, size);
      animationsOf(glyph).entry!.finish();

      scrollPageTo(200);
      await vi.waitFor(() => expect(cue.dataset.scrollCue).toBe("hidden"));
      const fade = transitionOf(cue, "opacity");
      expect(fade?.effect?.getTiming().duration).toBe(500);
      fade!.pause();
      fade!.currentTime = 250;
      const midway = Number(getComputedStyle(cue).opacity);
      expect(midway).toBeGreaterThan(0);
      expect(midway).toBeLessThan(1);
      fade!.finish();
      await vi.waitFor(() => expect(getComputedStyle(cue).opacity).toBe("0"), { timeout: 2000 });
      expect(glyph.checkVisibility({ checkOpacity: true })).toBe(false);
      expect(animationsOf(glyph).drift?.playState).toBe("paused");

      scrollPageTo(0);
      await vi.waitFor(() => expect(window.scrollY).toBe(0));
      await nextFrame();
      await nextFrame();
      expect(cue.dataset.scrollCue).toBe("hidden");
      expect(getComputedStyle(cue).opacity).toBe("0");
    });

    it("sits below the title block, even when a long title grows the hero", async () => {
      await page.viewport(...size);
      const long = invite({
        title: "Anita Konstantinopoulou & Bartholomew Featherstonehaugh ".repeat(8).trim(),
        subtitle: "Together with their families, request the pleasure of your company ".repeat(2),
      });
      const tall = await mount(InviteHeader, long);
      expect(tall.hero.getBoundingClientRect().height).toBeGreaterThan(window.innerHeight);
      const tallGlyph = tall.glyph.getBoundingClientRect();
      expect(tallGlyph.top).toBeGreaterThanOrEqual(tall.titleBlock.getBoundingClientRect().bottom);
      expect(tallGlyph.bottom + 6).toBeLessThanOrEqual(tall.hero.getBoundingClientRect().bottom);
      cleanup();

      const short = await mount(InviteHeader, invite({ subtitle: "Saturday 18 September" }));
      expect(short.glyph.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        short.titleBlock.getBoundingClientRect().bottom,
      );
    });

    it("sits below the longer welcome-back title a returning household gets", async () => {
      await page.viewport(...size);
      const { title, glyphTop, titleBottom } = await mountWelcomeBack(InviteHeader);
      expect(getComputedStyle(title).visibility).toBe("visible");
      expect(glyphTop).toBeGreaterThanOrEqual(titleBottom);
    });
  });

  it("sits below the welcome-back title on the narrowest phone", async () => {
    await page.viewport(...NARROWEST);
    const { title, glyphTop, titleBottom } = await mountWelcomeBack(InviteHeader);
    expect(getComputedStyle(title).visibility).toBe("visible");
    expect(glyphTop).toBeGreaterThanOrEqual(titleBottom);
  });

  it("drifts 6px down and back twice, all within five seconds, then rests in view", async () => {
    await page.viewport(...PHONE);
    const { glyph } = await mount(InviteHeader, invite());
    const { entry, drift } = animationsOf(glyph);
    const shown = entry!.effect!.getTiming();
    const moving = drift!.effect!.getTiming();
    expect(moving).toMatchObject({ delay: 1600, duration: 2000, iterations: 2 });

    const motionMs = Number(moving.delay) + Number(moving.duration) * Number(moving.iterations);
    expect(motionMs - Number(shown.delay)).toBeLessThan(5000);

    drift!.pause();
    drift!.currentTime = 1600 + 1000;
    expect(new DOMMatrixReadOnly(getComputedStyle(glyph).transform).m42).toBeCloseTo(6, 3);
    drift!.currentTime = 1600 + 2000;
    expect(new DOMMatrixReadOnly(getComputedStyle(glyph).transform).m42).toBeCloseTo(0, 3);

    entry!.finish();
    drift!.finish();
    expect(drift!.playState).toBe("finished");
    expect(getComputedStyle(glyph).transform).toBe("none");
    expect(glyph.getAnimations()).toEqual([]);
    expect(glyph.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })).toBe(true);
  });

  it("stays, still, when the guest asks for less motion — and still hides on scroll", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { cue, glyph } = await mountToScroll(InviteHeader, PHONE);

    await vi.waitFor(() => expect(getComputedStyle(glyph).opacity).toBe("1"));
    expect(glyph.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })).toBe(true);
    expect(glyph.getAnimations().filter((a) => a.playState === "running")).toEqual([]);
    expect(getComputedStyle(glyph).transform).toBe("none");

    scrollPageTo(200);
    await vi.waitFor(() => expect(getComputedStyle(cue).opacity).toBe("0"));
  });
});

it("reports a layout shift in this frame when a painted box moves", async () => {
  await page.viewport(...PHONE);
  let spacer!: HTMLDivElement;
  render(() => (
    <>
      <div ref={spacer} style={{ height: "0px" }} />
      <p style={{ "font-size": "2rem" }}>A paragraph that moves</p>
    </>
  ));
  await nextFrame();
  await nextFrame();

  const shifts: LayoutShift[] = [];
  const shiftObserver = new PerformanceObserver((list) => {
    shifts.push(...(list.getEntries() as LayoutShift[]));
  });
  shiftObserver.observe({ type: "layout-shift" });
  spacer.style.height = "120px";
  await nextFrame();
  await nextFrame();
  shifts.push(...(shiftObserver.takeRecords() as LayoutShift[]));
  shiftObserver.disconnect();

  expect(shifts.length).toBeGreaterThan(0);
  expect(shifts[0]!.value).toBeGreaterThan(0);
});

describe.each(PACKS)(
  "%s hero title when a returning household's session restores",
  (pack, InviteHeader, align) => {
    beforeAll(() => wearFrame(pack));

    describe.each([
      { name: "320x568 phone", size: NARROWEST },
      { name: "1440x900 desktop", size: DESKTOP },
    ])("on a $name", ({ size }) => {
      it("turns to the welcome-back title with no layout shift, and a reader reaches only that one", async () => {
        await page.viewport(...size);
        const initial = invite({ subtitle: "Saturday 18 September" });
        const { hero, titleBlock } = await mount(InviteHeader, {
          ...initial,
          hero: { ...initial.hero, title: null },
        });
        await nextFrame();
        await nextFrame();
        const subtitle = within(hero).getByText("Saturday 18 September");
        const welcome = within(hero).getByText(WELCOME_BACK);
        const firstVisit = within(hero).getByText(HERO_FALLBACK_TITLE);
        const cell = firstVisit.parentElement as HTMLElement;

        expect(getComputedStyle(firstVisit).visibility).toBe("visible");
        expect(getComputedStyle(welcome).visibility).toBe("hidden");
        expect(isInaccessible(firstVisit)).toBe(false);
        expect(isInaccessible(welcome)).toBe(true);

        expect(welcome.parentElement).toBe(cell);
        const box = cell.getBoundingClientRect();
        const contentBottom = box.bottom - Number.parseFloat(getComputedStyle(cell).paddingBottom);
        const first = firstVisit.getBoundingClientRect();
        const back = welcome.getBoundingClientRect();
        expect(first.top < back.bottom && back.top < first.bottom).toBe(true);
        expect(
          Math.abs(contentBottom - box.top - Math.max(first.height, back.height)),
        ).toBeLessThanOrEqual(0.5);
        const offAnchor =
          align === "center"
            ? (first.top + first.bottom) / 2 - (box.top + contentBottom) / 2
            : first.bottom - contentBottom;
        expect(Math.abs(offAnchor)).toBeLessThanOrEqual(1);

        const blockBefore = titleBlock.getBoundingClientRect();
        const subtitleBefore = subtitle.getBoundingClientRect();

        const shifts: LayoutShift[] = [];
        const shiftObserver = new PerformanceObserver((list) => {
          shifts.push(...(list.getEntries() as LayoutShift[]));
        });
        shiftObserver.observe({ type: "layout-shift" });
        setReturningHousehold(true);
        await nextFrame();
        await nextFrame();
        shifts.push(...(shiftObserver.takeRecords() as LayoutShift[]));
        shiftObserver.disconnect();

        expect(shifts.map((s) => s.value)).toEqual([]);
        expect(titleBlock.getBoundingClientRect().toJSON()).toEqual(blockBefore.toJSON());
        expect(subtitle.getBoundingClientRect().toJSON()).toEqual(subtitleBefore.toJSON());

        expect(getComputedStyle(welcome).visibility).toBe("visible");
        expect(getComputedStyle(firstVisit).visibility).toBe("hidden");
        expect(isInaccessible(welcome)).toBe(false);
        expect(isInaccessible(firstVisit)).toBe(true);
      });
    });
  },
);

describe.each(PACKS)("%s hero under the consent prompt", (pack, InviteHeader) => {
  beforeAll(() => wearFrame(pack));

  const twoNames = () => invite({ title: "Alexandra Konstantinou & Maximilian Featherstone" });

  const overlaps = (a: DOMRect, b: DOMRect) =>
    !(a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right);

  const visibleCentre = (rect: DOMRect) => {
    const left = Math.max(rect.left, 0);
    const right = Math.min(rect.right, window.innerWidth);
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, window.innerHeight);
    return left < right && top < bottom ? { x: (left + right) / 2, y: (top + bottom) / 2 } : null;
  };

  describe.each([
    { name: "320x568 phone", size: [320, 568] as Viewport },
    { name: "375x667 phone", size: [375, 667] as Viewport },
    { name: "390x844 phone", size: PHONE },
    { name: "844x390 landscape phone", size: [844, 390] as Viewport },
    { name: "1440x900 desktop", size: DESKTOP },
  ])("on a $name", ({ size }) => {
    it("asks in a dialog that leaves the cue at rest, and nothing over the hero once answered", async () => {
      await page.viewport(...size);
      const { hero, cue, glyph, titleBlock } = await mount(InviteHeader, twoNames());
      const { entry, drift } = animationsOf(glyph);
      entry!.finish();
      await nextFrame();
      await nextFrame();

      const shifts: LayoutShift[] = [];
      const shiftObserver = new PerformanceObserver((list) => {
        shifts.push(...(list.getEntries() as LayoutShift[]));
      });
      shiftObserver.observe({ type: "layout-shift" });
      render(() => <ConsentBanner />);
      const prompt = await vi.waitFor(() => {
        const found = document.querySelector("dialog");
        if (!found?.matches(":modal")) throw new Error("the consent prompt has not opened");
        return found;
      });
      await nextFrame();
      await nextFrame();
      shifts.push(...(shiftObserver.takeRecords() as LayoutShift[]));
      shiftObserver.disconnect();
      expect(shifts.map((s) => s.value)).toEqual([]);
      expect(consentPanel()).toBeNull();

      drift!.finish();
      const resting = glyph.getBoundingClientRect();
      expect(resting.bottom).toBeCloseTo(hero.getBoundingClientRect().bottom - rootPx(), 0);
      expect(overlaps(resting, titleBlock.getBoundingClientRect())).toBe(false);

      within(prompt).getByText("Reject all").click();
      await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
      expect(consentPanel()).toBeNull();
      const title = visibleCentre(titleBlock.getBoundingClientRect());
      expect(title).not.toBeNull();
      const onScreen = [title, visibleCentre(glyph.getBoundingClientRect())].filter(
        (point) => point !== null,
      );
      for (const point of onScreen) {
        expect(hero.contains(document.elementFromPoint(point.x, point.y))).toBe(true);
      }
      expect(cue.dataset.scrollCue).toBe("shown");
    });
  });
});
