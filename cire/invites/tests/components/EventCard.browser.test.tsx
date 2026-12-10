import { render } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { EventCard } from "../../src/components/EventCard";

import "../../src/styles/global.css";
import { SWEEP_DURATION_MS, TOTAL_DURATION_MS } from "../../src/components/rsvp-responded";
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

function respondButton(container: HTMLElement) {
  return [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "Respond" || b.textContent === "RSVP given",
  ) as HTMLButtonElement;
}

function fillLayer(container: HTMLElement) {
  return respondButton(container).querySelector("span[aria-hidden='true']") as HTMLElement;
}

function scaleX(el: HTMLElement): number {
  const raw = getComputedStyle(el).scale;
  if (raw === "none") return 1;
  return Number.parseFloat(raw.split(" ")[0]!);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function bloom(container: HTMLElement): string {
  const probe = document.createElement("div");
  probe.className = "bg-bloom";
  container.append(probe);
  const painted = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return painted;
}

describe("EventCard — the Respond confirmation, painted", () => {
  it("sweeps the fill on and leaves it on, long after every timer has run out", async () => {
    const [justResponded, setJustResponded] = createSignal(false);
    const [responded, setResponded] = createSignal(false);
    const { container } = render(() => (
      <EventCard
        event={event}
        responded={responded()}
        justResponded={justResponded()}
        onRespond={noop}
        onDetails={noop}
      />
    ));
    const fill = fillLayer(container);

    expect(scaleX(fill)).toBe(0);

    setResponded(true);
    setJustResponded(true);
    flush();

    const sweep = fill.getAnimations()[0];
    expect(
      sweep,
      "no transition on the fill — is `transition-transform` still listing `scale`?",
    ).toBeTruthy();
    expect(getComputedStyle(fill).transitionDuration).toBe(`${SWEEP_DURATION_MS / 1000}s`);
    sweep!.pause();
    sweep!.currentTime = SWEEP_DURATION_MS / 2;
    const midway = scaleX(fill);
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(1);

    sweep!.play();
    await wait(SWEEP_DURATION_MS);
    expect(scaleX(fill)).toBe(1);
    expect(getComputedStyle(fill).backgroundColor).toBe(bloom(container));

    await wait(TOTAL_DURATION_MS + 2000);
    expect(scaleX(fill)).toBe(1);
    expect(getComputedStyle(fill).backgroundColor).toBe(bloom(container));

    expect(respondButton(container).querySelector("svg")).not.toBeNull();
  });

  it("paints a reply already on file as filled from the first frame", async () => {
    const { container } = render(() => (
      <EventCard event={event} responded onRespond={noop} onDetails={noop} />
    ));
    expect(scaleX(fillLayer(container))).toBe(1);
    await wait(TOTAL_DURATION_MS + 500);
    expect(scaleX(fillLayer(container))).toBe(1);
  });

  it("never carries both scale utilities, in either state", async () => {
    const [justResponded, setJustResponded] = createSignal(false);
    const { container } = render(() => (
      <EventCard event={event} justResponded={justResponded()} onRespond={noop} onDetails={noop} />
    ));
    const fill = fillLayer(container);
    const both = () =>
      fill.classList.contains("scale-x-0") && fill.classList.contains("scale-x-100");

    expect(both()).toBe(false);
    setJustResponded(true);
    await wait(SWEEP_DURATION_MS + 100);
    expect(both()).toBe(false);
    expect(scaleX(fill)).toBe(1);
  });
});
