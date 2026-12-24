import { render } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/page.css";
import { EventCard } from "../../src/components/EventCard";
import { HeroScrollCue } from "../../src/components/HeroScrollCue";
import {
  SWEEP_DURATION_MS,
  TICK_DELAY_MS,
  TICK_DURATION_MS,
} from "../../src/components/rsvp-responded";
import type { EventSummary } from "../../src/components/types";

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "An evening of henna",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const noop = () => {};

function token(name: "--ease-out" | "--ease-in-out"): string {
  const probe = document.createElement("div");
  probe.style.transitionTimingFunction = `var(${name})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).transitionTimingFunction;
  probe.remove();
  return value;
}

function setScale(scale: number) {
  document.documentElement.style.setProperty("--motion-scale", String(scale));
}

afterEach(() => {
  document.documentElement.style.removeProperty("--motion-scale");
});

function celebratingCard() {
  const [justResponded, setJustResponded] = createSignal(false);
  const { container } = render(() => (
    <EventCard event={event} justResponded={justResponded()} onRespond={noop} onDetails={noop} />
  ));
  setJustResponded(true);
  flush();
  const respond = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "RSVP given",
  )!;
  const fill = respond.querySelector<HTMLElement>("span[aria-hidden='true']")!;
  const tick = respond.querySelector<SVGPathElement>("svg path")!;
  const draw = (tick.getAnimations() as CSSAnimation[]).find(
    (a) => a.animationName === "tick-draw",
  );
  return { fill, tick, draw };
}

function scrollCue() {
  const { container } = render(() => (
    <section class="relative" style={{ height: "24rem" }}>
      <HeroScrollCue />
    </section>
  ));
  const glyph = container.querySelector<SVGSVGElement>("[data-scroll-cue] svg")!;
  const all = glyph.getAnimations() as CSSAnimation[];
  return {
    glyph,
    entry: all.find((a) => a.animationName === "scroll-cue-in"),
    drift: all.find((a) => a.animationName === "scroll-cue-drift"),
  };
}

describe.each([1, 2])("at --motion-scale %d", (scale) => {
  it("sweeps the bloom fill over the sweep time times the scale, on --ease-out", () => {
    setScale(scale);
    const { fill } = celebratingCard();
    const style = getComputedStyle(fill);
    expect(style.transitionDuration).toBe(`${(SWEEP_DURATION_MS * scale) / 1000}s`);
    expect(style.transitionTimingFunction).toBe(token("--ease-out"));
  });

  it("draws the tick over its time and after its delay, each times the scale, on --ease-out", () => {
    setScale(scale);
    const { tick, draw } = celebratingCard();
    expect(draw, "no tick-draw animation on the tick").toBeTruthy();
    expect(draw!.effect!.getTiming()).toMatchObject({
      duration: TICK_DURATION_MS * scale,
      delay: TICK_DELAY_MS * scale,
    });
    expect(getComputedStyle(tick).animationTimingFunction).toBe(token("--ease-out"));
  });

  it("fades the scroll cue in on --ease-out and drifts it on --ease-in-out, every time times the scale", () => {
    setScale(scale);
    const { glyph, entry, drift } = scrollCue();
    expect(entry?.effect?.getTiming()).toMatchObject({
      duration: 600 * scale,
      delay: 1000 * scale,
    });
    expect(drift?.effect?.getTiming()).toMatchObject({
      duration: 2000 * scale,
      delay: 1600 * scale,
      iterations: 2,
    });
    expect(getComputedStyle(glyph).animationTimingFunction).toBe(
      `${token("--ease-out")}, ${token("--ease-in-out")}`,
    );
  });
});
