import { cleanup, fireEvent, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import { HeroScrollCue } from "../../src/components/HeroScrollCue";

function scrollPageTo(y: number) {
  window.scrollY = y;
  fireEvent(window, new Event("scroll"));
}

const cueOf = (container: HTMLElement) =>
  container.querySelector("[data-scroll-cue]") as HTMLElement;
const glyphOf = (container: HTMLElement) =>
  container.querySelector("[data-scroll-cue] svg") as SVGSVGElement;

afterEach(() => {
  cleanup();
  window.scrollY = 0;
});

describe("HeroScrollCue", () => {
  it("is a hint, hidden from assistive technology and from the pointer", () => {
    const { container } = render(() => <HeroScrollCue />);
    const cue = cueOf(container);

    expect(cue.getAttribute("aria-hidden")).toBe("true");
    expect(cue.getAttribute("role")).toBeNull();
    expect(cue.querySelector("a, button, [tabindex]")).toBeNull();
    expect(cue.classList.contains("pointer-events-none")).toBe(true);
  });

  it("is shown at the top of the page, with its entry and drift on the glyph", async () => {
    const { container } = render(() => <HeroScrollCue />);
    await Promise.resolve();

    expect(cueOf(container).dataset.scrollCue).toBe("shown");
    expect(cueOf(container).classList.contains("opacity-0")).toBe(false);
    expect(glyphOf(container).classList.contains("animate-scroll-cue")).toBe(true);
    expect(glyphOf(container).style.animationPlayState).toBe("");
  });

  it("hides on the first scroll and pauses its drift", async () => {
    const { container } = render(() => <HeroScrollCue />);
    await Promise.resolve();

    scrollPageTo(120);

    expect(cueOf(container).dataset.scrollCue).toBe("hidden");
    expect(cueOf(container).classList.contains("opacity-0")).toBe(true);
    expect(glyphOf(container).style.animationPlayState).toBe("paused");
  });

  it("does not come back when the guest scrolls back to the top", async () => {
    const { container } = render(() => <HeroScrollCue />);
    await Promise.resolve();

    scrollPageTo(120);
    scrollPageTo(0);

    expect(cueOf(container).dataset.scrollCue).toBe("hidden");
  });
});
