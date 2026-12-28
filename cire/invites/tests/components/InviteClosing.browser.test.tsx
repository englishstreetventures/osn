import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page } from "vitest/browser";

import { BAND_WIDTH_TRANSITION_CLASS, InviteClosing } from "../../src/components/InviteClosing";
import { readAspectRatio, readBackgroundSize } from "../test-support/crop-styles";

import "../../src/styles/page.css";

const API = "https://api.test";
const IMG = "/api/invite/anita-ben/image/footer?v=7";
const CROP = { x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 };

const DEFAULT: readonly [number, number] = [414, 896];
const WIDE: readonly [number, number] = [2560, 900];
const AT_CAP: readonly [number, number] = [1536, 900];
const BELOW_CAP: readonly [number, number] = [1535, 900];

const emulate = (options: { reducedMotion?: "reduce" | "no-preference" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

const bandBox = (el: HTMLElement) => el.querySelector("[data-invite-closing] > div") as HTMLElement;

describe("InviteClosing crop layers (real CSS engine)", () => {
  it("keeps both background-image declarations, with image-set() naming card at 1x", () => {
    const { container } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={CROP} />
    ));
    const narrow = container.querySelector("[aria-hidden='true'].md\\:hidden") as HTMLElement;
    expect(narrow).toBeTruthy();

    const bg = getComputedStyle(narrow).backgroundImage;
    expect(bg).toContain(`${API}${IMG}&variant=card`);
    expect(bg).toContain("image-set(");
    expect(bg).toMatch(/variant=card[^)]*\)\s*(1x|1dppx)/);

    const styles = getComputedStyle(narrow);
    expect(readBackgroundSize(styles.backgroundSize)).toEqual({ width: 200, height: "auto" });
    expect(readAspectRatio(styles.aspectRatio)).toEqual({ auto: false, ratio: 2 });
  });

  it("leaves the wide layer on a single plain hero url", () => {
    const { container } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={CROP} />
    ));
    const wide = container.querySelector("[aria-hidden='true'].md\\:block") as HTMLElement;
    const bg = getComputedStyle(wide).backgroundImage;
    expect(bg).toContain(`${API}${IMG}&variant=hero`);
    expect(bg).not.toContain("image-set(");
  });
});

describe("the band's width cap (real CSS engine)", () => {
  afterEach(async () => {
    cleanup();
    await emulate({ reducedMotion: "no-preference" });
    await page.viewport(...DEFAULT);
  });

  it.each([
    { pack: "classic", cap: "column-xl" as const, expected: 640 },
    { pack: "gala", cap: "column-2xl" as const, expected: 960 },
  ])("caps $pack's band to $expected px and centres it at 2560px", async ({ cap, expected }) => {
    await page.viewport(...WIDE);
    const { container } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={CROP} bandCap={cap} />
    ));

    const box = bandBox(container).getBoundingClientRect();
    expect(Math.round(box.width)).toBe(expected);
    const section = container.querySelector("[data-invite-closing]")!.getBoundingClientRect();
    expect(Math.abs(box.left - section.left - (section.right - box.right))).toBeLessThanOrEqual(1);
  });

  it("caps at 1536px and leaves 1535px exactly as it was", async () => {
    await page.viewport(...AT_CAP);
    const { container: capped } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={CROP} bandCap="column-xl" />
    ));
    expect(Math.round(bandBox(capped).getBoundingClientRect().width)).toBe(640);
    cleanup();

    await page.viewport(...BELOW_CAP);
    const { container: below } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={CROP} bandCap="column-xl" />
    ));
    const withCap = bandBox(below).getBoundingClientRect().width;
    cleanup();

    const { container: uncapped } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={CROP} />
    ));
    expect(withCap).toBe(bandBox(uncapped).getBoundingClientRect().width);
    expect(Math.round(withCap)).toBe(document.documentElement.clientWidth);
  });

  it("caps the uncropped path as well as the cropped one", async () => {
    await page.viewport(...WIDE);
    const { container } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} bandCap="column-xl" />
    ));
    const img = container.querySelector("img") as HTMLImageElement;

    expect(Math.round(bandBox(container).getBoundingClientRect().width)).toBe(640);
    expect(Math.round(img.getBoundingClientRect().width)).toBe(640);
  });

  it("eases across the breakpoint, and stops when the guest asks for less motion", async () => {
    await page.viewport(...WIDE);
    const { container } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} bandCap="column-xl" />
    ));
    const cs = getComputedStyle(bandBox(container));

    expect(cs.transitionProperty).toContain("max-width");
    expect(Number.parseFloat(cs.transitionDuration)).toBeGreaterThan(0);
    expect(BAND_WIDTH_TRANSITION_CLASS).toContain("transition-[max-width]");
    cleanup();

    await emulate({ reducedMotion: "reduce" });
    await page.viewport(...WIDE);
    const { container: quiet } = render(() => (
      <InviteClosing apiUrl={API} imageUrl={IMG} bandCap="column-xl" />
    ));
    const clamped = getComputedStyle(bandBox(quiet));
    expect(Number.parseFloat(clamped.transitionDuration)).toBeLessThan(0.001);
    expect(Math.round(bandBox(quiet).getBoundingClientRect().width)).toBe(640);
  });
});
